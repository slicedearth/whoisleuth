import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  URLSCAN_PROVIDER,
  URLSCAN_SEARCH_ENDPOINT,
  URLSCAN_MAX_RESULTS,
  URLSCAN_MAX_RESPONSE_BYTES,
  createUrlscanIntelligenceAdapter,
  urlscanConfiguration,
} from '../lib/urlscan-intelligence.mts';
import { requiredValue } from './value-assertions.mts';

type AdapterDependencies = NonNullable<Parameters<typeof createUrlscanIntelligenceAdapter>[0]>;
type FetchDetailed = NonNullable<AdapterDependencies['fetchDetailed']>;
type FetchCall = {
  url: Parameters<FetchDetailed>[0];
  options: Parameters<FetchDetailed>[1];
  dependencies: Parameters<FetchDetailed>[2];
};

const ENABLED_ENV = Object.freeze({
  WHOISLEUTH_ENABLE_URLSCAN: '1',
  WHOISLEUTH_DEPLOYMENT_PURPOSE: 'personal',
  URLSCAN_API_KEY: 'fixture-api-key',
});
const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

function searchRecord(overrides: Record<string, unknown> = {}) {
  return {
    _id: UUID_A,
    task: { url: 'https://login.example.com/account?private=value', time: '2026-07-14T01:02:03.000Z', visibility: 'public' },
    page: { title: 'Fixture sign-in' },
    verdicts: { malicious: true, categories: ['phishing'] },
    ...overrides,
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders,
  });
}

function detailedResponse(
  response: Response,
  requestedUrl = URLSCAN_SEARCH_ENDPOINT,
): Awaited<ReturnType<FetchDetailed>> {
  return {
    response,
    requestedUrl,
    finalUrl: requestedUrl,
    redirected: false,
    redirectCount: 0,
    redirectLimitReached: false,
    hops: [],
    durationMs: 1,
    status: response.status,
  };
}

function fixtureAdapter(
  responseFactory: () => Response | Promise<Response>,
  calls: FetchCall[] = [],
) {
  return createUrlscanIntelligenceAdapter({
    now: () => Date.parse('2026-07-15T02:03:04.000Z'),
    fetchDetailed: async (url, options, dependencies) => {
      calls.push({ url, options, dependencies });
      return detailedResponse(await responseFactory(), url);
    },
  });
}

describe('URLscan provider policy and configuration', () => {
  test('declares a lookup-only, no-cache, bounded provider definition', () => {
    assert.equal(URLSCAN_PROVIDER.id, 'urlscan_search');
    assert.deepEqual(URLSCAN_PROVIDER.capabilities, ['domain_lookup', 'indicator_search']);
    assert.deepEqual(URLSCAN_PROVIDER.targets, { domain: 'registrable_domain' });
    assert.equal(URLSCAN_PROVIDER.interaction, 'lookup_only');
    assert.equal(URLSCAN_PROVIDER.terms.caching, 'prohibited');
    assert.equal(URLSCAN_PROVIDER.terms.queryRetention, 'provider_defined');
    assert.equal(URLSCAN_PROVIDER.terms.commercialUse, 'restricted');
    assert.equal(URLSCAN_PROVIDER.limits.cacheTtlMs, 0);
    assert.equal(URLSCAN_PROVIDER.limits.concurrency, 1);
    assert.equal(URLSCAN_PROVIDER.limits.maxResponseBytes, URLSCAN_MAX_RESPONSE_BYTES);
  });

  test('requires both an explicit enable switch and a bounded credential', () => {
    assert.deepEqual(urlscanConfiguration({}), {
      enabled: false,
      configured: false,
      apiKey: null,
      reason: 'Archived URLscan verdict search is not enabled for this deployment.',
    });
    assert.equal(urlscanConfiguration({ WHOISLEUTH_ENABLE_URLSCAN: 'true' }).configured, false);
    assert.match(urlscanConfiguration({ WHOISLEUTH_ENABLE_URLSCAN: 'true' }).reason ?? '', /DEPLOYMENT_PURPOSE/u);
    assert.equal(urlscanConfiguration({ ...ENABLED_ENV, URLSCAN_API_KEY: 'bad key' }).configured, false);
    assert.equal(urlscanConfiguration(ENABLED_ENV).configured, true);
    assert.equal(urlscanConfiguration({ ...ENABLED_ENV, WHOISLEUTH_DEPLOYMENT_PURPOSE: 'commercial' }).configured, false);
  });
});

describe('URLscan archived-verdict lookup', () => {
  test('rejects zone-less provider times and canonicalizes explicit offsets', async () => {
    const invalid = await fixtureAdapter(async () => jsonResponse({
      results: [searchRecord({ task: { url: 'https://login.example.com/', time: '2026-07-14T12:00:00.000', visibility: 'public' } })],
    })).lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(invalid.state, 'partial');
    assert.deepEqual(invalid.findings, []);
    const offset = await fixtureAdapter(async () => jsonResponse({
      results: [searchRecord({ task: { url: 'https://login.example.com/', time: '2026-07-14T12:00:00.000+01:00', visibility: 'public' } })],
    })).lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(offset.findings[0]?.lastObservedAt, '2026-07-14T11:00:00.000Z');
  });

  test('keeps disabled and malformed configurations explicit without making a request', async () => {
    let calls = 0;
    const adapter = fixtureAdapter(async () => {
      calls += 1;
      return jsonResponse({ results: [] });
    });
    const disabled = await adapter.lookupDomain('example.com', { env: {} });
    const unavailable = await adapter.lookupDomain('example.com', {
      env: { WHOISLEUTH_ENABLE_URLSCAN: '1', URLSCAN_API_KEY: 'short' },
    });
    assert.equal(disabled.state, 'skipped');
    assert.equal(unavailable.state, 'unavailable');
    assert.equal(calls, 0);
  });

  test('sends only the registrable domain to the fixed bounded search request', async () => {
    const calls: FetchCall[] = [];
    const adapter = fixtureAdapter(
      async () => jsonResponse({ results: [searchRecord()], has_more: false }),
      calls,
    );
    const result = await adapter.lookupDomain('login.example.com', { env: ENABLED_ENV });

    assert.equal(calls.length, 1);
    const call = requiredValue(calls[0]);
    const options = requiredValue(call.options);
    const requestUrl = new URL(call.url);
    assert.equal(requestUrl.origin, 'https://urlscan.io');
    assert.equal(requestUrl.pathname, '/api/v1/search/');
    assert.equal(requestUrl.searchParams.get('size'), String(URLSCAN_MAX_RESULTS));
    assert.equal(requestUrl.searchParams.get('q'), 'task.apexDomain:example.com AND date:>now-90d AND task.visibility:public');
    assert.equal(requestUrl.toString().includes('fixture-api-key'), false);
    assert.equal(requestUrl.toString().includes('account'), false);
    assert.equal(new Headers(options.headers).get('api-key'), 'fixture-api-key');
    assert.equal(options.redirect, undefined);
    assert.equal(requiredValue(call.dependencies).maxRedirects, 0);
    assert.equal(result.state, 'success');
    assert.deepEqual(result.target, { type: 'domain', value: 'example.com', exposure: 'registrable_domain' });
    assert.equal(result.findings.length, 1);
    assert.equal(requiredValue(result.findings[0]).category, 'phishing');
    assert.equal(requiredValue(result.findings[0]).referenceUrl, `https://urlscan.io/result/${UUID_A}/`);
    assert.equal(JSON.stringify(result).includes('private=value'), false);
    assert.equal(JSON.stringify(result).includes('fixture-api-key'), false);
  });

  test('keeps an empty search neutral and explicit', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({ results: [], has_more: false }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(result.state, 'not_found');
    assert.deepEqual(result.findings, []);
    assert.match(result.observation.limitations.join(' '), /not evidence.*safe/i);
    assert.equal(result.observation.complete, true);
    assert.equal(result.observation.truncated, false);
  });

  test('an ordinary complete response covers the whole requested search', async () => {
    const response = { results: [searchRecord(), searchRecord({ _id: UUID_B, verdicts: { malicious: false } })], total: 2, took: 12, has_more: false };
    for (const body of [response, { ...response, search_date_limit_days: 90 }, { results: response.results }]) {
      const result = await fixtureAdapter(async () => jsonResponse(body)).lookupDomain('example.com', { env: ENABLED_ENV });
      assert.deepEqual([result.state, result.findings.length, result.observation.complete, result.observation.truncated], ['success', 1, true, false]);
      assert.doesNotMatch(result.observation.limitations.join(' '), /provider (searched only|returned)/iu);
    }
  });

  test('uses the reported total, not has_more, to decide whether every matching scan was returned', async () => {
    const page = (length: number) => Array.from({ length }, (_, index) => searchRecord({
      _id: `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`, verdicts: { malicious: index === 0 },
    }));
    for (const [returned, total, state] of [
      [20, 20, 'success'], [20, 21, 'partial'], [20, undefined, 'partial'], [3, 3, 'success'], [3, 4, 'partial'], [0, 5, 'partial'],
    ] as const) {
      const calls: FetchCall[] = [];
      const result = await fixtureAdapter(async () => jsonResponse({ results: page(returned), total, has_more: false }), calls)
        .lookupDomain('example.com', { env: ENABLED_ENV });
      const label = `${returned} of ${total}`;
      assert.equal(result.state, state, label);
      assert.deepEqual([result.observation.complete, result.observation.truncated], [state === 'success', state === 'partial'], label);
      assert.equal(result.findings.length, returned ? 1 : 0, label);
      if (state === 'partial') assert.match(requiredValue(result.detail), /older scans may exist/u, label);
      assert.equal(calls.length, 1, label);
    }
  });

  test('a provider history limit shorter than the requested search is partial, with its actual coverage', async () => {
    for (const results of [[], [searchRecord()]]) {
      const result = await fixtureAdapter(async () => jsonResponse({ results, total: results.length, has_more: false, search_date_limit_days: 7 }))
        .lookupDomain('example.com', { env: ENABLED_ENV });
      assert.deepEqual([result.state, result.findings.length, result.observation.complete, result.observation.truncated], ['partial', results.length, false, false]);
      assert.doesNotMatch(requiredValue(result.detail), /90 days/u);
      assert.match(result.observation.limitations.join(' '), /searched only the last 7 days/u);
    }
  });

  test('unreadable or contradictory search metadata is partial and keeps valid public findings', async () => {
    const lookup = (body: object) => fixtureAdapter(async () => jsonResponse(body)).lookupDomain('example.com', { env: ENABLED_ENV });
    // A total below the number of returned scans contradicts them.
    for (const [results, metadata] of [[[searchRecord()], { total: 0, has_more: false }], ...[[], [searchRecord()]].flatMap(results => [
      { total: null }, { total: '1' }, { total: -1 }, { has_more: null }, { has_more: 'false' },
      { search_date_limit_days: null }, { search_date_limit_days: '7' }, { search_date_limit_days: 0 }, { search_date_limit_days: 1.5 },
    ].map(metadata => [results, metadata] as const))] as const) {
      const result = await lookup({ results, ...metadata });
      assert.deepEqual([result.state, result.findings.length, result.observation.complete], ['partial', results.length, false], JSON.stringify(metadata));
      assert.match(result.observation.limitations.join(' '), /coverage is not confirmed/u);
    }
  });

  test('retains provider continuation even when the current page is empty', async () => {
    const calls: FetchCall[] = [];
    const adapter = fixtureAdapter(async () => jsonResponse({ results: [], has_more: true }), calls);
    const result = await adapter.lookupDomain('example.test', { env: ENABLED_ENV });
    assert.equal(result.state, 'partial');
    assert.deepEqual(result.findings, []);
    assert.equal(result.observation.complete, false);
    assert.equal(result.observation.truncated, true);
    assert.match(result.detail ?? '', /older scans may exist/u);
    assert.equal(calls.length, 1);
  });

  test('keeps non-malicious scans neutral while discarding cross-domain and malformed records', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({
      results: [
        searchRecord({ task: { url: 'https://unrelated.example.net/', visibility: 'public' } }),
        searchRecord({ _id: UUID_B, verdicts: { malicious: false } }),
        { task: { url: 'https://example.com/', visibility: 'public' } },
      ],
      has_more: false,
    }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(result.state, 'partial');
    assert.deepEqual(result.findings, []);
    assert.match(requiredValue(result.detail), /2 provider records were omitted/i);
  });

  test('admits only scans marked exactly public, even when a response ignores the visibility constraint', async () => {
    const UUID_C = '33333333-3333-4333-8333-333333333333', UUID_D = '44444444-4444-4444-8444-444444444444';
    const record = (id: string, title: string, visibility?: unknown) => searchRecord({
      _id: id, page: { title }, task: { url: 'https://login.example.com/', time: '2026-07-14T01:02:03.000Z', ...(visibility === undefined ? {} : { visibility }) },
    });
    const adapter = fixtureAdapter(async () => jsonResponse({
      results: [
        record(UUID_A, 'Fixture public scan', 'public'),
        record(UUID_B, 'Fixture unlisted scan', 'unlisted'),
        record(UUID_C, 'Fixture private scan', 'private'),
        record(UUID_D, 'Fixture unmarked scan'),
        record('55555555-5555-4555-8555-555555555555', 'Fixture mixed-case scan', 'Public'),
      ],
      has_more: false,
    }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.deepEqual(result.findings.map(finding => [finding.referenceUrl, finding.detail]),
      [[`https://urlscan.io/result/${UUID_A}/`, 'Archived scan page title: Fixture public scan']]);
    const serialised = JSON.stringify(result);
    for (const value of [UUID_B, UUID_C, UUID_D, '55555555', 'unlisted scan', 'private scan', 'unmarked scan', 'mixed-case scan']) {
      assert.equal(serialised.includes(value), false, value);
    }
    // Unverified records are omitted, so the result is partial rather than a complete review.
    assert.equal(result.state, 'partial');
    assert.match(requiredValue(result.detail), /4 provider records were omitted because public visibility could not be verified/u);
    assert.match(result.observation.limitations.join(' '), /Only scans the provider marks as public are reviewed; for unlisted, private and unverified records, no finding field is used/u);
  });

  test('a response with only unverified visibility is partial, never a complete negative', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({
      results: [searchRecord({ task: { url: 'https://login.example.com/', visibility: 'unlisted' } }), searchRecord({ _id: UUID_B, task: { url: 'https://login.example.com/' } })],
      has_more: false,
    }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(result.state, 'partial');
    assert.deepEqual(result.findings, []);
    assert.equal(result.observation.complete, false);
    assert.match(requiredValue(result.detail), /No public scan was available to check.*2 provider records were omitted/u);
    assert.equal(JSON.stringify(result).includes('Fixture sign-in'), false);
  });

  test('omitted records and further matches are both reported when a page has both', async () => {
    for (const publicCount of [0, 5]) {
      const results = Array.from({ length: URLSCAN_MAX_RESULTS }, (_, index) => searchRecord({
        _id: `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`,
        page: { title: index < publicCount ? 'Fixture public scan' : 'Fixture withheld scan' },
        task: { url: 'https://login.example.com/', time: '2026-07-14T01:02:03.000Z', ...(index < publicCount ? { visibility: 'public' } : index % 2 ? { visibility: 'unlisted' } : {}) },
      }));
      const result = await fixtureAdapter(async () => jsonResponse({ results, total: 50, has_more: false })).lookupDomain('example.com', { env: ENABLED_ENV });
      assert.deepEqual([result.state, result.findings.length, result.observation.complete, result.observation.truncated], ['partial', publicCount, false, true]);
      const detail = requiredValue(result.detail);
      assert.match(detail, new RegExp(`${URLSCAN_MAX_RESULTS - publicCount} provider records were omitted because public visibility.*older scans may exist`, 'u'));
      assert.doesNotMatch(detail, /\b0 (?:\w+ )*scans/u);
      assert.equal(JSON.stringify(result).includes('withheld scan'), false);
    }
  });

  test('returns a neutral miss when recent scans have no malicious verdict', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({
      results: [
        searchRecord({ verdicts: { malicious: false } }),
        searchRecord({ _id: UUID_B, verdicts: {} }),
      ],
      has_more: false,
    }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(result.state, 'not_found');
    assert.deepEqual(result.findings, []);
    assert.match(requiredValue(result.detail), /no malicious verdict.*2 recent scans/i);
    assert.match(result.observation.limitations.join(' '), /older malicious scans may be missed/i);
  });

  test('bounds results and reports provider pagination as partial', async () => {
    const results = Array.from({ length: URLSCAN_MAX_RESULTS + 5 }, (_, index) => searchRecord({
      _id: `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`,
    }));
    const adapter = fixtureAdapter(async () => jsonResponse({ results, has_more: true }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(result.state, 'partial');
    assert.equal(result.findings.length, URLSCAN_MAX_RESULTS);
    assert.equal(result.observation.truncated, true);
    assert.match(requiredValue(result.detail), /20 recent scans; older scans may exist/i);
  });

  test('maps upstream quota, credential, plan, and failure responses without exposing response bodies', async () => {
    const fixtures: Array<{ status: number; expected: string; headers: Record<string, string> }> = [
      { status: 429, expected: 'rate_limited', headers: { 'retry-after': '45' } },
      { status: 401, expected: 'unavailable', headers: {} },
      { status: 403, expected: 'unavailable', headers: {} },
      { status: 503, expected: 'error', headers: {} },
    ];
    for (const fixture of fixtures) {
      const adapter = fixtureAdapter(async () => jsonResponse({ message: 'secret upstream detail' }, fixture.status, fixture.headers));
      const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
      assert.equal(result.state, fixture.expected);
      assert.equal(result.upstreamStatus, fixture.status);
      assert.equal(JSON.stringify(result).includes('secret upstream detail'), false);
      if (fixture.status === 429) assert.equal(result.retryAfterSeconds, 45);
      if (fixture.status === 403) assert.match(requiredValue(result.detail), /credential or account plan/i);
    }
  });

  test('rejects oversized, malformed, and unexpected successful responses', async () => {
    const fixtures = [
      createUrlscanIntelligenceAdapter({
        fetchDetailed: async () => detailedResponse(jsonResponse({ results: [] })),
        readResponse: async () => ({ text: '{}', truncated: true, bytesRead: URLSCAN_MAX_RESPONSE_BYTES }),
      }),
      fixtureAdapter(async () => new Response('{', { status: 200 })),
      fixtureAdapter(async () => jsonResponse({ records: [] })),
    ];
    for (const adapter of fixtures) {
      const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
      assert.equal(result.state, 'error');
      assert.deepEqual(result.findings, []);
    }
  });

  test('does not cache successful provider responses', async () => {
    let calls = 0;
    const adapter = fixtureAdapter(async () => {
      calls += 1;
      return jsonResponse({ results: [searchRecord()] });
    });
    await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(calls, 2);
  });

  test('enforces one active provider request per runtime instance', async () => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const adapter = fixtureAdapter(async () => {
      await held;
      return jsonResponse({ results: [searchRecord()] });
    });
    const first = adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    await new Promise((resolve) => setImmediate(resolve));
    const second = await adapter.lookupDomain('example.net', { env: ENABLED_ENV });
    assert.equal(second.state, 'unavailable');
    assert.match(requiredValue(second.detail), /concurrency limit/i);
    requiredValue(release)();
    assert.equal((await first).state, 'success');
  });

  test('returns a stable validation error for non-domain input', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({ results: [] }));
    await assert.rejects(
      adapter.lookupDomain('192.0.2.1', { env: ENABLED_ENV }),
      /valid registrable domain/,
    );
  });
});
