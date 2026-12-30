import { buildExtractedLifecycleFamily } from './extracted-domain-lifecycle.mts';
import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { defineSchemaLifecycleFamily } from './schema-lifecycle.mts';
import { CASE_CLAIM_LINKS_KEYS, CASE_CLAIM_LINKS_SCHEMA, CASE_CLAIM_LINKS_VERSION, MAX_CASE_CLAIM_LINKS_BYTES } from './case-claim-links.mts';

const owner = 'packages/contracts/case-claim-links-lifecycle.mts';
const implementation = 'packages/cases/case-claim-links.mts';
const descriptor = defineSchemaCompatibility({
  id: 'browser.case-claim-links', kind: 'export', schema: CASE_CLAIM_LINKS_SCHEMA,
  currentVersion: CASE_CLAIM_LINKS_VERSION, supportedVersions: [CASE_CLAIM_LINKS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'reject', migration: 'exact_current_only',
  writeSemantics: 'read_only', byteBudget: MAX_CASE_CLAIM_LINKS_BYTES, owner,
  note: 'Optional numbered selections for one verified encrypted Case handoff. A matching checksum does not authenticate the analyst or establish the claims.',
});

export const CASE_CLAIM_LINKS_LIFECYCLE_FAMILY = defineSchemaLifecycleFamily(buildExtractedLifecycleFamily({
  id: 'case-claim-links', owner, plane: 'shared', projection: 'browser_export', retention: 'operator_controlled_output',
  includedCategories: ['numbered-pin-and-original-selections', 'encrypted-handoff-binding'],
  excludedCategories: ['identifiers', 'evidence-values', 'filenames', 'source-bytes', 'review-results'],
  serializerModule: implementation, serializerExportName: 'serializeCaseClaimLinks',
  formats: [{
    descriptor, schema: CASE_CLAIM_LINKS_SCHEMA, requiredKeys: CASE_CLAIM_LINKS_KEYS, optionalKeys: [],
    hook: { module: implementation, exportName: 'readCaseClaimLinks', role: 'structure_validator', runtime: 'shared' },
    fixtures: [{
      id: 'case-claim-links-v1', path: 'test/fixtures/extracted-domain-lifecycle/case-claim-links-v1.json',
      version: 1, bytes: 271, sha256: 'd1023589a6497b944f7f359a90a22e4ae3413312a8161178059cddd297333fc3',
    }],
  }],
}));
