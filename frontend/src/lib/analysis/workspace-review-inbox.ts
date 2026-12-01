import { projectBrandCandidateReview } from '../../../../packages/monitoring/brand-candidate-review.mts';
import { projectWatchlistContextReviews } from '../../../../packages/monitoring/watchlist-context-review.mts';
import { buildAnalystReviewInbox } from './analyst-review-inbox.ts';
import { buildLocalAnalystReviewProjection } from './analyst-review-local-projections.ts';
import { buildCertificateReviewInbox } from './certificate-review-inbox.ts';

type WorkspaceReviewInputs = Required<Parameters<typeof buildLocalAnalystReviewProjection>[0]>;

/** Use the same saved sources and display admission for the Inbox and its Dashboard summary. */
export function buildWorkspaceReviewInbox(input: WorkspaceReviewInputs, now: string) {
  const { cases, profiles, watchlists, bulkSessions, reviewState } = input;
  const local = buildLocalAnalystReviewProjection(input, now);
  const certificates = buildCertificateReviewInbox(profiles, cases, { now, reviewState });
  const contexts = projectWatchlistContextReviews(watchlists, now);
  // The final Inbox applies decisions to every admitted item. Only the Brand
  // exclusions and tracked membership are needed before that step.
  const candidates = profiles.slice(0, 100).flatMap(profile => projectBrandCandidateReview(profile, watchlists, undefined, now)
    .filter(row => !row.excluded && !row.trackedIn.length)
    .map(row => row.item));

  return buildAnalystReviewInbox({
    cases,
    watchlists,
    bulkSessions,
    reviewState,
    projectedItems: [...local.items, ...certificates.reviewItems, ...contexts.items, ...candidates],
    projectedAdmissions: [
      local.admission,
      certificates.reviewAdmission,
      ...(contexts.truncated ? [{ omittedAtLeast: { comparison: 1 }, lowerBoundFamilies: ['comparison'] as const }] : []),
    ],
  }, now);
}
