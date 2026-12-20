import { defineSchemaCompatibility } from './schema-compatibility.mts';

export const EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER = 'packages/contracts/external-observation-interchange-lifecycle.mts';

export const RECON_JSONL_FORMATS = ['dnsx-jsonl', 'httpx-jsonl'] as const;

export const EXTERNAL_OBSERVATION_INTERCHANGE_CONTRACT_OWNER = 'packages/contracts/external-observation-interchange.mts';

export const EXTERNAL_FINDINGS_SCHEMA = 'whoisleuth.external-findings';
export const EXTERNAL_FINDINGS_VERSION = 5;
export const SUPPORTED_EXTERNAL_FINDINGS_VERSIONS = Object.freeze([4, 5] as const);
export const MAX_EXTERNAL_FINDINGS_IMPORT_BYTES = 384 * 1024;
export const MAX_EXTERNAL_FINDINGS = 100;
export const MAX_EXTERNAL_FINDINGS_PER_DOMAIN = 20;
export const MAX_EXTERNAL_FINDING_DOMAINS = 25;
export const MAX_EXTERNAL_FINDING_LIMITATIONS = 8;
export const MAX_EXTERNAL_FINDING_LIMITATION_LENGTH = 240;

export const EXTERNAL_FINDING_ROWS_SCHEMA = 'whoisleuth.external-finding-rows';
export const EXTERNAL_FINDING_ROWS_VERSION = 1;
export const DOMAIN_OBSERVATION_ROWS_SCHEMA = 'whoisleuth.domain-observation-rows';
export const DNS_OBSERVATION_ROWS_SCHEMA = 'whoisleuth.dns-observation-rows';
export const CERTIFICATE_OBSERVATION_ROWS_SCHEMA = 'whoisleuth.certificate-observation-rows';
export const SUPPORTED_OBSERVATION_ROWS_VERSION = 1;
export const MAX_CONVERSION_INPUT_ROWS = MAX_EXTERNAL_FINDINGS * 4;
export const INFRASTRUCTURE_OBSERVATION_SCHEMA = 'whoisleuth.infrastructure-observation';
export const INFRASTRUCTURE_OBSERVATION_VERSION = 1;
export const MAX_INFRASTRUCTURE_OBSERVATION_BYTES = 128 * 1024;
export const MAX_INFRASTRUCTURE_HOSTS = 128;
export const MAX_INFRASTRUCTURE_DNS_ROWS = 512;
export const MAX_INFRASTRUCTURE_CERTIFICATES = 32;
export const MAX_INFRASTRUCTURE_ROLES = 128;
export const MAX_INFRASTRUCTURE_SOURCES = 16;
export const MAX_INFRASTRUCTURE_LIMITATIONS = 12;
export const INFRASTRUCTURE_DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR'] as const;
export const INFRASTRUCTURE_COMPARISON_INPUT_SCHEMA = 'whoisleuth.infrastructure-comparison.input';
export const MAX_INFRASTRUCTURE_COMPARISON_INPUT_BYTES = 2 * MAX_INFRASTRUCTURE_OBSERVATION_BYTES + 1_024;

export const EXTERNAL_OBSERVATION_INTERCHANGE_COMPATIBILITY_FACADES = Object.freeze([
  ['frontend/src/lib/analysis/external-findings-import.ts', 'packages/interchange/external-findings-import.mts'],
  ['frontend/src/lib/analysis/external-findings-converters.ts', 'packages/interchange/external-findings-converters.mts'],
] as const);

export const EXTERNAL_FINDINGS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.external-findings', kind: 'export', schema: EXTERNAL_FINDINGS_SCHEMA,
  currentVersion: EXTERNAL_FINDINGS_VERSION, supportedVersions: SUPPORTED_EXTERNAL_FINDINGS_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'none', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_EXTERNAL_FINDINGS_IMPORT_BYTES, owner: EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER,
  note: 'Strict local findings import. Historical version 4 is preserved exactly; version 5 adds an optional exact source-qualified infrastructure snapshot. No collection is initiated.',
});

export const EXTERNAL_FINDING_ROWS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'import.external-finding-rows', kind: 'export', schema: EXTERNAL_FINDING_ROWS_SCHEMA,
  currentVersion: EXTERNAL_FINDING_ROWS_VERSION, supportedVersions: [EXTERNAL_FINDING_ROWS_VERSION],
  acceptsUnversionedLegacy: true, futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_EXTERNAL_FINDINGS_IMPORT_BYTES, owner: EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER,
  note: 'Bounded fixed-column JSON rows converted through the strict findings parser.',
});

export const DOMAIN_OBSERVATION_ROWS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'import.domain-observation-rows', kind: 'export', schema: DOMAIN_OBSERVATION_ROWS_SCHEMA,
  currentVersion: SUPPORTED_OBSERVATION_ROWS_VERSION, supportedVersions: [SUPPORTED_OBSERVATION_ROWS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_EXTERNAL_FINDINGS_IMPORT_BYTES, owner: EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER,
  note: 'Typed external domain-state observations retained with source-qualified provenance.',
});

export const DNS_OBSERVATION_ROWS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'import.dns-observation-rows', kind: 'export', schema: DNS_OBSERVATION_ROWS_SCHEMA,
  currentVersion: SUPPORTED_OBSERVATION_ROWS_VERSION, supportedVersions: [SUPPORTED_OBSERVATION_ROWS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_EXTERNAL_FINDINGS_IMPORT_BYTES, owner: EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER,
  note: 'Typed external DNS observations; only valid relational values project graph edges.',
});

export const CERTIFICATE_OBSERVATION_ROWS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'import.certificate-observation-rows', kind: 'export', schema: CERTIFICATE_OBSERVATION_ROWS_SCHEMA,
  currentVersion: SUPPORTED_OBSERVATION_ROWS_VERSION, supportedVersions: [SUPPORTED_OBSERVATION_ROWS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'normalize_to_current', writeSemantics: 'non_destructive_merge',
  byteBudget: MAX_EXTERNAL_FINDINGS_IMPORT_BYTES, owner: EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER,
  note: 'Typed external certificate observations requiring an exact SHA-256 fingerprint.',
});

export const EXTERNAL_OBSERVATION_INTERCHANGE_COMPATIBILITY = Object.freeze([
  EXTERNAL_FINDINGS_COMPATIBILITY,
  EXTERNAL_FINDING_ROWS_COMPATIBILITY,
  DOMAIN_OBSERVATION_ROWS_COMPATIBILITY,
  DNS_OBSERVATION_ROWS_COMPATIBILITY,
  CERTIFICATE_OBSERVATION_ROWS_COMPATIBILITY,
  defineSchemaCompatibility({ id: 'export.infrastructure-observation', kind: 'export', schema: INFRASTRUCTURE_OBSERVATION_SCHEMA, currentVersion: 1, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only', byteBudget: MAX_INFRASTRUCTURE_OBSERVATION_BYTES, owner: EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER, note: 'Exact source-qualified selected infrastructure evidence retained through existing Case pins. Wildcards, DNS outcomes and independent provider roles remain distinct.' }),
  defineSchemaCompatibility({ id: 'cli.infrastructure-comparison-input', kind: 'cli_document', schema: INFRASTRUCTURE_COMPARISON_INPUT_SCHEMA, currentVersion: 1, supportedVersions: [1], acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only', byteBudget: MAX_INFRASTRUCTURE_COMPARISON_INPUT_BYTES, owner: EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_OWNER, note: 'An explicit earlier/later snapshot pair reviewed offline without collection, persistence or current absence claims.' }),
]);
