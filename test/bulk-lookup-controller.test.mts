import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BULK_LOOKUP_DEFAULT_RETRY_DELAY_MS,
  BULK_LOOKUP_MAX_RETRY_DELAY_MS,
  bulkLookupRetryDelayMs,
  fetchCompactBulkLookup,
} from '../frontend/src/lib/analysis/bulk-lookup-controller.ts';
import { fromBulkSessionResult, toBulkSessionResult, type ScanResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { normalizeBulkScanResult } from '../frontend/src/lib/analysis/bulk-scan-normalizer.ts';
import { bulkCaseInput } from '../frontend/src/lib/controllers/bulk-case-actions.ts';
import { classifyQuery } from '../lib/classify.mts';
import { createLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { createCase } from '../packages/cases/case-model.mts';
import { normalizeBulkSessionResult } from '../packages/workspace/bulk-session-model.mts';
import {
  applyReviewedWatchlistUpdate, buildWatchlistExport, mergeWatchlistStores, planWatchlistUpdate,
} from '../packages/workspace/watchlist-store.mts';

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

describe('Live Bulk check times', () => {
  const [T1, T2, T3, T4] = ['15', '16', '17', '18'].map(day => `2026-07-${day}T08:00:00.000Z`) as [string, string, string, string];
  type Overrides = Readonly<{ availability?: object; diagnostics?: object; [key: string]: unknown }>;
  const answer = (domain: string, registrar: string, { availability, diagnostics, ...top }: Overrides = {}) => {
    const base = compactResponse(domain);
    return createLookupHttpResponse(domain, classifyQuery(domain), {
      availability: { ...base.availability, registrar: { name: registrar }, nameservers: ['ns1.example.net'], source: 'rdap', ...availability },
      diagnostics: { ...base.diagnostics, ...diagnostics },
      ...top,
    });
  };
  const receive = (body: unknown, receivedAt: string, domain = 'a.example') => fetchCompactBulkLookup(
    domain, 'fast', new AbortController().signal, { fetch: async () => response(body), now: () => Date.parse(receivedAt) });
  const normalize = (body: Awaited<ReturnType<typeof receive>>, domain = 'a.example') =>
    normalizeBulkScanResult(body, { targetDomain: domain, mode: 'fast', profile: null, candidate: null });
  const live = async (domain: string, registrar: string, receivedAt: string, overrides?: Overrides) =>
    normalize(await receive(answer(domain, registrar, overrides), receivedAt, domain), domain);
  const reopen = (row: ScanResult) => fromBulkSessionResult(normalizeBulkSessionResult(JSON.parse(JSON.stringify(toBulkSessionResult(row))))!);
  type Store = Parameters<typeof planWatchlistUpdate>[0];
  const save = (current: Store, rows: readonly ScanResult[]) => {
    const input = rows.map(row => ({ ...row.saved, sourceCoverage: row.sourceCoverage }));
    const { watchlists, changes } = applyReviewedWatchlistUpdate(current, planWatchlistUpdate(current, 'Review', input, 'fast', 'merge'));
    // Read back what an export and a reload would keep.
    return { changes, watchlists: mergeWatchlistStores({}, JSON.parse(JSON.stringify(buildWatchlistExport(watchlists, T4)))).watchlists };
  };

  it('uses the receipt of the final response only when that response gives no overall time', async () => {
    let clock = Date.parse(T1);
    const queue = [response({ error: 'Busy' }, 429, { 'Retry-After': '1' }), response(answer('a.example', 'First'))];
    const retried = await fetchCompactBulkLookup('a.example', 'fast', new AbortController().signal, {
      fetch: async () => queue.shift()!, wait: async () => { clock = Date.parse(T2); }, now: () => clock,
    });
    assert.equal(normalize(retried).saved.observedAt, T2);
    assert.equal(normalize(retried).saved.observedAtBasis, 'receipt');

    for (const [observedAt, expected] of [
      [T1, T1], [null, null], ['', null], ['not recorded', null], ['2026-07-15T08:00:00', null],
    ] as const) {
      const row = normalize(await receive({ ...answer('a.example', 'First'), observedAt }, T3));
      assert.equal(row.saved.observedAt, expected, String(observedAt));
      assert.equal(row.saved.observedAtBasis, undefined, String(observedAt));
    }
    // A response cannot supply its own receipt time, and a source's time does not become the time of the row.
    const supplied = normalize(await receive({ ...answer('a.example', 'First', { diagnostics: { rdap: { status: 'success', fetchedAt: T1 } } }), receivedAt: T1 }, T3));
    assert.equal(supplied.saved.observedAt, T3);
    assert.equal(supplied.sourceCoverage.find(item => item.source === 'rdap')?.observedAt, T1);
    const { isSubdomain: _scope, ...unavailable } = answer('a.example', 'First');
    assert.equal(normalize(await receive({ ...unavailable, observedAt: null, receivedAt: T1 }, T3)).saved.observedAt, null);
  });

  it('carries each row time through a saved session into Monitor, where a rescan can update a dated member', async () => {
    for (const form of [(row: ScanResult) => row, reopen]) {
      const first = form(await live('a.example', 'First', T1)), other = form(await live('b.example', 'First', T2));
      const { watchlists } = save({}, [first, other]);
      assert.deepEqual(watchlists.Review!.results.map(row => [row.domain, row.observedAt]), [['a.example', T1], ['b.example', T2]]);

      const updated = save(watchlists, [form(await live('a.example', 'Second', T3))]);
      assert.deepEqual(updated.changes.map(change => [change.domain, change.field, change.before, change.after]), [['a.example', 'registrarName', 'First', 'Second']]);
      assert.deepEqual(updated.watchlists.Review!.results.map(row => row.observedAt), [T3, T2]);
      // Reopening the first scan later does not make it newer.
      assert.throws(() => save(updated.watchlists, [reopen(first)]), /newer check/u);

      const undated = await live('a.example', 'Third', T4, { observedAt: null });
      assert.equal(form(undated).saved.observedAt, null);
      assert.throws(() => save(updated.watchlists, [form(undated)]), /observation time is unavailable/u);
      const rescanned = save(updated.watchlists, [form(await live('a.example', 'Third', T4))]);
      assert.deepEqual(rescanned.changes.map(change => [change.before, change.after]), [['Second', 'Third']]);
    }
  });

  it('changes no score, registration date, source state or Case time, even when this device runs behind the source', async () => {
    const body = answer('a.example', 'First', {
      availability: { createdDate: '2026-07-15T09:00:00.000Z', expiryDate: '2027-07-15T09:00:00.000Z' },
      diagnostics: { rdap: { status: 'success', fetchedAt: T2 } },
    });
    const dated = normalize(await receive(body, T1));
    const { receivedAt: _receipt, ...unstamped } = await receive(body, T1);
    const undated = normalize(unstamped as Awaited<ReturnType<typeof receive>>);
    assert.equal(undated.saved.observedAt, null);
    assert.ok(dated.registrationCreation && dated.saved.createdDate);
    const { observedAtBasis: _basis, ...saved } = dated.saved;
    assert.deepEqual({ ...dated, saved: { ...saved, observedAt: null } }, undated);

    const history = (row: ScanResult) => createCase(bulkCaseInput(row), T4).evidenceHistory.map(item => item.capturedAt);
    const unanswered = await live('a.example', 'First', T3);
    for (const form of [(row: ScanResult) => row, reopen]) {
      assert.deepEqual(history(form(dated)), [T2]);
      assert.deepEqual(history(form(unanswered)), []);
    }
  });
});
