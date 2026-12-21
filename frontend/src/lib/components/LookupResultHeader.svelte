<script lang="ts">
  import DomainReading from '#lib/components/DomainReading.svelte';
  import { tick } from 'svelte';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { availabilityStatusDisplay } from '#lib/analysis/availability-status-display.ts';
  import { handlesLocalLink } from '#lib/link-activation.ts';

  let {
    title,
    state: resultState,
    isSubdomain,
    registrableDomain,
    inputHostname,
    observationHostname,
    finalHost,
    selectedUrl = false,
    observedAt,
    depth,
    caseHref,
    caseLabel,
    onCaseOpen,
    onExport,
    onReportExport = null,
    onBriefExport = null,
  }: {
    title: string;
    state: string;
    isSubdomain: boolean;
    registrableDomain: string;
    inputHostname: string;
    observationHostname: string | null;
    finalHost: string | null;
    selectedUrl?: boolean;
    observedAt: string | null;
    depth: 'fast' | 'deep';
    caseHref: string | null;
    caseLabel: string;
    onCaseOpen: () => void;
    onExport: () => void;
    onReportExport?: ((includeAttribution: boolean) => void) | null;
    onBriefExport?: (() => void) | null;
  } = $props();

  let exportMenuOpen = $state(false);
  let exportSummary = $state<HTMLElement>();
  let includeAttribution = $state(true);
  const availability = $derived(availabilityStatusDisplay(resultState));
  const observationTime = $derived(observedAt && Number.isFinite(Date.parse(observedAt)) ? observedAt : null);
  async function runExport(event: MouseEvent, action: () => void) {
    const control = event.currentTarget;
    action();
    const returnFocus = document.activeElement === control;
    exportMenuOpen = false;
    if (returnFocus) {
      await tick();
      if (document.activeElement === document.body || document.activeElement === control) exportSummary?.focus({ preventScroll: true });
    }
  }
</script>

<header class="result-head">
  <div class="result-subject">
    <p class="eyebrow">Lookup result</p>
    <h2 id="lookup-result-title"><DomainReading name={title} registration={registrableDomain} /></h2>
    {#if isSubdomain}
      <p class="scope">Registration: <code>{registrableDomain}</code>.{'\n'}{#if depth === 'deep' && observationHostname}DNS, TLS and web observation target: <code>{observationHostname}</code>.{:else}Submitted hostname: <code>{inputHostname}</code>.{/if}</p>
    {/if}
    {#if depth === 'deep' && finalHost && observationHostname && finalHost !== observationHostname}
      <p>Final website host: <code>{finalHost}</code></p>
    {/if}
    {#if selectedUrl}<p>Web evidence concerns the selected URL, not a homepage check. Its request path is shown in HTTP evidence; queries are omitted.</p>{/if}
  </div>
  <div class="result-trailing">
    <div class="result-context">
      <span>{depth === 'deep' ? 'Deep' : 'Fast'} lookup</span>
      <span class="chip {availability.className}">{availability.label}{#if isSubdomain}<span>{' · '}</span><span class="registration-domain">{registrableDomain}</span>{/if}</span>
      {#if observationTime}<span class="result-time">Latest recorded time <time datetime={observationTime}>{formatEvidenceDate(observationTime)}</time></span>{:else}<span class="result-time">Source and response times unavailable</span>{/if}
    </div>
    <div class="result-actions">
      {#if caseHref}<a class="btn" href={caseHref} onclick={(event) => { if (handlesLocalLink(event)) onCaseOpen(); }}>{caseLabel}</a>{/if}
      <details class="export-menu" bind:open={exportMenuOpen}>
        <summary class="btn" bind:this={exportSummary}>Export</summary>
        <div class="export-options" role="group" aria-label="Export Lookup result">
          {#if onReportExport}
            <button type="button" onclick={(event) => void runExport(event, () => onReportExport(includeAttribution))}>Download report</button>
            <label class="export-choice">
              <input type="checkbox" bind:checked={includeAttribution}>
              <span>Include generator footer</span>
            </label>
          {/if}
          {#if onBriefExport}
            <button type="button" onclick={(event) => void runExport(event, onBriefExport)}>Download brief</button>
          {/if}
          <button type="button" onclick={(event) => void runExport(event, onExport)}>Export evidence JSON</button>
        </div>
      </details>
    </div>
  </div>
</header>

<style>
  .result-head{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,max-content);align-items:start;gap:12px 24px;margin:24px 0 0;padding:var(--card-pad);background:var(--panel);border:1px solid var(--border);border-radius:var(--radius-lg);box-shadow:var(--elevation-console)}
  .result-subject,.result-trailing{min-width:0}
  .result-head h2{margin:0;font:700 clamp(1.35rem,3vw,2.125rem)/1.25 var(--mono);letter-spacing:-.03em;overflow-wrap:anywhere}
  .result-head p{margin:5px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.45;overflow-wrap:anywhere}
  .result-subject .eyebrow{margin:0 0 6px;letter-spacing:0;text-transform:none;font:600 var(--text-xs)/1.4 var(--font-sans);color:var(--interface-accent)}
  .result-trailing{display:grid;gap:8px;max-width:23rem}
  .result-context{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px 10px;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .scope{white-space:pre-line}
  .result-context .chip{display:inline;max-width:100%;white-space:normal;overflow-wrap:anywhere;text-transform:capitalize;font-size:var(--text-xs)}
  .registration-domain{text-transform:none;user-select:all}
  .result-time{flex-basis:100%;text-align:end;overflow-wrap:anywhere}
  .result-time time{display:inline-block;max-width:100%;font-family:var(--mono)}
  .result-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
  .export-menu{position:relative}
  .export-menu>summary{display:list-item;align-content:center;cursor:pointer;list-style-position:inside}
  .export-menu>summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .export-options{position:absolute;z-index:18;top:calc(100% + 6px);right:0;display:grid;min-width:210px;padding:5px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);box-shadow:0 14px 34px rgb(var(--shadow-rgb) / .24)}
  .export-options button{width:100%;padding:9px 10px;border:0;border-radius:var(--radius-sm);background:transparent;color:var(--text);font:650 var(--text-xs) var(--mono);text-align:left;cursor:pointer}
  .export-options button:hover,.export-options button:focus-visible{background:rgb(var(--accent-rgb) / .09);color:var(--accent)}
  .export-choice{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-top:1px solid var(--border);color:var(--muted);font:var(--text-2xs) var(--mono);line-height:1.4;cursor:pointer}.export-choice input{flex:0 0 auto;margin-top:2px}
  @media(max-width:650px){
    .result-head{grid-template-columns:minmax(0,1fr)}
    .result-trailing{max-width:none}
    .result-context,.result-actions{justify-content:flex-start}
    .result-time{text-align:start}
    .export-menu{margin-inline-start:auto}
    .export-options{right:0;max-width:calc(100vw - 40px)}
  }
</style>
