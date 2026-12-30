<script lang="ts">
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import type { WatchlistEntry } from '#lib/watchlists.ts';
  import { previewWatchConditions, type WatchConditionPlan } from '../../../../packages/workspace/watch-condition-review.mts';
  import { watchConditionDefinition } from '../../../../packages/workspace/watch-conditions.mts';

  let { entry, domain, plan, expanded = false }: { entry: WatchlistEntry; domain: string; plan: WatchConditionPlan; expanded?: boolean } = $props();
  // The history is read only for a domain that is open, because a selection can hold every domain of the list.
  let toggled = $state<boolean | null>(null);
  const open = $derived(toggled ?? expanded);
  const past = $derived(open ? previewWatchConditions(entry, domain, plan.conditions.map(item => item.id)) : null);
</script>

{#if plan.conditions.length}
  <ul>
    {#each plan.conditions as item (item.id)}
      {const kept = $derived(plan.kept.find(value => value.label === watchConditionDefinition(item.id).label))}
      <li>{watchConditionDefinition(item.id).label}: {kept ? 'keeps its confirmation from' : 'confirmed by the check at'} <EvidenceTimestamp value={item.confirmedAt} copyable={false} />{kept ? '. The latest check does not confirm it.' : '.'}</li>
    {/each}
  </ul>
{:else}
  <p>No condition will be saved for this domain.</p>
{/if}
{#each plan.unavailable as item (item.label)}<p class="unavailable">Not saved: {item.label}. {item.reason}</p>{/each}
{#if plan.removed.length}<p>Removed: {plan.removed.join(', ')}.</p>{/if}
{#if plan.conditions.length}
  <details bind:open={() => open, value => { toggled = value; }}>
    <summary>What would this have brought back?</summary>
    {#if past}
      {#if past.prompts.length}
        <ol>
          {#each past.prompts as item, index (index)}
            <li><strong>{item.label}</strong>: {item.before} → {item.value}, {#if item.at}<EvidenceTimestamp value={item.at} copyable={false} />{:else}time unknown{/if} ({item.publisher ? `${item.publisher}, ` : ''}{item.mode} check).{#if item.returned}{' '}It returned to the earlier value{#if item.returnedAt}{' '}at <EvidenceTimestamp value={item.returnedAt} copyable={false} />{/if}, and would still have asked for a review.{/if}</li>
          {/each}
        </ol>
      {:else}<p>No saved change would have broken these conditions.</p>{/if}
      {#if past.others.length}<p>Saved changes these conditions do not cover: {past.others.map(item => item.count > 1 ? `${item.label} (${item.count})` : item.label).join(', ')}. They are listed for review with or without conditions.</p>{/if}
      <ul class="limits">{#each past.limits as limit}<li>{limit}</li>{/each}</ul>
    {/if}
  </details>
{/if}

<style>
  p{margin:4px 0;overflow-wrap:anywhere}
  ul,ol{display:grid;gap:4px;margin:4px 0;padding-left:18px;overflow-wrap:anywhere}
  .unavailable{color:var(--amber)}
  .limits{color:var(--muted);font-size:var(--text-2xs)}
  summary{cursor:pointer}
</style>
