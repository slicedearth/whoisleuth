import { parseBoundedJsonObject } from '../analysis/bounded-json.mts';
import { DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA, DNS_CHANGE_REHEARSAL_VERSION } from '../contracts/analyst-interchange.mts';
import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { canonicalIpAddress } from '../contracts/ip-address.mts';
import { DNS_DELEGATION_SAMPLE_LIMITS } from '../contracts/lookup-evidence.mts';
import { canonicalDsRecord, canonicalMxRecord } from '../evidence/domain-control-runtime.mts';
import { compareMxValues, DNS_QUERY_OUTCOMES, dnsQueryAnswered, dnsQueryState, lookupMxObservation, validNullMxSet } from '../evidence/dns-query-outcome.mts';
import { lookupObservationHostname } from '../evidence/lookup-target.mts';
import { normalizeExplicitIsoTimestamp, qualifyObservationTime } from '../evidence/observation.mts';
import { publishedValueLimited, registrationSource } from '../evidence/registration-nameservers.mts';
import { rdapPublicationTime } from '../evidence/registry-dates.mts';
import { MAX_REHEARSAL_NAMESERVERS, MAX_REHEARSAL_RECORDS } from '../interchange/dns-change-rehearsal-bounds.mts';

export const MAX_DNS_CHANGE_PLAN_BYTES = 128 * 1024;
type Fields = Record<string, unknown>;
type RecordType = 'NS' | 'DS';
type Observation = Readonly<{ values: readonly string[] | null; observedAt: string | null; complete: boolean; unreachable?: true }>;
type AuthorityObservation = Observation & Readonly<{ address: string | null }>;
const record = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
const unobserved: Observation = Object.freeze({ values: null, observedAt: null, complete: false });

export function dnsChangeHostname(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254) return '';
  const name = value.toLowerCase().replace(/\.$/u, '');
  return isValidAsciiHostname(name) ? name : '';
}

function records(value: unknown, normalise: (item: unknown) => string, maximum: number) {
  if (!Array.isArray(value) || value.length > maximum) return null;
  const values = value.map(normalise);
  return values.every(Boolean) ? [...new Set(values)].sort() : null;
}

function intendedMxValue(value: unknown): string {
  try {
    return typeof value === 'string' ? canonicalMxRecord(value) : '';
  } catch (error) {
    if (error instanceof TypeError) return '';
    throw error;
  }
}

export function readDnsChangePlan(raw: string) {
  return readDnsChangePlanInputs(raw).plan;
}

/** Migration checks also validate extra fields on the original before/after sections. */
export function readDnsChangePlanInputs(raw: string) {
  const plan = parseBoundedJsonObject(raw, {
    label: 'DNS change rehearsal', maximumBytes: MAX_DNS_CHANGE_PLAN_BYTES,
    limits: { maximumDepth: 10, maximumContainerItems: 256 },
  });
  if (plan.schema !== DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA || plan.schemaVersion !== DNS_CHANGE_REHEARSAL_VERSION) {
    throw new TypeError('Select a supported DNS change rehearsal export.');
  }
  const domain = dnsChangeHostname(plan.domain), generatedAt = normalizeExplicitIsoTimestamp(plan.generatedAt);
  const before = record(plan.observed), proposed = record(plan.analystProposed);
  const recursiveNs = records(before.nameservers, dnsChangeHostname, MAX_REHEARSAL_NAMESERVERS);
  const registryNs = records(before.registryNameservers, dnsChangeHostname, MAX_REHEARSAL_NAMESERVERS);
  const registryDs = records(before.ds, canonicalDsRecord, MAX_REHEARSAL_RECORDS);
  const plannedNs = records(proposed.nameservers, dnsChangeHostname, MAX_REHEARSAL_NAMESERVERS);
  const plannedDs = records(proposed.ds, canonicalDsRecord, MAX_REHEARSAL_RECORDS);
  const findings = Array.isArray(plan.findings) ? plan.findings.map(record) : [];
  const intended = findings.filter(item => item.id === 'intended_input');
  if (!domain.includes('.') || domain !== plan.domain || !generatedAt || typeof before.complete !== 'boolean'
    || !recursiveNs || !registryNs || !registryDs || !plannedNs?.length || !plannedDs
    || intended.length !== 1 || intended[0]!.state !== 'ready') {
    throw new TypeError('Use a rehearsal with a valid target, time and complete intended inputs.');
  }
  const dnssec = proposed.dnssecChange;
  if (dnssec !== 'unchanged' && dnssec !== 'enable' && dnssec !== 'rotate' && dnssec !== 'disable'
    || dnssec === 'disable' && plannedDs.length) {
    throw new TypeError('The rehearsal has inconsistent DNSSEC intent.');
  }
  // MX intent is optional for NS/DS verification; an unreadable set only withholds the MX check.
  const intendedMx = proposed.mx === undefined ? [] : records(proposed.mx, intendedMxValue, MAX_REHEARSAL_RECORDS);
  return {
    plan: {
      domain,
      generatedAt,
      baselineComplete: before.complete,
      recursiveNs,
      registryNs,
      registryDs,
      plannedNs,
      plannedDs: plannedDs.length || dnssec === 'disable' ? plannedDs : null,
      dsRequested: plannedDs.length > 0 || dnssec !== 'unchanged',
      intendedMx: intendedMx && validNullMxSet(intendedMx) ? intendedMx.sort(compareMxValues) : null,
    },
    before,
    proposed,
    blocked: findings.some(item => item.state === 'blocked'),
  };
}

/** Project only the source-scoped records retained by an already validated Lookup. */
export function projectDnsChangeObservation(input: Readonly<{
  domain: unknown; availability: unknown; rdap: unknown; rdapDiagnostic: unknown; exportedAt?: string;
}>) {
  const domain = dnsChangeHostname(input.domain);
  if (!domain.includes('.') || domain !== input.domain) return null;
  function observation(values: string[] | null, time: unknown, complete: boolean): Observation {
    const clock = qualifyObservationTime(time, input.exportedAt ?? time);
    return { values, observedAt: clock.observedAt, complete: values !== null && complete && clock.timeStatus !== 'rejected' };
  }
  const availability = record(input.availability), dns = record(availability.dns);
  const delegation = record(dns.delegation);
  const rdap = record(input.rdap), diagnostic = record(input.rdapDiagnostic), registry = record(rdap.parsed);
  const registrySource = registrationSource(diagnostic, rdap);
  const rdapInScope = dnsChangeHostname(registry.domain) === domain && registrySource.state === 'success' && (rdap.status === undefined || rdap.status === 'success');
  const registryAt = rdapPublicationTime(rdap, diagnostic, input.exportedAt);
  const registryComplete = (field: 'nameservers' | 'dsData') => registryAt !== '' && registrySource.complete !== false
    && registry[`${field}Truncated`] === false && !publishedValueLimited(registry, field);
  const registryNs = rdapInScope ? records(registry.nameservers, dnsChangeHostname, 200) : null;
  const registryDs = rdapInScope ? records(registry.dsData, canonicalDsRecord, 50) : null;
  const recursiveInScope = (availability.domain === undefined || availability.domain === domain)
    && lookupObservationHostname({ domain: availability.domain ?? domain, observationHostname: availability.observationHostname }) === domain;
  const nsQuery = record(record(dns.diagnostics).ns);
  const recursiveNs = recursiveInScope && dns.source === 'dns' ? records(record(dns.records).ns, dnsChangeHostname, 32) : null;
  const authorityRows = delegation.delegationHealthVersion === 1 && delegation.domain === domain && delegation.source === 'dns_delegation'
    && Array.isArray(delegation.authorities) && delegation.authorities.length <= DNS_DELEGATION_SAMPLE_LIMITS.nameservers ? delegation.authorities : [];
  const sampled = new Map<string, readonly AuthorityObservation[]>();
  for (const value of authorityRows) {
    const source = record(value);
    const server = dnsChangeHostname(source.nameserver);
    if (!server) continue;
    if (sampled.has(server)) { sampled.set(server, []); continue; }
    const attempts = Array.isArray(source.attempts) && source.attempts.length <= DNS_DELEGATION_SAMPLE_LIMITS.addressesPerNameserver ? source.attempts : [];
    sampled.set(server, attempts.map(value => {
      const attempt = record(value);
      const values = records(attempt.nameservers, dnsChangeHostname, 16);
      // The collector caps this set without a per-attempt truncation marker.
      return {
        ...observation(values, delegation.observedAt, attempt.state === 'success' && Boolean(values?.length && values.length < 16)),
        address: canonicalIpAddress(attempt.address),
        ...(attempt.state === 'unreachable' ? { unreachable: true as const } : {}),
      };
    }));
  }
  const mx = lookupMxObservation(availability, domain);
  const mxTime = qualifyObservationTime(mx.observedAt, input.exportedAt ?? mx.observedAt);
  return {
    domain, exportedAt: input.exportedAt ?? null,
    mx: mxTime.timeStatus === 'rejected' ? { ...mx, observedAt: null, complete: false } : mx,
    registryNs: observation(registryNs, registryAt, registryComplete('nameservers') && Boolean(registryNs?.length)),
    registryDs: observation(registryDs, registryAt, registryComplete('dsData') && registryDs !== null
      && (registryDs.length > 0 ? registry.delegationSigned !== false : registry.delegationSigned === false)),
    recursiveNs: observation(recursiveNs, dns.observedAt, (dns.status === 'success' || dns.status === 'partial')
      && dnsQueryState(nsQuery) === 'success' && dnsQueryAnswered(nsQuery) && nsQuery.truncated === false && nsQuery.discarded === 0
      && Boolean(recursiveNs?.length)),
    authorities: [...sampled.entries()],
  };
}

/** Project a saved Lookup that has already passed the saved Lookup reader; other target classes have no projection. */
export function projectSavedLookupDnsChangeObservation(lookup: Readonly<{
  type: unknown; registrableDomain?: unknown; availability?: unknown; rdap?: unknown;
  diagnostics: Readonly<{ rdap?: unknown }>; generatedAt: string;
}>) {
  return lookup.type === 'domain' ? projectDnsChangeObservation({
    domain: lookup.registrableDomain, availability: lookup.availability, rdap: lookup.rdap,
    rdapDiagnostic: lookup.diagnostics.rdap, exportedAt: lookup.generatedAt,
  }) : null;
}

export type DnsChangeObservation = NonNullable<ReturnType<typeof projectDnsChangeObservation>>;
/** The NS and DS fields a recheck review reads; the MX observation is read only by the separate MX check. */
export type DnsChangeRecheckObservation = Omit<DnsChangeObservation, 'mx'>;
export type DnsChangeRowState = 'matches' | 'differs' | 'not_verified' | 'not_planned';
export const DNS_CHANGE_ROW_LABELS: Readonly<Record<DnsChangeRowState, string>> = Object.freeze({
  matches: 'Matches plan', differs: 'Differs from plan', not_verified: 'Not verified', not_planned: 'Not planned',
});

export type DnsChangeRecheck = Readonly<{
  source: string; record: RecordType; address: string | null;
  reason: 'no_sample' | 'unreachable' | 'differs' | 'not_verified';
  observed: readonly string[] | null; detail: string;
}>;

/** Describe the blockers from the same rows that decide the strict result. */
export function reviewDnsChange(plan: ReturnType<typeof readDnsChangePlan>, later: DnsChangeRecheckObservation,
  nsTarget: 'planned' | 'previous' = 'planned') {
  if (plan.domain !== later.domain) throw new TypeError('The rehearsal and later Lookup must cover the same registration domain.');
  const planTime = Date.parse(plan.generatedAt), exportedAt = later.exportedAt ? Date.parse(later.exportedAt) : null;
  const rechecks: DnsChangeRecheck[] = [];
  /** The sampled address behind each row, in row order; a presentation aid only, never part of the report. */
  const rowAddresses: (string | null)[] = [];
  function row(source: string, record: RecordType, before: readonly string[] | null,
    planned: readonly string[] | null, observed: Observation, required = true, note = '',
    authority?: Readonly<{ address: string | null; hasSample: boolean }>) {
    const time = observed.observedAt ? Date.parse(observed.observedAt) : null;
    let state: DnsChangeRowState = 'not_verified';
    let detail = note;
    if (!planned && !required && !note) state = 'not_planned';
    else if (!detail && !planned) detail = record === 'NS'
      ? 'The rehearsal did not retain this source’s previous nameservers.'
      : 'The rehearsal does not specify an intended DS set.';
    else if (!detail && !observed.complete) detail = observed.unreachable
      ? 'The sampled address was unreachable. No comparable answer was obtained, even if another address matched.'
      : 'Complete comparable records were not retained.';
    else if (!detail && (time === null || time <= planTime || (exportedAt !== null && time > exportedAt))) {
      detail = 'A source observation after the rehearsal was not established.';
    } else if (!detail && planned && observed.values) {
      state = planned.length === observed.values.length && planned.every((value, index) => value === observed.values?.[index])
        ? 'matches' : 'differs';
    }
    if (required && state !== 'matches') rechecks.push({
      source, record, address: authority?.address ?? null,
      reason: state === 'differs' ? 'differs' : authority && !authority.hasSample ? 'no_sample' : observed.unreachable ? 'unreachable' : 'not_verified',
      observed: state === 'differs' ? observed.values : null, detail,
    });
    rowAddresses.push(authority?.address ?? null);
    return { source, record, before, planned, observed: observed.values, observedAt: observed.observedAt, state, required, detail };
  }
  const baseline = (values: readonly string[]) => values.length ? values : null;
  const registry = baseline(plan.registryNs);
  const recursive = baseline(plan.recursiveNs);
  const rollback = nsTarget === 'previous';
  // The rehearsal records no per-server answer. There is a common rollback
  // target for direct samples only if both retained sets agree.
  const previousDirect = registry && recursive && registry.join(' ') === recursive.join(' ') ? registry : null;
  const direct = rollback ? previousDirect : plan.plannedNs;
  const rows = [
    row('Registry RDAP publication', 'NS', registry, rollback ? registry : plan.plannedNs, later.registryNs),
    row('Registry RDAP publication', 'DS', baseline(plan.registryDs), plan.plannedDs, later.registryDs, plan.dsRequested),
    row('Recursive resolver', 'NS', recursive, rollback ? recursive : plan.plannedNs, later.recursiveNs),
  ];
  const authorities = new Map(later.authorities);
  const { nameservers: authorityLimit, addressesPerNameserver: addressLimit } = DNS_DELEGATION_SAMPLE_LIMITS;
  for (const server of new Set([...plan.plannedNs, ...authorities.keys()])) {
    const attempts = authorities.get(server) ?? [];
    const required = plan.plannedNs.includes(server);
    const missingSample = attempts.length ? '' : required && plan.plannedNs.length > authorityLimit
      ? `No direct sample was retained for this nameserver. One Deep Lookup can sample at most ${authorityLimit} nameservers.`
      : 'No direct sample was retained for this nameserver.';
    for (const [index, attempt] of (attempts.length ? attempts : [unobserved]).entries()) {
      rows.push(row(`Direct nameserver · ${server}${attempts.length > 1 ? ` · sample ${index + 1}` : ''}`, 'NS', null, direct, attempt, required,
        direct ? missingSample : 'The registry and resolver did not establish a common previous nameserver set.',
        { address: attempts[index]?.address ?? null, hasSample: attempts.length > 0 }));
    }
  }
  rows.push(row('Direct parent referral', 'NS', null, direct, unobserved, false, 'Ordinary Lookup does not query parent servers directly.'));
  if (plan.dsRequested) rows.push(
    row('Direct parent publication', 'DS', null, plan.plannedDs, unobserved, false, 'Ordinary Lookup does not query parent servers directly.'),
    row('Recursive resolver', 'DS', null, plan.plannedDs, unobserved, false, 'Ordinary Lookup does not retain a recursive DS answer.'),
  );
  const gate = { pass: rows.filter(item => item.required).every(item => item.state === 'matches') };
  const verification = {
    domain: plan.domain, planGeneratedAt: plan.generatedAt, baselineComplete: plan.baselineComplete, rows, gate,
    limitations: [
      'A match concerns these supplied observations only. It does not establish global propagation or validate a DNSSEC chain.',
      'Strict review requires the registry and recursive NS observations, at least one direct sample for each intended nameserver and every retained sample for them to match, plus registry DS if planned. Direct parent evidence and recursive DS are not required.',
      `A Deep Lookup samples at most ${authorityLimit} nameservers and ${addressLimit} addresses per server. A plan with more nameservers cannot pass with one Lookup. Another matching answer does not verify an unsampled nameserver or an unreachable sampled address.`,
      'A difference can reflect timing, cache state or collection scope. Missing evidence is not an empty DNS answer.',
      'Before values describe only what was retained in the rehearsal; their original source coverage is not rechecked.',
    ],
  };
  return { verification, rechecks, rowAddresses };
}

/** Preserve the command's versioned report; rechecks are a local presentation. */
export function verifyDnsChange(plan: ReturnType<typeof readDnsChangePlan>, later: DnsChangeRecheckObservation) {
  return reviewDnsChange(plan, later).verification;
}

export type DnsChangeVerification = ReturnType<typeof verifyDnsChange>;

export type DnsChangeMxState = 'matches' | 'differs' | 'not_verified';
export type DnsChangeMxPairState = 'matches' | 'priority_differs' | 'missing' | 'unexpected';
export const DNS_CHANGE_MX_LABELS: Readonly<Record<DnsChangeMxState, string>> = Object.freeze({
  matches: 'Matches intended MX', differs: 'Differs from intended MX', not_verified: 'Not verified',
});
export const DNS_CHANGE_MX_PAIR_LABELS: Readonly<Record<DnsChangeMxPairState, string>> = Object.freeze({
  matches: 'Matches', priority_differs: 'Priority differs', missing: 'Not observed', unexpected: 'Not intended',
});

function mxParts(value: string) {
  const match = /^(\d{1,5}) (.+)$/u.exec(value);
  return match ? { priority: Number(match[1]), exchange: match[2]! } : { priority: null, exchange: value };
}

/** Pair intended and observed exchanges; an intended value without a preference compares the exchange only. */
function pairMx(intended: readonly string[], observed: readonly string[]) {
  const exchanges = new Map<string, { intended: number[]; unspecified: boolean; observed: number[] }>();
  const entry = (exchange: string) => exchanges.get(exchange)
    ?? exchanges.set(exchange, { intended: [], unspecified: false, observed: [] }).get(exchange)!;
  for (const value of intended) {
    const { priority, exchange } = mxParts(value);
    if (priority === null) entry(exchange).unspecified = true;
    else entry(exchange).intended.push(priority);
  }
  for (const value of observed) {
    const { priority, exchange } = mxParts(value);
    if (priority !== null) entry(exchange).observed.push(priority);
  }
  return [...exchanges.entries()].map(([exchange, item]) => {
    const intendedPresent = item.unspecified || item.intended.length > 0;
    const state: DnsChangeMxPairState = !item.observed.length ? 'missing' : !intendedPresent ? 'unexpected'
      : item.intended.every(priority => item.observed.includes(priority))
        && (item.unspecified || item.observed.every(priority => item.intended.includes(priority))) ? 'matches' : 'priority_differs';
    return { exchange, intendedPriorities: item.intended.sort((a, b) => a - b), intendedPriorityUnspecified: item.unspecified,
      observedPriorities: item.observed.sort((a, b) => a - b), state };
  }).sort((left, right) => {
    const rank = (pair: typeof left) => Math.min(...pair.intendedPriorities, ...pair.observedPriorities, Number.POSITIVE_INFINITY);
    return rank(left) - rank(right) || (left.exchange < right.exchange ? -1 : left.exchange > right.exchange ? 1 : 0);
  });
}

/**
 * Compare the resolver answer for the rehearsal hostname, independently of NS/DS.
 * `required` adds an exit-status gate without changing the comparison or its reason.
 */
export function reviewDnsChangeMx(plan: ReturnType<typeof readDnsChangePlan>, later: DnsChangeObservation, options: Readonly<{ required?: boolean; rollbackToNoData?: boolean }> = {}) {
  if (plan.domain !== later.domain) throw new TypeError('The rehearsal and later Lookup must cover the same registration domain.');
  const mx = later.mx;
  const planTime = Date.parse(plan.generatedAt), exportedAt = later.exportedAt ? Date.parse(later.exportedAt) : null;
  const time = mx.observedAt ? Date.parse(mx.observedAt) : null;
  const rightHost = mx.hostname === plan.domain;
  let detail = '';
  if (plan.intendedMx === null) detail = 'The rehearsal intended MX values could not be read, so no comparison was made.';
  else if (!plan.intendedMx.length && !options.rollbackToNoData) detail = 'The rehearsal does not specify an intended MX set. An empty field is not a request to remove MX records.';
  else if (options.rollbackToNoData && mx.outcome !== 'no_data' && mx.outcome !== 'records') detail = 'The later MX answer must contain records or an explicit no-data response.';
  else if (!rightHost) detail = `The later Lookup observed ${mx.hostname ?? 'a hostname that was not retained'}, not ${plan.domain}. Evidence for another hostname cannot verify this MX set.`;
  else if (!mx.source) detail = 'No resolver MX observation was retained.';
  else if (mx.conflicting) detail = 'The retained MX answer and its derived mail fields disagree, so neither establishes the observed set.';
  else if (!mx.complete) detail = mx.state === 'partial' ? 'The MX answer was truncated or partly discarded. A retained subset cannot establish a match or a removal.'
    : mx.state === 'error' ? 'The MX query failed or its answer could not be read completely.'
      : mx.state === 'skipped' ? 'MX was not queried in the later Lookup.'
        : 'The MX outcome was not recorded completely, so neither an answer nor an absence is established.';
  else if (time === null || time <= planTime || (exportedAt !== null && time > exportedAt)) detail = 'A resolver observation after the rehearsal was not established.';
  const comparable = !detail && plan.intendedMx !== null && mx.values !== null;
  const pairs = comparable ? pairMx(plan.intendedMx!, mx.values!) : [];
  const state: DnsChangeMxState = !comparable ? 'not_verified' : pairs.every(pair => pair.state === 'matches') ? 'matches' : 'differs';
  return {
    check: 'mx' as const, hostname: plan.domain, observedHostname: mx.hostname, source: 'Recursive resolver',
    planGeneratedAt: plan.generatedAt, observedAt: mx.observedAt,
    intended: plan.intendedMx,
    observed: comparable ? mx.values : null,
    observedOutcome: comparable && mx.outcome ? DNS_QUERY_OUTCOMES[mx.outcome].label : null,
    state, detail, pairs,
    ...(options.required ? { required: true as const } : {}),
    limitations: [
      'A matching MX set concerns this one supplied resolver observation. It does not prove that mail is delivered, accepted, routed securely or authenticated.',
      'MX is compared only for the exact rehearsal hostname. Missing, partial, stale, conflicting or wrong-host evidence is not verified and is not an observed absence.',
      'Only an explicit, complete negative resolver outcome is shown as no MX records. A priority is compared only where the rehearsal specifies one.',
      options.required
        ? 'This check was required: any state other than matches returns exit 4. It does not change the strict NS and DS result.'
        : 'This check is reported separately. It does not change the strict NS and DS result or the exit status.',
    ],
  };
}

export type DnsChangeMxReview = ReturnType<typeof reviewDnsChangeMx>;

function mxPriorities(values: readonly number[], unspecified: boolean): string {
  return [...values.map(String), ...(unspecified ? ['priority not specified'] : [])].join(', ') || 'none';
}

/** Plain-text lines shared by terminal output; intended and observed stay on adjacent lines. */
export function formatDnsChangeMxLines(check: DnsChangeMxReview): string[] {
  const observed = check.observed === null ? 'Not comparable'
    : check.observed.join(' · ') || check.observedOutcome || 'No MX records returned';
  return [
    `  Intended MX · ${check.hostname}: ${DNS_CHANGE_MX_LABELS[check.state]}`,
    `    Intended: ${check.intended === null ? 'Not readable' : check.intended.join(' · ') || 'Not specified'}`,
    `    Observed: ${observed}${check.observedAt && check.observed !== null ? ` (${check.source}, ${check.observedAt})` : ''}`,
    ...check.pairs.filter(pair => pair.state !== 'matches').map(pair =>
      `    ${pair.exchange}: ${DNS_CHANGE_MX_PAIR_LABELS[pair.state]} · intended ${mxPriorities(pair.intendedPriorities, pair.intendedPriorityUnspecified)} · observed ${mxPriorities(pair.observedPriorities, false)}`),
    ...(check.detail ? [`    ${check.detail}`] : []),
    ...('required' in check && check.required ? [`    Required match: ${check.state === 'matches' ? 'satisfied' : 'not satisfied, so the exit status is 4'}.`] : []),
    '    A matching MX set does not prove mail delivery. This check does not change the strict NS and DS result.',
  ];
}
