<script lang="ts">
  import ObservationMenu from './ObservationMenu.svelte';
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { tick } from 'svelte';
  import Pagination from '#lib/components/Pagination.svelte';
  import EvidenceTimestamp from '#lib/components/EvidenceTimestamp.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import MonitorDomainTimeline from '#lib/components/MonitorDomainTimeline.svelte';
  import OutstandingChanges from '#lib/components/OutstandingChanges.svelte';
  import WatchlistDomainMetadata from '#lib/components/WatchlistDomainMetadata.svelte';
  import WatchlistCheck from '#lib/components/WatchlistCheck.svelte';
  import WatchlistDomainChooser from '#lib/components/WatchlistDomainChooser.svelte';
  import WatchlistRegistrationCoverage from './WatchlistRegistrationCoverage.svelte';
  import type { CaseCoverageSource } from '#lib/analysis/watchlist-evidence-coverage.ts';
  import WatchlistManagement from '#lib/components/WatchlistManagement.svelte';
  import WatchlistSummary from '#lib/components/WatchlistSummary.svelte';
  import MonitoringPlan from '#lib/components/MonitoringPlan.svelte';
  import type { WatchBrandNames } from '#lib/analysis/watchlist-context-labels.ts';
  import type { WaitingWatchlistRow, WaitingWatchlistRows } from '#lib/analysis/watchlist-review-rows.ts';
  import { afterPaint } from '#lib/after-paint.ts';
  import { sameData } from '#lib/same-data.ts';
  import { formatWatchlistValue, watchlistChangeLabel, watchlistOutstanding } from '../../../../packages/workspace/watchlist-history.mts';
  import {
    projectWatchlistDomainHistory,
    saveWatchlistReviews,
    updateWatchContexts,
    watchlistHistoryDomains,
    type WatchlistEntry,
    type MeasuredWatchlists,
    type Watchlists,
  } from '#lib/watchlists.ts';
  import type { WatchlistStorageReview } from '../../../../packages/workspace/watchlist-storage-review.mts';

  let {
    watchlists,
    caseCoverage,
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
    brandNames,
    review,
    onreviewed,
    linked,
    comparison = '',
  }: {
    watchlists: Watchlists;
    caseCoverage: CaseCoverageSource;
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
    downloadWatchlists: (withoutHistory?: boolean) => void | Promise<void>;
    importFile: (event: Event) => void | Promise<void>;
    clearAll: () => void | Promise<void>;
    rescan: (name: string, domains?: string[]) => void | Promise<void>;
    remove: (name: string) => void | Promise<void>;
    openCase: (domain: string) => void;
    formatDate: (value: string | null) => string;
    brandNames: WatchBrandNames;
    /** What waits in exactly these lists, with the decisions of the review inbox once they could be read. */
    review: WaitingWatchlistRows;
    onreviewed: (saved: MeasuredWatchlists) => void;
    /** A link opened this list and leads to one of its parts, so the whole list is drawn before that part gets the focus. */
    linked: boolean;
    /** The shared change that the link names. */
    comparison?: string;
  } = $props();

  const PAGE_SIZE=25;
  let page=$state(1);
  let reasons=$state<WatchlistDomainMetadata>();
  const pageCount=$derived(Math.max(1,Math.ceil(names.length/PAGE_SIZE)));
  const currentPage=$derived(Math.min(page,pageCount));
  const pagedNames=$derived(names.slice((currentPage-1)*PAGE_SIZE,currentPage*PAGE_SIZE));
  // The first waiting changes of a list are drawn at once. Its history and saved reasons follow in frames of their own. After that
  // the history always shows the same entry as the rest of the page. A save that leaves its rows and checks as they were does not
  // draw them again.
  const HISTORY_PARTS=['results','baseline','history','domainMetadata','membershipRecovery'] as const;
  let kept:Readonly<{name:string;entry:WatchlistEntry}>|null=null;
  const saved=$derived.by(()=>{
    const previous=kept,next=savedEntry;
    if(!next)return kept=null;
    return previous?.name===selected&&HISTORY_PARTS.every(part=>sameData(previous.entry[part],next[part]))?previous:kept={name:selected,entry:next};
  });
  let historyOf=$state(''),reasonsOf=$state('');
  $effect(()=>{
    const name=saved?.name??'';
    if(name===historyOf)return;
    return afterPaint(()=>{historyOf=name;});
  });
  $effect(()=>{
    const name=selected;
    if(name===reasonsOf)return;
    return afterPaint(()=>{reasonsOf=name;});
  });
  const historyEntry=$derived(saved&&(linked||saved.name===historyOf)?saved.entry:null);
  // A history with few changes opens in full. A longer one opens with the summary of each check.
  const SHORT_HISTORY=50;
  const shortHistory=$derived((historyEntry?.history.reduce((total,event)=>total+event.changes.length,0)??0)<=SHORT_HISTORY);
  const domainOptions=$derived(historyEntry?watchlistHistoryDomains(historyEntry):{domains:focusedDomain?[focusedDomain]:[],omittedDomains:0});
  const checks=$derived.by(()=>{
    const times=new Map<string,number>();
    return(historyEntry?.history??[]).map(event=>{
      const time=event.checkedAt??'',place=(times.get(time)??0)+1;
      times.set(time,place);
      return{event,key:JSON.stringify([selected,time,place])};
    }).reverse();
  });
  import {watchlistCheckCoverage,checkCoverageComplete,registrationCoverageText,webCoverageText,omittedCheckDetails} from '../../../../packages/workspace/watchlist-check-coverage.mts';
  let pair=$state<string[]>([]);
  $effect(()=>{historyEntry;pair=[]});
  const chosenChecks=$derived(pair.flatMap(key=>checks.filter(c=>c.key===key)));
  const completeCheck=$derived(checks.find(c=>checkCoverageComplete(watchlistCheckCoverage(c.event))));
  const shownChecks=$derived(checks.filter(({event})=>!changedOnly||event.changeCount>0));
  const domainHistory=$derived(focusedDomain?projectWatchlistDomainHistory(entry,focusedDomain):null);
  const currentDomainEvidence=$derived(entry?.results.find(record=>record.domain===focusedDomain));
  // The page passes all of its values again when any one of them changes.
  const savedEntry=$derived(entry);
  let managing=$state(false),storageReview=$state.raw<WatchlistStorageReview|null>(null);
  // What the reader asked to see of the open list. Its history leads when that was asked for, and the waiting changes then take one line.
  let asked=$state.raw<Readonly<{name:string;part:'changes'|'history'}>>({name:'',part:'changes'});
  const waiting=$derived(review.lists.get(selected)??[]);
  const short=$derived(!linked&&asked.name===selected&&asked.part==='history'&&waiting.length>0);
  async function openList(name:string,part:'changes'|'history'){
    setSelected(name);
    setChangedOnly(false);
    asked={name,part};
    await tick();
    document.getElementById(part==='changes'?'watch-review-title':'watchlist-history')?.focus();
  }
  async function closeList(){
    const place=pagedNames.indexOf(selected);
    setSelected('');
    await tick();
    document.getElementById(`watchlist-${place}-history`)?.focus();
  }
  const checked=$derived(new Map(entry?.results.map(row=>[row.domain,row])));
  async function reschedule(row:WaitingWatchlistRow,reviewDueAt:string|null){
    if(!row.context)throw new Error('This domain has no saved watch context. Nothing was changed.');
    onreviewed(await updateWatchContexts(watchlists,row.name,[{domain:row.domain,expected:row.context,input:{...row.context,reviewDueAt}}]));
  }
  // Everything above the history is drawn in full before a domain's history is shown there, so nothing moves it afterwards.
  let placing=$state(false);
  const whole=$derived(linked||placing);
  async function showDomain(domain:string){
    placing=true;
    setFocusedDomain(domain);
    reasonsOf=selected;
    await tick();
    placing=false;
  }
  async function showHistory(domain:string){
    await showDomain(domain);
    document.getElementById('domain-history-heading')?.focus();
  }
  async function editReason(row:WaitingWatchlistRow){
    reasonsOf=selected;
    await tick();
    await reasons?.edit(row.domain,row.brandProfileId);
  }
  function setPage(value:number){page=Math.min(pageCount,Math.max(1,Math.trunc(value)));}
  $effect(()=>{if(page>pageCount)page=pageCount;});
</script>

<div class="monitor-desk">
{#if names.length}
  {#key watchlists}
    <WatchlistRegistrationCoverage {watchlists} {caseCoverage} {refreshing} {formatDate} {rescan} inspect={(name, domain) => {
      setSelected(name);
      setChangedOnly(false);
      asked = { name, part: 'history' };
      void showHistory(domain);
    }} />
  {/key}
{/if}
<div class={{inspecting:!!entry}}>
<div class="list-column">
{#if names.length}
  <WatchlistManagement {watchlists} {names} {storage} {refreshing} {message} bind:open={managing} bind:review={storageReview} {downloadWatchlists} {importFile} {clearAll} {remove} />
  <ul class="lists" aria-label="Saved watchlists">
    {#each pagedNames as name, index (name)}
      {const item = $derived(watchlists[name])}
      {#if item}<WatchlistSummary id="watchlist-{index}" {name} entry={item} rows={review.lists.get(name) ?? []} truncated={review.truncated} detail={storageReview?.detail.get(name)}
        current={name === selected} only={names.length === 1} {formatDate} open={part => void openList(name, part)} rescan={() => rescan(name)} />{/if}
    {/each}
  </ul>
  <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Watchlist pages" />
{:else}
  {#if message}<p class="message" role="status" aria-live="polite">{message}</p>{/if}
  <section class="empty-state card"><InvestigationSketch scene="timeline" /><h2>No watchlists saved</h2><p>Add reviewed Brand candidates without collection, or save observed Bulk results to begin an evidence timeline.</p><div class="toolbar"><a id="empty-watchlist-open-bulk" class="primary" href="/bulk">Open Bulk <IntelligenceIcon name="arrow-right" size={16} /></a><label class="btn file-btn">Import JSON<input id="watchlist-import" type="file" accept="application/json,.json" onchange={importFile}></label><a href="/demo#demo-workspace">Try the fictional walkthrough</a></div></section>
{/if}

</div>
{#if entry}
  <div class="inspector">
  {#if entry.membershipRecovery}
    <section class="card recovery" aria-label="Watchlist membership recovery">
      <h2>{selected}: preserved for recovery</h2>
      <p>This older snapshot contains more than 2,000 distinct domains across its observations and membership records. Scanning and editing are paused; no domains or Brand contexts have been discarded.</p>
      <p>Review the retained history and contexts below, then export JSON before creating a separate watchlist with your selected domains. The original stays preserved until you explicitly delete it.</p>
      <p>{entry.domainMetadata.length} membership records · {entry.results.length} current {entry.results.length === 1 ? 'observation' : 'observations'} · 0 active scan targets.</p>
      <button class="btn" onclick={() => downloadWatchlists()}>Export preserved watchlists</button>
    </section>
  {/if}
  <div class="awaiting card">
    <OutstandingChanges id="watch-review" name={selected} rows={waiting} {entry} {comparison} {short} onopen={() => void openList(selected, 'changes')} record={watchlistOutstanding(entry)} truncated={review.truncated} {checked} {brandNames} {focusedDomain} {whole}
      disabled={Boolean(entry.membershipRecovery)} onreview={async shown => onreviewed(await saveWatchlistReviews(watchlists, selected, shown))} onreschedule={reschedule} onreason={row => void editReason(row)} onhistory={domain => void showHistory(domain)} />
  </div>
  <section id="watchlist-history" class="history card" aria-labelledby="watchlist-history-title" aria-busy={!historyEntry} tabindex="-1">
    <header class="section-head">
      <div>
        <h2 id="watchlist-history-title">History of {selected}</h2>
        <p>{entry.history.length} retained watchlist check{entry.history.length === 1 ? '' : 's'} · {entry.results.length} current domain{entry.results.length === 1 ? '' : 's'}</p>
      </div>
      <div class="toolbar">
        {#if !focusedDomain}<button class={['btn', { active: changedOnly }]} aria-pressed={changedOnly} onclick={() => setChangedOnly(!changedOnly)}>Material changes only</button>{/if}
        <button class="btn" onclick={() => void closeList()}>Close</button>
      </div>
    </header>

    {#if !focusedDomain&&checks.length}
      <div class="check-strip" role="group" aria-label="Recent coverage"><strong>Coverage</strong>
      {#each checks.slice(0,16).reverse() as c}
        {const coverage=$derived(watchlistCheckCoverage(c.event))}
        {const state=$derived(coverage.registrationInconsistent||coverage.webInconsistent?'Inconsistent':
          !coverage.domains?'No results':!coverage.conclusive?'No conclusive registration':
          checkCoverageComplete(coverage)?'Full':coverage.webLimited===null&&coverage.webCollected&&!coverage.inconclusive?'Unknown':'Limited')}
        {const label=$derived(state+' · '+c.event.mode+' · '+formatDate(c.event.checkedAt)+' · Registration: '+registrationCoverageText(coverage)+' · Web: '+webCoverageText(coverage))}
        <button type="button" aria-label={label} title={label} aria-pressed={pair.includes(c.key)} disabled={pair.length>=2&&!pair.includes(c.key)}
          onclick={()=>pair=pair.includes(c.key)?pair.filter(k=>k!==c.key):[...pair,c.key]}>
          {state}
        </button>
      {/each}
      </div>
      {#if checks.length>1}
        <div class="check-choices">
        {#each [0,1] as i}
          <label>Check {i+1}<select value={pair[i]??''} onchange={e=>{const next=[...pair];next[i]=e.currentTarget.value;pair=next.filter(Boolean)}}>
            <option value="">Select</option>
            {#each checks as check,index}<option disabled={pair[1-i]===check.key} value={check.key}>{checks.length-index} · {formatDate(check.event.checkedAt)}</option>{/each}
          </select></label>
        {/each}
        {#if completeCheck&&checks[0]!==completeCheck}<button class="text-link" onclick={()=>pair=[completeCheck!.key,checks[0]!.key]}>Latest vs last complete</button>{/if}
        {#if pair.length}<button class="text-link" onclick={()=>pair=[]}>Clear comparison</button>{/if}
        </div>
      {/if}
      {#if chosenChecks.length}
        <div class="check-pair">
          {#each chosenChecks as c}
            {const cov=$derived(watchlistCheckCoverage(c.event))}
            <article><strong>Check {pair.indexOf(c.key)+1} · {c.event.mode}</strong>
            <p>{formatDate(c.event.checkedAt)}</p>
            <p>Registration: {registrationCoverageText(cov)}</p><p>Web: {webCoverageText(cov)}</p>
            <p>{c.event.changeCount} changes · {omittedCheckDetails(c.event)} details omitted</p>
            {#each [...new Set(c.event.changes.map(c=>c.domain))].slice(0,8) as d}
              <button class="text-link" onclick={()=>showHistory(d)}>{d}</button>
            {/each}
            </article>
          {/each}
        </div>
        <small>Counts apply to each check’s own membership and mode.</small>
      {/if}
    {/if}
    {#key selected}<WatchlistDomainChooser domains={domainOptions.domains} omitted={domainOptions.omittedDomains} chosen={focusedDomain} choose={domain => void showDomain(domain)} />{/key}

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
                  <div class="change-group" role="group" aria-label={`${group.label} changes`}>
                    <h4>{group.label}</h4>
                    <ul>{#each group.changes as change}<li class={change.tone}><span>{watchlistChangeLabel(change)}</span><small>{formatWatchlistValue(change.field, change.before)} → {formatWatchlistValue(change.field, change.after)}</small>
                    <ObservationMenu lookup item={{tool:'Monitor',target:domainHistory.domain,subject:domainHistory.domain,field:watchlistChangeLabel(change),source:'Retained watchlist change',value:formatWatchlistValue(change.field,change.after),time:event.observedAt ?? null,note:group.label}}/>
                  </li>{/each}</ul>
                  </div>
                {/each}
              </article>
            {/each}
          </div>
        {:else}
          <div class="domain-empty"><h4>No retained material changes</h4><p>No material change for this domain appears in the retained watchlist history.</p></div>
        {/if}
      </section>
    {:else}
      <div class="events">{#each shownChecks as { event, key } (key)}<WatchlistCheck {event} expanded={shortHistory} {formatDate} />{/each}</div>
    {/if}
  </section>
  {#if linked || reasonsOf === selected}<WatchlistDomainMetadata bind:this={reasons} {watchlists} name={selected} {entry} {brandNames} onsaved={onreviewed} {whole} />{/if}
  {#key selected}<MonitoringPlan name={selected} {entry} lists={watchlists} />{/key}
  </div>
{/if}
</div>
</div>

<style>
  .monitor-desk{container:monitor-desk/inline-size}
  .lists{container:monitored/inline-size}
  .list-column,.inspector{min-width:0}
  @container monitor-desk (min-width:68rem) {
    .inspecting{display:grid;grid-template-columns:minmax(325px,31%) minmax(0,1fr);gap:20px;align-items:start}
    .inspecting>.list-column{position:sticky;top:calc(var(--console-toolbar-height) + 12px);max-height:calc(100dvh - var(--console-toolbar-height) - 28px);overflow:auto;scrollbar-gutter:stable;padding:2px 8px 12px 0}
    .inspector>.awaiting{margin-top:0}
  }
  .message{color:var(--accent);font-size:var(--text-sm)}
  .lists{display:grid;gap:12px;margin:12px 0 0;padding:0;list-style:none}
  .history,.recovery,.awaiting{padding:var(--card-pad)}
  .recovery,.awaiting{margin-top:16px}
  .history{margin-top:16px;scroll-margin-top:76px}
  #domain-history-heading{scroll-margin-top:76px}
  .history h2{margin:0}
  .history h3,.history h4{margin:0}
  .history .section-head p{margin:5px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .events{display:grid;gap:10px;margin-top:18px}
  .event-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .event-head span{padding:4px 9px;border:1px solid var(--border);border-radius:99px;font:600 var(--text-2xs) var(--mono);text-transform:capitalize}
  .event-head :global(.evidence-timestamp){font-size:var(--text-xs)}
  .event-head small{margin-left:auto;color:var(--muted);font-size:var(--text-2xs)}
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
    .history .section-head{display:block}
    .history .section-head .toolbar{margin-top:12px}
    .event-head small{width:100%;margin:0}
    .domain-head{align-items:flex-start;flex-direction:column}
    .history-summary{grid-template-columns:repeat(2,minmax(0,1fr))}
    .change-group li{grid-template-columns:1fr}
  }
  @media(max-width:420px){
    .history-summary{grid-template-columns:1fr}
  }
  .check-strip,.check-choices,.check-pair{display:flex;gap:6px;min-width:0;flex-wrap:wrap;margin-block:10px;align-items:center}
  .check-strip strong{font-size:.88rem;margin-inline-end:5px}
  .check-strip button{background:var(--panel-raised);color:var(--text);border:1px solid var(--border);font-size:.82rem;min-height:34px;cursor:pointer;border-radius:4px}
  .check-strip button[aria-pressed=true]{background:var(--selection-surface);border-color:var(--interface-accent)}
  .check-choices label,.check-pair article{flex:1 1 15rem;min-width:0;max-width:100%;font-size:.88rem}
  .check-choices select{width:100%;font-size:0.875rem;font-variant-numeric:tabular-nums}
  .check-pair{align-items:stretch}
  .check-pair article{padding:12px;background:var(--panel-raised);border-radius:8px;overflow-wrap:anywhere}
  .check-pair p{margin:3px 0}
  .check-pair button{margin-right:9px}
</style>
