<script lang="ts">
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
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

  const scope = $derived.by(() => {
    const roles = new Map<string, string[]>();
    function add(host: string, role: string) {
      roles.set(host, [...(roles.get(host) ?? []), role]);
    }
    if (isSubdomain) add(registrableDomain, 'Registration');
    if (depth === 'deep' && observationHostname) {
      if (isSubdomain || (finalHost && finalHost !== observationHostname))
        add(observationHostname, 'DNS, TLS and web observation target');
      if (finalHost && finalHost !== observationHostname) add(finalHost, 'Final website host');
    } else if (isSubdomain) add(inputHostname, 'Submitted hostname');
    return [...roles];
  });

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
    <p class="sr-only">Lookup result</p>
    <h2 id="lookup-result-title"><DomainReading name={title} registration={registrableDomain} /></h2>
    <div class="result-context">
      <span>{depth === 'deep' ? 'Deep' : 'Fast'} lookup</span>
      <span class="chip {availability.className}">{availability.label}{#if isSubdomain}<span>{' · '}</span><span class="registration-domain">{registrableDomain}</span>{/if}</span>
      {#if observationTime}<span class="result-time">Latest<span class="sr-only"> recorded timestamp</span> <time datetime={observationTime}>{formatEvidenceDate(observationTime)}</time></span>{:else}<span class="result-time">Source and response times unavailable</span>{/if}
    </div>
    {#if scope.length}
      <dl class="scope" aria-label="Host roles">
        {#each scope as [host, roles] (host)}
          <div><dt>{roles.join(' · ')}:</dt>{' '}<dd><code><DomainReading name={host} /></code>.</dd></div>{' '}
        {/each}
      </dl>
    {/if}
    {#if selectedUrl}<p>Web evidence concerns the selected URL, not a homepage check. Its request path is shown in HTTP evidence; queries are omitted.</p>{/if}
  </div>
  <div class="result-trailing">
    <div class="result-actions">
      {#if caseHref}<a class="btn" href={caseHref} onclick={(event) => { if (handlesLocalLink(event)) onCaseOpen(); }}>{caseLabel}</a>{/if}
      <details class="export-menu" bind:open={exportMenuOpen}>
        <summary class="btn" bind:this={exportSummary}>Export <IntelligenceIcon name="chevron-down" size={14} className="menu-chevron" /></summary>
        <div class="export-options" role="group" aria-label="Export Lookup result">
          {#if onReportExport}
            <button type="button" onclick={(event) => void runExport(event, () => onReportExport(includeAttribution))}>Download report<small>Markdown for a reviewer. Source details and results, not for import.</small></button>
            <label class="export-choice">
              <input type="checkbox" bind:checked={includeAttribution}>
              <span>Include generator footer</span>
            </label>
          {/if}
          {#if onBriefExport}
            <button type="button" onclick={(event) => void runExport(event, onBriefExport)}>Download brief<small>Markdown summary for a handoff. Read only, not for import.</small></button>
          {/if}
          <button type="button" onclick={(event) => void runExport(event, onExport)}>Export evidence JSON<small>Replay or compare in the console or CLI. Includes the target and retained observations.</small></button>
        </div>
      </details>
    </div>
  </div>
</header>

<style>
  .result-head{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,max-content);align-items:start;gap:12px 24px;margin:24px 0 0;padding:var(--card-pad);background:var(--panel);border:1px solid var(--border);border-radius:var(--radius-lg);box-shadow:var(--elevation-console)}
  .result-head { padding:14px 0; border:0; border-block:1px solid var(--border); background:none; border-radius:0; box-shadow:none; }
  .result-subject,.result-trailing{min-width:0}
  .result-head h2{margin:0;font:700 clamp(1.35rem,3vw,2.125rem)/1.25 var(--mono);letter-spacing:-.03em;overflow-wrap:anywhere}
  .result-head p{margin:5px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.45;overflow-wrap:anywhere}
  .result-subject .eyebrow{margin:0 0 6px;letter-spacing:0;text-transform:none;font:600 var(--text-xs)/1.4 var(--font-sans);color:var(--interface-accent)}
  .result-trailing{display:grid;gap:8px;max-width:23rem}
  .result-context{display:flex;flex-wrap:wrap;align-items:baseline;margin-top:10px;gap:6px 14px;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .scope { display:grid; margin:10px 0 0; font-size:var(--text-xs); line-height:1.5; }
  .scope div { position:relative; padding:3px 0 3px 16px; overflow-wrap:anywhere }
  .scope div::before { content:''; position:absolute; left:0; top:.68em; width:6px; height:6px; border:1.5px solid var(--interface-accent); border-radius:50% }
  .scope div:not(:last-child)::after { content:''; position:absolute; left:3px; top:calc(.68em + 9px); bottom:calc(-.68em + 1px); border-left:1px solid var(--border-strong) }
  .scope dt,.scope dd { display:inline; margin:0 }
  .scope dt { color:var(--muted) }
  .scope code { font-weight:620 }
  .result-context .chip{display:inline;max-width:100%;white-space:normal;overflow-wrap:anywhere;text-transform:capitalize;font-size:var(--text-xs)}
  .registration-domain{text-transform:none;user-select:all}
  .result-time{overflow-wrap:anywhere}
  .result-time time{display:inline-block;max-width:100%;font-variant-numeric:tabular-nums}
  .result-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
  .export-menu{position:relative}
  .export-menu>summary{display:inline-flex;align-items:center;gap:8px;list-style:none;cursor:pointer}
  .export-menu>summary::-webkit-details-marker{display:none}
  .export-menu>summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .export-options{position:absolute;z-index:18;top:calc(100% + 6px);right:0;display:grid;width:min(19rem, 100vw - 3.75rem);max-height:65dvh;overflow:auto;padding:5px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);box-shadow:0 14px 34px rgb(var(--shadow-rgb) / .24)}
  .export-options button{width:100%;padding:9px 10px;border:0;border-radius:var(--radius-sm);background:transparent;color:var(--text);font:650 var(--text-sm) var(--font-heading);text-align:left;cursor:pointer}
  .export-options small { display:block; margin-top:4px; color:var(--muted); font:400 var(--text-xs)/1.45 var(--font-sans) }
  .export-options button:hover,.export-options button:focus-visible{background:rgb(var(--accent-rgb) / .09);color:var(--accent)}
  .export-choice{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-top:1px solid var(--border);color:var(--muted);font:var(--text-2xs) var(--mono);line-height:1.4;cursor:pointer}.export-choice input{flex:0 0 auto;margin-top:2px}
  @media(max-width:650px){
    .result-head{grid-template-columns:minmax(0,1fr);gap:5px;padding:7px 0}
    .result-subject{display:flex;flex-wrap:wrap;gap:3px 10px;align-items:center}
    .result-subject h2{font-size:1.21rem}
    .result-context{display:contents}
    .result-context .chip{order:1}
    .result-time{flex-basis:100%;order:2}
    .scope{order:3;flex-basis:100%;margin:0}
    .result-actions :is(.btn,summary.btn){min-height:40px;padding-block:5px}
    .result-trailing{max-width:none}
    .result-actions{justify-content:flex-start}
    .export-menu{margin-inline-start:auto}
    .export-options{right:0;max-width:calc(100vw - 40px)}
  }
</style>
