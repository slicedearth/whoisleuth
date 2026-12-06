import { LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES } from '../../../packages/contracts/lookup-evidence.mts';

export const LOOKUP_EVIDENCE_RENEWAL_MAX_FILES = 24;
export const LOOKUP_EVIDENCE_RENEWAL_MAX_BYTES = 20 * 1024 * 1024;

export function lookupEvidenceRenewalSelectionFits(files: readonly Blob[]): boolean {
  if (files.length > LOOKUP_EVIDENCE_RENEWAL_MAX_FILES) return false;
  let total = 0;
  for (const file of files) {
    if (!(file instanceof Blob) || file.size < 1 || file.size > LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES) return false;
    total += file.size;
    if (total > LOOKUP_EVIDENCE_RENEWAL_MAX_BYTES) return false;
  }
  return true;
}
