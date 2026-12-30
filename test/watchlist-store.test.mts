import { requiredValue } from './value-assertions.mts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  assertWatchlistStoreBudget,
  buildWatchlistExport,
  MAX_WATCHLIST_INPUTS,
  MAX_WATCHLIST_NAME_LENGTH,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_STORE_BYTES,
  mergeWatchlistStores,
  normalizeWatchlistName,
  normalizeWatchlistStore,
  serializeWatchlistStore,
  WATCHLIST_SCHEMA,
  WATCHLIST_SCHEMA_VERSION,
  watchlistStoreVersion,
  planWatchlistUpdate,
  applyReviewedWatchlistUpdate,
  planHostedWatchlistRestore,
  applyReviewedHostedWatchlistRestore,
} from '../frontend/src/lib/analysis/watchlist-store.ts';
import { mergeHostedWatchlist, resolveWatchlistMutationTarget } from '../frontend/src/lib/watchlists.ts';
import { sameData } from '../frontend/src/lib/same-data.ts';
import { registrationFieldSource } from '../packages/evidence/registration-nameservers.mts';
import { WATCHLIST_EXCHANGE_VERSION } from '../packages/contracts/workspace-portability.mts';
import { appendWatchlistScan, watchlistActiveDomains, MAX_WATCHLIST_DOMAINS } from '../packages/workspace/watchlist-history.mts';
import { createScheduledWatchlist, emptyScheduledMonitorState, normalizeScheduledMonitorState } from '../packages/monitoring/scheduled-monitor-model.mts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';

const NOW = '2026-07-14T08:00:00.000Z';

test('an older or undated Bulk row cannot roll back a dated baseline, even alongside newer rows', () => {
  const original = normalizeWatchlistStore({ Review: entry() }).watchlists;
  const newer = '2026-07-15T00:00:00.000Z';
  const next = { domain: 'example.invalid', availability: 'available', scanDepth: 'fast' as const, observedAt: newer };
  for (const operation of ['merge', 'replace'] as const) {
    for (const observedAt of ['2026-07-13T10:00:00.000Z', null, 'invalid']) {
      const plan = planWatchlistUpdate(original, 'Review', [{ ...next, observedAt }, { ...next, domain: 'other.example' }], 'fast', operation);
      assert.throws(() => applyReviewedWatchlistUpdate(original, plan), /newer check|observation time is unavailable/);
      assert.equal(original.Review?.baseline[0]?.availability, 'registered');
    }
    const plan = planWatchlistUpdate(original, 'Review', [next], 'fast', operation);
    const stored = applyReviewedWatchlistUpdate(original, plan).watchlists.Review!;
    assert.equal(stored.history.at(-1)?.checkedAt, newer);
    assert.equal(stored.baseline[0]?.availability, 'available');
    assert.equal(stored.results[0]?.observedAt, newer);
    assert.equal(Object.hasOwn(stored.baseline[0]!, 'observedAt'), false);
  }
});

test('equal-time observations cannot invent a change, duplicate a check or block a different member', () => {
  const original = normalizeWatchlistStore({ Review: entry() }).watchlists;
  const saved = original.Review!;
  const observed = { ...saved.results[0]!, observedAt: NOW };
  const apply = (row: typeof observed) => applyReviewedWatchlistUpdate(original,
    planWatchlistUpdate(original, 'Review', [row], 'fast', 'merge')).watchlists.Review!;
  assert.deepEqual(apply(observed).history, saved.history);
  assert.throws(() => apply({ ...observed, registrarName: 'Different' }), /same check time/u);
  const pair = apply({ ...observed, domain: 'other.example' });
  assert.equal(pair.results.length, 2);
  const update = (prior: typeof pair, domain: string) => {
    const rows = [{ ...observed, domain, availability: 'available', observedAt: '2026-07-15T00:00:00Z' }];
    const watchlists = { Review: prior };
    return applyReviewedWatchlistUpdate(watchlists, planWatchlistUpdate(watchlists, 'Review', rows, 'fast', 'merge')).watchlists.Review!;
  };
  const first = update(pair, observed.domain);
  const second = update(first, 'other.example');
  assert.ok(second.results.every(row => row.availability === 'available'));
});

const MEMBER_A = { domain: 'a.example', availability: 'registered', scanDepth: 'fast' as const, registrarName: 'First', registrationSource: 'rdap' as const };
const MEMBER_B = { ...MEMBER_A, domain: 'b.example' };
const T1 = '2026-07-15T00:00:00.000Z', T2 = '2026-07-16T00:00:00.000Z', T3 = '2026-07-17T00:00:00.000Z';
type Store = ReturnType<typeof normalizeWatchlistStore>['watchlists'];
type Row = Parameters<typeof planWatchlistUpdate>[2][number];
const saveRows = (current: Store, rows: Row[], operation: 'merge' | 'replace' = 'merge') =>
  applyReviewedWatchlistUpdate(current, planWatchlistUpdate(current, 'Review', rows, 'fast', operation));
const reload = (current: Store): Store => normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(current))).watchlists;
const transfer = (current: Store): Store => mergeWatchlistStores({}, JSON.parse(JSON.stringify(buildWatchlistExport(current, T3)))).watchlists;
const memberTimes = (current: Store) => current.Review!.results.map(row => [row.domain, row.observedAt ?? null]);

test('a member is ordered by its own check, so another member checked at the same time cannot block it', () => {
  const initial = saveRows({}, [{ ...MEMBER_A, observedAt: NOW }, { ...MEMBER_B, observedAt: NOW }]).watchlists;
  for (const persist of [reload, transfer]) for (const [first, second] of [[MEMBER_B, MEMBER_A], [MEMBER_A, MEMBER_B]] as const) {
    const unchanged = saveRows(initial, [{ ...first, observedAt: T1 }]);
    assert.deepEqual(unchanged.changes, []);
    const saved = persist(unchanged.watchlists);
    assert.deepEqual(new Map(memberTimes(saved) as [string, string][]), new Map([[first.domain, T1], [second.domain, NOW]]));

    const updated = saveRows(saved, [{ ...second, registrarName: 'Second', observedAt: T1 }]);
    assert.deepEqual(updated.changes.map(change => [change.domain, change.field, change.after]), [[second.domain, 'registrarName', 'Second']]);
    assert.deepEqual(new Set(memberTimes(updated.watchlists).map(([, time]) => time)), new Set([T1]));

    // The member that was checked at that time is still tied, whichever way the selection is saved.
    for (const operation of ['merge', 'replace'] as const) {
      assert.throws(() => saveRows(saved, [{ ...first, registrarName: 'Second', observedAt: T1 }], operation), /same check time/u);
      assert.throws(() => saveRows(saved, [{ ...first, observedAt: NOW }], operation), /newer check/u);
    }
    assert.deepEqual(saveRows(saved, [{ ...first, observedAt: T1 }]).watchlists, saved);
  }
  const only = (row: Row) => serializeWatchlistStore(saveRows(initial, [{ ...row, observedAt: T1 }]).watchlists);
  assert.notEqual(only(MEMBER_A), only(MEMBER_B));
});

test('a saved list is the same data after a reload, and any change to its history is a difference', () => {
  const first = saveRows({}, [{ ...MEMBER_A, observedAt: NOW }, { ...MEMBER_B, observedAt: NOW }]).watchlists;
  const saved = saveRows(first, [{ ...MEMBER_A, registrarName: 'Second', observedAt: T1 }]).watchlists;
  const entryOf = (current: Store) => current.Review!;
  assert.notEqual(entryOf(reload(saved)), entryOf(saved));
  assert.equal(sameData(entryOf(reload(saved)), entryOf(saved)), true);
  assert.equal(sameData(entryOf(first), entryOf(saved)), false);
  assert.equal(sameData(entryOf(first).history, entryOf(saved).history), false);
  // A later check that finds no change still moves the row that it read.
  const checked = saveRows(saved, [{ ...MEMBER_A, registrarName: 'Second', observedAt: T2 }]).watchlists;
  assert.equal(sameData(entryOf(checked).results, entryOf(saved).results), false);
  const nested = structuredClone(entryOf(saved).history);
  assert.equal(sameData(nested, entryOf(saved).history), true);
  nested.at(-1)!.changes[0]!.after = 'Third';
  assert.equal(sameData(nested, entryOf(saved).history), false);
  assert.equal(sameData(entryOf(saved).history.slice(1), entryOf(saved).history), false);
});

test('plain data keeps its types, order and missing values apart', () => {
  type Pairs = readonly (readonly [left: unknown, right: unknown])[];
  const same: Pairs = [
    [{ a: 1, b: { c: [1, 2] } }, { a: 1, b: { c: [1, 2] } }], [[], []], [null, null], [undefined, undefined], [Number.NaN, Number.NaN], ['', ''],
  ];
  for (const [left, right] of same) assert.equal(sameData(left, right), true, JSON.stringify(left));
  const different: Pairs = [
    [{ a: 1, b: 2 }, { b: 2, a: 1 }], [[1, 2], [2, 1]], [[1], [1, undefined]], [{ a: 1 }, { a: 1, b: undefined }],
    [{ a: null }, { a: undefined }], [{ a: undefined }, { b: undefined }], [{ a: null }, { a: Number.NaN }], [[null], [undefined]], [{ a: null }, { a: () => null }],
    [[], {}], [['x'], { 0: 'x' }], [null, {}], [{}, null], [0, -0], [1, '1'], [0, false], ['', null], [{ a: { b: 1 } }, { a: { b: 2 } }],
  ];
  for (const [left, right] of different) {
    assert.equal(sameData(left, right), false, `${JSON.stringify(left)} and ${JSON.stringify(right)}`);
    assert.equal(sameData(right, left), false, `${JSON.stringify(right)} and ${JSON.stringify(left)}`);
  }
});

test('mixed member times are kept apart, and repeating them adds nothing after a later check', () => {
  const rows = [{ ...MEMBER_A, observedAt: NOW }, { ...MEMBER_B, observedAt: T1 }];
  for (const operation of ['merge', 'replace'] as const) {
    const saved = reload(saveRows({}, rows, operation).watchlists);
    assert.deepEqual(memberTimes(saved), [['a.example', NOW], ['b.example', T1]]);
    assert.equal(saved.Review!.updatedAt, T1);
    assert.deepEqual(saveRows(saved, rows, operation).watchlists, saved);

    const later = transfer(saveRows(saved, [{ ...MEMBER_B, availability: 'available', observedAt: T2 }]).watchlists);
    assert.deepEqual(memberTimes(later), [['a.example', NOW], ['b.example', T2]]);
    assert.deepEqual(saveRows(later, [rows[0]!]).watchlists, later);
    // One stale, tied or undated row stops the whole selection.
    for (const row of [rows[1]!, { ...MEMBER_B, observedAt: T2 }, { ...MEMBER_B, observedAt: null }]) {
      assert.throws(() => saveRows(later, [{ ...MEMBER_A, observedAt: T3 }, row], operation), /newer check|same check time|observation time is unavailable/u);
    }
    // History is one sequence, so a new result from before its latest check has no place in it.
    assert.throws(() => saveRows(later, [{ ...MEMBER_A, registrarName: 'Second', observedAt: T1 }], operation), /newer check/u);
  }
});
test('a run or save time neither blocks a member observed after its own check nor dates one without a time', () => {
  const batch = [{ ...MEMBER_A, observedAt: T1 }, { ...MEMBER_B, observedAt: T2 }];
  const hosted = (current: Store): Store => {
    const created = createScheduledWatchlist({ id: 'watchlist-00000001', name: 'Review', intervalHours: 24, now: T3, entry: current.Review! });
    const state = normalizeScheduledMonitorState(JSON.parse(JSON.stringify({ ...emptyScheduledMonitorState(), watchlists: [created] })));
    return applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', state.watchlists[0]!.entry));
  };
  for (const persist of [reload, transfer, hosted]) for (const stored of [
    saveRows({}, batch).watchlists, { Review: appendWatchlistScan(null, batch, { checkedAt: T3, mode: 'fast' }).entry },
  ]) {
    const saved = persist(stored);
    assert.deepEqual(memberTimes(saved), [['a.example', T1], ['b.example', T2]]);
    const second = [{ ...MEMBER_A, registrarName: 'Second', observedAt: T2 }, { ...MEMBER_B, registrarName: 'Second', observedAt: T2 }];
    const updated = saveRows(saved, [second[0]!]);
    assert.deepEqual(updated.changes.map(change => [change.domain, change.field]), [['a.example', 'registrarName']]);
    assert.deepEqual(persist(updated.watchlists).Review!.results.map(row => [row.registrarName, row.observedAt, row.registrationSource]),
      [['Second', T2, 'rdap'], ['First', T2, 'rdap']]);

    for (const operation of ['merge', 'replace'] as const) for (const rows of [[second[1]!], second]) {
      assert.throws(() => saveRows(saved, rows, operation), /same check time/u);
    }
    // An unattended run records the member it can order and keeps the other one, with its baseline.
    const run = appendWatchlistScan(saved.Review!, second, { checkedAt: T3, mode: 'fast', unorderedMembers: 'retain' });
    assert.deepEqual(run.changes.map(change => change.domain), ['a.example']);
    for (const rows of [run.entry.results, run.entry.baseline]) assert.deepEqual(rows.map(row => row.registrarName), ['Second', 'First']);
  }

  for (const options of [{ checkedAt: T3 }, {}]) {
    const entry = appendWatchlistScan(null, [MEMBER_A, batch[1]!], options).entry;
    assert.deepEqual(memberTimes(reload({ Review: entry })), [['a.example', null], ['b.example', T2]]);
    assert.ok(entry.history[0]!.checkedAt! >= T3);
  }
  const dated = saveRows({}, batch).watchlists;
  const undated = planWatchlistUpdate(dated, 'Review', [{ ...MEMBER_A, registrarName: 'Second' }], 'fast', 'merge');
  assert.throws(() => applyReviewedWatchlistUpdate(dated, undated, T3), /observation time is unavailable/u);
});

test('members saved before check times were kept stay undated until they are checked again', () => {
  const { registrationSource: _source, ...oldA } = MEMBER_A;
  const oldB = { ...oldA, domain: 'b.example' };
  const event = { checkedAt: NOW, mode: 'fast', resultCount: 1, conclusiveCount: 1, changeCount: 0, omittedChanges: 0, changes: [] };
  const document = (version: number, results: object[]) => ({ schema: WATCHLIST_SCHEMA, version,
    watchlists: { Review: { updatedAt: NOW, results, baseline: results, history: [event], domainMetadata: [] } } });
  const old = normalizeWatchlistStore(document(6, [oldA, oldB])).watchlists;
  assert.deepEqual(memberTimes(old), [['a.example', null], ['b.example', null]]);
  assert.ok(old.Review!.results.every(row => !Object.hasOwn(row, 'observedAt') && !Object.hasOwn(row, 'registrationSource')));
  assert.deepEqual(transfer(old), old);

  // The list records a check at NOW without naming its members, so a different result at NOW cannot be ordered.
  assert.throws(() => saveRows(old, [{ ...MEMBER_A, registrarName: 'Second', observedAt: NOW }]), /same check time/u);
  const repeated = saveRows(old, [{ ...MEMBER_A, observedAt: NOW }]);
  assert.deepEqual([repeated.changes, repeated.watchlists.Review!.history], [[], old.Review!.history]);
  const next = saveRows(old, [{ ...MEMBER_A, registrarName: 'Second', observedAt: T1 }]);
  assert.deepEqual(next.changes, [], 'the first named source establishes the baseline');
  assert.equal(next.watchlists.Review!.baseline[0]!.registrarName, 'Second');
  assert.deepEqual(memberTimes(reload(next.watchlists)), [['a.example', T1], ['b.example', null]]);

  for (const field of [{ observedAt: NOW }, { registrationSource: 'rdap' }, { registrationFieldSources: {} }, { registrationAlternates: {} }]) {
    assert.throws(() => normalizeWatchlistStore(document(6, [{ ...oldA, ...field }])), /schema 7/u);
    assert.throws(() => mergeWatchlistStores({}, document(5, [{ ...oldA, ...field }])), /schema 7/u);
  }
  assert.doesNotThrow(() => normalizeWatchlistStore(document(7, [MEMBER_A])));
});

test('an imported list cannot replace a later check of a shared member', () => {
  const local = saveRows({}, [{ ...MEMBER_A, registrarName: 'Local', observedAt: T1 }, { ...MEMBER_B, observedAt: NOW }]).watchlists;
  const incoming = (a: string | null) => {
    const store = saveRows({}, [{ ...MEMBER_A, observedAt: NOW }, { ...MEMBER_B, availability: 'available', observedAt: T2 }]).watchlists;
    const { observedAt: _time, ...row } = store.Review!.results[0]!;
    store.Review!.results[0] = a ? { ...row, observedAt: a } : row;
    return buildWatchlistExport(store, T3);
  };
  for (const time of [NOW, T1, null]) {
    const merged = mergeWatchlistStores(local, incoming(time));
    assert.deepEqual([merged.updated, merged.skipped, merged.watchlists], [0, 1, local]);
  }
  const merged = mergeWatchlistStores(local, incoming(T2));
  assert.equal(merged.updated, 1);
  assert.deepEqual(memberTimes(merged.watchlists), [['a.example', T2], ['b.example', T2]]);
});
test('a later import or backup keeps a dated member check that only a reviewed restore may replace', async () => {
  const local = saveRows({}, [{ ...MEMBER_A, registrarName: 'Local', observedAt: T2 }]).watchlists;
  const b = { ...MEMBER_B, observedAt: T3 };
  const importFile = async (store: Store, into = local) => mergeWatchlistStores(into, JSON.parse(JSON.stringify(buildWatchlistExport(store, T3)))).watchlists;
  const importBackup = async (store: Store, into = local) => {
    const archive = JSON.parse(JSON.stringify(await buildWorkspaceArchive({ watchlists: store }, { generatedAt: T3 })));
    const sections = (await previewWorkspaceArchive(archive, { watchlists: into })).sections.filter(section => section.id === 'watchlists');
    return requiredValue(mergeReadyWorkspaceArchiveData({ watchlists: into }, sections, T3)[0]).document as Store;
  };
  const undated = saveRows({}, [{ ...MEMBER_A, registrarName: 'Undated', observedAt: T3 }, b]).watchlists;
  delete undated.Review!.results[0]!.observedAt;
  for (const snapshot of [
    saveRows({}, [{ ...MEMBER_A, registrarName: 'Earlier', observedAt: T1 }, b]).watchlists,
    saveRows({}, [{ ...MEMBER_A, registrarName: 'Conflicting', observedAt: T2 }, b]).watchlists,
    undated,
    saveRows({}, [b]).watchlists,
  ]) {
    assert.ok(snapshot.Review!.updatedAt! > local.Review!.updatedAt!);
    for (const merge of [importFile, importBackup]) {
      const kept = (await merge(snapshot)).Review!;
      const { domainMetadata: _kept, ...evidence } = kept, { domainMetadata: _local, ...stored } = local.Review!;
      assert.deepEqual(evidence, stored);
      // The member still has its baseline, so its next change is reported.
      const next = saveRows({ Review: kept }, [{ ...MEMBER_A, registrarName: 'Next', observedAt: T3 }]);
      assert.deepEqual(next.changes.map(change => [change.domain, change.before, change.after]), [['a.example', 'Local', 'Next']]);
    }
    const restored = applyReviewedHostedWatchlistRestore(local, planHostedWatchlistRestore(local, 'Review', snapshot.Review!));
    assert.deepEqual(restored.Review!.results, snapshot.Review!.results);
  }
  for (const a of [{ ...MEMBER_A, registrarName: 'Local', observedAt: T2 }, { ...MEMBER_A, registrarName: 'Later', observedAt: T3 }]) {
    const snapshot = saveRows({}, [a, b]).watchlists;
    for (const merge of [importFile, importBackup]) assert.deepEqual((await merge(snapshot)).Review!.results, snapshot.Review!.results);
  }
  // A list saved before member times were kept still follows the time of the list.
  const legacy = structuredClone(local);
  for (const row of legacy.Review!.results) delete row.observedAt;
  for (const merge of [importFile, importBackup]) {
    const stale = saveRows({}, [{ ...MEMBER_A, registrarName: 'Earlier', observedAt: T1 }, b]).watchlists;
    const kept = (await merge(stale, legacy)).Review!;
    assert.deepEqual([kept.results, kept.baseline], [legacy.Review!.results, legacy.Review!.baseline]);
    const later = saveRows({}, [{ ...MEMBER_A, registrarName: 'Later', observedAt: T3 }, b]).watchlists;
    assert.deepEqual((await merge(later, legacy)).Review!.results, later.Review!.results);
  }
  const replaced = mergeWatchlistStores(legacy, buildWatchlistExport(saveRows({}, [b]).watchlists, T3));
  assert.deepEqual(memberTimes(replaced.watchlists), [['b.example', T3]]);

  // The same check without its recorded source is not a complete copy: the next source would then look like a change.
  const { registrationSource: _source, ...unnamed } = MEMBER_A;
  const named = { ...unnamed, registrationSource: 'whois' as const };
  const limited = { sourceCoverage: [{ source: 'whois', state: 'partial' }, { source: 'availability', state: 'complete' }] };
  for (const build of [
    (row: typeof unnamed) => saveRows({}, [{ ...row, observedAt: T2 }]).watchlists,
    // A limited check keeps no registration values, so only the baseline still names their source.
    (row: typeof unnamed) => saveRows(saveRows({}, [{ ...row, observedAt: T1 }]).watchlists, [{ ...row, ...limited, observedAt: T2 }]).watchlists,
  ]) {
    const known = build(named), withoutSource = saveRows(build(unnamed), [b]).watchlists, withSource = saveRows(build(named), [b]).watchlists;
    for (const merge of [importFile, importBackup]) {
      for (const [incoming, expected] of [[withoutSource, known], [withSource, withSource]] as const) {
        const merged = await merge(incoming, known);
        assert.deepEqual([merged.Review!.results, merged.Review!.baseline], [expected.Review!.results, expected.Review!.baseline]);
        const next = (registrationSource: 'rdap' | 'whois') =>
          saveRows(merged, [{ ...MEMBER_A, registrarName: 'Next', registrationSource, observedAt: T3 }]).changes.map(change => change.after);
        assert.deepEqual([next('rdap'), next('whois')], [[], ['Next']]);
      }
      // A copy that names the source can still replace one that does not.
      assert.deepEqual((await merge(withSource, build(unnamed))).Review!.baseline, withSource.Review!.baseline);
    }
    const restored = applyReviewedHostedWatchlistRestore(known, planHostedWatchlistRestore(known, 'Review', withoutSource.Review!));
    assert.deepEqual(restored.Review!.baseline, withoutSource.Review!.baseline);
  }

  // A newer list can carry a much older WHOIS value in its primary or alternate
  // baseline. Neither the member's missing answer nor another member dates it.
  const before = new Date(Date.parse(NOW) - 60_000).toISOString();
  const after = new Date(Date.parse(T3) + 60_000).toISOString();
  const whois = (registrarName: string, observedAt: string) => ({
    ...MEMBER_A, registrarName, registrationSource: 'whois' as const, observedAt,
  });
  for (const seed of [{}, saveRows({}, [{ ...MEMBER_A, observedAt: before }]).watchlists]) {
    const localAnswer = saveRows(seed, [whois('Local registrar', T1)]).watchlists;
    const localGap = saveRows(localAnswer, [{ ...MEMBER_A, registrarName: null, observedAt: T2 }]).watchlists;
    const oldAnswer = saveRows(seed, [whois('Older registrar', NOW)]).watchlists;
    for (const merge of [importFile, importBackup]) {
      for (const observedAt of [T2, T3]) {
        const incoming = saveRows(oldAnswer, [{ ...MEMBER_A, registrarName: null, observedAt }, b]).watchlists;
        const kept = reload(await merge(incoming, localGap));
        assert.deepEqual(saveRows(kept, [whois('Local registrar', after)]).changes, []);
        assert.deepEqual(saveRows(kept, [whois('Next registrar', after)]).changes.map(change => [change.before, change.after]),
          [['Local registrar', 'Next registrar']]);
      }
      const current = saveRows(oldAnswer, [whois('Current registrar', T3), b]).watchlists;
      const updated = reload(await merge(current, localGap));
      assert.deepEqual(saveRows(updated, [whois('Next registrar', after)]).changes.map(change => change.before), ['Current registrar']);
    }
  }
});

test('a newer check without a source neither replaces nor hides a registration value whose source is known', async () => {
  const at = (step: number) => new Date(Date.parse(T1) + step * 60 * 60 * 1000).toISOString();
  type Step = readonly [registrar: string, source?: 'rdap' | 'whois' | undefined, rest?: Partial<Row>];
  const backup = async (current: Store): Promise<Store> => {
    const archive = JSON.parse(JSON.stringify(await buildWorkspaceArchive({ watchlists: current }, { generatedAt: at(24) })));
    const sections = (await previewWorkspaceArchive(archive, {})).sections.filter(section => section.id === 'watchlists');
    return requiredValue(mergeReadyWorkspaceArchiveData({}, sections, at(24))[0]).document as Store;
  };
  const row = ([registrarName, registrationSource, rest]: Step, step: number): Row => {
    const { registrationSource: _source, ...unsourced } = MEMBER_A;
    return { ...unsourced, registrarName, ...(registrationSource ? { registrationSource } : {}), ...rest, observedAt: at(step) };
  };
  const play = async (steps: readonly Step[], persist: (current: Store) => Store | Promise<Store>) => {
    let current: Store = {};
    const reported: string[][] = [];
    for (const [step, value] of steps.entries()) {
      const saved = saveRows(current, [row(value, step)]);
      reported.push(saved.changes.map(change => `${change.field}: ${change.before} to ${change.after}`));
      current = await persist(saved.watchlists);
      const latest = current.Review!.results[0]!;
      assert.deepEqual([latest.registrarName, registrationFieldSource(latest, 'registrarName')], [value[0], value[1] ?? null], 'the latest row keeps its own value and source');
      assert.equal(current.Review!.history.at(-1)!.changeCount, saved.changes.length, 'the stored event reports the same changes');
    }
    return { reported, baseline: current.Review!.baseline[0]!, current };
  };
  const registrar = (before: string, after: string) => [`registrarName: ${before} to ${after}`];

  for (const persist of [(current: Store) => current, reload, transfer, backup]) for (const [first, second] of [['rdap', 'whois'], ['whois', 'rdap']] as const) {
    // Two sources that name the registrar differently, with an unsourced check between them.
    const mixed = await play([['A', first], ['B', second], ['A'], ['B', second], ['A', first]], persist);
    assert.deepEqual(mixed.reported, [[], [], [], [], []]);
    assert.deepEqual([mixed.baseline.registrarName, mixed.baseline.registrationSource], ['A', first]);
    // Whatever value it has, a check without a source reports no change once the recorded value has one.
    for (const steps of [
      [['A', first], ['B', second], ['B'], ['A', first]],
      [['A', first], ['B'], ['A', first]],
      [['A', first], ['B'], ['C'], ['A', first]],
      [['A', first], ['B', second], ['C'], ['B', second]],
      [['A', first], ['B', second], ['C'], ['D'], ['B', second], ['A', first]],
    ] satisfies Step[][]) {
      const { reported, baseline } = await play(steps, persist);
      assert.deepEqual(reported, steps.map(() => []), JSON.stringify(steps));
      assert.deepEqual([baseline.registrarName, baseline.registrationSource], ['A', first]);
    }

    // Real changes stay visible, from the recorded source and from the second one.
    const moved = await play([['A', first], ['B', second], ['A'], ['C', first]], persist);
    assert.deepEqual(moved.reported.at(-1), registrar('A', 'C'));
    assert.deepEqual([moved.baseline.registrarName, moved.baseline.registrationSource], ['C', first]);
    assert.deepEqual((await play([['A', first], ['B', second], ['D', second]], persist)).reported.at(-1), registrar('B', 'D'));
    // The second publisher can omit a field without either publisher losing its own comparable value.
    const switched = (await play([['A', first], ['B', second]], persist)).current;
    assert.equal(switched.Review!.baseline[0]!.registrationAlternates, undefined);
    const gap = await persist(saveRows(switched, [row(['', second], 2)]).watchlists);
    assert.equal(gap.Review!.results[0]!.registrarName, null);
    assert.equal(gap.Review!.results[0]!.registrationAlternates, undefined);
    assert.deepEqual(gap.Review!.baseline[0]!.registrationAlternates, { registrarName: { source: second, value: 'B' } });
    let alternating = gap;
    for (const [step, [supplier, before, after]] of ([[second, 'B', 'C'], [first, 'A', 'D'], [second, 'C', 'E']] as const).entries()) {
      const saved = saveRows(alternating, [row([after, supplier], step + 3)]);
      assert.deepEqual(saved.changes.map(change => [change.before, change.after]), [[before, after]]);
      alternating = await persist(saved.watchlists);
    }
    assert.deepEqual((await play([['A', first], ['B', second], ['Unsourced'], ['C', second]], persist)).reported.at(-1), registrar('B', 'C'));
    // A value first seen without a source is reported when the recorded source states it.
    assert.deepEqual((await play([['A', first], ['C'], ['C'], ['C', first], ['C', first]], persist)).reported, [[], [], [], registrar('A', 'C'), []]);
    // An unknown publisher cannot confirm a change. The first named answer establishes its own baseline.
    assert.deepEqual((await play([['A'], ['B'], ['C', first], ['D', first], ['E']], persist)).reported,
      [[], [], [], registrar('C', 'D'), []]);

    // Each field keeps its own source, and evidence that is not a registration value follows the newer check.
    const nameserver = (name: string) => ({ scanDepth: 'deep', nameservers: [name], registrationFieldSources: { nameservers: second } }) as const;
    const fields = await play([
      ['A', first, { ...nameserver('ns1.example'), expiryDate: '2027-01-01', hasMx: false }],
      ['B', undefined, { scanDepth: 'deep', nameservers: ['ns2.example'], expiryDate: '2028-01-01', hasMx: true }],
      ['A', first, { ...nameserver('ns1.example'), expiryDate: '2027-01-01', hasMx: true }],
      // One check can change the nameservers from their own source while its registrar has none.
      ['B', undefined, { ...nameserver('ns3.example'), hasMx: false }],
      ['A', first, { ...nameserver('ns3.example'), expiryDate: '2028-01-01', hasMx: false }],
    ], persist);
    const names = fields.reported.map(changes => changes.map(change => change.split(':')[0]));
    assert.deepEqual(names.map(changes => changes.sort()), [[], ['hasMx'], [], ['hasMx', 'nameservers'], ['expiryDate']]);
    assert.deepEqual([registrationFieldSource(fields.baseline, 'registrarName'), registrationFieldSource(fields.baseline, 'nameservers'), fields.baseline.nameservers, fields.baseline.hasMx],
      [first, second, ['ns3.example'], false]);

    // Another member is recorded as usual beside a protected one.
    const other = saveRows((await play([['A', first], ['B', second]], persist)).current, [row(['A'], 5), { ...MEMBER_B, registrarName: 'First', observedAt: at(5) }]);
    const next = saveRows(await persist(other.watchlists), [row(['B', second], 6), { ...MEMBER_B, registrarName: 'Second', observedAt: at(6) }]);
    assert.deepEqual(next.changes.map(change => [change.domain, change.before, change.after]), [['b.example', 'First', 'Second']]);
  }
});

test('importing a newer unsourced copy keeps the last value whose source is known, and only a reviewed restore drops it', async () => {
  const { registrationSource: _source, ...unsourced } = MEMBER_A;
  const local = saveRows(saveRows({}, [{ ...MEMBER_A, registrarName: 'A', observedAt: NOW }]).watchlists,
    [{ ...MEMBER_A, registrarName: 'B', registrationSource: 'whois', observedAt: T1 }]).watchlists;
  const importFile = async (store: Store) => mergeWatchlistStores(local, JSON.parse(JSON.stringify(buildWatchlistExport(store, T3)))).watchlists;
  const importBackup = async (store: Store) => {
    const archive = JSON.parse(JSON.stringify(await buildWorkspaceArchive({ watchlists: store }, { generatedAt: T3 })));
    const sections = (await previewWorkspaceArchive(archive, { watchlists: local })).sections.filter(section => section.id === 'watchlists');
    return requiredValue(mergeReadyWorkspaceArchiveData({ watchlists: local }, sections, T3)[0]).document as Store;
  };
  const next = (current: Store, registrarName: string, registrationSource: 'rdap' | 'whois') =>
    saveRows(current, [{ ...MEMBER_A, registrarName, registrationSource, observedAt: T3 }]).changes.map(change => [change.before, change.after]);
  const incoming = saveRows({}, [{ ...unsourced, registrarName: 'A', hasMx: true, observedAt: T2 }, { ...MEMBER_B, observedAt: T2 }]).watchlists;
  for (const merge of [importFile, importBackup]) {
    const merged = await merge(incoming);
    // The newer check is accepted as it is, including the other member and the fields without a registration source.
    assert.deepEqual(merged.Review!.results, incoming.Review!.results);
    assert.deepEqual(merged.Review!.baseline.map(row => [row.domain, row.registrarName, row.registrationSource, row.hasMx]),
      [['a.example', 'A', 'rdap', true], ['b.example', 'First', 'rdap', null]]);
    assert.deepEqual([next(merged, 'B', 'whois'), next(merged, 'A', 'rdap'), next(merged, 'C', 'rdap')], [[], [], [['A', 'C']]]);
    assert.deepEqual(next(merged, 'C', 'whois'), [['B', 'C']]);
    // Importing the same copy again changes nothing, and a newer copy that names a source replaces the value.
    assert.deepEqual((await merge(saveRows({}, [{ ...MEMBER_A, registrarName: 'C', registrationSource: 'whois', observedAt: T2 }]).watchlists)).Review!.baseline
      .map(row => [row.registrarName, row.registrationSource]), [['C', 'whois']]);
  }
  const restored = applyReviewedHostedWatchlistRestore(local, planHostedWatchlistRestore(local, 'Review', incoming.Review!));
  assert.deepEqual(restored.Review!.baseline, incoming.Review!.baseline);
});

test('Watchlist 7 bounds other publishers to comparable registration values on baselines only', () => {
  const row = { ...MEMBER_A, createdDate: '2020-01-01', expiryDate: '2030-01-01', privacyProtected: false, nameservers: ['ns1.example'] };
  const other = { ...row, registrarName: 'Second', registrationSource: 'whois' as const, createdDate: '2021-01-01',
    expiryDate: '2031-01-01', privacyProtected: true, nameservers: ['ns2.example'] };
  const first = saveRows({}, [{ ...row, observedAt: NOW }]).watchlists;
  const switched = saveRows(first, [{ ...other, observedAt: T1 }]).watchlists;
  const gap = saveRows(switched, [{ ...other, observedAt: T2,
    sourceCoverage: [{ source: 'whois', state: 'partial' }, { source: 'availability', state: 'complete' }] }], 'replace').watchlists;
  const file = { schema: WATCHLIST_SCHEMA, version: WATCHLIST_EXCHANGE_VERSION, watchlists: JSON.parse(JSON.stringify(gap)) };
  const alternates = file.watchlists.Review.baseline[0].registrationAlternates;
  const fields = ['createdDate', 'expiryDate', 'nameservers', 'privacyProtected', 'registrarName'];
  assert.deepEqual(Object.keys(alternates).sort(), fields);
  assert.ok(Object.values(alternates).every(item => (item as { source: string }).source === 'whois'));
  const next = saveRows(transfer(gap), [{ ...row, registrationSource: 'whois', observedAt: T3 }]);
  assert.deepEqual(next.changes.map(change => change.field).sort(), fields);
  alternates.pageTitle = { source: 'whois', value: 'Excluded' };
  alternates.registrarName = { source: 'rdap', value: 'Same publisher' };
  alternates.createdDate.source = 'unknown';
  alternates.nameservers.value = ['invalid/path'];
  alternates.expiryDate.private = 'Excluded';
  file.watchlists.Review.results[0].registrationAlternates = alternates;
  const clean = normalizeWatchlistStore(file).watchlists.Review!;
  assert.equal(clean.results[0]!.registrationAlternates, undefined);
  assert.deepEqual(clean.baseline[0]!.registrationAlternates, {
    expiryDate: { source: 'whois', value: '2031-01-01' }, privacyProtected: { source: 'whois', value: true },
  });
});

test('adding a member that was checked earlier does not move the list back in time', () => {
  const { watchlists } = saveRows(saveRows({}, [{ ...MEMBER_B, observedAt: T2 }]).watchlists, [{ ...MEMBER_A, observedAt: T1 }]);
  assert.equal(watchlists.Review!.updatedAt, T2);
  assert.deepEqual(memberTimes(watchlists).sort(), [['a.example', T1], ['b.example', T2]]);
});

test('retained check times and registration sources are bounded to known values', () => {
  const row = { ...MEMBER_A, nameservers: ['ns.example'], registrationSource: 'rdap',
    registrationFieldSources: { nameservers: 'whois', createdDate: 'whois', registrarName: 'x'.repeat(5000), private: 'dns' }, observedAt: 'x'.repeat(5000) };
  const [stored] = normalizeWatchlistStore({ Review: entry({ results: [row, { ...MEMBER_B, registrationSource: 'x'.repeat(5000) }] }) }).watchlists.Review!.results;
  assert.deepEqual(stored!.registrationFieldSources, { registrarName: 'not_recorded' });
  assert.equal(stored!.registrationSource, 'whois');
  assert.equal(Object.hasOwn(stored!, 'observedAt'), false);
  assert.doesNotMatch(JSON.stringify(normalizeWatchlistStore({ Review: entry({ results: [row] }) })), /private|x{20}/u);
});

test('watchlist imports and reviewed mutations never choose between case variants', async () => {
  const local = normalizeWatchlistStore({ Review: entry() }).watchlists;
  const incoming = buildWatchlistExport({ review: entry() }, NOW);
  assert.throws(() => mergeWatchlistStores(local, incoming), /including letter case/i);
  const plan = planWatchlistUpdate(local, ' review ', [MEMBER_A], 'fast', 'merge');
  assert.equal(plan.name, 'Review');
  for (const names of [['Review', 'review'], ['review', 'Review']]) {
    const lists = normalizeWatchlistStore(Object.fromEntries(names.map(name => [name, entry()]))).watchlists;
    assert.equal(Object.keys(lists).length, 2);
    assert.throws(() => mergeWatchlistStores({}, buildWatchlistExport(lists, NOW)), /including letter case/i);
    assert.throws(() => planWatchlistUpdate(lists, 'Review', [MEMBER_A], 'fast', 'replace'), /more than one watchlist/i);
    assert.throws(() => applyReviewedWatchlistUpdate(lists, plan), /more than one watchlist/i);
    assert.throws(() => planHostedWatchlistRestore(lists, 'Review', local.Review!), /more than one watchlist/i);
  }
  const archive = await buildWorkspaceArchive({ watchlists: incoming.watchlists }, { generatedAt: NOW });
  const preview = await previewWorkspaceArchive(archive, { watchlists: local });
  assert.equal(preview.sections.find(section => section.id === 'watchlists')?.status, 'blocked');
});

test('Monitor membership review distinguishes scoped evidence from complete replacement', () => {
  const a = { domain: 'first.example', availability: 'registered', scanDepth: 'fast' as const };
  const b = { domain: 'second.example', availability: 'registered', scanDepth: 'fast' as const };
  const c = { domain: 'third.example', availability: 'registered', scanDepth: 'fast' as const };
  const original = normalizeWatchlistStore({ Review: entry({ results: [a, b] }) }).watchlists;
  const merge = planWatchlistUpdate(original, ' review ', [c], 'fast', 'merge');
  assert.equal(merge.name, 'Review');
  assert.deepEqual(merge.retained, ['first.example', 'second.example']);
  assert.deepEqual(merge.added, ['third.example']);
  assert.deepEqual(merge.removed, []);
  const applied = applyReviewedWatchlistUpdate(original, merge, '2026-07-15T08:00:00.000Z');
  const stored = normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(applied.watchlists))).watchlists.Review!;
  assert.deepEqual(stored.results.map(record => record.domain), ['first.example', 'second.example', 'third.example']);
  assert.equal(stored.history.at(-1)!.resultCount, 1);
  assert.equal(stored.history.length, original.Review!.history.length + 1);
  assert.deepEqual(stored.baseline.map(record => record.domain), ['first.example', 'second.example', 'third.example']);
  const replace = planWatchlistUpdate(original, 'Review', [c], 'fast', 'replace');
  assert.deepEqual(replace.retained, []);
  assert.deepEqual(replace.removed, ['first.example', 'second.example']);
  const replaced = applyReviewedWatchlistUpdate(original, replace, '2026-07-15T08:00:00.000Z').watchlists.Review!;
  assert.deepEqual(replaced.results.map(record => record.domain), ['third.example']);
  const reloaded = normalizeWatchlistStore(JSON.parse(serializeWatchlistStore({ Review: replaced }))).watchlists.Review!;
  assert.deepEqual(watchlistActiveDomains(reloaded), ['third.example']);
  assert.deepEqual(reloaded.domainMetadata.map(record => record.domain), ['third.example']);
  assert.equal(replaced.history.length, original.Review!.history.length + 1);
  const refresh = planWatchlistUpdate(original, 'Review', [{ ...a, availability: 'available' }], 'fast', 'merge');
  const refreshed = applyReviewedWatchlistUpdate(original, refresh, '2026-07-15T08:00:00.000Z');
  assert.equal(refreshed.watchlists.Review!.results[1]!.domain, 'second.example');
  assert.equal(refreshed.watchlists.Review!.history.at(-1)!.resultCount, 1);
  assert.ok(refreshed.changes.some(change => change.domain === 'first.example' && change.field === 'availability'));
});

test('Monitor preview, reload and capacity include candidate-only membership and retain exact contexts', () => {
  const observed = { domain: 'observed.example', availability: 'registered', scanDepth: 'fast' as const };
  const context = { brandProfileId: 'brand-1', priority: 'p2', reason: 'Retain this Brand context', changedAt: NOW, reviewDueAt: null };
  const original = normalizeWatchlistStore({ Review: entry({ results: [observed],
    domainMetadata: [{ domain: 'candidate.example', contexts: [context], candidate: null }] }) }).watchlists;
  const input = [{ ...observed, domain: 'candidate.example' }];
  const merge = planWatchlistUpdate(original, 'Review', input, 'fast', 'merge');
  assert.deepEqual(merge.retained, ['candidate.example', 'observed.example']);
  assert.deepEqual(merge.added, []);
  const replacement = planWatchlistUpdate(original, 'Review', input, 'fast', 'replace');
  assert.deepEqual(replacement.removed, ['observed.example']);
  const saved = applyReviewedWatchlistUpdate(original, replacement, NOW).watchlists;
  const restored = mergeWatchlistStores({}, buildWatchlistExport(saved)).watchlists.Review!;
  assert.deepEqual(watchlistActiveDomains(restored), ['candidate.example']);
  assert.deepEqual(restored.domainMetadata[0]!.contexts, [context]);
  const drift = structuredClone(original);
  drift.Review!.domainMetadata.push({ domain: 'peer.example', contexts: [], candidate: null });
  assert.throws(() => applyReviewedWatchlistUpdate(drift, replacement, NOW), /changed after review/);
  const full = normalizeWatchlistStore({ Review: entry({ results: [], domainMetadata: Array.from({ length: MAX_WATCHLIST_DOMAINS }, (_, i) => ({ domain: `candidate-${i}.example`, contexts: [], candidate: null })) }) }).watchlists;
  assert.throws(() => planWatchlistUpdate(full, 'Review', [observed], 'fast', 'merge'), /domain limit/);
  assert.throws(() => normalizeWatchlistStore({ Review: { ...full.Review!, results: [observed] } }), /active domains/);
  assert.throws(() => mergeHostedWatchlist(full, 'Review', entry({ results: [observed] }) as never), /active domains/);
  const replaceFull = planWatchlistUpdate(full, 'Review', [observed], 'fast', 'replace');
  assert.equal(replaceFull.removed.length, MAX_WATCHLIST_DOMAINS);
  assert.deepEqual(watchlistActiveDomains(applyReviewedWatchlistUpdate(full, replaceFull, NOW).watchlists.Review!), ['observed.example']);
});

test('Monitor consent rejects destination evidence or membership drift but preserves unrelated watchlists', () => {
  const original = normalizeWatchlistStore({ Review: entry(), Unrelated: entry() }).watchlists;
  const input = [{ domain: 'new.example', availability: 'registered', scanDepth: 'fast' as const }];
  const reviewed = planWatchlistUpdate(original, 'Review', input, 'fast', 'replace');
  input[0]!.domain = 'later.example';
  assert.equal(reviewed.input[0]?.domain, 'new.example');
  assert.equal(Object.isFrozen(reviewed.previous?.results[0]), true);
  for (const drift of ['membership', 'evidence', 'deleted'] as const) {
    const changed = structuredClone(original);
    if (drift === 'membership') changed.Review!.results.push({ ...changed.Review!.results[0]!, domain: 'peer.example' });
    if (drift === 'evidence') changed.Review!.results[0]!.registrarName = 'Later registrar';
    if (drift === 'deleted') delete changed.Review;
    assert.throws(() => applyReviewedWatchlistUpdate(changed, reviewed, NOW), /changed after review/u);
  }
  const unrelated = structuredClone(original);
  unrelated.Unrelated!.results[0]!.registrarName = 'Unrelated change';
  const result = applyReviewedWatchlistUpdate(unrelated, reviewed, NOW);
  assert.deepEqual(result.watchlists.Unrelated, normalizeWatchlistStore(unrelated).watchlists.Unrelated);
});

function entry(overrides = {}) {
  return {
    updatedAt: NOW,
    results: [{ domain: 'example.invalid', availability: 'registered', scanDepth: 'fast', mutationTypes: ['omission'] }],
    baseline: [],
    history: [],
    ...overrides,
  };
}

test('normalizes watchlist names and blocks prototype and control keys', () => {
  assert.equal(normalizeWatchlistName('  Priority domains  '), 'Priority domains');
  assert.equal(normalizeWatchlistName('__proto__'), '');
  assert.equal(normalizeWatchlistName('bad\nname'), '');
  assert.equal(normalizeWatchlistName('N'.repeat(MAX_WATCHLIST_NAME_LENGTH + 1)), '');
});

test('internal watchlist maps normalize without confusing a list named watchlists for an envelope', () => {
  const source = { watchlists: entry() };
  const store = normalizeWatchlistStore(source);
  assert.equal(store.version, WATCHLIST_SCHEMA_VERSION);
  assert.ok(store.watchlists.watchlists);
});

test('versioned stores retain only bounded known evidence fields', () => {
  const source = { schema: WATCHLIST_SCHEMA, version: 2, watchlists: { Priority: entry({ results: [{ domain: 'example.invalid', availability: 'registered', private: 'drop me' }] }) } };
  const before = structuredClone(source);
  const text = serializeWatchlistStore(source.watchlists), parsed = JSON.parse(text);
  assert.deepEqual(source, before);
  assert.equal(parsed.version, WATCHLIST_SCHEMA_VERSION);
  assert.equal(parsed.schema, WATCHLIST_SCHEMA);
  assert.ok(!text.includes('private') && !text.includes('drop me'));
  assert.equal(normalizeWatchlistStore(parsed).watchlists.Priority!.results[0]!.domain, 'example.invalid');
});

test('current envelopes and internal maps require explicit timestamp zones', () => {
  const zoneLess = entry({
    updatedAt: '2026-01-15T12:00:00.000',
    history: [{
      checkedAt: '2026-01-15T12:00:00.000',
      mode: 'fast',
      resultCount: 1,
      conclusiveCount: 1,
      changeCount: 0,
      omittedChanges: 0,
      changes: [],
    }],
  });
  const current = normalizeWatchlistStore({
    schema: WATCHLIST_SCHEMA,
    version: WATCHLIST_SCHEMA_VERSION,
    watchlists: { Priority: zoneLess },
  }).watchlists.Priority;
  assert.equal(current?.updatedAt, null);
  assert.equal(current?.history[0]?.checkedAt, null);
  const internal = normalizeWatchlistStore({ Priority: zoneLess }).watchlists.Priority;
  assert.equal(internal?.updatedAt, null);
  assert.equal(internal?.history[0]?.checkedAt, null);
});

test('store recovery caps input collection work and retained watchlists', () => {
  const source = Object.fromEntries(Array.from({ length: MAX_WATCHLIST_INPUTS + 10 }, (_, index) => [`List ${index}`, entry()]));
  const store = normalizeWatchlistStore(source);
  assert.equal(Object.keys(store.watchlists).length, 100);
});

test('imports add, replace, and skip malformed or over-limit records deterministically', () => {
  const local = { Local: entry() };
  const result = mergeWatchlistStores(local, {
    schema: 'whoisleuth.watchlists', version: 2, watchlists: {
      Local: entry({ results: [{ domain: 'updated.invalid' }], updatedAt: '2026-09-01T00:00:00.000Z' }),
      Added: entry({ results: [{ domain: 'added.invalid' }] }),
      Invalid: { results: 'not an array' },
    },
  });
  assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 1, updated: 1, skipped: 1 });
  const updated = requiredValue(result.watchlists.Local);
  const added = requiredValue(result.watchlists.Added);
  assert.equal(requiredValue(updated.results[0]).domain, 'updated.invalid');
  assert.equal(requiredValue(added.results[0]).domain, 'added.invalid');
});

test('imports preserve newer or equally dated local watchlist observations and history', () => {
  const local = { Local: entry() };
  const expected = normalizeWatchlistStore(local).watchlists;
  const before = structuredClone(local);
  for (const updatedAt of ['2025-01-01T00:00:00Z', NOW, 'invalid', undefined]) {
    const result = mergeWatchlistStores(local, {
      schema: WATCHLIST_SCHEMA, version: WATCHLIST_EXCHANGE_VERSION,
      watchlists: { Local: entry({ updatedAt, results: [{ domain: 'older.example' }] }) },
    });
    assert.deepEqual(result.watchlists, expected);
    assert.deepEqual({ added: result.added, updated: result.updated, skipped: result.skipped }, { added: 0, updated: 0, skipped: 1 });
    assert.deepEqual(local, before);
  }
});

test('imports reject unrelated, malformed, and future schemas', () => {
  assert.throws(() => mergeWatchlistStores({}, []), /not a WHOISleuth watchlist export/i);
  assert.throws(() => mergeWatchlistStores({}, { Priority: entry() }), /not a WHOISleuth watchlist export/i);
  assert.throws(() => mergeWatchlistStores({}, { schema: 'whoisleuth.cases', watchlists: {} }), /not a WHOISleuth watchlist export/);
  assert.throws(() => mergeWatchlistStores({}, { schema: WATCHLIST_SCHEMA, version: 1, watchlists: {} }), /supported WHOISleuth watchlist export/);
  assert.throws(() => mergeWatchlistStores({}, { schema: 'whoisleuth.watchlists', version: WATCHLIST_EXCHANGE_VERSION + 1, watchlists: {} }), /newer schema/);
  assert.equal(watchlistStoreVersion({ schema: WATCHLIST_SCHEMA, version: 2.5, watchlists: {} }), 2.5);
});

test('unknown local or incoming update times cannot authorise replacing a watchlist', () => {
  for (const [localTime, incomingTime] of [[null, NOW], [NOW, null], [null, null]]) {
    const local = { Local: entry({ updatedAt: localTime }) };
    const result = mergeWatchlistStores(local, { schema: WATCHLIST_SCHEMA, version: WATCHLIST_EXCHANGE_VERSION,
      watchlists: { Local: entry({ updatedAt: incomingTime, results: [{ domain: 'different.example' }] }) } });
    assert.equal(result.updated, 0);
    assert.equal(result.skipped, 1);
    assert.deepEqual(result.watchlists, normalizeWatchlistStore(local).watchlists);
  }
});

test('unknown history times survive current serialisation and export while genuine epoch times remain exact', () => {
  for (const version of [2, 3, 4]) {
    const input = { schema: WATCHLIST_SCHEMA, version, watchlists: {
      Unknown: entry({ updatedAt: 'invalid' }), Epoch: entry({ updatedAt: '1970-01-01T00:00:00.000Z' }),
    } };
    const normalized = normalizeWatchlistStore(input);
    assert.equal(normalized.watchlists.Unknown?.updatedAt, null);
    assert.equal(normalized.watchlists.Unknown?.history[0]?.checkedAt, null);
    assert.equal(normalized.watchlists.Epoch?.history[0]?.checkedAt, '1970-01-01T00:00:00.000Z');
    assert.deepEqual(normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(normalized))), normalized);
    const exported = buildWatchlistExport(normalized, NOW);
    assert.equal(exported.version, WATCHLIST_EXCHANGE_VERSION);
    assert.deepEqual(mergeWatchlistStores({}, exported).watchlists, normalized.watchlists);
  }
});

test('a normal store remains below its dedicated UTF-8 byte budget', () => {
  assertWatchlistStoreBudget({ Priority: entry() });
  assert.ok(new TextEncoder().encode(serializeWatchlistStore({ Priority: entry() })).byteLength <= MAX_WATCHLIST_STORE_BYTES);
});

test('oversized normalized evidence fails before browser storage is touched', () => {
  const text = (length: number, ...parts: unknown[]) => Array.from({ length: 4 }, (_, part) => createHash('sha512').update(JSON.stringify([...parts, part])).digest('base64url')).join('').slice(0, length);
  const results = Array.from({ length: 2000 }, (_, index) => ({
    domain: `item-${index}.invalid`,
    availability: 'registered',
    scanDepth: 'deep',
    registrarName: text(300, index, 'registrar'),
    pageTitle: text(200, index, 'title'),
    phishingLanguageMatch: text(200, index, 'phrase'),
    nameservers: Array.from({ length: 12 }, (_, ns) => `${text(40, index, ns).replace(/[^a-z0-9]/giu, 'x').toLowerCase()}.invalid`),
  }));
  assert.throws(() => assertWatchlistStoreBudget({ Large: entry({ results }) }), /Watchlist storage is full/);
});

test('portable exports carry schema identity and normalized watchlists', () => {
  const lists = normalizeWatchlistStore({ Priority: entry() }).watchlists, result = buildWatchlistExport(lists, NOW);
  assert.equal(result.schema, 'whoisleuth.watchlists');
  assert.equal(result.version, WATCHLIST_EXCHANGE_VERSION);
  assert.equal(result.exportedAt, NOW);
  assert.deepEqual(normalizeWatchlistStore(result).watchlists, lists);
  assert.throws(
    () => buildWatchlistExport({ Priority: entry() }, '2026-07-14T08:00:00'),
    /explicit timezone/u,
  );
});

test('hosted restore merges against the transaction-current collection', () => {
  const staleSnapshot = { Alpha: entry() };
  const transactionCurrent = normalizeWatchlistStore({
    ...staleSnapshot,
    Beta: entry({ results: [{ domain: 'beta.invalid' }] }),
  }).watchlists;
  const hostedEntry = requiredValue(normalizeWatchlistStore({
    hosted: entry({ results: [{ domain: 'hosted.invalid' }] }),
  }).watchlists.hosted);
  const restored = mergeHostedWatchlist(
    transactionCurrent,
    'hosted',
    hostedEntry,
  );

  assert.deepEqual(Object.keys(restored).sort(), ['Alpha', 'Beta', 'hosted']);
  assert.equal(requiredValue(requiredValue(restored.Beta).results[0]).domain, 'beta.invalid');
  assert.equal(requiredValue(requiredValue(restored.hosted).results[0]).domain, 'hosted.invalid');

  const replacement = requiredValue(normalizeWatchlistStore({ Hosted: entry() }).watchlists.Hosted);
  const replaced = mergeHostedWatchlist(restored, 'Hosted', replacement);
  assert.equal(Object.hasOwn(replaced, 'hosted'), true);
  assert.equal(Object.hasOwn(replaced, 'Hosted'), false);
  assert.equal(Object.hasOwn(replaced, 'Beta'), true);
});

test('hosted restore preserves capacity errors while allowing additions and replacements at the boundary', () => {
  const hostedEntry = requiredValue(normalizeWatchlistStore({ Hosted: entry() }).watchlists.Hosted);
  const collection = (count: number) => normalizeWatchlistStore(Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`List ${index + 1}`, entry()]),
  )).watchlists;

  const withRoom = mergeHostedWatchlist(collection(MAX_WATCHLISTS - 1), 'Hosted', hostedEntry);
  assert.equal(Object.keys(withRoom).length, MAX_WATCHLISTS);
  assert.ok(withRoom.Hosted);

  assert.throws(
    () => mergeHostedWatchlist(collection(MAX_WATCHLISTS), 'Hosted', hostedEntry),
    /Watchlist storage is full/iu,
  );

  const existingEntry = requiredValue(normalizeWatchlistStore({
    hosted: entry({ results: [{ domain: 'old.invalid' }] }),
  }).watchlists.hosted);
  const fullWithExisting = {
    ...collection(MAX_WATCHLISTS - 1),
    hosted: existingEntry,
  };
  const replaced = mergeHostedWatchlist(fullWithExisting, 'Hosted', hostedEntry);
  assert.equal(Object.keys(replaced).length, MAX_WATCHLISTS);
  assert.equal(Object.hasOwn(replaced, 'Hosted'), false);
  assert.ok(replaced.hosted);
});

test('hosted restore reviews the actual membership union and revalidates its destination only', () => {
  const original = normalizeWatchlistStore({ Review: entry({ results: [{domain:'a.example'}, {domain:'b.example'}],
    domainMetadata: [{ domain:'a.example',contexts:[{brandProfileId:'brand-one',priority:'p2',reason:'Keep context',changedAt:NOW,reviewDueAt:null}],candidate:null },
      {domain:'candidate.example',contexts:[],candidate:null}] }), Other:entry() }).watchlists;
  const before=structuredClone(original);
  const snapshot=entry({results:[{domain:'c.example'},{domain:'a.example'}]});
  const plan=planHostedWatchlistRestore(original,'review',snapshot);
  assert.equal(plan.name,'Review'); assert.equal(plan.capacity,2000);
  assert.deepEqual(plan.retained,['a.example','b.example','candidate.example']);
  assert.deepEqual(plan.added,['c.example']); assert.deepEqual(plan.removed,[]);
  assert.ok(Object.isFrozen(plan.snapshot));
  const saved=applyReviewedHostedWatchlistRestore(original,plan);
  const reloaded=normalizeWatchlistStore(JSON.parse(serializeWatchlistStore(saved))).watchlists;
  assert.deepEqual(watchlistActiveDomains(reloaded.Review!).sort(),[...plan.retained,...plan.added].sort());
  assert.deepEqual(reloaded.Review!.domainMetadata.find(row=>row.domain==='a.example'),before.Review!.domainMetadata.find(row=>row.domain==='a.example'));
  assert.deepEqual(reloaded.Other,before.Other); assert.deepEqual(original,before);
  const changed=structuredClone(original); changed.Review!.domainMetadata.push({domain:'peer.example',contexts:[],candidate:null});
  assert.throws(()=>applyReviewedHostedWatchlistRestore(changed,plan),/changed after review/);
  changed.Review=original.Review!; changed.Other=normalizeWatchlistStore({Other:entry({results:[{domain:'peer-other.example'}]})}).watchlists.Other!;
  assert.deepEqual(applyReviewedHostedWatchlistRestore(changed,plan).Other,changed.Other);
});

test('Bulk watchlist admission rejects a new 101st list without changing retained lists', () => {
  const full = normalizeWatchlistStore(Object.fromEntries(
    Array.from({ length: MAX_WATCHLISTS }, (_, index) => [`List ${index + 1}`, entry()]),
  )).watchlists;
  const before = structuredClone(full);
  assert.throws(
    () => resolveWatchlistMutationTarget(full, 'One more list'),
    /Watchlist storage is full/iu,
  );
  assert.deepEqual(full, before);

  const replacement = resolveWatchlistMutationTarget(full, 'list 1');
  assert.equal(replacement.name, 'List 1');
  assert.equal(replacement.previous, full['List 1']);
});
