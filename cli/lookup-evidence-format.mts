import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../packages/analysis/bounded-json.mts';
import { LOOKUP_EVIDENCE_SCHEMA, lookupEvidenceJsonText } from '../packages/contracts/lookup-evidence.mts';
import { MAX_SAVED_LOOKUP_INPUT_BYTES } from './saved-lookup.mts';

/**
 * Whether selected JSON is a Lookup evidence export rather than a saved Lookup.
 * The check uses a structurally bounded parse; the matching reader then applies
 * its own, narrower limits.
 */
export function isLookupEvidenceText(raw: string, maximumBytes = MAX_SAVED_LOOKUP_INPUT_BYTES): boolean {
  try {
    const json = lookupEvidenceJsonText(raw);
    const jsonByteBudget = maximumBytes - (json === raw ? 0 : 3);
    return parseBoundedJsonObject(json, { label: 'Selected JSON', maximumBytes: jsonByteBudget, limits: boundedJsonLimitsForBytes(maximumBytes) })
      .schema === LOOKUP_EVIDENCE_SCHEMA;
  } catch {
    return false;
  }
}
