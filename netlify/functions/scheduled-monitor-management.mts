// Authenticated browser-management boundary for optional hosted monitoring.
// GET returns only the bounded public projection. POST requires a same-origin
// browser request and accepts one strict management command. Blob construction
// remains fail-closed behind the complete opt-in configuration.

import { getStore } from '@netlify/blobs';
import { isTrustedOrigin, NETLIFY_REQUEST_ORIGIN_CONTEXT } from '../../lib/auth.mts';
import {
  json,
  netlifyJsonToResponse,
  readRequestTextCapped,
} from '../../lib/http.mts';
import { guardNetlifyNetworkRequest } from '../../lib/netlify-network-guard.mts';
import { boundedNetlifyBlobFetch } from '../../lib/netlify-versioned-text-store.mts';
import {
  checkScheduledMonitorManagementRateLimit,
} from '../../lib/rate-limit.mts';
import { SCHEDULED_MONITOR_STORE_NAME } from '../../lib/scheduled-monitor-configuration.mts';
import {
  executeScheduledMonitorManagement, MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES,
  monitorManagementBodyFailure, monitorManagementUnavailable, SCHEDULED_MONITOR_NO_STORE as NO_STORE_HEADERS,
  type MonitorManagementOptions,
} from '../../lib/scheduled-monitor-management-http.mts';
import type { NetlifyFunctionEvent } from '../../lib/netlify-function-types.mts';
import { createNetlifyBlobVersionedTextStore, type NetlifyBlobStore } from '../../lib/scheduled-monitor-netlify-store.mts';

type BlobStoreFactory = (name: string, options: { fetch: typeof globalThis.fetch }) => NetlifyBlobStore;
type ManagementDeployContext = {
  context?: unknown;
  published?: unknown;
};
type ManagementRequestContext = {
  deploy?: ManagementDeployContext | null;
};
type ManagementFunctionOptions = Omit<MonitorManagementOptions, 'openStore'> & {
  blobStoreFactory?: BlobStoreFactory;
};

function noStoreResponse(response: ReturnType<typeof json>) {
  return {
    ...response,
    headers: { ...response.headers, ...NO_STORE_HEADERS },
  };
}

function scheduledMonitorManagementAdmission(event: NetlifyFunctionEvent) {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') {
    return json(405, {
      error: 'Method not allowed',
      errorCode: 'METHOD_NOT_ALLOWED',
    }, { ...NO_STORE_HEADERS, Allow: 'GET, POST' });
  }
  const guard = guardNetlifyNetworkRequest(event);
  if (guard.response) return noStoreResponse(guard.response);
  if (event.httpMethod === 'POST' && !isTrustedOrigin(event.headers, NETLIFY_REQUEST_ORIGIN_CONTEXT)) {
    return json(403, {
      error: 'Cross-site request blocked',
      errorCode: 'CROSS_SITE_REQUEST_BLOCKED',
    }, NO_STORE_HEADERS);
  }
  const rate = checkScheduledMonitorManagementRateLimit(guard.sessionKey || 'missing-session');
  if (!rate.allowed) {
    return json(429, {
      error: 'Too many hosted monitoring requests. Please try again later.',
      errorCode: 'RATE_LIMITED',
    }, {
      ...NO_STORE_HEADERS,
      'Retry-After': String(rate.retryAfterSeconds),
    });
  }
  return null;
}

async function executeScheduledMonitorManagementFunction(
  event: NetlifyFunctionEvent,
  options: ManagementFunctionOptions = {},
  requestSignal?: AbortSignal,
) {
  const storeFactory = options.blobStoreFactory || ((name: string, transport: { fetch: typeof fetch }) => getStore({ name, ...transport }));
  return executeScheduledMonitorManagement(event.httpMethod === 'POST' ? 'POST' : 'GET', event.body || '', {
    ...options,
    openStore: signal => createNetlifyBlobVersionedTextStore(storeFactory(SCHEDULED_MONITOR_STORE_NAME, { fetch: boundedNetlifyBlobFetch(signal) })),
  }, requestSignal);
}

async function runScheduledMonitorManagementFunction(
  event: NetlifyFunctionEvent,
  options: ManagementFunctionOptions = {},
) {
  const rejected = scheduledMonitorManagementAdmission(event);
  return rejected ?? executeScheduledMonitorManagementFunction(event, options);
}

async function runScheduledMonitorManagementRequest(
  request: Request,
  context: ManagementRequestContext = {},
  options: ManagementFunctionOptions = {},
) {
  // Site-wide Blob stores are shared across deploy contexts. Require positive
  // published-deploy provenance before reading the request body, authenticating
  // it, or constructing a store so inherited preview credentials cannot expose
  // or mutate production monitoring state.
  if (context.deploy?.published !== true) {
    return netlifyJsonToResponse(monitorManagementUnavailable('Hosted monitoring management is available only on the published deployment.'));
  }
  const headerEvent: NetlifyFunctionEvent = {
    httpMethod: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    body: null,
  };
  const rejected = scheduledMonitorManagementAdmission(headerEvent);
  if (rejected) return netlifyJsonToResponse(rejected);
  const bodyResult = request.method === 'POST'
    ? await readRequestTextCapped(request, MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES)
    : { status: 'ok' as const, body: '' };
  if (bodyResult.status !== 'ok') return netlifyJsonToResponse(monitorManagementBodyFailure(bodyResult.status));
  const event: NetlifyFunctionEvent = {
    ...headerEvent,
    body: request.method === 'POST' ? bodyResult.body : null,
  };
  return netlifyJsonToResponse(await executeScheduledMonitorManagementFunction(event, options, request.signal));
}

export default async function scheduledMonitorManagementHandler(
  request: Request,
  context: ManagementRequestContext = {},
) {
  return runScheduledMonitorManagementRequest(request, context);
}

// Keep this entry point on the modern Fetch-handler boundary. Exporting a
// Lambda-compatible `handler` alongside the default export makes Netlify pick
// the legacy runtime, which does not provide the Blob context used by getStore.
export {
  MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES,
  runScheduledMonitorManagementFunction,
  runScheduledMonitorManagementRequest,
};
export type {
  BlobStoreFactory,
  ManagementDeployContext,
  ManagementFunctionOptions,
  ManagementRequestContext,
};
