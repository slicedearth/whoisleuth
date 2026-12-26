import {
  nextWatchlistReviewTime, projectWatchlistReviews, type WatchlistReviewOptions, type WatchlistReviewRow,
} from '../../../../packages/monitoring/watchlist-context-review.mts';
import type { WatchlistCollection } from '../../../../packages/workspace/watchlist-store.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { ADMISSION_WORK, admissionKey, compareAdmissionKeys } from './analyst-review-queues.ts';

export type WaitingWatchlistRow = Readonly<WatchlistReviewRow & { key: string; /** A saved decision holds this item back for now. */ setAside: boolean }>;
export type WaitingWatchlistRows = Readonly<{
  lists: ReadonlyMap<string, readonly WaitingWatchlistRow[]>;
  truncated: boolean;
  /** When a date passes that can change these rows. */
  next: number | null;
}>;

/** The rows that wait in each list, in the order and with the decisions of the review inbox. `projection` is one of the same lists at the same time. */
export function waitingWatchlistRows(watchlists: WatchlistCollection, now: string, options: WatchlistReviewOptions = {}, projection = projectWatchlistReviews(watchlists, now, options)): WaitingWatchlistRows {
  const lists = new Map<string, WaitingWatchlistRow[]>();
  const nowMs = Date.parse(normalizeExplicitIsoTimestamp(now) ?? '');
  // A row's title, detail and token are calculated when a view reads them, so an item is ranked without being copied.
  const ranked = projection.rows.filter(row => row.view || row.due || row.conditions.some(item => item.waiting))
    .map(row => ({ row, rank: admissionKey(row.item, nowMs, row.lifecycle) })).filter(({ rank }) => rank.work !== ADMISSION_WORK.reviewed)
    .sort((left, right) => compareAdmissionKeys(left.rank, right.rank));
  for (const { row, rank } of ranked) {
    const rows = lists.get(row.name) ?? [];
    lists.set(row.name, rows);
    rows.push({ ...row, key: JSON.stringify([row.domain, row.brandProfileId]), setAside: rank.work === ADMISSION_WORK.waiting });
  }
  return { lists, truncated: projection.truncated, next: nextWatchlistReviewTime(watchlists, options.reviewState, now) };
}
