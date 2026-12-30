// Pure, bounded workspace archive composition. Existing typed store models remain the
// authority for normalization and merge semantics; this module only packages
// their portable contracts, verifies integrity, and previews conflicts.

import { buildCaseExport, enforceStoreBudget } from '../cases/case-storage-model.mts';
import { normalizeCaseBrandProfileIds } from '../cases/case-brand-profile-references.mts';
import { mergeCases } from '../cases/case-migration-model.mts';
import type { CaseRecord } from '../cases/case-model.mts';
import {
  assertBrandProfileStoreBudget,
  buildBrandProfileExport,
  conflictingBrandProfileIds,
  mergeBrandProfiles,
  normalizeBrandProfileId,
} from './brand-profile-model.mts';
import type { BrandProfile } from './brand-profile-model.mts';
import {
  assertCampaignStoreBudget,
  buildCampaignExport,
  mergeCampaigns,
} from './campaign-model.mts';
import { ArtifactIntegrityError } from '../evidence/artifact-integrity.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { assertWorkspaceInputGraph } from './hostile-input.mts';
import {
  assertWatchlistStoreBudget,
  buildWatchlistExport,
  mergeWatchlistStores,
} from './watchlist-store.mts';
import {
  assertShortlistStoreBudget,
  buildShortlistExport,
  mergeShortlistStores,
} from './shortlist-model.mts';
import {
  assertDetectionRuleStoreBudget,
  buildDetectionRuleExport,
  mergeDetectionRules,
} from './detection-rule-model.mts';
import {
  buildRelationshipObservationExport,
  mergeRelationshipObservations,
  normalizeRelationshipObservationStore,
} from './relationship-observation-model.mts';
import {
  buildBulkSessionExport,
  enforceBulkSessionStoreBudget,
  mergeBulkSessions,
} from './bulk-session-model.mts';
import { buildWebsiteSnapshotExport, mergeWebsiteSnapshots } from './website-snapshot-store.mts';
import {
  buildInvestigationTemplateExport,
  mergeInvestigationTemplates,
} from './investigation-template-model.mts';
import {
  buildBulkReviewExport,
  mergeBulkReviewStores,
} from './bulk-review-model.mts';
import {
  buildAnalystReviewStateExport,
  emptyAnalystReviewStateStore,
  mayDecideForBrand,
  mergeAnalystReviewStateStores,
} from '../monitoring/analyst-review-state-store.mts';
import {
  isSupportedWorkspaceArchiveVersion,
  MAX_WORKSPACE_ARCHIVE_BYTES,
  MAX_WORKSPACE_ARCHIVE_SECTION_BYTES,
  MAX_WORKSPACE_ARCHIVE_SECTIONS,
  serialiseWorkspaceArchiveSection,
  SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS,
  WORKSPACE_ARCHIVE_CASE_SECTION,
  WORKSPACE_ARCHIVE_SCHEMA,
  WORKSPACE_ARCHIVE_SECTION_IDS,
  PUBLIC_WORKSPACE_ARCHIVE_SECTION_IDS,
  PUBLIC_WORKSPACE_ARCHIVE_VERSION,
  WORKSPACE_ARCHIVE_VERSION,
  WORKSPACE_SETTINGS_COMPATIBILITY,
  WORKSPACE_SETTINGS_SCHEMA,
  WORKSPACE_SETTINGS_VERSION,
} from '../contracts/case-portability.mts';
import { ANALYST_REVIEW_STATE_COMPATIBILITY } from '../contracts/analyst-review-state.mts';
import { MAX_PROFILES, WORKSPACE_PORTABILITY_ARCHIVE_SECTION_REFERENCES } from '../contracts/workspace-portability.mts';
import { CASE_VIEWS_COMPATIBILITY } from '../contracts/case-views.mts';
import { emptyCaseViewsStore, mergeCaseViews, normalizeCaseViewsStore } from './case-views.mts';

export {
  isSupportedWorkspaceArchiveVersion,
  MAX_WORKSPACE_ARCHIVE_BYTES,
  MAX_WORKSPACE_ARCHIVE_SECTION_BYTES,
  MAX_WORKSPACE_ARCHIVE_SECTIONS,
  SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS,
  WORKSPACE_ARCHIVE_CASE_SECTION,
  WORKSPACE_ARCHIVE_SCHEMA,
  WORKSPACE_ARCHIVE_SECTION_IDS,
  PUBLIC_WORKSPACE_ARCHIVE_SECTION_IDS,
  PUBLIC_WORKSPACE_ARCHIVE_VERSION,
  WORKSPACE_ARCHIVE_VERSION,
  WORKSPACE_SETTINGS_SCHEMA,
  WORKSPACE_SETTINGS_VERSION,
};

export type WorkspaceArchiveSectionId = typeof WORKSPACE_ARCHIVE_SECTION_IDS[number];
export type WorkspaceArchiveSectionStatus = 'ready' | 'unsupported';
export type WorkspaceArchivePreviewStatus = WorkspaceArchiveSectionStatus | 'blocked';
export type WorkspaceTheme = 'dark' | 'light' | 'system';
type UnknownRecord = Record<string, unknown>;

export interface WorkspaceArchiveOptions {
  generatedAt?: unknown;
  selectedSectionIds?: readonly string[];
  cryptoProvider?: {
    subtle?: {
      digest?: (algorithm: AlgorithmIdentifier, data: BufferSource) => Promise<ArrayBuffer>;
    };
  };
}

export interface WorkspaceArchiveManifestEntry {
  id: string;
  schema: string | null;
  version: number;
  recordCount: number;
  bytes: number;
  checksum: string;
}

export interface WorkspaceArchiveManifest {
  sectionCount: number;
  totalRecords: number;
  sections: WorkspaceArchiveManifestEntry[];
}

export interface WorkspaceSettings {
  activeProfileId: string;
  theme: WorkspaceTheme;
}

export interface WorkspaceSettingsDocument {
  schema: typeof WORKSPACE_SETTINGS_SCHEMA;
  version: typeof WORKSPACE_SETTINGS_VERSION;
  activeProfileId: string;
  theme: WorkspaceTheme;
}

export interface WorkspaceArchiveSectionMap {
  cases: ReturnType<typeof buildCaseExport>;
  campaigns: ReturnType<typeof buildCampaignExport>;
  brandProfiles: ReturnType<typeof buildBrandProfileExport>;
  watchlists: ReturnType<typeof buildWatchlistExport>;
  shortlist: ReturnType<typeof buildShortlistExport>;
  detectionRules: ReturnType<typeof buildDetectionRuleExport>;
  relationshipObservations: ReturnType<typeof buildRelationshipObservationExport>;
  bulkSessions: ReturnType<typeof buildBulkSessionExport>;
  websiteSnapshots: ReturnType<typeof buildWebsiteSnapshotExport>;
  investigationTemplates: ReturnType<typeof buildInvestigationTemplateExport>;
  bulkReview: ReturnType<typeof buildBulkReviewExport>;
  analystReviewState: ReturnType<typeof buildAnalystReviewStateExport>;
  caseViews: ReturnType<typeof normalizeCaseViewsStore>;
  settings: WorkspaceSettingsDocument;
}

export interface WorkspaceArchiveDocument<Sections = WorkspaceArchiveSectionMap> {
  schema: typeof WORKSPACE_ARCHIVE_SCHEMA;
  version: typeof WORKSPACE_ARCHIVE_VERSION;
  generatedAt: string;
  manifest: WorkspaceArchiveManifest;
  sections: Sections;
  limitations: string[];
}

/** A section exactly as an earlier version saved it. Its own version names the format, so that version can read it again. */
export type SavedWorkspaceArchiveSection = Readonly<{ schema?: string; version: number } & Record<string, unknown>>;
export type SavedWorkspaceArchiveSections = Readonly<Partial<Record<WorkspaceArchiveSectionId, SavedWorkspaceArchiveSection>>>;

export interface WorkspaceArchiveSection extends WorkspaceArchiveManifestEntry {
  label: string;
  status: WorkspaceArchiveSectionStatus;
  reason: string;
  data: unknown;
}

export interface WorkspaceArchivePreviewSection extends Omit<WorkspaceArchiveSection, 'status'> {
  status: WorkspaceArchivePreviewStatus;
  added: number;
  updated: number;
  skipped: number;
  pruned?: number;
  brandProfileReferencesOmitted?: number;
  authoredHistoryOmitted?: number;
  actionsOmitted?: number;
  branchesOmitted?: number;
  campaignDomainsOmitted?: number;
  rulesKept?: number;
  evidenceHistoryOmitted?: number;
  selected: boolean;
  normalizedSettings?: WorkspaceSettings | null;
}

interface NormalizedWorkspaceInput {
  cases: CaseRecord[];
  campaigns: unknown[];
  brandProfiles: BrandProfile[];
  archivedBrandProfiles?: unknown;
  watchlists: UnknownRecord;
  shortlist: unknown[];
  detectionRules: unknown[];
  relationshipObservations: unknown[];
  bulkSessions: unknown[];
  websiteSnapshots: unknown[];
  investigationTemplates: unknown[];
  bulkReview: unknown;
  analystReviewState: unknown;
  caseViews: unknown;
  settings: UnknownRecord;
}

interface WorkspaceMergeResult {
  added: number;
  updated: number;
  skipped: number;
  pruned?: number;
  brandProfileReferencesOmitted?: number;
  authoredHistoryOmitted?: number;
  actionsOmitted?: number;
  branchesOmitted?: number;
  campaignDomainsOmitted?: number;
  rulesKept?: number;
  evidenceHistoryOmitted?: number;
  profiles?: BrandProfile[];
  settings?: WorkspaceSettings;
  reason?: string;
}

interface WorkspaceSectionDefinition {
  id: WorkspaceArchiveSectionId;
  label: string;
  schema: string | null;
  version: number;
  supportedVersions?: readonly number[];
  count: (data: unknown) => number;
  merge: ((local: NormalizedWorkspaceInput, data: unknown, now: string | null) => WorkspaceMergeResult & { document: unknown }) | null;
}

const CONTROL_RE = /[\x00-\x1f\x7f]/;
const CHECKSUM_RE = /^sha256:[a-f0-9]{64}$/;
const WORKSPACE_ARCHIVE_ROOT_KEYS = Object.freeze(['schema', 'version', 'generatedAt', 'manifest', 'sections', 'limitations']);
const WORKSPACE_ARCHIVE_MANIFEST_KEYS = Object.freeze(['sectionCount', 'totalRecords', 'sections']);
const WORKSPACE_ARCHIVE_MANIFEST_ENTRY_KEYS = Object.freeze(['id', 'schema', 'version', 'recordCount', 'bytes', 'checksum']);

function record(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : null;
}

function assertExactKeys(value: UnknownRecord, expected: readonly string[], label: string): void {
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) {
    throw new Error(`The workspace archive ${label} contains missing or undeclared fields.`);
  }
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function serialize(value: unknown, message = 'The workspace archive contains data that cannot be serialised.'): string {
  try {
    return serialiseWorkspaceArchiveSection(value);
  } catch {
    throw new Error(message);
  }
}

function clone<T>(value: T): T {
  return JSON.parse(serialize(value)) as T;
}

function timestamp(value: unknown, fallback: string | null = null): string | null {
  const explicit = normalizeExplicitIsoTimestamp(value);
  if (explicit) return explicit;
  return fallback;
}

function boundedText(value: unknown, maximum = 300): string {
  if (typeof value !== 'string' || value.length > maximum * 4 || CONTROL_RE.test(value)) return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maximum).trim();
}

function normalizeTheme(value: unknown): WorkspaceTheme {
  return value === 'dark' || value === 'light' ? value : 'system';
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  const item = record(value);
  if (!item) return value;
  return Object.fromEntries(Object.keys(item).sort().map((key) => [key, canonicalize(item[key])]));
}

function canonicalString(value: unknown): string {
  try {
    return JSON.stringify(canonicalize(value));
  } catch {
    throw new Error('A workspace archive section could not be canonicalised safely.');
  }
}

async function checksum(value: unknown, cryptoProvider: WorkspaceArchiveOptions['cryptoProvider'] = globalThis.crypto): Promise<string> {
  if (!cryptoProvider?.subtle?.digest) {
    throw new Error('Workspace archive checksums are unavailable in this browser.');
  }
  const digest = await cryptoProvider.subtle.digest('SHA-256', new TextEncoder().encode(canonicalString(value)));
  return `sha256:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function settingsDocument(input: NormalizedWorkspaceInput): WorkspaceSettingsDocument {
  const profiles = Array.isArray(input.brandProfiles) ? input.brandProfiles : [];
  const requestedProfileId = normalizeBrandProfileId(input.settings?.activeProfileId) || '';
  const activeProfileId = profiles.some((profile) => profile?.id === requestedProfileId)
    ? requestedProfileId
    : '';
  return {
    schema: WORKSPACE_SETTINGS_SCHEMA,
    version: WORKSPACE_SETTINGS_VERSION,
    activeProfileId,
    theme: normalizeTheme(input.settings?.theme),
  };
}

function workspaceArchiveSections(
  input: NormalizedWorkspaceInput,
  now: string,
): WorkspaceArchiveSectionMap {
  return {
    cases: buildCaseExport(input.cases, now),
    campaigns: buildCampaignExport(input.campaigns, now),
    brandProfiles: buildBrandProfileExport(input.brandProfiles, now),
    watchlists: buildWatchlistExport(input.watchlists, now),
    shortlist: buildShortlistExport(input.shortlist, now),
    detectionRules: buildDetectionRuleExport(input.detectionRules, now),
    relationshipObservations: buildRelationshipObservationExport(input.relationshipObservations, now),
    bulkSessions: buildBulkSessionExport(input.bulkSessions, now),
    websiteSnapshots: buildWebsiteSnapshotExport(input.websiteSnapshots, now),
    investigationTemplates: buildInvestigationTemplateExport(input.investigationTemplates, now),
    bulkReview: buildBulkReviewExport(input.bulkReview),
    analystReviewState: buildAnalystReviewStateExport(input.analystReviewState),
    caseViews: normalizeCaseViewsStore(input.caseViews),
    settings: settingsDocument(input),
  };
}

function arrayCount(data: unknown, key: string): number {
  const value = record(data);
  return value && Array.isArray(value[key]) ? value[key].length : 0;
}

function objectCount(data: unknown, key: string): number {
  const value = record(data);
  const nested = value ? record(value[key]) : null;
  return nested ? Object.keys(nested).length : 0;
}

function sectionContract(sectionId: string): Readonly<{
  id: WorkspaceArchiveSectionId;
  schema: string;
  version: number;
  supportedVersions: readonly number[];
}> {
  const reference = WORKSPACE_PORTABILITY_ARCHIVE_SECTION_REFERENCES.find((entry) => entry.sectionId === sectionId);
  if (!reference) throw new TypeError(`Workspace archive section ${sectionId} has no canonical contract reference.`);
  return Object.freeze({
    id: reference.sectionId as WorkspaceArchiveSectionId,
    schema: reference.schema,
    version: reference.version,
    supportedVersions: reference.supportedVersions,
  });
}

function compatibilitySchema(descriptor: Readonly<{ id: string; schema: string | null }>): string {
  if (!descriptor.schema) throw new TypeError(`Workspace compatibility ${descriptor.id} must name a schema.`);
  return descriptor.schema;
}

export type OmittedBrandIdentities = readonly Readonly<Pick<BrandProfile, 'id' | 'name'>>[];

/** Identity checks include Brands left out of a record selection. They are never part of the mergeable profile data. */
export function archivedBrandProfiles(sections: readonly Pick<WorkspaceArchivePreviewSection, 'id' | 'data' | 'status'>[],
  omitted: OmittedBrandIdentities = []): unknown {
  const section = sections.find(item => item.id === 'brandProfiles');
  if (!section) return undefined;
  const profiles = record(section.data)?.profiles;
  if (section.status === 'unsupported' || !Array.isArray(profiles)) return null;
  if (!omitted.length) return section.data;
  if (profiles.length + omitted.length > MAX_PROFILES) throw new Error('Too many Brand identities for this selection.');
  return { profiles: [...profiles, ...omitted] };
}

/** These records refer to a Brand by ID alone, so an ID they share with a saved Brand must be shown to name the same one. */
function assertSameBrands(local: NormalizedWorkspaceInput, refersTo: (ids: ReadonlySet<string>) => boolean, label: string, collision: string): void {
  const unconfirmed = conflictingBrandProfileIds(local.brandProfiles, local.archivedBrandProfiles);
  if (!unconfirmed.size || !refersTo(unconfirmed)) return;
  throw new TypeError(`${label} were not selected because ${local.archivedBrandProfiles === null
    ? 'this version cannot read the Brand Profiles in this backup, so a Brand they refer to may not be the saved Brand with the same identifier. Update the app and review the backup again.'
    : collision}`);
}

const SECTION_DEFINITIONS: readonly WorkspaceSectionDefinition[] = [
  {
    id: WORKSPACE_ARCHIVE_CASE_SECTION.id,
    label: 'Cases',
    schema: WORKSPACE_ARCHIVE_CASE_SECTION.schema,
    version: WORKSPACE_ARCHIVE_CASE_SECTION.currentVersion,
    supportedVersions: WORKSPACE_ARCHIVE_CASE_SECTION.supportedVersions,
    count: (data) => arrayCount(data, 'cases'),
    merge: (local, data) => {
      const cases = record(data)?.cases;
      assertSameBrands(local, ids => Array.isArray(cases) && cases.some(item => normalizeCaseBrandProfileIds(record(item)?.brandProfileIds).some(id => ids.has(id))),
        'Cases', 'a Brand Profile identifier collision must be resolved before their opaque references can be imported safely.');
      const result = mergeCases(local.cases, data);
      const bounded = enforceStoreBudget(result.cases);
      return { ...result, document: bounded.cases, pruned: bounded.pruned };
    },
  },
  {
    ...sectionContract('campaigns'), label: 'Campaigns',
    count: (data) => arrayCount(data, 'campaigns'),
    merge: (local, data) => {
      const result = mergeCampaigns(local.campaigns, data);
      return { ...result, document: assertCampaignStoreBudget(result.campaigns).campaigns };
    },
  },
  {
    ...sectionContract('brandProfiles'), label: 'Brand profiles',
    count: (data) => arrayCount(data, 'profiles'),
    merge: (local, data, now) => {
      const result = mergeBrandProfiles(local.brandProfiles, data, { nowIso: now });
      const profiles = assertBrandProfileStoreBudget(result.profiles).profiles;
      return { ...result, profiles, document: profiles };
    },
  },
  {
    ...sectionContract('watchlists'), label: 'Watchlists',
    count: (data) => objectCount(data, 'watchlists'),
    merge: (local, data) => {
      const conflicts = conflictingBrandProfileIds(local.brandProfiles, local.archivedBrandProfiles);
      const result = mergeWatchlistStores(local.watchlists, data, conflicts);
      return { ...result, document: assertWatchlistStoreBudget(result.watchlists).watchlists };
    },
  },
  {
    ...sectionContract('shortlist'), label: 'Shortlist',
    count: (data) => arrayCount(data, 'entries'),
    merge: (local, data) => {
      const result = mergeShortlistStores(local.shortlist, data);
      return { ...result, document: assertShortlistStoreBudget(result.entries).entries };
    },
  },
  {
    ...sectionContract('detectionRules'), label: 'Detection rules',
    count: (data) => arrayCount(data, 'rules'),
    merge: (local, data) => {
      const result = mergeDetectionRules(local.detectionRules, data);
      return { ...result, document: assertDetectionRuleStoreBudget(result.rules).rules };
    },
  },
  {
    ...sectionContract('relationshipObservations'),
    label: 'Retained relationship observations',
    count: (data) => arrayCount(data, 'observations'),
    merge: (local, data) => {
      const result = mergeRelationshipObservations(local.relationshipObservations, data);
      if (result.pruned) {
        const retained = new Set(result.observations.map(observation => observation.id));
        if (normalizeRelationshipObservationStore(local.relationshipObservations).observations.some(observation => !retained.has(observation.id))) {
          throw new Error('This merge would remove saved relationship groups. Export and free space or deselect this section.');
        }
      }
      return { ...result, document: result.observations };
    },
  },
  {
    ...sectionContract('bulkSessions'),
    label: 'Saved Bulk sessions',
    count: (data) => arrayCount(data, 'sessions'),
    merge: (local, data) => {
      const result = mergeBulkSessions(local.bulkSessions, data);
      const bounded = enforceBulkSessionStoreBudget(result.sessions);
      return { ...result, document: bounded.store.sessions };
    },
  },
  {
    ...sectionContract('websiteSnapshots'),
    label: 'Website profile snapshots',
    count: (data) => arrayCount(data, 'snapshots'),
    merge: (local, data) => {
      const result = mergeWebsiteSnapshots(local.websiteSnapshots, data);
      return { ...result, document: result.snapshots };
    },
  },
  {
    ...sectionContract('investigationTemplates'),
    label: 'Investigation templates',
    count: (data) => arrayCount(data, 'templates'),
    merge: (local, data) => {
      const result = mergeInvestigationTemplates(local.investigationTemplates, data);
      return { ...result, document: result.templates };
    },
  },
  {
    ...sectionContract('bulkReview'),
    label: 'Bulk saved views and review queue',
    count: (data) => arrayCount(data, 'presets') + arrayCount(data, 'rows'),
    merge: (local, data) => {
      const result = mergeBulkReviewStores(local.bulkReview, data);
      return { ...result, document: result.store };
    },
  },
  {
    id: 'analystReviewState',
    label: 'Analyst Review Item lifecycle',
    schema: compatibilitySchema(ANALYST_REVIEW_STATE_COMPATIBILITY),
    version: ANALYST_REVIEW_STATE_COMPATIBILITY.currentVersion,
    supportedVersions: ANALYST_REVIEW_STATE_COMPATIBILITY.supportedVersions,
    count: (data) => arrayCount(data, 'records'),
    merge: (local, data) => {
      const result = mergeAnalystReviewStateStores(local.analystReviewState, data);
      assertSameBrands(local, () => mayDecideForBrand(data),
        'Review decisions', 'some may be about a Brand whose identifier names a different saved Brand. Resolve the Brand Profile identifier collision first.');
      return { ...result, document: result.store };
    },
  },
  {
    id: 'caseViews', label: 'Saved Case views', schema: compatibilitySchema(CASE_VIEWS_COMPATIBILITY),
    version: CASE_VIEWS_COMPATIBILITY.currentVersion, supportedVersions: CASE_VIEWS_COMPATIBILITY.supportedVersions,
    count: (data) => arrayCount(data, 'views'),
    merge: (local, data) => {
      const result = mergeCaseViews(local.caseViews, data);
      return { ...result, document: result.store };
    },
  },
  {
    id: 'settings', label: 'Workspace settings', schema: compatibilitySchema(WORKSPACE_SETTINGS_COMPATIBILITY),
    version: WORKSPACE_SETTINGS_COMPATIBILITY.currentVersion,
    supportedVersions: WORKSPACE_SETTINGS_COMPATIBILITY.supportedVersions,
    count: () => 1,
    merge: null,
  },
] as const;

const DEFINITION_BY_ID = new Map<string, WorkspaceSectionDefinition>(
  SECTION_DEFINITIONS.map((definition) => [definition.id, definition]),
);

/** Apply previously verified data sections through the same owners as preview. */
export function mergeReadyWorkspaceArchiveData(
  localInput: unknown,
  sections: readonly Pick<WorkspaceArchivePreviewSection, 'id' | 'data' | 'status'>[],
  generatedAt: string | null,
  archivedBrands: unknown = archivedBrandProfiles(sections),
): readonly Readonly<WorkspaceMergeResult & { id: string; document: unknown }>[] {
  if (sections.length > MAX_WORKSPACE_ARCHIVE_SECTIONS || new Set(sections.map(section => section.id)).size !== sections.length) {
    throw new Error('Workspace data sections exceed their count or contain duplicate identities.');
  }
  const local = normalizedInput(localInput);
  local.archivedBrandProfiles = archivedBrands;
  return sections.map(section => {
    const definition = DEFINITION_BY_ID.get(section.id);
    if (section.status !== 'ready' || !definition?.merge) throw new Error('Only verified, supported workspace data sections can be merged.');
    return { ...definition.merge(local, section.data, generatedAt), id: section.id };
  });
}
const SECTION_ORDER = new Map<string, number>(WORKSPACE_ARCHIVE_SECTION_IDS.map((id, index) => [id, index]));

function canonicalSectionOrder(left: { id: string }, right: { id: string }): number {
  const leftIndex = SECTION_ORDER.get(left.id) ?? Number.MAX_SAFE_INTEGER;
  const rightIndex = SECTION_ORDER.get(right.id) ?? Number.MAX_SAFE_INTEGER;
  return leftIndex - rightIndex;
}

function normalizedInput(input: unknown): NormalizedWorkspaceInput {
  const value = record(input) || {};
  return {
    cases: Array.isArray(value.cases) ? value.cases as CaseRecord[] : [],
    campaigns: Array.isArray(value.campaigns) ? value.campaigns : [],
    brandProfiles: Array.isArray(value.brandProfiles) ? value.brandProfiles as BrandProfile[] : [],
    watchlists: record(value.watchlists) || {},
    shortlist: Array.isArray(value.shortlist) ? value.shortlist : [],
    detectionRules: Array.isArray(value.detectionRules) ? value.detectionRules : [],
    relationshipObservations: Array.isArray(value.relationshipObservations) ? value.relationshipObservations : [],
    bulkSessions: Array.isArray(value.bulkSessions) ? value.bulkSessions : [],
    websiteSnapshots: Array.isArray(value.websiteSnapshots) ? value.websiteSnapshots : [],
    investigationTemplates: Array.isArray(value.investigationTemplates) ? value.investigationTemplates : [],
    bulkReview: record(value.bulkReview) || {},
    analystReviewState: record(value.analystReviewState) || emptyAnalystReviewStateStore(),
    caseViews: value.caseViews ?? emptyCaseViewsStore(),
    settings: record(value.settings) || {},
  };
}

function ensureArchiveBudget(value: unknown): { serialized: string; bytes: number } {
  const serialized = serialize(value);
  const bytes = byteLength(serialized);
  if (bytes > MAX_WORKSPACE_ARCHIVE_BYTES) {
    throw new Error(`Workspace archives are limited to ${MAX_WORKSPACE_ARCHIVE_BYTES / 1024 / 1024} MiB. Export smaller collections separately before trying again.`);
  }
  return { serialized, bytes };
}

/** Build one deterministic, unencrypted archive from normalized local stores. */
export async function buildWorkspaceArchive(input: unknown, options: WorkspaceArchiveOptions = {}): Promise<WorkspaceArchiveDocument> {
  const now = generationTime(options);
  return packSections(workspaceArchiveSections(normalizedInput(input), now), {}, now, options);
}

/**
 * The same archive, with some sections kept as an earlier version saved them. Those are never written again in the current
 * format, so that version can still open them. Every other section comes from `input`.
 */
export async function buildSavedWorkspaceArchive(input: unknown, saved: SavedWorkspaceArchiveSections, options: WorkspaceArchiveOptions = {},
): Promise<WorkspaceArchiveDocument<Readonly<Record<WorkspaceArchiveSectionId, unknown>>>> {
  const now = generationTime(options), versions: Partial<Record<WorkspaceArchiveSectionId, number>> = {};
  for (const definition of SECTION_DEFINITIONS) {
    const section = saved[definition.id];
    if (!section) continue;
    // Ordinary Case exports have no schema field; their manifest declares null.
    if ((Object.hasOwn(section, 'schema') ? section.schema : null) !== definition.schema
      || !(definition.supportedVersions ?? [definition.version]).includes(section.version)) {
      throw new Error(`${definition.label} are saved in a format that this backup cannot keep.`);
    }
    versions[definition.id] = section.version;
  }
  return packSections({ ...workspaceArchiveSections(normalizedInput(input), now), ...saved }, versions, now, options);
}

function generationTime(options: WorkspaceArchiveOptions): string {
  const now = timestamp(options.generatedAt ?? new Date().toISOString());
  if (!now) throw new Error('Workspace archive generation time must use an explicit timezone.');
  return now;
}

async function packSections<Sections extends Readonly<Record<WorkspaceArchiveSectionId, unknown>>>(
  sections: Sections, versions: Readonly<Partial<Record<WorkspaceArchiveSectionId, number>>>, now: string, options: WorkspaceArchiveOptions,
): Promise<WorkspaceArchiveDocument<Sections>> {
  const manifestSections: WorkspaceArchiveManifestEntry[] = [];
  let totalRecords = 0;

  for (const definition of SECTION_DEFINITIONS) {
    const data = sections[definition.id];
    const sectionBytes = byteLength(serialize(data));
    if (sectionBytes > MAX_WORKSPACE_ARCHIVE_SECTION_BYTES) {
      throw new Error(`${definition.label} exceeds the ${MAX_WORKSPACE_ARCHIVE_SECTION_BYTES / 1024 / 1024} MiB workspace archive section limit.`);
    }
    const recordCount = definition.count(data);
    manifestSections.push({
      id: definition.id,
      schema: definition.schema,
      version: versions[definition.id] ?? definition.version,
      recordCount,
      bytes: sectionBytes,
      checksum: await checksum(data, options.cryptoProvider),
    });
    totalRecords += recordCount;
  }

  const archive: WorkspaceArchiveDocument<Sections> = {
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: WORKSPACE_ARCHIVE_VERSION,
    generatedAt: now,
    manifest: {
      sectionCount: manifestSections.length,
      totalRecords,
      sections: manifestSections,
    },
    sections,
    limitations: [
      'This archive contains only the bounded browser-local workspace sections listed in its manifest.',
      'It excludes login sessions, passwords, API credentials, hosted-monitor encryption keys, raw upstream payloads, tab state, and unrelated browser storage.',
      'Import is a reviewed non-destructive merge. Existing records can be updated according to their section-specific versioned merge rules but are not deleted by absence from the archive.',
    ],
  };
  ensureArchiveBudget(archive);
  return archive;
}

function manifestEntry(raw: unknown): WorkspaceArchiveManifestEntry | null {
  const value = record(raw);
  if (!value) return null;
  const id = boundedText(value.id, 40);
  const schema = value.schema === null ? null : boundedText(value.schema, 100);
  const version = typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0 && value.version <= 1000 ? value.version : null;
  const recordCount = typeof value.recordCount === 'number' && Number.isSafeInteger(value.recordCount) && value.recordCount >= 0 && value.recordCount <= 10000 ? value.recordCount : null;
  const bytes = typeof value.bytes === 'number' && Number.isSafeInteger(value.bytes) && value.bytes >= 0 && value.bytes <= MAX_WORKSPACE_ARCHIVE_SECTION_BYTES ? value.bytes : null;
  const checksumValue = typeof value.checksum === 'string' && CHECKSUM_RE.test(value.checksum) ? value.checksum : null;
  return id && version !== null && recordCount !== null && bytes !== null && checksumValue
    ? { id, schema, version, recordCount, bytes, checksum: checksumValue }
    : null;
}

/** Validate structure, section byte counts, and checksums without applying data. */
export async function readWorkspaceArchive(raw: unknown, options: WorkspaceArchiveOptions = {}) {
  assertWorkspaceInputGraph(raw, 'Workspace archive', { maximumBytes: MAX_WORKSPACE_ARCHIVE_BYTES });
  // Snapshot before the first asynchronous digest: caller-owned data must not
  // change between its checksum, contract checks and eventual import preview.
  const { serialized, bytes } = ensureArchiveBudget(raw);
  const value = record(JSON.parse(serialized));
  if (!value || value.schema !== WORKSPACE_ARCHIVE_SCHEMA) {
    throw new Error('This file is not a WHOISleuth workspace archive.');
  }
  if (!isSupportedWorkspaceArchiveVersion(value.version)) {
    if (typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version < WORKSPACE_ARCHIVE_VERSION) {
      throw new Error(`Workspace archive schema ${value.version} is retired. Export it as schema ${WORKSPACE_ARCHIVE_VERSION} with the last broad-reader release before importing; no data was changed.`);
    }
    if (typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > WORKSPACE_ARCHIVE_VERSION) {
      throw new Error(`Workspace archive schema ${value.version} is newer than the supported schema ${WORKSPACE_ARCHIVE_VERSION}; no data was changed.`);
    }
    throw new Error(`Expected a well-formed workspace archive using schema ${WORKSPACE_ARCHIVE_VERSION}; no data was changed.`);
  }
  const sourceVersion = value.version;
  const expectedSectionIds: readonly string[] = sourceVersion === PUBLIC_WORKSPACE_ARCHIVE_VERSION
    ? PUBLIC_WORKSPACE_ARCHIVE_SECTION_IDS
    : sourceVersion < 9 ? WORKSPACE_ARCHIVE_SECTION_IDS.filter(id => id !== 'caseViews') : WORKSPACE_ARCHIVE_SECTION_IDS;
  const generatedAt = timestamp(value.generatedAt);
  if (!generatedAt) throw new Error('The workspace archive generation time is invalid.');
  assertExactKeys(value, WORKSPACE_ARCHIVE_ROOT_KEYS, `version ${sourceVersion} envelope`);
  const manifest = record(value.manifest);
  const sectionValues = record(value.sections);
  if (!manifest || !sectionValues || !Array.isArray(manifest.sections)) {
    throw new Error('The workspace archive manifest is missing or malformed.');
  }
  assertExactKeys(manifest, WORKSPACE_ARCHIVE_MANIFEST_KEYS, 'manifest');
  if (manifest.sections.length > MAX_WORKSPACE_ARCHIVE_SECTIONS) {
    throw new Error(`Workspace archives are limited to ${MAX_WORKSPACE_ARCHIVE_SECTIONS} sections.`);
  }

  const seen = new Set<string>();
  const sections: WorkspaceArchiveSection[] = [];
  let totalRecords = 0;
  for (const rawEntry of manifest.sections) {
    const rawEntryRecord = record(rawEntry);
    if (!rawEntryRecord) throw new Error('The workspace archive manifest contains a malformed section entry.');
    assertExactKeys(rawEntryRecord, WORKSPACE_ARCHIVE_MANIFEST_ENTRY_KEYS, 'manifest section entry');
    const entry = manifestEntry(rawEntry);
    if (!entry || seen.has(entry.id) || !Object.prototype.hasOwnProperty.call(sectionValues, entry.id)) {
      throw new Error('The workspace archive manifest contains an invalid, duplicate, or missing section.');
    }
    seen.add(entry.id);
    const data = sectionValues[entry.id];
    const actualBytes = byteLength(serialize(data));
    if (actualBytes !== entry.bytes) throw new Error(`${entry.id} failed its archive byte-count check.`);
    if (await checksum(data, options.cryptoProvider) !== entry.checksum) {
      throw new ArtifactIntegrityError(`${entry.id} failed its archive checksum check.`);
    }
    const embedded = record(data);
    const embeddedVersion = embedded?.version;
    const embeddedSchema = embedded && Object.prototype.hasOwnProperty.call(embedded, 'schema')
      ? embedded.schema
      : null;
    if (
      !embedded
      || typeof embeddedVersion !== 'number'
      || !Number.isSafeInteger(embeddedVersion)
      || embeddedVersion < 1
      || embeddedVersion > 1000
      || (embeddedSchema !== null && typeof embeddedSchema !== 'string')
      || embeddedVersion !== entry.version
      || embeddedSchema !== entry.schema
    ) {
      throw new Error(`${entry.id} section contract does not match its archive manifest.`);
    }
    const definition = DEFINITION_BY_ID.get(entry.id);
    let status: WorkspaceArchiveSectionStatus = 'ready';
    let reason = '';
    if (!definition) {
      status = 'unsupported';
      reason = 'This app does not recognise the archive section.';
    } else if (!(definition.supportedVersions ?? [definition.version]).includes(entry.version) || entry.schema !== definition.schema) {
      status = 'unsupported';
      reason = entry.schema !== definition.schema
        ? 'This section uses an unsupported schema contract.'
        : entry.version > definition.version
          ? `This section uses newer schema ${entry.version}.`
          : `This section uses retired schema ${entry.version}. Export it with the last broad-reader release before importing; no data was changed.`;
    } else if (definition.count(data) !== entry.recordCount) {
      throw new Error(`${entry.id} does not match its manifest record count.`);
    }
    sections.push({ ...entry, label: definition?.label || entry.id, status, reason, data });
    totalRecords += entry.recordCount;
  }
  if (Object.keys(sectionValues).some((id) => !seen.has(id))) {
    throw new Error('The workspace archive contains data that is not declared in its manifest.');
  }
  if (manifest.sectionCount !== sections.length || manifest.totalRecords !== totalRecords) {
    throw new Error('The workspace archive manifest totals do not match its sections.');
  }
  if (seen.size !== expectedSectionIds.length || expectedSectionIds.some((id) => !seen.has(id))) {
    throw new Error(`Workspace archive schema ${sourceVersion} does not contain its exact required section set.`);
  }
  if (sourceVersion === PUBLIC_WORKSPACE_ARCHIVE_VERSION) {
    const data = emptyAnalystReviewStateStore();
    sections.push({
      id: 'analystReviewState',
      label: 'Analyst Review Item lifecycle',
      schema: compatibilitySchema(ANALYST_REVIEW_STATE_COMPATIBILITY),
      version: ANALYST_REVIEW_STATE_COMPATIBILITY.currentVersion,
      recordCount: 0,
      bytes: byteLength(serialize(data)),
      checksum: await checksum(data, options.cryptoProvider),
      status: 'ready',
      reason: `Workspace schema ${PUBLIC_WORKSPACE_ARCHIVE_VERSION} did not contain Review Item lifecycle state. Import supplies an empty section and invents no analyst decisions.`,
      data,
    });
  }
  if (sourceVersion < 9) {
    const data = emptyCaseViewsStore();
    sections.push({
      id: 'caseViews', label: 'Saved Case views', schema: compatibilitySchema(CASE_VIEWS_COMPATIBILITY),
      version: CASE_VIEWS_COMPATIBILITY.currentVersion, recordCount: 0,
      bytes: byteLength(serialize(data)), checksum: await checksum(data, options.cryptoProvider), status: 'ready',
      reason: 'This archive predates saved Case views. Import supplies an empty section and does not remove existing views.', data,
    });
  }
  sections.sort(canonicalSectionOrder);
  return {
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: WORKSPACE_ARCHIVE_VERSION,
    sourceVersion,
    generatedAt,
    bytes,
    sections,
    limitations: Array.isArray(value.limitations)
      ? value.limitations.map((item) => boundedText(item, 400)).filter(Boolean).slice(0, 8)
      : [],
  };
}

function settingsPreview(
  data: unknown,
  local: NormalizedWorkspaceInput,
  mergedProfiles: BrandProfile[],
): WorkspaceMergeResult {
  const value = record(data) || {};
  const rawActiveProfileId = value.activeProfileId;
  const intentionalClear = rawActiveProfileId === '';
  const normalizedActiveProfileId = normalizeBrandProfileId(rawActiveProfileId);
  assertSameBrands(local, ids => ids.has(normalizedActiveProfileId ?? ''),
    'Workspace settings', 'an active Brand Profile preference could otherwise bind to a different local profile that reuses the same identifier.');
  const validActiveProfileId = typeof rawActiveProfileId === 'string'
    && rawActiveProfileId.length > 0
    && normalizedActiveProfileId === rawActiveProfileId;
  const theme = normalizeTheme(value.theme);
  const retainedActiveProfileId = normalizeBrandProfileId(local.settings?.activeProfileId) || '';
  let activeProfileId = retainedActiveProfileId;
  let skipped = 0;
  let reason = '';
  if (!intentionalClear && !validActiveProfileId) {
    skipped = 1;
    reason = 'The imported active Brand Profile preference is missing or malformed. Existing active-profile context is preserved.';
  } else if (validActiveProfileId && !mergedProfiles.some((profile) => profile?.id === normalizedActiveProfileId)) {
    skipped = 1;
    reason = 'The imported active Brand Profile preference will be skipped because its identifier is not available in the selected Profile data or the current browser. Existing active-profile context is preserved.';
  } else {
    activeProfileId = intentionalClear ? '' : normalizedActiveProfileId ?? retainedActiveProfileId;
  }
  const updated = Number(
    theme !== normalizeTheme(local.settings?.theme)
    || (skipped === 0 && activeProfileId !== retainedActiveProfileId),
  );
  return { added: 0, updated, skipped, reason, settings: { activeProfileId, theme } };
}

/** Retain one verified snapshot; each read or preview returns an independent copy. */
export async function prepareWorkspaceArchive(raw: unknown, options: WorkspaceArchiveOptions = {}) {
  const archive = await readWorkspaceArchive(raw, options);
  return Object.freeze({
    read: () => clone(archive),
    preview: (localInput: unknown, selection: Pick<WorkspaceArchiveOptions, 'selectedSectionIds'> = {}) =>
      previewVerifiedWorkspaceArchive(clone(archive), localInput, selection),
    preparePreview(localInput: unknown, omittedBrands: OmittedBrandIdentities = []) {
      const local = normalizedInput(localInput);
      local.archivedBrandProfiles = archivedBrandProfiles(archive.sections, omittedBrands);
      const estimates = new Map<string, WorkspaceSectionEstimate>();
      for (const section of archive.sections) {
        if (section.status !== 'ready' || section.id === 'settings') continue;
        const definition = DEFINITION_BY_ID.get(section.id);
        if (!definition) continue;
        const estimate = estimateWorkspaceSection(() => definition.merge?.(local, clone(section.data), archive.generatedAt)
          ?? { added: 0, updated: 0, skipped: section.recordCount });
        if ('result' in estimate && estimate.result.profiles) estimate.result.profiles = clone(estimate.result.profiles);
        estimates.set(section.id, estimate);
      }
      // Keep only summaries and the inputs used to recompute settings. The
      // proposed collection documents are recalculated by the write owner.
      const settingsInput = { brandProfiles: clone(local.brandProfiles), settings: clone(local.settings) };
      const project = (selection: Pick<WorkspaceArchiveOptions, 'selectedSectionIds'> = {}) =>
        previewVerifiedWorkspaceArchive(archive, settingsInput, selection, estimates);
      return Object.freeze({
        full: (selection?: Pick<WorkspaceArchiveOptions, 'selectedSectionIds'>) => clone(project(selection)),
        summary: (selection?: Pick<WorkspaceArchiveOptions, 'selectedSectionIds'>) => summarizeWorkspaceArchivePreview(project(selection)),
      });
    },
  });
}

/** Copy the display fields without copying any archived collection bodies. */
export function summarizeWorkspaceArchivePreview({ sections, ...metadata }: ReturnType<typeof previewVerifiedWorkspaceArchive>) {
  return clone({ ...metadata, sections: sections.map(({ data: _data, ...section }) => section) });
}

/** Preview section-specific non-destructive merge outcomes without writing. */
export async function previewWorkspaceArchive(raw: unknown, localInput: unknown, options: WorkspaceArchiveOptions = {}) {
  // A one-shot preview owns the reader result directly; retained readers copy it.
  return previewVerifiedWorkspaceArchive(await readWorkspaceArchive(raw, options), localInput, options);
}

type WorkspaceSectionEstimate = { result: WorkspaceMergeResult } | { status: 'unsupported' | 'blocked'; reason: string };

function estimateWorkspaceSection(estimate: () => WorkspaceMergeResult & { document?: unknown }): WorkspaceSectionEstimate {
  try {
    const { document: _document, ...result } = estimate();
    return { result };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : 'This section could not be previewed.';
    const status = /newer schema|expected .* export|not a .* export/i.test(reason) ? 'unsupported' : 'blocked';
    return { status, reason };
  }
}

function previewVerifiedWorkspaceArchive(
  archive: Awaited<ReturnType<typeof readWorkspaceArchive>>,
  localInput: unknown,
  options: Pick<WorkspaceArchiveOptions, 'selectedSectionIds'>,
  estimates?: ReadonlyMap<string, WorkspaceSectionEstimate>,
) {
  const local = normalizedInput(localInput);
  local.archivedBrandProfiles = archivedBrandProfiles(archive.sections);
  const results: WorkspaceArchivePreviewSection[] = [];
  let mergedProfiles = local.brandProfiles;
  const selectedIds = options.selectedSectionIds
    ? new Set(options.selectedSectionIds.slice(0, MAX_WORKSPACE_ARCHIVE_SECTIONS))
    : null;

  for (const section of archive.sections) {
    if (section.status !== 'ready') {
      results.push({ ...section, added: 0, updated: 0, skipped: section.recordCount, selected: false });
      continue;
    }
    const definition = DEFINITION_BY_ID.get(section.id);
    if (!definition) continue;
    const estimate = estimates?.get(section.id) ?? estimateWorkspaceSection(() => definition.id === 'settings'
      ? settingsPreview(section.data, local, mergedProfiles)
      : definition.merge?.(local, section.data, archive.generatedAt) ?? { added: 0, updated: 0, skipped: section.recordCount });
    if ('status' in estimate) {
      results.push({
        ...section,
        ...estimate,
        added: 0,
        updated: 0,
        skipped: section.recordCount,
        pruned: 0,
        selected: false,
        normalizedSettings: null,
      });
      continue;
    }
    const { result } = estimate;
    const selected = selectedIds ? selectedIds.has(section.id) : true;
    if (definition.id === 'brandProfiles' && selected && result.profiles) mergedProfiles = result.profiles;
    results.push({
      ...section,
      status: 'ready',
      reason: selected && result.reason ? result.reason : section.reason,
      added: result.added ?? 0,
      updated: result.updated ?? 0,
      skipped: result.skipped ?? 0,
      pruned: result.pruned ?? 0,
      brandProfileReferencesOmitted: result.brandProfileReferencesOmitted ?? 0,
      authoredHistoryOmitted: result.authoredHistoryOmitted ?? 0,
      actionsOmitted: result.actionsOmitted ?? 0,
      branchesOmitted: result.branchesOmitted ?? 0,
      campaignDomainsOmitted: result.campaignDomainsOmitted ?? 0,
      rulesKept: result.rulesKept ?? 0,
      evidenceHistoryOmitted: result.evidenceHistoryOmitted ?? 0,
      selected,
      normalizedSettings: result.settings || null,
    });
  }

  return {
    ...archive,
    sections: results,
    readyCount: results.filter((section) => section.status === 'ready').length,
    unsupportedCount: results.filter((section) => section.status !== 'ready').length,
  };
}
