import { MAX_LOOKUP_DNS_RECORDS_PER_TYPE } from '../analysis/lookup-network-evidence-bounds.mts';
import { addressValue, canonicalIpAddress } from '../contracts/ip-address.mts';
import { normalizeResolverMxRecord } from './domain-control-runtime.mts';
import { lookupObservationHostname } from './lookup-target.mts';
import { normalizeExplicitIsoTimestamp } from './observation.mts';

/** Fixed values retained in Observation v1's existing diagnostic detail slot. */
export const DNS_QUERY_OUTCOMES = Object.freeze({
  records: { status: 'success', label: 'Records returned' },
  empty_answer: { status: 'not_found', label: 'No records returned' },
  no_data: { status: 'not_found', label: 'No data for this record type (NODATA)' },
  name_not_found: { status: 'not_found', label: 'Name not found by resolver' },
  timeout: { status: 'error', label: 'DNS query timed out' },
  server_failure: { status: 'error', label: 'DNS server failed to answer (SERVFAIL)' },
  refused: { status: 'error', label: 'DNS query refused' },
  invalid_response: { status: 'error', label: 'DNS answer could not be read completely' },
  error: { status: 'error', label: 'DNS query failed' },
  skipped: { status: 'skipped', label: 'Not queried' },
} as const);
export type DnsQueryOutcome = keyof typeof DNS_QUERY_OUTCOMES;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

/**
 * Legacy not_found diagnostics do not identify which negative answer occurred. A status that claims an answer beside an
 * error or another known outcome contradicts itself, so it supports neither.
 */
export function readDnsQueryOutcome(value: unknown): DnsQueryOutcome | null {
  const diagnostic = record(value);
  const claimsAnswer = diagnostic.status === 'success' || diagnostic.status === 'not_found';
  if (claimsAnswer && diagnostic.error != null) return 'invalid_response';
  const detail = diagnostic.detail;
  if (typeof detail !== 'string' || !Object.hasOwn(DNS_QUERY_OUTCOMES, detail)) return null;
  const outcome = detail as DnsQueryOutcome;
  if (DNS_QUERY_OUTCOMES[outcome].status === diagnostic.status) return outcome;
  return claimsAnswer ? 'invalid_response' : null;
}

/** Use the query's own result even when the enclosing collection reports success. */
export function dnsQueryState(value: unknown) {
  const query = record(value);
  const outcome = readDnsQueryOutcome(query);
  if (outcome) return DNS_QUERY_OUTCOMES[outcome].status;
  return query.status === 'success' || query.status === 'not_found' || query.status === 'skipped' ? query.status : 'error';
}

/** A cut or partly discarded answer supports the values it returned, not a complete set or an absence. */
export function dnsAnswerLimited(value: unknown): boolean {
  const query = record(value);
  return query.complete === false || query.truncated === true || typeof query.discarded === 'number' && query.discarded > 0;
}

/**
 * Whether a query that claims an answer contradicts itself, or the records kept beside it. It then supports neither a
 * record nor an absence. A failed query and a cut answer do not claim a whole answer, so they have their own limits.
 * A diagnostic can be inspected alone. For a kept answer, null means that the set was omitted.
 */
export function dnsAnswerContradicted(value: unknown, records?: unknown): boolean {
  const { status } = record(value), outcome = readDnsQueryOutcome(value);
  if (status !== 'success' && status !== 'not_found') return false;
  if (outcome === 'invalid_response') return true;
  if (records === undefined) return false;
  return Array.isArray(records) && records.length > 0 ? status === 'not_found'
    : outcome === 'records' && !dnsAnswerLimited(value);
}

/** Whether the query itself settled, with all of its records or a negative answer. Only this can support an absence. */
export function dnsQueryAnswered(value: unknown, records?: unknown): boolean {
  const state = dnsQueryState(value);
  return (state === 'success' || state === 'not_found') && !dnsAnswerLimited(value) && !dnsAnswerContradicted(value, records);
}

/** A legacy aggregate can lack diagnostics, but must not contradict an explicit query limit. */
export function dnsQueryLimited(dns: unknown, family: string, answers: unknown = record(dns).records): boolean {
  const diagnostic = record(record(dns).diagnostics)[family];
  if (diagnostic == null) return false;
  const values = record(answers)[family];
  return !dnsQueryAnswered(diagnostic, values ?? null);
}

/** Compact consumers cannot recover per-query errors after they drop the diagnostics. */
export function compactDnsLimited(dns: unknown): boolean {
  return ['a', 'aaaa', 'cname', 'caa', 'ns', 'mx', 'spf', 'dmarc'].some(field => dnsQueryLimited(dns, field));
}

/**
 * A full Lookup keeps the outcome of a DNS collection apart from its refused time. Readers that take only the DNS
 * evidence need both, so a collection without an accepted time is not a complete one for them. The nameserver samples
 * and the inherited CAA policy have their own times, and neither can refuse or date the other answers.
 */
export function clockQualifiedDns(dns: unknown, clockIssues: unknown): Record<string, unknown> {
  const issues = record(clockIssues);
  const withheld = { observedAt: null, complete: false };
  let evidence = record(dns);
  for (const [issue, layer] of [['delegation', 'delegation'], ['caa', 'caaPolicy']] as const) {
    if (issues[issue] != null && evidence[layer] != null) evidence = { ...evidence, [layer]: { ...record(evidence[layer]), ...withheld } };
  }
  return issues.dns == null ? evidence : { ...evidence, ...withheld };
}

/** One state for the whole collection, for readers that take no separate completeness. */
export function dnsCollectionState(dns: unknown): unknown {
  const { status, complete, truncated } = record(dns);
  return status === 'success' && (complete === false || truncated === true || compactDnsLimited(dns)) ? 'partial' : status;
}

/**
 * An incomplete collection that states its time as null has no usable time, and its answers cannot be placed in order.
 * An older record that only omits the field is not the same, as with the registration sources.
 */
export function dnsTimeWithheld(dns: unknown): boolean {
  const { observedAt, complete } = record(dns);
  return observedAt === null && complete === false;
}

/** Reverse DNS is a collection of one query, so an answer that contradicts itself leaves the collection incomplete. */
export function qualifiedReverseDns(value: unknown): Record<string, unknown> {
  const reverseDns = record(value);
  return dnsAnswerContradicted(record(reverseDns.diagnostics).ptr, record(reverseDns.records).ptr)
    ? { ...reverseDns, complete: false } : reverseDns;
}

type MailFamily = 'mx' | 'spf' | 'dmarc';
export type MailFlag = 'hasMx' | 'hasNullMx' | 'hasSpf' | 'hasDmarc';

/**
 * What the kept MX records state, read once and bounded. One readable mail host settles both flags. Without one, a record
 * that cannot be read could be either a host or a null MX, so neither flag has support and the result is null.
 */
function mxRecordFlags(values: readonly unknown[]): Readonly<Partial<Record<MailFlag, boolean>>> | null {
  let unread = values.length > MAX_LOOKUP_DNS_RECORDS_PER_TYPE, preference: number | null = null;
  for (const value of values.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE)) {
    const mx = normalizeResolverMxRecord(value);
    if (!mx) unread = true;
    else if (mx.exchange !== '.') return { hasMx: true, hasNullMx: false };
    else preference = mx.priority;
  }
  return unread ? null : { hasMx: false, hasNullMx: values.length === 1 && preference === 0 };
}

/**
 * The mail flags that their own query cannot support: it contradicts itself or its records, its records cannot be read,
 * or it settled on a different value. A flag that was not recorded, and an older file without the query, are not judged.
 */
function contradictedMailFlags(dns: unknown, recorded: unknown): ReadonlySet<MailFlag> {
  const { diagnostics, records } = record(dns), flags = record(recorded), contradicted = new Set<MailFlag>();
  const read = (family: MailFamily, names: readonly MailFlag[], flagsOf: typeof mxRecordFlags) => {
    const query = record(diagnostics)[family], values = record(records)[family] ?? undefined;
    const stated = query != null && Array.isArray(values) ? flagsOf(values) : undefined;
    for (const name of names) {
      if (dnsAnswerContradicted(query, values) || typeof flags[name] === 'boolean'
        && (stated === null || stated !== undefined && dnsQueryAnswered(query) && flags[name] !== stated[name])) contradicted.add(name);
    }
  };
  read('mx', ['hasMx', 'hasNullMx'], mxRecordFlags);
  read('spf', ['hasSpf'], values => ({ hasSpf: values.length > 0 }));
  read('dmarc', ['hasDmarc'], values => ({ hasDmarc: values.length > 0 }));
  if (contradicted.has('hasMx')) contradicted.add('hasNullMx');
  return contradicted;
}

/**
 * Whether a saved score would leave mail out without a later comparison being able to tell why: the DNS time was refused,
 * or a mail answer contradicts itself or cannot be read. A query that only failed is not one of these.
 */
export function mailScoreWithheld(dns: unknown, recorded: unknown): boolean {
  const contradicted = contradictedMailFlags(dns, recorded);
  return dnsTimeWithheld(dns) || contradicted.has('hasMx') || contradicted.has('hasSpf') || contradicted.has('hasDmarc');
}

/**
 * The recorded mail flags, each qualified only by its own query. A limited query keeps an observed MX, SPF or DMARC
 * record, but cannot support its absence. A query that contradicts its records or its flag supports neither, and nor do
 * MX records that cannot be read. A null MX must be the only record, so it needs the whole MX answer.
 */
export function dnsMailFlags(dns: unknown, recorded: unknown) {
  const flags = record(recorded), undated = dnsTimeWithheld(dns), contradicted = contradictedMailFlags(dns, recorded);
  const limited = (family: MailFamily) => undated || dnsQueryLimited(dns, family);
  const flag = (value: unknown) => typeof value === 'boolean' ? value : null;
  const observed = (family: MailFamily, name: MailFlag) =>
    flags[name] === false && limited(family) || contradicted.has(name) ? null : flag(flags[name]);
  return {
    hasMx: observed('mx', 'hasMx'),
    hasNullMx: limited('mx') ? null : observed('mx', 'hasNullMx'),
    hasSpf: observed('spf', 'hasSpf'),
    hasDmarc: observed('dmarc', 'hasDmarc'),
  };
}

/** The same flags for a score or a saved record, which keeps no limit beside them and so cannot use an undated answer. */
export function datedDnsMailFlags(dns: unknown, recorded: unknown): ReturnType<typeof dnsMailFlags> {
  return dnsTimeWithheld(dns) ? { hasMx: null, hasNullMx: null, hasSpf: null, hasDmarc: null } : dnsMailFlags(dns, recorded);
}

export function dnsQueryFailureOutcome(code: unknown): DnsQueryOutcome {
  switch (code) {
    case 'ENODATA': return 'no_data';
    case 'ENOTFOUND': return 'name_not_found';
    case 'ETIMEOUT': return 'timeout';
    case 'ESERVFAIL': return 'server_failure';
    case 'EREFUSED': return 'refused';
    case 'EBADRESP': return 'invalid_response';
    default: return 'error';
  }
}

/** Canonical addresses of one family, bounded before parsing; anything of the other family or unparseable is dropped. */
function familyAddresses(dns: Record<string, unknown>, family: 'a' | 'aaaa') {
  const raw = record(dns.records)[family];
  const candidates = Array.isArray(raw) ? raw.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE) : [];
  const addresses = candidates.flatMap(value => {
    const address = canonicalIpAddress(value);
    return address && addressValue(address)?.family === (family === 'a' ? 4 : 6) ? [address] : [];
  });
  return { raw, candidates, addresses };
}

/** One family, one source state. Unrelated mail/delegation failures cannot erase it. */
export function dnsAddressFamilyEvidence(dnsValue: unknown, family: 'a' | 'aaaa') {
  const dns = record(dnsValue);
  const diagnostic = record(record(dns.diagnostics)[family]);
  const { raw, candidates, addresses } = familyAddresses(dns, family);
  const malformed = raw !== undefined && !Array.isArray(raw)
    || candidates.length !== addresses.length;
  const truncated = dnsAnswerLimited(diagnostic)
    || Array.isArray(raw) && raw.length > candidates.length;
  const outcome = readDnsQueryOutcome(diagnostic);
  const inconsistent = outcome === 'records' && !addresses.length
    || outcome !== null && outcome !== 'records' && addresses.length > 0;
  const complete = !malformed && !truncated && !inconsistent && Array.isArray(raw)
    && outcome !== null && DNS_QUERY_OUTCOMES[outcome].status !== 'error' && outcome !== 'skipped';
  const state = malformed || inconsistent ? 'error'
    : truncated ? 'partial'
      : outcome ? DNS_QUERY_OUTCOMES[outcome].status
        : diagnostic.status === 'error' ? 'error'
          : diagnostic.status === 'skipped' || dns.status === 'skipped' ? 'skipped' : 'unknown';
  const value = addresses.length ? [...new Set(addresses)].sort().join(' · ')
    : malformed || inconsistent ? DNS_QUERY_OUTCOMES.invalid_response.label
      : truncated ? 'DNS answer incomplete'
        : outcome ? DNS_QUERY_OUTCOMES[outcome].label
          : state === 'error' ? DNS_QUERY_OUTCOMES.error.label
            : state === 'skipped' ? DNS_QUERY_OUTCOMES.skipped.label
              : diagnostic.status === 'not_found' ? 'Negative DNS outcome not recorded' : null;
  return { outcome, value, state, complete, truncated } as const;
}

/**
 * One MX query, one source state. Values keep the resolver preference and use
 * '.' for the RFC 7505 root target; the negative outcome must be explicit.
 */
export function dnsMxEvidence(dnsValue: unknown) {
  const dns = record(dnsValue);
  const diagnostic = record(record(dns.diagnostics).mx);
  const raw = record(dns.records).mx;
  const candidates = Array.isArray(raw) ? raw.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE) : [];
  const parsed = candidates.map(value => normalizeResolverMxRecord(value));
  const records = parsed.flatMap(value => value ? [`${value.priority} ${value.exchange}`] : []);
  const malformed = raw !== undefined && !Array.isArray(raw) || parsed.some(value => value === null);
  const truncated = dnsAnswerLimited(diagnostic)
    || Array.isArray(raw) && raw.length > candidates.length;
  const outcome = readDnsQueryOutcome(diagnostic);
  const values = [...new Set(records)].sort(compareMxValues);
  const inconsistent = outcome === 'records' && !values.length
    || outcome !== null && outcome !== 'records' && values.length > 0
    || !validNullMxSet(values);
  const complete = !malformed && !truncated && !inconsistent && Array.isArray(raw)
    && outcome !== null && DNS_QUERY_OUTCOMES[outcome].status !== 'error' && outcome !== 'skipped';
  const state = malformed || inconsistent ? 'error'
    : truncated ? 'partial'
      : outcome ? DNS_QUERY_OUTCOMES[outcome].status
        : diagnostic.status === 'error' ? 'error'
          : diagnostic.status === 'skipped' || dns.status === 'skipped' ? 'skipped' : 'unknown';
  return { outcome, state, complete, truncated, records: malformed || inconsistent ? null : values } as const;
}

/** RFC 7505: a root exchange is meaningful only as the one record, with preference zero. */
export function validNullMxSet(values: readonly string[]): boolean {
  return !values.some(value => value === '.' || value.endsWith(' .'))
    || values.length === 1 && values[0] === '0 .';
}

/** Order canonical MX values by preference, then exchange; unspecified preferences sort last. */
export function compareMxValues(left: string, right: string): number {
  const parts = (value: string) => {
    const match = /^(\d{1,5}) (.+)$/u.exec(value);
    return match ? { priority: Number(match[1]), exchange: match[2]! } : { priority: Number.POSITIVE_INFINITY, exchange: value };
  };
  const a = parts(left), b = parts(right);
  if (a.priority !== b.priority) return a.priority < b.priority ? -1 : 1;
  return a.exchange < b.exchange ? -1 : a.exchange > b.exchange ? 1 : 0;
}

const MAX_MX_HOSTS = 32;

function eligibleDnsContainer(dns: Record<string, unknown>): boolean {
  return dns.source === 'dns' && (dns.status === 'success' || dns.status === 'partial');
}

/**
 * The exact observed hostname's resolver MX answer, with its derived mail fields cross-checked. The hostname is
 * withheld when the availability scope names a different registration domain.
 */
function scopedObservationHostname(availability: Record<string, unknown>, domain: string): string | null {
  return (availability.domain === undefined || availability.domain === domain)
    ? lookupObservationHostname({ domain: availability.domain ?? domain, observationHostname: availability.observationHostname }) : null;
}

export function lookupMxObservation(availabilityValue: unknown, domain: string) {
  const availability = record(availabilityValue);
  const dns = record(availability.dns);
  const hostname = scopedObservationHostname(availability, domain);
  const evidence = eligibleDnsContainer(dns) ? dnsMxEvidence(dns) : null;
  const values = evidence?.records ?? null;
  const exchanges = values ? values.map(value => value.slice(value.indexOf(' ') + 1)) : null;
  const real = exchanges?.filter(value => value !== '.') ?? null;
  const hasNullMx = values?.length === 1 && values[0] === '0 .';
  const expectedHosts = real && [...new Set(real)].sort().join(' ');
  // Optional mirrors may be omitted or unknown. A supplied, contradictory mirror is not evidence.
  const conflicting = Boolean(real && [dns, availability].some((mirror) => {
    const hosts = mirror.mxHosts;
    const derivedHosts = Array.isArray(hosts) && hosts.length <= MAX_MX_HOSTS
      ? hosts.map(value => typeof value === 'string' ? value.toLowerCase().replace(/\.$/u, '') : '') : null;
    return Array.isArray(hosts) && (!derivedHosts || [...new Set(derivedHosts)].sort().join(' ') !== expectedHosts)
      || typeof mirror.hasMx === 'boolean' && mirror.hasMx !== (real.length > 0)
      || typeof mirror.hasNullMx === 'boolean' && mirror.hasNullMx !== hasNullMx;
  }));
  return {
    hostname, source: dns.source === 'dns' ? 'dns' as const : null, observedAt: normalizeExplicitIsoTimestamp(dns.observedAt),
    outcome: evidence?.outcome ?? null, state: evidence?.state ?? (dns.status === 'skipped' ? 'skipped' : 'unknown'),
    complete: Boolean(evidence?.complete) && !conflicting, conflicting, values,
  };
}

export type LookupMxObservation = ReturnType<typeof lookupMxObservation>;

/** The mail flags that their own queries settle for this domain, whatever else limits the same DNS collection. */
export function settledMailFlags(availabilityValue: unknown, domain: string): MailFlag[] {
  const availability = record(availabilityValue), dns = record(availability.dns);
  const mx = lookupMxObservation(availability, domain);
  if (mx.hostname !== domain || !eligibleDnsContainer(dns) || dnsTimeWithheld(dns)) return [];
  const settled = (family: 'spf' | 'dmarc', flag: unknown) => {
    const values = record(dns.records)[family];
    return readDnsQueryOutcome(record(dns.diagnostics)[family]) !== null && !dnsQueryLimited(dns, family)
      && Array.isArray(values) && values.length <= MAX_LOOKUP_DNS_RECORDS_PER_TYPE && flag === (values.length > 0);
  };
  return [
    ...(mx.complete ? ['hasMx', 'hasNullMx'] as const : []),
    ...(settled('spf', availability.hasSpf) ? ['hasSpf'] as const : []),
    ...(settled('dmarc', availability.hasDmarc) ? ['hasDmarc'] as const : []),
  ];
}

/**
 * The exact observed hostname's resolver answer for one address family, kept separate from the other family. Values
 * are canonical addresses and are present only for a complete answer; a negative, failed, partial or missing answer
 * carries no values, so it can never stand for an observed absence in a claim comparison.
 */
export function lookupAddressObservation(availabilityValue: unknown, domain: string, family: 'a' | 'aaaa') {
  const availability = record(availabilityValue);
  const dns = record(availability.dns);
  const evidence = eligibleDnsContainer(dns) ? dnsAddressFamilyEvidence(dns, family) : null;
  const values = evidence?.complete ? [...new Set(familyAddresses(dns, family).addresses)].sort() : null;
  return {
    family, hostname: scopedObservationHostname(availability, domain), source: evidence ? 'dns' as const : null,
    observedAt: normalizeExplicitIsoTimestamp(dns.observedAt), outcome: evidence?.outcome ?? null, state: evidence?.state ?? 'unknown',
    complete: Boolean(evidence?.complete), values,
  };
}

export type LookupAddressObservation = ReturnType<typeof lookupAddressObservation>;

/** Only a record answer or explicit family NODATA can describe a service's address set. */
export function lookupServiceAddresses(availability: unknown, domain: string) {
  const a = lookupAddressObservation(availability, domain, 'a');
  const aaaa = lookupAddressObservation(availability, domain, 'aaaa');
  if (!a.hostname || a.hostname !== aaaa.hostname || a.observedAt !== aaaa.observedAt) return null;
  const values = (answer: LookupAddressObservation) => answer.complete
    && (answer.outcome === 'records' || answer.outcome === 'no_data') ? answer.values : null;
  return { hostname: a.hostname, observedAt: a.observedAt, a: values(a), aaaa: values(aaaa) };
}
