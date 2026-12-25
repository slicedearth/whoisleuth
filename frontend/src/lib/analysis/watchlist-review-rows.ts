import {
  nextWatchlistReviewTime, projectWatchlistReviews, type WatchlistReviewOptions, type WatchlistReviewRow,
} from '../../../../packages/monitoring/watchlist-context-review.mts';
import type { WatchlistCollection } from '../../../../packages/workspace/watchlist-store.mts';
import { analystReviewQueue, compareAnalystReviewAdmission } from './analyst-review-queues.ts';

export type WaitingWatchlistRow = Readonly<WatchlistReviewRow & { key: string; /** A saved decision holds this item back for now. */ setAside: boolean }>;
export type WaitingWatchlistRows = Readonly<{
  lists: ReadonlyMap<string, readonly WaitingWatchlistRow[]>;
  truncated: boolean;
  /** When a date passes that can change these rows. */
  next: number | null;
}>;

/** The rows that wait in each list, in the order and with the decisions of the review inbox. */
export function waitingWatchlistRows(watchlists: WatchlistCollection, now: string, options: WatchlistReviewOptions = {}): WaitingWatchlistRows {
  const projection = projectWatchlistReviews(watchlists, now, options), lists = new Map<string, WaitingWatchlistRow[]>();
  const ranked = projection.rows.filter(row => row.view || row.due || row.conditions.some(item => item.waiting)).map(row => ({ row, item: { ...row.item, lifecycle: row.lifecycle } }))
    .map(value => ({ ...value, queue: analystReviewQueue(value.item, now) })).filter(value => value.queue !== 'reviewed')
    .sort((left, right) => compareAnalystReviewAdmission(left.item, right.item, now));
  for (const { row, queue } of ranked) {
    const rows = lists.get(row.name) ?? [];
    lists.set(row.name, rows);
    rows.push({ ...row, key: JSON.stringify([row.domain, row.brandProfileId]), setAside: queue === 'waiting' });
  }
  return { lists, truncated: projection.truncated, next: nextWatchlistReviewTime(watchlists, options.reviewState, now) };
}
