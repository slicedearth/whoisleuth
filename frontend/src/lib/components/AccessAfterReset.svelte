<script lang="ts">
  import LocalInventory from './LocalInventory.svelte';
  import { reviewAfterReset, accessRoutes } from '#lib/analysis/access-after-reset.ts';
  import { resetExample } from '#lib/analysis/access-after-reset-example.ts';
  import './decision-review.css';
  let review = $state.raw<ReturnType<typeof reviewAfterReset> | null>(null);
</script>
<div class="decision-review">
  <p>Supply two inventories and selected audit events from one directory. Use stable aliases across this file, not unrelated export labels. Use null for unavailable collections and [] only for a complete empty list.</p>
  <LocalInventory label="Post-reset access inventory" sample={resetExample} filename="access-after-reset.json"
    accept={(value, at) => {review = reviewAfterReset(value, at);}} clear={() => {review = null;}} />
  {#if review}
    <h4>{review.principal} · reset {review.reset}</h4>
    <p>Before {review.before} · after {review.after}</p>
    {#each review.rows as row (row.route)}
      <article>
        <strong>{accessRoutes[row.route]}</strong>
        <p>Earlier: {row.earlier ?? 'unknown'} · later: {row.later ?? 'unknown'}</p>
        {#if row.added !== null}
          <p>Newly listed: {row.added} · no longer listed: {row.missing}</p>
        {:else}<p>Incomplete visibility. Obtain both inventories and check the principal mapping.</p>{/if}
        {#if row.route === 'grant'}<p>Counts are distinct permissions. Directory-wide in later inventory: {row.tenantWide ?? 'unknown'}.</p>{/if}
        {#each row.events as event}
          <small>{event.time} · {event.directory ? 'directory' : 'account'} event · {event.action}{event.afterInventory ? ' · after the later inventory' : ''}</small>
        {/each}
      </article>
    {/each}
    <p>Unmatched or out-of-window events: {review.omitted}. Check new permissions and events after the inventory. An event alone cannot confirm current access.</p>
  {/if}
</div>
