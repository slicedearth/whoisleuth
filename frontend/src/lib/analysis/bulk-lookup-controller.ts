import {
  lookupHttpErrorMessage,
  parseCompactLookupHttpResponse,
  type CompactLookupHttpResponse,
} from './lookup-response.ts';
import {
  requestJsonCapped,
  STANDARD_JSON_RESPONSE_BYTES,
} from '../bounded-json-response.ts';
import { scanBoundedJson } from '../../../../packages/analysis/bounded-json.mts';
import { isValidAsciiHostname } from '../../../../packages/contracts/domain-name.mts';
import { bulkLookupTarget } from './utils.ts';

export type BulkLookupMode = 'deep' | 'fast';
export class BulkUsageLimitError extends Error {}

type BulkLookupFetch = (
  input: string,
  init: Readonly<{ signal: AbortSignal }>,
) => Promise<Response>;

type BulkLookupWait = (delayMs: number, signal: AbortSignal) => Promise<void>;

export const BULK_LOOKUP_RETRY_ATTEMPTS = 3;
export const BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS = 2_000;
export const BULK_LOOKUP_MAX_RETRY_DELAY_MS = 30_000;
export const BULK_LOOKUP_REQUEST_TIMEOUT_MS = 40_000;

export function bulkLookupRetryDelayMs(
  value: string | null,
  nowMs = Date.now(),
): number {
  const seconds = value !== null && /^\d+(?:\.\d+)?$/u.test(value.trim())
    ? Number(value)
    : Number.NaN;
  const dateDelay = value !== null && !Number.isFinite(seconds)
    ? Date.parse(value) - nowMs
    : Number.NaN;
  const requested = Number.isFinite(seconds)
    ? seconds * 1_000
    : Number.isFinite(dateDelay)
      ? dateDelay
      : BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS;
  return Math.min(
    BULK_LOOKUP_MAX_RETRY_DELAY_MS,
    Math.max(0, Math.round(requested)),
  );
}

async function waitForBulkLookupRetry(
  delayMs: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchCompactBulkLookup(
  domain: string,
  mode: BulkLookupMode,
  signal: AbortSignal,
  options: Readonly<{
    fetch?: BulkLookupFetch;
    wait?: BulkLookupWait;
    now?: () => number;
  }> = {},
): Promise<CompactLookupHttpResponse> {
  // Direct compact lookups may name a hostname. Never encode URL input as q.
  const target = isValidAsciiHostname(domain) ? domain : bulkLookupTarget(domain);
  if (!target) throw new TypeError('Enter a valid Bulk target or an HTTP(S) URL with a registrable domain and no credentials.');
  const fetcher = options.fetch ?? fetch;
  const wait = options.wait ?? waitForBulkLookupRetry;
  const now = options.now ?? Date.now;
  const url = `/api/lookup?q=${encodeURIComponent(target)}&fast=${mode === 'fast' ? '1' : '0'}&compact=1`;
  const request = () => requestJsonCapped(url, { signal }, {
    maximumBytes: STANDARD_JSON_RESPONSE_BYTES,
    timeoutMs: BULK_LOOKUP_REQUEST_TIMEOUT_MS,
    validateRawJson: scanBoundedJson,
    fetchImpl: (input, init) => fetcher(String(input), { signal: init?.signal ?? signal }),
  });
  let result = await request();
  for (let attempt = 0; result.response.status === 429; attempt++) {
    const { body } = result;
    if (body && typeof body === 'object' && 'errorCode' in body && body.errorCode === 'NETWORK_USAGE_LIMITED') {
      throw new BulkUsageLimitError(lookupHttpErrorMessage(body, 429));
    }
    if (attempt >= BULK_LOOKUP_RETRY_ATTEMPTS) break;
    const delayMs = bulkLookupRetryDelayMs(result.response.headers.get('Retry-After'), now());
    await wait(delayMs, signal);
    result = await request();
  }
  const { response, body } = result;
  if (!response.ok) throw new Error(lookupHttpErrorMessage(body, response.status));
  const parsed = parseCompactLookupHttpResponse(body, target);
  if (!parsed.ok) throw new Error(parsed.error);
  // Receipt is the earliest point at which this client can vouch for a check. It stays apart from the response, so it
  // cannot date or limit a source's own evidence, and it never stands in for a time that the response gives or rules out.
  return { ...parsed.value, receivedAt: parsed.value.observedAt === undefined ? new Date(now()).toISOString() : null };
}
