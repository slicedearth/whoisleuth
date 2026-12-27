<script lang="ts">
  import ObservationMenu from './ObservationMenu.svelte';
  import DomainReading from '#lib/components/DomainReading.svelte';
  import Pagination from '#lib/components/Pagination.svelte';
  import { CT_DATE_LABELS } from '#lib/analysis/ct-results.ts';
  import type { CtHistoryObservationState } from '#lib/analysis/ct-history.ts';
  import { onMount,onDestroy, untrack, type Snippet } from 'svelte';
  import { MAX_POPULARITY_LIST_BYTES, POPULARITY_LIMITATION } from '../../../../packages/analysis/popularity-list.mts';
  import { runPopularityListWorker } from '#lib/popularity-list-worker.ts';
  import { keepFocusBelow } from '#lib/visible-focus.ts';

  type CertificateEvidence = {
    certificateCount: number;
    firstObservedAt: string | null;
    lastObservedAt: string | null;
    hostnames: string[];
    validityRange: { first: string; last: string } | null;
  };
  type CandidateRow = {
    domain: string;
    comparisonName: string | null;
    mutationLabel: string;
    reviewCues: string[];
    selected: boolean;
    ctObservationState: CtHistoryObservationState | null;
    unicodeDomain: string;
    scripts: string[];
    mixedScript: boolean;
    referenceDomains: string[];
    seedMatch: string | null;
    certificateEvidence: CertificateEvidence | null;
  };

  let {
    selectedCount,
    candidateCount,
    continueToBulk,
    shortlistSelected,
    shortlisting,
    shortlistLimit,
    shortlistStatus,
    shortlistSaved,
    filter,
    setFilter,
    candidateScope,
    scopeCounts,
    setCandidateScope,
    mutationFilter,
    mutationOptions,
    setMutationFilter,
    candidateSort,
    setCandidateSort,
    structured,
    previousCheckedAt,
    newOnly,
    newCount,
    toggleNewOnly,
    selectMatching,
    selectedVisibleCount,
    reviewControlsActive,
    resetReviewControls,
    rows,
    candidateDomains,
    onpopularitychange,
    visibleCount,
    currentPage,
    pageCount,
    pageSize,onsize,sameStem,regroup,
    setPage,
    toggleCandidate,
    brandRetention,
    calibration,
  }: {
    selectedCount: number;
    candidateCount: number;
    continueToBulk: () => void | Promise<void>;
    shortlistSelected: () => void | Promise<void>;
    shortlisting: boolean;
    shortlistLimit: number;
    shortlistStatus: string;
    shortlistSaved: boolean;
    filter: string;
    setFilter: (value: string) => void;
    candidateScope: string;
    scopeCounts: { reviewCues: number; unicode: number; mixed: number; reference: number; selected: number };
    setCandidateScope: (value: string) => void;
    mutationFilter: string;
    mutationOptions: Array<{ value: string; label: string; count: number }>;
    setMutationFilter: (value: string) => void;
    candidateSort: string;
    setCandidateSort: (value: string) => void;
    structured: boolean;
    previousCheckedAt: string | null;
    newOnly: boolean;
    newCount: number;
    toggleNewOnly: () => void;
    selectMatching: (selected: boolean) => void;
    selectedVisibleCount: number;
    reviewControlsActive: boolean;
    resetReviewControls: () => void;
    rows: CandidateRow[];
    /** Every current candidate, not only the visible page, so ranks survive paging. */
    candidateDomains: readonly string[];
    /** Receives the current list's digest and candidate ranks, or null when no list is in use. */
    onpopularitychange?: (value: Readonly<{ listSha256: string; ranks: ReadonlyMap<string, number> }> | null) => void;
    visibleCount: number;
    currentPage: number;
    pageCount: number;
    pageSize: number; onsize:(n:number)=>void; sameStem:boolean; regroup:(value:boolean)=>void;
    setPage: (page: number) => void;
    toggleCandidate: (domain: string) => void;
    brandRetention?: Snippet;
    calibration?: Snippet;
  } = $props();
  let layout = $state<'table' | 'list' | 'cards'>();
  let wide = $state(false), subject = $state('');
  const gridOpen = $derived(wide && (layout === 'table' || (!layout && candidateCount > pageSize)));
  const candidateFocus=$derived(rows.find(c=>c.domain===subject)??rows[0]);
  onMount(()=>{
    const m=matchMedia('(min-width:901px)');
    const change=()=>wide=m.matches;
    change();m.addEventListener('change',change);
    return ()=>m.removeEventListener('change',change);
  });
  function move(e:KeyboardEvent,i:number){
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const target=e.key==='ArrowDown'?i+1:e.key==='ArrowUp'?i-1:e.key==='Home'?0:e.key==='End'?rows.length-1:-1;
    if(e.key===' '&&rows[i]) {e.preventDefault();toggleCandidate(rows[i].domain);return}
    const next=rows[target];
    if(!next)return;
    e.preventDefault();subject=next.domain;
    document.getElementById('candidate-inspect-'+target)?.focus();
  }
  const listView = $derived(layout === 'list');
  let scroller = $state<HTMLElement>();
  $effect(()=>{
    currentPage; pageSize; sameStem; filter; candidateSort; candidateScope; mutationFilter;
    if(scroller) scroller.scrollTop=0;
  });
  let filtersOpen = $state(false);
  let selectionHeader: HTMLElement;

  function candidateSortGuidance(sort: string, isStructured: boolean): string {
    if (sort === 'review-signals') {
      return `${isStructured ? 'Candidates' : 'Generated candidates'} are ordered by visible review cues, then generation paths and domain.`;
    }
    if (sort === 'certificate-newest') {
      return 'Certificate-log candidates are ordered by their latest retained observation, then domain.';
    }
    if (sort === 'generated') {
      return isStructured ? 'Candidates use their retained source order.' : 'Generated candidates use deterministic generator order.';
    }
    if (sort === 'domain') return 'Candidates are ordered alphabetically by domain.';
    if (sort === 'generation-paths') return 'Candidates with more generation paths appear first, then domains are ordered alphabetically.';
    if (sort === 'reference') return 'Candidates with a source or Brand Profile character match appear first.';
    if (sort === 'mixed') return 'Candidates using mixed writing scripts appear first.';
    return '';
  }

  // The selected file stays in page memory and is never uploaded or saved. A
  // local worker parses it and returns only the current candidates' ranks, so a
  // large list neither blocks the page nor stays in its memory. Each choice,
  // clear or new candidate set starts a new generation, so a slower earlier
  // read cannot replace a later selection or bring back a cleared list.
  let popularityFile = $state<File | null>(null);
  let popularity = $state<{ entries: number; listSha256: string; ranks: ReadonlyMap<string, number> } | null>(null);
  let popularityStatus = $state('');
  let popularityGeneration = 0;
  let popularityController: AbortController | null = null;
  // Regenerating the same candidates does not reread the file.
  let rankedFile: File | null = null, rankedDomains = '';

  function choosePopularityList(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_POPULARITY_LIST_BYTES) {
      stopPopularityRead();
      rankedFile = null;
      popularityFile = null;
      popularity = null;
      popularityStatus = `Popularity lists are limited to ${MAX_POPULARITY_LIST_BYTES / 1024 / 1024} MiB.`;
      return;
    }
    popularity = null;
    popularityFile = file;
  }
  function clearPopularityList() {
    stopPopularityRead();
    rankedFile = null;
    popularityFile = null;
    popularity = null;
    popularityStatus = 'Popularity list cleared.';
  }
  function stopPopularityRead() {
    popularityGeneration += 1;
    popularityController?.abort();
    popularityController = null;
  }
  async function rankCandidates(file: File, domains: readonly string[]) {
    stopPopularityRead();
    const generation = popularityGeneration;
    const controller = new AbortController();
    popularityController = controller;
    if (!popularity) popularityStatus = `Reading ${file.name}…`;
    try {
      const result = await runPopularityListWorker({ kind: 'rank', file, domains }, { signal: controller.signal });
      if (generation !== popularityGeneration) return;
      const count = (value: number, noun: string) => `${value.toLocaleString()} ${noun}${value === 1 ? '' : 's'}`;
      popularity = { entries: result.entries, listSha256: result.listSha256, ranks: new Map(result.ranks) };
      popularityStatus = `Using ${count(result.entries, 'ranked domain')}${result.rejectedLines ? `; ${count(result.rejectedLines, 'unreadable line')} skipped` : ''}${result.truncated ? '; later entries were beyond the limit' : ''}.`;
    } catch (error) {
      if (generation !== popularityGeneration) return;
      rankedFile = null;
      popularityFile = null;
      popularity = null;
      popularityStatus = error instanceof Error ? error.message : 'The popularity list could not be read.';
    } finally {
      if (popularityController === controller) popularityController = null;
    }
  }
  $effect(() => {
    const file = popularityFile, domains = candidateDomains;
    untrack(() => {
      const key = domains.join('\n');
      if (!file || file === rankedFile && key === rankedDomains) return;
      rankedFile = file; rankedDomains = key;
      void rankCandidates(file, domains);
    });
  });
  $effect(() => {
    const current = popularity;
    untrack(() => onpopularitychange?.(current ? { listSha256: current.listSha256, ranks: current.ranks } : null));
  });
  onDestroy(stopPopularityRead);

  function ctObservationLabel(state: CtHistoryObservationState): string {
    if (state === 'first_observed') return 'First local observation';
    if (state === 'reappeared') return 'Reappeared after complete-baseline absence';
    if (state === 'continuing') return 'Continuing from previous complete search';
    if (state === 'history_unknown') return 'Earlier local history incomplete';
    return 'Capped result · continuity unclassified';
  }
</script>

<section class={['results card', { 'table-view':gridOpen }]} aria-labelledby="discover-candidates-title"
  {@attach node => keepFocusBelow(node, () => selectionHeader && getComputedStyle(selectionHeader).position === 'sticky' ? selectionHeader : null).destroy}>
  <header class={['section-head', { 'has-selection': selectedCount > 0 }]} bind:this={selectionHeader}>
    <div><p class="eyebrow">Candidates</p><h2 id="discover-candidates-title" tabindex="-1">{selectedCount} selected of {candidateCount}</h2></div>
    {#if selectedCount || gridOpen}
    <div class="selection-actions">
      <button class="primary" disabled={!selectedCount} aria-label={`Continue to Bulk with ${selectedCount}`} onclick={continueToBulk}>Continue to Bulk</button>
      <button class="btn" onclick={shortlistSelected} disabled={!selectedCount || selectedCount > shortlistLimit || shortlisting}
        aria-describedby={selectedCount > shortlistLimit ? 'discover-shortlist-help discover-shortlist-limit' : 'discover-shortlist-help'}>{shortlisting ? 'Saving shortlist…' : 'Save to shortlist'}</button>
    </div>
    {:else}
      <p class="candidate-note">Select names for Bulk, Shortlist or Brand review.</p>
    {/if}
  </header>
  {#if gridOpen}
    <div class="secondary-actions">
      <p class="candidate-note" id="discover-shortlist-help">Shortlist saves names locally.</p>
      {@render brandRetention?.()}
    </div>
  {:else if selectedCount}<p class="candidate-note" id="discover-shortlist-help">Shortlist saves names locally. No Brand Profile or Lookup needed.</p>{/if}
  {#if selectedCount > shortlistLimit}<p class="candidate-note" id="discover-shortlist-limit">Select at most {shortlistLimit} candidates to save to Shortlist.</p>{/if}
  {#if shortlistStatus}<p class="candidate-note" role="status">{shortlistStatus}</p>{/if}
  {#if shortlistSaved}<a class="shortlist-link" href="/bulk#bulk-shortlist">Open shortlist in Bulk</a>{/if}
  {#if selectedCount && !gridOpen}{@render brandRetention?.()}{/if}
  <div class="toolbar results-toolbar">
    <input value={filter} oninput={(event) => setFilter(event.currentTarget.value)} aria-label="Filter candidates" placeholder={structured ? 'Filter by domain or observed hostname' : 'Filter candidates'}>
    {#if structured && previousCheckedAt}<button class={['btn span-all', { active: newOnly }]} aria-pressed={newOnly} onclick={toggleNewOnly}>Not in prior complete · {newCount}</button>{/if}
    <button class="btn" onclick={() => selectMatching(true)} disabled={!visibleCount}>Select filtered ({visibleCount})</button>
    <button class="btn" onclick={() => selectMatching(false)} disabled={!selectedVisibleCount}>Clear filtered ({selectedVisibleCount})</button>
    {#if reviewControlsActive}<button class="btn span-all" onclick={resetReviewControls}>Reset view</button>{/if}
  </div>
  <details class="view-options" bind:open={filtersOpen}>
    <summary>Filters and sort{reviewControlsActive ? ` · ${visibleCount} matching` : ''}{popularity ? ' · Ranked list active' : ''}</summary>
    <div class="results-toolbar filters">
      <label>Show
        <select value={candidateScope} onchange={(event) => setCandidateScope(event.currentTarget.value)} aria-label="Show candidate scope">
          <option value="all">All candidates ({candidateCount})</option>
          <option value="review-cues">Has review cues ({scopeCounts.reviewCues})</option>
          <option value="unicode">Internationalised ({scopeCounts.unicode})</option>
          <option value="mixed">Mixed writing scripts ({scopeCounts.mixed})</option>
          <option value="reference">Source or profile match ({scopeCounts.reference})</option>
          <option value="selected">Selected only ({scopeCounts.selected})</option>
        </select>
      </label>
      <label>Mutation
        <select value={mutationFilter} onchange={(event) => setMutationFilter(event.currentTarget.value)} aria-label="Mutation family">
          <option value="">All families ({candidateCount})</option>
          {#each mutationOptions as option}<option value={option.value}>{option.label} ({option.count})</option>{/each}
        </select>
      </label>
      <label>Sort
        <select value={candidateSort} onchange={(event) => setCandidateSort(event.currentTarget.value)} aria-label="Candidate sort">
          <option value="generated">Generated order</option>
          <option value="review-signals">Most review cues</option>
          <option value="domain">Domain A–Z</option>
          <option value="generation-paths">Most generation paths</option>
          {#if scopeCounts.reference}<option value="reference">Reference matches first</option>{/if}
          {#if scopeCounts.mixed}<option value="mixed">Mixed writing scripts first</option>{/if}
          {#if structured}<option value="certificate-newest">Newest certificate observation</option>{/if}
        </select>
      </label>
    </div>
    <div class="review-options">
      <details class="popularity-list">
        <summary>Popularity list{popularity ? ` · ${popularity.entries.toLocaleString()} domains` : ''}</summary>
        <p>Choose a ranked domain list you have downloaded, such as a Tranco CSV, to mark candidates that appear in it and the rank it gives them. The list stays in this tab and is never uploaded.</p>
        <div class="popularity-actions">
          <label class="btn">Choose list<input type="file" accept=".csv,.txt,text/csv,text/plain" onchange={(event) => void choosePopularityList(event.currentTarget)}></label>
          {#if popularityFile}<button type="button" class="btn" onclick={clearPopularityList}>Clear list</button>{/if}
        </div>
        <p class="candidate-note" role="status">{popularityStatus}</p>
        {#if popularity}<p class="candidate-note">{POPULARITY_LIMITATION}</p>{/if}
      </details>
      {@render calibration?.()}
    </div>
    <p class="candidate-note sort-guidance" role="status" aria-live="polite" aria-atomic="true">
      {candidateSortGuidance(candidateSort, structured)}
    </p>
  </details>
  <div class="candidate-layout" role="group" aria-label="Candidate layout">
    <button class="wide-action" type="button" aria-pressed={gridOpen} onclick={() => layout = 'table'}>Table</button>
    <button type="button" aria-pressed={!gridOpen&&!listView} onclick={() => layout = 'cards'}>Cards</button>
    <button type="button" aria-pressed={!gridOpen&&listView} onclick={() => layout = 'list'}>List</button>
  </div>
  {#if gridOpen || candidateCount > 25}
    <div class="grid-controls">
      <label>Rows <select value={pageSize} onchange={event => {
        // Changing pagination should not switch between the table and cards.
        if (wide && !layout) layout = gridOpen ? 'table' : 'cards';
        onsize(Number(event.currentTarget.value));
      }}>{#each [25,50,100] as size}<option>{size}</option>{/each}</select></label>
      {#if gridOpen}
        <label><input type="checkbox" checked={sameStem} onchange={e=>regroup(e.currentTarget.checked)}/> Group identical first labels</label>
        <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Candidate pages above table" />
      {/if}
    </div>
  {/if}
  {#if gridOpen}
    <div class="candidate-grid"><div class="candidate-scroll" bind:this={scroller}>
      <table><thead><tr><th>Pick</th><th>Name</th><th>Generated by / source</th><th>Cues</th></tr></thead><tbody>
      {#each rows as row,i (row.domain)}
        <tr class={{active:row===candidateFocus,marked:row.selected}}>
          <td><input type="checkbox" aria-label={'Select '+row.domain} checked={row.selected} onchange={()=>toggleCandidate(row.domain)}/></td>
          <td><button id={'candidate-inspect-'+i} type="button" aria-pressed={row===candidateFocus} onclick={event=>{subject=row.domain;event.currentTarget.focus({preventScroll:true})}} onkeydown={e=>move(e,i)}>{row.domain}</button>
          {#if row.unicodeDomain}<small>{row.unicodeDomain}</small>{/if}</td>
          <td>{row.mutationLabel||'Not recorded'}</td><td>{row.reviewCues.length||'—'}{row.mixedScript?' · mixed scripts':''}</td>
        </tr>
      {/each}
      </tbody></table>
    </div><aside aria-label="Candidate comparison">
      {#if candidateFocus}
        <small>Original</small><strong>{candidateFocus.comparisonName||'No single reference'}</strong>
        <small>Candidate</small><strong><DomainReading name={candidateFocus.domain} compare={candidateFocus.comparisonName}/></strong>
        {#if candidateFocus.unicodeDomain}<small>Unicode</small><strong>{candidateFocus.unicodeDomain}</strong>{/if}
        {#if candidateFocus.reviewCues.length}<ul class="inspector-cues">
        {#each candidateFocus.reviewCues as cue}<li>{cue}</li>{/each}
      </ul>{/if}
      <p>↑ ↓ to inspect · Space to select</p>
      {/if}
    </aside></div>
  {/if}
  <div class={['candidate-list', { dense: listView&&!gridOpen, single:gridOpen }]}>
    {#each gridOpen&&candidateFocus?[candidateFocus]:rows as candidate, index (candidate.domain)}
      <div class="candidate">
        {#if !gridOpen}<input type="checkbox" id={`candidate-${index}`} checked={candidate.selected} onchange={() => toggleCandidate(candidate.domain)}>{/if}
        <div class="candidate-body">
          <svelte:element this={gridOpen ? 'div' : 'label'} for={gridOpen ? undefined : `candidate-${index}`} class="candidate-name">
            <strong><DomainReading name={candidate.domain} compare={candidate.comparisonName} /></strong>
            {#if candidate.unicodeDomain}<span class="unicode-domain">Unicode: {candidate.unicodeDomain}</span>{/if}
            <small>{candidate.mutationLabel}</small>
            {#if candidate.scripts.length}<span class="script-summary">Scripts: {candidate.scripts.join(', ')}</span>{/if}
            <span class="candidate-badges">
              {#if candidate.unicodeDomain}<span class="candidate-badge">Internationalised</span>{/if}
              {#if candidate.mixedScript}<span class="candidate-badge warning">Mixed writing scripts</span>{/if}
              {#if candidate.seedMatch}<span class="candidate-badge warning">Visual match to seed: {candidate.seedMatch}</span>
              {:else if candidate.referenceDomains.length}<span class="candidate-badge warning">Source or profile visual match</span>{/if}
              {#if candidate.ctObservationState}<span class={`ct-history-state ${candidate.ctObservationState}`}>{ctObservationLabel(candidate.ctObservationState)}</span>{/if}
              {#if popularity?.ranks.get(candidate.domain)}<span class="candidate-badge popularity">Ranked #{popularity.ranks.get(candidate.domain)?.toLocaleString()} in selected list</span>{/if}
            </span>
          </svelte:element>
            <ObservationMenu item={{tool:'Discover',field:'Candidate',subject:candidate.domain,value:candidate.domain,target:candidate.domain,
              source:candidate.mutationLabel,time:candidate.certificateEvidence?.lastObservedAt ?? null,note:candidate.certificateEvidence?'Certificate observation, not a website check.':'Candidate only · registration not checked here.'}} lookup />
            {#if candidate.reviewCues.length && !gridOpen}
            <details class="candidate-context review-cues">
              <summary>{candidate.reviewCues.length} review cue{candidate.reviewCues.length === 1 ? '' : 's'}<span class="sr-only"> for {candidate.domain}</span></summary>
              <ul>{#each candidate.reviewCues as cue}<li>{cue}</li>{/each}</ul>
            </details>
          {/if}
          {#if candidate.referenceDomains.length && !candidate.seedMatch}
            <details class="candidate-context reference-matches">
              <summary>{candidate.referenceDomains.length} visual match{candidate.referenceDomains.length === 1 ? '' : 'es'}<span class="sr-only"> for {candidate.domain}</span></summary>
              <ul>{#each candidate.referenceDomains as domain}<li>{domain}</li>{/each}</ul>
            </details>
          {/if}
          {#if candidate.certificateEvidence}
            {const ct = $derived(candidate.certificateEvidence)}
            <div class="ct-meta">
              <span class="ct-stat">{ct.certificateCount} certificate observation{ct.certificateCount === 1 ? '' : 's'}</span>
              {#if ct.firstObservedAt}<span class="ct-stat">{CT_DATE_LABELS.firstObserved} <time datetime={ct.firstObservedAt}>{ct.firstObservedAt.slice(0, 10)}</time></span>{/if}
              {#if ct.lastObservedAt}<span class="ct-stat">{CT_DATE_LABELS.lastObserved} <time datetime={ct.lastObservedAt}>{ct.lastObservedAt.slice(0, 10)}</time></span>{/if}{#if ct.validityRange}<span class="ct-stat">{CT_DATE_LABELS.validityRange} <time datetime={ct.validityRange.first}>{ct.validityRange.first.slice(0, 10)}</time>{#if ct.validityRange.last !== ct.validityRange.first} to <time datetime={ct.validityRange.last}>{ct.validityRange.last.slice(0, 10)}</time>{/if} (context only)</span>{/if}
            </div>
            {#if ct.hostnames.length}
              <div class="ct-hosts">
                {#each ct.hostnames.slice(0, 3) as host}<code>{host}</code>{/each}
                {#if ct.hostnames.length > 3}<details><summary>Show all {ct.hostnames.length} observed hostnames</summary><div class="ct-host-list">{#each ct.hostnames as host}<code>{host}</code>{/each}</div></details>{/if}
              </div>
            {/if}
          {/if}
        </div>
      </div>
    {/each}
  </div>
  <p class="candidate-note">Visual matches and review cues are leads for further review, not findings.</p>
  {#if !selectedCount}
    <p class="candidate-note">Select individual candidates or the current filtered set before continuing to Bulk.</p>
  {/if}
  {#if visibleCount}
    <p class="page-summary" role="status" aria-live="polite">Showing {(currentPage - 1) * pageSize + 1}–{(currentPage - 1) * pageSize + rows.length} of {visibleCount} matching candidate{visibleCount === 1 ? '' : 's'}.</p>
  {:else}
    <p class="page-summary" role="status">No candidates match the current filters.</p>
  {/if}
  <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Discover candidate pages" />
</section>

<style>
  .results{margin-top:16px;padding:var(--card-pad)}
  .results h2{margin:0}
  #discover-candidates-title{scroll-margin-block-start:calc(var(--console-toolbar-height,64px) + var(--triage-notice-height,0px) + 36px)}
  .selection-actions{display:flex;flex-wrap:wrap;gap:8px}
  .shortlist-link{display:inline-flex;min-height:44px;align-items:center;font-size:var(--text-sm)}
  .results-toolbar{display:grid;grid-template-columns:minmax(0,1fr);grid-auto-flow:column;grid-auto-columns:auto;margin:12px 0 4px;align-items:end}
  .view-options>summary{min-height:44px;align-content:center;font:650 var(--text-sm) var(--font-sans)}
  .view-options[open]{padding-bottom:10px;border-bottom:1px solid var(--border)}
  .results-toolbar.filters{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:6px}
  .results-toolbar label{display:grid;min-width:0;gap:4px;color:var(--muted);font:600 var(--text-2xs) var(--font-sans)}
  .results-toolbar select{min-width:0;width:100%}
  .results-toolbar button{align-self:end}
  .candidate:has(> input:checked){border-color:var(--accent);background:color-mix(in srgb,var(--accent) 6%,var(--panel))}
  .review-options{display:flex;flex-wrap:wrap;gap:0 20px;align-items:baseline;min-width:0;margin-bottom:6px}
  .review-options>:global(details[open]){flex-basis:100%}
  .candidate-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:12px}
  .candidate{display:flex;align-items:flex-start;gap:10px;min-width:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .candidate-layout{display:flex;align-items:center;flex-wrap:wrap;gap:3px;justify-self:end;margin-top:8px}
  .candidate-layout button{background:transparent;border:1px solid transparent;color:var(--muted);border-radius:var(--radius-sm);min-height:40px;padding-inline:14px;font-size:var(--text-xs);font-weight:600}
  .candidate-layout button:hover,.candidate:hover{background:var(--control-hover)}
  .candidate-layout button[aria-pressed=true]{background:var(--selection-surface);color:var(--interface-accent);border-color:var(--interface-accent)}
  .candidate-list.dense{grid-template-columns:minmax(0,1fr);gap:0;border-top:1px solid var(--border)}
  .dense .candidate{border:0;border-bottom:1px solid var(--border);border-radius:0;padding:8px;align-items:baseline}
  .dense .candidate:has(:checked){box-shadow:inset 3px 0 var(--interface-accent)}
  .dense .candidate-body{container-type:inline-size}
  .dense .candidate-body .candidate-name{min-height:32px;align-content:center}
  .candidate-badges:empty{display:none}
  @container(min-width:540px){
    .dense .candidate-body .candidate-name{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr);align-items:center;gap:2px 12px}
    .dense .candidate-body .candidate-name small{grid-area:1/2;margin:0}
    .dense .candidate-badges{grid-area:1/3;margin:0}
    .dense .unicode-domain,.dense .script-summary{grid-column:1/-1}
  }
  .candidate-list:has(details[open]){align-items:start}
  .candidate input,.candidate-scroll input[type="checkbox"]{width:24px;height:24px}
  .candidate-body{flex:1;min-width:0}
  .candidate-body .candidate-name{display:block;min-width:0}
  .candidate-body label{cursor:pointer}
  .candidate strong{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;overflow-wrap:anywhere;font-size:var(--text-sm)}
  .unicode-domain{display:block;margin-top:4px;overflow-wrap:anywhere;color:var(--text);font-size:var(--text-xs)}
  .candidate strong{font-family:var(--mono)}
  .candidate small{display:block;margin-top:4px;color:var(--muted);font-size:var(--text-2xs);text-transform:capitalize}
  .script-summary{display:block;margin-top:4px;color:var(--muted);font-size:var(--text-2xs)}
  .candidate-badges{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
  .candidate-badge{display:inline-block;max-width:100%;overflow-wrap:anywhere;padding:3px 8px;border:1px solid rgb(var(--accent-rgb) / .35);border-radius:99px;color:var(--accent);font:600 var(--text-2xs) var(--mono)}
  .candidate-badge.warning{border-color:rgb(var(--amber-rgb) / .45);color:var(--amber)}
  .candidate-badge.popularity{border-color:var(--border-strong);color:var(--muted)}
  .popularity-list{margin:0;font-size:var(--text-xs)}.popularity-list>summary{min-height:44px;align-content:center;padding-block:6px;cursor:pointer;font-weight:600}
  .popularity-list>p{max-width:72ch;margin:6px 0;color:var(--muted);line-height:1.5}
  .popularity-actions{display:flex;flex-wrap:wrap;gap:8px}.popularity-actions label input{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.popularity-actions label:focus-within{outline:2px solid var(--focus);outline-offset:3px}
  .candidate-context{margin-top:4px;color:var(--muted);font-size:var(--text-xs);line-height:1.5;overflow-wrap:anywhere}
  .candidate-context summary{min-height:44px;align-content:center;cursor:pointer;color:var(--accent);font:600 var(--text-xs) var(--font-heading)}
  .candidate-context ul{display:grid;gap:5px;margin:4px 0 8px;padding-left:18px}
  .ct-history-state{display:inline-block;padding:3px 8px;border:1px solid var(--border);border-radius:99px;color:var(--muted);font:600 var(--text-2xs) var(--mono)}.ct-history-state.first_observed{border-color:rgb(var(--accent2-rgb) / .45);color:var(--accent2)}.ct-history-state.reappeared{border-color:rgb(var(--amber-rgb) / .5);color:var(--amber)}.ct-history-state.history_unknown,.ct-history-state.unclassified_partial{border-style:dashed;color:var(--amber)}
  .ct-meta{display:flex;flex-wrap:wrap;gap:3px 10px;margin-top:6px}
  .ct-stat{color:var(--muted);font-size:var(--text-2xs)}
  .ct-stat time{color:var(--text)}
  .ct-hosts{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
  .ct-hosts code{min-width:0;padding:2px 6px;overflow-wrap:anywhere;border:1px solid var(--border);border-radius:6px;background:rgb(var(--bg-rgb) / .5);font-size:var(--text-2xs)}
  .ct-hosts details{width:100%}
  .ct-hosts summary{color:var(--accent);cursor:pointer;font-size:var(--text-2xs)}
  .ct-host-list{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
  .candidate-note{margin:12px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .sort-guidance{margin-top:0}
  .page-summary{margin:12px 0 0;color:var(--muted);font-size:var(--text-xs)}
  @media(max-width:1240px){
    .results-toolbar{grid-auto-flow:row;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
    .results-toolbar :is(input,.span-all,label:last-of-type){grid-column:1/-1}
    .results-toolbar button{padding-inline:6px;white-space:normal}
  }
  @media(max-width:600px){
    .results-toolbar.filters{grid-template-columns:minmax(0,1fr)}
    .results-toolbar label{grid-column:1/-1}
    .results-toolbar select{font-family:var(--font-sans)}
  }
  @media(min-width:370px) and (max-width:600px){
    .results-toolbar label{grid-template-columns:4.5rem minmax(0,1fr);align-items:center}
  }
  @media(max-width:700px){
    .candidate-list{grid-template-columns:minmax(0,1fr)}
    .results-toolbar label,.results-toolbar select,.results-toolbar button{width:100%}
    .results .section-head{display:grid;gap:7px}
    .results .section-head.has-selection{
      position:sticky;top:calc(var(--console-toolbar-height,64px) + var(--triage-notice-height,0px));
      z-index:6;padding-block:8px;background:var(--panel);border-block-end:1px solid var(--border)
    }
    .selection-actions{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:6px}
    .selection-actions button{min-width:0;min-height:44px;padding-inline:6px;white-space:normal}
    .has-selection .eyebrow{display:none}
  }
  @media (min-width:901px) {
    .results.table-view{display:grid; grid-template-columns:minmax(0,1fr) auto; padding:14px 16px; margin-top:12px}
    .results.table-view>:global(*){grid-column:1/-1;min-width:0}
    .table-view .section-head{align-items:center;margin:0;gap:8px}
    .table-view .section-head>div:first-child{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px}
    .table-view .section-head h2{font-size:1.15rem}
    .table-view .section-head .eyebrow{margin:0}
    .table-view .secondary-actions{margin-top:8px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:4px 16px}
    .table-view #discover-shortlist-help{margin:0}
    .table-view .results-toolbar{margin:6px 0}
    .table-view .view-options:not([open]){grid-column:1}
    .table-view .view-options:not([open])+.candidate-layout{grid-column:2;margin:0}
    .table-view .grid-controls{margin-top:6px}
  }
  .grid-controls,.grid-controls label{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
  .grid-controls select{width:5rem;min-height:34px}
  .candidate-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(13rem,29%);gap:20px;align-items:start;margin-top:10px}
  .inspector-cues{margin:4px 0;padding-left:1.1rem;font-size:.88rem;line-height:1.5}
  .candidate-scroll{overflow:auto;max-height:52dvh;scroll-padding-top:52px}
  .candidate-scroll table{width:100%;border-collapse:separate;border-spacing:0;font-size:.89rem}
  .candidate-scroll th{position:sticky;top:0;background:var(--panel-raised);text-align:left}
  .candidate-scroll td,.candidate-scroll th{padding:7px 9px;border-bottom:1px solid var(--border);overflow-wrap:anywhere}
  .candidate-scroll td button{padding:3px;color:var(--interface-accent);font:560 .93rem/1.4 var(--mono);cursor:pointer;text-align:left;border:0;background:transparent;overflow-wrap:anywhere}
  .candidate-scroll td small{display:block}
  .candidate-scroll tr:hover td{background:var(--panel-raised)}
  .candidate-scroll tr.active td{background:var(--selection-surface)}
  .candidate-scroll tr.marked td:first-child{box-shadow:inset 3px 0 var(--interface-accent)}
  .candidate-grid aside{display:grid;gap:5px;background:var(--panel-raised);padding:16px;border-radius:8px;min-width:0;overflow-wrap:anywhere}
  .candidate-grid aside strong{font:500 clamp(1rem,1.45vw,1.35rem)/1.55 var(--mono);margin-bottom:10px}
  .candidate-grid aside small,.candidate-grid aside p{color:var(--muted);font-size:.85rem}
  .results .candidate-list.single{display:block}
  .results .candidate-list.single .candidate-name>strong{display:none}
  .results .candidate-list.dense .candidate{padding:9px 12px}
  @media(min-width:901px){
   .results .candidate-list.dense .candidate-body{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}
   .results .candidate-list.dense label{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
   .results .candidate-list.dense .candidate:not(:has(details[open])){min-height:0}
  }
  @media(max-width:1130px){.candidate-grid{grid-template-columns:minmax(0,1fr)}}
</style>
