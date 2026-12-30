import { expect, test } from './fixtures';
import { openBulkOutput, readBrowserLocalCollection, useTheme } from './helpers';

test.use({ allowExpectedLookup429Noise: true });

function disabledCapabilityReport(features: string[]) {
  return {
    version: 1,
    runtime: 'express',
    authoritative: true,
    features: features.map((id) => ({
      id,
      status: 'disabled',
      execution: 'hosted',
      scanModes: id === 'lookup' ? ['fast', 'deep'] : [],
      reason: `${id.replaceAll('_', ' ')} is disabled by deployment policy.`,
    })),
    limitations: [],
  };
}

async function mockCapabilities(page: import('@playwright/test').Page, features: string[]) {
  await page.route('**/api/capabilities', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(disabledCapabilityReport(features)),
  }));
}

test('a concurrency circuit response degrades Lookup with a retryable message', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 429,
    contentType: 'application/json',
    headers: { 'Retry-After': '1' },
    body: JSON.stringify({
      error: 'This session already has the maximum number of network operations in progress. Please retry shortly.',
      errorCode: 'NETWORK_CONCURRENCY_LIMITED',
      operationClass: 'registry_deep',
      limitScope: 'session',
    }),
  }));

  await page.goto('/lookup');
  await page.getByLabel('Domain, IP address, ASN, or domain list').fill('example.invalid');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.getByRole('alert')).toHaveText(/maximum number of network operations.*retry shortly/i);
  await expect(page.getByRole('button', { name: 'Run lookup' })).toBeEnabled();
});

test('the capability endpoint reports honest in-memory concurrency scope', async ({ request }) => {
  const response = await request.get('/api/capabilities');
  expect(response.ok()).toBe(true);
  expect(response.headers()['cache-control']).toBe('no-store');
  const body = await response.json();
  expect(body.controls).toEqual({
    concurrency: {
      mode: 'in_memory',
      scope: 'process',
      distributed: false,
      classes: expect.arrayContaining([
        expect.objectContaining({ id: 'registry_light', sessionLimit: 12, runtimeLimit: 36 }),
        expect.objectContaining({ id: 'registry_deep', sessionLimit: 4, runtimeLimit: 12 }),
      ]),
      usage: {
        mode: 'disabled',
        modelVersion: 1,
        windowModel: 'utc_epoch_fixed',
        dailyLimit: null,
        thirtyDayLimit: null,
        features: [],
      },
    },
  });
});

test('a disabled Lookup capability prevents single and Bulk submissions', async ({ page }) => {
  const lookupRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/lookup') lookupRequests.push(request.url());
  });
  await mockCapabilities(page, ['lookup']);
  await page.goto('/lookup');
  const query = page.getByLabel('Domain, IP address, ASN, or domain list');
  await query.fill('example.invalid');
  await expect(page.getByRole('note').filter({ hasText: /^lookup is disabled by deployment policy\.$/u })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run lookup' })).toBeDisabled();
  await query.press('Control+Enter');
  await query.press('Meta+Enter');

  await page.goto('/bulk');
  await page.getByLabel('Domains').fill('example.invalid');
  await expect(page.getByRole('button', { name: 'Scan 1 domain' })).toBeDisabled();
  expect(lookupRequests).toEqual([]);
});

test('disabled certificate and website capabilities degrade their own controls only', async ({ page }) => {
  await useTheme(page, 'dark');
  await mockCapabilities(page, ['certificate_transparency', 'website_probe']);
  await page.goto('/discover');
  await page.getByRole('tab', { name: 'Certificates' }).click();
  await expect(page.getByRole('button', { name: 'Search certificates' })).toBeDisabled();
  await expect(page.getByRole('note').filter({ hasText: /^certificate transparency is disabled by deployment policy\.$/u })).toBeVisible();

  await page.goto('/brands');
  const newProfileButton = page.getByRole('button', { name: 'New profile' });
  await newProfileButton.click();
  await page.getByRole('textbox', { name: 'Brand name', exact: true }).fill('Fixture Profile');
  await page.getByRole('textbox', { name: 'Official domains', exact: true }).fill('example.test');
  await page.getByText('Official-site identity', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Capture official-site baseline' })).toBeDisabled();
  await expect(page.getByRole('form', { name: 'Brand Profile', exact: true }).getByRole('note').filter({ hasText: /^website probe is disabled by deployment policy\.$/u })).toBeVisible();
  const saveProfileButton = page.getByRole('button', { name: 'Save profile' });
  await expect(saveProfileButton).toBeEnabled();
});

test('a disabled registry nameserver-search capability leaves local discovery available', async ({ page }) => {
  await mockCapabilities(page, ['rdap_nameserver_search']);
  await page.goto('/discover');
  await page.getByRole('tab', { name: 'Nameservers' }).click();
  await expect(page.getByRole('button', { name: 'Search registry' })).toBeDisabled();
  await expect(page.getByRole('note').filter({ hasText: /^rdap nameserver search is disabled by deployment policy\.$/u })).toBeVisible();

  await page.getByRole('tab', { name: 'Lookalikes' }).click();
  await expect(page.getByRole('button', { name: 'Generate candidates' })).toBeEnabled();
});

test('an incomplete deep scan is stored conservatively so skipped probes cannot erase prior evidence', async ({ page }) => {
  await mockCapabilities(page, ['dns_intelligence', 'website_probe', 'tls_intelligence']);
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      availability: {
        applicable: true,
        domain: 'example.invalid',
        state: 'registered',
        confidence: 'high',
        deepScanComplete: false,
        activityStatus: 'unknown',
        websiteProbeStatus: 'skipped',
        dns: { status: 'skipped', records: {}, hasMx: null, hasSpf: null, hasDmarc: null },
        tls: { status: 'skipped', source: 'tls', complete: false, certificate: null },
      },
      diagnostics: {
        version: 7,
        rdap: { status: 'success' },
        whois: { status: 'complete' },
        availability: { status: 'complete', resultState: 'registered' },
      },
    }),
  }));

  await page.goto('/bulk');
  await page.getByLabel('Domains').fill('example.invalid');
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await page.getByRole('button', { name: 'Scan 1 domain' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Completed 1 of 1 lookups\.$/u })).toBeVisible();
  await openBulkOutput(page);
  await page.getByLabel('Watchlist name').fill('Policy-safe baseline');
  await page.getByRole('button', { name: 'Save to Monitor' }).click();
  await page.getByRole('region', { name: 'Review Monitor membership' }).getByRole('button', { name: 'Confirm snapshot replacement', exact: true }).click();

  const storedDepth = (await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).records[0]?.value?.results?.[0]?.scanDepth;
  expect(storedDepth).toBe('fast');
});
