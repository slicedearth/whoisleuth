<script lang="ts">
  import ObservationMenu from './ObservationMenu.svelte';
  import { tick } from 'svelte';
  import Pagination from '#lib/components/Pagination.svelte';
  import type { WatchlistEvent } from '#lib/watchlists.ts';
  import { formatWatchlistValue, watchlistFieldLabel } from '../../../../packages/workspace/watchlist-history.mts';

  let { changes, check, page = $bindable(1) }: {
    changes: WatchlistEvent['changes'];
    /** Names the check for the page controls. */
    check: string;
    page?: number;
  } = $props();

  // One check can keep 500 changes. A longer list is drawn a page at a time, and every change stays within reach.
  const PAGE_SIZE = 25;
  let position = $state<HTMLElement>();
  const pageCount = $derived(Math.max(1, Math.ceil(changes.length / PAGE_SIZE)));
  const currentPage = $derived(Math.min(page, pageCount));
  const first = $derived((currentPage - 1) * PAGE_SIZE);
  const shown = $derived(changes.slice(first, first + PAGE_SIZE));

  async function setPage(value: number) {
    page = Math.min(pageCount, Math.max(1, Math.trunc(value)));
    await tick();
    position?.focus();
  }
</script>

{#if pageCount > 1}<p class="position" tabindex="-1" bind:this={position}>Changes {(first + 1).toLocaleString('en-AU')} to {(first + shown.length).toLocaleString('en-AU')} of {changes.length.toLocaleString('en-AU')} retained in this check</p>{/if}
<ul>{#each shown as change}<li class={change.tone}><strong>{change.domain}</strong><span>{watchlistFieldLabel(change.field)}</span><small>{formatWatchlistValue(change.field, change.before)} → {formatWatchlistValue(change.field, change.after)}</small>
  <ObservationMenu lookup item={{tool:'Monitor',target:change.domain,subject:change.domain,field:watchlistFieldLabel(change.field),source:'Watchlist change',value:formatWatchlistValue(change.field,change.after),time:null,note:'Previous: '+formatWatchlistValue(change.field,change.before)}}/></li>{/each}</ul>
<Pagination {currentPage} {pageCount} {setPage} ariaLabel="Pages of changes, {check}" announcePage={false} />

<style>
  .position{margin:14px 0 0;color:var(--muted);font-size:var(--text-xs);scroll-margin-top:76px}
  ul{display:grid;gap:6px;margin:14px 0 0;padding:0;list-style:none}
  .position+ul{margin-top:8px}
  li{display:grid;grid-template-columns:minmax(150px,1fr) 130px minmax(180px,1fr);gap:10px;padding:8px 10px;border-left:3px solid var(--border);font-size:var(--text-xs)}
  li.danger{border-color:var(--danger)}
  li.warn{border-color:var(--amber)}
  li.good{border-color:var(--accent2)}
  li strong{overflow-wrap:anywhere}
  li span,li small{color:var(--muted);font-size:var(--text-xs);overflow-wrap:anywhere}
  @media(max-width:800px){li{grid-template-columns:1fr}}
</style>
