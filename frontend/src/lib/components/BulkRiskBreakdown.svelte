<script lang="ts">
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import type { BulkRiskPresentation } from '#lib/analysis/bulk-route-model.ts';

  let { risk, domain }: { risk: BulkRiskPresentation; domain: string } = $props();

  const neutralNote = '; neutral without independent suspicious context';
  const factors = $derived(risk.factors.map(({ label, points }) => {
    const neutral = points === 0 && label.length > neutralNote.length && label.endsWith(neutralNote);
    return { label: neutral ? label.slice(0, -neutralNote.length) : label, points, neutral };
  }));
</script>

<div class="risk-detail-body">
  <div class="explanation">
    <div class="score">
      <span>Retained score</span>
      <strong>{#if risk.exactScore === null}Unavailable{:else}{risk.exactScore}<span>/100</span>{/if}</strong>
      <p>{risk.summary}</p>
    </div>
    {#if risk.factors.length}
      <section aria-label={`Complete retained Risk factors for ${domain}`}>
        <strong>All retained factors</strong>
        <ul>
          {#each factors as factor}
            <li><span>{factor.label}</span><strong class={{ neutral: factor.neutral }}>{factor.points > 0 ? '+' : ''}{factor.points}</strong></li>
          {/each}
        </ul>
        {#if factors.some(factor => factor.neutral)}
          <p>Routine activity such as hosting a website or accepting mail adds no points on its own.</p>
        {/if}
      </section>
    {:else}
      <p>No retained Risk factor explanation is available.</p>
    {/if}
  </div>
  <dl>
    <div><dt>Model</dt><dd>{risk.modelLabel}</dd></div>
    <div><dt>Scan depth</dt><dd>{tokenLabel(risk.scanDepth)}</dd></div>
    <div><dt>Brand profile</dt><dd>{risk.provenanceLabel}</dd></div>
    <div><dt>Source states</dt><dd>{risk.coverageLabel}</dd></div>
  </dl>
  {#if risk.limitations.length}
    <ul class="limitations">{#each risk.limitations as limitation}<li>{limitation}</li>{/each}</ul>
  {/if}
</div>

<style>
  .risk-detail-body {
    container:risk-card / inline-size;
    min-width:0;
    padding:var(--review-row-padding);
    border:1px solid var(--border);
    border-radius:var(--radius-md);
    background:var(--panel-raised);
    color:var(--text);
    font:var(--text-xs)/1.45 var(--font-sans);
    overflow-wrap:anywhere;
  }
  .explanation { display:grid; gap:var(--space-4); }
  .score>strong { display:block; font:700 var(--text-xl)/1.2 var(--font-heading); font-variant-numeric:tabular-nums; }
  .score>strong span { font-size:var(--text-sm); color:var(--muted); }
  p { margin:6px 0 0; color:var(--muted); }
  .score>span,dt { color:var(--muted); font:600 var(--text-2xs)/1.4 var(--mono); }
  ul { margin:0; padding:0; list-style:none; }
  section>strong { font-size:var(--text-sm); }
  section li { display:flex; align-items:baseline; justify-content:space-between; gap:var(--space-2); padding-block:6px; }
  section li+li { border-top:1px solid var(--border); }
  section li strong { flex:none; font:700 var(--text-sm) var(--mono); }
  section li strong.neutral { color:var(--muted); }
  dl {
    display:grid;
    grid-template-columns:repeat(2,minmax(0,1fr));
    gap:var(--space-3);
    margin:var(--space-3) 0 0;
    padding-top:var(--space-3);
    border-top:1px solid var(--border);
  }
  dl div:nth-child(n+3) { grid-column:1/-1; }
  dd { margin:3px 0 0; }
  .limitations { margin-top:var(--space-3); color:var(--muted); font-size:var(--text-2xs); }
  .limitations li+li { margin-top:var(--space-1); }
  @container risk-card (width >= 34rem) {
    .explanation { grid-template-columns:minmax(0,2fr) minmax(0,3fr); }
    .score { padding-right:var(--space-4); border-right:1px solid var(--border); }
    dl { grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.5fr) minmax(0,2fr); }
    dl div:nth-child(n+3) { grid-column:auto; }
  }
</style>
