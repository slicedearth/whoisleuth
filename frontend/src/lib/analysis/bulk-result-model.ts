import type { CertificateTransparencyProvenance, PopularityRankProvenance } from '../candidate-handoff-core.ts';
import type { WatchlistComparableRecord } from './watchlist-history.ts';
import { analyzeDomainIdn } from './idn-confusables.ts';
import type { CompactLookupHttpResponse } from './lookup-response.ts';
import type { RelationshipObservation } from './relationship-evidence.ts';
import type { BulkDnsQueryStates } from './bulk-domain-comparison.ts';
import { recordOrNull } from '../../../../lib/json-record.mts';
import { compactDnsLimited, type MailFlag } from '../../../../packages/evidence/dns-query-outcome.mts';
import { readRegistrationProvenance } from '../../../../packages/evidence/registration-nameservers.mts';
import { normalizeExplicitIsoTimestamp, OBSERVATION_VERSION, retainedCheckTime } from '../../../../packages/evidence/observation.mts';
import {
  BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION,
  bulkProfileContextsMatch,
  normalizeBulkProfileContext,
  type BulkSessionDnsEvidence,
  type BulkSessionComparisonEvidence,
  type BulkSessionMode,
  type BulkProfileContextProvenance,
  type BulkSessionResult,
  type BulkSessionSourceCoverage,
  type BulkSessionSourceState,
} from './bulk-session-model.ts';

const MAX_COMPACT_TEXT_LENGTH = 500;
const MAX_COMPACT_DNS_RECORDS = 100;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]|\p{Default_Ignorable_Code_Point}/u;

type IdnAnalysis = ReturnType<typeof analyzeDomainIdn>;

export type ScanMode = BulkSessionMode;
export type BulkDnsEvidence = BulkSessionDnsEvidence;
export type BulkContact = {
  name: string | null;
  org: string | null;
  email: string | null;
};
export type BulkAbuseEvidence = {
  abuseEmail: string | null;
};

export interface SavedScanRecord extends WatchlistComparableRecord {
  availability: string;
  observedAtBasis?: BulkSessionResult['observedAtBasis'];
  registrarName: string;
  nameservers: string[];
  createdDate?: string | null;
  expiryDate?: string | null;
  privacyProtected?: boolean | null;
  hasMx?: boolean | null;
  hasNullMx?: boolean | null;
  hasSpf?: boolean | null;
  hasDmarc?: boolean | null;
  activityStatus?: string | null;
  pageTitle?: string | null;
  faviconHash: string | null;
  faviconPHash: string | null;
  faviconMatch?: boolean | null;
  faviconNearMatch?: boolean | null;
  reusesOfficialAssets?: boolean | null;
  hasPasswordField?: boolean | null;
  hasExternalFormAction?: boolean | null;
  hasExternalPasswordForm?: boolean | null;
  phishingLanguageMatch?: string | null;
  idnReferenceMatch?: boolean | null;
  pageBaselineMatch?: boolean | null;
  hasActiveBrandProfile?: boolean | null;
  riskFactors: Array<{ label: string; points: number }>;
  opportunityModelVersion?: number | null;
  mutationTypes: string[];
  profileContext: BulkProfileContextProvenance;
  error?: string;
}

export interface ScanResult {
  domain: string;
  status: 'complete' | 'error';
  availability: string;
  confidence: string;
  registrar: string;
  activity: string;
  risk: number | null;
  opportunity: number | null;
  mutationTypes: string[];
  trusted: 'official' | 'partner' | 'allowlisted' | null;
  error: string;
  saved: SavedScanRecord;
  nameservers: string[];
  faviconHash: string | null;
  faviconPHash: string | null;
  faviconMatch: boolean | null;
  faviconNearMatch: boolean | null;
  reusesOfficialAssets: boolean | null;
  hasPasswordField: boolean | null;
  hasExternalFormAction: boolean | null;
  hasExternalPasswordForm: boolean | null;
  phishingLanguageMatch: string | null;
  registrant: BulkContact | null;
  abuseEvidence: BulkAbuseEvidence | null;
  ct: CertificateTransparencyProvenance | null;
  /** Rank from a popularity list selected in Discover; page memory only, never saved with a session. */
  popularity?: PopularityRankProvenance | null;
  /** Creation date from a successful, complete registration source; page memory only. */
  registrationCreation?: Readonly<{ createdAt: string; source: string }> | null;
  idn: IdnAnalysis | null;
  dns: BulkDnsEvidence | null;
  /** Per-query qualifications from the live Lookup. Not written to saved sessions. */
  dnsQueryStates?: BulkDnsQueryStates | undefined;
  dnssec: string | null;
  comparisonEvidence?: BulkSessionComparisonEvidence | null;
  relationship: RelationshipObservation;
  sourceCoverage: BulkSessionSourceCoverage[];
}

export const plainRecord = recordOrNull;

export function boundedText(
  value: unknown,
  maximumLength = MAX_COMPACT_TEXT_LENGTH,
): string | null {
  return typeof value === 'string'
    && value.length <= maximumLength
    && !CONTROL_RE.test(value)
    ? value
    : null;
}

export function nullableBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function boundedStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value
      .slice(0, MAX_COMPACT_DNS_RECORDS)
      .filter((item): item is string => (
        typeof item === 'string'
        && item.length <= MAX_COMPACT_TEXT_LENGTH
        && !CONTROL_RE.test(item)
      ))
    : [];
}

export function compactContact(value: unknown): BulkContact | null {
  const item = plainRecord(value);
  if (!item) return null;
  return {
    name: boundedText(item.name),
    org: boundedText(item.org),
    email: boundedText(item.email, 320),
  };
}

function sourceState(value: unknown): BulkSessionSourceState | null {
  const normalized = boundedText(value, 40)?.toLowerCase();
  if (!normalized) return null;
  if (normalized === 'complete' || normalized === 'success') return 'complete';
  if (normalized === 'disabled' || normalized === 'skipped') return 'skipped';
  return [
    'partial',
    'unavailable',
    'unsupported',
    'not_found',
    'error',
  ].includes(normalized)
    ? normalized as BulkSessionSourceState
    : null;
}

export function compactSourceCoverage(
  body: CompactLookupHttpResponse,
  availability: Record<string, unknown>,
): BulkSessionSourceCoverage[] {
  const diagnostics = plainRecord(body.diagnostics);
  const rdap = plainRecord(diagnostics?.rdap);
  const whois = plainRecord(diagnostics?.whois);
  const sources: Array<[string, unknown, unknown]> = [
    ['rdap', rdap?.status, rdap?.fetchedAt],
    ['whois', whois?.status, whois?.queriedAt],
    ['availability', plainRecord(diagnostics?.availability)?.status, availability.observedAt],
    ...(['dns', 'http', 'tls'] as const).map((source): [string, unknown, unknown] => {
      const evidence = plainRecord(availability[source]);
      return [source, evidence?.status, evidence?.version === OBSERVATION_VERSION && evidence.source === source ? evidence.observedAt : null];
    }),
  ];
  return sources.flatMap(([source, value, observedAt]) => {
    const observation = plainRecord(diagnostics?.[source]) ?? plainRecord(availability[source]);
    const limited = observation?.complete === false || observation?.truncated === true
      || source === 'dns' && value === 'success' && compactDnsLimited(availability.dns);
    const state = sourceState(limited ? 'partial' : value);
    return state ? [{ source, state, observedAt: normalizeExplicitIsoTimestamp(observedAt) }] : [];
  });
}

/** What Monitor compares. The coverage and the settled queries qualify its values as they are saved, and are not stored. */
export function bulkMonitorRecord(row: ScanResult): SavedScanRecord {
  const settled = (family: 'mx' | 'spf' | 'dmarc') => ['complete', 'not_found'].includes(row.dnsQueryStates?.[family] ?? '');
  const qualifiedMailFlags: MailFlag[] = [
    ...(settled('mx') ? ['hasMx', 'hasNullMx'] as const : []),
    ...(settled('spf') ? ['hasSpf'] as const : []),
    ...(settled('dmarc') ? ['hasDmarc'] as const : []),
  ];
  return { ...row.saved, sourceCoverage: row.sourceCoverage, qualifiedMailFlags };
}

export function toBulkSessionResult(row: ScanResult): BulkSessionResult {
  return {
    domain: row.domain,
    status: row.status,
    availability: row.availability,
    confidence: row.confidence,
    registrar: row.registrar,
    activity: row.activity,
    risk: row.risk,
    opportunity: row.opportunity,
    mutationTypes: row.mutationTypes,
    trusted: row.trusted,
    error: row.error,
    scanDepth: row.saved.scanDepth,
    ...(row.saved.webCollectionQuality ? { webCollectionQuality: row.saved.webCollectionQuality } : {}),
    ...retainedCheckTime(row.saved),
    createdDate: row.saved.createdDate ?? null,
    expiryDate: row.saved.expiryDate ?? null,
    privacyProtected: row.saved.privacyProtected ?? null,
    nameservers: row.nameservers,
    ...readRegistrationProvenance(row.saved),
    hasMx: row.saved.hasMx ?? null,
    hasNullMx: row.saved.hasNullMx ?? null,
    hasSpf: row.saved.hasSpf ?? null,
    hasDmarc: row.saved.hasDmarc ?? null,
    activityStatus: row.saved.activityStatus ?? null,
    pageTitle: row.saved.pageTitle ?? null,
    faviconHash: row.faviconHash,
    faviconPHash: row.faviconPHash,
    faviconMatch: row.faviconMatch,
    faviconNearMatch: row.faviconNearMatch,
    reusesOfficialAssets: row.reusesOfficialAssets,
    hasPasswordField: row.hasPasswordField,
    hasExternalFormAction: row.hasExternalFormAction,
    hasExternalPasswordForm: row.hasExternalPasswordForm,
    phishingLanguageMatch: row.phishingLanguageMatch,
    idnReferenceMatch: row.saved.idnReferenceMatch ?? null,
    pageBaselineMatch: row.saved.pageBaselineMatch ?? null,
    hasActiveBrandProfile: row.saved.hasActiveBrandProfile ?? null,
    riskModelVersion: row.saved.riskModelVersion ?? null,
    opportunityModelVersion: row.saved.opportunityModelVersion ?? null,
    riskFactors: row.saved.riskFactors,
    dns: row.dns,
    dnssec: row.dnssec,
    comparisonEvidence: row.comparisonEvidence ?? null,
    relationship: row.relationship,
    sourceCoverage: row.sourceCoverage,
    profileContext: row.saved.profileContext,
  };
}

export function fromBulkSessionResult(
  row: BulkSessionResult,
  officialDomains: readonly string[] = [],
): ScanResult {
  const saved: SavedScanRecord = {
    domain: row.domain,
    scanDepth: row.scanDepth,
    ...(row.webCollectionQuality ? { webCollectionQuality: row.webCollectionQuality } : {}),
    ...retainedCheckTime(row),
    availability: row.availability,
    registrarName: row.registrar,
    nameservers: row.nameservers,
    createdDate: row.createdDate,
    expiryDate: row.expiryDate,
    privacyProtected: row.privacyProtected ?? null,
    ...readRegistrationProvenance(row),
    hasMx: row.hasMx,
    hasNullMx: row.hasNullMx,
    hasSpf: row.hasSpf,
    hasDmarc: row.hasDmarc,
    activityStatus: row.activityStatus,
    pageTitle: row.pageTitle,
    faviconHash: row.faviconHash,
    faviconPHash: row.faviconPHash,
    faviconMatch: row.faviconMatch,
    faviconNearMatch: row.faviconNearMatch,
    reusesOfficialAssets: row.reusesOfficialAssets,
    hasPasswordField: row.hasPasswordField,
    hasExternalFormAction: row.hasExternalFormAction,
    hasExternalPasswordForm: row.hasExternalPasswordForm,
    phishingLanguageMatch: row.phishingLanguageMatch,
    idnReferenceMatch: row.idnReferenceMatch ?? null,
    pageBaselineMatch: row.pageBaselineMatch ?? null,
    hasActiveBrandProfile: row.hasActiveBrandProfile ?? null,
    riskModelVersion: row.riskModelVersion,
    opportunityModelVersion: row.opportunityModelVersion ?? null,
    riskScore: row.risk,
    riskFactors: row.riskFactors,
    mutationTypes: row.mutationTypes,
    profileContext: row.profileContext,
    ...(row.error ? { error: row.error } : {}),
  };
  return {
    domain: row.domain,
    status: row.status,
    availability: row.availability,
    confidence: row.confidence,
    registrar: row.registrar,
    activity: row.activity,
    risk: row.risk,
    opportunity: row.opportunity,
    mutationTypes: row.mutationTypes,
    trusted: row.trusted,
    error: row.error,
    saved,
    nameservers: row.nameservers,
    faviconHash: row.faviconHash,
    faviconPHash: row.faviconPHash,
    faviconMatch: row.faviconMatch,
    faviconNearMatch: row.faviconNearMatch,
    reusesOfficialAssets: row.reusesOfficialAssets,
    hasPasswordField: row.hasPasswordField,
    hasExternalFormAction: row.hasExternalFormAction,
    hasExternalPasswordForm: row.hasExternalPasswordForm,
    phishingLanguageMatch: row.phishingLanguageMatch,
    registrant: null,
    abuseEvidence: null,
    ct: null,
    idn: analyzeDomainIdn(row.domain, officialDomains),
    dns: row.dns,
    dnssec: row.dnssec,
    comparisonEvidence: row.comparisonEvidence ?? null,
    relationship: row.relationship,
    sourceCoverage: row.sourceCoverage,
  };
}

export { bulkProfileContextsMatch } from './bulk-session-model.ts';

export function quarantineBulkProfileDerivedEvidence(
  row: ScanResult,
  limitation = BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION,
): ScanResult {
  const profileContext = normalizeBulkProfileContext(null, limitation);
  return {
    ...row,
    risk: null,
    trusted: null,
    faviconMatch: null,
    faviconNearMatch: null,
    reusesOfficialAssets: null,
    saved: {
      ...row.saved,
      faviconMatch: null,
      faviconNearMatch: null,
      reusesOfficialAssets: null,
      idnReferenceMatch: null,
      pageBaselineMatch: null,
      hasActiveBrandProfile: null,
      riskModelVersion: null,
      riskScore: null,
      riskFactors: [],
      profileContext,
    },
    idn: analyzeDomainIdn(row.domain, []),
    relationship: {
      ...row.relationship,
      nameservers: [...row.relationship.nameservers],
      ipAddresses: [...row.relationship.ipAddresses],
      trackingIdentifiers: [...row.relationship.trackingIdentifiers],
      officialAssetHosts: [],
    },
  };
}

export function reconcileBulkResultProfileContext(
  row: ScanResult,
  current: BulkProfileContextProvenance,
): ScanResult {
  const retained = normalizeBulkProfileContext(row.saved?.profileContext, BULK_PROFILE_CONTEXT_MISMATCH_LIMITATION);
  if (current.sourceState !== 'ready' || retained.sourceState !== 'ready' || !bulkProfileContextsMatch(retained, current)) {
    return quarantineBulkProfileDerivedEvidence(row);
  }
  return {
    ...row,
    saved: { ...row.saved, profileContext: retained },
  };
}

export async function bulkSessionInputDigest(
  domains: readonly string[],
  mode: ScanMode,
): Promise<string> {
  const bytes = new TextEncoder().encode(`${mode}\u0000${domains.join('\n')}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `sha256:${[...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}

export function createBulkSessionId(
  options: Readonly<{
    randomUUID?: (() => string) | false;
    now?: () => number;
    random?: () => number;
  }> = {},
): string {
  const randomUUID = options.randomUUID === false
    ? null
    : options.randomUUID ?? globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUUID) return randomUUID();
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  return `bulk-${now()}-${random().toString(36).slice(2)}`;
}
