<script lang="ts">
  import { displayKeyFact } from '#lib/analysis/display-key-fact.ts';
  import { lookupKeyFactProvenance, type LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';
  let { item }: { item: LookupKeyFact } = $props();
  const fact = $derived(displayKeyFact(item));
</script>

<bdi class={['value', { missing: item.value === null }]}>
  {#if fact.datetime}<time datetime={fact.datetime}>{fact.value}</time>{:else}{fact.value}{/if}
</bdi>
<small>{lookupKeyFactProvenance(item)} · {#if fact.checked}Checked <time datetime={fact.checked.datetime}>{fact.checked.readable}</time>{:else}Check time not recorded{/if}</small>

<style>
  .value,small{display:block;min-width:0;overflow-wrap:anywhere;font-family:var(--font-sans);line-height:1.45}
  .value{color:var(--text);font-size:var(--fact-size,var(--text-sm));font-weight:620}
  .missing{color:var(--muted);font-weight:500}
  small{margin-top:3px;color:var(--muted);font-size:var(--fact-meta-size,var(--text-xs))}
  time{font:inherit;font-variant-numeric:tabular-nums}
</style>
