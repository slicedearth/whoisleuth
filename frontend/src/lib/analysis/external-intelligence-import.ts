import { normalizeEvidenceDomain } from '../../../../packages/evidence/domain-name.mts';
import type { CaseRecord } from './case-model.ts';
import {
  MAX_ASSERTION_PROVENANCE_MARKINGS,
  MAX_CASE_ASSERTIONS,
  mergeCaseAssertions,
  normalizeCaseAssertions,
  type CaseAssertionExternalEntityType,
  type CaseAssertionExternalProvenance,
  type CaseAssertionPublisherValidity,
  type CaseAssertionRecord,
} from './case-response-model.ts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import { hasUnsafeRetainedText } from '../../../../packages/interchange/retained-text.mts';
import { markingFromText, mispTagMarkings, tlpLabel } from '../../../../packages/interchange/sharing-policy.mts';
import { canonicalArtifactJsonV2 } from '../../../../packages/evidence/artifact-integrity.mts';
import { recordOrNull } from '../../../../lib/json-record.mts';

export const MAX_EXTERNAL_INTELLIGENCE_IMPORT_BYTES = 512 * 1024;
export const MAX_EXTERNAL_INTELLIGENCE_OBJECTS = 500;
export const MAX_EXTERNAL_INTELLIGENCE_ITEMS = 100;
export const MAX_EXTERNAL_INTELLIGENCE_EXCLUSIONS = 100;
export const MAX_EXTERNAL_INTELLIGENCE_TREE_DEPTH = 12;
export const MAX_EXTERNAL_INTELLIGENCE_TREE_NODES = 8_000;

export type ExternalIntelligenceFormat = 'stix' | 'misp';
export type ExternalIntelligenceClaimType = 'attribute' | 'indicator' | 'observable';

export type ExternalIntelligenceItem = Readonly<{
  key: string;
  externalId: string | null;
  entityType: CaseAssertionExternalEntityType;
  entityValue: string;
  claimType: ExternalIntelligenceClaimType;
  observedAt: string | null;
  createdAt: string | null;
  modifiedAt: string | null;
  publisher: string | null;
  confidence: number | null;
  labels: readonly string[];
  markings: readonly string[];
  /** A STIX Indicator's stated validity window, or a MISP expiration sighting's time; null when the format states none. */
  publisherValidity: CaseAssertionPublisherValidity | null;
}>;

export type ExternalIntelligenceExclusion = Readonly<{
  externalId: string | null;
  type: string;
  reason: string;
}>;

type MispSightingNote = Readonly<{
  attributeId: string;
  kind: 'false_positive' | 'expiry';
  time: string | null;
  organisation: string | null;
}>;

export type ExternalIntelligenceSourceInspection = Readonly<{
  objectCount: number;
  objectTypes: readonly Readonly<{ type: string; count: number }>[];
  relationships: readonly Readonly<{ id: string | null; type: string | null; source: string | null; target: string | null;
    sourceState: string; targetState: string; createdAt: string | null; modifiedAt: string | null; markings: readonly string[] }>[];
  omittedRelationships: number;
  transformations: readonly string[];
  mispSightings?: Readonly<{ notes: readonly MispSightingNote[]; omitted: number }>;
}>;

export type ExternalIntelligencePreview = Readonly<{
  format: ExternalIntelligenceFormat;
  sourceName: string;
  publisher: string | null;
  sourceDigestSha256: string;
  items: readonly ExternalIntelligenceItem[];
  duplicatesSkipped: number;
  conflicts: readonly ExternalIntelligenceExclusion[];
  exclusions: readonly ExternalIntelligenceExclusion[];
  /** Identifiers the publisher withdrew in this file, compared against a Case's earlier imports. */
  withdrawnExternalIds: readonly string[];
  truncated: boolean;
  limitations: readonly string[];
  sourceInspection?: ExternalIntelligenceSourceInspection;
}>;

export type ExternalIntelligenceMergeResult = Readonly<{
  cases: CaseRecord[];
  record: CaseRecord;
  assertionsAdded: number;
  duplicatesSkipped: number;
  capacitySkipped: number;
  /** Selected items whose publisher validity ended between preview and save. */
  expiredSkipped: number;
}>;

type Candidate = Omit<ExternalIntelligenceItem, 'key'>;

const SHA256_RE = /^[0-9a-f]{64}$/u;
const STIX_ID_RE = /^[a-z0-9-]{1,80}--[0-9a-f-]{8,100}$/u;
/** Context objects that are read for provenance and never imported as findings. */
const STIX_CONTEXT_TYPES: readonly string[] = ['identity', 'marking-definition', 'observed-data', 'relationship'];

/** A STIX identifier is `<type>--<UUID>`; one whose prefix names another type is malformed. */
function stixIdMatchesType(id: string | null, type: string | null): boolean {
  return Boolean(id && type && STIX_ID_RE.test(id) && id.slice(0, id.indexOf('--')) === type);
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const record = recordOrNull;

function text(value: unknown, maximum: number): string | null {
  if (typeof value === 'string' && hasUnsafeRetainedText(value)) {
    throw new TypeError('External intelligence text contains unsafe control or formatting characters.');
  }
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) return null;
  return value.trim();
}

function mispDistribution(value: unknown, prefix: '' | 'attribute-'): string[] {
  if (value === undefined) return [];
  const normalized = text(String(value), 20);
  if (!normalized) throw new TypeError('MISP distribution must be bounded text without unsafe formatting characters.');
  return [`${prefix}distribution=${normalized}`];
}

function iso(value: unknown): string | null {
  const candidate = text(value, 64);
  return candidate ? normalizeExplicitIsoTimestamp(candidate) : null;
}

function optionalIso(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  const normalized = iso(value);
  if (!normalized) throw new TypeError(`${label} must include an explicit timezone.`);
  return normalized;
}

function epochIso(value: unknown): string | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,12}$/u.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(numeric) || numeric < 0) return null;
  const parsed = new Date(numeric * 1_000);
  return Number.isFinite(parsed.getTime()) ? normalizeExplicitIsoTimestamp(parsed.toISOString()) : null;
}

function confidence(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
}

function stringList(value: unknown, maximum = 20): string[] {
  if (!Array.isArray(value)) return [];
  const output = new Set<string>();
  for (const item of value.slice(0, maximum * 2)) {
    const normalized = text(item, 240);
    if (normalized) output.add(normalized);
    if (output.size >= maximum) break;
  }
  return [...output].sort();
}

function tagNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return stringList(value.map((item) => record(item)?.name), 20);
}

function normalizeIpv4(value: unknown): string | null {
  const candidate = text(value, 64);
  if (!candidate || !/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(candidate)) return null;
  const octets = candidate.split('.').map(Number);
  return octets.every((item) => Number.isInteger(item) && item >= 0 && item <= 255)
    ? octets.join('.')
    : null;
}

function normalizeIpv6(value: unknown): string | null {
  const candidate = text(value, 128);
  if (!candidate || !candidate.includes(':') || candidate.includes('%')) return null;
  try {
    const hostname = new URL(`http://[${candidate}]/`).hostname.toLowerCase();
    return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  } catch {
    return null;
  }
}

function normalizeUrl(value: unknown): string | null {
  const candidate = text(value, 1_000);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    parsed.hash = '';
    const normalized = parsed.toString();
    return normalized.length <= 1_000 ? normalized : null;
  } catch {
    return null;
  }
}

function normalizeAsn(value: unknown): string | null {
  const numeric = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^(?:AS)?\d{1,10}$/iu.test(value.trim())
      ? Number(value.trim().replace(/^AS/iu, ''))
      : NaN;
  return Number.isSafeInteger(numeric) && numeric > 0 && numeric <= 4_294_967_295 ? `AS${numeric}` : null;
}

function normalizeCertificate(value: unknown): string | null {
  const candidate = text(value, 128)?.replaceAll(':', '').toLowerCase() ?? '';
  return /^[0-9a-f]{64}$/u.test(candidate) ? candidate : null;
}

function normalizedEntity(
  type: CaseAssertionExternalEntityType,
  value: unknown,
): string | null {
  if (type === 'domain' || type === 'hostname') return normalizeEvidenceDomain(value) || null;
  if (type === 'url') return normalizeUrl(value);
  if (type === 'ipv4') return normalizeIpv4(value);
  if (type === 'ipv6') return normalizeIpv6(value);
  if (type === 'asn') return normalizeAsn(value);
  return normalizeCertificate(value);
}

function stableItemKey(item: Candidate): string {
  return [
    item.claimType,
    item.entityType,
    item.entityValue,
    item.externalId ?? '',
  ].join('\u0000');
}

function exclusion(externalId: unknown, type: unknown, reason: string): ExternalIntelligenceExclusion {
  return {
    externalId: text(externalId, 200),
    type: text(type, 80) ?? 'unknown',
    reason,
  };
}

export function assertExternalIntelligenceTreeBounds(value: unknown): void {
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const current = stack.pop();
    if (!current) break;
    nodes += 1;
    if (nodes > MAX_EXTERNAL_INTELLIGENCE_TREE_NODES) {
      throw new Error('The intelligence document exceeds the bounded node limit.');
    }
    if (current.depth > MAX_EXTERNAL_INTELLIGENCE_TREE_DEPTH) {
      throw new Error('The intelligence document is nested too deeply.');
    }
    if (Array.isArray(current.value)) {
      if (current.value.length > MAX_EXTERNAL_INTELLIGENCE_OBJECTS * 4) {
        throw new Error('The intelligence document contains an oversized array.');
      }
      for (const child of current.value) stack.push({ value: child, depth: current.depth + 1 });
      continue;
    }
    const object = record(current.value);
    if (!object) continue;
    const entries = Object.entries(object);
    if (entries.length > 200) throw new Error('The intelligence document contains an oversized object.');
    for (const [key, child] of entries) {
      if (!text(key, 160)) throw new Error('The intelligence document contains an unsafe object key.');
      stack.push({ value: child, depth: current.depth + 1 });
    }
  }
}

function stixEntity(type: unknown, item: Record<string, unknown>): {
  entityType: CaseAssertionExternalEntityType;
  value: unknown;
} | null {
  if (type === 'domain-name') return { entityType: 'domain', value: item.value };
  if (type === 'url') return { entityType: 'url', value: item.value };
  if (type === 'ipv4-addr') return { entityType: 'ipv4', value: item.value };
  if (type === 'ipv6-addr') return { entityType: 'ipv6', value: item.value };
  if (type === 'autonomous-system') return { entityType: 'asn', value: item.number };
  if (type === 'x509-certificate') {
    const hashes = record(item.hashes);
    return { entityType: 'certificate', value: hashes?.['SHA-256'] ?? hashes?.sha256 };
  }
  return null;
}

function stixPatternEntity(pattern: unknown): {
  entityType: CaseAssertionExternalEntityType;
  value: string;
} | null {
  const candidate = text(pattern, 1_200);
  if (!candidate) return null;
  const stringMatch = candidate.match(/^\[(domain-name|url|ipv4-addr|ipv6-addr):value\s*=\s*'([^'\\]{1,1000})'\]$/u);
  if (stringMatch?.[1] && stringMatch[2]) {
    const entityType = ({
      'domain-name': 'domain',
      url: 'url',
      'ipv4-addr': 'ipv4',
      'ipv6-addr': 'ipv6',
    } as const)[stringMatch[1] as 'domain-name' | 'url' | 'ipv4-addr' | 'ipv6-addr'];
    return { entityType, value: stringMatch[2] };
  }
  const asnMatch = candidate.match(/^\[autonomous-system:number\s*=\s*(\d{1,10})\]$/u);
  if (asnMatch?.[1]) return { entityType: 'asn', value: asnMatch[1] };
  const certificateMatch = candidate.match(/^\[x509-certificate:hashes\.'SHA-256'\s*=\s*'([0-9a-fA-F:]{64,95})'\]$/u);
  return certificateMatch?.[1] ? { entityType: 'certificate', value: certificateMatch[1] } : null;
}

function resolveStixMarkings(
  refs: unknown,
  definitions: ReadonlyMap<string, string | null>,
): string[] | null {
  if (refs === undefined) return [];
  if (!Array.isArray(refs) || refs.length > MAX_ASSERTION_PROVENANCE_MARKINGS) return null;
  const markings = new Set<string>();
  for (const ref of refs) {
    const label = typeof ref === 'string' ? definitions.get(ref) : null;
    if (!label) return null;
    markings.add(label);
  }
  return [...markings].sort();
}

function hasStixMarkings(value: unknown): boolean {
  return value !== undefined && !(Array.isArray(value) && value.length === 0);
}

/** An ordering key only: normalise the timezone without losing fractional precision. */
function stixVersionTime(value: unknown): string | null {
  const utc = iso(value);
  if (!utc || typeof value !== 'string') return null;
  const submillis = value.match(/\.\d{3}(\d+)/u)?.[1]?.replace(/0+$/u, '') ?? '';
  return utc.slice(0, -1) + submillis;
}

/** Revocation is permanent within one consistent version chain (STIX 2.1 §3.6). */
function currentStixRevisions(objects: readonly (Record<string, unknown> | null)[]): Readonly<{
  current: ReadonlySet<Record<string, unknown>>;
  superseded: ReadonlySet<Record<string, unknown>>;
  unresolved: ReadonlyMap<string, string>;
  withdrawn: ReadonlySet<string>;
  excludedWithdrawals: ReadonlyMap<Record<string, unknown>, string>;
}> {
  const byId = new Map<string, Array<{ item: Record<string, unknown>; created: string | null; modified: string | null; creator: string | null }>>();
  const excludedWithdrawals = new Map<Record<string, unknown>, string>();
  for (const item of objects) {
    const id = item ? text(item.id, 200) : null;
    const type = item ? text(item.type, 80) : null;
    // A copy whose identifier does not match its own type cannot join that ID's chain.
    if (!item || !id || !stixIdMatchesType(id, type)) continue;
    const created = stixVersionTime(item.created), modified = stixVersionTime(item.modified);
    const creator = text(item.created_by_ref, 200);
    if (item.revoked === true) {
      const validCreator = creator?.startsWith('identity--') && UUID_RE.test(creator.slice('identity--'.length));
      if (stixEntity(type, item)) {
        const uuid = id.slice(id.indexOf('--') + 2);
        if (!UUID_RE.test(uuid) || !validCreator || !created || !modified || modified <= created) {
          excludedWithdrawals.set(item, 'A withdrawal on an observable requires a valid object ID, an identified producer, a creation time and a later modification time. This copy was excluded.');
          continue;
        }
        // A name-based UUID does not disclose its namespace. The common SCO
        // namespace is shared and cannot be used for versioning (STIX 2.1 §3.6).
        if (uuid[14] === '5' || uuid[14] === '3') {
          excludedWithdrawals.set(item, 'The name-based observable ID does not establish a producer-specific namespace. This withdrawal was not applied.');
          continue;
        }
      }
      if ((item.created_by_ref !== undefined && !validCreator) || (item.created !== undefined && !created)
        || (item.modified !== undefined && !modified) || (created && modified && modified < created)) {
        excludedWithdrawals.set(item, 'This withdrawal has invalid version metadata and cannot retire another copy.');
        continue;
      }
    }
    if (!modified && item.modified != null && item.modified !== '') throw new TypeError('STIX modified must include an explicit timezone.');
    const revisions = byId.get(id) ?? [];
    revisions.push({ item, modified, creator, created });
    byId.set(id, revisions);
  }
  const current = new Set<Record<string, unknown>>();
  const superseded = new Set<Record<string, unknown>>();
  const unresolved = new Map<string, string>(), withdrawn = new Set<string>();
  for (const [id, revisions] of byId) {
    const versioned = revisions.filter((revision) => revision.modified !== null).length;
    const hasWithdrawal = revisions.some((revision) => revision.item.revoked === true);
    if (revisions.length > 1 && (versioned || hasWithdrawal)
      && (new Set(revisions.flatMap((r) => r.creator ? [r.creator] : [])).size > 1
        || new Set(revisions.flatMap((r) => r.created ? [r.created] : [])).size > 1)) {
      unresolved.set(id, 'Copies with this STIX identifier disagree about the creator or creation time, so they cannot establish a single version chain.');
      continue;
    }
    if (hasWithdrawal) { withdrawn.add(id); continue; }
    // Unversioned objects (such as cyber observables) keep the existing duplicate handling.
    if (revisions.length === 1 || versioned === 0) {
      for (const revision of revisions) current.add(revision.item);
      continue;
    }
    if (versioned !== revisions.length) {
      unresolved.set(id, 'Copies of this STIX object mix versioned and unversioned records, so the current version cannot be established.');
      continue;
    }
    const latest = revisions.reduce((value, revision) => revision.modified! > value ? revision.modified! : value, '');
    const winners = revisions.filter((revision) => revision.modified === latest);
    if (new Set(winners.map((revision) => canonicalArtifactJsonV2(revision.item))).size > 1) {
      unresolved.set(id, 'Two different revisions of this STIX object share the latest modified time.');
      continue;
    }
    for (const revision of revisions) {
      if (revision.modified !== latest) superseded.add(revision.item);
      else current.add(revision.item);
    }
  }
  return { current, superseded, unresolved, withdrawn, excludedWithdrawals };
}

function parseStix(
  root: Record<string, unknown>,
  now: number,
): Omit<ExternalIntelligencePreview, 'sourceDigestSha256' | 'items' | 'duplicatesSkipped' | 'conflicts' | 'truncated'> & {
  candidates: Candidate[];
} {
  const withdrawnExternalIds = new Set<string>();
  if (root.type !== 'bundle' || !Array.isArray(root.objects)) throw new Error('STIX import requires a STIX 2.1 bundle.');
  if (root.objects.length > MAX_EXTERNAL_INTELLIGENCE_OBJECTS) {
    throw new Error(`STIX bundles are limited to ${MAX_EXTERNAL_INTELLIGENCE_OBJECTS} objects.`);
  }
  const objects = root.objects.map(record);
  if (objects.some((item) => item?.spec_version !== undefined && item.spec_version !== '2.1')) {
    throw new Error('Only STIX 2.1 objects are supported.');
  }
  const revisions = currentStixRevisions(objects);
  const reportedChains = new Set<string>();
  const identities = new Map<string, string | null>();
  const markingDefinitions = new Map<string, string | null>();
  const observations = new Map<string, { observedAt: string; creator: string | null } | null>();
  for (const item of objects) {
    if (!item || !revisions.current.has(item)) continue;
    const id = text(item.id, 200);
    // The claim cannot carry settings for individual fields borrowed from context.
    const markedContext = hasStixMarkings(item.object_marking_refs) || hasStixMarkings(item.granular_markings);
    if (item.type === 'identity' && id) {
      const name = markedContext ? null : text(item.name, 160);
      if (name || markedContext) identities.set(id, identities.has(id) && identities.get(id) !== name ? null : name);
    }
    if (item.type === 'marking-definition' && id) {
      const declared = !markedContext && item.definition_type === 'tlp' ? text(record(item.definition)?.tlp, 40) : null;
      const marking = declared ? markingFromText(declared) : null;
      const label = marking ? tlpLabel(marking) : null;
      markingDefinitions.set(id, markingDefinitions.has(id) && markingDefinitions.get(id) !== label ? null : label);
    }
    if (item.type === 'observed-data' && item.revoked !== true && Array.isArray(item.object_refs)) {
      // Attribution and markings apply to the entire admitted array, not just the preview rows.
      const references = stringList(item.object_refs, item.object_refs.length);
      if (markedContext) {
        // Don't present an earlier unmarked time as the latest observation.
        for (const reference of references) observations.set(reference, null);
        continue;
      }
      const observedAt = optionalIso(item.last_observed, 'STIX last_observed')
        ?? optionalIso(item.first_observed, 'STIX first_observed');
      if (observedAt) {
        const creator = text(item.created_by_ref, 200);
        for (const reference of references) {
          const prior = observations.get(reference);
          if (prior === null) continue;
          if (!prior || observedAt > prior.observedAt) observations.set(reference, { observedAt, creator });
          else if (observedAt === prior.observedAt && creator !== prior.creator) {
            observations.set(reference, { observedAt, creator: null });
          }
        }
      }
    }
  }
  const candidates: Candidate[] = [];
  const exclusions: ExternalIntelligenceExclusion[] = [];
  const heldMarkingIds = new Set<string>();
  const markingsById = new Map<string, Set<string>>();
  for (const item of objects) {
    if (!item) {
      exclusions.push(exclusion(null, null, 'Malformed STIX object.'));
      continue;
    }
    const type = text(item.type, 80);
    const externalId = text(item.id, 200);
    if (!type || !externalId || !STIX_ID_RE.test(externalId)) {
      exclusions.push(exclusion(item.id, item.type, 'Missing or invalid STIX type or identifier.'));
      continue;
    }
    if (!stixIdMatchesType(externalId, type)) {
      exclusions.push(exclusion(externalId, type, 'The STIX identifier names a different object type.'));
      continue;
    }
    const invalidWithdrawal = revisions.excludedWithdrawals.get(item);
    if (invalidWithdrawal) {
      exclusions.push(exclusion(externalId, type, invalidWithdrawal));
      continue;
    }
    const direct = stixEntity(type, item);
    // Version-chain outcomes apply to the whole ID, whatever its pattern, and are
    // settled before importability so a withdrawal still reaches an earlier claim.
    const chainReason = revisions.withdrawn.has(externalId) ? 'The publisher withdrew this STIX object (revoked). Revocation is permanent; no version of it is admitted.'
      : revisions.unresolved.get(externalId);
    if (chainReason) {
      // Only an object that could have become a claim can withdraw one.
      if (revisions.withdrawn.has(externalId) && (type === 'indicator' || direct)) withdrawnExternalIds.add(externalId);
      if (!reportedChains.has(externalId) && !STIX_CONTEXT_TYPES.includes(type)) exclusions.push(exclusion(externalId, type, chainReason));
      reportedChains.add(externalId);
      continue;
    }
    const patterned = type === 'indicator' && item.pattern_type === 'stix' ? stixPatternEntity(item.pattern) : null;
    const entity = direct ?? patterned;
    if (!entity) {
      if (!STIX_CONTEXT_TYPES.includes(type)) {
        exclusions.push(exclusion(externalId, type, 'Unsupported STIX object or indicator pattern.'));
      }
      continue;
    }
    const entityValue = normalizedEntity(entity.entityType, entity.value);
    if (!entityValue) {
      exclusions.push(exclusion(externalId, type, 'The supported STIX entity value is malformed or unsafe.'));
      continue;
    }
    if (revisions.superseded.has(item)) {
      exclusions.push(exclusion(externalId, type, 'A later revision of this STIX object in the same bundle supersedes it.'));
      continue;
    }
    if (item.revoked !== undefined && typeof item.revoked !== 'boolean') {
      exclusions.push(exclusion(externalId, type, 'The STIX revoked property is malformed.'));
      continue;
    }
    const markings = resolveStixMarkings(item.object_marking_refs, markingDefinitions);
    if (!markings || hasStixMarkings(item.granular_markings)) {
      heldMarkingIds.add(externalId);
      exclusions.push(exclusion(null, type, 'This STIX object has field-level, unresolved, or over-limit markings that cannot be retained safely. No claim was imported.'));
      continue;
    }
    let publisherValidity: CaseAssertionPublisherValidity | null = null;
    if (type === 'indicator') {
      const validFrom = optionalIso(item.valid_from, 'STIX valid_from');
      const validUntil = optionalIso(item.valid_until, 'STIX valid_until');
      if (validFrom && validUntil && Date.parse(validUntil) <= Date.parse(validFrom)) {
        exclusions.push(exclusion(externalId, type, 'The STIX validity period is malformed: valid_until is not after valid_from.'));
        continue;
      }
      if (validUntil && now >= Date.parse(validUntil)) {
        exclusions.push(exclusion(externalId, type, `The publisher's validity period ended at ${validUntil}.`));
        continue;
      }
      if (validFrom || validUntil) publisherValidity = { validFrom, validUntil };
    }
    const observation = direct ? observations.get(externalId) : undefined;
    const creator = observation ? observation.creator : text(item.created_by_ref, 200);
    const publisher = identities.get(creator ?? '') ?? null;
    const allMarkings = markingsById.get(externalId) ?? new Set<string>();
    for (const marking of markings) allMarkings.add(marking);
    markingsById.set(externalId, allMarkings);
    candidates.push({
      externalId,
      entityType: entity.entityType,
      entityValue,
      claimType: direct ? 'observable' : 'indicator',
      observedAt: observation?.observedAt ?? null,
      createdAt: optionalIso(item.created, 'STIX created'),
      modifiedAt: optionalIso(item.modified, 'STIX modified'),
      publisher,
      confidence: confidence(item.confidence),
      labels: stringList(item.labels),
      markings,
      publisherValidity,
    });
  }
  return {
    format: 'stix',
    sourceName: text(root.id, 160) ?? 'STIX 2.1 bundle',
    publisher: null,
    // An unmarked copy of the same current object cannot stand in for a held copy
    // or erase a restriction on a matching value. Superseded revisions stay out.
    candidates: candidates.filter(item => !heldMarkingIds.has(item.externalId!))
      .map(item => ({ ...item, markings: [...markingsById.get(item.externalId!)!].sort() })),
    exclusions,
    withdrawnExternalIds: [...withdrawnExternalIds].sort(),
    limitations: [
      'Only bounded domain, URL, IP, ASN, certificate, and simple exact-match Indicator objects are supported.',
      'Supported whole-object TLP markings are retained. Claims with field-level, unresolved or over-limit markings are excluded; marked context is not used to populate observation times or publisher names.',
      'STIX observed-data times are retained as observation times. Indicator valid_from and valid_until are kept as the publisher\'s validity window, not as observation times.',
      'Only the latest revision of each STIX object is used. Withdrawn (revoked) objects and indicators whose validity has ended are listed as exclusions, not imported.',
      'Observable time and publisher come from the latest referenced observed-data record. Conflicting publishers at that time remain unknown; unreferenced identities are never treated as the publisher.',
      'WHOISleuth imports external claims as case assertions. It does not independently collect, verify, score, enrich, or act on them.',
    ],
  };
}

function mispEntity(type: unknown, value: unknown): {
  entityType: CaseAssertionExternalEntityType;
  value: unknown;
} | null {
  if (type === 'domain') return { entityType: 'domain', value };
  if (type === 'hostname') return { entityType: 'hostname', value };
  if (type === 'url') return { entityType: 'url', value };
  if (type === 'ip-src' || type === 'ip-dst') {
    return { entityType: typeof value === 'string' && value.includes(':') ? 'ipv6' : 'ipv4', value };
  }
  if (type === 'AS') return { entityType: 'asn', value };
  if (type === 'x509-fingerprint-sha256') return { entityType: 'certificate', value };
  return null;
}

/**
 * The attribute one MISP sighting reports on. Its `attribute_uuid` is the reference; its own `uuid` names only the
 * sighting. A record nested under an attribute may omit the reference, but one that names something else, or is not a
 * UUID, conflicts with its position and binds to neither attribute.
 */
function mispSightingAttributeId(sighting: Record<string, unknown>, enclosingId: string | null): string | null {
  const reference = sighting.attribute_uuid;
  if (reference === undefined || reference === null) return enclosingId;
  const declaredId = typeof reference === 'string' && UUID_RE.test(reference) ? reference.toLowerCase() : null;
  return enclosingId === null || declaredId === enclosingId ? declaredId : null;
}

/** Every sighting bound to an attribute, event-level first, within the document's own structure bounds. */
function* boundMispSightings(event: Record<string, unknown>): Generator<Readonly<{ attributeId: string; sighting: Record<string, unknown> }>> {
  const groups: Array<readonly [unknown, string | null]> = [[event.Sighting, null]];
  for (const raw of event.Attribute as unknown[]) {
    const attribute = record(raw);
    if (typeof attribute?.uuid === 'string' && UUID_RE.test(attribute.uuid)) groups.push([attribute.Sighting, attribute.uuid.toLowerCase()]);
  }
  for (const [sightings, enclosingId] of groups) {
    if (!Array.isArray(sightings)) continue;
    for (const raw of sightings) {
      const sighting = record(raw);
      const attributeId = sighting ? mispSightingAttributeId(sighting, enclosingId) : null;
      if (sighting && attributeId) yield { attributeId, sighting };
    }
  }
}

/**
 * MISP has no attribute validity field; an expiration sighting (type 2) is its stated expiry. Every expiration sighting
 * for each attribute is read, within the document's own structure bounds and before any display cap: the earliest
 * valid time is the attribute's expiry, and one without a usable time makes the expiry unknown.
 */
function mispExpiryByAttribute(event: Record<string, unknown>): Map<string, Readonly<{ until: string | null; unknown: boolean }>> {
  const expiries = new Map<string, { until: string | null; unknown: boolean }>();
  for (const { attributeId, sighting } of boundMispSightings(event)) {
    if (sighting.type !== '2' && sighting.type !== 2) continue;
    const current = expiries.get(attributeId) ?? { until: null, unknown: false };
    const time = epochIso(sighting.date_sighting);
    if (!time) current.unknown = true;
    else if (!current.until || Date.parse(time) < Date.parse(current.until)) current.until = time;
    expiries.set(attributeId, current);
  }
  return expiries;
}

function parseMisp(
  root: Record<string, unknown>,
  nowMs: number,
): Omit<ExternalIntelligencePreview, 'sourceDigestSha256' | 'items' | 'duplicatesSkipped' | 'conflicts' | 'truncated'> & {
  candidates: Candidate[];
  ambiguousIds: Set<string>;
} {
  const event = record(root.Event);
  if (!event || !Array.isArray(event.Attribute)) throw new Error('MISP import requires one event with an Attribute array.');
  if (event.Attribute.length > MAX_EXTERNAL_INTELLIGENCE_OBJECTS) {
    throw new Error(`MISP events are limited to ${MAX_EXTERNAL_INTELLIGENCE_OBJECTS} attributes.`);
  }
  const organization = record(event.Orgc);
  const publisher = text(organization?.name, 160);
  const sourceName = text(event.info, 160) ?? 'MISP event';
  const eventLabels = tagNames(event.Tag);
  const eventMarkings = [
    ...mispTagMarkings(event.Tag).map(tlpLabel),
    ...mispDistribution(event.distribution, ''),
    ...(text(record(event.SharingGroup)?.name, 160) ? [`sharing-group=${text(record(event.SharingGroup)?.name, 160)}`] : []),
  ];
  const candidates: Candidate[] = [];
  const exclusions: ExternalIntelligenceExclusion[] = [];
  const withdrawnExternalIds = new Set<string>();
  const expiries = mispExpiryByAttribute(event);
  const ambiguousIds = new Set<string>();
  const observations = new Map<string, string>();
  for (const raw of event.Attribute) {
    const item = record(raw);
    if (!item) {
      exclusions.push(exclusion(null, null, 'Malformed MISP attribute.'));
      continue;
    }
    const externalId = text(item.uuid, 200);
    const type = text(item.type, 80);
    if (!externalId || !UUID_RE.test(externalId) || !type) {
      exclusions.push(exclusion(item.uuid, item.type, 'Missing or invalid MISP attribute type or UUID.'));
      continue;
    }
    const id = externalId.toLowerCase();
    if (item.deleted === true) {
      withdrawnExternalIds.add(id);
      exclusions.push(exclusion(externalId, type, 'Deleted MISP attributes are not imported.'));
      continue;
    }
    const entity = mispEntity(type, item.value);
    if (!entity) {
      ambiguousIds.add(id);
      exclusions.push(exclusion(externalId, type, 'Unsupported MISP attribute type.'));
      continue;
    }
    const entityValue = normalizedEntity(entity.entityType, entity.value);
    if (!entityValue) {
      ambiguousIds.add(id);
      exclusions.push(exclusion(externalId, type, 'The supported MISP attribute value is malformed or unsafe.'));
      continue;
    }
    // As with an ended STIX validity: an elapsed or unknown expiry is excluded, and a future one is revalidated at save.
    const expiry = expiries.get(externalId.toLowerCase());
    if (expiry?.unknown) {
      exclusions.push(exclusion(externalId, type, 'An expiration sighting for this MISP attribute has no valid time, so whether it has expired cannot be established.'));
      continue;
    }
    if (expiry?.until && nowMs >= Date.parse(expiry.until)) {
      exclusions.push(exclusion(externalId, type, `A MISP expiration sighting marks this attribute expired at ${expiry.until}.`));
      continue;
    }
    const first = optionalIso(item.first_seen, 'MISP first_seen');
    const last = optionalIso(item.last_seen, 'MISP last_seen');
    const modifiedAt = epochIso(item.timestamp);
    const certainty = confidence(item.confidence);
    const provenance = JSON.stringify([type, first, last, modifiedAt, certainty]);
    if (observations.has(id) && observations.get(id) !== provenance) ambiguousIds.add(id);
    observations.set(id, provenance);
    candidates.push({
      externalId: id,
      entityType: entity.entityType,
      entityValue,
      claimType: 'attribute',
      observedAt: last ?? first,
      createdAt: null,
      modifiedAt,
      publisher,
      confidence: certainty,
      labels: [...new Set([...eventLabels, ...tagNames(item.Tag)])].sort().slice(0, 20),
      markings: [...new Set([...eventMarkings, ...mispTagMarkings(item.Tag).map(tlpLabel), ...mispDistribution(item.distribution, 'attribute-')])],
      publisherValidity: expiry?.until ? { validFrom: null, validUntil: expiry.until } : null,
    });
  }
  for (const id of withdrawnExternalIds) if (observations.has(id)) ambiguousIds.add(id);
  return {
    format: 'misp',
    ambiguousIds,
    sourceName,
    publisher,
    candidates,
    exclusions,
    withdrawnExternalIds: [...withdrawnExternalIds].sort(),
    limitations: [
      'Only bounded domain, hostname, URL, IP, ASN, and SHA-256 certificate-fingerprint attributes are supported.',
      'MISP first_seen and last_seen are retained as observation metadata. Attribute timestamp is retained separately as record modification time.',
      'WHOISleuth does not preserve MISP comments, publish events, enable correlation or IDS flags, or contact another system.',
    ],
  };
}

function finalizePreview(
  parsed: ReturnType<typeof parseStix> | ReturnType<typeof parseMisp>,
  sourceDigestSha256: string,
): ExternalIntelligencePreview {
  const conflictKeys = new Set<string>('ambiguousIds' in parsed ? parsed.ambiguousIds : []);
  const externalValues = new Map<string, string>();
  for (const candidate of parsed.candidates) {
    if (!candidate.externalId) continue;
    const valueKey = `${candidate.entityType}\u0000${candidate.entityValue}`;
    const existing = externalValues.get(candidate.externalId);
    if (existing && existing !== valueKey) conflictKeys.add(candidate.externalId);
    else externalValues.set(candidate.externalId, valueKey);
  }
  const conflicts = parsed.candidates
    .filter((candidate) => candidate.externalId && conflictKeys.has(candidate.externalId))
    .map((candidate) => exclusion(candidate.externalId, candidate.entityType, 'Copies of this identifier disagree on the value, provenance or withdrawal.'));
  const unique = new Map<string, ExternalIntelligenceItem>();
  let duplicatesSkipped = 0;
  for (const candidate of parsed.candidates) {
    if (candidate.externalId && conflictKeys.has(candidate.externalId)) continue;
    const key = stableItemKey(candidate);
    const previous = unique.get(key);
    if (previous) {
      if (parsed.format === 'misp') {
        const markings = [...new Set([...previous.markings, ...candidate.markings])];
        if (markings.length > MAX_ASSERTION_PROVENANCE_MARKINGS) throw new TypeError('Repeated MISP attributes have too many sharing restrictions.');
        const labels = [...new Set([...previous.labels, ...candidate.labels])].sort().slice(0, 20);
        unique.set(key, { ...previous, labels, markings: markings.sort() });
      }
      duplicatesSkipped += 1;
      continue;
    }
    unique.set(key, { ...candidate, key });
  }
  const all = [...unique.values()].sort((left, right) =>
    left.entityType.localeCompare(right.entityType)
    || left.entityValue.localeCompare(right.entityValue)
    || left.claimType.localeCompare(right.claimType)
    || left.key.localeCompare(right.key));
  const items = all.slice(0, MAX_EXTERNAL_INTELLIGENCE_ITEMS);
  return {
    format: parsed.format,
    sourceName: parsed.sourceName,
    publisher: parsed.publisher,
    sourceDigestSha256,
    items,
    duplicatesSkipped,
    conflicts: conflicts.slice(0, MAX_EXTERNAL_INTELLIGENCE_EXCLUSIONS),
    exclusions: parsed.exclusions.slice(0, MAX_EXTERNAL_INTELLIGENCE_EXCLUSIONS),
    // Case matching is bounded by the source object limit, not by the displayed-diagnostics cap.
    withdrawnExternalIds: parsed.withdrawnExternalIds.filter(id => !conflictKeys.has(id)).slice(0, MAX_EXTERNAL_INTELLIGENCE_OBJECTS),
    truncated: all.length > items.length
      || conflicts.length > MAX_EXTERNAL_INTELLIGENCE_EXCLUSIONS
      || parsed.exclusions.length > MAX_EXTERNAL_INTELLIGENCE_EXCLUSIONS,
    limitations: parsed.limitations,
  };
}

/** Only declared contrary/expiry opinions about admitted attributes are useful here.
 * The MISP instance's local IDs and free-text sighting sources are not displayed. */
function inspectMispSightings(event: Record<string, unknown>, accepted: ReadonlySet<string>) {
  const notes = new Map<string, MispSightingNote>();
  let omitted = 0;
  const instanceId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? String(value) : typeof value === 'string' && /^\d{1,20}$/u.test(value) ? value : null;
  for (const { attributeId, sighting } of boundMispSightings(event)) {
    const kind = sighting.type === '1' || sighting.type === 1 ? 'false_positive'
      : sighting.type === '2' || sighting.type === 2 ? 'expiry' : null;
    if (!kind || !accepted.has(attributeId)) continue;
    const organisation = record(sighting.Organisation);
    const organisationId = instanceId(sighting.org_id);
    const organisationName = organisationId && organisationId === instanceId(organisation?.id) ? organisation?.name : null;
    const name = typeof organisationName === 'string' && !hasUnsafeRetainedText(organisationName) ? text(organisationName, 120) : null;
    const note = { attributeId, kind, time: epochIso(sighting.date_sighting), organisation: name } as const;
    const key = JSON.stringify(note);
    if (notes.has(key)) continue;
    if (notes.size >= MAX_EXTERNAL_INTELLIGENCE_ITEMS) { omitted++; continue; }
    notes.set(key, note);
  }
  return { notes: [...notes.values()], omitted };
}

/** Source structure is a transient inspection, never an imported relationship. */
function inspectSourceStructure(root: Record<string, unknown>, preview: ExternalIntelligencePreview): ExternalIntelligenceSourceInspection {
  const event = record(root.Event);
  const objects = preview.format === 'stix' ? (root.objects as unknown[]).map(record)
    : [...(event!.Attribute as unknown[]).map(record), ...(Array.isArray(event!.Object) ? event!.Object.map(record) : [])];
  const counts = new Map<string, number>();
  const ids = new Map<string, number>();
  const accepted = new Set(preview.items.flatMap(item => item.externalId ? [item.externalId] : []));
  for (const item of objects) {
    const type = text(item?.type, 80) ?? (preview.format === 'misp' && item?.name ? 'object' : 'unsupported');
    counts.set(type, (counts.get(type) ?? 0) + 1);
    const id = preview.format === 'stix' ? text(item?.id, 200) : text(item?.uuid, 200)?.toLowerCase();
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  const reference = (value: unknown): string | null => {
    const id = text(value, 200);
    return id && (preview.format === 'stix' ? STIX_ID_RE : UUID_RE).test(id)
      ? preview.format === 'stix' ? id : id.toLowerCase() : null;
  };
  const state = (id: string | null) => !id ? 'Invalid or absent reference' : (ids.get(id) ?? 0) > 1
    ? 'Ambiguous repeated source identifier' : accepted.has(id) ? 'Accepted claim'
      : ids.has(id) ? 'Source object not imported as a claim' : 'Referenced object not present';
  const relationships: Array<ExternalIntelligenceSourceInspection['relationships'][number]> = [];
  let total = 0;
  for (const item of objects) {
    const links = preview.format === 'stix' ? item?.type === 'relationship' ? [item] : []
      : Array.isArray(item?.ObjectReference) ? item.ObjectReference.map(record) : [];
    for (const link of links) {
      total++;
      if (relationships.length >= MAX_EXTERNAL_INTELLIGENCE_OBJECTS) continue;
      const source = reference(preview.format === 'stix' ? link?.source_ref : item?.uuid);
      const target = reference(preview.format === 'stix' ? link?.target_ref : link?.referenced_uuid);
      relationships.push({ id: reference(preview.format === 'stix' ? link?.id : link?.uuid),
        type: text(link?.relationship_type, 80), source, target, sourceState: state(source), targetState: state(target),
        createdAt: iso(link?.created), modifiedAt: preview.format === 'stix' ? iso(link?.modified) : epochIso(link?.timestamp),
        markings: preview.format === 'stix' ? stringList(link?.object_marking_refs, 12) : [],
      });
    }
  }
  return { objectCount: objects.length, objectTypes: [...counts].map(([type, count]) => ({ type, count })),
    relationships, omittedRelationships: total - relationships.length,
    ...(preview.format === 'misp' ? { mispSightings: inspectMispSightings(event!, accepted) } : {}),
    transformations: [
      'Only the selected normalised claims become open Case assertions. Relationship objects, descriptions and comments are not imported.',
      'Domains, addresses and identifiers are normalised; URL fragments are omitted. Review retained fields before sharing query-bearing URLs.',
      preview.format === 'stix' ? 'Observation time and publisher use the latest referenced observed-data record; the original file remains the source for earlier records.'
        : 'Event tags and sharing restrictions accompany supported attributes. MISP objects and their references are inspected here but are not imported.',
    ],
  };
}

export function parseExternalIntelligenceDocument(
  value: unknown,
  sourceDigestSha256Raw: unknown,
  options: Readonly<{ now?: unknown }> = {},
): ExternalIntelligencePreview {
  const sourceDigestSha256 = text(sourceDigestSha256Raw, 64)?.toLowerCase() ?? '';
  if (!SHA256_RE.test(sourceDigestSha256)) throw new Error('External intelligence requires the local source file SHA-256 digest.');
  const evaluatedAt = options.now === undefined ? new Date().toISOString() : iso(options.now);
  if (!evaluatedAt) throw new Error('External intelligence review requires a valid evaluation time.');
  assertExternalIntelligenceTreeBounds(value);
  const root = record(value);
  if (!root) throw new Error('External intelligence must be a JSON object.');
  if (root.type === 'bundle' || record(root.Event)) {
    const preview = finalizePreview(root.type === 'bundle' ? parseStix(root, Date.parse(evaluatedAt)) : parseMisp(root, Date.parse(evaluatedAt)), sourceDigestSha256);
    return { ...preview, sourceInspection: inspectSourceStructure(root, preview) };
  }
  throw new Error('The selected file is neither a supported STIX 2.1 bundle nor a MISP event.');
}

function hash(value: string): string {
  let result = 2166136261 >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return (result >>> 0).toString(36);
}

function assertionKey(item: ExternalIntelligenceItem, digest: string): string {
  return [
    digest,
    item.externalId ?? '',
    item.claimType,
    item.entityType,
    item.entityValue,
  ].join('\u0000');
}

export function externalIntelligenceAssertionContent(
  item: ExternalIntelligenceItem,
  preview: ExternalIntelligencePreview,
): Omit<CaseAssertionRecord, 'id' | 'createdAt' | 'updatedAt'> {
  const provenance: CaseAssertionExternalProvenance = {
    origin: 'external_import',
    format: preview.format,
    sourceName: preview.sourceName,
    sourceDigestSha256: preview.sourceDigestSha256,
    publisher: item.publisher ?? preview.publisher,
    externalId: item.externalId,
    entityType: item.entityType,
    entityValue: item.entityValue,
    observedAt: item.observedAt,
    createdAt: item.createdAt,
    modifiedAt: item.modifiedAt,
    confidence: item.confidence,
    labels: [...item.labels],
    markings: [...item.markings],
    ...(item.publisherValidity ? { publisherValidity: { ...item.publisherValidity } } : {}),
  };
  const statement = `${preview.sourceName} reported ${item.entityType} ${item.entityValue} as an external ${item.claimType}.`;
  const record = normalizeCaseAssertions([{
    kind: 'unknown',
    statement: statement.slice(0, 2_000),
    rationale: 'Imported from a local intelligence file. WHOISleuth did not collect or independently verify this claim.',
    evidencePinIds: [],
    state: 'open',
    provenance,
  }], '1970-01-01T00:00:00.000Z')[0];
  if (!record) throw new TypeError('The claim has no valid retained Case projection.');
  const { id: _id, createdAt: _created, updatedAt: _updated, ...content } = record;
  return content;
}

function assertionFrom(item: ExternalIntelligenceItem, preview: ExternalIntelligencePreview, now: string): CaseAssertionRecord {
  return {
    ...externalIntelligenceAssertionContent(item, preview),
    id: `external-${preview.sourceDigestSha256.slice(0, 16)}-${hash(assertionKey(item, preview.sourceDigestSha256))}`,
    createdAt: now,
    updatedAt: now,
  };
}

export function mergeExternalIntelligenceIntoCase(
  current: readonly CaseRecord[],
  caseId: unknown,
  preview: ExternalIntelligencePreview,
  nowRaw: unknown = new Date().toISOString(),
): ExternalIntelligenceMergeResult {
  const id = text(caseId, 64);
  const now = iso(nowRaw);
  if (!id || !now) throw new Error('Select an existing case before merging external intelligence.');
  const index = current.findIndex((item) => item.id === id);
  const existing = current[index];
  if (index < 0 || !existing) throw new Error('The selected case no longer exists.');

  const provenanceKeys = new Set(existing.assertions.flatMap((item) => {
    const provenance = item.provenance;
    if (!provenance) return [];
    return [[
      provenance.sourceDigestSha256,
      provenance.externalId ?? '',
      provenance.entityType,
      provenance.entityValue,
    ].join('\u0000')];
  }));
  const additions: CaseAssertionRecord[] = [];
  let duplicatesSkipped = 0;
  let capacitySkipped = 0;
  let expiredSkipped = 0;
  const available = Math.max(0, MAX_CASE_ASSERTIONS - existing.assertions.length);
  for (const item of preview.items) {
    // Admission is decided at save time, so an older preview cannot admit a claim
    // whose publisher validity has since ended.
    if (item.publisherValidity?.validUntil && Date.parse(now) >= Date.parse(item.publisherValidity.validUntil)) {
      expiredSkipped += 1;
      continue;
    }
    const provenanceKey = [
      preview.sourceDigestSha256,
      item.externalId ?? '',
      item.entityType,
      item.entityValue,
    ].join('\u0000');
    if (provenanceKeys.has(provenanceKey)) {
      duplicatesSkipped += 1;
      continue;
    }
    if (additions.length >= available) {
      capacitySkipped += 1;
      continue;
    }
    provenanceKeys.add(provenanceKey);
    additions.push(assertionFrom(item, preview, now));
  }
  const assertions = mergeCaseAssertions(existing.assertions, additions, now);
  const recordValue: CaseRecord = {
    ...existing,
    assertions,
    updatedAt: additions.length ? now : existing.updatedAt,
  };
  const cases = [...current];
  cases[index] = recordValue;
  return {
    cases,
    record: recordValue,
    assertionsAdded: additions.length,
    duplicatesSkipped,
    capacitySkipped,
    expiredSkipped,
  };
}
