import { InvalidJsonTextError } from '../packages/analysis/bounded-json.mts';
import { ArtifactIntegrityError } from '../packages/evidence/artifact-integrity.mts';
import { UnsupportedOfflineArtifactError } from './unsupported-artifact-error.mts';
import { CliReviewError } from './errors.mts';

const diagnostics = {
  key_id_mismatch: 'Signed evidence package public-key identifier does not match its embedded key.',
  signature_invalid: 'Signed evidence package failed Ed25519 verification.',
  signer_mismatch: 'Signed evidence package does not match the trusted public key.',
  invalid_trusted_key: 'Trusted public key file must contain one readable Ed25519 public key within the file limit.',
  archive_digest_mismatch: 'Workspace archive content digest did not match the expected value.',
  invalid_search: 'Enter a hostname or IP address for the archive search.',
  search_incomplete: 'Archive search reached a configured bound before an exact canonical match could be established.',
  no_match: 'Archive search found no exact canonical match.',
} as const;

export class OfflineCheckFailure extends TypeError {
  readonly reason: keyof typeof diagnostics;

  constructor(reason: keyof typeof diagnostics) {
    super(diagnostics[reason]);
    this.reason = reason;
  }
}

/** Only classify failures inside a local reader. Never forward parser text. */
export function reportOfflineReviewFailure(error: unknown): never {
  if (error instanceof OfflineCheckFailure) throw new CliReviewError(diagnostics[error.reason]);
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
