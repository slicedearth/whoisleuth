import { isLookupEvidenceText, selectSavedLookupReviewInput } from '../lib/saved-lookup-document.mts';
import { CliUsageError } from './errors.mts';
import { CLI_SAVED_LOOKUP_ADMISSION } from './saved-lookup.mts';

export { isLookupEvidenceText };

/** Reuse the saved reader's duplicate-checked parse when opening a Lookup.
 * Evidence exports have independent admission limits and use their own reader. */
export function readCliLookupReviewInput(raw: string) {
  try {
    return selectSavedLookupReviewInput(raw, CLI_SAVED_LOOKUP_ADMISSION);
  } catch (cause) {
    throw new CliUsageError(cause instanceof Error ? cause.message : 'Saved lookup input is invalid.');
  }
}
