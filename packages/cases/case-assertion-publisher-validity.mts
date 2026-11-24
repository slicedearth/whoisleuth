import { PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION } from '../contracts/case-portability.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import type { CaseAssertionPublisherValidity } from './case-response-records.mts';

// The validity window an external publisher stated for an imported claim, such
// as a STIX Indicator's valid_from and valid_until. It qualifies the publisher's
// claim; it is not WHOISleuth's assessment and never closes, removes or
// re-scores the assertion when the window ends.

export type CasePublisherValidityState = 'not_yet_valid' | 'within_validity' | 'validity_ended';

const KEYS = ['validFrom', 'validUntil'] as const;

function malformed(): never {
  throw new TypeError('Recorded publisher validity is malformed.');
}

function timestamp(value: unknown): string | null {
  if (value === null) return null;
  const normalized = normalizeExplicitIsoTimestamp(value);
  if (!normalized || normalized !== value) malformed();
  return normalized;
}

/** Admits a publisher validity window exactly; it is refused before Case schema 24. */
export function readCaseAssertionPublisherValidity(
  raw: unknown,
  sourceVersion?: number | null,
): CaseAssertionPublisherValidity | undefined {
  if (raw === undefined) return undefined;
  if (sourceVersion != null && sourceVersion < PUBLISHER_VALIDITY_CASE_SCHEMA_VERSION) {
    throw new TypeError('Recorded publisher validity requires Case schema 24; no data was changed.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) malformed();
  const value = raw as Record<string, unknown>;
  const keys = Object.keys(value);
  if (keys.length !== KEYS.length || KEYS.some((key) => !Object.hasOwn(value, key))) malformed();
  const validFrom = timestamp(value.validFrom);
  const validUntil = timestamp(value.validUntil);
  if (validFrom === null && validUntil === null) malformed();
  if (validFrom !== null && validUntil !== null && Date.parse(validUntil) <= Date.parse(validFrom)) malformed();
  return Object.freeze({ validFrom, validUntil });
}

/** Where a time falls within the publisher's window. An ended window is not a verdict. */
export function casePublisherValidityState(validity: CaseAssertionPublisherValidity, at: Date): CasePublisherValidityState {
  const time = at.getTime();
  if (validity.validFrom !== null && time < Date.parse(validity.validFrom)) return 'not_yet_valid';
  if (validity.validUntil !== null && time >= Date.parse(validity.validUntil)) return 'validity_ended';
  return 'within_validity';
}
