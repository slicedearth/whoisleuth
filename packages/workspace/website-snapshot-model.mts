import { normalizeDomain } from '../evidence/domain-name.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { validWebObservationMode } from '../evidence/lookup-target.mts';
import { assertWorkspaceDeclaredVersion, assertWorkspaceInputGraph, assertWorkspacePortableVersion, ordinaryWorkspaceRecord } from './hostile-input.mts';
import {
  MAX_WEBSITE_SNAPSHOTS,
  MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN,
  MAX_WEBSITE_SNAPSHOT_STORE_BYTES,
  PAGE_FINGERPRINT_PARSERS,
  SUPPORTED_WEBSITE_SNAPSHOT_SCHEMA_VERSIONS,
  WEBSITE_SNAPSHOT_SCHEMA,
  WEBSITE_SNAPSHOT_SCHEMA_VERSION,
} from '../contracts/workspace-portability.mts';

export {
  MAX_WEBSITE_SNAPSHOTS,
  MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN,
  MAX_WEBSITE_SNAPSHOT_IMPORT_BYTES,
  MAX_WEBSITE_SNAPSHOT_STORE_BYTES,
  SUPPORTED_WEBSITE_SNAPSHOT_SCHEMA_VERSIONS,
  WEBSITE_SNAPSHOT_SCHEMA,
  WEBSITE_SNAPSHOT_SCHEMA_VERSION,
} from '../contracts/workspace-portability.mts';

export type WebsiteSnapshotTechnology = Readonly<{
  id: string;
  name: string;
  category: string;
  confidence: string;
  roles: readonly string[];
}>;
export type WebsiteSnapshotProfileProvenance = Readonly<{
  technology: Readonly<{ version: number | null; state: 'known' | 'legacy_unknown' }>;
  securityPosture: Readonly<{ version: number | null; state: 'known' | 'legacy_unknown' }>;
  pageFingerprint: Readonly<{ version: number | null; state: 'known' | 'legacy_unknown' }>;
}>;
export type WebsiteSnapshotPosture = Readonly<{ id: string; state: string }>;
export type WebsiteSnapshotSource = Readonly<{ source: string; state: string }>;
export type WebsiteSnapshotDependency = Readonly<{
  recordType: 'CNAME' | 'HTTPS' | 'NS' | 'MX' | 'HTTP';
  target: string;
  state: 'candidate' | 'unresolved' | 'active' | 'unsupported' | 'false_positive';
  qualification: string;
  serviceFamily: string | null;
}>;
export type WebsiteCertificateObservation = Readonly<{
  observationVersion: 1;
  source: 'tls';
  collectionDepth: 'deep';
  fingerprintSha256: string;
  spkiFingerprintSha256: string | null;
  issuer: string | null;
  subject: string | null;
  serialNumber: string | null;
  validFrom: string | null;
  validTo: string | null;
  authorized: boolean | null;
  hostnameMatches: boolean | null;
  validity: string | null;
  complete: boolean;
  truncated: boolean;
}>;
export type WebsiteIdentityDigests = Readonly<{
  normalizedHtml: string | null;
  visibleText: string | null;
  domStructure: string | null;
  formStructure: string | null;
  resourceHosts: string | null;
  trackingIdentifiers: string | null;
  faviconHash: string | null;
}>;
export type WebsiteIdentityValues = Readonly<{
  resourceHosts: readonly string[];
  trackingIdentifiers: readonly { type: string; value: string }[];
  formActionOrigins: readonly string[];
}>;
export type WebsiteProfileSnapshot = Readonly<{
  id: string;
  domain: string;
  webObservationMode?: 'selected_url';
  observedAt: string;
  savedAt: string;
  complete: boolean;
  truncated: boolean;
  profileProvenance: WebsiteSnapshotProfileProvenance;
  technologies: WebsiteSnapshotTechnology[];
  posture: WebsiteSnapshotPosture[];
  identity: WebsiteIdentityDigests;
  identityValues: WebsiteIdentityValues;
  sources: WebsiteSnapshotSource[];
  dependencies: WebsiteSnapshotDependency[];
  certificate: WebsiteCertificateObservation | null;
}>;
export type WebsiteSnapshotChange = Readonly<{
  field: string;
  state: 'added' | 'removed' | 'changed' | 'unavailable' | 'incomparable';
  before: string | null;
  after: string | null;
}>;
export type WebsiteDependencyTransition = Readonly<{
  target: string;
  recordType: WebsiteSnapshotDependency['recordType'];
  state: 'active_to_unresolved' | 'active_to_deprovision_cue' | 'added' | 'removed';
  detail: string;
}>;

type UnknownRecord = Record<string, unknown>;
const CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const DIGEST_RE = /^[a-f0-9]{16,128}$/iu;
const SHA256_RE = /^[a-f0-9]{64}$/iu;
const SERIAL_RE = /^[a-f0-9]{1,128}$/iu;
const SNAPSHOT_TECHNOLOGY_ROLES = new Set([
  'observed_edge', 'application_platform', 'framework_runtime', 'embedded_dependency',
]);
export const WEBSITE_SNAPSHOT_COLLECTION_LIMITS = Object.freeze({
  technologies: 40, posture: 40, sources: 16, dependencies: 20,
  resourceHosts: 30, trackingIdentifiers: 30, formActionOrigins: 20,
});

/** Older writers could drop the tail of a full set without recording it.
 * At the limit absence is uncertain; above it we know data was clipped. */
export function websiteProjectionQuality(input: Partial<Record<keyof typeof WEBSITE_SNAPSHOT_COLLECTION_LIMITS, unknown>>) {
  let complete = true, truncated = false;
  for (const [key, limit] of Object.entries(WEBSITE_SNAPSHOT_COLLECTION_LIMITS)) {
    const list = input[key as keyof typeof input];
    if (!Array.isArray(list)) continue;
    if (list.length >= limit) complete = false;
    if (list.length > limit) truncated = true;
  }
  return { complete, truncated };
}

function record(value: unknown): UnknownRecord | null {
  return ordinaryWorkspaceRecord(value, 'Website-snapshot input');
}
function text(value: unknown, maximum: number): string {
  return typeof value === 'string' && value.length <= maximum && !CONTROL_RE.test(value)
    ? value.trim()
    : '';
}
function timestamp(value: unknown): string {
  return normalizeExplicitIsoTimestamp(value) ?? '';
}
function digest(value: unknown): string | null {
  const candidate = text(value, 128).toLowerCase();
  return DIGEST_RE.test(candidate) ? candidate : null;
}
type Projection = { truncated: boolean };
function values<T>(raw: unknown, limit: number, normalize: (value: unknown) => T | null, projection: Projection): T[] {
  if (!Array.isArray(raw)) {
    if (raw !== undefined) projection.truncated = true;
    return [];
  }
  const output: T[] = [];
  const seen = new Set<string>();
  for (const value of raw.slice(0, limit * 4)) {
    const normalized = normalize(value);
    if (!normalized) {
      projection.truncated = true;
      continue;
    }
    const key = JSON.stringify(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(normalized);
    if (output.length >= limit) break;
  }
  return output;
}

function technology(value: unknown, projection: Projection): WebsiteSnapshotTechnology | null {
  const item = record(value);
  const id = text(item?.id, 80);
  const name = text(item?.name, 120);
  if (!id || !name) return null;
  const roles = values(item?.roles, 4, (role) => {
    const normalized = text(role, 40);
    return SNAPSHOT_TECHNOLOGY_ROLES.has(normalized) ? normalized : null;
  }, projection);
  return {
    id,
    name,
    category: text(item?.category, 80) || 'technology',
    confidence: text(item?.confidence, 40) || 'unknown',
    roles,
  };
}

function profileVersion(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 10_000
    ? Number(value)
    : null;
}

function profileProvenance(value: unknown, sourceVersion?: number): WebsiteSnapshotProfileProvenance {
  const legacy = sourceVersion === 4;
  if (legacy) {
    return {
      technology: { version: null, state: 'legacy_unknown' },
      securityPosture: { version: null, state: 'legacy_unknown' },
      pageFingerprint: { version: 1, state: 'known' },
    };
  }
  const item = record(value);
  const technologyItem = record(item?.technology);
  const securityPostureItem = record(item?.securityPosture);
  const pageFingerprintItem = record(item?.pageFingerprint);
  const technologyVersion = profileVersion(technologyItem?.version);
  const securityPostureVersion = profileVersion(securityPostureItem?.version);
  // Exact published snapshot writers 4 and 5 used fingerprint algorithm 1.
  // Unversioned records do not receive invented historical provenance.
  const candidateFingerprintVersion = sourceVersion === 5 ? 1 : profileVersion(pageFingerprintItem?.version);
  const pageFingerprintVersion = candidateFingerprintVersion !== null && Object.hasOwn(PAGE_FINGERPRINT_PARSERS, candidateFingerprintVersion)
    ? candidateFingerprintVersion : null;
  return {
    technology: {
      version: technologyVersion,
      state: technologyVersion === null ? 'legacy_unknown' : 'known',
    },
    securityPosture: {
      version: securityPostureVersion,
      state: securityPostureVersion === null ? 'legacy_unknown' : 'known',
    },
    pageFingerprint: { version: pageFingerprintVersion, state: pageFingerprintVersion === null ? 'legacy_unknown' : 'known' },
  };
}
function posture(value: unknown): WebsiteSnapshotPosture | null {
  const item = record(value);
  const id = text(item?.id, 80);
  const state = text(item?.state, 40);
  return id && state ? { id, state } : null;
}
function source(value: unknown): WebsiteSnapshotSource | null {
  const item = record(value);
  const sourceName = text(item?.source, 40);
  const state = text(item?.state, 40);
  return sourceName && state ? { source: sourceName, state } : null;
}
function dependency(value: unknown): WebsiteSnapshotDependency | null {
  const item = record(value);
  const recordType = text(item?.recordType, 10);
  const target = normalizeDomain(item?.target);
  const state = text(item?.state, 40);
  if (!target
    || !['CNAME', 'HTTPS', 'NS', 'MX', 'HTTP'].includes(recordType)
    || !['candidate', 'unresolved', 'active', 'unsupported', 'false_positive'].includes(state)) return null;
  return {
    recordType: recordType as WebsiteSnapshotDependency['recordType'],
    target,
    state: state as WebsiteSnapshotDependency['state'],
    qualification: text(item?.qualification, 80) || 'inconclusive',
    serviceFamily: nullableText(item?.serviceFamily, 120),
  };
}
function nullableBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}
function nullableText(value: unknown, maximum: number): string | null {
  return text(value, maximum) || null;
}
function certificate(value: unknown): WebsiteCertificateObservation | null {
  const item = record(value);
  const fingerprintSha256 = text(item?.fingerprintSha256, 64).toLowerCase();
  if (!SHA256_RE.test(fingerprintSha256)) return null;
  const spkiCandidate = text(item?.spkiFingerprintSha256, 64).toLowerCase();
  const serialCandidate = text(item?.serialNumber, 128).toLowerCase();
  return {
    observationVersion: 1,
    source: 'tls',
    collectionDepth: 'deep',
    fingerprintSha256,
    spkiFingerprintSha256: SHA256_RE.test(spkiCandidate) ? spkiCandidate : null,
    issuer: nullableText(item?.issuer, 180),
    subject: nullableText(item?.subject, 180),
    serialNumber: SERIAL_RE.test(serialCandidate) ? serialCandidate : null,
    validFrom: timestamp(item?.validFrom) || null,
    validTo: timestamp(item?.validTo) || null,
    authorized: nullableBoolean(item?.authorized),
    hostnameMatches: nullableBoolean(item?.hostnameMatches),
    validity: nullableText(item?.validity, 40),
    complete: item?.complete === true,
    truncated: item?.truncated === true,
  };
}
function identity(value: unknown): WebsiteIdentityDigests {
  const item = record(value);
  return {
    normalizedHtml: digest(item?.normalizedHtml),
    visibleText: digest(item?.visibleText),
    domStructure: digest(item?.domStructure),
    formStructure: digest(item?.formStructure),
    resourceHosts: digest(item?.resourceHosts),
    trackingIdentifiers: digest(item?.trackingIdentifiers),
    faviconHash: digest(item?.faviconHash),
  };
}

function origin(value: unknown): string {
  const candidate = text(value, 500);
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol)
      && !parsed.username
      && !parsed.password
      && parsed.pathname === '/'
      && !parsed.search
      && !parsed.hash
      ? parsed.origin.toLowerCase()
      : '';
  } catch {
    return '';
  }
}

function identityValues(value: unknown, projection: Projection): WebsiteIdentityValues {
  const item = record(value);
  if (!item && value !== undefined) projection.truncated = true;
  const resourceHosts = values(item?.resourceHosts, WEBSITE_SNAPSHOT_COLLECTION_LIMITS.resourceHosts, normalizeDomain, projection);
  const trackingIdentifiers = values(item?.trackingIdentifiers, WEBSITE_SNAPSHOT_COLLECTION_LIMITS.trackingIdentifiers, (candidate) => {
    const tracker = record(candidate);
    const type = text(tracker?.type, 40).toLowerCase();
    const trackerValue = text(tracker?.value, 64).toUpperCase();
    return /^[a-z-]{1,40}$/u.test(type) && /^[A-Z0-9-]{1,64}$/u.test(trackerValue)
      ? { type, value: trackerValue }
      : null;
  }, projection);
  const formActionOrigins = values(item?.formActionOrigins, WEBSITE_SNAPSHOT_COLLECTION_LIMITS.formActionOrigins, origin, projection);
  return { resourceHosts, trackingIdentifiers, formActionOrigins };
}

export function normalizeWebsiteProfileSnapshot(raw: unknown, sourceVersion?: number): WebsiteProfileSnapshot | null {
  const value = record(raw);
  const domain = normalizeDomain(value?.domain);
  const observedAt = timestamp(value?.observedAt);
  const savedAt = timestamp(value?.savedAt);
  const id = text(value?.id, 128);
  if (!domain || !observedAt || !savedAt || !id) return null;
  const acceptsWebScope = sourceVersion === undefined || sourceVersion >= 6;
  if (acceptsWebScope && !validWebObservationMode(value?.webObservationMode)) return null;
  const identityLists = record(value?.identityValues);
  const projection = websiteProjectionQuality({
    technologies: value?.technologies, posture: value?.posture, sources: value?.sources, dependencies: value?.dependencies,
    resourceHosts: identityLists?.resourceHosts, trackingIdentifiers: identityLists?.trackingIdentifiers,
    formActionOrigins: identityLists?.formActionOrigins,
  });
  // Rejected members are also lost evidence. Record this before assigning
  // the stored quality flags so reloading cannot turn rejection into absence.
  const limits = WEBSITE_SNAPSHOT_COLLECTION_LIMITS;
  const technologies = values(value?.technologies, limits.technologies, item => technology(item, projection), projection);
  const postureValues = values(value?.posture, limits.posture, posture, projection);
  const identifiers = identityValues(value?.identityValues, projection);
  const sources = values(value?.sources, limits.sources, source, projection);
  const dependencies = values(value?.dependencies, limits.dependencies, dependency, projection);
  return {
    id,
    domain,
    ...(acceptsWebScope && value?.webObservationMode === 'selected_url' ? { webObservationMode: value.webObservationMode } : {}),
    observedAt,
    savedAt,
    // Current browser manifests verify the reserialised byte count. Keep
    // stored flags intact unless this projection itself loses observations.
    complete: value?.complete === true && !projection.truncated,
    truncated: value?.truncated === true || projection.truncated,
    profileProvenance: profileProvenance(value?.profileProvenance, sourceVersion),
    technologies,
    posture: postureValues,
    identity: identity(value?.identity),
    identityValues: identifiers,
    sources,
    dependencies,
    certificate: certificate(value?.certificate),
  };
}

function snapshotRecords(raw: unknown) {
  assertWorkspaceInputGraph(raw, 'Website-snapshot store');
  assertWorkspaceDeclaredVersion(raw, 'Website-snapshot store');
  const value = record(raw);
  if (value?.schema === WEBSITE_SNAPSHOT_SCHEMA
    && Number(value?.version) > WEBSITE_SNAPSHOT_SCHEMA_VERSION) {
    throw new Error('This website-snapshot collection uses a newer schema and cannot be read safely.');
  }
  if (value?.schema === WEBSITE_SNAPSHOT_SCHEMA
    && Number.isSafeInteger(value.version)
    && !SUPPORTED_WEBSITE_SNAPSHOT_SCHEMA_VERSIONS.includes(Number(value.version))) {
    throw new Error('This website-snapshot collection uses an unsupported schema and cannot be read safely.');
  }
  const sourceValues = Array.isArray(raw) ? raw : Array.isArray(value?.snapshots) ? value.snapshots : [];
  const sourceVersion = value?.schema === WEBSITE_SNAPSHOT_SCHEMA && Number.isSafeInteger(value.version)
    ? Number(value.version)
    : undefined;
  // Check identity before sorting or applying retention caps. A conflicting
  // duplicate cannot be hidden behind a domain's last admitted record.
  if (sourceValues.length > MAX_WEBSITE_SNAPSHOTS * 8) throw new Error('Too many website snapshots to check safely.');
  const unique = new Map<string, WebsiteProfileSnapshot>();
  for (const candidate of sourceValues) {
    const snapshot = normalizeWebsiteProfileSnapshot(candidate, sourceVersion);
    if (!snapshot) continue;
    const existing = unique.get(snapshot.id);
    if (existing && JSON.stringify(existing) !== JSON.stringify(snapshot)) {
      throw new Error('Conflicting records use the same website snapshot ID. No changes were applied.');
    }
    unique.set(snapshot.id, snapshot);
  }
  const snapshots = [...unique.values()].sort((left, right) => right.savedAt.localeCompare(left.savedAt));
  return { snapshots, omitted: sourceValues.length - snapshots.length };
}

export function normalizeWebsiteSnapshotStore(raw: unknown) {
  const { snapshots } = snapshotRecords(raw);
  const perDomain = new Map<string, number>();
  const retained: WebsiteProfileSnapshot[] = [];
  for (const snapshot of snapshots) {
    const count = perDomain.get(snapshot.domain) ?? 0;
    if (count >= MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN || retained.length >= MAX_WEBSITE_SNAPSHOTS) continue;
    perDomain.set(snapshot.domain, count + 1);
    retained.push(snapshot);
  }
  return { schema: WEBSITE_SNAPSHOT_SCHEMA, version: WEBSITE_SNAPSHOT_SCHEMA_VERSION, snapshots: retained };
}
export function websiteSnapshotStoreVersion(raw: unknown): number {
  const value = record(raw);
  return Number.isSafeInteger(value?.version) ? Number(value?.version) : WEBSITE_SNAPSHOT_SCHEMA_VERSION;
}
export function serializeWebsiteSnapshotStore(raw: unknown): string {
  const store = normalizeWebsiteSnapshotStore(raw);
  const serialized = JSON.stringify(store);
  if (new TextEncoder().encode(serialized).byteLength > MAX_WEBSITE_SNAPSHOT_STORE_BYTES) {
    throw new Error('Website snapshots exceed the 512 KiB browser-local limit.');
  }
  return serialized;
}
function assertSnapshotUpdate(existing: WebsiteProfileSnapshot | undefined, incoming: WebsiteProfileSnapshot) {
  if (!existing) return;
  if (existing.domain !== incoming.domain || existing.webObservationMode !== incoming.webObservationMode) {
    throw new Error('This snapshot ID belongs to a different domain or observation scope. No changes were applied.');
  }
  if (incoming.observedAt < existing.observedAt || incoming.savedAt < existing.savedAt) {
    throw new Error('An older website snapshot cannot replace a newer record. No changes were applied.');
  }
  if (incoming.observedAt === existing.observedAt && incoming.savedAt === existing.savedAt
    && JSON.stringify(incoming) !== JSON.stringify(existing)) {
    throw new Error('Conflicting records use the same website snapshot ID and times. No changes were applied.');
  }
}

export function saveWebsiteSnapshot(localRaw: unknown, candidateRaw: unknown) {
  const candidate = normalizeWebsiteProfileSnapshot(candidateRaw);
  if (!candidate) throw new Error('The website snapshot is incomplete or invalid.');
  const current = normalizeWebsiteSnapshotStore(localRaw).snapshots;
  assertSnapshotUpdate(current.find((item) => item.id === candidate.id), candidate);
  const snapshots = current.filter((item) => item.id !== candidate.id);
  snapshots.unshift(candidate);
  const retained = normalizeWebsiteSnapshotStore(snapshots).snapshots;
  if (!retained.some(item => item.id === candidate.id)) {
    throw new Error('Newer snapshots fill the storage limit. Check the clock or delete a snapshot before saving.');
  }
  return retained;
}
export function deleteWebsiteSnapshot(localRaw: unknown, id: string) {
  return normalizeWebsiteSnapshotStore(localRaw).snapshots.filter((item) => item.id !== id);
}
export function buildWebsiteSnapshotExport(raw: unknown, generatedAt = new Date().toISOString()) {
  const store = normalizeWebsiteSnapshotStore(raw);
  return { ...store, generatedAt: timestamp(generatedAt) || new Date().toISOString() };
}
export function mergeWebsiteSnapshots(localRaw: unknown, incomingRaw: unknown) {
  assertWorkspaceInputGraph(localRaw, 'Local website-snapshot store');
  assertWorkspaceInputGraph(incomingRaw, 'Imported website-snapshot document');
  assertWorkspacePortableVersion(incomingRaw, WEBSITE_SNAPSHOT_SCHEMA_VERSION, 'Imported website-snapshot document');
  const local = normalizeWebsiteSnapshotStore(localRaw).snapshots;
  const { snapshots: incoming, omitted } = snapshotRecords(incomingRaw);
  const byId = new Map(local.map((item) => [item.id, item]));
  for (const item of incoming) assertSnapshotUpdate(byId.get(item.id), item);
  const perDomain = new Map<string, number>();
  for (const item of local) perDomain.set(item.domain, (perDomain.get(item.domain) ?? 0) + 1);
  const byteLength = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  let bytes = byteLength({ schema: WEBSITE_SNAPSHOT_SCHEMA, version: WEBSITE_SNAPSHOT_SCHEMA_VERSION, snapshots: local });
  if (bytes > MAX_WEBSITE_SNAPSHOT_STORE_BYTES) throw new Error('Existing website snapshots exceed the storage limit; no imported changes were applied.');
  let added = 0;
  let updated = 0;
  let skipped = omitted;
  let capacitySkipped = 0;
  for (const item of incoming) {
    const existing = byId.get(item.id);
    const targetCount = (perDomain.get(item.domain) ?? 0) - Number(existing?.domain === item.domain);
    const delta = byteLength(item) - (existing ? byteLength(existing) : 0) + (!existing && byId.size ? 1 : 0);
    if ((!existing && byId.size >= MAX_WEBSITE_SNAPSHOTS)
      || targetCount >= MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN
      || bytes + delta > MAX_WEBSITE_SNAPSHOT_STORE_BYTES) {
      skipped += 1;
      capacitySkipped += 1;
      continue;
    }
    if (existing) {
      updated += 1;
      perDomain.set(existing.domain, (perDomain.get(existing.domain) ?? 1) - 1);
    }
    else added += 1;
    byId.set(item.id, item);
    perDomain.set(item.domain, (perDomain.get(item.domain) ?? 0) + 1);
    bytes += delta;
  }
  const snapshots = normalizeWebsiteSnapshotStore([...byId.values()]).snapshots;
  const reason = [
    omitted ? `${omitted} invalid or duplicate snapshot${omitted === 1 ? '' : 's'}.` : '',
    capacitySkipped ? `${capacitySkipped} imported website snapshot${capacitySkipped === 1 ? '' : 's'} did not fit the remaining per-domain or total storage capacity. Existing local snapshots are preserved.` : '',
  ].filter(Boolean).join(' ');
  return { snapshots, added, updated, skipped, reason };
}

const MAX_RECONCILED_WEBSITE_SOURCES = 16;
const UNAVAILABLE_WEBSITE_SOURCE_STATES = new Set([
  'blocked', 'error', 'not_found', 'rate_limited', 'unavailable', 'unsupported',
]);

export function canonicalWebsiteSourceState(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/gu, '_');
}

function websiteSourceStateSeverity(value: string): number {
  if (UNAVAILABLE_WEBSITE_SOURCE_STATES.has(value)) return 2;
  return ['complete', 'success'].includes(value) ? 0 : 1;
}

export function reconciledWebsiteSources(snapshot: WebsiteProfileSnapshot): WebsiteSnapshotSource[] {
  const selected = new Map<string, Readonly<{ state: string; severity: number }>>();
  for (const sourceEntry of snapshot.sources.slice(0, MAX_RECONCILED_WEBSITE_SOURCES)) {
    const sourceId = sourceEntry.source.trim().toLowerCase();
    if (!sourceId) continue;
    const state = canonicalWebsiteSourceState(sourceEntry.state);
    const severity = websiteSourceStateSeverity(state);
    const current = selected.get(sourceId);
    if (!current || severity > current.severity || (severity === current.severity && state.localeCompare(current.state) < 0)) {
      selected.set(sourceId, { state, severity });
    }
  }
  return [...selected.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([sourceName, value]) => ({ source: sourceName, state: value.state }));
}

/** One domain's bounded, normalised observations. Saving the same evidence
 * twice gives one checkpoint. A conflicting checkpoint remains in sequence,
 * so an adjacent comparison cannot silently jump across it. */
export function websiteSnapshotTimeline(snapshots: readonly WebsiteProfileSnapshot[]) {
  const times = new Map<string, WebsiteProfileSnapshot[]>();
  for (const snapshot of snapshots) {
    const group = times.get(snapshot.observedAt) ?? [];
    group.push(snapshot);
    times.set(snapshot.observedAt, group);
  }
  return [...times].sort(([left], [right]) => left.localeCompare(right)).map(([observedAt, records]) => {
    records.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
    const evidence = (snapshot: WebsiteProfileSnapshot) => JSON.stringify({ ...snapshot, id: undefined, savedAt: undefined });
    const first = records[0]!;
    const key = records.length > 1 ? evidence(first) : '';
    const conflict = records.some((item, index) => index > 0 && evidence(item) !== key);
    return { observedAt, records, checkpoint: conflict ? null : first };
  });
}

export function reconciledWebsiteSourceState(
  snapshot: WebsiteProfileSnapshot,
  sourceId: string,
): string | null {
  const canonicalId = sourceId.trim().toLowerCase();
  return reconciledWebsiteSources(snapshot)
    .find((sourceEntry) => sourceEntry.source === canonicalId)?.state ?? null;
}

function completeWebsiteSourceState(value: string): boolean {
  const state = canonicalWebsiteSourceState(value);
  return state === 'complete' || state === 'success';
}

export function websiteSnapshotFieldSource(field: string): string {
  if (field.startsWith('certificate.')) return 'tls';
  if (field.startsWith('source.')) return field.slice('source.'.length);
  if (field.startsWith('dependency.')) {
    const recordType = field.slice('dependency.'.length).split(':')[0];
    return recordType === 'HTTP' ? 'http' : 'dns';
  }
  if (['technology', 'posture', 'identity'].some((family) => field.startsWith(family))) return 'http';
  return '';
}

type KeyedItem = WebsiteSnapshotTechnology | WebsiteSnapshotPosture | WebsiteSnapshotDependency;

// Keep existing store bytes intact. A null value marks a contradictory key,
// distinct from an absent key, and cannot be overwritten by a later entry.
export function websiteSnapshotItems<T extends KeyedItem>(items: readonly T[]) {
  const result = new Map<string, T | null>();
  for (const item of items) {
    const key = 'id' in item ? item.id : `${item.recordType}:${item.target}`;
    const previous = result.get(key);
    if (previous === undefined) result.set(key, item);
    else if (previous && JSON.stringify(previous) !== JSON.stringify(item)) result.set(key, null);
  }
  return result;
}

function incomplete(items: readonly KeyedItem[], limit: number) {
  return items.length >= limit || items.length > 1 && [...websiteSnapshotItems(items).values()].includes(null);
}

export function websiteSnapshotFieldComplete(snapshot: WebsiteProfileSnapshot, field: string, purpose: 'comparison' | 'overlap' = 'comparison'): boolean {
  const limits = WEBSITE_SNAPSHOT_COLLECTION_LIMITS;
  if (snapshot.sources.length >= limits.sources
    || field.startsWith('technology') && incomplete(snapshot.technologies, limits.technologies)
    || field.startsWith('posture') && incomplete(snapshot.posture, limits.posture)
    || field.startsWith('dependency.') && incomplete(snapshot.dependencies, limits.dependencies)
    || field === 'identity' && !websiteProjectionQuality(snapshot.identityValues).complete
    || field.startsWith('identityValues.formActionOrigins') && snapshot.identityValues.formActionOrigins.length >= limits.formActionOrigins) return false;
  // The baseline already qualifies its 30-value sets. Positive overlap on
  // those retained values is distinct from claiming that a value is absent.
  if (purpose === 'comparison'
    && (field.startsWith('identityValues.resourceHosts') && snapshot.identityValues.resourceHosts.length >= limits.resourceHosts
      || field.startsWith('identityValues.trackingIdentifiers') && snapshot.identityValues.trackingIdentifiers.length >= limits.trackingIdentifiers)) return false;
  const sourceName = websiteSnapshotFieldSource(field);
  const retainedSource = sourceName ? reconciledWebsiteSourceState(snapshot, sourceName) : null;
  const retainedSourceComplete = !retainedSource || completeWebsiteSourceState(retainedSource);
  if (field.startsWith('certificate.')) {
    return Boolean(snapshot.certificate?.complete && !snapshot.certificate.truncated && retainedSourceComplete);
  }
  return snapshot.complete && !snapshot.truncated && retainedSourceComplete;
}

export function websiteSnapshotComparisonEvidenceComplete(snapshot: WebsiteProfileSnapshot): boolean {
  return websiteSnapshotFieldComplete(snapshot, 'technology')
    && websiteSnapshotFieldComplete(snapshot, 'posture')
    && websiteSnapshotFieldComplete(snapshot, 'identity')
    && websiteSnapshotFieldComplete(snapshot, 'dependency.CNAME')
    && (!snapshot.certificate || websiteSnapshotFieldComplete(snapshot, 'certificate.observation'));
}

export function websiteSnapshotProfileComparability(
  before: WebsiteProfileSnapshot,
  after: WebsiteProfileSnapshot,
  profile: keyof WebsiteSnapshotProfileProvenance,
): 'legacy_unknown' | 'comparable' | 'detector_changed' {
  const left = before.profileProvenance[profile].version;
  const right = after.profileProvenance[profile].version;
  if (left === null || right === null) return 'legacy_unknown';
  return left === right ? 'comparable' : 'detector_changed';
}

function compareMap<T>(
  field: string,
  before: ReadonlyMap<string, T | null>,
  after: ReadonlyMap<string, T | null>,
  options: Readonly<{
    display?: (item: T) => string;
    full?: boolean;
    beforeComplete?: (key: string) => boolean;
    afterComplete?: (key: string) => boolean;
  }> = {},
): WebsiteSnapshotChange[] {
  const changes: WebsiteSnapshotChange[] = [];
  const display = options.display ?? String;
  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const prior = before.get(key);
    const current = after.get(key);
    const left = prior == null ? null : display(prior);
    const right = current == null ? null : display(current);
    if (prior === null || current === null || (options.full && left !== right)) {
      changes.push({ field: `${field}.${key}`, state: 'incomparable', before: left, after: right });
      continue;
    }
    if (left === right) continue;
    const state = left === null
      ? options.beforeComplete?.(key) === false ? 'incomparable' : 'added'
      : right === null
        ? options.afterComplete?.(key) === false ? 'incomparable' : 'removed'
        : 'changed';
    changes.push({ field: `${field}.${key}`, state, before: left, after: right });
  }
  return changes;
}
export function compareWebsiteSnapshots(beforeRaw: unknown, afterRaw: unknown) {
  const before = normalizeWebsiteProfileSnapshot(beforeRaw);
  const after = normalizeWebsiteProfileSnapshot(afterRaw);
  if (!before || !after || before.domain !== after.domain || before.id === after.id || before.observedAt >= after.observedAt) {
    return {
      compatible: false,
      complete: false,
      changes: [{ field: 'snapshot', state: 'incomparable', before: before?.domain ?? null, after: after?.domain ?? null }] as WebsiteSnapshotChange[],
      dependencyTransitions: [] as WebsiteDependencyTransition[],
    };
  }
  const technologyVersionBefore = before.profileProvenance.technology.version;
  const selectedPage = before.webObservationMode === 'selected_url' || after.webObservationMode === 'selected_url';
  const technologyVersionAfter = after.profileProvenance.technology.version;
  const postureVersionBefore = before.profileProvenance.securityPosture.version;
  const postureVersionAfter = after.profileProvenance.securityPosture.version;
  const technologyComparability = websiteSnapshotProfileComparability(before, after, 'technology');
  const postureComparability = websiteSnapshotProfileComparability(before, after, 'securityPosture');
  const fingerprintComparability = websiteSnapshotProfileComparability(before, after, 'pageFingerprint');
  const beforeDependencies = websiteSnapshotItems(before.dependencies);
  const afterDependencies = websiteSnapshotItems(after.dependencies);
  // A full historical projection can hide a contradictory key in its tail.
  const full = (key: 'technologies' | 'posture' | 'dependencies') =>
    Math.max(before[key].length, after[key].length) >= WEBSITE_SNAPSHOT_COLLECTION_LIMITS[key];
  const fullDependencies = full('dependencies');
  const changes = [
    ...(technologyComparability === 'comparable' ? compareMap(
      'technology',
      websiteSnapshotItems(before.technologies),
      websiteSnapshotItems(after.technologies),
      {
        display: item => `${item.name}|${item.category}|${item.confidence}|${item.roles.join(',')}`,
        full: full('technologies'),
        beforeComplete: () => websiteSnapshotFieldComplete(before, 'technology'),
        afterComplete: () => websiteSnapshotFieldComplete(after, 'technology'),
      },
    ) : [{
      field: 'technology.profileVersion',
      state: technologyComparability === 'detector_changed' ? 'changed' as const : 'incomparable' as const,
      before: technologyVersionBefore === null ? null : String(technologyVersionBefore),
      after: technologyVersionAfter === null ? null : String(technologyVersionAfter),
    }]),
    ...(postureComparability === 'comparable' ? compareMap(
      'posture',
      websiteSnapshotItems(before.posture),
      websiteSnapshotItems(after.posture),
      {
        display: item => item.state,
        full: full('posture'),
        beforeComplete: () => websiteSnapshotFieldComplete(before, 'posture'),
        afterComplete: () => websiteSnapshotFieldComplete(after, 'posture'),
      },
    ) : [{
      field: 'posture.profileVersion',
      state: postureComparability === 'detector_changed' ? 'changed' as const : 'incomparable' as const,
      before: postureVersionBefore === null ? null : String(postureVersionBefore),
      after: postureVersionAfter === null ? null : String(postureVersionAfter),
    }]),
    // Reconcile the display values only. Duplicate source rows can fill the
    // retained list, so its original length still matters for eligibility.
    ...compareMap(
      'source',
      new Map(reconciledWebsiteSources(before).map((item) => [item.source, item.state])),
      new Map(reconciledWebsiteSources(after).map((item) => [item.source, item.state])),
      {
        beforeComplete: () => before.sources.length < WEBSITE_SNAPSHOT_COLLECTION_LIMITS.sources && !before.truncated,
        afterComplete: () => after.sources.length < WEBSITE_SNAPSHOT_COLLECTION_LIMITS.sources && !after.truncated,
      },
    ),
    ...compareMap(
      'dependency',
      beforeDependencies,
      afterDependencies,
      {
        display: item => `${item.state}|${item.qualification}`,
        full: fullDependencies,
        beforeComplete: (key) => websiteSnapshotFieldComplete(before, `dependency.${key}`),
        afterComplete: (key) => websiteSnapshotFieldComplete(after, `dependency.${key}`),
      },
    ),
  ];
  const dependencyTransitions: WebsiteDependencyTransition[] = [];
  for (const key of [...new Set([...beforeDependencies.keys(), ...afterDependencies.keys()])].sort()) {
    const left = beforeDependencies.get(key);
    const right = afterDependencies.get(key);
    if (fullDependencies || left === null || right === null) continue;
    if (left?.state === 'active' && right?.qualification === 'known_deprovision_pattern') {
      dependencyTransitions.push({
        target: right.target,
        recordType: right.recordType,
        state: 'active_to_deprovision_cue',
        detail: 'An earlier active navigation target now has a page title matching catalogue error-page wording. Verify the service account and DNS manually; the wording does not identify the provider, and this does not establish claimability.',
      });
    } else if (left?.state === 'active' && right?.state === 'unresolved') {
      dependencyTransitions.push({
        target: right.target,
        recordType: right.recordType,
        state: 'active_to_unresolved',
        detail: 'An earlier active dependency is unresolved in the later retained observation. Resolver or collection failure remains possible.',
      });
    } else if (!left && right && websiteSnapshotFieldComplete(before, `dependency.${key}`)) {
      dependencyTransitions.push({ target: right.target, recordType: right.recordType, state: 'added', detail: 'This dependency first appears in the later retained snapshot.' });
    } else if (left && !right && websiteSnapshotFieldComplete(after, `dependency.${key}`)) {
      dependencyTransitions.push({ target: left.target, recordType: left.recordType, state: 'removed', detail: 'This dependency is not represented in the later complete snapshot. It may have been intentionally removed or replaced.' });
    }
    if (dependencyTransitions.length >= 20) break;
  }
  for (const key of Object.keys(before.identity) as Array<keyof WebsiteIdentityDigests>) {
    const left = before.identity[key];
    const right = after.identity[key];
    if (key !== 'faviconHash' && fingerprintComparability !== 'comparable') continue;
    if (left === right) continue;
    changes.push({ field: `identity.${key}`, state: left === null || right === null ? 'unavailable' : 'changed', before: left, after: right });
  }
  if (fingerprintComparability !== 'comparable') {
    changes.push({
      field: 'identity.profileVersion', state: 'incomparable',
      before: before.profileProvenance.pageFingerprint.version?.toString() ?? null,
      after: after.profileProvenance.pageFingerprint.version?.toString() ?? null,
    });
  } else changes.push(
    ...compareMap(
      'identityValues.resourceHosts',
      new Map(before.identityValues.resourceHosts.map((item) => [item, item])),
      new Map(after.identityValues.resourceHosts.map((item) => [item, item])),
      {
        beforeComplete: () => websiteSnapshotFieldComplete(before, 'identityValues.resourceHosts'),
        afterComplete: () => websiteSnapshotFieldComplete(after, 'identityValues.resourceHosts'),
      },
    ),
    ...compareMap(
      'identityValues.trackingIdentifiers',
      new Map(before.identityValues.trackingIdentifiers.map((item) => [`${item.type}:${item.value}`, item.value])),
      new Map(after.identityValues.trackingIdentifiers.map((item) => [`${item.type}:${item.value}`, item.value])),
      {
        beforeComplete: () => websiteSnapshotFieldComplete(before, 'identityValues.trackingIdentifiers'),
        afterComplete: () => websiteSnapshotFieldComplete(after, 'identityValues.trackingIdentifiers'),
      },
    ),
    ...compareMap(
      'identityValues.formActionOrigins',
      new Map(before.identityValues.formActionOrigins.map((item) => [item, item])),
      new Map(after.identityValues.formActionOrigins.map((item) => [item, item])),
      {
        beforeComplete: () => websiteSnapshotFieldComplete(before, 'identityValues.formActionOrigins'),
        afterComplete: () => websiteSnapshotFieldComplete(after, 'identityValues.formActionOrigins'),
      },
    ),
  );
  if (before.certificate || after.certificate) {
    if (!before.certificate || !after.certificate) {
      changes.push({
        field: 'certificate.observation',
        state: 'unavailable',
        before: before.certificate?.fingerprintSha256 ?? null,
        after: after.certificate?.fingerprintSha256 ?? null,
      });
    } else {
      const certificateFields: Array<keyof WebsiteCertificateObservation> = [
        'fingerprintSha256',
        'spkiFingerprintSha256',
        'issuer',
        'subject',
        'serialNumber',
        'validFrom',
        'validTo',
        'authorized',
        'hostnameMatches',
        'validity',
        'complete',
        'truncated',
      ];
      for (const key of certificateFields) {
        const left = before.certificate[key];
        const right = after.certificate[key];
        if (left === right) continue;
        changes.push({
          field: `certificate.${key}`,
          state: left === null || right === null ? 'unavailable' : 'changed',
          before: left === null ? null : String(left),
          after: right === null ? null : String(right),
        });
      }
    }
  }
  if (before.complete !== after.complete || before.truncated !== after.truncated) {
    changes.push({ field: 'completeness', state: 'incomparable', before: `${before.complete}/${before.truncated}`, after: `${after.complete}/${after.truncated}` });
  }
  return {
    compatible: true,
    complete: !selectedPage && websiteSnapshotComparisonEvidenceComplete(before)
      && websiteSnapshotComparisonEvidenceComplete(after)
      && technologyComparability === 'comparable'
      && postureComparability === 'comparable'
      && fingerprintComparability === 'comparable',
    profileComparability: {
      technology: technologyComparability,
      securityPosture: postureComparability,
      pageFingerprint: fingerprintComparability,
    },
    changes: selectedPage ? [
      { field: 'web.collectionTarget', state: 'incomparable' as const, before: before.webObservationMode ?? 'homepage', after: after.webObservationMode ?? 'homepage' },
      ...changes.map((change) => change.field.startsWith('certificate.') || change.field.startsWith('source.') || change.field === 'completeness'
        || /^dependency\.(?:CNAME|HTTPS|NS|MX)(?::|$)/u.test(change.field)
        ? change : { ...change, state: 'incomparable' as const }),
    ] : changes,
    dependencyTransitions: selectedPage ? dependencyTransitions.filter((transition) => transition.recordType !== 'HTTP') : dependencyTransitions,
  };
}
