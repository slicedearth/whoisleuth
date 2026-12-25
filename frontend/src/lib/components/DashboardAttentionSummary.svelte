<script lang="ts">
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { DASHBOARD_ATTENTION_PREVIEW_SIZE, type DashboardAttentionSummary } from '#lib/analysis/dashboard-workspace-state.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { statusLabel } from '#lib/analysis/case-record-decisions.ts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import { analystReviewAttentionHref } from '#lib/analysis/analyst-review-attention.ts';
  import { ANALYST_REVIEW_QUEUE_OPTIONS } from '#lib/analysis/analyst-review-queues.ts';

  let { summary }: { summary: DashboardAttentionSummary } = $props();

  const queueLabels = Object.fromEntries(ANALYST_REVIEW_QUEUE_OPTIONS.map(option => [option.value, option.label]));
  const metrics = $derived([
    { label: 'Overdue', value: summary.overdue, detail: 'Review Items whose explicit due time has arrived.' },
    { label: queueLabels.changed, value: summary.changedSinceReview, detail: 'Items whose evidence changed after a saved decision, or can no longer support it.' },
    { label: queueLabels.waiting, value: summary.waiting, detail: 'Items that depend on evidence, a provider or a later date. Some can also need action now.' },
    { label: summary.expired === 1 ? 'Expired decision' : 'Expired decisions', value: summary.expired, detail: 'Time-bounded expectations or suppressions that have returned to review.' },
    { label: summary.openCases === 1 ? 'Open Case' : 'Open Cases', value: summary.openCases, detail: 'Saved Cases whose Case status is not resolved.' },
    { label: summary.watchlists === 1 ? 'Watchlist' : 'Watchlists', value: summary.watchlists, detail: 'Saved change-tracking lists, whether or not they currently project a change.' },
  ]);
  // An all-zero grid repeats the empty message; counts return as soon as any is non-zero.
  const counts = $derived(metrics.filter(metric => metric.value > 0));
  const empty = $derived(metrics.filter(metric => metric.value === 0));
  const hasCounts = $derived(counts.length > 0);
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
  {#if summary.attentionNeeded > 0}<p>{summary.attentionNeeded} {summary.limitedReview ? 'displayed' : 'retained'} review {summary.attentionNeeded === 1 ? 'item' : 'items'} awaiting attention.</p>{/if}
  <div class="attention-body">
  <div class="contributors">
    {#if preview.length}
      {#if commonReason}<p class="shared-reason">{commonReason.source} · {commonReason.detail}</p>{/if}
      <ol class={{ compact: Boolean(commonReason) }} aria-label="Items needing attention">
        {#each preview as item}
          {const record = $derived(item.caseLink)}
          {const reference = $derived(record && preview.some(other => other.caseLink?.domain === record.domain && other.caseLink.id !== record.id) ? caseNumber(record.id) : '')}
          <li>
            <div class="subject">
              <a href={item.href} aria-label={reference ? `${item.title} · ${reference}` : undefined}>{item.title}</a>
              {#if record}
                <span>{reference ? `${reference} · ` : ''}{statusLabel(record.status)} · Updated <time datetime={record.updatedAt}>{formatEvidenceDate(record.updatedAt)}</time></span>
              {/if}
            </div>
            {#if record}
              {const linkedCase = $derived(reference ? `${record.domain} · ${reference}` : record.domain)}
              <div class="case-actions">
                <a href={caseWorkspaceHref(record.id)}>Open Case<span class="sr-only"> for {linkedCase}</span></a>
                {#if item.savedNotesHref}
                  <a href={item.savedNotesHref}>Saved notes<span class="sr-only"> for {linkedCase}</span></a>
                {/if}
              </div>
            {/if}
            {#if !commonReason}<span class="source">{item.source}{#if item.dueAt} · Due {formatEvidenceDate(item.dueAt)}{/if}</span>
            <small>{item.detail}</small>{/if}
          </li>
        {/each}
      </ol>
      {#if summary.truncated || preview.length < summary.items.length}<p>Showing the first {preview.length} items. Open the review inbox for more.</p>{/if}
    {:else if summary.limitedReview}
      <p>No displayed Review Item requires attention.</p>
    {:else}
      <p>No current Review Item requires attention{hasCounts ? '' : ', and there are no open Cases or watchlists'}.</p>
    {/if}
    {#if summary.limitedReview}<p>The review inbox reached a display or source limit. Review counts do not cover omitted items.</p>{/if}
  </div>
  {#if hasCounts}<div class="attention-grid" role="group" aria-label="Review counts">
    {#each counts as metric}
      <article>
        <strong>{metric.value}</strong>
        <span>{metric.label}</span>
        <span class="sr-only">{metric.detail}</span>
      </article>
    {/each}
    {#if empty.length}
      <details>
        <summary>Categories with no items ({empty.length})</summary>
        {#each empty as metric}<p><strong>0</strong> {metric.label} · {metric.detail}</p>{/each}
      </details>
    {/if}
  </div>{/if}
  </div>
</section>

<style>
  .attention { container-type:inline-size; min-width:0; display:grid; gap:6px; margin-bottom:var(--section-gap); padding:clamp(12px,1.6vw,20px); }
  .attention>header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 16px; }
  .attention>header a { display:flex; min-height:44px; align-items:center; font-size:var(--text-xs); font-weight:620; }
  .attention h2 { margin:0; font-size:var(--text-lg); }
  .attention >p { margin:-4px 0 6px; color:var(--muted); font-size:var(--text-xs); line-height:1.4; }
  .attention-body { display:grid; gap:8px; min-width:0; }
  .contributors { min-width:0; }
  .attention-grid { display:flex; flex-wrap:wrap; gap:6px 16px; padding-top:10px; border-top:1px solid var(--border); }
  .attention-grid article { display:flex; min-width:0; align-items:baseline; gap:6px; }
  .attention-grid strong { font-variant-numeric:tabular-nums; font-size:var(--text-sm); }
  .attention-grid span { color:var(--muted); font-size:var(--text-xs); overflow-wrap:anywhere; }
  .contributors ol { margin:0; padding:0; list-style:none; }
  .contributors li { display:grid; gap:3px 14px; align-items:baseline; padding:10px 0; border-top:1px solid var(--border); overflow-wrap:anywhere; }
  .contributors a { justify-self:start; color:var(--accent);font-size:var(--text-sm); font-weight:650; text-decoration:underline; text-underline-offset:.18em; }
  .contributors .subject>a{font-size:var(--text-md,var(--text-sm));font-weight:680;text-decoration-thickness:.09em}
  .contributors .case-actions a{color:var(--text);font-weight:500;text-decoration-color:var(--muted)}
  .contributors .case-actions a:is(:hover,:focus-visible){color:var(--interface-accent)}
  .subject { display:grid; min-width:0; gap:3px; }
  .case-actions { display:flex; flex-wrap:wrap; gap:0 14px; }
  .case-actions a { display:inline-flex; align-items:center; min-height:44px; font-size:var(--text-xs); }
  .contributors span,.contributors small,.contributors>p { color:var(--muted); font-size:var(--text-xs); line-height:1.45; }
  .contributors>p { margin:4px 0; }
  .contributors a{font-weight:600;text-decoration-thickness:1px;text-decoration-color:color-mix(in srgb,currentColor 52%,transparent)}
  .contributors a:is(:hover,:focus-visible){text-decoration-color:currentColor}
  .contributors .shared-reason{margin-block:4px 10px}
  .contributors .compact li{align-items:center;min-height:48px;padding:8px 0}
  .attention-grid details{grid-column:1/-1;min-width:0;color:var(--muted);font-size:var(--text-xs)}
  .attention-grid details[open]{flex-basis:100%}
  .attention-grid summary{min-height:44px;align-content:center}
  .attention-grid{align-items:center}
  @container(min-width:430px) {
    .contributors li { grid-template-columns:minmax(0,1fr) minmax(0,auto); }
    .contributors small { grid-column:1/-1; }
    .contributors li:has(.case-actions) .source { grid-column:1; }
    .contributors li:has(.case-actions) { align-items:center; row-gap:0; }
    .case-actions { grid-column:2; grid-row:1; justify-self:end; }
  }
  @container(max-width:600px) {
    .attention-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px 10px; }
    .attention-grid span { font-size:var(--text-2xs); }
  }
</style>
