import {
  CASE_IMPORT_VERSIONS,
  CASE_SCHEMA_VERSION,
  MAX_CASES,
  MAX_NOTES_PER_CASE,
} from '../contracts/case-portability.mts';
import { DEFAULT_DISPOSITION, DEFAULT_STATUS, isValidDisposition, isValidStatus } from './case-record-decisions.mts';
import { DEFAULT_SOURCE } from './case-record-contracts.mts';
import {
  deterministicId,
  caseTimestampOrNull,
  normalizeNotes,
  normalizeReviewReasonCode,
  normalizeTags,
  objectRecord,
  safeId,
  isValidSource,
} from './case-record-core.mts';
import { normalizeCase } from './case-record-operations.mts';
import { normalizeCaseObjective } from './case-incident-context.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { mergeImportedEvidenceHistory, normalizeEvidenceHistory } from './case-evidence-model.mts';
import { assertCaseCollectionReceiptAudience } from './case-record-projection.mts';
import { readCaseCheckpointReceipts, mergeCaseCheckpointReceipts, type CaseCheckpointCollectionReceipt } from './case-checkpoint-receipts.mts';
import type {
  CaseDisposition,
  CaseEvidenceSnapshot,
  CaseNote,
  CaseRecord,
  CaseSource,
  CaseStatus,
  CaseStore,
} from './case-record-model.mts';
import {
  CASE_REPORT_SCHEMA,
  PUBLIC_CASE_SCHEMA_VERSION,
  PUBLISHED_V2_3_CASE_SCHEMA_VERSION,
  INCIDENT_CASE_SCHEMA_VERSION,
  caseReportVersionMatchesCase,
  CLI_CASE_PACK_CURRENT_REDACTION_KEYS,
  CLI_CASE_PACK_INTEGRITY_KEYS,
  CLI_CASE_PACK_LIMITATIONS,
  CLI_CASE_PACK_PACKET_KEYS,
  CLI_CASE_PACK_PUBLIC_REPORT_KEYS,
  CLI_CASE_PACK_REPORT_KEYS,
  CLI_CASE_PACK_ROOT_KEYS,
  CLI_CASE_PACK_SCHEMA,
  CLI_CASE_PACK_VERSION,
} from '../contracts/case-portability.mts';
import { canonicalArtifactJsonV2 } from '../evidence/artifact-integrity.mts';
import { readCaseAttachments, mergeCaseAttachments, type CaseAttachment } from './case-attachment-model.mts';
import { readCaseEvidenceLinks, mergeCaseEvidenceLinks, type CaseEvidenceLink } from './case-evidence-links.mts';
import { mergeCaseAnalystContext, readCaseAnalystContext, type CaseAnalystContext } from './case-analyst-context.mts';
import { ANALYST_CONTEXT_CASE_SCHEMA_VERSION, EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION } from '../contracts/case-portability.mts';
import { assertBoundedJsonStructure } from '../analysis/bounded-json.mts';
import {
  inspectCaseBrandProfileIds,
  unionCaseBrandProfileIds,
} from './case-brand-profile-references.mts';
import {
  caseInvestigationBranchReferences,
  MAX_CASE_INVESTIGATION_BRANCHES,
  mergeCaseInvestigationBranches,
  normalizeCaseInvestigationBranches,
  type CaseInvestigationBranch,
} from './case-investigation-branch-model.mts';
import {
  buildCaseClosureLinkContext,
  mergeCaseActions,
  mergeCaseClosureHistories,
  mergeCaseObservedEffectHistories,
  MAX_CASE_ACTIONS,
  MAX_CASE_ASSERTIONS,
  MAX_CASE_CLOSURES,
  MAX_CASE_DECISIONS,
  MAX_CASE_EVIDENCE_PINS,
  MAX_CASE_MANUAL_TRAIL_EVENTS,
  MAX_CASE_OBSERVED_EFFECT_REVIEWS,
  MAX_CASE_SIGHTINGS,
  normalizeCaseActions,
  normalizeCaseAssertions,
  normalizeCaseClosureHistory,
  normalizeCaseDecisions,
  normalizeCaseEvidencePins,
  normalizeCaseManualTrail,
  normalizeCaseObservedEffectHistory,
  normalizeCaseSightings,
  type CaseActionRecord,
  type CaseAssertionRecord,
  type CaseClosureHistory,
  type CaseDecisionRecord,
  type CaseEvidencePin,
  type CaseManualTrailEvent,
  type CaseObservedEffectHistory,
  type CaseSightingRecord,
} from './case-response-model.mts';

import { readCaseWorkflowFields } from './case-workflow-migration.mts';
import { emptyCaseWorkflowMetadata, mergeCaseWorkflowMetadata, type CaseWorkflowMetadata } from './case-workflow-metadata.mts';

export const MAX_CASE_INPUT_RECORDS = 2_000;

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

type CaseImportOmissions = {
  brandProfileReferencesOmitted: number;
  authoredHistoryOmitted: number;
  evidenceHistoryOmitted: number;
  actionsOmitted: number;
  branchesOmitted: number;
};

type ImportPatch = Omit<CaseImportOmissions, 'evidenceHistoryOmitted'> & {
  domain: string;
  title: string | undefined;
  rawId: string | null;
  status: CaseStatus | undefined;
  disposition: CaseDisposition | undefined;
  reviewReasonCode: string | null | undefined;
  brandProfileIds: string[];
  source: CaseSource | undefined;
  evidenceHistory: CaseEvidenceSnapshot[];
  evidencePins: CaseEvidencePin[];
  checkpointCollectionReceipts: CaseCheckpointCollectionReceipt[] | undefined;
  decisions: CaseDecisionRecord[];
  actions: CaseActionRecord[];
  assertions: CaseAssertionRecord[];
  manualTrail: CaseManualTrailEvent[];
  sightings: CaseSightingRecord[];
  observedEffects: CaseObservedEffectHistory;
  closures: CaseClosureHistory;
  branches: CaseInvestigationBranch[];
  attachments: CaseAttachment[] | undefined;
  evidenceLinks: CaseEvidenceLink[] | undefined;
  analystContext: CaseAnalystContext[] | undefined;
  tags: string[];
  workflowMetadata: CaseWorkflowMetadata | undefined;
  notes: CaseNote[];
  createdAt: string | null;
  updatedAt: string | null;
};

const CASE_INPUT_JSON_LIMITS = Object.freeze({
  maximumDepth: 48,
  maximumKeys: 500_000,
  maximumValues: 1_000_000,
  maximumContainerItems: 10_000,
});

function assignUniqueIds(cases: CaseRecord[]): void {
  const used = new Set<string>();
  for (const record of [...cases].sort((a, b) => compareCodeUnits(a.domain, b.domain))) {
    let id = safeId(record.id) || deterministicId(record.domain);
    if (used.has(id)) {
      const base = deterministicId(record.domain);
      id = base;
      let suffix = 2;
      while (used.has(id)) id = `${base}-${suffix++}`;
    }
    used.add(id);
    record.id = id;
  }
}

/**
 * Recovers a clean, bounded store from the current versioned envelope or an
 * internal bare array, drops malformed records, preserves distinct current
 * Case identities, caps to MAX_CASES by recency,
 * and guarantees globally unique safe ids. Retired, future, accessor-bearing,
 * sparse, or otherwise non-JSON envelopes fail before normalisation.
 * @param {unknown} raw
 * @returns {CaseStore}
 */
export function normalizeCaseStore(raw: unknown): CaseStore {
  assertBoundedJsonStructure(raw, 'Case store', CASE_INPUT_JSON_LIMITS);
  const fallback = new Date(0).toISOString();
  const sourceVersion = parseStoreVersion(raw);
  if (!Array.isArray(raw)) {
    if (sourceVersion === null) {
      throw new TypeError(`Unversioned Case stores are retired. Export or reset them explicitly before using Case schema ${CASE_SCHEMA_VERSION}; no data was changed.`);
    }
    if (!CASE_IMPORT_VERSIONS.includes(sourceVersion as typeof CASE_IMPORT_VERSIONS[number]) && sourceVersion < CASE_SCHEMA_VERSION) {
      throw new TypeError(`Case schema ${sourceVersion} is not part of the supported compatibility boundary. Exact published schemas ${CASE_IMPORT_VERSIONS.filter((version) => version < CASE_SCHEMA_VERSION).join(', ')} migrate to schema ${CASE_SCHEMA_VERSION}; no data was changed.`);
    }
    if (sourceVersion > CASE_SCHEMA_VERSION) {
      throw new TypeError(`Case schema ${sourceVersion} is newer than the supported schema ${CASE_SCHEMA_VERSION}; no data was changed.`);
    }
    if (sourceVersion >= PUBLISHED_V2_3_CASE_SCHEMA_VERSION) {
      assertModernCaseShape(raw, sourceVersion);
    }
  }
  const byIdentity = new Map<string, CaseRecord>();
  for (const item of boundedCaseList(raw).items) {
    const normalized = normalizeCase(
      item,
      undefined,
      fallback,
      sourceVersion ?? CASE_SCHEMA_VERSION,
    );
    if (!normalized) continue;
    // Published domain-centred stores retain their original recovery rule.
    // Current incidents share a domain without sharing analyst decisions.
    const key = sourceVersion !== null && sourceVersion < INCIDENT_CASE_SCHEMA_VERSION
      ? normalized.domain : `${normalized.domain}\u0000${normalized.id}`;
    const existing = byIdentity.get(key);
    if (!existing || Date.parse(normalized.updatedAt) >= Date.parse(existing.updatedAt)) {
      byIdentity.set(key, normalized);
    }
  }
  const cases = [...byIdentity.values()]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_CASES);
  assignUniqueIds(cases);
  return { version: CASE_SCHEMA_VERSION, cases };
}

function assertModernCaseShape(raw: unknown, sourceVersion: number): void {
  for (const item of boundedCaseList(raw).items) {
    const itemRecord = objectRecord(item);
    if (sourceVersion < EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION && Object.hasOwn(itemRecord, 'evidenceLinks')) throw new TypeError('Evidence relationships require the current Case schema.');
    if (sourceVersion < ANALYST_CONTEXT_CASE_SCHEMA_VERSION && Object.hasOwn(itemRecord, 'analystContext')) throw new TypeError('Analyst context requires the current Case schema; no data was changed.');
    if (sourceVersion < INCIDENT_CASE_SCHEMA_VERSION && Object.hasOwn(itemRecord, 'attachments')) {
      throw new TypeError('Retained file references require the current Case schema; no data was changed.');
    }
    const evidenceHistory = itemRecord.evidenceHistory;
    for (const snapshot of Array.isArray(evidenceHistory) ? evidenceHistory : []) {
      const record = objectRecord(snapshot);
      if (Object.keys(record).length > 0 && !Object.hasOwn(record, 'inputHostname')) {
        throw new TypeError(`Case schema ${sourceVersion} evidence snapshots must declare their exact submitted hostname, including null; no data was changed.`);
      }
    }
    const actions = itemRecord.actions;
    for (const action of Array.isArray(actions) ? actions : []) {
      const record = objectRecord(action);
      if (Object.keys(record).length > 0 && !Object.hasOwn(record, 'routeObservedAt')) {
        throw new TypeError(`Case schema ${sourceVersion} response actions must declare their route observation time, including null; no data was changed.`);
      }
      if (Object.keys(record).length > 0 && !Object.hasOwn(record, 'routeReviewAfter')) {
        throw new TypeError(`Case schema ${sourceVersion} response actions must declare their route review deadline, including null; no data was changed.`);
      }
    }
    const decisions = itemRecord.decisions;
    for (const decision of Array.isArray(decisions) ? decisions : []) {
      const record = objectRecord(decision);
      if (Object.keys(record).length > 0
        && (!Object.hasOwn(record, 'confidence') || !Object.hasOwn(record, 'confidenceBasis'))) {
        throw new TypeError(`Case schema ${sourceVersion} analyst decisions must declare confidence and its basis; no data was changed.`);
      }
    }
  }
}

/**
 * The schema version declared by a stored/parsed value, or null. The storage
 * wrapper uses this to refuse overwriting data written by a newer, unsupported
 * version instead of silently downgrading it.
 * @param {unknown} raw
 * @returns {number | null}
 */
export function parseStoreVersion(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let descriptor: PropertyDescriptor | undefined;
  try { descriptor = Object.getOwnPropertyDescriptor(raw, 'version'); }
  catch { throw new TypeError('The Case store version could not be inspected safely.'); }
  if (!descriptor) return null;
  if (!Object.hasOwn(descriptor, 'value')) {
    throw new TypeError('The Case store version must not be an accessor.');
  }
  return typeof descriptor.value === 'number' ? descriptor.value : null;
}

/** @param {unknown} raw @returns {unknown[]} */
function asCaseList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const cases = objectRecord(raw).cases;
  if (Array.isArray(cases)) return cases;
  return [];
}

function boundedCaseList(raw: unknown): { items: unknown[]; omitted: number } {
  const source = asCaseList(raw);
  return {
    items: source.slice(0, MAX_CASE_INPUT_RECORDS),
    omitted: Math.max(0, source.length - MAX_CASE_INPUT_RECORDS),
  };
}

/**
 * @param {{ domain: unknown, status?: unknown, disposition?: unknown, source?: unknown, tags?: unknown, evidence?: unknown, note?: unknown }} input
 * @param {string} [nowIso]
 * @returns {CaseRecord}
 */

/**
 * Validates one imported record into a patch. Unlike normalizeCase, absent or
 * invalid scalar fields stay `undefined` (never defaulted) and a missing/invalid
 * updatedAt stays `null` (treated as older than any real local timestamp), so an
 * incomplete import can never win a merge over valid local data. Imported
 * evidence is normalized additively; a snapshot with no captured time falls back
 * only to the imported record's own (older) timestamps, never to "now".
 * @param {unknown} raw
 * @returns {ImportPatch | null}
 */
function extractImportPatch(raw: unknown, importedVersion: number): ImportPatch | null {
  const record = objectRecord(raw);
  if (record.evidenceLinks !== undefined && importedVersion < EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION) throw new TypeError('Evidence relationships require the current Case schema.');
  const domain = normalizeDomain(record.domain);
  if (!domain) return null;
  const importFallback = caseTimestampOrNull(record.updatedAt, importedVersion)
    || caseTimestampOrNull(record.createdAt, importedVersion)
    || null;
  const normalizedFallback = importFallback || '1970-01-01T00:00:00.000Z';
  const timestampOptions = {
    legacyTimestamps: importedVersion < PUBLISHED_V2_3_CASE_SCHEMA_VERSION,
    sourceVersion: importedVersion,
  };
  const immutableOptions = { ...timestampOptions, rejectIdentityConflicts: true };
  const rawEvidence = Array.isArray(record.evidenceHistory) ? record.evidenceHistory : [];
  const evidencePins = normalizeCaseEvidencePins(record.evidencePins, normalizedFallback, {
    allowCertificateObservation: importedVersion >= 11,
    ...immutableOptions,
  });
  const pinIds = new Set(evidencePins.map((item) => item.id));
  const actions = normalizeCaseActions(record.actions, normalizedFallback, { ...timestampOptions, validEvidencePinIds: pinIds });
  const assertions = normalizeCaseAssertions(record.assertions, normalizedFallback, pinIds, timestampOptions);
  const decisions = normalizeCaseDecisions(record.decisions, normalizedFallback, pinIds, immutableOptions);
  const manualTrail = normalizeCaseManualTrail(record.manualTrail, normalizedFallback, timestampOptions);
  const sightings = normalizeCaseSightings(record.sightings, normalizedFallback, pinIds, immutableOptions);
  const observedEffects = normalizeCaseObservedEffectHistory(
    importedVersion >= 13 ? record.observedEffects : undefined,
    normalizedFallback,
    pinIds,
    new Set(sightings.map((item) => item.id)),
    timestampOptions,
    { closures: importedVersion >= 13 ? record.closures : undefined, actions },
  );
  const closures = normalizeCaseClosureHistory(
    importedVersion >= 13 ? record.closures : undefined,
    normalizedFallback,
    new Set(observedEffects.reviews.map((item) => item.id)),
    new Set(actions.map((item) => item.id)),
    timestampOptions,
    buildCaseClosureLinkContext(observedEffects, actions),
  );
  const branchReferences = caseInvestigationBranchReferences({ evidencePins, actions, assertions });
  const branches = importedVersion >= 11
    ? normalizeCaseInvestigationBranches(record.branches, normalizedFallback, branchReferences, timestampOptions)
    : [];
  const brandProfileReferences = importedVersion >= 12
    ? inspectCaseBrandProfileIds(record.brandProfileIds)
    : { ids: [], omitted: 0 };
  const actionsOmitted = Math.max(0, (Array.isArray(record.actions) ? record.actions.length : 0) - actions.length);
  const branchesOmitted = Math.max(0, (Array.isArray(record.branches) ? record.branches.length : 0) - branches.length);
  const authoredHistoryOmitted = [
    [record.evidencePins, evidencePins],
    [record.decisions, decisions],
    [record.assertions, assertions],
    [record.manualTrail, manualTrail],
    [record.sightings, sightings],
    [Array.isArray(record.observedEffects) ? record.observedEffects : objectRecord(record.observedEffects).reviews, observedEffects.reviews],
    [Array.isArray(record.closures) ? record.closures : objectRecord(record.closures).records, closures.records],
  ].reduce((total, [candidates, retained]) => total
    + Math.max(0, (Array.isArray(candidates) ? candidates.length : 0) - (retained as unknown[]).length), actionsOmitted + branchesOmitted);
  const workflow = readCaseWorkflowFields(record, domain, assertions, importedVersion);
  const hasWorkflow = record.workflowMetadata !== undefined || workflow.workflowMetadata.types.length > 0
    || workflow.workflowMetadata.incidentTargets.length > 0 || workflow.workflowMetadata.investigationContext !== null;
  return {
    domain,
    rawId: typeof record.id === 'string' ? record.id : null,
    title: typeof record.title === 'string' && importedVersion >= INCIDENT_CASE_SCHEMA_VERSION ? normalizeCaseObjective(record.title) : undefined,
    status: isValidStatus(record.status) ? record.status : undefined,
    disposition: isValidDisposition(record.disposition) ? record.disposition : undefined,
    reviewReasonCode: Object.hasOwn(record, 'reviewReasonCode')
      ? normalizeReviewReasonCode(record.reviewReasonCode)
      : undefined,
    brandProfileIds: brandProfileReferences.ids,
    brandProfileReferencesOmitted: brandProfileReferences.omitted,
    actionsOmitted,
    branchesOmitted,
    authoredHistoryOmitted,
    source: isValidSource(record.source) ? record.source : undefined,
    evidenceHistory: normalizeEvidenceHistory(rawEvidence, {
      source: 'import',
      fallback: importFallback,
      sourceVersion: importedVersion,
      caseDomain: domain,
    }),
    evidencePins,
    checkpointCollectionReceipts: readCaseCheckpointReceipts(record.checkpointCollectionReceipts, evidencePins, importedVersion),
    decisions,
    actions,
    assertions,
    manualTrail,
    sightings,
    observedEffects,
    closures,
    branches,
    attachments: importedVersion >= INCIDENT_CASE_SCHEMA_VERSION ? readCaseAttachments(record.attachments) : undefined,
    evidenceLinks: readCaseEvidenceLinks(record.evidenceLinks),
    analystContext: readCaseAnalystContext(record.analystContext, importedVersion),
    tags: workflow.tags,
    workflowMetadata: hasWorkflow ? workflow.workflowMetadata : undefined,
    // Imported notes fall back only to the imported record's own timestamps
    // (never "now"), so a timestamp-less note gets a stable, deterministic time
    // and id, and re-importing the same file cannot manufacture a duplicate or a
    // spuriously-newer note.
    notes: normalizeNotes(record.notes, importFallback, importedVersion),
    createdAt: caseTimestampOrNull(record.createdAt, importedVersion),
    updatedAt: caseTimestampOrNull(record.updatedAt, importedVersion),
  };
}

/**
 * An earlier import at capacity may have kept a review or closure without a linked record that did not fit.
 * An item with the local copy's ID is the same record if it matches as supplied, or with only that copy's links.
 */
function additionalOutcomes<T extends { id: string }>(
  local: readonly T[],
  imported: readonly T[],
  withLinksOf: (previous: T, item: T) => T | undefined,
): T[] {
  const existing = new Map(local.map(item => [item.id, item]));
  return imported.filter(item => {
    const previous = existing.get(item.id);
    if (!previous) return true;
    const retained = JSON.stringify(previous);
    if (JSON.stringify(item) !== retained && JSON.stringify(withLinksOf(previous, item)) !== retained) {
      throw new Error('The import conflicts with a local review or closure. Import into a separate workspace instead.');
    }
    return false;
  });
}

function retainLocalAuthoredRecords<T extends { id: string }>(
  local: readonly T[],
  imported: readonly T[],
  maximum: number,
  immutableKind?: 'pins' | 'sightings' | 'decisions',
): { records: T[]; omitted: number } {
  const records = [...local];
  const retained = new Map(records.map(item => [item.id, item]));
  let omitted = 0;
  for (const item of imported) {
    const previous = retained.get(item.id);
    if (previous) {
      if (immutableKind && canonicalArtifactJsonV2(previous) !== canonicalArtifactJsonV2(item)) {
        throw new TypeError(`One Case identifier refers to different retained ${immutableKind}. Import into a separate workspace instead.`);
      }
      continue;
    }
    if (records.length >= maximum) {
      omitted += 1;
      continue;
    }
    records.push(item);
    retained.set(item.id, item);
  }
  return { records, omitted };
}

// Both inputs are normalised, unique and chronological. Retain same-ID
// updates for the history merge, but reserve local slots before admitting
// the newest incoming records. Normalising the combined list first can
// silently evict the oldest local records.
function admitUpdates<T extends { id: string }>(local: readonly T[], incoming: readonly T[], limit: number) {
  const existing = new Set(local.map(item => item.id));
  const additions = incoming.filter(item => !existing.has(item.id));
  let excess = local.length + additions.length - limit;
  if (excess <= 0) return incoming;
  return incoming.filter(item => {
    if (existing.has(item.id)) return true;
    return excess-- <= 0;
  });
}

function omittedRecords<T extends { id: string }>(local: readonly T[], incoming: readonly T[], kept: readonly T[]) {
  const ids = new Set([...local, ...incoming].map(item => item.id));
  return ids.size - kept.length;
}

/** @param {ImportPatch} patch @param {string} now @returns {CaseRecord} */
function caseFromPatch(patch: ImportPatch, now: string): CaseRecord {
  return {
    id: '', // assigned by mergeCases so it can guarantee uniqueness against locals
    domain: patch.domain,
    title: patch.title ?? '',
    status: patch.status ?? DEFAULT_STATUS,
    disposition: patch.disposition ?? DEFAULT_DISPOSITION,
    reviewReasonCode: patch.reviewReasonCode ?? null,
    brandProfileIds: patch.brandProfileIds,
    tags: patch.tags,
    workflowMetadata: patch.workflowMetadata ?? emptyCaseWorkflowMetadata(),
    notes: patch.notes,
    source: patch.source ?? DEFAULT_SOURCE,
    evidenceHistory: patch.evidenceHistory,
    evidencePins: patch.evidencePins,
    ...(patch.checkpointCollectionReceipts === undefined ? {} : { checkpointCollectionReceipts: patch.checkpointCollectionReceipts }),
    decisions: patch.decisions,
    actions: patch.actions,
    assertions: patch.assertions,
    manualTrail: patch.manualTrail,
    sightings: patch.sightings,
    observedEffects: patch.observedEffects,
    closures: patch.closures,
    branches: patch.branches,
    ...(patch.attachments === undefined ? {} : { attachments: patch.attachments }),
    ...(patch.evidenceLinks === undefined ? {} : { evidenceLinks: patch.evidenceLinks }),
    ...(patch.analystContext === undefined ? {} : { analystContext: patch.analystContext }),
    createdAt: patch.createdAt || patch.updatedAt || now,
    updatedAt: patch.updatedAt || patch.createdAt || now,
  };
}

/**
 * Merges an imported patch into an existing local case. Notes, tags, and
 * evidence history are merged additively (never destructive); a scalar field is
 * only overwritten when the import provided a valid value AND is strictly newer
 * than the local record. A patch with no/invalid updatedAt is never newer.
 * @param {CaseRecord} local
 * @param {ImportPatch} patch
 */
function applyImportPatch(
  local: CaseRecord,
  patch: ImportPatch,
): CaseImportOmissions & { record: CaseRecord } {
  const importNewer = patch.updatedAt !== null && Date.parse(patch.updatedAt) > Date.parse(local.updatedAt);
  const fallback = patch.updatedAt || local.updatedAt;
  const noteSelection = retainLocalAuthoredRecords(local.notes, patch.notes, MAX_NOTES_PER_CASE);
  const historySelection = mergeImportedEvidenceHistory(local.evidenceHistory, patch.evidenceHistory, local.domain);
  const pinSelection = retainLocalAuthoredRecords(local.evidencePins, patch.evidencePins, MAX_CASE_EVIDENCE_PINS, 'pins');
  const evidencePins = normalizeCaseEvidencePins(pinSelection.records, fallback);
  const checkpointCollectionReceipts = mergeCaseCheckpointReceipts(local, patch, evidencePins);
  const pinIds = new Set(evidencePins.map((item) => item.id));
  const incomingActions = admitUpdates(local.actions, patch.actions, MAX_CASE_ACTIONS);
  const actions = mergeCaseActions(local.actions, incomingActions, fallback, pinIds);
  const assertionSelection = retainLocalAuthoredRecords(local.assertions, patch.assertions, MAX_CASE_ASSERTIONS);
  const assertions = normalizeCaseAssertions(assertionSelection.records, fallback, pinIds);
  const branchReferences = caseInvestigationBranchReferences({ evidencePins, actions, assertions });
  const localBranches = local.branches ?? [];
  const linkedBranches = normalizeCaseInvestigationBranches(patch.branches, fallback, branchReferences);
  const branches = mergeCaseInvestigationBranches(localBranches,
    admitUpdates(localBranches, linkedBranches, MAX_CASE_INVESTIGATION_BRANCHES), fallback, branchReferences);
  // An earlier import at pin capacity may have retained the record without
  // its unavailable link. Compare the same retainable projection on replay.
  const linkedSightings = normalizeCaseSightings(patch.sightings, fallback, pinIds);
  const sightingSelection = retainLocalAuthoredRecords(local.sightings, linkedSightings, MAX_CASE_SIGHTINGS, 'sightings');
  const sightings = normalizeCaseSightings(sightingSelection.records, fallback, pinIds);
  const sightingIds = new Set(sightings.map((item) => item.id));
  // The normalisers supply chronological histories. Fill free slots newest first
  // within each priority, then let the merge restore chronological order.
  const only = (id: string | null) => new Set(id === null ? [] : [id]);
  const incomingClosures = additionalOutcomes(local.closures.records, patch.closures.records, (previous, item) =>
    normalizeCaseClosureHistory([item], fallback, only(previous.observedEffectReviewId), only(previous.actionId)).records[0]).reverse();
  const incomingReviews = additionalOutcomes(local.observedEffects.reviews, patch.observedEffects.reviews, (previous, item) =>
    normalizeCaseObservedEffectHistory([item], fallback, only(previous.evidencePinId), only(previous.sightingId)).reviews[0]).reverse();
  const closureSlots = MAX_CASE_CLOSURES - local.closures.records.length;
  const reviewSlots = MAX_CASE_OBSERVED_EFFECT_REVIEWS - local.observedEffects.reviews.length;
  const reviewIds = new Set(local.observedEffects.reviews.map(item => item.id));
  const selectedClosures: CaseClosureHistory['records'] = [];
  // Prefer a whole-Case decision. Reserve its supporting review before filling spare slots.
  for (const closure of incomingClosures.sort((a, b) => Number(!!a.responseObject) - Number(!!b.responseObject))) {
    if (selectedClosures.length >= closureSlots) break;
    const id = closure.observedEffectReviewId;
    if (id && !reviewIds.has(id)) {
      if (reviewIds.size >= MAX_CASE_OBSERVED_EFFECT_REVIEWS) continue;
      reviewIds.add(id);
    }
    selectedClosures.push(closure);
  }
  const selectedReviews = incomingReviews.sort((a, b) => Number(reviewIds.has(b.id)) - Number(reviewIds.has(a.id)))
    .slice(0, reviewSlots);
  const observedEffects = mergeCaseObservedEffectHistories(
    local.observedEffects,
    { ...patch.observedEffects, reviews: selectedReviews },
    fallback,
    pinIds,
    sightingIds,
  );
  const closures = mergeCaseClosureHistories(
    local.closures,
    { ...patch.closures, records: selectedClosures },
    fallback,
    new Set(observedEffects.reviews.map((item) => item.id)),
    new Set(actions.map((item) => item.id)),
    buildCaseClosureLinkContext(observedEffects, actions),
  );
  if (local.closures.records.some(item => !closures.records.some(kept => kept.id === item.id))) {
    throw new Error('The import would remove a local closure. No changes were saved.');
  }
  const brandProfileReferences = unionCaseBrandProfileIds(local.brandProfileIds, patch.brandProfileIds);
  const linkedDecisions = normalizeCaseDecisions(patch.decisions, fallback, pinIds);
  const decisionSelection = retainLocalAuthoredRecords(local.decisions, linkedDecisions, MAX_CASE_DECISIONS, 'decisions');
  const decisions = normalizeCaseDecisions(decisionSelection.records, fallback, pinIds);
  const trailSelection = retainLocalAuthoredRecords(local.manualTrail, patch.manualTrail, MAX_CASE_MANUAL_TRAIL_EVENTS);
  const manualTrail = normalizeCaseManualTrail(trailSelection.records, fallback);
  const attachments = mergeCaseAttachments(local.attachments, patch.attachments);
  const evidenceLinks = mergeCaseEvidenceLinks(local.evidenceLinks, patch.evidenceLinks);
  const { records: analystContext, omitted: analystContextOmitted } = mergeCaseAnalystContext(local.analystContext, patch.analystContext);
  const actionsOmitted = omittedRecords(local.actions, patch.actions, actions);
  const branchesOmitted = omittedRecords(localBranches, patch.branches, branches);
  const authoredHistoryOmitted = patch.authoredHistoryOmitted + actionsOmitted + branchesOmitted
    + local.observedEffects.reviews.length + incomingReviews.length - observedEffects.reviews.length
    + local.closures.records.length + incomingClosures.length - closures.records.length
    + noteSelection.omitted
    + pinSelection.omitted
    + decisionSelection.omitted
    + assertionSelection.omitted
    + trailSelection.omitted
    + sightingSelection.omitted
    + analystContextOmitted;
  const { checkpointCollectionReceipts: _previousReceipts, analystContext: _previousContext, ...localFields } = local;
  return { record: {
    ...localFields,
    title: patch.title !== undefined && importNewer ? patch.title : local.title ?? '',
    status: patch.status !== undefined && importNewer ? patch.status : local.status,
    disposition: patch.disposition !== undefined && importNewer ? patch.disposition : local.disposition,
    reviewReasonCode: patch.reviewReasonCode !== undefined && importNewer ? patch.reviewReasonCode : local.reviewReasonCode ?? null,
    brandProfileIds: brandProfileReferences.ids,
    source: patch.source !== undefined && importNewer ? patch.source : local.source,
    evidenceHistory: historySelection.records,
    evidencePins,
    ...(checkpointCollectionReceipts === undefined ? {} : { checkpointCollectionReceipts }),
    decisions,
    actions,
    assertions,
    manualTrail,
    sightings,
    observedEffects,
    closures,
    branches,
    ...(attachments === undefined ? {} : { attachments }),
    ...(evidenceLinks === undefined ? {} : { evidenceLinks }),
    ...(analystContext === undefined ? {} : { analystContext }),
    tags: normalizeTags([...local.tags, ...patch.tags]),
    workflowMetadata: patch.workflowMetadata === undefined
      ? local.workflowMetadata ?? emptyCaseWorkflowMetadata()
      : mergeCaseWorkflowMetadata(local.workflowMetadata ?? emptyCaseWorkflowMetadata(), patch.workflowMetadata, importNewer, local.domain),
    notes: normalizeNotes(noteSelection.records, fallback),
    createdAt: patch.createdAt && Date.parse(patch.createdAt) < Date.parse(local.createdAt) ? patch.createdAt : local.createdAt,
    updatedAt: importNewer ? (patch.updatedAt ?? local.updatedAt) : local.updatedAt,
  }, brandProfileReferencesOmitted: brandProfileReferences.omitted, authoredHistoryOmitted, evidenceHistoryOmitted: historySelection.omitted,
    actionsOmitted: patch.actionsOmitted + actionsOmitted, branchesOmitted: patch.branchesOmitted + branchesOmitted };
}

function pickFreeId(preferred: unknown, domain: string, used: Set<string>): string {
  const wanted = safeId(preferred);
  let id = wanted && !used.has(wanted) ? wanted : deterministicId(domain);
  const base = deterministicId(domain);
  let suffix = 2;
  while (used.has(id)) id = `${base}-${suffix++}`;
  return id;
}

const CASE_EXPORT_ROOT_KEYS = Object.freeze(['version', 'exportedAt', 'cases'] as const);

function assertOnlyEnvelopeKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  const allowedKeys = new Set(allowed);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
    throw new Error(`The WHOISleuth ${label} contains undeclared envelope fields.`);
  }
}

function exactStringList(value: unknown, expected: readonly string[]): boolean {
  return Array.isArray(value)
    && value.length === expected.length
    && value.every((item, index) => item === expected[index]);
}

/**
 * A CLI Case-pack remains browser-importable through its exact top-level Case
 * collection. This projection closes the known pack envelopes before dropping
 * pack-only review and integrity metadata; it does not make an integrity claim.
 * The statically bound CLI verifier remains the exact structure-and-digest
 * verifier for the durable Case-pack version.
 */
function caseCollectionImportEnvelope(importedRaw: unknown): Record<string, unknown> {
  const root = objectRecord(importedRaw);
  const hasPackField = Object.hasOwn(root, 'packet') || Object.hasOwn(root, 'integrity');
  if (!hasPackField) {
    assertOnlyEnvelopeKeys(root, CASE_EXPORT_ROOT_KEYS, 'case export');
    return root;
  }

  assertOnlyEnvelopeKeys(root, CLI_CASE_PACK_ROOT_KEYS, 'CLI Case-pack');
  if (CLI_CASE_PACK_ROOT_KEYS.some((key) => !Object.hasOwn(root, key))) {
    throw new Error('The WHOISleuth CLI Case-pack is missing a required envelope field.');
  }
  const packet = objectRecord(root.packet);
  const integrity = objectRecord(root.integrity);
  const redactionManifest = objectRecord(packet.redactionManifest);
  assertOnlyEnvelopeKeys(packet, CLI_CASE_PACK_PACKET_KEYS, 'CLI Case-pack packet');
  assertOnlyEnvelopeKeys(integrity, CLI_CASE_PACK_INTEGRITY_KEYS, 'CLI Case-pack integrity');
  const rootVersion = root.version;
  const packVersion = packet.version;
  if (Number.isSafeInteger(packVersion) && (packVersion as number) < CLI_CASE_PACK_VERSION) {
    throw new Error(`WHOISleuth CLI Case-pack version ${String(packVersion)} is retired. Re-export it as version ${CLI_CASE_PACK_VERSION}; no data was changed.`);
  }
  if (Number.isSafeInteger(packVersion) && (packVersion as number) > CLI_CASE_PACK_VERSION) {
    throw new Error(`WHOISleuth CLI Case-pack version ${String(packVersion)} is newer than the supported version ${CLI_CASE_PACK_VERSION}; no data was changed.`);
  }
  if (Number.isSafeInteger(rootVersion) && (rootVersion as number) < CASE_SCHEMA_VERSION
    && !CASE_IMPORT_VERSIONS.includes(rootVersion as typeof CASE_IMPORT_VERSIONS[number])) {
    throw new Error(`Case schema ${String(rootVersion)} in this CLI Case-pack is not part of the public compatibility boundary; no data was changed.`);
  }
  if (Number.isSafeInteger(rootVersion) && (rootVersion as number) > CASE_SCHEMA_VERSION) {
    throw new Error(`Case schema ${String(rootVersion)} in this CLI Case-pack is newer than the supported schema ${CASE_SCHEMA_VERSION}; no data was changed.`);
  }
  assertOnlyEnvelopeKeys(redactionManifest, CLI_CASE_PACK_CURRENT_REDACTION_KEYS, 'CLI Case-pack redaction manifest');
  const reports = packet.reports;
  const cases = root.cases;
  const audience = packet.audience;
  if (packet.schema !== CLI_CASE_PACK_SCHEMA
    || packVersion !== CLI_CASE_PACK_VERSION
    || typeof rootVersion !== 'number'
    || !CASE_IMPORT_VERSIONS.includes(rootVersion as typeof CASE_IMPORT_VERSIONS[number])
    || packet.reviewed !== true
    || (audience !== 'internal' && audience !== 'public' && audience !== 'trusted')
    || !Array.isArray(cases)
    || !Array.isArray(reports)
    || reports.length !== cases.length
    || !exactStringList(packet.limitations, CLI_CASE_PACK_LIMITATIONS)
    || !Number.isSafeInteger(redactionManifest.sourceCaseCount)
    || redactionManifest.sourceCaseCount !== cases.length
    || !Number.isSafeInteger(redactionManifest.brandProfileReferencesOmitted)
    || (redactionManifest.brandProfileReferencesOmitted as number) < 0
    || integrity.algorithm !== 'SHA-256'
    || integrity.canonicalization !== 'sorted-json-v2'
    || typeof integrity.digestSha256 !== 'string'
    || !/^sha256:[a-f0-9]{64}$/u.test(integrity.digestSha256)
    || typeof root.exportedAt !== 'string'
    || caseTimestampOrNull(root.exportedAt) !== root.exportedAt) {
    throw new Error('The WHOISleuth CLI Case-pack envelope is invalid.');
  }
  assertCaseCollectionReceiptAudience(root, audience);
  for (const reportValue of reports) {
    const report = objectRecord(reportValue);
    assertOnlyEnvelopeKeys(
      report,
      rootVersion === PUBLIC_CASE_SCHEMA_VERSION ? CLI_CASE_PACK_PUBLIC_REPORT_KEYS : CLI_CASE_PACK_REPORT_KEYS,
      'CLI Case-pack report',
    );
    if (report.schema !== CASE_REPORT_SCHEMA
      || !caseReportVersionMatchesCase(rootVersion, report.schemaVersion)
      || report.generatedAt !== root.exportedAt) {
      throw new Error('The WHOISleuth CLI Case-pack report epoch is invalid.');
    }
  }
  const normalised = normalizeCaseStore(root).cases;
  if (normalised.length !== cases.length
    || (rootVersion === CASE_SCHEMA_VERSION
      && canonicalArtifactJsonV2(cases) !== canonicalArtifactJsonV2(normalised))) {
    throw new Error(`The WHOISleuth CLI Case-pack contains a non-canonical schema ${rootVersion} Case collection.`);
  }
  return { version: rootVersion, exportedAt: root.exportedAt, cases };
}

/**
 * Merges an imported (already parsed) value into the local cases. Predictable
 * and idempotent: unknown records are skipped, matching Case identities merge without
 * losing newer local decisions, and new ones are added until the store bound is
 * reached. An imported envelope that declares a schema version newer than we
 * support is rejected up front (before any local data is touched) rather than
 * reinterpreted.
 * @param {CaseRecord[]} localCases
 * @param {unknown} importedRaw
 */
export function mergeCases(
  localCases: CaseRecord[],
  importedRaw: unknown,
): CaseImportOmissions & { cases: CaseRecord[]; added: number; updated: number; skipped: number } {
  assertBoundedJsonStructure(importedRaw, 'Case import', CASE_INPUT_JSON_LIMITS);
  const importedEnvelope = caseCollectionImportEnvelope(importedRaw);
  const importedVersion = parseStoreVersion(importedEnvelope);
  if (importedVersion !== null && Number.isSafeInteger(importedVersion) && importedVersion < CASE_SCHEMA_VERSION
    && !CASE_IMPORT_VERSIONS.includes(importedVersion as typeof CASE_IMPORT_VERSIONS[number])) {
    throw new Error(`Case schema ${importedVersion} is not part of the supported compatibility boundary. Exact published schemas ${CASE_IMPORT_VERSIONS.filter((version) => version < CASE_SCHEMA_VERSION).join(', ')} migrate to schema ${CASE_SCHEMA_VERSION}; no data was changed.`);
  }
  if (importedVersion !== null && Number.isSafeInteger(importedVersion) && importedVersion > CASE_SCHEMA_VERSION) {
    throw new Error(`Case schema ${importedVersion} is newer than the supported schema ${CASE_SCHEMA_VERSION}; no data was changed.`);
  }
  if (!CASE_IMPORT_VERSIONS.includes(importedVersion as typeof CASE_IMPORT_VERSIONS[number])
    || !Array.isArray(importedEnvelope.cases)) {
    throw new Error(`Expected a well-formed WHOISleuth Case export using schema ${CASE_SCHEMA_VERSION}; no data was changed.`);
  }
  if (importedVersion !== null && importedVersion >= PUBLISHED_V2_3_CASE_SCHEMA_VERSION) assertModernCaseShape(importedEnvelope, importedVersion);
  const local = normalizeCaseStore(localCases).cases;
  const supportedImportedVersion = importedVersion ?? 0;
  const byId = new Map(local.map((item) => [item.id, item]));
  const usedIds = new Set(local.map((item) => item.id));
  let added = 0;
  let updated = 0;
  const imported = boundedCaseList(importedEnvelope);
  let skipped = imported.omitted;
  let brandProfileReferencesOmitted = 0;
  let authoredHistoryOmitted = 0;
  let actionsOmitted = 0, branchesOmitted = 0;
  let evidenceHistoryOmitted = 0;
  const fallback = new Date(0).toISOString();
  const importedIds = new Set<string>();
  for (const item of imported.items) {
    const patch = extractImportPatch(item, supportedImportedVersion);
    if (!patch) {
      skipped += 1;
      continue;
    }
    const importedId = safeId(patch.rawId);
    if (supportedImportedVersion >= INCIDENT_CASE_SCHEMA_VERSION && importedId) {
      if (importedIds.has(importedId)) throw new Error('Incident Case imports cannot repeat a declared Case ID. No data was changed.');
      importedIds.add(importedId);
    }
    let existing = importedId ? byId.get(importedId) : undefined;
    if (existing && existing.domain !== patch.domain) {
      if (supportedImportedVersion >= INCIDENT_CASE_SCHEMA_VERSION) throw new Error('An imported Case ID belongs to a different domain in this workspace. No data was changed.');
      existing = undefined;
    }
    if (!existing && (supportedImportedVersion < INCIDENT_CASE_SCHEMA_VERSION || !importedId)) {
      const matchingDomain = [...byId.values()].filter(record => record.domain === patch.domain);
      if (matchingDomain.length > 1) {
        throw new Error(`The imported record for ${patch.domain} has no matching Case identity and several incidents exist. Import it into a separate workspace to review it without merging incidents; no data was changed.`);
      }
      existing = matchingDomain[0];
    }
    if (existing) {
      const merged = applyImportPatch(existing, patch);
      byId.set(existing.id, merged.record);
      brandProfileReferencesOmitted += patch.brandProfileReferencesOmitted + merged.brandProfileReferencesOmitted;
      authoredHistoryOmitted += merged.authoredHistoryOmitted;
      actionsOmitted += merged.actionsOmitted;
      branchesOmitted += merged.branchesOmitted;
      evidenceHistoryOmitted += merged.evidenceHistoryOmitted;
      updated += 1;
    } else if (byId.size < MAX_CASES) {
      const record = caseFromPatch(patch, fallback);
      record.id = pickFreeId(patch.rawId, patch.domain, usedIds);
      usedIds.add(record.id);
      byId.set(record.id, record);
      brandProfileReferencesOmitted += patch.brandProfileReferencesOmitted;
      authoredHistoryOmitted += patch.authoredHistoryOmitted;
      actionsOmitted += patch.actionsOmitted;
      branchesOmitted += patch.branchesOmitted;
      added += 1;
    } else {
      skipped += 1;
    }
  }
  return {
    cases: normalizeCaseStore([...byId.values()]).cases,
    added,
    updated,
    skipped,
    brandProfileReferencesOmitted,
    authoredHistoryOmitted,
    actionsOmitted,
    branchesOmitted,
    evidenceHistoryOmitted,
  };
}
