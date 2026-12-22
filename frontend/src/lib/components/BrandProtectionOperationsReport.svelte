<script lang="ts">
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  import {
    brandProtectionOperationsReportFilename,
    buildBrandProtectionOperationsReport,
    buildBrandProtectionOperationsReview,
    operationsReportWindowBounds,
    serializeBrandProtectionOperationsReport,
    type OperationsReportSourceState,
    type OperationsReportWindow,
  } from '#lib/analysis/brand-protection-operations-report.ts';
  import OperationsContributors from './OperationsContributors.svelte';
  import OperationsCaseScope from './OperationsCaseScope.svelte';
  import { followUpCohort } from '#lib/analysis/follow-up-cohort.ts';
  import CaseRecipientHistory from './CaseRecipientHistory.svelte';

  let {
    records,
    sourceState,
  }: {
    records: readonly CaseRecord[];
    sourceState: OperationsReportSourceState;
  } = $props();

  let horizon = $state(24), showFollowUps = $state(false);
  let audience = $state<'analyst' | 'operations' | 'executive'>('analyst');
  let window = $state<OperationsReportWindow>('30d');
  let reviewNow = $state(new Date().toISOString());
  const cohort = $derived(sourceState === 'ready' && showFollowUps && Number.isInteger(horizon) && horizon>=1 && horizon<=8760
    ? followUpCohort(records,operationsReportWindowBounds(window, reviewNow),horizon) : null);

  let message = $state('');
  const review = $derived(buildBrandProtectionOperationsReview(records, { sourceState, window, now: reviewNow }));
  const report = $derived(review.report);
  const counts = $derived(report.counts);

  function downloadReport() {
    try {
      reviewNow = new Date().toISOString();
      const current = buildBrandProtectionOperationsReport(records, { sourceState, window, now: reviewNow });
      const content = serializeBrandProtectionOperationsReport(current);
      downloadLocalFile(new Blob([content], { type: 'application/json;charset=utf-8' }), brandProtectionOperationsReportFilename(current.generatedAt));
      message = 'Exported aggregate recorded-action counts. No response was submitted.';
    } catch (cause) {
      message = cause instanceof Error ? cause.message : 'Could not export the operations report.';
    }
  }

  function windowLabel() {
    if (window === 'all') return 'all retained typed lifecycle events';
    return `typed lifecycle events from the last ${window.replace('d', '')} days`;
  }

  function durationLabel(value: number | null): string {
    if (value === null) return 'withheld';
    if (value < 3_600) return `${value}s`;
    return `${Math.round(value / 3_600 * 10) / 10}h`;
  }
</script>

<section class="operations-report card" aria-labelledby="operations-report-title" aria-busy={sourceState === 'loading'}>
  <header>
    <div>
      <p class="eyebrow">Recorded outcomes</p>
      <h2 id="operations-report-title">Case action summary</h2>
      <p>Counts come from the action states recorded in each Case.</p>
    </div>
    <button class="btn" type="button" onclick={downloadReport} disabled={sourceState !== 'ready'}>Export aggregate JSON</button>
  </header>

  <fieldset class="report-controls">
    <legend>Report view</legend>
    <label class="field">Audience
      <select bind:value={audience}>
        <option value="analyst">Analyst follow-up</option>
        <option value="operations">Operations workload</option>
        <option value="executive">Executive summary</option>
      </select>
    </label>
    <label class="field">Time window
      <select bind:value={window} onchange={() => { reviewNow = new Date().toISOString(); }}>
        <option value="7d">Last 7 days</option>
        <option value="30d">Last 30 days</option>
        <option value="90d">Last 90 days</option>
        <option value="all">All retained time</option>
      </select>
    </label>
  </fieldset>

  {#if sourceState === 'loading'}
    <p class="source-state" role="status">Loading Case action records. Counts are withheld until the source settles.</p>
  {:else if sourceState === 'unavailable'}
    <p class="source-state unavailable" role="alert">Case action records are unavailable. No zero, absence, submission, or outcome conclusion is shown.</p>
  {:else if counts}
    <p class="scope"><strong>{counts.actions}</strong> current action record{counts.actions === 1 ? '' : 's'} across <strong>{counts.casesWithActions}</strong> of <strong>{counts.casesInspected}</strong> inspected Case{counts.casesInspected === 1 ? '' : 's'} · {windowLabel()}.</p>

    {#if audience === 'analyst'}
      <div class="metric-grid" role="group" aria-label="Analyst follow-up counts">
        <article class={{ attention: counts.overdue > 0 }}><strong>{counts.overdue}</strong><span>Overdue</span><small>Non-terminal actions with a past due date</small></article>
        <article class={{ attention: counts.followUpDue > 0 }}><strong>{counts.followUpDue}</strong><span>Follow-up due</span><small>Non-terminal actions with a reached follow-up date</small></article>
        <article><strong>{counts.readyForReview}</strong><span>Ready for review</span><small>Readiness is distinct from review or authorisation</small></article>
        <article><strong>{counts.submitted}</strong><span>Submitted</span><small>State explicitly recorded as submitted</small></article>
      </div>
    {:else if audience === 'operations'}
      <div class="metric-grid" role="group" aria-label="Operations workload counts">
        <article><strong>{counts.drafting}</strong><span>Drafting</span><small>Current drafting action records</small></article>
        <article><strong>{counts.authorised}</strong><span>Authorised</span><small>Explicitly authorised action records</small></article>
        <article><strong>{counts.acknowledged}</strong><span>Acknowledged</span><small>Explicitly acknowledged records</small></article>
        <article><strong>{counts.independentEffectReviews}</strong><span>Independent reviews</span><small>Separately attributed observed-effect reviews</small></article>
      </div>
    {:else}
      <div class="metric-grid" role="group" aria-label="Executive recorded outcome counts">
        <article><strong>{counts.casesWithActions}</strong><span>Cases with actions</span><small>Denominator: {counts.casesInspected} inspected Cases</small></article>
        <article><strong>{counts.terminal}</strong><span>Terminal actions</span><small>Recorded terminal state; check independent change separately</small></article>
        <article><strong>{counts.withProviderOutcome}</strong><span>Typed provider outcomes</span><small>Actions with a separately typed provider outcome</small></article>
        <article><strong>{counts.independentChangedReviews}</strong><span>Independent changed reviews</span><small>Point-in-time reviews recording changed, not a success rate</small></article>
      </div>
    {/if}

    {#key window}<OperationsContributors contributors={review.contributors} omitted={review.contributorsOmitted} />{/key}
    <OperationsCaseScope {records} {sourceState} />

    <details>
      <summary>Exact current-state and action-type counts</summary>
      <div class="exact-grid">
        <section>
          <h3>Current states</h3>
          <dl>{#each Object.entries(report.states || {}) as [label, value]}<div><dt>{label.replaceAll('_', ' ')}</dt><dd>{value}</dd></div>{/each}</dl>
        </section>
        <section>
          <h3>Action types</h3>
          <dl>{#each Object.entries(report.actionTypes || {}) as [label, value]}<div><dt>{label.replaceAll('_', ' ')}</dt><dd>{value}</dd></div>{/each}</dl>
        </section>
      </div>
      <p class="omissions">Outside this view: {report.omissions.actionsOutsideWindow} action{report.omissions.actionsOutsideWindow === 1 ? '' : 's'} outside the selected window; {report.omissions.casesBeyondLimit} Case{report.omissions.casesBeyondLimit === 1 ? '' : 's'} beyond the cap; {report.omissions.actionsBeyondLimit} action{report.omissions.actionsBeyondLimit === 1 ? '' : 's'} beyond per-Case bounds; {report.omissions.actionsWithInvalidTime} invalid action time{report.omissions.actionsWithInvalidTime === 1 ? '' : 's'}.</p>
    </details>
    {#if report.durations}
      <details>
        <summary>Typed-event duration context</summary>
        <div class="duration-grid">
          <article><strong>Submission → provider outcome</strong><span>Median {durationLabel(report.durations.submissionToProviderOutcome.medianSeconds)}</span><small>Denominator {report.durations.submissionToProviderOutcome.denominator}; included {report.durations.submissionToProviderOutcome.included}; missing start {report.durations.submissionToProviderOutcome.omittedMissingStart}; missing end {report.durations.submissionToProviderOutcome.omittedMissingEnd}; ambiguous {report.durations.submissionToProviderOutcome.omittedAmbiguous}; ineligible {report.durations.submissionToProviderOutcome.ineligible}.</small></article>
          <article><strong>Provider-reported resolution → independent change</strong><span>Median {durationLabel(report.durations.providerReportedResolutionToIndependentChange.medianSeconds)}</span><small>Denominator {report.durations.providerReportedResolutionToIndependentChange.denominator}; included {report.durations.providerReportedResolutionToIndependentChange.included}; missing start {report.durations.providerReportedResolutionToIndependentChange.omittedMissingStart}; missing end {report.durations.providerReportedResolutionToIndependentChange.omittedMissingEnd}; ambiguous {report.durations.providerReportedResolutionToIndependentChange.omittedAmbiguous}; ineligible {report.durations.providerReportedResolutionToIndependentChange.ineligible}.</small></article>
        </div>
        <p class="omissions">Retained-history omissions: {report.omissions.transitionEventsOmitted} action event{report.omissions.transitionEventsOmitted === 1 ? '' : 's'}; {report.omissions.observedEffectReviewsOmitted} independent review{report.omissions.observedEffectReviewsOmitted === 1 ? '' : 's'}. Durations are local descriptive context only, not service levels or provider rankings.</p>
      </details>
    {/if}
  {/if}

  <details>
    <summary>Definitions and limitations</summary>
    <ul class="limitations">{#each report.limitations as limitation}<li>{limitation}</li>{/each}</ul>
  </details>
  {#if message}<p class="message" role="status">{message}</p>{/if}
  {#if sourceState === 'ready' && audience === 'analyst'}
    <details bind:open={showFollowUps}>
      <summary>What did later checks show?</summary>
      <p>One entry per exact object in each Case, measured from its first recorded submission in this window. Provider replies do not count as observations.</p>
      <label>Minimum hours after submission <input type="number" min="1" max="8760" step="1" bind:value={horizon} /></label>
      <button type="button" class="btn" onclick={() => {horizon=24;}}>24 hours</button>
      <button type="button" class="btn" onclick={() => {horizon=168;}}>7 days</button>
      {#if cohort}
        {const n = $derived(cohort.counts)}
        <p>This is the latest check at or after {horizon} hours and before the report closes, not a reading at exactly {horizon} hours.</p>
        <p role="status">Not reproduced at latest comparable check: {n.notReproduced} of {cohort.due} due. {cohort.unresolved} of those due remain unresolved.</p>
        <p>Eligible: {cohort.eligible} · not yet due: {n.pending} · later observed: {n.observed} · reappeared: {n.returned}.</p>
        <p>No recheck: {n.missing} · early only: {n.early} · inconclusive: {n.unobservable}. Submissions without exact scope: {cohort.unscoped}.</p>
        <p>Check missing observations before interpreting the counts. These snapshots do not establish continuous removal or its cause.</p>
      {:else}<p>Enter a whole number from 1 to 8,760 hours.</p>{/if}
    </details>
  {/if}
  {#if sourceState === 'ready'}<CaseRecipientHistory {records} window={operationsReportWindowBounds(window, reviewNow)} windowLabel={windowLabel()} />{/if}
</section>

<style>
  .operations-report{display:grid;gap:14px;margin-top:14px;padding:var(--card-pad)}
  header{display:flex;align-items:start;justify-content:space-between;gap:18px}h2,p{margin:0}header h2{margin-top:3px;font:700 var(--text-lg) var(--font-heading)}header p:last-child{max-width:760px;margin-top:7px;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .report-controls{display:flex;flex-wrap:wrap;gap:12px;padding:12px;border:1px solid var(--border);border-radius:var(--radius-md)}.report-controls legend{padding:0 5px;color:var(--muted);font:600 var(--text-2xs) var(--mono)}.report-controls label{min-width:min(220px,100%)}
  .source-state,.scope{padding:11px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);font-size:var(--text-sm);line-height:1.5}.source-state{color:var(--muted)}.source-state.unavailable{border-color:var(--muted);border-style:dotted;color:var(--muted)}
  .metric-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.metric-grid article{display:grid;min-width:0;gap:4px;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.metric-grid article.attention{border-color:rgb(var(--amber-rgb) / .45)}.metric-grid strong{font:750 var(--text-xl) var(--mono)}.metric-grid span{font:700 var(--text-xs) var(--mono)}.metric-grid small{color:var(--muted);font-size:var(--text-2xs);line-height:1.4;overflow-wrap:anywhere}
  .duration-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}.duration-grid article{display:grid;gap:5px;min-width:0;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.duration-grid strong,.duration-grid span{font:700 var(--text-xs) var(--mono)}.duration-grid small{color:var(--muted);line-height:1.5}
  details{border-top:1px solid var(--border);padding-top:11px}summary{cursor:pointer;font:650 var(--text-xs) var(--font-heading)}.exact-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:12px}.exact-grid h3{margin:0 0 7px;font:700 var(--text-sm) var(--font-heading)}dl{display:grid;gap:5px;margin:0}dl div{display:flex;justify-content:space-between;gap:10px;padding-bottom:4px;border-bottom:1px dotted var(--border);font-size:var(--text-xs)}dt{overflow-wrap:anywhere}dd{margin:0;font:700 var(--text-xs) var(--mono)}.omissions,.limitations,.message{margin-top:10px;color:var(--muted);font-size:var(--text-xs);line-height:1.5}.limitations{padding-left:20px}.message{color:var(--accent)}
  @media(max-width:850px){.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(max-width:560px){header,.report-controls{display:grid}.metric-grid,.exact-grid,.duration-grid{grid-template-columns:1fr}header button,.report-controls select{width:100%}}
</style>
