import type { AnalystReviewLifecycle } from './analyst-review-state.ts';

/** Whether a saved decision still leaves its item open, before any follow-up time is considered. */
export function analystReviewNeedsAttention(lifecycle: AnalystReviewLifecycle): boolean {
  return !['expected', 'suppressed', 'resolved'].includes(lifecycle.state);
}

export function analystReviewAttentionHref(subjectKey?: string): string {
  const query = new URLSearchParams({ view: 'inbox', attention: '1' });
  if (subjectKey) query.set('review', subjectKey);
  return `/monitor?${query}`;
}
