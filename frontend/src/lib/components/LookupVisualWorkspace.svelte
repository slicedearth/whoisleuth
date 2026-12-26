<script lang="ts">
  import AnalystEvidencePivots from '#lib/components/AnalystEvidencePivots.svelte';
  import EvidenceTopology from '#lib/components/EvidenceTopology.svelte';
  import LookupActivationContext from '#lib/components/LookupActivationContext.svelte';
  import LookupAssetGraph from '#lib/components/LookupAssetGraph.svelte';
  import LookupLifecycle from '#lib/components/LookupLifecycle.svelte';
  import SelectedServiceContext from './SelectedServiceContext.svelte';
  import type { ActivationContext } from '#lib/analysis/activation-context.ts';
  import type { AnalystEvidencePivot } from '#lib/analysis/analyst-evidence-pivots.ts';
  import {
    MAX_EVIDENCE_TOPOLOGY_NODES,
    projectEvidenceTopology,
    type EvidenceTopologyInput,
    type EvidenceTopologyTarget,
  } from '#lib/analysis/evidence-topology.ts';
  import type { LookupAssetGraph as LookupAssetGraphModel } from '#lib/analysis/lookup-asset-graph.ts';
  import type { LifecycleEventInput } from '#lib/analysis/visualization-models.ts';
  import { formatEvidenceDate } from '../analysis/evidence-time.ts';
  import { lookupSourceTraces } from '../analysis/lookup-source-traces.ts';

  export type LookupVisualView = 'sources' | 'relationships' | 'timeline';

  let {
    view,
    setview,
    target,
    nodes,
    graph,
    pivots,
    events,
    context = null,
    onnavigate,
  }: {
    view: LookupVisualView;
    setview: (value: LookupVisualView) => void;
    target: EvidenceTopologyTarget;
    nodes: EvidenceTopologyInput[];
    graph: LookupAssetGraphModel;
    pivots: AnalystEvidencePivot[];
    events: readonly LifecycleEventInput[];
    context?: ActivationContext | null;
    onnavigate?: (href: string) => void;
  } = $props();

  const datedEventCount = $derived(events.filter((event) => typeof event.date === 'string' && Number.isFinite(Date.parse(event.date))).length);
  const topology = $derived(projectEvidenceTopology(target, nodes));
  const mappedEvidenceCount = $derived(topology.nodes.length);
  // The visual projection can discard duplicate IDs. Check unprojected
  // section references too before highlighting a surviving section.
  const sections = $derived(nodes.length > MAX_EVIDENCE_TOPOLOGY_NODES * 4 ? [] : topology.nodes.filter(section => {
    const matches = nodes.filter(node => node.id === section.id);
    return matches.length === 1 && matches[0]?.href === section.href;
  }));
  const traces = $derived(lookupSourceTraces(graph, sections));
  const bySource = $derived(new Map(traces.map(trace => [trace.source.id, trace])));
  let selection = $state.raw<LookupAssetGraphModel['sources'][number] | null>(null);
  let selector = $state<HTMLSelectElement>();
  // Scope the selection to this result. A new Lookup may reuse a source ID.
  const highlighted = $derived.by(() => {
    const trace = selection && bySource.get(selection.id);
    return trace && trace.source === selection ? trace : null;
  });
  function highlight(id: string) {
    selection = bySource.get(id)?.source ?? null;
  }
  const options = $derived([
    { id: 'sources' as const, label: 'Evidence', count: mappedEvidenceCount },
    { id: 'relationships' as const, label: 'Relationships', count: graph.edges.length },
    { id: 'timeline' as const, label: 'Timeline', count: datedEventCount },
  ]);

  function tabKeydown(event: KeyboardEvent) {
    const current = options.findIndex((option) => option.id === view);
    let index = -1;
    if (event.key === 'ArrowRight') index = (current + 1) % options.length;
    else if (event.key === 'ArrowLeft') index = (current + options.length - 1) % options.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = options.length - 1;
    const next = options[index];
    if (!next) return;
    event.preventDefault();
    setview(next.id);
    const tablist = (event.currentTarget as HTMLButtonElement).closest('[role="tablist"]');
    requestAnimationFrame(() => tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus());
  }
</script>

<div class="visual-workspace">
  <div class="visual-switcher card">
    <div>
      <p class="eyebrow">Maps and timeline</p>
      <h4 id="lookup-visual-workspace-title">Relationships and history</h4>
      <p>Review source coverage, observed relationships and dated events.</p>
    </div>
    <div class="visual-tabs" role="tablist" aria-label="Relationship and history view">
      {#each options as option}
        <button
          id={`lookup-visual-tab-${option.id}`}
          type="button"
          role="tab"
          aria-selected={view === option.id}
          aria-controls="lookup-visual-panel"
          tabindex={view === option.id ? 0 : -1}
          class={{ active: view === option.id }}
          onclick={() => setview(option.id)}
          onkeydown={tabKeydown}
        >{option.label}<span>{option.count}</span></button>
      {/each}
    </div>
  </div>

  {#if traces.length}
    <div class="highlight-controls">
      <label>Highlight source
        <select bind:this={selector} value={highlighted?.source.id ?? ''} onchange={event => highlight(event.currentTarget.value)}>
          <option value="">No highlight</option>
          {#each traces as trace, index (trace.source.id)}
            <option value={trace.source.id}>{index + 1} · {trace.source.label}</option>
          {/each}
        </select>
      </label>
      <p role="status">
        {#if highlighted}
          <strong>{highlighted.source.label}</strong> · {highlighted.source.completeness} ·
          {highlighted.edgeIds.size} attributed relationship{highlighted.edgeIds.size === 1 ? '' : 's'} ·
          {formatEvidenceDate(highlighted.observedAt, 'No single observation time')}
          <span>{highlighted.section ? 'Evidence section: ' + highlighted.section.label : 'No matching evidence section on this map.'}</span>
        {:else}
          Follow an attributed source across the evidence map, relationship list and timeline.
        {/if}
      </p>
      {#if highlighted}
        <button class="btn small" type="button" onclick={() => { highlight(''); selector?.focus(); }}>Clear highlight</button>
      {/if}
    </div>
  {/if}
  <div id="lookup-visual-panel" class="visual-panel" role="tabpanel" aria-labelledby={`lookup-visual-tab-${view}`}>
    {#if view === 'sources'}
      <EvidenceTopology
        id="lookup-evidence-topology"
        title="Where this result came from"
        description="Choose a source to see what it reported. A failed check leaves a gap in the evidence."
        {target}
        {nodes}
        highlightedSection={highlighted?.section?.id ?? ''}
        {onnavigate}
      />
    {:else if view === 'relationships'}
      <LookupAssetGraph {graph} headingId="lookup-asset-graph-title" {highlighted} traces={bySource} {highlight} />
      <SelectedServiceContext targets={graph.nodes.filter(node => ['address', 'hostname', 'target'].includes(node.kind)).map(node => node.label)} />
      <AnalystEvidencePivots {pivots} />
    {:else}
      <LookupLifecycle {events} />
      {#if graph.sources.length}
        <section class="source-times card" aria-labelledby="source-times-title">
          <h4 id="source-times-title">Source observations</h4>
          <p>Graph sources in observation order, separate from lifecycle dates. Equal times imply no sequence. Sources with missing or mixed times follow dated observations.</p>
          {#if graph.truncated || traces.length < graph.sources.length}
            <p class="partial">Partial view. Only uniquely attributed records in this graph can be highlighted.</p>
          {/if}
          <ol>
            {#each traces as trace, index (trace.source.id)}
              {const active = $derived(trace === highlighted)}
              <li class={{ undated: !trace.observedAt }}>
                <button type="button" aria-pressed={active} onclick={() => highlight(active ? '' : trace.source.id)}>
                  {#if trace.observedAt}<time datetime={trace.observedAt}>{formatEvidenceDate(trace.observedAt)}</time>
                  {:else}<span>No single observation time</span>{/if}
                  <span><strong>{index + 1} · {trace.source.label}</strong> · {trace.source.completeness}</span>
                  <strong>{active ? 'Highlighted' : 'Highlight'}</strong>
                </button>
              </li>
            {/each}
          </ol>
        </section>
      {/if}
      {#if context}<LookupActivationContext {context} />{/if}
    {/if}
  </div>
</div>

<style>
  .visual-workspace{min-width:0}
  .highlight-controls,.source-times{font-size:var(--text-xs);line-height:1.55;overflow-wrap:anywhere}
  .highlight-controls{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;padding:12px 0;border-bottom:1px solid var(--border)}
  .highlight-controls label{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0;font-weight:650}
  .highlight-controls select{min-width:0;max-width:min(100%,20rem);min-height:44px;font:inherit}
  .highlight-controls p{flex:1 1 16rem;min-width:0;margin:0;color:var(--muted)}
  .highlight-controls p strong{color:var(--text)}
  .highlight-controls p span{display:block}
  .source-times{container-type:inline-size;padding:var(--card-pad)}
  .source-times h4{margin:0;font:700 var(--text-lg) var(--font-heading)}
  .source-times p{margin:6px 0;color:var(--muted);max-width:78ch}
  .source-times .partial{color:var(--amber)}
  .source-times ol{margin:12px 0 0;padding:0;list-style:none}
  .source-times li{position:relative;padding-left:22px}
  .source-times li:not(.undated)::before{content:'';position:absolute;inset:0 auto 0 7px;border-left:1px solid var(--border-strong)}
  .source-times li:first-child::before{top:50%}
  .source-times li:not(:has(+ li:not(.undated)))::before{bottom:50%}
  .source-times button{display:grid;align-items:center;gap:4px 12px;grid-template-columns:13rem minmax(0,1fr) auto;width:100%;min-height:48px;text-align:left;background:none;border:0;border-bottom:1px solid var(--border);padding:9px;color:var(--muted);font:inherit;cursor:pointer;overflow-wrap:anywhere}
  .source-times button::before{content:'';position:absolute;box-sizing:border-box;left:2px;top:50%;transform:translateY(-50%);width:11px;height:11px;border-radius:50%;background:var(--panel);border:2px solid var(--interface-accent)}
  .source-times time{font-variant-numeric:tabular-nums}
  .source-times .undated button::before{border-radius:0;border-color:var(--muted)}
  .source-times button[aria-pressed=true]::before{background:var(--interface-accent)}
  .source-times button:hover,.source-times button[aria-pressed=true]{background:var(--selection-surface)}
  .source-times button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .source-times button strong{color:var(--text)}
  .source-times button>strong{color:var(--interface-accent)}
  @container(max-width:34rem){.source-times button{grid-template-columns:minmax(0,1fr)}}
  .visual-switcher{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;min-width:0;padding:var(--card-pad)}
  .visual-switcher h4{margin:2px 0 0;font:700 var(--text-lg) var(--mono)}
  .visual-switcher p:not(.eyebrow){max-width:680px;margin:6px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .visual-tabs{display:flex;flex:0 0 auto;gap:6px;border-bottom:1px solid var(--border)}
  .visual-tabs button{display:flex;align-items:center;gap:7px;min-height:44px;padding:7px 9px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--muted);font:650 var(--text-xs) var(--font-sans);cursor:pointer}
  .visual-tabs button span{display:grid;min-width:21px;height:21px;place-items:center;padding:0 5px;border:1px solid var(--border);border-radius:999px;background:var(--panel);color:var(--text)}
  .visual-tabs button:hover{border-color:var(--border-strong);color:var(--text)}
  .visual-tabs button.active{border-color:var(--interface-accent);color:var(--interface-accent)}
  .visual-tabs button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .visual-panel{min-width:0;margin-top:10px}
  .visual-panel>:global(*+*){margin-top:10px}
  @media(max-width:820px){
    .visual-switcher{align-items:stretch;flex-direction:column}
    .visual-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%}
    .visual-tabs button{justify-content:space-between;min-width:0}
  }
  @media(max-width:460px){
    .visual-tabs{grid-template-columns:minmax(0,1fr)}
  }
</style>
