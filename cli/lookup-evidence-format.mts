import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../packages/analysis/bounded-json.mts';
import { LOOKUP_EVIDENCE_SCHEMA, lookupEvidenceJsonText } from '../packages/contracts/lookup-evidence.mts';
import { admitParsedCliLookupDocument, MAX_SAVED_LOOKUP_INPUT_BYTES, parseCliLookupJson } from './saved-lookup.mts';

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

/** Reuse the saved reader's duplicate-checked parse when opening a Lookup.
 * Evidence exports have independent admission limits and use their own reader. */
export function readCliLookupReviewInput(raw: string) {
  let input;
  try { input = parseCliLookupJson(raw); }
  catch (error) {
    if (isLookupEvidenceText(raw)) return { kind: 'lookup_evidence' as const };
    throw error;
  }
  if ((input.value as { schema?: unknown } | null)?.schema === LOOKUP_EVIDENCE_SCHEMA) {
    return { kind: 'lookup_evidence' as const };
  }
  return { kind: 'saved_lookup' as const, document: admitParsedCliLookupDocument(input.value, input.byteLength) };
}
