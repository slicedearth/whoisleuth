// Pure watchlist history/diff logic. The latest full bulk records remain in
// the watchlist entry for rescanning, while history stores compact changes
// against a last-known baseline so browser-local storage does not grow by one complete
// result set on every check.

import { explainRiskScore, normalizeRetainedScore, normalizeRiskModelVersion } from '../analysis/risk-scoring.mts';
import { HTTP_SECURITY_HEADER_TOKENS, httpSecurityHeaderLabel, normalizeHttpSummary } from '../cases/http-summary.mts';
import type { MailFlag } from '../evidence/dns-query-outcome.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { registrarComparisonKey } from '../evidence/registration-object-scope.mts';
import { normalizeExplicitIsoTimestamp, retainedCheckTime, suppliedObservationTime } from '../evidence/observation.mts';
import {
  COMPACT_REGISTRATION_FIELDS, compactRegistrationState, readRegistrationProvenance, registrationFieldSource, retainedRegistrationProvenance,
  type CompactRegistrationField, type RegistrationProvenance, type RegistrationSupplier,
} from '../evidence/registration-nameservers.mts';
import { registryDateIso } from '../evidence/registry-dates.mts';
import { normalizeWatchDomainMetadata, type WatchDomainMetadata } from './brand-candidate-workflow.mts';
import { normalizeWatchNameservers } from './watchlist-nameservers.mts';
import { mergeWebCollectionQuality, normalizeWebCollectionQuality, webCollectionAllowsComparison, type WebCollectionQuality } from '../evidence/collection-quality.mts';
import {
  emptyWatchlistOutstanding, latestOutstandingStep, normalizeWatchlistOutstanding, outstandingSequence, recordOutstandingChanges, retainOutstandingMembers,
  type ObservedWatchlistChange, type OutstandingChange, type OutstandingMember, type OutstandingRules, type WatchlistOutstanding,
} from './watchlist-outstanding.mts';
import {
  MAX_BULK_SESSION_SOURCES,
  MAX_WATCHLIST_CHANGES_PER_EVENT,
  MAX_WATCHLIST_DOMAINS,
  MAX_WATCHLIST_HISTORY_DOMAIN_OPTIONS,
  MAX_WATCHLIST_HISTORY_EVENTS,
  MAX_WATCHLIST_INPUT_RECORDS,
  MAX_WATCHLIST_MUTATION_TYPES,
  MAX_WATCHLIST_NAMESERVERS,
  WATCHLIST_RECOVERY_METADATA,
} from '../contracts/workspace-portability.mts';

export {
  MAX_WATCHLIST_CHANGES_PER_EVENT,
  MAX_WATCHLIST_DOMAINS,
  MAX_WATCHLIST_HISTORY_DOMAIN_OPTIONS,
  MAX_WATCHLIST_HISTORY_EVENTS,
  MAX_WATCHLIST_INPUT_RECORDS,
  MAX_WATCHLIST_MUTATION_TYPES,
  MAX_WATCHLIST_NAMESERVERS,
} from '../contracts/workspace-portability.mts';

const MAX_TEXT_LENGTH = 300;
const MAX_TITLE_LENGTH = 200;
const MAX_FAVICON_LENGTH = 128;
const MAX_CONTENT_TYPE_LENGTH = 100;
const MAX_MUTATION_TYPE_LENGTH = 60;
const MAX_TIMESTAMP_LENGTH = 64;
const CONTROL_RE = /[\x00-\x1f\x7f]/;

/** When a member was observed. A receipt time only orders its checks, so it is not such a time. */
export const memberObservedAt = (row: Readonly<Record<string, unknown>> | undefined): string | null =>
  row ? suppliedObservationTime(row) : null;

export type WatchlistScanDepth = 'fast' | 'deep';
export type WatchlistScanMode = WatchlistScanDepth | 'saved';

export interface WatchlistComparableRecord extends Record<string, unknown>, RegistrationProvenance {
  domain: string;
  scanDepth: WatchlistScanDepth;
  /** Baseline only: one other named supplier per comparable field when the latest result no longer holds it. */
  registrationAlternates?: Partial<Record<CompactRegistrationField, { source: RegistrationSupplier; value: unknown }>>;
  /** Values that a full Lookup already checked against the publication that states them. Read at handoff, never stored. */
  qualifiedRegistrationFields?: readonly CompactRegistrationField[];
  /** Mail answers whose own DNS query settled, whatever limits the rest of that collection. Read at handoff, never stored. */
  qualifiedMailFlags?: readonly MailFlag[];
  webCollectionQuality?: WebCollectionQuality;
  riskModelVersion?: number | null;
  riskScore?: number | null;
}

export interface CompactWatchlistRecord extends WatchlistComparableRecord {
  /** When this member was last observed. Absent if no such time was supplied, as in every older row. */
  observedAt?: string | null;
  /** The time above is only when the answer arrived. It orders this member's checks, but it dates and confirms nothing. */
  observedAtBasis?: 'receipt';
  availability: string | null;
  registrarName: string | null;
  nameservers: string[];
  mutationTypes: string[];
  riskModelVersion: number | null;
  riskScore: number | null;
}

export interface WatchlistChange {
  domain: string;
  field: string;
  before: unknown;
  after: unknown;
  kind: string;
  tone: string;
  /** When this member was observed. Null when its row had no time, and absent when an earlier format did not record it. */
  observedAt?: string | null;
  /** The publisher that both registration values came from. */
  source?: RegistrationSupplier;
  /** The version of the risk model that gave both scores. Absent when it was not recorded, or for other fields. */
  riskModelVersion?: number;
}

export interface WatchlistHistoryEvent {
  checkedAt: string | null;
  mode: WatchlistScanMode;
  resultCount: number;
  conclusiveCount: number;
  changeCount: number;
  omittedChanges: number;
  webComparisonLimitedCount?: number;
  changes: WatchlistChange[];
}

export interface WatchlistEntry {
  updatedAt: string | null;
  results: CompactWatchlistRecord[];
  baseline: WatchlistComparableRecord[];
  history: WatchlistHistoryEvent[];
  domainMetadata: WatchDomainMetadata[];
  /** Changes awaiting review. Absent until an older list is next checked or reviewed; read it with `watchlistOutstanding`. */
  outstanding?: WatchlistOutstanding;
  membershipRecovery?: 'legacy_overflow';
}

export interface AppendWatchlistScanOptions {
  checkedAt?: unknown;
  mode?: unknown;
  ignoredDomains?: Set<string>;
  /** What to do with a member whose stored check is not provably older. An unattended run keeps it instead of failing. */
  unorderedMembers?: 'reject' | 'retain';
  /** Members that stay in the list although this check did not include them. */
  otherMembers?: readonly string[];
}

export interface WatchlistHistoryGroup {
  key: string;
  label: string;
  changes: WatchlistChange[];
}

export interface WatchlistDomainHistoryEvent {
  /** The time of the list's check. Another member can have been observed then. */
  checkedAt: string | null;
  /** When this domain itself was observed, or null when that was not recorded. */
  observedAt: string | null;
  mode: WatchlistScanMode;
  groups: WatchlistHistoryGroup[];
}

const CONCLUSIVE_AVAILABILITY = new Set(['available', 'registered', 'for_sale', 'expiring']);
const DEEP_FIELDS = new Set([
  'hasMx',
  'hasNullMx',
  'hasSpf',
  'hasDmarc',
  'activityStatus',
  'pageTitle',
  'httpSummaryVersion',
  'httpEvidenceStatus',
  'httpFinalOrigin',
  'httpResponseStatus',
  'httpTransportSecurity',
  'httpRedirectCount',
  'httpCrossOriginRedirect',
  'httpHttpsDowngrade',
  'httpContentType',
  'httpSecurityHeaders',
  'faviconHash',
  'faviconMatch',
  'faviconNearMatch',
  'hasPasswordField',
  'hasExternalPasswordForm',
  'phishingLanguageMatch',
  'reusesOfficialAssets',
  'riskModelVersion',
  'riskScore',
]);

const FIELD_LABELS: Record<string, string> = {
  availability: 'Availability',
  registrarName: 'Registrar',
  nameservers: 'Nameservers',
  createdDate: 'Creation date',
  expiryDate: 'Expiry date',
  privacyProtected: 'WHOIS privacy',
  hasNullMx: 'Null MX',
  hasMx: 'MX',
  hasSpf: 'SPF',
  hasDmarc: 'DMARC',
  activityStatus: 'Website activity',
  pageTitle: 'Page title',
  httpEvidenceStatus: 'HTTP evidence status',
  httpFinalOrigin: 'Final website origin',
  httpResponseStatus: 'HTTP response status',
  httpTransportSecurity: 'Website transport',
  httpRedirectCount: 'HTTP redirect count',
  httpCrossOriginRedirect: 'Cross-origin redirect',
  httpHttpsDowngrade: 'HTTPS downgrade',
  httpContentType: 'Website content type',
  httpSecurityHeaders: 'Observed security headers',
  faviconHash: 'Favicon',
  faviconMatch: 'Official favicon match',
  faviconNearMatch: 'Official favicon near-match',
  hasPasswordField: 'Password form',
  hasExternalPasswordForm: 'External password-form destination',
  phishingLanguageMatch: 'Phishing language',
  reusesOfficialAssets: 'Official asset reuse',
  riskScore: 'Risk score',
};

const HISTORY_CATEGORY_FIELDS: Record<string, Set<string>> = {
  registration: new Set(['availability', 'registrarName', 'createdDate', 'expiryDate', 'privacyProtected']),
  delegation: new Set(['nameservers']),
  mail: new Set(['hasMx', 'hasNullMx', 'hasSpf', 'hasDmarc']),
  web: new Set([
    'activityStatus',
    'httpEvidenceStatus',
    'httpFinalOrigin',
    'httpResponseStatus',
    'httpTransportSecurity',
    'httpRedirectCount',
    'httpCrossOriginRedirect',
    'httpHttpsDowngrade',
    'httpContentType',
    'httpSecurityHeaders',
  ]),
  identity: new Set([
    'pageTitle',
    'faviconHash',
    'faviconMatch',
    'faviconNearMatch',
    'hasPasswordField',
    'hasExternalPasswordForm',
    'phishingLanguageMatch',
    'reusesOfficialAssets',
  ]),
  risk: new Set(['riskScore']),
};

export const WATCHLIST_HISTORY_CATEGORIES = Object.freeze([
  Object.freeze({ key: 'registration', label: 'Registration' }),
  Object.freeze({ key: 'delegation', label: 'Delegation' }),
  Object.freeze({ key: 'mail', label: 'Mail' }),
  Object.freeze({ key: 'web', label: 'Web' }),
  Object.freeze({ key: 'identity', label: 'Identity' }),
  Object.freeze({ key: 'risk', label: 'Risk' }),
]);

const MAX_CHANGE_COUNT = MAX_WATCHLIST_DOMAINS * Object.keys(FIELD_LABELS).length;

// The schema version must travel with retained summaries so every storage
// boundary can revalidate them, but it is implementation metadata rather than
// an analyst-facing observation and must never generate a history event.
const BASELINE_FIELDS = ['httpSummaryVersion', 'riskModelVersion', ...Object.keys(FIELD_LABELS)];

const AVAILABILITY_LABELS: Record<string, string> = {
  available: 'Available',
  registered: 'Registered',
  for_sale: 'For sale',
  expiring: 'Expiring',
  unknown: 'Unknown',
  error: 'Lookup failed',
};

const ACTIVITY_LABELS: Record<string, string> = {
  active: 'Active site',
  parked: 'Parked',
  unreachable: 'Website check inconclusive',
  no_site: 'No site reported (legacy)',
};

const AVAILABILITY_VALUES = new Set(Object.keys(AVAILABILITY_LABELS));
const ACTIVITY_VALUES = new Set(Object.keys(ACTIVITY_LABELS));
const CHANGE_KINDS = new Set(['new_registration', 'released', 'availability_changed', 'risk_signal_added', 'mail_activated', 'high_risk', 'infrastructure_changed', 'field_changed']);
const HTTP_HEADER_VALUES = new Set(HTTP_SECURITY_HEADER_TOKENS);

function hasString(set: Set<string>, value: unknown): value is string {
  return typeof value === 'string' && set.has(value);
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function boundedText(
  value: unknown,
  maximum = MAX_TEXT_LENGTH,
  allowNull = true,
): string | null {
  if (value == null && allowNull) return null;
  if (typeof value !== 'string' || CONTROL_RE.test(value)) return allowNull ? null : '';
  const normalized = value.slice(0, maximum * 4).replace(/\s+/g, ' ').trim().slice(0, maximum).trim();
  return normalized || (allowNull ? null : '');
}

function boundedInteger(value: unknown, maximum: number, fallback = 0): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= maximum
    ? Number(value)
    : fallback;
}

function normalizeDateValue(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_TIMESTAMP_LENGTH || CONTROL_RE.test(value)) return null;
  return registryDateIso(value)?.slice(0, 10) ?? null;
}

function inferredScanDepth(record: Record<string, unknown>): WatchlistScanDepth {
  if (record.scanDepth === 'deep' || record.scanDepth === 'fast') return record.scanDepth;
  return ['hasMx', 'hasSpf', 'hasDmarc', 'activityStatus', 'faviconHash', 'pageTitle', 'httpResponseStatus']
    .some((key) => record[key] !== null && record[key] !== undefined)
    ? 'deep'
    : 'fast';
}

function normalizeDate(value: unknown): string | null {
  return normalizeDateValue(value);
}

function normalizeMutationTypes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const types = new Set<string>();
  for (const item of value.slice(0, MAX_WATCHLIST_MUTATION_TYPES * 4)) {
    const type = (boundedText(item, MAX_MUTATION_TYPE_LENGTH, false) || '').toLowerCase();
    if (type) types.add(type);
    if (types.size >= MAX_WATCHLIST_MUTATION_TYPES) break;
  }
  return [...types].sort();
}

function compactRecord(value: unknown, handoff: boolean): CompactWatchlistRecord | null {
  const record = plainRecord(value);
  if (!record) return null;
  const domain = normalizeDomain(record.domain);
  if (!domain) return null;
  const scanDepth = inferredScanDepth(record);
  const webCollectionQuality = normalizeWebCollectionQuality(record.webCollectionQuality, scanDepth);
  const httpSummary = normalizeHttpSummary(record) || {};
  // Coverage is available only at handoff. Do not store partial answers as
  // ordinary values, or manufacture a coverage claim for an older baseline.
  const coverage = Array.isArray(record.sourceCoverage) ? record.sourceCoverage.slice(0, MAX_BULK_SESSION_SOURCES).flatMap(item => {
    const row = plainRecord(item);
    return typeof row?.source === 'string' && typeof row.state === 'string' ? [{ source: row.source, state: row.state }] : [];
  }) : null;
  // Each registration value depends on the source that supplied it, which is
  // not always the one that made the registration decision. Keep that source
  // with the value, because coverage itself is not stored.
  const provenance = readRegistrationProvenance(record);
  // Coverage describes a whole source or decision. It cannot limit a value that was checked on its own.
  const qualified = Array.isArray(record.qualifiedRegistrationFields) ? record.qualifiedRegistrationFields : [];
  const suppliers: Partial<Record<CompactRegistrationField, RegistrationSupplier | null>> = {};
  const supplied = <T,>(field: CompactRegistrationField, value: T | null): T | null => {
    const supplier = registrationFieldSource(provenance, field);
    const checked = supplier !== null && qualified.includes(field);
    if (value === null || coverage && !checked && compactRegistrationState(coverage, supplier) !== 'complete') return null;
    suppliers[field] = supplier;
    return value;
  };
  // Only a handoff has just checked its queries. A stored or imported row cannot vouch for itself.
  const settledMail = handoff && Array.isArray(record.qualifiedMailFlags) ? record.qualifiedMailFlags : [];
  const completeDns = !coverage || coverage.find(item => item.source === 'dns')?.state === 'complete';
  const mail = (field: MailFlag): boolean | null => {
    const value = record[field];
    return typeof value === 'boolean' && (completeDns || settledMail.includes(field)) ? value : null;
  };
  const hasNullMx = scanDepth === 'deep' ? mail('hasNullMx') : null;
  const registrar = boundedText(record.registrarName);
  const nameservers = normalizeWatchNameservers(record.nameservers);
  const clock = retainedCheckTime(record);
  const providedRiskScore = normalizeRetainedScore(record.riskScore);
  // Only a row from before scores, their models and collection quality were recorded names none of them. Its score is worked
  // out for display and cannot be compared. Any other row without a usable score had it withheld, and it stays that way.
  const computedRisk = scanDepth === 'deep' && record.riskScore === undefined && record.riskModelVersion === undefined
    && !webCollectionQuality ? explainRiskScore(record) : null;
  const riskScore = scanDepth === 'deep' ? (providedRiskScore ?? computedRisk?.score ?? null) : null;
  const riskModelVersion = riskScore === null
    ? null
    : providedRiskScore !== null
      ? normalizeRiskModelVersion(record.riskModelVersion)
      : computedRisk?.modelVersion ?? null;
  return {
    domain,
    scanDepth,
    ...(clock.observedAt ? clock : {}),
    ...(webCollectionQuality ? { webCollectionQuality } : {}),
    availability: hasString(AVAILABILITY_VALUES, record.availability) ? record.availability : null,
    registrarName: supplied('registrarName', registrar === '—' ? null : registrar),
    nameservers: supplied('nameservers', nameservers.length ? nameservers : null) ?? [],
    createdDate: supplied('createdDate', normalizeDateValue(record.createdDate)),
    expiryDate: supplied('expiryDate', normalizeDateValue(record.expiryDate)),
    privacyProtected: supplied('privacyProtected', typeof record.privacyProtected === 'boolean' ? record.privacyProtected : null),
    ...retainedRegistrationProvenance(suppliers),
    hasMx: mail('hasMx'),
    ...(hasNullMx === null ? {} : { hasNullMx }),
    hasSpf: mail('hasSpf'),
    hasDmarc: mail('hasDmarc'),
    activityStatus: hasString(ACTIVITY_VALUES, record.activityStatus) ? record.activityStatus : null,
    pageTitle: boundedText(record.pageTitle, MAX_TITLE_LENGTH),
    ...httpSummary,
    faviconHash: boundedText(record.faviconHash, MAX_FAVICON_LENGTH),
    faviconMatch: typeof record.faviconMatch === 'boolean' ? record.faviconMatch : null,
    faviconNearMatch: typeof record.faviconNearMatch === 'boolean' ? record.faviconNearMatch : null,
    hasPasswordField: typeof record.hasPasswordField === 'boolean' ? record.hasPasswordField : null,
    hasExternalPasswordForm: typeof record.hasExternalPasswordForm === 'boolean' ? record.hasExternalPasswordForm : null,
    phishingLanguageMatch: boundedText(record.phishingLanguageMatch, MAX_TITLE_LENGTH),
    reusesOfficialAssets: typeof record.reusesOfficialAssets === 'boolean' ? record.reusesOfficialAssets : null,
    riskModelVersion,
    riskScore,
    mutationTypes: normalizeMutationTypes(record.mutationTypes),
  };
}

/** Compacts stored rows, or the rows of a check that is being handed to Monitor now. */
export function compactWatchlistResults(results: unknown, handoff = false): CompactWatchlistRecord[] {
  return compactRows(results, false, handoff);
}

function compactRows(results: unknown, baseline: boolean, handoff = false): CompactWatchlistRecord[] {
  if (!Array.isArray(results)) return [];
  const byDomain = new Map<string, CompactWatchlistRecord>();
  for (const item of results.slice(0, MAX_WATCHLIST_INPUT_RECORDS)) {
    const record = compactRecord(item, handoff);
    if (!record || byDomain.has(record.domain)) continue;
    const alternates = baseline && plainRecord(plainRecord(item)?.registrationAlternates);
    if (alternates) for (const field of COMPACT_REGISTRATION_FIELDS) {
      const alternate = plainRecord(alternates[field]);
      const source = alternate?.source;
      const primary = registrationFieldSource(record, field);
      if (!primary || !isComparable(field, record[field], record) || primary === source
        || (source !== 'rdap' && source !== 'whois' && !(field === 'nameservers' && source === 'dns'))) continue;
      const value = normalizeStoredFieldValue(field, alternate?.value);
      if (isComparable(field, value, record)) (record.registrationAlternates ??= {})[field] = { source, value };
    }
    byDomain.set(record.domain, record);
    if (byDomain.size >= MAX_WATCHLIST_DOMAINS) break;
  }
  return [...byDomain.values()];
}

function isComparable(field: string, value: unknown, record: WatchlistComparableRecord): boolean {
  if (DEEP_FIELDS.has(field) && record.scanDepth !== 'deep') return false;
  if (!webCollectionAllowsComparison(field, record.webCollectionQuality, record.scanDepth)) return false;
  if (field === 'availability') return hasString(CONCLUSIVE_AVAILABILITY, value);
  if (field === 'registrarName') return typeof value === 'string' && !!value.trim() && value.trim() !== '—';
  // Older records cannot distinguish exactly 12 names from a clipped set.
  if (field === 'nameservers') return Array.isArray(value) && value.length > 0 && value.length < MAX_WATCHLIST_NAMESERVERS;
  if (field === 'httpSecurityHeaders') return Array.isArray(value);
  if (['httpSummaryVersion', 'riskModelVersion', 'httpResponseStatus', 'httpRedirectCount'].includes(field)) return Number.isInteger(value);
  if (['createdDate', 'expiryDate', 'activityStatus', 'httpEvidenceStatus', 'httpFinalOrigin', 'httpTransportSecurity', 'httpContentType'].includes(field)) return Boolean(value);
  if (['pageTitle', 'faviconHash', 'phishingLanguageMatch'].includes(field)) return value === null || typeof value === 'string';
  if (field === 'riskScore') return normalizeRetainedScore(value) !== null;
  return typeof value === 'boolean';
}

/** The value that a saved row can be compared on, or undefined when its check could not answer the field. */
export function comparableWatchlistValue(field: string, row: WatchlistComparableRecord | undefined): unknown {
  return row && isComparable(field, row[field], row) ? row[field] : undefined;
}

function valuesEqual(field: string, before: unknown, after: unknown): boolean {
  if (field === 'registrarName') return registrarComparisonKey(before) === registrarComparisonKey(after);
  if (field === 'nameservers') return JSON.stringify(normalizeWatchNameservers(before)) === JSON.stringify(normalizeWatchNameservers(after));
  if (field === 'httpSecurityHeaders') return JSON.stringify(before) === JSON.stringify(after);
  if (field === 'createdDate' || field === 'expiryDate') return normalizeDate(before) === normalizeDate(after);
  return before === after;
}

/** The longest text that a row keeps for these fields. A value of that length can have been cut, and so can one that lost its last space. */
const TEXT_LIMITS: Readonly<Record<string, number>> = {
  registrarName: MAX_TEXT_LENGTH, pageTitle: MAX_TITLE_LENGTH, phishingLanguageMatch: MAX_TITLE_LENGTH,
  faviconHash: MAX_FAVICON_LENGTH, httpContentType: MAX_CONTENT_TYPE_LENGTH,
};

/**
 * One key for every value of a field that a check would call unchanged, or null when two rows cannot be shown to agree:
 * the value was not comparable, or its text or its set of names may have been cut when it was saved.
 */
export function sharedWatchlistValueKey(field: string, value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value === 'string' && value.length >= (TEXT_LIMITS[field] ?? Infinity) - 1) return null;
  if (field === 'registrarName') return registrarComparisonKey(value) || null;
  if (field === 'nameservers') { const names = normalizeWatchNameservers(value); return names.length && names.length < MAX_WATCHLIST_NAMESERVERS ? JSON.stringify(names) : null; }
  if (field === 'createdDate' || field === 'expiryDate') return normalizeDate(value);
  return JSON.stringify(value);
}

function isRegistrationField(field: string): field is CompactRegistrationField {
  return (COMPACT_REGISTRATION_FIELDS as readonly string[]).includes(field);
}

/** Compare registration fields only within a known publication. Other fields do not carry a supplier. */
export function hasComparableSupplier(field: string, source: string | null | undefined, row?: WatchlistComparableRecord): boolean {
  return !isRegistrationField(field) || Boolean(source && (!row || registrationFieldSource(row, field) === source));
}

/** The recorded version of the risk model that gave a score. Undefined when it is not known, and for every other field. */
const scoreModel = (field: string, version: unknown): number | undefined => field === 'riskScore' ? normalizeRiskModelVersion(version) ?? undefined : undefined;

/** Two scores can only be compared when the same known version of the risk model gave both. */
export function hasComparableModel({ field, riskModelVersion }: Pick<OutstandingChange, 'field' | 'riskModelVersion'>, row: WatchlistComparableRecord): boolean {
  return field !== 'riskScore' || riskModelVersion !== undefined && scoreModel(field, row.riskModelVersion) === riskModelVersion;
}

export type WaitingValueCheck = 'found' | 'confirmed' | 'different' | 'unconfirmed' | 'unordered';

/**
 * What a saved row shows about the latest value of a waiting change. Only the same field from the same known publisher, or a
 * score from the same known risk model, can confirm it, and only a row observed after the change can be a later check.
 */
export function checkWaitingValue(change: OutstandingChange, row: WatchlistComparableRecord | undefined): WaitingValueCheck {
  const step = latestOutstandingStep(change), observedAt = memberObservedAt(row), changedBy = step.at ?? step.recordedBy ?? null;
  if (!row || !observedAt || !changedBy || observedAt < changedBy || observedAt === changedBy && step.at === null) return 'unordered';
  const value = comparableWatchlistValue(change.field, row);
  const comparable = value !== undefined && hasComparableSupplier(change.field, change.source, row) && hasComparableModel(change, row);
  const equal = comparable && valuesEqual(change.field, step.value, value);
  if (observedAt === changedBy) return equal ? 'found' : 'unordered';
  return equal ? 'confirmed' : comparable ? 'different' : 'unconfirmed';
}

function recordsValue(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined;
}

/** Two publishers can state different values for an unchanged registration, so only its own source replaces a value whose source is known. */
function replacesRecorded(field: string, recorded: RegistrationProvenance, next: RegistrationProvenance): boolean {
  if (!isRegistrationField(field)) return true;
  const source = registrationFieldSource(recorded, field);
  return source === null || registrationFieldSource(next, field) === source;
}

/**
 * The retained row whose value can be compared with the next one, or null when none shares its source. Once the recorded
 * value has a known source, a value without one is kept as context only: it cannot show that a publisher changed anything.
 */
function comparisonReference(
  field: string, recorded: WatchlistComparableRecord, latest: WatchlistComparableRecord | undefined, next: WatchlistComparableRecord,
): WatchlistComparableRecord | null {
  if (!isRegistrationField(field)) return recorded;
  const source = registrationFieldSource(next, field);
  if (!source) return null;
  if (registrationFieldSource(recorded, field) === source) return recorded;
  if (latest && registrationFieldSource(latest, field) === source && isComparable(field, latest[field], latest)) return latest;
  const alternate = recorded.registrationAlternates?.[field];
  return alternate?.source === source
    ? { domain: recorded.domain, scanDepth: recorded.scanDepth, registrationSource: source, [field]: alternate.value }
    : null;
}

/** Retain a second supplier only when the result no longer contains its comparable value. */
function withRegistrationAlternates(
  row: WatchlistComparableRecord, result: WatchlistComparableRecord | undefined,
  ...prior: (WatchlistComparableRecord | undefined)[]
): WatchlistComparableRecord {
  const { registrationAlternates: _old, ...updated } = row;
  const alternates: NonNullable<WatchlistComparableRecord['registrationAlternates']> = {};
  for (const field of COMPACT_REGISTRATION_FIELDS) {
    const primary = registrationFieldSource(row, field);
    if (!primary || !isComparable(field, row[field], row)) continue;
    const current = result && registrationFieldSource(result, field);
    if (result && current && current !== primary && isComparable(field, result[field], result)) continue;
    for (const previous of prior) {
      if (!previous) continue;
      const source = registrationFieldSource(previous, field);
      if (source && source !== primary && (source !== 'dns' || field === 'nameservers') && isComparable(field, previous[field], previous)) {
        alternates[field] = { source, value: previous[field] };
        break;
      }
      const alternate = previous.registrationAlternates?.[field];
      if (alternate && alternate.source !== primary) {
        alternates[field] = alternate;
        break;
      }
    }
  }
  return Object.keys(alternates).length ? { ...updated, registrationAlternates: alternates } : updated;
}

export function classifyWatchlistChange(
  field: string,
  before: unknown,
  after: unknown,
): Pick<WatchlistChange, 'kind' | 'tone'> {
  if (field === 'availability') {
    if (before === 'available' && typeof after === 'string' && ['registered', 'for_sale', 'expiring'].includes(after)) {
      return { kind: 'new_registration', tone: 'danger' };
    }
    if (typeof before === 'string' && ['registered', 'for_sale', 'expiring'].includes(before) && after === 'available') {
      return { kind: 'released', tone: 'good' };
    }
    return { kind: 'availability_changed', tone: 'warn' };
  }
  if (['faviconMatch', 'faviconNearMatch', 'hasPasswordField', 'hasExternalPasswordForm', 'reusesOfficialAssets'].includes(field) && before === false && after === true) {
    return { kind: 'risk_signal_added', tone: 'danger' };
  }
  if (field === 'phishingLanguageMatch' && !before && after) return { kind: 'risk_signal_added', tone: 'danger' };
  if (field === 'hasMx' && before === false && after === true) return { kind: 'mail_activated', tone: 'warn' };
  if (field === 'riskScore' && typeof before === 'number' && typeof after === 'number'
    && before < 70 && after >= 70) return { kind: 'high_risk', tone: 'danger' };
  if (field === 'httpHttpsDowngrade' && before === false && after === true) return { kind: 'risk_signal_added', tone: 'danger' };
  if (field === 'httpCrossOriginRedirect' && before === false && after === true) return { kind: 'field_changed', tone: 'warn' };
  if (field === 'httpTransportSecurity' && before === 'https' && after === 'http') return { kind: 'risk_signal_added', tone: 'danger' };
  if (field === 'httpFinalOrigin') return { kind: 'infrastructure_changed', tone: 'warn' };
  if (['registrarName', 'nameservers', 'faviconHash'].includes(field)) return { kind: 'infrastructure_changed', tone: 'warn' };
  return { kind: 'field_changed', tone: 'neutral' };
}

/**
 * @param {object[]} baseline
 * @param {object[]} current
 * @param {Set<string>} [ignoredDomains]
 * @param {object[]} [latest] The last retained results, for a value whose source is not the baseline's.
 */
export function diffWatchlistBaseline(
  baseline: WatchlistComparableRecord[],
  current: WatchlistComparableRecord[],
  ignoredDomains: Set<string> = new Set(),
  latest: WatchlistComparableRecord[] = [],
): WatchlistChange[] {
  const previousByDomain = new Map<string, WatchlistComparableRecord>(
    baseline.map((record) => [record.domain, record]),
  );
  const latestByDomain = new Map(latest.map(record => [record.domain, record]));
  const changes: WatchlistChange[] = [];
  for (const next of current) {
    const recorded = previousByDomain.get(next.domain);
    if (!recorded || ignoredDomains.has(next.domain)) continue;
    for (const field of Object.keys(FIELD_LABELS)) {
      const previous = comparisonReference(field, recorded, latestByDomain.get(next.domain), next);
      if (!previous) continue;
      const before = previous[field];
      const after = next[field];
      if (!isComparable(field, before, previous) || !isComparable(field, after, next)) continue;
      const riskModelVersion = scoreModel(field, next.riskModelVersion);
      if (field === 'riskScore' && (riskModelVersion === undefined || previous.riskModelVersion !== riskModelVersion)) continue;
      if (valuesEqual(field, before, after)) continue;
      const source = isRegistrationField(field) ? registrationFieldSource(next, field) : null;
      changes.push({ domain: next.domain, field, before, after, ...classifyWatchlistChange(field, before, after),
        observedAt: memberObservedAt(next), ...(source ? { source } : {}), ...(riskModelVersion === undefined ? {} : { riskModelVersion }) });
    }
  }
  return changes;
}

// Rebuilds the last-known baseline from the current snapshot's membership,
// carrying each retained domain's prior deep-scan fields forward (so a fast
// rescan doesn't erase evidence a fast scan can't re-observe). Domains absent
// from the new snapshot are dropped rather than accumulated - otherwise
// reusing a watchlist name with a changing candidate set would grow the
// baseline without bound and compare reintroduced domains against stale state.
// A registration value from a different or unrecorded publisher does not
// replace one whose source is known, so the next answer from that source is
// still compared.
/** @param {object[]} baseline @param {object[]} current */
export function mergeWatchlistBaseline(
  baseline: WatchlistComparableRecord[],
  current: WatchlistComparableRecord[],
  latest: WatchlistComparableRecord[] = [],
): WatchlistComparableRecord[] {
  const latestByDomain = new Map(latest.map(row => [row.domain, row]));
  const previousByDomain = new Map<string, WatchlistComparableRecord>(
    baseline.map((record) => [record.domain, record]),
  );
  return current.map((next) => {
    const previous = previousByDomain.get(next.domain);
    // The check time belongs to a result, not to the last-known values. Their sources are rebuilt below.
    const { observedAt: _checked, observedAtBasis: _basis, registrationSource: _source, registrationFieldSources: _fields, ...recorded } = previous || next;
    const updated: WatchlistComparableRecord = {
      ...recorded,
      domain: next.domain,
      scanDepth: previous?.scanDepth === 'deep' || next.scanDepth === 'deep' ? 'deep' : 'fast',
    };
    const suppliers: Partial<Record<CompactRegistrationField, RegistrationSupplier | null>> = {};
    for (const field of COMPACT_REGISTRATION_FIELDS) {
      if (recordsValue(recorded[field])) suppliers[field] = registrationFieldSource(previous || next, field);
    }
    for (const field of BASELINE_FIELDS) {
      if (!isComparable(field, next[field], next)) continue;
      if (previous && isComparable(field, previous[field], previous) && !replacesRecorded(field, previous, next)) continue;
      updated[field] = next[field];
      if (isRegistrationField(field)) suppliers[field] = registrationFieldSource(next, field);
    }
    // Preserve an explicit null beside legacy scores. Absence and null both
    // mean "unversioned" to the comparator, but retaining the key makes the
    // stored/exported contract unambiguous and prevents consumers from having
    // to infer why a score was deliberately excluded from comparison.
    if (next.scanDepth === 'deep' && typeof next.riskScore === 'number' && isComparable('riskScore', next.riskScore, next)) {
      updated.riskModelVersion = normalizeRiskModelVersion(next.riskModelVersion);
    }
    const quality = mergeWebCollectionQuality(previous?.webCollectionQuality, next.webCollectionQuality);
    if (quality) updated.webCollectionQuality = quality;
    // A later complete check that gave no value does not complete the collection behind an earlier one.
    if (previous) for (const field of BASELINE_FIELDS) {
      if (isComparable(field, updated[field], updated) && !isComparable(field, previous[field], previous) && !isComparable(field, next[field], next)) updated[field] = null;
    }
    Object.assign(updated, retainedRegistrationProvenance(suppliers));
    return withRegistrationAlternates(updated, next, latestByDomain.get(next.domain), previous);
  });
}

function sanitizeStoredChange(value: unknown): WatchlistChange | null {
  const change = plainRecord(value);
  if (!change || typeof change.field !== 'string' || !FIELD_LABELS[change.field]) return null;
  const domain = normalizeDomain(change.domain);
  if (!domain) return null;
  const before = normalizeStoredFieldValue(change.field, change.before);
  const after = normalizeStoredFieldValue(change.field, change.after);
  if (before === undefined || after === undefined) return null;
  const source = isRegistrationField(change.field) && ['rdap', 'whois', 'dns'].includes(change.source as string) ? change.source as RegistrationSupplier : null;
  const riskModelVersion = scoreModel(change.field, change.riskModelVersion);
  return {
    domain,
    field: change.field,
    before,
    after,
    kind: typeof change.kind === 'string' && CHANGE_KINDS.has(change.kind) ? change.kind : 'field_changed',
    tone: typeof change.tone === 'string' && ['danger', 'warn', 'good', 'neutral'].includes(change.tone)
      ? change.tone
      : 'neutral',
    ...(change.observedAt === undefined ? {} : { observedAt: normalizeExplicitIsoTimestamp(change.observedAt) }),
    ...(source ? { source } : {}),
    ...(riskModelVersion === undefined ? {} : { riskModelVersion }),
  };
}

function normalizedOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096 || CONTROL_RE.test(value)) return undefined;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.origin.length <= 300
      ? url.origin
      : undefined;
  } catch { return undefined; }
}

function normalizeStoredFieldValue(field: string, value: unknown): unknown {
  if (field === 'availability') return hasString(AVAILABILITY_VALUES, value) ? value : undefined;
  if (field === 'nameservers') return Array.isArray(value) ? normalizeWatchNameservers(value) : undefined;
  if (field === 'httpSecurityHeaders') {
    return Array.isArray(value)
      ? [...new Set(value.slice(0, 20).filter((item): item is string => hasString(HTTP_HEADER_VALUES, item)))].sort()
      : undefined;
  }
  if (field === 'createdDate' || field === 'expiryDate') return normalizeDateValue(value) ?? undefined;
  if (field === 'activityStatus') return hasString(ACTIVITY_VALUES, value) ? value : undefined;
  if (field === 'httpEvidenceStatus') return value === 'success' || value === 'partial' ? value : undefined;
  if (field === 'httpFinalOrigin') return normalizedOrigin(value);
  if (field === 'httpResponseStatus') return Number.isInteger(value) && Number(value) >= 100 && Number(value) <= 599 ? value : undefined;
  if (field === 'httpRedirectCount') return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 5 ? value : undefined;
  if (field === 'riskScore') return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : undefined;
  if (field === 'httpTransportSecurity') return value === 'http' || value === 'https' ? value : undefined;
  if (field === 'httpContentType') {
    const type = boundedText(value, MAX_CONTENT_TYPE_LENGTH);
    return type && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(type) ? type.toLowerCase() : undefined;
  }
  if (field === 'registrarName') return boundedText(value) ?? undefined;
  if (['pageTitle', 'faviconHash', 'phishingLanguageMatch'].includes(field)) {
    if (value === null) return null;
    return boundedText(value, field === 'pageTitle' || field === 'phishingLanguageMatch' ? MAX_TITLE_LENGTH : MAX_FAVICON_LENGTH) ?? undefined;
  }
  return typeof value === 'boolean' ? value : undefined;
}

function initialHistoryEvent(
  entry: Pick<WatchlistEntry, 'updatedAt' | 'results'>,
  baseline: WatchlistComparableRecord[],
): WatchlistHistoryEvent {
  return {
    checkedAt: entry.updatedAt,
    mode: 'saved',
    resultCount: Array.isArray(entry.results) ? entry.results.length : baseline.length,
    conclusiveCount: baseline.filter((record) => hasString(CONCLUSIVE_AVAILABILITY, record.availability)).length,
    changeCount: 0,
    omittedChanges: 0,
    webComparisonLimitedCount: limitedWebComparisonCount(baseline),
    changes: [],
  };
}

/** Active membership excludes historical baselines and includes unobserved candidates. */
export function watchlistActiveDomains(entry: Pick<WatchlistEntry, 'results' | 'domainMetadata' | 'membershipRecovery'>): string[] {
  if (entry.membershipRecovery) return [];
  return normalizeWatchDomainMetadata(entry.domainMetadata, entry.results.map(record => record.domain)).map(record => record.domain);
}

export function assertWatchlistEditable(entry: Pick<WatchlistEntry, 'membershipRecovery'> | null | undefined): void {
  if (entry?.membershipRecovery) throw new Error('This older watchlist is paused for membership recovery. Export its preserved records and create a separate watchlist with at most 2,000 selected domains.');
}

/** @param {object} entry */
export function normalizeWatchlistEntry(entry: unknown, options: { recoverLegacyMembership?: boolean } = {}): WatchlistEntry {
  const input = plainRecord(entry) || {};
  const rawResults = Array.isArray(input.results) ? input.results : [];
  const results = compactWatchlistResults(rawResults);
  const compactResults = results;
  const importedBaseline = compactRows(input.baseline, true);
  const baseline = mergeWatchlistBaseline(importedBaseline, compactResults);
  const history: WatchlistHistoryEvent[] = Array.isArray(input.history)
    ? input.history.slice(-MAX_WATCHLIST_HISTORY_EVENTS * 4).map((value) => {
      const event = plainRecord(value) || {};
      const changes = Array.isArray(event.changes)
        ? event.changes.slice(0, MAX_WATCHLIST_CHANGES_PER_EVENT * 4)
          .map(sanitizeStoredChange)
          .filter((change): change is WatchlistChange => change !== null)
          .slice(0, MAX_WATCHLIST_CHANGES_PER_EVENT)
        : [];
      const rawMode = event.mode;
      return {
        checkedAt: normalizeExplicitIsoTimestamp(event.checkedAt),
        mode: typeof rawMode === 'string' && ['fast', 'deep', 'saved'].includes(rawMode)
          ? rawMode as WatchlistScanMode
          : 'saved',
        resultCount: boundedInteger(event.resultCount, MAX_WATCHLIST_DOMAINS, results.length),
        conclusiveCount: boundedInteger(event.conclusiveCount, MAX_WATCHLIST_DOMAINS),
        changeCount: boundedInteger(event.changeCount, MAX_CHANGE_COUNT, changes.length),
        omittedChanges: boundedInteger(event.omittedChanges, MAX_CHANGE_COUNT),
        ...(boundedInteger(event.webComparisonLimitedCount, MAX_WATCHLIST_DOMAINS, -1) >= 0
          ? { webComparisonLimitedCount: Number(event.webComparisonLimitedCount) } : {}),
        changes,
      };
    }).slice(-MAX_WATCHLIST_HISTORY_EVENTS)
    : [];
  const metadata = normalizeWatchDomainMetadata(input.domainMetadata);
  const membership = new Set([...metadata.map(record => record.domain), ...results.map(record => record.domain)]);
  const recovery = membership.size > MAX_WATCHLIST_DOMAINS
    && (options.recoverLegacyMembership || input.membershipRecovery === 'legacy_overflow');
  if (input.membershipRecovery !== undefined && (!recovery || input.membershipRecovery !== 'legacy_overflow')) throw new TypeError('Watchlist membership recovery state is invalid.');
  const normalized: WatchlistEntry = {
    updatedAt: normalizeExplicitIsoTimestamp(input.updatedAt),
    results,
    baseline,
    history,
    domainMetadata: recovery ? metadata : normalizeWatchDomainMetadata(metadata, results.map(record => record.domain)),
    ...(recovery ? WATCHLIST_RECOVERY_METADATA : {}),
  };
  if (input.outstanding !== undefined && !recovery) {
    normalized.outstanding = retainOutstandingMembers(normalizeWatchlistOutstanding(input.outstanding, OUTSTANDING_RULES),
      new Set(normalized.domainMetadata.map(row => row.domain)), watchlistReviewContexts(normalized));
  }
  if (normalized.history.length === 0 && (results.length || baseline.length)) normalized.history.push(initialHistoryEvent(normalized, baseline));
  return normalized;
}

function limitedWebComparisonCount(current: WatchlistComparableRecord[], baseline: WatchlistComparableRecord[] = []): number {
  const previous = new Map(baseline.map(record => [record.domain, record]));
  return current.filter(record => record.scanDepth === 'deep' && (
    !webCollectionAllowsComparison('riskScore', record.webCollectionQuality, record.scanDepth)
    || (previous.has(record.domain) && !webCollectionAllowsComparison('riskScore', previous.get(record.domain)!.webCollectionQuality, previous.get(record.domain)!.scanDepth))
  )).length;
}

/** The same evidence for one member. A source that only one row records is unknown on the other, not a difference. */
function sameMemberEvidence(before: CompactWatchlistRecord, after: CompactWatchlistRecord): boolean {
  const sourced = recordsSources(before) && recordsSources(after);
  const evidence = ({ observedAt: _checked, observedAtBasis: _basis, registrationSource, registrationFieldSources, ...row }: CompactWatchlistRecord) =>
    JSON.stringify(sourced ? [row, registrationSource, registrationFieldSources] : row);
  return evidence(before) === evidence(after);
}

function recordsSources(row: RegistrationProvenance): boolean {
  return Boolean(row.registrationSource || row.registrationFieldSources);
}

/** The recorded registration values that would lose their known source if `after` took the place of `before`. */
function lostRegistrationSources(before: WatchlistComparableRecord, after: WatchlistComparableRecord | undefined): CompactRegistrationField[] {
  return COMPACT_REGISTRATION_FIELDS.filter(field => recordsValue(before[field]) && registrationFieldSource(before, field)
    && !(after && recordsValue(after[field]) && registrationFieldSource(after, field)));
}

export function losesRegistrationSource(before: WatchlistComparableRecord, after: WatchlistComparableRecord | undefined): boolean {
  return lostRegistrationSources(before, after).length > 0;
}

/** Keep each comparable recorded value, with its own source, that a newer copy of the list no longer has from a known source. */
export function retainRegistrationSources(
  recorded: WatchlistComparableRecord[], incoming: WatchlistComparableRecord[],
  priorResults: WatchlistComparableRecord[] = [], results: WatchlistComparableRecord[] = [],
): WatchlistComparableRecord[] {
  const byDomain = new Map(recorded.map(row => [row.domain, row]));
  const latest = new Map(priorResults.map(row => [row.domain, row]));
  const current = new Map(results.map(row => [row.domain, row]));
  return incoming.map(row => {
    const before = byDomain.get(row.domain);
    if (!before) return row;
    // Only the incoming check dates its own values. Its older fallback cannot
    // supersede a local value, even when the list or a different member is newer.
    const check = current.get(row.domain);
    const kept = COMPACT_REGISTRATION_FIELDS.filter(field =>
      registrationFieldSource(before, field) && isComparable(field, before[field], before)
      && !(check && registrationFieldSource(check, field) && replacesRecorded(field, row, check)
        && isComparable(field, check[field], check)));
    const retain = (primary: WatchlistComparableRecord) =>
      withRegistrationAlternates(primary, check, latest.get(row.domain), before, row);
    if (!kept.length) return retain(row);
    const { registrationSource: _source, registrationFieldSources: _fields, ...values } = row;
    const updated: WatchlistComparableRecord = { ...values, domain: row.domain };
    const suppliers: Partial<Record<CompactRegistrationField, RegistrationSupplier | null>> = {};
    for (const field of COMPACT_REGISTRATION_FIELDS) {
      const from: WatchlistComparableRecord = kept.includes(field) ? before : row;
      if (from === before) updated[field] = before[field];
      if (recordsValue(from[field])) suppliers[field] = registrationFieldSource(from, field);
    }
    return retain(Object.assign(updated, retainedRegistrationProvenance(suppliers)));
  });
}

/**
 * Order one member's submitted check against its own stored check. Another member's check never decides it. The time of the
 * run or save says nothing about when an undated row was observed, so it cannot place that row after a dated one. A stored
 * row without its own time cannot be ordered against a check at the list's latest recorded time.
 */
export function watchlistMemberOrder(
  before: CompactWatchlistRecord, after: CompactWatchlistRecord, checkedAt: string | null, latestListCheck: string | null,
): 'newer' | 'repeated' | 'older' | 'undated' | 'conflicting' | 'unrecorded' {
  const stored = before.observedAt ?? null, supplied = after.observedAt ?? null;
  if (stored !== null && supplied === null) return 'undated';
  if (stored !== null && supplied !== null && supplied < stored) return 'older';
  const time = supplied ?? checkedAt;
  if (time === null || time !== (stored ?? latestListCheck)) return 'newer';
  return sameMemberEvidence(before, after) ? 'repeated' : stored === null ? 'unrecorded' : 'conflicting';
}

export function latestWatchlistCheck(entry: Pick<WatchlistEntry, 'history'>): string | null {
  return entry.history.map(event => event.checkedAt).filter(time => time !== null).sort().at(-1) ?? null;
}

const MEMBER_ORDER_ERRORS = {
  older: 'This member already has a newer check. Run a new Lookup or save this observation to a separate watchlist.',
  undated: 'The observation time is unavailable. Rescan or save to a separate watchlist instead of replacing dated evidence.',
  conflicting: 'This member has different evidence at the same check time. Rescan before replacing its baseline.',
  unrecorded: 'This member has different evidence, its earlier check time was not recorded, and the watchlist already has a check at the same check time. Rescan before replacing its baseline.',
} as const;

/** Whether a list that keeps unordered members would keep its stored check of this member instead of the submitted one. */
export function keepsStoredMember(entry: unknown, submitted: unknown, checkedAt: string | null): boolean {
  const [row] = compactWatchlistResults([submitted], true);
  const previous = normalizeWatchlistEntry(entry);
  const before = row && previous.results.find(record => record.domain === row.domain);
  return Boolean(before && !['newer', 'repeated'].includes(watchlistMemberOrder(before, row, checkedAt, latestWatchlistCheck(previous))));
}

/**
 * Each submitted row keeps the observation time supplied with it, and the
 * latest of the accepted times dates the check. A run or save can end later
 * than its last observation, so its own time is used only for a check with an
 * undated row, and that row stays undated. A stored member that is kept
 * instead of the submitted one is not part of the check.
 *
 * @param {object | null} existingEntry
 * @param {object[]} results
 * @param {{ checkedAt?: string, mode?: string, ignoredDomains?: Set<string> }} [options]
 */
export function appendWatchlistScan(
  existingEntry: unknown,
  results: unknown,
  options: AppendWatchlistScanOptions = {},
) {
  const submitted = compactWatchlistResults(results, true);
  const fallback = options.checkedAt === undefined ? new Date().toISOString() : normalizeExplicitIsoTimestamp(options.checkedAt);
  const checkTime = (rows: readonly CompactWatchlistRecord[]) => {
    const observed = rows.map(row => row.observedAt).filter((time): time is string => Boolean(time)).sort();
    return observed.length > 0 && observed.length === rows.length ? observed.at(-1)! : fallback;
  };
  const submittedAt = checkTime(submitted);
  const mode: WatchlistScanMode = typeof options.mode === 'string' && ['fast', 'deep', 'saved'].includes(options.mode)
    ? options.mode as WatchlistScanMode
    : 'saved';
  const previous = existingEntry ? normalizeWatchlistEntry(existingEntry) : null;
  assertWatchlistEditable(previous);
  const prior = new Map(previous?.results.map(row => [row.domain, row]));
  const latest = previous && latestWatchlistCheck(previous);
  const repeated = new Set<string>();
  const retained = new Set<string>();
  const current = submitted.map((row): CompactWatchlistRecord => {
    const before = prior.get(row.domain);
    const order = before ? watchlistMemberOrder(before, row, submittedAt, latest) : 'newer';
    if (!before || order === 'newer') return row;
    if (order !== 'repeated') {
      if (options.unorderedMembers !== 'retain') throw new Error(MEMBER_ORDER_ERRORS[order]);
      retained.add(row.domain);
      return before;
    }
    repeated.add(row.domain);
    // One answer can be stored without its receipt marker, as earlier versions did. The marker then applies to both copies.
    const timed: CompactWatchlistRecord = before.observedAtBasis && row.observedAt ? { ...row, observedAtBasis: before.observedAtBasis } : row;
    // Repeating an export from before sources were kept must not remove the ones already recorded.
    return recordsSources(row) ? timed : { ...timed, ...readRegistrationProvenance(before) };
  });
  const accepted = current.filter(row => !retained.has(row.domain));
  const checkedAt = checkTime(accepted);
  const changes = previous
    ? diffWatchlistBaseline(previous.baseline, accepted, new Set([...repeated, ...options.ignoredDomains ?? []]), previous.results)
    : [];
  // Account for every accepted change here, before this event or an older one is clipped.
  const observed = new Map(accepted.map(row => [row.domain, row]));
  const outstanding = recordOutstandingChanges(previous ? watchlistOutstanding(previous) : emptyWatchlistOutstanding(checkedAt), {
    at: checkedAt, mode,
    changes: changes.map(waitingChange),
    checked: new Set(accepted.filter(row => !repeated.has(row.domain)).map(row => row.domain)),
    confirms: (domain, change) => checkWaitingValue(change, observed.get(domain)) === 'confirmed',
    contexts: watchlistReviewContexts(previous ?? {}),
  });
  const storedChanges = changes.slice(0, MAX_WATCHLIST_CHANGES_PER_EVENT);
  const event = {
    checkedAt,
    mode,
    resultCount: current.length,
    // A limited web check does not undo a conclusive registration answer.
    conclusiveCount: accepted.filter(record => hasString(CONCLUSIVE_AVAILABILITY, record.availability)).length,
    changeCount: changes.length,
    omittedChanges: Math.max(0, changes.length - storedChanges.length),
    webComparisonLimitedCount: limitedWebComparisonCount(accepted, previous?.baseline),
    changes: storedChanges,
  };
  // A check that adds nothing newer leaves the list's own check time and history as they were.
  const unchanged = previous && current.length > 0 && repeated.size + retained.size === current.length ? previous : null;
  const history = unchanged?.history ?? [...(previous?.history || []), event].slice(-MAX_WATCHLIST_HISTORY_EVENTS);
  // Members are checked at their own times, so an accepted check can be earlier than the list's latest one.
  const listTime = previous?.updatedAt ?? null;
  const updatedAt = unchanged || checkedAt && listTime && listTime > checkedAt ? listTime : checkedAt;
  const domainMetadata = normalizeWatchDomainMetadata(previous?.domainMetadata, current.map(record => record.domain));
  const members = new Set([...domainMetadata.map(row => row.domain), ...options.otherMembers ?? []]);
  return {
    entry: {
      updatedAt,
      results: current,
      baseline: mergeWatchlistBaseline(previous?.baseline || [], current, previous?.results),
      history,
      domainMetadata,
      outstanding: retainOutstandingMembers(outstanding, members, watchlistReviewContexts({ domainMetadata: previous?.domainMetadata ?? domainMetadata })),
    },
    changes,
    /** Members whose stored check was kept because the submitted one was not newer. */
    retainedMembers: retained.size,
  };
}

const OUTSTANDING_RULES: OutstandingRules = {
  value: normalizeStoredFieldValue,
  riskModel: scoreModel,
  knownField: field => Object.hasOwn(FIELD_LABELS, field),
};

/** The Brand contexts that review a domain separately. A list without them has one review. */
export function watchlistReviewContexts(entry: { domainMetadata?: readonly WatchDomainMetadata[] }): (domain: string) => readonly (string | null)[] {
  const contexts = new Map(entry.domainMetadata?.map(row => {
    // Every member starts with an empty context of its own. Beside a Brand it holds no separate decision to make.
    const used = row.contexts.filter(context => context.brandProfileId !== null || context.changedAt !== null || context.reason !== '');
    return [row.domain, (used.length ? used : row.contexts).map(context => context.brandProfileId)];
  }));
  return domain => contexts.get(domain) ?? [null];
}

/** The same change in the waiting record. What an earlier format did not record stays unknown there. */
const waitingChange = ({ domain, field, before, after, source, observedAt, riskModelVersion }: WatchlistChange): ObservedWatchlistChange =>
  ({ domain, field, before, after, source: source ?? null, at: observedAt ?? null, ...(riskModelVersion === undefined ? {} : { riskModelVersion }) });

/**
 * Changes awaiting review. A list saved before they were recorded can offer only what its bounded history still holds, so
 * its earlier coverage stays unknown.
 */
export function watchlistOutstanding(entry: Pick<WatchlistEntry, 'history' | 'outstanding' | 'results'> & { domainMetadata?: readonly WatchDomainMetadata[] }): WatchlistOutstanding {
  if (entry.outstanding) return entry.outstanding;
  // A clipped check names only some of its domains, so complete coverage starts after the last one.
  const clipped = entry.history.reduce((last, event, index) => event.omittedChanges > 0 || event.changeCount > event.changes.length ? index : last, -1);
  const from = entry.history.slice(clipped + 1).map(event => event.checkedAt).filter(time => time !== null).sort()[0] ?? null;
  const contexts = watchlistReviewContexts(entry);
  let outstanding = emptyWatchlistOutstanding(from, entry.history.length ? 'unknown' : 'known');
  for (const event of entry.history) {
    if (!event.changes.length) continue;
    outstanding = recordOutstandingChanges(outstanding, { at: event.checkedAt, mode: event.mode, checked: new Set(), confirms: () => false, contexts,
      changes: event.changes.map(waitingChange) });
  }
  outstanding = { ...outstanding, from };
  const members = new Set([...entry.results, ...entry.domainMetadata ?? []].map(row => row.domain));
  return retainOutstandingMembers(outstanding, members, contexts);
}

/** Keep detail longest for the changes that the history already marks as the most significant. */
export function outstandingWeight(member: OutstandingMember): number {
  const tones = member.changes.flatMap(change => outstandingSequence(change).steps.map(({ step, previous }) => classifyWatchlistChange(change.field, previous, step.value).tone));
  return tones.includes('danger') ? 2 : tones.includes('warn') ? 1 : 0;
}

export function watchlistFieldLabel(field: string): string {
  return FIELD_LABELS[field] || field;
}

/** The name of one recorded change. A score also names its risk model, because scores from two models do not follow each other. */
export function watchlistChangeLabel({ field, riskModelVersion }: Pick<WatchlistChange, 'field' | 'riskModelVersion'>): string {
  const label = watchlistFieldLabel(field);
  return field === 'riskScore' ? `${label} (${riskModelVersion === undefined ? 'model not recorded' : `model v${riskModelVersion}`})` : label;
}

export function formatWatchlistValue(field: string, value: unknown): string {
  if (field === 'availability') return (typeof value === 'string' ? AVAILABILITY_LABELS[value] : '') || String(value ?? 'None');
  if (field === 'activityStatus') return (typeof value === 'string' ? ACTIVITY_LABELS[value] : '') || String(value ?? 'None');
  if (Array.isArray(value)) return (field === 'httpSecurityHeaders' ? value.map(item => httpSecurityHeaderLabel(String(item))) : value).join(', ') || 'None';
  if (field === 'faviconHash') return value ? `${String(value).slice(0, 12)}…` : 'None';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value === null || value === undefined || value === '') return 'None';
  return String(value);
}

export function watchlistHistoryCategory(field: string): string | null {
  for (const category of WATCHLIST_HISTORY_CATEGORIES) {
    if (HISTORY_CATEGORY_FIELDS[category.key]?.has(field)) return category.key;
  }
  return null;
}

/**
 * Produces a bounded, deterministic domain list for the history focus control.
 * Current retained domains are prioritised before domains that appear only in
 * older change events, because the latter may have left the current watchlist.
 *
 * @param {object | null | undefined} entry
 */
export const watchlistHistoryDomains = (entry: unknown) => openedHistoryDomains(normalizeWatchlistHistory(entry));

/** The same choices for an entry that storage opened, which is already normalised. */
export function openedHistoryDomains(normalized: WatchlistEntry) {
  const current = new Set<string>();
  const historical = new Set<string>();
  for (const record of [...normalized.results, ...normalized.baseline]) {
    if (record?.domain) current.add(record.domain);
  }
  for (const metadata of normalized.domainMetadata) current.add(metadata.domain);
  for (const event of normalized.history) {
    for (const change of event.changes) {
      if (change.domain && !current.has(change.domain)) historical.add(change.domain);
    }
  }
  const domains = [...current].sort().concat([...historical].sort()).slice(0, MAX_WATCHLIST_HISTORY_DOMAIN_OPTIONS);
  return {
    domains,
    omittedDomains: Math.max(0, current.size + historical.size - domains.length),
  };
}

/** The rows and history of an entry. These views never show its waiting changes, which can be by far the largest part. */
export const normalizeWatchlistHistory = (entry: unknown): WatchlistEntry =>
  normalizeWatchlistEntry({ ...plainRecord(entry), outstanding: undefined });

/**
 * Builds a read-only view over one domain's retained watchlist changes. The
 * coverage window and scan modes describe the watchlist, not proof that the
 * selected domain was included in every retained check.
 *
 * @param {object | null | undefined} entry
 * @param {unknown} domain
 */
export const projectWatchlistDomainHistory = (entry: unknown, domain: unknown) =>
  normalizeDomain(domain) ? projectOpenedDomainHistory(normalizeWatchlistHistory(entry), domain) : null;

/** The same view of an entry that storage opened, which is already normalised. */
export function projectOpenedDomainHistory(normalized: WatchlistEntry, domain: unknown) {
  const normalizedDomain = normalizeDomain(domain);
  if (!normalizedDomain) return null;
  const events: WatchlistDomainHistoryEvent[] = [];
  const checkTimes = normalized.history.map(event => event.checkedAt).filter(time => time !== null).sort();
  let materialChangeCount = 0;
  let omittedChanges = 0;

  for (const event of normalized.history) {
    omittedChanges += event.omittedChanges;
    const matching = event.changes.filter((change) => change.domain === normalizedDomain);
    if (!matching.length) continue;
    materialChangeCount += matching.length;
    const groups: WatchlistHistoryGroup[] = [];
    for (const category of WATCHLIST_HISTORY_CATEGORIES) {
      const changes = matching.filter((change) => watchlistHistoryCategory(change.field) === category.key);
      if (changes.length) groups.push({ ...category, changes });
    }
    const uncategorized = matching.filter((change) => watchlistHistoryCategory(change.field) === null);
    if (uncategorized.length) groups.push({ key: 'other', label: 'Other', changes: uncategorized });
    events.push({ checkedAt: event.checkedAt, observedAt: matching[0]!.observedAt ?? null, mode: event.mode, groups });
  }

  return {
    domain: normalizedDomain,
    retainedWatchlistChecks: normalized.history.length,
    // Events keep the order they were recorded in, which is not always the order of their check times.
    watchlistFirstCheckedAt: normalized.history[0]?.checkedAt ? checkTimes[0]! : null,
    watchlistLastCheckedAt: normalized.history.at(-1)?.checkedAt ? checkTimes.at(-1)! : null,
    scanModes: ['saved', 'fast', 'deep'].filter((mode) => normalized.history.some((event) => event.mode === mode)),
    materialChangeCount,
    omittedChanges,
    events,
  };
}
