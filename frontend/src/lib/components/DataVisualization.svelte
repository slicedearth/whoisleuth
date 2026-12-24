<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    id,
    eyebrow,
    title,
    description,
    metric,
    metricLabel,
    compact = false,
    headingLevel = 4,
    children,
  }: {
    id: string;
    eyebrow: string;
    title: string;
    description: string;
    metric?: string | number | undefined;
    metricLabel?: string | undefined;
    compact?: boolean;
    headingLevel?: 3 | 4;
    children: Snippet;
  } = $props();
</script>

<section {id} class={['data-visualization card', { compact }]} aria-labelledby={`${id}-title`}>
  <header>
    <div>
      <p class="eyebrow">{eyebrow}</p>
      {#if headingLevel === 3}
        <h3 id={`${id}-title`}>{title}</h3>
      {:else}
        <h4 id={`${id}-title`}>{title}</h4>
      {/if}
      <p>{description}</p>
    </div>
    {#if metric !== undefined}
      <div class="visual-metric">
        <strong>{metric}</strong>
        {#if metricLabel}<span>{metricLabel}</span>{/if}
      </div>
    {/if}
  </header>
  <div class="visual-content">{@render children()}</div>
</section>

<style>
  .data-visualization{min-width:0;padding:var(--card-pad);overflow:hidden;background:linear-gradient(145deg,var(--panel),color-mix(in srgb,var(--panel-raised) 86%,var(--accent) 2%))}
  header{display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
  header > div{min-width:0;overflow-wrap:anywhere}
  header h3,header h4{margin:0;font:700 var(--type-card-size)/1.3 var(--font-heading);letter-spacing:var(--title-tracking)}
  header p:not(.eyebrow){max-width:70ch;margin:5px 0 0;color:var(--muted);font-size:var(--type-caption-size);line-height:1.55}
  .visual-metric{display:grid;flex:0 0 auto;max-width:38%;gap:3px;padding:10px 12px;border-radius:var(--radius-md);background:var(--panel-raised);text-align:right}
  .visual-metric strong{color:var(--text);font:730 var(--text-xl)/1.15 var(--mono);font-variant-numeric:tabular-nums}
  .visual-metric span{color:var(--muted);font:650 var(--type-label-size)/1.35 var(--font-heading);letter-spacing:.04em;text-transform:uppercase}
  .visual-content{min-width:0;margin-top:14px}
  .compact{padding:16px}
  .compact header p:not(.eyebrow){max-width:56ch}
  @media(max-width:700px){
    header{align-items:stretch;flex-direction:column}
    .visual-metric{display:flex;max-width:100%;align-items:baseline;flex-wrap:wrap;gap:4px 10px;text-align:left}
  }
</style>
