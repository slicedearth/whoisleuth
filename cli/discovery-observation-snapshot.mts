import { createHash } from 'node:crypto';

import type { BulkLookupResult } from './bulk.mts';
import { availabilityState, bulkDnsSummary } from './bulk-output.mts';
import { boundedCliInputError, CliUsageError } from './errors.mts';
import { prepareLocalDocumentWrite } from './local-document-checkpoint.mts';
import { isValidAsciiDomainName } from '../packages/contracts/domain-name.mts';
import { scanBoundedJson } from '../packages/analysis/bounded-json.mts';
import { compactDnsLimited, dnsMailFlags, dnsTimeWithheld } from '../packages/evidence/dns-query-outcome.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';

export const CLI_DISCOVERY_OBSERVATION_SCHEMA = 'whoisleuth.cli.discovery-observation-snapshot';
export const CLI_DISCOVERY_OBSERVATION_VERSION = 2;
export const MAX_DISCOVERY_OBSERVATION_BYTES = 8 * 1024 * 1024;
const MAX_DISCOVERY_OBSERVATIONS = 500;

type Candidate = { domain: unknown };
type Observation = {
  domain: string;
  observedAt: string | null;
  registrationObservedAt: string | null;
  dnsObservedAt: string | null;
  latestAttemptAt: string;
  collectionOrigin: 'current_run' | 'resumed_checkpoint';
  latestAttemptState: 'error' | 'partial' | 'success';
  latestRegistrationState: 'observed' | 'unavailable';
  latestDnsState: string;
  availabilityState: string;
  confidence: string;
  dns: ReturnType<typeof bulkDnsSummary>;
};
type SnapshotDocument = {
  schema: typeof CLI_DISCOVERY_OBSERVATION_SCHEMA;
  version: typeof CLI_DISCOVERY_OBSERVATION_VERSION;
  generatedAt: string;
  configurationDigestSha256: string;
  observationCount: number;
  observations: Observation[];
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function domainValue(value: unknown): string {
  const domain = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!isValidAsciiDomainName(domain, { requireDot: true, requireLowercase: true })) {
    throw new CliUsageError('Discovery observation snapshot contains an invalid domain.');
  }
  return domain;
}

function normalizedTimestamp(value: unknown, label: string, optional = false): string | null {
  if (optional && value === null) return null;
  if (typeof value !== 'string' || value.length > 64 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new CliUsageError(`${label} is invalid.`);
  }
  const normalized = normalizeExplicitIsoTimestamp(value);
  if (normalized) return normalized;
  throw new CliUsageError(`${label} is invalid.`);
}

function latestObservedAt(registrationObservedAt: string | null, dnsObservedAt: string | null): string | null {
  if (!registrationObservedAt) return dnsObservedAt;
  if (!dnsObservedAt) return registrationObservedAt;
  return registrationObservedAt >= dnsObservedAt ? registrationObservedAt : dnsObservedAt;
}

function snapshotConfigurationDigest(configuration: Readonly<{
  domains: readonly string[];
  deep: boolean;
  resolverServers: readonly string[];
}>): string {
  return createHash('sha256').update(JSON.stringify({
    domains: [...configuration.domains],
    mode: configuration.deep ? 'deep' : 'fast',
    resolverServers: [...configuration.resolverServers],
  })).digest('hex');
}

function normalizeDns(value: unknown): Observation['dns'] | null {
  const dns = record(value);
  const stringList = (candidate: unknown, maximum: number) => Array.isArray(candidate)
    ? candidate.flatMap((item) => typeof item === 'string' && item.length <= 500 ? [item] : []).slice(0, maximum)
    : [];
  const nullableBoolean = (candidate: unknown) => typeof candidate === 'boolean' ? candidate : null;
  if (typeof dns.status !== 'string' || !dns.status || dns.status.length > 40
    || /[\u0000-\u001f\u007f]/u.test(dns.status)) return null;
  return {
    status: dns.status,
    a: stringList(dns.a, 100),
    aaaa: stringList(dns.aaaa, 100),
    ns: stringList(dns.ns, 100),
    mx: stringList(dns.mx, 100),
    hasNullMx: nullableBoolean(dns.hasNullMx),
    hasSpf: nullableBoolean(dns.hasSpf),
    hasDmarc: nullableBoolean(dns.hasDmarc),
  };
}

function normalizeObservation(value: unknown): Observation | null {
  const item = record(value);
  const dns = normalizeDns(item.dns);
  try {
    if (!dns
      || !['error', 'partial', 'success'].includes(String(item.latestAttemptState))
      || typeof item.availabilityState !== 'string' || !item.availabilityState || item.availabilityState.length > 40
      || /[\u0000-\u001f\u007f]/u.test(item.availabilityState)
      || typeof item.confidence !== 'string' || !item.confidence || item.confidence.length > 40
      || /[\u0000-\u001f\u007f]/u.test(item.confidence)) return null;
    const declaredObservedAt = normalizedTimestamp(item.observedAt, 'Discovery observation time', true);
    const registrationObservedAt = normalizedTimestamp(item.registrationObservedAt, 'Discovery registration observation time', true);
    const dnsObservedAt = normalizedTimestamp(item.dnsObservedAt, 'Discovery DNS observation time', true);
    const observedAt = latestObservedAt(registrationObservedAt, dnsObservedAt);
    if (declaredObservedAt !== observedAt) return null;
    const latestRegistrationState = item.latestRegistrationState;
    const latestDnsState = item.latestDnsState;
    const collectionOrigin = item.collectionOrigin === undefined
      ? 'current_run'
      : item.collectionOrigin;
    if (!['observed', 'unavailable'].includes(String(latestRegistrationState))
      || !['current_run', 'resumed_checkpoint'].includes(String(collectionOrigin))
      || typeof latestDnsState !== 'string' || !latestDnsState || latestDnsState.length > 40
      || /[\u0000-\u001f\u007f]/u.test(latestDnsState)) return null;
    if (latestRegistrationState === 'observed' && registrationObservedAt === null) return null;
    return {
      domain: domainValue(item.domain),
      observedAt,
      registrationObservedAt,
      dnsObservedAt,
      latestAttemptAt: normalizedTimestamp(item.latestAttemptAt, 'Discovery latest-attempt time') ?? '',
      collectionOrigin: collectionOrigin as Observation['collectionOrigin'],
      latestAttemptState: item.latestAttemptState as Observation['latestAttemptState'],
      latestRegistrationState: latestRegistrationState as Observation['latestRegistrationState'],
      latestDnsState,
      availabilityState: item.availabilityState,
      confidence: item.confidence,
      dns,
    };
  } catch {
    return null;
  }
}

function parseObservationSnapshot(text: string, expectedDigest: string): SnapshotDocument {
  if (Buffer.byteLength(text, 'utf8') > MAX_DISCOVERY_OBSERVATION_BYTES) {
    throw new CliUsageError(`Discovery observation snapshots are limited to ${MAX_DISCOVERY_OBSERVATION_BYTES} bytes.`);
  }
  const normalizedInput = text.replace(/^\uFEFF/u, '');
  let parsed: unknown;
  try {
    scanBoundedJson(normalizedInput);
    parsed = JSON.parse(normalizedInput);
  } catch {
    throw new CliUsageError('Discovery observation snapshot must be valid bounded JSON without duplicate keys.');
  }
  const document = record(parsed);
  const version = typeof document.version === 'number' && Number.isSafeInteger(document.version)
    ? document.version
    : 0;
  if (document.schema !== CLI_DISCOVERY_OBSERVATION_SCHEMA || version !== CLI_DISCOVERY_OBSERVATION_VERSION) {
    throw new CliUsageError(`Discovery observation snapshot must use ${CLI_DISCOVERY_OBSERVATION_SCHEMA} version ${CLI_DISCOVERY_OBSERVATION_VERSION}.`);
  }
  if (document.configurationDigestSha256 !== expectedDigest) {
    throw new CliUsageError('Discovery observation snapshot does not match this candidate set, scan mode, or resolver selection.');
  }
  if (!Array.isArray(document.observations) || document.observations.length > MAX_DISCOVERY_OBSERVATIONS) {
    throw new CliUsageError('Discovery observation snapshot metadata is invalid.');
  }
  const generatedAt = normalizedTimestamp(document.generatedAt, 'Discovery snapshot generation time') ?? '';
  const observations = document.observations.map((item) => normalizeObservation(item));
  if (observations.some((item) => item === null) || document.observationCount !== observations.length) {
    throw new CliUsageError('Discovery observation snapshot contains invalid evidence.');
  }
  const normalized = observations as Observation[];
  if (new Set(normalized.map((item) => item.domain)).size !== normalized.length) {
    throw new CliUsageError('Discovery observation snapshot contains duplicate domains.');
  }
  return {
    schema: CLI_DISCOVERY_OBSERVATION_SCHEMA,
    version: CLI_DISCOVERY_OBSERVATION_VERSION,
    generatedAt,
    configurationDigestSha256: expectedDigest,
    observationCount: normalized.length,
    observations: normalized,
  };
}

type CurrentAttempt = Readonly<{
  observation: Observation;
  registrationObserved: boolean;
  dnsComplete: boolean;
  unavailableComponents: readonly ('dns' | 'registration')[];
  withheld: readonly string[];
}>;

const CONCLUSIVE_AVAILABILITY = new Set(['registered', 'available', 'for_sale', 'expiring']);
const DNS_MATERIAL_FIELDS = ['a', 'aaaa', 'ns', 'mx', 'hasNullMx', 'hasSpf', 'hasDmarc', 'status'] as const;

function comparableValue(value: unknown): unknown {
  return Array.isArray(value) ? [...new Set(value.map((item) => String(item).toLowerCase()))].sort() : value;
}

function dnsMaterial(dns: Observation['dns']): string {
  return JSON.stringify(DNS_MATERIAL_FIELDS.map((field) => comparableValue(dns[field])));
}

function componentRecency(previousAt: string | null | undefined, previousMaterial: string, currentAt: string, currentMaterial: string): 'newer' | 'equal' | 'older' | 'conflicting' {
  if (!previousAt || Date.parse(currentAt) > Date.parse(previousAt)) return 'newer';
  if (Date.parse(currentAt) < Date.parse(previousAt)) return 'older';
  return previousMaterial === currentMaterial ? 'equal' : 'conflicting';
}

/** The snapshot keeps no per-query results, so a limited query makes the retained DNS partial, as in hosted Monitor. */
function observedDns(item: BulkLookupResult): Observation['dns'] {
  const summary = bulkDnsSummary(item);
  const dns = item.ok ? record(record(item.result).availability).dns : null;
  const { hasNullMx, hasSpf, hasDmarc } = dnsMailFlags(dns, summary);
  const status = summary.status === 'success' && compactDnsLimited(dns) ? 'partial' : summary.status;
  return Object.assign({}, summary, { status, hasNullMx, hasSpf, hasDmarc });
}

function currentAttempt(
  domain: string,
  item: BulkLookupResult,
  previous: Observation | undefined,
  generatedAt: string,
  deep: boolean,
): CurrentAttempt {
  const suppliedObservedAt = item.observedAt === null || item.observedAt === undefined
    ? null
    : normalizedTimestamp(item.observedAt, 'Discovery checkpoint observation time');
  if (item.collectionOrigin === 'resumed_checkpoint' && !suppliedObservedAt) {
    throw new CliUsageError('Discovery resume requires a valid observation time for retained checkpoint evidence.');
  }
  const attemptAt = suppliedObservedAt ?? generatedAt;
  const availability = item.ok ? record(record(item.result).availability) : {};
  const currentAvailabilityState = availabilityState(item) || 'unknown';
  const registrationObserved = item.ok && CONCLUSIVE_AVAILABILITY.has(currentAvailabilityState);
  const currentConfidence = registrationObserved && typeof availability.confidence === 'string'
    ? availability.confidence.replace(/[\u0000-\u001f\u007f]+/gu, ' ').trim().slice(0, 40) || 'unknown'
    : 'unknown';
  const currentDns = observedDns(item);
  const dnsComplete = deep && currentDns.status === 'success';
  // The attempt time dates an answer only when the answer has not refused its own.
  const dnsRetainable = deep && currentDns.status === 'partial' && !dnsTimeWithheld(record(availability.dns));
  const previousDnsRetainable = previous && ['partial', 'success'].includes(previous.dns.status);
  const registrationRecency = componentRecency(previous?.registrationObservedAt,
    JSON.stringify([previous?.availabilityState, previous?.confidence]), attemptAt,
    JSON.stringify([currentAvailabilityState, currentConfidence]));
  const dnsRecency = componentRecency(previous?.dnsObservedAt, previous ? dnsMaterial(previous.dns) : '', attemptAt, dnsMaterial(currentDns));
  const registrationAdmitted = registrationObserved && ['newer', 'equal'].includes(registrationRecency);
  const dnsAdmitted = (dnsComplete || (dnsRetainable && !previousDnsRetainable)) && ['newer', 'equal'].includes(dnsRecency);
  const dns = dnsAdmitted
    ? dnsRecency === 'equal' && previous ? previous.dns : currentDns
    : previousDnsRetainable ? previous.dns : currentDns;
  const registrationObservedAt = registrationAdmitted ? attemptAt : previous?.registrationObservedAt ?? null;
  const dnsObservedAt = dnsAdmitted
    ? attemptAt
    : previous?.dnsObservedAt ?? null;
  const unavailableComponents: Array<'dns' | 'registration'> = [];
  if (!registrationAdmitted) unavailableComponents.push('registration');
  if (deep && !(dnsComplete && dnsAdmitted)) unavailableComponents.push('dns');
  const attemptState: Observation['latestAttemptState'] = !item.ok
    ? 'error'
    : unavailableComponents.length ? 'partial' : 'success';
  const confidence = registrationAdmitted
    ? currentConfidence
    : previous?.confidence ?? 'unknown';
  const retainedAvailabilityState = registrationAdmitted
    ? currentAvailabilityState
    : previous?.availabilityState ?? 'unknown';
  return {
    registrationObserved: registrationAdmitted,
    dnsComplete: dnsComplete && dnsAdmitted,
    unavailableComponents,
    withheld: [
      ...(registrationObserved && !registrationAdmitted ? [`${registrationRecency === 'older' ? 'Older' : 'Conflicting equal-time'} registration observations`] : []),
      ...((dnsComplete || dnsRetainable) && ['older', 'conflicting'].includes(dnsRecency) ? [`${dnsRecency === 'older' ? 'Older' : 'Conflicting equal-time'} DNS observations`] : []),
    ],
    observation: {
      domain,
      observedAt: latestObservedAt(registrationObservedAt, dnsObservedAt),
      registrationObservedAt,
      dnsObservedAt,
      latestAttemptAt: attemptAt,
      collectionOrigin: item.collectionOrigin ?? 'current_run',
      latestAttemptState: attemptState,
      latestRegistrationState: registrationAdmitted ? 'observed' : 'unavailable',
      latestDnsState: deep ? currentDns.status : 'not_requested',
      availabilityState: retainedAvailabilityState,
      confidence,
      dns,
    },
  };
}

// A failed attempt can still carry an earlier complete baseline. A partial answer never supplies one.
function usableBaseline(previous: Observation) {
  return {
    registration: previous.registrationObservedAt !== null && CONCLUSIVE_AVAILABILITY.has(previous.availabilityState),
    dns: previous.dnsObservedAt !== null && previous.dns.status === 'success',
  };
}

function materialChanges(previous: Observation, current: Observation, attempt: Pick<CurrentAttempt, 'dnsComplete' | 'registrationObserved'> = {
  dnsComplete: current.latestDnsState === 'success',
  registrationObserved: current.latestRegistrationState === 'observed',
}) {
  const baseline = usableBaseline(previous);
  const changes: Array<{ field: string; before: unknown; after: unknown }> = [];
  const compare = (field: string, before: unknown, after: unknown) => {
    if (JSON.stringify(comparableValue(before)) !== JSON.stringify(comparableValue(after))) changes.push({ field, before, after });
  };
  if (attempt.registrationObserved && baseline.registration) {
    compare('availabilityState', previous.availabilityState, current.availabilityState);
    compare('confidence', previous.confidence, current.confidence);
  }
  if (attempt.dnsComplete && baseline.dns) {
    for (const field of DNS_MATERIAL_FIELDS) {
      compare(`dns.${field}`, previous.dns[field], current.dns[field]);
    }
  }
  return changes;
}

async function updateDiscoveryObservationSnapshot(
  path: string,
  candidates: readonly Candidate[],
  items: readonly BulkLookupResult[],
  configuration: Readonly<{ deep: boolean; resolverServers: readonly string[] }>,
  generatedAt: string,
) {
  if (!path || path.length > 1024 || /[\u0000-\u001f\u007f]/u.test(path)) {
    throw new CliUsageError('Discovery observation snapshot path must be bounded text without control characters.');
  }
  if (candidates.length !== items.length || candidates.length > MAX_DISCOVERY_OBSERVATIONS) {
    throw new CliUsageError(`Discovery observation snapshots support at most ${MAX_DISCOVERY_OBSERVATIONS} aligned results.`);
  }
  const currentGeneratedAt = normalizedTimestamp(generatedAt, 'Discovery observation generation time') ?? '';
  const domains = candidates.map((candidate) => domainValue(candidate.domain));
  const digest = snapshotConfigurationDigest({ domains, ...configuration });
  const owned = await prepareLocalDocumentWrite({
    destination: path, source: null, force: true, label: 'Discovery observation snapshot',
    maximumInputBytes: MAX_DISCOVERY_OBSERVATION_BYTES, maximumOutputBytes: MAX_DISCOVERY_OBSERVATION_BYTES,
  }).catch(error => { throw boundedCliInputError(error, 'Discovery observation snapshot'); });
  let report: Awaited<ReturnType<typeof publishObservationSnapshot>> | undefined;
  try {
    report = await publishObservationSnapshot(owned, domains, items, configuration.deep, currentGeneratedAt, digest);
  } finally {
    if (await owned.release()) {
      if (!report) throw new CliUsageError('Discovery observation snapshot lease cleanup could not be verified.');
      report.limitations.push('Snapshot saved, but its file lease cleanup could not be verified. Inspect the selected directory.');
    }
  }
  return report;
}

async function publishObservationSnapshot(
  owned: Awaited<ReturnType<typeof prepareLocalDocumentWrite>>,
  domains: readonly string[], items: readonly BulkLookupResult[], deep: boolean,
  currentGeneratedAt: string, digest: string,
) {
  const priorText = owned.destinationInput;
  const prior = priorText === null ? null : parseObservationSnapshot(priorText, digest);
  const priorByDomain = new Map((prior?.observations || []).map((item) => [item.domain, item]));
  if (new Set(domains).size !== domains.length || (prior && (priorByDomain.size !== domains.length || domains.some(domain => !priorByDomain.has(domain))))) {
    throw new CliUsageError('Discovery observation snapshot members do not match this candidate set.');
  }
  const observations: Observation[] = [];
  let unchanged = 0, firstUsable = 0;
  const changed: Array<{ domain: string; changes: ReturnType<typeof materialChanges> }> = [];
  const unavailable: string[] = [];
  const unavailableComponents: Array<{ domain: string; components: readonly ('dns' | 'registration')[] }> = [];
  const withheld = new Map<string, number>();
  for (let index = 0; index < domains.length; index++) {
    const domain = domains[index];
    const item = items[index];
    if (!domain || !item) throw new CliUsageError('Discovery observation snapshot alignment failed.');
    const previous = priorByDomain.get(domain);
    const attempt = currentAttempt(domain, item, previous, currentGeneratedAt, deep);
    const current = attempt.observation;
    for (const reason of attempt.withheld) withheld.set(reason, (withheld.get(reason) ?? 0) + 1);
    if (attempt.unavailableComponents.length) {
      unavailable.push(domain);
      unavailableComponents.push({ domain, components: attempt.unavailableComponents });
    }
    observations.push(current);
    if (previous) {
      const baseline = usableBaseline(previous);
      const changes = materialChanges(previous, current, attempt);
      if ((attempt.registrationObserved && !baseline.registration) || (attempt.dnsComplete && !baseline.dns)) firstUsable++;
      if (changes.length) changed.push({ domain, changes });
      else if (!attempt.unavailableComponents.length && baseline.registration && (!deep || baseline.dns)) unchanged++;
    }
  }
  const document: SnapshotDocument = {
    schema: CLI_DISCOVERY_OBSERVATION_SCHEMA,
    version: CLI_DISCOVERY_OBSERVATION_VERSION,
    generatedAt: currentGeneratedAt,
    configurationDigestSha256: digest,
    observationCount: observations.length,
    observations,
  };
  const content = `${JSON.stringify(document, null, 2)}\n`;
  if (Buffer.byteLength(content, 'utf8') > MAX_DISCOVERY_OBSERVATION_BYTES) {
    throw new CliUsageError(`Discovery observation snapshots are limited to ${MAX_DISCOVERY_OBSERVATION_BYTES} bytes.`);
  }
  await owned.publish(content);
  return {
    baselineCreated: prior === null,
    previousGeneratedAt: prior?.generatedAt ?? null,
    currentGeneratedAt,
    changed,
    unavailable,
    unavailableComponents,
    unchanged,
    limitations: [
      'Only bounded registration-state and DNS summaries are retained; raw registry records, contacts, page contents, and request details are excluded.',
      'Registration and DNS retain separate observation times. Failed, incomplete, older or conflicting equal-time components preserve the prior usable baseline and are unavailable for a new comparison, not evidence of removal.',
      ...(firstUsable ? [`Domains with a newly usable component: ${firstUsable}. This establishes a baseline, not a change or agreement for that component.`] : []),
      ...[...withheld].map(([reason, count]) => `${reason}: ${count}. The retained component baseline was not replaced.`),
      'Material differences are observation changes for analyst review and do not establish ownership, control, intent, safety, or maliciousness.',
    ],
  };
}

export {
  materialChanges,
  parseObservationSnapshot,
  snapshotConfigurationDigest,
  updateDiscoveryObservationSnapshot,
};
