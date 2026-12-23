import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LOOKUP_CLIENT_TIMEOUT_MS,
  requestLookup,
} from '../frontend/src/lib/analysis/lookup-request.ts';
import type { LookupRequestOptions } from '../lib/lookup-request.mts';
import {
  MAX_LOOKUP_RESPONSE_CONTAINER_ITEMS,
  type JsonValue,
  type LookupHttpResponse,
} from '../lib/lookup-response-contract.mts';
import { LARGE_JSON_RESPONSE_BYTES } from '../lib/bounded-json-response.mts';
import {
  MAX_HTTP_ATTEMPTS,
  MAX_HTTP_EVIDENCE_REDIRECTS,
} from '../lib/http-evidence-bounds.mts';
import { MAX_BOUNDED_JSON_DEPTH } from '../lib/bounded-json.mts';
import { buildFixtureRegistrarStanding } from './registrar-standing-fixture.mts';
import { validRegistrarStanding } from '../lib/registrar-standing-contract.mts';
import { parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';

type FetchImplementation = NonNullable<LookupRequestOptions['fetchImpl']>;

function response(overrides: Partial<LookupHttpResponse> = {}): LookupHttpResponse {
  return {
    query: 'example.test',
    type: 'domain',
    registrableDomain: 'example.test',
    rdap: {},
    whois: {},
    availability: { applicable: true, state: 'unknown' },
    diagnostics: {
      version: 8,
      rdap: { status: 'unsupported' },
      whois: { status: 'partial' },
      availability: { status: 'complete' },
    },
    ...overrides,
  };
}

function boundedHttpEvidence(redirectCount = MAX_HTTP_EVIDENCE_REDIRECTS) {
  return {
    status: 'success',
    complete: true,
    requestUrl: 'https://example.test/',
    finalUrl: 'https://final.example.test/',
    redirectCount,
    redirects: Array.from({ length: redirectCount }, (_, index) => ({
      from: `https://hop-${index}.example.test/`,
      to: `https://hop-${index + 1}.example.test/`,
      status: 302,
      queryOmitted: false,
    })),
    attempts: Array.from({ length: MAX_HTTP_ATTEMPTS }, (_, index) => ({
      url: `https://attempt-${index}.example.test/`,
      outcome: 'response',
      httpStatus: 200,
      error: null,
    })),
    limitations: [],
    response: { status: 200 },
  };
}

describe('Lookup browser request boundary', () => {
  test('binds replies to the exact canonical target, not just its registration domain or class', async () => {
    const check = async (target: string, body: LookupHttpResponse, selectedUrl?: string) =>
      (await requestLookup('/api/lookup?q=' + encodeURIComponent(target), {
        fetchImpl: async () => Response.json(body), ...(selectedUrl ? { selectedUrl } : {}),
      })).ok;
    for (const [type, requested, canonical, other] of [
      ['domain', 'SHOP.example.test.', 'shop.example.test', 'login.example.test'],
      ['ipv4', '192.0.2.1', '192.0.2.1', '192.0.2.2'],
      ['ipv6', '2001:db8:0::1', '2001:db8::1', '2001:db8::2'],
      ['asn', '064500', 'AS64500', 'AS64501'],
    ] as const) {
      const body = response({ type, query: canonical });
      if (type !== 'domain') delete (body as Record<string, unknown>).registrableDomain;
      assert.equal(await check(requested, body), true, type);
      assert.equal(await check(requested, { ...body, query: other }), false, type);
    }
    const ip = { type: 'ipv4' as const, query: '192.0.2.1' };
    assert.equal(await check(ip.query, response(ip)), false, 'An address must not open a domain Case');
    for (const [target, type, parsed, valid] of [
      [ip.query, ip.type, { startAddress: '192.0.2.0', endAddress: '192.0.2.2' }, true],
      [ip.query, ip.type, { startAddress: '192.0.2.2', endAddress: '192.0.2.3' }, false],
      ['AS64500', 'asn', { startAutnum: 64501, endAutnum: 64502 }, false],
    ] as const) {
      const body = response({ type, query: target, rdap: { upstreamStatus: 200, parsed } });
      delete (body as Record<string, unknown>).registrableDomain;
      assert.equal(await check(target, body), valid);
    }
    const host = 'shop.example.test';
    assert.equal(await check(host, response({ query: host, inputHostname: 'login.example.test' })), false);
    const selected = response({ query: host, availability: { webObservationMode: 'selected_url', observationHostname: host,
      http: { requestUrl: 'https://shop.example.test/' } } });
    assert.equal(await check(host, selected), false);
    assert.equal(await check(host, response({ query: host }), 'https://shop.example.test/path'), false);
    assert.equal(await check(host, selected, 'https://shop.example.test/path'), true);
  });
  test('returns invalid-response rather than a network failure for malformed registrar action dates', async () => {
    const standing = buildFixtureRegistrarStanding({ registrarIanaId: '900003', now: new Date('2026-09-03T12:00:00.000Z') });
    assert.equal(validRegistrarStanding(standing), true);
    assert.ok(standing.compliance.actions.length > 0);
    const valid = { ...response(),
      registrarStanding: standing,
      rdap: { parsed: { domain: 'example.test', registrarIanaId: '900003' } },
    };
    assert.equal(parseLookupHttpResponse(valid).ok, true);
    for (const issuedOn of ['2026-13-01', '2026-00-01', '2026-02-30', '2026-01-00', '2026-01-32']) {
      const malformed = { ...standing, compliance: { ...standing.compliance,
        actions: standing.compliance.actions.map((action, index) => index === 0 ? { ...action, issuedOn } : action),
      } };
      assert.equal(validRegistrarStanding(malformed), false);
      const body = { ...valid, registrarStanding: malformed };
      assert.equal(parseLookupHttpResponse(body).ok, false);
      const result = await requestLookup('/api/lookup?q=example.test', { fetchImpl: async () => Response.json(body) });
      assert.deepEqual(result, { ok: false, kind: 'invalid_response', message: 'Lookup returned an invalid response.' });
    }
  });

  test('accepts complete and partial authoritative response envelopes', async () => {
    for (const body of [
      response(),
      response({
        diagnostics: {
          version: 8,
          rdap: { status: 'error' },
          whois: { status: 'partial' },
          availability: { status: 'error' },
        },
      }),
    ]) {
      const result = await requestLookup('/api/lookup?q=example.test', {
        fetchImpl: async () => Response.json(body),
      });
      assert.equal(result.ok, true);
      assert.deepEqual(result.value, body);
    }
  });

  test('returns bounded HTTP and invalid-response failures', async () => {
    const upstream = await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => Response.json(
        { error: `Upstream\n${'x'.repeat(400)}` },
        { status: 503 },
      ),
    });
    assert.equal(upstream.ok, false);
    assert.equal(upstream.kind, 'http');
    assert.equal(upstream.message.includes('\n'), false);
    assert.equal(upstream.message.length, 240);

    const malformed = await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => Response.json({ query: 'example.test' }),
    });
    assert.deepEqual(malformed, {
      ok: false,
      kind: 'invalid_response',
      message: 'Lookup returned an invalid response.',
    });
  });

  test('accepts exact nested HTTP bounds and rejects a bounded over-limit success response', async () => {
    const exact = response({
      availability: { applicable: true, state: 'registered', http: boundedHttpEvidence() },
    });
    const accepted = await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => Response.json(exact),
    });
    assert.equal(accepted.ok, true);
    assert.deepEqual(accepted.value, exact);

    const overBound = response({
      availability: {
        applicable: true,
        state: 'registered',
        http: boundedHttpEvidence(MAX_HTTP_EVIDENCE_REDIRECTS + 1),
      },
    });
    assert.ok(JSON.stringify(overBound).length < LARGE_JSON_RESPONSE_BYTES);
    assert.deepEqual(await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => Response.json(overBound),
    }), {
      ok: false,
      kind: 'invalid_response',
      message: 'Lookup returned an invalid response.',
    });
  });

  test('rejects a byte-bounded but structurally over-nested success response', async () => {
    let nested: JsonValue = 'leaf';
    for (let index = 0; index <= MAX_BOUNDED_JSON_DEPTH; index += 1) nested = { value: nested };
    const overBound = response({ rdap: { nested } });
    assert.ok(JSON.stringify(overBound).length < LARGE_JSON_RESPONSE_BYTES);
    assert.deepEqual(await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => Response.json(overBound),
    }), {
      ok: false,
      kind: 'invalid_response',
      message: 'Lookup returned an invalid response.',
    });
  });

  test('rejects a byte-bounded oversized container before retaining a result', async () => {
    const overBound = response({
      additive: Array(MAX_LOOKUP_RESPONSE_CONTAINER_ITEMS + 1).fill(null),
    } as Partial<LookupHttpResponse>);
    assert.ok(JSON.stringify(overBound).length < LARGE_JSON_RESPONSE_BYTES);
    assert.deepEqual(await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => Response.json(overBound),
    }), {
      ok: false,
      kind: 'invalid_response',
      message: 'Lookup returned an invalid response.',
    });
  });

  test('rejects duplicate response keys before JSON parsing can collapse them', async () => {
    const raw = JSON.stringify(response()).replace(
      '"type":"domain"',
      '"type":"domain","type":"domain"',
    );
    assert.deepEqual(await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => new Response(raw, { headers: { 'content-type': 'application/json' } }),
    }), {
      ok: false,
      kind: 'invalid_response',
      message: 'Lookup returned an invalid response.',
    });
  });

  test('distinguishes a bounded client timeout from analyst cancellation', async () => {
    const pendingFetch: FetchImplementation = (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      assert.ok(signal);
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    const timedOut = await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: pendingFetch,
      timeoutMs: 5,
    });
    assert.deepEqual(timedOut, {
      ok: false,
      kind: 'timeout',
      message: 'Lookup timed out after 1 second. No partial response was retained.',
    });

    const controller = new AbortController();
    const cancelledPromise = requestLookup('/api/lookup?q=example.test', {
      fetchImpl: pendingFetch,
      signal: controller.signal,
    });
    controller.abort('analyst_cancelled');
    assert.deepEqual(await cancelledPromise, {
      ok: false,
      kind: 'cancelled',
      message: 'Lookup cancelled. No partial response was retained.',
    });
  });

  test('applies timeout and analyst cancellation while reading a stalled response body', async () => {
    function stalledResponse(onCancel: () => void): Response {
      return new Response(new ReadableStream<Uint8Array>({
        pull: async () => new Promise(() => {}),
        cancel: onCancel,
      }));
    }

    let timedOutBodyCancelled = false;
    const timedOut = await requestLookup('/api/lookup?q=example.test', {
      timeoutMs: 5,
      fetchImpl: async () => stalledResponse(() => { timedOutBodyCancelled = true; }),
    });
    assert.deepEqual(timedOut, {
      ok: false,
      kind: 'timeout',
      message: 'Lookup timed out after 1 second. No partial response was retained.',
    });
    assert.equal(timedOutBodyCancelled, true);

    let cancelledBodyCancelled = false;
    const controller = new AbortController();
    const cancelledRequest = requestLookup('/api/lookup?q=example.test', {
      signal: controller.signal,
      timeoutMs: 1_000,
      fetchImpl: async () => stalledResponse(() => { cancelledBodyCancelled = true; }),
    });
    controller.abort('analyst_cancelled');
    assert.deepEqual(await cancelledRequest, {
      ok: false,
      kind: 'cancelled',
      message: 'Lookup cancelled. No partial response was retained.',
    });
    assert.equal(cancelledBodyCancelled, true);
  });

  test('caps an excessive deadline without timing out an admitted request early', async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    let aborts = 0;
    let requests = 0;
    const pending = requestLookup('/api/lookup?q=example.test', {
      timeoutMs: LOOKUP_CLIENT_TIMEOUT_MS * 4,
      fetchImpl: async (_input, init) => {
        requests += 1;
        assert.ok(init?.signal);
        return new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => {
            aborts += 1;
            reject(new DOMException('Aborted', 'AbortError'));
          }, { once: true });
        });
      },
    });
    assert.equal(requests, 1);
    context.mock.timers.tick(LOOKUP_CLIENT_TIMEOUT_MS - 1);
    assert.equal(aborts, 0);
    context.mock.timers.tick(1);
    assert.equal(aborts, 1);
    assert.deepEqual(await pending, {
      ok: false,
      kind: 'timeout',
      message: `Lookup timed out after ${LOOKUP_CLIENT_TIMEOUT_MS / 1_000} seconds. No partial response was retained.`,
    });
  });

  test('avoids requests after cancellation and sanitises generic network failures', async () => {
    let fetchCalled = false;
    const controller = new AbortController();
    controller.abort('already_cancelled');
    const cancelled = await requestLookup('/api/lookup?q=example.test', {
      signal: controller.signal,
      timeoutMs: LOOKUP_CLIENT_TIMEOUT_MS * 4,
      fetchImpl: async () => { fetchCalled = true; throw new Error('must not run'); },
    });
    assert.equal(fetchCalled, false);
    assert.equal(cancelled.ok, false);
    if (cancelled.ok) assert.fail('Expected a cancelled Lookup outcome.');
    assert.equal(cancelled.kind, 'cancelled');

    const failed = await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => { throw new Error('local path and upstream internals'); },
    });
    assert.deepEqual(failed, {
      ok: false,
      kind: 'network',
      message: 'Lookup request could not be completed.',
    });

    const oversized = await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => new Response('{}', {
        headers: { 'content-length': String(LARGE_JSON_RESPONSE_BYTES + 1) },
      }),
    });
    assert.deepEqual(oversized, {
      ok: false,
      kind: 'invalid_response',
      message: 'Lookup returned an invalid response.',
    });

    const invalidJson = await requestLookup('/api/lookup?q=example.test', {
      fetchImpl: async () => new Response('{', {
        headers: { 'content-type': 'application/json' },
      }),
    });
    assert.deepEqual(invalidJson, {
      ok: false,
      kind: 'invalid_response',
      message: 'Lookup returned an invalid response.',
    });
  });
});
