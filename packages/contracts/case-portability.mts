import { MAX_DOMAIN_NAME_LENGTH } from './domain-name.mts';
import { defineSchemaCompatibility } from './schema-compatibility.mts';

export const CASE_CONTRACT_OWNER = 'packages/contracts/case-portability.mts';
export const CASE_LIFECYCLE_OWNER = 'packages/contracts/case-portability-lifecycle.mts';
export const MAX_CASE_OBJECTIVE_LENGTH = 320;
// These published export names identify a format checkpoint, not the newest
// application patch. Release verification reads the preceding tag's durable
// commitments directly. Historical readers use fixed schema epochs below.
export const LATEST_PUBLIC_APPLICATION_VERSION = '2.4.0';
export const LATEST_PUBLIC_CASE_SCHEMA_VERSION = 16;
export const LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION = 12;
export const LATEST_PUBLIC_CASE_RESPONSE_PACKET_VERSION = 10;
export const LATEST_PUBLIC_CASE_RESPONSE_REVIEW_INPUTS_VERSION = 4;
export const LATEST_PUBLIC_WORKSPACE_ARCHIVE_VERSION = 9;

export const CASE_PORTABILITY_IDENTITY_CONSTANTS = Object.freeze([
  'LATEST_PUBLIC_APPLICATION_VERSION',
  'LATEST_PUBLIC_CASE_SCHEMA_VERSION',
  'LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION',
  'LATEST_PUBLIC_CASE_RESPONSE_PACKET_VERSION',
  'LATEST_PUBLIC_CASE_RESPONSE_REVIEW_INPUTS_VERSION',
  'LATEST_PUBLIC_WORKSPACE_ARCHIVE_VERSION',
  'PUBLISHED_V2_2_CASE_SCHEMA_VERSION',
  'PUBLISHED_V2_2_CASE_REPORT_SCHEMA_VERSION',
  'PUBLISHED_V2_2_CASE_RESPONSE_PACKET_VERSION',
  'PUBLISHED_V2_2_CASE_RESPONSE_REVIEW_INPUTS_VERSION',
  'PUBLISHED_V2_2_WORKSPACE_ARCHIVE_VERSION',
  'PUBLISHED_V2_3_CASE_SCHEMA_VERSION',
  'PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION',
  'PUBLISHED_V2_3_CASE_RESPONSE_PACKET_VERSION',
  'PUBLISHED_V2_3_CASE_RESPONSE_REVIEW_INPUTS_VERSION',
  'PUBLISHED_V2_3_WORKSPACE_ARCHIVE_VERSION',
  'CASE_BROWSER_STORE_LIFECYCLE_SCHEMA',
  'CASE_EXPORT_LIFECYCLE_SCHEMA',
  'CASE_SCHEMA_VERSION',
  'INCIDENT_CASE_SCHEMA_VERSION',
  'CASE_BROWSER_SUPPORTED_VERSIONS',
  'CASE_IMPORT_VERSIONS',
  'CASE_REPORT_SCHEMA',
  'CASE_REPORT_SCHEMA_VERSION',
  'CASE_REPORT_OUTPUT_VERSIONS',
  'CASE_RESPONSE_PACKET_SCHEMA',
  'CASE_RESPONSE_PACKET_VERSION',
  'CASE_RESPONSE_PACKET_OUTPUT_VERSIONS',
  'SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS',
  'CASE_RESPONSE_REVIEW_INPUTS_SCHEMA',
  'CASE_RESPONSE_REVIEW_INPUTS_VERSION',
  'SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS',
  'CLI_CASE_PACK_SCHEMA',
  'CLI_CASE_PACK_VERSION',
  'CLI_CASE_PACK_WRITER_FIXTURE_ID',
  'CLI_CASE_PACK_INPUT_CASE_VERSIONS',
  'SUPPORTED_CLI_CASE_PACK_VERSIONS',
  'CLI_CASE_PACK_CASE_REPORT_EPOCHS',
  'WORKSPACE_ARCHIVE_SCHEMA',
  'PUBLIC_WORKSPACE_ARCHIVE_VERSION',
  'WORKSPACE_ARCHIVE_VERSION',
  'WORKSPACE_ARCHIVE_WRITER_FIXTURE_ID',
  'SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS',
  'PUBLIC_WORKSPACE_ARCHIVE_SECTION_IDS',
  'WORKSPACE_ARCHIVE_SECTION_IDS',
  'WORKSPACE_ARCHIVE_CASE_SECTION',
  'WORKSPACE_SETTINGS_SCHEMA',
  'WORKSPACE_SETTINGS_VERSION',
  'ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA',
  'ENCRYPTED_WORKSPACE_ARCHIVE_VERSION',
] as const);

export const CASE_PORTABILITY_BOUND_CONSTANTS = Object.freeze([
  'MAX_CASE_OBJECTIVE_LENGTH',
  'MAX_CASES',
  'MAX_NOTES_PER_CASE',
  'MAX_NOTE_LENGTH',
  'MAX_TAGS_PER_CASE',
  'MAX_CASE_IMPORT_BYTES',
  'MAX_CASE_STORE_BYTES',
  'MAX_EDITABLE_CASE_INPUT_BYTES',
  'MAX_EDITABLE_CASE_OUTPUT_BYTES',
  'MAX_EVIDENCE_SNAPSHOTS_PER_CASE',
  'MAX_EVIDENCE_FACTORS',
  'MAX_EVIDENCE_NAMESERVERS',
  'MAX_EVIDENCE_MUTATIONS',
  'MAX_EVIDENCE_STRING_LENGTH',
  'MAX_EVIDENCE_TITLE_LENGTH',
  'MAX_EVIDENCE_DETAIL_LENGTH',
  'MAX_EVIDENCE_CHANGES',
  'MAX_CASE_BRAND_PROFILE_IDS',
  'MAX_CASE_BRAND_PROFILE_ID_CANDIDATES',
  'MAX_CASE_EVIDENCE_PINS',
  'MAX_CASE_CHECKPOINT_FACTS',
  'MAX_CASE_DECISIONS',
  'MAX_CASE_ACTIONS',
  'MAX_CASE_ACTION_EVENTS_PER_ACTION',
  'MAX_CASE_ACTION_EVENTS_PER_CASE',
  'MAX_CASE_ACTION_BYTES',
  'MAX_CASE_ACTION_HISTORY_BYTES_PER_CASE',
  'MAX_CASE_OBSERVED_EFFECT_REVIEWS',
  'MAX_CASE_CLOSURES',
  'MAX_CASE_ASSERTIONS',
  'MAX_CASE_MANUAL_TRAIL_EVENTS',
  'MAX_CASE_SIGHTINGS',
  'MAX_RESPONSE_LABEL_LENGTH',
  'MAX_RESPONSE_VALUE_LENGTH',
  'MAX_RESPONSE_RATIONALE_LENGTH',
  'MAX_RESPONSE_RECIPIENT_LENGTH',
  'MAX_RESPONSE_REFERENCE_LENGTH',
  'MAX_RESPONSE_LIMITATIONS',
  'MAX_RESPONSE_LIMITATION_LENGTH',
  'MAX_DECISION_PIN_REFERENCES',
  'MAX_TRAIL_TARGET_LENGTH',
  'MAX_ASSERTION_PROVENANCE_LABELS',
  'MAX_ASSERTION_PROVENANCE_MARKINGS',
  'MAX_ABUSIVE_URLS',
  'MAX_RESPONSE_CONTACTS',
  'MAX_RESPONSE_ACTION_HISTORY',
  'MAX_RESPONSE_HARM_LENGTH',
  'MAX_AFFECTED_PARTY_LENGTH',
  'MAX_ABUSE_CATEGORY_LENGTH',
  'MAX_EXACT_URL_LENGTH',
  'MAX_RESPONSE_ARTEFACT_REFERENCES',
  'MAX_RESPONSE_SELECTED_EVIDENCE',
  'MAX_RESPONSE_CONTRADICTIONS',
  'RESPONSE_ROUTE_STALE_AFTER_DAYS',
  'MAX_RESPONSE_AUTHORISATION_CLOCK_SKEW_MS',
  'MAX_CASE_PACK_INPUT_BYTES',
  'MAX_CASE_PACK_CASES',
  'MAX_WORKSPACE_ARCHIVE_BYTES',
  'MAX_WORKSPACE_ARCHIVE_SECTION_BYTES',
  'MAX_WORKSPACE_ARCHIVE_SECTIONS',
  'WORKSPACE_ARCHIVE_PBKDF2_ITERATIONS',
  'MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS',
  'MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES',
  'MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES',
] as const);

export const CASE_DOMAIN_COMPATIBILITY_FACADES = Object.freeze([
  ['frontend/src/lib/analysis/case-brand-profile-references.ts', 'packages/cases/case-brand-profile-references.mts'],
  ['frontend/src/lib/analysis/case-evidence-model.ts', 'packages/cases/case-evidence-model.mts'],
  ['frontend/src/lib/analysis/case-investigation-branch-model.ts', 'packages/cases/case-investigation-branch-model.mts'],
  ['frontend/src/lib/analysis/case-migration-model.ts', 'packages/cases/case-migration-model.mts'],
  ['frontend/src/lib/analysis/case-model.ts', 'packages/cases/case-model.mts'],
  ['frontend/src/lib/analysis/case-record-contracts.ts', 'packages/cases/case-record-contracts.mts'],
  ['frontend/src/lib/analysis/case-record-core.ts', 'packages/cases/case-record-core.mts'],
  ['frontend/src/lib/analysis/case-record-model.ts', 'packages/cases/case-record-model.mts'],
  ['frontend/src/lib/analysis/case-record-operations.ts', 'packages/cases/case-record-operations.mts'],
  ['frontend/src/lib/analysis/case-report.ts', 'packages/cases/case-report.mts'],
  ['frontend/src/lib/analysis/case-response-model.ts', 'packages/cases/case-response-model.mts'],
  ['frontend/src/lib/analysis/case-response-packet.ts', 'packages/cases/case-response-packet.mts'],
  ['frontend/src/lib/analysis/case-storage-model.ts', 'packages/cases/case-storage-model.mts'],
  ['frontend/src/lib/analysis/case-type-evidence-readiness.ts', 'packages/cases/case-type-evidence-readiness.mts'],
  ['frontend/src/lib/analysis/http-summary.ts', 'packages/cases/http-summary.mts'],
  ['frontend/src/lib/analysis/opaque-reference-id.ts', 'packages/cases/opaque-reference-id.mts'],
  ['frontend/src/lib/analysis/workspace-archive.ts', 'packages/workspace/workspace-archive.mts'],
  ['frontend/src/lib/analysis/workspace-archive-crypto.ts', 'packages/workspace/workspace-archive-crypto.mts'],
] as const);

export const CASE_DOMAIN_RUNTIME_ADAPTERS = Object.freeze([
  'frontend/src/lib/cases.ts',
  'frontend/src/lib/workspace-archive.ts',
] as const);

export const CASE_BROWSER_STORE_LIFECYCLE_SCHEMA = 'whoisleuth.browser.case-store';
export const CASE_EXPORT_LIFECYCLE_SCHEMA = 'whoisleuth.case-export';
export const PUBLIC_CASE_SCHEMA_VERSION = 12;
export const PUBLISHED_V2_CASE_SCHEMA_VERSION = 13;
export const PUBLISHED_V2_2_CASE_SCHEMA_VERSION = 14;
export const PUBLISHED_V2_3_CASE_SCHEMA_VERSION = 15;
export const INCIDENT_CASE_SCHEMA_VERSION = 16;
export const EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION = 17;
export const OBJECT_RESPONSE_CASE_SCHEMA_VERSION = 18;
export const DELIVERY_CORRECTION_CASE_SCHEMA_VERSION = 19;
export const COLLECTION_RECEIPT_CASE_SCHEMA_VERSION = 20;
export const SIGHTING_CONTEXT_CASE_SCHEMA_VERSION = 21;
export const ANALYST_CONTEXT_CASE_SCHEMA_VERSION = 22;
export const ROUTE_GUIDANCE_CASE_SCHEMA_VERSION = 23;
export const PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION = 24;
export const CASE_SCHEMA_VERSION = PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION;
export const CASE_BROWSER_SUPPORTED_VERSIONS = Object.freeze([
  PUBLIC_CASE_SCHEMA_VERSION,
  PUBLISHED_V2_CASE_SCHEMA_VERSION,
  PUBLISHED_V2_2_CASE_SCHEMA_VERSION,
  PUBLISHED_V2_3_CASE_SCHEMA_VERSION,
  INCIDENT_CASE_SCHEMA_VERSION,
  EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION,
  OBJECT_RESPONSE_CASE_SCHEMA_VERSION,
  DELIVERY_CORRECTION_CASE_SCHEMA_VERSION,
  COLLECTION_RECEIPT_CASE_SCHEMA_VERSION,
  SIGHTING_CONTEXT_CASE_SCHEMA_VERSION,
  ANALYST_CONTEXT_CASE_SCHEMA_VERSION,
  ROUTE_GUIDANCE_CASE_SCHEMA_VERSION,
  CASE_SCHEMA_VERSION,
] as const);
export const CASE_IMPORT_VERSIONS = CASE_BROWSER_SUPPORTED_VERSIONS;

export const CASE_REPORT_SCHEMA = 'whoisleuth.case-report';
export const PUBLIC_CASE_REPORT_SCHEMA_VERSION = 8;
export const PUBLISHED_V2_CASE_REPORT_SCHEMA_VERSION = 9;
export const PUBLISHED_V2_2_CASE_REPORT_SCHEMA_VERSION = 10;
export const PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION = 11;
export const EVIDENCE_FOLLOW_UP_CASE_REPORT_SCHEMA_VERSION = 13;
export const OBJECT_RESPONSE_CASE_REPORT_SCHEMA_VERSION = 14;
export const DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION = 15;
export const CASE_REPORT_SCHEMA_VERSION = 16;
export const CASE_REPORT_OUTPUT_VERSIONS = Object.freeze([
  PUBLISHED_V2_CASE_REPORT_SCHEMA_VERSION,
  PUBLISHED_V2_2_CASE_REPORT_SCHEMA_VERSION,
  PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION,
  LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION,
  EVIDENCE_FOLLOW_UP_CASE_REPORT_SCHEMA_VERSION,
  OBJECT_RESPONSE_CASE_REPORT_SCHEMA_VERSION,
  DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION,
  CASE_REPORT_SCHEMA_VERSION,
] as const);

export const CASE_RESPONSE_PACKET_SCHEMA = 'whoisleuth.case-response-packet';
export const PUBLIC_CASE_RESPONSE_PACKET_VERSION = 6;
export const PUBLISHED_V2_CASE_RESPONSE_PACKET_VERSION = 7;
export const PUBLISHED_V2_2_CASE_RESPONSE_PACKET_VERSION = 8;
export const PUBLISHED_V2_3_CASE_RESPONSE_PACKET_VERSION = 9;
export const EVIDENCE_FOLLOW_UP_CASE_RESPONSE_PACKET_VERSION = 11;
export const OBJECT_RESPONSE_CASE_PACKET_VERSION = 12;
export const DELIVERY_CORRECTION_CASE_RESPONSE_PACKET_VERSION = 13;
export const CASE_RESPONSE_PACKET_VERSION = 14;
export const CASE_RESPONSE_PACKET_OUTPUT_VERSIONS = Object.freeze([
  PUBLIC_CASE_RESPONSE_PACKET_VERSION,
  PUBLISHED_V2_CASE_RESPONSE_PACKET_VERSION,
  PUBLISHED_V2_2_CASE_RESPONSE_PACKET_VERSION,
  PUBLISHED_V2_3_CASE_RESPONSE_PACKET_VERSION,
  LATEST_PUBLIC_CASE_RESPONSE_PACKET_VERSION,
  EVIDENCE_FOLLOW_UP_CASE_RESPONSE_PACKET_VERSION,
  OBJECT_RESPONSE_CASE_PACKET_VERSION,
  DELIVERY_CORRECTION_CASE_RESPONSE_PACKET_VERSION,
  CASE_RESPONSE_PACKET_VERSION,
] as const);
export const SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS = CASE_RESPONSE_PACKET_OUTPUT_VERSIONS;
export const CASE_RESPONSE_REVIEW_INPUTS_SCHEMA = 'whoisleuth.case-response-review-inputs';
export const PUBLISHED_V2_CASE_RESPONSE_REVIEW_INPUTS_VERSION = 1;
export const PUBLISHED_V2_2_CASE_RESPONSE_REVIEW_INPUTS_VERSION = 2;
export const PUBLISHED_V2_3_CASE_RESPONSE_REVIEW_INPUTS_VERSION = 3;
export const EVIDENCE_FOLLOW_UP_CASE_RESPONSE_REVIEW_INPUTS_VERSION = 5;
export const OBJECT_RESPONSE_CASE_REVIEW_INPUTS_VERSION = 6;
export const DELIVERY_CORRECTION_CASE_REVIEW_INPUTS_VERSION = 7;
export const CASE_RESPONSE_REVIEW_INPUTS_VERSION = 8;
export const SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS = Object.freeze([
  PUBLISHED_V2_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
  PUBLISHED_V2_2_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
  PUBLISHED_V2_3_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
  LATEST_PUBLIC_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
  EVIDENCE_FOLLOW_UP_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
  OBJECT_RESPONSE_CASE_REVIEW_INPUTS_VERSION,
  DELIVERY_CORRECTION_CASE_REVIEW_INPUTS_VERSION,
  CASE_RESPONSE_REVIEW_INPUTS_VERSION,
] as const);

export const CLI_CASE_PACK_SCHEMA = 'whoisleuth.cli.case-pack';
export const CLI_CASE_PACK_VERSION = 2;
export const CLI_CASE_PACK_WRITER_FIXTURE_ID = `cli-case-pack-v${CLI_CASE_PACK_VERSION}-case-v${CASE_SCHEMA_VERSION}-current`;
export const CLI_CASE_PACK_INPUT_CASE_VERSIONS = Object.freeze(
  CASE_IMPORT_VERSIONS.filter((version) => version >= PUBLISHED_V2_3_CASE_SCHEMA_VERSION),
);
export const SUPPORTED_CLI_CASE_PACK_VERSIONS = Object.freeze([CLI_CASE_PACK_VERSION] as const);
export const CLI_CASE_PACK_ROOT_KEYS = Object.freeze(['version', 'exportedAt', 'cases', 'packet', 'integrity'] as const);
export const CLI_CASE_PACK_PACKET_KEYS = Object.freeze(['schema', 'version', 'audience', 'reviewed', 'reports', 'redactionManifest', 'limitations'] as const);
export const CLI_CASE_PACK_PUBLIC_REPORT_KEYS = Object.freeze(['schema', 'schemaVersion', 'generatedAt', 'application', 'case', 'currentAssessment', 'evidenceTimeline', 'analystResponse', 'limitations'] as const);
export const CLI_CASE_PACK_REPORT_KEYS = Object.freeze(['schema', 'schemaVersion', 'generatedAt', 'application', 'case', 'currentAssessment', 'evidenceTimeline', 'analystResponse', 'responseLifecycle', 'limitations'] as const);
export const CLI_CASE_PACK_INTEGRITY_KEYS = Object.freeze(['algorithm', 'canonicalization', 'digestSha256'] as const);
export const CLI_CASE_PACK_CURRENT_REDACTION_KEYS = Object.freeze(['excluded', 'sourceCaseCount', 'brandProfileReferencesOmitted'] as const);
export const CLI_CASE_PACK_LIMITATIONS = Object.freeze([
  'This local package is browser-importable through its top-level case collection and does not upload or submit evidence.',
  'The reviewed flag records a deliberate CLI choice; it does not prove recipient authorisation, factual correctness, or legal sufficiency.',
  'Importing the package does not restore fields excluded by its audience profile.',
] as const);
export const CLI_CASE_PACK_CASE_REPORT_EPOCHS = Object.freeze([
  Object.freeze({ caseVersions: Object.freeze([PUBLIC_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([PUBLIC_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([PUBLISHED_V2_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([PUBLISHED_V2_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([PUBLISHED_V2_2_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([PUBLISHED_V2_2_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([PUBLISHED_V2_3_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([INCIDENT_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([EVIDENCE_FOLLOW_UP_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([OBJECT_RESPONSE_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([OBJECT_RESPONSE_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([DELIVERY_CORRECTION_CASE_SCHEMA_VERSION, COLLECTION_RECEIPT_CASE_SCHEMA_VERSION, SIGHTING_CONTEXT_CASE_SCHEMA_VERSION, ANALYST_CONTEXT_CASE_SCHEMA_VERSION, ROUTE_GUIDANCE_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION] as const) }),
  Object.freeze({ caseVersions: Object.freeze([PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION] as const), reportVersions: Object.freeze([CASE_REPORT_SCHEMA_VERSION] as const) }),
] as const);

export function caseReportVersionMatchesCase(caseVersion: number, reportVersion: unknown): boolean {
  return typeof reportVersion === 'number'
    && Number.isSafeInteger(reportVersion)
    && CLI_CASE_PACK_CASE_REPORT_EPOCHS.some((epoch) => (
      epoch.caseVersions.some((version) => version === caseVersion)
      && epoch.reportVersions.some((version) => version === reportVersion)
    ));
}

export const WORKSPACE_ARCHIVE_SCHEMA = 'whoisleuth.workspace-archive';
export const PUBLIC_WORKSPACE_ARCHIVE_VERSION = 5;
export const PUBLISHED_V2_WORKSPACE_ARCHIVE_VERSION = 6;
export const PUBLISHED_V2_2_WORKSPACE_ARCHIVE_VERSION = 7;
export const PUBLISHED_V2_3_WORKSPACE_ARCHIVE_VERSION = 8;
export const WORKSPACE_ARCHIVE_VERSION = 10;
export const WORKSPACE_ARCHIVE_WRITER_FIXTURE_ID = `workspace-archive-v${WORKSPACE_ARCHIVE_VERSION}-case-v${CASE_SCHEMA_VERSION}-empty-current`;
export const SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS = Object.freeze([
  PUBLIC_WORKSPACE_ARCHIVE_VERSION,
  PUBLISHED_V2_WORKSPACE_ARCHIVE_VERSION,
  PUBLISHED_V2_2_WORKSPACE_ARCHIVE_VERSION,
  PUBLISHED_V2_3_WORKSPACE_ARCHIVE_VERSION,
  LATEST_PUBLIC_WORKSPACE_ARCHIVE_VERSION,
  WORKSPACE_ARCHIVE_VERSION,
] as const);
export function isSupportedWorkspaceArchiveVersion(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS.some((version) => version === value);
}
export const WORKSPACE_ARCHIVE_SECTION_IDS = Object.freeze([
  'cases', 'campaigns', 'brandProfiles', 'watchlists', 'shortlist', 'detectionRules',
  'relationshipObservations', 'bulkSessions', 'websiteSnapshots', 'investigationTemplates',
  'bulkReview', 'analystReviewState', 'caseViews', 'settings',
] as const);
export const PUBLIC_WORKSPACE_ARCHIVE_SECTION_IDS = Object.freeze(
  WORKSPACE_ARCHIVE_SECTION_IDS.filter((id) => id !== 'analystReviewState' && id !== 'caseViews'),
);
export const WORKSPACE_ARCHIVE_CASE_SECTION = Object.freeze({
  id: 'cases',
  schema: null,
  currentVersion: CASE_SCHEMA_VERSION,
  supportedVersions: CASE_IMPORT_VERSIONS,
});
export const WORKSPACE_SETTINGS_SCHEMA = 'whoisleuth.workspace-settings';
export const WORKSPACE_SETTINGS_VERSION = 1;
export const ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA = 'whoisleuth.encrypted-workspace-archive';
export const ENCRYPTED_WORKSPACE_ARCHIVE_VERSION = 1;

export const CASE_PORTABILITY_VERIFIER_DISPATCH = Object.freeze([
  Object.freeze({
    id: 'case-response-packet',
    artifactKind: 'case_response_packet',
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    discriminator: 'root_schema',
    versionField: 'schemaVersion',
    supportedVersions: SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS,
    structureHookId: 'case.packet.structure',
    integrityHookId: 'case.packet.verify',
  }),
  Object.freeze({
    id: 'cli-case-pack',
    artifactKind: 'cli_case_pack',
    schema: CLI_CASE_PACK_SCHEMA,
    discriminator: 'packet_schema',
    versionField: 'packet.version',
    supportedVersions: SUPPORTED_CLI_CASE_PACK_VERSIONS,
    structureHookId: 'case.cli-pack.verify',
    integrityHookId: 'case.cli-pack.verify',
  }),
] as const);

export const MAX_CASES = 500;
export const MAX_NOTES_PER_CASE = 50;
export const MAX_NOTE_LENGTH = 2000;
export const MAX_TAGS_PER_CASE = 20;
export const MAX_TAG_LENGTH = 40;
export const MAX_DOMAIN_LENGTH = MAX_DOMAIN_NAME_LENGTH;
export const MAX_CASE_STORE_BYTES = 4 * 1024 * 1024;
// Formatting and JSON escaping may enlarge an admitted canonical Case store.
// Editable files retain the store budget; the envelope adds bounded metadata.
export const MAX_CASE_IMPORT_BYTES = MAX_CASE_STORE_BYTES * 4;
export const MAX_EDITABLE_CASE_INPUT_BYTES = MAX_CASE_IMPORT_BYTES;
export const MAX_EDITABLE_CASE_OUTPUT_BYTES = MAX_CASE_STORE_BYTES + 256;
export const MAX_EVIDENCE_SNAPSHOTS_PER_CASE = 25;
export const MAX_EVIDENCE_FACTORS = 20;
export const MAX_EVIDENCE_NAMESERVERS = 12;
export const MAX_EVIDENCE_MUTATIONS = 20;
export const MAX_EVIDENCE_STRING_LENGTH = 200;
export const MAX_EVIDENCE_TITLE_LENGTH = 200;
export const MAX_EVIDENCE_DETAIL_LENGTH = 200;
export const MAX_EVIDENCE_CHANGES = 40;
export const MAX_CASE_BRAND_PROFILE_IDS = 8;
export const MAX_CASE_BRAND_PROFILE_ID_CANDIDATES = 32;
export const MAX_CASE_EVIDENCE_PINS = 40;
export const MAX_CASE_CHECKPOINT_FACTS = 20;
export const MAX_CASE_DECISIONS = 30;
export const MAX_CASE_ACTIONS = 50;
export const MAX_CASE_ACTION_EVENTS_PER_ACTION = 40;
export const MAX_CASE_ACTION_EVENTS_PER_CASE = 400;
export const MAX_CASE_ACTION_BYTES = 32 * 1024;
export const MAX_CASE_ACTION_HISTORY_BYTES_PER_CASE = 512 * 1024;
export const MAX_CASE_OBSERVED_EFFECT_REVIEWS = 40;
export const MAX_CASE_CLOSURES = 12;
export const MAX_CASE_ASSERTIONS = 50;
export const MAX_CASE_MANUAL_TRAIL_EVENTS = 80;
export const MAX_CASE_SIGHTINGS = 80;
export const MAX_RESPONSE_LABEL_LENGTH = 80;
export const MAX_RESPONSE_VALUE_LENGTH = 1000;
export const MAX_RESPONSE_RATIONALE_LENGTH = 2000;
export const MAX_RESPONSE_RECIPIENT_LENGTH = 320;
export const MAX_RESPONSE_REFERENCE_LENGTH = 500;
export const MAX_RESPONSE_LIMITATIONS = 8;
export const MAX_RESPONSE_LIMITATION_LENGTH = 240;
export const MAX_DECISION_PIN_REFERENCES = 20;
export const MAX_TRAIL_TARGET_LENGTH = 500;
export const MAX_ASSERTION_PROVENANCE_LABELS = 20;
export const MAX_ASSERTION_PROVENANCE_MARKINGS = 12;
export const MAX_ABUSIVE_URLS = 20;
export const MAX_RESPONSE_CONTACTS = 12;
export const MAX_RESPONSE_ACTION_HISTORY = 20;
export const MAX_RESPONSE_HARM_LENGTH = 2000;
export const MAX_AFFECTED_PARTY_LENGTH = 200;
export const MAX_ABUSE_CATEGORY_LENGTH = 80;
export const MAX_EXACT_URL_LENGTH = 2048;
export const MAX_RESPONSE_ARTEFACT_REFERENCES = 12;
export const MAX_RESPONSE_SELECTED_EVIDENCE = 20;
export const MAX_RESPONSE_CONTRADICTIONS = 20;
export const RESPONSE_ROUTE_STALE_AFTER_DAYS = 30;
export const MAX_RESPONSE_AUTHORISATION_CLOCK_SKEW_MS = 300_000;
export const MAX_CASE_PACK_INPUT_BYTES = 4 * 1024 * 1024;
export const MAX_CASE_PACK_CASES = 25;
export const MAX_WORKSPACE_ARCHIVE_BYTES = 32 * 1024 * 1024;
export const MAX_WORKSPACE_ARCHIVE_SECTION_BYTES = 5 * 1024 * 1024;
export const MAX_WORKSPACE_ARCHIVE_SECTIONS = WORKSPACE_ARCHIVE_SECTION_IDS.length;
export const WORKSPACE_ARCHIVE_PBKDF2_ITERATIONS = 600_000;
export const MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS = 12;
export const MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES = 1024;
export const MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES = Math.ceil(MAX_WORKSPACE_ARCHIVE_BYTES * 4 / 3) + 4096;

export const CASE_BROWSER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.cases', kind: 'browser_store', schema: null, currentVersion: CASE_SCHEMA_VERSION,
  supportedVersions: CASE_BROWSER_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'normalize_to_current',
  writeSemantics: 'normalized_rewrite', byteBudget: MAX_CASE_STORE_BYTES, owner: CASE_LIFECYCLE_OWNER,
  note: 'Declared supported Case stores migrate to the current writer; retired stores are rejected and future stores remain untouched.',
});
export const CASE_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.cases', kind: 'export', schema: null, currentVersion: CASE_SCHEMA_VERSION,
  supportedVersions: CASE_IMPORT_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_CASE_IMPORT_BYTES, owner: CASE_LIFECYCLE_OWNER,
  note: 'Declared supported Case exports merge non-destructively through one bounded reader; other versions fail without mutation.',
});
export const CASE_REPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.case-report', kind: 'export', schema: CASE_REPORT_SCHEMA, currentVersion: CASE_REPORT_SCHEMA_VERSION,
  supportedVersions: CASE_REPORT_OUTPUT_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: null, owner: CASE_LIFECYCLE_OWNER,
  note: 'Supported Case reports are exact readable output contracts; retired and future report versions are unsupported.',
});
export const CASE_RESPONSE_PACKET_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.case-response-packet', kind: 'export', schema: CASE_RESPONSE_PACKET_SCHEMA,
  currentVersion: CASE_RESPONSE_PACKET_VERSION, supportedVersions: CASE_RESPONSE_PACKET_OUTPUT_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only',
  writeSemantics: 'read_only', byteBudget: null, owner: CASE_LIFECYCLE_OWNER,
  note: 'Declared supported packet versions are verified independently; other versions fail closed.',
});
export const CASE_RESPONSE_REVIEW_INPUTS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'derived.case-response-review-inputs', kind: 'derived', schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
  currentVersion: CASE_RESPONSE_REVIEW_INPUTS_VERSION, supportedVersions: SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only',
  writeSemantics: 'read_only', byteBudget: null, owner: CASE_LIFECYCLE_OWNER,
  note: 'Declared supported review inputs remain independently readable for response authorisation; extensions and future versions fail closed.',
});
export const CLI_CASE_PACK_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.cli-case-pack', kind: 'export', schema: CLI_CASE_PACK_SCHEMA, currentVersion: CLI_CASE_PACK_VERSION,
  supportedVersions: SUPPORTED_CLI_CASE_PACK_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_CASE_IMPORT_BYTES, owner: CASE_LIFECYCLE_OWNER,
  note: 'Supported Case packs verify the declared exact Case/report epoch pairs with deterministic sorted-json-v2 integrity.',
});
export const WORKSPACE_ARCHIVE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.workspace-archive', kind: 'export', schema: WORKSPACE_ARCHIVE_SCHEMA,
  currentVersion: WORKSPACE_ARCHIVE_VERSION, supportedVersions: SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_WORKSPACE_ARCHIVE_BYTES, owner: CASE_LIFECYCLE_OWNER,
  note: 'The current workspace carries the current Case contract. Declared historical versions remain readable; version 5 gains an empty Review Item section without inventing decisions, and future envelopes fail without mutation.',
});
export const WORKSPACE_SETTINGS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.workspace-settings-section', kind: 'export', schema: WORKSPACE_SETTINGS_SCHEMA,
  currentVersion: WORKSPACE_SETTINGS_VERSION, supportedVersions: [WORKSPACE_SETTINGS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only',
  writeSemantics: 'non_destructive_merge', byteBudget: null, owner: CASE_LIFECYCLE_OWNER,
  note: 'Nested archive section limited to the active Brand Profile identifier and dark, light, or system theme preference.',
});
export const ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.encrypted-workspace-archive', kind: 'export', schema: ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA,
  currentVersion: ENCRYPTED_WORKSPACE_ARCHIVE_VERSION, supportedVersions: [ENCRYPTED_WORKSPACE_ARCHIVE_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES,
  owner: CASE_LIFECYCLE_OWNER,
  note: 'Version 1 is the exact PBKDF2 and AES-GCM wrapper for supported ordinary workspace envelopes; passphrases remain transient.',
});
export const CASE_PORTABILITY_COMPATIBILITY = Object.freeze([
  CASE_BROWSER_COMPATIBILITY, CASE_EXPORT_COMPATIBILITY, CASE_REPORT_COMPATIBILITY,
  CASE_RESPONSE_PACKET_COMPATIBILITY, CASE_RESPONSE_REVIEW_INPUTS_COMPATIBILITY,
  CLI_CASE_PACK_COMPATIBILITY, WORKSPACE_ARCHIVE_COMPATIBILITY,
  WORKSPACE_SETTINGS_COMPATIBILITY,
  ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY,
] as const);

export function serialiseCasePortableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Canonical compact bytes used for workspace-section checksums and byte counts. */
export function serialiseWorkspaceArchiveSection(value: unknown): string {
  const serialised = JSON.stringify(value);
  if (typeof serialised !== 'string') {
    throw new TypeError('Workspace archive sections must be JSON-serialisable documents.');
  }
  return serialised;
}
