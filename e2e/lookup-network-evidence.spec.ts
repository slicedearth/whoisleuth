import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ALLOWED_ORIGIN, expect, test } from './fixtures';
import { readFile } from 'node:fs/promises';
import { expandLookupFamilies, openLookupOptions, expectNoHorizontalOverflow, failNextBrowserLocalManifestWrite, holdBrowserLocalReads, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { BRAND_PROFILE_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { MAX_REHEARSAL_RECORDS } from '../packages/interchange/dns-change-rehearsal.mts';
import {
  BROWSER_LIBRARY_PROFILE_VERSION,
  TECHNOLOGY_PROFILE_VERSION,
  WEBSITE_SECURITY_POSTURE_VERSION,
} from '../lib/lookup-child-profile-contract.mts';
import { TLS_PROFILE_VERSION } from '../lib/lookup-network-evidence-bounds.mts';
import { DNS_QUERY_OUTCOMES } from '../packages/evidence/dns-query-outcome.mts';
import { analyzeWebsiteTechnology } from '../lib/website-technology.mts';
import { analyzeWebsiteSecurityPosture } from '../lib/website-security-posture.mts';
import { expectLookupTargetAligned, sectionedLookupFixture } from './lookup-design-fixtures';
import { buildHttpObservation, failedHttpObservation } from '../lib/http-intelligence.mts';
import { createLookupViewModel, parseLookupHttpResponse } from '../lib/lookup-response-contract.mts';
import { buildTlsObservation } from '../lib/tls-intelligence.mts';
import { MAX_WHOIS_QUERY_HOPS } from '../lib/whois-contracts.mts';
import { collectResolverComparison } from '../lib/resolver-comparison.mts';
import { extractHtmlSignals } from '../lib/html-signals.mts';

// Lookup fixtures use injected protocol responses or locally rejected inputs. The shared
// browser and server guards prevent live collection.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('whoisleuth:lookup-presentation:v1', JSON.stringify({
      version: 1,
      density: 'standard',
      task: 'general',
    }));
  });
  await page.goto('/lookup');
});

async function openResolverPanel(page: Page, hostname: string) {
  await page.locator('#query').fill(hostname);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  const dns = page.getByRole('region', { name: 'DNS evidence', exact: true });
  await expect(dns.getByRole('heading', { name: 'DNS evidence' })).toBeVisible();
  const panel = dns.locator('details').filter({ has: page.locator(':scope > summary', { hasText: 'Compare selected resolvers' }) });
  await panel.locator(':scope > summary').click();
  return { dns, panel };
}

test('selected resolver comparison stays unavailable until the deployment opts in', async ({ page }) => {
  const hostname = 'portal.example.test';
  const base = sectionedLookupFixture('example.test');
  await page.route('**/api/lookup?*', route => route.fulfill({ json: { ...base, query: hostname, inputHostname: hostname, isSubdomain: true,
    availability: { ...base.availability, observationHostname: hostname } } }));
  let requests = 0;
  await page.route('**/api/resolver-compare?*', route => { requests++; return route.abort(); });
  const { panel } = await openResolverPanel(page, hostname);
  await expect(panel.getByText('Selected resolver comparison is not enabled for this deployment.', { exact: true })).toBeVisible();
  const cloudflare = panel.getByRole('checkbox', { name: 'Cloudflare', exact: true });
  await expect(cloudflare).toHaveCount(1);
  await expect(cloudflare).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Compare resolvers', exact: true })).toBeDisabled();
  expect(requests).toBe(0);
});

test('selected resolver review uses the observed child hostname and leaves the original Lookup unchanged', async ({ page }, testInfo) => {
  const hostname = 'portal.example.test';
  const base = sectionedLookupFixture('example.test');
  const lookup = { ...base, query: hostname, inputHostname: hostname, isSubdomain: true,
    availability: { ...base.availability, observationHostname: hostname } };
  // The real server keeps this feature off by default; enable only its capability entry here.
  await page.route(`${ALLOWED_ORIGIN}/api/capabilities`, async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    const report = await response.json() as { features: Array<{ id: string; status: string; reason?: string }> };
    const resolver = report.features.find(feature => feature.id === 'resolver_comparison');
    expect(resolver?.status).toBe('disabled');
    report.features = report.features.map(feature => {
      if (feature.id !== 'resolver_comparison') return feature;
      const { reason: _reason, ...enabled } = feature;
      return { ...enabled, status: 'supported' };
    });
    await route.fulfill({ response, json: report });
  });
  await page.goto('/lookup');
  await page.route('**/api/lookup?*', route => route.fulfill({ json: lookup }));
  const report = await collectResolverComparison(hostname, 'cloudflare,google', {}, {
    now: () => '2026-10-01T00:00:00.000Z',
    fetch: async url => {
      const type = new URL(url).searchParams.get('type') === 'A' ? 1 : 28;
      return Response.json({ Status: type === 1 ? 2 : 0, RA: true, TC: false, AD: false,
        Question: [{ name: `${hostname}.`, type }],
        Answer: type === 1 ? [] : [{ name: `${hostname}.`, type, TTL: 300, data: '2001:db8::1' }] });
    },
  });
  let requests = 0;
  await page.route('**/api/resolver-compare?*', async route => {
    requests++;
    const url = new URL(route.request().url());
    expect(url.searchParams.get('q')).toBe(hostname);
    expect(url.searchParams.get('resolvers')).toBe('cloudflare,google');
    await route.fulfill({ json: report });
  });
  const { dns, panel } = await openResolverPanel(page, hostname);
  const action = panel.getByRole('button', { name: 'Compare resolvers', exact: true });
  await expect(action).toBeDisabled();
  expect(requests).toBe(0);
  await panel.getByRole('checkbox', { name: 'Cloudflare', exact: true }).check();
  await panel.getByRole('checkbox', { name: 'Google Public DNS', exact: true }).check();
  await action.click();
  const results = panel.getByRole('region', { name: 'Resolver comparison results' });
  await expect(results).toBeVisible();
  await expect(panel.getByRole('status').filter({ hasText: 'Resolver comparison finished' }))
    .toHaveText('Resolver comparison finished: A Incomplete, AAAA Converged.');
  await expect(results.getByRole('heading', { name: /^A incomplete$/iu })).toBeVisible();
  await expect(results.getByRole('heading', { name: /^AAAA converged$/iu })).toBeVisible();
  await expect(results).toContainText('2001:db8::1');
  await expect(dns).toContainText('192.0.2.10');
  expect(requests).toBe(1);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await page.evaluate(() => window.scrollTo(0, 0));
        const clip = await panel.boundingBox(); expect(clip).not.toBeNull();
        await page.screenshot({ path: testInfo.outputPath(`resolver-${width}-${theme}.png`), fullPage: true, clip: clip! });
      }
    }
  }
  const replacement = { ...base, query: 'sibling.example.test', inputHostname: 'sibling.example.test', isSubdomain: true,
    availability: { ...base.availability, observationHostname: 'sibling.example.test' } };
  await page.route('**/api/lookup?*', route => route.fulfill({ json: replacement }));
  await page.locator('#query').fill('sibling.example.test');
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  if (await panel.getAttribute('open') === null) await panel.locator(':scope > summary').click();
  await expect(panel).toContainText('sibling.example.test');
  await expect(panel.getByRole('region', { name: 'Resolver comparison results' })).toHaveCount(0);
  await expect(panel.getByRole('status').filter({ hasText: 'Resolver comparison finished' })).toHaveCount(0);
  await expect(panel.getByRole('checkbox', { name: 'Cloudflare', exact: true })).not.toBeChecked();
  expect(requests).toBe(1);
});

test('source scope keeps completed identities separate from query drafts and replacement results', async ({ page }, testInfo) => {
  let requests = 0;
  const base = sectionedLookupFixture('example.test');
  const http = { ...base.availability.http,
    requestUrl: 'https://portal.example.test/selected', finalUrl: 'https://landing.example.test/destination',
    redirects: [], redirectCount: 0,
  };
  const dns = { status: 'partial', observedAt: '2026-01-01T05:00:00.000Z',
    records: { a: [], aaaa: ['2001:db8::1'], mx: [], dmarc: [] },
    diagnostics: { a: { status: 'not_found', detail: 'no_data' }, aaaa: { status: 'success', detail: 'records' },
      mx: { status: 'error', detail: 'timeout' } },
  };
  const fixture = { ...base, query: 'portal.example.test', inputHostname: 'portal.example.test', isSubdomain: true,
    diagnostics: { ...base.diagnostics, whois: { ...base.diagnostics.whois, status: 'partial' } },
    availability: { ...base.availability, observationHostname: 'portal.example.test', webObservationMode: 'selected_url', http, dns,
      tls: buildTlsObservation({ sniHost: 'portal.example.test', peerCertificate: { subjectaltname: 'DNS:*.example.test' } },
        { observedAt: '2026-01-01T07:00:00.000Z', now: new Date('2026-01-01T07:00:00.000Z') }),
    },
    rdap: { ...base.rdap, parsed: { domain: 'registry.example.test', entitiesByRole: {} }, fetchedAt: '2026-01-01T01:00:00.000Z' },
    whois: { parsed: { domainName: 'whois.example.test' }, chain: [
      { server: 'whois.registry.example.test', queriedAt: '2026-01-01T03:00:00.000Z' },
      { server: 'whois.registrar.example.test', queriedAt: '2026-01-01T04:00:00.000Z' },
      ...Array.from({ length: MAX_WHOIS_QUERY_HOPS - 2 }, (_, index) => ({ server: `whois.hop${index + 3}.example.test` })),
      { server: 'whois.unissued.example.test', queryProfile: 'not-issued' },
    ] },
  };
  const admitted = parseLookupHttpResponse(fixture);
  expect(admitted.ok).toBe(true);
  if (!admitted.ok) throw new Error('The synthetic Lookup must be admitted before exercising the view.');
  expect(createLookupViewModel(admitted.value).tlsAltNames.dnsNames).toEqual(['*.example.test']);
  await page.route('**/api/lookup?*', async route => {
    requests += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) });
  });
  await page.locator('#query').fill(http.requestUrl);
  await page.getByRole('radio', { name: /Deep/u }).check();
  const selectedUrl = page.getByRole('checkbox', { name: /^Collect the selected URL instead of the homepage/u });
  await selectedUrl.check();
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  const scope = page.locator('details').filter({ has: page.locator(':scope > summary', { hasText: 'What each source describes' }) });
  const summary = scope.locator(':scope > summary');
  await expect(summary).toHaveCount(1);
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(scope).toHaveAttribute('open', '');
  const value = (source: string, label: string) => scope.getByRole('region', { name: `${source} scope`, exact: true })
    .locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).getByRole('definition');
  await expect(value('Registry RDAP', 'Returned domain')).toHaveText('registry.example.test');
  await expect(value('WHOIS', 'Returned domain')).toHaveText('whois.example.test');
  await expect(value('WHOIS', 'Hop 2 · whois.registrar.example.test')).toContainText('04:00:00 UTC');
  await expect(value('WHOIS', 'Hop 3 · whois.hop3.example.test')).toHaveText('Query time not retained');
  await expect(value('WHOIS', `Hop ${MAX_WHOIS_QUERY_HOPS + 1} · whois.unissued.example.test`)).toHaveText('Not queried');
  await expect(value('DNS', 'Collection hostname')).toHaveText('portal.example.test');
  await expect(value('DNS', 'A outcome')).toHaveText('No data for this record type (NODATA)');
  await expect(value('DNS', 'AAAA outcome')).toHaveText('Records returned');
  await expect(value('DNS', 'MX outcome')).toHaveText('DNS query timed out');
  await expect(value('DNS', 'TXT (DMARC) outcome')).toHaveText('Exact outcome not retained');
  await expect(value('HTTP', 'Final URL')).toHaveText('https://landing.example.test/destination');
  await expect(value('TLS connection and certificate', 'Certificate DNS names')).toHaveText('*.example.test');

  await page.locator('#query').fill('https://different.example.test/private-draft?secret=sentinel#private');
  await expect(value('DNS', 'Collection hostname')).toHaveText('portal.example.test');
  await expect(scope).not.toContainText('private-draft');
  await expect(scope).not.toContainText('sentinel');
  for (const viewport of [{ width: 1280, height: 720 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await scope.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      await expect(value('HTTP', 'Final URL')).toBeVisible();
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`source-scope-${viewport.width}-${theme}.png`) });
    }
  }
  expect(requests).toBe(1);
  Object.assign(http, { status: 'error', complete: false, finalUrl: null, response: null });
  expect(parseLookupHttpResponse(fixture).ok).toBe(true);
  await page.locator('#query').fill(http.requestUrl);
  await openLookupOptions(page);
  await selectedUrl.check();
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  if (await scope.getAttribute('open') === null) await summary.click();
  await expect(value('HTTP', 'Final URL')).toHaveText('Not retained');
  await expect(scope).not.toContainText('https://landing.example.test/destination');
  expect(requests).toBe(2);
});

test('DNS review separates IPv4 negative answers from working IPv6 and failed queries', async ({ page }, testInfo) => {
  let requests = 0;
  type Answer = Readonly<{ values?: readonly unknown[]; status: string; detail: string; limit?: Readonly<Record<string, unknown>> }>;
  let answers: Readonly<Record<string, Answer>> = {};
  await page.route('**/api/lookup?*', async route => {
    requests += 1;
    const families = Object.entries(answers);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      query: 'example.test', type: 'domain', inputHostname: 'example.test', registrableDomain: 'example.test',
      rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
      availability: { state: 'registered', domain: 'example.test', dns: {
        version: 1, source: 'dns', status: 'partial', complete: false, observedAt: '2026-09-01T00:00:00.000Z',
        records: { ...Object.fromEntries(families.map(([family, { values }]) => [family, values ?? []])), aaaa: ['2001:db8::1'] }, diagnostics: {
          ...Object.fromEntries(families.map(([family, { status, detail, limit }]) => [family, { status, detail, ...limit }])),
          aaaa: { status: 'success', detail: 'records' }, mx: { status: 'error' },
        },
      } },
    }) });
  });
  // A status that contradicts its own detail is neither an answer nor an absence, with or without retained values.
  const unreadable = DNS_QUERY_OUTCOMES.invalid_response.label;
  const longPolicy = 'v=spf1 include:_spf.mail-provider.example include:_spf.support-provider.example -all';
  const addresses = Array.from({ length: 8 }, (_, index) => `192.0.2.${10 + index}`);
  const cases: ReadonlyArray<Readonly<{ name: string; answers: Readonly<Record<string, Answer>>; rows: Readonly<Record<string, string | RegExp>>; layout?: boolean }>> = [
    { name: 'no_data', answers: { a: { status: 'not_found', detail: 'no_data' } }, rows: { A: 'No data for this record type (NODATA)' }, layout: true },
    { name: 'name_not_found', answers: { a: { status: 'not_found', detail: 'name_not_found' } }, rows: { A: 'Name not found by resolver' } },
    { name: 'timeout', answers: { a: { status: 'error', detail: 'timeout' } }, rows: { A: 'DNS query timed out' } },
    { name: 'multiple', layout: true, answers: {
      a: { values: addresses, status: 'success', detail: 'records', limit: { discarded: 1 } },
      ns: { values: ['ns1.example.test', 'ns2.example.test'], status: 'success', detail: 'records' },
      spf: { values: [longPolicy], status: 'success', detail: 'records' },
      caa: { values: [{ critical: 0, tag: 'iodef', value: 'mailto:report@example.test' }], status: 'success', detail: 'records' },
    }, rows: { SPF: longPolicy } },
    { name: 'contradictory-populated', layout: true, answers: {
      a: { values: ['192.0.2.1'], status: 'success', detail: 'timeout' },
      ns: { values: ['ns1.example.test'], status: 'success', detail: 'name_not_found' },
      caa: { values: [{ critical: 0, tag: 'issue', value: 'ca.example' }], status: 'success', detail: 'records' },
    }, rows: { A: `192.0.2.1 · ${unreadable}`, Nameservers: `ns1.example.test · ${unreadable}`, CAA: '0 issue ca.example' } },
    { name: 'contradictory-empty', answers: {
      a: { status: 'success', detail: 'timeout' },
      ns: { status: 'success', detail: 'name_not_found' },
      caa: { status: 'not_found', detail: 'timeout' },
      spf: { status: 'not_found', detail: 'no_data' },
    }, rows: { A: unreadable, Nameservers: /^Not established/u, CAA: /^Not established/u, SPF: 'Not observed' } },
    // A cut answer keeps the values it returned, but shows neither a complete set nor an absence.
    { name: 'cut', answers: {
      a: { values: ['192.0.2.1'], status: 'success', detail: 'records', limit: { discarded: 1 } },
      ns: { status: 'success', detail: 'records', limit: { discarded: 1 } },
      caa: { status: 'success', detail: 'records', limit: { truncated: true } },
      spf: { status: 'not_found', detail: 'no_data' },
    }, rows: { A: /^192\.0\.2\.1 · ./u, Nameservers: /^Not established/u, CAA: /^Not established/u, SPF: 'Not observed' } },
  ];
  for (const { name, answers: supplied, rows, layout } of cases) {
    answers = supplied;
    await page.locator('#query').fill('example.test');
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await expandLookupFamilies(page);
    const card = page.locator('.dns-card');
    await expect(card).toBeVisible();
    const addressRow = card.locator('.dns-grid article').filter({ has: page.getByText('A', { exact: true }) });
    if (name === 'multiple') {
      await expect(addressRow.getByRole('listitem')).toHaveText(addresses);
      await expect(addressRow.locator('p')).toContainText('withheld');
      const caa = card.locator('.dns-grid bdi').filter({ hasText: 'mailto:report@example.test' });
      await expect(caa).toHaveText('0 iodef mailto:report@example.test');
      await expect(caa.locator('wbr')).toHaveCount(0);
      const ipv6 = card.locator('.dns-grid bdi').filter({ hasText: '2001:db8::1' });
      await expect(ipv6.locator('wbr').first()).toBeAttached();
      const font = await addressRow.getByRole('listitem').first().evaluate(node => getComputedStyle(node).fontFamily);
      await expect(caa).toHaveCSS('font-family', font);
    }
    for (const [label, value] of Object.entries({ ...rows, AAAA: '2001:db8::1' })) {
      const row = card.locator('.dns-grid article').filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
      await expect(row).toHaveText(value);
      await expect(row).toBeVisible();
    }
    if (layout) {
      for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 },
        { width: 390, height: 844 }, { width: 320, height: 700 }]) {
        await page.setViewportSize(viewport);
        for (const theme of ['light', 'dark'] as const) {
          await useTheme(page, theme);
          await expectNoHorizontalOverflow(page);
          if (name === 'multiple') {
            const list = addressRow.getByRole('list');
            await list.scrollIntoViewIfNeeded();
            const layout = await list.evaluate(element => {
              const rows = Array.from(element.children, child => child.getBoundingClientRect());
              return {
                separate: rows.every((row, index) => !index || row.top >= rows[index - 1]!.bottom),
                width: element.clientWidth / element.parentElement!.clientWidth,
              };
            });
            expect(layout.separate).toBe(true);
            expect(await addressRow.evaluate(el => el.clientWidth / el.parentElement!.clientWidth)).toBeGreaterThan(0.95);
            if (viewport.width <= 390) {
              expect(layout.width).toBeGreaterThan(0.85);
              const policy = card.locator('.dns-grid strong').filter({ hasText: longPolicy });
              expect(await policy.evaluate(el => el.clientWidth / el.parentElement!.clientWidth)).toBeGreaterThan(0.85);
            }
          } else await card.scrollIntoViewIfNeeded();
          if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`dns-outcome-${name}-${viewport.width}-${theme}.png`) });
        }
      }
    }
  }
  expect(requests).toBe(cases.length);
});

for (const viewport of [
  { width: 1280, height: 720 }, { width: 1024, height: 768 },
  { width: 390, height: 844 }, { width: 320, height: 700 },
]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`web evidence identifies limited sources and posture reviews at ${viewport.width}px in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await useTheme(page, theme);
      const securityPosture = analyzeWebsiteSecurityPosture({
        observedAt: '2026-09-01T00:00:00.000Z',
        http: { source: 'http', status: 'success', complete: true, transportSecurity: 'https', response: {
          status: 200, securityHeaders: {
            strictTransportSecurity: 'max-age=31536000', xFrameOptions: 'DENY',
            xContentTypeOptions: 'nosniff', referrerPolicy: 'no-referrer',
          },
        } },
        pageIdentity: { source: 'html', status: 'success', complete: true,
          forms: { count: 0, insecureActionCount: 0, truncated: false },
          resources: { externalOrigins: [], truncated: false },
        },
        tls: { source: 'tls', status: 'error', complete: false },
        dns: { source: 'dns', status: 'success', complete: true, records: { caa: [] }, diagnostics: { caa: { status: 'not_found' } } },
        dnssec: 'signed',
      });
      // Source-state counts are deliberately not the presentation's review count.
      expect(securityPosture.summary.potentialExposure).toBe(0);
      await page.route('**/api/lookup?*', async (route) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({
          query: 'posture.example.test', type: 'domain', registrableDomain: 'example.test',
          rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
          availability: { state: 'registered', domain: 'example.test', securityPosture },
          networkContext: {
            contextVersion: 1, version: 1, source: 'ip_rdap', scanMode: 'deep',
            status: 'partial', complete: false, truncated: true,
            observedAt: '2026-09-01T00:00:00.000Z', durationMs: 10,
            detail: 'Network registration was retained, but the source record is incomplete. Some IP RDAP contact records or fields were omitted during bounded normalisation.',
            limitations: ['Some IP RDAP contact records or fields were omitted during bounded normalisation.'],
            endpoint: { address: '192.0.2.34', family: 4, selectedFrom: 'tls_connection' },
            rdap: { endpoint: 'https://network.example/rdap/ip/192.0.2.34', httpStatus: 200,
              transportSecurity: 'https', fetchedAt: '2026-09-01T00:00:00.000Z', attempts: [] },
            network: { name: 'Example network', holder: 'Example network holder', cidrs: ['192.0.2.0/24'] },
            diagnostics: { requestCount: 1, addressSource: 'tls_connection', httpStatus: 200, cidrCount: 1 },
            abuseRouting: [],
          },
          diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
        }),
      }));
      await page.locator('#query').fill('posture.example.test');
      await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
      const web = page.locator('#web-evidence');
      const limitedMetric = web.locator('.metric').filter({ hasText: /limited/ });
      await expect(limitedMetric).toHaveText('5 limited');
      await expect(web.locator('.family-summary .description')).toContainText('Observed network context (partial)');
      await expandLookupFamilies(page);
      const network = web.locator('.network-context');
      await expect(network).toHaveCount(1);
      await expect(page.locator('#registry .network-context')).toHaveCount(0);
      await expect(network.locator(':scope > summary')).toContainText('IP RDAP contact records or fields');
      await network.locator(':scope > summary').focus();
      await network.locator(':scope > summary').press('Enter');
      await expect(network.getByText('Example network holder', { exact: true })).toBeVisible();
      await network.locator('.limitations > summary').click();
      await expect(network.getByRole('listitem')).toContainText('IP RDAP contact records or fields');
      await expectNoHorizontalOverflow(page);
      const summaryOverflow = await web.locator('.family-summary .metric, .family-summary .description').evaluateAll((elements) =>
        elements.filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.textContent));
      expect(summaryOverflow).toEqual([]);
      if (captureVisualEvidenceEnabled()) { await network.screenshot({ path: testInfo.outputPath(`network-${viewport.width}-${theme}.png`) }); }
      if (captureVisualEvidenceEnabled()) { await web.locator('.family-summary').screenshot({ path: testInfo.outputPath(`source-summary-${viewport.width}-${theme}.png`) }); }
      await page.evaluate(() => { window.location.hash = '#evidence-network'; });
      await expect.poll(() => network.locator(':scope > summary').evaluate((summary) => {
        const bounds = summary.getBoundingClientRect();
        return bounds.top >= 0 && bounds.bottom <= window.innerHeight
          && [bounds.top + 4, bounds.bottom - 4].every((y) =>
            summary.contains(document.elementFromPoint(bounds.left + bounds.width / 2, y)));
      })).toBe(true);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`network-viewport-${viewport.width}-${theme}.png`) }); }
      const card = page.locator('.security-posture-card');
      const disclosure = card.locator(':scope > summary');
      await expect(card).not.toHaveAttribute('open', '');
      await expect(disclosure).toContainText('Needs review 2 · Other findings 8 · Could not assess 1');
      await disclosure.focus();
      await disclosure.press('Enter');
      await expect(card).toHaveAttribute('open', '');
      await expect(disclosure).toBeFocused();
      const counts = card.getByRole('group', { name: 'Passive security posture summary' });
      for (const [label, count] of [['Needs review', '2'], ['Other findings', '8'], ['Could not assess', '1']] as const) {
        await expect(counts.getByRole('article', { name: label, exact: true }).locator('strong')).toHaveText(count);
      }
      const rows = card.locator('.posture-grid > article');
      await expect(rows).toHaveCount(11);
      for (const label of ['Content Security Policy not observed', 'CAA records not observed']) {
        const row = rows.filter({ has: page.getByRole('heading', { name: label, exact: true }) });
        await expect(row.getByText('Needs review', { exact: true })).toBeVisible();
      }
      const unavailable = rows.filter({ has: page.getByRole('heading', { name: 'TLS posture unavailable', exact: true }) });
      await expect(unavailable.getByText('Could not assess', { exact: true })).toBeVisible();
      const noCleartext = rows.filter({ has: page.getByRole('heading', { name: 'No cleartext resource origin observed', exact: true }) });
      await expect(noCleartext).toBeVisible();
      await expect(noCleartext.locator('.state')).toHaveCount(0);
      await expect(card.locator('.state').filter({ hasText: /^(Observed|Not observed|No exposure observed)$/ })).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      const clippedText = await card.locator('.finding-head h5, .state, .posture-summary small').evaluateAll((elements) => elements
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.textContent));
      expect(clippedText).toEqual([]);
      if (captureVisualEvidenceEnabled()) { await card.screenshot({ path: testInfo.outputPath(`posture-${viewport.width}-${theme}.png`) }); }
      await disclosure.focus();
      await disclosure.press('Enter');
      await expect(card).not.toHaveAttribute('open', '');
      await expect(disclosure).toBeFocused();
    });
  }
}

test('deep DNS evidence distinguishes observed records from partial resolver failure', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'dns-evidence.test', type: 'domain', registrableDomain: 'dns-evidence.test',
      availability: {
        state: 'registered', confidence: 'high', domain: 'dns-evidence.test', dnssec: 'signed',
        dns: {
          status: 'partial', source: 'dns', scanMode: 'deep', complete: false, truncated: false,
          records: {
            a: ['192.0.2.10'], aaaa: ['2001:db8::10'], cname: [], ns: ['ns1.example'],
            mx: [{ priority: 10, exchange: 'mail.example' }], spf: ['v=spf1 -all'],
            dmarc: ['v=DMARC1; p=reject'], caa: [{ critical: 0, tag: 'issue', value: 'ca.example' }],
            soa: [{
              nsname: 'ns1.example', hostmaster: 'hostmaster.example', serial: 2026072701,
              refresh: 3600, retry: 600, expire: 1209600, minttl: 300,
            }],
            https: [{
              type: 'HTTPS', owner: 'dns-evidence.test', ttl: 300, priority: 1, mode: 'service',
              target: 'dns-evidence.test', targetIsOwner: true, serviceUnavailable: false,
              compatible: true, parametersIgnored: false,
              parameters: {
                mandatory: [1, 3], alpn: ['h2', 'h3'], noDefaultAlpn: false, port: 443,
                ipv4hint: ['192.0.2.10'], ipv6hint: ['2001:db8::10'],
                opaque: [{ key: 5, name: 'ech', length: 48 }],
                unknownKeys: [], unsupportedMandatoryKeys: [],
              },
            }],
          },
          diagnostics: {
            a: { status: 'success' }, aaaa: { status: 'success' },
            cname: { status: 'error', error: 'resolver timed out' },
            soa: { status: 'success' },
            https: { status: 'success' },
            delegation: { status: 'partial', truncated: false, count: 2 },
          },
          delegation: {
            delegationHealthVersion: 1, version: 1, status: 'partial',
            observedAt: '2026-07-30T02:03:04.000Z', scanMode: 'deep', source: 'dns_delegation',
            durationMs: 125, complete: false, truncated: false,
            detail: 'The delegation-health collection is partial; review each source state before changing DNS.',
            limitations: [
              'DNS health does not decide registration availability, ownership, control, intent, safety, or maliciousness.',
            ],
            parent: { state: 'success', nameservers: ['ns1.example', 'ns2.example'], error: null },
            registry: { nameservers: ['ns1.example', 'ns3.example'], nameserverDetails: [], delegationSigned: true, dsRecordCount: 1, truncated: false },
            authorities: [
              { nameserver: 'ns1.example', addressSource: 'registry_glue', addresses: ['192.0.2.53', '2001:db8::53'], state: 'success',
                nameservers: ['ns1.example', 'ns2.example'], soaPrimary: 'ns1.example', attempts: [
                  { address: '192.0.2.53', state: 'success', nameservers: ['ns1.example', 'ns2.example'], soaPrimary: 'ns1.example', errorCode: null, error: null },
                  { address: '2001:db8::53', state: 'unreachable', nameservers: [], soaPrimary: null, errorCode: null, error: 'No answer' },
                ] },
              { nameserver: 'ns2.example', addressSource: 'recursive_address', addresses: [], state: 'unreachable', nameservers: [], soaPrimary: null, attempts: [] },
            ],
            recordMatrix: [{
              type: 'A', state: 'partial', observations: [
                {
                  nameserver: 'ns1.example', state: 'partial',
                  values: ['192.0.2.10', '192.0.2.11'], error: null, truncated: true, discarded: 2,
                },
                {
                  nameserver: 'ns2.example', state: 'error', values: [],
                  error: 'record query timed out', truncated: false, discarded: 0,
                },
              ],
            }],
            findings: [
              { id: 'parent_registry_ns', label: 'Parent and registry nameservers', state: 'warning', summary: 'Parent view and registry publication differ', detail: 'Parent view: ns1.example, ns2.example. Registry publication: ns1.example, ns3.example.', remediation: 'Confirm the intended delegation before changing nameservers.' },
              { id: 'authority_reachability', label: 'Direct nameserver reachability', state: 'warning', summary: '1 nameserver could not be confirmed', detail: 'Successful: 1. Lame or refused: 0. Unreachable or unresolved: 1.', remediation: 'Restore authoritative service on every delegated nameserver.' },
              { id: 'record_consistency', label: 'Authoritative record consistency', state: 'healthy', summary: 'Observed answers agree', detail: 'A and MX answers align across the selected authorities.', remediation: '' },
            ],
          },
        },
      },
      rdap: { upstreamStatus: 200, parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
    }),
  }));

  await page.locator('#query').fill('dns-evidence.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const card = page.locator('.dns-card');
  await expect(card.getByRole('heading', { name: 'DNS evidence' })).toBeVisible();
  await expect(card.locator(':scope > header .evidence-status')).toHaveText('partial');
  await expect(card.getByText('192.0.2.10', { exact: true })).toBeVisible();
  await expect(card.getByText('0 issue ca.example', { exact: true })).toBeVisible();
  await expect(card.getByText(/ns1\.example.*serial 2026072701/i)).toBeVisible();
  const serviceBinding = card.getByText(/^Service priority 1 → owner/u);
  await expect(serviceBinding).toBeVisible();
  await expect(serviceBinding).toContainText('owner dns-evidence.test');
  await expect(serviceBinding).toContainText('ALPN h2, h3');
  await expect(serviceBinding).toContainText('port 443');
  await expect(serviceBinding).toContainText('IPv4 hints 192.0.2.10');
  await expect(serviceBinding).toContainText('Published ech');
  await expect(card.getByText(/Service targets and address hints weren.t followed/i)).toBeVisible();
  await expect(card.getByText(/CNAME: resolver timed out/i)).toBeVisible();
  await expect(card.locator('.card-note').filter({ hasText: 'Resolver answers' })).toContainText('Delegation checks name their own domain.');
  await expect(card.getByRole('heading', { name: 'Authoritative DNS health' })).toBeVisible();
  await expect(card.getByText('Parent view and registry publication differ', { exact: true })).toBeVisible();
  await expect(card.getByText('1 nameserver could not be confirmed', { exact: true })).toBeVisible();
  // Every listed nameserver gets one maintenance row, with what the owner can verify and no takeover verdict.
  const maintenance = card.locator('details.nameserver-review');
  await expect(maintenance).toHaveAttribute('open', '');
  await expect(maintenance.locator(':scope > summary')).toContainText('3 of 3 need attention');
  await expect(maintenance.locator('.nameserver-rows > li > div')).toHaveText([
    /ns2\.exampleNot confirmed/u, /ns1\.examplePartly checked/u, /ns3\.exampleNot queried/u,
  ]);
  await expect(maintenance.locator('.nameserver-rows > li').filter({ hasText: 'ns3.example' })).toContainText('Listed by the registry publication only');
  await expect(maintenance).toContainText('DNS answers cannot show it');
  await expect(maintenance).toContainText('is not a finding');
  await expect(maintenance).not.toContainText(/takeover|claimable|vulnerable/iu);
  const directObservations = card.locator('.authority-detail').filter({ hasText: 'Direct nameserver observations' });
  await directObservations.getByText('Direct nameserver observations', { exact: true }).click();
  await expect(directObservations.getByText('ns2.example', { exact: true })).toBeVisible();
  await expect(directObservations.getByRole('list', { name: 'Sampled addresses' }).getByRole('listitem')).toHaveText([
    '192.0.2.53 · Answered', '2001:db8::53 · No answer confirmed',
  ]);
  await card.getByText('Authoritative record agreement', { exact: true }).click();
  await expect(card.locator('.record-matrix .matrix-partial')).toHaveText('partial');
  await expect(card.getByText('192.0.2.10 · 192.0.2.11', { exact: true })).toBeVisible();
  await expect(card.getByText('Retained values are incomplete · 2 discarded.', { exact: true })).toBeVisible();
  await expect(card.getByText('record query timed out', { exact: true })).toBeVisible();
  await expect(card.getByText(/does not decide registration availability/i)).toBeVisible();
  await card.getByText('Plan a domain control change', { exact: true }).click();
  await card.getByLabel('Intended nameservers').fill(Array.from({ length: 5 }, (_, index) => `ns${index + 1}.example.net`).join('\n'));
  const verificationLimit = card.getByText(/cannot pass strict verification with one Deep Lookup/u);
  await expect(verificationLimit).toHaveCount(1);
  await expect(verificationLimit).toBeVisible();
  await expect(card.getByText('Plan has unresolved gates', { exact: true })).toHaveCount(0);
  await card.getByLabel('Intended nameservers').fill('ns3.example.net\nns4.example.net');
  await expect(verificationLimit).toHaveCount(0);
  await card.getByLabel(/Relevant TTL preparation/).check();
  await card.getByLabel(/Proposed authorities already serve/).check();
  await card.getByRole('button', { name: 'Evaluate rehearsal' }).click();
  await expect(card.getByText('Plan has unresolved gates', { exact: true })).toBeVisible();
  await expect(card.getByRole('status').filter({ hasText: 'Rehearsal evaluated' }))
    .toHaveText('Rehearsal evaluated: plan has unresolved gates.');
  await expect(card.getByText('Current evidence is incomplete', { exact: true })).toBeVisible();
  await expect(card.getByText(/does not change DNS/i)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const healthyState = card.locator('.delegation-finding.state-healthy > div > span');
  await expect(healthyState).toHaveCount(1);
  await expect(healthyState).toHaveCSS('white-space', 'nowrap');
  await expectNoHorizontalOverflow(page);
});

test('DNS rehearsal retains null MX and exposes incomplete intent in the view and download', async ({ page }, testInfo) => {
  const generatedAt = '2026-09-01T00:02:00.000Z';
  await page.clock.setFixedTime('2026-08-31T23:57:00.000Z');
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      query: 'rehearsal.example.test', type: 'domain', registrableDomain: 'example.test',
      generatedAt,
      rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      availability: { state: 'registered', domain: 'example.test', dns: {
        status: 'success', source: 'dns', scanMode: 'deep', complete: true, truncated: false,
        records: { a: [], aaaa: [], ns: [], cname: [], spf: [], dmarc: [],
          mx: [{ priority: 0, exchange: '' }],
          caa: [{ critical: 0, tag: 'iodef', value: 'https://reports.example/Case?Ticket=One' }],
        }, diagnostics: {},
        delegation: {
          delegationHealthVersion: 1, version: 1, status: 'partial',
          observedAt: '2026-09-01T00:00:00.000Z', scanMode: 'deep', source: 'dns_delegation',
          durationMs: 0, complete: false, truncated: false,
          detail: 'Direct authority evidence is incomplete.', limitations: [],
          parent: { state: 'success', nameservers: ['ns1.example'], error: null },
          registry: { nameservers: ['ns1.example'], nameserverDetails: [], delegationSigned: false, dsRecordCount: 0, truncated: false },
          authorities: [], recordMatrix: [], findings: [],
        },
      } },
    }),
  }));
  await page.locator('#query').fill('rehearsal.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const card = page.locator('.dns-card');
  await expect(card).toBeVisible();
  await expect(card.getByText('0 .', { exact: true })).toBeVisible();
  await card.getByText('Plan a domain control change', { exact: true }).click();
  for (const label of ['Proposed in-bailiwick glue', 'Critical intended addresses']) {
    await expect(card.getByLabel(label)).toHaveAccessibleName(new RegExp(`${MAX_REHEARSAL_RECORDS} distinct addresses per .+ across all lines`));
  }
  await card.getByLabel('Intended MX routing', { exact: false }).fill('0 .');
  await card.getByLabel('Intended CAA policy', { exact: false }).fill('0 iodef https://REPORTS.EXAMPLE/Case?Ticket=One');
  await card.getByRole('button', { name: 'Evaluate rehearsal' }).click();
  await expect(card.getByText('MX routing is unchanged', { exact: true })).toBeVisible();
  await expect(card.getByText('CAA policy is unchanged', { exact: true })).toBeVisible();
  await card.getByLabel('Intended MX routing', { exact: false }).fill('0 .\ninvalid record');
  await expect(card.getByText('MX routing intent is incomplete', { exact: true })).toBeVisible();
  await expect(card.getByText(/1 admitted, 1 invalid and 0 over-bound intended records/u)).toBeVisible();

  const pendingDownload = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Download reviewed checklist' }).click();
  const download = await pendingDownload;
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const exported = JSON.parse(await readFile(downloadPath!, 'utf8'));
  expect(download.suggestedFilename()).toContain('2026-09-01');
  expect(exported.generatedAt).toBe(generatedAt);
  expect(exported.reviewState).toBe('unresolved');
  expect(exported.observed.mx).toEqual(['0 .']);
  expect(exported.analystProposed.caa).toEqual(['0 iodef https://reports.example/Case?Ticket=One']);
  expect(exported.findings.find((finding: { id: string }) => finding.id === 'mx').state).toBe('blocked');

  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      await expectNoHorizontalOverflow(page);
      await card.getByText('MX routing intent is incomplete', { exact: true }).scrollIntoViewIfNeeded();
      await expect(card.getByText('MX routing intent is incomplete', { exact: true })).toBeInViewport();
      if (viewport.width === 320) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`dns-rehearsal-${theme}.png`) }); }
    }
  }
});

test('HTTP scope separates failed requests from retained final destinations', async ({ page }, testInfo) => {
  const requested = 'https://scope.example.test/';
  const final = 'https://destination.example.test/a-retained-path-with-several-components';
  const observedAt = '2026-09-01T00:00:00.000Z';
  let failed = false;
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests += 1;
    expect(new URL(route.request().url()).searchParams.get('q')).toBe('scope.example.test');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      query: 'scope.example.test', type: 'domain', inputHostname: 'scope.example.test', registrableDomain: 'example.test', isSubdomain: true,
      rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
      availability: {
        state: 'registered', domain: 'example.test', observationHostname: 'scope.example.test',
        dns: { source: 'dns', status: 'success', scanMode: 'deep', complete: true, observedAt,
          records: { a: ['192.0.2.10'], cname: [], https: [], ns: [], mx: [] },
          diagnostics: { a: { status: 'success' }, cname: { status: 'not_found' }, https: { status: 'not_found' },
            ns: { status: 'not_found' }, mx: { status: 'not_found' } } },
        http: failed
          ? failedHttpObservation([{ url: requested, error: 'Fixture timeout' }], { observedAt })
          : buildHttpObservation({ requestedUrl: requested, finalUrl: final, response: new Response('', { status: 200 }) }, { observedAt }),
      },
    }) });
  });
  for (const shouldFail of [false, true]) {
    failed = shouldFail;
    await page.locator('#query').fill('https://scope.example.test/private-input?token=input-sentinel');
    await page.getByRole('radio', { name: /Deep/u }).check();
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/lookup'),
      page.getByRole('button', { name: 'Run lookup', exact: true }).click(),
    ]);
    await expect(page.getByRole('heading', { name: 'scope.example.test', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run lookup', exact: true })).toBeEnabled();
    await page.getByRole('navigation', { name: 'Result sections' })
      .getByRole('link', { name: 'Web & DNS', exact: true }).click();
    const card = page.locator('.http-card');
    const website = page.getByRole('group', { name: 'Web and DNS topics' }).getByRole('button', { name: 'Website', exact: true });
    await website.press('Enter');
    await expect(website).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator(':scope > header .evidence-status')).toHaveText(shouldFail ? 'error' : 'success');
    const rows = card.locator('.http-grid > article');
    await expect(rows.filter({ has: page.getByText('Requested URL', { exact: true }) }).locator('strong')).toHaveText(requested);
    await expect(rows.filter({ has: page.getByText('Final URL', { exact: true }) }).locator('strong')).toHaveText(shouldFail ? 'Not retained' : final);
    await expect(card).not.toContainText('private-input');
    await expect(card).not.toContainText('input-sentinel');
    if (shouldFail) await expect(card).not.toContainText(final);
    const dependency = page.locator('details.dependency-review');
    const dependencySummary = dependency.locator(':scope > summary');
    await expect(dependencySummary).toContainText('Service dependency review');
    if (await dependency.getAttribute('open') === null) await dependencySummary.press('Enter');
    const targets = dependency.locator('.dependency-grid article code');
    await expect(targets).toHaveText(shouldFail ? [] : ['destination.example.test']);
    for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 800 });
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await card.locator(':scope > summary').focus();
        await rows.filter({ has: page.getByText('Final URL', { exact: true }) })
          .evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.screenshot({ path: testInfo.outputPath(`http-scope-${shouldFail ? 'failed' : 'complete'}-${width}-${theme}.png`) });
      }
    }
  }
  expect(requests).toBe(2);
});

test('the service-dependency review shows advertised HTTPS settings beside the one TLS sample without implying more was tested', async ({ page }, testInfo) => {
  const dnsAt = '2026-09-01T00:00:00.000Z', tlsAt = '2026-09-01T00:05:00.000Z';
  let requests = 0;
  const fixture = {
    query: 'example.test', type: 'domain', inputHostname: 'example.test', registrableDomain: 'example.test', isSubdomain: false,
    rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
    availability: {
      state: 'registered', domain: 'example.test', observationHostname: 'example.test',
      dns: { source: 'dns', status: 'success', scanMode: 'deep', complete: true, observedAt: dnsAt,
        records: { a: ['192.0.2.10'], cname: [], ns: [], mx: [], https: [{
          type: 'HTTPS', owner: 'example.test', ttl: 300, priority: 1, mode: 'service', target: null, targetIsOwner: true,
          serviceUnavailable: false, compatible: true, parametersIgnored: false,
          parameters: { mandatory: [], alpn: ['h3', 'h2'], noDefaultAlpn: false, port: null, ipv4hint: ['192.0.2.10'], ipv6hint: [],
            opaque: [{ key: 5, name: 'ech', length: 64 }], unknownKeys: [], unsupportedMandatoryKeys: [] },
        }] },
        diagnostics: { a: { status: 'success' }, cname: { status: 'not_found' }, https: { status: 'success' }, ns: { status: 'not_found' }, mx: { status: 'not_found' } } },
      tls: buildTlsObservation({ sniHost: 'example.test', protocol: 'TLSv1.3', alpnProtocol: 'h2' }, { observedAt: tlsAt, now: new Date(tlsAt) }),
    },
  };
  expect(parseLookupHttpResponse(fixture).ok).toBe(true);
  await page.route('**/api/lookup?*', route => { requests += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) }); });
  await page.locator('#query').fill('example.test');
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'example.test', exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Result sections' }).getByRole('link', { name: 'Web & DNS', exact: true }).click();
  const dependency = page.locator('details.dependency-review');
  await dependency.locator(':scope > summary').focus();
  if (await dependency.getAttribute('open') === null) await dependency.locator(':scope > summary').press('Enter');
  const settings = dependency.getByRole('region', { name: 'Advertised HTTPS settings beside the TLS sample' });
  // Each side names its own scope and time.
  await expect(settings).toContainText(`HTTPS record for example.test · observed ${dnsAt}`);
  await expect(settings).toContainText(`One TCP connection to example.test on port 443 · observed ${tlsAt}`);
  await expect(settings).toContainText('Priority 1 · same name · ALPN h3, h2 (http/1.1 implied) · default port · address hints · ECH configuration');
  await expect(settings).toContainText('TLSv1.3 · ALPN h2 (offered h2, http/1.1)');
  const outcomes = settings.getByRole('list', { name: 'Advertised ALPN identifiers' }).getByRole('listitem');
  await expect(outcomes).toHaveText([
    'h3 · not tested: the sample used TCP, which cannot negotiate HTTP/3; not evidence of a mismatch',
    'h2 · the sample to the same name and port negotiated it; the sample did not use this record',
    'http/1.1 · the sample to the same name and port offered it but it was not selected; not evidence that it is unsupported',
  ]);
  await expect(settings).toContainText('The sample connects to the server name on port 443 and does not read or use HTTPS records.');
  await expect(settings).toContainText('Not tested by the sample: address hints, Encrypted ClientHello (ECH).');
  await expect(settings).not.toContainText(/ECH (?:was )?tested|verified|all protocols/iu);
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 844 });
    await useTheme(page, theme);
    await settings.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    expect(await settings.evaluate(section => section.scrollWidth - section.clientWidth)).toBeLessThanOrEqual(0);
    if (captureVisualEvidenceEnabled()) await settings.screenshot({ path: testInfo.outputPath(`https-settings-${width}-${theme}.png`) });
  }
  expect(requests).toBe(1);
});

test('the service catalogue shows a generic title cue with its age and provider guidance, then withholds it once past review', async ({ page }, testInfo) => {
  let requests = 0;
  const fixture = (observedAt: string) => ({
    query: 'example.test', type: 'domain', inputHostname: 'example.test', registrableDomain: 'example.test', isSubdomain: false,
    rdap: { parsed: {} }, whois: { parsed: {}, chain: [] },
    diagnostics: { rdap: { status: 'success' }, whois: { status: 'skipped' } },
    availability: {
      state: 'registered', domain: 'example.test', observationHostname: 'example.test',
      dns: { source: 'dns', status: 'success', scanMode: 'deep', complete: true, observedAt,
        records: { a: ['192.0.2.10'], cname: ['tenant.github.io'], ns: [], mx: [], https: [] },
        diagnostics: { a: { status: 'success' }, cname: { status: 'success' }, https: { status: 'not_found' }, ns: { status: 'not_found' }, mx: { status: 'not_found' } } },
      http: buildHttpObservation({ requestedUrl: 'https://example.test/', finalUrl: 'https://example.test/', response: new Response('', { status: 404 }) }, { observedAt }),
      pageTitle: 'Site not found',
    },
  });
  for (const [now, stale] of [['2027-06-09T12:00:00.000Z', false], ['2027-06-10T12:00:00.000Z', true]] as const) {
    const body = { ...fixture(new Date(Date.parse(now) - 60_000).toISOString()), generatedAt: now };
    expect(parseLookupHttpResponse(body).ok).toBe(true);
    // The device is on the opposite side of the catalogue review deadline.
    await page.clock.setFixedTime(stale ? '2027-06-08T12:00:00.000Z' : '2027-06-11T12:00:00.000Z');
    await page.unroute('**/api/lookup?*');
    await page.route('**/api/lookup?*', route => { requests += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }); });
    await page.goto('/lookup');
    await page.locator('#query').fill('example.test');
    await page.getByRole('radio', { name: /Deep/u }).check();
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'example.test', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: 'Result sections' }).getByRole('link', { name: 'Web & DNS', exact: true }).click();
    const review = page.locator('details.dependency-review');
    await review.locator(':scope > summary').focus();
    if (await review.getAttribute('open') === null) await page.keyboard.press('Enter');
    await expect(review).toHaveAttribute('open', '');
    await expect(review).toContainText(/DNS and HTTP evidence observed \S+ · 0 days old\. Catalogue age is shown separately/u);
    const row = review.locator('article').filter({ has: page.getByText('tenant.github.io', { exact: true }) });
    await row.locator('details.signature-context > summary').click();
    const context = row.locator('details.signature-context');
    if (!stale) {
      await expect(row.locator('.qualification')).toHaveText('generic page-error title');
      await expect(row).toContainText('Page title site not found observed at example.test · generic wording, not provider-specific');
      await expect(context).toContainText('Source date2026-12-11 · 180 days old');
      await expect(context).toContainText('Within its review window');
      await expect(context.getByRole('link', { name: /docs\.github\.com custom-domain guidance/u })).toHaveAttribute('href', /^https:\/\/docs\.github\.com\//u);
      await expect(context.getByRole('link')).toHaveCount(4);
    } else {
      // A fresh Lookup cannot renew the catalogue: the target stays, the family label is overdue and the title cue withheld.
      await expect(row.locator('.qualification')).toHaveText('catalogue review overdue');
      await expect(row.locator('.classification')).toHaveText('Hosted static-site service · catalogue review overdue');
      await expect(row).not.toContainText('Page title');
      await expect(context).toContainText('Source date2026-12-11 · 181 days old');
      await expect(context).toContainText('Past its review window; family label overdue and title cue withheld');
      await expect(review).toContainText('withheld until the catalogue is re-reviewed');
    }
    await expect(review).toContainText('Compare each target with your own reviewed inventory');
    await expect(review).not.toContainText(/is claimable|is vulnerable|takeover possible/iu);
    for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await useTheme(page, theme);
      await row.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectNoHorizontalOverflow(page);
      // The whole review, including the embedded relationship map's headings and legend names.
      expect((await new AxeBuilder({ page }).include('details.dependency-review').analyze()).violations).toEqual([]);
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`service-catalogue-${stale ? 'stale' : 'current'}-${width}-${theme}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  expect(requests).toBe(2);
  // The same alias is only an indirect platform clue beside the registrar, never a chosen recipient.
  await page.getByRole('navigation', { name: 'Result sections' }).getByRole('link', { name: 'Registration', exact: true }).click();
  const authority = page.locator('details.authority');
  await page.getByRole('group', { name: 'Registration topics' }).getByRole('button', { name: 'Authority' }).click();
  await expect(authority).toHaveJSProperty('open', true);
  await expect(authority).toContainText('Indirect only · the host aliases tenant.github.io, under the shared suffix github.io');
  await expect(authority).toContainText('It does not show who controls the page');
});

test('HTTP evidence presents bounded redirect provenance and response metadata', async ({ page }) => {
  test.slow();
  await page.clock.setFixedTime('2026-07-12T23:55:00.000Z');
  await page.evaluate((profileVersion) => {
    const observedAt = '2026-07-12T00:00:00.000Z';
    const profile = {
      id: 'comparison-profile', name: 'Comparison profile', officialDomains: ['official.example'], productNames: [], tlds: [],
      approvedPartnerDomains: [], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [], trademarkOwner: '', trademarkRegistration: '',
      officialFaviconHash: '', officialFaviconPHash: '', createdAt: observedAt, updatedAt: observedAt,
      pageBaseline: {
        baselineVersion: 1, domain: 'official.example', lookupDomain: 'official.example', observedAt,
        pageIdentityVersion: 3, fingerprintVersion: 1, pageTitle: 'Official account centre', canonicalHost: 'official.example',
        faviconHash: null, faviconPHash: null,
        normalizedHtml: { algorithm: 'sha256', value: 'b'.repeat(64), tokenCount: 40, truncated: false },
        visibleText: { algorithm: 'simhash64-v1', value: 'c'.repeat(16), tokenCount: 16, featureCount: 14, truncated: false },
        domStructure: { algorithm: 'sha256', value: '9'.repeat(64), nodeCount: 28, parser: 'static-tag-sequence-v1', truncated: false },
        formStructure: { algorithm: 'sha256', value: 'e'.repeat(64), formCount: 2, controlCount: 5, truncated: false },
        resourceHosts: { algorithm: 'set-sha256', value: '8'.repeat(64), values: ['assets.example', 'cdn.example'], truncated: false },
        trackingIdentifiers: { algorithm: 'set-sha256', value: '1'.repeat(64), values: [{ type: 'tag-container', value: 'GTM-AB12' }], truncated: false },
        complete: true, truncated: false,
      },
    };
    localStorage.setItem('whois-rdap-brand-profiles-v1', JSON.stringify({ version: profileVersion, profiles: [profile] }));
    localStorage.setItem('whois-rdap-active-brand-profile-v1', profile.id);
  }, BRAND_PROFILE_SCHEMA_VERSION);
  await migrateLegacyBrowserData(page, {});
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'http-evidence.test', type: 'domain', registrableDomain: 'http-evidence.test',
      generatedAt: '2026-07-13T00:05:00.000Z',
      availability: {
        state: 'registered', confidence: 'high', domain: 'http-evidence.test',
        nameservers: ['ns1.example.test'],
        http: {
          version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z', scanMode: 'deep', source: 'http',
          durationMs: 125, complete: true, truncated: false, limitations: ['URL query strings were omitted from retained provenance.'], diagnostics: {},
          requestUrl: 'https://http-evidence.test/', finalUrl: 'https://login.example.test/final', transportSecurity: 'https',
          redirectCount: 1, redirectLimitReached: false, crossOriginRedirect: true, httpsDowngrade: false,
          redirects: [{ from: 'https://http-evidence.test/', to: 'https://login.example.test/final', status: 302, durationMs: 20, queryOmitted: true }],
          attempts: [{ url: 'https://http-evidence.test/', outcome: 'response', httpStatus: 200, error: null }],
          response: {
            status: 200, contentType: 'text/html; charset=utf-8', contentLanguage: 'en', server: 'Example Server',
            declaredContentLength: 4096, capturedBodyBytes: 2048, bodyInspected: true, bodyTruncated: false,
            bodyHash: { algorithm: 'sha256', value: 'a'.repeat(64), scope: 'complete-body', bytes: 2048 },
            securityHeaders: { strictTransportSecurity: 'observed', contentSecurityPolicy: 'observed', xFrameOptions: 'observed', xContentTypeOptions: 'observed', referrerPolicy: 'observed' },
            deliveryMetadata: {
              version: 1, status: 'success', complete: true, truncated: false,
              limitations: ['Selected-response headers are point-in-time declarations and do not prove intermediary caching, compression effectiveness, or page performance.'],
              contentEncoding: { status: 'observed', codings: ['br', 'gzip'], encoded: true, unknownCodingCount: 0 },
              cachePolicy: {
                status: 'observed', noStore: false, noCache: false, mustRevalidate: true,
                public: true, private: false, immutable: false,
                maxAgeSeconds: 3600, sMaxAgeSeconds: null, ageSeconds: 12, unknownDirectiveCount: 0,
                maxAgePresent: true, sMaxAgePresent: false, agePresent: true,
                etag: { present: true, valid: true }, lastModified: { present: false, valid: null }, expires: { present: true, valid: true },
              },
            },
          },
        },
        tls: {
          version: 1, profileVersion: TLS_PROFILE_VERSION, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'tls', durationMs: 42, complete: true, truncated: false,
          limitations: ['This is a point-in-time TLS handshake fixture.'],
          diagnostics: { connectionAttempts: 1, resolvedAddressCount: 1, discardedFields: 0 },
          connectedAddress: '192.0.2.34', connectedFamily: 4, port: 443, sniHost: 'http-evidence.test',
          protocol: 'TLSv1.3', alpnProtocol: 'h2',
          cipher: { name: 'TLS_AES_256_GCM_SHA384', standardName: 'TLS_AES_256_GCM_SHA384', version: 'TLSv1.3' },
          ephemeralKey: { type: 'ECDH', name: 'X25519', size: 253 },
          authorization: { authorized: true, error: null },
          hostname: { matches: true, error: null },
          validity: { status: 'valid' },
          certificate: {
            subject: { commonNames: ['http-evidence.test'], organizations: [], organizationalUnits: [], countries: [], localities: [], states: [] },
            issuer: { commonNames: ['Fixture issuing authority'], organizations: [], organizationalUnits: [], countries: [], localities: [], states: [] },
            serialNumber: 'a1b2c3',
            validFrom: '2026-07-01T00:00:00.000Z',
            validTo: '2026-08-01T00:00:00.000Z',
            fingerprintSha1: null,
            fingerprintSha256: '7'.repeat(64),
            isCertificateAuthority: false,
            publicKey: { type: null, bits: null, curve: null, fingerprintSha256: '8'.repeat(64) },
          },
          chain: [],
          chainTruncated: false,
          findings: [],
        },
        pageIdentity: {
          identityVersion: 3, version: 1, status: 'partial', observedAt: '2026-07-13T00:00:00.000Z', scanMode: 'deep', source: 'html',
          durationMs: null, complete: false, truncated: true,
          limitations: ['Static HTML metadata only; JavaScript-rendered changes are not evaluated.', 'Query strings and fragments were omitted from retained page-identity URLs.'],
          diagnostics: { tagsExamined: 8, discardedUrls: 1, formsObserved: 2 },
          documentLanguage: 'en',
          canonical: { url: 'https://login.example.test/account', queryOmitted: true, pathTruncated: false },
          metaRefresh: null,
          openGraph: { title: 'Account centre', siteName: 'Example portal', url: { url: 'https://login.example.test/', queryOmitted: false, pathTruncated: false } },
          generator: 'Example CMS',
          forms: { count: 2, postCount: 1, insecureActionCount: 1, externalActionOrigins: ['https://collect.example'], truncated: false },
          resources: { count: 4, byType: { image: 1, script: 1, stylesheet: 1, link: 0, frame: 1, media: 0, object: 0 }, externalOrigins: ['https://assets.example'], truncated: false },
          embeddedOrigins: ['https://frame.example'],
          contactDomains: ['support.example'],
          downloads: { count: 1, explicitCount: 0, riskyCount: 1, externalOrigins: ['https://files.example'], riskyFileTypes: ['zip'], truncated: false },
          trackingIdentifiers: [{ type: 'tag-container', value: 'GTM-AB12' }],
          publicationMetadata: {
            version: 1, status: 'partial', complete: false, truncated: true,
            limitations: [
              'Counts and declarations describe only the captured static homepage HTML; they are not a full accessibility, indexing, or performance audit.',
              'Static HTML token or attribute bounds were reached; publication metadata is partial.',
            ],
            robots: { status: 'partial', complete: false, truncated: true, directives: ['index', 'nofollow'], recognizedDirectiveCount: 2, unknownDirectiveCount: 0, conflicting: false },
            twitterCard: {
              status: 'observed', complete: true, truncated: false, cardType: 'summary_large_image', declarationCount: 3,
              titlePresent: true, descriptionPresent: false, imagePresent: true, imageAltPresent: true,
              sitePresent: false, creatorPresent: false, playerPresent: false, appPresent: false,
            },
            headings: { complete: true, truncated: false, total: 3, h1: 1, h2: 2, h3: 0, h4: 0, h5: 0, h6: 0 },
            images: { totalComplete: true, classificationComplete: true, truncated: false, total: 3, altMissing: 1, altEmpty: 1, altNonEmpty: 1, altUnclassified: 0 },
            renderBlockingCandidates: { complete: true, truncated: false, script: 1, stylesheet: 1, total: 2, scope: 'explicit-head-static-v1' },
          },
          fingerprints: {
            fingerprintVersion: 1,
            exact: { algorithm: 'sha256', value: 'a'.repeat(64), scope: 'complete-body', bytes: 2048, source: 'captured-response-bytes' },
            normalizedHtml: { algorithm: 'sha256', value: 'b'.repeat(64), tokenCount: 42, truncated: false },
            visibleText: { algorithm: 'simhash64-v1', value: 'c'.repeat(16), tokenCount: 18, featureCount: 16, truncated: false },
            domStructure: { algorithm: 'sha256', value: 'd'.repeat(64), nodeCount: 30, parser: 'static-tag-sequence-v1', truncated: false },
            formStructure: { algorithm: 'sha256', value: 'e'.repeat(64), formCount: 2, controlCount: 5, truncated: false },
            resourceHosts: { algorithm: 'set-sha256', value: 'f'.repeat(64), values: ['assets.example'], truncated: false },
            identifiers: { algorithm: 'set-sha256', value: '1'.repeat(64), values: [{ type: 'tag-container', value: 'GTM-AB12' }], truncated: false },
            complete: true, truncated: false, limitations: [],
          },
        },
        hasExternalPasswordForm: false,
        credentialSurfaceProfile: {
          credentialSurfaceVersion: 2, version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'html', durationMs: null, complete: true, truncated: false,
          limitations: [
            'Fixed semantic categories and counts only.',
            'External form submission is a review pivot, not a finding of unsafe or deceptive behaviour.',
          ],
          diagnostics: { formsObserved: 2, inputsObserved: 4, classifiedInputs: 3, unclassifiedActions: 0 },
          forms: {
            count: 2,
            methods: { missing: 0, get: 1, post: 1, dialog: 0, other: 0 },
            actions: { sameOrigin: 1, external: 1, missing: 0, cleartext: 0, unclassified: 0 },
          },
          inputs: {
            count: 4,
            classifiedCount: 3,
            categories: { password: 1, email: 1, username: 1, one_time_code: 0, payment: 0 },
          },
          formAttribution: {
            complete: true, unassociatedInputs: 0,
            forms: [
              { index: 1, categories: { password: 1, email: 0, username: 1, one_time_code: 0, payment: 0 }, destinations: [{ relationship: 'same_origin', origin: 'https://login.example.test' }] },
              { index: 2, categories: { password: 0, email: 1, username: 0, one_time_code: 0, payment: 0 }, destinations: [{ relationship: 'external', origin: 'https://collect.example' }] },
            ],
          },
        },
        structuredDataIdentity: {
          structuredDataVersion: 1, version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'html', durationMs: null, complete: true, truncated: false,
          limitations: ['Publisher-declared metadata does not prove identity, ownership, control, safety, or maliciousness.'],
          diagnostics: { scriptsObserved: 1, scriptsExamined: 1, entities: 1 },
          entities: [{
            types: ['Organization', 'WebSite'],
            name: 'Example publisher',
            declaredOrigin: 'https://login.example.test/',
            sameAsHosts: ['social.example.test'],
          }],
        },
        technologyProfile: {
          profileVersion: TECHNOLOGY_PROFILE_VERSION, version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'derived', durationMs: null, complete: true, truncated: false,
          limitations: ['Curated signature matching is selective; an unmatched technology may still be present.'],
          diagnostics: { findings: 3, htmlEvaluated: true, generatorEvaluated: true, serverEvaluated: true, resourceOriginsEvaluated: 1 },
          findings: [
            { id: 'fixture-cms', name: 'Fixture CMS', category: 'content management', confidence: 'high', roles: ['application_platform'], evidence: [{ source: 'generator metadata', role: 'application_platform', description: 'Generator metadata identifies the fixture CMS.' }] },
            { id: 'fixture-edge', name: 'Fixture Delivery Platform With An Exceptionally Long Provider Display Name', category: 'delivery platform', confidence: 'medium', roles: ['observed_edge', 'application_platform'], evidence: [{ source: 'HTTP server header', role: 'observed_edge', description: 'A retained server header indicates fixture delivery infrastructure.' }, { source: 'passive response header', role: 'application_platform', description: 'A retained response header indicates the fixture application platform.' }] },
            { id: 'fixture-runtime', name: 'Fixture Runtime', category: 'application runtime', confidence: 'medium', roles: ['framework_runtime'], evidence: [{ source: 'passive response header', role: 'framework_runtime', description: 'A generic retained header indicates the fixture runtime.' }] },
          ],
          browserLibraryProfile: {
            profileVersion: BROWSER_LIBRARY_PROFILE_VERSION, version: 1, status: 'success', observedAt: '2026-07-12T00:00:00.000Z',
            scanMode: 'deep', source: 'derived', durationMs: null, complete: true, truncated: false,
            catalog: { name: 'Retire.js', version: 'retire.js-5.4.3', sourceRevision: '56ea22d889656f4fbfe47b7df58d410a06ea59b7' },
            knownExploitedCatalog: { name: 'CISA KEV', version: 'fixture-catalogue', releasedAt: '2026-07-01T00:00:00.000Z' },
            limitations: ['A fixture advisory match does not establish reachability or exploitability.'],
            diagnostics: { scriptsExamined: 1, referencesExamined: 1, inlineScriptsExamined: 0, findings: 1, advisoryMatches: 1 },
            findings: [{
              id: 'fixture-library', name: 'fixture library', apparentVersion: '1.2.3',
              detectionMethods: ['script filename'], advisoryCount: 1, highestSeverity: 'medium',
              advisoryIdentifiers: ['CVE-0000-0000'], knownExploitedCount: 0,
              knownExploitedIdentifiers: [], weaknessClasses: ['CWE-000'],
            }],
          },
        },
        pageRoleProfile: {
          pageRoleProfileVersion: 1, version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'derived', durationMs: null, complete: true, truncated: false,
          limitations: ['Fixture roles are heuristic review labels.'],
          diagnostics: { rolesObserved: 2, formsObserved: 2, tagsExamined: 20 },
          primaryRole: 'authentication',
          findings: [
            { role: 'authentication', label: 'Authentication', confidence: 'high', evidence: ['Password-purpose input observed'] },
            { role: 'support_contact', label: 'Support or contact', confidence: 'low', evidence: ['Static support or contact marker observed'] },
          ],
        },
        clientBehaviorProfile: {
          clientBehaviorProfileVersion: 1, version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'derived', durationMs: null, complete: true, truncated: false,
          limitations: ['Referenced scripts were not fetched or executed.'],
          diagnostics: { indicatorsObserved: 1, scriptElementsExamined: 2, inlineCharactersExamined: 120 },
          scriptSummary: { elementsObserved: 2, referencedScripts: 1, inlineScripts: 1, moduleScripts: 1 },
          indicators: [{
            id: 'browser_storage',
            label: 'Browser storage access',
            evidenceClass: 'inline_script',
            occurrences: 2,
            explanation: 'Inline script references a browser-local storage API.',
          }],
        },
        securityPosture: {
          postureVersion: WEBSITE_SECURITY_POSTURE_VERSION, version: 1, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'derived', durationMs: null, complete: true, truncated: false,
          limitations: ['This is a passive fixture interpretation, not an active vulnerability assessment.'],
          diagnostics: { findings: 3, observed: 1, potentialExposure: 0, observedAbsence: 2, unavailable: 0 },
          summary: { observed: 1, potentialExposure: 0, observedAbsence: 2, unavailable: 0 },
          findings: [
            { id: 'fixture_https', category: 'transport', state: 'observed', tone: 'configured', label: 'HTTPS transport observed', detail: 'The selected homepage response was reached over HTTPS.', evidence: ['HTTP response'] },
            { id: 'fixture_csp', category: 'response headers', state: 'observed_absence', tone: 'review', label: 'Content Security Policy not observed', detail: 'The selected response did not include the header.', evidence: ['Selected HTTP response headers'] },
            { id: 'fixture_cleartext_resources', category: 'forms and resources', state: 'observed_absence', tone: 'configured', label: 'No cleartext resource origin observed', detail: 'No retained resource origin used cleartext HTTP.', evidence: ['Static page evidence'] },
          ],
        },
      },
      sslbl: {
        sslblVersion: 1,
        source: 'sslbl',
        status: 'success',
        verdict: 'listed',
        complete: true,
        observedAt: '2026-07-13T00:00:00.000Z',
        fingerprintSha1: '3'.repeat(40),
        referenceUrl: `https://sslbl.abuse.ch/ssl-certificates/sha1/${'3'.repeat(40)}/`,
        snapshot: {
          sourceUpdatedAt: '2026-07-13T00:00:00.000Z',
          generatedAt: '2026-07-13T00:05:00.000Z',
          ageSeconds: 300,
          entryCount: 10_000,
          digestSha256: '4'.repeat(64),
        },
        detail: 'The observed leaf certificate appears in the local fixture snapshot.',
        limitations: ['A match is a review lead and does not establish current activity or maliciousness.'],
      },
      rdap: { upstreamStatus: 200, parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: {
        rdap: { status: 'success' },
        whois: { status: 'partial' },
        availability: { status: 'complete' },
        sslbl: { status: 'success' },
      },
    }),
  }));

  await page.locator('#query').fill('http-evidence.test');
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.getByRole('heading', { name: 'http-evidence.test' })).toBeVisible();
  await holdBrowserLocalReads(page, 8_000, '.local-nav a[href="#web-evidence"]');
  await page.getByRole('button', { name: 'Snapshots and comparisons', exact: true }).click();
  const snapshots = page.locator('.snapshot-manager');
  await expect(snapshots.getByRole('button', { name: 'Save current snapshot' })).toBeDisabled();
  await expect(snapshots).toHaveAttribute('aria-busy', 'true');
  await expect(snapshots.getByRole('region', { name: 'Observed certificate inventory' })).toContainText('Reading saved certificate observations…');
  await expect(snapshots).not.toContainText('No observed certificate has been retained.');
  await expect(snapshots.getByRole('button', { name: 'Save current snapshot' })).toBeEnabled({ timeout: 12_000 });
  await expect(snapshots).toHaveAttribute('aria-busy', 'false');
  await expandLookupFamilies(page);
  const sslblReviewLead = page.getByRole('complementary', { name: 'The observed leaf certificate matched the local SSLBL snapshot' });
  await expect(sslblReviewLead).toBeVisible();
  await expect(sslblReviewLead).toContainText('historical match does not establish current activity');
  await expect(sslblReviewLead).toContainText('does not change Risk scoring');
  await expect(sslblReviewLead.getByRole('link', { name: 'Review certificate evidence' })).toHaveAttribute('href', '#evidence-sslbl');
  // Derive direct-hash coverage from the actual cards, not a second anchor inventory.
  const evidenceTargets = await page.locator('#web-evidence .evidence-component[id], #web-evidence .evidence-card[id]')
    .evaluateAll(elements => [...new Set(elements.map(element => `#${element.id}`))]);
  expect(evidenceTargets).toContain('#evidence-sslbl');
  await page.getByRole('button', { name: 'One section', exact: true }).click();
  for (const target of evidenceTargets) {
    await page.locator('.local-nav a[href="#overview"]').click();
    await expect(page.locator(target)).toBeHidden();
    await page.evaluate(hash => {
      window.history.replaceState(window.history.state, '', window.location.pathname);
      window.location.hash = hash;
    }, target);
    await expect(page.locator('.local-nav a[href="#web-evidence"]'), target).toHaveAttribute('aria-current', 'location');
    await expect(page.locator(target)).toBeVisible();
    await expectLookupTargetAligned(page, target);
  }
  const card = page.locator('.http-card');
  await expandLookupFamilies(page);
  await expect(card.getByRole('heading', { name: 'HTTP response' })).toBeVisible();
  const httpStatus = card.locator(':scope > header .evidence-status');
  await expect(httpStatus).toHaveText('success');
  await expect(httpStatus).toHaveClass(/\bsuccess\b/u);
  const successColour = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--success)';
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(httpStatus).toHaveCSS('color', successColour);
  await expect(card.getByText('https://login.example.test/final', { exact: true })).toBeVisible();
  await expect(card.getByText('Cross-origin redirect', { exact: true })).toBeVisible();
  await card.getByText('Redirect chain · 1 hop', { exact: true }).click();
  await expect(card.getByText('→ https://login.example.test/final', { exact: true })).toBeVisible();
  await card.getByText('Selected response metadata', { exact: true }).click();
  await expect(card.getByText('Observed', { exact: true }).first()).toBeVisible();
  await expect(card).not.toContainText('max-age=31536000');
  await expect(card).not.toContainText("default-src 'self'");
  await expect(card.getByText('a'.repeat(64), { exact: true })).toBeVisible();
  await expect(card.getByText('Complete captured body (2.0 KiB)', { exact: true })).toBeVisible();
  const delivery = card.locator('details.metadata-disclosure');
  await expect(delivery.locator(':scope > summary')).toContainText('Observed HTTP delivery metadata');
  await expect(delivery.locator(':scope > summary')).toContainText('Complete');
  await delivery.locator(':scope > summary').focus();
  await delivery.locator(':scope > summary').press('Enter');
  await expect(delivery.getByText('br, gzip', { exact: true })).toBeVisible();
  await expect(delivery.getByText('3600 seconds', { exact: true })).toBeVisible();
  await expect(delivery).toContainText('ETag Syntactically valid');
  await expect(delivery).not.toContainText('fixture-private-etag');
  await expect(card).not.toContainText('secret');
  const httpScope = card.locator('details.evidence-scope-notes');
  await expect(httpScope).not.toHaveAttribute('open', '');
  await httpScope.locator(':scope > summary').click();
  await expect(httpScope.getByText('URL query strings were omitted from retained provenance.', { exact: true })).toBeVisible();

  const pageCard = page.locator('.page-card');
  await expect(pageCard).not.toHaveAttribute('open', '');
  await expect(pageCard.getByRole('heading', { name: 'Page identity' })).toBeVisible();
  await expect(pageCard.locator(':scope > summary .evidence-status')).toHaveText('partial');
  await expect(pageCard.getByText('https://login.example.test/account', { exact: true })).toBeHidden();
  await pageCard.locator(':scope > summary').click();
  await expect(pageCard.getByText('https://login.example.test/account', { exact: true })).toBeVisible();
  await expect(pageCard.getByText('Account centre', { exact: true })).toBeVisible();
  await expect(pageCard.getByText('Example portal', { exact: true })).toBeVisible();
  await expect(pageCard.locator('article').filter({ hasText: 'POST forms' }).getByText('1', { exact: true })).toBeVisible();
  await expect(pageCard.locator('article').filter({ hasText: 'External resources' }).getByText('1', { exact: true })).toBeVisible();
  await expect(pageCard.locator('article').filter({ hasText: 'Tracking identifiers' }).getByText('1', { exact: true })).toBeVisible();
  await pageCard.getByText('External form destinations · 1', { exact: true }).click();
  await expect(pageCard.getByText('https://collect.example', { exact: true })).toBeVisible();
  await pageCard.getByText('Resource summary · 4', { exact: true }).click();
  await expect(pageCard.getByText('https://assets.example', { exact: true })).toBeVisible();
  await pageCard.getByText('Embedded origins · 1', { exact: true }).click();
  await expect(pageCard.getByText('https://frame.example', { exact: true })).toBeVisible();
  await pageCard.getByText('Contact domains · 1', { exact: true }).click();
  await expect(pageCard.getByText('support.example', { exact: true })).toBeVisible();
  await pageCard.getByText('Download context · 1', { exact: true }).click();
  await expect(pageCard.getByText('https://files.example', { exact: true })).toBeVisible();
  await pageCard.getByText('Tracking identifiers · 1', { exact: true }).click();
  await expect(pageCard.getByText('GTM-AB12', { exact: true })).toBeVisible();
  await expect(pageCard.locator('article').filter({ hasText: 'Page fingerprints' }).getByText('7', { exact: true })).toBeVisible();
  await pageCard.getByText('Page fingerprints · 7', { exact: true }).click();
  await expect(pageCard.getByText('b'.repeat(64), { exact: true })).toBeVisible();
  await expect(pageCard.getByText('c'.repeat(16), { exact: true })).toBeVisible();
  await expect(pageCard.getByText(/visible-text SimHash is fuzzy comparison data/i)).toBeVisible();
  await expect(pageCard).not.toContainText('secret');
  const publication = pageCard.locator('details.metadata-disclosure');
  await expect(publication.locator(':scope > summary')).toContainText('Publisher-declared publication metadata');
  await expect(publication.locator(':scope > summary')).toContainText('Partial');
  await publication.locator(':scope > summary').focus();
  await publication.locator(':scope > summary').press('Enter');
  await expect(publication.getByText('index, nofollow', { exact: true })).toBeVisible();
  await expect(publication.getByText(/3 images · missing 1 · empty 1 · non-empty 1/u)).toBeVisible();
  await expect(publication.getByText(/Static page declarations and candidates do not prove indexing/u)).toBeVisible();
  await expect(publication).not.toContainText('private-twitter-title');

  const roleBehaviorCard = page.locator('details').filter({ has: page.getByRole('heading', { name: 'Page role and client behaviour' }) });
  await expect(roleBehaviorCard).not.toHaveAttribute('open', '');
  await expect(roleBehaviorCard.locator(':scope > summary')).toContainText('Authentication · 1 static behaviour indicator');
  await roleBehaviorCard.locator(':scope > summary').click();
  await expect(roleBehaviorCard.getByText('Password-purpose input observed', { exact: true })).toBeVisible();
  await expect(roleBehaviorCard.getByText('Browser storage access', { exact: true })).toBeVisible();
  await expect(roleBehaviorCard.getByText('Inline script references a browser-local storage API.', { exact: true })).toBeVisible();
  await expect(roleBehaviorCard).not.toContainText('private');

  const structuredCard = page.locator('.structured-card');
  await expect(structuredCard).not.toHaveAttribute('open', '');
  await expect(structuredCard.getByRole('heading', { name: 'Structured identity metadata' })).toBeVisible();
  await expect(structuredCard.getByRole('heading', { name: 'Example publisher' })).toBeHidden();
  await structuredCard.locator(':scope > summary').click();
  await expect(structuredCard.getByRole('heading', { name: 'Example publisher' })).toBeVisible();
  await expect(structuredCard.getByText('Organization, WebSite', { exact: true })).toBeVisible();
  await expect(structuredCard.getByText('https://login.example.test/', { exact: true })).toBeVisible();
  await expect(structuredCard.getByText('social.example.test', { exact: true })).toBeVisible();

  const credentialCard = page.locator('.credential-card');
  await expect(credentialCard).not.toHaveAttribute('open', '');
  await expect(credentialCard.getByRole('heading', { name: 'Credential collection surface' })).toBeVisible();
  await expect(credentialCard.locator(':scope > summary')).toContainText('3 recognised inputs · 2 forms');
  await credentialCard.locator(':scope > summary').click();
  await expect(credentialCard.locator('section').filter({ hasText: 'Input purposes' }).getByText('Password')).toBeVisible();
  await expect(credentialCard.locator('section').filter({ hasText: 'Action relationships' }).getByText('External origin')).toBeVisible();
  const passwordForm = credentialCard.locator('.form-list > li').filter({ hasText: 'Form 1' });
  await expect(passwordForm).toContainText('Password: 1');
  await expect(passwordForm).toContainText('Same origin');
  await expect(passwordForm).not.toContainText('https://collect.example');
  const otherForm = credentialCard.locator('.form-list > li').filter({ hasText: 'Form 2' });
  await expect(otherForm).toContainText('Email: 1');
  await expect(otherForm).toContainText('https://collect.example');
  await expect(otherForm).not.toContainText('Password:');
  const scope = credentialCard.locator('.profile-notes');
  await expect(scope).toBeVisible();
  await expect(scope).toContainText('not a finding of unsafe or deceptive behaviour');
  await expect(credentialCard).not.toContainText('secret');
  if (captureVisualEvidenceEnabled()) {
    const viewport = page.viewportSize();
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await credentialCard.scrollIntoViewIfNeeded();
        await expectNoHorizontalOverflow(page);
        await page.screenshot({ path: test.info().outputPath(`credential-forms-${theme}-${width}.png`) });
      }
    }
    if (viewport) await page.setViewportSize(viewport);
  }

  const technologyCard = page.locator('.technology-card');
  await expect(technologyCard).not.toHaveAttribute('open', '');
  await expect(technologyCard.getByRole('heading', { name: 'Technology indicators' })).toBeVisible();
  await expect(technologyCard.getByRole('heading', { name: 'Fixture CMS' })).toBeHidden();
  const technologySummary = technologyCard.locator(':scope > summary');
  await technologySummary.focus();
  await technologySummary.press('Enter');
  await expect(technologyCard.getByRole('heading', { name: 'Fixture CMS' })).toBeVisible();
  await expect(technologyCard.getByText('high signature strength', { exact: true })).toBeVisible();
  await expect(technologyCard.getByText('Application-platform indicator', { exact: true }).locator('..'))
    .toContainText('Fixture CMS · Fixture Delivery Platform With An Exceptionally Long Provider Display Name');
  await expect(technologyCard.getByText('Observed edge, CDN, reverse proxy or WAF', { exact: true }).locator('..'))
    .toContainText('Fixture Delivery Platform With An Exceptionally Long Provider Display Name');
  await expect(technologyCard.getByText('Framework or runtime indicator', { exact: true }).locator('..'))
    .toContainText('Fixture Runtime');
  await expect(technologyCard.getByText('Embedded or third-party dependency', { exact: true }).locator('..'))
    .toContainText('No retained indicator');
  await expect(technologyCard.getByText('Authoritative nameservers', { exact: true }).locator('..'))
    .toContainText('ns1.example.test');
  await expect(technologyCard.getByText(/Nameservers describe DNS infrastructure/i)).toBeVisible();
  await expect(technologyCard.getByText(/does not identify a concealed origin host/i)).toBeVisible();
  await expect(technologyCard.getByText('Origin host', { exact: true }).locator('..'))
    .toContainText('Not established');
  const technologyLimits = technologyCard.getByText('Technology sources and limits', { exact: true });
  await technologyLimits.focus();
  await technologyLimits.press('Enter');
  await expect(technologyLimits).toBeFocused();
  await expect(technologyCard.getByText(/unmatched technology may still be present/i)).toBeVisible();
  await expect(technologyCard.getByText('Generator metadata identifies the fixture CMS.', { exact: true })).toBeVisible();
  await expect(technologyCard.getByRole('heading', { name: 'Fixture Delivery Platform With An Exceptionally Long Provider Display Name' })).toBeVisible();
  await expect(technologyCard.getByRole('heading', { name: 'Observed browser libraries' })).toBeVisible();
  await expect(technologyCard.getByRole('heading', { name: /Fixture Library 1\.2\.3/i })).toBeVisible();
  await expect(technologyCard.getByText('1 advisory match', { exact: true })).toBeVisible();
  await technologyCard.getByText('Library sources and limits', { exact: true }).click();
  await expect(technologyCard.getByText(/Referenced scripts are not downloaded or executed/i)).toBeVisible();
  await expect(technologyCard.getByText(/without additional requests or changes to availability or Risk scoring/i)).toBeVisible();
  await expect(technologyCard.locator(':scope > .evidence-body > .observation-time time')).toHaveAttribute('datetime', '2026-07-13T00:00:00.000Z');
  await expect(technologyCard.locator('.library-profile > .observation-time time')).toHaveAttribute('datetime', '2026-07-12T00:00:00.000Z');
  await expect(technologyCard.locator('.observation-time')).toContainText(['Less than a day old at review', '1 day old at review']);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
  await expect(technologyCard.getByText('Application-platform indicator', { exact: true }).locator('..'))
    .toContainText('Fixture Delivery Platform With An Exceptionally Long Provider Display Name');
  await page.setViewportSize({ width: 1280, height: 720 });

  const postureCard = page.locator('.security-posture-card');
  await expect(postureCard).not.toHaveAttribute('open', '');
  await expect(postureCard.getByRole('heading', { name: 'Passive security posture' })).toBeVisible();
  await expect(postureCard.locator(':scope > summary .evidence-status')).toHaveText('success');
  await expect(postureCard.getByText('HTTPS transport observed', { exact: true })).toBeHidden();
  const postureSummary = postureCard.locator(':scope > summary');
  await postureSummary.focus();
  await postureSummary.press('Enter');
  await expect(postureCard).toHaveAttribute('open', '');
  await expect(postureCard.getByText('HTTPS transport observed', { exact: true })).toBeVisible();
  await expect(postureCard.getByText('Content Security Policy not observed', { exact: true })).toBeVisible();
  const postureCounts = postureCard.getByRole('group', { name: 'Passive security posture summary' });
  await expect(postureCounts.getByRole('article', { name: 'Needs review', exact: true }).locator('strong')).toHaveText('1');
  await expect(postureCounts.getByRole('article', { name: 'Other findings', exact: true }).locator('strong')).toHaveText('2');
  await expect(postureCounts.getByRole('article', { name: 'Could not assess', exact: true }).locator('strong')).toHaveText('0');
  const missingCsp = postureCard.locator('.posture-grid > article').filter({ has: page.getByRole('heading', { name: 'Content Security Policy not observed', exact: true }) });
  await expect(missingCsp.getByText('Needs review', { exact: true })).toBeVisible();
  await expect(postureCard.getByText('No cleartext resource origin observed', { exact: true })).toBeVisible();
  await expect(postureCard.locator('.state')).toHaveText(['Needs review']);

  const pageComparison = page.locator('.page-comparison');
  await expect(pageComparison.getByRole('heading', { name: 'Official-site comparison' })).toBeVisible();
  await expect(pageComparison.getByText('official.example', { exact: true })).toBeVisible();
  await expect(pageComparison.locator('article').filter({ hasText: 'Normalised HTML' }).getByText('Same captured digest', { exact: true })).toBeVisible();
  await expect(pageComparison.locator('article').filter({ hasText: 'Visible text' }).getByText('100% bit agreement', { exact: true })).toBeVisible();
  await expect(pageComparison.locator('article').filter({ hasText: 'DOM structure' }).getByText('Different captured structure', { exact: true })).toBeVisible();
  await expect(pageComparison.locator('article').filter({ hasText: 'External resource hosts' }).getByText('1 host shared', { exact: true })).toBeVisible();
  await expect(pageComparison.getByText('Shared: assets.example', { exact: true })).toBeVisible();
  await expect(pageComparison.getByText(/there is no overall page-similarity score/i)).toBeVisible();
  await expect(pageComparison.getByText(/Matches do not add Risk points/i)).toBeVisible();
  await expect(pageComparison.getByText(/favicon and official-asset checks are scored separately/i)).toBeVisible();

  await expect(snapshots.getByRole('heading', { name: 'Website profile snapshots' })).toBeVisible();
  await expect(snapshots.getByText(/Differences are review cues/)).toBeVisible();
  await snapshots.getByRole('button', { name: 'Save current snapshot' }).click();
  await expect(snapshots.getByRole('status')).toContainText('Saved a compact website-profile snapshot');
  const retainedSnapshots = await readBrowserLocalCollection(page, 'website_snapshots', { minimumRecords: 1 });
  expect(retainedSnapshots.records).toHaveLength(1);
  expect(retainedSnapshots.records[0]?.value).toMatchObject({
    domain: 'http-evidence.test',
    complete: false,
    truncated: true,
    certificate: {
      fingerprintSha256: '7'.repeat(64),
      spkiFingerprintSha256: '8'.repeat(64),
      issuer: 'Fixture issuing authority',
      subject: 'http-evidence.test',
      complete: true,
      truncated: false,
    },
  });
  expect(JSON.stringify(retainedSnapshots.records[0]?.value)).not.toContain('secret');
  expect(JSON.stringify(retainedSnapshots.records[0]?.value)).not.toContain('publicationMetadata');
  expect(JSON.stringify(retainedSnapshots.records[0]?.value)).not.toContain('deliveryMetadata');
  const certificateInventory = snapshots.getByRole('region', { name: 'Observed certificate inventory' });
  await expect(certificateInventory).toContainText('1 observation · 1 domain');
  await expect(certificateInventory).toContainText('http-evidence.test');
  await certificateInventory.locator('summary').click();
  await expect(certificateInventory.getByText('7'.repeat(64), { exact: true })).toBeVisible();
  await expect(certificateInventory.getByText('8'.repeat(64), { exact: true })).toBeVisible();
  await snapshots.getByText(/Manage 1 saved snapshot/).click();
  await failNextBrowserLocalManifestWrite(page, 'website_snapshots');
  page.once('dialog', (dialog) => dialog.accept());
  await snapshots.getByRole('button', { name: 'Delete' }).click();
  await expect(snapshots.getByRole('status')).toContainText(/storage|quota|delete/iu);
  await expect(snapshots.getByText(/Manage 1 saved snapshot/)).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await snapshots.getByRole('button', { name: 'Delete' }).click();
  await expect(snapshots.getByRole('status')).toContainText('Deleted the selected website-profile snapshot');
  await expect(snapshots.getByText('No website-profile snapshot is retained for this domain.')).toBeVisible();

  await page.setViewportSize({ width: 320, height: 844 });
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('library evidence retains advisory aliases and distinguishes incomplete matching', async ({ page }, testInfo) => {
  // Catalogue evaluation and its bounded worker run in the model suite. This
  // browser assertion exercises rendering without a successful timed scan as setup.
  const technologyProfile = await analyzeWebsiteTechnology({
    observedAt: '2026-09-08T00:00:00.000Z',
  });
  const libraryProfile = technologyProfile.browserLibraryProfile!;
  Object.assign(libraryProfile, {
    status: 'partial', complete: false, truncated: true,
    limitations: [...libraryProfile.limitations, '1 supplied CVE identifier entry was omitted because of invalid syntax. Advisory matches are still counted.'],
    diagnostics: { ...libraryProfile.diagnostics, scriptsExamined: 2, referencesExamined: 1, inlineScriptsExamined: 1, findings: 2, advisoryMatches: 3 },
    findings: [
      { id: 'DWR', name: 'DWR', apparentVersion: '1.1.3', detectionMethods: ['inline signature'], advisoryCount: 2,
        highestSeverity: 'high', advisoryIdentifiers: ['CVE-2014-5325', 'CVE-2014-5326'], knownExploitedCount: 0, knownExploitedIdentifiers: [], weaknessClasses: ['CWE-79'] },
      { id: 'jquery', name: 'jquery', apparentVersion: '1.12.4', detectionMethods: ['script filename'], advisoryCount: 1,
        highestSeverity: 'medium', advisoryIdentifiers: ['CVE-2019-11358', 'GHSA-6C3J-C64M-QHGQ'], knownExploitedCount: 0, knownExploitedIdentifiers: [], weaknessClasses: ['CWE-1321'] },
    ],
  });
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'library-evidence.test', type: 'domain', registrableDomain: 'library-evidence.test',
      availability: { state: 'registered', confidence: 'high', domain: 'library-evidence.test', technologyProfile },
      rdap: { upstreamStatus: 200, parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
    }),
  }));
  await page.locator('#query').fill('library-evidence.test');
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const technology = page.locator('.technology-card');
  const disclosure = technology.locator(':scope > summary');
  await disclosure.focus();
  await disclosure.press('Enter');
  await expect(disclosure).toBeFocused();
  const libraries = technology.getByRole('region', { name: 'Observed browser libraries' });
  await expect(libraries).toBeVisible();
  await expect(libraries.locator('.evidence-status')).toHaveText('partial');
  await expect(libraries.getByRole('heading', { name: 'DWR 1.1.3' })).toBeVisible();
  await expect(libraries.getByRole('heading', { name: 'jquery 1.12.4' })).toBeVisible();
  await expect(libraries).toContainText('CVE-2014-5325');
  await expect(libraries).toContainText('GHSA-');
  await expect(libraries).not.toContainText('CVE-2007-01-09');
  await libraries.getByText('Library sources and limits · incomplete analysis', { exact: true }).click();
  await expect(libraries).toContainText('1 supplied CVE identifier entry was omitted');
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      await libraries.scrollIntoViewIfNeeded();
      await expect(libraries).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if ([320, 1280].includes(viewport.width)) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`library-provenance-${viewport.width}-${theme}.png`) }); }
    }
  }
  Object.assign(libraryProfile, {
    findings: [],
    diagnostics: { ...libraryProfile.diagnostics, findings: 0, advisoryMatches: 0, inlineSignatureTimedOut: true, referenceSignatureTimedOut: true },
    limitations: ['Passive library matching exceeded its isolated-worker deadline; hash evidence was still evaluated.'],
  });
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  if (await technology.getAttribute('open') === null) await disclosure.click();
  await expect(libraries).toBeVisible();
  await expect(libraries.locator('.evidence-status')).toHaveText('partial');
  await expect(libraries.getByText('No conclusive library match', { exact: true })).toBeVisible();
  await expect(libraries.getByText('No catalogue matches', { exact: true })).toHaveCount(0);
  const sources = libraries.locator('details.source-details');
  if (await sources.getAttribute('open') === null) await sources.locator('summary').click();
  await expect(sources).toContainText('isolated-worker deadline');
});

test('completed technology analysis distinguishes an unmatched catalogue from source success', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'unmatched-technology.test',
      type: 'domain',
      registrableDomain: 'unmatched-technology.test',
      availability: {
        state: 'registered',
        confidence: 'high',
        domain: 'unmatched-technology.test',
        technologyProfile: {
          profileVersion: TECHNOLOGY_PROFILE_VERSION,
          version: 1,
          status: 'success',
          observedAt: '2026-07-27T00:00:00.000Z',
          scanMode: 'deep',
          source: 'derived',
          durationMs: null,
          complete: true,
          truncated: false,
          limitations: ['Curated signature matching is selective; an unmatched technology may still be present.'],
          diagnostics: { findings: 0, htmlEvaluated: true, generatorEvaluated: true, serverEvaluated: true, resourceOriginsEvaluated: 0 },
          findings: [],
          browserLibraryProfile: {
            profileVersion: BROWSER_LIBRARY_PROFILE_VERSION,
            version: 1,
            status: 'success',
            observedAt: '2026-07-27T00:00:00.000Z',
            scanMode: 'deep',
            source: 'derived',
            durationMs: null,
            complete: true,
            truncated: false,
            catalog: { name: 'Retire.js', version: 'fixture-catalogue', sourceRevision: 'fixture-revision' },
            knownExploitedCatalog: { name: 'CISA KEV', version: 'fixture-catalogue', releasedAt: '2026-07-01T00:00:00.000Z' },
            limitations: ['Static signatures are selective.'],
            diagnostics: { scriptsExamined: 1, referencesExamined: 1, inlineScriptsExamined: 0, findings: 0, advisoryMatches: 0 },
            findings: [],
          },
        },
      },
      rdap: { upstreamStatus: 200, parsed: {} },
      whois: { parsed: {}, chain: [] },
      diagnostics: {
        rdap: { status: 'success' },
        whois: { status: 'partial' },
        availability: { status: 'complete' },
      },
    }),
  }));

  await page.locator('#query').fill('unmatched-technology.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);

  const technologyCard = page.locator('.technology-card');
  await expect(technologyCard.locator(':scope > summary .evidence-status')).toHaveText('No recognised matches');
  await expect(technologyCard.getByText(/Analysis complete; no curated signatures matched/u)).toBeVisible();
  await technologyCard.locator(':scope > summary').click();
  await expect(technologyCard.getByText(/No curated technology signature matched the captured response/i)).toBeVisible();
  await expect(technologyCard.locator('.library-profile .evidence-status')).toHaveText('No catalogue matches');
  await expect(technologyCard.getByText('success', { exact: true })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('TLS evidence presents one-connection certificate evidence without narrow-width overflow', async ({ page }, testInfo) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'tls-evidence.test', type: 'domain', registrableDomain: 'tls-evidence.test',
      fetchedAt: '2026-07-20T00:00:00.000Z',
      availability: {
        state: 'registered', confidence: 'high', domain: 'tls-evidence.test',
        tls: {
          version: 1, profileVersion: TLS_PROFILE_VERSION, status: 'success', observedAt: '2026-07-13T00:00:00.000Z',
          scanMode: 'deep', source: 'tls', durationMs: 42, complete: true, truncated: false,
          limitations: ['This is a point-in-time TLS handshake to one validated public address.'],
          diagnostics: { connectionAttempts: 1, resolvedAddressCount: 1, discardedFields: 0 },
          connectedAddress: '192.0.2.34', connectedFamily: 4, port: 443, sniHost: 'tls-evidence.test',
          protocol: 'TLSv1.3', alpnProtocol: 'h2',
          cipher: { name: 'TLS_AES_256_GCM_SHA384', standardName: 'TLS_AES_256_GCM_SHA384', version: 'TLSv1.3' },
          ephemeralKey: { type: 'ECDH', name: 'X25519', size: 253 },
          authorization: { authorized: false, error: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' },
          hostname: { matches: true, error: null }, validity: { status: 'valid' },
          certificate: {
            subject: { commonNames: ['tls-evidence.test'], organizations: ['Example service'], organizationalUnits: [], countries: [], localities: [], states: [] },
            issuer: { commonNames: ['Example issuing CA'], organizations: ['Example CA'], organizationalUnits: [], countries: [], localities: [], states: [] },
            serialNumber: 'a1b2c3', validFrom: '2026-07-01T00:00:00.000Z', validTo: '2026-08-01T00:00:00.000Z',
            fingerprintSha1: null, fingerprintSha256: 'a'.repeat(64), isCertificateAuthority: false,
            subjectAltNames: {
              dnsNames: ['*.example.test', 'tls-evidence.test'], ipAddresses: [],
              classes: { dns: 2, ip: 0, email: 0, uri: 0, directoryName: 0, registeredId: 0, otherName: 0, unclassified: 0 },
              truncated: false,
            },
            publicKey: { type: 'rsa', bits: 2048, curve: null, fingerprintSha256: 'b'.repeat(64) },
          },
          chain: [{
            subject: { commonNames: ['tls-evidence.test'], organizations: ['Example service'], organizationalUnits: [], countries: [], localities: [], states: [] },
            issuer: { commonNames: ['Example issuing CA'], organizations: ['Example CA'], organizationalUnits: [], countries: [], localities: [], states: [] },
            serialNumber: 'a1b2c3', validFrom: '2026-07-01T00:00:00.000Z', validTo: '2026-08-01T00:00:00.000Z',
            fingerprintSha1: null, fingerprintSha256: 'a'.repeat(64), isCertificateAuthority: false,
          }],
          chainTruncated: false,
          findings: [
            { id: 'certificate_unauthorized', tone: 'warning', label: 'Certificate not authorised', detail: 'The runtime trust store did not authorise the observed chain.' },
            { id: 'wildcard_certificate', tone: 'neutral', label: 'Wildcard certificate', detail: 'Wildcard use is common.' },
          ],
        },
      },
      rdap: { upstreamStatus: 200, parsed: {} }, whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial' }, availability: { status: 'complete' } },
    }),
  }));

  await page.locator('#query').fill('tls-evidence.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const card = page.locator('.tls-card');
  await expect(card.getByRole('heading', { name: 'TLS and certificate evidence' })).toBeVisible();
  await expect(card.locator(':scope > header .evidence-status')).toHaveText('success');
  await expect(card.locator('.stat-grid > article > strong').filter({ hasText: /^192\.0\.2\.34$/u })).toBeVisible();
  await expect(card.getByText('TLSv1.3', { exact: true })).toBeVisible();
  await expect(card.getByText('Not authorised', { exact: true })).toBeVisible();
  await expect(card.getByText('Valid at observation', { exact: true })).toBeVisible();
  await expect(page.locator('.result-context time')).toHaveAttribute('datetime', '2026-07-20T00:00:00.000Z');
  await expect(card.getByRole('img', { name: /Certificate validity from/u })).toHaveAttribute('aria-label',
    'Certificate validity from 2026-07-01T00:00:00.000Z to 2026-08-01T00:00:00.000Z, observed 2026-07-13T00:00:00.000Z');
  await expect(card.getByText('Certificate not authorised', { exact: true })).toBeVisible();
  const leafCertificate = card.locator('.tls-detail').nth(0);
  if (await leafCertificate.getAttribute('open') === null) await leafCertificate.locator('summary').click();
  await expect(leafCertificate.locator('dd.http-hash')).toContainText(['a'.repeat(64)], { useInnerText: true });
  // The recheck basis comes from this leaf's own lifetime; revocation is never implied by missing OCSP data.
  await expect(leafCertificate).toContainText(/31 days valid · recheck from .+ \(a third of the lifetime left\)/u);
  await expect(leafCertificate).toContainText('Not checked · whether an OCSP location is listed was not retained');
  if (await card.locator('.tls-detail').nth(1).getAttribute('open') === null) await card.locator('.tls-detail').nth(1).locator('summary').click();
  await expect(card.getByText('*.example.test', { exact: true })).toBeVisible();
  if (await card.locator('.tls-detail').last().getAttribute('open') === null) await card.locator('.tls-detail').last().locator('summary').click();
  await expect(card.getByText('UNABLE_TO_VERIFY_LEAF_SIGNATURE', { exact: true })).toBeVisible();
  const tlsScope = card.locator('details.evidence-scope-notes');
  await expect(tlsScope).not.toHaveAttribute('open', '');
  await tlsScope.locator(':scope > summary').click();
  await expect(tlsScope.getByText('This is a point-in-time TLS handshake to one validated public address.', { exact: true })).toBeVisible();

  const policyCard = page.locator('#evidence-certificate-policy');
  await expect(policyCard).not.toHaveAttribute('open', '');
  await expect(policyCard.getByRole('heading', { name: 'Certificate policy context' })).toBeVisible();
  await expect(policyCard.locator(':scope > summary .chevron')).toHaveCount(0);
  await expect(policyCard.locator(':scope > summary .evidence-status')).toHaveText('partial');
  await expect(policyCard.locator(':scope > summary .evidence-summary-detail')).toHaveText('Current CAA, observed issuer, and reviewed expectations');
  await expect(policyCard.getByText('CAA collection was incomplete, unavailable, or truncated, so no current-policy comparison is available.', { exact: true })).toBeHidden();
  await policyCard.locator(':scope > summary').click();
  await expect(policyCard.getByText('CAA collection was incomplete, unavailable, or truncated, so no current-policy comparison is available.', { exact: true })).toBeVisible();
  await expect(policyCard.getByText('Partial', { exact: true })).toBeVisible();

  for (const theme of ['dark', 'light'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280, 2560]) {
      await page.setViewportSize({ width, height: width === 320 ? 844 : 900 });
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await card.evaluate(element => {
          window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - 180);
        });
        await page.screenshot({ path: testInfo.outputPath(`tls-${theme}-${width}.png`) });
      }
    }
  }
});

test('IP results use network-specific RDAP labels instead of domain fields', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: '192.0.2.1', type: 'ipv4',
      availability: { applicable: false, type: 'ipv4' },
      rdap: { upstreamStatus: 200, parsed: {
        handle: 'NET-1', name: 'Example Network', startAddress: '192.0.2.0', endAddress: '192.0.2.255',
        cidrs: ['192.0.2.0/24'], country: 'AU', networkType: 'DIRECT ALLOCATION', statuses: ['active'],
        lifecycle: { createdDate: '2001-02-03T04:05:06Z', updatedDate: '2025-06-07T08:09:10Z' },
        events: [{ action: 'registration', date: '2001-02-03T04:05:06Z' }], entitiesByRole: {},
      } },
      reverseDns: {
        version: 1, status: 'success', source: 'reverse_dns',
        observedAt: '2026-07-27T00:00:00.000Z', scanMode: 'deep',
        durationMs: 8, complete: true, truncated: false,
        limitations: ['PTR names are operator-published routing context and do not prove hosting control.'],
        diagnostics: { ptr: { status: 'success', count: 1 } },
        records: { ptr: ['edge.example.test'] },
      },
      whois: { parsed: {}, chain: [] },
      diagnostics: {
        rdap: { status: 'success' }, whois: { status: 'partial' },
        availability: { status: 'not_applicable' }, reverseDns: { status: 'success' },
      },
    }),
  }));

  await page.locator('#query').fill('192.0.2.1');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const rdapSection = page.locator('.sources > details').first();
  await expect(rdapSection).not.toHaveAttribute('open', '');
  await rdapSection.locator(':scope > summary').click();
  await expect(rdapSection.getByText('Example Network', { exact: true })).toBeVisible();
  await expect(rdapSection.getByText('192.0.2.0 – 192.0.2.255', { exact: true })).toBeVisible();
  await expect(rdapSection.getByText('CIDRs')).toBeVisible();
  await expect(rdapSection.getByText('active', { exact: true })).toBeVisible();
  await expect(rdapSection.locator('time[datetime="2001-02-03T04:05:06.000Z"]')).toBeVisible();
  await expect(rdapSection.getByText('Domain', { exact: true })).toHaveCount(0);
  const reverseDnsCard = page.locator('.dns-card');
  await expect(reverseDnsCard.getByRole('heading', { name: 'Reverse DNS context' })).toBeVisible();
  await expect(reverseDnsCard.locator(':scope > header .evidence-status')).toHaveText('success');
  await expect(
    page.getByRole('link', { name: 'Reverse DNS network success' }).locator('[data-icon="dns"]'),
  ).toBeVisible();
  await expect(reverseDnsCard.getByText('edge.example.test', { exact: true })).toBeVisible();
  await expect(reverseDnsCard.getByText(/address operator supplies these PTR names. They can be outdated or shared/i)).toBeVisible();
  await page.locator('.export-menu > summary').click();
  await expect(page.getByRole('button', { name: 'Download report' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('a downloaded IP report distinguishes missing RDAP time from a rejected clock', async ({ page }) => {
  await page.route('**/api/lookup?*', route => route.fulfill({
    json: {
      query: '192.0.2.8', type: 'ipv4', generatedAt: '2026-07-29T01:02:03.000Z',
      availability: { applicable: false, type: 'ipv4' },
      rdap: { upstreamStatus: 200, parsed: { handle: 'NET-EXAMPLE' } },
      whois: {},
      diagnostics: {
        rdap: { status: 'partial', fetchedAt: null, timeStatus: 'missing' },
        whois: { status: 'skipped' }, availability: { status: 'not_applicable' },
      },
    },
  }));
  await page.locator('#query').fill('192.0.2.8');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await page.locator('.export-menu > summary').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  const path = await (await download).path();
  const report = (await readFile(path, 'utf8')).replaceAll('\\', '');
  expect(report).toContain('**Handle:** NET-EXAMPLE');
  expect(report).toContain('**RDAP fetched:** Not reported');
  expect(report).not.toContain('RDAP: observation time withheld');
});

test('ASN results retain allocation status and lifecycle metadata at narrow widths', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'AS64496', type: 'asn',
      availability: { applicable: false, type: 'asn' },
      rdap: { upstreamStatus: 200, parsed: {
        handle: 'AS64496', name: 'Example Autonomous System', startAutnum: 64496, endAutnum: 64500,
        country: 'AU', autnumType: 'DIRECT ALLOCATION', statuses: ['active'],
        lifecycle: { createdDate: '2003-04-05T06:07:08Z', updatedDate: '2024-05-06T07:08:09Z' },
        events: [{ action: 'registration', date: '2003-04-05T06:07:08Z' }], entitiesByRole: {},
      } },
      whois: { parsed: {}, chain: [] },
      diagnostics: { rdap: { status: 'success' }, whois: { status: 'partial' }, availability: { status: 'not_applicable' } },
    }),
  }));

  await page.locator('#query').fill('AS64496');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expandLookupFamilies(page);
  const rdapSection = page.locator('.sources > details').first();
  await expect(rdapSection).not.toHaveAttribute('open', '');
  await rdapSection.locator(':scope > summary').click();
  await expect(rdapSection.getByText('Example Autonomous System', { exact: true })).toBeVisible();
  await expect(rdapSection.getByText('64496 – 64500', { exact: true })).toBeVisible();
  await expect(rdapSection.getByText('active', { exact: true })).toBeVisible();
  await expect(rdapSection.locator('time[datetime="2003-04-05T06:07:08.000Z"]')).toBeVisible();
  await expect(rdapSection.locator('time[datetime="2024-05-06T07:08:09.000Z"]')).toBeVisible();
  await page.locator('.export-menu > summary').click();
  await expect(page.getByRole('button', { name: 'Download report' })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('an analyst compares page evidence with a selected saved Lookup and returns to the page evidence', async ({ page }) => {
  const observedAt = '2026-12-01T00:00:00.000Z';
  const template = (text: string, action: string) => `<!doctype html><title>Sign in</title><link rel="stylesheet" href="https://assets.template.example/kit.css"><main><h1>Sign in</h1><p>${text}</p><form method="post" action="${action}"><input name="user"><input type="password" name="pass"><button>Continue</button></form></main>`;
  const body = async (domain: string, html: string, servedHost = domain) => {
    const origin = `https://${servedHost}`;
    const signals = await extractHtmlSignals(html, domain, { baseUrl: origin, documentOrigin: origin, observedAt, includePageIdentity: true });
    return {
      query: domain, type: 'domain', mode: 'deep', registrableDomain: domain, fetchedAt: observedAt,
      rdap: { parsed: {} }, whois: { parsed: {} }, diagnostics: { rdap: { status: 'skipped' }, whois: { status: 'skipped' } },
      availability: { ...signals, state: 'registered', confidence: 'medium', domain, observationHostname: domain,
        http: buildHttpObservation({ requestedUrl: `https://${domain}/`, finalUrl: `${origin}/`,
          response: new Response(html) }, { observedAt, bodyInspected: true, capturedBodyBytes: Buffer.byteLength(html) }) },
    };
  };
  const bodies: Record<string, unknown> = {
    'reference-page.example': await body('reference-page.example', template('Example Brand account services.', '/session'), 'served-page.example'),
    'observed-page.example': await body('observed-page.example', template('Example Brand account services.', 'https://collector.example.net/submit')),
  };
  await page.route('**/api/lookup?*', route => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bodies[query]) });
  });
  const lookup = async (domain: string) => {
    await page.goto('/lookup');
    await page.locator('#query').fill(domain);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await expect(page.getByRole('heading', { name: domain, exact: true })).toBeVisible();
  };
  // The reference comes from the product's own evidence export, not a hand-made response.
  await lookup('reference-page.example');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('.export-menu > summary').click();
  await page.getByRole('button', { name: 'Export evidence JSON' }).click();
  const exported = await readFile((await (await downloadPromise).path())!);
  expect(JSON.parse(exported.toString('utf8')).schema).toBe('whoisleuth.lookup-evidence');
  await lookup('observed-page.example');
  await expandLookupFamilies(page);
  const panel = page.getByRole('region', { name: 'Compare with a saved Lookup' });
  await panel.getByLabel('Select a saved Lookup JSON').setInputFiles({ name: 'reference-evidence.json', mimeType: 'application/json', buffer: exported });
  await panel.getByRole('button', { name: 'Compare with selected Lookup' }).click();
  const result = panel.getByLabel('Selected reference comparison');
  await expect(result).toBeFocused();
  await expect(result).toContainText('Reference request: reference-page.example');
  await expect(result).toContainText(/selected file (?:sha256:)?[0-9a-f]{64}/u);
  await expect(result.getByText(/Inspected page origins/u)).toContainText('https://served-page.example');
  await expect(result).toContainText(/Exported Lookup evidence \(schema version \d+\), read through the validated replay projection/u);
  await expect(result).toContainText(/page collection (?:complete|partial|unknown|not recorded)/u);
  await expect(result.getByRole('definition').filter({ hasText: 'Reference:' })).toContainText('external form destination');
  const grid = result.getByRole('region', { name: 'Page comparison with the selected Lookup' });
  await expect(grid).toContainText('observed 01 Dec 2026, 00:00:00 UTC, from the selected file');
  await expect(grid.locator('article').filter({ hasText: 'Visible text' })).toContainText('100% bit agreement');
  await expect(grid.locator('article').filter({ hasText: 'Form structure' })).toContainText('Different');
  await expect(result).toContainText('not evidence of safety');
  for (const width of [390, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  expect((await new AxeBuilder({ page }).include('#evidence-reference-comparison').analyze()).violations).toEqual([]);
  await result.getByRole('button', { name: 'Return to page evidence' }).click();
  await expect(page.locator('#evidence-page')).toBeInViewport();
  await expect(page.locator('#evidence-page :focus')).toHaveCount(1);
});
