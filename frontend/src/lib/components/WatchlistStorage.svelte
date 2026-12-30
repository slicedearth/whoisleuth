<script lang="ts">
  import { measureWatchlists, type Watchlists } from '#lib/watchlists.ts';
  import { reviewWatchlistStorage, share, storageDetailText, storageSize, type WatchlistStorageReview } from '../../../../packages/workspace/watchlist-storage-review.mts';

  let { watchlists, known, refreshing, shownReview = $bindable(null) }: {
    watchlists: Watchlists;
    /** The review of exactly these lists. Larger lists are measured where they are read or saved. */
    known: WatchlistStorageReview | null;
    /** The lists are being read again, and larger ones come back measured. */
    refreshing: boolean;
    /** The review on screen, for the parts of the page around this section. */
    shownReview?: WatchlistStorageReview | null;
  } = $props();
  const current = $derived(watchlists);
  let measured = $state.raw<Readonly<{ watchlists: Watchlists; review: WatchlistStorageReview }> | null>(null);
  // Sizes are never shown for other lists than the ones they were measured from.
  const review = $derived(known ?? (measured?.watchlists === current ? measured.review : null));
  const lists = $derived([...(review?.lists ?? [])].sort((left, right) => right.bytes - left.bytes));
  // Once shown, the section keeps its place, its focus and an open disclosure while other lists are measured.
  let shown = $state(false), open = $state(false);
  $effect(() => { if (review) shown = true; shownReview = review; });

  // Sizing packs every list, so it waits until the page has been drawn. Larger lists are sized away from the page.
  $effect(() => {
    if (known) { measured = null; return; }
    if (review || refreshing) return;
    const lists = current, stop = new AbortController(), timer = setTimeout(async () => {
      const stored = await measureWatchlists(lists, stop.signal).catch(() => null);
      if (!stop.signal.aborted) measured = { watchlists: lists, review: stored ?? reviewWatchlistStorage(lists) };
    }, 50);
    return () => { clearTimeout(timer); stop.abort(); };
  });
</script>

{#if review || shown}
  <section class="storage" aria-labelledby="watchlist-storage-title" aria-busy={!review}>
    <h2 id="watchlist-storage-title">Watchlist storage</h2>
    <div class="uses">
      <label>All lists <span>{review ? `${storageSize(review.bytes)} of ${storageSize(review.maximumBytes)}` : 'Measuring…'}</span>
        <progress max={review?.maximumBytes} value={review ? Math.min(review.bytes, review.maximumBytes) : undefined}></progress></label>
      <label>Changes awaiting review <span>{review ? `${storageSize(review.openWaitingBytes)} of ${storageSize(review.maximumWaitingBytes)}` : 'Measuring…'}</span>
        <progress max={review ? Math.max(1, review.maximumWaitingBytes) : undefined} value={review ? Math.min(review.openWaitingBytes, review.maximumWaitingBytes) : undefined}></progress></label>
    </div>
    <div class="notices" role="status">
      {#each review?.notices ?? [] as notice (notice.id)}<p class={notice.id}><strong>{notice.title}</strong> {notice.text}</p>{/each}
    </div>
    <details bind:open>
      <summary>Size of each list</summary>
      {#if review}
      <dl>
        {#each lists as list (list.name)}
          {const reviewed = $derived(review.reviewedBytes.get(list.name) ?? 0)}
          <div>
            <dt>{list.name}</dt>
            <dd>{storageSize(list.bytes)}: current evidence {storageSize(list.bytes - list.historyBytes - list.waitingBytes)}, check history {storageSize(list.historyBytes)}, changes awaiting review {storageSize(list.waitingBytes - reviewed)}{#if reviewed}, reviewed changes {storageSize(reviewed)}{/if}. It takes {share(review.openShares.get(list.name) ?? 0)} of the limit for opened lists.
              {#each storageDetailText(review.detail.get(list.name)) as line (line)}<span>{line}</span>{/each}</dd>
          </div>
        {/each}
      </dl>
      {/if}
      <p>The saved sizes decide when detail is shortened. A save is refused when the lists would pass the limit for their saved size, or the limit for opened lists.</p>
    </details>
  </section>
{/if}

<style>
  .storage{display:grid;gap:12px;min-width:0}
  h2,p,dl,dd{margin:0}
  h2{font-size:var(--text-md)}
  .uses{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 24px}
  label{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;font-size:var(--text-xs)}
  label span{color:var(--muted)}
  progress{width:100%;height:8px;accent-color:var(--accent)}
  .notices{display:grid;gap:8px}
  .notices:empty{display:none}
  .notices p{padding:8px 10px;border-left:3px solid var(--amber);font-size:var(--text-xs);line-height:1.5;overflow-wrap:anywhere}
  .notices .full,.notices .opening{border-color:var(--danger)}
  .notices .shortened,.notices .reduced{border-color:var(--border)}
  summary{cursor:pointer;font-size:var(--text-xs)}
  details p{margin-top:8px;color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  dl{margin-top:8px}
  dl>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,3fr);gap:4px 12px;padding-block:8px;border-top:1px solid var(--border);font-size:var(--text-xs);overflow-wrap:anywhere}
  dt{font-weight:650}
  dd span{display:block;color:var(--muted)}
  @media(max-width:640px){.uses,dl>div{grid-template-columns:minmax(0,1fr)}}
</style>
