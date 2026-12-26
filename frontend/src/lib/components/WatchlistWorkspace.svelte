<script lang="ts">
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { tick } from 'svelte';
  import { horizontalKeyboardScroll } from '#lib/horizontal-keyboard-scroll.ts';
  import Pagination from '#lib/components/Pagination.svelte';
  import EvidenceTimestamp from '#lib/components/EvidenceTimestamp.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import MonitorDomainTimeline from '#lib/components/MonitorDomainTimeline.svelte';
  import OutstandingChanges from '#lib/components/OutstandingChanges.svelte';
  import WatchlistDomainMetadata from '#lib/components/WatchlistDomainMetadata.svelte';
  import WatchlistCheckChanges from '#lib/components/WatchlistCheckChanges.svelte';
  import WatchlistStorage from '#lib/components/WatchlistStorage.svelte';
  import MonitoringPlan from '#lib/components/MonitoringPlan.svelte';
  import type { WatchBrandNames } from '#lib/analysis/watchlist-context-labels.ts';
  import { waitingWatchlistRows, type WaitingWatchlistRow } from '#lib/analysis/watchlist-review-rows.ts';
  import { sameData } from '#lib/same-data.ts';
  import type { AnalystReviewStateStore } from '#lib/analysis/analyst-review-state.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { formatWatchlistValue, watchlistFieldLabel, watchlistOutstanding } from '../../../../packages/workspace/watchlist-history.mts';
  import {
    projectWatchlistDomainHistory,
    saveWatchlistReviews,
    updateWatchContexts,
    watchlistHistoryDomains,
    watchlistActiveDomains,
    type WatchlistEntry,
    type MeasuredWatchlists,
    type Watchlists,
  } from '#lib/watchlists.ts';
  import type { WatchlistStorageReview } from '../../../../packages/workspace/watchlist-storage-review.mts';

  let {
    watchlists,
    storage,
    refreshing,
    names,
    entry,
    selected,
    setSelected,
    focusedDomain,
    setFocusedDomain,
    changedOnly,
    setChangedOnly,
    message,
    downloadWatchlists,
    importFile,
    clearAll,
    rescan,
    remove,
    openCase,
    formatDate,
    refresh,
    brandNames,
    reviewState,
    onreviewed,
  }: {
    watchlists: Watchlists;
    /** The storage review of exactly these lists, once there is one. */
    storage: WatchlistStorageReview | null;
    /** The saved lists are being read again, which also measures larger ones. */
    refreshing: boolean;
    names: string[];
    entry: WatchlistEntry | null;
    selected: string;
    setSelected: (value: string) => void;
    focusedDomain: string;
    setFocusedDomain: (value: string) => void;
    changedOnly: boolean;
    setChangedOnly: (value: boolean) => void;
    message: string;
    downloadWatchlists: () => void;
    importFile: (event: Event) => void | Promise<void>;
    clearAll: () => void | Promise<void>;
    rescan: (name: string) => void | Promise<void>;
    remove: (name: string) => void | Promise<void>;
    openCase: (domain: string) => void;
    formatDate: (value: string | null) => string;
    refresh: () => Promise<unknown>;
    brandNames: WatchBrandNames;
    /** Decisions saved in the review inbox, once they could be read. */
    reviewState?: AnalystReviewStateStore | undefined;
    onreviewed: (saved: MeasuredWatchlists) => void;
  } = $props();

  const PAGE_SIZE=25;
  let page=$state(1);
  let componentRoot=$state<HTMLElement>();
  let reasons=$state<WatchlistDomainMetadata>();
  const pageCount=$derived(Math.max(1,Math.ceil(names.length/PAGE_SIZE)));
  const currentPage=$derived(Math.min(page,pageCount));
  const pagedNames=$derived(names.slice((currentPage-1)*PAGE_SIZE,currentPage*PAGE_SIZE));
  // The waiting changes of a list are drawn first, and its history in the next task. After that the history always shows the same
  // entry as the rest of the page. A save that leaves its rows and checks as they were does not draw them again.
  const HISTORY_PARTS=['results','baseline','history','domainMetadata','membershipRecovery'] as const;
  let kept:Readonly<{name:string;entry:WatchlistEntry}>|null=null;
  const saved=$derived.by(()=>{
    const previous=kept,next=savedEntry;
    if(!next)return kept=null;
    return previous?.name===selected&&HISTORY_PARTS.every(part=>sameData(previous.entry[part],next[part]))?previous:kept={name:selected,entry:next};
  });
  let openedName=$state('');
  $effect(()=>{
    const name=saved?.name??'';
    if(name===openedName)return;
    const timer=setTimeout(()=>{openedName=name;});
    return()=>clearTimeout(timer);
  });
  const historyEntry=$derived(saved?.name===openedName?saved.entry:null);
  const domainOptions=$derived(historyEntry?watchlistHistoryDomains(historyEntry):{domains:focusedDomain?[focusedDomain]:[],omittedDomains:0});
  const checks=$derived.by(()=>{
    const times=new Map<string,number>();
    return(historyEntry?.history??[]).map(event=>{
      const time=event.checkedAt??'',place=(times.get(time)??0)+1;
      times.set(time,place);
      return{event,key:JSON.stringify([selected,time,place])};
    }).reverse();
  });
  const shownChecks=$derived(checks.filter(({event})=>!changedOnly||event.changeCount>0));
  const domainHistory=$derived(focusedDomain?projectWatchlistDomainHistory(entry,focusedDomain):null);
  const currentDomainEvidence=$derived(entry?.results.find(record=>record.domain===focusedDomain));
  // A saved date can bring a domain back while this page stays open.
  let passed=$state(0);
  // The page passes all of its values again when any one of them changes. Only other lists, decisions or names need another review.
  const savedLists=$derived(watchlists),savedDecisions=$derived(reviewState),savedNames=$derived(brandNames),savedEntry=$derived(entry);
  const review=$derived.by(()=>{passed;const names=savedNames;return waitingWatchlistRows(savedLists,new Date().toISOString(),{reviewState:savedDecisions,brandName:id=>names.get(id)??null});});
  $effect(()=>{if(review.next!==null&&$reviewClock>=review.next)passed=$reviewClock;});
  const waitingCount=(name:string)=>new Set(review.lists.get(name)?.filter(row=>!row.setAside).map(row=>row.domain)).size;
  const checked=$derived(new Map(entry?.results.map(row=>[row.domain,row])));
  async function reschedule(row:WaitingWatchlistRow,reviewDueAt:string|null){
    if(!row.context)throw new Error('This domain has no saved watch context. Nothing was changed.');
    onreviewed(await updateWatchContexts(row.name,[{domain:row.domain,expected:row.context,input:{...row.context,reviewDueAt}}]));
  }
  async function showHistory(domain:string){
    setFocusedDomain(domain);
    await tick();
    document.getElementById('domain-history-heading')?.focus();
  }
  function setPage(value:number){page=Math.min(pageCount,Math.max(1,Math.trunc(value)));}
  async function removeAndFocus(name:string){
    const origin=document.activeElement;
    const owner=componentRoot;
    const previousIndex=names.indexOf(name);
    await remove(name);
    await tick();
    const active=document.activeElement;
    if(!owner?.isConnected||(active instanceof HTMLElement&&active!==origin&&active!==document.body&&active.isConnected))return;
    if(names.includes(name)){if(origin instanceof HTMLElement&&origin.isConnected)origin.focus();return;}
    const next=names[Math.min(Math.max(0,previousIndex),names.length-1)];
    if(next)page=Math.floor(names.indexOf(next)/PAGE_SIZE)+1;
    await tick();
    const activeAfterPageChange=document.activeElement;
    if(!owner.isConnected||(activeAfterPageChange instanceof HTMLElement&&activeAfterPageChange!==origin&&activeAfterPageChange!==document.body&&activeAfterPageChange.isConnected))return;
    const target=(next?document.getElementById(`watchlist-delete-${next}`):null)
      ??document.getElementById('empty-watchlist-open-bulk')
      ??document.getElementById('watchlist-import');
    if(target instanceof HTMLElement)target.focus();
  }
  async function clearAllAndFocus(){
    const origin=document.activeElement;
    const owner=componentRoot;
    const previousCount=names.length;
    await clearAll();
    await tick();
    const active=document.activeElement;
    if(!owner?.isConnected||(active instanceof HTMLElement&&active!==origin&&active!==document.body&&active.isConnected))return;
    if(names.length===previousCount){if(origin instanceof HTMLElement&&origin.isConnected)origin.focus();return;}
    const target=document.getElementById('empty-watchlist-open-bulk')??document.getElementById('watchlist-import');
    if(target instanceof HTMLElement)target.focus();
  }
  $effect(()=>{if(page>pageCount)page=pageCount;});
</script>

<section class="wl-toolbar" bind:this={componentRoot} aria-label="Watchlist files">
  <div class="top-actions toolbar">
    <label class="btn file-btn">Import JSON<input id="watchlist-import" type="file" accept="application/json,.json" onchange={importFile}></label>
    {#if names.length}
      <button class="btn" onclick={downloadWatchlists}>Export JSON</button>
      <button class="btn danger" onclick={() => void clearAllAndFocus()}>Clear all watchlists</button>
    {/if}
  </div>
</section>
{#if message}<p class="message" role="status" aria-live="polite">{message}</p>{/if}

{#if names.length}
  <section class="watchlists card">
    <p class="scroll-hint">Scroll across for all watchlist columns and actions.</p>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -- the named overflow region provides keyboard access to every watchlist column -->
    <div class="table-wrap" role="region" aria-label="Saved watchlists" tabindex="0" {@attach horizontalKeyboardScroll}>
      <table>
        <thead><tr><th scope="col">Name</th><th scope="col">Domains</th><th scope="col">Checks</th><th scope="col">Latest changes</th><th scope="col">Awaiting review</th><th scope="col">Updated</th><th scope="col">Actions</th></tr></thead>
        <tbody>{#each pagedNames as name}{const item = $derived(watchlists[name])}{#if item}{const latest = $derived(item.history.at(-1))}
          <tr>
            <th scope="row">{name}</th><td>{#if item.membershipRecovery}Paused — recovery required{:else}{watchlistActiveDomains(item).length}{/if}</td><td>{item.history.length}</td>
            <td><span class={{ changed: (latest?.changeCount || 0) > 0 }}>{latest?.changeCount || 0}</span></td>
            <td>{const waiting = $derived(waitingCount(name))}<span class={{ changed: waiting > 0 }}>{waiting}{review.truncated ? ' or more' : ''}</span></td>
            <td>{formatDate(item.updatedAt)}</td>
            <td><div class="actions toolbar">
              <button class="btn small" onclick={() => rescan(name)} disabled={Boolean(item.membershipRecovery)}>Rescan in Bulk</button>
              <button class="btn small" onclick={() => { setSelected(name); setChangedOnly(false); }}>History</button>
              <button id={`watchlist-delete-${name}`} class="btn small danger" onclick={() => void removeAndFocus(name)}>Delete</button>
            </div></td>
          </tr>
        {/if}{/each}</tbody>
      </table>
    </div>
    <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Watchlist pages" />
  </section>
  <WatchlistStorage {watchlists} known={storage} {refreshing} />
{:else}
  <section class="empty-state card"><InvestigationSketch scene="timeline" /><h2>No watchlists saved</h2><p>Add reviewed Brand candidates without collection, or save observed Bulk results to begin an evidence timeline.</p><div class="toolbar"><a id="empty-watchlist-open-bulk" class="primary" href="/bulk">Open Bulk <IntelligenceIcon name="arrow-right" size={16} /></a><a href="/demo#demo-workspace">Try the fictional walkthrough</a></div></section>
{/if}

{#if entry}
  {#if entry.membershipRecovery}
    <section class="card recovery" aria-label="Watchlist membership recovery">
      <h2>{selected}: preserved for recovery</h2>
      <p>This older snapshot contains more than 2,000 distinct domains across its observations and membership records. Scanning and editing are paused; no domains or Brand contexts have been discarded.</p>
      <p>Review the retained history and contexts below, then export JSON before creating a separate watchlist with your selected domains. The original stays preserved until you explicitly delete it.</p>
      <p>{entry.domainMetadata.length} membership records · {entry.results.length} current {entry.results.length === 1 ? 'observation' : 'observations'} · 0 active scan targets.</p>
      <button class="btn" onclick={downloadWatchlists}>Export preserved watchlists</button>
    </section>
  {/if}
  <div class="awaiting card">
    <OutstandingChanges id="watch-review" name={selected} rows={review.lists.get(selected) ?? []} record={watchlistOutstanding(entry)} truncated={review.truncated} {checked} {brandNames} {focusedDomain}
      disabled={Boolean(entry.membershipRecovery)} onreview={async shown => onreviewed(await saveWatchlistReviews(selected, shown))} onreschedule={reschedule} onreason={row => void reasons?.edit(row.domain, row.brandProfileId)} onhistory={domain => void showHistory(domain)} />
  </div>
  <WatchlistDomainMetadata bind:this={reasons} name={selected} {entry} {brandNames} onrefresh={refresh} />
  <MonitoringPlan name={selected} {entry} />
  <section id="watchlist-history" class="history card" aria-labelledby="watchlist-history-title" aria-busy={!historyEntry} tabindex="-1">
    <header class="section-head">
      <div>
        <p class="eyebrow">History</p>
        <h2 id="watchlist-history-title">{selected}</h2>
        <p>{entry.history.length} retained watchlist check{entry.history.length === 1 ? '' : 's'} · {entry.results.length} current domain{entry.results.length === 1 ? '' : 's'}</p>
      </div>
      <div class="toolbar">
        {#if !focusedDomain}<button class={['btn', { active: changedOnly }]} aria-pressed={changedOnly} onclick={() => setChangedOnly(!changedOnly)}>Material changes only</button>{/if}
        <button class="btn" onclick={() => setSelected('')}>Close</button>
      </div>
    </header>

    <div class="history-focus">
      <label for="watchlist-history-domain">History focus</label>
      <select id="watchlist-history-domain" bind:value={() => focusedDomain, setFocusedDomain}>
        <option value="">All domains</option>
        {#each domainOptions.domains as domain}<option value={domain}>{domain}</option>{/each}
      </select>
      <p>Choose a domain to group its retained material changes by evidence category.</p>
      {#if domainOptions.omittedDomains}<p class="partial">{domainOptions.omittedDomains} older domain option{domainOptions.omittedDomains === 1 ? '' : 's'} omitted to keep this control bounded.</p>{/if}
    </div>

    {#if domainHistory}
      <section class="domain-history" aria-labelledby="domain-history-heading">
        <header class="domain-head">
          <div>
            <p class="eyebrow">Domain evidence history</p>
            <h3 id="domain-history-heading" tabindex="-1">{domainHistory.domain}</h3>
          </div>
          <button class="btn small" onclick={() => openCase(domainHistory.domain)}>Open case</button>
        </header>

        <dl class="history-summary">
          <div><dt>Retained watchlist window</dt><dd>{#if domainHistory.watchlistFirstCheckedAt && domainHistory.watchlistLastCheckedAt}{formatDate(domainHistory.watchlistFirstCheckedAt)} to {formatDate(domainHistory.watchlistLastCheckedAt)}{:else if domainHistory.watchlistFirstCheckedAt}From {formatDate(domainHistory.watchlistFirstCheckedAt)}; end time unknown{:else if domainHistory.watchlistLastCheckedAt}Start time unknown; to {formatDate(domainHistory.watchlistLastCheckedAt)}{:else}Times unknown{/if}</dd></div>
          <div><dt>Watchlist checks</dt><dd>{domainHistory.retainedWatchlistChecks}</dd></div>
          <div><dt>Material changes</dt><dd>{domainHistory.materialChangeCount}</dd></div>
          <div><dt>Scan modes</dt><dd>{domainHistory.scanModes.join(', ') || 'None retained'}</dd></div>
          {#if currentDomainEvidence}<div><dt>Latest web collection</dt><dd>Page: {currentDomainEvidence.webCollectionQuality?.page.replaceAll('_',' ') ?? 'unknown'} · Favicon: {currentDomainEvidence.webCollectionQuality?.favicon.replaceAll('_',' ') ?? 'unknown'}</dd></div>{/if}
        </dl>

        <p class="coverage-note">The window describes retained checks for the watchlist. It does not prove this domain was included in every check, or that unrecorded fields stayed unchanged.</p>
        {#if domainHistory.omittedChanges}<p class="partial">This watchlist omitted {domainHistory.omittedChanges} additional change{domainHistory.omittedChanges === 1 ? '' : 's'} across retained checks. They cannot be attributed reliably to this domain, so this view may be incomplete.</p>{/if}

        {#if domainHistory.events.length}
          <MonitorDomainTimeline events={domainHistory.events} {formatDate} />
          <div class="domain-events">
            {#each [...domainHistory.events].reverse() as event}
              <article>
                <div class="event-head"><EvidenceTimestamp value={event.observedAt ?? event.checkedAt} unavailable="Time unknown" copyable={false} /><span>{event.mode} scan</span>{#if !event.observedAt && event.checkedAt}<small>Time of the list’s check; this domain’s own time was not recorded</small>{/if}</div>
                {#each event.groups as group}
                  <section class="change-group" aria-label={`${group.label} changes`}>
                    <h4>{group.label}</h4>
                    <ul>{#each group.changes as change}<li class={change.tone}><span>{watchlistFieldLabel(change.field)}</span><small>{formatWatchlistValue(change.field, change.before)} → {formatWatchlistValue(change.field, change.after)}</small></li>{/each}</ul>
                  </section>
                {/each}
              </article>
            {/each}
          </div>
        {:else}
          <div class="domain-empty"><h4>No retained material changes</h4><p>No material change for this domain appears in the retained watchlist history.</p></div>
        {/if}
      </section>
    {:else}
      <div class="events">{#each shownChecks as { event, key } (key)}<article><div class="event-head"><EvidenceTimestamp value={event.checkedAt} unavailable="Time unknown" copyable={false} /><span>{event.mode} scan</span><strong class={{ changed: event.changeCount > 0 }}>{event.changeCount} change{event.changeCount === 1 ? '' : 's'}</strong><small>{event.conclusiveCount}/{event.resultCount} conclusive</small></div>{#if event.changes.length}<WatchlistCheckChanges changes={event.changes} check={event.checkedAt ? `check of ${formatDate(event.checkedAt)}` : 'check without a time'} />{:else if event.changeCount===0&&event.omittedChanges===0}<p class="no-change">No comparable material changes recorded.</p>{:else}<p class="no-change">Changes were reported, but no individual change details are retained.</p>{/if}{#if event.webComparisonLimitedCount}<p class="no-change">Web comparison was limited for {event.webComparisonLimitedCount} domain{event.webComparisonLimitedCount===1?'':'s'} by incomplete or unknown page or favicon collection.</p>{/if}{#if event.omittedChanges}<p class="no-change">{event.omittedChanges} change detail{event.omittedChanges===1?' was':'s were'} omitted from the retained history.</p>{/if}</article>{/each}</div>
    {/if}
  </section>
{/if}

<style>
  .message{color:var(--accent);font-size:var(--text-sm)}
  .wl-toolbar{margin:0 0 var(--space-3)}
  .top-actions .danger{margin-inline-start:auto}
  .watchlists,.history,.recovery,.awaiting{padding:var(--card-pad)}
  .awaiting{margin-top:16px}
  .watchlists table{min-width:50rem;table-layout:fixed}
  .watchlists th,.watchlists td{overflow-wrap:anywhere}
  .watchlists th:last-child{width:30%}
  .scroll-hint{display:none;color:var(--muted);font-size:var(--text-xs);margin:0 0 10px}
  .changed{color:var(--danger);font-weight:700}
  .history{margin-top:16px;scroll-margin-top:76px}
  #domain-history-heading{scroll-margin-top:76px}
  .history h2{margin:0}
  .history h3,.history h4{margin:0}
  .history .section-head p:not(.eyebrow){margin:5px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .history-focus{display:grid;grid-template-columns:minmax(220px,360px) minmax(0,1fr);gap:5px 14px;align-items:end;margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .history-focus label{font:600 var(--text-xs) var(--mono)}
  .history-focus select{grid-row:2;min-width:0;width:100%}
  .history-focus p{grid-column:2;grid-row:2;margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .history-focus .partial{grid-column:1/-1;grid-row:auto}
  .events{display:grid;gap:10px;margin-top:18px}
  .events article{min-width:0;padding:15px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .event-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .event-head span,.event-head strong{padding:4px 9px;border:1px solid var(--border);border-radius:99px;font:600 var(--text-2xs) var(--mono);text-transform:capitalize}
  .event-head strong.changed{border-color:rgb(var(--danger-rgb) / .4)}
  .event-head :global(.evidence-timestamp){font-size:var(--text-xs)}
  .event-head small{margin-left:auto;color:var(--muted);font-size:var(--text-2xs)}
  .no-change{color:var(--muted);font-size:var(--text-xs)}
  .domain-history{min-width:0;margin-top:14px}
  .domain-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0}
  .domain-head h3{overflow-wrap:anywhere}
  .history-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0}
  .history-summary div{min-width:0;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .history-summary dt{color:var(--muted);font:600 var(--text-2xs) var(--mono);text-transform:uppercase;letter-spacing:.04em}
  .history-summary dd{margin:5px 0 0;font-size:var(--text-xs);overflow-wrap:anywhere}
  .coverage-note,.partial{margin:12px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .partial{color:var(--amber)}
  .domain-events{display:grid;gap:10px;margin-top:16px}
  .domain-events>article{padding:15px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .change-group{margin-top:13px}
  .change-group h4{font-size:var(--text-sm)}
  .change-group ul{display:grid;gap:6px;margin:8px 0 0;padding:0;list-style:none}
  .change-group li{display:grid;grid-template-columns:minmax(140px,180px) minmax(0,1fr);gap:10px;padding:8px 10px;border-left:3px solid var(--border);font-size:var(--text-xs)}
  .change-group li.danger{border-color:var(--danger)}
  .change-group li.warn{border-color:var(--amber)}
  .change-group li.good{border-color:var(--accent2)}
  .change-group li span,.change-group li small{overflow-wrap:anywhere}
  .change-group li small{color:var(--muted);font-size:var(--text-xs)}
  .domain-empty{margin-top:16px;padding:16px;border:1px dashed var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .domain-empty p{margin:7px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  @media(max-width:800px){
    .scroll-hint{display:block}
    .history .section-head{display:block}
    .history .section-head .toolbar{margin-top:12px}
    .table-wrap{margin-inline:calc(-1 * var(--card-pad));padding-inline:var(--card-pad)}
    .event-head small{width:100%;margin:0}
    .history-focus{grid-template-columns:1fr}
    .history-focus select,.history-focus p{grid-column:1;grid-row:auto}
    .domain-head{align-items:flex-start;flex-direction:column}
    .history-summary{grid-template-columns:repeat(2,minmax(0,1fr))}
    .change-group li{grid-template-columns:1fr}
  }
  @media(max-width:420px){
    .history-summary{grid-template-columns:1fr}
  }
</style>
