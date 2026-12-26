<script lang="ts">
  import type { DashboardAttentionSummary } from '#lib/analysis/dashboard-workspace-state.ts';
  import { analystReviewAttentionHref } from '#lib/analysis/analyst-review-attention.ts';

  let { summary }: { summary: DashboardAttentionSummary } = $props();

  // Each count opens the queue that it was counted from. The first two can
  // include the same item, so they are never added together.
  const counts = $derived([
    { label: summary.attentionNeeded === 1 ? 'Needs attention' : 'Need attention', value: summary.attentionNeeded, href: analystReviewAttentionHref(),
      detail: 'Review items without a decision that settles them.' },
    { label: 'Waiting on something', value: summary.waiting, href: '/monitor?view=inbox&queue=waiting', overlaps: true,
      detail: 'Items that depend on evidence, a provider or a later date. Some can also need attention.' },
    { label: summary.openCases === 1 ? 'Open Case' : 'Open Cases', value: summary.openCases, href: '/cases?status=open',
      detail: 'Saved Cases that are not resolved.' },
    { label: summary.watchlists === 1 ? 'Watchlist' : 'Watchlists', value: summary.watchlists, href: '/monitor?view=watchlists',
      detail: 'Saved change-tracking lists, whether or not they hold a change.' },
  ]);
</script>

<div class="activity" role="group" aria-label="Review counts">
  {#each counts as count}
    <a href={count.href} title={count.detail}>
      <strong>{count.value}</strong>
      <span>{count.label}{#if count.overlaps && count.value > 0 && summary.attentionNeeded > 0}<small>May also need attention</small>{/if}</span>
    </a>
  {/each}
</div>

<style>
  .activity { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); min-width:0; margin-bottom:var(--section-gap); border:1px solid var(--border); border-radius:var(--radius-md); background:var(--panel); }
  a { display:flex; align-items:center; gap:4px 12px; min-width:0; min-height:56px; padding:8px clamp(10px,1.4vw,20px); color:var(--text); text-decoration:none; }
  a + a { border-inline-start:1px solid var(--border); }
  a:hover span { color:var(--interface-accent); text-decoration:underline; text-underline-offset:.2em; }
  a:focus-visible { outline:2px solid var(--focus); outline-offset:-2px; }
  strong { font-size:var(--text-xl); font-variant-numeric:tabular-nums; line-height:1.1; }
  span { min-width:0; color:var(--muted); font-size:var(--text-sm); line-height:1.35; overflow-wrap:anywhere; }
  small { display:block; font-size:var(--text-xs); }
  @media (max-width:760px) {
    .activity { grid-template-columns:repeat(2,minmax(0,1fr)); }
    a { min-height:52px; }
    a:nth-child(odd) { border-inline-start:0; }
    a:nth-child(n+3) { border-block-start:1px solid var(--border); }
  }
</style>
