import type { Express, Response } from 'express';
import { Readable } from 'node:stream';
import { HOSTED_INFRASTRUCTURE_EDITION_PATH } from '../../packages/contracts/retained-source-edition.mts';
import { isTrustedOrigin, sessionFingerprintFromCookieHeader } from '../auth.mts';
import { json, readRequestTextCapped } from '../http.mts';
import { checkScheduledMonitorManagementRateLimit, createRateLimitChecker } from '../rate-limit.mts';
import { readInfrastructureEdition } from '../retained-infrastructure-response.mts';
import {
  executeScheduledMonitorManagement, MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES,
  monitorManagementBodyFailure, SCHEDULED_MONITOR_NO_STORE,
} from '../scheduled-monitor-management-http.mts';
import { createPortableOperationStore, portableOperationDirectory } from './portable-operation-state.mts';
import { apiRateLimit, requestOriginContext, requireAuth, requireNetworkRequestAdmission } from './standalone-request-boundary.mts';

function sendOperationResponse(res: Response, reply: ReturnType<typeof json>) {
  if (!res.destroyed && !res.headersSent) res.set(reply.headers).status(reply.statusCode).send(reply.body);
}

/** Optional single-host routes. No files or jobs are opened at registration. */
export function registerPortableOperationRoutes(target: Express, env: Record<string, unknown> = process.env): void {
  const directory = portableOperationDirectory(env);
  if (!directory) return;
  const guards = [apiRateLimit, requireAuth, requireNetworkRequestAdmission];
  const checkEditionLimit = createRateLimitChecker({ limit: 10, windowMs: 60_000 });
  const management = { env, openStore: () => createPortableOperationStore(directory, 'monitor') };
  target.all('/api/scheduled-monitor', ...guards, async (req, res) => {
    const method = req.method;
    res.set(SCHEDULED_MONITOR_NO_STORE);
    if (method !== 'GET' && method !== 'POST') {
      return sendOperationResponse(res, json(405, { error: 'Method not allowed', errorCode: 'METHOD_NOT_ALLOWED' }, { Allow: 'GET, POST' }));
    }
    if (method === 'POST' && !isTrustedOrigin(req.headers, requestOriginContext(req))) {
      return sendOperationResponse(res, json(403, { error: 'Cross-site request blocked', errorCode: 'CROSS_SITE_REQUEST_BLOCKED' }));
    }
    const rate = checkScheduledMonitorManagementRateLimit(sessionFingerprintFromCookieHeader(req.headers.cookie) ?? 'missing-session');
    if (!rate.allowed) return sendOperationResponse(res, json(429, {
      error: 'Too many hosted monitoring requests. Please try again later.', errorCode: 'RATE_LIMITED',
    }, { 'Retry-After': String(rate.retryAfterSeconds) }));
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    req.once('aborted', abort);
    try {
      let body = '';
      if (method === 'POST') {
        if ((req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')
          || req.headers['content-type']?.split(';')[0] !== 'application/json') {
          return sendOperationResponse(res, json(415, { error: 'Use uncompressed JSON.' }));
        }
        const read = await readRequestTextCapped({ body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
          headers: new Headers(req.headers['content-length'] ? { 'content-length': req.headers['content-length'] } : {}),
          signal: controller.signal }, MAX_SCHEDULED_MONITOR_MANAGEMENT_BODY_BYTES);
        if (read.status !== 'ok') {
          res.setHeader('Connection', 'close');
          res.once('finish', () => req.destroy());
          return sendOperationResponse(res, monitorManagementBodyFailure(read.status));
        }
        body = read.body;
      }
      return sendOperationResponse(res, await executeScheduledMonitorManagement(method, body, management, controller.signal));
    } finally {
      res.off('close', abort);
      req.off('aborted', abort);
    }
  });
  target.all(HOSTED_INFRASTRUCTURE_EDITION_PATH, ...guards, async (req, res) => {
    if (req.method !== 'GET') return sendOperationResponse(res, json(405, { error: 'Method not allowed' }, { Allow: 'GET' }));
    if (Object.keys(req.query).length) return sendOperationResponse(res, json(400, { error: 'Source edition requests accept no parameters.' }));
    if (env.RETAINED_SOURCE_EDITIONS !== '1') return sendOperationResponse(res, json(404, { error: 'Hosted source editions are not enabled here.' }));
    const rate = checkEditionLimit(sessionFingerprintFromCookieHeader(req.headers.cookie) ?? 'missing-session');
    if (!rate.allowed) return sendOperationResponse(res, json(429, { error: 'Please wait before requesting another edition.' }, { 'Retry-After': String(rate.retryAfterSeconds) }));
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      return sendOperationResponse(res, await readInfrastructureEdition(() => createPortableOperationStore(directory, 'sources'), controller.signal));
    } finally { res.off('close', abort); }
  });
}
