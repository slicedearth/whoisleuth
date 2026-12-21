<script lang="ts">
  import DomainReading from '#lib/components/DomainReading.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import { SYNTHETIC_BRAND } from '#lib/synthetic-brand.ts';
  import { evidenceStatusChipClass } from '#lib/analysis/evidence-status-tone.ts';

  type PreviewCandidate = Readonly<{
    id: string;
    domain: string;
    mutation: string;
    availability: string;
    risk: number;
    nextAction: string;
    compactAction: string;
    signals: readonly Readonly<{ label: string; kind: 'Observed' | 'Context' | 'Review' }>[];
    evidence: Readonly<{
      registry: Readonly<{ status: string }>;
      dns: Readonly<{ status: string }>;
      website: Readonly<{ status: string }>;
      certificate: Readonly<{ status: string }>;
    }>;
    timeline: readonly Readonly<{
      label: string;
      capturedAt: string;
      repeated: boolean;
      changes: readonly Readonly<{ field: string }>[];
    }>[];
  }>;

  const previewCandidates: readonly PreviewCandidate[] = Object.freeze([
    Object.freeze({
      id: 'credential-lure', domain: SYNTHETIC_BRAND.loginDomain, mutation: 'Brand + login term', availability: 'Registered', risk: 78,
      nextAction: 'Review the limited website evidence', compactAction: 'Review website',
      signals: [{ label: 'Recent registration', kind: 'Observed' }, { label: 'Password form present', kind: 'Observed' }] as const,
      evidence: Object.freeze({
        registry: Object.freeze({ status: 'Complete' }), dns: Object.freeze({ status: 'Complete' }),
        website: Object.freeze({ status: 'Limited' }), certificate: Object.freeze({ status: 'Complete' }),
      }),
      timeline: Object.freeze([
        Object.freeze({ label: 'Initial observation', capturedAt: '2026-06-26T11:15:00.000Z', repeated: false, changes: Object.freeze([]) }),
        Object.freeze({ label: 'Repeated observation', capturedAt: '2026-06-27T11:15:00.000Z', repeated: true, changes: Object.freeze([]) }),
        Object.freeze({ label: 'Material change', capturedAt: '2026-07-01T11:15:00.000Z', repeated: false, changes: Object.freeze([
          Object.freeze({ field: 'Risk assessment' }),
          Object.freeze({ field: 'Mail authentication' }),
          Object.freeze({ field: 'Page identity' }),
        ]) }),
      ]),
    }),
    Object.freeze({
      id: 'character-edit', domain: SYNTHETIC_BRAND.lookalikeDomain, mutation: 'Character substitution', availability: 'Registered', risk: 34,
      nextAction: 'Repeat certificate collection', compactAction: 'Repeat certificate',
      signals: [{ label: 'Letter o replaced by zero', kind: 'Context' }, { label: 'Parked page pattern', kind: 'Review' }] as const,
      evidence: Object.freeze({
        registry: Object.freeze({ status: 'Complete' }), dns: Object.freeze({ status: 'Complete' }),
        website: Object.freeze({ status: 'Limited' }), certificate: Object.freeze({ status: 'Unavailable' }),
      }),
      timeline: Object.freeze([
        Object.freeze({ label: 'Initial observation', capturedAt: '2026-06-26T11:15:00.000Z', repeated: false, changes: Object.freeze([]) }),
        Object.freeze({ label: 'Repeated observation', capturedAt: '2026-06-27T11:15:00.000Z', repeated: true, changes: Object.freeze([]) }),
        Object.freeze({ label: 'Material change', capturedAt: '2026-07-01T11:15:00.000Z', repeated: false, changes: Object.freeze([
          Object.freeze({ field: 'Website activity' }),
          Object.freeze({ field: 'Website response detail' }),
          Object.freeze({ field: 'Page title' }),
        ]) }),
      ]),
    }),
    Object.freeze({
      id: 'alternate-tld', domain: SYNTHETIC_BRAND.alternateDomain, mutation: 'Alternate TLD', availability: 'Unknown', risk: 52,
      nextAction: 'Repeat registration collection', compactAction: 'Repeat registration',
      signals: [{ label: 'Official label on alternate TLD', kind: 'Context' }, { label: 'Collection intentionally incomplete', kind: 'Review' }] as const,
      evidence: Object.freeze({
        registry: Object.freeze({ status: 'Inconclusive' }), dns: Object.freeze({ status: 'Unavailable' }),
        website: Object.freeze({ status: 'Limited' }), certificate: Object.freeze({ status: 'Unavailable' }),
      }),
      timeline: Object.freeze([
        Object.freeze({ label: 'Initial observation', capturedAt: '2026-06-26T11:15:00.000Z', repeated: false, changes: Object.freeze([]) }),
        Object.freeze({ label: 'Repeated observation', capturedAt: '2026-06-27T11:15:00.000Z', repeated: true, changes: Object.freeze([]) }),
      ]),
    }),
  ]);

  const initialCandidate = previewCandidates[0];
  if (!initialCandidate) throw new Error('The synthetic homepage preview requires one candidate.');
  let selectedCandidateId = $state(initialCandidate.id);
  const selected = $derived(previewCandidates.find((candidate) => candidate.id === selectedCandidateId) ?? initialCandidate);
  const timeline = $derived(selected.timeline.toReversed());
  type PreviewView = 'overview' | 'sources' | 'timeline';
  let previewView = $state<PreviewView>('overview');
  const previewTabs: ReadonlyArray<{ id: PreviewView; label: string }> = [
    { id: 'overview', label: 'At a glance' },
    { id: 'sources', label: 'Evidence' },
    { id: 'timeline', label: 'Timeline' },
  ];
  // Follow the evidence into the assessment, then out to the next review action.
  const evidencePath = [
    'M142 44 C210 44 216 95 278 104',
    'M142 102 C210 102 218 110 278 112',
    'M142 160 C210 160 216 127 278 120',
    'M478 70 C430 70 420 101 374 108',
    'M374 118 C420 126 430 150 478 150',
  ].join(' ');
  const sourceLabels = [
    { key: 'registry', label: 'Registry' }, { key: 'dns', label: 'DNS' },
    { key: 'website', label: 'Website' }, { key: 'certificate', label: 'Certificate' },
  ] as const;
  const directSources = $derived(sourceLabels.map(({ key, label }) => {
    const detail = selected.evidence[key].status;
    return { label, detail, status: sourceState(detail) };
  }));
  const topologyNodes = $derived([
    ...directSources,
    { label: 'Review cues', detail: `${selected.signals.length} explainable cue${selected.signals.length === 1 ? '' : 's'}`, status: selected.signals.length ? 'warning' : 'success' },
  ]);
  const directSourceCount = sourceLabels.length;
  const completeSourceCount = $derived(candidateCompleteSourceCount(selected));
  const materialChange = $derived(timeline.find((entry) => entry.changes.length > 0) ?? null);
  const monitorAction = $derived(selected.nextAction);
  const compactMonitorAction = $derived(selected.compactAction);

  function candidateCompleteSourceCount(candidate: PreviewCandidate): number {
    return sourceLabels.filter(({ key }) => candidate.evidence[key].status === 'Complete').length;
  }

  function sourceState(value: string): 'success' | 'partial' | 'inconclusive' | 'unavailable' {
    const state = value.toLowerCase();
    if (state.includes('inconclusive')) return 'inconclusive';
    if (state.includes('unavailable') || state.includes('not evaluated') || state.includes('not observed')) return 'unavailable';
    if (state.includes('partial') || state.includes('limited')) return 'partial';
    return state === 'complete' ? 'success' : 'inconclusive';
  }

  function observationDate(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? 'Observation time unavailable'
      : new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
  }

  function previewTabKeydown(event: KeyboardEvent) {
    const current = previewTabs.findIndex((tab) => tab.id === previewView);
    let index = -1;
    if (event.key === 'ArrowRight') index = (current + 1) % previewTabs.length;
    else if (event.key === 'ArrowLeft') index = (current + previewTabs.length - 1) % previewTabs.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = previewTabs.length - 1;
    const next = previewTabs[index];
    if (!next) return;
    event.preventDefault();
    previewView = next.id;
    const tablist = (event.currentTarget as HTMLButtonElement).closest('[role="tablist"]');
    requestAnimationFrame(() => tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus());
  }
</script>

<div class="preview-frame">
<div class="frame-bar"><span class="frame-path">Compare with <strong>{SYNTHETIC_BRAND.officialDomain}</strong></span><span class="frame-chip">Fictional data</span></div>
<section class="product-preview" aria-label="Synthetic WHOISleuth console preview">
  <article class="preview-panel discover-panel">
    <header><span>Choose a name</span><small>Complete sources</small></header>
    <div class="candidate-list">
      {#each previewCandidates as candidate}
        <button
          type="button"
          class:selected={candidate.id === selected.id}
          class="candidate-row"
          aria-pressed={candidate.id === selected.id}
          aria-controls="homepage-preview-panel"
          onclick={() => selectedCandidateId = candidate.id}
        >
          <strong><DomainReading name={candidate.domain} compare={SYNTHETIC_BRAND.officialDomain} highlightTld={candidate.id === 'alternate-tld'} /></strong>
          <small>{candidate.mutation}</small>
          <b>{candidateCompleteSourceCount(candidate)}/{directSourceCount}<span class="sr-only"> direct evidence sources complete</span></b>
        </button>
      {/each}
    </div>
  </article>

  <article class="preview-panel lookup-panel">
    <header><span>Lookup</span><small class="subject"><DomainReading name={selected.domain} compare={SYNTHETIC_BRAND.officialDomain} highlightTld={selected.id === 'alternate-tld'} /></small><span class="mutation">{selected.mutation}</span></header>
    <label class="mobile-domain-picker">
      <span>Example domain</span>
      <select bind:value={selectedCandidateId}>
        {#each previewCandidates as candidate}
          <option value={candidate.id}>{candidate.domain}</option>
        {/each}
      </select>
    </label>
    <div class="preview-tabs" role="tablist" aria-label="Lookup result layout preview">
      {#each previewTabs as tab}
        <button
          id={`homepage-preview-tab-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={previewView === tab.id}
          aria-controls="homepage-preview-panel"
          tabindex={previewView === tab.id ? 0 : -1}
          class:active={previewView === tab.id}
          onclick={() => previewView = tab.id}
          onkeydown={previewTabKeydown}
        >{tab.label}</button>
      {/each}
    </div>
    <div
      id="homepage-preview-panel"
      class="preview-tab-panel"
      role="tabpanel"
      tabindex="0"
      aria-labelledby={`homepage-preview-tab-${previewView}`}
    >
      {#key selected.id}
      {#if previewView === 'overview'}
        <div class="assessment">
          <div><small>Registration</small><strong>{selected.availability}</strong></div>
          <div><small>Direct evidence</small><strong>{completeSourceCount}/{directSourceCount} <span>sources complete</span></strong></div>
          <ul class="source-segments" aria-label="Direct source status">
            {#each directSources as source}
              <li class={`state-${source.status}`}><span>{source.label}</span> <b>{source.detail}</b></li>
            {/each}
          </ul>
          <div><small>Next review</small><strong>{compactMonitorAction}</strong><span class="triage-score">Risk triage {selected.risk}/100</span></div>
        </div>
        <div class="preview-findings" role="group" aria-label="Synthetic lookup summary">
          {#each selected.signals as signal}
            <p><span class="chip finding-state {evidenceStatusChipClass(signal.kind)}">{signal.kind}</span><strong>{signal.label}</strong></p>
          {/each}
        </div>
      {:else if previewView === 'sources'}
        <div class="preview-evidence-map" role="region" aria-labelledby="homepage-evidence-map-title" aria-describedby="homepage-evidence-map-description">
          <h2 id="homepage-evidence-map-title" class="sr-only">Where this result comes from</h2>
          <p id="homepage-evidence-map-description" class="sr-only">Four separately attributed evidence sources retain complete, limited, and unavailable states before an explainable assessment suggests a next review action.</p>
          <svg viewBox="0 0 620 230" role="img" aria-labelledby="homepage-evidence-svg-title homepage-evidence-svg-description">
            <title id="homepage-evidence-svg-title">Separately attributed evidence flow</title>
            <desc id="homepage-evidence-svg-description">Registry, DNS, website, and certificate observations remain separate. They feed an assessment layer, which suggests review or another bounded collection step.</desc>
            <path class="evidence-edge" d={evidencePath} />
            <path class="evidence-flow chart-flow" aria-hidden="true" d={evidencePath} />
            <g class={`map-node state-${topologyNodes[0]?.status}`} transform="translate(18 22)"><rect width="124" height="44" rx="9"/><text x="12" y="18">Registry</text><text class="node-state" x="12" y="34">{topologyNodes[0]?.detail}</text></g>
            <g class={`map-node state-${topologyNodes[1]?.status}`} transform="translate(18 80)"><rect width="124" height="44" rx="9"/><text x="12" y="18">DNS</text><text class="node-state" x="12" y="34">{topologyNodes[1]?.detail}</text></g>
            <g class={`map-node state-${topologyNodes[2]?.status}`} transform="translate(18 138)"><rect width="124" height="44" rx="9"/><text x="12" y="18">Website</text><text class="node-state" x="12" y="34">{topologyNodes[2]?.detail}</text></g>
            <g class="map-node assessment-node" transform="translate(278 91)"><rect width="96" height="50" rx="12"/><text x="48" y="20" text-anchor="middle">Assessment</text><text class="node-state" x="48" y="37" text-anchor="middle">Explainable</text></g>
            <g class={`map-node state-${topologyNodes[3]?.status}`} transform="translate(478 48)"><rect width="124" height="44" rx="9"/><text x="12" y="18">Certificate</text><text class="node-state" x="12" y="34">{topologyNodes[3]?.detail}</text></g>
            <g class="map-node action-node" transform="translate(478 128)"><rect width="124" height="48" rx="9"/><text x="62" y="19" text-anchor="middle">Next review action</text><text class="node-state" x="62" y="36" text-anchor="middle">{compactMonitorAction}</text></g>
          </svg>
        </div>
        <ul class="mobile-source-summary" aria-label="Synthetic evidence item status">
          {#each topologyNodes as node}
            <li class={`state-${node.status}`}><span>{node.label}</span><strong>{node.detail}</strong></li>
          {/each}
        </ul>
        <p class="mobile-next-action"><strong>Next review action</strong><span>{monitorAction}</span></p>
      {:else}
        <ol class="lookup-timeline" aria-label="Synthetic lookup timeline">
          {#each timeline as entry,index}
            <li class:changed={entry.changes.length > 0}>
              <span aria-hidden="true"></span>
              <div>
                <strong>{entry.label}</strong>
                <small>{observationDate(entry.capturedAt)} · {index === 0 ? 'Latest observation' : entry.repeated ? 'Repeated observation' : 'Earlier observation'}</small>
                {#if entry.changes.length > 0}<small class="change-summary">{entry.changes.length} changed field{entry.changes.length === 1 ? '' : 's'} · {entry.changes.map(change => change.field).join(', ')}</small>{/if}
              </div>
            </li>
          {/each}
        </ol>
      {/if}
      {/key}
    </div>
  </article>

  <article class="preview-panel monitor-panel">
    <header><span>Monitor</span><small>{selected.domain}</small></header>
    <div class="monitor-summary">
      <div><small>Retained checks</small><strong>{timeline.length}</strong></div>
      <div><small>Changed fields</small><strong>{materialChange?.changes.length ?? 0}</strong></div>
      <p><span aria-hidden="true"></span><strong>{monitorAction}</strong></p>
    </div>
  </article>
</section>
</div>

<p class="preview-note">
  <span class="sr-only" role="status">{selected.domain}: {completeSourceCount} of {directSourceCount} sources complete. {monitorAction}.</span>
  <a href={`/demo?example=${selected.id}`}>Explore this example<span class="sr-only">: {selected.domain}</span><IntelligenceIcon name="arrow-right" size={16} /></a>
</p>

<style>
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}
  /* One framed surface carries the depth; panels inside stay quieter. */
  .preview-frame{position:relative;isolation:isolate;min-width:0;padding:10px;border:1px solid color-mix(in srgb,var(--interface-accent) 26%,var(--border));border-radius:calc(var(--radius-lg) + 4px);background:linear-gradient(180deg,rgb(var(--panel-rgb) / .55),rgb(var(--bg-rgb) / .4));box-shadow:var(--elevation-frame)}
  .preview-frame::before{content:"";position:absolute;z-index:-1;inset:10% 8%;border-radius:inherit;background:radial-gradient(closest-side,rgb(var(--interface-accent-rgb) / var(--frame-glow-alpha)),transparent);filter:blur(40px);pointer-events:none}
  .frame-bar{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:10px;padding:0 4px 9px;color:var(--muted);font:650 var(--text-2xs) var(--mono)}
  .frame-path{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0;font-family:var(--font-sans)}
  .frame-path strong{color:var(--text);font-family:var(--mono);overflow-wrap:anywhere}
  .frame-path::before{content:"";width:.6em;height:.6em;border:2px solid var(--brand-mark-secondary);border-radius:50%;margin-right:3px}
  @media(prefers-reduced-motion:no-preference){
    :global(:root:not([data-effects='minimal'])) .candidate-row{transition:background-color .16s,border-color .16s}
    :global(:root:not([data-effects='minimal'])) .preview-tab-panel > *{animation:reveal-evidence .16s ease-out}
  }
  @keyframes reveal-evidence{from{transform:translateY(2px);opacity:.78}}
  .frame-chip{color:var(--muted);flex:0 0 auto;padding:2px 8px;border:1px solid var(--border);border-radius:999px;font-size:.75rem;letter-spacing:.08em;text-transform:uppercase}
  .product-preview{display:grid;grid-template-columns:.88fr 1.22fr;grid-template-rows:auto auto;gap:10px;align-items:start}
  .discover-panel{grid-column:1;grid-row:1}.monitor-panel{grid-column:1;grid-row:2}.lookup-panel{grid-column:2;grid-row:1 / 3}
  .preview-panel{min-width:0;overflow:hidden;border-radius:var(--radius-md);background:var(--panel)}
  .preview-panel header{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-bottom:1px solid var(--border);background:rgb(var(--overlay-rgb) / .025);font-family:var(--mono)}
  .preview-panel header span{color:var(--accent);font-size:var(--text-xs);font-weight:750}
  .preview-panel header small{min-width:0;color:var(--text);font:650 var(--text-xs)/1.45 var(--mono);text-align:end;overflow-wrap:anywhere}
  .monitor-panel header{flex-wrap:wrap;gap:4px 12px}
  .monitor-panel header small{font-size:var(--text-2xs);text-align:start}
  .discover-panel header small{color:var(--muted);font:600 var(--text-2xs)/1.25 var(--font-sans)}
  .candidate-list{display:grid;gap:5px;padding:8px}
  .candidate-row{display:grid;grid-template-columns:minmax(0,1fr) auto;width:100%;min-width:0;align-items:baseline;gap:4px 6px;padding:8px 9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:transparent;color:var(--text);text-align:left;cursor:pointer}
  .candidate-row:hover{background:color-mix(in srgb,var(--accent) 5%,var(--panel-raised))}.candidate-row:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
  .candidate-row:is(:hover,:focus-visible) strong{color:var(--interface-accent)}
  .candidate-row.selected{border-color:var(--interface-accent);background:var(--selection-surface);box-shadow:inset 3px 0 var(--interface-accent)}
  .candidate-row strong,.candidate-row small{min-width:0;overflow-wrap:anywhere}
  .candidate-row strong{grid-column:1/-1;font:650 var(--text-xs)/1.45 var(--mono)}
  .candidate-row small{color:var(--muted);font:500 .75rem/1.4 var(--font-sans)}
  .candidate-row b{color:var(--muted);font:700 .75rem var(--mono);font-variant-numeric:tabular-nums}
  .candidate-row.selected b{color:var(--interface-accent)}
  .preview-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:6px;border-bottom:1px solid var(--border);background:var(--panel-raised)}
  .preview-tabs button{min-width:0;min-height:44px;padding:6px;border:1px solid transparent;border-radius:var(--radius-sm);background:transparent;color:var(--muted);font:650 var(--text-xs) var(--font-sans);text-align:center;cursor:pointer}
  .preview-tabs button:hover,.preview-tabs button.active{border-color:color-mix(in srgb,var(--accent) 55%,var(--border));background:var(--panel);color:var(--accent)}
  .preview-tabs button:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
  .mobile-domain-picker{display:none}
  .preview-tab-panel{min-width:0}
  .preview-tab-panel:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .mutation{display:none}
  .assessment{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding:0 14px}
  .assessment div:last-child{grid-column:1/-1;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;border-top:1px solid var(--border)}
  .assessment div:last-child small{grid-column:1/-1}
  .assessment div:first-child{padding-right:8px}
  .source-segments{grid-column:1/-1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px 8px;margin:0;padding:0 0 12px;list-style:none}
  .source-segments li{display:grid;gap:2px;align-content:start;border-top:4px dashed var(--border-strong);padding-top:4px;overflow-wrap:anywhere;font:600 .75rem/1.35 var(--font-sans)}
  @container homepage-preview (440px <= width <= 640px){.source-segments{grid-template-columns:repeat(4,minmax(0,1fr))}}
  .source-segments b{font-weight:500;color:var(--muted)}
  .source-segments .state-success{border-top:4px solid var(--interface-accent)}
  .source-segments :is(.state-partial,.state-inconclusive){border-top-color:var(--amber)}
  .assessment div{display:grid;align-content:start;min-width:0;gap:4px;padding-block:12px;overflow-wrap:anywhere}
  .assessment small{color:var(--muted);font:550 var(--text-xs) var(--font-sans)}
  .assessment strong{color:var(--text);font:700 1rem var(--font-sans)}.assessment strong span{color:var(--muted);font-size:.75rem}.assessment .triage-score{color:var(--muted);font:600 var(--text-2xs) var(--mono)}
  .preview-findings{display:grid;gap:2px;padding:6px 14px;border-top:1px solid var(--border)}
  .preview-findings p{display:grid;grid-template-columns:auto minmax(0,1fr);gap:9px;align-items:center;margin:0;padding:7px 0;background:var(--panel)}
  .preview-findings strong{min-width:0;font:650 var(--text-xs) var(--font-sans);overflow-wrap:anywhere}
  .finding-state{justify-self:start;padding:3px 7px}
  .preview-evidence-map{min-width:0;padding:10px 12px 7px;background:linear-gradient(145deg,var(--panel),color-mix(in srgb,var(--panel-raised) 84%,var(--accent) 3%))}
  .preview-evidence-map svg{display:block;width:100%;height:auto;max-height:238px;overflow:visible}
  .evidence-edge{fill:none;stroke:var(--border-strong);stroke-width:1.6;stroke-linecap:round}
  .evidence-flow{stroke:var(--accent);stroke-width:1.8;stroke-linecap:round;opacity:.8}
  .map-node rect{fill:var(--panel-raised);stroke:var(--border-strong);stroke-width:1.5}
  .map-node text{fill:var(--text);font:700 11px var(--mono)}.map-node .node-state{fill:var(--muted);font-size:9px;text-transform:uppercase}
  .map-node.state-success rect{stroke:var(--accent2)}.map-node.state-partial rect,.map-node.state-inconclusive rect{stroke:var(--amber)}.map-node.state-unavailable rect{stroke:var(--muted);stroke-dasharray:4 3}
  .assessment-node rect{fill:rgb(var(--accent-rgb) / .08);stroke:var(--accent)}.assessment-node text{fill:var(--accent)}
  .action-node rect{fill:rgb(var(--amber-rgb) / .06);stroke:var(--amber)}.action-node text{fill:var(--text)}.action-node .node-state{fill:var(--amber);font-size:8px}
  .lookup-timeline{display:grid;gap:0;margin:0;padding:16px 18px;list-style:none}.lookup-timeline li{display:grid;position:relative;grid-template-columns:12px minmax(0,1fr);gap:8px;min-height:68px}.lookup-timeline li::before{content:"";position:absolute;top:13px;bottom:-7px;left:4px;width:1px;background:var(--border)}.lookup-timeline li:last-child::before{display:none}.lookup-timeline li>span{z-index:1;width:9px;height:9px;margin-top:8px;border:2px solid var(--muted);border-radius:50%;background:var(--panel)}.lookup-timeline li.changed>span{border-color:var(--amber);box-shadow:0 0 7px rgb(var(--amber-rgb) / .32)}.lookup-timeline li strong,.lookup-timeline li small{display:block}.lookup-timeline li strong{font:650 var(--text-xs) var(--mono)}.lookup-timeline li small{margin-top:4px;color:var(--muted);font-size:.75rem;line-height:1.35}.lookup-timeline .change-summary{color:var(--accent)}
  .monitor-summary { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1px; padding:1px; background:var(--border) }
  /* Both totals follow the taller label, even at enlarged text sizes. */
  .monitor-summary > div { display:grid; grid-row:span 2; grid-template-rows:subgrid; gap:5px; min-width:0; padding:10px 11px; background:var(--panel) }
  .monitor-summary small { color:var(--muted); font:600 var(--text-2xs)/1.3 var(--font-sans); overflow-wrap:anywhere }
  .monitor-summary > div strong { color:var(--text); font:750 1rem/1.2 var(--mono) }
  .monitor-summary p{display:flex;grid-column:1 / -1;gap:8px;align-items:center;margin:0;padding:10px;background:var(--panel)}
  .monitor-summary p span{width:7px;height:7px;flex:0 0 auto;border-radius:50%;background:var(--amber);box-shadow:0 0 7px rgb(var(--amber-rgb) / .35)}
  .monitor-summary p strong{font:650 var(--text-2xs) var(--mono)}
  .preview-note a{display:inline-flex;align-items:center;gap:6px;min-height:44px;font:650 var(--text-xs) var(--font-sans);text-decoration:underline;text-underline-offset:.22em}
  .preview-note{display:flex;justify-content:flex-end;margin:4px 0 0}
  @container homepage-preview (width > 640px){
    .preview-frame{padding:14px}
    .product-preview{gap:12px}
    .frame-bar{padding-bottom:12px}
    .candidate-list{padding:10px}
    .discover-panel,.monitor-panel{display:flex;flex-direction:column;align-self:stretch}
    .candidate-list,.monitor-summary{flex:1}
    .candidate-row{align-content:center}
    .lookup-panel{display:flex;flex-direction:column;align-self:stretch}
    .preview-findings{gap:4px;padding-block:10px}
    .assessment div{gap:5px;padding-block:12px}
    .preview-tab-panel{flex:1 1 auto}
    /* The summary narrows between the stacked and wide layouts;
       scale its values and padding so single-word states are never clipped. */
    .assessment{padding-inline:clamp(9px,1.65cqi,13px)}
    .assessment strong{font-size:clamp(.88rem,2.2cqi,1.05rem)}
  }
  @container homepage-preview (max-width:640px){.product-preview{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:auto auto}.lookup-panel{grid-column:1 / -1;grid-row:1}.discover-panel{grid-column:1;grid-row:2}.monitor-panel{grid-column:2;grid-row:2}}
  @container homepage-preview (max-width:520px){
    .preview-frame{padding:6px}.frame-bar{padding-bottom:6px}
    .frame-chip{font-family:var(--font-sans);letter-spacing:normal;text-transform:none}
    .frame-bar{flex-wrap:wrap;row-gap:5px}
    .frame-path{flex:1 1 19ch}
    .preview-note{justify-content:center}
    .product-preview{grid-template-columns:minmax(0,1fr)}
    .lookup-panel{grid-column:auto;grid-row:auto}
    .discover-panel,.monitor-panel{display:none}
    .mobile-domain-picker{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:8px 9px;border-bottom:1px solid var(--border);color:var(--muted);font:650 var(--text-2xs) var(--mono)}
    .mobile-domain-picker select{width:100%;min-width:0;min-height:44px;padding-block:5px;border:1px solid var(--border);border-radius:var(--radius-sm);background-color:var(--panel-raised);color:var(--text);font:650 .75rem var(--mono)}
    .preview-evidence-map{display:none}
    .lookup-panel .subject{display:none}
    .lookup-panel header .mutation{display:block;min-width:0;color:var(--text);font:650 var(--text-xs)/1.45 var(--font-sans);text-align:end;overflow-wrap:anywhere}
    .assessment div:last-child{display:flex;flex-wrap:wrap;justify-content:space-between}
    .assessment div:last-child small{flex:1 0 100%}
  }
  /* The evidence diagram and the text key use the same source states. */
  .mobile-source-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;margin:0;padding:1px;background:var(--border);list-style:none}
  .mobile-source-summary li{display:flex;min-height:44px;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:5px;padding:8px 9px;background:var(--panel)}
  .mobile-source-summary li:last-child{grid-column:1 / -1}
  .mobile-source-summary span{min-width:0;overflow-wrap:anywhere;font:650 .75rem var(--font-sans)}
  .mobile-source-summary strong{color:var(--muted);font:700 .68rem var(--mono);text-transform:uppercase}
  .mobile-source-summary .state-success strong{color:var(--accent2)}
  .mobile-source-summary .state-warning strong,.mobile-source-summary .state-partial strong,.mobile-source-summary .state-inconclusive strong{color:var(--amber)}
  .mobile-source-summary .state-error strong{color:var(--danger)}
  .mobile-source-summary .state-unavailable strong{color:var(--muted)}
  .mobile-next-action{display:flex;min-width:0;align-items:flex-start;justify-content:space-between;gap:10px;margin:0;padding:10px;border-top:1px solid var(--border);background:rgb(var(--amber-rgb) / .04);font:650 .75rem var(--mono)}
  .mobile-next-action strong{color:var(--amber);text-transform:uppercase}.mobile-next-action span{min-width:0;color:var(--text);text-align:right;overflow-wrap:anywhere}
</style>
