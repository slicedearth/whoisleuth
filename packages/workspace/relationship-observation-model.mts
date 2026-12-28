import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { RELATIONSHIP_EVIDENCE_VERSION, RELATIONSHIP_SOURCE_PROVENANCE_VERSION, RELATIONSHIP_PUBLIC_ADDRESS_VERSION } from '../contracts/offline-comparison.mts';
import { RELATIONSHIP_TYPES, qualifyRelationshipSources, isNonPublicAddressRelationship, NON_PUBLIC_RELATIONSHIP_LIMITATION, FAVICON_RELATIONSHIP_DESCRIPTION, type RelationshipContribution } from '../comparison/relationship-provenance.mts';
import { assertWorkspaceDeclaredVersion, assertWorkspaceInputGraph, assertWorkspacePortableVersion, ordinaryWorkspaceRecord } from './hostile-input.mts';
import {
  MAX_RELATIONSHIP_OBSERVATIONS,
  MAX_RELATIONSHIP_OBSERVATION_DOMAINS,
  MAX_RELATIONSHIP_OBSERVATION_INPUTS,
  MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS,
  MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES,
  MAX_RELATIONSHIP_OBSERVATION_VALUE_LENGTH,
  RELATIONSHIP_OBSERVATION_SCHEMA,
  RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
} from '../contracts/workspace-portability.mts';

export {
  MAX_RELATIONSHIP_OBSERVATIONS,
  MAX_RELATIONSHIP_OBSERVATION_DOMAINS,
  MAX_RELATIONSHIP_OBSERVATION_INPUTS,
  MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS,
  MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES,
  MAX_RELATIONSHIP_OBSERVATION_VALUE_LENGTH,
  RELATIONSHIP_OBSERVATION_SCHEMA,
  RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
} from '../contracts/workspace-portability.mts';

export const RELATIONSHIP_OBSERVATION_TYPES = RELATIONSHIP_TYPES;

export type RelationshipObservationType = typeof RELATIONSHIP_OBSERVATION_TYPES[number];

export interface RelationshipObservation {
  id: string;
  type: RelationshipObservationType;
  label: string;
  method: string;
  normalizedValue: string;
  displayValue: string;
  domains: string[];
  description: string;
  classification: 'derived';
  source: 'bulk_relationship_analysis';
  sourceVersion: number;
  observedAt: string | null;
  sourceEvidence: RelationshipContribution[];
  retainedAt: string;
  complete: boolean;
  truncated: boolean;
  limitations: string[];
}

export interface RelationshipObservationStore {
  version: typeof RELATIONSHIP_OBSERVATION_SCHEMA_VERSION;
  observations: RelationshipObservation[];
}

export interface RelationshipObservationExport {
  schema: typeof RELATIONSHIP_OBSERVATION_SCHEMA;
  version: typeof RELATIONSHIP_OBSERVATION_SCHEMA_VERSION;
  generatedAt: string;
  observations: RelationshipObservation[];
  limitations: string[];
}

export interface RelationshipObservationInput {
  type?: unknown;
  label?: unknown;
  method?: unknown;
  normalizedValue?: unknown;
  value?: unknown;
  domains?: unknown;
  description?: unknown;
  sourceEvidence?: unknown;
}

type UnknownRecord = Record<string, unknown>;

const CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const SAFE_ID_RE = /^relationship-[a-z0-9]{1,16}-[a-z0-9]{1,16}$/u;
const SHA256_RE = /^[a-f0-9]{64}$/iu;
const DHASH_RE = /^[a-f0-9]{16}$/iu;
const TRACKING_IDENTIFIER_RE = /^[a-z-]{1,40}:[A-Z0-9-]{1,64}$/u;
const TYPES = new Set<string>(RELATIONSHIP_OBSERVATION_TYPES);
const TYPE_METADATA: Record<RelationshipObservationType, {
  label: string;
  method: string;
  description: string;
}> = Object.freeze({
  nameserver_set: Object.freeze({
    label: 'Shared nameserver set',
    method: 'Exact normalised set',
    description: 'These domains reported the same normalised nameserver set. Shared DNS providers are common.',
  }),
  ip_address: Object.freeze({
    label: 'Shared IP address',
    method: 'Exact normalised address',
    description: 'These domains resolved to the same IP address. Shared hosting, CDNs, and managed platforms are common.',
  }),
  certificate: Object.freeze({
    label: 'Shared TLS certificate',
    method: 'Exact leaf-certificate SHA-256',
    description: 'These domains presented the same leaf certificate. Multi-domain certificates, shared hosting, CDNs, and managed platforms are common.',
  }),
  tracking_identifier: Object.freeze({
    label: 'Shared tracking identifier',
    method: 'Exact public identifier',
    description: 'These pages exposed the same recognised public tracking identifier in bounded static HTML.',
  }),
  favicon: Object.freeze({
    label: 'Connected favicon matches',
    method: 'Exact SHA-256 or perceptual dHash distance ≤ 6',
    description: FAVICON_RELATIONSHIP_DESCRIPTION,
  }),
  official_asset: Object.freeze({
    label: 'Official asset host match',
    method: 'Configured-domain host match',
    description: 'One or more pages loaded an asset from this configured official domain or its subdomain.',
  }),
});
const FIXED_LIMITATIONS = Object.freeze([
  'This is analyst-selected derived evidence from bounded Bulk observations, not a complete infrastructure history.',
  'A shared observation does not prove ownership, coordination, intent, or maliciousness.',
]);

function record(value: unknown): UnknownRecord | null {
  return ordinaryWorkspaceRecord(value, 'Relationship-observation input');
}

function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || value.length > maximum * 4 || CONTROL_RE.test(value)) return '';
  return value.replace(/\s+/gu, ' ').trim().slice(0, maximum).trim();
}

function timestamp(value: unknown): string {
  return normalizeExplicitIsoTimestamp(value) ?? '';
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 1_000
    ? value
    : null;
}

function hashString(value: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(36);
}

function observationId(canonical: string): string {
  return `relationship-${hashString(canonical, 2166136261)}-${hashString(canonical, 3339675911)}`;
}

function normalizedDomains(value: unknown): string[] {
  const output = new Set<string>();
  const input = Array.isArray(value) ? value : [];
  for (const candidate of input.slice(0, MAX_RELATIONSHIP_OBSERVATION_DOMAINS * 4)) {
    const domain = normalizeDomain(candidate);
    if (domain) output.add(domain);
    if (output.size >= MAX_RELATIONSHIP_OBSERVATION_DOMAINS) break;
  }
  return [...output].sort();
}

function normalizedLimitations(value: unknown): string[] {
  const output = new Set<string>();
  const input = Array.isArray(value) ? value : [];
  for (const candidate of input.slice(0, MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS * 4)) {
    const limitation = text(candidate, 400);
    if (limitation) output.add(limitation);
    if (output.size >= MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS) break;
  }
  return [...output];
}

function ipv4(value: string): string {
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/u.test(part) || Number(part) > 255)) return '';
  return parts.map((part) => String(Number(part))).join('.');
}

function ipv6(value: string): string {
  if (!value.includes(':') || value.length > 45 || !/^[0-9a-f:.]+$/iu.test(value)) return '';
  try {
    const hostname = new URL(`http://[${value}]/`).hostname.toLowerCase();
    return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : '';
  } catch {
    return '';
  }
}

function normalizedNameserverSet(value: string): string {
  const candidates = value.split(/\s*·\s*/u);
  if (!candidates.length || candidates.length > 80) return '';
  const nameservers = new Set<string>();
  for (const candidate of candidates) {
    const hostname = normalizeDomain(candidate.replace(/\.$/u, ''));
    if (!hostname) return '';
    nameservers.add(hostname);
    if (nameservers.size > 20) return '';
  }
  return [...nameservers].sort().join(' · ');
}

function normalizedFaviconEvidence(value: string, domains: readonly string[]): string {
  const allowedDomains = new Set(domains);
  const byDomain = new Map<string, string[]>();
  for (const entry of value.split('|').slice(0, MAX_RELATIONSHIP_OBSERVATION_DOMAINS * 4)) {
    const separator = entry.indexOf('=');
    if (separator < 1) return '';
    const domain = normalizeDomain(entry.slice(0, separator));
    if (!domain || !allowedDomains.has(domain) || byDomain.has(domain)) return '';
    const evidence = new Set<string>();
    for (const token of entry.slice(separator + 1).split(',').slice(0, 4)) {
      const [kind, digest, ...extra] = token.split(':');
      if (extra.length || !digest) return '';
      if (kind === 'sha256' && SHA256_RE.test(digest)) evidence.add(`sha256:${digest.toLowerCase()}`);
      else if (kind === 'dhash' && DHASH_RE.test(digest)) evidence.add(`dhash:${digest.toLowerCase()}`);
      else return '';
    }
    if (!evidence.size) return '';
    byDomain.set(domain, [...evidence].sort());
  }
  if (byDomain.size !== allowedDomains.size) return '';
  return [...byDomain.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([domain, evidence]) => `${domain}=${evidence.join(',')}`)
    .join('|');
}

function normalizedRelationshipValue(
  type: RelationshipObservationType,
  raw: unknown,
  domains: readonly string[],
): string {
  const value = text(raw, MAX_RELATIONSHIP_OBSERVATION_VALUE_LENGTH);
  if (!value) return '';
  if (type === 'nameserver_set') return normalizedNameserverSet(value);
  if (type === 'ip_address') return ipv4(value) || ipv6(value);
  if (type === 'certificate') return SHA256_RE.test(value) ? value.toLowerCase() : '';
  if (type === 'tracking_identifier') return TRACKING_IDENTIFIER_RE.test(value) ? value : '';
  if (type === 'official_asset') return normalizeDomain(value.replace(/\.$/u, ''));
  return normalizedFaviconEvidence(value, domains);
}

function observationLimitations(value: unknown): string[] {
  return normalizedLimitations([...FIXED_LIMITATIONS, ...(Array.isArray(value) ? value : [])]);
}

function canonicalIdentity(
  type: RelationshipObservationType,
  normalizedValue: string,
  domains: readonly string[],
): string {
  return `${type}\u0000${normalizedValue}\u0000${domains.join('\u0000')}`;
}

export function relationshipObservationId(raw: RelationshipObservationInput): string {
  const type = typeof raw.type === 'string' && TYPES.has(raw.type)
    ? raw.type as RelationshipObservationType
    : null;
  const domains = normalizedDomains(raw.domains);
  const normalizedValue = type
    ? normalizedRelationshipValue(type, raw.normalizedValue ?? raw.value, domains)
    : '';
  return type && domains.length && normalizedValue
    ? observationId(canonicalIdentity(type, normalizedValue, domains))
    : '';
}

export function relationshipObservationStoreVersion(raw: unknown): number | null {
  const value = record(raw);
  return typeof value?.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0 ? value.version : null;
}

function observationList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const value = record(raw);
  return Array.isArray(value?.observations) ? value.observations : [];
}

export function normalizeRelationshipObservation(raw: unknown, sourceStoreVersion: number = RELATIONSHIP_OBSERVATION_SCHEMA_VERSION): RelationshipObservation | null {
  const value = record(raw);
  if (!value || typeof value.type !== 'string' || !TYPES.has(value.type)) return null;
  const type = value.type as RelationshipObservationType;
  const domains = normalizedDomains(value.domains);
  const normalizedValue = normalizedRelationshipValue(type, value.normalizedValue, domains);
  if (domains.length < 1 || !normalizedValue) return null;
  const metadata = TYPE_METADATA[type];
  const canonical = canonicalIdentity(type, normalizedValue, domains);
  // Imported identifiers are untrusted. Re-derive the identity from the
  // normalized relationship value and members so an archive cannot alias one
  // observation onto a different pivot.
  const id = observationId(canonical);
  const observedAt = timestamp(value.observedAt);
  const retainedAt = timestamp(value.retainedAt);
  if (!retainedAt || (value.observedAt !== null && !observedAt)) return null;
  const sourceVersion = positiveInteger(value.sourceVersion) || 1;
  if (value.sourceVersion !== undefined && !positiveInteger(value.sourceVersion)) throw new TypeError('This retained relationship uses an unsupported source-evidence version; no evidence was interpreted.');
  if (sourceVersion > RELATIONSHIP_EVIDENCE_VERSION) throw new TypeError('This retained relationship uses a newer source-evidence version; no evidence was interpreted.');
  if (sourceStoreVersion === 1 && sourceVersion > 2) throw new TypeError('Relationship schema 1 cannot contain newer source evidence; no evidence was interpreted.');
  const evidence = value.sourceEvidence;
  const legacy = sourceVersion < RELATIONSHIP_SOURCE_PROVENANCE_VERSION;
  const qualified = qualifyRelationshipSources(legacy ? [] : evidence, domains, {
    truncated: value.truncated === true || (Array.isArray(value.domains) && value.domains.length > MAX_RELATIONSHIP_OBSERVATION_DOMAINS),
    type,
  });
  // Older scan-only callers also wrote a current-format record with exactly
  // one unknown placeholder per member. A named or missing contributor is not that record.
  const scanOnly = legacy || (value.complete === false && !qualified.truncated && Array.isArray(evidence)
    && evidence.length === domains.length && domains.every((domain, index) => {
      const entry = record(evidence[index]);
      return entry?.domain === domain && entry.source === 'unknown' && entry.status === 'unknown'
        && entry.observedAt === null && entry.complete === false && entry.truncated === null;
    }));
  const nonPublicAddress = isNonPublicAddressRelationship(type, normalizedValue);
  return {
    id,
    type,
    label: nonPublicAddress ? 'Shared non-public DNS answer' : metadata.label,
    method: metadata.method,
    normalizedValue,
    displayValue: type === 'favicon' ? '' : normalizedValue,
    domains,
    description: nonPublicAddress ? NON_PUBLIC_RELATIONSHIP_LIMITATION : metadata.description,
    classification: 'derived',
    source: 'bulk_relationship_analysis',
    sourceVersion,
    observedAt: qualified.observedAt ?? (scanOnly ? observedAt || null : null),
    sourceEvidence: qualified.sourceEvidence,
    retainedAt,
    complete: value.complete === true && qualified.complete,
    truncated: qualified.truncated,
    limitations: observationLimitations([...(nonPublicAddress ? [NON_PUBLIC_RELATIONSHIP_LIMITATION] : []), ...(Array.isArray(value.limitations) ? value.limitations : [])]),
  };
}

/**
 * Order two observations of one relationship. Later evidence is newer, and evidence without a known time never is.
 * The time it was saved only separates observations made at the same time.
 */
function compareRecency(left: RelationshipObservation, right: RelationshipObservation): number {
  return (left.observedAt ?? '').localeCompare(right.observedAt ?? '') || left.retainedAt.localeCompare(right.retainedAt);
}

export function normalizeRelationshipObservationStore(raw: unknown): RelationshipObservationStore {
  assertWorkspaceInputGraph(raw, 'Relationship-observation store');
  assertWorkspaceDeclaredVersion(raw, 'Relationship-observation store');
  const sourceStoreVersion = relationshipObservationStoreVersion(raw) ?? RELATIONSHIP_OBSERVATION_SCHEMA_VERSION;
  if (sourceStoreVersion > RELATIONSHIP_OBSERVATION_SCHEMA_VERSION) {
    throw new TypeError(`This relationship-observation store uses newer schema ${sourceStoreVersion}; no evidence was interpreted.`);
  }
  const byId = new Map<string, RelationshipObservation>();
  for (const candidate of observationList(raw).slice(0, MAX_RELATIONSHIP_OBSERVATION_INPUTS)) {
    const observation = normalizeRelationshipObservation(candidate, sourceStoreVersion);
    if (!observation) continue;
    const existing = byId.get(observation.id);
    if (!existing || compareRecency(observation, existing) > 0) byId.set(observation.id, observation);
  }
  return {
    version: RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
    observations: [...byId.values()]
      .sort((left, right) => right.retainedAt.localeCompare(left.retainedAt) || left.id.localeCompare(right.id))
      .slice(0, MAX_RELATIONSHIP_OBSERVATIONS),
  };
}

export function createRelationshipObservation(
  raw: RelationshipObservationInput,
  options: {
    observedAt?: unknown;
    retainedAt?: unknown;
    complete?: unknown;
    truncated?: unknown;
    limitations?: unknown;
    sourceVersion?: unknown;
  } = {},
): RelationshipObservation {
  const type = typeof raw.type === 'string' && TYPES.has(raw.type)
    ? raw.type as RelationshipObservationType
    : null;
  const domains = normalizedDomains(raw.domains);
  const normalizedValue = type
    ? normalizedRelationshipValue(type, raw.normalizedValue ?? raw.value, domains)
    : '';
  if (!type || domains.length < 1 || !normalizedValue) {
    throw new Error('That relationship does not contain a supported bounded value and at least one valid domain.');
  }
  const now = new Date().toISOString();
  const sourceVersion = Object.hasOwn(options, 'sourceVersion') ? positiveInteger(options.sourceVersion) : RELATIONSHIP_EVIDENCE_VERSION;
  if (!sourceVersion || sourceVersion > RELATIONSHIP_EVIDENCE_VERSION) throw new TypeError('This relationship needs a supported source-evidence version.');
  const nonPublicAddress = isNonPublicAddressRelationship(type, normalizedValue);
  if (nonPublicAddress && sourceVersion >= RELATIONSHIP_PUBLIC_ADDRESS_VERSION) throw new TypeError('Non-public DNS answers cannot be retained as new public-infrastructure relationships.');
  const qualified = qualifyRelationshipSources(sourceVersion >= RELATIONSHIP_SOURCE_PROVENANCE_VERSION ? raw.sourceEvidence : [], domains, {
    truncated: options.truncated === true || (Array.isArray(raw.domains) && raw.domains.length > MAX_RELATIONSHIP_OBSERVATION_DOMAINS),
    type,
  });
  // Older callers can supply their original scan timestamp. It does not
  // qualify the missing source metadata, and an explicit current projection
  // never substitutes that timestamp for unknown contributing-source times.
  const observedAt = qualified.observedAt
    ?? (!Object.hasOwn(raw, 'sourceEvidence') ? timestamp(options.observedAt) || null : null);
  const retainedAt = timestamp(options.retainedAt) || now;
  const canonical = canonicalIdentity(type, normalizedValue, domains);
  const metadata = TYPE_METADATA[type];
  return {
    id: observationId(canonical),
    type,
    label: nonPublicAddress ? 'Shared non-public DNS answer' : metadata.label,
    method: metadata.method,
    normalizedValue,
    displayValue: type === 'favicon' ? '' : normalizedValue,
    domains,
    description: nonPublicAddress ? NON_PUBLIC_RELATIONSHIP_LIMITATION : metadata.description,
    classification: 'derived',
    source: 'bulk_relationship_analysis',
    sourceVersion,
    observedAt,
    sourceEvidence: qualified.sourceEvidence,
    retainedAt,
    complete: options.complete !== false && qualified.complete,
    truncated: qualified.truncated,
    limitations: observationLimitations([...(nonPublicAddress ? [NON_PUBLIC_RELATIONSHIP_LIMITATION] : []), ...(Array.isArray(options.limitations) ? options.limitations : [])]),
  };
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function serializeRelationshipObservationStore(raw: unknown): string {
  const normalized = normalizeRelationshipObservationStore(raw);
  const serialized = JSON.stringify({
    schema: RELATIONSHIP_OBSERVATION_SCHEMA,
    version: RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
    observations: normalized.observations,
  });
  if (byteLength(serialized) > MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES) {
    throw new Error('Retained relationship observations exceed the 768 KiB browser-storage limit. Delete or export older observations first.');
  }
  return serialized;
}

export function upsertRelationshipObservation(
  rawStore: unknown,
  observationRaw: unknown,
): { observations: RelationshipObservation[]; record: RelationshipObservation; added: boolean; pruned: number } {
  const observation = normalizeRelationshipObservation(observationRaw);
  if (!observation) throw new Error('That retained relationship observation is malformed.');
  const current = normalizeRelationshipObservationStore(rawStore).observations;
  const existing = current.find((item) => item.id === observation.id);
  // The ID covers the shared value and its members, not when they were seen, so a delayed save can arrive after a newer one.
  if (existing && compareRecency(observation, existing) < 0) {
    throw new Error(`${observation.observedAt === null && existing.observedAt !== null
      ? 'This observation has no known time, and a dated observation of this relationship is already saved.'
      : 'A newer observation of this relationship is already saved.'} Nothing was replaced. If the saved time is wrong, delete that observation before saving this one.`);
  }
  const added = !existing;
  const merged = [observation, ...current.filter((item) => item.id !== observation.id)];
  const normalized = normalizeRelationshipObservationStore(merged).observations;
  let pruned = Math.max(0, merged.length - normalized.length);
  let bounded = normalized;
  while (bounded.length) {
    try {
      serializeRelationshipObservationStore(bounded);
      break;
    } catch {
      bounded = bounded.slice(0, -1);
      pruned += 1;
    }
  }
  if (!bounded.some((item) => item.id === observation.id)) {
    throw new Error('That relationship observation is too large for the bounded browser store.');
  }
  return { observations: bounded, record: observation, added, pruned };
}

export function deleteRelationshipObservation(rawStore: unknown, id: unknown): RelationshipObservation[] {
  const safeId = typeof id === 'string' && SAFE_ID_RE.test(id) ? id : '';
  if (!safeId) throw new Error('That retained relationship observation is invalid.');
  return normalizeRelationshipObservationStore(rawStore).observations.filter((item) => item.id !== safeId);
}

export function mergeRelationshipObservations(
  localRaw: unknown,
  importedRaw: unknown,
): { observations: RelationshipObservation[]; added: number; updated: number; skipped: number; pruned: number } {
  assertWorkspaceInputGraph(localRaw, 'Local relationship-observation store');
  assertWorkspaceInputGraph(importedRaw, 'Imported relationship-observation document');
  const importedVersion = assertWorkspacePortableVersion(
    importedRaw,
    RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
    'Imported relationship-observation document',
  );
  const importedRecord = record(importedRaw);
  if (importedRecord?.schema !== undefined && importedRecord.schema !== RELATIONSHIP_OBSERVATION_SCHEMA) {
    throw new Error('This JSON section is not a WHOISleuth relationship-observation export.');
  }
  if (importedVersion !== null && importedVersion > RELATIONSHIP_OBSERVATION_SCHEMA_VERSION) {
    throw new Error(`This relationship-observation section uses newer schema ${importedVersion}. Update the app before importing it.`);
  }
  const local = normalizeRelationshipObservationStore(localRaw).observations;
  const importedInput = observationList(importedRaw);
  const byId = new Map(local.map((item) => [item.id, item]));
  let added = 0;
  let updated = 0;
  let skipped = Math.max(0, importedInput.length - MAX_RELATIONSHIP_OBSERVATION_INPUTS);
  for (const candidate of importedInput.slice(0, MAX_RELATIONSHIP_OBSERVATION_INPUTS)) {
    const observation = normalizeRelationshipObservation(candidate, importedVersion ?? RELATIONSHIP_OBSERVATION_SCHEMA_VERSION);
    if (!observation) { skipped += 1; continue; }
    const existing = byId.get(observation.id);
    if (existing && compareRecency(observation, existing) <= 0) {
      skipped += 1;
      continue;
    }
    if (existing) updated += 1;
    else added += 1;
    byId.set(observation.id, observation);
  }
  const mergedInput = [...byId.values()];
  const normalized = normalizeRelationshipObservationStore(mergedInput).observations;
  let pruned = Math.max(0, mergedInput.length - normalized.length);
  let bounded = normalized;
  while (bounded.length) {
    try {
      serializeRelationshipObservationStore(bounded);
      break;
    } catch {
      bounded = bounded.slice(0, -1);
      pruned += 1;
    }
  }
  return { observations: bounded, added, updated, skipped, pruned };
}

export function buildRelationshipObservationExport(
  raw: unknown,
  generatedAt = new Date().toISOString(),
): RelationshipObservationExport {
  const normalized = normalizeRelationshipObservationStore(raw);
  return {
    schema: RELATIONSHIP_OBSERVATION_SCHEMA,
    version: RELATIONSHIP_OBSERVATION_SCHEMA_VERSION,
    generatedAt: timestamp(generatedAt) || new Date().toISOString(),
    observations: normalized.observations,
    limitations: [
      'These are analyst-selected derived pivots, not proof of ownership, coordination, intent, or maliciousness.',
      'The export excludes the originating raw lookup responses and complete Bulk scan.',
    ],
  };
}
