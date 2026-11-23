// Guards against SSRF via DNS rebinding: a caller can supply any domain name
// to /api/availability, which (in deep-check mode) fetches that domain's own
// homepage to look for parking/for-sale signals. Nothing stops that domain's
// DNS from pointing at a private/loopback/link-local address (including
// cloud metadata endpoints like 169.254.169.254) instead of a real public
// site, and an HTTP redirect could do the same after the initial check.
//
// Resolving the hostname and checking the result is NOT enough on its own -
// fetch() performs its own, separate DNS resolution when it actually opens
// the connection, and nothing guarantees a second lookup answers the same
// way as the first. A malicious authoritative DNS server can simply answer
// differently on successive queries (classic DNS rebinding), returning a
// public address for the validation lookup and a private one moments later
// for fetch()'s own lookup. So this resolves the hostname once, validates
// every address it maps to, and then *pins* the actual connection to one of
// those already-validated addresses via a custom `dns.lookup`-compatible
// resolver on a per-request undici Agent - there is no second, independent
// DNS query left for a rebinding attacker to answer differently. The
// hostname itself is still used for the TLS SNI/certificate check and the
// HTTP Host header; only the IP a socket actually connects to is pinned.

import { promises as dns } from 'node:dns';
import * as net from 'node:net';
import * as crypto from 'node:crypto';
import { Agent, fetch as undiciFetch } from 'undici';

import { MAX_OUTBOUND_REDIRECTS } from './outbound-request-bounds.mts';
import { MAX_OUTBOUND_HTTP_URL_CHARACTERS } from '../packages/contracts/http-url.mts';
import { ipv6Groups } from '../packages/contracts/ip-address.mts';

type PublicAddressRecord = { address: string; family: number };
type SafeFetchDispatcher = { close?: () => Promise<unknown> | unknown };
type SafeFetchRequestOptions = RequestInit & { dispatcher?: SafeFetchDispatcher };
type SafeFetchRequest = (url: string, options: SafeFetchRequestOptions) => Promise<Response>;
type SafeFetchDependencies = {
  resolvePublicAddresses?: (hostname: string) => Promise<PublicAddressRecord[]>;
  pinnedDispatcher?: (records: PublicAddressRecord[]) => SafeFetchDispatcher;
  fetch?: SafeFetchRequest;
  now?: () => number;
  maxRedirects?: number;
};
type SafeFetchHop = { url: string; status: number; location: string | null; durationMs: number };
type SafeFetchDetailedResult = {
  response: Response;
  requestedUrl: string;
  finalUrl: string;
  redirected: boolean;
  redirectCount: number;
  redirectLimitReached: boolean;
  hops: SafeFetchHop[];
  durationMs: number;
  status?: number;
};
type CappedTextOptions = { includeSha256?: boolean; fatalUtf8?: boolean; preserveUtf8Bom?: boolean };

const MAX_REDIRECTS = MAX_OUTBOUND_REDIRECTS;
const MAX_SAFE_FETCH_URL_LENGTH = MAX_OUTBOUND_HTTP_URL_CHARACTERS;
const MAX_SAFE_FETCH_ADDRESS_CANDIDATES = 64;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function defaultSafeFetchRequest(
  url: string,
  options: SafeFetchRequestOptions,
): Promise<Response> {
  // TypeScript's DOM and undici fetch declarations model equivalent web
  // primitives with different iterator and Blob types. Keep that declaration
  // mismatch isolated at this runtime boundary; callers continue to receive a
  // standards-compatible Response.
  const response = await undiciFetch(
    url,
    options as unknown as NonNullable<Parameters<typeof undiciFetch>[1]>,
  );
  return response as unknown as Response;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true; // malformed - fail closed
  const [a = -1, b = -1, c = -1] = parts;
  if (a === 0) return true; // "this network"
  if (a === 10) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // RFC6598 shared address space (carrier-grade NAT) - routes inside provider networks, not the open internet
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata services
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // RFC6890 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // RFC5737 TEST-NET-1 (documentation-only, never routed)
  if (a === 192 && b === 88 && c === 99) return true; // RFC7526 deprecated 6to4 relay anycast
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && b >= 18 && b <= 19) return true; // RFC2544 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // RFC5737 TEST-NET-2 (documentation-only, never routed)
  if (a === 203 && b === 0 && c === 113) return true; // RFC5737 TEST-NET-3 (documentation-only, never routed)
  if (a >= 224) return true; // multicast/reserved
  return false;
}

function groupsToIpv4(hiGroup: string, loGroup: string): string | null {
  const hi = parseInt(hiGroup, 16);
  const lo = parseInt(loGroup, 16);
  if (Number.isNaN(hi) || Number.isNaN(lo)) return null;
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff].join('.');
}

function isPrivateIpv6(ip: string): boolean {
  const groups = ipv6Groups(ip);
  if (groups.length !== 8) return true; // couldn't parse cleanly - fail closed
  const [
    g0 = '',
    g1 = '',
    g2 = '',
    g3 = '',
    g4 = '',
    g5 = '',
    g6 = '',
    g7 = '',
  ] = groups;

  if (groups.every((g) => g === '0000')) return true; // :: (unspecified)
  if (groups.slice(0, 7).every((g) => g === '0000') && g7 === '0001') return true; // ::1 (loopback)
  if (g0.startsWith('ff')) return true; // multicast ff00::/8

  // IPv4-mapped addresses put the embedded address in the last two groups.
  // Accept only a mapped public IPv4 target. The deprecated IPv4-compatible
  // form is rejected below rather than treated as a routable IPv6 address.
  if ([g0, g1, g2, g3, g4].every((g) => g === '0000') && g5 === 'ffff') {
    const embedded = groupsToIpv4(g6, g7);
    if (embedded && isPrivateIpv4(embedded)) return true;
    if (embedded) return false;
  }
  if ([g0, g1, g2, g3, g4, g5].every((g) => g === '0000')) return true;
  // NAT64 well-known prefix (64:ff9b::/96) - same tail embedding, different
  // prefix; some IPv6-only networks synthesize these to reach IPv4 hosts.
  if (g0 === '0064' && g1 === 'ff9b' && [g2, g3, g4, g5].every((g) => g === '0000')) {
    const embedded = groupsToIpv4(g6, g7);
    if (embedded && isPrivateIpv4(embedded)) return true;
    if (embedded) return false;
  }
  // RFC 8215 local-use NAT64 prefix (64:ff9b:1::/48). Unlike the well-known
  // /96 above, operators may choose how IPv4 bits are embedded within this
  // larger prefix. The whole range is non-global by definition, so reject it
  // rather than attempting to decode one layout and leaving others open.
  if (g0 === '0064' && g1 === 'ff9b' && g2 === '0001') return true;
  // Deprecated transition mechanisms are not direct global-unicast targets.
  // Reject their entire ranges instead of attempting to classify embedded
  // addresses whose relays and routing behaviour are outside this boundary.
  if (g0 === '2002') return true; // 6to4 2002::/16
  if (g0 === '2001' && g1 === '0000') return true; // Teredo 2001::/32

  if (/^fe[89ab][0-9a-f]$/.test(g0)) return true; // link-local fe80::/10
  if (/^fe[cdef][0-9a-f]$/.test(g0)) return true; // deprecated site-local fec0::/10
  if (/^f[cd][0-9a-f]{2}$/.test(g0)) return true; // unique local fc00::/7
  if (g0 === '0100' && [g1, g2, g3].every((g) => g === '0000')) return true; // discard-only 100::/64
  if (g0 === '2001' && g1 === '0db8') return true; // documentation 2001:db8::/32
  if (g0 === '3fff' && parseInt(g1, 16) <= 0x0fff) return true; // documentation 3fff::/20
  if (g0 === '2001' && g1 === '0002' && g2 === '0000') return true; // benchmarking 2001:2::/48
  if (g0 === '2001' && /^00[1-2][0-9a-f]$/.test(g1)) return true; // ORCHID/ORCHIDv2

  // Ordinary publicly routed IPv6 unicast addresses are allocated from
  // 2000::/3. Treat everything outside that allocation as reserved unless it
  // matched one of the explicitly supported public transition forms above.
  // An allow-list boundary is intentional here: newly written or unassigned
  // address space must not silently become an outbound SSRF target merely
  // because it was absent from this file's special-purpose exclusions.
  const firstGroup = parseInt(g0, 16);
  return !Number.isInteger(firstGroup) || firstGroup < 0x2000 || firstGroup > 0x3fff;
}

function isPrivateAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true; // not a recognizable IP literal - fail closed
}

function normalizePublicAddressCandidates(value: unknown, hostname: string): PublicAddressRecord[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`No DNS records for ${hostname}`);
  if (value.length > MAX_SAFE_FETCH_ADDRESS_CANDIDATES) {
    throw new Error(`Refusing to fetch ${hostname}: DNS returned too many address candidates`);
  }
  const normalized: PublicAddressRecord[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Refusing to fetch ${hostname}: DNS returned an invalid address record`);
    }
    const { address, family } = item as Partial<PublicAddressRecord>;
    if (typeof address !== 'string' || (family !== 4 && family !== 6) || net.isIP(address) !== family) {
      throw new Error(`Refusing to fetch ${hostname}: DNS returned an invalid address record`);
    }
    if (isPrivateAddress(address)) {
      throw new Error(`Refusing to fetch ${hostname}: resolves to a private/reserved address (${address})`);
    }
    const key = `${family}:${address}`;
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push({ address, family });
    }
  }
  return normalized;
}

// Resolves the hostname and returns every address it maps to, having
// verified all of them are public. Throws (fails closed) if any address is
// private/reserved, or if there are no records at all.
async function resolvePublicAddresses(hostname: string): Promise<PublicAddressRecord[]> {
  let records: PublicAddressRecord[];
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch (err) {
    throw new Error(`DNS resolution failed for ${hostname}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return normalizePublicAddressCandidates(records, hostname);
}

// A per-request undici Agent whose connections are pinned to the given,
// already-validated address(es) - overriding the `lookup` function used at
// connect time instead of letting undici resolve the hostname itself.
// Matches the dns.lookup callback contract net.connect/tls.connect expect:
// `callback(err, address, family)`, or `callback(err, addressObjects)` when
// called with `{ all: true }` (Node's Happy Eyeballs dual-stack racing).
function pinnedDispatcher(records: PublicAddressRecord[]): Agent {
  const firstRecord = records[0];
  if (!firstRecord) throw new Error('Cannot pin a request without a validated public address');
  return new Agent({
    connect: {
      lookup(_hostname, options, callback) {
        if (options && options.all) {
          callback(null, records.map(({ address, family }) => ({ address, family })));
        } else {
          callback(null, firstRecord.address, firstRecord.family);
        }
      },
    },
  });
}

function normalizedFetchUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SAFE_FETCH_URL_LENGTH) {
    throw new Error('Refusing to fetch an empty or oversized URL');
  }
  const parsed = new URL(value);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Refusing to fetch a non-HTTP URL');
  if (!parsed.hostname) throw new Error('Refusing to fetch a URL without a hostname');
  if (parsed.username || parsed.password) throw new Error('Refusing to fetch a URL containing credentials');
  // Keep every safe-fetch caller on the ordinary web-service boundary. URL
  // normalisation removes explicit default ports (:80 for HTTP and :443 for
  // HTTPS), so any remaining port is non-default and must be rejected here.
  // Applying the rule centrally also covers redirect targets and page-declared
  // resources rather than relying on each entry-point parser to repeat it.
  if (parsed.port) throw new Error('Refusing to fetch a URL with a non-default port');
  const normalized = parsed.toString();
  if (normalized.length > MAX_SAFE_FETCH_URL_LENGTH) throw new Error('Refusing to fetch an oversized URL');
  return normalized;
}

function resolutionHostname(parsed: URL): string {
  const hostname = parsed.hostname;
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function boundedDuration(value: unknown): number {
  return Math.max(0, Math.min(120_000, Math.round(Number(value) || 0)));
}

async function closeDispatcher(dispatcher: SafeFetchDispatcher | null | undefined): Promise<void> {
  if (!dispatcher || typeof dispatcher.close !== 'function') return;
  try {
    await dispatcher.close();
  } catch {
    // Cleanup must never replace the request result or its more useful error.
  }
}

function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  const error = new Error('The outbound request was aborted.');
  error.name = 'AbortError';
  return error;
}

async function raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) throw abortError(signal);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortError(signal));
    signal.addEventListener('abort', abort, { once: true });
    void promise.then(
      (value) => { signal.removeEventListener('abort', abort); resolve(value); },
      (error) => { signal.removeEventListener('abort', abort); reject(error); },
    );
  });
}

// Request bodies that can be replayed must be owned before the first await.
// Streams and multipart encoders remain valid for one request, never a replay.
function ownedRequestBody(body: BodyInit | null): BodyInit | null {
  if (body instanceof URLSearchParams) return new URLSearchParams(body);
  if (body instanceof ArrayBuffer) return body.slice(0);
  if (ArrayBuffer.isView(body)) return Uint8Array.from(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  return body;
}

function redirectedRequest(options: RequestInit, status: number, source: URL, destination: URL): RequestInit {
  const next = { ...options, headers: new Headers(options.headers) };
  const method = (options.method ?? 'GET').toUpperCase();
  if ((status === 301 || status === 302) && method === 'POST'
    || status === 303 && method !== 'GET' && method !== 'HEAD') {
    next.method = 'GET';
    next.body = null;
    for (const name of ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length', 'transfer-encoding']) next.headers.delete(name);
  } else if (next.body != null && !(typeof next.body === 'string' || next.body instanceof Blob
    || next.body instanceof URLSearchParams || next.body instanceof ArrayBuffer || ArrayBuffer.isView(next.body))) {
    throw new Error('Refusing to replay a streaming or multipart request body after a redirect');
  }
  if (source.origin !== destination.origin) {
    // This collector is not a general authenticated browser. Do not forward a
    // caller's body or custom credentials to another authority or a downgrade.
    if (next.body != null || !['GET', 'HEAD'].includes((next.method ?? 'GET').toUpperCase())) {
      throw new Error('Refusing to forward a request body or mutation across origins');
    }
    const publicHeaders = new Set(['accept', 'accept-encoding', 'accept-language', 'user-agent', 'range']);
    for (const name of [...next.headers.keys()]) if (!publicHeaders.has(name)) next.headers.delete(name);
    next.credentials = 'omit';
    next.referrer = '';
    next.referrerPolicy = 'no-referrer';
  }
  return next;
}

// Detailed form of the shared safe request engine. It follows redirects
// manually under the same DNS validation and connection-pinning policy as
// safeFetch(), while retaining a bounded hop trace for consumers that need
// provenance. The optional dependencies object exists for deterministic local
// tests; production callers use the defaults.
async function safeFetchDetailed(
  url: string,
  options: RequestInit = {},
  dependencies: SafeFetchDependencies = {},
): Promise<SafeFetchDetailedResult> {
  const resolveAddresses = dependencies.resolvePublicAddresses || resolvePublicAddresses;
  const makeDispatcher = dependencies.pinnedDispatcher || pinnedDispatcher;
  // Keep the request function and dispatcher on the same undici runtime.
  // Hosting platforms may wrap or replace Node's global fetch implementation;
  // passing an Agent created by this package across that runtime boundary can
  // fail before a socket is opened. The matching undici fetch implementation
  // preserves the pinned DNS connection while avoiding that incompatibility.
  const request = dependencies.fetch || defaultSafeFetchRequest;
  const now = dependencies.now || Date.now;
  const requestedMaxRedirects = Number(dependencies.maxRedirects);
  const maxRedirects = Number.isInteger(requestedMaxRedirects)
    ? Math.max(0, Math.min(MAX_REDIRECTS, requestedMaxRedirects))
    : MAX_REDIRECTS;
  const requestedUrl = normalizedFetchUrl(url);
  const startedAt = now();
  const hops: SafeFetchHop[] = [];
  let currentUrl = requestedUrl;
  let redirectCount = 0;
  let requestOptions: RequestInit = { ...options, headers: new Headers(options.headers),
    ...(options.body !== undefined ? { body: ownedRequestBody(options.body) } : {}) };

  while (true) {
    const parsed = new URL(currentUrl);
    const hostname = resolutionHostname(parsed);
    const signal = requestOptions.signal ?? null;
    if (signal?.aborted) throw abortError(signal);
    const records = normalizePublicAddressCandidates(
      await raceWithSignal(resolveAddresses(hostname), signal),
      hostname,
    );
    if (signal?.aborted) throw abortError(signal);
    const dispatcher = makeDispatcher(records);
    const hopStartedAt = now();

    // `dispatcher` is a supported undici extension used to pin the connection.
    // Keep the non-standard property local to this request boundary.
    const fetchOptions: SafeFetchRequestOptions = { ...requestOptions, redirect: 'manual', dispatcher };
    let response: Response;
    try {
      response = await request(currentUrl, fetchOptions);
    } catch (error) {
      await closeDispatcher(dispatcher);
      throw error;
    }
    const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get('location') : null;
    let nextUrl: string | null = null;
    if (location) {
      try {
        nextUrl = normalizedFetchUrl(new URL(location, currentUrl).toString());
      } catch (error) {
        await response.body?.cancel().catch(() => {});
        await closeDispatcher(dispatcher);
        throw error;
      }
    }
    hops.push({
      url: currentUrl,
      status: response.status,
      location: nextUrl,
      durationMs: boundedDuration(now() - hopStartedAt),
    });

    if (nextUrl && redirectCount < maxRedirects) {
      await response.body?.cancel().catch(() => {});
      await closeDispatcher(dispatcher);
      requestOptions = redirectedRequest(requestOptions, response.status, parsed, new URL(nextUrl));
      redirectCount += 1;
      currentUrl = nextUrl;
      continue;
    }

    // This Agent is unique to this request, so it must never retain an idle
    // keep-alive socket. Undici's graceful close waits for the active response
    // to finish: initiate it now without awaiting, letting the caller consume
    // or cancel the body while the dispatcher retires deterministically.
    void closeDispatcher(dispatcher);

    return {
      response,
      requestedUrl,
      finalUrl: currentUrl,
      redirected: redirectCount > 0,
      redirectCount,
      redirectLimitReached: Boolean(nextUrl && redirectCount >= maxRedirects),
      hops,
      durationMs: boundedDuration(now() - startedAt),
    };
  }
}

// Compatibility form: existing callers still receive a Response, but it is
// produced by the detailed engine above rather than a separate request path.
async function safeFetch(url: string, options: RequestInit = {}, redirectsLeft = MAX_REDIRECTS): Promise<Response> {
  const result = await safeFetchDetailed(url, options, { maxRedirects: redirectsLeft });
  return result.response;
}

// Reads at most maxBytes of a response body, cancelling the underlying
// stream as soon as that cap is hit instead of buffering the whole thing -
// shared by every caller that fetches a response body it doesn't control
// the size of (a domain's own homepage, a public search API), so none of
// them can be made to hold an arbitrarily large body in memory. `truncated`
// tells the caller whether the real body was actually cut short - callers
// that need well-formed content (e.g. JSON) should treat that as a hard
// failure rather than parsing a partial blob. Partial-evidence consumers may
// use the prefix, but must preserve its incomplete scope.
async function readTextCapped(res: Response, maxBytes: number, options: CappedTextOptions = {}) {
  const hasher = options.includeSha256 === true ? crypto.createHash('sha256') : null;
  const result = (text: string, truncated: boolean, bytesRead: number) => ({
    text,
    truncated,
    bytesRead,
    ...(hasher ? { sha256: hasher.digest('hex') } : {}),
  });
  if (res.body === null) return result('', false, 0);
  if (typeof res.body?.getReader !== 'function') {
    throw new Error('Response body does not expose a bounded readable stream');
  }
  const reader = res.body.getReader();

  const decoder = new TextDecoder('utf-8', { fatal: options.fatalUtf8 === true, ignoreBOM: options.preserveUtf8Bom === true });
  let text = '';
  let received = 0;
  let truncated = false;
  try {
    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - received;
      const captured = value.subarray(0, remaining);
      hasher?.update(captured);
      received += captured.byteLength;
      text += decoder.decode(captured, { stream: true });
      if (captured.byteLength < value.byteLength) {
        truncated = true;
        break;
      }
    }
    // If the cap was hit, one more read() tells us whether there was actually
    // more data left (truncated) or the body just happened to end right there.
    if (!truncated && received >= maxBytes) {
      const { done } = await reader.read();
      if (!done) truncated = true;
    }
    text += decoder.decode();
    return result(text, truncated, received);
  } finally {
    try {
      reader.cancel().catch(() => {});
    } finally {
      reader.releaseLock();
    }
  }
}

// Binary-safe counterpart to readTextCapped, for a response body that isn't
// text (a favicon image) - collects raw bytes into a Buffer instead of
// decoding as UTF-8, which would corrupt non-text bytes.
async function readBytesCapped(res: Response, maxBytes: number) {
  if (res.body === null) return { bytes: Buffer.alloc(0), truncated: false, bytesRead: 0 };
  if (typeof res.body?.getReader !== 'function') {
    throw new Error('Response body does not expose a bounded readable stream');
  }
  const reader = res.body.getReader();

  const chunks: Buffer[] = [];
  let received = 0;
  let truncated = false;
  // Cancel unread body data and release the exclusive reader lock on every
  // exit path, exactly as readTextCapped does. A mid-stream read failure (an
  // upstream reset while fetching an untrusted favicon) must not leave the
  // response locked to this reader.
  try {
    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - received;
      const captured = value.subarray(0, remaining);
      received += captured.byteLength;
      chunks.push(Buffer.from(captured));
      if (captured.byteLength < value.byteLength) {
        truncated = true;
        break;
      }
    }
    // Same "one more read() to check for leftover data" trick as readTextCapped.
    if (!truncated && received >= maxBytes) {
      const { done } = await reader.read();
      if (!done) truncated = true;
    }
    return { bytes: Buffer.concat(chunks), truncated, bytesRead: received };
  } finally {
    try {
      reader.cancel().catch(() => {});
    } finally {
      reader.releaseLock();
    }
  }
}

export {
  MAX_REDIRECTS,
  MAX_SAFE_FETCH_URL_LENGTH,
  MAX_SAFE_FETCH_ADDRESS_CANDIDATES,
  normalizedFetchUrl,
  safeFetch,
  safeFetchDetailed,
  readTextCapped,
  readBytesCapped,
  isPrivateAddress,
  resolvePublicAddresses,
};
