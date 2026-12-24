// Pure state contract for optional hosted watchlist monitoring. Storage,
// scheduling, authentication, network lookup, and notification adapters live
// outside this module. The model retains only the same compact, authority-aware
// evidence accepted by browser-local watchlists and rejects future schemas.

import {
  compactWatchlistResults,
  MAX_WATCHLIST_CHANGES_PER_EVENT,
  normalizeWatchlistEntry,
  type CompactWatchlistRecord,
  type WatchlistEntry as LocalWatchlistEntry,
} from '../workspace/watchlist-history.mts';
// Hosted collection does not acquire browser-local analyst metadata.
type WatchlistEntry = Omit<LocalWatchlistEntry, 'domainMetadata'>;
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import {
  MAX_SCHEDULED_MONITOR_STORE_BYTES,
  SCHEDULED_MONITOR_SCHEMA,
  SCHEDULED_MONITOR_SCHEMA_VERSION,
} from '../contracts/monitoring-portability.mts';

export {
  MAX_SCHEDULED_MONITOR_STORE_BYTES,
  SCHEDULED_MONITOR_SCHEMA,
  SCHEDULED_MONITOR_SCHEMA_VERSION,
} from '../contracts/monitoring-portability.mts';

export const MAX_SCHEDULED_WATCHLISTS = 20;
export const MAX_SCHEDULED_WATCHLIST_INPUTS = MAX_SCHEDULED_WATCHLISTS * 4;
export const MAX_SCHEDULED_DOMAINS = 100;
export const MAX_SCHEDULED_HISTORY_EVENTS = 6;
export const MAX_SCHEDULED_CHANGES_PER_EVENT = 100;
export const MAX_SCHEDULED_NAME_LENGTH = 100;
export const MAX_SCHEDULED_ERROR_LENGTH = 300;
export const MAX_SCHEDULED_MONITOR_STATIC_BYTES = 896 * 1024;
export const SCHEDULED_MONITOR_RETRY_DELAY_MS = 60 * 60 * 1000;
export const MAX_SCHEDULED_PRUNED_HISTORY_EVENTS = 1_000_000;
export const MAX_SCHEDULED_RECOVERY_COUNT = 1_000_000;
export const ALLOWED_SCHEDULE_INTERVAL_HOURS: readonly number[] = Object.freeze([6, 12, 24, 168]);
export const SCHEDULED_WATCHLIST_STATUSES = [
  'idle',
  'queued',
  'running',
  'complete',
  'partial',
  'failed',
  'paused',
] as const;

export type ScheduledMonitorIntervalHours = number;
export type ScheduledWatchlistStatus = typeof SCHEDULED_WATCHLIST_STATUSES[number];

export interface ScheduledWatchlistSource {
  domain: string;
  mutationTypes: string[];
}

export interface ScheduledRunSource {
  domain: string;
}

export interface ScheduledMonitorLease {
  token: string;
  cursor: number;
  expiresAt: string;
}

export interface ScheduledWatchlist {
  id: string;
  name: string;
  enabled: boolean;
  intervalHours: ScheduledMonitorIntervalHours;
  revision: number;
  createdAt: string;
  updatedAt: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  status: ScheduledWatchlistStatus;
  lastError: string | null;
  prunedHistoryEvents: number;
  sources: ScheduledWatchlistSource[];
  entry: WatchlistEntry;
}

export interface ScheduledMonitorActiveRun {
  id: string;
  watchlistId: string;
  watchlistRevision: number;
  cursor: number;
  sources: ScheduledRunSource[];
  results: CompactWatchlistRecord[];
  errorCount: number;
  startedAt: string;
  updatedAt: string;
  lease: ScheduledMonitorLease | null;
}

export interface ScheduledMonitorState {
  schema: typeof SCHEDULED_MONITOR_SCHEMA;
  version: typeof SCHEDULED_MONITOR_SCHEMA_VERSION;
  watchlists: ScheduledWatchlist[];
  activeRun: ScheduledMonitorActiveRun | null;
}

export interface ScheduledMonitorRecoveryCategories {
  invalidWatchlists: number;
  duplicateIdentifiers: number;
  duplicateNames: number;
  truncatedInputs: number;
  normalisedWatchlists: number;
  invalidActiveRuns: number;
  releasedMalformedLeases: number;
  resetInconsistentStatuses: number;
}

export interface ScheduledMonitorRecoveryReport {
  version: 1;
  /** Sum of category corrections, not a count of distinct watchlists or runs. */
  recoveredItems: number;
  categories: ScheduledMonitorRecoveryCategories;
}

export interface CreateScheduledWatchlistOptions {
  name: unknown;
  entry: unknown;
  intervalHours?: number;
  now?: string;
  id?: string;
}

const INTERVALS = new Set<number>(ALLOWED_SCHEDULE_INTERVAL_HOURS);
const STATUSES = new Set<string>(SCHEDULED_WATCHLIST_STATUSES);
const SAFE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/u;
const CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const BLOCKED_NAMES = new Set(['__proto__', 'prototype', 'constructor']);
const EPOCH = new Date(0).toISOString();

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function isScheduledMonitorId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_RE.test(value);
}

function safeId(value: unknown): string | null {
  return isScheduledMonitorId(value) ? value : null;
}

function makeId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  throw new Error('Secure random identifiers are unavailable.');
}

function isoOrNull(value: unknown): string | null {
  return normalizeExplicitIsoTimestamp(value);
}

function positiveRevision(value: unknown): number {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 1;
}

export function nextScheduledMonitorRevision(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) <= 0 || Number(value) >= Number.MAX_SAFE_INTEGER) {
    throw new Error('Scheduled monitoring revision is invalid or exhausted.');
  }
  return Number(value) + 1;
}

function boundedCounter(value: unknown, maximum = MAX_SCHEDULED_PRUNED_HISTORY_EVENTS): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Math.min(Number(value), maximum) : 0;
}

function boundedError(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
  return normalized.slice(0, MAX_SCHEDULED_ERROR_LENGTH).trim() || null;
}

export function normalizeScheduledWatchlistName(value: unknown): string {
  if (typeof value !== 'string' || CONTROL_RE.test(value)) return '';
  const normalized = value.replace(/\s+/gu, ' ').trim();
  if (!normalized || normalized.length > MAX_SCHEDULED_NAME_LENGTH) return '';
  return BLOCKED_NAMES.has(normalized.toLowerCase()) ? '' : normalized;
}

function scheduledSources(results: readonly CompactWatchlistRecord[]): ScheduledWatchlistSource[] {
  // The hosted entry already admitted and bounded these rows. Keep the source list independently editable.
  return results.map((record) => ({
    domain: record.domain,
    mutationTypes: [...record.mutationTypes],
  }));
}

function scheduledRunSources(results: unknown): ScheduledRunSource[] {
  return compactWatchlistResults(results).slice(0, MAX_SCHEDULED_DOMAINS).map((record) => ({
    domain: record.domain,
  }));
}

// This fixed hosted whitelist is independent of the browser-local schema.
const HOSTED_RECORD_FIELDS = [
  'domain', 'scanDepth', 'observedAt', 'webCollectionQuality', 'availability', 'registrarName', 'nameservers',
  'createdDate', 'expiryDate', 'privacyProtected', 'registrationSource', 'registrationFieldSources',
  'hasMx', 'hasSpf', 'hasDmarc', 'activityStatus',
  'pageTitle', 'httpSummaryVersion', 'httpEvidenceStatus', 'httpFinalOrigin', 'httpResponseStatus',
  'httpTransportSecurity', 'httpRedirectCount', 'httpCrossOriginRedirect', 'httpHttpsDowngrade',
  'httpContentType', 'httpSecurityHeaders', 'faviconHash', 'faviconMatch', 'faviconNearMatch',
  'hasPasswordField', 'phishingLanguageMatch', 'reusesOfficialAssets', 'riskModelVersion',
  'riskScore', 'mutationTypes',
] as const;

export function projectHostedCompactRecord<T extends Record<string, unknown>>(record: T): T {
  const result: Record<string, unknown> = {};
  for (const field of HOSTED_RECORD_FIELDS) {
    if (Object.hasOwn(record, field)) result[field] = record[field];
  }
  return result as T;
}

export function projectHostedWatchlistEntry(value: unknown, intent: 'read' | 'write' | 'recover' = 'read'): WatchlistEntry | null {
  const input = plainRecord(value);
  if (!input || !Array.isArray(input.results)) return null;
  if (input.results.length > MAX_SCHEDULED_DOMAINS && intent !== 'recover') {
    if (intent === 'write') throw new TypeError(`Scheduled watchlists are limited to ${MAX_SCHEDULED_DOMAINS} domains.`);
    return null;
  }
  const normalized = normalizeWatchlistEntry(input);
  if (normalized.membershipRecovery) return null;
  if (intent === 'write' && (normalized.results.length !== input.results.length
    || input.results.some(row => typeof plainRecord(row)?.domain !== 'string'))) {
    throw new TypeError('Scheduled watchlists require valid, distinct observed domains.');
  }
  const observed = intent === 'recover' ? normalized.results.slice(0, MAX_SCHEDULED_DOMAINS) : normalized.results;
  const results = observed.map(projectHostedCompactRecord);
  if (results.length === 0) return null;
  const domains = new Set(results.map((record) => record.domain));
  const baseline = normalized.baseline
    .filter((record) => domains.has(record.domain))
    .slice(0, MAX_SCHEDULED_DOMAINS).map(record => ({
      ...projectHostedCompactRecord(record),
      ...(record.registrationAlternates ? { registrationAlternates: record.registrationAlternates } : {}),
    }));
  const history = normalized.history.slice(-MAX_SCHEDULED_HISTORY_EVENTS).map((event) => {
    const relevantChanges = event.changes.filter((change) => domains.has(change.domain) && change.field !== 'hasExternalPasswordForm');
    const changes = relevantChanges.slice(0, MAX_SCHEDULED_CHANGES_PER_EVENT);
    const newlyOmitted = Math.max(0, relevantChanges.length - changes.length);
    const omittedChanges = Math.min(
      MAX_WATCHLIST_CHANGES_PER_EVENT,
      event.omittedChanges + newlyOmitted,
    );
    return {
      checkedAt: event.checkedAt,
      mode: event.mode,
      resultCount: Math.min(event.resultCount, MAX_SCHEDULED_DOMAINS),
      conclusiveCount: Math.min(event.conclusiveCount, MAX_SCHEDULED_DOMAINS),
      changeCount: Math.min(
        MAX_WATCHLIST_CHANGES_PER_EVENT,
        Math.max(event.changeCount, changes.length + omittedChanges),
      ),
      omittedChanges,
      changes,
    };
  });
  return {
    updatedAt: normalized.updatedAt,
    results,
    baseline,
    history,
  };
}

function normalizeStoredWatchlist(value: unknown): ScheduledWatchlist | null {
  const record = plainRecord(value);
  if (!record) return null;
  const id = safeId(record.id);
  const name = normalizeScheduledWatchlistName(record.name);
  const entry = projectHostedWatchlistEntry(record.entry, 'recover');
  if (!id || !name || !entry) return null;
  // Recovery must not turn missing authority or a recorded pause into a scheduled request.
  const enabled = record.enabled === true && record.status !== 'paused';
  const intervalHours: ScheduledMonitorIntervalHours = typeof record.intervalHours === 'number'
    && INTERVALS.has(record.intervalHours)
    ? record.intervalHours as ScheduledMonitorIntervalHours
    : 24;
  const candidateStatus: ScheduledWatchlistStatus = typeof record.status === 'string'
    && STATUSES.has(record.status)
    ? record.status as ScheduledWatchlistStatus
    : 'idle';
  return {
    id,
    name,
    enabled,
    intervalHours,
    revision: positiveRevision(record.revision),
    createdAt: isoOrNull(record.createdAt) || EPOCH,
    updatedAt: isoOrNull(record.updatedAt) || EPOCH,
    nextRunAt: enabled ? isoOrNull(record.nextRunAt) : null,
    lastRunAt: isoOrNull(record.lastRunAt),
    status: enabled ? candidateStatus : 'paused',
    lastError: boundedError(record.lastError),
    prunedHistoryEvents: boundedCounter(record.prunedHistoryEvents),
    sources: scheduledSources(entry.results),
    entry,
  };
}

function normalizeLease(value: unknown, cursor: number): ScheduledMonitorLease | null {
  const record = plainRecord(value);
  if (!record) return null;
  const leaseId = safeId(record.token);
  const expiresAt = isoOrNull(record.expiresAt);
  return leaseId && expiresAt && record.cursor === cursor
    ? { token: leaseId, cursor, expiresAt }
    : null;
}

function normalizeActiveRun(
  value: unknown,
  watchlistsById: Map<string, ScheduledWatchlist>,
): ScheduledMonitorActiveRun | null {
  const record = plainRecord(value);
  if (!record) return null;
  const id = safeId(record.id);
  const watchlistId = safeId(record.watchlistId);
  const watchlist = watchlistId ? watchlistsById.get(watchlistId) : null;
  if (!id || !watchlistId || !watchlist?.enabled || record.watchlistRevision !== watchlist.revision) return null;

  const sources = scheduledRunSources(record.sources);
  if (sources.length === 0 || sources.length !== watchlist.sources.length
    || sources.some(({ domain }, index) => domain !== watchlist.sources[index]?.domain)) return null;
  const cursor = Number.isSafeInteger(record.cursor)
    && Number(record.cursor) >= 0
    && Number(record.cursor) <= sources.length
    ? Number(record.cursor)
    : null;
  if (cursor === null) return null;

  const results = compactWatchlistResults(record.results).slice(0, cursor).map((result) => ({
    ...projectHostedCompactRecord(result),
    mutationTypes: [],
  }));
  if (results.length !== cursor) return null;
  for (let index = 0; index < cursor; index += 1) {
    const result = results[index];
    const source = sources[index];
    if (!result || !source || result.domain !== source.domain) return null;
  }

  return {
    id,
    watchlistId,
    watchlistRevision: watchlist.revision,
    cursor,
    sources,
    results,
    errorCount: Number.isSafeInteger(record.errorCount)
      ? Math.max(0, Math.min(Number(record.errorCount), cursor))
      : 0,
    startedAt: isoOrNull(record.startedAt) || EPOCH,
    updatedAt: isoOrNull(record.updatedAt) || EPOCH,
    lease: normalizeLease(record.lease, cursor),
  };
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export class ScheduledMonitorCapacityError extends Error {
  constructor() {
    super('Scheduled monitoring storage is full. Remove or reduce a scheduled watchlist before saving more.');
  }
}

function assertStoreBudget(state: ScheduledMonitorState): ScheduledMonitorState {
  if (byteLength(JSON.stringify(state)) > MAX_SCHEDULED_MONITOR_STORE_BYTES) {
    throw new ScheduledMonitorCapacityError();
  }
  return state;
}

function recoveryCounter(value: number): number {
  return Math.min(Math.max(0, value), MAX_SCHEDULED_RECOVERY_COUNT);
}

function incrementRecovery(
  categories: ScheduledMonitorRecoveryCategories,
  category: keyof ScheduledMonitorRecoveryCategories,
  amount = 1,
): void {
  categories[category] = recoveryCounter(categories[category] + recoveryCounter(amount));
}

function emptyRecoveryCategories(): ScheduledMonitorRecoveryCategories {
  return {
    invalidWatchlists: 0,
    duplicateIdentifiers: 0,
    duplicateNames: 0,
    truncatedInputs: 0,
    normalisedWatchlists: 0,
    invalidActiveRuns: 0,
    releasedMalformedLeases: 0,
    resetInconsistentStatuses: 0,
  };
}

function recoveryReport(
  categories: ScheduledMonitorRecoveryCategories,
): ScheduledMonitorRecoveryReport | null {
  const recoveredItems = Object.values(categories).reduce((total, value) => total + value, 0);
  return recoveredItems === 0 ? null : {
    version: 1,
    recoveredItems,
    categories,
  };
}

function differsFromCanonical(candidate: unknown, canonical: unknown): boolean {
  try {
    return JSON.stringify(candidate) !== JSON.stringify(canonical);
  } catch {
    return true;
  }
}

function staticBytes(state: ScheduledMonitorState): number {
  // Even an idle schedule must be able to record a failure and its retry deadline.
  const watchlists = state.watchlists.map(list => list.enabled ? {
    ...list, status: list.status.length < 'partial'.length ? 'partial' : list.status,
    nextRunAt: list.nextRunAt ?? list.createdAt,
  } : list);
  return byteLength(JSON.stringify({ ...state, watchlists, activeRun: null }));
}

export function assertScheduledMonitorStaticBudget(value: unknown): ScheduledMonitorState {
  const state = normalizeScheduledMonitorState(value);
  if (staticBytes(state) > MAX_SCHEDULED_MONITOR_STATIC_BYTES) {
    throw new ScheduledMonitorCapacityError();
  }
  return state;
}

export function pruneScheduledMonitorHistoryToStaticBudget(value: unknown): {
  state: ScheduledMonitorState;
  pruned: number;
} {
  const record = plainRecord(value);
  if (!record
    || record.schema !== SCHEDULED_MONITOR_SCHEMA
    || record.version !== SCHEDULED_MONITOR_SCHEMA_VERSION
    || !Array.isArray(record.watchlists)) {
    throw new Error('Scheduled monitoring data uses an unsupported schema version.');
  }
  if (record.activeRun !== null) {
    throw new Error('Scheduled monitoring history cannot be pruned while a scan is active.');
  }
  const state = structuredClone(normalizeScheduledMonitorState(record));
  let pruned = 0;
  const affectedWatchlists = new Set<string>();
  while (staticBytes(state) > MAX_SCHEDULED_MONITOR_STATIC_BYTES) {
    const candidates = state.watchlists
      .filter((watchlist) => Array.isArray(watchlist?.entry?.history) && watchlist.entry.history.length > 1)
      .sort((left, right) => {
        const leftTime = Date.parse(left.entry.history[0]?.checkedAt || EPOCH);
        const rightTime = Date.parse(right.entry.history[0]?.checkedAt || EPOCH);
        return leftTime - rightTime || String(left.id || '').localeCompare(String(right.id || ''));
      });
    const candidate = candidates[0];
    if (!candidate) {
      throw new ScheduledMonitorCapacityError();
    }
    candidate.entry.history.shift();
    candidate.prunedHistoryEvents = boundedCounter(boundedCounter(candidate.prunedHistoryEvents) + 1);
    affectedWatchlists.add(candidate.id);
    pruned += 1;
  }
  for (const watchlist of state.watchlists) {
    if (affectedWatchlists.has(watchlist.id)) {
      watchlist.revision = nextScheduledMonitorRevision(watchlist.revision);
    }
  }
  // Include revision growth in the final byte check.
  return { state: assertScheduledMonitorStaticBudget(state), pruned };
}

export function emptyScheduledMonitorState(): ScheduledMonitorState {
  return {
    schema: SCHEDULED_MONITOR_SCHEMA,
    version: SCHEDULED_MONITOR_SCHEMA_VERSION,
    watchlists: [],
    activeRun: null,
  };
}

export function normalizeScheduledMonitorState(value: unknown): ScheduledMonitorState {
  return readScheduledMonitorState(value, false).state;
}

export function normalizeScheduledMonitorStateWithRecovery(value: unknown) {
  return readScheduledMonitorState(value, true);
}

function readScheduledMonitorState(value: unknown, reportRecovery: boolean): {
  state: ScheduledMonitorState;
  recovery: ScheduledMonitorRecoveryReport | null;
} {
  const record = plainRecord(value);
  if (!record
    || record.schema !== SCHEDULED_MONITOR_SCHEMA
    || record.version !== SCHEDULED_MONITOR_SCHEMA_VERSION) {
    throw new Error('Scheduled monitoring data uses an unsupported schema version.');
  }
  const watchlists: ScheduledWatchlist[] = [];
  const recovery = emptyRecoveryCategories();
  const ids = new Set<string>();
  const names = new Set<string>();
  const rawWatchlists = Array.isArray(record.watchlists) ? record.watchlists : [];
  if (!Array.isArray(record.watchlists)) incrementRecovery(recovery, 'invalidWatchlists');
  if (rawWatchlists.length > MAX_SCHEDULED_WATCHLIST_INPUTS) {
    incrementRecovery(
      recovery,
      'truncatedInputs',
      rawWatchlists.length - MAX_SCHEDULED_WATCHLIST_INPUTS,
    );
  }
  const candidates = rawWatchlists.slice(0, MAX_SCHEDULED_WATCHLIST_INPUTS);
  for (const candidate of candidates) {
    const watchlist = normalizeStoredWatchlist(candidate);
    if (!watchlist) {
      incrementRecovery(recovery, 'invalidWatchlists');
      continue;
    }
    const nameKey = watchlist.name.toLowerCase();
    if (ids.has(watchlist.id)) {
      incrementRecovery(recovery, 'duplicateIdentifiers');
      continue;
    }
    if (names.has(nameKey)) {
      incrementRecovery(recovery, 'duplicateNames');
      continue;
    }
    ids.add(watchlist.id);
    names.add(nameKey);
    if (watchlists.length >= MAX_SCHEDULED_WATCHLISTS) {
      incrementRecovery(recovery, 'truncatedInputs');
      continue;
    }
    // Only a recovery inspection needs to serialise both versions to count repairs.
    if (reportRecovery && differsFromCanonical(candidate, watchlist)) {
      incrementRecovery(recovery, 'normalisedWatchlists');
    }
    watchlists.push(watchlist);
  }
  const byId = new Map(watchlists.map((watchlist) => [watchlist.id, watchlist]));
  const activeRun = normalizeActiveRun(record.activeRun, byId);
  if (record.activeRun !== null && !activeRun) {
    incrementRecovery(recovery, 'invalidActiveRuns');
  } else if (activeRun) {
    const activeInput = plainRecord(record.activeRun);
    if (activeInput?.lease !== null && activeRun.lease === null) {
      incrementRecovery(recovery, 'releasedMalformedLeases');
    }
  }
  const consistentWatchlists: ScheduledWatchlist[] = watchlists.map((watchlist) => {
    const activeForWatchlist = activeRun?.watchlistId === watchlist.id ? activeRun : null;
    if (!activeForWatchlist && (watchlist.status === 'running' || watchlist.status === 'queued')) {
      incrementRecovery(recovery, 'resetInconsistentStatuses');
    }
    return {
      ...watchlist,
      status: activeForWatchlist
        ? activeForWatchlist.lease ? 'running' : 'queued'
        : watchlist.status === 'running' || watchlist.status === 'queued'
          ? 'idle'
          : watchlist.status,
    };
  });
  const state = assertStoreBudget({
    schema: SCHEDULED_MONITOR_SCHEMA,
    version: SCHEDULED_MONITOR_SCHEMA_VERSION,
    watchlists: consistentWatchlists,
    activeRun,
  });
  return { state, recovery: reportRecovery ? recoveryReport(recovery) : null };
}

export function createScheduledWatchlist({
  name,
  entry,
  intervalHours = 24,
  now = new Date().toISOString(),
  id = makeId(),
}: CreateScheduledWatchlistOptions): ScheduledWatchlist {
  const normalizedName = normalizeScheduledWatchlistName(name);
  if (!normalizedName) {
    throw new Error('Scheduled watchlist names must be 1–100 characters without control characters.');
  }
  if (!INTERVALS.has(intervalHours)) throw new Error('Unsupported scheduled scan interval.');
  if (!safeId(id)) throw new Error('Scheduled watchlist identifier is invalid.');
  const timestamp = isoOrNull(now);
  if (!timestamp) throw new Error('Scheduled watchlist timestamp is invalid.');
  const normalizedEntry = projectHostedWatchlistEntry(entry, 'write');
  if (!normalizedEntry) throw new Error('The watchlist has no valid domains to monitor.');
  // A check time after this admission cannot order the scheduled checks that follow, so that member stays undated.
  const results = normalizedEntry.results.map(({ observedAt, ...row }) => (
    observedAt && observedAt <= timestamp ? { ...row, observedAt } : row) as CompactWatchlistRecord);
  const created = normalizeStoredWatchlist({
    id,
    name: normalizedName,
    enabled: true,
    intervalHours: intervalHours as ScheduledMonitorIntervalHours,
    revision: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    nextRunAt: timestamp,
    lastRunAt: null,
    status: 'idle',
    lastError: null,
    prunedHistoryEvents: 0,
    entry: { ...normalizedEntry, results },
  });
  if (!created) throw new Error('Could not create the scheduled watchlist.');
  return created;
}

/** Legacy lists may have no room for a retry date. The update is a scheduler
 * timestamp, never an observation time. New lists have an explicit deadline. */
export function scheduledNextRunAt(list: ScheduledWatchlist): string | null {
  if (!list.enabled) return null;
  return list.nextRunAt ?? new Date(Date.parse(list.updatedAt) + SCHEDULED_MONITOR_RETRY_DELAY_MS).toISOString();
}

export function scheduledMonitorPublicState(value: unknown) {
  const state = normalizeScheduledMonitorState(value);
  return {
    schema: state.schema,
    version: state.version,
    watchlists: state.watchlists.map((watchlist) => ({
      id: watchlist.id,
      name: watchlist.name,
      enabled: watchlist.enabled,
      intervalHours: watchlist.intervalHours,
      revision: watchlist.revision,
      domainCount: watchlist.sources.length,
      updatedAt: watchlist.updatedAt,
      nextRunAt: scheduledNextRunAt(watchlist),
      lastRunAt: watchlist.lastRunAt,
      status: watchlist.status,
      lastError: watchlist.lastError,
      prunedHistoryEvents: watchlist.prunedHistoryEvents,
      entry: watchlist.entry,
      progress: state.activeRun?.watchlistId === watchlist.id
        ? { completed: state.activeRun.cursor, total: state.activeRun.sources.length }
        : null,
    })),
  };
}
