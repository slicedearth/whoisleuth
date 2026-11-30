<script lang="ts">
  import { INDICATOR_DEADLINE_WINDOWS, reviewManagedIndicatorDeadlines, type IndicatorDeadlineWindow, type ManagedIndicatorSet } from '../../../../packages/interchange/managed-indicator-set.mts';
  import Pagination from './Pagination.svelte';

  let { manifest }: { manifest: ManagedIndicatorSet } = $props();
  let asOf = $state<string | null>(null);
  let days = $state<IndicatorDeadlineWindow>(30), page = $state(1);
  const deadline = $derived(asOf ? reviewManagedIndicatorDeadlines(manifest, asOf, days) : null);
  const PAGE_SIZE = 12;
</script>

<details ontoggle={event => { asOf = event.currentTarget.open ? new Date().toISOString() : null; page = 1; }}>
  <summary>Review deadlines</summary>
  {#if asOf}<section aria-label="Managed indicator deadlines">
    {#if deadline}
      <label>Upcoming window <select bind:value={days} onchange={() => page = 1}>
        {#each INDICATOR_DEADLINE_WINDOWS as windowDays}<option value={windowDays}>{windowDays} days</option>{/each}
      </select></label>
      <p role="status">{deadline.upcoming.length} upcoming · {deadline.expired} expired · {deadline.withdrawn} withdrawn.</p>
      <p>As of {asOf}; upcoming through {deadline.through}, inclusive. Withdrawn entries are not due for renewal.</p>
      {#if deadline.upcoming.length}<ol start={(page - 1) * PAGE_SIZE + 1}>
        {#each deadline.upcoming.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) as entry (entry.id)}
          <li><strong>{entry.domain}</strong> · <time datetime={entry.expiresAt}>{entry.expiresAt}</time></li>
        {/each}
      </ol>{/if}
      {#if deadline.upcoming.length > PAGE_SIZE}<Pagination currentPage={page} pageCount={Math.ceil(deadline.upcoming.length / PAGE_SIZE)} setPage={next => page = next} ariaLabel="Deadline pages" />{/if}
    {:else}<p role="status">Deadline review unavailable: the review time precedes this revision.</p>{/if}
    <p>This selected revision is not changed. Expiry is a review deadline, not proof of deletion or a change in an external system.</p>
  </section>{/if}
</details>

<style>
  summary { cursor: pointer; }
  section { display: grid; gap: .5rem; min-width: 0; padding-block: .5rem; }
  p, ol { margin: 0; font-size: var(--text-xs); overflow-wrap: anywhere; }
  p { color: var(--muted); }
  label { display: grid; gap: .35rem; max-width: 14rem; }
</style>
