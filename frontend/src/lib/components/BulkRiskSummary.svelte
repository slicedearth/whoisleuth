<script lang="ts">
  import BulkRiskBreakdown from './BulkRiskBreakdown.svelte';
  import type { BulkRiskPresentation } from '#lib/analysis/bulk-route-model.ts';
  import StatusMark from './StatusMark.svelte';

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
</script>

<div class="bulk-risk" data-risk-state={risk.state} data-risk-band={risk.band}>
  {#snippet band()}
    <StatusMark name={risk.band === 'elevated' || risk.band === 'review' ? 'warning' : risk.band === 'inconclusive' ? 'unknown' : 'dot'} size={13} circled className="risk-symbol" />
    <strong>{risk.label}</strong>
  {/snippet}
  {#if panelId}
    <button class="risk-band risk-toggle utility-action" type="button" aria-expanded={open} aria-controls={open ? panelId : undefined}
      aria-label={`Risk factors for ${domain}: ${risk.label}`} onclick={() => onopenchange?.(!open)}>
      {@render band()}
    </button>
  {:else}
    <span class="risk-band">{@render band()}</span>
  {/if}
  <span class="sr-only">Risk triage. {risk.summary}</span>
  <small class={{ 'sr-only': sharedModel }}>{risk.state === 'comparable' ? `${risk.modelLabel} · comparable cohort` : 'Excluded from Risk comparison'}</small>
  {#if !panelId}
    <details class="risk-detail">
      <summary aria-label={`Risk factors for ${domain}`}>Risk factors</summary>
      <BulkRiskBreakdown {risk} {domain} />
    </details>
  {/if}
</div>

<style>
  .bulk-risk{display:grid;min-width:min(132px,100%);max-width:100%;gap:3px}
  .risk-band{display:inline-flex;width:max-content;max-width:100%;align-items:center;gap:5px;padding:3px 6px;border:1px solid var(--border-strong);border-radius:999px;color:var(--text);font:700 var(--text-2xs) var(--mono)}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}
  [data-risk-band='elevated'] .risk-band{border-color:var(--danger);color:var(--danger)}
  [data-risk-band='review'] .risk-band{border-color:var(--amber);color:var(--amber)}
  [data-risk-band='lower'] .risk-band{border-color:var(--muted);color:var(--text)}
  [data-risk-band='inconclusive'] .risk-band{border-style:dashed;color:var(--muted)}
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
    background:var(--panel);
    cursor:pointer;
    text-decoration:underline;
    text-underline-offset:.18em;
    text-decoration-color:var(--muted);
  }
  .risk-toggle:hover,.risk-toggle[aria-expanded='true'] { background:var(--control-hover);text-decoration-color:currentColor; }
  .risk-toggle:focus-visible,.risk-detail>summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  @container bulk-list (width < 56rem) {
    .bulk-risk{min-width:0;max-width:none}
    .risk-toggle{min-height:40px}
  }
</style>
