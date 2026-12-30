// Pure, framework-neutral analyst-case records, evidence histories, bounded
// record normalization, and analyst updates.

import {
  caseInvestigationContext,
  normalizeCaseObjective,
  parseIncidentUrlContext,
} from './case-incident-context.mts';
import { selectExistingCase, type CaseOpenSelection } from './case-selection.mts';
import { emptyCaseWorkflowMetadata, updateCaseWorkflowMetadata } from './case-workflow-metadata.mts';
import { assertCaseResponseObject, readCaseResponseObject, readCaseResponseObjects, sameCaseResponseObject } from './case-response-object.mts';
import { correctionDelivery, readCasePacketCorrection, readCaseDeliveryPacketReceipt } from './case-packet-correction.mts';
import { readCaseWorkflowFields } from './case-workflow-migration.mts';
import {
  appendCaseAction,
  appendCaseAssertion,
  appendCaseClosure,
  appendCaseDecision,
  appendCaseEvidencePin,
  appendCaseEvidencePins,
  appendCaseManualTrailEvent,
  appendCaseObservedEffectReview,
  appendCaseSighting,
  buildCaseClosureLinkContext,
  normalizeCaseActions,
  normalizeCaseAssertions,
  normalizeCaseClosureHistory,
  normalizeCaseDecisions,
  normalizeCaseEvidencePins,
  normalizeCaseManualTrail,
  normalizeCaseObservedEffectHistory,
  normalizeCaseSightings,
  updateCaseAction,
  updateCaseAssertion,
  type CaseEvidenceRelationStance,
} from './case-response-model.mts';
import {
  MAX_CASES,
  MAX_NOTES_PER_CASE,
  type CaseEvidenceSnapshot,
  type CaseInput,
  type CasePatch,
  type CaseRecord,
} from './case-record-contracts.mts';
import { MAX_CASE_OBJECTIVE_LENGTH, MAX_RESPONSE_VALUE_LENGTH } from '../contracts/case-portability.mts';
import { caseRecordVersionInput } from './case-record-version-input.mts';
import { readCaseAnalystContext, recordCasePopularityRank } from './case-analyst-context.mts';
import { readCaseCheckpointReceipts, mergeCaseCheckpointReceipts } from './case-checkpoint-receipts.mts';
import { readCaseAttachments } from './case-attachment-model.mts';
import { readCaseEvidenceLinks, appendCaseEvidenceLink, withdrawCaseEvidenceLink } from './case-evidence-links.mts';
import { assertCurrentRecheckQuestion, assertRecheckNonReproduction, assertCaseObjectObservationOutcome, readCaseRecheckAnswerContext } from './case-recheck-model.mts';
import {
  caseDispositionSupportsDefensiveResponse,
  caseStatusIsClosed,
  caseStatusOptionsForDirectEdit,
  caseStatusRequiresClosure,
  isReviewedCaseDisposition,
  type ReviewedCaseDisposition,
} from './case-record-decisions.mts';
import {
  DEFAULT_EVIDENCE_SOURCE,
  EVIDENCE_SOURCE_SET,
  caseTimestampOrNull,
  deterministicId,
  makeId,
  normalizeDisposition,
  normalizeDomain,
  normalizeNoteBody,
  normalizeReviewReasonCode,
  normalizeNotes,
  normalizeSource,
  normalizeStatus,
  normalizeTags,
  objectRecord,
  safeId,
} from './case-record-core.mts';
import {
  assertCaseBrandProfileIds,
  normalizeCaseBrandProfileIds,
} from './case-brand-profile-references.mts';
import {
  normalizeEvidenceHistory,
} from './case-evidence-model.mts';
import {
  appendCaseInvestigationBranch,
  caseInvestigationBranchReferences,
  normalizeCaseInvestigationBranches,
  updateCaseInvestigationBranch,
} from './case-investigation-branch-model.mts';

export {
  caseDispositionSupportsDefensiveResponse,
  caseStatusIsClosed,
  caseStatusOptionsForDirectEdit,
  caseStatusRequiresClosure,
  isReviewedCaseDisposition,
};
export type { ReviewedCaseDisposition };

export { MAX_CASE_OBJECTIVE_LENGTH };
export * from './case-incident-context.mts';

// ---------------------------------------------------------------------------
// Case normalization
// ---------------------------------------------------------------------------

// A case's own source maps onto snapshot provenance for newly captured
// evidence. A hand-opened ('manual') case has no scan provenance.
function inferCaptureSource(caseSource: unknown): string {
  return typeof caseSource === 'string' && EVIDENCE_SOURCE_SET.has(caseSource) && caseSource !== 'import'
    ? caseSource
    : DEFAULT_EVIDENCE_SOURCE;
}

// Builds a case's bounded current-schema evidence history. Uses a lenient
// local fallback timestamp so recoverable current data always loads.
function normalizeCaseEvidence(
  record: Record<string, unknown>,
  domain: string,
  createdAt: string,
  updatedAt: string,
  now: string,
  sourceVersion?: number | null,
): CaseEvidenceSnapshot[] {
  const localFallback = updatedAt || createdAt || now;
  if (Array.isArray(record.evidenceHistory)) {
    return normalizeEvidenceHistory(record.evidenceHistory, {
      source: DEFAULT_EVIDENCE_SOURCE,
      fallback: localFallback,
      caseDomain: domain,
      ...(sourceVersion === undefined ? {} : { sourceVersion }),
    });
  }
  return [];
}

/**
 * Validates a single case field-by-field for LOCAL recovery: missing scalars
 * and timestamps are defaulted so our own stored data always loads. Returns
 * null when the record has no usable domain. An `existing` record preserves
 * stable identity/timestamps across an update. Import validation is separate
 * (see mergeCases) so a defaulted value can never win over local data.
 * @param {unknown} raw
 * @param {CaseRecord} [existing]
 * @param {string} [nowIso]
 * @returns {CaseRecord | null}
 */
export function normalizeCase(
  raw: unknown,
  existing?: CaseRecord,
  nowIso?: string,
  sourceVersion?: number | null,
): CaseRecord | null {
  const now = caseTimestampOrNull(nowIso) || new Date().toISOString();
  const input = objectRecord(raw);
  const domain = normalizeDomain(existing ? existing.domain : input.domain);
  if (!domain) return null;
  const { record, timestampOptions } = caseRecordVersionInput(input, sourceVersion);
  const createdAt = existing ? existing.createdAt : caseTimestampOrNull(record.createdAt, sourceVersion) || now;
  const updatedAt = caseTimestampOrNull(record.updatedAt, sourceVersion) || createdAt;
  const evidencePins = normalizeCaseEvidencePins(record.evidencePins, updatedAt, timestampOptions);
  const checkpointCollectionReceipts = readCaseCheckpointReceipts(record.checkpointCollectionReceipts, evidencePins, sourceVersion);
  const pinIds = new Set(evidencePins.map((item) => item.id));
  const actions = normalizeCaseActions(record.actions, updatedAt, { ...timestampOptions, validEvidencePinIds: pinIds });
  for (const action of actions) for (const event of action.history) if (event.packetReceipt
    && (event.packetReceipt.caseId !== record.id || event.packetReceipt.target !== domain)) throw new TypeError('The packet receipt belongs to a different Case or target.');
  const assertions = normalizeCaseAssertions(record.assertions, updatedAt, pinIds, timestampOptions);
  const sightings = normalizeCaseSightings(record.sightings, updatedAt, pinIds, timestampOptions);
  const sightingIds = new Set(sightings.map((item) => item.id));
  const observedEffects = normalizeCaseObservedEffectHistory(
    record.observedEffects,
    updatedAt,
    pinIds,
    sightingIds,
    timestampOptions,
    { closures: record.closures, actions },
  );
  const closures = normalizeCaseClosureHistory(
    record.closures,
    updatedAt,
    new Set(observedEffects.reviews.map((item) => item.id)),
    new Set(actions.map((item) => item.id)),
    timestampOptions,
    buildCaseClosureLinkContext(observedEffects, actions),
  );
  const normalizedStatus = normalizeStatus(record.status);
  const branchReferences = caseInvestigationBranchReferences({ evidencePins, actions, assertions });
  const attachments = readCaseAttachments(record.attachments);
  const evidenceLinks = readCaseEvidenceLinks(record.evidenceLinks);
  const analystContext = readCaseAnalystContext(record.analystContext, sourceVersion);
  return {
    id: existing ? existing.id : safeId(record.id) || deterministicId(domain),
    domain,
    title: normalizeCaseObjective(record.title),
    status: caseStatusRequiresClosure(normalizedStatus)
      && !closures.records.some(closure => closure.responseObject === undefined) && !closures.preV13HistoryUnavailable
      ? 'reviewing'
      : normalizedStatus,
    disposition: normalizeDisposition(record.disposition),
    reviewReasonCode: normalizeReviewReasonCode(record.reviewReasonCode),
    brandProfileIds: normalizeCaseBrandProfileIds(record.brandProfileIds),
    ...readCaseWorkflowFields(record, domain, assertions, sourceVersion),
    notes: normalizeNotes(record.notes, now, sourceVersion),
    source: normalizeSource(record.source),
    evidenceHistory: normalizeCaseEvidence(record, domain, createdAt, updatedAt, now, sourceVersion),
    evidencePins,
    ...(checkpointCollectionReceipts === undefined ? {} : { checkpointCollectionReceipts }),
    decisions: normalizeCaseDecisions(record.decisions, updatedAt, pinIds, timestampOptions),
    actions,
    assertions,
    manualTrail: normalizeCaseManualTrail(record.manualTrail, updatedAt, timestampOptions),
    sightings,
    observedEffects,
    closures,
    branches: normalizeCaseInvestigationBranches(record.branches, updatedAt, branchReferences, timestampOptions),
    ...(attachments === undefined ? {} : { attachments }),
    ...(evidenceLinks === undefined ? {} : { evidenceLinks }),
    ...(analystContext === undefined ? {} : { analystContext }),
    createdAt,
    updatedAt,
  };
}

/**
 * @param {{ domain: unknown, status?: unknown, disposition?: unknown, source?: unknown, tags?: unknown, evidence?: unknown, note?: unknown }} input
 * @param {string} [nowIso]
 * @returns {CaseRecord}
 */
export function createCase(input: CaseInput, nowIso?: string): CaseRecord {
  const now = caseTimestampOrNull(nowIso) || new Date().toISOString();
  const domain = normalizeDomain(input.domain);
  if (!domain) throw new Error('A valid domain is required to open a case.');
  const noteBody = normalizeNoteBody(input.note);
  const source = normalizeSource(input.source);
  const workflowMetadata = updateCaseWorkflowMetadata(emptyCaseWorkflowMetadata(), input, domain, now);
  const scopedCase = { domain, workflowMetadata };
  for (const raw of [input.evidencePin, ...(Array.isArray(input.evidencePins) ? input.evidencePins : []), input.observedEffectReview, input.closure]) assertCaseResponseObject(readCaseResponseObject(objectRecord(raw).responseObject), scopedCase);
  for (const object of readCaseResponseObjects(objectRecord(input.action).responseObjects) ?? []) assertCaseResponseObject(object, scopedCase);
  assertCaseResponseObject(readCaseResponseObject(objectRecord(objectRecord(input.assertion).recheck).responseObject), scopedCase);
  const evidencePins = input.evidencePins !== undefined
    ? appendCaseEvidencePins([], input.evidencePins, now)
    : input.evidencePin !== undefined
      ? appendCaseEvidencePin([], input.evidencePin, now)
      : [];
  const pinIds = new Set(evidencePins.map((item) => item.id));
  const actions = input.action !== undefined
    ? appendCaseAction([], input.action, now)
    : [];
  const checkpointCollectionReceipts = readCaseCheckpointReceipts(input.checkpointCollectionReceipts, evidencePins);
  const assertions = input.assertion !== undefined
    ? appendCaseAssertion([], input.assertion, now)
    : [];
  const branchReferences = caseInvestigationBranchReferences({ evidencePins, actions, assertions });
  const sightings = input.sighting !== undefined
    ? appendCaseSighting([], input.sighting, now, pinIds)
    : [];
  const observedEffects = input.observedEffectReview !== undefined
    ? appendCaseObservedEffectReview(
        normalizeCaseObservedEffectHistory(undefined, now),
        input.observedEffectReview,
        now,
        pinIds,
        new Set(sightings.map((item) => item.id)),
        evidencePins,
      )
    : normalizeCaseObservedEffectHistory(undefined, now);
  for (const review of observedEffects.reviews) {
    const pin = evidencePins.find(item => item.id === review.evidencePinId);
    if (review.responseObject && pin && !sameCaseResponseObject(review.responseObject, pin.responseObject)) throw new TypeError('The selected observation evidence does not explicitly concern this exact object.');
    if (review.responseObject && review.state === 'not_reproduced' && !review.recheck) throw new TypeError('Object-specific non-reproduction requires a saved baseline question and comparable evidence.');
    assertCaseObjectObservationOutcome(review.objectOutcome, review.recheck, review.completeness, evidencePins, pin, review.observedAt);
    if (!review.recheck) continue;
    assertCurrentRecheckQuestion(review.recheck, assertions);
    assertRecheckNonReproduction(review.state, review.recheck, review.completeness, evidencePins,
      evidencePins.find(pin => pin.id === review.evidencePinId), review.observedAt);
  }
  const closures = input.closure !== undefined
    ? appendCaseClosure(normalizeCaseClosureHistory(undefined, now), input.closure, now, observedEffects, actions, evidencePins)
    : normalizeCaseClosureHistory(undefined, now);
  const wholeCaseClosure = input.closure !== undefined && objectRecord(input.closure).responseObject === undefined;
  if (caseStatusRequiresClosure(normalizeStatus(input.status)) && !wholeCaseClosure) {
    throw new Error('Opening a resolved case requires a deliberate closure reason and its linked review context.');
  }
  return {
    id: makeId(),
    domain,
    title: normalizeCaseObjective(input.title),
    status: wholeCaseClosure ? 'resolved' : normalizeStatus(input.status),
    disposition: normalizeDisposition(input.disposition),
    reviewReasonCode: normalizeReviewReasonCode(input.reviewReasonCode),
    brandProfileIds: input.brandProfileIds === undefined ? [] : assertCaseBrandProfileIds(input.brandProfileIds),
    tags: normalizeTags(input.tags),
    workflowMetadata,
    notes: noteBody ? [{ id: makeId(), body: noteBody, createdAt: now }] : [],
    source,
    evidenceHistory: normalizeEvidenceHistory(input.evidence ? [input.evidence] : [], {
      source: inferCaptureSource(source),
      fallback: now,
      caseDomain: domain,
    }),
    evidencePins,
    ...(checkpointCollectionReceipts === undefined ? {} : { checkpointCollectionReceipts }),
    decisions: input.decision !== undefined
      ? appendCaseDecision([], input.decision, now)
      : [],
    ...(input.evidenceLink === undefined ? {} : { evidenceLinks: appendCaseEvidenceLink([], input.evidenceLink, evidencePins, now) }),
    actions,
    assertions,
    manualTrail: input.trailEvent !== undefined
      ? appendCaseManualTrailEvent([], input.trailEvent, now)
      : [],
    sightings,
    observedEffects,
    closures,
    branches: input.branch !== undefined
      ? appendCaseInvestigationBranch([], input.branch, now, branchReferences)
      : [],
    ...(input.popularityRank === undefined ? {} : { analystContext: recordCasePopularityRank(undefined, input.popularityRank, now, makeId) }),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Opens an explicitly selected or unambiguous Case, or creates one. Returns a new array
 * (callers persist it) plus the resolved record and whether it was created.
 * @param {CaseRecord[]} cases
 * @param {{ domain: unknown, status?: unknown, disposition?: unknown, source?: unknown, tags?: unknown, evidence?: unknown, note?: unknown }} input
 * @param {string} [nowIso]
 * @returns {{ cases: CaseRecord[], record: CaseRecord, created: boolean }}
 */
export function openOrCreateCase(
  cases: CaseRecord[],
  input: CaseInput,
  nowIso?: string,
  selection: CaseOpenSelection = {},
): { cases: CaseRecord[]; record: CaseRecord; created: boolean } {
  const domain = normalizeDomain(input.domain);
  if (!domain) throw new Error('A valid domain is required to open a case.');
  const existing = selectExistingCase(cases, domain, selection);
  if (existing) return { cases, record: existing, created: false };
  if (cases.length >= MAX_CASES) throw new Error(`Cases are limited to ${MAX_CASES}. Delete or export some first.`);
  const record = createCase({ ...input, domain }, nowIso);
  if (cases.some(existingCase => existingCase.id === record.id)) throw new Error('A unique Case ID could not be allocated. No data was changed; try again.');
  return { cases: [record, ...cases], record, created: true };
}

export type CaseIncidentInput = Readonly<{
  domain: unknown;
  title: unknown;
  reuse?: Readonly<{ caseId: string; snapshotId: string }>;
}>;

/** Start a separate incident; reuse only the deliberately selected observation. */
export function createCaseIncident(cases: CaseRecord[], input: CaseIncidentInput, nowIso?: string) {
  const domain = normalizeDomain(input.domain);
  const title = normalizeCaseObjective(input.title);
  if (!domain) throw new Error('Enter a valid domain for the incident.');
  if (!title) throw new Error('Enter a title that distinguishes this incident.');
  if (typeof input.title === 'string' && input.title.trim().length > MAX_CASE_OBJECTIVE_LENGTH) throw new Error(`Incident titles are limited to ${MAX_CASE_OBJECTIVE_LENGTH} characters.`);
  let evidence: CaseEvidenceSnapshot | undefined;
  if (input.reuse) {
    const source = cases.find(record => record.id === input.reuse?.caseId && record.domain === domain);
    evidence = source?.evidenceHistory.find(snapshot => snapshot.id === input.reuse?.snapshotId);
    if (!evidence) throw new Error('The selected source observation is no longer available for this domain. No Case was created.');
  }
  return openOrCreateCase(cases, { domain, title, ...(evidence ? { evidence: structuredClone(evidence) } : {}) }, nowIso, { newIncident: true });
}

/**
 * Applies a partial update to one case by id, bumping updatedAt. A `note` in
 * the patch is appended (respecting the per-case note bound); a `tags` array
 * replaces the tag set; an `evidence` value appends a new snapshot to the
 * history (deduplicated, so a materially identical re-capture only advances the
 * latest observation time). Returns a new array and the updated record.
 * @param {CaseRecord[]} cases
 * @param {string} id
 * @param {{ status?: unknown, disposition?: unknown, tags?: unknown, source?: unknown, evidence?: unknown, note?: unknown }} patch
 * @param {string} [nowIso]
 * @returns {{ cases: CaseRecord[], record: CaseRecord }}
 */
export function updateCase(
  cases: CaseRecord[],
  id: string,
  patch: CasePatch,
  nowIso?: string,
): { cases: CaseRecord[]; record: CaseRecord } {
  const now = caseTimestampOrNull(nowIso) || new Date().toISOString();
  const index = cases.findIndex((item) => item.id === id);
  if (index < 0) throw new Error('That case no longer exists.');
  const current = cases[index];
  if (!current) throw new Error('That case no longer exists.');
  if (patch.expectedResponseContext !== undefined && patch.expectedResponseContext !== JSON.stringify(current)) throw new TypeError('The Case response context changed after preview. Review the current delivery, scope and evidence before creating this draft.');
  const workflowMetadata = updateCaseWorkflowMetadata(current.workflowMetadata
    ?? readCaseWorkflowFields(current, current.domain, current.assertions).workflowMetadata, patch, current.domain, now);
  const scopedCase = { ...current, workflowMetadata };
  for (const raw of [patch.evidencePin, ...(Array.isArray(patch.evidencePins) ? patch.evidencePins : []), patch.observedEffectReview, patch.closure]) {
    assertCaseResponseObject(readCaseResponseObject(objectRecord(raw).responseObject), scopedCase);
  }
  for (const raw of [patch.action, patch.actionUpdate, objectRecord(patch.actionUpdate).transition]) {
    for (const object of readCaseResponseObjects(objectRecord(raw).responseObjects) ?? []) assertCaseResponseObject(object, scopedCase);
  }
  for (const raw of [patch.assertion, patch.assertionUpdate, patch.observedEffectReview]) {
    assertCaseResponseObject(readCaseResponseObject(objectRecord(objectRecord(raw).recheck).responseObject), scopedCase);
  }
  if (patch.evidenceLink !== undefined && patch.evidenceLinkWithdrawal !== undefined) throw new TypeError('Record or withdraw one evidence relationship at a time.');
  if (patch.requireOpenCase && caseStatusIsClosed(current.status)) {
    throw new Error('This Case has closed. Select an open Case before saving.');
  }
  if (patch.title !== undefined && patch.expectedTitle !== undefined && patch.expectedTitle !== (current.title ?? '')) {
    throw new Error('The incident title changed after this draft was started. Reload and review the current title before saving; your draft has not been applied.');
  }
  for (const [value, expected, actual, label] of [
    [patch.status, patch.expectedStatus, current.status, 'status'],
    [patch.disposition, patch.expectedDisposition, current.disposition, 'disposition'],
    [patch.reviewReasonCode, patch.expectedReviewReasonCode, current.reviewReasonCode ?? null, 'review reason'],
    [patch.tags, patch.expectedTags, current.tags, 'tags'],
  ] as const) {
    if (value !== undefined && expected !== undefined && JSON.stringify(expected) !== JSON.stringify(actual)) {
      throw new Error(`The Case ${label} changed after this edit was started. Reopen the Case to review the current value; your edit has not been applied.`);
    }
  }
  let notes = current.notes;
  if (patch.note !== undefined) {
    const body = normalizeNoteBody(patch.note);
    if (!body) throw new Error('A note cannot be empty.');
    if (notes.length >= MAX_NOTES_PER_CASE) {
      throw new Error(`Each case is limited to ${MAX_NOTES_PER_CASE} notes.`);
    }
    notes = [...notes, { id: makeId(), body, createdAt: now }];
  }
  const source = patch.source !== undefined ? normalizeSource(patch.source) : current.source;
  let evidenceHistory = current.evidenceHistory;
  if (patch.evidence !== undefined) {
    evidenceHistory = normalizeEvidenceHistory(
      [...current.evidenceHistory, ...(patch.evidence ? [patch.evidence] : [])],
      { source: inferCaptureSource(source), fallback: now, caseDomain: current.domain },
    );
  }
  let evidencePins = current.evidencePins;
  if (patch.evidencePins !== undefined) {
    evidencePins = appendCaseEvidencePins(evidencePins, patch.evidencePins, now);
  }
  if (patch.evidencePin !== undefined) {
    evidencePins = appendCaseEvidencePin(evidencePins, patch.evidencePin, now);
  }
  const previousPinIds = new Set(current.evidencePins.map(pin => pin.id));
  const checkpointCollectionReceipts = mergeCaseCheckpointReceipts(current, {
    evidencePins: evidencePins.filter(pin => !previousPinIds.has(pin.id)),
    checkpointCollectionReceipts: patch.checkpointCollectionReceipts,
  }, evidencePins);
  const pinIds = new Set(evidencePins.map((item) => item.id));
  const correctionInput = patch.action !== undefined ? objectRecord(patch.action) : patch.actionUpdate !== undefined
    ? { ...current.actions.find(action => action.id === objectRecord(patch.actionUpdate).id), ...objectRecord(patch.actionUpdate) } : null;
  if (correctionInput?.correction !== undefined) correctionDelivery(current.actions, {
    originActionId: typeof correctionInput.originActionId === 'string' ? correctionInput.originActionId : null,
    recipient: typeof correctionInput.recipient === 'string' ? correctionInput.recipient : '',
    responseObjects: readCaseResponseObjects(correctionInput.responseObjects), correction: readCasePacketCorrection(correctionInput.correction),
  }, { caseId: current.id, target: current.domain, selectedPinIds: pinIds });
  const transitionReceipt = readCaseDeliveryPacketReceipt(objectRecord(objectRecord(patch.actionUpdate).transition).packetReceipt);
  if (transitionReceipt && (transitionReceipt.caseId !== current.id || transitionReceipt.target !== current.domain)) throw new TypeError('The packet receipt belongs to a different Case or target.');
  let decisions = current.decisions;
  if (patch.decision !== undefined) {
    decisions = appendCaseDecision(current.decisions, patch.decision, now, pinIds);
  }
  let actions = current.actions;
  if (patch.action !== undefined) {
    actions = appendCaseAction(current.actions, patch.action, now);
  }
  if (patch.actionUpdate !== undefined) {
    actions = updateCaseAction(actions, patch.actionUpdate, now, pinIds);
  }
  if (correctionInput?.correction !== undefined || transitionReceipt) {
    for (const original of current.actions) {
      const retained = actions.find(action => action.id === original.id);
      if (!retained || original.history.some(event => !retained.history.some(next => JSON.stringify(next) === JSON.stringify(event)))
        || (patch.action !== undefined && JSON.stringify(retained) !== JSON.stringify(original))) throw new TypeError('This linked operation would omit or change historical delivery records within the Case bounds. No correction or receipt was retained.');
    }
    if (transitionReceipt && !actions.find(action => action.id === transitionReceipt.actionId)?.history.some(event => JSON.stringify(event.packetReceipt) === JSON.stringify(transitionReceipt))) throw new TypeError('The exact delivery receipt exceeds the retained history bounds. No delivery was recorded.');
  }
  let assertions = current.assertions;
  if (patch.assertion !== undefined) {
    assertions = appendCaseAssertion(current.assertions, patch.assertion, now, pinIds);
  }
  if (patch.assertionUpdate !== undefined) {
    assertions = updateCaseAssertion(assertions, patch.assertionUpdate, now, pinIds);
  }
  const branchReferences = caseInvestigationBranchReferences({ evidencePins, actions, assertions });
  let branches = normalizeCaseInvestigationBranches(current.branches ?? [], current.updatedAt, branchReferences);
  if (patch.branch !== undefined) {
    branches = appendCaseInvestigationBranch(branches, patch.branch, now, branchReferences);
  }
  if (patch.branchUpdate !== undefined) {
    branches = updateCaseInvestigationBranch(branches, patch.branchUpdate, now, branchReferences);
  }
  let manualTrail = current.manualTrail;
  if (patch.trailEvent !== undefined) {
    manualTrail = appendCaseManualTrailEvent(current.manualTrail, patch.trailEvent, now);
  }
  let sightings = current.sightings;
  if (patch.sighting !== undefined) {
    sightings = appendCaseSighting(current.sightings, patch.sighting, now, pinIds, current.attachments);
  }
  let observedEffects = normalizeCaseObservedEffectHistory(
    current.observedEffects,
    current.updatedAt,
    pinIds,
    new Set(sightings.map((item) => item.id)),
  );
  if (patch.observedEffectReview !== undefined) {
    const review = objectRecord(patch.observedEffectReview);
    const context = readCaseRecheckAnswerContext(review.recheck);
    if (context) {
      assertCurrentRecheckQuestion(context, assertions);
      assertRecheckNonReproduction(review.state as import('./case-response-records.mts').CaseObservedEffectState, context,
        String(review.completeness), evidencePins, evidencePins.find(pin => pin.id === review.evidencePinId), typeof review.observedAt === 'string' ? review.observedAt : null);
    }
    const responseObject = readCaseResponseObject(review.responseObject);
    const pin = evidencePins.find(item => item.id === review.evidencePinId);
    assertCaseObjectObservationOutcome(review.objectOutcome as import('./case-response-object.mts').CaseResponseObjectOutcome | undefined, context, String(review.completeness), evidencePins, pin, typeof review.observedAt === 'string' ? review.observedAt : null);
    if (responseObject && pin && !sameCaseResponseObject(responseObject, pin.responseObject)) throw new TypeError('The selected observation evidence does not explicitly concern this exact object.');
    if (responseObject && review.state === 'not_reproduced' && !context) throw new TypeError('Object-specific non-reproduction requires a saved baseline question and comparable evidence.');
    observedEffects = appendCaseObservedEffectReview(
      observedEffects,
      patch.observedEffectReview,
      now,
      pinIds,
      new Set(sightings.map((item) => item.id)),
      evidencePins,
    );
  }
  let closures = normalizeCaseClosureHistory(
    current.closures,
    current.updatedAt,
    new Set(observedEffects.reviews.map((item) => item.id)),
    new Set(actions.map((item) => item.id)),
    {},
    buildCaseClosureLinkContext(observedEffects, actions),
  );
  if (closures.records.length !== current.closures.records.length) {
    throw new Error('This change would remove an existing closure. No changes were saved.');
  }
  if (patch.closure !== undefined) {
    closures = appendCaseClosure(closures, patch.closure, now, observedEffects, actions, evidencePins);
  }
  if (caseStatusRequiresClosure(patch.status) && patch.closure === undefined) {
    throw new Error('Resolve this case through the deliberate closure review so the reason and evidence state remain explicit.');
  }
  const record: CaseRecord = {
    ...current,
    workflowMetadata,
    title: patch.title === undefined ? current.title ?? '' : normalizeCaseObjective(patch.title),
    status: patch.closure !== undefined
      ? objectRecord(patch.closure).responseObject !== undefined ? current.status : 'resolved'
      : patch.status !== undefined ? normalizeStatus(patch.status) : current.status,
    disposition: patch.disposition !== undefined ? normalizeDisposition(patch.disposition) : current.disposition,
    reviewReasonCode: patch.reviewReasonCode !== undefined
      ? normalizeReviewReasonCode(patch.reviewReasonCode)
      : current.reviewReasonCode ?? null,
    brandProfileIds: patch.brandProfileIds !== undefined
      ? assertCaseBrandProfileIds(patch.brandProfileIds)
      : current.brandProfileIds,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : current.tags,
    source,
    evidenceHistory,
    evidencePins,
    ...(checkpointCollectionReceipts === undefined ? {} : { checkpointCollectionReceipts }),
    ...((patch.evidenceLink !== undefined || patch.evidenceLinkWithdrawal !== undefined) ? {
      evidenceLinks: patch.evidenceLink !== undefined
        ? appendCaseEvidenceLink(current.evidenceLinks ?? [], patch.evidenceLink, evidencePins, now)
        : withdrawCaseEvidenceLink(current.evidenceLinks ?? [], patch.evidenceLinkWithdrawal, now),
    } : {}),
    decisions,
    actions,
    assertions,
    manualTrail,
    sightings,
    observedEffects,
    closures,
    branches,
    notes,
    ...(patch.popularityRank === undefined ? {} : {
      analystContext: recordCasePopularityRank(current.analystContext, patch.popularityRank, now, makeId, {
        omitAtCapacity: patch.omitPopularityRankAtCapacity === true,
      }),
    }),
    updatedAt: now,
  };
  const next = [...cases];
  if (checkpointCollectionReceipts === undefined) delete record.checkpointCollectionReceipts;
  next[index] = record;
  return { cases: next, record };
}

export type CaseConclusionEvidence = Readonly<{ stance: CaseEvidenceRelationStance } & (
  { pin: unknown; pinId?: never } | { pinId: string; pin?: never }
)>;

export type CaseConclusionInput = Readonly<{
  disposition: unknown;
  reviewReasonCode: unknown;
  summary: unknown;
  rationale: unknown;
  evidence: readonly CaseConclusionEvidence[];
}>;

/**
 * Records one reviewed conclusion as a single pure Case mutation. The selected
 * observations become bounded Case pins or reference existing retained pins,
 * so the decision cannot point at absent evidence. Counterevidence is retained as a
 * separate resolved contradiction assertion rather than being hidden inside a
 * favourable disposition.
 */
export function recordCaseConclusion(
  cases: CaseRecord[],
  id: string,
  input: CaseConclusionInput,
  nowIso?: string,
): { cases: CaseRecord[]; record: CaseRecord } {
  const now = caseTimestampOrNull(nowIso) || new Date().toISOString();
  const disposition = normalizeDisposition(input.disposition);
  const reviewReasonCode = normalizeReviewReasonCode(input.reviewReasonCode);
  if (!isReviewedCaseDisposition(disposition)) {
    throw new Error('Select a reviewed disposition before recording a conclusion.');
  }
  if (!reviewReasonCode) {
    throw new Error('Select the reviewed reason before recording a conclusion.');
  }
  if (!Array.isArray(input.evidence) || !input.evidence.length) {
    throw new Error('Select at least one observed fact for this conclusion.');
  }
  const invalidStance = input.evidence.find((item) => (
    !item || !['supports', 'contradicts', 'unresolved'].includes(item.stance)
  ));
  if (invalidStance) throw new Error('A conclusion evidence relationship is invalid.');
  if (!input.evidence.some((item) => item.stance === 'supports')) {
    throw new Error('A conclusion requires at least one observed fact that supports it. Record only contradictory or unresolved material as an assertion instead.');
  }

  const current = cases.find((item) => item.id === id);
  if (!current) throw new Error('That case no longer exists.');
  const existingPinIds = new Set(current.evidencePins.map((pin) => pin.id));
  const selectedExisting = new Set<string>();
  for (const item of input.evidence) {
    if (Object.hasOwn(item, 'pin') === Object.hasOwn(item, 'pinId')) throw new Error('Select one new pin or one retained pin ID for each conclusion fact.');
    if (Object.hasOwn(item, 'pinId')) {
      if (typeof item.pinId !== 'string' || !existingPinIds.has(item.pinId)) throw new Error('The selected conclusion pin is no longer retained in this Case.');
      if (selectedExisting.has(item.pinId)) throw new Error('Select each retained conclusion pin once.');
      selectedExisting.add(item.pinId);
    }
  }
  const newEvidence = input.evidence.filter(item => Object.hasOwn(item, 'pin'));
  const withPins = newEvidence.length
    ? updateCase(cases, id, { evidencePins: newEvidence.map(item => item.pin) }, now)
    : { cases, record: current };
  const addedPins = withPins.record.evidencePins.filter((pin) => !existingPinIds.has(pin.id));
  if (addedPins.length !== newEvidence.length) {
    throw new Error('The selected conclusion evidence could not be retained completely.');
  }
  let nextAdded = 0;
  const selectedPins = input.evidence.map(item => {
    const pin = Object.hasOwn(item, 'pinId')
      ? withPins.record.evidencePins.find(pin => pin.id === item.pinId)
      : addedPins[nextAdded++];
    if (!pin) throw new Error('The selected conclusion evidence could not be retained completely.');
    return pin;
  });

  const supportingPinIds = selectedPins.flatMap((pin, index) => (
    input.evidence[index]?.stance === 'supports' ? [pin.id] : []
  ));
  let concluded = updateCase(withPins.cases, id, {
    disposition,
    reviewReasonCode,
    decision: {
      summary: input.summary,
      rationale: input.rationale,
      evidencePinIds: supportingPinIds,
    },
  }, now);

  const contradictionRelations = selectedPins.flatMap((pin, index) => (
    input.evidence[index]?.stance === 'contradicts'
      ? [{ evidencePinId: pin.id, stance: 'contradicts' as const }]
      : []
  ));
  if (contradictionRelations.length) {
    const retainedSummary = concluded.record.decisions.at(-1)?.summary ?? 'Analyst conclusion';
    concluded = updateCase(concluded.cases, id, {
      assertion: {
        kind: 'contradiction',
        statement: `Counterevidence considered for: ${retainedSummary}`,
        rationale: input.rationale,
        evidenceRelations: contradictionRelations,
        state: 'resolved',
      },
    }, now);
  }
  const unresolvedRelations = selectedPins.flatMap((pin, index) => (
    input.evidence[index]?.stance === 'unresolved'
      ? [{ evidencePinId: pin.id, stance: 'unresolved' as const }]
      : []
  ));
  if (unresolvedRelations.length) {
    const retainedSummary = concluded.record.decisions.at(-1)?.summary ?? 'Analyst conclusion';
    concluded = updateCase(concluded.cases, id, {
      assertion: {
        kind: 'unknown',
        statement: `Unresolved evidence considered for: ${retainedSummary}`,
        rationale: input.rationale,
        evidenceRelations: unresolvedRelations,
        state: 'open',
      },
    }, now);
  }
  return concluded;
}

/** An Incident URL of null keeps the URL and the retention choice already saved, and changes only the objective. */
export function recordCaseInvestigationContext(
  cases: CaseRecord[],
  id: string,
  input: Readonly<{ objective: unknown; incidentUrl: unknown; retainExactUrl: boolean }>,
  nowIso?: string,
): { cases: CaseRecord[]; record: CaseRecord } {
  const current = cases.find((item) => item.id === id);
  if (!current) throw new Error('That case no longer exists.');
  const retained = input.incidentUrl === null ? caseInvestigationContext(current) : null;
  const investigationContext = retained
    ? { objective: input.objective, incidentUrl: retained.incidentUrl, retainExactUrl: retained.urlRetention === 'exact' } : input;
  const parsed = parseIncidentUrlContext(investigationContext.incidentUrl);
  if (!parsed || parsed.registrableDomain !== current.domain) {
    throw new Error(`The Incident URL must belong to the Case domain ${current.domain}.`);
  }
  return updateCase(cases, id, { investigationContext }, nowIso);
}

export function recordCaseRecheckOutcome(
  cases: CaseRecord[],
  id: string,
  input: Readonly<{
    state: unknown;
    observedAt: unknown;
    completeness: unknown;
    comparisonSummary: unknown;
    comparisonTruncated?: unknown;
    source: unknown;
    followUpAt?: unknown;
    limitations?: unknown;
    collectionDepth?: unknown;
    recheck?: import('./case-recheck-model.mts').CaseRecheckAnswerContext;
    observationHostname?: unknown;
    responseObject?: import('./case-response-object.mts').CaseResponseObject;
    objectOutcome?: import('./case-response-object.mts').CaseResponseObjectOutcome;
  }>,
  nowIso?: string,
): { cases: CaseRecord[]; record: CaseRecord } {
  const now = caseTimestampOrNull(nowIso) || new Date().toISOString();
  const current = cases.find((item) => item.id === id);
  if (!current) throw new Error('That case no longer exists.');
  if (input.recheck && input.observationHostname !== input.recheck.targetHostname) throw new Error('This recheck concerns a different or unknown hostname. Recollect the saved question target before recording its answer.');
  const beforePinIds = new Set(current.evidencePins.map((pin) => pin.id));
  const withPin = updateCase(cases, id, {
    evidencePin: {
      field: 'case.recheck_comparison',
      category: 'recheck',
      label: 'Recheck comparison',
      value: input.comparisonSummary,
      source: input.source,
      sourceState: 'reviewed',
      observedAt: input.observedAt,
      collectionDepth: input.collectionDepth,
      observationHostname: input.observationHostname,
      ...(input.responseObject ? { responseObject: input.responseObject } : {}),
      completeness: input.completeness,
      truncated: input.comparisonTruncated === true
        || (typeof input.comparisonSummary === 'string' && input.comparisonSummary.length > MAX_RESPONSE_VALUE_LENGTH),
      limitations: input.limitations,
    },
  }, now);
  const comparisonPin = withPin.record.evidencePins.find((pin) => !beforePinIds.has(pin.id));
  if (!comparisonPin) throw new Error('The recheck comparison could not be retained.');
  return updateCase(withPin.cases, id, {
    observedEffectReview: {
      state: input.state,
      observedAt: input.observedAt,
      sourceClass: 'analyst',
      source: input.source,
      completeness: input.completeness,
      evidencePinId: comparisonPin.id,
      followUpAt: input.followUpAt,
      limitations: input.limitations,
      ...(input.recheck ? { recheck: input.recheck } : {}),
      ...(input.responseObject ? { responseObject: input.responseObject } : {}),
      ...(input.objectOutcome ? { objectOutcome: input.objectOutcome } : {}),
    },
  }, now);
}
