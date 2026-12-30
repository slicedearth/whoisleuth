<script lang="ts">
  import LookupEntry from '#lib/components/LookupEntry.svelte';
  import { prepareLookupCollectionTarget } from '../../../../../packages/evidence/lookup-target.mts';
  import { MAX_OUTBOUND_HTTP_URL_CHARACTERS } from '../../../../../packages/contracts/http-url.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { getContext, onMount, tick } from 'svelte';
  import { isLocalApplication } from '#lib/local-application-context.ts';
  let localApplication = $state(false);
  onMount(() => { localApplication = isLocalApplication(); });
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import PageHeading from '#lib/components/PageHeading.svelte';
  import CoverageTrack from '#lib/components/CoverageTrack.svelte';
  import DomainReading from '#lib/components/DomainReading.svelte';
  import DashboardActivity from '#lib/components/DashboardActivity.svelte';
  import DashboardAttentionSummary from '#lib/components/DashboardAttentionSummary.svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import type { SavedFileOpenRequest } from '#lib/components/SavedFileReview.svelte';
  import { closedBrowserLocalCollection, readBrowserLocalData, subscribeBrowserLocalData } from '#lib/browser-local-data-service.ts';
  import { unavailableNextStep } from '#lib/local-context-load.ts';
  import type { BrowserLocalCollectionDocumentMap } from '#lib/browser-local-data-definitions.ts';
  import { caseFollowUps } from '../../../../../packages/cases/case-follow-ups.mts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { preloadBestEffort, preloadOnIdle } from '#lib/idle-preload.ts';
  import { loadDeferredModule, reloadDeferredModulePage } from '#lib/deferred-module.ts';
  import {
    DASHBOARD_REQUIRED_COLLECTION_IDS,
    buildDashboardAttentionSummary,
    dashboardRecentCases,
    dashboardCollectionRecordCount,
    dashboardWorkspaceState,
    type DashboardAttentionSummary as DashboardAttentionSummaryModel,
    type DashboardWorkspaceState,
  } from '#lib/analysis/dashboard-workspace-state.ts';
  import { statusLabel } from '#lib/analysis/case-record-decisions.ts';
  import { ANALYST_REVIEW_REQUIRED_COLLECTION_IDS } from '#lib/analysis/analyst-review-source-state.ts';
  import { restoreSubmittedFocus } from '#lib/controllers/submitted-draft.ts';
  import { CONSOLE_SAVED_WORK_SEARCH } from '#lib/console-workflow-state.ts';
  const openSavedWorkSearch = getContext<(origin: HTMLElement) => Promise<void>>(CONSOLE_SAVED_WORK_SEARCH);
  let workspaceManagerRequested = $state(false);
  let lookupTarget = $state('');
  let targetError = $state('');
  let lookupDepth = $state<'fast' | 'deep'>('fast');
  import { study } from '#lib/investigation.svelte.ts';
  const resume = $derived(study.places[0]);
  let upcoming=$state<{caseId:string;domain:string;at:string;statement:string}[]>([]);
  let changes=$state<{name:string;at:string|null;count:number}[]>([]);
  let recentCases = $state<BrowserLocalCollectionDocumentMap['cases']>([]);
  let recentBulkSessions = $state<BrowserLocalCollectionDocumentMap['bulk_sessions']>([]);
  const BULK_SESSION_STATE_LABELS = { complete: 'Complete', partial: 'Partial', cancelled: 'Cancelled' } as const;

  function editTarget(input: HTMLInputElement) {
    // Native maxlength can cut a pasted authority before its suffix or credentials.
    if (input.value.length > MAX_OUTBOUND_HTTP_URL_CHARACTERS) {
      input.value = lookupTarget = '';
      targetError = `Enter one target of at most ${MAX_OUTBOUND_HTTP_URL_CHARACTERS} characters. Nothing was opened.`;
      return;
    }
    targetError = '';
    lookupTarget = input.value;
  }

  function openLookup(event: SubmitEvent) {
    event.preventDefault();
    if (!lookupTarget && targetError) return;
    try {
      const q = prepareLookupCollectionTarget(lookupTarget);
      targetError = '';
      void goto(`/lookup?${new URLSearchParams({ q, depth: lookupDepth })}`);
    } catch {
      targetError = 'Enter a domain, IP address or ASN. Links must use HTTP or HTTPS without credentials.';
    }
  }


  type LocalCounts = { cases: number | null; watchlists: number | null; profiles: number | null };

  let counts = $state<LocalCounts>({ cases: null, watchlists: null, profiles: null });
  let summaryPending = $state(true);
  let summaryError = $state('');
  let summaryRecovery = $state<'read' | 'reload' | null>('read');
  let secondaryOpen = $state(false);
  let firstUseTool = $state<'guide' | 'import' | ''>('');
  let savedFileOpenRequest = $state.raw<SavedFileOpenRequest>();
  $effect(() => {
    if (page.url.searchParams.has('infrastructure') || page.url.hash === '#retained-infrastructure'
      || page.url.searchParams.get('review') === 'backup'
      || page.url.searchParams.get('review') === 'package') openSavedWorkTools();
  });
  let workspaceState = $state<DashboardWorkspaceState>('loading');
  let attentionSummary = $state<DashboardAttentionSummaryModel | null>(null);
  let attentionUnavailable = $state(false);
  let nextReviewTime = $state<number | null>(null);
  let workspaceMutationStatus = $state('');
  const moduleController = new AbortController();
  let mounted = false;
  let summaryGeneration = 0;
  let summaryQueued = false;
  let summaryRetryFocus: { origin: HTMLButtonElement; owner: HTMLElement | null } | null = null;
  type SummaryCollection = typeof DASHBOARD_REQUIRED_COLLECTION_IDS[number];
  const dirtyCollections = new Set<SummaryCollection>();
  const retainedDocuments = new Map<SummaryCollection, unknown>();
  const retainedCounts = new Map<SummaryCollection, number>();
  const summaryDocumentIds = new Set<SummaryCollection>([...ANALYST_REVIEW_REQUIRED_COLLECTION_IDS, 'brand_profiles']);

  async function refreshLocalSummary(message = '', collections: readonly SummaryCollection[] = DASHBOARD_REQUIRED_COLLECTION_IDS) {
    if (!mounted) return;
    for (const collection of collections) dirtyCollections.add(collection);
    const requested = [...dirtyCollections];
    if (!requested.length) return;
    const generation = ++summaryGeneration;
    const current = () => mounted && generation === summaryGeneration;
    if (message) workspaceMutationStatus = message;
    summaryPending = true;
    const results = await Promise.allSettled(requested.map(collection => readBrowserLocalData(collection)));
    if (!current()) return;
    results.forEach((result, index) => {
      const collection = requested[index]!;
      if (result.status === 'rejected') {
        retainedCounts.delete(collection);
        retainedDocuments.delete(collection);
      } else {
        retainedCounts.set(collection, dashboardCollectionRecordCount(collection, result.value));
        if (summaryDocumentIds.has(collection)) retainedDocuments.set(collection, result.value);
      }
    });
    dirtyCollections.clear();
    const documents = new Map(retainedDocuments);
    const sourceStates = DASHBOARD_REQUIRED_COLLECTION_IDS.map(collection => retainedCounts.has(collection)
      ? { status: 'ready' as const, count: retainedCounts.get(collection)! } : { status: 'unavailable' as const });
    const nextWorkspaceState = dashboardWorkspaceState(sourceStates);
    const caseRecords = (documents.get('cases') ?? []) as BrowserLocalCollectionDocumentMap['cases'];
    const watchlists = (documents.get('watchlists') ?? {}) as BrowserLocalCollectionDocumentMap['watchlists'];
    const profiles = (documents.get('brand_profiles') ?? []) as BrowserLocalCollectionDocumentMap['brand_profiles'];
    const nextCounts = {
      cases: documents.has('cases') ? caseRecords.length : null,
      watchlists: documents.has('watchlists') ? Object.keys(watchlists).length : null,
      profiles: documents.has('brand_profiles') ? profiles.length : null,
    };
    let nextError = '';
    let nextRecovery: 'read' | 'reload' | null = 'read';
    let nextAttention: DashboardAttentionSummaryModel | null = null;
    let nextAttentionUnavailable = false;
    let nextTime: number | null = null;
    const unavailable = DASHBOARD_REQUIRED_COLLECTION_IDS.filter(collection => !retainedCounts.has(collection));
    if (unavailable.length) {
      // Reading a closed section again cannot open it, so only a failed read is offered another attempt.
      nextRecovery = unavailable.every(closedBrowserLocalCollection) ? null : 'read';
      nextError = unavailableNextStep(unavailable, () => nextWorkspaceState === 'unavailable'
        ? 'One or more required saved collections are unavailable. WHOISleuth cannot classify this workspace as empty.'
        : 'Some saved collections are unavailable. Available saved work is still shown below.');
    }
    if (nextWorkspaceState === 'returning') {
      if (ANALYST_REVIEW_REQUIRED_COLLECTION_IDS.some((source) => !documents.has(source))) {
        nextAttentionUnavailable = true;
      } else {
        try {
          const { buildWorkspaceReviewInbox, nextWorkspaceReviewTime } = await loadDeferredModule(
            () => import('#lib/analysis/workspace-review-inbox.ts'), { signal: moduleController.signal },
          );
          if (!current()) return;
          const reviewState = documents.get('analyst_review_state') as BrowserLocalCollectionDocumentMap['analyst_review_state'];
          const reviewNow = new Date().toISOString();
          const inbox = buildWorkspaceReviewInbox({
            cases: caseRecords,
            profiles,
            detectionRules: documents.get('detection_rules') as BrowserLocalCollectionDocumentMap['detection_rules'],
            websiteSnapshots: documents.get('website_snapshots') as BrowserLocalCollectionDocumentMap['website_snapshots'],
            watchlists,
            bulkSessions: documents.get('bulk_sessions') as BrowserLocalCollectionDocumentMap['bulk_sessions'],
            reviewState,
          }, reviewNow);
          nextTime = nextWorkspaceReviewTime({ watchlists, reviewState }, inbox, reviewNow);
          nextAttention = buildDashboardAttentionSummary({
            inbox,
            cases: caseRecords,
            watchlistCount: Object.keys(watchlists).length,
            now: reviewNow,
          });
        } catch {
          nextAttentionUnavailable = true;
          nextError = 'The local review summary could not be prepared. Available saved work remains accessible.';
          nextRecovery = 'reload';
        }
      }
    }
    if (!current()) return;
    workspaceState = nextWorkspaceState;
    counts = nextCounts;
    const featured=new Set(nextAttention?.items.map(i=>i.caseLink?.id));
    const now=Date.now();
    const nextQuestions=caseRecords.flatMap(c=>featured.has(c.id)?[]:caseFollowUps(c)
      .filter(f=>f.question&&Date.parse(f.at)>now)
      .map(f=>({caseId:c.id,domain:c.domain,at:f.at,statement:f.question!.statement})))
      .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    upcoming=nextQuestions.filter((f,i)=>nextQuestions.findIndex(r=>r.caseId===f.caseId)===i).slice(0,4);
    changes=Object.entries(watchlists).flatMap(([name,entry])=>{
      const recent=entry.history.at(-1);
      return recent?.changeCount?[{name,at:recent.checkedAt,count:recent.changeCount}]:[];
    }).sort((a,b)=>(b.at??'').localeCompare(a.at??'')).slice(0,4);
    recentCases = dashboardRecentCases(caseRecords, nextAttention)
      .filter(record=>!upcoming.some(q=>q.caseId===record.id))
      .filter(record=> !study.places[0]?.href.startsWith('/cases?') || new URLSearchParams(study.places[0].href.split('?')[1]).get('case')!==record.id);
    recentBulkSessions = [...((documents.get('bulk_sessions') ?? []) as BrowserLocalCollectionDocumentMap['bulk_sessions'])]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id)).slice(0, 3);
    attentionSummary = nextAttention;
    attentionUnavailable = nextAttentionUnavailable;
    nextReviewTime = nextTime;
    summaryError = nextError;
    summaryRecovery = nextRecovery;
    summaryPending = false;
    if (summaryRetryFocus) {
      await tick();
      if (!current()) return;
      const { origin, owner } = summaryRetryFocus;
      summaryRetryFocus = null;
      const target = document.getElementById('refresh-dashboard-summary')
        ?? document.getElementById(workspaceState === 'first_use' ? 'getting-started-title' : 'recent-cases-title');
      if (restoreSubmittedFocus(origin, target, owner) && target !== origin) target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }

  function retryLocalSummary(event: MouseEvent) {
    if (summaryRecovery === 'reload') { reloadDeferredModulePage(); return; }
    const origin = event.currentTarget as HTMLButtonElement;
    summaryRetryFocus = { origin, owner: origin.closest('main') };
    void refreshLocalSummary();
  }

  function scheduleSummaryRefresh(collection?: SummaryCollection) {
    if (!mounted) return;
    for (const id of collection ? [collection] : DASHBOARD_REQUIRED_COLLECTION_IDS) dirtyCollections.add(id);
    summaryGeneration++;
    if (document.visibilityState === 'hidden' || summaryQueued) return;
    summaryQueued = true;
    queueMicrotask(() => {
      summaryQueued = false;
      if (mounted) void refreshLocalSummary('', []);
    });
  }

  // An open Dashboard looks again when a saved date passes.
  $effect(() => {
    if (nextReviewTime === null || $reviewClock < nextReviewTime) return;
    nextReviewTime = null;
    scheduleSummaryRefresh();
  });

  // A returning analyst with items due starts from that work; otherwise investigation leads.
  // The form itself never moves or unmounts: only the counts and the attention card change
  // position, and only while the form is idle, so a refresh can neither remove nor shift a form in use.
  const wantsWorkAhead = $derived(workspaceState === 'returning' && Boolean(attentionSummary?.items.length));
  const wantsCountsAhead = $derived(workspaceState === 'returning' && attentionSummary !== null);
  let workAhead = $state(false);
  let countsAhead = $state(false);
  let investigateForm = $state<HTMLFormElement>();
  $effect(() => {
    const desired = wantsWorkAhead, desiredCounts = wantsCountsAhead;
    const editing = Boolean(lookupTarget.trim()) || Boolean(investigateForm?.contains(document.activeElement));
    if (editing) return;
    if (desired !== workAhead) workAhead = desired;
    if (desiredCounts !== countsAhead) countsAhead = desiredCounts;
  });

  function countText(value: number | null): string {
    return value === null ? (summaryPending ? 'Loading' : 'Unavailable') : String(value);
  }

  function openFirstUseTool(tool: 'guide' | 'import') {
    savedFileOpenRequest = undefined;
    firstUseTool = firstUseTool === tool ? '' : tool;
  }

  function openSavedWorkTools(request?: SavedFileOpenRequest) {
    savedFileOpenRequest = request;
    firstUseTool = '';
    secondaryOpen = true;
  }

  function preloadSecondaryWorkspaces() {
    preloadBestEffort(() => import('#lib/components/DashboardSecondaryWorkspaces.svelte'), moduleController.signal);
  }

  onMount(()=>{
    mounted = true;
    const refreshOnReturn = () => scheduleSummaryRefresh();
    const unsubscribe = DASHBOARD_REQUIRED_COLLECTION_IDS.map(collection => subscribeBrowserLocalData(collection, () => scheduleSummaryRefresh(collection)));
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    void refreshLocalSummary();
    const cancelIdlePreload = preloadOnIdle(preloadSecondaryWorkspaces);
    return () => {
      mounted = false;
      summaryGeneration += 1;
      summaryRetryFocus = null;
      for (const stop of unsubscribe) stop();
      retainedDocuments.clear();
      retainedCounts.clear();
      dirtyCollections.clear();
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
      cancelIdlePreload();
      moduleController.abort();
    };
  });

</script>

<svelte:head>
  <title>Dashboard · WHOISleuth</title>
  <meta name="description" content="Start or continue a WHOISleuth domain investigation from the protected console's Dashboard.">
</svelte:head>

<PageHeading guide="storage" eyebrow="Console" title="Dashboard">
  <div class="saved-actions" role="group" aria-label="Continue saved work">
    {#if openSavedWorkSearch}<button type="button" class="link-action" aria-haspopup="dialog" onclick={event => void openSavedWorkSearch(event.currentTarget)}>Search saved work</button>{/if}
    <button type="button" class="link-action" aria-controls={secondaryOpen && !firstUseTool ? 'dashboard-secondary-workspaces' : undefined}
      onpointerenter={preloadSecondaryWorkspaces} onfocus={preloadSecondaryWorkspaces}
      onclick={event => openSavedWorkTools({ focusOwner: event.currentTarget })}>Review a saved file</button>
  </div>
</PageHeading>
{#snippet recentWork()}
<section class="recent-cases" aria-labelledby="recent-cases-title">
  <header><h2 id="recent-cases-title" tabindex="-1">{!recentCases.length && counts.cases ? 'Saved work' : 'Continue a Case'}</h2><a href="/cases">All Cases</a></header>
  {#if recentCases.length}
    <ol class="resume-list">{#each recentCases as record}<li><a href={`/cases?case=${encodeURIComponent(record.id)}`}><strong><DomainReading name={record.domain} /></strong><span>{statusLabel(record.status)} · <time datetime={record.updatedAt}>{formatEvidenceDate(record.updatedAt)}</time></span></a></li>{/each}</ol>
  {:else if counts.cases === null}<p>Cases could not be read.</p>
  {:else if counts.cases > 0}<p>See scheduled questions below or review <a class="text-link" href="#dashboard-attention-title">Attention needed</a>.</p>
  {:else}<p>No Cases saved yet. Keep evidence from Lookup when you need to continue an investigation.</p>{/if}
  {#if recentBulkSessions.length}
    <section class="recent-bulk" aria-labelledby="recent-bulk-title">
      <header><h3 id="recent-bulk-title">Saved Bulk sessions</h3><a href="/bulk#bulk-sessions-title">All sessions</a></header>
      <ol>{#each recentBulkSessions as session}<li><a href={`/bulk?${new URLSearchParams({ session: session.id })}`}><strong>{session.name}</strong><CoverageTrack complete={session.results.length} total={session.domains.length} /><span>{BULK_SESSION_STATE_LABELS[session.state]} · {session.results.length} of {session.domains.length} {session.domains.length === 1 ? 'target' : 'targets'} recorded · <time datetime={session.updatedAt}>{formatEvidenceDate(session.updatedAt)}</time></span></a></li>{/each}</ol>
    </section>
  {/if}
  <nav aria-label="Saved collections"><a href="/monitor?view=watchlists">Watchlists <span>{countText(counts.watchlists)}</span></a><a href="/brands">Brand profiles <span>{countText(counts.profiles)}</span></a></nav>
</section>
{/snippet}
<div class={['dashboard-start', { prioritised: workAhead && attentionSummary }]}>
{#if workAhead && attentionSummary}<DashboardAttentionSummary summary={attentionSummary} />{/if}
<div class="investigation-column">
    {#if resume}
      <a class="continue-work" href={resume.href}><span>Resume investigation</span><strong>{resume.label}</strong></a>
    {/if}
{#if countsAhead && workspaceState==='returning'}{@render recentWork()}{/if}
<form class="dashboard-lookup" bind:this={investigateForm} onsubmit={openLookup}>
  <label for="dashboard-target">Start a lookup</label>
  <LookupEntry bind:depth={lookupDepth}>
    {#snippet field()}
      <input id="dashboard-target" value={lookupTarget} placeholder="Domain, IP address or ASN" autocomplete="off" autocapitalize="none" spellcheck="false"
        oninput={(event) => editTarget(event.currentTarget)} aria-invalid={targetError ? 'true' : undefined} aria-describedby={targetError ? 'dashboard-target-error' : undefined}>
    {/snippet}
    {#snippet action()}
      <button class="primary" type="submit" disabled={!lookupTarget.trim()}>Open Lookup</button>
    {/snippet}
  </LookupEntry>
  {#if targetError}<p id="dashboard-target-error" role="alert">{targetError}</p>{/if}
  <p class="lookup-intent">{lookupDepth === 'fast' ? 'Registration first.' : 'Detailed evidence.'} <a href="/lookup">Sources and request plan</a></p>
  <div class="dashboard-actions">
    <nav aria-label="New investigation"><a class="text-link" href="/discover">Discover candidates</a><a class="text-link" href="/bulk">Triage a list</a>{#if workspaceState === 'returning'}<button type="button" class="link-action" onclick={() => openFirstUseTool('guide')}>Start a guided investigation</button>{/if}</nav>
  </div>
</form>
{#if workspaceMutationStatus}<p class="workspace-mutation-status" role="status" aria-live="polite" aria-atomic="true">{workspaceMutationStatus}</p>{/if}
{#if summaryError}<div class="summary-error"><p role="status">{summaryError}</p>{#if summaryRecovery === 'reload'}<p>Reloading clears unsaved form edits.</p>{/if}{#if summaryRecovery}<button id="refresh-dashboard-summary" class="btn" type="button" disabled={summaryPending} onclick={retryLocalSummary}>{summaryRecovery === 'reload' ? 'Reload review tools' : 'Refresh saved-work summary'}</button>{/if}</div>{/if}

{#if summaryPending && workspaceState !== 'loading'}<p role="status">Refreshing the saved-work summary…</p>{/if}
{#if summaryPending && workspaceState === 'loading'}
<section class="dashboard-state card" aria-live="polite" aria-busy="true">
  <p class="eyebrow">Saved workspace</p>
  <h2>Preparing your Dashboard</h2>
  <p>Reading saved work…</p>
</section>
{:else if workspaceState === 'first_use'}
<section class="dashboard-section getting-started" aria-labelledby="getting-started-title">
  <div class="section-intro">
    <h2 id="getting-started-title" tabindex="-1">Other ways to start</h2>
  </div>
  <div class="getting-started-grid">
    <a class="getting-started-action card" href="/demo"><IntelligenceIcon name="analysis" size={22} /><span><strong>Try the fictional example</strong><small>Explore fixed evidence without a request.</small></span></a>
    <button class="getting-started-action card" type="button" aria-expanded={firstUseTool === 'guide'} onpointerenter={preloadSecondaryWorkspaces} onfocus={preloadSecondaryWorkspaces} onclick={() => openFirstUseTool('guide')}><IntelligenceIcon name="case" size={22} /><span><strong>Start a guided investigation</strong><small>Review the suggested steps for a task.</small></span></button>
    <button class="getting-started-action card" type="button" aria-expanded={firstUseTool === 'import'} onpointerenter={preloadSecondaryWorkspaces} onfocus={preloadSecondaryWorkspaces} onclick={() => openFirstUseTool('import')}><IntelligenceIcon name="registry" size={22} /><span><strong>Import existing work</strong><small>Review a supported workspace backup before adding selected records.</small></span></button>
  </div>
</section>
{:else}
{#if attentionSummary && !countsAhead}<DashboardActivity summary={attentionSummary} />{/if}
{const attentionBeside = $derived((attentionSummary && !workAhead) || (!attentionSummary && attentionUnavailable))}
<div class={['dashboard-work-grid', { single: !attentionBeside }]} aria-busy={summaryPending}>
{#if attentionBeside}<div>
{#if attentionSummary}
  <DashboardAttentionSummary summary={attentionSummary} />
{:else}
  <section class="dashboard-state card" role="status"><h2>Attention summary unavailable</h2><p>The review summary is unavailable. Open the available saved work below.</p></section>
{/if}
</div>{/if}
{#if !countsAhead}{@render recentWork()}{/if}
</div>

{/if}
</div>
</div>

{#if workspaceState==='returning'&&(upcoming.length||changes.length)}
    <section class="schedule" aria-label="Check and review schedule">
      {#if changes.length}
      <div><h2>Material changes</h2><small>Latest retained check per list</small>
       {#each changes as c}<a href="/monitor?view=watchlists"><strong>{c.name}</strong><span>{c.count} changes · {c.at?formatEvidenceDate(c.at):'Time unknown'}</span></a>{/each}</div>
      {/if}
      {#if upcoming.length}
      <div><h2>Upcoming reviews</h2>
       {#each upcoming as q}<a href={'/cases?case='+encodeURIComponent(q.caseId)}><strong>{q.domain} · {formatEvidenceDate(q.at)}</strong><span>{q.statement}</span></a>{/each}</div>
      {/if}
    </section>
  {/if}
  {#if countsAhead && attentionSummary}<DashboardActivity summary={attentionSummary} />{/if}
{#if workspaceState === 'returning'}<section class="secondary-launcher card" aria-labelledby="secondary-launcher-title">
  <div>
    <h2 id="secondary-launcher-title">Saved-work and guided tools</h2>
    <p>Search local work, hand off a browser target, manage templates, follow a guide, or import and export the local workspace.</p>
  </div>
  <button class="btn" type="button" aria-expanded={secondaryOpen && !firstUseTool} aria-controls={secondaryOpen && !firstUseTool ? 'dashboard-secondary-workspaces' : undefined} onpointerenter={preloadSecondaryWorkspaces} onfocus={preloadSecondaryWorkspaces} onclick={()=>openSavedWorkTools()}>Open saved-work tools</button>
</section>
{/if}

<details id="workspaces" class="workspace-directory card" ontoggle={event => { if (event.currentTarget.open) workspaceManagerRequested=true; }}>
  <summary>{localApplication ? 'Workspace details' : 'Manage browser workspaces'}</summary>
  {#if workspaceManagerRequested}<div class="workspace-directory-body"><DeferredSurface load={() => import('#lib/components/BrowserWorkspaceManager.svelte')} props={{}} loadingLabel="Reading workspace information." unavailableLabel="Workspace information could not be loaded." /></div>{/if}
</details>

<!-- Open tools keep their drafts and import results when summary classification changes. -->
{#if firstUseTool || secondaryOpen}
  <div id={firstUseTool ? 'dashboard-first-use-tool' : 'dashboard-secondary-workspaces'}>
    <DeferredSurface
      load={() => import('#lib/components/DashboardSecondaryWorkspaces.svelte')}
      props={{mode:firstUseTool || 'all',onsummarychange:refreshLocalSummary,savedFileOpenRequest}}
      onready={() => {
        const review = page.url.searchParams.get('review');
        if ((review === 'package' || review === 'backup')
          && (document.activeElement === document.body || document.activeElement?.id === 'main-content')) {
          const target = document.getElementById(review === 'backup' ? 'workspace-archive-title' : 'investigation-package-title');
          target?.focus({ preventScroll: true });
          target?.scrollIntoView({ block: 'center' });
        }
      }}
      loadingLabel="Loading saved-work tools."
      unavailableLabel="Saved-work tools could not be loaded."
      placeholder="workspace"
    />
  </div>
{/if}

<style>
  .investigation-column{min-width:0}
  .dashboard-lookup{padding-block:clamp(16px,2vh,24px) 6px;border-top:1px solid var(--border)}
  .dashboard-start:not(.prioritised) .dashboard-lookup>label{font-size:var(--text-lg)}
  .lookup-intent{font-size:var(--text-xs);color:var(--muted);margin:8px 0 0}
  .dashboard-lookup>label{display:block;margin-bottom:8px;font-weight:650}
  .saved-actions,.dashboard-actions nav{display:flex;flex-wrap:wrap;align-items:center;gap:2px 18px;font-size:var(--text-xs)}
  .dashboard-actions{margin-top:5px}
  .saved-actions button,.dashboard-actions :is(a,button){display:inline-flex;align-items:center;min-height:36px}
  .link-action{padding:0;border:0;background:none;color:var(--interface-accent);font:inherit;text-decoration:underline;text-underline-offset:.18em}
  @media(max-width:720px),(pointer:coarse){.saved-actions button,.dashboard-actions :is(a,button){min-height:44px}}
  .dashboard-work-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(240px,.48fr);gap:24px;align-items:start}.dashboard-work-grid>div{min-width:0}.dashboard-work-grid.single{grid-template-columns:minmax(0,1fr)}.recent-cases{min-width:0;margin-top:28px}.recent-cases header{display:flex;align-items:baseline;justify-content:space-between;gap:12px}.recent-cases h2{margin:0;font-size:var(--text-lg)}.recent-cases a{font-size:var(--text-sm)}.recent-cases ol{padding:0;list-style:none}.recent-cases li{border-bottom:1px solid var(--border)}.recent-cases li a{display:grid;gap:3px;padding:10px 0;overflow-wrap:anywhere}
  .resume-list a strong{font-family:var(--mono);font-size:var(--text-xs);font-weight:600;color:var(--text)}
  .resume-list a:hover strong,.resume-list a:focus-visible strong{color:var(--interface-accent)}
  .dashboard-work-grid.single .resume-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:0 24px}
  .recent-cases :is(header,nav) a,.recent-cases .resume-list a strong{color:var(--interface-accent);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.22em;text-decoration-color:color-mix(in srgb,currentColor 52%,transparent)}
  .recent-cases :is(header,nav) a:hover,.recent-cases .resume-list a:hover strong{text-decoration-color:currentColor}
  .recent-cases time{font-variant-numeric:tabular-nums}
  .recent-cases li span,.recent-cases>p{color:var(--muted);font-size:var(--text-xs);line-height:1.5}.recent-cases nav{display:grid;gap:8px;margin-top:22px}.recent-bulk{margin-top:22px}.recent-bulk header{display:flex;align-items:baseline;justify-content:space-between;gap:12px}.recent-bulk h3{margin:0;font-size:var(--text-md)}.recent-cases nav a{display:flex;justify-content:space-between;gap:10px}
  @media(max-width:1150px){.dashboard-work-grid{grid-template-columns:1fr}.recent-cases{margin-top:0}}
  @media(max-width:720px){
    :global(.heading):has(>.saved-actions){margin-bottom:8px;row-gap:4px}
    .dashboard-lookup{padding-top:12px}
  }
  @media(max-width:460px){.saved-actions,.dashboard-actions nav{column-gap:12px}}
  .workspace-directory{margin:20px 0;scroll-margin-top:80px}.workspace-directory-body{padding:0 var(--card-pad) var(--card-pad)}
  .workspace-mutation-status{margin:16px 0 0;padding:10px 12px;border-left:2px solid var(--accent2);background:color-mix(in srgb,var(--accent2) 7%,transparent);color:var(--text);font-size:var(--text-sm);line-height:1.5}
  .summary-error{margin:14px 0 0;color:var(--amber);font-size:var(--text-sm)}
  .summary-error:empty{display:none}
  .secondary-launcher{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:20px;margin-top:28px;padding:18px 20px}.secondary-launcher>div{min-width:0}.secondary-launcher h2{margin:3px 0 0;font:700 var(--text-lg) var(--font-heading)}.secondary-launcher>div>p:not(.eyebrow){max-width:74ch;margin:7px 0 0;color:var(--muted);font-size:var(--text-sm);line-height:1.5}.secondary-launcher button{flex:0 0 auto}
  .dashboard-section{margin-top:20px}
  .dashboard-state{margin-top:28px;padding:20px}.dashboard-state h2{margin:3px 0 0;font:700 1.15rem var(--font-heading)}.dashboard-state>p:not(.eyebrow){max-width:760px;margin:7px 0 0;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .getting-started{container-type:inline-size}.getting-started-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}.getting-started-grid>*{min-width:0}@container (max-width:1019px){.getting-started-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@container (max-width:539px){.getting-started-grid{grid-template-columns:minmax(0,1fr)}}.getting-started-action{display:grid;grid-template-columns:34px minmax(0,1fr);gap:10px;align-items:start;min-width:0;padding:17px;text-align:left;color:var(--text)}button.getting-started-action{width:100%;font:inherit;cursor:pointer}.getting-started-action :global(svg){margin-top:1px;color:var(--accent)}.getting-started-action span{display:grid;gap:5px;min-width:0}.getting-started-action strong{font:650 var(--text-sm) var(--font-sans)}.getting-started-action small{color:var(--muted);font-size:var(--type-supporting-size);line-height:1.45;overflow-wrap:anywhere}.getting-started-action:hover,.getting-started-action:focus-visible{border-color:var(--accent);background:rgb(var(--accent-rgb) / .06)}
  .section-intro{max-width:760px;margin-bottom:14px}
  .section-intro h2{margin:3px 0 0;font:700 1.15rem var(--font-heading)}
  @media(max-width:760px){.secondary-launcher{align-items:stretch;flex-direction:column}.secondary-launcher button{width:100%}}
  .recent-cases + .dashboard-lookup {margin-top:16px;border-top:1px solid var(--border);padding-top:16px}
  .recent-cases .resume-list {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:4px 16px}
  .recent-cases .resume-list a {display:grid;gap:4px;line-height:1.4;padding-block:8px;min-height:44px;overflow-wrap:anywhere}
  .recent-cases header{display:flex;justify-content:space-between;align-items:center;gap:14px}
  .recent-cases h2{font:650 1.12rem/1.4 var(--font-sans)}
  .continue-work{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;justify-content:space-between;min-height:48px;overflow-wrap:anywhere;margin-bottom:12px;border-bottom:1px solid var(--border);font-size:var(--text-sm);text-decoration:none}
  .continue-work span{color:var(--muted)}
  @media(max-width:630px){.dashboard-start .dashboard-lookup{padding:12px}.dashboard-start .dashboard-actions{margin-block:0}}
  .schedule{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(22rem,100%),1fr));gap:24px;margin-block:24px}
  .schedule h2{font-size:1.1rem;margin:0}
  .schedule a{display:grid;gap:4px;border-top:1px solid var(--border);padding:10px 0;margin-top:8px;overflow-wrap:anywhere}
  .schedule span,.schedule small{color:var(--muted);font-size:.89rem}
  @media(min-width:1000px){
    .dashboard-start.prioritised {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(20rem, 1fr);
      align-items: start;
      gap: var(--section-gap);
    }
    .dashboard-start .dashboard-lookup { margin: 0; padding-block: 12px; }
    .dashboard-start:not(.prioritised) .dashboard-lookup:first-child { border-top: 0; }
    .dashboard-lookup .dashboard-actions{margin-block:4px}
    .dashboard-lookup .lookup-intent{margin-block:5px}
  }
</style>
