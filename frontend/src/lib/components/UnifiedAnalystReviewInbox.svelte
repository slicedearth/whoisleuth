<script lang="ts">
  import AnalystReviewInbox from './AnalystReviewInbox.svelte';
  import type { AnalystReviewDismissalReason, AnalystReviewItem } from '#lib/analysis/analyst-review-inbox.ts';
  import { untrack } from 'svelte';
  import { reviewClockChecks, reviewTimeChanged } from '#lib/review-clock.ts';
  import { buildWorkspaceReviewInbox, nextWorkspaceReviewTime } from '#lib/analysis/workspace-review-inbox.ts';
  import type { AnalystReviewDisposition, AnalystReviewStateStore } from '#lib/analysis/analyst-review-state.ts';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import type { BulkSession } from '#lib/bulk-sessions.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  import type { DetectionRule } from '#lib/detection-rules.ts';
  import type { WebsiteProfileSnapshot } from '#lib/website-snapshots.ts';
  import type { Watchlists } from '#lib/watchlists.ts';
  import type { WatchlistReviewProjection } from '../../../../packages/monitoring/watchlist-context-review.mts';

  let {
    cases,
    watchlists,
    bulkSessions,
    profiles,
    detectionRules,
    websiteSnapshots,
    reviewState,
    watchlistReviews,
    selectedSubjectKey = '',
    ondismiss,
    onreview,
    oncount,
  }: {
    cases: readonly CaseRecord[];
    watchlists: Watchlists;
    bulkSessions: readonly BulkSession[];
    profiles: readonly BrandProfile[];
    detectionRules: readonly DetectionRule[];
    websiteSnapshots: readonly WebsiteProfileSnapshot[];
    reviewState: AnalystReviewStateStore;
    /** What waits in exactly these watchlists under these decisions. */
    watchlistReviews: WatchlistReviewProjection;
    selectedSubjectKey?: string;
    ondismiss?: (item: AnalystReviewItem, reason: AnalystReviewDismissalReason) => void | Promise<void>;
    onreview?: (item: AnalystReviewItem, input: { disposition: AnalystReviewDisposition; rationale: string; expiresAt: string | null; reviewDueAt: string | null }) => void | Promise<void>;
    oncount?: (count: number) => void;
  } = $props();

  // An open inbox looks again only when a saved date passes or the device clock is set back, not on every tick of the clock.
  let looks = $state(0);
  const review = $derived.by(() => {
    looks;
    const at = Date.now(), now = new Date(at).toISOString();
    const inbox = buildWorkspaceReviewInbox({ cases, profiles, detectionRules, websiteSnapshots, watchlists, bulkSessions, reviewState }, now, watchlistReviews);
    return { at, now, inbox, next: nextWorkspaceReviewTime({ watchlists, reviewState }, inbox, now) };
  });
  $effect(() => {
    $reviewClockChecks;
    if (reviewTimeChanged(review.at, review.next, Date.now())) untrack(() => { looks += 1; });
  });
  const inbox = $derived(review.inbox);

  $effect(() => { oncount?.(inbox.counts.all); });
</script>

<AnalystReviewInbox
  {inbox}
  sourcesAvailable={true}
  {selectedSubjectKey}
  now={review.now}
  {...(ondismiss ? { ondismiss } : {})}
  {...(onreview ? { onreview } : {})}
/>
