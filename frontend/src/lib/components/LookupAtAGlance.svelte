<script lang="ts">
  import {
    type LookupAtAGlanceModel,
    type LookupAtAGlanceGroupId,
    type LookupAtAGlanceItem,
  } from '#lib/analysis/lookup-at-a-glance-model.ts';
  import { formatDate } from '#lib/analysis/lookup-display-shared.ts';
  import type { LookupPresentedReviewAction, LookupReviewActionModel } from '#lib/analysis/lookup-review-action-model.ts';
  import type { LookupSummarySignal } from '#lib/analysis/lookup-summary-model.ts';
  import { lookupQuestionsNeedingEvidence, type LookupClaimReadiness } from '#lib/analysis/lookup-claim-readiness.ts';
  import { requirementStateLabel } from '#lib/analysis/lookup-requirement-display.ts';
  import StatusMark from './StatusMark.svelte';

  let {
    compact = false, fast = false, reviewDeep,
    reviewActions,
    glance,
    signals,
    readiness,
    omittedComparisons = { conflicts: 0, uncertainties: 0 },
  }: {
    compact?: boolean; fast?: boolean; reviewDeep?:()=>void;
    reviewActions: LookupReviewActionModel;
    glance: LookupAtAGlanceModel;
    signals: readonly LookupSummarySignal[];
    readiness: LookupClaimReadiness;
    omittedComparisons?: Readonly<{ conflicts: number; uncertainties: number }> | undefined;
  } = $props();

  const availableSignals = $derived.by(() => {
    const priority = signals.filter((signal) => signal.tone !== 'neutral');
    return priority.length ? priority : signals;
  });
  let allSignalsOpen = $state(false);
  const notableSignals = $derived(allSignalsOpen ? availableSignals : availableSignals.slice(0, 4));
  const nextReviews = $derived(reviewActions.recommendedNextReviews);
  const furtherReviews = $derived(nextReviews.rankedItems.slice(nextReviews.displayedCount));
  let allReviewsOpen = $state(false);
  const openQuestions = $derived(lookupQuestionsNeedingEvidence(readiness));
  const metricGroups = $derived(glance.groups);
  const factsById = $derived(new Map(glance.items.map((item) => [item.factId, item])));
  let selectedMetricId = $state<LookupAtAGlanceGroupId | null>(null);
  const selectedMetric = $derived(
    metricGroups.find((metric) => metric.id === selectedMetricId && metric.count > 0) ?? null,
  );
  // A limitation that several listed facts share is stated once, above them.
  const sharedLimitations = $derived.by(() => {
    const labels = new Map<string, string[]>();
    for (const item of selectedMetric?.displayedItems ?? []) {
      for (const text of new Set([...item.limitations, ...item.contributors.flatMap((source) => source.limitations)])) {
        const known = labels.get(text);
        if (known) known.push(item.label); else labels.set(text, [item.label]);
      }
    }
    return new Map([...labels].filter(([, names]) => names.length > 1));
  });
  const NOTHING_SHARED: ReadonlyMap<string, readonly string[]> = new Map();
  const descriptionId = $props.id();

  // One existing unresolved question to check first: the existing ranking's
  // highest-priority disagreement, otherwise the first open question in its
  // existing order. Nothing is shown when neither exists.
  const GENERIC_STATUS = /^(?:|complete|not found|not supplied|partial|skipped|unavailable|unknown|unsupported)$/iu;
  type CheckFirst = Readonly<{
    kind: 'conflict' | 'requirement';
    question: string;
    sourceLabel: string;
    stateLabel: string;
    detail: string;
    href: `#${string}`;
    more: number;
  }>;
  const checkFirst = $derived.by((): CheckFirst | null => {
    const conflict = nextReviews.rankedItems.find((item) => item.id === 'review-priority-conflict' && item.basis === 'decision_fact');
    if (conflict) {
      const fact = conflict.contributingFactIds.map((id) => factsById.get(id)).find((item) => item !== undefined);
      return {
        kind: 'conflict',
        question: fact?.label ?? conflict.label,
        sourceLabel: 'Compare the sources',
        stateLabel: 'Conflicting results',
        detail: fact?.detail || conflict.reason,
        href: fact?.destination ?? conflict.href,
        more: openQuestions.length,
      };
    }
    const question = openQuestions.find((item) => item.requirements.length > 0);
    const requirement = question?.requirements[0];
    if (!question || !requirement) return null;
    if (requirementStateLabel(requirement, fast)==='Not requested in Fast') return {
      kind:'requirement', question:'Need website or DNS evidence?', sourceLabel:'Review Deep lookup options',
      stateLabel:'Not requested', detail:'Website checks are off in Fast.', href:requirement.href, more:openQuestions.length-1
    };
    const limitation = requirement.limitations[0] ?? '';
    return {
      kind: 'requirement',
      question: question.question,
      sourceLabel: requirement.label,
      stateLabel: requirementStateLabel(requirement),
      // Generic ledger status words only repeat the state label.
      detail: GENERIC_STATUS.test(limitation) ? '' : limitation,
      href: requirement.href,
      more: openQuestions.length - 1,
    };
  });

  let findings = $state(false);
  let questionsPanel = $state<HTMLDetailsElement>();
  let reviewsPanel = $state<HTMLDetailsElement>();
  let previousPanels = { questions:false, reviews:false, metric:null as LookupAtAGlanceGroupId | null };
  let questionId = $state('');
  const questionIndex = $derived(Math.max(0, openQuestions.findIndex(question => question.id === questionId)));

  function showFindings() {
    if (!findings) {
      previousPanels = { questions:!!questionsPanel?.open, reviews:!!reviewsPanel?.open, metric:selectedMetricId };
      selectedMetricId = metricGroups.find(group => group.id === 'disagreements' && group.count)?.id
        ?? metricGroups.find(group => group.id === 'unresolved' && group.count)?.id ?? null;
    } else selectedMetricId = previousPanels.metric;
    findings = !findings;
    if (questionsPanel) questionsPanel.open = findings || previousPanels.questions;
    if (reviewsPanel) reviewsPanel.open = findings || previousPanels.reviews;
  }

  function toggleMetric(metricId: LookupAtAGlanceGroupId): void {
    selectedMetricId = selectedMetricId === metricId ? null : metricId;
  }
</script>

{#snippet factDetail(item: LookupAtAGlanceItem, shared: ReadonlyMap<string, readonly string[]>)}
  {const sourceLimitations = $derived(new Set(item.contributors.flatMap((source) => source.limitations)))}
  <a class="metric-item-link" href={item.destination}>
    <strong>{item.label}</strong>
    <small><span class="state-label">{item.statePresentation.label}</span> · {item.detail}</small>
  </a>
  {#if item.contributors.length}
    <ul class="contributors" aria-label={`Contributors for ${item.label}`}>
      {#each item.contributors as contributor (contributor.id)}
        <li>
          <span class="contributor-heading">
            <strong>{contributor.label}</strong>
            <small>{contributor.provenancePresentation.label} · {contributor.evidencePresentation.label}</small>
          </span>
          <p class="source-time">Observed {#if contributor.observedAt}<time datetime={contributor.observedAt}>{formatDate(contributor.observedAt)}</time>{:else}time unavailable{/if}</p>
          {#each contributor.limitations.filter((text) => !shared.has(text)) as limitation}
            <p class="limitation"><strong>Limitation:</strong> {limitation}</p>
          {/each}
          {#if contributor.references.length}
            <ul class="technical-references" aria-label={`References for ${contributor.label}`}>
              {#each contributor.references as reference}<li><code>{reference}</code></li>{/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#each item.contradictions as contradiction}
    <p class="limitation"><strong>Disagreement:</strong> {contradiction}</p>
  {/each}
  {#each item.limitations.filter((text) => !shared.has(text) && !sourceLimitations.has(text)) as limitation}
    <p class="limitation fact-limitation"><strong>Limitation:</strong> {limitation}</p>
  {/each}
  <p class="action-facts">Technical reference: <code>{item.factId}</code></p>
  {#if item.references.length}
    <ul class="technical-references" aria-label={`References for ${item.label}`}>
      {#each item.references as reference}<li><code>{reference}</code></li>{/each}
    </ul>
  {/if}
{/snippet}

{#snippet reviewAction(nextAction: LookupPresentedReviewAction)}
  <article class="review-action">
    <a
      class="next-action"
      href={nextAction.href}
      data-action-id={nextAction.id}
      data-basis={nextAction.basis}
      data-contributing-fact-ids={nextAction.contributingFactIds.join(',')}
    >
      <strong>{nextAction.label}</strong>
      <span>{nextAction.reason}</span>
      <small>{nextAction.expectedOutcome}</small>
    </a>
    {#if nextAction.contributingFactIds.length}
      <details class="action-evidence">
        <summary>Evidence and sources<span class="sr-only"> for {nextAction.label}</span></summary>
        <ul class="metric-items">
          {#each nextAction.contributingFactIds as factId (factId)}
            {const item = $derived(factsById.get(factId))}
            <li class="metric-item" data-fact-id={factId}>
              {#if item}{@render factDetail(item, NOTHING_SHARED)}{:else}<p>Source details unavailable for <code>{factId}</code>.</p>{/if}
            </li>
          {/each}
        </ul>
      </details>
    {:else}
      <small class="contextual-note">{nextAction.basisLabel}; not an observed finding.</small>
    {/if}
  </article>
{/snippet}

<section class={['at-a-glance card',{compact}]} aria-labelledby="lookup-at-a-glance-title">
  <header class="glance-header">
    <div class={['finding-controls',{'sr-only':compact}]}>
      <h4 class="glance-intro" id="lookup-at-a-glance-title">Checks and disagreements</h4>
      {#if !compact}<button type="button" class="text-link" data-console-action="findings" onclick={showFindings}>
        {findings ? 'Restore overview' : 'Focus on findings'}
      </button>{/if}
    </div>
    {#if checkFirst}
      <section class="check-first" aria-labelledby={`${descriptionId}-check-first`} data-check-first-kind={checkFirst.stateLabel==='Not requested' ? 'omitted' : checkFirst.kind}>
        <h5 id={`${descriptionId}-check-first`}>Check first</h5>
        {#if !compact || checkFirst.kind==='conflict' || !checkFirst.detail}<p class="check-first-question">{checkFirst.question}</p>{/if}
        {#if checkFirst.stateLabel==='Not requested' && reviewDeep}
          <button class="text-link" type="button" onclick={reviewDeep}>{checkFirst.sourceLabel}</button>
        {:else}
        <a class="check-first-link" href={checkFirst.href} data-lookup-question-source>
          <strong>{checkFirst.sourceLabel}</strong>
          {#if !compact || checkFirst.kind==='conflict' || !checkFirst.detail}<span class="state-label">{checkFirst.stateLabel}</span>{/if}
        </a>
        {/if}
        {#if checkFirst.detail}<p class="check-first-detail">{checkFirst.detail}</p>{/if}
        {#if !compact && checkFirst.more>0}<p class="check-first-more">{checkFirst.more} more open question{checkFirst.more===1?'':'s'} below.</p>{/if}
      </section>
    {/if}
    <div class="metrics" role="group" aria-label="Evidence coverage and review cues">
      {#if compact}<strong class="coverage-caption">Checks</strong>{/if}
      {#each metricGroups.filter(metric => (!compact || metric.count || metric.id==='complete' || metric.id==='limited') && (!findings || metric.id === 'disagreements' || metric.id === 'unresolved')) as metric (metric.id)}
        {const countProps = $derived({
          'data-metric-id': metric.id,
          'data-tone': metric.presentation.tone,
          'data-count': metric.count,
          'data-displayed-count': metric.displayedItems.length,
          'data-omitted-count': metric.omittedCount,
          'aria-describedby': metric.count ? `${descriptionId}-${metric.id}` : undefined,
        })}
        {#snippet countLabel()}
          <span class="metric-value">
            <StatusMark name={metric.presentation.icon} size={18} className="metric-icon" />
            <strong>{metric.count}</strong>
          </span>
          <span class="metric-label">{#if compact && (metric.id==='complete'||metric.id==='limited')}{metric.id}<span class="sr-only"> checks</span>{:else if compact && metric.id==='unresolved'}unresolved<span class="sr-only"> items</span>{:else}{metric.presentation.label}{/if}</span>
        {/snippet}
        {#if metric.count}
          <button
            type="button"
            class={[`metric-trigger tone-${metric.presentation.tone}`, { selected: selectedMetricId === metric.id }]}
            {...countProps}
            aria-expanded={selectedMetricId === metric.id}
            aria-controls={selectedMetric ? 'lookup-metric-detail' : undefined}
            onclick={() => toggleMetric(metric.id)}
          >
            {@render countLabel()}
            <span class="sr-only">{selectedMetricId === metric.id ? 'Close' : 'Details'}</span>
          </button>
        {:else}
          <span class="metric-trigger" role="group" aria-label={`0 ${metric.presentation.label}`} title={metric.emptyMessage} {...countProps}>
            {@render countLabel()}
          </span>
        {/if}
        {#if metric.count}<span id={`${descriptionId}-${metric.id}`} class="sr-only">{metric.presentation.explanation}</span>{/if}
      {/each}
      {#if findings}<p class="metric-note">Showing disagreements and unresolved items.</p>{/if}
    </div>
  </header>

  {#if omittedComparisons.conflicts || omittedComparisons.uncertainties}
    <p class="summary-omissions">Counts cover comparisons in this summary. {omittedComparisons.conflicts} additional disagreement{omittedComparisons.conflicts === 1 ? '' : 's'} and {omittedComparisons.uncertainties} unresolved comparison{omittedComparisons.uncertainties === 1 ? '' : 's'} remain in <a href="#registry">registration sources</a> or <a href="#web-evidence">web and DNS evidence</a>.</p>
  {/if}

  {#if selectedMetric}
    <section
      class={`metric-detail tone-${selectedMetric.presentation.tone}`}
      id="lookup-metric-detail"
      aria-label={`${selectedMetric.presentation.label} detail`}
      data-selected-metric-id={selectedMetric.id}
    >
      <header>
        <strong>{selectedMetric.count} {selectedMetric.presentation.label}</strong>
        <p>{selectedMetric.presentation.explanation}</p>
        {#each sharedLimitations as [limitation, labels] (limitation)}
          <p class="limitation"><strong>Limitation for {labels.length === selectedMetric.displayedItems.length ? 'every fact below' : labels.join(', ')}:</strong> {limitation}</p>
        {/each}
      </header>
      {#if selectedMetric.displayedItems.length}
        <ul class="metric-items">
          {#each selectedMetric.displayedItems as item (item.factId)}
            <li class="metric-item" data-fact-id={item.factId}>
              {@render factDetail(item, sharedLimitations)}
            </li>
          {/each}
        </ul>
      {:else}
        <p>{selectedMetric.emptyMessage}</p>
      {/if}
      {#if selectedMetric.omittedCount > 0}
        <p class="metric-omitted">
          <strong>{selectedMetric.omittedCount}</strong> additional contributing fact{selectedMetric.omittedCount === 1 ? ' is' : 's are'} omitted from this summary.
          <a href={selectedMetric.destination}>Inspect source detail.</a>
        </p>
      {/if}
    </section>
  {/if}

  {#if !compact}
  {#if openQuestions.length}
    <details class="open-questions" bind:this={questionsPanel}>
      <summary>Questions needing evidence ({openQuestions.length})</summary>
      {#if openQuestions.length > 1}
        <nav class="question-nav" aria-label="Unresolved questions">
          <button type="button" class="btn small" aria-label="Previous question" onclick={() => questionId = openQuestions[(questionIndex + openQuestions.length - 1) % openQuestions.length]!.id}>Previous</button>
          <span>{questionIndex + 1} of {openQuestions.length}</span>
          <button type="button" class="btn small" data-console-action="questions" aria-label="Next question" onclick={() => questionId = openQuestions[(questionIndex + 1) % openQuestions.length]!.id}>Next</button>
          <button type="button" class="text-link" aria-pressed={!questionId} onclick={() => questionId = ''}>Show all</button>
        </nav>
      {/if}
      <ul aria-live="polite">
        {#each openQuestions.filter((_, index) => !questionId || index === questionIndex) as question (question.id)}
          <li>
            <strong>{question.question}</strong>
            {#if question.requirements.length}
              <ul>{#each question.requirements as requirement (requirement.id)}
                <li><a href={requirement.href} data-lookup-question-source>{requirement.label}</a><span> — {requirement.mode === 'local_review' ? 'local review' : 'source evidence'} · {requirementStateLabel(requirement, fast)}</span></li>
              {/each}</ul>
            {:else}<a href={question.href} data-lookup-question-source>Review the conflicting or limited sources</a>{/if}
          </li>
        {/each}
      </ul>
    </details>
  {/if}

  <details class="glance-details" bind:this={reviewsPanel}>
    <summary>Observations and next reviews</summary>
    {@render overviewReviews()}
  </details>
  {/if}
</section>

{#snippet overviewReviews()}

  <div class="glance-grid independent-grid">
    <section aria-labelledby="lookup-key-findings-title">
      <h5 id="lookup-key-findings-title">Current observations</h5>
      {#if notableSignals.length}
        <ul class="signals">
          {#each notableSignals as signal}
            <li class={`tone-${signal.tone}`}>
              <span aria-hidden="true"></span>
              <div><strong>{signal.label}</strong>{#if signal.detail}<small>{signal.detail}</small>{/if}</div>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="empty">No compact observation is available. Review the source-quality section before drawing a conclusion.</p>
      {/if}
      {#if availableSignals.length > 4}<button type="button" class="btn small" aria-expanded={allSignalsOpen} onclick={() => allSignalsOpen = !allSignalsOpen}>{allSignalsOpen ? 'Show fewer observations' : `Show all ${availableSignals.length} observations (${notableSignals.length} shown)`}</button>{/if}
    </section>

    <section aria-labelledby="lookup-next-review-title">
      <h5 id="lookup-next-review-title">Next review</h5>
      {#if nextReviews.displayedItems.length}
        <p class="action-counts" data-action-counts>
          <strong>{nextReviews.displayedCount}</strong> priority review{nextReviews.displayedCount === 1 ? '' : 's'}.
          {#if furtherReviews.length}<span>{furtherReviews.length} further review{furtherReviews.length === 1 ? '' : 's'} available below.</span>{/if}
        </p>
        <div
          class="next-actions"
          data-total={nextReviews.total}
          data-displayed-count={nextReviews.displayedCount}
          data-omitted-count={nextReviews.omittedCount}
          data-contributing-fact-ids={nextReviews.contributingFactIds.join(',')}
        >
          {#each nextReviews.displayedItems as nextAction (nextAction.id)}
            {@render reviewAction(nextAction)}
          {/each}
        </div>
        {#if furtherReviews.length}
          <details class="further-reviews" bind:open={allReviewsOpen}>
            <summary>More reviews ({furtherReviews.length})</summary>
            {#if allReviewsOpen}
              <div class="additional-actions">
                {#each furtherReviews as nextAction (nextAction.id)}{@render reviewAction(nextAction)}{/each}
              </div>
            {/if}
          </details>
        {/if}
      {:else}
        <p class="empty">No contextual action is available from the settled evidence. Review source coverage and freshness next.</p>
      {/if}
    </section>
  </div>
{/snippet}

<style>
  .compact.at-a-glance .glance-header{display:flex;gap:10px;flex-direction:column;align-items:stretch}
  .compact.at-a-glance .glance-header .metrics{border:0;padding:0;display:flex;flex-wrap:wrap;align-items:center;gap:0 25px;width:100%;max-width:none}
  .compact.at-a-glance .check-first{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 14px;border:0;border-left:3px solid var(--amber);padding:8px 14px;border-radius:0}
  .compact.at-a-glance .check-first :is(p,h5,a){margin:0;font-size:.89rem;line-height:1.6}
  .compact.at-a-glance .check-first h5,.compact.at-a-glance .metric-note{display:none}
  .compact.at-a-glance .check-first .check-first-question{font-weight:560}
  .compact.at-a-glance .check-first a{display:flex;gap:8px}
  .compact.at-a-glance .metrics .metric-trigger{display:flex;align-items:center;gap:6px;min-width:0;border:0;text-align:start;min-height:38px;margin:0;padding:0;background:none;font-size:.87rem}
  .compact.at-a-glance .metrics button.metric-trigger:hover{text-decoration:underline;text-underline-offset:4px}
  .compact.at-a-glance .metrics .metric-trigger strong{font:570 .94rem/1.2 var(--mono)}
  .compact.at-a-glance .metric-label{font-weight:480}
  @media(max-width:600px){.compact.at-a-glance .glance-header .metrics{display:grid;grid-template-columns:1fr 1fr;gap:0 5px}.compact.at-a-glance .metrics .metric-trigger{min-height:40px}}
  @media(max-width:400px){
    .compact.at-a-glance .metrics .metric-trigger :global(.metric-icon){display:none}
    .compact.at-a-glance .metrics .metric-label{font-size:.8rem}
  }

  .finding-controls,.question-nav { display:flex; flex-wrap:wrap; gap:4px 12px; align-items:center; justify-content:space-between }
  .finding-controls button,.question-nav button { font-size:var(--text-xs); min-height:40px }
  .question-nav { justify-content:start; font-size:var(--text-xs); margin-block:8px }
  @media print { .finding-controls button,.question-nav { display:none } }
  .check-first { display: grid; gap: 3px; min-width: 0; }
  .check-first h5 { margin: 0; font-size: var(--text-xs); color:var(--muted); }
  .check-first .check-first-question { font:650 var(--text-md)/1.35 var(--font-heading); }
  .check-first .check-first-more { font-size:var(--text-xs); }
  .check-first p { margin: 0; min-width: 0; overflow-wrap: anywhere; font-size: var(--text-sm); line-height: 1.45; }
  .check-first-link { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-height: 44px; align-content: center; min-width: 0; overflow-wrap: anywhere; }
  .check-first-link strong { color: var(--accent); font-size: var(--text-sm); text-decoration: underline; text-underline-offset: 3px; }
  .check-first-link .state-label { color: var(--text); font-size: var(--text-xs); font-weight: 600; text-decoration: none; }
  .check-first-detail, .check-first-more { color: var(--muted); }
  .open-questions { border-block-start: 1px solid var(--border); }
  .open-questions summary { min-height: 44px; padding-block: 12px; cursor: pointer; font-weight: 650; font-size: var(--text-sm); }
  .open-questions ul { display: grid; gap: 12px; padding-inline-start: 20px; font-size: var(--text-sm); }
  .open-questions ul ul { gap: 8px; margin-top: 8px; }
  .open-questions li { min-width: 0; overflow-wrap: anywhere; }
  .open-questions span { color: var(--muted); }
  .at-a-glance{container-type:inline-size;min-width:0;padding:var(--card-pad);border-color:var(--border)}
  .glance-details{margin-block-start:8px;border-block-start:1px solid var(--border)}
  .glance-details>summary{min-height:44px;align-content:center;color:var(--accent);font:600 var(--text-sm) var(--font-heading);overflow-wrap:anywhere}
  .glance-header{display:grid;grid-template-columns:minmax(0,.9fr) minmax(445px,1.3fr);align-items:start;gap:12px 24px;margin-bottom:12px}
  .glance-header:has(.check-first) .finding-controls{grid-column:1/-1}
  .glance-header:has(.check-first) .metrics{padding-left:20px;border-left:1px solid var(--border)}
  h4{margin:0;min-width:0;font:700 var(--text-lg) var(--font-heading)}
  .metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;min-width:0;width:100%}
  .metric-trigger{display:grid;grid-template-columns:auto minmax(0,1fr);min-width:0;min-height:44px;align-items:center;gap:7px;padding:7px 9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);color:var(--muted);font:var(--text-xs) var(--font-sans);text-align:left;cursor:pointer}
  span.metric-trigger{cursor:default;border-color:transparent;background:none}
  button.metric-trigger .metric-label{color:var(--interface-accent);font-weight:650}
  button.metric-trigger:hover{border-color:var(--border-strong);background:var(--control-hover)}
  .metric-trigger.selected{border-color:var(--accent);background:var(--selection-surface)}
  .metric-trigger:focus-visible{outline:2px solid var(--focus);outline-offset:2px}

  .metric-value{display:inline-flex;align-items:center;gap:6px;min-width:0}
  .metric-label{font-weight:560;min-width:0;overflow-wrap:break-word}
  .metric-value>strong{color:var(--text);font:700 var(--text-md) var(--font-heading);font-variant-numeric:tabular-nums}
  .metrics .tone-caution:not([data-count="0"]) .metric-value>strong,.metrics .tone-caution:not([data-count="0"]) :global(.metric-icon){color:var(--amber)}
  .metrics .tone-conflict:not([data-count="0"]) .metric-value>strong,.metrics .tone-conflict:not([data-count="0"]) :global(.metric-icon){color:var(--danger)}
  .metric-detail{min-width:0;margin-top:10px;padding:12px 0;border-top:1px solid var(--border-strong)}
  .metric-detail>header>strong{color:var(--text);font:700 var(--text-xs) var(--font-sans)}
  .metric-detail p{margin:6px 0 0;color:var(--muted);font:var(--text-xs) var(--font-sans);line-height:1.5}
  .metric-items{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:16px 24px;margin:8px 0 0;padding:0;list-style:none}
  .metric-item{min-width:0;padding:10px 0;border-top:1px solid var(--border)}
  .metric-item-link{display:grid;gap:3px;min-width:0;text-decoration:none}
  .metric-item-link strong,.metric-item-link small,.contributor-heading strong,.contributor-heading small{overflow-wrap:anywhere}
  .metric-item-link>strong{font-size:var(--text-xs)}
  .metric-item-link>small{color:var(--muted);font:var(--text-xs) var(--font-sans);line-height:1.5}
  .state-label{color:var(--text);font-weight:700}
  .contributors{display:grid;gap:5px;margin:7px 0 0;padding:7px 0 0;border-top:1px solid var(--border);list-style:none}
  .contributors>li{min-width:0}
  .contributor-heading{display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 7px;min-width:0}
  .contributor-heading strong{color:var(--text);font-size:var(--text-xs)}
  .contributor-heading small{color:var(--muted);font:var(--text-xs) var(--font-sans)}
  .limitation{margin:6px 0 0;padding-left:9px;border-left:1px solid var(--amber);color:var(--muted);font-size:var(--text-xs);line-height:1.5;overflow-wrap:anywhere}
  .limitation strong{color:var(--text);font-weight:600}
  .fact-limitation{margin-top:7px}
  .metric-detail .metric-omitted{overflow-wrap:anywhere}
  .metric-omitted a{white-space:normal}
  .metric-note{grid-column:1/-1;max-width:none;margin:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45;text-align:right;overflow-wrap:anywhere}
  .glance-grid{grid-template-columns:minmax(0,1fr);gap:16px 24px;margin-top:16px}
  .glance-grid>section{min-width:0;padding:16px 0 0;border-top:1px solid var(--border)}
  h5{margin:0 0 9px;font:700 var(--text-sm) var(--font-heading)}
  .signals{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:0;padding:0;list-style:none}
  .signals li{display:grid;grid-template-columns:8px minmax(0,1fr);gap:8px;min-width:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .signals li>span{width:7px;height:7px;margin-top:4px;border:2px solid var(--muted);border-radius:50%}
  .signals .tone-danger>span{border-color:var(--danger)}
  .signals .tone-warn>span{border-color:var(--amber)}
  .signals .tone-good>span{border-color:var(--accent2)}
  .signals strong,.signals small{display:block;overflow-wrap:anywhere}
  .signals strong{color:var(--text);font-size:var(--text-xs)}
  .signals small{margin-top:2px;color:var(--muted)}
  .next-action{display:grid;gap:5px;max-width:78ch}
  .next-actions{display:grid}
  .review-action{min-width:0;padding:12px 0;border-top:1px solid var(--border)}
  .review-action:first-child{border-top:0}
  .next-action strong{color:var(--accent);font:700 var(--text-xs) var(--font-heading)}
  .next-action span,.next-action small{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .next-action small{color:var(--text)}
  .action-counts{margin:0 0 7px;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}.action-counts span{display:block}.action-counts strong{color:var(--text)}
  .action-evidence{margin-top:6px}
  .action-evidence summary,.further-reviews>summary{display:list-item;min-height:44px;align-content:center;width:fit-content;max-width:100%;color:var(--accent);font:600 var(--text-xs) var(--font-heading);cursor:pointer;overflow-wrap:anywhere}
  .further-reviews{border-top:1px solid var(--border)}
  .action-facts,.source-time,.contextual-note{display:block;margin:6px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5;overflow-wrap:anywhere}
  .technical-references{display:grid;gap:4px;margin:6px 0 0;padding-left:18px;color:var(--muted);font-size:var(--text-xs);overflow-wrap:anywhere}
  .technical-references code,.action-facts code{font-size:inherit}
  .empty{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  @container(max-width:760px){
    .glance-header{grid-template-columns:minmax(0,1fr)}
    .glance-header:has(.check-first) .metrics{padding:0;border:0}
    .check-first{padding-bottom:10px;border-bottom:1px solid var(--border)}
    .metric-note{text-align:left}
  }
  @container(max-width:420px){
    .glance-header{gap:var(--space-2);margin-bottom:var(--space-2)}
    .check-first{padding-bottom:var(--space-2)}
    .metric-trigger{grid-template-columns:minmax(0,1fr);grid-template-areas:"value" "label";gap:2px 6px;padding-block:4px}
    .metric-trigger,.metric-value>strong{line-height:1.2}
    .metric-value{grid-area:value}
    .metric-label{grid-area:label}
  }
  @container(max-width:280px){
    .metric-trigger{padding-inline:5px}
    .metric-label{font-size:var(--text-2xs)}
  }
  @container(max-width:240px){
    .metrics{grid-template-columns:minmax(0,1fr)}
  }
  @media(max-width:520px){
    .signals{grid-template-columns:minmax(0,1fr)}
    .metric-items{grid-template-columns:minmax(0,1fr)}
  }
  .compact.at-a-glance {padding:0; background:transparent; border:0; border-radius:0; box-shadow:none}
  .compact.at-a-glance .glance-header{gap:4px}
  .compact.at-a-glance .glance-header .metrics{display:flex; gap:0 14px;justify-content:flex-start;flex-wrap:wrap;align-items:center}
  .coverage-caption{font:650 .85rem/1.45 var(--font-sans)}
  .compact.at-a-glance .metrics .metric-trigger strong{font:650 .87rem/1.3 var(--font-sans);font-variant-numeric:tabular-nums}
  .compact.at-a-glance .metrics .metric-trigger{gap:4px;min-height:42px}
  .compact.at-a-glance .metrics button.metric-trigger .metric-label{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:4px;text-decoration-color:var(--border-strong)}
  .compact.at-a-glance .metrics .metric-trigger.selected .metric-label{text-decoration-color:var(--interface-accent);text-decoration-thickness:2px}
  .compact.at-a-glance .check-first{padding:4px 10px;gap:0 10px}
  .compact.at-a-glance .check-first[data-check-first-kind=omitted]{border:0;padding:0;gap:0 8px;color:var(--muted)}
  @media(max-width:600px){
    .compact.at-a-glance .glance-header .metrics{gap:0 10px}
    .compact .coverage-caption {position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  }
</style>
