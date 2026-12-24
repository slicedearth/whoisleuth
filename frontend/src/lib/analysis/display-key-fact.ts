import { evidenceDate, evidenceTime } from './evidence-time.ts';
import { lookupKeyFactValueText, type LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';

const DATE_FACTS = new Set(['registration.created', 'registration.expires', 'tls.valid_to']);

/** Lifecycle dates describe the subject. Only an explicit source observation
 * can supply the check time, never the event date or the overall result. */
export function displayKeyFact(item: LookupKeyFact) {
  const dated = item.value !== null && DATE_FACTS.has(item.id);
  const event = dated ? evidenceDate(item.value) : null;
  const checked = item.sourceState === 'not_collected' ? null : evidenceTime(item.observedAt);
  return {
    value: dated ? event?.readable ?? 'Event time unavailable' : lookupKeyFactValueText(item),
    datetime: event?.datetime,
    checked,
  };
}
