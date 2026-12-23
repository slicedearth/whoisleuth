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
import { createScheduledMonitorManager } from '../lib/scheduled-monitor-management.mts';
import { fetchScheduledMonitoring, mutateScheduledMonitoring } from '../frontend/src/lib/scheduled-monitoring.ts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { applyReviewedHostedWatchlistRestore, applyReviewedWatchlistUpdate, planHostedWatchlistRestore, planWatchlistUpdate } from '../packages/workspace/watchlist-store.mts';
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
    updatedAt: new Date(START - 60_000).toISOString(),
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

test('a limited scheduled publication cannot supply a baseline registrar or delegation', () => {
  const availability = { state: 'registered', nameservers: ['ns.example'], registrar: { name: 'Partial registrar' } };
  const result = scheduledLookupResult({ domain: 'alpha.example' }, { availability, diagnostics: {
    rdap: { status: 'success', truncated: true }, availability: { status: 'complete' },
  } });
  assert.equal(result.registrarName, null);
  assert.deepEqual(result.nameservers, []);
});

test('a scheduled registration is qualified by the source that supplied it, and a switch of source raises no alert', async () => {
  const response = (source: string | undefined, registrar: string, states: Readonly<{ rdap: string; whois: string }>) => ({
    availability: { state: 'registered', ...(source ? { source } : {}), registrar: { name: registrar }, nameservers: ['ns.' + registrar.toLowerCase() + '.example'] },
    diagnostics: { rdap: { status: states.rdap }, whois: { status: states.whois }, availability: { status: 'complete' } },
  });
  const whoisOnly = { rdap: 'unsupported', whois: 'complete' }, rdapOnly = { rdap: 'complete', whois: 'skipped' };
  for (const [source, states, usable] of [
    ['whois', whoisOnly, true], ['rdap', rdapOnly, true],
    ['whois', { rdap: 'complete', whois: 'partial' }, false], ['rdap', { rdap: 'partial', whois: 'complete' }, false],
    // The bounded DNS fallback reports a live delegation, not a registration publication.
    ['dns', rdapOnly, false], [undefined, rdapOnly, true], [undefined, { rdap: 'complete', whois: 'partial' }, false],
  ] as const) {
    const result = scheduledLookupResult({ domain: 'alpha.example' }, response(source, 'One', states));
    assert.deepEqual([result.registrarName, result.nameservers, result.registrationSource],
      usable ? ['One', ['ns.one.example'], source] : [null, [], undefined], JSON.stringify([source, states]));
  }

  const summaries: number[] = [];
  let answer = response('whois', 'One', whoisOnly);
  const h = await harness({ lookup: async () => answer, onRunCompleted: summary => { summaries.push(summary.changes); } });
  await h.seed([createScheduledWatchlist({ id: 'watchlist-00000001', name: 'Priority domains', intervalHours: 24, now: new Date(START).toISOString(),
    entry: { results: [scheduledLookupResult({ domain: 'alpha.example' }, answer)] } })]);
  const run = async (next: typeof answer) => {
    answer = next;
    assert.equal(await h.dispatcher.tick(), 'queued');
    assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
    h.advance(24 * 60 * 60 * 1000);
    const { entry } = required((await h.repository.read()).watchlists[0]);
    return { changes: required(entry.history.at(-1)).changes.map(change => change.field), baseline: required(entry.baseline[0]) };
  };
  const switched = await run(response('rdap', 'Two', rdapOnly));
  assert.deepEqual(switched.changes, []);
  assert.deepEqual([switched.baseline.registrarName, switched.baseline.registrationSource], ['One', 'whois']);
  assert.deepEqual((await run(response('whois', 'Three', { rdap: 'complete', whois: 'partial' }))).changes, []);
  assert.deepEqual(summaries, []);
  const changed = await run(response('whois', 'Three', whoisOnly));
  assert.deepEqual([changed.changes.sort(), changed.baseline.registrarName], [['nameservers', 'registrarName'], 'Three']);
  assert.deepEqual(summaries, [2]);
});

test('scheduled members keep their own check times through hosted storage and a local restore', async () => {
  const at = (hours: number) => new Date(START + hours * 60 * 60 * 1000).toISOString();
  const row = { scanDepth: 'fast' as const, availability: 'available' };
  const seeded = createScheduledWatchlist({ id: 'watchlist-00000001', name: 'Priority domains', intervalHours: 24, now: at(0), entry: {
    results: [{ ...row, domain: 'alpha.example', observedAt: at(-1) }, { ...row, domain: 'beta.example', observedAt: at(48) }] } });
  // A time after admission cannot order the checks that follow, so it is not kept.
  assert.deepEqual(seeded.entry.results.map(item => item.observedAt), [at(-1), undefined]);

  const h = await harness();
  await h.seed([seeded]);
  assert.equal(await h.dispatcher.tick(), 'queued');
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'continue');
  h.advance(60_000);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
  const hosted = required((await h.repository.read()).watchlists[0]).entry;
  assert.deepEqual(hosted.results.map(item => item.observedAt), [at(0), at(1 / 60)]);

  const restored = applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', hosted));
  const save = (domain: string, observedAt: string) => applyReviewedWatchlistUpdate(restored,
    planWatchlistUpdate(restored, 'Review', [{ ...row, domain, availability: 'available', observedAt }], 'fast', 'merge'));
  assert.throws(() => save('alpha.example', at(-1)), /newer check/u);
  assert.throws(() => save('beta.example', at(1 / 60)), /same check time/u);
  assert.deepEqual(save('alpha.example', at(1 / 60)).changes.map(change => change.field), ['availability']);
});

test('a scheduled run keeps a later stored check instead of failing or rolling it back', async () => {
  const h = await harness();
  const watchlist = scheduledWatchlist();
  const later = new Date(START + 60 * 60 * 1000).toISOString();
  watchlist.entry.results[0]!.observedAt = later;
  await h.seed([watchlist]);
  assert.equal(await h.dispatcher.tick(), 'queued');
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'continue');
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
  const { entry } = required((await h.repository.read()).watchlists[0]);
  assert.deepEqual(entry.results.map(item => [item.availability, item.observedAt]), [['available', later], ['registered', new Date(START).toISOString()]]);
  assert.deepEqual(required(entry.history.at(-1)).changes.map(change => change.domain), ['beta.example']);
});
test('member times and WHOIS sources survive the hosted API, store, worker, browser client, restore and backup', async () => {
  const at = (hours: number) => new Date(START + hours * 60 * 60 * 1000).toISOString();
  const response = (observedAt: string, rdap: string, whois: string) => ({ observedAt,
    availability: { state: 'registered', source: 'whois', registrar: { name: 'Two' }, nameservers: ['ns.two.example'] },
    diagnostics: { rdap: { status: rdap }, whois: { status: whois }, availability: { status: 'complete' } } });
  // WHOIS supplies both registrations. It answers alpha completely and beta only in part, beside a complete RDAP answer.
  const answers: Record<string, unknown> = { 'alpha.example': response(at(1), 'unsupported', 'complete'), 'beta.example': response(at(1.5), 'complete', 'partial') };
  const h = await harness({ lookup: async domain => answers[domain] });
  const manager = createScheduledMonitorManager({ repository: h.repository, now: () => START, randomUUID: () => 'watchlist-00000001' });
  const api: typeof fetch = async (_input, options) => new Response(JSON.stringify(options?.body
    ? await manager.execute(JSON.parse(String(options.body))) : await manager.read()), { headers: { 'content-type': 'application/json' } });
  type Collection = Parameters<typeof planWatchlistUpdate>[0];
  const row = { scanDepth: 'fast' as const, availability: 'registered', registrarName: 'One', nameservers: ['ns.one.example'], registrationSource: 'whois' as const };
  const save = (current: Collection, rows: Parameters<typeof planWatchlistUpdate>[2]) =>
    applyReviewedWatchlistUpdate(current, planWatchlistUpdate(current, 'Review', rows, 'fast', 'merge'));
  const facts = (entry: { results: readonly { domain: string; observedAt?: string | null; registrarName: string | null; registrationSource?: unknown }[] }) =>
    entry.results.map(item => [item.domain, item.observedAt, item.registrarName, item.registrationSource]);

  const local = save({}, [{ ...row, domain: 'alpha.example', observedAt: at(-3) }, { ...row, domain: 'beta.example', observedAt: at(-2) }]).watchlists;
  const created = await mutateScheduledMonitoring({ action: 'create', name: 'Review', entry: local.Review!, intervalHours: 24 }, api);
  assert.deepEqual(facts(required(created.state.watchlists[0]).entry), [['alpha.example', at(-3), 'One', 'whois'], ['beta.example', at(-2), 'One', 'whois']]);

  h.advance(2 * 60 * 60 * 1000);
  assert.equal(await h.dispatcher.tick(), 'queued');
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'continue');
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
  const hosted = required((await fetchScheduledMonitoring(api)).state.watchlists[0]);
  const expected = [['alpha.example', at(1), 'Two', 'whois'], ['beta.example', at(1.5), null, undefined]];
  assert.deepEqual(facts(hosted.entry), expected);
  // The run ended later than its last observation.
  assert.deepEqual([hosted.lastRunAt, required(hosted.entry.history.at(-1)).checkedAt], [at(2), at(1.5)]);
  assert.deepEqual(new Set(required(hosted.entry.history.at(-1)).changes.map(change => change.domain)), new Set(['alpha.example']));
  assert.deepEqual(hosted.entry.baseline.map(item => [item.registrarName, item.registrationSource]), [['Two', 'whois'], ['One', 'whois']]);

  const restored = applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', hosted.entry));
  const archive = JSON.parse(JSON.stringify(await buildWorkspaceArchive({ watchlists: restored }, { generatedAt: at(3) })));
  const sections = (await previewWorkspaceArchive(archive, {})).sections.filter(section => section.id === 'watchlists');
  const backup = required(mergeReadyWorkspaceArchiveData({}, sections, at(3))[0]).document as Collection;
  assert.deepEqual(backup, restored);
  assert.deepEqual(facts(backup.Review!), expected);
  const later = { ...row, registrarName: 'Three', observedAt: at(1.5) };
  assert.ok(save(backup, [{ ...later, domain: 'alpha.example' }]).changes.some(change => change.field === 'registrarName'));
  assert.throws(() => save(backup, [{ ...later, domain: 'beta.example' }]), /same check time/u);
});

test('a worker dates a member only from its own lookup, never from the end of the run', async () => {
  const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
  for (const [supplied, kept] of [[at(-5), at(-5)], [at(90), at(0)], ['2026-07-15', at(0)], [undefined, at(0)]] as const) {
    const h = await harness({ lookup: async () => ({ observedAt: supplied, availability: { state: 'registered' } }) });
    await h.seed([scheduledWatchlist()]);
    await h.dispatcher.tick();
    assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'continue');
    assert.equal(required((await h.repository.read()).activeRun?.results[0]).observedAt, kept);
  }
  // A result kept by an earlier release has no time of its own, so finishing its run later must not supply one.
  const h = await harness();
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  await h.repository.update(state => {
    delete required(state.activeRun?.results[0]).observedAt;
    return { state, result: null };
  });
  h.advance(60_000);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
  const { entry } = required((await h.repository.read()).watchlists[0]);
  assert.deepEqual(entry.results.map(item => item.observedAt), [undefined, at(1)]);
  assert.equal(required(entry.history.at(-1)).checkedAt, at(1));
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
