<script lang="ts">
  import DomainReading from '#lib/components/DomainReading.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import { SYNTHETIC_BRAND } from '#lib/synthetic-brand.ts';
  import { previewTimeline, type PreviewId } from '#lib/analysis/public-preview.ts';
  import { evidenceStatusChipClass } from '#lib/analysis/evidence-status-tone.ts';

  type PreviewCandidate = Readonly<{
    id: PreviewId;
    domain: string;
    mutation: string;
    availability: string;
    risk: number;
    question: string;
    observation: string;
    nextAction: string;
    compactAction: string;
    signals: readonly Readonly<{ label: string; kind: 'Observed' | 'Context' | 'Review' }>[];
    evidence: Readonly<{
      registry: Readonly<{ status: string }>;
      dns: Readonly<{ status: string }>;
      website: Readonly<{ status: string }>;
      certificate: Readonly<{ status: string }>;
    }>;
  }>;

  const previewCandidates: readonly PreviewCandidate[] = Object.freeze([
    Object.freeze({
      id: 'credential-lure', domain: SYNTHETIC_BRAND.loginDomain, mutation: 'Adds “-login” to the name', availability: 'Registered', risk: 78,
      question: 'What did the website show?', observation: 'The website check was limited, but it did find a password form.',
      nextAction: 'Review the limited website evidence', compactAction: 'Review website',
      signals: [{ label: 'Recent registration', kind: 'Observed' }, { label: 'Password form present', kind: 'Observed' }] as const,
      evidence: Object.freeze({
        registry: Object.freeze({ status: 'Complete' }), dns: Object.freeze({ status: 'Complete' }),
        website: Object.freeze({ status: 'Limited' }), certificate: Object.freeze({ status: 'Complete' }),
      }),
    }),
    Object.freeze({
      id: 'character-edit', domain: SYNTHETIC_BRAND.lookalikeDomain, mutation: 'Replaces the letter o with a zero', availability: 'Registered', risk: 34,
      question: 'Which certificate does it use?', observation: 'The page looked parked. Certificate details were unavailable.',
      nextAction: 'Repeat certificate collection', compactAction: 'Repeat certificate',
      signals: [{ label: 'Letter o replaced by zero', kind: 'Context' }, { label: 'Parked page pattern', kind: 'Review' }] as const,
      evidence: Object.freeze({
        registry: Object.freeze({ status: 'Complete' }), dns: Object.freeze({ status: 'Complete' }),
        website: Object.freeze({ status: 'Limited' }), certificate: Object.freeze({ status: 'Unavailable' }),
      }),
    }),
    Object.freeze({
      id: 'alternate-tld', domain: SYNTHETIC_BRAND.alternateDomain, mutation: 'Uses a different domain ending', availability: 'Unknown', risk: 52,
      question: 'Is this name registered?', observation: 'The registry gave no clear answer and DNS was unavailable. That does not mean the name is free.',
      nextAction: 'Repeat registration collection', compactAction: 'Repeat registration',
      signals: [{ label: 'Official label on alternate TLD', kind: 'Context' }, { label: 'Collection intentionally incomplete', kind: 'Review' }] as const,
      evidence: Object.freeze({
        registry: Object.freeze({ status: 'Inconclusive' }), dns: Object.freeze({ status: 'Unavailable' }),
        website: Object.freeze({ status: 'Limited' }), certificate: Object.freeze({ status: 'Unavailable' }),
      }),
    }),
  ]);

  const initialCandidate = previewCandidates[0];
  if (!initialCandidate) throw new Error('The homepage example requires one candidate.');
  let selectedCandidateId = $state<string>(initialCandidate.id);
  const selected = $derived(previewCandidates.find((candidate) => candidate.id === selectedCandidateId) ?? initialCandidate);
  const position = $derived(previewCandidates.indexOf(selected) + 1);
  let choosing = $state(false);
  let chooser = $state<HTMLButtonElement>();
  function choose(id: string) {
    selectedCandidateId = id;
    choosing = false;
    chooser?.focus();
  }
  const timeline = $derived(previewTimeline(selected.id).toReversed());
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
  const cueText = $derived(`${selected.signals.length} review cue${selected.signals.length === 1 ? '' : 's'}`);
  const directSourceCount = sourceLabels.length;
  const completeSourceCount = $derived(candidateCompleteSourceCount(selected));
  const materialChange = $derived(timeline.find((entry) => entry.changes.length > 0) ?? null);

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
<div class="frame-bar"><span><IntelligenceIcon name="lookup" size={18} />Compare names</span><span class="frame-chip">Fictional example</span></div>
<section class="product-preview" aria-label="Fictional name comparison">
  <div class="names">
    <div class="name"><small>Reference</small><strong><DomainReading name={SYNTHETIC_BRAND.officialDomain} registration={SYNTHETIC_BRAND.officialDomain} /></strong></div>
    <div class="name selected-name">
      <small>Selected domain</small>
      <strong><DomainReading name={selected.domain} compare={SYNTHETIC_BRAND.officialDomain} highlightTld={selected.id === 'alternate-tld'} /></strong>
      <button bind:this={chooser} type="button" class="change" aria-expanded={choosing} aria-controls="homepage-preview-names" onclick={() => choosing = !choosing}><span>{position} of {previewCandidates.length}</span> <span>Change<span class="sr-only"> the selected domain</span></span></button>
    </div>
    <div id="homepage-preview-names" class="candidate-list" role="group" aria-label="Example domains" hidden={!choosing}>
      {#each previewCandidates as candidate}
        <button
          type="button"
          class={['candidate-row', { selected: candidate.id === selected.id }]}
          aria-pressed={candidate.id === selected.id}
          onclick={() => choose(candidate.id)}
        >
          <strong><DomainReading name={candidate.domain} compare={SYNTHETIC_BRAND.officialDomain} highlightTld={candidate.id === 'alternate-tld'} /></strong>
          <small>{candidate.mutation} · {candidateCompleteSourceCount(candidate)} of {directSourceCount} sources complete</small>
        </button>
      {/each}
    </div>
    <p>{selected.mutation}. The name alone doesn’t tell you who runs the site.</p>
  </div>
    <div class="preview-tabs workspace-view-nav" role="tablist" aria-label="Fictional example views">
      {#each previewTabs as tab}
        <button
          id={`homepage-preview-tab-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={previewView === tab.id}
          aria-controls="homepage-preview-panel"
          tabindex={previewView === tab.id ? 0 : -1}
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
        <dl class="facts">
          <div><dt>Registration</dt><dd>{selected.availability}</dd></div>
          <div><dt>Sources</dt><dd>{completeSourceCount} of {directSourceCount} complete</dd></div>
        </dl>
        <div class="open-question">
          <h2>{selected.question}</h2>
          <p>{selected.observation}</p>
          <p><strong>Next</strong> {selected.nextAction}</p>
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
            <g class={`map-node state-${directSources[0]?.status}`} transform="translate(18 22)"><rect width="124" height="44" rx="9"/><text x="12" y="18">Registry</text><text class="node-state" x="12" y="34">{directSources[0]?.detail}</text></g>
            <g class={`map-node state-${directSources[1]?.status}`} transform="translate(18 80)"><rect width="124" height="44" rx="9"/><text x="12" y="18">DNS</text><text class="node-state" x="12" y="34">{directSources[1]?.detail}</text></g>
            <g class={`map-node state-${directSources[2]?.status}`} transform="translate(18 138)"><rect width="124" height="44" rx="9"/><text x="12" y="18">Website</text><text class="node-state" x="12" y="34">{directSources[2]?.detail}</text></g>
            <g class="map-node assessment-node" transform="translate(278 91)"><rect width="96" height="50" rx="12"/><text x="48" y="20" text-anchor="middle">Assessment</text><text class="node-state" x="48" y="37" text-anchor="middle">{cueText}</text></g>
            <g class={`map-node state-${directSources[3]?.status}`} transform="translate(478 48)"><rect width="124" height="44" rx="9"/><text x="12" y="18">Certificate</text><text class="node-state" x="12" y="34">{directSources[3]?.detail}</text></g>
            <g class="map-node action-node" transform="translate(478 128)"><rect width="124" height="48" rx="9"/><text x="62" y="19" text-anchor="middle">Next review action</text><text class="node-state" x="62" y="36" text-anchor="middle">{selected.compactAction}</text></g>
          </svg>
        </div>
        <ul class="source-summary" aria-label="Fictional source status">
          {#each directSources as source}
            <li class={`state-${source.status}`}><span>{source.label}</span><strong>{source.detail}</strong></li>
          {/each}
        </ul>
        <div class="preview-findings" role="group" aria-label="Fictional review cues">
          {#each selected.signals as signal}
            <p><span class="chip finding-state {evidenceStatusChipClass(signal.kind)}">{signal.kind}</span><strong>{signal.label}</strong></p>
          {/each}
          <p class="triage-score">Risk triage <b>{selected.risk}</b>/100</p>
        </div>
      {:else}
        <p class="retained">{timeline.length} retained checks · {materialChange?.changes.length ?? 0} changed fields</p>
        <ol class="lookup-timeline" aria-label="Fictional example timeline">
          {#each timeline as entry,index}
            <li class={{ changed: entry.changes.length > 0 }}>
              <span aria-hidden="true"></span>
              <div>
                <strong>{entry.label}</strong>
                <small>{observationDate(entry.capturedAt)} · {index === 0 ? 'Latest observation' : entry.repeated ? 'Repeated observation' : 'Earlier observation'}</small>
                {#if entry.changes.length > 0}<small class="change-summary">{entry.changes.length} changed field{entry.changes.length === 1 ? '' : 's'} · {entry.changes.join(', ')}</small>{/if}
              </div>
            </li>
          {/each}
        </ol>
      {/if}
      {/key}
    </div>
</section>
<p class="preview-note">
  <span class="sr-only" role="status">{selected.domain}: {completeSourceCount} of {directSourceCount} sources complete. {selected.nextAction}.</span>
  <a href={`/demo?example=${selected.id}${previewView === 'overview' ? '' : `&view=${previewView}`}`}><span>Explore this example<span class="sr-only"> for {selected.domain}</span></span><IntelligenceIcon name="arrow-right" size={16} /></a>
</p>
</div>

<style>
  /* One framed surface carries the depth; the content inside stays flat. */
  .preview-frame{container:preview-frame / inline-size;min-width:0;overflow:hidden;border:1px solid color-mix(in srgb,var(--interface-accent) 26%,var(--border));border-radius:calc(var(--radius-md) + 4px);background:var(--panel);box-shadow:var(--elevation-frame)}
  .frame-bar{display:flex;min-width:0;min-height:54px;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 10px;padding:8px var(--frame-pad);border-bottom:1px solid var(--border);font:650 var(--text-md) var(--font-sans)}
  .frame-bar>span:first-child{display:inline-flex;align-items:center;gap:10px}
  .frame-chip{flex:0 0 auto;padding:4px 9px;border-radius:var(--radius-sm);background:var(--selection-surface);color:var(--interface-accent);font:650 var(--text-xs)/1.3 var(--font-sans)}
  .preview-frame{--frame-pad:16px}
  @media(prefers-reduced-motion:no-preference){
    :global(:root:not([data-effects='minimal'])) .preview-tab-panel > *{animation:reveal-evidence .16s ease-out}
  }
  @keyframes reveal-evidence{from{transform:translateY(2px);opacity:.78}}
  .product-preview{min-width:0;padding:18px var(--frame-pad) 20px}
  .names{display:grid;gap:14px;min-width:0}
  .names p{margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .name{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 12px;align-items:center;min-width:0}
  .name small{color:var(--muted);font-size:var(--text-sm)}
  .name strong{grid-column:1 / -1;min-width:0;font:600 clamp(1.05rem,5.3cqi,1.65rem)/1.35 var(--mono);letter-spacing:-.01em}
  .selected-name small{grid-area:1 / 1}
  .change{display:inline-flex;grid-area:1 / 2;align-items:center;gap:12px;min-height:44px;margin-block:-8px;padding:0;border:0;background:none;color:var(--interface-accent);font:600 var(--text-sm) var(--font-sans);cursor:pointer}
  .change>span:last-child{text-decoration:underline;text-underline-offset:.2em}
  .change>span:first-child{color:var(--muted);font-variant-numeric:tabular-nums;font-weight:500}
  .change:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .candidate-list{display:grid;border-block:1px solid var(--border)}
  .candidate-list[hidden]{display:none}
  .candidate-row{display:grid;gap:2px;width:100%;min-width:0;min-height:52px;align-content:center;padding:8px 10px;border:0;background:transparent;color:var(--text);text-align:left;cursor:pointer}
  .candidate-row+.candidate-row{border-top:1px solid var(--border)}
  .candidate-row:is(:hover,:focus-visible) strong{color:var(--interface-accent)}
  .candidate-row:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
  .candidate-row.selected{background:var(--selection-surface);box-shadow:inset 3px 0 var(--interface-accent)}
  .candidate-row :is(strong,small){min-width:0;overflow-wrap:anywhere}
  .candidate-row strong{font:650 var(--text-sm)/1.45 var(--mono)}
  .candidate-row small{color:var(--muted);font-size:var(--text-xs)}
  .preview-tabs{margin:14px 0 0}
  .preview-tab-panel{min-width:0}
  .preview-tab-panel:focus-visible{outline:2px solid var(--focus);outline-offset:4px}
  .facts{margin:0}
  .facts div{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 16px;padding:12px 0;border-bottom:1px solid var(--border)}
  .facts dt{font-weight:650}
  .facts dd{margin:0;font-variant-numeric:tabular-nums}
  .open-question{display:grid;gap:6px;margin-top:14px;padding:14px 16px;border-radius:var(--radius-sm);background:var(--panel-raised)}
  .open-question h2{margin:0;font:680 var(--text-md)/1.4 var(--font-sans)}
  .open-question p{margin:0;color:var(--muted);line-height:1.5}
  .open-question p strong{margin-inline-end:6px;color:var(--text)}
  .preview-evidence-map{min-width:0;padding:12px 0 8px}
  .preview-evidence-map svg{display:block;width:100%;height:auto;max-height:238px;overflow:visible}
  .evidence-edge{fill:none;stroke:var(--border-strong);stroke-width:1.6;stroke-linecap:round}
  .evidence-flow{stroke:var(--accent);stroke-width:1.8;stroke-linecap:round;opacity:.8}
  .map-node rect{fill:var(--panel-raised);stroke:var(--border-strong);stroke-width:1.5}
  .map-node text{fill:var(--text);font:700 11px var(--font-sans)}.map-node .node-state{fill:var(--muted);font-size:9px;text-transform:uppercase}
  .map-node.state-success rect{stroke:var(--accent2)}.map-node.state-partial rect,.map-node.state-inconclusive rect{stroke:var(--amber)}.map-node.state-unavailable rect{stroke:var(--muted);stroke-dasharray:4 3}
  .assessment-node rect{fill:rgb(var(--accent-rgb) / .08);stroke:var(--accent)}.assessment-node text{fill:var(--accent)}
  .action-node rect{fill:rgb(var(--amber-rgb) / .06);stroke:var(--amber)}.action-node text{fill:var(--text)}.action-node .node-state{fill:var(--amber);font-size:8px}
  /* The diagram and the text list use the same source states. */
  .source-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 20px;margin:0;padding:0;list-style:none}
  .source-summary li{display:flex;min-height:40px;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:2px 8px;border-bottom:1px solid var(--border);font-size:var(--text-sm)}
  .source-summary strong{color:var(--muted);font-weight:600}
  .source-summary .state-success strong{color:var(--accent2)}
  .source-summary :is(.state-partial,.state-inconclusive) strong{color:var(--amber)}
  .source-summary .state-unavailable strong{color:var(--muted)}
  .preview-findings{display:grid;gap:8px;padding-top:12px}
  .preview-findings p{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center;margin:0}
  .preview-findings strong{min-width:0;font:600 var(--text-sm) var(--font-sans);overflow-wrap:anywhere}
  .finding-state{padding:3px 7px}
  .preview-findings .triage-score{gap:0;color:var(--muted);font-size:var(--text-sm);font-variant-numeric:tabular-nums}
  .triage-score b{margin-inline-start:.4em;color:var(--text)}
  .retained{margin:12px 0 0;font-size:var(--text-sm);font-weight:620;font-variant-numeric:tabular-nums}
  .lookup-timeline{display:grid;gap:0;margin:0;padding:12px 0 0;list-style:none}.lookup-timeline li{display:grid;position:relative;grid-template-columns:12px minmax(0,1fr);gap:8px;min-height:62px}.lookup-timeline li::before{content:"";position:absolute;top:13px;bottom:-7px;left:4px;width:1px;background:var(--border)}.lookup-timeline li:last-child::before{display:none}.lookup-timeline li>span{z-index:1;width:9px;height:9px;margin-top:8px;border:2px solid var(--muted);border-radius:50%;background:var(--panel)}.lookup-timeline li.changed>span{border-color:var(--amber)}.lookup-timeline li strong,.lookup-timeline li small{display:block}.lookup-timeline li strong{font:650 var(--text-sm) var(--font-sans)}.lookup-timeline li small{margin-top:4px;color:var(--muted);font-size:var(--text-xs);line-height:1.4}.lookup-timeline .change-summary{color:var(--accent)}
  .preview-note{margin:0;border-top:1px solid var(--border);background:var(--selection-surface)}
  .preview-note a{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:52px;padding:8px var(--frame-pad);color:var(--interface-accent);font:650 var(--text-md) var(--font-sans);text-decoration:none}
  .preview-note a:is(:hover,:focus-visible){text-decoration:underline;text-underline-offset:.22em}
  .preview-note a:focus-visible{outline:2px solid var(--focus);outline-offset:-3px}
  @container homepage-preview (width > 520px){
    .preview-frame{--frame-pad:26px}
    .product-preview{padding-block:22px 24px}
  }
  @container homepage-preview (max-width:520px){ .preview-evidence-map{display:none} }
</style>
