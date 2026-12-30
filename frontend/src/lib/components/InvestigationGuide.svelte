<script lang="ts">
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import { goto } from '$app/navigation';
  import StatusMark from './StatusMark.svelte';
  import { caseWorkspaceHref as caseSectionHref } from '#lib/analysis/case-response-stage.ts';
  import { page } from '$app/state';
  import { onMount, tick } from 'svelte';
  import { loadLocalInvestigationProjection } from '#lib/investigation-search.ts';
  import { investigationGuideEvidenceContext, investigationGuideCaseContext } from '#lib/analysis/investigation-guide-context.ts';
  import { readSelectedConsoleCase, selectConsoleCase, subscribeSelectedConsoleCase } from '#lib/console-workflow-state.ts';
  import { activeProfile } from '#lib/brand-profiles.ts';
  import { loadCases, type CaseRecord } from '#lib/cases.ts';
  import { formattedCaseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
import { isExpectedBrowserLocalDataFailure } from '#lib/browser-local-data-content.ts';
  import type { BrandProfile } from '#lib/analysis/brand-profile-model.ts';
  import { buildInvestigationHandoffReadiness } from '#lib/analysis/investigation-handoff-readiness.ts';
  import { buildGuidedCollectionPreflight } from '#lib/analysis/collection-preflight.ts';
  import CollectionPreflight from '#lib/components/CollectionPreflight.svelte';
  import { normalizeInvestigationGuideDomain } from '#lib/analysis/investigation-guide.ts';
  import { casesNavigation, toolNavigation } from '#lib/workspaces.ts';
  import {
    approveInvestigationGuideCollection,
    clearInvestigationGuide,
    downloadInvestigationGuideSummary,
    INVESTIGATION_GUIDE_EVENT,
    MAX_INVESTIGATION_GUIDE_REVIEW_NOTE_LENGTH,
    investigationGuideApprovedHref,
    investigationGuideHref,
    investigationGuideRecipe,
    investigationGuideStageForGuidePath,
    investigationGuideStagesForGuide,
    loadInvestigationGuide,
    pauseInvestigationGuide,
    recordInvestigationGuideVisit,
    restartStoredInvestigationGuide,
    resumeInvestigationGuide,
    startInvestigationGuide,
    updateInvestigationGuideOutcome,
    type InvestigationGuide,
    type InvestigationRecipeStage,
  } from '#lib/investigation-guide.ts';
  let { revealOnMount = false }: { revealOnMount?: boolean } = $props();
  const toolLabels = new Map(toolNavigation.map((tool) => [tool.href, tool.label]));
  const targetLabels = new Map([
    ['/brands', 'profile controls'],
    ['/discover', 'candidate input'],
    ['/bulk', 'domain queue'],
    ['/lookup', 'lookup field'],
    ['/monitor', 'review queue'],
  ]);
  const targetHashes = new Map([
    ['/brands', '#official-domains'],
    ['/discover', '#discovery-seed'],
    ['/bulk', '#domains'],
    ['/lookup', '#query'],
    ['/monitor', '#case-review-queue'],
  ]);
  const guideTargetIds = new Set(['official-domains', 'discovery-seed', 'domains', 'query', 'new-case', 'case-review-queue', 'results']);
  const usefulActionExposure = 0.2;
  const returnControlHideExposure = 0.6;

  let guide = $state<InvestigationGuide | null>(null);
  let mounted = $state(false);
  let planOpen = $state(false);
  let selectedStageId = $state('');
  let reviewingStageId = $state('');
  let reviewingLocation = $state('');
  let pendingOutcome = $state<'partial' | 'skipped' | null>(null);
  let outcomeNote = $state('');
  let restartPending = $state(false);
  let exportPending = $state(false);
  let exportError = $state('');
  let workPlanOpen = $state(false);
  const outcomeDrafts = new Map<string, { outcome: 'partial' | 'skipped'; note: string }>();
  let editingTarget = $state(false);
  let targetChangePending = $state(false);
  let contextDomain = $state('');
  let contextError = $state('');
  let localContextError = $state('');
  let persistenceError = $state('');
  let evidenceContextAvailable = $state(true);
  let profileContextAvailable = $state(true);
  let caseContextAvailable = $state(true);
  let evidenceContextPending = $state(true);
  let profileContextPending = $state(true);
  let caseContextPending = $state(true);
  let localContextRefreshVersion = 0;
  let focusRequest = 0;
  let guideSection = $state<HTMLElement | null>(null);
  let actionPanel = $state<HTMLElement | null>(null);
  let actionVisible = $state(true);
  let handledLocation = '';
  type StoredEvidenceContext = ReturnType<typeof investigationGuideEvidenceContext>;
  const emptyStoredEvidenceContext = (): StoredEvidenceContext => investigationGuideEvidenceContext(null, '', new Date().toISOString());
  let evidence = $state<StoredEvidenceContext>(emptyStoredEvidenceContext());
  let contextProfile = $state<BrandProfile | null>(null);
  let contextCase = $state<CaseRecord | null>(null);
  let contextCaseChoices = $state<ReturnType<typeof investigationGuideCaseContext>['choices']>([]);
  let contextCaseLabel = $state('Not retained');
  let caseSelector = $state<HTMLSelectElement | null>(null);
  const caseSelectionRequired = $derived(!contextCase && contextCaseChoices.length > 0);
  const localContextPending = $derived(evidenceContextPending || profileContextPending || caseContextPending);
  const recipe = $derived(guide ? investigationGuideRecipe(guide.recipeId) : null);
  const stages = $derived(guide ? investigationGuideStagesForGuide(guide) : []);
  const currentStage = $derived(guide ? investigationGuideStageForGuidePath(guide, page.url.pathname) : null);
  const nextStageId = $derived(guide?.stages.find((stage) => stage.outcome === 'pending')?.id || null);
  const selectedStage = $derived(stages.find((stage) => stage.id === selectedStageId) || null);
  const actionStage = $derived.by(() => {
    if (!guide) return null;
    if (selectedStage) return selectedStage;
    return stages.find((stage) => stage.id === nextStageId) || null;
  });
  const actionProgress = $derived(guide?.stages.find((stage) => stage.id === actionStage?.id) || null);
  const actionIndex = $derived(actionStage ? stages.findIndex((stage) => stage.id === actionStage.id) : -1);
  const reviewedCount = $derived(guide?.stages.filter((stage) => stage.outcome !== 'pending').length || 0);
  const actionIsCurrent = $derived(Boolean(actionStage && currentStage?.id === actionStage.id));
  const actionApproved = $derived(Boolean(actionStage && (!actionStage.requiresApproval || actionProgress?.approvedAt)));
  const candidateSelectionRequired = $derived(Boolean(guide?.recipeId === 'brand_sweep' && actionStage?.id === 'lookup' && !guide.focusDomain));
  const actionHref = $derived(actionStage && guide
    ? actionIsCurrent && !(actionStage.workspace === 'monitor' && page.url.searchParams.has('case'))
      ? targetHashes.get(actionStage.path) || actionStage.path
      : investigationGuideHref(actionStage.id, guide.domain, guide.recipeId, guide.focusDomain)
    : '/dashboard');
  const candidateHandoffRequired = $derived(Boolean(guide?.recipeId === 'brand_sweep' && actionStage?.id === 'discover'));
  const handoffReadiness = $derived(buildInvestigationHandoffReadiness({
    caseRecord: contextCase,
    evidenceProjection: evidence,
  }));
  const handoffContextAvailable = $derived(
    !evidenceContextPending && !caseContextPending && evidenceContextAvailable && caseContextAvailable,
  );
  const caseWorkspaceHref = $derived(contextCase
    ? caseSectionHref(contextCase.id, 'assessment')
    : null);
  const actionPreflight = $derived(actionStage ? buildGuidedCollectionPreflight({
    label: actionStage.label,
    requestImpact: actionStage.requestImpact,
    prerequisite: actionStage.prerequisite,
    requiresApproval: actionStage.requiresApproval,
    approved: actionApproved,
  }) : null);

  async function refreshStoredContext() {
    const refreshVersion = ++localContextRefreshVersion;
    const requestedGuide = guide;
    const requestedIdentity = guideIdentity(requestedGuide);
    const selectedCaseId = readSelectedConsoleCase();
    evidenceContextPending = true;
    profileContextPending = true;
    caseContextPending = true;
    localContextError = '';
    const [evidenceResult, profileResult, caseResult] = await Promise.allSettled([
      refreshEvidence(requestedGuide),
      refreshProfileContext(requestedGuide),
      refreshCaseContext(requestedGuide, selectedCaseId),
    ]);
    if (refreshVersion !== localContextRefreshVersion || requestedIdentity !== guideIdentity(guide)) return;
    evidenceContextAvailable = evidenceResult.status === 'fulfilled';
    profileContextAvailable = profileResult.status === 'fulfilled';
    caseContextAvailable = caseResult.status === 'fulfilled';
    evidence = evidenceResult.status === 'fulfilled' ? evidenceResult.value : emptyStoredEvidenceContext();
    contextProfile = profileResult.status === 'fulfilled' ? profileResult.value : null;
    contextCase = caseResult.status === 'fulfilled' ? caseResult.value.record : null;
    contextCaseChoices = caseResult.status === 'fulfilled' ? caseResult.value.choices : [];
    contextCaseLabel = caseResult.status === 'fulfilled' ? caseResult.value.label : 'Unavailable';
    evidenceContextPending = false;
    profileContextPending = false;
    caseContextPending = false;
    if (!evidenceContextAvailable || !profileContextAvailable || !caseContextAvailable) {
      const expectedFailure = [evidenceResult, profileResult, caseResult].every((result) => (
        result.status === 'fulfilled' || isExpectedBrowserLocalDataFailure(result.reason)
      ));
      const unavailable = [
        !evidenceContextAvailable ? 'retained evidence' : '',
        !profileContextAvailable ? 'active-profile preference' : '',
        !caseContextAvailable ? 'Cases' : '',
      ].filter(Boolean).join(', ');
      localContextError = expectedFailure
        ? `Some saved investigation context is unavailable (${unavailable}). Healthy sources remain available, and unreadable saved data is not treated as absent.`
        : `Saved investigation context could not be refreshed (${unavailable}). Healthy sources remain available, and unreadable saved data is not treated as absent.`;
    }
  }

  function guideIdentity(value: InvestigationGuide | null) {
    return value ? `${value.recipeId}\u0000${value.template?.id || ''}\u0000${value.domain}\u0000${value.createdAt}` : '';
  }

  async function revealGuide() {
    const request = ++focusRequest;
    workPlanOpen = true;
    await tick();
    if (!mounted || request !== focusRequest) return;
    guideSection?.focus({ preventScroll: true });
    guideSection?.scrollIntoView({ block: 'start' });
  }

  function actionExposureRatio(element: HTMLElement): number {
    const rect = element.getBoundingClientRect();
    const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    const area = Math.max(1, rect.width * rect.height);
    return (visibleWidth * visibleHeight) / area;
  }

  function afterLayout(): Promise<void> {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  }

  $effect(() => {
    const panel = workPlanOpen ? actionPanel : guideSection;
    if (!panel) {
      actionVisible = true;
      return;
    }
    actionVisible = actionExposureRatio(panel) >= usefulActionExposure;
    if (typeof IntersectionObserver === 'undefined') return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active || !panel.isConnected) return;
      // One delivery can include several threshold crossings. Apply each in
      // order so hysteresis retains the latest state, not a stale first entry.
      for (const entry of entries) {
        if (entry.target !== panel) continue;
        const ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
        actionVisible = ratio >= (actionVisible ? usefulActionExposure : returnControlHideExposure);
      }
    }, { threshold: [0, usefulActionExposure, returnControlHideExposure] });
    observer.observe(panel);
    return () => { active = false; observer.disconnect(); };
  });

  async function revealAction() {
    const request = ++focusRequest;
    const startingFocus = document.activeElement;
    workPlanOpen = true;
    actionVisible = true;
    await tick();
    if (!mounted || request !== focusRequest
      || (document.activeElement !== startingFocus && document.activeElement !== document.body)) return;
    const panel = actionPanel;
    if (!panel) return;
    panel.focus({ preventScroll: true });
    const stillOwnsFocus = () => mounted && request === focusRequest
      && panel.isConnected && document.activeElement === panel;
    await afterLayout();
    if (!stillOwnsFocus()) return;
    for (const block of ['center', 'start', 'center'] as const) {
      panel.scrollIntoView({ behavior: 'auto', block });
      await afterLayout();
      if (!stillOwnsFocus()) return;
      if (actionExposureRatio(panel) >= usefulActionExposure) break;
    }
    actionVisible = actionExposureRatio(panel) >= usefulActionExposure;
  }

  async function focusRouteTarget(hash: string) {
    const request = ++focusRequest;
    let targetId = '';
    try {
      targetId = decodeURIComponent(hash.replace(/^#/, ''));
    } catch {
      return;
    }
    if (!guideTargetIds.has(targetId)) return;
    await tick();
    await afterLayout();
    if (!mounted || request !== focusRequest) return;
    const target = document.getElementById(targetId);
    if (!target) return;
    target.scrollIntoView({ block: 'center' });
    target.focus({ preventScroll: true });
    await afterLayout();
  }

  async function refreshFromEvent() {
    const previousIdentity = guideIdentity(guide);
    guide = loadInvestigationGuide();
    const identityChanged = guideIdentity(guide) !== previousIdentity;
    if (identityChanged) {
      selectedStageId = '';
      reviewingStageId = '';
      reviewingLocation = '';
      pendingOutcome = null;
      outcomeNote = '';
      outcomeDrafts.clear();
      planOpen = false;
      editingTarget = false;
      targetChangePending = false;
      contextDomain = guide?.focusDomain || guide?.domain || '';
      contextError = '';
    }
    void refreshStoredContext();
    if (identityChanged) void revealGuide();
  }

  async function refreshEvidence(requestedGuide: InvestigationGuide | null): Promise<StoredEvidenceContext> {
    if (!requestedGuide) return emptyStoredEvidenceContext();
    const projection = await loadLocalInvestigationProjection();
    const targetDomain = requestedGuide.focusDomain || requestedGuide.domain;
    return investigationGuideEvidenceContext(projection, targetDomain, new Date().toISOString());
  }

  async function refreshProfileContext(requestedGuide: InvestigationGuide | null): Promise<BrandProfile | null> {
    if (!requestedGuide) return null;
    return activeProfile();
  }

  async function refreshCaseContext(requestedGuide: InvestigationGuide | null, selectedId: string | null) {
    if (!requestedGuide) return investigationGuideCaseContext([], '', null);
    const cases = await loadCases();
    const targetDomain = requestedGuide.focusDomain || requestedGuide.domain;
    return investigationGuideCaseContext(cases, targetDomain, selectedId);
  }

  function revealCaseSelector() {
    focusRequest += 1;
    caseSelector?.focus({ preventScroll: true });
    caseSelector?.scrollIntoView({ block: 'center' });
  }

  function endGuide() {
    try {
      clearInvestigationGuide();
    } catch (cause) {
      persistenceError = cause instanceof Error ? cause.message : 'Could not clear the guided investigation.';
      return;
    }
    persistenceError = '';
    guide = null;
  }

  function applyGuideMutation(operation: () => InvestigationGuide | null): boolean {
    try {
      const next = operation();
      guide = next;
      persistenceError = '';
      return true;
    } catch (cause) {
      persistenceError = cause instanceof Error ? cause.message : 'Could not save guided investigation progress.';
      return false;
    }
  }

  function togglePause() {
    applyGuideMutation(guide?.status === 'paused' ? resumeInvestigationGuide : pauseInvestigationGuide);
  }

  function beginTargetEdit() {
    if (!guide) return;
    contextDomain = guide.focusDomain || guide.domain;
    editingTarget = true;
    targetChangePending = false;
    contextError = '';
  }

  function cancelTargetEdit() {
    editingTarget = false;
    targetChangePending = false;
    contextError = '';
  }

  function changeTarget() {
    if (!guide) return;
    const domain = normalizeInvestigationGuideDomain(contextDomain);
    if (!domain) {
      contextError = 'Enter one valid domain without a URL, path, port, or spaces.';
      targetChangePending = false;
      return;
    }
    if (domain === guide.domain && !guide.focusDomain) {
      cancelTargetEdit();
      return;
    }
    if (!targetChangePending) {
      targetChangePending = true;
      contextError = 'Changing the target restarts this guide. Existing progress is replaced and is not transferred to the new domain.';
      return;
    }
    try {
      guide = startInvestigationGuide(domain, guide.recipeId, guide.template);
      selectedStageId = '';
      reviewingStageId = '';
      reviewingLocation = '';
      pendingOutcome = null;
      outcomeNote = '';
      outcomeDrafts.clear();
      planOpen = false;
      workPlanOpen = true;
      editingTarget = false;
      targetChangePending = false;
      contextDomain = domain;
      contextError = '';
      void refreshStoredContext();
    } catch (cause) {
      contextError = cause instanceof Error ? cause.message : 'Could not change the investigation target.';
    }
  }

  async function approveAndOpen(stage: InvestigationRecipeStage) {
    if (!applyGuideMutation(() => approveInvestigationGuideCollection(stage.id))) return;
    closeRequestReview();
    if (!guide) return;
    const approvedHref = investigationGuideApprovedHref(guide, stage.id);
    if (approvedHref === '/bulk?source=discover#domains') {
      if (page.url.pathname === stage.path && page.url.searchParams.get('source') === 'discover') {
        applyGuideMutation(() => recordInvestigationGuideVisit(page.url.pathname));
        await focusRouteTarget('#domains');
      } else {
        await goto(approvedHref);
        applyGuideMutation(() => recordInvestigationGuideVisit(stage.path));
      }
      return;
    }
    await goto(approvedHref);
    applyGuideMutation(() => recordInvestigationGuideVisit(stage.path));
  }

  function openRequestReview(stageId: string) {
    reviewingStageId = stageId;
    reviewingLocation = `${page.url.pathname}\u0000${page.url.hash}`;
  }

  function closeRequestReview() {
    reviewingStageId = '';
    reviewingLocation = '';
  }

  function setOutcome(stageId: string, outcome: 'pending' | 'complete' | 'partial' | 'skipped') {
    if (!applyGuideMutation(() => updateInvestigationGuideOutcome(stageId, outcome))) return;
    outcomeDrafts.delete(stageId);
    pendingOutcome = null;
    outcomeNote = '';
    if (outcome !== 'pending') {
      selectedStageId = '';
      restoreOutcomeDraft(nextStageId);
      planOpen = false;
      void revealAction();
    }
  }

  function reviewOutcome(outcome: 'partial' | 'skipped') {
    pendingOutcome = outcome;
    outcomeNote = actionProgress?.reviewNote || '';
  }

  function confirmOutcome(stageId: string) {
    if (!pendingOutcome || !outcomeNote.trim()) return;
    const outcome = pendingOutcome;
    if (!applyGuideMutation(() => updateInvestigationGuideOutcome(stageId, outcome, outcomeNote))) return;
    outcomeDrafts.delete(stageId);
    pendingOutcome = null;
    outcomeNote = '';
    selectedStageId = '';
    restoreOutcomeDraft(nextStageId);
    planOpen = false;
    void revealAction();
  }

  function cancelOutcomeReview() {
    if (actionStage) outcomeDrafts.delete(actionStage.id);
    pendingOutcome = null;
    outcomeNote = '';
  }

  function rememberOutcomeDraft() {
    if (!actionStage) return;
    if (pendingOutcome) outcomeDrafts.set(actionStage.id, { outcome: pendingOutcome, note: outcomeNote });
    else outcomeDrafts.delete(actionStage.id);
  }

  function restoreOutcomeDraft(stageId: string | null) {
    const draft = stageId ? outcomeDrafts.get(stageId) : undefined;
    pendingOutcome = draft?.outcome ?? null;
    outcomeNote = draft?.note ?? '';
  }

  function reviewStage(stageId: string) {
    if (!stages.some((stage) => stage.id === stageId)) return;
    rememberOutcomeDraft();
    selectedStageId = stageId;
    reviewingStageId = '';
    reviewingLocation = '';
    restoreOutcomeDraft(stageId);
    planOpen = false;
    void revealAction();
  }

  function restart() {
    if (!restartPending) {
      restartPending = true;
      return;
    }
    if (!applyGuideMutation(restartStoredInvestigationGuide)) return;
    outcomeDrafts.clear();
    pendingOutcome = null;
    outcomeNote = '';
    selectedStageId = '';
    reviewingStageId = '';
    reviewingLocation = '';
    planOpen = false;
    restartPending = false;
  }

  function exportSummary() {
    if (!exportPending) {
      exportPending = true;
      return;
    }
    exportError = '';
    try {
      downloadInvestigationGuideSummary();
      exportPending = false;
    } catch (cause) {
      exportError = cause instanceof Error ? cause.message : 'Could not export the guided investigation.';
    }
  }

  function stageState(stageId: string): string {
    const progress = guide?.stages.find((candidate) => candidate.id === stageId);
    if (progress?.outcome === 'complete') return 'Complete';
    if (progress?.outcome === 'partial') return 'Partial';
    if (progress?.outcome === 'skipped') return 'Skipped';
    if (progress?.openedAt) return 'Opened';
    return 'Not opened';
  }

  function toolLabel(stage: InvestigationRecipeStage): string {
    if (stage.workspace === 'monitor') return casesNavigation.label;
    return toolLabels.get(stage.path) ?? stage.workspace;
  }

  function actionLabel(stage: InvestigationRecipeStage): string {
    if (candidateSelectionRequired) return 'Choose a Bulk candidate';
    return actionIsCurrent ? `Go to ${targetLabels.get(stage.path) ?? 'tool controls'}` : `Open ${toolLabel(stage)}`;
  }

  onMount(() => {
    mounted = true;
    guide = loadInvestigationGuide();
    const pathname = page.url.pathname;
    const hash = page.url.hash;
    handledLocation = `${pathname}\u0000${hash}`;
    applyGuideMutation(() => recordInvestigationGuideVisit(pathname));
    void (async () => {
      contextDomain = guide?.focusDomain || guide?.domain || '';
      if (revealOnMount) await revealGuide();
      if (hash) await focusRouteTarget(hash);
      if (mounted) void refreshStoredContext();
    })();
    window.addEventListener(INVESTIGATION_GUIDE_EVENT, refreshFromEvent);
    let selectedId = readSelectedConsoleCase();
    const unsubscribeSelection = subscribeSelectedConsoleCase((id) => {
      if (id === selectedId) return;
      selectedId = id;
      void refreshStoredContext();
    });
    return () => {
      mounted = false;
      localContextRefreshVersion += 1;
      focusRequest += 1;
      unsubscribeSelection();
      window.removeEventListener(INVESTIGATION_GUIDE_EVENT, refreshFromEvent);
    };
  });

  $effect(() => {
    const pathname = page.url.pathname;
    const hash = page.url.hash;
    const location = `${pathname}\u0000${hash}`;
    if (mounted && location !== handledLocation) {
      handledLocation = location;
      rememberOutcomeDraft();
      selectedStageId = '';
      restoreOutcomeDraft(nextStageId);
      workPlanOpen = false;
      if (reviewingLocation !== location) {
        reviewingStageId = '';
        reviewingLocation = '';
      }
      applyGuideMutation(() => recordInvestigationGuideVisit(pathname));
      if (hash) void focusRouteTarget(hash);
    }
  });
</script>

{#if guide && recipe}
  <section class="guide card" aria-labelledby="investigation-guide-title" tabindex="-1" bind:this={guideSection}>
    {#if localContextError}<p class="local-context-error" role="status">{localContextError}</p>{/if}
    {#if persistenceError}<p class="local-context-error" role="alert">{persistenceError}</p>{/if}
    <details class="work-plan" bind:open={workPlanOpen}>
      <summary>
        <span class="guide-title" id="investigation-guide-title">{guide.template?.label || recipe.label}: {guide.domain}</span>
        <span class="recipe-progress">{guide.status === 'paused' ? 'Paused · ' : ''}{reviewedCount} of {stages.length} steps reviewed · {actionStage?.label || 'Review completed plan'}</span>
      </summary>
    <div class="guide-heading">
      <label class="stage-selector" for="guide-review-stage">Review step
        <select id="guide-review-stage" value={actionStage?.id || ''} onchange={(event) => reviewStage(event.currentTarget.value)}>
          {#if !actionStage}<option value="" disabled>All steps reviewed</option>{/if}
          {#each stages as stage, index}<option value={stage.id}>{index + 1}. {stage.label} · {stageState(stage.id)}</option>{/each}
        </select>
      </label>
      <div class="context-actions">
        <span class={['recipe-status', { paused: guide.status === 'paused' }]}>{guide.status === 'paused' ? 'Paused' : 'Active'}</span>
        <button class="btn compact danger" type="button" onclick={endGuide}>Clear context</button>
      </div>
    </div>
    <dl class="context-tray" aria-label="Active investigation context">
      <div><dt>Target</dt><dd>{guide.focusDomain || guide.domain}</dd></div>
      <div><dt>Brand Profile</dt><dd>{profileContextPending ? 'Loading…' : profileContextAvailable ? contextProfile?.name || 'None active' : 'Unavailable'}</dd></div>
      <div class={{ 'case-choice': contextCaseChoices.length > 0 }}><dt>Case</dt><dd>
        {#if contextCaseChoices.length}
          <select aria-label="Case for this guide" aria-busy={caseContextPending} bind:this={caseSelector} value={contextCase?.id || ''} onchange={(event) => selectConsoleCase(event.currentTarget.value)}>
            <option value="" disabled>Choose Case</option>
            {#each contextCaseChoices as choice (choice.id)}<option value={choice.id}>{choice.domain} · {formattedCaseNumber(choice.id)}</option>{/each}
          </select>
        {/if}
        <span role="status">{caseContextPending ? 'Loading…' : contextCaseLabel}</span>
      </dd></div>
      <div><dt>Retained evidence time</dt><dd>{evidenceContextPending ? 'Loading…' : evidenceContextAvailable ? evidence.timeLabel : 'Unavailable'}</dd></div>
      <div><dt>Next action</dt><dd>{actionStage?.label || 'Review completed plan'}</dd></div>
    </dl>
    {#if actionStage && actionProgress}
      {#key actionStage.id}
        <article class="current-action" tabindex="-1" bind:this={actionPanel}>
          <div class="action-copy">
            <p class="step-number">Step {actionIndex + 1} of {stages.length}{actionIsCurrent ? ' · You are in the right tool' : ''}</p>
            <h2>{actionStage.label}</h2>
            <p>{actionStage.detail}</p>
            <h3>What to do</h3>
            <ol class="action-instructions">
              {#each actionStage.instructions as instruction}<li>{instruction}</li>{/each}
            </ol>
            <section class="completion-check" aria-label={`Completion check for ${actionStage.label}`}>
              <h3>Completion check</h3>
              <dl>
                <div><dt>Expected evidence</dt><dd>{actionStage.expectedEvidence}</dd></div>
                <div><dt>Done when</dt><dd>{actionStage.completionCriteria}</dd></div>
              </dl>
            </section>
          </div>
          <div class="action-controls">
            <p class="mobile-action-label"><span>Next action</span><strong>{actionStage.label}</strong></p>
            {#if actionStage.workspace === 'monitor'}
              {#if handoffContextAvailable}
                <section class={['handoff-readiness', { ready: handoffReadiness.status === 'ready' }]} aria-label="Case handoff readiness">
                  <div>
                    <span>Case handoff</span>
                    <strong>{caseSelectionRequired ? contextCaseLabel : handoffReadiness.label}</strong>
                  </div>
                  {#if caseSelectionRequired}
                    <button class="btn compact" type="button" onclick={revealCaseSelector}>Choose Case for handoff</button>
                  {:else}
                    <ul>
                      {#each handoffReadiness.checks as check}
                        <li class={{ caution: check.state === 'caution', block: check.state === 'block' }}>
                          <StatusMark name={check.state === 'pass' ? 'check' : check.state === 'caution' ? 'warning' : 'cross'} />
                          <span><strong>{check.label}</strong><small>{check.detail}</small></span>
                        </li>
                      {/each}
                    </ul>
                    {#if caseWorkspaceHref}<a class="btn compact" href={caseWorkspaceHref}>Open case decision workspace</a>{/if}
                    <p>{handoffReadiness.limitations[0]}</p>
                  {/if}
                </section>
              {:else}
                <section class="handoff-readiness unavailable" aria-label="Case handoff readiness">
                  <div>
                    <span>Case handoff</span>
                    <strong>{localContextPending ? 'Checking saved context' : 'Handoff context unavailable'}</strong>
                  </div>
                  <p>{localContextPending ? 'The readiness check will appear after saved case and evidence context settles.' : 'Saved case or evidence context could not be read. No handoff check is inferred from unavailable saved data.'}</p>
                </section>
              {/if}
            {/if}
            {#if guide.status === 'paused'}
              <button class="primary compact" type="button" onclick={togglePause}>Resume guide</button>
            {:else if actionProgress.outcome !== 'pending'}
              <p class="outcome-state">This step is marked {actionProgress.outcome}.</p>
              <button class="btn compact" type="button" onclick={() => setOutcome(actionStage.id, 'pending')}>Reopen this step</button>
            {:else if candidateSelectionRequired}
              <p class="candidate-note">Choose one priority result in Bulk and use its <strong>Inspect</strong> action. WHOISleuth will carry that candidate into this step.</p>
              <a
                class="primary compact"
                href={page.url.pathname === '/bulk'
                  ? '#results'
                  : investigationGuideHref(actionStage.id, guide.domain, guide.recipeId, guide.focusDomain)}
              >{actionLabel(actionStage)}</a>
            {:else if actionStage.requiresApproval && !actionApproved}
              {#if reviewingStageId === actionStage.id}
                <section class="request-review" aria-label={`Review requests for ${actionStage.label}`}>
                  <strong>Before opening {toolLabel(actionStage)}</strong>
                  {#if actionPreflight}<CollectionPreflight preflight={actionPreflight} open />{/if}
                  <div class="request-actions">
                    <button class="primary compact" type="button" onclick={() => approveAndOpen(actionStage)}>Allow and open {toolLabel(actionStage)}</button>
                    <button class="btn compact" type="button" onclick={closeRequestReview}>Cancel</button>
                  </div>
                </section>
              {:else}
                <button class="primary compact" type="button" onclick={() => openRequestReview(actionStage.id)}>Review requests</button>
              {/if}
            {:else}
              <a class="primary compact" href={actionHref}>{actionLabel(actionStage)}</a>
            {/if}

            {#if guide.status !== 'paused' && actionProgress.outcome === 'pending'}
              <div class="outcome-actions" role="group" aria-label={`Finish ${actionStage.label}`}>
                <span>After doing the work above</span>
                {#if candidateHandoffRequired}
                  <p class="candidate-note">Select the candidates worth checking, then use <strong>Continue to Bulk</strong> in the results. That handoff records the reviewed set and completes this step.</p>
                {:else if actionProgress.openedAt}
                  <button class="primary compact" type="button" onclick={() => setOutcome(actionStage.id, 'complete')}>Mark reviewed</button>
                  <button class="btn compact" type="button" onclick={() => reviewOutcome('partial')}>Mark partial</button>
                {/if}
                <button class="btn compact" type="button" onclick={() => reviewOutcome('skipped')}>Skip this step</button>
              </div>
              {#if pendingOutcome}
                <form class="outcome-review" onsubmit={(event) => { event.preventDefault(); confirmOutcome(actionStage.id); }}>
                  <label for={`guide-outcome-note-${actionStage.id}`}>
                    {pendingOutcome === 'partial' ? 'What remains incomplete?' : 'Why is this step being skipped?'}
                  </label>
                  <textarea
                    id={`guide-outcome-note-${actionStage.id}`}
                    bind:value={outcomeNote}
                    maxlength={MAX_INVESTIGATION_GUIDE_REVIEW_NOTE_LENGTH}
                    rows="3"
                    required
                    placeholder={pendingOutcome === 'partial' ? 'Record missing, unavailable, or deferred work.' : 'Record why this step does not apply or is deferred.'}
                  ></textarea>
                  <small>{outcomeNote.length}/{MAX_INVESTIGATION_GUIDE_REVIEW_NOTE_LENGTH} characters · confirmed notes are saved in this tab and included in the guide export</small>
                  <div class="request-actions">
                    <button class="primary compact" type="submit">Confirm {pendingOutcome}</button>
                    <button class="btn compact" type="button" onclick={cancelOutcomeReview}>Cancel</button>
                  </div>
                </form>
              {/if}
            {/if}
          </div>
        </article>
      {/key}
    {:else}
      <article class="guide-complete" tabindex="-1" bind:this={actionPanel}>
        <p class="step-number">Guide reviewed</p>
        <h2>All {stages.length} steps have an outcome</h2>
        <p>Review the full plan or export the compact progress summary. Guide outcomes record progress; they are not target findings.</p>
        {#if handoffContextAvailable}
          <section class={['handoff-readiness complete-handoff', { ready: handoffReadiness.status === 'ready' }]} aria-label="Completed guide handoff readiness">
            <div>
              <span>Decision handoff</span>
              <strong>{caseSelectionRequired ? contextCaseLabel : handoffReadiness.label}</strong>
            </div>
            {#if caseSelectionRequired}
              <button class="btn compact" type="button" onclick={revealCaseSelector}>Choose Case for handoff</button>
            {:else}
              <p>{handoffReadiness.counts.evidencePins} evidence pin{handoffReadiness.counts.evidencePins === 1 ? '' : 's'} · {handoffReadiness.counts.decisions} decision{handoffReadiness.counts.decisions === 1 ? '' : 's'} · {handoffReadiness.counts.openUnknowns + handoffReadiness.counts.openContradictions} unresolved unknown or contradiction record{handoffReadiness.counts.openUnknowns + handoffReadiness.counts.openContradictions === 1 ? '' : 's'}</p>
              {#if caseWorkspaceHref}<a class="btn compact" href={caseWorkspaceHref}>Review case decision workspace</a>{/if}
            {/if}
          </section>
        {:else}
          <section class="handoff-readiness complete-handoff unavailable" aria-label="Completed guide handoff readiness">
            <div>
              <span>Decision handoff</span>
              <strong>{localContextPending ? 'Checking saved context' : 'Handoff context unavailable'}</strong>
            </div>
            <p>{localContextPending ? 'The readiness summary will appear after saved case and evidence context settles.' : 'Saved case or evidence context could not be read. No completed handoff state is inferred from unavailable saved data.'}</p>
          </section>
        {/if}
      </article>
    {/if}

    <button class="plan-toggle btn" type="button" aria-expanded={planOpen} aria-controls={planOpen?'investigation-plan':undefined} onclick={() => planOpen = !planOpen}>{planOpen ? 'Hide full plan' : `Show full plan (${stages.length} steps)`}</button>

    {#if planOpen}
      <ol id="investigation-plan" class="independent-grid" aria-label="Investigation guide steps">
        {#each stages as stage,index}
          {const progress = $derived(guide.stages.find((candidate) => candidate.id === stage.id))}
          {const isCurrent = $derived(currentStage?.id === stage.id)}
          <li data-stage-id={stage.id} class={{
            current: isCurrent,
            partial: progress?.outcome === 'partial',
            complete: progress?.outcome === 'complete',
            skipped: progress?.outcome === 'skipped',
          }}>
            <details open={actionStage?.id === stage.id}>
              <summary>
                <span class="plan-stage-label">
                <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <span class="stage-heading"><strong>{stage.label}</strong><small>{stage.detail}</small></span>
                <span class="stage-state">{isCurrent ? `Current · ${stageState(stage.id)}` : stageState(stage.id)}</span>
                </span>
              </summary>
              <div class="stage-body">
                <dl>
                  <div><dt>Expected evidence</dt><dd>{stage.expectedEvidence}</dd></div>
                  <div><dt>Requests</dt><dd>{stage.requestImpact}</dd></div>
                  <div><dt>Before starting</dt><dd>{stage.prerequisite}</dd></div>
                  <div><dt>Done when</dt><dd>{stage.completionCriteria}</dd></div>
                  {#if progress?.reviewNote}<div><dt>Review note</dt><dd>{progress.reviewNote}</dd></div>{/if}
                </dl>
                <button class="btn compact" type="button" onclick={() => reviewStage(stage.id)}>{progress?.outcome === 'pending' ? 'Review this step' : 'Review or reopen'}</button>
              </div>
            </details>
          </li>
        {/each}
      </ol>
    {/if}

    <div class="secondary-details">
      <details class="evidence-checkpoint">
        <summary>{localContextPending ? 'Checking saved evidence' : evidenceContextAvailable ? `Saved evidence · ${evidence.observations} observation${evidence.observations === 1 ? '' : 's'} · ${evidence.relationships} relationship${evidence.relationships === 1 ? '' : 's'}` : 'Saved evidence unavailable'}</summary>
        <p>{localContextPending ? 'Saved evidence context is still loading, so no retained-evidence conclusion is available yet.' : evidenceContextAvailable ? evidence.observations || evidence.relationships ? 'These retained records are a checkpoint, not proof that a step is complete.' : 'No saved observation in this workspace currently links to this domain. This does not mean evidence is absent elsewhere.' : 'Saved evidence could not be read. Continue with the guide, but do not interpret this state as an empty evidence history.'}{!localContextPending && evidenceContextAvailable && evidence.partial ? ' Some retained evidence is partial.' : ''}{!localContextPending && evidenceContextAvailable && evidence.truncated ? ' A saved-data or source limit was reached.' : ''}</p>
      </details>
      <details class="guide-options">
        <summary>Guide options</summary>
        <div class="guide-controls toolbar" role="group" aria-label="Guide controls">
          <button class="btn compact" type="button" onclick={togglePause}>{guide.status === 'paused' ? 'Resume guide' : 'Pause guide'}</button>
          <button class="btn compact" type="button" onclick={restart}>{restartPending ? 'Confirm restart' : 'Restart guide'}</button>
          {#if restartPending}<button class="btn compact" type="button" onclick={() => restartPending = false}>Cancel restart</button>{/if}
          <button class="btn compact" type="button" onclick={beginTargetEdit}>Change target</button>
          <button class="btn compact" type="button" onclick={exportSummary}>{exportPending ? 'Confirm export' : 'Export summary'}</button>
          {#if exportPending}<button class="btn compact" type="button" onclick={() => exportPending = false}>Cancel export</button>{/if}
          <button class="btn compact danger" type="button" onclick={endGuide}>End guide</button>
        </div>
        {#if editingTarget}
          <form class="target-edit" onsubmit={(event) => { event.preventDefault(); changeTarget(); }}>
            <label for="investigation-context-target">Investigation target</label>
            <input id="investigation-context-target" bind:value={contextDomain} maxlength="253" autocomplete="off" spellcheck="false" required />
            <p>Use one bare domain. A confirmed change starts the same recipe again with no completed steps.</p>
            <div class="request-actions">
              <button class="primary compact" type="submit">{targetChangePending ? 'Confirm and restart guide' : 'Review target change'}</button>
              <button class="btn compact" type="button" onclick={cancelTargetEdit}>Cancel</button>
            </div>
          </form>
        {/if}
        {#if contextError}<p class="context-error" role={targetChangePending ? 'status' : 'alert'}>{contextError}</p>{/if}
        {#if exportError}<p class="error" role="alert">{exportError}</p>{/if}
      </details>
    </div>
    <p class="boundary">Progress stays in this tab. The guide never starts a scan, submits a target, changes Risk, or decides a case disposition.</p>
    </details>
  </section>
{/if}

{#if guide && recipe && actionStage}
  <button class={['guide-return', { available: !actionVisible }]} type="button" tabindex={actionVisible ? -1 : 0} onclick={revealAction}>
    <span>Guided investigation</span>
    <strong>{actionStage.label}</strong>
    <small>Review step <IntelligenceIcon name="arrow-up" size={16} /></small>
  </button>
{/if}

<style>
  .guide{margin:0 0 20px;padding:0 16px;scroll-margin-top:76px}
  .work-plan>summary{padding:14px 0;cursor:pointer;line-height:1.5}
  .work-plan[open]{padding-bottom:16px}
  .stage-selector{display:grid;gap:5px;flex:1;max-width:64ch;min-width:0;font-size:var(--text-xs);color:var(--muted)}
  .stage-selector select{width:100%;min-width:0;font-size:var(--text-sm)}
  .guide:focus,.current-action:focus{outline:2px solid var(--accent);outline-offset:3px}
  .guide-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:8px}
  .context-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;align-items:center}
  .guide-title{overflow-wrap:anywhere;font:700 var(--text-sm) var(--mono)}
  .recipe-progress{display:block;margin:4px 0 0 1.2em;color:var(--muted);font-size:var(--text-xs);overflow-wrap:anywhere}
  .recipe-status{flex:none;padding:5px 8px;border:1px solid color-mix(in srgb,var(--accent) 45%,var(--border));border-radius:999px;color:var(--accent);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}
  .recipe-status.paused{border-color:var(--border);color:var(--muted)}
  .context-tray{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin:14px 0 0;padding:12px 0;border-block:1px solid var(--border)}
  .context-tray div{display:block;min-width:0}
  .context-tray dt,.context-tray dd{display:block}
  .context-tray dd{margin:3px 0 0;overflow-wrap:anywhere}
  .context-tray select{display:block;width:100%;min-width:0;max-width:100%;margin-bottom:5px;font-size:var(--text-xs)}
  .local-context-error{margin:8px 0 0;color:var(--amber);font-size:var(--text-sm);line-height:1.45}
  .current-action{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(250px,.85fr);gap:24px;align-items:start;margin-top:16px;padding:0;scroll-margin-top:88px}
  .step-number{margin:0;color:var(--accent);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}
  .action-copy h2{margin:4px 0 5px;font:700 var(--text-md) var(--font-heading)}
  .action-copy>p{max-width:72ch;margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .action-copy>.step-number{color:var(--accent);font:700 var(--text-2xs) var(--mono)}
  .action-copy h3{margin:13px 0 6px;color:var(--text);font:700 var(--text-xs) var(--font-heading)}
  .action-instructions{display:grid;gap:6px;max-width:72ch;margin:0;padding-left:20px;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .completion-check{margin-top:16px;padding-top:12px;border-top:1px solid var(--border)}
  .completion-check h3{margin:0 0 7px}
  .completion-check dl{margin:0;padding:0;border:0}
  .action-controls{display:grid;gap:9px;align-content:start}
  .action-controls>a,.action-controls>button{text-align:center}
  .mobile-action-label{display:none;margin:0}
  .mobile-action-label span,.mobile-action-label strong{display:block}
  .mobile-action-label span{color:var(--muted);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}
  .mobile-action-label strong{margin-top:2px;font:700 var(--text-sm) var(--mono)}
  .request-review{display:grid;gap:7px;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--surface)}
  .request-review>strong{font:700 var(--text-xs) var(--mono)}
  .candidate-note,.outcome-state{margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.45}
  .candidate-note strong{color:var(--text)}
  .request-actions,.outcome-actions{display:flex;flex-wrap:wrap;gap:6px}
  .outcome-actions{margin-top:2px;padding-top:9px;border-top:1px solid var(--border)}
  .outcome-actions>span{flex:1 0 100%;color:var(--muted);font:700 var(--text-2xs) var(--mono)}
  .outcome-review{display:grid;gap:7px;padding:10px;border:1px solid var(--amber);border-radius:var(--radius-sm);background:var(--surface)}
  .outcome-review label{font:700 var(--text-xs) var(--mono)}
  .outcome-review textarea{width:100%;min-height:74px;resize:vertical}
  .outcome-review>small{color:var(--muted);font-size:var(--text-xs);line-height:1.4}
  .handoff-readiness{display:grid;gap:8px;padding:11px;border:1px solid var(--amber);border-radius:var(--radius-sm);background:var(--surface)}
  .handoff-readiness.ready{border-color:var(--success)}
  .handoff-readiness.unavailable{border-color:var(--border)}
  .handoff-readiness>div>span,.handoff-readiness>div>strong{display:block}
  .handoff-readiness>div>span{color:var(--muted);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}
  .handoff-readiness>div>strong{margin-top:2px;font:700 var(--text-xs) var(--mono)}
  .handoff-readiness ul{display:grid;gap:6px;margin:0;padding:0;list-style:none}
  .handoff-readiness li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px;color:var(--success)}
  .handoff-readiness li.caution{color:var(--amber)}
  .handoff-readiness li.block{color:var(--danger)}
  .handoff-readiness li strong,.handoff-readiness li small{display:block}
  .handoff-readiness li strong{color:var(--text);font-size:var(--text-xs)}
  .handoff-readiness li small{margin-top:1px;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .handoff-readiness>p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .complete-handoff{margin-top:12px;max-width:780px}
  .guide-complete{margin-top:16px;padding:0}
  .guide-complete h2{margin:4px 0 6px;font:700 var(--text-md) var(--font-heading)}
  .guide-complete>p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .compact{flex:none;padding:8px 10px;font-size:var(--text-xs)}
  .plan-toggle{margin-top:10px}
  #investigation-plan{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0 0;padding:0;list-style:none}
  #investigation-plan>li{min-width:0;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  summary{cursor:pointer}
  #investigation-plan>li summary{padding:12px}
  .plan-stage-label{display:inline-grid;grid-template-columns:auto minmax(0,1fr) auto;gap:6px 9px;align-items:start;vertical-align:top;width:calc(100% - 1.2em)}
  .plan-stage-label>span:first-child{color:var(--muted);font:700 var(--text-xs) var(--mono)}
  .stage-heading{min-width:0}
  #investigation-plan>li strong,#investigation-plan>li small{display:block}
  #investigation-plan>li strong{font:700 var(--text-xs) var(--mono)}
  #investigation-plan>li small{margin-top:3px;color:var(--muted);font-size:var(--text-xs);line-height:1.4}
  .stage-state{color:var(--muted);font:700 var(--text-2xs) var(--mono);text-align:right}
  #investigation-plan>li.current{border-color:var(--accent);box-shadow:inset 3px 0 0 var(--accent)}
  #investigation-plan>li.current .stage-state{color:var(--accent)}
  #investigation-plan>li.complete .stage-state{color:var(--success)}
  #investigation-plan>li.partial .stage-state{color:var(--amber)}
  .stage-body{padding:0 12px 12px}
  dl{display:grid;gap:7px;margin:0 0 12px;padding-top:12px;border-top:1px solid var(--border)}
  dl div{display:grid;grid-template-columns:105px minmax(0,1fr);gap:8px}
  dt{color:var(--muted);font:700 var(--text-xs) var(--mono)}
  dd{min-width:0;margin:0;font-size:var(--text-xs);line-height:1.45;overflow-wrap:anywhere}
  .secondary-details{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px;margin-top:10px}
  .secondary-details>details{flex:1 1 300px;min-width:0;border-top:1px solid var(--border)}
  .secondary-details>details>summary{padding:12px 0;font:700 var(--text-xs) var(--font-heading)}
  .evidence-checkpoint p{margin:0;padding:0 10px 10px;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  .guide-controls{display:flex;flex-wrap:wrap;gap:6px;padding:0 10px 10px}
  .guide-options .error{margin:0 10px 10px}
  .target-edit{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px 10px;padding:0 10px 10px}
  .target-edit label{grid-column:1 / -1;font:700 var(--text-2xs) var(--mono)}
  .target-edit input{min-width:0}
  .target-edit>p{grid-column:1 / -1;margin:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.4}
  .target-edit .request-actions{grid-column:1 / -1}
  .context-error{margin:0 10px 10px;color:var(--amber);font-size:var(--text-2xs);line-height:1.4}
  .boundary{margin:9px 0 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  .guide-return{position:fixed;right:18px;bottom:calc(18px + var(--dock-height, 0px));z-index:35;display:grid;visibility:hidden;max-width:min(320px,calc(100vw - 36px));padding:10px 13px;border:1px solid rgb(var(--accent-rgb) / .7);border-radius:var(--radius-md);background:var(--panel);box-shadow:0 10px 34px rgb(var(--shadow-rgb) / .28);color:var(--text);font-family:var(--mono);text-align:left;opacity:0;pointer-events:none}
  .guide-return.available{visibility:visible;opacity:1;pointer-events:auto}
  .guide-return span,.guide-return small{color:var(--muted);font-size:var(--text-2xs)}
  .guide-return strong{margin:2px 0;font-size:var(--text-xs);overflow-wrap:anywhere}
  .guide-return small{display:inline-flex;align-items:center;gap:4px;color:var(--accent);font-weight:700}
  .guide-return:hover{border-color:var(--accent);background:var(--panel-raised)}
  @media(max-width:900px){#investigation-plan{grid-template-columns:1fr}.current-action{grid-template-columns:1fr}.context-tray{grid-template-columns:repeat(2,minmax(0,1fr))}.context-tray .case-choice{grid-column:1/-1}}
  @media(max-width:560px){.guide-heading{flex-wrap:wrap}.context-actions{width:100%;justify-content:flex-start}.current-action>.action-copy{grid-row:2}.current-action>.action-controls{grid-row:1}.mobile-action-label{display:block}.action-controls>a,.action-controls>button{width:100%}.request-actions,.outcome-actions{display:grid}.secondary-details{display:grid}.guide-controls{display:grid;grid-template-columns:1fr 1fr}.guide-controls .btn{width:100%}.target-edit{grid-template-columns:1fr}dl div{grid-template-columns:1fr;gap:2px}.guide-return{right:10px;bottom:calc(10px + var(--dock-height, 0px));max-width:calc(100vw - 20px)}}
  @media(max-width:560px){.compact,.stage-selector select,.context-tray select,.work-plan>summary,#investigation-plan>li summary,.secondary-details>details>summary{min-height:44px}.stage-selector{flex-basis:100%}}
  @media(max-width:360px){.guide-controls{grid-template-columns:1fr}.plan-stage-label{grid-template-columns:auto minmax(0,1fr)}.stage-state{grid-column:2;text-align:left}}
</style>
