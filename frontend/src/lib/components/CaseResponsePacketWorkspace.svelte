<script lang="ts">
  import CaseRouteGuidance from './CaseRouteGuidance.svelte';
  import CaseQualityReview from './CaseQualityReview.svelte';
  import { recoverDialogFocus } from '#lib/dialog-focus.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { assertCasePacketCurrent } from '#lib/case-review-package.ts';
  import { horizontalKeyboardScroll } from '#lib/horizontal-keyboard-scroll.ts';
  import { onDestroy, onMount, tick } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView, type ConsoleReferenceScope } from '#lib/console-workflow-state.ts';
  import CaseEvidenceFact from './CaseEvidenceFact.svelte';
  import CasePacketPrintPreview from './CasePacketPrintPreview.svelte';
  import CasePacketDisclosure from './CasePacketDisclosure.svelte';
  import CasePacketAttachmentReview from './CasePacketAttachmentReview.svelte';
  import CaseEvidenceLineage from './CaseEvidenceLineage.svelte';
  import CaseDisclosureComparison from './CaseDisclosureComparison.svelte';
  import CaseSentPacketComparison from './CaseSentPacketComparison.svelte';
  import CaseResponseScope from './CaseResponseScope.svelte';
  import { caseRecordedDeliveries } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { prepareCaseReportPreview, type CaseReportPreview } from '../../../../packages/cases/case-report-preview.mts';
  import { buildCaseResponseReviewInputs } from '../../../../packages/cases/case-response-packet.mts';
  import { deliveryReceiptForPacket, type CaseDeliveryPacketReceipt } from '../../../../packages/cases/case-packet-correction.mts';
  import { caseEvidenceChoiceName } from '#lib/analysis/case-evidence-presentation.ts';
  import { casePacketApprovalState, type PacketApprovalTarget } from '#lib/analysis/case-packet-approval.ts';
  import { createCasePacketReviewSession, type CasePacketReviewState } from '#lib/controllers/case-packet-review.ts';
  import { caseInvestigationContext } from '../../../../packages/cases/case-incident-context.mts';
  import { caseResponseIncidentUrlDefaults } from '../../../../packages/cases/case-workflow-metadata.mts';
  import { caseTypeSummary } from '../../../../packages/cases/case-type-presentation.mts';
  import { MAX_RESPONSE_SELECTED_EVIDENCE } from '../../../../packages/contracts/case-portability.mts';
  import type { CaseRecord } from '../cases.ts';
  import {
    buildCaseResponsePacket,
    buildCaseResponsePreflight,
    buildCaseResponseReadiness,
    buildCaseResponseReviewDigest,
    buildResponsePacketProfilePreview,
    CASE_RESPONSE_PACKET_VERSION,
    CASE_RESPONSE_PREFLIGHT_EVIDENCE_SCOPE,
    caseResponsePacketFilename,
    RESPONSE_AUTHORISATION_CONFIRMATION_IDS,
    RESPONSE_PACKET_PROFILES,
    RESPONSE_READINESS_STATES,
    type CaseResponsePacket,
    type CaseResponsePacketInput,
    type ResponsePacketProfileId,
    type ResponseReadinessState,
  } from '#lib/analysis/case-response-packet.ts';
  import { handoffStage } from '#lib/analysis/case-handoff-stage.ts';
  import type { CaseResponseStage } from '#lib/analysis/case-response-stage.ts';
  import { isoFromUtcInput, utcInputFromIso, utcDateTimeInputAttributes, list } from '#lib/analysis/case-response-form-values.ts';
  import { responseRouteFreshness } from '../../../../packages/cases/response-route-freshness.mts';

  let {
    record,
    visible,
    onmessage,
    onstagechange,
    onpacketexported,
  }: {
    record: CaseRecord;
    visible: boolean;
    onmessage: (message: string) => void;
    onstagechange: (stage: CaseResponseStage) => void;
    onpacketexported: (exported: Readonly<{ caseId: string; actionId: string; actionSignature: string; responseContext: string; exportedAt: string; digestSha256: string; packetReceipt?: CaseDeliveryPacketReceipt }>) => void | Promise<void>;
  } = $props();

  let packetCategory = $state('');
  let packetProfile = $state<ResponsePacketProfileId>('internal_soc');
  let packetAffectedParty = $state('');
  let packetUrls = $state('');
  let packetHarm = $state('');
  let packetObservedAt = $state('');
  let packetActionId = $state('');
  let packetSelectedEvidenceIds = $state<string[]>([]);
  let packetInfrastructureState = $state<ResponseReadinessState>('not_provided');
  let packetInfrastructureDetail = $state('');
  let packetInfrastructureLimitations = $state('');
  let packetAuthorityState = $state<ResponseReadinessState>('not_provided');
  let packetAuthorityDetail = $state('');
  let packetAuthorityLimitations = $state('');
  let packetContradictionsState = $state<ResponseReadinessState>('not_provided');
  let packetContradictionsDetail = $state('');
  let packetContradictionsLimitations = $state('');
  let packetSourceLimitationsState = $state<ResponseReadinessState>('not_provided');
  let packetSourceLimitationsDetail = $state('');
  let packetSourceLimitations = $state('');
  let packetArtefactLabel = $state('');
  let packetArtefactMediaType = $state('image/png');
  let packetArtefactCapturedAt = $state('');
  let packetArtefactSource = $state('Analyst-supplied capture metadata');
  let packetArtefactDigest = $state('');
  let packetArtefactByteLength = $state('');
  let packetArtefactLimitations = $state('');
  const packetWizardSteps = Object.freeze([
    'Prepare',
    'Review',
    'Export and record',
  ] as const);
  let packetWizardStep = $state(1);
  let packetOpen = $state(false);
  let packetElement = $state<HTMLDetailsElement>();
  type PacketOperation = Readonly<{
    generation: number;
    caseId: string;
    phase: number;
    scope: ConsoleReferenceScope;
    kind: 'authorisation' | 'other';
  }> & { outputStarted: boolean };
  let operationGeneration = 0;
  let activeOperation = $state.raw<PacketOperation | null>(null);
  const packetBusy = $derived(activeOperation !== null);
  let defaultsAppliedRecordId = $state('');
  let packetCategoryEdited = $state(false);
  let packetUrlsEdited = $state(false);
  let packetActionEdited = $state(false);
  let packetEvidenceEdited = $state(false);
  let lastPacketExport = $state<(Parameters<typeof onpacketexported>[0] & { materialSignature: string }) | null>(null);
  type PreparedPacket = Readonly<{
    built: Awaited<ReturnType<typeof buildCaseResponsePacket>>;
    signature: string;
    caseId: string;
    domain: string;
    actionId: string | null;
    actionSignature: string;
    responseContext: string;
    generatedAt: string;
  }>;
  let manualPreview = $state.raw<PreparedPacket | null>(null);
  let complaintVisible = $state(false);
  let printPreview = $state.raw<PreparedPacket | null>(null);
  let printTrigger = $state<HTMLButtonElement>();
  let previewFreshnessChanged = $state(false);
  let disclosureOpen = $state(false), disclosureNotes = $state(false);
  let sentComparisonOpen = $state(false);
  let sentComparison = $state<ReturnType<typeof CaseSentPacketComparison>>();
  let comparisonLaunch = 0;
  let disclosurePair = $state.raw<{ internal: CaseReportPreview; recipient: PreparedPacket; notes: boolean } | null>(null);
  let disclosureGeneration = 0, disposed = false;
  let previousDisclosureContext: string | null = null;
  function disclosureContext() {
    return visible && packetOpen && packetWizardStep === 3 && disclosureOpen
      ? JSON.stringify([disclosureNotes, previewFreshnessChanged, packetHandoffSignature()]) : 'closed';
  }
  function clearDisclosures() { disclosureGeneration++; disclosurePair = null; }
  function replaceManualPreview(prepared: PreparedPacket, showComplaint = true) {
    if (manualPreview !== prepared) clearDisclosures();
    manualPreview = prepared;
    complaintVisible = showComplaint;
  }
  function sameScope(left: ConsoleReferenceScope, right: ConsoleReferenceScope) {
    return left.workspaceId !== null && left.workspaceId === right.workspaceId && left.generation === right.generation;
  }
  function packetIsOpen() { return !disposed && visible && packetOpen && Boolean(packetElement?.isConnected && packetElement.open); }
  function operationIsCurrent(operation: PacketOperation) {
    return activeOperation === operation && operation.generation === operationGeneration && packetIsOpen()
      && operation.caseId === record.id && operation.phase === packetWizardStep
      && sameScope(operation.scope, captureConsoleReferenceScope());
  }
  function beginPacketOperation(kind: PacketOperation['kind'] = 'other'): PacketOperation | null {
    if (packetBusy || !packetIsOpen()) return null;
    const scope = captureConsoleReferenceScope();
    if (scope.workspaceId === null) return null;
    return activeOperation = {
      generation: ++operationGeneration, caseId: record.id, phase: packetWizardStep, scope, kind, outputStarted: false,
    };
  }
  function finishPacketOperation(operation: PacketOperation) {
    if (activeOperation === operation) activeOperation = null;
  }
  const reviewSession = createCasePacketReviewSession({
    context: () => ({ record, input: packetInput(false), signature: packetMaterialSignature() }),
    canAuthorise: (): boolean => packetApproval.canAuthorise,
    operations: { begin: beginPacketOperation, current: operationIsCurrent, finish: finishPacketOperation },
    changed: state => { reviewState = state; },
    message: message => onmessage(message),
    phase: setPacketWizardStep,
  });
  let reviewState = $state.raw<CasePacketReviewState>(reviewSession.snapshot());
  function invalidatePacketWork(announce = false) {
    const cancelled = activeOperation;
    if (cancelled?.kind === 'authorisation') reviewSession.interrupt();
    operationGeneration++;
    activeOperation = null;
    printPreview = null;
    clearDisclosures();
    if (announce && cancelled && !cancelled.outputStarted && !disposed)
      onmessage('Packet preparation cancelled. Nothing was downloaded or copied.');
  }
  // Console scope changes cover the existing workspace/session clearing paths.
  // They are independent of harmless changes to pinned reference contents.
  onMount(() => {
    let scope = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (!sameScope(scope, next)) {
        invalidatePacketWork();
        manualPreview = null; complaintVisible = false; lastPacketExport = null;
      }
      scope = next;
    });
  });
  beforeNavigate(() => invalidatePacketWork());
  onDestroy(() => { disposed = true; invalidatePacketWork(); });
  $effect(() => {
    const operation = activeOperation;
    if (operation && (!visible || !packetOpen || operation.caseId !== record.id || operation.phase !== packetWizardStep)) invalidatePacketWork();
  });
  $effect(() => {
    const context = disclosureContext();
    if (previousDisclosureContext !== null && context !== previousDisclosureContext) clearDisclosures();
    previousDisclosureContext = context;
  });
  const previewIsCurrent = $derived(Boolean(manualPreview && !previewFreshnessChanged && manualPreview.signature === packetHandoffSignature()));

  const packetReview = $derived.by(() => {
    const input = packetInput();
    const now = new Date().toISOString();
    const preflight = buildCaseResponsePreflight(record, input, now);
    const material = preflight.canExport ? buildCaseResponseReviewInputs(record, input, now) : null;
    return {
      now,
      preflight, material,
      readiness: material?.readiness ?? buildCaseResponseReadiness(record, input, now),
    };
  });
  const packetPreflight = $derived(packetReview.preflight);
  const packetEvidenceCheck = $derived(packetPreflight.checks.find((check) => check.id === 'evidence_pins'));
  const packetEvidenceCount = $derived(record.evidencePins.filter((pin) => packetSelectedEvidenceIds.includes(pin.id)).length);
  const packetProfilePreview = $derived(buildResponsePacketProfilePreview(record, packetInput()));
  const packetReadiness = $derived(packetReview.readiness);
  const packetReviewIsCurrent = $derived(Boolean(reviewState.digest) && reviewState.signature === packetMaterialSignature());
  const selectedPacketAction = $derived(record.actions.find((action) => action.id === packetActionId) ?? null);
  const investigationContext = $derived(caseInvestigationContext(record));
  const incidentDefaults = $derived(caseResponseIncidentUrlDefaults(record));
  const packetConfirmationsComplete = $derived(RESPONSE_AUTHORISATION_CONFIRMATION_IDS.every((id) => reviewState.confirmations[id]));
  const packetApproval = $derived(casePacketApprovalState({
    preflight: packetPreflight,
    readiness: packetReadiness,
    reviewPresent: Boolean(reviewState.digest),
    reviewCurrent: packetReviewIsCurrent,
    confirmationsComplete: packetConfirmationsComplete,
    confirmed: Boolean(reviewState.confirmedAt),
    interrupted: reviewState.interrupted,
  }));
  const stage = $derived(handoffStage(packetPreflight, packetApproval));

  $effect(() => onstagechange(stage));
  $effect(() => {
    if (printPreview && (!visible || !packetOpen || packetWizardStep !== 3 || printPreview.signature !== packetHandoffSignature() || previewFreshnessChanged)) {
      void closePrintablePacket();
      onmessage('The prepared report is no longer current. Review the packet inputs and prepare it again.');
    }
  });
  $effect(() => {
    if (!visible || !packetOpen) return;
    if (defaultsAppliedRecordId !== record.id) {
      // The parent keys this component by Case identity. Its fresh flags must
      // not erase edits made before the native disclosure event is delivered.
      const latestDecision = [...record.decisions].reverse().find((decision) => decision.evidencePinIds.length);
      const retainedIds = new Set(record.evidencePins.map((pin) => pin.id));
      if (!packetEvidenceEdited) packetSelectedEvidenceIds = latestDecision?.evidencePinIds.filter((id) => retainedIds.has(id)) ?? [];
      if (!packetActionEdited) packetActionId = record.actions.length === 1 ? record.actions[0]?.id ?? '' : '';
    }
    if (!packetUrlsEdited) packetUrls = incidentDefaults.urls.join('\n');
    if (!packetCategoryEdited) packetCategory = caseTypeSummary(record).slice(0, 80);
    defaultsAppliedRecordId = record.id;
  });

  function packetInput(includeAuthorisation = true): CaseResponsePacketInput {
    const artefactReferences = packetArtefactDigest.trim() ? [{
      label: packetArtefactLabel,
      mediaType: packetArtefactMediaType,
      capturedAt: isoFromUtcInput(packetArtefactCapturedAt),
      source: packetArtefactSource,
      digestSha256: packetArtefactDigest,
      byteLength: packetArtefactByteLength ? Number(packetArtefactByteLength) : null,
      limitations: list(packetArtefactLimitations),
    }] : [];
    return {
      profile: packetProfile,
      category: packetCategory,
      affectedParty: packetAffectedParty,
      abusiveUrls: packetUrls,
      observedHarm: packetHarm,
      observedAt: isoFromUtcInput(packetObservedAt),
      actionId: packetActionId || null,
      selectedEvidencePinIds: packetSelectedEvidenceIds,
      readiness: {
        infrastructureResponsibility: {
          state: packetInfrastructureState,
          detail: packetInfrastructureDetail,
          limitations: list(packetInfrastructureLimitations),
        },
        authorityReview: {
          state: packetAuthorityState,
          detail: packetAuthorityDetail,
          limitations: list(packetAuthorityLimitations),
        },
        contradictionsReview: {
          state: packetContradictionsState,
          detail: packetContradictionsDetail,
          limitations: list(packetContradictionsLimitations),
        },
        sourceLimitations: {
          state: packetSourceLimitationsState,
          detail: packetSourceLimitationsDetail,
          limitations: list(packetSourceLimitations),
        },
      },
      artefactReferences,
      ...(includeAuthorisation ? {
        authorisation: {
          reviewedInputDigestSha256: reviewState.digest,
          confirmedAt: reviewState.confirmedAt,
          confirmations: reviewState.confirmations,
        },
      } : {}),
    };
  }

  function packetMaterialSignature(): string {
    return JSON.stringify({ record, input: packetInput(false) });
  }

  function packetHandoffSignature(): string {
    return JSON.stringify({ record, input: packetInput() });
  }

  async function prepareManualPacket(usePreview: boolean, operation: PacketOperation): Promise<PreparedPacket | null> {
    const signature = packetHandoffSignature();
    const generatedAt = new Date().toISOString();
    if (usePreview && manualPreview) {
      const preview = manualPreview;
      if (previewFreshnessChanged || preview.signature !== signature) throw new Error('The prepared packet preview is out of date. Refresh it before copying or exporting.');
      const digest = await buildCaseResponseReviewDigest(record, packetInput(false), generatedAt);
      if (!operationIsCurrent(operation)) return null;
      if (signature !== packetHandoffSignature()) throw new Error('The packet inputs changed while the handoff was being prepared. Nothing was downloaded or copied.');
      if (Date.parse(generatedAt) < Date.parse(preview.generatedAt)
        || digest !== preview.built.json.authorisation.reviewedInputDigestSha256) {
        previewFreshnessChanged = true;
        throw new Error('Evidence or route freshness changed after the preview. Refresh it and review its current authorisation before copying or exporting.');
      }
      await assertCasePacketCurrent(record);
      if (!operationIsCurrent(operation)) return null;
      if (signature !== packetHandoffSignature()) throw new Error('The packet inputs changed while the handoff was being prepared. Nothing was downloaded or copied.');
      return preview;
    }
    const action = record.actions.find((item) => item.id === packetActionId);
    const context = { caseId: record.id, domain: record.domain, actionId: action?.id ?? null, actionSignature: JSON.stringify(action) ?? '', responseContext: JSON.stringify(record) };
    const built = await buildCaseResponsePacket(record, packetInput(), generatedAt);
    if (!operationIsCurrent(operation)) return null;
    if (usePreview) await assertCasePacketCurrent(record);
    if (!operationIsCurrent(operation)) return null;
    if (signature !== packetHandoffSignature()) throw new Error('The packet inputs changed while the handoff was being prepared. Nothing was downloaded or copied.');
    return { built, signature, generatedAt, ...context };
  }

  async function previewManualComplaint(focusComplaint = true) {
    const operation = beginPacketOperation(); if (!operation) return;
    try {
      const prepared = await prepareManualPacket(false, operation);
      if (!prepared || !operationIsCurrent(operation)) return;
      replaceManualPreview(prepared, focusComplaint || complaintVisible);
      previewFreshnessChanged = false;
      onmessage(`Prepared the exact ${prepared.built.json.authorisation.status} ${focusComplaint ? 'manual complaint preview' : 'response packet for packaging'}. Nothing was copied, downloaded or submitted.`);
      if (!focusComplaint) return;
      await tick();
      if (operationIsCurrent(operation)) document.getElementById(`manual-complaint-${operation.caseId}`)?.focus({ preventScroll: true });
    } catch (cause) {
      if (operationIsCurrent(operation)) onmessage(cause instanceof Error ? cause.message : 'Could not prepare the manual complaint preview.');
    } finally {
      finishPacketOperation(operation);
    }
  }

  async function validatePackagePacket(packet: CaseResponsePacket) {
    const prepared = manualPreview;
    if (prepared?.built.json !== packet) throw new Error('The packet copy changed. Prepare and review it again before packaging.');
    const operation = beginPacketOperation();
    if (!operation) throw new DOMException('Packet preparation cancelled.', 'AbortError');
    try {
      const current = await prepareManualPacket(true, operation);
      if (current !== prepared || !operationIsCurrent(operation)) throw new DOMException('Packet preparation cancelled.', 'AbortError');
    } finally { finishPacketOperation(operation); }
  }

  async function comparePreparedDisclosures() {
    if (packetBusy || !visible || !packetOpen || packetWizardStep !== 3 || !disclosureOpen) return;
    const operation = beginPacketOperation(); if (!operation) return;
    const context = disclosureContext(); previousDisclosureContext = context;
    const request = ++disclosureGeneration, signature = packetHandoffSignature(), notes = disclosureNotes;
    const detached = structuredClone(record), sourceIdentity = JSON.stringify(detached);
    disclosurePair = null;
    try {
      const prepared = await prepareManualPacket(true, operation);
      if (!prepared || !operationIsCurrent(operation) || request !== disclosureGeneration || !disclosureOpen
        || context !== disclosureContext()
        || notes !== disclosureNotes || signature !== packetHandoffSignature()
        || prepared.responseContext !== sourceIdentity) return;
      const internal = prepareCaseReportPreview(detached, { includeNotes: notes, includeAttribution: true, applicationVersion: __WHOISLEUTH_VERSION__ }, prepared.generatedAt);
      if (internal.sourceIdentity !== prepared.responseContext) throw new Error('The prepared source representations differ. Prepare the current Case again.');
      replaceManualPreview(prepared); disclosurePair = { internal, recipient: prepared, notes };
      onmessage('Prepared an analyst-only disclosure comparison. Recipient packet bytes and selections are unchanged.');
    } catch (cause) {
      if (operationIsCurrent(operation) && request === disclosureGeneration) onmessage(cause instanceof Error ? cause.message : 'The disclosure comparison could not be prepared.');
    } finally { finishPacketOperation(operation); }
  }

  function rememberPacketExport(prepared: PreparedPacket) {
    const { built, caseId, actionId, actionSignature, generatedAt } = prepared;
    lastPacketExport = actionId && actionSignature ? {
      caseId, actionId, actionSignature, responseContext: prepared.responseContext, materialSignature: prepared.signature,
      exportedAt: generatedAt, digestSha256: built.json.integrity.digestSha256,
      ...(built.json.authorisation.status === 'authorised' && built.json.escalationHistory.find(action => action.actionId === actionId)?.responseObjects?.length
        ? { packetReceipt: deliveryReceiptForPacket(built.json) } : {}),
    } : null;
  }

  function rememberPackagedPacket(packet: CaseResponsePacket) {
    if (packetIsOpen() && packetWizardStep === 3 && previewIsCurrent && manualPreview?.built.json === packet) rememberPacketExport(manualPreview);
  }

  async function downloadPacket(format: 'json' | 'md' | 'txt') {
    const operation = beginPacketOperation(); if (!operation) return;
    lastPacketExport = null;
    try {
      const prepared = await prepareManualPacket(true, operation);
      if (!prepared || !operationIsCurrent(operation)) return;
      const { built, domain, generatedAt } = prepared;
      const content = format === 'json'
        ? JSON.stringify(built.json, null, 2)
        : format === 'md'
          ? built.markdown
          : built.email;
      if (!operationIsCurrent(operation)) return;
      operation.outputStarted = true;
      downloadLocalFile(new Blob([content], {
        type: format === 'json' ? 'application/json' : format === 'md' ? 'text/markdown' : 'text/plain',
      }), caseResponsePacketFilename(domain, format, generatedAt));
      if (!operationIsCurrent(operation)) return;
      rememberPacketExport(prepared);
      onmessage(`Exported a ${built.json.authorisation.status} ${format === 'txt' ? 'plain-text email draft' : format.toUpperCase()} response packet. Nothing was submitted.`);
    } catch (cause) {
      if (operationIsCurrent(operation)) onmessage(cause instanceof Error ? cause.message : 'Could not prepare the response packet.');
    } finally {
      finishPacketOperation(operation);
    }
  }

  async function previewPrintablePacket() {
    const operation = beginPacketOperation(); if (!operation) return;
    try {
      const prepared = await prepareManualPacket(true, operation);
      if (!prepared || !operationIsCurrent(operation)) return;
      replaceManualPreview(prepared);
      printPreview = prepared;
    } catch (cause) {
      if (operationIsCurrent(operation)) onmessage(cause instanceof Error ? cause.message : 'Could not prepare the printable packet.');
    } finally {
      finishPacketOperation(operation);
    }
  }

  async function validatePrintablePacket(prepared: PreparedPacket) {
    const operation = beginPacketOperation();
    if (!operation) throw new Error('Open the current packet review before printing.');
    try {
      const current = await prepareManualPacket(true, operation);
      if (!operationIsCurrent(operation) || current !== prepared || printPreview !== prepared) throw new Error('The prepared report changed. Open the current report before printing.');
    } finally { finishPacketOperation(operation); }
  }

  async function closePrintablePacket(prepared = printPreview) {
    if (printPreview !== prepared) return;
    if (activeOperation) invalidatePacketWork();
    printPreview = null;
    const generation = operationGeneration, caseId = record.id;
    await tick();
    if (generation === operationGeneration && record.id === caseId && !printPreview && packetIsOpen() && packetWizardStep === 3) recoverDialogFocus(printTrigger);
  }

  function printablePacketHandlers(prepared: PreparedPacket) {
    // Native close can arrive after the rendered branch has been removed.
    // Capture the value, rather than reading a disposed template derivation.
    return { onvalidate: () => validatePrintablePacket(prepared), onclose: () => void closePrintablePacket(prepared) };
  }

  async function copyEmail() {
    const operation = beginPacketOperation(); if (!operation) return;
    try {
      const prepared = await prepareManualPacket(true, operation);
      if (!prepared || !operationIsCurrent(operation)) return;
      const { built } = prepared;
      operation.outputStarted = true;
      await navigator.clipboard.writeText(built.email);
      if (!operationIsCurrent(operation)) return;
      onmessage(prepared.signature === packetHandoffSignature()
        ? `Copied the ${built.json.authorisation.status} response email draft. Nothing was submitted.`
        : 'Copied the prepared response draft, but the inputs changed while clipboard access completed. Review the current inputs before using that earlier copy. Nothing was submitted.');
    } catch (cause) {
      if (operationIsCurrent(operation)) onmessage(cause instanceof Error ? cause.message : 'Clipboard access was unavailable.');
    } finally {
      finishPacketOperation(operation);
    }
  }

  async function continueToDeliveryRecord() {
    if (!lastPacketExport || packetBusy || !packetIsOpen()) return;
    if (lastPacketExport.materialSignature !== packetHandoffSignature()) {
      lastPacketExport = null;
      onmessage('The Case or packet inputs changed after export. Review and export the current packet before using its digest in a delivery record.');
      return;
    }
    await onpacketexported(lastPacketExport);
  }

  async function setPacketWizardStep(value: number, focusPhase = true) {
    const phase = Math.max(1, Math.min(packetWizardSteps.length, Math.trunc(value)));
    if (phase !== packetWizardStep) { invalidatePacketWork(true); sentComparisonOpen = false; }
    packetWizardStep = phase;
    const generation = operationGeneration, caseId = record.id;
    await tick();
    if (!focusPhase || generation !== operationGeneration || record.id !== caseId || !packetIsOpen() || packetWizardStep !== phase) return;
    const phaseTarget = [1, 4, 8][phase - 1];
    document.getElementById(`packet-wizard-step-${caseId}-${phaseTarget}`)?.focus({ preventScroll: true });
  }

  export async function openComparisonForDelivery(key: string, focusOwner: Element | null) {
    if (!visible || disposed || !caseRecordedDeliveries(record).some(item => item.key === key)) return;
    if (packetBusy) { onmessage('Finish the current packet action before opening a delivery comparison.'); return; }
    const request = ++comparisonLaunch, caseId = record.id, scope = captureConsoleReferenceScope();
    packetOpen = true;
    const transition = setPacketWizardStep(3, false);
    const generation = operationGeneration;
    sentComparisonOpen = true;
    await transition;
    if (request !== comparisonLaunch || generation !== operationGeneration || record.id !== caseId
      || !packetIsOpen() || !sentComparisonOpen || !sameScope(scope, captureConsoleReferenceScope())) return;
    await sentComparison?.selectRecordedDelivery(key, focusOwner);
  }

  async function focusPacketReview(target: PacketApprovalTarget | 'matrix') {
    const caseId = record.id;
    const scope = captureConsoleReferenceScope();
    const row = packetApproval.readinessRow ?? 'authority_review';
    const phase = ['incident', 'evidence', 'recipient'].includes(target) ? 1 : target === 'export' ? 3 : 2;
    const transition = setPacketWizardStep(phase);
    const generation = operationGeneration;
    await transition;
    if (!packetIsOpen() || record.id !== caseId || generation !== operationGeneration
      || packetWizardStep !== phase || !sameScope(scope, captureConsoleReferenceScope())) return;
    if (target === 'matrix') {
      document.getElementById(`packet-readiness-matrix-${caseId}`)?.focus();
      return;
    }
    const panelNumber = { incident: 1, evidence: 2, recipient: 3, readiness: 5,
      review: 6, confirmations: 7, authorise: 7, export: 8 }[target];
    const panel = document.getElementById(`packet-wizard-step-${caseId}-${panelNumber}`);
    const selector = target === 'readiness' ? `[data-readiness="${row}"] select`
      : target === 'confirmations' ? 'input[type="checkbox"]:not(:checked):not(:disabled)'
        : target === 'authorise' || target === 'review' ? 'button:not(:disabled)'
          : target === 'export' ? '.actions > button.primary'
            : target === 'recipient' ? 'select'
              : target === 'evidence' ? 'input[type="checkbox"]'
                : 'input:invalid, textarea:invalid';
    (panel?.querySelector<HTMLElement>(selector) ?? panel)?.focus();
  }
</script>

{#if visible}
  <details class="response-packet" id={`case-response-preflight-${record.id}`} bind:this={packetElement} bind:open={packetOpen}
    ontoggle={event => { if (!event.currentTarget.open) { invalidatePacketWork(true); sentComparisonOpen = false; } }}>
    <summary>Prepare a reviewed abuse evidence packet</summary>
    <form class="response-form packet-form" onsubmit={(event) => event.preventDefault()}>
      <section class="approval-summary" aria-labelledby={`packet-approval-title-${record.id}`}>
        <strong id={`packet-approval-title-${record.id}`}>Packet authorisation status</strong>
        <p aria-live="polite">{packetApproval.message}</p>
        {#if packetApproval.contextNotice}<p class="history-warning">{packetApproval.contextNotice}</p>{/if}
        <div class="actions">
          <button class="btn" type="button" onclick={() => void focusPacketReview(packetApproval.target)} disabled={packetBusy}>{packetApproval.actionLabel}</button>
          <button class="btn" type="button" onclick={() => void focusPacketReview('matrix')} disabled={packetBusy}>View full readiness matrix</button>
        </div>
      </section>
      <nav class="packet-wizard-nav" aria-label="Response-packet phases">
        <ol>{#each packetWizardSteps as label, index}<li><button type="button" aria-current={packetWizardStep === index + 1 ? 'step' : undefined} onclick={() => void setPacketWizardStep(index + 1)}><span>{index + 1}</span>{label}</button></li>{/each}</ol>
      </nav>
      <dl class="handoff-summary" aria-label="Current handoff summary">
        <div><dt>Packet evidence</dt><dd>{packetReview.material ? `${packetReview.material.selectedEvidence.length} selected reference${packetReview.material.selectedEvidence.length === 1 ? '' : 's'}` : 'Complete required inputs to prepare the selected copy'}</dd></div>
        <div><dt>Supporting files</dt><dd>Not embedded in the packet. Prepare them separately in Review, or package both in Local handoff.</dd></div>
        <div><dt>Prepared preview</dt><dd>{manualPreview ? previewIsCurrent ? `${manualPreview.built.json.authorisation.status} · prepared ${manualPreview.generatedAt}` : 'Earlier preview needs a refresh' : 'Not prepared in this review'}</dd></div>
        <div><dt>Recorded response</dt><dd>{selectedPacketAction ? `Selected action: ${selectedPacketAction.state.replaceAll('_', ' ')}` : 'No action selected'}. Preparing or exporting does not record delivery.</dd></div>
      </dl>
      <p class="packet-guidance">Prepare and review a local packet, then deliver it yourself. Nothing is sent here. Date and time fields use UTC.</p>

      {#if packetWizardStep === 1}
        <section id={`packet-wizard-step-${record.id}-1`} class="wizard-panel" tabindex="-1" aria-labelledby={`packet-wizard-title-${record.id}-1`}>
          <header><div><p class="eyebrow">Prepare</p><h4 id={`packet-wizard-title-${record.id}-1`}>Intended recipient and incident</h4></div><span>Phase 1</span></header>
          <label class="field">Audience profile<select bind:value={packetProfile}>{#each RESPONSE_PACKET_PROFILES as profile}<option value={profile.id}>{profile.label}</option>{/each}</select></label>
          <section class="profile-preview" aria-labelledby={`profile-preview-title-${record.id}`}>
            <div><strong id={`profile-preview-title-${record.id}`}>{packetProfilePreview.label}</strong><span>{packetProfilePreview.audience}</span></div>
            <p><strong>Suggested subject:</strong> {packetProfilePreview.subject}</p>
            <div class="profile-columns">
              <section><strong>Included</strong><ul>{#each packetProfilePreview.includedEvidence as item}<li>{item}</li>{/each}</ul></section>
              <section><strong>Excluded</strong><ul>{#each packetProfilePreview.excludedEvidence as item}<li>{item}</li>{/each}</ul></section>
              <section><strong>Redactions</strong><ul>{#each packetProfilePreview.redactions as item}<li>{item}</li>{/each}</ul></section>
              <section><strong>Attachments and follow-up</strong><ul>{#each packetProfilePreview.attachments as item}<li>{item}</li>{/each}{#each packetProfilePreview.followUpFields as item}<li>{item}</li>{/each}</ul></section>
            </div>
            {#if packetProfilePreview.missingEvidence.length}<p class="profile-missing"><strong>Still needed:</strong> {packetProfilePreview.missingEvidence.join('; ')}</p>{/if}
          </section>
          <div class="two-columns"><label class="field">Abuse category<input bind:value={packetCategory} oninput={() => packetCategoryEdited = true} maxlength="80" required placeholder="Credential phishing"></label><label class="field">Affected party<input bind:value={packetAffectedParty} maxlength="200" required></label><label class="field">Observed at<input type="datetime-local" {...utcDateTimeInputAttributes} bind:value={packetObservedAt} required></label></div>
          <label class="field">Exact abusive HTTP(S) URLs <small>one per line</small><textarea bind:value={packetUrls} oninput={() => packetUrlsEdited = true} maxlength="42000" rows="3" required></textarea></label>
          {#if incidentDefaults.omitted}
            <p class="notice">The packet defaults include {incidentDefaults.urls.length} exact URLs. Additional URLs retained in this Case: {incidentDefaults.omitted}. Review which URLs belong in this packet.</p>
          {/if}
          {#if investigationContext?.urlRetention === 'origin_only'}<p class="notice">This Case retained only the Incident origin. Review and paste the exact URL deliberately if it belongs in this packet.</p>{/if}
          <label class="field">Observed harm<textarea bind:value={packetHarm} maxlength="2000" rows="3" required></textarea></label>
        </section>
      {/if}
      {#if packetWizardStep === 1}
        <section id={`packet-wizard-step-${record.id}-2`} class="wizard-panel" tabindex="-1" aria-labelledby={`packet-wizard-title-${record.id}-2`}>
          <header><div><p class="eyebrow">Prepare</p><h4 id={`packet-wizard-title-${record.id}-2`}>Evidence selection</h4></div><span>Selected material</span></header>
          <fieldset class="pin-references"><legend>Evidence selected for this exact packet</legend>{#if record.evidencePins.length}{#each record.evidencePins as pin, index}<label class="choice"><input type="checkbox" aria-label={caseEvidenceChoiceName(pin, index)} checked={packetSelectedEvidenceIds.includes(pin.id)} onchange={(event) => {
            packetEvidenceEdited = true;
            packetSelectedEvidenceIds = event.currentTarget.checked ? [...packetSelectedEvidenceIds, pin.id] : packetSelectedEvidenceIds.filter((id) => id !== pin.id);
          }}><CaseEvidenceFact {pin} /></label>{/each}{:else}<p class="notice">No evidence pins are retained in this Case. The draft will keep this unavailable.</p>{/if}</fieldset>
          {#if record.evidencePins.length}<p class={packetEvidenceCheck?.state === 'block' ? 'notice' : 'packet-guidance'} aria-live="polite">{packetEvidenceCheck?.state === 'block' ? packetEvidenceCheck.detail : `${packetEvidenceCount} of at most ${MAX_RESPONSE_SELECTED_EVIDENCE} selected.`}</p>{/if}
          <p class="packet-guidance">Selected references use response-packet v{CASE_RESPONSE_PACKET_VERSION}; no new evidence is collected.</p>
        </section>
      {/if}
      {#if packetWizardStep === 1}
        <section id={`packet-wizard-step-${record.id}-3`} class="wizard-panel" tabindex="-1" aria-labelledby={`packet-wizard-title-${record.id}-3`}>
          <header><div><p class="eyebrow">Prepare</p><h4 id={`packet-wizard-title-${record.id}-3`}>Action and recipient provenance</h4></div><span>Delivery context</span></header>
          <label class="field">Case action for this packet<select bind:value={packetActionId} onchange={() => packetActionEdited = true}><option value="">Select a retained Case action</option>{#each record.actions as action}<option value={action.id}>{action.type.replaceAll('_', ' ')} · {action.recipient} · {action.state.replaceAll('_', ' ')}</option>{/each}</select></label>
          {#if selectedPacketAction}<section class="profile-preview"><div><strong>{selectedPacketAction.recipient}</strong><span>{selectedPacketAction.type.replaceAll('_', ' ')}</span></div><p><strong>Source:</strong> {selectedPacketAction.contactSource}</p><p><strong>Route observed:</strong> {selectedPacketAction.routeObservedAt ?? 'Time unavailable'}</p>{#if selectedPacketAction.originActionId}<p><strong>Originating action:</strong> {selectedPacketAction.originActionId}</p>{/if}{#if selectedPacketAction.contactLimitations.length}<p><strong>Limitations:</strong> {selectedPacketAction.contactLimitations.join('; ')}</p>{/if}{#if selectedPacketAction.routeGuidance}<CaseRouteGuidance guidance={selectedPacketAction.routeGuidance} />{/if}</section>{:else}<p class="notice">Create and review a Case action first. Browser and blocklist destinations use a manually entered internal-review action; other profiles require the matching typed route.</p>{/if}
          {#if selectedPacketAction}<CaseResponseScope {record} actionId={selectedPacketAction.id} />{/if}
          {#if selectedPacketAction}<p class="notice">Route freshness: {responseRouteFreshness(selectedPacketAction.routeObservedAt, selectedPacketAction.routeReviewAfter, packetReview.now)} · review deadline or published expiry: {selectedPacketAction.routeReviewAfter ?? 'not recorded'}. Refresh recipient evidence in the Response decision stage; changing it invalidates this packet review.</p>{/if}
          <p class="notice">Only the selected action, its bounded origin lineage and its route are included. A published or analyst-supplied route does not establish ownership, authority, successful delivery, or recipient action.</p>
        </section>
      {/if}
      {#if packetWizardStep === 2}
        <section id={`packet-wizard-step-${record.id}-4`} class="wizard-panel" tabindex="-1" aria-labelledby={`packet-wizard-title-${record.id}-4`}>
          <header><div><p class="eyebrow">Review</p><h4 id={`packet-wizard-title-${record.id}-4`}>Privacy, redaction and optional capture</h4></div><span>Phase 2</span></header>
          {#if packetReview.material}<CasePacketDisclosure material={packetReview.material} {record} />{:else}<p>Complete the blocked incident, evidence and recipient inputs to preview the selected copy.</p>{/if}
          {#if packetReview.material}<CaseEvidenceLineage {record} pinIds={packetReview.material.selectedEvidence.map(pin => pin.id)} packet />{/if}
          {#if packetOpen && packetReview.material}<CasePacketAttachmentReview {record} material={packetReview.material} identity={packetMaterialSignature()} />{/if}
          <div class="privacy-review"><section><strong>Profile redactions</strong><ul>{#each packetProfilePreview.redactions as item}<li>{item}</li>{/each}</ul></section><section><strong>Profile exclusions</strong><ul>{#each packetProfilePreview.excludedEvidence as item}<li>{item}</li>{/each}</ul></section></div>
          <fieldset class="artefact-reference"><legend>Optional integrity-checked capture reference</legend><p class="notice">Retain metadata and SHA-256 only. Do not paste raw payloads, bodies, credentials, cookies, secrets, complete query-bearing URLs, or unnecessary personal data.</p><div class="two-columns"><label class="field">Label<input bind:value={packetArtefactLabel} maxlength="120"></label><label class="field">Media type<input bind:value={packetArtefactMediaType} maxlength="120"></label><label class="field">Captured at<input type="datetime-local" {...utcDateTimeInputAttributes} bind:value={packetArtefactCapturedAt}></label><label class="field">Source<input bind:value={packetArtefactSource} maxlength="120"></label><label class="field">SHA-256 digest<input bind:value={packetArtefactDigest} maxlength="64" pattern="[a-fA-F0-9]{64}"></label><label class="field">Byte length<input type="number" min="0" max="104857600" bind:value={packetArtefactByteLength}></label></div><label class="field">Limitations<textarea bind:value={packetArtefactLimitations} maxlength="2000" rows="2"></textarea></label></fieldset>
        </section>
      {/if}
      {#if packetWizardStep === 2}
        <section id={`packet-wizard-step-${record.id}-5`} class="wizard-panel" tabindex="-1" aria-labelledby={`packet-wizard-title-${record.id}-5`}>
          <header><div><p class="eyebrow">Review</p><h4 id={`packet-wizard-title-${record.id}-5`}>Readiness and limitations</h4></div><span>Decision boundary</span></header>
          <p class="packet-guidance">{CASE_RESPONSE_PREFLIGHT_EVIDENCE_SCOPE.limitation}</p>
          <CaseQualityReview {record} context="packet review" />
          <section class="preflight" aria-labelledby={`preflight-title-${record.id}`}><div><strong id={`preflight-title-${record.id}`}>Response preflight</strong><span class={`preflight-state state-${packetPreflight.status}`}>{packetPreflight.status.replaceAll('_', ' ')}</span></div><p>{packetPreflight.counts.pass} pass · {packetPreflight.counts.caution} caution · {packetPreflight.counts.block} block</p><ul>{#each packetPreflight.checks as check}<li data-state={check.state}><strong>{check.label}</strong><span>{check.detail}</span></li>{/each}</ul></section>
          <fieldset class="readiness-inputs">
            <legend>Explicit review inputs</legend>
            <div class="readiness-editor">
              <section data-readiness="infrastructure_responsibility">
                <strong>Infrastructure responsibility</strong>
                <label class="field">State<select bind:value={packetInfrastructureState}>{#each RESPONSE_READINESS_STATES as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
                <label class="field">Detail<input bind:value={packetInfrastructureDetail} maxlength="500"></label>
                <label class="field">Limitations<textarea bind:value={packetInfrastructureLimitations} maxlength="2000" rows="2"></textarea></label>
              </section>
              <section data-readiness="authority_review">
                <strong>Analyst authority</strong>
                <label class="field">State<select bind:value={packetAuthorityState}>{#each RESPONSE_READINESS_STATES as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
                <label class="field">Detail<input bind:value={packetAuthorityDetail} maxlength="500"></label>
                <label class="field">Limitations<textarea bind:value={packetAuthorityLimitations} maxlength="2000" rows="2"></textarea></label>
              </section>
              <section data-readiness="contradictions">
                <strong>Contradiction review</strong>
                <label class="field">State<select bind:value={packetContradictionsState}>{#each RESPONSE_READINESS_STATES as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
                <label class="field">Detail<input bind:value={packetContradictionsDetail} maxlength="500"></label>
                <label class="field">Limitations<textarea bind:value={packetContradictionsLimitations} maxlength="2000" rows="2"></textarea></label>
              </section>
              <section data-readiness="source_limitations">
                <strong>Source limitations review</strong>
                <label class="field">State<select bind:value={packetSourceLimitationsState}>{#each RESPONSE_READINESS_STATES as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
                <label class="field">Detail<input bind:value={packetSourceLimitationsDetail} maxlength="500"></label>
                <label class="field">Limitations<textarea bind:value={packetSourceLimitations} maxlength="2000" rows="2"></textarea></label>
              </section>
            </div>
          </fieldset>
          <section id={`packet-readiness-matrix-${record.id}`} class="readiness-matrix" tabindex="-1" aria-labelledby={`readiness-title-${record.id}`}>
            <div><strong id={`readiness-title-${record.id}`}>Profile-specific readiness matrix</strong><span>{packetReadiness.counts.complete} complete · {packetReadiness.counts.partial} partial · {packetReadiness.counts.stale} stale · {packetReadiness.counts.unavailable} unavailable · {packetReadiness.counts.not_provided} not provided</span></div>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -- the named overflow region provides keyboard access to every column -->
            <div class="table-wrap" role="region" aria-label="Response-packet readiness table" tabindex="0" {@attach horizontalKeyboardScroll}>
              <table>
                <thead><tr><th scope="col">Review input</th><th scope="col">State</th><th scope="col">Detail and limitations</th></tr></thead>
                <tbody>{#each packetReadiness.rows as row}
                  <tr><th scope="row">{row.label}{row.requiredForAuthorisation ? ' *' : ''}</th><td><span class={`readiness-state state-${row.state}`}>{row.state.replaceAll('_', ' ')}</span></td><td>{row.detail}{#if row.limitations.length}<small>{row.limitations.join('; ')}</small>{/if}</td></tr>
                {/each}</tbody>
              </table>
            </div>
            <small>* Required for authorisation. Partial and stale states remain visible and require deliberate freshness and limitation confirmation.</small>
          </section>
        </section>
      {/if}
      {#if packetWizardStep === 2}
        <section id={`packet-wizard-step-${record.id}-6`} class="wizard-panel authorisation" tabindex="-1" aria-labelledby={`packet-wizard-title-${record.id}-6`}>
          <header><div><p class="eyebrow">Bind current material</p><h4 id={`packet-wizard-title-${record.id}-6`}>Exact-input digest review</h4></div><span class={{ attention: !packetReviewIsCurrent }}>{packetReviewIsCurrent ? 'current review' : reviewState.digest ? 'review stale' : 'not reviewed'}</span></header>
          <p>Review the selected evidence, action-bound recipient scope, provenance, privacy and redactions, readiness, freshness, contradictions, and limitations. Then bind these exact current inputs to a response-packet v{CASE_RESPONSE_PACKET_VERSION} review digest.</p>
          <button class="btn" type="button" onclick={() => void reviewSession.review()} disabled={packetBusy || !packetPreflight.canExport}>Review and bind exact inputs</button>
          {#if reviewState.digest}<code>{reviewState.digest}</code>{/if}
          {#if reviewState.digest && !packetReviewIsCurrent}<p class="history-warning">Material inputs changed after review. The retained digest is stale; re-review before authorisation.</p>{/if}
        </section>
      {/if}
      {#if packetWizardStep === 2}
        <section id={`packet-wizard-step-${record.id}-7`} class="wizard-panel authorisation" tabindex="-1" aria-labelledby={`authorisation-title-${record.id}`}>
          <header><div><p class="eyebrow">Explicit decision</p><h4 id={`authorisation-title-${record.id}`}>Authorise exact bound inputs</h4></div><span class={{ attention: !packetApproval.authorised }}>{packetApproval.authorised ? 'authorised inputs' : 'draft · authorisation incomplete'}</span></header>
          {#if !packetReviewIsCurrent}<p class="history-warning">The exact current inputs do not have a current digest. Bind the current inputs above before confirming authorisation.</p>{/if}
          <fieldset class="confirmations" disabled={!packetReviewIsCurrent}><legend>Explicit confirmations</legend>{#each RESPONSE_AUTHORISATION_CONFIRMATION_IDS as id}<label class="choice"><input type="checkbox" checked={reviewState.confirmations[id]} onchange={(event) => reviewSession.confirm(id, event.currentTarget.checked)}><span>{id === 'selectedEvidence' ? 'I reviewed the exact selected evidence.' : id === 'recipientScope' ? 'I reviewed the recipient and scope.' : id === 'privacyRedactions' ? 'I reviewed privacy and redactions.' : id === 'analystAuthority' ? 'I confirm analyst authority for this scope.' : 'I reviewed evidence freshness and retained cautions.'}</span></label>{/each}</fieldset>
          <button class="btn" type="button" onclick={() => void reviewSession.authorise()} disabled={packetBusy || !packetApproval.canAuthorise}>Authorise exact bound inputs</button>
          <label class="field">Confirmation time<input type="datetime-local" {...utcDateTimeInputAttributes} value={utcInputFromIso(reviewState.confirmedAt)} readonly disabled={!packetReviewIsCurrent || !packetConfirmationsComplete}></label>
          <p class="notice">Authorisation applies only to the exact inputs bound to the current digest. It does not submit the packet or establish a provider outcome.</p>
        </section>
      {/if}
      {#if packetWizardStep === 3}
        <section id={`packet-wizard-step-${record.id}-8`} class="wizard-panel" tabindex="-1" aria-labelledby={`packet-wizard-title-${record.id}-8`}>
          <header><div><p class="eyebrow">Export and record</p><h4 id={`packet-wizard-title-${record.id}-8`}>Local handoff</h4></div><span>Phase 3</span></header>
          <p class="packet-guidance">Export a reviewed copy for manual delivery. Record submission and provider replies separately; neither proves that the reported content was removed.</p>
          <button class="btn" type="button" onclick={() => void previewManualComplaint()} disabled={packetBusy || !packetPreflight.canExport}>{complaintVisible ? 'Refresh manual complaint preview' : 'Preview manual complaint'}</button>
          <button class="btn" type="button" bind:this={printTrigger} onclick={() => void previewPrintablePacket()} disabled={packetBusy || !packetPreflight.canExport}>Preview printable report</button>
          <details class="internal-disclosure" bind:open={disclosureOpen} ontoggle={event => { if (!event.currentTarget.open) clearDisclosures(); }}>
            <summary>Compare disclosures — analyst only</summary>
            <p>This view can expose private values absent from the recipient packet. It is never included in printing or export.</p>
            <label class="choice"><input type="checkbox" bind:checked={disclosureNotes} onchange={clearDisclosures}> Include Case notes in the internal comparison</label>
            <button class="btn" type="button" onclick={() => void comparePreparedDisclosures()} disabled={packetBusy || !packetPreflight.canExport}>Compare actual prepared representations</button>
            {#if disclosurePair}<CaseDisclosureComparison internal={disclosurePair.internal} recipient={disclosurePair.recipient.built.json} />{/if}
          </details>
          {#if caseRecordedDeliveries(record).length}
            <details class="internal-disclosure" bind:open={sentComparisonOpen}>
              <summary>Compare with a sent packet</summary>
              {#if sentComparisonOpen}<CaseSentPacketComparison bind:this={sentComparison} {record} current={manualPreview && previewIsCurrent ? manualPreview.built.json : null} />{/if}
            </details>
          {/if}
          {#if manualPreview}
            {#if previewIsCurrent && complaintVisible}
              <label class="field">Exact manual complaint <small>Prepared {manualPreview.generatedAt} · {manualPreview.built.json.authorisation.status}. Copy and export use this prepared packet while its inputs and freshness remain unchanged.</small><textarea id={`manual-complaint-${record.id}`} class="manual-complaint" value={manualPreview.built.email} readonly rows="16" spellcheck="false"></textarea></label>
            {:else if !previewIsCurrent}
              <p class="history-warning" role="status">The prepared packet preview is out of date. Refresh it before copying or exporting.</p>
            {/if}
          {/if}
          <div class="actions"><button class="btn primary" type="button" onclick={() => void downloadPacket('json')} disabled={packetBusy || !packetPreflight.canExport}>Export JSON draft or authorised packet</button></div>
          {#if packetOpen && packetReview.material && record.attachments?.length}
            <CasePacketAttachmentReview {record} material={packetReview.material} identity={packetHandoffSignature()}
              packetHandoff={{ packet: previewIsCurrent ? manualPreview?.built.json ?? null : null, disabled: packetBusy,
                prepare: () => previewManualComplaint(false), validate: validatePackagePacket, onexported: rememberPackagedPacket }} />
          {/if}
          <details class="other-formats">
            <summary>Other export formats</summary>
            <div class="actions">
              <button class="btn" type="button" onclick={() => void downloadPacket('md')} disabled={packetBusy || !packetPreflight.canExport}>Export Markdown</button>
              <button class="btn" type="button" onclick={() => void downloadPacket('txt')} disabled={packetBusy || !packetPreflight.canExport}>Export email draft</button>
              <button class="btn" type="button" onclick={() => void copyEmail()} disabled={packetBusy || !packetPreflight.canExport}>Copy email draft</button>
            </div>
          </details>
          {#if lastPacketExport}
            <div class="delivery-handoff">
              <p>The exported packet digest can be carried into the selected Case action. This prepares a record only; append a submitted event after actual delivery.</p>
              <button class="btn" type="button" onclick={() => void continueToDeliveryRecord()} disabled={packetBusy}>Continue to record delivery</button>
            </div>
          {/if}
          <p class="wizard-status">{packetApproval.authorised ? packetApproval.message : 'The current packet remains a draft. Draft export retains that status explicitly.'}</p>
        </section>
      {/if}

      <div class="wizard-controls"><button class="btn" type="button" onclick={() => void setPacketWizardStep(packetWizardStep - 1)} disabled={packetWizardStep === 1}>Previous phase</button><span>Phase {packetWizardStep} of {packetWizardSteps.length}</span><button class="btn" type="button" onclick={() => void setPacketWizardStep(packetWizardStep + 1)} disabled={packetWizardStep === packetWizardSteps.length}>Next phase</button></div>
    </form>
  </details>
{/if}

{#if printPreview}
  <CasePacketPrintPreview packet={printPreview.built.json} {...printablePacketHandlers(printPreview)} />
{/if}

<style>
  .internal-disclosure{margin-block:1rem;padding:.75rem;min-width:0}@media print{.internal-disclosure{display:none!important}}
  .handoff-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 20px;margin:0;font:400 var(--text-xs)/1.55 var(--font-sans)}.handoff-summary div{min-width:0}.handoff-summary dt{font-weight:650}.handoff-summary dd{margin:4px 0 0;color:var(--muted);overflow-wrap:anywhere}.packet-guidance{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.6;overflow-wrap:anywhere}@media(max-width:600px){.handoff-summary{grid-template-columns:minmax(0,1fr)}}
  .response-packet{padding-inline:var(--card-pad);border-block:1px solid var(--border);background:var(--panel)}
  details{min-width:0;border-top:1px solid var(--border)}
  summary{padding:12px 4px;cursor:pointer;font:600 var(--text-sm) var(--font-sans);overflow-wrap:anywhere}
  header{display:flex;flex-wrap:wrap;align-items:start;justify-content:space-between;gap:10px}
  header>span{color:var(--muted);font:600 var(--text-2xs) var(--mono)}
  .response-form{display:grid;min-width:0;gap:16px;padding:8px 4px 16px}
  .two-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 20px}
  textarea,input:not([type='checkbox']),select{width:100%;min-width:0;max-width:100%}
  .manual-complaint{min-width:0;max-width:100%;resize:vertical;white-space:pre-wrap;overflow-wrap:anywhere;font-family:var(--mono);font-size:var(--text-xs);line-height:1.55}
  .field input[type="datetime-local"]{min-width:0;max-width:100%}
  .field small{color:var(--muted)}
  .pin-references,.contacts,.readiness-inputs,.artefact-reference,.confirmations{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:14px;margin:0;padding:16px 0 0;border:0;border-top:1px solid var(--border)}
  legend{padding-inline:0 12px;font:650 var(--text-sm) var(--font-sans)}
  .actions{display:flex;flex-wrap:wrap;gap:8px}
  .approval-summary{display:grid;min-width:0;gap:8px;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .approval-summary>p{margin:0;overflow-wrap:anywhere;font-size:var(--text-xs)}
  .readiness-matrix:focus-visible,.table-wrap:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .other-formats>.actions{padding:12px}
  .notice{margin:0;padding:9px 10px;border-left:3px solid var(--amber);background:rgb(var(--amber-rgb) / .06);color:var(--muted);font-size:var(--text-xs);line-height:1.6;overflow-wrap:anywhere}
  .history-warning{margin:7px 0;padding:8px;border-left:3px solid var(--amber);background:rgb(var(--amber-rgb) / .06);color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}
  .preflight{display:grid;gap:8px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .preflight>div{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .preflight>p{margin:0;color:var(--muted);font-size:var(--text-2xs)}
  .preflight-state{padding:4px 7px;border:1px solid var(--border);border-radius:999px;color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:capitalize}
  .preflight .state-ready_for_review{color:var(--success);border-color:rgb(var(--accent2-rgb) / .4)}
  .preflight .state-review_cautions{color:var(--amber);border-color:rgb(var(--amber-rgb) / .4)}
  .preflight .state-needs_input{color:var(--danger);border-color:rgb(var(--danger-rgb) / .4)}
  .preflight ul{display:grid;gap:5px;margin:0;padding:0;list-style:none}
  .preflight li{display:grid;grid-template-columns:minmax(110px,.35fr) minmax(0,1fr);gap:8px;padding:7px;border-left:3px solid var(--border);font-size:var(--text-2xs)}
  .preflight li[data-state="pass"]{border-color:var(--success)}
  .preflight li[data-state="caution"]{border-color:var(--amber)}
  .preflight li[data-state="block"]{border-color:var(--danger)}
  .preflight li span{color:var(--muted);line-height:1.45}
  .profile-preview{display:grid;min-width:0;gap:14px;padding-block:16px;border-block:1px solid var(--border)}
  .profile-preview>div:first-child{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:5px 12px}
  .profile-preview>div:first-child>strong{font:650 var(--text-sm) var(--font-sans)}
  .profile-preview>div:first-child>span,.profile-preview>p{color:var(--muted);font-size:var(--text-xs);line-height:1.6}
  .profile-preview>p{margin:0;overflow-wrap:anywhere}
  .profile-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 24px}
  .profile-columns section{min-width:0}
  .profile-columns strong{font:650 var(--text-xs) var(--font-sans)}
  .profile-columns ul{margin:6px 0 0;padding-left:20px;color:var(--muted);font-size:var(--text-xs);line-height:1.6}
  .profile-missing{padding:7px 8px;border-left:3px solid var(--amber);background:rgb(var(--amber-rgb) / .06)}
  .readiness-editor{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}
  .readiness-editor section{display:grid;align-content:start;min-width:0;gap:14px;padding-block:12px;border-top:1px solid var(--border)}
  .readiness-editor strong{font:650 var(--text-sm) var(--font-sans)}
  .readiness-matrix{display:grid;gap:8px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .readiness-matrix>div:first-child{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px}
  .readiness-matrix>div:first-child span{color:var(--muted);font-size:var(--text-2xs)}
  .table-wrap{max-width:100%;overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:var(--text-2xs)}
  th,td{min-width:0;padding:7px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top;overflow-wrap:anywhere}
  td small{display:block;margin-top:4px;color:var(--muted)}
  .readiness-state{display:inline-block;padding:3px 5px;border:1px solid var(--border);border-radius:999px;font:650 var(--text-2xs) var(--mono);white-space:nowrap}
  .readiness-state.state-complete{color:var(--success)}
  .readiness-state.state-partial,.readiness-state.state-stale{color:var(--amber)}
  .readiness-state.state-unavailable,.readiness-state.state-not_provided{color:var(--muted)}
  .packet-wizard-nav{min-width:0;max-width:100%;padding-block:4px}
  .packet-wizard-nav ol{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:0;padding:0;list-style:none}
  .packet-wizard-nav button{display:grid;width:100%;min-height:58px;gap:3px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);color:var(--muted);text-align:left;font:650 var(--text-xs) var(--font-sans);cursor:pointer;overflow-wrap:anywhere}
  .packet-wizard-nav button span{color:var(--accent)}
  .packet-wizard-nav button[aria-current='step']{background:var(--selection-surface);box-shadow:inset 3px 0 var(--interface-accent);color:var(--text)}
  .wizard-panel{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;gap:16px;padding-block:24px 8px;border-top:1px solid var(--border);scroll-margin-top:20px}
  .wizard-panel:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .wizard-panel header h4,.wizard-panel header p{margin:0}
  .wizard-panel header>span{color:var(--muted);font:650 var(--text-2xs) var(--mono)}
  .wizard-panel header>span.attention{color:var(--amber)}
  .privacy-review{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 24px}
  .privacy-review section{min-width:0;padding-top:12px;border-top:1px solid var(--border)}
  .privacy-review ul{margin:6px 0 0;padding-left:20px;color:var(--muted);font-size:var(--text-xs);line-height:1.6}
  .wizard-controls{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
  .wizard-controls span,.wizard-status{color:var(--muted);font:650 var(--text-2xs) var(--mono)}
  .delivery-handoff{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .delivery-handoff p{flex:1 1 280px;margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .authorisation>p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.6}
  .authorisation code{display:block;max-width:100%;padding:7px;background:var(--panel);font-size:var(--text-2xs);overflow-wrap:anywhere}
  .choice{display:flex;align-items:flex-start;gap:8px;min-width:0;padding-block:4px}
  .choice input{flex-shrink:0;margin-top:3px}
  .choice span{min-width:0;overflow-wrap:anywhere}
  @media(max-width:800px){.two-columns,.preflight li,.profile-columns,.readiness-editor,.privacy-review{grid-template-columns:minmax(0,1fr)}.actions .btn{flex:1 1 150px}th,td{min-width:135px}.wizard-controls .btn{flex:1 1 120px}.wizard-controls span{order:-1;flex:1 0 100%;text-align:center}}
  @media print{.response-packet{padding-inline:0;background:transparent}}
</style>
