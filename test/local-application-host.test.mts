import assert from 'node:assert/strict';
import { chmod, lstat, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import express from 'express';
import { unzipSync, zipSync } from 'fflate';
import { startLocalApplication, type LocalApplicationInstance } from '../lib/local-application-host.mts';
import { LOCAL_WORKSPACE_FILE } from '../lib/local-application-store.mts';
import { PRERENDERED_ROUTES } from '../lib/prerendered-routes.mts';
import { BrowserLocalDataProvider } from '../frontend/src/lib/browser-local-data.ts';
import { FILESYSTEM_COLLECTIONS, CASES_COLLECTION, CASE_VIEWS_COLLECTION, INVESTIGATION_TEMPLATES_COLLECTION, WATCHLISTS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions.ts';
import { createLocalApplicationStorage, readLocalApplicationInfo } from '../frontend/src/lib/local-application-storage.ts';
import { isClosedSection } from '../frontend/src/lib/local-context-load.ts';
import { currentCaseFixture } from './support/current-case.mts';
import { frozenRows, PLAIN, writeFrozenDatabase } from './support/frozen-workspace.mts';
import { COOKIE_NAME, isValidSessionToken, parseCookies } from '../lib/auth.mts';
import { API_RATE_LIMIT, LOGIN_RATE_LIMIT } from '../lib/rate-limit.mts';

async function fixture(run: (value: {
  workspace: string; buildDirectory: string; application: ReturnType<typeof express>; calls: () => number;
}) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'local-application-test-'));
  const buildDirectory = path.join(root, 'build'), workspace = path.join(root, 'workspace');
  await mkdir(buildDirectory);
  for (const route of PRERENDERED_ROUTES) {
    const filename = path.join(buildDirectory, route === '/' ? 'index.html' : `${route.slice(1)}.html`);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, '<!doctype html><html lang="en"><head><title>Local fixture</title></head><body>Fixture</body></html>');
  }
  let calls = 0;
  const application = express();
  application.get('/api/capabilities', (_request, response) => response.json({ fixture: true }));
  application.post('/api/fixture-collection', (request, response) => {
    calls++; response.json({ fixture: true, authenticated: isValidSessionToken(parseCookies(request.headers.cookie)[COOKIE_NAME]) });
  });
  application.get('/asset.js', (_request, response) => response.type('js').send('export const fixture=true;'));
  try { await run({ workspace, buildDirectory, application, calls: () => calls }); }
  finally { await rm(root, { recursive: true, force: true }); }
}

async function session(instance: LocalApplicationInstance) {
  const response = await fetch(`${instance.origin}/api/local-session`, { method: 'POST', headers: {
    Origin: instance.origin, 'Content-Type': 'application/json',
  }, body: JSON.stringify({ token: new URL(instance.launchUrl).hash.slice(1) }) });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/u); assert.match(cookie, /SameSite=Lax/u);
  return cookie.split(';')[0]!;
}

function authenticatedFetch(instance: LocalApplicationInstance, cookie: string): typeof fetch {
  return (input, init) => {
    assert.equal(new URL(String(input)).origin, instance.origin, 'fixture transport must stay on its owned loopback origin');
    const headers = new Headers(init?.headers);
    headers.set('Origin', instance.origin); headers.set('Cookie', cookie);
    return fetch(input, { ...init, headers });
  };
}

function provider(instance: LocalApplicationInstance, fetchImpl: typeof fetch) {
  return new BrowserLocalDataProvider({ storageAdapter: createLocalApplicationStorage(instance.origin, instance.workspaceId, fetchImpl), timeoutMs: 60_000 });
}

test('workspace information distinguishes omitted format metadata from a validated launch format', () => {
  const info = { version: 1, workspaceId: '00000000-0000-4000-8000-000000000001', directory: '/selected/workspace',
    storage: 'filesystem', encryptedAtRest: false, offline: true };
  assert.deepEqual(readLocalApplicationInfo(info, info.workspaceId), info);
  assert.equal(readLocalApplicationInfo({ ...info, workspaceFormatVersionAtLaunch: 1 }, info.workspaceId).workspaceFormatVersionAtLaunch, 1);
  for (const value of [0, 2, '1', null, undefined]) {
    assert.throws(() => readLocalApplicationInfo({ ...info, workspaceFormatVersionAtLaunch: value }, info.workspaceId), { code: 'LOCAL_DATA_WORKSPACE_CHANGED' });
  }
  assert.throws(() => readLocalApplicationInfo(info, '00000000-0000-4000-8000-000000000002'), { code: 'LOCAL_DATA_WORKSPACE_CHANGED' });
  assert.throws(() => readLocalApplicationInfo({ ...info, unlocked: true }, info.workspaceId), /unsupported or malformed/);
});

test('anonymous requests cannot consume admitted session capacity; global and launch bounds remain separate', async context => fixture(async options => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const instance = await startLocalApplication({ ...options, create: true, offline: true });
  try {
    const cookie = await session(instance);
    for (let index = 0; index < LOGIN_RATE_LIMIT.limit; index++) {
      const response = await fetch(`${instance.origin}/api/session`, { headers: { Origin: instance.origin } });
      assert.equal(response.status, 200); await response.arrayBuffer();
    }
    const anonymousDenied = await fetch(`${instance.origin}/api/session`, { headers: { Origin: instance.origin } });
    assert.equal(anonymousDenied.status, 429); await anonymousDenied.arrayBuffer();
    const send = authenticatedFetch(instance, cookie);
    // The original aggregate authenticated capacity remains available in full.
    for (let index = 0; index < API_RATE_LIMIT.limit; index++) {
      const response = await send(`${instance.origin}/api/session`);
      assert.equal(response.status, 200); await response.arrayBuffer();
    }
    const denied = await authenticatedFetch(instance, cookie)(`${instance.origin}/api/local-workspace/commit`, {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: 'not a transaction',
    });
    assert.equal(denied.status, 429);
    assert.equal(Number(denied.headers.get('retry-after')), API_RATE_LIMIT.windowMs / 1000);
    assert.equal((await denied.json()).committed, false);
    assert.equal(options.calls(), 0);
    // Storage/session traffic cannot consume the separate launch-link bucket.
    now += 1;
    const anotherCookie = await session(instance);
    assert.notEqual(anotherCookie, cookie);
    const globallyDenied = await authenticatedFetch(instance, anotherCookie)(`${instance.origin}/api/session`);
    assert.equal(globallyDenied.status, 429, 'another session cannot bypass the aggregate ceiling');
    await globallyDenied.arrayBuffer();
    for (let index = 2; index < LOGIN_RATE_LIMIT.limit; index++) {
      const response = await fetch(`${instance.origin}/api/local-session`, { method: 'POST',
        headers: { Origin: instance.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: '0'.repeat(64) }) });
      assert.equal(response.status, 401); await response.arrayBuffer();
    }
    const launchDenied = await fetch(`${instance.origin}/api/local-session`, { method: 'POST',
      headers: { Origin: instance.origin, 'Content-Type': 'application/json' }, body: 'not JSON' });
    assert.equal(launchDenied.status, 429);
    assert.equal(Number(launchDenied.headers.get('retry-after')), LOGIN_RATE_LIMIT.windowMs / 1000);
    assert.equal((await launchDenied.json()).committed, false);
  } finally { await instance.close(); }
}));

test('local host binds only loopback, authenticates storage, confines origins and leaves collection offline', async () => fixture(async options => {
  const previous = process.env.SESSION_SECRET;
  const instance = await startLocalApplication({ ...options, create: true, offline: true });
  try {
    assert.match(instance.origin, /^http:\/\/127\.0\.0\.1:\d+$/u);
    assert.equal(new URL(instance.launchUrl).search, '');
    const page = await fetch(`${instance.origin}/dashboard`);
    assert.equal(page.status, 200); assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    const html = await page.text();
    assert.match(html, /name="whoisleuth-local-application" content="1"/u);
    assert.ok(html.includes(instance.workspaceId)); assert.ok(!html.includes(instance.directory));
    for (const route of ['/index.html', '/dashboard.html', '/login.html']) {
      const response = await fetch(`${instance.origin}${route}`, { redirect: 'manual' });
      assert.equal(response.status, 308);
    }
    for (const route of ['/missing.html', '/%64ashboard']) assert.ok((await fetch(`${instance.origin}${route}`)).status >= 400);
    for (const headers of [
      { Origin: 'https://outside.example' }, { Host: 'outside.example' }, { 'X-Forwarded-Host': 'outside.example' },
      { Forwarded: 'host=outside.example' }, { 'Sec-Fetch-Site': 'cross-site' },
    ]) {
      const status = await new Promise<number>((resolve, reject) => {
        const request = httpRequest(`${instance.origin}/dashboard`, { headers }, response => {
          response.resume(); response.on('end', () => resolve(response.statusCode!));
        });
        request.on('error', reject); request.end();
      });
      assert.equal(status, 403, JSON.stringify(headers));
    }
    const duplicateHost = await new Promise<number>(resolve => {
      const request = httpRequest(`${instance.origin}/dashboard`, { headers: ['Host', new URL(instance.origin).host, 'Host', new URL(instance.origin).host] }, response => {
        response.resume(); response.on('end', () => resolve(response.statusCode!));
      }); request.end();
    });
    assert.equal(duplicateHost, 403);
    assert.equal((await fetch(`${instance.origin}/api/local-workspace/info`, { headers: { Origin: instance.origin } })).status, 401);
    assert.equal((await fetch(`${instance.origin}/api/local-session`, { method: 'POST', headers: { Origin: instance.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: '0'.repeat(64) }) })).status, 401);
    const cookie = await session(instance), send = authenticatedFetch(instance, cookie);
    assert.equal((await send(`${instance.origin}/api/session`)).status, 200);
    const info = await (await send(`${instance.origin}/api/local-workspace/info`)).json();
    assert.equal(info.workspaceId, instance.workspaceId); assert.equal(info.directory, instance.directory);
    assert.equal(info.encryptedAtRest, false); assert.equal(info.offline, true);
    assert.equal(info.workspaceFormatVersionAtLaunch, 1);
    assert.deepEqual(readLocalApplicationInfo(info, instance.workspaceId), info);
    const filename = path.join(instance.directory, LOCAL_WORKSPACE_FILE), beforeInfo = await readFile(filename);
    const otherWriter = new DatabaseSync(filename);
    try {
      otherWriter.exec('BEGIN IMMEDIATE');
      assert.deepEqual(await (await send(`${instance.origin}/api/local-workspace/info`)).json(), info);
    } finally { otherWriter.exec('ROLLBACK'); otherWriter.close(); }
    assert.deepEqual(await readFile(filename), beforeInfo, 'Displaying launch metadata must not write or probe a new write lock.');
    assert.equal((await send(`${instance.origin}/api/fixture-collection`, { method: 'POST' })).status, 503);
    assert.equal(options.calls(), 0);
    const capabilities = await send(`${instance.origin}/api/capabilities`);
    assert.equal(capabilities.status, 200);
    const report = await capabilities.json();
    assert.equal(report.features.find((item: { id: string }) => item.id === 'lookup').status, 'disabled');
    assert.equal(report.features.find((item: { id: string }) => item.id === 'domain_posture').status, 'disabled');
    assert.match(report.features.find((item: { id: string }) => item.id === 'lookup').reason, /offline/u);
    assert.equal((await send(`${instance.origin}/api/local-workspace/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"collections":["cases"]}' })).status, 409);
    assert.equal((await send(`${instance.origin}/api/local-workspace/capture`, { method: 'POST', headers: { 'X-Workspace-Id': instance.workspaceId, 'Content-Type': 'application/json' }, body: ' '.repeat(16_385) })).status, 413);
    const compressed = await send(`${instance.origin}/api/local-workspace/commit`, { method: 'POST', headers: { 'X-Workspace-Id': instance.workspaceId, 'Content-Type': 'application/zip', 'Content-Encoding': 'gzip' }, body: 'invalid' });
    assert.equal(compressed.status, 400);
    assert.equal((await send(`${instance.origin}/api/logout`, { method: 'POST' })).status, 200);
    const loggedOut = await fetch(`${instance.origin}/api/session`, { headers: { Origin: instance.origin } });
    assert.deepEqual(await loggedOut.json(), { authenticated: false });
  } finally { await instance.close(); }
  assert.equal(process.env.SESSION_SECRET, previous);
}));

test('online mode preserves the existing authenticated collection boundary without accepting a hosting password', async () => fixture(async options => {
  const instance = await startLocalApplication({ ...options, create: true });
  try {
    assert.equal((await fetch(`${instance.origin}/api/fixture-collection`, { method: 'POST', headers: { Origin: instance.origin } })).status, 401);
    assert.equal(options.calls(), 0);
    const send = authenticatedFetch(instance, await session(instance));
    const result = await send(`${instance.origin}/api/fixture-collection`, { method: 'POST' });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { fixture: true, authenticated: true });
    assert.equal(options.calls(), 1);
    assert.equal((await send(`${instance.origin}/api/login`, { method: 'POST', body: '{}' })).status, 403);
    assert.equal((await (await send(`${instance.origin}/api/local-workspace/info`)).json()).offline, false);
  } finally { await instance.close(); }
}));

test('the HTTP storage adapter survives a process restart without reading browser storage', async () => fixture(async options => {
  let instance = await startLocalApplication({ ...options, create: true, offline: true });
  const captures: string[][] = [];
  const transport = async () => {
    const send = authenticatedFetch(instance, await session(instance));
    return ((input, init) => {
      if (new URL(String(input)).pathname.endsWith('/capture')) captures.push(JSON.parse(String(init?.body)).collections);
      return send(input, init);
    }) satisfies typeof fetch;
  };
  let data = provider(instance, await transport());
  const saved = currentCaseFixture(), identity = instance.workspaceId;
  try {
    await data.initialize(FILESYSTEM_COLLECTIONS);
    assert.deepEqual(captures, [FILESYSTEM_COLLECTIONS.map(definition => definition.id)]);
    await data.update(CASES_COLLECTION, () => ({ document: [saved], result: null }));
    await data.close(); await instance.close();
    instance = await startLocalApplication({ ...options, offline: true });
    assert.equal(instance.workspaceId, identity);
    captures.length = 0;
    data = provider(instance, await transport());
    await data.initialize(FILESYSTEM_COLLECTIONS);
    assert.deepEqual(captures, [FILESYSTEM_COLLECTIONS.map(definition => definition.id)]);
    assert.deepEqual(await data.read(CASES_COLLECTION), [saved]);
  } finally { await data.close(); await instance.close(); }
}));

test('the HTTP storage adapter opens a workspace with newer sections read-only each time, and asks for no closed records', async () => fixture(async options => {
  const instance = await startLocalApplication({ ...options, create: true, offline: true });
  await instance.close();
  const file = path.join(options.workspace, LOCAL_WORKSPACE_FILE), rows = frozenRows(PLAIN, { newer: true });
  const closed = [WATCHLISTS_COLLECTION, CASE_VIEWS_COLLECTION, INVESTIGATION_TEMPLATES_COLLECTION], closedIds: readonly string[] = closed.map(({ id }) => id).sort();
  for (const id of closedIds) rows.set(id, { ...rows.get(id)!, manifest: { ...rows.get(id)!.manifest, schemaVersion: 99 } });
  await rm(file); writeFrozenDatabase(file, rows); await chmod(file, 0o600);
  const before = await readFile(file);
  // The second start finds what the first one left.
  for (let start = 0; start < 2; start++) {
    const reopened = await startLocalApplication({ ...options, offline: true }), requests: [string, string[]][] = [], send = authenticatedFetch(reopened, await session(reopened));
    let connected = true;
    const data = provider(reopened, async (input, init) => {
      const { pathname } = new URL(String(input));
      requests.push([pathname.split('/').at(-1)!, typeof init?.body === 'string' ? JSON.parse(init.body).collections ?? [] : []]);
      if (!connected) throw new TypeError('Fixture connection lost.');
      return send(input, init);
    });
    try {
      const { readOnly } = await data.initialize(FILESYSTEM_COLLECTIONS);
      assert.deepEqual(readOnly?.newer.map(({ id }) => id).sort(), closedIds);
      // A lost connection is not a closed section, and reading works again once it is back.
      connected = false;
      await assert.rejects(data.read(CASES_COLLECTION), (cause: unknown) => !isClosedSection(cause));
      connected = true;
      assert.equal((await data.read(CASES_COLLECTION))[0]?.domain, 'response-history.example');
      assert.ok(requests.some(([action]) => action === 'capture'));
      assert.ok(requests.every(([action, collections]) => action !== 'capture' || !collections.some(id => closedIds.includes(id))));
      const sent = requests.length;
      // The host answers a request for a closed section with an error, so none of these is sent at all.
      for (const read of [() => data.read(WATCHLISTS_COLLECTION), () => data.read(CASE_VIEWS_COLLECTION), () => data.read(INVESTIGATION_TEMPLATES_COLLECTION),
        () => data.readMany([CASES_COLLECTION, WATCHLISTS_COLLECTION]), () => data.readManySnapshotIdentity([CASES_COLLECTION, WATCHLISTS_COLLECTION])]) {
        await assert.rejects(read(), { code: 'LOCAL_DATA_FUTURE_SCHEMA' });
      }
      await assert.rejects(data.update(CASES_COLLECTION, () => ({ document: [], result: null })), { code: 'LOCAL_DATA_READ_ONLY' });
      assert.equal(requests.length, sent, 'neither a closed read nor a refused change is sent');
    } finally { await data.close(); await reopened.close(); }
  }
  assert.deepEqual(await readFile(file), before);
}));

test('a lost acknowledgement uses its exact durable receipt without repeating the write', async () => fixture(async options => {
  const instance = await startLocalApplication({ ...options, create: true, offline: true });
  const send = authenticatedFetch(instance, await session(instance));
  let drop = false, writes = 0, receipts = 0;
  const transport: typeof fetch = async (input, init) => {
    const endpoint = new URL(String(input)).pathname;
    if (endpoint.endsWith('/commit')) writes++;
    if (endpoint.includes('/receipt/')) receipts++;
    const response = await send(input, init);
    if (drop && endpoint.endsWith('/commit')) { await response.body?.cancel(); throw new Error('Fixture connection closed after server response.'); }
    return response;
  };
  const data = provider(instance, transport);
  try {
    await data.initialize(FILESYSTEM_COLLECTIONS); writes = 0; drop = true;
    await data.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
    assert.equal(writes, 1); assert.equal(receipts, 1);
    assert.equal((await data.read(CASES_COLLECTION)).length, 1);
  } finally { await data.close(); await instance.close(); }
}));

test('unavailable acknowledgements and receipts block later mutations while preserving the committed record', async () => fixture(async options => {
  const instance = await startLocalApplication({ ...options, create: true, offline: true });
  const send = authenticatedFetch(instance, await session(instance));
  let drop = false, writes = 0;
  const data = provider(instance, async (input, init) => {
    const endpoint = new URL(String(input)).pathname;
    if (drop && endpoint.includes('/receipt/')) throw new Error('Fixture receipt unavailable.');
    const response = await send(input, init);
    if (endpoint.endsWith('/commit')) { writes++; if (drop) { await response.body?.cancel(); throw new Error('Fixture connection lost.'); } }
    return response;
  });
  try {
    await data.initialize(FILESYSTEM_COLLECTIONS); writes = 0; drop = true;
    await assert.rejects(data.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null })), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
    await assert.rejects(data.update(CASES_COLLECTION, () => { assert.fail('uncertain write must not invoke a second updater'); }), { code: 'LOCAL_DATA_COMMIT_UNKNOWN' });
    assert.equal(writes, 1);
    const fresh = provider(instance, send);
    try { await fresh.initialize(FILESYSTEM_COLLECTIONS); assert.equal((await fresh.read(CASES_COLLECTION)).length, 1); }
    finally { await fresh.close(); }
  } finally { await data.close(); await instance.close(); }
}));

test('a confirmed rejection permits a deliberate retry and malformed acknowledgements never claim a failed write', async () => fixture(async options => {
  const instance = await startLocalApplication({ ...options, create: true, offline: true });
  const send = authenticatedFetch(instance, await session(instance));
  let mode: 'normal' | 'reject' | 'empty' = 'normal', writes = 0;
  const data = provider(instance, async (input, init) => {
    const isWrite = new URL(String(input)).pathname.endsWith('/commit');
    if (isWrite && mode === 'reject') return Response.json({ code: 'LOCAL_DATA_WRITE_FAILED', error: 'Fixture disk unavailable.', committed: false }, { status: 400 });
    const response = await send(input, init);
    if (isWrite) { writes++; if (mode === 'empty') { await response.body?.cancel(); return new Response(null); } }
    return response;
  });
  try {
    await data.initialize(FILESYSTEM_COLLECTIONS); writes = 0; mode = 'reject';
    await assert.rejects(data.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null })), { code: 'LOCAL_DATA_WRITE_FAILED' });
    assert.equal(writes, 0); assert.deepEqual(await data.read(CASES_COLLECTION), []);
    mode = 'empty';
    await data.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
    assert.equal(writes, 1); assert.equal((await data.read(CASES_COLLECTION)).length, 1);
  } finally { await data.close(); await instance.close(); }
}));

test('a page left open from another version is refused before anything is saved, and a current page carries on', async () => fixture(async options => {
  type Transaction = { version: number; collections: { manifest: { schemaVersion: number } }[] };
  const instance = await startLocalApplication({ ...options, create: true, offline: true });
  const send = authenticatedFetch(instance, await session(instance));
  let page: ((transaction: Transaction) => void) | null = null, writes = 0, receipts = 0;
  const data = provider(instance, async (input, init) => {
    const endpoint = new URL(String(input)).pathname;
    if (endpoint.includes('/receipt/')) receipts++;
    if (!endpoint.endsWith('/commit') || !page) return send(input, init);
    writes++;
    const files = unzipSync(new Uint8Array(await new Response(init!.body).arrayBuffer()));
    const transaction = JSON.parse(new TextDecoder().decode(files['transaction.json'])) as Transaction;
    page(transaction);
    return send(input, { ...init, body: new Blob([new Uint8Array(zipSync({ ...files, 'transaction.json': new TextEncoder().encode(JSON.stringify(transaction)) }, { level: 0 }))]) });
  });
  const save = () => data.update(CASES_COLLECTION, () => ({ document: [currentCaseFixture()], result: null }));
  const pages: readonly ((transaction: Transaction) => void)[] = [
    transaction => { transaction.version -= 1; },
    transaction => { transaction.version += 1; },
    transaction => { transaction.collections[0]!.manifest.schemaVersion -= 1; },
    transaction => { transaction.collections[0]!.manifest.schemaVersion += 1; },
  ];
  try {
    await data.initialize(FILESYSTEM_COLLECTIONS);
    for (const other of pages) {
      page = other;
      await assert.rejects(save(), (cause: Error & { code?: string }) => {
        assert.equal(cause.code, 'LOCAL_DATA_VERSION_CHANGED');
        assert.match(cause.message, /different versions.*nothing was changed.*reload/iu);
        return true;
      });
      assert.deepEqual(await data.read(CASES_COLLECTION), []);
    }
    // A refusal is certain, so the page neither asks for a receipt nor sends the change again.
    assert.deepEqual([writes, receipts], [pages.length, 0]);
    page = null;
    await save();
    assert.equal((await data.read(CASES_COLLECTION)).length, 1);
  } finally { await data.close(); await instance.close(); }
}));

test('worker startup failures preserve future database bytes and do not strand the host lifecycle', async () => fixture(async options => {
  const first = await startLocalApplication({ ...options, create: true, offline: true }); await first.close();
  const filename = path.join(options.workspace, LOCAL_WORKSPACE_FILE), database = new DatabaseSync(filename);
  database.exec('PRAGMA user_version=99'); database.close();
  const before = await readFile(filename);
  await assert.rejects(startLocalApplication({ ...options, offline: true }), { code: 'LOCAL_DATA_FUTURE_SCHEMA' });
  assert.deepEqual(await readFile(filename), before);
  const next = await startLocalApplication({ ...options, workspace: `${options.workspace}-fresh`, create: true, offline: true });
  await next.close();
}));

test('a port the console could not use is refused before a workspace is created', async () => fixture(async options => {
  // A browser reports this origin without its port, so the console would refuse the workspace it had just created.
  assert.throws(() => createLocalApplicationStorage(new URL('http://127.0.0.1:80').origin, '00000000-0000-4000-8000-000000000001',
    async () => assert.fail('A refused origin must not be requested.')), { code: 'LOCAL_DATA_UNSUPPORTED' });
  for (const port of [80, 65_536]) {
    await assert.rejects(startLocalApplication({ ...options, create: true, offline: true, port }), TypeError, String(port));
    await assert.rejects(lstat(options.workspace), { code: 'ENOENT' }, String(port));
  }
  const free = createServer(); await new Promise<void>(resolve => { free.listen(0, '127.0.0.1', resolve); });
  const address = free.address(); assert.ok(address && typeof address === 'object');
  await new Promise(resolve => { free.close(resolve); });
  const saved = currentCaseFixture();
  for (const [port, create] of [[0, true], [address.port, false]] as const) {
    const instance = await startLocalApplication({ ...options, create, offline: true, port });
    try {
      const listening = new URL(instance.origin);
      assert.equal(listening.hostname, '127.0.0.1');
      assert.ok(port === 0 ? Number(listening.port) > 0 : listening.port === String(port));
      const data = provider(instance, authenticatedFetch(instance, await session(instance)));
      try {
        await data.initialize(FILESYSTEM_COLLECTIONS);
        if (create) await data.update(CASES_COLLECTION, () => ({ document: [saved], result: null }));
        assert.deepEqual(await data.read(CASES_COLLECTION), [saved], `port ${port}`);
      } finally { await data.close(); }
    } finally { await instance.close(); }
  }
}));

test('a port in use is named and a missing build is reported before a workspace is created', async () => fixture(async options => {
  const occupied = createServer(); await new Promise<void>(resolve => { occupied.listen(0, '127.0.0.1', resolve); });
  const address = occupied.address(); assert.ok(address && typeof address === 'object');
  try {
    await assert.rejects(startLocalApplication({ ...options, create: true, offline: true, port: address.port }),
      { code: 'LOCAL_DATA_PORT_UNAVAILABLE', message: new RegExp(`Port ${address.port} is already in use\\..*omit --init`, 'u') });
    await assert.rejects(startLocalApplication({ ...options, offline: true, port: address.port }),
      (cause: Error) => /already in use/u.test(cause.message) && !/--init/u.test(cause.message));
  } finally { await new Promise(resolve => { occupied.close(resolve); }); }
  const instance = await startLocalApplication({ ...options, offline: true }); await instance.close();

  const workspace = `${options.workspace}-unbuilt`;
  await assert.rejects(startLocalApplication({ ...options, workspace, buildDirectory: `${options.buildDirectory}-absent`, create: true, offline: true }),
    { code: 'LOCAL_DATA_BUILD_MISSING', message: /The workspace was not opened/u });
  await assert.rejects(lstat(workspace), { code: 'ENOENT' });
}));
