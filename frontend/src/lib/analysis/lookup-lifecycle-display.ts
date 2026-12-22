import { eligibleLookupDate } from '../../../../lib/lookup-key-facts.mts';
import type { LookupHttpResponse } from './lookup-response.ts';

export function buildLookupLifecycleDates(lookup: LookupHttpResponse | null) {
  // Live responses can lack a capture boundary. Limit the comparison to
  // the time of review without assigning that time to any observation.
  const review = lookup && lookup.generatedAt == null && lookup.observedAt == null
    ? { ...lookup, generatedAt: new Date().toISOString() }
    : lookup;
  return {
    created: eligibleLookupDate(review, 'createdDate')?.value ?? null,
    expires: eligibleLookupDate(review, 'expiryDate')?.value ?? null,
    updated: eligibleLookupDate(review, 'updatedDate')?.value ?? null,
  };
}
