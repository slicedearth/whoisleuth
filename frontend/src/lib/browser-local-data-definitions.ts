import { parseStoreVersion } from '../../../packages/cases/case-migration-model.mts';
import { evidenceCaseStore, normalizeEvidenceCases, serializeEvidenceCases } from '../../../packages/cases/evidence-case.mts';
import { EVIDENCE_CASE_SCHEMA } from '../../../packages/contracts/evidence-case.mts';
import type { CaseRecord } from '../../../packages/cases/case-model.mts';
import { campaignStoreVersion } from '../../../packages/workspace/campaign-model.mts';
import type { CampaignRecord } from '../../../packages/workspace/campaign-model.mts';
import { brandProfileStoreVersion } from '../../../packages/workspace/brand-profile-model.mts';
import type { BrandProfile } from '../../../packages/workspace/brand-profile-model.mts';
import {
  WATCHLIST_SCHEMA,
  assertWatchlistInput,
  packNormalizedWatchlists,
  watchlistStoreVersion,
} from '../../../packages/workspace/watchlist-store.mts';
import { reviewWatchlistStorage } from '../../../packages/workspace/watchlist-storage-review.mts';
import type { WatchlistCollection } from '../../../packages/workspace/watchlist-store.mts';
import { SHORTLIST_SCHEMA, shortlistStoreVersion } from '../../../packages/workspace/shortlist-model.mts';
import type { ShortlistRecord } from '../../../packages/workspace/shortlist-model.mts';
import { ctHistoryStoreVersion, emptyCtHistoryStore } from '../../../packages/workspace/ct-history.mts';
import type { CtHistoryStore } from '../../../packages/workspace/ct-history.mts';
import { detectionRuleStoreVersion } from '../../../packages/workspace/detection-rule-model.mts';
import type { DetectionRule } from '../../../packages/workspace/detection-rule-model.mts';
import {
  RELATIONSHIP_OBSERVATION_SCHEMA,
  relationshipObservationStoreVersion,
} from '../../../packages/workspace/relationship-observation-model.mts';
import type { RelationshipObservation } from '../../../packages/workspace/relationship-observation-model.mts';
import {
  BULK_SESSION_SCHEMA,
  bulkSessionStorageValue,
  bulkSessionStoreVersion,
} from '../../../packages/workspace/bulk-session-model.mts';
import type { BulkSession } from '../../../packages/workspace/bulk-session-model.mts';
import {
  WEBSITE_SNAPSHOT_SCHEMA,
  websiteSnapshotStoreVersion,
} from '../../../packages/workspace/website-snapshot-model.mts';
import type { WebsiteProfileSnapshot } from '../../../packages/workspace/website-snapshot-model.mts';
import {
  INVESTIGATION_TEMPLATE_SCHEMA,
  investigationTemplateStoreVersion,
} from '../../../packages/workspace/investigation-template-model.mts';
import type { InvestigationTemplate } from '../../../packages/workspace/investigation-template-model.mts';
import {
  BULK_REVIEW_SCHEMA,
  bulkReviewRecords,
  bulkReviewStoreVersion,
  enforceBulkReviewBudget,
} from '../../../packages/workspace/bulk-review-model.mts';
import type { BulkReviewStore } from '../../../packages/workspace/bulk-review-model.mts';
import {
  ANALYST_REVIEW_STATE_SCHEMA,
  analystReviewStateRecords,
  analystReviewStateStoreVersion,
  emptyAnalystReviewStateStore,
} from '../../../packages/monitoring/analyst-review-state.mts';
import type { AnalystReviewStateStore } from '../../../packages/monitoring/analyst-review-state.mts';
import { LOCAL_DATA_DOCUMENT_READERS } from '../../../packages/workspace/local-data-documents.mts';
import {
  BrowserLocalDataError,
  plaintextJsonCodec,
} from './browser-local-data-content.ts';
import type {
  AnyLocalDataCollectionDefinition,
  BrowserLocalCollectionManifest,
  BrowserLocalStoredRecord,
  LocalDataCollectionDefinition,
  LocalDataRecord,
} from './browser-local-data-content.ts';
import { BROWSER_LOCAL_COLLECTION_MANIFEST, BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID, FILESYSTEM_COLLECTION_MANIFEST } from '../../../packages/contracts/browser-local-collection-manifest.mts';
import { CASE_DRAFT_SCHEMA, type CaseDraftStore } from '../../../packages/contracts/case-drafts.mts';
import { emptyCaseDraftStore, caseDraftStoreVersion } from '../../../packages/cases/case-drafts.mts';
import { caseAttachmentReferences } from '../../../packages/cases/case-attachment-model.mts';
import { CASE_VIEWS_SCHEMA, type CaseViewsStore } from '../../../packages/contracts/case-views-contract.mts';
import { caseViewsStoreVersion, emptyCaseViewsStore } from '../../../packages/workspace/case-views.mts';
import { REVIEW_SESSION_SCHEMA, type ReviewSessionStore } from '../../../packages/contracts/review-session-contract.mts';
import {
  emptyReviewSessionStore,
  reviewSessionStoreVersion,
} from '../../../packages/workspace/review-session.mts';
import { amendStoredWatchlists } from './watchlist-amendment.ts';

export type BrowserLocalCollectionId = keyof typeof BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID;
export type BrowserLocalDecodedCollectionRecord<Collection extends BrowserLocalCollectionId> = Readonly<{
  id: string;
  value: BrowserLocalCollectionValueMap[Collection];
}>;

function recordsFromArray<T>(values: readonly T[], key: (value: T) => unknown): LocalDataRecord<T>[] {
  return values.map((value) => ({ id: String(key(value) ?? ''), value }));
}

function arrayFromRecords(records: readonly LocalDataRecord[]): unknown[] {
  return records.map((record) => record.value);
}

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function positiveVersion(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function arrayOrVersionedList(
  raw: unknown,
  key: string,
  options: Readonly<{ schema?: string }> = {},
): boolean {
  if (Array.isArray(raw)) return false;
  const value = record(raw);
  if (!value || !positiveVersion(value.version) || !Array.isArray(value[key])) return false;
  if (options.schema !== undefined && value.schema !== options.schema) return false;
  if (options.schema === undefined && Object.hasOwn(value, 'schema')) return false;
  return true;
}

function watchlistVersionedRoot(raw: unknown): boolean {
  const value = record(raw);
  return value?.schema === WATCHLIST_SCHEMA
    && positiveVersion(value.version)
    && record(value.watchlists) !== null;
}

export const CASES_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.cases,
  ...LOCAL_DATA_DOCUMENT_READERS.cases,
  verifyReadback: true,
  empty: () => [],
  // Recognise the retired unversioned list only so the provider can preserve
  // it and report the explicit retired-schema path; it is never normalised.
  acceptLegacyRoot: (raw) => Array.isArray(raw) || arrayOrVersionedList(raw, 'cases'),
  version: parseStoreVersion,
  split: (cases) => recordsFromArray(cases, (record) => record.id),
  binaryReferences: caseAttachmentReferences,
} satisfies LocalDataCollectionDefinition<CaseRecord[]>);

export const CAMPAIGNS_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.campaigns,
  ...LOCAL_DATA_DOCUMENT_READERS.campaigns,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'campaigns'),
  version: campaignStoreVersion,
  split: (campaigns) => recordsFromArray(campaigns, (record) => record.id),
} satisfies LocalDataCollectionDefinition<CampaignRecord[]>);

export const PROFILES_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.brand_profiles,
  ...LOCAL_DATA_DOCUMENT_READERS.brand_profiles,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'profiles'),
  version: brandProfileStoreVersion,
  split: (profiles) => recordsFromArray(profiles, (record) => record.id),
} satisfies LocalDataCollectionDefinition<BrandProfile[]>);

export const WATCHLISTS_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.watchlists,
  ...LOCAL_DATA_DOCUMENT_READERS.watchlists,
  empty: () => ({}),
  acceptLegacyRoot: watchlistVersionedRoot,
  version: watchlistStoreVersion,
  split: (watchlists) => Object.entries(watchlists).map(([id, value]) => ({ id, value })),
  admit: assertWatchlistInput,
  pack: (watchlists) => {
    const { document, bytes, watchlists: saved, storageUse } = packNormalizedWatchlists(watchlists);
    return { serializedBytes: bytes, records: Object.entries(document.watchlists).map(([id, value]) => ({ id, value })), document: saved, measure: () => reviewWatchlistStorage(saved, storageUse()) };
  },
  amend: amendStoredWatchlists,
  // Packed lists open to many more values than their size suggests.
  openedSizeFactor: 8,
} satisfies LocalDataCollectionDefinition<WatchlistCollection>);

export const SHORTLIST_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.shortlist,
  ...LOCAL_DATA_DOCUMENT_READERS.shortlist,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'entries', { schema: SHORTLIST_SCHEMA }),
  version: shortlistStoreVersion,
  split: (entries) => recordsFromArray(entries, (record) => record.domain),
} satisfies LocalDataCollectionDefinition<ShortlistRecord[]>);

export const CT_HISTORY_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.ct_history,
  ...LOCAL_DATA_DOCUMENT_READERS.ct_history,
  empty: emptyCtHistoryStore,
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'entries'),
  version: ctHistoryStoreVersion,
  split: (store) => recordsFromArray(store.entries, (record) => record.query),
} satisfies LocalDataCollectionDefinition<CtHistoryStore>);

export const DETECTION_RULES_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.detection_rules,
  ...LOCAL_DATA_DOCUMENT_READERS.detection_rules,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'rules'),
  version: detectionRuleStoreVersion,
  split: (rules) => recordsFromArray(rules, (record) => record.id),
} satisfies LocalDataCollectionDefinition<DetectionRule[]>);

export const RELATIONSHIP_OBSERVATIONS_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.relationship_observations,
  ...LOCAL_DATA_DOCUMENT_READERS.relationship_observations,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'observations', { schema: RELATIONSHIP_OBSERVATION_SCHEMA }),
  version: relationshipObservationStoreVersion,
  split: (observations) => recordsFromArray(observations, (record) => record.id),
} satisfies LocalDataCollectionDefinition<RelationshipObservation[]>);

export const BULK_SESSIONS_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.bulk_sessions,
  ...LOCAL_DATA_DOCUMENT_READERS.bulk_sessions,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'sessions', { schema: BULK_SESSION_SCHEMA }),
  version: bulkSessionStoreVersion,
  split: (sessions) => recordsFromArray(sessions, (record) => record.id),
  storageRecords: (sessions) => recordsFromArray(sessions.map(bulkSessionStorageValue), (record) => record.id),
} satisfies LocalDataCollectionDefinition<BulkSession[]>);

export const WEBSITE_SNAPSHOTS_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.website_snapshots,
  ...LOCAL_DATA_DOCUMENT_READERS.website_snapshots,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'snapshots', { schema: WEBSITE_SNAPSHOT_SCHEMA }),
  version: websiteSnapshotStoreVersion,
  split: (snapshots) => recordsFromArray(snapshots, (record) => record.id),
} satisfies LocalDataCollectionDefinition<WebsiteProfileSnapshot[]>);

export const INVESTIGATION_TEMPLATES_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.investigation_templates,
  ...LOCAL_DATA_DOCUMENT_READERS.investigation_templates,
  empty: () => [],
  acceptLegacyRoot: (raw) => arrayOrVersionedList(raw, 'templates', { schema: INVESTIGATION_TEMPLATE_SCHEMA }),
  version: investigationTemplateStoreVersion,
  split: (templates) => recordsFromArray(templates, (record) => record.id),
} satisfies LocalDataCollectionDefinition<InvestigationTemplate[]>);

export const BULK_REVIEW_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.bulk_review,
  ...LOCAL_DATA_DOCUMENT_READERS.bulk_review,
  empty: () => enforceBulkReviewBudget(null),
  acceptLegacyRoot: (raw) => (
    record(raw)?.schema === BULK_REVIEW_SCHEMA
    && positiveVersion(record(raw)?.version)
    && Array.isArray(record(raw)?.presets)
    && Array.isArray(record(raw)?.rows)
  ),
  version: bulkReviewStoreVersion,
  split: (store) => bulkReviewRecords(store).map((value) => ({ id: value.id, value })),
} satisfies LocalDataCollectionDefinition<BulkReviewStore>);

export const ANALYST_REVIEW_STATE_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.analyst_review_state,
  ...LOCAL_DATA_DOCUMENT_READERS.analyst_review_state,
  empty: emptyAnalystReviewStateStore,
  acceptLegacyRoot: (raw) => (
    record(raw)?.schema === ANALYST_REVIEW_STATE_SCHEMA
    && positiveVersion(record(raw)?.version)
    && Array.isArray(record(raw)?.records)
  ),
  version: analystReviewStateStoreVersion,
  split: (store) => analystReviewStateRecords(store).map((value) => ({ id: value.subjectKey, value })),
} satisfies LocalDataCollectionDefinition<AnalystReviewStateStore>);

export const CASE_DRAFTS_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.case_drafts,
  ...LOCAL_DATA_DOCUMENT_READERS.case_drafts,
  legacyRollback: false,
  empty: emptyCaseDraftStore,
  acceptLegacyRoot: (raw) => record(raw)?.schema === CASE_DRAFT_SCHEMA && positiveVersion(record(raw)?.version) && Array.isArray(record(raw)?.records),
  version: caseDraftStoreVersion,
  split: (store) => recordsFromArray(store.records, value => value.id),
} satisfies LocalDataCollectionDefinition<CaseDraftStore>);

export const CASE_VIEWS_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.case_views,
  ...LOCAL_DATA_DOCUMENT_READERS.case_views,
  legacyRollback: false,
  empty: emptyCaseViewsStore,
  acceptLegacyRoot: (raw) => record(raw)?.schema === CASE_VIEWS_SCHEMA && positiveVersion(record(raw)?.version) && Array.isArray(record(raw)?.views),
  version: caseViewsStoreVersion,
  split: (store) => recordsFromArray(store.views, value => value.id),
} satisfies LocalDataCollectionDefinition<CaseViewsStore>);

export const REVIEW_SESSION_COLLECTION = Object.freeze({
  ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.review_session,
  ...LOCAL_DATA_DOCUMENT_READERS.review_session,
  legacyRollback: false,
  empty: emptyReviewSessionStore,
  acceptLegacyRoot: raw => record(raw)?.schema === REVIEW_SESSION_SCHEMA && positiveVersion(record(raw)?.version) && Array.isArray(record(raw)?.records),
  version: reviewSessionStoreVersion,
  split: store => recordsFromArray(store.records, value => value.id),
} satisfies LocalDataCollectionDefinition<ReviewSessionStore>);

const browserLocalCollectionsById = {
  evidence_cases: {
    ...BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID.evidence_cases,
    legacyKey: 'whoisleuth-evidence-cases-v1', legacyRollback: false, empty: evidenceCaseStore,
    acceptLegacyRoot: raw => record(raw)?.schema === EVIDENCE_CASE_SCHEMA && positiveVersion(record(raw)?.version) && Array.isArray(record(raw)?.records),
    version: raw => record(raw)?.schema === EVIDENCE_CASE_SCHEMA && positiveVersion(record(raw)?.version) ? record(raw)!.version as number : null,
    normalize: normalizeEvidenceCases, serialize: serializeEvidenceCases,
    split: store => recordsFromArray(store.records, item => item.id),
    binaryReferences: store => store.records.map(item => item.screenshot),
    join: (records, version) => ({ schema: EVIDENCE_CASE_SCHEMA, version, records: arrayFromRecords(records) }),
  } satisfies LocalDataCollectionDefinition<ReturnType<typeof evidenceCaseStore>>,
  review_session: REVIEW_SESSION_COLLECTION,
  case_drafts: CASE_DRAFTS_COLLECTION,
  case_views: CASE_VIEWS_COLLECTION,
  cases: CASES_COLLECTION,
  campaigns: CAMPAIGNS_COLLECTION,
  brand_profiles: PROFILES_COLLECTION,
  watchlists: WATCHLISTS_COLLECTION,
  shortlist: SHORTLIST_COLLECTION,
  ct_history: CT_HISTORY_COLLECTION,
  detection_rules: DETECTION_RULES_COLLECTION,
  relationship_observations: RELATIONSHIP_OBSERVATIONS_COLLECTION,
  bulk_sessions: BULK_SESSIONS_COLLECTION,
  website_snapshots: WEBSITE_SNAPSHOTS_COLLECTION,
  investigation_templates: INVESTIGATION_TEMPLATES_COLLECTION,
  bulk_review: BULK_REVIEW_COLLECTION,
  analyst_review_state: ANALYST_REVIEW_STATE_COLLECTION,
} satisfies Readonly<Record<BrowserLocalCollectionId, AnyLocalDataCollectionDefinition>>;

export type BrowserLocalCollectionDocumentMap = {
  readonly [Collection in BrowserLocalCollectionId]: ReturnType<typeof browserLocalCollectionsById[Collection]['normalize']>;
};

export type BrowserLocalCollectionValueMap = {
  readonly [Collection in BrowserLocalCollectionId]: ReturnType<typeof browserLocalCollectionsById[Collection]['split']>[number]['value'];
};

export const BROWSER_LOCAL_COLLECTIONS = Object.freeze(
  BROWSER_LOCAL_COLLECTION_MANIFEST.map(({ id }) => browserLocalCollectionsById[id]),
);
export const FILESYSTEM_COLLECTIONS = Object.freeze(FILESYSTEM_COLLECTION_MANIFEST.map(({ id }) => browserLocalCollectionsById[id]));

function browserLocalCollectionDefinition(
  collection: BrowserLocalCollectionId,
): AnyLocalDataCollectionDefinition {
  const definition = BROWSER_LOCAL_COLLECTIONS.find((candidate) => candidate.id === collection);
  if (!definition) {
    throw new BrowserLocalDataError('INVALID_LOCAL_DATA_DEFINITION', `The ${collection} collection is unavailable.`);
  }
  return definition;
}

/**
 * Decode one stored record through the configured codec and its owning
 * collection normalizer. The final type association is asserted only after the
 * authoritative model accepts the record and preserves its identifier.
 */
export async function decodeBrowserLocalCollectionRecord<Collection extends BrowserLocalCollectionId>(
  collection: Collection,
  record: BrowserLocalStoredRecord,
  manifest: BrowserLocalCollectionManifest,
): Promise<BrowserLocalDecodedCollectionRecord<Collection>> {
  const definition = browserLocalCollectionDefinition(collection);
  if (record.collection !== collection
    || manifest.collection !== collection
    || record.codec !== manifest.codec
    || record.codec !== plaintextJsonCodec.id) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `The ${collection} record metadata is inconsistent.`);
  }
  const payloadBytes = new TextEncoder().encode(record.payload).byteLength;
  if (record.payloadBytes !== payloadBytes
    || payloadBytes > definition.maximumBytes
    || !Number.isSafeInteger(record.ordinal)
    || record.ordinal < 0
    || record.ordinal >= definition.maximumRecords
    || !Number.isSafeInteger(manifest.schemaVersion)
    || manifest.schemaVersion < 1
    || manifest.schemaVersion > definition.schemaVersion) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `The ${collection} record bounds are inconsistent.`);
  }
  const decoded = await plaintextJsonCodec.decode({
    collection,
    lookupKey: record.lookupKey,
    payload: record.payload,
    maximumBytes: definition.maximumBytes,
  });
  const normalizedDocument = definition.normalize(definition.join(
    [{ id: decoded.id, value: decoded.value }],
    manifest.schemaVersion,
  ));
  const normalizedRecords = definition.split(normalizedDocument);
  const normalized = normalizedRecords.length === 1 && normalizedRecords[0]?.id === decoded.id
    ? normalizedRecords[0]
    : null;
  if (!normalized) {
    throw new BrowserLocalDataError('LOCAL_DATA_INTEGRITY', `The ${collection} record failed model validation.`);
  }
  return {
    id: normalized.id,
    value: normalized.value as BrowserLocalCollectionValueMap[Collection],
  };
}
