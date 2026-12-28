import { amendWatchlist, type WatchlistAmendment } from '../../../packages/workspace/watchlist-amend.mts';
import type { PackedWatchlistEntry } from '../../../packages/workspace/watchlist-packed.mts';
import type { WatchlistCollection, WatchlistStorageUse } from '../../../packages/workspace/watchlist-store.mts';
import type { WatchlistStorageReview } from '../../../packages/workspace/watchlist-storage-review.mts';
import type { AmendedLocalDataDocument } from './browser-local-data-content.ts';
import { applyWatchlistEdit, type WatchlistEdit } from './local-data-edits.ts';

/** What an edit may touch. A condition is confirmed by the saved evidence of its domain. */
export const watchlistEditScope = (edit: WatchlistEdit): Pick<WatchlistAmendment, 'name' | 'domains' | 'evidence'> => edit.kind === 'review'
  ? { name: edit.name, domains: edit.requests.map(({ domain }) => domain), evidence: edit.requests.some(request => request.requireConfirmation) }
  : { name: edit.name, domains: edit.edits.map(({ domain }) => domain), evidence: edit.edits.some(({ input }) => Boolean(input.conditions?.length)) };

/** Makes an edit by the same code as every other path, and opens only the domains that it names. */
export function amendStoredWatchlists(change: unknown, lists: WatchlistCollection, sizes: unknown, record: (name: string) => unknown): AmendedLocalDataDocument<WatchlistCollection> | null {
  const edit = change as WatchlistEdit, use = sizes as WatchlistStorageUse | WatchlistStorageReview, stored = record(edit.name) as PackedWatchlistEntry | undefined;
  const amended = stored && amendWatchlist(lists, use, stored, { ...watchlistEditScope(edit), apply: rows => applyWatchlistEdit(rows, edit) });
  if (!amended) return null;
  // The part of the space that reviewed changes take is only known once the lists are measured again.
  if (amended.entry === stored) return { document: lists, id: edit.name, value: null, growth: 0, sizes: use, ...('reviewedBytes' in use ? { measurement: use } : {}) };
  return { document: amended.watchlists, id: edit.name, value: amended.entry, growth: amended.use.bytes - use.bytes, sizes: amended.use };
}
