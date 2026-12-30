import { MAX_WEBSITE_SNAPSHOT_STORE_BYTES, WEBSITE_SNAPSHOT_SCHEMA_VERSION } from '../contracts/workspace-portability.mts';
import {
  WEBSITE_SNAPSHOT_COLLECTION_LIMITS, type WebsiteCertificateObservation, type WebsiteIdentityDigests,
  type WebsiteProfileSnapshot, type WebsiteSnapshotDependency, type WebsiteSnapshotPosture, type WebsiteSnapshotProfileProvenance,
  type WebsiteSnapshotSource, type WebsiteSnapshotTechnology, assertSnapshotUpdate, normalizeWebsiteProfileSnapshot,
  normalizeWebsiteSnapshotStore, record, websiteProjectionQuality,
} from './website-snapshot-store.mts';
export {
  WEBSITE_SNAPSHOT_COLLECTION_LIMITS, type WebsiteCertificateObservation, type WebsiteIdentityDigests, type WebsiteIdentityValues,
  type WebsiteProfileSnapshot, type WebsiteSnapshotDependency, type WebsiteSnapshotPosture, type WebsiteSnapshotProfileProvenance,
  type WebsiteSnapshotSource, type WebsiteSnapshotTechnology, buildWebsiteSnapshotExport, mergeWebsiteSnapshots,
  normalizeWebsiteProfileSnapshot, normalizeWebsiteSnapshotStore, websiteProjectionQuality,
} from './website-snapshot-store.mts';

export {
  MAX_WEBSITE_SNAPSHOTS,
  MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN,
  MAX_WEBSITE_SNAPSHOT_IMPORT_BYTES,
  MAX_WEBSITE_SNAPSHOT_STORE_BYTES,
  SUPPORTED_WEBSITE_SNAPSHOT_SCHEMA_VERSIONS,
  WEBSITE_SNAPSHOT_SCHEMA,
  WEBSITE_SNAPSHOT_SCHEMA_VERSION,
} from '../contracts/workspace-portability.mts';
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
