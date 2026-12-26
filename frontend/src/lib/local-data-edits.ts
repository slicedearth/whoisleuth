import { setWatchDomainContexts, type WatchDomainContextEdit } from '../../../packages/workspace/candidate-watch-handoff.mts';
import { applyWatchlistReviews, type WatchlistCollection } from '../../../packages/workspace/watchlist-store.mts';
import type { OutstandingReviewRequest } from '../../../packages/workspace/watchlist-outstanding.mts';

/** Changes to saved lists that are plain data, so that the page and its worker make them by the same code. */
export type WatchlistEdit =
  | Readonly<{ kind: 'review'; name: string; requests: readonly OutstandingReviewRequest[] }>
  | Readonly<{ kind: 'contexts'; name: string; edits: readonly WatchDomainContextEdit[] }>;

export function applyWatchlistEdit(watchlists: WatchlistCollection, edit: WatchlistEdit): WatchlistCollection {
  switch (edit?.kind) {
    case 'review': return applyWatchlistReviews(watchlists, edit.name, edit.requests);
    case 'contexts': return setWatchDomainContexts(watchlists, edit.name, edit.edits);
    default: throw new TypeError('This change to the watchlists is not supported. Nothing was changed.');
  }
}

/** The collections whose saved records can be read, changed and packed in one local job. */
export const LOCAL_DATA_EDITS: Readonly<Record<string, ((document: never, edit: never) => unknown) | undefined>> = Object.freeze({ watchlists: applyWatchlistEdit });
