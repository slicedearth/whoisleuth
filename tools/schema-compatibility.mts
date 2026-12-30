import { MONITOR_ALERT_SCHEMA, MONITOR_ALERT_VERSION } from '../lib/monitor-webhook.mts';
import { MAX_MONITOR_CHOICE_NOTE_BYTES, MONITOR_CHOICE_NOTE_SCHEMA, MONITOR_CHOICE_NOTE_VERSION } from '../packages/contracts/monitoring-portability.mts';
import { MAX_WATCHLIST_PORTABLE_BYTES } from '../packages/contracts/workspace-portability.mts';
import { WATCHLIST_CAPABILITY_FILE_SCHEMA, WATCHLIST_CAPABILITY_FILE_VERSION } from '../packages/workspace/watchlist-capability-file.mts';
import { CERTIFICATE_EDITION_BATCH_SCHEMA, CERTIFICATE_EDITION_REVIEW_SCHEMA } from '../cli/certificate-edition-review.mts';
import {
  CLI_BULK_ITEM_SCHEMA,
  CLI_BULK_SCHEMA,
  CLI_BULK_SCHEMA_VERSION,
  CLI_COMPARE_SCHEMA,
  CLI_COMPARE_SCHEMA_VERSION,
  CLI_CT_SEARCH_SCHEMA,
  CLI_CT_SEARCH_SCHEMA_VERSION,
  CLI_DISCOVER_ITEM_SCHEMA,
  CLI_DISCOVER_SCHEMA,
  CLI_DISCOVER_SCHEMA_VERSION,
  CLI_HTTP_SCHEMA,
  CLI_HTTP_SCHEMA_VERSION,
  CLI_POSTURE_SCHEMA,
  CLI_POSTURE_SCHEMA_VERSION,
  CLI_TLS_SCHEMA,
  CLI_TLS_SCHEMA_VERSION,
} from '../cli/formatters/json.mts';
import {
  CASE_SUPPORTED_CONTRACT_BASELINE_SCHEMA,
  CASE_SUPPORTED_CONTRACT_BASELINE_VERSION,
} from '../packages/contracts/case-supported-contract-baseline.mts';
import {
  EVIDENCE_STORAGE_MEASUREMENT_FIXTURE_SCHEMA,
  EVIDENCE_STORAGE_MEASUREMENT_FIXTURE_VERSION,
  EVIDENCE_STORAGE_MEASUREMENT_SCHEMA,
  EVIDENCE_STORAGE_MEASUREMENT_VERSION,
  MAX_MEASUREMENT_FIXTURE_BYTES,
} from './evidence-storage-measurement.mts';
import {
  CAPABILITY_MANIFEST_SCHEMA,
  CAPABILITY_MANIFEST_VERSION,
  MAX_CAPABILITY_MANIFEST_BYTES,
} from '../packages/contracts/capability-manifest.mts';
import { CLI_UPGRADE_REPORT_SCHEMA, CLI_UPGRADE_REPORT_VERSION, DOCTOR_SCHEMA, DOCTOR_VERSION, DOCTOR_SUMMARY_SCHEMA, DOCTOR_SUMMARY_VERSION } from '../packages/contracts/cli-doctor.mts';
import {
  CLI_COMMAND_CATALOGUE_SCHEMA,
  CLI_COMMAND_CATALOGUE_VERSION,
} from '../cli/command-catalogue.mts';
import { CLI_LOOKUP_PLAN_SCHEMA, CLI_LOOKUP_PLAN_VERSION } from '../cli/lookup-plan.mts';
import {
  CLI_LOOKUP_TIMELINE_SCHEMA,
  CLI_LOOKUP_TIMELINE_VERSION,
  MAX_LOOKUP_TIMELINE_INPUT_BYTES,
} from '../cli/lookup-timeline.mts';
import { CLI_FIELD_HISTORY_SCHEMA, CLI_FIELD_HISTORY_VERSION } from '../cli/field-history.mts';
import {
  CLI_MAIL_REVIEW_SCHEMA,
  CLI_MAIL_REVIEW_VERSION,
  MAX_MAIL_REVIEW_INPUT_BYTES,
} from '../cli/mail-review.mts';
import {
  CLI_MAIL_HEADER_REVIEW_SCHEMA,
  CLI_MAIL_HEADER_REVIEW_VERSION,
  MAX_MAIL_HEADER_INPUT_BYTES,
} from '../cli/mail-header-review.mts';
import { DKIM_VERIFICATION_SCHEMA, DKIM_VERIFICATION_VERSION, MAX_DKIM_MESSAGE_BYTES } from '../packages/contracts/dkim-verification.mts';
import { ARCHIVE_INSPECTION_SCHEMA, ARCHIVE_INSPECTION_VERSION } from '../cli/archive-inspect.mts';
import { MESSAGE_INTAKE_SCHEMA, MESSAGE_INTAKE_VERSION, MAX_MESSAGE_INTAKE_BYTES } from '../packages/contracts/message-intake.mts';
import { IDENTITY_EVENTS_INPUT_SCHEMA, IDENTITY_EVENTS_INPUT_VERSION } from '../packages/contracts/identity-events.mts';
import { CONTEXT_INPUT_CONTRACTS, CONTEXT_LEGACY_INPUT_VERSIONS, CONTEXT_REVIEW_SCHEMA, CONTEXT_REVIEW_VERSION, MAX_CONTEXT_INPUT_BYTES } from '../packages/contracts/context-review.mts';
import { INTAKE_CONTEXT_SCHEMA, INTAKE_CONTEXT_VERSION, MAX_INTAKE_CONTEXT_BYTES } from '../packages/investigation/intake-context.mts';
import { CASE_CONTAINMENT_INPUT_SCHEMA, CASE_CONTAINMENT_HANDOFF_SCHEMA, CASE_CONTAINMENT_VERSION, MAX_CONTAINMENT_OUTPUT_BYTES } from '../packages/cases/case-containment-handoff.mts';
import { DNSSEC_ROLLOVER_SCHEMA } from '../packages/contracts/dnssec-rollover.mts';
import { RELEASE_INPUT_SCHEMA, RELEASE_INPUT_LIMIT, RECOVERY_INPUT_SCHEMA, RECOVERY_INPUT_LIMIT } from '../packages/contracts/release-dependencies.mts';
import { CONTAINMENT_REHEARSAL_INPUT_SCHEMA, CONTAINMENT_REHEARSAL_SCHEMA, CONTAINMENT_REHEARSAL_VERSION, MAX_REHEARSAL_OUTPUT_BYTES } from '../packages/cases/case-containment-rehearsal.mts';
import { CONTAINMENT_OUTCOME_REVIEW_SCHEMA, CONTAINMENT_OUTCOME_REVIEW_VERSION, MAX_OUTCOME_REVIEW_BYTES } from '../packages/cases/case-control-outcome-review.mts';
import { DNS_EXPOSURE_REPLAY_SCHEMA, DNS_EXPOSURE_REPLAY_VERSION, MAX_DNS_EXPOSURE_REPLAY_BYTES } from '../packages/interchange/zeek-dns-preview.mts';
import {
  MAX_OFFLINE_ARTIFACT_BYTES,
  OFFLINE_ARTIFACT_VERIFICATION_SCHEMA,
  OFFLINE_ARTIFACT_VERIFICATION_VERSION,
} from '../cli/artifact-verify.mts';
import {
  EVIDENCE_SIGNATURE_VERIFICATION_SCHEMA,
  EVIDENCE_SIGNATURE_VERIFICATION_VERSION,
  SIGNED_EVIDENCE_PACKAGE_SCHEMA,
  SIGNED_EVIDENCE_PACKAGE_VERSION,
} from '../cli/evidence-signing.mts';
import { LOCAL_MMDB_QUERY_SCHEMA, LOCAL_MMDB_QUERY_VERSION, LOCAL_MMDB_REVIEW_SCHEMA, LOCAL_MMDB_REVIEW_VERSION, MAX_LOCAL_MMDB_REVIEW_BYTES } from '../cli/local-mmdb-review.mts';
import { MAX_SIGNER_TRUST_STORE_BYTES, SIGNER_TRUST_STORE_SCHEMA, SIGNER_TRUST_STORE_VERSION, SIGNER_TRUST_REPORT_SCHEMA, SIGNER_TRUST_REPORT_VERSION } from '../cli/signer-trust.mts';
import {
  REGISTRY_STANDARDS_COVERAGE_SCHEMA,
  REGISTRY_SUPPORT_SCHEMA,
  REGISTRY_SUPPORT_SCHEMA_VERSION,
} from '../cli/registry-support.mts';
import { REGISTRAR_ROUTE_SCHEMA, REGISTRAR_ROUTE_SCHEMA_VERSION } from '../cli/registrar-route.mts';
import {
  defineSchemaCompatibility,
  mutableSchemaCompatibilityEntry,
  validateSchemaCompatibilityDescriptor,
  type CompatibilityTier,
  type ContractKind,
  type FutureVersionBehavior,
  type MigrationBehavior,
  type SchemaCompatibilityDescriptor,
  type SchemaCompatibilityDefinition,
  type SchemaCompatibilityEntry,
  type WriteSemantics,
} from '../packages/contracts/schema-compatibility.mts';
import {
  MAX_SAVED_LOOKUP_INPUT_BYTES,
} from '../cli/saved-lookup.mts';
import {
  CLI_INVESTIGATION_PLAN_SCHEMA,
  CLI_INVESTIGATION_PLAN_VERSION,
  CLI_WORKFLOW_RECIPE_CATALOGUE_SCHEMA,
  CLI_WORKFLOW_RECIPE_CATALOGUE_VERSION,
} from '../cli/investigation-plan.mts';
import {
  CLI_INVESTIGATION_RUN_SCHEMA,
  CLI_INVESTIGATION_RUN_VERSION,
  SUPPORTED_CLI_INVESTIGATION_RUN_VERSIONS,
  MAX_INVESTIGATION_RUN_BYTES,
} from '../cli/investigation-run.mts';
import {
  CLI_COLLECTION_PREFLIGHT_SCHEMA,
  CLI_COLLECTION_PREFLIGHT_VERSION,
} from '../cli/collection-preflight.mts';
import { CLI_INVESTIGATION_PREVIEW_SCHEMA, CLI_INVESTIGATION_PREVIEW_VERSION } from '../packages/contracts/investigation-run.mts';
import {
  CLI_CONFIG_SCHEMA,
  CLI_CONFIG_VERSION,
  MAX_CLI_CONFIG_BYTES,
} from '../cli/config-profile.mts';
import {
  INTERCHANGE_FIDELITY_REPORT_SCHEMA,
  INTERCHANGE_FIDELITY_REPORT_VERSION,
  MAX_INTERCHANGE_REPORT_BYTES,
} from '../cli/interchange-report.mts';
import { INTERCHANGE_ARTIFACT_CONTRACTS } from '../lib/interchange-fidelity-registry.mts';
import {
  CLI_LOOKUP_BRIEF_SCHEMA,
  CLI_LOOKUP_BRIEF_VERSION,
} from '../packages/contracts/cli-lookup-brief.mts';
import {
  MAX_REGISTRY_COHORT_INPUT_BYTES,
  REGISTRY_COHORT_SCHEMA,
  REGISTRY_COHORT_VERSION,
} from '../cli/registry-cohort.mts';
import {
  CLI_BULK_CHECKPOINT_SCHEMA,
  CLI_BULK_CHECKPOINT_VERSION,
  MAX_BULK_CHECKPOINT_BYTES,
} from '../cli/bulk-checkpoint.mts';
import {
  CLI_LOOKUP_DIFF_SCHEMA,
  CLI_LOOKUP_DIFF_VERSION,
} from '../cli/lookup-diff.mts';
import { CLI_LOOKUP_EVIDENCE_DIFF_SCHEMA, CLI_LOOKUP_EVIDENCE_DIFF_VERSION } from '../cli/lookup-evidence-diff.mts';
import { CLI_CASE_COMPARE_SCHEMA, CLI_CASE_COMPARE_VERSION } from '../cli/case-compare.mts';
import { CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA, CLI_LOOKUP_EVIDENCE_VIEW_VERSION } from '../cli/lookup-evidence-replay.mts';
import {
  CLI_LOOKUP_RECONCILIATION_SCHEMA,
  CLI_LOOKUP_RECONCILIATION_VERSION,
  MAX_LOOKUP_RECONCILIATION_INPUT_BYTES,
} from '../cli/lookup-reconcile.mts';
import {
  SHARING_REVIEW_SCHEMA,
  SHARING_REVIEW_VERSION,
  MAX_SHARING_REVIEW_BYTES,
} from '../cli/sharing-review.mts';
import {
  REGISTRY_DOCTOR_SCHEMA,
  REGISTRY_DOCTOR_VERSION,
} from '../cli/registry-doctor.mts';
import {
  LOOKALIKE_CALIBRATION_INPUT_SCHEMA,
  LOOKALIKE_CALIBRATION_SCHEMA,
  LOOKALIKE_CALIBRATION_VERSION,
  MAX_LOOKALIKE_CALIBRATION_BYTES,
} from '../packages/investigation/lookalike-calibration.mts';
import {
  DOMAIN_ASSURANCE_INPUT_SCHEMA,
  DOMAIN_ASSURANCE_SCHEMA,
  DOMAIN_ASSURANCE_VERSION,
  MAX_ASSURANCE_INPUT_BYTES,
} from '../lib/domain-assurance.mts';
import {
  DOMAIN_PORTFOLIO_INPUT_SCHEMA,
  DOMAIN_PORTFOLIO_REVIEW_SCHEMA,
  DOMAIN_PORTFOLIO_REVIEW_VERSION,
} from '../lib/domain-portfolio-review.mts';
import {
  DOMAIN_CHANGE_INPUT_SCHEMA,
  DOMAIN_CHANGE_INPUT_VERSION,
  SUPPORTED_DOMAIN_CHANGE_INPUT_VERSIONS,
  DOMAIN_CHANGE_REVIEW_SCHEMA,
  DOMAIN_CHANGE_REVIEW_VERSION,
} from '../lib/domain-change-review.mts';
import {
  NAMESERVER_PREFLIGHT_INPUT_SCHEMA,
  NAMESERVER_PREFLIGHT_INPUT_VERSION,
  NAMESERVER_PREFLIGHT_REVIEW_SCHEMA,
  NAMESERVER_PREFLIGHT_REVIEW_VERSION,
} from '../lib/nameserver-preflight-review.mts';
import {
  MAX_ZONE_TEXT_BYTES,
  ZONE_INTENT_INPUT_SCHEMA,
  ZONE_INTENT_REVIEW_SCHEMA,
  ZONE_INTENT_REVIEW_VERSION,
} from '../lib/zone-intent-review.mts';
import {
  CLI_PROGRESS_EVENT_SCHEMA,
  CLI_PROGRESS_EVENT_VERSION,
} from '../cli/progress-events.mts';
import {
  CLI_DISCOVERY_SCAN_ITEM_SCHEMA,
  CLI_DISCOVERY_SCAN_SCHEMA,
  CLI_DISCOVERY_SCAN_VERSION,
} from '../cli/discovery-scan.mts';
import {
  CLI_DISCOVERY_SNAPSHOT_SCHEMA,
  CLI_DISCOVERY_SNAPSHOT_VERSION,
  MAX_DISCOVERY_SNAPSHOT_BYTES,
} from '../cli/discovery-snapshot.mts';
import {
  CLI_DISCOVERY_OBSERVATION_SCHEMA,
  CLI_DISCOVERY_OBSERVATION_VERSION,
  MAX_DISCOVERY_OBSERVATION_BYTES,
} from '../cli/discovery-observation-snapshot.mts';
import {
  INVESTIGATION_MANIFEST_SCHEMA,
  INVESTIGATION_MANIFEST_VERSION,
  SUPPORTED_INVESTIGATION_MANIFEST_VERSIONS,
  MAX_INVESTIGATION_MANIFEST_DOCUMENT_BYTES,
} from '../cli/investigation-manifest.mts';
import {
  CT_EVENT_BATCH_SCHEMA,
  CT_EVENT_BATCH_VERSION,
  MAX_CT_EVENT_INPUT_BYTES,
} from '../cli/ct-event-intake.mts';
import {
  EXTERNAL_OBSERVATION_MAPPING_SCHEMA,
  EXTERNAL_OBSERVATION_MAPPING_VERSION,
  MAX_EXTERNAL_OBSERVATION_MAPPING_BYTES,
} from '../cli/external-observation-mapping.mts';
import {
  OPEN_ASSET_MODEL_BRIDGE_SCHEMA,
  OPEN_ASSET_MODEL_BRIDGE_VERSION,
} from '../cli/open-asset-model-bridge.mts';
import {
  SOURCE_RELIABILITY_REPORT_SCHEMA,
  SOURCE_RELIABILITY_REPORT_VERSION,
  MAX_SOURCE_RELIABILITY_INPUT_BYTES,
} from '../cli/source-reliability.mts';
import {
  DNSSEC_EVIDENCE_INPUT_SCHEMA,
  ENCRYPTED_DNS_PLAN_INPUT_SCHEMA,
  LOCAL_GEOIP_QUERY_SCHEMA,
  MAX_OFFLINE_EVIDENCE_INPUT_BYTES,
  OFFLINE_EVIDENCE_INPUT_VERSION,
  OFFLINE_EVIDENCE_REVIEW_SCHEMA,
  OFFLINE_EVIDENCE_REVIEW_VERSION,
  RDAP_SEARCH_INPUT_SCHEMA,
  RPKI_ROUTE_INPUT_SCHEMA,
  TLSA_EVIDENCE_INPUT_SCHEMA,
} from '../cli/offline-evidence-review.mts';
import {
  CRYPTOGRAPHIC_ASSURANCE_INPUT_SCHEMA,
  CRYPTOGRAPHIC_ASSURANCE_INPUT_VERSION,
  CRYPTOGRAPHIC_ASSURANCE_REVIEW_VERSION,
  CRYPTOGRAPHIC_ASSURANCE_SCHEMA,
} from '../lib/cryptographic-assurance.mts';
import {
  DNSSEC_CHAIN_SCHEMA,
  DNSSEC_CHAIN_VERSION,
  DNSSEC_TRUST_ANCHOR_SCHEMA,
  DNSSEC_TRUST_ANCHOR_VERSION,
  MAX_DNSSEC_TRUST_ANCHOR_BYTES,
} from '../lib/dnssec-chain-validation.mts';
import { RESOLVER_COMPARISON_SCHEMA, RESOLVER_COMPARISON_VERSION, RESOLVER_COMPARISON_BYTES } from '../packages/evidence/resolver-comparison.mts';
import { WEB_ARCHIVE_HISTORY_BYTES, WEB_ARCHIVE_HISTORY_SCHEMA, WEB_ARCHIVE_HISTORY_VERSION } from '../packages/evidence/web-archive-history.mts';
import { CLI_PRIOR_REGISTRATION_SCHEMA, CLI_PRIOR_REGISTRATION_VERSION } from '../cli/prior-registration.mts';
import { BIMI_CERTIFICATE_INPUT_SCHEMA, BIMI_CERTIFICATE_REVIEW_SCHEMA, BIMI_CERTIFICATE_VERSION, MAX_BIMI_INPUT_BYTES } from '../packages/contracts/bimi-certificate.mts';
import { CT_INCLUSION_INPUT_SCHEMA, CT_INCLUSION_REVIEW_SCHEMA, CT_INCLUSION_VERSION, MAX_CT_INCLUSION_BYTES } from '../packages/contracts/ct-inclusion-proof.mts';
import { TIMESTAMP_TOKEN_INPUT_SCHEMA, TIMESTAMP_TOKEN_REVIEW_SCHEMA, TIMESTAMP_TOKEN_VERSION, MAX_TIMESTAMP_INPUT_BYTES } from '../packages/contracts/timestamp-token.mts';
import { MONITORING_PLAN_INPUT_SCHEMA, MONITORING_PLAN_SCHEMA, MONITORING_PLAN_VERSION, MONITORING_PLAN_SUPPORTED_VERSIONS,
  LOCAL_MONITOR_STATE_SCHEMA, LOCAL_MONITOR_STATE_SUPPORTED_VERSIONS, LOCAL_MONITOR_STATE_VERSION, LOCAL_MONITOR_REVIEW_SCHEMA, LOCAL_MONITOR_REVIEW_VERSION, LOCAL_MONITOR_TICK_PREVIEW_SCHEMA, LOCAL_MONITOR_TICK_PREVIEW_VERSION, MAX_LOCAL_MONITOR_STATE_BYTES } from '../packages/contracts/monitoring-plan.mts';
import { SELECTED_SERVICE_CONTEXT_INPUT_SCHEMA, SELECTED_SERVICE_CONTEXT_SCHEMA, SELECTED_SERVICE_CONTEXT_VERSION, MAX_SELECTED_SERVICE_LIST_BYTES } from '../packages/contracts/selected-service-context.mts';
import {
  MAIL_TRANSPORT_INPUT_SCHEMA,
  MAIL_TRANSPORT_INPUT_VERSION,
  MAIL_TRANSPORT_REVIEW_SCHEMA,
  MAIL_TRANSPORT_REVIEW_VERSION,
  MAX_MAIL_TRANSPORT_INPUT_BYTES,
} from '../lib/smtp-transport-review.mts';
import {
  INVESTIGATION_GUIDE_EXPORT_SCHEMA,
  INVESTIGATION_GUIDE_EXPORT_VERSION,
  INVESTIGATION_GUIDE_VERSION,
  MAX_INVESTIGATION_GUIDE_EXPORT_BYTES,
  MAX_INVESTIGATION_GUIDE_SERIALIZED_BYTES,
} from '../packages/workspace/investigation-guide.mts';
import {
  LOOKUP_EVIDENCE_COMPATIBILITY,
} from '../lib/evidence-export.mts';
import {
  ENVELOPE_SCHEMA,
  ENVELOPE_VERSION,
  MAX_ENVELOPE_BYTES,
} from '../lib/scheduled-monitor-crypto.mts';
import {
  CURATED_CONNECTOR_CONTRACT_VERSION,
  CURATED_CONNECTOR_RESULT_SCHEMA,
} from '../lib/threat-intelligence-contract.mts';
import {
  DOMAIN_CHANGE_PACKET_INPUT_SCHEMA,
  DOMAIN_CHANGE_PACKET_INPUT_VERSION,
  DOMAIN_CHANGE_PACKET_SCHEMA,
  DOMAIN_CHANGE_PACKET_VERSION,
  SUPPORTED_DOMAIN_CHANGE_PACKET_VERSIONS,
  MAX_DOMAIN_CHANGE_PACKET_INPUT_BYTES,
} from '../lib/domain-change-packet.mts';
import {
  DNS_CONVERGENCE_INPUT_SCHEMA,
  DNS_CONVERGENCE_INPUT_VERSION,
  SUPPORTED_DNS_CONVERGENCE_INPUT_VERSIONS,
  DNS_CONVERGENCE_REVIEW_SCHEMA,
  DNS_CONVERGENCE_REVIEW_VERSION,
} from '../lib/dns-convergence-review.mts';
import {
  TRUST_STORE_COMPARISON_INPUT_SCHEMA,
  TRUST_STORE_COMPARISON_REVIEW_SCHEMA,
  TRUST_STORE_COMPARISON_REVIEW_VERSION,
} from '../lib/trust-store-comparison.mts';
import {
  registryStandardsCoverageSnapshot,
} from '../lib/registry-capabilities.mts';
import {
  MAX_WEB_CAPTURE_MANIFEST_BYTES,
  MAX_WEB_CAPTURE_DOM_DIGEST_BYTES,
  WEB_CAPTURE_COMPARISON_SCHEMA,
  WEB_CAPTURE_COMPARISON_VERSION,
  WEB_CAPTURE_DOM_DIGEST_SCHEMA,
  WEB_CAPTURE_DOM_DIGEST_VERSION,
  WEB_CAPTURE_MANIFEST_SCHEMA,
  WEB_CAPTURE_MANIFEST_VERSION,
  WEB_CAPTURE_SUMMARY_SCHEMA,
  WEB_CAPTURE_SUMMARY_VERSION,
} from '../packages/contracts/web-capture.mts';
import { CAPTURE_NAVIGATION_PLAN_SCHEMA, CAPTURE_NAVIGATION_PLAN_VERSION, MAX_CAPTURE_NAVIGATION_PLAN_BYTES } from '../packages/contracts/capture-navigation.mts';
import {
  DEPLOYMENT_SELF_CHECK_SCHEMA,
  DEPLOYMENT_SELF_CHECK_VERSION,
} from './deployment-self-check.mts';
import {
  MAINTAINER_DUPLICATION_REPORT_SCHEMA,
  MAINTAINER_DUPLICATION_REPORT_VERSION,
  MAX_MAINTAINER_DUPLICATION_REPORT_BYTES,
} from './maintainer-duplication-report.mts';
import {
  REGISTRY_DRIFT_AUDIT_SCHEMA,
  REGISTRY_DRIFT_AUDIT_VERSION,
} from './registry-drift-audit.mts';
import {
  MAX_RDAP_EXTENSION_SOURCE_BYTES,
  RDAP_EXTENSION_DRIFT_AUDIT_SCHEMA,
  RDAP_EXTENSION_DRIFT_AUDIT_VERSION,
} from './rdap-extension-drift-audit.mts';
import {
  SPECIALIST_WORKFLOW_BENCHMARK_SCHEMA,
  SPECIALIST_WORKFLOW_BENCHMARK_VERSION,
} from './specialist-workflow-benchmark.mts';
import {
  SERVICE_DEPENDENCY_SIGNATURE_AUDIT_SCHEMA,
  SERVICE_DEPENDENCY_SIGNATURE_AUDIT_VERSION,
} from './service-dependency-signature-audit.mts';
import { CISA_KEV_STATUS_SCHEMA, CISA_KEV_STATUS_VERSION } from './cisa-kev-catalog-status.mts';
import { CLI_PACKAGE_REPORT_SCHEMA, CLI_PACKAGE_REPORT_VERSION } from './cli-package-contract.mts';
import { COMMON_INFRASTRUCTURE_SCHEMA, COMMON_INFRASTRUCTURE_VERSION, MAX_SNAPSHOT_BYTES } from '../packages/contracts/common-infrastructure.mts';
import {
  FIRST_USE_STUDY_REPORT_SCHEMA,
  FIRST_USE_STUDY_SESSION_SCHEMA,
  FIRST_USE_STUDY_VERSION,
  MAX_FIRST_USE_STUDY_INPUT_BYTES,
} from './first-use-analyst-study.mts';
import { FRONTEND_LOADING_REPORT_SCHEMA, FRONTEND_LOADING_REPORT_VERSION } from './frontend-loading-report.mts';
import {
  LOCAL_DATA_PLATFORM_EVALUATION_SCHEMA,
  LOCAL_DATA_PLATFORM_EVALUATION_VERSION,
} from './local-data-platform-evaluation.mts';
import {
  PROVIDER_POLICY_FRESHNESS_SCHEMA,
  PROVIDER_POLICY_FRESHNESS_VERSION,
} from './provider-policy-freshness.mts';
import { PUBLISHED_CLI_CHECK_SCHEMA, PUBLISHED_CLI_CHECK_VERSION } from './published-cli-check.mts';
import {
  REGISTRY_FIXTURE_FRESHNESS_SCHEMA,
  REGISTRY_FIXTURE_FRESHNESS_VERSION,
} from './registry-fixture-freshness.mts';
import { RELEASE_VERSION_CHECK_SCHEMA, RELEASE_VERSION_CHECK_VERSION } from './release-version-contract.mts';
import {
  REVIEWED_ACCURACY_INTAKE_SCHEMA,
  REVIEWED_ACCURACY_INTAKE_VERSION,
} from './reviewed-accuracy-scaffold.mts';
import {
  REVIEWED_ACCURACY_STATUS_SCHEMA,
  REVIEWED_ACCURACY_STATUS_VERSION,
} from './reviewed-accuracy-status.mts';
import {
  SOURCE_HEALTH_SCHEMA,
  SOURCE_HEALTH_VERSION,
} from './source-health.mts';
import { SOURCE_DRIFT_SCHEMA, SOURCE_DRIFT_VERSION } from './source-drift-audit.mts';
import {
  MAX_SYNTHETIC_ANALYST_INPUT_BYTES,
  SYNTHETIC_ANALYST_REPORT_SCHEMA,
  SYNTHETIC_ANALYST_RESULT_SCHEMA,
  SYNTHETIC_ANALYST_RESULT_VERSION,
} from './synthetic-analyst-journeys.mts';
import { TECHNOLOGY_EXAMPLE_REVIEW_SCHEMA, TECHNOLOGY_EXAMPLE_REVIEW_VERSION } from './technology-example-review.mts';
import {
  TECHNOLOGY_SIGNATURE_BENCHMARK_SCHEMA,
  TECHNOLOGY_SIGNATURE_BENCHMARK_VERSION,
} from './technology-signature-benchmark.mts';
import {
  MAX_TECHNOLOGY_SOURCE_MANIFEST_BYTES,
  TECHNOLOGY_SOURCE_MANIFEST_SCHEMA,
  TECHNOLOGY_SOURCE_MANIFEST_VERSION,
  TECHNOLOGY_SOURCE_VERIFICATION_SCHEMA,
  TECHNOLOGY_SOURCE_VERIFICATION_VERSION,
} from './technology-source-verify.mts';
import { UNICODE_CONFUSABLE_AUDIT_SCHEMA, UNICODE_CONFUSABLE_AUDIT_VERSION } from './unicode-confusable-audit.mts';
import {
  CODEQL_TEMP_MARKER_SCHEMA,
  CODEQL_TEMP_MARKER_VERSION,
  MAX_CODEQL_TEMP_MARKER_BYTES,
} from './local-codeql.mts';
import { SCHEMA_LIFECYCLE_REGISTRY } from '../packages/contracts/schema-lifecycle-registry.mts';
import { LOCAL_WORKSPACE_COMPATIBILITY } from '../packages/contracts/local-application.mts';
import { RDAP_NAMESERVER_SEARCH_COMPATIBILITY } from '../packages/contracts/rdap-nameserver-search.mts';
import { SSLBL_SNAPSHOT_COMPATIBILITY } from '../packages/contracts/sslbl-snapshot.mts';
import { CLI_SOURCE_CACHE_COMPATIBILITY, RETAINED_SOURCE_EDITION_COMPATIBILITY } from '../packages/contracts/retained-source-edition.mts';
import {
  REGISTRAR_STANDING_AUDIT_COMPATIBILITY,
  REGISTRAR_STANDING_CATALOGUE_COMPATIBILITY,
} from '../lib/registrar-standing-catalogue-contract.mts';
import { REGISTRAR_STANDING_COMPATIBILITY } from '../lib/registrar-standing-contract.mts';
import {
  DNSSEC_EVIDENCE_SCHEMA,
  DNSSEC_EVIDENCE_VERSION,
} from '../lib/dnssec-evidence-validation.mts';
import {
  TLSA_EVIDENCE_SCHEMA,
  TLSA_EVIDENCE_VERSION,
} from '../lib/tlsa-evidence.mts';
import {
  RPKI_EVIDENCE_SCHEMA,
  RPKI_EVIDENCE_VERSION,
} from '../lib/rpki-evidence.mts';
import {
  ENCRYPTED_DNS_CONTRACT_SCHEMA,
  ENCRYPTED_DNS_CONTRACT_VERSION,
} from '../lib/encrypted-dns-contract.mts';
import {
  RDAP_SEARCH_WORKBENCH_SCHEMA,
  RDAP_SEARCH_WORKBENCH_VERSION,
} from '../lib/rdap-search-workbench.mts';
import {
  LOOKUP_PROGRESS_SCHEMA,
  LOOKUP_PROGRESS_VERSION,
  MAX_LOOKUP_PROGRESS_STREAM_BYTES,
} from '../lib/lookup-progress.mts';
import {
  LOOKUP_READABLE_REPORT_SCHEMA,
  LOOKUP_READABLE_REPORT_VERSION,
  MAX_LOOKUP_READABLE_REPORT_BYTES,
  SUPPORTED_LOOKUP_READABLE_REPORT_VERSIONS,
} from '../lib/lookup-readable-report.mts';
import {
  CONFUSABLE_PROJECTION_SCHEMA,
  CONFUSABLE_PROJECTION_VERSION,
} from '../lib/idn-confusable-policy.mts';
import {
  THREAT_INTELLIGENCE_CONTRACT_VERSION,
  THREAT_INTELLIGENCE_SCHEMA,
} from '../packages/analysis/threat-intelligence-types.mts';
import {
  SCHEDULED_MONITOR_LOG_SCHEMA,
  SCHEDULED_MONITOR_LOG_VERSION,
} from '../netlify/functions/scheduled-monitor.mts';

export const SCHEMA_COMPATIBILITY_INVENTORY_SCHEMA = 'whoisleuth.schema-compatibility-inventory';
export const SCHEMA_COMPATIBILITY_INVENTORY_VERSION = 1;

const MAX_SCHEMA_COMPATIBILITY_VERSIONS = 32;
const SCHEMA_COMPATIBILITY_ENTRY_KEYS = Object.freeze([
  'id',
  'tier',
  'kind',
  'schema',
  'currentVersion',
  'supportedVersions',
  'acceptsUnversionedLegacy',
  'futureVersionBehavior',
  'migration',
  'writeSemantics',
  'byteBudget',
  'owner',
  'note',
] as const satisfies readonly (keyof SchemaCompatibilityEntry)[]);
const SCHEMA_COMPATIBILITY_ENTRY_KEY_SET = new Set<PropertyKey>(SCHEMA_COMPATIBILITY_ENTRY_KEYS);
const SCHEMA_COMPATIBILITY_INVENTORY_KEYS = Object.freeze([
  'schema',
  'version',
  'generatedAt',
  'entries',
  'limitations',
] as const satisfies readonly (keyof SchemaCompatibilityInventory)[]);

type SchemaCompatibilityInventory = {
  schema: typeof SCHEMA_COMPATIBILITY_INVENTORY_SCHEMA;
  version: typeof SCHEMA_COMPATIBILITY_INVENTORY_VERSION;
  generatedAt: string;
  entries: SchemaCompatibilityEntry[];
  limitations: string[];
};

const MAX_INVENTORY_LIMITATIONS = 8;
const MAX_INVENTORY_LIMITATION_LENGTH = 300;
const SCHEMA_COMPATIBILITY_PROFILES: Readonly<Record<string, readonly string[]>> = Object.freeze({});

function entry(value: SchemaCompatibilityDefinition): SchemaCompatibilityEntry {
  const descriptor = defineSchemaCompatibility(value);
  return mutableSchemaCompatibilityEntry(descriptor.tier === 'durable_interchange'
    ? descriptor
    : defineSchemaCompatibility({
        ...descriptor,
        supportedVersions: [descriptor.currentVersion],
        acceptsUnversionedLegacy: false,
      }));
}

function lifecycleEntry(value: SchemaCompatibilityDescriptor): SchemaCompatibilityEntry {
  return mutableSchemaCompatibilityEntry(value);
}

function outputEntry(value: Pick<SchemaCompatibilityDefinition,
  'id' | 'schema' | 'currentVersion' | 'byteBudget' | 'owner' | 'note'>): SchemaCompatibilityEntry {
  return entry({
    ...value,
    kind: 'cli_document',
    supportedVersions: [value.currentVersion],
    acceptsUnversionedLegacy: false,
    futureVersionBehavior: 'not_applicable',
    migration: 'read_only',
    writeSemantics: 'read_only',
  });
}

const standardsCoverage = registryStandardsCoverageSnapshot();

const ENTRIES: SchemaCompatibilityEntry[] = [
  entry(LOCAL_WORKSPACE_COMPATIBILITY),
  entry({ id: 'maintainer.case-supported-contract-baseline', kind: 'cli_document', schema: CASE_SUPPORTED_CONTRACT_BASELINE_SCHEMA, currentVersion: CASE_SUPPORTED_CONTRACT_BASELINE_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: null, owner: 'packages/contracts/case-supported-contract-baseline.mts', note: 'Lifecycle-derived durable Case compatibility commitment and reviewed-removal ledger.' }),
  entry({ id: 'maintainer.evidence-storage-measurement-fixture', kind: 'cli_document', schema: EVIDENCE_STORAGE_MEASUREMENT_FIXTURE_SCHEMA, currentVersion: EVIDENCE_STORAGE_MEASUREMENT_FIXTURE_VERSION, supportedVersions: [EVIDENCE_STORAGE_MEASUREMENT_FIXTURE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_MEASUREMENT_FIXTURE_BYTES, owner: 'tools/evidence-storage-measurement.mts', note: 'Bounded reserved synthetic corpus for local evidence-storage measurement.' }),
  outputEntry({ id: 'maintainer.evidence-storage-measurement', schema: EVIDENCE_STORAGE_MEASUREMENT_SCHEMA, currentVersion: EVIDENCE_STORAGE_MEASUREMENT_VERSION, byteBudget: null, owner: 'tools/evidence-storage-measurement.mts', note: 'Deterministic target-free serialised storage, portable export and duplicate-payload measurement.' }),
  outputEntry({ id: 'maintainer.cisa-kev-status', schema: CISA_KEV_STATUS_SCHEMA, currentVersion: CISA_KEV_STATUS_VERSION, byteBudget: null, owner: 'tools/cisa-kev-catalog-status.mts', note: 'Target-free freshness and bounded catalogue status output for the checked-in CISA KEV projection.' }),
  entry({ id: 'maintainer.cli-package-check', kind: 'cli_document', schema: CLI_PACKAGE_REPORT_SCHEMA, currentVersion: CLI_PACKAGE_REPORT_VERSION, supportedVersions: [3], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: null, owner: 'tools/cli-package.mts', note: 'Exact-current release-candidate evidence consumed by the published-package check; older reports are not reinterpreted.' }),
  entry({ id: 'derived.common-infrastructure', kind: 'derived', schema: COMMON_INFRASTRUCTURE_SCHEMA, currentVersion: COMMON_INFRASTRUCTURE_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'normalized_rewrite', byteBudget: MAX_SNAPSHOT_BYTES, owner: 'lib/common-infrastructure-source.mts', note: 'Exact-CIDR catalogue with an exact active-or-stale source partition; stale ranges never participate in matching.' }),
  entry({ id: 'maintainer.first-use-study-session', kind: 'cli_document', schema: FIRST_USE_STUDY_SESSION_SCHEMA, currentVersion: FIRST_USE_STUDY_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_FIRST_USE_STUDY_INPUT_BYTES, owner: 'tools/first-use-analyst-study.mts', note: 'Bounded analyst-entered study session consumed only by the local target-free aggregation command.' }),
  outputEntry({ id: 'maintainer.first-use-study-report', schema: FIRST_USE_STUDY_REPORT_SCHEMA, currentVersion: FIRST_USE_STUDY_VERSION, byteBudget: null, owner: 'tools/first-use-analyst-study.mts', note: 'Target-free aggregate report that excludes raw analyst notes and target identifiers.' }),
  outputEntry({ id: 'maintainer.frontend-loading-report', schema: FRONTEND_LOADING_REPORT_SCHEMA, currentVersion: FRONTEND_LOADING_REPORT_VERSION, byteBudget: null, owner: 'tools/frontend-loading-report.mts', note: 'Post-build bounded static dependency and gzip-size report; it does not execute generated application code.' }),
  outputEntry({ id: 'maintainer.local-data-platform-evaluation', schema: LOCAL_DATA_PLATFORM_EVALUATION_SCHEMA, currentVersion: LOCAL_DATA_PLATFORM_EVALUATION_VERSION, byteBudget: null, owner: 'tools/local-data-platform-evaluation.mts', note: 'Target-free browser-local storage evaluation report with reviewed capacity assumptions and no retained user data.' }),
  entry({ id: 'maintainer.local-codeql-temporary-reservation', kind: 'cli_document', schema: CODEQL_TEMP_MARKER_SCHEMA, currentVersion: CODEQL_TEMP_MARKER_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'ephemeral_replace', byteBudget: MAX_CODEQL_TEMP_MARKER_BYTES, owner: 'tools/local-codeql.mts', note: 'Private marker for one owned temporary analysis reservation; it contains only bounded process and filesystem identity metadata and is removed with the reservation.' }),
  outputEntry({ id: 'maintainer.provider-policy-freshness', schema: PROVIDER_POLICY_FRESHNESS_SCHEMA, currentVersion: PROVIDER_POLICY_FRESHNESS_VERSION, byteBudget: null, owner: 'tools/provider-policy-freshness.mts', note: 'Provider-policy metadata freshness report; it does not enable an adapter or make a provider request.' }),
  outputEntry({ id: 'maintainer.published-cli-check', schema: PUBLISHED_CLI_CHECK_SCHEMA, currentVersion: PUBLISHED_CLI_CHECK_VERSION, byteBudget: null, owner: 'tools/published-cli-check.mts', note: 'Explicit post-publication tar-payload, registry-integrity, metadata, and provenance comparison report for one reviewed package candidate.' }),
  outputEntry({ id: 'maintainer.registry-fixture-freshness', schema: REGISTRY_FIXTURE_FRESHNESS_SCHEMA, currentVersion: REGISTRY_FIXTURE_FRESHNESS_VERSION, byteBudget: null, owner: 'tools/registry-fixture-freshness.mts', note: 'Target-free age and provenance status for checked-in registry fixtures.' }),
  outputEntry({ id: 'maintainer.release-version-check', schema: RELEASE_VERSION_CHECK_SCHEMA, currentVersion: RELEASE_VERSION_CHECK_VERSION, byteBudget: null, owner: 'tools/release-version-check.mts', note: 'Local version-alignment and publication-boundary report across package manifests.' }),
  entry({ id: 'maintainer.reviewed-accuracy-intake', kind: 'cli_document', schema: REVIEWED_ACCURACY_INTAKE_SCHEMA, currentVersion: REVIEWED_ACCURACY_INTAKE_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: null, owner: 'tools/reviewed-accuracy-scaffold.mts', note: 'Bounded reviewed-accuracy intake contract; future records are rejected rather than silently normalised.' }),
  outputEntry({ id: 'maintainer.reviewed-accuracy-status', schema: REVIEWED_ACCURACY_STATUS_SCHEMA, currentVersion: REVIEWED_ACCURACY_STATUS_VERSION, byteBudget: null, owner: 'tools/reviewed-accuracy-status.mts', note: 'Target-free corpus readiness report that never promotes insufficient samples to reviewed evidence.' }),
  outputEntry({ id: 'maintainer.source-health', schema: SOURCE_HEALTH_SCHEMA, currentVersion: SOURCE_HEALTH_VERSION, byteBudget: null, owner: 'tools/source-health.mts', note: 'Offline composition of checked-in retained-source health, reporting-route freshness and reviewed evaluation readiness without refreshing or querying any source.' }),
  outputEntry({ id: 'maintainer.source-drift', schema: SOURCE_DRIFT_SCHEMA, currentVersion: SOURCE_DRIFT_VERSION, byteBudget: null, owner: 'tools/source-drift-audit.mts', note: 'Explicit bounded comparison of retained data with fixed public sources; reports drift and unavailable evidence without rewriting catalogues.' }),
  outputEntry({ id: 'maintainer.schema-compatibility-inventory', schema: SCHEMA_COMPATIBILITY_INVENTORY_SCHEMA, currentVersion: SCHEMA_COMPATIBILITY_INVENTORY_VERSION, byteBudget: null, owner: 'tools/schema-compatibility.mts', note: 'Bounded deterministic inventory of every reviewed serialised contract and its explicit compatibility decision.' }),
  entry(SSLBL_SNAPSHOT_COMPATIBILITY),
  entry(RETAINED_SOURCE_EDITION_COMPATIBILITY),
  entry(CLI_SOURCE_CACHE_COMPATIBILITY),
  entry(REGISTRAR_STANDING_CATALOGUE_COMPATIBILITY),
  entry(REGISTRAR_STANDING_AUDIT_COMPATIBILITY),
  entry(REGISTRAR_STANDING_COMPATIBILITY),
  entry({ id: 'maintainer.synthetic-analyst-result', kind: 'cli_document', schema: SYNTHETIC_ANALYST_RESULT_SCHEMA, currentVersion: SYNTHETIC_ANALYST_RESULT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_SYNTHETIC_ANALYST_INPUT_BYTES, owner: 'tools/synthetic-analyst-journeys.mts', note: 'Bounded explicitly synthetic journey result consumed without live target evidence.' }),
  outputEntry({ id: 'maintainer.synthetic-analyst-report', schema: SYNTHETIC_ANALYST_REPORT_SCHEMA, currentVersion: SYNTHETIC_ANALYST_RESULT_VERSION, byteBudget: null, owner: 'tools/synthetic-analyst-journeys.mts', note: 'Target-free aggregate of explicitly synthetic journey fixtures.' }),
  outputEntry({ id: 'maintainer.technology-example-review', schema: TECHNOLOGY_EXAMPLE_REVIEW_SCHEMA, currentVersion: TECHNOLOGY_EXAMPLE_REVIEW_VERSION, byteBudget: null, owner: 'tools/technology-example-review.mts', note: 'Offline reviewed-fixture evidence report for bounded technology signatures.' }),
  outputEntry({ id: 'maintainer.technology-signature-benchmark', schema: TECHNOLOGY_SIGNATURE_BENCHMARK_SCHEMA, currentVersion: TECHNOLOGY_SIGNATURE_BENCHMARK_VERSION, byteBudget: null, owner: 'tools/technology-signature-benchmark.mts', note: 'Target-free precision and collision benchmark over reviewed local fixtures.' }),
  outputEntry({ id: 'maintainer.technology-source-verification', schema: TECHNOLOGY_SOURCE_VERIFICATION_SCHEMA, currentVersion: TECHNOLOGY_SOURCE_VERIFICATION_VERSION, byteBudget: null, owner: 'tools/technology-source-verify.mts', note: 'Bounded source-document verification report; no live application target is queried.' }),
  entry({ id: 'maintainer.technology-source-manifest', kind: 'cli_document', schema: TECHNOLOGY_SOURCE_MANIFEST_SCHEMA, currentVersion: TECHNOLOGY_SOURCE_MANIFEST_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_TECHNOLOGY_SOURCE_MANIFEST_BYTES, owner: 'tools/technology-source-verify.mts', note: 'Exact-current reviewed source manifest consumed by the verification tool.' }),
  outputEntry({ id: 'maintainer.unicode-confusable-audit', schema: UNICODE_CONFUSABLE_AUDIT_SCHEMA, currentVersion: UNICODE_CONFUSABLE_AUDIT_VERSION, byteBudget: null, owner: 'tools/unicode-confusable-audit.mts', note: 'Target-free Unicode confusable calibration and invariant report.' }),
  entry({ id: 'tab.investigation-guide', kind: 'tab_store', schema: null, currentVersion: INVESTIGATION_GUIDE_VERSION, supportedVersions: [INVESTIGATION_GUIDE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'preserve_without_write', migration: 'exact_current_only', writeSemantics: 'ephemeral_replace', byteBudget: MAX_INVESTIGATION_GUIDE_SERIALIZED_BYTES, owner: 'packages/workspace/investigation-guide.mts', note: 'Bounded current recipe state for fixed manual response-preparation workflows without inventing a custom template, action, submission, or stage outcome.' }),
  entry({ id: 'export.monitor-choice-note', kind: 'export', schema: MONITOR_CHOICE_NOTE_SCHEMA, currentVersion: MONITOR_CHOICE_NOTE_VERSION, supportedVersions: [MONITOR_CHOICE_NOTE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_MONITOR_CHOICE_NOTE_BYTES, owner: 'frontend/src/lib/monitor-choice-note.ts', note: 'Requested comparison note for one hosted schedule or replacement choice that a version mismatch interrupted. It holds keyed digests, the action, the interval and times for one hour, without names, domains, IDs, a command or a content precondition.' }),
  entry({ id: 'browser.watchlists-with-capabilities', kind: 'export', schema: WATCHLIST_CAPABILITY_FILE_SCHEMA, currentVersion: WATCHLIST_CAPABILITY_FILE_VERSION, supportedVersions: [WATCHLIST_CAPABILITY_FILE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'non_destructive_merge', byteBudget: MAX_WATCHLIST_PORTABLE_BYTES, owner: 'packages/workspace/watchlist-capability-file.mts', note: 'Requested Watchlist file that states required and optional capabilities as bounded counts beside an unchanged Watchlist export. An unknown required capability refuses it, and an unknown optional one is left out only after an explicit agreement that names it.' }),
  entry({ id: 'hosted.monitor-alert', kind: 'export', schema: MONITOR_ALERT_SCHEMA, currentVersion: MONITOR_ALERT_VERSION, supportedVersions: [MONITOR_ALERT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'not_applicable', migration: 'read_only', writeSemantics: 'read_only', byteBudget: null, owner: 'lib/monitor-webhook.mts', note: 'Optional operator-configured alert body: generated watchlist UUID, run status, change count, check time and a fixed limitation; excludes names, domains and evidence. Receivers should reject unknown versions.' }),
  entry({ id: 'hosted.scheduled-monitor-envelope', kind: 'hosted_store', schema: ENVELOPE_SCHEMA, currentVersion: ENVELOPE_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'optimistic_replace', byteBudget: MAX_ENVELOPE_BYTES, owner: 'lib/scheduled-monitor-crypto.mts', note: 'Authenticated encrypted envelope; version and namespace are part of authenticated context.' }),
  entry({ id: 'export.investigation-recipe-summary', kind: 'export', schema: INVESTIGATION_GUIDE_EXPORT_SCHEMA, currentVersion: INVESTIGATION_GUIDE_EXPORT_VERSION, supportedVersions: [INVESTIGATION_GUIDE_EXPORT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'not_applicable', migration: 'read_only', writeSemantics: 'read_only', byteBudget: MAX_INVESTIGATION_GUIDE_EXPORT_BYTES, owner: 'packages/workspace/investigation-guide.mts', note: 'The compact current summary retains only workflow metadata, optional template identity, and bounded stage-review reasons.' }),
  entry(LOOKUP_EVIDENCE_COMPATIBILITY),
  ...SCHEMA_LIFECYCLE_REGISTRY.flatMap((family) => family.compatibility.map(lifecycleEntry)),
  outputEntry({ id: 'cli.certificate-edition-review', schema: CERTIFICATE_EDITION_REVIEW_SCHEMA, currentVersion: 1, byteBudget: null, owner: 'cli/certificate-edition-review.mts', note: 'Offline exact leaf fingerprint membership in explicitly selected, verified SSLBL editions. No rescoring or recollection.' }),
  outputEntry({ id: 'cli.certificate-edition-batch-review', schema: CERTIFICATE_EDITION_BATCH_SCHEMA, currentVersion: 1, byteBudget: null, owner: 'cli/certificate-edition-review.mts', note: 'Offline exact leaf fingerprint membership across 1 to 12 selected saved Deep Lookups in two verified SSLBL editions. Identifiers omitted unless requested.' }),
  outputEntry({ id: 'cli.doctor', schema: DOCTOR_SCHEMA, currentVersion: DOCTOR_VERSION, byteBudget: null, owner: 'cli/doctor.mts', note: 'Bounded runtime and optional explicitly approved network-diagnostic report; normal operation remains offline.' }),
  outputEntry({ id: 'cli.doctor-summary', schema: DOCTOR_SUMMARY_SCHEMA, currentVersion: DOCTOR_SUMMARY_VERSION, byteBudget: null, owner: 'cli/doctor.mts', note: 'Output-only allowlisted troubleshooting summary; numeric versions, public format declarations and fixed check codes omit private context and free-form diagnostics.' }),
  outputEntry({ id: 'cli.upgrade-report', schema: CLI_UPGRADE_REPORT_SCHEMA, currentVersion: CLI_UPGRADE_REPORT_VERSION, byteBudget: null, owner: 'cli/upgrade-report.mts', note: 'Fixed offline list of script-facing differences from one named earlier release; it contains no local data and runs none of its examples.' }),
  outputEntry({ id: 'cli.command-catalogue', schema: CLI_COMMAND_CATALOGUE_SCHEMA, currentVersion: CLI_COMMAND_CATALOGUE_VERSION, byteBudget: null, owner: 'packages/contracts/cli-command-catalogue.mts', note: 'Dependency-neutral identity for the installed command, usage, collection-mode, and boundary catalogue without target or evidence values.' }),
  outputEntry({ id: 'cli.lookup-plan', schema: CLI_LOOKUP_PLAN_SCHEMA, currentVersion: CLI_LOOKUP_PLAN_VERSION, byteBudget: null, owner: 'cli/lookup-plan.mts', note: 'Request-free preview of the sources and disclosures associated with an analyst-selected lookup mode.' }),
  entry({ ...outputEntry({ id: 'cli.lookup-timeline', schema: CLI_LOOKUP_TIMELINE_SCHEMA, currentVersion: CLI_LOOKUP_TIMELINE_VERSION, byteBudget: MAX_LOOKUP_TIMELINE_INPUT_BYTES, owner: 'cli/lookup-timeline.mts', note: 'Adjacent and same-scope comparisons of saved observations. Existing v1 workflow checkpoints retain their original adjacent-only report.' }), supportedVersions: [1, CLI_LOOKUP_TIMELINE_VERSION] }),
  outputEntry({ id: 'cli.field-history', schema: CLI_FIELD_HISTORY_SCHEMA, currentVersion: CLI_FIELD_HISTORY_VERSION, byteBudget: MAX_LOOKUP_TIMELINE_INPUT_BYTES, owner: 'cli/field-history.mts', note: 'Offline comparison of one registration field across selected saved Lookups, Lookup evidence, Case and Bulk session exports. It states the publication used, the values passed over and what a format omits; filenames and raw payloads are not kept.' }),
  outputEntry({ id: 'cli.mail-review', schema: CLI_MAIL_REVIEW_SCHEMA, currentVersion: CLI_MAIL_REVIEW_VERSION, byteBudget: MAX_MAIL_REVIEW_INPUT_BYTES, owner: 'cli/mail-review.mts', note: 'The offline passive MX, SPF, and DMARC review retains failed input coverage and original collection provenance independently of report time and display omissions; it never makes a DNS or SMTP connection.' }),
  outputEntry({ id: 'cli.mail-header-review', schema: CLI_MAIL_HEADER_REVIEW_SCHEMA, currentVersion: CLI_MAIL_HEADER_REVIEW_VERSION, byteBudget: MAX_MAIL_HEADER_INPUT_BYTES, owner: 'cli/mail-header-review.mts', note: 'Bounded offline message-header review retains domain-only identity, reported authentication states, and Received routing without body, attachment, local-part, subject, or raw-header output.' }),
  outputEntry({ id: 'cli.dkim-verification', schema: DKIM_VERIFICATION_SCHEMA, currentVersion: DKIM_VERIFICATION_VERSION, byteBudget: MAX_DKIM_MESSAGE_BYTES, owner: 'packages/evidence/dkim-verification.mts', note: 'Reports selected signature and body checks against supplied, scope-bound public material. Does not retain original bytes or verify authority or expiry.' }),
  outputEntry({ id: 'export.message-intake', schema: MESSAGE_INTAKE_SCHEMA, currentVersion: MESSAGE_INTAKE_VERSION, byteBudget: MAX_MESSAGE_INTAKE_BYTES, owner: 'packages/contracts/message-intake.mts', note: 'Offline minimised review. Version 2 adds source-linked literal indicators and optional analyst distribution declarations; historical version-1 formatting remains supported without inferring indicator coverage. Exact URLs remain transient and original bytes require separate private retention.' }),
  entry({ id: 'cli.intake-context', kind: 'cli_document', schema: INTAKE_CONTEXT_SCHEMA, currentVersion: INTAKE_CONTEXT_VERSION, supportedVersions: [INTAKE_CONTEXT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_INTAKE_CONTEXT_BYTES, owner: 'packages/investigation/intake-context.mts', note: 'Explicit non-sensitive distribution labels and declared observation time. This is not independently verified capture provenance.' }),
  entry({ id: 'cli.internal-containment.input', kind: 'cli_document', schema: CASE_CONTAINMENT_INPUT_SCHEMA, currentVersion: CASE_CONTAINMENT_VERSION, supportedVersions: [CASE_CONTAINMENT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'packages/cases/case-containment-handoff.mts', note: 'A supported Case export, selected next-step assertions and linked pins, with an explicit audience-disclosure acknowledgement. No request state is changed.' }),
  outputEntry({ id: 'export.internal-containment', schema: CASE_CONTAINMENT_HANDOFF_SCHEMA, currentVersion: CASE_CONTAINMENT_VERSION, byteBudget: MAX_CONTAINMENT_OUTPUT_BYTES, owner: 'packages/cases/case-containment-handoff.mts', note: 'Selected internal or trusted Case follow-ups and their exact audience-projected evidence. No assignment, control execution, delivery or recovery outcome is inferred.' }),
  entry({ id: 'cli.dnssec-rollover.input', kind: 'cli_document', schema: DNSSEC_ROLLOVER_SCHEMA, currentVersion: 1, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'packages/contracts/dnssec-rollover.mts', note: 'Two supplied provider samples, explicit parent key evidence, TTL assumptions and the rehearsal time. No DNS query or propagation claim.' }),
  entry({ id: 'cli.recovery-drill.input', kind: 'cli_document', schema: RECOVERY_INPUT_SCHEMA, currentVersion: 1, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: RECOVERY_INPUT_LIMIT, owner: 'packages/contracts/release-dependencies.mts', note: 'One simulated factor loss across declared recovery routes and validity periods. No credentials or recovery actions.' }),
  entry({ id: 'cli.release-dependencies.input', kind: 'cli_document', schema: RELEASE_INPUT_SCHEMA, currentVersion: 1, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: RELEASE_INPUT_LIMIT, owner: 'packages/contracts/release-dependencies.mts', note: 'One exact host in an explicit release inventory, selected service endpoints and independent DNS or HAR sightings.' }),
  entry({ id: 'cli.containment-rehearsal.input', kind: 'cli_document', schema: CONTAINMENT_REHEARSAL_INPUT_SCHEMA, currentVersion: CONTAINMENT_REHEARSAL_VERSION, supportedVersions: [CONTAINMENT_REHEARSAL_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'packages/cases/case-containment-rehearsal.mts', note: 'A supported Case export, retained reported objects, protected references, one literal proposed rule and an optional minimised DNS exposure replay. Nothing is applied or collected.' }),
  outputEntry({ id: 'export.containment-rehearsal', schema: CONTAINMENT_REHEARSAL_SCHEMA, currentVersion: CONTAINMENT_REHEARSAL_VERSION, byteBudget: MAX_REHEARSAL_OUTPUT_BYTES, owner: 'packages/cases/case-containment-rehearsal.mts', note: 'Per-input outcomes of one literal host or URL-path rule against selected inputs, redacted by default. A retained copy is read back as a reviewed proposal; enforcement is never asserted.' }),
  outputEntry({ id: 'export.containment-outcome-review', schema: CONTAINMENT_OUTCOME_REVIEW_SCHEMA, currentVersion: CONTAINMENT_OUTCOME_REVIEW_VERSION, byteBudget: MAX_OUTCOME_REVIEW_BYTES, owner: 'packages/cases/case-control-outcome-review.mts', note: 'A reviewed proposal compared with recorded reports and later observations of the same objects. No action, closure or Case status changes.' }),
  outputEntry({ id: 'export.dns-exposure-replay', schema: DNS_EXPOSURE_REPLAY_SCHEMA, currentVersion: DNS_EXPOSURE_REPLAY_VERSION, byteBudget: MAX_DNS_EXPOSURE_REPLAY_BYTES, owner: 'packages/interchange/zeek-dns-preview.mts', note: 'Minimised per-hostname DNS row counts for an explicit cohort and window, without client identifiers, addresses, answers or unrelated rows. Read back only by an explicit rehearsal selection.' }),
  entry({ id: 'cli.identity-events.input', kind: 'cli_document', schema: IDENTITY_EVENTS_INPUT_SCHEMA, currentVersion: IDENTITY_EVENTS_INPUT_VERSION, supportedVersions: [IDENTITY_EVENTS_INPUT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_MESSAGE_INTAKE_BYTES, owner: 'packages/contracts/identity-events.mts', note: 'Optional envelope for selected provider event records and exact field/time comparison. Raw supported provider exports are separate input adapters, not legacy versions of this envelope.' }),
  outputEntry({ id: 'export.context-review', schema: CONTEXT_REVIEW_SCHEMA, currentVersion: CONTEXT_REVIEW_VERSION, byteBudget: MAX_CONTEXT_INPUT_BYTES, owner: 'packages/contracts/context-review.mts', note: 'Source-qualified offline incident, domain-history, platform, storefront and connector review. Case attachments preserve deliberately selected reports; this is not a verdict or a collection result.' }),
  ...CONTEXT_INPUT_CONTRACTS.map(({ schema, version }) => entry({ id: `cli.${schema.slice('whoisleuth.'.length)}`, kind: 'cli_document', schema, currentVersion: version, supportedVersions: [...(CONTEXT_LEGACY_INPUT_VERSIONS[schema] ?? []), version], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: CONTEXT_LEGACY_INPUT_VERSIONS[schema] ? 'read_only' : 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_CONTEXT_INPUT_BYTES, owner: 'packages/contracts/context-review.mts', note: 'Bounded explicitly selected offline context input. Listed earlier versions keep their own review rules; unknown versions are rejected without execution or requests.' })),
  outputEntry({ id: 'cli.workspace-archive-inspection', schema: ARCHIVE_INSPECTION_SCHEMA, currentVersion: ARCHIVE_INSPECTION_VERSION, byteBudget: MAX_OFFLINE_ARTIFACT_BYTES, owner: 'cli/archive-inspect.mts', note: 'Output-only offline archive summary. Version 3 adds a declared v2 content identity while retaining the legacy bare-hash field and comparison. Values remain redacted unless deliberately revealed.' }),
  outputEntry({ id: 'cli.offline-artifact-verification', schema: OFFLINE_ARTIFACT_VERIFICATION_SCHEMA, currentVersion: OFFLINE_ARTIFACT_VERIFICATION_VERSION, byteBudget: MAX_OFFLINE_ARTIFACT_BYTES, owner: 'cli/artifact-verify.mts', note: 'Current verification output preserves separate structure, integrity, projection, and encrypted-envelope assurance, with minimal declared image derivation in package entries.' }),
  entry({ id: 'cli.signed-evidence-package', kind: 'cli_document', schema: SIGNED_EVIDENCE_PACKAGE_SCHEMA, currentVersion: SIGNED_EVIDENCE_PACKAGE_VERSION, supportedVersions: [SIGNED_EVIDENCE_PACKAGE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_ARTIFACT_BYTES, owner: 'cli/evidence-signing.mts', note: 'The v1.47.4 current writer signs deterministic sorted-json-v2 bytes; embedded artefact assurance stays separate.' }),
  outputEntry({ id: 'cli.evidence-signature-verification', schema: EVIDENCE_SIGNATURE_VERIFICATION_SCHEMA, currentVersion: EVIDENCE_SIGNATURE_VERIFICATION_VERSION, byteBudget: MAX_OFFLINE_ARTIFACT_BYTES, owner: 'cli/evidence-signing.mts', note: 'Version 2 reports cryptographic signature validity separately from embedded artefact assurance, signer identity, and evidence accuracy.' }),
  entry({ id: 'cli.evidence-signer-trust-store', kind: 'cli_document', schema: SIGNER_TRUST_STORE_SCHEMA, currentVersion: SIGNER_TRUST_STORE_VERSION, supportedVersions: [SIGNER_TRUST_STORE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_SIGNER_TRUST_STORE_BYTES, owner: 'cli/signer-trust.mts', note: 'Explicitly selected local public-key fingerprint policy; rotation references and labels cannot confer trust.' }),
  outputEntry({ id: 'cli.evidence-signer-trust-report', schema: SIGNER_TRUST_REPORT_SCHEMA, currentVersion: SIGNER_TRUST_REPORT_VERSION, byteBudget: MAX_SIGNER_TRUST_STORE_BYTES, owner: 'cli/signer-trust.mts', note: 'Current fingerprint policy and the selected entry remain separate from cryptographic verification, embedded artefact assurance and factual truth. No other entries or file paths are emitted.' }),
  entry({ id: 'cli.local-mmdb-query-input', kind: 'cli_document', schema: LOCAL_MMDB_QUERY_SCHEMA, currentVersion: LOCAL_MMDB_QUERY_VERSION, supportedVersions: [1, 2], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/local-mmdb-review.mts', note: 'Version 2 requires a justified database-age policy and explicit review time; version 1 preserves historical unassessed output. The database and address are not transmitted.' }),
  outputEntry({ id: 'cli.local-mmdb-review', schema: LOCAL_MMDB_REVIEW_SCHEMA, currentVersion: LOCAL_MMDB_REVIEW_VERSION, byteBudget: MAX_LOCAL_MMDB_REVIEW_BYTES, owner: 'cli/local-mmdb-review.mts', note: 'Bounded current MMDB result nested inside the unchanged offline-review envelope. It records exact-byte digest, intrinsic metadata and policy admission without paths or raw database records.' }),
  entry({ id: 'cli.rdap-search-input', kind: 'cli_document', schema: RDAP_SEARCH_INPUT_SCHEMA, currentVersion: OFFLINE_EVIDENCE_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/offline-evidence-review.mts', note: 'Offline RDAP search help, request plan and optional retained response inspection input.' }),
  entry({ id: 'cli.dnssec-evidence-input', kind: 'cli_document', schema: DNSSEC_EVIDENCE_INPUT_SCHEMA, currentVersion: OFFLINE_EVIDENCE_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/offline-evidence-review.mts', note: 'Offline source-qualified DNSSEC evidence input; it does not perform validation requests.' }),
  entry({ id: 'cli.tlsa-evidence-input', kind: 'cli_document', schema: TLSA_EVIDENCE_INPUT_SCHEMA, currentVersion: OFFLINE_EVIDENCE_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/offline-evidence-review.mts', note: 'Offline TLSA and certificate-material review input; unsupported or incomplete chains remain explicit.' }),
  entry({ id: 'cli.rpki-route-input', kind: 'cli_document', schema: RPKI_ROUTE_INPUT_SCHEMA, currentVersion: OFFLINE_EVIDENCE_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/offline-evidence-review.mts', note: 'Offline route-origin and analyst-supplied authorisation evidence input.' }),
  entry({ id: 'cli.cryptographic-assurance-input', kind: 'cli_document', schema: CRYPTOGRAPHIC_ASSURANCE_INPUT_SCHEMA, currentVersion: CRYPTOGRAPHIC_ASSURANCE_INPUT_VERSION, supportedVersions: [CRYPTOGRAPHIC_ASSURANCE_INPUT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'lib/cryptographic-assurance.mts', note: 'Exact public version 1 source-qualified DNSSEC, route-origin, and DANE or TLSA input remains accepted with independently attributed evidence families.' }),
  entry({ id: 'cli.dnssec-trust-anchor-input', kind: 'cli_document', schema: DNSSEC_TRUST_ANCHOR_SCHEMA, currentVersion: DNSSEC_TRUST_ANCHOR_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_DNSSEC_TRUST_ANCHOR_BYTES, owner: 'lib/dnssec-chain-validation.mts', note: 'Analyst-supplied bounded trust anchor used only by an explicitly authorised isolated validation action.' }),
  entry({ id: 'cli.mail-transport-input', kind: 'cli_document', schema: MAIL_TRANSPORT_INPUT_SCHEMA, currentVersion: MAIL_TRANSPORT_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_MAIL_TRANSPORT_INPUT_BYTES, owner: 'lib/smtp-transport-review.mts', note: 'Bounded analyst-selected MX and supplied policy-context input; its version is independent from output evolution and it cannot select more than three endpoints.' }),
  entry({ id: 'cli.local-geoip-query-input', kind: 'cli_document', schema: LOCAL_GEOIP_QUERY_SCHEMA, currentVersion: OFFLINE_EVIDENCE_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/offline-evidence-review.mts', note: 'Offline query against an analyst-supplied bounded local GeoIP evidence document.' }),
  entry({ id: 'cli.encrypted-dns-plan-input', kind: 'cli_document', schema: ENCRYPTED_DNS_PLAN_INPUT_SCHEMA, currentVersion: OFFLINE_EVIDENCE_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/offline-evidence-review.mts', note: 'Request-free encrypted-DNS adapter and query-plan input; it does not send a DNS request.' }),
  outputEntry({ id: 'cli.bulk', schema: CLI_BULK_SCHEMA, currentVersion: CLI_BULK_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'Bounded current Bulk result document with compact DNS and passive-mail summaries, nullable per-item observation time, and collection origin.' }),
  outputEntry({ id: 'cli.bulk-item', schema: CLI_BULK_ITEM_SCHEMA, currentVersion: CLI_BULK_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'One bounded current Bulk JSONL or document item with nullable observation time and explicit collection origin.' }),
  entry({ id: 'cli.bulk-checkpoint', kind: 'cli_document', schema: CLI_BULK_CHECKPOINT_SCHEMA, currentVersion: CLI_BULK_CHECKPOINT_VERSION, supportedVersions: [CLI_BULK_CHECKPOINT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'normalized_rewrite', byteBudget: MAX_BULK_CHECKPOINT_BYTES, owner: 'cli/bulk-checkpoint.mts', note: 'Private local compact Bulk checkpoint tied to the exact ordered input digest and scan mode with nullable per-item observation time.' }),
  outputEntry({ id: 'cli.progress-event', schema: CLI_PROGRESS_EVENT_SCHEMA, currentVersion: CLI_PROGRESS_EVENT_VERSION, byteBudget: null, owner: 'cli/progress-events.mts', note: 'Target-free JSONL lifecycle event emitted on standard error only when explicitly requested.' }),
  outputEntry({ id: 'cli.lookup-diff', schema: CLI_LOOKUP_DIFF_SCHEMA, currentVersion: CLI_LOOKUP_DIFF_VERSION, byteBudget: MAX_SAVED_LOOKUP_INPUT_BYTES, owner: 'cli/lookup-diff.mts', note: 'Offline comparison of two supported bounded saved Lookup documents.' }),
  outputEntry({ id: 'cli.lookup-evidence-diff', schema: CLI_LOOKUP_EVIDENCE_DIFF_SCHEMA, currentVersion: CLI_LOOKUP_EVIDENCE_DIFF_VERSION, byteBudget: null, owner: 'cli/lookup-evidence-diff.mts', note: 'Offline comparison of two Lookup evidence exports for one target, using the browser replay validation and difference classes.' }),
  outputEntry({ id: 'cli.case-compare', schema: CLI_CASE_COMPARE_SCHEMA, currentVersion: CLI_CASE_COMPARE_VERSION, byteBudget: null, owner: 'cli/case-compare.mts', note: 'Offline comparison of two exports of one Case or two response packets, grouped by claims and evidence, recipient and disclosure scope, and issuance. The second receipt result is included only with an explicitly supplied second digest. Compared values are opt-in.' }),
  outputEntry({ id: 'cli.lookup-evidence-view', schema: CLI_LOOKUP_EVIDENCE_VIEW_SCHEMA, currentVersion: CLI_LOOKUP_EVIDENCE_VIEW_VERSION, byteBudget: null, owner: 'cli/lookup-evidence-replay.mts', note: 'Offline reading of one Lookup evidence export, using the browser replay validation and summary.' }),
  outputEntry({ id: 'cli.lookup-reconciliation', schema: CLI_LOOKUP_RECONCILIATION_SCHEMA, currentVersion: CLI_LOOKUP_RECONCILIATION_VERSION, byteBudget: MAX_LOOKUP_RECONCILIATION_INPUT_BYTES, owner: 'cli/lookup-reconcile.mts', note: 'Offline reconciliation of two to five same-domain saved observations; labels remain analyst context rather than proof of independent collection.' }),
  outputEntry({ id: 'cli.registry-doctor', schema: REGISTRY_DOCTOR_SCHEMA, currentVersion: REGISTRY_DOCTOR_VERSION, byteBudget: MAX_SAVED_LOOKUP_INPUT_BYTES, owner: 'cli/registry-doctor.mts', note: 'Current output propagates bounded RDAP publication-family truncation and withholds absence or consistency conclusions that omitted values could change.' }),
  outputEntry({ id: 'cli.sharing-review', schema: SHARING_REVIEW_SCHEMA, currentVersion: SHARING_REVIEW_VERSION, byteBudget: MAX_SHARING_REVIEW_BYTES, owner: 'cli/sharing-review.mts', note: 'Version 2 withholds ready status for projection-only or structure-only assurance; output remains redacted and does not grant recipient authorisation.' }),
  entry({ id: 'cli.lookalike-calibration-input', kind: 'cli_document', schema: LOOKALIKE_CALIBRATION_INPUT_SCHEMA, currentVersion: LOOKALIKE_CALIBRATION_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_LOOKALIKE_CALIBRATION_BYTES, owner: 'packages/investigation/lookalike-calibration.mts', note: 'Reviewed local candidate dispositions used only for target-free mutation-family yield diagnostics.' }),
  outputEntry({ id: 'cli.lookalike-calibration', schema: LOOKALIKE_CALIBRATION_SCHEMA, currentVersion: LOOKALIKE_CALIBRATION_VERSION, byteBudget: null, owner: 'packages/investigation/lookalike-calibration.mts', note: 'Target-free review-yield report that retains no candidate identifiers, domains, notes, or evidence values.' }),
  entry({ id: 'cli.domain-assurance-input', kind: 'cli_document', schema: DOMAIN_ASSURANCE_INPUT_SCHEMA, currentVersion: DOMAIN_ASSURANCE_VERSION, supportedVersions: [DOMAIN_ASSURANCE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_ASSURANCE_INPUT_BYTES, owner: 'lib/domain-assurance.mts', note: 'Bounded current analyst-authored planned-change, recovery-dependency, or retirement input; it performs no credentials or provider changes.' }),
  outputEntry({ id: 'cli.domain-assurance', schema: DOMAIN_ASSURANCE_SCHEMA, currentVersion: DOMAIN_ASSURANCE_VERSION, byteBudget: null, owner: 'lib/domain-assurance.mts', note: 'Current offline assurance review retains explicit unknown and incomplete states and performs no collection or configuration change.' }),
  entry({ id: 'cli.zone-intent-input', kind: 'cli_document', schema: ZONE_INTENT_INPUT_SCHEMA, currentVersion: ZONE_INTENT_REVIEW_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_ZONE_TEXT_BYTES, owner: 'lib/zone-intent-review.mts', note: 'Bounded BIND-subset or normalised-record intent input. Unsupported syntax is rejected and TXT values are reduced to digests.' }),
  outputEntry({ id: 'cli.zone-intent-review', schema: ZONE_INTENT_REVIEW_SCHEMA, currentVersion: ZONE_INTENT_REVIEW_VERSION, byteBudget: null, owner: 'lib/zone-intent-review.mts', note: 'Offline desired-versus-observed DNS comparison with explicit partial and unsupported states; never applies a DNS change.' }),
  entry({ id: 'cli.domain-portfolio-input', kind: 'cli_document', schema: DOMAIN_PORTFOLIO_INPUT_SCHEMA, currentVersion: DOMAIN_PORTFOLIO_REVIEW_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: null, owner: 'lib/domain-portfolio-review.mts', note: 'Bounded analyst-supplied portfolio assertions without credentials, contact details, or provider requests.' }),
  outputEntry({ id: 'cli.domain-portfolio-review', schema: DOMAIN_PORTFOLIO_REVIEW_SCHEMA, currentVersion: DOMAIN_PORTFOLIO_REVIEW_VERSION, byteBudget: null, owner: 'lib/domain-portfolio-review.mts', note: 'Offline concentration, renewal, and recovery-dependency review that preserves analyst-authored provenance.' }),
  entry({ id: 'cli.domain-change-input', kind: 'cli_document', schema: DOMAIN_CHANGE_INPUT_SCHEMA, currentVersion: DOMAIN_CHANGE_INPUT_VERSION, supportedVersions: SUPPORTED_DOMAIN_CHANGE_INPUT_VERSIONS, acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only', byteBudget: null, owner: 'lib/domain-change-review.mts', note: 'Bounded analyst-supplied authority, resolver, ACME, certificate, service, and HSTS observations. Version 2 declares queried owner/type outcomes; version 1 establishes coverage only for supplied records. TXT values are reduced to digests.' }),
  outputEntry({ id: 'cli.domain-change-review', schema: DOMAIN_CHANGE_REVIEW_SCHEMA, currentVersion: DOMAIN_CHANGE_REVIEW_VERSION, byteBudget: null, owner: 'lib/domain-change-review.mts', note: 'Offline DNS change gate with source timestamps retained independently of generation time, including empty or unavailable snapshots and certificate evidence.' }),
  entry({ id: 'cli.domain-change-packet-input', kind: 'cli_document', schema: DOMAIN_CHANGE_PACKET_INPUT_SCHEMA, currentVersion: DOMAIN_CHANGE_PACKET_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_DOMAIN_CHANGE_PACKET_INPUT_BYTES, owner: 'lib/domain-change-packet.mts', note: 'Bounded version-1 analyst-supplied pre-change, post-change, and planned-change assurance inputs used without new collection.' }),
  entry({ id: 'cli.domain-change-packet', kind: 'cli_document', schema: DOMAIN_CHANGE_PACKET_SCHEMA, currentVersion: DOMAIN_CHANGE_PACKET_VERSION, supportedVersions: SUPPORTED_DOMAIN_CHANGE_PACKET_VERSIONS, acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only', byteBudget: null, owner: 'lib/domain-change-packet.mts', note: 'Version 4 retains explicit query coverage and does not infer record removal from missing types. Versions 2 and 3 remain independently verifiable under their original contracts; sorted-json-v2 integrity does not authenticate observations.' }),
  entry({ id: 'cli.dns-convergence-input', kind: 'cli_document', schema: DNS_CONVERGENCE_INPUT_SCHEMA, currentVersion: DNS_CONVERGENCE_INPUT_VERSION, supportedVersions: SUPPORTED_DNS_CONVERGENCE_INPUT_VERSIONS, acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'lib/dns-convergence-review.mts', note: 'Bounded analyst-supplied expected DNS state and observer snapshots. Version 2 declares query outcomes; version 1 cannot establish empty answers for omitted record types.' }),
  outputEntry({ id: 'cli.dns-convergence-review', schema: DNS_CONVERGENCE_REVIEW_SCHEMA, currentVersion: DNS_CONVERGENCE_REVIEW_VERSION, byteBudget: null, owner: 'lib/dns-convergence-review.mts', note: 'Offline resolver-convergence matrix that separates agreement, divergence, incompleteness, and unavailable observations.' }),
  entry({ id: 'cli.trust-store-comparison-input', kind: 'cli_document', schema: TRUST_STORE_COMPARISON_INPUT_SCHEMA, currentVersion: TRUST_STORE_COMPARISON_REVIEW_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'lib/trust-store-comparison.mts', note: 'Bounded analyst-supplied certificate-chain digests and separately attributed trust-store snapshots; certificate bytes and local store contents are excluded.' }),
  outputEntry({ id: 'cli.trust-store-comparison-review', schema: TRUST_STORE_COMPARISON_REVIEW_SCHEMA, currentVersion: TRUST_STORE_COMPARISON_REVIEW_VERSION, byteBudget: null, owner: 'lib/trust-store-comparison.mts', note: 'Offline exact-fingerprint intersection review; it does not perform certificate path validation or establish browser trust.' }),
  entry({ id: 'cli.nameserver-preflight-input', kind: 'cli_document', schema: NAMESERVER_PREFLIGHT_INPUT_SCHEMA, currentVersion: NAMESERVER_PREFLIGHT_INPUT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: null, owner: 'lib/nameserver-preflight-review.mts', note: 'Bounded intended nameserver set and separately attributed direct-service observations; performs no collection or registry change.' }),
  outputEntry({ id: 'cli.nameserver-preflight-review', schema: NAMESERVER_PREFLIGHT_REVIEW_SCHEMA, currentVersion: NAMESERVER_PREFLIGHT_REVIEW_VERSION, byteBudget: null, owner: 'lib/nameserver-preflight-review.mts', note: 'Offline undelegated nameserver readiness gate covering authority, served NS set, SOA, public address and in-bailiwick glue evidence. Version 2 adds shared parent names and supplied addresses with their coverage, outside the gate.' }),
  outputEntry({ id: 'cli.investigation-plan', schema: CLI_INVESTIGATION_PLAN_SCHEMA, currentVersion: CLI_INVESTIGATION_PLAN_VERSION, byteBudget: null, owner: 'cli/investigation-plan.mts', note: 'Plan-only fixed recipes composed from existing bounded commands; no step, placeholder, script, file, request, case change, or submission is executed.' }),
  outputEntry({ id: 'cli.investigation-preview', schema: CLI_INVESTIGATION_PREVIEW_SCHEMA, currentVersion: CLI_INVESTIGATION_PREVIEW_VERSION, byteBudget: MAX_INVESTIGATION_RUN_BYTES, owner: 'packages/contracts/investigation-run.mts', note: 'Offline projection of validated retained outputs, pending inputs, retryable failures and per-invocation approvals. Not a resumable checkpoint; no step or file write is performed.' }),
  outputEntry({ id: 'cli.workflow-recipe-catalogue', schema: CLI_WORKFLOW_RECIPE_CATALOGUE_SCHEMA, currentVersion: CLI_WORKFLOW_RECIPE_CATALOGUE_VERSION, byteBudget: null, owner: 'cli/investigation-plan.mts', note: 'Request-free installed recipe metadata for list and explanation output; it reads no evidence and executes no step or placeholder.' }),
  entry({ id: 'cli.investigation-run', kind: 'cli_document', schema: CLI_INVESTIGATION_RUN_SCHEMA, currentVersion: CLI_INVESTIGATION_RUN_VERSION, supportedVersions: SUPPORTED_CLI_INVESTIGATION_RUN_VERSIONS, acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'normalized_rewrite', byteBudget: MAX_INVESTIGATION_RUN_BYTES, owner: 'packages/contracts/investigation-run.mts', note: 'Version 3 retains incomplete observations without recollection, exact output identities and explicit compatible input bindings. Versions 1 and 2 remain readable; bounded selections bind to remaining placeholders and network work requires per-run approval.' }),
  outputEntry({ id: 'cli.collection-preflight', schema: CLI_COLLECTION_PREFLIGHT_SCHEMA, currentVersion: CLI_COLLECTION_PREFLIGHT_VERSION, byteBudget: null, owner: 'cli/collection-preflight.mts', note: 'Offline bounded collection-family and disclosure preview that makes no request.' }),
  entry({ id: 'cli.config', kind: 'cli_document', schema: CLI_CONFIG_SCHEMA, currentVersion: CLI_CONFIG_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_CLI_CONFIG_BYTES, owner: 'cli/config-profile.mts', note: 'Strict local safe-default profiles; targets, deep mode, output paths, network approvals, failure policies and arbitrary arguments are refused.' }),
  outputEntry({ id: 'cli.interchange-fidelity-report', schema: INTERCHANGE_FIDELITY_REPORT_SCHEMA, currentVersion: INTERCHANGE_FIDELITY_REPORT_VERSION, byteBudget: MAX_INTERCHANGE_REPORT_BYTES, owner: 'cli/interchange-report.mts', note: 'Version 2 enforces the runtime registry assurance requirement before reporting fidelity; output remains metadata-only and excludes evidence values and unknown schema text.' }),
  outputEntry({ id: 'cli.lookup-brief', schema: CLI_LOOKUP_BRIEF_SCHEMA, currentVersion: CLI_LOOKUP_BRIEF_VERSION, byteBudget: MAX_SAVED_LOOKUP_INPUT_BYTES, owner: 'cli/lookup-brief.mts', note: 'Current offline source-attributed handoff with structured actions and expected outcomes.' }),
  entry({ id: 'cli.registry-cohort', kind: 'cli_document', schema: REGISTRY_COHORT_SCHEMA, currentVersion: REGISTRY_COHORT_VERSION, supportedVersions: [REGISTRY_COHORT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'not_applicable', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_REGISTRY_COHORT_INPUT_BYTES, owner: 'cli/registry-cohort.mts', note: 'Current bounded target-free cohort timelines do not treat overlapping samples as independent.' }),
  outputEntry({ id: 'cli.ct-search', schema: CLI_CT_SEARCH_SCHEMA, currentVersion: CLI_CT_SEARCH_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'Certificate log search output.' }),
  outputEntry({ id: 'cli.discover', schema: CLI_DISCOVER_SCHEMA, currentVersion: CLI_DISCOVER_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'Current candidate discovery document.' }),
  outputEntry({ id: 'cli.discover-item', schema: CLI_DISCOVER_ITEM_SCHEMA, currentVersion: CLI_DISCOVER_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'One current candidate discovery JSONL item.' }),
  outputEntry({ id: 'cli.discovery-scan', schema: CLI_DISCOVERY_SCAN_SCHEMA, currentVersion: CLI_DISCOVERY_SCAN_VERSION, byteBudget: null, owner: 'cli/discovery-scan.mts', note: 'Bounded supervised candidate scan output with separately attributed collection states and analyst review lanes.' }),
  outputEntry({ id: 'cli.discovery-scan-item', schema: CLI_DISCOVERY_SCAN_ITEM_SCHEMA, currentVersion: CLI_DISCOVERY_SCAN_VERSION, byteBudget: null, owner: 'cli/discovery-scan.mts', note: 'One bounded supervised candidate scan JSONL item.' }),
  entry({ id: 'cli.discovery-snapshot', kind: 'cli_document', schema: CLI_DISCOVERY_SNAPSHOT_SCHEMA, currentVersion: CLI_DISCOVERY_SNAPSHOT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'normalized_rewrite', byteBudget: MAX_DISCOVERY_SNAPSHOT_BYTES, owner: 'cli/discovery-snapshot.mts', note: 'Private local generated-candidate baseline tied to the exact normalised discovery configuration and dictionary digest.' }),
  entry({ id: 'cli.discovery-observation-snapshot', kind: 'cli_document', schema: CLI_DISCOVERY_OBSERVATION_SCHEMA, currentVersion: CLI_DISCOVERY_OBSERVATION_VERSION, supportedVersions: [CLI_DISCOVERY_OBSERVATION_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'normalized_rewrite', byteBudget: MAX_DISCOVERY_OBSERVATION_BYTES, owner: 'cli/discovery-observation-snapshot.mts', note: 'Private current local registration and DNS baseline with component-specific observation times.' }),
  entry({ id: 'cli.ct-event-batch', kind: 'cli_document', schema: CT_EVENT_BATCH_SCHEMA, currentVersion: CT_EVENT_BATCH_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_CT_EVENT_INPUT_BYTES, owner: 'cli/ct-event-intake.mts', note: 'Local source-qualified certificate-event intake that emits browser-compatible external findings without contacting a log or retaining certificate bytes.' }),
  entry({ id: 'cli.investigation-manifest', kind: 'cli_document', schema: INVESTIGATION_MANIFEST_SCHEMA, currentVersion: INVESTIGATION_MANIFEST_VERSION, supportedVersions: [...SUPPORTED_INVESTIGATION_MANIFEST_VERSIONS], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only', byteBudget: MAX_INVESTIGATION_MANIFEST_DOCUMENT_BYTES, owner: 'packages/investigation/investigation-manifest.mts', note: 'The path-free manifest identifies JSON and opaque files, declared sources, local packaging events and minimal image derivation. Exact v2 and v3 manifests remain readable. Digests do not establish transformation, signature trust, trusted time or evidence truth.' }),
  entry({ id: 'cli.external-observation-mapping', kind: 'cli_document', schema: EXTERNAL_OBSERVATION_MAPPING_SCHEMA, currentVersion: EXTERNAL_OBSERVATION_MAPPING_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_EXTERNAL_OBSERVATION_MAPPING_BYTES, owner: 'cli/external-observation-mapping.mts', note: 'Strict analyst-authored mapping of bounded dotted fields into source-qualified browser-compatible findings; arbitrary code and prototype paths are refused.' }),
  outputEntry({ id: 'cli.open-asset-model-bridge', schema: OPEN_ASSET_MODEL_BRIDGE_SCHEMA, currentVersion: OPEN_ASSET_MODEL_BRIDGE_VERSION, byteBudget: null, owner: 'cli/open-asset-model-bridge.mts', note: 'Loss-aware local projection of strict external findings into a bounded open asset graph while preserving source, time, completeness, and limitations.' }),
  entry({ id: 'cli.source-reliability-report', kind: 'cli_document', schema: SOURCE_RELIABILITY_REPORT_SCHEMA, currentVersion: SOURCE_RELIABILITY_REPORT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_SOURCE_RELIABILITY_INPUT_BYTES, owner: 'cli/source-reliability.mts', note: 'Target-free local aggregation of source states, durations, truncation, and rate limits; reports retain no domains, queries, or raw response data.' }),
  outputEntry({ id: 'cli.offline-evidence-review', schema: OFFLINE_EVIDENCE_REVIEW_SCHEMA, currentVersion: OFFLINE_EVIDENCE_REVIEW_VERSION, byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'cli/offline-evidence-review.mts', note: 'Local wrapper for supported versioned evidence-review inputs; it performs no refresh, transmission, provider request, or configuration change.' }),
  outputEntry({ id: 'cli.cryptographic-assurance-review', schema: CRYPTOGRAPHIC_ASSURANCE_SCHEMA, currentVersion: CRYPTOGRAPHIC_ASSURANCE_REVIEW_VERSION, byteBudget: null, owner: 'lib/cryptographic-assurance.mts', note: 'Version 2 emits three independently attributed assurance cards with conservative supplied-row state vocabulary and no combined state, scalar score, or cross-family inference.' }),
  outputEntry({ id: 'cli.dnssec-chain-validation', schema: DNSSEC_CHAIN_SCHEMA, currentVersion: DNSSEC_CHAIN_VERSION, byteBudget: null, owner: 'lib/dnssec-chain-validation.mts', note: 'Isolated authorised DNSSEC chain report with distinct validation and transport states and no retained raw DNS or key material.' }),
  outputEntry({ id: 'cli.resolver-comparison', schema: RESOLVER_COMPARISON_SCHEMA, currentVersion: RESOLVER_COMPARISON_VERSION, byteBudget: RESOLVER_COMPARISON_BYTES, owner: 'packages/evidence/resolver-comparison.mts', note: 'Explicit two-resolver A/AAAA comparison with separately attributed exact-question outcomes, per-resolver followed alias chains, incomplete evidence and canonical convergence states.' }),
  outputEntry({ id: 'cli.web-archive-history', schema: WEB_ARCHIVE_HISTORY_SCHEMA, currentVersion: WEB_ARCHIVE_HISTORY_VERSION, byteBudget: WEB_ARCHIVE_HISTORY_BYTES, owner: 'packages/evidence/web-archive-history.mts', note: 'Explicit earliest and latest homepage capture times from the Internet Archive, with per-query outcomes; no archived page content.' }),
  outputEntry({ id: 'cli.prior-registration', schema: CLI_PRIOR_REGISTRATION_SCHEMA, currentVersion: CLI_PRIOR_REGISTRATION_VERSION, byteBudget: null, owner: 'cli/prior-registration.mts', note: 'Offline comparison of a registration creation date with earlier certificate-log and web archive observations of the same domain.' }),
  entry({ id: 'cli.bimi-certificate-input', kind: 'cli_document', schema: BIMI_CERTIFICATE_INPUT_SCHEMA, currentVersion: BIMI_CERTIFICATE_VERSION, supportedVersions: [BIMI_CERTIFICATE_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_BIMI_INPUT_BYTES, owner: 'packages/contracts/bimi-certificate.mts', note: 'Selected local certificate, explicit CA anchors and optional SVG; no ambient trust or network resource resolution.' }),
  outputEntry({ id: 'cli.bimi-certificate-review', schema: BIMI_CERTIFICATE_REVIEW_SCHEMA, currentVersion: BIMI_CERTIFICATE_VERSION, byteBudget: MAX_BIMI_INPUT_BYTES, owner: 'packages/contracts/bimi-certificate.mts', note: 'Independent offline certificate-path, purpose, hostname, embedded-logo and bounded core SVG checks; no original material, revocation, trademark or mailbox-acceptance claim.' }),
  entry({ id: 'cli.ct-inclusion-input', kind: 'cli_document', schema: CT_INCLUSION_INPUT_SCHEMA, currentVersion: CT_INCLUSION_VERSION, supportedVersions: [CT_INCLUSION_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_CT_INCLUSION_BYTES, owner: 'packages/contracts/ct-inclusion-proof.mts', note: 'Explicit RFC 6962 v1 leaf, audit path, signed tree head and selected log key; no log retrieval or ambient trust.' }),
  outputEntry({ id: 'cli.ct-inclusion-review', schema: CT_INCLUSION_REVIEW_SCHEMA, currentVersion: CT_INCLUSION_VERSION, byteBudget: MAX_CT_INCLUSION_BYTES, owner: 'packages/contracts/ct-inclusion-proof.mts', note: 'Separate inclusion, selected-key identity, signed-tree-head signature and chronology checks; no original certificate, deployment or control claim.' }),
  entry({ id: 'cli.timestamp-token-input', kind: 'cli_document', schema: TIMESTAMP_TOKEN_INPUT_SCHEMA, currentVersion: TIMESTAMP_TOKEN_VERSION, supportedVersions: [TIMESTAMP_TOKEN_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_TIMESTAMP_INPUT_BYTES, owner: 'packages/contracts/timestamp-token.mts', note: 'Selected non-empty artefact bytes, RFC 3161 CMS token, expected policy, explicit CA anchors and optional nonce/CRLs; no authority request.' }),
  outputEntry({ id: 'cli.timestamp-token-review', schema: TIMESTAMP_TOKEN_REVIEW_SCHEMA, currentVersion: TIMESTAMP_TOKEN_VERSION, byteBudget: MAX_TIMESTAMP_INPUT_BYTES, owner: 'packages/contracts/timestamp-token.mts', note: 'Separate imprint, CMS signature, ESSCertIDv2 binding, time, purpose, selected path and supplied-CRL results. Missing revocation remains incomplete; no legal-grade or ambient-trust claim.' }),
  entry({ id: 'cli.monitoring-plan-input', kind: 'cli_document', schema: MONITORING_PLAN_INPUT_SCHEMA, currentVersion: MONITORING_PLAN_VERSION, supportedVersions: MONITORING_PLAN_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'packages/contracts/monitoring-plan.mts', note: 'Version 1 retains global purpose/cadence; version 2 adds explicit per-domain policies and a daily local attempt quota. Preview grants no collection or scheduling authority.' }),
  entry({ id: 'cli.local-monitor-state', kind: 'cli_document', schema: LOCAL_MONITOR_STATE_SCHEMA, currentVersion: LOCAL_MONITOR_STATE_VERSION, supportedVersions: LOCAL_MONITOR_STATE_SUPPORTED_VERSIONS, acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'optimistic_replace', byteBudget: MAX_LOCAL_MONITOR_STATE_BYTES, owner: 'cli/local-monitor.mts', note: 'Private file binding the configuration digest, daily attempts and the scheduled-monitor state of the same version. Version 2 adds changes awaiting review and one review marker per domain. Locked atomic checkpoints precede collection; no hosted activation.' }),
  outputEntry({ id: 'cli.monitor-review', schema: LOCAL_MONITOR_REVIEW_SCHEMA, currentVersion: LOCAL_MONITOR_REVIEW_VERSION, byteBudget: null, owner: 'packages/contracts/monitoring-plan.mts', note: 'Offline view of changes awaiting review in one local monitor state, with a code that covers exactly the changes shown. No request, score or verdict.' }),
  outputEntry({ id: 'cli.monitoring-plan', schema: MONITORING_PLAN_SCHEMA, currentVersion: MONITORING_PLAN_VERSION, byteBudget: null, owner: 'packages/contracts/monitoring-plan.mts', note: 'Deduplicated planned Lookup workload with priority separate from cadence and unknown request/storage/cost estimates.' }),
  outputEntry({ id: 'cli.monitor-tick-preview', schema: LOCAL_MONITOR_TICK_PREVIEW_SCHEMA, currentVersion: LOCAL_MONITOR_TICK_PREVIEW_VERSION, byteBudget: null, owner: 'packages/contracts/monitoring-plan.mts', note: 'Explicit offline projection of initial dispatch, group holds and available quota from one validated local state snapshot. No targets, lease tokens, or retained evidence are printed.' }),
  entry({ id: 'cli.selected-service-context-input', kind: 'cli_document', schema: SELECTED_SERVICE_CONTEXT_INPUT_SCHEMA, currentVersion: SELECTED_SERVICE_CONTEXT_VERSION, supportedVersions: [SELECTED_SERVICE_CONTEXT_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_OFFLINE_EVIDENCE_INPUT_BYTES, owner: 'packages/contracts/selected-service-context.mts', note: 'Selected bounded warning-list text, declared provenance and explicit host/IP targets; no data acquisition, persistence or evidence suppression.' }),
  outputEntry({ id: 'cli.selected-service-context', schema: SELECTED_SERVICE_CONTEXT_SCHEMA, currentVersion: SELECTED_SERVICE_CONTEXT_VERSION, byteBudget: MAX_SELECTED_SERVICE_LIST_BYTES, owner: 'packages/contracts/selected-service-context.mts', note: 'Exact CIDR and DNS-boundary hostname context with original-list digest, declared provenance and independent source freshness; never a safety verdict or Risk input.' }),
  outputEntry({ id: 'cli.mail-transport-review', schema: MAIL_TRANSPORT_REVIEW_SCHEMA, currentVersion: MAIL_TRANSPORT_REVIEW_VERSION, byteBudget: null, owner: 'lib/smtp-transport-review.mts', note: 'Isolated authorised SMTP, STARTTLS, PKIX, DNSSEC and DANE review retaining distinct selected, public-revalidated, connected and address-authentication provenance; only confirmed connections form address relationship leads.' }),
  outputEntry({ id: 'cli.posture', schema: CLI_POSTURE_SCHEMA, currentVersion: CLI_POSTURE_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'Owned-domain posture output.' }),
  outputEntry({ id: 'cli.http', schema: CLI_HTTP_SCHEMA, currentVersion: CLI_HTTP_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'Current bounded HTTP evidence output includes fixed selected-response delivery metadata and keeps inconclusive activity separate from negative reachability.' }),
  outputEntry({ id: 'cli.tls', schema: CLI_TLS_SCHEMA, currentVersion: CLI_TLS_SCHEMA_VERSION, byteBudget: null, owner: 'cli/formatters/json.mts', note: 'Bounded TLS evidence output.' }),
  outputEntry({ id: 'cli.compare', schema: CLI_COMPARE_SCHEMA, currentVersion: CLI_COMPARE_SCHEMA_VERSION, byteBudget: MAX_SAVED_LOOKUP_INPUT_BYTES, owner: 'cli/formatters/json.mts', note: 'Comparison output reads supported saved Lookup documents through the shared bounded parser.' }),
  outputEntry({ id: 'cli.registry-support', schema: REGISTRY_SUPPORT_SCHEMA, currentVersion: REGISTRY_SUPPORT_SCHEMA_VERSION, byteBudget: null, owner: 'cli/registry-support.mts', note: 'Current catalogue coverage report; optional official lookup links require deliberate browser navigation and do not test live reachability.' }),
  outputEntry({ id: 'cli.registrar-route', schema: REGISTRAR_ROUTE_SCHEMA, currentVersion: REGISTRAR_ROUTE_SCHEMA_VERSION, byteBudget: null, owner: 'cli/registrar-route.mts', note: 'Current offline view of the reviewed registrar reporting-route catalogue; routes past their recheck date are withheld and nothing is fetched.' }),
  outputEntry({ id: 'cli.registry-standards-coverage', schema: REGISTRY_STANDARDS_COVERAGE_SCHEMA, currentVersion: standardsCoverage.version, byteBudget: null, owner: 'cli/registry-support.mts', note: 'Immutable official-source coverage snapshot embedded in registry-support output.' }),
  outputEntry({ id: 'cli.deployment-self-check', schema: DEPLOYMENT_SELF_CHECK_SCHEMA, currentVersion: DEPLOYMENT_SELF_CHECK_VERSION, byteBudget: null, owner: 'tools/deployment-self-check.mts', note: 'Redacted operator-run public-boundary report; response bodies and credentialed posture are excluded.' }),
  outputEntry({ id: 'cli.maintainer-duplication-report', schema: MAINTAINER_DUPLICATION_REPORT_SCHEMA, currentVersion: MAINTAINER_DUPLICATION_REPORT_VERSION, byteBudget: MAX_MAINTAINER_DUPLICATION_REPORT_BYTES, owner: 'tools/maintainer-duplication-report.mts', note: 'Deterministic repository-relative static call graph and exact token-clone inventory for bounded maintained TypeScript sources; generated modules, source text, literals, absolute paths, runtime values, and automatic consolidation are excluded.' }),
  outputEntry({ id: 'cli.registry-drift-audit', schema: REGISTRY_DRIFT_AUDIT_SCHEMA, currentVersion: REGISTRY_DRIFT_AUDIT_VERSION, byteBudget: null, owner: 'tools/registry-drift-audit.mts', note: 'Manual bounded comparison of two fixed official IANA catalogues; no registry query or automatic catalogue rewrite.' }),
  outputEntry({ id: 'cli.rdap-extension-drift-audit', schema: RDAP_EXTENSION_DRIFT_AUDIT_SCHEMA, currentVersion: RDAP_EXTENSION_DRIFT_AUDIT_VERSION, byteBudget: MAX_RDAP_EXTENSION_SOURCE_BYTES, owner: 'tools/rdap-extension-drift-audit.mts', note: 'Offline fixture comparison with an optional manual fetch of one fixed official registry; never enables an extension or reverse search.' }),
  outputEntry({ id: 'cli.specialist-workflow-benchmark', schema: SPECIALIST_WORKFLOW_BENCHMARK_SCHEMA, currentVersion: SPECIALIST_WORKFLOW_BENCHMARK_VERSION, byteBudget: null, owner: 'tools/specialist-workflow-benchmark.mts', note: 'Offline synthetic regression and workflow-contract benchmark; no live target, provider request, or deployment effect.' }),
  outputEntry({ id: 'cli.service-dependency-signature-audit', schema: SERVICE_DEPENDENCY_SIGNATURE_AUDIT_SCHEMA, currentVersion: SERVICE_DEPENDENCY_SIGNATURE_AUDIT_VERSION, byteBudget: null, owner: 'tools/service-dependency-signature-audit.mts', note: 'Offline digest, metadata, collision, and freshness audit for the passive service-dependency signature catalogue.' }),
  entry({ id: 'export.web-capture-dom-digest', kind: 'export', schema: WEB_CAPTURE_DOM_DIGEST_SCHEMA, currentVersion: WEB_CAPTURE_DOM_DIGEST_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_WEB_CAPTURE_DOM_DIGEST_BYTES, owner: 'packages/web-capture/capture.mts', note: 'Local structural and visible-text digests with counts and truncation only; markup and page text are excluded.' }),
  entry({ id: 'cli.capture-navigation-plan', kind: 'cli_document', schema: CAPTURE_NAVIGATION_PLAN_SCHEMA, currentVersion: CAPTURE_NAVIGATION_PLAN_VERSION, supportedVersions: [CAPTURE_NAVIGATION_PLAN_VERSION], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_CAPTURE_NAVIGATION_PLAN_BYTES, owner: 'packages/web-capture/capture.mts', note: 'Explicit local selection of up to four subsequent URLs; all pages share existing total collection bounds. No clicks, form submission or automatic exploration.' }),
  outputEntry({ id: 'cli.web-capture-comparison', schema: WEB_CAPTURE_COMPARISON_SCHEMA, currentVersion: WEB_CAPTURE_COMPARISON_VERSION, byteBudget: null, owner: 'packages/web-capture/compare.mts', note: 'Version 6 adds explicit selected capture identity and sequence completion state, retaining separately attributed limitations. Output only; no historical comparison reader is claimed. Page-title equality and truncated-prefix caveats remain; input paths and DOM or body text are excluded.' }),
  entry({ id: 'derived.capability-manifest', kind: 'derived', schema: CAPABILITY_MANIFEST_SCHEMA, currentVersion: CAPABILITY_MANIFEST_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_CAPABILITY_MANIFEST_BYTES, owner: 'packages/contracts/capability-manifest.mts', note: 'Read-only fixed product boundary metadata; it enables no capability, request, credential, retention, score, or authorisation.' }),
  entry({ id: 'derived.curated-connector-result', kind: 'derived', schema: CURATED_CONNECTOR_RESULT_SCHEMA, currentVersion: CURATED_CONNECTOR_CONTRACT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'none', byteBudget: null, owner: 'lib/threat-intelligence-runtime.mts', note: 'Transient bounded entity and relationship projection; the contract enables no connector, request, credential, storage, score, or availability decision.' }),
  outputEntry({ id: 'cli.dnssec-evidence-review', schema: DNSSEC_EVIDENCE_SCHEMA, currentVersion: DNSSEC_EVIDENCE_VERSION, byteBudget: null, owner: 'lib/dnssec-evidence-validation.mts', note: 'Output-only offline relationship review of bounded analyst-supplied DS, DNSKEY, and RRSIG evidence.' }),
  outputEntry({ id: 'cli.tlsa-evidence-review', schema: TLSA_EVIDENCE_SCHEMA, currentVersion: TLSA_EVIDENCE_VERSION, byteBudget: null, owner: 'lib/tlsa-evidence.mts', note: 'Output-only offline comparison of bounded analyst-supplied TLSA and certificate material with independent DNSSEC and PKIX states.' }),
  outputEntry({ id: 'cli.rpki-route-review', schema: RPKI_EVIDENCE_SCHEMA, currentVersion: RPKI_EVIDENCE_VERSION, byteBudget: null, owner: 'lib/rpki-evidence.mts', note: 'Output-only offline route-origin review over bounded analyst-supplied authorisations.' }),
  outputEntry({ id: 'cli.encrypted-dns-plan', schema: ENCRYPTED_DNS_CONTRACT_SCHEMA, currentVersion: ENCRYPTED_DNS_CONTRACT_VERSION, byteBudget: null, owner: 'lib/encrypted-dns-contract.mts', note: 'Request-free bounded adapter and disclosure plan; it does not enable an encrypted DNS provider or send a query.' }),
  outputEntry({ id: 'cli.rdap-search-workbench', schema: RDAP_SEARCH_WORKBENCH_SCHEMA, currentVersion: RDAP_SEARCH_WORKBENCH_VERSION, byteBudget: null, owner: 'lib/rdap-search-workbench.mts', note: 'One versioned output family for request-free capability help, bounded reverse-search plans, and offline response inspection.' }),
  entry({ id: 'derived.lookup-progress', kind: 'derived', schema: LOOKUP_PROGRESS_SCHEMA, currentVersion: LOOKUP_PROGRESS_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'none', byteBudget: MAX_LOOKUP_PROGRESS_STREAM_BYTES, owner: 'lib/lookup-progress.mts', note: 'Bounded incremental Lookup stream; partial fragments are presentation-only and only the validated final result is persistable.' }),
  entry({ id: 'export.lookup-readable-report', kind: 'export', schema: LOOKUP_READABLE_REPORT_SCHEMA, currentVersion: LOOKUP_READABLE_REPORT_VERSION, supportedVersions: [...SUPPORTED_LOOKUP_READABLE_REPORT_VERSIONS], acceptsUnversionedLegacy: false, futureVersionBehavior: 'not_applicable', migration: 'read_only', writeSemantics: 'read_only', byteBudget: MAX_LOOKUP_READABLE_REPORT_BYTES, owner: 'lib/lookup-readable-report.mts', note: 'Output-only bounded human-readable Lookup report; version 3 is the current producer contract and no historical reader is claimed.' }),
  entry(RDAP_NAMESERVER_SEARCH_COMPATIBILITY),
  entry({ id: 'derived.threat-intelligence-result', kind: 'derived', schema: THREAT_INTELLIGENCE_SCHEMA, currentVersion: THREAT_INTELLIGENCE_CONTRACT_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'none', byteBudget: null, owner: 'packages/analysis/threat-intelligence-types.mts', note: 'Transient provider-attributed result with bounded findings; exact markers are validated before browser projection.' }),
  entry({ id: 'derived.unicode-confusable-projection', kind: 'derived', schema: CONFUSABLE_PROJECTION_SCHEMA, currentVersion: CONFUSABLE_PROJECTION_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'none', byteBudget: null, owner: 'lib/idn-confusable-policy.mts', note: 'Transient bounded Unicode confusable projection generated from a reviewed local data source without target collection.' }),
  entry({ id: 'derived.scheduled-monitor-cycle', kind: 'derived', schema: SCHEDULED_MONITOR_LOG_SCHEMA, currentVersion: SCHEDULED_MONITOR_LOG_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'not_applicable', migration: 'read_only', writeSemantics: 'none', byteBudget: null, owner: 'netlify/functions/scheduled-monitor.mts', note: 'Output-only bounded operational log with optional alert configuration and outcome counts; retained according to the hosting platform log policy.' }),
];

// A report cannot contain more contracts than this writer knows about. Adding
// a contract updates the bound without maintaining a second inventory count.
export const MAX_SCHEMA_COMPATIBILITY_ENTRIES = ENTRIES.length;

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64 || /[\x00-\x1f\x7f]/u.test(value)) {
    throw new TypeError('Schema inventory timestamp must be a bounded ISO date.');
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new TypeError('Schema inventory timestamp must be a bounded ISO date.');
  return new Date(parsed).toISOString();
}

function snapshotDenseArray(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be a bounded ordinary array.`);
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = lengthDescriptor && 'value' in lengthDescriptor ? lengthDescriptor.value : null;
  if (!Number.isSafeInteger(length) || length < minimum || length > maximum) {
    throw new TypeError(`${label} must contain ${minimum}-${maximum} entries.`);
  }
  const keys = Reflect.ownKeys(value);
  const expectedKeys = new Set<PropertyKey>([
    'length',
    ...Array.from({ length }, (_, index) => String(index)),
  ]);
  if (keys.length !== expectedKeys.size || keys.some((key) => !expectedKeys.has(key))) {
    throw new TypeError(`${label} must be a dense ordinary array without custom fields.`);
  }
  const copy: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw new TypeError(`${label} must use ordinary enumerable data entries.`);
    }
    copy.push(descriptor.value);
  }
  return copy;
}

function snapshotExactRecord(
  value: unknown,
  keys: readonly PropertyKey[],
  label: string,
): Map<PropertyKey, unknown> {
  if (value === null || typeof value !== 'object') {
    throw new TypeError(`${label} must be an ordinary exact record.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be an ordinary exact record.`);
  }
  const actualKeys = Reflect.ownKeys(value);
  const keySet = keys === SCHEMA_COMPATIBILITY_ENTRY_KEYS
    ? SCHEMA_COMPATIBILITY_ENTRY_KEY_SET
    : new Set<PropertyKey>(keys);
  if (actualKeys.length !== keys.length || actualKeys.some((key) => !keySet.has(key))) {
    throw new TypeError(`${label} must use its exact registered fields.`);
  }
  const fields = new Map<PropertyKey, unknown>();
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
      throw new TypeError(`${label} must use ordinary enumerable data fields.`);
    }
    fields.set(key, descriptor.value);
  }
  return fields;
}

function snapshotSchemaCompatibilityEntry(value: unknown, index: number): SchemaCompatibilityEntry {
  const fields = snapshotExactRecord(
    value,
    SCHEMA_COMPATIBILITY_ENTRY_KEYS,
    `Schema compatibility entry ${index}`,
  );
  return {
    id: fields.get('id') as string,
    tier: fields.get('tier') as CompatibilityTier,
    kind: fields.get('kind') as ContractKind,
    schema: fields.get('schema') as string | null,
    currentVersion: fields.get('currentVersion') as number,
    supportedVersions: snapshotDenseArray(
      fields.get('supportedVersions'),
      `Schema compatibility entry ${index} supported versions`,
      1,
      MAX_SCHEMA_COMPATIBILITY_VERSIONS,
    ) as number[],
    acceptsUnversionedLegacy: fields.get('acceptsUnversionedLegacy') as boolean,
    futureVersionBehavior: fields.get('futureVersionBehavior') as FutureVersionBehavior,
    migration: fields.get('migration') as MigrationBehavior,
    writeSemantics: fields.get('writeSemantics') as WriteSemantics,
    byteBudget: fields.get('byteBudget') as number | null,
    owner: fields.get('owner') as string,
    note: fields.get('note') as string,
  };
}

function snapshotSchemaCompatibilityEntries(values: unknown): SchemaCompatibilityEntry[] {
  return snapshotDenseArray(
    values,
    'Schema compatibility inventory',
    1,
    MAX_SCHEMA_COMPATIBILITY_ENTRIES,
  ).map(snapshotSchemaCompatibilityEntry);
}

function reconcileSchemaLifecycleRegistryCompatibility(
  values: readonly SchemaCompatibilityEntry[],
): void {
  const entriesById = new Map<string, SchemaCompatibilityEntry[]>();
  for (const value of values) {
    const matches = entriesById.get(value.id) ?? [];
    matches.push(value);
    entriesById.set(value.id, matches);
  }
  for (const family of SCHEMA_LIFECYCLE_REGISTRY) {
    for (const descriptor of family.compatibility) {
      const matches = entriesById.get(descriptor.id) ?? [];
      const actual = matches[0];
      if (matches.length !== 1
        || !actual
        || actual.tier !== descriptor.tier
        || actual.kind !== descriptor.kind
        || actual.schema !== descriptor.schema
        || actual.currentVersion !== descriptor.currentVersion
        || actual.supportedVersions.length !== descriptor.supportedVersions.length
        || actual.supportedVersions.some((version, versionIndex) => version !== descriptor.supportedVersions[versionIndex])
        || actual.acceptsUnversionedLegacy !== descriptor.acceptsUnversionedLegacy
        || actual.futureVersionBehavior !== descriptor.futureVersionBehavior
        || actual.migration !== descriptor.migration
        || actual.writeSemantics !== descriptor.writeSemantics
        || actual.byteBudget !== descriptor.byteBudget
        || actual.owner !== descriptor.owner
        || actual.note !== descriptor.note) {
        throw new Error(`Schema lifecycle compatibility ${descriptor.id} must exactly match the generated inventory row.`);
      }
    }
  }
}

function snapshotAndValidateSchemaCompatibilityEntries(values: unknown): SchemaCompatibilityEntry[] {
  const entries = snapshotSchemaCompatibilityEntries(values);
  const ids = new Set<string>();
  for (const value of entries) {
    if (!/^[a-z0-9][a-z0-9.-]{2,79}$/u.test(value.id) || ids.has(value.id)) {
      throw new Error(`Schema compatibility entry id is invalid or duplicated: ${value.id}`);
    }
    ids.add(value.id);
    validateSchemaCompatibilityDescriptor(value);
  }
  const entriesBySchema = new Map<string, string[]>();
  for (const value of entries) {
    if (value.schema) entriesBySchema.set(value.schema, [...(entriesBySchema.get(value.schema) ?? []), value.id]);
  }
  for (const [schema, allowedIds] of Object.entries(SCHEMA_COMPATIBILITY_PROFILES)) {
    const actualIds = [...(entriesBySchema.get(schema) ?? [])].sort();
    const expectedIds = [...allowedIds].sort();
    if (actualIds.length !== expectedIds.length || actualIds.some((id, index) => id !== expectedIds[index])) {
      throw new Error(`Schema compatibility profiles for ${schema} must use the exact reviewed entry ids.`);
    }
  }
  for (const [schema, entryIds] of entriesBySchema) {
    if (entryIds.length > 1 && !Object.hasOwn(SCHEMA_COMPATIBILITY_PROFILES, schema)) {
      throw new Error(`Schema compatibility identifier has undeclared profiles: ${schema}.`);
    }
  }
  reconcileSchemaLifecycleRegistryCompatibility(entries);
  return entries;
}

function validateSchemaCompatibilityEntries(values: readonly SchemaCompatibilityEntry[]): void {
  snapshotAndValidateSchemaCompatibilityEntries(values);
}

function validateSchemaLifecycleRegistryCompatibility(
  values: readonly SchemaCompatibilityEntry[],
): void {
  const entries = snapshotSchemaCompatibilityEntries(values);
  for (const value of entries) validateSchemaCompatibilityDescriptor(value);
  reconcileSchemaLifecycleRegistryCompatibility(entries);
}

function cloneEntry(value: SchemaCompatibilityEntry): SchemaCompatibilityEntry {
  return { ...value, supportedVersions: [...value.supportedVersions] };
}

export function validateInterchangeSchemaCompatibility(
  entries: readonly SchemaCompatibilityEntry[],
  contracts = INTERCHANGE_ARTIFACT_CONTRACTS,
): void {
  const snapshot = snapshotSchemaCompatibilityEntries(entries);
  for (const value of snapshot) validateSchemaCompatibilityDescriptor(value);
  for (const contract of contracts) {
    if (contract.compatibilityEntryId === null) {
      if (contract.id !== 'legacy_desired_baseline') {
        throw new Error(`Interchange contract ${contract.id} must name a schema compatibility entry.`);
      }
      continue;
    }
    const declared = snapshot.find((item) => item.id === contract.compatibilityEntryId);
    if (
      !declared
      || declared.schema !== contract.schema
      || declared.futureVersionBehavior !== contract.futureVersionBehaviour
      || contract.versions.length !== declared.supportedVersions.length
      || contract.versions.some((version, index) => version !== declared.supportedVersions[index])
    ) {
      throw new Error(`Interchange contract ${contract.id} must exactly match the schema compatibility inventory versions and future-version behaviour.`);
    }
  }
}

function buildSchemaCompatibilityInventory(
  options: { generatedAt?: string } = {},
): SchemaCompatibilityInventory {
  const entries = snapshotAndValidateSchemaCompatibilityEntries(ENTRIES);
  validateInterchangeSchemaCompatibility(entries);
  return {
    schema: SCHEMA_COMPATIBILITY_INVENTORY_SCHEMA,
    version: SCHEMA_COMPATIBILITY_INVENTORY_VERSION,
    generatedAt: timestamp(options.generatedAt || new Date().toISOString()),
    entries: entries.map(cloneEntry),
    limitations: [
      'This report describes checked-in compatibility contracts; it does not inspect browser data, hosted storage, or a deployment.',
      'A listed version is supported only according to the named owner module and the migration behaviour shown here.',
      'Unversioned settings without a structured schema are outside this report unless they have an explicit compatibility reader.',
    ],
  };
}

function markdownCell(value: unknown): string {
  return String(value)
    .replace(/[\x00-\x1f\x7f]+/gu, ' ')
    .replace(/\\/gu, '\\\\')
    .replace(/\|/gu, '\\|')
    .replace(/`/gu, '\\`');
}

function formatByteBudget(value: number | null): string {
  return value === null ? 'Field and collection bounds' : `${value.toLocaleString('en-US')} bytes`;
}

function formatSchemaCompatibilityInventory(inventory: SchemaCompatibilityInventory): string {
  const source = snapshotExactRecord(
    inventory,
    SCHEMA_COMPATIBILITY_INVENTORY_KEYS,
    'Schema compatibility inventory',
  );
  if (source.get('schema') !== SCHEMA_COMPATIBILITY_INVENTORY_SCHEMA
    || source.get('version') !== SCHEMA_COMPATIBILITY_INVENTORY_VERSION) {
    throw new TypeError('Schema compatibility report requires the current inventory contract.');
  }
  const generatedAt = timestamp(source.get('generatedAt'));
  const limitations = snapshotDenseArray(
    source.get('limitations'),
    'Schema compatibility report limitations',
    0,
    MAX_INVENTORY_LIMITATIONS,
  );
  for (const value of limitations) {
    if (typeof value !== 'string'
      || !value
      || value.length > MAX_INVENTORY_LIMITATION_LENGTH
      || /[\x00-\x1f\x7f]/u.test(value)) {
      throw new TypeError('Schema compatibility report limitations are invalid.');
    }
  }
  const entries = snapshotAndValidateSchemaCompatibilityEntries(source.get('entries'));
  const lines = [
    '# WHOISleuth schema compatibility inventory',
    '',
    `Contract: \`${markdownCell(source.get('schema'))}\` v${source.get('version')}`,
    `Generated: ${markdownCell(generatedAt)}`,
    '',
    '| Contract | Tier | Kind | Schema | Current | Supported | Future version | Migration | Write semantics | Serialised bound | Owner |',
    '| --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- | --- |',
  ];
  for (const value of entries) {
    const supported = `${value.supportedVersions.join(', ')}${value.acceptsUnversionedLegacy ? ' plus unversioned legacy' : ''}`;
    lines.push(`| ${markdownCell(value.id)} | ${markdownCell(value.tier)} | ${markdownCell(value.kind)} | ${value.schema ? `\`${markdownCell(value.schema)}\`` : 'No schema string'} | ${value.currentVersion} | ${markdownCell(supported)} | ${markdownCell(value.futureVersionBehavior)} | ${markdownCell(value.migration)} | ${markdownCell(value.writeSemantics)} | ${markdownCell(formatByteBudget(value.byteBudget))} | \`${markdownCell(value.owner)}\` |`);
  }
  lines.push('', '## Contract notes', '');
  for (const value of entries) lines.push(`- **${markdownCell(value.id)}:** ${markdownCell(value.note)}`);
  lines.push('', '## Limitations', '');
  for (const limitation of limitations) lines.push(`- ${markdownCell(limitation)}`);
  return `${lines.join('\n')}\n`;
}

export {
  buildSchemaCompatibilityInventory,
  formatSchemaCompatibilityInventory,
  validateSchemaCompatibilityEntries,
  validateSchemaLifecycleRegistryCompatibility,
};
export type {
  ContractKind,
  FutureVersionBehavior,
  MigrationBehavior,
  WriteSemantics,
  SchemaCompatibilityEntry,
  SchemaCompatibilityInventory,
};
