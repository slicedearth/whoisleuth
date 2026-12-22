import { InvalidJsonTextError } from '../packages/analysis/bounded-json.mts';
import { ArtifactIntegrityError } from '../packages/evidence/artifact-integrity.mts';
import { UnsupportedOfflineArtifactError } from './artifact-verify.mts';
import { CliReviewError } from './errors.mts';

/** Only classify failures inside a local reader. Never forward parser text. */
export function reportOfflineReviewFailure(error: unknown): never {
  const cause = error instanceof TypeError && error.cause instanceof InvalidJsonTextError ? error.cause : error;
  if (cause instanceof InvalidJsonTextError) {
    throw new CliReviewError(cause.reason === 'duplicate'
      ? 'Found a duplicate JSON key. Request an unambiguous export.'
      : 'Found invalid JSON. Check for a truncated file or export it again.');
  }
  if (error instanceof UnsupportedOfflineArtifactError) {
    throw new CliReviewError('Found an unsupported schema or version. Check the export type and verifier version.');
  }
  if (error instanceof ArtifactIntegrityError) {
    throw new CliReviewError('An integrity check failed. Compare with the original export before relying on this copy.');
  }
  if (error instanceof TypeError) {
    throw new CliReviewError('Could not verify the document structure or limits. Check the file format and export it again.');
  }
  throw error;
}
