// Pure, bounded persistence model for analyst-saved Bulk investigations.
// Sessions retain compact derived rows and source states, never raw registry,
// WHOIS, HTTP, TLS, page, or provider payloads.

import { normalizeDomain } from '../evidence/domain-name.mts';
import { isValidAsciiHostname, MAX_DOMAIN_NAME_LENGTH } from '../contracts/domain-name.mts';
import { canonicalIpAddress } from '../contracts/ip-address.mts';
import { normalizeCaaCritical } from './dns-record-normalization.mts';
import { normalizeExplicitIsoTimestamp, retainedCheckTime } from '../evidence/observation.mts';
import { canonicalNameservers, compactRegistrationState, readRegistrationProvenance, registrationFieldSource, type RegistrationProvenance } from '../evidence/registration-nameservers.mts';
import { registryDateIso } from '../evidence/registry-dates.mts';
import { bulkTechnologyAllowsComparison, normalizeWebCollectionQuality, webCollectionAllowsComparison, type WebCollectionQuality } from '../evidence/collection-quality.mts';
import { RELATIONSHIP_EVIDENCE_VERSION, RELATIONSHIP_SOURCE_PROVENANCE_VERSION, SUPPORTED_RELATIONSHIP_EVIDENCE_VERSIONS } from '../contracts/offline-comparison.mts';
import { normalizeRelationshipSourceProjection } from '../comparison/relationship-provenance.mts';
import type { RelationshipObservation } from '../comparison/relationship-observation.mts';
import { assertWorkspaceDeclaredVersion, assertWorkspaceInputGraph, assertWorkspacePortableVersion, ordinaryWorkspaceRecord } from './hostile-input.mts';
import {
  BULK_SESSION_SCHEMA,
  BULK_SESSION_SCHEMA_VERSION,
  MAX_BULK_PROFILE_CONTEXT_LIMITATION_LENGTH,
  MAX_BULK_SESSIONS,
  MAX_BULK_SESSION_ARRAY_VALUES,
  MAX_BULK_SESSION_NAME_LENGTH,
  MAX_BULK_SESSION_ROWS,
  MAX_BULK_SESSION_SOURCES,
  MAX_BULK_SESSION_STORE_BYTES,
  MAX_BULK_SESSION_TEXT_LENGTH,
  SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS,
} from '../contracts/workspace-portability.mts';

export {
  BULK_SESSION_SCHEMA,
  BULK_SESSION_SCHEMA_VERSION,
  MAX_BULK_PROFILE_CONTEXT_LIMITATION_LENGTH,
  MAX_BULK_SESSIONS,
  MAX_BULK_SESSION_ARRAY_VALUES,
  MAX_BULK_SESSION_NAME_LENGTH,
  MAX_BULK_SESSION_ROWS,
  MAX_BULK_SESSION_SOURCES,
  MAX_BULK_SESSION_STORE_BYTES,
  MAX_BULK_SESSION_TEXT_LENGTH,
  SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS,
} from '../contracts/workspace-portability.mts';
export const BULK_PROFILE_CONTEXT_UNAVAILABLE_LIMITATION = 'Brand Profile context was unavailable when this row was evaluated. Trust, profile matches, and the profile-dependent Risk assessment remain inconclusive.';
export const BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION = 'This saved Bulk row was evaluated with a different or unreadable Brand Profile context. Profile-derived conclusions and the Risk assessment are withheld until the domain is rescanned.';
export const BULK_PROFILE_CONTEXT_IMPORTED_LIMITATION = 'This row came from a portable import whose claimed Brand Profile identity and revision cannot authenticate profile-derived conclusions. Trust, profile matches, and the potentially profile-influenced Risk assessment are withheld until the domain is rescanned locally.';

const CONTROL_RE = /[\x00-\x1f\x7f]/u;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/u;
const DIGEST_RE = /^sha256:[a-f0-9]{64}$/u;
const HASH_64_RE = /^[a-f0-9]{64}$/iu;
const PHASH_RE = /^[a-f0-9]{16}$/iu;
const SOURCE_RE = /^[a-z][a-z0-9_-]{0,39}$/u;
const TECHNOLOGY_ID_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/u;
const TRACKING_IDENTIFIER_RE = /^[a-z-]{1,40}:[A-Z0-9-]{1,64}$/u;
const SESSION_STATES = new Set(['complete', 'partial', 'cancelled']);
const RESULT_STATES = new Set(['complete', 'error']);
const MODES = new Set(['fast', 'deep']);
const SOURCE_STATES = new Set([
  'complete',
  'partial',
  'skipped',
  'unavailable',
  'unsupported',
  'not_found',
  'error',
]);
const TRUST_STATES = new Set(['official', 'partner', 'allowlisted']);
const COMPARISON_STATES = new Set(['error', 'not_found', 'partial', 'success', 'unavailable']);

type UnknownRecord = Record<string, unknown>;

export type BulkSessionMode = 'deep' | 'fast';
export type BulkSessionState = 'cancelled' | 'complete' | 'partial';
export type BulkSessionSourceState =
  | 'complete'
  | 'error'
  | 'not_found'
  | 'partial'
  | 'skipped'
  | 'unavailable'
  | 'unsupported';

export type BulkSessionSourceCoverage = {
  source: string;
  state: BulkSessionSourceState;
  observedAt?: string | null;
};

export type BulkSessionRiskFactor = {
  label: string;
  points: number;
};

export type BulkProfileContextSourceState = 'mixed' | 'ready' | 'unavailable';
export type BulkProfileContextProvenance = {
  sourceState: BulkProfileContextSourceState;
  activeProfileId: string | null;
  profileUpdatedAt: string | null;
  limitation: string;
};

export type BulkSessionRelationship = RelationshipObservation;

export type BulkSessionDnsEvidence = {
  status: string | null;
  records: {
    a: string[];
    aaaa: string[];
    cname: string[];
    caa: Array<{ critical: number; tag: string; value: string }>;
  };
};
export type BulkSessionDnsRecordFamily = keyof BulkSessionDnsEvidence['records'];
type BulkDnsRetention = Readonly<{
  sourceStatus: string | null;
  incompleteRecords: ReadonlySet<BulkSessionDnsRecordFamily>;
}>;

export type BulkSessionComparisonEvidence = {
  version: 1;
  technology: {
    state: 'error' | 'not_found' | 'partial' | 'success' | 'unavailable';
    ids: string[];
    truncated: boolean;
  };
  tls: {
    state: 'error' | 'not_found' | 'partial' | 'success' | 'unavailable';
    issuerLabel: string | null;
    spkiSha256: string | null;
  };
};

export type BulkSessionResult = RegistrationProvenance & {
  domain: string;
  status: 'complete' | 'error';
  availability: string;
  confidence: string;
  registrar: string;
  activity: string;
  risk: number | null;
  opportunity: number | null;
  mutationTypes: string[];
  trusted: 'allowlisted' | 'official' | 'partner' | null;
  error: string;
  scanDepth: BulkSessionMode;
  webCollectionQuality?: WebCollectionQuality;
  observedAt: string | null;
  /** Set when the response gave no overall time and the browser's receipt of it dates the row. */
  observedAtBasis?: 'receipt';
  createdDate: string | null;
  expiryDate: string | null;
  privacyProtected?: boolean | null;
  nameservers: string[];
  hasMx: boolean | null;
  hasNullMx: boolean | null;
  hasSpf: boolean | null;
  hasDmarc: boolean | null;
  activityStatus: string | null;
  pageTitle: string | null;
  faviconHash: string | null;
  faviconPHash: string | null;
  faviconMatch: boolean | null;
  faviconNearMatch: boolean | null;
  reusesOfficialAssets: boolean | null;
  hasPasswordField: boolean | null;
  hasExternalFormAction: boolean | null;
  hasExternalPasswordForm: boolean | null;
  phishingLanguageMatch: string | null;
  idnReferenceMatch?: boolean | null;
  pageBaselineMatch?: boolean | null;
  hasActiveBrandProfile?: boolean | null;
  riskModelVersion: number | null;
  opportunityModelVersion?: number | null;
  riskFactors: BulkSessionRiskFactor[];
  dns: BulkSessionDnsEvidence | null;
  dnssec: string | null;
  comparisonEvidence?: BulkSessionComparisonEvidence | null;
  relationship: BulkSessionRelationship;
  sourceCoverage: BulkSessionSourceCoverage[];
  profileContext: BulkProfileContextProvenance;
};

export type BulkSession = {
  id: string;
  name: string;
  mode: BulkSessionMode;
  state: BulkSessionState;
  inputDigest: string;
  domains: string[];
  results: BulkSessionResult[];
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
  profileContext: BulkProfileContextProvenance;
};

/** Resume an admitted session without implicitly retrying any recorded row. */
export function planBulkSessionResume(session: Pick<BulkSession, 'domains' | 'results'>): {
  retainedRows: number;
  pendingDomains: string[];
} {
  const settled = new Set(session.results.map(row => row.domain));
  return {
    retainedRows: session.results.length,
    pendingDomains: session.domains.filter(domain => !settled.has(domain)),
  };
}

export type BulkSessionStore = {
  schema: typeof BULK_SESSION_SCHEMA;
  version: typeof BULK_SESSION_SCHEMA_VERSION;
  sessions: BulkSession[];
};

export type BulkSessionComparisonRow = {
  domain: string;
  changes: string[];
};

export type BulkSessionComparison = {
  baselineId: string;
  currentId: string;
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
  rows: BulkSessionComparisonRow[];
  limitations: string[];
};

function record(value: unknown): UnknownRecord | null {
  return ordinaryWorkspaceRecord(value, 'Bulk-session input');
}

function boundedText(value: unknown, maximum = MAX_BULK_SESSION_TEXT_LENGTH): string {
  return typeof value === 'string' && value.length <= maximum && !CONTROL_RE.test(value)
    ? value.trim()
    : '';
}

function timestamp(value: unknown, fallback: string | null = null): string | null {
  return normalizeExplicitIsoTimestamp(value) ?? fallback;
}

function profileContextLimitation(value: unknown, fallback: string): string {
  return boundedText(value, MAX_BULK_PROFILE_CONTEXT_LIMITATION_LENGTH) || fallback;
}

export function unavailableBulkProfileContext(
  limitation = BULK_PROFILE_CONTEXT_UNAVAILABLE_LIMITATION,
): BulkProfileContextProvenance {
  return {
    sourceState: 'unavailable',
    activeProfileId: null,
    profileUpdatedAt: null,
    limitation: profileContextLimitation(limitation, BULK_PROFILE_CONTEXT_UNAVAILABLE_LIMITATION),
  };
}

export function bulkProfileContextProvenance(
  sourceState: unknown,
  profileRaw: unknown,
): BulkProfileContextProvenance {
  if (sourceState !== 'ready') return unavailableBulkProfileContext();
  if (profileRaw === null || profileRaw === undefined) {
    return { sourceState: 'ready', activeProfileId: null, profileUpdatedAt: null, limitation: '' };
  }
  const profile = record(profileRaw);
  const activeProfileId = typeof profile?.id === 'string' && SAFE_ID_RE.test(profile.id) ? profile.id : null;
  const profileUpdatedAt = timestamp(profile?.updatedAt);
  return activeProfileId && profileUpdatedAt
    ? { sourceState: 'ready', activeProfileId, profileUpdatedAt, limitation: '' }
    : unavailableBulkProfileContext('The active Brand Profile identity or revision was invalid when this row was evaluated. Profile-derived conclusions and the Risk assessment remain inconclusive.');
}

export function normalizeBulkProfileContext(
  value: unknown,
  fallbackLimitation = BULK_PROFILE_CONTEXT_UNAVAILABLE_LIMITATION,
): BulkProfileContextProvenance {
  const item = record(value);
  const sourceState = item?.sourceState;
  if (sourceState === 'ready') {
    if (item?.activeProfileId === null && item.profileUpdatedAt === null) {
      return { sourceState: 'ready', activeProfileId: null, profileUpdatedAt: null, limitation: '' };
    }
    const activeProfileId = typeof item?.activeProfileId === 'string' && SAFE_ID_RE.test(item.activeProfileId)
      ? item.activeProfileId
      : null;
    const profileUpdatedAt = timestamp(item?.profileUpdatedAt);
    if (activeProfileId && profileUpdatedAt) {
      return { sourceState: 'ready', activeProfileId, profileUpdatedAt, limitation: '' };
    }
  }
  if (sourceState === 'mixed') {
    return {
      sourceState: 'mixed',
      activeProfileId: null,
      profileUpdatedAt: null,
      limitation: profileContextLimitation(item?.limitation, 'Rows in this saved Bulk session were evaluated under more than one Brand Profile context. Review each row provenance before comparison.'),
    };
  }
  return unavailableBulkProfileContext(profileContextLimitation(item?.limitation, fallbackLimitation));
}

export function bulkProfileContextsMatch(left: BulkProfileContextProvenance, right: BulkProfileContextProvenance): boolean {
  return left.sourceState === right.sourceState
    && left.activeProfileId === right.activeProfileId
    && left.profileUpdatedAt === right.profileUpdatedAt
    && left.limitation === right.limitation;
}

export function summarizeBulkProfileContexts(
  rows: readonly Readonly<{ profileContext: BulkProfileContextProvenance }>[],
): BulkProfileContextProvenance {
  const first = rows[0]?.profileContext;
  if (!first) return unavailableBulkProfileContext('This saved Bulk session contains no settled row with profile-context provenance.');
  if (rows.every((row) => bulkProfileContextsMatch(first, row.profileContext))) return { ...first };
  return {
    sourceState: 'mixed',
    activeProfileId: null,
    profileUpdatedAt: null,
    limitation: 'Rows in this saved Bulk session were evaluated under more than one Brand Profile context. Review each row provenance before comparison.',
  };
}

function nullableBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function nullableScore(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? Math.round(value)
    : null;
}

function nullableVersion(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 10_000
    ? value
    : null;
}

// Older compact results carry no marker when the nameserver list hits this bound.
export const MAX_BULK_NAMESERVERS = 20;
export const MAX_BULK_REGISTRAR_LENGTH = 300;

function boundedStrings(value: unknown, maximum = MAX_BULK_SESSION_ARRAY_VALUES): string[] {
  if (!Array.isArray(value)) return [];
  const output = new Set<string>();
  for (const candidate of value.slice(0, maximum * 4)) {
    const text = boundedText(candidate, 253).toLowerCase().replace(/\.$/u, '');
    if (text) output.add(text);
    if (output.size >= maximum) break;
  }
  return [...output];
}

function boundedTrackingIdentifiers(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const output = new Set<string>();
  for (const candidate of value.slice(0, 120)) {
    const text = boundedText(candidate, 105);
    if (TRACKING_IDENTIFIER_RE.test(text)) output.add(text);
    if (output.size >= 30) break;
  }
  return [...output];
}

function domainList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const output = new Set<string>();
  for (const candidate of value.slice(0, MAX_BULK_SESSION_ROWS * 2)) {
    const normalized = typeof candidate === 'string' ? normalizeDomain(candidate) : '';
    if (normalized) output.add(normalized);
    if (output.size >= MAX_BULK_SESSION_ROWS) break;
  }
  return [...output];
}

function normalizeSourceCoverage(value: unknown, legacy: boolean): { rows: BulkSessionSourceCoverage[]; truncated: boolean } {
  if (!Array.isArray(value)) return { rows: [], truncated: false };
  const output: BulkSessionSourceCoverage[] = [];
  const seen = new Map<string, BulkSessionSourceCoverage>();
  const inspectionLimit = MAX_BULK_SESSION_SOURCES * 4;
  let truncated = value.length > inspectionLimit;
  for (const candidate of value.slice(0, inspectionLimit)) {
    const item = record(candidate);
    const source = boundedText(item?.source, 40);
    const state = boundedText(item?.state, 20);
    if (!SOURCE_RE.test(source)) continue;
    const observedAt = legacy ? null : normalizeExplicitIsoTimestamp(item?.observedAt);
    const previous = seen.get(source);
    if (previous) {
      if (previous.state !== state || previous.observedAt !== observedAt) {
        previous.state = 'unavailable';
        previous.observedAt = null;
      }
      continue;
    }
    if (output.length >= MAX_BULK_SESSION_SOURCES) {
      truncated = true;
      continue;
    }
    const retained: BulkSessionSourceCoverage = SOURCE_STATES.has(state)
      ? { source, state: state as BulkSessionSourceState, observedAt }
      : { source, state: 'unavailable', observedAt: null };
    seen.set(source, retained);
    output.push(retained);
  }
  // Beyond the inspection bound a duplicate could contradict any retained source.
  if (truncated) for (const row of output) {
    row.state = 'unavailable';
    row.observedAt = null;
  }
  return { rows: output, truncated };
}

function normalizeRiskFactors(value: unknown): BulkSessionRiskFactor[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 40).flatMap((candidate) => {
    const item = record(candidate);
    const label = boundedText(item?.label, 160);
    const points = item?.points;
    return label && typeof points === 'number' && Number.isFinite(points) && Math.abs(points) <= 100
      ? [{ label, points: Math.round(points) }]
      : [];
  });
}

function nullableHash(value: unknown, expression: RegExp): string | null {
  return typeof value === 'string' && expression.test(value) ? value.toLowerCase() : null;
}

function normalizeRelationship(value: unknown): BulkSessionRelationship {
  const item = record(value);
  if (item?.version !== undefined && !SUPPORTED_RELATIONSHIP_EVIDENCE_VERSIONS.some(version => version === item.version)) {
    throw new TypeError('This Bulk relationship projection uses an unsupported version. No source evidence was interpreted.');
  }
  return {
    version: RELATIONSHIP_EVIDENCE_VERSION,
    nameservers: boundedStrings(item?.nameservers, MAX_BULK_NAMESERVERS),
    ipAddresses: boundedStrings(item?.ipAddresses, 50),
    trackingIdentifiers: boundedTrackingIdentifiers(item?.trackingIdentifiers),
    officialAssetHosts: boundedStrings(item?.officialAssetHosts, 30),
    faviconHash: nullableHash(item?.faviconHash, HASH_64_RE),
    faviconPHash: nullableHash(item?.faviconPHash, PHASH_RE),
    certificateFingerprint: nullableHash(item?.certificateFingerprint, HASH_64_RE),
    sourceEvidence: Number(item?.version) >= RELATIONSHIP_SOURCE_PROVENANCE_VERSION ? normalizeRelationshipSourceProjection(item?.sourceEvidence) : {},
    truncated: item?.truncated === true,
  };
}

export function normalizeBulkDnsEvidence(
  value: unknown,
  onRetention?: (retention: BulkDnsRetention) => void,
): BulkSessionDnsEvidence | null {
  const item = record(value);
  const records = record(item?.records);
  if (!item || !records) return null;
  const incompleteRecords = new Set<BulkSessionDnsRecordFamily>();
  const stringRecords = (family: 'a' | 'aaaa' | 'cname') => {
    const original = records[family];
    const retained = new Set<string>();
    if (!Array.isArray(original) || original.length > MAX_BULK_SESSION_ARRAY_VALUES) incompleteRecords.add(family);
    for (const candidate of Array.isArray(original) ? original.slice(0, MAX_BULK_SESSION_ARRAY_VALUES) : []) {
      const name = boundedText(candidate, MAX_DOMAIN_NAME_LENGTH + 1).toLowerCase();
      const hostname = name.replace(/\.$/u, '');
      const address = family === 'cname' ? null : canonicalIpAddress(name);
      const admitted = family === 'cname' ? isValidAsciiHostname(hostname, { requireDot: false }) && hostname
        : address && address.includes(':') === (family === 'aaaa') && address;
      if (admitted) retained.add(admitted);
      else incompleteRecords.add(family);
    }
    return [...retained];
  };
  const caa = Array.isArray(records.caa)
    ? records.caa.slice(0, MAX_BULK_SESSION_ARRAY_VALUES).flatMap((candidate) => {
        const caaRecord = record(candidate);
        const tag = boundedText(caaRecord?.tag, 64).toLowerCase();
        const recordValue = boundedText(caaRecord?.value);
        const critical = normalizeCaaCritical(caaRecord?.critical);
        return /^[a-z0-9-]{1,15}$/u.test(tag) && recordValue && !/[\u0080-\u009f]|\p{Default_Ignorable_Code_Point}/u.test(recordValue) && critical !== null
          ? [{ critical, tag, value: recordValue }]
          : [];
      })
    : [];
  if (!Array.isArray(records.caa) || records.caa.length !== caa.length) incompleteRecords.add('caa');
  const retained = { a: stringRecords('a'), aaaa: stringRecords('aaaa'), cname: stringRecords('cname'), caa };
  const reported = boundedText(item.status, 40) || null;
  const sourceStatus = (reported === 'success' || reported === null) && (item.complete === false || item.truncated === true) ? 'partial' : reported;
  onRetention?.({ sourceStatus, incompleteRecords });
  // Compacted sessions can't later reconstruct which retained family lost data.
  const status = (sourceStatus === 'success' || sourceStatus === null) && incompleteRecords.size ? 'partial' : sourceStatus;
  return { status, records: retained };
}

export function retainedBulkTlsState(result: Pick<BulkSessionResult, 'comparisonEvidence' | 'sourceCoverage'>): BulkSessionSourceState | 'not_recorded' {
  const recorded = result.sourceCoverage.find(item => item.source === 'tls');
  if (recorded && recorded.state !== 'complete') return recorded.state;
  const embedded = result.comparisonEvidence?.tls.state;
  return embedded === 'success' ? 'complete' : embedded ?? recorded?.state ?? 'not_recorded';
}

/** Compact results retain aggregate coverage, not individual DNS query outcomes. */
export function retainedBulkDnsSourceState(
  result: Pick<BulkSessionResult, 'dns' | 'sourceCoverage'>,
): BulkSessionSourceState | 'not_recorded' {
  const recorded = result.sourceCoverage.find(item => item.source === 'dns')?.state;
  if (recorded && recorded !== 'complete') return recorded;
  const status = result.dns?.status;
  if (status === 'success') return 'complete';
  if (status && status !== 'complete' && SOURCE_STATES.has(status)) return status as BulkSessionSourceState;
  return status ? 'unavailable' : recorded ?? 'not_recorded';
}

export function normalizeBulkComparisonEvidence(value: unknown): BulkSessionComparisonEvidence | null {
  const item = record(value);
  const technology = record(item?.technology);
  const tls = record(item?.tls);
  if (!item || item.version !== 1 || !technology || !tls) return null;
  const technologyState = boundedText(technology.state, 40);
  const tlsState = boundedText(tls.state, 40);
  if (!COMPARISON_STATES.has(technologyState) || !COMPARISON_STATES.has(tlsState)) return null;
  const ids = Array.isArray(technology.ids)
    ? [...new Set(technology.ids
      .slice(0, 48)
      .map((candidate) => boundedText(candidate, 80).toLowerCase())
      .filter((candidate) => TECHNOLOGY_ID_RE.test(candidate)))]
      .sort()
      .slice(0, 12)
    : [];
  const technologyUsable = ['success', 'partial'].includes(technologyState);
  const tlsUsable = ['success', 'partial'].includes(tlsState);
  return {
    version: 1,
    technology: {
      state: technologyState as BulkSessionComparisonEvidence['technology']['state'],
      ids: technologyUsable ? ids : [],
      truncated: technologyUsable && (technology.truncated !== false || !Array.isArray(technology.ids) || technology.ids.length > ids.length),
    },
    tls: {
      state: tlsState as BulkSessionComparisonEvidence['tls']['state'],
      issuerLabel: tlsUsable ? boundedText(tls.issuerLabel, 240) || null : null,
      spkiSha256: tlsUsable ? nullableHash(tls.spkiSha256, HASH_64_RE) : null,
    },
  };
}

export function normalizeBulkSessionResult(
  value: unknown,
  inheritedProfileContext?: BulkProfileContextProvenance,
  onDnsRetention?: (retention: BulkDnsRetention) => void,
  legacy = false,
): BulkSessionResult | null {
  const item = record(value);
  const domain = normalizeDomain(item?.domain);
  const status = boundedText(item?.status, 20);
  const scanDepth = boundedText(item?.scanDepth, 10);
  if (!item || !domain || !RESULT_STATES.has(status) || !MODES.has(scanDepth)) return null;
  const rawProfileContext = record(Object.hasOwn(item, 'profileContext') ? item.profileContext : inheritedProfileContext);
  if (!rawProfileContext || !['ready', 'unavailable'].includes(String(rawProfileContext.sourceState))) return null;
  const profileContext = normalizeBulkProfileContext(rawProfileContext);
  if (rawProfileContext.sourceState === 'ready' && profileContext.sourceState !== 'ready') return null;
  const profileContextReady = profileContext.sourceState === 'ready';
  const trusted = boundedText(item.trusted, 20);
  const relationship = normalizeRelationship(item.relationship);
  const readyWithoutActiveProfile = profileContextReady && profileContext.activeProfileId === null;
  const impossibleNoProfileClaim = readyWithoutActiveProfile && (
    TRUST_STATES.has(trusted)
    || item.faviconMatch === true
    || item.faviconNearMatch === true
    || item.reusesOfficialAssets === true
    || item.idnReferenceMatch === true
    || item.pageBaselineMatch === true
    || item.hasActiveBrandProfile === true
    || relationship.officialAssetHosts.length > 0
  );
  const profileClaimsUsable = profileContextReady && !impossibleNoProfileClaim;
  if (!profileClaimsUsable || readyWithoutActiveProfile) relationship.officialAssetHosts = [];
  const webCollectionQuality = normalizeWebCollectionQuality(item.webCollectionQuality, scanDepth);
  const sourceCoverage = normalizeSourceCoverage(item.sourceCoverage, legacy);
  const dns = normalizeBulkDnsEvidence(item.dns, sourceCoverage.truncated ? undefined : onDnsRetention);
  const comparisonEvidence = normalizeBulkComparisonEvidence(item.comparisonEvidence);
  // An omitted source could contradict a successful embedded summary. Carry
  // that uncertainty through a save/reload even when the coverage row was lost.
  if (sourceCoverage.truncated) {
    if (dns) dns.status = 'unavailable';
    if (comparisonEvidence?.tls.state === 'success') comparisonEvidence.tls.state = 'partial';
    if (comparisonEvidence?.technology.state === 'success') comparisonEvidence.technology.state = 'partial';
  }
  return {
    domain,
    status: status as BulkSessionResult['status'],
    availability: boundedText(item.availability, 40) || 'unknown',
    confidence: boundedText(item.confidence, 40) || 'unknown',
    registrar: boundedText(item.registrar, MAX_BULK_REGISTRAR_LENGTH) || '—',
    activity: boundedText(item.activity, 300) || '—',
    risk: profileClaimsUsable ? nullableScore(item.risk) : null,
    opportunity: nullableScore(item.opportunity),
    mutationTypes: boundedStrings(item.mutationTypes, 40),
    trusted: profileClaimsUsable && !readyWithoutActiveProfile && TRUST_STATES.has(trusted) ? trusted as BulkSessionResult['trusted'] : null,
    error: boundedText(item.error),
    scanDepth: scanDepth as BulkSessionMode,
    ...(webCollectionQuality ? { webCollectionQuality } : {}),
    ...retainedCheckTime(item),
    createdDate: boundedText(item.createdDate, 64) || null,
    expiryDate: boundedText(item.expiryDate, 64) || null,
    privacyProtected: nullableBoolean(item.privacyProtected),
    nameservers: boundedStrings(item.nameservers, MAX_BULK_NAMESERVERS),
    ...readRegistrationProvenance(item),
    hasMx: nullableBoolean(item.hasMx),
    hasNullMx: nullableBoolean(item.hasNullMx),
    hasSpf: nullableBoolean(item.hasSpf),
    hasDmarc: nullableBoolean(item.hasDmarc),
    activityStatus: boundedText(item.activityStatus, 40) || null,
    pageTitle: boundedText(item.pageTitle, 300) || null,
    faviconHash: nullableHash(item.faviconHash, HASH_64_RE),
    faviconPHash: nullableHash(item.faviconPHash, PHASH_RE),
    faviconMatch: profileClaimsUsable ? nullableBoolean(item.faviconMatch) : null,
    faviconNearMatch: profileClaimsUsable ? nullableBoolean(item.faviconNearMatch) : null,
    reusesOfficialAssets: profileClaimsUsable ? nullableBoolean(item.reusesOfficialAssets) : null,
    hasPasswordField: nullableBoolean(item.hasPasswordField),
    hasExternalFormAction: nullableBoolean(item.hasExternalFormAction),
    hasExternalPasswordForm: nullableBoolean(item.hasExternalPasswordForm),
    phishingLanguageMatch: boundedText(item.phishingLanguageMatch, 300) || null,
    idnReferenceMatch: profileClaimsUsable ? nullableBoolean(item.idnReferenceMatch) : null,
    pageBaselineMatch: profileClaimsUsable ? nullableBoolean(item.pageBaselineMatch) : null,
    hasActiveBrandProfile: profileClaimsUsable ? nullableBoolean(item.hasActiveBrandProfile) : null,
    riskModelVersion: profileClaimsUsable ? nullableVersion(item.riskModelVersion) : null,
    opportunityModelVersion: nullableVersion(item.opportunityModelVersion),
    riskFactors: profileClaimsUsable ? normalizeRiskFactors(item.riskFactors) : [],
    dns,
    dnssec: boundedText(item.dnssec, 40) || null,
    comparisonEvidence,
    relationship,
    sourceCoverage: sourceCoverage.rows,
    profileContext,
  };
}

export function normalizeBulkSession(value: unknown, sourceStoreVersion?: number): BulkSession | null {
  const item = record(value);
  const id = boundedText(item?.id, 128);
  const name = boundedText(item?.name, MAX_BULK_SESSION_NAME_LENGTH);
  const mode = boundedText(item?.mode, 10);
  const state = boundedText(item?.state, 20);
  const inputDigest = boundedText(item?.inputDigest, 80);
  const startedAt = timestamp(item?.startedAt);
  const updatedAt = timestamp(item?.updatedAt);
  const completedAt = item?.completedAt === null ? null : timestamp(item?.completedAt);
  if (
    !item
    || !SAFE_ID_RE.test(id)
    || !name
    || !MODES.has(mode)
    || !SESSION_STATES.has(state)
    || !DIGEST_RE.test(inputDigest)
    || !startedAt
    || !updatedAt
  ) return null;
  const domains = domainList(item.domains);
  if (!domains.length) return null;
  if (!Array.isArray(item.results)) return null;
  const rawProfileContext = record(item.profileContext);
  if (!rawProfileContext) return null;
  const declaredProfileContext = normalizeBulkProfileContext(rawProfileContext);
  // Only an explicitly versioned current document may omit identical row
  // context. Bare runtime rows and public schema 4 must carry their own context;
  // an explicit invalid/null row value never falls back to the session.
  const inheritedProfileContext = sourceStoreVersion !== undefined && sourceStoreVersion >= 5
    && declaredProfileContext.sourceState !== 'mixed'
    && rawProfileContext.sourceState === declaredProfileContext.sourceState
    ? declaredProfileContext
    : undefined;
  const allowed = new Set(domains);
  const results: BulkSessionResult[] = [];
  const seen = new Set<string>();
  for (const candidate of Array.isArray(item.results) ? item.results.slice(0, MAX_BULK_SESSION_ROWS * 2) : []) {
    if (sourceStoreVersion !== undefined && sourceStoreVersion < 8
      && ['registrationSource', 'registrationFieldSources'].some(key => Object.hasOwn(record(candidate) ?? {}, key))) {
      throw new TypeError('Registration source provenance requires Bulk schema 8 or later; historical evidence was not reinterpreted.');
    }
    if (sourceStoreVersion !== undefined && sourceStoreVersion < 8 && Object.hasOwn(record(candidate) ?? {}, 'observedAtBasis')) {
      throw new TypeError('A receipt time requires Bulk schema 8 or later; historical evidence was not reinterpreted.');
    }
    if (sourceStoreVersion !== undefined && sourceStoreVersion < 7 && Object.hasOwn(record(candidate) ?? {}, 'hasExternalPasswordForm')) {
      throw new TypeError('Form attribution requires Bulk schema 7 or later; historical evidence was not reinterpreted.');
    }
    if (sourceStoreVersion !== undefined && sourceStoreVersion < 6 && record(candidate)?.webCollectionQuality !== undefined) {
      throw new TypeError('Web collection quality requires Bulk schema 6 or later; historical evidence was not reinterpreted.');
    }
    const publicLegacyRow = sourceStoreVersion === 4;
    if (publicLegacyRow && Number(record(record(candidate)?.relationship)?.version) >= RELATIONSHIP_SOURCE_PROVENANCE_VERSION) {
      throw new TypeError('Bulk schema 4 cannot contain newer relationship source evidence; no evidence was interpreted.');
    }
    const result = normalizeBulkSessionResult(candidate, inheritedProfileContext, undefined, publicLegacyRow);
    if (!result || !allowed.has(result.domain) || seen.has(result.domain)) {
      return null;
    }
    // Public schema 4 never recorded a row observation time or qualified
    // relationship sources. Ignore added fields rather than backdating them.
    if (publicLegacyRow) {
      result.observedAt = null;
      result.relationship.sourceEvidence = {};
    }
    seen.add(result.domain);
    results.push(result);
  }
  if ((state === 'complete') !== (results.length === domains.length)) return null;
  const profileContext = summarizeBulkProfileContexts(results);
  if (!bulkProfileContextsMatch(declaredProfileContext, profileContext)) return null;
  return {
    id,
    name,
    mode: mode as BulkSessionMode,
    state: state as BulkSessionState,
    inputDigest,
    domains,
    results,
    startedAt,
    updatedAt,
    completedAt,
    profileContext,
  };
}

export function bulkSessionStoreVersion(raw: unknown): number | null {
  const value = record(raw);
  return typeof value?.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0
    ? value.version
    : null;
}

export function normalizeBulkSessionStore(raw: unknown): BulkSessionStore {
  // Preparation may combine an existing store and one incoming store before
  // whole-session eviction. The persisted document still has its 4 MiB cap.
  assertWorkspaceInputGraph(raw, 'Bulk-session store', { maximumBytes: MAX_BULK_SESSION_STORE_BYTES * 2 });
  assertWorkspaceDeclaredVersion(raw, 'Bulk-session store');
  const value = record(raw);
  if (value?.schema === BULK_SESSION_SCHEMA
    && !SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS.includes(Number(value.version))) {
    throw new Error(`Bulk-session store schema ${String(value.version)} is unsupported; no data was changed.`);
  }
  const candidates = Array.isArray(raw)
    ? raw
    : value?.schema === BULK_SESSION_SCHEMA
      && SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS.includes(Number(value.version))
      && Array.isArray(value.sessions)
      ? value.sessions
      : [];
  const byId = new Map<string, BulkSession>();
  for (const candidate of candidates.slice(0, MAX_BULK_SESSIONS * 4)) {
    const session = normalizeBulkSession(candidate, bulkSessionStoreVersion(raw) ?? undefined);
    if (!session) continue;
    const existing = byId.get(session.id);
    if (!existing || existing.updatedAt < session.updatedAt) byId.set(session.id, session);
  }
  return {
    schema: BULK_SESSION_SCHEMA,
    version: BULK_SESSION_SCHEMA_VERSION,
    sessions: [...byId.values()]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
      .slice(0, MAX_BULK_SESSIONS),
  };
}

/** Current wire representation of an already-normalized session. */
export function bulkSessionStorageValue(session: BulkSession) {
  return {
    ...session,
    results: session.results.map(({ profileContext, ...row }) => bulkProfileContextsMatch(profileContext, session.profileContext)
      ? row
      : { ...row, profileContext }),
  };
}

/** Current wire bytes for sessions already admitted by the collection owner. */
export function serializeNormalizedBulkSessions(sessions: readonly BulkSession[]): string {
  return JSON.stringify({ schema: BULK_SESSION_SCHEMA, version: BULK_SESSION_SCHEMA_VERSION, sessions: sessions.map(bulkSessionStorageValue) });
}

export function serializeBulkSessionStore(raw: unknown): string {
  return serializeNormalizedBulkSessions(normalizeBulkSessionStore(raw).sessions);
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function enforceBulkSessionStoreBudget(raw: unknown): { store: BulkSessionStore; pruned: number } {
  const store = normalizeBulkSessionStore(raw);
  let pruned = 0;
  const sessionBytes = store.sessions.map((session) => byteLength(JSON.stringify(bulkSessionStorageValue(session))));
  let bytes = byteLength(JSON.stringify({ ...store, sessions: [] }))
    + sessionBytes.reduce((total, size) => total + size, 0)
    + Math.max(0, sessionBytes.length - 1);
  while (bytes > MAX_BULK_SESSION_STORE_BYTES && store.sessions.length > 1) {
    bytes -= sessionBytes.pop()! + 1;
    store.sessions.pop();
    pruned += 1;
  }
  if (bytes > MAX_BULK_SESSION_STORE_BYTES) {
    throw new Error('This Bulk session exceeds the 4 MiB browser-local session limit.');
  }
  return { store, pruned };
}

export function upsertBulkSession(
  raw: unknown,
  sessionRaw: unknown,
): { sessions: BulkSession[]; session: BulkSession; added: boolean; pruned: number } {
  const session = normalizeBulkSession(sessionRaw);
  if (!session) throw new Error('The Bulk session is incomplete or invalid.');
  const current = normalizeBulkSessionStore(raw).sessions;
  const index = current.findIndex((candidate) => candidate.id === session.id);
  const next = index >= 0
    ? current.map((candidate, candidateIndex) => candidateIndex === index ? session : candidate)
    : [session, ...current];
  const bounded = enforceBulkSessionStoreBudget({
    schema: BULK_SESSION_SCHEMA,
    version: BULK_SESSION_SCHEMA_VERSION,
    sessions: next,
  });
  return {
    sessions: bounded.store.sessions,
    session,
    added: index < 0,
    pruned: Math.max(0, next.length - bounded.store.sessions.length),
  };
}

/** Ephemeral retention preview, never part of the stored or exported format. */
export function prepareBulkSessionSave(raw: unknown, sessionRaw: unknown) {
  const current = normalizeBulkSessionStore(raw).sessions;
  const result = upsertBulkSession(current, sessionRaw);
  if (!result.sessions.some((session) => session.id === result.session.id)) {
    throw new Error('This Bulk session cannot fit alongside the saved sessions. Export or remove saved sessions before trying again. Nothing was changed.');
  }
  const retained = new Set(result.sessions.map((session) => session.id));
  const removed = current.filter((session) => !retained.has(session.id));
  return {
    ...result,
    current,
    removed,
    removedBytes: removed.reduce((total, session) => total + byteLength(JSON.stringify(bulkSessionStorageValue(session))), 0),
  };
}

export type BulkSessionSavePreview = ReturnType<typeof prepareBulkSessionSave>;

/** Confirmation applies to the exact records displayed, not just their IDs. */
export function bulkSessionSavePreviewIsCurrent(raw: unknown, preview: BulkSessionSavePreview): boolean {
  return serializeBulkSessionStore(raw) === serializeNormalizedBulkSessions(preview.current);
}

export function deleteBulkSession(raw: unknown, idRaw: unknown): BulkSession[] {
  const id = boundedText(idRaw, 128);
  return normalizeBulkSessionStore({
    schema: BULK_SESSION_SCHEMA,
    version: BULK_SESSION_SCHEMA_VERSION,
    sessions: normalizeBulkSessionStore(raw).sessions.filter((session) => session.id !== id),
  }).sessions;
}

function sourceStateMap(value: BulkSessionResult): Map<string, string> {
  return new Map(value.sourceCoverage.map((item) => [item.source, item.state]));
}

export function areBulkRiskScoresComparable(previous: BulkSessionResult, current: BulkSessionResult): boolean {
  return previous.status === 'complete' && current.status === 'complete'
    && previous.profileContext.sourceState === 'ready'
    && current.profileContext.sourceState === 'ready'
    && bulkProfileContextsMatch(previous.profileContext, current.profileContext)
    && previous.scanDepth === current.scanDepth
    && webCollectionAllowsComparison('riskScore', previous.webCollectionQuality, previous.scanDepth)
    && webCollectionAllowsComparison('riskScore', current.webCollectionQuality, current.scanDepth)
    && previous.risk !== null
    && current.risk !== null
    && previous.riskModelVersion !== null
    && previous.riskModelVersion === current.riskModelVersion;
}

/** Compare only compact values qualified by their own source, collection and observation time. */
export function bulkRetainedFieldDifferences(previous: BulkSessionResult, current: BulkSessionResult) {
  const fields = (row: BulkSessionResult) => {
    const observation = (field: string, family: string, value: string[] | string | boolean | null,
      source: string | null, state: string, eligible = true) => ({
      field, family, value, source: source ?? undefined, state,
      observedAt: row.sourceCoverage.find(item => item.source === source)?.observedAt,
      eligible: eligible && state === 'complete' && value !== null && row.status === 'complete' && row.scanDepth === 'deep',
    });
    const nameservers = registrationFieldSource(row, 'nameservers');
    const expiry = registrationFieldSource(row, 'expiryDate');
    const dns = retainedBulkDnsSourceState(row);
    const http = row.sourceCoverage.find(item => item.source === 'http')?.state ?? 'not_recorded';
    return [
      observation('Nameservers', 'registration', canonicalNameservers(row.nameservers), nameservers,
        nameservers ? compactRegistrationState(row.sourceCoverage, nameservers) : 'not_recorded', row.nameservers.length < MAX_BULK_NAMESERVERS),
      observation('Expiry date', 'registration', registryDateIso(row.expiryDate), expiry,
        expiry ? compactRegistrationState(row.sourceCoverage, expiry) : 'not_recorded'),
      observation('MX observed', 'mail', row.hasMx, 'dns', dns),
      observation('SPF observed', 'mail', row.hasSpf, 'dns', dns),
      observation('Password field flag', 'website', row.hasPasswordField, 'http', http,
        typeof row.hasPasswordField === 'boolean' && webCollectionAllowsComparison('hasPasswordField', row.webCollectionQuality, row.scanDepth)),
    ];
  };
  const later = fields(current);
  return fields(previous).flatMap((before, index) => {
    const after = later[index]!;
    if (JSON.stringify(before.value) === JSON.stringify(after.value)) return [];
    const undated = !before.observedAt && !after.observedAt;
    const ordered = Boolean(before.observedAt && after.observedAt && before.observedAt < after.observedAt);
    const comparable = Boolean(before.eligible && after.eligible && before.source && before.source === after.source && (undated || ordered));
    return [{ before, after, comparable, undated }];
  });
}

export function areBulkActivitiesComparable(previous: BulkSessionResult, current: BulkSessionResult): boolean {
  return [previous, current].every(row => row.status === 'complete' && row.scanDepth === 'deep'
    && (row.activityStatus === 'active' || row.activityStatus === 'parked')
    && webCollectionAllowsComparison('activityStatus', row.webCollectionQuality, row.scanDepth));
}

/** Each field uses its own collection clock. Legacy undated pairs can only describe saved values. */
export function bulkSourceOrder(previous: BulkSessionResult, current: BulkSessionResult, source: string, same = false) {
  const time = (row: BulkSessionResult) => row.sourceCoverage.find(item => item.source === source)?.observedAt;
  const before = time(previous), after = time(current);
  if (!before && !after) return 'retained_only';
  return before && after && (before < after || (same && before === after)) ? 'ordered' : 'unordered';
}

/** Qualify the availability value against its own clock, never the row or session receipt. */
export function bulkAvailabilityComparison(previous: BulkSessionResult, current: BulkSessionResult) {
  const before = previous.sourceCoverage.find(source => source.source === 'availability');
  const after = current.sourceCoverage.find(source => source.source === 'availability');
  if (previous.scanDepth !== current.scanDepth || before?.state !== 'complete' || after?.state !== 'complete'
    || [previous, current].some(row => row.status !== 'complete'
      || !['registered', 'available', 'for_sale', 'expiring'].includes(row.availability))) return 'inconclusive';
  return bulkSourceOrder(previous, current, 'availability', previous.availability === current.availability);
}

function resultChanges(previous: BulkSessionResult, current: BulkSessionResult, withheld: Set<string>): string[] {
  const changes: string[] = [];
  const describe = (field: string, source: string, before: string, after: string) => {
    const order = bulkSourceOrder(previous, current, source);
    if (order === 'unordered') withheld.add(field);
    else changes.push(order === 'ordered'
      ? `${field}: ${before} → ${after}`
      : `Saved ${field}: ${before} vs ${after} (observation order unknown).`);
  };
  const previousSources = sourceStateMap(previous);
  const currentSources = sourceStateMap(current);
  const comparable = (source: string, embedded = false) => previous.status === 'complete' && current.status === 'complete'
    && previous.scanDepth === current.scanDepth && [previousSources, currentSources]
      .every(states => states.get(source) === 'complete' || (embedded && !states.has(source)));
  if (previous.status !== current.status) changes.push(`Lookup status: ${previous.status} → ${current.status}`);
  if (previous.availability !== current.availability) {
    const order = bulkAvailabilityComparison(previous, current);
    if (order === 'ordered') changes.push(`Registration: ${previous.availability} → ${current.availability}`);
    if (order === 'retained_only') changes.push(`Saved availability values: ${previous.availability} vs ${current.availability} (observation order unknown).`);
  }
  if (areBulkRiskScoresComparable(previous, current) && previous.risk !== current.risk) {
    changes.push(`Risk: ${previous.risk ?? 'unavailable'} → ${current.risk ?? 'unavailable'}`);
  }
  if (previous.activityStatus !== current.activityStatus && comparable('http') && areBulkActivitiesComparable(previous, current)) {
    describe('Website', 'http', previous.activityStatus!, current.activityStatus!);
  }
  const previousComparison = previous.comparisonEvidence;
  const currentComparison = current.comparisonEvidence;
  if (comparable('technology', true) && bulkTechnologyAllowsComparison(previousComparison?.technology, previous.webCollectionQuality)
    && bulkTechnologyAllowsComparison(currentComparison?.technology, current.webCollectionQuality)
    && JSON.stringify(previousComparison?.technology.ids ?? null)
    !== JSON.stringify(currentComparison?.technology.ids ?? null)) {
    describe('Technology IDs', 'technology', previousComparison?.technology.ids.join(', ') || 'not recorded', currentComparison?.technology.ids.join(', ') || 'not recorded');
  }
  const tlsComparable = previousComparison?.tls.state === 'success' && currentComparison?.tls.state === 'success' && comparable('tls', true);
  if (tlsComparable && previousComparison?.tls.issuerLabel && currentComparison?.tls.issuerLabel
    && previousComparison.tls.issuerLabel !== currentComparison.tls.issuerLabel) {
    describe('TLS issuer', 'tls', previousComparison.tls.issuerLabel, currentComparison.tls.issuerLabel);
  }
  if (tlsComparable && previousComparison?.tls.spkiSha256 && currentComparison?.tls.spkiSha256
    && previousComparison.tls.spkiSha256 !== currentComparison.tls.spkiSha256) {
    describe('TLS public key', 'tls', previousComparison.tls.spkiSha256, currentComparison.tls.spkiSha256);
  }
  for (const source of [...new Set([...previousSources.keys(), ...currentSources.keys()])].sort()) {
    const before = previousSources.get(source) ?? 'not recorded';
    const after = currentSources.get(source) ?? 'not recorded';
    if (before !== after) changes.push(`${source} source: ${before} → ${after}`);
  }
  return changes.slice(0, 20);
}

export function compareBulkSessions(
  baselineRaw: unknown,
  currentRaw: unknown,
): BulkSessionComparison | null {
  const baseline = normalizeBulkSession(baselineRaw);
  const current = normalizeBulkSession(currentRaw);
  if (!baseline || !current || baseline.id === current.id || baseline.updatedAt > current.updatedAt) return null;
  const before = new Map(baseline.results.map((result) => [result.domain, result]));
  const after = new Map(current.results.map((result) => [result.domain, result]));
  const rows: BulkSessionComparisonRow[] = [];
  const withheld = new Set<string>();
  let riskIncomparable = false;
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const domain of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const previous = before.get(domain);
    const next = after.get(domain);
    if (!previous) {
      added += 1;
      rows.push({ domain, changes: ['Added to the later settled result set.'] });
    } else if (!next) {
      removed += 1;
      rows.push({ domain, changes: ['Absent from the later settled result set.'] });
    } else {
      if (!areBulkRiskScoresComparable(previous, next)) riskIncomparable = true;
      const changes: string[] = [];
      for (const { before, after, comparable, undated } of bulkRetainedFieldDifferences(previous, next)) {
        if (!comparable) { withheld.add(before.field); continue; }
        const values = (value: typeof before.value) => Array.isArray(value) ? value.join(', ') : String(value);
        changes.push(undated
          ? `Saved ${before.field}: ${values(before.value)} vs ${values(after.value)} (observation order unknown).`
          : `${before.field}: ${values(before.value)} → ${values(after.value)}`);
      }
      changes.push(...resultChanges(previous, next, withheld));
      if (changes.length) rows.push({ domain, changes: changes.slice(0, 20) });
      else unchanged += 1;
    }
  }
  return {
    baselineId: baseline.id,
    currentId: current.id,
    added,
    removed,
    changed: rows.length - added - removed,
    unchanged,
    rows: rows.slice(0, MAX_BULK_SESSION_ROWS),
    limitations: [
      'This compares compact saved observations, not historical provider data or raw source payloads.',
      'A source-state change may reflect collection availability rather than a change to the domain.',
      'Availability changes require conclusive values and ordered source times. Two undated values can only be compared as saved values.',
      'A missing row means it was not completed in that saved session; it does not establish domain removal.',
      'Registrar text is not compared. Earlier saved rows do not name its source, and a different publication does not establish a registrar change. Missing TLS values are not removals.',
      ...([baseline, current].some(session => session.results.some(row => row.comparisonEvidence?.technology.truncated))
        ? ['Truncated technology identifiers are not compared as complete sets.'] : []),
      ...(withheld.size ? [`Some retained fields differed but could not be compared: ${[...withheld].join(', ')}. Missing values, limited collection, different or unknown sources and uncertain timing do not establish equivalence or removal.`] : []),
      ...(riskIncomparable
        ? ['Risk deltas are omitted unless both rows retain the same ready Brand Profile provenance, scan depth, versioned Risk model and complete web collection for Deep observations.']
        : []),
    ],
  };
}

export function buildBulkSessionExport(sessions: unknown, generatedAt: unknown = new Date().toISOString()) {
  const store = enforceBulkSessionStoreBudget(sessions).store;
  return {
    schema: BULK_SESSION_SCHEMA,
    version: BULK_SESSION_SCHEMA_VERSION,
    generatedAt: timestamp(generatedAt, new Date().toISOString()),
    sessions: store.sessions.map(bulkSessionStorageValue),
    limitations: [
      'Compact Bulk results and source states only; raw source payloads and contact records are excluded.',
      'Import is non-destructive and does not resume network collection automatically.',
    ],
  };
}

export function mergeBulkSessions(
  localRaw: unknown,
  importedRaw: unknown,
): { sessions: BulkSession[]; added: number; updated: number; skipped: number; pruned: number } {
  assertWorkspaceInputGraph(localRaw, 'Local Bulk-session store', { maximumBytes: MAX_BULK_SESSION_STORE_BYTES * 2 });
  assertWorkspaceInputGraph(importedRaw, 'Imported Bulk-session document', { maximumBytes: MAX_BULK_SESSION_STORE_BYTES * 2 });
  assertWorkspacePortableVersion(importedRaw, BULK_SESSION_SCHEMA_VERSION, 'Imported Bulk-session document');
  const imported = record(importedRaw);
  if (!imported || imported.schema !== BULK_SESSION_SCHEMA || !Array.isArray(imported.sessions)) {
    throw new Error('This file is not a WHOISleuth Bulk session export.');
  }
  if (!SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS.includes(Number(imported.version))) {
    if (typeof imported.version === 'number' && imported.version > BULK_SESSION_SCHEMA_VERSION) {
      throw new Error(`This Bulk session export uses newer schema ${imported.version}. Update the app before importing it.`);
    }
    throw new Error(`Expected Bulk session schema ${BULK_SESSION_SCHEMA_VERSION}.`);
  }
  let sessions = normalizeBulkSessionStore(localRaw).sessions;
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const candidate of imported.sessions.slice(0, MAX_BULK_SESSIONS * 4)) {
    const normalized = normalizeBulkSession(candidate, Number(imported.version));
    if (!normalized) {
      skipped += 1;
      continue;
    }
    const importedProfileContext = unavailableBulkProfileContext(BULK_PROFILE_CONTEXT_IMPORTED_LIMITATION);
    const quarantinedResults = normalized.results.map((result) => ({
      ...result,
      risk: null,
      trusted: null,
      faviconMatch: null,
      faviconNearMatch: null,
      reusesOfficialAssets: null,
      idnReferenceMatch: null,
      pageBaselineMatch: null,
      hasActiveBrandProfile: null,
      riskModelVersion: null,
      riskFactors: [],
      relationship: { ...result.relationship, officialAssetHosts: [] },
      profileContext: importedProfileContext,
    }));
    const session = normalizeBulkSession({
      ...normalized,
      results: quarantinedResults,
      profileContext: summarizeBulkProfileContexts(quarantinedResults),
    });
    if (!session) {
      skipped += 1;
      continue;
    }
    const existing = sessions.find((item) => item.id === session.id);
    if (existing) {
      skipped += 1;
      continue;
    }
    // An import is additive: count and byte pressure must not silently remove
    // a local session (or an earlier admitted import). The preview reports
    // the skipped candidate and the analyst can export/remove data explicitly.
    const merged = upsertBulkSession(sessions, session);
    if (merged.pruned > 0 || !merged.sessions.some((item) => item.id === session.id)) {
      skipped += 1;
      continue;
    }
    added += 1;
    sessions = merged.sessions;
  }
  const bounded = enforceBulkSessionStoreBudget({
    schema: BULK_SESSION_SCHEMA,
    version: BULK_SESSION_SCHEMA_VERSION,
    sessions,
  });
  return { sessions: bounded.store.sessions, added, updated, skipped, pruned: bounded.pruned };
}
