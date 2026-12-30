<script lang="ts">
  import { sectionStrip } from '#lib/section-strip.ts';
  import EvidenceReader from '#lib/components/EvidenceReader.svelte';
  import ResourceLink, { type ResourceTopic } from '#lib/components/ResourceLink.svelte';
  import PageHeading from '#lib/components/PageHeading.svelte';
  import FieldGuide from '#lib/components/FieldGuide.svelte';
  import { resultHistory } from '#lib/controllers/result-reading.ts';
  import { lookupKeyFactProvenance } from '../../../../../lib/lookup-key-facts.mts';
  import { displayKeyFact } from '#lib/analysis/display-key-fact.ts';
  import { desk, panel, lookupIdentity, trace, rememberReading, pinCurrent, type PinnedLookup,type Report,type Reading,study, rememberPlace, restorePosition } from '#lib/investigation.svelte.ts';
  import { captureConsoleReferenceScope } from '#lib/console-workflow-state.ts';
  import { beforeNavigate, goto } from '$app/navigation';
  import { getContext, untrack, onDestroy, onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import LocalSectionNav from '#lib/components/LocalSectionNav.svelte';
  import { buildLookupAtAGlanceModel } from '#lib/analysis/lookup-at-a-glance-model.ts';
  import LookupAtAGlance from '#lib/components/LookupAtAGlance.svelte';
  import LookupKeyFacts from '#lib/components/LookupKeyFacts.svelte';
  import LookupFactShelf from '#lib/components/LookupFactShelf.svelte';
  import DisclosureToggleIcon from '#lib/components/DisclosureToggleIcon.svelte';
  import { availabilityStatusDisplay } from '#lib/analysis/availability-status-display.ts';
  import { buildLookupKeyFacts, lookupRegistrationCreatedObservations } from '../../../../../lib/lookup-key-facts.mts';
  import { selectRegistrationCreation } from '../../../../../packages/evidence/prior-registration.mts';
  import LookupResultSkeleton from '#lib/components/LookupResultSkeleton.svelte';
  import LookupAssessment from '#lib/components/LookupAssessment.svelte';
  import LookupFamilySummary from '#lib/components/LookupFamilySummary.svelte';
  import { registrationScopeNotices, type CheckpointFact } from '#lib/analysis/case-evidence-checkpoint.ts';
  import LookupForm from '#lib/components/LookupForm.svelte';
  import LookupMaterialIntake from '#lib/components/LookupMaterialIntake.svelte';
  import PaymentChangeReview from '#lib/components/PaymentChangeReview.svelte';
  import LookupTaskGuidance from '#lib/components/LookupTaskGuidance.svelte';
  import LookupEvidenceSection from '#lib/components/LookupEvidenceSection.svelte';
  import LookupRegistrySection from '#lib/components/LookupRegistrySection.svelte';
  import LookupRelationshipsSection from '#lib/components/LookupRelationshipsSection.svelte';
  import LookupSourceQualitySection from '#lib/components/LookupSourceQualitySection.svelte';
  import LookupWebEvidenceSection from '#lib/components/LookupWebEvidenceSection.svelte';
  import { lookupWebSurfaces } from '#lib/components/lookup-web-surfaces.ts';
  import { lookupSectionSurfaces } from '#lib/components/lookup-section-surfaces.ts';
  import LookupSavedContextPreview from '#lib/components/LookupSavedContextPreview.svelte';
  import { observedDestinationHostname } from '../../../../../packages/evidence/registration-object-scope.mts';
  import LookupResultHeader from '#lib/components/LookupResultHeader.svelte';
  import EvidenceTimestamp from '#lib/components/EvidenceTimestamp.svelte';
  import { hasLookupUrlScheme, lookupObservationHostname } from '../../../../../packages/evidence/lookup-target.mts';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import {
    activeProfile,
    type ActiveBrandProfileSourceState,
    type BrandProfile,
  } from '#lib/brand-profiles.ts';
  import { LookupCollectionWorkflow } from '#lib/controllers/lookup-collection-workflow.ts';
  import { LookupPageLifecycle } from '#lib/controllers/lookup-page-lifecycle.ts';
  import type { CaseRecord } from '../../../lib/cases.ts';
  import { loadWatchlists, saveSingleDomainWatchlist } from '#lib/watchlists.ts';
  import { saveCandidateHandoff } from '#lib/candidate-handoff.ts';
  import {
    prepareLookupEvidenceExport,
    exportLookupEvidence,
    exportLookupReadableReport,
    exportLookupInvestigationBrief,
    exportLookupClaimPassport,
  } from '#lib/analysis/lookup-exports.ts';
  import { createLookupViewModel } from '#lib/analysis/lookup-response.ts';
  import { formatDate, records, show } from '#lib/analysis/lookup-display-model.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { clockIssueSummary } from '#lib/analysis/lookup-source-clock.ts';
  import { projectLookupSources, projectLookupProfile, projectLookupDecision } from '#lib/analysis/lookup-route-analysis.ts';
  import { latestLookupTimestamp, lookupReviewTime } from '#lib/analysis/lookup-route-projections.ts';
  import { lookupKeyFactQuestions } from '#lib/analysis/lookup-key-fact-questions.ts';
  import { lookupQuestionsNeedingEvidence, type LookupClaimId } from '#lib/analysis/lookup-claim-readiness.ts';
  import { requirementStateLabel } from '#lib/analysis/lookup-requirement-display.ts';
  import type {
    LookupFreshnessPolicyInput,
    LookupFreshnessThresholds,
  } from '#lib/analysis/lookup-source-refresh.ts';
  import { LOOKUP_CLIENT_TIMEOUT_MS } from '#lib/analysis/lookup-request.ts';
  import {
    buildLookupResultSectionLinks,
    lookupEvidenceFamilyForHref,
    lookupSecurityTxtEligible,
    lookupTargetType,
  } from '#lib/analysis/lookup-page-actions.ts';
  import {
    readLookupPresentation,
    writeLookupPresentation,
    type LookupTaskView,
  } from '#lib/analysis/lookup-presentation.ts';
  import { buildLookupWebsiteSnapshot } from '#lib/analysis/lookup-snapshot-input.ts';
  import { buildServiceDependencyReview } from '#lib/analysis/service-dependency-review.ts';
  import { parseDomainInput } from '#lib/analysis/utils.ts';
  import {
    CAPABILITY_CONTEXT,
    disabledCapabilities,
    disabledCapability,
    featureCapability,
    type CapabilityGetter,
  } from '#lib/capabilities.ts';
  import {
    readBulkWorkflowState,
    readLookupWorkflowState,
    writeLookupWorkflowState,
    selectConsoleCase,
    setCaseNavigationContext,
  } from '#lib/console-workflow-state.ts';
  import { normalizeOpaqueReferenceId } from '../../../../../packages/cases/opaque-reference-id.mts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { preloadBestEffort } from '#lib/idle-preload.ts';
  import { LookupRequestController } from '#lib/controllers/lookup-request-controller.ts';
  import { LookupCaseController } from '#lib/controllers/lookup-case-controller.ts';
  import type { LookupWatchlistState } from '#lib/controllers/lookup-view-state.ts';
  import { createLookupSessionState, LookupSession } from '#lib/controllers/lookup-session.ts';
  import { LookupWatchlistWorkspace } from '#lib/controllers/lookup-watchlist-workspace.ts';
  import { LookupSectionNavigation } from '#lib/controllers/lookup-section-navigation.ts';
  import {
    LookupCaseWorkspace,
    lookupCaseActions,
    type LookupCaseState,
  } from '#lib/controllers/lookup-case-workspace.ts';
  import { LookupAnchorController } from '#lib/controllers/lookup-anchor-controller.ts';
  import {
    MAX_OBSERVATION_LIMITATIONS,
    MAX_OBSERVATION_LIMITATION_LENGTH,
  } from '../../../../../packages/evidence/observation.mts';
  const moduleController = new AbortController();
  onDestroy(() => moduleController.abort());
  const session = $state(createLookupSessionState());
  const watchlistWorkspace = new LookupWatchlistWorkspace({
    context: () => ({
      target: caseObservationTarget,
      revision: lookupRequestController.revision,
      evidence: lookupAnalysis.watchlistEvidence,
      depth: lookupEvidenceDepth,
      observedAt: lookupObservedAt,
    }),
    load: loadWatchlists,
    save: saveSingleDomainWatchlist,
    publish: (next) => {
      watchlistState = next;
    },
  });
  let watchlistState: LookupWatchlistState = $state.raw(watchlistWorkspace.state);
  $effect(() => {
    session.observation.response;
    session.observation.refreshLedger = null;
  });
  const linkedCaseReference = $derived(page.url.searchParams.get('case'));
  const invalidCaseReference = $derived(
    linkedCaseReference !== null && normalizeOpaqueReferenceId(linkedCaseReference) === null,
  );
  $effect(() => {
    if (linkedCaseReference !== null)
      selectConsoleCase(normalizeOpaqueReferenceId(linkedCaseReference));
  });
  let profile = $state<BrandProfile | null>(null);
  let profileSourceState = $state<ActiveBrandProfileSourceState>('loading');
  let freshnessPolicyMode = $state<'task-default' | 'analyst-custom'>('task-default');
  let customFreshnessThresholds = $state<LookupFreshnessThresholds>({
    registration: 30,
    network: 7,
    web: 3,
  });
  const freshnessPolicyInput = $derived<LookupFreshnessPolicyInput | undefined>(
    freshnessPolicyMode === 'analyst-custom'
      ? { id: 'analyst-custom', thresholdsDays: customFreshnessThresholds }
      : undefined,
  );
  const lookupRequestController = new LookupRequestController();
  const lookupCaseController = new LookupCaseController();
  const lookupCaseWorkspace: LookupCaseWorkspace = new LookupCaseWorkspace({
    controller: lookupCaseController,
    context: () => ({ domain: caseDomain, revision: lookupRequestController.revision }),
    publish: (next) => {
      caseState = next;
    },
    select: (id) => {
      selectConsoleCase(id);
      lookupSession.chooseCase(id);
    },
  });
  const caseActions = lookupCaseActions(lookupCaseWorkspace, lookupCaseController, () => ({
    domain: caseDomain,
    evidence: caseEvidence,
    depth: lookupEvidenceDepth,
    incidentUrl: session.observation.incidentUrl,
    target: caseObservationTarget,
    facts: checkpointFacts,
  }));
  let caseState: LookupCaseState = $state.raw(lookupCaseWorkspace.state);
  const lookupSession = new LookupSession(session, {
    invalidateRequest: () => lookupRequestController.invalidate(),
    resetSavedContext: (preserveDraft) => {
      lookupCaseWorkspace.reset();
      watchlistWorkspace.reset(preserveDraft);
    },
  });
  // Draft edits do not invalidate the evidence analysis for an unchanged record.
  const caseRecord = $derived(caseState.record);
  const capabilityReport = getContext<CapabilityGetter>(CAPABILITY_CONTEXT);
  const lookupDisabled = $derived(disabledCapability(capabilityReport?.() || null, 'lookup'));
  const lookupLimitations = $derived(
    disabledCapabilities(capabilityReport?.() || null, [
      'rdap',
      'whois',
      'availability',
      'dns_intelligence',
      'website_probe',
      'tls_intelligence',
    ]),
  );
  const urlscanCapability = $derived(
    featureCapability(capabilityReport?.() || null, 'urlscan_search'),
  );
  const externalIntelligenceSupported = $derived(urlscanCapability?.status === 'supported');
  const urlhausCapability = $derived(
    featureCapability(capabilityReport?.() || null, 'urlhaus_host'),
  );
  const malwareHostIntelligenceSupported = $derived(urlhausCapability?.status === 'supported');
  const threatfoxCapability = $derived(
    featureCapability(capabilityReport?.() || null, 'threatfox_domain_ioc'),
  );
  const malwareIocIntelligenceSupported = $derived(threatfoxCapability?.status === 'supported');
  const websiteProbeCapability = $derived(
    featureCapability(capabilityReport?.() || null, 'website_probe'),
  );
  const websiteObservationSupported = $derived(websiteProbeCapability?.status === 'supported');

  const parsedInput = $derived(parseDomainInput(session.request.query));
  const entries = $derived(parsedInput.entries);
  const lookupEntries = $derived.by(() => {
    const trimmed = session.request.query.trim();
    return hasLookupUrlScheme(trimmed) && !/[\r\n]/u.test(trimmed)
      ? [trimmed]
      : entries;
  });
  const securityTxtEligible = $derived(lookupSecurityTxtEligible(lookupEntries));
  const lookupView = $derived(createLookupViewModel(session.observation.response));
  const validatedResponseJson = $derived.by(() =>
    session.observation.response ? JSON.stringify(session.observation.response, null, 2) : '',
  );
  const availability = $derived(lookupView.availability);
  const observationHostname = $derived(
    availability.dns || availability.tls || availability.http
      ? lookupObservationHostname(availability)
      : null,
  );
  const diagnostics = $derived(lookupView.diagnostics);
  const clockNotes = $derived(clockIssueSummary(diagnostics.clockIssues));
  const threatIntelligenceProviders = $derived(lookupView.threatIntelligenceProviders);
  const threatIntelligenceWithheld = $derived(lookupView.threatIntelligenceWithheld);
  const withheldProviderCount = $derived(threatIntelligenceWithheld.some(item => item.count === null)
    ? null : threatIntelligenceWithheld.reduce((total, item) => total + (item.count ?? 0), 0));
  const dnsEvidence = $derived(lookupView.dnsEvidence);
  const dnsRecords = $derived(lookupView.dnsRecords);
  const httpEvidence = $derived(lookupView.httpEvidence);
  const tlsEvidence = $derived(lookupView.tlsEvidence);
  const pageIdentity = $derived(lookupView.pageIdentity);
  const technologyProfile = $derived(lookupView.technologyProfile);
  const securityPosture = $derived(lookupView.securityPosture);
  const observation = $derived(projectLookupSources({
    result: session.observation.response, lookupView, completedLookupDepth: session.observation.depth,
  }));
  const profileReview = $derived(projectLookupProfile(observation, { profile, profileSourceState }));
  const lookupAnalysis = $derived(
    projectLookupDecision(profileReview, {
      now: new Date($reviewClock).toISOString(),
      receivedAtMs: session.observation.receivedAtMs,
      task: session.task,
      hasReviewedCaseRecipient: Boolean(
        caseRecord?.actions.some(
          (action) => Boolean(action.recipient) && Boolean(action.contactSource),
        ),
      ),
      ...(freshnessPolicyInput ? { freshnessPolicy: freshnessPolicyInput } : {}),
    }),
  );
  const lookupEvidenceDepth = $derived(lookupAnalysis.lookupEvidenceDepth);
  const lookupObservedAt = $derived(lookupAnalysis.lookupObservedAt);
  const idnAnalysis = $derived(lookupAnalysis.idnAnalysis);
  const profileSignals = $derived(lookupAnalysis.profileSignals);
  const externalRiskContext = $derived(lookupAnalysis.externalRiskContext);
  const opportunity = $derived(lookupAnalysis.opportunity);
  const risk = $derived(lookupAnalysis.risk);
  const riskSensitivity = $derived(lookupAnalysis.riskSensitivity);
  const outreach = $derived(lookupAnalysis.outreach);
  const abuseRecipientResolution = $derived(lookupAnalysis.abuseRecipientResolution);
  const caseDomain = $derived(lookupAnalysis.caseDomain);
  const caseObservationTarget = $derived(
    String(session.observation.response?.inputHostname || caseDomain)
      .trim()
      .toLowerCase(),
  );
  function preserveLookupReturn() {
    if (!caseRecord) return;
    const params = new URLSearchParams({
      q: session.observation.target,
      depth: lookupEvidenceDepth,
      task: session.task,
    });
    setCaseNavigationContext(caseRecord.id, `/lookup?${params}#case-response`, 'Lookup');
  }
  const observedPageBaseline = $derived(lookupAnalysis.observedPageBaseline);
  const pageDisplay = $derived(lookupAnalysis.pageDisplay);
  const brandMimicryReview = $derived(lookupAnalysis.brandMimicryReview);
  const hasWebEvidence = $derived(lookupAnalysis.hasWebEvidence);
  const hasCaseSection = $derived(lookupAnalysis.hasCaseSection);
  const lookupAssetGraph = $derived(lookupAnalysis.lookupAssetGraph);
  const acquisitionDueDiligence = $derived(lookupAnalysis.acquisitionDueDiligence);
  const serviceDependencyReview = $derived(
    buildServiceDependencyReview({
      domain: observationHostname ?? caseDomain,
      dnsEvidence,
      dnsRecords,
      httpEvidence,
      authorizedScope: session.observation.serviceScope,
      falsePositiveTargets: session.observation.serviceFalsePositives,
      // The retained homepage title; the page-identity profile carries no title field.
      pageTitle: availability.pageTitle,
      observedAt: lookupAnalysis.serviceObservedAt,
      now: lookupAnalysis.reviewTime,
    }),
  );
  const evidenceObservedAtById = $derived(lookupAnalysis.evidenceObservedAtById);
  const lookupDecisionFacts = $derived(lookupAnalysis.lookupDecisionFacts);
  const glance = $derived(buildLookupAtAGlanceModel(lookupDecisionFacts));
  const coverage = $derived({
    complete: glance.groups.find(group => group.id === 'complete')?.count ?? 0,
    limited: glance.groups.find(group => group.id === 'limited')?.count ?? 0,
  });
  const lookupClaimReadiness = $derived(lookupAnalysis.lookupClaimReadiness);
  const lookupReviewActionModel = $derived(lookupAnalysis.lookupReviewActionModel);
  const lookupSummary = $derived(lookupAnalysis.lookupSummary);
  const lookupInvestigationBrief = $derived(lookupAnalysis.lookupInvestigationBrief);
  function lookupClockNow() {
    const { response, receivedAtMs } = session.observation;
    return lookupReviewTime(response?.generatedAt, receivedAtMs, new Date().toISOString());
  }
  const lookupEvidenceProjection = $derived(
    prepareLookupEvidenceExport(session.observation.response, {
      generatedAt: lookupClockNow(),
      idnAnalysis,
      applicationVersion: __WHOISLEUTH_VERSION__,
    }),
  );
  const lookupEvidenceDocument = $derived(lookupEvidenceProjection.document);
  function lookupExportTime() {
    // A clock adjustment between preparation and download must not put
    // a hand-off before the documents it contains.
    const now = lookupClockNow();
    return latestLookupTimestamp(now, lookupInvestigationBrief.generatedAt, lookupEvidenceDocument?.generatedAt) ?? now;
  }
  const caseEvidence = $derived(lookupAnalysis.caseEvidence);
  const checkpointFacts = $derived(lookupAnalysis.checkpointFacts);
  const keyFacts = $derived(session.observation.response ? buildLookupKeyFacts(session.observation.response) : []);
  const keyFactQuestions = $derived(lookupKeyFactQuestions(lookupClaimReadiness, keyFacts, lookupEvidenceDepth==='fast'));
  let factShelf = $state<ReturnType<typeof LookupFactShelf>>();
  let factFields = $state<ReturnType<typeof LookupKeyFacts>>();
  let shelf = $state.raw<{ facts: typeof keyFacts; ids: string[] } | null>(null);
  const selectedFacts = $derived(shelf?.facts === keyFacts ? shelf.ids : []);
  $effect(() => {
    if (shelf && shelf.facts !== keyFacts) shelf = null;
  });
  function toggleShelfFact(id: string) {
    const ids = selectedFacts.includes(id) ? selectedFacts.filter(key => key !== id) : [...selectedFacts, id];
    shelf = ids.length ? { facts: keyFacts, ids } : null;
  }
  function clearShelf(id?: string) {
    const origin = id ?? selectedFacts[0];
    shelf = null;
    if (origin) {
      pageLifecycle.anchor?.stop();
      void factFields?.focusFact(origin);
    }
  }
  // Key facts are a display summary; registration history and the archive
  // comparison use only a creation date from a successful, complete source.
  const registrationObservations = $derived(session.observation.response
    ? lookupRegistrationCreatedObservations(session.observation.response) : []);
  const registrationCreation = $derived(selectRegistrationCreation(registrationObservations.map((item) => ({
    source: item.source, value: item.value, sourceState: item.sourceState, complete: item.complete,
  }))));
  const profileContextLimitation = $derived(lookupAnalysis.profileContextLimitation);

  async function refreshProfileContext() {
    profileSourceState = 'loading';
    profile = null;
    try {
      profile = await activeProfile();
      profileSourceState = 'ready';
    } catch {
      profile = null;
      profileSourceState = 'unavailable';
    }
  }
  async function refreshCase(
    expectedRevision: number | null = null,
    preferredCase: Pick<CaseRecord, 'id' | 'domain'> | null = caseRecord,
  ) {
    if (expectedRevision !== null && expectedRevision !== lookupRequestController.revision) return;
    await lookupCaseWorkspace.refresh(
      preferredCase && preferredCase.domain === caseDomain ? preferredCase.id : lookupSession.linkedCaseId,
    );
  }
  async function recheckLookupCase() {
    const target = caseObservationTarget;
    if (!target || session.loading) return;
    session.collectSelectedUrl = false;
    session.request.query = target;
    session.request.lookupMode = lookupEvidenceDepth;
    await lookupCaseWorkspace.recheck(() => runLookup({ refreshCaseEvidence: true }));
  }
  function cancelLookup() {
    lookupRequestController.cancel();
  }
  function setTaskView(value: LookupTaskView) {
    lookupSession.selectTask(value);
    writeLookupPresentation(localStorage, { task: session.task });
  }
  // Tuck setup under the query when a result arrives, unless the analyst is
  // already working there. Read focus before the update can hide the control.
  let lookupSetupOpen = $state(false);
  let requestedSource = $state('');
  let showReport = $state(false);
  let summaryMode = $state('facts');
  let topic = $state('');
  let returnToFacts: { position: number; link: HTMLElement | null } | undefined;
  const historyViews = resultHistory(() => {
    const view = { requestedSource, summaryMode, topic, showReport, returnToFacts };
    return () => {
      ({ requestedSource, summaryMode, topic, showReport, returnToFacts } = view);
    };
  }, async visit => {
    pageLifecycle.anchor?.stop();
    visit.restore();
    await tick();
    visit.focus?.focus({ preventScroll: true });
    scrollTo({top: visit.position, behavior:'instant'});
  });

  async function switchView(href: string, mode = 'facts', full = false) {
    if (showReport && full) return sectionNavigation.navigate(href);
    const id = href.slice(1);
    const grid = document.querySelector<HTMLElement>('.reading-grid');
    const nav = grid?.querySelector<HTMLElement>('.local-nav-shell');
    pageLifecycle.anchor?.stop();
    // A normal tab switch preserves the index exactly where it is. If it is
    // pinned, reveal the new section without shifting the pinned controls.
    const pinned = nav?.classList.contains('docked');
    const offset = grid && nav && pinned
      ? grid.getBoundingClientRect().top - nav.getBoundingClientRect().top
        + (getComputedStyle(grid).display === 'grid' ? parseFloat(getComputedStyle(nav).marginTop) || 0 : 0)
        + (parseFloat(getComputedStyle(nav).getPropertyValue('--dock-adjust')) || 0)
      : 0;
    const saved = mode === 'facts' && summaryMode !== 'facts' && id === 'overview' ? returnToFacts : undefined;
    const destination = scrollY + Math.min(0, offset);
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    historyViews.show(href, () => {
      returnToFacts = mode === 'facts' ? undefined : { position: scrollY, link: origin };
      requestedSource = href;
      summaryMode = mode;
      topic = '';
      showReport = full;
      if (mode === 'handoff') session.observation.assessmentOpen = true;
      if (full) {
        for (const link of resultSectionLinks()) preloadLookupSection(link.href.slice(1));
        session.observation.expandedSections = resultSectionLinks().map(item => item.href.slice(1)).filter(x => x !== 'overview');
      } else if (id !== 'overview' && !sectionNavigation.visible(id)) {
        preloadLookupSection(id);
        session.observation.expandedSections = [...session.observation.expandedSections, id];
      }
    });
    await tick();
    if (saved) saved.link?.focus({ preventScroll: true });
    else if (mode !== 'facts') grid?.querySelector<HTMLElement>('.summary-title button')?.focus({preventScroll: true});
    window.scrollTo({top: saved?.position ?? destination, behavior: 'instant'});
  }
  function openSummary(mode: string) {
    void switchView('#overview', mode);
  }
  const resultView = $derived(resultSectionLinks().some(link => link.href === '#' + lookupEvidenceFamilyForHref(requestedSource))
    ? lookupEvidenceFamilyForHref(requestedSource) ?? 'overview' : 'overview');
  let viewportWidth = $state(1000);
  const headingShelf = $derived(viewportWidth > 900 && resultView === 'overview' && !showReport && summaryMode === 'facts');
  const resultGuide = $derived.by((): ResourceTopic => {
    if (showReport) return 'results';
    if (resultView !== 'overview') return resultView;
    if (summaryMode === 'checks') return 'source-quality';
    if (summaryMode === 'assessment' || summaryMode === 'handoff' || summaryMode === 'terms') return summaryMode;
    return session.observation.response?.type === 'domain' ? 'results' : 'addresses';
  });
  const inputTools = [
    { label:'Lookup', target:'' },
    { label:'Message, link or file', target:'.intake' },
    { label:'Compare messages', target:'#reported-messages' },
    { label:'SVG', target:'#review-svg' },
    { label:'Payment change', target:'.payment-review' },
    { label:'Replay evidence', target:'.replay' },
  ];
  let selectedTool = $state('');
  let reviewTools: HTMLDivElement;
  async function selectTool(target:string) {
    selectedTool=target;
    await tick();
    if (!reviewTools) return;
    for(const tool of reviewTools.querySelectorAll<HTMLDetailsElement>('.intake-tools > details, .payment-review')){
      const active = Boolean(target) && tool.matches(target);
      tool.open = active;
      tool.hidden = !active;
    }
  }
  $effect(()=>{
    const requested=page.url.hash||'#'+(page.url.searchParams.get('tool')||'');
    if(requested==='#reported-messages'||requested==='#review-svg')void selectTool(requested);
    else if (requested==='#payment-review')void selectTool('.payment-review');
    else if (requested==='#replay')void selectTool('.replay');
    else if(requested==='#query'||requested==='#lookup-material-intake')void selectTool(requested==='#query'?'':'.intake');
  });
  let presentedResponse: unknown = null;
  const lookupResultShown = $derived(Boolean(session.observation.response));
  $effect.pre(() => {
    const response = session.observation.response;
    if (response === presentedResponse) return;
    presentedResponse = response;
    historyViews.reset();
    topic = '';
    returnToFacts = undefined;
    requestedSource = '';
    showReport=false;
    summaryMode='facts';
    lookupSetupOpen = Boolean(response && document.activeElement?.closest('[data-lookup-setup]'));
  });
  function invalidateLookupForInputChange() {
    lookupSession.invalidateInput();
  }
  async function editTarget(deep = false) {
    if (session.loading) return;
    preserveWork();
    if (selectedTool) await selectTool('');
    if (deep) session.request.lookupMode = 'deep';
    lookupSetupOpen = true;
    await tick();
    const input = document.querySelector<HTMLTextAreaElement>('#query');
    input?.focus({preventScroll:true});
    input?.select();
    input?.scrollIntoView({block:'center'});
  }
  function handleLookupQueryChange(value: string) {
    lookupSession.changeQuery(value);
  }
  $effect(() => {
    const url = new URL(page.url.href);
    const signature = LookupSession.urlSignature(url);
    if (!session.urlReady || signature === session.lastUrl) return;
    const linked = session.linkedCase?.id;
    lookupSession.reconcileUrl(url);
    // A link to another Case for the result on screen replaces the Case shown with it.
    if (session.observation.response && session.linkedCase && session.linkedCase.id !== linked) untrack(() => void refreshCase(null, null));
  });
  const webSurfaces = $derived(
    lookupWebSurfaces(lookupView, {
      serviceDependency: Boolean(serviceDependencyReview),
      pageComparison: lookupAnalysis.pageComparisonState !== 'hidden',
      brandMimicry: Boolean(brandMimicryReview),
    }),
  );
  const sectionSurfaces = $derived(
    lookupSectionSurfaces(lookupView, {
      domainResult: session.observation.response?.type === 'domain',
      caseSection: hasCaseSection,
      web: webSurfaces,
    }),
  );
  function preloadLookupSection(sectionId: string) {
    if (!Object.hasOwn(sectionSurfaces, sectionId)) return;
    const surfaces = sectionSurfaces[sectionId as keyof typeof sectionSurfaces];
    preloadBestEffort(
      () =>
        Promise.all(
          Object.values(surfaces)
            .filter((surface) => surface.visible)
            .map((surface) => surface.load()),
        ),
      moduleController.signal,
    );
  }
  function replaceLookupHash(href: string) {
    if (requestedSource === href) return;
    historyViews.show(href, () => { requestedSource = href; topic = ''; });
  }
  const sectionNavigation = new LookupSectionNavigation({
    expanded: () => session.observation.expandedSections,
    publish: (sections) => {
      session.observation.expandedSections = sections;
    },
    sections: resultSectionLinks,
    preload: preloadLookupSection,
    anchor: () => pageLifecycle.anchor,
    hash: () => window.location.hash,
    replaceHash: replaceLookupHash,
    rendered: tick,
  });
  let questionOrigin = $state.raw<Readonly<{
    link: HTMLAnchorElement;
    response: typeof session.observation.response;
    task: typeof session.task;
  }> | null>(null);
  let resultNavHeight = $state(0);
  let questionReturnButton = $state<HTMLButtonElement>();
  const currentQuestionOrigin = $derived(questionOrigin?.response === session.observation.response
    && questionOrigin?.task === session.task ? questionOrigin : null);
  $effect(() => {
    if (questionOrigin && !currentQuestionOrigin) questionOrigin = null;
  });
  const missingObservation = $derived.by(() => {
    const href = requestedSource;
    if (!href.startsWith('#evidence-')) return null;
    const source = [
      { href: '#evidence-tls', label: 'TLS', visible: webSurfaces.tls.visible },
      { href: '#evidence-http', label: 'HTTP', visible: webSurfaces.http.visible },
      { href: '#evidence-dns', label: 'DNS', visible: webSurfaces.dns.visible },
      { href: '#evidence-page', label: 'Page identity', visible: webSurfaces.page.visible },
    ].find(item => item.href === href);
    if (!source || source.visible) return null;
    const requirement = lookupQuestionsNeedingEvidence(lookupClaimReadiness)
      .flatMap(question => question.requirements).find(requirement => requirement.href === href);
    const omitted = lookupEvidenceDepth === 'fast' && (!requirement || requirementStateLabel(requirement, true) === 'Not requested in Fast');
    return { ...source, requirement, omitted };
  });
  function rememberQuestionSource(link: HTMLAnchorElement) {
    if (!link.hasAttribute('data-lookup-question-source')) return;
    const origin = { link, response: session.observation.response, task: session.task };
    questionOrigin = origin;
    void tick().then(() => {
      if (currentQuestionOrigin === origin && document.activeElement === link) {
        questionReturnButton?.focus({ preventScroll: true });
      }
    });
  }
  async function returnToQuestion() {
    const origin = currentQuestionOrigin;
    if (!origin) return;
    questionOrigin = null;
    pageLifecycle.anchor?.stop();
    replaceLookupHash('#overview');
    const disclosure = origin.link.closest('details');
    if (disclosure) disclosure.open = true;
    await tick();
    if (origin.response !== session.observation.response || origin.task !== session.task) return;
    const focus = origin.link.isConnected ? origin.link : document.querySelector<HTMLElement>('.open-questions > summary');
    (focus ?? document.getElementById('overview'))?.scrollIntoView({ block: focus ? 'center' : 'start', inline: 'nearest' });
    focus?.focus({ preventScroll: true });
  }
  const evidenceLinkNavigation = (node: HTMLElement) => sectionNavigation.links(node, rememberQuestionSource);
  const restoreDeferredLookupTarget = () => sectionNavigation.contentReady();
  function navigateToCurrentLookupHash() {
    if (session.observation.response) void sectionNavigation.navigate(window.location.hash);
  }
  function setFreshnessPolicy(value: {
    mode: 'task-default' | 'analyst-custom';
    thresholdsDays: LookupFreshnessThresholds;
  }) {
    freshnessPolicyMode = value.mode;
    customFreshnessThresholds = value.thresholdsDays;
  }
  const report = $derived.by(():Report|null=>{
    const response=session.observation.response;
    if(!response || session.observation.incidentUrl) return null;
    const subject=show(response.inputHostname || response.registrableDomain || response.query);
    const base={subject,tool:'Lookup' as const};
    const coverage: Report['coverage'] = {};
    for (const entry of lookupClaimReadiness.entries) for (const r of entry.requirements) {
      if (r.mode !== 'network_collection') continue;
      coverage[r.label] = {
        label: r.state === 'skipped' ? 'Skipped' : requirementStateLabel(r, lookupEvidenceDepth === 'fast'),
        complete: r.state === 'complete' || r.state === 'not_found',
      };
    }
    const facts:Reading[]=keyFacts.map(f=>{
      const checked=displayKeyFact(f).checked;
      return {...base,field:f.id === 'registration.nameservers' ? 'Registration nameservers' : f.label,
        id:f.id,source:lookupKeyFactProvenance(f),time:checked?.datetime??null,
        href:'#overview',value:f.value||displayKeyFact(f).value,state:f.sourceState,
        limited:!checked || f.complete!==true || !f.value || !!f.registrarAmbiguous,
        note:[f.sourceState==='not_collected'?'Not collected':'',!f.value?'No retained value':'',f.registrarAmbiguous?'Ambiguous registrar':''].filter(Boolean).join(' · ')};
    });
    for(const f of checkpointFacts) {
      if(!f.value || facts.some(r=>r.id===f.field) || f.webObservationMode==='selected_url')continue;
      facts.push({...base,field:f.field === 'dns.nameservers' ? 'DNS nameservers' : f.label,
        id:f.field,source:f.source,time:f.observedAt,value:f.value,state:f.sourceState,
        href:f.category==='registration'||f.category==='disclosure'?'#registry':f.category==='network'?'#network':f.category==='page_identity'?'#evidence-page':'#evidence-'+f.category,
        limited:!f.observedAt||f.completeness!=='complete'||!!f.truncated,
        note:[f.sourceState,f.completeness,f.truncated?'Truncated':'',f.observationHostname,...f.limitations].filter(Boolean).join(' · ')});
    }
    const issues:Reading[]=[];
    const issue=(field:string,value:string,href:string,source:string,note='')=>issues.push({...base,field,value,href,source,note,time:null,state:'Review',limited:true,id:'issue-'+issues.length});
    for(const d of lookupClaimReadiness.disagreements) issue('Disagreement',d.field,'#registry',d.id.startsWith('whois-')?'Registry RDAP · WHOIS':'Registry RDAP · Registrar RDAP');
    for(const item of lookupSummary.signals)if(item.tone!=='neutral')issue('Triage',item.label,'#assessment','Lookup summary',item.detail??'');
    const checksById = new Map(glance.items.map(item => [item.factId,item]));
    for (const group of glance.groups){
      for(const id of group.contributingFactIds){
        const item=checksById.get(id);
        if (!item) continue;
        coverage[item.label] = { label: item.statePresentation.label, complete: group.id === 'complete' };
        if(group.id!=='complete')issue(item.statePresentation.label,item.label,'#checks','Source checks',[item.detail,...item.limitations].join(' · '));
      }
    }
    for(const q of lookupQuestionsNeedingEvidence(lookupClaimReadiness))issue('Open question',q.question,q.requirements[0]?.href||'#checks','Readiness',q.requirements.map(r=>r.label+': '+requirementStateLabel(r)).join('; '));
    return {id:lookupIdentity(response),subject,depth:lookupEvidenceDepth,time:lookupObservedAt,coverage,facts,issues};
  });
  function captureReading(){
    return {requestedSource,summaryMode,topic,showReport,selected:[...selectedFacts],
      sections:[...session.observation.expandedSections],y:scrollY,generation:captureConsoleReferenceScope().generation};
  }
  function captureReader(){
    return {...lookupSession.snapshot(), query:session.observation.target,lookupMode:lookupEvidenceDepth,error:'',reading:captureReading()};
  }
  async function jumpToReading(id:string,href:string){
    stopRestore?.();
    if(href==='#overview'){
      if(resultView!=='overview'||summaryMode!=='facts')await switchView('#overview');
      await tick();
      await factFields?.focusFact(id);
    }else if(href==='#assessment'||href==='#checks')await switchView('#overview',href.slice(1));
    else await sectionNavigation.navigate(href);
  }
  function preserveWork(){
    if(desk.current?.report.id===report?.id && desk.current && !lookupSetupOpen)rememberReading(desk.current);
  }
  // A launch link describes the original request. Never put a replacement
  // subject into the address bar, or let the old link override a kept result.
  function clearLaunch(hash = '') {
    const href = '/lookup' + (hash.startsWith('#') ? hash : '');
    return goto(href, { shallow: true, replace: true, reset: false, state: page.state });
  }
  async function restoreWork(entry:PinnedLookup){
    if(!entry.state.reading || entry.state.reading.generation!==captureConsoleReferenceScope().generation)return;
    preserveWork();
    lookupSession.invalidateInput();
    stopRestore?.();
    historyViews.reset();
    await clearLaunch(entry.state.reading.requestedSource || '#overview');
    if (!pageLifecycle.active || entry.state.reading.generation !== captureConsoleReferenceScope().generation) return;
    lookupSession.clearCompleted();
    lookupSession.restore(entry.state,session.preferredTask,new URL('/lookup',location.origin));
    lookupSetupOpen=false;
    selectedTool='';
    shelf=null;
    applyReading(entry.state.reading);
    await tick();
    const revision=lookupRequestController.revision;
    await Promise.all([refreshCase(revision),watchlistWorkspace.refresh(revision)]);
  }
  $effect(()=>{
    const active=report;
    if(!active)return;
    const reader={report:active,capture:captureReader,jump:jumpToReading,
      selection:()=>active.facts.filter(item=>selectedFacts.includes(item.id)),remove:toggleShelfFact};
    untrack(()=>{
      desk.current=reader;
      if(desk.lookupId!==active.id){
        desk.lookupId=active.id;
        trace('Lookup · '+active.subject,'/lookup',active.id);
      }
    });
    return ()=>{if(desk.current?.report.id===active.id)desk.current=null};
  });
  let departure: NonNullable<ReturnType<typeof readLookupWorkflowState>>['reading'];
  let restoring = false;
  let stopRestore: (()=>void) | undefined;
  beforeNavigate(({to}) => {
    if (!session.observation.response || selectedTool || to?.url.pathname === '/lookup') return;
    preserveWork();
    departure = {
      requestedSource, summaryMode, topic, showReport, selected: [...selectedFacts],
      sections: [...session.observation.expandedSections], y: scrollY,
      generation: captureConsoleReferenceScope().generation,
    };
    rememberPlace({ section: resultSectionLinks().find(s=>s.href==='#'+resultView)?.label ?? 'Results', label: 'Lookup · ' + show(session.observation.response.inputHostname || session.observation.response.registrableDomain || session.observation.response.query), href: '/lookup', y: scrollY });
  });

  function applyReading(saved:NonNullable<typeof departure>){
      restoring = true;
      presentedResponse = session.observation.response;
      ({ requestedSource, topic, showReport, summaryMode } = saved);
      session.observation.expandedSections = saved.sections;
      for (const section of saved.sections) preloadLookupSection(section);
      if (saved.selected.length) shelf = {facts:keyFacts,ids:saved.selected};
      void tick().then(() => {
        if (!pageLifecycle.active) return;
        stopRestore = restorePosition(saved.y, document.getElementById('result'));
        requestAnimationFrame(() => restoring = false);
      });
  }
  const pageLifecycle = new LookupPageLifecycle({
    session: lookupSession,
    restore: () => ({
      saved: readLookupWorkflowState(),
      task: readLookupPresentation(localStorage).task,
    }),
    retain: state => writeLookupWorkflowState(departure && state.result ? {...state, reading: departure} : state),
    request: lookupRequestController,
    savedWorkspaces: [lookupCaseWorkspace, watchlistWorkspace],
    createAnchor: () => new LookupAnchorController(),
    refreshProfile: refreshProfileContext,
    refreshSaved: async (revision) => {
      await Promise.all([refreshCase(revision), watchlistWorkspace.refresh(revision)]);
    },
    navigateHash: () => {
      // Traversal already has a section, subview and reading position.
      if (!restoring && page.shallow?.url.hash !== window.location.hash && window.location.hash !== requestedSource) navigateToCurrentLookupHash();
    },
  });
  onMount(() => {
    const unmount = pageLifecycle.mount(new URL(page.url.href),window);
    desk.resume = restoreWork;
    desk.focusLookup = editTarget;
    const saved = readLookupWorkflowState()?.reading;
    if (saved && session.observation.response && saved.generation === captureConsoleReferenceScope().generation
      && (!page.url.hash || page.url.hash === saved.requestedSource) && !page.url.searchParams.has('tool')) {
      applyReading(saved);
    }
    window.addEventListener('popstate', historyViews.back);
    return () => {
      stopRestore?.();
      if (desk.resume === restoreWork) desk.resume = null;
      if (desk.focusLookup === editTarget) desk.focusLookup = null;
      window.removeEventListener('popstate', historyViews.back);
      historyViews.reset();
      unmount();
    };
  });

  function websiteSnapshotInput() {
    const observedAt = lookupAnalysis.websiteObservedAt;
    if (!observedAt) throw new Error('A website observation time is required to save a snapshot.');
    const now = new Date().toISOString();
    return buildLookupWebsiteSnapshot({
      id: crypto.randomUUID
        ? crypto.randomUUID()
        : `website-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      domain: observationHostname ?? caseDomain,
      observedAt,
      ...(availability.webObservationMode === 'selected_url'
        ? { webObservationMode: 'selected_url' as const }
        : {}),
      savedAt: now,
      lookupEvidenceDepth,
      technologyProfile,
      securityPosture,
      tlsEvidence,
      baseline: observedPageBaseline,
      pageIdentity,
      technologyFindings: pageDisplay.technologyFindings,
      securityPostureFindings: pageDisplay.securityPostureFindings,
      diagnostics: {
        ...diagnostics,
        dns: { status: dnsEvidence.status ?? null, complete: serviceDependencyReview?.complete === true, truncated: dnsEvidence.truncated ?? null },
        http: { status: httpEvidence.status ?? null, complete: httpEvidence.complete === true, truncated: httpEvidence.truncated ?? null },
      },
      dependencies: serviceDependencyReview?.dependencies ?? [],
    });
  }
  function downloadEvidence() {
    const status = exportLookupEvidence(session.observation.response, lookupEvidenceProjection);
    if (status !== null) session.observation.exportStatus = status;
  }
  function downloadReadableReport(includeAttribution = true) {
    const status = exportLookupReadableReport(
      session.observation.response,
      lookupEvidenceProjection,
      {
        generatedAt: lookupExportTime(),
        risk,
        decisionFacts: lookupDecisionFacts,
        applicationVersion: __WHOISLEUTH_VERSION__,
        includeAttribution,
      },
    );
    if (status !== null) session.observation.exportStatus = status;
  }
  function downloadInvestigationBrief() {
    if (session.observation.response) exportLookupInvestigationBrief(lookupInvestigationBrief);
  }
  async function downloadClaimPassport(claimId: LookupClaimId): Promise<string> {
    if (!session.observation.response)
      throw new Error('Run a Lookup before exporting a claim passport.');
    return exportLookupClaimPassport({
      generatedAt: lookupExportTime(),
      readiness: lookupClaimReadiness,
      claimId,
      targetType: session.observation.response.type,
      target: session.observation.response.query,
      lookupDepth: lookupEvidenceDepth,
      observedAt: lookupObservedAt,
      evidenceObservedAtById,
      riskModelVersion: risk?.modelVersion,
      applicationVersion: __WHOISLEUTH_VERSION__,
    });
  }
  async function copyDraft(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      session.observation.draftStatus = `Copied ${label} to the clipboard.`;
    } catch {
      session.observation.draftStatus =
        'Clipboard access was unavailable. Use the email draft link instead.';
    }
  }
  function resultSectionLinks() {
    return buildLookupResultSectionLinks({
      hasWebEvidence,
      domainResult: session.observation.response?.type === 'domain',
      hasExternalIntelligence: threatIntelligenceProviders.length > 0 || threatIntelligenceWithheld.length > 0,
      hasCaseSection,
      task: session.task,
    });
  }
  const lookupCollection = new LookupCollectionWorkflow(lookupSession, lookupRequestController, {
    context: () => ({
      disabled: lookupDisabled,
      tooLarge: parsedInput.tooLarge,
      entries: lookupEntries,
      preferredCase: caseRecord,
      capabilities: {
        externalIntelligenceSupported,
        malwareHostIntelligenceSupported,
        malwareIocIntelligenceSupported,
        websiteObservationSupported,
        securityTxtEligible,
      },
    }),
    active: () => pageLifecycle.active,
    saveHandoff: saveCandidateHandoff,
    navigate: goto,
    stopReveal: () => pageLifecycle.anchor?.stop(),
    captureReveal: () => pageLifecycle.anchor?.captureRevealIntent(),
    refreshProfile: refreshProfileContext,
    refreshCase,
    refreshWatchlist: (revision) => watchlistWorkspace.refresh(revision),
    retainCase: () => caseActions.open(),
    rendered: () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    reveal: (refreshCaseEvidence) => {
      if (refreshCaseEvidence) void sectionNavigation.navigate('#case-response');
      else if (window.location.hash && lookupEvidenceFamilyForHref(window.location.hash))
        navigateToCurrentLookupHash();
      else
        document.querySelector('#result')?.scrollIntoView({ behavior: 'instant', block: 'start' });
    },
  });
  const runLookup = (options: Readonly<{ refreshCaseEvidence?: boolean }> = {}) =>{
    preserveWork();
    const { searchParams } = page.url;
    if ((searchParams.has('q') && searchParams.get('q') !== session.request.query.trim())
      || (searchParams.has('depth') && searchParams.get('depth') !== session.request.lookupMode)) {
      void clearLaunch();
    }
    return lookupCollection.run(options);
  };
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    await runLookup();
  }
</script>

<svelte:window bind:innerWidth={viewportWidth} />
<svelte:head><title>Lookup · WHOISleuth</title></svelte:head>
<PageHeading eyebrow="Investigate" title="Lookup" guide={selectedTool==='.replay'?'replay':selectedTool?'intake':'casework'} />
<div class="desk-input">
{#if page.state.returnToBulkResults && readBulkWorkflowState()?.results.length}
  <p class="bulk-return"><a href="/bulk#bulk-results-title">Back to Bulk results</a></p>
{/if}
{#if invalidCaseReference}<p class="local-context-status" role="status"
    >The Case reference is invalid. No Case was selected.</p
  >{/if}

  <div class="input-tabs workspace-view-nav section-strip" {@attach sectionStrip} role="group" aria-label="Lookup tools">
  {#each inputTools as tool}
    <button type="button" disabled={session.loading} aria-pressed={selectedTool===tool.target}
      onclick={()=>selectTool(tool.target)}>{tool.label}</button>
  {/each}
</div>
<div class="query-desk" hidden={!!selectedTool}>
<LookupForm
  bind:query={session.request.query}
  task={session.task}
  bind:lookupMode={session.request.lookupMode}
  bind:collectSelectedUrl={session.collectSelectedUrl}
  loading={session.loading}
  loadingElapsedMs={session.loadingElapsedMs}
  sourceProgress={session.sourceProgress}
  loadingDeadlineMs={LOOKUP_CLIENT_TIMEOUT_MS}
  entryCount={lookupEntries.length}
  duplicateCount={parsedInput.duplicates}
  inputTooLarge={parsedInput.tooLarge}
  inputError={parsedInput.error ?? ''}
  {lookupDisabled}
  {lookupLimitations}
  targetType={lookupTargetType(lookupEntries)}
  capabilityFeatures={capabilityReport?.()?.features ?? null}
  {externalIntelligenceSupported}
  {malwareHostIntelligenceSupported}
  {malwareIocIntelligenceSupported}
  {websiteObservationSupported}
  {securityTxtEligible}
  bind:includeExternalIntelligence={session.request.includeExternalIntelligence}
  bind:includeMalwareHostIntelligence={session.request.includeMalwareHostIntelligence}
  bind:includeMalwareIocIntelligence={session.request.includeMalwareIocIntelligence}
  bind:includeSecurityTxt={session.request.includeSecurityTxt}
  error={session.error}
  onsubmit={submit}
  oncancel={cancelLookup}
  onquerychange={handleLookupQueryChange}
  collapsible={lookupResultShown}
  bind:setupOpen={lookupSetupOpen}
>
  {#snippet guidance()}
    <LookupTaskGuidance
      task={session.task}
      lookupMode={session.request.lookupMode}
      ontask={setTaskView}
      onmode={(mode) => {
        session.request.lookupMode = mode;
        invalidateLookupForInputChange();
        lookupSession.clearCompleted();
      }}
    />
  {/snippet}
</LookupForm>
<div hidden={!session.request.query.trim() || (lookupResultShown && !lookupSetupOpen)}><LookupSavedContextPreview query={session.request.query} /></div>
</div>
<div id="lookup-setup-extras" bind:this={reviewTools} hidden={!selectedTool}>

<LookupMaterialIntake
  disabled={session.loading}
  onselect={async (target) => {
    await selectTool('');
    session.request.query = target;
    session.collectSelectedUrl = false;
    handleLookupQueryChange(target);
    await tick();
    document.getElementById('query')?.focus();
  }}
/>

<PaymentChangeReview disabled={session.loading} />
</div>
</div>

{#if profileContextLimitation}<p class="local-context-status" role="status"
    >{profileContextLimitation}</p
  >{/if}

{#if session.loading && !session.observation.response}
  <LookupResultSkeleton />
{/if}

{#if session.observation.response}
  {const subject = $derived(show(session.observation.response.inputHostname || session.observation.response.registrableDomain || session.observation.response.query))}
  <section class="result-root" hidden={!!selectedTool} id="result" aria-labelledby="lookup-result-title" {@attach evidenceLinkNavigation}>
    <LookupResultHeader
      title={subject}
      state={show(availability.state)}
      isSubdomain={Boolean(session.observation.response.isSubdomain)}
      registrableDomain={show(session.observation.response.registrableDomain)}
      inputHostname={show(session.observation.response.inputHostname)}
      {observationHostname}
      finalHost={observedDestinationHostname(httpEvidence.finalUrl)}
      selectedUrl={availability.webObservationMode === 'selected_url'}
      observedAt={lookupObservedAt}
      depth={lookupEvidenceDepth}
      caseHref={caseDomain
        ? caseRecord
          ? caseWorkspaceHref(caseRecord.id)
          : '#case-response'
        : null}
      caseLabel={caseRecord
        ? 'Open saved Case'
        : caseState.sourceState === 'ready'
          ? 'Keep in Case'
          : 'Case context'}
      onCaseOpen={preserveLookupReturn}
      onExport={downloadEvidence}
      onReportExport={downloadReadableReport}
      onBriefExport={downloadInvestigationBrief}
    />
    {#if session.observation.exportStatus || lookupEvidenceProjection.error}<p
        class={['local-context-status', { 'portable-evidence-status': Boolean(lookupEvidenceProjection.error) }]}
        role="status"
        aria-atomic="true">{session.observation.exportStatus || lookupEvidenceProjection.error}</p
      >{/if}

    {#if clockNotes.length}
      <details class="local-context-status">
        <summary>Observation time limits ({clockNotes.length})</summary>
        <ul>
          {#each clockNotes as note (note)}<li>{note}</li>{/each}
        </ul>
      </details>
    {/if}
    <div class="report-mode" role="group" aria-label="Reading layout">
      <button type="button" onclick={() => editTarget()}>Edit target</button>
      {#if report && desk.current}
          <button type="button" class="wide-action" data-console-action="work" onclick={()=>{if(desk.current && pinCurrent(desk.current))panel('Work')}}>{desk.work.some(r=>r.id===report?.id)?'Working set':'Keep result'}</button>
          <button type="button" class="wide-action" data-console-action="find-evidence" onclick={()=>panel('Find')}>Find evidence</button>
          <button type="button" class="wide-action" data-console-action="queue" onclick={()=>panel('Exceptions')}>Review queue ({report.issues?.length})</button>
        {/if}
        <ResourceLink topic={resultGuide} />
      <button type="button" onclick={()=>{
        void switchView('#overview', 'facts', !showReport);
      }}>{showReport?'One section':'Full report'}</button>
    </div>

    {#if showReport}
      <div class="document-tools">
        <h3>Contents</h3>
        <button type="button" class="btn" onclick={() => window.print()}>Print report</button>
      </div>
      <ol class="print-index">{#each resultSectionLinks() as item}<li>{item.label}</li>{/each}</ol>
    {/if}
    <div class={['reading-grid',{focusReading:!showReport,'single-line':!study.wrap}]}>
    <LocalSectionNav
      label="Result sections"
      {subject}
      {coverage}
      bind:height={resultNavHeight}
      links={resultSectionLinks()}
      trackCurrent
      current={showReport ? undefined : '#' + resultView}
      onnavigate={href => {
        if (showReport) void sectionNavigation.navigate(href);
        else if (href !== '#' + resultView || summaryMode !== 'facts' || topic) void switchView(href);
          else if (href === '#overview') document.getElementById('result')?.scrollIntoView({block:'start',behavior:'instant'});
      }}
      action={currentQuestionOrigin ? questionReturn : undefined}
      shelf={navigationShelf}
    />

    {#snippet navigationShelf()}{#if !headingShelf}{@render comparisonShelf()}{/if}{/snippet}
    {#snippet comparisonShelf()}
      {#if selectedFacts.length}
        <LookupFactShelf bind:this={factShelf} items={keyFacts.filter(fact => selectedFacts.includes(fact.id))}
          clear={clearShelf} remove={toggleShelfFact}
          jump={async id => { pageLifecycle.anchor?.stop(); replaceLookupHash('#overview'); summaryMode='facts'; await tick(); void factFields?.focusFact(id, true); }} />
      {/if}
    {/snippet}

    {#snippet questionReturn()}
      <button type="button" class="btn small question-return" aria-label="Back to question"
        aria-describedby="lookup-question-return-context" bind:this={questionReturnButton} onclick={returnToQuestion}>
        Back to question
        <small id="lookup-question-return-context">
          {#if observationHostname}Service: {observationHostname}
          {:else if session.observation.response?.registrableDomain}Registration: {session.observation.response.registrableDomain}
          {:else}Scope not recorded{/if}
          · Result time: <EvidenceTimestamp value={lookupObservedAt} copyable={false} unavailable="Not recorded" />
        </small>
      </button>
    {/snippet}

    {#snippet overviewSection()}
      <LookupEvidenceSection id="overview" title="Overview" family="overview">
        {#if !showReport && summaryMode!=='facts'}
          <div class="summary-title">
            <button class="text-link" type="button" onclick={()=>openSummary('facts')}>Back to key facts</button>
            <h4>{summaryMode==='checks'?'Checks and next steps':summaryMode==='assessment'?'Triage':summaryMode==='handoff'?'Evidence readiness':'Terms'}</h4>
          </div>
        {/if}
        <div hidden={!showReport && !['facts','checks'].includes(summaryMode)}>
        <LookupAtAGlance reviewDeep={()=>void editTarget(true)} fast={lookupEvidenceDepth === 'fast'}
          compact={!showReport && summaryMode==='facts'}
          reviewActions={lookupReviewActionModel}
          {glance}
          signals={lookupSummary.signals}
          readiness={lookupClaimReadiness}
          omittedComparisons={lookupAnalysis.lookupDecisionSupport.omittedCounts}
        />

        </div>
        <div hidden={!showReport && summaryMode!=='facts'}>
        <LookupKeyFacts shelf={headingShelf ? comparisonShelf : undefined} {subject} web={hasWebEvidence} fast={lookupEvidenceDepth==='fast'} full={showReport} bind:this={factFields} facts={keyFacts} questions={keyFactQuestions} selected={selectedFacts} toggle={toggleShelfFact}
          returnToShelf={id => void factShelf?.reviewAt(id)} />
        {#if !showReport}
          <div class="followups" role="group" aria-label="Next steps">
            <button class="text-link" type="button" onclick={()=>openSummary('checks')}>Review checks and questions</button>
            {#if availability.applicable!==false}<button class="text-link" type="button" onclick={()=>openSummary('assessment')}>{session.task==='acquisition'?'Risk and opportunity':'Risk factors'}</button>{/if}
            <button class="text-link" type="button" onclick={()=>openSummary('handoff')}>Prepare a handoff</button>
            <button class="text-link" type="button" onclick={()=>openSummary('terms')}>Explain terms</button>
          </div>
        {/if}
        </div>
        <div hidden={!showReport && summaryMode!=='terms'}>
        <FieldGuide expanded={!showReport && summaryMode==='terms'} terms={['RDAP', 'Registrar', 'Registry', 'DNS', 'TLS certificate']} />

        </div>
        <div hidden={!showReport && summaryMode!=='assessment'}>
        {#if availability.applicable !== false}
          <LookupAssessment
            detail={show(availability.detail || availabilityStatusDisplay(availability.state).label)}
            confidence={show(availability.confidence)}
            {risk}
            {riskSensitivity}
            {opportunity}
            signals={[...lookupSummary.signals]}
            trusted={String(profileSignals.trusted || '')}
            task={session.task}
          />
        {/if}

        </div>
        <div hidden={!showReport && summaryMode!=='handoff'} class="handoff-view">
        <details class="detailed-assessment" bind:open={session.observation.assessmentOpen}>
          <summary>
            <span class="assessment-summary-copy"
              ><strong>Assessment detail</strong><small
                >Evidence Readiness and portable hand-off{session.task === 'acquisition'
                  ? ', with acquisition review'
                  : ''}</small
              ></span
            >
            <span class="assessment-toggle"
              ><DisclosureToggleIcon expanded={session.observation.assessmentOpen} />{session.observation.assessmentOpen ? 'Close assessment' : 'Open assessment'}</span
            >
          </summary>
          <div class="detailed-assessment-body">
            <DeferredSurface
              load={() => import('#lib/components/LookupClaimReadiness.svelte')}
              loadingLabel="Loading Evidence Readiness review…"
              unavailableLabel="Evidence Readiness review could not be loaded."
              placeholder="panel"
              props={{
                readiness: lookupClaimReadiness,
                reviewActions: lookupReviewActionModel,
                onpassport: downloadClaimPassport,
              }}
            />

            {#if lookupEvidenceDocument}
              <DeferredSurface
                load={() => import('#lib/components/LookupInvestigationCapsule.svelte')}
                loadingLabel="Loading portable investigation hand-off…"
                unavailableLabel="The portable investigation hand-off could not be loaded."
                placeholder="panel"
                props={{
                  applicationVersion: __WHOISLEUTH_VERSION__,
                  getExportTime: lookupExportTime,
                  lookupEvidence: lookupEvidenceDocument,
                  brief: lookupInvestigationBrief,
                  graph: lookupAssetGraph,
                  caseRecord: caseRecord,
                }}
              />
            {/if}

            {#if session.observation.response?.type === 'domain' && session.task === 'acquisition' && acquisitionDueDiligence}
              <DeferredSurface
                load={() => import('#lib/components/LookupAcquisitionDueDiligence.svelte')}
                loadingLabel="Loading acquisition due-diligence review…"
                unavailableLabel="Acquisition due-diligence review could not be loaded."
                placeholder="workspace"
                props={{
                  review: acquisitionDueDiligence,
                  getExportTime: lookupExportTime,
                  target: caseDomain,
                  observedAt: lookupObservedAt,
                }}
              />
            {/if}
          </div>
        </details>
        </div>
      </LookupEvidenceSection>
    {/snippet}

    {#snippet webSection()}
      {#if hasWebEvidence}
        <LookupWebEvidenceSection bind:readingTopic={topic} full={showReport} target={requestedSource}
          result={session.observation.response}
          getExportTime={lookupExportTime}
          view={lookupView}
          surfaces={webSurfaces}
          {missingSource}
          analysis={lookupAnalysis}
          {serviceDependencyReview}
          {profile}
          loading={session.loading}
          expanded={sectionNavigation.visible('web-evidence')}
          serviceDependencyScope={session.observation.serviceScope}
          serviceDependencyFalsePositives={session.observation.serviceFalsePositives}
          buildSnapshot={websiteSnapshotInput}
          onpreload={() => preloadLookupSection('web-evidence')}
          onshow={() => void sectionNavigation.navigate('#web-evidence')}
          onhide={() => void sectionNavigation.navigate('#web-evidence', false)}
          onready={restoreDeferredLookupTarget}
          setServiceDependencyScope={(value) => (session.observation.serviceScope = value)}
          setServiceDependencyFalsePositives={(value) =>
            (session.observation.serviceFalsePositives = value)}
          {sourceCheckpoint}
        />
      {/if}
    {/snippet}

    {#snippet sourceCheckpoint(category: CheckpointFact['category'], label: string)}
      {const facts = $derived(checkpointFacts.filter((fact) => fact.category === category))}
      {#if session.observation.response?.type === 'domain' && (facts.some(fact => fact.value !== null) || registrationScopeNotices(facts).length)}
        {#key session.observation.response}
          <DeferredSurface
            load={() => import('#lib/components/LookupSourceCheckpoint.svelte')}
            loadingLabel="Loading Case pin controls…"
            unavailableLabel="The Case pin controls could not be loaded."
            props={{
              label, facts, record: caseRecord, ready: caseState.sourceState === 'ready', busy: caseState.busy,
              status: caseState.status, selectionNotice: caseState.selectionNotice, oncreate: caseActions.open, onsave: caseActions.saveCheckpoint,
            }}
          />
        {/key}
      {/if}
    {/snippet}

    {#snippet registrySection()}
      <LookupRegistrySection bind:readingTopic={topic} full={showReport}
        view={lookupView}
        analysis={lookupAnalysis}
        getExportTime={lookupExportTime}
        surfaces={sectionSurfaces.registry}
        controls={sectionNavigation.controls('registry')}
        target={session.observation.target}
        resultType={session.observation.response?.type ?? ''}
        caseId={caseRecord?.id ?? ''}
        registrarFact={keyFacts.find(fact => fact.id === 'registration.registrar')}
        {sourceCheckpoint}
      />
    {/snippet}

    {#snippet relationshipsSection()}
      <LookupRelationshipsSection
        analysis={lookupAnalysis}
        surfaces={sectionSurfaces['relationships-history']}
        controls={sectionNavigation.controls('relationships-history')}
        resultType={session.observation.response?.type ?? ''}
        registrationHistory={session.observation.response?.type === 'domain' && session.observation.response.registrableDomain
          ? { domain: session.observation.response.registrableDomain, creation: registrationCreation, observations: registrationObservations }
          : null}
        bind:visualView={session.visualView}
      />
    {/snippet}

    {#snippet sourceQualitySection()}
      <LookupSourceQualitySection bind:readingTopic={topic} full={showReport}
        view={lookupView}
        analysis={lookupAnalysis}
        surfaces={sectionSurfaces['source-quality']}
        controls={sectionNavigation.controls('source-quality')}
        original={session.observation.response}
        refreshLedger={session.observation.refreshLedger}
        onrefreshchange={(value) => (session.observation.refreshLedger = value)}
        caseTarget={{
          record: caseRecord,
          ready: caseState.sourceState === 'ready',
          busy: caseState.busy,
          status: caseState.status,
          selectionNotice: caseState.selectionNotice,
          oncreate: caseActions.open,
          onsave: caseActions.saveRefreshedCheckpoint,
        }}
        onpolicychange={setFreshnessPolicy}
      />
    {/snippet}

    {#snippet caseSection()}
      {#if sectionSurfaces['case-response'].workspace.visible}
        <LookupEvidenceSection id="case-response" title="Case and response" family="analyst">
          <LookupFamilySummary
            label="Case and response"
            description="Save reviewed evidence, keep analyst assertions separate, and prepare human-reviewed response routes without sending anything automatically."
            metrics={[
              caseState.sourceState === 'ready'
                ? caseRecord
                  ? 'Case saved'
                  : 'No case saved'
                : caseState.sourceState === 'loading'
                  ? 'Case loading'
                  : 'Case unavailable',
              `${abuseRecipientResolution.recipients.length} published ${abuseRecipientResolution.recipients.length === 1 ? 'route' : 'routes'}`,
            ]}
            expanded={sectionNavigation.visible('case-response')}
            onpreload={() => preloadLookupSection('case-response')}
            onshow={() => void sectionNavigation.navigate('#case-response')}
            onhide={() => void sectionNavigation.navigate('#case-response', false)}
          />
          {#if sectionNavigation.visible('case-response')}
            <DeferredSurface
              load={sectionSurfaces['case-response'].workspace.load}
              loadingLabel="Loading Case and response workspace…"
              unavailableLabel="The Case and response workspace could not be loaded."
              onready={restoreDeferredLookupTarget}
              props={{
                observation: {
                  domain: caseDomain,
                  lookupTarget: caseObservationTarget,
                  lookupDepth: lookupEvidenceDepth,
                  task: session.task,
                  incidentUrl: session.observation.incidentUrl,
                  selectedUrlCollected: availability.webObservationMode === 'selected_url',
                  checkpointFacts,
                },
                caseState,
                actions: caseActions,
                watchlist: {
                  state: watchlistState,
                  setName: (value: string) => watchlistWorkspace.setName(value),
                  save: () => watchlistWorkspace.save(),
                },
                reporting: {
                  outreach,
                  recipientResolution: abuseRecipientResolution,
                  resellers: lookupAnalysis.resellers,
                  draftStatus: session.observation.draftStatus,
                  copyDraft,
                },
                oncaseopen: preserveLookupReturn,
                retryCaseRead: () => refreshCase(),
                recheckCase: recheckLookupCase,
              }}
            />
            {#if caseRecord && checkpointFacts.length && session.task === 'acquisition'}
              <DeferredSurface
                load={() => import('#lib/components/LookupEvidenceCheckpoint.svelte')}
                loadingLabel="Loading the evidence checkpoint…"
                unavailableLabel="The evidence checkpoint could not be loaded."
                props={{ facts: checkpointFacts, pins: caseRecord.evidencePins, onsave: caseActions.saveCheckpoint, actionBusy: caseState.busy }}
              />
            {/if}
          {/if}
        </LookupEvidenceSection>
      {/if}
    {/snippet}

    {#snippet advancedSection()}
      <LookupEvidenceSection id="advanced-evidence" title="Advanced evidence" family="raw">
        <LookupFamilySummary
          label="Advanced evidence"
          description="Open optional external intelligence and the full validated lookup response only when the investigation requires their additional detail."
          metrics={[
            `${threatIntelligenceProviders.length} external provider result${threatIntelligenceProviders.length === 1 ? '' : 's'}`,
            ...(threatIntelligenceWithheld.length ? [withheldProviderCount ? `${withheldProviderCount} provider record${withheldProviderCount === 1 ? '' : 's'} withheld` : 'External data withheld'] : []),
            'Full response available',
          ]}
          expanded={sectionNavigation.visible('advanced-evidence')}
          onpreload={() => preloadLookupSection('advanced-evidence')}
          onshow={() => void sectionNavigation.navigate('#advanced-evidence')}
          onhide={() => void sectionNavigation.navigate('#advanced-evidence', false)}
        />
        {#if sectionNavigation.visible('advanced-evidence')}
          {#if sectionSurfaces['advanced-evidence'].intelligence.visible}
            <section
              class="advanced-block"
              id="external-intelligence"
              aria-labelledby="external-intelligence-title"
            >
              <h4 id="external-intelligence-title">External intelligence</h4>
              <DeferredSurface
                load={sectionSurfaces['advanced-evidence'].intelligence.load}
                loadingLabel="Loading external-intelligence evidence…"
                unavailableLabel="External-intelligence evidence could not be loaded."
                onready={restoreDeferredLookupTarget}
                props={{
                  providers: threatIntelligenceProviders,
                  withheld: threatIntelligenceWithheld,
                  riskContext: externalRiskContext,
                  riskModelVersion: risk?.modelVersion ?? null,
                  showValue: show,
                  formatDate,
                }}
              />
            </section>
          {/if}
          <section class="advanced-block" id="raw-data" aria-labelledby="raw-data-title">
            <h4 id="raw-data-title">Validated lookup response</h4>
            <EvidenceReader title="raw-data-title" text={validatedResponseJson} />
          </section>
        {/if}
      </LookupEvidenceSection>
    {/snippet}

    {#snippet missingSource()}
      {#if missingObservation}
        <section class="missing-source card" id={missingObservation.href.slice(1)} aria-labelledby="missing-observation-title">
          <h4 id="missing-observation-title">
            {#if missingObservation.omitted}
              {missingObservation.label} · Not requested
            {:else if missingObservation.requirement}
              {missingObservation.requirement.label} · {requirementStateLabel(missingObservation.requirement)}
            {:else}
              {missingObservation.label} · Details unavailable
            {/if}
          </h4>
          {#if missingObservation.omitted}
            <p>Fast Lookup omits this check. Review the target before running a Deep lookup.</p>
            <button class="btn" type="button" onclick={() => editTarget(true)}>Review Deep lookup options</button>
          {:else}
            <p>No detailed record is available for this source.</p>
          {/if}
        </section>
      {/if}
    {/snippet}

    <div class="evidence-sections" style:--index-height={resultNavHeight ? resultNavHeight + 'px' : undefined}>
      {#each resultSectionLinks() as section (section.href)}
        <div hidden={!showReport && section.href!=='#'+resultView} class="view-panel">
        {#if section.href === '#overview'}
          {@render overviewSection()}
          {#if !hasWebEvidence}{@render missingSource()}{/if}
        {:else if section.href === '#registry'}
          {@render registrySection()}
        {:else if section.href === '#web-evidence'}
          {@render webSection()}
        {:else if section.href === '#relationships-history'}
          {@render relationshipsSection()}
        {:else if section.href === '#source-quality'}
          {@render sourceQualitySection()}
        {:else if section.href === '#case-response'}
          {@render caseSection()}
        {:else if section.href === '#advanced-evidence'}
          {@render advancedSection()}
        {/if}
        </div>
      {/each}
    </div>
    </div>
  </section>
{/if}

<style>
  .missing-source button {margin-top:10px}

  .followups,.summary-title{display:flex;align-items:center;gap:6px 24px;flex-wrap:wrap;padding-top:.6rem}
  .followups{border-top:1px solid var(--border)}
  .followups button,.summary-title button{min-height:42px;font-weight:490;font-size:.9rem}
  .summary-title h4{margin:0}
  .focusReading .handoff-view .detailed-assessment>summary{display:none}
  .view-panel[hidden]{display:none}
  .view-panel:not([hidden]){display:contents}
  .desk-input,.query-desk,#lookup-setup-extras{min-width:0}
  .input-tabs{margin:0 0 12px}
  .report-mode button{color:var(--interface-accent);border:1px solid transparent;background:transparent;min-height:40px;font:560 var(--text-sm)/1.45 var(--font-sans);padding:0 10px;border-radius:var(--radius-sm)}
  .report-mode button:hover{text-decoration:underline;text-underline-offset:3px}
  .report-mode{display:flex;align-items:center;justify-content:space-between;gap:4px 8px;flex-wrap:wrap}
  .report-mode button{font-size:.85rem;padding:0}
  @media(max-width:740px){
    .input-tabs{gap:0 4px;margin:4px 0 14px}
    .input-tabs button{padding-inline:8px}
  }
  .bulk-return ~ .query-desk :global(#query) { scroll-margin-top:calc(var(--console-toolbar-height) + 15rem); }
  .bulk-return a { display: inline-flex; align-items: center; min-height: 44px; }
  .result-root {
    container: lookup / inline-size;
    min-width: 0;
    overflow-x: clip;
    overflow-clip-margin: 3px;
    scroll-margin-top: var(--console-toolbar-height, 64px);
  }
  .missing-source {
    scroll-margin-top:calc(var(--console-toolbar-height) + var(--result-nav-height,60px) + 16px);
    margin-block:var(--space-3);
    padding:var(--card-pad);
  }
  .missing-source h4 { margin:0; font-size:var(--text-md); }
  .missing-source p { margin:var(--space-2) 0 0; max-width:65ch; font-size:var(--text-sm); }
  .result-root { overflow-anchor: none; }
  @media screen and (max-width:900px) {
    /* The pinned strip extends to the viewport edge. The shell still clips overflow. */
    .result-root {overflow-x:visible}
  }
  .reading-grid.focusReading { min-height: 100svh; }
  .reading-grid { --subject-row:max(36px, calc(1.35 * var(--text-xs) + 11px)); }
  @media screen and (max-width:900px) and (min-height:441px) {
    .reading-grid:has(:global(.reading-subject)) .evidence-sections {
      --result-nav-height:calc(var(--index-height,60px) + var(--subject-row));
    }
  }
  /* Reserve the docked subject row when resolving anchors, even before it
     appears. Otherwise a jump to Overview can repeatedly dock and undock. */
  @container lookup (width < 73rem) {
    @media (min-height:441px) {
      .reading-grid:has(:global(.reading-subject:not(.condensed):not(:focus))) .evidence-sections {
        --result-nav-height:calc(var(--index-height,60px) + var(--subject-row));
      }
    }
  }
  .evidence-sections {
    --result-nav-height: var(--index-height,60px);
    display: flow-root;
    min-width: 0;
  }
  .question-return { width:100%; overflow-wrap:anywhere; }
  .reading-grid > :global(.local-nav-shell) {
    margin-top: 8px;
  }
  /* On a short visual viewport keep just the comparison controls docked.
     Section links and question return stay in normal reading order. */
  @container lookup (width < 73rem) {
    .reading-grid > :global(.local-nav-shell:has(> .shelf.short)) { display:contents; }
    .reading-grid > :global(.local-nav-shell:has(> .shelf.short)::before),
    .reading-grid > :global(.local-nav-shell:has(> .shelf.short)::after),
    .reading-grid > :global(.local-nav-shell:has(> .shelf.short) .reading-subject) { display:none; }
    .reading-grid :global(.shelf.short) {
      position:sticky;
      z-index:15;
      top:var(--console-toolbar-height);
      border-bottom:1px solid var(--border);
    }
  }
  .question-return { display: grid; gap: 2px; max-inline-size: min(43vw, 17rem); min-height: 38px; text-align: start; white-space: normal; }
  @media(max-width:520px) {
    .question-return { max-inline-size:100%; width:100%; }
  }
  .question-return small { color: var(--muted); font: 500 var(--text-2xs)/1.35 var(--font-sans); overflow-wrap: anywhere; }
  .detailed-assessment {
    margin-top: 12px;
    border-block: 1px solid var(--border);
  }
  .detailed-assessment > summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 18px;
    min-height: 44px;
    padding: 10px 0;
    cursor: pointer;
    list-style: none;
  }
  .detailed-assessment > summary::-webkit-details-marker {
    display: none;
  }
  .assessment-summary-copy {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .detailed-assessment > summary strong {
    color: var(--text);
    font: 700 var(--text-sm) var(--font-heading);
  }
  .detailed-assessment > summary small {
    color: var(--muted);
    font-size: var(--text-xs);
    line-height: 1.45;
  }
  /* Matches the evidence family toggles below. */
  .assessment-toggle {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 7px;
    color: var(--text);
    font: 700 var(--text-2xs) var(--mono);
    white-space: nowrap;
  }
  .detailed-assessment > summary:hover .assessment-toggle {
    color: var(--accent);
  }
  .detailed-assessment[open] > summary {
    border-bottom: 1px solid var(--border);
  }
  .detailed-assessment-body {
    padding-block: 4px 12px;
  }
  .portable-evidence-status {
    margin: 12px 0 0;
    padding: 10px 12px;
    border: 1px dotted var(--amber);
    border-radius: var(--radius-sm);
    color: var(--text);
    background: color-mix(in srgb, var(--amber) 7%, var(--surface));
    font-size: var(--text-xs);
    line-height: 1.55;
  }
  :global(.result-root.lookup-scroll-aligning) {
    overflow-anchor: none;
  }
  .advanced-block {
    min-width: 0;
    margin-block-start: var(--card-pad);
    scroll-margin-top: var(--local-nav-anchor-offset, 88px);
  }
  .advanced-block > h4 {
    margin: 0 0 10px;
    font: 700 var(--text-sm) var(--mono);
  }

  @media (max-width: 700px) {
    .detailed-assessment > summary {
      align-items: flex-start;
      flex-direction: column;
      gap: 10px;
    }
  }
  /* Keep related observations on a single surface. Tables and control groups
     keep their own outlines, as do actionable warnings. */
  .reading-grid :global(.evidence-card.card) {
    box-shadow:none; background:transparent;
    border-inline:0; border-radius:0; border-bottom:0;
  }
  .reading-grid :global(.evidence-card.card > :is(.record-heading,.evidence-body)) {
    padding-inline:0;
  }
  .reading-grid :global(.evidence-card .stat-grid) {
    gap:0 24px; grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr));
  }
  .reading-grid :global(.evidence-card .stat-grid > article:not([role],[tabindex])) {
    display:grid;grid-template-columns:minmax(0,var(--stat-label-width,36%)) minmax(0,1fr);align-items:baseline;
    gap:4px 12px; padding:10px 0; margin:0;
    background:transparent; border:0; border-bottom:1px solid var(--border); border-radius:0;
    min-width:0;box-shadow:none;
  }
  .reading-grid :global(.evidence-card.card .stat-grid > article:not([role],[tabindex])) {
    padding-inline:0;
  }
  .reading-grid :global(.evidence-card .stat-grid > article > small:first-child) {
    text-transform:none;letter-spacing:0; font:500 var(--text-sm)/1.42 var(--font-sans); overflow-wrap:anywhere;
  }
  .reading-grid :global(.evidence-card .stat-grid > article > strong) {
    margin:0; min-width:0; font:620 var(--text-sm)/1.45 var(--font-sans);
  }
  .reading-grid :global(.evidence-card .stat-grid > article > :nth-child(n+3)) {
    grid-column:1/-1;
  }
  .reading-grid :global(.evidence-card .stat-grid > article > :only-child) {grid-column:1/-1}
  .reading-grid :global(.tls-grid > article:nth-child(-n+5) strong) {font-family:var(--mono);font-size:var(--text-xs)}
  .reading-grid :global(.deferred-surface.reserved) {min-block-size:min(45svh,20rem);border-inline:none;border-radius:0}
  .reading-grid :global(.result-section > header h3) {color:var(--text);font-family:var(--font-heading)}
  .document-tools{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px}
  .document-tools h3{margin:0;font:650 1rem/1.4 var(--font-sans)}
  .print-index{display:none}
  @media print {
    .print-index {display:block;columns:2}
    .document-tools button,.report-mode,.input-tabs,.followups{display:none}
    .reading-grid{display:block!important;min-height:auto!important}
    .result-root :global(.card){box-shadow:none;border:0}
    .result-root :global(.result-section){break-before:auto}
  }
</style>
