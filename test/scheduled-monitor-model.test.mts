import { requiredValue } from './value-assertions.mts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALLOWED_SCHEDULE_INTERVAL_HOURS,
  createScheduledWatchlist,
  emptyScheduledMonitorState,
  MAX_SCHEDULED_CHANGES_PER_EVENT,
  MAX_SCHEDULED_DOMAINS,
  MAX_SCHEDULED_HISTORY_EVENTS,
  MAX_SCHEDULED_MONITOR_STATIC_BYTES,
  MAX_SCHEDULED_MONITOR_STORE_BYTES,
  MAX_SCHEDULED_WATCHLIST_INPUTS,
  MAX_SCHEDULED_WATCHLISTS,
  normalizeScheduledMonitorState,
  normalizeScheduledMonitorStateWithRecovery,
  normalizeScheduledWatchlistName,
  nextScheduledMonitorRevision,
  pruneScheduledMonitorHistoryToStaticBudget,
  SCHEDULED_MONITOR_SCHEMA,
  SCHEDULED_MONITOR_SCHEMA_VERSION,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import type { ScheduledWatchlist } from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import { selectScheduledMonitorTick } from '../packages/monitoring/scheduled-monitor-dispatcher.mts';
import { scheduledMonitorPublicState } from '../packages/monitoring/scheduled-monitor-protocol.mts';
import { appendWatchlistScan } from '../packages/workspace/watchlist-history.mts';
import { applyReviewedHostedWatchlistRestore, planHostedWatchlistRestore } from '../packages/workspace/watchlist-store.mts';

const NOW = '2026-07-16T08:00:00.000Z';
const WATCHLIST_ID = 'watchlist-00000001';
const RUN_ID = 'active-run-000001';
const LEASE_ID = 'lease-token-00001';

function required<T>(value: T | null | undefined): T {
  assert.ok(value);
  return value;
}

function entry(overrides: Record<string, unknown> = {}) {
  return {
    updatedAt: NOW,
    results: [{
      domain: 'alpha.example',
      scanDepth: 'fast',
      availability: 'registered',
      mutationTypes: ['omission'],
    }],
    baseline: [],
    history: [],
    ...overrides,
  };
}

function watchlist(overrides: Record<string, unknown> = {}): ScheduledWatchlist {
  return createScheduledWatchlist({
    name: 'Priority domains',
    entry: entry(),
    intervalHours: 24,
    now: NOW,
    id: WATCHLIST_ID,
    ...overrides,
  });
}

function state(watchlists: readonly unknown[] = [watchlist()], activeRun: unknown = null) {
  return {
    schema: SCHEDULED_MONITOR_SCHEMA,
    version: SCHEDULED_MONITOR_SCHEMA_VERSION,
    watchlists,
    activeRun,
  };
}

test('creates a strict scheduled watchlist from compact authority-aware evidence', () => {
  const source = entry({
    results: [{
      domain: 'HTTPS://ALPHA.EXAMPLE/private',
      scanDepth: 'deep',
      availability: 'registered',
      registrarName: 'Example Registrar',
      mutationTypes: ['OMISSION', 'omission'],
      rawWhois: 'must not be retained',
      unknown: { secret: true },
    }],
    baseline: [{
      domain: 'alpha.example',
      availability: 'registered',
      scanDepth: 'deep',
      rawRdap: { secret: true },
    }],
    privateStoreField: 'drop me',
  });
  const before = structuredClone(source);
  const result = watchlist({ name: '  Priority   domains  ', entry: source });

  assert.deepEqual(source, before);
  assert.equal(result.name, 'Priority domains');
  assert.equal(requiredValue(result.sources[0]).domain, 'alpha.example');
  assert.deepEqual(requiredValue(result.sources[0]).mutationTypes, ['omission']);
  assert.equal(requiredValue(result.entry.results[0]).rawWhois, undefined);
  assert.equal(requiredValue(result.entry.results[0]).unknown, undefined);
  assert.equal(requiredValue(result.entry.baseline[0]).rawRdap, undefined);
  assert.equal(Object.hasOwn(result.entry, 'privateStoreField'), false);
  assert.deepEqual(Object.keys(result).sort(), [
    'createdAt', 'enabled', 'entry', 'id', 'intervalHours', 'lastError', 'lastRunAt',
    'name', 'nextRunAt', 'prunedHistoryEvents', 'revision', 'sources', 'status', 'updatedAt',
  ]);
});

test('validates creation names, identifiers, intervals, timestamps, and domain limits', () => {
  assert.equal(normalizeScheduledWatchlistName('__proto__'), '');
  assert.equal(normalizeScheduledWatchlistName('bad\nname'), '');
  assert.throws(() => watchlist({ name: '__proto__' }), /names must be/i);
  assert.throws(() => watchlist({ id: 'short' }), /identifier is invalid/i);
  assert.throws(() => watchlist({ intervalHours: 48 }), /unsupported scheduled scan interval/i);
  assert.throws(() => watchlist({ now: 'not-a-date' }), /timestamp is invalid/i);
  assert.throws(() => watchlist({ now: '2026-07-16T08:00:00' }), /timestamp is invalid/i);
  assert.throws(() => watchlist({ entry: { results: [] } }), /no valid domains/i);
  assert.throws(() => watchlist({
    entry: entry({
      results: Array.from({ length: MAX_SCHEDULED_DOMAINS + 1 }, (_, index) => ({
        domain: `item-${index}.example`,
      })),
    }),
  }), /limited to 100 domains/i);
  assert.deepEqual(ALLOWED_SCHEDULE_INTERVAL_HOURS, [6, 12, 24, 168]);
});

test('uses an explicit identity and rejects missing, unrelated, and future schemas', () => {
  assert.deepEqual(emptyScheduledMonitorState(), {
    schema: 'whoisleuth.scheduled-monitor',
    version: SCHEDULED_MONITOR_SCHEMA_VERSION,
    watchlists: [],
    activeRun: null,
  });
  assert.throws(() => normalizeScheduledMonitorState(null), /unsupported schema version/i);
  assert.throws(() => normalizeScheduledMonitorState({ version: 1 }), /unsupported schema version/i);
  assert.throws(() => normalizeScheduledMonitorState({
    ...emptyScheduledMonitorState(),
    schema: 'whoisleuth.watchlists',
  }), /unsupported schema version/i);
  assert.throws(() => normalizeScheduledMonitorState({
    ...emptyScheduledMonitorState(),
    version: SCHEDULED_MONITOR_SCHEMA_VERSION + 1,
  }), /unsupported schema version/i);
});

test('ordinary state reads preserve recovery semantics and isolate the scheduled source list', () => {
  const candidate = state([{ ...watchlist(), ignored: 'discard' }]);
  const inspected = normalizeScheduledMonitorStateWithRecovery(candidate);
  const ordinary = normalizeScheduledMonitorState(candidate);
  assert.equal(inspected.recovery?.categories.normalisedWatchlists, 1);
  assert.deepEqual(ordinary, inspected.state);
  const first = required(ordinary.watchlists[0]);
  required(first.sources[0]).mutationTypes.length = 0;
  assert.deepEqual(required(first.entry.results[0]).mutationTypes, ['omission']);
});

test('bounds collection recovery and removes duplicate identifiers and names', () => {
  const candidates = Array.from({ length: MAX_SCHEDULED_WATCHLIST_INPUTS + 10 }, (_, index) => ({
    ...watchlist({ name: `List ${index}`, id: `watchlist-${String(index).padStart(8, '0')}` }),
  }));
  candidates[1] = { ...requiredValue(candidates[1]), id: requiredValue(candidates[0]).id };
  candidates[2] = { ...requiredValue(candidates[2]), name: requiredValue(candidates[0]).name.toUpperCase() };
  const { state: result, recovery } = normalizeScheduledMonitorStateWithRecovery(state(candidates));
  assert.equal(result.watchlists.length, MAX_SCHEDULED_WATCHLISTS);
  assert.equal(new Set(result.watchlists.map((item) => item.id)).size, MAX_SCHEDULED_WATCHLISTS);
  assert.equal(new Set(result.watchlists.map((item) => item.name.toLowerCase())).size, MAX_SCHEDULED_WATCHLISTS);
  assert.deepEqual(recovery, {
    version: 1,
    recoveredItems: 70,
    categories: {
      invalidWatchlists: 0,
      duplicateIdentifiers: 1,
      duplicateNames: 1,
      truncatedInputs: 68,
      normalisedWatchlists: 0,
      invalidActiveRuns: 0,
      releasedMalformedLeases: 0,
      resetInconsistentStatuses: 0,
    },
  });
});

test('reports corruption and active-run recovery without retaining malformed values', () => {
  const storedWatchlist = { ...watchlist(), status: 'running', unknown: 'private value' };
  const malformedRun = {
    id: RUN_ID,
    watchlistId: WATCHLIST_ID,
    watchlistRevision: 99,
    lease: { token: 'placeholder' },
  };
  const recovered = normalizeScheduledMonitorStateWithRecovery(state([
    storedWatchlist,
    { name: 'malformed', target: 'private-target.invalid' },
  ], malformedRun));
  assert.equal(recovered.state.activeRun, null);
  assert.equal(required(recovered.state.watchlists[0]).status, 'idle');
  assert.deepEqual(recovered.recovery, {
    version: 1,
    recoveredItems: 4,
    categories: {
      invalidWatchlists: 1,
      duplicateIdentifiers: 0,
      duplicateNames: 0,
      truncatedInputs: 0,
      normalisedWatchlists: 1,
      invalidActiveRuns: 1,
      releasedMalformedLeases: 0,
      resetInconsistentStatuses: 1,
    },
  });
  assert.doesNotMatch(JSON.stringify(recovered), /private value|private-target|placeholder/u);

  const validWatchlist = watchlist();
  const validRunWithMalformedLease = {
    id: RUN_ID,
    watchlistId: validWatchlist.id,
    watchlistRevision: validWatchlist.revision,
    cursor: 0,
    sources: structuredClone(validWatchlist.sources),
    results: [],
    errorCount: 0,
    startedAt: NOW,
    updatedAt: NOW,
    lease: { token: 'placeholder', cursor: 1, expiresAt: NOW },
  };
  const released = normalizeScheduledMonitorStateWithRecovery(
    state([validWatchlist], validRunWithMalformedLease),
  );
  assert.ok(released.state.activeRun);
  assert.equal(released.state.activeRun.lease, null);
  assert.equal(released.recovery?.categories.releasedMalformedLeases, 1);
  assert.equal(released.recovery?.recoveredItems, 1);
  assert.doesNotMatch(JSON.stringify(released.recovery), /placeholder/u);
});

test('counts multiple recovery corrections on one retained watchlist without implying distinct records', () => {
  const recovered = normalizeScheduledMonitorStateWithRecovery(state([{
    ...watchlist(),
    status: 'running',
    unknownRetainedValue: 'must not survive',
  }]));
  assert.equal(recovered.state.watchlists.length, 1);
  assert.equal(required(recovered.state.watchlists[0]).status, 'idle');
  assert.deepEqual(recovered.recovery, {
    version: 1,
    recoveredItems: 2,
    categories: {
      invalidWatchlists: 0,
      duplicateIdentifiers: 0,
      duplicateNames: 0,
      truncatedInputs: 0,
      normalisedWatchlists: 1,
      invalidActiveRuns: 0,
      releasedMalformedLeases: 0,
      resetInconsistentStatuses: 1,
    },
  });
  assert.doesNotMatch(JSON.stringify(recovered), /must not survive/u);
});

test('keeps only bounded recent history and discloses newly omitted relevant changes', () => {
  const changes = Array.from({ length: MAX_SCHEDULED_CHANGES_PER_EVENT + 5 }, (_, index) => ({
    domain: 'alpha.example',
    field: 'pageTitle',
    before: `Old ${index}`,
    after: `New ${index}`,
    kind: 'field_changed',
    tone: 'neutral',
    raw: 'drop me',
  }));
  const history = Array.from({ length: MAX_SCHEDULED_HISTORY_EVENTS + 3 }, (_, index) => ({
    checkedAt: `2026-07-${String(index + 1).padStart(2, '0')}T08:00:00.000Z`,
    mode: 'deep',
    resultCount: 1,
    conclusiveCount: 1,
    changeCount: changes.length,
    omittedChanges: 2,
    changes,
  }));
  const result = watchlist({ entry: entry({ history }) });
  const latest = required(result.entry.history.at(-1));
  assert.equal(result.entry.history.length, MAX_SCHEDULED_HISTORY_EVENTS);
  assert.equal(latest.changes.length, MAX_SCHEDULED_CHANGES_PER_EVENT);
  assert.equal(latest.omittedChanges, 7);
  assert.equal(latest.changeCount, 107);
  assert.equal(Object.hasOwn(required(latest.changes[0]), 'raw'), false);
  assert.equal(required(result.entry.history[0]).checkedAt, '2026-07-04T08:00:00.000Z');
});

test('compact history preserves a recorded web limit separately from zero and an unknown older count', () => {
  const check = { mode: 'deep', resultCount: 1, conclusiveCount: 1, changeCount: 0, omittedChanges: 0, changes: [] };
  const history = [
    { ...check, checkedAt: '2026-07-16T04:00:00.000Z' },
    { ...check, checkedAt: '2026-07-16T05:00:00.000Z', webComparisonLimitedCount: 0 },
    { ...check, checkedAt: '2026-07-16T06:00:00.000Z', webComparisonLimitedCount: 1 },
    { ...check, checkedAt: '2026-07-16T07:00:00.000Z', webComparisonLimitedCount: '0' },
    { ...check, checkedAt: NOW, resultCount: MAX_SCHEDULED_DOMAINS + 1, webComparisonLimitedCount: 0 },
  ];
  const saved = watchlist({ entry: entry({ history }) });
  const reopened = scheduledMonitorPublicState(JSON.parse(JSON.stringify(state([saved]))));
  assert.deepEqual(required(reopened.watchlists[0]).entry.history.map(event => event.webComparisonLimitedCount),
    [undefined, 0, 1, undefined, 0]);
});

test('scheduling a smaller list keeps the original coverage, without restoring former members', () => {
  for (const length of [MAX_SCHEDULED_DOMAINS, MAX_SCHEDULED_DOMAINS + 1, MAX_SCHEDULED_DOMAINS + 2]) {
    const rows = Array.from({ length }, (_, index) => ({
      domain: `member-${index}.example`, scanDepth: 'fast', availability: index ? 'registered' : 'error',
    }));
    const original = appendWatchlistScan(null, rows, { mode: 'fast', checkedAt: '2026-07-16T05:00:00.000Z' }).entry;
    const reduced = appendWatchlistScan(original, rows.slice(0, 1), { mode: 'fast', checkedAt: NOW }).entry;
    const saved = watchlist({ entry: reduced });
    const projected = required(scheduledMonitorPublicState(JSON.parse(JSON.stringify(state([saved])))).watchlists[0]).entry;
    const restored = required(applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', projected)).Review);
    for (const copy of [projected, restored, watchlist({ entry: restored }).entry]) {
      assert.equal(copy.results.length, 1);
      assert.deepEqual(copy.history.map(event => [event.conclusiveCount, event.resultCount]), [[length - 1, length], [0, 1]]);
    }
  }
});

test('filters baseline and history evidence to the scheduled membership', () => {
  const result = watchlist({ entry: entry({
    results: [{ domain: 'alpha.example', availability: 'registered' }],
    baseline: [
      { domain: 'alpha.example', availability: 'registered' },
      { domain: 'other.example', availability: 'available' },
    ],
    history: [{
      checkedAt: NOW,
      mode: 'fast',
      resultCount: 2,
      conclusiveCount: 2,
      changeCount: 2,
      omittedChanges: 0,
      changes: [
        { domain: 'alpha.example', field: 'availability', before: 'available', after: 'registered' },
        { domain: 'other.example', field: 'availability', before: 'registered', after: 'available' },
      ],
    }],
  }) });
  assert.deepEqual(result.entry.baseline.map((item) => item.domain), ['alpha.example']);
  assert.deepEqual(required(result.entry.history[0]).changes.map((item) => item.domain), ['alpha.example']);
});

test('normalizes disabled and malformed operational fields without inventing activity', () => {
  const source = {
    ...watchlist(),
    enabled: false,
    status: 'running',
    nextRunAt: NOW,
    lastError: ` failed\n${'x'.repeat(500)} `,
    unknown: 'drop me',
  };
  const result = required(normalizeScheduledMonitorState(state([source])).watchlists[0]);
  assert.equal(result.enabled, false);
  assert.equal(result.status, 'paused');
  assert.equal(result.nextRunAt, null);
  assert.ok(result.lastError);
  assert.equal(result.lastError.includes('\n'), false);
  assert.equal(result.lastError.length, 300);
  assert.equal(Object.hasOwn(result, 'unknown'), false);
});

test('retains a consistent active run and derives only bounded public progress', () => {
  const storedWatchlist = watchlist({ entry: entry({
    results: [
      { domain: 'alpha.example', availability: 'registered', mutationTypes: ['omission'] },
      { domain: 'beta.example', availability: 'available', mutationTypes: ['addition'] },
    ],
  }) });
  const activeRun = {
    id: RUN_ID,
    watchlistId: storedWatchlist.id,
    watchlistRevision: storedWatchlist.revision,
    cursor: 1,
    sources: structuredClone(storedWatchlist.sources),
    results: [{
      domain: 'alpha.example',
      availability: 'registered',
      rawWhois: 'drop me',
    }],
    errorCount: 0,
    startedAt: NOW,
    updatedAt: NOW,
    lease: { token: LEASE_ID, cursor: 1, expiresAt: '2026-07-16T08:05:00.000Z', secret: 'drop me' },
    rawQueue: ['drop me'],
  };
  const normalized = normalizeScheduledMonitorState(state([storedWatchlist], activeRun));
  assert.equal(required(normalized.watchlists[0]).status, 'running');
  const normalizedRun = required(normalized.activeRun);
  assert.equal(normalizedRun.results[0]?.rawWhois, undefined);
  assert.deepEqual(normalizedRun.lease, {
    token: LEASE_ID,
    cursor: 1,
    expiresAt: '2026-07-16T08:05:00.000Z',
  });
  const publicState = scheduledMonitorPublicState(normalized);
  const publicWatchlist = required(publicState.watchlists[0]);
  assert.deepEqual(publicWatchlist.progress, { completed: 1, total: 2 });
  assert.equal(Object.hasOwn(publicState, 'activeRun'), false);
  assert.equal(Object.hasOwn(publicWatchlist, 'sources'), false);
  assert.equal(Object.hasOwn(publicWatchlist, 'lease'), false);
});

test('drops active runs with stale revisions, changed sources, invalid cursors, or misordered results', () => {
  const storedWatchlist = watchlist();
  const base = {
    id: RUN_ID,
    watchlistId: storedWatchlist.id,
    watchlistRevision: storedWatchlist.revision,
    cursor: 1,
    sources: structuredClone(storedWatchlist.sources),
    results: [{ domain: 'alpha.example', availability: 'registered' }],
    errorCount: 0,
    startedAt: NOW,
    updatedAt: NOW,
    lease: null,
  };
  const variants = [
    { ...base, watchlistRevision: 2 },
    { ...base, sources: [{ domain: 'other.example' }] },
    { ...base, cursor: 2 },
    { ...base, results: [{ domain: 'other.example' }] },
  ];
  for (const activeRun of variants) {
    const normalized = normalizeScheduledMonitorState(state([
      { ...storedWatchlist, status: 'running' },
    ], activeRun));
    assert.equal(normalized.activeRun, null);
    assert.equal(required(normalized.watchlists[0]).status, 'idle');
  }
  const orphanedQueue = normalizeScheduledMonitorState(state([
    { ...storedWatchlist, status: 'queued' },
  ], null));
  assert.equal(required(orphanedQueue.watchlists[0]).status, 'idle');
});

test('drops runs for disabled watchlists and releases malformed leases without losing valid progress', () => {
  const storedWatchlist = watchlist();
  const activeRun = {
    id: RUN_ID,
    watchlistId: storedWatchlist.id,
    watchlistRevision: storedWatchlist.revision,
    cursor: 0,
    sources: structuredClone(storedWatchlist.sources),
    results: [],
    errorCount: 0,
    startedAt: NOW,
    updatedAt: NOW,
    lease: { token: LEASE_ID, cursor: 1, expiresAt: '2026-07-16T08:05:00.000Z' },
  };
  const normalized = normalizeScheduledMonitorState(state([storedWatchlist], activeRun));
  assert.ok(normalized.activeRun);
  assert.equal(normalized.activeRun.lease, null);
  assert.equal(required(normalized.watchlists[0]).status, 'queued');

  const { enabled: _enabled, ...missing } = storedWatchlist;
  const due = (current: typeof normalized) => selectScheduledMonitorTick(current, Date.parse(NOW), 60_000).due;
  assert.equal(due(normalizeScheduledMonitorState(state([storedWatchlist]))).length, 1);
  for (const candidate of [missing, { ...storedWatchlist, status: 'paused' },
    ...[null, 'false', 'true', 0, 1].map(enabled => ({ ...storedWatchlist, enabled }))]) {
    const recovered = normalizeScheduledMonitorStateWithRecovery(state([candidate], activeRun));
    assert.equal(recovered.recovery?.categories.normalisedWatchlists, 1);
    assert.equal(recovered.state.activeRun, null);
    const list = required(recovered.state.watchlists[0]);
    assert.deepEqual([list.enabled, list.status, list.nextRunAt], [false, 'paused', null]);
    assert.deepEqual(due(recovered.state), []);
    assert.equal(normalizeScheduledMonitorStateWithRecovery(recovered.state).recovery, null);
  }

  const disabled = { ...storedWatchlist, enabled: false, status: 'paused' };
  const paused = normalizeScheduledMonitorState(state([disabled], activeRun));
  assert.equal(paused.activeRun, null);
  assert.equal(required(paused.watchlists[0]).status, 'paused');
});

test('rejects oversized normalized stores before encryption', () => {
  const results = Array.from({ length: MAX_SCHEDULED_DOMAINS }, (_, index) => ({
    domain: `item-${index}.example`,
    scanDepth: 'deep',
    availability: 'registered',
    registrarName: 'r'.repeat(300),
    pageTitle: 't'.repeat(200),
    phishingLanguageMatch: 'p'.repeat(200),
    nameservers: Array.from({ length: 12 }, (_, server) => `ns-${server}-${index}.example`),
  }));
  const watchlists = Array.from({ length: MAX_SCHEDULED_WATCHLISTS }, (_, index) => watchlist({
    name: `Large ${index}`,
    id: `watchlist-${String(index).padStart(8, '0')}`,
    entry: entry({ results }),
  }));
  assert.throws(
    () => normalizeScheduledMonitorState(state(watchlists)),
    /scheduled monitoring storage is full/i,
  );
  assert.equal(MAX_SCHEDULED_MONITOR_STORE_BYTES, 1536 * 1024);
});

test('prunes the oldest hosted history with an explicit cumulative count to preserve run headroom', () => {
  const watchlists = Array.from({ length: 4 }, (_, listIndex) => {
    const domain = `history-${listIndex}.example`;
    const changes = Array.from({ length: MAX_SCHEDULED_CHANGES_PER_EVENT }, (_, changeIndex) => ({
      domain,
      field: 'pageTitle',
      before: `before-${changeIndex}-${'b'.repeat(180)}`,
      after: `after-${changeIndex}-${'a'.repeat(182)}`,
      kind: 'field_changed',
      tone: 'neutral',
    }));
    const history = Array.from({ length: MAX_SCHEDULED_HISTORY_EVENTS }, (_, eventIndex) => ({
      checkedAt: `2026-06-${String(eventIndex + 1).padStart(2, '0')}T08:00:00.000Z`,
      mode: 'deep',
      resultCount: 1,
      conclusiveCount: 1,
      changeCount: changes.length,
      omittedChanges: 0,
      changes,
    }));
    return watchlist({
      id: `watchlist-${String(listIndex).padStart(8, '0')}`,
      name: `History ${listIndex}`,
      entry: entry({
        results: [{ domain, availability: 'registered', scanDepth: 'deep' }],
        history,
      }),
    });
  });
  const oversizedStatic = normalizeScheduledMonitorState(state(watchlists));
  assert.ok(new TextEncoder().encode(JSON.stringify(oversizedStatic)).byteLength > MAX_SCHEDULED_MONITOR_STATIC_BYTES);
  const result = pruneScheduledMonitorHistoryToStaticBudget(oversizedStatic);
  assert.ok(result.pruned > 0);
  assert.equal(
    result.state.watchlists.reduce((total, item) => total + item.prunedHistoryEvents, 0),
    result.pruned,
  );
  assert.ok(result.state.watchlists.every((item) => item.entry.history.length >= 1));
  assert.ok(result.state.watchlists.some((item, index) => item.revision > required(watchlists[index]).revision));
  assert.ok(new TextEncoder().encode(JSON.stringify(result.state)).byteLength <= MAX_SCHEDULED_MONITOR_STATIC_BYTES);
  assert.throws(
    () => pruneScheduledMonitorHistoryToStaticBudget({
      ...oversizedStatic,
      activeRun: { id: 'active-run-000001' },
    }),
    /cannot be pruned while a scan is active/i,
  );
  assert.equal(nextScheduledMonitorRevision(1), 2);
  assert.throws(() => nextScheduledMonitorRevision(Number.MAX_SAFE_INTEGER), /revision is invalid or exhausted/i);
});

test('normalization does not mutate authenticated stored input', () => {
  const input = state([{ ...watchlist(), unknown: { secret: true } }]);
  const before = structuredClone(input);
  const result = normalizeScheduledMonitorState(input);
  assert.deepEqual(input, before);
  assert.equal(Object.hasOwn(required(result.watchlists[0]), 'unknown'), false);
});
