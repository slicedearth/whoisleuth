import { nextWatchlistReviewTime, projectWatchlistReviews, type WatchlistReviewProjection } from '../../../../packages/monitoring/watchlist-context-review.mts';
import { projectBrandCandidateReview } from '../../../../packages/monitoring/brand-candidate-review.mts';
import { buildAnalystReviewInbox } from './analyst-review-inbox.ts';
import { buildLocalAnalystReviewProjection } from './analyst-review-local-projections.ts';
import { buildCertificateReviewInbox } from './certificate-review-inbox.ts';

type WorkspaceReviewInputs = Required<Parameters<typeof buildLocalAnalystReviewProjection>[0]>;

/** When the next saved date passes, the inbox and its summary need another look even if nothing else changed. */
export function nextWorkspaceReviewTime(input: Pick<WorkspaceReviewInputs, 'watchlists' | 'reviewState'>, inbox: Readonly<{ items: readonly Readonly<{ dueAt: string | null }>[] }>, now: string): number | null {
  const after = Date.parse(now), dates = inbox.items.map(item => Date.parse(item.dueAt ?? '')).filter(time => time > after);
  return [nextWatchlistReviewTime(input.watchlists, input.reviewState, now), ...dates].reduce((first, time) => first === null || time !== null && time < first ? time : first, null);
}

/** Use the same saved sources and display admission for the Inbox and its Dashboard summary. `reviews` is a projection of the same lists and decisions, if there is one. */
export function buildWorkspaceReviewInbox(input: WorkspaceReviewInputs, now: string, reviews?: WatchlistReviewProjection) {
  const { cases, profiles, watchlists, bulkSessions, reviewState } = input;
  const local = buildLocalAnalystReviewProjection(input, now);
  const certificates = buildCertificateReviewInbox(profiles, cases, { now, reviewState });
  const brands = new Map(profiles.map(profile => [profile.id, profile.name]));
  // The final Inbox applies decisions to every admitted item. Only the Brand
  // exclusions and tracked membership are needed before that step.
  const candidates = profiles.slice(0, 100).flatMap(profile => projectBrandCandidateReview(profile, watchlists, undefined, now)
    .filter(row => !row.excluded && !row.trackedIn.length)
    .map(row => row.item));

  return buildAnalystReviewInbox({
    cases,
    watchlists: { collection: watchlists, reviews: reviews ?? projectWatchlistReviews(watchlists, now, { reviewState, brandName: id => brands.get(id) ?? null }) },
    bulkSessions,
    reviewState,
    projectedItems: [...local.items, ...certificates.reviewItems, ...candidates],
    projectedAdmissions: [local.admission, certificates.reviewAdmission],
  }, now);
}
