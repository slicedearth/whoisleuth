// Provider-neutral scheduled-monitoring dispatcher. Queue and scheduler
// adapters transport only opaque run/cursor messages; lookup work is injected
// and always requested through the existing fast, compact contract.

import { compactDnsLimited, datedDnsMailFlags, settledMailFlags } from '../evidence/dns-query-outcome.mts';
import { registrationProvenance } from '../evidence/registration-nameservers.mts';
import {
  appendWatchlistScan,
  compactWatchlistResults,
  keepsStoredMember,
  type CompactWatchlistRecord,
} from '../workspace/watchlist-history.mts';
import {
  type ScheduledMonitorActiveRun,
  isScheduledMonitorId,
  nextScheduledMonitorRevision,
  scheduledNextRunAt,
  SCHEDULED_MONITOR_RETRY_DELAY_MS,
  pruneScheduledMonitorHistoryToStaticBudget,
  projectHostedCompactRecord,
  ScheduledMonitorCapacityError,
  MAX_SCHEDULED_MONITOR_STATIC_BYTES,
  MAX_SCHEDULED_WATCHLISTS,
  type ScheduledMonitorState,
  type ScheduledRunSource,
  type ScheduledWatchlist,
} from './scheduled-monitor-model.mts';
import {
  SCHEDULED_MONITOR_DELIVERY_SCHEMA,
  SCHEDULED_MONITOR_DELIVERY_VERSION,
} from '../contracts/monitoring-portability.mts';
import { compactHttpObservation } from '../cases/http-summary.mts';
import { webCollectionQualityForCapture } from '../evidence/collection-quality.mts';
import { LOCAL_MONITOR_STALE_RUN_MS } from '../contracts/monitoring-plan.mts';
import { lookupStrictExitFindings } from '../evidence/lookup-source-failures.mts';

export {
  SCHEDULED_MONITOR_DELIVERY_SCHEMA,
  SCHEDULED_MONITOR_DELIVERY_VERSION,
} from '../contracts/monitoring-portability.mts';

export const SCHEDULED_MONITOR_LEASE_MS = 75 * 1000;
export const SCHEDULED_MONITOR_STALE_RUN_MS = 2 * 60 * 60 * 1000;
export { SCHEDULED_MONITOR_RETRY_DELAY_MS };
export const MAX_SCHEDULED_RESULT_BYTES = 5 * 1024;

const CONCLUSIVE_AVAILABILITY = new Set(['available', 'registered', 'for_sale', 'expiring']);
const AVAILABILITY_STATES = new Set([...CONCLUSIVE_AVAILABILITY, 'unknown', 'error']);
const TICK_KEYS = new Set(['schema', 'version', 'kind']);
const CONTINUE_KEYS = new Set(['schema', 'version', 'kind', 'runId', 'cursor']);

export interface ScheduledMonitorTickDelivery {
  schema: typeof SCHEDULED_MONITOR_DELIVERY_SCHEMA;
  version: typeof SCHEDULED_MONITOR_DELIVERY_VERSION;
  kind: 'tick';
}

export interface ScheduledMonitorContinueDelivery {
  schema: typeof SCHEDULED_MONITOR_DELIVERY_SCHEMA;
  version: typeof SCHEDULED_MONITOR_DELIVERY_VERSION;
  kind: 'continue';
  runId: string;
  cursor: number;
}

export type ScheduledMonitorDelivery =
  | ScheduledMonitorTickDelivery
  | ScheduledMonitorContinueDelivery;

interface ScheduledMonitorUpdate<Result> {
  state: ScheduledMonitorState;
  result: Result;
  changed?: boolean;
}

type ScheduledMonitorClaimResult =
  | { status: 'ignored' | 'busy' | 'superseded' | 'expired' }
  | { status: 'resumed'; cursor: number }
  | { status: 'claimed'; source: ScheduledRunSource; token: string };

type ScheduledMonitorCompletionResult =
  | { status: 'superseded' | 'expired' | 'failed' }
  | { status: 'continue'; cursor: number }
  | {
      status: 'complete' | 'partial';
      changes: number;
      prunedHistoryEvents: number;
      watchlistId: string;
      checkedAt: string;
    };

/** Bounded run summary for an optional operator alert; it carries no domain or evidence. */
export type ScheduledMonitorRunSummary = Readonly<{ watchlistId: string; status: 'complete' | 'partial'; changes: number; checkedAt: string }>;

export interface ScheduledMonitorRepositoryContract {
  read: () => Promise<ScheduledMonitorState>;
  update: <Result>(
    mutator: (
      state: ScheduledMonitorState,
    ) => ScheduledMonitorUpdate<Result> | Promise<ScheduledMonitorUpdate<Result>>,
    options?: { signal?: AbortSignal },
  ) => Promise<{ state: ScheduledMonitorState; result: Result }>;
}

export type ScheduledMonitorLookupOptions = { fast: boolean; compact: true; signal?: AbortSignal };

export interface ScheduledMonitorDispatcherOptions {
  repository: unknown;
  lookup: (domain: string, options: ScheduledMonitorLookupOptions) => Promise<unknown>;
  enqueue: (
    delivery: ScheduledMonitorDelivery,
    options: { deduplicationKey: string },
  ) => Promise<unknown>;
  now?: () => number;
  randomUUID: () => string;
  signal?: AbortSignal;
  /** Explicit local configuration only. Hosted callers omit this and stay Fast. */
  watchlistModes?: ReadonlyMap<string, 'fast' | 'deep'>;
  staleRunMs?: number;
  /** Observes the committed attempt outcome without receiving evidence or a target. */
  onLookupSettled?: (ok: boolean) => void;
  /** Best-effort callback after a changed run is committed, within the cycle's deadline. */
  onRunCompleted?: (summary: ScheduledMonitorRunSummary, signal?: AbortSignal) => Promise<unknown> | unknown;
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(value).every((key) => allowed.has(key));
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function entityName(value: unknown): string | null {
  if (typeof value === 'string') return value;
  const record = plainRecord(value);
  if (!record) return null;
  for (const candidate of [record.name, record.org, record.handle]) {
    if (typeof candidate === 'string') return candidate;
  }
  return null;
}

function failedLookupResult(source: ScheduledRunSource, mode: 'fast' | 'deep' = 'fast'): CompactWatchlistRecord {
  const result = compactWatchlistResults([{
    domain: source.domain,
    scanDepth: mode,
    ...(mode === 'deep' ? { webCollectionQuality: webCollectionQualityForCapture(undefined, mode) } : {}),
    availability: 'error',
    mutationTypes: [],
  }])[0];
  if (!result) throw new Error('Scheduled monitoring source is invalid.');
  return projectHostedCompactRecord(result);
}

export function scheduledLookupResult(
  source: ScheduledRunSource,
  response: unknown,
  mode: 'fast' | 'deep' = 'fast',
): CompactWatchlistRecord {
  const availability = plainRecord(plainRecord(response)?.availability);
  const availabilityState = availability?.state;
  const diagnostics = plainRecord(plainRecord(response)?.diagnostics);
  const sourceCoverage = ['rdap', 'whois', 'availability', 'dns'].flatMap(source => {
    const evidence = plainRecord(source === 'dns' ? availability?.dns : diagnostics?.[source]);
    if (!evidence) return [];
    const limited = evidence.complete === false || evidence.truncated === true
      || source === 'dns' && evidence.status === 'success' && compactDnsLimited(evidence);
    const state = limited ? 'partial' : evidence.status === 'success' ? 'complete' : evidence.status;
    return [{ source, state }];
  });
  const { hasMx, hasSpf, hasDmarc } = datedDnsMailFlags(availability?.dns, availability);
  const result = compactWatchlistResults([{
    domain: source.domain,
    scanDepth: mode,
    observedAt: plainRecord(response)?.observedAt,
    availability: typeof availabilityState === 'string' && AVAILABILITY_STATES.has(availabilityState)
      ? availabilityState
      : 'unknown',
    ...(sourceCoverage.length ? { sourceCoverage } : {}),
    registrarName: entityName(availability?.registrar),
    nameservers: availability?.nameservers,
    // Keep the established hosted projection: retained baselines were built
    // from these registry fields, so a different source would create changes.
    createdDate: availability?.createdDate,
    expiryDate: availability?.expiryDate,
    privacyProtected: availability?.privacyProtected,
    // Every registration value above repeats the one source that the decision names.
    ...registrationProvenance(availability?.source),
    ...(mode === 'deep' ? {
      webCollectionQuality: webCollectionQualityForCapture(availability?.webCollectionQuality, mode),
      // The collection can be complete while one of its flags contradicts the records of its own query.
      hasMx, hasSpf, hasDmarc,
      // As from Lookup and Bulk, a mail answer that its own query settled does not depend on the other queries.
      qualifiedMailFlags: settledMailFlags(availability, source.domain),
      activityStatus: availability?.activityStatus, pageTitle: availability?.pageTitle,
      ...compactHttpObservation(availability?.http), faviconHash: availability?.faviconHash,
      hasPasswordField: availability?.hasPasswordField,
      phishingLanguageMatch: availability?.phishingLanguageMatch,
      // No Brand reference is supplied to monitoring; do not fabricate a score.
      riskScore: null, riskModelVersion: null,
    } : {}),
    mutationTypes: [],
  }], true)[0] || failedLookupResult(source, mode);
  return byteLength(result) <= MAX_SCHEDULED_RESULT_BYTES ? projectHostedCompactRecord(result) : failedLookupResult(source, mode);
}

export function normalizeScheduledMonitorDelivery(value: unknown): ScheduledMonitorDelivery | null {
  const record = plainRecord(value);
  if (!record
    || record.schema !== SCHEDULED_MONITOR_DELIVERY_SCHEMA
    || record.version !== SCHEDULED_MONITOR_DELIVERY_VERSION) return null;
  if (record.kind === 'tick' && hasOnlyKeys(record, TICK_KEYS)) {
    return {
      schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
      version: SCHEDULED_MONITOR_DELIVERY_VERSION,
      kind: 'tick',
    };
  }
  if (record.kind === 'continue'
    && hasOnlyKeys(record, CONTINUE_KEYS)
    && isScheduledMonitorId(record.runId)
    && Number.isSafeInteger(record.cursor)
    && Number(record.cursor) >= 0
    && Number(record.cursor) <= 100) {
    return {
      schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
      version: SCHEDULED_MONITOR_DELIVERY_VERSION,
      kind: 'continue',
      runId: record.runId,
      cursor: Number(record.cursor),
    };
  }
  return null;
}

export function scheduledMonitorTickDelivery(): ScheduledMonitorTickDelivery {
  return {
    schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
    version: SCHEDULED_MONITOR_DELIVERY_VERSION,
    kind: 'tick',
  };
}

export function scheduledMonitorContinueDelivery(
  runId: unknown,
  cursor: unknown,
): ScheduledMonitorContinueDelivery | null {
  const delivery = normalizeScheduledMonitorDelivery({
    schema: SCHEDULED_MONITOR_DELIVERY_SCHEMA,
    version: SCHEDULED_MONITOR_DELIVERY_VERSION,
    kind: 'continue',
    runId,
    cursor,
  });
  return delivery?.kind === 'continue' ? delivery : null;
}

function dueTime(record: ScheduledWatchlist): number {
  return Date.parse(scheduledNextRunAt(record) ?? '');
}

function runExpired(run: ScheduledMonitorActiveRun, nowMs: number, staleRunMs: number): boolean {
  // Only committed members advance this clock. A lease is not progress.
  const progress = Date.parse(run.cursor ? run.updatedAt : run.startedAt);
  return !Number.isFinite(progress) || nowMs - progress >= staleRunMs;
}

function fitFailure(state: ScheduledMonitorState, watchlist: ScheduledWatchlist): void {
  if (byteLength(state) <= MAX_SCHEDULED_MONITOR_STATIC_BYTES) return;
  watchlist.lastError = null;
  // Older stores could fill even the bytes now reserved for a longer status.
  // Retain the retry deadline and every observation before the status label.
  if (byteLength(state) > MAX_SCHEDULED_MONITOR_STATIC_BYTES) watchlist.nextRunAt = null;
  if (byteLength(state) > MAX_SCHEDULED_MONITOR_STATIC_BYTES) watchlist.status = 'idle';
}

/** Select from one state snapshot without claiming a lease or changing evidence. */
export function selectScheduledMonitorTick(state: ScheduledMonitorState, nowMs: number, staleRunMs: number) {
  const active = state.activeRun;
  const expired = active && runExpired(active, nowMs, staleRunMs) ? active : null;
  const run = expired ? null : active;
  const leaseUntil = run?.lease && Date.parse(run.lease.expiresAt) > nowMs ? run.lease.expiresAt : null;
  const due = state.watchlists.filter(watchlist => watchlist.enabled && watchlist.id !== active?.watchlistId && dueTime(watchlist) <= nowMs)
    .sort((left, right) => dueTime(left) - dueTime(right) || left.id.localeCompare(right.id));
  return { expired, run, leaseUntil, due };
}

function repositoryContract(value: unknown): value is ScheduledMonitorRepositoryContract {
  const record = plainRecord(value);
  return Boolean(record
    && typeof record.read === 'function'
    && typeof record.update === 'function');
}

export class ScheduledMonitorDispatcher {
  #reservation: { runId: string; cursor: number; token: string } | undefined;
  repository: ScheduledMonitorRepositoryContract;
  lookup: ScheduledMonitorDispatcherOptions['lookup'];
  enqueue: ScheduledMonitorDispatcherOptions['enqueue'];
  now: () => number;
  randomUUID: () => string;
  signal: AbortSignal | undefined;
  watchlistModes: ReadonlyMap<string, 'fast' | 'deep'>;
  staleRunMs: number;
  onLookupSettled: ScheduledMonitorDispatcherOptions['onLookupSettled'];
  onRunCompleted: ScheduledMonitorDispatcherOptions['onRunCompleted'];

  constructor({
    repository,
    lookup,
    enqueue,
    now = () => Date.now(),
    randomUUID,
    signal,
    watchlistModes = new Map(),
    staleRunMs = SCHEDULED_MONITOR_STALE_RUN_MS,
    onLookupSettled,
    onRunCompleted,
  }: ScheduledMonitorDispatcherOptions) {
    if (!repositoryContract(repository)) throw new Error('A scheduled monitoring repository is required.');
    if (typeof lookup !== 'function') throw new Error('A scheduled monitoring lookup function is required.');
    if (typeof enqueue !== 'function') throw new Error('A scheduled monitoring queue function is required.');
    if (typeof now !== 'function' || typeof randomUUID !== 'function') {
      throw new Error('Scheduled monitoring clock and identifier functions are required.');
    }
    this.repository = repository;
    this.lookup = lookup;
    this.enqueue = enqueue;
    this.now = now;
    this.randomUUID = randomUUID;
    this.signal = signal;
    if (watchlistModes.size > MAX_SCHEDULED_WATCHLISTS || [...watchlistModes].some(([id, mode]) => !isScheduledMonitorId(id) || !['fast', 'deep'].includes(mode))) throw new TypeError('Explicit monitoring collection modes are invalid.');
    this.watchlistModes = new Map(watchlistModes);
    if (!Number.isSafeInteger(staleRunMs) || staleRunMs < SCHEDULED_MONITOR_STALE_RUN_MS || staleRunMs > LOCAL_MONITOR_STALE_RUN_MS) throw new TypeError('Monitoring stale-run lifetime is invalid.');
    this.staleRunMs = staleRunMs;
    this.onLookupSettled = onLookupSettled;
    if (onRunCompleted !== undefined && typeof onRunCompleted !== 'function') throw new TypeError('The monitoring run-completion callback is invalid.');
    this.onRunCompleted = onRunCompleted;
  }

  nowMs(): number {
    const value = this.now();
    if (!Number.isFinite(value)) throw new Error('Scheduled monitoring clock returned an invalid time.');
    return Math.trunc(value);
  }

  newId(): string {
    const value = this.randomUUID();
    if (!isScheduledMonitorId(value)) throw new Error('Scheduled monitoring identifier source returned an invalid value.');
    return value;
  }

  async publish(delivery: unknown, deduplicationKey: string | null = null): Promise<void> {
    this.signal?.throwIfAborted();
    const normalized = normalizeScheduledMonitorDelivery(delivery);
    if (!normalized) throw new Error('Scheduled monitoring attempted to publish an invalid delivery.');
    const key = deduplicationKey || (normalized.kind === 'tick'
      ? `scheduled-monitor-tick-${Math.floor(this.nowMs() / 60_000)}`
      : `scheduled-monitor-${normalized.runId}-${normalized.cursor}`);
    await this.enqueue(normalized, { deduplicationKey: key });
  }

  async tick(): Promise<string> {
    this.signal?.throwIfAborted();
    const nowMs = this.nowMs();
    const timestamp = new Date(nowMs).toISOString();
    const outcome = await this.repository.update((state) => {
      let changed = false;
      const { expired, run, leaseUntil, due } = selectScheduledMonitorTick(state, nowMs, this.staleRunMs);
      if (expired) {
        const watchlist = state.watchlists.find((item) => item.id === expired.watchlistId);
        if (watchlist) {
          watchlist.status = expired.cursor > 0 ? 'partial' : 'failed';
          watchlist.lastError = expired.cursor > 0
            ? `The previous scheduled scan expired after ${expired.cursor} of ${expired.sources.length} lookups; prior evidence was retained.`
            : 'The previous scheduled scan expired before any lookup completed; prior evidence was retained.';
          watchlist.updatedAt = timestamp;
          watchlist.nextRunAt = new Date(nowMs + SCHEDULED_MONITOR_RETRY_DELAY_MS).toISOString();
        }
        state.activeRun = null;
        if (watchlist) fitFailure(state, watchlist);
        changed = true;
      } else if (run) {
        if (leaseUntil) return { state, result: { status: 'busy', delivery: null }, changed: false };
        if (run.lease) {
          run.lease = null;
          changed = true;
        }
        return {
          state,
          result: { status: 'queued', delivery: scheduledMonitorContinueDelivery(run.id, run.cursor) },
          changed,
        };
      }

      const next = due[0];
      if (!next) return { state, result: { status: 'idle', delivery: null }, changed };

      // Already admitted stores can predate the status reserve.
      if (byteLength(state) > MAX_SCHEDULED_MONITOR_STATIC_BYTES) throw new ScheduledMonitorCapacityError();
      const runId = this.newId();
      state.activeRun = {
        id: runId,
        watchlistId: next.id,
        watchlistRevision: next.revision,
        cursor: 0,
        sources: next.sources.map(({ domain }) => ({ domain })),
        results: [],
        errorCount: 0,
        startedAt: timestamp,
        updatedAt: timestamp,
        lease: null,
      };
      next.status = 'queued';
      next.lastError = null;
      next.updatedAt = timestamp;
      return {
        state,
        result: {
          status: 'queued',
          delivery: scheduledMonitorContinueDelivery(runId, 0),
        },
      };
    }, this.signal ? { signal: this.signal } : undefined);
    if (outcome.result.delivery) await this.publish(outcome.result.delivery);
    return outcome.result.status;
  }

  async continue(delivery: unknown, { reserveFollowing = false } = {}): Promise<string> {
    this.signal?.throwIfAborted();
    const message = normalizeScheduledMonitorDelivery(delivery);
    if (!message || message.kind !== 'continue') return 'ignored';
    const nowMs = this.nowMs();
    const leaseId = this.newId();
    const reservation = this.#reservation;
    this.#reservation = undefined;
    const claim = await this.repository.update<ScheduledMonitorClaimResult>((state) => {
      const run = state.activeRun;
      if (!run || run.id !== message.runId || message.cursor > run.cursor) {
        return { state, result: { status: 'ignored' }, changed: false };
      }
      if (runExpired(run, nowMs, this.staleRunMs)) {
        return { state, result: { status: 'expired' }, changed: false };
      }
      if (message.cursor < run.cursor) {
        return { state, result: { status: 'resumed', cursor: run.cursor }, changed: false };
      }
      if (run.lease && Date.parse(run.lease.expiresAt) > nowMs) {
        // Still reread the repository: the watchlist may have been edited,
        // paused or removed since committing the preceding observation.
        const source = run.sources[run.cursor];
        if (source && reservation?.runId === run.id && reservation.cursor === run.cursor
          && run.lease.cursor === run.cursor && reservation.token === run.lease.token) {
          return { state, result: { status: 'claimed', source: structuredClone(source), token: reservation.token }, changed: false };
        }
        return { state, result: { status: 'busy' }, changed: false };
      }
      const source = run.sources[run.cursor];
      if (!source) {
        state.activeRun = null;
        return { state, result: { status: 'superseded' } };
      }
      run.lease = {
        token: leaseId,
        cursor: run.cursor,
        expiresAt: new Date(nowMs + SCHEDULED_MONITOR_LEASE_MS).toISOString(),
      };
      return { state, result: { status: 'claimed', source: structuredClone(source), token: leaseId } };
    }, this.signal ? { signal: this.signal } : undefined);

    if (claim.result.status === 'expired') {
      await this.tick();
      return 'superseded';
    }
    if (claim.result.status === 'resumed') {
      await this.publish(scheduledMonitorContinueDelivery(message.runId, claim.result.cursor));
      return 'resumed';
    }
    if (claim.result.status !== 'claimed') return claim.result.status;
    const token = claim.result.token;

    const run = claim.state.activeRun;
    const mode = run ? this.watchlistModes.get(run.watchlistId) ?? 'fast' : 'fast';
    let result;
    let sourceIncomplete = false;
    try {
      this.signal?.throwIfAborted();
      const response = await this.lookup(claim.result.source.domain, {
        fast: mode === 'fast', compact: true, ...(this.signal ? { signal: this.signal } : {}),
      });
      this.signal?.throwIfAborted();
      result = scheduledLookupResult(claim.result.source, response, mode);
      sourceIncomplete = mode === 'deep' && lookupStrictExitFindings(response).length > 0;
    } catch {
      this.signal?.throwIfAborted();
      result = failedLookupResult(claim.result.source, mode);
    }
    const inconclusive = typeof result.availability !== 'string'
      || !CONCLUSIVE_AVAILABILITY.has(result.availability)
      || sourceIncomplete
      || mode === 'deep' && result.webCollectionQuality?.page !== 'complete';
    const completedMs = this.nowMs();
    const completedAt = new Date(completedMs).toISOString();
    let limited = inconclusive;
    const completion = await this.repository.update<ScheduledMonitorCompletionResult>((state) => {
      const run = state.activeRun;
      if (!run
        || run.id !== message.runId
        || run.cursor !== message.cursor
        || run.lease?.token !== token) {
        return { state, result: { status: 'superseded' }, changed: false };
      }
      if (runExpired(run, completedMs, this.staleRunMs)) {
        return { state, result: { status: 'expired' }, changed: false };
      }
      // Keep a supplied observation time. Otherwise the end of this member's own lookup dates it, never the end of the run.
      const row = { ...result, observedAt: result.observedAt && result.observedAt <= completedAt ? result.observedAt : completedAt };
      const watchlist = state.watchlists.find((item) => item.id === run.watchlistId);
      const source = watchlist?.sources.find((item) => item.domain === row.domain);
      // A stored check that stays in place is limited coverage, counted once even if the lookup was also inconclusive.
      limited = inconclusive || Boolean(watchlist
        && keepsStoredMember(watchlist.entry, { ...row, mutationTypes: source?.mutationTypes ?? [] }, completedAt));
      run.results.push(row);
      run.cursor += 1;
      run.errorCount += limited ? 1 : 0;
      run.updatedAt = completedAt;
      run.lease = null;
      if (run.cursor < run.sources.length) {
        if (reserveFollowing) {
          run.lease = { token, cursor: run.cursor, expiresAt: new Date(completedMs + SCHEDULED_MONITOR_LEASE_MS).toISOString() };
        }
        return { state, result: { status: 'continue', cursor: run.cursor } };
      }

      if (!watchlist || !watchlist.enabled || watchlist.revision !== run.watchlistRevision) {
        state.activeRun = null;
        return { state, result: { status: 'superseded' } };
      }
      const mutationTypes = new Map(watchlist.sources.map((source) => [source.domain, source.mutationTypes]));
      const completedResults = run.results.map((item) => ({
        ...item,
        mutationTypes: mutationTypes.get(item.domain) || [],
      }));
      const appended = appendWatchlistScan(watchlist.entry, completedResults, {
        checkedAt: completedAt,
        mode,
        // An uploaded or clock-shifted check may not be older. Keep that member instead of failing the whole run.
        unorderedMembers: 'retain',
      });
      // A run that began before retained members were counted can hold a lower total.
      const limitedCount = Math.max(run.errorCount, appended.retainedMembers);
      const status = limitedCount > 0 ? 'partial' : 'complete';
      const previous = { ...watchlist };
      watchlist.entry = appended.entry;
      watchlist.lastRunAt = completedAt;
      watchlist.nextRunAt = new Date(completedMs + watchlist.intervalHours * 60 * 60 * 1000).toISOString();
      watchlist.status = status;
      watchlist.lastError = limitedCount > 0
        ? `${limitedCount} of ${run.sources.length} scheduled lookups were inconclusive${appended.retainedMembers ? ' or not newer than the stored check' : ''}; prior ${appended.retainedMembers ? '' : 'conclusive '}evidence was retained.`
        : null;
      watchlist.updatedAt = completedAt;
      watchlist.revision = nextScheduledMonitorRevision(watchlist.revision);
      state.activeRun = null;
      let boundedState;
      try {
        boundedState = pruneScheduledMonitorHistoryToStaticBudget(state);
      } catch (error) {
        if (!(error instanceof ScheduledMonitorCapacityError)) throw error;
        // Only the candidate was pruned. Commit the failed run and backoff with all previous evidence intact.
        Object.assign(watchlist, previous);
        watchlist.status = 'failed';
        watchlist.updatedAt = completedAt;
        watchlist.nextRunAt = new Date(completedMs + SCHEDULED_MONITOR_RETRY_DELAY_MS).toISOString();
        watchlist.lastError = 'The scheduled scan could not fit in storage; prior evidence was retained. Remove or reduce a scheduled watchlist.';
        fitFailure(state, watchlist);
        return { state, result: { status: 'failed' } };
      }
      return {
        state: boundedState.state,
        result: {
          status,
          changes: appended.changes.length,
          prunedHistoryEvents: boundedState.pruned,
          watchlistId: watchlist.id,
          checkedAt: completedAt,
        },
      };
    }, this.signal ? { signal: this.signal } : undefined);

    if (completion.result.status === 'expired') {
      await this.tick();
      return 'superseded';
    }
    if (completion.result.status !== 'superseded' && !this.signal?.aborted) {
      try { this.onLookupSettled?.(!limited && completion.result.status !== 'failed'); } catch { /* Progress cannot change a committed outcome. */ }
    }
    if (completion.result.status === 'continue') {
      if (reserveFollowing) this.#reservation = { runId: message.runId, cursor: completion.result.cursor, token };
      await this.publish(scheduledMonitorContinueDelivery(message.runId, completion.result.cursor));
    } else if (completion.result.status === 'failed') {
      await this.publish(scheduledMonitorTickDelivery(), `scheduled-monitor-tick-after-${message.runId}`);
    } else if (completion.result.status === 'complete' || completion.result.status === 'partial') {
      const { status, changes, watchlistId, checkedAt } = completion.result;
      if (changes > 0 && this.onRunCompleted && !this.signal?.aborted) {
        // The run is already committed; an alert failure is not a monitoring failure.
        try { await this.onRunCompleted({ watchlistId, status, changes, checkedAt }, this.signal); } catch { /* bounded, non-retrying */ }
      }
      await this.publish(
        scheduledMonitorTickDelivery(),
        `scheduled-monitor-tick-after-${message.runId}`,
      );
    }
    return completion.result.status;
  }

  async process(value: unknown, options?: { reserveFollowing?: boolean }): Promise<string> {
    const delivery = normalizeScheduledMonitorDelivery(value);
    if (!delivery) return 'ignored';
    return delivery.kind === 'tick' ? this.tick() : this.continue(delivery, options);
  }
}
