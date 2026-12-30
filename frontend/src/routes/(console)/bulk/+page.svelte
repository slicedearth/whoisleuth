<script lang="ts">
  import { sectionStrip } from '#lib/section-strip.ts';
  import { HANDOFF_SOURCE_LABELS, handoffMatchesNavigationSource } from '#lib/candidate-handoff-core.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { rememberPlace, restorePosition } from '#lib/investigation.svelte.ts';
  import { websiteDisplayLabel } from '#lib/analysis/bulk-route-model.ts';
  import { beforeNavigate, goto } from '$app/navigation';
  import { page as routePage } from '$app/state';
  import { getContext, onMount, tick, untrack } from 'svelte';
  import { ageLabels, mailLabels, signalOptions, sourceLabels } from '#lib/analysis/bulk-filter-labels.ts';
  import BulkScanQueue from '#lib/components/BulkScanQueue.svelte';
  import ActiveFilters from '#lib/components/ActiveFilters.svelte';
  import BulkMobileDisclosure from '#lib/components/BulkMobileDisclosure.svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import PageHeading from '#lib/components/PageHeading.svelte';
  import { keepFocusBelow } from '#lib/visible-focus.ts';
  import {
    activeProfile,
    type ActiveBrandProfileSourceState,
    type BrandProfile,
  } from '#lib/brand-profiles.ts';
  import { prepareDomainMatch } from '#lib/analysis/brand-profile-signals.ts';
  import type { BrowserLocalCollectionLoadState } from '#lib/browser-local-data-service.ts';
  import {
    consumeCandidateHandoff,
    type Candidate,
    type CandidateHandoff,
    type CertificateTransparencyProvenance,
  } from '#lib/candidate-handoff.ts';
  import { BulkShortlistWorkspace, type BulkShortlistState } from '#lib/controllers/bulk-shortlist-workspace.ts';
  import { comparisonJumpPlacement, sameComparisonPair } from '#lib/controllers/bulk-comparison-jump.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  import { previewWatchlistUpdate, saveReviewedWatchlistUpdate, saveSingleDomainWatchlist } from '#lib/watchlists.ts';
  import type { ReviewedWatchlistUpdate } from '../../../../../packages/workspace/watchlist-storage-review.mts';
  import MonitorMembershipReview from '#lib/components/MonitorMembershipReview.svelte';
  import {
    failedLocalMutationOutcome,
    type LocalMutationOutcome,
  } from '#lib/local-mutation-outcome.ts';
  import { MUTATION_LABELS } from '#lib/analysis/typosquat-generator.ts';
  import { buildCoverageReport } from '#lib/analysis/coverage.ts';
  import { looksLikeLookupToken, parseDomainInput, previewBulkTargets, retainedListInput } from '#lib/analysis/utils.ts';
  import {
    buildScanRelationships,
    RELATIONSHIP_EVIDENCE_VERSION,
  } from '#lib/analysis/relationship-evidence.ts';
  import type { RelationshipObservation } from '#lib/analysis/relationship-evidence.ts';
  import {
    relationshipAdmissionMatchesCurrent,
    type RelationshipRetentionAdmission,
  } from '#lib/analysis/relationship-admission-preview.ts';
  import { relationshipObservationId } from '#lib/analysis/relationship-observation-model.ts';
  import { buildBulkCoverageCsv, buildBulkResultsCsv } from '#lib/analysis/bulk-export.ts';
  import {
    buildDefensiveIndicatorExport,
    prepareDefensiveIndicatorExport,
  } from '#lib/analysis/defensive-indicator-export.ts';
  import { BulkCaseActions } from '#lib/controllers/bulk-case-actions.ts';
  import {
    BulkSessionWorkspace,
    type BulkSessionWorkspaceState,
  } from '#lib/controllers/bulk-session-workspace.ts';
  import {
    BulkMonitorActions,
    type BulkMonitorScope,
  } from '#lib/controllers/bulk-monitor-actions.ts';
  import { BulkCollectionWorkflow } from '#lib/controllers/bulk-collection-workflow.ts';
  import {
    BulkScanController,
    type BulkScanState,
  } from '#lib/controllers/bulk-scan-controller.ts';
  import {
    bulkNavigationView,
    bulkReviewView,
    clearBulkViewFilters,
    columnsForBulkSort,
    createBulkViewState,
    restoreBulkView,
    createBulkListPresentation,
    type BulkListPresentation,
    type BulkListDisclosures,
    type BulkQueueSummary,
  } from '#lib/controllers/bulk-view-state.ts';
  import {
    bulkProfileContextsMatch,
    fromBulkSessionResult,
    quarantineBulkProfileDerivedEvidence,
    reconcileBulkResultProfileContext,
    toBulkSessionResult,
    type ScanMode,
    type ScanResult,
  } from '#lib/analysis/bulk-result-model.ts';
  import {
    BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION,
    bulkProfileContextProvenance,
    normalizeBulkProfileContext,
    planBulkSessionResume,
    summarizeBulkProfileContexts,
    type BulkProfileContextProvenance,
  } from '#lib/analysis/bulk-session-model.ts';
  import {
    defaultBulkSortDirection,
    normalizeBulkPresentationSortKey,
    sortBulkResults,
    type BulkSortDirection,
    type BulkSortKey,
  } from '#lib/analysis/bulk-sort.ts';
  import {
    buildBulkTriageGroups,
    bulkAdvancedFilterOptions,
    matchesBulkAdvancedFilters,
    type BulkAdvancedFilters,
    type BulkAgeFilter,
    type BulkGroupBy,
    type BulkLifecycleFilter,
    type BulkMailFilter,
    type BulkSourceFilter,
  } from '#lib/analysis/bulk-triage.ts';
  import {
    buildBulkRiskComparison,
    buildBulkRiskPresentation,
    buildBulkResultDisplayRows,
    comparableBulkRiskScore,
    countBulkRouteFilters,
    matchesBulkRouteFilter,
    toBulkRouteTriageRow,
    type BulkPrimaryFilter,
  } from '#lib/analysis/bulk-route-model.ts';
  import {
    CAPABILITY_CONTEXT,
    disabledCapabilities,
    disabledCapability,
    type CapabilityGetter,
  } from '#lib/capabilities.ts';
  import { captureConsoleReferenceScope, readBulkWorkflowState, writeBulkWorkflowState } from '#lib/console-workflow-state.ts';
  import {
    loadInvestigationGuide,
    selectInvestigationGuideFocusDomain,
    selectInvestigationGuideReviewDomains,
  } from '#lib/investigation-guide.ts';
  import { localContextLoadStatus, unavailableNextStep } from '#lib/local-context-load.ts';
  import { preloadBestEffort } from '#lib/idle-preload.ts';
  import { loadDeferredModule } from '#lib/deferred-module.ts';
  import type { BulkSession } from '#lib/bulk-sessions.ts';
  import type {
    BulkReviewFilter,
    BulkReviewPreset,
    BulkReviewPresetView,
    BulkReviewState,
    BulkReviewStore,
  } from '#lib/bulk-review.ts';
  import { bulkCreationDate } from '../../../../../packages/workspace/bulk-creation-date.mts';
  import type { BulkResultColumn } from '../../../../../packages/workspace/bulk-columns.mts';
  import { suppliedObservationTime } from '../../../../../packages/evidence/observation.mts';
  import {
    BULK_REVIEW_SCHEMA,
    BULK_REVIEW_SCHEMA_VERSION,
  } from '#lib/analysis/bulk-review-model.ts';
  import {
    buildBulkDomainComparison,
    buildBulkDomainComparisonExport,
    type BulkDomainComparisonFocus,
  } from '#lib/analysis/bulk-domain-comparison.ts';
  import { buildBulkRetryPlan, bulkRetryScope } from '#lib/analysis/bulk-retry-plan.ts';
  import {
    BULK_PACING_OPTIONS,
    buildBulkProgressEstimate,
    buildBulkProgressOutcomes,
    bulkConcurrency,
    normalizeBulkPacing,
    type BulkPacing,
  } from '#lib/analysis/bulk-pacing.ts';
  import { bulkQueryLimit } from '#lib/analysis/bulk-limits.ts';
  import { buildBulkReviewManifest } from '#lib/analysis/bulk-review-export.ts';
  import {
    buildBulkPeerOutlierExport,
    buildBulkPeerOutlierMatrix,
  } from '#lib/analysis/bulk-peer-outliers.ts';
  import {
    buildBulkMailExposureExport,
    buildBulkMailExposureReport,
  } from '#lib/analysis/bulk-mail-exposure.ts';
  import type { BulkReviewCockpitRow } from '#lib/analysis/bulk-review-cockpit.ts';
  import {
    casesInGroup,
    groupCasesByDomain,
    selectedCasesFromGroups,
  } from '../../../../../packages/cases/case-selection.mts';
  import { registerAnalystUndo } from '#lib/analyst-undo.ts';
  const moduleController = new AbortController();
  const preloadModule = (load: () => Promise<unknown>) =>
    preloadBestEffort(load, moduleController.signal);
  let analysisPreloadGeneration = 0;
  let analysisPreloadReady = $state(false);

  import { BulkDomainImport } from '#lib/controllers/bulk-domain-import.ts';
  const PAGE_SIZE = 100;
  type CasesApi = typeof import('#lib/cases.ts');
  type MobileResultView = 'review' | 'list' | 'analysis';
  type WorkspaceTool = 'sessions' | 'review' | 'indicators';
  type BulkReviewApi = typeof import('#lib/bulk-review.ts');
  type RelationshipApi = typeof import('#lib/relationship-observations.ts');
  let handoff = $state.raw<CandidateHandoff | null>(null);
  let retainTabResults: (wasRunning?: boolean) => void = () => {};
  let input = $state('');
  let mode = $state<ScanMode>('fast');
  let pacing = $state<BulkPacing>('standard');
  let view = $state(createBulkViewState());
  let retryStatus = $state('');
  let retainedReasons = $state.raw<readonly string[]>([]);
  const scanController: BulkScanController = new BulkScanController((next) => {
    if (next.revision !== scan.revision) {
      retainedReasons = [];
      if (!next.running) retryStatus = '';
    }
    scan = next;
  });
  let scan: BulkScanState = $state.raw(scanController.state);
  // Progress updates must not rerun result analysis between batched publications.
  const results = $derived(scan.results);
  let status = $state('');
  // Any explicit change to the draft reopens a collapsed scan summary.
  let queueOpenRequest = $state(0);
  let queueRestoreRequest = $state(0);
  let queueRestoreSummary = $state<BulkQueueSummary>('saved');
  let queueSummary: BulkQueueSummary | null = null;
  const closedDisclosures: BulkListDisclosures = { row: new Set(), risk: new Set() };
  let listDisclosures = $state.raw<BulkListDisclosures>(closedDisclosures);
  let listPresentation = $state.raw(createBulkListPresentation());
  function presentList(changes: Partial<BulkListPresentation>) {
    listPresentation = { ...listPresentation, ...changes };
  }
  let caseOrigin: string | null = null;
  let returningToCaseLink = false;
  let lookupOrigin: string | null = null;
  let queue = $state({domain:null as string|null,advance:false,progress:false});
  let position: number | undefined;
  let stopRestore: (() => void) | undefined;
  beforeNavigate(({to})=>{
    if (!results.length || to?.url.pathname==='/bulk') return;
    position = scrollY;
    rememberPlace({section:mobileResultView, href:'/bulk',y:position,label:'Bulk · '+(mobileResultView==='review' && queue.domain || results.length+' results')});
  });
  let pendingListFocus: string | null = null;
  function changeListDisclosure(kind: keyof BulkListDisclosures, domain: string, open: boolean) {
    if (listDisclosures[kind].has(domain) === open) return;
    const next = new Set(listDisclosures[kind]);
    if (open) next.add(domain);
    else next.delete(domain);
    listDisclosures = { ...listDisclosures, [kind]: next };
  }
  const domainImport = new BulkDomainImport(value => {
    if (value.input !== undefined) { input = value.input; queueOpenRequest++; }
    status = value.status;
  });
  function setDomainInput(value: string, open = true) {
    domainImport.changed();
    input = value;
    if (open) queueOpenRequest++;
  }
  let indicatorFormat = $state<'domains' | 'hosts' | 'dnsmasq' | 'rpz' | 'stix' | 'misp'>(
    'domains',
  );
  let indicatorWildcards = $state(false);
  let indicatorStatus = $state('');
  let watchlistName = $state('');
  let saveStatus = $state('');
  let monitorReview = $state.raw<ReviewedWatchlistUpdate | null>(null);
  let monitorBusy = $state(false);
  function setWatchlistName(value: string) { monitorActions.cancel(); watchlistName = value; }
  let profile = $state<BrandProfile | null>(null);
  let profileSourceState = $state<ActiveBrandProfileSourceState>('loading');
  const shortlistWorkspace = new BulkShortlistWorkspace({
    loadStorage: () => loadDeferredModule(() => import('#lib/shortlist.ts'), { signal: moduleController.signal }),
    publish: next => { shortlistState = next; },
    confirm: message => confirm(message),
    registerUndo: registerAnalystUndo,
  });
  let shortlistState: BulkShortlistState = $state.raw(shortlistWorkspace.state);
  const shortlist = $derived(shortlistState.records);
  const shortlistStatus = $derived(shortlistState.status);
  let draftStatus = $state('');
  const shortlistSourceState = $derived(shortlistState.sourceState);
  let cases = $state<CaseRecord[]>([]);
  let caseStatus = $state('');
  let caseMutationBusy = $state(false);
  let casesSourceState = $state<BrowserLocalCollectionLoadState>('idle');
  let retainedRelationshipIds = $state<Set<string>>(new Set());
  let relationshipRetentionStatus = $state('');
  let relationshipsSourceState = $state<BrowserLocalCollectionLoadState>('idle');
  const sessionWorkspace = new BulkSessionWorkspace({
    loadStorage: () =>
      loadDeferredModule(() => import('#lib/bulk-sessions.ts'), { signal: moduleController.signal }),
    scan: () => ({
      running: scan.running,
      results,
      cancelled: scan.cancelled,
    }),
    publish: (next) => {
      sessionState = next;
    },
    confirm: (message) => confirm(message),
  });
  let sessionState: BulkSessionWorkspaceState = $state.raw(sessionWorkspace.state);
  const scanStartedAt = $derived(sessionState.startedAt);
  let bulkReviewStore = $state<BulkReviewStore>({
    schema: BULK_REVIEW_SCHEMA,
    version: BULK_REVIEW_SCHEMA_VERSION,
    presets: [],
    rows: [],
  });
  let bulkReviewStatus = $state('');
  const rowCountLabel = (count: number) => count === 1 ? '1 row' : count + ' rows';
  let bulkReviewSourceState = $state<BrowserLocalCollectionLoadState>('idle');
  let localContextStatus = $state('');
  let workspaceToolsOpen = $state(false);
  let workspaceTool = $state<WorkspaceTool>('sessions');
  let sessionToOpen = $state.raw<BulkSession | null>(null);
  let sessionLinkStatus = $state('');
  let mobileResultView = $state<MobileResultView>('list');
  let mobileResultNavigation = $state<HTMLDivElement>();
  let outputOnly = $state(false);
  let filtersOpen = $state(false), filtersPanel = $state<HTMLElement>();
  let bulkReviewApi: BulkReviewApi | null = null;
  let relationshipApi: RelationshipApi | null = null;
  let bulkReviewLoad: Promise<void> | null = null;
  let relationshipLoad: Promise<void> | null = null;
  let casesApi: CasesApi | null = null;
  let primaryResultContextLoad: Promise<void> | null = null;
  let caseOptions = $state<ReadonlyArray<CasesApi['CASE_DISPOSITIONS'][number]>>([]);
  const capabilityReport = getContext<CapabilityGetter>(CAPABILITY_CONTEXT);
  const lookupDisabled = $derived(disabledCapability(capabilityReport?.() || null, 'lookup'));
  const scanLimitations = $derived(
    disabledCapabilities(
      capabilityReport?.() || null,
      mode === 'fast'
        ? ['rdap', 'availability']
        : [
            'rdap',
            'whois',
            'availability',
            'dns_intelligence',
            'website_probe',
            'tls_intelligence',
          ],
    ),
  );
  let caseSelections = $state<ReadonlyMap<string, string>>(new Map());
  // One exact-domain grouping of the loaded Case snapshot, reused for presence, choices and the selected incident.
  const caseGroups = $derived(groupCasesByDomain(cases));
  const caseByDomain = $derived(selectedCasesFromGroups(caseGroups, caseSelections));
  function selectIncidentCase(domain: string, id: string) {
    if (caseMutationBusy || !cases.some((record) => record.id === id && record.domain === domain))
      return false;
    caseSelections = new Map(caseSelections).set(domain, id);
    return true;
  }
  function caseTriageRow(row: ScanResult) {
    const selected = caseByDomain.get(row.domain) || null;
    return toBulkRouteTriageRow(
      row,
      selected,
      casesSourceState !== 'ready'
        ? 'unavailable'
        : !selected && casesInGroup(caseGroups, row.domain).length
          ? 'selection_required'
          : 'ready',
    );
  }
  const mutationLabels = MUTATION_LABELS as Record<string, string>;
  const mutationOptions = $derived(
    [...new Set(results.flatMap((row) => row.mutationTypes))].sort((a, b) =>
      (mutationLabels[a] || a).localeCompare(mutationLabels[b] || b),
    ),
  );
  const triageRows = $derived(results.map(caseTriageRow));
  // One canonical projection per result, reused by the filter and grouping instead of projecting each row three times.
  const triageRowByResult = $derived(new Map(results.map((row, index) => [row, triageRows[index]!])));
  const triageRowFor = (row: ScanResult) => triageRowByResult.get(row) ?? caseTriageRow(row);
  const advancedFilters = $derived<BulkAdvancedFilters>({
    source: view.sourceFilter,
    lifecycle: view.lifecycleFilter,
    age: view.ageFilter,
    mail: view.mailFilter,
    registrar: view.registrarFilter,
    caseDisposition: casesSourceState === 'ready' ? view.caseDispositionFilter : '',
  });
  const bulkReviewStateByDomain = $derived(
    new Map(bulkReviewStore.rows.map((row) => [row.domain, row.state])),
  );
  const riskComparison = $derived(buildBulkRiskComparison(results));
  const filtered = $derived.by(() =>
    sortBulkResults(
      results.filter(
        (row) =>
          matchesBulkRouteFilter(
            row,
            {
              filter: view.filter,
              mutationFilter: view.mutationFilter,
              signalFilters: view.signalFilters,
            },
            riskComparison,
          ) &&
          matchesBulkAdvancedFilters(triageRowFor(row), advancedFilters) &&
          matchesReviewState(row.domain),
      ),
      view.sortKey,
      view.sortDirection,
      (row) => comparableBulkRiskScore(row, riskComparison),
    ),
  );
  const mailExposureReport = $derived(
    buildBulkMailExposureReport(filtered.map(toBulkSessionResult), {
      observedAt: scanStartedAt,
      officialDomains: profileSourceState === 'ready' ? profile?.officialDomains || [] : [],
      profile: profileSourceState === 'ready' ? profile?.mailProtectionProfile || null : null,
      profileSourceState,
      currentProfileContext: currentProfileContext(),
    }),
  );
  const advancedFilterOptions = $derived(bulkAdvancedFilterOptions(triageRows));
  const groupSummary = $derived(buildBulkTriageGroups(filtered.map(triageRowFor), view.groupBy));
  const peerOutlierMatrix = $derived(buildBulkPeerOutlierMatrix(filtered));
  const shortlistedDomains = $derived(new Set(shortlist.map((item) => item.domain)));
  const reviewedIndicatorRows = $derived(
    casesSourceState === 'ready'
      ? filtered.map((row) => ({
          ...row,
          analystDisposition:
            caseByDomain.get(row.domain)?.disposition ||
            (casesInGroup(caseGroups, row.domain).length ? 'selection_required' : 'unreviewed'),
        }))
      : [],
  );
  const indicatorPreflight = $derived(
    prepareDefensiveIndicatorExport(reviewedIndicatorRows, {
      selectedDomains: [...shortlistedDomains],
      officialDomains: profile?.officialDomains || [],
      allowlistedDomains: profile?.allowlistedDomains || [],
      approvedPartnerDomains: profile?.approvedPartnerDomains || [],
      format: indicatorFormat,
      includeWildcards: indicatorWildcards,
    }),
  );
  const indicatorCount = $derived(
    casesSourceState === 'ready' ? indicatorPreflight.domains.length : 0,
  );
  const indicatorEligibilityAvailable = $derived(
    casesSourceState === 'ready' &&
      shortlistSourceState === 'ready' &&
      profileSourceState === 'ready',
  );
  const indicatorProfileContextUnavailableCount = $derived(
    indicatorPreflight.exclusions.filter((item) => item.reason === 'profile_context_unavailable')
      .length,
  );
  const selectedIndicatorCount = $derived(
    filtered.filter((row) => shortlistedDomains.has(row.domain)).length,
  );
  const selectedRows = $derived(filtered.filter((row) => shortlistedDomains.has(row.domain)));
  /** Selected results that the filters hide. Selection actions never include them. */
  const hiddenSelection = $derived(results.filter((row) => shortlistedDomains.has(row.domain)).length - selectedRows.length);
  const monitorAllBlockedCount = $derived(
    results.filter((row) => row.saved.profileContext.sourceState !== 'ready').length,
  );
  const monitorSelectedBlockedCount = $derived(
    selectedRows.filter((row) => row.saved.profileContext.sourceState !== 'ready').length,
  );
  const comparisonCandidates = $derived(
    selectedRows.length === 2 ? selectedRows : results.length === 2 ? results : [],
  );
  // A retry can leave two results from different times in one session.
  // The portable comparison has only one clock: do not invent a shared one.
  const comparisonResults = $derived(comparisonCandidates.map(toBulkSessionResult));
  const comparisonTimes = $derived(comparisonResults.map(suppliedObservationTime));
  const domainComparison = $derived(
    comparisonCandidates.length === 2
      ? buildBulkDomainComparison(
          comparisonResults[0]!,
          comparisonResults[1]!,
          comparisonTimes[0] === comparisonTimes[1] ? comparisonTimes[0] : null,
          {
            leftDnsQueryStates: comparisonCandidates[0]!.dnsQueryStates,
            rightDnsQueryStates: comparisonCandidates[1]!.dnsQueryStates,
            leftEvidenceHref: `#bulk-result-${results.indexOf(comparisonCandidates[0]!)}`,
            rightEvidenceHref: `#bulk-result-${results.indexOf(comparisonCandidates[1]!)}`,
          },
        )
      : null,
  );
  const retryScope = $derived(bulkRetryScope({ selectionState: shortlistSourceState, selected: selectedRows, hidden: hiddenSelection, filtered }));
  const retryPlan = $derived(retryScope.rows ? buildBulkRetryPlan(retryScope.rows.map(toBulkSessionResult), mode) : null);
  const retryWithheld = $derived(
    retryScope.withheld === 'loading' ? 'The saved selection is still loading, so no retry is planned yet.'
      : retryScope.withheld === 'unavailable'
        ? `The saved selection could not be read, so no retry is planned. ${unavailableNextStep(['shortlist'], () => 'Reload to read it again; saved work has not been changed.')}`
        : retryScope.withheld === 'hidden'
          ? `The filters hide ${hiddenSelection === 1 ? 'the only selected result' : `all ${hiddenSelection} selected results`}, so no retry is planned. Change the filters or the selection to plan one.`
          : '',
  );
  const resultIndexByRow = $derived(new Map(results.map((row, index) => [row, index])));
  const cockpitRows = $derived<BulkReviewCockpitRow[]>(
    filtered.map((row) => {
      const caseRecord = caseByDomain.get(row.domain) || null;
      const contextReady = row.saved.profileContext.sourceState === 'ready';
      return {
        resultIndex: resultIndexByRow.get(row) ?? -1,
        domain: row.domain,
        availability: row.availability,
        confidence: row.confidence,
        risk: row.risk,
        riskPresentation: buildBulkRiskPresentation(row, riskComparison),
        opportunity: row.opportunity,
        activity: websiteDisplayLabel(row),
        registrar: row.registrar,
        reviewState:
          bulkReviewSourceState === 'ready'
            ? bulkReviewStateByDomain.get(row.domain) || 'unreviewed'
            : 'unavailable',
        shortlisted: shortlistSourceState === 'ready' ? shortlistedDomains.has(row.domain) : null,
        trusted: contextReady ? Boolean(row.trusted) : null,
        profileContextReady: contextReady,
        profileContextLimitation: row.saved.profileContext.limitation,
        sourceCoverage: row.sourceCoverage,
        error: row.error,
        caseRecord:
          casesSourceState === 'ready' && caseRecord
            ? { id: caseRecord.id, disposition: caseRecord.disposition }
            : null,
      };
    }),
  );
  const counts = $derived(countBulkRouteFilters(results, riskComparison));
  const pageCount = $derived(Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
  const currentPage = $derived(Math.min(view.page, pageCount));
  const visibleResults = $derived(
    filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
  );
  // Check the whole selection, not just the visible page. A source status
  // (including "Not collected") is information, never an empty column.
  const emptyListColumns = $derived.by(() => {
    const empty: BulkResultColumn[] = [];
    if (!filtered.length || comparisonTargetRows || scan.running) return empty;
    if (filtered.every(row => row.registrar === '—')) empty.push('registrar');
    if (filtered.every(row => !bulkCreationDate(row.saved))) empty.push('created');
    if (filtered.every(row => !row.mutationTypes.length)) empty.push('mutation');
    return empty;
  });
  function displayRows(visibleResults: typeof results) {
    return buildBulkResultDisplayRows({
      visibleResults,
      allResults: results,
      shortlistedDomains,
      caseByDomain,
      reviewStateByDomain: bulkReviewStateByDomain,
      mutationLabels,
      riskComparison,
    });
  }
  const resultRows = $derived(displayRows(visibleResults));
  // The comparison's All / Differences / Unresolved choice lives here so it survives leaving the Analysis view; a new
  // compared pair starts again from All.
  let comparisonFocus = $state<BulkDomainComparisonFocus>('all');
  let comparisonPair = '';
  $effect(() => {
    const pair = domainComparison ? JSON.stringify([domainComparison.leftDomain, domainComparison.rightDomain]) : '';
    untrack(() => { if (pair !== comparisonPair) { comparisonPair = pair; comparisonFocus = 'all'; } });
  });
  // Opening a compared result binds to that exact retained result object, never to its index, so a changed scan or
  // session cannot open a different domain at the same position. Filters, sort, shortlist and saved views are not
  // changed: an in-filter result opens on its page, and a result the filters exclude is only named until the analyst
  // explicitly shows it on its own. If the analyst's own list changes move it to another page, the list says where it
  // is. Return goes back to the comparison only while the same ordered pair is still compared; otherwise it says so.
  type ComparisonResult = (typeof results)[number];
  type ComparisonJump = Readonly<{ target: ComparisonResult; domain: string; pair: readonly [ComparisonResult, ComparisonResult];
    opener: string; previousPage: number }>;
  let comparisonJump = $state.raw<ComparisonJump | null>(null);
  let revealComparisonTarget = $state(false);
  let comparisonReopen = $state(false);
  let comparisonUnavailable = $state<string | null>(null);
  let pendingComparisonFocus: ComparisonResult | null = null;
  let pendingComparisonReturn: Readonly<{ pair: ComparisonJump['pair']; opener: string; domains: string }> | null = null;
  const comparisonPlacement = $derived(comparisonJumpPlacement({ target: comparisonJump?.target ?? null, results, filtered,
    pageSize: PAGE_SIZE, currentPage, revealed: revealComparisonTarget }));
  const comparisonTargetIndex = $derived(comparisonPlacement.index);
  const comparisonTargetInFilter = $derived(comparisonPlacement.position !== -1);
  const comparisonTargetPage = $derived(comparisonPlacement.page);
  const comparisonTargetShown = $derived(comparisonPlacement.shown);
  const samePair = (pair: ComparisonJump['pair']) => sameComparisonPair(Boolean(domainComparison), comparisonCandidates, pair);
  const comparisonTargetRows = $derived(comparisonJump && comparisonTargetIndex !== -1 && revealComparisonTarget && !comparisonTargetInFilter
    ? displayRows([comparisonJump.target])
    : null);
  const markedResults = $derived(listPresentation.marks.size
    ? (comparisonTargetRows && comparisonJump ? [comparisonJump.target] : filtered).filter(row => listPresentation.marks.has(row.domain))
    : []);
  function openComparisonEvidence(event: MouseEvent, rowId: string, side: 'left' | 'right') {
    const target = comparisonCandidates[side === 'left' ? 0 : 1];
    const [left, right] = comparisonCandidates;
    if (!target || !left || !right || !results.includes(target)) return;
    event.preventDefault();
    const previousPage = comparisonJump?.previousPage ?? view.page;
    comparisonUnavailable = null;
    comparisonJump = { target, domain: target.domain, pair: [left, right], opener: `${rowId}:${side}`, previousPage };
    revealComparisonTarget = false;
    const position = filtered.indexOf(target);
    if (position !== -1) view.page = Math.floor(position / PAGE_SIZE) + 1;
    pendingComparisonFocus = target;
    selectResultView('list');
  }
  async function focusComparisonTarget() {
    const target = pendingComparisonFocus;
    if (!target || comparisonJump?.target !== target) return;
    await tick();
    if (pendingComparisonFocus !== target || comparisonJump?.target !== target) return;
    const index = results.indexOf(target);
    const element = comparisonTargetShown ? document.getElementById(`bulk-result-${index}`) : document.getElementById('bulk-comparison-jump-note');
    if (!element) return;
    pendingComparisonFocus = null;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center' });
  }
  async function showComparisonTarget() {
    if (!comparisonJump || comparisonTargetIndex === -1) return;
    revealComparisonTarget = true;
    pendingComparisonFocus = comparisonJump.target;
    await focusComparisonTarget();
  }
  async function showComparisonTargetPage() {
    if (!comparisonJump || !comparisonTargetInFilter) return;
    view.page = comparisonTargetPage;
    pendingComparisonFocus = comparisonJump.target;
    await focusComparisonTarget();
  }
  function resetComparisonNavigation() {
    revealComparisonTarget = false; pendingComparisonFocus = null;
    pendingComparisonReturn = null; comparisonReopen = false;
  }
  function endComparisonJump() {
    comparisonJump = null;
    resetComparisonNavigation();
  }
  async function reportComparisonUnavailable(domains: string) {
    comparisonUnavailable = `The comparison of ${domains} is no longer shown because the compared results or their order changed. Your filters and sort are unchanged.`;
    await tick();
    const note = document.getElementById('bulk-comparison-return-note');
    note?.focus({ preventScroll: true });
    note?.scrollIntoView({ block: 'center' });
  }
  async function returnToComparison() {
    const jump = comparisonJump;
    if (!jump) return;
    const domains = `${jump.pair[0].domain} and ${jump.pair[1].domain}`;
    const comparable = samePair(jump.pair);
    if (comparable) view.page = jump.previousPage;
    endComparisonJump();
    selectResultView('analysis');
    if (!comparable) { await reportComparisonUnavailable(domains); return; }
    pendingComparisonReturn = { pair: jump.pair, opener: jump.opener, domains };
    comparisonReopen = true;
  }
  async function focusComparisonOpener() {
    const pending = pendingComparisonReturn;
    pendingComparisonReturn = null;
    comparisonReopen = false;
    if (!pending) return;
    await tick();
    // The comparison loaded asynchronously; it must still compare the same ordered results before its link is used.
    if (!samePair(pending.pair)) { await reportComparisonUnavailable(pending.domains); return; }
    const element = document.querySelector<HTMLElement>(`[data-comparison-opener="${CSS.escape(pending.opener)}"]`) ?? document.getElementById('domain-comparison-title');
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: 'center' });
  }
  const preloadFilters = () => preloadModule(() => import('#lib/components/BulkTriageControls.svelte'));
  /** The control stays in reach while the list scrolls, so what it opens may be above the visible rows. */
  function revealFilters() {
    const edge = mobileResultNavigation?.getBoundingClientRect().bottom ?? 0;
    if (filtersPanel && filtersPanel.getBoundingClientRect().top < edge) filtersPanel.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  async function toggleFilters(output = false) {
    filtersOpen = !filtersOpen || outputOnly !== output;
    outputOnly = output && filtersOpen;
    if (!filtersOpen) return;
    await tick();
    revealFilters();
  }
  function keepResultControlsVisible(navigation: HTMLElement) {
    const results = navigation.closest<HTMLElement>('#results');
    if (!results) return;
    const focus = keepFocusBelow(results, () =>
      getComputedStyle(navigation).position === 'sticky' ? navigation : null);
    // A resize can cover the focused control without another focus event.
    // Read the sticky position after layout, outside resize delivery.
    let frame: number | null = null;
    const resize = new ResizeObserver(() => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        focus.reveal();
      });
    });
    resize.observe(navigation);
    return () => {
      resize.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      focus.destroy();
    };
  }

  async function openSelectionActions() {
    outputOnly = false;
    filtersOpen = true;
    await tick();
    revealFilters();
    selectionActionsRequested = true;
    focusSelectionActions();
  }
  let selectionActionsRequested = false;
  function focusSelectionActions() {
    const target = document.getElementById('bulk-selection-summary');
    if (!selectionActionsRequested || !target) return;
    selectionActionsRequested = false;
    target.scrollIntoView({ block: 'center', behavior: 'instant' });
    target.focus({ preventScroll: true });
  }
  function chooseResultView(next: MobileResultView) {
    endComparisonJump();
    comparisonUnavailable = null;
    selectResultView(next);
  }
  async function focusReturningListRow() {
    if (!pendingListFocus) return;
    // The table module can resolve before its Case links have been populated.
    if (returningToCaseLink) {
      await ensurePrimaryResultContext();
      await tick();
      if (moduleController.signal.aborted || mobileResultView !== 'list') return;
    }
    const row = resultRows.find(row => row.domain === pendingListFocus);
    pendingListFocus = null;
    const heading = document.getElementById('bulk-results-title');
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement && active !== heading && active !== document.getElementById('results')) return;
    const source = row ? document.getElementById(`bulk-result-${row.resultIndex}`) : null;
    const action = [...(source?.querySelectorAll<HTMLButtonElement>('button[data-open-lookup]') ?? [])]
      .find(button => button.getClientRects().length > 0);
    const caseLink = returningToCaseLink ? source?.querySelector<HTMLAnchorElement>('a.case-open') : null;
    const target = caseLink?.getClientRects().length ? caseLink : action ?? heading;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: action ? 'center' : 'start' });
  }
  // Provenance remains exact-host only. A subdomain candidate may collapse to
  // its registrable collection target, but its CT or mutation context must not
  // be misattributed to that broader domain.
  const provenanceByDomain = $derived(
    new Map(
      (handoff?.candidates || []).map((candidate) => [candidate.domain.toLowerCase(), candidate]),
    ),
  );
  const relationshipSummary = $derived(buildScanRelationships(scan.running ? [] : results));
  const relationshipSourceContextId = $derived(
    `${scan.revision}\u0000${sessionState.currentId || 'transient'}\u0000${scanStartedAt}`,
  );
  const parsedInput = $derived(parseDomainInput(input));
  const preview = $derived(previewBulkTargets(parsedInput.entries));
  const scanTargets = $derived(preview.targets);
  const implausibleEntries = $derived(scanTargets.filter((entry) => !looksLikeLookupToken(entry)));
  const equivalentTargetCount = $derived(
    parsedInput.entries.length - preview.rejected - scanTargets.length,
  );
  const scanProgress = $derived(
    buildBulkProgressEstimate(scan.completed, scan.total, scan.elapsedMs),
  );
  const currentQueryLimit = $derived(bulkQueryLimit(mode));
  const scanOutcomes = $derived(buildBulkProgressOutcomes(results, scan.total));
  const activeConcurrency = $derived(bulkConcurrency(mode, pacing));
  $effect(() => {
    if (routePage.url.searchParams.has('investigation') && !scan.running && results.length) {
      try {
        selectInvestigationGuideReviewDomains(results.map((row) => row.domain));
      } catch (cause) {
        status =
          cause instanceof Error
            ? cause.message
            : 'Could not retain the guided review selection. Bulk results remain available.';
      }
    }
  });
  const coverageInputs = $derived.by(() => {
    if (
      profileSourceState !== 'ready' ||
      !handoff ||
      !['typosquat', 'keyword'].includes(handoff.source)
    )
      return null;
    const generated = handoff.generatedCandidates || handoff.candidates;
    const match = prepareDomainMatch(profile);
    const trusted = new Set<string>();
    for (const { domain } of generated) {
      if (match(domain)) trusted.add(domain);
    }
    return { generated, trusted };
  });
  const coverage = $derived.by(() => {
    if (!coverageInputs) return null;
    const { generated, trusted } = coverageInputs;
    return buildCoverageReport(
      results.map((row) => ({
        ...row.saved,
        domain: row.domain,
        availability: row.availability,
        mutationTypes: row.mutationTypes,
      })),
      generated,
      trusted,
      mutationLabels,
    );
  });

  function currentProfileContext(): BulkProfileContextProvenance {
    return bulkProfileContextProvenance(profileSourceState, profile);
  }

  function restoreWorkflowResults(
    restored: ReturnType<typeof readBulkWorkflowState<ScanResult>>,
  ): void {
    if (!restored) return;
    const candidates = restored.results
      .slice(0, 2000)
      .filter((row): row is ScanResult => Boolean(row?.saved));
    const rowContexts = candidates.map((row) => ({
      profileContext: normalizeBulkProfileContext(
        row.saved.profileContext,
        BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION,
      ),
    }));
    const declared = restored.profileContext
      ? normalizeBulkProfileContext(
          restored.profileContext,
          BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION,
        )
      : null;
    const rootBound =
      Boolean(declared) &&
      rowContexts.length === candidates.length &&
      bulkProfileContextsMatch(declared!, summarizeBulkProfileContexts(rowContexts));
    const current = currentProfileContext();
    let quarantined = 0;
    const restoredResults = candidates.map((row) => {
      const retained = normalizeBulkProfileContext(
        row.saved.profileContext,
        BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION,
      );
      if (
        !rootBound ||
        current.sourceState !== 'ready' ||
        retained.sourceState !== 'ready' ||
        !bulkProfileContextsMatch(retained, current)
      ) {
        quarantined += 1;
        return quarantineBulkProfileDerivedEvidence(row);
      }
      return reconcileBulkResultProfileContext(row, current);
    });
    scanController.restore(restoredResults, restored.total, {
      completed: restored.completed,
      cancelled: restored.cancelled === true,
    });
    if (quarantined) {
      status =
        `${restored.status} Withheld profile-derived trust, matches, and Risk for ${quarantined} restored row${quarantined === 1 ? '' : 's'} until rescanned under the current settled Brand Profile context.`.trim();
    }
  }

  async function ensureBulkReviewContext() {
    if (bulkReviewSourceState === 'ready' || bulkReviewSourceState === 'loading')
      return bulkReviewLoad ?? Promise.resolve();
    bulkReviewSourceState = 'loading';
    bulkReviewLoad = loadDeferredModule(() => import('#lib/bulk-review.ts'), {
      signal: moduleController.signal,
    })
      .then(async (module) => {
        bulkReviewApi = module;
        bulkReviewStore = await module.loadBulkReviewStore();
        bulkReviewSourceState = 'ready';
      })
      .catch(() => {
        bulkReviewSourceState = 'unavailable';
        view.reviewStateFilter = '';
      })
      .finally(() => {
        bulkReviewLoad = null;
      });
    return bulkReviewLoad;
  }

  async function ensureRelationshipContext() {
    if (relationshipsSourceState === 'ready' || relationshipsSourceState === 'loading')
      return relationshipLoad ?? Promise.resolve();
    relationshipsSourceState = 'loading';
    relationshipLoad = loadDeferredModule(() => import('#lib/relationship-observations.ts'), {
      signal: moduleController.signal,
    })
      .then(async (module) => {
        relationshipApi = module;
        const observations = await module.loadRelationshipObservations();
        retainedRelationshipIds = new Set(observations.map((item) => item.id));
        relationshipsSourceState = 'ready';
      })
      .catch(() => {
        relationshipsSourceState = 'unavailable';
      })
      .finally(() => {
        relationshipLoad = null;
      });
    return relationshipLoad;
  }

  async function ensurePrimaryResultContext() {
    if (
      (shortlistSourceState === 'ready' || shortlistSourceState === 'unavailable') &&
      (casesSourceState === 'ready' || casesSourceState === 'unavailable')
    )
      return;
    if (primaryResultContextLoad) return primaryResultContextLoad;
    casesSourceState = 'loading';
    primaryResultContextLoad = loadDeferredModule(
      () =>
        Promise.allSettled([
          shortlistWorkspace.ensureLoaded(),
          import('#lib/cases.ts').then(async (module) => {
            casesApi = module;
            cases = await module.loadCases();
            caseOptions = module.CASE_DISPOSITIONS;
            casesSourceState = 'ready';
          }),
        ]),
      { signal: moduleController.signal },
    )
      .then((settled) => {
        if (settled[1]?.status === 'rejected') {
          casesSourceState = 'unavailable';
          view.caseDispositionFilter = '';
          caseOptions = [];
        }
        const unavailable: ('shortlist' | 'cases')[] = [];
        if (shortlistSourceState === 'unavailable') unavailable.push('shortlist');
        if (casesSourceState === 'unavailable') unavailable.push('cases');
        if (unavailable.length)
          localContextStatus = unavailableNextStep(unavailable, (failed) =>
            `Some saved result context could not be loaded (${failed.map((id) => id === 'cases' ? 'case' : id).join(', ')}). Collected results remain available; reload to retry the missing context.`);
      })
      .catch(() => {
        casesSourceState = 'unavailable';
        view.caseDispositionFilter = '';
        caseOptions = [];
        localContextStatus =
          'Saved result modules are unavailable. Collected results remain available; reload to recover the missing context.';
      })
      .finally(() => {
        primaryResultContextLoad = null;
      });
    return primaryResultContextLoad;
  }

  function toggleWorkspaceTools() {
    preloadWorkspaceTool(workspaceTool);
    workspaceToolsOpen = !workspaceToolsOpen;
    if (workspaceToolsOpen)
      void (workspaceTool === 'sessions'
        ? sessionWorkspace.ensureLoaded()
        : workspaceTool === 'review'
          ? ensureBulkReviewContext()
          : ensurePrimaryResultContext());
  }

  function selectWorkspaceTool(next: WorkspaceTool) {
    preloadWorkspaceTool(next);
    workspaceTool = next;
    void (next === 'sessions'
      ? sessionWorkspace.ensureLoaded()
      : next === 'review'
        ? ensureBulkReviewContext()
        : ensurePrimaryResultContext());
  }

  function selectResultView(next: MobileResultView) {
    preloadResultView(next);
    mobileResultView = next;
  }
  function preloadWorkspaceTool(next: WorkspaceTool) {
    if (next === 'sessions') preloadModule(() => import('#lib/components/BulkSessions.svelte'));
    else if (next === 'review')
      preloadModule(() => import('#lib/components/BulkReviewWorkspace.svelte'));
    else preloadModule(() => import('#lib/components/ManagedIndicatorWorkspace.svelte'));
  }
  function preloadResultView(next: MobileResultView) {
    if (next === 'review') preloadModule(() => import('#lib/components/BulkReviewCockpit.svelte'));
    else if (next === 'list')
      preloadModule(() => import('#lib/components/BulkResultsTable.svelte'));
    else {
      const generation = ++analysisPreloadGeneration;
      analysisPreloadReady = false;
      const loads: Array<Promise<unknown>> = [
        import('#lib/components/BulkMailExposureReview.svelte'),
        import('#lib/components/BulkPeerOutliers.svelte'),
      ];
      if (domainComparison) loads.push(import('#lib/components/BulkDomainComparison.svelte'));
      if (view.groupBy) loads.push(import('#lib/components/BulkGroupSummary.svelte'));
      if (relationshipSummary.groups.length || relationshipSummary.limitations.length)
        loads.push(import('#lib/components/BulkRelationships.svelte'));
      if (coverage) loads.push(import('#lib/components/BulkCoverage.svelte'));
      const preload = Promise.all(loads);
      void preload.then(
        () => {
          if (!moduleController.signal.aborted && generation === analysisPreloadGeneration)
            analysisPreloadReady = true;
        },
        () => undefined,
      );
      preloadModule(() => preload);
    }
  }
  $effect(() => {
    if (results.length) preloadResultView(mobileResultView);
  });
  $effect(() => {
    if (!results.length || bulkReviewSourceState !== 'idle') return;
    if (mobileResultView === 'review' || (mobileResultView === 'list' && view.resultColumns.includes('review'))) {
      void ensureBulkReviewContext();
    }
  });

  async function initializeLocalContext(
    incomingHandoff: CandidateHandoff | null,
    investigationTarget: string,
    restored: ReturnType<typeof readBulkWorkflowState<ScanResult>>,
  ) {
    if (incomingHandoff) setDomainInput(incomingHandoff.candidates.map((c) => c.domain).join('\n'));
    else if (investigationTarget && !restored) {
      setDomainInput(investigationTarget);
      scanController.restore([], 0);
      status =
        'Loaded the guided-investigation target. Add only relevant comparison domains before scanning.';
    }
    const loadResults = await Promise.allSettled([activeProfile()]);
    if (moduleController.signal.aborted) return;
    const [profileResult] = loadResults;
    if (profileResult.status === 'fulfilled') {
      profile = profileResult.value;
      profileSourceState = 'ready';
    } else {
      profile = null;
      profileSourceState = 'unavailable';
    }
    localContextStatus = localContextLoadStatus(loadResults, ['profile'],
      (labels) => `Some saved context could not be loaded (${labels}). Successfully loaded collections remain available; reload to retry the missing context.`) || localContextStatus;
    restoreWorkflowResults(restored);
    if (results.length) void ensurePrimaryResultContext();
  }

  function restoreBulkSessionsTarget() {
    if (routePage.url.hash !== '#bulk-sessions-title') return;
    const target = document.getElementById('bulk-sessions-title');
    target?.scrollIntoView({ block: 'start' });
    target?.focus({ preventScroll: true });
  }

  async function openLinkedSession(requestedUrl: string) {
    const requestedIds = routePage.url.searchParams.getAll('session');
    if (!requestedIds.length) return;
    const id = requestedIds.length === 1 && requestedIds[0]!.length <= 128 ? requestedIds[0] : '';
    if (id) await sessionWorkspace.ensureLoaded();
    if (moduleController.signal.aborted || routePage.url.href !== requestedUrl) return;
    const session = id && sessionWorkspace.state.sessions.find(value => value.id === id);
    if (!session || sessionWorkspace.state.sourceState !== 'ready') {
      sessionLinkStatus = 'This saved session could not be read in the current workspace. Your Bulk work has not changed.';
      return;
    }
    if (input.trim() || results.length || scan.running || sessionState.busy) {
      sessionToOpen = session;
      return;
    }
    openLinkedSessionResults(session);
  }

  async function confirmLinkedSession() {
    const requested = sessionToOpen;
    if (!requested || scan.running || sessionState.busy) return;
    const requestedUrl = routePage.url.href;
    const draftRevision = queueOpenRequest;
    const draftMode = mode;
    const draftPacing = pacing;
    const priorResults = results;
    const refreshed = await sessionWorkspace.refresh();
    if (moduleController.signal.aborted || requestedUrl !== routePage.url.href || sessionToOpen !== requested) return;
    const current = sessionWorkspace.state.sessions.find(value => value.id === requested.id);
    if (!refreshed || !current || current.name !== requested.name
      || current.updatedAt !== requested.updatedAt || current.inputDigest !== requested.inputDigest) {
      sessionLinkStatus = 'This saved session changed or could not be read. Reopen it from the Dashboard to review the current version.';
      sessionToOpen = null;
      return;
    }
    if (scan.running || sessionState.busy || draftRevision !== queueOpenRequest || draftMode !== mode || draftPacing !== pacing || priorResults !== results) {
      sessionLinkStatus = 'The current Bulk work changed. Review the draft before choosing whether to open the saved session.';
      return;
    }
    if (openLinkedSessionResults(current)) sessionToOpen = null;
  }

  function openLinkedSessionResults(session: BulkSession) {
    if (!loadSavedBulkSession(session)) return false;
    // A direct link names the saved results, not filters from another session.
    clearFilters();
    selectResultView('list');
    return true;
  }

  onMount(() => {
    const requestedUrl = routePage.url.href;
    const owner = captureConsoleReferenceScope();
    const handoffNavigation =
      routePage.url.searchParams.has('source') && routePage.url.searchParams.has('handoff');
    const handoffToken = routePage.url.searchParams.get('handoff') || '';
    const handoffSource = routePage.url.searchParams.get('source') || '';
    const investigationTarget =
      parseDomainInput(routePage.url.searchParams.get('investigation') || '').entries[0] || '';
    const activeGuide = investigationTarget ? loadInvestigationGuide() : null;
    const guideContext =
      investigationTarget && activeGuide?.domain === investigationTarget
        ? `${activeGuide.recipeId}\u0000${activeGuide.domain}\u0000${activeGuide.createdAt}`
        : investigationTarget
          ? `target\u0000${investigationTarget}`
          : '';
    const candidateState = readBulkWorkflowState<ScanResult>();
    const priorHandoff = candidateState?.handoff;
    // A browser history return can name a handoff whose one-time storage
    // record has already been consumed. Restore only that same admitted batch.
    const returningHandoff = handoffNavigation && priorHandoff && priorHandoff.token === handoffToken
      && handoffMatchesNavigationSource(priorHandoff.source, handoffSource);
    const incomingHandoff = handoffNavigation && handoffToken && !returningHandoff
      ? consumeCandidateHandoff(handoffToken, handoffSource) : null;
    const restored =
      candidateState && (!handoffNavigation || returningHandoff)
        && (!investigationTarget || candidateState.guideContext === guideContext)
        ? candidateState
        : null;
    const returnOrigin = routePage.url.hash === '#bulk-results-title'
      || (!routePage.url.hash && (returningHandoff || !routePage.url.search))
      ? restored?.caseOrigin ?? restored?.lookupOrigin ?? null : null;
    returningToCaseLink = !!returnOrigin && restored?.caseOrigin === returnOrigin;
    handoff = incomingHandoff ?? restored?.handoff ?? null;
    // Keep the previous snapshot authoritative until profile reconciliation
    // has admitted its rows. An empty controller is only a loading placeholder.
    let restorationPending = restored !== null;
    if (restored) {
      setDomainInput(restored.input, false);
      if (returnOrigin && restored.queueSummary) {
        queueRestoreSummary = restored.queueSummary;
        queueRestoreRequest++;
      } else queueOpenRequest++;
      sessionWorkspace.restoreInput(restored.resultInput ?? null);
      mode = restored.mode;
      pacing = normalizeBulkPacing(restored.pacing);
      scanController.restore([], restored.total);
      view = restoreBulkView(restored.view, restored.page);
      if (restored.queueReading) {
        const {domain,advance,progress,filters} = restored.queueReading;
        queue = {domain,advance,progress};
        filtersOpen = filters;
      }
      mobileResultView = restored.resultView ?? 'list';
      listDisclosures = restored.listDisclosures ?? closedDisclosures;
      listPresentation = restored.listPresentation ?? createBulkListPresentation();
      if (mobileResultView === 'list') pendingListFocus = returnOrigin;
      status = restored.status;
      indicatorFormat = restored.indicatorFormat;
      indicatorWildcards = restored.indicatorWildcards === true;
      watchlistName = restored.watchlistName;
    }
    void initializeLocalContext(incomingHandoff, investigationTarget, restored).finally(
      async () => {
        if (moduleController.signal.aborted) return;
        restorationPending = false;
        if (routePage.url.hash === '#bulk-shortlist') {
          void ensurePrimaryResultContext();
          await tick();
          if (moduleController.signal.aborted) return;
          const toggle = document.getElementById('bulk-shortlist-toggle');
          toggle?.scrollIntoView({ block: 'center' });
          toggle?.focus({ preventScroll: true });
          return;
        }
        if (!(returnOrigin && mobileResultView === 'list') && restored?.queueReading && results.length && (!routePage.url.hash || routePage.url.hash === '#bulk-results-title') && !routePage.url.searchParams.has('session')) {
          await tick();
          if (!moduleController.signal.aborted) stopRestore = restorePosition(restored.queueReading.y, document.getElementById('results'));
          return;
        }
        if ((routePage.url.hash === '#bulk-results-title' || returnOrigin) && results.length) {
          // The lazy list restores the originating control after it has rendered.
          // Non-list or no-longer-visible origins fall back to the results heading.
          if (mobileResultView === 'list' && returnOrigin && resultRows.some(row => row.domain === returnOrigin)) return;
          await tick();
          if (moduleController.signal.aborted) return;
          const heading = document.getElementById('bulk-results-title');
          heading?.scrollIntoView({ block: 'start' });
          heading?.focus({ preventScroll: true });
          return;
        }
        if (routePage.url.hash !== '#bulk-sessions-title') {
          if (!handoffNavigation && !investigationTarget && routePage.url.href === requestedUrl) await openLinkedSession(requestedUrl);
          return;
        }
        workspaceToolsOpen = true;
        workspaceTool = 'sessions';
        await sessionWorkspace.ensureLoaded();
        await tick();
        restoreBulkSessionsTarget();
      },
    );
    retainTabResults = (wasRunning = false) => {
      const scope = captureConsoleReferenceScope();
      if (scope.workspaceId !== owner.workspaceId || scope.generation !== owner.generation) return;
      const retainedInput = retainedListInput(input, 'bulk');
      if (restorationPending && restored) {
        // Queue edits are next-run intent, not evidence. Preserve the opaque
        // snapshot until Profile reconciliation while keeping those edits.
        writeBulkWorkflowState({ ...restored, input: retainedInput, mode, pacing, queueSummary: queueOpenRequest ? null : restored.queueSummary ?? null, lookupOrigin: null });
        return;
      }
      const retainedResults = scanController.results;
      const retainedProfileContext = retainedResults.length
        ? summarizeBulkProfileContexts(
            retainedResults.map((row) => ({ profileContext: row.saved.profileContext })),
          )
        : currentProfileContext();
      writeBulkWorkflowState({
        guideContext,
        handoff,
        input: retainedInput,
        mode,
        resultInput: sessionWorkspace.state.input,
        pacing,
        completed: scan.completed,
        total: scan.total,
        results: retainedResults,
        profileContext: retainedProfileContext,
        view: bulkNavigationView(view),
        queueReading: {...queue,filters:filtersOpen,y:position ?? scrollY},
        resultView: mobileResultView,
        listDisclosures,
        listPresentation,
        caseOrigin,
        queueSummary,
        lookupOrigin,
        page: view.page,
        status: wasRunning
          ? `Stopped after ${scan.completed} of ${scan.total} lookups when you left Bulk. Completed results were retained.`
          : status,
        cancelled: scan.cancelled,
        indicatorFormat,
        indicatorWildcards,
        watchlistName,
      });
    };
    return () => {
      stopRestore?.();
      domainImport.dispose();
      monitorActions.dispose();
      moduleController.abort();
      sessionWorkspace.dispose();
      shortlistWorkspace.dispose();
      const wasRunning = scan.running;
      scanController.dispose();
      retainTabResults(wasRunning);
    };
  });
  const caseActions = new BulkCaseActions({
    context: async () => {
      await ensurePrimaryResultContext();
      return casesSourceState === 'ready' && casesApi
        ? { api: casesApi }
        : null;
    },
    publish: (records) => {
      cases = records;
      casesSourceState = 'ready';
    },
    changed: (state) => {
      caseStatus = state.status;
      caseMutationBusy = state.busy;
    },
    confirm: (message) => confirm(message),
  });
  const monitorActions = new BulkMonitorActions({ previewSnapshot: previewWatchlistUpdate, saveSnapshot: saveReviewedWatchlistUpdate, saveSingle: saveSingleDomainWatchlist }, state => {
    monitorReview = state.review; monitorBusy = state.busy;
  });
  const trackCase = (row: ScanResult) => caseActions.open(row, caseByDomain.get(row.domain));
  const setRowDisposition = (row: ScanResult, value: string) =>
    caseActions.setDisposition(row, caseByDomain.get(row.domain), value);

  function provenance(domain: string): Candidate | undefined {
    return provenanceByDomain.get(domain.toLowerCase());
  }
  function matchesReviewState(domain: string) {
    if (bulkReviewSourceState !== 'ready') return true;
    const state = bulkReviewStateByDomain.get(domain) || 'unreviewed';
    return !view.reviewStateFilter || state === view.reviewStateFilter;
  }
  function setFilter(next: BulkPrimaryFilter) {
    view.filter = next;
    view.page = 1;
  }
  function toggleSignal(signal: string) {
    const next = new Set(view.signalFilters);
    next.has(signal) ? next.delete(signal) : next.add(signal);
    view.signalFilters = next;
    view.page = 1;
  }
  const activeFilters = $derived.by(() => {
    const filters: { key: string; label: string; remove: () => void }[] = [];
    if (view.filter !== 'all') filters.push({key:'result',label:view.filter.replaceAll('_',' '),remove:()=>setFilter('all')});
    for (const value of view.signalFilters) {
      const label = signalOptions.find(([key]) => key === value)?.[1] ?? value;
      filters.push({ key: 'signal:' + value, label, remove: () => toggleSignal(value) });
    }
    for (const [key, name] of [
      ['mutationFilter','Mutation'], ['sourceFilter','Coverage'], ['lifecycleFilter','Lifecycle'],
      ['ageFilter','Registration age'], ['mailFilter','Mail'], ['registrarFilter','Registrar'],
      ['caseDispositionFilter','Case'], ['reviewStateFilter','Review'],
    ] as const) {
      const value = view[key];
      if (!value) continue;
      let detail = value.replaceAll('_', ' ');
      switch (key) {
        case 'mutationFilter': detail = mutationLabels[value] || detail; break;
        case 'registrarFilter': detail = value; break;
        case 'sourceFilter': detail = sourceLabels[view.sourceFilter]; break;
        case 'ageFilter': detail = ageLabels[view.ageFilter]; break;
        case 'mailFilter': detail = mailLabels[view.mailFilter]; break;
        case 'caseDispositionFilter': if (value === 'untracked') detail = 'No case'; break;
      }
      filters.push({key,label:name+': '+detail,remove:()=>{view[key]='';view.page=1;}});
    }
    return filters;
  });
  function clearFilters() {
    view = clearBulkViewFilters(view);
  }
  function currentBulkReviewView(): BulkReviewPresetView {
    return bulkReviewView(view);
  }
  async function saveCurrentBulkReviewView(
    name: string,
    view: BulkReviewPresetView,
  ): Promise<LocalMutationOutcome> {
    await ensureBulkReviewContext();
    if (bulkReviewSourceState !== 'ready' || !bulkReviewApi) {
      bulkReviewStatus = `Saved review state is unavailable. ${unavailableNextStep(['bulk_review'], () => 'Reload before changing saved views.')}`;
      return 'rejected';
    }
    try {
      bulkReviewStore = await bulkReviewApi.saveBulkReviewPreset({ name, view });
      bulkReviewStatus = `Saved the “${name.trim()}” filters for use with loaded Bulk results.`;
      return 'committed';
    } catch (cause) {
      bulkReviewStatus = cause instanceof Error ? cause.message : 'Could not save the review view.';
      return failedLocalMutationOutcome(cause);
    }
  }
  function loadBulkReviewView(preset: BulkReviewPreset) {
    view = restoreBulkView(preset.view);
    presentList({ order: [], pinned: '' });
    bulkReviewStatus = `Loaded the ${preset.name} review view for the current Bulk results. No scan was started.`;
  }
  async function removeBulkReviewView(preset: BulkReviewPreset) {
    const submitted = $state.snapshot(preset);
    await ensureBulkReviewContext();
    if (bulkReviewSourceState !== 'ready' || !bulkReviewApi) {
      bulkReviewStatus = `Saved review state is unavailable. ${unavailableNextStep(['bulk_review'], () => 'Reload before deleting saved views.')}`;
      return;
    }
    try {
      bulkReviewStore = await bulkReviewApi.deleteBulkReviewPreset(submitted.id, submitted);
      bulkReviewStatus = `Deleted the ${submitted.name} review view.`;
    } catch (cause) {
      bulkReviewStatus =
        cause instanceof Error ? cause.message : 'Could not delete the review view.';
    }
  }
  async function setBulkReviewState(row: ScanResult, state: string) {
    await ensureBulkReviewContext();
    if (bulkReviewSourceState !== 'ready' || !bulkReviewApi) {
      bulkReviewStatus =
        `Saved review state is unavailable. ${unavailableNextStep(['bulk_review'], () => 'Reload before changing a row review state.')}`;
      return;
    }
    if ((bulkReviewStateByDomain.get(row.domain) || 'unreviewed') === state) return;
    const api = bulkReviewApi;
    try {
      const changed = await api.changeBulkReviewRowState(row.domain, state as BulkReviewState);
      bulkReviewStore = changed.store;
      bulkReviewStatus = `Marked ${row.domain} as ${state}. Case disposition was not changed.`;
      registerAnalystUndo({
        kind: 'bulk_review_state',
        action: `Review state changed to ${state}`,
        affectedRecord: row.domain,
        undo: async () => {
          bulkReviewStore = await api.restoreBulkReviewRow(changed.undo);
          return `Restored ${row.domain} to ${changed.undo.previous?.state ?? 'unreviewed'}.`;
        },
      });
    } catch (cause) {
      bulkReviewStatus =
        cause instanceof Error ? cause.message : 'Could not update the review state.';
    }
  }
  function setSort(key: BulkSortKey) {
    const next = normalizeBulkPresentationSortKey(key);
    if (view.sortKey === next) view.sortDirection = view.sortDirection === 1 ? -1 : 1;
    else {
      view.sortKey = next;
      view.sortDirection = defaultBulkSortDirection(next);
      view.resultColumns = columnsForBulkSort(view.resultColumns, next);
    }
    view.page = 1;
  }
  function setSortKey(key: BulkSortKey) {
    const next = normalizeBulkPresentationSortKey(key);
    if (view.sortKey !== next) {
      view.sortKey = next;
      view.sortDirection = defaultBulkSortDirection(next);
      view.resultColumns = columnsForBulkSort(view.resultColumns, next);
    }
    view.page = 1;
  }
  function setSortDirection(direction: BulkSortDirection) {
    view.sortDirection = direction;
    view.page = 1;
  }
  function loadDomains(domains: string[]) {
    setDomainInput(domains.join('\n'));
    status = `Loaded ${domains.length} related domains into the scan queue.`;
    document
      .querySelector('.queue')
      ?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
  }
  function admissionMatchesCurrent(admission: RelationshipRetentionAdmission) {
    return relationshipAdmissionMatchesCurrent(
      admission,
      relationshipSummary.groups,
      relationshipSourceContextId,
      relationshipSummary.limitations,
    );
  }
  async function retainObservation(
    admission: RelationshipRetentionAdmission,
  ): Promise<LocalMutationOutcome> {
    relationshipRetentionStatus = '';
    if (!admissionMatchesCurrent(admission)) {
      relationshipRetentionStatus =
        'The current scan evidence changed. Open a fresh retention preview before recording the relationship.';
      return 'stale';
    }
    await ensureRelationshipContext();
    if (!admissionMatchesCurrent(admission)) {
      relationshipRetentionStatus =
        'The current scan evidence changed while retention was loading. Open a fresh preview before recording the relationship.';
      return 'stale';
    }
    if (relationshipsSourceState !== 'ready' || !relationshipApi) {
      relationshipRetentionStatus =
        `Retained relationship observations are unavailable. ${unavailableNextStep(['relationship_observations'], () => 'Reload before recording a relationship.')}`;
      return 'rejected';
    }
    try {
      const retainedAt = new Date().toISOString();
      const result = await relationshipApi.retainRelationshipObservation(admission.relationship, {
        observedAt: admission.observedAt,
        retainedAt,
        complete: admission.complete,
        truncated: admission.truncated,
        limitations: admission.limitations,
        sourceVersion: RELATIONSHIP_EVIDENCE_VERSION,
      });
      retainedRelationshipIds = new Set([...retainedRelationshipIds, result.record.id]);
      relationshipRetentionStatus = `${result.added ? 'Retained' : 'Refreshed'} ${result.record.label.toLowerCase()} for ${result.record.domains.length} domain${result.record.domains.length === 1 ? '' : 's'} in this workspace${result.pruned ? `; pruned ${result.pruned} older observation${result.pruned === 1 ? '' : 's'} to stay within storage` : ''}.`;
      return 'committed';
    } catch (cause) {
      relationshipRetentionStatus =
        cause instanceof Error ? cause.message : 'Could not retain that relationship observation.';
      return failedLocalMutationOutcome(cause);
    }
  }
  const toggleSaved = (row: ScanResult) => shortlistWorkspace.toggle(row);
  const selectRows = (rows: ScanResult[], selected = true) => shortlistWorkspace.select(rows, selected);
  async function selectDomains(domains: string[]) {
    const wanted = new Set(domains);
    await selectRows(
      filtered.filter((row) => wanted.has(row.domain)),
      true,
    );
  }
  async function selectFiltered() {
    await selectRows(filtered, true);
  }
  async function clearFilteredSelection() {
    await selectRows(filtered, false);
  }
  const removeAllShortlisted = () => shortlistWorkspace.clear();
  const downloadShortlist = () => shortlistWorkspace.download();
  function loadShortlisted() {
    loadDomains(shortlist.map((item) => item.domain));
  }
  async function copyDraft(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      draftStatus = `Copied ${label} to the clipboard.`;
    } catch {
      draftStatus = 'Clipboard access was unavailable. Use the email draft link instead.';
    }
  }
  async function importShortlistFile(event: Event) {
    const control = event.currentTarget as HTMLInputElement;
    const file = control.files?.[0];
    if (!file) return;
    try { await shortlistWorkspace.import(file); }
    finally { control.value = ''; }
  }
  async function importDomainFile(event: Event) {
    const control = event.currentTarget as HTMLInputElement,
      file = control.files?.[0];
    if (!file) return;
    // Capture the selected file before clearing the native control; an older
    // read must never clear a newer selection when its promise settles.
    control.value = '';
    await domainImport.import(file);
  }
  function exportCoverage() {
    if (!coverage) return;
    downloadText(
      buildBulkCoverageCsv(coverage),
      `defensive-registration-profile-listing-${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv',
    );
  }
  function exportPeerOutliers() {
    const exported = buildBulkPeerOutlierExport(peerOutlierMatrix, new Date().toISOString());
    downloadText(exported.content, exported.filename, 'text/csv');
  }
  function togglePause() {
    scanController.togglePause();
  }
  function cancel() {
    scanController.cancel();
    status = `Cancelled after ${scan.completed} of ${scan.total} lookups.`;
  }
  function loadSavedBulkSession(session: BulkSession) {
    if (profileSourceState === 'loading') {
      sessionWorkspace.setStatus(
        'Wait for saved Brand Profile context to finish loading before restoring a saved session.',
      );
      return false;
    }
    if (!sessionWorkspace.select(session)) return false;
    // Keep the open jump's identity for the replacement notice, but do not focus or reopen it.
    resetComparisonNavigation();
    comparisonUnavailable = null;
    const origin = document.activeElement;
    mode = session.mode;
    setDomainInput(session.domains.join('\n'), false);
    queueRestoreSummary = 'saved';
    queueRestoreRequest++;
    listDisclosures = closedDisclosures;
    presentList({ marks: new Set() });
    const restoreRequest = queueRestoreRequest;
    const current = currentProfileContext();
    let quarantined = 0;
    const restoredResults = session.results.map((row) => {
      const restored = fromBulkSessionResult(
        row,
        current.sourceState === 'ready' ? profile?.officialDomains || [] : [],
      );
      const reconciled = reconcileBulkResultProfileContext(restored, current);
      if (reconciled.saved.profileContext.sourceState !== 'ready') quarantined += 1;
      return reconciled;
    });
    scanController.restore(restoredResults, session.domains.length, {
      cancelled: session.state === 'cancelled',
    });
    view.page = 1;
    status = `Loaded ${session.name}: ${results.length} of ${rowCountLabel(session.domains.length)} settled. Contact records were not retained.${quarantined ? ` Withheld profile-derived trust, matches, and Risk for ${rowCountLabel(quarantined)} whose saved provenance does not match the current settled profile context.` : ''}`;
    void ensurePrimaryResultContext();
    void tick().then(() => {
      if (moduleController.signal.aborted || queueRestoreRequest !== restoreRequest
        || (document.activeElement !== origin && document.activeElement !== document.body)) return;
      const target = document.getElementById(restoredResults.length ? 'bulk-results-title' : 'bulk-empty-session');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'start' });
    });
    return true;
  }
  async function resumeSavedBulkSession(session: BulkSession) {
    if (scan.running || sessionState.busy) {
      sessionWorkspace.setStatus(
        'Cancel or wait for the active operation before resuming a saved session.',
      );
      return;
    }
    if (profileSourceState === 'loading') {
      sessionWorkspace.setStatus(
        'Wait for saved Brand Profile context to finish loading before resuming a saved session.',
      );
      return;
    }
    if (!loadSavedBulkSession(session)) return;
    const { pendingDomains: pending } = planBulkSessionResume(session);
    if (!pending.length) {
      sessionWorkspace.setStatus(
        'Every queued domain already has a settled result. Use Retry failed to repeat error rows.',
      );
      return;
    }
    if ((await run(pending, false)) !== null) await sessionWorkspace.save();
  }
  function resultAt(index: number) {
    return index >= 0 && index < results.length ? results[index] : null;
  }
  function toggleSavedAt(index: number) {
    const row = resultAt(index);
    if (row) toggleSaved(row);
  }
  async function trackCaseAt(index: number) {
    if (casesSourceState !== 'ready') {
      caseStatus = `Cases are unavailable. ${unavailableNextStep(['cases'], () => 'Reload before creating a case.')}`;
      return;
    }
    const row = resultAt(index);
    if (row) await trackCase(row);
  }
  async function setDispositionAt(index: number, value: string) {
    if (casesSourceState !== 'ready') {
      caseStatus = `Cases are unavailable. ${unavailableNextStep(['cases'], () => 'Reload before changing a disposition.')}`;
      return;
    }
    const row = resultAt(index);
    if (row) await setRowDisposition(row, value);
  }
  async function reviewTogether(domains:string[],state:BulkReviewState) {
    if(!bulkReviewApi||bulkReviewSourceState!=='ready')return;
    const api=bulkReviewApi;
    const visible = markedResults.filter(row => domains.includes(row.domain));
    if (!visible.length || visible.length !== domains.length) {
      bulkReviewStatus = 'The selection changed. Check the marked results before trying again.';
      return;
    }
    try{
      const {store,previous,updated}=await api.reviewTogether(new Map(visible.map(r=>[r.domain,bulkReviewStateByDomain.get(r.domain)||'unreviewed'])),state);
      bulkReviewStore=store;
      const affectedRecord = rowCountLabel(domains.length);
      bulkReviewStatus = affectedRecord + ' marked ' + state + '.';
      registerAnalystUndo({kind:'bulk_review_state',action:'Marked '+state,affectedRecord,
        undo:async()=>{bulkReviewStore=await api.undoTogether(previous,updated);return 'Restored row review states.'}});
    }catch(error){bulkReviewStatus=error instanceof Error?error.message:'Row reviews could not be changed.';}
  }
  function setReviewStateAt(index: number, value: string) {
    const row = resultAt(index);
    return row ? setBulkReviewState(row, value) : Promise.resolve();
  }
  function saveCurrentResultAt(index: number) {
    const row = resultAt(index);
    return saveToMonitor(row ? [row] : [], 'row');
  }
  async function inspectAt(index: number) {
    const row = resultAt(index);
    if (!row) return;
    try {
      selectInvestigationGuideFocusDomain(row.domain);
    } catch (cause) {
      status =
        cause instanceof Error
          ? cause.message
          : 'Could not retain the selected guide target. Try again when tab storage is available.';
      return;
    }
    // Make the snapshot available before Lookup renders its return affordance.
    lookupOrigin = row.domain;
    retainTabResults();
    await goto(`/lookup?q=${encodeURIComponent(row.domain)}&depth=deep#query`, {
      state: { returnToBulkResults: true },
    });
  }
  const collection = new BulkCollectionWorkflow(scanController, sessionWorkspace, {
    context: () => ({ mode, pacing, profile, profileSourceState }),
    active: () => !moduleController.signal.aborted,
    prepareView: (replace, admittedMode) => {
      mode = admittedMode;
      domainImport.changed(); monitorActions.cancel(); void ensurePrimaryResultContext(); view.page = 1;
      if (replace) {
        listDisclosures = closedDisclosures;
        presentList({ marks: new Set() });
      }
    },
    status: message => { status = message; },
    provenance,
  });
  const run = (domains: string[], replace = true) => {
    retryStatus = '';
    return collection.run(domains, replace);
  };
  async function start() {
    if (lookupDisabled) {
      status = lookupDisabled.reason || 'Lookup is disabled by deployment policy.';
      return;
    }
    if (parsedInput.tooLarge) {
      status = 'This domain list is too large. Shorten it and try again.';
      return;
    }
    if (profileSourceState === 'loading') {
      status = 'Wait for saved Brand Profile context to finish loading before scanning.';
      return;
    }
    if (!preview.rejected) await run(scanTargets, true);
  }
  async function runReviewed(domains: string[], label: string, requestedMode = mode) {
    const preserved = await collection.run(domains, false, true, requestedMode);
    if (preserved) retainedReasons = preserved;
    retryStatus =
      preserved === null
        ? ''
        : `${label} completed.${preserved.length ? ` Kept ${preserved.length} previous result${preserved.length === 1 ? '' : 's'}.` : ''}`;
  }
  async function retryErrors() {
    if (profileSourceState === 'loading') {
      retryStatus = 'Wait for saved Brand Profile context to finish loading before retrying.';
      return;
    }
    const failed = results.filter((row) => row.status === 'error');
    if (!failed.length || scan.running) return;
    const plan = buildBulkRetryPlan(failed.map(toBulkSessionResult), mode);
    if (!plan.rows.length) return;
    const scope = plan.capped ? ` (first ${plan.lookupRequests} of ${failed.length})` : '';
    if (
      !confirm(
        `Retry ${plan.lookupRequests} failed lookup${plan.lookupRequests === 1 ? '' : 's'} using the ${plan.mode} profile${scope}? Destinations: ${plan.destinations.join(', ')}.`,
      )
    )
      return;
    retryStatus = `Running ${plan.lookupRequests} reviewed retr${plan.lookupRequests === 1 ? 'y' : 'ies'}.`;
    await runReviewed(
      plan.rows.map((row) => row.domain),
      'Retry',
      plan.mode,
    );
  }
  function exportRowsCsv(selected: ScanResult[], scope = 'bulk') {
    downloadLocalFile(
      new Blob([buildBulkResultsCsv(selected)], { type: 'text/csv' }),
      `whoisleuth-${scope}-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }
  function exportCsv() {
    exportRowsCsv(results);
  }
  async function exportSelectedCsv() {
    const selected = [...selectedRows];
    if (!selected.length) return;
    const view = currentBulkReviewView();
    const lookupProfile = mode;
    const observedAt = scanStartedAt;
    try {
      await ensureBulkReviewContext();
      if (bulkReviewSourceState !== 'ready') {
        bulkReviewStatus = `Review state is unavailable. ${unavailableNextStep(['bulk_review'], () => 'Reload before exporting selected rows.')}`;
        return;
      }
      const exported = await buildBulkReviewManifest({
        rows: selected.map(toBulkSessionResult),
        reviewStates: bulkReviewStore.rows,
        view,
        lookupProfile,
        observedAt,
        generatedAt: new Date().toISOString(),
      });
      exportRowsCsv(selected, 'selected');
      downloadText(exported.content, exported.filename, 'application/json');
      bulkReviewStatus = `Exported ${selected.length} selected row${selected.length === 1 ? '' : 's'} with an integrity-stamped review manifest.`;
    } catch (cause) {
      bulkReviewStatus =
        cause instanceof Error
          ? cause.message
          : 'The selected CSV and review manifest could not be prepared.';
    }
  }
  async function deepRescanSelected() {
    if (profileSourceState === 'loading') {
      retryStatus = 'Wait for saved Brand Profile context to finish loading before rescanning.';
      return;
    }
    const domains = selectedRows.map((row) => row.domain);
    const limit = bulkQueryLimit('deep');
    if (domains.length > limit) {
      status = `Select at most ${limit} domains for a Deep rescan. No lookups started.`;
      return;
    }
    if (!domains.length || scan.running) return;
    const nextMode = 'deep';
    const destinations = buildBulkRetryPlan(
      selectedRows.map(toBulkSessionResult),
      nextMode,
    ).destinations;
    if (
      !confirm(
        `Deep rescan ${domains.length} explicitly selected domain${domains.length === 1 ? '' : 's'}? Destinations: ${destinations.join(', ')}.`,
      )
    )
      return;
    retryStatus = `Running a reviewed Deep rescan of ${domains.length} selected domain${domains.length === 1 ? '' : 's'}.`;
    await runReviewed(domains, 'Deep rescan', nextMode);
  }
  async function executeReviewedRetry() {
    if (profileSourceState === 'loading') {
      retryStatus = 'Wait for saved Brand Profile context to finish loading before retrying.';
      return;
    }
    if (!retryPlan?.rows.length || scan.running) return;
    const domains = retryPlan.rows.map((row) => row.domain);
    retryStatus = `Running ${domains.length} reviewed ${retryPlan.mode} retr${domains.length === 1 ? 'y' : 'ies'}.`;
    await runReviewed(domains, 'Reviewed retry', retryPlan.mode);
  }
  async function exportDomainComparison() {
    if (!domainComparison) return;
    const exported = await buildBulkDomainComparisonExport(domainComparison);
    downloadText(exported.content, exported.filename, 'application/json');
    bulkReviewStatus = 'Exported the two-domain evidence comparison with an integrity digest.';
  }
  async function exportMailExposure() {
    if (profileSourceState !== 'ready') {
      bulkReviewStatus =
        'Brand Profile context is not ready, so the mail-exposure comparison remains inconclusive and cannot be exported yet.';
      return;
    }
    const exported = await buildBulkMailExposureExport(mailExposureReport);
    downloadText(exported.content, exported.filename, 'application/json');
    bulkReviewStatus = 'Exported the filtered mail-exposure review with an integrity digest.';
  }
  const createCasesSelected = () => caseActions.createSelected(selectedRows, caseByDomain);
  const setSelectedDisposition = (value: string) =>
    caseActions.setSelectedDisposition(selectedRows, caseByDomain, value);
  function downloadText(content: string, filename: string, mimeType: string) {
    downloadLocalFile(new Blob([content], { type: mimeType }), filename);
  }
  async function exportDefensiveIndicators() {
    if (profileSourceState !== 'ready') {
      indicatorStatus =
        `Brand Profile context is unavailable, so trusted and allowlisted exclusions are inconclusive. ${unavailableNextStep(['brand_profiles'], () => 'Reload before exporting defensive indicators.')}`;
      return;
    }
    const reviewOptions = {
      selectedDomains: [...shortlistedDomains],
      officialDomains: profile?.officialDomains || [],
      allowlistedDomains: profile?.allowlistedDomains || [],
      approvedPartnerDomains: profile?.approvedPartnerDomains || [],
      includeWildcards: indicatorFormat === 'rpz' && indicatorWildcards,
    };
    try {
      const reviewed = buildDefensiveIndicatorExport(reviewedIndicatorRows, {
        ...reviewOptions,
        format:
          indicatorFormat === 'stix' || indicatorFormat === 'misp' ? 'domains' : indicatorFormat,
      });
      if (!reviewed.domains.length) {
        indicatorStatus =
          'Shortlist an eligible domain and mark its case Suspicious or Confirmed abuse before exporting.';
        return;
      }
      const sources = reviewed.entries.map((entry) => entry.source);
      const exported =
        indicatorFormat === 'stix'
          ? (
              await loadDeferredModule(() => import('#lib/analysis/stix-indicator-export.ts'), {
                signal: moduleController.signal,
              })
            ).buildStixIndicatorExport(sources)
          : indicatorFormat === 'misp'
            ? (
                await loadDeferredModule(() => import('#lib/analysis/misp-indicator-export.ts'), {
                  signal: moduleController.signal,
                })
              ).buildMispIndicatorExport(sources)
            : reviewed;
      downloadText(exported.content, exported.filename, exported.mimeType);
      downloadText(reviewed.manifestContent, reviewed.manifestFilename, 'application/json');
      downloadText(reviewed.rollbackContent, reviewed.rollbackFilename, 'application/json');
      indicatorStatus = `Exported ${reviewed.domains.length} reviewed indicator${reviewed.domains.length === 1 ? '' : 's'}, a provenance manifest, and a rollback set${reviewed.exclusions.length ? `; preflight excluded ${reviewed.exclusions.length} other selection${reviewed.exclusions.length === 1 ? '' : 's'}` : ''}.`;
    } catch {
      indicatorStatus =
        'Indicator export modules are unavailable. Reload the page before exporting.';
    }
  }
  async function saveToMonitor(rows: readonly ScanResult[], scope: BulkMonitorScope) {
    const submittedName = watchlistName;
    const result = await monitorActions.submit({
      rows,
      scope,
      name: submittedName,
      mode: sessionWorkspace.state.input?.mode ?? mode,
      profileReady: profileSourceState === 'ready',
    });
    if (!result) return;
    saveStatus = result.status;
    if (result.clearName && watchlistName === submittedName) watchlistName = '';
  }
  const saveResults = () => saveToMonitor(results, 'all');
  const saveSelectedResults = () => saveToMonitor(selectedRows, 'selected');
  async function confirmMonitorSave() {
    const submittedName = watchlistName;
    const result = await monitorActions.confirm();
    if (!result || moduleController.signal.aborted) return;
    saveStatus = result.status;
    if (result.clearName && watchlistName === submittedName) watchlistName = '';
  }
</script>

<svelte:head><title>Bulk · WHOISleuth</title></svelte:head>
<PageHeading guide={results.length ? 'bulk' : undefined} eyebrow="Investigate" title="Bulk">
  <button
    class="btn workspace-toggle utility-action"
    type="button"
    aria-controls={workspaceToolsOpen ? 'bulk-workspace-content' : undefined}
    aria-expanded={workspaceToolsOpen}
    onpointerenter={()=>preloadWorkspaceTool(workspaceTool)}
    onfocus={()=>preloadWorkspaceTool(workspaceTool)}
    onclick={toggleWorkspaceTools}
  >Sessions<span class="more-options"> &amp; tools</span></button>
</PageHeading>
{#if workspaceToolsOpen}
  <section id="bulk-workspace-content" class="bulk-workspace-content card" aria-label="Bulk workspace tools">
    <div class="workspace-tool-switcher workspace-view-nav section-strip" {@attach sectionStrip} role="group" aria-label="Bulk workspace tool">
      <button type="button" aria-pressed={workspaceTool==='sessions'} onpointerenter={()=>preloadWorkspaceTool('sessions')} onfocus={()=>preloadWorkspaceTool('sessions')} onclick={()=>selectWorkspaceTool('sessions')}>Saved sessions</button>
      <button type="button" aria-pressed={workspaceTool==='review'} onpointerenter={()=>preloadWorkspaceTool('review')} onfocus={()=>preloadWorkspaceTool('review')} onclick={()=>selectWorkspaceTool('review')}>Saved review views</button>
      <button type="button" aria-pressed={workspaceTool==='indicators'} onpointerenter={()=>preloadWorkspaceTool('indicators')} onfocus={()=>preloadWorkspaceTool('indicators')} onclick={()=>selectWorkspaceTool('indicators')}>Indicator revisions</button>
    </div>
    {#if workspaceTool==='sessions'}
      <DeferredSurface
        load={()=>import('#lib/components/BulkSessions.svelte')}
        props={{
          sessions: sessionState.sessions, currentSessionId: sessionState.currentId, saveName: sessionState.name,
          setSaveName: (value: string) => sessionWorkspace.setName(value), saveCurrent: () => sessionWorkspace.save(),
          loadSession: (session: BulkSession) => { loadSavedBulkSession(session); }, resumeSession: resumeSavedBulkSession,
          deleteSession: (session: BulkSession) => sessionWorkspace.remove(session), exportSessions: () => sessionWorkspace.export(),
          status: sessionState.status,
          canSave: !scan.running && !sessionState.busy && !sessionState.retention && !sessionState.refreshRequired && results.length > 0,
          profileContextLoading: profileSourceState === 'loading', running: scan.running || sessionState.busy,
          sourceState: sessionState.sourceState, retention: sessionState.retention,
          confirmRetention: () => sessionWorkspace.confirmRetention(), cancelRetention: () => sessionWorkspace.cancelRetention(),
          refreshRequired: sessionState.refreshRequired, refreshSessions: async () => { await sessionWorkspace.refresh(); },
        }}
        onready={restoreBulkSessionsTarget}
        loadingLabel="Loading saved Bulk sessions from this browser."
        unavailableLabel="Saved Bulk sessions could not be loaded."
      />
    {:else if workspaceTool==='review'}
      <DeferredSurface
        load={()=>import('#lib/components/BulkReviewWorkspace.svelte')}
        props={{store:bulkReviewStore,currentView:currentBulkReviewView(),reviewFilter:view.reviewStateFilter,setReviewFilter:(value:BulkReviewFilter)=>{view.reviewStateFilter=value;view.page=1;},saveView:saveCurrentBulkReviewView,loadView:loadBulkReviewView,deleteView:removeBulkReviewView,sourceState:bulkReviewSourceState}}
        loadingLabel="Loading saved Bulk review views from this browser."
        unavailableLabel="Saved Bulk review views could not be loaded."
      />
    {:else}
      <DeferredSurface
        load={()=>import('#lib/components/ManagedIndicatorWorkspace.svelte')}
        props={{rows:reviewedIndicatorRows,selectedDomains:[...shortlistedDomains],officialDomains:profile?.officialDomains??[],allowlistedDomains:profile?.allowlistedDomains??[],contextReady:indicatorEligibilityAvailable}}
        loadingLabel="Loading indicator revision tools."
        unavailableLabel="Indicator revision tools could not be loaded. Your retained files have not changed."
      />
    {/if}
  </section>
{/if}
{#if monitorReview}<MonitorMembershipReview reviewed={monitorReview} busy={monitorBusy} confirm={confirmMonitorSave} cancel={() => monitorActions.cancel()} />{/if}
{#if sessionToOpen}
  <section class="card linked-session" aria-labelledby="linked-session-title">
    <h2 id="linked-session-title">Open {sessionToOpen.name}?</h2>
    <p>Opening it replaces the current Bulk draft and results in this tab. Saved sessions are not changed and no lookup is made.</p>
    <button type="button" class="btn" onclick={() => void confirmLinkedSession()} disabled={scan.running || sessionState.busy}>Open saved session</button>
    <button type="button" class="btn" onclick={() => { sessionToOpen = null; sessionLinkStatus = 'Kept the current Bulk work.'; }}>Keep current work</button>
  </section>
{/if}
<p class="linked-session-status" role="status">{sessionLinkStatus}</p>
{#if sessionState.currentId && !results.length && !scan.running}
  <p id="bulk-empty-session" tabindex="-1">No recorded results in this saved session. Open Sessions &amp; tools to resume unstarted rows explicitly.</p>
{/if}
<BulkScanQueue
  {retryErrors}
  lookupDisabledReason={lookupDisabled?(lookupDisabled.reason||'Lookup is disabled by deployment policy.'):''}
  scanLimitations={scanLimitations.map((item)=>item.id.replaceAll('_',' '))}
  profileName={profile?.name||''}
  profileContextState={profileSourceState}
  handoffCount={handoff?.candidates.length||0}
  handoffSource={handoff ? HANDOFF_SOURCE_LABELS[handoff.source] : ''}
  handoffContextTruncated={handoff?.generatedCandidatesTruncated===true}
  {input}
  setInput={setDomainInput}
  {mode}
  setMode={(value)=>{ domainImport.changed(); mode=value; }}
  {pacing}
  setPacing={(value)=>pacing=value}
  pacingOptions={BULK_PACING_OPTIONS}
  concurrency={activeConcurrency}
  progress={scanProgress}
  outcomes={scanOutcomes}
  running={scan.running}
  paused={scan.paused}
  entryCount={scanTargets.length}
  queryLimit={currentQueryLimit}
  duplicateCount={parsedInput.duplicates}
  rejectedCount={preview.rejected}
  implausibleEntries={implausibleEntries}
  equivalentCount={equivalentTargetCount}
  inputTooLarge={parsedInput.tooLarge}
  inputError={parsedInput.error ?? ''}
  {importDomainFile}
  {start}
  {togglePause}
  {cancel}
  completed={scan.completed}
  total={scan.total}
  {status}
  hasResults={results.length > 0}
  openRequest={queueOpenRequest}
  restoreRequest={queueRestoreRequest}
  restoreSummary={queueRestoreSummary}
  onsummarychanged={summary => { queueSummary = summary; }}
/>

{#if retainedReasons.length}
  <details class="compact-disclosure retained-results">
    <summary>Why results were kept ({retainedReasons.length})</summary>
    <ul>
      {#each retainedReasons as reason}
        <li>{reason}</li>
      {/each}
    </ul>
  </details>
{/if}
<p class="local-context-status" role="status">{localContextStatus}</p>

<p class="review-status" role="status" aria-label="Bulk review action status" aria-atomic="true">{bulkReviewStatus}</p>

{#snippet shortlistPanel()}
  <BulkMobileDisclosure id="bulk-shortlist" initiallyExpanded={routePage.url.hash === '#bulk-shortlist'} title={shortlistSourceState === 'ready' ? `Shortlist (${shortlist.length})` : 'Shortlist'} description="Review and manage the saved shortlist." inline={results.length > 0} onpreload={()=>preloadModule(()=>import('#lib/components/BulkShortlist.svelte'))} onopen={ensurePrimaryResultContext}>
    <DeferredSurface load={()=>import('#lib/components/BulkShortlist.svelte')} props={{domains:shortlist.map((item)=>item.domain),status:shortlistStatus,sourceState:shortlistSourceState,loadShortlisted,downloadShortlist,importShortlistFile,removeAllShortlisted}} loadingLabel="Loading the saved shortlist." unavailableLabel="The shortlist workspace could not be loaded." />
  </BulkMobileDisclosure>
{/snippet}

{#if results.length}
  <section id="results" class={['triage',{drawer:filtersOpen}]} tabindex="-1" aria-labelledby="bulk-results-title">
    <div class="results-heading">
      <h2 id="bulk-results-title" tabindex="-1">Results</h2>
      <p>
        {results.length === 1 && filtered.length === 1 ? '1 row' : `${filtered.length} of ${rowCountLabel(results.length)}`}
        {#if results.length > filtered.length} · {results.length - filtered.length} hidden by filters{/if}
        {#if shortlistSourceState !== 'ready'} · {shortlistSourceState === 'unavailable' ? 'Selection unavailable' : 'Loading selection…'}{/if}
      </p>
      {#if shortlistSourceState === 'ready' && (selectedRows.length || hiddenSelection)}
        <div class="selection-line">
          <button type="button" onclick={() => void openSelectionActions()} aria-label={selectedRows.length+' selected · Selection actions'}>
            {selectedRows.length} selected
          </button>
          {#if hiddenSelection}<span>{hiddenSelection} hidden, excluded</span>{/if}
        </div>
      {/if}
      {@render shortlistPanel()}
    </div>
    <div class="result-bar" bind:this={mobileResultNavigation} {@attach keepResultControlsVisible}>
      <div class="mobile-result-switcher workspace-view-nav" role="group" aria-label="Bulk result view">
        <button type="button" aria-controls="bulk-review-panel" aria-pressed={mobileResultView==='review'} onpointerenter={()=>preloadResultView('review')} onfocus={()=>preloadResultView('review')} onclick={()=>chooseResultView('review')}>Review</button>
        <button type="button" aria-controls="bulk-list-panel" aria-pressed={mobileResultView==='list'} onpointerenter={()=>preloadResultView('list')} onfocus={()=>preloadResultView('list')} onclick={()=>chooseResultView('list')}>List</button>
        <button type="button" aria-controls="bulk-analysis-panel" aria-pressed={mobileResultView==='analysis'} onpointerenter={()=>preloadResultView('analysis')} onfocus={()=>preloadResultView('analysis')} onclick={()=>chooseResultView('analysis')}>Analysis</button>
    </div>
      <button id="result-output-toggle" class="utility-action wide-action" aria-expanded={filtersOpen && outputOnly} aria-controls={filtersOpen && outputOnly ? 'result-filters' : undefined} onclick={()=>void toggleFilters(true)}>Export and Monitor</button>
      <button id="result-filters-toggle" class="filters-toggle utility-action" data-console-action="filters" type="button" aria-expanded={filtersOpen && !outputOnly} aria-controls={filtersOpen && !outputOnly ? 'result-filters' : undefined}
        onpointerenter={preloadFilters} onfocus={preloadFilters} onclick={() => void toggleFilters()}>Filters<span class="more-options"> and sort</span>{#if activeFilters.length}<b><span class="sr-only">, </span>{activeFilters.length}<span class="sr-only"> active</span></b>{/if}</button>

    </div>
    <ActiveFilters label="Active result filters" filters={activeFilters} clear={clearFilters} returnTo="bulk-results-title" />
    {#if filtersOpen}
      <section id="result-filters" class="result-filters" aria-label={outputOnly?'Export and Monitor':'Filters and result actions'} bind:this={filtersPanel}>
        <div class={{'wide-action':!outputOnly}}><button class="text-link" type="button" onclick={()=>{filtersOpen=false;document.getElementById(outputOnly?'result-output-toggle':'result-filters-toggle')?.focus();outputOnly=false}}>Close {outputOnly?'export tools':'filters'}</button></div>

        <DeferredSurface
          load={()=>import('#lib/components/BulkTriageControls.svelte')}
          props={{outputOnly,counts,filter: view.filter,setFilter,running: scan.running,retryErrors,exportCsv,indicatorFormat,setIndicatorFormat:(value:'domains'|'hosts'|'dnsmasq'|'rpz'|'stix'|'misp')=>indicatorFormat=value,exportIndicators:exportDefensiveIndicators,indicatorCount,indicatorScopeOverlaps:indicatorPreflight.scopeOverlaps,indicatorEligibilityAvailable,indicatorProfileContextUnavailableCount,indicatorWildcards,setIndicatorWildcards:(value:boolean)=>indicatorWildcards=value,selectedIndicatorCount,mutationFilter: view.mutationFilter,setMutationFilter:(value:string)=>{view.mutationFilter=value;view.page=1;},mutationOptions:mutationOptions.map((value)=>({value,label:mutationLabels[value]||value.replaceAll('_',' ')})),signalFilters: view.signalFilters,toggleSignal,sourceFilter: view.sourceFilter,reviewFilter:view.reviewStateFilter,setSourceFilter:(value:BulkSourceFilter)=>{view.sourceFilter=value;view.page=1;},lifecycleFilter: view.lifecycleFilter,setLifecycleFilter:(value:BulkLifecycleFilter)=>{view.lifecycleFilter=value;view.page=1;},ageFilter: view.ageFilter,setAgeFilter:(value:BulkAgeFilter)=>{view.ageFilter=value;view.page=1;},mailFilter: view.mailFilter,setMailFilter:(value:BulkMailFilter)=>{view.mailFilter=value;view.page=1;},registrarFilter: view.registrarFilter,setRegistrarFilter:(value:string)=>{view.registrarFilter=value;view.page=1;},caseDispositionFilter: view.caseDispositionFilter,setCaseDispositionFilter:(value:string)=>{view.caseDispositionFilter=value;view.page=1;},groupBy: view.groupBy,setGroupBy:(value:BulkGroupBy)=>view.groupBy=value,advancedFilterOptions,clearFilters,sortKey: view.sortKey,sortDirection: view.sortDirection,setSortKey,setSortDirection,indicatorStatus,riskComparisonSummary:riskComparison.summary,matchedCount:filtered.length,resultCount:results.length,visibleCount:visibleResults.length,currentPage,pageCount,watchlistName,setWatchlistName,saveResults,saveSelectedResults,saveStatus,selectedCount:selectedRows.length,hiddenSelectedCount:hiddenSelection,monitorAllBlockedCount,monitorSelectedBlockedCount,selectFiltered,clearFilteredSelection,exportSelectedCsv,deepRescanSelected,createCasesSelected,setSelectedDisposition,caseMutationBusy,caseOptions,profileContextState:profileSourceState,shortlistAvailable:shortlistSourceState==='ready',caseAvailable:casesSourceState==='ready',reviewAvailable:bulkReviewSourceState==='ready'}}
          onready={focusSelectionActions}
          loadingLabel="Loading filters and result actions."
          unavailableLabel="Filters and result actions could not be loaded. The primary result list remains available."
        />
      </section>
    {/if}

    <div id="bulk-review-panel" class={['mobile-result-panel review-result-panel', { 'mobile-view-active': mobileResultView==='review' }]}>
      {#if mobileResultView==='review'}
        <DeferredSurface
          load={()=>import('#lib/components/BulkReviewCockpit.svelte')}
          props={{queue,rows:cockpitRows,caseRecords:cases,caseGroups,selectIncident:selectIncidentCase,retryPlan,retryWithheld,retryStatus,setReviewState:setReviewStateAt,toggleSaved:toggleSavedAt,trackCase:trackCaseAt,caseOptions,setDisposition:setDispositionAt,watchlistName,setWatchlistName,saveToWatchlist:saveCurrentResultAt,actionStatus:saveStatus||caseStatus,inspectDomain:inspectAt,executeRetry:executeReviewedRetry,profileContextLoading:profileSourceState==='loading',shortlistAvailable:shortlistSourceState==='ready',caseAvailable:casesSourceState==='ready',reviewAvailable:bulkReviewSourceState==='ready'}}
          loadingLabel="Loading result review."
          unavailableLabel="Result review could not be loaded. The primary result list remains available."
        />
      {/if}
    </div>

    <div id="bulk-list-panel" class={['mobile-result-panel list-result-panel', { 'mobile-view-active': mobileResultView==='list' }]}>
      {#if mobileResultView==='list'}
      {#if comparisonJump && comparisonTargetIndex === -1}
        <div class="comparison-jump">
          <p id="bulk-comparison-jump-note" tabindex="-1" role="status">The compared result for {comparisonJump.domain} is no longer in the current results, so nothing was opened.</p>
          <button type="button" class="btn small" onclick={() => void returnToComparison()}>Return to comparison</button>
        </div>
      {:else if comparisonJump && !comparisonTargetShown && comparisonTargetInFilter}
        <div class="comparison-jump">
          <p id="bulk-comparison-jump-note" tabindex="-1" role="status">{comparisonJump.domain} from the domain comparison is on page {comparisonTargetPage} of the current list.</p>
          <button type="button" class="btn small" onclick={() => void showComparisonTargetPage()}>Show it on page {comparisonTargetPage}</button>
          <button type="button" class="btn small" onclick={() => void returnToComparison()}>Return to comparison</button>
        </div>
      {:else if comparisonJump && !comparisonTargetShown}
        <div class="comparison-jump">
          <p id="bulk-comparison-jump-note" tabindex="-1" role="status">{comparisonJump.domain} from the domain comparison is outside the current filters. Filters, sort, saved views and the shortlist are unchanged.</p>
          <button type="button" class="btn small" onclick={() => void showComparisonTarget()}>Show only this result</button>
          <button type="button" class="btn small" onclick={() => void returnToComparison()}>Return to comparison</button>
        </div>
      {/if}
      <DeferredSurface
        load={()=>import('#lib/components/BulkResultsTable.svelte')}
        props={{
          presentation: listPresentation, presentList, markedResults,
          markedRows: () => displayRows(markedResults),
          rememberCase: (domain: string) => { caseOrigin = domain; },
          reviewTogether,emptyListColumns,detailsFor:(i:number)=>resultAt(i),setColumns:(values:BulkResultColumn[])=>view.resultColumns=values,rows:comparisonTargetRows??resultRows,columns:view.resultColumns,caseGroups,selectIncident:selectIncidentCase,sortKey: view.sortKey,sortDirection: view.sortDirection,setSort,toggleSaved:toggleSavedAt,caseOptions,setDisposition:setDispositionAt,trackCase:trackCaseAt,inspectDomain:inspectAt,disclosures:listDisclosures,changeDisclosure:changeListDisclosure,copyDraft,currentPage:comparisonTargetRows?1:currentPage,pageCount:comparisonTargetRows?1:pageCount,setPage:(value:number)=>{ endComparisonJump(); view.page=value; },comparisonTarget:comparisonJump&&comparisonTargetShown?{resultIndex:comparisonTargetIndex,message:comparisonTargetRows?`Shown on its own from the domain comparison. It is outside the current filters, which are unchanged.`:`Shown from the domain comparison on page ${currentPage}. Filters and sort are unchanged.`,onReturn:()=>void returnToComparison()}:null,draftStatus,caseStatus,setReviewState:setReviewStateAt,shortlistSourceState,caseSourceState:casesSourceState,reviewSourceState:bulkReviewSourceState}}
        onready={async () => { await focusReturningListRow(); await focusComparisonTarget(); }}
        loadingLabel="Loading the primary Bulk result list."
        unavailableLabel="The primary Bulk result list could not be loaded. Collected results remain in this tab."
      />
      {/if}
    </div>

    <div
      id="bulk-analysis-panel"
      class={['mobile-result-panel analysis-result-panel', { 'mobile-view-active': mobileResultView==='analysis' }]}
      data-analysis-preload-ready={analysisPreloadReady ? 'true' : 'false'}
    >
      {#if mobileResultView==='analysis'}
      {#if comparisonUnavailable}<p id="bulk-comparison-return-note" class="comparison-jump-note" tabindex="-1" role="status">{comparisonUnavailable}</p>{/if}
      <BulkMobileDisclosure title="Mail exposure" description="Review observed mail and authentication posture." onpreload={()=>preloadModule(()=>import('#lib/components/BulkMailExposureReview.svelte'))}>
        <DeferredSurface
          load={()=>import('#lib/components/BulkMailExposureReview.svelte')}
          props={{report:mailExposureReport,selectedDomains:shortlistedDomains,selectionAvailable:shortlistSourceState==='ready',selectDomains,exportReport:exportMailExposure,exportDisabled:profileSourceState!=='ready'}}
          loadingLabel="Loading the mail-exposure review."
          unavailableLabel="The mail-exposure review could not be loaded."
        />
      </BulkMobileDisclosure>
      {#if domainComparison}
        <BulkMobileDisclosure title="Domain comparison" description="Compare two selected or settled domains." initiallyExpanded={comparisonReopen} onpreload={()=>preloadModule(()=>import('#lib/components/BulkDomainComparison.svelte'))}>
          <DeferredSurface load={()=>import('#lib/components/BulkDomainComparison.svelte')} onready={focusComparisonOpener} props={{comparison:domainComparison,observationTimes:comparisonTimes,exportComparison:exportDomainComparison,openSettledRow:openComparisonEvidence,focus:comparisonFocus,setFocus:(value:BulkDomainComparisonFocus)=>comparisonFocus=value}} loadingLabel="Loading the domain comparison." unavailableLabel="The domain comparison could not be loaded." />
        </BulkMobileDisclosure>
      {/if}
      {#if view.groupBy}
        <BulkMobileDisclosure title="Group summary" description="Review the grouping selected in the filters." onpreload={()=>preloadModule(()=>import('#lib/components/BulkGroupSummary.svelte'))}>
          <DeferredSurface
            load={()=>import('#lib/components/BulkGroupSummary.svelte')}
            props={{groupBy: view.groupBy,groups:groupSummary.groups,excluded:groupSummary.excluded,truncated:groupSummary.truncated,overlapping:groupSummary.overlapping,selectedDomains:shortlistedDomains,selectionAvailable:shortlistSourceState==='ready',selectDomains}}
            loadingLabel="Loading the selected group summary."
            unavailableLabel="The selected group summary could not be loaded."
          />
        </BulkMobileDisclosure>
      {/if}
      <BulkMobileDisclosure title="Cohort outliers" description="Find uncommon evidence within this result set." onpreload={()=>preloadModule(()=>import('#lib/components/BulkPeerOutliers.svelte'))}>
        <DeferredSurface load={()=>import('#lib/components/BulkPeerOutliers.svelte')} props={{matrix:peerOutlierMatrix,exportMatrix:exportPeerOutliers}} loadingLabel="Loading the cohort-outlier matrix." unavailableLabel="The cohort-outlier matrix could not be loaded." />
      </BulkMobileDisclosure>
      {/if}
    </div>
  </section>

  <div class={['mobile-result-panel extended-analysis-panel', { 'mobile-view-active': mobileResultView==='analysis' }]}>
    {#if mobileResultView==='analysis'}
    {#if relationshipSummary.groups.length || relationshipSummary.limitations.length}
      <BulkMobileDisclosure title="Relationships" description="Review shared infrastructure observed in this scan." onpreload={()=>preloadModule(()=>import('#lib/components/BulkRelationships.svelte'))} onopen={ensureRelationshipContext}>
        <DeferredSurface
          load={()=>import('#lib/components/BulkRelationships.svelte')}
          props={{groups:relationshipSummary.groups,excludedNonPublicAddresses:relationshipSummary.excludedNonPublicAddresses,truncated:relationshipSummary.truncated,limitations:relationshipSummary.limitations,loadDomains,retainObservation,observationId:relationshipObservationId,retainedIds:retainedRelationshipIds,retainStatus:relationshipRetentionStatus,retentionAvailable:relationshipsSourceState==='ready',sourceContextId:relationshipSourceContextId}}
          loadingLabel="Loading relationship analysis."
          unavailableLabel="Relationship analysis could not be loaded."
        />
      </BulkMobileDisclosure>
    {/if}
    {#if coverage}
      <BulkMobileDisclosure title="Profile listing" description="Review which generated candidates are listed in the active profile and which need evidence review." onpreload={()=>preloadModule(()=>import('#lib/components/BulkCoverage.svelte'))}>
        <DeferredSurface load={()=>import('#lib/components/BulkCoverage.svelte')} props={{coverage,exportCoverage,loadDomains}} loadingLabel="Loading profile-listing coverage." unavailableLabel="Profile-listing coverage could not be loaded." />
      </BulkMobileDisclosure>
    {/if}
    {/if}
  </div>
{:else}
  {@render shortlistPanel()}
{/if}

<style>
  .retained-results { margin-block: 12px; }
  .retained-results ul { margin: 0; padding: 0 12px 12px 30px; overflow-wrap: anywhere; font-size: var(--text-sm); }
  .retained-results li + li { margin-top: 6px; }
  .linked-session { padding: var(--card-pad); margin-block: 12px; overflow-wrap: anywhere; }
  .linked-session button { margin-inline-end: 6px; }
  #bulk-results-title { scroll-margin-block-start: calc(var(--console-toolbar-height,64px) + var(--triage-notice-height,0px) + 16px); }
  :is(.local-context-status, .linked-session-status) {
    margin: 12px 0 0;
    color: var(--amber);
    font-size: var(--text-sm);
  }
  :is(.local-context-status, .linked-session-status):empty {
    display: none;
  }
  .review-status {
    margin: 12px 0;
    color: var(--accent);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }
  .review-status:empty {
    display: none;
  }
  :global(.heading):has(> .workspace-toggle) { display: flex; align-items: center; }
  :global(.heading) > .workspace-toggle { margin: 0; }
  @media(max-width:600px){:global(.heading):has(> .workspace-toggle){gap:4px 10px;margin-bottom:12px}}
  .workspace-toggle { display: inline-flex; align-items: center; gap: .25em; min-height: 44px; }
  .bulk-workspace-content { min-width: 0; margin-bottom: var(--section-gap); padding: 0 var(--card-pad) var(--card-pad); }
  .bulk-workspace-content .workspace-tool-switcher { margin-top: 0; }
  .results-heading {
    display: flex;
    flex-wrap: wrap;
    gap: 0 16px;
    align-items: center;
  }
  .results-heading h2 { margin: 0; font-size: var(--text-lg); }
  .results-heading p { flex: 1 1 auto; margin: 0; color: var(--muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
  .result-bar {
    position: sticky;
    z-index: 6;
    top: calc(var(--reading-top,var(--console-toolbar-height, 0px)) + var(--triage-notice-height,0px));
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 8px;
    margin: 0 0 8px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
  }
  .mobile-result-switcher { flex: 0 0 auto; margin: 0; border: 0; }
  .result-bar > button, .selection-line button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 4px;
    border: 0;
    background: none;
    color: var(--interface-accent);
    font: 650 var(--text-sm) var(--font-sans);
  }
  .result-bar > button:hover, .selection-line button:hover { text-decoration: underline; text-underline-offset: .2em; }
  .result-bar b { min-width: 1.5em; padding: 1px 6px; border-radius: 99px; background: var(--selection-surface); font-size: var(--text-xs); font-variant-numeric: tabular-nums; text-align: center; }
  .selection-line { display: flex; flex: 1 0 100%; flex-wrap: wrap; align-items: center; gap: 0 12px; margin: 0; border-top: 1px solid var(--border); font-size: var(--text-sm); }
  .selection-line > span { min-width: 0; overflow-wrap: anywhere; }
  .result-filters { min-width: 0; margin-bottom: 14px; scroll-margin-top: calc(var(--console-toolbar-height,64px) + var(--triage-notice-height,0px) + 104px); }
  .comparison-jump { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-width: 0; margin: 0 0 12px; }
  .comparison-jump p { min-width: 0; margin: 0; font-size: var(--text-sm); font-weight: 600; overflow-wrap: anywhere; }
  .comparison-jump p:focus-visible, .comparison-jump-note:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .comparison-jump-note { min-width: 0; margin: 0 0 12px; font-size: var(--text-sm); font-weight: 600; overflow-wrap: anywhere; }
  .mobile-result-panel {
    display: none;
    min-width: 0;
  }
  .mobile-result-panel.mobile-view-active {
    display: block;
  }
  .extended-analysis-panel {
    margin-top: 10px;
  }
  .triage {
    margin-top: 20px;
  }
  @media (max-width: 400px) {
    .mobile-result-switcher { gap: 0; }
    .mobile-result-switcher button { padding-inline: 8px; }
    .result-bar > button { padding: 0; font-size: var(--text-xs); }
  }
  @media(max-width:600px) {
    :global(.heading):has(> .workspace-toggle){margin-bottom:4px;justify-content:space-between}
    :global(.heading):has(> .workspace-toggle) :global(.heading-row){gap:0 10px}
    .workspace-toggle {font-size:.84rem;min-height:42px;padding:6px 10px}
    .results-heading{gap:0 9px}
    .results-heading p{font-size:.8rem}
    .triage{margin-top:5px}
    .result-bar{gap:0 6px;justify-content:space-between}
    .result-bar > button{min-height:44px}
    .mobile-result-switcher button{font-size:.86rem;padding-inline:6px}
    .more-options{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
  }
  .triage .selection-line{flex:0 1 auto;gap:0 6px;border:0;font-size:var(--text-xs)}
  .triage .selection-line button{min-height:44px}
  @media(max-width:900px){
    .triage .result-bar{padding-bottom:0}
    .results-heading:has(.selection-line)>p{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
    .triage .selection-line{flex:1;justify-content:center}
  }
  @media(min-width:1100px){
    .triage.drawer{display:grid;grid-template-columns:minmax(0,1fr) 333px;gap:0 16px;align-items:start}
    .triage.drawer>:global(*){grid-column:1/-1}
    .triage.drawer .result-filters{grid-column:2;grid-row:4;position:sticky;top:calc(var(--console-toolbar-height) + 64px);padding:14px;max-height:calc(100dvh - 155px);overflow:auto;border:1px solid var(--border);border-radius:9px;background:var(--panel)}
    .triage.drawer .mobile-result-panel.mobile-view-active{grid-column:1;grid-row:4;min-width:0}
    .triage.drawer .result-filters :global(.advanced-filters){display:grid;grid-template-columns:minmax(0,1fr);gap:9px}
    .triage.drawer .result-filters :global(.triage-head){flex-direction:column}
  }
</style>
