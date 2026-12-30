import { normalizeDomain } from '../evidence/domain-name.mts';
import { openOrCreateCase, updateCase } from '../cases/case-record-operations.mts';
import type { CaseRecord } from '../cases/case-model.mts';
import { canonicalRegistrableDomain } from '../analysis/registrable-domain.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { canonicalArtifactJsonV2 } from '../evidence/artifact-integrity.mts';
import { sha256IdentityHex } from '../evidence/record-identity.mts';
import {
  MAX_RESPONSE_LABEL_LENGTH,
  MAX_RESPONSE_VALUE_LENGTH,
  MAX_RESPONSE_LIMITATION_LENGTH,
  normalizeCaseEvidencePins,
  normalizeCaseSightings,
} from '../cases/case-response-model.mts';
import {
  EXTERNAL_FINDINGS_SCHEMA,
  EXTERNAL_FINDINGS_VERSION,
  MAX_EXTERNAL_FINDING_DOMAINS,
  MAX_EXTERNAL_FINDING_LIMITATIONS,
  MAX_EXTERNAL_FINDING_LIMITATION_LENGTH,
  MAX_EXTERNAL_FINDINGS,
  MAX_EXTERNAL_FINDINGS_IMPORT_BYTES,
  MAX_EXTERNAL_FINDINGS_PER_DOMAIN,
} from '../contracts/external-observation-interchange.mts';
import { hasUnsafeRetainedText } from './retained-text.mts';
import { readInfrastructureObservation, type InfrastructureObservation } from '../investigation/infrastructure-observation.mts';

export {
  EXTERNAL_FINDINGS_SCHEMA,
  EXTERNAL_FINDINGS_VERSION,
  MAX_EXTERNAL_FINDING_DOMAINS,
  MAX_EXTERNAL_FINDING_LIMITATIONS,
  MAX_EXTERNAL_FINDING_LIMITATION_LENGTH,
  MAX_EXTERNAL_FINDINGS,
  MAX_EXTERNAL_FINDINGS_IMPORT_BYTES,
  MAX_EXTERNAL_FINDINGS_PER_DOMAIN,
};

export const EXTERNAL_FINDING_CATEGORIES = [
  'certificate',
  'dns',
  'http',
  'malware',
  'other',
  'page',
  'registration',
  'reputation',
] as const;
export const MAX_EXTERNAL_FINDING_SUMMARY_LENGTH = 900;
export type ExternalFindingCategory = typeof EXTERNAL_FINDING_CATEGORIES[number];
export type ExternalFindingEvidenceClass = 'deployment_observation' | 'provider_report';
export type ExternalFindingStructuredObservation = Readonly<{
  sourceSchema:
    | 'whoisleuth.domain-observation-rows'
    | 'whoisleuth.dns-observation-rows'
    | 'whoisleuth.certificate-observation-rows';
  sourceVersion: 1;
  field: string;
  value: string;
  issuer: string | null;
  notAfter: string | null;
  eventId: string | null;
  logId: string | null;
  certificateSha256: string | null;
  dnsNameCount: number | null;
  namesComplete: boolean | null;
}>;

export type ExternalFinding = Readonly<{
  domain: string;
  category: ExternalFindingCategory;
  evidenceClass: ExternalFindingEvidenceClass;
  summary: string;
  observedAt: string;
  completeness: 'complete' | 'inconclusive' | 'partial' | 'unknown';
  limitations: readonly string[];
  reference: string | null;
  structuredObservation: ExternalFindingStructuredObservation | null;
  infrastructureObservation?: InfrastructureObservation;
}>;

export type ExternalFindingsDocument = Readonly<{
  schema: typeof EXTERNAL_FINDINGS_SCHEMA;
  schemaVersion: 4 | 5;
  source: Readonly<{
    name: string;
    reference: string | null;
    collectedAt: string | null;
  }>;
  findings: readonly ExternalFinding[];
}>;

export type ExternalFindingConversionFormat =
  | 'dnsx-jsonl'
  | 'httpx-jsonl'
  | 'certificate-observations-v1'
  | 'dns-observations-v1'
  | 'domain-observations-v1';

export type ExternalFindingConversionReport = Readonly<{
  format: ExternalFindingConversionFormat;
  document: ExternalFindingsDocument;
  inputRows: number;
  accepted: number;
  rejected: number;
  duplicates: number;
  truncated: boolean;
  exclusions: readonly Readonly<{ row: number; reason: string }>[];
}>;

export type ExternalFindingsMergeResult = Readonly<{
  cases: CaseRecord[];
  casesCreated: number;
  casesUpdated: number;
  findingsAdded: number;
  duplicatesSkipped: number;
}>;

export type ExternalFindingsCaseMergeResult = Readonly<{
  cases: CaseRecord[];
  record: CaseRecord;
  findingsAdded: number;
  duplicatesSkipped: number;
}>;

const CATEGORIES = new Set<string>(EXTERNAL_FINDING_CATEGORIES);
const COMPLETENESS = new Set(['complete', 'inconclusive', 'partial', 'unknown']);
const ROOT_KEYS = new Set(['schema', 'schemaVersion', 'source', 'findings']);
const SOURCE_KEYS = new Set(['name', 'reference', 'collectedAt']);
const FINDING_KEYS = new Set([
  'domain',
  'category',
  'evidenceClass',
  'summary',
  'observedAt',
  'completeness',
  'limitations',
  'reference',
  'structuredObservation',
  'infrastructureObservation',
]);
const STRUCTURED_OBSERVATION_KEYS = new Set([
  'sourceSchema',
  'sourceVersion',
  'field',
  'value',
  'issuer',
  'notAfter',
  'eventId',
  'logId',
  'certificateSha256',
  'dnsNameCount',
  'namesComplete',
]);
const STRUCTURED_OBSERVATION_SCHEMAS = new Set([
  'whoisleuth.domain-observation-rows',
  'whoisleuth.dns-observation-rows',
  'whoisleuth.certificate-observation-rows',
]);
const SHA256_RE = /^[a-f0-9]{64}$/u;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(value).every((key) => allowed.has(key));
}

function requiredText(value: unknown, maximum: number, label: string): string {
  if (
    typeof value !== 'string'
    || !value.trim()
    || value.length > maximum
    || hasUnsafeRetainedText(value)
  ) {
    throw new Error(`${label} must be non-empty, bounded text without unsafe control characters or formatting controls.`);
  }
  return value.trim();
}

function optionalText(value: unknown, maximum: number, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requiredText(value, maximum, label);
}

function iso(value: unknown, label: string, optional = false): string | null {
  if (optional && (value === undefined || value === null || value === '')) return null;
  const text = requiredText(value, 64, label);
  const normalized = normalizeExplicitIsoTimestamp(text);
  if (!normalized) throw new Error(`${label} must be a valid date and time with an explicit timezone.`);
  return normalized;
}

function limitations(value: unknown, index: number, maximum = MAX_EXTERNAL_FINDING_LIMITATIONS): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maximum) {
    throw new Error(`Finding ${index + 1} limitations must be an array with no more than ${maximum} entries.`);
  }
  const unique = new Set<string>();
  for (const item of value) unique.add(requiredText(item, MAX_EXTERNAL_FINDING_LIMITATION_LENGTH, `Finding ${index + 1} limitation`));
  return [...unique];
}

/** Keep provenance and omissions visible within the existing import bound. */
export function retainExternalFindingLimitations(
  supplied: readonly string[],
  mandatory: readonly string[],
  sourceLimit: 8 | 9 = MAX_EXTERNAL_FINDING_LIMITATIONS,
): readonly string[] {
  const required = limitations(mandatory, 0);
  const optional = limitations(supplied, 0, sourceLimit).filter((entry) => !required.includes(entry));
  const available = MAX_EXTERNAL_FINDING_LIMITATIONS - required.length;
  if (optional.length <= available) return Object.freeze([...required, ...optional]);
  if (available < 1) throw new TypeError('Mandatory finding limitations leave no room to disclose omitted supplied limitations.');
  const retained = optional.slice(0, available - 1);
  const omitted = optional.length - retained.length;
  return Object.freeze([
    ...required,
    ...retained,
    `${omitted} supplied limitation${omitted === 1 ? ' was' : 's were'} omitted to retain mandatory provenance and omission notices; review the supplied input for the remaining qualifications.`,
  ]);
}

function structuredObservation(value: unknown, index: number): ExternalFindingStructuredObservation | null {
  if (value === undefined || value === null) return null;
  const item = record(value);
  if (!item || !hasOnlyKeys(item, STRUCTURED_OBSERVATION_KEYS)) {
    throw new Error(`Finding ${index + 1} structured observation has an invalid shape or additional fields.`);
  }
  if (typeof item.sourceSchema !== 'string' || !STRUCTURED_OBSERVATION_SCHEMAS.has(item.sourceSchema)) {
    throw new Error(`Finding ${index + 1} structured observation source schema is unsupported.`);
  }
  if (item.sourceVersion !== 1) {
    throw new Error(`Finding ${index + 1} structured observation source version is unsupported.`);
  }
  const field = requiredText(item.field, 40, `Finding ${index + 1} structured observation field`);
  const observationValue = requiredText(item.value, 500, `Finding ${index + 1} structured observation value`);
  const issuer = optionalText(item.issuer, 160, `Finding ${index + 1} certificate issuer`);
  const notAfter = iso(item.notAfter, `Finding ${index + 1} certificate expiry`, true);
  const certificateSchema = item.sourceSchema === 'whoisleuth.certificate-observation-rows';
  if (certificateSchema && (field === 'certificateSha256' || field === 'fingerprintSha256') && !SHA256_RE.test(observationValue.toLowerCase())) {
    throw new Error(`Finding ${index + 1} certificate observation value must be a SHA-256 hexadecimal digest.`);
  }
  if (!certificateSchema && (issuer !== null || notAfter !== null)) {
    throw new Error(`Finding ${index + 1} non-certificate observation cannot declare certificate metadata.`);
  }
  const declaresEventMetadata = ['eventId', 'logId', 'certificateSha256', 'dnsNameCount', 'namesComplete']
    .some((key) => item[key] !== undefined && item[key] !== null);
  let eventId: string | null = null;
  let logId: string | null = null;
  let certificateSha256: string | null = null;
  let dnsNameCount: number | null = null;
  let namesComplete: boolean | null = null;
  if (declaresEventMetadata) {
    if (!certificateSchema) {
      throw new Error(`Finding ${index + 1} certificate-event metadata requires external-findings schema version 4.`);
    }
    eventId = requiredText(item.eventId, 64, `Finding ${index + 1} certificate event id`);
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(eventId)) {
      throw new Error(`Finding ${index + 1} certificate event id is invalid.`);
    }
    logId = requiredText(item.logId, 200, `Finding ${index + 1} certificate log id`);
    certificateSha256 = requiredText(item.certificateSha256, 64, `Finding ${index + 1} certificate digest`).toLowerCase();
    if (!SHA256_RE.test(certificateSha256)) {
      throw new Error(`Finding ${index + 1} certificate event digest must be a SHA-256 hexadecimal digest.`);
    }
    if (certificateSha256 !== observationValue.toLowerCase()) {
      throw new Error(`Finding ${index + 1} certificate event digest must match the structured observation value.`);
    }
    if (!Number.isSafeInteger(item.dnsNameCount) || Number(item.dnsNameCount) < 1 || Number(item.dnsNameCount) > 100) {
      throw new Error(`Finding ${index + 1} certificate DNS name count is invalid.`);
    }
    dnsNameCount = Number(item.dnsNameCount);
    if (typeof item.namesComplete !== 'boolean') {
      throw new Error(`Finding ${index + 1} certificate name completeness is invalid.`);
    }
    namesComplete = item.namesComplete;
  }
  return {
    sourceSchema: item.sourceSchema as ExternalFindingStructuredObservation['sourceSchema'],
    sourceVersion: 1,
    field,
    value: observationValue,
    issuer,
    notAfter,
    eventId,
    logId,
    certificateSha256,
    dnsNameCount,
    namesComplete,
  };
}

function findingKey(finding: ExternalFinding, sourceName: string): string {
  return canonicalArtifactJsonV2({ sourceName, finding });
}

export function parseExternalFindingsDocument(
  value: unknown,
  observeOrigin?: (accepted: ExternalFinding, originalIndex: number) => void,
): ExternalFindingsDocument {
  const root = record(value);
  if (!root || !hasOnlyKeys(root, ROOT_KEYS)) {
    throw new Error('External findings must use the documented object shape without additional top-level fields.');
  }
  if (
    root.schema !== EXTERNAL_FINDINGS_SCHEMA
    || (root.schemaVersion !== 4 && root.schemaVersion !== 5)
  ) {
    throw new Error(`External findings must use ${EXTERNAL_FINDINGS_SCHEMA} schema version 4 or 5.`);
  }
  const sourceValue = record(root.source);
  if (!sourceValue || !hasOnlyKeys(sourceValue, SOURCE_KEYS)) {
    throw new Error('External findings require a bounded source object without additional fields.');
  }
  const source = {
    name: requiredText(sourceValue.name, 80, 'Source name'),
    reference: optionalText(sourceValue.reference, 500, 'Source reference'),
    collectedAt: iso(sourceValue.collectedAt, 'Source collection time', true),
  };
  if (!Array.isArray(root.findings) || !root.findings.length || root.findings.length > MAX_EXTERNAL_FINDINGS) {
    throw new Error(`External findings must contain between 1 and ${MAX_EXTERNAL_FINDINGS} findings.`);
  }

  const normalized: ExternalFinding[] = [];
  let retainedBytes = new TextEncoder().encode(JSON.stringify({ schema: root.schema, schemaVersion: root.schemaVersion, source, findings: [] })).byteLength + 1;
  const seen = new Map<string, ExternalFinding>();
  const domainCounts = new Map<string, number>();
  for (const [index, raw] of root.findings.entries()) {
    const item = record(raw);
    if (!item || !hasOnlyKeys(item, FINDING_KEYS)) {
      throw new Error(`Finding ${index + 1} has an invalid shape or additional fields.`);
    }
    const domainInput = requiredText(item.domain, 253, `Finding ${index + 1} domain`);
    const domain = normalizeDomain(domainInput);
    if (!domain) throw new Error(`Finding ${index + 1} domain is invalid.`);
    if (typeof item.category !== 'string' || !CATEGORIES.has(item.category)) {
      throw new Error(`Finding ${index + 1} category is unsupported.`);
    }
    if (typeof item.completeness !== 'string' || !COMPLETENESS.has(item.completeness)) {
      throw new Error(`Finding ${index + 1} completeness is unsupported.`);
    }
    const evidenceClass = item.evidenceClass;
    if (evidenceClass !== 'deployment_observation' && evidenceClass !== 'provider_report') {
      throw new Error(`Finding ${index + 1} evidence class is unsupported.`);
    }
    let finding: ExternalFinding = {
      domain,
      category: item.category as ExternalFindingCategory,
      evidenceClass,
      summary: requiredText(item.summary, MAX_EXTERNAL_FINDING_SUMMARY_LENGTH, `Finding ${index + 1} summary`),
      observedAt: iso(item.observedAt, `Finding ${index + 1} observation time`) as string,
      completeness: item.completeness as ExternalFinding['completeness'],
      limitations: limitations(item.limitations, index),
      reference: optionalText(item.reference, 500, `Finding ${index + 1} reference`),
      structuredObservation: structuredObservation(item.structuredObservation, index),
    };
    if (Object.hasOwn(item, 'infrastructureObservation')) {
      if (root.schemaVersion !== 5) throw new TypeError('Infrastructure observations require external-findings version 5.');
      const infrastructureObservation = readInfrastructureObservation(item.infrastructureObservation);
      if (infrastructureObservation.target !== domain || infrastructureObservation.observedAt !== finding.observedAt) throw new TypeError('Infrastructure snapshot must match its finding target and observation time.');
      if (finding.structuredObservation) throw new TypeError('Infrastructure snapshots cannot also declare a single structured observation.');
      finding = { ...finding, infrastructureObservation };
    }
    if (root.schemaVersion === 5) {
      retainedBytes += new TextEncoder().encode(JSON.stringify(finding)).byteLength + 1;
      if (retainedBytes > MAX_EXTERNAL_FINDINGS_IMPORT_BYTES) throw new TypeError('External findings exceed the retained aggregate byte bound.');
    }
    const key = findingKey(finding, source.name);
    const previous = seen.get(key);
    if (previous) { observeOrigin?.(previous, index); continue; }
    seen.set(key, finding);
    const count = (domainCounts.get(domain) ?? 0) + 1;
    if (count > MAX_EXTERNAL_FINDINGS_PER_DOMAIN) {
      throw new Error(`External findings exceed the ${MAX_EXTERNAL_FINDINGS_PER_DOMAIN}-finding per-domain limit.`);
    }
    domainCounts.set(domain, count);
    if (domainCounts.size > MAX_EXTERNAL_FINDING_DOMAINS) {
      throw new Error(`External findings exceed the ${MAX_EXTERNAL_FINDING_DOMAINS}-domain limit.`);
    }
    normalized.push(finding);
    observeOrigin?.(finding, index);
  }
  if (!normalized.length) throw new Error('External findings did not contain a unique valid finding.');

  return {
    schema: EXTERNAL_FINDINGS_SCHEMA,
    schemaVersion: root.schemaVersion as 4 | 5,
    source,
    findings: normalized,
  };
}

export function serializeExternalFindingsDocument(value: unknown): string {
  if (record(value)?.schemaVersion === 5) return `${JSON.stringify(parseExternalFindingsDocument(value))}\n`;
  const serialised = JSON.stringify(value, null, 2);
  if (typeof serialised !== 'string') {
    throw new TypeError('External findings must be JSON-serialisable.');
  }
  return `${serialised}\n`;
}

function pinValue(finding: ExternalFinding): string {
  return finding.reference
    ? `${finding.summary} Reference: ${finding.reference}`
    : finding.summary;
}

function importedSourceLabel(finding: ExternalFinding, sourceName: string): string {
  return finding.evidenceClass === 'deployment_observation'
    ? `Deployment observation: ${sourceName}`
    : `Provider report: ${sourceName}`;
}

function alreadyRetained(recordValue: CaseRecord, projection: ReturnType<typeof externalFindingCaseProjection>): boolean {
  const { importContentSha256: expectedIdentity, ...expected } = projection.evidencePin;
  return recordValue.evidencePins.some((pin) => {
    const { id: _id, createdAt: _createdAt, importContentSha256, ...material } = pin;
    if (importContentSha256 && importContentSha256 !== expectedIdentity) return false;
    // Older pins have no content digest. Only a complete, exact retained
    // projection can establish duplication; a shortened prefix cannot.
    if (!importContentSha256 && (projection.shortenedFields.length || projection.omittedLimitations)) return false;
    // An imported digest alone cannot substitute for matching retained fields.
    return canonicalArtifactJsonV2(material) === canonicalArtifactJsonV2(expected);
  });
}

function structuredPinFields(finding: ExternalFinding): Record<string, unknown> {
  if (finding.infrastructureObservation) return {
    field: 'infrastructure.snapshot', category: 'infrastructure',
    sourceSchema: { collection: 'external_observations', schema: finding.infrastructureObservation.schema, version: finding.infrastructureObservation.version },
    infrastructureObservation: finding.infrastructureObservation,
  };
  const observation = finding.structuredObservation;
  if (!observation) return {};
  const certificateObservation = observation.eventId
    && observation.logId
    && observation.certificateSha256
    && observation.dnsNameCount !== null
    && observation.namesComplete !== null
    ? {
        eventId: observation.eventId,
        logId: observation.logId,
        certificateSha256: observation.certificateSha256,
        issuer: observation.issuer,
        notAfter: observation.notAfter,
        dnsNameCount: observation.dnsNameCount,
        namesComplete: observation.namesComplete,
      }
    : null;
  return {
    field: observation.field,
    category: finding.category,
    sourceSchema: {
      collection: 'external_observations',
      schema: observation.sourceSchema,
      version: observation.sourceVersion,
    },
    certificateObservation,
  };
}

/** Exact material retained by both the import preview and Case mutation. */
export function externalFindingCaseProjection(
  finding: ExternalFinding,
  source: ExternalFindingsDocument['source'],
) {
  const identitySha256 = sha256IdentityHex(new TextEncoder().encode(canonicalArtifactJsonV2({
    sourceName: source.name, sourceReference: source.reference, finding,
  })));
  const value = finding.structuredObservation?.value ?? pinValue(finding);
  const sourceLabel = importedSourceLabel(finding, source.name);
  const sourceReference = source.reference ? `Source reference: ${source.reference}` : null;
  const shortenedFields = [
    ...(value.length > MAX_RESPONSE_VALUE_LENGTH ? ['finding value'] : []),
    ...(sourceLabel.length > MAX_RESPONSE_LABEL_LENGTH ? ['source label'] : []),
    ...(sourceReference && sourceReference.length > MAX_RESPONSE_LIMITATION_LENGTH ? ['source reference'] : []),
  ];
  const mandatory = [
    finding.evidenceClass === 'deployment_observation'
      ? `Imported as an observation made by ${source.name}; this browser session did not collect or independently verify it.`
      : `Reported by ${source.name}; WHOISleuth did not collect or independently verify this provider finding.`,
    ...(sourceReference ? [sourceReference.length > MAX_RESPONSE_LIMITATION_LENGTH
      ? `${sourceReference.slice(0, MAX_RESPONSE_LIMITATION_LENGTH - 13)}… [shortened]` : sourceReference] : []),
    ...(shortenedFields.length ? [`Case storage shortened ${shortenedFields.join(', ')}. The content digest covers the complete accepted finding.`] : []),
  ];
  const sourceLimitations = retainExternalFindingLimitations(finding.limitations, mandatory);
  const omittedLimitations = finding.limitations.filter((item) => !sourceLimitations.includes(item)).length;
  const pin = normalizeCaseEvidencePins([{
      ...structuredPinFields(finding),
      observationHostname: finding.domain,
      importContentSha256: identitySha256,
      label: `External ${finding.category} finding`,
      value,
      source: sourceLabel,
      observedAt: finding.observedAt,
      completeness: finding.completeness,
      truncated: shortenedFields.length || omittedLimitations ? true : null,
      limitations: sourceLimitations,
  }], finding.observedAt)[0];
  const observed = normalizeCaseSightings([{
      state: finding.evidenceClass === 'deployment_observation'
        ? 'observed_by_deployment'
        : 'reported_by_provider',
      category: finding.category === 'dns'
        ? 'delegation'
        : finding.category === 'certificate'
          ? 'certificate'
          : finding.category === 'registration'
            ? 'registration'
            : finding.category === 'http' || finding.category === 'page'
              ? 'website'
              : 'other',
      source: source.name,
      observedAt: finding.observedAt,
      completeness: finding.completeness,
      limitations: sourceLimitations,
  }], finding.observedAt)[0];
  if (!pin || !observed) throw new TypeError('The finding has no valid retained Case projection.');
  const { id: _pinId, createdAt: _pinCreatedAt, ...evidencePin } = pin;
  const { id: _sightingId, createdAt: _sightingCreatedAt, evidencePinId: _pinReference, ...sighting } = observed;
  return { evidencePin, sighting, identitySha256, shortenedFields, omittedLimitations };
}

function mergeExternalFindingIntoCase(
  current: readonly CaseRecord[],
  caseId: string,
  finding: ExternalFinding,
  source: ExternalFindingsDocument['source'],
  now: string,
): Readonly<{ cases: CaseRecord[]; record: CaseRecord; added: boolean }> {
  const target = current.find((candidate) => candidate.id === caseId) ?? null;
  if (!target) throw new Error('The selected Case is unavailable for this finding.');
  const projection = externalFindingCaseProjection(finding, source);
  if (alreadyRetained(target, projection)) return { cases: [...current], record: target, added: false };
  const existingPinIds = new Set(target.evidencePins.map((pin) => pin.id));
  let updated = updateCase([...current], target.id, { evidencePin: projection.evidencePin }, now);
  const addedPin = updated.record.evidencePins.find((pin) => !existingPinIds.has(pin.id)) ?? null;
  if (!addedPin) throw new Error('The imported finding could not be retained as Case evidence.');
  updated = updateCase(updated.cases, target.id, {
    sighting: { ...projection.sighting, evidencePinId: addedPin.id },
  }, now);
  return { cases: updated.cases, record: updated.record, added: true };
}

export function mergeExternalFindingsIntoCases(
  current: readonly CaseRecord[],
  document: ExternalFindingsDocument,
  now: string = new Date().toISOString(),
): ExternalFindingsMergeResult {
  let cases = [...current];
  const createdDomains = new Set<string>();
  const updatedDomains = new Set<string>();
  let findingsAdded = 0;
  let duplicatesSkipped = 0;

  for (const finding of document.findings) {
    const opened = openOrCreateCase(cases, { domain: finding.domain, source: 'import' }, now);
    cases = opened.cases;
    const target = cases.find((candidate) => candidate.id === opened.record.id) ?? opened.record;
    const merged = mergeExternalFindingIntoCase(cases, target.id, finding, document.source, now);
    cases = merged.cases;
    if (!merged.added) {
      duplicatesSkipped += 1;
      continue;
    }
    findingsAdded += 1;
    if (opened.created) createdDomains.add(finding.domain);
    else if (!createdDomains.has(finding.domain)) updatedDomains.add(finding.domain);
  }

  return {
    cases,
    casesCreated: createdDomains.size,
    casesUpdated: updatedDomains.size,
    findingsAdded,
    duplicatesSkipped,
  };
}

export function externalFindingsCaseTargets(
  document: ExternalFindingsDocument,
  caseDomain: string,
): readonly string[] {
  if (canonicalRegistrableDomain(caseDomain) !== caseDomain) {
    throw new Error('The selected Case does not have a canonical registrable-domain identity.');
  }
  const targets = new Set<string>();
  for (const finding of document.findings) {
    if (canonicalRegistrableDomain(finding.domain) !== caseDomain) {
      throw new Error(`The imported finding for ${finding.domain} does not belong to the selected Case for ${caseDomain}.`);
    }
    targets.add(finding.domain);
  }
  return Object.freeze([...targets]);
}

/**
 * Merges already-validated external findings into one selected Case. A Case is
 * identified by its immutable ID with a registrable-domain pivot, while rendered captures may retain an exact
 * hostname. Only same-domain findings are accepted, the exact hostname remains
 * explicit in the retained evidence, and this operation can never open another
 * Case as a side effect.
 */
export function mergeExternalFindingsIntoCase(
  current: readonly CaseRecord[],
  caseId: string,
  document: ExternalFindingsDocument,
  now: string = new Date().toISOString(),
): ExternalFindingsCaseMergeResult {
  const selected = current.find((candidate) => candidate.id === caseId) ?? null;
  if (!selected) throw new Error('Select an existing Case before importing rendered-capture evidence.');
  externalFindingsCaseTargets(document, selected.domain);

  let cases = [...current];
  let record = selected;
  let findingsAdded = 0;
  let duplicatesSkipped = 0;
  for (const finding of document.findings) {
    const merged = mergeExternalFindingIntoCase(cases, selected.id, finding, document.source, now);
    cases = merged.cases;
    record = merged.record;
    if (merged.added) findingsAdded += 1;
    else duplicatesSkipped += 1;
  }
  return {
    cases,
    record,
    findingsAdded,
    duplicatesSkipped,
  };
}
