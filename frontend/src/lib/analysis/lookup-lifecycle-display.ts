import { eligibleLookupDate, lookupRegistrationDateFacts } from '../../../../lib/lookup-key-facts.mts';
import { sourceEligibility } from '../../../../packages/evidence/evidence-eligibility.mts';
import type { registrationPublications } from '../../../../packages/evidence/registration-nameservers.mts';
import { registryDateIso, type RegistrationDateField } from '../../../../packages/evidence/registry-dates.mts';
import type { LookupHttpResponse } from './lookup-response.ts';

/** Keep the winning publication alongside each value. Matching a displayed
 * date back to a source is ambiguous when both publish the same value.
 * `dates` are evidence. `facts` can also hold a date whose publication names
 * no domain, or whose calendar day cannot be ordered against the observation.
 * `withheldExpirySources` name each source whose expiry date was collected
 * while none is supported, so that a reader does not call it unpublished. */
export function projectLookupLifecycle(lookup: LookupHttpResponse | null) {
  const read = (field: RegistrationDateField) => {
    const eligible = eligibleLookupDate(lookup, field);
    const withheld = eligible ? [] : lookupRegistrationDateFacts(lookup, field).filter(item => item.value !== null);
    return { date: eligible?.value ?? null, fact: eligible ?? withheld.find(item => item.unidentified || item.dateOnlyOrderUnknown), withheld };
  };
  const created = read('createdDate'), expires = read('expiryDate'), updated = read('updatedDate');
  return {
    facts: { created: created.fact, expires: expires.fact, updated: updated.fact },
    dates: { created: created.date, expires: expires.date, updated: updated.date },
    withheldExpirySources: expires.withheld.map(item => item.source),
  };
}

type Publications = ReturnType<typeof registrationPublications>;

/** The registration decision, for readers that present its dates and day counts as this domain's. Each one gives way to the
 * lifecycle date where the decision's publication cannot support it, or where the lifecycle view shows a different date or
 * none. That view has already assessed the decision, including one whose publication was left out, so its null is final. */
export function decisionWithLifecycleDates(decision: Readonly<Record<string, unknown>>, { rdap, whois, decision: origin }: Publications,
  dates: Readonly<{ created: string | null; expires: string | null }> | undefined) {
  const supported = origin?.supportsDecision !== false;
  if (!dates && supported) {
    // A caller with no lifecycle view keeps the decision only where nothing was retained to check it against, and where
    // its source records no failure or limit.
    const unlimited = !origin || origin.source.complete !== false && (origin.source.state == null || sourceEligibility(origin.source).eligible);
    if (unlimited && [rdap, whois].every(item => item.notFound || !Object.keys(item.parsed).length)) return decision;
  }
  const { created, expires } = dates ?? { created: null, expires: null };
  const agrees = (shown: string | null, iso: unknown, date: unknown) => supported && shown !== null
    && registryDateIso(shown) === registryDateIso(iso ?? date);
  return { ...decision,
    ...(agrees(created, decision.createdDateIso, decision.createdDate) ? {} : { createdDate: created, createdDateIso: null, domainAgeDays: null }),
    ...(agrees(expires, decision.expiryDateIso, decision.expiryDate) ? {} : { expiryDate: expires, expiryDateIso: null, expiresInDays: null }) };
}

export function buildLookupLifecycleDates(lookup: LookupHttpResponse | null) {
  return projectLookupLifecycle(lookup).dates;
}
