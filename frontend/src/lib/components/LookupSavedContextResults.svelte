<script lang="ts">
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { closedBrowserLocalCollection } from '#lib/browser-local-data-service.ts';
  import { unavailableNextStep } from '#lib/local-context-load.ts';
  import { INVESTIGATION_ENTITY_LABELS as typeLabels } from '../../../../packages/investigation/investigation-entity.mts';
  import { onMount, tick } from 'svelte';
  import Pagination from './Pagination.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import {
    DEFERRED_MODULE_RECOVERY_DETAIL,
    isDeferredModuleLoadError,
    loadDeferredModule,
    reloadDeferredModulePage,
  } from '#lib/deferred-module.ts';
  import {
    MAX_INVESTIGATION_CONTEXT_PREVIEW_RESULTS,
    type InvestigationContextPreview,
  } from '#lib/analysis/investigation-context-preview.ts';
  import type {
    InvestigationSearchResult,
  } from '#lib/analysis/investigation-search.ts';
  import type { InvestigationSearchSession } from '#lib/investigation-search-session.ts';

  let { query }: { query: string } = $props();
  const sources = ['cases', 'campaigns', 'brand_profiles', 'relationship_observations'] as const;
  let loadState = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let session = $state.raw<InvestigationSearchSession | null>(null);
  let pageSelection = $state({ query: '', page: 1 });
  let resultList = $state<HTMLOListElement>();
  let moduleUnavailable = $state(false);
  let pending = $state(false);
  let queryError = $state('');
  let completed = $state.raw<{ session: InvestigationSearchSession; query: string; page: number; preview: InvestigationContextPreview } | null>(null);
  let focusRequest: { query: string; page: number } | null = null;
  const preview = $derived(completed?.session === session && completed?.query === query ? completed.preview : null);
  const pageCount = $derived(Math.max(1, Math.ceil((preview?.totalMatches ?? 0) / MAX_INVESTIGATION_CONTEXT_PREVIEW_RESULTS)));
  const currentPage = $derived(Math.min(completed?.page ?? 1, pageCount));

  function setResultPage(value: number) {
    if (pending) return;
    pageSelection = { query, page: Math.max(1, Math.min(pageCount, value)) };
    focusRequest = { query, page: pageSelection.page };
  }

  $effect(() => {
    const currentSession = session;
    const currentQuery = query;
    const page = pageSelection.query === currentQuery ? pageSelection.page : 1;
    if (!currentSession) return;
    let active = true;
    pending = true;
    queryError = '';
    void currentSession.preview(currentQuery, page).then(async (result: InvestigationContextPreview) => {
      if (!active) return;
      completed = { session: currentSession, query: currentQuery, page, preview: result };
      pending = false;
      if (focusRequest && focusRequest.query === currentQuery && focusRequest.page === page) {
        focusRequest = null;
        await tick();
        if (!active) return;
        resultList?.focus({ preventScroll: true });
        resultList?.scrollIntoView({ block: 'start' });
      }
    }).catch((cause: unknown) => {
      if (!active) return;
      pending = false;
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) queryError = 'Saved context could not return results. Reload the page to retry.';
    });
    return () => { active = false; };
  });

  const storeLabels: Record<InvestigationSearchResult['sourceStore'], string> = {
    cases: 'Cases',
    campaigns: 'Campaigns',
    brandProfiles: 'Brand profiles',
    relationshipRows: 'Scan relationship evidence',
    relationshipObservations: 'Retained relationship observations',
  };

  function evidenceState(result: InvestigationSearchResult): string {
    if (result.complete === true && result.truncated !== true) return 'Complete retained evidence';
    if (result.complete === false || result.truncated === true) return 'Partial retained evidence';
    return 'Completeness not reported';
  }

  function formatDate(value: string | null): string {
    return formatEvidenceDate(value, 'Unknown time');
  }

  onMount(() => {
    let active = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const module = await loadDeferredModule(
          () => import('#lib/investigation-search.ts'),
          { signal: controller.signal },
        );
        const loaded = await module.loadLocalInvestigationSearchSession(controller.signal);
        if (!active) { loaded.dispose(); return; }
        session = loaded;
        loadState = 'ready';
      } catch (cause) {
        if (!active) return;
        moduleUnavailable = isDeferredModuleLoadError(cause) && cause.code !== 'aborted';
        loadState = 'unavailable';
      }
    })();
    return () => {
      active = false;
      controller.abort();
      session?.dispose();
    };
  });
</script>

{#if loadState === 'loading'}
  <p class="state" role="status">Reading bounded saved context from this browser…</p>
{:else if loadState === 'unavailable'}
  <div class="state unavailable" role="alert">
    <p>{moduleUnavailable ? 'The saved-context module is unavailable.' : `Saved context could not be prepared. No saved records were changed. ${unavailableNextStep(sources, () => 'Reload the page to retry.')}`}</p>
    {#if moduleUnavailable}<small>{DEFERRED_MODULE_RECOVERY_DETAIL}</small>{/if}
    {#if moduleUnavailable || !sources.every(closedBrowserLocalCollection)}<button class="btn" type="button" onclick={reloadDeferredModulePage}>Reload page</button>{/if}
  </div>
{:else if queryError}
  <p class="state unavailable" role="alert">{queryError}</p>
  <button class="btn" type="button" onclick={reloadDeferredModulePage}>Reload page</button>
{:else if pending && !preview}
  <p class="state" role="status">Searching saved context…</p>
{:else if preview}
  <p class="state state-{preview.state}" role="status" aria-live="polite">{pending ? 'Searching saved context…' : preview.detail}</p>
  {#if preview.limitations.length}
    <details>
      <summary>Preview limitations</summary>
      <ul>{#each preview.limitations as limitation}<li>{limitation}</li>{/each}</ul>
    </details>
  {/if}
  {#if preview.results.length}
    <ol class="context-list paged-results" aria-label="Saved context matches" aria-busy={pending} tabindex="-1" bind:this={resultList}>
      {#each preview.results as result (result.entityId)}
        <li>
          <article>
            <header><span>{typeLabels[result.entityType]}</span><strong>{evidenceState(result)}</strong></header>
            <h3>{result.label}</h3>
            <dl>
              <div><dt>Matched value</dt><dd>{result.matchedValue}</dd></div>
              <div><dt>Source</dt><dd>{storeLabels[result.sourceStore]} · {result.source}</dd></div>
              <div><dt>Observed</dt><dd>{formatDate(result.observedAt)}</dd></div>
            </dl>
            <a href={result.href}>{result.action} <IntelligenceIcon name="arrow-right" size={16} /></a>
          </article>
        </li>
      {/each}
    </ol>
    <Pagination {currentPage} {pageCount} setPage={setResultPage} ariaLabel="Saved context pages" />
  {/if}
{/if}

<style>
  .state{margin:0;padding:9px;border-left:2px solid var(--accent);background:var(--panel-raised);color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .state-partial{border-color:var(--amber)}
  .unavailable{border-color:var(--muted);border-left-style:dotted}
  .unavailable p,.unavailable small{display:block;margin:0;overflow-wrap:anywhere}.unavailable small{margin-top:3px}.unavailable button{margin-top:9px}
  details{margin-top:10px;color:var(--muted);font-size:var(--text-xs)}
  summary{cursor:pointer;font:700 var(--text-xs) var(--font-heading)}
  details ul{margin:8px 0 0;padding-left:20px;line-height:1.5}
  .context-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:10px 0 0;padding:0;list-style:none}
  article{height:100%;min-width:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised)}
  article header{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;color:var(--accent2);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}
  article header strong{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-align:right;text-transform:none}
  h3{margin:7px 0 0;font:700 var(--text-sm) var(--font-heading);overflow-wrap:anywhere}
  dl{display:grid;gap:6px;margin:10px 0 0}
  dl div{min-width:0}
  dt{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}
  dd{margin:2px 0 0;font-size:var(--text-xs);line-height:1.4;overflow-wrap:anywhere}
  article>a{display:inline-block;margin-top:11px;font:700 var(--text-xs) var(--mono)}
  @media(max-width:820px){.context-list{grid-template-columns:1fr}}
</style>
