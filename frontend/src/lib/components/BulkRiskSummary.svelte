<script lang="ts">
  import BulkRiskBreakdown from './BulkRiskBreakdown.svelte';
  import type { BulkRiskPresentation } from '#lib/analysis/bulk-route-model.ts';

  let {
    risk,
    domain,
    sharedModel = false,
    open = false,
    onopenchange,
    panelId,
  }: {
    risk: BulkRiskPresentation;
    domain: string;
    sharedModel?: boolean;
    open?: boolean;
    panelId?: string;
    onopenchange?: (open: boolean) => void;
  } = $props();

  const label = $derived(risk.band === 'lower' || risk.band === 'elevated' ? `${risk.label} priority` : risk.band === 'review' ? 'Review risk' : risk.label);
</script>

<div class="bulk-risk" data-risk-state={risk.state} data-risk-band={risk.band}>
  {#if panelId}
    <button class="risk-band risk-toggle" type="button" aria-expanded={open} aria-controls={open ? panelId : undefined}
      aria-label={`Risk factors for ${domain}: ${label}`} onclick={() => onopenchange?.(!open)}>
      {label}
    </button>
  {:else}
    <span class="risk-band">{label}</span>
  {/if}
  <span class="sr-only">Risk triage. {risk.summary}</span>
  <small class={{ 'sr-only': sharedModel || risk.band==='inconclusive' }}>{risk.state === 'comparable' ? `${risk.modelLabel} · comparable cohort` : 'Excluded from Risk comparison'}</small>
  {#if !panelId}
    <details class="risk-detail">
      <summary aria-label={`Risk factors for ${domain}`}>Risk factors</summary>
      <BulkRiskBreakdown {risk} {domain} />
    </details>
  {/if}
</div>

<style>
  .bulk-risk{display:grid;min-width:min(132px,100%);max-width:100%;gap:3px}
  .risk-band{display:inline-flex;width:fit-content;max-width:100%;align-items:center;padding:0;border:none;color:var(--text);font:650 var(--text-xs)/1.35 var(--font-heading);overflow-wrap:anywhere;text-align:inherit}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}
  [data-risk-band='elevated'] .risk-band{color:var(--danger)}
  [data-risk-band='review'] .risk-band{color:var(--amber)}
  [data-risk-band='inconclusive'] .risk-band{color:var(--muted)}
  .bulk-risk>small{color:var(--muted);font-size:var(--text-2xs);line-height:1.35;overflow-wrap:anywhere}
  .risk-detail{min-width:0}
  .risk-detail>summary {
    min-height:32px;
    width:fit-content;
    max-width:100%;
    align-content:center;
    color:var(--accent);
    font:650 var(--text-2xs) var(--font-heading);
    cursor:pointer;
  }
  .risk-toggle {
    min-height:32px;
    background:transparent;
    cursor:pointer;
    text-decoration:underline;
    text-underline-offset:.18em;
    text-decoration-color:var(--border-strong);
  }
  .risk-toggle:hover,.risk-toggle[aria-expanded=true]{text-decoration-color:currentColor;text-decoration-thickness:2px}
  .risk-toggle:focus-visible,.risk-detail>summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  @container bulk-list (width < 56rem) {
    .bulk-risk{min-width:0;max-width:none}
    .risk-toggle{min-height:44px}
  }
</style>
