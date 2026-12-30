// Pure, framework-neutral analyst-case records, evidence histories, bounded
// record normalization, and analyst updates.

import { httpSummaryFieldIsObserved, normalizeHttpSummary } from './http-summary.mts';
import { normalizeOpportunityModelVersion } from '../analysis/opportunity-scoring.mts';
import { normalizeRetainedScore, normalizeRiskModelVersion } from '../analysis/risk-scoring.mts';
import { latestObservationCohort } from '../evidence/latest-observations.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { registrarComparisonKey } from '../evidence/registration-object-scope.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { COLLECTION_RECEIPT_CASE_SCHEMA_VERSION, EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION, OBJECT_RESPONSE_CASE_SCHEMA_VERSION, PUBLISHED_V2_3_CASE_SCHEMA_VERSION } from '../contracts/case-portability.mts';
import { parseLookupCollectionReceipt, lookupCollectionReceiptIdentity } from '../evidence/lookup-collection-receipt.mts';
import { validWebObservationMode } from '../evidence/lookup-target.mts';
import { normalizeWebCollectionQuality, webCollectionAllowsComparison } from '../evidence/collection-quality.mts';
import {
  MAX_EVIDENCE_CHANGES,
  MAX_EVIDENCE_DETAIL_LENGTH,
  MAX_EVIDENCE_FACTORS,
  MAX_EVIDENCE_MUTATIONS,
  MAX_EVIDENCE_NAMESERVERS,
  MAX_EVIDENCE_SNAPSHOTS_PER_CASE,
  MAX_EVIDENCE_STRING_LENGTH,
  MAX_EVIDENCE_TITLE_LENGTH,
  type CaseEvidenceMaterial,
  type CaseEvidenceSnapshot,
  type CaseRecord,
  type CompareFieldSpec,
  type EvidenceChange,
  type EvidenceFactor,
  type SnapshotOptions,
} from './case-record-contracts.mts';
import {
  CONCLUSIVE_AVAILABILITY,
  DEFAULT_EVIDENCE_SOURCE,
  EVIDENCE_SOURCE_RANK,
  EVIDENCE_SOURCE_SET,
  REGISTERED_LIKE,
  caseTimestampOrNull,
  hashString,
  isoOrNull,
  normalizeEvidenceHostnameForCase,
  objectRecord,
  safeId,
} from './case-record-core.mts';

function evidenceString(value: unknown, max: number = MAX_EVIDENCE_STRING_LENGTH): string | null {
  if (value == null) return null;
  const text = String(value).trim().slice(0, max);
  return text || null;
}

/** Whether a score was supplied that no model can give. Its factors stay readable, but its model cannot vouch for them. */
const unusableScore = (value: unknown): boolean => value !== undefined && value !== null && normalizeRetainedScore(value) === null;

function boolOrNull(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

// Accepts both the display factor shape ({ label, delta }) emitted by the
// scoring module and the stored snapshot shape ({ label, points }). Exact pairs
// are deduplicated and the result is sorted deterministically (largest
// contribution first, then label) so input order alone can never change a
// snapshot's fingerprint and two equal factor sets in different order collapse.
function compareFactors(a: EvidenceFactor, b: EvidenceFactor): number {
  return b.points - a.points || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0);
}

function normalizeFactors(value: unknown, legacyOrder = false): EvidenceFactor[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: EvidenceFactor[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const item = objectRecord(raw);
    const label = evidenceString(item.label);
    const source = item.points ?? item.delta;
    const rounded = typeof source === 'number' && Number.isFinite(source) ? Math.round(source) : null;
    if (label === null || rounded === null) continue;
    const points = rounded === 0 ? 0 : rounded; // collapse -0 to 0
    const key = `${label}\u0000${points}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, points });
  }
  out.sort(legacyOrder ? (a, b) => b.points - a.points || a.label.localeCompare(b.label) : compareFactors);
  return out.slice(0, MAX_EVIDENCE_FACTORS);
}

// Case-insensitive, terminal-dot-stripped, deduplicated and sorted so a
// nameserver set has one canonical form regardless of source casing/order.
function normalizeNameserverList(value: unknown): string[] {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[;\s]+/)
      : [];
  const seen = new Set<string>();
  for (const raw of values) {
    const ns = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\.$/, '').slice(0, MAX_EVIDENCE_STRING_LENGTH);
    if (ns) seen.add(ns);
  }
  return [...seen].sort().slice(0, MAX_EVIDENCE_NAMESERVERS);
}

function normalizeMutationList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const raw of value) {
    const token = String(raw == null ? '' : raw).trim().slice(0, MAX_EVIDENCE_STRING_LENGTH);
    if (token) seen.add(token);
  }
  return [...seen].sort().slice(0, MAX_EVIDENCE_MUTATIONS);
}

function dayOf(value: unknown): string | null {
  const iso = isoOrNull(value);
  return iso ? iso.slice(0, 10) : null;
}

function lifecycleTimestamp(value: unknown, sourceVersion?: number | null): string | null {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return caseTimestampOrNull(`${value}T00:00:00Z`);
  }
  return caseTimestampOrNull(value, sourceVersion);
}

// Capture completeness is recorded explicitly, never inferred from whether a
// boolean happens to be false. 'fast' captures skip the DNS/site/HTML probes;
// 'deep' evaluates them; 'unknown' is for migrated/imported evidence whose depth
// we cannot trust.
const EVIDENCE_SCAN_DEPTHS = new Set(['fast', 'deep']);
function normalizeScanDepth(value: unknown): string {
  return typeof value === 'string' && EVIDENCE_SCAN_DEPTHS.has(value) ? value : 'unknown';
}

// Signals only a deep scan evaluates. On a 'fast' capture these are forced to
// null (an unevaluated field, not an observed `false`) so a later comparison
// cannot mistake "not scanned" for "signal removed".
const DEEP_SIGNAL_FIELDS: Array<keyof CaseEvidenceMaterial> = [
  'hasMx', 'hasSpf', 'hasDmarc', 'activityStatus', 'pageTitle', 'websiteProbeDetail',
  'httpSummaryVersion', 'httpEvidenceStatus', 'httpFinalOrigin', 'httpResponseStatus', 'httpTransportSecurity', 'httpRedirectCount',
  'httpCrossOriginRedirect', 'httpHttpsDowngrade', 'httpContentType', 'httpSecurityHeaders',
  'faviconMatch', 'faviconNearMatch', 'reusesOfficialAssets', 'hasPasswordField', 'hasExternalFormAction', 'phishingLanguageMatch',
  'pageBaselineMatch',
  'hasExternalPasswordForm',
];

// Ordered list of the fields that make up a snapshot's *material* identity -
// everything except capture timestamps, snapshot id and source. `scanDepth` is
// included so captures of differing completeness can never be confused for one
// another. Deterministic ordering here is what makes the fingerprint stable.
const MATERIAL_FIELD_ORDER: Array<keyof CaseEvidenceMaterial> = [
  'inputHostname',
  'observationHostname',
  'webObservationMode',
  'scanDepth',
  'webCollectionQuality',
  'collectionReceipt',
  'availability', 'confidence', 'riskModelVersion', 'riskScore', 'opportunityModelVersion', 'opportunityScore',
  'riskFactors', 'opportunityFactors',
  'registrar', 'createdDate', 'expiryDate', 'nameservers',
  'hasMx', 'hasSpf', 'hasDmarc',
  'activityStatus', 'websiteProbeDetail', 'pageTitle',
  'httpSummaryVersion', 'httpEvidenceStatus', 'httpFinalOrigin', 'httpResponseStatus', 'httpTransportSecurity', 'httpRedirectCount',
  'httpCrossOriginRedirect', 'httpHttpsDowngrade', 'httpContentType', 'httpSecurityHeaders',
  'faviconMatch', 'faviconNearMatch', 'reusesOfficialAssets', 'hasPasswordField', 'hasExternalFormAction', 'phishingLanguageMatch',
  'privacyProtected', 'idnReferenceMatch', 'pageBaselineMatch', 'hasActiveBrandProfile',
  'profileContextState', 'profileContextLimitation',
  'mutationTypes',
  'hasExternalPasswordForm',
];

// The canonical, comparison-safe value of a material field. Registrar casing,
// nameserver order, and sub-day timestamps are collapsed so they can never
// count as a "change"; a non-conclusive availability contributes nothing.
// Earlier snapshots and their published report timelines used the same ASCII key.
function earlierRegistrarKey(value: unknown): string {
  return typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : '';
}

function materialValue(field: keyof CaseEvidenceMaterial, snapshot: CaseEvidenceMaterial, legacyOrder = false): unknown {
  switch (field) {
    case 'availability':
      return typeof snapshot.availability === 'string' && CONCLUSIVE_AVAILABILITY.has(snapshot.availability)
        ? snapshot.availability
        : null;
    case 'registrar':
      return registrarComparisonKey(snapshot.registrar) || null;
    case 'createdDate':
      return dayOf(snapshot.createdDate);
    case 'expiryDate':
      return dayOf(snapshot.expiryDate);
    case 'nameservers':
      return snapshot.nameservers;
    case 'httpSecurityHeaders':
      return snapshot.httpSecurityHeaders;
    case 'mutationTypes':
      return snapshot.mutationTypes;
    case 'riskFactors':
      return (legacyOrder ? snapshot.riskFactors : [...snapshot.riskFactors].sort(compareFactors)).map((factor) => [factor.label, factor.points]);
    case 'opportunityFactors':
      return (legacyOrder ? snapshot.opportunityFactors : [...snapshot.opportunityFactors].sort(compareFactors)).map((factor) => [factor.label, factor.points]);
    default:
      return snapshot[field] ?? null;
  }
}

function isEmptyMaterial(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'string') return value.trim() === '';
  return false; // finite numbers and booleans (incl. `false`) are material
}

// Fields that describe the capture rather than assert evidence, so they never
// on their own keep an otherwise-empty snapshot alive.
const NON_EVIDENCE_MATERIAL = new Set(['inputHostname', 'observationHostname', 'webObservationMode', 'scanDepth', 'webCollectionQuality', 'collectionReceipt', 'confidence']);

// A snapshot with no material evidence (only timestamps/source/depth, or only a
// bare confidence/unknown-availability) is dropped rather than added to a
// timeline.
function hasMaterialEvidence(snapshot: CaseEvidenceMaterial): boolean {
  for (const field of MATERIAL_FIELD_ORDER) {
    if (NON_EVIDENCE_MATERIAL.has(field)) continue;
    if (!isEmptyMaterial(materialValue(field, snapshot))) return true;
  }
  return false;
}

// Deterministic string form of the material identity, keys in fixed order.
function canonicalMaterialString(snapshot: CaseEvidenceMaterial, legacyOrder = false): string {
  const canonical: Record<string, unknown> = {};
  for (const field of MATERIAL_FIELD_ORDER) {
    const value = materialValue(field, snapshot, legacyOrder);
    // Optional collection context does not alter historical fingerprints when
    // absent; recorded context separates otherwise-identical captures.
    if ((field === 'inputHostname' || field === 'observationHostname' || field === 'webObservationMode' || field === 'webCollectionQuality' || field === 'collectionReceipt' || field === 'hasExternalPasswordForm') && value === null) continue;
    canonical[field] = value;
  }
  return JSON.stringify(canonical);
}

/**
 * Normalizes one arbitrary value into a bounded evidence snapshot, or null when
 * it carries no material evidence or cannot be placed in time.
 *
 * `capturedAt` comes from the value itself when valid, else `options.fallback`.
 * Callers that represent a genuine "now" capture (Lookup/Bulk/local migration)
 * pass a real fallback; the import path deliberately passes an older case
 * timestamp (never "now") so malformed imported evidence can't appear newest.
 * @param {unknown} raw
 * @param {{ source?: string, fallback?: string | null, sourceVersion?: number | null, caseDomain?: string | null }} [options]
 * @returns {CaseEvidenceSnapshot | null}
 */
export function normalizeSnapshot(raw: unknown, options: SnapshotOptions = {}): CaseEvidenceSnapshot | null {
  const built = buildSnapshot(raw, options);
  return built ? built.snapshot : null;
}

/** Shared artefacts use receipt-free identities, not hashes of private choices.
 * Unchanged historical histories keep their exact identifiers. */
export function caseEvidenceWithoutCollectionReceipts(record: Pick<CaseRecord, 'domain' | 'evidenceHistory'>): CaseEvidenceSnapshot[] {
  if (!Array.isArray(record.evidenceHistory)) return [];
  if (!record.evidenceHistory.some(snapshot => snapshot?.collectionReceipt !== undefined)) {
    return structuredClone(record.evidenceHistory);
  }
  return normalizeEvidenceHistory(record.evidenceHistory.map(snapshot => {
    if (!snapshot || typeof snapshot !== 'object') return snapshot;
    const { collectionReceipt: _receipt, ...evidence } = snapshot;
    return evidence;
  }), {
    fallback: null, caseDomain: record.domain,
  });
}

/** @returns {{ snapshot: CaseEvidenceSnapshot, material: string } | null} */
function buildSnapshot(
  raw: unknown,
  options: SnapshotOptions,
): { snapshot: CaseEvidenceSnapshot; material: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = objectRecord(raw);
  if (record.hasExternalPasswordForm !== undefined && options.sourceVersion != null && options.sourceVersion < OBJECT_RESPONSE_CASE_SCHEMA_VERSION) throw new TypeError('Password-form attribution requires Case schema 18 or later; historical evidence was not reinterpreted.');
  if (record.factorOrder !== undefined && record.factorOrder !== 'code-unit-v1') return null;
  const historicalSchema = options.sourceVersion !== undefined && Number(options.sourceVersion) <= PUBLISHED_V2_3_CASE_SCHEMA_VERSION;
  if (historicalSchema && record.factorOrder !== undefined) return null;
  // Fieldless retained snapshots keep their original identity algorithm. New
  // captures declare code-unit ordering; the declaration survives every save.
  const legacyOrder = historicalSchema || (record.factorOrder === undefined && typeof record.fingerprint === 'string');
  const scanDepth = normalizeScanDepth(record.scanDepth);
  const collectionReceipt = parseLookupCollectionReceipt(record.collectionReceipt);
  if (collectionReceipt && options.sourceVersion != null && options.sourceVersion < COLLECTION_RECEIPT_CASE_SCHEMA_VERSION) {
    throw new TypeError('Collection receipts require Case schema 20 or later; historical evidence was not reinterpreted.');
  }
  if (collectionReceipt && (collectionReceipt.targetClass !== 'domain' || collectionReceipt.requestedDepth !== scanDepth)) {
    throw new TypeError('Collection receipt does not match the Case assessment.');
  }
  const httpSummary = normalizeHttpSummary(record);
  const webCollectionQuality = normalizeWebCollectionQuality(record.webCollectionQuality, scanDepth);
  if (webCollectionQuality && options.sourceVersion != null && options.sourceVersion < EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION) {
    throw new TypeError('Web collection quality requires Case schema 17 or later; historical evidence was not reinterpreted.');
  }
  const acceptsProfileContext = options.sourceVersion === undefined || Number(options.sourceVersion) >= 12;
  const acceptsInputHostname = options.sourceVersion === undefined || Number(options.sourceVersion) >= 13;
  const acceptsObservationHostname = options.sourceVersion === undefined || Number(options.sourceVersion) > PUBLISHED_V2_3_CASE_SCHEMA_VERSION;
  const observationHostname = acceptsObservationHostname
    ? normalizeEvidenceHostnameForCase(record.observationHostname, options.caseDomain)
    : null;
  if (acceptsObservationHostname && record.observationHostname != null && !observationHostname) return null;
  if (acceptsObservationHostname && !validWebObservationMode(record.webObservationMode)) return null;
  const fields: CaseEvidenceMaterial = {
    inputHostname: acceptsInputHostname
      ? normalizeEvidenceHostnameForCase(record.inputHostname, options.caseDomain)
      : null,
    ...(observationHostname ? { observationHostname } : {}),
    ...(acceptsObservationHostname && scanDepth !== 'fast' && record.webObservationMode === 'selected_url' ? { webObservationMode: record.webObservationMode } : {}),
    scanDepth,
    ...(webCollectionQuality ? { webCollectionQuality } : {}),
    ...(collectionReceipt ? { collectionReceipt } : {}),
    availability: evidenceString(record.availability),
    confidence: evidenceString(record.confidence),
    riskModelVersion: unusableScore(record.riskScore) ? null : normalizeRiskModelVersion(record.riskModelVersion),
    riskScore: normalizeRetainedScore(record.riskScore),
    opportunityModelVersion: unusableScore(record.opportunityScore) ? null : normalizeOpportunityModelVersion(record.opportunityModelVersion),
    opportunityScore: normalizeRetainedScore(record.opportunityScore),
    riskFactors: normalizeFactors(record.riskFactors, legacyOrder),
    opportunityFactors: normalizeFactors(record.opportunityFactors, legacyOrder),
    registrar: evidenceString(record.registrar),
    createdDate: lifecycleTimestamp(record.createdDate, options.sourceVersion),
    expiryDate: lifecycleTimestamp(record.expiryDate, options.sourceVersion),
    nameservers: normalizeNameserverList(record.nameservers),
    hasMx: boolOrNull(record.hasMx),
    hasSpf: boolOrNull(record.hasSpf),
    hasDmarc: boolOrNull(record.hasDmarc),
    activityStatus: evidenceString(record.activityStatus),
    websiteProbeDetail: evidenceString(record.websiteProbeDetail, MAX_EVIDENCE_DETAIL_LENGTH),
    pageTitle: evidenceString(record.pageTitle, MAX_EVIDENCE_TITLE_LENGTH),
    httpSummaryVersion: httpSummary?.httpSummaryVersion ?? null,
    httpEvidenceStatus: httpSummary?.httpEvidenceStatus ?? null,
    httpFinalOrigin: httpSummary?.httpFinalOrigin ?? null,
    httpResponseStatus: httpSummary?.httpResponseStatus ?? null,
    httpTransportSecurity: httpSummary?.httpTransportSecurity ?? null,
    httpRedirectCount: httpSummary?.httpRedirectCount ?? null,
    httpCrossOriginRedirect: httpSummary?.httpCrossOriginRedirect ?? null,
    httpHttpsDowngrade: httpSummary?.httpHttpsDowngrade ?? null,
    httpContentType: httpSummary?.httpContentType ?? null,
    httpSecurityHeaders: httpSummary?.httpSecurityHeaders ?? null,
    faviconMatch: boolOrNull(record.faviconMatch),
    faviconNearMatch: boolOrNull(record.faviconNearMatch),
    reusesOfficialAssets: boolOrNull(record.reusesOfficialAssets),
    hasPasswordField: boolOrNull(record.hasPasswordField),
    hasExternalFormAction: boolOrNull(record.hasExternalFormAction),
    ...(record.hasExternalPasswordForm === undefined ? {} : { hasExternalPasswordForm: boolOrNull(record.hasExternalPasswordForm) }),
    phishingLanguageMatch: evidenceString(record.phishingLanguageMatch),
    privacyProtected: boolOrNull(record.privacyProtected),
    idnReferenceMatch: boolOrNull(record.idnReferenceMatch),
    pageBaselineMatch: boolOrNull(record.pageBaselineMatch),
    hasActiveBrandProfile: boolOrNull(record.hasActiveBrandProfile),
    profileContextState: acceptsProfileContext && ['loading', 'ready', 'unavailable'].includes(String(record.profileContextState))
      ? record.profileContextState as 'loading' | 'ready' | 'unavailable'
      : null,
    profileContextLimitation: acceptsProfileContext
      ? evidenceString(record.profileContextLimitation, MAX_EVIDENCE_DETAIL_LENGTH)
      : null,
    mutationTypes: normalizeMutationList(record.mutationTypes),
  };
  // A version without an actual risk assessment is orphaned metadata. Drop it
  // so it cannot make otherwise-identical evidence look materially different.
  if (fields.riskScore === null && fields.riskFactors.length === 0) fields.riskModelVersion = null;
  if (fields.opportunityScore === null && fields.opportunityFactors.length === 0) fields.opportunityModelVersion = null;
  if (webCollectionQuality) {
    for (const field of ['hasPasswordField', 'hasExternalFormAction', 'hasExternalPasswordForm', 'pageBaselineMatch', 'faviconMatch', 'faviconNearMatch', 'reusesOfficialAssets'] as const) {
      if (fields[field] === false && !webCollectionAllowsComparison(field, webCollectionQuality, scanDepth)) fields[field] = null;
    }
  }
  // A fast capture never evaluates the deep signals, so any value supplied for
  // them (e.g. a profile's default `false`) is discarded as unevaluated.
  if (scanDepth === 'fast') {
    Object.assign(fields, {
      hasMx: null,
      hasSpf: null,
      hasDmarc: null,
      activityStatus: null,
      websiteProbeDetail: null,
      pageTitle: null,
      httpSummaryVersion: null,
      httpEvidenceStatus: null,
      httpFinalOrigin: null,
      httpResponseStatus: null,
      httpTransportSecurity: null,
      httpRedirectCount: null,
      httpCrossOriginRedirect: null,
      httpHttpsDowngrade: null,
      httpContentType: null,
      httpSecurityHeaders: null,
      faviconMatch: null,
      faviconNearMatch: null,
      reusesOfficialAssets: null,
      hasPasswordField: null,
      hasExternalFormAction: null,
      ...(record.hasExternalPasswordForm === undefined ? {} : { hasExternalPasswordForm: null }),
      phishingLanguageMatch: null,
      pageBaselineMatch: null,
    });
  }
  if (!hasMaterialEvidence(fields)) return null;

  const capturedAt = caseTimestampOrNull(record.capturedAt, options.sourceVersion) || options.fallback || null;
  if (!capturedAt) return null; // an evidence entry with no placeable time is skipped
  let firstCapturedAt = caseTimestampOrNull(record.firstCapturedAt, options.sourceVersion) || capturedAt;
  if (Date.parse(firstCapturedAt) > Date.parse(capturedAt)) firstCapturedAt = capturedAt;

  const source = typeof record.source === 'string' && EVIDENCE_SOURCE_SET.has(record.source)
    ? record.source
    : typeof options.source === 'string' && EVIDENCE_SOURCE_SET.has(options.source)
      ? options.source
      : DEFAULT_EVIDENCE_SOURCE;

  const material = canonicalMaterialString(fields);
  const ordered = legacyOrder ? canonicalMaterialString(fields, true) : material;
  let fingerprint = hashString(ordered);
  // Preserve a matching historical ID, never its lossy key for deduplication.
  if (fields.registrar && typeof record.fingerprint === 'string' && record.fingerprint !== fingerprint) {
    const registrar = earlierRegistrarKey(fields.registrar) || null;
    const previous = hashString(canonicalMaterialString({ ...fields, registrar }, legacyOrder));
    if (previous === record.fingerprint) fingerprint = previous;
  }
  const snapshot: CaseEvidenceSnapshot = {
    id: `ev-${fingerprint}`,
    fingerprint,
    ...(!legacyOrder ? { factorOrder: 'code-unit-v1' as const } : {}),
    firstCapturedAt,
    capturedAt,
    source,
    ...fields,
  };
  return { snapshot, material };
}

function sourceRank(source: string): number {
  return EVIDENCE_SOURCE_RANK[source as keyof typeof EVIDENCE_SOURCE_RANK] ?? 0;
}

// Deterministic winner between two sources for the same material evidence.
// Higher rank wins; on a rank tie (e.g. lookup vs bulk) the source tied to the
// later observation wins; if those also tie, the lexically-smaller source is
// chosen so the result never depends on input order.
function chooseSource(kept: CaseEvidenceSnapshot, incoming: CaseEvidenceSnapshot): string {
  const rankKept = sourceRank(kept.source);
  const rankIncoming = sourceRank(incoming.source);
  if (rankIncoming !== rankKept) return rankIncoming > rankKept ? incoming.source : kept.source;
  const timeKept = Date.parse(kept.capturedAt);
  const timeIncoming = Date.parse(incoming.capturedAt);
  if (timeIncoming !== timeKept) return timeIncoming > timeKept ? incoming.source : kept.source;
  return kept.source <= incoming.source ? kept.source : incoming.source;
}

// Two materially identical captures collapse into one timeline entry: earliest
// first-seen, latest observed time, and a deterministically-chosen source.
function mergeDuplicateSnapshots(
  kept: CaseEvidenceSnapshot,
  incoming: CaseEvidenceSnapshot,
): CaseEvidenceSnapshot {
  const firstCapturedAt = Date.parse(incoming.firstCapturedAt) < Date.parse(kept.firstCapturedAt)
    ? incoming.firstCapturedAt
    : kept.firstCapturedAt;
  const capturedAt = Date.parse(incoming.capturedAt) > Date.parse(kept.capturedAt)
    ? incoming.capturedAt
    : kept.capturedAt;
  const source = chooseSource(kept, incoming);
  // Preserve an existing historical identifier when a new capture contains
  // the same evidence under the newer ordering declaration.
  const base = kept.factorOrder && !incoming.factorOrder ? incoming : kept;
  return { ...base, firstCapturedAt, capturedAt, source };
}

function compareSnapshotChrono(a: CaseEvidenceSnapshot, b: CaseEvidenceSnapshot): number {
  return (
    Date.parse(a.capturedAt) - Date.parse(b.capturedAt) ||
    Date.parse(a.firstCapturedAt) - Date.parse(b.firstCapturedAt) ||
    a.fingerprint.localeCompare(b.fingerprint)
  );
}

/**
 * Normalizes a list of arbitrary values into a bounded, chronological,
 * material-deduplicated evidence history. Identical material collapses to one
 * entry (regardless of differing ids or timestamps); the newest distinct
 * snapshots are retained up to the per-case bound; ids are made unique within
 * the case.
 * @param {unknown} rawList
 * @param {{ source?: string, fallback?: string | null, sourceVersion?: number | null, caseDomain?: string | null }} [options]
 * @returns {CaseEvidenceSnapshot[]}
 */
export function normalizeEvidenceHistory(
  rawList: unknown,
  options: SnapshotOptions = {},
): CaseEvidenceSnapshot[] {
  const ordered = [...evidenceByMaterial(rawList, options).values()].sort(compareSnapshotChrono);
  const kept = ordered.slice(Math.max(0, ordered.length - MAX_EVIDENCE_SNAPSHOTS_PER_CASE));
  return assignUniqueSnapshotIds(kept);
}

function evidenceByMaterial(rawList: unknown, options: SnapshotOptions): Map<string, CaseEvidenceSnapshot> {
  const list = Array.isArray(rawList) ? rawList : [];
  const byMaterial = new Map<string, CaseEvidenceSnapshot>();
  for (const raw of list) {
    const built = buildSnapshot(raw, options);
    if (!built) continue;
    const existing = byMaterial.get(built.material);
    // Verify full material equality, not just the short fingerprint, so a hash
    // collision can never merge two genuinely different snapshots.
    byMaterial.set(built.material, existing ? mergeDuplicateSnapshots(existing, built.snapshot) : built.snapshot);
  }
  return byMaterial;
}

/** Imports add observations without evicting existing local material. Ordinary
 * collection still uses the newest-history policy in normalizeEvidenceHistory. */
export function mergeImportedEvidenceHistory(
  local: readonly CaseEvidenceSnapshot[],
  imported: readonly CaseEvidenceSnapshot[],
  caseDomain: string,
): { records: CaseEvidenceSnapshot[]; omitted: number } {
  const options: SnapshotOptions = { source: 'import', fallback: null, caseDomain };
  const retained = evidenceByMaterial(normalizeEvidenceHistory(local, options), options);
  let omitted = 0;
  for (const [material, incoming] of evidenceByMaterial(imported, options)) {
    const existing = retained.get(material);
    if (existing) retained.set(material, mergeDuplicateSnapshots(existing, incoming));
    else if (retained.size < MAX_EVIDENCE_SNAPSHOTS_PER_CASE) retained.set(material, incoming);
    else omitted += 1;
  }
  return { records: assignUniqueSnapshotIds([...retained.values()].sort(compareSnapshotChrono)), omitted };
}

function assignUniqueSnapshotIds(snapshots: CaseEvidenceSnapshot[]): CaseEvidenceSnapshot[] {
  const used = new Set<string>();
  return snapshots.map((snapshot) => {
    let id = safeId(snapshot.id) || `ev-${snapshot.fingerprint}`;
    if (used.has(id)) {
      const base = id;
      let suffix = 2;
      while (used.has(id)) id = `${base}-${suffix++}`;
    }
    used.add(id);
    return snapshot.id === id ? snapshot : { ...snapshot, id };
  });
}

/**
 * The host a retained snapshot observed. Snapshots from formats before the
 * observation hostname existed observed the Case domain; a submitted input
 * hostname is never taken as the observed host.
 */
export function caseSnapshotObservedHost(caseDomain: string, snapshot: { observationHostname?: string | null }): string {
  return normalizeDomain(snapshot.observationHostname ?? caseDomain);
}

/** Select from an admitted history without assigning order to equal or unknown capture times. */
export function currentCaseEvidence(
  record: { evidenceHistory?: readonly CaseEvidenceSnapshot[] } | null | undefined,
) {
  const history = record && Array.isArray(record.evidenceHistory) ? record.evidenceHistory : [];
  const cohort = latestObservationCohort(history, (snapshot) => snapshot.capturedAt);
  const snapshot = cohort.undated.length === 0 && cohort.latest.length === 1 ? cohort.latest[0]! : null;
  return {
    snapshot,
    candidates: [...cohort.latest, ...cohort.undated],
    capturedAt: cohort.observedAt,
    limitation: cohort.undated.length
      ? 'Retained snapshots include an unknown capture time. No single latest assessment is selected.'
      : cohort.latest.length > 1
        ? 'Distinct snapshots share the latest capture time. No single latest assessment is selected.'
        : null,
  };
}

/** The unique latest retained snapshot, or null for empty or temporally ambiguous evidence. */
export function latestCaseEvidence(
  record: { evidenceHistory?: readonly CaseEvidenceSnapshot[] } | null | undefined,
): CaseEvidenceSnapshot | null {
  return currentCaseEvidence(record).snapshot;
}

/** Chronological presentation and comparison admission shared by the browser and Case report. */
export function caseEvidenceTimeline(history: readonly CaseEvidenceSnapshot[] | null | undefined) {
  return buildEvidenceTimeline(history, 'current', true);
}

/** Reproduce published report fields only; not current analyst comparisons. */
export function publishedCaseEvidenceTimelineForVerification(history: readonly CaseEvidenceSnapshot[], withQuality: boolean | 'current' = false) {
  return buildEvidenceTimeline(history, withQuality === 'current' ? 'current' : withQuality ? 'published' : false);
}

// Pre-quality reports, then reports with the one-sided nameserver guard, then current comparisons.
type QualityPolicy = false | 'published' | 'current';
function buildEvidenceTimeline(history: readonly CaseEvidenceSnapshot[] | null | undefined, enforceCollectionQuality: QualityPolicy, currentTimeline = false) {
  const registrarKey = currentTimeline ? registrarComparisonKey : earlierRegistrarKey;
  const dated = (history ?? []).map((snapshot) => ({
    snapshot,
    at: normalizeExplicitIsoTimestamp(snapshot.capturedAt),
    firstEndpoint: false,
  }));
  // A material repeat can straddle a different observation. Its first time is
  // an actual comparison point, not another retained checkpoint or a claim of
  // continuity. Keep one display row and one pin target per retained ID.
  if (currentTimeline) {
    const endpoints = dated.flatMap(({ snapshot, at }) => {
      const first = normalizeExplicitIsoTimestamp(snapshot.firstCapturedAt);
      if (!first || !at || first >= at) return [];
      return [{ snapshot, at: first, firstEndpoint: true }];
    });
    dated.push(...endpoints);
  }
  const counts = new Map<string, number>();
  for (const { at } of dated) if (at) counts.set(at, (counts.get(at) ?? 0) + 1);
  const hasUndated = dated.some(({ at }) => at === null);
  dated.sort((a, b) => (a.at === b.at ? 0 : a.at === null ? 1 : b.at === null ? -1 : Date.parse(a.at) - Date.parse(b.at))
    || (a.snapshot.id < b.snapshot.id ? -1 : a.snapshot.id > b.snapshot.id ? 1 : 0));
  // Count ties before folding adjacent repeats. A tied first observation
  // makes the whole cohort ambiguous, including the following comparison.
  const points = dated.filter((point, index) => !point.firstEndpoint
    || counts.get(point.at!) !== 1 || dated[index + 1]?.snapshot !== point.snapshot);
  return points.flatMap(({ snapshot, at, firstEndpoint }, index) => {
    if (firstEndpoint) return [];
    const previous = points[index - 1];
    const isBaseline = index === 0 && !hasUndated && at !== null && counts.get(at) === 1;
    const orderingLimitation = !at || (previous && !previous.at)
      ? 'Capture order is unknown; no temporal change is inferred.'
      : counts.get(at) !== 1 || (previous && counts.get(previous.at!) !== 1)
        ? 'Equal-time snapshots have no unique before-and-after order; no temporal change is inferred.'
        : null;
    const comparable = previous && !orderingLimitation;
    const changes = comparable ? compareEvidence(previous.snapshot, snapshot, enforceCollectionQuality, registrarKey) : [];
    const incomparableReasons: Array<ReturnType<typeof caseEvidenceIncomparableReasons>[number] | 'other'> = orderingLimitation
      ? ['other']
      : comparable ? incomparableReasonsForEvidence(previous.snapshot, snapshot, enforceCollectionQuality, registrarKey) : [];
    const collectionContextChanged = Boolean(comparable
      && lookupCollectionReceiptIdentity(previous.snapshot.collectionReceipt) !== lookupCollectionReceiptIdentity(snapshot.collectionReceipt));
    if (comparable && !changes.length && !incomparableReasons.length) {
      const { collectionReceipt: _beforeReceipt, ...before } = previous.snapshot;
      const { collectionReceipt: _afterReceipt, ...after } = snapshot;
      if (!currentTimeline) {
        before.registrar = earlierRegistrarKey(before.registrar) || null;
        after.registrar = earlierRegistrarKey(after.registrar) || null;
      }
      if (canonicalMaterialString(before) !== canonicalMaterialString(after)) incomparableReasons.push('other');
    }
    return [{
      ...(comparable && previous?.firstEndpoint && previous.at ? { earlierEndpoint: { snapshot: previous.snapshot, at: previous.at } } : {}),
      snapshot,
      isBaseline,
      hasRepeatedObservation: snapshot.firstCapturedAt !== snapshot.capturedAt,
      changes: changes.length ? changes : null,
      hasIncomparableChange: incomparableReasons.length > 0,
      incomparableReasons,
      orderingLimitation,
      collectionContextChanged,
    }];
  });
}

/**
 * Returns the exact hostname from the latest retained observation when it is
 * available. The registrable Case identity is the conservative fallback; an
 * older hostname is never substituted for a newer observation with unknown
 * hostname context.
 */
export function caseLookupTarget(
  record: { domain: string; evidenceHistory?: CaseEvidenceSnapshot[] },
): string {
  return latestCaseEvidence(record)?.inputHostname || record.domain;
}

// ---------------------------------------------------------------------------
// Material-change comparison (pure; no Svelte, DOM, or persistence access)
// ---------------------------------------------------------------------------

// `depthGate` decides when a field may be compared:
//   'both-deep'  - only when both snapshots are explicitly deep (a shallower
//                  capture can neither add nor remove a deep-only signal).
//   'comparable' - only when the two depths are equal and meaningful
//                  (fast->fast or deep->deep), so a risk delta caused solely by
//                  a mode change is never reported.
//   (absent)     - always comparable (data available in every capture).
const COMPARE_FIELDS: CompareFieldSpec[] = [
  { field: 'availability', scope: 'registration', label: 'Availability', type: 'availability' },
  { field: 'confidence', scope: 'registration', label: 'Confidence', type: 'token' },
  { field: 'riskScore', scope: 'web', label: 'Risk score', type: 'score', depthGate: 'comparable', modelGate: 'risk', direction: 'risk' },
  { field: 'riskFactors', scope: 'web', label: 'Risk factors', type: 'factors', depthGate: 'comparable', modelGate: 'risk' },
  { field: 'opportunityScore', scope: 'web', label: 'Opportunity score', type: 'score', modelGate: 'opportunity' },
  { field: 'opportunityFactors', scope: 'web', label: 'Opportunity factors', type: 'factors', modelGate: 'opportunity' },
  { field: 'registrar', scope: 'registration', label: 'Registrar', type: 'registrar' },
  { field: 'createdDate', scope: 'registration', label: 'Creation date', type: 'date' },
  { field: 'expiryDate', scope: 'registration', label: 'Expiry date', type: 'date' },
  { field: 'nameservers', scope: 'registration', label: 'Nameservers', type: 'set', emptyGuard: true },
  { field: 'hasMx', scope: 'hostname', label: 'MX', type: 'bool', depthGate: 'both-deep' },
  { field: 'hasSpf', scope: 'hostname', label: 'SPF', type: 'bool', depthGate: 'both-deep' },
  { field: 'hasDmarc', scope: 'hostname', label: 'DMARC', type: 'bool', depthGate: 'both-deep' },
  { field: 'activityStatus', scope: 'web', label: 'Website activity', type: 'token', depthGate: 'both-deep' },
  { field: 'websiteProbeDetail', scope: 'web', label: 'Website check detail', type: 'text', depthGate: 'both-deep' },
  { field: 'pageTitle', scope: 'page', label: 'Page title', type: 'text', depthGate: 'both-deep' },
  { field: 'httpEvidenceStatus', scope: 'web', label: 'HTTP evidence status', type: 'token', depthGate: 'both-deep' },
  { field: 'httpFinalOrigin', scope: 'web', label: 'Final website origin', type: 'text', depthGate: 'both-deep' },
  { field: 'httpResponseStatus', scope: 'web', label: 'HTTP response status', type: 'number', depthGate: 'both-deep' },
  { field: 'httpTransportSecurity', scope: 'web', label: 'Website transport', type: 'http-transport', depthGate: 'both-deep' },
  { field: 'httpRedirectCount', scope: 'web', label: 'HTTP redirect count', type: 'number', depthGate: 'both-deep' },
  { field: 'httpCrossOriginRedirect', scope: 'web', label: 'Cross-origin redirect', type: 'http-signal', depthGate: 'both-deep' },
  { field: 'httpHttpsDowngrade', scope: 'web', label: 'HTTPS downgrade', type: 'signal', depthGate: 'both-deep' },
  { field: 'httpContentType', scope: 'web', label: 'Website content type', type: 'token', depthGate: 'both-deep' },
  { field: 'httpSecurityHeaders', scope: 'web', label: 'Observed security headers', type: 'set', depthGate: 'both-deep' },
  { field: 'faviconMatch', scope: 'page', label: 'Official favicon match', type: 'signal', depthGate: 'both-deep' },
  { field: 'faviconNearMatch', scope: 'page', label: 'Official favicon near-match', type: 'signal', depthGate: 'both-deep' },
  { field: 'reusesOfficialAssets', scope: 'page', label: 'Official asset reuse', type: 'signal', depthGate: 'both-deep' },
  { field: 'hasPasswordField', scope: 'page', label: 'Password form', type: 'signal', depthGate: 'both-deep' },
  { field: 'hasExternalFormAction', scope: 'page', label: 'External form action', type: 'signal', depthGate: 'both-deep' },
  { field: 'hasExternalPasswordForm', scope: 'page', label: 'Password form with declared external destination', type: 'signal', depthGate: 'both-deep' },
  { field: 'phishingLanguageMatch', scope: 'page', label: 'Phishing language', type: 'phishing', depthGate: 'both-deep' },
  { field: 'mutationTypes', scope: 'hostname', label: 'Mutation types', type: 'set' },
];

function depthComparable(a: unknown, b: unknown): boolean {
  return a === b && (a === 'fast' || a === 'deep');
}

function riskModelComparable(
  previous: CaseEvidenceSnapshot | null | undefined,
  current: CaseEvidenceSnapshot | null | undefined,
): boolean {
  const before = normalizeRiskModelVersion(previous?.riskModelVersion);
  const after = normalizeRiskModelVersion(current?.riskModelVersion);
  return before !== null && before === after;
}

function opportunityModelComparable(
  previous: CaseEvidenceSnapshot | null | undefined,
  current: CaseEvidenceSnapshot | null | undefined,
): boolean {
  const before = normalizeOpportunityModelVersion(previous?.opportunityModelVersion);
  const after = normalizeOpportunityModelVersion(current?.opportunityModelVersion);
  return before !== null && before === after;
}

function valuesMateriallyEqual(
  field: keyof CaseEvidenceMaterial,
  previous: CaseEvidenceSnapshot,
  current: CaseEvidenceSnapshot,
  registrarKey = registrarComparisonKey,
): boolean {
  if (field === 'registrar') return registrarKey(previous.registrar) === registrarKey(current.registrar);
  return JSON.stringify(materialValue(field, previous)) === JSON.stringify(materialValue(field, current));
}

// The compact snapshot's source identifies its workflow, not the publication
// behind each value. Only a source-specific checkpoint can establish a change.
const PUBLICATION_FIELDS = ['registrar', 'createdDate', 'expiryDate', 'nameservers'] as const;

export function casePublicationDifferences(previous: CaseEvidenceSnapshot, current: CaseEvidenceSnapshot, registrarKey = registrarComparisonKey) {
  return COMPARE_FIELDS.filter(spec => PUBLICATION_FIELDS.some(field => field === spec.field)
    && !valuesMateriallyEqual(spec.field, previous, current, registrarKey));
}

export function collectionFieldComparable(field: string, snapshot: CaseEvidenceSnapshot): boolean {
  if (field === 'registrar' || field === 'createdDate' || field === 'expiryDate') return isPresent(snapshot[field]);
  return field.startsWith('http')
    ? httpSummaryFieldIsObserved(field, snapshot)
    : webCollectionAllowsComparison(field, snapshot.webCollectionQuality, snapshot.scanDepth);
}

/**
 * Explains material fields that comparison gates deliberately suppress. The
 * reasons are stable machine values for UI/report wording; they are not risk
 * findings. A model-version mismatch remains visible even when another field
 * in the same observation produced an ordinary material change.
 * @param {CaseEvidenceSnapshot | null | undefined} previous
 * @param {CaseEvidenceSnapshot | null | undefined} current
 * @returns {Array<'observation-context' | 'opportunity-model' | 'scan-depth' | 'risk-model' | 'collection-quality'>}
 */
export function caseEvidenceIncomparableReasons(
  previous: CaseEvidenceSnapshot | null | undefined,
  current: CaseEvidenceSnapshot | null | undefined,
): Array<'observation-context' | 'opportunity-model' | 'scan-depth' | 'risk-model' | 'collection-quality'> {
  return incomparableReasonsForEvidence(previous, current, 'current');
}

function incomparableReasonsForEvidence(
  previous: CaseEvidenceSnapshot | null | undefined,
  current: CaseEvidenceSnapshot | null | undefined,
  enforceCollectionQuality: QualityPolicy,
  registrarKey = registrarComparisonKey,
): Array<'observation-context' | 'opportunity-model' | 'scan-depth' | 'risk-model' | 'collection-quality'> {
  if (!previous || !current || previous === current) return [];
  const reasons: Array<'observation-context' | 'opportunity-model' | 'scan-depth' | 'risk-model' | 'collection-quality'> = [];
  if (!sameObservationContext(previous, current)) reasons.push('observation-context');
  const registrationLimited = casePublicationDifferences(previous, current, registrarKey).some(({ field }) =>
    enforceCollectionQuality === 'current'
      || (field !== 'nameservers' && (!isPresent(previous[field]) || !isPresent(current[field]))));
  const incompleteWebFields = previous.scanDepth === 'deep' && current.scanDepth === 'deep'
    && (JSON.stringify(previous.webCollectionQuality) !== JSON.stringify(current.webCollectionQuality)
    || COMPARE_FIELDS.some(spec => (spec.modelGate !== 'risk' || riskModelComparable(previous, current))
    && (spec.modelGate !== 'opportunity' || opportunityModelComparable(previous, current))
    && !valuesMateriallyEqual(spec.field, previous, current, registrarKey)
    && (!collectionFieldComparable(spec.field, previous)
      || (spec.scope === 'page' && previous.httpFinalOrigin !== current.httpFinalOrigin)
      || !collectionFieldComparable(spec.field, current))));
  if (enforceCollectionQuality && (registrationLimited || incompleteWebFields)) reasons.push('collection-quality');
  const hasRiskEvidence = previous.riskScore !== null || current.riskScore !== null
    || previous.riskFactors.length > 0 || current.riskFactors.length > 0;
  if (hasRiskEvidence && !riskModelComparable(previous, current)) reasons.push('risk-model');
  const hasOpportunityEvidence = previous.opportunityScore !== null || current.opportunityScore !== null
    || previous.opportunityFactors.length > 0 || current.opportunityFactors.length > 0;
  if (hasOpportunityEvidence && !opportunityModelComparable(previous, current)) reasons.push('opportunity-model');

  if (!depthComparable(previous.scanDepth, current.scanDepth)) {
    const deepOnlyChanged = DEEP_SIGNAL_FIELDS.some((field) => !valuesMateriallyEqual(field, previous, current));
    const comparableRiskChanged = riskModelComparable(previous, current)
      && (!valuesMateriallyEqual('riskScore', previous, current) || !valuesMateriallyEqual('riskFactors', previous, current));
    if (deepOnlyChanged || comparableRiskChanged) reasons.push('scan-depth');
  }
  return reasons;
}

function isPresent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function sameObservationHostname(previous: CaseEvidenceSnapshot, current: CaseEvidenceSnapshot): boolean {
  return previous.inputHostname === current.inputHostname
    && (previous.observationHostname ?? null) === (current.observationHostname ?? null);
}

function sameObservationContext(previous: CaseEvidenceSnapshot, current: CaseEvidenceSnapshot): boolean {
  // Compact Case snapshots deliberately omit URL paths and queries. A selected
  // page cannot therefore establish a comparable website target here.
  return sameObservationHostname(previous, current)
    && previous.webObservationMode !== 'selected_url' && current.webObservationMode !== 'selected_url';
}

function setsEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function compareField(
  spec: CompareFieldSpec,
  before: unknown,
  after: unknown,
  registrarKey: typeof registrarComparisonKey,
): { before: unknown; after: unknown; tone: string } | null {
  switch (spec.type) {
    case 'score': {
      const b = normalizeRetainedScore(before);
      const a = normalizeRetainedScore(after);
      if (b === a) return null;
      let tone = 'neutral';
      if (spec.direction === 'risk') {
        if (b !== null && a !== null) tone = a > b ? (a >= 70 ? 'danger' : 'warn') : 'good';
        else if (a !== null && b === null) tone = a >= 70 ? 'danger' : 'warn';
      }
      return { before: b, after: a, tone };
    }
    case 'availability': {
      // Only compare two conclusive states; unknown/error can't prove a change.
      if (typeof before !== 'string' || typeof after !== 'string'
        || !CONCLUSIVE_AVAILABILITY.has(before) || !CONCLUSIVE_AVAILABILITY.has(after)) return null;
      if (before === after) return null;
      let tone = 'warn';
      if (before === 'available' && REGISTERED_LIKE.has(after)) tone = 'danger';
      else if (REGISTERED_LIKE.has(before) && after === 'available') tone = 'good';
      return { before, after, tone };
    }
    case 'registrar': {
      if (registrarKey(before) === registrarKey(after)) return null;
      if (!isPresent(before) && !isPresent(after)) return null;
      return { before: before ?? null, after: after ?? null, tone: 'warn' };
    }
    case 'date': {
      if (dayOf(before) === dayOf(after)) return null;
      if (!isPresent(before) && !isPresent(after)) return null;
      return { before: before ?? null, after: after ?? null, tone: 'warn' };
    }
    case 'set': {
      const normalizeSet = spec.field === 'nameservers'
        ? normalizeNameserverList
        : spec.field === 'httpSecurityHeaders'
          ? (value: unknown) => Array.isArray(value) ? [...value].sort() : []
          : normalizeMutationList;
      const b = normalizeSet(before);
      const a = normalizeSet(after);
      if (setsEqual(b, a)) return null;
      // An emptied set for a field we can't always observe isn't a removal.
      if (spec.emptyGuard && a.length === 0) return null;
      return { before: b, after: a, tone: 'warn' };
    }
    case 'bool': {
      if (before === null || before === undefined || after === null || after === undefined) return null;
      if (before === after) return null;
      const tone = spec.field === 'hasMx' && before === false && after === true ? 'warn' : 'neutral';
      return { before, after, tone };
    }
    case 'number': {
      const b = Number.isInteger(before) ? before : null;
      const a = Number.isInteger(after) ? after : null;
      if (b === a || b === null || a === null) return null;
      return { before: b, after: a, tone: 'neutral' };
    }
    case 'http-transport': {
      if (!isPresent(before) || !isPresent(after) || before === after) return null;
      return { before, after, tone: after === 'http' ? 'danger' : after === 'https' ? 'good' : 'neutral' };
    }
    case 'http-signal': {
      if (typeof before !== 'boolean' || typeof after !== 'boolean' || before === after) return null;
      return { before, after, tone: after ? 'warn' : 'good' };
    }
    case 'signal': {
      if (before === null || before === undefined || after === null || after === undefined) return null;
      if (before === after) return null;
      const tone = before === false && after === true ? 'danger' : before === true && after === false ? 'good' : 'neutral';
      return { before, after, tone };
    }
    case 'phishing': {
      const b = isPresent(before);
      const a = isPresent(after);
      if (!b && !a) return null;
      if ((before ?? null) === (after ?? null)) return null;
      const tone = !b && a ? 'danger' : b && !a ? 'good' : 'warn';
      return { before: before ?? null, after: after ?? null, tone };
    }
    case 'token': {
      const b = before ?? null;
      const a = after ?? null;
      if (b === a) return null;
      if (!isPresent(b) && !isPresent(a)) return null;
      const tone = spec.field === 'activityStatus' && a === 'active' ? 'warn' : 'neutral';
      return { before: b, after: a, tone };
    }
    case 'text': {
      const b = before ?? null;
      const a = after ?? null;
      if ((b || '') === (a || '')) return null;
      if (!isPresent(b) && !isPresent(a)) return null;
      return { before: b, after: a, tone: 'neutral' };
    }
    case 'factors': {
      // Historical identity ordering is not a change in the factor set.
      const b = normalizeFactors(before);
      const a = normalizeFactors(after);
      if (setsEqual(b, a)) return null;
      return { before: b, after: a, tone: 'neutral' };
    }
    default:
      return null;
  }
}

/** Field scope is owned by the same specification that gates comparisons. */
export function caseEvidenceFieldScope(field: string): CompareFieldSpec['scope'] | null {
  return COMPARE_FIELDS.find(spec => spec.field === field)?.scope ?? null;
}

/**
 * Bounded material changes in stable field order, ignoring capture metadata.
 * Nameservers need two observed sets. Deep-only signals need two Deep
 * observations, and Risk requires the same known depth and model version.
 */
export function compareCaseEvidence(
  previous: CaseEvidenceSnapshot | null | undefined,
  current: CaseEvidenceSnapshot | null | undefined,
): EvidenceChange[] {
  return compareEvidence(previous, current, 'current');
}

function compareEvidence(
  previous: CaseEvidenceSnapshot | null | undefined,
  current: CaseEvidenceSnapshot | null | undefined,
  enforceCollectionQuality: QualityPolicy,
  registrarKey = registrarComparisonKey,
): EvidenceChange[] {
  if (!previous || !current) return [];
  const bothDeep = previous.scanDepth === 'deep' && current.scanDepth === 'deep';
  const comparableDepth = depthComparable(previous.scanDepth, current.scanDepth);
  const comparableRiskModel = riskModelComparable(previous, current);
  const comparableOpportunityModel = opportunityModelComparable(previous, current);
  const sameHostname = sameObservationHostname(previous, current);
  const sameWebContext = sameObservationContext(previous, current);
  const changes: EvidenceChange[] = [];
  for (const spec of COMPARE_FIELDS) {
    if (spec.scope === 'hostname' && !sameHostname) continue;
    if ((spec.scope === 'web' || spec.scope === 'page') && !sameWebContext) continue;
    // Compact histories keep the response origin, but not the path. A change of
    // landing origin is an HTTP change, not proof that a form or title changed on one page.
    if (enforceCollectionQuality && spec.scope === 'page' && previous.httpFinalOrigin !== current.httpFinalOrigin) continue;
    if (spec.depthGate === 'both-deep' && !bothDeep) continue;
    if (spec.depthGate === 'comparable' && !comparableDepth) continue;
    if (spec.modelGate === 'risk' && !comparableRiskModel) continue;
    if (spec.modelGate === 'opportunity' && !comparableOpportunityModel) continue;
    if (enforceCollectionQuality === 'current' && PUBLICATION_FIELDS.some(field => field === spec.field)) continue;
    if (enforceCollectionQuality && (!collectionFieldComparable(spec.field, previous)
      || !collectionFieldComparable(spec.field, current))) continue;
    const result = compareField(spec, previous[spec.field], current[spec.field], registrarKey);
    // A score that one side does not have did not change. A published report keeps the comparison that it was written with.
    if (spec.type === 'score' && registrarKey === registrarComparisonKey && (result?.before === null || result?.after === null)) continue;
    if (result) {
      changes.push({ field: spec.field, label: spec.label, before: result.before, after: result.after, tone: result.tone });
      if (changes.length >= MAX_EVIDENCE_CHANGES) break;
    }
  }
  return changes;
}
