import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THREATFOX_PROVIDER,
  THREATFOX_SEARCH_ENDPOINT,
  THREATFOX_MAX_RESULTS,
  THREATFOX_MAX_RESPONSE_BYTES,
  createThreatfoxIntelligenceAdapter,
  threatfoxConfiguration,
} from '../lib/threatfox-intelligence.mts';
import { requiredValue, stringValue } from './value-assertions.mts';

type AdapterDependencies = NonNullable<Parameters<typeof createThreatfoxIntelligenceAdapter>[0]>;
type FetchDetailed = NonNullable<AdapterDependencies['fetchDetailed']>;
type FetchCall = {
  url: Parameters<FetchDetailed>[0];
  options: Parameters<FetchDetailed>[1];
  dependencies: Parameters<FetchDetailed>[2];
};

const ENABLED_ENV = Object.freeze({
  WHOISLEUTH_ENABLE_THREATFOX: '1',
  WHOISLEUTH_DEPLOYMENT_PURPOSE: 'personal',
  ABUSECH_AUTH_KEY: 'fixture-auth-key',
});

function iocRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: '123456',
    ioc: 'example.com',
    threat_type: 'botnet_cc',
    threat_type_desc: 'Botnet command and control',
    ioc_type: 'domain',
    malware: 'win.fixture',
    malware_printable: 'Fixture family',
    confidence_level: 90,
    first_seen: '2026-07-14 01:02:03 UTC',
    last_seen: '2026-07-15 02:03:04 UTC',
    tags: ['fixture-tag'],
    reporter: 'untrusted-reporter',
    reference: 'https://untrusted.example/private?token=secret',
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
  requestedUrl = THREATFOX_SEARCH_ENDPOINT,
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
  return createThreatfoxIntelligenceAdapter({
    now: () => Date.parse('2026-07-15T03:04:05.000Z'),
    fetchDetailed: async (url, options, dependencies) => {
      calls.push({ url, options, dependencies });
      return detailedResponse(await responseFactory(), url);
    },
  });
}

describe('malware-IOC provider policy and configuration', () => {
  test('declares a bounded exact-domain, lookup-only provider', () => {
    assert.equal(THREATFOX_PROVIDER.id, 'threatfox_domain_ioc');
    assert.deepEqual(THREATFOX_PROVIDER.targets, { domain: 'registrable_domain' });
    assert.equal(THREATFOX_PROVIDER.interaction, 'lookup_only');
    assert.equal(THREATFOX_PROVIDER.terms.commercialUse, 'restricted');
    assert.equal(THREATFOX_PROVIDER.limits.cacheTtlMs, 0);
    assert.equal(THREATFOX_PROVIDER.limits.concurrency, 1);
    assert.equal(THREATFOX_PROVIDER.limits.maxResponseBytes, THREATFOX_MAX_RESPONSE_BYTES);
  });

  test('requires an enable switch and accepts the shared or legacy abuse.ch key', () => {
    assert.equal(threatfoxConfiguration({}).configured, false);
    assert.equal(threatfoxConfiguration({ WHOISLEUTH_ENABLE_THREATFOX: '1' }).configured, false);
    assert.equal(threatfoxConfiguration(ENABLED_ENV).configured, true);
    assert.equal(threatfoxConfiguration({
      WHOISLEUTH_ENABLE_THREATFOX: '1', URLHAUS_AUTH_KEY: 'legacy-fixture-key',
      WHOISLEUTH_DEPLOYMENT_PURPOSE: 'personal',
    }).configured, true);
    assert.equal(threatfoxConfiguration({
      ...ENABLED_ENV, ABUSECH_AUTH_KEY: 'bad key', URLHAUS_AUTH_KEY: 'legacy-fixture-key',
    }).authKey, 'legacy-fixture-key');
  });
});

describe('malware-IOC lookup', () => {
  test('qualifies equal-time conflicting publisher records instead of selecting higher confidence', async () => {
    const low = iocRecord({ confidence_level: 20 });
    const high = iocRecord({ confidence_level: 90 });
    for (const data of [[low, high], [high, low]]) {
      const result = await fixtureAdapter(async () => jsonResponse({ query_status: 'ok', data })).lookupDomain('example.com', { env: ENABLED_ENV });
      assert.equal(result.state, 'partial');
      assert.equal(result.observation.complete, false);
      assert.equal(result.observation.truncated, true);
      assert.deepEqual(result.findings, []);
      assert.match(result.observation.limitations.join(' '), /conflicting records/u);
      assert.equal(result.observation.diagnostics.discarded, 2);
    }
    const duplicate = await fixtureAdapter(async () => jsonResponse({ query_status: 'ok', data: [low, low] })).lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(duplicate.state, 'success');
    assert.equal(duplicate.findings.length, 1);
    assert.equal(duplicate.observation.complete, true);
    const newerLow = { ...low, last_seen: '2026-07-15 02:04:04 UTC' };
    const newer = await fixtureAdapter(async () => jsonResponse({ query_status: 'ok', data: [high, newerLow] })).lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(newer.state, 'success');
    assert.equal(newer.findings[0]?.confidence, 'low');
  });

  test('rejects zone-less provider times and canonicalizes explicit offsets', async () => {
    const invalid = await fixtureAdapter(async () => jsonResponse({
      query_status: 'ok', data: [iocRecord({ first_seen: '2026-07-14T12:00:00.000', last_seen: null })],
    })).lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(invalid.state, 'partial');
    assert.deepEqual(invalid.findings, []);
    const offset = await fixtureAdapter(async () => jsonResponse({
      query_status: 'ok', data: [iocRecord({ first_seen: '2026-07-14T12:00:00.000+01:00', last_seen: '2026-07-14T13:00:00.000+01:00' })],
    })).lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(offset.findings[0]?.firstObservedAt, '2026-07-14T11:00:00.000Z');
    assert.equal(offset.findings[0]?.lastObservedAt, '2026-07-14T12:00:00.000Z');
  });

  test('posts only an exact registrable-domain query to the fixed endpoint', async () => {
    const calls: FetchCall[] = [];
    const adapter = fixtureAdapter(async () => jsonResponse({ query_status: 'ok', data: [iocRecord()] }), calls);
    const result = await adapter.lookupDomain('login.example.com', { env: ENABLED_ENV });
    assert.equal(calls.length, 1);
    const call = requiredValue(calls[0]);
    const options = requiredValue(call.options);
    assert.equal(call.url, THREATFOX_SEARCH_ENDPOINT);
    assert.deepEqual(JSON.parse(stringValue(options.body)), {
      query: 'search_ioc', search_term: 'example.com', exact_match: true,
    });
    assert.equal(new Headers(options.headers).get('auth-key'), 'fixture-auth-key');
    assert.equal(requiredValue(call.dependencies).maxRedirects, 0);
    assert.equal(call.url.includes('fixture-auth-key'), false);
    assert.equal(result.state, 'success');
    assert.deepEqual(result.target, { type: 'domain', value: 'example.com', exposure: 'registrable_domain' });
    assert.equal(result.findings.length, 1);
    assert.equal(requiredValue(result.findings[0]).category, 'malware');
    assert.equal(requiredValue(result.findings[0]).confidence, 'high');
    assert.equal(requiredValue(result.findings[0]).referenceUrl, 'https://threatfox.abuse.ch/ioc/123456/');
    assert.equal(requiredValue(result.findings[0]).firstObservedAt, '2026-07-14T01:02:03.000Z');
    assert.equal(requiredValue(result.findings[0]).lastObservedAt, '2026-07-15T02:03:04.000Z');
    assert.equal(JSON.stringify(result).includes('untrusted-reporter'), false);
    assert.equal(JSON.stringify(result).includes('private?token'), false);
    assert.equal(JSON.stringify(result).includes('fixture-auth-key'), false);
  });

  test('keeps disabled configuration and neutral misses explicit without inference', async () => {
    let calls = 0;
    const adapter = fixtureAdapter(async () => {
      calls += 1;
      return jsonResponse({ query_status: 'no_result', data: [] });
    });
    assert.equal((await adapter.lookupDomain('example.com', { env: {} })).state, 'skipped');
    const miss = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(miss.state, 'not_found');
    assert.deepEqual(miss.findings, []);
    assert.match(miss.observation.limitations.join(' '), /not evidence.*safe/i);
    assert.match(miss.observation.limitations.join(' '), /expires older indicators/i);
    assert.equal(calls, 1);
  });

  test('rejects cross-domain and non-domain records rather than misattributing them', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({
      query_status: 'ok',
      data: [iocRecord(), iocRecord({ id: '2', ioc: 'example.net' }), iocRecord({ id: '3', ioc_type: 'url' })],
    }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(result.state, 'partial');
    assert.equal(result.findings.length, 1);
    assert.match(result.observation.limitations.join(' '), /2 provider records were omitted/i);
  });

  test('bounds findings and keeps truncation explicit', async () => {
    const data = Array.from({ length: THREATFOX_MAX_RESULTS + 4 }, (_, index) => iocRecord({ id: String(index + 1) }));
    const adapter = fixtureAdapter(async () => jsonResponse({ query_status: 'ok', data }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(result.state, 'partial');
    assert.equal(result.findings.length, THREATFOX_MAX_RESULTS);
    assert.equal(result.observation.truncated, true);
  });

  test('normalizes confidence conservatively and does not invent severity', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({
      query_status: 'ok',
      data: [
        iocRecord({ id: '1', confidence_level: 20 }),
        iocRecord({ id: '2', confidence_level: 60 }),
        iocRecord({ id: '3', confidence_level: '90' }),
      ],
    }));
    const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.deepEqual(result.findings.map((item) => item.confidence), ['low', 'medium', 'unknown']);
    assert.ok(result.findings.every((item) => item.severity === 'unknown'));
  });

  test('maps quota, credential, and upstream failures without retaining bodies', async () => {
    const fixtures: Array<{ status: number; expected: string; headers: Record<string, string> }> = [
      { status: 429, expected: 'rate_limited', headers: { 'retry-after': '90' } },
      { status: 403, expected: 'unavailable', headers: {} },
      { status: 503, expected: 'error', headers: {} },
    ];
    for (const fixture of fixtures) {
      const adapter = fixtureAdapter(async () => jsonResponse({ secret: 'provider detail' }, fixture.status, fixture.headers));
      const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
      assert.equal(result.state, fixture.expected);
      assert.equal(result.upstreamStatus, fixture.status);
      assert.equal(JSON.stringify(result).includes('provider detail'), false);
      if (fixture.status === 429) assert.equal(result.retryAfterSeconds, 90);
    }
  });

  test('rejects oversized, malformed, and unexpected successful responses', async () => {
    const fixtures = [
      createThreatfoxIntelligenceAdapter({
        fetchDetailed: async () => detailedResponse(jsonResponse({ query_status: 'ok', data: [] })),
        readResponse: async () => ({ text: '{}', truncated: true, bytesRead: THREATFOX_MAX_RESPONSE_BYTES }),
      }),
      fixtureAdapter(async () => new Response('{', { status: 200 })),
      fixtureAdapter(async () => jsonResponse({ query_status: 'ok', data: {} })),
    ];
    for (const adapter of fixtures) {
      const result = await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
      assert.equal(result.state, 'error');
      assert.deepEqual(result.findings, []);
    }
  });

  test('does not cache responses and enforces one active request per runtime', async () => {
    let calls = 0;
    const adapter = fixtureAdapter(async () => {
      calls += 1;
      return jsonResponse({ query_status: 'no_result', data: [] });
    });
    await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    await adapter.lookupDomain('example.com', { env: ENABLED_ENV });
    assert.equal(calls, 2);

    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const concurrent = fixtureAdapter(async () => {
      await held;
      return jsonResponse({ query_status: 'no_result', data: [] });
    });
    const first = concurrent.lookupDomain('example.com', { env: ENABLED_ENV });
    await new Promise((resolve) => setImmediate(resolve));
    const second = await concurrent.lookupDomain('example.net', { env: ENABLED_ENV });
    assert.equal(second.state, 'unavailable');
    requiredValue(release)();
    await first;
  });

  test('does not turn a negative status with retained records into an empty observation', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({
      query_status: 'no_result', data: [{ id: '1', ioc: 'example.test', ioc_type: 'domain' }],
    }));
    assert.equal((await adapter.lookupDomain('example.test', { env: ENABLED_ENV })).state, 'error');
  });

  test('returns a stable validation error for non-domain input', async () => {
    const adapter = fixtureAdapter(async () => jsonResponse({ query_status: 'no_result' }));
    await assert.rejects(adapter.lookupDomain('192.0.2.1', { env: ENABLED_ENV }), /valid registrable domain/);
  });
});
