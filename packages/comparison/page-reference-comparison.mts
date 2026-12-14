// An analyst-selected reference for the current page: a previously saved Lookup document, compared with the same
// independent components as the official-site baseline. Nothing is fetched, stored or scored, and the reference is
// described by its own domain, observation time and file digest rather than treated as an authority.

import { createPageBaseline } from '../workspace/page-baseline.mts';
import { comparePageBaselines } from './page-similarity.mts';
import { retainedPageFieldEligibility } from '../evidence/evidence-eligibility.mts';

type UnknownRecord = Record<string, unknown>;
export type FormDestinationState = 'external' | 'not_external' | 'unknown';
export type FormDestinationComparison = Readonly<{
  reference: FormDestinationState;
  observed: FormDestinationState;
  /** Same destination class, a different class, or not comparable because either capture did not establish one. */
  status: 'same' | 'different' | 'unavailable';
  detail: string;
}>;

const record = (value: unknown): UnknownRecord => value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
const destination = (declared: unknown): FormDestinationState =>
  declared === true ? 'external' : declared === false ? 'not_external' : 'unknown';
const retainedDestination = (value: unknown): FormDestinationState => {
  const availability = record(value);
  return retainedPageFieldEligibility('hasExternalFormAction', availability).eligible
    ? destination(availability.hasExternalFormAction) : 'unknown';
};

/** Compares the declared destination class, not form submission behaviour or destination hosts. */
export function compareFormDestinations(referenceAvailability: unknown, observedAvailability: unknown): FormDestinationComparison {
  return compareDestinations(retainedDestination(referenceAvailability), retainedDestination(observedAvailability));
}

function compareDestinations(reference: FormDestinationState, observed: FormDestinationState): FormDestinationComparison {
  const status = reference === 'unknown' || observed === 'unknown' ? 'unavailable' : reference === observed ? 'same' : 'different';
  return Object.freeze({
    reference, observed, status,
    detail: status === 'unavailable'
      ? 'At least one capture did not establish whether a form declares an external destination, so destinations are not compared.'
      : status === 'same'
        ? 'Both captures have the same form-destination class. The destination hosts themselves are not retained or compared.'
        : 'One capture retained a form declaring an external destination and the other did not. Matching design with a different declared destination is a review lead, not a verdict.',
  });
}

/**
 * Compare the current Lookup page with a selected saved Lookup. The reference is either validated page material from
 * an exported Lookup evidence file or a separately validated raw Lookup response. Returns a reason instead of a
 * comparison when either side lacks a complete, supported static page-identity observation.
 */
export function compareWithSelectedReference(input: Readonly<{
  reference: Readonly<{ domain: unknown; availability: unknown }> | Readonly<{ baseline: ReturnType<typeof createPageBaseline>; hasExternalFormAction: boolean | null }>;
  observed: Readonly<{ domain: unknown; availability: unknown }>;
}>) {
  const reference = input.reference;
  const referenceBaseline = 'baseline' in reference ? reference.baseline : createPageBaseline(reference.domain, reference.availability);
  const referenceForms = 'baseline' in reference ? destination(reference.hasExternalFormAction) : retainedDestination(reference.availability);
  const observedBaseline = createPageBaseline(input.observed.domain, input.observed.availability);
  if (!referenceBaseline || !observedBaseline) {
    return Object.freeze({
      state: 'not_comparable' as const,
      reason: !referenceBaseline
        ? 'The selected Lookup does not contain a complete, supported page-identity observation. Save a Deep Lookup of the reference page first.'
        : 'This Lookup does not contain a complete, supported page-identity observation to compare.',
    });
  }
  const comparison = comparePageBaselines(referenceBaseline, observedBaseline);
  if (!comparison) return Object.freeze({ state: 'not_comparable' as const, reason: 'The page fingerprints could not be compared.' });
  return Object.freeze({
    state: 'compared' as const,
    comparison,
    destinations: compareDestinations(referenceForms, retainedDestination(input.observed.availability)),
    limitations: Object.freeze([
      'Each component is compared on its own; there is no overall similarity score and no Risk change.',
      'Shared templates, white-label services, providers and analytics often produce matches between unrelated sites.',
      'A missing, different or matching logo or favicon is not evidence of safety, copying, ownership or intent.',
      'Both captures are point-in-time observations and may have been collected at different depths and times.',
    ]),
  });
}
