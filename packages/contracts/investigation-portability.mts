import { defineSchemaCompatibility } from './schema-compatibility.mts';

export const INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER = 'packages/contracts/investigation-portability-lifecycle.mts';
export const INVESTIGATION_PORTABILITY_CONTRACT_OWNER = 'packages/contracts/investigation-portability.mts';
export const MAX_INVESTIGATION_PORTABLE_BYTES = 15 * 1024 * 1024;

export const ACQUISITION_DECISION_PACKET_SCHEMA = 'whoisleuth.acquisition-decision';
export const ACQUISITION_DECISION_PACKET_VERSION = 2;
export const SUPPORTED_ACQUISITION_DECISION_PACKET_VERSIONS = Object.freeze([ACQUISITION_DECISION_PACKET_VERSION] as const);

export const LOOKUP_CLAIM_READINESS_VERSION = 2;
export const LOOKUP_CLAIM_PASSPORT_SCHEMA = 'whoisleuth.lookup-claim-passport';
export const LOOKUP_CLAIM_PASSPORT_VERSION = 1;
export const MAX_LOOKUP_CLAIM_PASSPORT_BYTES = 64 * 1024;
export const MAX_LOOKUP_CLAIM_PASSPORT_REQUIREMENTS = 16;
export const MAX_LOOKUP_CLAIM_PASSPORT_LIMITATIONS = 16;
export const LOOKUP_CLAIM_PASSPORT_TARGET_TYPES = Object.freeze(['domain', 'ipv4', 'ipv6', 'asn'] as const);

export const BULK_DOMAIN_COMPARISON_SCHEMA = 'whoisleuth.domain-comparison';
export const BULK_DOMAIN_COMPARISON_VERSION = 3;
export const BULK_DOMAIN_COMPARISON_EXPORT_VERSION = 4;
export const SUPPORTED_BULK_DOMAIN_COMPARISON_EXPORT_VERSIONS = Object.freeze([BULK_DOMAIN_COMPARISON_EXPORT_VERSION] as const);

export const BULK_MAIL_EXPOSURE_SCHEMA = 'whoisleuth.bulk-mail-exposure';
export const BULK_MAIL_EXPOSURE_VERSION = 1;
export const BULK_MAIL_EXPOSURE_EXPORT_VERSION = 2;
export const SUPPORTED_BULK_MAIL_EXPOSURE_EXPORT_VERSIONS = Object.freeze([BULK_MAIL_EXPOSURE_EXPORT_VERSION] as const);
export const MAX_BULK_MAIL_EXPOSURE_ROWS = 2_000;

export const BULK_REVIEW_MANIFEST_SCHEMA = 'whoisleuth.bulk-review-manifest';
export const BULK_REVIEW_MANIFEST_VERSION = 3;
export const SUPPORTED_BULK_REVIEW_MANIFEST_VERSIONS = Object.freeze([2, BULK_REVIEW_MANIFEST_VERSION] as const);

export const INVESTIGATION_CAPSULE_SCHEMA = 'whoisleuth.investigation-capsule';
export const INVESTIGATION_CAPSULE_VERSION = 4;
export const PUBLIC_INVESTIGATION_CAPSULE_VERSION = 2;
export const SUPPORTED_INVESTIGATION_CAPSULE_VERSIONS = Object.freeze([
  PUBLIC_INVESTIGATION_CAPSULE_VERSION,
  3,
  INVESTIGATION_CAPSULE_VERSION,
] as const);
export const INVESTIGATION_CAPSULE_ANALYST_RECORDS_SCHEMA = 'whoisleuth.case-analyst-records';
export const INVESTIGATION_CAPSULE_ANALYST_RECORDS_VERSION = 1;

export const LOOKUP_INVESTIGATION_BRIEF_SCHEMA = 'whoisleuth.investigation-brief';
export const LOOKUP_INVESTIGATION_BRIEF_VERSION = 3;
export const PUBLIC_LOOKUP_INVESTIGATION_BRIEF_VERSION = 1;
export const SUPPORTED_LOOKUP_INVESTIGATION_BRIEF_VERSIONS = Object.freeze([
  PUBLIC_LOOKUP_INVESTIGATION_BRIEF_VERSION,
  2,
  LOOKUP_INVESTIGATION_BRIEF_VERSION,
] as const);
export const MAX_LOOKUP_INVESTIGATION_BRIEF_BYTES = 128 * 1024;

export const LOOKUP_ASSET_GRAPH_SCHEMA = 'whoisleuth.lookup-asset-graph';
export const LOOKUP_ASSET_GRAPH_VERSION = 3;
export const SUPPORTED_LOOKUP_ASSET_GRAPH_VERSIONS = Object.freeze([2, LOOKUP_ASSET_GRAPH_VERSION] as const);
// Offline-parser emergency bounds exceed every relationship that the bounded
// graph inputs can produce. The writer does not truncate nodes or edges.
export const MAX_LOOKUP_ASSET_NODES = 8_192;
export const MAX_LOOKUP_ASSET_EDGES = 8_192;
export const MAX_LOOKUP_ASSET_LIMITATIONS = 16;
export const MAX_LOOKUP_ASSET_INPUT_ROWS = 160;

export function investigationCapsuleContracts(version: unknown): Readonly<{ brief: number; graph: number }> | null {
  switch (version) {
    case 2: return { brief: 1, graph: 2 };
    case 3: return { brief: 2, graph: 2 };
    case INVESTIGATION_CAPSULE_VERSION: return { brief: LOOKUP_INVESTIGATION_BRIEF_VERSION, graph: LOOKUP_ASSET_GRAPH_VERSION };
    default: return null;
  }
}

export const INVESTIGATION_DOMAIN_COMPATIBILITY_FACADES = Object.freeze([
  ['frontend/src/lib/analysis/acquisition-decision-packet.ts', 'packages/investigation/acquisition-decision-packet.mts'],
  ['frontend/src/lib/analysis/acquisition-due-diligence.ts', 'packages/investigation/acquisition-due-diligence.mts'],
  ['frontend/src/lib/analysis/bulk-domain-comparison.ts', 'packages/investigation/bulk-domain-comparison.mts'],
  ['frontend/src/lib/analysis/bulk-mail-exposure.ts', 'packages/investigation/bulk-mail-exposure.mts'],
  ['frontend/src/lib/analysis/bulk-review-export.ts', 'packages/investigation/bulk-review-export.mts'],
  ['frontend/src/lib/analysis/evidence-coverage-ledger.ts', 'packages/investigation/evidence-coverage-ledger.mts'],
  ['frontend/src/lib/analysis/investigation-capsule.ts', 'packages/investigation/investigation-capsule.mts'],
  ['frontend/src/lib/analysis/lookup-asset-graph.ts', 'packages/investigation/lookup-asset-graph.mts'],
  ['frontend/src/lib/analysis/lookup-claim-passport.ts', 'packages/investigation/lookup-claim-passport.mts'],
  ['frontend/src/lib/analysis/lookup-claim-readiness.ts', 'packages/investigation/lookup-claim-readiness.mts'],
  ['frontend/src/lib/analysis/lookup-investigation-brief.ts', 'packages/investigation/lookup-investigation-brief.mts'],
] as const);

export const ACQUISITION_DECISION_PACKET_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.acquisition-decision', kind: 'export', schema: ACQUISITION_DECISION_PACKET_SCHEMA,
  currentVersion: ACQUISITION_DECISION_PACKET_VERSION, supportedVersions: SUPPORTED_ACQUISITION_DECISION_PACKET_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_INVESTIGATION_PORTABLE_BYTES, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'The v1.47.4 current writer and v2 both use version 2 with deterministic sorted-json-v2 integrity for a bounded acquisition review without making an availability, eligibility, ownership, valuation, or purchase determination.',
});

export const LOOKUP_CLAIM_PASSPORT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.lookup-claim-passport', kind: 'export', schema: LOOKUP_CLAIM_PASSPORT_SCHEMA,
  currentVersion: LOOKUP_CLAIM_PASSPORT_VERSION, supportedVersions: [LOOKUP_CLAIM_PASSPORT_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_LOOKUP_CLAIM_PASSPORT_BYTES, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Explicit local export of one typed Evidence Readiness projection with exact evidence requirement IDs, retained source states, bounded limitations, and deterministic sorted-json-v2 integrity; raw source payloads and browser-local records are excluded.',
});

export const BULK_DOMAIN_COMPARISON_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.domain-comparison', kind: 'export', schema: BULK_DOMAIN_COMPARISON_SCHEMA,
  currentVersion: BULK_DOMAIN_COMPARISON_EXPORT_VERSION, supportedVersions: SUPPORTED_BULK_DOMAIN_COMPARISON_EXPORT_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_INVESTIGATION_PORTABLE_BYTES, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Export version 4 uses deterministic sorted-json-v2 integrity while its nested comparison remains version 3 and preserves distinct evidence states.',
});

export const BULK_MAIL_EXPOSURE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.bulk-mail-exposure', kind: 'export', schema: BULK_MAIL_EXPOSURE_SCHEMA,
  currentVersion: BULK_MAIL_EXPOSURE_EXPORT_VERSION, supportedVersions: SUPPORTED_BULK_MAIL_EXPOSURE_EXPORT_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_INVESTIGATION_PORTABLE_BYTES, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Export version 2 uses deterministic sorted-json-v2 integrity while its nested report remains version 1 and incomplete DNS evidence remains inconclusive.',
});

export const BULK_REVIEW_MANIFEST_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.bulk-review-manifest', kind: 'export', schema: BULK_REVIEW_MANIFEST_SCHEMA,
  currentVersion: BULK_REVIEW_MANIFEST_VERSION, supportedVersions: SUPPORTED_BULK_REVIEW_MANIFEST_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_INVESTIGATION_PORTABLE_BYTES, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Version 3 retains nullable batch, row and source observation times in one selected Bulk review with deterministic sorted-json-v2 integrity. Published version 2 remains readable without inventing absent source times. Raw payloads, contacts, notes and transient request state are excluded.',
});

export const INVESTIGATION_CAPSULE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'export.investigation-capsule', kind: 'export', schema: INVESTIGATION_CAPSULE_SCHEMA,
  currentVersion: INVESTIGATION_CAPSULE_VERSION, supportedVersions: SUPPORTED_INVESTIGATION_CAPSULE_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: MAX_INVESTIGATION_PORTABLE_BYTES, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Version 4 embeds brief v3 and graph v3 with projection coverage. Versions 2 and 3 remain readable with their exact embedded contracts and whole-capsule sorted-json-v2 integrity.',
});

export const LOOKUP_ASSET_GRAPH_COMPATIBILITY = defineSchemaCompatibility({
  id: 'derived.lookup-asset-graph', kind: 'derived', schema: LOOKUP_ASSET_GRAPH_SCHEMA,
  tier: 'durable_interchange',
  currentVersion: LOOKUP_ASSET_GRAPH_VERSION, supportedVersions: SUPPORTED_LOOKUP_ASSET_GRAPH_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'read_only',
  byteBudget: null, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Bounded relationship projection embedded in investigation capsules; source attribution and incomplete evidence remain explicit.',
});

export const INVESTIGATION_CAPSULE_ANALYST_RECORDS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'derived.case-analyst-records', kind: 'derived', schema: INVESTIGATION_CAPSULE_ANALYST_RECORDS_SCHEMA,
  tier: 'durable_interchange',
  currentVersion: INVESTIGATION_CAPSULE_ANALYST_RECORDS_VERSION, supportedVersions: [INVESTIGATION_CAPSULE_ANALYST_RECORDS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only', writeSemantics: 'read_only',
  byteBudget: null, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Optional bounded analyst-decision and assertion projection embedded only after deliberate selection for an investigation capsule.',
});

export const LOOKUP_INVESTIGATION_BRIEF_COMPATIBILITY = defineSchemaCompatibility({
  id: 'derived.lookup-investigation-brief', kind: 'derived', schema: LOOKUP_INVESTIGATION_BRIEF_SCHEMA,
  tier: 'durable_interchange',
  currentVersion: LOOKUP_INVESTIGATION_BRIEF_VERSION, supportedVersions: SUPPORTED_LOOKUP_INVESTIGATION_BRIEF_VERSIONS,
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'read_only', writeSemantics: 'none',
  byteBudget: MAX_LOOKUP_INVESTIGATION_BRIEF_BYTES, owner: INVESTIGATION_PORTABILITY_LIFECYCLE_OWNER,
  note: 'Version 3 summarises the complete retained graph with canonical Decision Facts. Versions 1 and 2 retain their exact historical relationship bounds within supported capsules.',
});

export const INVESTIGATION_PORTABILITY_COMPATIBILITY = Object.freeze([
  ACQUISITION_DECISION_PACKET_COMPATIBILITY,
  LOOKUP_CLAIM_PASSPORT_COMPATIBILITY,
  BULK_DOMAIN_COMPARISON_COMPATIBILITY,
  BULK_MAIL_EXPOSURE_COMPATIBILITY,
  BULK_REVIEW_MANIFEST_COMPATIBILITY,
  INVESTIGATION_CAPSULE_COMPATIBILITY,
  LOOKUP_ASSET_GRAPH_COMPATIBILITY,
  INVESTIGATION_CAPSULE_ANALYST_RECORDS_COMPATIBILITY,
  LOOKUP_INVESTIGATION_BRIEF_COMPATIBILITY,
]);
