import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertWatchlistExchange, WatchlistExchangeError } from '../packages/workspace/watchlist-exchange.mts';
import { buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistStore, packWatchlistExchange, serializeWatchlistExport } from '../packages/workspace/watchlist-store.mts';
import { buildMonitoringPlan } from '../packages/monitoring/monitoring-plan.mts';
import { MONITORING_PLAN_INPUT_SCHEMA, MONITORING_PLAN_VERSION } from '../packages/contracts/monitoring-plan.mts';
import { WATCHLIST_EXPORT_SUPPORTED_VERSIONS } from '../packages/contracts/workspace-portability.mts';
import { readWatchlistVersion9 } from './support/watchlist-version-9.mts';
import type { LaterStoreReport } from './support/later-watchlist-store.mts';

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** A file as 3.0 writes it, and the records that it holds, which were written by hand. */
const FILE = read('cli-release-3.0.0/watchlists-v9.json') as { exportedAt: string }, RECORDS = read('cli-release-3.0.0/watchlists-v9.records.json') as Record<string, Record<string, never>>;

test('the fixed 3.0 file holds the fixed records, for a reader that shares nothing with the product', () => {
  assert.deepEqual(readWatchlistVersion9(FILE), RECORDS);
});

test('the current reader and importer open the fixed 3.0 file to the same records', () => {
  assert.deepEqual(plain(normalizeWatchlistStore(FILE).watchlists), RECORDS);
  const imported = mergeWatchlistStores({}, FILE);
  assert.deepEqual([imported.added, plain(imported.watchlists)], [Object.keys(RECORDS).length, RECORDS]);
});

test('the current writer still says everything in a form that 3.0 reads', () => {
  assert.deepEqual(readWatchlistVersion9(plain(buildWatchlistExport(RECORDS, FILE.exportedAt))), RECORDS);
  assert.deepEqual(JSON.parse(serializeWatchlistExport(RECORDS, FILE.exportedAt)), FILE, 'the file itself is the same too');
  assert.deepEqual(readWatchlistVersion9(plain(packWatchlistExchange(RECORDS))), RECORDS);
  // A list with too many members is paused, and it is still written whole.
  const recovered = normalizeWatchlistStore(read('workspace-lifecycle/watchlist-v5-membership-overflow.json')).watchlists;
  assert.ok(Object.values(recovered).some(entry => entry.membershipRecovery));
  assert.deepEqual(readWatchlistVersion9(plain(packWatchlistExchange(recovered))), plain(recovered));
});

test('a file in a version that 3.0 does not know is refused, whatever it holds', () => {
  assert.throws(() => mergeWatchlistStores({}, { ...FILE, version: 10 }), /newer schema 10/u);
  assert.throws(() => readWatchlistVersion9({ ...FILE, version: 10 }));
});

test('lists that version 9 cannot hold in full are refused, and the message names the field but no value', () => {
  assertWatchlistExchange(RECORDS);
  const altered = (change: (list: any) => void) => { const lists = structuredClone(RECORDS); change(lists['Every field']); return lists; };
  const cases: [field: string, change: (list: any) => void][] = [
    ['retiredAt', list => { list.retiredAt = 'private value'; }],
    ['results[].registryLock', list => { list.results[0].registryLock = 'private value'; }],
    ['results[].availability', list => { list.results[0].availability = 'private value'; }],
    ['baseline[].registrationAlternates.registrarName.source', list => { list.baseline[0].registrationAlternates.registrarName.source = 'private value'; }],
    ['results[].registrationFieldSources.updatedDate', list => { list.results[0].registrationFieldSources.updatedDate = 'rdap'; }],
    ['results[].webCollectionQuality.version', list => { list.results[0].webCollectionQuality.version = 2; }],
    ['results[].pageTitle', list => { list.results[0].pageTitle = 'private value'.repeat(20); }],
    ['results[].nameservers', list => { list.results[0].nameservers = Array.from({ length: 13 }, (_, index) => `ns${index}.example.net`); }],
    ['results', list => { list.results = Array.from({ length: 2_001 }, () => list.results[0]); }],
    ['history', list => { list.history = Array.from({ length: 13 }, () => list.history[0]); }],
    ['history[].changes[].field', list => { list.history[0].changes[0].field = 'private value'; }],
    ['history[].changes[].before', list => { list.history[0].changes[2].before = 'private value'; }],
    ['domainMetadata[].contexts[].conditions[].id', list => { list.domainMetadata[0].contexts[0].conditions[0].id = 'private value'; }],
    ['domainMetadata[].candidate.sources[].licence', list => { list.domainMetadata[0].candidate.sources[0].licence = 'private value'; }],
    ['outstanding.members[].changes[].steps[].value', list => { list.outstanding.members[0].changes[0].steps[0].value = 'private value'; }],
    ['outstanding.members[].changes[].steps', list => { const { steps } = list.outstanding.members[0].changes[0]; list.outstanding.members[0].changes[0].steps = [...steps, ...steps, ...steps]; }],
    ['outstanding.members[].reviews[].reviewer', list => { list.outstanding.members[0].reviews[0].reviewer = 'private value'; }],
    ['membershipRecovery', list => { list.membershipRecovery = 'private value'; }],
  ];
  for (const [field, change] of cases) {
    assert.throws(() => assertWatchlistExchange(altered(change)), (error: unknown) => {
      assert.ok(error instanceof WatchlistExchangeError, field);
      assert.ok(error.message.includes(`(${field})`), `${field}: ${error.message}`);
      assert.ok(!error.message.includes('private value') && !error.message.includes('Every field'), field);
      return true;
    }, field);
  }
});

test('a later store version changes no file, and a later value is refused instead of being marked as version 9', { timeout: 60_000 }, () => {
  const run = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(new URL('./support/later-watchlist-store.mts', import.meta.url))], { encoding: 'utf8', timeout: 45_000 });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout) as LaterStoreReport;
  assert.deepEqual([report.storeVersion, report.storedVersion], [10, 10], 'the simulated store does write version 10');
  assert.deepEqual(report.exported, FILE);
  assert.deepEqual(readWatchlistVersion9(report.plan), RECORDS);
  assert.deepEqual([report.archived, report.archivedVersion], [FILE, 9]);
  assert.deepEqual([report.reopened, report.imported], [RECORDS, RECORDS]);
  assert.deepEqual([report.exportContract.currentVersion, report.exportContract.supportedVersions], [9, WATCHLIST_EXPORT_SUPPORTED_VERSIONS]);
  assert.match(report.storedAsFile, /newer schema 10/u, 'the stored document itself is not a file');
  // The later store keeps an availability that 3.0 would leave out.
  assert.equal(report.laterValueStored, 'redemption');
  for (const refused of report.laterValueRefused) assert.match(refused, /^WatchlistExchangeError: .*results\[\]\.availability/u);
  assert.equal(report.laterValueRefused.length, 3);
});

test('a plan holds the same version, and plans from the browser of 3.0 stay readable', () => {
  const input = (watchlists: unknown) => ({ schema: MONITORING_PLAN_INPUT_SCHEMA, version: MONITORING_PLAN_VERSION, watchlists, purpose: 'registration', intervalHours: 24 });
  const { exportedAt: _time, ...embedded } = FILE;
  const lists = packWatchlistExchange(RECORDS);
  assert.deepEqual(plain(lists), embedded);
  const plan = buildMonitoringPlan(input(embedded), FILE.exportedAt);
  assert.deepEqual(plan.targets.map(target => target.domain).sort(), ['first.example', 'second.example', 'unobserved.example', 'xn--mnchen-3ya.example']);
  assert.deepEqual(buildMonitoringPlan(input(lists), FILE.exportedAt), plan);
});
