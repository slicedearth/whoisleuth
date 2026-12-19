import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import type { Response } from 'express';
import {
  COOKIE_NAME, type RequestOriginContext, isPermittedAuthenticatedNetworkRequest,
  isValidSessionToken, parseCookies, sessionFingerprintFromCookieHeader,
} from '../auth.mts';
import { featureDisabledError, networkFeaturePolicy, type NetworkFeatureId, type NetworkFeaturePolicy } from '../feature-policy.mts';
import { apiUnexpectedErrorResponse, readRequestTextCapped } from '../http.mts';
import { LOOKUP_ERROR_CODES } from '../lookup.mts';
import {
  defaultOperationBudget, operationBudgetError, operationBudgetHttpStatus, runWithOperationBudget, operationBudgetTargetFor,
} from '../operation-budget.mts';
import {
  checkApiRateLimit, getClientIp, getForwardedProtocol, trustsForwardedHeaders, type RateLimitChecker,
} from '../rate-limit.mts';
import { strictHeader } from '../request-header-facts.mts';

// Cancelling a web reader backed by IncomingMessage destroys the socket.
// Isolate cancellation, then let the HTTP server close after the error reply.
export async function readStandaloneBody(req: IncomingMessage, res: Response, signal: AbortSignal, limit: number, timeout?: number) {
  const body = req.pipe(new PassThrough());
  try {
    const result = await readRequestTextCapped({
      body: Readable.toWeb(body, { strategy: { highWaterMark: 0 } }) as ReadableStream<Uint8Array>,
      headers: new Headers(req.headers['content-length'] ? { 'content-length': req.headers['content-length'] } : {}),
      signal,
    }, limit, timeout);
    if (result.status !== 'ok' && !res.destroyed) res.setHeader('Connection', 'close');
    return result;
  } finally {
    req.unpipe(body);
    body.destroy();
  }
}

type RequestLike = {
  method?: string;
  protocol: string;
  headers: IncomingHttpHeaders;
  socket?: { remoteAddress?: string | null | undefined } | undefined;
  body?: unknown;
  query: Record<string, unknown>;
  path: string;
  networkFeaturePolicy?: NetworkFeaturePolicy | undefined;
};

type ResponseLike = {
  headersSent?: boolean;
  destroyed?: boolean;
  setHeader: (name: string, value: string) => unknown;
  status: (statusCode: number) => ResponseLike;
  json: (body: unknown) => unknown;
  redirect: (statusCode: number, path: string) => unknown;
};

type Next = () => void;
type OperationTarget = ReturnType<typeof operationBudgetTargetFor>;

// True when the request actually arrived over HTTPS - directly, or via a
// reverse proxy that sets the standard forwarded-proto header - so the
// session cookie only gets the Secure attribute when it'll actually work.
// A plain `npm start` on localhost is http, so this must stay conditional
// rather than always true.
function isHttps(req: RequestLike): boolean {
  return req.protocol === 'https' || getForwardedProtocol(req.headers) === 'https';
}

// Preserve secure-cookie detection for existing reverse-proxy deployments
// that have not opted into trusting forwarded client identity. A forged
// value can only add Secure (fail closed); it cannot remove the attribute.
function usesSecureCookies(req: RequestLike): boolean {
  const forwarded = strictHeader(req.headers, 'x-forwarded-proto');
  return isHttps(req) || (forwarded.state === 'valid' && forwarded.value?.toLowerCase() === 'https');
}

function requestOriginContext(req: RequestLike): RequestOriginContext {
  return trustsForwardedHeaders()
    ? { protocol: req.protocol, trustForwardedProtocol: true }
    : { protocol: req.protocol };
}

function requireAuth(req: RequestLike, res: ResponseLike, next: Next) {
  const cookies = parseCookies(req.headers.cookie);
  if (!isValidSessionToken(cookies[COOKIE_NAME])) {
    return res.status(401).json({ error: 'Authentication required', errorCode: LOOKUP_ERROR_CODES.AUTH_REQUIRED });
  }
  next();
}

function requireNetworkRequestAdmission(req: RequestLike, res: ResponseLike, next: Next) {
  if (!isPermittedAuthenticatedNetworkRequest(req.headers, requestOriginContext(req))) {
    return res.status(403).json({ error: 'Cross-site network request blocked', errorCode: 'CROSS_SITE_REQUEST_BLOCKED' });
  }
  next();
}

function rateLimit(check: RateLimitChecker) {
  return (req: RequestLike, res: ResponseLike, next: Next) => {
    const identity = getClientIp(req.headers, req.socket && req.socket.remoteAddress);
    const { allowed, retryAfterSeconds } = check(identity);
    if (!allowed) {
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({ error: 'Too many requests. Please try again later.', errorCode: LOOKUP_ERROR_CODES.RATE_LIMITED });
    }
    next();
  };
}

const apiRateLimit = rateLimit(checkApiRateLimit);

function requireFeature(feature: NetworkFeatureId) {
  return (req: RequestLike, res: ResponseLike, next: Next) => {
    const policy = networkFeaturePolicy();
    const disabled = featureDisabledError(feature, policy);
    if (disabled) return res.status(503).json(disabled);
    req.networkFeaturePolicy = policy;
    next();
  };
}

async function withExpressOperationBudget<T>(
  req: RequestLike,
  res: Response,
  operationTarget: OperationTarget,
  callback: (signal: AbortSignal) => Promise<T>,
) {
  if (res.destroyed) return;
  const sessionKey = sessionFingerprintFromCookieHeader(req.headers.cookie);
  if (!sessionKey) {
    return res.status(401).json({ error: 'Authentication required', errorCode: LOOKUP_ERROR_CODES.AUTH_REQUIRED });
  }
  const controller = new AbortController();
  const closed = () => controller.abort();
  res.once('close', closed);
  if (res.destroyed) closed();
  try {
    const outcome = await runWithOperationBudget(defaultOperationBudget, operationTarget, sessionKey, () =>
      controller.signal.aborted ? undefined : callback(controller.signal));
    if (res.destroyed) return;
    if (!outcome.allowed) {
      res.setHeader('Retry-After', String(outcome.denial.retryAfterSeconds));
      return res.status(operationBudgetHttpStatus(outcome.denial)).json(operationBudgetError(outcome.denial));
    }
    return outcome.value;
  } finally {
    res.off('close', closed);
  }
}

function sendUnexpectedApiError(
  res: ResponseLike,
  errorCode: unknown = 'INTERNAL_ERROR',
) {
  if (res.destroyed || res.headersSent) return;
  const response = apiUnexpectedErrorResponse(errorCode);
  return res.status(response.statusCode).json(response.body);
}

export {
  apiRateLimit, isHttps, rateLimit, requestOriginContext, requireAuth, requireFeature,
  requireNetworkRequestAdmission, sendUnexpectedApiError, usesSecureCookies, withExpressOperationBudget,
};
export type { Next, RequestLike, ResponseLike };
