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
import { measuredWatchlists, type MeasuredWatchlists } from './watchlists.ts';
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
): Promise<Readonly<{ reviewState: AnalystReviewStateStore; watchlists: MeasuredWatchlists | null }>> {
  if (input.disposition === 'resolved' && item.watchlistReview) {
    const reviewedAt = input.reviewedAt ?? new Date().toISOString();
    return updateBrowserLocalDataCollections(['watchlists', 'analyst_review_state'], documents => {
      const next = applyWatchlistReviewDecision({ watchlists: documents.watchlists, reviewState: documents.analyst_review_state }, item, { ...input, reviewedAt });
      return { documents: { ...documents, watchlists: next.watchlists, analyst_review_state: next.reviewState },
        resultFrom: saved => ({ reviewState: saved.analyst_review_state.document, watchlists: measuredWatchlists(saved.watchlists.document, saved.watchlists.measurement) }) };
    });
  }
  return updateBrowserLocalData('analyst_review_state', (current) => {
    const document = setAnalystReviewDecision(current, item, input);
    return { document, result: { reviewState: document, watchlists: null } };
  });
}
