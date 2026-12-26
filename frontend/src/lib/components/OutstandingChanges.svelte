<script lang="ts">
  import { tick, untrack } from 'svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import Pagination from './Pagination.svelte';
  import WatchConditionList from './WatchConditionList.svelte';
  import { afterPaint } from '../after-paint.ts';
  import { watchContextBrandDisplay, type WatchBrandNames } from '../analysis/watchlist-context-labels.ts';
  import type { WaitingWatchlistRow } from '../analysis/watchlist-review-rows.ts';
  import { restoreSubmittedFocus } from '../controllers/submitted-draft.ts';
  import { WATCH_PRIORITIES } from '../../../../packages/workspace/brand-candidate-workflow.mts';
  import {
    outstandingChangeSummaries, outstandingLimitNote, outstandingStatus, type OutstandingChangeSummary,
  } from '../../../../packages/workspace/watchlist-outstanding-summary.mts';
  import type { WatchlistComparableRecord } from '../../../../packages/workspace/watchlist-history.mts';
  import type { WatchlistOutstanding } from '../../../../packages/workspace/watchlist-outstanding.mts';

  type ShownChange = Readonly<{ domain: string; brandProfileId: string | null; token: string }>;
  let {
    id, name, rows, record, shared = false, truncated = false, checked, brandNames = new Map(), focusedDomain = '', whole = false, disabled = false,
    onreview, onreschedule, onreason, onhistory,
  }: {
    id: string;
    name: string;
    rows: readonly WaitingWatchlistRow[];
    record: WatchlistOutstanding;
    /** Reviews apply to everyone who uses the hosted deployment. */
    shared?: boolean;
    truncated?: boolean;
    /** Each domain's latest saved row. */
    checked: ReadonlyMap<string, WatchlistComparableRecord>;
    brandNames?: WatchBrandNames;
    focusedDomain?: string;
    /** Draw a page of rows at once, because something below them is about to get the focus. */
    whole?: boolean;
    disabled?: boolean;
    /** Both resolve once the saved result is on screen and reject without changing anything. */
    onreview: (shown: readonly ShownChange[]) => Promise<void>;
    onreschedule?: (row: WaitingWatchlistRow, reviewDueAt: string | null) => Promise<void>;
    /** Open the watch reason of one row in its editor. */
    onreason?: (row: WaitingWatchlistRow) => void;
    onhistory?: (domain: string) => void;
  } = $props();

  const PAGE_SIZE = 25, SHOWN_FIELDS = 4;
  /** The rows that come with the first frame of a page, and with each frame after it. */
  const FIRST_ROWS = 5, MORE_ROWS = 10;
  let page = $state(1), drawn = $state(FIRST_ROWS), busy = $state(false), saving = $state(''), message = $state(''), error = $state('');
  let dates = $state<Record<string, string>>({});
  let section = $state<HTMLElement>(), heading = $state<HTMLHeadingElement>();
  const pageCount = $derived(Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
  const currentPage = $derived(Math.min(page, pageCount));
  const shown = $derived(rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE));
  const complete = $derived(whole || drawn >= shown.length);
  const drawnRows = $derived(complete ? shown : shown.slice(0, drawn));
  const reviewable = $derived(shown.filter(row => row.item.watchlistReview));
  const active = $derived(rows.filter(row => !row.setAside));
  const domains = $derived(new Set(active.map(row => row.domain)).size);
  const contexts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.domain, (counts.get(row.domain) ?? 0) + 1);
    return counts;
  });
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  $effect.pre(() => { name; untrack(() => { page = 1; message = ''; error = ''; saving = ''; dates = {}; }); });
  $effect.pre(() => {
    const domain = focusedDomain;
    untrack(() => {
      const index = domain ? rows.findIndex(row => row.domain === domain) : -1;
      if (index >= 0) page = Math.floor(index / PAGE_SIZE) + 1;
    });
  });
  $effect.pre(() => { name; currentPage; untrack(() => { drawn = FIRST_ROWS; }); });
  $effect(() => {
    if (complete) { drawn = PAGE_SIZE; return; }
    drawn;
    return afterPaint(() => { drawn += MORE_ROWS; });
  });

  const rowId = (row: WaitingWatchlistRow, index: number) =>
    shown.findIndex(value => value.domain === row.domain) === index ? `${id}-${row.domain}` : `${id}-${row.domain}-${index}`;
  const brandLabel = (row: WaitingWatchlistRow) => row.brandProfileId !== null || (contexts.get(row.domain) ?? 0) > 1
    ? watchContextBrandDisplay(row.brandProfileId, brandNames).label : '';
  const label = (row: WaitingWatchlistRow) => [row.domain, brandLabel(row)].filter(Boolean).join(', ');

  async function setPage(value: number) {
    page = Math.min(pageCount, Math.max(1, Math.trunc(value)));
    await tick();
    heading?.focus();
  }

  async function save(position: number, target: string, work: () => Promise<void>, saved: string) {
    if (busy || disabled) return;
    const origin = document.activeElement, selectedName = name;
    busy = true;
    saving = target;
    message = 'Saving…';
    error = '';
    try {
      await work();
      if (name === selectedName) message = saved;
    } catch (cause) {
      if (name === selectedName) {
        message = '';
        error = cause instanceof Error ? cause.message : 'The review could not be saved. Nothing was changed.';
      }
    } finally {
      busy = false;
      saving = '';
      await tick();
      const stayed = error && origin instanceof HTMLElement && origin.isConnected ? origin : null;
      const next = section?.querySelectorAll<HTMLElement>('.waiting-row h4').item(Math.min(position, shown.length - 1));
      restoreSubmittedFocus(origin, stayed ?? next ?? heading, section);
    }
  }

  const EVERY_ROW = 'page';
  const review = (selected: readonly WaitingWatchlistRow[], position: number, target = selected[0]!.key) => {
    const requests = selected.flatMap(({ domain, brandProfileId, item }) => item.watchlistReview ? [{ domain, brandProfileId, token: item.watchlistReview.token }] : []);
    return save(position, target, () => onreview(requests), requests.length === 1
      ? `The changes to ${label(selected[0]!)} are marked as reviewed.` : `${requests.length} domains are marked as reviewed.`);
  };
  const reschedule = (row: WaitingWatchlistRow, position: number, date: string) => save(position, '',
    () => onreschedule!(row, date ? `${date}T00:00:00.000Z` : null), date ? `The next review date for ${label(row)} is saved.` : `The review date for ${label(row)} is cleared.`);
</script>

{#snippet change(item: OutstandingChangeSummary)}
  <li class={item.tone}>
    <strong>{item.label}</strong>
    <span class="values">{item.before ?? '…'}{#each item.steps as step}{#if step.gap}{' '}→ …{/if}{' '}→ <b>{step.value}</b> <small>{#if step.at}<EvidenceTimestamp value={step.at} copyable={false} />{:else}Time unknown{/if} · {step.mode}</small>{/each}</span>
    <small>{[item.source, item.reversed ? 'Back to the earlier value' : ''].filter(Boolean).join(' · ')}</small>
  </li>
{/snippet}

<section class="outstanding" aria-labelledby="{id}-title" bind:this={section}>
  <h3 id="{id}-title" bind:this={heading} tabindex="-1">Changes awaiting review</h3>
  <p class="summary">
    {#if domains}{domains.toLocaleString()}{truncated ? ' or more' : ''} {domains === 1 ? 'domain needs' : 'domains need'} a review.{:else if rows.length}Every waiting change is set aside in the review inbox for now.{:else}No recorded change is waiting for a review.{/if}
    {shared
      ? 'Marking a change as reviewed applies to everyone signed in to this deployment. It does not change your saved watchlists.'
      : 'Marking a change as reviewed applies to this workspace only, and to one Brand at a time.'}
  </p>
  {#if record.earlier === 'unknown'}
    <p class="limit">{#if record.from}Changes are complete from <EvidenceTimestamp value={record.from} copyable={false} />. An earlier change may be missing, because this list was saved before they were kept.{:else}Earlier changes may be missing, because this list was saved before they were kept. The next check starts a complete record.{/if} Check times that were saved before then can be the time when a Bulk result was received here. The saved record does not say which ones.</p>
  {/if}
  <p class="message" role="status" aria-live="polite">{message}</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if rows.length}
    <ol class="waiting-rows" aria-busy={!complete}>
      {#each drawnRows as row, index (row.key)}
        {const changes = $derived(row.view ? outstandingChangeSummaries(row.view) : [])}
        {const limit = $derived(row.view ? outstandingLimitNote(row.view) : null)}
        {const brand = $derived(brandLabel(row))}
        <li class="waiting-row">
          <header>
            <h4 id={rowId(row, index)} tabindex="-1">{row.domain}</h4>
            {#if brand}<span>{brand}</span>{/if}
            {#if row.context && row.context.priority !== 'unassigned'}<span>{WATCH_PRIORITIES.find(option => option.value === row.context?.priority)?.label}</span>{/if}
          </header>
          {#if row.setAside}<p class="note"><strong>Set aside in the review inbox.</strong> {row.lifecycle.reason}</p>{/if}
          {#if changes.length}
            <ul class="changes">{#each changes.slice(0, SHOWN_FIELDS) as item (item.field + item.source)}{@render change(item)}{/each}</ul>
            {#if changes.length > SHOWN_FIELDS}
              <details><summary>{changes.length - SHOWN_FIELDS} more changed {changes.length - SHOWN_FIELDS === 1 ? 'field' : 'fields'}</summary>
                <ul class="changes">{#each changes.slice(SHOWN_FIELDS) as item (item.field + item.source)}{@render change(item)}{/each}</ul>
              </details>
            {/if}
          {/if}
          {#if row.view}<p class="note">{outstandingStatus(row.view, checked.get(row.domain)).text}{#if limit}{' '}{limit}{/if}</p>{/if}
          {#if row.context?.reason}<p class="note">Watch reason: {row.context.reason}</p>{/if}
          {#if row.conditions.length}<WatchConditionList reviews={row.conditions} />{/if}
          {#if row.due}
            <p class="note"><strong>Review date reached:</strong> <EvidenceTimestamp value={row.due} copyable={false} />{#if !checked.has(row.domain)}. No check of this domain is saved, so there is nothing to compare.{/if}</p>
            {#if onreschedule}
              <form class="actions toolbar" onsubmit={event => { event.preventDefault(); void reschedule(row, index, dates[row.key] ?? ''); }}>
                <label>Next review date (UTC)<input type="date" required min={tomorrow()} disabled={busy || disabled} bind:value={() => dates[row.key] ?? '', value => { dates[row.key] = value; }}></label>
                <button class="btn small" disabled={busy || disabled} aria-label="Save date for {label(row)}">Save date</button>
                <button class="btn small" type="button" disabled={busy || disabled} aria-label="Clear date for {label(row)}" onclick={() => void reschedule(row, index, '')}>Clear date</button>
              </form>
            {/if}
          {/if}
          <div class="actions toolbar">
            {#if row.item.watchlistReview}
              <button class="btn small" disabled={busy || disabled}
                aria-label={saving === row.key ? `Saving… review for ${label(row)}` : `Mark as reviewed: changes to ${label(row)}`}
                onclick={() => void review([row], index)}>
                {saving === row.key ? 'Saving…' : 'Mark as reviewed'}
              </button>
            {/if}
            {#if onreason && row.conditions.length}<button class="btn small" disabled={busy || disabled} aria-label="Change watch reason for {label(row)}" onclick={() => onreason(row)}>Change watch reason</button>{/if}
            {#if onhistory}<button class="btn small" aria-label="History of {row.domain}" onclick={() => onhistory(row.domain)}>History</button>{/if}
            <a href={`/cases?domain=${encodeURIComponent(row.domain)}`} aria-label="Cases for {row.domain}">Cases</a>
          </div>
        </li>
      {/each}
    </ol>
    <div class="footer">
      {#if complete && reviewable.length > 1}<button class="btn" disabled={busy || disabled} onclick={() => void review(reviewable, 0, EVERY_ROW)}>{saving === EVERY_ROW ? 'Saving…' : `Mark the ${reviewable.length} shown here as reviewed`}</button>{/if}
      <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Pages of changes awaiting review" />
    </div>
  {/if}
</section>

<style>
  .outstanding{min-width:0;display:grid;gap:10px}
  .outstanding p{margin:0;overflow-wrap:anywhere}
  .outstanding>h3,h4{margin:0;overflow-wrap:anywhere;scroll-margin-top:76px}
  .summary,.limit,.note{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .limit{color:var(--amber)}
  .message{color:var(--accent);font-size:var(--text-xs)}
  .message:empty{display:none}
  .error{color:var(--danger);font-size:var(--text-xs)}
  /* Columns and rows of flex boxes: some browsers measure every row again at each level of nested grids, which takes seconds here. */
  .waiting-rows{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}
  .waiting-row{min-width:0;display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .waiting-row header{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px}
  .waiting-row header span{color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}
  .changes{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
  .changes li{display:flex;gap:4px 12px;padding:8px 10px;border-left:3px solid var(--border);font-size:var(--text-xs)}
  .changes li.danger{border-color:var(--danger)}
  .changes li.warn{border-color:var(--amber)}
  .changes li.good{border-color:var(--accent2)}
  .changes strong,.values{min-width:0;overflow-wrap:anywhere}
  .changes strong{flex:0 0 170px}
  .values{flex:1 1 0}
  .changes small{color:var(--muted);font-size:var(--text-2xs)}
  details .changes{margin-top:8px}
  summary{cursor:pointer;font-size:var(--text-xs)}
  .actions{align-items:end;flex-wrap:wrap}
  .actions a{align-self:center;color:var(--accent);font-size:var(--text-xs);text-decoration:underline;text-underline-offset:.2em}
  .actions label{display:grid;gap:4px;font-size:var(--text-2xs)}
  .footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
  @media(max-width:700px){.changes li{flex-direction:column}.changes strong,.values{flex:none}}
</style>
