<script lang="ts">
  import type { PublicGuideGoal } from '#lib/public-guide.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import InvestigationSketch from './InvestigationSketch.svelte';
  import DomainReading from './DomainReading.svelte';
  import { SYNTHETIC_BRAND as brand } from '#lib/synthetic-brand.ts';

  const exercises = {
    search: { step: 'review-sources', title: 'Registration check', question: 'Which source supports registration if the website check is limited?' },
    message: { step: 'review', title: 'Message extract', question: 'Does the link point to the domain shown in the message?' },
    compare: { step: 'discover', title: 'Character comparison', question: 'Which character differs? Is that enough to identify the operator?' },
    timeline: { step: 'review-changes', title: 'Case history', question: 'Which check first shows a difference from the baseline?' },
  } as const;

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

{#snippet sample(scene: PublicGuideGoal['scene'])}
  <figure class={scene}>
    <figcaption>
      {#if !linkSteps}<InvestigationSketch {scene} />{/if}
      <span><small>Fictional example</small>{exercises[scene].title}</span>
    </figcaption>
    <dl>
      {#if scene === 'search'}
        <div><dt>Domain</dt><dd>{brand.loginDomain}</dd></div>
        <div><dt>Registry</dt><dd>Registered</dd></div>
        <div><dt>Website</dt><dd>Limited</dd></div>
      {:else if scene === 'message'}
        <div><dt>Shown</dt><dd>{brand.officialDomain}</dd></div>
        <div><dt>Destination</dt><dd><DomainReading name={brand.loginDomain} compare={brand.officialDomain} /></dd></div>
      {:else if scene === 'compare'}
        <div><dt>Official</dt><dd>{brand.officialDomain}</dd></div>
        <div><dt>Candidate</dt><dd><DomainReading name={brand.lookalikeDomain} compare={brand.officialDomain} /></dd></div>
      {:else}
        <div><dt>26 June</dt><dd>Parked page pattern</dd></div>
        <div><dt>27 June</dt><dd>Same pattern</dd></div>
        <div><dt>1 July</dt><dd>Page title changed</dd></div>
      {/if}
    </dl>
    <p>{exercises[scene].question}</p>
  </figure>
{/snippet}

{#snippet instructions(goal: PublicGuideGoal)}
  <p>{goal.summary}</p>
  <p class="requirements"><strong>What you need:</strong> {goal.requirements}</p>
  <ol aria-label={`${goal.title} steps`}>
    {#each goal.steps as step, index}
      <li><span class="ordinal" aria-hidden="true">{index+1}</span>
        {#if linkSteps}
          <a href={step.href}>{step.label}</a>
          {#if step.id === exercises[goal.scene].step}{@render sample(goal.scene)}{/if}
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

<div class={['goal-paths', { guide: linkSteps }]} role="region" aria-label={ariaLabel}>
  {#each goals as goal (goal.id)}
    <article aria-labelledby={`goal-${goal.id}-title`}>
      {#if linkSteps}
        <details id={goal.id}>
          <summary><h3 id={`goal-${goal.id}-title`}><InvestigationSketch scene={goal.scene} />{goal.title}</h3></summary>
          <div class="instructions">{@render instructions(goal)}</div>
        </details>
      {:else}
        <div class="path-copy">
          <h3 id={`goal-${goal.id}-title`}>{goal.title}</h3>
          {@render instructions(goal)}
        </div>
        {@render sample(goal.scene)}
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
  .goal-paths:not(.guide){grid-template-columns:minmax(0,1fr);gap:0;container:paths / inline-size}
  .goal-paths:not(.guide) article{display:grid;grid-template-columns:minmax(0,1fr);align-items:center;gap:20px;padding:30px 0;border:0;border-top:1px solid var(--border);border-radius:0;background:none}
  h3{margin:0;font:700 clamp(1.05rem,2vw,1.28rem) var(--font-heading);letter-spacing:-.025em}
  .path-copy{min-width:0;max-width:62ch}
  .path-copy h3{font-size:clamp(1.3rem,2.75cqi,1.85rem);overflow-wrap:anywhere}
  figure{margin:0;min-width:0;background:var(--panel);padding:clamp(14px,2vw,28px);border-radius:var(--radius-lg)}
  figcaption{display:flex;gap:18px;align-items:center;font:650 var(--text-md)/1.35 var(--font-sans);overflow-wrap:anywhere}
  figcaption :global(svg){width:min(34%,9rem);flex:none}
  figcaption small{display:block;margin-bottom:.25rem;color:var(--muted);font:500 var(--text-xs)/1.4 var(--font-sans)}
  dl{margin:16px 0 0}
  dl div{display:flex;gap:5px 16px;flex-wrap:wrap;align-items:baseline;padding:9px 0;border-top:1px solid var(--border)}
  dt{min-width:6rem;color:var(--muted);font:550 var(--text-xs)/1.4 var(--font-sans)}
  dd{min-width:0;margin:0;overflow-wrap:anywhere;font:600 var(--text-sm)/1.5 var(--mono)}
  .timeline dt{font-variant-numeric:tabular-nums}
  .timeline dt::before{content:'';display:inline-block;vertical-align:baseline;margin-inline-end:8px;width:.55em;height:.55em;border:1px solid var(--accent);border-radius:50%}
  .timeline dl div:last-child dt::before{background:var(--accent)}
  figure p{font-weight:450}
  @container paths (min-width:51rem){
    .goal-paths:not(.guide) article{grid-template-columns:repeat(2,minmax(0,1fr));gap:7cqi;padding-block:44px}
    article:nth-child(even) figure{grid-area:1/1}
  }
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
  .guide li{flex-wrap:wrap;row-gap:0}
  .guide figure{flex:1 0 100%;margin-bottom:8px;background:var(--bg);padding:14px;border-radius:var(--radius-sm)}
  .guide :is(dd,figure p){font-size:var(--text-xs)}
  .guide figcaption{font-size:var(--text-sm)}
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
