import { MAX_LOOKUP_ASSET_NODES, MAX_LOOKUP_ASSET_EDGES } from '../../../../packages/contracts/investigation-portability.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
import type { LookupAssetEdge, LookupAssetGraph, LookupAssetSource } from './lookup-asset-graph.ts';

type Section = { id: string; href?: string; label: string };
export type LookupSourceTrace = Readonly<{
  source: LookupAssetSource;
  edgeIds: ReadonlySet<string>;
  observedAt: string | null;
  section: Section | null;
}>;

function uniqueIds(items: readonly { id: string }[]) {
  const ids = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of items) {
    if (ids.has(id)) repeated.add(id);
    if (id) ids.add(id);
  }
  for (const id of repeated) ids.delete(id);
  return ids;
}

// A section can contain several attributed records. A common link to the
// registry family alone cannot distinguish RDAP, WHOIS or hostname classification.
function sectionFor(source: LookupAssetSource, edges: LookupAssetEdge[], sections: readonly Section[]) {
  const id = source.href === '#evidence-registry'
    ? edges.every(edge => edge.kind === 'registered-via') ? 'registry-rdap' : ''
    : source.href.replace(/^#evidence-/u, '');
  if (!id || !source.href.startsWith('#evidence-')) return null;
  const matches = sections.filter(section => section.id === id);
  return matches.length === 1 && matches[0]?.href === source.href ? matches[0] : null;
}

/** Resolve only within one admitted graph. No join on display labels, dates or
 * endpoints shared by several sources. Mixed clocks do not date a source. */
export function lookupSourceTraces(graph: LookupAssetGraph, sections: readonly Section[]): LookupSourceTrace[] {
  if (graph.nodes.length > MAX_LOOKUP_ASSET_NODES || graph.sources.length > MAX_LOOKUP_ASSET_EDGES ||
    graph.edges.length > MAX_LOOKUP_ASSET_EDGES) return [];
  const nodes = uniqueIds(graph.nodes);
  const links = uniqueIds(graph.edges);
  const sources = uniqueIds(graph.sources);
  const bySource = new Map<string, LookupAssetEdge[]>();
  for (const edge of graph.edges) {
    if (!links.has(edge.id) || !nodes.has(edge.source) || !nodes.has(edge.target)) {
      sources.delete(edge.sourceId);
      continue;
    }
    const edges = bySource.get(edge.sourceId);
    if (edges) edges.push(edge);
    else bySource.set(edge.sourceId, [edge]);
  }
  const traces: LookupSourceTrace[] = [];
  for (const source of graph.sources) {
    const edges = bySource.get(source.id);
    if (!sources.has(source.id) || !edges?.length ||
      edges.some(edge => edge.sourceLabel !== source.label || edge.href !== source.href)) continue;
    const time = normalizeExplicitIsoTimestamp(source.observedAt);
    traces.push({
      source,
      edgeIds: new Set(edges.map(edge => edge.id)),
      observedAt: time && edges.every(edge => normalizeExplicitIsoTimestamp(edge.observedAt) === time) ? time : null,
      section: sectionFor(source, edges, sections),
    });
  }
  return traces.sort((a, b) => {
    if (a.observedAt === b.observedAt) return 0;
    if (!a.observedAt) return 1;
    if (!b.observedAt) return -1;
    return a.observedAt < b.observedAt ? -1 : 1;
  });
}
