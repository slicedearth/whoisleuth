import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { buildExtractedLifecycleFamily } from './extracted-domain-lifecycle.mts';
import { defineSchemaLifecycleFamily } from './schema-lifecycle.mts';

export const EVIDENCE_CASE_SCHEMA = 'whoisleuth.evidence-cases';
export const EVIDENCE_CASE_VERSION = 1;
export const MAX_EVIDENCE_CASES = 32;
export const MAX_EVIDENCE_CASE_BYTES = 512 * 1024;
export const EVIDENCE_CASE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.evidence-cases', kind: 'browser_store', schema: EVIDENCE_CASE_SCHEMA,
  currentVersion: EVIDENCE_CASE_VERSION, supportedVersions: [1], acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write', migration: 'exact_current_only', writeSemantics: 'optimistic_replace',
  byteBudget: MAX_EVIDENCE_CASE_BYTES, owner: 'packages/contracts/evidence-case.mts',
  note: 'Domain-independent Cases with selected screenshot references and selected email hostname leads. The metadata report excludes original bytes.',
});
export const EVIDENCE_CASE_LIFECYCLE_FAMILY = /* @__PURE__ */ defineSchemaLifecycleFamily(/* @__PURE__ */ buildExtractedLifecycleFamily({
  id: 'evidence-cases', owner: 'packages/contracts/evidence-case.mts',
  serializerModule: 'packages/cases/evidence-case.mts', serializerExportName: 'serializeEvidenceCases',
  serialisation: { indentSpaces: 0, terminalLf: false },
  plane: 'browser', projection: 'browser_import', retention: 'browser_indexeddb', notePolicy: 'allowed_bounded',
  includedCategories: ['case-title-and-id', 'selected-screenshot-reference', 'selected-email-reference-and-hostname-claims'],
  excludedCategories: ['original-file-bytes', 'email-addresses', 'complete-urls', 'source-filenames', 'inferred-domain'],
  formats: [{ descriptor: EVIDENCE_CASE_COMPATIBILITY, lifecycleSchema: EVIDENCE_CASE_SCHEMA, requiredKeys: ['schema','version','records'], optionalKeys: [],
    hook: { module: 'packages/cases/evidence-case.mts', exportName: 'normalizeEvidenceCases', role: 'normaliser', runtime: 'shared' },
    fixtures: [{ id: 'evidence-case-v1', path: 'test/fixtures/extracted-domain-lifecycle/evidence-case-v1.json', version: 1, bytes: 361,
      sha256: '8fc4ae56a45682572baa5c35d934012b875e3ad558524c53fb85188c175d1a3b' }] }],
}));
