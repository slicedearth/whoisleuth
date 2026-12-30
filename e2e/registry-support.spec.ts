import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow } from './helpers';
import { buildSourceReliabilityReport } from '../cli/source-reliability.mts';
import { lookupCapabilityRows } from '../frontend/src/lib/analysis/lookup-capability-matrix.ts';
import { REGISTRY_CAPABILITIES_VERSION, registryCompatibilityMatrix, registryStandardsCoverageSnapshot } from '../lib/registry-capabilities.mts';

const SOURCE_REPORT_TIME = '2026-08-05T10:00:00.000Z';

function sourceReportLookup(state: 'success' | 'error', durationMs: number) {
  return {
    schema: 'whoisleuth.cli.lookup', version: 1, generatedAt: SOURCE_REPORT_TIME, mode: 'deep',
    query: 'example.test', type: 'domain', inputHostname: 'example.test',
    registrableDomain: 'example.test', isSubdomain: false,
    ...(state === 'success' ? { rdap: { parsed: {} } } : {}),
    diagnostics: {
      rdap: { status: state },
      whois: { status: 'skipped' },
      timing: { version: 1, sources: [{ source: 'rdap', durationMs }] },
    },
    availability: {
      dns: {
        version: 1, status: state, source: 'dns', observedAt: SOURCE_REPORT_TIME,
        complete: state === 'success', truncated: false, limitations: [], durationMs,
      },
    },
  };
}

test('the canonical console reference navigation exposes registry support', async ({ page }) => {
  await page.goto('/dashboard');

  await expect(page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: 'Registry support' })).toHaveCount(0);
  const referenceLink = page.getByRole('navigation', { name: 'Reference' }).getByRole('link', { name: 'Registry support' });
  await expect(referenceLink).toHaveAttribute('href', '/registry-support');

  await referenceLink.click();
  await expect(page).toHaveURL('/registry-support');
  await expect(page.getByRole('heading', { name: 'Registry support', exact: true })).toBeVisible();
});

test('the registry-support catalogue filters locally and retains explicit interpretation limits', async ({ page }) => {
  const profiles = registryCompatibilityMatrix();
  const totalProfiles = profiles.length;
  const rdapOnlyProfiles = profiles.filter(row => row.rdapAccessProfile !== 'no-iana-service' && row.whoisAccessProfile === 'no-iana-service');
  const { counts } = registryStandardsCoverageSnapshot();
  const unexpectedApiRequests: string[] = [];
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) {
      unexpectedApiRequests.push(pathname);
    }
  });

  await page.goto('/registry-support');
  await expect(page.getByText(`Catalogue v${REGISTRY_CAPABILITIES_VERSION}`)).toBeVisible();
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Catalogue', exact: true }).click();
  await expect(page.locator('.summary-grid article').filter({ hasText: 'Explicit suffixes' }).locator('strong')).toHaveText(String(totalProfiles));
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(25);
  await expect(page.locator('.result-count')).toContainText(`Showing 1–25 of ${totalProfiles} matching profiles (${totalProfiles} total)`);
  await page.locator('#service-filter').selectOption('rdap_only');
  expect(rdapOnlyProfiles.length).toBeGreaterThan(0);
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(Math.min(25, rdapOnlyProfiles.length));
  await expect(page.locator('.result-count')).toContainText(`Showing 1–${Math.min(25, rdapOnlyProfiles.length)} of ${rdapOnlyProfiles.length} matching profiles (${totalProfiles} total)`);
  await page.getByText('Review DEV profile').click();
  await expect(page.locator('.catalogue-section tbody tr').filter({ hasText: '.dev' }).locator('a[target="_blank"]')).toHaveCount(1);
  await page.locator('#service-filter').selectOption('all');
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(25);
  const standards = page.getByRole('region', { name: 'Generic TLD RDAP snapshot' });
  await expect(standards).toContainText(`${counts.genericAndRestrictedRdapCovered} / ${counts.generic + counts.genericRestricted}`);
  await expect(standards).toContainText(`${counts.sponsoredRdapCovered} / ${counts.sponsored}`);
  await expect(standards).toContainText('.edu');
  await expect(standards).toContainText('.mil');
  await expect(standards).toContainText('.arpa');

  await page.locator('#registry-sort-direction').selectOption('desc');
  await expect(page.locator('.catalogue-section tbody tr').first().locator('td[data-label="Suffix"] > code')).toHaveText('.zw');
  await page.locator('#registry-sort-direction').selectOption('asc');

  const search = page.getByLabel('Suffix or capability');
  await search.fill('.pr');
  await expect(page.locator('.catalogue-section tbody td[data-label="Suffix"] > code')).toHaveText(['.pr']);

  await search.fill('punktum domain');
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(1);
  await expect(page.locator('.catalogue-section tbody tr')).toContainText('.dk');
  const nextProfiles = page.getByRole('navigation', { name: 'Registry support pages, top' }).getByRole('button', { name: 'Next' });
  for (const [filter, prefix] of [
    ['iana cc colon', 'iana-cc-colon-'],
    ['iana cc negative', 'iana-cc-negative-'],
    ['iana referral unverified', 'iana-referral-unverified-'],
  ] as const) {
    await search.fill(filter);
    const expected = profiles.filter(row => row.id.startsWith(prefix)).map(row => '.' + row.suffixes[0]).sort();
    expect(expected.length).toBeGreaterThan(0);
    for (let start = 0; start < expected.length; start += 25) {
      if (start) await nextProfiles.click();
      await expect(page.locator('.catalogue-section tbody td[data-label="Suffix"] > code')).toHaveText(expected.slice(start, start + 25));
    }
  }


  await search.clear();
  await page.locator('#coverage-filter').selectOption('access_documented');
  const documented = profiles.filter(row => row.coverageState === 'access_documented');
  expect(documented.length).toBeGreaterThan(25);
  const observedSuffixes: string[] = [];
  for (let offset = 0; offset < documented.length; offset += 25) {
    const end = Math.min(offset + 25, documented.length);
    await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(end - offset);
    await expect(page.locator('.result-count')).toContainText(`Showing ${offset + 1}–${end} of ${documented.length} matching profiles (${totalProfiles} total)`);
    observedSuffixes.push(...await page.locator('.catalogue-section tbody td[data-label="Suffix"] > code').allTextContents());
    if (end < documented.length) await nextProfiles.click();
  }
  expect(observedSuffixes.sort()).toEqual(documented.map(row => `.${row.suffixes[0]}`).sort());

  await search.fill('no matching capability');
  await expect(page.getByRole('heading', { name: 'No matching profiles' })).toBeVisible();
  await expect(page.getByText('2 refinements active')).toBeVisible();
  await page.getByRole('button', { name: 'Reset view' }).click();
  await expect(search).toHaveValue('');
  await expect(page.locator('#coverage-filter')).toHaveValue('all');
  await expect(page.locator('#service-filter')).toHaveValue('all');
  await expect(page.locator('#registry-sort')).toHaveValue('suffix');
  await expect(page.locator('#registry-sort-direction')).toHaveValue('asc');
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(25);
  await expect(page.getByText('Default view')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset view' })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Coverage is not live registry status.' })).toBeVisible();
  expect(unexpectedApiRequests).toEqual([]);
});

test('the source review keeps exact rates without a decorative rate strip', async ({ page }) => {
  const report = buildSourceReliabilityReport(JSON.stringify([
    sourceReportLookup('error', 900),
    sourceReportLookup('success', 200),
    sourceReportLookup('success', 220),
    sourceReportLookup('success', 240),
    sourceReportLookup('success', 260),
    sourceReportLookup('success', 280),
  ]), SOURCE_REPORT_TIME);
  await page.goto('/registry-support');
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Source reliability', exact: true }).click();
  const reportPicker = page.locator('.report-picker');
  const reportInput = reportPicker.locator('input[type="file"]');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await reportInput.focus();
    await expect(reportInput).toBeFocused();
    await expect(reportPicker).toHaveCSS('outline-style', 'solid');
    await expect(reportPicker).toHaveCSS('outline-width', '2px');
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await reportInput.setInputFiles({
    name: 'source-report.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(report)),
  });
  const overlap = page.getByRole('status').filter({ hasText: /overlap is unknown/u });
  await expect(overlap).toHaveCount(0);

  const rdap = page.locator('.source-card').filter({ has: page.getByRole('heading', { name: 'RDAP', exact: true }) });
  await expect(rdap.locator('dl > div').filter({ hasText: 'Failure' })).toContainText('17%');
  await expect(rdap.locator('dl > div').filter({ hasText: 'p95 duration' })).toContainText('900 ms');
  await expect(page.locator('.rate-strip')).toHaveCount(0);

  const merged = buildSourceReliabilityReport(JSON.stringify([
    report,
    { ...report, generatedAt: '2026-08-06T10:00:00.000Z' },
  ]), '2026-08-07T10:00:00.000Z');
  await reportInput.setInputFiles({
    name: 'merged-source-report.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(merged)),
  });
  await expect(overlap).toBeVisible();

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(rdap).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('a delayed source-report read cannot replace a newer file selection', { tag: '@timing-sensitive' }, async ({ page }) => {
  const report = buildSourceReliabilityReport(
    JSON.stringify([sourceReportLookup('success', 200)]),
    SOURCE_REPORT_TIME,
  );
  const content = JSON.stringify(report);
  await page.goto('/registry-support');
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Source reliability', exact: true }).click();
  const dashboard = page.locator('.reliability-section');
  const reportInput = dashboard.locator('input[type="file"]');
  await page.evaluate(() => {
    const state = window as typeof window & {
      __resolveSlowSourceReport?: (value: string) => void;
      __slowSourceReportReleased?: boolean;
    };
    const originalText = File.prototype.text;
    File.prototype.text = function text() {
      if (this.name !== 'slow-source-report.json') return originalText.call(this);
      return new Promise<string>((resolve) => {
        state.__resolveSlowSourceReport = (value) => {
          resolve(value);
          queueMicrotask(() => { state.__slowSourceReportReleased = true; });
        };
      });
    };
  });

  await reportInput.setInputFiles({ name: 'slow-source-report.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  await reportInput.setInputFiles({ name: 'latest-source-report.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  await expect(dashboard.locator('.report-file')).toContainText('latest-source-report.json');
  await page.evaluate((value) => {
    const state = window as typeof window & { __resolveSlowSourceReport?: (text: string) => void };
    state.__resolveSlowSourceReport?.(value);
  }, content);
  await expect.poll(() => page.evaluate(() => (
    window as typeof window & { __slowSourceReportReleased?: boolean }
  ).__slowSourceReportReleased)).toBe(true);
  await expect(dashboard.locator('.report-file')).toContainText('latest-source-report.json');
});

test('profile details preserve provenance and safe external-link behavior', async ({ page }) => {
  await page.goto('/registry-support');
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Catalogue', exact: true }).click();
  await page.getByLabel('Suffix or capability').fill('uk');
  await page.getByText('Review UK profile').click();

  const row = page.locator('.catalogue-section tbody tr');
  await expect(row).toContainText('Profile ID');
  await expect(row).toContainText('fixture coverage does not prove current reachability');
  const links = row.locator('a[target="_blank"]');
  await expect(links).toHaveCount(4);
  await expect(page.getByRole('note', { name: 'Current task' })).toContainText('Registry support');
  await expect(row.getByRole('link', { name: /WHOIS Basic Instructions/u })).toBeVisible();
  await expect(row.getByRole('link', { name: /WHOIS Detailed Instructions/u })).toBeVisible();
  expect(new Set(await links.allTextContents()).size).toBe(4);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
    await expect(link).toHaveAttribute('rel', /\bnoreferrer\b/);
  }
});

test('the local inspector explains explicit and generic suffix support without a request', async ({ page }) => {
  const unexpectedApiRequests: string[] = [];
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) unexpectedApiRequests.push(pathname);
  });
  await page.goto('/registry-support');

  const input = page.getByRole('searchbox', { name: 'Domain or suffix', exact: true });
  await page.setViewportSize({ width: 320, height: 780 });
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Inspect', exact: true }).click();
  await expect(input).toBeVisible();
  await expect(input).toBeInViewport({ ratio: 1 });
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1280, height: 780 });
  const inspectButton = page.getByRole('button', { name: 'Inspect support' });
  await expect(inspectButton).toBeEnabled();
  await input.fill('.com');
  await inspectButton.click();
  const result = page.locator('.inspection-card');
  await expect(result).toContainText('Generic fallback');
  await expect(result).toContainText('.com');
  await expect(result).toContainText('Discovery only');
  await expect(result).toContainText('IANA bootstrap discovery');

  await input.fill('.hr');
  await inspectButton.click();
  await expect(result.locator('dl > div').filter({ has: page.locator('dt', { hasText: /^Parser$/u }) }).locator('dd')).toHaveText('ICANN Style Colon');
  await page.getByRole('link', { name: 'Show in catalogue' }).click();
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(1);
  await expect(page.locator('.catalogue-section tbody td[data-label="WHOIS behaviour"]')).toContainText('ICANN Style Colon');
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Inspect', exact: true }).click();
  await input.fill('.mil');
  await inspectButton.click();
  await expect(result).toContainText('Explicit suffix profile');
  await expect(result).toContainText('Sponsored');
  await expect(result).toContainText('No service published by IANA');

  await input.fill('.gt');
  await inspectButton.click();
  const officialLookup = result.getByRole('link', { name: /Open official registry lookup/ });
  await expect(officialLookup).toHaveAttribute('href', 'https://www.gt/sitio/');
  await expect(officialLookup).toHaveAttribute('target', '_blank');
  await expect(officialLookup).toHaveAttribute('rel', /\bnoreferrer\b/);
  await expect(result).toContainText('The inspected domain is not appended to the link');

  await input.fill('portal.example.uk');
  await inspectButton.click();
  await expect(result).toContainText('Explicit suffix profile');
  await expect(result).toContainText('.uk');
  await expect(page.getByRole('status').filter({ hasText: 'Inspected .uk' })).toHaveText(/^Inspected \.uk: .+\.$/u);
  await page.getByRole('link', { name: 'Show in catalogue' }).click();
  await expect(page).toHaveURL(/#registry-catalogue$/u);
  await expect(page.getByLabel('Suffix or capability')).toHaveValue('.uk');
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(1);
  await expect(page.locator('.catalogue-section tbody tr')).toContainText('.uk');
  await expect(page.getByText('1 refinement active')).toBeVisible();
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Inspect', exact: true }).click();
  await input.fill('https://example.invalid/path');
  await inspectButton.click();
  await expect(page.getByRole('heading', { name: 'Unsupported input format' })).toBeVisible();
  const outcome = page.getByRole('status').filter({ hasText: 'Unsupported input format.' });
  await expect(outcome).toHaveText('Unsupported input format.');
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.locator('.inspection-output')).toHaveCount(0);
  await expect(outcome).toHaveCount(0);
  await expect(input).toHaveValue('');
  expect(unexpectedApiRequests).toEqual([]);
});

test('the lookup matrix makes profile and target differences explicit without network work', async ({ page }) => {
  const unexpectedApiRequests: string[] = [];
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) unexpectedApiRequests.push(pathname);
  });
  await page.goto('/registry-support');
  await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: 'Collection matrix', exact: true }).click();

  const matrix = page.getByRole('region', { name: 'Field-level collection matrix' });
  await expect(matrix.getByText('Matrix v1')).toBeVisible();
  await expect(matrix.locator('tbody tr')).toHaveCount(lookupCapabilityRows('all').length);
  await expect(matrix.getByText('Page identity, forms and fingerprints')).toBeVisible();
  await expect(matrix.getByText('Static evidence only; referenced resources are not fetched and JavaScript is not executed.')).toBeVisible();

  await matrix.getByLabel('IP address').check();
  await expect(matrix.locator('tbody tr')).toHaveCount(lookupCapabilityRows('ip').length);
  await expect(matrix.getByText('IP network registration')).toBeVisible();
  await expect(matrix.getByText('Page identity, forms and fingerprints')).toHaveCount(0);

  await matrix.getByLabel('ASN').check();
  await expect(matrix.locator('tbody tr')).toHaveCount(lookupCapabilityRows('asn').length);
  await expect(matrix.getByText('ASN registration and lifecycle')).toBeVisible();
  expect(unexpectedApiRequests).toEqual([]);
});

test('the inspector resolves an explicit IDN suffix and remains mobile-safe', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/registry-support');
  await page.getByRole('searchbox', { name: 'Domain or suffix', exact: true }).fill('example.சிங்கப்பூர்');
  await page.getByRole('button', { name: 'Inspect support' }).click();

  await expect(page.locator('.inspection-card')).toContainText('.xn--clchc0ea0b2g2a9gcd');
  await expect(page.locator('.inspection-card')).toContainText('Explicit suffix profile');
  await expectNoHorizontalOverflow(page);
});

test('the registry-support reference remains readable without horizontal overflow on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/registry-support');

  const consoleNavigation = page.locator('#console-navigation');
  const interpretation = page.locator('main .interpretation');
  await expect(consoleNavigation).toHaveCSS('position', 'fixed');
  await expect(interpretation).toHaveCSS('position', 'static');
  await page.getByRole('button', { name: /^(?:Open navigation|More destinations)$/u }).click();
  const close = page.getByRole('button', { name: 'Close navigation', exact: true });
  await expect(close).toHaveAttribute('aria-expanded', 'true');
  await expect(consoleNavigation).toHaveCSS('transform', 'none');
  await expect(page.getByRole('navigation', { name: 'Reference' }).getByRole('link', { name: 'Registry support' })).toBeVisible();
  await expect(interpretation).toHaveCSS('position', 'static');
  await expect(interpretation).toHaveCSS('transform', 'none');
  await close.click();
  await expect(page.getByRole('button', { name: /^(?:Open navigation|More destinations)$/u })).toHaveAttribute('aria-expanded', 'false');

  await expect(page.locator('#support-inspection')).toBeVisible();
  const tasks = page.getByRole('navigation', { name: 'Registry support tasks' });
  const initialTop = await tasks.evaluate(nav => nav.getBoundingClientRect().top);
  const titlePositions: number[] = [];
  for (const [section, heading] of [
    ['Collection matrix', 'Field-level collection matrix'],
    ['Source reliability', 'Source reliability review'],
    ['Catalogue', 'Implemented registry profiles'],
  ] as const) {
    await tasks.getByRole('link', { name: section }).click();
    const title = page.getByRole('heading', { name: heading, exact: true });
    await expect(title).toBeVisible();
    expect((await title.boundingBox())?.width).toBeGreaterThan(200);
    expect(await tasks.evaluate(nav => nav.getBoundingClientRect().top)).toBeCloseTo(initialTop, 0);
    titlePositions.push(await title.evaluate(node => node.getBoundingClientRect().top));
    if (section !== 'Source reliability') {
      const pager = page.getByRole('navigation', { name: /pages, top$/ }).filter({ visible: true });
      await expect(pager).toBeVisible();
      const next = pager.getByRole('button', { name: 'Next', exact: true });
      const firstRow = page.locator('tbody tr:visible').first();
      const bounds = await next.boundingBox();
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect((await firstRow.boundingBox())!.y - bounds!.y - bounds!.height).toBeGreaterThanOrEqual(8);
    }
    await expectNoHorizontalOverflow(page);
  }
  expect(Math.max(...titlePositions) - Math.min(...titlePositions)).toBeLessThan(1);
  await expect(page.getByRole('heading', { name: 'Generic TLD RDAP snapshot' })).toBeVisible();

  await expect(page.getByLabel('Suffix or capability')).toBeVisible();
  await expect(page.locator('#coverage-filter')).toBeVisible();
  await expect(page.locator('#service-filter')).toBeVisible();
  await page.getByLabel('Suffix or capability').fill('vn');
  await expect(page.locator('.catalogue-section tbody tr')).toHaveCount(1);
  await expect(page.getByText('1 refinement active')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset view' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('registry reference tables reflow before laptop content columns need to scroll', async ({ page }) => {
  for (const width of [1024, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/registry-support');
    for (const [section, selector] of [
      ['Catalogue', '.catalogue-section .table-wrap'],
      ['Collection matrix', '.capability-table-wrap'],
    ] as const) {
      await page.getByRole('navigation', { name: 'Registry support tasks' }).getByRole('link', { name: section }).click();
      const frame = page.locator(selector);
      await expect(frame).toBeVisible();
      expect(await frame.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await expectNoHorizontalOverflow(page);
    }
  }
});
