<script lang="ts">
  import FieldGuide from '#lib/components/FieldGuide.svelte';
  import { goto } from '$app/navigation';
  import { getContext, onDestroy, onMount, tick } from 'svelte';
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
  import LookupPresentationControls from '#lib/components/LookupPresentationControls.svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import PageHeading from '#lib/components/PageHeading.svelte';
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
    prepareLookupCollectionTarget,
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
    select: selectConsoleCase,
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
  const keyFactQuestions = $derived(lookupKeyFactQuestions(lookupClaimReadiness, keyFacts));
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
    let linkedId = '';
    const linkedQuery = page.url.searchParams.get('q');
    try {
      if (
        linkedQuery &&
        prepareLookupCollectionTarget(linkedQuery) === session.observation.target
      ) {
        linkedId = linkedCaseReference ?? '';
      }
    } catch {
      /* Invalid URL input does not select a Case. */
    }
    await lookupCaseWorkspace.refresh(
      preferredCase && preferredCase.domain === caseDomain ? preferredCase.id : linkedId,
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
  let presentedResponse: unknown = null;
  const lookupResultShown = $derived(Boolean(session.observation.response));
  $effect.pre(() => {
    const response = session.observation.response;
    if (response === presentedResponse) return;
    presentedResponse = response;
    requestedSource = '';
    lookupSetupOpen = Boolean(response && document.activeElement?.closest('[data-lookup-setup]'));
  });
  function invalidateLookupForInputChange() {
    lookupSession.invalidateInput();
  }
  function handleLookupQueryChange(value: string) {
    lookupSession.changeQuery(value);
  }
  $effect(() => {
    const url = new URL(page.url.href);
    const signature = LookupSession.urlSignature(url);
    if (!session.urlReady || signature === session.lastUrl) return;
    lookupSession.reconcileUrl(url);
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
    window.history.replaceState(window.history.state, '', href);
    requestedSource = href;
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
    return { ...source, requirement };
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
  const pageLifecycle = new LookupPageLifecycle({
    session: lookupSession,
    restore: () => ({
      saved: readLookupWorkflowState(),
      task: readLookupPresentation(localStorage).task,
    }),
    retain: writeLookupWorkflowState,
    request: lookupRequestController,
    savedWorkspaces: [lookupCaseWorkspace, watchlistWorkspace],
    createAnchor: () => new LookupAnchorController(),
    refreshProfile: refreshProfileContext,
    refreshSaved: async (revision) => {
      await Promise.all([refreshCase(revision), watchlistWorkspace.refresh(revision)]);
    },
    navigateHash: navigateToCurrentLookupHash,
  });
  onMount(() => pageLifecycle.mount(new URL(page.url.href), window));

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
  const runLookup = (options: Readonly<{ refreshCaseEvidence?: boolean }> = {}) =>
    lookupCollection.run(options);
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    await runLookup();
  }
</script>

<svelte:head><title>Lookup · WHOISleuth</title></svelte:head>
<PageHeading
  eyebrow="Investigate"
  title="Lookup"
  description="Collect evidence for a domain, IP address or ASN."
/>
{#if page.state.returnToBulkResults && readBulkWorkflowState()?.results.length}
  <p class="bulk-return"><a href="/bulk#bulk-results-title">Back to Bulk results</a></p>
{/if}
{#if invalidCaseReference}<p class="local-context-status" role="status"
    >The Case reference is invalid. No Case was selected.</p
  >{/if}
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
  setupControls="lookup-setup-extras"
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

<div id="lookup-setup-extras" data-lookup-setup hidden={lookupResultShown && !lookupSetupOpen}>
<LookupMaterialIntake
  disabled={session.loading}
  onselect={async (target) => {
    session.request.query = target;
    session.collectSelectedUrl = false;
    handleLookupQueryChange(target);
    await tick();
    document.getElementById('query')?.focus();
  }}
/>

<PaymentChangeReview disabled={session.loading} />

<LookupSavedContextPreview query={session.request.query} />

</div>

{#if profileContextLimitation}<p class="local-context-status" role="status"
    >{profileContextLimitation}</p
  >{/if}

{#if session.loading && !session.observation.response}
  <LookupResultSkeleton />
{/if}

{#if session.observation.response}
  {const subject = $derived(show(session.observation.response.inputHostname || session.observation.response.registrableDomain || session.observation.response.query))}
  <section class="result-root" id="result" aria-labelledby="lookup-result-title" {@attach evidenceLinkNavigation}>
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
    <LookupPresentationControls
      allSectionsExpanded={sectionNavigation.allVisible()}
      anySectionsExpanded={sectionNavigation.anyVisible()}
      expandAll={() => sectionNavigation.setAll(true)}
      collapseAll={() => sectionNavigation.setAll(false)}
    />

    <div class="reading-grid">
    <LocalSectionNav
      label="Result sections"
      {subject}
      {coverage}
      bind:height={resultNavHeight}
      links={resultSectionLinks()}
      trackCurrent
      onnavigate={(href) => void sectionNavigation.navigate(href)}
      action={currentQuestionOrigin ? questionReturn : undefined}
      shelf={comparisonShelf}
    />

    {#snippet comparisonShelf()}
      {#if selectedFacts.length}
        <LookupFactShelf bind:this={factShelf} items={keyFacts.filter(fact => selectedFacts.includes(fact.id))}
          clear={clearShelf} remove={toggleShelfFact}
          jump={id => { pageLifecycle.anchor?.stop(); void factFields?.focusFact(id, true); }} />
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
        <LookupAtAGlance
          reviewActions={lookupReviewActionModel}
          {glance}
          signals={lookupSummary.signals}
          readiness={lookupClaimReadiness}
          omittedComparisons={lookupAnalysis.lookupDecisionSupport.omittedCounts}
        />

        <LookupKeyFacts bind:this={factFields} facts={keyFacts} questions={keyFactQuestions} selected={selectedFacts} toggle={toggleShelfFact}
          returnToShelf={id => void factShelf?.reviewAt(id)} />
        <FieldGuide terms={['RDAP', 'Registrar', 'Registry', 'DNS', 'TLS certificate']} />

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
      </LookupEvidenceSection>
    {/snippet}

    {#snippet webSection()}
      {#if hasWebEvidence}
        <LookupWebEvidenceSection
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
              status: caseState.status, oncreate: caseActions.open, onsave: caseActions.saveCheckpoint,
            }}
          />
        {/key}
      {/if}
    {/snippet}

    {#snippet registrySection()}
      <LookupRegistrySection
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
      <LookupSourceQualitySection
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
            `${threatIntelligenceProviders.length} external provider results`,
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
            <div class="raw card">
              <p class="card-note"
                >Full response returned to this browser after validation. Source-specific limits and
                unavailable fields remain explicit.</p
              >
              <!-- svelte-ignore a11y_no_noninteractive_tabindex (Safari requires a focusable scroll region.) -->
              <div
                class="raw-response-scroll"
                role="group"
                tabindex="0"
                aria-labelledby="raw-data-title"
              >
                <pre>{validatedResponseJson}</pre>
              </div>
            </div>
          </section>
        {/if}
      </LookupEvidenceSection>
    {/snippet}

    {#snippet missingSource()}
      {#if missingObservation}
        <section class="missing-source card" id={missingObservation.href.slice(1)} aria-labelledby="missing-observation-title">
          <h4 id="missing-observation-title">
            {#if missingObservation.requirement}
              {missingObservation.requirement.label} · {requirementStateLabel(missingObservation.requirement)}
            {:else}
              {missingObservation.label} · Details unavailable
            {/if}
          </h4>
          <p>This Lookup has no detailed observation to inspect for this source. {#if lookupEvidenceDepth !== 'deep'}For a new observation, choose Deep and check the intended host.{/if}</p>
        </section>
      {/if}
    {/snippet}

    <div class="evidence-sections" style:--index-height={resultNavHeight ? resultNavHeight + 'px' : undefined}>
      {#each resultSectionLinks() as section (section.href)}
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
      {/each}
    </div>
    </div>
  </section>
{/if}

<style>
  .bulk-return { margin: 0 0 .75rem; font-size: var(--text-sm); }
  .bulk-return ~ :global(.search #query) { scroll-margin-top:calc(var(--console-toolbar-height) + 10rem); }
  .bulk-return a { display: inline-flex; align-items: center; min-height: 44px; }
  .result-root {
    container: lookup / inline-size;
    min-width: 0;
    overflow-x: clip;
    overflow-clip-margin: 3px;
    scroll-margin-top: var(--local-nav-anchor-offset, 72px);
  }
  .missing-source {
    scroll-margin-top:calc(var(--console-toolbar-height) + var(--result-nav-height,60px) + 16px);
    margin-block:var(--space-3);
    padding:var(--card-pad);
  }
  .missing-source h4 { margin:0; font-size:var(--text-md); }
  .missing-source p { margin:var(--space-2) 0 0; max-width:65ch; font-size:var(--text-sm); }
  .reading-grid { --subject-row:max(36px, calc(1.35 * var(--text-xs) + 11px)); }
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
  @container lookup (min-width:73rem) {
    .reading-grid { display:grid; grid-template-columns: minmax(12rem, 15%) minmax(0, 1fr); gap:var(--space-4); align-items:start; }
    .reading-grid .evidence-sections { --result-nav-height:0px; }
    .reading-grid :global(.local-nav-shell) { display:grid; max-height:calc(100dvh - var(--console-toolbar-height) - 24px); overflow:auto; background:var(--panel); }
    .reading-grid :global(.local-nav-shell .local-nav) { flex-direction:column; min-width:0; overflow:visible; }
    .reading-grid :global(.reading-subject) { flex-wrap:wrap; gap:2px 8px; padding:10px 12px; }
    .reading-grid :global(.reading-subject bdi) { white-space:normal; overflow-wrap:anywhere; }
    .reading-grid :global(.local-nav a) { white-space:normal; overflow-wrap:anywhere; min-height:40px; display:flex; align-items:center; }
    .reading-grid :global(.local-nav a.active) { box-shadow:inset 3px 0 currentColor; color:var(--interface-accent); background:var(--selection-surface); }
    .reading-grid :global(.local-nav-action) { min-width:0; border-top:1px solid var(--border); }
    .question-return { width:100%; overflow-wrap:anywhere; }
  }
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
  .card-note {
    margin: 12px 0 0;
    color: var(--muted);
    font-size: var(--text-xs);
    line-height: 1.55;
  }

  .raw {
    padding: 0;
    overflow: hidden;
  }
  .raw > .card-note {
    margin: 0;
    padding: 10px var(--card-pad);
    border-bottom: 1px solid var(--border);
  }
  .raw-response-scroll {
    max-height: 520px;
    overflow: auto;
  }
  .raw-response-scroll:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .raw pre {
    margin: 0;
    padding: var(--card-pad);
    font-size: var(--text-xs);
  }

  @media (max-width: 700px) {
    .detailed-assessment > summary {
      align-items: flex-start;
      flex-direction: column;
      gap: 10px;
    }
  }
</style>
