import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  buildWatchlistsWithoutHistory, MAX_WATCHLIST_CAPABILITY_COUNTS, MAX_WATCHLIST_FILE_CAPABILITIES, mergeWatchlistCapabilityFile, readWatchlistCapabilityFile,
  serializeWatchlistCapabilityFile, unknownWatchlistParts, WATCHLIST_CAPABILITY_FILE_SCHEMA,
} from '../packages/workspace/watchlist-capability-file.mts';
import { MAX_WATCHLIST_PORTABLE_BYTES } from '../packages/contracts/workspace-portability.mts';
import { buildWatchlistExport, mergeWatchlistStores, normalizeWatchlistCollection, normalizeWatchlistStore, parseWatchlistExport, serializeWatchlistExport } from '../packages/workspace/watchlist-store.mts';
import { readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { readWatchlistVersion9 } from './support/watchlist-version-9.mts';

type Json = Record<string, unknown>;
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** Lists as 3.0 records them, which were written by hand. */
const RECORDS = read('cli-release-3.0.0/watchlists-v9.records.json') as Record<string, Json & { results: Json[]; baseline: Json[]; history: Json[]; domainMetadata: Json[]; outstanding?: Json & { members: Json[] } }>;
const TIME = '2026-08-01T00:00:00.000Z', NEVER_CHECKED = { updatedAt: TIME, results: [], baseline: [], history: [], domainMetadata: [] };
const FILE = parseWatchlistExport(serializeWatchlistCapabilityFile(buildWatchlistsWithoutHistory(RECORDS, TIME))) as { capabilities: Json[]; file: Json & { watchlists: Json } };
const FUTURE = { id: 'colour-groups', version: 3, required: false, counts: { groups: 4, 'largest-group': Number.MAX_SAFE_INTEGER } };
const withPart = (...parts: readonly Json[]) => ({ ...FILE, capabilities: [...FILE.capabilities, ...parts] });

describe('a Watchlist file without check history', () => {
  test('keeps everything else, and says what it left out', () => {
    // An independent version 9 reader opens the lists inside it.
    const lists = readWatchlistVersion9(FILE.file);
    assert.deepEqual(Object.keys(lists), Object.keys(RECORDS));
    let checks = 0;
    for (const [name, before] of Object.entries(RECORDS)) {
      const after = lists[name] as typeof before;
      assert.deepEqual([after.updatedAt, after.results, after.baseline, after.domainMetadata], [before.updatedAt, before.results, before.baseline, before.domainMetadata], name);
      const recorded = before.history.filter(event => event.mode !== 'saved');
      checks += recorded.length;
      if (recorded.length) assert.deepEqual(after.outstanding, { from: null, earlier: 'unknown', members: [] }, `${name}: what changed before is unknown, not nothing`);
      assert.ok(after.history.every(event => event.mode === 'saved' && (event.changes as unknown[]).length === 0), name);
    }
    assert.ok(checks > 0);
    const domains = Object.values(RECORDS).reduce((total, list) => total + new Set([...list.results, ...list.domainMetadata].map(item => item.domain)).size, 0);
    assert.deepEqual(FILE.capabilities.map(({ id, required, counts }) => [id, required, id === 'record-totals' ? counts : (counts as Json).checks]),
      [['history-omitted', true, checks], ['record-totals', false, { lists: Object.keys(RECORDS).length, domains }]]);
    // The history and its changes are not in the file in any other form.
    for (const change of Object.values(RECORDS).flatMap(list => list.history.flatMap(event => event.changes as Json[]))) {
      if (typeof change.before === 'string' && change.before.length > 12 && !JSON.stringify(Object.values(lists)).includes(change.before)) assert.equal(JSON.stringify(FILE).includes(change.before), false);
    }
  });

  test('leaves a list that was never checked as it is', () => {
    const { file, capabilities } = buildWatchlistsWithoutHistory({ Empty: NEVER_CHECKED }, TIME);
    assert.deepEqual([capabilities[0]!.counts, plain(mergeWatchlistStores({}, file).watchlists.Empty!.outstanding)], [{ checks: 0, 'waiting-domains': 0 }, { from: null, earlier: 'known', members: [] }]);
  });

  test('adds new lists with unknown earlier changes, and never takes the place of a saved one', () => {
    const { watchlists, added, omitted } = mergeWatchlistCapabilityFile({ Other: NEVER_CHECKED }, FILE);
    assert.deepEqual([added, Object.keys(watchlists).length, omitted!.checks], [Object.keys(RECORDS).length, Object.keys(RECORDS).length + 1, (FILE.capabilities[0]!.counts as Json).checks]);
    const [name] = Object.keys(RECORDS), saved = normalizeWatchlistCollection(RECORDS);
    for (const local of [saved, { [name!]: saved[name!] }, { [name!.toUpperCase()]: saved[name!] }]) {
      const before = structuredClone(local);
      assert.throws(() => mergeWatchlistCapabilityFile(local, FILE), /already saved here/u);
      assert.deepEqual(local, before);
    }
  });

  test('is refused for a list that is paused for recovery, which needs all of its records', () => {
    const { watchlists } = normalizeWatchlistStore(read('workspace-lifecycle/watchlist-v5-membership-overflow.json'));
    assert.throws(() => buildWatchlistsWithoutHistory(watchlists, TIME), /paused for membership recovery/u);
  });
});

describe('the default export', () => {
  test('is the same file as before, without a capability', () => {
    const fixed = read('cli-release-3.0.0/watchlists-v9.json') as { exportedAt: string };
    assert.deepEqual(JSON.parse(serializeWatchlistExport(RECORDS, fixed.exportedAt)), fixed);
    assert.deepEqual(unknownWatchlistParts(fixed), []);
  });

  test('has readers that refuse the file with capabilities as a whole', async () => {
    // The browser, the CLI and earlier releases read a Watchlist file by its schema and version.
    assert.throws(() => mergeWatchlistStores({}, FILE), /not a WHOISleuth watchlist export/u);
    assert.throws(() => readWatchlistVersion9(FILE));
    await assert.rejects(readWorkspaceArchive(FILE));
  });
});

describe('capabilities', () => {
  test('that are required and unknown refuse the file, before any list is read', () => {
    const local = normalizeWatchlistCollection({ Other: NEVER_CHECKED }), before = structuredClone(local);
    const newer = { ...FILE, capabilities: [{ ...FILE.capabilities[0], version: 2 }] };
    for (const [file, name] of [[withPart({ ...FUTURE, required: true }), /colour-groups \(version 3\)/u], [newer, /history-omitted \(version 2\)/u],
      [{ ...withPart({ ...FUTURE, required: true }), file: { unreadable: true } }, /colour-groups/u]] as const) {
      // An agreement to leave out optional parts does not cover a required one.
      for (const leaveOut of [[], ['colour-groups (version 3)']]) assert.throws(() => mergeWatchlistCapabilityFile(local, file, leaveOut), name);
      assert.throws(() => unknownWatchlistParts(file), name);
    }
    assert.deepEqual(local, before);
  });

  test('that are optional and unknown survive a rewrite in full, and an import needs an agreement that names them', () => {
    const file = withPart(FUTURE), text = serializeWatchlistCapabilityFile(readWatchlistCapabilityFile(file));
    assert.deepEqual(JSON.parse(text), file);
    assert.equal(serializeWatchlistCapabilityFile(readWatchlistCapabilityFile(JSON.parse(text))), text);
    const parts = unknownWatchlistParts(file);
    assert.deepEqual(parts, ['colour-groups (version 3)']);
    for (const leaveOut of [[], ['colour-groups (version 2)'], [...parts, 'another (version 1)']]) assert.throws(() => mergeWatchlistCapabilityFile({}, file, leaveOut), /cannot keep/u);
    assert.throws(() => mergeWatchlistCapabilityFile({}, FILE, parts), /no longer holds/u);
    assert.deepEqual(mergeWatchlistCapabilityFile({}, file, parts), mergeWatchlistCapabilityFile({}, FILE), 'nothing of the unknown part reaches the lists');
    // A newer version of a known optional capability is unknown too, and its counts are not read as the known ones.
    const totals = { ...FILE, capabilities: [FILE.capabilities[0]!, { id: 'record-totals', version: 2, required: false, counts: { lists: 9_999 } }] };
    assert.deepEqual(unknownWatchlistParts(totals), ['record-totals (version 2)']);
  });

  test('hold only bounded counts, so nobody can add text, nested data or an oversized part', () => {
    const counts = (length: number) => Object.fromEntries(Array.from({ length }, (_, index) => [`count-${index}`, index]));
    for (const part of [
      { ...FUTURE, note: 'text' }, { ...FUTURE, counts: { note: 'text' } }, { ...FUTURE, counts: { nested: { value: 1 } } }, { ...FUTURE, counts: { many: [1] } }, { ...FUTURE, counts: [1] },
      { ...FUTURE, counts: { value: 1.5 } }, { ...FUTURE, counts: { value: -1 } }, { ...FUTURE, counts: { value: -0 } }, { ...FUTURE, counts: { value: 2 ** 53 } }, { ...FUTURE, counts: { value: null } },
      { ...FUTURE, counts: { 'review.example': 1 } }, { ...FUTURE, counts: counts(MAX_WATCHLIST_CAPABILITY_COUNTS + 1) }, { ...FUTURE, id: 'review.example' }, { ...FUTURE, id: 'a'.repeat(41) },
      { ...FUTURE, version: 0 }, { ...FUTURE, version: '3' }, { ...FUTURE, required: 'no' }, { id: FUTURE.id, version: 3, counts: {} }, FILE.capabilities[1]!, null as never,
      // A known capability cannot be downgraded to an optional one, or state other counts.
    ]) assert.throws(() => readWatchlistCapabilityFile(withPart(part)), /not valid/u, JSON.stringify(part));
    const [omitted, totals] = FILE.capabilities as [Json, Json];
    for (const capabilities of [[], [{ ...omitted, required: false }], [{ ...omitted, version: 2, required: false }], [{ ...totals, required: true }], [{ ...totals, counts: { lists: 1 } }], {}, null,
      Array.from({ length: MAX_WATCHLIST_FILE_CAPABILITIES + 1 }, (_, index) => ({ ...FUTURE, id: `part-${index}` }))]) {
      assert.throws(() => readWatchlistCapabilityFile({ ...FILE, capabilities }), /not valid/u, JSON.stringify(capabilities));
    }
    const full = Array.from({ length: MAX_WATCHLIST_FILE_CAPABILITIES }, (_, index) => ({ ...FUTURE, id: `part-${index}`, counts: counts(MAX_WATCHLIST_CAPABILITY_COUNTS) }));
    assert.equal(unknownWatchlistParts({ ...FILE, capabilities: full }).length, MAX_WATCHLIST_FILE_CAPABILITIES);
  });

  test('are compared with the lists, so a shortened, edited or mislabelled file is refused', () => {
    const [name] = Object.keys(FILE.file.watchlists), { [name!]: first, ...rest } = FILE.file.watchlists;
    const lists = (watchlists: Json) => ({ ...FILE, file: { ...FILE.file, watchlists } });
    for (const file of [lists(rest), lists({ ...FILE.file.watchlists, Added: first }), lists({ ...rest, [name!]: null }), lists({}), { ...FILE, extra: 1 }, { ...FILE, version: 0 },
      { ...FILE, file: { ...FILE.file, exportedAt: 'undated' } }, { ...FILE, file: { ...FILE.file, extra: 1 } },
      { ...FILE, file: buildWatchlistExport(RECORDS, TIME) }]) assert.throws(() => readWatchlistCapabilityFile(file), /not valid/u);
    assert.throws(() => readWatchlistCapabilityFile({ ...FILE, version: 2 }), /newer format 2/u);
    assert.throws(() => readWatchlistCapabilityFile({ ...FILE, file: { ...FILE.file, version: 10 } }), /newer schema 10/u);
    assert.throws(() => readWatchlistCapabilityFile(Object.defineProperty({ ...FILE }, 'capabilities', { enumerable: true, get: () => [] })), /accessor/u);
  });

  test('keep the size limit of a Watchlist file', () => {
    const file = readWatchlistCapabilityFile(FILE), exportedAt = 'x'.repeat(MAX_WATCHLIST_PORTABLE_BYTES);
    assert.throws(() => serializeWatchlistCapabilityFile({ ...file, file: { ...FILE.file, exportedAt } }), /do not fit/u);
  });
});
