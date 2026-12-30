import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMITTED_LOOKUPS_PER_WEEK,
  applyScheduledMonitorCommand,
  CAPACITY_RESERVE_PERCENT,
  createScheduledMonitorManager,
  MANAGEMENT_ERROR_CODES,
  scheduledMonitorCapacity,
  ScheduledMonitorManagementError,
  THEORETICAL_LOOKUPS_PER_WEEK,
} from '../lib/scheduled-monitor-management.mts';
import {
  createScheduledWatchlist,
  emptyScheduledMonitorState,
  MAX_SCHEDULED_WATCHLISTS,
  normalizeScheduledMonitorState,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import type {
  ScheduledMonitorActiveRun,
  ScheduledMonitorRecoveryReport,
  ScheduledMonitorState,
  ScheduledWatchlist,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import type {
  ScheduledMonitorManagerOptions,
  ScheduledMonitorRepositoryContract,
} from '../lib/scheduled-monitor-management.mts';

const NOW_MS = Date.parse('2026-07-16T12:00:00.000Z');
const NOW = new Date(NOW_MS).toISOString();

type WatchlistFixtureOptions = Readonly<{
  id?: string;
  name?: string;
  domains?: readonly string[];
  intervalHours?: number;
  now?: string;
}>;

function required<T>(value: T | null | undefined): T {
  assert.ok(value);
  return value;
}

function entry(domains: readonly string[] = ['alpha.invalid']) {
  return {
    updatedAt: NOW,
    results: domains.map((domain) => ({
      domain,
      scanDepth: 'fast',
      availability: 'registered',
      mutationTypes: ['omission'],
    })),
    baseline: [],
    history: [],
  };
}

function watchlist({
  id = 'watchlist-00000001',
  name = 'Priority domains',
  domains = ['alpha.invalid'],
  intervalHours = 24,
  now = NOW,
}: WatchlistFixtureOptions = {}): ScheduledWatchlist {
  return createScheduledWatchlist({ id, name, entry: entry(domains), intervalHours, now });
}

function state(
  watchlists: readonly ScheduledWatchlist[] = [],
  activeRun: ScheduledMonitorActiveRun | null = null,
): ScheduledMonitorState {
  return normalizeScheduledMonitorState({
    ...emptyScheduledMonitorState(),
    watchlists,
    activeRun,
  });
}

class MemoryRepository implements ScheduledMonitorRepositoryContract {
  state: ScheduledMonitorState;
  writes = 0;

  constructor(initial: ScheduledMonitorState = state()) {
    this.state = structuredClone(initial);
  }

  async read() {
    return structuredClone(this.state);
  }

  async update<Result>(mutator: (
    state: ScheduledMonitorState,
  ) => {
    state: ScheduledMonitorState;
    result: Result;
    changed?: boolean;
  } | Promise<{
    state: ScheduledMonitorState;
    result: Result;
    changed?: boolean;
  }>) {
    const outcome = await mutator(structuredClone(this.state));
    if (outcome.changed !== false) {
      this.state = normalizeScheduledMonitorState(outcome.state);
      this.writes += 1;
    }
    return { state: structuredClone(this.state), result: outcome.result };
  }
}

class RecoveryRepository extends MemoryRepository {
  recovery: ScheduledMonitorRecoveryReport = {
    version: 1,
    recoveredItems: 2,
    categories: {
      invalidWatchlists: 1,
      duplicateIdentifiers: 0,
      duplicateNames: 0,
      truncatedInputs: 0,
      normalisedWatchlists: 0,
      invalidActiveRuns: 1,
      releasedMalformedLeases: 0,
      resetInconsistentStatuses: 0,
    },
  };

  async readWithRecovery() {
    return { state: await this.read(), recovery: this.recovery };
  }

  override async update<Result>(mutator: (
    state: ScheduledMonitorState,
  ) => {
    state: ScheduledMonitorState;
    result: Result;
    changed?: boolean;
  } | Promise<{
    state: ScheduledMonitorState;
    result: Result;
    changed?: boolean;
  }>) {
    const outcome = await super.update(mutator);
    return { ...outcome, recovery: this.recovery };
  }
}

function manager(
  initial: ScheduledMonitorState = state(),
  overrides: Omit<Partial<ScheduledMonitorManagerOptions>, 'repository'> = {},
) {
  const repository = new MemoryRepository(initial);
  let sequence = 0;
  return {
    repository,
    manager: createScheduledMonitorManager({
      repository,
      now: () => NOW_MS,
      randomUUID: () => `generated-${String(++sequence).padStart(8, '0')}`,
      ...overrides,
    }),
  };
}

function managementCode(code: string) {
  return (error: unknown) => {
    assert.ok(error instanceof ScheduledMonitorManagementError);
    assert.equal(error.code, code);
    return true;
  };
}

test('reports exact weekly capacity with a fixed reserve and excludes paused watchlists', () => {
  const sixHourly = watchlist({
    domains: Array.from({ length: 100 }, (_, index) => `item-${index}.invalid`),
    intervalHours: 6,
  });
  const paused = { ...watchlist({ id: 'watchlist-00000002', name: 'Paused' }), enabled: false };
  const capacity = scheduledMonitorCapacity(state([sixHourly, paused]));

  assert.equal(THEORETICAL_LOOKUPS_PER_WEEK, 4032);
  assert.equal(ADMITTED_LOOKUPS_PER_WEEK, 3024);
  assert.equal(CAPACITY_RESERVE_PERCENT, 25);
  assert.deepEqual(capacity, {
    version: 1,
    triggerIntervalMinutes: 5,
    lookupLimitPerInvocation: 2,
    theoreticalLookupsPerWeek: 4032,
    admittedLookupsPerWeek: 3024,
    projectedLookupsPerWeek: 2800,
    remainingLookupsPerWeek: 224,
    utilizationPercent: 92.59,
    reservePercent: 25,
  });
});

test('reads only bounded public state and capacity without operational leases', async () => {
  const item = watchlist();
  const activeRun = {
    id: 'active-run-000001',
    watchlistId: item.id,
    watchlistRevision: item.revision,
    cursor: 0,
    sources: [{ domain: 'alpha.invalid' }],
    results: [],
    errorCount: 0,
    startedAt: NOW,
    updatedAt: NOW,
    lease: null,
  };
  const harness = manager(state([item], activeRun));
  const result = await harness.manager.read();

  const publicWatchlist = required(result.state.watchlists[0]);
  assert.equal(publicWatchlist.name, 'Priority domains');
  assert.deepEqual(publicWatchlist.progress, { completed: 0, total: 1 });
  assert.equal(Object.hasOwn(result.state, 'activeRun'), false);
  assert.equal(Object.hasOwn(publicWatchlist, 'sources'), false);
  assert.equal(result.capacity.projectedLookupsPerWeek, 7);
  assert.equal(harness.repository.writes, 0);
  assert.equal(result.recovery, null);
});

test('projects count-only recovery on reads and the mutation that persists cleaned state', async () => {
  const repository = new RecoveryRepository(state([watchlist()]));
  const manager = createScheduledMonitorManager({
    repository,
    now: () => NOW_MS,
    randomUUID: () => 'generated-00000001',
  });
  const read = await manager.read();
  assert.deepEqual(read.recovery, repository.recovery);
  const written = await manager.execute({
    action: 'update',
    id: 'watchlist-00000001',
    enabled: false,
  });
  assert.deepEqual(written.recovery, repository.recovery);
  assert.doesNotMatch(JSON.stringify(written.recovery), /target|name|token|ciphertext/u);
});

test('creates a normalized scheduled watchlist and drops unknown compact evidence', async () => {
  const harness = manager();
  const result = await harness.manager.execute({
    action: 'create',
    name: '  Priority   domains  ',
    intervalHours: 12,
    entry: entry(['HTTPS://ALPHA.INVALID/private']),
  });

  assert.equal(result.action, 'created');
  assert.equal(result.id, 'generated-00000001');
  const created = required(result.state.watchlists[0]);
  assert.equal(created.name, 'Priority domains');
  assert.equal(created.entry.results[0]?.domain, 'alpha.invalid');
  assert.equal(created.entry.results[0]?.rawWhois, undefined);
  assert.equal(result.capacity.projectedLookupsPerWeek, 14);
  assert.equal(harness.repository.writes, 1);
});

test('rejects malformed commands, unknown fields, invalid names, identifiers, and intervals', async () => {
  const harness = manager(state([watchlist()]));
  const invalid = [
    null,
    {},
    { action: 'unknown' },
    { action: 'create', name: 'New', entry: entry(), intervalHours: 24, extra: true },
    { action: 'create', name: 'bad\nname', entry: entry(), intervalHours: 24 },
    { action: 'update', id: 'watchlist-00000001' },
    { action: 'update', id: 'short', enabled: false },
    { action: 'update', id: 'watchlist-00000001', intervalHours: 48 },
    { action: 'update', id: 'watchlist-00000001', enabled: 'yes' },
    { action: 'delete', id: 'watchlist-00000001', extra: true },
  ];
  for (const command of invalid) {
    await assert.rejects(
      harness.manager.execute(command),
      managementCode(MANAGEMENT_ERROR_CODES.INVALID_REQUEST),
    );
  }
  assert.equal(harness.repository.writes, 0);
});

test('maps invalid compact evidence and exhausted revisions to stable management errors', async () => {
  const harness = manager(state([{
    ...watchlist(),
    revision: Number.MAX_SAFE_INTEGER,
  }]));
  await assert.rejects(harness.manager.execute({
    action: 'create',
    name: 'Invalid evidence',
    entry: { results: [] },
    intervalHours: 24,
  }), managementCode(MANAGEMENT_ERROR_CODES.INVALID_REQUEST));
  await assert.rejects(harness.manager.execute({
    action: 'update',
    id: 'watchlist-00000001',
    enabled: false,
  }), managementCode(MANAGEMENT_ERROR_CODES.LIMIT_REACHED));
  assert.equal(harness.repository.writes, 0);
});

test('invalid or duplicate observed domains block managed creates and updates but stored recovery remains available', async () => {
  const existing = watchlist();
  const harness = manager(state([existing]));
  const expectedContent = required((await harness.manager.read()).state.watchlists[0]).contentToken;
  for (const domain of ['HTTPS://ALPHA.INVALID/path', 'invalid']) {
    const mixed = entry(['alpha.invalid', domain]);
    mixed.results[1]!.availability = 'available';
    for (const results of [mixed.results, [...mixed.results].reverse()]) {
      const input = { ...mixed, results };
      await assert.rejects(harness.manager.execute({ action: 'create', name: 'Second', entry: input, intervalHours: 24 }),
        managementCode(MANAGEMENT_ERROR_CODES.INVALID_REQUEST));
      await assert.rejects(harness.manager.execute({ action: 'update', id: existing.id, entry: input, expectedContent }),
        managementCode(MANAGEMENT_ERROR_CODES.INVALID_REQUEST));
      const restored = normalizeScheduledMonitorState({ ...emptyScheduledMonitorState(), watchlists: [{ ...existing, entry: input }] });
      assert.deepEqual(restored.watchlists[0]?.sources.map(row => row.domain), ['alpha.invalid']);
    }
  }
  assert.equal(harness.repository.writes, 0);
});

test('rejects duplicate names and the watchlist count limit without changing stored state', async () => {
  const duplicateHarness = manager(state([watchlist()]));
  await assert.rejects(duplicateHarness.manager.execute({
    action: 'create',
    name: 'PRIORITY DOMAINS',
    entry: entry(['beta.invalid']),
    intervalHours: 24,
  }), managementCode(MANAGEMENT_ERROR_CODES.NAME_CONFLICT));
  assert.equal(duplicateHarness.repository.writes, 0);

  const full = Array.from({ length: MAX_SCHEDULED_WATCHLISTS }, (_, index) => watchlist({
    id: `watchlist-${String(index).padStart(8, '0')}`,
    name: `List ${index}`,
    intervalHours: 168,
  }));
  const fullHarness = manager(state(full));
  await assert.rejects(fullHarness.manager.execute({
    action: 'create',
    name: 'One more',
    entry: entry(['extra.invalid']),
    intervalHours: 168,
  }), managementCode(MANAGEMENT_ERROR_CODES.LIMIT_REACHED));
  assert.equal(fullHarness.repository.writes, 0);
});

test('rejects schedules above admitted capacity and leaves the repository unchanged', async () => {
  const nearCapacity = watchlist({
    domains: Array.from({ length: 100 }, (_, index) => `item-${index}.invalid`),
    intervalHours: 6,
  });
  const harness = manager(state([nearCapacity]));
  const before = await harness.repository.read();
  await assert.rejects(harness.manager.execute({
    action: 'create',
    name: 'Overflow',
    entry: entry(Array.from({ length: 9 }, (_, index) => `overflow-${index}.invalid`)),
    intervalHours: 6,
  }), managementCode(MANAGEMENT_ERROR_CODES.CAPACITY_EXCEEDED));
  assert.deepEqual(await harness.repository.read(), before);
  assert.equal(harness.repository.writes, 0);
});

test('updates names, membership, intervals, and enabled state while superseding an active run', async () => {
  const item = watchlist();
  const activeRun = {
    id: 'active-run-000001',
    watchlistId: item.id,
    watchlistRevision: item.revision,
    cursor: 0,
    sources: [{ domain: 'alpha.invalid' }],
    results: [],
    errorCount: 0,
    startedAt: NOW,
    updatedAt: NOW,
    lease: null,
  };
  const harness = manager(state([item], activeRun));
  const result = await harness.manager.execute({
    action: 'update',
    id: item.id,
    expectedContent: required((await harness.manager.read()).state.watchlists[0]).contentToken,
    name: 'Updated domains',
    entry: entry(['beta.invalid']),
    intervalHours: 12,
    enabled: false,
  });
  const updated = required(result.state.watchlists[0]);

  assert.equal(result.action, 'updated');
  assert.equal(updated.name, 'Updated domains');
  assert.equal(updated.intervalHours, 12);
  assert.equal(updated.enabled, false);
  assert.equal(updated.status, 'paused');
  assert.equal(updated.nextRunAt, null);
  assert.equal(updated.revision, 2);
  assert.equal(updated.entry.results[0]?.domain, 'beta.invalid');
  assert.equal(updated.progress, null);
  assert.equal((await harness.repository.read()).activeRun, null);
});

test('resuming or materially changing a schedule queues it from the management timestamp', async () => {
  const original: ScheduledWatchlist = {
    ...watchlist(),
    enabled: false,
    status: 'paused',
    nextRunAt: null,
  };
  const harness = manager(state([original]));
  const resumed = await harness.manager.execute({
    action: 'update',
    id: original.id,
    enabled: true,
  });
  assert.equal(required(resumed.state.watchlists[0]).nextRunAt, NOW);
  assert.equal(required(resumed.state.watchlists[0]).status, 'idle');

  const interval = await harness.manager.execute({
    action: 'update',
    id: original.id,
    intervalHours: 6,
  });
  assert.equal(required(interval.state.watchlists[0]).nextRunAt, NOW);
  assert.equal(required(interval.state.watchlists[0]).revision, 3);
});

test('a semantically empty update avoids a repository write and revision change', async () => {
  const item = watchlist();
  const harness = manager(state([item]));
  const result = await harness.manager.execute({
    action: 'update',
    id: item.id,
    name: item.name,
    enabled: item.enabled,
    intervalHours: item.intervalHours,
  });

  assert.equal(result.action, 'unchanged');
  assert.equal(required(result.state.watchlists[0]).revision, 1);
  assert.equal(harness.repository.writes, 0);
});

test('deletes a confirmed watchlist, cancels its active run, and rejects missing records', async () => {
  const item = watchlist();
  const activeRun = {
    id: 'active-run-000001',
    watchlistId: item.id,
    watchlistRevision: item.revision,
    cursor: 0,
    sources: [{ domain: 'alpha.invalid' }],
    results: [],
    errorCount: 0,
    startedAt: NOW,
    updatedAt: NOW,
    lease: null,
  };
  const harness = manager(state([item], activeRun));
  const before = await harness.repository.read();
  // An identifier alone does not say which copy was confirmed, so neither the list nor its run is touched.
  await assert.rejects(harness.manager.execute({ action: 'delete', id: item.id }), (error: unknown) => {
    assert.ok(error instanceof ScheduledMonitorManagementError);
    assert.equal(error.code, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED);
    assert.match(error.message, /nothing was deleted.*refresh.*confirm/iu);
    return true;
  });
  assert.equal(harness.repository.writes, 0);
  assert.deepEqual(await harness.repository.read(), before);

  const shown = required((await harness.manager.read()).state.watchlists[0]);
  const result = await harness.manager.execute({ action: 'delete', id: item.id, expectedContent: shown.contentToken });

  assert.equal(result.action, 'deleted');
  assert.deepEqual(result.state.watchlists, []);
  assert.equal((await harness.repository.read()).activeRun, null);
  await assert.rejects(
    harness.manager.execute({ action: 'delete', id: item.id }),
    managementCode(MANAGEMENT_ERROR_CODES.NOT_FOUND),
  );
});

test('a deletion removes only the hosted copy that was confirmed', async () => {
  const { normalizeScheduledMonitoringResponse } = await import('../frontend/src/lib/scheduled-monitoring.ts');
  const { appendWatchlistScan } = await import('../packages/workspace/watchlist-history.mts');
  const { waitingWatchlistRows } = await import('../frontend/src/lib/analysis/watchlist-review-rows.ts');
  const at = (day: number) => new Date(NOW_MS + day * 86_400_000).toISOString();
  const check = (current: ScheduledWatchlist, day: number, registrarName: string): ScheduledWatchlist => ({ ...current, lastRunAt: at(day),
    entry: appendWatchlistScan(current.entry, [{ domain: 'alpha.invalid', scanDepth: 'fast', availability: 'registered', registrationSource: 'rdap', registrarName, observedAt: at(day), mutationTypes: [] }],
      { checkedAt: at(day), mode: 'fast' }).entry as never });
  const shown = check(watchlist({ domains: ['alpha.invalid'] }), 1, 'First Registrar'), other = watchlist({ id: 'watchlist-00000002', name: 'Unrelated', domains: ['beta.invalid'] });
  const harness = manager(state([shown, other]));
  // What the console holds after its own reading of the response.
  const view = async () => {
    const read = await harness.manager.read();
    return required(required(normalizeScheduledMonitoringResponse({ action: 'unchanged', id: shown.id, ...read })).state.watchlists.find(item => item.id === shown.id));
  };
  const waiting = (item: Awaited<ReturnType<typeof view>>) => waitingWatchlistRows({ [item.name]: { ...item.entry, domainMetadata: [] } }, at(4)).lists.get(item.name)?.length ?? 0;
  const confirmed = await view();
  const remove = (item: typeof confirmed) => harness.manager.execute({ action: 'delete', id: item.id, expectedContent: item.contentToken });
  assert.equal(waiting(confirmed), 0);

  // A scheduled check finds a change after the confirmation opened.
  const stored = await harness.repository.read();
  harness.repository.state = normalizeScheduledMonitorState({ ...stored, watchlists: stored.watchlists.map(item => item.id === shown.id ? check(item, 2, 'Second Registrar') : item) });
  const kept = structuredClone(await harness.repository.read()), writes = harness.repository.writes;
  await assert.rejects(remove(confirmed), managementCode(MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED));
  for (const expectedContent of ['revision:1', '', null, undefined]) {
    await assert.rejects(harness.manager.execute({ action: 'delete', id: shown.id, expectedContent }), managementCode(MANAGEMENT_ERROR_CODES.INVALID_REQUEST));
  }
  assert.equal(harness.repository.writes, writes);
  assert.deepEqual(await harness.repository.read(), kept);

  // The refreshed copy shows the change, and confirming that copy deletes it alone.
  const current = await view();
  assert.deepEqual([current.revision, waiting(current)], [confirmed.revision, 1]);
  // A change to another list does not stop it.
  await harness.manager.execute({ action: 'update', id: other.id, enabled: false });
  const result = await remove(current);
  assert.equal(result.action, 'deleted');
  assert.deepEqual((await harness.repository.read()).watchlists.map(item => item.id), [other.id]);
  await assert.rejects(remove(current), managementCode(MANAGEMENT_ERROR_CODES.NOT_FOUND));
});

test('pure command application does not mutate the input state or command', () => {
  const sourceState = state([watchlist()]);
  const command = { action: 'update', id: 'watchlist-00000001', enabled: false };
  const beforeState = structuredClone(sourceState);
  const beforeCommand = structuredClone(command);
  const result = applyScheduledMonitorCommand(sourceState, command, {
    now: () => NOW_MS,
    randomUUID: () => 'generated-00000001',
  });

  assert.deepEqual(sourceState, beforeState);
  assert.deepEqual(command, beforeCommand);
  assert.equal(required(result.state.watchlists[0]).enabled, false);
});

test('validates manager dependencies, clock, and generated identifiers', async () => {
  // @ts-expect-error Runtime validation must reject incomplete manager options.
  assert.throws(() => createScheduledMonitorManager({}), /repository is required/i);
  // @ts-expect-error Runtime validation must reject a non-callable clock.
  assert.throws(() => createScheduledMonitorManager({ repository: new MemoryRepository(), now: 1 }), /clock is required/i);
  // @ts-expect-error Runtime validation must reject a non-callable identifier source.
  assert.throws(() => createScheduledMonitorManager({ repository: new MemoryRepository(), randomUUID: null }), /identifier source/i);

  const badClock = manager(state(), { now: () => Number.NaN });
  await assert.rejects(badClock.manager.execute({
    action: 'create', name: 'New', entry: entry(), intervalHours: 24,
  }), /clock returned an invalid time/i);
  const badId = manager(state(), { randomUUID: () => 'short' });
  await assert.rejects(badId.manager.execute({
    action: 'create', name: 'New', entry: entry(), intervalHours: 24,
  }), /identifier source returned an invalid value/i);
});

test('a reviewed-content precondition guards replacement inside the atomic update', async () => {
  const { planHostedWatchlistReplacement } = await import('../packages/monitoring/scheduled-watchlist-replacement.mts');
  const { normalizeScheduledMonitoringResponse } = await import('../frontend/src/lib/scheduled-monitoring.ts');
  const item = watchlist({ domains: ['alpha.invalid', 'beta.invalid'] });
  const harness = manager(state([item], {
    id: 'active-run-000001', watchlistId: item.id, watchlistRevision: item.revision, cursor: 0,
    sources: [{ domain: 'alpha.invalid' }, { domain: 'beta.invalid' }], results: [], errorCount: 0,
    startedAt: NOW, updatedAt: NOW, lease: null,
  }));
  const reviewed = await harness.manager.read();
  // The browser returns the token of the response and never works out its own.
  const browserView = required(normalizeScheduledMonitoringResponse({ action: 'unchanged', id: item.id, ...reviewed }));
  const hosted = required(browserView.state.watchlists[0]);
  assert.equal(hosted.contentToken, required(reviewed.state.watchlists[0]).contentToken);

  const plan = planHostedWatchlistReplacement({ hosted, localEntry: entry(['beta.invalid', 'gamma.invalid']), intervalHours: 12, now: NOW });
  assert.deepEqual([plan.added, plan.removed, plan.retained], [['gamma.invalid'], ['alpha.invalid'], ['beta.invalid']]);
  assert.deepEqual(plan.cadence, { from: 24, to: 12 });
  assert.deepEqual(plan.activeRun, { completed: 0, total: 2 });
  assert.equal(plan.expectedContent, hosted.contentToken);
  const initialEvents = plan.history.hostedEvents;

  // A scheduler write advances history without a management revision change.
  const stored = await harness.repository.read();
  const scheduled = required(stored.watchlists[0]);
  harness.repository.state = normalizeScheduledMonitorState({ ...stored, watchlists: [{ ...scheduled, lastRunAt: NOW, entry: { ...scheduled.entry,
    history: [...scheduled.entry.history, { checkedAt: NOW, mode: 'scheduled', resultCount: 2, conclusiveCount: 2, changeCount: 0, omittedChanges: 0, changes: [] }] } }] });
  assert.equal(required((await harness.manager.read()).state.watchlists[0]).revision, item.revision);
  const writes = harness.repository.writes;
  const command = { action: 'update', id: item.id, entry: plan.entry, intervalHours: plan.intervalHours, expectedContent: plan.expectedContent };
  await assert.rejects(harness.manager.execute(command), managementCode(MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED));
  assert.equal(harness.repository.writes, writes);
  await assert.rejects(harness.manager.execute({ ...command, expectedContent: 'revision:1' }), managementCode(MANAGEMENT_ERROR_CODES.INVALID_REQUEST));

  // A fresh review of the current hosted state applies exactly the reviewed membership and interval.
  const fresh = planHostedWatchlistReplacement({ hosted: required((await harness.manager.read()).state.watchlists[0]), localEntry: entry(['beta.invalid', 'gamma.invalid']), intervalHours: 12, now: NOW });
  assert.equal(fresh.history.hostedEvents, initialEvents + 1);
  assert.equal(fresh.history.latestHostedCheck, NOW);
  const result = await harness.manager.execute({ ...command, expectedContent: fresh.expectedContent });
  const updated = required(result.state.watchlists[0]);
  assert.deepEqual(updated.entry.results.map((record) => record.domain), ['beta.invalid', 'gamma.invalid']);
  assert.equal(updated.intervalHours, 12);
  assert.equal(updated.progress, null);
  // The confirmed copy comes with the token that the next replacement needs.
  const current = structuredClone(await harness.repository.read()), saved = harness.repository.writes;
  const next = { action: 'update', id: item.id, entry: entry(['alpha.invalid']) };
  // A client that names no reviewed copy may change only settings. Other keys beside the entry make no difference.
  for (const unnamed of [next, { ...next, enabled: true }, { ...next, name: 'Renamed', intervalHours: 6, enabled: false }]) {
    await assert.rejects(harness.manager.execute(unnamed), (error: unknown) => {
      assert.ok(error instanceof ScheduledMonitorManagementError);
      assert.equal(error.code, MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED);
      assert.match(error.message, /nothing was changed.*refresh.*review/iu);
      return true;
    });
  }
  assert.equal(harness.repository.writes, saved);
  assert.deepEqual(await harness.repository.read(), current);
  assert.equal((await harness.manager.execute({ ...next, expectedContent: updated.contentToken })).action, 'updated');
  assert.equal((await harness.manager.execute({ action: 'update', id: item.id, intervalHours: 24 })).action, 'updated');
});

test('one shared review covers exactly the shown changes and a replacement keeps the rest', async () => {
  const { planHostedWatchlistReplacement } = await import('../packages/monitoring/scheduled-watchlist-replacement.mts');
  const { appendWatchlistScan, watchlistOutstanding } = await import('../packages/workspace/watchlist-history.mts');
  const { outstandingForReview, outstandingReviewToken } = await import('../packages/workspace/watchlist-outstanding.mts');
  const { planHostedWatchlistRestore, normalizeWatchlistStore, reviewWatchlistChanges } = await import('../packages/workspace/watchlist-store.mts');
  const domains = ['alpha.invalid', 'beta.invalid', 'gamma.invalid'];
  const row = (domain: string, day: number, registrarName: string) => ({ domain, scanDepth: 'fast', availability: 'registered', registrationSource: 'rdap', registrarName,
    observedAt: new Date(NOW_MS + day * 86_400_000).toISOString(), mutationTypes: [] });
  const check = (current: ScheduledWatchlist, day: number, registrar: (domain: string) => string): ScheduledWatchlist => ({ ...current,
    entry: appendWatchlistScan(current.entry, domains.map(domain => row(domain, day, registrar(domain))), { checkedAt: new Date(NOW_MS + day * 86_400_000).toISOString(), mode: 'fast' }).entry as never });
  const item = check(check(watchlist({ domains }), 1, () => 'First Registrar'), 2, () => 'Second Registrar');
  const harness = manager(state([item]));
  const hosted = async () => required((await harness.manager.read()).state.watchlists[0]);
  const waiting = async () => watchlistOutstanding((await hosted()).entry as never).members
    .flatMap(member => { const view = outstandingForReview(member, null); return view ? [{ domain: member.domain, token: outstandingReviewToken(view) }] : []; });
  const shown = await waiting();
  assert.deepEqual(shown.map(value => value.domain), domains);

  const [alpha, beta, gamma] = shown as [typeof shown[number], typeof shown[number], typeof shown[number]];
  const reviewed = await harness.manager.execute({ action: 'review', id: item.id, reviews: [alpha] });
  assert.equal(reviewed.action, 'reviewed');
  assert.deepEqual((await waiting()).map(value => value.domain), ['beta.invalid', 'gamma.invalid']);
  const writes = harness.repository.writes;
  // Another person's copy of the page still shows the reviewed change. Nothing in that request is recorded.
  await assert.rejects(harness.manager.execute({ action: 'review', id: item.id, reviews: [beta, alpha] }), managementCode(MANAGEMENT_ERROR_CODES.PRECONDITION_FAILED));
  for (const reviews of [[], [{ domain: beta.domain }], [{ ...beta, note: 'private' }], 'all']) {
    await assert.rejects(harness.manager.execute({ action: 'review', id: item.id, reviews }), managementCode(MANAGEMENT_ERROR_CODES.INVALID_REQUEST));
  }
  await assert.rejects(harness.manager.execute({ action: 'review', id: 'watchlist-99999999', reviews: [beta] }), managementCode(MANAGEMENT_ERROR_CODES.NOT_FOUND));
  assert.equal(harness.repository.writes, writes);
  assert.deepEqual((await waiting()).map(value => value.domain), ['beta.invalid', 'gamma.invalid']);

  // Restoring to a workspace brings the change, not the shared review.
  const hostedEntry = (await hosted()).entry;
  const restored = planHostedWatchlistRestore(normalizeWatchlistStore({}).watchlists, 'Priority domains', hostedEntry);
  assert.deepEqual(restored.waiting, { before: 0, after: 3, reviewedThere: 1, shortened: [] });
  // This workspace's own review stays in this workspace when its copy replaces the hosted evidence.
  const local = { Review: { ...restored.snapshot, domainMetadata: [] } };
  const own = reviewWatchlistChanges(local, 'Review', [{ ...beta, brandProfileId: null, reviewedAt: NOW }]).Review!;
  const plan = planHostedWatchlistReplacement({ hosted: await hosted(), localEntry: { ...own, results: own.results.filter(value => value.domain !== gamma.domain) }, now: NOW });
  assert.deepEqual(plan.waiting, { kept: 1, removed: ['gamma.invalid'] });
  await harness.manager.execute({ action: 'update', id: item.id, entry: plan.entry, expectedContent: plan.expectedContent });
  assert.deepEqual((await waiting()).map(value => value.domain), ['beta.invalid']);
});

test('the page confirms what the host reports for the list it changed, and no other reply', async () => {
  const { mutateScheduledMonitoring, ScheduledMonitoringRequestError } = await import('../frontend/src/lib/scheduled-monitoring.ts');
  const { unwrapScheduledMonitorCommand } = await import('../packages/monitoring/scheduled-monitor-command.mts');
  const first = watchlist(), second = watchlist({ id: 'watchlist-00000002', name: 'Second list', domains: ['beta.invalid'] });
  const harness = manager(state([first, second]));
  const host: typeof fetch = async (_input, options) =>
    Response.json(await harness.manager.execute(unwrapScheduledMonitorCommand(JSON.parse(String(options?.body)))));
  const keep = { action: 'update', id: second.id, enabled: second.enabled } as const;

  // Nothing had to be saved, and the host says so for this list.
  const kept = await mutateScheduledMonitoring(keep, host);
  assert.deepEqual([kept.action, kept.id, harness.repository.writes], ['unchanged', second.id, 0]);

  // The same lists as a plain reading, as a change to the other list, and as another kind of change to this one.
  const read = await harness.manager.read();
  for (const reply of [read, { ...read, action: 'updated', id: first.id }, { ...read, action: 'reviewed', id: second.id }]) {
    await assert.rejects(mutateScheduledMonitoring(keep, async () => Response.json(reply)), (error: unknown) => {
      assert.ok(error instanceof ScheduledMonitoringRequestError);
      assert.deepEqual([error.code, error.otherVersion], [null, false]);
      assert.doesNotMatch(error.message, /nothing was changed/iu);
      return true;
    });
  }

  const paused = await mutateScheduledMonitoring({ ...keep, enabled: false }, host);
  assert.deepEqual([paused.action, paused.id], ['updated', second.id]);
  const created = await mutateScheduledMonitoring({ action: 'create', name: 'Third list', entry: { ...entry(['gamma.invalid']), domainMetadata: [] } as never, intervalHours: 24 }, host);
  assert.equal(created.action, 'created');
  const shown = required(created.state.watchlists.find(item => item.id === second.id));
  const deleted = await mutateScheduledMonitoring({ action: 'delete', id: second.id, expectedContent: shown.contentToken }, host);
  assert.deepEqual([deleted.action, deleted.id, harness.repository.writes], ['deleted', second.id, 3]);
});

test('a host that expects a bare command refuses the envelope before it writes, and the page says to reload', async () => {
  const { mutateScheduledMonitoring, SCHEDULED_MONITOR_VERSION_MISMATCH } = await import('../frontend/src/lib/scheduled-monitoring.ts');
  const item = watchlist();
  const harness = manager(state([item]));
  let requests = 0;
  // Releases before the envelope passed the request body straight to these command checks.
  const earlierHost: typeof fetch = async (_input, options) => {
    requests += 1;
    try {
      return Response.json(await harness.manager.execute(JSON.parse(String(options?.body))));
    } catch (error) {
      assert.ok(error instanceof ScheduledMonitorManagementError);
      return Response.json({ error: error.message, errorCode: error.code }, { status: 400 });
    }
  };
  const before = structuredClone(harness.repository.state);
  const uploaded = { ...entry(['beta.invalid']), domainMetadata: [] } as never;
  const commands: Parameters<typeof mutateScheduledMonitoring>[0][] = [
    { action: 'create', name: 'Second list', entry: uploaded, intervalHours: 24 },
    { action: 'update', id: item.id, enabled: false },
    { action: 'update', id: item.id, entry: uploaded },
    { action: 'delete', id: item.id, expectedContent: 'fixture' },
    { action: 'review', id: item.id, reviews: [{ domain: 'alpha.invalid', token: 'fixture' }] },
  ];
  for (const command of commands) {
    await assert.rejects(mutateScheduledMonitoring(command, earlierHost), (error: Error & { code?: string | null }) => {
      assert.equal(error.code, SCHEDULED_MONITOR_VERSION_MISMATCH);
      assert.match(error.message, /nothing was changed.*reload the page/iu);
      return true;
    });
  }
  assert.equal(requests, commands.length);
  assert.equal(harness.repository.writes, 0);
  assert.deepEqual(harness.repository.state, before);
});
