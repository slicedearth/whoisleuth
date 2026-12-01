<script lang="ts">
  import AnalystReviewInbox from './AnalystReviewInbox.svelte';
  import type { AnalystReviewDismissalReason, AnalystReviewItem } from '#lib/analysis/analyst-review-inbox.ts';
  import { buildWorkspaceReviewInbox } from '#lib/analysis/workspace-review-inbox.ts';
  import type { AnalystReviewDisposition, AnalystReviewStateStore } from '#lib/analysis/analyst-review-state.ts';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import type { BulkSession } from '#lib/bulk-sessions.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  import type { DetectionRule } from '#lib/detection-rules.ts';
  import type { WebsiteProfileSnapshot } from '#lib/website-snapshots.ts';
  import type { Watchlists } from '#lib/watchlists.ts';

  let {
    cases,
    watchlists,
    bulkSessions,
    profiles,
    detectionRules,
    websiteSnapshots,
    reviewState,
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
    selectedSubjectKey?: string;
    ondismiss?: (item: AnalystReviewItem, reason: AnalystReviewDismissalReason) => void | Promise<void>;
    onreview?: (item: AnalystReviewItem, input: { disposition: AnalystReviewDisposition; rationale: string; expiresAt: string | null; reviewDueAt: string | null }) => void | Promise<void>;
    oncount?: (count: number) => void;
  } = $props();

  const review = $derived.by(() => {
    const now = new Date().toISOString();
    return { now, inbox: buildWorkspaceReviewInbox({ cases, profiles, detectionRules, websiteSnapshots, watchlists, bulkSessions, reviewState }, now) };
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
