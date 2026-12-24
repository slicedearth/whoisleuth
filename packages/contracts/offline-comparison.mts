import { defineSchemaCompatibility } from './schema-compatibility.mts';

export const OFFLINE_COMPARISON_LIFECYCLE_OWNER = 'packages/contracts/offline-comparison-lifecycle.mts';
export const OFFLINE_COMPARISON_CONTRACT_OWNER = 'packages/contracts/offline-comparison.mts';
export const MAX_OFFLINE_COMPARISON_INPUT_BYTES = 8 * 1024 * 1024;

export const PAGE_COMPARISON_VERSION = 3;
export const CLI_PAGE_COMPARE_SCHEMA = 'whoisleuth.cli.page-compare';
export const CLI_PAGE_COMPARE_VERSION = 4;
export const SUPPORTED_CLI_PAGE_COMPARE_VERSIONS = Object.freeze([CLI_PAGE_COMPARE_VERSION] as const);

export const CLI_COMPARISON_LEDGER_SCHEMA = 'whoisleuth.cli.comparison-ledger';
export const CLI_COMPARISON_LEDGER_VERSION = 1;
export const MAX_RETAINED_ARTIFACT_DIFF_BYTES = 8 * 1024 * 1024;

export const RELATIONSHIP_EVIDENCE_SCHEMA = 'whoisleuth.relationship-evidence';
export const RELATIONSHIP_EVIDENCE_VERSION = 4;
export const SUPPORTED_RELATIONSHIP_EVIDENCE_VERSIONS = Object.freeze([2, 3, RELATIONSHIP_EVIDENCE_VERSION]);
export const RELATIONSHIP_SOURCE_PROVENANCE_VERSION = 3;
export const RELATIONSHIP_PUBLIC_ADDRESS_VERSION = 4;
export const TLS_RELATIONSHIP_PROFILE_VERSION = 2;
export const SUPPORTED_TLS_RELATIONSHIP_PROFILE_VERSIONS = Object.freeze([TLS_RELATIONSHIP_PROFILE_VERSION] as const);

export const OFFLINE_COMPARISON_COMPATIBILITY_FACADES = Object.freeze([
  ['frontend/src/lib/analysis/comparison-ledger-bulk.ts', 'packages/comparison/comparison-ledger-bulk.mts'],
  ['frontend/src/lib/analysis/comparison-ledger-contract.ts', 'packages/comparison/comparison-ledger-contract.mts'],
  ['frontend/src/lib/analysis/comparison-ledger-json.ts', 'packages/comparison/comparison-ledger-json.mts'],
  ['frontend/src/lib/analysis/comparison-ledger-serialization.ts', 'packages/comparison/comparison-ledger-serialization.mts'],
  ['frontend/src/lib/analysis/page-similarity.ts', 'packages/comparison/page-similarity.mts'],
  ['frontend/src/lib/analysis/relationship-evidence.ts', 'packages/comparison/relationship-evidence.mts'],
] as const);

export const CLI_PAGE_COMPARE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.page-compare', kind: 'cli_document', schema: CLI_PAGE_COMPARE_SCHEMA,
  currentVersion: CLI_PAGE_COMPARE_VERSION, supportedVersions: SUPPORTED_CLI_PAGE_COMPARE_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'not_applicable', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_OFFLINE_COMPARISON_INPUT_BYTES, owner: OFFLINE_COMPARISON_LIFECYCLE_OWNER,
  note: 'Offline comparison of two bounded deep-lookup page identity, technology, favicon, TLS, and response observations; version 3 withholds technology equality for partial sets and version 4 also withholds TLS issuer and public-key conclusions for partial TLS evidence.',
});

export const CLI_COMPARISON_LEDGER_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.comparison-ledger', kind: 'cli_document', schema: CLI_COMPARISON_LEDGER_SCHEMA,
  currentVersion: CLI_COMPARISON_LEDGER_VERSION, supportedVersions: [CLI_COMPARISON_LEDGER_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'not_applicable', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_RETAINED_ARTIFACT_DIFF_BYTES * 2, owner: OFFLINE_COMPARISON_LIFECYCLE_OWNER,
  note: 'Value-free bounded index plus on-demand exact rows for explicitly paired retained Bulk sessions or domain-portfolio reviews.',
});

export const OFFLINE_COMPARISON_COMPATIBILITY = Object.freeze([
  CLI_PAGE_COMPARE_COMPATIBILITY,
  CLI_COMPARISON_LEDGER_COMPATIBILITY,
]);
