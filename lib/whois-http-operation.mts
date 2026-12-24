import { prepareRegistrationHttpQuery } from './registration-http-query.mts';
import type { buildWhoisChain, parseWhoisChain } from './whois.mts';

/** Keep projection separate so a disconnected request does not parse a chain. */
export function prepareWhoisHttpOperation(input: string) {
  const prepared = prepareRegistrationHttpQuery(input);
  if (!prepared.ok) return prepared;
  const { classified, identity } = prepared;
  return {
    ok: true as const,
    collect(buildChain: typeof buildWhoisChain, signal?: AbortSignal) {
      return signal ? buildChain(classified.value, { signal }) : buildChain(classified.value);
    },
    response(chain: Awaited<ReturnType<typeof buildWhoisChain>>, parseChain: typeof parseWhoisChain) {
      return {
        ...identity, chain,
        parsed: parseChain(chain, classified.type === 'domain' ? classified.registrableDomain ?? classified.value : undefined),
        generatedAt: new Date().toISOString(),
      };
    },
  };
}
