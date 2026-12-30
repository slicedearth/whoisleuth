import { WORKSPACE_ARCHIVE_SECTION_IDS } from './case-portability.mts';
export { PAGE_FINGERPRINT_VERSION, PAGE_FINGERPRINT_PARSERS } from './page-fingerprints.mts';
import { defineSchemaCompatibility } from './schema-compatibility.mts';

export const WORKSPACE_LIFECYCLE_OWNER = 'packages/contracts/workspace-portability-lifecycle.mts';

export const WORKSPACE_CONTRACT_OWNER = 'packages/contracts/workspace-portability.mts';

export const BRAND_PROFILE_SCHEMA = 'whoisleuth.brand-profiles';
export const PUBLIC_BRAND_PROFILE_SCHEMA_VERSION = 6;
// Historical readers retain a fixed published identity when the writer moves.
export const PUBLISHED_V2_2_BRAND_PROFILE_SCHEMA_VERSION = 7;
export const BRAND_PROFILE_SCHEMA_VERSION = 12;
export const BRAND_PROFILE_BROWSER_SUPPORTED_VERSIONS = Object.freeze([
  PUBLIC_BRAND_PROFILE_SCHEMA_VERSION,
  PUBLISHED_V2_2_BRAND_PROFILE_SCHEMA_VERSION,
  8,
  9,
  10,
  11,
  BRAND_PROFILE_SCHEMA_VERSION,
]);
export const SUPPORTED_BRAND_PROFILE_SCHEMA_VERSIONS = BRAND_PROFILE_BROWSER_SUPPORTED_VERSIONS;
export const MAX_PROFILES = 100;
export const MAX_PROFILE_VALUES = 200;
export const MAX_PROFILE_VALUE_INPUTS = MAX_PROFILE_VALUES * 4;
export const MAX_PROFILE_STORE_BYTES = 4 * 1024 * 1024;
export const MAX_PROFILE_IMPORT_BYTES = MAX_PROFILE_STORE_BYTES * 8;
export const MAX_PROFILE_NAME_LENGTH = 100;
export const MAX_CANDIDATE_OBSERVATIONS = 200;
export const MAX_CANDIDATE_MATCHES = 20;
export const MAX_CANDIDATE_SOURCES = 12;
export const MAX_CANDIDATE_TEXT = 300;
export const MAX_CANDIDATE_EXCEPTIONS = 200;
export const MAX_CANDIDATE_EXCEPTION_HISTORY = 8;
export const MAX_BRAND_KEYWORD_CAMPAIGNS = 20;
export const MAX_BRAND_KEYWORD_CAMPAIGN_HISTORY = 8;
export const MAX_BRAND_KEYWORD_TERMS = 20;
export const MAX_BRAND_KEYWORD_TERM_LENGTH = 80;
export const MAX_WATCH_CONTEXTS = 20;
/** Fixed conditions that one watch reason can depend on. */
export const MAX_WATCH_CONDITIONS = 6;
export const MAX_PROFILE_TEXT_LENGTH = 200;
export const MAX_PROFILE_DOMAIN_LENGTH = 253;
export const MAX_PROFILE_URL_LENGTH = 2_048;
export const MAX_PROFILE_TLD_LENGTH = 63;
export const MAX_OFFICIAL_CHANNELS = 30;
export const MAX_CUSTOMER_ACTION_REFERENCES = 12;
export const MAX_RIGHTS_REFERENCES = 30;
export const MAX_DKIM_SELECTOR_LENGTH = 253;
export const MAX_DKIM_SELECTORS = 10;
export const MAX_PROTECTION_ATTESTATIONS = 6;
export const MAX_DESIRED_POSTURE_BASELINES = 20;
export const MAX_DESIRED_POSTURE_RECORDS = 32;
export const MAX_DESIRED_POSTURE_SUPPRESSIONS = 12;
export const MAX_DESIRED_POSTURE_OBSERVATIONS = 12;
export const MAX_DESIRED_POSTURE_CHANGE_WINDOWS = 8;

export const CAMPAIGN_SCHEMA = 'whoisleuth.campaigns';
export const CAMPAIGN_SCHEMA_VERSION = 1;
export const CAMPAIGN_BROWSER_SUPPORTED_VERSIONS = Object.freeze([CAMPAIGN_SCHEMA_VERSION]);
export const CAMPAIGN_EXPORT_SUPPORTED_VERSIONS = Object.freeze([CAMPAIGN_SCHEMA_VERSION]);
export const MAX_CAMPAIGNS = 50;
export const MAX_CAMPAIGN_DOMAINS = 50;
export const MAX_CAMPAIGN_NAME_LENGTH = 100;
export const MAX_CAMPAIGN_DESCRIPTION_LENGTH = 1000;
export const MAX_CAMPAIGN_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_CAMPAIGN_INPUT_RECORDS = 500;
export const MAX_CAMPAIGN_STORE_BYTES = 512 * 1024;

export const WATCHLIST_SCHEMA = 'whoisleuth.watchlists';
/** The version of the stored collection. It may change in a 3.x release. */
export const WATCHLIST_SCHEMA_VERSION = 9;
/** The version that exports, backups, monitoring plans and the CLI write. It stays the same for all of 3.x. */
export const WATCHLIST_EXCHANGE_VERSION = 9;
export const WATCHLIST_EXPORT_SUPPORTED_VERSIONS = Object.freeze([2, 3, 4, 5, 6, 7, 8, WATCHLIST_EXCHANGE_VERSION]);
/** The store also reads everything that a file can hold. */
export const WATCHLIST_BROWSER_SUPPORTED_VERSIONS = Object.freeze([...new Set([...WATCHLIST_EXPORT_SUPPORTED_VERSIONS, WATCHLIST_SCHEMA_VERSION])]);
export const MAX_WATCHLISTS = 100;
export const MAX_WATCHLIST_INPUTS = MAX_WATCHLISTS * 4;
export const MAX_WATCHLIST_NAME_LENGTH = 100;
export const MAX_WATCHLIST_STORE_BYTES = 2 * 1024 * 1024;
export const MAX_WATCHLIST_IMPORT_BYTES = 2 * 1024 * 1024;
/**
 * The most that packed lists may open to. It bounds the exact text and keys of the opened records, and also the rough size
 * that a reader counts before it builds them.
 */
export const MAX_WATCHLIST_OPEN_BYTES = 32 * 1024 * 1024;
/** The places for values, also for absent ones, that packed lists may take while they are opened. */
export const MAX_WATCHLIST_OPEN_VALUES = 2_500_000;
// Recovery metadata is not new analyst data. Reserve only its exact JSON cost;
// the store writer still enforces the ordinary budget after subtracting it.
export const WATCHLIST_RECOVERY_METADATA = Object.freeze({ membershipRecovery: 'legacy_overflow' as const });
export const WATCHLIST_RECOVERY_METADATA_BYTES = JSON.stringify(WATCHLIST_RECOVERY_METADATA).length - 1;
export const MAX_WATCHLIST_READ_BYTES = MAX_WATCHLIST_STORE_BYTES + MAX_WATCHLISTS * WATCHLIST_RECOVERY_METADATA_BYTES;
// Date.toISOString() produces at most 27 ASCII characters, including extended years.
export const MAX_WATCHLIST_PORTABLE_BYTES = MAX_WATCHLIST_READ_BYTES + JSON.stringify({ exportedAt: '+999999-12-31T23:59:59.999Z' }).length - 1;
export const MAX_WATCHLIST_HISTORY_EVENTS = 12;
export const MAX_WATCHLIST_CHANGES_PER_EVENT = 500;
// Changes awaiting review are kept apart from history. One changed field keeps its first and latest values.
export const MAX_WATCHLIST_OUTSTANDING_STEPS = 4;
// A change that lost its detail is still recognised in another copy by its name. This many names are kept in one place.
export const MAX_WATCHLIST_OUTSTANDING_REFERENCES = 48;
// Beyond the listed names, a copy is recognised only when it holds one of these complete sets, kept as a number and a sum.
export const MAX_WATCHLIST_OUTSTANDING_SETS = 16;
export const MAX_WATCHLIST_OUTSTANDING_BYTES = 512 * 1024;
export const MAX_WATCHLIST_DOMAINS = 2_000;
export const MAX_WATCHLIST_INPUT_RECORDS = MAX_WATCHLIST_DOMAINS * 2;
export const MAX_WATCHLIST_NAMESERVERS = 12;
export const MAX_WATCHLIST_MUTATION_TYPES = 30;
export const MAX_WATCHLIST_HISTORY_DOMAIN_OPTIONS = MAX_WATCHLIST_DOMAINS;

export const SHORTLIST_SCHEMA = 'whoisleuth.shortlist';
export const SHORTLIST_SCHEMA_VERSION = 3;
export const SHORTLIST_BROWSER_SUPPORTED_VERSIONS = Object.freeze([SHORTLIST_SCHEMA_VERSION]);
export const SUPPORTED_SHORTLIST_SCHEMA_VERSIONS = SHORTLIST_BROWSER_SUPPORTED_VERSIONS;
export const MAX_SHORTLIST_ENTRIES = 500;
export const MAX_SHORTLIST_INPUTS = MAX_SHORTLIST_ENTRIES * 4;
export const MAX_SHORTLIST_STORE_BYTES = 1024 * 1024;
export const MAX_SHORTLIST_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_SHORTLIST_FACTORS = 20;

export const CT_HISTORY_SCHEMA_VERSION = 3;
export const CT_HISTORY_BROWSER_SUPPORTED_VERSIONS = Object.freeze([CT_HISTORY_SCHEMA_VERSION]);
export const MAX_CT_HISTORY_SEARCHES = 30;
export const MAX_CT_HISTORY_EVENTS = 20;
export const MAX_CT_HISTORY_DISCARDED_CHECKS = 1_000_000;
export const MAX_CT_HISTORY_DOMAINS = 500;
export const MAX_CT_HISTORY_NEW_DOMAINS = 100;
export const MAX_CT_HISTORY_EVER_SEEN_DOMAINS = 1_000;
export const MAX_CT_HISTORY_QUERY_LENGTH = 200;
export const MAX_CT_HISTORY_STORE_BYTES = 1024 * 1024;

export const DETECTION_RULE_SCHEMA = 'whoisleuth.detection-rules';
export const DETECTION_RULE_SCHEMA_VERSION = 2;
export const DETECTION_RULE_BROWSER_SUPPORTED_VERSIONS = Object.freeze([1, DETECTION_RULE_SCHEMA_VERSION]);
export const DETECTION_RULE_EXPORT_SUPPORTED_VERSIONS = DETECTION_RULE_BROWSER_SUPPORTED_VERSIONS;
export const MAX_DETECTION_RULES = 50;
export const MAX_RULE_CONDITIONS = 8;
export const MAX_RULE_INPUT_RECORDS = 250;
export const MAX_RULE_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_RULE_STORE_BYTES = 256 * 1024;
export const MAX_RULE_NAME_LENGTH = 100;
export const MAX_RULE_TAG_LENGTH = 40;
export const MAX_CONDITION_VALUE_LENGTH = 200;
export const MAX_RULE_RISK_DELTA = 25;
export const MAX_CUSTOM_RISK_TOTAL = 50;

export const RELATIONSHIP_OBSERVATION_SCHEMA = 'whoisleuth.relationship-observations';
export const RELATIONSHIP_OBSERVATION_SCHEMA_VERSION = 2;
export const RELATIONSHIP_OBSERVATION_BROWSER_SUPPORTED_VERSIONS = Object.freeze([1, RELATIONSHIP_OBSERVATION_SCHEMA_VERSION]);
export const RELATIONSHIP_OBSERVATION_EXPORT_SUPPORTED_VERSIONS = RELATIONSHIP_OBSERVATION_BROWSER_SUPPORTED_VERSIONS;
export const MAX_RELATIONSHIP_OBSERVATIONS = 300;
export const MAX_RELATIONSHIP_OBSERVATION_INPUTS = 1_200;
export const MAX_RELATIONSHIP_OBSERVATION_DOMAINS = 50;
export const MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS = 8;
export const MAX_RELATIONSHIP_OBSERVATION_VALUE_LENGTH = 20_000;
export const MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES = 768 * 1024;

export const WEBSITE_SNAPSHOT_SCHEMA = 'whoisleuth.website-profile-snapshots';
export const WEBSITE_SNAPSHOT_SCHEMA_VERSION = 6;
export const WEBSITE_SNAPSHOT_BROWSER_SUPPORTED_VERSIONS = Object.freeze([4, 5, WEBSITE_SNAPSHOT_SCHEMA_VERSION]);
export const SUPPORTED_WEBSITE_SNAPSHOT_SCHEMA_VERSIONS = WEBSITE_SNAPSHOT_BROWSER_SUPPORTED_VERSIONS;
export const MAX_WEBSITE_SNAPSHOTS = 60;
export const MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN = 12;
export const MAX_WEBSITE_SNAPSHOT_STORE_BYTES = 512 * 1024;
export const MAX_WEBSITE_SNAPSHOT_IMPORT_BYTES = 768 * 1024;

export const BULK_SESSION_SCHEMA = 'whoisleuth.bulk-sessions';
export const BULK_SESSION_SCHEMA_VERSION = 8;
export const BULK_SESSION_BROWSER_SUPPORTED_VERSIONS = Object.freeze([4, 5, 6, 7, BULK_SESSION_SCHEMA_VERSION]);
export const SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS = BULK_SESSION_BROWSER_SUPPORTED_VERSIONS;
export const MAX_BULK_SESSIONS = 10;
export const MAX_BULK_SESSION_ROWS = 2_000;
export const MAX_BULK_SESSION_STORE_BYTES = 4 * 1024 * 1024;
export const MAX_BULK_SESSION_NAME_LENGTH = 100;
export const MAX_BULK_SESSION_TEXT_LENGTH = 500;
export const MAX_BULK_SESSION_ARRAY_VALUES = 100;
export const MAX_BULK_SESSION_SOURCES = 12;
export const MAX_BULK_PROFILE_CONTEXT_LIMITATION_LENGTH = 300;

export const INVESTIGATION_TEMPLATE_SCHEMA = 'whoisleuth.investigation-templates';
export const INVESTIGATION_TEMPLATE_VERSION = 3;
export const INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS = Object.freeze([2, INVESTIGATION_TEMPLATE_VERSION]);
export const MAX_INVESTIGATION_TEMPLATES = 20;
export const MAX_INVESTIGATION_TEMPLATE_STORE_BYTES = 256 * 1024;
export const MAX_INVESTIGATION_TEMPLATE_IMPORT_BYTES = 384 * 1024;

export const BULK_REVIEW_SCHEMA = 'whoisleuth.bulk-review';
export const BULK_REVIEW_SCHEMA_VERSION = 2;
export const BULK_REVIEW_BROWSER_SUPPORTED_VERSIONS = Object.freeze([1, BULK_REVIEW_SCHEMA_VERSION]);
export const BULK_REVIEW_EXPORT_SUPPORTED_VERSIONS = Object.freeze([1, BULK_REVIEW_SCHEMA_VERSION]);
export const MAX_BULK_REVIEW_PRESETS = 24;
export const MAX_BULK_REVIEW_ROWS = 1_900;
export const MAX_BULK_REVIEW_STORE_BYTES = 512 * 1024;
export const MAX_BULK_REVIEW_NAME_LENGTH = 80;

export const MAX_WORKSPACE_INPUT_GRAPH_DEPTH = 32;
export const MAX_WORKSPACE_INPUT_GRAPH_NODES = 25_000;
export const MAX_WORKSPACE_INPUT_ARRAY_LENGTH = 10_000;
export const MAX_WORKSPACE_INPUT_OBJECT_KEYS = 4_096;
export const MAX_WORKSPACE_INPUT_STRING_CODE_UNITS = 8 * 1024 * 1024;

export const PAGE_BASELINE_VERSION = 1;
export const PAGE_IDENTITY_VERSION = 3;
export const MAX_BASELINE_TITLE_LENGTH = 200;
export const MAX_BASELINE_RESOURCE_HOSTS = 30;
export const MAX_BASELINE_IDENTIFIERS = 30;

export const BRAND_PROFILE_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.brand-profile-store';
export const CAMPAIGN_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.campaign-store';
export const WATCHLIST_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.watchlist-store';
export const SHORTLIST_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.shortlist-store';
export const CT_HISTORY_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.ct-history-store';
export const DETECTION_RULE_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.detection-rule-store';
export const RELATIONSHIP_OBSERVATION_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.relationship-observation-store';
export const WEBSITE_SNAPSHOT_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.website-snapshot-store';
export const BULK_SESSION_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.bulk-session-store';
export const INVESTIGATION_TEMPLATE_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.investigation-template-store';
export const BULK_REVIEW_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.bulk-review-store';

export const WORKSPACE_PORTABILITY_IDENTITY_CONSTANTS = Object.freeze([
  'BRAND_PROFILE_SCHEMA', 'PUBLIC_BRAND_PROFILE_SCHEMA_VERSION', 'PUBLISHED_V2_2_BRAND_PROFILE_SCHEMA_VERSION', 'BRAND_PROFILE_SCHEMA_VERSION', 'BRAND_PROFILE_BROWSER_SUPPORTED_VERSIONS', 'SUPPORTED_BRAND_PROFILE_SCHEMA_VERSIONS',
  'CAMPAIGN_SCHEMA', 'CAMPAIGN_SCHEMA_VERSION', 'CAMPAIGN_BROWSER_SUPPORTED_VERSIONS', 'CAMPAIGN_EXPORT_SUPPORTED_VERSIONS',
  'WATCHLIST_SCHEMA', 'WATCHLIST_SCHEMA_VERSION', 'WATCHLIST_EXCHANGE_VERSION', 'WATCHLIST_BROWSER_SUPPORTED_VERSIONS', 'WATCHLIST_EXPORT_SUPPORTED_VERSIONS',
  'SHORTLIST_SCHEMA', 'SHORTLIST_SCHEMA_VERSION', 'SHORTLIST_BROWSER_SUPPORTED_VERSIONS', 'SUPPORTED_SHORTLIST_SCHEMA_VERSIONS',
  'CT_HISTORY_SCHEMA_VERSION', 'CT_HISTORY_BROWSER_SUPPORTED_VERSIONS',
  'DETECTION_RULE_SCHEMA', 'DETECTION_RULE_SCHEMA_VERSION', 'DETECTION_RULE_BROWSER_SUPPORTED_VERSIONS', 'DETECTION_RULE_EXPORT_SUPPORTED_VERSIONS',
  'RELATIONSHIP_OBSERVATION_SCHEMA', 'RELATIONSHIP_OBSERVATION_SCHEMA_VERSION', 'RELATIONSHIP_OBSERVATION_BROWSER_SUPPORTED_VERSIONS', 'RELATIONSHIP_OBSERVATION_EXPORT_SUPPORTED_VERSIONS',
  'WEBSITE_SNAPSHOT_SCHEMA', 'WEBSITE_SNAPSHOT_SCHEMA_VERSION', 'WEBSITE_SNAPSHOT_BROWSER_SUPPORTED_VERSIONS', 'SUPPORTED_WEBSITE_SNAPSHOT_SCHEMA_VERSIONS',
  'BULK_SESSION_SCHEMA', 'BULK_SESSION_SCHEMA_VERSION', 'BULK_SESSION_BROWSER_SUPPORTED_VERSIONS', 'SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS',
  'INVESTIGATION_TEMPLATE_SCHEMA', 'INVESTIGATION_TEMPLATE_VERSION', 'INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS',
  'BULK_REVIEW_SCHEMA', 'BULK_REVIEW_SCHEMA_VERSION', 'BULK_REVIEW_BROWSER_SUPPORTED_VERSIONS', 'BULK_REVIEW_EXPORT_SUPPORTED_VERSIONS',
  'BRAND_PROFILE_BROWSER_STORE_LIFECYCLE_SCHEMA', 'CAMPAIGN_BROWSER_STORE_LIFECYCLE_SCHEMA', 'WATCHLIST_BROWSER_STORE_LIFECYCLE_SCHEMA',
  'SHORTLIST_BROWSER_STORE_LIFECYCLE_SCHEMA', 'CT_HISTORY_BROWSER_STORE_LIFECYCLE_SCHEMA', 'DETECTION_RULE_BROWSER_STORE_LIFECYCLE_SCHEMA',
  'RELATIONSHIP_OBSERVATION_BROWSER_STORE_LIFECYCLE_SCHEMA', 'WEBSITE_SNAPSHOT_BROWSER_STORE_LIFECYCLE_SCHEMA',
  'BULK_SESSION_BROWSER_STORE_LIFECYCLE_SCHEMA', 'INVESTIGATION_TEMPLATE_BROWSER_STORE_LIFECYCLE_SCHEMA', 'BULK_REVIEW_BROWSER_STORE_LIFECYCLE_SCHEMA',
] as const);

export const WORKSPACE_PORTABILITY_BOUND_CONSTANTS = Object.freeze([
  'MAX_PROFILES', 'MAX_PROFILE_VALUES', 'MAX_PROFILE_VALUE_INPUTS', 'MAX_PROFILE_STORE_BYTES', 'MAX_PROFILE_IMPORT_BYTES',
  'MAX_PROFILE_NAME_LENGTH', 'MAX_PROFILE_TEXT_LENGTH', 'MAX_PROFILE_DOMAIN_LENGTH', 'MAX_PROFILE_URL_LENGTH', 'MAX_PROFILE_TLD_LENGTH',
  'MAX_BRAND_KEYWORD_CAMPAIGNS', 'MAX_BRAND_KEYWORD_CAMPAIGN_HISTORY', 'MAX_BRAND_KEYWORD_TERMS', 'MAX_BRAND_KEYWORD_TERM_LENGTH',
  'MAX_OFFICIAL_CHANNELS', 'MAX_RIGHTS_REFERENCES', 'MAX_DKIM_SELECTOR_LENGTH',
  'MAX_DKIM_SELECTORS', 'MAX_PROTECTION_ATTESTATIONS', 'MAX_DESIRED_POSTURE_BASELINES', 'MAX_DESIRED_POSTURE_RECORDS',
  'MAX_DESIRED_POSTURE_SUPPRESSIONS', 'MAX_DESIRED_POSTURE_OBSERVATIONS', 'MAX_DESIRED_POSTURE_CHANGE_WINDOWS',
  'MAX_CAMPAIGNS', 'MAX_CAMPAIGN_DOMAINS', 'MAX_CAMPAIGN_NAME_LENGTH', 'MAX_CAMPAIGN_DESCRIPTION_LENGTH',
  'MAX_CAMPAIGN_IMPORT_BYTES', 'MAX_CAMPAIGN_INPUT_RECORDS', 'MAX_CAMPAIGN_STORE_BYTES',
  'MAX_WATCHLISTS', 'MAX_WATCHLIST_INPUTS', 'MAX_WATCHLIST_NAME_LENGTH', 'MAX_WATCHLIST_STORE_BYTES', 'MAX_WATCHLIST_IMPORT_BYTES',
  'MAX_WATCHLIST_READ_BYTES', 'MAX_WATCHLIST_PORTABLE_BYTES', 'MAX_WATCHLIST_OPEN_BYTES', 'MAX_WATCHLIST_OPEN_VALUES',
  'MAX_WATCHLIST_HISTORY_EVENTS', 'MAX_WATCHLIST_CHANGES_PER_EVENT', 'MAX_WATCHLIST_DOMAINS', 'MAX_WATCHLIST_INPUT_RECORDS',
  'MAX_WATCHLIST_OUTSTANDING_STEPS', 'MAX_WATCHLIST_OUTSTANDING_REFERENCES', 'MAX_WATCHLIST_OUTSTANDING_SETS', 'MAX_WATCHLIST_OUTSTANDING_BYTES',
  'MAX_WATCHLIST_NAMESERVERS', 'MAX_WATCHLIST_MUTATION_TYPES', 'MAX_WATCHLIST_HISTORY_DOMAIN_OPTIONS',
  'MAX_SHORTLIST_ENTRIES', 'MAX_SHORTLIST_INPUTS', 'MAX_SHORTLIST_STORE_BYTES', 'MAX_SHORTLIST_IMPORT_BYTES', 'MAX_SHORTLIST_FACTORS',
  'MAX_CT_HISTORY_SEARCHES', 'MAX_CT_HISTORY_EVENTS', 'MAX_CT_HISTORY_DISCARDED_CHECKS', 'MAX_CT_HISTORY_DOMAINS',
  'MAX_CT_HISTORY_NEW_DOMAINS', 'MAX_CT_HISTORY_EVER_SEEN_DOMAINS', 'MAX_CT_HISTORY_QUERY_LENGTH', 'MAX_CT_HISTORY_STORE_BYTES',
  'MAX_DETECTION_RULES', 'MAX_RULE_CONDITIONS', 'MAX_RULE_INPUT_RECORDS', 'MAX_RULE_IMPORT_BYTES', 'MAX_RULE_STORE_BYTES',
  'MAX_RULE_NAME_LENGTH', 'MAX_RULE_TAG_LENGTH', 'MAX_CONDITION_VALUE_LENGTH', 'MAX_RULE_RISK_DELTA', 'MAX_CUSTOM_RISK_TOTAL',
  'MAX_RELATIONSHIP_OBSERVATIONS', 'MAX_RELATIONSHIP_OBSERVATION_INPUTS', 'MAX_RELATIONSHIP_OBSERVATION_DOMAINS',
  'MAX_RELATIONSHIP_OBSERVATION_LIMITATIONS', 'MAX_RELATIONSHIP_OBSERVATION_VALUE_LENGTH', 'MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES',
  'MAX_WEBSITE_SNAPSHOTS', 'MAX_WEBSITE_SNAPSHOTS_PER_DOMAIN', 'MAX_WEBSITE_SNAPSHOT_STORE_BYTES', 'MAX_WEBSITE_SNAPSHOT_IMPORT_BYTES',
  'MAX_BULK_SESSIONS', 'MAX_BULK_SESSION_ROWS', 'MAX_BULK_SESSION_STORE_BYTES', 'MAX_BULK_SESSION_NAME_LENGTH',
  'MAX_BULK_SESSION_TEXT_LENGTH', 'MAX_BULK_SESSION_ARRAY_VALUES', 'MAX_BULK_SESSION_SOURCES', 'MAX_BULK_PROFILE_CONTEXT_LIMITATION_LENGTH',
  'MAX_INVESTIGATION_TEMPLATES', 'MAX_INVESTIGATION_TEMPLATE_STORE_BYTES', 'MAX_INVESTIGATION_TEMPLATE_IMPORT_BYTES',
  'MAX_BULK_REVIEW_PRESETS', 'MAX_BULK_REVIEW_ROWS', 'MAX_BULK_REVIEW_STORE_BYTES', 'MAX_BULK_REVIEW_NAME_LENGTH',
  'MAX_WORKSPACE_INPUT_GRAPH_DEPTH', 'MAX_WORKSPACE_INPUT_GRAPH_NODES', 'MAX_WORKSPACE_INPUT_ARRAY_LENGTH',
  'MAX_WORKSPACE_INPUT_OBJECT_KEYS', 'MAX_WORKSPACE_INPUT_STRING_CODE_UNITS',
  'PAGE_BASELINE_VERSION', 'PAGE_IDENTITY_VERSION', 'PAGE_FINGERPRINT_VERSION', 'PAGE_FINGERPRINT_PARSERS', 'MAX_BASELINE_TITLE_LENGTH',
  'MAX_BASELINE_RESOURCE_HOSTS', 'MAX_BASELINE_IDENTIFIERS',
] as const);

export const WORKSPACE_DOMAIN_COMPATIBILITY_FACADES = Object.freeze([
  ['frontend/src/lib/analysis/brand-profile-model.ts', 'packages/workspace/brand-profile-model.mts'],
  ['frontend/src/lib/analysis/campaign-model.ts', 'packages/workspace/campaign-model.mts'],
  ['frontend/src/lib/analysis/watchlist-store.ts', 'packages/workspace/watchlist-store.mts'],
  ['frontend/src/lib/analysis/shortlist-model.ts', 'packages/workspace/shortlist-model.mts'],
  ['frontend/src/lib/analysis/ct-history.ts', 'packages/workspace/ct-history.mts'],
  ['frontend/src/lib/analysis/detection-rule-model.ts', 'packages/workspace/detection-rule-model.mts'],
  ['frontend/src/lib/analysis/relationship-observation-model.ts', 'packages/workspace/relationship-observation-model.mts'],
  ['frontend/src/lib/analysis/website-snapshot-model.ts', 'packages/workspace/website-snapshot-model.mts'],
  ['frontend/src/lib/analysis/bulk-session-model.ts', 'packages/workspace/bulk-session-model.mts'],
  ['frontend/src/lib/analysis/investigation-template-model.ts', 'packages/workspace/investigation-template-model.mts'],
  ['frontend/src/lib/analysis/bulk-review-model.ts', 'packages/workspace/bulk-review-model.mts'],
  ['frontend/src/lib/analysis/watchlist-history.ts', 'packages/workspace/watchlist-history.mts'],
  ['frontend/src/lib/analysis/page-baseline.ts', 'packages/workspace/page-baseline.mts'],
  ['frontend/src/lib/analysis/bulk-sort.ts', 'packages/workspace/bulk-sort.mts'],
  ['frontend/src/lib/analysis/dns-record-normalization.ts', 'packages/workspace/dns-record-normalization.mts'],
  ['frontend/src/lib/analysis/investigation-guide.ts', 'packages/workspace/investigation-guide.mts'],
] as const);

const [, CAMPAIGNS_SECTION_ID, BRAND_PROFILES_SECTION_ID, WATCHLISTS_SECTION_ID,
  SHORTLIST_SECTION_ID, DETECTION_RULES_SECTION_ID, RELATIONSHIP_OBSERVATIONS_SECTION_ID,
  BULK_SESSIONS_SECTION_ID, WEBSITE_SNAPSHOTS_SECTION_ID, INVESTIGATION_TEMPLATES_SECTION_ID,
  BULK_REVIEW_SECTION_ID] = WORKSPACE_ARCHIVE_SECTION_IDS;

export const BRAND_PROFILE_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.brand-profiles', kind: 'browser_store', schema: null, currentVersion: BRAND_PROFILE_SCHEMA_VERSION,
  supportedVersions: BRAND_PROFILE_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_PROFILE_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Versions 6–11 remain readable. Version 12 adds optional sourced customer-action references without collection authority or changes to matching and scoring.',
});
export const CAMPAIGN_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.campaigns', kind: 'browser_store', schema: null, currentVersion: CAMPAIGN_SCHEMA_VERSION,
  supportedVersions: CAMPAIGN_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'exact_current_only', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_CAMPAIGN_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'The unchanged public version 1 envelope is the browser baseline; unsupported roots and explicit future versions are preserved without write.',
});
export const WATCHLIST_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.watchlists', kind: 'browser_store', schema: null, currentVersion: WATCHLIST_SCHEMA_VERSION,
  supportedVersions: WATCHLIST_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_WATCHLIST_READ_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Version 3 adds page and favicon quality, version 7 member check times and two source-labelled values per registration field, and version 8 changes awaiting review. Older rows gain none of these. Unversioned maps are outside this boundary.',
});
export const SHORTLIST_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.shortlist', kind: 'browser_store', schema: null, currentVersion: SHORTLIST_SCHEMA_VERSION,
  supportedVersions: SHORTLIST_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'exact_current_only', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_SHORTLIST_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'The unchanged public version 3 envelope is the browser baseline; unversioned arrays are outside the compatibility boundary.',
});
export const CT_HISTORY_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.ct-history', kind: 'browser_store', schema: null, currentVersion: CT_HISTORY_SCHEMA_VERSION,
  supportedVersions: CT_HISTORY_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'exact_current_only', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_CT_HISTORY_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'The unchanged public version 3 writer is the v2 browser baseline; future stores are preserved without write.',
});
export const DETECTION_RULE_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.detection-rules', kind: 'browser_store', schema: null, currentVersion: DETECTION_RULE_SCHEMA_VERSION,
  supportedVersions: DETECTION_RULE_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_RULE_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Only allowlisted structured rule fields and operators survive normalisation; the schema string belongs to portable exports.',
});
export const RELATIONSHIP_OBSERVATION_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.relationship-observations', kind: 'browser_store', schema: null,
  currentVersion: RELATIONSHIP_OBSERVATION_SCHEMA_VERSION, supportedVersions: RELATIONSHIP_OBSERVATION_BROWSER_SUPPORTED_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current',
  writeSemantics: 'normalized_rewrite', byteBudget: MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Public version 1 observations migrate with unknown contributing-source provenance. Version 2 retains bounded per-domain source states and times; identities remain derived from normalised values and members.',
});
export const WEBSITE_SNAPSHOT_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.website-snapshots', kind: 'browser_store', schema: null,
  currentVersion: WEBSITE_SNAPSHOT_SCHEMA_VERSION, supportedVersions: WEBSITE_SNAPSHOT_BROWSER_SUPPORTED_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current',
  writeSemantics: 'normalized_rewrite', byteBudget: MAX_WEBSITE_SNAPSHOT_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Public versions 4 and 5 retain their original fingerprint algorithm on migration. Current snapshots record fingerprint provenance so parser changes cannot become target changes; raw lookup payloads, contact data, certificate bytes and fetched bodies remain excluded.',
});
export const BULK_SESSION_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.bulk-sessions', kind: 'browser_store', schema: null, currentVersion: BULK_SESSION_SCHEMA_VERSION,
  supportedVersions: BULK_SESSION_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_BULK_SESSION_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Public schemas 4 and 5 remain readable with their original observation provenance. Schema 6 retains explicit page and favicon collection quality for saved evidence handoffs, and schema 8 retains the source of registration values; future versions are preserved without rewrite.',
});
export const INVESTIGATION_TEMPLATE_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.investigation-templates', kind: 'browser_store', schema: null,
  currentVersion: INVESTIGATION_TEMPLATE_VERSION, supportedVersions: INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current',
  writeSemantics: 'normalized_rewrite', byteBudget: MAX_INVESTIGATION_TEMPLATE_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Public version 2 remains readable. Version 3 retains optional lesson-revision provenance without Case identities or note text. Guidance remains bound to built-in stages and cannot execute actions or remove mandatory request gates.',
});
export const BULK_REVIEW_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.bulk-review', kind: 'browser_store', schema: null, currentVersion: BULK_REVIEW_SCHEMA_VERSION,
  supportedVersions: BULK_REVIEW_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current', writeSemantics: 'normalized_rewrite',
  byteBudget: MAX_BULK_REVIEW_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Bounded saved Bulk filter views and per-domain review states only; scan results, contacts, notes, and case disposition remain separate.',
});

export const BRAND_PROFILE_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.brand-profiles', kind: 'export', schema: BRAND_PROFILE_SCHEMA, currentVersion: BRAND_PROFILE_SCHEMA_VERSION,
  supportedVersions: SUPPORTED_BRAND_PROFILE_SCHEMA_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_PROFILE_IMPORT_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Supported exports merge non-destructively by bounded profile identity. Candidate decisions cannot be reassigned to a different Brand identifier with the same name.',
});
export const CAMPAIGN_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.campaigns', kind: 'export', schema: CAMPAIGN_SCHEMA, currentVersion: CAMPAIGN_SCHEMA_VERSION,
  supportedVersions: CAMPAIGN_EXPORT_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_CAMPAIGN_IMPORT_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'The unchanged public version 1 campaign export merges non-destructively by bounded campaign identity.',
});
export const WATCHLIST_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.watchlists', kind: 'export', schema: WATCHLIST_SCHEMA, currentVersion: WATCHLIST_EXCHANGE_VERSION,
  supportedVersions: WATCHLIST_EXPORT_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_WATCHLIST_PORTABLE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Versions 2–7 stay readable. Version 6 pauses membership overflow without pruning domains, version 7 adds member check times and source-labelled registration values, and version 8 adds changes awaiting review. Older rows gain none of these. Brand contexts are retained.',
});
export const SHORTLIST_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.shortlist', kind: 'export', schema: SHORTLIST_SCHEMA, currentVersion: SHORTLIST_SCHEMA_VERSION,
  supportedVersions: SUPPORTED_SHORTLIST_SCHEMA_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_SHORTLIST_IMPORT_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'The unchanged public schema 3 shortlist export merges bounded domain records non-destructively.',
});
export const DETECTION_RULE_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.detection-rules', kind: 'export', schema: DETECTION_RULE_SCHEMA, currentVersion: DETECTION_RULE_SCHEMA_VERSION,
  supportedVersions: DETECTION_RULE_EXPORT_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_RULE_IMPORT_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Non-destructive rule merge; imported conditions remain allowlisted and non-executable.',
});
export const RELATIONSHIP_OBSERVATION_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.relationship-observations', kind: 'export', schema: RELATIONSHIP_OBSERVATION_SCHEMA,
  currentVersion: RELATIONSHIP_OBSERVATION_SCHEMA_VERSION, supportedVersions: RELATIONSHIP_OBSERVATION_EXPORT_SUPPORTED_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_RELATIONSHIP_OBSERVATION_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Version 1 archive sections migrate to version 2 without inventing source provenance. Bounded contributing-source states and times survive current export; raw lookup responses remain excluded.',
});
export const WEBSITE_SNAPSHOT_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.website-snapshots', kind: 'export', schema: WEBSITE_SNAPSHOT_SCHEMA,
  currentVersion: WEBSITE_SNAPSHOT_SCHEMA_VERSION, supportedVersions: SUPPORTED_WEBSITE_SNAPSHOT_SCHEMA_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_WEBSITE_SNAPSHOT_IMPORT_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Public schema 4 and 5 sections migrate non-destructively with preserved fingerprint provenance. Unknown detector versions remain unknown; fetched bodies remain excluded.',
});
export const BULK_SESSION_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.bulk-sessions', kind: 'export', schema: BULK_SESSION_SCHEMA, currentVersion: BULK_SESSION_SCHEMA_VERSION,
  supportedVersions: SUPPORTED_BULK_SESSION_SCHEMA_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_BULK_SESSION_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Older public schemas migrate without invented observation times, collection outcomes or registration sources. Current exports retain source-qualified relationship evidence, bounded profile context, collection quality and the source of registration values.',
});
export const INVESTIGATION_TEMPLATE_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.investigation-templates', kind: 'export', schema: INVESTIGATION_TEMPLATE_SCHEMA,
  currentVersion: INVESTIGATION_TEMPLATE_VERSION, supportedVersions: INVESTIGATION_TEMPLATE_SUPPORTED_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_INVESTIGATION_TEMPLATE_IMPORT_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Version 3 exports authored guidance and optional content-hash lesson provenance. Public version 2 remains readable; future versions fail closed.',
});
export const BULK_REVIEW_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.bulk-review', kind: 'export', schema: BULK_REVIEW_SCHEMA, currentVersion: BULK_REVIEW_SCHEMA_VERSION,
  supportedVersions: BULK_REVIEW_EXPORT_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_BULK_REVIEW_STORE_BYTES, owner: WORKSPACE_LIFECYCLE_OWNER,
  note: 'Workspace-archive section for saved Bulk views and explicit review states; network collection and case disposition are never changed by import.',
});

export const WORKSPACE_PORTABILITY_COMPATIBILITY = Object.freeze([
  BRAND_PROFILE_BROWSER_COMPATIBILITY, CAMPAIGN_BROWSER_COMPATIBILITY, WATCHLIST_BROWSER_COMPATIBILITY,
  SHORTLIST_BROWSER_COMPATIBILITY, CT_HISTORY_BROWSER_COMPATIBILITY, DETECTION_RULE_BROWSER_COMPATIBILITY,
  RELATIONSHIP_OBSERVATION_BROWSER_COMPATIBILITY, WEBSITE_SNAPSHOT_BROWSER_COMPATIBILITY,
  BULK_SESSION_BROWSER_COMPATIBILITY, INVESTIGATION_TEMPLATE_BROWSER_COMPATIBILITY, BULK_REVIEW_BROWSER_COMPATIBILITY,
  BRAND_PROFILE_EXPORT_COMPATIBILITY, CAMPAIGN_EXPORT_COMPATIBILITY, WATCHLIST_EXPORT_COMPATIBILITY,
  SHORTLIST_EXPORT_COMPATIBILITY, DETECTION_RULE_EXPORT_COMPATIBILITY, RELATIONSHIP_OBSERVATION_EXPORT_COMPATIBILITY,
  WEBSITE_SNAPSHOT_EXPORT_COMPATIBILITY, BULK_SESSION_EXPORT_COMPATIBILITY,
  INVESTIGATION_TEMPLATE_EXPORT_COMPATIBILITY, BULK_REVIEW_EXPORT_COMPATIBILITY,
] as const);

function archiveSectionReference(
  sectionId: string,
  descriptor: typeof WORKSPACE_PORTABILITY_COMPATIBILITY[number],
) {
  if (!descriptor.schema) throw new TypeError(`Workspace archive section ${sectionId} must name a portable schema.`);
  return Object.freeze({
    sectionId,
    schema: descriptor.schema,
    version: descriptor.currentVersion,
    supportedVersions: descriptor.supportedVersions,
  });
}

export const WORKSPACE_PORTABILITY_ARCHIVE_SECTION_REFERENCES = Object.freeze([
  archiveSectionReference(CAMPAIGNS_SECTION_ID, CAMPAIGN_EXPORT_COMPATIBILITY),
  archiveSectionReference(BRAND_PROFILES_SECTION_ID, BRAND_PROFILE_EXPORT_COMPATIBILITY),
  archiveSectionReference(WATCHLISTS_SECTION_ID, WATCHLIST_EXPORT_COMPATIBILITY),
  archiveSectionReference(SHORTLIST_SECTION_ID, SHORTLIST_EXPORT_COMPATIBILITY),
  archiveSectionReference(DETECTION_RULES_SECTION_ID, DETECTION_RULE_EXPORT_COMPATIBILITY),
  archiveSectionReference(RELATIONSHIP_OBSERVATIONS_SECTION_ID, RELATIONSHIP_OBSERVATION_EXPORT_COMPATIBILITY),
  archiveSectionReference(BULK_SESSIONS_SECTION_ID, BULK_SESSION_EXPORT_COMPATIBILITY),
  archiveSectionReference(WEBSITE_SNAPSHOTS_SECTION_ID, WEBSITE_SNAPSHOT_EXPORT_COMPATIBILITY),
  archiveSectionReference(INVESTIGATION_TEMPLATES_SECTION_ID, INVESTIGATION_TEMPLATE_EXPORT_COMPATIBILITY),
  archiveSectionReference(BULK_REVIEW_SECTION_ID, BULK_REVIEW_EXPORT_COMPATIBILITY),
]);

export function serialiseWorkspacePortableJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function serialiseWorkspacePortableJsonLine(value: unknown): string {
  return `${serialiseWorkspacePortableJson(value)}\n`;
}
