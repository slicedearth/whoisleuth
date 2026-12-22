import { eligibleLookupDate } from '../../../../lib/lookup-key-facts.mts';
import type { LookupHttpResponse } from './lookup-response.ts';

export function buildLookupLifecycleDates(lookup: LookupHttpResponse | null) {
  return {
    created: eligibleLookupDate(lookup, 'createdDate')?.value ?? null,
    expires: eligibleLookupDate(lookup, 'expiryDate')?.value ?? null,
    updated: eligibleLookupDate(lookup, 'updatedDate')?.value ?? null,
  };
}
