import { defineSchemaCompatibility } from './schema-compatibility.mts';
import {
  ANALYST_REVIEW_STATE_SCHEMA,
  ANALYST_REVIEW_STATE_SCHEMA_VERSION,
  ANALYST_REVIEW_STATE_SUPPORTED_VERSIONS,
  MAX_ANALYST_REVIEW_STATE_BYTES,
} from './analyst-review-state-contract.mts';

export const ANALYST_REVIEW_STATE_LIFECYCLE_OWNER = 'packages/contracts/analyst-review-state-lifecycle.mts';
export * from './analyst-review-state-contract.mts';

export const ANALYST_REVIEW_STATE_CONTRACT_OWNER = 'packages/contracts/analyst-review-state.mts';

export const ANALYST_REVIEW_STATE_COMPATIBILITY = defineSchemaCompatibility({
  id: 'browser.analyst-review-state',
  kind: 'browser_store',
  schema: ANALYST_REVIEW_STATE_SCHEMA,
  currentVersion: ANALYST_REVIEW_STATE_SCHEMA_VERSION,
  supportedVersions: ANALYST_REVIEW_STATE_SUPPORTED_VERSIONS,
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'preserve_without_write',
  migration: 'exact_current_only',
  writeSemantics: 'optimistic_replace',
  byteBudget: MAX_ANALYST_REVIEW_STATE_BYTES,
  owner: ANALYST_REVIEW_STATE_LIFECYCLE_OWNER,
  note: 'Bounded analyst-authored lifecycle overlay. Material evidence changes, expiry, and incomplete evidence reopen review without rewriting source evidence or losing earlier rationale.',
});
