import { getStore } from '@netlify/blobs';
import { guardNetlifyNetworkRequest } from '../../lib/netlify-network-guard.mts';
import { json, netlifyJsonToResponse, withNetlifyFetchApiErrorBoundary } from '../../lib/http.mts';
import { createRateLimitChecker } from '../../lib/rate-limit.mts';
import { parseEditionState } from '../../lib/retained-source-channel.mts';
import { admitRetainedSourceData } from '../../lib/retained-source-data.mts';
import { retainedSourcesEnabled, retainedSourceStoreFactory } from '../../lib/retained-source-netlify.mts';
import { SOURCE_EDITION_DIGEST_HEADER } from '../../packages/contracts/retained-source-edition.mts';

export const config = {
  path: '/api/infrastructure-edition',
  rateLimit: { windowLimit: 30, windowSize: 600, aggregateBy: ['ip', 'domain'] },
};

type Context = { deploy?: { context?: unknown } };

export function createInfrastructureEditionHandler({
  openStore = retainedSourceStoreFactory(getStore),
  enabled = process.env.RETAINED_SOURCE_EDITIONS,
  now = () => new Date(),
} = {}) {
  const checkReadLimit = createRateLimitChecker({ limit: 10, windowMs: 60_000 });
  return withNetlifyFetchApiErrorBoundary(async (request: Request, context?: Context): Promise<Response> => {
    const guard = guardNetlifyNetworkRequest({ httpMethod: request.method, headers: Object.fromEntries(request.headers) }, undefined, ['GET']);
    if (guard.response) return netlifyJsonToResponse(guard.response);
    if (new URL(request.url).search) return netlifyJsonToResponse(json(400, { error: 'Source edition requests accept no parameters.' }));
    if (!retainedSourcesEnabled(context, enabled)) {
      return netlifyJsonToResponse(json(404, { error: 'Hosted source editions are not enabled here.' }));
    }
    const limit = checkReadLimit(guard.sessionKey || 'authenticated');
    if (!limit.allowed) {
      return netlifyJsonToResponse(json(429, { error: 'Please wait before requesting another edition.' }, { 'Retry-After': String(limit.retryAfterSeconds) }));
    }
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(1_200)]);
      const stored = await openStore(signal).read('state/infrastructure', { signal });
      const file = parseEditionState(stored.value).current;
      if (!file) return netlifyJsonToResponse(json(404, { error: 'No infrastructure edition has been activated.' }));
      const edition = await admitRetainedSourceData(file, 'infrastructure', now());
      signal.throwIfAborted();
      if (!edition.current) return netlifyJsonToResponse(json(409, { error: 'The hosted infrastructure edition is outside its review window.' }));
      return new Response(file.text, { headers: json(200, null, { [SOURCE_EDITION_DIGEST_HEADER]: file.digest }).headers });
    } catch {
      return netlifyJsonToResponse(json(503, { error: 'The active infrastructure edition could not be verified.' }));
    }
  }, 'INFRASTRUCTURE_EDITION_FAILED');
}

export default createInfrastructureEditionHandler();
