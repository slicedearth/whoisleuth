type ForceGraphNodeInput = {
  id: string;
  label: string;
  kind: string;
  detail?: string;
  group?: string;
  groupLabel?: string;
};

type ForceGraphLinkInput = {
  id: string;
  source: string;
  target: string;
  kind?: string;
  detail?: string;
};
import {
  LOOKUP_ASSET_GRAPH_SCHEMA,
  LOOKUP_ASSET_GRAPH_VERSION,
  MAX_LOOKUP_ASSET_LIMITATIONS,
} from '../contracts/investigation-portability.mts';
import { dnsQueryLimited } from '../evidence/dns-query-outcome.mts';
import { lookupTlsScope, tlsPublicKeyDigest } from '../evidence/lookup-tls-observation.mts';
import { MAX_PROFILE_VALUES } from '../contracts/workspace-portability.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { hasMultipleRegistrars, publishedValueLimited, registrationPublicationMatchesDomain, registrationSource } from '../evidence/registration-nameservers.mts';
import { sourceEligibility } from '../evidence/evidence-eligibility.mts';
import { canonicalRegistrableDomain } from '../analysis/registrable-domain.mts';
import { createGraphInputReader, graphInputIsIncomplete, type LookupAssetInputCoverage } from './lookup-asset-graph-inputs.mts';

export { LOOKUP_ASSET_GRAPH_SCHEMA, LOOKUP_ASSET_GRAPH_VERSION };

export type LookupAssetGraphLens = 'all' | 'identity' | 'delegation' | 'certificate';
export type LookupAssetGraphLensCounts = Readonly<Record<LookupAssetGraphLens, number>>;
export type LookupTrustBoundary =
  | 'external'
  | 'reviewed_profile'
  | 'same_origin'
  | 'same_registrable_domain'
  | 'unresolved';
export type LookupAssetNodeKind =
  | 'address'
  | 'certificate'
  | 'hostname'
  | 'identity'
  | 'issuer'
  | 'key'
  | 'network'
  | 'observation'
  | 'origin'
  | 'prefix'
  | 'registrar'
  | 'target'
  | 'tracker';

export type LookupAssetNode = Readonly<{
  id: string;
  label: string;
  kind: LookupAssetNodeKind;
  detail: string;
}>;

export type LookupAssetEdge = Readonly<{
  id: string;
  sourceId: string;
  source: string;
  target: string;
  kind: string;
  label: string;
  sourceLabel: string;
  observedAt: string | null;
  completeness: 'complete' | 'partial' | 'unknown';
  limitations: readonly string[];
  lenses: readonly LookupAssetGraphLens[];
  href: `#${string}`;
  boundary?: LookupTrustBoundary;
}>;

export type LookupAssetSource = Readonly<{
  id: string;
  label: string;
  href: `#${string}`;
  observedAt: string | null;
  completeness: 'complete' | 'partial' | 'unknown';
  limitations: readonly string[];
}>;

export type LookupAssetGraph = Readonly<{
  version: typeof LOOKUP_ASSET_GRAPH_VERSION;
  targetId: string;
  nodes: readonly LookupAssetNode[];
  edges: readonly LookupAssetEdge[];
  sources: readonly LookupAssetSource[];
  coverage: Readonly<{
    inputs: readonly LookupAssetInputCoverage[];
  }>;
  truncated: boolean;
  limitations: readonly string[];
}>;

export type LookupAssetGraphProjection = Readonly<{
  nodes: ForceGraphNodeInput[];
  links: ForceGraphLinkInput[];
  edges: readonly LookupAssetEdge[];
  collapsedGroups: readonly Readonly<{
    hubId: string;
    hubLabel: string;
    omittedEdges: number;
  }>[];
}>;

type JsonRecord = Record<string, unknown>;
type NormalizedWebOrigin = Readonly<{ origin: string; hostname: string }>;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/gu;
const MAX_VALUES = 64;
const MAX_NESTED_VALUES = 32;
const MAX_LIMITATIONS = MAX_LOOKUP_ASSET_LIMITATIONS;
const MAX_VISUAL_EDGES_PER_HUB = 10;

function projectedNodeGroup(
  node: LookupAssetNode,
  incident: readonly LookupAssetEdge[],
): Readonly<{ id: string; label: string }> {
  if (node.kind === 'target') return { id: 'focus', label: 'Lookup target' };
  if (node.kind === 'address' || node.kind === 'network' || node.kind === 'prefix') {
    return { id: 'network', label: 'Network' };
  }
  if (node.kind === 'registrar') return { id: 'registration', label: 'Registration' };
  if (node.kind === 'certificate' || node.kind === 'issuer' || node.kind === 'key') {
    return { id: 'certificate', label: 'Certificates' };
  }
  if (node.kind === 'observation') return { id: 'delegation', label: 'Delegation' };
  if (node.kind === 'identity' || node.kind === 'origin' || node.kind === 'tracker') {
    return { id: 'identity', label: 'Web identity' };
  }
  if (node.kind === 'hostname') {
    if (incident.some((edge) => edge.kind === 'authorizes-name')) {
      return { id: 'certificate', label: 'Certificates' };
    }
    if (incident.some((edge) => edge.lenses.includes('identity') && !edge.lenses.includes('delegation'))) {
      return { id: 'identity', label: 'Web identity' };
    }
    return { id: 'dns', label: 'DNS and routing' };
  }
  if (node.kind === 'summary') return { id: 'summary', label: 'Grouped evidence' };
  return { id: 'evidence', label: 'Other evidence' };
}

function nodeGroups(nodes: readonly LookupAssetNode[], edges: readonly LookupAssetEdge[]) {
  const incident = new Map<string, LookupAssetEdge[]>();
  for (const edge of edges) {
    for (const id of [edge.source, edge.target]) {
      const list = incident.get(id) ?? [];
      list.push(edge);
      incident.set(id, list);
    }
  }
  return new Map(nodes.map((node) => [node.id, projectedNodeGroup(node, incident.get(node.id) ?? [])]));
}

function interleaveVisualEdgesByFamily(
  edges: readonly LookupAssetEdge[],
  groups: ReturnType<typeof nodeGroups>,
): LookupAssetEdge[] {
  const buckets = new Map<string, LookupAssetEdge[]>();
  for (const edge of edges) {
    const endpointGroups = [groups.get(edge.source)?.id, groups.get(edge.target)?.id]
      .filter((group): group is string => Boolean(group))
      .filter((group) => group !== 'focus')
      .sort();
    const family = [...new Set(endpointGroups)].join('+') || 'evidence';
    const bucket = buckets.get(family) ?? [];
    bucket.push(edge);
    buckets.set(family, bucket);
  }
  const families = [...buckets.keys()].sort();
  const ordered: LookupAssetEdge[] = [];
  for (let offset = 0; ordered.length < edges.length; offset += 1) {
    let appended = false;
    for (const family of families) {
      const edge = buckets.get(family)?.[offset];
      if (!edge) continue;
      ordered.push(edge);
      appended = true;
    }
    if (!appended) break;
  }
  return ordered;
}

function edgeMatchesLens(edge: LookupAssetEdge, lens: LookupAssetGraphLens): boolean {
  return lens === 'all'
    ? edge.lenses.includes('all') || edge.lenses.length > 0
    : edge.lenses.includes(lens);
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function text(value: unknown, maximum = 240): string {
  return (typeof value === 'string' ? value.slice(0, maximum * 4) : typeof value === 'number' && Number.isFinite(value) ? String(value) : '')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, maximum);
}

function hash(value: string): string {
  let state = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    state ^= value.charCodeAt(index);
    state = Math.imul(state, 16_777_619);
  }
  return (state >>> 0).toString(36);
}

function nodeId(kind: LookupAssetNodeKind, value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 28);
  return `${kind}-${slug || 'value'}-${hash(value)}`;
}

function isoDate(value: unknown): string | null {
  return normalizeExplicitIsoTimestamp(value);
}

function hostname(value: unknown): string | null {
  const candidate = text(value, 320).toLowerCase().replace(/\.$/u, '');
  if (!candidate || candidate.includes(' ') || !candidate.includes('.')) return null;
  return candidate;
}

function webOrigin(value: unknown): NormalizedWebOrigin | null {
  const candidate = text(value, 2_048);
  if (!candidate) return null;
  try {
    const parsed = new URL(/^[a-z][a-z\d+.-]*:\/\//iu.test(candidate) ? candidate : `https://${candidate}`);
    const parsedHostname = hostname(parsed.hostname);
    return parsedHostname && parsed.origin !== 'null'
      ? Object.freeze({ origin: parsed.origin, hostname: parsedHostname })
      : null;
  } catch {
    return null;
  }
}

function mxHostname(value: unknown): string | null {
  if (typeof value === 'string') return hostname(value);
  const item = record(value);
  return hostname(item.exchange || item.host || item.hostname);
}

function sourceCompleteness(value: unknown): 'complete' | 'partial' | 'unknown' {
  const source = record(value);
  if (source.complete === true && source.truncated !== true) return 'complete';
  if (source.complete === false || source.truncated === true || text(source.status, 32) === 'partial') return 'partial';
  return 'unknown';
}

/** A registrar link is not complete when its source failed or an omission can affect the registrar. */
function registrarCompleteness(evidence: Record<string, unknown>, diagnostic: Record<string, unknown>, publication: Record<string, unknown>) {
  const completeness = sourceCompleteness(evidence);
  const source = registrationSource({ ...diagnostic, status: diagnostic.status ?? evidence.status }, evidence);
  const { reason } = sourceEligibility(source);
  const limited = source.complete === false || reason === 'source_failed' || reason === 'source_incomplete'
    || publishedValueLimited(publication, 'registrar');
  return completeness === 'complete' && limited ? 'partial' : completeness;
}

export function buildLookupAssetGraph(input: Readonly<{
  target?: unknown;
  registrationDomain?: unknown;
  observedAt?: unknown;
  rdapEvidence?: unknown;
  rdapDiagnostic?: unknown;
  rdapParsed?: unknown;
  dnsEvidence?: unknown;
  dnsRecords?: unknown;
  observedNetworkContext?: unknown;
  observedNetworkEndpoint?: unknown;
  observedNetwork?: unknown;
  httpEvidence?: unknown;
  tlsEvidence?: unknown;
  tlsCertificate?: unknown;
  tlsAuthorization?: unknown;
  tlsHostname?: unknown;
  tlsAltNames?: unknown;
  tlsPublicKey?: unknown;
  tlsIssuer?: unknown;
  pageCanonical?: unknown;
  pageOpenGraphUrl?: unknown;
  pageForms?: unknown;
  pageResources?: unknown;
  pageIdentity?: unknown;
  structuredDataIdentity?: unknown;
  certificatePolicyReview?: unknown;
  profileDomains?: Readonly<{
    official?: readonly string[];
    partner?: readonly string[];
    allowlisted?: readonly string[];
  }>;
}>): LookupAssetGraph {
  const target = hostname(input.target);
  const suppliedRegistrationDomain = hostname(input.registrationDomain);
  const registrationDomain = suppliedRegistrationDomain && target
    && canonicalRegistrableDomain(target) === suppliedRegistrationDomain
    ? suppliedRegistrationDomain : target;
  if (!target) {
    return {
      version: LOOKUP_ASSET_GRAPH_VERSION,
      targetId: '',
      nodes: [],
      edges: [],
      sources: [],
      coverage: { inputs: [] },
      truncated: false,
      limitations: ['A normalised domain target is required before an asset graph can be projected.'],
    };
  }
  const reader = createGraphInputReader();
  const textList = (value: unknown, id: string, maximum = MAX_VALUES) => reader.values(id, value, maximum, (item) => {
    if (typeof item !== 'string' || item.length > 320 || item.search(CONTROL_CHARACTERS) >= 0) {
      return null;
    }
    return text(item, 320) || null;
  }, (item) => item);
  const records = (value: unknown, id: string, maximum = MAX_NESTED_VALUES) => reader.values(id, value, maximum,
    (item) => item && typeof item === 'object' && !Array.isArray(item) ? item as JsonRecord : null);
  const limitations = (value: unknown, id: string, mandatory: readonly string[] = []) => {
    const optional = textList(value, `${id}.limitations`, MAX_LIMITATIONS - mandatory.length - 1);
    const row = reader.coverage.get(`${id}.limitations`)!;
    const omitted = row.supplied - row.inspected + row.omitted + row.invalid;
    return [...new Set([...mandatory, ...optional]), ...(omitted ? [`${omitted} additional source limitation entries were not retained; review the source evidence.`] : [])];
  };
  const nodes = new Map<string, LookupAssetNode>();
  const edges = new Map<string, LookupAssetEdge>();
  const sources = new Map<string, LookupAssetSource>();
  const targetId = nodeId('target', target);
  nodes.set(targetId, { id: targetId, label: target, kind: 'target', detail: 'Lookup target' });

  const addNode = (kind: LookupAssetNodeKind, rawLabel: unknown, detail: unknown = ''): string | null => {
    const label = text(rawLabel, 320);
    if (!label) return null;
    const id = nodeId(kind, label);
    if (!nodes.has(id)) {
      nodes.set(id, { id, label, kind, detail: text(detail, 500) });
    }
    return id;
  };
  const addEdge = (edge: Omit<LookupAssetEdge, 'id' | 'sourceId'>): void => {
    if (!nodes.has(edge.source) || !nodes.has(edge.target) || edge.source === edge.target) return;
    const id = `${edge.kind}-${hash(`${edge.source}|${edge.target}|${edge.sourceLabel}`)}`;
    if (edges.has(id)) return;
    const sourceId = `source-${hash(`${edge.sourceLabel}|${edge.href}`)}`;
    const existingSource = sources.get(sourceId);
    const sourceLimitations = [...new Set([
      ...(existingSource?.limitations ?? []),
      ...edge.limitations,
    ])].slice(0, MAX_LIMITATIONS);
    const sourceCompleteness = existingSource?.completeness === 'partial' || edge.completeness === 'partial'
      ? 'partial'
      : existingSource?.completeness === 'unknown' || edge.completeness === 'unknown'
        ? 'unknown'
        : 'complete';
    sources.set(sourceId, {
      id: sourceId,
      label: edge.sourceLabel,
      href: edge.href,
      observedAt: existingSource && existingSource.observedAt !== edge.observedAt ? null : edge.observedAt,
      completeness: sourceCompleteness,
      limitations: sourceLimitations,
    });
    edges.set(id, { id, sourceId, ...edge });
  };
  const connect = (
    kind: LookupAssetNodeKind,
    label: unknown,
    edge: Omit<LookupAssetEdge, 'id' | 'sourceId' | 'source' | 'target'>,
    detail: unknown = '',
    source = targetId,
  ): string | null => {
    const targetNode = addNode(kind, label, detail);
    if (!targetNode) return null;
    addEdge({ ...edge, source, target: targetNode });
    return targetNode;
  };
  const registrationId = registrationDomain && registrationDomain !== target
    && target.endsWith(`.${registrationDomain}`)
    ? connect('hostname', registrationDomain, {
        kind: 'registration-namespace', label: 'within registration namespace', sourceLabel: 'Hostname classification',
        observedAt: null, completeness: 'complete', limitations: ['Hostname structure does not establish common ownership or control.'],
        lenses: ['all', 'delegation'], href: '#evidence-registry',
      }, 'Registrable-domain authority') ?? targetId
    : targetId;
  const reviewedProfileDomains = new Set(['official', 'partner', 'allowlisted'].flatMap((key) => reader.values(
    `profile.${key}`, input.profileDomains?.[key as 'official' | 'partner' | 'allowlisted'], MAX_PROFILE_VALUES,
    (value) => typeof value === 'string' && value.length <= 253 ? hostname(value) : null,
    (value) => value,
  )));
  const trustBoundary = (
    candidate: string | null,
    sourceHost = target,
    candidateOrigin: string | null = null,
    sourceOrigin: string | null = null,
  ): LookupTrustBoundary => {
    if (!candidate) return 'unresolved';
    if (candidateOrigin && sourceOrigin && candidateOrigin === sourceOrigin) return 'same_origin';
    if (candidate === sourceHost || candidate === registrationDomain || (registrationDomain && candidate.endsWith(`.${registrationDomain}`))) return 'same_registrable_domain';
    if (reviewedProfileDomains.has(candidate)) return 'reviewed_profile';
    if ([...reader.coverage.values()].some((row) => row.id.startsWith('profile.') && graphInputIsIncomplete(row))) return 'unresolved';
    return 'external';
  };

  const dnsEvidence = record(input.dnsEvidence);
  const dnsRecords = record(input.dnsRecords);
  const dnsCompleteness = sourceCompleteness(dnsEvidence);
  const dnsLimits = limitations(dnsEvidence.limitations, 'dns');
  const dnsEdge = (
    kind: string,
    label: string,
    lenses: readonly LookupAssetGraphLens[],
    family?: string,
  ) => ({
    kind,
    label,
    sourceLabel: 'DNS',
    observedAt: isoDate(dnsEvidence.observedAt),
    completeness: family && dnsQueryLimited(dnsEvidence, family, dnsRecords) ? 'partial' as const : dnsCompleteness,
    limitations: dnsLimits,
    lenses,
    href: '#evidence-dns' as const,
  });

  for (const family of ['a', 'aaaa'] as const) {
    for (const address of textList(dnsRecords[family], 'dns.' + family)) {
      connect('address', address, dnsEdge('resolves-to', 'resolves to', ['all'], family));
    }
  }
  for (const alias of textList(dnsRecords.cname, 'dns.cname')) {
    connect('hostname', alias, dnsEdge('aliases-to', 'aliases to', ['all'], 'cname'));
  }
  for (const nameserver of textList(dnsRecords.ns, 'dns.ns')) {
    connect('hostname', nameserver, dnsEdge('uses-nameserver', 'uses nameserver', ['all', 'delegation'], 'ns'));
  }
  for (const host of reader.values('dns.mx', dnsRecords.mx, MAX_VALUES, mxHostname, (item) => item)) {
    if (host) connect('hostname', host, dnsEdge('routes-mail-to', 'routes mail to', ['all'], 'mx'));
  }
  for (const binding of records(dnsRecords.https, 'dns.https', MAX_VALUES)) {
    const serviceTarget = hostname(binding.target);
    if (serviceTarget && serviceTarget !== '.') {
      connect(
        'hostname',
        serviceTarget,
        dnsEdge('service-binding', 'publishes HTTPS service target', ['all'], 'https'),
        `Priority ${text(binding.priority, 12) || 'unknown'}`,
      );
    }
  }

  const rdapEvidence = record(input.rdapEvidence);
  const rdapParsed = record(input.rdapParsed);
  const registrarEntity = record(rdapParsed.registrar);
  const registrar = text(
    registrarEntity.name
      ?? registrarEntity.fn
      ?? registrarEntity.handle
      ?? (typeof rdapParsed.registrar === 'string' ? rdapParsed.registrar : ''),
    180,
  );
  if (registrar && !hasMultipleRegistrars(rdapParsed) && registrationPublicationMatchesDomain(rdapParsed.domain, registrationDomain)) {
    connect(
      'registrar',
      registrar,
      {
        kind: 'registered-via',
        label: 'registered via',
        sourceLabel: 'Registry RDAP',
        observedAt: isoDate(rdapEvidence.fetchedAt ?? rdapEvidence.observedAt),
        completeness: registrarCompleteness(rdapEvidence, record(input.rdapDiagnostic), rdapParsed),
        limitations: limitations(rdapEvidence.limitations, 'rdap'),
        lenses: ['all'],
        href: '#evidence-registry',
      },
      'Published registrar of record',
      registrationId,
    );
  }

  const delegation = record(dnsEvidence.delegation);
  const delegationLimits = limitations(delegation.limitations, 'delegation');
  const registryObservationId = addNode('observation', 'Registry publication', 'Registry nameserver and glue evidence');
  const parentObservationId = addNode('observation', 'Recursive nameserver observation', 'Point-in-time recursive resolver observation, not a direct parent-server query');
  for (const nameserver of textList(record(delegation.registry).nameservers, 'delegation.registry.nameservers')) {
    const nameserverId = addNode('hostname', nameserver, 'Authoritative nameserver');
    if (registryObservationId && nameserverId) {
      addEdge({
        source: registryObservationId,
        target: nameserverId,
        ...dnsEdge('registry-publishes', 'registry publishes', ['delegation']),
        observedAt: isoDate(rdapEvidence.fetchedAt ?? rdapEvidence.observedAt),
        sourceLabel: 'Registry delegation',
        completeness: sourceCompleteness(delegation),
        limitations: delegationLimits,
      });
    }
  }
  for (const nameserver of textList(record(delegation.parent).nameservers, 'delegation.parent.nameservers')) {
    const nameserverId = addNode('hostname', nameserver, 'Authoritative nameserver');
    if (parentObservationId && nameserverId) {
      addEdge({
        source: parentObservationId,
        target: nameserverId,
        ...dnsEdge('parent-observes', 'recursive resolver observes', ['delegation']),
        observedAt: isoDate(delegation.observedAt),
        sourceLabel: 'Recursive nameserver observation',
        completeness: sourceCompleteness(delegation),
        limitations: delegationLimits,
      });
    }
  }
  for (const [authorityIndex, authority] of records(delegation.authorities, 'delegation.authorities').entries()) {
    const nameserver = hostname(authority.nameserver);
    if (!nameserver) continue;
    const nameserverId = addNode('hostname', nameserver, `Direct authority state: ${text(authority.state, 40) || 'unknown'}`);
    if (nameserverId) {
      addEdge({
        source: registrationId,
        target: nameserverId,
        ...dnsEdge('direct-authority', 'queried directly', ['delegation']),
        observedAt: isoDate(delegation.observedAt),
        sourceLabel: 'Direct authoritative DNS',
        completeness: authority.state === 'success' ? 'complete' : authority.state ? 'partial' : 'unknown',
        limitations: delegationLimits,
      });
    }
    for (const address of textList(authority.addresses, `delegation.authorities.${authorityIndex}.addresses`)) {
      const addressId = addNode('address', address, text(authority.addressSource, 80));
      if (nameserverId && addressId) {
        addEdge({
          source: nameserverId,
          target: addressId,
          ...dnsEdge('nameserver-address', 'answered at', ['delegation']),
          observedAt: isoDate(delegation.observedAt),
          sourceLabel: text(authority.addressSource, 80) || 'Nameserver address',
          completeness: authority.state === 'success' ? 'complete' : 'partial',
          limitations: delegationLimits,
        });
      }
    }
  }

  const networkContext = record(input.observedNetworkContext);
  const networkEndpoint = record(input.observedNetworkEndpoint);
  const network = record(input.observedNetwork);
  const endpointAddress = text(networkEndpoint.address, 80);
  const endpointId = endpointAddress
    ? addNode('address', endpointAddress, `Selected from ${text(networkEndpoint.selectedFrom, 80) || 'observed endpoint'}`)
    : null;
  if (endpointId) {
    addEdge({
      source: targetId,
      target: endpointId,
      kind: 'observed-endpoint',
      label: 'was observed at',
      sourceLabel: 'Observed network context',
      observedAt: isoDate(networkContext.observedAt),
      completeness: sourceCompleteness(networkContext),
      limitations: limitations(networkContext.limitations, 'network'),
      lenses: ['all'],
      href: '#evidence-network',
    });
  }
  const networkLabel = text(network.name || network.holder || network.handle, 180);
  const networkId = networkLabel
    ? addNode('network', networkLabel, textList(network.cidrs, 'network.cidrs').join(', '))
    : null;
  if (endpointId && networkId) {
    addEdge({
      source: endpointId,
      target: networkId,
      kind: 'registered-with',
      label: 'registered within',
      sourceLabel: 'IP RDAP',
      observedAt: isoDate(networkContext.observedAt),
      completeness: sourceCompleteness(networkContext),
      limitations: limitations(networkContext.limitations, 'network'),
      lenses: ['all'],
      href: '#evidence-network',
    });
  }
  for (const cidr of textList(network.cidrs, 'network.cidrs')) {
    const prefixId = addNode('prefix', cidr, 'Published IP RDAP network prefix');
    const prefixSource = networkId || endpointId;
    if (prefixId && prefixSource) {
      addEdge({
        source: prefixSource,
        target: prefixId,
        kind: 'publishes-prefix',
        label: 'publishes prefix',
        sourceLabel: 'IP RDAP',
        observedAt: isoDate(networkContext.observedAt),
        completeness: sourceCompleteness(networkContext),
        limitations: limitations(networkContext.limitations, 'network'),
        lenses: ['all'],
        href: '#evidence-network',
      });
    }
  }

  const httpEvidence = record(input.httpEvidence);
  const finalOrigin = webOrigin(httpEvidence.finalUrl);
  const finalHost = finalOrigin?.hostname ?? null;
  const finalHostId = finalHost
    ? connect(
        'hostname',
        finalHost,
        {
          kind: 'redirects-to',
          label: finalHost === target ? 'served from' : 'redirects to',
          sourceLabel: 'HTTP',
          observedAt: isoDate(httpEvidence.observedAt),
          completeness: sourceCompleteness(httpEvidence),
          limitations: limitations(httpEvidence.limitations, 'http'),
          lenses: ['all', 'identity'],
          href: '#evidence-http',
          boundary: trustBoundary(finalHost),
        },
        'Observed final website origin',
      )
    : null;
  const identitySource = finalHostId || targetId;
  const pageObservedAt = isoDate(record(input.pageIdentity).observedAt);
  const canonicalOrigin = webOrigin(record(input.pageCanonical).url);
  if (canonicalOrigin) {
    connect(
      'origin',
      canonicalOrigin.origin,
      {
        kind: 'declares-canonical',
        label: 'declares canonical origin',
        sourceLabel: 'HTML canonical metadata',
        observedAt: pageObservedAt,
        completeness: sourceCompleteness(input.pageIdentity),
        limitations: limitations(record(input.pageIdentity).limitations, 'page'),
        lenses: ['identity'],
        href: '#evidence-page',
        boundary: trustBoundary(canonicalOrigin.hostname, finalHost || target, canonicalOrigin.origin, finalOrigin?.origin ?? null),
      },
      'Publisher-declared canonical origin',
      identitySource,
    );
  }
  const openGraphOrigin = webOrigin(record(input.pageOpenGraphUrl).url);
  if (openGraphOrigin) {
    connect(
      'origin',
      openGraphOrigin.origin,
      {
        kind: 'declares-open-graph',
        label: 'declares Open Graph origin',
        sourceLabel: 'Open Graph metadata',
        observedAt: pageObservedAt,
        completeness: sourceCompleteness(input.pageIdentity),
        limitations: limitations(record(input.pageIdentity).limitations, 'page'),
        lenses: ['identity'],
        href: '#evidence-page',
        boundary: trustBoundary(openGraphOrigin.hostname, finalHost || target, openGraphOrigin.origin, finalOrigin?.origin ?? null),
      },
      'Publisher-declared Open Graph origin',
      identitySource,
    );
  }
  for (const origin of textList(record(input.pageForms).externalActionOrigins, 'page.formOrigins')) {
    const destination = webOrigin(origin);
    if (destination) {
      connect(
        'origin',
        destination.origin,
        {
          kind: 'form-destination',
          label: 'form may submit to',
          sourceLabel: 'Static HTML form',
          observedAt: pageObservedAt,
          completeness: sourceCompleteness(input.pageIdentity),
          limitations: limitations(record(input.pageIdentity).limitations, 'page.forms', ['A declared form action does not prove that a user submitted data or that the endpoint received it.']),
          lenses: ['identity'],
          href: '#evidence-page',
          boundary: trustBoundary(destination.hostname, finalHost || target, destination.origin, finalOrigin?.origin ?? null),
        },
        'External form-action origin',
        identitySource,
      );
    }
  }
  for (const origin of textList(record(input.pageResources).externalOrigins, 'page.resourceOrigins')) {
    const resource = webOrigin(origin);
    if (resource) {
      connect(
        'origin',
        resource.origin,
        {
          kind: 'loads-from',
          label: 'references resources from',
          sourceLabel: 'Static HTML resources',
          observedAt: pageObservedAt,
          completeness: sourceCompleteness(input.pageIdentity),
          limitations: limitations(record(input.pageIdentity).limitations, 'page.resources', ['A static resource reference does not prove that a browser loaded the resource or disclosed data to it.']),
          lenses: ['identity'],
          href: '#evidence-page',
          boundary: trustBoundary(resource.hostname, finalHost || target, resource.origin, finalOrigin?.origin ?? null),
        },
        'External resource origin',
        identitySource,
      );
    }
  }
  for (const identifier of records(record(input.pageIdentity).trackingIdentifiers, 'page.trackingIdentifiers', MAX_VALUES)) {
    const value = text(identifier.value, 160);
    if (value) {
      connect(
        'tracker',
        value,
        {
          kind: 'declares-tracker',
          label: 'declares tracker identifier',
          sourceLabel: 'Static HTML identity',
          observedAt: pageObservedAt,
          completeness: sourceCompleteness(input.pageIdentity),
          limitations: limitations(record(input.pageIdentity).limitations, 'page.trackers', ['A shared identifier is a relationship lead and does not establish common ownership or control.']),
          lenses: ['identity'],
          href: '#evidence-page',
        },
        text(identifier.type, 80),
        identitySource,
      );
    }
  }

  const structuredIdentity = record(input.structuredDataIdentity);
  const structuredObservedAt = isoDate(structuredIdentity.observedAt);
  const structuredLimits = limitations(structuredIdentity.limitations, 'structured', [
    'Publisher-declared structured metadata is not independent identity verification.',
    'A sameAs declaration is a site-authored claim and does not establish ownership or control.',
  ]);
  for (const [entityIndex, entity] of records(structuredIdentity.entities, 'structured.entities').entries()) {
    const entityLabel = text(entity.name, 180);
    const declaredOrigin = webOrigin(entity.declaredOrigin);
    const entityId = entityLabel
      ? connect(
          'identity',
          entityLabel,
          {
            kind: 'declares-publisher',
            label: 'declares publisher',
            sourceLabel: 'Structured identity metadata',
            observedAt: structuredObservedAt,
            completeness: sourceCompleteness(structuredIdentity),
            limitations: structuredLimits,
            lenses: ['identity'],
            href: '#evidence-structured-identity',
          },
          textList(entity.types, `structured.entities.${entityIndex}.types`, MAX_NESTED_VALUES).join(', ') || 'Publisher-declared entity',
          identitySource,
        )
      : identitySource;
    if (declaredOrigin) {
      connect(
        'origin',
        declaredOrigin.origin,
        {
          kind: 'declares-origin',
          label: 'declares origin',
          sourceLabel: 'Structured identity metadata',
          observedAt: structuredObservedAt,
          completeness: sourceCompleteness(structuredIdentity),
          limitations: structuredLimits,
          lenses: ['identity'],
          href: '#evidence-structured-identity',
          boundary: trustBoundary(declaredOrigin.hostname, finalHost || target, declaredOrigin.origin, finalOrigin?.origin ?? null),
        },
        'Publisher-declared structured-data origin',
        entityId || identitySource,
      );
    }
    for (const sameAsHost of textList(entity.sameAsHosts, `structured.entities.${entityIndex}.sameAsHosts`, MAX_NESTED_VALUES)) {
      connect(
        'origin',
        sameAsHost,
        {
          kind: 'declares-same-as',
          label: 'declares sameAs',
          sourceLabel: 'Structured identity metadata',
          observedAt: structuredObservedAt,
          completeness: sourceCompleteness(structuredIdentity),
          limitations: structuredLimits,
          lenses: ['identity'],
          href: '#evidence-structured-identity',
          boundary: trustBoundary(hostname(sameAsHost), finalHost || target),
        },
        'Publisher-declared sameAs host',
        entityId || identitySource,
      );
    }
  }

  const tlsEvidence = record(input.tlsEvidence);
  const tlsScoped = tlsEvidence.sniHost === undefined || lookupTlsScope({ domain: target, tls: tlsEvidence }, target).matches;
  const certificate = tlsScoped ? record(input.tlsCertificate) : {};
  const fingerprint = text(certificate.fingerprintSha256, 80);
  const validFrom = isoDate(certificate.validFrom);
  const validTo = isoDate(certificate.validTo);
  const certificateDetail = [
    fingerprint,
    validFrom ? `Valid from ${validFrom}` : '',
    validTo ? `Valid to ${validTo}` : '',
  ].filter(Boolean).join(' · ');
  const certificateId = fingerprint
    ? connect(
        'certificate',
        `Certificate ${fingerprint.slice(0, 12)}`,
        {
          kind: 'presents-certificate',
          label: 'presented certificate',
          sourceLabel: 'TLS',
          observedAt: isoDate(tlsEvidence.observedAt),
          completeness: sourceCompleteness(tlsEvidence),
          limitations: limitations(tlsEvidence.limitations, 'tls'),
          lenses: ['all', 'certificate'],
          href: '#evidence-tls',
        },
        certificateDetail,
      )
    : null;
  if (certificateId) {
    const hostnameReview = record(input.tlsHostname);
    if (typeof hostnameReview.matches === 'boolean') {
      const matchId = addNode(
        'identity',
        hostnameReview.matches ? 'Hostname match confirmed' : 'Hostname match not confirmed',
        hostnameReview.matches
          ? `The certificate matched ${target} during this TLS observation.`
          : text(hostnameReview.error, 160) || `The certificate did not match ${target} during this TLS observation.`,
      );
      if (matchId) {
        addEdge({
          source: targetId,
          target: matchId,
          kind: 'reviewed-hostname-match',
          label: 'reviewed hostname match',
          sourceLabel: 'TLS hostname verification',
          observedAt: isoDate(tlsEvidence.observedAt),
          completeness: sourceCompleteness(tlsEvidence),
          limitations: limitations(tlsEvidence.limitations, 'tls'),
          lenses: ['certificate', 'identity'],
          href: '#evidence-tls',
        });
        addEdge({
          source: matchId,
          target: certificateId,
          kind: 'evaluated-certificate',
          label: 'evaluated certificate',
          sourceLabel: 'TLS hostname verification',
          observedAt: isoDate(tlsEvidence.observedAt),
          completeness: sourceCompleteness(tlsEvidence),
          limitations: limitations(tlsEvidence.limitations, 'tls'),
          lenses: ['certificate'],
          href: '#evidence-tls',
        });
      }
    }
    const authorizationReview = record(input.tlsAuthorization);
    if (typeof authorizationReview.authorized === 'boolean') {
      const authorizationId = addNode(
        'identity',
        authorizationReview.authorized ? 'Runtime trust confirmed' : 'Runtime trust not confirmed',
        authorizationReview.authorized
          ? 'The runtime trust store authorised the observed certificate chain.'
          : text(authorizationReview.error, 160) || 'The runtime trust store did not authorise the observed certificate chain.',
      );
      if (authorizationId) {
        addEdge({
          source: certificateId,
          target: authorizationId,
          kind: 'reviewed-runtime-trust',
          label: 'reviewed runtime trust',
          sourceLabel: 'TLS chain verification',
          observedAt: isoDate(tlsEvidence.observedAt),
          completeness: sourceCompleteness(tlsEvidence),
          limitations: limitations(tlsEvidence.limitations, 'tls'),
          lenses: ['certificate'],
          href: '#evidence-tls',
        });
      }
    }
    for (const name of textList(record(input.tlsAltNames).dnsNames, 'tls.dnsNames')) {
      const sanId = addNode('hostname', name, 'Certificate DNS subject alternative name');
      if (sanId) {
        addEdge({
          source: certificateId,
          target: sanId,
          kind: 'authorizes-name',
          label: 'contains SAN',
          sourceLabel: 'TLS certificate',
          observedAt: isoDate(tlsEvidence.observedAt),
          completeness: sourceCompleteness(tlsEvidence),
          limitations: limitations(tlsEvidence.limitations, 'tls'),
          lenses: ['certificate', 'identity'],
          href: '#evidence-tls',
          boundary: trustBoundary(hostname(name)),
        });
      }
    }
    const publicKey = record(input.tlsPublicKey);
    const keyFingerprint = tlsPublicKeyDigest({ ...tlsEvidence, certificate: { publicKey } });
    if (keyFingerprint) {
      const keyId = addNode('key', `SPKI ${keyFingerprint.slice(0, 12)}`, `${text(publicKey.type, 40)} ${text(publicKey.bits, 20)} bits`);
      if (keyId) {
        addEdge({
          source: certificateId,
          target: keyId,
          kind: 'uses-key',
          label: 'uses public key',
          sourceLabel: 'TLS certificate',
          observedAt: isoDate(tlsEvidence.observedAt),
          completeness: sourceCompleteness(tlsEvidence),
          limitations: limitations(tlsEvidence.limitations, 'tls'),
          lenses: ['certificate'],
          href: '#evidence-tls',
        });
      }
    }
    const issuer = record(input.tlsIssuer);
    const issuerOrganizations = textList(issuer.organizations, 'tls.issuer.organizations');
    const issuerCommonNames = textList(issuer.commonNames, 'tls.issuer.commonNames');
    const issuerLabel = issuerOrganizations[0]
      || issuerCommonNames[0]
      || text(issuer.organization || issuer.commonName || issuer.CN, 180);
    if (issuerLabel) {
      const issuerId = addNode('issuer', issuerLabel, 'Certificate issuer');
      if (issuerId) {
        for (const [attribute, values] of [['organization', issuerOrganizations], ['common-name', issuerCommonNames]] as const) {
          for (const value of values) {
            connect('identity', value, {
              kind: `issuer-${attribute}`, label: `declares issuer ${attribute === 'organization' ? 'organisation' : 'common name'}`,
              sourceLabel: 'TLS certificate', observedAt: isoDate(tlsEvidence.observedAt),
              completeness: sourceCompleteness(tlsEvidence), limitations: limitations(tlsEvidence.limitations, 'tls'),
              lenses: ['certificate'], href: '#evidence-tls',
            }, 'Certificate issuer distinguished-name attribute', issuerId);
          }
        }
        addEdge({
          source: certificateId,
          target: issuerId,
          kind: 'issued-by',
          label: 'issued by',
          sourceLabel: 'TLS certificate',
          observedAt: isoDate(tlsEvidence.observedAt),
          completeness: sourceCompleteness(tlsEvidence),
          limitations: limitations(tlsEvidence.limitations, 'tls'),
          lenses: ['certificate'],
          href: '#evidence-tls',
        });
      }
    }
    for (const [findingIndex, finding] of records(record(input.certificatePolicyReview).findings, 'certificatePolicy.findings').entries()) {
      const findingId = text(finding.id, 80);
      const state = text(finding.state, 80);
      if (!findingId || state === 'not_configured') continue;
      const policyId = addNode(
        'identity',
        text(finding.label, 160) || 'Certificate policy',
        state.replaceAll('_', ' '),
      );
      if (policyId) {
        addEdge({
          source: certificateId,
          target: policyId,
          kind: 'reviewed-against-policy',
          label: 'reviewed against',
          sourceLabel: 'DNS / TLS / Brand Profile',
          observedAt: isoDate(record(input.certificatePolicyReview).observedAt),
          completeness: state === 'indeterminate' || state === 'no_target_policy_observed' ? 'partial' : 'complete',
          limitations: limitations(finding.limitations, `certificatePolicy.${findingIndex}`),
          lenses: ['certificate'],
          href: '#evidence-certificate-policy',
        });
      }
    }
  }

  const retainedEdges = [...edges.values()];
  const connectedNodeIds = new Set([targetId, ...[...edges.values()].flatMap((edge) => [edge.source, edge.target])]);
  const retainedSourceIds = new Set(retainedEdges.map((edge) => edge.sourceId));
  const inputCoverage = [...reader.coverage.values()];
  const truncated = inputCoverage.some(graphInputIsIncomplete);
  return {
    version: LOOKUP_ASSET_GRAPH_VERSION,
    targetId,
    nodes: [...nodes.values()].filter((node) => connectedNodeIds.has(node.id)),
    edges: retainedEdges,
    sources: [...sources.values()].filter((source) => retainedSourceIds.has(source.id)).sort((left, right) => left.label.localeCompare(right.label)),
    coverage: { inputs: inputCoverage },
    truncated,
    limitations: [
      'The graph contains only settled evidence from this Lookup and does not start additional requests.',
      'Shared infrastructure, certificates, resources, or identifiers do not establish ownership, control, intent, or maliciousness.',
      'An observed address can represent a CDN, proxy, load balancer, or shared service rather than an origin host.',
      'Missing and incomplete sources remain explicit and are not represented as absent relationships.',
    ],
  };
}

export function countLookupAssetGraphEdgesByLens(graph: LookupAssetGraph): LookupAssetGraphLensCounts {
  return Object.freeze({
    all: graph.edges.filter((edge) => edgeMatchesLens(edge, 'all')).length,
    identity: graph.edges.filter((edge) => edgeMatchesLens(edge, 'identity')).length,
    delegation: graph.edges.filter((edge) => edgeMatchesLens(edge, 'delegation')).length,
    certificate: graph.edges.filter((edge) => edgeMatchesLens(edge, 'certificate')).length,
  });
}

export function projectLookupAssetGraph(
  graph: LookupAssetGraph,
  lens: LookupAssetGraphLens,
): LookupAssetGraphProjection {
  const acceptedEdges = graph.edges.filter((edge) => edgeMatchesLens(edge, lens));
  const graphNodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const groups = nodeGroups(graph.nodes, acceptedEdges);
  const visualEdges: LookupAssetEdge[] = [];
  const visualDegree = new Map<string, number>();
  const omittedByHub = new Map<string, number>();
  for (const edge of interleaveVisualEdgesByFamily(acceptedEdges, groups)) {
    const sourceDegree = visualDegree.get(edge.source) ?? 0;
    const targetDegree = visualDegree.get(edge.target) ?? 0;
    const saturatedHub = sourceDegree >= MAX_VISUAL_EDGES_PER_HUB
      ? edge.source
      : targetDegree >= MAX_VISUAL_EDGES_PER_HUB
        ? edge.target
        : null;
    if (saturatedHub) {
      omittedByHub.set(saturatedHub, (omittedByHub.get(saturatedHub) ?? 0) + 1);
      continue;
    }
    visualEdges.push(edge);
    visualDegree.set(edge.source, sourceDegree + 1);
    visualDegree.set(edge.target, targetDegree + 1);
  }
  const nodeIds = new Set([graph.targetId]);
  for (const edge of visualEdges) {
    nodeIds.add(edge.source);
    nodeIds.add(edge.target);
  }
  const collapsedGroups = [...omittedByHub.entries()].map(([hubId, omittedEdges]) => ({
    hubId,
    hubLabel: graphNodeById.get(hubId)?.label ?? hubId,
    omittedEdges,
  }));
  const nodes: ForceGraphNodeInput[] = graph.nodes
    .filter((node) => nodeIds.has(node.id))
    .map((node) => {
      const group = groups.get(node.id)!;
      return {
        id: node.id,
        label: node.label,
        kind: node.kind,
        detail: node.detail,
        group: group.id,
        groupLabel: group.label,
      };
    });
  for (const group of collapsedGroups) {
    nodes.push({
      id: `collapsed-${group.hubId}`,
      label: `+${group.omittedEdges} more`,
      kind: 'summary',
      detail: `The visual graph groups ${group.omittedEdges} additional relationship${group.omittedEdges === 1 ? '' : 's'} connected to ${group.hubLabel}. The accessible relationship list retains every edge.`,
      group: 'summary',
      groupLabel: 'Grouped evidence',
    });
  }
  const links: ForceGraphLinkInput[] = visualEdges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    kind: edge.completeness === 'complete'
      ? 'observed'
      : edge.completeness === 'partial'
        ? 'partial'
        : 'unknown',
    detail: `${edge.label} · ${edge.sourceLabel}${edge.boundary ? ` · ${edge.boundary.replaceAll('_', ' ')}` : ''}`,
  }));
  for (const group of collapsedGroups) {
    links.push({
      id: `collapsed-link-${group.hubId}`,
      source: group.hubId,
      target: `collapsed-${group.hubId}`,
      kind: 'summary',
      detail: `${group.omittedEdges} additional bounded relationships are listed below`,
    });
  }
  return { nodes, links, edges: acceptedEdges, collapsedGroups };
}
