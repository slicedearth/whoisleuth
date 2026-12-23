import { registrationObservationClocks } from '../../../../lib/lookup-key-facts.mts';
import { normalizeExplicitIsoTimestamp, qualifyObservationTime } from '../../../../packages/evidence/observation.mts';
import type { LookupHttpResponse } from './lookup-response.ts';
export { clockIssueSummary } from '../../../../lib/lookup-observation-times.mts';

/** Missing legacy boundaries and explicitly invalid live boundaries differ. */
export function sourceClock(value: unknown, boundary?: string): string | null {
  return qualifyObservationTime(value, boundary === undefined ? value : boundary).observedAt;
}

export function lookupSourceClocks(result: LookupHttpResponse | null) {
  const clocks = registrationObservationClocks(result);
  const boundary = result && Object.hasOwn(result, 'generatedAt')
    ? normalizeExplicitIsoTimestamp(result.generatedAt) ?? '' : undefined;
  return { ...clocks, boundary, generatedAt: boundary ?? clocks.generatedAt };
}
