import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import { boundingBox, currentBrandProfileBrowserStore, currentBulkSessionBrowserStore, expectNoHorizontalOverflow, expectNoHorizontalScrollContainers, migrateLegacyBrowserData, openBulkFilters, openBulkOutput, openBulkWorkspaceTools, pseudoContent, readBrowserLocalCollection, runBulkScan, selectBulkResultView, useTheme } from './helpers';
import { TLS_RELATIONSHIP_PROFILE_VERSION } from '../packages/comparison/relationship-evidence.mts';
import { RISK_MODEL_VERSION } from '../lib/risk-scoring.mts';
import { captureDownloads, invalidDomains } from './bulk-analysis-fixtures';

// Bulk responsive presentation, identifier and relationship-evidence coverage.

test.use({ allowExpectedBulkLookup400Noise: true });

test.beforeEach(async ({ page }) => {
  await page.goto('/bulk');
  // A storage fixture may replace this document immediately. Let the console
  // finish mounting first so navigation cannot interrupt route styles.
  await expect(page.getByRole('heading', { name: 'Bulk', level: 1, exact: true })).toBeVisible();
});

test('collapsed filters keep the meaning of each missing value and remove only the selected filter', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 860 });
  const domains = ['one.example', 'two.example'];
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q');
    expect(domains).toContain(domain);
    return route.fulfill({ json: {
      availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } });
  });
  await runBulkScan(page, domains);
  await selectBulkResultView(page, 'List');
  await openBulkFilters(page);
  await page.getByRole('combobox', { name: 'Registration age', exact: true }).selectOption('unknown');
  await page.getByRole('combobox', { name: 'Mail posture', exact: true }).selectOption('unknown');
  await page.getByRole('button', { name: 'Password field', exact: true }).click();
  await page.locator('#result-filters-toggle').click();
  const active = page.getByRole('group', { name: 'Active result filters' });
  const age = active.getByRole('button', { name: 'Remove filter: Registration age: Not observed' });
  const mail = active.getByRole('button', { name: 'Remove filter: Mail: Incomplete evidence' });
  await expect(age).toBeVisible();
  await expect(mail).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await active.getByRole('button', { name: 'Remove filter: Password field' }).click();
  await expect(age).toBeFocused();
  await age.press('Enter');
  await expect(mail).toBeFocused();
  await expect(age).toHaveCount(0);
  await mail.press('Enter');
  await expect(page.locator('#bulk-results-title')).toBeFocused();
});

test('a reviewed rescan shows a changed registration and explains only the retained row', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 860 });
  const unavailable = 'unavailablewithalongnamethatneedstowraponanarrowdisplay.example';
  const domains = ['released.example', unavailable];
  let rescan = false;
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q');
    if (rescan && domain === domains[1]) return route.fulfill({ status: 400, json: { error: 'Invalid query' } });
    return route.fulfill({ json: {
      availability: { applicable: true, domain, state: rescan ? 'available' : 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: rescan ? 'not_found' : 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } });
  });
  await runBulkScan(page, domains);
  await selectBulkResultView(page, 'List');
  const released = page.locator('.results-table tbody tr[id]').filter({ hasText: 'released.example' });
  await expect(released).toContainText(/registered/i);
  await openBulkFilters(page);
  await page.getByRole('button', { name: 'Select matched' }).click();
  const selection = page.getByRole('region', { name: '2 selected in the filtered set' });
  await page.getByRole('button', { name: '2 selected · Selection actions', exact: true }).press('Enter');
  await expect(selection).toBeFocused();
  await expect(selection.getByRole('button', { name: 'Export selected CSV' })).toBeVisible();
  rescan = true;
  page.once('dialog', dialog => dialog.accept());
  await selection.getByRole('button', { name: 'Deep rescan selected' }).click();
  const summary = page.locator('summary').filter({ hasText: 'Why results were kept (1)' });
  await summary.press('Enter');
  const details = page.locator('details').filter({ has: summary });
  await expect(details.locator('li')).toHaveCount(1);
  await expect(details.locator('li')).toContainText(`${unavailable}: The retry failed`);
  await expect(released).toContainText(/\bavailable\b/i);
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 840 });
    await useTheme(page, theme);
    await expect(details.locator('li')).toBeVisible();
    expect((await boundingBox(summary)).height).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await details.screenshot({ path: testInfo.outputPath(`bulk-retry-${width}-${theme}.png`) });
  }
  rescan = false;
  await runBulkScan(page, ['another.example']);
  await expect(summary).toHaveCount(0);
});

test('retries only the confirmed Fast rows and rejects an oversized Deep selection before confirmation', async ({ page }) => {
  const targets = Array.from({ length: 201 }, (_, i) => `retry${i}.example`);
  const requested: string[] = [];
  await page.route('**/api/lookup?*', route => {
    requested.push(new URL(route.request().url()).searchParams.get('q')!);
    return route.fulfill({ status: 400, json: { error: 'Invalid query' } });
  });
  await runBulkScan(page, targets, { failed: targets.length });
  await openBulkOutput(page);
  requested.length = 0;
  const prompts: string[] = [];
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.accept(); });
  await page.getByRole('button', { name: 'Retry errors' }).click();
  await expect(page.locator('.status')).toContainText('Attempted 200 of 200', { timeout: 20_000 });
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('200');
  expect(requested).toHaveLength(200);
  expect(new Set(requested)).toEqual(new Set(targets.slice(0, 200)));
  await openBulkFilters(page);
  await page.getByRole('button', { name: 'Select matched' }).click();
  await page.getByRole('button', { name: 'Deep rescan selected' }).click();
  await expect(page.locator('.status')).toContainText('50');
  expect(prompts).toHaveLength(1);
  expect(requested).toHaveLength(200);
  await page.getByRole('button', { name: 'Edit inputs' }).click();
  await expect(page.getByRole('radio', { name: 'Fast', exact: true })).toBeChecked();
});

test('dense Bulk relationships keep the shared node visible and disclose omitted edges', async ({ page }) => {
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json: {
      availability: { applicable: true, domain, state: 'registered', confidence: 'high', nameservers: ['ns1.group.example'] },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } });
  });
  await runBulkScan(page, Array.from({ length: 50 }, (_, index) => `d${index}.example`));
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Relationships\b/u }).click();
  const map = page.getByRole('group', { name: 'Map summary' });
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(map).toBeVisible();
    await expect(map).toContainText('47 links');
    await expect(map).toContainText('Partial visual');
    await expectNoHorizontalOverflow(page);
  }
});

test('non-public DNS matches stay disclosed when no public relationship group exists', async ({ page }, testInfo) => {
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests += 1;
    const domain = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain, state: 'registered', confidence: 'high',
        dns: { records: { a: ['127.0.0.1'], aaaa: [] } } },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await runBulkScan(page, ['one.example', 'two.example']);
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Relationships\b/u }).click();
  const section = page.getByRole('region', { name: '0 observed relationships', exact: true });
  await expect(section).toBeVisible();
  await expect(section).toContainText('2 non-public address observations were excluded');
  await expect(section.locator('article')).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Preview retention' })).toHaveCount(0);
  expect(requests).toBe(2);
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 800 });
    await useTheme(page, theme);
    await expect(section).toBeVisible();
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await section.screenshot({ path: testInfo.outputPath(`address-scope-${width}-${theme}.png`) });
  }
});

test('partial contributing TLS stays qualified through saved Bulk restore and explicit relationship retention', async ({ page }, testInfo) => {
  await useTheme(page, 'system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/bulk');
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    requests.push(domain);
    const partial = domain === 'second-source.example';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      observedAt: '2026-08-01T03:00:00.000Z',
      availability: { applicable: true, domain, state: 'registered', confidence: 'high',
        tls: { version: 1, profileVersion: TLS_RELATIONSHIP_PROFILE_VERSION, source: 'tls',
          status: partial ? 'partial' : 'success', complete: !partial, truncated: false,
          observedAt: partial ? '2026-08-01T02:00:00.000Z' : '2026-08-01T01:00:00.000Z',
          certificate: { fingerprintSha256: 'd'.repeat(64) } },
      },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await runBulkScan(page, ['first-source.example', 'second-source.example']);
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Source-qualified review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Source-qualified review.' })).toBeVisible();
  await page.reload();
  await openBulkWorkspaceTools(page);
  await page.locator('.bulk-sessions article', { hasText: 'Source-qualified review' }).getByRole('button', { name: 'Load' }).click();
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Relationships\b/u }).click();
  const section = page.getByRole('region', { name: '1 observed relationship', exact: true });
  await section.getByRole('button', { name: 'Preview retention' }).click();
  const preview = section.getByRole('dialog', { name: 'Retain this relationship observation?' });
  await expect(preview).toBeFocused();
  await expect(preview).toContainText('partial · not truncated');
  await preview.getByText('Contributing observations (2)', { exact: true }).click();
  const sources = preview.locator('.relationship-sources li');
  await expect(sources).toHaveCount(2);
  await expect(sources.filter({ hasText: 'second-source.example' })).toContainText('tls · partial');
  await expect(sources.filter({ hasText: 'first-source.example' })).toContainText('Complete source');
  for (const { width, height, theme } of [
    { width: 1280, height: 720, theme: 'dark' as const },
    { width: 1024, height: 768, theme: 'light' as const },
    { width: 390, height: 844, theme: 'dark' as const },
    { width: 320, height: 700, theme: 'light' as const },
  ]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expectNoHorizontalOverflow(page);
    await preview.scrollIntoViewIfNeeded();
    if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`relationship-preview-${width}-${theme}.png`) }); }
  }
  await preview.getByRole('button', { name: 'Retain reviewed observation' }).click();
  await expect(section.getByRole('button', { name: 'Retained in Monitor' })).toBeDisabled();
  const stored = await readBrowserLocalCollection(page, 'relationship_observations', { minimumRecords: 1 });
  expect(stored.records[0]?.value).toMatchObject({
    complete: false, truncated: false, observedAt: '2026-08-01T02:00:00.000Z',
    sourceEvidence: [
      { domain: 'first-source.example', source: 'tls', status: 'success', observedAt: '2026-08-01T01:00:00.000Z', complete: true },
      { domain: 'second-source.example', source: 'tls', status: 'partial', observedAt: '2026-08-01T02:00:00.000Z', complete: false },
    ],
  });
  await page.goto('/monitor?view=relationships');
  const retained = page.getByRole('region', { name: 'Retained relationship observations' });
  await expect(retained).toContainText('Partial input');
  await retained.getByText('Contributing observations (2)', { exact: true }).click();
  await expect(retained.locator('.relationship-sources li').filter({ hasText: 'second-source.example' })).toContainText('tls · partial');
  await expectNoHorizontalOverflow(page);
  await retained.scrollIntoViewIfNeeded();
  if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath('retained-sources-mobile-light.png') }); }
  expect(requests).toEqual(['first-source.example', 'second-source.example']);
});

test('long domains retain a readable table column and wrap safely in mobile cards', async ({ page }) => {
  const domain = `long-${'b'.repeat(58)}`;
  await page.setViewportSize({ width: 1024, height: 844 });
  await runBulkScan(page, [domain], { failed: 1 });

  const row = page.locator('.results-table tbody tr');
  const domainValue = row.locator('td[data-label="Domain"] strong');
  const desktopDomainBox = await boundingBox(domainValue);
  const desktopRowBox = await boundingBox(row);
  expect(desktopDomainBox.width).toBeGreaterThanOrEqual(190);
  expect(desktopRowBox.height).toBeLessThan(350);
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('group', { name: 'Bulk result view' }).getByRole('button', { name: 'List', exact: true }).click();
  const mobileDomainBox = await boundingBox(domainValue);
  const mobileRowBox = await boundingBox(row);
  expect(mobileDomainBox.width).toBeGreaterThan(200);
  expect(mobileRowBox.height).toBeLessThan(360);
  await expectNoHorizontalOverflow(page);
});

test('results become labelled stacked cards at mobile width, with compact and full-width fields', async ({ page }) => {
  const domains = invalidDomains(5);
  await runBulkScan(page, domains, { failed: domains.length });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('group', { name: 'Bulk result view' }).getByRole('button', { name: 'List', exact: true }).click();
  await openBulkFilters(page);

  const thead = page.locator('.results-table thead');
  const theadBox = await boundingBox(thead);
  expect(theadBox.width).toBeLessThanOrEqual(2);
  expect(theadBox.height).toBeLessThanOrEqual(2);

  const row = page.locator('.results-table tbody tr').first();
  const rowBox = await boundingBox(row);
  const openLookup = row.getByRole('button', { name: `Open Lookup for ${domains[0]}`, exact: true });
  await expect(openLookup).toBeVisible();

  const compactLabels = ['Registration', 'Risk'];
  for (const label of compactLabels) {
    const cell = row.locator(`td[data-label="${label}"]`);
    const cellBox = await boundingBox(cell);
    expect(cellBox.width, `${label} leaves room for its neighbour`).toBeLessThan(rowBox.width);
    expect(cellBox.y).toBeCloseTo((await boundingBox(row.locator('td[data-label="Risk"]'))).y, 0);
    expect(await pseudoContent(cell, '::before')).toContain(label);
  }
  await expect(row.locator('td[data-label="Opportunity"]')).toHaveCount(0);
  await expect(page.getByLabel('Mobile result sort').locator('option[value="opportunity"]')).toHaveCount(0);
  await expect(page.getByLabel('Desktop result sort').locator('option[value="opportunity"]')).toHaveCount(0);
  await expect(page.locator('.cockpit').getByText('Opportunity', { exact: true })).toHaveCount(0);

  const collapsedLabels = ['Registrar', 'Mutation'];
  for (const label of collapsedLabels) {
    const collapsedCell = row.locator(`td[data-label="${label}"]`);
    await expect(collapsedCell).toHaveCount(1);
    await expect(collapsedCell).toBeHidden();
  }

  await row.getByRole('button', { name: `Show details for ${domains[0]}` }).click();
  const fullWidthLabels = ['Website', 'Registrar', 'Mutation'];
  for (const label of fullWidthLabels) {
    const cell = row.locator(`td[data-label="${label}"]`);
    const cellBox = await boundingBox(cell);
    expect(cellBox.width, `${label} should be full-width`).toBeGreaterThan(rowBox.width * 0.85);
    expect(await pseudoContent(cell, '::before')).toContain(label);
  }
  await expect(openLookup).toBeVisible();
  await expect(row.locator('td[data-label="Actions"]')).toHaveCount(0);
  await expect(row.locator('[data-open-lookup]')).toHaveCount(1);

  await expectNoHorizontalOverflow(page);
});

test('a 101-result scan paginates 100 then 1, and Previous/Next update the page', async ({ page }) => {
  const domains = invalidDomains(101);
  await runBulkScan(page, domains, { failed: domains.length });

  const pagination = page.getByRole('navigation', { name: 'Bulk result pages' });
  const previousButton = pagination.getByRole('button', { name: 'Previous' });
  const nextButton = pagination.getByRole('button', { name: 'Next' });

  await expect(page.locator('.results-table tbody tr')).toHaveCount(100);
  await expect(pagination).toContainText('Page 1 of 2');
  await expect(previousButton).toHaveAttribute('aria-disabled', 'true');
  await expect(nextButton).toHaveAttribute('aria-disabled', 'false');
  const first = page.locator('.results-table .mark-row').first();
  await first.check();
  const firstName = await first.getAttribute('aria-label');
  await previousButton.focus();
  await expect(previousButton).toBeFocused();
  await expect(pagination).toContainText('Page 1 of 2');

  await nextButton.press('Enter');
  await expect(nextButton).toBeFocused();
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await expect(pagination).toContainText('Page 2 of 2');
  await expect(nextButton).toHaveAttribute('aria-disabled', 'true');
  await expect(previousButton).toHaveAttribute('aria-disabled', 'false');

  await first.check();
  await expect(page.getByText('2 marked', { exact: true })).toBeVisible();
  await previousButton.press('Space');
  await expect(previousButton).toBeFocused();
  await expect(page.locator('.results-table tbody tr')).toHaveCount(100);
  await expect(first).toHaveAttribute('aria-label', firstName!);
  await expect(first).toBeChecked();
  await selectBulkResultView(page, 'Review');
  await selectBulkResultView(page, 'List');
  await expect(page.getByText('2 marked', { exact: true })).toBeVisible();
  await first.uncheck();
  await first.check();
  await page.locator('.results-table .mark-row').last().click({ modifiers: ['Shift'] });
  await expect(page.getByText('101 marked', { exact: true })).toBeVisible();
  await expect(page.getByText('Review or defer up to 100 rows at a time.')).toBeVisible();
  await expect(page.locator('.list-tools').getByRole('button', { name: 'Mark reviewed' })).toBeDisabled();
  await page.getByRole('button', { name: 'Clear marks' }).click();
  await expect(first).not.toBeChecked();
  await expect(pagination).toContainText('Page 1 of 2');

  await nextButton.click();
  await expect(pagination).toContainText('Page 2 of 2');
  await previousButton.click();
  await expect(pagination).toContainText('Page 1 of 2');

  const start = pagination.getByRole('button', { name: 'First result on this page' });
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await expectNoHorizontalOverflow(page);
    await start.press('Enter');
    const first = page.locator('.results-table tbody tr').first();
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    expect(await first.evaluate(row => {
      const box = row.getBoundingClientRect();
      return row.contains(document.elementFromPoint(box.left + 20, box.top + 20));
    })).toBe(true);
  }
});

test('IDN official-domain skeleton evidence renders, filters, and contributes once to Risk', async ({ page }) => {
  const profile = {
    id: 'idn-profile', name: 'Example Brand', officialDomains: ['sample.example'], productNames: [], tlds: ['example'],
    approvedPartnerDomains: [], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [],
    trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '',
    createdAt: '2026-07-13T00:00:00.000Z', updatedAt: '2026-07-13T00:00:00.000Z',
  };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': profile.id,
  });
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      availability: {
        applicable: true, domain: 'xn--smple-4ve.example', state: 'registered', confidence: 'high',
        nameservers: [], privacyProtected: null, activityStatus: null,
      },
      diagnostics: { version: 7, rdap: { status: 'unsupported' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }),
  }));

  await runBulkScan(page, ['xn--smple-4ve.example']);
  const row = page.locator('.results-table tbody tr[id]');
  await expect(row.getByText('Unicode: sаmple.example', { exact: true })).toBeVisible();
  await expect(row.getByText('Mixed writing scripts', { exact: true })).toBeVisible();
  await expect(row.getByText('Official-domain skeleton match', { exact: true })).toBeVisible();
  const riskCell = row.locator('td[data-label="Risk"]');
  await expect(riskCell).toContainText('Low priority');
  await expect(riskCell).toContainText(`Risk model v${RISK_MODEL_VERSION}`);
  await riskCell.getByRole('button', { name: /Risk factors/u }).click();
  const breakdown = page.getByRole('region', { name: /Risk explanation for/u });
  await expect(breakdown).toContainText('26/100');
  await expect(breakdown).toContainText(/IDN skeleton matches an official Brand Profile domain/u);

  await openBulkFilters(page);
  await page.getByRole('button', { name: 'IDN / confusable' }).click();
  await expect(row).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const priority = riskCell.getByRole('button', { name: /Low priority$/u });
    const review = row.locator('[data-label="Review"] .fact').filter({ hasText: /^Unreviewed$/u });
    await expect(review).toBeVisible();
    const [control, label] = await Promise.all([boundingBox(priority), boundingBox(review)]);
    expect(control.height).toBeGreaterThanOrEqual(44);
    expect(control.y + control.height).toBeLessThan(label.y);
    await expectNoHorizontalOverflow(page);
  }
});

test('the current Risk model exposes capped cross-family corroboration in Bulk triage', async ({ page }) => {
  const profile = {
    id: 'risk-profile', name: 'Example profile', officialDomains: ['official.example'], productNames: [], tlds: ['example'],
    approvedPartnerDomains: ['support.candidate.example'], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [],
    trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: 'a'.repeat(64), officialFaviconPHash: '', pageBaseline: null,
    createdAt: '2026-07-13T00:00:00.000Z', updatedAt: '2026-07-13T00:00:00.000Z',
  };
  const handoffToken = '0123456789abcdef0123456789abcdef';
  await page.evaluate((token) => {
    sessionStorage.setItem('whoisleuth:candidate-handoff:v2', JSON.stringify({
      version: 2,
      token,
      createdAt: '2026-07-13T00:00:00.000Z',
      source: 'typosquat',
      candidates: [{ domain: 'candidate.example', source: 'official.example', mutationTypes: ['dictionary'] }],
    }));
  }, handoffToken);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': profile.id,
  }, { destination: `/bulk?source=typosquat&handoff=${handoffToken}` });
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      observedAt: '2026-07-13T01:00:00.000Z',
      availability: {
        applicable: true, domain: 'candidate.example', state: 'registered', confidence: 'high',
        faviconHash: 'a'.repeat(64), externalAssetHosts: ['official.example'],
        phishingLanguageMatch: 'Reviewed English account-verification language', hasPasswordField: true,
      },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }),
  }));

  await runBulkScan(page, ['candidate.example']);
  const row = page.locator('.results-table tbody tr[id]');
  const riskCell = row.locator('td[data-label="Risk"]');
  await expect(riskCell).toContainText('Elevated');
  await expect(riskCell).toContainText(`Risk model v${RISK_MODEL_VERSION}`);
  await riskCell.getByRole('button', { name: /Risk factors/u }).click();
  const breakdown = page.getByRole('region', { name: /Risk explanation for/u });
  await expect(breakdown).toContainText('79/100');
  await expect(breakdown).toContainText('Profile applied to this scan');
  await expect(breakdown).toContainText(/Corroborating context across 3 independent evidence families/u);

  await openBulkFilters(page);
  await page.getByRole('button', { name: 'high risk' }).click();
  await expect(row).toBeVisible();
  await row.locator('.star').click();
  const more = row.getByRole('button', { name: /^Show details for /u });
  if (await more.isVisible()) await more.click();
  await row.getByRole('button', { name: /Create case/ }).click();
  await row.locator('select.case-disp').selectOption('suspicious');

  await openBulkOutput(page);
  await page.getByLabel('Defensive format').selectOption('dnsmasq');
  await expect(page.getByRole('list', { name: 'Defensive rules excluded for overlapping scope' })).toContainText('support.candidate.example');
  await expect(page.getByRole('button', { name: 'Export 0 reviewed indicators' })).toBeDisabled();
  await page.getByLabel('Defensive format').selectOption('rpz');
  await expect(page.getByRole('button', { name: 'Export 1 reviewed indicator' })).toBeEnabled();
  await page.getByLabel('Include wildcard subdomains').check();
  await expect(page.getByRole('button', { name: 'Export 0 reviewed indicators' })).toBeDisabled();
  await page.getByLabel('Include wildcard subdomains').uncheck();

  await page.getByLabel('Defensive format').selectOption('hosts');
  const hostDownloads = await captureDownloads(page, async () => {
    await page.getByRole('button', { name: 'Export 1 reviewed indicator' }).click();
  });
  const download = hostDownloads.find((item) => /\.txt$/u.test(item.suggestedFilename()));
  expect(download).toBeDefined();
  expect(download!.suggestedFilename()).toMatch(/^whoisleuth-defensive-domains-\d{4}-\d{2}-\d{2}\.txt$/);
  const path = await download!.path();
  expect(path).not.toBeNull();
  const content = await readFile(path!, 'utf8');
  expect(content).toContain('Review before use. Heuristic findings can include false positives.');
  expect(content).toContain('0.0.0.0 candidate.example');
  expect(content).not.toContain('official.example\n');
  const manifestDownload = hostDownloads.find((item) => item.suggestedFilename().endsWith('.manifest.json'));
  const rollbackDownload = hostDownloads.find((item) => item.suggestedFilename().endsWith('.rollback.json'));
  expect(manifestDownload).toBeDefined();
  expect(rollbackDownload).toBeDefined();
  const manifest = JSON.parse(await readFile((await manifestDownload!.path())!, 'utf8'));
  expect(manifest).toMatchObject({ reviewRequired: true, includeWildcards: false });
  expect(manifest.entries).toHaveLength(1);
  const rollback = JSON.parse(await readFile((await rollbackDownload!.path())!, 'utf8'));
  expect(rollback.removes).toEqual([{ domain: 'candidate.example', includeWildcard: false, reason: expect.any(String) }]);
  await expect(page.getByRole('status').filter({ hasText: 'a provenance manifest, and a rollback set' })).toBeVisible();

  await page.getByLabel('Defensive format').selectOption('stix');
  const stixDownloads = await captureDownloads(page, async () => {
    await page.getByRole('button', { name: 'Export 1 reviewed indicator' }).click();
  });
  const stixDownload = stixDownloads.find((item) => item.suggestedFilename().endsWith('.stix.json'));
  expect(stixDownload).toBeDefined();
  expect(stixDownload!.suggestedFilename()).toMatch(/^whoisleuth-defensive-domains-\d{4}-\d{2}-\d{2}\.stix\.json$/);
  const stixPath = await stixDownload!.path();
  expect(stixPath).not.toBeNull();
  const bundle = JSON.parse(await readFile(stixPath!, 'utf8'));
  expect(bundle.type).toBe('bundle');
  expect(bundle.objects.some((item: Record<string, unknown>) => item.type === 'observed-data' && item.x_whoisleuth_evidence_kind === 'direct-observation')).toBe(true);
  expect(bundle.objects.find((item: Record<string, unknown>) => item.type === 'observed-data').first_observed).toBe('2026-07-13T01:00:00.000Z');
  expect(bundle.objects.some((item: Record<string, unknown>) => item.type === 'indicator' && item.x_whoisleuth_evidence_kind === 'heuristic-inference')).toBe(true);
  expect(JSON.stringify(bundle)).not.toContain('official.example');

  await page.getByLabel('Defensive format').selectOption('misp');
  const mispDownloads = await captureDownloads(page, async () => {
    await page.getByRole('button', { name: 'Export 1 reviewed indicator' }).click();
  });
  const mispDownload = mispDownloads.find((item) => item.suggestedFilename().endsWith('.misp.json'));
  expect(mispDownload).toBeDefined();
  expect(mispDownload!.suggestedFilename()).toMatch(/^whoisleuth-defensive-domains-\d{4}-\d{2}-\d{2}\.misp\.json$/);
  const mispPath = await mispDownload!.path();
  expect(mispPath).not.toBeNull();
  const event = JSON.parse(await readFile(mispPath!, 'utf8')).Event;
  expect(event.published).toBe(false);
  expect(event.distribution).toBe('0');
  expect(event.Attribute).toHaveLength(1);
  expect(event.Attribute[0]).toMatchObject({ value: 'candidate.example', type: 'domain', to_ids: false, disable_correlation: true });
  expect(event.Attribute[0].first_seen).toBe('2026-07-13T01:00:00.000Z');
  expect(event.Attribute[0].last_seen).toBe('2026-07-13T01:00:00.000Z');
  expect(JSON.stringify(event)).not.toContain('official.example');

  await openBulkWorkspaceTools(page, 'indicators');
  const revisions = page.getByRole('region', { name: 'Indicator revisions', exact: true });
  await revisions.getByLabel(/^Add eligible shortlisted domains/).check();
  await revisions.getByLabel('Review basis', { exact: true }).fill('Reviewed the selected candidate evidence.');
  await revisions.getByRole('button', { name: 'Prepare revision preview' }).click();
  const revisionPreview = revisions.getByRole('region', { name: 'Prepared indicator revision' });
  await expect(revisionPreview).toContainText('candidate.example · added');
  const [revisionDownload] = await captureDownloads(page, () => revisionPreview.getByRole('button', { name: 'Download revision manifest' }).click(), 1);
  const managed = JSON.parse(await readFile((await revisionDownload!.path())!, 'utf8'));
  expect(managed).toMatchObject({ schema: 'whoisleuth.managed-indicator-set', revision: 1 });
  expect(managed.entries).toHaveLength(1);
  expect(managed.entries[0]).toMatchObject({ domain: 'candidate.example', withdrawal: null,
    observation: { observedAt: '2026-07-13T01:00:00.000Z', riskScore: 79 } });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('saved candidates without observation times export unknown time without new collection', async ({ page }) => {
  const savedAt = '2026-08-01T00:00:00.000Z';
  const profile = { id: 'time-review-profile', name: 'Time review', officialDomains: ['official.example'], createdAt: savedAt, updatedAt: savedAt };
  let collectionAttempts = 0;
  await page.route('**/api/lookup?*', async (route) => { collectionAttempts += 1; await route.abort(); });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': profile.id,
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([{
      id: 'unknown-time-review', name: 'Unknown-time review', mode: 'deep', state: 'complete',
      inputDigest: `sha256:${'a'.repeat(64)}`, domains: ['unknown-time.example'],
      startedAt: savedAt, updatedAt: savedAt, completedAt: savedAt,
      results: [{
        domain: 'unknown-time.example', status: 'complete', availability: 'registered', confidence: 'high',
        registrar: 'Example Registrar', activity: 'Unknown', risk: 80, opportunity: null,
        riskModelVersion: RISK_MODEL_VERSION, observedAt: null, scanDepth: 'deep', mutationTypes: [], trusted: null,
        profileContext: { sourceState: 'ready', activeProfileId: profile.id, profileUpdatedAt: savedAt, limitation: '' },
      }],
    }]),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('region', { name: 'Saved Bulk sessions' }).getByRole('article').filter({ hasText: 'Unknown-time review' }).getByRole('button', { name: 'Load', exact: true }).click();
  const row = page.locator('.results-table tbody tr', { hasText: 'unknown-time.example' });
  await expect(row).toBeVisible();
  await row.locator('.star').click();
  await row.getByRole('button', { name: /Create case/u }).click();
  await row.locator('select.case-disp').selectOption('suspicious');
  await openBulkOutput(page);
  for (const format of ['stix', 'misp']) {
    await page.getByLabel('Defensive format').selectOption(format);
    const downloads = await captureDownloads(page, async () => {
      await page.getByRole('button', { name: 'Export 1 reviewed indicator' }).click();
    });
    const download = downloads.find((item) => item.suggestedFilename().endsWith(`.${format}.json`));
    expect(download).toBeDefined();
    const filename = await download!.path();
    expect(filename).not.toBeNull();
    const document = JSON.parse(await readFile(filename!, 'utf8'));
    if (format === 'stix') {
      expect(document.objects.filter((item: Record<string, unknown>) => item.type === 'observed-data')).toHaveLength(0);
      expect(document.objects.filter((item: Record<string, unknown>) => item.type === 'note')).toHaveLength(1);
      expect(document.objects.some((item: Record<string, unknown>) => item.type === 'domain-name' && item.value === 'unknown-time.example')).toBe(true);
    } else {
      expect(document.Event.Attribute).toHaveLength(1);
      expect(Object.hasOwn(document.Event.Attribute[0], 'first_seen')).toBe(false);
      expect(Object.hasOwn(document.Event.Attribute[0], 'last_seen')).toBe(false);
      expect(document.Event.Attribute[0].comment).toContain('observed-at=unknown');
    }
  }
  expect(collectionAttempts).toBe(0);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
});

test('deep results present bounded relationship evidence including exact native certificate identity', async ({ page }) => {
  test.slow();
  let partialRelationships = true;
  const profile = {
    id: 'relationship-profile', name: 'Example profile', officialDomains: ['official.example'], productNames: [], tlds: ['example'],
    approvedPartnerDomains: [], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [],
    trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '', pageBaseline: null,
    createdAt: '2026-07-13T00:00:00.000Z', updatedAt: '2026-07-13T00:00:00.000Z',
  };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': profile.id,
  });
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const shared = domain !== 'third.example';
    const uniquePrefix = domain === 'first.example' ? 'FIRST' : 'SECOND';
    const trackingIdentifiers = shared ? [
      { type: 'tag-container', value: 'GTM-SHARED' },
      ...(partialRelationships
        ? Array.from({ length: 31 }, (_, index) => ({ type: 'tag-container', value: `${uniquePrefix}-${index}` }))
        : []),
    ] : [];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true, domain, state: 'registered', confidence: 'high', activityStatus: 'active', deepScanComplete: true,
          nameservers: shared ? ['ns2.shared.example', 'ns1.shared.example'] : ['ns.third.example'],
          faviconHash: shared ? 'a'.repeat(64) : 'b'.repeat(64),
          externalAssetHosts: domain === 'third.example' ? ['static.official.example'] : [],
          dns: { status: 'complete', records: { a: [shared ? '11.12.13.9' : '11.12.13.10', '127.0.0.1'], aaaa: [], ns: [] } },
          pageIdentity: {
            fingerprints: {
              identifiers: { values: trackingIdentifiers },
            },
          },
          tls: shared ? {
            version: 1, source: 'tls', profileVersion: TLS_RELATIONSHIP_PROFILE_VERSION,
            status: partialRelationships && domain === 'second.example' ? 'partial' : 'success',
            observedAt: domain === 'second.example' ? '2026-08-01T02:00:00.000Z' : '2026-08-01T01:00:00.000Z',
            complete: !(partialRelationships && domain === 'second.example'), truncated: false,
            certificate: { fingerprintSha256: 'c'.repeat(64) },
          } : null,
        },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'complete' }, availability: { status: 'complete' } },
      }),
    });
  });

  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await runBulkScan(page, ['first.example', 'second.example', 'third.example']);
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Partial relationship review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Partial relationship review.' })).toBeVisible();

  partialRelationships = false;
  await page.getByRole('button', { name: 'Scan again' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Completed 3 of 3 lookups.' })).toBeVisible();
  await page.getByLabel('Session name').fill('Complete relationship review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Complete relationship review.' })).toBeVisible();
  await page.locator('.bulk-sessions article', { hasText: 'Partial relationship review' }).getByRole('button', { name: 'Load' }).click();

  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Relationships\b/u }).click();

  const section = page.getByRole('region', { name: '6 observed relationships' });
  await expect(section).toBeVisible();
  await expect(section.getByRole('img', { name: /Shared evidence relationships/u })).toBeVisible();
  await expect(section).toContainText('3 non-public address observations were excluded');
  const relationshipList = section.locator('.relationship-list');
  await expect(relationshipList.getByText('Shared nameserver set', { exact: true })).toBeVisible();
  await expect(relationshipList.getByText('Shared IP address', { exact: true })).toBeVisible();
  await expect(relationshipList.getByText('Shared TLS certificate', { exact: true })).toBeVisible();
  await expect(relationshipList.getByText('Exact leaf-certificate SHA-256', { exact: true })).toBeVisible();
  await expect(relationshipList.getByText('Shared tracking identifier', { exact: true })).toBeVisible();
  await expect(relationshipList.getByText('Connected favicon matches', { exact: true })).toBeVisible();
  await expect(relationshipList.getByText('Official asset host match', { exact: true })).toBeVisible();
  await expect(section.locator('.relationship-glyph svg')).toHaveCount(6);
  await expect(section.locator('article', { hasText: 'Shared nameserver set' }).locator('.relationship-glyph svg')).toHaveAttribute('data-icon', 'nameserver');
  await expect(section.locator('article', { hasText: 'Shared TLS certificate' }).locator('.relationship-glyph svg')).toHaveAttribute('data-icon', 'tls');
  await expect(section.locator('article', { hasText: 'Connected favicon matches' }).locator('.relationship-glyph svg')).toHaveAttribute('data-icon', 'favicon');
  await expect(section).toContainText('not ownership or maliciousness conclusions');
  await section.getByText('Interpretation limits').click();
  await expect(section).toContainText('does not establish common control');

  const certificateRelationship = section.locator('article', { hasText: 'Shared TLS certificate' });
  const admissionRequests: string[] = [];
  page.on('request', (request) => {
    if (['fetch', 'xhr', 'ping'].includes(request.resourceType())) admissionRequests.push(request.url());
  });
  const previewRetention = certificateRelationship.getByRole('button', { name: 'Preview retention' });
  await previewRetention.click();
  const admission = section.getByRole('dialog', { name: 'Retain this relationship observation?' });
  await expect(admission).toBeFocused();
  await expect(admission).toContainText('partial · not truncated');
  await expect(admission).toContainText('Exact leaf-certificate SHA-256');
  await expect(admission.getByText('2 requests', { exact: false })).toHaveCount(0);
  await expect(admission).toContainText('0 requests · no external service receives the target');
  await expect(admission).toContainText('One bounded saved relationship observation');
  await expect(admission).toContainText('does not establish shared ownership, control, actor identity, coordination, intent, safety, or maliciousness');

  await page.locator('.bulk-sessions article', { hasText: 'Complete relationship review' }).getByRole('button', { name: 'Load' }).click();
  await expect(admission.getByRole('status')).toContainText('current scan evidence changed');
  await expect(admission.getByRole('button', { name: 'Retain reviewed observation' })).toBeDisabled();
  await admission.getByRole('button', { name: 'Close relationship admission preview' }).click();
  await previewRetention.click();
  await expect(admission).toContainText('complete · not truncated');
  await admission.getByRole('button', { name: 'Cancel' }).click();
  await expect(previewRetention).toBeFocused();
  await previewRetention.click();
  await section.getByRole('dialog', { name: 'Retain this relationship observation?' })
    .getByRole('button', { name: 'Retain reviewed observation' }).click();
  await expect(certificateRelationship.getByRole('button', { name: 'Retained in Monitor' })).toBeDisabled();
  await expect(section.getByRole('status')).toContainText('Retained shared tls certificate for 2 domains in this workspace');
  const storedRelationship = await readBrowserLocalCollection(page, 'relationship_observations', { minimumRecords: 1 });
  expect(storedRelationship.records).toHaveLength(1);
  expect(storedRelationship.records[0]?.value).toMatchObject({ complete: true, truncated: false });
  expect(admissionRequests).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);

  await page.goto('/monitor?view=relationships');
  const retained = page.getByRole('region', { name: 'Retained relationship observations' });
  await expect(retained).toContainText('Shared TLS certificate');
  await expect(retained).toContainText('Exact leaf-certificate SHA-256');
  await expect(retained).toContainText('Derived observation');
  await expect(retained.getByRole('link', { name: 'first.example' })).toHaveAttribute('href', '/lookup?q=first.example');
  await expectNoHorizontalOverflow(page);

  const retainedItem = retained.locator('li[id^="retained-"]').first();
  const retainedElementId = await retainedItem.getAttribute('id');
  expect(retainedElementId).toMatch(/^retained-relationship-/);
  const retainedId = retainedElementId!.slice('retained-'.length);
  await page.goto(`/monitor?view=relationships&observation=${encodeURIComponent(retainedId)}`);
  await expect(page.locator(`#retained-${retainedId}`)).toBeFocused();
  await expect(page.locator(`#retained-${retainedId}`)).toHaveClass(/focused/);

  page.once('dialog', (dialog) => dialog.accept());
  const focusedRetained = page.getByRole('region', { name: 'Retained relationship observations' });
  await focusedRetained.getByRole('button', { name: 'Delete retained observation' }).click();
  await expect(focusedRetained.getByRole('heading', { name: 'No retained relationship observations' })).toBeVisible();
});

test('candidate handoff presents profile-listed actions, limitations, and export', async ({ page }) => {
  const profile = {
    id: 'listing-profile', name: 'Listing profile', officialDomains: ['official.example'], productNames: [], tlds: ['example'],
    approvedPartnerDomains: [], allowlistedDomains: ['secure-example.example'], allowlistedRegistrars: [], dkimSelectors: [],
    trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '', pageBaseline: null,
    createdAt: '2026-07-16T00:00:00.000Z', updatedAt: '2026-07-16T00:00:00.000Z',
  };
  const handoffToken = 'fedcba9876543210fedcba9876543210';
  await page.evaluate((token) => {
    sessionStorage.setItem('whoisleuth:candidate-handoff:v2', JSON.stringify({
      version: 2,
      token,
      createdAt: '2026-07-16T00:00:00.000Z',
      source: 'typosquat',
      candidates: [
        { domain: 'login-example.example', source: 'official.example', mutationTypes: ['dictionary'] },
        { domain: 'secure-example.example', source: 'official.example', mutationTypes: ['dictionary'] },
      ],
    }));
  }, handoffToken);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': profile.id,
  }, { destination: `/bulk?source=typosquat&handoff=${handoffToken}` });
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: domain.startsWith('login-') ? 'registered' : 'available',
          confidence: 'high',
        },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }),
    });
  });

  await runBulkScan(page, ['login-example.example', 'secure-example.example']);
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Profile listing\b/u }).click();
  const coverage = page.locator('section.coverage');
  await expect(coverage.getByRole('heading', { name: 'Profile-listed share · 50%' })).toBeVisible();
  await expect(coverage).toContainText('Profile-listed is an overlapping local profile-membership count, separate from the retained registration outcome.');
  await expect(coverage).toContainText('Generated 2');
  await expect(coverage).toContainText('Registered 1');
  await expect(coverage).toContainText('Available 1');
  await expect(coverage).toContainText('Profile-listed 1 · overlaps outcomes');
  await expect(coverage).toContainText('Registered, available, and unknown partition the generated candidates.');
  await expect(coverage.getByRole('cell', { name: 'Impersonation term', exact: true }).first()).toBeVisible();
  await expect(coverage.getByRole('img', { name: /Mutation-family profile listing.*Registration outcomes form each stacked bar/ })).toBeVisible();
  await expect(coverage.getByRole('img', { name: /TLD profile listing.*Registration outcomes form each stacked bar/ })).toBeVisible();
  await expect(coverage.locator('.state-profileListed')).toHaveCount(0);
  await expect(coverage.locator('.profile-listing-marker')).toHaveCount(2);
  const mutationRow = coverage.locator('.coverage-tables > div').first().locator('tbody tr').first();
  await expect(mutationRow.locator('td[data-label="Group"]')).toHaveText('Impersonation term');
  await expect(mutationRow.locator('td[data-label="Profile-listed (overlap)"]')).toHaveText('1');

  const plan = coverage.locator('details.coverage-plan');
  await plan.locator(':scope > summary').click();
  const listedAvailable = plan.locator('article', { hasText: 'secure-example.example' });
  await expect(listedAvailable).toContainText('P1');
  await expect(listedAvailable).toContainText('Review defensive acquisition · Available · Profile-listed');

  const downloadPromise = page.waitForEvent('download');
  await coverage.getByRole('button', { name: 'Export profile listing CSV' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^defensive-registration-profile-listing-\d{4}-\d{2}-\d{2}\.csv$/);
  const path = await download.path();
  expect(path).not.toBeNull();
  const content = await readFile(path!, 'utf8');
  expect(content).toContain('dimension,group,total,registered,available,unknown,profile_listed_overlapping,profile_listed_share,domain,outcome,profile_listed,priority,action,rationale');
  expect(content).toContain('mutation,Impersonation term,2,1,1,0,1,50');
  expect(content).toContain('candidate,,,,,,,,secure-example.example,available,true,P1,Review defensive acquisition');

  await coverage.getByRole('button', { name: 'Load group' }).first().click();
  await expect(page.locator('#domains')).toHaveValue('login-example.example\nsecure-example.example');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
  await expectNoHorizontalScrollContainers(coverage);
});
