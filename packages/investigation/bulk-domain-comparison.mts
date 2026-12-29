import {
  MAX_BULK_NAMESERVERS,
  normalizeBulkSessionResult,
  retainedBulkDnsSourceState,
  retainedBulkTlsState,
  type BulkSessionDnsEvidence,
  type BulkSessionDnsRecordFamily,
  type BulkSessionResult,
  type BulkSessionSourceState,
} from '../workspace/bulk-session-model.mts';
import { compactRegistrationState, registrationFieldSource } from '../evidence/registration-nameservers.mts';
import { SORTED_JSON_V2, sha256ArtifactDigestV2 } from '../evidence/artifact-integrity.mts';
import { bulkTechnologyAllowsComparison, webCollectionAllowsComparison } from '../evidence/collection-quality.mts';
import { dnsAddressFamilyEvidence, dnsTimeWithheld, lookupMxObservation, readDnsQueryOutcome } from '../evidence/dns-query-outcome.mts';
import { MAX_LOOKUP_DNS_RECORDS_PER_TYPE } from '../analysis/lookup-network-evidence-bounds.mts';
import { BULK_REVIEW_STALE_AFTER_DAYS } from './bulk-review-policy.mts';
import {
  BULK_DOMAIN_COMPARISON_EXPORT_VERSION,
  BULK_DOMAIN_COMPARISON_SCHEMA,
  BULK_DOMAIN_COMPARISON_VERSION,
} from '../contracts/investigation-portability.mts';

export { BULK_DOMAIN_COMPARISON_EXPORT_VERSION, BULK_DOMAIN_COMPARISON_SCHEMA, BULK_DOMAIN_COMPARISON_VERSION };

export type BulkDomainComparisonState =
  | 'conflicting'
  | 'different'
  | 'equal'
  | 'missing'
  | 'not_recorded'
  | 'unavailable';
/** Display-only comparison focus shared by the Bulk view and the terminal diff review. It never changes a row or count. */
export type BulkDomainComparisonFocus = 'all' | 'differences' | 'unresolved';
export const BULK_DOMAIN_COMPARISON_FOCUSES: readonly BulkDomainComparisonFocus[] = Object.freeze(['all', 'differences', 'unresolved']);
// Each state maps to Differences, Unresolved or neither (equal); a new state must be classified.
const FOCUS_OF_STATE: Readonly<Record<BulkDomainComparisonState, Exclude<BulkDomainComparisonFocus, 'all'> | null>> = Object.freeze({
  equal: null, different: 'differences', conflicting: 'unresolved', missing: 'unresolved', not_recorded: 'unresolved', unavailable: 'unresolved',
});
export function bulkComparisonStateInFocus(state: BulkDomainComparisonState, focus: BulkDomainComparisonFocus): boolean {
  return focus === 'all' || FOCUS_OF_STATE[state] === focus;
}
/** Rows with conflicting, one-sided, unrecorded or unavailable evidence, from the comparison's own counts. */
export function unresolvedBulkComparisonCount(counts: Readonly<Record<BulkDomainComparisonState, number>>): number {
  return (Object.keys(FOCUS_OF_STATE) as BulkDomainComparisonState[]).reduce((total, state) => total + (FOCUS_OF_STATE[state] === 'unresolved' ? counts[state] : 0), 0);
}

export type BulkDomainComparisonCategory =
  | 'certificate'
  | 'dns'
  | 'identity'
  | 'infrastructure'
  | 'lifecycle'
  | 'mail'
  | 'registration'
  | 'source'
  | 'technology'
  | 'web';

export function bulkComparisonCategoryLabel(category: BulkDomainComparisonCategory): string {
  return category === 'dns' ? 'DNS' : category.charAt(0).toUpperCase() + category.slice(1);
}

export type BulkDomainComparisonSourceState = BulkSessionSourceState | 'not_recorded';

export type BulkDomainComparisonRow = Readonly<{
  id: string;
  category: BulkDomainComparisonCategory;
  label: string;
  left: string;
  right: string;
  state: BulkDomainComparisonState;
  method: string;
  source: string;
  leftSourceState: BulkDomainComparisonSourceState;
  rightSourceState: BulkDomainComparisonSourceState;
  observedAt: string | null;
  leftEvidenceHref: string;
  rightEvidenceHref: string;
  limitations: readonly string[];
}>;

export type BulkDomainComparison = Readonly<{
  version: 3;
  leftDomain: string;
  rightDomain: string;
  observedAt: string | null;
  freshness: Readonly<{
    state: 'current' | 'stale' | 'unknown';
    ageDays: number | null;
  }>;
  rows: readonly BulkDomainComparisonRow[];
  counts: Readonly<Record<BulkDomainComparisonState, number>>;
  limitations: readonly string[];
}>;

type ComparableValue = boolean | number | string | null | readonly string[];
type ComparisonOptions = Readonly<{
  allowSameDomain?: boolean;
  leftEvidenceHref?: unknown;
  now?: number;
  rightEvidenceHref?: unknown;
  scope?: Readonly<{ sameHostname: boolean; sameHomepage: boolean; selectedPage: boolean }>;
}>;
type ProjectionDetails = Readonly<{
  registrySource?: 'rdap' | 'whois';
  registrationAssessmentSource?: 'rdap' | 'whois' | 'dns' | null;
  /** Why a full Lookup's registration value cannot establish equality or a change. */
  registrationLimitations?: Readonly<Record<'registration' | 'registrar' | 'created' | 'expires' | 'dnssec', string | undefined>>;
  nameserversTruncated?: boolean;
  savedLookupDns?: Readonly<Record<string, unknown>>;
  savedMx?: ReturnType<typeof lookupMxObservation>;
  dnsQueryStates?: BulkDnsQueryStates | undefined;
}>;

type MailQuery = 'mx' | 'spf' | 'dmarc';
export type BulkDnsQueryStates = Readonly<Record<BulkSessionDnsRecordFamily | MailQuery, BulkDomainComparisonSourceState>>;

type EvidenceScope = 'registration' | 'hostname' | 'page' | 'coverage';
type Field = Readonly<{
  id: string;
  category: BulkDomainComparisonCategory;
  scope: EvidenceScope;
  label: string;
  value: ReturnType<typeof normalized>;
  display: string;
  method: string;
  source: string;
  sourceState: BulkDomainComparisonSourceState;
  limitation?: string;
  limitations: readonly string[];
}>;

function text(value: unknown, maximum = 500): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, maximum)
    : '';
}

function timestamp(value: unknown): string | null {
  const normalized = text(value, 64);
  return normalized && Number.isFinite(Date.parse(normalized))
    ? new Date(normalized).toISOString()
    : null;
}

function list(value: readonly string[]): string[] {
  return [...new Set(value.map((item) => text(item, 253).toLowerCase()).filter(Boolean))]
    .sort()
    .slice(0, 100);
}

function normalized(value: ComparableValue): string | number | boolean | null | string[] {
  if (typeof value === 'string') {
    const normalizedText = text(value).toLowerCase();
    return normalizedText && normalizedText !== '—' ? normalizedText : null;
  }
  if (typeof value === 'boolean' || typeof value === 'number' || value === null) return value;
  return list(value);
}

function display(value: ComparableValue): string {
  if (value === null) return 'Not observed';
  if (typeof value === 'string') {
    const displayText = text(value);
    return displayText && displayText !== '—' ? displayText : 'Not observed';
  }
  if (typeof value === 'boolean') return value ? 'Observed' : 'Not observed';
  if (typeof value === 'number') return String(value);
  const values = [...new Set(value.map((item) => item.length > 253 ? `${text(item, 252)}…` : text(item, 253)).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right))
    .slice(0, 100);
  return values.join(', ') || 'Not observed';
}

function sourceState(
  value: BulkSessionResult,
  sources: readonly string[],
): BulkDomainComparisonSourceState {
  if (sources.length === 0) {
    return value.sourceCoverage.length > 0 ? 'complete' : 'not_recorded';
  }
  for (const source of sources) {
    const observed = value.sourceCoverage.find((item) => item.source === source);
    if (observed) return observed.state;
  }
  return 'not_recorded';
}

function unavailableSource(state: BulkDomainComparisonSourceState): boolean {
  return ['error', 'partial', 'skipped', 'unavailable', 'unsupported'].includes(state);
}

function hasValue({ value }: Field): boolean {
  return value !== null && (!Array.isArray(value) || value.length > 0);
}

export function bulkComparisonFieldCanReconcile(field: Field): boolean {
  // A saved MX row carries an explicit negative query outcome, never
  // a default empty list. It can disagree with a complete positive set.
  const qualified = field.sourceState === 'complete' || (field.id === 'dns-mx' && field.sourceState === 'not_found');
  return !field.limitation && hasValue(field) && qualified
    && !(field.id === 'registration' && ['conflict', 'conflicting'].includes(String(field.value)));
}

/** Whether the source could not supply this value, as distinct from answering without one. */
export function bulkComparisonFieldUnavailable(field: Field): boolean {
  return Boolean(field.limitation) || !hasValue(field) && unavailableSource(field.sourceState);
}

function state(left: Field, right: Field, scoped: boolean): BulkDomainComparisonState {
  if (!scoped) return 'not_recorded';
  if (left.id === 'registration' && [left, right].some(({ value }) => value === 'conflict' || value === 'conflicting')) return 'conflicting';
  if (left.limitation || right.limitation) {
    return [left, right].some(field => field.limitation && field.scope === 'hostname' && field.sourceState === 'not_recorded')
      ? 'not_recorded' : 'unavailable';
  }
  if (['registrar', 'created', 'expires', 'nameservers', 'dnssec', 'certificate', 'tls-issuer', 'tls-spki'].includes(left.id)
    && [left, right].some(field => hasValue(field) && !bulkComparisonFieldCanReconcile(field))) {
    return [left, right].some(field => field.sourceState === 'not_recorded') ? 'not_recorded' : 'unavailable';
  }
  const leftMissing = !hasValue(left);
  const rightMissing = !hasValue(right);
  if (leftMissing || rightMissing) {
    if (
      (leftMissing && left.sourceState === 'not_recorded')
      || (rightMissing && right.sourceState === 'not_recorded')
    ) return 'not_recorded';
    if (
      (leftMissing && unavailableSource(left.sourceState))
      || (rightMissing && unavailableSource(right.sourceState))
    ) return 'unavailable';
    if (leftMissing && rightMissing) return 'unavailable';
    return 'missing';
  }
  return JSON.stringify(left.value) === JSON.stringify(right.value) ? 'equal' : 'different';
}

function evidenceHref(value: unknown): string {
  return typeof value === 'string' && /^#bulk-result-\d{1,4}$/u.test(value) ? value : '';
}

function row(
  left: Field, right: Field, observedAt: string | null, options: ComparisonOptions,
  profileContextsComparable: boolean, profileLimitations: readonly string[],
): BulkDomainComparisonRow {
  const page = left.scope === 'page';
  const scoped = !options.scope || (page ? options.scope.sameHomepage
    : left.scope !== 'hostname' || options.scope.sameHostname);
  const withholdProfile = left.id === 'official-assets' && !profileContextsComparable;
  const differentPublication = options.allowSameDomain && left.scope === 'registration' && left.source !== right.source;
  const comparedState = state(left, right, scoped);
  return {
    id: left.id,
    category: left.category,
    label: left.label,
    left: withholdProfile ? 'Not observed' : left.display,
    right: withholdProfile ? 'Not observed' : right.display,
    state: (withholdProfile || (differentPublication && comparedState !== 'conflicting')) && scoped ? 'unavailable' : comparedState,
    method: page && options.scope?.selectedPage ? 'Bounded website observation; one or both captures concern a selected URL rather than the homepage' : left.method,
    source: left.source === right.source ? left.source : `${left.source} / ${right.source}`,
    leftSourceState: withholdProfile ? 'unavailable' : left.sourceState,
    rightSourceState: withholdProfile ? 'unavailable' : right.sourceState,
    observedAt,
    leftEvidenceHref: evidenceHref(options.leftEvidenceHref),
    rightEvidenceHref: evidenceHref(options.rightEvidenceHref),
    limitations: [...new Set([
      ...(!scoped ? ['The retained collection hostname differs or a selected URL has no retained complete path/query identity. Retained values cannot establish change at the same target.'] : []),
      ...(differentPublication ? ['These values come from different registration publications and cannot establish change within one source.'] : []),
      ...[left.limitation, right.limitation].filter((item): item is string => Boolean(item)),
      ...left.limitations,
      ...(withholdProfile ? profileLimitations : []),
    ])].map(item => text(item, 320)).filter(Boolean).slice(0, 6),
  };
}

function sourceSummary(value: BulkSessionResult): string[] {
  return value.sourceCoverage
    .map((item) => `${item.source}:${item.state}`)
    .sort()
    .slice(0, 20);
}

function dnsValues(value: BulkSessionResult, type: keyof BulkSessionDnsEvidence['records']): string[] {
  if (!value.dns) return [];
  const records = value.dns.records[type];
  return type === 'caa'
    ? (records as Array<{ critical: number; tag: string; value: string }>)
      .map((item) => `${item.critical} ${item.tag} ${item.value}`)
    : records as string[];
}

function dnsFamilyState(diagnostic: unknown): BulkDomainComparisonSourceState {
  if (!diagnostic || typeof diagnostic !== 'object') return 'unavailable';
  const { status, complete, truncated, discarded } = diagnostic as Record<string, unknown>;
  if (readDnsQueryOutcome(diagnostic) === 'invalid_response') return 'error';
  if (complete === false || truncated === true || (typeof discarded === 'number' && discarded > 0)) return 'partial';
  if (status === 'success') return 'complete';
  if (status === 'not_found' && readDnsQueryOutcome(diagnostic)) return 'not_found';
  if (status === 'error' || status === 'skipped' || status === 'unsupported') return status;
  return 'unavailable';
}

function completeDnsFamily(state: BulkDomainComparisonSourceState): boolean {
  return state === 'complete' || state === 'not_found';
}

function dnsRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>> : undefined;
}

/** Reduce a fresh compact Lookup to per-query coverage before its DNS evidence is compacted again. */
export function projectBulkDnsQueryStates(
  availability: Readonly<Record<string, unknown>>,
  domain: string,
  incompleteRecords: ReadonlySet<BulkSessionDnsRecordFamily>,
  hostname: string | null = domain,
  mx = lookupMxObservation(availability, domain),
): BulkDnsQueryStates | undefined {
  const dns = dnsRecord(availability.dns);
  const diagnostics = dnsRecord(dns?.diagnostics);
  if (!diagnostics || dns?.source !== 'dns' || (dns.status !== 'success' && dns.status !== 'partial')) return undefined;
  // A settled query still needs the time of its collection. Without one, only the limited collection is left to report.
  if (dnsTimeWithheld(dns)) return undefined;
  if (!hostname || mx.hostname !== hostname) return undefined;
  const records = dnsRecord(dns.records);
  const qualified = (answer: ReturnType<typeof dnsAddressFamilyEvidence> | ReturnType<typeof lookupMxObservation>) => {
    const state = answer.state === 'success' ? 'complete' : answer.state === 'unknown' ? 'unavailable' : answer.state;
    return !answer.complete && completeDnsFamily(state) ? 'partial' : state;
  };
  const address = (family: 'a' | 'aaaa') => incompleteRecords.has(family)
    ? 'partial' : qualified(dnsAddressFamilyEvidence(dns, family));
  const other = (family: 'cname' | 'caa' | 'spf' | 'dmarc', mirror?: unknown): BulkDomainComparisonSourceState => {
    const diagnostic = diagnostics[family];
    const state = dnsFamilyState(diagnostic);
    const values = records?.[family];
    const outcome = readDnsQueryOutcome(diagnostic);
    // A clipped policy answer still supports presence only if it retained a record.
    if (state === 'partial' && mirror === true) return outcome === 'records' && Array.isArray(values) && values.length > 0
      && values.length <= MAX_LOOKUP_DNS_RECORDS_PER_TYPE ? 'partial' : 'unavailable';
    if (!completeDnsFamily(state)) return state;
    if (!outcome || !Array.isArray(values) || values.length > MAX_LOOKUP_DNS_RECORDS_PER_TYPE
      || (state === 'complete') !== (values.length > 0)
      || typeof mirror === 'boolean' && mirror !== (values.length > 0)) return 'unavailable';
    return (family === 'cname' || family === 'caa') && incompleteRecords.has(family) ? 'partial' : state;
  };
  return {
    a: address('a'), aaaa: address('aaaa'), cname: other('cname'), caa: other('caa'),
    mx: mx.conflicting ? 'error' : qualified(mx),
    spf: other('spf', availability.hasSpf), dmarc: other('dmarc', availability.hasDmarc),
  };
}

function freshness(
  observedAt: string | null,
  now: number,
): BulkDomainComparison['freshness'] {
  if (!observedAt || Date.parse(observedAt) > now) return { state: 'unknown', ageDays: null };
  const ageDays = Math.max(0, Math.floor((now - Date.parse(observedAt)) / 86_400_000));
  return {
    state: ageDays >= BULK_REVIEW_STALE_AFTER_DAYS ? 'stale' : 'current',
    ageDays,
  };
}

/** One bounded field projection for comparison and multi-observation review. */
export function projectBulkDomainComparison(raw: unknown, details: ProjectionDetails = {}) {
  let incompleteDnsRecords: ReadonlySet<BulkSessionDnsRecordFamily> = new Set();
  const result = normalizeBulkSessionResult(raw, undefined, retention => {
    incompleteDnsRecords = retention.incompleteRecords;
  });
  if (!result) return null;
  const { registrySource, savedLookupDns } = details;
  const nameserversTruncated = details.nameserversTruncated || result.nameservers.length >= MAX_BULK_NAMESERVERS;
  const dnsDiagnostics = dnsRecord(savedLookupDns?.diagnostics);
  // A full Lookup names the publication for every value. A compact row names its supplier, and any value that came
  // from another source, so each value is labelled and qualified by the source that supplied it.
  const publisher = (supplier: ReturnType<typeof registrationFieldSource>) => {
    const source = registrySource ?? supplier;
    return {
      source: source === 'rdap' ? 'Registry RDAP publication' : source === 'whois' ? 'WHOIS publication' : 'Registry and registrar evidence',
      state: registrySource ? sourceState(result, [registrySource]) : compactRegistrationState(result.sourceCoverage, supplier),
    };
  };
  const registry = publisher(result.registrationSource ?? null);
  const nameserverPublisher = publisher(registrationFieldSource(result, 'nameservers'));
  const dns = retainedBulkDnsSourceState(result);
  const http = sourceState(result, ['http']);
  const tls = retainedBulkTlsState(result);
  const profile = result.profileContext;
  const technology = result.comparisonEvidence?.technology;
  const compactTls = result.comparisonEvidence?.tls;
  const compactState = (state: NonNullable<typeof technology>['state'] | undefined): BulkDomainComparisonSourceState =>
    !state ? 'not_recorded' : state === 'success' ? 'complete' : state;
  const field = (
    id: string, category: BulkDomainComparisonCategory, scope: EvidenceScope, label: string,
    value: ComparableValue, method: string, source: string, collection: BulkDomainComparisonSourceState,
    limitations: readonly string[] = [], limitation?: string,
  ): Field => ({
    id, category, scope, label, value: normalized(value), display: display(value), method, source,
    sourceState: collection, limitations, ...(limitation ? { limitation } : {}),
  });
  const registration = (id: 'registrar' | 'created' | 'expires', label: string, value: ComparableValue, method: string, category: BulkDomainComparisonCategory = 'registration') => {
    const limitation = details.registrationLimitations?.[id];
    const { source, state } = publisher(registrationFieldSource(result, id === 'registrar' ? 'registrarName' : id === 'created' ? 'createdDate' : 'expiryDate'));
    const projected = field(id, category, 'registration', label, value, method, source, state, [], limitation);
    // Explain a withheld name or a context-only date without folding the explanation into the compared value.
    if (!limitation) return projected;
    if (projected.value === null) return { ...projected, display: limitation };
    return id === 'registrar' ? projected : { ...projected, display: `${projected.display} · ${limitation}` };
  };
  const collected = dns === 'complete' || dns === 'partial';
  const queryStates = collected ? details.dnsQueryStates : undefined;
  // A full Lookup must establish each query; aggregate success is only a
  // fallback for compact Bulk rows that never carried per-query diagnostics.
  const familyState = (family: keyof BulkDnsQueryStates) =>
    queryStates?.[family] ?? (savedLookupDns && collected ? 'unavailable' : dns);
  const incompleteDns = 'Incomplete or unknown DNS collection; retained values cannot establish a complete set or an absence.';
  const dnsSetField = (family: keyof BulkSessionDnsEvidence['records'], label: string) => {
    const values = dnsValues(result, family);
    // A full saved Lookup has the same address-family evidence as a browser
    // replay. Aggregate DNS success alone cannot qualify a retained A or AAAA set.
    const answer = collected && savedLookupDns && !dnsTimeWithheld(savedLookupDns) && (family === 'a' || family === 'aaaa')
      ? dnsAddressFamilyEvidence(savedLookupDns, family) : null;
    const reported = !answer ? familyState(family)
      : answer.state === 'success' ? 'complete' : answer.state === 'unknown' ? 'unavailable' : answer.state;
    const incomplete = incompleteDnsRecords.has(family)
      || readDnsQueryOutcome(dnsDiagnostics?.[family]) === 'records' && !values.length;
    const coverage = incomplete && completeDnsFamily(reported) ? 'partial' : reported;
    const complete = result.dns !== null && completeDnsFamily(coverage) && (answer?.complete ?? true)
      && (coverage !== 'not_found' || !values.length);
    const projected = field(`dns-${family}`, 'dns', 'hostname', label, values, 'Normalised exact retained DNS answer set',
      'DNS evidence', coverage, [], complete ? undefined : incompleteDns);
    // The bounded display may clip an opaque CAA value, but equality uses its whole retained text.
    return family === 'caa' ? { ...projected, value: [...new Set(values)].sort() } : projected;
  };
  const mailField = (id: string, family: MailQuery, label: string, value: boolean | null) => {
    const coverage = familyState(family);
    // A positive mail signal can survive clipping. Absence and Null MX require the whole answer.
    const complete = completeDnsFamily(coverage) && (coverage !== 'not_found' || value !== true);
    const present = value === true && queryStates?.[family] === 'partial' && id !== 'null-mx'
      && (!savedLookupDns || family !== 'mx' || details.savedMx?.values?.some(value => value !== '0 .'));
    return field(id, 'mail', 'hostname', label, value, 'Compact Deep DNS observation', 'DNS evidence', coverage, [],
      complete || present ? undefined : incompleteDns);
  };
  // Only full Lookup documents carry the preferences. Never infer them from a compact host list.
  const mx = details.savedMx;
  const mxField = () => {
    const coverage = queryStates?.mx ?? 'unavailable';
    const complete = mx?.complete && completeDnsFamily(coverage);
    const values = mx?.values;
    const answer = values?.length ? values : complete ? mx?.outcome ?? null : null;
    const projected = field('dns-mx', 'mail', 'hostname', 'MX priorities and exchanges', answer,
      'Exact canonical preference and exchange set or explicit negative answer', 'DNS evidence', coverage, [],
      complete ? undefined : mx?.conflicting ? 'MX records and their retained summaries disagree.' : incompleteDns);
    // A full exchange plus its priority may exceed the display limit for a bare hostname.
    return values?.length ? { ...projected, value: values, display: values.join(', ') } : projected;
  };
  const a = dnsSetField('a', 'A records');
  const aaaa = dnsSetField('aaaa', 'AAAA records');
  const addressSetComplete = !a.limitation && !aaaa.limitation
    && !result.relationship.sourceEvidence?.ip_address?.some(item => item.truncated);
  const pageField = (
    id: string, category: BulkDomainComparisonCategory, label: string, value: ComparableValue, method: string,
    qualityField: string, options: {
      limitations?: readonly string[]; source?: string; collection?: BulkDomainComparisonSourceState; truncated?: boolean;
    } = {},
  ) => field(id, category, 'page', label, value, method, options.source ?? 'HTTP and static page evidence',
    options.collection ?? http, options.limitations,
    !options.truncated && webCollectionAllowsComparison(qualityField, result.webCollectionQuality, result.scanDepth)
      ? undefined : 'Incomplete or unknown web collection; retained values are not comparable.');
  const assessmentSource = details.registrationAssessmentSource;
  const assessmentLabel = assessmentSource === 'dns' ? 'DNS delegation assessment'
    : assessmentSource ? `${assessmentSource.toUpperCase()} registration assessment` : 'Availability assessment';
  const fields = [
    field('registration', 'registration', 'registration', 'Registration', result.availability === 'for_sale' ? 'registered' : result.availability,
      'Authority-aware registration assessment, excluding website sale signals', assessmentLabel, sourceState(result, ['availability']), [],
      result.availability === 'unknown' || result.availability === 'error' ? 'Registration was not determined in this observation.'
        : assessmentSource === null ? 'The registration assessment source was not retained.'
        : assessmentSource === 'dns' && !['registered', 'for_sale'].includes(result.availability)
          ? 'DNS delegation alone cannot establish an authoritative registration status.' : details.registrationLimitations?.registration),
    registration('registrar', 'Registrar', result.registrar, 'Normalised registrar display identity'),
    registration('created', 'Created', result.createdDate, 'Source-reported lifecycle date', 'lifecycle'),
    registration('expires', 'Expires', result.expiryDate, 'Source-reported lifecycle date', 'lifecycle'),
    registrySource
      ? field('nameservers', 'registration', 'registration', 'Registry-published nameservers', result.nameservers,
        'Normalised retained publication set', nameserverPublisher.source, nameserversTruncated ? 'partial' : nameserverPublisher.state, [],
        nameserversTruncated ? 'A complete nameserver publication for this domain was not established.' : undefined)
      : field('nameservers', 'infrastructure', 'hostname', 'Reported nameservers', result.nameservers, 'Normalised retained set',
        ['rdap', 'whois'].includes(registrationFieldSource(result, 'nameservers') ?? '') ? nameserverPublisher.source : 'Registration or DNS evidence',
        nameserversTruncated ? 'partial' : nameserverPublisher.state),
    a,
    aaaa,
    dnsSetField('cname', 'CNAME records'),
    dnsSetField('caa', 'CAA records'),
    field('dnssec', 'registration', 'registration', 'DNSSEC publication', result.dnssec,
      'Published registry DNSSEC status, not a DNSSEC proof', registry.source, registry.state, [],
      result.dnssec?.toLowerCase() === 'unknown' ? 'No DNSSEC status was published.' : details.registrationLimitations?.dnssec),
    field('ip-addresses', 'infrastructure', 'hostname', 'Observed IP addresses', result.relationship.ipAddresses, 'Normalised exact set comparison',
      'DNS evidence', addressSetComplete ? 'complete' : dns, ['Shared hosting and CDNs are common and do not prove common control.'],
      addressSetComplete ? undefined : incompleteDns),
    field('tls-source', 'certificate', 'hostname', 'TLS collection', tls, 'Retained compact source-state comparison', 'TLS evidence', tls),
    field('certificate', 'certificate', 'hostname', 'Leaf certificate fingerprint', result.relationship.certificateFingerprint, 'Exact SHA-256 comparison', 'TLS evidence', tls, ['Multi-domain certificates and managed hosting are common.']),
    field('tls-issuer', 'certificate', 'hostname', 'TLS issuer label', compactTls?.issuerLabel ?? null, 'Normalised retained issuer-label comparison', 'TLS evidence', tls, ['Issuer labels are certificate metadata and do not establish common ownership or control.']),
    field('tls-spki', 'certificate', 'hostname', 'TLS public-key fingerprint', compactTls?.spkiSha256 ?? null, 'Exact SPKI SHA-256 comparison', 'TLS evidence', tls, ['Public-key reuse can be an investigative lead but does not establish ownership, intent, safety, or maliciousness.']),
    mailField('mail', 'mx', 'MX observed', result.hasMx),
    mailField('null-mx', 'mx', 'Null MX observed', result.hasNullMx),
    ...(mx ? [mxField()] : []),
    mailField('spf', 'spf', 'SPF observed', result.hasSpf),
    mailField('dmarc', 'dmarc', 'DMARC observed', result.hasDmarc),
    pageField('website', 'web', 'Website activity', result.activityStatus, 'Bounded homepage observation', 'activityStatus'),
    pageField('page-title', 'identity', 'Page title', result.pageTitle, 'Normalised bounded title equality', 'pageTitle'),
    pageField('favicon', 'identity', 'Favicon fingerprint', result.faviconHash, 'Exact SHA-256 comparison', 'faviconHash'),
    pageField('tracking', 'identity', 'Tracking identifiers', result.relationship.trackingIdentifiers, 'Normalised exact set comparison', 'trackingIdentifiers', {
      limitations: ['Shared identifiers are an investigative lead, not proof of ownership.'],
      truncated: result.relationship.sourceEvidence?.tracking_identifier?.some(item => item.truncated) ?? false,
    }),
    pageField('password-field', 'identity', 'Password field', result.hasPasswordField, 'Bounded static form observation', 'hasPasswordField'),
    pageField('phishing-language', 'identity', 'Phishing-language indicator', result.phishingLanguageMatch, 'Bounded explainable page-language signal', 'phishingLanguageMatch',
      { limitations: ['A wording match is a review lead, not proof of malicious intent.'] }),
    pageField('official-assets', 'identity', 'Official asset reuse', result.reusesOfficialAssets, 'Configured Brand Profile comparison',
      'reusesOfficialAssets', { source: 'Brand Profile comparison context', collection: profile.sourceState === 'ready' ? 'complete' : 'unavailable' }),
    field('technology', 'technology', 'page', 'Technology identifiers', technology?.ids ?? [],
      'Normalised exact set comparison of at most 12 curated identifiers', 'Bounded technology identifiers',
      compactState(technology?.state), ['An unmatched identifier is not evidence that a technology is absent. Shared technologies do not establish common ownership or control.'],
      technology && !bulkTechnologyAllowsComparison(technology, result.webCollectionQuality)
        ? 'Incomplete or truncated technology collection; retained identifiers are not comparable.' : undefined),
    field('source-health', 'source', 'coverage', 'Recorded source coverage', sourceSummary(result), 'Source-by-source compact state comparison',
      'Recorded source coverage', sourceState(result, []), ['A source-state difference can reflect collection conditions rather than a domain change.']),
  ];
  return { domain: result.domain, profile, fields };
}

type ProjectedBulkComparison = NonNullable<ReturnType<typeof projectBulkDomainComparison>>;

function sameBulkComparisonProfile(left: ProjectedBulkComparison['profile'], right: ProjectedBulkComparison['profile']): boolean {
  return left.sourceState === 'ready' && right.sourceState === 'ready'
    && left.activeProfileId === right.activeProfileId && left.profileUpdatedAt === right.profileUpdatedAt;
}

export function buildBulkDomainComparison(
  leftRaw: unknown,
  rightRaw: unknown,
  observedAtRaw: unknown = null,
  options: ComparisonOptions & Readonly<{ leftDnsQueryStates?: BulkDnsQueryStates | undefined; rightDnsQueryStates?: BulkDnsQueryStates | undefined }> = {},
): BulkDomainComparison | null {
  const left = projectBulkDomainComparison(leftRaw, { dnsQueryStates: options.leftDnsQueryStates });
  const right = projectBulkDomainComparison(rightRaw, { dnsQueryStates: options.rightDnsQueryStates });
  return left && right ? compareProjectedBulkDomains(left, right, observedAtRaw, options) : null;
}

export function compareProjectedBulkDomains(
  left: ProjectedBulkComparison,
  right: ProjectedBulkComparison,
  observedAtRaw: unknown,
  options: ComparisonOptions = {},
): BulkDomainComparison | null {
  if (left.domain === right.domain && !options.allowSameDomain) return null;
  const observedAt = timestamp(observedAtRaw);
  const profileContextsComparable = sameBulkComparisonProfile(left.profile, right.profile);
  const profileLimitations = [
    left.profile.limitation,
    right.profile.limitation,
    'Official-asset comparison is withheld unless both rows retain the same ready Brand Profile provenance.',
  ].filter(Boolean);
  // Both projections use the same bounded field order and vocabulary.
  const rows = left.fields.map((field, index) => row(field, right.fields[index]!, observedAt, options, profileContextsComparable, profileLimitations));
  const counts: Record<BulkDomainComparisonState, number> = {
    conflicting: 0,
    different: 0,
    equal: 0,
    missing: 0,
    not_recorded: 0,
    unavailable: 0,
  };
  for (const comparisonRow of rows) counts[comparisonRow.state] += 1;
  return {
    version: BULK_DOMAIN_COMPARISON_VERSION,
    leftDomain: left.domain,
    rightDomain: right.domain,
    observedAt,
    freshness: freshness(observedAt, options.now ?? Date.now()),
    rows,
    counts,
    limitations: options.allowSameDomain
      ? [
        'This compares normalised evidence already present in two saved observations for the same domain and makes no new request.',
        'Missing, unavailable, and differently collected evidence remain distinct from an observed difference.',
        'An observed difference can reflect changed collection conditions and does not by itself establish current state, ownership, intent, safety, or maliciousness.',
        ...(!profileContextsComparable ? ['Profile-derived identity comparison is unavailable because the saved Brand Profile contexts are not ready and identical.'] : []),
      ]
      : [
        'This compares compact settled evidence already present in Bulk and makes no new request.',
        'Missing, unavailable, and differently collected evidence remain distinct from an observed difference.',
        'Equality does not establish common ownership, infrastructure control, intent, safety, or maliciousness.',
        ...(!profileContextsComparable ? ['Profile-derived identity comparison is unavailable because the saved Brand Profile contexts are not ready and identical.'] : []),
      ],
  };
}

export async function buildBulkDomainComparisonExport(
  comparisonRaw: unknown,
  generatedAtRaw: unknown = new Date().toISOString(),
) {
  const comparison = comparisonRaw as BulkDomainComparison | null;
  if (!comparison || comparison.version !== BULK_DOMAIN_COMPARISON_VERSION) {
    throw new Error('Choose two settled domain results before exporting a comparison.');
  }
  const generatedAt = timestamp(generatedAtRaw) || new Date().toISOString();
  const unsigned = {
    schema: BULK_DOMAIN_COMPARISON_SCHEMA,
    version: BULK_DOMAIN_COMPARISON_EXPORT_VERSION,
    generatedAt,
    comparison,
  };
  const digestSha256 = await sha256ArtifactDigestV2(unsigned);
  const document = {
    ...unsigned,
    integrity: { algorithm: 'SHA-256' as const, canonicalization: SORTED_JSON_V2, digestSha256 },
  };
  return {
    document,
    content: `${JSON.stringify(document, null, 2)}\n`,
    filename: `whoisleuth-domain-comparison-${comparison.leftDomain}-and-${comparison.rightDomain}.json`,
  };
}
