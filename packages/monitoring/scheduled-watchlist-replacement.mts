// Shared, read-only review of replacing one hosted watchlist with a saved
// browser watchlist. The plan uses the same hosted projection and
// createScheduledWatchlist normalisation as the write, and the content
// precondition is checked by the server inside its existing atomic update.
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { sha256IdentityHex } from '../evidence/record-identity.mts';
import { domainsAwaitingReview } from '../workspace/watchlist-outstanding-summary.mts';
import { createScheduledWatchlist, projectHostedWatchlistEntry } from './scheduled-monitor-model.mts';

const PRECONDITION_PREFIX = 'watchlist-content-v1:';
const PRECONDITION_PATTERN = /^watchlist-content-v1:[0-9a-f]{64}$/u;

/** The public fields of one hosted watchlist that a replacement review depends on. */
export type HostedWatchlistReviewBasis = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  intervalHours: number;
  revision: number;
  domainCount: number;
  updatedAt: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  status: string;
  lastError: string | null;
  prunedHistoryEvents: number;
  entry: unknown;
  progress: Readonly<{ completed: number; total: number }> | null;
}>;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function timestampOrNull(value: unknown): string | null {
  return typeof value === 'string' ? normalizeExplicitIsoTimestamp(value) : null;
}

/**
 * A digest of the reviewed public watchlist, including its saved history,
 * schedule and any run in progress. Scheduler writes that advance history or
 * progress change it even when the management revision does not.
 */
export function scheduledWatchlistContentPrecondition(watchlist: HostedWatchlistReviewBasis): string {
  const basis = {
    id: watchlist.id,
    name: watchlist.name,
    enabled: watchlist.enabled,
    intervalHours: watchlist.intervalHours,
    revision: watchlist.revision,
    domainCount: watchlist.domainCount,
    updatedAt: timestampOrNull(watchlist.updatedAt),
    nextRunAt: timestampOrNull(watchlist.nextRunAt),
    lastRunAt: timestampOrNull(watchlist.lastRunAt),
    status: watchlist.status,
    lastError: typeof watchlist.lastError === 'string' ? watchlist.lastError.replace(/\s+/gu, ' ').trim() : null,
    prunedHistoryEvents: watchlist.prunedHistoryEvents,
    progress: watchlist.progress ? { completed: watchlist.progress.completed, total: watchlist.progress.total } : null,
    entry: projectHostedWatchlistEntry(watchlist.entry),
  };
  return `${PRECONDITION_PREFIX}${sha256IdentityHex(new TextEncoder().encode(canonicalJson(basis)))}`;
}

export function isScheduledWatchlistContentPrecondition(value: unknown): value is string {
  return typeof value === 'string' && PRECONDITION_PATTERN.test(value);
}

export type HostedWatchlistReplacementPlan = Readonly<{
  id: string;
  name: string;
  /** Exactly the entry and interval the update sends. */
  entry: NonNullable<ReturnType<typeof projectHostedWatchlistEntry>>;
  intervalHours: number;
  expectedContent: string;
  added: readonly string[];
  removed: readonly string[];
  retained: readonly string[];
  /** Hosted changes awaiting review: those that stay, and the removed domains that take theirs with them. */
  waiting: Readonly<{ kept: number; removed: readonly string[] }>;
  cadence: Readonly<{ from: number; to: number }>;
  enabled: boolean;
  history: Readonly<{ hostedEvents: number; replacementEvents: number; prunedHostedEvents: number; latestHostedCheck: string | null }>;
  activeRun: Readonly<{ completed: number; total: number }> | null;
}>;

function domainsOf(entry: unknown): string[] {
  const projected = projectHostedWatchlistEntry(entry);
  return projected ? projected.results.map((record) => String(record.domain)) : [];
}

/**
 * Plan a replacement with the write's own normalisation. Throws the same
 * admission errors the write would raise; nothing is sent or stored here.
 */
export function planHostedWatchlistReplacement(options: Readonly<{
  hosted: HostedWatchlistReviewBasis;
  localEntry: unknown;
  intervalHours?: number | undefined;
  now?: string | undefined;
}>): HostedWatchlistReplacementPlan {
  const { hosted } = options;
  const entry = projectHostedWatchlistEntry(options.localEntry, 'write');
  if (!entry) throw new TypeError('Hosted monitoring needs observed domains; candidate-only metadata cannot enable collection.');
  const intervalHours = options.intervalHours ?? hosted.intervalHours;
  const replacement = createScheduledWatchlist({
    name: hosted.name, entry, intervalHours, now: options.now ?? new Date().toISOString(), id: hosted.id,
  });
  const before = new Set(domainsOf(hosted.entry));
  const after = replacement.sources.map((source) => source.domain);
  const afterSet = new Set(after);
  const hostedEntry = projectHostedWatchlistEntry(hosted.entry), hostedHistory = hostedEntry?.history ?? [];
  const waiting = hostedEntry ? domainsAwaitingReview(hostedEntry) : [];
  return Object.freeze({
    id: hosted.id,
    name: hosted.name,
    entry,
    intervalHours,
    expectedContent: scheduledWatchlistContentPrecondition(hosted),
    added: Object.freeze(after.filter((domain) => !before.has(domain)).sort()),
    removed: Object.freeze([...before].filter((domain) => !afterSet.has(domain)).sort()),
    retained: Object.freeze(after.filter((domain) => before.has(domain)).sort()),
    waiting: Object.freeze({ kept: waiting.filter((domain) => afterSet.has(domain)).length, removed: Object.freeze(waiting.filter((domain) => !afterSet.has(domain))) }),
    cadence: Object.freeze({ from: hosted.intervalHours, to: intervalHours }),
    enabled: hosted.enabled,
    history: Object.freeze({
      hostedEvents: hostedHistory.length,
      replacementEvents: replacement.entry.history.length,
      prunedHostedEvents: hosted.prunedHistoryEvents,
      latestHostedCheck: hostedHistory.at(-1)?.checkedAt ?? null,
    }),
    activeRun: hosted.progress ? Object.freeze({ completed: hosted.progress.completed, total: hosted.progress.total }) : null,
  });
}
