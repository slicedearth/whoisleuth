import { classifyQuery } from './classify.mts';
import type { checkDomainAvailability } from './availability.mts';
import type { NetworkFeaturePolicy } from './feature-policy.mts';

function immediate(status: 200 | 400, body: { error: string } | { applicable: false; type: string }) {
  return { collect: false as const, status, body };
}

/** Keep registration authority at the apex. Only Deep can collect service
 * observations for the submitted hostname; Fast keeps its original budget. */
export function prepareAvailabilityHttpOperation(params: Readonly<Record<string, unknown>>) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  if (!q) return immediate(400, { error: 'Missing query parameter "q"' });
  let classified;
  try { classified = classifyQuery(q); }
  catch { return immediate(400, { error: 'Invalid query' }); }
  if (classified.type !== 'domain') return immediate(200, { applicable: false, type: classified.type });

  const fast = params.fast === '1' || params.fast === 'true';
  return {
    collect: true as const, fast,
    async run(check: typeof checkDomainAvailability, options: { featurePolicy?: NetworkFeaturePolicy; signal?: AbortSignal }) {
      const result = await check(classified.value, {
        ...options, fast, ...(!fast ? { observationHostname: classified.inputHostname } : {}),
      });
      return {
        applicable: true,
        domain: classified.value,
        inputHostname: classified.inputHostname,
        registrableDomain: classified.registrableDomain,
        isSubdomain: classified.isSubdomain,
        ...result,
      };
    },
  };
}
