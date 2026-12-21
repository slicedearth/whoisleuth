import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  MAX_SCHEDULED_RESULT_BYTES,
  normalizeScheduledMonitorDelivery,
  ScheduledMonitorDispatcher,
  scheduledLookupResult,
  scheduledMonitorContinueDelivery,
  scheduledMonitorTickDelivery,
  SCHEDULED_MONITOR_DELIVERY_SCHEMA,
  SCHEDULED_MONITOR_DELIVERY_VERSION,
  SCHEDULED_MONITOR_LEASE_MS,
  SCHEDULED_MONITOR_STALE_RUN_MS,
} from '../frontend/src/lib/analysis/scheduled-monitor-dispatcher.ts';
import {
  createScheduledWatchlist,
  emptyScheduledMonitorState,
  MAX_SCHEDULED_MONITOR_STATIC_BYTES,
  MAX_SCHEDULED_MONITOR_STORE_BYTES,
  normalizeScheduledMonitorState,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import { ScheduledMonitorRepository } from '../lib/scheduled-monitor-repository.mts';
import type {
  ScheduledMonitorDelivery,
  ScheduledMonitorDispatcherOptions,
} from '../frontend/src/lib/analysis/scheduled-monitor-dispatcher.ts';
import type {
  ScheduledMonitorState,
  ScheduledWatchlist,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import type { VersionedTextStore } from '../lib/scheduled-monitor-repository.mts';

const START = Date.parse('2026-07-16T08:00:00.000Z');

type WatchlistFixtureOptions = Readonly<{
  id?: string;
  name?: string;
  domains?: readonly string[];
  nextRunAt?: string;
}>;
type DeliveryRecord = Readonly<{
  message: ScheduledMonitorDelivery;
  options: { deduplicationKey: string };
}>;

function required<T>(value: T | null | undefined): T {
  assert.ok(value);
  return value;
}

function fixtureEntry(domains: readonly string[] = ['alpha.example', 'beta.example']) {
  return {
    updatedAt: new Date(START).toISOString(),
    results: domains.map((domain) => ({
      domain,
      scanDepth: 'fast',
      availability: 'available',
      mutationTypes: ['substitution'],
    })),
    baseline: domains.map((domain) => ({
      domain,
      scanDepth: 'fast',
      availability: 'available',
    })),
    history: [],
  };
}

function scheduledWatchlist({
  id = 'watchlist-00000001',
  name = 'Priority domains',
  domains,
  nextRunAt,
}: WatchlistFixtureOptions = {}): ScheduledWatchlist {
  const record = createScheduledWatchlist({
    id,
    name,
    entry: fixtureEntry(domains),
    intervalHours: 24,
    now: new Date(START).toISOString(),
  });
  if (nextRunAt !== undefined) record.nextRunAt = nextRunAt;
  return record;
}

class MemoryVersionedTextStore implements VersionedTextStore {
  value: string | null = null;
  version: string | null = null;
  writeCalls = 0;

  async read() {
    return { value: this.value, version: this.version };
  }

  async compareAndSet(_key: string, expectedVersion: string | null, nextValue: string) {
    this.writeCalls += 1;
    if (this.version !== expectedVersion) return false;
    this.value = nextValue;
    this.version = String(Number(this.version || 0) + 1);
    return true;
  }
}

async function harness({
  lookup,
  enqueue,
  onRunCompleted,
}: Partial<Pick<ScheduledMonitorDispatcherOptions, 'lookup' | 'enqueue' | 'onRunCompleted'>> = {}) {
  let now = START;
  let id = 0;
  const rawStore = new MemoryVersionedTextStore();
  const repository = new ScheduledMonitorRepository<ScheduledMonitorState>({
    rawStore,
    encryptionKey: randomBytes(32).toString('base64'),
    namespace: 'whoisleuth:scheduled-monitor:dispatcher-test',
    emptyState: emptyScheduledMonitorState,
    normalizeState: normalizeScheduledMonitorState,
  });
  const deliveries: DeliveryRecord[] = [];
  const lookupCalls: Array<{
    domain: string;
    options: Parameters<ScheduledMonitorDispatcherOptions['lookup']>[1];
  }> = [];
  const dispatcher = new ScheduledMonitorDispatcher({
    repository,
    lookup: lookup || (async (domain, options) => {
      lookupCalls.push({ domain, options: structuredClone(options) });
      return {
        availability: {
          state: 'registered',
          registrar: { name: 'Example Registrar' },
          nameservers: ['ns1.example', 'ns2.example'],
        },
      };
    }),
    enqueue: enqueue || (async (message, options) => {
      deliveries.push({ message: structuredClone(message), options: structuredClone(options) });
    }),
    now: () => now,
    randomUUID: () => `generated-${String(++id).padStart(8, '0')}`,
    ...(onRunCompleted ? { onRunCompleted } : {}),
  });
  return {
    dispatcher,
    repository,
    rawStore,
    deliveries,
    lookupCalls,
    advance(milliseconds: number) { now += milliseconds; },
    async seed(watchlists: ScheduledWatchlist[]) {
      await repository.update((state) => ({
        state: { ...state, watchlists, activeRun: null },
        result: null,
      }));
    },
  };
}

test('delivery messages are versioned, opaque, bounded, and strict about unknown fields', () => {
  assert.deepEqual(scheduledMonitorTickDelivery(), {
    schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
    version: SCHEDULED_MONITOR_DELIVERY_VERSION,
    kind: 'tick',
  });
  assert.deepEqual(scheduledMonitorContinueDelivery('active-run-000001', 3), {
    schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
    version: SCHEDULED_MONITOR_DELIVERY_VERSION,
    kind: 'continue',
    runId: 'active-run-000001',
    cursor: 3,
  });
  assert.equal(normalizeScheduledMonitorDelivery({ ...scheduledMonitorTickDelivery(), domain: 'alpha.example' }), null);
  assert.equal(normalizeScheduledMonitorDelivery({ ...scheduledMonitorTickDelivery(), version: 2 }), null);
  assert.equal(scheduledMonitorContinueDelivery('short', 0), null);
  assert.equal(scheduledMonitorContinueDelivery('active-run-000001', 101), null);
});

test('a tick selects the earliest due watchlist and publishes no domain data', async () => {
  const h = await harness();
  await h.seed([
    scheduledWatchlist({
      id: 'watchlist-00000002',
      name: 'Later',
      nextRunAt: '2026-07-16T08:10:00.000Z',
    }),
    scheduledWatchlist({
      id: 'watchlist-00000001',
      name: 'Due',
      nextRunAt: '2026-07-16T07:00:00.000Z',
    }),
  ]);
  assert.equal(await h.dispatcher.tick(), 'queued');
  assert.equal(h.deliveries.length, 1);
  assert.equal(required(h.deliveries[0]).message.kind, 'continue');
  assert.equal(JSON.stringify(h.deliveries).includes('alpha.example'), false);
  assert.match(required(h.deliveries[0]).options.deduplicationKey, /^scheduled-monitor-generated-/);
  const state = await h.repository.read();
  const activeRun = required(state.activeRun);
  assert.equal(activeRun.watchlistId, 'watchlist-00000001');
  assert.deepEqual(activeRun.sources, [{ domain: 'alpha.example' }, { domain: 'beta.example' }]);
  assert.equal(required(state.watchlists.find((item) => item.id === 'watchlist-00000001')).status, 'queued');
});

test('idle ticks and busy leases are true no-op updates', async () => {
  const h = await harness();
  await h.seed([{
    ...scheduledWatchlist(),
    enabled: false,
    status: 'paused',
    nextRunAt: null,
  }]);
  const writes = h.rawStore.writeCalls;
  assert.equal(await h.dispatcher.tick(), 'idle');
  assert.equal(h.rawStore.writeCalls, writes);

  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  const message = required(h.deliveries.at(-1)).message;
  await h.repository.update((state) => {
    required(state.activeRun).lease = {
      token: 'lease-token-00001',
      cursor: 0,
      expiresAt: new Date(START + SCHEDULED_MONITOR_LEASE_MS).toISOString(),
    };
    return { state, result: null };
  });
  const beforeBusy = h.rawStore.writeCalls;
  assert.equal(await h.dispatcher.continue(message), 'busy');
  assert.equal(h.rawStore.writeCalls, beforeBusy);
});

test('sequential deliveries complete a scan through fast compact lookups', async () => {
  const h = await harness();
  await h.seed([scheduledWatchlist()]);
  assert.equal(await h.dispatcher.tick(), 'queued');
  const first = required(h.deliveries.at(-1)).message;
  assert.equal(first.kind, 'continue');
  assert.equal(await h.dispatcher.continue(first), 'continue');
  const second = required(h.deliveries.at(-1)).message;
  assert.equal(second.kind, 'continue');
  assert.equal(second.cursor, 1);
  assert.equal(await h.dispatcher.continue(second), 'complete');

  assert.deepEqual(h.lookupCalls, [
    { domain: 'alpha.example', options: { fast: true, compact: true } },
    { domain: 'beta.example', options: { fast: true, compact: true } },
  ]);
  const state = await h.repository.read();
  const record = required(state.watchlists[0]);
  assert.equal(state.activeRun, null);
  assert.equal(record.status, 'complete');
  assert.equal(record.lastError, null);
  assert.equal(record.revision, 2);
  assert.equal(record.lastRunAt, '2026-07-16T08:00:00.000Z');
  assert.equal(record.nextRunAt, '2026-07-17T08:00:00.000Z');
  assert.equal(required(record.entry.history.at(-1)).changeCount, 2);
  assert.deepEqual(record.entry.results.map((item) => item.mutationTypes), [['substitution'], ['substitution']]);
  assert.equal(required(h.deliveries.at(-1)).message.kind, 'tick');
  assert.equal(
    required(h.deliveries.at(-1)).options.deduplicationKey,
    `scheduled-monitor-tick-after-${first.runId}`,
  );
});

test('lookup misses and failures complete as partial without erasing conclusive baselines', async () => {
  let calls = 0;
  const h = await harness({
    lookup: async () => {
      calls += 1;
      if (calls === 1) return { availability: { state: 'unknown' } };
      throw new Error('upstream unavailable');
    },
  });
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'continue');
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'partial');
  const record = required((await h.repository.read()).watchlists[0]);
  assert.equal(record.status, 'partial');
  assert.ok(record.lastError);
  assert.match(record.lastError, /2 of 2 scheduled lookups were inconclusive/i);
  assert.deepEqual(record.entry.results.map((item) => item.availability), ['unknown', 'error']);
  assert.deepEqual(record.entry.baseline.map((item) => item.availability), ['available', 'available']);
  assert.equal(required(record.entry.history.at(-1)).changeCount, 0);
});

test('a completed run with changes reports one bounded summary and alert failure does not affect it', async () => {
  const summaries: unknown[] = [];
  const h = await harness({ onRunCompleted: async (summary) => { summaries.push(summary); throw new Error('alert transport down'); } });
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
  assert.equal(summaries.length, 1);
  const summary = summaries[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(summary).sort(), ['changes', 'checkedAt', 'status', 'watchlistId']);
  assert.equal(summary.changes, 2);
  assert.equal(summary.status, 'complete');
  assert.doesNotMatch(JSON.stringify(summary), /alpha\.example|beta\.example|registrar/iu);
  assert.equal(required(h.deliveries.at(-1)).message.kind, 'tick', 'the follow-up tick is still published');
});

test('a completed run without changes does not report a summary', async () => {
  const summaries: unknown[] = [];
  const h = await harness({ lookup: async () => { throw new Error('upstream unavailable'); }, onRunCompleted: (summary) => { summaries.push(summary); } });
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'partial');
  assert.deepEqual(summaries, []);
});

test('scheduled runs alert only for comparable nameserver changes after persisted reloads', async () => {
  const domain = 'alpha.example';
  const servers = Array.from({ length: 13 }, (_, i) => 'ns-' + i + '.example');
  for (const initial of [servers, [...servers].reverse()]) {
    const summaries: number[] = [];
    let nameservers = initial;
    const h = await harness({
      lookup: async () => ({ availability: { state: 'registered', nameservers } }),
      onRunCompleted: summary => { summaries.push(summary.changes); },
    });
    const first = scheduledLookupResult({ domain }, { availability: { state: 'registered', nameservers } });
    assert.equal(first.nameservers.length, 12);
    await h.seed([createScheduledWatchlist({
      id: 'watchlist-00000001', name: 'Priority domains', intervalHours: 24,
      now: new Date(START).toISOString(), entry: { results: [first] },
    })]);
    const run = async (next: string[]) => {
      nameservers = next;
      assert.equal(await h.dispatcher.tick(), 'queued');
      assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
      h.advance(24 * 60 * 60 * 1000);
      return required(required((await h.repository.read()).watchlists[0]).entry.history.at(-1));
    };
    assert.equal((await run([...initial].reverse())).changeCount, 0);
    assert.equal((await run(['old.example'])).changeCount, 0);
    assert.deepEqual(summaries, []);
    const changed = await run(['new.example']);
    assert.equal(changed.changes[0]?.field, 'nameservers');
    assert.equal(changed.changes[0]?.kind, 'infrastructure_changed');
    assert.deepEqual(summaries, [1]);
  }
});

test('duplicate cursors resume current progress and expired leases can be reclaimed', async () => {
  const h = await harness();
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  const first = required(h.deliveries.at(-1)).message;
  assert.equal(first.kind, 'continue');
  assert.equal(await h.dispatcher.continue(first), 'continue');
  assert.equal(await h.dispatcher.continue(first), 'resumed');
  const resumed = required(h.deliveries.at(-1)).message;
  assert.equal(resumed.kind, 'continue');
  assert.equal(resumed.cursor, 1);

  await h.repository.update((state) => {
    required(state.activeRun).lease = {
      token: 'lease-token-00001',
      cursor: 1,
      expiresAt: new Date(START + SCHEDULED_MONITOR_LEASE_MS).toISOString(),
    };
    return { state, result: null };
  });
  h.advance(SCHEDULED_MONITOR_LEASE_MS + 1);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
});

test('a stale partial run retains prior evidence, backs off, and allows another due list to start', async () => {
  const h = await harness();
  const first = scheduledWatchlist({
    id: 'watchlist-00000001',
    name: 'First',
  });
  const second = scheduledWatchlist({
    id: 'watchlist-00000002',
    name: 'Second',
  });
  await h.seed([first, second]);
  await h.dispatcher.tick();
  await h.repository.update((state) => {
    const activeRun = required(state.activeRun);
    activeRun.cursor = 1;
    activeRun.results = [scheduledLookupResult(
      { domain: 'alpha.example' },
      { availability: { state: 'registered' } },
    )];
    activeRun.updatedAt = new Date(START).toISOString();
    return { state, result: null };
  });
  h.advance(SCHEDULED_MONITOR_STALE_RUN_MS);
  assert.equal(await h.dispatcher.tick(), 'queued');
  const state = await h.repository.read();
  const expired = required(state.watchlists.find((item) => item.id === first.id));
  assert.equal(expired.status, 'partial');
  assert.ok(expired.lastError);
  assert.match(expired.lastError, /expired after 1 of 2/i);
  assert.equal(expired.nextRunAt, '2026-07-16T11:00:00.000Z');
  assert.equal(required(state.activeRun).watchlistId, second.id);
});

test('a revision change during lookup supersedes stale work without applying its result', async () => {
  let resolveLookup: (value: unknown) => void = () => {};
  let started: () => void = () => {};
  const lookupStarted = new Promise<void>((resolve) => { started = resolve; });
  const lookupResult = new Promise<unknown>((resolve) => { resolveLookup = resolve; });
  const h = await harness({
    lookup: async () => {
      started();
      return lookupResult;
    },
  });
  await h.seed([scheduledWatchlist({ domains: ['alpha.example'] })]);
  await h.dispatcher.tick();
  const continuation = h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  await lookupStarted;
  await h.repository.update((state) => {
    const watchlist = required(state.watchlists[0]);
    watchlist.revision += 1;
    watchlist.updatedAt = '2026-07-16T08:01:00.000Z';
    return { state, result: null };
  });
  resolveLookup({ availability: { state: 'registered' } });
  assert.equal(await continuation, 'superseded');
  const state = await h.repository.read();
  assert.equal(state.activeRun, null);
  const watchlist = required(state.watchlists[0]);
  assert.equal(watchlist.lastRunAt, null);
  assert.equal(watchlist.entry.results[0]?.availability, 'available');
});

test('queue publication failure leaves a resumable opaque run', async () => {
  let fail = true;
  const published: ScheduledMonitorDelivery[] = [];
  const h = await harness({
    enqueue: async (message) => {
      if (fail) throw new Error('queue unavailable');
      published.push(structuredClone(message));
    },
  });
  await h.seed([scheduledWatchlist()]);
  await assert.rejects(h.dispatcher.tick(), /queue unavailable/i);
  const stranded = await h.repository.read();
  assert.ok(stranded.activeRun);
  assert.equal(stranded.activeRun.cursor, 0);

  fail = false;
  assert.equal(await h.dispatcher.tick(), 'queued');
  assert.deepEqual(published[0], scheduledMonitorContinueDelivery(required(stranded.activeRun).id, 0));
});

test('a continuation publication failure retains the completed cursor for the next tick', async () => {
  let publications = 0;
  const h = await harness({
    enqueue: async () => {
      publications += 1;
      if (publications === 2) throw new Error('queue unavailable');
    },
  });
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  const first = scheduledMonitorContinueDelivery(required((await h.repository.read()).activeRun).id, 0);
  assert.ok(first);
  await assert.rejects(h.dispatcher.continue(first), /queue unavailable/i);
  const progressed = await h.repository.read();
  assert.equal(required(progressed.activeRun).cursor, 1);
  assert.equal(required(progressed.activeRun).lease, null);
  assert.equal(await h.dispatcher.tick(), 'queued');
  assert.equal(publications, 3);
});

test('invalid messages are ignored without touching encrypted state', async () => {
  const h = await harness();
  await h.seed([scheduledWatchlist()]);
  const writes = h.rawStore.writeCalls;
  assert.equal(await h.dispatcher.process({ kind: 'continue', runId: 'bad', cursor: 0 }), 'ignored');
  assert.equal(await h.dispatcher.process({ ...scheduledMonitorTickDelivery(), extra: true }), 'ignored');
  assert.equal(h.rawStore.writeCalls, writes);
});

test('process accepts the strict tick envelope and delegates into the dispatcher', async () => {
  const h = await harness();
  await h.seed([scheduledWatchlist()]);
  assert.equal(await h.dispatcher.process(scheduledMonitorTickDelivery()), 'queued');
  assert.equal(required(h.deliveries[0]).message.kind, 'continue');
});

test('scheduled result projection retains only compact registration evidence within its byte cap', () => {
  const result = scheduledLookupResult({ domain: 'alpha.example' }, {
    availability: {
      state: 'registered',
      registrar: { name: 'R'.repeat(500), private: 'drop me' },
      nameservers: Array.from({ length: 20 }, (_, index) => `NS${index}.EXAMPLE.`),
      createdDate: '2026-01-01',
      rawRdap: { secret: true },
    },
    diagnostics: { secret: true },
    rdap: { raw: true },
  });
  assert.ok(result.registrarName);
  assert.equal(result.registrarName.length, 300);
  assert.equal(result.nameservers.length, 12);
  assert.equal(result.rawRdap, undefined);
  assert.equal(result.diagnostics, undefined);
  assert.ok(new TextEncoder().encode(JSON.stringify(result)).byteLength <= MAX_SCHEDULED_RESULT_BYTES);
  const maximumRunSources = new TextEncoder().encode(JSON.stringify({
    sources: Array.from({ length: 100 }, () => ({ domain: 'd'.repeat(253) })),
  })).byteLength;
  assert.ok(
    MAX_SCHEDULED_MONITOR_STATIC_BYTES
      + (MAX_SCHEDULED_RESULT_BYTES * 100)
      + maximumRunSources
      < MAX_SCHEDULED_MONITOR_STORE_BYTES,
  );
  assert.throws(() => scheduledLookupResult({ domain: 'not valid' }, {}), /source is invalid/i);
});

test('scheduled result projection keeps the established registry date fields in every mode', () => {
  // A separately normalised date must not replace a retained baseline's source field.
  const availability = { state: 'registered', createdDate: 'Before 1995', createdDateIso: '1994-01-01T00:00:00.000Z',
    expiryDate: '2027-02-03T00:00:00Z', expiryDateIso: '2027-02-04T00:00:00.000Z' };
  for (const mode of ['fast', 'deep'] as const) {
    const result = scheduledLookupResult({ domain: 'alpha.example' }, { availability }, mode);
    assert.equal(result.createdDate, null);
    assert.equal(result.expiryDate, '2027-02-03');
  }
});

test('constructor rejects incomplete execution contracts and invalid generated identifiers', async () => {
  // @ts-expect-error Runtime validation must reject incomplete dependencies.
  assert.throws(() => new ScheduledMonitorDispatcher({}), /repository is required/i);
  const h = await harness();
  const invalid = new ScheduledMonitorDispatcher({
    repository: h.repository,
    lookup: async () => ({}),
    enqueue: async () => {},
    now: () => START,
    randomUUID: () => 'short',
  });
  await h.seed([scheduledWatchlist()]);
  await assert.rejects(invalid.tick(), /identifier source returned an invalid value/i);
});
