<script lang="ts">
  import { tick } from 'svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';

  let { filters, clear, label, returnTo }: {
    filters: { key: string; label: string; remove: () => void }[];
    clear: () => void;
    label: string;
    returnTo: string;
  } = $props();
  let group = $state<HTMLDivElement>();

  async function remove(index: number, action: () => void) {
    action();
    await tick();
    const next = group?.querySelectorAll('button');
    (next?.[Math.min(index, filters.length - 1)] ?? document.getElementById(returnTo))?.focus({preventScroll:true});
  }
</script>

{#if filters.length}
  <div class="active" bind:this={group} role="group" aria-label={label}>
    <strong>{label}</strong>
    {#each filters as filter, i (filter.key)}
      <button type="button" aria-label={`Remove filter: ${filter.label}`} onclick={() => void remove(i, filter.remove)}>
        <span>{filter.label}</span><IntelligenceIcon name="close" size={14} />
      </button>
    {/each}
    {#if filters.length > 1}
      <button class="reset" type="button" onclick={() => void remove(0, clear)}>Reset all filters</button>
    {/if}
  </div>
{/if}

<style>
  .active { display:flex;align-items:center;min-width:0;flex-wrap:wrap;gap:6px;padding-block:8px;font-size:var(--text-xs) }
  strong { margin-right:6px }
  button { display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:36px;max-width:100%;padding:5px 10px;border-radius:var(--radius-sm);color:var(--text);background:var(--panel-raised);border:1px solid var(--border-strong);font:inherit;text-align:left }
  span { min-width:0;overflow-wrap:anywhere }
  button:hover { background:var(--control-hover) }
  .reset { background:none;border-color:transparent;text-decoration:underline;text-underline-offset:.2em;color:var(--interface-accent) }
  @media (pointer:coarse) { button { min-height:44px } }
</style>
