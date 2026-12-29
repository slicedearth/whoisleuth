<script lang="ts">
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import { isCompletedBulkSource } from '#lib/analysis/bulk-source-coverage.ts';
  import type { BulkListPresentation } from '#lib/controllers/bulk-view-state.ts';
  import ObservationMenu from './ObservationMenu.svelte';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { horizontalKeyboardScroll } from '#lib/horizontal-keyboard-scroll.ts';
  import { borderSize, contentSize, UNMEASURED } from '#lib/resize-entry.ts';
  import DomainReading from '#lib/components/DomainReading.svelte';
  import DisclosureToggleIcon from './DisclosureToggleIcon.svelte';
  import { onDestroy, tick } from 'svelte';
  import { LOOKUP_INVALID_QUERY_MESSAGE } from '#lib/analysis/lookup-response.ts';
  import { CT_DATE_LABELS } from '../../../../packages/investigation/ct-results.mts';
  import { EVIDENCE_INELIGIBLE_LABELS } from '../../../../packages/evidence/evidence-eligibility.mts';
  import { compactRegistrationState, registrationFieldSource } from '../../../../packages/evidence/registration-nameservers.mts';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import Pagination from '#lib/components/Pagination.svelte';
  import BulkRiskBreakdown from '#lib/components/BulkRiskBreakdown.svelte';
  import BulkRiskSummary from '#lib/components/BulkRiskSummary.svelte';
  import CasePicker from './CasePicker.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import { casesInGroup } from '../../../../packages/cases/case-selection.mts';
  import type { CaseRecord } from '#lib/analysis/case-model.ts';
  import type { BulkResultDisplayRow } from '#lib/analysis/bulk-route-model.ts';
  import type { BulkSortKey as SortKey } from '#lib/analysis/bulk-sort.ts';
  import type { BrowserLocalCollectionLoadState } from '#lib/browser-local-data-service.ts';
  import type { BulkListDisclosures } from '#lib/controllers/bulk-view-state.ts';
  import BulkColumnOptions from './BulkColumnOptions.svelte';
  import { BULK_RESULT_COLUMNS, DEFAULT_BULK_RESULT_COLUMNS, type BulkResultColumn } from '../../../../packages/workspace/bulk-columns.mts';

  import type { ScanResult } from '#lib/analysis/bulk-result-model.ts';
  import type { BulkReviewState } from '#lib/bulk-review.ts';
  import {desk,panel,type Reading} from '#lib/investigation.svelte.ts';
  type CaseOption = Readonly<{ value: string; label: string }>;
  let {
    rows,reviewTogether,detailsFor,setColumns,
    presentation, presentList, markedResults: picked, markedRows, rememberCase,
    columns = DEFAULT_BULK_RESULT_COLUMNS,
    emptyListColumns,
    caseGroups,
    selectIncident,
    sortKey,
    sortDirection,
    setSort,
    toggleSaved,
    caseOptions,
    setDisposition,
    trackCase,
    inspectDomain,
    disclosures,
    changeDisclosure,
    copyDraft,
    currentPage,
    pageCount,
    setPage,
    draftStatus,
    caseStatus,
    setReviewState,
    shortlistSourceState = 'ready',
    caseSourceState = 'ready',
    reviewSourceState = 'ready',
    comparisonTarget = null,
  }: {
    rows: readonly BulkResultDisplayRow[];
    reviewTogether:(domains:string[],state:BulkReviewState)=>Promise<void>;
    detailsFor:(i:number)=>ScanResult|null|undefined;
    setColumns:(values:BulkResultColumn[])=>void;
    presentation: BulkListPresentation;
    presentList: (changes: Partial<BulkListPresentation>) => void;
    markedResults: readonly Pick<ScanResult, 'domain'>[];
    markedRows: () => readonly BulkResultDisplayRow[];
    rememberCase: (domain: string) => void;
    columns?: readonly BulkResultColumn[];
    emptyListColumns: readonly BulkResultColumn[];
    /** The page's one exact-domain grouping of its loaded Case snapshot. */
    caseGroups: ReadonlyMap<string, readonly CaseRecord[]>;
    selectIncident: (domain: string, id: string) => boolean;
    sortKey: SortKey;
    sortDirection: 1 | -1;
    setSort: (value: SortKey) => void;
    toggleSaved: (resultIndex: number) => void;
    caseOptions: readonly CaseOption[];
    setDisposition: (resultIndex: number, value: string) => Promise<void>;
    trackCase: (resultIndex: number) => void | Promise<unknown>;
    inspectDomain: (resultIndex: number) => void | Promise<void>;
    disclosures: BulkListDisclosures;
    changeDisclosure: (kind: keyof BulkListDisclosures, domain: string, open: boolean) => void;
    copyDraft: (text: string, label: string) => void | Promise<void>;
    currentPage: number;
    pageCount: number;
    setPage: (value: number) => void;
    draftStatus: string;
    caseStatus: string;
    setReviewState: (resultIndex: number, value: string) => void;
    shortlistSourceState?: BrowserLocalCollectionLoadState;
    caseSourceState?: BrowserLocalCollectionLoadState;
    reviewSourceState?: BrowserLocalCollectionLoadState;
    /** The exact result opened from the domain comparison: its note and return control lead its row. */
    comparisonTarget?: Readonly<{ resultIndex: number; message: string; onReturn: () => void }> | null;
  } = $props();

  const presets:Record<string,BulkResultColumn[]>={
    Registration:['registration','registrar','created'],Website:['website','registration','risk'],
    Mail:['website','registrar','case'],Risk:['risk','mutation','registration','website'],Case:['case','review','registration'],Review:['review','risk','case','website']
  };
  let tools = $state(false), anchor = '', saving = $state(false);
  const { marks, compact, order, pinned: frozen, widths } = $derived(presentation);
  const columnLabels = new Map(BULK_RESULT_COLUMNS.map(({ id, label }) => [id, label]));
  const ordered=$derived([...new Set([...order,...columns])].filter(k=>columns.includes(k)).sort((a,b)=>Number(b===frozen)-Number(a===frozen)));
  const preset = $derived.by(() => {
    const matches = (set: readonly BulkResultColumn[]) =>
      ordered.length === set.length && ordered.every((id, i) => id === set[i]);
    if (matches(DEFAULT_BULK_RESULT_COLUMNS)) return '';
    return Object.keys(presets).find(key => matches(presets[key]!)) ?? 'custom';
  });
  function moveColumn(c:BulkResultColumn,by:number){
    const i=ordered.indexOf(c);const next=[...ordered];next.splice(i,1);next.splice(i+by,0,c);presentList({ order: next });
  }
  function select(e:MouseEvent,domain:string){
    const i=rows.findIndex(r=>r.domain===anchor),j=rows.findIndex(r=>r.domain===domain);
    const add=(e.currentTarget as HTMLInputElement).checked;
    const range=e.shiftKey&&i!==-1?rows.slice(Math.min(i,j),Math.max(i,j)+1).map(r=>r.domain):[domain];
    const next = new Set(marks);
    for(const d of range)if(add)next.add(d);else next.delete(d);
    presentList({ marks: next });
    if(!e.shiftKey)anchor=domain;
  }
  let clearButton = $state<HTMLButtonElement>();
  async function mark(state: BulkReviewState, origin: HTMLButtonElement) {
    if (saving || !picked.length || picked.length > 100) return;
    saving = true;
    try {
      await reviewTogether(picked.map(row => row.domain), state);
    } finally {
      saving = false;
      await tick();
      if (!origin.isConnected && actionOwnsFocus(origin)) clearButton?.focus();
    }
  }
  function clearMarks() {
    const first = tableRoot.querySelector<HTMLInputElement>('.mark-row:checked') ??
      tableRoot.querySelector<HTMLInputElement>('.mark-row');
    presentList({ marks: new Set() });
    anchor = '';
    if (first?.getClientRects().length) first.focus();
    else focusFirstResult();
  }
  function metadata(row:BulkResultDisplayRow){
    const raw=detailsFor(row.resultIndex), source=raw?.sourceCoverage??[];
    const time=(key:string)=>source.find(s=>s.source===key)?.observedAt??null;
    const state=(key:string)=>source.find(s=>s.source===key)?.state??'unknown';
    const mail=['MX','SPF','DMARC'].map((label,i)=>{
      const v=[raw?.saved.hasMx,raw?.saved.hasSpf,raw?.saved.hasDmarc][i];
      return label+': '+(i===0&&raw?.saved.hasNullMx?'null MX':v===true?'recorded':v===false?'not seen':'unknown');
    }).join(' · ');
    const web=raw?.saved.activityStatus==='unknown'||!raw?.saved.activityStatus?'unknown':state('http');
    const publisher = raw ? registrationFieldSource(raw.saved, 'registrarName') : null;
    return {source,time,state,mail,web,publisher};
  }
  function compare(origin: HTMLButtonElement){
    if (!picked.length || picked.length > 4) return;
    desk.bulk=markedRows().map(row=>{
      const {source,state,time,web,mail,publisher}=metadata(row);
      const facts:Reading[]=[];
      function add(id:string,field:string,value:string,origin:string,src:string,quality:string=state(src)){
        facts.push({id,field,value,href:'',source:origin,tool:'Bulk',subject:row.domain,
          time:time(src),state:quality,limited:true,note:'Compact result · '+quality});
      }
      add('availability','Registration',row.availability,'Availability','availability');
      add('activity','Website',row.activity,'Website summary','http');
      add('mail','Mail',mail,'DNS','dns');
      if (row.registrar !== '—') {
        const supplier = publisher === 'rdap' || publisher === 'whois' ? publisher : null;
        add('registration.registrar', 'Registrar', row.registrar, supplier?.toUpperCase() ?? 'Publisher not recorded',
          supplier ?? '', supplier ? compactRegistrationState(source, supplier) : 'unknown');
      }
      return {id:'Bulk:'+row.domain,subject:row.domain,depth:'Bulk',time:time('availability'),facts,
        coverage: {
          ...Object.fromEntries(source.map(s => [s.source, { label: s.state, complete: isCompletedBulkSource(s.state) }])),
          'Website summary': { label: web, complete: isCompletedBulkSource(web) },
        }};
    });
    desk.selected=desk.bulk.map(r=>r.id);panel('Compare', true, origin);
  }
  let tableRoot: HTMLDivElement;

  function focusFirstResult() {
    const row = tableRoot.querySelector<HTMLTableRowElement>('tbody tr');
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  let frame = $state.raw(UNMEASURED);
  let table = $state.raw(UNMEASURED);
  const scrollable = $derived(table.width > frame.width || table.height > frame.height);

  // Only the server's own invalid-query rejection removes Case creation; a
  // valid target whose collection failed keeps the action.

  // Creating a Case replaces its button with the disposition control. The save
  // is asynchronous, so focus moves when that control renders, and only while
  // the initiating action still owns focus: the button itself, or the page body
  // after the button was removed. Focus the analyst moved elsewhere is kept.
  // Raw state keeps the original object, so identity checks below compare the
  // same value rather than a reactive proxy of it.
  type PendingCaseFocus = Readonly<{ domain: string; initiator: HTMLElement | null; release: (event: FocusEvent) => void }>;
  let pendingCaseFocus = $state.raw<PendingCaseFocus | null>(null);
  // Every way a pending action ends (focus restored, focus moved away, a
  // failed or finished save, a newer action or unmounting) removes its listener.
  function endPendingCaseFocus(pending: PendingCaseFocus | null) {
    if (!pending) return;
    document.removeEventListener('focusin', pending.release, true);
    if (pendingCaseFocus === pending) pendingCaseFocus = null;
  }
  async function createCase(resultIndex: number, domain: string, initiator: HTMLElement | null) {
    // Repeating the same activation cannot start a new write. Keep the
    // original save's focus recovery until the action actually ends.
    if (pendingCaseFocus && pendingCaseFocus.domain === domain && pendingCaseFocus.initiator === initiator) return;
    endPendingCaseFocus(pendingCaseFocus);
    // Any focus the analyst moves elsewhere during the save cancels the restore.
    const release = (event: FocusEvent) => {
      if (event.target !== initiator) endPendingCaseFocus(pending);
    };
    const pending: PendingCaseFocus = { domain, initiator, release };
    pendingCaseFocus = pending;
    document.addEventListener('focusin', release, true);
    try {
      await trackCase(resultIndex);
    } finally {
      // A failed or unchanged save never renders the control; give a
      // successful one its update before deciding.
      await tick();
      if (pendingCaseFocus === pending && !rows.some((row) => row.domain === domain && row.caseRecord)) endPendingCaseFocus(pending);
    }
  }
  onDestroy(() => endPendingCaseFocus(pendingCaseFocus));
  function actionOwnsFocus(initiator: HTMLElement | null): boolean {
    const active = document.activeElement;
    return !active || active === document.body || active === document.documentElement || active === initiator;
  }
  $effect(() => {
    const pending = pendingCaseFocus;
    if (!pending || !rows.some((row) => row.domain === pending.domain && row.caseRecord)) return;
    void tick().then(() => {
      if (pendingCaseFocus !== pending) return;
      endPendingCaseFocus(pending);
      if (!actionOwnsFocus(pending.initiator)) return;
      const disposition = [...(tableRoot?.querySelectorAll<HTMLSelectElement>('select.case-disp') ?? [])]
        .find((control) => control.getAttribute('aria-label') === `Disposition for ${pending.domain}`);
      disposition?.focus();
    });
  });

  const REVIEW_LABELS: Readonly<Record<string, string>> = { unreviewed: 'Unreviewed', reviewing: 'Reviewing', reviewed: 'Reviewed', deferred: 'Deferred' };
  const hasDraftActions = $derived(rows.some(row => row.outreach || row.responseHref));
  const shortlistAvailable = $derived(shortlistSourceState === 'ready');
  const caseAvailable = $derived(caseSourceState === 'ready');
  const reviewAvailable = $derived(reviewSourceState === 'ready');
  const unavailableSources = $derived([
    shortlistSourceState === 'unavailable' ? 'shortlist' : '',
    caseSourceState === 'unavailable' ? 'Case' : '',
    reviewSourceState === 'unavailable' ? 'review' : '',
  ].filter(Boolean));
  const loadingSources = $derived([
    shortlistSourceState === 'loading' ? 'shortlist' : '',
    caseSourceState === 'loading' ? 'Case' : '',
    reviewSourceState === 'loading' ? 'review' : '',
  ].filter(Boolean));

  const sharedModel = $derived.by(() => {
    const first = rows[0]?.risk;
    if (!columns.includes('risk') || rows.length < 2 || !first || first.state !== 'comparable') return null;
    return rows.every(({ risk }) => risk.state === 'comparable' &&
      risk.modelVersion === first.modelVersion && risk.modelLabel === first.modelLabel &&
      risk.scanDepth === first.scanDepth && risk.provenanceLabel === first.provenanceLabel)
      ? first.modelLabel : null;
  });

  $effect(() => {
    rows;
    for (const control of tableRoot?.querySelectorAll<HTMLButtonElement>('.star') ?? []) control.disabled = !shortlistAvailable;
    for (const control of tableRoot?.querySelectorAll<HTMLSelectElement>('.review-state') ?? []) control.disabled = !reviewAvailable;
    for (const control of tableRoot?.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('.case-track,.case-disp') ?? []) control.disabled = !caseAvailable;
  });

  const rowPositions = new WeakMap<HTMLButtonElement,number>();
  async function toggleRow(button: HTMLButtonElement, domain: string, open: boolean) {
    if (open) rowPositions.set(button,button.getBoundingClientRect().top);
    changeDisclosure('row', domain, open);
    await tick();
    if (open || !button.isConnected) return;
    button.focus({preventScroll:true});
    const y = rowPositions.get(button);
    if (y !== undefined) window.scrollBy({top:button.getBoundingClientRect().top - y, behavior:'instant'});
    rowPositions.delete(button);
  }
</script>

{#snippet sortableHeading(label: string, key: SortKey, col?: BulkResultColumn)}
  <th data-frozen={col && col === frozen} style:--chosen-width={col && widths[col] ? widths[col] + 'px' : undefined}
    aria-sort={sortKey === key ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}>
    {#if !col}<span class="sort-label" aria-hidden="true">Sort by</span>{/if}
    <span class="compact-heading">{label}</span>
    <button type="button" class="sort" onclick={() => setSort(key)}>
      {label}
      {#if sortKey === key}
        <IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />
      {/if}
    </button>
  </th>
{/snippet}


{#if unavailableSources.length}<p class="local-source-warning">Some workspace actions are unavailable ({unavailableSources.join(', ')}). Controls are disabled only where their saved collection could not be read; result inspection remains available.</p>
{:else if loadingSources.length}<p class="local-source-warning" role="status" aria-live="polite">Loading workspace {loadingSources.join(' and ')} actions. Result inspection remains available.</p>
{/if}
<div class="result-layout">
<div class="list-tools">
    <BulkColumnOptions {columns} {emptyListColumns} {setColumns} />
    <div class="bulk-tools wide-action">
    <label>Columns <select aria-label="Column set" value={preset} onchange={e=>{
      const order = presets[e.currentTarget.value] ?? [...DEFAULT_BULK_RESULT_COLUMNS];
      presentList({ order, pinned: '' });
      setColumns([...order]);
    }}><option value="">Standard</option>{#if preset === 'custom'}<option value="custom" disabled>Custom</option>{/if}{#each Object.keys(presets) as name}<option>{name}</option>{/each}</select></label>
    <button class="text-link" data-console-action="bulk-columns" type="button" aria-expanded={tools} onclick={()=>tools=!tools}>Arrange columns</button>
    </div>
    {#if tools}<div class="arrange wide-action">
    {#each ordered as c,i}
    <div><strong>{c}</strong>
    <button class="text-link" type="button" aria-label={'Move '+c+' left'} disabled={i<=(frozen?1:0)} onclick={()=>moveColumn(c,-1)}>Left</button>
    <button class="text-link" type="button" aria-label={'Move '+c+' right'} disabled={i===ordered.length-1||frozen===c} onclick={()=>moveColumn(c,1)}>Right</button>
    <button class="text-link" type="button" aria-label={'Pin '+c} aria-pressed={frozen===c} onclick={()=>presentList({pinned:frozen===c?'':c})}>{frozen===c?'Unpin':'Pin'}</button>
    <input type="range" min="110" max="410" step="10" aria-label={c+' minimum width'} value={widths[c]??160} oninput={e=>presentList({widths:{...widths,[c]:e.currentTarget.valueAsNumber}})}/>
    </div>{/each}
    </div>{/if}
  {#if sharedModel}<p class="model-context">{sharedModel} · comparable cohort</p>{/if}
  <label class="compact-choice"><input type="checkbox" checked={compact} onchange={(event) => presentList({compact:event.currentTarget.checked})}> Collapse row controls</label>
  <div class={['mark-actions', { 'wide-action': !marks.size }]}>
    {#if marks.size}
      <span>{picked.length} marked{#if picked.length !== marks.size}{' · '}{marks.size - picked.length} outside this view{/if}</span>
      {#if picked.length}
        <button class="text-link wide-action" type="button" disabled={picked.length > 4} data-console-action="compare-picked" onclick={event => compare(event.currentTarget)}>Compare up to 4</button>
        {#if reviewAvailable}
          <button class="text-link wide-action" type="button" disabled={picked.length > 100} aria-disabled={saving || picked.length > 100} onclick={event => mark('reviewed', event.currentTarget)}>Mark reviewed</button>
          <button class="text-link wide-action" type="button" disabled={picked.length > 100} aria-disabled={saving || picked.length > 100} onclick={event => mark('deferred', event.currentTarget)}>Defer</button>
          {#if picked.length > 100}<span class="wide-action">Review or defer up to 100 rows at a time.</span>{/if}
        {/if}
      {/if}
      <button bind:this={clearButton} class="text-link" type="button" onclick={clearMarks}>Clear marks</button>
    {:else}
      <span>Mark rows to compare or review them together. Shift-click to mark a range.</span>
    {/if}
  </div>
</div>
<!-- svelte-ignore a11y_no_noninteractive_tabindex -- keyboard users can scroll the named region when the table exceeds its frame. -->
<div class={['table-wrap results-table', { 'compact-reading': compact }]} bind:this={tableRoot}
  role="region" aria-label="Scrollable result columns" tabindex={scrollable ? 0 : undefined} {@attach horizontalKeyboardScroll}
  bind:contentRect={null, rect => { frame = contentSize(rect); }}>
  <table bind:borderBoxSize={null, boxes => { table = borderSize(boxes); }}>
    <thead><tr>
        {@render sortableHeading('Domain', 'domain')}
        {#each ordered as col (col)}
          {#if col === 'case' || col === 'review'}
            <th data-frozen={col === frozen} style:--chosen-width={widths[col] ? widths[col] + 'px' : undefined}>
              <span class="fixed-heading">{col === 'case' ? 'Case disposition' : 'Row review'}</span>
            </th>
          {:else}
            {const key = $derived(col === 'registration' ? 'availability' : col === 'website' ? 'activity' : col)}
            {@render sortableHeading(columnLabels.get(col)!, key, col)}
          {/if}
        {/each}
        {#if hasDraftActions}<th class="actions-heading"><span class="fixed-heading">Actions</span></th>{/if}
    </tr></thead>
    <tbody>
      {#each rows as row}
        {const incidents = $derived(casesInGroup(caseGroups,row.domain))}
        {const expanded = $derived(disclosures.row.has(row.domain))}
        {const meta=$derived(metadata(row))}
        {const riskOpen = $derived(columns.includes('risk') && disclosures.risk.has(row.domain))}
        {const panelId = $derived(`bulk-risk-${row.resultIndex}`)}
        <tr id={`bulk-result-${row.resultIndex}`} tabindex="-1" class={{
          'error-row': row.errorRow,
          'trusted-row': Boolean(row.trusted),
          'mobile-expanded': expanded,
          'risk-expanded': riskOpen,
          chosen: shortlistAvailable && row.shortlisted,marked:marks.has(row.domain),
        }}>
          <td data-label="Domain">{#if comparisonTarget?.resultIndex === row.resultIndex}<div class="comparison-target"><p role="status">{comparisonTarget.message}</p><button type="button" class="btn small" onclick={comparisonTarget.onReturn}>Return to comparison</button></div>{/if}<div class="domain-cell"><input type="checkbox" class="mark-row wide-action" checked={marks.has(row.domain)} aria-label={'Mark '+row.domain} title="Mark this row, or Shift-click a range" onclick={e=>select(e,row.domain)}/><div class="domain"><button class={['star', { unavailable: !shortlistAvailable }]} disabled={!shortlistAvailable} aria-label={shortlistAvailable?`${row.shortlisted ? 'Remove' : 'Add'} ${row.domain} ${row.shortlisted ? 'from' : 'to'} shortlist`:shortlistSourceState==='loading'?`Shortlist state loading for ${row.domain}`:shortlistSourceState==='idle'?`Shortlist state not loaded for ${row.domain}`:`Shortlist state unavailable for ${row.domain}`} aria-pressed={shortlistAvailable?row.shortlisted:undefined} onclick={() => toggleSaved(row.resultIndex)}><IntelligenceIcon name={shortlistAvailable ? (row.shortlisted ? 'star-filled' : 'star') : shortlistSourceState === 'loading' ? 'ellipsis' : 'minus'} size={16} /></button><div class="domain-content">
                <button class="open-lookup" data-open-lookup type="button" aria-label={`Open Lookup for ${row.domain}`} title={`Open Lookup for ${row.domain}`} onclick={() => inspectDomain(row.resultIndex)}>
                  <strong><DomainReading name={row.domain} /></strong>
                </button>
                {#if shortlistSourceState === 'loading'}<small class="source-unavailable">Shortlist loading</small>{:else if shortlistSourceState === 'idle'}<small class="source-unavailable">Shortlist not loaded</small>{:else if !shortlistAvailable}<small class="source-unavailable">Shortlist unavailable</small>{/if}{#if row.unicodeDomain}<small class="idn-label">Unicode: {row.unicodeDomain}</small>{/if}{#if row.mixedScript}<small class="warn-label">Mixed writing scripts</small>{/if}{#if row.referenceMatch}<small class="warn-label">Official-domain skeleton match</small>{/if}{#if row.trusted}<small class="trusted-label">{row.trusted}</small>{/if}{#if !row.profileContextReady}<small class="warn-label">Brand Profile context unevaluated{row.profileContextLimitation ? ` — ${row.profileContextLimitation}` : ''}</small>{/if}{#if row.faviconMatch}<small class="danger-label">Favicon match</small>{:else if row.faviconNearMatch}<small class="warn-label">Favicon near-match</small>{/if}{#if row.reusesOfficialAssets}<small class="warn-label">Observed official-asset relationship</small>{/if}{#if row.hasPasswordField}<small class="warn-label">Password field</small>{/if}{#if row.phishingLanguageMatch}<small class="danger-label">Matched phishing-language pattern</small>{/if}{#if row.ct?.priorRegistration.state === 'earlier_observation'}<small class="warn-label">Certificate logged before current registration</small>{/if}{#if row.popularity}<small class="popularity-label">Ranked #{row.popularity.rank.toLocaleString()} in selected list · <span class="list-digest">sha256:{row.popularity.listSha256.slice(0, 12)}</span></small>{/if}{#if row.ct}<details class="ct-source"><summary>Certificate Transparency</summary><div class="ct-source-detail">{#if row.ct.firstObservedAt}<span>{CT_DATE_LABELS.firstObserved} <time datetime={row.ct.firstObservedAt}>{row.ct.firstObservedAt.slice(0, 10)}</time></span>{/if}{#if row.ct.lastObservedAt}<span>{CT_DATE_LABELS.lastObserved} <time datetime={row.ct.lastObservedAt}>{row.ct.lastObservedAt.slice(0, 10)}</time></span>{/if}{#if row.ct.validityRange}<span>{CT_DATE_LABELS.validityRange} <time datetime={row.ct.validityRange.first}>{row.ct.validityRange.first.slice(0, 10)}</time>{#if row.ct.validityRange.last !== row.ct.validityRange.first} to <time datetime={row.ct.validityRange.last}>{row.ct.validityRange.last.slice(0, 10)}</time>{/if} (context only)</span>{/if}<span>{row.ct.hostnameCount} observed hostname{row.ct.hostnameCount === 1 ? '' : 's'}</span><span>{row.ct.certificateCount} certificate observation{row.ct.certificateCount === 1 ? '' : 's'}</span>{#if row.ct.chronologyContradicted}<span>Not compared with the registration date: {EVIDENCE_INELIGIBLE_LABELS.chronology_contradictory}.</span>{/if}{#each row.ct.priorRegistration.observations as observation (observation.source)}{#if observation.daysBeforeRegistration !== null}<span>{observation.label}: {observation.daysBeforeRegistration} days before the current registration was created{observation.context ? ' (context only)' : ''}</span>{/if}{/each}{#if row.ct.priorRegistration.state !== 'not_comparable'}<span>{row.ct.priorRegistration.limitations[0]}</span>{/if}</div></details>{/if}{#if row.error}<small>{row.error}</small>{/if}</div></div>
            <small class="source-label" data-coverage={row.coverage}>
              Registration: {meta.state('availability')} · Web: {meta.web}
            </small>
            {#if expanded}
              <ObservationMenu item={{subject:row.domain,field:'Website',value:row.activity,source:'Website summary',tool:'Bulk',time:null,note:row.coverage+' source coverage'}} text="Value actions"/>
            {/if}
            <button class="mobile-row-toggle" type="button" aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} details for ${row.domain}`} title={expanded ? 'Hide details' : 'Show details'} onclick={event => toggleRow(event.currentTarget, row.domain, !expanded)}><DisclosureToggleIcon {expanded} /></button>
          </div>
          </td>
          {#each ordered as col (col)}
        {#if col==='registration'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} data-label="Registration"><span class="state" data-registration-state={row.availability}>{tokenLabel(row.availability)}</span><small class="confidence" data-confidence={row.confidence}>{tokenLabel(row.confidence)} confidence</small></td>{/if}
          {#if col==='risk'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} data-label="Risk" class={{ high: row.highRisk }}><BulkRiskSummary sharedModel={Boolean(sharedModel)} risk={row.risk} domain={row.domain} open={riskOpen} {panelId} onopenchange={(open) => changeDisclosure('risk', row.domain, open)} /></td>{/if}
          {#if col==='website'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} class="mobile-secondary" data-label="Website">{#if preset==='Mail'}<strong>{meta.mail}</strong>{/if}<span class={['website-label',{implicit:/^website\b/i.test(row.activity)}]}>Website: </span>{row.activity}</td>{/if}
          {#if col==='registrar'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} class={['mobile-secondary', { placeholder: row.registrar === '—' }]} data-label="Registrar">{row.registrar}</td>{/if}
          {#if col==='created'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} class={['mobile-secondary', { placeholder: !row.created }]} data-label="Created">{#if row.created}<span><time datetime={row.created.date}>{row.created.readable}</time><small class="source-unavailable">{row.created.source}</small></span>{:else}—{/if}</td>{/if}
          {#if col==='mutation'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} class={['mobile-secondary', { placeholder: row.mutationLabel === '—' }]} data-label="Mutation">{row.mutationLabel}</td>{/if}
          {#if col==='review'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} class="mobile-secondary" data-label="Review">{#if reviewAvailable}<span class="fact review-label">{REVIEW_LABELS[row.reviewState] ?? row.reviewState}</span><span class="control"><select class="review-state" aria-label={`Review state for ${row.domain}`} value={row.reviewState} onchange={(event) => setReviewState(row.resultIndex, event.currentTarget.value)}><option value="unreviewed">Unreviewed</option><option value="reviewing">Reviewing</option><option value="reviewed">Reviewed</option><option value="deferred">Deferred</option></select></span>{:else if reviewSourceState === 'loading'}<span class="source-unavailable">Review loading</span>{:else if reviewSourceState === 'idle'}<span class="source-unavailable">Not loaded</span>{:else}<span class="source-unavailable">Review unavailable</span>{/if}</td>{/if}
          {#if col==='case'}<td data-frozen={col===frozen} style:--chosen-width={widths[col]?widths[col]+'px':undefined} class={['mobile-secondary', { 'no-case': !incidents.length }]} data-label="Case">
            {#if caseSourceState === 'loading'}<span class="source-unavailable">Case loading</span>
            {:else if caseSourceState === 'idle'}<span class="source-unavailable">Case not loaded</span>
            {:else if !caseAvailable}<span class="source-unavailable">Case unavailable</span>
            {:else}
              <span class="fact case-fact">
                {#if row.caseRecord}Case: {caseOptions.find(option => option.value === row.caseRecord?.disposition)?.label ?? row.caseRecord.disposition}
                {:else}{incidents.length ? `${incidents.length} Cases` : 'No Case'}{/if}
              </span>
              <div class="control">
              {#if incidents.length>1||(incidents.length===1&&!row.caseRecord)}<CasePicker id={`bulk-incident-${row.resultIndex}`} records={incidents} selectedId={row.caseRecord?.id??''} select={(id)=>selectIncident(row.domain,id)} />{/if}
              {#if row.caseRecord}<div class="case-cell"><select class="case-disp" aria-label={`Disposition for ${row.domain}`} value={row.caseRecord.disposition} onchange={async ({ currentTarget }) => {
                await setDisposition(row.resultIndex, currentTarget.value);
                // A refused change must not stay on screen as if it had been saved.
                currentTarget.value = row.caseRecord?.disposition ?? '';
              }}>{#each caseOptions as option}<option value={option.value}>{option.label}</option>{/each}</select><a class="case-open" onclick={event => { if (handlesLocalLink(event)) rememberCase(row.domain); }} href={caseWorkspaceHref(row.caseRecord.id)} aria-label={`Open case for ${row.domain}`}>Open</a></div>
              {:else if row.errorRow && row.error === LOOKUP_INVALID_QUERY_MESSAGE}<span class="source-unavailable">Rejected as not a lookup target</span>
              {:else if !incidents.length}<button class="btn small case-track" aria-label={`Create case for ${row.domain}`} onclick={(event) => void createCase(row.resultIndex, row.domain, event.currentTarget)}><IntelligenceIcon name="plus" size={14} /> Create case</button>{/if}
              </div>
            {/if}
          </td>{/if}
          {/each}
        {#if hasDraftActions}
            <td class={['mobile-secondary', { 'no-actions': !row.outreach && !row.responseHref }]} data-label="Actions">{#if row.outreach || row.responseHref}<span class="fact">Draft available</span>{/if}<div class="draft-actions control">{#if row.outreach}<a href={row.outreach.mailto} aria-label={`Outreach email for ${row.domain}`}>Outreach</a><button aria-label={`Copy outreach draft for ${row.domain}`} onclick={() => copyDraft(row.outreach?.body ?? '', `${row.domain} outreach draft`)}>Copy</button>{/if}{#if row.responseHref}<a href={row.responseHref} aria-label={`Prepare reviewed report for ${row.domain}`}>Prepare reviewed report</a>{/if}</div></td>
          {/if}
        </tr>
        {#if riskOpen}
          <tr class="risk-row">
            <td colspan={columns.length + 1 + Number(hasDraftActions)}>
              <section id={panelId} aria-label={`Risk explanation for ${row.domain}`}>
                <BulkRiskBreakdown risk={row.risk} domain={row.domain} />
              </section>
            </td>
          </tr>
        {/if}
      {/each}
    </tbody>
  </table>
</div>
</div>
<Pagination {currentPage} {pageCount} {setPage} ariaLabel="Bulk result pages" onPageStart={focusFirstResult} />
{#if draftStatus}<p class="draft-status" aria-live="polite">{draftStatus}</p>{/if}
{#if caseStatus}<p class="draft-status" role="status" aria-live="polite">{caseStatus}</p>{/if}

<style>
  .list-tools{display:flex;flex-wrap:wrap;align-items:center;gap:0 18px;min-width:0;font-size:var(--text-xs)}
  .model-context{flex:1 1 8rem;margin:6px 0;color:var(--muted);font-size:var(--text-xs)}
  .compact-choice { display:inline-flex;align-items:center;gap:8px;min-height:44px;font-size:var(--text-xs);cursor:pointer }
  tr.chosen td:first-child { box-shadow:inset 3px 0 var(--interface-accent) }
  .results-table tbody tr:is(.chosen,:focus-within) { background-color:rgb(var(--interface-accent-rgb) / .07) }
  .results-table tbody tr:is(.chosen,:focus-within)>td { background:transparent }
  /* A compact row reads as facts. Its controls appear when its details open. */
  .fact { display:var(--row-fact, none); }
  .control { display:var(--row-control, contents); }
  .draft-actions.control { display:var(--row-control, grid); }
  .compact-reading tbody tr:not(.mobile-expanded) { --row-fact:inline-flex; --row-control:none; }
  tr:not(.mobile-expanded) .confidence[data-confidence="high"] { display:var(--row-control, block); }
  tr:not(.mobile-expanded) .source-label[data-coverage="complete"] { display:var(--row-control, flex); }
  .no-case .case-fact { color:var(--muted); }
  .compact-reading td { padding-block:6px;vertical-align:middle }
  .compact-reading .domain-cell { display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:0 8px }
  .compact-reading .mobile-row-toggle { grid-area:1 / 2 }
  .compact-reading .source-label { grid-column:1 / -1 }

  .sort{display:inline-flex;gap:4px;align-items:center;min-height:28px;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-transform:inherit;letter-spacing:inherit;cursor:pointer}
  .local-source-warning{padding:9px 11px;border:1px dotted var(--muted);border-radius:var(--radius-sm);color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .domain{display:flex;gap:7px}
  .domain-cell > :global(.value-actions){grid-column:1/-1;justify-self:start}
  .star{display:inline-flex;align-items:center;justify-content:center;min-width:24px;min-height:24px;padding:0;border:0;background:none;color:var(--amber);cursor:pointer}
  .star.unavailable{color:var(--muted);cursor:not-allowed}
  .domain-content{min-width:8rem}
  .domain-content,td strong,td small{display:block;max-width:300px;overflow-wrap:anywhere}
  td strong{font-size:var(--text-sm)}
  td small{margin-top:4px;color:var(--danger);font-size:var(--text-2xs)}
  td .idn-label{color:var(--muted)}
  td .trusted-label{color:var(--accent2);text-transform:capitalize}
  td .warn-label{color:var(--amber)}
  td .popularity-label{color:var(--muted)}td .popularity-label .list-digest{font-family:var(--mono);overflow-wrap:anywhere}
  td .danger-label{color:var(--danger)}
  td .source-unavailable{color:var(--muted)}
  .ct-source{margin-top:4px}
  .ct-source summary{color:var(--accent);font-size:var(--text-2xs);cursor:pointer}
  .ct-source-detail{display:flex;flex-direction:column;gap:2px;margin-top:4px}
  .ct-source-detail span{color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}
  .ct-source-detail time{color:var(--text)}
  .state{color:var(--text)}
  .state[data-registration-state='error'],.state[data-registration-state='failed']{color:var(--danger)}
  .state[data-registration-state='unknown'],.state[data-registration-state='unavailable'],.state[data-registration-state='not_collected']{color:var(--muted)}
  td .confidence{color:var(--muted)}
  .high{color:var(--danger);font-weight:800}
  .error-row{background:rgb(var(--danger-rgb) / .03)}
  .trusted-row{background:rgb(var(--accent2-rgb) / .03)}
  tbody tr{scroll-margin-top:calc(var(--console-toolbar-height, 0px) + 80px)}
  tbody tr:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
  .comparison-target{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-width:0;margin-bottom:8px}.comparison-target p{min-width:0;margin:0;font-size:var(--text-xs);font-weight:600;overflow-wrap:anywhere}
  .actions-heading{text-align:end}
  .draft-actions{display:grid;justify-content:end;grid-template-columns:auto auto;gap:4px;align-items:center}
  .draft-actions a,.draft-actions button{min-height:30px;padding:5px 8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);font:600 var(--text-2xs) var(--font-sans);text-align:center}
  .draft-status{color:var(--accent)!important;font-size:var(--text-xs)}
  .case-cell{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;justify-items:start}
  .case-cell select{width:100%}
  .review-label{color:var(--muted);font-size:var(--text-xs);line-height:1.4;overflow-wrap:anywhere}
  .case-disp,.review-state{min-height:var(--control-h);background-color:var(--panel);border-color:var(--border-strong);font-size:var(--text-2xs)}
  @media (hover:hover) {
    .results-table tbody tr:not(.risk-row):hover { background:var(--control-hover); }
  }
  .results-table tbody tr.risk-expanded,.results-table tbody tr.risk-expanded:hover,.results-table tbody tr.risk-row {
    background:var(--selection-surface);
    box-shadow:inset 3px 0 var(--interface-accent);
  }
  .risk-row td { padding:0 var(--space-3) var(--space-3); border-top:0; }
  .result-layout { container: bulk-list / inline-size; min-width: 0; }
  .sort-label, .compact-heading { display:none; }
  @container bulk-list (width < 48rem) {
    .compact-heading { display:inline; }
  }
  .placeholder { color:var(--muted); }
  td .source-label { display:flex; gap:.45em; align-items:center; color:var(--muted); }
  .source-label::before { content:""; flex:0 0 1.2em; border-block-start:2px solid var(--accent2); }
  .source-label[data-coverage="limited"]::before { border-block-start:2px dashed var(--amber); }
  .source-label[data-coverage="unrecorded"]::before { border-block-start:1px dotted currentColor; }
  @media screen and (min-height:32rem) {
    @container bulk-list (width >= 60rem) {
      .results-table {
        position:relative;
      --domain-width:clamp(16rem, 24cqi, 24rem);
        max-block-size:min(72dvh, 56rem);
        overflow:auto;
        scroll-padding:4rem 8px 8px calc(var(--domain-width) + 8px);
      }
      .compact-reading { --domain-width:clamp(18rem, 30cqi, 27rem); }
      .results-table table { border-collapse:separate; border-spacing:0; }
      .results-table th { position:sticky; inset-block-start:0; z-index:2; background:var(--panel-raised); box-shadow:0 1px var(--border); }
      .results-table th:first-child { z-index:3; inset-inline-start:0; width:var(--domain-width); }
      .results-table td[data-label="Domain"] {
        position:sticky;
        inset-inline-start:0;
        z-index:1;
        background:var(--panel);
        box-shadow:1px 0 var(--border);
      }
      .error-row td[data-label="Domain"] { background:color-mix(in srgb, var(--danger) 4%, var(--panel)); }
      .trusted-row td[data-label="Domain"] { background:color-mix(in srgb, var(--accent2) 4%, var(--panel)); }
      tbody tr:hover td[data-label="Domain"] { background:var(--control-hover); }
      tbody tr.risk-expanded td[data-label="Domain"] {
        background:linear-gradient(var(--selection-surface),var(--selection-surface)),var(--panel);
        box-shadow:inset 3px 0 var(--interface-accent), 1px 0 var(--border);
      }
    }
  }
  td[data-label="Website"] { overflow-wrap: normal; }
  @container bulk-list (width >= 60rem) {
    .results-table:not(.compact-reading) .mobile-row-toggle { display:none; }
    td .source-label { padding-left:31px; }
  }
  @container bulk-list (width >= 60rem) {
    .fixed-heading { display:inline-flex; align-items:center; min-height:28px; }
    .case-cell { grid-template-columns:minmax(max-content,1fr); }
    .case-disp,.review-state { min-width:max-content; }
  }
  @container bulk-list (60rem <= width < 72rem) {
    .results-table :is(th,td) { padding-inline:6px; }
    .results-table thead th { letter-spacing:.02em; }
    .results-table :is(.case-disp,.review-state) {
      padding-inline:8px 32px;
      background-position:right 12px center, right 7px center, right 26px center;
    }
  }
  .case-open{color:var(--accent);font-size:var(--text-2xs);font-weight:700}
  .case-track{white-space:nowrap}
  .open-lookup,.mobile-row-toggle{min-height:32px;padding:4px 0;border:0;background:none;color:var(--interface-accent);cursor:pointer}
  .open-lookup{display:block;max-width:100%;overflow-wrap:anywhere;text-align:left;text-decoration:underline;text-underline-offset:.2em}
  .open-lookup:is(:hover,:focus-visible){text-decoration-thickness:2px}
  .mobile-row-toggle{display:inline-flex;align-items:center;justify-content:center;min-width:36px}
  th,.draft-actions>a,.draft-actions>button{white-space:nowrap}
  @container bulk-list (width < 60rem) {
    .domain-content{min-width:0}
    .results-table tr.risk-row { display:block; border-top:0; padding:0; }
    .results-table tr.risk-row td { padding:0 var(--space-3) var(--space-3); }
    .results-table tr.risk-expanded { padding-bottom:var(--space-2); }
    .results-table tr > td[data-label="Case"]:has(.case-cell)::before { content:"Case disposition"; }
    .results-table tr > td[data-label="Review"]::before { content:"Row review"; }
    .results-table tr > td.mobile-secondary { overflow-wrap:anywhere }
    .open-lookup,.mobile-row-toggle{min-height:44px}
  }
  @container bulk-list (48rem <= width < 60rem) {
    /* Keep sorting and every field available while the table is too narrow for eight columns. */
    thead,thead tr { display:flex; flex-wrap:wrap; width:100%; }
    thead tr { align-items:center; padding:0; border-top:1px solid var(--border); }
    .sort-label { display:inline; margin-inline-end:12px; color:var(--muted); font:600 var(--text-xs) var(--font-sans); letter-spacing:normal; text-transform:none; }
    th:not([aria-sort]) { position:absolute; clip-path:inset(50%); width:1px; height:1px; overflow:hidden; padding:0; }
    th[aria-sort] { padding:0; border:0; }
    .sort { min-height:44px; color:var(--accent); }
    .sort:hover,.sort:focus-visible { text-decoration:underline; text-underline-offset:.2em; }
    .results-table tbody tr { grid-template-columns:repeat(4,minmax(0,1fr)); align-items:start; }
    .results-table tbody td:first-child,.results-table tbody td.mobile-secondary { grid-column:auto; }
    .results-table tbody td.mobile-secondary { grid-template-columns:minmax(0,1fr); gap:4px; }
    .results-table tbody td[data-label="Actions"] { grid-column:1/-1; }
    .results-table td.no-actions { display:none; }
  }
  @container bulk-list (width < 60rem) {
    .compact-choice { display:none; }
    tr.chosen { box-shadow:inset 3px 0 var(--interface-accent) }
    tr.chosen td:first-child { box-shadow:none }
    .results-table { border:1px solid var(--border); border-radius:var(--radius-md); background:var(--panel); }
    .results-table tbody tr:first-child { border-top:0; }
    .results-table tbody tr:not(.mobile-expanded) { --row-fact:inline-flex; --row-control:none; padding-block:8px; padding-left:calc(var(--review-row-inset) + 31px); gap:2px 12px; }
    .results-table tbody tr:not(.mobile-expanded) > td:first-child { margin-left:-31px }
    .domain-cell { display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:0 8px }
    .domain-cell>.source-label { grid-column:1 / -1;padding-left:31px }
    .domain-cell>.mobile-row-toggle { grid-area:1 / 2 }
    .results-table tbody tr:not(.mobile-expanded) > td:not(:first-child) { padding:0;font-size:var(--text-sm) }
    .results-table tbody tr:not(.mobile-expanded) > td:not([data-label="Website"])::before { position:absolute;clip-path:inset(50%);width:1px;height:1px;margin:0;overflow:hidden;white-space:nowrap }
    .results-table tbody tr:not(.mobile-expanded) > td[data-label="Website"] { font-size:var(--text-xs);color:var(--muted);overflow-wrap:anywhere }
    .results-table tr:not(.mobile-expanded) > td[data-label="Website"]::before { content:none;display:none;margin:0;font:inherit;text-transform:none;letter-spacing:normal }
    .results-table tr.mobile-expanded > td:is([data-label="Case"],[data-label="Review"]){grid-column:1/-1;grid-template-columns:minmax(0,1fr);gap:5px}
    .results-table tr:not(.mobile-expanded) td.mobile-secondary { display:block;grid-column:auto; }
    .results-table td.no-actions,.results-table tr:not(.mobile-expanded) td.mobile-secondary:not([data-label="Website"],[data-label="Review"],[data-label="Case"]:not(.no-case)){display:none}
  }
  @container bulk-list (36rem <= width < 60rem) {
    .results-table tr { grid-template-columns:minmax(0,1.5fr) repeat(2,minmax(0,1fr)); align-items:start }
    .results-table tbody tr:not(.mobile-expanded) { grid-template-columns:minmax(0,2fr) repeat(2,minmax(0,1fr)) }
    .results-table td:first-child { grid-column:1; }
    .results-table tr.mobile-expanded > td.mobile-secondary:not([data-label="Actions"]) {
      grid-column:auto;
      grid-template-columns:minmax(0,1fr);
      gap:5px;
    }
    .results-table tr.mobile-expanded > td[data-label="Review"] + td[data-label="Case"] { grid-column:span 2; }
  }
  .website-label{display:none}
  @container bulk-list (width < 60rem) {
    tr:not(.mobile-expanded) .website-label:not(.implicit){display:inline;margin-inline-end:.28em}
    .results-table tbody tr.mobile-expanded > td[data-label="Website"]:has(.implicit)::before{content:none}
    .results-table tbody tr.chosen{box-shadow:inset 3px 0 var(--interface-accent)}
    .results-table tbody tr:not(.mobile-expanded) td[data-label="Risk"]{font-variant-numeric:tabular-nums}
    .results-table .mobile-row-toggle{min-width:42px}
  }
  @container bulk-list (width < 36rem) {
    .results-table{border:0;border-radius:0;background:none}
    .results-table tbody tr:not(.mobile-expanded) > td:is([data-label="Review"],[data-label="Website"]) {grid-column:auto;align-self:center}
    .results-table tbody tr:not(.mobile-expanded) > td[data-label="Review"] {justify-self:end;text-align:right}
    .results-table tbody tr:not(.mobile-expanded) > td[data-label="Risk"] {justify-self:end}
    .results-table tbody tr:not(.mobile-expanded) > td:first-child {padding-block:0}
    .results-table tbody tr:not(.mobile-expanded) > td .domain-cell {min-height:44px}
    .results-table tbody tr.mobile-expanded{grid-template-columns:minmax(0,1fr)}
    .results-table tbody tr.mobile-expanded > td:not(:first-child){grid-column:1/-1;display:grid;grid-template-columns:7.25rem minmax(0,1fr);gap:6px}
    .results-table tbody tr.mobile-expanded > td[data-label="Registration"] .confidence{grid-column:2}
    .results-table tbody tr.mobile-expanded > td[data-label="Website"]:has(.implicit){grid-template-columns: minmax(0,1fr)}
    .results-table tbody tr.mobile-expanded > td.no-actions{display:none}
    .results-table tbody tr.mobile-expanded > td:is([data-label="Review"],[data-label="Case"],[data-label="Actions"]){grid-template-columns:minmax(0,1fr)}

    .results-table tbody tr:not(.mobile-expanded) > td{width:auto;display:block}
    .results-table tbody tr:not(.mobile-expanded) > td.mobile-secondary:not([data-label="Website"],[data-label="Review"],[data-label="Case"]:not(.no-case)){display:none}
    .results-table tbody tr:not(.mobile-expanded) > td.no-case{display:none}
    .results-table tbody tr:not(.mobile-expanded) > td[data-label="Risk"] :global(small){font-size:.77rem}
    .results-table tbody tr:not(.mobile-expanded) > td[data-label="Review"]{color:var(--muted);font-size:.8rem}
  }
  @container bulk-list (width < 36rem){
    .results-table tbody tr:not(.mobile-expanded){display:grid;grid-template-columns:minmax(0,1fr) minmax(0,46%);gap:2px 10px;border-top:1px solid var(--border);align-items:center;padding:3px 0 8px 44px}
    .results-table tbody tr:not(.mobile-expanded)>td:first-child{grid-column:1/-1;margin-left:-44px}
    .results-table tbody tr:not(.mobile-expanded)>td:not(:first-child){grid-column:auto;min-width:0}
    .results-table tbody tr:not(.mobile-expanded)>td[data-label="Case"]{grid-column:1/-1}
    .domain .star{display:inline-grid;place-items:center;min-width:44px;min-height:44px;padding:0}
    .results-table tbody tr:not(.mobile-expanded) :global(.bulk-risk){min-width:0}
    .results-table tbody tr:not(.mobile-expanded) td[data-label=Risk] :global(.risk-band){white-space:normal;text-align:right;justify-self:end}
  }
  .bulk-tools,.arrange,.arrange>div,.bulk-tools label{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px}
  .bulk-tools select{min-height:32px;padding-block:4px;width:9rem}
  .arrange{width:100%;padding-block:10px}
  .arrange>div{border-bottom:1px solid var(--border);padding:4px 0}
  .arrange>div strong{text-transform:capitalize}
  .arrange input{width:100px;min-height:28px}
  .mark-actions { display:flex;flex-wrap:wrap;align-items:center;gap:0 16px;width:100%;min-height:36px;color:var(--muted) }
  .mark-row{width:24px;min-width:24px;height:24px;margin:0;align-self:center;cursor:pointer}
  @media (min-width:901px) {
    .domain .star { align-self:center }
    .results-table tbody tr.marked, .results-table tbody tr.marked:hover { background:var(--selection-surface) }
    @container bulk-list (width >= 60rem) {
      .results-table tbody tr.marked > :is(td[data-label="Domain"],td[data-frozen=true]) {
        background:linear-gradient(var(--selection-surface),var(--selection-surface)),var(--panel);
      }
    }
  }
  @media (max-width:900px) {
    .mark-actions {justify-content:space-between}
    .mark-actions button {min-height:44px}
  }
  @container bulk-list (width >= 60rem){
    .results-table.results-table{--domain-width:clamp(12rem,21cqi,20rem);max-block-size:calc(100dvh - var(--console-toolbar-height,62px) - 128px)}
    .results-table td[data-label="Domain"],.results-table th:first-child{min-width:var(--domain-width);max-width:var(--domain-width)}
    .results-table [data-frozen]{min-width:var(--chosen-width,auto)}
    .results-table td[data-label="Risk"]{min-width:var(--chosen-width,7rem)}
    .results-table [data-frozen=true]{position:sticky;left:var(--domain-width);z-index:1;background:var(--panel-raised);box-shadow:1px 0 var(--border)}
    .results-table th[data-frozen=true]{z-index:3}
    td .source-label{font-size:.78rem;line-height:1.4}
  }
  @container bulk-list (60rem <= width < 66rem) {
    /* Only reserve space for the full set when all eight standard columns need it. */
    .results-table:has(thead th:nth-child(8)) { --domain-width:min(21cqi,100cqi - 49rem); }
  }
</style>
