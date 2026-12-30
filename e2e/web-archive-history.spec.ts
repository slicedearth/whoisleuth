import type { Page } from '@playwright/test';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { ALLOWED_ORIGIN, expect, test } from './fixtures';
import { expandLookupFamilies, expectNoHorizontalOverflow, useTheme } from './helpers';
import { sectionedLookupFixture } from './lookup-design-fixtures';
import { collectWebArchiveHistory } from '../lib/web-archive-history.mts';

const DOMAIN = 'archive-review.example';

async function openArchivePanel(page: Page) {
  await page.locator('#query').fill(DOMAIN);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  const panel = page.locator('details.web-archive-history');
  await expect(panel).toHaveCount(1);
  await panel.locator(':scope > summary').click();
  return panel;
}

async function enableArchiveCapability(page: Page) {
  // The real server keeps this feature off by default; enable only its capability entry here.
  await page.route(`${ALLOWED_ORIGIN}/api/capabilities`, async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    const report = await response.json() as { features: Array<{ id: string; status: string; reason?: string }> };
    expect(report.features.find(feature => feature.id === 'web_archive_history')?.status).toBe('disabled');
    report.features = report.features.map(feature => {
      if (feature.id !== 'web_archive_history') return feature;
      const { reason: _reason, ...enabled } = feature;
      return { ...enabled, status: 'supported' };
    });
    await route.fulfill({ response, json: report });
  });
}

test('web archive history stays unavailable until the deployment opts in', async ({ page }) => {
  await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture(DOMAIN) }));
  let requests = 0;
  await page.route('**/api/web-archive-history?*', route => { requests++; return route.abort(); });
  await page.goto('/lookup');
  const panel = await openArchivePanel(page);
  await expect(panel.getByText('Web archive history is not enabled for this deployment.', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Read archive history', exact: true })).toBeDisabled();
  expect(requests).toBe(0);
});

test('registration history explains an imprecise date without implying a date was selected', async ({ page }, testInfo) => {
  const fixture = sectionedLookupFixture(DOMAIN);
  await page.route('**/api/lookup?*', route => route.fulfill({ json: {
    ...fixture,
    availability: { ...fixture.availability, createdDateIso: null },
    whois: { ...fixture.whois, parsed: { createdDate: 'Before Aug-1996' } },
  } }));
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/lookup');
  await page.locator('#query').fill(DOMAIN);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  const history = page.getByRole('region', { name: 'Registration history' });
  const creation = history.locator('[data-fact="created"] dd');
  await expect(creation.getByText(/Before Aug-1996.*not a usable date/u)).toBeVisible();
  await expect(creation.locator('time')).toHaveCount(0);
  if (captureVisualEvidenceEnabled()) await history.screenshot({ path: testInfo.outputPath('registration-history-390.png') });
});

test('registration history presents an unused WHOIS instant in UTC and retains its reported value', async ({ page }) => {
  const fixture = sectionedLookupFixture(DOMAIN);
  const reported = '2019-12-31T19:30:00.000Z';
  await page.route('**/api/lookup?*', route => route.fulfill({ json: {
    ...fixture, whois: { ...fixture.whois, parsed: { domain: DOMAIN, createdDate: reported } },
  } }));
  await page.goto('/lookup');
  await page.locator('#query').fill(DOMAIN);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  const unused = page.getByRole('region', { name: 'Registration history' }).locator('[data-fact="created"] small').filter({ hasText: 'WHOIS reported' });
  await expect(unused).toContainText('not used');
  await expect(unused.locator('time')).toHaveAttribute('datetime', reported);
  await expect(unused.locator('time')).toHaveText(/31 Dec 2019.*19:30:00 UTC/u);
});

test('web archive history shows captures and compares the earliest with the registration date', async ({ page }, testInfo) => {
  await enableArchiveCapability(page);
  let lookups = 0;
  await page.route('**/api/lookup?*', route => { lookups++; return route.fulfill({ json: sectionedLookupFixture(DOMAIN) }); });
  const report = await collectWebArchiveHistory(DOMAIN, {}, {
    now: () => '2026-10-01T00:00:00.000Z',
    fetch: async url => Response.json(new URL(url).searchParams.get('limit') === '1'
      ? [['timestamp', 'statuscode'], ['20120304050607', '200']]
      : [['timestamp', 'statuscode'], ['20260901000000', '-']]),
  });
  let requests = 0;
  await page.route('**/api/web-archive-history?*', async route => {
    requests++;
    expect(new URL(route.request().url()).searchParams.get('q')).toBe(DOMAIN);
    await route.fulfill({ json: report });
  });
  await page.goto('/lookup');
  const panel = await openArchivePanel(page);
  // Registration history names the creation date used for comparison and its source.
  const history = page.getByRole('region', { name: 'Registration history' });
  await expect(history.locator('[data-fact="created"] dd')).toContainText(/2020.* · Registry RDAP/u);
  await expect(history.locator('[data-fact="certificate-logs"]')).toContainText('Not read yet');
  await expect(panel).toContainText('The archive receives the domain in two requests. WHOISleuth does not save the result; the archive’s own policies apply to the requests.');
  expect(requests).toBe(0);
  await panel.getByRole('button', { name: 'Read archive history', exact: true }).click();

  const captures = panel.getByRole('region', { name: 'Web archive captures' });
  await expect(captures.locator('[data-query="earliest"] dd')).toContainText('2012');
  await expect(captures.locator('[data-query="earliest"] dd')).toContainText('Archive recorded HTTP 200');
  await expect(captures.locator('[data-query="earliest"]').getByRole('link', { name: 'Browse archive at this time' }))
    .toHaveAttribute('href', `https://web.archive.org/web/20120304050607/${DOMAIN}/`);
  await expect(captures.locator('[data-query="latest"] dd')).toContainText('No HTTP status recorded');
  // The fixture registration was created on 2 January 2020, years after the earliest capture.
  const comparison = history.getByRole('region', { name: 'Registration comparison' });
  await expect(comparison).toHaveAttribute('data-state', 'earlier_observation');
  await expect(comparison).toContainText('Observed before the current registration');
  await expect(comparison).toContainText(/Earliest web archive capture is \d+ days before the current registration/u);
  await expect(comparison).toContainText('does not identify a previous or current owner');
  await expect(panel.getByRole('status').filter({ hasText: 'Web archive history finished' })).toHaveText(/^Web archive history finished: earliest .+, latest .+\.$/u);
  expect(requests).toBe(1);
  expect(lookups).toBe(1);

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`web-archive-${width}-${theme}.png`) });
    }
  }
});

test('certificate history is read only on request and combined with the registration date', async ({ page }) => {
  await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture(DOMAIN) }));
  const queries: string[] = [];
  await page.route('**/api/ct-search?*', async route => {
    queries.push(new URL(route.request().url()).searchParams.get('q') ?? '');
    await route.fulfill({ json: { keyword: DOMAIN, certCount: 3, truncated: false, certificateGroups: [], certificateGroupsTruncated: false, matches: [
      // The fixture registration was created on 2 January 2020.
      { domain: DOMAIN, hostnames: [DOMAIN, `www.${DOMAIN}`], firstObservedAt: '2017-05-01T00:00:00.000Z', lastObservedAt: '2026-06-01T00:00:00.000Z', certificateCount: 2 },
      { domain: 'unrelated.example', hostnames: ['unrelated.example'], firstObservedAt: '2010-01-01T00:00:00.000Z', lastObservedAt: '2011-01-01T00:00:00.000Z', certificateCount: 1 },
    ] } });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill(DOMAIN);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  const history = page.getByRole('region', { name: 'Registration history' });
  const logs = history.locator('[data-fact="certificate-logs"]');
  await expect(logs).toContainText(`Sends ${DOMAIN} to the certificate-search service in one request`);
  expect(queries).toEqual([]);
  await logs.getByRole('button', { name: 'Read certificate history', exact: true }).click();
  await expect(logs).toContainText('Earliest logged');
  await expect(logs).toContainText('2 certificate observations');
  expect(queries).toEqual([DOMAIN]);
  const comparison = history.getByRole('region', { name: 'Registration comparison' });
  await expect(comparison).toHaveAttribute('data-state', 'earlier_observation');
  await expect(comparison).toContainText(/Earliest logged certificate is \d+ days before the current registration/u);
  await expect(history).not.toContainText('unrelated.example');
});

test('certificate validity starts are shown as context and cannot establish an earlier registration', async ({ page }) => {
  await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture(DOMAIN) }));
  await page.route('**/api/ct-search?*', route => route.fulfill({ json: { keyword: DOMAIN, certCount: 1, truncated: false, certificateGroups: [], certificateGroupsTruncated: false, matches: [
    // No log time was published, so only a validity start dates the certificate.
    { domain: DOMAIN, hostnames: [DOMAIN], firstObservedAt: null, lastObservedAt: null, certificateCount: 1,
      firstValidFrom: '2018-03-01T00:00:00.000Z', lastValidFrom: '2018-03-01T00:00:00.000Z' },
  ] } }));
  await page.goto('/lookup');
  await page.locator('#query').fill(DOMAIN);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expandLookupFamilies(page);
  const history = page.getByRole('region', { name: 'Registration history' });
  const logs = history.locator('[data-fact="certificate-logs"]');
  await logs.getByRole('button', { name: 'Read certificate history', exact: true }).click();
  await expect(logs).toContainText('Logged; log times not reported');
  await expect(logs).toContainText('Certificates without a published log time became valid from');
  await expect(logs).not.toContainText('Earliest logged');
  const comparison = history.getByRole('region', { name: 'Registration comparison' });
  // The earlier validity start is reported as context but does not decide the state.
  await expect(comparison).toHaveAttribute('data-state', 'not_comparable');
  await expect(comparison).toContainText(/Earliest certificate validity start is \d+ days before the current registration was created \(.+\); context only\./u);
  await expect(comparison).toContainText('Certificate validity starts are context only.');
});
