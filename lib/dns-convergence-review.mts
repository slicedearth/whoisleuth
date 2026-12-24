import {
  exactKeys,
  requireBoundedString,
  requireDomainName,
  requireIsoTimestamp,
  requireRecord,
} from './bounded-contract-normalizers.mts';
import { boundedRecordText, normaliseRdata } from './zone-intent-review.mts';
import { dnsQueryState, normaliseDnsQueryCoverage } from './dns-query-coverage.mts';

export const DNS_CONVERGENCE_INPUT_SCHEMA = 'whoisleuth.dns-convergence.input';
export const DNS_CONVERGENCE_REVIEW_SCHEMA = 'whoisleuth.dns-convergence.review';
export const DNS_CONVERGENCE_INPUT_VERSION = 2;
export const SUPPORTED_DNS_CONVERGENCE_INPUT_VERSIONS = Object.freeze([1, DNS_CONVERGENCE_INPUT_VERSION]);
export const DNS_CONVERGENCE_REVIEW_VERSION = 2;
export const MAX_DNS_CONVERGENCE_SNAPSHOTS = 100;
export const MAX_DNS_CONVERGENCE_RECORDS = 2_000;

type RecordType = 'A' | 'AAAA' | 'CAA' | 'CNAME' | 'MX' | 'NS' | 'SOA' | 'SRV' | 'SVCB' | 'HTTPS' | 'TLSA' | 'TXT';
type ObservationState = 'observed' | 'partial' | 'unavailable';
const RECORD_TYPES = new Set<RecordType>(['A', 'AAAA', 'CAA', 'CNAME', 'MX', 'NS', 'SOA', 'SRV', 'SVCB', 'HTTPS', 'TLSA', 'TXT']);
const ROOT_KEYS = new Set(['schema', 'version', 'domain', 'expected', 'snapshots']);
const EXPECTED_KEYS = new Set(['owner', 'type', 'values']);
const SNAPSHOT_KEYS = new Set(['observer', 'source', 'observedAt', 'state', 'records']);
const COVERED_SNAPSHOT_KEYS = new Set([...SNAPSHOT_KEYS, 'queries']);
const RECORD_KEYS = new Set(['owner', 'type', 'value', 'ttl']);

function type(value: unknown, label: string): RecordType {
  const candidate = requireBoundedString(value, label, 16).toUpperCase() as RecordType;
  if (!RECORD_TYPES.has(candidate)) throw new TypeError(`${label} is unsupported.`);
  return candidate;
}

function owner(value: unknown, apex: string, label: string): string {
  const candidate = requireBoundedString(value, label, 253).toLowerCase().replace(/\.$/u, '');
  if (candidate === '@') return apex;
  if (candidate.length > 253 || candidate.split('.').some((part) => !/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/u.test(part))) {
    throw new TypeError(`${label} must be a valid DNS owner name.`);
  }
  return candidate;
}

function state(value: unknown, label: string): ObservationState {
  if (value !== 'observed' && value !== 'partial' && value !== 'unavailable') throw new TypeError(`${label} is unsupported.`);
  return value;
}

function ttl(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 0x7fff_ffff) throw new TypeError(`${label} is outside its supported range.`);
  return Number(value);
}

function normaliseValue(recordType: RecordType, value: string) {
  if (recordType !== 'SOA') return normaliseRdata(recordType, value, null);
  const fields = value.trim().split(/\s+/u);
  if (fields.length !== 7 || fields.slice(2).some(field => !/^\d+$/u.test(field) || Number(field) > 0xffff_ffff)) {
    throw new TypeError('SOA data requires two names and five unsigned 32-bit quantities.');
  }
  fields[0] = requireDomainName(fields[0], 'SOA primary');
  fields[1] = requireDomainName(fields[1], 'SOA mailbox');
  return { value: fields.join(' '), valueTreatment: 'normalised' as const };
}

function record(value: unknown, apex: string, label: string) {
  const input = requireRecord(value, label);
  exactKeys(input, RECORD_KEYS, label);
  const recordType = type(input.type, `${label}.type`);
  const normalised = normaliseValue(recordType, boundedRecordText(input.value, `${label}.value`, 16_384));
  return Object.freeze({
    owner: owner(input.owner, apex, `${label}.owner`),
    type: recordType,
    value: normalised.value,
    valueTreatment: normalised.valueTreatment,
    ttl: ttl(input.ttl, `${label}.ttl`),
  });
}

function expectedRows(value: unknown, apex: string) {
  if (value === null || value === undefined) return Object.freeze([]);
  if (!Array.isArray(value) || value.length > 100) throw new TypeError('expected must contain no more than 100 rows.');
  const keys = new Set<string>();
  return Object.freeze(value.map((raw, index) => {
    const input = requireRecord(raw, `expected[${index}]`);
    exactKeys(input, EXPECTED_KEYS, `expected[${index}]`);
    const recordType = type(input.type, `expected[${index}].type`);
    const recordOwner = owner(input.owner, apex, `expected[${index}].owner`);
    const key = `${recordOwner}\u0000${recordType}`;
    if (keys.has(key)) throw new TypeError(`expected[${index}] duplicates an owner and type.`);
    keys.add(key);
    if (!Array.isArray(input.values) || input.values.length > 100) throw new TypeError(`expected[${index}].values must contain no more than 100 entries.`);
    const values = [...new Set(input.values.map((entry, valueIndex) => normaliseValue(
      recordType,
      boundedRecordText(entry, `expected[${index}].values[${valueIndex}]`, 16_384),
    ).value))].sort();
    return Object.freeze({ owner: recordOwner, type: recordType, values: Object.freeze(values) });
  }));
}

export function reviewDnsConvergence(inputRaw: unknown, generatedAtValue = new Date().toISOString()) {
  const input = requireRecord(inputRaw, 'DNS convergence input');
  if (input.schema !== DNS_CONVERGENCE_INPUT_SCHEMA || !SUPPORTED_DNS_CONVERGENCE_INPUT_VERSIONS.includes(input.version as number)) {
    throw new TypeError(`DNS convergence input must use ${DNS_CONVERGENCE_INPUT_SCHEMA} version 1 or ${DNS_CONVERGENCE_INPUT_VERSION}.`);
  }
  exactKeys(input, ROOT_KEYS, 'DNS convergence input');
  const generatedAt = requireIsoTimestamp(generatedAtValue, 'generatedAt');
  const apex = requireDomainName(input.domain, 'domain');
  const expected = expectedRows(input.expected, apex);
  if (!Array.isArray(input.snapshots) || input.snapshots.length < 2 || input.snapshots.length > MAX_DNS_CONVERGENCE_SNAPSHOTS) {
    throw new TypeError(`snapshots must contain between 2 and ${MAX_DNS_CONVERGENCE_SNAPSHOTS} entries.`);
  }
  let recordCount = 0;
  let queryCount = 0;
  const snapshots = input.snapshots.map((raw, index) => {
    const item = requireRecord(raw, `snapshots[${index}]`);
    exactKeys(item, input.version === 1 ? SNAPSHOT_KEYS : COVERED_SNAPSHOT_KEYS, `snapshots[${index}]`);
    if (!Array.isArray(item.records)) throw new TypeError(`snapshots[${index}].records must be an array.`);
    recordCount += item.records.length;
    if (recordCount > MAX_DNS_CONVERGENCE_RECORDS) throw new TypeError(`DNS convergence input is limited to ${MAX_DNS_CONVERGENCE_RECORDS} records.`);
    const observationState = state(item.state, `snapshots[${index}].state`);
    if (observationState === 'unavailable' && item.records.length) throw new TypeError(`snapshots[${index}] cannot contain records when unavailable.`);
    const records = Object.freeze(item.records.map((entry, recordIndex) => record(entry, apex, `snapshots[${index}].records[${recordIndex}]`)));
    const queries = normaliseDnsQueryCoverage(item.queries, {
      legacy: input.version === 1, label: `snapshots[${index}].queries`,
      maximum: MAX_DNS_CONVERGENCE_RECORDS - queryCount, state: observationState, records,
      owner: (value, label) => owner(value, apex, label), type,
    });
    queryCount += queries.length;
    return Object.freeze({
      observer: requireBoundedString(item.observer, `snapshots[${index}].observer`, 120),
      source: requireBoundedString(item.source, `snapshots[${index}].source`, 240),
      observedAt: requireIsoTimestamp(item.observedAt, `snapshots[${index}].observedAt`),
      state: observationState,
      records,
      queries,
    });
  }).sort((left, right) => left.observedAt.localeCompare(right.observedAt) || left.observer.localeCompare(right.observer));
  const observers = [...new Set(snapshots.map((item) => item.observer))];
  if (observers.length < 2) throw new TypeError('DNS convergence review requires at least two distinct observer labels.');
  // Keep the full history, but never choose a winner within a conflicting
  // latest cohort or replace an ineligible cohort with an older observation.
  const withheld: string[] = [];
  const signature = (item: typeof snapshots[number]) => JSON.stringify([
    item.source, item.state,
    item.records.map(record => JSON.stringify(record)).sort(),
    item.queries.map(query => JSON.stringify(query)).sort(),
  ]);
  const latestByObserver = observers.flatMap((observer) => {
    const history = snapshots.filter(item => item.observer === observer);
    const latest = history.at(-1)!;
    const cohort = history.filter(item => item.observedAt === latest.observedAt);
    if (latest.observedAt > generatedAt) withheld.push(`${observer} latest evidence is after the review time.`);
    else if (cohort.length > 1 && new Set(cohort.map(signature)).size > 1) {
      withheld.push(`${observer} has conflicting observations at its latest time.`);
    } else return [latest];
    return [];
  });
  const keys = [...new Set([
    ...expected.map((item) => `${item.owner}\u0000${item.type}`),
    ...snapshots.flatMap((item) => item.queries.map((entry) => `${entry.owner}\u0000${entry.type}`)),
  ])].sort();
  const rows = keys.map((key) => {
    const [recordOwner = '', recordType = ''] = key.split('\u0000');
    const expectedRow = expected.find((item) => item.owner === recordOwner && item.type === recordType);
    const observations = latestByObserver.map((snapshot) => {
      const matching = snapshot.records.filter((entry) => entry.owner === recordOwner && entry.type === recordType);
      const values = [...new Set(matching.map((entry) => entry.value))].sort();
      const ttls = matching.flatMap((entry) => entry.ttl === null ? [] : [entry.ttl]);
      const cacheUntil = ttls.length
        ? new Date(Date.parse(snapshot.observedAt) + Math.max(...ttls) * 1_000).toISOString()
        : null;
      return Object.freeze({
        observer: snapshot.observer,
        source: snapshot.source,
        observedAt: snapshot.observedAt,
        state: dnsQueryState(snapshot.queries, recordOwner, recordType),
        values: Object.freeze(values),
        cacheUntil,
      });
    });
    const complete = observations.filter((item) => item.state === 'observed');
    const incomplete = withheld.length > 0 || observations.some((item) => item.state !== 'observed');
    const signatures = new Set(complete.map((item) => JSON.stringify(item.values)));
    const aligned = complete.length >= 2 && signatures.size === 1;
    const matchesExpected = expectedRow
      ? aligned && JSON.stringify(complete[0]?.values ?? []) === JSON.stringify(expectedRow.values)
      : null;
    const rowState = incomplete ? 'incomplete' as const
      : complete.length < 2 ? 'insufficient' as const
        : !aligned ? 'divergent' as const
          : matchesExpected === false ? 'unexpected' as const
            : 'converged' as const;
    return Object.freeze({
      owner: recordOwner,
      type: recordType,
      state: rowState,
      expectedValues: expectedRow?.values ?? null,
      observations: Object.freeze(observations),
    });
  });
  const reasons = Object.freeze([
    ...withheld,
    ...(rows.length === 0 ? ['No comparable owner and record-type scope was supplied or observed.'] : []),
    ...rows.filter((row) => row.state !== 'converged').map((row) => `${row.owner} ${row.type} is ${row.state}.`),
    ...latestByObserver.filter((item) => item.state !== 'observed').map((item) => `${item.observer} latest evidence is ${item.state}.`),
  ].slice(0, 200));
  return Object.freeze({
    schema: DNS_CONVERGENCE_REVIEW_SCHEMA,
    version: DNS_CONVERGENCE_REVIEW_VERSION,
    generatedAt,
    domain: apex,
    state: reasons.length ? 'review' as const : 'converged' as const,
    observers: Object.freeze(observers),
    snapshots: Object.freeze(snapshots),
    rows: Object.freeze(rows),
    gate: Object.freeze({ pass: reasons.length === 0, reasons }),
    limitations: Object.freeze([
      'This local workbench compares only supplied observations and makes no DNS request.',
      'Resolver differences can reflect caches, split-horizon policy, interception, collection timing, or propagation; they do not establish which value is authoritative.',
      'Cache-until times are simple observation-time plus supplied TTL projections and do not reveal actual cache age, refresh behaviour, or resolver policy.',
      'Only an explicitly observed query can establish an empty answer. Unqueried, partial and unavailable record types are never interpreted as absence; legacy inputs establish scope only for their supplied records.',
    ]),
  });
}
