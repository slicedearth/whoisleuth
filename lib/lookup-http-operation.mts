import { classifyQuery } from './classify.mts';
import { parseCollectionFlag } from './http.mts';
import { runUnifiedLookup, LOOKUP_ERROR_CODES, type LookupOptions } from './lookup.mts';
import { createLookupHttpResponse, LOOKUP_INVALID_QUERY_MESSAGE } from './lookup-response-contract.mts';
import { parseLookupWebSelection } from './lookup-selected-request.mts';
import { plannedLookupProgressSources } from './lookup-source-progress.mts';
import { LOOKUP_PROGRESS_CONTENT_TYPE } from './lookup-progress-http.mts';
import type { NetworkFeaturePolicy } from './feature-policy.mts';
import type { LookupCollectionReceipt } from '../packages/evidence/lookup-collection-receipt.mts';
import type { LookupSourceEditions } from './retained-source-data.mts';

export type LookupHttpDependencies = Readonly<{
  runUnifiedLookup: typeof runUnifiedLookup;
  createLookupHttpResponse: typeof createLookupHttpResponse;
  readSourceEditions?: ((signal?: AbortSignal) => Promise<LookupSourceEditions>) | undefined;
}>;

const LOOKUP_PARAMETERS = new Set(['q', 'fast', 'compact', 'intelligence', 'malware', 'ioc', 'security_txt']);

/** Shared request decisions; authentication, body admission and leases remain transport-owned. */
export function prepareLookupHttpOperation(request: Readonly<{
  params: URLSearchParams;
  method: string;
  contentType?: unknown;
  accept?: unknown;
  body?: unknown;
  featurePolicy: NetworkFeaturePolicy;
}>) {
  const parameters = new Map<string, string>();
  for (const [key, value] of request.params) {
    if (!LOOKUP_PARAMETERS.has(key)) continue;
    // Do not allow a transport's duplicate handling to change which subject
    // or mode (and hence collectors) an analyst requested.
    if (parameters.has(key)) return {
      ok: false as const, status: 400,
      body: { error: 'Lookup parameters may be supplied only once.', errorCode: LOOKUP_ERROR_CODES.INVALID_QUERY },
    };
    parameters.set(key, value);
  }
  const q = parameters.get('q')?.trim() ?? '';
  if (!q) return { ok: false as const, status: 400, body: { error: 'Missing query parameter "q"', errorCode: LOOKUP_ERROR_CODES.MISSING_QUERY } };
  const fast = parseCollectionFlag(parameters.get('fast')), compact = parseCollectionFlag(parameters.get('compact'));
  if (fast === null || compact === null) return {
    ok: false as const, status: 400,
    body: { error: 'Use 1, true, 0 or false for fast and compact.', errorCode: LOOKUP_ERROR_CODES.INVALID_QUERY },
  };
  let classified;
  try { classified = classifyQuery(q); }
  catch { return { ok: false as const, status: 400, body: { error: LOOKUP_INVALID_QUERY_MESSAGE, errorCode: LOOKUP_ERROR_CODES.INVALID_QUERY } }; }
  const enabled = (key: string) => parameters.get(key) === '1' || parameters.get(key) === 'true';
  const options = {
    fast, compact, externalIntelligence: enabled('intelligence'),
    malwareHostIntelligence: enabled('malware'), malwareIocIntelligence: enabled('ioc'), securityTxt: enabled('security_txt'),
    featurePolicy: request.featurePolicy,
  };
  const selection = parseLookupWebSelection({ ...request, classified, fast: options.fast, compact: options.compact });
  if (!selection.ok) return { ok: false as const, status: selection.status, body: { error: selection.error } };
  const streaming = !options.fast && !options.compact && typeof request.accept === 'string'
    && request.accept.split(',').some(value => {
      const [type, ...parameters] = value.trim().toLowerCase().split(';');
      return type === LOOKUP_PROGRESS_CONTENT_TYPE && !parameters.some(parameter => /^\s*q\s*=\s*0(?:\.0*)?\s*$/u.test(parameter));
    });
  return {
    ok: true as const, streaming, options,
    sources: plannedLookupProgressSources(classified, options),
    async run(dependencies: LookupHttpDependencies, signal: AbortSignal, onSourceSettled?: LookupOptions['onSourceSettled']) {
      let collectionReceipt: LookupCollectionReceipt | undefined;
      // An edition is a retained public input, never a live refresh. Fast,
      // Compact and non-domain requests must not even open edition storage.
      const sourceEditions = classified.type === 'domain' && !options.fast && !options.compact
        ? await dependencies.readSourceEditions?.(signal) : undefined;
      signal.throwIfAborted();
      const result = await dependencies.runUnifiedLookup(classified, {
        ...options, signal, waitForStartedCollectors: true,
        ...(compact && !fast ? { includeCompactWhoisDates: true } : {}),
        ...(sourceEditions ? { sourceEditions } : {}),
        ...(!options.compact ? { onCollectionReceipt: (value: LookupCollectionReceipt) => { collectionReceipt = value; } } : {}),
        ...(onSourceSettled ? { onSourceSettled } : {}),
        ...(selection.selectedUrl ? { selectedUrl: selection.selectedUrl } : {}),
      });
      signal.throwIfAborted();
      const evidence: Record<string, unknown> = { ...result };
      delete evidence.collectionReceipt;
      return dependencies.createLookupHttpResponse(selection.selectedUrl ? classified.inputHostname! : q, classified, {
        ...evidence,
        ...(!compact ? { generatedAt: new Date().toISOString() } : {}),
        ...(collectionReceipt ? { collectionReceipt } : {}),
      });
    },
  };
}
