// Bounded cross-case comparison over evidence already retained in the
// browser-local case store. These relationships are investigation pivots, not
// ownership, coordination, intent, or maliciousness conclusions. No network
// request, aggregate score, or new persisted record is produced here.

import type { CaseEvidenceSnapshot } from '../cases/case-model.mts';
import { MAX_CASES, MAX_EVIDENCE_SNAPSHOTS_PER_CASE } from '../contracts/case-portability.mts';
import { normalizeDomain } from '../evidence/domain-name.mts';
import { isNonPublicAddressRelationship, NON_PUBLIC_RELATIONSHIP_LIMITATION, FAVICON_RELATIONSHIP_DESCRIPTION } from '../comparison/relationship-provenance.mts';
import { currentCaseEvidence, normalizeSnapshot } from '../cases/case-evidence-model.mts';
import {
  INVESTIGATION_SCHEMA_VERSION_FIELDS,
  MAX_PROJECTION_LIMITATIONS,
  MAX_PROJECTION_REFERENCES,
} from '../investigation/investigation-projection.mts';
import { readBoundedInvestigationProjection } from '../investigation/investigation-projection-reader.mts';
import {
  buildInvestigationLineage,
  type InvestigationLineagePath,
} from '../investigation/investigation-lineage.mts';
import { observationEnvelopeId } from '../investigation/observation-envelope.mts';
import { MAX_RELATIONSHIP_OBSERVATION_VALUE_LENGTH } from '../workspace/relationship-observation-model.mts';

export const CASE_RELATIONSHIP_VERSION = 1;
export const MAX_RELATIONSHIP_CASES = MAX_CASES;
export const MAX_CASE_RELATIONSHIP_GROUPS = 100;
export const MAX_CASES_PER_RELATIONSHIP = 50;
export const INVESTIGATION_CASE_RELATIONSHIP_VERSION = 2;
export const MAX_RELATIONSHIP_PROVENANCE_OBSERVATIONS = 100;
export const MAX_RELATIONSHIP_SCOPE_OPTIONS = 100;
export const MAX_RELATIONSHIP_SOURCE_OPTIONS = 100;
export const MAX_RELATIONSHIP_METHODS = 4;
export const MAX_RELATIONSHIP_CLASSIFICATIONS = 4;
export const MAX_RELATIONSHIP_LINEAGE_PATHS = 50;
export const MAX_CASE_RELATIONSHIP_GROUP_ID_LENGTH = 80;

export const CASE_RELATIONSHIP_TYPE_FILTER_OPTIONS = Object.freeze([
  'all',
  'nameserver_set',
  'http_final_origin',
  'ip_address',
  'certificate',
  'tracking_identifier',
  'favicon',
  'official_asset',
] as const);
export const CASE_RELATIONSHIP_PERIOD_FILTER_OPTIONS = Object.freeze(['all', '7d', '30d', '365d'] as const);
export const CASE_RELATIONSHIP_COMPLETENESS_FILTER_OPTIONS = Object.freeze(['all', 'complete', 'partial', 'unknown'] as const);

export type CaseRelationshipTypeFilter = typeof CASE_RELATIONSHIP_TYPE_FILTER_OPTIONS[number];
export type CaseRelationshipPeriodFilter = typeof CASE_RELATIONSHIP_PERIOD_FILTER_OPTIONS[number];
export type CaseRelationshipCompletenessFilter = typeof CASE_RELATIONSHIP_COMPLETENESS_FILTER_OPTIONS[number];

export interface CaseRelationshipQuery {
  type: CaseRelationshipTypeFilter;
  source: string;
  period: CaseRelationshipPeriodFilter;
  completeness: CaseRelationshipCompletenessFilter;
  scope: string;
}

export const CASE_RELATIONSHIP_QUERY_DEFAULTS: Readonly<CaseRelationshipQuery> = Object.freeze({
  type: 'all',
  source: 'all',
  period: 'all',
  completeness: 'all',
  scope: 'all',
});

const SAFE_CASE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PROJECTION_RELATIONSHIP_TYPES = new Map([
  ['domain_uses_nameserver_set', {
    type: 'nameserver_set',
    label: 'Shared nameserver set',
    description: 'Retained observations connect these cases to the same exact normalised nameserver set. Shared DNS providers are common.',
  }],
  ['domain_reached_http_origin', {
    type: 'http_final_origin',
    label: 'Shared final website origin',
    description: 'Retained comparable deep observations connect these cases to the same normalised website origin. Redirectors, parking services, CDNs, and shared platforms are common.',
  }],
  ['domain_resolved_to_ip', {
    type: 'ip_address',
    label: 'Shared IP address',
    description: 'An analyst-retained Bulk observation connects these cases to the same normalised IP address. Shared hosting, CDNs, and managed platforms are common.',
  }],
  ['domain_presented_certificate', {
    type: 'certificate',
    label: 'Shared TLS certificate',
    description: 'An analyst-retained observation connects these cases to the same exact leaf-certificate SHA-256. Multi-domain certificates and shared infrastructure are common.',
  }],
  ['domain_exposed_tracking_identifier', {
    type: 'tracking_identifier',
    label: 'Shared tracking identifier',
    description: 'An analyst-retained observation connects these cases to the same recognised public page identifier.',
  }],
  ['domain_related_by_favicon', {
    type: 'favicon',
    label: 'Connected favicon matches',
    description: FAVICON_RELATIONSHIP_DESCRIPTION,
  }],
  ['domain_loaded_official_asset', {
    type: 'official_asset',
    label: 'Official asset host match',
    description: 'An analyst-retained observation records that these cases loaded an asset from the same configured official domain or subdomain.',
  }],
]);
const PROJECTION_FILTER_TYPES = new Set<string>(CASE_RELATIONSHIP_TYPE_FILTER_OPTIONS);
const PROJECTION_FILTER_PERIODS = new Set<string>(CASE_RELATIONSHIP_PERIOD_FILTER_OPTIONS);
const PROJECTION_FILTER_COMPLETENESS = new Set<string>(CASE_RELATIONSHIP_COMPLETENESS_FILTER_OPTIONS);
const PERIOD_MILLISECONDS = new Map([['7d', 7 * 86400000], ['30d', 30 * 86400000], ['365d', 365 * 86400000]]);

export interface CaseRelationshipMember {
  id: string;
  domain: string;
  entityId?: string;
}

export interface CaseRelationshipCampaign {
  id: string;
  label: string;
  entityId: string;
}

export interface CaseRelationshipObservation {
  id: string;
  source: string;
  store: string;
  observedAt: string;
  firstObservedAt: string;
  scanDepth: string;
  status: string;
  complete: boolean | null;
  truncated: boolean | null;
  schemaVersions: Record<string, number>;
  limitations: string[];
}

export interface CaseRelationshipGroup {
  type: string;
  label: string;
  method: string;
  value: string;
  entityId?: string;
  cases: CaseRelationshipMember[];
  description: string;
  methods?: string[];
  classifications?: string[];
  campaigns?: CaseRelationshipCampaign[];
  sources?: string[];
  scanDepths?: string[];
  firstObservedAt?: string;
  lastObservedAt?: string;
  complete?: boolean | null;
  truncated?: boolean;
  observations?: CaseRelationshipObservation[];
  omittedObservations?: number;
  lineagePaths?: InvestigationLineagePath[];
  omittedLineagePaths?: number;
  limitations?: string[];
  workspaceCaseCount?: number;
  localOccurrenceCount?: number;
  localFrequencyPercent?: number;
  commonality?: 'limited_sample' | 'focused' | 'shared' | 'widespread';
  commonalityExplanation?: string;
}

export interface CaseRelationshipScopeOption {
  value: string;
  kind: 'case' | 'campaign';
  label: string;
}

export interface CaseRelationshipSummary {
  version: number;
  groups: CaseRelationshipGroup[];
  truncated: boolean;
  limitations: string[];
  projectionVersion?: number | null;
  state?: string;
  generatedAt?: string;
  sources?: string[];
  scopeOptions?: CaseRelationshipScopeOption[];
  filterOptionsTruncated?: boolean;
}

export interface CaseRelationshipFilterOptions {
  type?: unknown;
  source?: unknown;
  period?: unknown;
  completeness?: unknown;
  scope?: unknown;
}

/** Stable, bounded DOM/view identifier for one normalized relationship group. */
export function caseRelationshipGroupId(group: Pick<CaseRelationshipGroup, 'type' | 'value' | 'entityId'>): string {
  const type = typeof group?.type === 'string'
    && group.type.length <= 80
    && !/[\x00-\x1f\x7f]/u.test(group.type)
    ? group.type.trim()
    : '';
  const value = typeof group?.value === 'string'
    && group.value.length <= MAX_RELATIONSHIP_OBSERVATION_VALUE_LENGTH
    && !/[\x00-\x1f\x7f]/u.test(group.value)
    ? group.value.trim()
    : '';
  if (!type || !value) return '';
  const identity = group.entityId === undefined ? value
    : typeof group.entityId === 'string' && /^[A-Za-z0-9:_-]{1,100}$/u.test(group.entityId) ? group.entityId : '';
  if (!identity) return '';
  return observationEnvelopeId('relationship', `${type}\u0000${identity}`).slice(0, MAX_CASE_RELATIONSHIP_GROUP_ID_LENGTH);
}

export function normalizeCaseRelationshipGroupId(value: unknown): string {
  return typeof value === 'string'
    && value.length <= MAX_CASE_RELATIONSHIP_GROUP_ID_LENGTH
    && /^relationship:[a-z0-9]+-[a-z0-9]+$/u.test(value)
    ? value
    : '';
}

interface ProjectionDefinition {
  type: string;
  label: string;
  description: string;
}

interface ProjectionEntity {
  id: string;
  type: string;
  canonical: unknown;
  label: unknown;
  properties: Record<string, unknown>;
}

interface ProjectionCaseMember extends CaseRelationshipMember {
  entityId: string;
}

interface ProjectionBucket {
  type: string;
  label: string;
  value: string;
  entityId: string;
  description: string;
  cases: Map<string, ProjectionCaseMember>;
  campaigns: Map<string, CaseRelationshipCampaign>;
  methods: Set<string>;
  classifications: Set<string>;
  observations: Map<string, CaseRelationshipObservation>;
  lineagePaths: Map<string, InvestigationLineagePath>;
  omittedLineagePaths: number;
  limitations: unknown[];
  firstObservedAt: string;
  lastObservedAt: string;
  complete: boolean | null;
  truncated: boolean;
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function safeCaseId(value: unknown): string {
  return typeof value === 'string' && SAFE_CASE_ID_RE.test(value) ? value : '';
}

function normalizedOrigin(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300 || /[\x00-\x1f\x7f]/.test(value)) return '';
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.search || parsed.hash) return '';
    return parsed.origin.toLowerCase();
  } catch {
    return '';
  }
}

function latestNormalizedSnapshot(value: unknown[], caseDomain: string): CaseEvidenceSnapshot | null {
  const evidenceHistory: CaseEvidenceSnapshot[] = [];
  for (const candidate of value) {
    const snapshot = normalizeSnapshot(candidate, { caseDomain });
    if (!snapshot) return null;
    evidenceHistory.push(snapshot);
  }
  return currentCaseEvidence({ evidenceHistory }).snapshot;
}

function addBucket(
  buckets: Map<string, Map<string, string>>,
  value: string,
  id: string,
  domain: string,
): void {
  if (!value) return;
  if (!buckets.has(value)) buckets.set(value, new Map());
  buckets.get(value)?.set(id, domain);
}

/**
 * @param {string} type
 * @param {string} label
 * @param {string} method
 * @param {string} value
 * @param {Array<{id:string,domain:string}>} cases
 * @param {string} description
 */
function group(
  type: string,
  label: string,
  method: string,
  value: string,
  cases: CaseRelationshipMember[],
  description: string,
): CaseRelationshipGroup {
  return { type, label, method, value, cases, description };
}

function withLocalCommonality(
  relationship: CaseRelationshipGroup,
  workspaceCaseCount: number,
  eligibleCaseCount: number,
  occurrenceCount: number,
): CaseRelationshipGroup {
  const safeWorkspaceCount = Math.max(0, Math.min(MAX_RELATIONSHIP_CASES, Math.trunc(workspaceCaseCount)));
  const eligible = Math.min(safeWorkspaceCount, eligibleCaseCount);
  const safeOccurrenceCount = Math.max(0, Math.min(eligible, Math.trunc(occurrenceCount)));
  const frequency = eligible
    ? Math.round((safeOccurrenceCount / eligible) * 1_000) / 10
    : 0;
  const commonality = eligible < 3
    ? 'limited_sample'
    : frequency >= 50
      ? 'widespread'
      : frequency >= 20
        ? 'shared'
        : 'focused';
  const interpretation = commonality === 'limited_sample'
    ? 'The sample is too small to characterise commonality.'
    : commonality === 'widespread'
      ? 'This is widespread among comparable cases and may reflect common infrastructure.'
      : commonality === 'shared'
        ? 'This is shared across a material part of the comparable sample.'
        : 'This is focused within the comparable sample and cannot describe wider prevalence.';
  const share = commonality === 'limited_sample' ? '' : ` (${frequency}%)`;
  const commonalityExplanation = `Observed in ${safeOccurrenceCount} of ${eligible} comparable local cases${share}. Coverage: ${eligible} of ${safeWorkspaceCount} workspace cases. ${interpretation}`;
  return {
    ...relationship,
    workspaceCaseCount: safeWorkspaceCount,
    localOccurrenceCount: safeOccurrenceCount,
    localFrequencyPercent: frequency,
    commonality,
    commonalityExplanation,
  };
}

/**
 * Builds deterministic relationships from the latest valid evidence snapshot
 * in each case. Nameserver comparison uses the bounded retained normalized set;
 * final-origin comparison requires a deep HTTP observation.
 * @param {unknown} rawCases
 */
export function buildCaseRelationships(rawCases: unknown, selectedId?: string): CaseRelationshipSummary {
  const input = Array.isArray(rawCases) ? rawCases : [];
  let truncated = input.length > MAX_RELATIONSHIP_CASES;
  const nameserverSets = new Map<string, Map<string, string>>();
  const finalOrigins = new Map<string, Map<string, string>>();
  const cases = new Map<string, { domain: string; history: unknown } | null>();
  const domainCounts = new Map<string, number>();

  // Count identities independently of coverage. An empty Case is still in the workspace.
  for (const raw of input.slice(0, MAX_RELATIONSHIP_CASES)) {
    const item = plainRecord(raw);
    if (!item) continue;
    const id = safeCaseId(item.id);
    const domain = normalizeDomain(item.domain);
    if (!id || !domain) continue;
    domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
    cases.set(id, cases.has(id) ? null : { domain, history: item.evidenceHistory });
  }

  let ambiguous = false;
  for (const [id, item] of cases) {
    if (!item || (id !== selectedId && domainCounts.get(item.domain) !== 1)) {
      ambiguous = true;
      continue;
    }
    const { domain, history } = item;
    if (!Array.isArray(history) || history.length > MAX_EVIDENCE_SNAPSHOTS_PER_CASE) {
      truncated = true;
      continue;
    }
    if (!history.length) continue;
    const snapshot = latestNormalizedSnapshot(history, domain);
    if (!snapshot) {
      ambiguous = true;
      continue;
    }

    if (snapshot.nameservers.length) {
      addBucket(nameserverSets, snapshot.nameservers.join(' · '), id, domain);
    }
    if (snapshot.scanDepth === 'deep'
      && (snapshot.httpEvidenceStatus === 'success' || snapshot.httpEvidenceStatus === 'partial')) {
      addBucket(finalOrigins, normalizedOrigin(snapshot.httpFinalOrigin), id, domain);
    }
  }

  const output: CaseRelationshipGroup[] = [];
  let nameserverCount = 0, originCount = 0;
  for (const [value, records] of nameserverSets) {
    nameserverCount += records.size;
    if (records.size < 2) continue;
    output.push(group(
      'nameserver_set',
      'Shared nameserver set',
      'Exact retained normalised set',
      value,
      [...records].map(([id, domain]) => ({ id, domain })).sort((a, b) => a.domain.localeCompare(b.domain)),
      'The latest retained evidence for these cases contains the same bounded normalised nameserver set. Shared DNS providers are common.',
    ));
  }
  for (const [value, records] of finalOrigins) {
    originCount += records.size;
    if (records.size < 2) continue;
    output.push(group(
      'http_final_origin',
      'Shared final website origin',
      'Exact normalised HTTP(S) origin',
      value,
      [...records].map(([id, domain]) => ({ id, domain })).sort((a, b) => a.domain.localeCompare(b.domain)),
      'The latest retained deep evidence for these cases ended at the same website origin. Redirectors, parking services, CDNs, and shared platforms are common.',
    ));
  }

  const order = new Map<string, number>([
    'nameserver_set',
    'http_final_origin',
    'ip_address',
    'certificate',
    'tracking_identifier',
    'favicon',
    'official_asset',
  ].map((value, index) => [value, index]));
  output.sort((left, right) => (Number(order.get(left.type)) - Number(order.get(right.type)))
    || left.value.localeCompare(right.value)
    || left.cases.map((item) => item.domain).join('|').localeCompare(right.cases.map((item) => item.domain).join('|')));
  if (output.length > MAX_CASE_RELATIONSHIP_GROUPS) truncated = true;
  const groups = output.slice(0, MAX_CASE_RELATIONSHIP_GROUPS).map((item) => {
    const occurrenceCount = item.cases.length;
    if (occurrenceCount > MAX_CASES_PER_RELATIONSHIP) truncated = true;
    return withLocalCommonality(
      { ...item, cases: item.cases.slice(0, MAX_CASES_PER_RELATIONSHIP) },
      cases.size,
      item.type === 'nameserver_set' ? nameserverCount : originCount,
      occurrenceCount,
    );
  });

  return {
    version: CASE_RELATIONSHIP_VERSION,
    groups,
    truncated: truncated || ambiguous,
    limitations: [
      'Cross-case relationships compare only the latest compact evidence already stored in this browser and make no new network requests.',
      'Shared infrastructure or destinations are investigation pivots, not proof of common ownership, coordination, intent, or maliciousness.',
      'Older evidence snapshots may contain different observations; this comparison is not a historical campaign reconstruction.',
      ...(ambiguous ? ['Some Cases had no unique latest capture or shared an identity or domain with another incident. Only a selected incident can represent a shared domain.'] : []),
    ],
  };
}

function safeProjectionText(value: unknown, maximum = 300): string {
  if (typeof value !== 'string' || value.length > maximum * 4 || /[\x00-\x1f\x7f]/.test(value)) return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maximum).trim();
}

function safeProjectionTimestamp(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64 || /[\x00-\x1f\x7f]/.test(value)) return '';
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
}

function mergeProjectionComplete(left: unknown, right: unknown): boolean | null {
  if (left === false || right === false) return false;
  if (left === true && right === true) return true;
  return null;
}

function projectionLimitations(values: unknown): string[] {
  const output: string[] = [];
  const seen = new Set<string>();
  for (const value of Array.isArray(values) ? values.slice(0, MAX_PROJECTION_LIMITATIONS * 4) : []) {
    const normalized = safeProjectionText(value, 300);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    output.push(normalized);
    if (output.length >= MAX_PROJECTION_LIMITATIONS) break;
  }
  return output;
}

function projectionSchemaVersions(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  return Object.fromEntries(INVESTIGATION_SCHEMA_VERSION_FIELDS.flatMap<[string, number]>((field) => {
    const version = record[field];
    return Number.isSafeInteger(version) && Number(version) > 0 ? [[field, Number(version)]] : [];
  }));
}

function emptyProjectionRelationships(
  state: string,
  version: number | null = null,
  limitations: unknown[] = [],
): CaseRelationshipSummary {
  return {
    version: INVESTIGATION_CASE_RELATIONSHIP_VERSION,
    projectionVersion: version,
    state,
    generatedAt: '',
    groups: [],
    sources: [],
    scopeOptions: [],
    filterOptionsTruncated: false,
    truncated: false,
    limitations: projectionLimitations([
      ...limitations,
      'Projection relationships are local investigation pivots, not proof of ownership, coordination, intent, or maliciousness.',
    ]),
  };
}

/**
 * Builds historical cross-case pivots from the current typed local projection.
 * The projection remains the evidence source; this function only groups exact
 * nameserver-set and comparable HTTP-origin relationships shared by cases.
 * @param {unknown} rawProjection
 */
export function buildInvestigationCaseRelationships(rawProjection: unknown): CaseRelationshipSummary {
  const projection = readBoundedInvestigationProjection(rawProjection);
  if (projection.state !== 'ready') {
    return emptyProjectionRelationships(projection.state, projection.version, [projection.detail]);
  }
  const lineage = buildInvestigationLineage(rawProjection);
  const projectionVersion = projection.version;

  const entities = new Map<string, ProjectionEntity>();
  for (const value of projection.entities) {
    const item = plainRecord(value);
    if (!item) continue;
    const id = safeProjectionText(item.id, 100);
    const type = safeProjectionText(item.type, 40);
    if (!id || !type || entities.has(id)) continue;
    entities.set(id, {
      id,
      type,
      canonical: item.canonical,
      label: item.label,
      properties: plainRecord(item.properties) || {},
    });
  }
  const observations = new Map<string, Record<string, unknown>>();
  const observationMemberships = new Map<string, Set<unknown>>();
  for (const value of projection.observations) {
    const item = plainRecord(value);
    if (!item) continue;
    const id = safeProjectionText(item.id, 100);
    if (id && !observations.has(id)) {
      observations.set(id, item);
      observationMemberships.set(id, new Set(Array.isArray(item.entityIds) ? item.entityIds.slice(0, MAX_PROJECTION_REFERENCES) : []));
    }
  }

  const relationships = projection.relationships
    .map(plainRecord)
    .filter((value): value is Record<string, unknown> => value !== null);
  const lineageByRelationshipId = new Map<string, InvestigationLineagePath[]>();
  for (const path of lineage.paths) {
    const relationshipId = path.steps.at(-1)?.relationshipId;
    if (!relationshipId) continue;
    if (!lineageByRelationshipId.has(relationshipId)) lineageByRelationshipId.set(relationshipId, []);
    lineageByRelationshipId.get(relationshipId)?.push(path);
  }
  const casesByDomain = new Map<string, Map<string, ProjectionCaseMember>>();
  const casesById = new Map<string, ProjectionCaseMember>();
  const campaignsByDomain = new Map<string, Map<string, CaseRelationshipCampaign>>();
  for (const relationship of relationships) {
    const fromId = safeProjectionText(relationship.from, 100);
    const toId = safeProjectionText(relationship.to, 100);
    const from = entities.get(fromId);
    const to = entities.get(toId);
    if (!from || !to) continue;
    if (relationship.type === 'case_documents_domain' && from.type === 'case' && to.type === 'domain') {
      const id = safeCaseId(from.properties?.caseId || from.canonical);
      const domain = normalizeDomain(from.properties?.domain || to.properties?.domain || to.canonical);
      if (!id || !domain) continue;
      if (!casesByDomain.has(to.id)) casesByDomain.set(to.id, new Map());
      const member = { id, domain, entityId: from.id };
      casesByDomain.get(to.id)?.set(id, member);
      casesById.set(id, member);
    }
    if (relationship.type === 'campaign_contains_domain' && from.type === 'campaign' && to.type === 'domain') {
      const id = safeCaseId(from.properties?.campaignId || from.canonical);
      const label = safeProjectionText(from.properties?.name || from.label, 100);
      if (!id || !label) continue;
      if (!campaignsByDomain.has(to.id)) campaignsByDomain.set(to.id, new Map());
      campaignsByDomain.get(to.id)?.set(id, { id, label, entityId: from.id });
    }
  }

  const buckets = new Map<string, ProjectionBucket>();
  const eligibleByType = new Map<string, Set<string>>();
  let truncated = projection.truncated || projection.relationships.length > relationships.length;
  for (const relationship of relationships) {
    const relationshipType = safeProjectionText(relationship.type, 80);
    const definition = PROJECTION_RELATIONSHIP_TYPES.get(relationshipType) as ProjectionDefinition | undefined;
    if (!definition) continue;
    const domainEntity = entities.get(safeProjectionText(relationship.from, 100));
    const targetEntity = entities.get(safeProjectionText(relationship.to, 100));
    if (!domainEntity || domainEntity.type !== 'domain' || !targetEntity) continue;
    // Case observations own an incident, not every incident sharing its parent
    // domain. The relationship seed can be an explicitly observed subdomain.
    const sourceIds = Array.isArray(relationship.sourceObservationIds) ? relationship.sourceObservationIds : [];
    const caseMap = new Map<string, ProjectionCaseMember>();
    let hasDomainSource = false;
    for (const rawId of sourceIds.slice(0, MAX_RELATIONSHIP_PROVENANCE_OBSERVATIONS * 2)) {
      const observationId = safeProjectionText(rawId, 100);
      const observation = observations.get(observationId);
      if (!observation) continue;
      const memberships = observationMemberships.get(observationId);
      if (observation.store !== 'cases') {
        if (memberships?.has(domainEntity.id) && memberships.has(targetEntity.id)) hasDomainSource = true;
        continue;
      }
      const member = casesById.get(safeCaseId(observation.recordId));
      if (member && memberships?.has(member.entityId) && memberships.has(domainEntity.id)
        && memberships.has(targetEntity.id)) caseMap.set(member.id, member);
    }
    // Independent domain-scoped sources retain their established exact-domain
    // join. An absent or inconsistent Case source never gets that fallback.
    if (hasDomainSource) {
      for (const [id, member] of casesByDomain.get(domainEntity.id) ?? []) caseMap.set(id, member);
    }
    if (!caseMap?.size) continue;
    const value = safeProjectionText(targetEntity.label || targetEntity.canonical, 300);
    if (!value) continue;
    const key = `${definition.type}\u0000${targetEntity.id}`;
    if (!buckets.has(key)) {
      buckets.set(key, {
        type: definition.type,
        label: definition.label,
        value,
        entityId: targetEntity.id,
        description: definition.description,
        cases: new Map<string, ProjectionCaseMember>(),
        campaigns: new Map<string, CaseRelationshipCampaign>(),
        methods: new Set<string>(),
        classifications: new Set<string>(),
        observations: new Map<string, CaseRelationshipObservation>(),
        lineagePaths: new Map<string, InvestigationLineagePath>(),
        omittedLineagePaths: 0,
        limitations: [],
        firstObservedAt: '',
        lastObservedAt: '',
        complete: true,
        truncated: false,
      });
    }
    const bucket = buckets.get(key);
    if (!bucket) continue;
    // Include singletons, but count an incident only once per evidence family.
    const eligible = eligibleByType.get(bucket.type) ?? new Set<string>();
    for (const [id, item] of caseMap) {
      eligible.add(id);
      bucket.cases.set(id, item);
    }
    eligibleByType.set(bucket.type, eligible);
    for (const [id, item] of (campaignsByDomain.get(domainEntity.id) || new Map())) bucket.campaigns.set(id, item);
    const method = safeProjectionText(relationship.method, 200);
    const classification = safeProjectionText(relationship.classification, 40);
    if (method) bucket.methods.add(method);
    if (classification) bucket.classifications.add(classification);
    const firstObservedAt = safeProjectionTimestamp(relationship.firstObservedAt);
    const lastObservedAt = safeProjectionTimestamp(relationship.lastObservedAt);
    if (firstObservedAt && (!bucket.firstObservedAt || firstObservedAt < bucket.firstObservedAt)) bucket.firstObservedAt = firstObservedAt;
    if (lastObservedAt && lastObservedAt > bucket.lastObservedAt) bucket.lastObservedAt = lastObservedAt;
    bucket.complete = mergeProjectionComplete(bucket.complete, relationship.complete);
    bucket.truncated ||= relationship.truncated === true || relationship.sourceObservationsTruncated === true;
    bucket.limitations.push(...(Array.isArray(relationship.limitations)
      ? relationship.limitations.slice(0, MAX_PROJECTION_LIMITATIONS * 2)
      : []));
    for (const path of lineageByRelationshipId.get(safeProjectionText(relationship.id, 100)) ?? []) {
      if (path.seed.id !== domainEntity.id || path.target.id !== targetEntity.id) continue;
      if (bucket.lineagePaths.size < MAX_RELATIONSHIP_LINEAGE_PATHS) {
        bucket.lineagePaths.set(path.id, path);
      } else {
        bucket.omittedLineagePaths += 1;
      }
    }
    const sourceObservationIds = Array.isArray(relationship.sourceObservationIds) ? relationship.sourceObservationIds : [];
    if (sourceObservationIds.length > MAX_RELATIONSHIP_PROVENANCE_OBSERVATIONS * 2) bucket.truncated = true;
    for (const rawId of sourceObservationIds.slice(0, MAX_RELATIONSHIP_PROVENANCE_OBSERVATIONS * 2)) {
      const id = safeProjectionText(rawId, 100);
      const observation = observations.get(id);
      if (!observation) {
        bucket.truncated = true;
        continue;
      }
      const observedAt = safeProjectionTimestamp(observation.observedAt);
      const source = safeProjectionText(observation.source, 40);
      const store = safeProjectionText(observation.store, 40);
      if (!observedAt || !source || !store) continue;
      bucket.observations.set(id, {
        id,
        source,
        store,
        observedAt,
        firstObservedAt: safeProjectionTimestamp(observation.firstObservedAt) || observedAt,
        scanDepth: safeProjectionText(observation.scanDepth, 20) || 'unknown',
        status: safeProjectionText(observation.status, 20) || 'partial',
        complete: typeof observation.complete === 'boolean' ? observation.complete : null,
        truncated: typeof observation.truncated === 'boolean' ? observation.truncated : null,
        schemaVersions: projectionSchemaVersions(observation.schemaVersions),
        limitations: projectionLimitations(observation.limitations),
      });
    }
  }

  const order = new Map<string, number>([
    'nameserver_set',
    'http_final_origin',
    'ip_address',
    'certificate',
    'tracking_identifier',
    'favicon',
    'official_asset',
  ].map((value, index) => [value, index]));
  const candidates = [...buckets.values()].filter((bucket) => bucket.cases.size >= 2).map((bucket) => {
    const allCases = [...bucket.cases.values()].sort((left, right) => left.domain.localeCompare(right.domain) || left.id.localeCompare(right.id));
    const allCampaigns = [...bucket.campaigns.values()].sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
    const allObservations = [...bucket.observations.values()].sort((left, right) => right.observedAt.localeCompare(left.observedAt) || left.id.localeCompare(right.id));
    const allMethods = [...bucket.methods].sort();
    const allClassifications = [...bucket.classifications].sort();
    const allLineagePaths = [...bucket.lineagePaths.values()].sort((left, right) =>
      left.seed.label.localeCompare(right.seed.label)
      || left.scopeDistance - right.scopeDistance
      || left.target.label.localeCompare(right.target.label)
      || left.id.localeCompare(right.id));
    const methods = allMethods.slice(0, MAX_RELATIONSHIP_METHODS);
    const classifications = allClassifications.slice(0, MAX_RELATIONSHIP_CLASSIFICATIONS);
    const groupTruncated = bucket.truncated
      || allCases.length > MAX_CASES_PER_RELATIONSHIP
      || allCampaigns.length > MAX_RELATIONSHIP_SCOPE_OPTIONS
      || allObservations.length > MAX_RELATIONSHIP_PROVENANCE_OBSERVATIONS
      || allMethods.length > methods.length
      || allClassifications.length > classifications.length
      || bucket.omittedLineagePaths > 0;
    if (groupTruncated) truncated = true;
    const nonPublicAddress = isNonPublicAddressRelationship(bucket.type, bucket.value);
    return withLocalCommonality({
      type: bucket.type,
      label: nonPublicAddress ? 'Shared non-public DNS answer' : bucket.label,
      method: safeProjectionText(methods.join(' / '), 400),
      methods,
      classifications,
      value: bucket.value,
      entityId: bucket.entityId,
      cases: allCases.slice(0, MAX_CASES_PER_RELATIONSHIP),
      campaigns: allCampaigns.slice(0, MAX_RELATIONSHIP_SCOPE_OPTIONS),
      description: nonPublicAddress ? NON_PUBLIC_RELATIONSHIP_LIMITATION : bucket.description,
      sources: [...new Set(allObservations.map((item) => item.source))].sort(),
      scanDepths: [...new Set(allObservations.map((item) => item.scanDepth))].sort(),
      firstObservedAt: bucket.firstObservedAt,
      lastObservedAt: bucket.lastObservedAt,
      complete: bucket.complete,
      truncated: groupTruncated,
      observations: allObservations.slice(0, MAX_RELATIONSHIP_PROVENANCE_OBSERVATIONS),
      omittedObservations: Math.max(0, allObservations.length - MAX_RELATIONSHIP_PROVENANCE_OBSERVATIONS),
      lineagePaths: allLineagePaths,
      omittedLineagePaths: bucket.omittedLineagePaths,
      limitations: projectionLimitations([...(nonPublicAddress ? [NON_PUBLIC_RELATIONSHIP_LIMITATION] : []), ...bucket.limitations]),
    }, casesById.size, eligibleByType.get(bucket.type)!.size, allCases.length);
  }).sort((left, right) => (Number(order.get(left.type)) - Number(order.get(right.type)))
    || left.value.localeCompare(right.value)
    || left.cases.map((item) => item.domain).join('|').localeCompare(right.cases.map((item) => item.domain).join('|')));

  if (candidates.length > MAX_CASE_RELATIONSHIP_GROUPS) truncated = true;
  const groups = candidates.slice(0, MAX_CASE_RELATIONSHIP_GROUPS);
  const allSourceValues: string[] = [...new Set(groups.flatMap((group) => group.sources ?? []))].sort();
  const sourceValues = allSourceValues.slice(0, MAX_RELATIONSHIP_SOURCE_OPTIONS);
  const sourceOptionsTruncated = sourceValues.length < allSourceValues.length;
  const cases = new Map(groups.flatMap((group) => group.cases.map((item) => [item.id, item])));
  const campaigns = new Map(groups.flatMap((group) => (group.campaigns ?? []).map((item) => [item.id, item])));
  const scopeOptions: CaseRelationshipScopeOption[] = [
    ...[...cases.values()].sort((left, right) => left.domain.localeCompare(right.domain)).map((item) => ({ value: `case:${item.id}`, kind: 'case' as const, label: item.domain })),
    ...[...campaigns.values()].sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id)).map((item) => ({ value: `campaign:${item.id}`, kind: 'campaign' as const, label: item.label })),
  ].slice(0, MAX_RELATIONSHIP_SCOPE_OPTIONS);
  const scopeOptionsTruncated = cases.size + campaigns.size > scopeOptions.length;
  const filterOptionsTruncated = sourceOptionsTruncated || scopeOptionsTruncated;
  return {
    version: INVESTIGATION_CASE_RELATIONSHIP_VERSION,
    projectionVersion,
    state: 'ready',
    generatedAt: safeProjectionTimestamp(projection.generatedAt),
    groups,
    sources: sourceValues,
    scopeOptions,
    filterOptionsTruncated,
    truncated,
    limitations: projectionLimitations([
      ...(Array.isArray(projection.limitations) ? projection.limitations : []),
      ...(lineage.state === 'ready' ? lineage.limitations : [lineage.limitations[0] ?? 'Discovery lineage was unavailable.']),
      ...(filterOptionsTruncated ? ['Source, case, or campaign filter options were bounded; retained relationship rows remain available in the table.'] : []),
      'Relationship groups use retained observation history. Filter by observation time and inspect provenance before treating a historical pivot as current.',
      'Commonality is calculated only across comparable cases retained in this browser workspace. It does not estimate internet-wide prevalence or attribution.',
      'Shared infrastructure or destinations are investigation pivots, not proof of common ownership, coordination, intent, or maliciousness.',
    ]),
  };
}

function projectionFilterOption(value: unknown, allowed: Set<string>, fallback = 'all'): string {
  return typeof value === 'string' && allowed.has(value) ? value : fallback;
}

/**
 * Normalizes the one shared relationship-workspace query. Source and scope
 * values are accepted only when they are present in the current bounded
 * summary, so stale transient options fall back without becoming stored state.
 */
export function normalizeCaseRelationshipQuery(
  summary: CaseRelationshipSummary,
  rawOptions: CaseRelationshipFilterOptions = {},
): CaseRelationshipQuery {
  const sourceOptions = new Set([
    'all',
    ...(Array.isArray(summary?.sources)
      ? summary.sources.slice(0, MAX_RELATIONSHIP_SOURCE_OPTIONS)
      : []),
  ]);
  const scopeOptions = new Set([
    'all',
    ...(Array.isArray(summary?.scopeOptions)
      ? summary.scopeOptions.slice(0, MAX_RELATIONSHIP_SCOPE_OPTIONS).map((item) => item.value)
      : []),
  ]);
  return {
    type: projectionFilterOption(rawOptions.type, PROJECTION_FILTER_TYPES) as CaseRelationshipTypeFilter,
    source: projectionFilterOption(rawOptions.source, sourceOptions),
    period: projectionFilterOption(rawOptions.period, PROJECTION_FILTER_PERIODS) as CaseRelationshipPeriodFilter,
    completeness: projectionFilterOption(rawOptions.completeness, PROJECTION_FILTER_COMPLETENESS) as CaseRelationshipCompletenessFilter,
    scope: projectionFilterOption(rawOptions.scope, scopeOptions),
  };
}

/** Applies shared bounded provenance filters to a projection-backed summary. */
export function filterInvestigationCaseRelationships(
  summary: CaseRelationshipSummary,
  rawOptions: CaseRelationshipFilterOptions = {},
) {
  const groups = Array.isArray(summary?.groups) ? summary.groups : [];
  const identified = groups.map((group) => ({ group, id: caseRelationshipGroupId(group) }));
  const identityCounts = new Map<string, number>();
  for (const item of identified) {
    if (item.id) identityCounts.set(item.id, (identityCounts.get(item.id) ?? 0) + 1);
  }
  // Invalid or colliding IDs are omitted from every interactive/export
  // projection. A duplicate keyed node must never select or export the wrong
  // evidence group, even if an imported summary is malformed or a hash ever
  // collides.
  const safeGroups = identified
    .filter((item) => item.id && identityCounts.get(item.id) === 1)
    .map((item) => item.group);
  const discardedRelationshipCount = groups.length - safeGroups.length;
  const { type, source, period, completeness, scope } = normalizeCaseRelationshipQuery(summary, rawOptions);
  const generatedAt = safeProjectionTimestamp(summary?.generatedAt);
  const cutoff = period === 'all' || !generatedAt ? null : Date.parse(generatedAt) - Number(PERIOD_MILLISECONDS.get(period));
  const filtered = safeGroups.filter((group) => {
    if (type !== 'all' && group.type !== type) return false;
    if (source !== 'all' && !(group.sources || []).includes(source)) return false;
    if (cutoff !== null && Date.parse(group.lastObservedAt || '') < cutoff) return false;
    if (completeness === 'complete' && !(group.complete === true && group.truncated !== true)) return false;
    if (completeness === 'partial' && !(group.complete === false || group.truncated === true)) return false;
    if (completeness === 'unknown' && !(group.complete === null && group.truncated !== true)) return false;
    if (scope.startsWith('case:') && !group.cases.some((item) => `case:${item.id}` === scope)) return false;
    if (scope.startsWith('campaign:') && !(group.campaigns || []).some((item) => `campaign:${item.id}` === scope)) return false;
    return true;
  });
  return {
    groups: filtered,
    totalRelationships: groups.length,
    matchingRelationships: filtered.length,
    discardedRelationshipCount,
    filters: { type, source, period, completeness, scope },
  };
}
