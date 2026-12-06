import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createScheduledMonitorManager } from '../lib/scheduled-monitor-management.mts';
import { createScheduledMonitorRepository, createScheduledMonitorRuntime } from '../lib/scheduled-monitor-runtime.mts';
import { runRetainedSourceRefreshCycle } from '../lib/retained-source-refresh-runtime.mts';
import { prepareRetainedSourceData } from '../lib/retained-source-data.mts';
import { createRetainedLookupSourceReader } from '../lib/retained-source-reader.mts';
import { buildSslblSnapshotData, parseSslblCertificateCsv } from '../lib/sslbl-source.mts';
import { runPortableOperations } from '../tools/portable-operations.mts';
import { startPortableOperationProcess } from './helpers/portable-operation-process.mts';
import {
  createPortableOperationStore, initialisePortableOperationState, PORTABLE_OPERATION_STATE_FILE, portableOperationStatePresent,
} from '../lib/server/portable-operation-state.mts';

async function stateDirectory(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'whoisleuth-operations-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await initialisePortableOperationState(dir);
  return dir;
}

test('portable state keeps the committed version across competing processes and an interrupted write', { timeout: 15_000 }, async t => {
  const started: ReturnType<typeof startPortableOperationProcess>[] = [];
  const stopChildren = () => {
    for (const { child } of started) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  };
  t.signal.addEventListener('abort', stopChildren, { once: true });
  t.after(async () => { stopChildren(); await Promise.all(started.map(process => process.exit)); });
  const start = (directory: string, ...args: string[]) => {
    const process = startPortableOperationProcess(directory, ...args);
    started.push(process);
    return process;
  };
  const directory = await stateDirectory(t);
  const first = createPortableOperationStore(directory, 'sources');
  const second = createPortableOperationStore(directory, 'sources');
  const key = 'state/kev';
  assert.equal(portableOperationStatePresent(directory), true);
  assert.deepEqual(await first.read(key), { value: null, version: null });
  assert.equal(await first.compareAndSet(key, null, 'initial'), true);
  const snapshot = await second.read(key);
  assert.ok(snapshot.version);
  assert.equal(await first.readIfChanged(key, snapshot.version), 'unchanged');
  const writer = start(directory, 'update', 'first');
  const contender = start(directory, 'update', 'second');
  assert.deepEqual(await Promise.all([writer.receive(), contender.receive()]), [{ version: snapshot.version }, { version: snapshot.version }]);
  // Both processes saw the same version. Let the first finish before releasing
  // the stale contender so this assertion is independent of busy-lock timing.
  const accepted = writer.receive(); writer.child.send('commit');
  assert.deepEqual(await accepted, { changed: true });
  const declined = contender.receive(); contender.child.send('commit');
  assert.deepEqual(await declined, { changed: false });
  assert.deepEqual(await Promise.all([writer.exit, contender.exit]), [[0, null], [0, null]]);
  const latest = await second.readIfChanged(key, snapshot.version);
  assert.notEqual(latest, 'unchanged');
  assert.ok(latest !== 'unchanged' && latest.version);
  assert.equal(latest.value, 'first');

  const filename = join(directory, PORTABLE_OPERATION_STATE_FILE);
  const committedBytes = (await stat(filename)).size;
  const interrupted = start(directory, 'interrupt');
  assert.deepEqual(await interrupted.receive(), { awaitingCommit: true });
  assert.ok((await stat(filename)).size > committedBytes, 'the pending update must spill to disk');
  await assert.rejects(first.read(key), 'an active writer must not look like an empty store');
  const controller = new AbortController();
  const cancelled = assert.rejects(first.read(key, { signal: controller.signal }), { name: 'AbortError' });
  setImmediate(() => controller.abort());
  await cancelled;
  interrupted.child.kill('SIGKILL');
  assert.deepEqual(await interrupted.exit, [null, 'SIGKILL']);
  const restarted = createPortableOperationStore(directory, 'sources');
  assert.deepEqual(await restarted.read(key), latest);
  assert.equal(await restarted.readIfChanged(key, latest.version), 'unchanged');
  assert.equal(await restarted.compareAndSet(key, latest.version, 'after-restart'), true);
  assert.equal((await restarted.read(key)).value, 'after-restart');
  assert.equal(await second.compareAndSet(key, null, 'replacement'), false);
  await assert.rejects(second.compareAndSet('control/kev', snapshot.version, 'é'.repeat(257)));
  await assert.rejects(second.read('control/unlisted'));
  await assert.rejects(second.read('control/kev', { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('portable writes yield while another connection owns a lock, and abort without writing', async t => {
  const directory = await stateDirectory(t);
  const store = createPortableOperationStore(directory, 'sources');
  const key = 'control/kev';
  assert.equal(await store.compareAndSet(key, null, 'original'), true);
  const original = await store.read(key);
  const database = new DatabaseSync(join(directory, PORTABLE_OPERATION_STATE_FILE));
  try {
    database.exec('BEGIN; SELECT * FROM entries;');
    const pending = store.compareAndSet(key, original.version, 'accepted');
    const first = await Promise.race([pending.then(() => 'write'), nextTurn('turn')]);
    assert.equal(first, 'turn', 'The request loop must make progress while a reader prevents the write.');
    database.exec('ROLLBACK');
    assert.equal(await pending, true);
    const accepted = await store.read(key);
    assert.equal(accepted.value, 'accepted');
    assert.notEqual(accepted.version, original.version);
    assert.equal(await store.compareAndSet(key, original.version, 'stale'), false);

    database.exec('BEGIN IMMEDIATE');
    const controller = new AbortController();
    const cancelled = assert.rejects(store.compareAndSet(key, accepted.version, 'cancelled', { signal: controller.signal }), { name: 'AbortError' });
    await nextTurn();
    controller.abort();
    await cancelled;
    await assert.rejects(store.compareAndSet(key, accepted.version, 'contended'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
    database.exec('ROLLBACK');
    assert.deepEqual(await store.read(key), accepted);
  } finally { database.close(); }
});

test('portable store rejects symbolic links, public permissions and future formats without reinitialising', async t => {
  await assert.rejects(initialisePortableOperationState(fileURLToPath(new URL('../', import.meta.url))), /outside the application checkout/u);
  const directory = await stateDirectory(t);
  const filename = join(directory, PORTABLE_OPERATION_STATE_FILE);
  const store = createPortableOperationStore(directory, 'sources');
  const alias = `${directory}-alias`;
  await symlink(directory, alias);
  t.after(() => rm(alias, { force: true }));
  assert.equal(portableOperationStatePresent(alias), false);
  await assert.rejects(createPortableOperationStore(alias, 'sources').read('control/kev'));
  await chmod(filename, 0o644);
  assert.equal(portableOperationStatePresent(directory), false);
  await assert.rejects(store.compareAndSet('control/kev', null, 'must not be stored'), /private/u);
  await chmod(filename, 0o600);
  const database = new DatabaseSync(filename);
  database.exec('PRAGMA user_version = 99');
  database.close();
  await assert.rejects(store.compareAndSet('control/kev', null, 'must not be stored'), /format/u);
  await assert.rejects(initialisePortableOperationState(directory), { code: 'EEXIST' });
  const reopened = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(reopened.prepare('PRAGMA user_version').get()?.user_version, 99);
    assert.equal(reopened.prepare('SELECT count(*) AS count FROM entries').get()?.count, 0);
  } finally { reopened.close(); }
});

test('an independent scheduler reuses encrypted monitor state and refreshes without a provider storage client', async t => {
  const directory = await stateDirectory(t);
  const env = {
    WHOISLEUTH_SCHEDULED_MONITORING: '1',
    WHOISLEUTH_SCHEDULED_MONITOR_KEY: randomBytes(32).toString('base64'),
    WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE: 'monitor:test-fixture',
  };
  const openStore = () => createPortableOperationStore(directory, 'monitor');
  const now = () => Date.parse('2026-10-04T00:00:00Z');
  const repository = createScheduledMonitorRepository({ env, store: openStore() });
  const manager = createScheduledMonitorManager({ repository, now });
  assert.equal((await manager.read()).state.watchlists.length, 0);
  const created = await manager.execute({ action: 'create', name: 'Fixture watchlist', intervalHours: 24,
    entry: { updatedAt: new Date(now()).toISOString(), results: [{ domain: 'alpha.invalid', scanDepth: 'fast', availability: 'registered' }], baseline: [], history: [] },
  });
  assert.equal(created.state.watchlists.length, 1);
  const calls: string[] = [];
  const tick = await createScheduledMonitorRuntime({ env, openStore, now, async lookup(domain, options) {
    assert.equal(options.fast, true);
    assert.equal(options.compact, true);
    calls.push(domain);
    return { availability: { state: 'registered' } };
  } }).run();
  assert.equal(tick.lookupDeliveries, 1);
  assert.deepEqual(calls, ['alpha.invalid']);
  assert.equal((await createScheduledMonitorRepository({ env, store: openStore() }).read()).watchlists[0]?.lastRunAt, new Date(now()).toISOString());
  assert.doesNotMatch((await openStore().read(env.WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE)).value!, /alpha\.invalid|Fixture watchlist/u);

  const sourceStore = () => createPortableOperationStore(directory, 'sources');
  await sourceStore().compareAndSet('control/kev', null, '{"version":1,"action":"hold"}');
  let contacts = 0;
  const cycles = await runRetainedSourceRefreshCycle({ openStore: sourceStore, now: new Date(now()),
    async readPublisher() { contacts++; throw new Error('The fixture has no live publishers.'); },
    async readCandidate() { contacts++; throw new Error('The fixture has no live publishers.'); },
  });
  assert.equal(cycles.length, 4);
  assert.ok(cycles.every(item => item.status === 'disabled'));
  assert.equal(contacts, 0);
});

test('operator commands separate selected public file admission from explicitly approved refreshes', async t => {
  const directory = await stateDirectory(t);
  const env = { WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory, RETAINED_SOURCE_EDITIONS: '0' };
  let refreshes = 0;
  const options = { env, runSourceRefresh: async () => { refreshes++; return []; } };
  await assert.rejects(runPortableOperations(['sources'], options), /approve-network/u);
  assert.deepEqual(JSON.parse(await runPortableOperations(['sources', '--approve-network'], options)), { status: 'disabled' });
  assert.equal(refreshes, 0);

  const control = join(directory, 'selected-control.json');
  await writeFile(control, '{"version":1,"action":"hold"}', { mode: 0o600 });
  assert.deepEqual(JSON.parse(await runPortableOperations(['source-control', 'sslbl', control], options)), { source: 'sslbl', status: 'control_saved' });
  await writeFile(control, '{"version":1,"action":"stage"}');
  await assert.rejects(runPortableOperations(['source-control', 'sslbl', control], options));
  assert.match((await createPortableOperationStore(directory, 'sources').read('control/sslbl')).value!, /"hold"/u);
  assert.equal(refreshes, 0);

  env.RETAINED_SOURCE_EDITIONS = '1';
  assert.deepEqual(JSON.parse(await runPortableOperations(['sources', '--approve-network'], options)), { cycles: [] });
  assert.equal(refreshes, 1);
});

test('an explicitly reviewed edition survives activation and is read by a fresh Lookup runtime', async t => {
  const directory = await stateDirectory(t);
  const now = new Date('2026-11-15T09:00:00.000Z');
  const env = { WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory, RETAINED_SOURCE_EDITIONS: '1' };
  const candidate = await prepareRetainedSourceData('sslbl', buildSslblSnapshotData(parseSslblCertificateCsv(
    `# Last updated: 2026-11-15 08:00:00 UTC\n2026-11-13 08:00:00,${'a'.repeat(40)},Synthetic\n`,
  ), now.toISOString()), now);
  const selected = join(directory, 'edition.json');
  const control = join(directory, 'control.json');
  await writeFile(selected, candidate.text, { mode: 0o600 });
  await writeFile(control, JSON.stringify({ version: 1, action: 'promote', from: null, digest: candidate.digest }), { mode: 0o600 });
  const options = { env, now: () => now.getTime() };
  await runPortableOperations(['source-candidate', 'sslbl', selected], options);
  await runPortableOperations(['source-control', 'sslbl', control], options);
  const openStore = () => createPortableOperationStore(directory, 'sources');
  assert.deepEqual(JSON.parse(await runPortableOperations(['source-status', 'sslbl'], options)), { source: 'sslbl', current: null, previous: null });
  const result = JSON.parse(await runPortableOperations(['sources', '--approve-network'], { ...options,
    runSourceRefresh: input => runRetainedSourceRefreshCycle({ ...input,
      readPublisher: async () => assert.fail('An explicit promotion must not refresh a publisher.'),
      readCandidate: async () => assert.fail('An explicit promotion must not stage a publisher edition.'),
    }),
  }));
  assert.deepEqual(result.cycles.find(({ source }: { source: string }) => source === 'sslbl'), { source: 'sslbl', status: 'updated', digest: candidate.digest });
  const installed = (await createRetainedLookupSourceReader(openStore, options.now)()).sslbl;
  assert.equal(installed?.entryCount, 1);
  assert.equal(installed.generatedAt, now.toISOString());
});
