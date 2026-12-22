import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { CASE_VIEWS_SCHEMA, CASE_VIEWS_VERSION, MAX_CASE_VIEWS_BYTES } from './case-views-contract.mts';

export const CASE_VIEWS_LIFECYCLE_OWNER = 'packages/contracts/case-views-lifecycle.mts';
export const CASE_VIEWS_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.case-views', kind: 'browser_store', schema: CASE_VIEWS_SCHEMA,
  currentVersion: CASE_VIEWS_VERSION, supportedVersions: [CASE_VIEWS_VERSION],
  acceptsUnversionedLegacy: false, futureVersionBehavior: 'preserve_without_write',
  migration: 'exact_current_only', writeSemantics: 'optimistic_replace',
  byteBudget: MAX_CASE_VIEWS_BYTES, owner: CASE_VIEWS_LIFECYCLE_OWNER,
  note: 'Workspace-local named Case filters. Saved views retain no result set and grant no collection authority; workspace exports include their names and search text.',
});
