<script lang="ts">
  import { commandTokens } from '../command-tokens.ts';
  let { value }: { value: string } = $props();
  const segments = $derived(commandTokens(value));
</script>

{#each segments as segment}{#if segment.kind === 'space'}{segment.text}{:else}<span data-token={segment.kind}>{segment.text}</span>{/if}{/each}

<style>
  span { display:inline-block; max-width:100%; vertical-align:top; white-space:pre-wrap; overflow-wrap:anywhere; }
  :global(.reference-document) [data-token='command'] { color:var(--accent); font-weight:650 }
  :global(.reference-document) [data-token='flag'] { color:var(--violet) }
  :global(.reference-document) [data-token='file'] { color:var(--amber) }
  :global(.reference-document) [data-token='value'] { color:var(--text) }
  @media print { :global(.reference-document) [data-token] { color:inherit } }
</style>
