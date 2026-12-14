import type { Express, Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { isCtQueryError, normalizeCtQuery } from '../../packages/analysis/ct-query.mts';
import { normaliseResolverComparisonRequest } from '../../packages/evidence/resolver-comparison.mts';
import { normaliseWebArchiveRequest } from '../../packages/evidence/web-archive-history.mts';
import { checkDomainAvailability } from '../availability.mts';
import { prepareAvailabilityHttpOperation } from '../availability-http-operation.mts';
import { ctCollectionErrorResponse, searchCertificateTransparency } from '../ct-search.mts';
import { checkDomainPosture } from '../domain-posture.mts';
import { prepareDomainPostureHttpOperation } from '../domain-posture-http-operation.mts';
import { networkFeaturePolicy, type NetworkFeaturePolicy } from '../feature-policy.mts';
import { readRequestTextCapped } from '../http.mts';
import { LOOKUP_ERROR_CODES, runUnifiedLookup } from '../lookup.mts';
import { prepareLookupHttpOperation, type LookupHttpDependencies } from '../lookup-http-operation.mts';
import { createLookupProgressBody, LOOKUP_PROGRESS_CONTENT_TYPE } from '../lookup-progress-http.mts';
import { createLookupHttpResponse } from '../lookup-response-contract.mts';
import { MAX_LOOKUP_SELECTION_BODY_BYTES } from '../lookup-selected-request.mts';
import { operationBudgetTargetFor } from '../operation-budget.mts';
import { fetchRdapRecord } from '../rdap.mts';
import { prepareRdapHttpOperation } from '../rdap-http-operation.mts';
import { RdapNameserverSearchInputError, searchRdapNameserver } from '../rdap-nameserver-search.mts';
import { collectResolverComparison } from '../resolver-comparison.mts';
import { createRetainedLookupSourceReader } from '../retained-source-reader.mts';
import { collectWebArchiveHistory } from '../web-archive-history.mts';
import { buildWhoisChain, parseWhoisChain } from '../whois.mts';
import { prepareWhoisHttpOperation } from '../whois-http-operation.mts';
import { parseDomainFeedOperation, executeDomainFeedOperation } from './domain-feed-client.mts';
import { DOMAIN_FEED_BODY_BYTES } from './domain-feed-config.mts';
import { createPortableOperationStore, portableOperationDirectory } from './portable-operation-state.mts';
import {
  apiRateLimit, requireAuth, requireFeature, requireNetworkRequestAdmission, sendUnexpectedApiError, withExpressOperationBudget,
  type RequestLike,
} from './standalone-request-boundary.mts';

export type NetworkRouteServices = LookupHttpDependencies & Readonly<{
  fetchRdapRecord: typeof fetchRdapRecord;
  searchRdapNameserver: typeof searchRdapNameserver;
  buildWhoisChain: typeof buildWhoisChain;
  parseWhoisChain: typeof parseWhoisChain;
  checkDomainAvailability: typeof checkDomainAvailability;
  searchCertificateTransparency: typeof searchCertificateTransparency;
  checkDomainPosture: typeof checkDomainPosture;
  collectResolverComparison?: typeof collectResolverComparison;
  collectWebArchiveHistory?: typeof collectWebArchiveHistory;
  executeDomainFeedOperation?: typeof executeDomainFeedOperation;
}>;

function queryText(value: unknown): string {
  return value ? String(value).trim() : '';
}

// Express also dispatches HEAD to GET handlers. It must not start collection.
function rejectNonGetCollection(req: RequestLike, res: Response): boolean {
  if (req.method === 'GET') return false;
  res.setHeader('Allow', 'GET');
  res.status(405).json({ error: 'Method not allowed.' });
  return true;
}

const operationDirectory = portableOperationDirectory();
const DEFAULT_NETWORK_ROUTE_SERVICES: NetworkRouteServices = Object.freeze({
  runUnifiedLookup,
  createLookupHttpResponse,
  fetchRdapRecord,
  searchRdapNameserver,
  buildWhoisChain,
  parseWhoisChain,
  checkDomainAvailability,
  searchCertificateTransparency,
  checkDomainPosture,
  collectResolverComparison,
  collectWebArchiveHistory,
  ...(operationDirectory !== null && process.env.RETAINED_SOURCE_EDITIONS === '1' ? {
    readSourceEditions: createRetainedLookupSourceReader(() => createPortableOperationStore(operationDirectory, 'sources')),
  } : {}),
});

export function registerNetworkApiRoutes(
  target: Express,
  services: NetworkRouteServices = DEFAULT_NETWORK_ROUTE_SERVICES,
): void {
  target.get('/api/resolver-compare', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('resolver_comparison'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    let request;
    try { request = normaliseResolverComparisonRequest(req.query.q, req.query.resolvers); }
    catch { return res.status(400).json({ error: 'Select one hostname and two supported resolvers.' }); }
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('resolver_comparison'), async signal => {
      try {
        const report = await (services.collectResolverComparison ?? collectResolverComparison)(request.hostname, request.resolvers, { signal });
        if (!signal.aborted) res.json(report);
      } catch { if (!signal.aborted) sendUnexpectedApiError(res); }
    });
  });
  target.get('/api/web-archive-history', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('web_archive_history'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    let request;
    try { request = normaliseWebArchiveRequest(req.query.q); }
    catch { return res.status(400).json({ error: 'Select one domain name.' }); }
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('web_archive_history'), async signal => {
      try {
        const report = await (services.collectWebArchiveHistory ?? collectWebArchiveHistory)(request.domain, { signal });
        if (!signal.aborted) res.json(report);
      } catch { if (!signal.aborted) sendUnexpectedApiError(res); }
    });
  });
  target.post('/api/domain-feed', apiRateLimit, requireAuth, requireNetworkRequestAdmission,
    (req, res, next) => {
      if ((req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')
        || req.headers['content-type']?.split(';')[0] !== 'application/json') { res.status(415).json({ error: 'Use uncompressed JSON.' }); return; }
      next();
    },
    async (req, res, next) => {
      const controller = new AbortController();
      const aborted = () => controller.abort();
      req.once('aborted', aborted);
      res.once('close', aborted);
      try {
        const read = await readRequestTextCapped({ body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
          headers: new Headers(req.headers['content-length'] ? { 'content-length': req.headers['content-length'] } : {}),
          signal: controller.signal }, DOMAIN_FEED_BODY_BYTES, 5000);
        if (read.status !== 'ok') {
          if (res.destroyed) return;
          res.setHeader('Connection', 'close');
          res.once('finish', () => req.destroy());
          res.status(read.status === 'too_large' ? 413 : read.status === 'invalid_encoding' ? 400 : 408).json({ error: 'Feed request body could not be read.' });
          return;
        }
        try { req.body = JSON.parse(read.body); }
        catch { res.status(400).json({ error: 'Invalid domain feed request.' }); return; }
        next();
      } finally { req.off('aborted', aborted); res.off('close', aborted); }
    }, async (req, res) => {
      let operation;
      try { operation = parseDomainFeedOperation(req.body); }
      catch { return res.status(400).json({ error: 'Invalid domain feed request.' }); }
      return withExpressOperationBudget(req, res, operationBudgetTargetFor('domain_feed_search'), async signal => {
        const reply = await (services.executeDomainFeedOperation ?? executeDomainFeedOperation)(operation, { signal });
        if (!signal.aborted) res.status(reply.status).json(reply.body);
      });
    });
  target.all('/api/domain-feed', apiRateLimit, requireAuth, requireNetworkRequestAdmission, (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
  });
  const handleLookup = async (req: Request & { networkFeaturePolicy?: NetworkFeaturePolicy }, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed.' });
    }
    const queryAt = req.url.indexOf('?');
    const operation = prepareLookupHttpOperation({ params: new URLSearchParams(queryAt < 0 ? '' : req.url.slice(queryAt + 1)), method: req.method,
      contentType: req.headers['content-type'], accept: req.headers.accept, body: req.body,
      featurePolicy: req.networkFeaturePolicy ?? networkFeaturePolicy() });
    if (!operation.ok) return res.status(operation.status).json(operation.body);
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('lookup', operation.options), async (signal) => {
      try {
        if (operation.streaming) {
          const controller = new AbortController();
          const stream = createLookupProgressBody({ sources: operation.sources, signal: AbortSignal.any([signal, controller.signal]),
            run: (settled, signal) => operation.run(services, signal, settled) });
          res.setHeader('Content-Type', `${LOOKUP_PROGRESS_CONTENT_TYPE}; charset=utf-8`);
          res.setHeader('Cache-Control', 'no-store');
          res.flushHeaders();
          try { await pipeline(Readable.fromWeb(stream.body as import('node:stream/web').ReadableStream<Uint8Array>), res); }
          finally { controller.abort(); await stream.completion; }
        } else {
          const result = await operation.run(services, signal);
          if (!signal.aborted) res.json(result);
        }
      } catch {
        if (!res.headersSent && !res.destroyed) sendUnexpectedApiError(res, LOOKUP_ERROR_CODES.LOOKUP_FAILED);
      }
    });
  };
  const lookupGuards = [apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('lookup')];
  target.get('/api/lookup', ...lookupGuards, handleLookup);
  target.post('/api/lookup', ...lookupGuards, async (req, res, next) => {
    if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity') {
      res.status(415).json({ error: 'Selected URL requests must use uncompressed JSON.' }); return;
    }
    const controller = new AbortController();
    const aborted = () => controller.abort();
    req.once('aborted', aborted);
    try {
      const body = await readRequestTextCapped({
        body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
        headers: new Headers(req.headers['content-length'] ? { 'content-length': req.headers['content-length'] } : {}),
        signal: controller.signal,
      }, MAX_LOOKUP_SELECTION_BODY_BYTES);
      if (body.status !== 'ok') {
        if (res.destroyed) return;
        res.setHeader('Connection', 'close');
        res.once('finish', () => req.destroy());
        res.status(body.status === 'too_large' ? 413 : body.status === 'invalid_encoding' ? 400 : 408)
          .json({ error: body.status === 'too_large' ? 'Selected URL request is too large.' : body.status === 'invalid_encoding' ? 'Invalid request encoding.' : 'Request body read timed out.' });
        return;
      }
      req.body = body.body;
      next();
    } catch (error) { next(error); }
    finally { req.off('aborted', aborted); }
  }, handleLookup);

  target.get('/api/rdap', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('rdap'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    const prepared = prepareRdapHttpOperation(queryText(req.query.q));
    if (!prepared.ok) return res.status(prepared.status).json(prepared.body);
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('rdap'), async (signal) => {
      try {
        const record = await prepared.collect(services.fetchRdapRecord, signal);
        if (signal.aborted) return;
        const reply = prepared.response(record);
        res.status(reply.status).json(reply.body);
      } catch (err) {
        sendUnexpectedApiError(res);
      }
    });
  });

  target.get('/api/rdap-nameserver-search', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('rdap_nameserver_search'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('rdap_nameserver_search'), async (signal) => {
      try {
        const result = await services.searchRdapNameserver(
          queryText(req.query.nameserver),
          queryText(req.query.scope),
          { signal },
        );
        if (signal.aborted) return;
        return res.status(200).json(result);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RdapNameserverSearchInputError) {
          return res.status(400).json({ error: error.message, errorCode: error.code });
        }
        return sendUnexpectedApiError(res);
      }
    });
  });

  target.get('/api/whois', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('whois'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    const prepared = prepareWhoisHttpOperation(queryText(req.query.q));
    if (!prepared.ok) return res.status(prepared.status).json(prepared.body);
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('whois'), async (signal) => {
      try {
        const chain = await prepared.collect(services.buildWhoisChain, signal);
        if (signal.aborted) return;
        res.json(prepared.response(chain, services.parseWhoisChain));
      } catch (err) {
        sendUnexpectedApiError(res);
      }
    });
  });

  target.get('/api/availability', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('availability'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    const prepared = prepareAvailabilityHttpOperation({ q: queryText(req.query.q), fast: req.query.fast });
    if (!prepared.collect) return res.status(prepared.status).json(prepared.body);
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('availability', { fast: prepared.fast }), async (signal) => {
      try {
        const result = await prepared.run(services.checkDomainAvailability, {
          signal,
          ...(req.networkFeaturePolicy ? { featurePolicy: req.networkFeaturePolicy } : {}),
        });
        if (!signal.aborted) res.json(result);
      } catch (err) {
        sendUnexpectedApiError(res);
      }
    });
  });

  target.get('/api/ct-search', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('certificate_transparency'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    let q: string;
    try {
      q = normalizeCtQuery(req.query.q);
    } catch (error) {
      if (isCtQueryError(error)) return res.status(400).json({ error: error.message, errorCode: error.code });
      throw error;
    }
    if (!q) return res.status(400).json({ error: 'Missing query parameter "q"', errorCode: 'MISSING_QUERY' });

    return withExpressOperationBudget(req, res, operationBudgetTargetFor('certificate_transparency'), async (signal) => {
      try {
        const result = await services.searchCertificateTransparency(q, { signal });
        if (signal.aborted) return;
        res.json({ keyword: q, ...result });
      } catch (err) {
        if (signal.aborted) return;
        const expected = ctCollectionErrorResponse(err);
        if (expected) return res.status(expected.statusCode).json(expected.body);
        sendUnexpectedApiError(res);
      }
    });
  });

  target.get('/api/domain-posture', apiRateLimit, requireAuth, requireNetworkRequestAdmission, requireFeature('domain_posture'), async (req: RequestLike, res: Response) => {
    if (rejectNonGetCollection(req, res)) return;
    const prepared = prepareDomainPostureHttpOperation({
      ...req.query, q: queryText(req.query.q), mailProfile: queryText(req.query.mailProfile),
    });
    if (!prepared.ok) return res.status(prepared.status).json(prepared.body);
    return withExpressOperationBudget(req, res, operationBudgetTargetFor('domain_posture'), async (signal) => {
      try {
        const result = await prepared.run(services.checkDomainPosture, signal);
        if (!signal.aborted) res.json(result);
      } catch (err) {
        sendUnexpectedApiError(res);
      }
    });
  });
}
