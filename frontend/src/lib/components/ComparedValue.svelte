<script lang="ts">
  import { differenceRuns } from '#lib/analysis/difference-runs.ts';
  let { value, other, comparable }: {
    value: string;
    other: string | null;
    comparable: boolean;
  } = $props();
  const runs = $derived(comparable && other !== null ? differenceRuns(value, other) : null);
</script>

{#if runs}{#each runs as part}{#if part.changed}<mark class="value-change">{part.text}</mark>{:else}{part.text}{/if}{/each}{:else}{value}{/if}
