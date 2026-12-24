<script lang="ts">
  import { getContext, type Snippet } from 'svelte';
  import { CONSOLE_PRESENTATION_CONTEXT, type ConsolePresentationContext } from '../appearance.ts';
  const display = getContext<ConsolePresentationContext | undefined>(CONSOLE_PRESENTATION_CONTEXT);
  let {
    id,
    title,
    family,
    children,
  }: {
    id: string;
    title: string;
    family: 'overview' | 'registry' | 'web' | 'relationships' | 'quality' | 'analyst' | 'raw';
    children: Snippet;
  } = $props();
</script>

<section class={`result-section family-${family}`} {id} aria-labelledby={`${id}-title`}>
  <div class={['section-heading', { 'sr-only': family === 'overview' }]}>
    <h3 id={`${id}-title`}>{title}</h3>
    {#if display && family !== 'overview'}
      <button type="button" class="text-link" aria-label={`${display.reading ? 'Restore layout' : 'Read wide'}: ${title}`}
        onclick={event => display.toggleReading(event.currentTarget)}>{display.reading ? 'Restore layout' : 'Read wide'}</button>
    {/if}
  </div>
  {@render children()}
</section>

<style>
  .result-section {
    --section-accent: var(--text);
    margin-top: 26px;
  }
  .family-overview {
    margin-top: 16px;
  }
  /* The topology key and these headings identify the same evidence families. */
  .family-registry {
    --section-accent: var(--evidence-registry);
  }
  .family-web {
    --section-accent: var(--evidence-web);
  }
  .family-relationships {
    --section-accent: var(--evidence-network);
  }
  .family-quality {
    --section-accent: var(--evidence-derived);
  }
  .family-analyst {
    --section-accent: var(--evidence-analyst);
  }
  .family-raw {
    --section-accent: var(--muted);
  }
  .section-heading:not(.sr-only) { display:flex; align-items:center; gap:12px; margin-bottom:8px }
  .section-heading button { min-height:40px; font-size:var(--text-xs); flex:none }
  @media print { .section-heading button { display:none } }
  h3 {
    flex:1;
    min-width:0;
    display: flex;
    align-items: center;
    gap: 10px;
    margin:0;
    color: var(--section-accent);
    font: 690 var(--type-card-size)/1.35 var(--font-heading);
  }
  h3::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--border);
  }
  .result-section > :global(.card),
  .result-section > :global(.evidence-component) {
    margin-top: 12px;
  }
  .result-section > :global(:nth-child(2)) {
    margin-top: 0;
  }
  .result-section :global(details.card:not(details details) > summary) {
    font-size: var(--text-md);
  }
  .result-section :global(summary) {
    user-select: none;
  }
</style>
