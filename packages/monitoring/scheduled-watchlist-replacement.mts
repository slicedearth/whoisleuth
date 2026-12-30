// Shared, read-only review of replacing one hosted watchlist with a saved
// browser watchlist. The plan uses the same hosted projection and
// createScheduledWatchlist normalisation as the write, and the host compares
// the content token of the reviewed copy inside its existing atomic update.
import { domainsAwaitingReview } from '../workspace/watchlist-outstanding-summary.mts';
import { createScheduledWatchlist, projectHostedWatchlistEntry } from './scheduled-monitor-model.mts';
import { hostedWatchlistCommandEntry, type HostedWatchlistEntry } from './scheduled-monitor-protocol.mts';

/** The parts of one hosted watchlist that a replacement review depends on. */
export type HostedWatchlistReviewBasis = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  intervalHours: number;
  prunedHistoryEvents: number;
  entry: unknown;
  progress: Readonly<{ completed: number; total: number }> | null;
  /** Names the reviewed copy. The host refuses the replacement when its own copy has another one. */
  contentToken: string;
}>;

export type HostedWatchlistReplacementPlan = Readonly<{
  id: string;
  name: string;
  /** Exactly the entry and interval the update sends. */
  entry: HostedWatchlistEntry;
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
  const entry = hostedWatchlistCommandEntry(options.localEntry);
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
    expectedContent: hosted.contentToken,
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
