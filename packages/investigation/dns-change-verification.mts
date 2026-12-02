import { parseBoundedJsonObject } from '../analysis/bounded-json.mts';
import { DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA, DNS_CHANGE_REHEARSAL_VERSION } from '../contracts/analyst-interchange.mts';
import { isValidAsciiHostname } from '../contracts/domain-name.mts';
import { canonicalIpAddress } from '../contracts/ip-address.mts';
import { DNS_DELEGATION_SAMPLE_LIMITS } from '../contracts/lookup-evidence.mts';
import { canonicalDsRecord } from '../evidence/domain-control-runtime.mts';
import { lookupObservationHostname } from '../evidence/lookup-target.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { MAX_REHEARSAL_NAMESERVERS, MAX_REHEARSAL_RECORDS } from '../interchange/dns-change-rehearsal.mts';

export const MAX_DNS_CHANGE_PLAN_BYTES = 128 * 1024;
type Fields = Record<string, unknown>;
type RecordType = 'NS' | 'DS';
type Observation = Readonly<{ values: readonly string[] | null; observedAt: string | null; complete: boolean; unreachable?: true }>;
type AuthorityObservation = Observation & Readonly<{ address: string | null }>;
const record = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
const unobserved: Observation = Object.freeze({ values: null, observedAt: null, complete: false });

function hostname(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254) return '';
  const name = value.toLowerCase().replace(/\.$/u, '');
  return isValidAsciiHostname(name) ? name : '';
}

function records(value: unknown, normalise: (item: unknown) => string, maximum: number) {
  if (!Array.isArray(value) || value.length > maximum) return null;
  const values = value.map(normalise);
  return values.every(Boolean) ? [...new Set(values)].sort() : null;
}

export function readDnsChangePlan(raw: string) {
  const plan = parseBoundedJsonObject(raw, {
    label: 'DNS change rehearsal', maximumBytes: MAX_DNS_CHANGE_PLAN_BYTES,
    limits: { maximumDepth: 10, maximumContainerItems: 256 },
  });
  if (plan.schema !== DNS_CHANGE_REHEARSAL_EXPORT_SCHEMA || plan.schemaVersion !== DNS_CHANGE_REHEARSAL_VERSION) {
    throw new TypeError('Select a supported DNS change rehearsal export.');
  }
  const domain = hostname(plan.domain), generatedAt = normalizeExplicitIsoTimestamp(plan.generatedAt);
  const before = record(plan.observed), proposed = record(plan.analystProposed);
  const recursiveNs = records(before.nameservers, hostname, MAX_REHEARSAL_NAMESERVERS);
  const registryNs = records(before.registryNameservers, hostname, MAX_REHEARSAL_NAMESERVERS);
  const registryDs = records(before.ds, canonicalDsRecord, MAX_REHEARSAL_RECORDS);
  const plannedNs = records(proposed.nameservers, hostname, MAX_REHEARSAL_NAMESERVERS);
  const plannedDs = records(proposed.ds, canonicalDsRecord, MAX_REHEARSAL_RECORDS);
  const intended = Array.isArray(plan.findings) ? plan.findings.map(record).filter(item => item.id === 'intended_input') : [];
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
  return { domain, generatedAt, baselineComplete: before.complete, recursiveNs, registryNs, registryDs, plannedNs,
    plannedDs: plannedDs.length || dnssec === 'disable' ? plannedDs : null,
    dsRequested: plannedDs.length > 0 || dnssec !== 'unchanged' };
}

function observation(values: string[] | null, time: unknown, complete: boolean): Observation {
  return { values, observedAt: normalizeExplicitIsoTimestamp(time), complete: values !== null && complete };
}

/** Project only the source-scoped records retained by an already validated Lookup. */
export function projectDnsChangeObservation(input: Readonly<{
  domain: unknown; availability: unknown; rdap: unknown; rdapDiagnostic: unknown; exportedAt?: string;
}>) {
  const domain = hostname(input.domain);
  if (!domain.includes('.') || domain !== input.domain) return null;
  const availability = record(input.availability), dns = record(availability.dns);
  const delegation = record(dns.delegation);
  const rdap = record(input.rdap), diagnostic = record(input.rdapDiagnostic), registry = record(rdap.parsed);
  const rdapInScope = registry.domain === domain && diagnostic.status === 'success' && (rdap.status === undefined || rdap.status === 'success');
  const rdapAt = normalizeExplicitIsoTimestamp(rdap.fetchedAt), diagnosticAt = normalizeExplicitIsoTimestamp(diagnostic.fetchedAt);
  const registryAt = rdapAt && diagnosticAt && rdapAt !== diagnosticAt ? null : rdapAt ?? diagnosticAt;
  const registryNs = rdapInScope ? records(registry.nameservers, hostname, 200) : null;
  const registryDs = rdapInScope ? records(registry.dsData, canonicalDsRecord, 50) : null;
  const recursiveInScope = (availability.domain === undefined || availability.domain === domain)
    && lookupObservationHostname({ domain: availability.domain ?? domain, observationHostname: availability.observationHostname }) === domain;
  const nsQuery = record(record(dns.diagnostics).ns);
  const recursiveNs = recursiveInScope && dns.source === 'dns' ? records(record(dns.records).ns, hostname, 32) : null;
  const authorityRows = delegation.delegationHealthVersion === 1 && delegation.domain === domain && delegation.source === 'dns_delegation'
    && Array.isArray(delegation.authorities) && delegation.authorities.length <= DNS_DELEGATION_SAMPLE_LIMITS.nameservers ? delegation.authorities : [];
  const sampled = new Map<string, readonly AuthorityObservation[]>();
  for (const value of authorityRows) {
    const source = record(value);
    const server = hostname(source.nameserver);
    if (!server) continue;
    if (sampled.has(server)) { sampled.set(server, []); continue; }
    const attempts = Array.isArray(source.attempts) && source.attempts.length <= DNS_DELEGATION_SAMPLE_LIMITS.addressesPerNameserver ? source.attempts : [];
    sampled.set(server, attempts.map(value => {
      const attempt = record(value);
      const values = records(attempt.nameservers, hostname, 16);
      // The collector caps this set without a per-attempt truncation marker.
      return {
        ...observation(values, delegation.observedAt, attempt.state === 'success' && Boolean(values?.length && values.length < 16)),
        address: canonicalIpAddress(attempt.address),
        ...(attempt.state === 'unreachable' ? { unreachable: true as const } : {}),
      };
    }));
  }
  return {
    domain, exportedAt: input.exportedAt ?? null,
    registryNs: observation(registryNs, registryAt, registry.nameserversTruncated === false && Boolean(registryNs?.length)),
    registryDs: observation(registryDs, registryAt, registry.dsDataTruncated === false && registryDs !== null
      && (registryDs.length > 0 ? registry.delegationSigned !== false : registry.delegationSigned === false)),
    recursiveNs: observation(recursiveNs, dns.observedAt, (dns.status === 'success' || dns.status === 'partial')
      && nsQuery.status === 'success' && nsQuery.truncated === false && nsQuery.discarded === 0 && Boolean(recursiveNs?.length)),
    authorities: [...sampled.entries()],
  };
}

export type DnsChangeObservation = NonNullable<ReturnType<typeof projectDnsChangeObservation>>;
export type DnsChangeRowState = 'matches' | 'differs' | 'not_verified' | 'not_planned';
export const DNS_CHANGE_ROW_LABELS: Readonly<Record<DnsChangeRowState, string>> = Object.freeze({
  matches: 'Matches plan', differs: 'Differs from plan', not_verified: 'Not verified', not_planned: 'Not planned',
});

type DnsChangeRecheck = Readonly<{
  source: string; record: RecordType; address: string | null;
  reason: 'no_sample' | 'unreachable' | 'differs' | 'not_verified';
  observed: readonly string[] | null; detail: string;
}>;

/** Describe the blockers from the same rows that decide the strict result. */
export function reviewDnsChange(plan: ReturnType<typeof readDnsChangePlan>, later: DnsChangeObservation) {
  if (plan.domain !== later.domain) throw new TypeError('The rehearsal and later Lookup must cover the same registration domain.');
  const planTime = Date.parse(plan.generatedAt), exportedAt = later.exportedAt ? Date.parse(later.exportedAt) : null;
  const rechecks: DnsChangeRecheck[] = [];
  function row(source: string, record: RecordType, before: readonly string[] | null,
    planned: readonly string[] | null, observed: Observation, required = true, note = '',
    authority?: Readonly<{ address: string | null; hasSample: boolean }>) {
    const time = observed.observedAt ? Date.parse(observed.observedAt) : null;
    let state: DnsChangeRowState = 'not_verified';
    let detail = note;
    if (!planned && !required && !note) state = 'not_planned';
    else if (!detail && !planned) detail = 'The rehearsal does not specify an intended DS set.';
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
    return { source, record, before, planned, observed: observed.values, observedAt: observed.observedAt, state, required, detail };
  }
  const baseline = (values: readonly string[]) => values.length ? values : null;
  const rows = [
    row('Registry RDAP publication', 'NS', baseline(plan.registryNs), plan.plannedNs, later.registryNs),
    row('Registry RDAP publication', 'DS', baseline(plan.registryDs), plan.plannedDs, later.registryDs, plan.dsRequested),
    row('Recursive resolver', 'NS', baseline(plan.recursiveNs), plan.plannedNs, later.recursiveNs),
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
      rows.push(row(`Direct nameserver · ${server}${attempts.length > 1 ? ` · sample ${index + 1}` : ''}`, 'NS', null, plan.plannedNs, attempt, required, missingSample,
        { address: attempts[index]?.address ?? null, hasSample: attempts.length > 0 }));
    }
  }
  rows.push(row('Direct parent referral', 'NS', null, plan.plannedNs, unobserved, false, 'Ordinary Lookup does not query parent servers directly.'));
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
  return { verification, rechecks };
}

/** Preserve the command's versioned report; rechecks are a local presentation. */
export function verifyDnsChange(plan: ReturnType<typeof readDnsChangePlan>, later: DnsChangeObservation) {
  return reviewDnsChange(plan, later).verification;
}

export type DnsChangeVerification = ReturnType<typeof verifyDnsChange>;
