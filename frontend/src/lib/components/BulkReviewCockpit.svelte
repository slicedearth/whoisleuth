<script lang="ts">
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import { describeBulkSourceCoverage } from '#lib/analysis/bulk-source-coverage.ts';
  import { officialRegistryLookupFor } from '#lib/analysis/registry-support.ts';
  import BulkRiskSummary from '#lib/components/BulkRiskSummary.svelte';
  import CasePicker from './CasePicker.svelte';
  import AnalystWorkbench from './AnalystWorkbench.svelte';
  import { activateRetainedControl, openRetainedPeek } from '#lib/controllers/retained-peek-key.ts';
  import Pagination from './Pagination.svelte';
  import { casesInGroup } from '../../../../packages/cases/case-selection.mts';
  import CasePriorSightings from './CasePriorSightings.svelte';
  import type { CaseRecord } from '#lib/analysis/case-model.ts';
  import {
    nextBulkReviewIndex,
    type BulkReviewCockpitRow,
  } from '#lib/analysis/bulk-review-cockpit.ts';
  import type { BulkRetryPlan } from '#lib/analysis/bulk-retry-plan.ts';

  import ObservationMenu from './ObservationMenu.svelte';
  let {
    queue: settings, rows: originalRows,
    caseRecords = [],
    caseGroups,
    selectIncident,
    retryPlan,
    retryWithheld,
    retryStatus,
    setReviewState,
    toggleSaved,
    trackCase,
    caseOptions,
    setDisposition,
    watchlistName,
    setWatchlistName,
    saveToWatchlist,
    actionStatus,
    inspectDomain,
    executeRetry,
    profileContextLoading,
    shortlistAvailable = true,
    caseAvailable = true,
    reviewAvailable = true,
  }: {
    queue: {domain:string|null;advance:boolean;progress:boolean};
    rows: BulkReviewCockpitRow[];
    caseRecords?: CaseRecord[];
    /** The page's one exact-domain grouping of the same Case snapshot. */
    caseGroups: ReadonlyMap<string, readonly CaseRecord[]>;
    selectIncident: (domain: string, id: string) => boolean;
    retryPlan: BulkRetryPlan | null;
    /** Why no retry is planned, when `retryPlan` is null. */
    retryWithheld: string;
    retryStatus: string;
    setReviewState: (resultIndex: number, state: string) => Promise<void>;
    toggleSaved: (resultIndex: number) => void;
    trackCase: (resultIndex: number) => void | Promise<void>;
    caseOptions: readonly { value: string; label: string }[];
    setDisposition: (resultIndex: number, value: string) => Promise<void>;
    watchlistName: string;
    setWatchlistName: (value: string) => void;
    saveToWatchlist: (resultIndex: number) => void | Promise<void>;
    actionStatus: string;
    inspectDomain: (resultIndex: number) => void | Promise<void>;
    executeRetry: () => void | Promise<void>;
    profileContextLoading: boolean;
    shortlistAvailable?: boolean;
    caseAvailable?: boolean;
    reviewAvailable?: boolean;
  } = $props();

  let enabled = $state(false);
  let cockpit: HTMLElement;
  let focusedDomain = $state<string | null>(null);
  let busy = $state(false);
  let touch: Touch | undefined;
  async function finish(state: 'reviewed'|'deferred') {
    const row = current;
    if (!row || busy) return;
    const destination = rows[nextBulkReviewIndex(rows, cursor, 1)]?.domain;
    busy = true;
    try {
      await setReviewState(row.resultIndex, state);
      if (settings.advance && focusedDomain === row.domain && destination && destination !== row.domain &&
          rows.find(entry=>entry.domain===row.domain)?.reviewState === state && rows.some(entry=>entry.domain===destination)) {
        focusedDomain = destination;
        queuePage = Math.floor(rows.findIndex(entry=>entry.domain===destination)/25)+1;
      }
    } finally { busy = false; }
  }
  function swipe(event: TouchEvent) {
    const end = event.changedTouches[0];
    if (touch && end && !busy && canMove && !event.touches.length && touch.identifier===end.identifier) {
      const dx = touch.clientX - end.clientX;
      if (Math.abs(dx)>75 && Math.abs(touch.clientY-end.clientY)<36) move(dx>0?1:-1);
    }
    touch = undefined;
  }
  let prioritise=$state(false);
  const settled = (row:BulkReviewCockpitRow) => row.reviewState === 'reviewed' || row.reviewState === 'deferred';
  const rows = $derived(prioritise
    ? [...originalRows].sort((a,b) => Number(settled(a)) - Number(settled(b)))
    : originalRows);
  let inspectionOpen = $state(true), queuePage = $state(1);
  const queuePages = $derived(Math.max(1, Math.ceil(rows.length / 25)));
  const currentQueuePage = $derived(Math.min(queuePage, queuePages));
  const queueRows = $derived(rows.slice((currentQueuePage - 1) * 25, currentQueuePage * 25));
  const current = $derived(rows.find(row => row.domain === focusedDomain) ?? null);
  const cursor = $derived(current ? rows.indexOf(current) : -1);
  const currentCases = $derived(current ? casesInGroup(caseGroups, current.domain) : []);
  const officialLookupUrl = $derived(current ? officialRegistryLookupFor(current.domain) : null);
  const unresolved = $derived(reviewAvailable?rows.filter(row => !settled(row)).length:0);
  const canMove = $derived(rows.length > 1 && nextBulkReviewIndex(rows, cursor, 1) !== cursor);

  $effect(() => {
    if (!rows.length) focusedDomain = null;
    else if (focusedDomain === null) {
      focusedDomain = rows.find(entry=>entry.domain===settings.domain)?.domain ?? rows[0]!.domain;
      queuePage = Math.floor(rows.findIndex(entry=>entry.domain===focusedDomain)/25)+1;
    }
    else if (!current) inspectionOpen = false;
  });

  $effect(()=>{ if(current) settings.domain = current.domain; });
  function move(direction: -1 | 1): void {
    const next = nextBulkReviewIndex(rows, cursor, direction);
    if (next >= 0 && rows[next]) { focusedDomain = rows[next]!.domain; queuePage = Math.floor(next / 25) + 1; inspectionOpen = true; }
  }

  function editableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    if (target.closest('input, select, textarea, a, summary, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="tab"]')) return true;
    const control = target.closest('button, [role="button"]');
    return Boolean(control && (!cockpit?.contains(control) || control.matches(':disabled, [aria-disabled="true"]')));
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (!enabled || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || event.isComposing || event.repeat || event.defaultPrevented || event.getModifierState('AltGraph')
      || editableTarget(event.target) || !current) return;
    if (event.code === 'ArrowRight' && canMove) move(1);
    else if (event.code === 'ArrowLeft' && canMove) move(-1);
    else if (!inspectionOpen) return;
    else if (event.code === 'KeyR' && reviewAvailable) void finish('reviewed');
    else if (event.code === 'KeyD' && reviewAvailable) void finish('deferred');
    else if (event.code === 'KeyS' && shortlistAvailable) toggleSaved(current.resultIndex);
    else if (event.code === 'KeyI') void inspectDomain(current.resultIndex);
    else return;
    event.preventDefault();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<section bind:this={cockpit} class="cockpit card" aria-labelledby="review-cockpit-title">
  <h2 class="sr-only" id="review-cockpit-title">Review one result</h2>

  <AnalystWorkbench label="Bulk result review" selected={inspectionOpen && current ? String(current.resultIndex) : null} detailTitle="Retained result" onclose={() => inspectionOpen = false}>
    {#snippet queue()}
      <label class="wide-action"><input type="checkbox" bind:checked={prioritise} onchange={()=>queuePage=1}/> Unresolved first</label>
        <ol class="result-queue">
        {#each queueRows as row (row.resultIndex)}
          <li class={{ inspected: inspectionOpen && current?.resultIndex === row.resultIndex }}>
            <button class="queue-choice" type="button" aria-describedby={`queue-state-${row.resultIndex}`} aria-label={`Inspect retained ${row.domain}`} aria-pressed={inspectionOpen && current?.resultIndex === row.resultIndex} aria-keyshortcuts="P" title="Preview retained evidence: P while this button is focused" onclick={event => activateRetainedControl(event.currentTarget, () => { focusedDomain = row.domain; inspectionOpen = true; })} onkeydown={event => openRetainedPeek(event, () => { focusedDomain = row.domain; inspectionOpen = true; })}>
              <strong>{row.domain}</strong>
            </button>
            <span id={`queue-state-${row.resultIndex}`}>{tokenLabel(row.availability)} · {reviewAvailable ? tokenLabel(row.reviewState) : 'Review state unavailable'}</span>
          </li>
        {/each}
      </ol>
      <Pagination currentPage={currentQueuePage} pageCount={queuePages} setPage={value => queuePage = value} ariaLabel="Bulk review queue pages" />
    {/snippet}
    {#snippet children()}
    {#if current}
    <div class="review-progress"><strong>{cursor + 1} of {rows.length}</strong><span>{reviewAvailable ? `${unresolved} unresolved` : 'Review state unavailable'}</span></div>
    {#if !shortlistAvailable || !caseAvailable || !reviewAvailable}<p class="source-warning">Some workspace actions are unavailable. Review, shortlist, and Case controls are disabled independently while result inspection remains available.</p>{/if}
    {#if settings.progress && reviewAvailable}
        <progress aria-label="Reviewed or deferred" max={rows.length} value={rows.length-unresolved}></progress>
      {/if}
      <article class="current" ontouchstart={event=>{touch=event.touches.length===1 && !(event.target instanceof Element && event.target.closest('button,a,input,select,summary')) ? event.touches[0]:undefined}} ontouchend={swipe}>
      <div class="identity">
        <div><h3 aria-live="polite">{current.domain}</h3></div>
          <ObservationMenu item={{subject:current.domain,field:'Registration',value:current.availability,source:'Availability check',
            time:current.sourceCoverage.find(item=>item.source==='availability')?.observedAt ?? null,note:current.confidence+' confidence · '+current.activity,tool:'Bulk'}}/>
        {#if reviewAvailable}<span class={`review-state state-${current.reviewState}`}>{current.reviewState}</span>{:else}<span class="review-state state-unavailable">Review unavailable</span>{/if}
      </div>
      <div class="review-controls">
        <button class="btn" type="button" disabled={busy||!reviewAvailable} aria-keyshortcuts={enabled?'Alt+D':undefined} onclick={()=>finish('deferred')}>Defer</button>
        <button class="btn primary" type="button" disabled={busy||!reviewAvailable} aria-keyshortcuts={enabled?'Alt+R':undefined} onclick={()=>finish('reviewed')}>Mark reviewed</button>
        <div class="navigation">
          <button class="btn" type="button" disabled={busy||!canMove} aria-keyshortcuts={enabled?'Alt+ArrowLeft':undefined} onclick={()=>move(-1)}>Previous unresolved</button>
          <button class="btn" type="button" disabled={busy||!canMove} aria-keyshortcuts={enabled?'Alt+ArrowRight':undefined} onclick={()=>move(1)}>Next unresolved</button>
        </div>
      </div>
      <dl>
        <div><dt>Registration</dt><dd>{current.availability} · {current.confidence} confidence</dd></div>
        <div><dt>Risk triage</dt><dd><BulkRiskSummary risk={current.riskPresentation} domain={current.domain} />{#if !current.profileContextReady}<small class="profile-limitation">Brand Profile context unevaluated. {current.profileContextLimitation}</small>{/if}</dd></div>
        <div><dt>Website</dt><dd>{current.activity}</dd></div>
        <div><dt>Registrar</dt><dd>{current.registrar}</dd></div>
        <div><dt>Source coverage</dt><dd>{current.sourceCoverage.map((item) => describeBulkSourceCoverage(current.domain, item)).join(' · ') || 'Not recorded'}</dd></div>
        {#if current.error}<div><dt>Collection error</dt><dd class="error">{current.error}</dd></div>{/if}
      </dl>
      {#if officialLookupUrl}
        <div class="manual-lookup">
          <a class="btn" href={officialLookupUrl} target="_blank" rel="noopener noreferrer">Open official registry lookup<span class="sr-only"> (opens in a new tab)</span></a>
          <span>The domain is not added to this link. Enter it on the registry site if you choose to continue.</span>
        </div>
      {/if}

      <div class="actions">
        <button class="btn" type="button" disabled={!reviewAvailable} onclick={() => setReviewState(current.resultIndex, 'reviewing')}>Mark reviewing</button>

        <button class="btn" type="button" disabled={!shortlistAvailable} aria-keyshortcuts={enabled && shortlistAvailable ? 'Alt+S' : undefined} aria-pressed={shortlistAvailable?current.shortlisted:undefined} onclick={() => toggleSaved(current.resultIndex)}>{shortlistAvailable?(current.shortlisted?'Remove shortlist':'Shortlist'):'Shortlist unavailable'}</button>
        {#if !caseAvailable}<span class="unavailable-action">Case unavailable</span>{:else if current.caseRecord}<a class="btn" href={caseWorkspaceHref(current.caseRecord.id)}>Open case</a>{:else if currentCases.length}<span>Choose an incident below.</span>{:else}<button class="btn" type="button" onclick={() => trackCase(current.resultIndex)}>Create case</button>{/if}
        <button class="btn accent" type="button" aria-keyshortcuts={enabled ? 'Alt+I' : undefined} onclick={() => inspectDomain(current.resultIndex)}>Inspect in Lookup</button>
      </div>
      {#if caseAvailable}<CasePriorSightings records={caseRecords} hostname={current.domain} />{/if}
      <div class="handoffs">
        {#if caseAvailable && (currentCases.length > 1 || (currentCases.length === 1 && !current.caseRecord))}<CasePicker id="bulk-review-incident" records={currentCases} selectedId={current.caseRecord?.id ?? ''} select={(id) => selectIncident(current!.domain, id)} />{/if}
        <label>
          <span>Case disposition</span>
          <select
            aria-label="Case disposition"
            disabled={!current.caseRecord || !caseAvailable}
            value={current.caseRecord?.disposition ?? ''}
            onchange={async ({ currentTarget }) => {
              const { resultIndex } = current;
              await setDisposition(resultIndex, currentTarget.value);
              // A refused change must not stay on screen as if it had been saved.
              if (current?.resultIndex === resultIndex) currentTarget.value = current.caseRecord?.disposition ?? '';
            }}
          >
            {#if !caseAvailable}<option value="">Case evidence unavailable</option>{:else if !current.caseRecord}<option value="">{currentCases.length ? 'Select an incident first' : 'Create a case first'}</option>{/if}
            {#each caseOptions as option}<option value={option.value}>{option.label}</option>{/each}
          </select>
          <small>{!caseAvailable?'No absent Case state is inferred while the collection is unreadable.':current.caseRecord?'Updates this selected case only.':currentCases.length?'Select an incident before recording a disposition.':'Create a case before recording a disposition.'}</small>
        </label>
        <label>
          <span>Monitor list</span>
          <input
            aria-label="Monitor list for the current row"
            maxlength="100"
            placeholder="Focused review"
            value={watchlistName}
            oninput={(event) => setWatchlistName(event.currentTarget.value)}
          >
          <small>Creates or refreshes a single-domain Watchlist. A name already used for other domains is rejected. No scan is started.</small>
        </label>
        <button class="btn" type="button" disabled={!watchlistName.trim() || !current.profileContextReady || Boolean(current.trusted)} onclick={() => saveToWatchlist(current.resultIndex)}>
          Save current to Monitor
        </button>
      </div>
      {#if current.trusted}<p class="action-note">Domains trusted by the active Brand Profile are excluded from watchlists.</p>{:else if !current.profileContextReady}<p class="action-note">Monitor actions remain unavailable because Brand Profile trust and allowlist context is inconclusive.</p>{/if}
      {#if actionStatus}<p class="action-status" role="status" aria-live="polite">{actionStatus}</p>{/if}
      {#if enabled}<p class="shortcut-note">Shortcuts: Alt + ←/→ moves between unresolved rows, Alt + R reviews, Alt + D defers, Alt + S toggles shortlist, and Alt + I opens Lookup. Shortcuts are ignored while editing controls.</p>{/if}
    </article>
  {:else}
    <p class="empty">No result matches the current view.</p>
  {/if}
    {/snippet}
  </AnalystWorkbench>
  <div class="preferences">
    <label><input type="checkbox" bind:checked={settings.advance}/> Advance after review or defer</label>
    <label><input type="checkbox" bind:checked={settings.progress}/> Show progress</label>
    <button class={['btn', { active: enabled }]} type="button" aria-pressed={enabled} onclick={() => enabled = !enabled}>{enabled ? 'Disable shortcuts' : 'Enable shortcuts'}</button>
  </div>

  <div class="freshness" data-state={retryPlan?.freshness.stale ? 'stale' : undefined}>
    <span>Local check age</span>
    <strong>{#if retryPlan}{retryPlan.freshness.current} current · {retryPlan.freshness.stale} stale · {retryPlan.freshness.unknown} unknown{:else}Not counted{/if}</strong>
  </div>

  {#if !retryPlan}
    <p class="source-warning">{retryWithheld}</p>
  {:else if retryPlan.rows.length}
    <details class="retry-plan">
      <summary>Review retry plan · {retryPlan.lookupRequests} lookup{retryPlan.lookupRequests === 1 ? '' : 's'}</summary>
      <p>This repeats the <strong>{retryPlan.mode}</strong> profile for stale, incomplete or failed rows in the current explicit selection, or the filtered view when nothing is selected.</p>
      <dl>
        <div><dt>Upstream destinations</dt><dd>{retryPlan.destinations.join(', ')}</dd></div>
        <div><dt>Targets</dt><dd><ul>
          {#each retryPlan.rows as row}
            <li>{row.domain} · {row.reasons.map(reason => reason === 'limited_source' ? `limited: ${row.limitedSources.join(', ')}` : reason).join(' · ')}</li>
          {/each}
        </ul></dd></div>
      </dl>
      <ul>{#each retryPlan.limitations as limitation}<li>{limitation}</li>{/each}</ul>
      {#if retryPlan.capped}<p class="warning">The plan is capped at the first {retryPlan.rows.length} eligible rows.</p>{/if}
      <button class="btn" type="button" disabled={profileContextLoading} onclick={executeRetry}>Run reviewed retry</button>
    </details>
  {/if}
  {#if retryStatus}<p class="retry-status" role="status">{retryStatus}</p>{/if}
</section>

<style>
  .cockpit{margin:16px 0;padding:var(--card-pad)}
  .result-queue { list-style: none; margin: 0; padding: 0; }
  .result-queue li {
    display:grid; position:relative; gap:2px; min-width:0; padding:10px 12px;
    border-bottom:1px solid var(--border); border-inline-start:3px solid transparent; overflow-wrap:anywhere;
  }
  .result-queue span {color:var(--muted);font-size:var(--text-xs)}
  .result-queue .queue-choice {
    text-align:start; min-width:0; padding:0; border:0; background:none; font:inherit;
    overflow-wrap:anywhere; white-space:normal; color:var(--text); cursor:pointer;
  }
  .queue-choice::after {content:'';position:absolute;inset:0}
  .queue-choice strong {position:relative;z-index:1}
  .result-queue li:hover {background:var(--panel-raised)}
  .result-queue li.inspected {background:var(--selection-surface);border-inline-start-color:var(--interface-accent)}
  .result-queue li:has(:focus-visible) {outline:2px solid var(--interface-accent);outline-offset:-2px}
  .result-queue .queue-choice:focus-visible {outline:none}
  h2,p{margin:0}h2{margin-top:4px;font:700 var(--text-lg) var(--font-heading)}
  .review-progress{display:flex;gap:9px;margin-top:14px;color:var(--muted);font:var(--text-xs) var(--mono)}
  .review-progress strong{color:var(--accent)}
  .current{min-width:0;margin-top:8px;background:var(--panel)}
  .identity{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px}
  .identity>div{flex:1 1 12rem;min-width:0}
  .identity small{color:var(--muted);font:var(--text-2xs) var(--mono);text-transform:uppercase}
  h3{margin:3px 0 0;font:700 var(--text-lg) var(--font-heading);overflow-wrap:anywhere}
  .review-state{padding:4px 7px;border:1px solid var(--border);border-radius:999px;color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:capitalize;white-space:nowrap}
  .state-reviewed{border-color:color-mix(in srgb,var(--success) 45%,var(--border));color:var(--success)}
  .state-reviewing{border-color:color-mix(in srgb,var(--amber) 45%,var(--border));color:var(--amber)}
  dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px;margin:13px 0 0}
  dl>div{min-width:0;padding:10px 0;border-bottom:1px solid var(--border)}
  dt{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}
  dd{margin:3px 0 0;font-size:var(--text-xs);line-height:1.45;overflow-wrap:anywhere}
  .profile-limitation{display:block;margin-top:4px;color:var(--amber);font-weight:400}
  dd.error{color:var(--danger)}
  .manual-lookup{display:flex;flex-wrap:wrap;align-items:center;gap:9px;margin-top:11px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.manual-lookup>span{flex:1 1 260px;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}.manual-lookup .btn{flex:0 0 auto;text-decoration:none}.sr-only{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
  .navigation,.actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:11px}
  .actions .accent{border-color:color-mix(in srgb,var(--accent) 50%,var(--border));color:var(--accent)}
  .unavailable-action{display:inline-flex;align-items:center;min-height:38px;padding:6px 10px;border:1px dotted var(--muted);border-radius:var(--radius-sm);color:var(--muted);font:600 var(--text-2xs) var(--mono)}
  .handoffs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px;align-items:end;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
  .handoffs label{display:grid;gap:5px;min-width:0}
  .handoffs label>span{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}
  .handoffs input,.handoffs select{width:100%;min-height:38px}
  .handoffs small{color:var(--muted);font-size:var(--text-2xs);line-height:1.35}
  .handoffs>.btn{min-height:38px}
  .shortcut-note,.action-note,.action-status,.source-warning,.empty,.retry-plan p,.retry-plan li,.retry-status{color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .source-warning{padding:9px 11px;border:1px dotted var(--muted);border-radius:var(--radius-sm)}
  .action-note,.action-status{margin-top:8px}
  .action-status{color:var(--accent)}
  .shortcut-note{margin-top:10px}
  .freshness{display:flex;align-items:center;gap:8px;margin-top:12px;padding:9px;border:1px solid var(--border);border-radius:var(--radius-sm);font:var(--text-2xs) var(--mono)}
  .freshness span{color:var(--muted)}
  .freshness strong{color:var(--text);text-transform:capitalize}
  .freshness[data-state="stale"] strong{color:var(--amber)}
  .retry-plan{margin-top:12px;border-top:1px solid var(--border)}
  .retry-plan>summary{padding:11px 0;color:var(--accent);font:700 var(--text-xs) var(--font-heading);cursor:pointer}
  .retry-plan>summary:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
  .retry-plan dl{margin:9px 0}
  .retry-plan ul{margin:8px 0;padding-left:18px}
  .retry-plan .warning{color:var(--amber)}
  .retry-status{margin-top:9px;color:var(--accent)}
  @media(max-width:700px){
    dl{grid-template-columns:1fr}
    .navigation,.actions{display:grid;grid-template-columns:1fr}
    .navigation>*,.actions>*{width:100%}
    .handoffs{grid-template-columns:1fr}
    .handoffs>.btn{width:100%}
    .freshness{align-items:flex-start;flex-wrap:wrap}
  }
  .preferences,.review-controls,.review-controls .navigation{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0}
  .preferences label,.preferences button,.review-controls button{display:flex;align-items:center;justify-content:center;min-height:44px;gap:6px;font-size:var(--text-sm);padding:4px 8px}
  .review-controls>button{flex:1 0 max-content;max-width:100%}
  .review-controls .navigation{margin:0}
  progress{width:100%;height:6px;accent-color:var(--interface-accent)}
  .identity{align-items:center;gap:2px 6px}
  @media(max-width:760px) {
    .cockpit{padding:10px 12px}
    .review-progress{margin-top:5px}
    .review-controls .navigation{flex-basis:100%}
    .review-controls .navigation button{flex:1;border:none;color:var(--interface-accent);font-size:var(--text-xs);padding-inline:2px;background:none}
    .current,.current dl{margin-top:0}
    .current dl>div{display:grid;grid-template-columns:6em minmax(0,1fr);gap:6px;align-items:baseline;padding-block:7px}
    .current dt{text-transform:none;letter-spacing:0;font-family:var(--font-sans);font-weight:550}
    .current dd{margin:0}
    .actions{grid-template-columns:repeat(2,minmax(0,1fr))}
  }

</style>
