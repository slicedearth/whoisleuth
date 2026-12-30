<script lang="ts">
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import { getContext } from 'svelte';
  import { CONSOLE_PRESENTATION_CONTEXT, type ConsolePresentationContext } from '../appearance.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  import { evidenceTime } from '#lib/analysis/evidence-time.ts';
  import { currentCaseEvidence } from '../../../../packages/cases/case-evidence-model.mts';
  import CollectionReceiptReview from './CollectionReceiptReview.svelte';
  import TimelineOverview from './TimelineOverview.svelte';
  import { inTimelinePeriod, type TimelinePeriod } from '../analysis/timeline-periods.ts';
  import {
    currentEvidenceSummary,
    deriveTimeline,
    evidenceSourceLabel,
    filterChangedOnly,
    formatChangeEntry,
    formatSnapshotValue,
    scanDepthLabel,
    snapshotFieldGroups
  } from '#lib/analysis/evidence-display.ts';

  let { record, onpincheckpoint, pinFeedback }: {
    record: CaseRecord;
    onpincheckpoint?: (snapshotId: string) => void;
    pinFeedback?: { caseId: string; snapshotId: string; message: string } | undefined;
  } = $props();
  const presentation = getContext<ConsolePresentationContext | undefined>(CONSOLE_PRESENTATION_CONTEXT);
  let timelineExpanded = $state(true);
  let changedOnly = $state(false);
  let period = $state<TimelinePeriod | null>(null);
  let expandedSnapshots = $state(new Set<string>());

  const summary = $derived(currentEvidenceSummary(record.evidenceHistory));
  const selection = $derived(currentCaseEvidence(record));
  const timeline = $derived(deriveTimeline(record.evidenceHistory));
  const matching = $derived(changedOnly ? filterChangedOnly(timeline) : timeline);
  const visibleTimeline = $derived(period ? matching.filter(entry => inTimelinePeriod(entry.snapshot.capturedAt, period!)) : matching);
  const filteredIncomparable = $derived(changedOnly && timeline.some(entry => entry.hasIncomparableChange && !matching.includes(entry)));

  function incomparableLabel(reasons: string[]) {
    if (reasons.includes('observation-context')) return 'Observation context differs';
    if ((reasons.includes('risk-model') || reasons.includes('opportunity-model')) && reasons.includes('scan-depth')) return 'Model and depth limit comparison';
    if (reasons.includes('opportunity-model')) return 'Opportunity models differ';
    if (reasons.includes('risk-model')) return 'Risk models differ';
    if (reasons.includes('scan-depth')) return 'Depth prevents comparison';
    if (reasons.includes('collection-quality')) return 'Collection limits comparison';
    return 'Comparison unavailable';
  }

  function incomparableNote(reasons: string[]) {
    const notes = [];
    if (reasons.includes('collection-quality')) notes.push('Some fields were unobserved, incomplete or lack comparable sources. Incomparable fields are not treated as additions or removals.');
    if (reasons.includes('observation-context')) notes.push('The submitted hostname differs. This is observation context and is not evidence that domain or infrastructure state changed.');
    if (reasons.includes('risk-model')) notes.push('Risk scores and factors use different or unversioned models, so their numeric difference is not treated as a domain change.');
    if (reasons.includes('opportunity-model')) notes.push('Opportunity scores and factors use different or unversioned models, so their numeric difference is not treated as a domain change.');
    if (reasons.includes('scan-depth')) notes.push('The capture depths differ, so unevaluated deep signals are not treated as additions or removals.');
    if (notes.length === 0) notes.push('The observations differ materially, but no reliable field-level comparison is available.');
    return notes.join(' ');
  }

  function date(value: string | null) {
    return evidenceTime(value)?.readable ?? (value ? 'Time unavailable' : 'Not observed');
  }

  function toggleSnapshot(id: string) {
    const next = new Set(expandedSnapshots);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expandedSnapshots = next;
  }

  export function revealCheckpoint(id: string): string | null {
    const exact = timeline.filter(entry => entry.snapshot.id === id);
    if (exact.length !== 1) return null;
    timelineExpanded = true;
    if (!visibleTimeline.includes(exact[0]!)) period = null;
    if (!matching.includes(exact[0]!)) changedOnly = false;
    if (!expandedSnapshots.has(id)) toggleSnapshot(id);
    return `snap-${record.id}-${id}`;
  }
</script>

{#if selection.limitation}<p class="timeline-incomparable-note">{selection.limitation} Review the retained snapshots below.</p>{/if}
{#if summary}
  <dl class="evidence">
    <dt>Availability</dt><dd>{tokenLabel(summary.availability ?? '—')}</dd>
    <dt>Risk</dt><dd>
      <span class="evidence-risk">
        <span>{summary.riskScore ?? '—'}</span>{#if summary.riskModelVersion !== null}{' '}<span class="risk-model"><span aria-hidden="true">·</span>{' '}<span>model v{summary.riskModelVersion}</span></span>{/if}
      </span>
      {#if summary.riskCollectionLimitation}<small>{summary.riskCollectionLimitation}</small>{/if}
    </dd>
    <dt>Profile context</dt><dd>{tokenLabel(summary.profileContextState ?? 'Not observed')}{#if summary.profileContextLimitation}<small>{summary.profileContextLimitation}</small>{/if}</dd>
    <dt>Registrar</dt><dd>{summary.registrar ?? '—'}</dd>
    <dt>Website</dt><dd>{tokenLabel(summary.activityStatus ?? '—')}{#if summary.activityCollectionLimited}<small>Collection incomplete or unknown</small>{/if}</dd>
    <dt>Captured</dt><dd>{date(summary.capturedAt)}</dd>
  </dl>
{/if}

<section class={['timeline', { journal: presentation?.current === 'journal' }]} aria-labelledby={`timeline-heading-${record.id}`}>
  <div class="timeline-header">
    <h3 id={`timeline-heading-${record.id}`}>Evidence timeline <small>{timeline.length} snapshot{timeline.length===1?'':'s'}</small></h3>
    {#if timeline.length}
      <div class="timeline-controls">
        <button aria-expanded={timelineExpanded} aria-controls={timelineExpanded ? `timeline-list-${record.id}` : undefined} onclick={()=>timelineExpanded=!timelineExpanded}>{timelineExpanded?'Collapse all':'Expand all'}</button>
        <button aria-pressed={changedOnly} onclick={()=>{ changedOnly=!changedOnly; period=null; }}>Material changes only</button>
      </div>
    {/if}
  </div>

  {#if !timeline.length}
    <p class="timeline-empty">No evidence captured yet. Open this case from a Lookup or Bulk result to record the first observation.</p>
  {:else if timelineExpanded}
    <TimelineOverview times={matching.map(entry => entry.snapshot.capturedAt)} selected={period} choose={value => period = value}
      clock="Each retained snapshot counts once at its latest capture. Comparisons use the full retained history." />
    {#if visibleTimeline.some(entry => entry.hasRepeatedObservation)}
      <p class="timeline-filter-note">First and last observed mark repeat captures of the same snapshot. Captured marks a single observation.</p>
    {/if}
    {#if period && !visibleTimeline.length}<p class="timeline-filter-note">No retained snapshots in this period.</p>{/if}
    <ol id={`timeline-list-${record.id}`} class="timeline-list evidence-path" aria-labelledby={`timeline-heading-${record.id}`}>
      {#each visibleTimeline as entry (entry.snapshot.id)}
        {const snapId = $derived(`snap-${record.id}-${entry.snapshot.id}`)}
        {const bodyId = $derived(`snap-body-${record.id}-${entry.snapshot.id}`)}
        {const isExpanded = $derived(expandedSnapshots.has(entry.snapshot.id))}
        <li class="timeline-step"><div class="timeline-entry">
          <div class="timeline-entry-head">
            <button id={snapId} class="timeline-toggle" aria-expanded={isExpanded} aria-controls={isExpanded ? bodyId : undefined} onclick={()=>toggleSnapshot(entry.snapshot.id)}>
              <span class="timeline-index">#{entry.displayIndex}</span>
              <span class="observation-dates">
                <span>{entry.hasRepeatedObservation?'Last observed':'Captured'}</span>
                <time datetime={entry.snapshot.capturedAt}>{date(entry.snapshot.capturedAt)}</time>
                {#if entry.hasRepeatedObservation}
                  <span>First observed</span>
                  <time datetime={entry.snapshot.firstCapturedAt}>{date(entry.snapshot.firstCapturedAt)}</time>
                {/if}
              </span>
              <span class="toggle-label">{isExpanded ? 'Hide details' : 'Details'}</span>
            </button>
            {#if onpincheckpoint}
              <div data-focus-group>
                <button type="button" class="btn small" aria-label={`Pin checkpoint ${entry.snapshot.id} for comparison`} onclick={() => onpincheckpoint?.(entry.snapshot.id)}>Pin checkpoint</button>
                {#if pinFeedback?.caseId === record.id && pinFeedback.snapshotId === entry.snapshot.id}
                  <p class="pin-feedback" role="status" {@attach node => { node.scrollIntoView({ block: 'nearest', behavior: 'instant' }); }}>{pinFeedback.message}</p>
                {/if}
              </div>
            {/if}
            <span class="timeline-badges">
              <span class="timeline-badge">{evidenceSourceLabel(entry.snapshot.source)}</span>
              <span class="timeline-badge">{scanDepthLabel(entry.snapshot.scanDepth)}</span>
              {#if entry.isBaseline}
                <span class="timeline-badge timeline-baseline">Baseline</span>
              {:else if entry.changes?.length}
                <span class="timeline-badge timeline-changed">{entry.changes.length} change{entry.changes.length===1?'':'s'}</span>
              {/if}
              {#if !entry.isBaseline && entry.hasIncomparableChange}<span class="timeline-badge timeline-incomparable">{incomparableLabel(entry.incomparableReasons)}</span>{/if}
            </span>
          </div>

          {#if entry.earlierEndpoint && !entry.orderingLimitation}
            <p class="timeline-incomparable-note">Earlier observation retained in a repeated snapshot:
              <time datetime={entry.earlierEndpoint.at}>{date(entry.earlierEndpoint.at)}</time>
            </p>
          {/if}
          {#if entry.changes?.length}
            <ul class="timeline-changes" aria-label="Material changes from previous snapshot">
              {#each entry.changes as change}
                {const formatted = $derived(formatChangeEntry(change))}
                <li class={['timeline-change', {
                  'tone-danger': formatted.tone==='danger',
                  'tone-warn': formatted.tone==='warn',
                  'tone-good': formatted.tone==='good',
                }]}>
                  <strong>{formatted.label}</strong><span class="change-kind">{formatted.kind}</span>
                  <span class="change-values"><span><span class="sr-only">Earlier: </span>{formatted.beforeText}</span><span class="change-arrow" aria-hidden="true"><IntelligenceIcon name="arrow-right" size={16} /></span><strong><span class="sr-only">Later: </span>{formatted.afterText}</strong></span>
                </li>
              {/each}
            </ul>
          {/if}
          {#if entry.publications?.length}
            <div class="timeline-publications">
              <p>Reported values only. Compare checkpoints from the same publisher to verify a change.</p>
              {#each entry.publications as row}
                <p><strong>{row.label}</strong> · Earlier: {row.earlier} · Later: {row.later}</p>
              {/each}
            </div>
          {/if}
          {#if entry.hasIncomparableChange}<p class="timeline-incomparable-note">{entry.nameserverLimitation ?? ''} {entry.orderingLimitation ?? incomparableNote(entry.incomparableReasons)}</p>{/if}
          {#if entry.collectionContextChanged}<p class="timeline-incomparable-note">Collection choices or execution context differ. This does not establish a change in the domain evidence.</p>{/if}

          {#if isExpanded}
            <div class="timeline-detail" id={bodyId} role="region" aria-labelledby={snapId}>
              {#if entry.snapshot.collectionReceipt}<CollectionReceiptReview receipt={entry.snapshot.collectionReceipt} headingLevel={4} />{:else}<p>No original collection receipt is retained for this assessment.</p>{/if}
              {#each snapshotFieldGroups(entry.snapshot) as group}
                <section class="timeline-group">
                  <h4>{group.name}</h4>
                  <dl>{#each group.rows as row}<dt>{row.label}</dt><dd>
                    {#if row.collectionLimited}<small class="collection-limit">Retained value · collection incomplete or unknown</small>{/if}
                    {#if (row.field === 'riskFactors' || row.field === 'opportunityFactors') && Array.isArray(row.value)}
                      <ul class="snapshot-factors">{#each row.value as factor}<li>{formatSnapshotValue(row.field,[factor])}</li>{/each}</ul>
                    {:else}{row.collectionLimited && typeof row.value === 'boolean' ? tokenLabel(String(row.value)) : formatSnapshotValue(row.field,row.value)}{/if}
                  </dd>{/each}</dl>
                </section>
              {/each}
            </div>
          {/if}
        </div></li>
      {/each}
    </ol>
    {#if changedOnly && matching.length===1 && timeline.length>1}
      <p class="timeline-filter-note">{filteredIncomparable?'No reliable comparable changes matched. Some observations differ only in context, scan depth, or score-model comparability.':'No reliable comparable changes matched.'}</p>
    {/if}
  {/if}
</section>

<style>
  .journal .timeline-list{gap:18px}.journal .timeline-entry{padding:clamp(16px,3vw,26px);background:color-mix(in srgb,var(--panel-raised) 94%,#d5ad64);border-radius:var(--radius-sm)}.journal .timeline-changes{gap:10px}.journal .timeline-change{line-height:1.7}.journal .timeline-incomparable-note{line-height:1.7;max-width:75ch}
  .evidence{display:grid;grid-template-columns:auto 1fr;gap:5px 14px;margin:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);font-size:var(--text-xs)}.evidence dt{color:var(--muted)}.evidence dd{margin:0;overflow-wrap:anywhere}.evidence small{display:block;margin-top:3px;color:var(--amber);font-size:inherit;line-height:1.45}
  .evidence-risk,.risk-model{display:flex;align-items:baseline;column-gap:7px}.evidence-risk{flex-wrap:wrap;row-gap:2px}.risk-model{color:var(--muted);font-size:var(--text-2xs)}
  .timeline-publications { display: grid; gap: 4px; color: var(--muted); font-size: var(--text-xs); overflow-wrap: anywhere; }
  .timeline-publications p { margin: 0; }
  .timeline{margin-top:4px}.timeline-header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;align-items:center;margin-bottom:10px}.timeline-header h3{margin:0;font:700 var(--text-sm) var(--font-heading)}.timeline-header small{margin-left:8px;color:var(--muted);font-size:var(--text-2xs);font-weight:400}.timeline-controls{display:flex;flex-wrap:wrap;gap:7px}.timeline-controls button,.timeline-toggle{min-height:32px;padding:0 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);font:600 var(--text-2xs) var(--font-sans)}.timeline-controls button[aria-pressed="true"]{color:var(--interface-accent);border-color:rgb(var(--interface-accent-rgb) / .55);background:rgb(var(--interface-accent-rgb) / .07)}.timeline-empty,.timeline-filter-note,.timeline-incomparable-note{color:var(--muted);font-size:var(--text-xs)}.timeline-empty{padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .timeline-list.evidence-path,.journal .timeline-list.evidence-path{gap:0;--track-node:30px}
  .timeline-step{padding-inline-start:var(--track-indent);padding-bottom:12px;min-width:0}
  .timeline-list,.timeline-changes{display:grid;gap:10px;margin:0;padding:0;list-style:none}.timeline-entry{padding:12px 14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised)}.timeline-entry-head,.timeline-badges{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.timeline-toggle{display:flex;gap:8px;align-items:baseline;padding-block:6px;text-align:start;background:var(--panel);cursor:pointer;font-size:var(--text-xs);line-height:1.45}.timeline-toggle:focus-visible{outline:2px solid var(--accent);outline-offset:1px}.timeline-toggle time{min-width:0;overflow-wrap:anywhere}.timeline-index{color:var(--muted);font-size:var(--text-2xs);font-weight:700}.timeline-badge{padding:3px 8px;border:1px solid var(--border);border-radius:99px;font:600 var(--text-2xs) var(--mono)}.timeline-baseline{color:var(--accent2)}.timeline-changed{color:var(--danger)}.timeline-incomparable{color:var(--amber)}
  .timeline-toggle{display:grid;grid-template-columns:auto minmax(0,1fr) auto;min-height:44px;max-width:100%;align-items:center}
  .observation-dates{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 10px;align-items:baseline;font-variant-numeric:tabular-nums}
  .observation-dates span{color:var(--muted);font-weight:500}
  .toggle-label{color:var(--interface-accent);font-weight:650}
  .timeline-entry{container-type:inline-size;border:0;border-radius:var(--radius-sm)}
  .timeline-entry-head .btn,.timeline-controls button{min-height:44px}
  .pin-feedback{max-width:38ch;margin:4px 0 0;font-size:var(--text-xs);scroll-margin-block:calc(var(--console-toolbar-height,0px) + 12px) calc(var(--dock-height,0px) + 12px)}
  .timeline-badges{min-width:0}
  .timeline-badge{overflow-wrap:anywhere;white-space:normal}
  .timeline-detail{border:0;border-top:1px solid var(--border);border-radius:0;background:transparent}
  .evidence{padding-inline:0;border-inline:0;border-radius:0}
  .timeline-changes{gap:5px;margin-top:10px}.timeline-change{display:grid;grid-template-columns:minmax(100px,1fr) 80px minmax(0,1fr);gap:8px;padding:7px 9px;border-left:3px solid var(--border);font-size:var(--text-xs)}.timeline-change.tone-danger{border-color:var(--danger)}.timeline-change.tone-warn{border-color:var(--amber)}.timeline-change.tone-good{border-color:var(--accent2)}.change-kind{color:var(--muted);font-size:var(--text-2xs);text-transform:capitalize}.change-values{display:flex;flex-wrap:wrap;gap:4px;min-width:0}.change-values :is(span,strong){overflow-wrap:anywhere;word-break:break-word;min-width:0}.change-values strong{font-weight:660;text-decoration:underline var(--interface-accent);text-underline-offset:3px}.change-arrow{display:grid;place-items:center;color:var(--muted)}
  .timeline-detail{margin-top:10px;padding-block:10px}.timeline-group:not(:last-child){margin-bottom:10px}.timeline-group h4{margin:0 0 6px;color:var(--muted);font:600 var(--text-2xs) var(--mono);letter-spacing:.05em;text-transform:uppercase}.timeline-group dl{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;margin:0;font-size:var(--text-xs)}.timeline-group dt{color:var(--muted)}.timeline-group dd{margin:0;overflow-wrap:anywhere;word-break:break-word}.timeline-filter-note{margin-top:10px}
  @media(max-width:800px){.timeline-change,.timeline-group dl{grid-template-columns:1fr}.timeline-entry-head{align-items:flex-start;flex-direction:column}.timeline-toggle{width:100%;justify-content:flex-start}.change-values{display:grid;grid-template-columns:1fr}.change-arrow :global(svg){transform:rotate(90deg)}}
  @container(max-width:29rem){
    .timeline-toggle{width:100%;grid-template-columns:auto minmax(0,1fr);row-gap:4px}
    .observation-dates{grid-template-columns:minmax(0,1fr);gap:1px}
    .timeline-index{align-self:start}
    .toggle-label{grid-column:2}
    .timeline-change,.timeline-group dl{grid-template-columns:minmax(0,1fr)}
  }
  .collection-limit{display:block;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  .snapshot-factors{display:grid;gap:6px;margin:0;padding-left:18px}
</style>
