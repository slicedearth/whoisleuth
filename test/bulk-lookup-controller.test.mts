import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS,
  BULK_LOOKUP_MAX_RETRY_DELAY_MS,
  bulkLookupRetryDelayMs,
  fetchCompactBulkLookup,
} from '../frontend/src/lib/analysis/bulk-lookup-controller.ts';

function compactResponse(domain = 'example.test') {
  return {
    query: domain,
    type: 'domain',
    inputHostname: domain,
    registrableDomain: domain,
    isSubdomain: false,
    availability: {
      applicable: true,
      domain,
      state: 'registered',
      confidence: 'high',
    },
    diagnostics: {
      version: 7,
      rdap: { status: 'success' },
      whois: { status: 'skipped' },
      availability: { status: 'complete' },
    },
  };
}

function response(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('Bulk lookup request controller', () => {
  it('guards direct transport even when called outside the normal queue', async () => {
    const calls: string[] = [];
    const fetch = async (url: string) => {
      calls.push(url);
      return response(compactResponse());
    };
    for (const url of ['https://192.0.2.1/', 'https://intranet/', 'https://synthetic@example.test/', 'ftp://example.test/']) {
      await assert.rejects(fetchCompactBulkLookup(url + 'restricted?q=value#fragment', 'fast',
        new AbortController().signal, { fetch }), /valid Bulk target/u);
    }
    assert.deepEqual(calls, []);
    await fetchCompactBulkLookup('https://portal.example.test:8443/restricted?q=value#fragment', 'fast',
      new AbortController().signal, { fetch });
    assert.deepEqual(calls, ['/api/lookup?q=example.test&fast=1&compact=1']);
  });

  it('builds the compact request and validates the response contract', async () => {
    const calls: string[] = [];
    const result = await fetchCompactBulkLookup(
      'portal.example.test',
      'deep',
      new AbortController().signal,
      {
        fetch: async (url) => {
          calls.push(url);
          return response({
            ...compactResponse(),
            query: 'portal.example.test',
            inputHostname: 'portal.example.test',
            registrableDomain: 'example.test',
            isSubdomain: true,
          });
        },
      },
    );

    assert.deepEqual(calls, [
      '/api/lookup?q=portal.example.test&fast=0&compact=1',
    ]);
    assert.equal(result.availability.domain, 'example.test');
  });

  it('retries bounded rate limits and accepts an eventual result', async () => {
    const queue = [
      new Response('<h1>Rate limited by proxy</h1>', {
        status: 429,
        headers: { 'content-type': 'text/html', 'Retry-After': '4' },
      }),
      response({ error: 'Still busy' }, 429, { 'Retry-After': '60' }),
      response(compactResponse()),
    ];
    const waits: number[] = [];
    const result = await fetchCompactBulkLookup(
      'example.test',
      'fast',
      new AbortController().signal,
      {
        fetch: async () => queue.shift() ?? response(compactResponse()),
        wait: async (delayMs) => { waits.push(delayMs); },
      },
    );

    assert.equal(result.availability.state, 'registered');
    assert.deepEqual(waits, [4_000, BULK_LOOKUP_MAX_RETRY_DELAY_MS]);
  });

  it('surfaces bounded HTTP and contract errors', async () => {
    await assert.rejects(
      fetchCompactBulkLookup(
        'example.test',
        'fast',
        new AbortController().signal,
        { fetch: async () => response({ error: 'Unavailable' }, 503) },
      ),
      /Unavailable/u,
    );
    await assert.rejects(
      fetchCompactBulkLookup(
        'example.test',
        'fast',
        new AbortController().signal,
        { fetch: async () => response({ availability: {} }) },
      ),
      /invalid response/u,
    );
  });

  it('rejects duplicate compact-response keys before parsing can collapse them', async () => {
    const raw = JSON.stringify(compactResponse()).replace(
      '"type":"domain"',
      '"type":"domain","type":"domain"',
    );
    await assert.rejects(
      fetchCompactBulkLookup(
        'example.test',
        'fast',
        new AbortController().signal,
        { fetch: async () => new Response(raw, { headers: { 'content-type': 'application/json' } }) },
      ),
      /bounded JSON structure contract/u,
    );
  });

  it('normalizes numeric, date, absent, and excessive retry hints', () => {
    const now = Date.parse('2026-01-01T00:00:00.000Z');
    assert.equal(bulkLookupRetryDelayMs('1.25', now), 1_250);
    assert.equal(bulkLookupRetryDelayMs('Thu, 01 Jan 2026 00:00:03 GMT', now), 3_000);
    assert.equal(bulkLookupRetryDelayMs(null, now), BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS);
    assert.equal(bulkLookupRetryDelayMs('999999', now), BULK_LOOKUP_MAX_RETRY_DELAY_MS);
    assert.equal(bulkLookupRetryDelayMs('invalid', now), BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS);
  });
});
