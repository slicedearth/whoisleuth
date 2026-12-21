<script lang="ts">
  import type { PublicGuideGoal } from '#lib/public-guide.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';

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

<div class="goal-paths" class:guide={linkSteps} role="region" aria-label={ariaLabel}>
  {#each goals as goal}
    <article id={linkSteps ? goal.id : undefined} aria-labelledby={`goal-${goal.id}-title`}>
      <h3 id={`goal-${goal.id}-title`}>{goal.title}</h3>
      <p>{goal.summary}</p>
      <p class="requirements"><strong>What you need</strong> {goal.requirements}</p>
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
  .guide{grid-template-columns:1fr;gap:0}
  .guide article{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px 28px;padding:22px 0;border:0;border-top:1px solid var(--border);border-radius:0;background:transparent}
  .guide h3{font-family:var(--font-sans)}
  .guide li{font-family:var(--font-sans);font-size:.9375rem}
  .guide p{font-size:.9375rem}
  .guide p{grid-column:1;margin:0}
  .guide ol{grid-column:2;grid-row:1/3;align-self:start;margin:0}
  .guide .path-actions{grid-column:2;grid-row:3;align-self:start;padding-top:0}
  @media(max-width:680px){
    .goal-paths{grid-template-columns:1fr}
    .guide article{grid-template-columns:1fr}
    .guide ol{grid-column:1;grid-row:auto;margin-top:6px}
    .guide .path-actions{grid-column:1;grid-row:auto}
  }
</style>
