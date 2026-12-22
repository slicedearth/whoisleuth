import { registrationObservationClocks } from '../../../../lib/lookup-key-facts.mts';
import { normalizeExplicitIsoTimestamp, readObservationTime } from '../../../../packages/evidence/observation.mts';
import type { LookupHttpResponse } from './lookup-response.ts';

/** Missing legacy boundaries and explicitly invalid live boundaries differ. */
export function sourceClock(value: unknown, boundary?: string): string | null {
  if (boundary === undefined) return normalizeExplicitIsoTimestamp(value);
  const clock = readObservationTime(value, boundary);
  return clock.ageDays === null ? null : clock.observedAt;
}

export function lookupSourceClocks(result: LookupHttpResponse | null) {
  const clocks = registrationObservationClocks(result);
  const boundary = result && Object.hasOwn(result, 'generatedAt')
    ? normalizeExplicitIsoTimestamp(result.generatedAt) ?? '' : undefined;
  return { ...clocks, boundary, generatedAt: boundary ?? clocks.generatedAt };
}
