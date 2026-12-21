<script lang="ts">
  import type { PublicGuideGoal } from '#lib/public-guide.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import InvestigationSketch from './InvestigationSketch.svelte';

  let {
    goals,
    linkSteps = false,
    ariaLabel = 'WHOISleuth investigation paths',
  }: {
    goals: readonly PublicGuideGoal[];
    linkSteps?: boolean;
    ariaLabel?: string;
  } = $props();
</script>

{#snippet instructions(goal: PublicGuideGoal)}
  <p>{goal.summary}</p>
  <p class="requirements"><strong>What you need:</strong> {goal.requirements}</p>
  <ol aria-label={`${goal.title} steps`}>
    {#each goal.steps as step, index}
      <li><span class="ordinal" aria-hidden="true">{index+1}</span>
        {#if linkSteps}
          <a href={step.href}>{step.label}</a>
        {:else}
          <span>{step.label}</span>
        {/if}
      </li>
    {/each}
  </ol>
  <div class="path-actions">
    {#if !linkSteps}
      <a href={`/resources#${goal.id}`} aria-label={`Read the guide: ${goal.title}`}>Read the guide <IntelligenceIcon name="arrow-right" size={16} /></a>
    {/if}
    <a href={goal.example.href}>{goal.example.label} <IntelligenceIcon name="arrow-right" size={16} /></a>
  </div>
{/snippet}

<div class="goal-paths" class:guide={linkSteps} role="region" aria-label={ariaLabel}>
  {#each goals as goal (goal.id)}
    <article aria-labelledby={`goal-${goal.id}-title`}>
      {#if linkSteps}
        <details id={goal.id}>
          <summary><h3 id={`goal-${goal.id}-title`}><InvestigationSketch scene={goal.scene} />{goal.title}</h3></summary>
          <div class="instructions">{@render instructions(goal)}</div>
        </details>
      {:else}
        <h3 id={`goal-${goal.id}-title`}>{goal.title}<InvestigationSketch scene={goal.scene} /></h3>
        {@render instructions(goal)}
      {/if}
    </article>
  {/each}
</div>

<style>
  .goal-paths{
    display:grid;
    grid-template-columns:repeat(2,minmax(0,1fr));
    gap:10px;
  }
  article{
    display:flex;
    min-width:0;
    flex-direction:column;
    padding:22px;
    border:1px solid var(--border);
    border-radius:var(--radius-lg);
    background:rgb(var(--panel-rgb) / .72);
  }
  :global(:root[data-effects='minimal']) .goal-paths:not(.guide) article{background:var(--panel)}
  h3{margin:0;font:700 clamp(1.05rem,2vw,1.28rem) var(--font-heading);letter-spacing:-.025em}
  .goal-paths:not(.guide) h3{display:flex;align-items:center;justify-content:space-between;gap:14px;overflow-wrap:anywhere}
  .goal-paths:not(.guide) h3 :global(svg){flex:none;width:clamp(4rem,7vw,6rem)}
  p{margin:9px 0 0;color:var(--muted);font-size:var(--text-sm);line-height:1.6}
  .requirements strong{color:var(--text);font-weight:650}
  ol{display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;margin:22px 0 0;padding:0;list-style:none}
  li{display:flex;align-items:center;gap:7px;color:var(--text);font:600 var(--text-xs) var(--font-sans)}
  .ordinal{display:grid;place-items:center;flex:none;width:1.4rem;aspect-ratio:1;border:1px solid var(--border-strong);border-radius:50%;font:650 var(--text-2xs)/1 var(--font-sans);color:var(--muted);font-variant-numeric:tabular-nums}
  li a{display:inline-flex;align-items:center;min-height:32px;padding:4px 2px;color:var(--accent);text-decoration:underline;text-underline-offset:.18em}
  a{scroll-margin-block:12px}
  li a:hover,li a:focus-visible{color:var(--text);text-decoration-thickness:2px}
  .path-actions{display:flex;flex-wrap:wrap;gap:0 20px;margin-top:auto;padding-top:16px}
  .path-actions a{display:inline-flex;min-height:44px;align-items:center;gap:6px;color:var(--accent);font:650 var(--text-sm) var(--font-sans);overflow-wrap:anywhere}
  .path-actions a:hover,.path-actions a:focus-visible{color:var(--text)}
  .guide{align-items:start}
  .guide article{padding:0;background:var(--panel);border-radius:var(--radius-md)}
  .guide article:has(summary:is(:hover,:focus-visible)){border-color:var(--interface-accent)}
  summary{padding:14px 16px;border-radius:var(--radius-md);scroll-margin-block:var(--reference-anchor-offset,24px) 12px}
  summary:is(:hover,:focus-visible){background:var(--selection-surface)}
  .guide h3{display:inline-flex;align-items:center;vertical-align:middle;gap:14px;width:calc(100% - 2em);font:650 1rem/1.35 var(--font-sans);letter-spacing:normal;overflow-wrap:anywhere}
  .guide h3 :global(svg){flex:none;width:4.75rem}
  .instructions{margin:0 18px;padding-block:4px 10px;border-top:1px solid var(--border)}
  .guide li,.guide p{font-size:.9375rem}
  .guide ol{display:grid;gap:0;margin-top:12px}
  .guide li a{min-height:40px}
  .guide .path-actions{padding-top:6px}
  @media(max-width:760px){.guide{grid-template-columns:1fr}}
  @media(max-width:680px){
    .goal-paths{grid-template-columns:1fr}
    summary{padding:12px}
    .guide h3{gap:10px}
    .guide h3 :global(svg){width:3.75rem}
    .instructions{margin-inline:12px}
  }
  @media print{.guide{grid-template-columns:1fr}.guide article{break-inside:avoid}}
</style>
