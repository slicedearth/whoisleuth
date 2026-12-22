import { eligibleLookupDate } from '../../../../lib/lookup-key-facts.mts';
import type { LookupHttpResponse } from './lookup-response.ts';

/** Keep the winning publication alongside each value. Matching a displayed
 * date back to a source is ambiguous when both publish the same value. */
export function projectLookupLifecycle(lookup: LookupHttpResponse | null) {
  const created = eligibleLookupDate(lookup, 'createdDate');
  const expires = eligibleLookupDate(lookup, 'expiryDate');
  const updated = eligibleLookupDate(lookup, 'updatedDate');
  return {
    facts: { created, expires, updated },
    dates: { created: created?.value ?? null, expires: expires?.value ?? null, updated: updated?.value ?? null },
  };
}

export function buildLookupLifecycleDates(lookup: LookupHttpResponse | null) {
  return projectLookupLifecycle(lookup).dates;
}
