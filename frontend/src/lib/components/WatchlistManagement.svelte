<script lang="ts">
  import { tick } from 'svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import WatchlistStorage from '#lib/components/WatchlistStorage.svelte';
  import type { Watchlists } from '#lib/watchlists.ts';
  import type { WatchlistStorageReview } from '../../../../packages/workspace/watchlist-storage-review.mts';

  let {
    watchlists, names, storage, refreshing, message, open = $bindable(false), review = $bindable(null),
    downloadWatchlists, importFile, clearAll, remove,
  }: {
    watchlists: Watchlists;
    names: readonly string[];
    storage: WatchlistStorageReview | null;
    refreshing: boolean;
    message: string;
    open?: boolean;
    /** The sizes of these lists, for the parts of the page that say what a list no longer keeps. */
    review?: WatchlistStorageReview | null;
    downloadWatchlists: (withoutHistory?: boolean) => void | Promise<void>;
    importFile: (event: Event) => void | Promise<void>;
    clearAll: () => void | Promise<void>;
    remove: (name: string) => void | Promise<void>;
  } = $props();

  let chosen = $state('');
  const target = $derived(names.includes(chosen) ? chosen : names[0] ?? '');

  // Deleting the last list leaves this view, so the focus moves to what replaces it.
  async function reduce(work: () => void | Promise<void>) {
    const origin = document.activeElement;
    await work();
    await tick();
    const active = document.activeElement;
    if (origin?.isConnected || active instanceof HTMLElement && active !== document.body) return;
    (document.getElementById('empty-watchlist-open-bulk') ?? document.getElementById('watchlist-import'))?.focus();
  }
</script>

<div class="bar">
  <div class="notices" role="status">
    {#each review?.notices ?? [] as notice (notice.id)}<button class="text-link" type="button" onclick={() => { open = true; }}>{notice.title}</button>{/each}
  </div>
  <button class="btn" type="button" aria-expanded={open} aria-controls="watchlist-management" onclick={() => { open = !open; }}>Manage lists <span class="menu-chevron" aria-hidden="true"><IntelligenceIcon name="chevron-down" size={16} /></span></button>
</div>
{#if message}<p class="message" role="status" aria-live="polite">{message}</p>{/if}
<section id="watchlist-management" class="card" aria-label="Manage lists" hidden={!open}>
  <h2>Files</h2>
  <div class="toolbar">
    <label class="btn file-btn">Import JSON<input id="watchlist-import" type="file" accept="application/json,.json" onchange={importFile}></label>
    <button class="btn" type="button" onclick={() => downloadWatchlists()}>Export JSON</button>
    <button class="btn" type="button" aria-describedby="watchlist-export-without-history" onclick={() => downloadWatchlists(true)}>Export without check history</button>
  </div>
  <p id="watchlist-export-without-history">An export without check history keeps domains, latest and comparison values, and Brand context. It leaves out earlier checks and changes awaiting review.
    It can only add lists that are not saved yet. Earlier versions and the command line refuse it.</p>
  <WatchlistStorage {watchlists} known={storage} {refreshing} bind:shownReview={review} />
  <h2>Delete</h2>
  <p>A deleted list loses its history and the changes that still wait in it. Export first if you may need them.</p>
  <div class="toolbar">
    <label class="field">List to delete<select bind:value={() => target, value => { chosen = value; }}>{#each names as name (name)}<option>{name}</option>{/each}</select></label>
    <button class="btn danger" type="button" onclick={() => void reduce(() => remove(target))}>Delete list</button>
    <button class="btn danger" type="button" onclick={() => void reduce(clearAll)}>Clear all watchlists</button>
  </div>
</section>

<style>
  .bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px 16px;min-width:0}
  .notices{display:grid;flex:1 1 12rem;gap:4px;min-width:0;color:var(--amber);font-size:var(--text-xs)}
  .notices .text-link{justify-self:start;color:inherit}
  .bar .btn{flex:none}
  .menu-chevron{display:inline-flex}
  .message{margin:10px 0 0;color:var(--accent);font-size:var(--text-sm);overflow-wrap:anywhere}
  section{display:grid;gap:10px;min-width:0;margin-top:12px;padding:var(--card-pad)}
  section[hidden]{display:none}
  h2,p{margin:0}
  h2{font-size:var(--text-md)}
  p{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .toolbar{align-items:end}
  .field{flex:1 1 14rem;max-width:26rem;min-width:0}
</style>
