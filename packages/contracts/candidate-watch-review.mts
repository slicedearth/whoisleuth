import { defineSchemaCompatibility } from './schema-compatibility.mts';
import { MAX_WATCHLIST_IMPORT_BYTES } from './workspace-portability.mts';

export const CANDIDATE_WATCH_REVIEW_LIFECYCLE_OWNER = 'packages/contracts/candidate-watch-review-lifecycle.mts';
export const CANDIDATE_WATCH_INPUT_SCHEMA = 'whoisleuth.candidate-watch-input';
export const CANDIDATE_WATCH_INPUT_VERSION = 1;
export const CANDIDATE_WATCH_INPUT_COMPATIBILITY = defineSchemaCompatibility({
  id: 'cli.candidate-watch-input',
  kind: 'cli_document',
  schema: CANDIDATE_WATCH_INPUT_SCHEMA,
  currentVersion: 1,
  supportedVersions: [1],
  acceptsUnversionedLegacy: false,
  futureVersionBehavior: 'reject',
  migration: 'exact_current_only',
  writeSemantics: 'read_only',
  byteBudget: MAX_WATCHLIST_IMPORT_BYTES,
  owner: CANDIDATE_WATCH_REVIEW_LIFECYCLE_OWNER,
  note: 'Bounded offline analyst selection and optional portable Watchlist document; no collection or schedule authority.',
});
