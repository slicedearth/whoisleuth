import { formatEvidenceDate } from './evidence-time.ts';
import { lookupKeyFactValueText, type LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';

const DATE_FACTS = new Set(['registration.created', 'registration.expires', 'tls.valid_to']);

export function displayKeyFact(item: LookupKeyFact): string {
  return item.value !== null && DATE_FACTS.has(item.id)
    ? formatEvidenceDate(item.value, item.value)
    : lookupKeyFactValueText(item);
}
