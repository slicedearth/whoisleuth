import { normalizeCaseStore } from '../cases/case-migration-model.mts';
import { serializeCaseStore } from '../cases/case-storage-model.mts';
import type { CaseRecord } from '../cases/case-model.mts';
import { normalizeCaseDraftStore, serializeCaseDraftStore } from '../cases/case-drafts.mts';
import { CASE_DRAFT_SCHEMA, type CaseDraftStore } from '../contracts/case-drafts.mts';
import { CASE_VIEWS_SCHEMA, type CaseViewsStore } from '../contracts/case-views-contract.mts';
import { REVIEW_SESSION_SCHEMA, type ReviewSessionStore } from '../contracts/review-session-contract.mts';
import {
  LEGACY_ANALYST_REVIEW_STATE_KEY, LEGACY_BULK_REVIEW_KEY, LEGACY_BULK_SESSIONS_KEY, LEGACY_CAMPAIGNS_KEY, LEGACY_CASE_DRAFTS_KEY,
  LEGACY_CASE_VIEWS_KEY, LEGACY_CASES_KEY, LEGACY_CT_HISTORY_KEY, LEGACY_DETECTION_RULES_KEY, LEGACY_INVESTIGATION_TEMPLATES_KEY,
  LEGACY_PROFILES_KEY, LEGACY_RELATIONSHIP_OBSERVATIONS_KEY, LEGACY_REVIEW_SESSION_KEY, LEGACY_SHORTLIST_KEY, LEGACY_WATCHLIST_KEY,
  LEGACY_WEBSITE_SNAPSHOTS_KEY,
} from '../contracts/browser-local-legacy-keys.mts';
import {
  ANALYST_REVIEW_STATE_BROWSER_STORAGE_REVISION, ANALYST_REVIEW_STATE_SCHEMA, analystReviewStateStoreFromRecords,
  migrateDevelopmentAnalystReviewStateStore, serializeAnalystReviewStateStore, type AnalystReviewStateStore,
} from '../monitoring/analyst-review-state.mts';
import { normalizeBrandProfileStore, serializeBrandProfileStore, type BrandProfile } from './brand-profile-model.mts';
import { bulkReviewStoreFromRecords, enforceBulkReviewBudget, serializeBulkReviewStore, type BulkReviewStore } from './bulk-review-model.mts';
import { BULK_SESSION_SCHEMA, normalizeBulkSessionStore, serializeNormalizedBulkSessions, type BulkSession } from './bulk-session-model.mts';
import { normalizeCampaignStore, serializeCampaignStore, type CampaignRecord } from './campaign-model.mts';
import { normalizeCaseViewsStore, serializeCaseViewsStore } from './case-views.mts';
import { enforceCtHistoryBudget, normalizeCtHistoryStore, serializeCtHistoryStore, type CtHistoryStore } from './ct-history.mts';
import { normalizeDetectionRuleStore, serializeDetectionRuleStore, type DetectionRule } from './detection-rule-model.mts';
import {
  INVESTIGATION_TEMPLATE_SCHEMA, normalizeInvestigationTemplateStore, serializeInvestigationTemplateStore, type InvestigationTemplate,
} from './investigation-template-model.mts';
import type { LocalDataDocumentReader, LocalDataSavedRecord } from './local-data-storage.mts';
import {
  RELATIONSHIP_OBSERVATION_SCHEMA, normalizeRelationshipObservationStore, serializeRelationshipObservationStore, type RelationshipObservation,
} from './relationship-observation-model.mts';
import { normalizeReviewSessionStore, serializeReviewSessionStore } from './review-session.mts';
import { SHORTLIST_SCHEMA, normalizeShortlistStore, serializeShortlistStore, type ShortlistRecord } from './shortlist-model.mts';
import { reviewWatchlistStorage } from './watchlist-storage-review.mts';
import {
  WATCHLIST_SCHEMA, normalizeWatchlistCollection, openWatchlistStore, serializeWatchlistStore, type WatchlistCollection,
} from './watchlist-store.mts';
import {
  WEBSITE_SNAPSHOT_SCHEMA, normalizeWebsiteSnapshotStore, serializeWebsiteSnapshotStore, type WebsiteProfileSnapshot,
} from './website-snapshot-model.mts';

const values = (records: readonly LocalDataSavedRecord[]): unknown[] => records.map(record => record.value);

/**
 * How the saved records of each collection become one document again. The application opens a workspace with these readers,
 * and the check of a stopped workspace uses the same ones.
 */
export const LOCAL_DATA_DOCUMENT_READERS = Object.freeze({
  cases: {
    legacyKey: LEGACY_CASES_KEY,
    normalize: raw => normalizeCaseStore(raw).cases,
    serialize: serializeCaseStore,
    join: (records, version) => ({ version, cases: values(records) }),
  } satisfies LocalDataDocumentReader<CaseRecord[]>,
  campaigns: {
    legacyKey: LEGACY_CAMPAIGNS_KEY,
    normalize: raw => normalizeCampaignStore(raw).campaigns,
    serialize: serializeCampaignStore,
    join: (records, version) => ({ version, campaigns: values(records) }),
  } satisfies LocalDataDocumentReader<CampaignRecord[]>,
  brand_profiles: {
    legacyKey: LEGACY_PROFILES_KEY,
    normalize: raw => normalizeBrandProfileStore(raw).profiles,
    serialize: serializeBrandProfileStore,
    join: (records, version) => ({ version, profiles: values(records) }),
  } satisfies LocalDataDocumentReader<BrandProfile[]>,
  watchlists: {
    legacyKey: LEGACY_WATCHLIST_KEY,
    // A stored document names its schema and meets the strict reader. An updated document is already open.
    normalize: normalizeWatchlistCollection,
    serialize: serializeWatchlistStore,
    open: raw => {
      const { watchlists, savedBytes, storageUse } = openWatchlistStore(raw);
      return { document: watchlists, serializedBytes: savedBytes, measure: () => reviewWatchlistStorage(watchlists, storageUse()) };
    },
    join: (records, version) => ({
      schema: WATCHLIST_SCHEMA, version, watchlists: Object.fromEntries(records.map(record => [record.id, record.value])),
    }),
  } satisfies LocalDataDocumentReader<WatchlistCollection>,
  shortlist: {
    legacyKey: LEGACY_SHORTLIST_KEY,
    normalize: raw => normalizeShortlistStore(raw).entries,
    serialize: serializeShortlistStore,
    join: (records, version) => ({ schema: SHORTLIST_SCHEMA, version, entries: values(records) }),
  } satisfies LocalDataDocumentReader<ShortlistRecord[]>,
  ct_history: {
    legacyKey: LEGACY_CT_HISTORY_KEY,
    normalize: raw => enforceCtHistoryBudget(normalizeCtHistoryStore(raw)),
    serialize: serializeCtHistoryStore,
    join: (records, version) => ({ version, entries: values(records) }),
  } satisfies LocalDataDocumentReader<CtHistoryStore>,
  detection_rules: {
    legacyKey: LEGACY_DETECTION_RULES_KEY,
    normalize: raw => normalizeDetectionRuleStore(raw).rules,
    serialize: serializeDetectionRuleStore,
    join: (records, version) => ({ version, rules: values(records) }),
  } satisfies LocalDataDocumentReader<DetectionRule[]>,
  relationship_observations: {
    legacyKey: LEGACY_RELATIONSHIP_OBSERVATIONS_KEY,
    normalize: raw => normalizeRelationshipObservationStore(raw).observations,
    serialize: serializeRelationshipObservationStore,
    join: (records, version) => ({ schema: RELATIONSHIP_OBSERVATION_SCHEMA, version, observations: values(records) }),
  } satisfies LocalDataDocumentReader<RelationshipObservation[]>,
  bulk_sessions: {
    legacyKey: LEGACY_BULK_SESSIONS_KEY,
    normalize: raw => normalizeBulkSessionStore(raw).sessions,
    serialize: serializeNormalizedBulkSessions,
    join: (records, version) => ({ schema: BULK_SESSION_SCHEMA, version, sessions: values(records) }),
  } satisfies LocalDataDocumentReader<BulkSession[]>,
  website_snapshots: {
    legacyKey: LEGACY_WEBSITE_SNAPSHOTS_KEY,
    normalize: raw => normalizeWebsiteSnapshotStore(raw).snapshots,
    serialize: serializeWebsiteSnapshotStore,
    join: (records, version) => ({ schema: WEBSITE_SNAPSHOT_SCHEMA, version, snapshots: values(records) }),
  } satisfies LocalDataDocumentReader<WebsiteProfileSnapshot[]>,
  investigation_templates: {
    legacyKey: LEGACY_INVESTIGATION_TEMPLATES_KEY,
    normalize: raw => normalizeInvestigationTemplateStore(raw).templates,
    serialize: serializeInvestigationTemplateStore,
    join: (records, version) => ({ schema: INVESTIGATION_TEMPLATE_SCHEMA, version, templates: values(records) }),
  } satisfies LocalDataDocumentReader<InvestigationTemplate[]>,
  bulk_review: {
    legacyKey: LEGACY_BULK_REVIEW_KEY,
    normalize: enforceBulkReviewBudget,
    serialize: serializeBulkReviewStore,
    join: records => bulkReviewStoreFromRecords(values(records)),
  } satisfies LocalDataDocumentReader<BulkReviewStore>,
  analyst_review_state: {
    legacyKey: LEGACY_ANALYST_REVIEW_STATE_KEY,
    normalize: migrateDevelopmentAnalystReviewStateStore,
    serialize: serializeAnalystReviewStateStore,
    join: (records, storageRevision) => storageRevision < ANALYST_REVIEW_STATE_BROWSER_STORAGE_REVISION
      ? migrateDevelopmentAnalystReviewStateStore({ schema: ANALYST_REVIEW_STATE_SCHEMA, version: 1, records: values(records) })
      : analystReviewStateStoreFromRecords(values(records)),
  } satisfies LocalDataDocumentReader<AnalystReviewStateStore>,
  case_drafts: {
    legacyKey: LEGACY_CASE_DRAFTS_KEY,
    normalize: normalizeCaseDraftStore,
    serialize: serializeCaseDraftStore,
    join: (records, version) => ({ schema: CASE_DRAFT_SCHEMA, version, records: values(records) }),
  } satisfies LocalDataDocumentReader<CaseDraftStore>,
  case_views: {
    legacyKey: LEGACY_CASE_VIEWS_KEY,
    normalize: normalizeCaseViewsStore,
    serialize: serializeCaseViewsStore,
    join: (records, version) => ({ schema: CASE_VIEWS_SCHEMA, version, views: values(records) }),
  } satisfies LocalDataDocumentReader<CaseViewsStore>,
  review_session: {
    legacyKey: LEGACY_REVIEW_SESSION_KEY,
    normalize: normalizeReviewSessionStore,
    serialize: serializeReviewSessionStore,
    join: (records, version) => ({ schema: REVIEW_SESSION_SCHEMA, version, records: values(records) }),
  } satisfies LocalDataDocumentReader<ReviewSessionStore>,
});
