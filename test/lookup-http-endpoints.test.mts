import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { privateTempDirectory } from './helpers/private-storage.mts';
import express from 'express';
import { request as httpRequest, type Server } from 'node:http';
import { deferred } from './deferred.mts';
import { createLookupHandler, type LookupHandlerDependencies } from '../netlify/functions/lookup.mts';
import { registerNetworkApiRoutes, registerPortableOperationRoutes, apiErrorHandler, type NetworkRouteServices } from '../server.mts';
import { buildSessionCookie, createSessionToken } from '../lib/auth.mts';
import { defaultOperationBudget, operationBudgetTargetFor } from '../lib/operation-budget.mts';
import { requestLookup } from '../lib/lookup-request.mts';
import { LOOKUP_PROGRESS_CONTENT_TYPE } from '../lib/lookup-progress-http.mts';
import { plannedLookupProgressSources } from '../lib/lookup-source-progress.mts';
import { MAX_LOOKUP_SELECTION_BODY_BYTES } from '../lib/lookup-selected-request.mts';
import { createPortableOperationStore, initialisePortableOperationState } from '../lib/server/portable-operation-state.mts';
import { scheduledWatchlistContentPrecondition } from '../packages/monitoring/scheduled-watchlist-replacement.mts';
import { SCHEDULED_MONITOR_VERSION_MISMATCH, wrapScheduledMonitorCommand } from '../packages/monitoring/scheduled-monitor-command.mts';
import { runPortableOperations } from '../tools/portable-operations.mts';

process.env.SITE_PASSWORD ||= 'fixture-stream-password';
process.env.SESSION_SECRET ||= 'fixture-stream-session-key-long-enough';

test('portable monitoring routes keep request admission and share only configured encrypted state with the worker', async t => {
  const directory = await privateTempDirectory(join(tmpdir(), 'whoisleuth-portable-http-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await initialisePortableOperationState(directory);
  const env = {
    WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory,
    WHOISLEUTH_SCHEDULED_MONITORING: '1',
    WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE: 'http:monitor:test',
    WHOISLEUTH_SCHEDULED_MONITOR_KEY: randomBytes(32).toString('base64'),
    RETAINED_SOURCE_EDITIONS: '1',
  };
  const app = express();
  registerPortableOperationRoutes(app, env);
  app.use('/api', apiErrorHandler);
  const server = await new Promise<Server>((resolve, reject) => {
    const running = app.listen(0, '127.0.0.1', () => resolve(running));
    running.once('error', reject);
  });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const cookie = buildSessionCookie(createSessionToken(), { secure: false }).split(';')[0]!;
  const check = (path: string, init?: RequestInit) => fetch(`${origin}${path}`, init);
  const request = (body: string, headers: Record<string, string> = {}) => check('/api/scheduled-monitor', {
    method: 'POST', headers: { cookie, origin, 'content-type': 'application/json', ...headers }, body,
  });
  const store = createPortableOperationStore(directory, 'monitor');
  assert.equal((await check('/api/scheduled-monitor')).status, 401);
  assert.equal((await request('{}', { origin: 'https://other.example' })).status, 403);
  assert.equal((await request('{')).status, 400);
  assert.equal((await request('{}', { 'content-encoding': 'gzip' })).status, 415);
  // A declared oversize body is rejected from the headers. Do not race the
  // response by continuing to upload bytes after the server closes the socket.
  const oversized = await new Promise<number | undefined>((resolve, reject) => {
    const sending = httpRequest(`${origin}/api/scheduled-monitor`, { method: 'POST', headers: {
      cookie, origin, 'content-type': 'application/json', 'content-length': String(1024 * 1024 + 1),
    } }, response => {
      response.resume();
      response.once('end', () => { resolve(response.statusCode); sending.destroy(); });
    });
    sending.on('error', reject);
    sending.setTimeout(5_000, () => sending.destroy(new Error('Expected oversized request to be rejected from headers.')));
    sending.flushHeaders();
  });
  assert.equal(oversized, 413);
  assert.equal((await store.read(env.WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE)).value, null);

  const create = { action: 'create', name: 'Selected watchlist', intervalHours: 24,
    entry: { updatedAt: new Date().toISOString(), results: [{ domain: 'alpha.invalid', scanDepth: 'fast', availability: 'registered' }], baseline: [], history: [] } };
  // A page from a release without the command envelope is refused here as it is on the hosted function.
  const earlier = await request(JSON.stringify(create));
  assert.deepEqual([earlier.status, (await earlier.json()).errorCode], [409, SCHEDULED_MONITOR_VERSION_MISMATCH]);
  assert.equal((await store.read(env.WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE)).value, null);
  const change = (command: object) => request(JSON.stringify(wrapScheduledMonitorCommand(command)));
  const created = await change(create);
  assert.equal(created.status, 200);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  assert.equal((await created.json()).state.watchlists.length, 1);
  assert.doesNotMatch((await store.read(env.WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE)).value!, /alpha\.invalid|Selected watchlist/u);
  assert.equal((await check('/api/infrastructure-edition', { headers: { cookie } })).status, 403);
  assert.equal((await check('/api/infrastructure-edition', { headers: { cookie, origin } })).status, 404);
  assert.equal((await check('/api/infrastructure-edition?q=example.test', { headers: { cookie, origin } })).status, 400);

  // The real worker must record the held observation without contacting any target.
  const cycle = JSON.parse(await runPortableOperations(['monitor', '--approve-network'], { env: { ...env, WHOISLEUTH_DISABLE_LOOKUP: '1' } }));
  assert.equal(cycle.status, 'partial');
  const read = await check('/api/scheduled-monitor', { headers: { cookie, origin } });
  assert.equal(read.status, 200);
  const watchlist = (await read.json()).state.watchlists[0];
  assert.equal(watchlist.name, 'Selected watchlist');
  assert.ok(watchlist.lastRunAt);

  // The standalone route deletes only the copy that was read, like the hosted function.
  assert.equal((await change({ action: 'delete', id: watchlist.id })).status, 409);
  assert.equal((await (await check('/api/scheduled-monitor', { headers: { cookie, origin } })).json()).state.watchlists.length, 1);
  const deleted = await change({ action: 'delete', id: watchlist.id, expectedContent: scheduledWatchlistContentPrecondition(watchlist) });
  assert.equal(deleted.status, 200);
  assert.deepEqual((await deleted.json()).state.watchlists, []);
});

const RESULT = { query: 'example.test', type: 'domain', registrableDomain: 'example.test', rdap: {}, whois: {},
  availability: { applicable: true, state: 'unknown' }, diagnostics: { version: 8, rdap: { status: 'unsupported' }, whois: { status: 'partial' }, availability: { status: 'complete' } } };

async function fixture(kind: 'express' | 'native', run: LookupHandlerDependencies['runUnifiedLookup'],
  readSourceEditions?: LookupHandlerDependencies['readSourceEditions']) {
  const cookie = buildSessionCookie(createSessionToken(), { secure: true }).split(';')[0]!;
  const dependencies: LookupHandlerDependencies = { runUnifiedLookup: run, readSourceEditions, sourceEditionsEnabled: '1',
    createLookupHttpResponse: (() => RESULT) as LookupHandlerDependencies['createLookupHttpResponse'] };
  const pending: Promise<unknown>[] = [];
  const releases: Promise<void>[] = [];
  const acquire = defaultOperationBudget.acquire;
  const observedAcquire = mock.method(defaultOperationBudget, 'acquire', async (...args: Parameters<typeof acquire>) => {
    const lease = await acquire(...args);
    if (!lease.allowed) return lease;
    const released = deferred<void>(); releases.push(released.promise);
    return { ...lease, async release() { try { await lease.release(); } finally { released.resolve(); } } };
  });
  const handler = createLookupHandler(dependencies);
  let server: Server | undefined;
  let origin = 'https://console.example';
  if (kind === 'express') {
    const app = express();
    registerNetworkApiRoutes(app, dependencies as NetworkRouteServices);
    app.use('/api', apiErrorHandler);
    server = await new Promise<Server>((resolve, reject) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); listening.once('error', reject);
    });
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    origin = `http://127.0.0.1:${address.port}`;
  }
  return {
    async response(search = '', init: RequestInit = {}, lifecycle = true) {
      const headers = new Headers({ cookie, host: new URL(origin).host, 'sec-fetch-site': 'same-origin', Accept: LOOKUP_PROGRESS_CONTENT_TYPE });
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
      const url = `${origin}/api/lookup?q=example.test${search}`;
      return kind === 'express' ? fetch(url, { ...init, headers })
        : handler(new Request(url, { ...init, headers }), lifecycle ? {
          deploy: { context: 'production' }, waitUntil: promise => { pending.push(promise); },
        } : undefined);
    },
    async close() {
      await Promise.all(pending);
      await Promise.all(releases);
      observedAcquire.mock.restore();
      if (server) { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve())); }
    },
  };
}
async function active() {
  const target = operationBudgetTargetFor('lookup');
  assert.ok(target);
  return (await defaultOperationBudget.status()).find(row => row.id === target.operationClass)?.active;
}

for (const kind of ['express', 'native'] as const) {
  test(`${kind} rejects invalid Lookup modes before starting a collector or opening retained editions`, async () => {
    let calls = 0, reads = 0;
    const server = await fixture(kind, async () => { calls++; return {} as Awaited<ReturnType<LookupHandlerDependencies['runUnifiedLookup']>>; },
      async () => { reads++; return {}; });
    try {
      for (const mode of ['&fast=TRUE', '&fast=yes', '&fast=', '&compact=TRUE', '&compact=', '&fast=1&compact=yes']) {
        for (const init of [{}, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ url: 'https://example.test/review' }) }]) {
          const response = await server.response(mode, init);
          assert.equal(response.status, 400, mode);
          assert.doesNotMatch(await response.text(), /example\.test/u);
        }
      }
      assert.equal(calls, 0);
      assert.equal(reads, 0);
      const explicitDeep = await server.response('&fast=false&compact=0', { headers: { Accept: 'application/json' } });
      assert.equal(explicitDeep.status, 200);
      assert.deepEqual(await explicitDeep.json(), RESULT);
      assert.equal(calls, 1);
      assert.equal(reads, 1);
    } finally { await server.close(); }
  });

  test(`${kind} delivers a real source frame before the held final response and retains its lease`, async () => {
    const release = deferred<void>(); const seen = deferred<void>(); let calls = 0;
    const server = await fixture(kind, async (classified, options) => {
      calls++;
      const sources = plannedLookupProgressSources(classified, options);
      options?.onSourceSettled?.({ source: sources[0]!, state: 'partial', complete: false, truncated: false, fragment: { status: 'partial' } });
      await release.promise;
      for (const source of sources.slice(1)) options?.onSourceSettled?.({ source, state: 'unsupported', complete: false, truncated: false, fragment: { status: 'unsupported' } });
      return {} as Awaited<ReturnType<LookupHandlerDependencies['runUnifiedLookup']>>;
    });
    try {
      let finished = false;
      const response = await server.response();
      assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/u);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result = requestLookup('/api/lookup?q=example.test', { fetchImpl: async () => response, onProgress: update => {
        if (update.snapshot?.settledSources.length === 1) seen.resolve();
      } }).then(value => { finished = true; return value; });
      await seen.promise; assert.equal(finished, false); assert.equal(await active(), 1);
      release.resolve();
      assert.deepEqual(await result, { ok: true, value: RESULT });
      assert.equal(calls, 1);
    } finally { release.resolve(); await server.close(); }
    assert.equal(await active(), 0);
  });

  test(`${kind} cancellation discards the response but does not release an unfinished collector`, async () => {
    const release = deferred<void>(); const signalled = deferred<void>(); const seen = deferred<void>();
    const server = await fixture(kind, async (_classified, options) => {
      options?.signal?.addEventListener('abort', () => signalled.resolve(), { once: true });
      options?.onSourceSettled?.({ source: 'rdap', state: 'partial', complete: false, truncated: false, fragment: { status: 'partial' } });
      await release.promise;
      return {} as Awaited<ReturnType<LookupHandlerDependencies['runUnifiedLookup']>>;
    });
    try {
      const controller = new AbortController();
      const result = requestLookup('/api/lookup?q=example.test', { signal: controller.signal, fetchImpl: () => server.response(),
        onProgress: update => { if (update.snapshot?.settledSources.length) seen.resolve(); } });
      await seen.promise; controller.abort();
      const cancelled = await result;
      assert.equal(cancelled.ok, false); if (!cancelled.ok) assert.equal(cancelled.kind, 'cancelled');
      await signalled.promise; assert.equal(await active(), 1);
    } finally { release.resolve(); await server.close(); }
    assert.equal(await active(), 0);
  });

  test(`${kind} preserves buffered modes and rejects unauthorised, cross-site and over-bound requests before collection`, async () => {
    let calls = 0, reads = 0;
    const server = await fixture(kind, async () => { calls++; return {} as Awaited<ReturnType<LookupHandlerDependencies['runUnifiedLookup']>>; },
      async () => { reads++; return {}; });
    try {
      for (const mode of ['&fast=1', '&compact=true']) {
        const response = await server.response(mode);
        assert.match(response.headers.get('content-type') ?? '', /application\/json/u);
        assert.deepEqual(await response.json(), RESULT);
      }
      for (const accept of ['application/json', 'application/x-ndjson;q=0']) {
        const response = await server.response('', { headers: { Accept: accept } });
        assert.match(response.headers.get('content-type') ?? '', /application\/json/u); await response.arrayBuffer();
      }
      assert.equal(calls, 4);
      assert.equal(reads, 2);
      for (const duplicate of ['&q=other.test', '&fast=1&fast=1', '&compact=0&%63ompact=true', '&intelligence=0&intelligence=1']) {
        const response = await server.response(duplicate);
        assert.equal(response.status, 400);
        assert.doesNotMatch(await response.text(), /example\.test|other\.test/u);
      }
      assert.equal(reads, 2);
      const cases: readonly [RequestInit, number][] = [
        [{ headers: { cookie: '' } }, 401],
        [{ headers: { 'sec-fetch-site': 'cross-site' } }, 403],
        [{ method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: '{}' }, 415],
        [{ method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(MAX_LOOKUP_SELECTION_BODY_BYTES + 1) }, 413],
        [{ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"url":"https://other.test/"}' }, 400],
      ];
      for (const [init, status] of cases) { const response = await server.response('', init); assert.equal(response.status, status); await response.arrayBuffer(); }
      assert.equal(calls, 4);
      if (kind === 'native') {
        const response = await server.response('', {}, false);
        assert.match(response.headers.get('content-type') ?? '', /application\/json/u); await response.arrayBuffer();
      }
    } finally { await server.close(); }
  });
}
