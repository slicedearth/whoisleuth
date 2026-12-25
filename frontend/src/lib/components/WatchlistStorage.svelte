<script lang="ts">
  import type { Watchlists } from '#lib/watchlists.ts';
  import { reviewWatchlistStorage, share, storageDetailText, storageSize, type WatchlistStorageReview } from '../../../../packages/workspace/watchlist-storage-review.mts';

  let { watchlists }: { watchlists: Watchlists } = $props();
  let review = $state.raw<WatchlistStorageReview | null>(null);
  const lists = $derived([...(review?.lists ?? [])].sort((left, right) => right.bytes - left.bytes));

  // Sizing packs every list, so it waits until the page has been drawn.
  $effect(() => {
    const measured = watchlists;
    const timer = setTimeout(() => { review = reviewWatchlistStorage(measured); }, 50);
    return () => clearTimeout(timer);
  });
</script>

{#if review}
  <section class="storage card" aria-labelledby="watchlist-storage-title">
    <h2 id="watchlist-storage-title">Watchlist storage</h2>
    <div class="uses">
      <label>All lists <span>{storageSize(review.bytes)} of {storageSize(review.maximumBytes)}</span>
        <progress max={review.maximumBytes} value={Math.min(review.bytes, review.maximumBytes)}></progress></label>
      <label>Changes awaiting review <span>{storageSize(review.openWaitingBytes)} of {storageSize(review.maximumWaitingBytes)}</span>
        <progress max={Math.max(1, review.maximumWaitingBytes)} value={Math.min(review.openWaitingBytes, review.maximumWaitingBytes)}></progress></label>
    </div>
    <div class="notices" role="status">
      {#each review.notices as notice (notice.id)}<p class={notice.id}><strong>{notice.title}</strong> {notice.text}</p>{/each}
    </div>
    <details>
      <summary>Size of each list</summary>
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
      <p>The saved sizes decide when detail is shortened. A save is refused when the lists would pass the limit for their saved size, or the limit for opened lists.</p>
    </details>
  </section>
{/if}

<style>
  .storage{display:grid;gap:12px;margin-top:16px;padding:var(--card-pad);min-width:0}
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
