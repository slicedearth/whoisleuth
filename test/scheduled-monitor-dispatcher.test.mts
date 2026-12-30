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
  SCHEDULED_MONITOR_RETRY_DELAY_MS,
  SCHEDULED_MONITOR_STALE_RUN_MS,
} from '../frontend/src/lib/analysis/scheduled-monitor-dispatcher.ts';
import {
  assertScheduledMonitorStaticBudget,
  createScheduledWatchlist,
  emptyScheduledMonitorState,
  MAX_SCHEDULED_DOMAINS,
  MAX_SCHEDULED_MONITOR_STATIC_BYTES,
  MAX_SCHEDULED_MONITOR_STORE_BYTES,
  normalizeScheduledMonitorState,
  normalizeScheduledMonitorStateWithRecovery,
  pruneScheduledMonitorHistoryToStaticBudget,
} from '../frontend/src/lib/analysis/scheduled-monitor-model.ts';
import { ScheduledMonitorRepository } from '../lib/scheduled-monitor-repository.mts';
import { MAX_CYCLE_LOOKUPS, runScheduledMonitorCycle } from '../lib/scheduled-monitor-cycle.mts';
import { createScheduledMonitorManager } from '../lib/scheduled-monitor-management.mts';
import { fetchScheduledMonitoring, mutateScheduledMonitoring } from '../frontend/src/lib/scheduled-monitoring.ts';
import { unwrapScheduledMonitorCommand } from '../packages/monitoring/scheduled-monitor-command.mts';
import { scheduledMonitorPublicState } from '../packages/monitoring/scheduled-monitor-protocol.mts';
import { buildWorkspaceArchive, mergeReadyWorkspaceArchiveData, previewWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { applyReviewedHostedWatchlistRestore, applyReviewedWatchlistUpdate, planHostedWatchlistRestore, planWatchlistUpdate, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { projectWatchlistReviews } from '../packages/monitoring/watchlist-context-review.mts';
import { appendWatchlistScan, keepsStoredMember, MAX_WATCHLIST_HISTORY_EVENTS, normalizeWatchlistEntry, projectWatchlistDomainHistory, watchlistOutstanding, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { outstandingForReview, outstandingReviewToken } from '../packages/workspace/watchlist-outstanding.mts';
import { MAX_SCHEDULED_MONITOR_OUTSTANDING_BYTES } from '../packages/contracts/monitoring-portability.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { buildAnalystReviewInbox } from '../frontend/src/lib/analysis/analyst-review-inbox.ts';
import { buildComparisonLedgerDetails, buildComparisonLedgerIndex } from '../frontend/src/lib/analysis/comparison-ledger.ts';
import { buildRetainedEvidenceTimeline } from '../frontend/src/lib/analysis/retained-evidence-timeline.ts';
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
const watched = (collection: WatchlistCollection) => ({ collection, reviews: projectWatchlistReviews(collection, new Date(START).toISOString()) });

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
  onLookupSettled,
  watchlistModes,
}: Partial<Pick<ScheduledMonitorDispatcherOptions, 'lookup' | 'enqueue' | 'onRunCompleted' | 'onLookupSettled' | 'watchlistModes'>> = {}) {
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
  const worker = () => new ScheduledMonitorDispatcher({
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
    ...(onLookupSettled ? { onLookupSettled } : {}),
    ...(watchlistModes ? { watchlistModes } : {}),
  });
  return {
    dispatcher: worker(),
    /** Another dispatcher that shares only the stored state, as a separate delivery would. */
    worker,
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

test('a scheduled Deep check takes no mail flag or score from DNS answers without a usable time', () => {
  const query = { status: 'success', detail: 'records' };
  const read = (clock: Readonly<Record<string, unknown>>) => scheduledLookupResult({ domain: 'alpha.example' }, { availability: {
    state: 'registered', hasMx: true, hasSpf: true, hasDmarc: true,
    dns: { source: 'dns', truncated: false, diagnostics: { mx: query, spf: query, dmarc: query },
      records: { mx: [{ priority: 10, exchange: 'mx.alpha.example' }], spf: ['v=spf1 -all'], dmarc: ['v=DMARC1; p=none'] }, ...clock },
  } }, 'deep');
  const kept = ({ hasMx, hasSpf, hasDmarc, riskScore }: ReturnType<typeof read>) => [hasMx, hasSpf, hasDmarc, riskScore];
  assert.deepEqual(kept(read({ status: 'success', complete: true, observedAt: '2026-10-01T00:00:00.000Z' })), [true, true, true, null]);
  assert.deepEqual(kept(read({ status: 'partial', complete: false, observedAt: null })), [null, null, null, null]);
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
  assert.deepEqual(changed.baseline.registrationAlternates?.registrarName, { source: 'rdap', value: 'Two' });
  const resumed = await run(response('rdap', 'Four', rdapOnly));
  assert.deepEqual(resumed.changes.sort(), ['nameservers', 'registrarName']);
  assert.deepEqual(summaries, [2, 2]);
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
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'partial');
  const { entry } = required((await h.repository.read()).watchlists[0]);
  assert.deepEqual(entry.results.map(item => [item.availability, item.observedAt]), [['available', later], ['registered', new Date(START).toISOString()]]);
  assert.deepEqual(required(entry.history.at(-1)).changes.map(change => change.domain), ['beta.example']);
});

test('a scheduled run counts and dates only the members it accepted', async () => {
  const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
  type Answer = readonly [registrar: string, minutes: number] | null;
  const answers = new Map<string, Answer>();
  const settled: boolean[] = [], summaries: Array<{ status: string; changes: number }> = [];
  const h = await harness({
    lookup: async domain => {
      const answer = answers.get(domain);
      if (!answer) throw new Error('upstream unavailable');
      return { observedAt: at(answer[1]), availability: { state: 'registered', source: 'rdap', registrar: { name: answer[0] } },
        diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } } };
    },
    onRunCompleted: ({ status, changes }) => { summaries.push({ status, changes }); },
    onLookupSettled: ok => { settled.push(ok); },
  });
  const run = async (alpha: Answer, beta: Answer) => {
    answers.set('alpha.example', alpha).set('beta.example', beta);
    settled.length = summaries.length = 0;
    const before = required((await h.repository.read()).watchlists[0]).entry;
    assert.equal(await h.dispatcher.tick(), 'queued');
    assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'continue');
    const outcome = await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
    const record = required((await h.repository.read()).watchlists[0]);
    const event = record.entry.history.length > before.history.length ? required(record.entry.history.at(-1)) : null;
    const result = { outcome, status: record.status, error: record.lastError, settled: [...settled], summaries: [...summaries],
      updatedAt: record.entry.updatedAt, members: record.entry.results.map(row => [row.registrarName, row.observedAt]),
      event: event && [event.checkedAt, event.conclusiveCount, event.resultCount, event.changes.map(change => change.domain)], entry: record.entry };
    h.advance(24 * 60 * 60 * 1000);
    return result;
  };
  const stored = scheduledWatchlist();
  stored.entry = appendWatchlistScan(null, [['alpha.example', -2], ['beta.example', -8]].map(([domain, minutes]) => ({
    domain, scanDepth: 'fast', availability: 'registered', registrarName: 'First', registrationSource: 'rdap', observedAt: at(Number(minutes)), mutationTypes: ['substitution'],
  })), { mode: 'fast' }).entry;
  await h.seed([stored]);

  // Alpha's check is older than the stored one. Beta's is newer, although it is older than the list's latest check.
  const mixed = await run(['Stale', -6], ['Second', -4]);
  assert.deepEqual([mixed.outcome, mixed.status, mixed.settled, mixed.summaries], ['partial', 'partial', [false, true], [{ status: 'partial', changes: 1 }]]);
  assert.match(required(mixed.error), /^1 of 2 /u);
  assert.deepEqual([mixed.updatedAt, mixed.members], [at(-2), [['First', at(-2)], ['Second', at(-4)]]]);
  assert.deepEqual(mixed.event, [at(-4), 1, 2, ['beta.example']]);

  // The history, the timeline and the comparison ledger all show the same limited check, in the order of the check times.
  const watchlists = applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', mixed.entry));
  const view = required(projectWatchlistDomainHistory(mixed.entry, 'beta.example'));
  assert.deepEqual([view.watchlistFirstCheckedAt, view.watchlistLastCheckedAt], [at(-4), at(-2)]);
  assert.equal(required(buildRetainedEvidenceTimeline({ watchlists }).items.find(item => item.observedAt === at(-4))).completeness, 'partial');
  const index = buildComparisonLedgerIndex({ watchlists });
  const limited = index.items.filter(item => item.later.observedAt === at(-4));
  assert.deepEqual([limited.map(item => item.completeness), index.omissions.duplicateRecords], [['partial'], 0]);
  assert.deepEqual(buildComparisonLedgerDetails({ watchlists }, { itemIds: limited.map(item => item.id) }).rows.map(row => [row.entityId, row.completeness]), [['beta.example', 'partial']]);

  const inbox = (saved: typeof watchlists) => required(buildAnalystReviewInbox({ watchlists: watched(saved) }, at(0)).items.find(item => item.kind === 'watchlist_change'));
  assert.deepEqual([inbox(watchlists).completeness, inbox(watchlists).observedAt], ['partial', at(-4)]);
  assert.match(inbox(watchlists).detail, /^Registration: 1 of 2 conclusive/u);

  // An identical answer is a repeat, not a retained member. It adds no event and leaves the clock alone.
  const repeated = await run(['First', -2], ['Second', -4]);
  assert.deepEqual([repeated.outcome, repeated.error, repeated.settled, repeated.summaries, repeated.event], ['complete', null, [true, true], [], null]);
  assert.deepEqual([repeated.updatedAt, repeated.members], [mixed.updatedAt, mixed.members]);

  const refused = await run(['Stale', -6], ['Stale', -4]);
  assert.deepEqual([refused.outcome, refused.status, refused.settled, refused.summaries, refused.event], ['partial', 'partial', [false, false], [], null]);
  assert.match(required(refused.error), /^2 of 2 /u);
  assert.deepEqual([refused.updatedAt, refused.members, refused.entry.history], [mixed.updatedAt, mixed.members, mixed.entry.history]);

  // A failed lookup and a retained member are counted once each.
  const failed = await run(['Stale', -6], null);
  assert.match(required(failed.error), /^2 of 2 /u);
  assert.deepEqual([failed.outcome, failed.settled, failed.event?.slice(1)], ['partial', [false, false], [0, 2, []]]);
  assert.deepEqual(failed.members[0], ['First', at(-2)]);

  const later = await run(['Third', 5 * 24 * 60 - 1], ['Second', 5 * 24 * 60 - 2]);
  assert.deepEqual([later.outcome, later.status, later.error, later.settled], ['complete', 'complete', null, [true, true]]);
  assert.deepEqual(later.members.map(([name]) => name), ['Third', 'Second']);
  assert.equal(inbox(applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', later.entry))).completeness, 'complete');
});

test('a run and its history tell an exact repeat from a conflict at the same time, whichever delivery it arrives in', async () => {
  const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
  const domains = ['alpha.example', 'beta.example'] as const;
  for (const mode of ['fast', 'deep'] as const) for (const tied of domains) for (const [registrar, kept] of [['First', false], ['Other', true]] as const) {
    const label = `${mode} ${tied} ${registrar}`;
    const response = (name: string, minutes: number) => ({ observedAt: at(minutes), availability: { state: 'registered', source: 'rdap', registrar: { name },
      ...(mode === 'deep' ? { webCollectionQuality: capturedWebCollectionQuality('complete', 'not_collected'), hasMx: true, hasPasswordField: false, hasExternalPasswordForm: false } : {}) },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } } });
    const settled: boolean[] = [], completed: string[] = [];
    const h = await harness({ watchlistModes: new Map([['watchlist-00000001', mode]]), onLookupSettled: ok => { settled.push(ok); }, onRunCompleted: ({ status }) => { completed.push(status); },
      lookup: async domain => domain === tied ? response(registrar, -2) : response('Second', -4) });
    const watchlist = scheduledWatchlist();
    // One member is checked again at its stored time. The other has a newer check that is still older than the first one.
    watchlist.entry = appendWatchlistScan(null, domains.map(domain => ({
      ...scheduledLookupResult({ domain }, response('First', domain === tied ? -2 : -8), mode), mutationTypes: ['substitution'],
    })), { mode }).entry;
    await h.seed([watchlist]);

    // The hosted row omits a field that the browser row records as unknown. That is not different evidence.
    const stored = required((await h.repository.read()).watchlists[0]).entry;
    assert.equal(Object.hasOwn(required(stored.results[0]), 'hasExternalPasswordForm'), false);
    const submitted = { ...scheduledLookupResult({ domain: tied }, response(registrar, -2), mode), mutationTypes: ['substitution'] };
    assert.deepEqual([stored, normalizeWatchlistEntry(stored)].map(entry => keepsStoredMember(entry, submitted, at(0))), [kept, kept], label);

    assert.equal(await h.worker().tick(), 'queued');
    assert.equal(await h.worker().continue(required(h.deliveries.at(-1)).message), 'continue');
    assert.equal(required((await h.repository.read()).activeRun).errorCount, kept && tied === domains[0] ? 1 : 0, label);
    const status = kept ? 'partial' : 'complete';
    assert.equal(await h.worker().continue(required(h.deliveries.at(-1)).message), status, label);
    const record = required((await h.repository.read()).watchlists[0]);
    assert.deepEqual([record.status, completed, settled], [status, [status], domains.map(domain => domain !== tied || !kept)], label);
    assert.equal(record.lastError?.startsWith('1 of 2 ') ?? false, kept, label);
    assert.deepEqual(record.entry.results.map(row => [row.domain === tied, row.registrarName, row.observedAt]), domains.map(domain => domain === tied ? [true, 'First', at(-2)] : [false, 'Second', at(-4)]));
    const event = required(record.entry.history.at(-1));
    assert.deepEqual([event.conclusiveCount, event.resultCount, event.changes.map(change => change.domain === tied)], [kept ? 1 : 2, 2, [false]], label);
    const watchlists = applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', record.entry));
    const changes = buildAnalystReviewInbox({ watchlists: watched(watchlists) }, at(0)).items.filter(item => item.kind === 'watchlist_change');
    const member = required(changes.find(item => item.watchlistReview));
    assert.equal(member.caseDomain, domains.find(domain => domain !== tied), label);
    assert.equal(member.completeness, 'complete', label);
    assert.equal(changes.find(item => !item.caseDomain)?.completeness, kept || mode === 'deep' ? 'partial' : undefined, label);
    const check = required(buildComparisonLedgerIndex({ watchlists }).items.find(item => item.later.observedAt === event.checkedAt));
    // The missing favicon limits each accepted Deep comparison, independently of a successful run.
    assert.equal(check.completeness, mode === 'deep' ? 'partial' : status, label);
    if (mode === 'deep') {
      assert.equal(event.webComparisonLimitedCount, kept ? 1 : 2, label);
      assert.match(check.limitations.join(' '), /Web comparison: [12] limited/u, label);
    }
  }
});

test('a Deep check that the run counts as limited is not a conclusive check in its history event', async () => {
  const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
  const day = 24 * 60;
  type Page = 'complete' | 'partial';
  type Answer = readonly [registrar: string, minutes: number, page: Page] | null;
  const response = ([name, minutes, page]: NonNullable<Answer>) => ({ observedAt: at(minutes), availability: { state: 'registered', source: 'rdap', registrar: { name },
    webCollectionQuality: capturedWebCollectionQuality(page, 'complete'), hasMx: true, hasPasswordField: false },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } } });
  const domains = ['alpha.example', 'beta.example'] as const;
  const answers = new Map<string, Answer>();
  const h = await harness({ watchlistModes: new Map([['watchlist-00000001', 'deep']]), lookup: async domain => {
    const answer = answers.get(domain);
    if (!answer) throw new Error('upstream unavailable');
    return response(answer);
  } });
  const watchlist = scheduledWatchlist();
  const baseline = domains.map(domain => ({ ...scheduledLookupResult({ domain }, response(['First', -8, 'complete']), 'deep'), mutationTypes: ['substitution'] }));
  watchlist.entry = appendWatchlistScan(null, baseline, { mode: 'deep' }).entry;
  await h.seed([watchlist]);
  const run = async (...next: [Answer, Answer]) => {
    domains.forEach((domain, index) => answers.set(domain, next[index] ?? null));
    await h.dispatcher.tick();
    await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
    await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
    const { entry, status, lastError } = required((await h.repository.read()).watchlists[0]);
    h.advance(day * 60_000);
    const event = required(entry.history.at(-1));
    const watchlists = applyReviewedHostedWatchlistRestore({}, planHostedWatchlistRestore({}, 'Review', entry));
    const inbox = required(buildAnalystReviewInbox({ watchlists: watched(watchlists) }, at(0)).items.find(item => item.kind === 'watchlist_change'));
    return { entry, event, status, limited: Number(lastError?.split(' ')[0] ?? 0), detail: inbox.detail, readers: [
      inbox.completeness,
      required(buildRetainedEvidenceTimeline({ watchlists }).items.find(item => item.observedAt === event.checkedAt)).completeness,
      required(buildComparisonLedgerIndex({ watchlists }).items.find(item => item.later.observedAt === event.checkedAt)).completeness,
    ] };
  };

  // One page was only partly collected. Its registration is still known, so the registrar and its change are kept.
  const mixed = await run(['Second', -2, 'partial'], ['Second', -1, 'complete']);
  assert.deepEqual([mixed.status, mixed.limited, mixed.event.conclusiveCount, mixed.event.resultCount], ['partial', 1, 2, 2]);
  assert.deepEqual(mixed.event.changes.map(change => [change.domain, change.field, change.after]), domains.map(domain => [domain, 'registrarName', 'Second']));
  assert.deepEqual(mixed.entry.results.map(row => [row.availability, row.registrarName]), domains.map(() => ['registered', 'Second']));
  assert.equal(mixed.event.webComparisonLimitedCount, 1);
  assert.deepEqual(mixed.readers, ['partial', 'partial', 'partial']);
  assert.match(mixed.detail, /^Registration: 2 of 2 conclusive/u);

  // Repeating the same limited answers adds no event and leaves the earlier one as it was.
  const repeated = await run(['Second', -2, 'partial'], ['Second', -1, 'complete']);
  assert.deepEqual([repeated.status, repeated.limited, repeated.entry.history], ['partial', 1, mixed.entry.history]);

  // A kept or failed member beside a limited page is one limited member each, not two.
  const stale = await run(['Stale', -5, 'partial'], ['Third', 2 * day, 'complete']);
  assert.deepEqual([stale.limited, stale.event.conclusiveCount], [1, 1]);
  const failed = await run(null, ['Fourth', 3 * day, 'partial']);
  assert.deepEqual([failed.limited, failed.event.conclusiveCount, failed.event.changes.map(change => change.after)], [2, 1, ['Fourth']]);

  const complete = await run(['Fifth', 4 * day, 'complete'], ['Fifth', 4 * day, 'complete']);
  assert.deepEqual([complete.status, complete.limited, complete.event.conclusiveCount, complete.event.resultCount], ['complete', 0, 2, 2]);
  assert.equal(complete.event.webComparisonLimitedCount, 0);
  assert.deepEqual(complete.readers, ['complete', 'complete', 'complete']);
  assert.deepEqual(complete.entry.history.slice(0, mixed.entry.history.length), mixed.entry.history);

  // The same rows saved outside a schedule keep the count that ordinary watchlists have always used.
  const rows = domains.map(domain => ({ ...scheduledLookupResult({ domain }, response(['Second', -2, 'partial']), 'deep'), mutationTypes: ['substitution'] }));
  assert.equal(required(appendWatchlistScan(watchlist.entry, rows, { mode: 'deep' }).entry.history.at(-1)).conclusiveCount, 2);
});

test('a lookup that is both inconclusive and older than the stored check is counted once', async () => {
  const settled: boolean[] = [];
  const h = await harness({ lookup: async domain => ({ observedAt: new Date(START - (domain === 'alpha.example' ? 5 : 1) * 60_000).toISOString(),
    availability: { state: domain === 'alpha.example' ? 'unknown' : 'registered' } }), onLookupSettled: ok => { settled.push(ok); } });
  const watchlist = scheduledWatchlist();
  for (const row of watchlist.entry.results) row.observedAt = new Date(START - 2 * 60_000).toISOString();
  await h.seed([watchlist]);
  await h.dispatcher.tick();
  await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  assert.equal(required((await h.repository.read()).activeRun).errorCount, 1);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'partial');
  assert.match(required(required((await h.repository.read()).watchlists[0]).lastError), /^1 of 2 /u);
  assert.deepEqual(settled, [false, true]);
});

test('a retained member stays limited when the oldest history is pruned to keep the run within its bound', async () => {
  const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
  const h = await harness({ lookup: async domain => ({ observedAt: at(domain === 'alpha.example' ? -6 : -1), availability: { state: 'registered' } }) });
  const watchlist = scheduledWatchlist();
  let entry: ReturnType<typeof appendWatchlistScan>['entry'] | null = null;
  for (let step = 0; step < MAX_WATCHLIST_HISTORY_EVENTS; step++) {
    entry = appendWatchlistScan(entry, watchlist.entry.results.map(row => ({ ...row, observedAt: at(step - MAX_WATCHLIST_HISTORY_EVENTS - 1) })), { mode: 'fast' }).entry;
  }
  watchlist.entry = required(entry);
  await h.seed([watchlist]);
  const stored = required((await h.repository.read()).watchlists[0]).entry.history;
  await h.dispatcher.tick();
  await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'partial');
  const { entry: kept } = required((await h.repository.read()).watchlists[0]);
  assert.deepEqual(kept.history.slice(0, -1), stored.slice(1));
  const event = required(kept.history.at(-1));
  assert.deepEqual([event.checkedAt, event.conclusiveCount, event.resultCount], [at(-1), 1, 2]);
  assert.deepEqual(kept.results.map(row => row.observedAt), [at(-2), at(-1)]);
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
    ? await manager.execute(unwrapScheduledMonitorCommand(JSON.parse(String(options.body)))) : await manager.read()), { headers: { 'content-type': 'application/json' } });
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
      lookup: async () => ({ availability: { state: 'registered', source: 'rdap', nameservers } }),
      onRunCompleted: summary => { summaries.push(summary.changes); },
    });
    const first = scheduledLookupResult({ domain }, { availability: { state: 'registered', source: 'rdap', nameservers } });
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

test('a scan too large to save backs off without discarding evidence or starving the next list', async () => {
  const h = await harness();
  const domains = Array.from({ length: 8 }, (_, i) => `item-${i}.example`);
  const rich = { state: 'registered', registrar: { name: 'r'.repeat(220) },
    nameservers: Array.from({ length: 12 }, (_, i) => `ns-${i}-${'s'.repeat(40)}.example`) };
  const member = scheduledLookupResult({ domain: 'member.example' }, { availability: rich });
  const fillers = Array.from({ length: 9 }, (_, i) => createScheduledWatchlist({
    id: `watchlist-${String(i + 3).padStart(8, '0')}`, name: `List ${i + 3}`, intervalHours: 24,
    now: new Date(START + 86_400_000).toISOString(),
    entry: { updatedAt: new Date(START).toISOString(), results: Array.from({ length: i < 2 ? 37 : 36 }, (_, j) =>
      ({ ...member, domain: `item-${j}.example` })) },
  }));
  await h.seed([scheduledWatchlist({ domains }),
    scheduledWatchlist({ id: 'watchlist-00000002', name: 'Next', domains: ['next.example'] }), ...fillers]);
  const before = await h.repository.read();
  assert.ok(Buffer.byteLength(JSON.stringify(before)) <= MAX_SCHEDULED_MONITOR_STATIC_BYTES);
  await h.dispatcher.tick();
  await h.repository.update(state => {
    const run = required(state.activeRun);
    run.cursor = 7;
    run.results = run.sources.slice(0, 7).map(source => ({ ...member, domain: source.domain, observedAt: new Date(START).toISOString() }));
    return { state, result: null };
  });
  const lookedUp: string[] = [], settled: boolean[] = [], alerts: string[] = [];
  let id = 0;
  const cycle = await runScheduledMonitorCycle({
    repository: h.repository, now: () => START + 60_000, randomUUID: () => `cycle-run-${String(++id).padStart(8, '0')}`,
    lookup: async domain => {
      lookedUp.push(domain);
      return { availability: domain === 'next.example' ? { state: 'available' } : rich };
    },
    onLookupSettled: ({ ok }) => { settled.push(ok); },
    onRunCompleted: async ({ watchlistId }) => { alerts.push(watchlistId); },
  });
  assert.equal(cycle.status, 'failed');
  assert.deepEqual(lookedUp, ['item-7.example', 'next.example']);
  assert.deepEqual(settled, [false, true]);
  assert.deepEqual(alerts, []);
  const after = await h.repository.read();
  const failed = required(after.watchlists[0]);
  assert.equal(after.activeRun, null);
  assert.equal(failed.status, 'failed');
  assert.match(failed.lastError ?? '', /storage/u);
  assert.equal(failed.nextRunAt, '2026-07-16T09:01:00.000Z');
  assert.equal(failed.lastRunAt, null);
  assert.deepEqual(failed.entry, required(before.watchlists[0]).entry);
  assert.deepEqual(after.watchlists.slice(2), before.watchlists.slice(2));
  assert.equal(after.watchlists[1]?.status, 'complete');
  h.advance(300_000);
  assert.equal(await h.dispatcher.tick(), 'idle');
});

function fullScheduledState(undatedDeadline: boolean) {
  const watchlists = [
    scheduledWatchlist({ domains: ['first.example'] }),
    scheduledWatchlist({ id: 'watchlist-00000002', name: 'Next', domains: ['next.example'] }),
    ...Array.from({ length: 4 }, (_, index) => createScheduledWatchlist({
      id: `watchlist-${String(index + 3).padStart(8, '0')}`, name: `Later ${index}`,
      now: new Date(START + 86_400_000).toISOString(),
      entry: { updatedAt: new Date(START).toISOString(), results: Array.from({ length: MAX_SCHEDULED_DOMAINS }, (_, j) => ({
        domain: `item-${j}.example`, availability: 'registered', registrarName: 'R',
        nameservers: Array.from({ length: 12 }, (_, k) => `ns-${k}-${'s'.repeat(32)}.example`),
      })) },
    })),
  ];
  const state = normalizeScheduledMonitorState({ ...emptyScheduledMonitorState(), watchlists });
  if (undatedDeadline) {
    const old = required(state.watchlists[0]);
    old.createdAt = old.updatedAt = new Date(START - SCHEDULED_MONITOR_RETRY_DELAY_MS).toISOString();
    old.nextRunAt = null;
  }
  // Fill the remaining bytes with valid registrar values. Each occurs twice:
  // in the result and baseline. An odd final byte goes in the name.
  let remaining = MAX_SCHEDULED_MONITOR_STATIC_BYTES - Buffer.byteLength(JSON.stringify(state));
  for (const list of state.watchlists.slice(2)) {
    for (const [index, row] of list.entry.results.entries()) {
      const extra = Math.min(200, Math.floor(remaining / 2));
      row.registrarName = 'R'.repeat(1 + extra);
      required(list.entry.baseline[index]).registrarName = row.registrarName;
      remaining -= extra * 2;
    }
  }
  required(state.watchlists[0]).name += 'x'.repeat(remaining);
  const exact = normalizeScheduledMonitorState(state);
  assert.equal(Buffer.byteLength(JSON.stringify(exact)), MAX_SCHEDULED_MONITOR_STATIC_BYTES);
  return exact;
}

test('new schedules reserve status growth and older full stores can still back off and dispatch another list', async () => {
  for (const full of [fullScheduledState(false), fullScheduledState(true)]) {
    assert.throws(() => assertScheduledMonitorStaticBudget(full), /storage is full/iu);
    for (const expired of [false, true]) {
      const h = await harness();
      await h.seed(full.watchlists);
      await h.dispatcher.tick();
      if (expired) h.advance(SCHEDULED_MONITOR_STALE_RUN_MS);
      else assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'failed');
      assert.equal(await h.dispatcher.tick(), 'queued');
      const saved = await h.repository.read();
      const first = required(saved.watchlists[0]);
      assert.deepEqual(first.entry, required(full.watchlists[0]).entry);
      const elapsed = expired ? SCHEDULED_MONITOR_STALE_RUN_MS : 0;
      const advertised = required(scheduledMonitorPublicState(saved).watchlists[0]);
      assert.equal(Date.parse(required(advertised.nextRunAt)), START + elapsed + SCHEDULED_MONITOR_RETRY_DELAY_MS);
      assert.equal(saved.activeRun?.watchlistId, required(full.watchlists[1]).id);
      const resting = normalizeScheduledMonitorState({ ...saved, activeRun: null });
      assert.ok(Buffer.byteLength(JSON.stringify(resting)) <= MAX_SCHEDULED_MONITOR_STATIC_BYTES);
    }
  }
});

test('a full hosted list can reach its last scheduled cycle without expiring during steady progress', async () => {
  const h = await harness();
  const domains = Array.from({ length: MAX_SCHEDULED_DOMAINS }, (_, index) => `member-${index}.example`);
  await h.seed([scheduledWatchlist({ domains })]);
  await h.dispatcher.tick();
  // Rehearse the final invocation under the hosted five-minute cadence.
  const at = (index: number) => START + Math.floor(index / MAX_CYCLE_LOOKUPS) * 5 * 60_000;
  const cursor = Math.floor((domains.length - 1) / MAX_CYCLE_LOOKUPS) * MAX_CYCLE_LOOKUPS;
  await h.repository.update(state => {
    const run = required(state.activeRun);
    run.cursor = cursor;
    run.results = run.sources.slice(0, cursor).map((source, index) =>
      scheduledLookupResult(source, { availability: { state: 'available' }, observedAt: new Date(at(index)).toISOString() }));
    run.updatedAt = new Date(at(cursor - 1)).toISOString();
    return { state, result: null };
  });
  const checked: string[] = [];
  let id = 0;
  const result = await runScheduledMonitorCycle({
    repository: h.repository, now: () => at(cursor), randomUUID: () => `final-cycle-${String(++id).padStart(8, '0')}`,
    lookup: async domain => { checked.push(domain); return { availability: { state: 'available' } }; },
  });
  assert.equal(result.status, 'complete');
  assert.deepEqual(checked, domains.slice(cursor));
  const saved = required((await h.repository.read()).watchlists[0]);
  assert.equal(saved.lastRunAt, new Date(at(cursor)).toISOString());
  assert.equal(saved.entry.results.filter(row => row.observedAt).length, domains.length);
});

test('a delayed continuation cannot revive a run at its lifetime boundary', async () => {
  const h = await harness();
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  h.advance(SCHEDULED_MONITOR_STALE_RUN_MS);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'superseded');
  assert.equal(h.lookupCalls.length, 0);
  const state = await h.repository.read();
  assert.equal(state.activeRun, null);
  assert.equal(state.watchlists[0]?.status, 'failed');
});

test('claiming another member does not reset the inactivity deadline before its result commits', async () => {
  const h = await harness({
    lookup: async domain => {
      if (domain === 'beta.example') h.advance(1_000);
      return { availability: { state: 'available' } };
    },
  });
  await h.seed([scheduledWatchlist()]);
  await h.dispatcher.tick();
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'continue');
  h.advance(SCHEDULED_MONITOR_STALE_RUN_MS - 1_000);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'superseded');
  const saved = await h.repository.read();
  assert.equal(saved.activeRun, null);
  assert.equal(saved.watchlists[0]?.status, 'partial');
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
    activeRun.lease = {
      cursor: 1,
      token: activeRun.id,
      expiresAt: new Date(START + SCHEDULED_MONITOR_STALE_RUN_MS + 30_000).toISOString(),
    };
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

test('hosted Fast changes outlast event rollover, and one shared review covers only what was shown', async () => {
  const names = ['alpha.example', 'beta.example'];
  let registrar = 'First Registrar', failing = false;
  const h = await harness({ lookup: async () => {
    if (failing) throw new Error('Synthetic outage');
    return { availability: { state: 'registered', source: 'rdap', registrar: { name: registrar }, nameservers: ['ns1.example'] }, diagnostics: { rdap: { status: 'success' } } };
  } });
  const manager = createScheduledMonitorManager({ repository: h.repository, now: () => START, randomUUID: () => 'watchlist-00000001' });
  const api: typeof fetch = async (_input, options) => {
    try {
      return new Response(JSON.stringify(options?.body ? await manager.execute(unwrapScheduledMonitorCommand(JSON.parse(String(options.body)))) : await manager.read()), { headers: { 'content-type': 'application/json' } });
    } catch (error) {
      return new Response(JSON.stringify({ error: (error as Error).message, errorCode: (error as { code: string }).code }), { status: 409, headers: { 'content-type': 'application/json' } });
    }
  };
  await mutateScheduledMonitoring({ action: 'create', name: 'Review', entry: { ...fixtureEntry(names), domainMetadata: [] } as never, intervalHours: 24 }, api);
  const cycle = async () => {
    h.advance(24 * 60 * 60 * 1000);
    assert.equal(await h.dispatcher.tick(), 'queued');
    for (const _name of names) await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  };
  const list = async () => required((await fetchScheduledMonitoring(api)).state.watchlists[0]);
  const waiting = async () => watchlistOutstanding((await list()).entry).members.flatMap(member => outstandingForReview(member, null) ?? []);
  const fields = async () => (await waiting()).map(view => [view.domain, view.changes.map(change => [change.field, change.source, change.before, ...change.steps.map(step => step.value)])]);
  await cycle();
  registrar = 'Second Registrar';
  await cycle();
  const changed = [['registrarName', 'rdap', 'First Registrar', 'Second Registrar']];
  for (let run = 3; run <= 9; run++) await cycle();
  assert.deepEqual((await list()).entry.history.map(event => event.changeCount), [0, 0, 0, 0, 0, 0]);
  assert.equal((await list()).prunedHistoryEvents, 0);
  const all = await fields();
  assert.deepEqual(all.map(([domain, changes]) => [domain, (changes as unknown[]).at(-1)]), names.map(domain => [domain, changed[0]]));

  const shown = await waiting(), reviews = shown.map(view => ({ domain: view.domain, token: outstandingReviewToken(view) }));
  failing = true;
  await cycle();
  assert.deepEqual(await fields(), all, 'an outage neither clears nor adds work');
  failing = false; registrar = 'First Registrar';
  await cycle();
  // The review names the changes that were on screen, so the later reversal stays.
  assert.equal((await mutateScheduledMonitoring({ action: 'review', id: 'watchlist-00000001', reviews }, api)).action, 'reviewed');
  assert.deepEqual((await fields()).map(([, changes]) => changes), names.map(() => [['registrarName', 'rdap', 'Second Registrar', 'First Registrar']]));
  const before = h.rawStore.value;
  for (const invalid of [reviews, [{ domain: 'alpha.example', token: '1.' + '0'.repeat(24) }], [{ domain: 'absent.example', token: reviews[0]!.token }]]) {
    await assert.rejects(mutateScheduledMonitoring({ action: 'review', id: 'watchlist-00000001', reviews: invalid }, api), /no review was recorded/u);
  }
  assert.equal(h.rawStore.value, before, 'a refused review writes nothing');

  // A run in progress keeps its place while someone records a review.
  h.advance(24 * 60 * 60 * 1000);
  await h.dispatcher.tick();
  await h.dispatcher.continue(required(h.deliveries.at(-1)).message);
  await mutateScheduledMonitoring({ action: 'review', id: 'watchlist-00000001', reviews: (await waiting()).map(view => ({ domain: view.domain, token: outstandingReviewToken(view) })) }, api);
  assert.equal(await h.dispatcher.continue(required(h.deliveries.at(-1)).message), 'complete');
  assert.deepEqual(await waiting(), []);

  // New evidence for the same list keeps the work of the domains that remain.
  registrar = 'Third Registrar';
  await cycle();
  assert.equal((await waiting()).length, 2);
  const reviewed = required((await fetchScheduledMonitoring(api)).state.watchlists[0]).contentToken;
  await mutateScheduledMonitoring({ action: 'update', id: 'watchlist-00000001', expectedContent: reviewed, entry: { ...fixtureEntry(['beta.example', 'gamma.example']), domainMetadata: [] } as never }, api);
  assert.deepEqual((await waiting()).map(view => view.domain), ['beta.example']);
});

test('an uploaded list sends none of its own waiting changes, reviews or Brand details', async () => {
  const row = { domain: 'alpha.example', availability: 'registered', registrationSource: 'rdap', scanDepth: 'fast' };
  const saved = appendWatchlistScan(appendWatchlistScan(null, [{ ...row, registrarName: 'First Registrar' }],
    { checkedAt: new Date(START - 2000).toISOString() }).entry, [{ ...row, registrarName: 'Second Registrar' }],
  { checkedAt: new Date(START - 1000).toISOString() }).entry;
  assert.equal(watchlistOutstanding(saved).members.length, 1);
  let body = '';
  const api: typeof fetch = async (_input, options) => { body = String(options?.body); return new Response('{}', { headers: { 'content-type': 'application/json' } }); };
  await assert.rejects(mutateScheduledMonitoring({ action: 'create', name: 'Review', entry: saved, intervalHours: 24 }, api));
  assert.doesNotMatch(body, /outstanding|reviews|domainMetadata/u);
  const created = createScheduledWatchlist({ name: 'Review', entry: saved, id: 'watchlist-00000001', now: new Date(START).toISOString() });
  assert.deepEqual(created.entry.outstanding, { from: null, earlier: 'known', members: [] });
});

test('a full store prunes history first, then shortens changes, and never loses which domains changed', () => {
  const title = 'Account notice for a sample page with a longer heading', at = (check: number) => new Date(START + check * 60_000).toISOString();
  const lists = Array.from({ length: 3 }, (_, list) => {
    const names = Array.from({ length: 100 }, (_, index) => `name-${index}.list-${list}.example`);
    let entry: WatchlistEntry | null = null;
    for (let check = 0; check < 6; check++) {
      entry = appendWatchlistScan(entry, names.map(domain => ({ domain, scanDepth: 'deep', availability: 'registered', observedAt: at(check),
        webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, pageTitle: `${check} ${title}`, faviconHash: String(check).repeat(64), hasMx: check % 2 === 1 })), { mode: 'deep', checkedAt: at(check) }).entry;
    }
    const { domainMetadata: _browserOnly, ...stored } = required(entry);
    return { ...scheduledWatchlist({ id: `watchlist-0000000${list}`, name: `List ${list}`, domains: names }), entry: stored };
  });
  const oversized = { ...emptyScheduledMonitorState(), watchlists: lists };
  const { state, pruned } = pruneScheduledMonitorHistoryToStaticBudget(oversized);
  const outstanding = state.watchlists.map(list => required(list.entry.outstanding));
  assert.ok(pruned > 0);
  assert.ok(Buffer.byteLength(JSON.stringify({ ...state, activeRun: null })) <= MAX_SCHEDULED_MONITOR_STATIC_BYTES);
  assert.ok(outstanding.reduce((total, value) => total + Buffer.byteLength(JSON.stringify(value)), 0) <= MAX_SCHEDULED_MONITOR_OUTSTANDING_BYTES);
  const views = outstanding.flatMap(value => value.members.map(member => required(outstandingForReview(member, null))));
  assert.equal(views.length, 300);
  assert.ok(views.every(view => view.count === 15 && view.lastAt === at(5) && view.fields.length === 3));
  assert.ok(views.some(view => view.shortened));
  assert.deepEqual(normalizeScheduledMonitorStateWithRecovery(JSON.parse(JSON.stringify(state))), { state, recovery: null });

  // An older list has only its history, so its changes are recorded before the first event goes.
  const older = { ...oversized, watchlists: lists.map(list => ({ ...list, entry: { ...list.entry, outstanding: undefined } })) };
  const recovered = pruneScheduledMonitorHistoryToStaticBudget(JSON.parse(JSON.stringify(older)));
  for (const list of recovered.state.watchlists) {
    if (!list.prunedHistoryEvents) continue;
    assert.equal(required(list.entry.outstanding).earlier, 'unknown');
    assert.equal(required(list.entry.outstanding).members.length, 100);
  }
});

test('an unreadable record of waiting changes keeps the evidence and reports the recovery', () => {
  const list = scheduledWatchlist();
  const damaged = { ...emptyScheduledMonitorState(), watchlists: [{ ...list, entry: { ...list.entry, outstanding: { from: null, earlier: 'known', members: 'damaged' } } }] };
  const { state, recovery } = normalizeScheduledMonitorStateWithRecovery(damaged);
  assert.equal(recovery?.categories.normalisedWatchlists, 1);
  assert.deepEqual([state.watchlists[0]?.entry.results.length, state.watchlists[0]?.entry.outstanding], [2, { from: state.watchlists[0]?.entry.history[0]?.checkedAt, earlier: 'unknown', members: [] }]);
});

test('the scheduled change limit clips an event but not the record of which domains changed', () => {
  const names = Array.from({ length: MAX_SCHEDULED_DOMAINS }, (_, index) => `name-${index}.example`);
  const rows = (after: boolean) => names.map(domain => ({ domain, scanDepth: 'fast', availability: 'registered', registrationSource: 'rdap', registrarName: after ? 'Second Registrar' : 'First Registrar',
    nameservers: [after ? 'ns2.example' : 'ns1.example'], expiryDate: after ? '2028-01-01' : '2027-01-01', privacyProtected: after }));
  const list = scheduledWatchlist({ domains: names });
  const first = appendWatchlistScan(list.entry, rows(false), { mode: 'fast', checkedAt: new Date(START + 1000).toISOString() }).entry;
  const second = appendWatchlistScan(first, rows(true).reverse(), { mode: 'fast', checkedAt: new Date(START + 2000).toISOString() });
  assert.equal(second.changes.length, 400);
  const { state } = pruneScheduledMonitorHistoryToStaticBudget({ ...emptyScheduledMonitorState(), watchlists: [{ ...list, entry: second.entry }] });
  const event = required(state.watchlists[0]?.entry.history.at(-1));
  assert.deepEqual([event.changes.length, event.omittedChanges], [100, 300]);
  const latest = required(state.watchlists[0]?.entry.outstanding).members.map(member => [member.domain, required(outstandingForReview(member, null)).changes.filter(change => change.steps.at(-1)!.at === null && change.steps.at(-1)!.recordedBy === event.checkedAt).length]);
  assert.deepEqual(new Map(latest as [string, number][]), new Map(names.map(name => [name, 4])));
});
