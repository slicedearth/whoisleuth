import {
  CASE_BROWSER_COMPATIBILITY,
  MAX_CASES,
  MAX_CASE_STORE_BYTES,
} from './case-portability.mts';
import {
  BRAND_PROFILE_BROWSER_COMPATIBILITY,
  BULK_REVIEW_BROWSER_COMPATIBILITY,
  BULK_SESSION_BROWSER_COMPATIBILITY,
  CAMPAIGN_BROWSER_COMPATIBILITY,
  CT_HISTORY_BROWSER_COMPATIBILITY,
  DETECTION_RULE_BROWSER_COMPATIBILITY,
  INVESTIGATION_TEMPLATE_BROWSER_COMPATIBILITY,
  MAX_BULK_REVIEW_PRESETS,
  MAX_BULK_REVIEW_ROWS,
  MAX_BULK_REVIEW_STORE_BYTES,
  MAX_BULK_SESSIONS,
  MAX_BULK_SESSION_STORE_BYTES,
  MAX_CAMPAIGNS,
  MAX_CAMPAIGN_STORE_BYTES,
  MAX_CT_HISTORY_SEARCHES,
  MAX_CT_HISTORY_STORE_BYTES,
  MAX_DETECTION_RULES,
  MAX_INVESTIGATION_TEMPLATES,
  MAX_INVESTIGATION_TEMPLATE_STORE_BYTES,
  MAX_PROFILES,
  MAX_PROFILE_STORE_BYTES,
  MAX_RELATIONSHIP_OBSERVATIONS,
  MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES,
  MAX_RULE_STORE_BYTES,
  MAX_SHORTLIST_ENTRIES,
  MAX_SHORTLIST_STORE_BYTES,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_READ_BYTES,
  MAX_WEBSITE_SNAPSHOTS,
  MAX_WEBSITE_SNAPSHOT_STORE_BYTES,
  RELATIONSHIP_OBSERVATION_BROWSER_COMPATIBILITY,
  SHORTLIST_BROWSER_COMPATIBILITY,
  WATCHLIST_BROWSER_COMPATIBILITY,
  WEBSITE_SNAPSHOT_BROWSER_COMPATIBILITY,
} from './workspace-portability.mts';
import {
  ANALYST_REVIEW_STATE_BROWSER_STORAGE_REVISION,
  ANALYST_REVIEW_STATE_SCHEMA_VERSION,
  MAX_ANALYST_REVIEW_STATE_BYTES,
  MAX_ANALYST_REVIEW_STATE_RECORDS,
} from './analyst-review-state-contract.mts';
import { ANALYST_REVIEW_STATE_COMPATIBILITY } from './analyst-review-state.mts';
import type { SchemaCompatibilityDescriptor } from './schema-compatibility.mts';
import {
  CASE_DRAFT_COMPATIBILITY,
  MAX_CASE_DRAFT_RECORDS,
  MAX_CASE_DRAFT_STORE_BYTES,
} from './case-drafts.mts';
import { CASE_VIEWS_COMPATIBILITY } from './case-views.mts';
import { MAX_CASE_VIEWS, MAX_CASE_VIEWS_BYTES } from './case-views-contract.mts';
import { REVIEW_SESSION_COMPATIBILITY } from './review-session.mts';
import { EVIDENCE_CASE_COMPATIBILITY, MAX_EVIDENCE_CASES, MAX_EVIDENCE_CASE_BYTES } from './evidence-case.mts';
import { MAX_REVIEW_SESSION_BYTES } from './review-session-contract.mts';

/**
 * What stays closed when a collection is saved in a newer format than this version reads. With `section`, only that collection
 * does, and the rest of the workspace opens read-only. That is safe only while every view that needs the collection says that it
 * is unavailable, and no other collection reads as empty or broken without it. Otherwise it is `workspace`.
 */
export type NewerFormatScope = 'section' | 'workspace';

export type BrowserLocalCollectionStaticDefinition = Readonly<{
  id: string;
  label: string;
  schemaVersion: number;
  minimumReadableVersion: number;
  acceptsUnversionedLegacy: boolean;
  maximumBytes: number;
  maximumRecords: number;
  newerFormatCloses: NewerFormatScope;
}>;

function definition<const Id extends string>(
  value: Omit<
    BrowserLocalCollectionStaticDefinition,
    'id' | 'schemaVersion' | 'minimumReadableVersion' | 'acceptsUnversionedLegacy'
  > & {
    id: Id;
    compatibility: SchemaCompatibilityDescriptor;
    schemaVersion?: number;
    minimumReadableVersion?: number;
    acceptsUnversionedLegacy?: boolean;
  },
): BrowserLocalCollectionStaticDefinition & Readonly<{ id: Id }> {
  const {
    compatibility,
    schemaVersion = compatibility.currentVersion,
    minimumReadableVersion = compatibility.supportedVersions[0]!,
    acceptsUnversionedLegacy = compatibility.acceptsUnversionedLegacy,
    ...fields
  } = value;
  return Object.freeze({
    ...fields,
    schemaVersion,
    minimumReadableVersion,
    acceptsUnversionedLegacy,
  });
}

export const BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID = Object.freeze({
  evidence_cases: definition({ id: 'evidence_cases', label: 'Evidence-first Cases', compatibility: EVIDENCE_CASE_COMPATIBILITY,
    maximumBytes: MAX_EVIDENCE_CASE_BYTES, maximumRecords: MAX_EVIDENCE_CASES, newerFormatCloses: 'workspace' }),
  review_session: definition({
    id: 'review_session',
    label: 'Saved review position',
    compatibility: REVIEW_SESSION_COMPATIBILITY,
    maximumBytes: MAX_REVIEW_SESSION_BYTES,
    maximumRecords: 1,
    newerFormatCloses: 'workspace',
  }),
  case_drafts: definition({
    id: 'case_drafts',
    label: 'Unfinished Case forms',
    compatibility: CASE_DRAFT_COMPATIBILITY,
    maximumBytes: MAX_CASE_DRAFT_STORE_BYTES,
    maximumRecords: MAX_CASE_DRAFT_RECORDS,
    newerFormatCloses: 'workspace',
  }),
  case_views: definition({
    id: 'case_views',
    label: 'Saved Case views',
    compatibility: CASE_VIEWS_COMPATIBILITY,
    maximumBytes: MAX_CASE_VIEWS_BYTES,
    maximumRecords: MAX_CASE_VIEWS,
    newerFormatCloses: 'section',
  }),
  cases: definition({
    id: 'cases',
    label: 'Cases',
    compatibility: CASE_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_CASE_STORE_BYTES,
    maximumRecords: MAX_CASES,
    newerFormatCloses: 'workspace',
  }),
  campaigns: definition({
    id: 'campaigns',
    label: 'Campaigns',
    compatibility: CAMPAIGN_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_CAMPAIGN_STORE_BYTES,
    maximumRecords: MAX_CAMPAIGNS,
    newerFormatCloses: 'workspace',
  }),
  brand_profiles: definition({
    id: 'brand_profiles',
    label: 'Brand Profiles',
    compatibility: BRAND_PROFILE_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_PROFILE_STORE_BYTES,
    maximumRecords: MAX_PROFILES,
    newerFormatCloses: 'workspace',
  }),
  watchlists: definition({
    id: 'watchlists',
    label: 'Watchlists',
    compatibility: WATCHLIST_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_WATCHLIST_READ_BYTES,
    maximumRecords: MAX_WATCHLISTS,
    newerFormatCloses: 'section',
  }),
  shortlist: definition({
    id: 'shortlist',
    label: 'Shortlist',
    compatibility: SHORTLIST_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_SHORTLIST_STORE_BYTES,
    maximumRecords: MAX_SHORTLIST_ENTRIES,
    newerFormatCloses: 'workspace',
  }),
  ct_history: definition({
    id: 'ct_history',
    label: 'Certificate Transparency history',
    compatibility: CT_HISTORY_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_CT_HISTORY_STORE_BYTES,
    maximumRecords: MAX_CT_HISTORY_SEARCHES,
    newerFormatCloses: 'workspace',
  }),
  detection_rules: definition({
    id: 'detection_rules',
    label: 'Custom rules',
    compatibility: DETECTION_RULE_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_RULE_STORE_BYTES,
    maximumRecords: MAX_DETECTION_RULES,
    newerFormatCloses: 'workspace',
  }),
  relationship_observations: definition({
    id: 'relationship_observations',
    label: 'Retained relationship observations',
    compatibility: RELATIONSHIP_OBSERVATION_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES,
    maximumRecords: MAX_RELATIONSHIP_OBSERVATIONS,
    newerFormatCloses: 'workspace',
  }),
  bulk_sessions: definition({
    id: 'bulk_sessions',
    label: 'Saved Bulk sessions',
    compatibility: BULK_SESSION_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_BULK_SESSION_STORE_BYTES,
    maximumRecords: MAX_BULK_SESSIONS,
    newerFormatCloses: 'workspace',
  }),
  website_snapshots: definition({
    id: 'website_snapshots',
    label: 'Website profile snapshots',
    compatibility: WEBSITE_SNAPSHOT_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_WEBSITE_SNAPSHOT_STORE_BYTES,
    maximumRecords: MAX_WEBSITE_SNAPSHOTS,
    newerFormatCloses: 'workspace',
  }),
  investigation_templates: definition({
    id: 'investigation_templates',
    label: 'Investigation templates',
    compatibility: INVESTIGATION_TEMPLATE_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_INVESTIGATION_TEMPLATE_STORE_BYTES,
    maximumRecords: MAX_INVESTIGATION_TEMPLATES,
    newerFormatCloses: 'section',
  }),
  bulk_review: definition({
    id: 'bulk_review',
    label: 'Bulk review views and queue state',
    compatibility: BULK_REVIEW_BROWSER_COMPATIBILITY,
    maximumBytes: MAX_BULK_REVIEW_STORE_BYTES,
    maximumRecords: MAX_BULK_REVIEW_PRESETS + MAX_BULK_REVIEW_ROWS,
    newerFormatCloses: 'workspace',
  }),
  // The IndexedDB revision is independent of the portable document version:
  // revision 1 was unreleased, while public review-state documents remain v1.
  analyst_review_state: definition({
    id: 'analyst_review_state',
    label: 'Analyst Review Item lifecycle',
    compatibility: ANALYST_REVIEW_STATE_COMPATIBILITY,
    schemaVersion: ANALYST_REVIEW_STATE_BROWSER_STORAGE_REVISION,
    minimumReadableVersion: ANALYST_REVIEW_STATE_SCHEMA_VERSION,
    maximumBytes: MAX_ANALYST_REVIEW_STATE_BYTES,
    maximumRecords: MAX_ANALYST_REVIEW_STATE_RECORDS,
    newerFormatCloses: 'workspace',
  }),
} as const);

export const BROWSER_LOCAL_COLLECTION_MANIFEST = Object.freeze(
  Object.values(BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID),
);

// Filesystem format v1 owns a single binary namespace exclusively for domain
// Cases. Keep browser sibling collections out of both its protocol and budget.
export const FILESYSTEM_COLLECTION_MANIFEST = Object.freeze(BROWSER_LOCAL_COLLECTION_MANIFEST.filter(item => item.id !== 'evidence_cases'));

// Archive membership is distinct from browser persistence. Recovery drafts and
// saved review positions and transient certificate searches remain local and are not portable sections.
export const WORKSPACE_ARCHIVE_COLLECTIONS = [
  ['cases', 'cases'],
  ['campaigns', 'campaigns'],
  ['brandProfiles', 'brand_profiles'],
  ['watchlists', 'watchlists'],
  ['shortlist', 'shortlist'],
  ['detectionRules', 'detection_rules'],
  ['relationshipObservations', 'relationship_observations'],
  ['bulkSessions', 'bulk_sessions'],
  ['websiteSnapshots', 'website_snapshots'],
  ['investigationTemplates', 'investigation_templates'],
  ['bulkReview', 'bulk_review'],
  ['analystReviewState', 'analyst_review_state'],
  ['caseViews', 'case_views'],
] as const satisfies readonly (readonly [
  string,
  keyof typeof BROWSER_LOCAL_COLLECTION_MANIFEST_BY_ID,
])[];
