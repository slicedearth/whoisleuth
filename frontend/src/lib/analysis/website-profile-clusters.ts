import { MAX_RESPONSE_RATIONALE_LENGTH } from '../../../../packages/contracts/case-portability.mts';
import {
  MAX_WEBSITE_SNAPSHOTS,
  WEBSITE_SNAPSHOT_COLLECTION_LIMITS,
  websiteSnapshotFieldComplete,
  websiteSnapshotItems,
  websiteSnapshotProfileComparability,
  websiteSnapshotTimeline,
  type WebsiteIdentityDigests,
  type WebsiteProfileSnapshot,
} from './website-snapshot-model.ts';

export const WEBSITE_PROFILE_CLUSTER_VERSION = 4;
export const MAX_WEBSITE_PROFILE_SNAPSHOTS_REVIEWED = MAX_WEBSITE_SNAPSHOTS * 2;
export const MIN_WEBSITE_PROFILE_SIMILARITY = 30;

export type WebsiteProfileContribution = Readonly<{
  field: string;
  label: string;
  method: 'exact' | 'set_overlap' | 'simhash_distance';
  weight: number;
  detail: string;
  sharedValues: readonly string[];
}>;

export type WebsiteProfileCluster = Readonly<{
  id: string;
  kind: 'technology' | 'identity' | 'tracker' | 'form_action' | 'resource_host' | 'similarity';
  label: string;
  evidence: string;
  score: number | null;
  contributingFields: readonly WebsiteProfileContribution[];
  domains: readonly string[];
  firstObservedAt: string;
  lastObservedAt: string;
  observations: readonly {
    domain: string;
    snapshotId: string;
    signature?: string;
    observedAt: string;
    firstObservedAt: string;
    lastObservedAt: string;
    complete: boolean;
    truncated: boolean;
  }[];
  complete: boolean;
  truncated: boolean;
  limitations: readonly string[];
}>;

export type WebsiteProfileClusterSummary = Readonly<{
  version: typeof WEBSITE_PROFILE_CLUSTER_VERSION;
  snapshotsReviewed: number;
  domainsReviewed: number;
  clusters: readonly WebsiteProfileCluster[];
  truncated: boolean;
  limitations: readonly string[];
}>;

const IDENTITY_LABELS: Record<keyof WebsiteIdentityDigests, string> = {
  normalizedHtml: 'Normalised page structure',
  visibleText: 'Visible-text fingerprint',
  domStructure: 'DOM structure',
  formStructure: 'Form structure',
  resourceHosts: 'Resource-host set',
  trackingIdentifiers: 'Tracking-identifier set',
  faviconHash: 'Favicon hash',
};

type ClusterInput = {
  kind: Exclude<WebsiteProfileCluster['kind'], 'similarity'>;
  key: string;
  label: string;
  evidence: string;
  snapshots: WebsiteProfileSnapshot[];
  signatures?: Map<string, Set<string>>;
};

function domainHistories(snapshots: readonly WebsiteProfileSnapshot[]) {
  const byDomain = new Map<string, WebsiteProfileSnapshot[]>();
  for (const snapshot of snapshots) {
    const history = byDomain.get(snapshot.domain) ?? [];
    history.push(snapshot);
    byDomain.set(snapshot.domain, history);
  }
  return byDomain;
}

function stableId(value: string): string {
  let hash = 2_166_136_261;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

function add(
  values: Map<string, ClusterInput>,
  input: Omit<ClusterInput, 'snapshots'>,
  snapshot: WebsiteProfileSnapshot,
): void {
  const entry: ClusterInput = values.get(input.key) ?? { ...input, snapshots: [] };
  if (input.kind === 'technology') {
    entry.signatures ??= new Map();
    const signatures = entry.signatures.get(snapshot.domain) ?? new Set<string>();
    signatures.add(`${input.label}: ${input.evidence}`);
    entry.signatures.set(snapshot.domain, signatures);
    if (entry.label !== input.label) entry.label = input.key.slice('technology:'.length);
    if (entry.evidence !== input.evidence) entry.evidence = 'Signature details vary by observation';
  }
  entry.snapshots.push(snapshot);
  values.set(input.key, entry);
}

function observationRange(snapshots: readonly WebsiteProfileSnapshot[]) {
  const times = snapshots.map(item => item.observedAt).sort();
  return {
    firstObservedAt: times[0] ?? new Date(0).toISOString(),
    lastObservedAt: times.at(-1) ?? new Date(0).toISOString(),
  };
}

function exactCluster(input: ClusterInput): WebsiteProfileCluster | null {
  const byDomain = domainHistories(input.snapshots);
  if (byDomain.size < 2) return null;
  const field = input.kind === 'technology' ? 'technology'
    : input.kind === 'tracker' ? 'identityValues.trackingIdentifiers'
    : input.kind === 'resource_host' ? 'identityValues.resourceHosts'
    : input.kind === 'form_action' ? 'identityValues.formActionOrigins'
    : `identity.${input.key.split(':')[1]}`;
  const domains = [...byDomain.keys()].sort();
  const varied = input.signatures && new Set([...input.signatures.values()].flatMap(values => [...values])).size > 1;
  const observations = domains.map((domain) => {
    const history = byDomain.get(domain)!;
    const range = observationRange(history);
    // Every member positively contains this exact field. Use a stable
    // pointer for display only, never to resolve a weighted checkpoint.
    const pointer = history.reduce((best, item) => item.observedAt > best.observedAt
      || item.observedAt === best.observedAt && item.id < best.id ? item : best);
    return {
      domain,
      snapshotId: pointer.id,
      ...(varied && input.signatures ? { signature: [...input.signatures.get(domain)!].sort().join('; ') } : {}),
      observedAt: pointer.observedAt,
      firstObservedAt: range.firstObservedAt,
      lastObservedAt: range.lastObservedAt,
      complete: history.every((snapshot) => websiteSnapshotFieldComplete(snapshot, field)),
      truncated: history.some((snapshot) => snapshot.truncated),
    };
  });
  const range = observationRange(input.snapshots);
  return {
    id: `${input.kind}:${stableId(input.key)}`,
    kind: input.kind,
    label: input.label,
    evidence: input.evidence,
    score: null,
    contributingFields: [],
    domains,
    firstObservedAt: range.firstObservedAt,
    lastObservedAt: range.lastObservedAt,
    observations,
    complete: observations.every((snapshot) => snapshot.complete && !snapshot.truncated),
    truncated: observations.some((observation) => observation.truncated),
    limitations: [
      'This relationship is an exact match between explicitly saved compact website-profile observations.',
      input.kind === 'technology'
        ? 'A shared technology is common across unrelated sites and does not prove common ownership, authorship, hosting, intent, or coordination.'
        : 'A shared value or digest can reflect a common service, template, library, placeholder, analytics configuration, or copied content and does not prove common control, intent, or coordination.',
      'First and last observed times describe this browser-local saved history, not internet-wide first or last use.',
    ],
  };
}

function intersection(left: readonly string[], right: readonly string[]): string[] {
  const rightSet = new Set(right);
  return [...new Set(left.filter((value) => rightSet.has(value)))].sort();
}

function hammingDistance64(left: string | null, right: string | null): number | null {
  if (!left || !right || !/^[a-f0-9]{16}$/u.test(left) || !/^[a-f0-9]{16}$/u.test(right)) return null;
  let distance = 0;
  for (let index = 0; index < left.length; index += 1) {
    let value = Number.parseInt(left[index] ?? '0', 16) ^ Number.parseInt(right[index] ?? '0', 16);
    while (value) {
      distance += value & 1;
      value >>>= 1;
    }
  }
  return distance;
}

function exactContribution(
  field: keyof WebsiteIdentityDigests,
  left: WebsiteProfileSnapshot,
  right: WebsiteProfileSnapshot,
  weight: number,
): WebsiteProfileContribution | null {
  const leftValue = left.identity[field];
  const rightValue = right.identity[field];
  if (!leftValue || leftValue !== rightValue) return null;
  return {
    field: `identity.${field}`,
    label: IDENTITY_LABELS[field],
    method: 'exact',
    weight,
    detail: 'The latest compatible saved digests are equivalent.',
    sharedValues: [`${leftValue.slice(0, 12)}…`],
  };
}

function setContribution(
  field: string,
  label: string,
  left: readonly string[],
  right: readonly string[],
  weight: number,
): WebsiteProfileContribution | null {
  const shared = intersection(left, right);
  if (!shared.length) return null;
  const ratio = shared.length / Math.max(new Set(left).size, new Set(right).size, 1);
  const appliedWeight = Math.max(1, Math.round(weight * ratio));
  return {
    field,
    label,
    method: 'set_overlap',
    weight: appliedWeight,
    detail: `${shared.length} shared value${shared.length === 1 ? '' : 's'} across the two bounded saved sets.`,
    sharedValues: shared,
  };
}

function similarityCluster(
  left: WebsiteProfileSnapshot,
  right: WebsiteProfileSnapshot,
): WebsiteProfileCluster | null {
  const candidates = [
    exactContribution('faviconHash', left, right, 24),
    exactContribution('normalizedHtml', left, right, 20),
    exactContribution('trackingIdentifiers', left, right, 14),
    exactContribution('formStructure', left, right, 12),
    exactContribution('resourceHosts', left, right, 10),
    exactContribution('domStructure', left, right, 8),
    setContribution(
      'identityValues.trackingIdentifiers',
      'Tracking identifiers',
      left.identityValues.trackingIdentifiers.map((item) => `${item.type}:${item.value}`),
      right.identityValues.trackingIdentifiers.map((item) => `${item.type}:${item.value}`),
      14,
    ),
    setContribution(
      'identityValues.formActionOrigins',
      'External form-action origins',
      left.identityValues.formActionOrigins,
      right.identityValues.formActionOrigins,
      12,
    ),
    setContribution(
      'identityValues.resourceHosts',
      'Resource hosts',
      left.identityValues.resourceHosts,
      right.identityValues.resourceHosts,
      10,
    ),
    setContribution(
      'technologies',
      'Technology identifiers',
      left.technologies.map((item) => item.id),
      right.technologies.map((item) => item.id),
      6,
    ),
  ].filter((item): item is WebsiteProfileContribution => item !== null);
  const textDistance = hammingDistance64(left.identity.visibleText, right.identity.visibleText);
  if (textDistance !== null && textDistance <= 12) {
    candidates.push({
      field: 'identity.visibleText',
      label: 'Visible-text fingerprint',
      method: 'simhash_distance',
      weight: Math.max(2, Math.round(10 * (1 - textDistance / 64))),
      detail: `The saved 64-bit SimHash values differ by ${textDistance} bit${textDistance === 1 ? '' : 's'}.`,
      sharedValues: [],
    });
  }
  const contributions = candidates.filter((item) => {
    const field = item.field === 'technologies' ? 'technology' : item.field;
    return websiteSnapshotFieldComplete(left, field, 'overlap') && websiteSnapshotFieldComplete(right, field, 'overlap')
      && (field !== 'technology' || websiteSnapshotProfileComparability(left, right, 'technology') === 'comparable')
      && (!field.startsWith('identity') || field === 'identity.faviconHash'
        || websiteSnapshotProfileComparability(left, right, 'pageFingerprint') === 'comparable');
  });
  const score = Math.min(100, contributions.reduce((total, item) => total + item.weight, 0));
  const strongField = contributions.some((item) => [
    'identity.faviconHash',
    'identity.normalizedHtml',
    'identity.trackingIdentifiers',
    'identity.formStructure',
    'identityValues.trackingIdentifiers',
    'identityValues.formActionOrigins',
  ].includes(item.field));
  if (score < MIN_WEBSITE_PROFILE_SIMILARITY || (!strongField && contributions.length < 3)) return null;
  const domains = [left.domain, right.domain].sort();
  const observations = domains.map((domain) => {
    const snapshot = domain === left.domain ? left : right;
    return {
      domain,
      snapshotId: snapshot.id,
      observedAt: snapshot.observedAt,
      firstObservedAt: snapshot.observedAt,
      lastObservedAt: snapshot.observedAt,
      complete: websiteSnapshotFieldComplete(snapshot, 'identity') && websiteSnapshotFieldComplete(snapshot, 'technology'),
      truncated: snapshot.truncated,
    };
  });
  const firstObservedAt = observations.map((item) => item.observedAt).sort()[0] ?? new Date(0).toISOString();
  const lastObservedAt = observations.map((item) => item.observedAt).sort().at(-1) ?? new Date(0).toISOString();
  return {
    id: `similarity:${stableId(domains.join('|'))}`,
    kind: 'similarity',
    label: 'Weighted website-profile relationship',
    evidence: `${score}/100 across ${contributions.length} contributing field${contributions.length === 1 ? '' : 's'}`,
    score,
    contributingFields: contributions,
    domains,
    firstObservedAt,
    lastObservedAt,
    observations,
    complete: observations.every((item) => item.complete && !item.truncated),
    truncated: false,
    limitations: [
      'The weighted result combines only explainable compatible components from the latest browser-saved snapshot for each domain.',
      'Unavailable or incompatible components add no weight and are never interpreted as differences or absence.',
      'Shared page, tracker, form, resource, favicon, text, or technology evidence is an investigative lead and does not prove ownership, authorship, control, coordination, intent, safety, or maliciousness.',
    ],
  };
}

export function buildWebsiteProfileClusters(
  snapshots: readonly WebsiteProfileSnapshot[],
): WebsiteProfileClusterSummary {
  const fieldOmissions = new Map<string, number>();
  const boundedField = <T>(values: readonly T[], maximum: number, label: string): readonly T[] => {
    if (values.length <= maximum) return values;
    fieldOmissions.set(label, (fieldOmissions.get(label) ?? 0) + values.length - maximum);
    return values.slice(0, maximum);
  };
  const retainedSnapshots = snapshots.slice(0, MAX_WEBSITE_PROFILE_SNAPSHOTS_REVIEWED).map((snapshot) => {
    const technologies = boundedField(snapshot.technologies, WEBSITE_SNAPSHOT_COLLECTION_LIMITS.technologies, 'technology values');
    const resourceHosts = boundedField(snapshot.identityValues.resourceHosts, WEBSITE_SNAPSHOT_COLLECTION_LIMITS.resourceHosts, 'resource hosts');
    const trackingIdentifiers = boundedField(snapshot.identityValues.trackingIdentifiers, WEBSITE_SNAPSHOT_COLLECTION_LIMITS.trackingIdentifiers, 'tracking identifiers');
    const formActionOrigins = boundedField(snapshot.identityValues.formActionOrigins, WEBSITE_SNAPSHOT_COLLECTION_LIMITS.formActionOrigins, 'form-action origins');
    if (technologies === snapshot.technologies && resourceHosts === snapshot.identityValues.resourceHosts
      && trackingIdentifiers === snapshot.identityValues.trackingIdentifiers && formActionOrigins === snapshot.identityValues.formActionOrigins) return snapshot;
    return { ...snapshot, technologies: [...technologies], identityValues: { resourceHosts, trackingIdentifiers, formActionOrigins }, complete: false, truncated: true };
  });
  const histories = domainHistories(retainedSnapshots);
  const latest = [...histories.values()].flatMap(history => {
    const checkpoint = websiteSnapshotTimeline(history).at(-1)?.checkpoint;
    return checkpoint ? [checkpoint] : [];
  }).sort((left, right) => left.domain.localeCompare(right.domain));
  const ambiguous = histories.size - latest.length;
  const values = new Map<string, ClusterInput>();
  for (const snapshot of retainedSnapshots) {
    for (const technology of websiteSnapshotItems(snapshot.technologies).values()) {
      if (!technology) continue;
      add(values, {
        kind: 'technology',
        key: `technology:${technology.id}`,
        label: technology.name,
        evidence: `${technology.category} · ${technology.confidence} signature strength`,
      }, snapshot);
    }
    for (const [field, label] of Object.entries(IDENTITY_LABELS) as Array<[keyof WebsiteIdentityDigests, string]>) {
      const digest = snapshot.identity[field];
      if (!digest) continue;
      const version = snapshot.profileProvenance.pageFingerprint.version;
      if (field !== 'faviconHash' && version === null) continue;
      add(values, {
        kind: 'identity',
        key: `identity:${field}:${field === 'faviconHash' ? 'exact-image' : version}:${digest}`,
        label,
        evidence: `${digest.slice(0, 12)}…`,
      }, snapshot);
    }
    for (const identifier of snapshot.identityValues.trackingIdentifiers) {
      add(values, {
        kind: 'tracker',
        key: `tracker:${identifier.type}:${identifier.value}`,
        label: `${identifier.type} identifier`,
        evidence: identifier.value,
      }, snapshot);
    }
    for (const actionOrigin of snapshot.identityValues.formActionOrigins) {
      add(values, {
        kind: 'form_action',
        key: `form:${actionOrigin}`,
        label: 'External form-action origin',
        evidence: actionOrigin,
      }, snapshot);
    }
    for (const resourceHost of snapshot.identityValues.resourceHosts) {
      add(values, {
        kind: 'resource_host',
        key: `resource:${resourceHost}`,
        label: 'Resource host',
        evidence: resourceHost,
      }, snapshot);
    }
  }
  const exactClusters = [...values.values()]
    .map(exactCluster)
    .filter((item): item is WebsiteProfileCluster => item !== null);
  const similarityClusters: WebsiteProfileCluster[] = [];
  for (let leftIndex = 0; leftIndex < latest.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < latest.length; rightIndex += 1) {
      const left = latest[leftIndex];
      const right = latest[rightIndex];
      if (!left || !right) continue;
      const candidate = similarityCluster(left, right);
      if (candidate) similarityClusters.push(candidate);
    }
  }
  // Similarity rows already carry a canonical pair. Page through tied
  // scores by that pair rather than the opaque relationship identifier.
  const allClusters = [...exactClusters, ...similarityClusters]
    .sort((left, right) => (
      (right.score ?? -1) - (left.score ?? -1)
      || right.domains.length - left.domains.length
      || left.kind.localeCompare(right.kind)
      || left.label.localeCompare(right.label)
      || (left.kind === 'similarity' && right.kind === 'similarity'
        ? left.domains[0]!.localeCompare(right.domains[0]!) || left.domains[1]!.localeCompare(right.domains[1]!)
        : 0)
      || left.id.localeCompare(right.id)
    ));
  return {
    version: WEBSITE_PROFILE_CLUSTER_VERSION,
    snapshotsReviewed: retainedSnapshots.length,
    domainsReviewed: histories.size,
    clusters: allClusters,
    truncated: fieldOmissions.size > 0 || snapshots.length > retainedSnapshots.length || retainedSnapshots.some((snapshot) => snapshot.truncated),
    limitations: [
      ...(ambiguous ? [`Weighted relationships withheld for ${ambiguous} domain${ambiguous === 1 ? '' : 's'} with conflicting observations at the latest time. Exact matches remain available.`] : []),
      ...(snapshots.length > retainedSnapshots.length
        ? [`Snapshot admission: reviewed ${retainedSnapshots.length} of ${snapshots.length} supplied snapshots; ${snapshots.length - retainedSnapshots.length} were not inspected.`] : []),
      ...[...fieldOmissions].map(([label, count]) => `Snapshot field admission: ${count} additional ${label} were not inspected. Affected snapshots are partial and add no similarity weight.`),
      `${exactClusters.length} exact clusters and ${similarityClusters.length} weighted relationships are available to search. Every admitted domain remains in its cluster.`,
      'This view is derived locally from browser-saved compact snapshots and makes no request.',
      'Exact clusters can include compatible historical saved observations; weighted relationships compare only the latest retained snapshot per domain.',
      'Unavailable, truncated, and schema-incompatible components add no similarity weight and are not converted into absence or difference.',
      'Clusters are review pivots, not ownership, attribution, coordination, hosting, intent, safety, or maliciousness findings.',
    ],
  };
}

export function filterWebsiteProfileClusters(
  summary: WebsiteProfileClusterSummary,
  query: string,
): WebsiteProfileCluster[] {
  const normalized = query.trim().toLowerCase().slice(0, 200);
  if (!normalized) return [...summary.clusters];
  return summary.clusters.filter((item) => (
    item.label.toLowerCase().includes(normalized)
    || item.evidence.toLowerCase().includes(normalized)
    || item.kind.includes(normalized)
    || item.domains.some((domain) => domain.includes(normalized))
    || item.observations.some(observation => observation.signature?.toLowerCase().includes(normalized))
    || item.contributingFields.some((field) => (
      field.label.toLowerCase().includes(normalized)
      || field.sharedValues.some((value) => value.toLowerCase().includes(normalized))
    ))
  ));
}

export function buildWebsiteClusterAssertion(
  cluster: WebsiteProfileCluster,
  domain: unknown,
) {
  const normalizedDomain = typeof domain === 'string' && cluster.domains.includes(domain)
    ? domain
    : '';
  if (!normalizedDomain) throw new Error('Choose a domain represented by this saved website-profile relationship.');
  const qualifier = 'This analyst assertion records a review lead only. The underlying compact observations remain separately retained.';
  const member = cluster.observations.find(item => item.domain === normalizedDomain);
  const detail = member?.signature ?? cluster.evidence;
  const evidence = detail.length <= MAX_RESPONSE_RATIONALE_LENGTH / 2
    ? detail : 'Review the individual observations for the full evidence.';
  const peers = cluster.domains.filter(item => item !== normalizedDomain);
  const total = peers.length;
  function rationale() {
    const omitted = total - peers.length;
    const remainder = omitted ? ` (${omitted} more not listed)` : '';
    return `${evidence} Related saved domains: ${peers.join(', ')}${remainder}. ${qualifier}`;
  }
  while (peers.length && rationale().length > MAX_RESPONSE_RATIONALE_LENGTH) peers.pop();
  return {
    kind: 'hypothesis',
    state: 'open',
    statement: cluster.kind === 'similarity'
      ? `Review the saved ${cluster.label.toLowerCase()} relationship between ${cluster.domains.join(' and ')}.`
      : `Review the saved ${cluster.label.toLowerCase()} relationship for ${normalizedDomain}.`,
    rationale: rationale(),
    evidencePinIds: [],
  };
}
