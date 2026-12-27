<script lang="ts">
  import ObservationMenu from "./ObservationMenu.svelte";
  import type { WaitingWatchlistRow } from '#lib/analysis/watchlist-review-rows.ts';
  import { watchlistActiveDomains, type WatchlistEntry } from '#lib/watchlists.ts';
  import { checkCoverageComplete, omittedCheckDetails, registrationCoverageText, watchlistCheckCoverage, webCoverageText } from '../../../../packages/workspace/watchlist-check-coverage.mts';
  import { storageDetailText, type WatchlistDetailCounts } from '../../../../packages/workspace/watchlist-storage-review.mts';

  let { id, name, entry, rows, truncated, detail, current, only, formatDate, open, rescan }: {
    id: string;
    name: string;
    entry: WatchlistEntry;
    rows: readonly WaitingWatchlistRow[];
    /** More changes can wait than were read. */
    truncated: boolean;
    /** Values that this list no longer keeps, once the lists are measured. */
    detail: WatchlistDetailCounts | undefined;
    current: boolean;
    /** The only saved list, so its review is the main action of the page. */
    only: boolean;
    formatDate: (value: string | null) => string;
    open: (part: 'changes' | 'history') => void;
    rescan: () => void | Promise<void>;
  } = $props();

  const number = (value: number) => value.toLocaleString('en-AU');
  const complete = $derived(entry.history.filter(check=>checkCoverageComplete(watchlistCheckCoverage(check))));
  const lastComplete = $derived(complete.at(-1));
  const limited = $derived(entry.history.length-complete.length);
  const latest = $derived(entry.history.at(-1));
  const coverage = $derived(latest ? watchlistCheckCoverage(latest) : null);
  const waiting = $derived(new Set(rows.filter(row => !row.setAside).map(row => row.domain)).size);
  const domains = $derived(watchlistActiveDomains(entry).length);
  const undescribed = $derived(latest ? omittedCheckDetails(latest) : 0);
  const limits = $derived([
    undescribed ? `${number(undescribed)} ${undescribed === 1 ? 'change' : 'changes'} of the latest check ${undescribed === 1 ? 'was' : 'were'} counted without detail.` : '',
    ...storageDetailText(detail),
  ].filter(Boolean));
</script>

<li class={['list card', { current }]} aria-current={current ? 'true' : undefined}>
  <header>
    <h2 id="{id}-name">{name}</h2>
    {#if latest}
      <ObservationMenu item={{subject:name,tool:'Monitor',source:'Saved list check',field:'Changes in latest check',
        value:number(latest.changeCount),time:latest.checkedAt,note:checkCoverageComplete(watchlistCheckCoverage(latest))?'Full coverage':'Check coverage limited'}}/>
    {/if}
    {#if entry.membershipRecovery}<span class="badge warn">Paused: recovery required</span>{/if}
    {#if waiting}<span class="badge info">{number(waiting)}{truncated ? ' or more' : ''} to review</span>
    {:else if rows.length}<span class="badge">Set aside for now</span>{/if}
    <p>{latest ? `Last check: ${formatDate(latest.checkedAt)}` : `Updated: ${formatDate(entry.updatedAt)}`}</p>
  </header>
  {#if entry.membershipRecovery}<p class="limit">Scanning and editing are paused, and nothing was discarded. Open the history to review and export this list.</p>{/if}
  <dl class="facts">
    <div><dd>{number(domains)}</dd><dt>{domains === 1 ? 'domain' : 'domains'}</dt></div>
    <div><dd>{number(entry.history.length)}</dd><dt>saved {entry.history.length === 1 ? 'check' : 'checks'}</dt></div>
    <div><dd>{latest?number(latest.changeCount):'—'}</dd><dt>{latest?.changeCount === 1 ? 'change' : 'changes'} in the latest check</dt></div>
  </dl>
  {#if coverage}
    <p class="coverage">{#if !checkCoverageComplete(coverage)}<span class="badge warn">Partial coverage</span>{/if}<span>Registration: <b>{registrationCoverageText(coverage)}</b>. Web comparison: <b>{webCoverageText(coverage).toLocaleLowerCase('en-AU')}</b>.</span></p>
  {/if}
  {#if entry.history.length}
    <p class="health">{limited} limited {limited===1 ? "check":"checks"} · Last full coverage: {lastComplete ? formatDate(lastComplete.checkedAt) : 'none retained'}</p>
  {/if}
  <p class="next">{entry.membershipRecovery?'Review the preserved membership':waiting?'Review outstanding changes':!latest?'Run a first check in Bulk':limited && latest !== lastComplete?'Check the coverage gaps':'Review history or rescan'}</p>
  {#each limits as line (line)}<p class="limit">{line}</p>{/each}
  <div class="toolbar">
    {#if rows.length}<button class={only ? 'primary' : 'btn'} type="button" aria-describedby="{id}-name" onclick={() => open('changes')}>Review changes</button>{/if}
    <button id="{id}-history" class="btn" type="button" aria-describedby="{id}-name" onclick={() => open('history')}>History</button>
    <button class="btn" type="button" aria-describedby="{id}-name" onclick={() => void rescan()} disabled={Boolean(entry.membershipRecovery)}>Rescan in Bulk</button>
  </div>
</li>

<style>
  .list{display:grid;gap:10px;min-width:0;padding:var(--card-pad)}
  .current{border-inline-start:3px solid var(--interface-accent);background:var(--selection-surface)}
  header{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0}
  h2{flex:0 1 auto;min-width:0;margin:0;font-size:var(--text-lg);overflow-wrap:anywhere}
  p{margin:0;overflow-wrap:anywhere}
  header p{flex-basis:100%;color:var(--muted);font-size:var(--text-xs)}
  .facts{display:flex;flex-wrap:wrap;gap:4px 24px;margin:0}
  .facts div{display:flex;align-items:baseline;gap:6px;min-width:0}
  .facts dt{order:1;color:var(--muted);font-size:var(--text-xs)}
  .facts dd{margin:0;font-weight:680;font-size:var(--text-lg);font-variant-numeric:tabular-nums}
  .coverage{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:var(--text-xs);line-height:1.5}
  .limit{color:var(--amber);font-size:var(--text-xs);line-height:1.5}
  .health,.next{font-size:var(--text-sm);margin:6px 0;color:var(--muted)}
  .next{font-weight:620;color:var(--text)}
  @container monitored (min-width:52rem){
    .list.card{grid-template-columns:minmax(12rem,1.2fr) minmax(13rem,1fr) minmax(13rem,1.4fr);gap:8px 18px;align-items:center;padding:14px}
    .list header{grid-column:1;grid-row:1}
    .list .facts{grid-column:2;grid-row:1}
    .list .coverage{grid-column:3;grid-row:1}
    .list .health{grid-column:1/3}
    .list .toolbar{grid-column:1/-1;justify-content:flex-start}
    .list .limit{grid-column:1/-1}
    .list:not(.current) .next{color:var(--muted)}
  }
</style>
