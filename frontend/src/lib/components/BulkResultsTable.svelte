<script lang="ts">
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { horizontalKeyboardScroll } from '#lib/horizontal-keyboard-scroll.ts';
  import { borderSize, contentSize, UNMEASURED } from '#lib/resize-entry.ts';
  import DomainReading from '#lib/components/DomainReading.svelte';
  import DisclosureToggleIcon from './DisclosureToggleIcon.svelte';
  import FieldGuide from './FieldGuide.svelte';
  import { onDestroy, tick } from 'svelte';
  import { LOOKUP_INVALID_QUERY_MESSAGE } from '#lib/analysis/lookup-response.ts';
  import { CT_DATE_LABELS } from '../../../../packages/investigation/ct-results.mts';
  import { EVIDENCE_INELIGIBLE_LABELS } from '../../../../packages/evidence/evidence-eligibility.mts';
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
  import { BULK_RESULT_COLUMNS, DEFAULT_BULK_RESULT_COLUMNS, type BulkResultColumn } from '../../../../packages/workspace/bulk-columns.mts';

  type CaseOption = Readonly<{ value: string; label: string }>;
  let {
    rows,
    compact = false,
    setCompact,
    columns = DEFAULT_BULK_RESULT_COLUMNS,
    emptyListColumns = [],
    setColumns,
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
    /** Facts only: a row shows its controls once its details are open. Narrow lists always read this way. */
    compact?: boolean;
    setCompact: (value: boolean) => void;
    columns?: readonly BulkResultColumn[];
    emptyListColumns?: readonly BulkResultColumn[];
    setColumns: (value: BulkResultColumn[]) => void;
    /** The page's one exact-domain grouping of its loaded Case snapshot. */
    caseGroups: ReadonlyMap<string, readonly CaseRecord[]>;
    selectIncident: (domain: string, id: string) => boolean;
    sortKey: SortKey;
    sortDirection: 1 | -1;
    setSort: (value: SortKey) => void;
    toggleSaved: (resultIndex: number) => void;
    caseOptions: readonly CaseOption[];
    setDisposition: (resultIndex: number, value: string) => void;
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

  let tableRoot: HTMLDivElement;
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
  function caseActionOwnsFocus(initiator: HTMLElement | null): boolean {
    const active = document.activeElement;
    return !active || active === document.body || active === document.documentElement || active === initiator;
  }
  $effect(() => {
    const pending = pendingCaseFocus;
    if (!pending || !rows.some((row) => row.domain === pending.domain && row.caseRecord)) return;
    void tick().then(() => {
      if (pendingCaseFocus !== pending) return;
      endPendingCaseFocus(pending);
      if (!caseActionOwnsFocus(pending.initiator)) return;
      const disposition = [...(tableRoot?.querySelectorAll<HTMLSelectElement>('select.case-disp') ?? [])]
        .find((control) => control.getAttribute('aria-label') === `Disposition for ${pending.domain}`);
      disposition?.focus();
    });
  });
  // Each explanation sits with the column that it explains.
  const COLUMN_NOTES: Readonly<Record<BulkResultColumn, string>> = {
    registration: 'Whether registration evidence shows that the name is registered, and how much confidence it supports.',
    risk: 'A triage order based on the signals that were observed. It is not a verdict, and results from different models are not compared.',
    website: 'What the website and mail checks recorded. A Fast lookup does not collect them.',
    registrar: 'The company named in the registration data.',
    created: 'The creation date, with the publication that supplied it.',
    mutation: 'How a generated name differs from its reference name.',
    review: 'Your progress on this row. It does not change the evidence.',
    case: 'The Case saved for exactly this domain, if there is one.',
  };
  const REVIEW_LABELS: Readonly<Record<string, string>> = { unreviewed: 'Unreviewed', reviewing: 'Reviewing', reviewed: 'Reviewed', deferred: 'Deferred' };
  const removableColumns = $derived(BULK_RESULT_COLUMNS.filter(({id}) =>
    columns.includes(id) && emptyListColumns.includes(id)));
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

</script>


{#if unavailableSources.length}<p class="local-source-warning">Some workspace actions are unavailable ({unavailableSources.join(', ')}). Controls are disabled only where their saved collection could not be read; result inspection remains available.</p>
{:else if loadingSources.length}<p class="local-source-warning" role="status" aria-live="polite">Loading workspace {loadingSources.join(' and ')} actions. Result inspection remains available.</p>
{/if}
<div class="result-layout">
<div class="list-tools">
  {#if sharedModel}<p class="model-context">{sharedModel} · comparable cohort</p>{/if}
  <label class="compact-choice"><input type="checkbox" checked={compact} onchange={(event) => setCompact(event.currentTarget.checked)}> Compact reading</label>
  <details class="column-picker">
    <summary class="utility-action">Columns and terms{#if columns.length < BULK_RESULT_COLUMNS.length}{` · ${BULK_RESULT_COLUMNS.length - columns.length} hidden`}{/if}</summary>
    <fieldset>
      <legend>Show in the result list</legend>
      {#each BULK_RESULT_COLUMNS as column}
        <div><label><input type="checkbox" checked={columns.includes(column.id)} aria-describedby={`bulk-column-${column.id}`} onchange={(event) => setColumns(event.currentTarget.checked ? [...columns, column.id] : columns.filter((id) => id !== column.id))}>{column.label}</label>
          <small id={`bulk-column-${column.id}`}>{COLUMN_NOTES[column.id]}</small></div>
      {/each}
    </fieldset>
    <p>Domain and actions stay available. This only changes the List view, not evidence or exports. Save a review view to reuse these choices.</p>
    <div class="toolbar">
      <button type="button" class="btn small" onclick={() => setColumns(BULK_RESULT_COLUMNS.map(({ id }) => id))}>Show all columns</button>
      <button type="button" class="btn small" disabled={!removableColumns.length}
        onclick={() => setColumns(columns.filter(id => !emptyListColumns.includes(id)))}>
        Hide empty columns{#if removableColumns.length}{` (${removableColumns.map(({label}) => label).join(', ')})`}{/if}
      </button>
    </div>
    <FieldGuide terms={['Fast lookup', 'Deep lookup', 'Authoritative evidence']} />
  </details>
</div>
<!-- svelte-ignore a11y_no_noninteractive_tabindex -- keyboard users can scroll the named region when the table exceeds its frame. -->
<div class={['table-wrap results-table', { 'compact-reading': compact }]} bind:this={tableRoot}
  role="region" aria-label="Scrollable result columns" tabindex={scrollable ? 0 : undefined} {@attach horizontalKeyboardScroll}
  bind:contentRect={null, rect => { frame = contentSize(rect); }}>
  <table bind:borderBoxSize={null, boxes => { table = borderSize(boxes); }}>
    <thead><tr>
      <th aria-sort={sortKey === 'domain' ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}><span class="sort-label" aria-hidden="true">Sort by</span><button class="sort" onclick={() => setSort('domain')}>Domain {#if sortKey === 'domain'}<IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />{/if}</button></th>
      {#if columns.includes('registration')}<th aria-sort={sortKey === 'availability' ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}><button class="sort" onclick={() => setSort('availability')}>Registration {#if sortKey === 'availability'}<IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />{/if}</button></th>{/if}
      {#if columns.includes('risk')}<th aria-sort={sortKey === 'risk' ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}><button class="sort" onclick={() => setSort('risk')}>Risk {#if sortKey === 'risk'}<IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />{/if}</button></th>{/if}
      {#if columns.includes('website')}<th aria-sort={sortKey === 'activity' ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}><button class="sort" onclick={() => setSort('activity')}>Website {#if sortKey === 'activity'}<IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />{/if}</button></th>{/if}
      {#if columns.includes('registrar')}<th aria-sort={sortKey === 'registrar' ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}><button class="sort" onclick={() => setSort('registrar')}>Registrar {#if sortKey === 'registrar'}<IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />{/if}</button></th>{/if}
      {#if columns.includes('created')}<th aria-sort={sortKey === 'created' ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}><button class="sort" onclick={() => setSort('created')}>Created {#if sortKey === 'created'}<IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />{/if}</button></th>{/if}
      {#if columns.includes('mutation')}<th aria-sort={sortKey === 'mutation' ? (sortDirection === 1 ? 'ascending' : 'descending') : 'none'}><button class="sort" onclick={() => setSort('mutation')}>Mutation {#if sortKey === 'mutation'}<IntelligenceIcon name={sortDirection === 1 ? 'arrow-up' : 'arrow-down'} size={14} />{/if}</button></th>{/if}
      {#if columns.includes('review')}<th>Row review</th>{/if}
      {#if columns.includes('case')}<th>Case disposition</th>{/if}
      {#if hasDraftActions}<th class="actions-heading">Actions</th>{/if}
    </tr></thead>
    <tbody>
      {#each rows as row}
        {const incidents = $derived(casesInGroup(caseGroups,row.domain))}
        {const expanded = $derived(disclosures.row.has(row.domain))}
        {const riskOpen = $derived(columns.includes('risk') && disclosures.risk.has(row.domain))}
        {const panelId = $derived(`bulk-risk-${row.resultIndex}`)}
        <tr id={`bulk-result-${row.resultIndex}`} tabindex="-1" class={{
          'error-row': row.errorRow,
          'trusted-row': Boolean(row.trusted),
          'mobile-expanded': expanded,
          'risk-expanded': riskOpen,
          chosen: shortlistAvailable && row.shortlisted,
        }}>
          <td data-label="Domain">{#if comparisonTarget?.resultIndex === row.resultIndex}<div class="comparison-target"><p role="status">{comparisonTarget.message}</p><button type="button" class="btn small" onclick={comparisonTarget.onReturn}>Return to comparison</button></div>{/if}<div class="domain-cell"><div class="domain"><button class={['star', { unavailable: !shortlistAvailable }]} disabled={!shortlistAvailable} aria-label={shortlistAvailable?`${row.shortlisted ? 'Remove' : 'Add'} ${row.domain} ${row.shortlisted ? 'from' : 'to'} shortlist`:shortlistSourceState==='loading'?`Shortlist state loading for ${row.domain}`:shortlistSourceState==='idle'?`Shortlist state not loaded for ${row.domain}`:`Shortlist state unavailable for ${row.domain}`} aria-pressed={shortlistAvailable?row.shortlisted:undefined} onclick={() => toggleSaved(row.resultIndex)}><IntelligenceIcon name={shortlistAvailable ? (row.shortlisted ? 'star-filled' : 'star') : shortlistSourceState === 'loading' ? 'ellipsis' : 'minus'} size={16} /></button><div class="domain-content">
                <button class="open-lookup" data-open-lookup type="button" aria-label={`Open Lookup for ${row.domain}`} title={`Open Lookup for ${row.domain}`} onclick={() => inspectDomain(row.resultIndex)}>
                  <strong><DomainReading name={row.domain} /></strong>
                </button>
                {#if shortlistSourceState === 'loading'}<small class="source-unavailable">Shortlist loading</small>{:else if shortlistSourceState === 'idle'}<small class="source-unavailable">Shortlist not loaded</small>{:else if !shortlistAvailable}<small class="source-unavailable">Shortlist unavailable</small>{/if}{#if row.unicodeDomain}<small class="idn-label">Unicode: {row.unicodeDomain}</small>{/if}{#if row.mixedScript}<small class="warn-label">Mixed writing scripts</small>{/if}{#if row.referenceMatch}<small class="warn-label">Official-domain skeleton match</small>{/if}{#if row.trusted}<small class="trusted-label">{row.trusted}</small>{/if}{#if !row.profileContextReady}<small class="warn-label">Brand Profile context unevaluated{row.profileContextLimitation ? ` — ${row.profileContextLimitation}` : ''}</small>{/if}{#if row.faviconMatch}<small class="danger-label">Favicon match</small>{:else if row.faviconNearMatch}<small class="warn-label">Favicon near-match</small>{/if}{#if row.reusesOfficialAssets}<small class="warn-label">Observed official-asset relationship</small>{/if}{#if row.hasPasswordField}<small class="warn-label">Password field</small>{/if}{#if row.phishingLanguageMatch}<small class="danger-label">Matched phishing-language pattern</small>{/if}{#if row.ct?.priorRegistration.state === 'earlier_observation'}<small class="warn-label">Certificate logged before current registration</small>{/if}{#if row.popularity}<small class="popularity-label">Ranked #{row.popularity.rank.toLocaleString()} in selected list · <span class="list-digest">sha256:{row.popularity.listSha256.slice(0, 12)}</span></small>{/if}{#if row.ct}<details class="ct-source"><summary>Certificate Transparency</summary><div class="ct-source-detail">{#if row.ct.firstObservedAt}<span>{CT_DATE_LABELS.firstObserved} <time datetime={row.ct.firstObservedAt}>{row.ct.firstObservedAt.slice(0, 10)}</time></span>{/if}{#if row.ct.lastObservedAt}<span>{CT_DATE_LABELS.lastObserved} <time datetime={row.ct.lastObservedAt}>{row.ct.lastObservedAt.slice(0, 10)}</time></span>{/if}{#if row.ct.validityRange}<span>{CT_DATE_LABELS.validityRange} <time datetime={row.ct.validityRange.first}>{row.ct.validityRange.first.slice(0, 10)}</time>{#if row.ct.validityRange.last !== row.ct.validityRange.first} to <time datetime={row.ct.validityRange.last}>{row.ct.validityRange.last.slice(0, 10)}</time>{/if} (context only)</span>{/if}<span>{row.ct.hostnameCount} observed hostname{row.ct.hostnameCount === 1 ? '' : 's'}</span><span>{row.ct.certificateCount} certificate observation{row.ct.certificateCount === 1 ? '' : 's'}</span>{#if row.ct.chronologyContradicted}<span>Not compared with the registration date: {EVIDENCE_INELIGIBLE_LABELS.chronology_contradictory}.</span>{/if}{#each row.ct.priorRegistration.observations as observation (observation.source)}{#if observation.daysBeforeRegistration !== null}<span>{observation.label}: {observation.daysBeforeRegistration} days before the current registration was created{observation.context ? ' (context only)' : ''}</span>{/if}{/each}{#if row.ct.priorRegistration.state !== 'not_comparable'}<span>{row.ct.priorRegistration.limitations[0]}</span>{/if}</div></details>{/if}{#if row.error}<small>{row.error}</small>{/if}</div></div>
            <small class="source-label" data-coverage={row.coverage}>
              {row.coverage === 'complete' ? 'Sources complete' : row.coverage === 'limited' ? 'Limited sources' : 'Sources not recorded'}
            </small>
            <button class="mobile-row-toggle" type="button" aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} details for ${row.domain}`} title={expanded ? 'Hide details' : 'Show details'} onclick={() => changeDisclosure('row', row.domain, !expanded)}><DisclosureToggleIcon {expanded} /></button>
          </div>
          </td>
          {#if columns.includes('registration')}<td data-label="Registration"><span class="state" data-registration-state={row.availability}>{tokenLabel(row.availability)}</span><small class="confidence" data-confidence={row.confidence}>{tokenLabel(row.confidence)} confidence</small></td>{/if}
          {#if columns.includes('risk')}<td data-label="Risk" class={{ high: row.highRisk }}><BulkRiskSummary sharedModel={Boolean(sharedModel)} risk={row.risk} domain={row.domain} open={riskOpen} {panelId} onopenchange={(open) => changeDisclosure('risk', row.domain, open)} /></td>{/if}
          {#if columns.includes('website')}<td class="mobile-secondary" data-label="Website">{row.activity}</td>{/if}
          {#if columns.includes('registrar')}<td class={['mobile-secondary', { placeholder: row.registrar === '—' }]} data-label="Registrar">{row.registrar}</td>{/if}
          {#if columns.includes('created')}<td class={['mobile-secondary', { placeholder: !row.created }]} data-label="Created">{#if row.created}<span><time datetime={row.created.date}>{row.created.readable}</time><small class="source-unavailable">{row.created.source}</small></span>{:else}—{/if}</td>{/if}
          {#if columns.includes('mutation')}<td class={['mobile-secondary', { placeholder: row.mutationLabel === '—' }]} data-label="Mutation">{row.mutationLabel}</td>{/if}
          {#if columns.includes('review')}<td class="mobile-secondary" data-label="Review">{#if reviewAvailable}<span class="fact badge">{REVIEW_LABELS[row.reviewState] ?? row.reviewState}</span><span class="control"><select class="review-state" aria-label={`Review state for ${row.domain}`} value={row.reviewState} onchange={(event) => setReviewState(row.resultIndex, event.currentTarget.value)}><option value="unreviewed">Unreviewed</option><option value="reviewing">Reviewing</option><option value="reviewed">Reviewed</option><option value="deferred">Deferred</option></select></span>{:else if reviewSourceState === 'loading'}<span class="source-unavailable">Review loading</span>{:else if reviewSourceState === 'idle'}<span class="source-unavailable">Not loaded</span>{:else}<span class="source-unavailable">Review unavailable</span>{/if}</td>{/if}
          {#if columns.includes('case')}<td class={['mobile-secondary', { 'no-case': !incidents.length }]} data-label="Case">
            {#if caseSourceState === 'loading'}<span class="source-unavailable">Case loading</span>
            {:else if caseSourceState === 'idle'}<span class="source-unavailable">Case not loaded</span>
            {:else if !caseAvailable}<span class="source-unavailable">Case unavailable</span>
            {:else}
              <span class="fact case-fact">{row.caseRecord ? caseOptions.find(option => option.value === row.caseRecord?.disposition)?.label ?? row.caseRecord.disposition : incidents.length ? `${incidents.length} Cases` : 'No Case'}</span>
              <div class="control">
              {#if incidents.length>1||(incidents.length===1&&!row.caseRecord)}<CasePicker id={`bulk-incident-${row.resultIndex}`} records={incidents} selectedId={row.caseRecord?.id??''} select={(id)=>selectIncident(row.domain,id)} />{/if}
              {#if row.caseRecord}<div class="case-cell"><select class="case-disp" aria-label={`Disposition for ${row.domain}`} value={row.caseRecord.disposition} onchange={(event) => setDisposition(row.resultIndex, event.currentTarget.value)}>{#each caseOptions as option}<option value={option.value}>{option.label}</option>{/each}</select><a class="case-open" href={caseWorkspaceHref(row.caseRecord.id)} aria-label={`Open case for ${row.domain}`}>Open</a></div>
              {:else if row.errorRow && row.error === LOOKUP_INVALID_QUERY_MESSAGE}<span class="source-unavailable">Rejected as not a lookup target</span>
              {:else if !incidents.length}<button class="btn small case-track" aria-label={`Create case for ${row.domain}`} onclick={(event) => void createCase(row.resultIndex, row.domain, event.currentTarget)}><IntelligenceIcon name="plus" size={14} /> Create case</button>{/if}
              </div>
            {/if}
          </td>{/if}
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
<Pagination {currentPage} {pageCount} {setPage} ariaLabel="Bulk result pages" />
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
  .column-picker[open]{flex:1 0 100%}.column-picker summary{min-height:44px;align-content:center;cursor:pointer;font:650 var(--text-xs) var(--font-heading)}.column-picker fieldset{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr));gap:8px 18px;min-width:0;margin:6px 0 10px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm)}.column-picker legend{font:650 var(--text-xs) var(--font-sans)}.column-picker label{display:flex;align-items:center;gap:6px;min-height:32px;font-size:var(--text-sm);cursor:pointer}.column-picker small{display:block;padding-left:22px;color:var(--muted);font-size:var(--text-xs);line-height:1.45}.column-picker input{width:16px;height:16px;min-height:0}.column-picker p{margin:8px 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5;overflow-wrap:anywhere}
  .sort{display:inline-flex;gap:4px;align-items:center;min-height:auto;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-transform:inherit;letter-spacing:inherit;cursor:pointer}
  .local-source-warning{padding:9px 11px;border:1px dotted var(--muted);border-radius:var(--radius-sm);color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .domain{display:flex;gap:7px}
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
  .sort-label { display:none; }
  .placeholder { color:var(--muted); }
  td .source-label { display:flex; gap:.45em; align-items:center; color:var(--muted); }
  .source-label::before { content:""; flex:0 0 1.2em; border-block-start:2px solid var(--accent2); }
  .source-label[data-coverage="limited"]::before { border-block-start:2px dashed var(--amber); }
  .source-label[data-coverage="unrecorded"]::before { border-block-start:1px dotted currentColor; }
  @media screen and (min-height:32rem) {
    @container bulk-list (width >= 66rem) {
      .results-table {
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
  @container bulk-list (width >= 56rem) {
    .results-table:not(.compact-reading) .mobile-row-toggle { display:none; }
    td .source-label { padding-left:31px; }
  }
  @container bulk-list (width >= 66rem) {
    td[data-label="Risk"], td[data-label="Website"] { min-width:7.5rem; }
    .case-cell { min-width:12rem; }
    .review-state { min-width:8rem; }
  }
  @container bulk-list (66rem <= width < 72rem) {
    .results-table :is(th,td) { padding-inline:6px; }
    .results-table thead th { letter-spacing:.02em; }
  }
  .case-open{color:var(--accent);font-size:var(--text-2xs);font-weight:700}
  .case-track{white-space:nowrap}
  .open-lookup,.mobile-row-toggle{min-height:32px;padding:4px 0;border:0;background:none;color:var(--interface-accent);cursor:pointer}
  .open-lookup{display:block;max-width:100%;overflow-wrap:anywhere;text-align:left;text-decoration:underline;text-underline-offset:.2em}
  .open-lookup:is(:hover,:focus-visible){text-decoration-thickness:2px}
  .mobile-row-toggle{display:inline-flex;align-items:center;justify-content:center;min-width:36px}
  th,.draft-actions>a,.draft-actions>button{white-space:nowrap}
  @container bulk-list (width < 66rem) {
    .domain-content{min-width:0}
    .results-table tr.risk-row { display:block; border-top:0; padding:0; }
    .results-table tr.risk-row td { padding:0 var(--space-3) var(--space-3); }
    .results-table tr.risk-expanded { padding-bottom:var(--space-2); }
    .results-table tr > td[data-label="Case"]:has(.case-cell)::before { content:"Case disposition"; }
    .results-table tr > td[data-label="Review"]::before { content:"Row review"; }
    .results-table tr > td.mobile-secondary { overflow-wrap:anywhere }
    .open-lookup,.mobile-row-toggle{min-height:44px}
  }
  @container bulk-list (56rem <= width < 66rem) {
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
  @container bulk-list (width < 56rem) {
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
    .results-table tr:not(.mobile-expanded) > td[data-label="Website"]::before { content:attr(data-label) ": ";display:inline;margin:0;font:inherit;text-transform:none;letter-spacing:normal }
    .results-table tr.mobile-expanded > td:is([data-label="Case"],[data-label="Review"]){grid-column:1/-1;grid-template-columns:minmax(0,1fr);gap:5px}
    .results-table tr:not(.mobile-expanded) td.mobile-secondary { display:block;grid-column:auto; }
    .results-table td.no-actions,.results-table tr:not(.mobile-expanded) td.mobile-secondary:not([data-label="Website"],[data-label="Review"],[data-label="Case"]:not(.no-case)){display:none}
  }
  @container bulk-list (36rem <= width < 56rem) {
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
</style>
