import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildSessionCookie, createSessionToken } from '../lib/auth.mts';
import {
  ENABLE_ENV,
  KEY_ENV,
  NAMESPACE_ENV,
  SCHEDULED_MONITOR_STORE_NAME,
} from '../lib/scheduled-monitor-configuration.mts';
import { MANAGEMENT_ERROR_CODES } from '../lib/scheduled-monitor-management.mts';
import { encryptScheduledMonitorState } from '../lib/scheduled-monitor-crypto.mts';
import { createScheduledMonitorRepository, SCHEDULED_MONITOR_UNAVAILABLE_CODE } from '../lib/scheduled-monitor-runtime.mts';
import { createNetlifyBlobVersionedTextStore } from '../lib/scheduled-monitor-netlify-store.mts';
import { appendWatchlistScan, watchlistOutstanding } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview, outstandingReviewToken } from '../packages/workspace/watchlist-outstanding.mts';
import type { HostedWatchlist } from '../packages/monitoring/scheduled-monitor-protocol.mts';
import { SCHEDULED_MONITOR_VERSION_MISMATCH, wrapScheduledMonitorCommand } from '../packages/monitoring/scheduled-monitor-command.mts';
import {
  createScheduledWatchlist,
  emptyScheduledMonitorState,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import { readRequestTextCapped } from '../lib/http.mts';
import scheduledMonitorManagementHandler, * as scheduledMonitorManagementModule from '../netlify/functions/scheduled-monitor-management.mts';
import { requiredValue } from './value-assertions.mts';
import { deferred } from './deferred.mts';
import {
  MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES,
  runScheduledMonitorManagementFunction,
  runScheduledMonitorManagementRequest,
} from '../netlify/functions/scheduled-monitor-management.mts';
import type { EnvironmentInput } from '../lib/scheduled-monitor-configuration.mts';
import type { NetlifyFunctionEvent } from '../lib/netlify-function-types.mts';
import type { NetlifyBlobStore } from '../lib/scheduled-monitor-netlify-store.mts';
import type { ManagementFunctionOptions } from '../netlify/functions/scheduled-monitor-management.mts';

process.env.SITE_PASSWORD = process.env.SITE_PASSWORD || 'scheduled-management-test-password';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'scheduled-management-test-session-secret';

const NOW = '2026-07-16T12:00:00.000Z';
const key = randomBytes(32).toString('base64');
const namespace = 'whoisleuth:scheduled-monitor:management-function-test';

type BlobEntry = Readonly<{
  data: string;
  etag: string;
  metadata: Record<string, never>;
}>;

function readyEnv(): EnvironmentInput {
  return {
    [ENABLE_ENV]: '1',
    [KEY_ENV]: key,
    [NAMESPACE_ENV]: namespace,
  };
}

function authenticatedHeaders(overrides: Record<string, string> = {}): Record<string, string> {
  const cookie = requiredValue(buildSessionCookie(createSessionToken()).split(';')[0]);
  return {
    cookie,
    origin: 'https://console.example',
    host: 'console.example',
    ...overrides,
  };
}

function event(
  httpMethod = 'GET',
  body: string | null = null,
  headers: Record<string, string> = authenticatedHeaders(),
): NetlifyFunctionEvent {
  return { httpMethod, body, headers };
}

function commandEvent(command: object, headers = authenticatedHeaders()): NetlifyFunctionEvent {
  return event('POST', JSON.stringify(wrapScheduledMonitorCommand(command)), headers);
}

function fixtureEntry(domains: readonly string[] = ['alpha.invalid']) {
  return {
    updatedAt: NOW,
    results: domains.map((domain) => ({
      domain,
      scanDepth: 'fast',
      availability: 'registered',
      mutationTypes: [],
    })),
    baseline: [],
    history: [],
  };
}

class FakeBlobStore implements NetlifyBlobStore {
  entry: BlobEntry | null = null;
  reads = 0;
  writes = 0;

  async getWithMetadata(_key: string, _options: { consistency: 'strong'; type: 'stream' }) {
    this.reads += 1;
    return this.entry ? { ...this.entry, data: new Blob([this.entry.data]).stream() } : null;
  }

  async set(
    _key: string,
    value: string,
    options: { onlyIfNew: true } | { onlyIfMatch: string },
  ) {
    this.writes += 1;
    const current = this.entry?.etag || null;
    if (('onlyIfNew' in options && options.onlyIfNew === true && current !== null)
      || ('onlyIfMatch' in options && options.onlyIfMatch !== current)) {
      return { modified: false };
    }
    const etag = `"v${this.writes}"`;
    this.entry = { data: value, etag, metadata: {} };
    return { modified: true, etag };
  }
}

test('exports only the modern Fetch handler as the deployment boundary', () => {
  assert.equal(typeof scheduledMonitorManagementHandler, 'function');
  assert.equal(Object.hasOwn(scheduledMonitorManagementModule, 'handler'), false);
});

test('the canonical API route maps only to the authenticated management function', async () => {
  const config = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  assert.match(config, /from = "\/api\/scheduled-monitor"\s+to = "\/\.netlify\/functions\/scheduled-monitor-management"/u);
  assert.doesNotMatch(config, /from = "\/api\/scheduled-monitor"\s+to = "\/\.netlify\/functions\/scheduled-monitor"/u);
});

test('rejects unsupported methods, missing authentication, and cross-site mutations before Blob construction', async () => {
  let constructions = 0;
  const options: ManagementFunctionOptions = {
    env: readyEnv(),
    blobStoreFactory: () => { constructions += 1; return new FakeBlobStore(); },
  };
  const method = await runScheduledMonitorManagementFunction(event('DELETE'), options);
  assert.equal(method.statusCode, 405);
  assert.equal(new Headers(method.headers).get('Allow'), 'GET, POST');

  const unauthenticated = await runScheduledMonitorManagementFunction(event('GET', null, {}), options);
  assert.equal(unauthenticated.statusCode, 401);
  assert.equal(new Headers(unauthenticated.headers).get('Cache-Control'), 'no-store');
  assert.equal(JSON.parse(unauthenticated.body || '').errorCode, 'AUTH_REQUIRED');

  const crossSite = await runScheduledMonitorManagementFunction(event(
    'POST',
    JSON.stringify({ action: 'delete', id: 'watchlist-00000001' }),
    authenticatedHeaders({ origin: 'https://other.example' }),
  ), options);
  assert.equal(crossSite.statusCode, 403);
  assert.equal(JSON.parse(crossSite.body || '').errorCode, 'CROSS_SITE_REQUEST_BLOCKED');

  const crossScheme = await runScheduledMonitorManagementFunction(event(
    'POST',
    JSON.stringify({ action: 'delete', id: 'watchlist-00000001' }),
    authenticatedHeaders({ origin: 'http://console.example' }),
  ), options);
  assert.equal(crossScheme.statusCode, 403);
  assert.equal(JSON.parse(crossScheme.body || '').errorCode, 'CROSS_SITE_REQUEST_BLOCKED');
  assert.equal(constructions, 0);
});

test('disabled configuration fails closed without constructing or reading a Blob store', async () => {
  let constructions = 0;
  const response = await runScheduledMonitorManagementFunction(event(), {
    env: {},
    blobStoreFactory: () => { constructions += 1; return new FakeBlobStore(); },
  });
  const body = JSON.parse(response.body || '');
  assert.equal(response.statusCode, 503);
  assert.equal(new Headers(response.headers).get('Cache-Control'), 'no-store');
  assert.equal(body.errorCode, SCHEDULED_MONITOR_UNAVAILABLE_CODE);
  assert.match(body.error, /not enabled/i);
  assert.equal(constructions, 0);
});

test('the web boundary rejects non-published and missing deploy provenance before Blob construction', async () => {
  let constructions = 0;
  const options = {
    env: readyEnv(),
    blobStoreFactory: () => { constructions += 1; return new FakeBlobStore(); },
  };
  for (const context of [{ deploy: { context: 'deploy-preview', published: false } }, {}]) {
    const response = await runScheduledMonitorManagementRequest(new Request(
      'https://console.example/api/scheduled-monitor',
      { headers: authenticatedHeaders() },
    ), context, options);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal((await response.json()).errorCode, SCHEDULED_MONITOR_UNAVAILABLE_CODE);
  }
  assert.equal(constructions, 0);
});

test('the published web boundary preserves authenticated management behavior', async () => {
  let constructions = 0;
  const response = await runScheduledMonitorManagementRequest(new Request(
    'https://console.example/api/scheduled-monitor',
    { headers: authenticatedHeaders() },
  ), { deploy: { context: 'production', published: true } }, {
    env: readyEnv(),
    blobStoreFactory: () => { constructions += 1; return new FakeBlobStore(); },
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual((await response.json()).state.watchlists, []);
  assert.equal(constructions, 1);
});

test('the management deadline reaches both the Blob transport and a held read', async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  const entered = deferred<AbortSignal>();
  const reply = deferred<Response>();
  t.after(() => reply.resolve(new Response(null, { status: 404 })));
  t.mock.method(globalThis, 'fetch', (_input: unknown, init: RequestInit) => {
    entered.resolve(requiredValue(init.signal));
    return reply.promise;
  });
  const pending = runScheduledMonitorManagementRequest(new Request('https://console.example/api/scheduled-monitor', {
    headers: authenticatedHeaders(),
  }), { deploy: { published: true } }, {
    env: readyEnv(),
    blobStoreFactory: (_name, transport) => ({
      async getWithMetadata() { await transport.fetch('https://storage.example/fixture'); return null; },
      async set() { return assert.fail('A read cannot write'); },
    }),
  });
  const transportSignal = await entered.promise;
  assert.equal(transportSignal.aborted, false);
  deadline.abort();
  const response = await pending;
  assert.equal(transportSignal.aborted, true);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal((await response.json()).errorCode, SCHEDULED_MONITOR_UNAVAILABLE_CODE);
});

test('cancelling after an admitted write does not claim the hosted state was unchanged', async (t) => {
  const controller = new AbortController();
  const entered = deferred<void>();
  const release = deferred<void>();
  const settled = deferred<void>();
  t.after(() => release.resolve());
  const store = new FakeBlobStore();
  const options: ManagementFunctionOptions = {
    env: readyEnv(),
    now: () => Date.parse(NOW),
    randomUUID: () => 'generated-00000001',
    blobStoreFactory: () => ({
      getWithMetadata: store.getWithMetadata.bind(store),
      async set(...args) {
        entered.resolve();
        await release.promise;
        const result = await store.set(...args);
        settled.resolve();
        return result;
      },
    }),
  };
  const pending = runScheduledMonitorManagementRequest(new Request('https://console.example/api/scheduled-monitor', {
    method: 'POST', headers: authenticatedHeaders(), signal: controller.signal,
    body: JSON.stringify(wrapScheduledMonitorCommand({ action: 'create', name: 'Review domains', entry: fixtureEntry(), intervalHours: 24 })),
  }), { deploy: { published: true } }, options);
  await entered.promise;
  controller.abort();
  const response = await pending;
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.errorCode, SCHEDULED_MONITOR_UNAVAILABLE_CODE);
  assert.match(body.error, /not confirmed.*refresh/iu);
  release.resolve();
  await settled.promise;
  assert.equal(store.writes, 1);
  const refreshed = await runScheduledMonitorManagementRequest(new Request('https://console.example/api/scheduled-monitor', {
    headers: authenticatedHeaders(),
  }), { deploy: { published: true } }, options);
  assert.equal((await refreshed.json()).state.watchlists[0].name, 'Review domains');
});

test('the web boundary rejects an unauthenticated request before reading its body', async () => {
  const neverEndingBody = new ReadableStream<Uint8Array>({
    pull: () => new Promise<void>(() => {}),
  });
  const request = new Request('https://console.example/api/scheduled-monitor', {
    method: 'POST',
    body: neverEndingBody,
    // @ts-expect-error Node's streamed Request body requires its runtime-specific duplex option.
    duplex: 'half',
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    runScheduledMonitorManagementRequest(request, { deploy: { published: true } }),
    new Promise<'timed-out'>((resolve) => {
      timeout = setTimeout(() => resolve('timed-out'), 100);
    }),
  ]);
  if (timeout) clearTimeout(timeout);
  assert.notEqual(outcome, 'timed-out');
  assert.equal((outcome as Response).status, 401);
});

test('the web boundary caps declared and streamed request bodies before Blob construction', async () => {
  const declared = await runScheduledMonitorManagementRequest(new Request(
    'https://console.example/api/scheduled-monitor',
    {
      method: 'POST',
      headers: authenticatedHeaders({
        'content-length': String(MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES + 1),
      }),
      body: '{}',
    },
  ), { deploy: { published: true } }, {
    env: readyEnv(),
    blobStoreFactory: () => { throw new Error('Blob construction must not occur'); },
  });
  assert.equal(declared.status, 413);

  const chunk = new Uint8Array(600 * 1024);
  const streamed = await readRequestTextCapped(new Request(
    'https://console.example/api/scheduled-monitor',
    {
      method: 'POST',
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(chunk);
          controller.enqueue(chunk);
          controller.close();
        },
      }),
      // @ts-expect-error Node's streamed Request body requires its runtime-specific duplex option.
      duplex: 'half',
    },
  ), MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES);
  assert.equal(streamed.status, 'too_large');
});

test('the published web boundary maps a pre-aborted body before Blob construction', async () => {
  let constructions = 0;
  const controller = new AbortController();
  const responsePromise = runScheduledMonitorManagementRequest(new Request(
    'https://console.example/api/scheduled-monitor',
    {
      method: 'POST',
      headers: authenticatedHeaders(),
      body: new ReadableStream<Uint8Array>({
        pull: () => new Promise<void>(() => {}),
      }),
      signal: controller.signal,
      // @ts-expect-error Node's streamed Request body requires its runtime-specific duplex option.
      duplex: 'half',
    },
  ), { deploy: { context: 'production', published: true } }, {
    env: readyEnv(),
    blobStoreFactory: () => { constructions += 1; return new FakeBlobStore(); },
  });
  controller.abort();

  const response = await responsePromise;
  assert.equal(response.status, 408);
  assert.deepEqual(await response.json(), {
    error: 'Request body read timed out',
    errorCode: 'REQUEST_TIMEOUT',
  });
  assert.equal(constructions, 0);
});

test('invalid and oversized bodies fail before Blob construction', async () => {
  let constructions = 0;
  const options = {
    env: readyEnv(),
    blobStoreFactory: () => { constructions += 1; return new FakeBlobStore(); },
  };
  const malformed = await runScheduledMonitorManagementFunction(event('POST', '{'), options);
  assert.equal(malformed.statusCode, 400);
  assert.equal(JSON.parse(malformed.body || '').errorCode, MANAGEMENT_ERROR_CODES.INVALID_REQUEST);

  const oversized = await runScheduledMonitorManagementFunction(event(
    'POST',
    'x'.repeat(MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES + 1),
  ), options);
  assert.equal(oversized.statusCode, 413);
  assert.equal(JSON.parse(oversized.body || '').errorCode, 'REQUEST_TOO_LARGE');
  assert.equal(constructions, 0);
});

test('creates, reads, pauses, resumes, replaces, and deletes through one encrypted store', async () => {
  const store = new FakeBlobStore();
  const names: string[] = [];
  let sequence = 0;
  const options: ManagementFunctionOptions = {
    env: readyEnv(),
    blobStoreFactory: (name) => { names.push(name); return store; },
    now: () => Date.parse(NOW),
    randomUUID: () => `generated-${String(++sequence).padStart(8, '0')}`,
  };
  const create = await runScheduledMonitorManagementFunction(commandEvent({
    action: 'create',
    name: 'Priority domains',
    entry: fixtureEntry(),
    intervalHours: 24,
  }), options);
  const created = JSON.parse(create.body || '');
  assert.equal(create.statusCode, 200);
  assert.equal(new Headers(create.headers).get('Cache-Control'), 'no-store');
  assert.equal(created.action, 'created');
  assert.equal(created.state.watchlists[0].domainCount, 1);
  assert.ok(store.entry);
  assert.equal(store.entry.data.includes('alpha.invalid'), false);

  const id = created.id;
  let expectedContent: string = created.state.watchlists[0].contentToken;
  for (const command of [
    { action: 'update', id, enabled: false },
    { action: 'update', id, enabled: true },
    { action: 'update', id, entry: fixtureEntry(['beta.invalid']) },
  ]) {
    const response = await runScheduledMonitorManagementFunction(
      commandEvent('entry' in command ? { ...command, expectedContent } : command),
      options,
    );
    assert.equal(response.statusCode, 200);
    // Each confirmed change returns the token that the next replacement or deletion needs.
    expectedContent = JSON.parse(response.body || '').state.watchlists[0].contentToken;
  }

  const read = await runScheduledMonitorManagementFunction(event(), options);
  const current = JSON.parse(read.body || '');
  assert.equal(read.statusCode, 200);
  assert.equal(current.state.watchlists[0].entry.results[0].domain, 'beta.invalid');
  assert.equal(current.state.watchlists[0].enabled, true);
  assert.equal(current.state.watchlists[0].contentToken, expectedContent);
  assert.equal(current.capacity.projectedLookupsPerWeek, 7);

  const removed = await runScheduledMonitorManagementFunction(commandEvent({
    action: 'delete', id, expectedContent,
  }), options);
  assert.equal(removed.statusCode, 200);
  assert.deepEqual(JSON.parse(removed.body || '').state.watchlists, []);
  assert.ok(names.every((name) => name === SCHEDULED_MONITOR_STORE_NAME));
});

test('a deletion needs the content that was confirmed, even when another write lands first', async () => {
  const store = new FakeBlobStore();
  let sequence = 0;
  let beforeWrite: (() => Promise<unknown>) | null = null;
  const options: ManagementFunctionOptions = {
    env: readyEnv(),
    now: () => Date.parse(NOW),
    randomUUID: () => `generated-${String(++sequence).padStart(8, '0')}`,
    blobStoreFactory: () => ({
      getWithMetadata: store.getWithMetadata.bind(store),
      async set(...args) {
        const first = beforeWrite;
        beforeWrite = null;
        if (first) await first();
        return store.set(...args);
      },
    }),
  };
  const send = async (command: Record<string, unknown>, headers = authenticatedHeaders()) => {
    const response = await runScheduledMonitorManagementFunction(commandEvent(command, headers), options);
    return { status: response.statusCode, body: JSON.parse(response.body || '') };
  };
  const lists = async (): Promise<HostedWatchlist[]> => (
    JSON.parse((await runScheduledMonitorManagementFunction(event(), options)).body || '').state.watchlists
  );
  const contentOf = async (id: string) => requiredValue((await lists()).find(item => item.id === id)).contentToken;
  const id: string = (await send({ action: 'create', name: 'Priority domains', entry: fixtureEntry(), intervalHours: 24 })).body.id;
  const other: string = (await send({ action: 'create', name: 'Unrelated', entry: fixtureEntry(['beta.invalid']), intervalHours: 24 })).body.id;
  const earlier = await contentOf(id);
  // A change of settings that names no reviewed content is still accepted.
  assert.equal((await send({ action: 'update', id, enabled: false })).body.action, 'updated');

  const writes = store.writes, stored = store.entry?.data;
  const unguarded = await send({ action: 'delete', id });
  assert.deepEqual([unguarded.status, unguarded.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]);
  assert.match(unguarded.body.error, /nothing was deleted.*refresh.*confirm/iu);
  const stale = await send({ action: 'delete', id, expectedContent: earlier });
  assert.deepEqual([stale.status, stale.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]);
  for (const expectedContent of ['', null, 1, {}, 'revision:2', `${earlier}0`]) {
    const malformed = await send({ action: 'delete', id, expectedContent });
    assert.deepEqual([malformed.status, malformed.body.errorCode], [400, MANAGEMENT_ERROR_CODES.INVALID_REQUEST]);
  }
  // The earlier refusals still come first.
  assert.equal((await send({ action: 'delete', id }, {})).status, 401);
  assert.equal((await send({ action: 'delete', id: 'short' })).status, 400);
  assert.equal((await send({ action: 'delete', id, extra: true })).status, 400);
  assert.equal((await send({ action: 'delete', id: 'watchlist-missing1' })).status, 404);
  assert.equal(store.writes, writes);
  assert.equal(store.entry?.data, stored);

  // The confirmed copy changes between the read and the write, so the retried deletion is refused.
  const confirmed = await contentOf(id);
  beforeWrite = () => send({ action: 'update', id, enabled: true });
  const overtaken = await send({ action: 'delete', id, expectedContent: confirmed });
  assert.deepEqual([overtaken.status, overtaken.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]);
  assert.deepEqual((await lists()).map(item => [item.id, item.enabled]), [[id, true], [other, true]]);

  // A write to another list only causes the retry. The confirmed copy alone is deleted.
  const current = await contentOf(id);
  beforeWrite = () => send({ action: 'update', id: other, enabled: false });
  const removed = await send({ action: 'delete', id, expectedContent: current });
  assert.deepEqual([removed.status, removed.body.action], [200, 'deleted']);
  assert.deepEqual((await lists()).map(item => [item.id, item.enabled]), [[other, false]]);
});

test('a replacement needs the content that was reviewed, even when another write lands first', async () => {
  const store = new FakeBlobStore();
  let sequence = 0;
  let beforeWrite: (() => Promise<unknown>) | null = null;
  const options: ManagementFunctionOptions = {
    env: readyEnv(), now: () => Date.parse(NOW), randomUUID: () => `generated-${String(++sequence).padStart(8, '0')}`,
    blobStoreFactory: () => ({
      getWithMetadata: store.getWithMetadata.bind(store),
      async set(...args) {
        const first = beforeWrite;
        beforeWrite = null;
        if (first) await first();
        return store.set(...args);
      },
    }),
  };
  const send = async (command: Record<string, unknown>) => {
    const response = await runScheduledMonitorManagementFunction(commandEvent(command), options);
    return { status: response.statusCode, body: JSON.parse(response.body || '') };
  };
  const lists = async (): Promise<HostedWatchlist[]> => (
    JSON.parse((await runScheduledMonitorManagementFunction(event(), options)).body || '').state.watchlists
  );
  const contentOf = async (id: string) => requiredValue((await lists()).find(item => item.id === id)).contentToken;
  const shown = async () => (await lists()).map(item => [item.name, item.enabled, item.entry.results.map(row => row.domain)]);
  const id: string = (await send({ action: 'create', name: 'Priority domains', entry: fixtureEntry(), intervalHours: 24 })).body.id;
  const other: string = (await send({ action: 'create', name: 'Unrelated', entry: fixtureEntry(['gamma.invalid']), intervalHours: 24 })).body.id;
  const earlier = await contentOf(id);
  assert.equal((await send({ action: 'update', id, intervalHours: 12 })).status, 200);
  const replacement = { action: 'update', id, entry: fixtureEntry(['beta.invalid']) };

  const writes = store.writes, stored = store.entry?.data;
  for (const unnamed of [replacement, { ...replacement, enabled: false }, { ...replacement, name: 'Renamed', intervalHours: 6 }]) {
    const refused = await send(unnamed);
    assert.deepEqual([refused.status, refused.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]);
    assert.match(refused.body.error, /nothing was changed.*refresh.*review/iu);
  }
  const stale = await send({ ...replacement, expectedContent: earlier });
  assert.deepEqual([stale.status, stale.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]);
  for (const expectedContent of ['', null, 1, {}, 'revision:2', `${earlier}0`]) {
    const malformed = await send({ ...replacement, expectedContent });
    assert.deepEqual([malformed.status, malformed.body.errorCode], [400, MANAGEMENT_ERROR_CODES.INVALID_REQUEST]);
  }
  assert.equal(store.writes, writes);
  assert.equal(store.entry?.data, stored);

  // The reviewed copy changes between the read and the write, so the retried replacement is refused and that change is kept.
  const reviewed = await contentOf(id);
  beforeWrite = () => send({ action: 'update', id, enabled: false });
  const overtaken = await send({ ...replacement, expectedContent: reviewed });
  assert.deepEqual([overtaken.status, overtaken.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]);
  assert.deepEqual(await shown(), [['Priority domains', false, ['alpha.invalid']], ['Unrelated', true, ['gamma.invalid']]]);

  // A write to another list only causes the retry.
  const current = await contentOf(id);
  beforeWrite = () => send({ action: 'update', id: other, enabled: false });
  const replaced = await send({ ...replacement, expectedContent: current });
  assert.deepEqual([replaced.status, replaced.body.action], [200, 'updated']);
  assert.deepEqual(await shown(), [['Priority domains', false, ['beta.invalid']], ['Unrelated', false, ['gamma.invalid']]]);
});

test('a change from another version is refused before storage is opened, and the current page can then make it', async () => {
  const item = createScheduledWatchlist({ id: 'watchlist-00000001', name: 'Priority domains', entry: fixtureEntry(), intervalHours: 24, now: NOW });
  const store = new FakeBlobStore();
  // Saved by the earlier release, whose lists did not record changes awaiting review, while its page was still open.
  const earlier = { ...item, entry: { ...item.entry, outstanding: undefined } };
  const original = encryptScheduledMonitorState({ ...emptyScheduledMonitorState(), version: 1, watchlists: [earlier] }, key, namespace);
  store.entry = { data: original, etag: '"v0"', metadata: {} };
  let opened = 0;
  const options: ManagementFunctionOptions = {
    env: readyEnv(), now: () => Date.parse(NOW), randomUUID: () => 'generated-00000001',
    blobStoreFactory: () => { opened += 1; return store; },
  };
  const send = async (body: unknown) => {
    const response = await runScheduledMonitorManagementFunction(event('POST', JSON.stringify(body)), options);
    return { status: response.statusCode, body: JSON.parse(response.body || '') };
  };
  const read = async () => JSON.parse((await runScheduledMonitorManagementFunction(event(), options)).body || '');

  const pause = { action: 'update', id: item.id, enabled: false };
  const remove = { action: 'delete', id: item.id, expectedContent: (await read()).state.watchlists[0].contentToken };
  const bare = [
    { action: 'create', name: 'Second list', entry: fixtureEntry(['beta.invalid']), intervalHours: 24 },
    pause, { action: 'update', id: item.id, entry: fixtureEntry(['beta.invalid']) },
    { action: 'delete', id: item.id }, remove,
    { action: 'review', id: item.id, reviews: [{ domain: 'alpha.invalid', token: 'fixture' }] },
  ];
  const stateVersion = 2;
  const mismatched = [
    ...bare,
    { command: pause }, { stateVersion }, { stateVersion, ...pause },
    ...[stateVersion - 1, stateVersion + 1, String(stateVersion), null, [stateVersion]].map(version => ({ stateVersion: version, command: pause })),
    ...bare.map(command => ({ ...command, stateVersion, command })),
    { stateVersion, command: pause, commands: [pause] },
    ...[null, 'update', [pause]].map(command => ({ stateVersion, command })),
    [{ stateVersion, command: pause }], null, 'update',
  ];
  opened = 0;
  for (const body of mismatched) {
    const refused = await send(body);
    assert.deepEqual([refused.status, refused.body.errorCode], [409, SCHEDULED_MONITOR_VERSION_MISMATCH], JSON.stringify(body));
    assert.match(refused.body.error, /nothing was changed.*reload the page/iu);
    // Released pages show a refusal only up to this length.
    assert.ok(refused.body.error.length <= 300);
  }
  assert.equal(opened, 0);
  // The deployed entry point applies the same rule.
  const deployed = await runScheduledMonitorManagementRequest(new Request('https://console.example/api/scheduled-monitor', {
    method: 'POST', headers: authenticatedHeaders(), body: JSON.stringify(pause),
  }), { deploy: { published: true } }, options);
  assert.equal(deployed.status, 409);
  assert.equal(opened, 0);

  // Inside a current envelope the existing command checks still decide, and none of these is saved.
  for (const command of [{ stateVersion, command: pause }, { ...pause, stateVersion }, { ...pause, action: 'remove' }, { action: 'update', id: item.id }]) {
    const malformed = await send(wrapScheduledMonitorCommand(command));
    assert.deepEqual([malformed.status, malformed.body.errorCode], [400, MANAGEMENT_ERROR_CODES.INVALID_REQUEST], JSON.stringify(command));
  }
  assert.equal((await send(wrapScheduledMonitorCommand({ action: 'delete', id: item.id }))).body.errorCode, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED);

  const reloaded = await read();
  assert.equal(reloaded.state.version, stateVersion);
  assert.deepEqual(reloaded.state.watchlists.map((list: { id: string; enabled: boolean }) => [list.id, list.enabled]), [[item.id, true]]);
  assert.equal(store.writes, 0);
  assert.equal(store.entry?.data, original);

  assert.equal((await send(wrapScheduledMonitorCommand(pause))).body.action, 'updated');
  const paused = (await read()).state.watchlists[0];
  assert.equal(paused.enabled, false);
  const removed = await send(wrapScheduledMonitorCommand({ ...remove, expectedContent: paused.contentToken }));
  assert.deepEqual([removed.status, removed.body.state.watchlists], [200, []]);
  assert.equal(store.writes, 2);
});

test('surfaces count-only recovery before and during the write that cleans encrypted state', async () => {
  const store = new FakeBlobStore();
  const item = createScheduledWatchlist({
    id: 'watchlist-00000001',
    name: 'Priority domains',
    entry: fixtureEntry(),
    intervalHours: 24,
    now: NOW,
  });
  const corrupted = {
    ...emptyScheduledMonitorState(),
    watchlists: [
      { ...item, status: 'running', privateValue: 'private watchlist value' },
      { name: 'Malformed', target: 'private-target.invalid' },
    ],
    activeRun: {
      id: 'active-run-000001',
      watchlistId: item.id,
      watchlistRevision: 99,
      lease: { token: 'placeholder' },
    },
  };
  store.entry = {
    data: encryptScheduledMonitorState(corrupted, key, namespace),
    etag: '"v0"',
    metadata: {},
  };
  const options: ManagementFunctionOptions = {
    env: readyEnv(),
    blobStoreFactory: () => store,
    now: () => Date.parse(NOW),
  };

  const read = await runScheduledMonitorManagementFunction(event(), options);
  const readBody = JSON.parse(read.body || '');
  assert.equal(read.statusCode, 200);
  assert.equal(readBody.recovery.recoveredItems, 4);
  assert.deepEqual(readBody.recovery.categories, {
    invalidWatchlists: 1,
    duplicateIdentifiers: 0,
    duplicateNames: 0,
    truncatedInputs: 0,
    normalisedWatchlists: 1,
    invalidActiveRuns: 1,
    releasedMalformedLeases: 0,
    resetInconsistentStatuses: 1,
  });
  assert.doesNotMatch(read.body || '', /private watchlist value|private-target|placeholder/u);
  assert.equal(store.writes, 0);

  const update = await runScheduledMonitorManagementFunction(commandEvent({
    action: 'update',
    id: item.id,
    enabled: false,
  }), options);
  const updateBody = JSON.parse(update.body || '');
  assert.equal(update.statusCode, 200);
  assert.deepEqual(updateBody.recovery, readBody.recovery);
  assert.doesNotMatch(update.body || '', /private watchlist value|private-target|placeholder/u);
  assert.equal(store.writes, 1);
  assert.equal(store.entry?.data.includes('private-target.invalid'), false);

  const settled = JSON.parse((await runScheduledMonitorManagementFunction(event(), options)).body || '');
  assert.equal(settled.recovery, null);
});

/** One hosted list with a change that waits for review, behind a store that can save a write and lose its reply. */
function retryHarness(domains = ['alpha.invalid'], readClock?: () => number) {
  const store = new FakeBlobStore();
  const row = (registrarName: string, observedAt: string) => ({
    domain: 'alpha.invalid', scanDepth: 'fast', availability: 'registered', registrationSource: 'rdap', registrarName, observedAt, mutationTypes: [],
  });
  const item = createScheduledWatchlist({ id: 'watchlist-00000001', name: 'Priority domains', entry: fixtureEntry(domains), intervalHours: 24, now: NOW });
  const checked = [['First Registrar', '2026-07-16T10:00:00.000Z'], ['Second Registrar', '2026-07-16T11:00:00.000Z']] as const;
  const entry = checked.reduce<typeof item.entry>((current, [registrar, checkedAt]) => (
    appendWatchlistScan(current, domains.map(domain => ({ ...row(registrar, checkedAt), domain })), { checkedAt, mode: 'fast' }).entry as never
  ), item.entry);
  store.entry = {
    data: encryptScheduledMonitorState({ ...emptyScheduledMonitorState(), watchlists: [{ ...item, entry }] }, key, namespace), etag: '"v0"', metadata: {},
  };
  let sequence = 1;
  let clock = Date.parse(NOW);
  let interruption: { saved: boolean; next: () => Promise<unknown> } | null = null;
  const options: ManagementFunctionOptions = {
    env: readyEnv(), now: readClock ?? (() => (clock += 1_000)), randomUUID: () => `generated-${String(++sequence).padStart(8, '0')}`,
    blobStoreFactory: () => ({
      getWithMetadata: store.getWithMetadata.bind(store),
      async set(...args) {
        const current = interruption;
        interruption = null;
        // The client resends a write whose reply was lost, and the resend is refused.
        if (current?.saved) await store.set(...args);
        await current?.next();
        return store.set(...args);
      },
    }),
  };
  const send = async (command: Record<string, unknown>) => {
    const response = await runScheduledMonitorManagementFunction(commandEvent(command), options);
    return { status: response.statusCode, body: JSON.parse(response.body || '') };
  };
  const lists = async (): Promise<HostedWatchlist[]> => (
    JSON.parse((await runScheduledMonitorManagementFunction(event(), options)).body || '').state.watchlists
  );
  /** The commands that a page would send for the list as it is stored now. */
  const commands = async () => {
    const current = requiredValue((await lists())[0]);
    const reviews = watchlistOutstanding(current.entry as never).members.flatMap((member) => {
      const view = outstandingForReview(member, null);
      return view ? [{ domain: member.domain, token: outstandingReviewToken(view) }] : [];
    });
    return {
      create: { action: 'create', name: 'Second list', entry: fixtureEntry(['beta.invalid']), intervalHours: 24 },
      pause: { action: 'update', id: item.id, enabled: false },
      replace: { action: 'update', id: item.id, entry: fixtureEntry(['gamma.invalid']), expectedContent: current.contentToken },
      review: { action: 'review', id: item.id, reviews },
      delete: { action: 'delete', id: item.id, expectedContent: current.contentToken },
    };
  };
  const waiting = async () => (await commands()).review.reviews.length;
  return { store, id: item.id, send, lists, commands, waiting,
    loseReply: (next: () => Promise<unknown> = async () => {}) => { interruption = { saved: true, next }; },
    overtake: (next: () => Promise<unknown>) => { interruption = { saved: false, next }; } };
}

test('a change that was saved before its reply was lost is confirmed once, and repeating it has no second effect', async () => {
  const cases: readonly (readonly [keyof Awaited<ReturnType<ReturnType<typeof retryHarness>['commands']>>, string, number, string])[] = [
    ['create', 'created', 409, MANAGEMENT_ERROR_CODES.NAME_CONFLICT],
    ['pause', 'updated', 200, 'unchanged'],
    ['replace', 'updated', 409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED],
    ['review', 'reviewed', 409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED],
    ['delete', 'deleted', 404, MANAGEMENT_ERROR_CODES.NOT_FOUND],
  ];
  for (const [kind, action, repeatedStatus, repeated] of cases) {
    const harness = retryHarness();
    const command = (await harness.commands())[kind];
    assert.equal(await harness.waiting(), 1);
    harness.loseReply();
    const saved = await harness.send(command);
    assert.deepEqual([saved.status, saved.body.action], [200, action], kind);
    assert.deepEqual(saved.body.state.watchlists, await harness.lists(), kind);
    if (kind === 'create') assert.deepEqual((await harness.lists()).map((list) => list.id), [harness.id, saved.body.id]);
    if (kind === 'review') assert.equal(await harness.waiting(), 0);

    const stored = harness.store.entry?.data;
    const again = await harness.send(command);
    assert.deepEqual([again.status, again.body.errorCode ?? again.body.action], [repeatedStatus, repeated], kind);
    assert.equal(harness.store.entry?.data, stored, kind);
    // The next change starts from the confirmed copy as usual.
    if (kind !== 'delete') {
      assert.equal((await harness.send((await harness.commands()).delete)).body.action, 'deleted', kind);
    }
  }
});

test('a saved change that another write follows before it is confirmed is never called refused', async () => {
  const unconfirmed = async (run: (harness: ReturnType<typeof retryHarness>) => Promise<{ status: number; body: { error: string; errorCode: string } }>) => {
    const harness = retryHarness();
    const answer = await run(harness);
    assert.deepEqual([answer.status, answer.body.errorCode], [503, SCHEDULED_MONITOR_UNAVAILABLE_CODE]);
    assert.match(answer.body.error, /not confirmed.*refresh/iu);
    return harness;
  };

  // Another person renames the new list. Creating it again would schedule the same domains twice.
  const created = await unconfirmed(async (harness) => {
    harness.loseReply(async () => harness.send({ action: 'update', id: requiredValue((await harness.lists())[1]).id, name: 'Renamed' }));
    return harness.send((await harness.commands()).create);
  });
  assert.deepEqual((await created.lists()).map((list) => list.name), ['Priority domains', 'Renamed']);

  // A scheduled check adds history without a new revision, and another person's change adds a revision.
  const followers: readonly ((harness: ReturnType<typeof retryHarness>) => Promise<unknown>)[] = [
    (harness) => createScheduledMonitorRepository({ env: readyEnv(), store: createNetlifyBlobVersionedTextStore(harness.store) })
      .update((state) => ({ result: null, state: { ...state, watchlists: state.watchlists.map((list) => ({
        ...list, updatedAt: '2026-07-16T12:05:00.000Z', lastRunAt: '2026-07-16T12:05:00.000Z',
      })) } })),
    (harness) => harness.send({ action: 'update', id: harness.id, intervalHours: 12 }),
  ];
  for (const follow of followers) {
    const replaced = await unconfirmed(async (harness) => {
      const { replace } = await harness.commands();
      harness.loseReply(() => follow(harness));
      return harness.send(replace);
    });
    assert.deepEqual((await replaced.lists()).map((list) => list.entry.results.map((result) => result.domain)), [['gamma.invalid']]);
    const reviewed = await unconfirmed(async (harness) => {
      const { review } = await harness.commands();
      harness.loseReply(() => follow(harness));
      return harness.send(review);
    });
    assert.equal(await reviewed.waiting(), 0);
  }

  // Another person replaces the list, so the reviewed domain and its review are both gone.
  const dropped = await unconfirmed(async (harness) => {
    harness.loseReply(async () => harness.send((await harness.commands()).replace));
    return harness.send((await harness.commands()).review);
  });
  assert.deepEqual((await dropped.lists()).map((list) => list.entry.results.map((result) => result.domain)), [['gamma.invalid']]);
});

test('a saved change whose reply was lost is never applied again over a later decision', async () => {
  const cases: readonly (readonly [Record<string, unknown>, Record<string, unknown>])[] = [
    [{ enabled: false }, { enabled: true }],
    [{ intervalHours: 12 }, { intervalHours: 6 }],
    [{ name: 'First name' }, { name: 'Later name' }],
    [{ enabled: false, intervalHours: 12 }, { enabled: true }],
  ];
  for (const [first, later] of cases) {
    const harness = retryHarness();
    const { writes } = harness.store;
    let decided: HostedWatchlist[] = [];
    harness.loseReply(async () => {
      const answer = await harness.send({ action: 'update', id: harness.id, ...later });
      assert.deepEqual([answer.status, answer.body.action], [200, 'updated']);
      decided = answer.body.state.watchlists;
    });
    const answer = await harness.send({ action: 'update', id: harness.id, ...first });
    assert.deepEqual([answer.status, answer.body.errorCode], [503, SCHEDULED_MONITOR_UNAVAILABLE_CODE]);
    assert.match(answer.body.error, /not confirmed.*refresh/iu);
    // Two commits, then one refused resend. No further request overwrites the later decision.
    assert.equal(harness.store.writes - writes, 3);
    assert.equal(harness.store.entry?.etag, '"v2"');
    assert.deepEqual(await harness.lists(), decided);
    assert.partialDeepStrictEqual(decided[0], { ...later, revision: 3 });
    // Asked again after a refresh, the same change is a new decision.
    assert.equal((await harness.send({ action: 'update', id: harness.id, ...first })).body.action, 'updated');
    assert.partialDeepStrictEqual((await harness.lists())[0], first);
  }

  // A new list that someone has already deleted is not scheduled again.
  const harness = retryHarness();
  const { create } = await harness.commands();
  harness.loseReply(async () => {
    const added = requiredValue((await harness.lists())[1]);
    assert.equal((await harness.send({ action: 'delete', id: added.id, expectedContent: added.contentToken })).body.action, 'deleted');
  });
  assert.equal((await harness.send(create)).status, 503);
  assert.deepEqual((await harness.lists()).map((list) => list.id), [harness.id]);
  assert.equal((await harness.send(create)).body.action, 'created');
});

test('a saved change whose reply was lost is confirmed when a later write left it in place', async () => {
  for (const later of [{ intervalHours: 12 }, { name: 'Later name' }, { enabled: false }]) {
    const harness = retryHarness();
    const { writes } = harness.store;
    harness.loseReply(() => harness.send({ action: 'update', id: harness.id, ...later }));
    const answer = await harness.send({ action: 'update', id: harness.id, enabled: false });
    // A no-op from the second writer leaves the original encrypted copy available to confirm.
    const commits = 'enabled' in later ? 1 : 2;
    assert.deepEqual([answer.status, answer.body.action], [200, commits === 1 ? 'updated' : 'unchanged']);
    assert.equal(harness.store.writes - writes, commits + 1);
    assert.equal(harness.store.entry?.etag, `"v${commits}"`);
    assert.deepEqual(await harness.lists(), answer.body.state.watchlists);
    assert.partialDeepStrictEqual(answer.body.state.watchlists[0], { ...later, enabled: false });
  }
});

test('a change that another write overtakes before it is saved is still refused', async () => {
  for (const kind of ['replace', 'delete'] as const) {
    const harness = retryHarness();
    const commands = await harness.commands();
    harness.overtake(() => harness.send(commands.pause));
    const refused = await harness.send(commands[kind]);
    assert.deepEqual([refused.status, refused.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED], kind);
    assert.deepEqual((await harness.lists()).map((list) => [list.enabled, list.entry.results[0]?.domain]), [[false, 'alpha.invalid']]);
  }
  // An unrelated setting that was saved first does not matter, and both are kept.
  const unrelated = retryHarness();
  unrelated.overtake(() => unrelated.send({ action: 'update', id: unrelated.id, intervalHours: 12 }));
  assert.equal((await unrelated.send((await unrelated.commands()).pause)).body.action, 'updated');
  assert.deepEqual((await unrelated.lists()).map((list) => [list.enabled, list.intervalHours]), [[false, 12]]);
  // Another person reviews the same change first. A change that leaves the reviewed evidence alone does not matter.
  for (const [first, status, answer] of [['review', 409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED], ['pause', 200, 'reviewed']] as const) {
    const harness = retryHarness();
    const commands = await harness.commands();
    harness.overtake(() => harness.send(commands[first]));
    const second = await harness.send(commands.review);
    assert.deepEqual([second.status, second.body.errorCode ?? second.body.action], [status, answer], first);
    assert.equal(await harness.waiting(), 0);
  }
});

test('a review on a different member at the attempted time cannot mask a competing review', async () => {
  let at = Date.parse(NOW);
  const harness = retryHarness(['alpha.invalid', 'beta.invalid'], () => at);
  const { review } = await harness.commands();
  const one = (domain: string) => ({ ...review, reviews: review.reviews.filter(item => item.domain === domain) });
  assert.equal((await harness.send(one('beta.invalid'))).status, 200);
  const alpha = one('alpha.invalid');
  harness.overtake(async () => {
    at += 1_000;
    assert.equal((await harness.send(alpha)).status, 200);
  });
  const later = await harness.send(alpha);
  assert.deepEqual([later.status, later.body.errorCode], [409, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED]);
  assert.equal(await harness.waiting(), 0);
});

test('a storage failure during a change is reported as not confirmed, because the change may be saved', async () => {
  const store = new FakeBlobStore();
  const options: ManagementFunctionOptions = {
    env: readyEnv(), now: () => Date.parse(NOW), randomUUID: () => 'generated-00000001',
    blobStoreFactory: () => ({
      getWithMetadata: store.getWithMetadata.bind(store),
      async set(...args) { await store.set(...args); throw new Error('private provider detail'); },
    }),
  };
  const response = await runScheduledMonitorManagementFunction(commandEvent({
    action: 'create', name: 'Priority domains', entry: fixtureEntry(), intervalHours: 24,
  }), options);
  const body = JSON.parse(response.body || '');
  assert.deepEqual([response.statusCode, body.errorCode], [503, SCHEDULED_MONITOR_UNAVAILABLE_CODE]);
  assert.match(body.error, /not confirmed.*refresh/iu);
  assert.doesNotMatch(body.error, /private provider detail/u);
  assert.equal(store.writes, 1);
  const read = await runScheduledMonitorManagementFunction(event(), options);
  assert.equal(JSON.parse(read.body || '').state.watchlists.length, 1);
});

test('maps expected conflicts and hides unexpected storage failures', async () => {
  const store = new FakeBlobStore();
  const options = {
    env: readyEnv(),
    blobStoreFactory: () => store,
    now: () => Date.parse(NOW),
    randomUUID: () => 'generated-00000001',
  };
  const command = {
    action: 'create', name: 'Priority domains', entry: fixtureEntry(), intervalHours: 24,
  };
  const created = await runScheduledMonitorManagementFunction(
    commandEvent(command), options,
  );
  assert.equal(created.statusCode, 200);
  const createdId = JSON.parse(created.body || '').state.watchlists[0].id as string;
  const writes = store.writes, stored = store.entry?.data;
  const stale = await runScheduledMonitorManagementFunction(commandEvent({
    action: 'update', id: createdId, entry: fixtureEntry(), expectedContent: `watchlist-content-v1:${'0'.repeat(64)}`,
  }), options);
  assert.equal(stale.statusCode, 409);
  assert.equal(JSON.parse(stale.body || '').errorCode, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED);
  assert.equal(store.writes, writes);
  assert.equal(store.entry?.data, stored);
  const duplicate = await runScheduledMonitorManagementFunction(
    commandEvent(command), options,
  );
  assert.equal(duplicate.statusCode, 409);
  assert.equal(JSON.parse(duplicate.body || '').errorCode, MANAGEMENT_ERROR_CODES.NAME_CONFLICT);

  const failed = await runScheduledMonitorManagementFunction(event(), {
    env: readyEnv(),
    blobStoreFactory: () => ({
      async getWithMetadata() { throw new Error('private provider detail'); },
      async set() { return { modified: false }; },
    }),
  });
  assert.equal(failed.statusCode, 503);
  assert.equal((failed.body || '').includes('private provider detail'), false);
  assert.equal(JSON.parse(failed.body || '').errorCode, SCHEDULED_MONITOR_UNAVAILABLE_CODE);
});

test('unreadable encrypted state requests operator recovery without changing the stored object', async () => {
  const original = encryptScheduledMonitorState(emptyScheduledMonitorState(), key, namespace);
  for (const kind of ['wrong-key', 'ciphertext', 'malformed']) {
    const store = new FakeBlobStore();
    const envelope = JSON.parse(original);
    envelope.ciphertext = `${envelope.ciphertext[0] === 'A' ? 'B' : 'A'}${envelope.ciphertext.slice(1)}`;
    store.entry = { data: kind === 'malformed' ? '{' : kind === 'ciphertext' ? JSON.stringify(envelope) : original, etag: '"unreadable"', metadata: {} };
    const before = structuredClone(store.entry);
    const env = { ...readyEnv(), ...(kind === 'wrong-key' ? { [KEY_ENV]: randomBytes(32).toString('base64') } : {}) };
    const response = await runScheduledMonitorManagementFunction(event(), { env, blobStoreFactory: () => store });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(JSON.parse(response.body!), {
      error: 'Stored monitoring data cannot be opened with the current configuration. The deployment operator must check the data key and namespace or follow the recovery/reset procedure in the operations guide. No stored data was changed.',
      errorCode: 'SCHEDULED_MONITOR_STATE_UNREADABLE',
    });
    assert.equal(store.writes, 0);
    assert.deepEqual(store.entry, before);
    assert.equal(new Headers(response.headers).get('cache-control'), 'no-store');
  }
});

test('applies a dedicated authenticated-session rate ceiling before Blob work', async () => {
  const headers = authenticatedHeaders();
  let constructions = 0;
  let response: Awaited<ReturnType<typeof runScheduledMonitorManagementFunction>> | undefined;
  for (let index = 0; index < 61; index += 1) {
    response = await runScheduledMonitorManagementFunction(event('GET', null, headers), {
      env: {},
      blobStoreFactory: () => { constructions += 1; return new FakeBlobStore(); },
    });
    if (response.statusCode === 429) break;
  }
  assert.ok(response);
  assert.equal(response.statusCode, 429);
  assert.equal(new Headers(response.headers).get('Cache-Control'), 'no-store');
  assert.ok(Number(new Headers(response.headers).get('Retry-After')) >= 1);
  assert.equal(JSON.parse(response.body || '').errorCode, 'RATE_LIMITED');
  assert.equal(constructions, 0);
});
