// Pure, bounded visual projection over the normalized cross-case relationship
// summary. This is an overview only: the accessible relationship table remains
// the complete inspection surface and no new evidence or network work occurs.

import {
  buildCaseRelationships,
  caseRelationshipGroupId,
  filterInvestigationCaseRelationships,
  normalizeCaseRelationshipGroupId,
  type CaseRelationshipCampaign,
  type CaseRelationshipFilterOptions,
  type CaseRelationshipGroup,
  type CaseRelationshipMember,
  type CaseRelationshipObservation,
  type CaseRelationshipScopeOption,
  type CaseRelationshipSummary,
} from './case-relationships.mts';
import type { InvestigationLineagePath } from '../investigation/investigation-lineage.mts';

export const CASE_RELATIONSHIP_GRAPH_VERSION = 3;
export const MAX_RELATIONSHIP_GRAPH_RELATIONSHIPS = 12;
export const MAX_RELATIONSHIP_GRAPH_CASES = 24;
export const MAX_RELATIONSHIP_GRAPH_EDGES = 48;
export const CASE_RELATIONSHIP_GRAPH_VIEW_VERSION = 1;
export const MAX_RELATIONSHIP_GRAPH_PINS = 8;
export const MAX_RELATIONSHIP_GRAPH_HIDDEN = 12;
export const MAX_RELATIONSHIP_GRAPH_GROUP_CASES = 8;

const VIEWBOX_WIDTH = 900;
const PREFERRED_NODE_GAP = 40;
const PREFERRED_HEIGHT_LIMIT = 640;
const NODE_TOP = 24;
const NODE_GAP = 8;
const CASE_X = 30;
const RELATIONSHIP_X = 570;
const NODE_WIDTH = 300;
const NODE_HEIGHT = 32;
export const RELATIONSHIP_GRAPH_LABEL_LAYOUT = Object.freeze({ inset: 34, endPadding: 12, fontSize: 13, glyphAdvance: 8.5 });

export interface CaseRelationshipGraphOptions extends CaseRelationshipFilterOptions {
  hiddenIds?: unknown;
  pinnedIds?: unknown;
  groupCaseIds?: unknown;
  focusId?: unknown;
  oneHop?: unknown;
  selectedRelationshipId?: unknown;
}

export interface CaseRelationshipGraphCaseNode {
  id: string;
  kind: 'case';
  caseId: string;
  label: string;
  displayLabel: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaseRelationshipGraphRelationshipNode {
  id: string;
  kind: 'relationship';
  relationshipIndex: number;
  type: string;
  label: string;
  displayLabel: string;
  value: string;
  entityId?: string;
  method: string;
  description: string;
  cases: CaseRelationshipMember[];
  campaigns: CaseRelationshipCampaign[];
  sources: string[];
  scanDepths: string[];
  classifications: string[];
  firstObservedAt: string;
  lastObservedAt: string;
  complete: boolean | null;
  truncated: boolean;
  observations: CaseRelationshipObservation[];
  omittedObservations: number;
  lineagePaths: InvestigationLineagePath[];
  omittedLineagePaths: number;
  limitations: string[];
  workspaceCaseCount: number;
  localOccurrenceCount: number;
  localFrequencyPercent: number;
  commonality: 'limited_sample' | 'focused' | 'shared' | 'widespread';
  commonalityExplanation: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CaseRelationshipGraphNode =
  | CaseRelationshipGraphCaseNode
  | CaseRelationshipGraphRelationshipNode;

export interface CaseRelationshipGraphEdge {
  id: string;
  caseId: string;
  relationshipId: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

export interface CaseRelationshipGraphView {
  version: typeof CASE_RELATIONSHIP_GRAPH_VIEW_VERSION;
  focusId: string;
  oneHop: boolean;
  pinnedIds: string[];
  hiddenIds: string[];
  groupCaseIds: string[];
  truncated: boolean;
}

export interface CaseRelationshipGraph {
  version: typeof CASE_RELATIONSHIP_GRAPH_VERSION;
  width: number;
  height: number;
  nodes: CaseRelationshipGraphNode[];
  caseNodes: CaseRelationshipGraphCaseNode[];
  relationshipNodes: CaseRelationshipGraphRelationshipNode[];
  edges: CaseRelationshipGraphEdge[];
  comparisonCaseNodes: CaseRelationshipGraphCaseNode[];
  sharedRelationshipNodes: CaseRelationshipGraphRelationshipNode[];
  view: CaseRelationshipGraphView;
  allNodeCount: number;
  totalRelationships: number;
  matchingRelationships: number;
  filters: Record<string, string>;
  state: string;
  sources: string[];
  scopeOptions: CaseRelationshipScopeOption[];
  filterOptionsTruncated: boolean;
  truncated: boolean;
  limitations: string[];
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function label(value: unknown): string {
  const normalized = String(value || '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  const { inset, endPadding, glyphAdvance } = RELATIONSHIP_GRAPH_LABEL_LAYOUT;
  const budget = Math.floor((NODE_WIDTH - inset - endPadding) / glyphAdvance);
  // Reserve two monospace cells for non-ASCII glyphs; full text stays in the
  // inspector, native SVG title and accessible name.
  const glyphs = [...normalized];
  const cells = (glyph: string) => /^[\x20-\x7e]$/u.test(glyph) ? 1 : 2;
  if (glyphs.reduce((sum, glyph) => sum + cells(glyph), 0) <= budget) return normalized;
  let output = '', used = 0;
  for (const glyph of glyphs) {
    if (used + cells(glyph) > budget - 2) break;
    output += glyph; used += cells(glyph);
  }
  return `${output}…`;
}

function graphHeight(caseCount: number, relationshipCount: number): number {
  const count = Math.max(caseCount, relationshipCount);
  const gaps = Math.max(0, count - 1);
  const content = (NODE_TOP * 2) + (count * NODE_HEIGHT);
  // Keep small graphs compact, then tighten the gaps before extending the canvas.
  const preferred = Math.min(content + gaps * PREFERRED_NODE_GAP, PREFERRED_HEIGHT_LIMIT);
  return Math.max(preferred, content + gaps * NODE_GAP);
}

function yPosition(index: number, count: number, height: number): number {
  if (count <= 1) return (height - NODE_HEIGHT) / 2;
  const available = height - (NODE_TOP * 2) - NODE_HEIGHT;
  return NODE_TOP + (available * index / (count - 1));
}

function boundedNodeIds(
  values: unknown,
  allowed: Set<string>,
  limit: number,
): { ids: string[]; truncated: boolean } {
  const output: string[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(values)) return { ids: output, truncated: false };
  for (const value of values) {
    if (typeof value !== 'string' || !allowed.has(value) || seen.has(value)) continue;
    seen.add(value);
    if (output.length < limit) output.push(value);
  }
  return { ids: output, truncated: seen.size > output.length };
}

function positionGraph(
  caseNodes: CaseRelationshipGraphCaseNode[],
  relationshipNodes: CaseRelationshipGraphRelationshipNode[],
  edges: CaseRelationshipGraphEdge[],
) {
  const height = graphHeight(caseNodes.length, relationshipNodes.length);
  const positionedCases = caseNodes.map((node, index) => ({
    ...node,
    x: CASE_X,
    y: yPosition(index, caseNodes.length, height),
  }));
  const positionedRelationships = relationshipNodes.map((node, index) => ({
    ...node,
    x: RELATIONSHIP_X,
    y: yPosition(index, relationshipNodes.length, height),
  }));
  const nodes = [...positionedCases, ...positionedRelationships];
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const positionedEdges = edges.flatMap((edge) => {
    const source = nodesById.get(edge.caseId);
    const target = nodesById.get(edge.relationshipId);
    if (!source || !target) return [];
    return [{
      ...edge,
      x1: source.x + source.width,
      y1: source.y + source.height / 2,
      x2: target.x,
      y2: target.y + target.height / 2,
    }];
  });
  return {
    height,
    nodes,
    caseNodes: positionedCases,
    relationshipNodes: positionedRelationships,
    edges: positionedEdges,
  };
}

function applyGraphView(
  caseNodes: CaseRelationshipGraphCaseNode[],
  relationshipNodes: CaseRelationshipGraphRelationshipNode[],
  edges: CaseRelationshipGraphEdge[],
  rawOptions: CaseRelationshipGraphOptions,
) {
  const allNodes = [...caseNodes, ...relationshipNodes];
  const allNodeIds = new Set(allNodes.map((node) => node.id));
  const caseNodeIds = new Set(caseNodes.map((node) => node.id));
  const hidden = boundedNodeIds(rawOptions.hiddenIds, allNodeIds, MAX_RELATIONSHIP_GRAPH_HIDDEN);
  const hiddenIds = new Set(hidden.ids);
  const visibleNodeIds = new Set([...allNodeIds].filter((id) => !hiddenIds.has(id)));
  const pins = boundedNodeIds(rawOptions.pinnedIds, visibleNodeIds, MAX_RELATIONSHIP_GRAPH_PINS);
  const groupCases = boundedNodeIds(rawOptions.groupCaseIds, new Set([...caseNodeIds].filter((id) => !hiddenIds.has(id))), MAX_RELATIONSHIP_GRAPH_GROUP_CASES);
  const focusId = typeof rawOptions.focusId === 'string' && visibleNodeIds.has(rawOptions.focusId)
    ? rawOptions.focusId
    : '';
  const oneHop = rawOptions.oneHop === true && Boolean(focusId);
  let retainedIds = visibleNodeIds;
  if (oneHop) {
    const seeds = new Set([focusId, ...pins.ids]);
    retainedIds = new Set(seeds);
    for (const edge of edges) {
      if (seeds.has(edge.caseId) || seeds.has(edge.relationshipId)) {
        if (!hiddenIds.has(edge.caseId)) retainedIds.add(edge.caseId);
        if (!hiddenIds.has(edge.relationshipId)) retainedIds.add(edge.relationshipId);
      }
    }
  }
  const visibleEdges = edges.filter((edge) => retainedIds.has(edge.caseId) && retainedIds.has(edge.relationshipId));
  const connectedIds = new Set(visibleEdges.flatMap((edge) => [edge.caseId, edge.relationshipId]));
  const anchoredIds = new Set([focusId, ...pins.ids, ...groupCases.ids].filter(Boolean));
  const visibleCases = caseNodes.filter((node) => retainedIds.has(node.id) && (connectedIds.has(node.id) || anchoredIds.has(node.id)));
  const visibleRelationships = relationshipNodes.filter((node) => retainedIds.has(node.id) && (connectedIds.has(node.id) || anchoredIds.has(node.id)));
  const positioned = positionGraph(visibleCases, visibleRelationships, visibleEdges);

  const groupedIds = new Set(groupCases.ids);
  const sharedRelationshipNodes = groupCases.ids.length < 2 ? [] : relationshipNodes.filter((node) => {
    if (hiddenIds.has(node.id)) return false;
    const memberIds = new Set(edges.filter((edge) => edge.relationshipId === node.id).map((edge) => edge.caseId));
    return [...groupedIds].every((id) => memberIds.has(id));
  });

  return {
    ...positioned,
    comparisonCaseNodes: caseNodes.filter((node) => groupedIds.has(node.id)),
    sharedRelationshipNodes,
    view: {
      version: CASE_RELATIONSHIP_GRAPH_VIEW_VERSION as typeof CASE_RELATIONSHIP_GRAPH_VIEW_VERSION,
      focusId,
      oneHop,
      pinnedIds: pins.ids,
      hiddenIds: hidden.ids,
      groupCaseIds: groupCases.ids,
      truncated: hidden.truncated || pins.truncated || groupCases.truncated,
    },
    allNodeCount: allNodes.length,
  };
}

/** @param {unknown} rawCases */
export function buildCaseRelationshipGraph(rawCases: unknown): CaseRelationshipGraph {
  return projectCaseRelationshipGraph(buildCaseRelationships(rawCases));
}

/**
 * Selects a representative deterministic subset of an already-normalized
 * relationship summary. The first pass retains two members per relationship
 * where possible so one large group cannot consume the complete case budget.
 * @param {ReturnType<typeof buildCaseRelationships>} summary
 */
export function projectCaseRelationshipGraph(
  summary: CaseRelationshipSummary,
  rawOptions: unknown = {},
): CaseRelationshipGraph {
  const options = (plainRecord(rawOptions) || {}) as CaseRelationshipGraphOptions;
  const filtered = filterInvestigationCaseRelationships(summary, options);
  const sourceGroups = filtered.groups;
  const selectedRelationshipId = normalizeCaseRelationshipGroupId(options.selectedRelationshipId);
  const ordinaryGroups = sourceGroups.slice(0, MAX_RELATIONSHIP_GRAPH_RELATIONSHIPS);
  const selectedGroupIndex = selectedRelationshipId
    ? sourceGroups.findIndex((group) => caseRelationshipGroupId(group) === selectedRelationshipId)
    : -1;
  // A matching table selection outside the ordinary overview reserves the
  // final relationship slot. The 12/24/48 caps and truncation disclosure stay
  // unchanged; no extra node or edge budget is created for the selection.
  const groups = selectedGroupIndex >= MAX_RELATIONSHIP_GRAPH_RELATIONSHIPS
    ? [
        ...ordinaryGroups.slice(0, MAX_RELATIONSHIP_GRAPH_RELATIONSHIPS - 1),
        sourceGroups[selectedGroupIndex] as CaseRelationshipGroup,
      ]
    : ordinaryGroups;
  const cases = new Map<string, CaseRelationshipMember>();

  for (const group of groups) {
    for (const member of group.cases.slice(0, 2)) {
      if (cases.size >= MAX_RELATIONSHIP_GRAPH_CASES) break;
      cases.set(member.id, member);
    }
  }
  for (const group of groups) {
    for (const member of group.cases) {
      if (cases.size >= MAX_RELATIONSHIP_GRAPH_CASES) break;
      cases.set(member.id, member);
    }
  }

  const caseItems = [...cases.values()].sort((left, right) => left.domain.localeCompare(right.domain) || left.id.localeCompare(right.id));
  const caseIds = new Set(caseItems.map((item) => item.id));
  const candidateEdges: CaseRelationshipGraphEdge[] = [];
  const candidateEdgeIds = new Set<string>();
  const appendCandidateEdges = (group: CaseRelationshipGroup, members: CaseRelationshipMember[]) => {
    const relationshipId = caseRelationshipGroupId(group);
    for (const member of members) {
      const id = `edge:${relationshipId}:${member.id}`;
      if (caseIds.has(member.id) && !candidateEdgeIds.has(id)) {
        candidateEdgeIds.add(id);
        candidateEdges.push({
          id,
          caseId: `case:${member.id}`,
          relationshipId,
        });
      }
    }
  };
  // Give every retained relationship its first two evidence-backed edges
  // before filling the remaining 48-edge budget. This keeps the selected
  // reserved relationship visible even when preceding groups are dense.
  for (const group of groups) appendCandidateEdges(group, group.cases.slice(0, 2));
  for (const group of groups) appendCandidateEdges(group, group.cases);
  const edges = candidateEdges.slice(0, MAX_RELATIONSHIP_GRAPH_EDGES);
  const connectedRelationships = new Set(edges.map((edge) => edge.relationshipId));
  const connectedCases = new Set(edges.map((edge) => edge.caseId));
  const retainedGroups = groups.map((group, index) => ({ group, index }))
    .filter(({ group }) => connectedRelationships.has(caseRelationshipGroupId(group)));
  const retainedCases = caseItems.filter((item) => connectedCases.has(`case:${item.id}`));

  const caseNodes: CaseRelationshipGraphCaseNode[] = retainedCases.map((item) => ({
    id: `case:${item.id}`,
    kind: 'case' as const,
    caseId: item.id,
    label: item.domain,
    displayLabel: label(item.domain),
    x: 0,
    y: 0,
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
  }));
  const relationshipNodes: CaseRelationshipGraphRelationshipNode[] = retainedGroups.map(({ group, index }) => ({
    id: caseRelationshipGroupId(group),
    kind: 'relationship' as const,
    relationshipIndex: index,
    type: group.type,
    label: group.label,
    displayLabel: label(group.value),
    value: group.value,
    ...(group.entityId ? { entityId: group.entityId } : {}),
    method: group.method,
    description: group.description,
    cases: group.cases,
    campaigns: Array.isArray(group.campaigns) ? group.campaigns : [],
    sources: Array.isArray(group.sources) ? group.sources : [],
    scanDepths: Array.isArray(group.scanDepths) ? group.scanDepths : [],
    classifications: Array.isArray(group.classifications) ? group.classifications : [],
    firstObservedAt: group.firstObservedAt || '',
    lastObservedAt: group.lastObservedAt || '',
    complete: typeof group.complete === 'boolean' ? group.complete : null,
    truncated: group.truncated === true,
    observations: Array.isArray(group.observations) ? group.observations : [],
    omittedObservations: Number.isSafeInteger(group.omittedObservations) ? Number(group.omittedObservations) : 0,
    lineagePaths: Array.isArray(group.lineagePaths) ? group.lineagePaths : [],
    omittedLineagePaths: Number.isSafeInteger(group.omittedLineagePaths) ? Number(group.omittedLineagePaths) : 0,
    limitations: Array.isArray(group.limitations) ? group.limitations : [],
    workspaceCaseCount: Number.isSafeInteger(group.workspaceCaseCount) ? Number(group.workspaceCaseCount) : 0,
    localOccurrenceCount: Number.isSafeInteger(group.localOccurrenceCount) ? Number(group.localOccurrenceCount) : 0,
    localFrequencyPercent: Number.isFinite(group.localFrequencyPercent) ? Number(group.localFrequencyPercent) : 0,
    commonality: group.commonality || 'limited_sample',
    commonalityExplanation: group.commonalityExplanation || 'Local commonality was unavailable for this relationship.',
    x: 0,
    y: 0,
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
  }));

  const viewed = applyGraphView(caseNodes, relationshipNodes, edges, options);

  const truncated = Boolean(summary?.truncated)
    || filtered.discardedRelationshipCount > 0
    || sourceGroups.length > groups.length
    || caseItems.length < new Set(groups.flatMap((group) => group.cases.map((item) => item.id))).size
    || candidateEdges.length > edges.length;

  return {
    version: CASE_RELATIONSHIP_GRAPH_VERSION,
    width: VIEWBOX_WIDTH,
    height: viewed.height,
    nodes: viewed.nodes,
    caseNodes: viewed.caseNodes,
    relationshipNodes: viewed.relationshipNodes,
    edges: viewed.edges,
    comparisonCaseNodes: viewed.comparisonCaseNodes,
    sharedRelationshipNodes: viewed.sharedRelationshipNodes,
    view: viewed.view,
    allNodeCount: viewed.allNodeCount,
    totalRelationships: filtered.totalRelationships,
    matchingRelationships: filtered.matchingRelationships,
    filters: filtered.filters,
    state: summary?.state || 'legacy',
    sources: Array.isArray(summary?.sources) ? summary.sources : [],
    scopeOptions: Array.isArray(summary?.scopeOptions) ? summary.scopeOptions : [],
    filterOptionsTruncated: summary?.filterOptionsTruncated === true,
    truncated,
    limitations: [
      ...(Array.isArray(summary?.limitations) ? summary.limitations : []),
      ...(filtered.discardedRelationshipCount
        ? [`${filtered.discardedRelationshipCount} relationship group${filtered.discardedRelationshipCount === 1 ? ' was' : 's were'} omitted because a stable unique view identifier could not be established.`]
        : []),
    ],
  };
}
