<script lang="ts">
  import { untrack } from 'svelte';
  import EvidenceTimestamp from '#lib/components/EvidenceTimestamp.svelte';
  import WatchlistCheckChanges from '#lib/components/WatchlistCheckChanges.svelte';
  import type { WatchlistEvent } from '#lib/watchlists.ts';

  let { event, expanded, formatDate }: {
    event: WatchlistEvent;
    /** Show the changes from the start, for a history that is short. */
    expanded: boolean;
    formatDate: (value: string | null) => string;
  } = $props();

  let open = $state(untrack(() => expanded));
  // Closing the changes takes them off the page, so their place is kept here.
  let page = $state(1);
  const check = $derived(event.checkedAt ? `check of ${formatDate(event.checkedAt)}` : 'check without a time');
</script>

<article>
  <div class="event-head">
    <EvidenceTimestamp value={event.checkedAt} unavailable="Time unknown" copyable={false} /><span>{event.mode} scan</span><strong class={{ changed: event.changeCount > 0 }}>{event.changeCount} change{event.changeCount === 1 ? '' : 's'}</strong><small>{event.conclusiveCount}/{event.resultCount} conclusive</small>
  </div>
  {#if event.changes.length}
    <details bind:open>
      <summary>{event.changes.length.toLocaleString('en-AU')} change detail{event.changes.length === 1 ? '' : 's'}<span class="sr-only">, {check}</span></summary>
      {#if open}<WatchlistCheckChanges changes={event.changes} {check} bind:page />{/if}
    </details>
  {:else if event.changeCount === 0 && event.omittedChanges === 0}<p>No comparable material changes recorded.</p>
  {:else}<p>Changes were reported, but no individual change details are retained.</p>{/if}
  {#if event.webComparisonLimitedCount}<p>Web comparison was limited for {event.webComparisonLimitedCount} domain{event.webComparisonLimitedCount === 1 ? '' : 's'} by incomplete or unknown page or favicon collection.</p>{/if}
  {#if event.omittedChanges}<p>{event.omittedChanges} change detail{event.omittedChanges === 1 ? ' was' : 's were'} omitted from the retained history.</p>{/if}
</article>

<style>
  article{min-width:0;padding:15px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .event-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .event-head span,.event-head strong{padding:4px 9px;border:1px solid var(--border);border-radius:99px;font:600 var(--text-2xs) var(--mono);text-transform:capitalize}
  .event-head strong.changed{color:var(--danger);font-weight:700;border-color:rgb(var(--danger-rgb) / .4)}
  .event-head :global(.evidence-timestamp){font-size:var(--text-xs)}
  .event-head small{margin-left:auto;color:var(--muted);font-size:var(--text-2xs)}
  details{margin-top:10px}
  summary{width:fit-content;max-width:100%;padding:4px 0;cursor:pointer;font-size:var(--text-xs)}
  p{color:var(--muted);font-size:var(--text-xs)}
  @media(max-width:800px){.event-head small{width:100%;margin:0}}
</style>
