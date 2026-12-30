import type { SchemaCompatibilityDescriptor } from './schema-compatibility.mts';
import {
  defineSchemaLifecycleFamily,
  type SchemaLifecycleBoundProfile,
  type SchemaLifecycleConsumerEdge,
  type SchemaLifecycleContract,
  type SchemaLifecycleFixture,
  type SchemaLifecycleHook,
  type SchemaLifecyclePrivacyProfile,
  type SchemaLifecycleSerialisationProfile,
  type SchemaLifecycleShape,
} from './schema-lifecycle.mts';
import {
  WORKSPACE_LIFECYCLE_OWNER,
  WORKSPACE_CONTRACT_OWNER,
  BRAND_PROFILE_SCHEMA,
  MAX_PROFILES,
  MAX_PROFILE_VALUES,
  MAX_CANDIDATE_OBSERVATIONS,
  MAX_CANDIDATE_MATCHES,
  MAX_CANDIDATE_SOURCES,
  MAX_CANDIDATE_EXCEPTIONS,
  MAX_CANDIDATE_EXCEPTION_HISTORY,
  MAX_BRAND_KEYWORD_CAMPAIGNS,
  MAX_BRAND_KEYWORD_CAMPAIGN_HISTORY,
  MAX_BRAND_KEYWORD_TERMS,
  MAX_WATCH_CONDITIONS,
  MAX_WATCH_CONTEXTS,
  MAX_CUSTOMER_ACTION_REFERENCES,
  CAMPAIGN_SCHEMA,
  MAX_CAMPAIGNS,
  MAX_CAMPAIGN_DOMAINS,
  WATCHLIST_SCHEMA,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_HISTORY_EVENTS,
  MAX_WATCHLIST_DOMAINS,
  MAX_WATCHLIST_OUTSTANDING_REFERENCES,
  MAX_WATCHLIST_OUTSTANDING_SETS,
  MAX_WATCHLIST_OUTSTANDING_STEPS,
  SHORTLIST_SCHEMA,
  MAX_SHORTLIST_ENTRIES,
  MAX_SHORTLIST_FACTORS,
  MAX_CT_HISTORY_SEARCHES,
  MAX_CT_HISTORY_EVENTS,
  MAX_CT_HISTORY_DOMAINS,
  MAX_CT_HISTORY_EVER_SEEN_DOMAINS,
  DETECTION_RULE_SCHEMA,
  MAX_DETECTION_RULES,
  MAX_RULE_CONDITIONS,
  RELATIONSHIP_OBSERVATION_SCHEMA,
  MAX_RELATIONSHIP_OBSERVATIONS,
  MAX_RELATIONSHIP_OBSERVATION_DOMAINS,
  MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS,
  WEBSITE_SNAPSHOT_SCHEMA,
  MAX_WEBSITE_SNAPSHOTS,
  MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN,
  BULK_SESSION_SCHEMA,
  MAX_BULK_SESSIONS,
  MAX_BULK_SESSION_ROWS,
  INVESTIGATION_TEMPLATE_SCHEMA,
  MAX_INVESTIGATION_TEMPLATES,
  BULK_REVIEW_SCHEMA,
  MAX_BULK_REVIEW_PRESETS,
  MAX_BULK_REVIEW_ROWS,
  BRAND_PROFILE_BROWSER_STORE_LIFECYCLE_SCHEMA,
  CAMPAIGN_BROWSER_STORE_LIFECYCLE_SCHEMA,
  WATCHLIST_BROWSER_STORE_LIFECYCLE_SCHEMA,
  SHORTLIST_BROWSER_STORE_LIFECYCLE_SCHEMA,
  CT_HISTORY_BROWSER_STORE_LIFECYCLE_SCHEMA,
  DETECTION_RULE_BROWSER_STORE_LIFECYCLE_SCHEMA,
  RELATIONSHIP_OBSERVATION_BROWSER_STORE_LIFECYCLE_SCHEMA,
  WEBSITE_SNAPSHOT_BROWSER_STORE_LIFECYCLE_SCHEMA,
  BULK_SESSION_BROWSER_STORE_LIFECYCLE_SCHEMA,
  INVESTIGATION_TEMPLATE_BROWSER_STORE_LIFECYCLE_SCHEMA,
  BULK_REVIEW_BROWSER_STORE_LIFECYCLE_SCHEMA,
  BRAND_PROFILE_BROWSER_COMPATIBILITY,
  CAMPAIGN_BROWSER_COMPATIBILITY,
  WATCHLIST_BROWSER_COMPATIBILITY,
  SHORTLIST_BROWSER_COMPATIBILITY,
  CT_HISTORY_BROWSER_COMPATIBILITY,
  DETECTION_RULE_BROWSER_COMPATIBILITY,
  RELATIONSHIP_OBSERVATION_BROWSER_COMPATIBILITY,
  WEBSITE_SNAPSHOT_BROWSER_COMPATIBILITY,
  BULK_SESSION_BROWSER_COMPATIBILITY,
  INVESTIGATION_TEMPLATE_BROWSER_COMPATIBILITY,
  BULK_REVIEW_BROWSER_COMPATIBILITY,
  BRAND_PROFILE_EXPORT_COMPATIBILITY,
  CAMPAIGN_EXPORT_COMPATIBILITY,
  WATCHLIST_EXPORT_COMPATIBILITY,
  SHORTLIST_EXPORT_COMPATIBILITY,
  DETECTION_RULE_EXPORT_COMPATIBILITY,
  RELATIONSHIP_OBSERVATION_EXPORT_COMPATIBILITY,
  WEBSITE_SNAPSHOT_EXPORT_COMPATIBILITY,
  BULK_SESSION_EXPORT_COMPATIBILITY,
  INVESTIGATION_TEMPLATE_EXPORT_COMPATIBILITY,
  BULK_REVIEW_EXPORT_COMPATIBILITY,
  WORKSPACE_PORTABILITY_COMPATIBILITY,
} from './workspace-portability.mts';

type WorkspaceLifecycleItemBound = Readonly<{
  id: string;
  path: string;
  maximum: number;
  handling: 'drop_value' | 'reject' | 'truncate';
}>;

type WorkspaceLifecyclePortableDefinition = Readonly<{
  descriptor: SchemaCompatibilityDescriptor;
  schema: string;
  builder: string;
  merger: string;
  serializerHookId: 'workspace.portable.json' | 'workspace.portable.json-line' | 'workspace.portable.archive-section' | 'workspace.portable.watchlist-json';
  indentSpaces: 0 | 2;
  compactFallback?: true;
  terminalLf: boolean;
}>;

type WorkspaceLifecycleDefinition = Readonly<{
  slug: string;
  browserDescriptor: SchemaCompatibilityDescriptor;
  browserSchema: string;
  collectionKey: string;
  module: string;
  normalizer: string;
  serializer: string;
  itemBounds: readonly WorkspaceLifecycleItemBound[];
  portable: WorkspaceLifecyclePortableDefinition | null;
}>;

const WORKSPACE_LIFECYCLE_DEFINITIONS: readonly WorkspaceLifecycleDefinition[] = Object.freeze([
  {
    slug: 'brand',
    browserDescriptor: BRAND_PROFILE_BROWSER_COMPATIBILITY,
    browserSchema: BRAND_PROFILE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'profiles',
    module: 'packages/workspace/brand-profile-model.mts',
    normalizer: 'normalizeBrandProfileStore',
    serializer: 'serializeBrandProfileStore',
    itemBounds: [
      { id: 'profiles', path: 'profiles', maximum: MAX_PROFILES, handling: 'truncate' },
      { id: 'profile-values', path: 'profiles[].values', maximum: MAX_PROFILE_VALUES, handling: 'truncate' },
      { id: 'candidate-observations', path: 'profiles[].candidateObservations', maximum: MAX_CANDIDATE_OBSERVATIONS, handling: 'truncate' },
      { id: 'candidate-matches', path: 'profiles[].candidateObservations[].matches', maximum: MAX_CANDIDATE_MATCHES, handling: 'reject' },
      { id: 'candidate-sources', path: 'profiles[].candidateObservations[].sources', maximum: MAX_CANDIDATE_SOURCES, handling: 'reject' },
      { id: 'candidate-exceptions', path: 'profiles[].candidateExceptions', maximum: MAX_CANDIDATE_EXCEPTIONS, handling: 'truncate' },
      { id: 'exception-history', path: 'profiles[].candidateExceptions[].history', maximum: MAX_CANDIDATE_EXCEPTION_HISTORY, handling: 'truncate' },
      { id: 'keyword-campaigns', path: 'profiles[].keywordCampaigns', maximum: MAX_BRAND_KEYWORD_CAMPAIGNS, handling: 'reject' },
      { id: 'keyword-campaign-history', path: 'profiles[].keywordCampaigns[].history', maximum: MAX_BRAND_KEYWORD_CAMPAIGN_HISTORY, handling: 'reject' },
      { id: 'keyword-positive-terms', path: 'profiles[].keywordCampaigns[].positiveTerms', maximum: MAX_BRAND_KEYWORD_TERMS, handling: 'reject' },
      { id: 'keyword-negative-terms', path: 'profiles[].keywordCampaigns[].negativeTerms', maximum: MAX_BRAND_KEYWORD_TERMS, handling: 'reject' },
      { id: 'customer-action-references', path: 'profiles[].customerActionReferences', maximum: MAX_CUSTOMER_ACTION_REFERENCES, handling: 'reject' },
    ],
    portable: {
      descriptor: BRAND_PROFILE_EXPORT_COMPATIBILITY,
      schema: BRAND_PROFILE_SCHEMA,
      builder: 'buildBrandProfileExport',
      merger: 'mergeBrandProfiles',
      serializerHookId: 'workspace.portable.json',
      indentSpaces: 2,
      terminalLf: false,
    },
  },
  {
    slug: 'campaign',
    browserDescriptor: CAMPAIGN_BROWSER_COMPATIBILITY,
    browserSchema: CAMPAIGN_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'campaigns',
    module: 'packages/workspace/campaign-model.mts',
    normalizer: 'normalizeCampaignStore',
    serializer: 'serializeCampaignStore',
    itemBounds: [
      { id: 'campaigns', path: 'campaigns', maximum: MAX_CAMPAIGNS, handling: 'truncate' },
      { id: 'domains', path: 'campaigns[].domains', maximum: MAX_CAMPAIGN_DOMAINS, handling: 'truncate' },
    ],
    portable: {
      descriptor: CAMPAIGN_EXPORT_COMPATIBILITY,
      schema: CAMPAIGN_SCHEMA,
      builder: 'buildCampaignExport',
      merger: 'mergeCampaigns',
      serializerHookId: 'workspace.portable.json',
      indentSpaces: 2,
      terminalLf: false,
    },
  },
  {
    slug: 'watchlist',
    browserDescriptor: WATCHLIST_BROWSER_COMPATIBILITY,
    browserSchema: WATCHLIST_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'watchlists',
    module: 'packages/workspace/watchlist-store.mts',
    normalizer: 'normalizeWatchlistStore',
    serializer: 'serializeWatchlistStore',
    itemBounds: [
      { id: 'watchlists', path: 'watchlists', maximum: MAX_WATCHLISTS, handling: 'truncate' },
      { id: 'domains', path: 'watchlists[].results', maximum: MAX_WATCHLIST_DOMAINS, handling: 'drop_value' },
      { id: 'history', path: 'watchlists[].history', maximum: MAX_WATCHLIST_HISTORY_EVENTS, handling: 'truncate' },
      { id: 'domain-contexts', path: 'watchlists[].domainMetadata', maximum: MAX_WATCHLIST_DOMAINS, handling: 'reject' },
      { id: 'brand-contexts', path: 'watchlists[].domainMetadata[].contexts', maximum: MAX_WATCH_CONTEXTS, handling: 'truncate' },
      { id: 'watch-conditions', path: 'watchlists[].domainMetadata[].contexts[].conditions', maximum: MAX_WATCH_CONDITIONS, handling: 'truncate' },
      { id: 'outstanding-domains', path: 'watchlists[].outstanding.members', maximum: MAX_WATCHLIST_DOMAINS, handling: 'reject' },
      { id: 'outstanding-values', path: 'watchlists[].outstanding.members[].changes[].steps', maximum: MAX_WATCHLIST_OUTSTANDING_STEPS, handling: 'drop_value' },
      { id: 'outstanding-references', path: 'watchlists[].outstanding.members[].reviews[].settled.ids', maximum: MAX_WATCHLIST_OUTSTANDING_REFERENCES, handling: 'truncate' },
      { id: 'outstanding-sets', path: 'watchlists[].outstanding.members[].sets', maximum: MAX_WATCHLIST_OUTSTANDING_SETS, handling: 'truncate' },
    ],
    portable: {
      descriptor: WATCHLIST_EXPORT_COMPATIBILITY,
      schema: WATCHLIST_SCHEMA,
      builder: 'buildWatchlistExport',
      merger: 'mergeWatchlistStores',
      serializerHookId: 'workspace.portable.watchlist-json',
      indentSpaces: 2,
      compactFallback: true,
      terminalLf: false,
    },
  },
  {
    slug: 'shortlist',
    browserDescriptor: SHORTLIST_BROWSER_COMPATIBILITY,
    browserSchema: SHORTLIST_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'entries',
    module: 'packages/workspace/shortlist-model.mts',
    normalizer: 'normalizeShortlistStore',
    serializer: 'serializeShortlistStore',
    itemBounds: [
      { id: 'entries', path: 'entries', maximum: MAX_SHORTLIST_ENTRIES, handling: 'truncate' },
      { id: 'factors', path: 'entries[].riskFactors', maximum: MAX_SHORTLIST_FACTORS, handling: 'truncate' },
    ],
    portable: {
      descriptor: SHORTLIST_EXPORT_COMPATIBILITY,
      schema: SHORTLIST_SCHEMA,
      builder: 'buildShortlistExport',
      merger: 'mergeShortlistStores',
      serializerHookId: 'workspace.portable.json',
      indentSpaces: 2,
      terminalLf: false,
    },
  },
  {
    slug: 'ct',
    browserDescriptor: CT_HISTORY_BROWSER_COMPATIBILITY,
    browserSchema: CT_HISTORY_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'entries',
    module: 'packages/workspace/ct-history.mts',
    normalizer: 'normalizeCtHistoryStore',
    serializer: 'serializeCtHistoryStore',
    itemBounds: [
      { id: 'searches', path: 'entries', maximum: MAX_CT_HISTORY_SEARCHES, handling: 'truncate' },
      { id: 'events', path: 'entries[].history', maximum: MAX_CT_HISTORY_EVENTS, handling: 'truncate' },
      { id: 'domains', path: 'entries[].domains', maximum: MAX_CT_HISTORY_DOMAINS, handling: 'truncate' },
      { id: 'ever-seen-domains', path: 'entries[].everSeenDomains', maximum: MAX_CT_HISTORY_EVER_SEEN_DOMAINS, handling: 'truncate' },
    ],
    portable: null,
  },
  {
    slug: 'detection',
    browserDescriptor: DETECTION_RULE_BROWSER_COMPATIBILITY,
    browserSchema: DETECTION_RULE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'rules',
    module: 'packages/workspace/detection-rule-model.mts',
    normalizer: 'normalizeDetectionRuleStore',
    serializer: 'serializeDetectionRuleStore',
    itemBounds: [
      { id: 'rules', path: 'rules', maximum: MAX_DETECTION_RULES, handling: 'truncate' },
      { id: 'conditions', path: 'rules[].conditions', maximum: MAX_RULE_CONDITIONS, handling: 'truncate' },
    ],
    portable: {
      descriptor: DETECTION_RULE_EXPORT_COMPATIBILITY,
      schema: DETECTION_RULE_SCHEMA,
      builder: 'buildDetectionRuleExport',
      merger: 'mergeDetectionRules',
      serializerHookId: 'workspace.portable.json',
      indentSpaces: 2,
      terminalLf: false,
    },
  },
  {
    slug: 'relationship',
    browserDescriptor: RELATIONSHIP_OBSERVATION_BROWSER_COMPATIBILITY,
    browserSchema: RELATIONSHIP_OBSERVATION_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'observations',
    module: 'packages/workspace/relationship-observation-model.mts',
    normalizer: 'normalizeRelationshipObservationStore',
    serializer: 'serializeRelationshipObservationStore',
    itemBounds: [
      { id: 'observations', path: 'observations', maximum: MAX_RELATIONSHIP_OBSERVATIONS, handling: 'truncate' },
      { id: 'domains', path: 'observations[].domains', maximum: MAX_RELATIONSHIP_OBSERVATION_DOMAINS, handling: 'truncate' },
      { id: 'limitations', path: 'observations[].limitations', maximum: MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS, handling: 'truncate' },
    ],
    portable: {
      descriptor: RELATIONSHIP_OBSERVATION_EXPORT_COMPATIBILITY,
      schema: RELATIONSHIP_OBSERVATION_SCHEMA,
      builder: 'buildRelationshipObservationExport',
      merger: 'mergeRelationshipObservations',
      serializerHookId: 'workspace.portable.archive-section',
      indentSpaces: 0,
      terminalLf: false,
    },
  },
  {
    slug: 'website',
    browserDescriptor: WEBSITE_SNAPSHOT_BROWSER_COMPATIBILITY,
    browserSchema: WEBSITE_SNAPSHOT_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'snapshots',
    module: 'packages/workspace/website-snapshot-model.mts',
    normalizer: 'normalizeWebsiteSnapshotStore',
    serializer: 'serializeWebsiteSnapshotStore',
    itemBounds: [
      { id: 'snapshots', path: 'snapshots', maximum: MAX_WEBSITE_SNAPSHOTS, handling: 'truncate' },
      { id: 'snapshots-per-domain', path: 'snapshotsByDomain', maximum: MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN, handling: 'truncate' },
    ],
    portable: {
      descriptor: WEBSITE_SNAPSHOT_EXPORT_COMPATIBILITY,
      schema: WEBSITE_SNAPSHOT_SCHEMA,
      builder: 'buildWebsiteSnapshotExport',
      merger: 'mergeWebsiteSnapshots',
      serializerHookId: 'workspace.portable.json',
      indentSpaces: 2,
      terminalLf: false,
    },
  },
  {
    slug: 'bulk',
    browserDescriptor: BULK_SESSION_BROWSER_COMPATIBILITY,
    browserSchema: BULK_SESSION_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'sessions',
    module: 'packages/workspace/bulk-session-model.mts',
    normalizer: 'normalizeBulkSessionStore',
    serializer: 'serializeBulkSessionStore',
    itemBounds: [
      { id: 'sessions', path: 'sessions', maximum: MAX_BULK_SESSIONS, handling: 'truncate' },
      { id: 'rows', path: 'sessions[].results', maximum: MAX_BULK_SESSION_ROWS, handling: 'truncate' },
    ],
    portable: {
      descriptor: BULK_SESSION_EXPORT_COMPATIBILITY,
      schema: BULK_SESSION_SCHEMA,
      builder: 'buildBulkSessionExport',
      merger: 'mergeBulkSessions',
      serializerHookId: 'workspace.portable.json-line',
      indentSpaces: 2,
      terminalLf: true,
    },
  },
  {
    slug: 'template',
    browserDescriptor: INVESTIGATION_TEMPLATE_BROWSER_COMPATIBILITY,
    browserSchema: INVESTIGATION_TEMPLATE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'templates',
    module: 'packages/workspace/investigation-template-model.mts',
    normalizer: 'normalizeInvestigationTemplateStore',
    serializer: 'serializeInvestigationTemplateStore',
    itemBounds: [
      { id: 'templates', path: 'templates', maximum: MAX_INVESTIGATION_TEMPLATES, handling: 'truncate' },
    ],
    portable: {
      descriptor: INVESTIGATION_TEMPLATE_EXPORT_COMPATIBILITY,
      schema: INVESTIGATION_TEMPLATE_SCHEMA,
      builder: 'buildInvestigationTemplateExport',
      merger: 'mergeInvestigationTemplates',
      serializerHookId: 'workspace.portable.json-line',
      indentSpaces: 2,
      terminalLf: true,
    },
  },
  {
    slug: 'review',
    browserDescriptor: BULK_REVIEW_BROWSER_COMPATIBILITY,
    browserSchema: BULK_REVIEW_BROWSER_STORE_LIFECYCLE_SCHEMA,
    collectionKey: 'presets',
    module: 'packages/workspace/bulk-review-model.mts',
    normalizer: 'normalizeBulkReviewStore',
    serializer: 'serializeBulkReviewStore',
    itemBounds: [
      { id: 'presets', path: 'presets', maximum: MAX_BULK_REVIEW_PRESETS, handling: 'truncate' },
      { id: 'rows', path: 'rows', maximum: MAX_BULK_REVIEW_ROWS, handling: 'truncate' },
    ],
    portable: {
      descriptor: BULK_REVIEW_EXPORT_COMPATIBILITY,
      schema: BULK_REVIEW_SCHEMA,
      builder: 'buildBulkReviewExport',
      merger: 'mergeBulkReviewStores',
      serializerHookId: 'workspace.portable.archive-section',
      indentSpaces: 0,
      terminalLf: false,
    },
  },
]);

const WORKSPACE_LIFECYCLE_FIXTURE_SOURCE: readonly Pick<SchemaLifecycleFixture, 'id' | 'path' | 'bytes' | 'sha256' | 'schema' | 'version'>[] = Object.freeze([
  { id: 'workspace.browser.brand.v12', path: 'test/fixtures/workspace-lifecycle/browser-brand-v12.json', bytes: 38, sha256: '300d954ba657c8ae28b9f3c0ad060486d89a60d66a71cf260bef6d7584551efa', schema: 'whoisleuth.browser.brand-profile-store', version: 12 },
  { id: 'workspace.portable.brand.v12', path: 'test/fixtures/workspace-lifecycle/portable-brand-v12.json', bytes: 123, sha256: 'f5101ceb429abee4c1c8a1b857ca2d8d5eb2615e02b2f54be5c3f60933a7c056', schema: 'whoisleuth.brand-profiles', version: 12 },
  { id: 'workspace.browser.brand.v11', path: 'test/fixtures/workspace-lifecycle/browser-brand-v11.json', bytes: 38, sha256: 'c727cd501774f0f89a39f399a01216065b6ed7048bfed97bbcdaf10e651a7133', schema: 'whoisleuth.browser.brand-profile-store', version: 11 },
  { id: 'workspace.portable.brand.v11', path: 'test/fixtures/workspace-lifecycle/portable-brand-v11.json', bytes: 123, sha256: 'c5023e1eebe187cf355c4fb53b7d8a755dc0ffb01a3deeb9b9dd7032007933d9', schema: 'whoisleuth.brand-profiles', version: 11 },
  { id: 'workspace.browser.watchlist.v8', path: 'test/fixtures/workspace-lifecycle/browser-watchlist-v8.json', bytes: 76, sha256: '41426e97e654ba8198966aa10fb8dda7cab28087f4f86e5da38081841ebf28fd', schema: 'whoisleuth.browser.watchlist-store', version: 8 },
  { id: 'workspace.portable.watchlist.v8', path: 'test/fixtures/workspace-lifecycle/portable-watchlist-v8.json', bytes: 120, sha256: '1df0959ea29a9e748e62a6b50df7fc35a1e6bd7f1f9d8915ac633e55de5b7f51', schema: 'whoisleuth.watchlists', version: 8 },
  { id: 'workspace.browser.watchlist.v9', path: 'test/fixtures/workspace-lifecycle/browser-watchlist-v9.json', bytes: 76, sha256: '2cfca9ba8c54d5fe9bea09d01e762b6b2921f767b9effb5f5fa25cef1add912e', schema: 'whoisleuth.browser.watchlist-store', version: 9 },
  { id: 'workspace.portable.watchlist.v9', path: 'test/fixtures/workspace-lifecycle/portable-watchlist-v9.json', bytes: 120, sha256: '0d73a515ca554a5672c2edaa902f3aef8e93f01bf426030384f3f37444d22dd6', schema: 'whoisleuth.watchlists', version: 9 },
  { id: 'workspace.browser.watchlist.v7', path: 'test/fixtures/workspace-lifecycle/browser-watchlist-v7.json', bytes: 76, sha256: '37695a413c848e23615fd354c345fb23be2ac081218dc6713d49355c2c38cb8e', schema: 'whoisleuth.browser.watchlist-store', version: 7 },
  { id: 'workspace.portable.watchlist.v7', path: 'test/fixtures/workspace-lifecycle/portable-watchlist-v7.json', bytes: 120, sha256: '5474993402358e5015ac4022f4fa74a0ffea20b4b347a0544986e952a9f67cb9', schema: 'whoisleuth.watchlists', version: 7 },
  { id: 'workspace.browser.watchlist.v6', path: 'test/fixtures/workspace-lifecycle/browser-watchlist-v6.json', bytes: 76, sha256: '16df0f813b17f1765862f5c2ff41c2db9c7d6d76e75f24746aa6d75b59d3f02e', schema: 'whoisleuth.browser.watchlist-store', version: 6 },
  { id: 'workspace.portable.watchlist.v6', path: 'test/fixtures/workspace-lifecycle/portable-watchlist-v6.json', bytes: 120, sha256: 'ced22d0d16e839e0b4625f8799eef30a776908abf3af998de6fad5b549898987', schema: 'whoisleuth.watchlists', version: 6 },
  { id: 'workspace.browser.brand.v10', path: 'test/fixtures/workspace-lifecycle/browser-brand-v10.json', bytes: 38, sha256: 'bebf3a72ba57c06246e6169ebd9a597eb5b867508db85e1db0e3d763bc0839bc', schema: 'whoisleuth.browser.brand-profile-store', version: 10 },
  { id: 'workspace.portable.brand.v10', path: 'test/fixtures/workspace-lifecycle/portable-brand-v10.json', bytes: 123, sha256: '85cd7c58696f8219484ac88210ad7ab4a0ad1c9798e8cb02ff6ebb3fd2c82d8a', schema: 'whoisleuth.brand-profiles', version: 10 },
  { id: 'workspace.browser.watchlist.v5', path: 'test/fixtures/workspace-lifecycle/browser-watchlist-v5.json', bytes: 76, sha256: '11eabd20f952611307a5c84291c7892c15d3748f7ada5549813e1d705967c2c0', schema: 'whoisleuth.browser.watchlist-store', version: 5 },
  { id: 'workspace.portable.watchlist.v5', path: 'test/fixtures/workspace-lifecycle/portable-watchlist-v5.json', bytes: 120, sha256: '732d4bda46e907bdd4d343ce36999a2787a0057029ee4dba0c4ef462f2822fed', schema: 'whoisleuth.watchlists', version: 5 },
  {
    id: 'workspace.browser.detection.v2', path: 'test/fixtures/workspace-lifecycle/browser-detection-v2.json',
    bytes: 34, sha256: '2db6ae8eb9d24cb86924a7020c6f3eebfa41b5fc5848a53e239465db622c2312',
    schema: 'whoisleuth.browser.detection-rule-store', version: 2,
  },
  {
    id: 'workspace.portable.detection.v2', path: 'test/fixtures/workspace-lifecycle/portable-detection-v2.json',
    bytes: 293, sha256: 'bf4409e18ef0b721f5a7e2f14a06f2fada88287114ec17775fef42e7ed38072a',
    schema: 'whoisleuth.detection-rules', version: 2,
  },
  {
    id: 'workspace.browser.bulk.v8', path: 'test/fixtures/workspace-lifecycle/browser-bulk-v8.json',
    bytes: 77, sha256: '65b009738a995bd539cdeb9999d67b9ae74b1439f237b3836b961dc39bed5463',
    schema: 'whoisleuth.browser.bulk-session-store', version: 8,
  },
  {
    id: 'workspace.portable.bulk.v8', path: 'test/fixtures/workspace-lifecycle/portable-bulk-v8.json',
    bytes: 338, sha256: '2b4341e70ed074c249b3dcc55034a08ba6e5979cf64f3e60fbea3aff2c0694e0',
    schema: 'whoisleuth.bulk-sessions', version: 8,
  },
  {
    id: 'workspace.browser.bulk.v7', path: 'test/fixtures/workspace-lifecycle/browser-bulk-v7.json',
    bytes: 77, sha256: '6b02cbd48a939a34d8f292da2b6bc8e8b59f3ed1b9c106a8e9e271ec0e949459',
    schema: 'whoisleuth.browser.bulk-session-store', version: 7,
  },
  {
    id: 'workspace.portable.bulk.v7', path: 'test/fixtures/workspace-lifecycle/portable-bulk-v7.json',
    bytes: 338, sha256: 'f7e14d866eeb4e94b5390086e278348bfa0610ace72776fee4fbf24871ab3393',
    schema: 'whoisleuth.bulk-sessions', version: 7,
  },
  {
    id: 'workspace.browser.watchlist.v4', path: 'test/fixtures/workspace-lifecycle/browser-watchlist-v4.json',
    bytes: 76, sha256: '059930ee54d1bc65ac68ef6d3a8ac8cd8e53f682fe9a857512e2b6c57e93d5fe',
    schema: 'whoisleuth.browser.watchlist-store', version: 4,
  },
  {
    id: 'workspace.portable.watchlist.v4', path: 'test/fixtures/workspace-lifecycle/portable-watchlist-v4.json',
    bytes: 120, sha256: '496f1ec39add1d3fe080ad8f9f991639cfbbe659ddb1c58932ac6ff563ce32aa',
    schema: 'whoisleuth.watchlists', version: 4,
  },
  {
    id: 'workspace.browser.watchlist.v3', path: 'test/fixtures/workspace-lifecycle/browser-watchlist-v3.json',
    bytes: 76, sha256: '740246c1666c332ae907a5b40364e03a4f008484fce7b1c6dce8082a6ac7b654',
    schema: 'whoisleuth.browser.watchlist-store', version: 3,
  },
  {
    id: 'workspace.portable.watchlist.v3', path: 'test/fixtures/workspace-lifecycle/portable-watchlist-v3.json',
    bytes: 120, sha256: 'ad07c8a530c369b49192bd3d8dde1b17c58b737da4e3d00a834a64be6aa429bf',
    schema: 'whoisleuth.watchlists', version: 3,
  },
  {
    id: 'workspace.browser.bulk.v6', path: 'test/fixtures/workspace-lifecycle/browser-bulk-v6.json',
    bytes: 77, sha256: '811ef0b05415f19dc7bd940a4786d53a6398121cbb7cd060fcd6d21ed562487b',
    schema: 'whoisleuth.browser.bulk-session-store', version: 6,
  },
  {
    id: 'workspace.portable.bulk.v6', path: 'test/fixtures/workspace-lifecycle/portable-bulk-v6.json',
    bytes: 338, sha256: 'ec7f6445cf42c013163ea835d5f919213b69978124d6883c1f10d62a0868235f',
    schema: 'whoisleuth.bulk-sessions', version: 6,
  },
  {
    "id": "workspace.browser.brand.v6",
    "path": "test/fixtures/workspace-lifecycle/browser-brand-v6.json",
    "bytes": 37,
    "sha256": "624d0b889df19b0f1abfd4026a4dd868003188ed4f4294f6e912589255847df9",
    "schema": "whoisleuth.browser.brand-profile-store",
    "version": 6
  },
  {
    "id": "workspace.browser.brand.v7",
    "path": "test/fixtures/workspace-lifecycle/browser-brand-v7.json",
    "bytes": 37,
    "sha256": "c866b2aff3dad05236114e96d3997a1c6af571658b38faa6aeb3c224d125a46b",
    "schema": "whoisleuth.browser.brand-profile-store",
    "version": 7
  },
  {
    "id": "workspace.browser.brand.v8",
    "path": "test/fixtures/workspace-lifecycle/browser-brand-v8.json",
    "bytes": 37,
    "sha256": "6c2310d9da626cb8acd88a47ccb60fa46051a63b23675cdc4801794ec5cc52e3",
    "schema": "whoisleuth.browser.brand-profile-store",
    "version": 8
  },
  {
    "id": "workspace.browser.bulk.v4",
    "path": "test/fixtures/workspace-lifecycle/browser-bulk-v4.json",
    "bytes": 77,
    "sha256": "605442d181a35a1809edb2ff0b5be17920d52f04276cacaf1786dcc41d3c96ec",
    "schema": "whoisleuth.browser.bulk-session-store",
    "version": 4
  },
  {
    "id": "workspace.browser.bulk.v5",
    "path": "test/fixtures/workspace-lifecycle/browser-bulk-v5.json",
    "bytes": 77,
    "sha256": "fca31e3190ff54669c06e14e9785f6d2e504ccbf837eb57caa881b5a8874ebfe",
    "schema": "whoisleuth.browser.bulk-session-store",
    "version": 5
  },
  {
    "id": "workspace.browser.campaign.v1",
    "path": "test/fixtures/workspace-lifecycle/browser-campaign-v1.json",
    "bytes": 38,
    "sha256": "c9f2a2f619c6237230e609a68c895c819472eba644ac4185b3eac3af256c7709",
    "schema": "whoisleuth.browser.campaign-store",
    "version": 1
  },
  {
    "id": "workspace.browser.ct.v3",
    "path": "test/fixtures/workspace-lifecycle/browser-ct-v3.json",
    "bytes": 36,
    "sha256": "48e7de97a1b64878f450f12238f7c9f5a41b85e07db3b86b0bc95ca5a5630685",
    "schema": "whoisleuth.browser.ct-history-store",
    "version": 3
  },
  {
    "id": "workspace.browser.detection.v1",
    "path": "test/fixtures/workspace-lifecycle/browser-detection-v1.json",
    "bytes": 34,
    "sha256": "8772df49af2416bdf2f4881dd6f70452b3a0a8c31cf93f4aa1d7cb40ba0537a4",
    "schema": "whoisleuth.browser.detection-rule-store",
    "version": 1
  },
  {
    "id": "workspace.browser.relationship.v1",
    "path": "test/fixtures/workspace-lifecycle/browser-relationship-v1.json",
    "bytes": 41,
    "sha256": "d26f28d5d0a654c2b2eab004f2e1a72c05845f433e8b47716f416b7271142668",
    "schema": "whoisleuth.browser.relationship-observation-store",
    "version": 1
  },
  {
    "id": "workspace.browser.relationship.v2",
    "path": "test/fixtures/workspace-lifecycle/browser-relationship-v2.json",
    "bytes": 41,
    "sha256": "951dbf0861636b4cf1389e954eb55e81e19dd94a6bf83236ed127f288788f564",
    "schema": "whoisleuth.browser.relationship-observation-store",
    "version": 2
  },
  {
    "id": "workspace.browser.review.v1",
    "path": "test/fixtures/workspace-lifecycle/browser-review-v1.json",
    "bytes": 88,
    "sha256": "9da86165eee183509ad3770b4f7bcf5296040c16ac108024e10b97c54c653609",
    "schema": "whoisleuth.browser.bulk-review-store",
    "version": 1
  },
  {
    "id": "workspace.browser.review.v2",
    "path": "test/fixtures/workspace-lifecycle/browser-review-v2.json",
    "bytes": 88,
    "sha256": "2e22d70101443016b12803835d29ce35cd61a513c70976af1fca1c5de18e222d",
    "schema": "whoisleuth.browser.bulk-review-store",
    "version": 2
  },
  {
    "id": "workspace.browser.shortlist.v3",
    "path": "test/fixtures/workspace-lifecycle/browser-shortlist-v3.json",
    "bytes": 72,
    "sha256": "8ee7f00e2cdd899893549823df9699cf800a392e8a74cbe2907d2a8b2340ebca",
    "schema": "whoisleuth.browser.shortlist-store",
    "version": 3
  },
  {
    "id": "workspace.browser.template.v2",
    "path": "test/fixtures/workspace-lifecycle/browser-template-v2.json",
    "bytes": 88,
    "sha256": "52c1a5a671bf3bd0d052fb7c75d746ed3527898b18ba6532fa9103bd240920aa",
    "schema": "whoisleuth.browser.investigation-template-store",
    "version": 2
  },
  {
    "id": "workspace.browser.template.v3",
    "path": "test/fixtures/workspace-lifecycle/browser-template-v3.json",
    "bytes": 88,
    "sha256": "70a6dfe2c27c75d86c74a9dfe05148c3186be68191002cbea8c18816a64792c9",
    "schema": "whoisleuth.browser.investigation-template-store",
    "version": 3
  },
  {
    "id": "workspace.browser.watchlist.v2",
    "path": "test/fixtures/workspace-lifecycle/browser-watchlist-v2.json",
    "bytes": 76,
    "sha256": "230e7b6c83659a096e2ccd0da251558088f38b24e438c713bba1012fea788b2c",
    "schema": "whoisleuth.browser.watchlist-store",
    "version": 2
  },
  {
    "id": "workspace.browser.website.v4",
    "path": "test/fixtures/workspace-lifecycle/browser-website-v4.json",
    "bytes": 90,
    "sha256": "b6f1aa0f80fa902c085d831c7bb3334b7c95db49906ffc8dd452173f423b85a4",
    "schema": "whoisleuth.browser.website-snapshot-store",
    "version": 4
  },
  {
    "id": "workspace.browser.website.v5",
    "path": "test/fixtures/workspace-lifecycle/browser-website-v5.json",
    "bytes": 90,
    "sha256": "16550a8c24d5c7bcfe271086071fee7f3392279990cc6fe91e3b9c95f07d0759",
    "schema": "whoisleuth.browser.website-snapshot-store",
    "version": 5
  },
  {
    "id": "workspace.portable.brand.v6",
    "path": "test/fixtures/workspace-lifecycle/portable-brand-v6.json",
    "bytes": 122,
    "sha256": "19e8ab9772bcb07d989249576feab1d71a1a62d401a1a1a7cecf1c65cd7d5f80",
    "schema": "whoisleuth.brand-profiles",
    "version": 6
  },
  {
    "id": "workspace.portable.brand.v7",
    "path": "test/fixtures/workspace-lifecycle/portable-brand-v7.json",
    "bytes": 122,
    "sha256": "49db0b0a2d5c00da9dc55fd5b03702d7412550e17329b917567acf6c4ec3ebb9",
    "schema": "whoisleuth.brand-profiles",
    "version": 7
  },
  {
    "id": "workspace.portable.brand.v8",
    "path": "test/fixtures/workspace-lifecycle/portable-brand-v8.json",
    "bytes": 122,
    "sha256": "4e4af17a0e19cb841ea50fe150caa3de79b978311b51a334ed7f6f3d2e1c6a1c",
    "schema": "whoisleuth.brand-profiles",
    "version": 8
  },
  {
    "id": "workspace.portable.bulk.v4",
    "path": "test/fixtures/workspace-lifecycle/portable-bulk-v4.json",
    "bytes": 338,
    "sha256": "5b3adc2e58c2e47399cf8c0634225dd6cad18d6189d55520603b914a6e719785",
    "schema": "whoisleuth.bulk-sessions",
    "version": 4
  },
  {
    "id": "workspace.portable.bulk.v5",
    "path": "test/fixtures/workspace-lifecycle/portable-bulk-v5.json",
    "bytes": 338,
    "sha256": "c58b685ef707b713a08c5ae5986128d2ed1162646f84d926316de194b2b67232",
    "schema": "whoisleuth.bulk-sessions",
    "version": 5
  },
  {
    "id": "workspace.portable.campaign.v1",
    "path": "test/fixtures/workspace-lifecycle/portable-campaign-v1.json",
    "bytes": 281,
    "sha256": "2a0618a9f639cd8375eb46f9bdd5fc9fbb5d8f9ce347f1b93c2d760a91162ccd",
    "schema": "whoisleuth.campaigns",
    "version": 1
  },
  {
    "id": "workspace.portable.detection.v1",
    "path": "test/fixtures/workspace-lifecycle/portable-detection-v1.json",
    "bytes": 293,
    "sha256": "0c1306057547a5bf4a5c8c37f5bfaf9195a15a4971adc8e5c9085e8e87946508",
    "schema": "whoisleuth.detection-rules",
    "version": 1
  },
  {
    "id": "workspace.portable.relationship.v1",
    "path": "test/fixtures/workspace-lifecycle/portable-relationship-v1.json",
    "bytes": 363,
    "sha256": "d16411297ec5be4eb0c87dbc36e1ed34e55ef3699084af2d5f18d76b042d398a",
    "schema": "whoisleuth.relationship-observations",
    "version": 1
  },
  {
    "id": "workspace.portable.relationship.v2",
    "path": "test/fixtures/workspace-lifecycle/portable-relationship-v2.json",
    "bytes": 363,
    "sha256": "28322f41c059a060e77673e4aad0d9d5b7b1f6021eefcf5bfed9426588345fdf",
    "schema": "whoisleuth.relationship-observations",
    "version": 2
  },
  {
    "id": "workspace.portable.review.v1",
    "path": "test/fixtures/workspace-lifecycle/portable-review-v1.json",
    "bytes": 88,
    "sha256": "9da86165eee183509ad3770b4f7bcf5296040c16ac108024e10b97c54c653609",
    "schema": "whoisleuth.bulk-review",
    "version": 1
  },
  {
    "id": "workspace.portable.review.v2",
    "path": "test/fixtures/workspace-lifecycle/portable-review-v2.json",
    "bytes": 88,
    "sha256": "2e22d70101443016b12803835d29ce35cd61a513c70976af1fca1c5de18e222d",
    "schema": "whoisleuth.bulk-review",
    "version": 2
  },
  {
    "id": "workspace.portable.shortlist.v3",
    "path": "test/fixtures/workspace-lifecycle/portable-shortlist-v3.json",
    "bytes": 116,
    "sha256": "282569f92d9dc0cd0ef3fdca985ba066e7003477398c2aea64149a036e00e627",
    "schema": "whoisleuth.shortlist",
    "version": 3
  },
  {
    "id": "workspace.portable.template.v2",
    "path": "test/fixtures/workspace-lifecycle/portable-template-v2.json",
    "bytes": 471,
    "sha256": "827aaa27e86cc2e22247f5709fb0df8fa92226ae0691750d7bfdb9a85ca6e6b5",
    "schema": "whoisleuth.investigation-templates",
    "version": 2
  },
  {
    "id": "workspace.portable.template.v3",
    "path": "test/fixtures/workspace-lifecycle/portable-template-v3.json",
    "bytes": 471,
    "sha256": "6b211af44661594337731767cd212beae305d81e03e090a783633eebaa62d03e",
    "schema": "whoisleuth.investigation-templates",
    "version": 3
  },
  {
    "id": "workspace.portable.watchlist.v2",
    "path": "test/fixtures/workspace-lifecycle/portable-watchlist-v2.json",
    "bytes": 120,
    "sha256": "1176a691294968af187a383839212a75dedbc0089b7a23bbb3d29a079f91e29b",
    "schema": "whoisleuth.watchlists",
    "version": 2
  },
  {
    "id": "workspace.portable.website.v4",
    "path": "test/fixtures/workspace-lifecycle/portable-website-v4.json",
    "bytes": 135,
    "sha256": "08eef9ee031d5226464a0da5624c444c69eb48ca9dc2cb2fd2f1551018c4b11c",
    "schema": "whoisleuth.website-profile-snapshots",
    "version": 4
  },
  {
    "id": "workspace.portable.website.v5",
    "path": "test/fixtures/workspace-lifecycle/portable-website-v5.json",
    "bytes": 135,
    "sha256": "0cab1675a632793141107fac330a130e7d300a7726e9963f8409199902bf0d23",
    "schema": "whoisleuth.website-profile-snapshots",
    "version": 5
  },
  {
    "id": "workspace.browser.brand.v9",
    "path": "test/fixtures/workspace-lifecycle/browser-brand-v9.json",
    "bytes": 37,
    "sha256": "d03cf3bad923ffa3411d218c31a910933c5bb314cc99b9df77f8ae22324c68dc",
    "schema": "whoisleuth.browser.brand-profile-store",
    "version": 9
  },
  {
    "id": "workspace.browser.website.v6",
    "path": "test/fixtures/workspace-lifecycle/browser-website-v6.json",
    "bytes": 90,
    "sha256": "89a4ae5103d848798d77c29b293316284dcf5c2b38417471ad4d55404a8a2110",
    "schema": "whoisleuth.browser.website-snapshot-store",
    "version": 6
  },
  {
    "id": "workspace.portable.brand.v9",
    "path": "test/fixtures/workspace-lifecycle/portable-brand-v9.json",
    "bytes": 122,
    "sha256": "d1ad5a1c56613b31f3bf6195bbda01f4ee9efd528c5fe0cfa5011a6549324853",
    "schema": "whoisleuth.brand-profiles",
    "version": 9
  },
  {
    "id": "workspace.portable.website.v6",
    "path": "test/fixtures/workspace-lifecycle/portable-website-v6.json",
    "bytes": 135,
    "sha256": "a9013e750b7feadbf5dc5d3de5794c27e03d73ba886ad752600df4f0c0cfed35",
    "schema": "whoisleuth.website-profile-snapshots",
    "version": 6
  }
]);

function workspaceByteBudget(descriptor: SchemaCompatibilityDescriptor): number {
  if (descriptor.byteBudget === null) {
    throw new TypeError('Workspace portability contracts require an explicit byte budget.');
  }
  return descriptor.byteBudget;
}

function workspaceByteBoundId(descriptor: SchemaCompatibilityDescriptor): string {
  return 'workspace.bytes.' + workspaceByteBudget(descriptor);
}

function workspaceShapeId(
  plane: 'browser' | 'portable',
  slug: string,
  lifecycle: 'current' | 'historical',
): string {
  return 'workspace.' + plane + '.' + slug + '.' + lifecycle + '.shape';
}

const WORKSPACE_LIFECYCLE_FIXTURES: readonly SchemaLifecycleFixture[] = Object.freeze(
  WORKSPACE_LIFECYCLE_FIXTURE_SOURCE.map((fixture): SchemaLifecycleFixture => {
    const definition = WORKSPACE_LIFECYCLE_DEFINITIONS.find((definition) =>
      definition.browserSchema === fixture.schema || definition.portable?.schema === fixture.schema);
    if (!definition) throw new TypeError(`Workspace fixture ${fixture.id} has no collection owner.`);
    const browser = definition.browserSchema === fixture.schema;
    const descriptor = browser ? definition.browserDescriptor : definition.portable!.descriptor;
    const current = fixture.version === descriptor.currentVersion;
    const target = WORKSPACE_LIFECYCLE_FIXTURE_SOURCE.find((candidate) =>
      candidate.schema === fixture.schema && candidate.version === descriptor.currentVersion);
    if (!target) throw new TypeError(`Workspace schema ${fixture.schema} needs an immutable version ${descriptor.currentVersion} fixture.`);
    return {
      ...fixture,
      contentDigestSha256: null,
      role: current ? 'current' : 'historical',
      expectation: current ? 'accepted_exact' : 'normalises_to_current_output',
      expectedOutputFixtureId: current ? null : target.id,
      scope: 'repository',
      shapeId: workspaceShapeId(browser ? 'browser' : 'portable', definition.slug, current ? 'current' : 'historical'),
    };
  }),
);

function workspaceFixtureIds(schema: string, version: number): string[] {
  return WORKSPACE_LIFECYCLE_FIXTURES
    .filter((fixture) => fixture.schema === schema && fixture.version === version)
    .map((fixture) => fixture.id);
}

function workspaceFutureVersionBehaviour(
  descriptor: SchemaCompatibilityDescriptor,
): 'not_applicable' | 'preserve_without_write' | 'reject' {
  if (descriptor.futureVersionBehavior === 'discard') {
    throw new TypeError('Workspace portability contracts cannot discard unsupported future data.');
  }
  return descriptor.futureVersionBehavior;
}

function workspaceContracts(
  descriptor: SchemaCompatibilityDescriptor,
  schema: string,
): SchemaLifecycleContract[] {
  return descriptor.supportedVersions.map((version) => {
    const current = version === descriptor.currentVersion;
    return {
      compatibilityId: descriptor.id,
      schema,
      version,
      role: 'document',
      lifecycle: current ? 'current' : 'legacy',
      readable: true,
      emitted: current,
      exactKeys: false,
      extensionPolicy: 'discard_bounded',
      futureVersionBehaviour: workspaceFutureVersionBehaviour(descriptor),
      migrationTarget: current || descriptor.migration !== 'normalize_to_current'
        ? null
        : { schema, version: descriptor.currentVersion },
      canonicalisation: null,
      byteBudget: workspaceByteBudget(descriptor),
      fixtureIds: workspaceFixtureIds(schema, version),
    };
  });
}

const WORKSPACE_LIFECYCLE_CONTRACTS: readonly SchemaLifecycleContract[] = Object.freeze(
  WORKSPACE_LIFECYCLE_DEFINITIONS.flatMap((definition) => [
    ...workspaceContracts(definition.browserDescriptor, definition.browserSchema),
    ...(definition.portable
      ? workspaceContracts(definition.portable.descriptor, definition.portable.schema)
      : []),
  ]),
);

function workspaceShape(
  definition: WorkspaceLifecycleDefinition,
  plane: 'browser' | 'portable',
  lifecycle: 'current' | 'historical',
): SchemaLifecycleShape {
  const portable = plane === 'portable' ? definition.portable : null;
  const descriptor = portable?.descriptor ?? definition.browserDescriptor;
  const schema = portable?.schema ?? definition.browserSchema;
  const rootKeys = plane === 'portable'
    ? ['schema', 'version', definition.collectionKey, 'exportedAt', 'generatedAt', 'limitations']
    : ['schema', 'version', definition.collectionKey, ...(definition.slug === 'review' ? ['rows'] : [])];
  return {
    id: workspaceShapeId(plane, definition.slug, lifecycle),
    schema,
    versions: descriptor.supportedVersions.filter((version) => (
      lifecycle === 'current'
        ? version === descriptor.currentVersion
        : version !== descriptor.currentVersion
    )),
    objects: [{
      path: '$',
      requiredKeys: descriptor.acceptsUnversionedLegacy
        ? []
        : ['version', definition.collectionKey],
      optionalKeys: rootKeys.filter((key) => (
        descriptor.acceptsUnversionedLegacy || (key !== 'version' && key !== definition.collectionKey)
      )),
      alternativeRequiredKeys: [],
      unknownKeys: 'discard_bounded',
    }],
    fixedArrays: [],
    normalisation: 'project_known_fields',
    target: null,
    discriminator: null,
  };
}

const WORKSPACE_LIFECYCLE_SHAPES: readonly SchemaLifecycleShape[] = Object.freeze(
  WORKSPACE_LIFECYCLE_DEFINITIONS.flatMap((definition) => [
    ...(definition.browserDescriptor.supportedVersions.length > 1
      ? [workspaceShape(definition, 'browser', 'historical')]
      : []),
    workspaceShape(definition, 'browser', 'current'),
    ...(definition.portable
      ? [
        ...(definition.portable.descriptor.supportedVersions.length > 1
          ? [workspaceShape(definition, 'portable', 'historical')]
          : []),
        workspaceShape(definition, 'portable', 'current'),
      ]
      : []),
  ]),
);

const WORKSPACE_LIFECYCLE_HOOKS: readonly SchemaLifecycleHook[] = Object.freeze([
  ...WORKSPACE_LIFECYCLE_DEFINITIONS.flatMap((definition) => [
    {
      id: 'workspace.' + definition.slug + '.normalise',
      role: 'normaliser' as const,
      runtime: 'shared' as const,
      module: definition.module,
      exportName: definition.normalizer,
    },
    {
      id: 'workspace.' + definition.slug + '.serialise',
      role: 'serialiser' as const,
      runtime: 'shared' as const,
      module: definition.module,
      exportName: definition.serializer,
    },
    ...(definition.portable ? [
      {
        id: 'workspace.' + definition.slug + '.build',
        role: 'builder' as const,
        runtime: 'shared' as const,
        module: definition.module,
        exportName: definition.portable.builder,
      },
      {
        id: 'workspace.' + definition.slug + '.merge',
        role: 'merger' as const,
        runtime: 'shared' as const,
        module: definition.module,
        exportName: definition.portable.merger,
      },
    ] : []),
  ]),
  {
    id: 'workspace.portable.json',
    role: 'serialiser',
    runtime: 'shared',
    module: WORKSPACE_CONTRACT_OWNER,
    exportName: 'serialiseWorkspacePortableJson',
  },
  {
    id: 'workspace.portable.watchlist-json',
    role: 'serialiser',
    runtime: 'shared',
    module: 'packages/workspace/watchlist-store.mts',
    exportName: 'serializeWatchlistExport',
  },
  {
    id: 'workspace.portable.json-line',
    role: 'serialiser',
    runtime: 'shared',
    module: WORKSPACE_CONTRACT_OWNER,
    exportName: 'serialiseWorkspacePortableJsonLine',
  },
  {
    id: 'workspace.portable.archive-section',
    role: 'serialiser',
    runtime: 'shared',
    module: 'packages/contracts/case-portability.mts',
    exportName: 'serialiseWorkspaceArchiveSection',
  },
]);

const WORKSPACE_LIFECYCLE_BYTE_BUDGETS = Object.freeze([
  ...new Set(WORKSPACE_PORTABILITY_COMPATIBILITY.map(workspaceByteBudget)),
].sort((left, right) => left - right));

const WORKSPACE_LIFECYCLE_BOUNDS: readonly SchemaLifecycleBoundProfile[] = Object.freeze([
  ...WORKSPACE_LIFECYCLE_BYTE_BUDGETS.map((maximum) => ({
    id: 'workspace.bytes.' + maximum,
    bounds: [
      { id: 'raw-bytes', path: '$', phase: 'raw_intake' as const, unit: 'bytes' as const, minimum: 1, maximum, handling: 'reject' as const },
      { id: 'serialised-bytes', path: '$', phase: 'serialised' as const, unit: 'bytes' as const, minimum: 1, maximum, handling: 'reject' as const },
    ],
  })),
  ...WORKSPACE_LIFECYCLE_DEFINITIONS.map((definition) => ({
    id: 'workspace.' + definition.slug + '.domain-bounds',
    bounds: definition.itemBounds.map((bound) => ({
      ...bound,
      phase: bound.handling === 'truncate' ? 'normalised' as const : 'pre_accumulation' as const,
      unit: bound.id === 'watchlists' ? 'entries' as const : 'items' as const,
      minimum: 0,
    })),
  })),
]);

const WORKSPACE_LIFECYCLE_PRIVACY: readonly SchemaLifecyclePrivacyProfile[] = Object.freeze([
  {
    id: 'workspace.privacy.browser-state',
    classification: 'analyst_authored_sensitive',
    projection: 'browser_import',
    includedCategories: ['analyst-selected-identifiers', 'bounded-derived-observations', 'local-workspace-state'],
    excludedCategories: ['raw-upstream-payloads', 'expanded-contacts', 'credentials', 'cookies', 'session-data'],
    notePolicy: 'allowed_bounded',
    retention: 'browser_indexeddb',
    network: 'none',
    sharingReview: 'not_applicable',
  },
  {
    id: 'workspace.privacy.portable-input',
    classification: 'analyst_authored_sensitive',
    projection: 'browser_import',
    includedCategories: ['declared-collection-records', 'bounded-derived-observations', 'analyst-authored-state'],
    excludedCategories: ['raw-upstream-payloads', 'expanded-contacts', 'credentials', 'cookies', 'session-data'],
    notePolicy: 'allowed_bounded',
    retention: 'deliberate_local_file',
    network: 'none',
    sharingReview: 'required',
  },
  {
    id: 'workspace.privacy.portable-output',
    classification: 'analyst_authored_sensitive',
    projection: 'browser_export',
    includedCategories: ['privacy-minimised-collection-records', 'bounded-derived-observations', 'analyst-authored-state'],
    excludedCategories: ['raw-upstream-payloads', 'expanded-contacts', 'credentials', 'cookies', 'session-data'],
    notePolicy: 'allowed_bounded',
    retention: 'operator_controlled_output',
    network: 'none',
    sharingReview: 'required',
  },
]);

const WORKSPACE_EXPIRY_ID = 'workspace.expiry.not-applicable';
const WORKSPACE_LIFECYCLE_EXPIRY = Object.freeze([{
  id: WORKSPACE_EXPIRY_ID,
  field: null,
  anchor: null,
  handling: 'not_applicable' as const,
  phase: 'not_applicable' as const,
  maximumLifetimeDays: null,
}]);

function workspaceBrowserSerialisation(
  definition: WorkspaceLifecycleDefinition,
): SchemaLifecycleSerialisationProfile {
  return {
    id: 'workspace.browser.' + definition.slug + '.json',
    schema: definition.browserSchema,
    versions: [definition.browserDescriptor.currentVersion],
    mediaType: 'application/json',
    encoding: 'utf-8',
    bom: false,
    indentSpaces: 0,
    terminalLf: false,
    propertyOrder: 'normalised_fixed',
    canonicalisation: null,
    integrity: 'none',
    serializerHookId: 'workspace.' + definition.slug + '.serialise',
    verifierHookIds: [],
  };
}

function workspacePortableSerialisation(
  definition: WorkspaceLifecycleDefinition,
): SchemaLifecycleSerialisationProfile[] {
  if (!definition.portable) return [];
  return [{
    id: 'workspace.portable.' + definition.slug + '.json',
    schema: definition.portable.schema,
    versions: [definition.portable.descriptor.currentVersion],
    mediaType: 'application/json',
    encoding: 'utf-8',
    bom: false,
    indentSpaces: definition.portable.indentSpaces,
    ...(definition.portable.compactFallback ? { compactFallback: true as const } : {}),
    terminalLf: definition.portable.terminalLf,
    propertyOrder: 'normalised_fixed',
    canonicalisation: null,
    integrity: 'none',
    serializerHookId: definition.portable.serializerHookId,
    verifierHookIds: [],
  }];
}

const WORKSPACE_LIFECYCLE_SERIALISATION: readonly SchemaLifecycleSerialisationProfile[] = Object.freeze(
  WORKSPACE_LIFECYCLE_DEFINITIONS.flatMap((definition) => [
    workspaceBrowserSerialisation(definition),
    ...workspacePortableSerialisation(definition),
  ]),
);

const WORKSPACE_EDGE_POLICY = {
  expiryPolicyId: WORKSPACE_EXPIRY_ID,
  requestMode: 'none',
  bindingState: 'declared_unenforced',
  policyState: 'current',
} as const;

function workspaceBrowserConsumer(
  definition: WorkspaceLifecycleDefinition,
): SchemaLifecycleConsumerEdge {
  return {
    id: 'workspace.browser.' + definition.slug + '.read-write',
    plane: 'browser',
    operation: 'normalise-and-store',
    acceptedContracts: [{
      schema: definition.browserSchema,
      versions: definition.browserDescriptor.supportedVersions,
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: {
      schema: definition.browserSchema,
      version: definition.browserDescriptor.currentVersion,
      discriminator: null,
    },
    shapeIds: [
      ...(definition.browserDescriptor.supportedVersions.length > 1
        ? [workspaceShapeId('browser', definition.slug, 'historical')]
        : []),
      workspaceShapeId('browser', definition.slug, 'current'),
    ],
    boundProfileIds: [
      workspaceByteBoundId(definition.browserDescriptor),
      'workspace.' + definition.slug + '.domain-bounds',
    ],
    hookIds: [
      'workspace.' + definition.slug + '.normalise',
      'workspace.' + definition.slug + '.serialise',
    ],
    serialisationProfileId: 'workspace.browser.' + definition.slug + '.json',
    privacyProfileId: 'workspace.privacy.browser-state',
    retentionEffect: 'browser_indexeddb',
    ...WORKSPACE_EDGE_POLICY,
  };
}

function workspacePortableConsumers(
  definition: WorkspaceLifecycleDefinition,
): SchemaLifecycleConsumerEdge[] {
  if (!definition.portable) return [];
  const portable = definition.portable;
  const importShapeIds = [
    ...(portable.descriptor.supportedVersions.length > 1
      ? [workspaceShapeId('portable', definition.slug, 'historical')]
      : []),
    workspaceShapeId('portable', definition.slug, 'current'),
  ];
  const boundProfileIds = [
    workspaceByteBoundId(portable.descriptor),
    'workspace.' + definition.slug + '.domain-bounds',
  ];
  return [
    {
      id: 'workspace.portable.' + definition.slug + '.import',
      plane: 'shared',
      operation: 'normalise-and-non-destructive-merge',
      acceptedContracts: [{
        schema: portable.schema,
        versions: portable.descriptor.supportedVersions,
        mode: 'direct',
        discriminator: null,
      }],
      emittedContract: null,
      shapeIds: importShapeIds,
      boundProfileIds,
      hookIds: [
        'workspace.' + definition.slug + '.normalise',
        'workspace.' + definition.slug + '.merge',
      ],
      serialisationProfileId: null,
      privacyProfileId: 'workspace.privacy.portable-input',
      retentionEffect: 'deliberate_local_file',
      ...WORKSPACE_EDGE_POLICY,
    },
    {
      id: 'workspace.portable.' + definition.slug + '.output',
      plane: 'shared',
      operation: 'build-privacy-projection',
      acceptedContracts: [],
      emittedContract: {
        schema: portable.schema,
        version: portable.descriptor.currentVersion,
        discriminator: null,
      },
      shapeIds: [workspaceShapeId('portable', definition.slug, 'current')],
      boundProfileIds,
      hookIds: [
        'workspace.' + definition.slug + '.build',
        portable.serializerHookId,
      ],
      serialisationProfileId: 'workspace.portable.' + definition.slug + '.json',
      privacyProfileId: 'workspace.privacy.portable-output',
      retentionEffect: 'operator_controlled_output',
      ...WORKSPACE_EDGE_POLICY,
    },
  ];
}

const WORKSPACE_LIFECYCLE_CONSUMERS: readonly SchemaLifecycleConsumerEdge[] = Object.freeze(
  WORKSPACE_LIFECYCLE_DEFINITIONS.flatMap((definition) => [
    workspaceBrowserConsumer(definition),
    ...workspacePortableConsumers(definition),
  ]),
);

export const WORKSPACE_PORTABILITY_LIFECYCLE_FAMILY = defineSchemaLifecycleFamily({
  id: 'workspace-portability',
  owner: WORKSPACE_LIFECYCLE_OWNER,
  privacy: 'analyst_authored_sensitive',
  compatibility: WORKSPACE_PORTABILITY_COMPATIBILITY,
  contracts: WORKSPACE_LIFECYCLE_CONTRACTS,
  fixtures: WORKSPACE_LIFECYCLE_FIXTURES,
  metadata: {
    enforcement: 'declarative_only',
    shapes: WORKSPACE_LIFECYCLE_SHAPES,
    boundProfiles: WORKSPACE_LIFECYCLE_BOUNDS,
    hooks: WORKSPACE_LIFECYCLE_HOOKS,
    serialisationProfiles: WORKSPACE_LIFECYCLE_SERIALISATION,
    privacyProfiles: WORKSPACE_LIFECYCLE_PRIVACY,
    expiryProfiles: WORKSPACE_LIFECYCLE_EXPIRY,
    consumerEdges: WORKSPACE_LIFECYCLE_CONSUMERS,
    consumerRelationships: [],
  },
});
