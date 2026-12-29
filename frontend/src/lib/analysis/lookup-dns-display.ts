import {
  boundedTechnologyText,
  rec,
  records,
  show,
  statusLabel,
  stringList,
  type JsonRecord,
} from './lookup-display-shared.ts';
import type { LookupViewModel } from './lookup-response.ts';
import { MAX_LOOKUP_DNS_RECORDS_PER_TYPE, MAX_LOOKUP_REVERSE_DNS_PTR_RECORDS } from '../../../../lib/lookup-network-evidence-bounds.mts';
import { MAX_OBSERVATION_DIAGNOSTICS } from '../../../../packages/evidence/observation.mts';
import { sourceEligibility } from '../../../../packages/evidence/evidence-eligibility.mts';
import {
  registrationPublications, registrationValueLimited,
} from '../../../../packages/evidence/registration-nameservers.mts';
import { normalizeMxRecord } from '../../../../packages/evidence/domain-control-runtime.mts';
import {
  DNS_QUERY_OUTCOMES, dnsAddressFamilyEvidence, dnsAnswerContradicted, dnsAnswerLimited, dnsQueryAnswered,
} from '../../../../packages/evidence/dns-query-outcome.mts';
import { canonicalIpAddress } from '../../../../packages/contracts/ip-address.mts';
import { DNS_DELEGATION_SAMPLE_LIMITS } from '../../../../packages/contracts/lookup-evidence.mts';

function httpsServiceBindingValue(value: unknown): string {
  const record = rec(value);
  const priority = Number(record.priority);
  if (!['alias', 'service'].includes(String(record.mode))
    || !Number.isSafeInteger(priority)
    || priority < 0
    || priority > 0xffff) return '';
  const parameters = rec(record.parameters);
  const mode = record.mode === 'alias' ? 'Alias' : 'Service';
  const target = record.serviceUnavailable === true
    ? 'advisory unavailable'
    : record.targetIsOwner === true
      ? 'owner'
      : boundedTechnologyText(record.target, 253) || 'target unavailable';
  return [
    `${mode} priority ${priority} → ${target}`,
    record.owner ? `owner ${boundedTechnologyText(record.owner, 253)}` : '',
    stringList(parameters.alpn).length
      ? `ALPN ${stringList(parameters.alpn)
          .slice(0, 16)
          .map((item) => boundedTechnologyText(item, 132))
          .join(', ')}`
      : '',
    parameters.port !== null
    && parameters.port !== undefined
    && Number.isInteger(Number(parameters.port))
      ? `port ${Number(parameters.port)}`
      : '',
    stringList(parameters.ipv4hint).length
      ? `IPv4 hints ${stringList(parameters.ipv4hint)
          .slice(0, 8)
          .map((item) => boundedTechnologyText(item, 64))
          .join(', ')}`
      : '',
    stringList(parameters.ipv6hint).length
      ? `IPv6 hints ${stringList(parameters.ipv6hint)
          .slice(0, 8)
          .map((item) => boundedTechnologyText(item, 64))
          .join(', ')}`
      : '',
    records(parameters.opaque).length
      ? `Published ${records(parameters.opaque)
          .slice(0, 24)
          .map((item) => boundedTechnologyText(item.name || `key ${item.key}`, 63))
          .filter(Boolean)
          .join(', ')}`
      : '',
    Array.isArray(parameters.unsupportedMandatoryKeys)
    && parameters.unsupportedMandatoryKeys.length
      ? `unsupported mandatory keys ${parameters.unsupportedMandatoryKeys
          .slice(0, 24)
          .map(Number)
          .join(', ')}`
      : '',
    record.compatible === false ? 'not compatible with this parser' : '',
    Number.isInteger(Number(record.ttl)) ? `TTL ${Number(record.ttl)}s` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function boundedDnsRecordValue(name: string, value: unknown): string {
  if (name === 'mx') {
    const mx = normalizeMxRecord(value);
    return mx ? `${mx.priority} ${mx.exchange}` : '';
  }
  if (typeof value === 'string') return boundedTechnologyText(value, 1024);
  const record = rec(value);
  if (name === 'caa') {
    const critical = Number(record.critical);
    const tag = boundedTechnologyText(record.tag, 15);
    const policy = boundedTechnologyText(record.value, 1024);
    return Number.isSafeInteger(critical) && critical >= 0 && critical <= 0xff && tag && policy
      ? `${critical} ${tag} ${policy}`
      : '';
  }
  if (name === 'soa') {
    const nsname = boundedTechnologyText(record.nsname, 253);
    const hostmaster = boundedTechnologyText(record.hostmaster, 253);
    const fields = ['serial', 'refresh', 'retry', 'expire', 'minttl'] as const;
    const numbers = fields.map((field) => record[field]);
    if (!nsname || numbers.some((field) => (
      typeof field !== 'number' || !Number.isSafeInteger(field) || field < 0 || field > 0xffff_ffff
    ))) return '';
    const [serial, refresh, retry, expire, minttl] = numbers;
    return `${nsname} · hostmaster ${hostmaster || 'not retained'} · serial ${serial} · refresh ${refresh}s · retry ${retry}s · expire ${expire}s · minimum TTL ${minttl}s`;
  }
  return name === 'https' ? httpsServiceBindingValue(record) : '';
}

function missingReverseDnsValue(reverseDns: JsonRecord, names: unknown): string {
  const diagnostic = rec(rec(reverseDns.diagnostics).ptr);
  if (reverseDns.status === 'skipped' || diagnostic.status === 'skipped') return 'Not evaluated';
  if (dnsQueryAnswered(diagnostic, null)) return 'Not observed';
  if (dnsAnswerLimited(diagnostic) || ['partial', 'error', 'unsupported'].includes(String(reverseDns.status))
    || ['partial', 'error', 'unsupported'].includes(String(diagnostic.status)) || dnsQueryFailed(diagnostic, names)) {
    return 'Not established (source unavailable or incomplete)';
  }
  return 'Not established (source state unavailable)';
}

/** A reported failure, or a status that contradicts the rest of its own diagnostic or the records kept beside it. */
function dnsQueryFailed(diagnostic: JsonRecord, answer?: unknown): boolean {
  return diagnostic.status === 'error' || dnsAnswerContradicted(diagnostic, answer);
}

function boundedOwnEntries(value: JsonRecord, maximum: number): Array<[string, unknown]> {
  const entries: Array<[string, unknown]> = [];
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    entries.push([key, value[key]]);
    if (entries.length >= maximum) break;
  }
  return entries;
}

export type LookupDnssecSources = Partial<Pick<LookupViewModel,
  'registrableDomain' | 'rdap' | 'rdapParsed' | 'whois' | 'whoisParsed' | 'diagnostics'>>;

/** A decision that names RDAP or WHOIS only repeats that publication, so the value is read from there. */
function dnssecValue(availability: JsonRecord, input: LookupDnssecSources): string {
  const { decision } = registrationPublications({
    registrableDomain: input.registrableDomain, availability, diagnostics: input.diagnostics,
    rdap: { ...rec(input.rdap), parsed: input.rdapParsed }, whois: { ...rec(input.whois), parsed: input.whoisParsed },
  });
  if (!decision) return show(availability.dnssec);
  const { dnssec } = decision.parsed;
  if (dnssec == null || !decision.identified) {
    return availability.dnssec == null ? show(null) : 'Not established (no publication for this domain supports it)';
  }
  const complete = sourceEligibility(decision.source).eligible && !registrationValueLimited(decision, 'dnssec');
  return `${show(dnssec)}${complete ? '' : ' · registration source incomplete'}`;
}

export type LookupDnsRow = Readonly<{
  label: string;
  value: string;
  answers?: readonly string[];
  note?: string;
}>;

function dnsAnswerRow(label: string, answers: readonly string[], note = '', separator = ' | '): LookupDnsRow {
  const value = answers.join(separator) + (note ? ' · ' + note : '');
  return { label, value, answers, note };
}

export function buildLookupDnsDisplay(input: LookupDnssecSources & {
  availability: JsonRecord;
  reverseDns: JsonRecord;
  reverseDnsRecords: JsonRecord;
  dnsEvidence: JsonRecord;
  dnsRecords: JsonRecord;
}) {
  const { availability, reverseDns, reverseDnsRecords, dnsEvidence, dnsRecords } = input;
  const withheldValues = 'additional malformed or excess values withheld';
  const ptr = rec(rec(reverseDns.diagnostics).ptr);
  const ptrNames = stringList(reverseDnsRecords.ptr, MAX_LOOKUP_REVERSE_DNS_PTR_RECORDS, 253);
  const dnsRow = (label: string, name: string): LookupDnsRow => {
    const source = dnsRecords[name];
    const values = Array.isArray(source)
      ? source.slice(0, MAX_LOOKUP_DNS_RECORDS_PER_TYPE)
      : [];
    const projected = values
      .map((value) => boundedDnsRecordValue(name, value))
      .filter(Boolean);
    const malformed = (source !== undefined && !Array.isArray(source))
      || (Array.isArray(source) && (source.length > values.length || projected.length !== values.length));
    const diagnostic = rec(rec(dnsEvidence.diagnostics)[name]);
    const incompleteSource = dnsAnswerLimited(diagnostic);
    if (projected.length) {
      const note = malformed || incompleteSource ? withheldValues
        : dnsQueryFailed(diagnostic, source) ? DNS_QUERY_OUTCOMES.invalid_response.label : '';
      return dnsAnswerRow(label, projected, note);
    }
    if (malformed) return { label, value: 'Not established (malformed evidence)' };
    return { label, value: missingDnsValue(name, diagnostic, incompleteSource) };
  };
  const missingDnsValue = (name: string, diagnostic: JsonRecord, incompleteSource: boolean) => {
    if (incompleteSource) return 'Not established (partial source)';
    if (name === 'a' || name === 'aaaa') {
      const family = dnsAddressFamilyEvidence({ ...dnsEvidence, records: dnsRecords }, name);
      if (family.value && (family.outcome !== null || diagnostic.status === 'not_found')) return family.value;
    }
    if (dnsEvidence.status === 'skipped' || diagnostic.status === 'skipped') return 'Not evaluated';
    if (dnsQueryAnswered(diagnostic, null)) return 'Not observed';
    if (dnsQueryFailed(diagnostic, dnsRecords[name]) || diagnostic.status === 'partial'
      || diagnostic.truncated === true || dnsEvidence.status === 'partial') {
      return 'Not established (partial source)';
    }
    return dnsEvidence.status === 'error' ? 'Unavailable' : 'Not established (source state unavailable)';
  };
  const dnsRows: LookupDnsRow[] = [
    { label: 'DNSSEC', value: dnssecValue(availability, input) },
  ];
  for (const [label, name] of [
    ['A', 'a'],
    ['AAAA', 'aaaa'],
    ['CNAME', 'cname'],
    ['Nameservers', 'ns'],
    ['MX', 'mx'],
    ['SPF', 'spf'],
    ['DMARC', 'dmarc'],
    ['CAA', 'caa'],
  ] as const) {
    dnsRows.push(dnsRow(label, name));
  }
  if (Array.isArray(dnsRecords.soa) || rec(dnsEvidence.diagnostics).soa) {
    dnsRows.push(dnsRow('SOA', 'soa'));
  }
  if (Array.isArray(dnsRecords.https) || rec(dnsEvidence.diagnostics).https) {
    dnsRows.push(dnsRow('HTTPS service binding', 'https'));
  }
  const caaPolicy = rec(dnsEvidence.caaPolicy);
  if (caaPolicy.policyVersion === 1) {
    const effectiveRecords = records(caaPolicy.records)
      .slice(0, 16)
      .map((item) => `${show(item.critical)} ${show(item.tag)} ${show(item.value)}`);
    dnsRows.push(
      {
        label: 'Effective CAA owner',
        value: caaPolicy.effectiveOwner
          ? `${boundedTechnologyText(caaPolicy.effectiveOwner, 253)}${caaPolicy.inherited === true ? ' · inherited' : ' · exact hostname'}`
          : caaPolicy.status === 'not_found'
            ? 'No applicable policy observed'
            : 'Unavailable',
      },
      effectiveRecords.length
        ? dnsAnswerRow('Effective CAA policy', effectiveRecords)
        : { label: 'Effective CAA policy', value: caaPolicy.status === 'not_found' ? 'Not observed' : 'Unavailable' },
    );
  }
  const delegation = rec(dnsEvidence.delegation);
  const parent = rec(delegation.parent), registry = rec(delegation.registry);
  const parentNameservers = stringList(parent.nameservers).slice(0, 16);
  const registryNameservers = stringList(registry.nameservers).slice(0, 16);
  const delegationFindings = records(delegation.findings).slice(0, 8).map((item) => ({
    id: boundedTechnologyText(item.id, 80),
    label: boundedTechnologyText(item.label, 120),
    state: ['healthy', 'warning', 'danger', 'unknown'].includes(String(item.state))
      ? String(item.state)
      : 'unknown',
    summary: boundedTechnologyText(item.summary, 240),
    detail: boundedTechnologyText(item.detail, 800),
    remediation: boundedTechnologyText(item.remediation, 400),
  }));
  const listingComparisonIncomplete = delegationFindings.find(item => item.id === 'parent_registry_ns')?.state === 'unknown';
  const delegationAuthorities = records(delegation.authorities).slice(0, 4).map((item) => ({
    nameserver: boundedTechnologyText(item.nameserver, 253),
    state: ['success', 'partial', 'lame', 'unreachable'].includes(String(item.state))
      ? String(item.state)
      : 'unreachable',
    addressSource: item.addressSource === 'registry_glue' ? 'Registry glue' : 'Recursive address',
    addresses: stringList(item.addresses).slice(0, 2),
    attempts: records(item.attempts).slice(0, DNS_DELEGATION_SAMPLE_LIMITS.addressesPerNameserver).flatMap((attempt) => {
      const address = canonicalIpAddress(attempt.address);
      return address ? [{ address, state: ['success', 'partial', 'lame', 'unreachable'].includes(String(attempt.state))
        ? String(attempt.state) : 'unconfirmed' }] : [];
    }),
    nameservers: stringList(item.nameservers).slice(0, 16),
    soaPrimary: boundedTechnologyText(item.soaPrimary, 253),
    soa: (() => {
      const value = rec(item.soa);
      const number = (field: unknown) => (
        typeof field === 'number' && Number.isSafeInteger(field) && field >= 0 && field <= 0xffff_ffff
          ? field
          : null
      );
      const projection = {
        nsname: boundedTechnologyText(value.nsname, 253) || null,
        hostmaster: boundedTechnologyText(value.hostmaster, 253) || null,
        serial: number(value.serial),
        refresh: number(value.refresh),
        retry: number(value.retry),
        expire: number(value.expire),
        minttl: number(value.minttl),
      };
      return Object.values(projection).every((field) => field === null) ? null : projection;
    })(),
  }));
  const delegationRecordMatrix = records(delegation.recordMatrix).slice(0, 4).map((item) => ({
    type: boundedTechnologyText(item.type, 16),
    state: ['aligned', 'different', 'partial', 'insufficient'].includes(String(item.state))
      ? String(item.state)
      : 'insufficient',
    observations: records(item.observations).slice(0, 4).map((observation) => {
      const suppliedValues = stringList(observation.values).slice(0, 32);
      const values = suppliedValues
        .map((value) => boundedTechnologyText(value, 500))
        .filter(Boolean)
        .slice(0, 16);
      const discarded = Number(observation.discarded);
      return {
        nameserver: boundedTechnologyText(observation.nameserver, 253),
        state: ['success', 'not_found', 'partial', 'error', 'not_collected'].includes(String(observation.state))
          ? String(observation.state)
          : 'not_collected',
        values,
        error: boundedTechnologyText(observation.error, 180),
        truncated: observation.truncated === true || suppliedValues.length > 16,
        discarded: Number.isSafeInteger(discarded) && discarded > 0 ? Math.min(discarded, 10_000) : 0,
      };
    }),
  }));
  const dnsDelegation = delegation.delegationHealthVersion === 1
    ? {
        domain: boundedTechnologyText(delegation.domain, 253),
        status: statusLabel(show(delegation.status)),
        complete: delegation.complete === true,
        detail: boundedTechnologyText(delegation.detail, 300),
        parentNameservers,
        registryNameservers,
        findings: delegationFindings,
        authorities: delegationAuthorities,
        nameserverReview: delegationNameserverReview({
          parentNameservers,
          registryNameservers,
          parentComplete: parent.state === 'success' && delegation.truncated === false
            && !listingComparisonIncomplete
            && Array.isArray(parent.nameservers) && parent.nameservers.length === parentNameservers.length && parentNameservers.length > 0,
          registryComplete: registry.truncated === false && Array.isArray(registry.nameservers)
            && registry.nameservers.length === registryNameservers.length && registryNameservers.length > 0,
          authorities: delegationAuthorities,
        }),
        recordMatrix: delegationRecordMatrix,
        limitations: stringList(delegation.limitations).slice(0, 8),
      }
    : null;

  return {
    dnsRows,
    dnsDelegation,
    dnsQueryFailures: [
      ...boundedOwnEntries(rec(dnsEvidence.diagnostics), MAX_OBSERVATION_DIAGNOSTICS)
        .filter(([name, item]) => dnsQueryFailed(rec(item), dnsRecords[name]))
        .map(([name, item]) => `${name.toUpperCase()}: ${boundedTechnologyText(rec(item).error, 240) || 'query failed'}`),
      ...(() => {
        const policyDiagnostic = rec(rec(caaPolicy.diagnostics).tree);
        return policyDiagnostic.error
          ? [`CAA inheritance: ${boundedTechnologyText(policyDiagnostic.error, 180)}`]
          : [];
      })(),
    ].join(' · '),
    reverseDnsRows: [
      ptrNames.length
        ? dnsAnswerRow('PTR names', ptrNames, dnsAnswerLimited(ptr) ? withheldValues
          : dnsQueryFailed(ptr, reverseDnsRecords.ptr) ? DNS_QUERY_OUTCOMES.invalid_response.label : '', ' · ')
        : { label: 'PTR names', value: missingReverseDnsValue(reverseDns, reverseDnsRecords.ptr) },
    ],
    reverseDnsFailure: dnsQueryFailed(ptr, reverseDnsRecords.ptr) ? boundedTechnologyText(ptr.error, 240) || 'query failed' : '',
  };
}

export type DelegationNameserverCondition = 'lame' | 'unreachable' | 'partial' | 'not_queried' | 'disagrees' | 'answered';
export type DelegationNameserverRow = Readonly<{
  nameserver: string;
  listedBy: 'recursive_and_registry' | 'recursive_only' | 'registry_only' | 'recursive_seen' | 'registry_seen' | 'unconfirmed';
  condition: DelegationNameserverCondition;
  reasons: readonly string[];
}>;

const CONDITION_ORDER: readonly DelegationNameserverCondition[] = ['lame', 'unreachable', 'disagrees', 'partial', 'not_queried', 'answered'];

/**
 * One row per delegated nameserver from the already-collected delegation evidence: where it was listed, what the
 * bounded direct check showed, and why it needs the owner's attention. It never decides whether another party could
 * take the delegation over; a provider's account policy cannot be observed from DNS answers.
 */
export function delegationNameserverReview(input: Readonly<{
  parentNameservers: readonly string[];
  registryNameservers: readonly string[];
  parentComplete: boolean;
  registryComplete: boolean;
  authorities: readonly Readonly<{ nameserver: string; state: string; nameservers: readonly string[];
    attempts?: readonly Readonly<{ state: string }>[]; soa: Readonly<{ serial: number | null }> | null }>[];
}>) {
  const recursive = new Set(input.parentNameservers);
  const registry = new Set(input.registryNameservers);
  const checked = new Map(input.authorities.map((authority) => [authority.nameserver, authority]));
  const serials = new Map<number, string[]>();
  for (const authority of input.authorities) {
    const serial = authority.soa?.serial;
    if ((authority.state === 'success' || authority.state === 'partial') && serial !== null && serial !== undefined) {
      serials.set(serial, [...(serials.get(serial) ?? []), authority.nameserver]);
    }
  }
  const sameSet = (left: readonly string[], right: ReadonlySet<string>) => left.length === right.size && left.every((item) => right.has(item));
  const rows: DelegationNameserverRow[] = [...new Set([...input.parentNameservers, ...input.registryNameservers, ...checked.keys()])].sort().map((nameserver) => {
    const listedBy = recursive.has(nameserver) && registry.has(nameserver) ? 'recursive_and_registry' as const
      : recursive.has(nameserver) ? input.registryComplete ? 'recursive_only' as const : 'recursive_seen' as const
        : registry.has(nameserver) ? input.parentComplete ? 'registry_only' as const : 'registry_seen' as const
          : 'unconfirmed' as const;
    const authority = checked.get(nameserver);
    if (!authority) {
      return { nameserver, listedBy, condition: 'not_queried' as const, reasons: ['Not queried directly in this Lookup; the bounded check selects at most four nameservers.'] };
    }
    if (authority.state === 'lame') return { nameserver, listedBy, condition: 'lame' as const, reasons: ['Refused the query or answered without authority for this domain.'] };
    if (authority.state === 'unreachable') return { nameserver, listedBy, condition: 'unreachable' as const, reasons: ['No direct answer was obtained, or no eligible public address was available. This can be temporary.'] };
    const reasons: string[] = [];
    if (input.parentComplete && recursive.size && authority.state === 'success'
      && authority.nameservers.length > 0 && authority.nameservers.length < 16 && !sameSet(authority.nameservers, recursive)) {
      reasons.push(`Its NS answer (${authority.nameservers.join(', ')}) differs from the recursive delegation.`);
    }
    const serial = authority.soa?.serial;
    if (serials.size > 1 && serial !== null && serial !== undefined) {
      reasons.push(`Its SOA serial ${serial} differs from ${[...serials].filter(([value]) => value !== serial).map(([value, names]) => `${value} at ${names.join(', ')}`).join('; ')}.`);
    }
    if (reasons.length) return { nameserver, listedBy, condition: 'disagrees' as const, reasons };
    if (authority.state === 'partial' || authority.attempts?.some(attempt => attempt.state !== 'success')) {
      return { nameserver, listedBy, condition: 'partial' as const, reasons: ['Not every sampled address returned complete direct NS and SOA evidence.'] };
    }
    return { nameserver, listedBy, condition: 'answered' as const, reasons: [] };
  }).sort((left, right) => CONDITION_ORDER.indexOf(left.condition) - CONDITION_ORDER.indexOf(right.condition) || left.nameserver.localeCompare(right.nameserver));
  const attention = rows.filter((row) => row.condition !== 'answered').length;
  const listsDiffer = input.parentComplete && input.registryComplete
    && !(input.parentNameservers.length === registry.size && input.parentNameservers.every((name) => registry.has(name)));
  return {
    rows,
    attention,
    ownerSteps: [
      'For each listed nameserver, confirm it is one you operate or that it holds this zone in your own DNS provider account.',
      ...(rows.some((row) => row.condition === 'lame') ? ['A refused or non-authoritative nameserver is still part of the delegation. Restore the zone in your own account at that provider, or remove that nameserver from the delegation at your registrar.'] : []),
      ...(listsDiffer ? ['The recursive and registry lists differ. Confirm the intended nameserver set with your registrar before changing either side.'] : []),
      ...(rows.some((row) => row.condition === 'unreachable' || row.condition === 'partial' || row.condition === 'not_queried') ? ['Unreachable, partially checked and unqueried nameservers are unconfirmed, not failed. Recheck before changing the delegation.'] : []),
      'Whether a DNS provider lets another account create this zone is that provider\'s policy. DNS answers cannot show it; check the provider\'s documentation or ask the provider.',
      'Using a DNS provider other than your registrar is normal and is not a finding.',
    ],
  };
}
