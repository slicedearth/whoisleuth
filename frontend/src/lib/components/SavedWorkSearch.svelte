<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import InvestigationSearch from './InvestigationSearch.svelte';
  import RetainedInfrastructure from './RetainedInfrastructure.svelte';
  import { closedBrowserLocalCollection, readBrowserLocalData, subscribeBrowserLocalData } from '#lib/browser-local-data-service.ts';
  import { unavailableNextStep } from '#lib/local-context-load.ts';
  import { createInvestigationSearchSession, type InvestigationSearchSession } from '#lib/investigation-search-session.ts';
  import type { InvestigationStoreName } from '#lib/analysis/investigation-projection.ts';
  import { captureConsoleReferenceScope, readConsoleReferenceView, subscribeConsoleReferenceView, type VisitedConsoleInfrastructure } from '#lib/console-workflow-state.ts';

  let { compact = false, onopen }: { compact?: boolean; onopen?: (href: string) => void | Promise<void> } = $props();
  let session = $state.raw<InvestigationSearchSession | null>(null);
  let loadError = $state('');
  let refreshing = $state(false);
  let scopeKey = $state(0);
  let infrastructureOpen = $state(false);
  let references = $state(readConsoleReferenceView());
  const requestedVisit = $derived(!compact ? page.url.searchParams.get('infrastructure') : null);
  const restored = $derived(references.visits.find((visit): visit is VisitedConsoleInfrastructure => visit.kind === 'infrastructure' && String(visit.id) === requestedVisit));
  $effect(() => { if (requestedVisit !== null || !compact && page.url.hash === '#retained-infrastructure') infrastructureOpen = true; });
  let controller: AbortController | undefined;
  let active = false;
  let queued = false;
  let pageSuspended = false;
  const collections = ['cases', 'campaigns', 'brand_profiles', 'relationship_observations'] as const;

  function replaceSession(next: InvestigationSearchSession | null) {
    const previous = session;
    session = next;
    previous?.dispose();
  }

  function queueRefresh() {
    if (!active || queued) return;
    queued = true;
    // One provider transaction can notify several collections synchronously.
    // While building, one pending refresh is enough to cover later changes.
    if (!controller) queueMicrotask(() => { if (active && queued && !controller) void refresh(); });
  }

  async function refresh() {
    queued = false;
    const request = new AbortController();
    controller = request;
    refreshing = session !== null;
    try {
      const results = await Promise.allSettled([
        readBrowserLocalData('cases'), readBrowserLocalData('campaigns'),
        readBrowserLocalData('brand_profiles'), readBrowserLocalData('relationship_observations'),
      ]);
      if (request.signal.aborted) return;
      if (results.every(result => result.status === 'rejected')) {
        replaceSession(null);
        loadError = `Saved work could not be loaded. ${unavailableNextStep(collections, () => 'Try searching again.')}`;
        return;
      }
      const [cases, campaigns, profiles, relationships] = results;
      const unavailable: InvestigationStoreName[] = [];
      if (cases.status === 'rejected') unavailable.push('cases');
      if (campaigns.status === 'rejected') unavailable.push('campaigns');
      if (profiles.status === 'rejected') unavailable.push('brandProfiles');
      if (relationships.status === 'rejected') unavailable.push('relationshipObservations');
      const loaded = await createInvestigationSearchSession({
        cases: cases.status === 'fulfilled' ? cases.value : undefined,
        campaigns: campaigns.status === 'fulfilled' ? campaigns.value : undefined,
        brandProfiles: profiles.status === 'fulfilled' ? profiles.value : undefined,
        relationshipObservations: relationships.status === 'fulfilled' ? relationships.value : undefined,
      }, unavailable, { signal: request.signal });
      if (request.signal.aborted) { loaded.dispose(); return; }
      replaceSession(loaded);
      loadError = '';
    } catch {
      if (!request.signal.aborted) {
        replaceSession(null);
        loadError = 'Saved-work search could not be prepared. No saved records were changed.';
      }
    } finally {
      if (controller === request) {
        controller = undefined;
        if (active && queued) void refresh();
        else refreshing = false;
      }
    }
  }

  function clear() {
    active = false; queued = false;
    controller?.abort(); controller = undefined;
    replaceSession(null);
    loadError = ''; refreshing = false;
    scopeKey++;
  }

  function suspend() { pageSuspended = true; clear(); }

  onMount(() => {
    let scope = captureConsoleReferenceScope();
    const workspaceId = scope.workspaceId;
    active = workspaceId !== null;
    queueRefresh();
    const stopReferences = subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (next.workspaceId !== scope.workspaceId || next.generation !== scope.generation) {
        scope = next;
        clear();
        // Clearing tab references is not a workspace change. Restart only this document's index.
        active = !pageSuspended && workspaceId !== null && next.workspaceId === workspaceId;
        queueRefresh();
      }
      references = readConsoleReferenceView();
    });
    const subscriptions = collections.map(collection => subscribeBrowserLocalData(collection, queueRefresh));
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      const next = captureConsoleReferenceScope();
      pageSuspended = false;
      active = workspaceId !== null && next.workspaceId === workspaceId;
      scope = next;
      queueRefresh();
    };
    window.addEventListener('pageshow', resume);
    return () => {
      window.removeEventListener('pageshow', resume);
      stopReferences(); clear(); subscriptions.forEach(unsubscribe => unsubscribe());
    };
  });
</script>

<svelte:window onpagehide={suspend} />
{#key scopeKey}
  <InvestigationSearch {session} {loadError} canReload={!collections.every(closedBrowserLocalCollection)} {compact} {refreshing} {...(onopen ? {onopen} : {})} />
{/key}
{#if !compact}
  <details id="retained-infrastructure" class="infrastructure-disclosure card" open={infrastructureOpen} ontoggle={event => { if (event.currentTarget.isConnected) infrastructureOpen = event.currentTarget.open; }}>
    <summary>Browse retained infrastructure</summary>
    {#if infrastructureOpen && requestedVisit !== null && !restored}<p role="status">This tab navigation reference is no longer available. Clear the return link to browse current saved work.</p><a href="/dashboard#retained-infrastructure">Browse current saved work</a>{/if}
    {#if infrastructureOpen && session && (requestedVisit === null || restored)}
      {#key requestedVisit}<RetainedInfrastructure {session} {...(restored ? {initialVisit:restored} : {})} {...(onopen ? {onopen} : {})} />{/key}
    {:else if infrastructureOpen && (requestedVisit === null || restored)}<p role="status">{loadError || 'Preparing retained infrastructure.'}</p>{/if}
  </details>
{/if}

<style>
  .infrastructure-disclosure{min-width:0;padding:var(--card-pad);margin-top:14px}
  summary{cursor:pointer;overflow-wrap:anywhere}p{overflow-wrap:anywhere}
</style>
