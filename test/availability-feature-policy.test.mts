import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDomainAvailability, fetchHomepage } from '../lib/availability.mts';
import { fetchFaviconHash } from '../lib/favicon.mts';
import { EXACT_ONLY_SVG } from './favicon-image-fixtures.mts';
import type { collectDnsIntelligence } from '../lib/dns-intelligence.mts';
import { networkFeaturePolicy } from '../lib/feature-policy.mts';
import { classifyQuery } from '../lib/classify.mts';
import { createLookupCollectionReceiptTracker } from '../lib/lookup-collection-receipt.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { buildLookupEvidenceReport } from '../lib/evidence-report.mts';
import { normalizeLookupSourceSettlement } from '../lib/lookup-source-progress.mts';
import { recordValue, stringValue } from './value-assertions.mts';
import { compareCaseEvidence, normalizeSnapshot } from '../packages/cases/case-evidence-model.mts';

async function availability(domain: string, options: unknown): Promise<Record<string, unknown>> {
  return recordValue(await checkDomainAvailability(
    domain,
    options as Parameters<typeof checkDomainAvailability>[1],
  ));
}

test('disabled DNS and website probes produce skipped unknown evidence without network calls', async () => {
  let dnsCalls = 0;
  let delegationCalls = 0;
  let homepageCalls = 0;
  let faviconCalls = 0;
  let tlsCalls = 0;
  const result = await availability('example.com', {
    featurePolicy: networkFeaturePolicy({
      WHOISLEUTH_DISABLE_DNS_INTELLIGENCE: '1',
      WHOISLEUTH_DISABLE_WEBSITE_PROBE: '1',
      WHOISLEUTH_DISABLE_TLS_INTELLIGENCE: '1',
    }),
    rdapRecord: {
      rdapServer: 'https://rdap.example/domain/example.com',
      upstreamStatus: 200,
      parsed: {
        domain: 'EXAMPLE.COM',
        statuses: [],
        nameservers: [],
        registrar: { name: 'Example Registrar' },
        registrant: null,
        abuse: null,
        events: [],
        lifecycle: {},
        dnssec: null,
      },
    },
    resolveNs: async () => { delegationCalls += 1; throw new Error('must not run'); },
    collectDnsIntelligence: async () => { dnsCalls += 1; throw new Error('must not run'); },
    fetchHomepage: async () => { homepageCalls += 1; throw new Error('must not run'); },
    fetchFaviconHash: async () => { faviconCalls += 1; throw new Error('must not run'); },
    collectTlsIntelligence: async () => { tlsCalls += 1; throw new Error('must not run'); },
  });

  assert.equal(dnsCalls, 0);
  assert.equal(delegationCalls, 0);
  assert.equal(homepageCalls, 0);
  assert.equal(faviconCalls, 0);
  assert.equal(tlsCalls, 0);
  assert.equal(result.state, 'registered');
  assert.equal(result.activityStatus, 'unknown');
  assert.equal(result.websiteProbeStatus, 'skipped');
  assert.equal(recordValue(result.http).status, 'skipped');
  assert.equal(result.deepScanComplete, false);
  assert.equal(normalizeLookupSourceSettlement('domain_evidence', 'fulfilled', result).state, 'partial');
  assert.doesNotMatch(stringValue(result.detail), /no for-sale/u);
  assert.match(stringValue(result.websiteProbeDetail), /disabled by deployment policy/i);
  assert.equal(recordValue(result.dns).status, 'skipped');
  assert.equal(recordValue(result.dns).complete, false);
  assert.equal(recordValue(result.tls).status, 'skipped');
  assert.equal(recordValue(result.tls).complete, false);
  assert.equal(result.hasMx, null);
  assert.equal(result.hasSpf, null);
  assert.equal(result.hasDmarc, null);
});

test('Deep receipts qualify child failures, truncation and page coverage independently of policy', async () => {
  const domain = 'example.test';
  const rdap = { upstreamStatus: 200, parsed: { domain, nameservers: [], statuses: [], events: [] } };
  const ok = { status: 'success', complete: true, truncated: false };
  const failed = { status: 'error', complete: false, truncated: false };
  for (const scenario of ['failed', 'partial', 'truncated', 'unknown icon', 'complete'] as const) {
    const pageFailed = scenario === 'failed';
    const truncated = scenario === 'truncated';
    const result = await availability(domain, {
      featurePolicy: networkFeaturePolicy({}),
      rdapRecord: rdap,
      collectDnsIntelligence: async () => ({ ...(pageFailed || scenario === 'partial' ? failed : ok), records: { ns: [] } }),
      collectTlsIntelligence: async () => pageFailed ? failed : ok,
      fetchHomepage: async () => ({
        text: pageFailed ? null : '<title>Example</title>', status: pageFailed ? 'inconclusive' : 'fetched',
        detail: 'Fixture website observation.',
        http: pageFailed ? failed : { ...ok, response: { bodyTruncated: truncated, contentType: 'text/html' } },
      }),
      fetchFaviconHash: async () => pageFailed || scenario === 'unknown icon' ? null : { hash: 'a'.repeat(64), phash: null },
    });
    assert.equal(result.deepScanComplete, true, 'An enabled Deep attempt is not a Fast lookup.');
    assert.equal(stringValue(result.detail).includes('no for-sale'), !pageFailed && !truncated);
    const tracker = createLookupCollectionReceiptTracker(classifyQuery(domain), {});
    tracker.started('domain_evidence');
    tracker.settled('domain_evidence', 'fulfilled', result);
    const receipt = JSON.parse(JSON.stringify(tracker.finish())) as ReturnType<typeof tracker.finish>;
    const row = receipt.sources.find(source => source.source === 'domain_evidence')!;
    assert.equal(row.attempt, 'started');
    assert.equal(row.settlement, scenario === 'complete' ? 'success' : 'partial', scenario);
    assert.equal(row.complete, scenario === 'complete');
    assert.equal(row.truncated, truncated);
    const exported = buildLookupEvidence({
      query: domain, type: 'domain', registrableDomain: domain, inputHostname: domain,
      rdap, diagnostics: { rdap: { status: 'success' }, whois: { status: 'unsupported' } },
      availability: JSON.parse(JSON.stringify({ ...result, applicable: true, domain })), collectionReceipt: receipt,
    }, { generatedAt: '2026-07-02T00:00:00.000Z' });
    assert.equal(Object.hasOwn(exported, 'collectionReceipt'), false);
    const assessment = buildLookupEvidenceReport(exported).assessment;
    assert.equal(assessment.find(field => field.label === 'Core Deep sources enabled')?.value, 'Yes');
    assert.equal(assessment.find(field => field.label === 'Page and favicon collection')?.value,
      pageFailed || truncated || scenario === 'unknown icon' ? 'Partial' : 'Complete');
  }
  const legacy = buildLookupEvidenceReport({ analysis: { availability: {
    detail: 'Domain is registered and shows no for-sale signals.', deepScanComplete: true,
  } } });
  assert.doesNotMatch(JSON.stringify(legacy), /no for-sale|Deep scan complete/u);
});

test('an incomplete page review cannot clear a previously observed external form in a Case', async () => {
  const domain = 'example.test';
  const form = '<form action="https://forms.example.test/"><input type=password></form>';
  const capture = async (html: string, status = 200, range?: string) => {
    const headers = new Headers({ 'content-type': 'text/html' });
    if (range !== undefined) headers.set('content-range', range);
    const entry = await availability(domain, {
      rdapRecord: { upstreamStatus: 200, parsed: { domain, nameservers: [] } },
      collectDnsIntelligence: async () => ({ status: 'success', records: { ns: [] } }),
      collectTlsIntelligence: async () => ({ status: 'success' }),
      fetchHomepage: () => fetchHomepage(domain, { fetcher: async () => new Response(html, { status, headers }) }),
      fetchFaviconHash: () => fetchFaviconHash(domain, { fetcher: async () => new Response(new Uint8Array(EXACT_ONLY_SVG), { status, headers }) }),
    });
    const { hasPasswordField, hasExternalFormAction, hasExternalPasswordForm, webCollectionQuality } = entry;
    const snapshot = normalizeSnapshot({ availability: 'registered', scanDepth: 'deep', capturedAt: '2026-08-02T00:00:00Z',
      hasPasswordField, hasExternalFormAction, hasExternalPasswordForm, webCollectionQuality });
    assert.ok(snapshot);
    return { entry, snapshot };
  };
  const previous = { ...(await capture(form)).snapshot, capturedAt: '2026-08-01T00:00:00.000Z' };
  assert.equal(previous.hasExternalFormAction, true);
  for (const count of [509, 510, 511, 512, 513]) {
    const { entry, snapshot } = await capture('<meta>'.repeat(count) + form);
    assert.equal(entry.hasPasswordField, true);
    assert.equal(entry.hasExternalPasswordForm, true);
    assert.notEqual(entry.hasExternalFormAction, false);
    assert.ok(!compareCaseEvidence(previous, snapshot).some(c => c.field === 'hasExternalFormAction'));
    if (count >= 512) assert.equal(recordValue(entry.webCollectionQuality).page, 'partial');
  }
  for (const [status, range] of [[206], [206, 'bytes 0-20/200'], [206, 'bytes 20-40/200'], [200, 'bytes 0-20/200'], [200, 'malformed'], [404]] as const) {
    const { entry, snapshot } = await capture('<title>Example</title>', status, range);
    const response = recordValue(recordValue(entry.http).response);
    assert.equal(response.status, status);
    assert.equal(response.bodyHash, null);
    assert.equal(entry.faviconHash, null);
    assert.doesNotMatch(String(entry.detail), /no for-sale/u);
    assert.deepEqual(compareCaseEvidence(previous, snapshot), []);
  }
  for (const count of [63, 64, 65]) {
    const { entry } = await capture('<script></script>'.repeat(count) + '<script>const id = "GTM-REAL";</script>');
    assert.equal(recordValue(entry.webCollectionQuality).page, count < 64 ? 'complete' : 'partial');
    const identifiers = recordValue(entry.pageIdentity).trackingIdentifiers;
    assert.deepEqual(identifiers, count < 64 ? [{ type: 'tag-container', value: 'GTM-REAL' }] : []);
  }
  const empty = await capture('<title>Example</title>');
  assert.ok(empty.entry.faviconHash);
  assert.ok(compareCaseEvidence(previous, empty.snapshot).some(c => c.field === 'hasExternalFormAction'));
});

test('only eligible HTML supplies document evidence or declared icons to a Deep receipt', async () => {
  const domain = 'example.test';
  const icon = 'https://icon.example.test/declared.svg';
  const markup = "<title>Example</title><link rel=icon href='" + icon + "'><meta name=generator content=Hugo>"
    + '<form action=https://forms.example.test><input type=password></form>';
  const ok = { status: 'success', complete: true, truncated: false };
  for (const [contentType, eligible] of [
    ['application/json; charset=utf-8', false], ['text/plain', false], ['text/html-example', false],
    ['text/html; charset=utf-8', true], ['Application/XHTML+XML', true],
  ] as const) {
    const icons: string[] = [];
    const result = await availability(domain, {
      featurePolicy: networkFeaturePolicy({}),
      rdapRecord: { upstreamStatus: 200, parsed: { domain, nameservers: [], statuses: [], events: [] } },
      collectDnsIntelligence: async () => ({ ...ok, records: { ns: [] } }),
      collectTlsIntelligence: async () => ok,
      fetchHomepage: () => fetchHomepage(domain, {
        fetcher: async () => new Response(eligible ? markup : JSON.stringify({ example: markup }), {
          headers: { 'content-type': contentType, server: 'Caddy', 'strict-transport-security': 'max-age=86400' },
        }),
      }),
      fetchFaviconHash: (_host: string, options: Parameters<typeof fetchFaviconHash>[1]) => fetchFaviconHash(domain, {
        ...options, fetcher: async url => { icons.push(url); return new Response(new Uint8Array(EXACT_ONLY_SVG)); },
      }),
    });
    assert.deepEqual(icons, [eligible ? icon : 'https://example.test/favicon.ico'], contentType);
    const response = recordValue(recordValue(result.http).response);
    assert.equal(response.status, 200);
    assert.equal(response.contentType, contentType);
    assert.equal(response.bodyInspected, true);
    assert.equal(recordValue(response.securityHeaders).strictTransportSecurity, 'observed');
    assert.equal(result.activityStatus, 'active');
    assert.equal(result.hasPasswordField, eligible ? true : null);
    assert.equal(result.pageTitle, eligible ? 'Example' : null);
    assert.equal(result.pageIdentity !== null, eligible);
    assert.equal(stringValue(result.detail).includes('no for-sale'), eligible);
    assert.deepEqual(result.webCollectionQuality, { version: 1, page: eligible ? 'complete' : 'unavailable',
      favicon: 'complete', combined: eligible ? 'complete' : 'partial' });
    if (!eligible) {
      for (const key of ['hasExternalPasswordForm', 'hasExternalFormAction', 'credentialSurfaceProfile',
        'structuredDataIdentity', 'clientBehaviorProfile', 'pageRoleProfile']) assert.equal(result[key], null, key);
      assert.deepEqual(result.externalAssetHosts, []);
      const technology = recordValue(result.technologyProfile);
      assert.equal(technology.status, 'partial');
      assert.match(JSON.stringify(technology.findings), /caddy/u);
      assert.doesNotMatch(JSON.stringify(result), /hugo|forms\.example|declared\.svg/iu);
    }
    const tracker = createLookupCollectionReceiptTracker(classifyQuery(domain), {});
    tracker.started('domain_evidence');
    tracker.settled('domain_evidence', 'fulfilled', result);
    const row = tracker.finish().sources.find(source => source.source === 'domain_evidence')!;
    assert.equal(row.complete, eligible);
    assert.equal(row.settlement, eligible ? 'success' : 'partial');
  }
});

test('a disabled registry source prevents otherwise successful deep evidence being marked complete', async () => {
  const result = await availability('example.com', {
    featurePolicy: networkFeaturePolicy({ WHOISLEUTH_DISABLE_WHOIS: '1' }),
    rdapRecord: {
      rdapServer: 'https://rdap.example/domain/example.com',
      upstreamStatus: 200,
      parsed: {
        domain: 'EXAMPLE.COM',
        statuses: [],
        nameservers: ['NS1.EXAMPLE.COM'],
        registrar: { name: 'Example Registrar' },
        registrant: null,
        abuse: null,
        events: [],
        lifecycle: {},
        dnssec: null,
      },
    },
    collectDnsIntelligence: async () => ({
      status: 'complete',
      complete: true,
      records: { a: [], aaaa: [], cname: [], ns: ['ns1.example.com'], mx: [], spf: [], dmarc: [], caa: [] },
      hasMx: false,
      hasNullMx: false,
      mxHosts: [],
      hasSpf: false,
      hasDmarc: false,
    }),
    fetchHomepage: async () => ({ text: '<title>Example</title>', status: 'active', detail: 'Homepage responded.' }),
    fetchFaviconHash: async () => null,
    collectTlsIntelligence: async () => ({
      version: 1,
      status: 'success',
      source: 'tls',
      complete: true,
      certificate: { fingerprintSha256: 'a'.repeat(64) },
    }),
  });

  assert.equal(result.state, 'registered');
  assert.equal(result.websiteProbeStatus, 'active');
  assert.equal(result.deepScanComplete, false);
  assert.equal(recordValue(result.tls).status, 'success');
});

test('deep DNS collection receives the bounded registry publication without another RDAP request', async () => {
  const parsedRegistry = {
    domain: 'EXAMPLE.COM',
    statuses: [],
    nameservers: ['NS1.EXAMPLE.COM'],
    nameserverDetails: [{ name: 'NS1.EXAMPLE.COM', addresses: ['192.0.2.53'] }],
    delegationSigned: true,
    dsData: [{ keyTag: 1, algorithm: 13, digestType: 2, digest: 'aa' }],
    registrar: { name: 'Example Registrar' },
    registrant: null,
    abuse: null,
    events: [],
    lifecycle: {},
    dnssec: 'signed',
  };
  let dnsCalls = 0;
  await availability('example.com', {
    includeExtendedDnsContext: true,
    featurePolicy: networkFeaturePolicy({
      WHOISLEUTH_DISABLE_WHOIS: '1',
      WHOISLEUTH_DISABLE_WEBSITE_PROBE: '1',
      WHOISLEUTH_DISABLE_TLS_INTELLIGENCE: '1',
    }),
    rdapRecord: {
      upstreamStatus: 200,
      parsed: parsedRegistry,
    },
    collectDnsIntelligence: async (
      _domain: string,
      options: Parameters<typeof collectDnsIntelligence>[1],
    ) => {
      dnsCalls += 1;
      assert.equal(options?.includeExtendedContext, true);
      assert.equal(options?.registryEvidence, parsedRegistry);
      return {
        status: 'success',
        complete: true,
        records: { a: [], aaaa: [], cname: [], ns: ['ns1.example.com'], mx: [], spf: [], dmarc: [], caa: [] },
        hasMx: false,
        hasNullMx: false,
        mxHosts: [],
        hasSpf: false,
        hasDmarc: false,
      };
    },
  });

  assert.equal(dnsCalls, 1);
});

test('enabled TLS evidence collection runs once in parallel and remains explicit in deep evidence', async () => {
  let tlsCalls = 0;
  const result = await availability('example.com', {
    featurePolicy: networkFeaturePolicy({
      WHOISLEUTH_DISABLE_WHOIS: '1',
      WHOISLEUTH_DISABLE_DNS_INTELLIGENCE: '1',
      WHOISLEUTH_DISABLE_WEBSITE_PROBE: '1',
    }),
    rdapRecord: {
      upstreamStatus: 200,
      parsed: { statuses: [], nameservers: [], events: [], lifecycle: {} },
    },
    collectTlsIntelligence: async (domain: string) => {
      tlsCalls += 1;
      assert.equal(domain, 'example.com');
      return {
        version: 1,
        status: 'success',
        source: 'tls',
        complete: true,
        certificate: { fingerprintSha256: 'b'.repeat(64) },
      };
    },
  });

  assert.equal(tlsCalls, 1);
  const tls = recordValue(result.tls);
  assert.equal(tls.status, 'success');
  assert.equal(recordValue(tls.certificate).fingerprintSha256, 'b'.repeat(64));
});
