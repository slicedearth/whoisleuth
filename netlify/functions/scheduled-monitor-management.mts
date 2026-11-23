// Authenticated browser-management boundary for optional hosted monitoring.
// GET returns only the bounded public projection. POST requires a same-origin
// browser request and accepts one strict management command. Blob construction
// remains fail-closed behind the complete opt-in configuration.

import { getStore } from '@netlify/blobs';
import { isTrustedOrigin, NETLIFY_REQUEST_ORIGIN_CONTEXT } from '../../lib/auth.mts';
import { ScheduledMonitorStateUnreadableError } from '../../lib/scheduled-monitor-crypto.mts';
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
import {
  createScheduledMonitorManager,
  MANAGEMENT_ERROR_CODES,
  ScheduledMonitorManagementError,
} from '../../lib/scheduled-monitor-management.mts';
import {
  SCHEDULED_MONITOR_STORE_NAME,
  scheduledMonitorRuntimeConfiguration,
} from '../../lib/scheduled-monitor-configuration.mts';
import {
  createScheduledMonitorRepository,
  SCHEDULED_MONITOR_UNAVAILABLE_CODE,
  ScheduledMonitorUnavailableError,
} from '../../lib/scheduled-monitor-runtime.mts';
import type { NetlifyFunctionEvent } from '../../lib/netlify-function-types.mts';
import type { NetlifyBlobStore } from '../../lib/scheduled-monitor-netlify-store.mts';
import type { EnvironmentInput } from '../../lib/scheduled-monitor-configuration.mts';

type BlobStoreFactory = (name: string, options: { fetch: typeof globalThis.fetch }) => NetlifyBlobStore;
type ManagementDeployContext = {
  context?: unknown;
  published?: unknown;
};
type ManagementRequestContext = {
  deploy?: ManagementDeployContext | null;
};
type ManagementFunctionOptions = {
  env?: EnvironmentInput | null;
  blobStoreFactory?: BlobStoreFactory;
  now?: () => number;
  randomUUID?: () => string;
};
const MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES = 1024 * 1024;
// Leave room for the response before the browser's 20-second request deadline.
const MANAGEMENT_STORAGE_TIMEOUT_MS = 15_000;
const NO_STORE_HEADERS = Object.freeze({ 'Cache-Control': 'no-store' });
const MANAGEMENT_STATUS = Object.freeze({
  [MANAGEMENT_ERROR_CODES.INVALID_REQUEST]: 400,
  [MANAGEMENT_ERROR_CODES.NOT_FOUND]: 404,
  [MANAGEMENT_ERROR_CODES.NAME_CONFLICT]: 409,
  [MANAGEMENT_ERROR_CODES.LIMIT_REACHED]: 409,
  [MANAGEMENT_ERROR_CODES.CAPACITY_EXCEEDED]: 409,
});

function configuredManager(options: ManagementFunctionOptions, signal: AbortSignal) {
  const env = options.env === undefined ? process.env : options.env;
  const configuration = scheduledMonitorRuntimeConfiguration(env);
  if (configuration.status !== 'ready') {
    throw new ScheduledMonitorUnavailableError(
      configuration.reason || 'Scheduled monitoring is unavailable.',
    );
  }
  const storeFactory = options.blobStoreFactory || ((name, transport) => getStore({ name, ...transport }));
  const blobStore = storeFactory(SCHEDULED_MONITOR_STORE_NAME, { fetch: boundedNetlifyBlobFetch(signal) });
  const repository = createScheduledMonitorRepository({ env, blobStore });
  return createScheduledMonitorManager({
    repository,
    ...(options.now ? { now: options.now } : {}),
    ...(options.randomUUID ? { randomUUID: options.randomUUID } : {}),
  });
}

function noStoreResponse(response: ReturnType<typeof json>) {
  return {
    ...response,
    headers: { ...response.headers, ...NO_STORE_HEADERS },
  };
}

function managementErrorResponse(error: unknown) {
  if (error instanceof ScheduledMonitorStateUnreadableError) {
    return json(503, {
      error: 'Stored monitoring data cannot be opened with the current configuration. The deployment operator must check the data key and namespace or follow the recovery/reset procedure in the operations guide. No stored data was changed.',
      errorCode: 'SCHEDULED_MONITOR_STATE_UNREADABLE',
    }, NO_STORE_HEADERS);
  }
  if (error instanceof ScheduledMonitorManagementError) {
    return json(MANAGEMENT_STATUS[error.code] || 400, {
      error: error.message,
      errorCode: error.code,
    }, NO_STORE_HEADERS);
  }
  if (error instanceof ScheduledMonitorUnavailableError) {
    return json(503, {
      error: error.message,
      errorCode: SCHEDULED_MONITOR_UNAVAILABLE_CODE,
    }, NO_STORE_HEADERS);
  }
  return json(503, {
    error: 'Scheduled monitoring storage is temporarily unavailable.',
    errorCode: SCHEDULED_MONITOR_UNAVAILABLE_CODE,
  }, NO_STORE_HEADERS);
}

function nonPublishedDeployResponse() {
  return json(503, {
    error: 'Hosted monitoring management is available only on the published deployment.',
    errorCode: SCHEDULED_MONITOR_UNAVAILABLE_CODE,
  }, NO_STORE_HEADERS);
}

function requestTooLargeResponse() {
  return json(413, {
    error: 'Scheduled monitoring requests are limited to 1 MiB.',
    errorCode: 'REQUEST_TOO_LARGE',
  }, NO_STORE_HEADERS);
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
  const deadline = AbortSignal.timeout(MANAGEMENT_STORAGE_TIMEOUT_MS);
  const signal = requestSignal ? AbortSignal.any([requestSignal, deadline]) : deadline;
  try {
    signal.throwIfAborted();
    let command: unknown;
    if (event.httpMethod === 'POST') {
      const body = event.body || '';
      if (Buffer.byteLength(body, 'utf8') > MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES) {
        return json(413, {
          error: 'Scheduled monitoring requests are limited to 1 MiB.',
          errorCode: 'REQUEST_TOO_LARGE',
        }, NO_STORE_HEADERS);
      }
      try {
        command = JSON.parse(body);
      } catch {
        return json(400, {
          error: 'Invalid request body',
          errorCode: MANAGEMENT_ERROR_CODES.INVALID_REQUEST,
        }, NO_STORE_HEADERS);
      }
    }
    const manager = configuredManager(options, signal);
    return event.httpMethod === 'GET'
      ? json(200, await manager.read({ signal }), NO_STORE_HEADERS)
      : json(200, await manager.execute(command, { signal }), NO_STORE_HEADERS);
  } catch (error) {
    if (signal.aborted) {
      return json(503, {
        error: event.httpMethod === 'GET'
          ? 'Hosted monitoring could not finish reading the stored watchlists.'
          : 'The hosted update was not confirmed. Refresh hosted monitoring before trying again.',
        errorCode: SCHEDULED_MONITOR_UNAVAILABLE_CODE,
      }, NO_STORE_HEADERS);
    }
    return managementErrorResponse(error);
  }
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
    return netlifyJsonToResponse(nonPublishedDeployResponse());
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
  if (bodyResult.status === 'too_large') {
    return netlifyJsonToResponse(requestTooLargeResponse());
  }
  if (bodyResult.status === 'invalid_encoding') {
    return netlifyJsonToResponse(json(400, {
      error: 'Invalid request body',
      errorCode: MANAGEMENT_ERROR_CODES.INVALID_REQUEST,
    }, NO_STORE_HEADERS));
  }
  if (bodyResult.status === 'timed_out' || bodyResult.status === 'aborted') {
    return netlifyJsonToResponse(json(408, {
      error: 'Request body read timed out',
      errorCode: 'REQUEST_TIMEOUT',
    }, NO_STORE_HEADERS));
  }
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
