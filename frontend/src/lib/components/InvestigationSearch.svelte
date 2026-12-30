<script lang="ts">
  import InvestigationSketch from './InvestigationSketch.svelte';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { INVESTIGATION_ENTITY_LABELS as typeLabels } from '../../../../packages/investigation/investigation-entity.mts';
  import { onMount, tick } from 'svelte';
  import Pagination from './Pagination.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import InvestigationHistory from './InvestigationHistory.svelte';
  import { reloadDeferredModulePage } from '#lib/deferred-module.ts';
  import {
    MAX_INVESTIGATION_SEARCH_QUERY_LENGTH,
    MAX_INVESTIGATION_SEARCH_RESULTS,
    type InvestigationSearchField,
    type InvestigationSearchResponse,
    type InvestigationSearchResult,
    type InvestigationSearchSourceSummary,
  } from '#lib/analysis/investigation-search.ts';
  import { investigationStoreLabels } from '#lib/analysis/investigation-search-labels.ts';
  import type { InvestigationSearchSession } from '#lib/investigation-search-session.ts';

  let { session, loadError = '', canReload = true, compact = false, refreshing = false, selectedFile = false, onopen }: { session: InvestigationSearchSession | null; loadError?: string; canReload?: boolean; compact?: boolean; refreshing?: boolean; selectedFile?: boolean; onopen?: (href: string) => void | Promise<void> } = $props();
  let queryInput = $state<HTMLInputElement>();
  const instanceId = $props.id();
  onMount(() => { if (compact) queryInput?.focus(); });

  function openResult(event: MouseEvent, href: string) {
    if (!onopen || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void onopen(href);
  }
  let query = $state('');
  let resultPage = $state(1);
  let resultList = $state<HTMLOListElement>();
  let pending = $state(false);
  let queryError = $state('');
  let historyEntity = $state<string | null>(null);
  let completed = $state.raw<{ session: InvestigationSearchSession; query: string; page: number; response: InvestigationSearchResponse } | null>(null);
  let focusRequest: { query: string; page: number; origin: Element | null } | null = null;
  const index = $derived(session?.summary ?? null);
  // The parent remounts this view when the workspace scope changes. Only the
  // same query and page may keep their previous rows during an index swap.
  const response = $derived(index?.state === 'ready' && !queryError && completed?.query === query
    && (completed.session === session || completed.page === resultPage) ? completed.response : null);
  const showingPreviousIndex = $derived(refreshing || Boolean(response && completed?.session !== session));
  const pageCount = $derived(Math.max(1, Math.ceil((response?.totalMatches ?? 0) / MAX_INVESTIGATION_SEARCH_RESULTS)));
  const currentPage = $derived(Math.min(completed?.page ?? 1, pageCount));
  const recentResults = $derived(index?.recentResults ?? []);
  const sourceWarnings = $derived.by(() => {
    if (!index) return [] as Array<[string, InvestigationSearchSourceSummary]>;
    return (Object.entries(index.sources) as Array<[string, InvestigationSearchSourceSummary]>)
      .filter(([, source]) => source.state === 'invalid' || source.state === 'unsupported' || source.state === 'unavailable');
  });

  $effect(() => {
    const currentSession = session;
    const currentQuery = query;
    const page = resultPage;
    if (!currentSession) { completed = null; pending = false; return; }
    let active = true;
    pending = true;
    queryError = '';
    void currentSession.search(currentQuery, { page }).then(async (result: InvestigationSearchResponse) => {
      if (!active || session !== currentSession) return;
      completed = { session: currentSession, query: currentQuery, page, response: result };
      pending = false;
      if (focusRequest && focusRequest.query === currentQuery && focusRequest.page === page) {
        const { origin } = focusRequest;
        focusRequest = null;
        await tick();
        if (!active || origin !== document.activeElement) return;
        resultList?.focus({ preventScroll: true });
        resultList?.scrollIntoView({ block: 'start' });
      }
    }).catch(() => {
      if (!active || session !== currentSession) return;
      pending = false;
      queryError = 'Saved-work search could not return results. Reload the page to retry.';
    });
    return () => { active = false; };
  });

  const fieldLabels: Record<InvestigationSearchField, string> = {
    canonical: 'Canonical value',
    label: 'Label',
    domain: 'Domain',
    name: 'Name',
    nameserver: 'Nameserver',
    origin: 'HTTP origin',
    sha256: 'SHA-256',
    ip: 'IP address',
    identifier: 'Identifier',
    value: 'Relationship value',
  };
  const storeLabels: Readonly<Partial<Record<string, string>>> = investigationStoreLabels;

  function evidenceState(result: InvestigationSearchResult): string {
    if (result.complete === true && result.truncated !== true) return 'Complete';
    if (result.complete === false || result.truncated === true) return 'Partial';
    return 'Completeness unknown';
  }

  function formatDate(value: string | null): string {
    return formatEvidenceDate(value, 'Unknown time');
  }
  function setResultPage(value: number) {
    if (pending) return;
    const next = Math.min(pageCount, Math.max(1, value));
    if (resultPage === next) return;
    resultPage = next;
    focusRequest = { query, page: next, origin: document.activeElement };
  }
</script>

{#snippet resultCard(result: InvestigationSearchResult)}
  <article class="result-card">
    <div class="result-heading">
      <div>
        <span class="type-badge">{typeLabels[result.entityType]}</span>
        <h3>{result.label}</h3>
      </div>
      <span class={['evidence-state', { partial: evidenceState(result) !== 'Complete' }]}>{evidenceState(result)}</span>
    </div>
    <dl>
      <div><dt>{fieldLabels[result.matchedField]}</dt><dd>{result.matchedValue}</dd></div>
      <div><dt>Source</dt><dd>{storeLabels[result.sourceStore] || result.sourceStore} · {result.source}</dd></div>
      {#if result.classification}<div><dt>Classification</dt><dd>{result.classification === 'derived' ? 'Derived observation' : 'Normalised observation'}</dd></div>{/if}
      <div><dt>Observed</dt><dd>{formatDate(result.observedAt)}</dd></div>
    </dl>
    {#if result.limitations.length || result.truncated === true}
      <details class="limitations">
        <summary>Evidence limitations</summary>
        <ul>
          {#each result.limitations as limitation}<li>{limitation}</li>{/each}
          {#if result.truncated === true}<li>The source observation reports truncated evidence.</li>{/if}
        </ul>
      </details>
    {/if}
    {#if !selectedFile}<a class="result-action" href={result.href} onclick={event => openResult(event, result.href)}>{result.action} <IntelligenceIcon name="arrow-right" size={16} /></a>{/if}
    <details class="history-disclosure" open={historyEntity === result.entityId} ontoggle={event => {
      if (event.currentTarget.open) historyEntity = result.entityId;
      else if (historyEntity === result.entityId) historyEntity = null;
    }}>
      <summary>Retained history</summary>
      {#if historyEntity === result.entityId}<InvestigationHistory {session} entityId={result.entityId} onopen={openResult} {selectedFile} />{/if}
    </details>
  </article>
{/snippet}

<section class={['investigation-search card', { compact }]} aria-labelledby={`${instanceId}-title`}>
  <div class="search-intro">
    <div>
      <p class="eyebrow">Find saved work</p>
      <h2 id={`${instanceId}-title`}>{selectedFile ? 'Selected Case export' : 'Search saved work'}</h2>
      <p>{selectedFile ? 'Review identities and their history in this file without importing it.' : 'Find saved domains, cases, campaigns, brand profiles, and related infrastructure without starting another check.'}</p>
    </div>
    <span class="index-count">{index?.state === 'ready' ? `${index.entityCount} searchable item${index.entityCount === 1 ? '' : 's'}` : loadError || index ? 'Index unavailable' : 'Preparing index'}</span>
  </div>

  <label for={`${instanceId}-query`}>{selectedFile ? 'Search this Case export' : 'Search saved work'}</label>
  <input
    id={`${instanceId}-query`}
    bind:this={queryInput}
    type="search"
    bind:value={query}
    oninput={() => { resultPage = 1; focusRequest = null; historyEntity = null; }}
    maxlength={MAX_INVESTIGATION_SEARCH_QUERY_LENGTH}
    autocomplete="off"
    autocapitalize="none"
    spellcheck="false"
    placeholder={selectedFile ? 'Domain, Case or IP' : 'Domain, Case, brand, IP'}
  >
  <p class="search-note">{selectedFile ? 'Only this file is searched. Nothing is imported, uploaded or matched against workspace records.' : 'This searches only data already retained in this workspace. It does not contact a provider or start a new check.'}</p>
  {#if showingPreviousIndex}<p class="state-row" role="status">Updating saved work. Results shown are from the previous index.</p>{/if}

  <details class="search-details">
    <summary aria-live="polite">{loadError || (index && index.state !== 'ready') ? 'Search unavailable' : sourceWarnings.length || index?.truncated ? 'Search incomplete' : 'Search details'}</summary>
  {#if loadError}
    <p class="state-row error" role="alert">{loadError}</p>
    {#if canReload}<button class="btn" type="button" onclick={reloadDeferredModulePage}>Reload page</button>{/if}
  {:else if !index}
    <p class="state-row" role="status">Preparing saved-work search.</p>
  {:else if index.state !== 'ready'}
    <p class="state-row error" role="alert">{index.limitations[0] || 'Saved-work search is unavailable.'}</p>
  {:else}
    {#if sourceWarnings.length}
      <div class="source-warning">
        <p>{sourceWarnings.length} saved-data warning{sourceWarnings.length === 1 ? '' : 's'}</p>
        <ul>
          {#each sourceWarnings as [store, source]}
            <li>{storeLabels[store] || store}: {source.state === 'unsupported'
              ? 'created by a newer version and not searched'
              : source.state === 'unavailable'
                ? 'unavailable in workspace storage and not searched'
                : 'could not be read safely'}.</li>
          {/each}
        </ul>
      </div>
    {/if}
    {#if index.limitations.length}
      <div class="index-limitations">
        <p>{index.truncated ? 'Partial search coverage' : 'Search coverage'}</p>
        <ul>{#each index.limitations as limitation}<li>{limitation}</li>{/each}</ul>
      </div>
    {/if}

  {/if}
  </details>

  {#if !query.trim()}
    <details class="recent-work">
      <summary>{selectedFile ? 'Recent records in this file' : 'Recent saved work'}</summary>
      {#if !index && !loadError}<p>Preparing recent saved work.</p>
      {:else if loadError || index?.state !== 'ready'}<p>Recent saved work is unavailable. Open search details for the reported limitation.</p>
      {:else if !recentResults.length}
        <div class="empty-state inline"><InvestigationSketch scene="search" /><p>No recent items in this index. Search by hostname or Case title to find older work.</p></div>
      {:else}
        <p>Most recently observed items in the current bounded local index.</p>
        <ol class="result-list independent-grid" aria-label="Recent local investigation work">
          {#each recentResults as result (result.entityId)}
            <li>{@render resultCard(result)}</li>
          {/each}
        </ol>
      {/if}
    </details>
  {/if}

  {#if query.trim()}
    {#if !index && !loadError}
      <p class="result-status" role="status">Preparing saved-work search.</p>
    {:else if loadError || index?.state !== 'ready'}
      <p class="result-status error" role="alert">Search is unavailable. Open search details to review the error{canReload ? ' and retry' : ''}.</p>
    {:else if queryError}
      <p class="result-status error" role="alert">{queryError}</p>
      <button class="btn" type="button" onclick={reloadDeferredModulePage}>Reload page</button>
    {:else if pending}
      <p class="result-status" role="status">Searching saved work…</p>
    {:else if response && response.state !== 'idle'}
      <p class={['result-status', { error: response.state === 'invalid' }]} role="status" aria-live="polite">{response.detail}</p>
    {/if}

    {#if response?.state === 'results'}
      <Pagination {currentPage} {pageCount} setPage={setResultPage} ariaLabel="Jump to saved-work results" pageInputLabel="Saved-work page number" announcePage={false} />
      <ol class="result-list independent-grid paged-results" aria-label="Local investigation search results" aria-busy={pending} tabindex="-1" bind:this={resultList}>
        {#each response.results as result (result.entityId)}
          <li>{@render resultCard(result)}</li>
        {/each}
      </ol>
      <Pagination {currentPage} {pageCount} setPage={setResultPage} ariaLabel="Saved-work search pages" />
    {/if}
  {/if}
</section>

<style>
  .compact{margin:0;padding:16px;border:0;border-radius:0;background:transparent}.compact .search-intro{display:none}.compact .result-list{grid-template-columns:1fr}.compact .result-card{padding:12px 0;border:0;border-bottom:1px solid var(--border);border-radius:0;background:transparent}.compact .search-note{margin-bottom:14px}.compact label{margin-top:0}
  .investigation-search{margin-top:28px;padding:21px;min-width:0}
  .search-intro{display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
  .search-intro h2{margin:4px 0 7px;font:700 var(--text-lg) var(--font-heading)}
  .search-intro p:not(.eyebrow){max-width:760px;margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.55}
  .index-count{flex:none;border:1px solid var(--border);border-radius:999px;padding:5px 9px;color:var(--muted);font:700 var(--text-2xs) var(--mono)}
  label{display:block;margin:18px 0 6px;font:700 var(--text-xs) var(--mono)}
  input{width:100%;min-width:0}
  .search-note{margin:7px 0 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  .state-row,.result-status{margin:14px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .error{color:var(--danger)}
  .source-warning,.index-limitations,.limitations{margin-top:12px;color:var(--muted);font-size:var(--text-xs)}
  .search-details{margin-top:14px;color:var(--muted);font-size:var(--text-xs)}
  .history-disclosure{margin-top:14px}
  summary{cursor:pointer;font:700 var(--text-xs) var(--font-heading)}
  .source-warning ul,.index-limitations ul,.limitations ul{margin:8px 0 0;padding-left:20px;line-height:1.5}
  .result-list{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:14px 0 0;padding:0;list-style:none}
  .recent-work{margin-top:18px;padding-top:15px;border-top:1px solid var(--border)}
  .recent-work>p{margin:8px 0 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  .result-card{min-width:0;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised);padding:15px}
  .result-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
  .type-badge{color:var(--accent2);font:700 var(--text-2xs) var(--mono);letter-spacing:.05em;text-transform:uppercase}
  h3{margin:4px 0 0;overflow-wrap:anywhere;font:700 var(--text-md) var(--font-heading)}
  .evidence-state{flex:none;border:1px solid var(--border-strong);border-radius:999px;padding:3px 7px;color:var(--text);font:700 var(--text-2xs) var(--mono)}
  .evidence-state.partial{border-color:var(--amber);border-style:dashed;color:var(--amber)}
  dl{display:grid;gap:6px;margin:13px 0 0}
  dl>div{display:grid;grid-template-columns:100px minmax(0,1fr);gap:9px}
  dt{color:var(--muted);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}
  dd{min-width:0;margin:0;overflow-wrap:anywhere;font-size:var(--text-xs);line-height:1.45}
  .result-action{display:inline-block;margin-top:14px;color:var(--accent);font:700 var(--text-xs) var(--mono)}
  @media(max-width:760px){.result-list{grid-template-columns:1fr}}
  @media(max-width:520px){.search-intro{display:block}.index-count{display:inline-block;margin-top:12px}.result-heading{display:block}.evidence-state{display:inline-block;margin-top:8px}dl>div{grid-template-columns:1fr;gap:2px}}
</style>
