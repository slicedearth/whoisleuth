import {
  analystReviewLifecycle,
  emptyAnalystReviewStateStore,
  setAnalystReviewDecision,
  type AnalystReviewDisposition,
  type AnalystReviewItem,
  type AnalystReviewLifecycle,
  type AnalystReviewStateStore,
} from './analysis/analyst-review-state.ts';
import { readBrowserLocalData, updateBrowserLocalData, updateBrowserLocalDataCollections } from './browser-local-data-service.ts';
import type { WatchlistEdit } from './local-data-edits.ts';
import { measuredWatchlists, type MeasuredWatchlists, type Watchlists } from './watchlists.ts';
import { applyWatchlistReviewDecision } from '../../../packages/monitoring/watchlist-context-review.mts';

export async function loadAnalystReviewState(): Promise<AnalystReviewStateStore> {
  return readBrowserLocalData('analyst_review_state');
}

export async function saveAnalystReviewDecision(
  item: AnalystReviewItem,
  input: Readonly<{
    disposition: AnalystReviewDisposition;
    rationale: string;
    expiresAt?: string | null;
    reviewDueAt?: string | null;
    reviewedAt?: string;
  }>,
  /** The lists that the item was made from, as this page read or saved them. */
  shown: Watchlists,
): Promise<Readonly<{ reviewState: AnalystReviewStateStore; watchlists: MeasuredWatchlists | null }>> {
  if (input.disposition === 'resolved' && item.kind === 'watchlist_change') {
    const reviewedAt = input.reviewedAt ?? new Date().toISOString();
    const target = item.watchlistReview;
    const change: WatchlistEdit | null = target ? {
      kind: 'review', name: target.name, requests: [{
        domain: target.domain, brandProfileId: target.brandProfileId, token: target.token, reviewedAt, requireConfirmation: true,
      }],
    } : null;
    return updateBrowserLocalDataCollections(['watchlists', 'analyst_review_state'], ({ watchlists, analyst_review_state: reviewState }, amended) => {
      // The lists already hold this review when only that part of them had to change.
      const next = amended?.has('watchlists') ? { watchlists, reviewState: setAnalystReviewDecision(reviewState, item, { ...input, reviewedAt }) }
        : applyWatchlistReviewDecision({ watchlists, reviewState }, item, { ...input, reviewedAt });
      return { documents: { watchlists: next.watchlists, analyst_review_state: next.reviewState },
        resultFrom: saved => ({ reviewState: saved.analyst_review_state.document, watchlists: measuredWatchlists(saved.watchlists.document, saved.watchlists.measurement) }) };
    }, change ? { edits: new Map([['watchlists', { shown, change }]]) } : {});
  }
  return updateBrowserLocalData('analyst_review_state', (current) => {
    const document = setAnalystReviewDecision(current, item, input);
    return { document, result: { reviewState: document, watchlists: null } };
  });
}
