import { Buffer } from 'node:buffer';
import { latestObservationCohort } from '../packages/evidence/latest-observations.mts';
import { canonicalCaaRecord, canonicalDsRecord, canonicalMxRecord, canonicalDomainControlRecords, canonicalPostureRecords } from '../packages/evidence/domain-control-runtime.mts';
import { normalizeExplicitIsoTimestamp } from '../packages/evidence/observation.mts';
import { registrationClockRejected } from '../packages/evidence/registry-dates.mts';
import { postureTransferRestriction } from '../packages/evidence/domain-posture-context.mts';
import { lookupObservationHostname } from '../packages/evidence/lookup-target.mts';
import { MAX_DOMAIN_CONTROL_INPUT_RECORDS, PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION } from '../packages/contracts/domain-control-manifest.mts';

import {
  scanBoundedJson,
} from '../packages/analysis/bounded-json.mts';
import {
  CLI_DOMAIN_CONTROL_REVIEW_INPUT_KEYS,
  CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
  CLI_DOMAIN_CONTROL_REVIEW_LIMITATIONS,
  CLI_DOMAIN_CONTROL_REVIEW_SCHEMA,
  CLI_DOMAIN_CONTROL_REVIEW_VERSION,
  PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_VERSION,
  SUPPORTED_CLI_DOMAIN_CONTROL_REVIEW_VERSIONS,
  DOMAIN_CONTROL_REVIEW_VERSION,
  MAX_DOMAIN_CONTROL_REVIEW_INPUT_BYTES,
  MAX_DOMAIN_CONTROL_REVIEW_JSON_DEPTH,
  MAX_DOMAIN_CONTROL_REVIEW_JSON_KEYS,
  MAX_DOMAIN_CONTROL_REVIEW_JSON_VALUES,
  MAX_DOMAIN_CONTROL_REVIEW_LOOKUPS,
  MIN_DOMAIN_CONTROL_REVIEW_LOOKUPS,
  type DomainControlReviewField,
} from '../packages/contracts/domain-control-review.mts';
import {
  MAX_FLIGHT_RECORDER_VALUES,
  DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS,
  mergeConcurrentDomainControlFields,
  type DomainControlFlightRecorderField,
  type DomainControlFlightRecorderObservation,
  type DomainControlObservationState,
} from '../lib/domain-control-flight-recorder.mts';
import {
  DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
  reviewDomainControlManifest,
  verifyDomainControlManifest,
  type DomainControlManifest,
} from '../lib/domain-control-manifest.mts';
import {
  publishedValueLimited, registrationPublicationMatchesDomain, whoisPublicationLeads,
} from '../packages/evidence/registration-nameservers.mts';
import { HOMEPAGE_CLI_LOOKUP_VERSION } from '../packages/contracts/cli-lookup.mts';
import { CliUsageError } from './errors.mts';
import { parseSavedLookupDocument, type SavedLookupDocument, type UnknownRecord } from './saved-lookup.mts';

export {
  CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
  CLI_DOMAIN_CONTROL_REVIEW_SCHEMA,
  CLI_DOMAIN_CONTROL_REVIEW_VERSION,
  MAX_DOMAIN_CONTROL_REVIEW_INPUT_BYTES,
  MAX_DOMAIN_CONTROL_REVIEW_JSON_DEPTH,
  MAX_DOMAIN_CONTROL_REVIEW_JSON_KEYS,
  MAX_DOMAIN_CONTROL_REVIEW_JSON_VALUES,
  MAX_DOMAIN_CONTROL_REVIEW_LOOKUPS,
};

const CLI_REVIEW_INPUT_KEY_SET = new Set<string>(CLI_DOMAIN_CONTROL_REVIEW_INPUT_KEYS);

type Field = DomainControlFlightRecorderObservation['fields'][number];

export const DOMAIN_CONTROL_REVIEW_SOURCE_FIELDS: Readonly<Partial<Record<DomainControlFlightRecorderField, DomainControlReviewField>>> = Object.freeze({
  registry_nameservers: 'nameservers', delegation_ds: 'ds', mail_exchangers: 'mx', caa_policy: 'caa',
  tls_certificate: 'tlsIssuer', tls_public_key: 'tlsSpkiSha256', registrar_lock: 'registrarLock',
});

function record(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function state(value: unknown): DomainControlObservationState {
  const normalized = typeof value === 'string' ? value.toLowerCase() : '';
  if (normalized === 'success' || normalized === 'complete') return 'observed';
  if (normalized === 'partial' || normalized === 'not_found') return 'partial';
  if (normalized === 'unsupported' || normalized === 'not_applicable') return 'unsupported';
  return 'unavailable';
}

function text(value: unknown, maximum = 500): string | null {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  const normalized = value.trim();
  return normalized || null;
}

function sourceClock(...values: unknown[]): string | null {
  const declared = values.filter((value) => value !== undefined && value !== null);
  const times = declared.map(normalizeExplicitIsoTimestamp);
  return times.length && times.every((time) => time !== null && time === times[0]) ? times[0]! : null;
}

function sourceState(value: UnknownRecord): DomainControlObservationState {
  const result = state(value.status);
  return result === 'observed' && (value.complete === false || value.truncated === true) ? 'partial' : result;
}

function dnsRecordState(dns: UnknownRecord, name: string): DomainControlObservationState {
  const query = record(record(dns.diagnostics)[name]);
  if (!Object.keys(query).length) return sourceState(dns);
  const values = record(dns.records)[name];
  const contradictoryAbsence = query.status === 'not_found' && Array.isArray(values) && values.length > 0;
  if ((query.status === 'success' || query.status === 'not_found') && query.truncated === false && query.discarded === 0
    && !contradictoryAbsence && (query.error === undefined || query.error === null)) return 'observed';
  return state(query.status) === 'observed' || query.status === 'not_found' ? 'partial' : state(query.status);
}

function field(
  id: DomainControlFlightRecorderField,
  source: string,
  sourceState: DomainControlObservationState,
  values: readonly string[],
  observedAt: string | null,
): Field {
  return Object.freeze({ id, source, state: sourceState, values: Object.freeze([...values].sort()), observedAt });
}

function recordField(
  id: DomainControlFlightRecorderField,
  source: string,
  sourceState: DomainControlObservationState,
  input: unknown,
  normalize: (value: unknown) => string,
  observedAt: string | null,
): Field {
  const rows = Array.isArray(input) ? input.slice(0, MAX_DOMAIN_CONTROL_INPUT_RECORDS) : [];
  const values = new Set<string>();
  let invalid = Array.isArray(input) || (input === undefined && sourceState !== 'observed') ? 0 : 1;
  for (const row of rows) {
    let value = '';
    try {
      value = normalize(row);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    if (value) values.add(value);
    else invalid += 1;
  }
  const sorted = [...values].sort();
  const omitted = Math.max(0, (Array.isArray(input) ? input.length : 0) - rows.length)
    + Math.max(0, sorted.length - MAX_FLIGHT_RECORDER_VALUES);
  return field(
    id,
    invalid || omitted ? `${source} (${invalid} invalid; ${omitted} omitted records)` : source,
    sourceState === 'observed' && (invalid || omitted) ? 'partial' : sourceState,
    sorted.slice(0, MAX_FLIGHT_RECORDER_VALUES),
    observedAt,
  );
}

function diagnostic(document: SavedLookupDocument, key: string): DomainControlObservationState {
  return sourceState(record(record(document.diagnostics)[key]));
}

function registryClock(document: SavedLookupDocument, key: 'rdap' | 'whois'): string | null {
  const detail = record(record(document.diagnostics)[key]);
  if (registrationClockRejected(key, detail)) return null;
  const publication = record(document[key]);
  const named = key === 'rdap' ? 'fetchedAt' : 'queriedAt';
  return sourceClock(detail.observedAt, detail[named], publication.observedAt, publication[named]);
}

/** A publication that does not name the domain, or an omission that affects the value, leaves the observation incomplete. */
function publicationState(document: SavedLookupDocument, key: 'rdap' | 'whois', field: Parameters<typeof publishedValueLimited>[1]): DomainControlObservationState {
  const result = diagnostic(document, key);
  const parsed = record(record(document[key]).parsed);
  const name = key === 'rdap' ? parsed.domain : parsed.domainName;
  // Lookups saved before version 3 are still read when the publication gives no name at all.
  const unidentified = (name != null || document.version > HOMEPAGE_CLI_LOOKUP_VERSION)
    && !registrationPublicationMatchesDomain(name, document.registrableDomain);
  return result === 'observed' && (unidentified || publishedValueLimited(parsed, field)) ? 'partial' : result;
}

function registryParsed(document: SavedLookupDocument): Readonly<{ key: 'rdap' | 'whois'; parsed: UnknownRecord; source: string; observedAt: string | null }> {
  const rdap = record(record(document.rdap).parsed);
  const whois = record(record(document.whois).parsed);
  if (diagnostic(document, 'rdap') === 'observed' && Object.keys(rdap).length
    && !whoisPublicationLeads(document.registrableDomain, rdap.domain, whois.domainName)) {
    return { key: 'rdap', parsed: rdap, source: 'Registry RDAP', observedAt: registryClock(document, 'rdap') };
  }
  return { key: 'whois', parsed: whois, source: 'WHOIS', observedAt: registryClock(document, 'whois') };
}

function lockValue(parsed: UnknownRecord): string | null {
  const input = parsed.statuses ?? parsed.status;
  const statuses = Array.isArray(input) ? canonicalPostureRecords('registration_lock', input) : null;
  return statuses ? postureTransferRestriction(statuses) : null;
}

function pageIdentityValue(availability: UnknownRecord): string[] {
  const identity = record(availability.pageIdentity);
  const components = [
    text(identity.bodySha256, 64),
    text(identity.faviconHash, 128),
    text(identity.title, 240),
  ].filter((item): item is string => Boolean(item));
  return components.length ? [components.join(' | ')] : [];
}

function serviceHostname(document: SavedLookupDocument): string | null {
  // Historical saved Lookups collected supporting evidence at the registration
  // domain unless availability retained a more specific scope. Never use query.
  return lookupObservationHostname({ domain: document.registrableDomain, ...record(document.availability) });
}

export function domainControlObservationFromSavedLookup(
  document: SavedLookupDocument,
  domain = document.registrableDomain,
): DomainControlFlightRecorderObservation {
  const availability = record(document.availability);
  const observedHostname = serviceHostname(document);
  const dns = record(availability.dns);
  const dnsRecords = record(dns.records);
  const dnsAt = sourceClock(dns.observedAt, dns.checkedAt);
  const delegation = record(dns.delegation);
  const delegationHostname = delegation.domain === undefined
    ? observedHostname === document.registrableDomain ? observedHostname : null
    : lookupObservationHostname({ domain: delegation.domain });
  const delegationRecords = record(delegation.records);
  const tls = record(availability.tls);
  const tlsState = sourceState(tls);
  const tlsAt = sourceClock(tls.observedAt, tls.checkedAt);
  const certificate = record(tls.certificate);
  const publicKey = record(certificate.publicKey);
  const http = record(availability.http);
  const registry = registryParsed(document);
  const rdapParsed = record(record(document.rdap).parsed);
  const rdapAt = registryClock(document, 'rdap');
  const scalar = (id: DomainControlFlightRecorderField, source: string, status: DomainControlObservationState, value: unknown, observedAt: string | null, maximum = 500) =>
    recordField(id, source, status, [value], (item) => text(item, maximum) ?? '', observedAt);
  const hostname = (value: unknown) => canonicalDomainControlRecords([value], 'nameservers')[0] ?? '';
  const identity = record(availability.pageIdentity);
  const identityValues = pageIdentityValue(availability);
  const registrationFields: Field[] = [
    scalar('registrar', registry.source, publicationState(document, registry.key, 'registrar'), record(registry.parsed.registrar).name ?? registry.parsed.registrar, registry.observedAt, 300),
    scalar('registrar_lock', registry.source, publicationState(document, registry.key, 'statuses'), lockValue(registry.parsed), registry.observedAt, 20),
    scalar('registry_dnssec', 'Registry RDAP', publicationState(document, 'rdap', 'dnssec'), rdapParsed.dnssec, rdapAt, 80),
    recordField('registry_nameservers', 'Registry RDAP', publicationState(document, 'rdap', 'nameservers'), rdapParsed.nameservers, hostname, rdapAt),
    recordField('whois_nameservers', 'WHOIS', publicationState(document, 'whois', 'nameservers'), record(record(document.whois).parsed).nameservers, hostname, registryClock(document, 'whois')),
  ];
  const serviceFields: Field[] = [
    recordField('delegated_nameservers', 'DNS NS', dnsRecordState(dns, 'ns'), dnsRecords.ns, hostname, dnsAt),
    recordField('mail_exchangers', 'DNS MX', dnsRecordState(dns, 'mx'), dnsRecords.mx, canonicalMxRecord, dnsAt),
    recordField('caa_policy', 'DNS CAA', dnsRecordState(dns, 'caa'), dnsRecords.caa, canonicalCaaRecord, dnsAt),
    scalar('tls_certificate', 'TLS', tlsState, certificate.fingerprintSha256 ?? tls.fingerprintSha256, tlsAt, 128),
    scalar('tls_public_key', 'TLS', tlsState, publicKey.fingerprintSha256 ?? tls.spkiSha256, tlsAt, 128),
    scalar('http_origin', 'HTTP', sourceState(http), http.finalOrigin, sourceClock(http.observedAt, http.checkedAt)),
    field('page_identity', 'Static page identity', sourceState(identity) === 'observed' && !identityValues.length ? 'partial' : sourceState(identity), identityValues, sourceClock(identity.observedAt)),
  ];
  const fields = mergeConcurrentDomainControlFields([
    domain === document.registrableDomain ? registrationFields : [],
    domain === observedHostname ? serviceFields : [],
    domain === delegationHostname ? [recordField('delegation_ds', 'DNS delegation',
      Object.hasOwn(delegationRecords, 'ds') ? sourceState(delegation) : 'unsupported',
      delegationRecords.ds, canonicalDsRecord, sourceClock(delegation.observedAt))] : [],
  ]);
  return Object.freeze({
    domain, capturedAt: document.generatedAt, collectionDepth: document.mode,
    fields: Object.freeze(fields.map((item) => item.state === 'observed' && item.observedAt !== null
      && Date.parse(item.observedAt) > Date.parse(document.generatedAt) ? Object.freeze({ ...item, state: 'partial' as const }) : item)),
  });
}

function reviewFields(document: SavedLookupDocument, observation: DomainControlFlightRecorderObservation): Field[] {
  return observation.fields.map((candidate) => {
    if (candidate.id !== 'tls_certificate') return candidate;
    const issuer = record(record(record(document.availability).tls).certificate).issuer;
    const value = record(issuer);
    const commonNames = Array.isArray(value.commonNames) ? value.commonNames : [];
    const organisationNames = Array.isArray(value.organizationNames) ? value.organizationNames : [];
    return recordField(candidate.id, candidate.source, candidate.state,
      [commonNames[0] ?? organisationNames[0] ?? issuer], (item) => text(item, 300) ?? '', candidate.observedAt);
  });
}

export function buildCliDomainControlReview(inputText: string, generatedAt = new Date().toISOString()) {
  const reviewTime = normalizeExplicitIsoTimestamp(generatedAt);
  if (!reviewTime) throw new CliUsageError('Domain-control review time must include a valid explicit timezone.');
  generatedAt = reviewTime;
  if (Buffer.byteLength(inputText, 'utf8') > MAX_DOMAIN_CONTROL_REVIEW_INPUT_BYTES) {
    throw new CliUsageError(`Domain-control review input is limited to ${MAX_DOMAIN_CONTROL_REVIEW_INPUT_BYTES} bytes.`);
  }
  const normalizedInput = inputText.replace(/^\uFEFF/u, '');
  try {
    scanBoundedJson(normalizedInput, {
      maximumDepth: MAX_DOMAIN_CONTROL_REVIEW_JSON_DEPTH,
      maximumKeys: MAX_DOMAIN_CONTROL_REVIEW_JSON_KEYS,
      maximumValues: MAX_DOMAIN_CONTROL_REVIEW_JSON_VALUES,
    });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : '';
    if (detail === 'Artefact input is not valid JSON.') {
      throw new CliUsageError('Domain-control review input must be valid JSON.');
    }
    const boundedDetail = detail.replace(/^Artefact JSON /u, '');
    throw new CliUsageError(boundedDetail
      ? `Domain-control review input ${boundedDetail}`
      : 'Domain-control review input must be valid JSON.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(normalizedInput);
  } catch {
    throw new CliUsageError('Domain-control review input must be valid JSON.');
  }
  const input = record(parsed);
  if (input.schema !== CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA
    || !SUPPORTED_CLI_DOMAIN_CONTROL_REVIEW_VERSIONS.some((version) => version === input.version)
    || !Array.isArray(input.lookups)) {
    throw new CliUsageError(`Domain-control review input must use ${CLI_DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA} version ${CLI_DOMAIN_CONTROL_REVIEW_VERSION}.`);
  }
  if (Object.keys(input).some((key) => !CLI_REVIEW_INPUT_KEY_SET.has(key))) {
    throw new CliUsageError('Domain-control review input contains an unsupported field.');
  }
  if (input.lookups.length < MIN_DOMAIN_CONTROL_REVIEW_LOOKUPS
    || input.lookups.length > MAX_DOMAIN_CONTROL_REVIEW_LOOKUPS) {
    throw new CliUsageError(`Domain-control review requires from ${MIN_DOMAIN_CONTROL_REVIEW_LOOKUPS} to ${MAX_DOMAIN_CONTROL_REVIEW_LOOKUPS} saved Lookup documents.`);
  }
  const manifest = verifyDomainControlManifest(input.manifest);
  if (input.version === PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_VERSION && manifest.version !== PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION) {
    throw new CliUsageError(`Public domain-control review input version ${PUBLIC_CLI_DOMAIN_CONTROL_REVIEW_VERSION} requires manifest version ${PUBLIC_DOMAIN_CONTROL_MANIFEST_VERSION}.`);
  }
  const lookups = input.lookups.map((item, index) => parseSavedLookupDocument(JSON.stringify(item), { label: `Lookup ${index + 1}` }));
  const byDomain = new Map<string, SavedLookupDocument[]>();
  for (const lookup of lookups) {
    const domains = new Set([lookup.registrableDomain, serviceHostname(lookup)]);
    for (const domain of domains) {
      if (domain === null) continue;
      const group = byDomain.get(domain) ?? [];
      group.push(lookup);
      byDomain.set(domain, group);
    }
  }
  const retainedLookups = new Set<SavedLookupDocument>();
  const selected = [...byDomain.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([domain, documents]) => {
    const candidates = documents.map((document) => {
      const observation = domainControlObservationFromSavedLookup(document, domain);
      return { document, observation, reviewFields: reviewFields(document, observation) };
    });
    const currentCaptures = new Set<(typeof candidates)[number]>();
    const currentFields: (readonly Field[])[] = [];
    const currentReviewFields: (readonly Field[])[] = [];
    for (const id of DOMAIN_CONTROL_FLIGHT_RECORDER_FIELDS) {
      const eligible = candidates.filter(candidate => candidate.observation.fields.some(item => item.id === id));
      const latest = latestObservationCohort(eligible, candidate => candidate.document.generatedAt);
      for (const capture of latest.latest) {
        currentCaptures.add(capture);
        retainedLookups.add(capture.document);
        currentFields.push(capture.observation.fields.filter(item => item.id === id));
        currentReviewFields.push(capture.reviewFields.filter(item => item.id === id));
      }
    }
    const captures = [...currentCaptures];
    const cohort = latestObservationCohort(captures, capture => capture.document.generatedAt);
    const first = captures[0];
    if (!first || !cohort.observedAt || cohort.undated.length) throw new CliUsageError('Saved Lookup observation times could not be ordered.');
    const mergedFields = mergeConcurrentDomainControlFields(currentFields);
    const futureCapture = Date.parse(cohort.observedAt) > Date.parse(generatedAt);
    const observation: DomainControlFlightRecorderObservation = Object.freeze({
      domain,
      capturedAt: cohort.observedAt,
      collectionDepth: captures.every((capture) => capture.observation.collectionDepth === first.observation.collectionDepth)
        ? first.observation.collectionDepth : 'unknown',
      fields: futureCapture ? mergedFields.map((field) => ({ ...field, state: 'partial' as const })) : mergedFields,
    });
    const fields = mergeConcurrentDomainControlFields(currentReviewFields);
    return { observation, reviewFields: futureCapture || observation.collectionDepth === 'unknown'
      ? fields.map((field) => ({ ...field, state: 'partial' as const })) : fields };
  });
  const observations = selected.map((item) => item.observation);
  const review = reviewDomainControlManifest({
    schema: DOMAIN_CONTROL_REVIEW_INPUT_SCHEMA,
    version: DOMAIN_CONTROL_REVIEW_VERSION,
    manifest,
    observations: selected.map(({ observation, reviewFields: fields }) => ({
      domain: observation.domain,
      fields: Object.fromEntries(fields.flatMap((candidate) => {
        const target = DOMAIN_CONTROL_REVIEW_SOURCE_FIELDS[candidate.id];
        if (!target) return [];
        return [[target, { state: candidate.state, values: candidate.values, source: candidate.source, observedAt: candidate.observedAt }]];
      })),
    })),
  }, generatedAt);
  return Object.freeze({
    schema: CLI_DOMAIN_CONTROL_REVIEW_SCHEMA,
    version: CLI_DOMAIN_CONTROL_REVIEW_VERSION,
    generatedAt,
    review,
    observations: Object.freeze(observations),
    input: Object.freeze({
      lookupsReceived: lookups.length,
      latestDomainObservations: observations.length,
      ignoredHistoricalLookups: lookups.length - retainedLookups.size,
    }),
    limitations: CLI_DOMAIN_CONTROL_REVIEW_LIMITATIONS,
  });
}

export function formatCliDomainControlReview(document: ReturnType<typeof buildCliDomainControlReview>): string {
  const review = document.review;
  return [
    'Domain-control evidence review',
    `State       ${review.state}`,
    `Domains     ${review.domains.length}`,
    `Lookups     ${document.input.lookupsReceived}`,
    `Drift       ${review.counts.drift ?? 0}`,
    `Due         ${review.counts.due ?? 0}`,
    `Incomplete  ${(review.counts.partial ?? 0) + (review.counts.unavailable ?? 0) + (review.counts.unsupported ?? 0)}`,
    '',
    ...review.domains.map((item) => `${item.domain}  ${item.state}`),
    '',
    ...document.limitations.map((item) => `Limitation: ${item}`),
    '',
  ].join('\n');
}
