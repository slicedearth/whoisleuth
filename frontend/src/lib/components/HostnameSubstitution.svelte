<script lang="ts">
  import { hostnameSubstitution } from '#lib/analysis/difference-runs.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';

  let { before, after, identifyReference = false }: { before: string; after: string; identifyReference?: boolean } = $props();
  const change = $derived(hostnameSubstitution(before, after));

  function kind(value: string) {
    return value === '-' ? 'hyphen' : /[0-9]/u.test(value) ? 'digit' : 'letter';
  }
</script>

{#if change}
  <span class="substitution">
    {#if identifyReference}<span class="reference">Compared with <bdi dir="ltr">{before}</bdi></span>{/if}
    <span>Character {change.position}</span>
    <span class="pair" dir="ltr">
      <span>{kind(change.from)} <b>{change.from}</b></span>
      <IntelligenceIcon name="arrow-right" size={16} /><span class="sr-only">to</span>
      <span>{kind(change.to)} <b>{change.to}</b></span>
    </span>
  </span>
{/if}

<style>
  .substitution,.pair,.pair>span:not(.sr-only){display:inline-flex;align-items:center;gap:6px}
  .substitution{max-width:100%;gap:4px 12px;flex-wrap:wrap;color:var(--muted);font:550 var(--text-xs)/1.4 var(--font-sans)}
  .reference{flex-basis:100%;overflow-wrap:anywhere;line-height:1.5}
  .reference bdi{font-family:var(--mono);color:var(--text)}
  .pair{gap:10px}
  b{display:grid;place-items:center;color:var(--text);background:var(--panel-raised);border:1px solid var(--border);border-radius:var(--radius-sm);width:1.55em;height:1.65em;font:650 1.45rem/1 var(--mono);font-variant-numeric:slashed-zero}
  .pair>span:last-child b{background:var(--selection-surface);color:var(--interface-accent)}
</style>
