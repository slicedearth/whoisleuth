import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { privateTempDirectory, setFixturePrivacy } from './helpers/private-storage.mts';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createScheduledMonitorManager } from '../lib/scheduled-monitor-management.mts';
import { createScheduledMonitorRepository, createScheduledMonitorRuntime } from '../lib/scheduled-monitor-runtime.mts';
import { runRetainedSourceRefreshCycle } from '../lib/retained-source-refresh-runtime.mts';
import { prepareRetainedSourceData } from '../lib/retained-source-data.mts';
import { createRetainedLookupSourceReader } from '../lib/retained-source-reader.mts';
import { parseKevSource } from '../lib/cisa-kev-source.mts';
import { runPortableOperations } from '../tools/portable-operations.mts';
import { startPortableOperationProcess } from './helpers/portable-operation-process.mts';
import { environmentWithoutV8Coverage } from './helpers/subprocess-environment.mts';
import {
  createPortableOperationStore, initialisePortableOperationState, PORTABLE_OPERATION_STATE_FILE, portableOperationStatePresent,
} from '../lib/server/portable-operation-state.mts';

async function stateDirectory(t: TestContext) {
  const dir = await privateTempDirectory(join(tmpdir(), 'whoisleuth-operations-'));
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
  assert.equal(await portableOperationStatePresent(directory), true);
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
  await symlink(directory, alias, 'dir');
  t.after(() => rm(alias, { force: true }));
  assert.equal(await portableOperationStatePresent(alias), false);
  await assert.rejects(createPortableOperationStore(alias, 'sources').read('control/kev'));
  await setFixturePrivacy(filename, false);
  assert.equal(await portableOperationStatePresent(directory), false);
  await assert.rejects(store.compareAndSet('control/kev', null, 'must not be stored'), /private/u);
  await setFixturePrivacy(filename, true);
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
  assert.deepEqual(cycles.map(item => item.source), ['kev', 'registrar', 'infrastructure']);
  assert.ok(cycles.every(item => item.status === 'disabled'));
  assert.equal(contacts, 0);
});

function testKevEdition(now: Date) {
  return prepareRetainedSourceData('kev', parseKevSource(JSON.stringify({
    catalogVersion: '2026.11.15', dateReleased: now.toISOString(), count: 1,
    vulnerabilities: [{ cveID: 'CVE-2026-12345' }],
  })), now);
}

test('retired publisher slots remain inspectable without accepting new controls or candidates', async t => {
  const directory = await stateDirectory(t);
  const options = { env: { WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory } };
  const store = createPortableOperationStore(directory, 'sources');
  const frozen = '{"version":1,"action":"automatic"}';
  assert.equal(await store.compareAndSet('control/sslbl', null, frozen), true);
  const status = JSON.parse(await runPortableOperations(['source-status', 'sslbl', '--explain'], options));
  assert.equal(status.explanation.control.state, 'retired');
  for (const command of ['source-control', 'source-candidate']) {
    await assert.rejects(runPortableOperations([command, 'sslbl', 'unused.json'], options), /historical only/u);
  }
  assert.equal((await store.read('control/sslbl')).value, frozen);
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
  assert.deepEqual(JSON.parse(await runPortableOperations(['source-control', 'kev', control], options)), { source: 'kev', status: 'control_saved' });
  await writeFile(control, '{"version":1,"action":"stage"}');
  await assert.rejects(runPortableOperations(['source-control', 'kev', control], options));
  assert.match((await createPortableOperationStore(directory, 'sources').read('control/kev')).value!, /"hold"/u);
  assert.equal(refreshes, 0);

  env.RETAINED_SOURCE_EDITIONS = '1';
  assert.deepEqual(JSON.parse(await runPortableOperations(['sources', '--approve-network'], options)), { cycles: [] });
  assert.equal(refreshes, 1);
});

test('an explicitly reviewed edition survives activation and is read by a fresh Lookup runtime', async t => {
  const directory = await stateDirectory(t);
  const now = new Date('2026-11-15T09:00:00.000Z');
  const env = { WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory, RETAINED_SOURCE_EDITIONS: '1' };
  const candidate = await testKevEdition(now);
  const selected = join(directory, 'edition.json');
  const control = join(directory, 'control.json');
  await writeFile(selected, candidate.text, { mode: 0o600 });
  await writeFile(control, JSON.stringify({ version: 1, action: 'promote', from: null, digest: candidate.digest }), { mode: 0o600 });
  const options = { env, now: () => now.getTime() };
  await runPortableOperations(['source-candidate', 'kev', selected], options);
  await runPortableOperations(['source-control', 'kev', control], options);
  const openStore = () => createPortableOperationStore(directory, 'sources');
  assert.deepEqual(JSON.parse(await runPortableOperations(['source-status', 'kev'], options)), { source: 'kev', current: null, previous: null });
  const result = JSON.parse(await runPortableOperations(['sources', '--approve-network'], { ...options,
    runSourceRefresh: input => runRetainedSourceRefreshCycle({ ...input,
      readPublisher: async () => assert.fail('An explicit promotion must not refresh a publisher.'),
      readCandidate: async () => assert.fail('An explicit promotion must not stage a publisher edition.'),
    }),
  }));
  assert.deepEqual(result.cycles.find(({ source }: { source: string }) => source === 'kev'), { source: 'kev', status: 'updated', digest: candidate.digest });
  const installed = (await createRetainedLookupSourceReader(openStore, options.now)()).kev;
  assert.equal(installed?.identifiers.length, 1);
  assert.equal(installed.releasedAt, now.toISOString());
});

test('source-status --explain distinguishes verified, held, missing, unverified and busy or unavailable state without writing', async t => {
  const directory = await stateDirectory(t);
  const now = new Date('2026-11-15T09:00:00.000Z');
  const options = { env: { WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory }, now: () => now.getTime() };
  const store = createPortableOperationStore(directory, 'sources');
  const explain = async () => JSON.parse(await runPortableOperations(['source-status', 'kev', '--explain'], options));
  const set = async (key: string, value: string) => assert.equal(await store.compareAndSet(key, (await store.read(key)).version, value), true);

  // Missing edition, no control and no recorded attempt.
  const missing = await explain();
  assert.equal(missing.explanation.store, 'readable');
  assert.deepEqual(missing.explanation.control, { state: 'not_configured', effect: 'No control is stored. Refresh treats this source as disabled.' });
  assert.deepEqual([missing.explanation.active, missing.explanation.previous, missing.explanation.lastAttempt], [{ state: 'missing' }, { state: 'missing' }, { state: 'none' }]);

  // A verified active edition reports only the dates its admission validates.
  const edition = await testKevEdition(now);
  await set('state/kev', JSON.stringify({ version: 1, current: edition, previous: null }));
  await set('control/kev', '{"version":1,"action":"hold"}');
  await set('attempt/kev', '2026-11-15T08:30:00.000Z');
  const held = await explain();
  assert.deepEqual(held.explanation.active, { state: 'verified', digest: edition.digest, reviewWindow: 'current', validatedDates: { releasedAt: now.toISOString() } });
  assert.deepEqual(held.explanation.control, { state: 'hold', effect: 'An explicit hold is stored. No reason is recorded.' });
  assert.deepEqual(held.explanation.lastAttempt, { state: 'recorded', recordedAt: '2026-11-15T08:30:00.000Z' });
  assert.match(held.explanation.limitations.join(' '), /not the copy a running Lookup process may have cached.*not a queued job.*does not record whether that attempt succeeded/u);
  // The original output shape is unchanged without --explain.
  assert.deepEqual(JSON.parse(await runPortableOperations(['source-status', 'kev'], options)), { source: 'kev', current: edition.digest, previous: null });

  // An edition whose bytes no longer match its digest is unverified, not missing.
  await set('state/kev', JSON.stringify({ version: 1, current: { ...edition, text: `${edition.text} ` }, previous: null }));
  assert.deepEqual((await explain()).explanation.active, { state: 'unverified' });
  assert.deepEqual(JSON.parse(await runPortableOperations(['source-status', 'kev'], options)), { source: 'kev', current: 'unverified', previous: null });

  // A held write lock reports busy; a malformed stored entry reports unavailable. Nothing else is claimed.
  const before = await store.read('state/kev');
  const database = new DatabaseSync(join(directory, PORTABLE_OPERATION_STATE_FILE));
  try {
    database.exec('BEGIN EXCLUSIVE');
    assert.deepEqual(Object.keys((await explain()).explanation), ['version', 'store', 'limitations']);
    assert.equal((await explain()).explanation.store, 'busy');
    database.exec('ROLLBACK');
    database.prepare("UPDATE entries SET version = 'not-a-version' WHERE family = 'sources' AND key = 'attempt/kev'").run();
  } finally { database.close(); }
  assert.equal((await explain()).explanation.store, 'unavailable');
  assert.deepEqual(await store.read('state/kev'), before);
  await assert.rejects(runPortableOperations(['source-status', 'kev', '--explain', 'extra'], options), /Use --help/u);
  await assert.rejects(runPortableOperations(['source-status', 'kev', '--verbose'], options), /Use --help/u);
});

test('source-status --explain reports stored reviewed instructions by validated alignment, never as pending work', async t => {
  const directory = await stateDirectory(t);
  const now = new Date('2026-11-15T09:00:00.000Z');
  const env = { WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory, RETAINED_SOURCE_EDITIONS: '1' };
  const options = { env, now: () => now.getTime() };
  const store = createPortableOperationStore(directory, 'sources');
  const edition = await testKevEdition(now);
  // Well-formed digests of editions that are not stored.
  const [otherStart, otherTarget] = ['0', '1'].map(suffix => `${edition.digest.slice(0, -2)}${edition.digest.endsWith(`${suffix}${suffix}`) ? '22' : `${suffix}${suffix}`}`);
  const set = async (key: string, value: string) => assert.equal(await store.compareAndSet(key, (await store.read(key)).version, value), true);
  const explain = async () => JSON.parse(await runPortableOperations(['source-status', 'kev', '--explain'], options)).explanation;
  const refresh = async () => (JSON.parse(await runPortableOperations(['sources', '--approve-network'], { ...options,
    runSourceRefresh: input => runRetainedSourceRefreshCycle({ ...input,
      readPublisher: async () => assert.fail('A reviewed instruction must not refresh a publisher.'),
      readCandidate: async () => assert.fail('A reviewed instruction must not stage a publisher edition.'),
    }),
  })).cycles as Array<{ source: string; status: string }>).find(cycle => cycle.source === 'kev')?.status;
  const control = async (value: Record<string, unknown>) => set('control/kev', JSON.stringify({ version: 1, ...value }));
  const expectControl = async (state: string, alignment: string, note: RegExp) => {
    const explained = await explain();
    assert.equal(explained.store, 'readable');
    assert.deepEqual([explained.control.state, explained.control.alignment], [state, alignment]);
    assert.match(explained.control.effect, note);
    assert.doesNotMatch(explained.control.effect, /waiting|pending|next refresh|will run|completed|applied/iu);
    return explained;
  };

  // A stored promotion from no edition: stored state still matches its starting point.
  await set('candidate/kev', edition.text);
  await control({ action: 'promote', from: null, digest: edition.digest });
  await expectControl('promote', 'matches_start', /promotion instruction is stored\. No active edition is stored, which matches its starting point, not its target\.$/u);
  // The real cycle applies it, and an idempotent second run reports unchanged. The stored
  // instruction remains, and only its alignment with the verified active edition changes.
  assert.equal(await refresh(), 'updated');
  const promoted = await expectControl('promote', 'matches_target', /The verified active edition matches its target\.$/u);
  assert.equal(promoted.active.digest, edition.digest);
  assert.equal(await refresh(), 'unchanged');
  await expectControl('promote', 'matches_target', /matches its target/u);
  // A stale promotion naming another starting point and target is a conflict, not pending work.
  await control({ action: 'promote', from: otherStart, digest: otherTarget });
  await expectControl('promote', 'matches_neither', /verified active edition matches neither its starting point nor its target/u);
  assert.equal(await refresh(), 'conflict');
  await expectControl('promote', 'matches_neither', /matches neither/u);

  // Bundled data is the absence of an active edition: before, after and again after the cycle.
  await control({ action: 'bundled', from: edition.digest });
  await expectControl('bundled', 'matches_start', /instruction to use the bundled data is stored\. The verified active edition matches its starting point, not its target/u);
  assert.equal(await refresh(), 'bundled');
  const bundled = await expectControl('bundled', 'matches_target', /No active edition is stored, which matches its target/u);
  assert.deepEqual(bundled.active, { state: 'missing' });
  assert.equal(bundled.previous.digest, edition.digest);
  assert.equal(await refresh(), 'unchanged');
  await expectControl('bundled', 'matches_target', /matches its target/u);
  await control({ action: 'bundled', from: otherStart });
  await expectControl('bundled', 'matches_target', /matches its target/u);
  assert.equal(await refresh(), 'unchanged');

  // A rollback to the retained previous edition, then its idempotent repeat.
  await control({ action: 'rollback', from: null, digest: edition.digest });
  await expectControl('rollback', 'matches_start', /rollback instruction is stored\. No active edition is stored, which matches its starting point/u);
  assert.equal(await refresh(), 'rolled_back');
  await expectControl('rollback', 'matches_target', /verified active edition matches its target/u);
  assert.equal(await refresh(), 'unchanged');
  await expectControl('rollback', 'matches_target', /matches its target/u);

  // Alignment is not assessed when the active edition cannot be verified.
  await set('state/kev', JSON.stringify({ version: 1, current: { ...edition, text: `${edition.text} ` }, previous: null }));
  await expectControl('rollback', 'not_assessed', /not verified, so it is not compared with this instruction/u);
  // The default output and its compatibility shape are unchanged.
  assert.deepEqual(JSON.parse(await runPortableOperations(['source-status', 'kev'], options)), { source: 'kev', current: 'unverified', previous: null });
});

test('source-status --explain leaves an interrupted write and its journal untouched; normal recovery still applies', { timeout: 15_000 }, async t => {
  const directory = await stateDirectory(t);
  const filename = join(directory, PORTABLE_OPERATION_STATE_FILE);
  const journal = `${filename}-journal`;
  const options = { env: { WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory }, now: () => Date.parse('2026-11-15T09:00:00.000Z') };
  const store = createPortableOperationStore(directory, 'sources');
  assert.equal(await store.compareAndSet('state/kev', null, 'committed'), true);
  const committed = await store.read('state/kev');
  const interrupted = startPortableOperationProcess(directory, 'interrupt');
  t.after(async () => { if (interrupted.child.exitCode === null && interrupted.child.signalCode === null) interrupted.child.kill('SIGKILL'); await interrupted.exit; });
  assert.deepEqual(await interrupted.receive(), { awaitingCommit: true });
  // While the writer is active the explanation reports busy, without combining slots.
  const active = JSON.parse(await runPortableOperations(['source-status', 'kev', '--explain'], options)).explanation;
  assert.deepEqual([Object.keys(active), active.store], [['version', 'store', 'limitations'], 'busy']);
  interrupted.child.kill('SIGKILL');
  assert.deepEqual(await interrupted.exit, [null, 'SIGKILL']);
  const digest = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');
  const before = [await digest(filename), await digest(journal)];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const explained = JSON.parse(await runPortableOperations(['source-status', 'kev', '--explain'], options));
    assert.deepEqual(Object.keys(explained.explanation), ['version', 'store', 'limitations']);
    assert.equal(explained.explanation.store, 'recovery_required');
    assert.doesNotMatch(JSON.stringify(explained), new RegExp(directory.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
  }
  assert.deepEqual([await digest(filename), await digest(journal)], before, 'the database and its hot journal are byte-identical');
  // The ordinary reader still recovers the committed value and removes the journal.
  assert.deepEqual(await createPortableOperationStore(directory, 'sources').read('state/kev'), committed);
  await assert.rejects(stat(journal), { code: 'ENOENT' });
  assert.equal(JSON.parse(await runPortableOperations(['source-status', 'kev', '--explain'], options)).explanation.store, 'readable');
});

test('the operator command keeps source-status output and adds --explain only when selected', async t => {
  const directory = await stateDirectory(t);
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [fileURLToPath(new URL('../tools/portable-operations.mts', import.meta.url)), ...args], {
    env: { ...environmentWithoutV8Coverage({}), WHOISLEUTH_OPERATION_STATE_DIRECTORY: directory },
  });
  assert.equal((await run('source-status', 'kev')).stdout, '{"source":"kev","current":null,"previous":null}\n');
  const explained = JSON.parse((await run('source-status', 'kev', '--explain')).stdout);
  assert.equal(explained.source, 'kev');
  assert.equal(explained.explanation.version, 1);
  assert.deepEqual(explained.explanation.active, { state: 'missing' });
  assert.match((await run('--help')).stdout, /source-status <source> \[--explain\]/u);
});
