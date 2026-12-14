import type { CaseEvidencePin } from './case-response-records.mts';
import { MAX_EVIDENCE_NAMESERVERS, MAX_EVIDENCE_STRING_LENGTH } from '../contracts/case-portability.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';

/** A compact snapshot can use the latest usable core observation, never the save time. */
export function caseCaptureTime(
  capturedAt: unknown,
  observations: readonly Readonly<{ state: unknown; observedAt?: unknown }>[],
): string | null {
  const explicit = normalizeExplicitIsoTimestamp(capturedAt);
  if (explicit) return explicit;
  let latest: string | null = null;
  for (const { state, observedAt } of observations) {
    if (state !== 'success' && state !== 'complete' && state !== 'partial' && state !== 'not_found') continue;
    const timestamp = normalizeExplicitIsoTimestamp(observedAt);
    if (timestamp && (!latest || timestamp > latest)) latest = timestamp;
  }
  return latest;
}

/** A compact Case cannot use a prefix of a publication as a complete set. */
export function caseNameserverSet(values: readonly string[] | null | undefined): readonly string[] {
  return values && values.length <= MAX_EVIDENCE_NAMESERVERS
    && values.every(name => name.length <= MAX_EVIDENCE_STRING_LENGTH) ? values : [];
}

/** Collection completeness does not establish a usable date, comparison or conclusion. */
export function casePinHasCompleteObservation(
  pin: Pick<CaseEvidencePin, 'completeness' | 'truncated' | 'sourceState'>,
): boolean {
  return pin.completeness === 'complete' && !pin.truncated
    && ['complete', 'success', 'reviewed', 'not_found'].includes(pin.sourceState ?? '');
}
