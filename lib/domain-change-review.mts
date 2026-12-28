import {
  exactKeys,
  requireBoundedString,
  requireDomainName,
  requireIsoTimestamp,
  requireRecord,
} from './bounded-contract-normalizers.mts';
import { boundedRecordText, normaliseRdata } from './zone-intent-review.mts';
import { dnsQueryState, normaliseDnsQueryCoverage } from './dns-query-coverage.mts';

export const DOMAIN_CHANGE_INPUT_SCHEMA = 'whoisleuth.domain-change.input';
export const DOMAIN_CHANGE_INPUT_VERSION = 2;
export const SUPPORTED_DOMAIN_CHANGE_INPUT_VERSIONS = Object.freeze([1, DOMAIN_CHANGE_INPUT_VERSION]);
export const DOMAIN_CHANGE_REVIEW_SCHEMA = 'whoisleuth.domain-change.review';
export const DOMAIN_CHANGE_REVIEW_VERSION = 3;
export const MAX_DOMAIN_CHANGE_VANTAGES = 16;
export const MAX_DOMAIN_CHANGE_RECORDS = 500;

type EvidenceState = 'observed' | 'partial' | 'unavailable';
type RecordType = 'A' | 'AAAA' | 'CAA' | 'CDNSKEY' | 'CDS' | 'CNAME' | 'CSYNC' | 'HTTPS' | 'MX' | 'NS' | 'SRV' | 'SVCB' | 'TLSA' | 'TXT';

const ROOT_KEYS = new Set(['schema', 'version', 'domain', 'authoritySnapshots', 'resolverSnapshots', 'acmeDependencies', 'certificate', 'hsts']);
const SNAPSHOT_KEYS = new Set(['label', 'source', 'state', 'observedAt', 'records']);
const COVERED_SNAPSHOT_KEYS = new Set([...SNAPSHOT_KEYS, 'queries']);
const RECORD_KEYS = new Set(['owner', 'type', 'value', 'ttl']);
const ACME_KEYS = new Set(['method', 'owner', 'target', 'provider', 'state']);
const CERTIFICATE_KEYS = new Set(['state', 'observedAt', 'currentSpkiSha256', 'plannedSpkiSha256', 'mustStaple', 'ocspStapled', 'embeddedSctCount']);
const HSTS_KEYS = new Set(['state', 'observedAt', 'header', 'preloadState', 'source']);
const TYPES = new Set<RecordType>(['A', 'AAAA', 'CAA', 'CDNSKEY', 'CDS', 'CNAME', 'CSYNC', 'HTTPS', 'MX', 'NS', 'SRV', 'SVCB', 'TLSA', 'TXT']);

function text(value: unknown, label: string, maximum = 500): string {
  return requireBoundedString(value, label, maximum);
}

function optionalText(value: unknown, label: string, maximum = 500): string | null {
  return value === null || value === undefined || value === '' ? null : text(value, label, maximum);
}

function timestamp(value: unknown, label: string): string {
  return requireIsoTimestamp(value, label);
}

function domain(value: unknown, label: string): string {
  return requireDomainName(value, label);
}

function owner(value: unknown, apex: string, label: string): string {
  const raw = text(value, label, 253).toLowerCase().replace(/\.$/u, '');
  const candidate = raw === '@' ? apex : raw;
  if (candidate.startsWith('*.')) return `*.${domain(candidate.slice(2), label)}`;
  const service = candidate.split('.');
  if (candidate.length > 253 || service.some((part) => !/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/u.test(part))) {
    throw new TypeError(`${label} must be a valid DNS owner name.`);
  }
  return candidate;
}

function evidenceState(value: unknown, label: string): EvidenceState {
  if (value !== 'observed' && value !== 'partial' && value !== 'unavailable') throw new TypeError(`${label} is unsupported.`);
  return value;
}

function normaliseValue(type: RecordType, value: unknown, label: string): { value: string; treatment: 'normalised' | 'sha256' } {
  const raw = boundedRecordText(value, label, 16_384);
  const normalised = normaliseRdata(type, raw, null);
  return {
    value: normalised.value,
    treatment: normalised.valueTreatment,
  };
}

function normaliseRecord(value: unknown, apex: string, label: string) {
  const input = requireRecord(value, label);
  exactKeys(input, RECORD_KEYS, label);
  const type = text(input.type, `${label}.type`, 16).toUpperCase() as RecordType;
  if (!TYPES.has(type)) throw new TypeError(`${label}.type is unsupported.`);
  const ttl = input.ttl === undefined || input.ttl === null
    ? null
    : Number.isSafeInteger(input.ttl) && Number(input.ttl) >= 0 && Number(input.ttl) <= 0x7fff_ffff
      ? Number(input.ttl)
      : (() => { throw new TypeError(`${label}.ttl is outside its supported range.`); })();
  return Object.freeze({ owner: owner(input.owner, apex, `${label}.owner`), type, ttl, ...normaliseValue(type, input.value, `${label}.value`) });
}

function normaliseSnapshots(value: unknown, apex: string, label: string, legacy: boolean, generatedAt: string) {
  if (!Array.isArray(value) || value.length > MAX_DOMAIN_CHANGE_VANTAGES) throw new TypeError(`${label} must contain no more than ${MAX_DOMAIN_CHANGE_VANTAGES} snapshots.`);
  let totalRecords = 0;
  let totalQueries = 0;
  const snapshots = value.map((raw, index) => {
    const item = requireRecord(raw, `${label}[${index}]`);
    exactKeys(item, legacy ? SNAPSHOT_KEYS : COVERED_SNAPSHOT_KEYS, `${label}[${index}]`);
    const state = evidenceState(item.state, `${label}[${index}].state`);
    if (!Array.isArray(item.records)) throw new TypeError(`${label}[${index}].records must be an array.`);
    totalRecords += item.records.length;
    if (totalRecords > MAX_DOMAIN_CHANGE_RECORDS) throw new TypeError(`Domain change review is limited to ${MAX_DOMAIN_CHANGE_RECORDS} records.`);
    const records = item.records.map((recordValue, recordIndex) => normaliseRecord(recordValue, apex, `${label}[${index}].records[${recordIndex}]`));
    if (state === 'unavailable' && records.length) throw new TypeError(`${label}[${index}] cannot contain records when unavailable.`);
    const queries = normaliseDnsQueryCoverage(item.queries, {
      legacy, label: `${label}[${index}].queries`, maximum: MAX_DOMAIN_CHANGE_RECORDS - totalQueries, state, records,
      owner: (value, path) => owner(value, apex, path),
      type: (value, path) => {
        const type = text(value, path, 16).toUpperCase() as RecordType;
        if (!TYPES.has(type)) throw new TypeError(`${path} is unsupported.`);
        return type;
      },
    });
    totalQueries += queries.length;
    // Validate the supplied state first. Future answers retain their times
    // and values, but cannot qualify a matrix row or a packet change.
    const observedAt = timestamp(item.observedAt, `${label}[${index}].observedAt`);
    const future = observedAt > generatedAt;
    return Object.freeze({
      label: text(item.label, `${label}[${index}].label`, 120),
      source: text(item.source, `${label}[${index}].source`, 240),
      state: future && state === 'observed' ? 'partial' as const : state,
      observedAt,
      records: Object.freeze(records),
      queries: future ? Object.freeze(queries.map(query => query.state === 'observed'
        ? Object.freeze({ ...query, state: 'partial' as const }) : query)) : queries,
    });
  });
  if (new Set(snapshots.map((item) => item.label.toLowerCase())).size !== snapshots.length) throw new TypeError(`${label} labels must be unique.`);
  return Object.freeze(snapshots);
}

function snapshotProvenance(snapshot: ReturnType<typeof normaliseSnapshots>[number]) {
  return Object.freeze({ label: snapshot.label, source: snapshot.source, state: snapshot.state, observedAt: snapshot.observedAt, queries: snapshot.queries });
}

function recordMatrix(snapshots: ReturnType<typeof normaliseSnapshots>) {
  const keys = [...new Set(snapshots.flatMap((snapshot) => snapshot.queries.map((item) => `${item.owner}\u0000${item.type}`)))].sort();
  return Object.freeze(keys.map((key) => {
    const [recordOwner, type] = key.split('\u0000') as [string, RecordType];
    const observations = snapshots.map((snapshot) => {
      const matches = snapshot.records.filter((item) => item.owner === recordOwner && item.type === type);
      const ttls = matches.map((item) => item.ttl).filter((ttl): ttl is number => ttl !== null);
      return Object.freeze({
        label: snapshot.label, source: snapshot.source, observedAt: snapshot.observedAt,
        state: dnsQueryState(snapshot.queries, recordOwner, type),
        values: Object.freeze([...new Set(matches.map((item) => item.value))].sort()),
        ttlRange: ttls.length ? Object.freeze({
          minimum: Math.min(...ttls),
          maximum: Math.max(...ttls),
        }) : null,
      });
    });
    const complete = observations.filter((item) => item.state === 'observed');
    const signatures = new Set(complete.map((item) => JSON.stringify(item.values)));
    return Object.freeze({
      owner: recordOwner,
      type,
      state: complete.length < 2 || complete.length !== observations.length ? 'insufficient' as const : signatures.size === 1 ? 'aligned' as const : 'different' as const,
      observations: Object.freeze(observations),
    });
  }));
}

function reviewDnssecAutomation(matrix: ReturnType<typeof recordMatrix>) {
  const automation = matrix.filter((row) => ['CDS', 'CDNSKEY', 'CSYNC'].includes(row.type)
    && row.observations.some((item) => item.values.length > 0));
  const byType = (type: RecordType) => automation.find((row) => row.type === type);
  const cds = byType('CDS');
  const cdnskey = byType('CDNSKEY');
  const csync = byType('CSYNC');
  const conflicts = [...new Set(automation.filter(row => row.state === 'different').map(row => row.type))];
  const partial = automation.some(row => row.state === 'insufficient');
  return Object.freeze({
    state: !automation.length ? 'not_observed' as const
      : conflicts.length ? 'conflict' as const
        : partial ? 'partial' as const
          : 'review_ready' as const,
    cdsObserved: Boolean(cds),
    cdnskeyObserved: Boolean(cdnskey),
    csyncObserved: Boolean(csync),
    conflictingTypes: Object.freeze(conflicts),
    detail: !automation.length
      ? 'No CDS, CDNSKEY, or CSYNC record was supplied.'
      : conflicts.length
        ? `Complete authority observations differ for ${conflicts.join(', ')}.`
        : partial
          ? 'Automation records were supplied without enough complete authority observations.'
          : 'Supplied complete authority observations agree for the observed automation records.',
  });
}

function normaliseAcme(value: unknown, apex: string) {
  if (!Array.isArray(value) || value.length > 64) throw new TypeError('acmeDependencies must contain no more than 64 entries.');
  return Object.freeze(value.map((raw, index) => {
    const item = requireRecord(raw, `acmeDependencies[${index}]`);
    exactKeys(item, ACME_KEYS, `acmeDependencies[${index}]`);
    const method = item.method;
    if (method !== 'dns-01' && method !== 'http-01' && method !== 'tls-alpn-01') throw new TypeError(`acmeDependencies[${index}].method is unsupported.`);
    const state = item.state;
    if (state !== 'confirmed' && state !== 'partial' && state !== 'unknown') throw new TypeError(`acmeDependencies[${index}].state is unsupported.`);
    return Object.freeze({
      method,
      owner: owner(item.owner, apex, `acmeDependencies[${index}].owner`),
      target: optionalText(item.target, `acmeDependencies[${index}].target`, 253),
      provider: optionalText(item.provider, `acmeDependencies[${index}].provider`, 120),
      state,
    });
  }));
}

function normaliseCertificate(value: unknown) {
  if (value === null || value === undefined) return null;
  const item = requireRecord(value, 'certificate');
  exactKeys(item, CERTIFICATE_KEYS, 'certificate');
  const state = evidenceState(item.state, 'certificate.state');
  const digest = (candidate: unknown, label: string) => {
    const supplied = optionalText(candidate, label, 80);
    if (supplied && !/^[a-f0-9]{64}$/iu.test(supplied)) throw new TypeError(`${label} must be a SHA-256 hexadecimal digest.`);
    return supplied?.toLowerCase() ?? null;
  };
  const nullableBoolean = (candidate: unknown, label: string) => {
    if (candidate === null || candidate === undefined) return null;
    if (typeof candidate !== 'boolean') throw new TypeError(`${label} must be true, false, or null.`);
    return candidate;
  };
  const embeddedSctCount = item.embeddedSctCount === null || item.embeddedSctCount === undefined
    ? null
    : Number.isSafeInteger(item.embeddedSctCount) && Number(item.embeddedSctCount) >= 0 && Number(item.embeddedSctCount) <= 100
      ? Number(item.embeddedSctCount)
      : (() => { throw new TypeError('certificate.embeddedSctCount is outside its supported range.'); })();
  return Object.freeze({
    state,
    observedAt: timestamp(item.observedAt, 'certificate.observedAt'),
    currentSpkiSha256: digest(item.currentSpkiSha256, 'certificate.currentSpkiSha256'),
    plannedSpkiSha256: digest(item.plannedSpkiSha256, 'certificate.plannedSpkiSha256'),
    mustStaple: nullableBoolean(item.mustStaple, 'certificate.mustStaple'),
    ocspStapled: nullableBoolean(item.ocspStapled, 'certificate.ocspStapled'),
    embeddedSctCount,
  });
}

function reviewCertificate(certificate: ReturnType<typeof normaliseCertificate>) {
  if (!certificate) return Object.freeze({ state: 'not_supplied' as const, observedAt: null, continuity: 'unknown' as const, findings: Object.freeze([]) });
  const continuity = !certificate.currentSpkiSha256 || !certificate.plannedSpkiSha256
    ? 'unknown' as const
    : certificate.currentSpkiSha256 === certificate.plannedSpkiSha256 ? 'retained' as const : 'changes' as const;
  const findings = [
    ...(certificate.mustStaple === true && certificate.ocspStapled !== true
      ? ['The certificate requires OCSP stapling, but stapled-response evidence was not confirmed.'] : []),
    ...(certificate.embeddedSctCount === 0
      ? ['No embedded certificate-transparency timestamp was observed; this does not establish that the certificate was not logged by another mechanism.'] : []),
  ];
  return Object.freeze({ state: certificate.state, observedAt: certificate.observedAt, continuity, findings: Object.freeze(findings) });
}

function normaliseHsts(value: unknown) {
  if (value === null || value === undefined) return null;
  const item = requireRecord(value, 'hsts');
  exactKeys(item, HSTS_KEYS, 'hsts');
  const preloadState = item.preloadState;
  if (preloadState !== 'listed' && preloadState !== 'not_listed' && preloadState !== 'unavailable') throw new TypeError('hsts.preloadState is unsupported.');
  return Object.freeze({
    state: evidenceState(item.state, 'hsts.state'),
    observedAt: timestamp(item.observedAt, 'hsts.observedAt'),
    header: optionalText(item.header, 'hsts.header', 1_024),
    preloadState,
    source: text(item.source, 'hsts.source', 240),
  });
}

function serviceInventory(snapshots: readonly ReturnType<typeof normaliseSnapshots>[number][]) {
  return Object.freeze(snapshots.flatMap((snapshot) => snapshot.records
    .filter((item) => item.type === 'SRV')
    .map((item) => Object.freeze({ owner: item.owner, value: item.value, source: snapshot.source, state: snapshot.state, observedAt: snapshot.observedAt })))
    .sort((left, right) => left.owner.localeCompare(right.owner) || left.value.localeCompare(right.value)));
}

export function reviewDomainChange(inputRaw: unknown, generatedAtValue = new Date().toISOString()) {
  const input = requireRecord(inputRaw, 'Domain change input');
  if (input.schema !== DOMAIN_CHANGE_INPUT_SCHEMA || !SUPPORTED_DOMAIN_CHANGE_INPUT_VERSIONS.includes(input.version as number)) throw new TypeError(`Domain change input must use ${DOMAIN_CHANGE_INPUT_SCHEMA} version 1 or ${DOMAIN_CHANGE_INPUT_VERSION}.`);
  exactKeys(input, ROOT_KEYS, 'Domain change input');
  const generatedAt = timestamp(generatedAtValue, 'generatedAt');
  const apex = domain(input.domain, 'domain');
  const authoritySnapshots = normaliseSnapshots(input.authoritySnapshots ?? [], apex, 'authoritySnapshots', input.version === 1, generatedAt);
  const resolverSnapshots = normaliseSnapshots(input.resolverSnapshots ?? [], apex, 'resolverSnapshots', input.version === 1, generatedAt);
  const authorityMatrix = recordMatrix(authoritySnapshots);
  const resolverMatrix = recordMatrix(resolverSnapshots);
  const acmeDependencies = normaliseAcme(input.acmeDependencies ?? [], apex);
  const certificate = normaliseCertificate(input.certificate);
  const hsts = normaliseHsts(input.hsts);
  const certificateReview = reviewCertificate(certificate);
  const differentAuthorityRows = authorityMatrix.filter((row) => row.state === 'different');
  const differentResolverRows = resolverMatrix.filter((row) => row.state === 'different');
  const insufficientAuthorityRows = authorityMatrix.filter((row) => row.state === 'insufficient');
  const insufficientResolverRows = resolverMatrix.filter((row) => row.state === 'insufficient');
  const observedAuthorityCount = authoritySnapshots.filter((item) => item.state === 'observed').length;
  const observedResolverCount = resolverSnapshots.filter((item) => item.state === 'observed').length;
  const incompleteVantages = [...authoritySnapshots, ...resolverSnapshots].filter((item) => item.state !== 'observed');
  const gateReasons = [
    ...incompleteVantages.filter(item => item.observedAt > generatedAt).map(item => `${item.label} evidence is after the review time.`),
    ...(certificate && certificate.observedAt > generatedAt ? ['Certificate evidence is after the review time.'] : []),
    ...(hsts && hsts.observedAt > generatedAt ? ['HSTS evidence is after the review time.'] : []),
    ...(observedAuthorityCount < 2
      ? ['At least two complete authority observations are required before a domain change can be marked ready.'] : []),
    ...(!authorityMatrix.length
      ? ['No comparable authority record evidence was supplied.'] : []),
    ...differentAuthorityRows.map((row) => `Authority observations differ for ${row.owner} ${row.type}.`),
    ...insufficientAuthorityRows.map((row) => `Authority evidence is insufficient for ${row.owner} ${row.type}.`),
    ...(resolverSnapshots.length > 0 && observedResolverCount < 2
      ? ['Supplied resolver evidence requires at least two complete observations.'] : []),
    ...(resolverSnapshots.length > 0 && !resolverMatrix.length
      ? ['No comparable resolver query evidence was supplied.'] : []),
    ...differentResolverRows.map((row) => `Resolver observations differ for ${row.owner} ${row.type}.`),
    ...insufficientResolverRows.map((row) => `Resolver evidence is insufficient for ${row.owner} ${row.type}.`),
    ...incompleteVantages.map((item) => `${item.label} evidence is ${item.state}.`),
    ...acmeDependencies.filter((item) => item.state !== 'confirmed').map((item) => `${item.method} dependency for ${item.owner} is ${item.state}.`),
    ...(certificate && certificate.state !== 'observed'
      ? [`Certificate evidence is ${certificate.state}.`] : []),
    ...(certificate?.state === 'observed' && certificateReview.continuity === 'unknown'
      ? ['Certificate continuity cannot be reviewed without both current and planned public-key fingerprints.'] : []),
    ...certificateReview.findings,
    ...(hsts && hsts.state !== 'observed'
      ? [`HSTS evidence is ${hsts.state}.`] : []),
    ...(hsts?.state === 'observed' && hsts.preloadState === 'unavailable'
      ? ['HSTS preload evidence is unavailable.'] : []),
  ];
  const reviewRequired = gateReasons.length > 0;
  return Object.freeze({
    schema: DOMAIN_CHANGE_REVIEW_SCHEMA,
    version: DOMAIN_CHANGE_REVIEW_VERSION,
    generatedAt,
    domain: apex,
    state: reviewRequired ? 'review' as const : 'ready' as const,
    sourceObservations: Object.freeze({
      authorities: Object.freeze(authoritySnapshots.map(snapshotProvenance)),
      resolvers: Object.freeze(resolverSnapshots.map(snapshotProvenance)),
    }),
    authoritativeRecordMatrix: authorityMatrix,
    resolverDivergenceMatrix: resolverMatrix,
    dnssecAutomation: reviewDnssecAutomation(authorityMatrix),
    acmeDependencies,
    certificate: certificateReview,
    services: serviceInventory([...authoritySnapshots, ...resolverSnapshots]),
    hsts,
    gate: Object.freeze({
      pass: !reviewRequired,
      reasons: Object.freeze(gateReasons),
    }),
    limitations: Object.freeze([
      'This local review uses only analyst-supplied observations and makes no DNS, HTTP, certificate, certificate-authority, preload-list, or provider request.',
      'Different observations can reflect propagation, caching, split-horizon DNS, resolver policy, or collection timing; they do not establish misconfiguration by themselves.',
      'Only an explicitly observed query can establish an empty answer. Unqueried, partial and unavailable record types are not absence; legacy inputs establish scope only for supplied records. TXT values are represented only by SHA-256 digests.',
      'DNSSEC automation readiness describes CDS, CDNSKEY, and CSYNC publication consistency; it does not validate a cryptographic chain or authorise a registry-side change.',
      'HSTS preload state is an analyst-supplied, source-attributed observation and must be refreshed against the nominated source before a change.',
    ]),
  });
}
