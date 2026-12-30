<script lang="ts">
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import { page } from '$app/state';
  import { beforeNavigate, goto } from '$app/navigation';
  import { getContext, onMount, tick, untrack } from 'svelte';
  import { currentBrowserWorkspaceId } from '#lib/browser-workspace-context.ts';
  import { CONSOLE_PRESENTATION_CONTEXT, type ConsolePresentationContext } from '#lib/appearance.ts';
import { BrowserLocalDataError } from '#lib/browser-local-data-content.ts';
  import { unavailableNextStep } from '#lib/local-context-load.ts';
  import { registerAnalystUndo } from '#lib/analyst-undo.ts';
  import { createDraftRevision, restoreSubmittedFocus } from '#lib/controllers/submitted-draft.ts';
  import { CalibrationExportWorkspace } from '#lib/controllers/calibration-export-workspace.ts';
  import { hasUnprotectedCaseDrafts, trackTransientCaseDraft } from '#lib/controllers/case-draft.svelte.ts';
  import { preloadBestEffort } from '#lib/idle-preload.ts';
  import { readCaseNavigationContext, selectConsoleCase, recordVisitedConsoleCase } from '#lib/console-workflow-state.ts';
  import { monitorRouteKey, monitorRouteTarget } from '#lib/controllers/monitor-route-controller.ts';
  import { recheckPlanQuestions } from '#lib/analysis/case-recheck-questions.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { caseSavedNotesAnchor, caseSavedNotesHref, caseSourcePinNavigationId, caseWorkspaceHref, caseWorkspaceSection } from '#lib/analysis/case-response-stage.ts';
  import { casesForDomain } from '../../../../packages/cases/case-selection.mts';
  import type { CaseIncidentInput } from '../analysis/case-model.ts';
  import { filterCaseList } from '../../../../packages/cases/case-list-view.mts';
  import type { CaseViewFilters } from '../../../../packages/contracts/case-views-contract.mts';
  import { loadInvestigationGuide } from '#lib/investigation-guide.ts';
  import { loadProfiles, type BrandProfile } from '#lib/brand-profiles.ts';
  import type { ParentDomainCampaignSourceState } from '#lib/analysis/parent-domain-campaign-review.ts';
  import {
    addCaseBrandProfileAssociation,
    addCaseNote,
    deleteCase,
    editCase,
    editCaseTags,
    editCaseTagBatch,
    restoreCaseTags,
    exportCases,
    exportRiskCalibrationDataset,
    confirmCaseImport,
    loadCases,
    openCase,
    createCaseIncident,
    previewRiskCalibrationDataset,
    removeCaseBrandProfileAssociation,
    type CaseRecord,
    type RiskCalibrationExportPreview,
    CaseAssociationCapacityError,
    exportCaseSnapshot,
    type CaseAssociationRetention,
  } from '../cases.ts';
  import {
    CASE_DISPOSITIONS,
    CASE_STATUSES,
    caseStatusIsClosed,
    dispositionLabel,
    statusLabel,
  } from '../../../../packages/cases/case-record-decisions.mts';
  import LocalCollectionState from '#lib/components/LocalCollectionState.svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import CaseWorkspaceToolbar from '#lib/components/CaseWorkspaceToolbar.svelte';
  import CaseIncidentForm from '#lib/components/CaseIncidentForm.svelte';
  import { study, restorePosition } from '#lib/investigation.svelte.ts';
  import CaseFilters from '#lib/components/CaseFilters.svelte';
  import CaseSavedViews from '#lib/components/CaseSavedViews.svelte';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import CaseList from '#lib/components/CaseList.svelte';
  import CaseTagBatch from '#lib/components/CaseTagBatch.svelte';
  import { prepareCaseTagBatch, type CaseTagBatchIntent, type CaseTagBatchPreview } from '../../../../packages/cases/case-tag-batch.mts';
  import { MAX_CASE_BATCH_MUTATIONS } from '../../../../packages/cases/case-batch-limits.mts';
  import CaseStorageReview from '#lib/components/CaseStorageReview.svelte';
  import PageHeading from '#lib/components/PageHeading.svelte';
  import { isLocalApplication } from '#lib/local-application-context.ts';
  let { initialCases = null, initialMessage = '', onchange }: {
    initialCases?: CaseRecord[] | null;
    initialMessage?: string;
    onchange?: (records: CaseRecord[], state: ParentDomainCampaignSourceState) => void;
  } = $props();
  let cases = $state.raw<CaseRecord[]>(untrack(() => initialCases ?? []));
  let casesSourceState = $state<'loading' | 'ready' | 'unavailable'>(untrack(() => initialCases ? 'ready' : 'loading'));
  let caseMessage = $state(untrack(() => initialMessage || readCaseNavigationContext(page.url.searchParams.get('case'))?.message || ''));
  const CASE_PAGE_SIZE = 25;
  let pendingNoteCaseIds = $state<string[]>([]);
  let casesRefreshing = $state(false);
  let brandProfiles = $state<BrandProfile[]>([]);
  let brandProfilesUnavailable = $state(true);
  let casePage = $state(1);
  let statusFilter = $state<CaseViewFilters['status']>('');
  let dispositionFilter = $state<CaseViewFilters['disposition']>('');
  let caseSearch = $state('');
  let caseSort = $state<'updated' | 'domain' | 'status'>('updated');
  let expandedId = $state('');
  let showList = $state(true);
  const presentation = getContext<ConsolePresentationContext | undefined>(CONSOLE_PRESENTATION_CONTEXT);
  const bench = $derived(presentation?.current === 'bench');
  let filtersExpanded = $state(false);
  let caseRail = $state<HTMLElement>();
  // Scroll only the list; deep links and the detail view own page focus.
  $effect(() => {
    if (!showList || !expandedId || !caseRail) return;
    const current = caseRail.querySelector<HTMLElement>('[aria-current="page"]');
    if (current) {
      const visible = caseRail.getBoundingClientRect();
      const row = current.getBoundingClientRect();
      if (row.top < visible.top) caseRail.scrollTop += row.top - visible.top;
      else if (row.bottom > visible.bottom) caseRail.scrollTop += row.bottom - visible.bottom;
    }
  });
  let listHref = '/cases';
  const selectedCase = $derived(cases.find((record) => record.id === expandedId));
  let associationRetention = $state.raw<CaseAssociationRetention | null>(null);
  let retentionSaving = $state(false);
  $effect(() => {
    if (associationRetention && selectedCase?.id !== associationRetention.id && !retentionSaving) associationRetention = null;
  });
  let calibrationMode = $state(false);
  let tagMode = $state(false), tagCaseIds = $state<string[]>([]);
  const tagSelectionRevision = createDraftRevision(() => JSON.stringify(tagCaseIds));
  let noteDraft = $state('');
  let tagDraft = $state('');
  let tagExpected = $state<string[]>([]);
  let newDomain = $state('');
  let openingCase = $state(false);
  let draftInventoryOpen = $state(false);
  // The open inventory moves between the Case and the list. Retain only the
  // explicit read request, never entries or a revealed draft.
  let inventoryRequest: string | null = null;
  function setInventoryOpen(open: boolean) {
    draftInventoryOpen = open;
    if (!open) inventoryRequest = null;
  }
  function requestInventory() {
    inventoryRequest = currentBrowserWorkspaceId();
  }
  function resumeInventory() {
    return inventoryRequest !== null && inventoryRequest === currentBrowserWorkspaceId();
  }
  let evidenceCasesVisited = $state(false);
  let incidentDraftDirty = $state(false);
  trackTransientCaseDraft(() => incidentDraftDirty || Boolean(expandedId && (
    noteDraft.length || tagDraft !== tagExpected.join(', ')
  )));
  let incidentOpeningIntent: (() => boolean) | null = null;
  let calibrationCaseIds = $state<string[]>([]);
  let calibrationReview = $state.raw<RiskCalibrationExportPreview | null>(null);
  let calibrationExportBusy = $state(false);
  const calibrationWorkspace = new CalibrationExportWorkspace({
    preview: previewRiskCalibrationDataset,
    download: exportRiskCalibrationDataset,
    publish: state => { calibrationReview = state.preview; calibrationExportBusy = state.busy; },
    status: message => { caseMessage = message; },
  });
  let guidedDomains = $state<string[]>([]);
  let guidedDomainsTruncated = $state(false);
  let mounted = false;
  let navigationCancelled = false;
  beforeNavigate(({ from, to, cancel, willUnload }) => {
    navigationCancelled = false;
    const sameCase = !willUnload && from?.url.pathname === to?.url.pathname
      && from?.url.searchParams.get('case') && from.url.searchParams.get('case') === to?.url.searchParams.get('case');
    if (!sameCase && (hasUnprotectedCaseDrafts() || incidentDraftDirty)
      && (willUnload || !window.confirm('Some case edits are not saved. Leave and lose those edits?'))) {
      navigationCancelled = true;
      cancel();
    }
  });
  const existingCaseDomains = $derived(new Set(cases.map((record) => record.domain)));
  const currentFilters = $derived({ status: statusFilter, disposition: dispositionFilter, search: caseSearch, sort: caseSort });
  // The Dashboard count of open Cases opens this list, so the list must hold those Cases only.
  let openOnly = $state(false);
  const listedCases = $derived(openOnly ? cases.filter(record => !caseStatusIsClosed(record.status)) : cases);
  const filteredCases = $derived(filterCaseList(listedCases, currentFilters));
  const recheckQuestions = $derived(recheckPlanQuestions(filteredCases, new Date($reviewClock).toISOString()));
  let recheckPlanOpen = $state(false);
  const casePageCount = $derived(Math.max(1, Math.ceil(filteredCases.length / CASE_PAGE_SIZE)));
  const currentCasePage = $derived(Math.min(casePage, casePageCount));
  const pagedCases = $derived(filteredCases.slice((currentCasePage - 1) * CASE_PAGE_SIZE, currentCasePage * CASE_PAGE_SIZE));
  function focusControl(id: 'new-case' | 'case-files' | 'case-search') {
    const control = document.getElementById(id);
    const files = control?.closest('details');
    if (files) files.open = true;
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: 'center' });
  }
  function date(value: string | null): string {
    return formatEvidenceDate(value, 'Unknown time');
  }
  function setCasePage(value: number) {
    selectionRevision.changed();
    casePage = Math.min(casePageCount, Math.max(1, Math.trunc(value)));
  }
  function changeCaseView(change: () => void) {
    selectionRevision.changed();
    change();
    casePage = 1;
  }
  function showCasePage(record: CaseRecord) {
    const index = filteredCases.findIndex(item => item.id === record.id);
    if (index >= 0)
      casePage = Math.floor(index / CASE_PAGE_SIZE) + 1;
  }
  function caseTagDraft(record: CaseRecord) {
    return record.tags.join(', ');
  }
  function loadTagDraft(record: CaseRecord) {
    tagDraft = caseTagDraft(record);
    tagExpected = [...record.tags];
  }
  async function selectCase(record: CaseRecord, destination?: 'saved-notes') {
    selectionRevision.changed();
    if (destination === 'saved-notes') await navigateCaseUrl(caseSavedNotesHref(record.id));
    else await navigateCase(record.id);
  }
  async function returnToList(previousId = expandedId) {
    selectionRevision.changed();
    if (!await navigateCaseUrl(listHref)) return;
    await tick();
    const target = document.getElementById(`case-head-${previousId}`) ?? document.getElementById('new-case');
    const list = target?.closest<HTMLElement>('[data-case-workspace]');
    const nearby = target && list && target.getBoundingClientRect().bottom - list.getBoundingClientRect().top
      < window.innerHeight - (Number.parseFloat(getComputedStyle(list).scrollMarginTop) || 0) - 16;
    if (nearby) list.scrollIntoView({ block: 'start', behavior: 'instant' });
    else target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    target?.focus({ preventScroll: true });
  }
  async function focusCase(record: CaseRecord) {
    await tick();
    if (!mounted || expandedId !== record.id || page.url.hash.startsWith('#case-response-')
      || page.url.searchParams.get('response') === '1' || caseSourcePinNavigationId(page.url.hash) !== null
      || (record.notes.length && page.url.hash === `#${caseSavedNotesAnchor(record.id)}` && caseWorkspaceSection(page.url) === 'history')) return;
    const previous = study.places.find(place=>place.href===page.url.pathname+page.url.search);
    if (previous && !page.url.hash) {
      const heading = document.getElementById(`case-head-${record.id}`);
      if (heading && heading.getBoundingClientRect().top + window.scrollY >= previous.y) {
        heading.focus({ preventScroll: true });
      }
      restorePosition(previous.y, document.querySelector('[data-case-detail]'));
      return;
    }
    const target = document.getElementById(`case-head-${record.id}`);
    if (restoreSubmittedFocus(null, target, target?.closest('[data-case-workspace]'))) {
      target?.scrollIntoView({ block: 'center' });
    }
  }
  async function openGuidedCase(domain: string) {
    if (showIncidentChoices(domain)) return;
    const editorUnchanged = captureCaseOpeningIntent();
    const responseRequested = page.url.searchParams.get('response') === '1';
    let committed: Awaited<ReturnType<typeof openCase>>;
    try {
      committed = await openCase({ domain, source: 'monitor' });
    }
    catch (cause) {
      caseMessage = cause instanceof Error ? cause.message : 'Could not open the guided case.';
      return;
    }
    const { record, created } = committed;
    await reconcileCommittedCaseSnapshot(committed, created ? `Opened a new case for ${record.domain}.` : `Opened the existing case for ${record.domain}.`);
    if (!mounted || !editorUnchanged())
      return;
    selectConsoleCase(record.id);
    clearCaseFilters();
    casePage = 1;
    showCasePage(record);
    expandedId = record.id;
    loadTagDraft(record);
    noteDraft = '';
    await navigateCase(record.id, responseRequested);
  }
  function prunedNote(pruned: number) {
    return pruned ? ` (pruned ${pruned} old evidence snapshot${pruned === 1 ? '' : 's'} to stay within storage)` : '';
  }
  async function trackDomain() {
    if (openingCase)
      return;
    const unchanged = newCaseDraft.capture();
    const domain = newDomain.trim();
    if (!domain) {
      caseMessage = 'Enter a domain to track.';
      return;
    }
    if (showIncidentChoices(domain)) return;
    const editorUnchanged = captureCaseOpeningIntent();
    openingCase = true;
    try {
      let committed: Awaited<ReturnType<typeof openCase>>;
      try {
        committed = await openCase({ domain, source: 'monitor' });
      }
      catch (cause) {
        caseMessage = cause instanceof Error ? cause.message : 'Could not open the case.';
        return;
      }
      const { record, created } = committed;
      if (unchanged())
        newDomain = '';
      await reconcileCommittedCaseSnapshot(committed, created ? `Opened a new case for ${record.domain}.` : `${record.domain} already has a case.`);
      if (!mounted || !editorUnchanged())
        return;
      selectConsoleCase(record.id);
      clearCaseFilters();
      casePage = 1;
      showCasePage(record);
      expandedId = record.id;
      loadTagDraft(record);
      noteDraft = '';
      await navigateCase(record.id);
      if (unchanged())
        await focusCase(record);
    }
    finally {
      openingCase = false;
    }
  }
  function showIncidentChoices(domain: string): boolean {
    const matches = casesForDomain(cases, domain);
    if (matches.length < 2) return false;
    clearCaseFilters();
    caseSearch = matches[0]!.domain;
    casePage = 1;
    caseMessage = `${matches.length} cases use ${matches[0]!.domain}. Choose the intended incident below, or create a separate case.`;
    return true;
  }
  async function createIncident(input: CaseIncidentInput): Promise<CaseRecord | null> {
    incidentOpeningIntent = captureCaseOpeningIntent();
    let committed: Awaited<ReturnType<typeof createCaseIncident>>;
    try { committed = await createCaseIncident(input); }
    catch (cause) { caseMessage = cause instanceof Error ? cause.message : 'Could not create the incident case.'; return null; }
    await reconcileCommittedCaseSnapshot(committed, 'Created a separate incident case.');
    return committed.record;
  }
  async function openCreatedIncident(record: CaseRecord) {
    if (!mounted || !incidentOpeningIntent?.()) return;
    clearCaseFilters();
    await selectCase(record);
  }
  async function setStatus(record: CaseRecord, value: string) {
    try {
      const committed = await editCase(record.id, { status: value, expectedStatus: record.status });
      await reconcileCommittedCaseMutation(committed, `Set ${record.domain} to ${statusLabel(value)}.`);
    }
    catch (cause) {
      caseMessage = cause instanceof Error ? cause.message : 'Could not update the case.';
    }
  }
  async function setDisposition(record: CaseRecord, value: string) {
    try {
      const committed = await editCase(record.id, { disposition: value, expectedDisposition: record.disposition });
      await reconcileCommittedCaseMutation(committed, `Marked ${record.domain} as ${dispositionLabel(value)}.`);
    }
    catch (cause) {
      caseMessage = cause instanceof Error ? cause.message : 'Could not update the case.';
    }
  }
  async function setReviewReason(record: CaseRecord, value: string) {
    try {
      const committed = await editCase(record.id, { reviewReasonCode: value, expectedReviewReasonCode: record.reviewReasonCode ?? null });
      await reconcileCommittedCaseMutation(committed, `Updated the review reason for ${record.domain}.`);
    }
    catch (cause) {
      caseMessage = cause instanceof Error ? cause.message : 'Could not update the review reason.';
    }
  }
  async function changeBrandProfileAssociation(record: CaseRecord, profileId: string, operation: 'add' | 'remove', retention?: CaseAssociationRetention) {
    if (retentionSaving && !retention) return false;
    let persisted: CaseRecord;
    let committedCases: CaseRecord[] = [];
    let pruned = 0;
    try {
      const result = operation === 'add'
        ? await addCaseBrandProfileAssociation(record.id, profileId, retention)
        : await removeCaseBrandProfileAssociation(record.id, profileId, retention);
      persisted = result.record;
      committedCases = result.cases;
      pruned = result.pruned;
    }
    catch (cause) {
      if (cause instanceof CaseAssociationCapacityError) associationRetention = cause.retention;
      caseMessage = cause instanceof Error ? cause.message : `Could not ${operation} the brand profile association.`;
      return false;
    }
    try {
      await refreshCases();
      if (!mounted) return true;
      if (expandedId === persisted.id) showCasePage(persisted);
      caseMessage = `${operation === 'add' ? 'Added' : 'Removed'} an explicit brand profile association for ${persisted.domain}.${prunedNote(pruned)}`;
    }
    catch {
      if (!mounted) return true;
      installCommittedCaseSnapshot(committedCases, 'partial');
      if (expandedId === persisted.id) showCasePage(persisted);
      caseMessage = `Brand profile association saved for ${persisted.domain}, but cases could not be reread. The complete committed case snapshot is shown locally; reload to retry the workspace read.${prunedNote(pruned)}`;
    }
    associationRetention = null;
    return true;
  }
  async function restoreAssociationFocus(id: string) {
    await tick();
    if (!mounted || selectedCase?.id !== id) return;
    const select = document.getElementById(`case-brand-profile-${id}`);
    if (select instanceof HTMLSelectElement && !select.disabled) select.focus();
    else document.getElementById(`case-brand-associations-region-${id}`)?.focus();
  }
  async function cancelAssociationRetention() {
    if (!associationRetention || retentionSaving) return;
    const id = associationRetention.id;
    associationRetention = null;
    caseMessage = 'Association change cancelled. Saved cases were not changed.';
    await restoreAssociationFocus(id);
  }
  async function confirmAssociationRetention() {
    const retention = associationRetention;
    if (!retention || retentionSaving || selectedCase?.id !== retention.id) return;
    retentionSaving = true;
    try {
      if (await changeBrandProfileAssociation(selectedCase, retention.profileId, retention.operation, retention)) {
        await restoreAssociationFocus(retention.id);
      }
    } finally { retentionSaving = false; }
  }
  function exportRetentionSnapshot() {
    if (!associationRetention) return;
    try { exportCaseSnapshot(associationRetention.preview.current); caseMessage = 'Exported the reviewed case snapshot, including evidence awaiting your decision.'; }
    catch { caseMessage = 'The case export could not be downloaded. Saved cases were not changed.'; }
  }
  function addBrandProfileAssociation(record: CaseRecord, profileId: string) {
    return changeBrandProfileAssociation(record, profileId, 'add');
  }
  function removeBrandProfileAssociation(record: CaseRecord, profileId: string) {
    return changeBrandProfileAssociation(record, profileId, 'remove');
  }
  async function saveTags(record: CaseRecord) {
    const previous = [...tagExpected];
    const submittedDraft = tagDraft;
    const unchanged = tagRevision.capture();
    try {
      const next = submittedDraft.split(/[,\n]+/).map(value => value.trim()).filter(Boolean);
      if (previous.length === next.length && previous.every((tag, index) => tag === next[index])) {
        if (expandedId === record.id && unchanged()) tagDraft = previous.join(', ');
        return;
      }
      const committed = await editCaseTags(record.id, next, previous);
      if (expandedId === record.id) tagExpected = [...committed.record.tags];
      if (unchanged())
        tagDraft = caseTagDraft(committed.record);
      await reconcileCommittedCaseSnapshot(committed, `Updated tags for ${record.domain}.`, expandedId === record.id ? committed.record : null);
      registerAnalystUndo({
        kind: 'case_tags', action: 'Case tags updated', affectedRecord: record.domain,
        undo: async () => {
          const unchangedUndo = tagRevision.capture();
          const restored = await restoreCaseTags(committed.undo);
          if (expandedId === restored.record.id) tagExpected = [...restored.record.tags];
          if (expandedId === restored.record.id && unchangedUndo())
            tagDraft = caseTagDraft(restored.record);
          await reconcileCommittedCaseSnapshot(restored, `Restored the previous tags for ${record.domain}.`, expandedId === restored.record.id ? restored.record : null);
          return `Restored the previous tags for ${record.domain}.`;
        },
      });
    }
    catch (cause) {
      caseMessage = cause instanceof Error ? cause.message : 'Could not update tags.';
    }
  }
  async function addNote(record: CaseRecord) {
    if (pendingNoteCaseIds.includes(record.id))
      return;
    const unchanged = noteRevision.capture();
    const body = noteDraft.trim();
    if (!body) {
      caseMessage = 'A note cannot be empty.';
      return;
    }
    pendingNoteCaseIds = [...pendingNoteCaseIds, record.id];
    caseMessage = `Adding a note to ${record.domain}…`;
    try {
      let committed: Awaited<ReturnType<typeof addCaseNote>>;
      try {
        committed = await addCaseNote(record.id, body);
      }
      catch (cause) {
        caseMessage = cause instanceof Error ? cause.message : 'Could not add the note.';
        return;
      }
      if (unchanged())
        noteDraft = '';
      await reconcileCommittedCaseSnapshot(committed, `Added a note to ${record.domain}.`, expandedId === record.id ? committed.record : null);
    }
    finally {
      pendingNoteCaseIds = pendingNoteCaseIds.filter((id) => id !== record.id);
    }
  }
  async function downloadCases() {
    try {
      await exportCases();
    }
    catch (cause) {
      caseMessage = cause instanceof Error ? cause.message : 'Could not export cases.';
    }
  }
  function toggleCalibrationCase(record: CaseRecord, selected: boolean) {
    calibrationWorkspace.changed();
    calibrationCaseIds = selected ? [...new Set([...calibrationCaseIds, record.id])] : calibrationCaseIds.filter(id => id !== record.id);
  }
  const reviewCalibrationDataset = () => calibrationWorkspace.review(calibrationCaseIds);
  const downloadCalibrationDataset = () => calibrationWorkspace.confirm();
  async function removeCase(record: CaseRecord) {
    const expected = $state.snapshot(record);
    if (!confirm(`Delete the case for ${record.domain}? Its saved records and unsaved temporary work will be removed. Export anything you need first.`))
      return;
    const previousIndex = pagedCases.findIndex(item => item.id === record.id);
    const previousPage = currentCasePage;
    let committed: Awaited<ReturnType<typeof deleteCase>>;
    try {
      committed = await deleteCase(expected);
    }
    catch (cause) {
      caseMessage = cause instanceof Error ? cause.message : 'Could not delete the case.';
      return;
    }
    const returnAfterDeletion = expandedId === record.id;
    try {
      await refreshCases();
      caseMessage = `Deleted the case for ${record.domain}.`;
    }
    catch {
      installCommittedCaseSnapshot(committed.cases, 'partial');
      caseMessage = `Deleted the case for ${record.domain}. The change was saved, but cases could not be reread. The complete committed case snapshot is shown locally; reload to retry the workspace read.`;
    }
    if (mounted && returnAfterDeletion && (!expandedId || expandedId === record.id)) {
      const next = currentCasePage < previousPage ? pagedCases.at(-1) : pagedCases[Math.min(Math.max(0, previousIndex), pagedCases.length - 1)];
      await returnToList(next?.id ?? '');
    }
  }
  function clearCaseFilters() {
    statusFilter = '';
    dispositionFilter = '';
    caseSearch = '';
  }
  function onCasesImported(result: Awaited<ReturnType<typeof confirmCaseImport>>, message: string) {
    void reconcileCommittedCaseSnapshot(result, message);
  }
  function restoreGuidedQueueTarget() {
    if (page.url.hash !== '#case-review-queue')
      return;
    const target = document.getElementById('case-review-queue');
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  }
  const newCaseDraft = createDraftRevision(() => 'new-case');
  const tagRevision = createDraftRevision(() => expandedId);
  const noteRevision = createDraftRevision(() => expandedId);
  const selectionRevision = createDraftRevision(() => expandedId);
  function captureCaseOpeningIntent() {
    selectionRevision.changed();
    const selected = selectionRevision.capture();
    const note = noteRevision.capture();
    const tags = tagRevision.capture();
    const domain = newCaseDraft.capture();
    return () => selected() && note() && tags() && domain();
  }
  async function navigateCase(id: string, responseRequested = false) {
    const destination = `${caseWorkspaceHref(id)}${responseRequested ? '&response=1' : ''}`;
    return navigateCaseUrl(destination);
  }
  async function navigateCaseUrl(destination: string): Promise<boolean> {
    try {
      await goto(destination, { reset: false });
      return monitorRouteKey(new URL(page.url.href)) === monitorRouteKey(new URL(destination, page.url.href));
    } catch {
      if (!navigationCancelled) caseMessage = 'Could not open the requested case view. Your current form remains available.';
      return false;
    }
  }
  async function refreshCases() {
    // A save can finish after navigation; only the mounted workspace owns the refresh.
    if (!mounted) return;
    const hadSnapshot = casesSourceState === 'ready';
    casesRefreshing = true;
    try {
      installCommittedCaseSnapshot(await loadCases());
    }
    catch (cause) {
      if (!mounted) return;
      if (!hadSnapshot)
        casesSourceState = 'unavailable';
      const state = hadSnapshot ? 'partial'
        : cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_FUTURE_SCHEMA' ? 'future_schema' : 'unavailable';
      onchange?.(cases, state);
      throw cause;
    }
    finally {
      if (mounted) casesRefreshing = false;
    }
  }
  function installCommittedCaseSnapshot(records: CaseRecord[], state: ParentDomainCampaignSourceState = 'ready') {
    if (!mounted) return;
    cases = records;
    casesSourceState = 'ready';
    const retainedIds = calibrationCaseIds.filter(id => records.some(record => record.id === id));
    if (retainedIds.length !== calibrationCaseIds.length) calibrationWorkspace.changed();
    calibrationCaseIds = retainedIds;
    if (expandedId && !records.some(record => record.id === expandedId))
      expandedId = '';
    onchange?.(records, state);
  }
  async function reconcileCommittedCaseSnapshot(committed: {
    cases: CaseRecord[];
    pruned: number;
  }, success: string, record: CaseRecord | null = null) {
    try {
      await refreshCases();
      if (!mounted) return;
      if (record && expandedId === record.id)
        showCasePage(record);
      caseMessage = `${success}${prunedNote(committed.pruned)}`;
    }
    catch {
      if (!mounted) return;
      installCommittedCaseSnapshot(committed.cases, 'partial');
      if (record && expandedId === record.id)
        showCasePage(record);
      caseMessage = `${success} The change was saved, but cases could not be reread. The complete committed case snapshot is shown locally; reload to retry the workspace read.${prunedNote(committed.pruned)}`;
    }
  }
  async function reconcileCommittedCaseMutation(committed: Awaited<ReturnType<typeof editCase>>, success: string) {
    await reconcileCommittedCaseSnapshot(committed, success, committed.record);
  }
  function toggleTagCase(record: CaseRecord, selected: boolean) {
    if (casesRefreshing) return;
    tagSelectionRevision.changed();
    if (!selected) tagCaseIds = tagCaseIds.filter(id => id !== record.id);
    else if (!tagCaseIds.includes(record.id) && tagCaseIds.length < MAX_CASE_BATCH_MUTATIONS) tagCaseIds = [...tagCaseIds, record.id];
  }
  function clearTagSelection() { tagSelectionRevision.changed(); tagCaseIds = []; }
  async function previewTagBatch(intent: CaseTagBatchIntent) {
    await refreshCases();
    return prepareCaseTagBatch(cases, intent);
  }
  async function applyTagBatch(preview: CaseTagBatchPreview) {
    const committed = await editCaseTagBatch(preview);
    if (mounted) {
      try { await reconcileCommittedCaseSnapshot(committed, `Tags saved for ${committed.changed} cases; ${committed.unchanged} already matched.`); }
      catch { caseMessage = `Tags saved for ${committed.changed} cases, but the visible workspace could not be reconciled. Reload to review the saved records; do not repeat the write.`; }
    }
    return committed;
  }
  let appliedRouteKey = '';
  async function applyCaseTarget(currentUrl: URL, routeKey: string) {
    if (routeKey === appliedRouteKey || casesSourceState === 'loading')
      return;
    const target = monitorRouteTarget(currentUrl);
    selectionRevision.changed();
    appliedRouteKey = routeKey;
    if (casesSourceState !== 'ready')
      return;
    if (target.kind === 'case') {
      const record = cases.find(record => record.id === target.id);
      if (!record) {
        expandedId = '';
        selectConsoleCase(null);
        caseMessage = 'That case is not available in this workspace. Choose a retained case or import its workspace archive.';
        return;
      }
      if (expandedId === record.id) {
        if (monitorRouteKey(new URL(page.url.href)) === routeKey) recordVisitedConsoleCase(record.id, caseWorkspaceSection(currentUrl));
        return;
      }
      selectConsoleCase(record.id);
      showCasePage(record);
      if (expandedId !== record.id) {
        expandedId = record.id;
        loadTagDraft(record);
        noteDraft = '';
      }
      await tick();
      if (monitorRouteKey(new URL(page.url.href)) !== routeKey)
        return;
      recordVisitedConsoleCase(record.id, caseWorkspaceSection(currentUrl));
      await focusCase(record);
      return;
    }
    expandedId = '';
    selectConsoleCase(null);
    listHref = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
    openOnly = currentUrl.searchParams.get('status') === 'open';
    guidedDomains = [];
    guidedDomainsTruncated = false;
    if (target.kind === 'investigation') {
      const guide = loadInvestigationGuide();
      const carried = guide?.recipeId === 'brand_sweep' ? (guide.focusDomain ? [guide.focusDomain] : []) : guide?.reviewDomains ?? [];
      guidedDomains = [...new Set([...carried, target.domain].filter(Boolean))];
      guidedDomainsTruncated = Boolean(guide?.reviewDomainsTruncated);
      await tick();
      if (monitorRouteKey(new URL(page.url.href)) === routeKey && target.restoreQueue)
        restoreGuidedQueueTarget();
    }
    else if (target.kind === 'domain') {
      newDomain = target.domain;
      caseSearch = target.domain;
    }
  }
  $effect(() => {
    const currentUrl = new URL(page.url.href);
    const routeKey = monitorRouteKey(currentUrl);
    cases;
    casesSourceState;
    untrack(() => {
      void applyCaseTarget(currentUrl, routeKey);
    });
  });
  onMount(() => {
    mounted = true;
    const preloadController = new AbortController();
    preloadBestEffort(() => import('#lib/components/CaseDetail.svelte'), preloadController.signal);
    void refreshCases().catch(cause => {
      caseMessage = cause instanceof Error ? cause.message : 'Could not read saved cases.';
    });
    void loadProfiles().then(profiles => {
      brandProfiles = profiles;
      brandProfilesUnavailable = false;
    }).catch(() => {
      brandProfilesUnavailable = true;
    });
    return () => {
      mounted = false;
      calibrationWorkspace.dispose();
      preloadController.abort();
    };
  });
</script>
<section class="case-workspace" data-case-workspace aria-label="Cases" aria-busy={casesRefreshing}>
  {#if !selectedCase}
    <PageHeading guide="casework" eyebrow="Respond" title="Cases">
      {#if casesSourceState === 'ready' && cases.length}
        <div class="case-start">
          <button type="button" class="primary" onclick={() => focusControl('new-case')}>New Case</button>
          <button type="button" class="btn" onclick={() => focusControl('case-files')}>Import or export <IntelligenceIcon name="arrow-down" size={16} /></button>
        </div>
      {/if}
    </PageHeading>
  {/if}
  {#if caseMessage}<p class="message" role="status" aria-label="Case workspace action status" aria-live="polite" aria-atomic="true">{caseMessage}</p>{/if}
  {#if associationRetention}
    <CaseStorageReview retention={associationRetention} busy={retentionSaving} confirm={confirmAssociationRetention}
      cancel={cancelAssociationRetention} exportSnapshot={exportRetentionSnapshot} />
  {/if}
  {#if casesSourceState === 'ready'}
    {#snippet drafts()}
      <details class="draft-inventory-disclosure" bind:open={() => draftInventoryOpen, setInventoryOpen}>
        <summary class="utility-action">Draft inventory</summary>
        {#if draftInventoryOpen}<DeferredSurface load={() => import('#lib/components/CaseDraftInventory.svelte')} props={{ requestInventory, resumeInventory }}
          loadingLabel="Opening draft inventory…" unavailableLabel="The draft inventory could not be opened. Saved drafts have not changed." />{/if}
      </details>
    {/snippet}
    {#if casesRefreshing}
      <p class="refresh-status" role="status" aria-live="polite">Refreshing cases while the last readable snapshot remains available.</p>
    {/if}
    {#if selectedCase}
      <div class={['case-reading', { 'with-list': cases.length > 1 && showList && !bench }]}>
        {#if cases.length > 1 && showList && !bench}
          <nav class="case-rail" aria-label="Switch Case">
            <div class="rail-title">Cases <span>{filteredCases.length} of {cases.length}</span></div>
            {#if !filteredCases.some(record => record.id === expandedId)}
              <p>This Case is outside the current filters.</p>
            {/if}
            <div class="rail-records" bind:this={caseRail}>
              {#each pagedCases as record (record.id)}
                <a href={caseWorkspaceHref(record.id)} aria-current={record.id === expandedId ? 'page' : undefined}
                  onclick={event => {
                    if (!handlesLocalLink(event)) return;
                    event.preventDefault();
                    if (expandedId !== record.id) void selectCase(record);
                  }}>
                  <strong>{record.title || record.domain}</strong>
                  {#if record.title}<span>{record.domain}</span>{/if}
                  <small>Case …{caseNumber(record.id).slice(-8)} · {statusLabel(record.status)}</small>
                </a>
              {/each}
            </div>
            {#if casePageCount > 1}
              <div class="toolbar">
                <button type="button" class="btn small" disabled={currentCasePage === 1} onclick={() => setCasePage(currentCasePage - 1)}>Previous</button>
                <span>{currentCasePage} / {casePageCount}</span>
                <button type="button" class="btn small" disabled={currentCasePage === casePageCount} onclick={() => setCasePage(currentCasePage + 1)}>Next</button>
              </div>
            {/if}
          </nav>
        {/if}
        <div class="reading-pane">
          {#snippet switchList()}
            {#if cases.length > 1 && !bench}
              <button type="button" class="btn small show-list" aria-expanded={showList} onclick={() => showList = !showList}>{showList ? 'Hide list' : 'Show list'}</button>
            {/if}
          {/snippet}
      {#key selectedCase.id}
        <DeferredSurface load={() => import('#lib/components/CaseDetail.svelte')}
          loadingLabel="Opening case…" unavailableLabel="The case detail could not be loaded. Your saved case has not changed."
          onready={() => selectedCase && focusCase(selectedCase)}
          props={{ record: selectedCase, allRecords: cases, bench, drafts, switchList, tagDraft, setTagDraft: (value: string) => { tagRevision.changed(); tagDraft = value; },
            noteDraft, setNoteDraft: (value: string) => { noteRevision.changed(); noteDraft = value; }, pendingNoteCaseIds,
            selectCase, returnToList, setStatus, setDisposition, setReviewReason, addBrandProfileAssociation, removeBrandProfileAssociation,
            saveTags, addNote, removeCase, refreshCases, installCommittedCaseSnapshot, setMessage: (value: string) => caseMessage = value,
            brandProfiles, brandProfilesUnavailable }} />
      {/key}
        </div>
      </div>
    {:else}
      {#if guidedDomains.length}
        <DeferredSurface load={() => import('#lib/components/GuidedCaseQueue.svelte')}
          loadingLabel="Loading guided case queue…" unavailableLabel="The guided case queue could not be loaded."
          onready={restoreGuidedQueueTarget}
          props={{ domains: guidedDomains, existingDomains: existingCaseDomains, truncated: guidedDomainsTruncated, openDomain: openGuidedCase }} />
      {/if}
      {#if cases.length}
        <!-- Filters, saved views and tag organisation act on existing Cases, so an empty workspace omits them. -->
        <CaseFilters bind:expanded={filtersExpanded}
          status={statusFilter} setStatus={(value) => changeCaseView(() => statusFilter = value)}
          disposition={dispositionFilter} setDisposition={(value) => changeCaseView(() => dispositionFilter = value)}
          search={caseSearch} setSearch={(value) => changeCaseView(() => caseSearch = value)}
          sort={caseSort} setSort={(value) => changeCaseView(() => caseSort = value)}
          statusOptions={CASE_STATUSES} dispositionOptions={CASE_DISPOSITIONS}
          clear={() => changeCaseView(clearCaseFilters)} matchedCount={filteredCases.length} totalCount={cases.length} />
        {#if openOnly}<p class="open-only"><span>Open Cases only. {cases.length - listedCases.length} closed {cases.length - listedCases.length === 1 ? 'Case is' : 'Cases are'} left out.</span> <a class="text-link" href="/cases">Show all Cases</a></p>{/if}
        <div class="list-tools">
          <CaseSavedViews filters={currentFilters} onapply={(view) => changeCaseView(() => {
            statusFilter = view.status; dispositionFilter = view.disposition; caseSearch = view.search; caseSort = view.sort;
          })} />
          {#if recheckQuestions.some(question => question.state === 'due' || question.state === 'unanswered')}
            {const dueRechecks = $derived(recheckQuestions.filter(question => question.state === 'due').length)}
            <details class="advanced-case-tools" id="recheck-plan" bind:open={recheckPlanOpen}>
              <summary>Plan missing rechecks · {dueRechecks} due</summary>
              {#if recheckPlanOpen}<DeferredSurface load={() => import('#lib/components/CaseRecheckPlan.svelte')} props={{ records: filteredCases, questions: recheckQuestions, filtered: filteredCases.length !== cases.length }}
                loadingLabel="Opening the recheck plan…" unavailableLabel="The recheck plan could not be opened. Your Cases have not changed." />{/if}
            </details>
          {/if}
          <details class="advanced-case-tools" bind:open={tagMode}>
            <summary class="utility-action">Organise Case tags{tagCaseIds.length ? ` · ${tagCaseIds.length} selected` : ''}</summary>
            <CaseTagBatch selectedIds={tagCaseIds} disabled={casesRefreshing} onclear={clearTagSelection} captureSelection={tagSelectionRevision.capture} onpreview={previewTagBatch} onapply={applyTagBatch} />
          </details>
        </div>
        <CaseList
          records={pagedCases} {selectCase} {calibrationMode} {calibrationCaseIds} {toggleCalibrationCase} formatDate={date}
          {tagMode} {tagCaseIds} {toggleTagCase} tagSelectionDisabled={casesRefreshing}
          currentPage={currentCasePage} pageCount={casePageCount} setPage={setCasePage} />
      {/if}

      <div class={['manage-cases card', { populated: cases.length > 0 }]} role="group" aria-label="Case tools">
        {#if !cases.length}
          <div class="case-welcome empty-state">
            <InvestigationSketch scene="records" />
            <div>
              <h2>No cases yet</h2>
              <p>Start below, import a Case or <a href="/lookup">run a Lookup</a>.</p>
              <a href="/demo#case-practice">Try a practice Case</a>
            </div>
          </div>
        {/if}
        <CaseWorkspaceToolbar
          domain={newDomain} setDomain={(value) => { newCaseDraft.changed(); newDomain = value; }}
          {trackDomain} {openingCase} caseCount={cases.length} calibrationSelectedCount={calibrationCaseIds.length}
          {downloadCases} {reviewCalibrationDataset} {onCasesImported} />
        {@render drafts()}
        <CaseIncidentForm records={cases} initialDomain={newDomain} create={createIncident} created={openCreatedIncident} ondirty={(dirty) => incidentDraftDirty = dirty} />
        <details class="draft-inventory-disclosure" ontoggle={e => { if (e.currentTarget.open) evidenceCasesVisited = true; }}>
          <summary>Evidence-first Cases</summary>
          {#if evidenceCasesVisited && isLocalApplication()}<p>Evidence-first Cases are available in browser workspaces only. This filesystem workspace supports domain Cases and their attachments.</p>
          {:else if evidenceCasesVisited}<DeferredSurface load={() => import('#lib/components/EvidenceCaseWorkspace.svelte')} props={{}}
            loadingLabel="Opening evidence Cases…" unavailableLabel="Evidence Cases could not be opened. Saved work has not changed." />{/if}
        </details>
        {#if calibrationReview}
          <DeferredSurface load={() => import('#lib/components/CalibrationExportReview.svelte')}
            loadingLabel="Loading calibration export review…" unavailableLabel="Calibration export review could not be loaded."
            props={{ preview: calibrationReview, busy: calibrationExportBusy, confirm: downloadCalibrationDataset,
              cancel: () => calibrationWorkspace.cancel() }} />
        {/if}
        <DeferredSurface load={() => import('#lib/components/ExternalFindingsImport.svelte')}
          loadingLabel="Loading external-findings import…" unavailableLabel="External-findings import could not be loaded."
          props={{ cases, oncomplete: refreshCases, oncommitted: installCommittedCaseSnapshot, onmessage: (value: string) => caseMessage = value }} />
        <details class="advanced-case-tools">
          <summary>Advanced Case tools</summary>
          {#if cases.length}<button class="btn" type="button" aria-pressed={calibrationMode} onclick={() => { calibrationWorkspace.cancel(); calibrationMode = !calibrationMode; }}>{calibrationMode ? 'Finish selecting calibration Cases' : 'Select Cases for calibration export'}</button>{/if}
          <DeferredSurface load={() => import('#lib/components/RiskCalibrationDashboard.svelte')} props={{}}
            loadingLabel="Loading risk-calibration reference…" unavailableLabel="Risk-calibration reference could not be loaded." />
        </details>
        {#if cases.length}
          <button type="button" class="btn return-to-filter" onclick={() => focusControl('case-search')}>Back to Case search</button>
        {/if}
      </div>
    {/if}
  {:else}
    <LocalCollectionState state={casesSourceState}
      loadingTitle="Opening saved cases" loadingDetail="Reading case records from this workspace."
      title="Cases unavailable" detail={`Saved cases could not be read, so the count, empty state, imports, and mutations remain unavailable. ${unavailableNextStep(['cases'], () => 'Reload to retry without overwriting unknown saved work.')}`} />
  {/if}
</section>

<style>
  .case-workspace { min-width:0; container: case-space / inline-size; scroll-margin-top:calc(var(--console-toolbar-height) + var(--space-3)); }
  .reading-pane { min-width:0; }
  .case-workspace :global(#case-search) { scroll-margin-top:calc(var(--console-toolbar-height) + 2rem); }
  .case-rail,.show-list { display:none; }
  @container case-space (width >= 63rem) {
    .case-reading.with-list { display:grid; grid-template-columns:clamp(14rem,22%,19rem) minmax(0,1fr); gap:var(--section-gap); align-items:start; }
    .show-list { display:inline-flex; }
    .case-rail {
      position:sticky;
      top:calc(var(--console-toolbar-height) + var(--space-3));
      max-height:calc(100dvh - var(--console-toolbar-height) - 2rem);
      display:flex;
      flex-direction:column;
      border-inline-end:1px solid var(--border);
      padding-inline-end:var(--space-3);
      gap:var(--space-2);
      font-size:var(--text-xs);
      color:var(--muted);
    }
    .case-rail p { margin:0; }
    .rail-title { display:flex; align-items:baseline; justify-content:space-between; font:700 var(--text-md) var(--font-heading); color:var(--text); }
    .rail-title span { font:var(--text-xs) var(--font-sans); color:var(--muted); }
    .rail-records { min-height:0; overflow:auto; }
    .rail-records a { display:grid; gap:4px; padding:var(--review-row-padding); border-radius:var(--radius-sm); text-decoration:none; overflow-wrap:anywhere; }
    .rail-records a:hover { background:var(--panel-raised); }
    .rail-records a:focus-visible { outline-offset:-3px; }
    .rail-records a[aria-current] { background:var(--selection-surface); box-shadow:inset 3px 0 var(--interface-accent); color:var(--text); }
    .rail-records small { font-size:var(--text-2xs); color:var(--muted); }
  }
  .case-workspace > :global(.heading) { min-block-size:44px; align-items:center; }
  .case-start,.list-tools{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;min-width:0}
  .case-start button,.return-to-filter{min-height:44px;font-size:var(--text-sm);font-weight:620}
  .return-to-filter{margin-top:10px}
  .open-only{display:flex;flex-wrap:wrap;align-items:center;gap:0 10px;margin:4px 0 0;color:var(--muted);font-size:var(--text-sm)}.open-only a{display:inline-flex;min-height:44px;align-items:center}
  .list-tools{font-size:var(--text-xs);border-bottom:1px solid var(--border);margin-bottom:6px}
  .list-tools .advanced-case-tools{border:0;margin:0;padding:0;min-width:0}
  .list-tools .advanced-case-tools[open]{flex-basis:100%}
  .list-tools .advanced-case-tools>summary{min-height:44px;align-content:center;font-size:inherit}
  .manage-cases { min-width:0; padding:var(--card-pad); }
  .manage-cases.populated { margin-top:var(--section-gap); }
  .case-welcome { display:grid; justify-items:start; gap:var(--space-2); margin-bottom:var(--section-gap); }
  .case-welcome p { margin:5px 0 0; color:var(--muted); font-size:var(--text-sm); line-height:1.55; }
  .case-welcome a { display:inline-block; color:var(--interface-accent); }
  @media(max-width:600px){
    .case-welcome{margin-bottom:10px}
    .case-welcome :global(svg){display:none}
    .case-welcome p{font-size:var(--text-xs)}
    .case-welcome a{font-size:inherit}
  }
  .manage-cases > :global(details) { min-width:0; margin:0; padding:0; border:0; border-top:1px solid var(--border); }
  .manage-cases > :global(details[open]) { padding-bottom:var(--space-3); }
  .manage-cases > :global(details > summary) { cursor:pointer; min-height:48px; padding:12px 0; align-content:center; font:650 var(--text-sm)/1.5 var(--font-sans); }
  .manage-cases > :global(details > summary:hover) { color:var(--interface-accent); }
  .refresh-status { margin: 10px 2px; color: var(--muted); font-size: var(--text-xs); }
  .advanced-case-tools { margin: 16px 0; padding-block: 12px; border-block: 1px solid var(--border); }
  .advanced-case-tools summary { cursor: pointer; font: 650 var(--text-sm) var(--font-heading); }
  .advanced-case-tools > button { margin-top: 12px; }
  .draft-inventory-disclosure{margin-block:12px;min-width:0}
  .reading-pane .draft-inventory-disclosure{margin:0}
  .reading-pane .draft-inventory-disclosure[open]{flex-basis:100%}
  .draft-inventory-disclosure>summary{cursor:pointer;min-height:44px;display:list-item;align-content:center;font-weight:650}
  .message { color: var(--accent); font-size: var(--text-sm); overflow-wrap: anywhere; }
</style>
