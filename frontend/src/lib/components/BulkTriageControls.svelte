<script lang="ts">
  import type { DefensiveRuleOverlap } from '../../../../packages/interchange/defensive-indicator-export.mts';
  import type { BulkSortDirection, BulkSortKey } from '#lib/analysis/bulk-sort.ts';
  import { ageLabels, mailLabels, signalOptions, sourceLabels } from '#lib/analysis/bulk-filter-labels.ts';
  import type { BulkAgeFilter, BulkGroupBy, BulkLifecycleFilter, BulkMailFilter, BulkSourceFilter } from '#lib/analysis/bulk-triage.ts';

  type Filter = 'all' | 'available' | 'registered' | 'high_risk' | 'trusted' | 'profile_unevaluated' | 'errors';
  type IndicatorFormat = 'domains' | 'hosts' | 'dnsmasq' | 'rpz' | 'stix' | 'misp';
  type Counts = Record<Filter, number>;

  const filterKeys: Filter[] = ['all', 'available', 'registered', 'high_risk', 'trusted', 'profile_unevaluated', 'errors'];

  let {
    outputOnly = false,
    counts,
    filter,
    setFilter,
    running,
    retryErrors,
    exportCsv,
    indicatorFormat,
    setIndicatorFormat,
    exportIndicators,
    indicatorCount,
    indicatorScopeOverlaps,
    indicatorEligibilityAvailable,
    indicatorProfileContextUnavailableCount,
    indicatorWildcards,
    setIndicatorWildcards,
    selectedIndicatorCount,
    mutationFilter,
    setMutationFilter,
    mutationOptions,
    signalFilters,
    toggleSignal,
    clearFilters,
    sortKey,
    sortDirection,
    setSortKey,
    setSortDirection,
    indicatorStatus,
    riskComparisonSummary,
    matchedCount,
    resultCount,
    visibleCount,
    currentPage,
    pageCount,
    watchlistName,
    setWatchlistName,
    saveResults,
    saveSelectedResults,
    saveStatus,
    sourceFilter,
    reviewFilter,
    setSourceFilter,
    lifecycleFilter,
    setLifecycleFilter,
    ageFilter,
    setAgeFilter,
    mailFilter,
    setMailFilter,
    registrarFilter,
    setRegistrarFilter,
    caseDispositionFilter,
    setCaseDispositionFilter,
    groupBy,
    setGroupBy,
    advancedFilterOptions,
    selectedCount,
    hiddenSelectedCount = 0,
    monitorAllBlockedCount,
    monitorSelectedBlockedCount,
    selectFiltered,
    clearFilteredSelection,
    exportSelectedCsv,
    deepRescanSelected,
    createCasesSelected,
    setSelectedDisposition,
    caseMutationBusy = false,
    caseOptions,
    profileContextState,
    shortlistAvailable = true,
    caseAvailable = true,
    reviewAvailable = true,
  }: {
    outputOnly?: boolean;
    counts: Counts;
    filter: Filter;
    setFilter: (value: Filter) => void;
    running: boolean;
    retryErrors: () => void | Promise<void>;
    exportCsv: () => void;
    indicatorFormat: IndicatorFormat;
    setIndicatorFormat: (value: IndicatorFormat) => void;
    exportIndicators: () => void;
    indicatorCount: number;
    indicatorScopeOverlaps: readonly DefensiveRuleOverlap[];
    indicatorEligibilityAvailable: boolean;
    indicatorProfileContextUnavailableCount: number;
    indicatorWildcards: boolean;
    setIndicatorWildcards: (value: boolean) => void;
    selectedIndicatorCount: number;
    mutationFilter: string;
    setMutationFilter: (value: string) => void;
    mutationOptions: Array<{ value: string; label: string }>;
    signalFilters: Set<string>;
    toggleSignal: (value: string) => void;
    clearFilters: () => void;
    sortKey: BulkSortKey;
    sortDirection: BulkSortDirection;
    setSortKey: (value: BulkSortKey) => void;
    setSortDirection: (value: BulkSortDirection) => void;
    indicatorStatus: string;
    riskComparisonSummary: string;
    matchedCount: number;
    resultCount: number;
    visibleCount: number;
    currentPage: number;
    pageCount: number;
    watchlistName: string;
    setWatchlistName: (value: string) => void;
    saveResults: () => void;
    saveSelectedResults: () => void;
    saveStatus: string;
    sourceFilter: BulkSourceFilter;
    reviewFilter: string;
    setSourceFilter: (value: BulkSourceFilter) => void;
    lifecycleFilter: BulkLifecycleFilter;
    setLifecycleFilter: (value: BulkLifecycleFilter) => void;
    ageFilter: BulkAgeFilter;
    setAgeFilter: (value: BulkAgeFilter) => void;
    mailFilter: BulkMailFilter;
    setMailFilter: (value: BulkMailFilter) => void;
    registrarFilter: string;
    setRegistrarFilter: (value: string) => void;
    caseDispositionFilter: string;
    setCaseDispositionFilter: (value: string) => void;
    groupBy: BulkGroupBy;
    setGroupBy: (value: BulkGroupBy) => void;
    advancedFilterOptions: { lifecycle: BulkLifecycleFilter[]; registrars: string[]; caseDispositions: string[] };
    selectedCount: number;
    /** Selected results that the filters hide, which selection actions leave out. */
    hiddenSelectedCount?: number;
    monitorAllBlockedCount: number;
    monitorSelectedBlockedCount: number;
    selectFiltered: () => void | Promise<void>;
    clearFilteredSelection: () => void | Promise<void>;
    exportSelectedCsv: () => void | Promise<void>;
    deepRescanSelected: () => void | Promise<void>;
    createCasesSelected: () => void | Promise<void>;
    setSelectedDisposition: (value: string) => void | Promise<void>;
    caseMutationBusy?: boolean;
    caseOptions: ReadonlyArray<{ value: string; label: string }>;
    profileContextState: 'loading' | 'ready' | 'unavailable';
    shortlistAvailable?: boolean;
    caseAvailable?: boolean;
    reviewAvailable?: boolean;
  } = $props();

  let filterPanelOpen = $state(false);
  let mobileOutput = $state(false);
  const outputPanelOpen = $derived(outputOnly || mobileOutput);
  const activeFilterCount = $derived(
    (filter === 'all' ? 0 : 1)
    + (mutationFilter ? 1 : 0)
    + signalFilters.size
    + (sourceFilter ? 1 : 0)
    + (lifecycleFilter ? 1 : 0)
    + (ageFilter ? 1 : 0)
    + (mailFilter ? 1 : 0)
    + (registrarFilter ? 1 : 0)
    + (caseAvailable && caseDispositionFilter ? 1 : 0)
    + (reviewAvailable && reviewFilter ? 1 : 0),
  );

</script>

<div class="triage-head">
  {#if !outputOnly}<div class="filters desktop-filter-row" role="group" aria-label="Bulk result filters">{#each filterKeys as key}<button class={['btn', { active: filter === key }]} aria-pressed={filter === key} onclick={() => setFilter(key)}>{key[0]!.toUpperCase()}{key.slice(1).replaceAll('_', ' ')} <span>{counts[key]}</span></button>{/each}</div>{/if}

    <div id="bulk-output-tools" class={['triage-actions', { 'mobile-collapsed': !outputPanelOpen }]}>
    {#if counts.errors}<button class="btn" onclick={retryErrors} disabled={running || profileContextState === 'loading'}>Retry errors</button>{/if}
    <button class="btn" onclick={exportCsv}>Export CSV</button>
    <label class="indicator-format">Defensive format<select value={indicatorFormat} onchange={(event) => setIndicatorFormat(event.currentTarget.value as IndicatorFormat)}><option value="domains">Domains</option><option value="hosts">Hosts file</option><option value="dnsmasq">dnsmasq</option><option value="rpz">RPZ</option><option value="stix">STIX 2.1</option><option value="misp">MISP event JSON</option></select></label>
    {#if indicatorFormat === 'rpz'}<label class="wildcard-choice choice"><input type="checkbox" checked={indicatorWildcards} onchange={(event) => setIndicatorWildcards(event.currentTarget.checked)}><span>Include wildcard subdomains</span></label>{/if}
    <button class="btn" onclick={exportIndicators} disabled={profileContextState !== 'ready' || !indicatorEligibilityAvailable || !indicatorCount}>{indicatorEligibilityAvailable?`Export ${indicatorCount} reviewed indicator${indicatorCount===1?'':'s'}`:'Indicator eligibility unavailable'}</button>
  </div>
</div>
{#if !outputOnly}<div class="mobile-review-bar">
  <div class="mobile-review-controls">
    <label class="field mobile-sort">Sort<select aria-label="Mobile result sort" value={sortKey} onchange={(event) => setSortKey(event.currentTarget.value as BulkSortKey)}><option value="risk">Risk</option><option value="domain">Domain</option><option value="availability">Registration</option><option value="confidence">Confidence</option><option value="activity">Website</option><option value="registrar">Registrar</option><option value="created">Creation date</option><option value="mutation">Mutation</option></select></label>
    <button class="btn mobile-panel-toggle" type="button" aria-controls="bulk-advanced-filter-panel" aria-expanded={filterPanelOpen} onclick={() => filterPanelOpen = !filterPanelOpen}>Filters <span>{activeFilterCount}</span></button>
    <button class="btn mobile-panel-toggle" type="button" aria-controls="bulk-output-tools" aria-expanded={outputPanelOpen} onclick={() => mobileOutput = !mobileOutput}>Actions</button>
  </div>
</div>
{/if}
<p class={['review-note', { 'mobile-collapsed': !outputPanelOpen }]}>Defensive exports use only shortlisted domains with a Suspicious or Confirmed abuse case disposition. {#if !caseAvailable}Case dispositions could not be read, so indicator eligibility is unavailable.{:else if shortlistAvailable}{selectedIndicatorCount} shortlisted domain{selectedIndicatorCount === 1 ? ' is' : 's are'} in the current result set.{indicatorProfileContextUnavailableCount?` ${indicatorProfileContextUnavailableCount} selected row${indicatorProfileContextUnavailableCount===1?' is':'s are'} excluded because Brand Profile context is unavailable.`:''}{:else} Shortlist membership could not be read, so its count and selection state are unavailable.{/if} A review manifest and rollback set are downloaded with the indicator file.</p>
{#if indicatorEligibilityAvailable && indicatorScopeOverlaps.length}
  <div class={['rule-scope', { 'mobile-collapsed': !outputPanelOpen }]}>
    <p role="status">{indicatorScopeOverlaps.length} {indicatorScopeOverlaps.length === 1 ? 'rule is' : 'rules are'} excluded because the selected format can affect a known hostname. Choose an exact-host format to review them again.</p>
    <ul aria-label="Defensive rules excluded for overlapping scope">
      {#each indicatorScopeOverlaps.slice(0, 8) as overlap (overlap.domain)}
        <li><strong>{overlap.domain}</strong> can also cover <strong>{overlap.hostname}</strong> ({overlap.role}).</li>
      {/each}
    </ul>
    {#if indicatorScopeOverlaps.length > 8}<p>{indicatorScopeOverlaps.length - 8} more rules omitted.</p>{/if}
  </div>
{/if}
{#if !outputOnly}<div id="bulk-advanced-filter-panel" class={['advanced-filter-panel', { 'mobile-collapsed': !filterPanelOpen }]}>
  <div class="advanced-filters">
  <label class="field">Mutation<select value={mutationFilter} onchange={(event) => setMutationFilter(event.currentTarget.value)}><option value="">All mutations</option>{#each mutationOptions as mutation}<option value={mutation.value}>{mutation.label}</option>{/each}</select></label>
  <label class="field">Source coverage<select value={sourceFilter} onchange={(event) => setSourceFilter(event.currentTarget.value as BulkSourceFilter)}>{#each Object.entries(sourceLabels) as [value, label]}<option {value}>{label}</option>{/each}</select></label>
  <label class="field">Lifecycle<select value={lifecycleFilter} onchange={(event) => setLifecycleFilter(event.currentTarget.value as BulkLifecycleFilter)}><option value="">Any lifecycle</option>{#each advancedFilterOptions.lifecycle as value}<option value={value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
  <label class="field">Registration age<select value={ageFilter} onchange={(event) => setAgeFilter(event.currentTarget.value as BulkAgeFilter)}>{#each Object.entries(ageLabels) as [value, label]}<option {value}>{label}</option>{/each}</select></label>
  <label class="field">Mail posture<select value={mailFilter} onchange={(event) => setMailFilter(event.currentTarget.value as BulkMailFilter)}>{#each Object.entries(mailLabels) as [value, label]}<option {value}>{label}</option>{/each}</select></label>
  <label class="field">Registrar<select value={registrarFilter} onchange={(event) => setRegistrarFilter(event.currentTarget.value)}><option value="">Any registrar</option>{#each advancedFilterOptions.registrars as value}<option value={value}>{value}</option>{/each}</select></label>
  <label class="field">Case state<select value={caseAvailable?caseDispositionFilter:''} onchange={(event) => setCaseDispositionFilter(event.currentTarget.value)} disabled={!caseAvailable}><option value="">{caseAvailable?'Any case state':'Case evidence unavailable'}</option>{#if caseAvailable}{#each advancedFilterOptions.caseDispositions as value}<option value={value}>{value === 'untracked' ? 'No case' : value.replaceAll('_', ' ')}</option>{/each}{/if}</select></label>
  <label class="field">Group summary<select value={groupBy} onchange={(event) => setGroupBy(event.currentTarget.value as BulkGroupBy)}><option value="">No grouping</option><option value="mutation">Mutation family</option><option value="tld">TLD</option><option value="registrar">Registrar</option><option value="nameserver">Nameserver set</option></select></label>
  <label class="field desktop-sort-control">Sort<select aria-label="Desktop result sort" value={sortKey} onchange={(event) => setSortKey(event.currentTarget.value as BulkSortKey)}><option value="risk">Risk</option><option value="domain">Domain</option><option value="availability">Registration</option><option value="confidence">Confidence</option><option value="activity">Website</option><option value="registrar">Registrar</option><option value="created">Creation date</option><option value="mutation">Mutation</option></select></label>
  <label class="field">Order<select value={String(sortDirection)} onchange={(event) => setSortDirection(Number(event.currentTarget.value) === 1 ? 1 : -1)}><option value="-1">Descending</option><option value="1">Ascending</option></select></label>
  <div class="signal-filters" role="group" aria-label="Evidence filters">{#each signalOptions as option}<button class={['btn small', { active: signalFilters.has(option[0]) }]} aria-pressed={signalFilters.has(option[0])} onclick={() => toggleSignal(option[0])}>{option[1]}</button>{/each}</div>
  <button class="btn" onclick={clearFilters} disabled={filter === 'all' && !mutationFilter && !signalFilters.size && !sourceFilter && !lifecycleFilter && !ageFilter && !mailFilter && !registrarFilter && !caseDispositionFilter && !reviewFilter}>Clear filters</button>
  </div>
</div>
{/if}
{#if indicatorStatus}<p class="indicator-status" role="status" aria-live="polite">{indicatorStatus}</p>{/if}
{#if !outputOnly}<p class="risk-comparability-note" role="note"><strong>Risk comparability:</strong> {riskComparisonSummary} Exact retained model and factor details remain available from each row.</p>
<div class="results-status">
  <p>{matchedCount} of {resultCount} result{resultCount === 1 ? '' : 's'} matched · showing {visibleCount} on page {currentPage} of {pageCount}</p>
  <button class="btn" onclick={selectFiltered} disabled={!matchedCount || !shortlistAvailable}>Select matched</button>
</div>
{#if resultCount > matchedCount}<p class="hidden-scope" role="note">Filters hide {resultCount - matchedCount} of {resultCount} results. Export CSV, Save to Monitor and Retry errors still use every result.</p>{/if}
{#if shortlistAvailable&&selectedCount}
<section id="bulk-selection-summary" tabindex="-1" class="selection-actions" aria-labelledby="selection-actions-title">
  <div>
    <strong id="selection-actions-title">{selectedCount} selected in the filtered set</strong>
    <span>Only selected rows are included in these actions.{hiddenSelectedCount ? ` ${hiddenSelectedCount} selected ${hiddenSelectedCount === 1 ? 'row that filters hide is' : 'rows that filters hide are'} left out.` : ''}</span>
  </div>
  <div class="action-row">
    <button class="btn" onclick={clearFilteredSelection} disabled={!selectedCount || !shortlistAvailable}>Clear filtered selection</button>
    <button class="btn" onclick={exportSelectedCsv} disabled={!selectedCount}>Export selected CSV</button>
    <button class="btn" onclick={deepRescanSelected} disabled={!selectedCount || running || profileContextState === 'loading'}>Deep rescan selected</button>
    <button class="btn" onclick={createCasesSelected} disabled={!selectedCount || !caseAvailable}>Create cases</button>
    <label class="field disposition">Set case state<select onchange={(event) => { const value = event.currentTarget.value; if (value) void setSelectedDisposition(value); event.currentTarget.value = ''; }} disabled={!selectedCount || !caseAvailable || caseMutationBusy}><option value="">{caseMutationBusy ? 'Updating cases…' : 'Choose state'}</option>{#each caseOptions as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
  </div>
</section>
{/if}
{/if}
<div class={['save-watchlist', { 'mobile-collapsed': !outputPanelOpen }]}><input aria-label="Watchlist name" value={watchlistName} oninput={(event) => setWatchlistName(event.currentTarget.value)} placeholder="Watchlist name"><button class="btn" onclick={saveSelectedResults} disabled={profileContextState !== 'ready' || !selectedCount || monitorSelectedBlockedCount>0}>Save selected</button><button class="btn" onclick={saveResults} disabled={profileContextState !== 'ready' || monitorAllBlockedCount>0}>Save to Monitor</button><span role="status" aria-live="polite">{saveStatus}{#if selectedCount && monitorSelectedBlockedCount} {monitorSelectedBlockedCount} selected row{monitorSelectedBlockedCount===1?' requires':'s require'} a local rescan before a selected Monitor save.{/if}{#if monitorAllBlockedCount} {monitorAllBlockedCount} result row{monitorAllBlockedCount===1?' requires':'s require'} a local rescan before an aggregate Monitor save.{/if}</span></div>

<style>
  .rule-scope{font-size:var(--text-xs);overflow-wrap:anywhere;min-width:0;margin-block:.5rem}
  .rule-scope p,.rule-scope ul{margin-block:.3rem}
  .triage-head{display:flex;min-width:0;justify-content:space-between;gap:14px}
  .filters,.triage-head>div{display:flex;min-width:0;flex-wrap:wrap;gap:6px}
  .mobile-review-bar{display:none}
  .filters button{overflow-wrap:normal;word-break:normal}
  .filters span{color:var(--muted);font-weight:400}
  .filters .active span{color:inherit}
  .indicator-format{display:flex;min-width:0;align-items:center;gap:6px;padding:0 4px 0 10px;border:1px solid var(--border);border-radius:var(--radius-sm);color:var(--muted);font:600 var(--text-2xs) var(--mono)}
  .indicator-format select{min-width:0;min-height:32px;border:0;background-color:var(--panel-raised);font-size:var(--text-2xs)}
  .indicator-status{color:var(--amber)!important}
  .risk-comparability-note{margin:10px 0 0;padding:9px 10px;border-left:3px solid var(--muted);background:color-mix(in srgb,var(--muted) 5%,transparent);line-height:1.5}
  .risk-comparability-note strong{color:var(--text)}
  .review-note{margin:10px 0 0;padding:9px 10px;border-left:3px solid var(--amber);background:rgb(var(--amber-rgb) / .05)}
  .wildcard-choice{min-height:var(--control-h);padding:0 9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);font-size:var(--text-2xs)}
  .advanced-filter-panel{margin-top:12px}
  .advanced-filters{display:flex;flex-wrap:wrap;gap:10px;align-items:end;padding:12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .advanced-filters select{min-width:200px}
  .signal-filters{display:flex;flex-wrap:wrap;gap:5px}
  .selection-actions{display:grid;gap:10px;margin-top:12px;padding:12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .selection-actions strong,.selection-actions span{display:block}
  .selection-actions span{margin-top:3px;color:var(--muted);font-size:var(--text-2xs)}
  .action-row{display:flex;flex-wrap:wrap;gap:7px;align-items:end}
  .disposition select{min-width:160px}
  p{color:var(--muted);font-size:var(--text-xs)}
  .results-status{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px}
  .results-status p,.hidden-scope{margin:0}
  .hidden-scope{margin-top:8px}
  .selection-actions:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .save-watchlist{display:grid;grid-template-columns:minmax(180px,280px) auto auto 1fr;gap:8px;align-items:center;margin:12px 0}
  .save-watchlist input{min-height:var(--control-h)}
  .save-watchlist span{color:var(--muted);font-size:var(--text-xs)}
  @media(max-width:700px){
    .triage-head{display:block}
    .desktop-filter-row{display:grid!important;grid-template-columns:repeat(auto-fit,minmax(min(100%,7rem),1fr));gap:6px;margin-bottom:8px}
    .mobile-review-bar{display:grid;gap:8px}
    .desktop-filter-row button{min-width:0;padding-inline:7px;font-size:var(--text-2xs)}
    .mobile-review-controls{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;align-items:end}
    .mobile-sort{min-width:0}
    .mobile-sort select{width:100%;min-width:0;min-height:36px}
    .mobile-panel-toggle{min-height:36px;padding-inline:9px}
    .mobile-panel-toggle span{color:var(--muted);font-weight:400}
    .triage-actions{display:grid;width:100%;grid-template-columns:minmax(0,1fr)}
    .triage-actions>*{width:100%;min-width:0}
    .indicator-format{justify-content:space-between;min-height:var(--control-h)}
    .advanced-filter-panel{padding:10px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
    .advanced-filters{margin-top:10px;padding:0;border:0;background:transparent}
    .advanced-filters select{width:100%;min-width:0}
    .desktop-sort-control{display:none}
    .mobile-collapsed{display:none!important}
    .results-status{align-items:stretch;flex-direction:column;gap:7px}
    .results-status .btn{width:100%}
    .selection-actions{padding:10px}
    .action-row{display:grid;grid-template-columns:1fr}
    .action-row>*{width:100%;min-width:0}
    .save-watchlist{grid-template-columns:1fr}
  }
  @media(min-width:901px){.triage-actions.mobile-collapsed,.review-note.mobile-collapsed,.rule-scope.mobile-collapsed,.save-watchlist.mobile-collapsed{display:none}}
</style>
