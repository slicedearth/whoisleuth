import { MAX_DOMAIN_NAME_LENGTH } from './domain-name.mts';
import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { defineSchemaLifecycleFamily } from './schema-lifecycle.mts';
import type { SchemaLifecycleFamilyDefinition } from './schema-lifecycle.mts';

export const CASE_CONTRACT_OWNER = 'packages/contracts/case-portability.mts';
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
  writeSemantics: 'normalized_rewrite', byteBudget: MAX_CASE_STORE_BYTES, owner: CASE_CONTRACT_OWNER,
  note: 'Declared supported Case stores migrate to the current writer; retired stores are rejected and future stores remain untouched.',
});
export const CASE_EXPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.cases', kind: 'export', schema: null, currentVersion: CASE_SCHEMA_VERSION,
  supportedVersions: CASE_IMPORT_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_CASE_IMPORT_BYTES, owner: CASE_CONTRACT_OWNER,
  note: 'Declared supported Case exports merge non-destructively through one bounded reader; other versions fail without mutation.',
});
export const CASE_REPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.case-report', kind: 'export', schema: CASE_REPORT_SCHEMA, currentVersion: CASE_REPORT_SCHEMA_VERSION,
  supportedVersions: CASE_REPORT_OUTPUT_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: null, owner: CASE_CONTRACT_OWNER,
  note: 'Supported Case reports are exact readable output contracts; retired and future report versions are unsupported.',
});
export const CASE_RESPONSE_PACKET_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.case-response-packet', kind: 'export', schema: CASE_RESPONSE_PACKET_SCHEMA,
  currentVersion: CASE_RESPONSE_PACKET_VERSION, supportedVersions: CASE_RESPONSE_PACKET_OUTPUT_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only',
  writeSemantics: 'read_only', byteBudget: null, owner: CASE_CONTRACT_OWNER,
  note: 'Declared supported packet versions are verified independently; other versions fail closed.',
});
export const CASE_RESPONSE_REVIEW_INPUTS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'derived.case-response-review-inputs', kind: 'derived', schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
  currentVersion: CASE_RESPONSE_REVIEW_INPUTS_VERSION, supportedVersions: SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only',
  writeSemantics: 'read_only', byteBudget: null, owner: CASE_CONTRACT_OWNER,
  note: 'Declared supported review inputs remain independently readable for response authorisation; extensions and future versions fail closed.',
});
export const CLI_CASE_PACK_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.cli-case-pack', kind: 'export', schema: CLI_CASE_PACK_SCHEMA, currentVersion: CLI_CASE_PACK_VERSION,
  supportedVersions: SUPPORTED_CLI_CASE_PACK_VERSIONS, acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_CASE_IMPORT_BYTES, owner: CASE_CONTRACT_OWNER,
  note: 'Supported Case packs verify the declared exact Case/report epoch pairs with deterministic sorted-json-v2 integrity.',
});
export const WORKSPACE_ARCHIVE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.workspace-archive', kind: 'export', schema: WORKSPACE_ARCHIVE_SCHEMA,
  currentVersion: WORKSPACE_ARCHIVE_VERSION, supportedVersions: SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_WORKSPACE_ARCHIVE_BYTES, owner: CASE_CONTRACT_OWNER,
  note: 'The current workspace carries the current Case contract. Declared historical versions remain readable; version 5 gains an empty Review Item section without inventing decisions, and future envelopes fail without mutation.',
});
export const WORKSPACE_SETTINGS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.workspace-settings-section', kind: 'export', schema: WORKSPACE_SETTINGS_SCHEMA,
  currentVersion: WORKSPACE_SETTINGS_VERSION, supportedVersions: [WORKSPACE_SETTINGS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only',
  writeSemantics: 'non_destructive_merge', byteBudget: null, owner: CASE_CONTRACT_OWNER,
  note: 'Nested archive section limited to the active Brand Profile identifier and dark, light, or system theme preference.',
});
export const ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.encrypted-workspace-archive', kind: 'export', schema: ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA,
  currentVersion: ENCRYPTED_WORKSPACE_ARCHIVE_VERSION, supportedVersions: [ENCRYPTED_WORKSPACE_ARCHIVE_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only',
  writeSemantics: 'non_destructive_merge', byteBudget: MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES,
  owner: CASE_CONTRACT_OWNER,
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

const CASE_LIFECYCLE_FIXTURES = Object.freeze([
  Object.freeze({
    id: 'case-export-v24-publisher-validity', path: 'test/fixtures/case-lifecycle/case-export-v24-publisher-validity.json', bytes: 4806,
    sha256: '7587c6b62e5003990a5537db800729c06353e3a65d05e5446960f2fc94781710', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.export.v24', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v24', path: 'test/fixtures/case-lifecycle/browser-case-v24.json', bytes: 3312,
    sha256: 'f014fd5ea8a80211fdd8d96e07e07a3407a41bf9893dbf27470924ae5f6b023d', contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version: PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.browser-store.v24', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v24', path: 'test/fixtures/case-lifecycle/case-export-v24.json', bytes: 3356,
    sha256: '46eafc1837878fe83b10677cb6eda7416a6f475cf8faa606cecb916e42940bae', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.export.v24', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v16', path: 'test/fixtures/case-lifecycle/case-report-v16.json', bytes: 4894,
    sha256: 'fd4aa26567ea1249f1b4b0c9403b27da55b78d9d1a3bc9d5bb2fb12fcf0d386c', contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA, version: CASE_REPORT_SCHEMA_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.report.v16', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v24-current', path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v24-current.json', bytes: 9875,
    sha256: 'a7893f76c9423846f9027da8b7453e0f5fdace41c7fb1a9c4c020b4ececb150b',
    contentDigestSha256: 'sha256:d721949cd954bb569da19675df30215750fc469d666f67a2af561ce30b7460d2', schema: CLI_CASE_PACK_SCHEMA, version: CLI_CASE_PACK_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v10-case-v24-empty-current', path: 'test/fixtures/case-lifecycle/workspace-archive-v10-case-v24-empty-current.json', bytes: 7616,
    sha256: 'f67d2b71d963ab89e5fdf8a058a4016ef8f4576680bc6fdd85e552da6ec64520', contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA, version: WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.workspace-archive.v10', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v23-route-guidance', path: 'test/fixtures/case-lifecycle/case-export-v23-route-guidance.json', bytes: 3620,
    sha256: '63d6211e90ce98481fb2041fe31328b5a242e3b389bf9e8d99dd9adb3999712c', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: ROUTE_GUIDANCE_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.export.v23', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v23', path: 'test/fixtures/case-lifecycle/browser-case-v23.json', bytes: 3312,
    sha256: '3a292e30ab04a5683cab4ce5c0ff52f7fb875b883bdd1fd133e118ce345b3f3e', contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version: ROUTE_GUIDANCE_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.browser-store.v23', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v23', path: 'test/fixtures/case-lifecycle/case-export-v23.json', bytes: 3356,
    sha256: '8142d84c525ae50e14688433329db875118c821098b43f4fbbd558e639ce9d34', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: ROUTE_GUIDANCE_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.export.v23', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v14', path: 'test/fixtures/case-lifecycle/case-response-packet-v14.json', bytes: 12276,
    sha256: '087963781089e82752abb23da0268f14e16867bb58f18aef99fd903d2a45bfbb', contentDigestSha256: 'sha256:5c5c5e7d844e3d15c98616948dbba658a86597043374c12eb6266defa1f777fe',
    schema: CASE_RESPONSE_PACKET_SCHEMA, version: CASE_RESPONSE_PACKET_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.response-packet.v14', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v8', path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v8.json', bytes: 7634,
    sha256: 'e9fdd1cccefbb7da89a94b12e327ef4f5311ff7cf49251a66add824c16373c35', contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA, version: CASE_RESPONSE_REVIEW_INPUTS_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.response-review-inputs.v8', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v23-current', path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v23-current.json', bytes: 9875,
    sha256: '0d6a60cfb0b4f1da3a4f2d9a6cb30f99f5e8e91d80569361e4618842e2ba1529',
    contentDigestSha256: 'sha256:d18c8758ace978fd5f7ee8bc0c7539649c6d81230e060fba4c250b0181cf17ec', schema: CLI_CASE_PACK_SCHEMA, version: CLI_CASE_PACK_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v10-case-v23-empty-current', path: 'test/fixtures/case-lifecycle/workspace-archive-v10-case-v23-empty-current.json', bytes: 7616,
    sha256: '403ce6004834cb0d740f7fce7744f6e3986a47e4ed7925785924cbc22acca62e', contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA, version: WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.workspace-archive.v10', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v22-context', path: 'test/fixtures/case-lifecycle/case-export-v22-context.json', bytes: 4332,
    sha256: '88fcd3c7274fb4dafcd18fa5b6de38bd5837f60257dfc06bf352c18b3b5868b6', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: ANALYST_CONTEXT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.export.v22', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v22', path: 'test/fixtures/case-lifecycle/browser-case-v22.json', bytes: 3312,
    sha256: '7010199e6260e52c6df5daffe2b2e1b910530a3305e011270d72df80de8c0c57', contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version: ANALYST_CONTEXT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.browser-store.v22', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v22', path: 'test/fixtures/case-lifecycle/case-export-v22.json', bytes: 3356,
    sha256: '4b31e8e94b653072801c7af90031cf9a3cf4ff36eff8907d9eab14a06130f714', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: ANALYST_CONTEXT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.export.v22', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v22-current', path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v22-current.json', bytes: 9875,
    sha256: '89e0effcfb473387d525fdea0bc796620f9233bc29f04b737849c2f1a16e2631',
    contentDigestSha256: 'sha256:f72f5b5eb6307a7c21efd95156cd2ff1342c0509b1c4575e736c9517a19c2533', schema: CLI_CASE_PACK_SCHEMA, version: CLI_CASE_PACK_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v10-case-v22-empty-current', path: 'test/fixtures/case-lifecycle/workspace-archive-v10-case-v22-empty-current.json', bytes: 7616,
    sha256: '811ec22a98cd924c5de4fdff5952b7f996592cb7b653a3ed0fd2aa8cb26ddf09', contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA, version: WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.workspace-archive.v10', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v21-context', path: 'test/fixtures/case-lifecycle/case-export-v21-context.json', bytes: 4032,
    sha256: '3d514abb071e7d81fedbfbcb3402b7ee45b13549351043cd14febe2664116ca0', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: SIGHTING_CONTEXT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.export.v21', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v21', path: 'test/fixtures/case-lifecycle/browser-case-v21.json', bytes: 3312,
    sha256: 'e1eec412403cc9f26e5e713bae2e42ff00406711d8085bd1b9be500007f4131b', contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version: SIGHTING_CONTEXT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.browser-store.v21', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v21', path: 'test/fixtures/case-lifecycle/case-export-v21.json', bytes: 3356,
    sha256: 'a90ba2d72206162078274ac9f02a137d7c28174a66002bc7484808844489cfe3', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: SIGHTING_CONTEXT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.export.v21', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v21-current', path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v21-current.json', bytes: 9875,
    sha256: '0a7ac3e7cfbf104dc121d9fe42de57246b901ade0283f6af6913fd0d1092248e',
    contentDigestSha256: "sha256:21d167c9e8d0ab7acd5eabeca823aaf89fad0fefae191a9248bf74ee16788b2b", schema: CLI_CASE_PACK_SCHEMA, version: CLI_CASE_PACK_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v10-case-v21-empty-current', path: 'test/fixtures/case-lifecycle/workspace-archive-v10-case-v21-empty-current.json', bytes: 7616,
    sha256: '26e190465f274c90205fae4a84447cef7e746fc0945280206f1335cdcd4098ce', contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA, version: WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.workspace-archive.v10', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v20', path: 'test/fixtures/case-lifecycle/browser-case-v20.json', bytes: 3312,
    sha256: '6dd0fa2d486a746d24c1d2b5dc85a31ff50219e2cb8d0d993b4d35a0ac460977', contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version: COLLECTION_RECEIPT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.browser-store.v20', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v20', path: 'test/fixtures/case-lifecycle/case-export-v20.json', bytes: 3356,
    sha256: '52e3b852358fd0c3d1f53b2cbe8cab2d5002ed71954c4c9ddc2b7884aa226e22', contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: COLLECTION_RECEIPT_CASE_SCHEMA_VERSION,
    role: 'historical' as const, expectation: 'normalises_to_current_output' as const, expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.export.v20', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v20-current', path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v20-current.json', bytes: 9874,
    sha256: '2cf92058e3c6a84409089a201dfe5aad2cbd74e79bee90327abc75dd45fc1dcf',
    contentDigestSha256: 'sha256:e42dfc160add1defda8d36b1399f6c730b0a9bd4df6128a85f08bdef6c7527f6',
    schema: CLI_CASE_PACK_SCHEMA, version: CLI_CASE_PACK_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v10-case-v20-empty-current', path: 'test/fixtures/case-lifecycle/workspace-archive-v10-case-v20-empty-current.json', bytes: 7616,
    sha256: 'b82005bc4bf7ea855076eefa059f5d39d41633ad5a53d55f49b7413b0fe99f2c', contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA, version: WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const, expectation: 'accepted_exact' as const, expectedOutputFixtureId: null,
    shapeId: 'case.workspace-archive.v10', scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v19',
    path: 'test/fixtures/case-lifecycle/browser-case-v19.json',
    bytes: 3312,
    sha256: '3d3c3c3f35f05406d5f4d2b9a0925e6971a9dd237f570733a0b1e82a52d99a92',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: DELIVERY_CORRECTION_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.browser-store.v19',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v19',
    path: 'test/fixtures/case-lifecycle/case-export-v19.json',
    bytes: 3356,
    sha256: '65cbb4952766cf6016d4ba81b5859a8a2bd16eb373c7c2f6d08d666aa29c99c1',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: DELIVERY_CORRECTION_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: 'case.export.v19',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v15',
    path: 'test/fixtures/case-lifecycle/case-report-v15.json',
    bytes: 4894,
    sha256: '8e6fe5c4c8cd96aa5a89f39e6290137157db40fe07c84525f26e0a6105e4d162',
    contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA,
    version: DELIVERY_CORRECTION_CASE_REPORT_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.report.v15',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v7',
    path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v7.json',
    bytes: 7634,
    sha256: 'f8a7de7af1a2f341b5123e0d6c41d10a85f4dcaa13815b3aa7974355f070f55b',
    contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: DELIVERY_CORRECTION_CASE_REVIEW_INPUTS_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.response-review-inputs.v7',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v13',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v13.json',
    bytes: 12276,
    sha256: 'e24bfaa12c12ee9bca57e165dcbd8445a9768b3095a19fb08f1c56a12e1acc97',
    contentDigestSha256: "sha256:424cd8a9fd2dbfec2e272891d97359164f4492426e3160eb6e2f52d9b432b9fe",
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: DELIVERY_CORRECTION_CASE_RESPONSE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.response-packet.v13',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v19-current',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v19-current.json',
    bytes: 9874,
    sha256: 'd29be046deeed1ff8b626ec3e79d7c14be690d35b67a506f95141075f50c3701',
    contentDigestSha256: "sha256:218f1a1ca412920a85c2577b5fc958e6bbef47606da8056a09069619560e8435",
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v10-case-v19-empty-current',
    path: 'test/fixtures/case-lifecycle/workspace-archive-v10-case-v19-empty-current.json',
    bytes: 7616,
    sha256: '4dee9ab450b16a2ab4cf46a4807fd2be81c1809c8dd4641fbef47ffb78b21794',
    contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.workspace-archive.v10',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v12-public',
    path: 'test/fixtures/case-lifecycle/browser-case-v12.json',
    bytes: 1286,
    sha256: '86d4f3be343034ff05f1214229294d9c6424ccc13fc63e884358fb691b2e0d4e',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: PUBLIC_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.browser-store.v${PUBLIC_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v13',
    path: 'test/fixtures/case-lifecycle/browser-case-v13.json',
    bytes: 3096,
    sha256: 'd679030e52340ecc7795ac88de15316d88c8c07b94b34da60fd52589a0375712',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: PUBLISHED_V2_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.browser-store.v${PUBLISHED_V2_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v14',
    path: 'test/fixtures/case-lifecycle/browser-case-v14.json',
    bytes: 3131,
    sha256: 'ece46f5d27a52a20196678af8236674836f3979c0d45f0ad5751c00677ec8bae',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: PUBLISHED_V2_2_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.browser-store.v${PUBLISHED_V2_2_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v15',
    path: 'test/fixtures/case-lifecycle/browser-case-v15.json',
    bytes: 2221,
    sha256: 'a061116c9052a7f73ca6b5a88870bc58cbb083cf5fe82e942539b3847c12ad88',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: PUBLISHED_V2_3_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.browser-store.v${PUBLISHED_V2_3_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v16',
    path: 'test/fixtures/case-lifecycle/browser-case-v16.json',
    bytes: 3186,
    sha256: 'e0d9dd7d1da29ca31e1b6ccd0c514c44267d84fe9db2eff0ffce23c51fb04ce4',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: INCIDENT_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.browser-store.v${INCIDENT_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v17',
    path: 'test/fixtures/case-lifecycle/browser-case-v17.json',
    bytes: 3312,
    sha256: '8de3bb904b09ec07994d832738b148321902d91c4351763eebdc0cf908bf5429',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.browser-store.v${EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'browser-case-v18',
    path: 'test/fixtures/case-lifecycle/browser-case-v18.json',
    bytes: 3312,
    sha256: 'def2f8c2aca1b124d7361438ab7e448b2f53c2ef6804336da35b441d0233528a',
    contentDigestSha256: null,
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    version: OBJECT_RESPONSE_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `browser-case-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.browser-store.v${OBJECT_RESPONSE_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v12-public',
    path: 'test/fixtures/case-v12-response-lifecycle.json',
    bytes: 1290,
    sha256: 'c5182bc1d413a1e1940e06e158d8dde47971d3fb034090934fe600753ffd7f0b',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: PUBLIC_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.export.v${PUBLIC_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v13',
    path: 'test/fixtures/case-lifecycle/case-export-v13.json',
    bytes: 3140,
    sha256: 'fd2aa7623c2aaea385b952727ad74cf5af0f1ee21dc478c0e5c820a332376a0d',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: PUBLISHED_V2_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.export.v${PUBLISHED_V2_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v14',
    path: 'test/fixtures/case-lifecycle/case-export-v14.json',
    bytes: 3175,
    sha256: '50cf1df53c3558852b712844d588d9eb955af858e160969d9a6af613c257feaf',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: PUBLISHED_V2_2_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.export.v${PUBLISHED_V2_2_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v15',
    path: 'test/fixtures/case-lifecycle/case-export-v15.json',
    bytes: 3211,
    sha256: '26cd852ee202b7a50bd2a64e5d412ab52a38aa7195f81a86b26b222398b406f9',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: PUBLISHED_V2_3_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.export.v${PUBLISHED_V2_3_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v16',
    path: 'test/fixtures/case-lifecycle/case-export-v16.json',
    bytes: 3230,
    sha256: 'b0c14fd4d391b1067f101d61c1549c28570999c9cebb58aed21e164d7af56ad8',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: INCIDENT_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.export.v${INCIDENT_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v17',
    path: 'test/fixtures/case-lifecycle/case-export-v17.json',
    bytes: 3356,
    sha256: 'bbce977c1045fd2b5d576619f07c6cc19388d3d192f671f467ab0ad069f01e8b',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.export.v${EVIDENCE_FOLLOW_UP_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-export-v18',
    path: 'test/fixtures/case-lifecycle/case-export-v18.json',
    bytes: 3356,
    sha256: '796744c3dbffdbdb2e93dbece159a812a9c1f7c6e46b9ecd130aa84f1283828b',
    contentDigestSha256: null,
    schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
    version: OBJECT_RESPONSE_CASE_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: `case-export-v${CASE_SCHEMA_VERSION}`,
    shapeId: `case.export.v${OBJECT_RESPONSE_CASE_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v6-public',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v6.json',
    bytes: 5100,
    sha256: '32030d3941119dce378dc03f6b3f5d710ce3883e7253cd43fa322c989ff529cb',
    contentDigestSha256: 'sha256:29a5185a3d944af38c9656706fe89d96e60f949e8684646a55c8bcd10de54746',
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: PUBLIC_CASE_RESPONSE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.response-packet.v6',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v9',
    path: 'test/fixtures/case-lifecycle/case-report-v9.json',
    bytes: 2761,
    sha256: 'd9903318123c63ae7a385f153286a5596585a401771c8def8149792b9b7b9326',
    contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA,
    version: PUBLISHED_V2_CASE_REPORT_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.report.v${PUBLISHED_V2_CASE_REPORT_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v10',
    path: 'test/fixtures/case-lifecycle/case-report-v10.json',
    bytes: 4606,
    sha256: '36c8b89bb1b335d923bd5035020ff47f89c88775e14d08af2d2eb2ee2f5cc03a',
    contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA,
    version: PUBLISHED_V2_2_CASE_REPORT_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.report.v${PUBLISHED_V2_2_CASE_REPORT_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v11',
    path: 'test/fixtures/case-lifecycle/case-report-v11.json',
    bytes: 4640,
    sha256: 'bbe57dac61074b7badd094b7ffaabd46d3779c10152563e7a101a2126daf09b6',
    contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA,
    version: PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.report.v${PUBLISHED_V2_3_CASE_REPORT_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v12',
    path: 'test/fixtures/case-lifecycle/case-report-v12.json',
    bytes: 4778,
    sha256: '175b9ab720d95e497eb89a73f437b00c5db9595833b02b033a09bb526a926f36',
    contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA,
    version: LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.report.v${LATEST_PUBLIC_CASE_REPORT_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v13',
    path: 'test/fixtures/case-lifecycle/case-report-v13.json',
    bytes: 4894,
    sha256: '3b0e69f800a2b7a087a0ffcdf81ebbe4237863f42aea7812fd0d0f6b600b8426',
    contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA,
    version: EVIDENCE_FOLLOW_UP_CASE_REPORT_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.report.v${EVIDENCE_FOLLOW_UP_CASE_REPORT_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-report-v14',
    path: 'test/fixtures/case-lifecycle/case-report-v14.json',
    bytes: 4894,
    sha256: '0fb3613dfaace2f86e38eaa86f9c081a41afde2a7a373a21a6c0de78cd17e6ac',
    contentDigestSha256: null,
    schema: CASE_REPORT_SCHEMA,
    version: OBJECT_RESPONSE_CASE_REPORT_SCHEMA_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.report.v${OBJECT_RESPONSE_CASE_REPORT_SCHEMA_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v7',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v7.json',
    bytes: 10000,
    sha256: '0ea150d920710b331839be0a0f995d4597a133ecb930ef850de1eecfca4d94e3',
    contentDigestSha256: 'sha256:fa5b7f079882dd72b15365d844937ae99e47f81465e79b3911c25e70c157e562',
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: PUBLISHED_V2_CASE_RESPONSE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.response-packet.v7',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v8',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v8.json',
    bytes: 12191,
    sha256: '7bd2237f208714b92c3669c0581dbf0bc2dc22369e53b3ef9da088e8af0f4a83',
    contentDigestSha256: 'sha256:86d4d88d1d9fc969e6efa432061c64bf0725767d81c50b8655abd2d231dcc5b6',
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: PUBLISHED_V2_2_CASE_RESPONSE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-packet.v${PUBLISHED_V2_2_CASE_RESPONSE_PACKET_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v9',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v9.json',
    bytes: 12275,
    sha256: '6dbb9b9d2c199ebb0a1f43c3a08aaac98554787b40fed0456eff60ab2f36906c',
    contentDigestSha256: 'sha256:3500158f08920e43ad16d588b8bfe3b8b92c58370d80468db4330baabeeca497',
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: PUBLISHED_V2_3_CASE_RESPONSE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-packet.v${PUBLISHED_V2_3_CASE_RESPONSE_PACKET_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v10',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v10.json',
    bytes: 12276,
    sha256: '991475b878f65d9673e60c776162daf921ec5915e16715080ea0534516cff9c4',
    contentDigestSha256: 'sha256:97cfe929ace59edb46ee0b84e6135614aba782e170e730c3de3fb24b82413162',
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: LATEST_PUBLIC_CASE_RESPONSE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-packet.v${LATEST_PUBLIC_CASE_RESPONSE_PACKET_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v11',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v11.json',
    bytes: 12276,
    sha256: '42817b82fbba58930866d9d4f5554732f56c143fd7a64c6e0acab57b66ddfdce',
    contentDigestSha256: "sha256:603558cc7a9112ab759b7dd01f44c53c9408ed6d71db19f562fced2629d5c437",
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: EVIDENCE_FOLLOW_UP_CASE_RESPONSE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-packet.v${EVIDENCE_FOLLOW_UP_CASE_RESPONSE_PACKET_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-packet-v12',
    path: 'test/fixtures/case-lifecycle/case-response-packet-v12.json',
    bytes: 12276,
    sha256: '2f35363026f10b5eb7f7c0c3ece9c69ae776b4366510512302d7c43e8baee099',
    contentDigestSha256: 'sha256:4fa4e033ef4cc7943d6ee95e513f27a982f35d0e3da402cda78bc9df28db9e05',
    schema: CASE_RESPONSE_PACKET_SCHEMA,
    version: OBJECT_RESPONSE_CASE_PACKET_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-packet.v${OBJECT_RESPONSE_CASE_PACKET_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v1',
    path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v1.json',
    bytes: 5555,
    sha256: '67d3d36f316cf17898e04c39f2ba0ba7599abdc4b4e387baef5f5866a73c7b9c',
    contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: PUBLISHED_V2_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.response-review-inputs.v1',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v2',
    path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v2.json',
    bytes: 7520,
    sha256: 'dcc9aaa7cdbd79a33559095f4c212e4eea5ad635c8c36290456d8b1946845aa6',
    contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: PUBLISHED_V2_2_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-review-inputs.v${PUBLISHED_V2_2_CASE_RESPONSE_REVIEW_INPUTS_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v3',
    path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v3.json',
    bytes: 7604,
    sha256: '13e0711d0a75635825af8cff4a1552efe1be153cc1892c886585f28c25ff03ae',
    contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: PUBLISHED_V2_3_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-review-inputs.v${PUBLISHED_V2_3_CASE_RESPONSE_REVIEW_INPUTS_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v4',
    path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v4.json',
    bytes: 7604,
    sha256: 'b054fc8405663992055ec6c07998fd19ab2f12dcc581b87b42f773b1ab4acec7',
    contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: LATEST_PUBLIC_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-review-inputs.v${LATEST_PUBLIC_CASE_RESPONSE_REVIEW_INPUTS_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v5',
    path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v5.json',
    bytes: 7604,
    sha256: '4a54acbc37ee4384c7a2b5c6168d3fffce6757e259d5314da537c8d423c8bee4',
    contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: EVIDENCE_FOLLOW_UP_CASE_RESPONSE_REVIEW_INPUTS_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-review-inputs.v${EVIDENCE_FOLLOW_UP_CASE_RESPONSE_REVIEW_INPUTS_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'case-response-review-inputs-v6',
    path: 'test/fixtures/case-lifecycle/case-response-review-inputs-v6.json',
    bytes: 7604,
    sha256: '1cfd2d65b85b3c0c3e92af388be1163eff6efea740a05447bdc54024ed98be0d',
    contentDigestSha256: null,
    schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    version: OBJECT_RESPONSE_CASE_REVIEW_INPUTS_VERSION,
    role: 'historical' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: `case.response-review-inputs.v${OBJECT_RESPONSE_CASE_REVIEW_INPUTS_VERSION}`,
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v12-public',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v12-public.json',
    bytes: 4947,
    sha256: '4c8117dfb73c1eed5bd3f4cf78bf350459cdcc8f406120f089b34e6a6fcbfc7c',
    contentDigestSha256: 'sha256:93cc725c03052aa0232fb6965154c58810d8d1aef3ea0203e451a94bf9d091cf',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v13',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v13.json',
    bytes: 9288,
    sha256: '915ca7f3171ae48a2d3d06dc089f5840d4240b6a1fff1c050413b8bcca75fe26',
    contentDigestSha256: 'sha256:5991d0f4c04db2e846e078cb147668b2b4a14c6097490d2ebf09e41dfdb0fc9b',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v14',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v14.json',
    bytes: 9363,
    sha256: 'e25e98602c92e696a50c9fd48924c6c13853a5c23ea6fe617abc0b89d8c9e8ee',
    contentDigestSha256: 'sha256:50044835b0e7aa45137b2f75b9894aa35c71101c769062eb524078bfb55eecc0',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v15',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v15.json',
    bytes: 9439,
    sha256: '9c07b7828f5e348a6e9ca05e1bd487998851491d85d0b30b38adba196f84faee',
    contentDigestSha256: 'sha256:475a91fe7c3afddd3f73ba5b9a698c08bc7b37f3fb67bcf86441ee908beb0dc8',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v15-current',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v15-current.json',
    bytes: 9439,
    sha256: '9ce7303956589ebfb832157823c74e3ec4d3852507e991d0e1b0c542a06dc377',
    contentDigestSha256: 'sha256:5a88d202efd12c522a6001fa579d2fff8196a0d2ab68571c27894040edbdc3d0',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v16-current',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v16-current.json',
    bytes: 9602,
    sha256: '2ac29a7b64b3d8930e92f6ab6b826566061224f281799f9b4b15c0acc98550f0',
    contentDigestSha256: 'sha256:c6e3cfbe171a85e9318a0a6780d54dc4ad3e662113a75f483fd527c2e36e0143',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v17-current',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v17-current.json',
    bytes: 9874,
    sha256: '3b25440521ddcc1e3ea65a0e56907df4fb725e27b91415c8f1afabab1c4f7e58',
    contentDigestSha256: 'sha256:3cbf9f6dcacdc8efdaa55319e5ce7068a5cf2ea116c80e9ff8ccf6d2dc8741c6',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'cli-case-pack-v2-case-v18-current',
    path: 'test/fixtures/case-lifecycle/cli-case-pack-v2-case-v18-current.json',
    bytes: 9874,
    sha256: 'fb95d648a3e8a6772a0da0726e9259cff622f58287d5cc5d6232904db2e32c42',
    contentDigestSha256: 'sha256:e55955de4751538fbf5830129d99e08b0aef28325a1d98a31ecfe0b5415cef20',
    schema: CLI_CASE_PACK_SCHEMA,
    version: CLI_CASE_PACK_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.cli-pack.current',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v5-public',
    path: 'test/fixtures/case-lifecycle/workspace-archive-v5-public.json',
    bytes: 5271,
    sha256: '27fd5f590b493be1ce57708be8b5c11d95eb600ae54e1ed3a530e78db433ec0d',
    contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: PUBLIC_WORKSPACE_ARCHIVE_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: WORKSPACE_ARCHIVE_WRITER_FIXTURE_ID,
    shapeId: 'case.workspace-archive.v5',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v6-empty-current',
    path: 'test/fixtures/case-lifecycle/workspace-archive-v6-empty-current.json',
    bytes: 5557,
    sha256: 'bca86a66043c88838f252358962ff5cdbc306373a2ad2d209ae90abdeff09aaa',
    contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: PUBLISHED_V2_WORKSPACE_ARCHIVE_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: WORKSPACE_ARCHIVE_WRITER_FIXTURE_ID,
    shapeId: 'case.workspace-archive.v6',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v7-empty-current',
    path: 'test/fixtures/case-lifecycle/workspace-archive-v7-empty-current.json',
    bytes: 7258,
    sha256: '892b0d321f42bfb34501019388da682071024af452a8263f138cc08221947f0a',
    contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: PUBLISHED_V2_2_WORKSPACE_ARCHIVE_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: WORKSPACE_ARCHIVE_WRITER_FIXTURE_ID,
    shapeId: 'case.workspace-archive.v7',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v8-empty-current',
    path: 'test/fixtures/case-lifecycle/workspace-archive-v8-empty-current.json',
    bytes: 7258,
    sha256: '747062e2dbbcf96724b19718d36bf0dc50b08e96d8adb670115d2315032b6c05',
    contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: PUBLISHED_V2_3_WORKSPACE_ARCHIVE_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: WORKSPACE_ARCHIVE_WRITER_FIXTURE_ID,
    shapeId: 'case.workspace-archive.v8',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v9-empty-current',
    path: 'test/fixtures/case-lifecycle/workspace-archive-v9-empty-current.json',
    bytes: 7613,
    sha256: '6786a9a892bdc21814b0f1165cd9286fb82258862a4c15140daf9caae71daff0',
    contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: LATEST_PUBLIC_WORKSPACE_ARCHIVE_VERSION,
    role: 'historical' as const,
    expectation: 'normalises_to_current_output' as const,
    expectedOutputFixtureId: WORKSPACE_ARCHIVE_WRITER_FIXTURE_ID,
    shapeId: 'case.workspace-archive.v9',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-archive-v10-empty-current',
    path: 'test/fixtures/case-lifecycle/workspace-archive-v10-empty-current.json',
    bytes: 7616,
    sha256: 'd40c0e6f28cac0cac5b38d45642e9cd86a7d77c689a852e85b2747b376c93a15',
    contentDigestSha256: null,
    schema: WORKSPACE_ARCHIVE_SCHEMA,
    version: WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.workspace-archive.v10',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'workspace-settings-v1',
    path: 'test/fixtures/case-lifecycle/workspace-settings-v1.json',
    bytes: 110,
    sha256: '75675baf68765da5d36e9911d106dd8b72a8fd3c859136b651411d8041a4e184',
    contentDigestSha256: null,
    schema: WORKSPACE_SETTINGS_SCHEMA,
    version: WORKSPACE_SETTINGS_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.workspace-settings.v1',
    scope: 'repository' as const,
  }),
  Object.freeze({
    id: 'encrypted-workspace-archive-v1',
    path: 'test/fixtures/case-lifecycle/encrypted-workspace-archive-v1.json',
    bytes: 7502,
    sha256: 'd7279ba0afb548d3ce41bdfc56acebffd05dc9b0b5b1451cb57a1164be881733',
    contentDigestSha256: null,
    schema: ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA,
    version: ENCRYPTED_WORKSPACE_ARCHIVE_VERSION,
    role: 'current' as const,
    expectation: 'accepted_exact' as const,
    expectedOutputFixtureId: null,
    shapeId: 'case.encrypted-workspace-archive.v1',
    scope: 'repository' as const,
  }),
]);
function fixtureIdsFor(schema: string, version: number): readonly string[] {
  return Object.freeze(CASE_LIFECYCLE_FIXTURES
    .filter((fixture) => fixture.schema === schema && fixture.version === version)
    .map((fixture) => fixture.id));
}
function lifecycleContract(input: {
  compatibilityId: string; schema: string; version: number; role?: 'input' | 'document';
  lifecycle: 'current' | 'legacy' | 'retired'; readable: boolean; emitted: boolean;
  exactKeys: boolean; extensionPolicy: 'discard_bounded' | 'preserve_bounded' | 'reject';
  futureVersionBehaviour: 'not_applicable' | 'preserve_without_write' | 'reject';
  migrationTarget: Readonly<{ schema: string; version: number }> | null;
  canonicalisation: string | null; byteBudget: number | null;
}) {
  return { ...input, role: input.role ?? 'document' as const, fixtureIds: fixtureIdsFor(input.schema, input.version) };
}

const browserContracts = CASE_BROWSER_SUPPORTED_VERSIONS.map((version) => lifecycleContract({
  compatibilityId: CASE_BROWSER_COMPATIBILITY.id, schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version,
  lifecycle: version === CASE_SCHEMA_VERSION ? 'current' : 'legacy', readable: true,
  emitted: version === CASE_SCHEMA_VERSION, exactKeys: false,
  extensionPolicy: 'discard_bounded', futureVersionBehaviour: 'preserve_without_write',
  migrationTarget: version === CASE_SCHEMA_VERSION ? null : { schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version: CASE_SCHEMA_VERSION },
  canonicalisation: null, byteBudget: MAX_CASE_STORE_BYTES,
}));
const exportContracts = CASE_IMPORT_VERSIONS.map((version) => lifecycleContract({
  compatibilityId: CASE_EXPORT_COMPATIBILITY.id, schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version,
  lifecycle: version === CASE_SCHEMA_VERSION ? 'current' : 'legacy', readable: true,
  emitted: version === CASE_SCHEMA_VERSION, exactKeys: true, extensionPolicy: 'reject',
  futureVersionBehaviour: 'reject', migrationTarget: version === CASE_SCHEMA_VERSION
    ? null
    : { schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: CASE_SCHEMA_VERSION },
  canonicalisation: null, byteBudget: MAX_CASE_IMPORT_BYTES,
}));
const reportContracts = CASE_REPORT_OUTPUT_VERSIONS.map((version) => lifecycleContract({
  compatibilityId: CASE_REPORT_COMPATIBILITY.id, schema: CASE_REPORT_SCHEMA, version,
  lifecycle: version === CASE_REPORT_SCHEMA_VERSION ? 'current' : 'legacy', readable: true,
  emitted: version === CASE_REPORT_SCHEMA_VERSION, exactKeys: true, extensionPolicy: 'reject',
  futureVersionBehaviour: 'reject',
  migrationTarget: null, canonicalisation: null, byteBudget: null,
}));
const packetContracts = CASE_RESPONSE_PACKET_OUTPUT_VERSIONS.map((version) => lifecycleContract({
  compatibilityId: CASE_RESPONSE_PACKET_COMPATIBILITY.id, schema: CASE_RESPONSE_PACKET_SCHEMA, version,
  lifecycle: version === CASE_RESPONSE_PACKET_VERSION ? 'current' : 'legacy', readable: true,
  emitted: version === CASE_RESPONSE_PACKET_VERSION, exactKeys: true,
  extensionPolicy: 'reject', futureVersionBehaviour: 'reject', migrationTarget: null,
  canonicalisation: 'sorted-json-v2',
  byteBudget: null,
}));
const workspaceContracts = SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS.map((version) => lifecycleContract({
  compatibilityId: WORKSPACE_ARCHIVE_COMPATIBILITY.id, schema: WORKSPACE_ARCHIVE_SCHEMA, version,
  lifecycle: version === WORKSPACE_ARCHIVE_VERSION ? 'current' : 'legacy', readable: true,
  emitted: version === WORKSPACE_ARCHIVE_VERSION, exactKeys: true, extensionPolicy: 'reject',
  futureVersionBehaviour: 'reject', migrationTarget: version === WORKSPACE_ARCHIVE_VERSION
    ? null
    : { schema: WORKSPACE_ARCHIVE_SCHEMA, version: WORKSPACE_ARCHIVE_VERSION },
  canonicalisation: 'workspace-section-sorted-json-v1', byteBudget: MAX_WORKSPACE_ARCHIVE_BYTES,
}));

function shape(
  id: string,
  schema: string,
  versions: readonly number[],
  requiredKeys: readonly string[],
  normalisation: 'input_to_current' | 'preserve_document' | 'preserve_signed_document' | 'project_known_fields',
  target: Readonly<{ schema: string; version: number }> | null = null,
) {
  return {
    id,
    schema,
    versions,
    objects: [{
      path: '$',
      requiredKeys,
      alternativeRequiredKeys: [],
      optionalKeys: schema === CASE_EXPORT_LIFECYCLE_SCHEMA ? ['exportedAt'] : [],
      unknownKeys: schema === CASE_BROWSER_STORE_LIFECYCLE_SCHEMA ? 'discard_bounded' as const : 'reject' as const,
    }],
    fixedArrays: [],
    normalisation,
    target,
    discriminator: null,
  };
}

const CASE_LIFECYCLE_SHAPES = Object.freeze([
  ...CASE_BROWSER_SUPPORTED_VERSIONS.map((version) => shape(
    `case.browser-store.v${version}`,
    CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    [version],
    ['version', 'cases'],
    'project_known_fields',
  )),
  ...CASE_IMPORT_VERSIONS.map((version) => shape(
    `case.export.v${version}`,
    CASE_EXPORT_LIFECYCLE_SCHEMA,
    [version],
    ['version', 'cases'],
    'preserve_document',
  )),
  shape(
    'case.response-packet.v6',
    CASE_RESPONSE_PACKET_SCHEMA,
    [PUBLIC_CASE_RESPONSE_PACKET_VERSION],
    [
      'schema', 'schemaVersion', 'generatedAt', 'reviewRequired', 'submissionPerformed',
      'profile', 'case', 'incident', 'contacts', 'preflight', 'escalationHistory',
      'provenance', 'integrity',
    ],
    'preserve_signed_document',
  ),
  ...CASE_REPORT_OUTPUT_VERSIONS.map((version) => shape(
    `case.report.v${version}`,
    CASE_REPORT_SCHEMA,
    [version],
    ['schema', 'schemaVersion', 'generatedAt', 'application', 'case', 'currentAssessment', 'evidenceTimeline', 'analystResponse', 'responseLifecycle', 'limitations'],
    'preserve_document',
  )),
  shape(
    'case.response-packet.v7',
    CASE_RESPONSE_PACKET_SCHEMA,
    [PUBLISHED_V2_CASE_RESPONSE_PACKET_VERSION],
    [
      'schema', 'schemaVersion', 'generatedAt', 'reviewRequired', 'submissionPerformed',
      'profile', 'case', 'incident', 'contacts', 'provenance', 'selectedEvidence',
      'contradictions', 'readiness', 'artefactReferences', 'preflight', 'escalationHistory',
      'escalationHistoryOmitted', 'escalationHistoryLimitations', 'responseLifecycle',
      'authorisation', 'integrity',
    ],
    'preserve_signed_document',
  ),
  ...CASE_RESPONSE_PACKET_OUTPUT_VERSIONS.filter((version) => version >= PUBLISHED_V2_2_CASE_RESPONSE_PACKET_VERSION).map((version) => shape(
    `case.response-packet.v${version}`,
    CASE_RESPONSE_PACKET_SCHEMA,
    [version],
    [
      'schema', 'schemaVersion', 'generatedAt', 'reviewRequired', 'submissionPerformed',
      'profile', 'case', 'incident', 'contacts', 'recipientRoute', 'actionBinding',
      'provenance', 'selectedEvidence', 'contradictions', 'readiness', 'artefactReferences',
      'preflight', 'escalationHistory', 'escalationHistoryOmitted',
      'escalationHistoryLimitations', 'responseLifecycle', 'authorisation', 'integrity',
    ],
    'preserve_signed_document',
  )),
  shape(
    'case.response-review-inputs.v1',
    CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    [PUBLISHED_V2_CASE_RESPONSE_REVIEW_INPUTS_VERSION],
    [
      'contract', 'version', 'profile', 'case', 'incident', 'contacts', 'selectedEvidence',
      'contradictions', 'readiness', 'artefactReferences', 'escalationHistory',
      'escalationHistoryOmitted', 'escalationHistoryLimitations', 'responseLifecycle',
    ],
    'preserve_signed_document',
  ),
  ...SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS.filter((version) => version >= PUBLISHED_V2_2_CASE_RESPONSE_REVIEW_INPUTS_VERSION).map((version) => shape(
    `case.response-review-inputs.v${version}`,
    CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
    [version],
    [
      'contract', 'version', 'profile', 'case', 'incident', 'contacts',
      'recipientRoute', 'actionBinding', 'selectedEvidence', 'contradictions',
      ...(version >= 7 ? ['sourceQualifications'] : []),
      'readiness', 'artefactReferences', 'escalationHistory',
      'escalationHistoryOmitted', 'escalationHistoryLimitations', 'responseLifecycle',
    ],
    'preserve_signed_document',
  )),
  shape(
    'case.cli-pack.current',
    CLI_CASE_PACK_SCHEMA,
    [CLI_CASE_PACK_VERSION],
    CLI_CASE_PACK_ROOT_KEYS,
    'preserve_signed_document',
  ),
  ...SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS.map(version => shape(
    `case.workspace-archive.v${version}`, WORKSPACE_ARCHIVE_SCHEMA, [version],
    ['schema', 'version', 'generatedAt', 'manifest', 'sections', 'limitations'],
    'preserve_signed_document',
  )),
  shape(
    'case.workspace-settings.v1',
    WORKSPACE_SETTINGS_SCHEMA,
    [WORKSPACE_SETTINGS_VERSION],
    ['schema', 'version', 'activeProfileId', 'theme'],
    'preserve_document',
  ),
  shape(
    'case.encrypted-workspace-archive.v1',
    ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA,
    [ENCRYPTED_WORKSPACE_ARCHIVE_VERSION],
    ['schema', 'version', 'createdAt', 'content', 'kdf', 'cipher', 'ciphertext'],
    'preserve_signed_document',
  ),
]);
const CASE_LIFECYCLE_HOOKS = Object.freeze([
  {
    id: 'case.browser.normalise',
    role: 'normaliser',
    runtime: 'shared',
    module: 'packages/cases/case-model.mts',
    exportName: 'normalizeCaseStore',
  },
  {
    id: 'case.browser.serialise',
    role: 'serialiser',
    runtime: 'shared',
    module: 'packages/cases/case-model.mts',
    exportName: 'serializeCaseStore',
  },
  {
    id: 'case.export.merge',
    role: 'merger',
    runtime: 'shared',
    module: 'packages/cases/case-model.mts',
    exportName: 'mergeCases',
  },
  {
    id: 'case.export.build',
    role: 'builder',
    runtime: 'shared',
    module: 'packages/cases/case-model.mts',
    exportName: 'buildCaseExport',
  },
  {
    id: 'case.portable.serialise',
    role: 'serialiser',
    runtime: 'shared',
    module: CASE_CONTRACT_OWNER,
    exportName: 'serialiseCasePortableJson',
  },
  {
    id: 'case.report.build',
    role: 'builder',
    runtime: 'shared',
    module: 'packages/cases/case-report.mts',
    exportName: 'buildCaseReport',
  },
  {
    id: 'case.packet.build',
    role: 'builder',
    runtime: 'shared',
    module: 'packages/cases/case-response-packet.mts',
    exportName: 'buildCaseResponsePacket',
  },
  {
    id: 'case.packet.verify',
    role: 'integrity_verifier',
    runtime: 'shared',
    module: 'packages/cases/case-response-packet.mts',
    exportName: 'verifyCaseResponsePacketIntegrity',
  },
  {
    id: 'case.packet.structure',
    role: 'structure_validator',
    runtime: 'cli',
    module: 'cli/offline-artifact-validation.mts',
    exportName: 'validateOfflineArtifactStructure',
  },
  {
    id: 'case.review-inputs.build',
    role: 'builder',
    runtime: 'shared',
    module: 'packages/cases/case-response-packet.mts',
    exportName: 'buildCaseResponseReviewInputs',
  },
  {
    id: 'case.review-inputs.validate',
    role: 'structure_validator',
    runtime: 'shared',
    module: 'packages/cases/case-response-packet.mts',
    exportName: 'validateCaseResponseReviewInputs',
  },
  {
    id: 'case.editable.read',
    role: 'structure_validator',
    runtime: 'shared',
    module: 'packages/cases/case-export-input.mts',
    exportName: 'readEditableCaseExport',
  },
  {
    id: 'case.cli-pack.build',
    role: 'builder',
    runtime: 'cli',
    module: 'cli/case-pack.mts',
    exportName: 'buildCliCasePack',
  },
  {
    id: 'case.cli-pack.verify',
    role: 'integrity_verifier',
    runtime: 'cli',
    module: 'cli/case-pack.mts',
    exportName: 'verifyCliCasePack',
  },
  {
    id: 'case.cli-pack.serialise',
    role: 'serialiser',
    runtime: 'cli',
    module: 'cli/case-pack.mts',
    exportName: 'formatCliCasePack',
  },
  {
    id: 'case.workspace.build',
    role: 'builder',
    runtime: 'shared',
    module: 'packages/workspace/workspace-archive.mts',
    exportName: 'buildWorkspaceArchive',
  },
  {
    id: 'case.workspace.verify',
    role: 'integrity_verifier',
    runtime: 'shared',
    module: 'packages/workspace/workspace-archive.mts',
    exportName: 'readWorkspaceArchive',
  },
  {
    id: 'case.encrypted-workspace.build',
    role: 'builder',
    runtime: 'shared',
    module: 'packages/workspace/workspace-archive-crypto.mts',
    exportName: 'encryptWorkspaceArchive',
  },
  {
    id: 'case.encrypted-workspace.verify',
    role: 'integrity_verifier',
    runtime: 'shared',
    module: 'packages/workspace/workspace-archive-crypto.mts',
    exportName: 'decryptWorkspaceArchive',
  },
] as const);

const CASE_LIFECYCLE_BOUNDS = Object.freeze([
  {
    id: 'case.browser-store.bounds',
    bounds: [
      { id: 'raw-bytes', path: '$', phase: 'raw_intake', unit: 'bytes', minimum: 1, maximum: MAX_CASE_STORE_BYTES, handling: 'reject' },
      { id: 'serialised-bytes', path: '$', phase: 'serialised', unit: 'bytes', minimum: 1, maximum: MAX_CASE_STORE_BYTES, handling: 'reject' },
    ],
  },
  {
    id: 'case.portable.bounds',
    bounds: [
      { id: 'raw-bytes', path: '$', phase: 'raw_intake', unit: 'bytes', minimum: 1, maximum: MAX_CASE_IMPORT_BYTES, handling: 'reject' },
      { id: 'serialised-bytes', path: '$', phase: 'serialised', unit: 'bytes', minimum: 1, maximum: MAX_CASE_IMPORT_BYTES, handling: 'reject' },
    ],
  },
  {
    id: 'case.editable.bounds',
    bounds: [
      { id: 'raw-bytes', path: '$', phase: 'raw_intake', unit: 'bytes', minimum: 1, maximum: MAX_EDITABLE_CASE_INPUT_BYTES, handling: 'reject' },
      { id: 'canonical-store-bytes', path: '$', phase: 'normalised', unit: 'bytes', minimum: 1, maximum: MAX_CASE_STORE_BYTES, handling: 'reject' },
      { id: 'output-bytes', path: '$', phase: 'serialised', unit: 'bytes', minimum: 1, maximum: MAX_EDITABLE_CASE_OUTPUT_BYTES, handling: 'reject' },
    ],
  },
  {
    id: 'case.domain.bounds',
    bounds: [
      { id: 'cases', path: 'cases', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_CASES, handling: 'truncate' },
      { id: 'notes', path: 'cases[].notes', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_NOTES_PER_CASE, handling: 'truncate' },
      { id: 'evidence-history', path: 'cases[].evidenceHistory', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_EVIDENCE_SNAPSHOTS_PER_CASE, handling: 'truncate' },
      { id: 'actions', path: 'cases[].actions', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_CASE_ACTIONS, handling: 'truncate' },
      { id: 'action-events', path: 'cases[].actions[].history', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_CASE_ACTION_EVENTS_PER_ACTION, handling: 'truncate' },
    ],
  },
  {
    id: 'case.packet.bounds',
    bounds: [
      { id: 'contacts', path: 'contacts', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_RESPONSE_CONTACTS, handling: 'truncate' },
      { id: 'urls', path: 'incident.abusiveUrls', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_ABUSIVE_URLS, handling: 'truncate' },
      { id: 'selected-evidence', path: 'selectedEvidence', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_RESPONSE_SELECTED_EVIDENCE, handling: 'truncate' },
      { id: 'contradictions', path: 'contradictions', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_RESPONSE_CONTRADICTIONS, handling: 'truncate' },
      { id: 'artefact-references', path: 'artefactReferences', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_RESPONSE_ARTEFACT_REFERENCES, handling: 'truncate' },
      { id: 'escalation-history', path: 'escalationHistory', phase: 'normalised', unit: 'items', minimum: 0, maximum: MAX_RESPONSE_ACTION_HISTORY, handling: 'truncate' },
    ],
  },
  {
    id: 'case.cli-pack.bounds',
    bounds: [
      { id: 'cases', path: 'cases', phase: 'normalised', unit: 'items', minimum: 1, maximum: MAX_CASE_PACK_CASES, handling: 'reject' },
      { id: 'reports', path: 'packet.reports', phase: 'normalised', unit: 'items', minimum: 1, maximum: MAX_CASE_PACK_CASES, handling: 'reject' },
    ],
  },
  {
    id: 'case.workspace.bounds',
    bounds: [
      { id: 'raw-bytes', path: '$', phase: 'raw_intake', unit: 'bytes', minimum: 1, maximum: MAX_WORKSPACE_ARCHIVE_BYTES, handling: 'reject' },
      { id: 'serialised-bytes', path: '$', phase: 'serialised', unit: 'bytes', minimum: 1, maximum: MAX_WORKSPACE_ARCHIVE_BYTES, handling: 'reject' },
      { id: 'sections', path: 'manifest.sections', phase: 'pre_accumulation', unit: 'items', minimum: 1, maximum: MAX_WORKSPACE_ARCHIVE_SECTIONS, handling: 'reject' },
      { id: 'section-bytes', path: 'manifest.sections[].bytes', phase: 'pre_accumulation', unit: 'bytes', minimum: 0, maximum: MAX_WORKSPACE_ARCHIVE_SECTION_BYTES, handling: 'reject' },
    ],
  },
  {
    id: 'case.encrypted-workspace.bounds',
    bounds: [
      { id: 'raw-bytes', path: '$', phase: 'raw_intake', unit: 'bytes', minimum: 1, maximum: MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES, handling: 'reject' },
      { id: 'serialised-bytes', path: '$', phase: 'serialised', unit: 'bytes', minimum: 1, maximum: MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES, handling: 'reject' },
      { id: 'passphrase-characters', path: '$.passphrase', phase: 'action', unit: 'characters', minimum: MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS, maximum: MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES, handling: 'reject' },
      { id: 'passphrase-bytes', path: '$.passphrase', phase: 'action', unit: 'bytes', minimum: MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS, maximum: MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES, handling: 'reject' },
    ],
  },
] as const);

const CASE_LIFECYCLE_PRIVACY = Object.freeze([
  {
    id: 'case.privacy.browser-state',
    classification: 'analyst_authored_sensitive',
    projection: 'browser_import',
    includedCategories: ['case-identifiers', 'analyst-notes', 'bounded-evidence-summaries', 'exact-submitted-hostnames', 'response-history'],
    excludedCategories: ['raw-upstream-payloads', 'credentials', 'cookies', 'session-data'],
    notePolicy: 'allowed_bounded',
    retention: 'browser_indexeddb',
    network: 'none',
    sharingReview: 'not_applicable',
  },
  {
    id: 'case.privacy.portable-input',
    classification: 'analyst_authored_sensitive',
    projection: 'browser_import',
    includedCategories: ['case-identifiers', 'bounded-case-records', 'exact-submitted-hostnames', 'declared-integrity'],
    excludedCategories: ['raw-upstream-payloads', 'credentials', 'cookies', 'session-data'],
    notePolicy: 'allowed_bounded',
    retention: 'deliberate_local_file',
    network: 'none',
    sharingReview: 'required',
  },
  {
    id: 'case.privacy.portable-output',
    classification: 'analyst_authored_sensitive',
    projection: 'browser_export',
    includedCategories: ['case-identifiers', 'bounded-case-records', 'exact-submitted-hostnames', 'declared-integrity'],
    excludedCategories: ['raw-upstream-payloads', 'credentials', 'cookies', 'session-data'],
    notePolicy: 'allowed_bounded',
    retention: 'operator_controlled_output',
    network: 'none',
    sharingReview: 'required',
  },
] as const);

const EXPIRY_ID = 'case.expiry.not-applicable';
const CASE_LIFECYCLE_EXPIRY = Object.freeze([{
  id: EXPIRY_ID,
  field: null,
  anchor: null,
  handling: 'not_applicable',
  phase: 'not_applicable',
  maximumLifetimeDays: null,
}] as const);

const CASE_LIFECYCLE_SERIALISATION = Object.freeze([
  {
    id: 'case.browser-store.json',
    schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
    versions: [CASE_SCHEMA_VERSION],
    mediaType: 'application/json',
    encoding: 'utf-8',
    bom: false,
    indentSpaces: 0,
    terminalLf: false,
    propertyOrder: 'normalised_fixed',
    canonicalisation: null,
    integrity: 'none',
    serializerHookId: 'case.browser.serialise',
    verifierHookIds: [],
  },
  ...([
    ['case.export.json', CASE_EXPORT_LIFECYCLE_SCHEMA, [CASE_SCHEMA_VERSION], 'none', []],
    ['case.report.json', CASE_REPORT_SCHEMA, [...CASE_REPORT_OUTPUT_VERSIONS], 'none', []],
    ['case.packet.json', CASE_RESPONSE_PACKET_SCHEMA, [...SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS], 'structural_only_requires_separate_verification', ['case.packet.verify']],
    [`case.workspace.json.v${WORKSPACE_ARCHIVE_VERSION}`, WORKSPACE_ARCHIVE_SCHEMA, [WORKSPACE_ARCHIVE_VERSION], 'structural_only_requires_separate_verification', ['case.workspace.verify']],
    ['case.encrypted-workspace.json.v1', ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA, [ENCRYPTED_WORKSPACE_ARCHIVE_VERSION], 'structural_only_requires_separate_verification', ['case.encrypted-workspace.verify']],
  ] as const).map(([id, schema, versions, integrity, verifierHookIds]) => ({
    id,
    schema,
    versions,
    mediaType: 'application/json',
    encoding: 'utf-8',
    bom: false,
    indentSpaces: 2,
    terminalLf: true,
    propertyOrder: 'normalised_fixed',
    canonicalisation: null,
    integrity,
    serializerHookId: 'case.portable.serialise',
    verifierHookIds,
  } as const)),
  {
    id: 'case.cli-pack.json.v2',
    schema: CLI_CASE_PACK_SCHEMA,
    versions: [...SUPPORTED_CLI_CASE_PACK_VERSIONS],
    mediaType: 'application/json',
    encoding: 'utf-8',
    bom: false,
    indentSpaces: 2,
    terminalLf: true,
    propertyOrder: 'normalised_fixed',
    canonicalisation: null,
    integrity: 'structural_only_requires_separate_verification',
    serializerHookId: 'case.cli-pack.serialise',
    verifierHookIds: ['case.cli-pack.verify'],
  },
] as const);

const sharedEdge = {
  expiryPolicyId: EXPIRY_ID,
  requestMode: 'none',
  bindingState: 'declared_unenforced',
  policyState: 'current',
} as const;

const CASE_LIFECYCLE_CONSUMERS = Object.freeze([
  {
    id: 'case.browser.read-write',
    plane: 'browser',
    operation: 'normalise-and-store',
    acceptedContracts: [{
      schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA,
      versions: [...CASE_BROWSER_SUPPORTED_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: { schema: CASE_BROWSER_STORE_LIFECYCLE_SCHEMA, version: CASE_SCHEMA_VERSION, discriminator: null },
    shapeIds: CASE_BROWSER_SUPPORTED_VERSIONS.map((version) => `case.browser-store.v${version}`),
    boundProfileIds: ['case.browser-store.bounds', 'case.domain.bounds'],
    hookIds: ['case.browser.normalise', 'case.browser.serialise'],
    serialisationProfileId: 'case.browser-store.json',
    privacyProfileId: 'case.privacy.browser-state',
    retentionEffect: 'browser_indexeddb',
    ...sharedEdge,
  },
  {
    id: 'case.export.import',
    plane: 'shared',
    operation: 'non-destructive-merge',
    acceptedContracts: [{
      schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
      versions: [...CASE_IMPORT_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: CASE_IMPORT_VERSIONS.map((version) => `case.export.v${version}`),
    boundProfileIds: ['case.portable.bounds', 'case.domain.bounds'],
    hookIds: ['case.export.merge'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.export-build',
    plane: 'shared',
    operation: 'build-portable-export',
    acceptedContracts: [],
    emittedContract: { schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: CASE_SCHEMA_VERSION, discriminator: null },
    shapeIds: [`case.export.v${CASE_SCHEMA_VERSION}`],
    boundProfileIds: ['case.portable.bounds', 'case.domain.bounds'],
    hookIds: ['case.export.build', 'case.portable.serialise'],
    serialisationProfileId: 'case.export.json',
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.report-pack-verify',
    plane: 'cli',
    operation: 'validate-embedded-report',
    acceptedContracts: [{
      schema: CASE_REPORT_SCHEMA,
      versions: [...CASE_REPORT_OUTPUT_VERSIONS],
      mode: 'embedded',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: CASE_REPORT_OUTPUT_VERSIONS.map((version) => `case.report.v${version}`),
    boundProfileIds: ['case.domain.bounds'],
    hookIds: ['case.cli-pack.verify'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.report-build',
    plane: 'shared',
    operation: 'build-report',
    acceptedContracts: [],
    emittedContract: { schema: CASE_REPORT_SCHEMA, version: CASE_REPORT_SCHEMA_VERSION, discriminator: null },
    shapeIds: [`case.report.v${CASE_REPORT_SCHEMA_VERSION}`],
    boundProfileIds: ['case.domain.bounds'],
    hookIds: ['case.report.build', 'case.portable.serialise'],
    serialisationProfileId: 'case.report.json',
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.packet-verify',
    plane: 'shared',
    operation: 'verify-integrity',
    acceptedContracts: [{
      schema: CASE_RESPONSE_PACKET_SCHEMA,
      versions: [...SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: CASE_RESPONSE_PACKET_OUTPUT_VERSIONS.map((version) => `case.response-packet.v${version}`),
    boundProfileIds: ['case.packet.bounds'],
    hookIds: ['case.packet.verify'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.packet-offline-verify',
    plane: 'cli',
    operation: 'validate-structure-and-integrity',
    acceptedContracts: [{
      schema: CASE_RESPONSE_PACKET_SCHEMA,
      versions: [...SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: CASE_RESPONSE_PACKET_OUTPUT_VERSIONS.map((version) => `case.response-packet.v${version}`),
    boundProfileIds: ['case.packet.bounds'],
    hookIds: ['case.packet.structure', 'case.packet.verify'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.packet-build',
    plane: 'shared',
    operation: 'build-packet',
    acceptedContracts: [],
    emittedContract: { schema: CASE_RESPONSE_PACKET_SCHEMA, version: CASE_RESPONSE_PACKET_VERSION, discriminator: null },
    shapeIds: [`case.response-packet.v${CASE_RESPONSE_PACKET_VERSION}`],
    boundProfileIds: ['case.packet.bounds'],
    hookIds: ['case.packet.build', 'case.portable.serialise'],
    serialisationProfileId: 'case.packet.json',
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.review-inputs-validate',
    plane: 'shared',
    operation: 'validate-review-inputs',
    acceptedContracts: [{
      schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
      versions: [...SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS.map((version) => `case.response-review-inputs.v${version}`),
    boundProfileIds: ['case.packet.bounds'],
    hookIds: ['case.review-inputs.validate'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.review-inputs-build',
    plane: 'shared',
    operation: 'build-review-inputs',
    acceptedContracts: [],
    emittedContract: {
      schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
      version: CASE_RESPONSE_REVIEW_INPUTS_VERSION,
      discriminator: null,
    },
    shapeIds: [`case.response-review-inputs.v${CASE_RESPONSE_REVIEW_INPUTS_VERSION}`],
    boundProfileIds: ['case.packet.bounds'],
    hookIds: ['case.review-inputs.build'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.cli-pack-verify',
    plane: 'cli',
    operation: 'verify-case-pack',
    acceptedContracts: [{
      schema: CLI_CASE_PACK_SCHEMA,
      versions: [...SUPPORTED_CLI_CASE_PACK_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: ['case.cli-pack.current'],
    boundProfileIds: ['case.portable.bounds', 'case.cli-pack.bounds'],
    hookIds: ['case.cli-pack.verify'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.cli-edit',
    plane: 'cli',
    operation: 'review-and-edit-local-file',
    acceptedContracts: [{
      schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
      versions: [...CLI_CASE_PACK_INPUT_CASE_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: { schema: CASE_EXPORT_LIFECYCLE_SCHEMA, version: CASE_SCHEMA_VERSION, discriminator: null },
    shapeIds: CLI_CASE_PACK_INPUT_CASE_VERSIONS.map(version => `case.export.v${version}`),
    boundProfileIds: ['case.editable.bounds', 'case.portable.bounds'],
    hookIds: ['case.editable.read', 'case.export.build', 'case.browser.serialise'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.cli-pack-build',
    plane: 'cli',
    operation: 'build-case-pack',
    acceptedContracts: [{
      schema: CASE_EXPORT_LIFECYCLE_SCHEMA,
      versions: [...CLI_CASE_PACK_INPUT_CASE_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: { schema: CLI_CASE_PACK_SCHEMA, version: CLI_CASE_PACK_VERSION, discriminator: null },
    shapeIds: [...CLI_CASE_PACK_INPUT_CASE_VERSIONS.map((version) => `case.export.v${version}`), 'case.cli-pack.current'],
    boundProfileIds: ['case.portable.bounds', 'case.domain.bounds', 'case.cli-pack.bounds'],
    hookIds: ['case.cli-pack.build', 'case.cli-pack.serialise'],
    serialisationProfileId: 'case.cli-pack.json.v2',
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.workspace-verify',
    plane: 'browser',
    operation: 'verify-and-preview-workspace',
    acceptedContracts: [{
      schema: WORKSPACE_ARCHIVE_SCHEMA,
      versions: [...SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }, {
      schema: WORKSPACE_SETTINGS_SCHEMA,
      versions: [WORKSPACE_SETTINGS_VERSION],
      mode: 'embedded',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: [...SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS.map(version => `case.workspace-archive.v${version}`), 'case.workspace-settings.v1'],
    boundProfileIds: ['case.workspace.bounds'],
    hookIds: ['case.workspace.verify'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.workspace-build',
    plane: 'browser',
    operation: 'build-workspace',
    acceptedContracts: [],
    emittedContract: { schema: WORKSPACE_ARCHIVE_SCHEMA, version: WORKSPACE_ARCHIVE_VERSION, discriminator: null },
    shapeIds: [`case.workspace-archive.v${WORKSPACE_ARCHIVE_VERSION}`],
    boundProfileIds: ['case.workspace.bounds'],
    hookIds: ['case.workspace.build', 'case.portable.serialise'],
    serialisationProfileId: `case.workspace.json.v${WORKSPACE_ARCHIVE_VERSION}`,
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.workspace-settings-build',
    plane: 'browser',
    operation: 'build-workspace-settings-section',
    acceptedContracts: [],
    emittedContract: { schema: WORKSPACE_SETTINGS_SCHEMA, version: WORKSPACE_SETTINGS_VERSION, discriminator: null },
    shapeIds: ['case.workspace-settings.v1'],
    boundProfileIds: ['case.workspace.bounds'],
    hookIds: ['case.workspace.build'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.encrypted-workspace-verify',
    plane: 'browser',
    operation: 'decrypt-and-verify-workspace',
    acceptedContracts: [{
      schema: ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA,
      versions: [ENCRYPTED_WORKSPACE_ARCHIVE_VERSION],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: null,
    shapeIds: ['case.encrypted-workspace-archive.v1'],
    boundProfileIds: ['case.encrypted-workspace.bounds'],
    hookIds: ['case.encrypted-workspace.verify'],
    serialisationProfileId: null,
    privacyProfileId: 'case.privacy.portable-input',
    retentionEffect: 'deliberate_local_file',
    ...sharedEdge,
  },
  {
    id: 'case.consumer.encrypted-workspace-build',
    plane: 'browser',
    operation: 'encrypt-workspace',
    acceptedContracts: [{
      schema: WORKSPACE_ARCHIVE_SCHEMA,
      versions: [...SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS],
      mode: 'direct',
      discriminator: null,
    }],
    emittedContract: {
      schema: ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA,
      version: ENCRYPTED_WORKSPACE_ARCHIVE_VERSION,
      discriminator: null,
    },
    shapeIds: [...SUPPORTED_WORKSPACE_ARCHIVE_VERSIONS.map(version => `case.workspace-archive.v${version}`), 'case.encrypted-workspace-archive.v1'],
    boundProfileIds: ['case.workspace.bounds', 'case.encrypted-workspace.bounds'],
    hookIds: ['case.encrypted-workspace.build', 'case.portable.serialise'],
    serialisationProfileId: 'case.encrypted-workspace.json.v1',
    privacyProfileId: 'case.privacy.portable-output',
    retentionEffect: 'operator_controlled_output',
    ...sharedEdge,
  },
] as const);

export const CASE_PORTABILITY_LIFECYCLE_FAMILY = defineSchemaLifecycleFamily({
  id: 'case-portability',
  owner: CASE_CONTRACT_OWNER,
  privacy: 'analyst_authored_sensitive',
  compatibility: CASE_PORTABILITY_COMPATIBILITY,
  contracts: [
    ...browserContracts,
    ...exportContracts,
    ...reportContracts,
    ...packetContracts,
    ...SUPPORTED_CASE_RESPONSE_REVIEW_INPUTS_VERSIONS.map((version) => lifecycleContract({
      compatibilityId: CASE_RESPONSE_REVIEW_INPUTS_COMPATIBILITY.id,
      schema: CASE_RESPONSE_REVIEW_INPUTS_SCHEMA,
      version,
      lifecycle: version === CASE_RESPONSE_REVIEW_INPUTS_VERSION ? 'current' : 'legacy',
      readable: true,
      emitted: version === CASE_RESPONSE_REVIEW_INPUTS_VERSION,
      exactKeys: true,
      extensionPolicy: 'reject',
      futureVersionBehaviour: 'reject',
      migrationTarget: null,
      canonicalisation: 'sorted-json-v2',
      byteBudget: null,
    })),
    lifecycleContract({
      compatibilityId: CLI_CASE_PACK_COMPATIBILITY.id,
      schema: CLI_CASE_PACK_SCHEMA,
      version: CLI_CASE_PACK_VERSION,
      lifecycle: 'current',
      readable: true,
      emitted: true,
      exactKeys: true,
      extensionPolicy: 'reject',
      futureVersionBehaviour: 'reject',
      migrationTarget: null,
      canonicalisation: 'sorted-json-v2',
      byteBudget: MAX_CASE_IMPORT_BYTES,
    }),
    ...workspaceContracts,
    lifecycleContract({
      compatibilityId: WORKSPACE_SETTINGS_COMPATIBILITY.id,
      schema: WORKSPACE_SETTINGS_SCHEMA,
      version: WORKSPACE_SETTINGS_VERSION,
      lifecycle: 'current',
      readable: true,
      emitted: true,
      exactKeys: true,
      extensionPolicy: 'reject',
      futureVersionBehaviour: 'reject',
      migrationTarget: null,
      canonicalisation: null,
      byteBudget: null,
    }),
    lifecycleContract({
      compatibilityId: ENCRYPTED_WORKSPACE_ARCHIVE_COMPATIBILITY.id,
      schema: ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA,
      version: ENCRYPTED_WORKSPACE_ARCHIVE_VERSION,
      lifecycle: 'current',
      readable: true,
      emitted: true,
      exactKeys: true,
      extensionPolicy: 'reject',
      futureVersionBehaviour: 'reject',
      migrationTarget: null,
      canonicalisation: 'aes-gcm-v1',
      byteBudget: MAX_ENCRYPTED_WORKSPACE_ARCHIVE_BYTES,
    }),
  ],
  fixtures: CASE_LIFECYCLE_FIXTURES,
  metadata: {
    enforcement: 'declarative_only',
    shapes: CASE_LIFECYCLE_SHAPES,
    boundProfiles: CASE_LIFECYCLE_BOUNDS,
    hooks: CASE_LIFECYCLE_HOOKS,
    serialisationProfiles: CASE_LIFECYCLE_SERIALISATION,
    privacyProfiles: CASE_LIFECYCLE_PRIVACY,
    expiryProfiles: CASE_LIFECYCLE_EXPIRY,
    consumerEdges: CASE_LIFECYCLE_CONSUMERS,
    consumerRelationships: [],
  },
} satisfies SchemaLifecycleFamilyDefinition);
