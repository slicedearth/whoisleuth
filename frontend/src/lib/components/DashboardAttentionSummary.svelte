<script lang="ts">
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { DASHBOARD_ATTENTION_PREVIEW_SIZE, type DashboardAttentionSummary } from '#lib/analysis/dashboard-workspace-state.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { statusLabel } from '#lib/analysis/case-record-decisions.ts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import { analystReviewAttentionHref } from '#lib/analysis/analyst-review-attention.ts';

  let { summary }: { summary: DashboardAttentionSummary } = $props();

  const timing = $derived([
    summary.overdue && `${summary.overdue} overdue`,
    summary.changedSinceReview && `${summary.changedSinceReview} changed since review`,
    summary.expired && `${summary.expired} expired ${summary.expired === 1 ? 'decision' : 'decisions'}`,
  ].filter(Boolean).join(' · '));
  const hasCounts = $derived(summary.openCases > 0 || summary.watchlists > 0 || summary.waiting > 0);
  const preview = $derived(summary.items.slice(0, DASHBOARD_ATTENTION_PREVIEW_SIZE));
  const commonReason = $derived(preview.length > 1 && preview.every(item =>
    item.source === preview[0]?.source && item.detail === preview[0]?.detail && !item.dueAt)
    ? preview[0] : null);
</script>

<section class="attention card" aria-labelledby="dashboard-attention-title">
  <header>
    <h2 id="dashboard-attention-title" tabindex="-1">Attention needed</h2>
    <a class="text-link" href={analystReviewAttentionHref()}>Open review inbox</a>
  </header>
  {#if timing}<p>{timing}</p>{/if}
  <div class="contributors">
    {#if preview.length}
      {#if commonReason}<p class="shared-reason">{commonReason.caseLink ? '' : `${commonReason.source} · `}{commonReason.detail}</p>{/if}
      <ol aria-label="Items needing attention">
        {#each preview as item}
          {const record = $derived(item.caseLink)}
          {const reference = $derived(record && preview.some(other => other.caseLink?.domain === record.domain && other.caseLink.id !== record.id) ? caseNumber(record.id) : '')}
          <li>
            <p>
              <a href={item.href} aria-label={reference ? `${item.title} · ${reference}` : undefined}>{item.title}</a>
              {#if reference}<span>{reference}</span>{/if}
              {#if !commonReason}<span>{item.detail}</span>{/if}
              {#if item.dueAt}<span class="due">Due {formatEvidenceDate(item.dueAt)}</span>{/if}
              {#if record}<span>{statusLabel(record.status)}, updated <time datetime={record.updatedAt}>{formatEvidenceDate(record.updatedAt)}</time></span>{/if}
            </p>
            <div class="destination">
              {#if record}
                {const linkedCase = $derived(reference ? `${record.domain} · ${reference}` : record.domain)}
                {#if item.savedNotesHref}<a href={item.savedNotesHref} aria-label={`Saved notes for ${linkedCase}`}>Saved notes</a>{/if}
                <a href={caseWorkspaceHref(record.id)} aria-label={`Open Case for ${linkedCase}`}>Case</a>
              {:else if !commonReason}<span>{item.source}</span>{/if}
            </div>
          </li>
        {/each}
      </ol>
      {#if preview.length < summary.attentionNeeded}<p>First {preview.length} of {summary.attentionNeeded}. Open the review inbox for the rest.</p>{/if}
    {:else if summary.limitedReview}
      <p>No displayed Review Item requires attention.</p>
    {:else}
      <p>No current Review Item requires attention{hasCounts ? '' : ', and there are no open Cases or watchlists'}.</p>
    {/if}
    {#if summary.limitedReview}<p>The review inbox reached a display or source limit. Review counts do not cover omitted items.</p>{/if}
  </div>
</section>

<style>
  .attention { container-type:inline-size; min-width:0; margin-bottom:var(--section-gap); padding:clamp(12px,1.6vw,20px); }
  .attention>header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0 16px; }
  .attention>header a { display:flex; min-height:44px; align-items:center; font-size:var(--text-sm); font-weight:620; }
  .attention h2 { margin:0; font-size:var(--text-lg); }
  .attention>p,.contributors>p { margin:0 0 8px; color:var(--muted); font-size:var(--text-sm); font-variant-numeric:tabular-nums; line-height:1.45; }
  .contributors { min-width:0; }
  .contributors>p { margin:8px 0 0; }
  .contributors>.shared-reason { margin:0 0 8px; }
  ol { margin:0; padding:0; list-style:none; border-bottom:1px solid var(--border); }
  /* The subject, its reason and where it opens share one line while they fit. */
  li { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:0 14px; align-items:center; min-height:52px; padding:6px 0; border-top:1px solid var(--border); overflow-wrap:anywhere; }
  li p { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 12px; min-width:0; margin:0; }
  li a { color:var(--interface-accent); font-size:var(--text-sm); font-weight:600; text-decoration:underline; text-decoration-thickness:1px; text-decoration-color:color-mix(in srgb,currentColor 52%,transparent); text-underline-offset:.18em; }
  li a:is(:hover,:focus-visible) { text-decoration-color:currentColor; }
  li p>a { font-size:var(--text-md); font-weight:680; }
  li span { color:var(--muted); font-size:var(--text-sm); line-height:1.4; }
  li .due { color:var(--text); font-weight:620; }
  .destination { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:0 14px; max-width:14rem; text-align:end; }
  .destination a { display:inline-flex; align-items:center; min-height:44px; }
  @container (max-width:430px) {
    li:not(:has(.destination a)) { grid-template-columns:minmax(0,1fr); gap:4px; padding-block:10px; }
    .destination { justify-content:flex-start; max-width:none; text-align:start; }
    .destination span { font-size:var(--text-xs); }
    .destination:empty { display:none; }
  }
</style>
