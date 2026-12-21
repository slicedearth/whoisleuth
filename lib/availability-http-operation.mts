import { classifyQuery } from './classify.mts';
import type { checkDomainAvailability } from './availability.mts';
import type { NetworkFeaturePolicy } from './feature-policy.mts';

function immediate(status: 200 | 400, body: { error: string } | { applicable: false; type: string }) {
  return { collect: false as const, status, body };
}

/** Keep registration authority at the apex. Only Deep can collect service
 * observations for the submitted hostname; Fast keeps its original budget. */
export function prepareAvailabilityHttpOperation(
  params: Readonly<Record<string, unknown>>,
  rawQuery?: string,
  multiple?: Readonly<Record<string, readonly string[] | undefined>> | null,
) {
  const raw = rawQuery === undefined ? null : new URLSearchParams(rawQuery);
  const single = (key: string) => {
    const listed = multiple?.[key];
    const values = raw?.getAll(key) ?? listed;
    const value = values ? values[0] : params[key];
    if (values && values.length > 1 || listed && (listed.length !== 1 || typeof listed[0] !== 'string' || listed[0] !== value)
      || params[key] !== undefined && params[key] !== value) return null;
    return value;
  };
  const query = single('q'), mode = single('fast');
  if (query === null || mode !== undefined && mode !== '1' && mode !== 'true' && mode !== '0' && mode !== 'false') {
    return immediate(400, { error: 'Supply one query and at most one fast value (1, true, 0 or false).' });
  }
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) return immediate(400, { error: 'Missing query parameter "q"' });
  let classified;
  try { classified = classifyQuery(q); }
  catch { return immediate(400, { error: 'Invalid query' }); }
  if (classified.type !== 'domain') return immediate(200, { applicable: false, type: classified.type });

  const fast = mode === '1' || mode === 'true';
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
