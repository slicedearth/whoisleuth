import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';
import { collectDnsIntelligence } from '../lib/dns-intelligence.mts';
import { expect, test } from './fixtures';
import { boundingBox, currentBrowserLocalDocument, expectCentredStatusMarks, expectNoHorizontalOverflow, expectOptionTextFits, expectNoHorizontalScrollContainers, failBrowserLocalCollectionReads, failNextBrowserLocalManifestWrite, failBrowserLocalReads, holdBrowserLocalReads, holdBrowserLocalTransaction, lookupDomainIdentity, migrateLegacyBrowserData, openBulkFilters, openBulkOutput, openBulkWorkspaceTools, pseudoContent, readBrowserLocalCollection, runBulkScan, selectBulkResultView, useTheme } from './helpers';
import { createCase } from '../packages/cases/case-model.mts';
import { invalidDomains } from './bulk-analysis-fixtures';

// Bulk queue, review, comparison and retained-work coverage.

test.use({ allowExpectedBulkLookup400Noise: true });

test.beforeEach(async ({ page }) => {
  await page.goto('/bulk');
});

for (const collected of [true, false]) {
  test(`interrupted profile restoration preserves Bulk queue edits and ${collected ? 'collected rows' : 'an input-only draft'} without reusing unverified trust`, { tag: '@timing-sensitive' }, async ({ page }) => {
    await page.setViewportSize(collected ? { width: 1280, height: 720 } : { width: 390, height: 844 });
    await useTheme(page, collected ? 'dark' : 'light');
    const requests: string[] = [];
    await page.route('**/api/lookup?*', async route => {
      const domain = new URL(route.request().url()).searchParams.get('q')!;
      requests.push(domain);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrarName: 'Retained fixture registrar' },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }) });
    });
    if (collected) await runBulkScan(page, ['retained-navigation.example']);
    else {
      await expect(page.getByText('Loading saved Brand Profile context.', { exact: false })).toHaveCount(0);
      await page.locator('#domains').fill('retained-navigation.example');
    }
    const navigate = async (destination: 'Dashboard' | 'Bulk') => {
      const nav = page.locator(collected ? '#console-navigation' : '.phone-nav');
      await nav.getByRole('link', { name: destination, exact: true }).click();
    };
    await navigate('Dashboard');
    await expect(page).toHaveURL('/dashboard');
    let expected = { input: 'retained-navigation.example', mode: 'fast', pacing: 'standard' };
    for (const draft of [
      { input: 'next-navigation.example', mode: 'deep', pacing: 'gentle' },
      { input: '', mode: 'fast', pacing: 'balanced' },
    ]) {
      const release = await holdBrowserLocalTransaction(page);
      try {
        await navigate('Bulk');
        await expect(page).toHaveURL('/bulk');
        await expect(page.locator('#domains')).toHaveValue(expected.input);
        await expect(page.getByRole('group', { name: 'Scan mode' }).getByRole('radio', { name: expected.mode })).toBeChecked();
        await expect(page.getByRole('group', { name: 'Request pacing' }).getByRole('radio', { name: expected.pacing })).toBeChecked();
        await expect(page.locator('#results')).toHaveCount(0);
        await expect(page.getByText('Loading saved Brand Profile context.', { exact: false })).toBeVisible();
        await page.locator('#domains').fill(draft.input);
        await page.getByRole('group', { name: 'Scan mode' }).getByRole('radio', { name: draft.mode }).check();
        await page.getByRole('group', { name: 'Request pacing' }).getByRole('radio', { name: draft.pacing }).check();
        await expect(page.getByRole('button', { name: /^Scan(?: \d+)? domains?$/u })).toBeDisabled();
        await navigate('Dashboard');
        await expect(page).toHaveURL('/dashboard');
      } finally { await release(); }
      expected = draft;
    }
    await failBrowserLocalCollectionReads(page, 'brand_profiles');
    await navigate('Bulk');
    await expect(page.getByText('Brand Profile context is unavailable.', { exact: false })).toBeVisible();
    await expect(page.locator('#domains')).toHaveValue(expected.input);
    await expect(page.getByRole('group', { name: 'Scan mode' }).getByRole('radio', { name: expected.mode })).toBeChecked();
    await expect(page.getByRole('group', { name: 'Request pacing' }).getByRole('radio', { name: expected.pacing })).toBeChecked();
    if (collected) {
      await expect(page.locator('#results')).toContainText('retained-navigation.example');
      await expect(page.locator('.status')).toContainText('Withheld profile-derived trust');
      await expect(page.getByRole('progressbar', { name: 'Bulk scan progress' })).toHaveAttribute('aria-valuenow', '1');
    } else await expect(page.locator('#results')).toHaveCount(0);
    expect(requests).toEqual(collected ? ['retained-navigation.example'] : []);
    // An explicit new collection must supersede the old restoration snapshot.
    await page.locator('#domains').fill('replacement-navigation.example');
    await page.getByRole('button', { name: 'Scan 1 domain', exact: true }).click();
    await expect(page.locator('.status')).toContainText('Completed 1 of 1 lookups. Brand Profile context was unavailable');
    await navigate('Dashboard');
    await expect(page).toHaveURL('/dashboard');
    await navigate('Bulk');
    await expect(page.locator('#results')).toContainText('replacement-navigation.example');
    await expect(page.locator('#results')).not.toContainText('retained-navigation.example');
    expect(requests).toEqual([...(collected ? ['retained-navigation.example'] : []), 'replacement-navigation.example']);
    await expectNoHorizontalOverflow(page);
  });
}

test('single-row Monitor saves preserve another domain and its baseline when a name is reused', async ({ page }, testInfo) => {
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async route => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    requests.push(domain);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrarName: 'Fixture registrar' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await runBulkScan(page, ['first-review.example', 'second-review.example']);
  await selectBulkResultView(page, 'Review');
  const cockpit = page.getByRole('region', { name: 'Review one result' });
  await expect(cockpit.getByRole('heading', { name: 'first-review.example', exact: true })).toBeVisible();
  const name = cockpit.getByLabel('Monitor list for the current row');
  const save = cockpit.getByRole('button', { name: 'Save current to Monitor' });
  await name.fill('Shared review');
  await cockpit.getByRole('button', { name: 'Back to queue', exact: true }).click();
  const inspect = cockpit.getByRole('button', { name: 'Inspect retained first-review.example', exact: true });
  await inspect.focus(); await inspect.press('p');
  await expect(name).toHaveValue('Shared review');
  await cockpit.getByRole('button', { name: 'Back to queue', exact: true }).click();
  await expect(inspect).toBeFocused();
  await page.setViewportSize({ width: 320, height: 700 });
  await inspect.click();
  await expect(inspect).toBeHidden();
  await expectNoHorizontalOverflow(page);
  await expect(name).toHaveValue('Shared review');
  if (captureVisualEvidenceEnabled()) {
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await expectNoHorizontalOverflow(page);
        await page.screenshot({ path: testInfo.outputPath(`bulk-inspector-${theme}-${width}.png`), fullPage: true });
      }
    }
  }
  await save.click();
  await expect(cockpit.getByRole('status')).toContainText('Saved first-review.example to Shared review');
  const before = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  expect(before.records).toHaveLength(1);
  expect(before.records[0]!.value.results.map((row: { domain: string }) => row.domain)).toEqual(['first-review.example']);
  expect(before.records[0]!.value.baseline.map((row: { domain: string }) => row.domain)).toEqual(['first-review.example']);
  await cockpit.getByRole('button', { name: 'Next unresolved' }).click();
  await expect(cockpit.getByRole('heading', { name: 'second-review.example', exact: true })).toBeVisible();
  await name.fill('shared REVIEW');
  await save.click();
  await expect(cockpit.getByRole('status')).toContainText('That name belongs to a different or multi-domain watchlist');
  expect(await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).toEqual(before);
  await page.reload();
  expect(await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).toEqual(before);
  expect(requests).toEqual(['first-review.example', 'second-review.example']);
});

test('refreshing selected Cases appends dated Bulk evidence to the existing incident and leaves undated evidence out', async ({ page }) => {
  const record = createCase({ domain: 'existing-incident.example' }, '2026-08-01T00:00:00.000Z');
  const undated = createCase({ domain: 'undated-incident.example' }, '2026-08-01T00:00:00.000Z');
  const observedAt = '2026-08-02T00:00:00.000Z';
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [record, undated] }) });
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrarName: 'Current fixture registrar' },
      diagnostics: { version: 7, rdap: { status: 'success', ...(domain === record.domain ? { fetchedAt: observedAt } : {}) },
        whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  const domains = [record.domain, undated.domain];
  await runBulkScan(page, domains);
  for (const domain of domains) await page.getByRole('button', { name: `Add ${domain} to shortlist`, exact: true }).click();
  await openBulkFilters(page);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Create cases', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '1 committed, 0 rejected, 1 unchanged' })).toBeVisible();
  const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(saved.records).toHaveLength(2);
  const refreshed = saved.records.find(item => item.value.id === record.id)?.value;
  expect(refreshed?.evidenceHistory).toHaveLength(1);
  expect(refreshed?.evidenceHistory[0]).toMatchObject({ source: 'bulk', availability: 'registered', capturedAt: observedAt });
  expect(saved.records.find(item => item.value.id === undated.id)?.value.evidenceHistory).toEqual([]);
});
test('a long list keeps column labels visible without taking over the phone editor', async ({ page }) => {
  await page.setViewportSize({ width:375, height:844 });
  const input = page.locator('#domains');
  const domains = Array.from({ length:10 }, (_, i) => 'entry-' + i + '.example');
  await input.fill(domains.join('\n'));
  const scan = page.getByRole('button', { name:'Scan 10 domains' });
  await expect(scan).toBeEnabled();
  await expect(scan).not.toHaveCSS('position', 'sticky');
  await input.blur();
  await expect(scan).toHaveCSS('position', 'sticky');
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width:1536, height:740 });
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json:{
      availability:{ applicable:true, domain, state:'registered', confidence:'high', registrarName:'Fixture registrar' },
      diagnostics:{ version:7, rdap:{ status:'complete' }, whois:{ status:'skipped' }, availability:{ status:'complete' } },
    } });
  });
  await scan.click();
  await expect(page.locator('.status')).toHaveText('Completed 10 of 10 lookups.', { timeout:20_000 });
  await selectBulkResultView(page, 'List');
  const frame = page.locator('.results-table');
  await expect(frame.locator('td[data-label="Domain"]')).toHaveCount(10);
  await expect(frame.locator('.source-label').first()).toHaveText('Registration: complete · Web: unknown');
  await expect(frame).toHaveAttribute('tabindex','0');
  await frame.focus();
  const heading = frame.getByRole('columnheader').first();
  await expect(heading).toBeVisible();
  const offset = async () => (await boundingBox(heading)).y - (await boundingBox(frame)).y;
  const top = await offset();
  await frame.press('PageDown');
  await expect.poll(() => frame.evaluate(box => box.scrollTop)).toBeGreaterThan(80);
  expect(Math.abs(await offset() - top)).toBeLessThan(2);
  await expect(frame.locator('td[data-label="Domain"]').first()).toHaveCSS('position', 'sticky');
  await page.setViewportSize({ width:375, height:740 });
  await expect(frame).not.toHaveAttribute('tabindex', '0');
  await expectNoHorizontalOverflow(page);
});

test('the scan action is available only when the queue contains a target', async ({ page }) => {
  const scanButton = page.getByRole('button', { name: /^Scan(?: \d+)? domains?$/u });
  await expect(scanButton).toBeDisabled();

  await page.locator('#domains').fill(invalidDomains(1).join('\n'));
  await expect(scanButton).toBeEnabled();
  // The server still validates the entry; the queue gives only a neutral hint.
  await expect(page.locator('.input-help')).toContainText('1 entry may not be a domain, IP address or ASN; the server checks every entry.');
  await page.locator('#domains').fill('');
  await expect(scanButton).toBeDisabled();
});

test('canonicalises equivalent hostnames into one request per registrable target', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const identity = lookupDomainIdentity(domain);
    requests.push(domain);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain: identity.registrableDomain,
          state: 'registered',
          confidence: 'high',
        },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  await page.locator('#domains').fill([
    'BÜCHER.example.',
    'xn--bcher-kva.example',
    'portal.example.test',
    'example.test',
  ].join('\n'));
  await expect(page.locator('.input-help')).toContainText('2 equivalent hostname entries were combined by registrable target');
  await page.getByRole('button', { name: 'Scan 2 domains' }).click();

  await expect(page.locator('.status')).toHaveText('Completed 2 of 2 lookups.');
  await expect(page.locator('.results-table tbody tr')).toHaveCount(2);
  expect(requests).toEqual(['xn--bcher-kva.example', 'example.test']);
});

test('offers bounded request pacing and preserves the operator choice during console navigation', async ({ page }) => {
  const pacing = page.getByRole('group', { name: 'Request pacing' });
  await expect(pacing.getByRole('radio', { name: 'Standard' })).toBeChecked();
  await expect(page.locator('.mode-help')).toContainText('Up to 8 at once');

  await pacing.getByRole('radio', { name: 'Gentle' }).check();
  await expect(page.locator('.mode-help')).toContainText('Up to 2 at once');
  await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/u }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await page.locator('#console-navigation').getByRole('link', { name: /^Bulk/u }).click();
  await expect(page.getByRole('heading', { name: 'Bulk', exact: true })).toBeVisible();
  await expect(pacing.getByRole('radio', { name: 'Gentle' })).toBeChecked();

  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await expect(page.locator('.mode-help')).toContainText('Up to 1 at once');
});

test('keeps the Bulk queue available when browser-local context cannot be loaded', async ({ page }) => {
  await expect(page.locator('#domains')).toBeEditable();
  await failBrowserLocalReads(page);
  const navigation = page.locator('#console-navigation');
  await navigation.getByRole('link', { name: /^Dashboard/u }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await navigation.getByRole('link', { name: /^Bulk/u }).click();
  await expect(page.getByRole('heading', { name: 'Bulk', exact: true })).toBeVisible();

  await expect(page.locator('.local-context-status')).toContainText('Some saved context could not be loaded');
  await expect(page.locator('.local-context-status')).toContainText('profile');
  await expect(page.locator('#domains')).toBeEditable();
  await expect(page.getByText(/Saved Bulk sessions could not be read/u)).toHaveCount(0);
  await expect(page.getByText(/Saved views and review state could not be read/u)).toHaveCount(0);
  await openBulkWorkspaceTools(page);
  await expect(page.getByText(/Saved Bulk sessions could not be read/u)).toBeVisible();
  const savedSessions = page.getByRole('region', { name: 'Saved Bulk sessions', exact: true });
  await expect(savedSessions).toBeVisible();
  await expect(savedSessions.getByRole('article')).toHaveCount(0);
  await expect(page.getByText('No Bulk sessions have been saved in this workspace.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export sessions' })).toHaveCount(0);
  await expect(page.getByLabel('Session name')).toHaveCount(0);
  await openBulkWorkspaceTools(page, 'review');
  await expect(page.getByText(/Saved views and review state could not be read/u)).toBeVisible();
  const shortlistToggle = page.locator('button.mobile-disclosure-toggle', { hasText: 'Shortlist' });
  await expect(shortlistToggle.locator('.toggle-icon')).not.toHaveClass(/expanded/u);
  await expectCentredStatusMarks(shortlistToggle);
  await shortlistToggle.click();
  await expect(shortlistToggle.locator('.toggle-icon')).toHaveClass(/expanded/u);
  await expectCentredStatusMarks(shortlistToggle);
  await expect(page.locator('button.workspace-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#bulk-workspace-content')).toBeVisible();
  await expect(page.getByText(/The shortlist could not be read/u)).toBeVisible();
  await expect(page.getByText(/No shortlisted domains/u)).toHaveCount(0);
});

for (const width of [320, 1_280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`distinguishes pending Bulk collections from empty or failed data at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await useTheme(page, theme);
      await expect(page.locator('#domains')).toBeEditable();
      const release = await holdBrowserLocalTransaction(page);
      try {
        await openBulkWorkspaceTools(page);
        await expect(page.getByRole('status').filter({ hasText: 'Saved Bulk sessions are still loading.' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Export sessions' })).toHaveCount(0);
        await expect(page.getByLabel('Session name')).toHaveCount(0);
        await openBulkWorkspaceTools(page, 'review');
        await expect(page.getByRole('status').filter({ hasText: 'Saved views and review state are still loading.' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Save current view' })).toHaveCount(0);
        await page.locator('button.mobile-disclosure-toggle', { hasText: 'Shortlist' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'The shortlist is still loading.' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Shortlist · —', exact: true })).toBeVisible();
        await expect(page.getByText(/No Bulk sessions have been saved|No shortlisted domains|could not be read/u)).toHaveCount(0);
        await expectNoHorizontalOverflow(page);
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath('loading-collections.png'), fullPage: true }); }
      } finally {
        await release();
      }
      await expect(page.getByRole('button', { name: 'Save current view' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Shortlist · 0', exact: true })).toBeVisible();
      await expect(page.getByText('No shortlisted domains yet. Star a Bulk result to save it locally.')).toBeVisible();
      await openBulkWorkspaceTools(page);
      await expect(page.getByLabel('Session name')).toBeEditable();
      const savedSessions = page.getByRole('region', { name: 'Saved Bulk sessions', exact: true });
      await expect(savedSessions).toBeVisible();
      await expect(savedSessions.getByRole('article')).toHaveCount(0);
      await expect(page.getByText('No Bulk sessions have been saved in this workspace.', { exact: true })).toBeVisible();
      await expect(page.getByText(/still loading|could not be read/u)).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath('ready-collections.png'), fullPage: true }); }
    });
  }
}

test('rejects an over-bound directly pasted Bulk list before scanning', async ({ page }) => {
  const input = `${'one.example,'.repeat(20_001)}one.example`;
  await page.locator('#domains').fill(input);
  await expect(page.getByRole('alert')).toContainText('exceeds the 2 MiB or bounded row and cell limit');
  await expect(page.getByRole('button', { name: 'Scan domains' })).toBeDisabled();
});

test('retains successfully loaded Bulk context when one collection is unavailable', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }),
    });
  });
  await runBulkScan(page, ['retained-context.example']);
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Retained partial context');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Retained partial context.' })).toBeVisible();

  await failBrowserLocalCollectionReads(page, 'brand_profiles');
  const navigation = page.locator('#console-navigation');
  await navigation.getByRole('link', { name: /^Dashboard/u }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await navigation.getByRole('link', { name: /^Bulk/u }).click();
  await expect(page.getByRole('heading', { name: 'Bulk', exact: true })).toBeVisible();
  await expect(page.locator('.local-context-status')).toContainText('profile');
  await expect(page.locator('.local-context-status')).toContainText('Successfully loaded collections remain available');
  await openBulkWorkspaceTools(page);
  await expect(page.getByRole('heading', { name: 'Retained partial context' })).toBeVisible();
  await expect(page.locator('#domains')).toBeEditable();
  await openBulkOutput(page);
  await expect(page.getByRole('button', { name: 'Indicator eligibility unavailable' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /Export \d+ reviewed indicators/u })).toHaveCount(0);
});

test('keeps shortlist-derived analysis unavailable instead of inferring no selection', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: 'registered',
          confidence: 'high',
          nameservers: ['ns1.group.example'],
          hasMx: true,
          hasSpf: true,
          hasDmarc: false,
        },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  await runBulkScan(page, ['selection-state.example']);
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Unavailable shortlist review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await failBrowserLocalCollectionReads(page, 'shortlist');
  await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/u }).click();
  await expect(page).toHaveURL(/\/dashboard$/u);
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await page.locator('#console-navigation').getByRole('link', { name: /^Bulk/u }).click();
  await expect(page).toHaveURL(/\/bulk$/u);
  await expect(page.getByRole('heading', { name: 'Bulk', exact: true })).toBeVisible();
  await expect(page.locator('.local-context-status')).toContainText('shortlist');
  await page.locator('button.mobile-disclosure-toggle', { hasText: 'Shortlist' }).click();
  await expect(page.getByText(/The shortlist could not be read/u)).toBeVisible();
  await openBulkWorkspaceTools(page);
  await page.locator('.bulk-sessions article', { hasText: 'Unavailable shortlist review' }).getByRole('button', { name: 'Load' }).click();

  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Mail exposure\b/u }).click();
  const mailReview = page.getByRole('region', { name: 'Lookalike mail exposure' });
  await expect(mailReview).toContainText('Selection unavailable');
  await expect(mailReview.getByRole('button', { name: 'Select group' }).first()).toBeDisabled();
  await openBulkFilters(page);
  await page.getByLabel('Group summary').selectOption('nameserver');
  await page.getByRole('button', { name: /^Group summary\b/u }).click();
  const groupSummary = page.locator('.bulk-groups');
  await expect(groupSummary).toContainText('selection unavailable');
  await expect(groupSummary.getByRole('button', { name: 'Select group' })).toBeDisabled();
  await selectBulkResultView(page, 'Review');
  await expect(page.getByRole('region', { name: 'Review one result' })).toContainText(/no retry is planned\. Reload to read it again/u);
});

test('a reviewed retry follows the visible selection and never widens past a hidden one', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    requests.push(domain);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain, state: domain.startsWith('open') ? 'available' : 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'partial' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await runBulkScan(page, ['taken-retry.example', 'open-retry.example']);
  await selectBulkResultView(page, 'Review');
  const cockpit = page.getByRole('region', { name: 'Review one result' }), plan = cockpit.locator('.retry-plan > summary');
  await expect(plan).toContainText('2 lookups');

  await openBulkFilters(page);
  const filters = page.getByRole('group', { name: 'Bulk result filters' });
  await filters.getByRole('button', { name: /^Registered/u }).click();
  await page.getByRole('button', { name: 'Select matched', exact: true }).click();
  await expect(plan).toContainText('1 lookup');
  await filters.getByRole('button', { name: /^Available/u }).click();
  await expect(cockpit).toContainText(/filters hide the only selected result.*no retry is planned/u);
  await expect(cockpit).toContainText('Not counted');
  await expect(cockpit.getByRole('button', { name: 'Run reviewed retry' })).toHaveCount(0);

  await filters.getByRole('button', { name: /^All/u }).click();
  await plan.click();
  expect(requests).toHaveLength(2);
  await cockpit.getByRole('button', { name: 'Run reviewed retry', exact: true }).click();
  await expect(cockpit.locator('.retry-status')).toContainText('Reviewed retry completed');
  expect(requests.slice(2)).toEqual(['taken-retry.example']);
});

test('keeps case-derived indicator eligibility unavailable when Cases cannot be read', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  await runBulkScan(page, ['case-state.example']);
  await page.getByRole('button', { name: /Add case-state\.example to shortlist/u }).click();
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Unavailable case review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await failBrowserLocalCollectionReads(page, 'cases');
  await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/u }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await page.locator('#console-navigation').getByRole('link', { name: /^Bulk/u }).click();
  await expect(page.getByRole('heading', { name: 'Bulk', exact: true })).toBeVisible();
  await openBulkWorkspaceTools(page);
  await page.locator('.bulk-sessions article', { hasText: 'Unavailable case review' }).getByRole('button', { name: 'Load' }).click();

  await openBulkFilters(page);
  const caseFilter = page.locator('.advanced-filters label.field').filter({ hasText: /^Case state/u }).locator('select');
  await expect(caseFilter).toBeDisabled();
  await expect(caseFilter).toContainText('Case evidence unavailable');
  await openBulkOutput(page);
  await expect(page.getByText(/Case dispositions could not be read, so indicator eligibility is unavailable/u)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Indicator eligibility unavailable' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /Export 0 reviewed indicators/u })).toHaveCount(0);
});

test('a small scan completes and reports the correct error count', async ({ page }) => {
  const domains = invalidDomains(3);
  await runBulkScan(page, domains, { failed: domains.length });
  await openBulkFilters(page);

  await expect(page.locator('.filters button', { hasText: 'all' }).locator('span')).toHaveText(String(domains.length));
  await expect(page.locator('.filters button', { hasText: 'errors' }).locator('span')).toHaveText(String(domains.length));
  await expect(page.locator('.results-table .confidence')).toHaveText(Array(domains.length).fill(/^unknown confidence$/iu));
  const outcomes = page.locator('.outcomes');
  await expect(outcomes).toHaveAttribute('aria-label', 'Settled scan outcomes');
  await expect(outcomes.locator('div', { hasText: 'Failed' })).toContainText(String(domains.length));
  await expect(outcomes.locator('div', { hasText: 'Pending' })).toContainText('0');
  // Only the server's own invalid-query rejection removes Case creation.
  await page.locator('#result-filters-toggle').click();
  await expect(page.locator('td[data-label="Case"]').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Create case for / })).toHaveCount(0);
  await expect(page.locator('td[data-label="Case"]').getByText('Rejected as not a lookup target')).toHaveCount(domains.length);
});

test('a completed scan leads with results and keeps its inputs one step away', async ({ page }) => {
  await page.route('**/api/lookup?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    availability: { applicable: true, domain: new URL(route.request().url()).searchParams.get('q'), state: 'registered', confidence: 'high' },
    diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }) }));
  await page.setViewportSize({ width: 390, height: 844 });
  const queue = page.locator('#domains');
  await expect(queue).toBeVisible();
  await page.getByRole('radio', { name: 'Fast', exact: true }).check();
  await queue.fill('leading.example\nsecond.example');
  await page.getByRole('button', { name: 'Scan 2 domains', exact: true }).click();
  const summary = page.getByRole('region', { name: /^Completed scan: 2 domains · Fast$/u });
  await expect(summary).toBeFocused();
  await expect(queue).toHaveCount(0);
  await expect(summary).toContainText('2 of 2 complete');
  await expect(summary.getByText('Completed 2 of 2 lookups.', { exact: true })).toHaveClass(/sr-only/u);
  await expect(summary.getByRole('button', { name: 'Scan again', exact: true })).toBeEnabled();
  await expect(page.locator('#results')).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }

  await summary.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await expect(queue).toBeFocused();
  await expect(queue).toHaveValue('leading.example\nsecond.example');
  // Editing keeps the form open; nothing collapses while the draft is being changed.
  await queue.fill('leading.example');
  await expect(queue).toBeVisible();
});

test('a valid target the local hint cannot recognise keeps Case creation when its collection fails', async ({ page }) => {
  // A bare ASN with a leading zero is a valid target, though the local list heuristic cannot recognise it.
  await page.route('**/api/lookup?*', route => route.fulfill({ status: 400, contentType: 'application/json',
    body: JSON.stringify({ error: 'Lookup failed', errorCode: 'LOOKUP_FAILED' }) }));
  await page.locator('#domains').fill('064496');
  await expect(page.locator('.input-help')).toContainText('1 entry may not be a domain, IP address or ASN; the server checks every entry.');
  await expect(page.locator('.input-help')).not.toContainText('reported as invalid');
  await runBulkScan(page, ['064496'], { failed: 1 });
  const caseCell = page.locator('td[data-label="Case"]').first();
  await expect(caseCell.getByRole('button', { name: 'Create case for 064496', exact: true })).toBeVisible();
  await expect(caseCell.getByText('Rejected as not a lookup target')).toHaveCount(0);
});

test('a failed Case save removes its pending focus listener', async ({ page }) => {
  const domain = 'failed-save.example';
  await page.route('**/api/lookup?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrarName: 'Fixture registrar' },
    diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }) }));
  await runBulkScan(page, [domain]);
  const caseCell = page.locator('td[data-label="Case"]').first();
  const create = caseCell.getByRole('button', { name: `Create case for ${domain}`, exact: true });
  await expect(create).toBeVisible();
  // Count focusin capture listeners added and removed from here on.
  await page.evaluate(() => {
    const target = window as typeof window & { focusinCaptureListeners?: Set<unknown>; focusinCaptureAdded?: number };
    const active = new Set<unknown>();
    target.focusinCaptureListeners = active;
    target.focusinCaptureAdded = 0;
    const capture = (options: unknown) => options === true || (typeof options === 'object' && options !== null && Reflect.get(options, 'capture') === true);
    const add = document.addEventListener.bind(document);
    const remove = document.removeEventListener.bind(document);
    document.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'focusin' && capture(options)) { active.add(listener); target.focusinCaptureAdded = (target.focusinCaptureAdded ?? 0) + 1; }
      add(type, listener, options);
    }) as typeof document.addEventListener;
    document.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
      if (type === 'focusin' && capture(options)) active.delete(listener);
      remove(type, listener, options);
    }) as typeof document.removeEventListener;
  });
  const listeners = () => page.evaluate(() => (window as typeof window & { focusinCaptureListeners?: Set<unknown> }).focusinCaptureListeners?.size ?? -1);
  await failNextBrowserLocalManifestWrite(page, 'cases');
  // The Create case button keeps focus while the save is rejected.
  await create.focus();
  await page.keyboard.press('Enter');
  await expect(caseCell.locator('select.case-disp')).toHaveCount(0);
  await expect(create).toBeVisible();
  // The action did register its listener, and the failed save removed it.
  expect(await page.evaluate(() => (window as typeof window & { focusinCaptureAdded?: number }).focusinCaptureAdded ?? 0)).toBeGreaterThanOrEqual(1);
  await expect.poll(listeners).toBe(0);
});

test('a delayed Case save does not take focus the analyst has moved elsewhere', async ({ page }) => {
  const domain = 'focus-race.example';
  await page.route('**/api/lookup?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrarName: 'Fixture registrar' },
    diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }) }));
  await runBulkScan(page, [domain]);
  const caseCell = page.locator('td[data-label="Case"]').first();
  const create = caseCell.getByRole('button', { name: `Create case for ${domain}`, exact: true });
  await expect(create).toBeVisible();
  const release = await holdBrowserLocalTransaction(page);
  let released = false;
  try {
    await create.focus();
    await page.keyboard.press('Enter');
    // The analyst moves on, then leaves that control, before the held save completes.
    const queue = page.getByRole('button', { name: 'Edit inputs', exact: true });
    await queue.focus();
    await expect(queue).toBeFocused();
    await queue.blur();
    await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await expect(caseCell.locator('select.case-disp')).toHaveCount(0);
    await release();
    released = true;
    await expect(caseCell.locator('select.case-disp')).toBeVisible();
    // Let any deferred focus restoration run before checking where focus is.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    // Moving away cancelled the restore, so focus stays where the analyst left it.
    await expect(caseCell.locator('select.case-disp')).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  } finally {
    if (!released) await release();
  }
});

test('selected Case dispositions commit atomically and ignore a rapid overlapping selection', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  const domains = ['batch-one.example', 'batch-two.example'];
  await runBulkScan(page, domains);
  for (const domain of domains) {
    await page.getByRole('button', { name: `Add ${domain} to shortlist` }).click();
  }
  await openBulkFilters(page);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Create cases' }).click();
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });

  const disposition = page.getByLabel('Set case state');
  await holdBrowserLocalReads(page, 750);
  await disposition.evaluate((element) => {
    const select = element as HTMLSelectElement;
    for (const value of ['suspicious', 'confirmed_abuse']) {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await expect(disposition).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Marked 2 selected cases as Suspicious' }).first()).toBeVisible();

  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 2,
    minimumRevision: before.manifest.revision + 1,
  });
  expect(committed.manifest.revision).toBe(before.manifest.revision + 1);
  expect(committed.records.map((item) => item.value.disposition)).toEqual(['suspicious', 'suspicious']);
});

for (const view of ['table', 'cockpit', 'batch'] as const) {
  test(`a stale Bulk ${view} cannot replace a classification saved in another tab`, async ({ context, page }) => {
    const domain = 'two-tab.example';
    const open = async (tab: Page) => {
      await tab.route('**/api/lookup?*', route => route.fulfill({ json: {
        availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      } }));
      await tab.goto('/bulk');
      await runBulkScan(tab, [domain]);
      await selectBulkResultView(tab, 'List');
      return tab.getByRole('combobox', { name: `Disposition for ${domain}`, exact: true });
    };
    const shown = await open(page);
    await page.getByRole('button', { name: `Create case for ${domain}`, exact: true }).click();
    await expect(shown).toHaveValue('unreviewed');
    const created = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    const peer = await context.newPage();
    try {
      await (await open(peer)).selectOption('confirmed_abuse');
      const reviewed = await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 1, minimumRevision: created.manifest.revision + 1 });
      await page.bringToFront();
      let control = shown;
      if (view === 'cockpit') {
        await selectBulkResultView(page, 'Review');
        control = page.getByRole('combobox', { name: 'Case disposition', exact: true });
      } else if (view === 'batch') {
        await page.getByRole('button', { name: `Add ${domain} to shortlist` }).click();
        await openBulkFilters(page);
        control = page.getByLabel('Set case state');
      }
      if (view !== 'batch') await expect(control).toHaveValue('unreviewed');
      await control.selectOption('false_positive');
      await expect(page.getByRole('status').filter({ hasText: 'current values are now shown' }).first()).toBeVisible();
      if (view !== 'batch') await expect(control).toHaveValue('confirmed_abuse');
      const unchanged = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
      expect(unchanged.manifest.revision).toBe(reviewed.manifest.revision);
      expect(unchanged.records[0]!.value.disposition).toBe('confirmed_abuse');
      // The next choice is made with the newer classification on screen.
      await control.selectOption('false_positive');
      const changed = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: reviewed.manifest.revision + 1 });
      expect(changed.records[0]!.value.disposition).toBe('false_positive');
    } finally {
      await peer.close();
    }
  });
}

for (const view of ['table', 'cockpit', 'batch'] as const) {
  test(`a stale Bulk ${view} does not add its observation to a Case created in another tab`, async ({ context, page }) => {
    const domain = 'two-tab-create.example';
    const open = async (tab: Page, registrar: string, fetchedAt: string) => {
      await tab.route('**/api/lookup?*', route => route.fulfill({ json: {
        availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrarName: registrar },
        diagnostics: { version: 7, rdap: { status: 'success', fetchedAt }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      } }));
      await tab.goto('/bulk');
      await runBulkScan(tab, [domain]);
      await selectBulkResultView(tab, 'List');
    };
    const createInTable = (tab: Page) => tab.getByRole('button', { name: `Create case for ${domain}`, exact: true });
    await open(page, 'First registrar', '2026-08-02T00:00:00.000Z');
    await expect(createInTable(page)).toBeVisible();
    const peer = await context.newPage();
    try {
      await open(peer, 'Second registrar', '2026-08-01T00:00:00.000Z');
      await createInTable(peer).click();
      const created = await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 1 });
      await page.bringToFront();
      if (view === 'table') await createInTable(page).click();
      else if (view === 'cockpit') {
        await selectBulkResultView(page, 'Review');
        await page.getByRole('button', { name: 'Create case', exact: true }).click();
      } else {
        await page.getByRole('button', { name: `Add ${domain} to shortlist` }).click();
        await openBulkFilters(page);
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: 'Create cases', exact: true }).click();
      }
      await expect(page.getByRole('status').filter({ hasText: view === 'batch' ? '1 rejected' : 'saved after this view was read' }).first()).toBeVisible();
      const unchanged = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
      expect(unchanged.manifest.revision).toBe(created.manifest.revision);
      expect(unchanged.records).toEqual(created.records);
      // The Case from the other tab is now listed here instead of the offer to create one.
      if (view === 'cockpit') await expect(page.getByRole('combobox', { name: 'Case disposition', exact: true })).toHaveValue('unreviewed');
      else await expect(createInTable(page)).toHaveCount(0);
    } finally {
      await peer.close();
    }
  });
}

test('keeps mobile Bulk review focused while making secondary tools discoverable', {
  tag: ['@analyst-journey', '@journey-bulk-peer-triage'],
}, async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: 'registered',
          confidence: 'high',
          nameservers: ['ns1.mobile-review.example'],
          hasMx: true,
          hasSpf: true,
          hasDmarc: false,
        },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  const domains = ['mobile-one.example', 'mobile-two.example', 'mobile-three.example'];
  await runBulkScan(page, domains);

  const workspaceToggle = page.getByRole('button', { name: /^Sessions\b/u });
  await expect(workspaceToggle).toHaveAttribute('aria-expanded', 'false');
  const savedSessionsHeading = page.locator('#bulk-sessions-title');
  await expect(savedSessionsHeading).toHaveCount(0);
  await openBulkWorkspaceTools(page);
  await expect(savedSessionsHeading).toBeVisible();
  await workspaceToggle.click();
  await expect(savedSessionsHeading).toHaveCount(0);

  const resultView = page.getByRole('group', { name: 'Bulk result view' });
  await expect(resultView.getByRole('button', { name: 'List', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.results-table')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Review one result' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(6_000);

  await expect(page.getByRole('combobox', { name: 'Source coverage', exact: true })).toHaveCount(0);
  await openBulkFilters(page);
  const firstRow = page.locator('.results-table tbody tr').first();
  const websiteCell = firstRow.locator('td[data-label="Website"]'), registrarCell = firstRow.locator('td[data-label="Registrar"]');
  await expect(websiteCell).toBeVisible();
  await expect(registrarCell).toBeHidden();
  await firstRow.getByRole('button', { name: `Show details for ${domains[0]}` }).click();
  await expect(registrarCell).toBeVisible();
  await expect(websiteCell).toHaveText('Not collected · MX+SPF', { useInnerText: true });
  const riskToggle = firstRow.getByLabel(`Risk factors for ${domains[0]}:`);
  await riskToggle.click();
  const explanation = page.getByRole('region', { name: `Risk explanation for ${domains[0]}`, exact: true });
  await expect(explanation).toBeVisible();
  for (const width of [320, 768, 1024, 1250, 1280, 1440, 393]) {
    await page.setViewportSize({ width, height: 852 });
    const facts = await explanation.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const row = element.closest('tr')!.previousElementSibling!;
      const website = row.querySelector('td[data-label="Website"]')!;
      const cell = website.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(website);
      return {
        width: rect.width,
        share: rect.width / row.getBoundingClientRect().width,
        separate: cell.bottom <= rect.top && cell.width > 0,
        textFits: [...range.getClientRects()].every(line => line.left >= cell.left - 1 && line.right <= cell.right + 1),
        caseRight: row.querySelector('td[data-label="Case"]')!.getBoundingClientRect().right,
        action: row.querySelector('[data-open-lookup]')!.getBoundingClientRect().right,
      };
    });
    expect(facts.width).toBeGreaterThan(Math.min(width - 128, 270));
    expect(facts.share).toBeGreaterThan(0.85);
    expect(facts.separate && facts.textFits).toBe(true);
    expect(facts.action).toBeLessThan(width);
    if (width >= 1280) expect(facts.caseRight).toBeLessThanOrEqual(width);
    await expectNoHorizontalOverflow(page);
  }
  await riskToggle.click();

  await selectBulkResultView(page, 'Review');
  await expect(page.getByRole('region', { name: 'Review one result' })).toBeVisible();
  await expect(page.locator('.results-table')).toHaveCount(0);

  await selectBulkResultView(page, 'Analysis');
  await expect(page.getByRole('button', { name: /Result distribution/u })).toHaveCount(0);
  const mailExposure = page.locator('section.mail-review');
  await expect(mailExposure).toHaveCount(0);
  const mailExposureToggle = page.getByRole('button', { name: /Mail exposure/u });
  await mailExposureToggle.click();
  await expect(mailExposureToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(mailExposure).toHaveCount(1);
  await expect(mailExposure).toBeVisible();

  await expectNoHorizontalOverflow(page);
  await expectNoHorizontalScrollContainers(page.locator('#results'));
});

test('keeps an expected missing registry protocol out of limited Bulk outcomes', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const hasNoMachineRegistryService = domain.endsWith('.gt');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: 'registered',
          confidence: 'high',
          registrar: { name: 'Example Registrar' },
        },
        diagnostics: {
          version: 7,
          rdap: { status: hasNoMachineRegistryService ? 'unsupported' : 'complete' },
          whois: { status: 'unsupported' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await runBulkScan(page, ['example.dev', 'example.gt', 'example.com']);
  await openBulkFilters(page);

  const outcomes = page.locator('.outcomes');
  await expect(page.getByRole('region', { name: /^Completed scan:/u })).toContainText('2 of 3 complete');
  await expect(outcomes.locator('div', { hasText: 'Limited' })).toContainText('1');
  const sourceCoverage = page.getByRole('combobox', { name: 'Source coverage', exact: true });
  await sourceCoverage.selectOption('complete');
  await selectBulkResultView(page, 'Review');
  await expect(page.getByRole('region', { name: 'Review one result' })).toContainText(
    'WHOIS: unsupported (no IANA-published service)',
  );
  await page.getByRole('button', { name: 'Next unresolved' }).click();
  const officialLookup = page.getByRole('region', { name: 'Review one result' }).getByRole('link', { name: /Open official registry lookup/ });
  await expect(officialLookup).toHaveAttribute('href', 'https://www.gt/sitio/');
  await expect(officialLookup).toHaveAttribute('rel', /\bnoreferrer\b/);
  await expect(page.getByRole('region', { name: 'Review one result' })).toContainText('The domain is not added to this link');

  await sourceCoverage.selectOption('limited');
  await selectBulkResultView(page, 'List');
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.results-table tbody tr')).toContainText('example.com');
});

test('supports focused review and an evidence-qualified two-domain comparison', async ({ page }) => {
  // This scenario deliberately covers IndexedDB writes, two downloads, the
  // desktop workbench, and its final mobile disclosure state in one retained
  // workflow. Give that integration path the suite's established slow budget
  // rather than letting parallel browser load consume its final assertions.
  test.slow();
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const left = domain.startsWith('left');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: 'registered',
          confidence: 'high',
          registrar: { name: left ? 'First Registrar' : 'Second Registrar' },
          nameservers: left ? ['ns1.shared.example'] : ['ns2.separate.example'],
          hasMx: left,
          hasNullMx: !left,
          hasSpf: left,
          hasDmarc: false,
          webCollectionQuality: capturedWebCollectionQuality('complete', 'not_collected'),
          dns: {
            status: 'success',
            records: { a: [], aaaa: [], cname: [], caa: [] },
          },
          bulkComparison: {
            version: 1,
            technology: {
              state: 'success',
              ids: left ? ['fixture-cms', 'shared-edge'] : ['fixture-commerce', 'shared-edge'],
              truncated: false,
            },
            tls: {
              state: 'success',
              issuerLabel: left ? 'CN=Fixture Authority One' : 'CN=Fixture Authority Two',
              spkiSha256: left ? 'a'.repeat(64) : 'b'.repeat(64),
            },
          },
        },
        diagnostics: {
          version: 7,
          rdap: { status: left ? 'complete' : 'partial' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await runBulkScan(page, ['left-review.example', 'right-review.example']);
  await selectBulkResultView(page, 'Review');

  const cockpit = page.getByRole('region', { name: 'Review one result' });
  await expect(cockpit).toContainText('1 of 2');
  const markReviewed = cockpit.getByRole('button', { name: 'Mark reviewed' });
  await expect(markReviewed).not.toHaveAttribute('aria-keyshortcuts');
  await cockpit.getByRole('button', { name: 'Enable shortcuts' }).click();
  await expect(markReviewed).toHaveAttribute('aria-keyshortcuts', 'Alt+R');
  const inspectLeft = cockpit.getByRole('button', { name: 'Inspect retained left-review.example', exact: true });
  const inspectRight = cockpit.getByRole('button', { name: 'Inspect retained right-review.example', exact: true });
  await inspectLeft.click();
  await cockpit.getByRole('button', { name: 'Back to queue', exact: true }).click();
  await inspectRight.focus();
  const beforeShortcut = await readBrowserLocalCollection(page, 'bulk_review');
  await page.keyboard.press('Alt+r');
  await expect(inspectRight).toBeFocused();
  await expect(cockpit.locator('.result-queue li').filter({ hasText: 'left-review.example' })).toContainText(/\bunreviewed\b/iu);
  await expect(cockpit.locator('.result-queue li').filter({ hasText: 'right-review.example' })).toContainText(/\bunreviewed\b/iu);
  expect(await readBrowserLocalCollection(page, 'bulk_review')).toEqual(beforeShortcut);
  await inspectRight.click();
  await markReviewed.focus();
  await page.keyboard.press('Alt+r');
  await expect(cockpit.locator('.review-state')).toHaveText(/^reviewed$/iu);
  await expect(cockpit.locator('.result-queue li').filter({ hasText: 'left-review.example' })).toContainText(/\bunreviewed\b/iu);
  const afterShortcut = await readBrowserLocalCollection(page, 'bulk_review', { minimumRecords: 1 });
  expect(afterShortcut.records.map(record => record.value)).toMatchObject([
    { kind: 'row', domain: 'right-review.example', state: 'reviewed' },
  ]);
  await cockpit.getByRole('button', { name: 'Previous unresolved' }).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(cockpit.getByRole('heading', { name: 'left-review.example', exact: true })).toBeVisible();
  // Option changes the character on some layouts, but not the physical key.
  expect(await cockpit.evaluate(element => {
    const event = new KeyboardEvent('keydown', { key: '®', code: 'KeyR', altKey: true, bubbles: true, cancelable: true });
    element.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!.dispatchEvent(event);
    return event.defaultPrevented;
  })).toBe(true);
  await expect(cockpit.locator('.review-state')).toHaveText(/^reviewed$/iu);
  await inspectRight.click();
  await expect(cockpit.getByRole('heading', { name: 'right-review.example', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/bulk/u);
  const monitorName = cockpit.getByLabel('Monitor list for the current row');
  await monitorName.focus();
  expect(await monitorName.evaluate(element => {
    const event = new KeyboardEvent('keydown', { key: '®', code: 'KeyR', altKey: true, bubbles: true, cancelable: true });
    element.dispatchEvent(event); return event.defaultPrevented;
  })).toBe(false);
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }]) {
    expect(await markReviewed.evaluate((element, flags) => {
      const event = new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', altKey: true, bubbles: true, cancelable: true, ...flags });
      element.dispatchEvent(event); return event.defaultPrevented;
    }, extra)).toBe(false);
  }
  await cockpit.getByRole('button', { name: 'Disable shortcuts' }).click();
  await expect(markReviewed).not.toHaveAttribute('aria-keyshortcuts');
  await expect(cockpit.getByText('Local check age')).toBeVisible();
  await cockpit.getByRole('button', { name: 'Create case' }).click();
  await expect(cockpit.getByLabel('Case disposition')).toBeEnabled();
  await cockpit.getByLabel('Case disposition').selectOption('suspicious');
  await expect(cockpit.getByRole('status')).toContainText('Marked right-review.example as Suspicious');
  await cockpit.getByLabel('Monitor list for the current row').fill('Focused review');
  await cockpit.getByRole('button', { name: 'Save current to Monitor' }).click();
  await expect(cockpit.getByRole('status')).toContainText('Saved right-review.example to Focused review');
  const storedCase = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]?.value;
  expect(storedCase).toMatchObject({ domain: 'right-review.example', disposition: 'suspicious' });
  const storedWatchlist = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  expect(storedWatchlist.records[0]?.value?.results?.[0]).toMatchObject({ domain: 'right-review.example' });

  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Domain comparison\b/u }).click();
  await page.getByRole('button', { name: /^Mail exposure\b/u }).click();
  const comparison = page.getByRole('region', { name: 'Two-domain comparison' });
  await expect(comparison.locator('svg')).toHaveCount(0);
  await expect(comparison.getByRole('table', { name: 'Exact retained values, source states, and derived field deltas' })).toBeVisible();
  await expect(comparison).toContainText('First Registrar');
  await expect(comparison).toContainText('Second Registrar');
  await expect(comparison.getByText('different', { exact: true }).first()).toBeVisible();
  await expect(comparison.getByText('Not recorded in compact evidence', { exact: true }).first()).toBeVisible();
  await expect(comparison.getByText('not_recorded', { exact: true }).first()).toBeVisible();
  const technologyRow = comparison.getByRole('row', { name: /Technology Technology identifiers/u });
  await expect(technologyRow).toContainText('fixture-cms, shared-edge');
  await expect(technologyRow).toContainText('fixture-commerce, shared-edge');
  await expect(technologyRow).toContainText('Exact source state complete');
  await expect(technologyRow).toContainText('Comparison state different');
  const issuerRow = comparison.getByRole('row', { name: /Certificate TLS issuer label/u });
  await expect(issuerRow).toContainText('CN=Fixture Authority One');
  await expect(issuerRow).toContainText('CN=Fixture Authority Two');
  await expect(issuerRow.locator('.exact-value mark').first()).toBeVisible();
  await expect(comparison.locator('tr:not([data-state="different"]) .exact-value mark')).toHaveCount(0);
  await expect(comparison.getByRole('row', { name: /Certificate TLS public-key fingerprint/u })).toBeVisible();
  await expect(comparison.getByText('Evidence freshness')).toBeVisible();
  // Neither response gave an overall time, so the times they were received must not date the comparison.
  await expect(comparison.locator('time')).toHaveCount(0);
  await expect(comparison.getByRole('link', { name: 'View result row' })).toHaveCount(56);

  const downloadPromise = page.waitForEvent('download');
  await comparison.getByRole('button', { name: 'Export comparison' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^whoisleuth-domain-comparison-/u);
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported).toMatchObject({
    schema: 'whoisleuth.domain-comparison',
    comparison: {
      version: 3,
      leftDomain: expect.any(String),
      rightDomain: expect.any(String),
      observedAt: null,
      freshness: { state: 'unknown' },
    },
  });
  expect(exported.integrity.digestSha256).toMatch(/^sha256:[a-f0-9]{64}$/u);

  const mailReview = page.getByRole('region', { name: 'Lookalike mail exposure' });
  await expect(mailReview.getByText('Authentication gap', { exact: true })).toBeVisible();
  await expect(mailReview.getByText('Null MX', { exact: true })).toBeVisible();
  await expect(mailReview).toContainText('No SMTP connection');
  const mailDownloadPromise = page.waitForEvent('download');
  await mailReview.getByRole('button', { name: 'Export review' }).click();
  const mailDownload = await mailDownloadPromise;
  expect(mailDownload.suggestedFilename()).toMatch(/^whoisleuth-mail-exposure-/u);
  const mailExport = JSON.parse(await readFile((await mailDownload.path())!, 'utf8'));
  expect(mailExport).toMatchObject({
    schema: 'whoisleuth.bulk-mail-exposure',
    report: {
      counts: {
        mail_auth_gap: 1,
        null_mx: 1,
      },
    },
  });
  expect(mailExport.integrity.digestSha256).toMatch(/^sha256:[a-f0-9]{64}$/u);

  await page.setViewportSize({ width: 393, height: 852 });
  const exactTable = comparison.getByRole('table', { name: 'Exact retained values, source states, and derived field deltas' });
  await expect(exactTable).toBeVisible();
  await expect(technologyRow).toBeVisible();
  await expect(technologyRow).toContainText('fixture-cms, shared-edge');
  await expect(technologyRow).toContainText('fixture-commerce, shared-edge');
  await expect(technologyRow).toContainText('Exact source state complete');
  await expect(technologyRow).toContainText('Comparison state different');
  expect(await pseudoContent(technologyRow.locator('td').nth(0), '::before')).toContain('left-review.example');
  expect(await pseudoContent(technologyRow.locator('td').nth(1), '::before')).toContain('right-review.example');
  expect(await pseudoContent(technologyRow.locator('td').nth(2), '::before')).toContain('Delta');
  await expectNoHorizontalOverflow(page);
  await expectNoHorizontalScrollContainers(comparison);
  await expectNoHorizontalScrollContainers(mailReview);
  const mobileEvidenceLink = technologyRow.getByRole('link', { name: 'View result row' }).first();
  await expect(mobileEvidenceLink).toBeVisible();
  await expect(mobileEvidenceLink).toHaveAttribute('href', '#bulk-result-0');
  expect((await boundingBox(mobileEvidenceLink)).height).toBeGreaterThanOrEqual(44);
  await mobileEvidenceLink.focus();
  await expect(mobileEvidenceLink).toBeFocused();
  await mobileEvidenceLink.click();
  // The link keeps its retained href, but opening it focuses that exact result instead of navigating by index.
  await expect(page.locator('#bulk-result-0')).toBeFocused();
  await expect(page.locator('#bulk-result-0')).toContainText('left-review.example');
  await expect(page).not.toHaveURL(/#bulk-result-/u);
  await expectNoHorizontalOverflow(page);
  await expectNoHorizontalScrollContainers(page.locator('#results'));
});

test('persists named review views and per-domain review state without restarting collection', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: 'registered',
          confidence: 'high',
        },
        diagnostics: {
          version: 7,
          rdap: { status: domain.startsWith('limited') ? 'partial' : 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  await runBulkScan(page, ['limited-review.example', 'complete-review.example']);
  await expect(page.getByLabel('Review state for limited-review.example')).toHaveValue('unreviewed');
  await openBulkWorkspaceTools(page, 'review');

  await page.getByLabel('Review state for limited-review.example').selectOption('reviewing');
  await expect(page.getByRole('region', { name: 'Undo analyst change' })).toContainText('limited-review.example');
  await page.getByRole('region', { name: 'Undo analyst change' }).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByLabel('Review state for limited-review.example')).toHaveValue('unreviewed');
  await page.getByLabel('Review state for limited-review.example').selectOption('reviewing');
  await openBulkFilters(page);
  await page.getByRole('combobox', { name: 'Source coverage', exact: true }).selectOption('limited');
  await page.getByLabel('Filter by review state').selectOption('reviewing');
  await openBulkWorkspaceTools(page, 'review');
  await page.getByLabel('New view name').fill('Limited active review');
  await page.getByRole('button', { name: 'Save current view' }).click();
  await expect(page.getByRole('status', { name: 'Bulk review action status', exact: true })).toContainText(/Saved.*Limited active review/u);

  const stored = await readBrowserLocalCollection(page, 'bulk_review', { minimumRecords: 2 });
  expect(JSON.stringify(stored.records)).not.toContain('availability');
  expect(stored.records.map((record) => record.value.kind).sort()).toEqual(['preset', 'row']);
  const presetRecord = stored.records.find((record) => record.value.kind === 'preset');
  if (presetRecord?.value.kind !== 'preset') throw new Error('The saved Bulk review preset is missing.');
  expect(presetRecord.value.view).toMatchObject({
    sourceFilter: 'limited',
    reviewStateFilter: 'reviewing',
  });

  await page.reload();
  await openBulkWorkspaceTools(page, 'review');
  await page.getByLabel('Saved view for Bulk review').selectOption({ label: 'Limited active review' });
  await page.getByRole('button', { name: 'Load view' }).click();
  await expect(page.getByLabel('Filter by review state')).toHaveValue('reviewing');
  await expect(page.locator('.results-table')).toHaveCount(0);
  await expect(page.getByRole('status', { name: 'Bulk review action status', exact: true })).toContainText('No scan was started');

  await page.setViewportSize({ width: 390, height: 844 });
  await openBulkWorkspaceTools(page, 'review');
  await expectNoHorizontalOverflow(page);
});

test('a malformed successful response remains an explicit failure in exports and retained monitoring state', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ availability: 'registered', diagnostics: {} }),
  }));

  await runBulkScan(page, ['malformed-response.example'], { failed: 1 });
  await openBulkFilters(page);
  const row = page.locator('.results-table tbody tr');
  await expect(page.locator('.filters button', { hasText: 'errors' }).locator('span')).toHaveText('1');
  await expect(row.locator('.state')).toHaveText(/^error$/iu);
  expect(await row.locator('.state').evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--danger)';
    document.body.append(probe);
    const matches = getComputedStyle(element).color === getComputedStyle(probe).color;
    probe.remove();
    return matches;
  })).toBe(true);
  await expect(row.locator('td[data-label="Domain"]')).toContainText('Bulk lookup returned an invalid response.');

  await openBulkOutput(page);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  const csv = await readFile(path!, 'utf8');
  expect(csv).toContain('malformed-response.example');
  expect(csv).toContain('Bulk lookup returned an invalid response.');
  expect(csv).not.toContain('malformed-response.example,,,,,unknown');
  expect(csv.split('\n')[0]).toContain('opportunity,opportunity_model_version');

  await page.getByLabel('Watchlist name').fill('Invalid response audit');
  await page.getByRole('button', { name: 'Save to Monitor' }).click();
  await page.getByRole('region', { name: 'Review Monitor membership' }).getByRole('button', { name: 'Confirm snapshot replacement', exact: true }).click();
  await expect(page.locator('.save-watchlist').getByRole('status')).toHaveText(
    'Saved 1 explicitly reviewed result to Invalid response audit.',
    { timeout: 10_000 },
  );
  const retained = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  expect(retained.records[0]?.value?.results?.[0]).toMatchObject({
    domain: 'malformed-response.example',
    availability: 'error',
  });
});

test('results stay a sortable table at desktop width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const domains = invalidDomains(5);
  await runBulkScan(page, domains, { failed: domains.length });
  await openBulkFilters(page);

  const thead = page.locator('.results-table thead');
  const theadBox = await boundingBox(thead);
  expect(theadBox.height).toBeGreaterThan(10);

  const riskHeader = page.locator('.results-table th', { has: page.getByRole('button', { name: /^Risk/ }) });
  await expect(riskHeader).toHaveAttribute('aria-sort', 'descending');
  await riskHeader.getByRole('button').click();
  await expect(riskHeader).toHaveAttribute('aria-sort', 'ascending');

  for (const header of ['Registration', 'Website', 'Registrar', 'Mutation']) {
    await expect(page.locator('.results-table th', { has: page.getByRole('button', { name: new RegExp(`^${header}`) }) })).toBeVisible();
  }
  await expect(page.getByLabel('Desktop result sort')).toHaveValue('risk');
  await expect(page.getByLabel('Order')).toHaveValue('1');

  await expect(page.locator('.results-table tbody tr')).toHaveCount(domains.length);
  await expectNoHorizontalOverflow(page);
});

test('sorts complete results by registration, confidence, website, registrar, and mutation evidence', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const evidence = {
      'charlie.example': { state: 'registered', confidence: 'low', activityStatus: 'inactive', registrar: { name: 'Zulu Registrar' } },
      'alpha.example': { state: 'available', confidence: 'high', activityStatus: 'active', registrar: { name: 'Alpha Registrar' } },
      'bravo.example': { state: 'registered', confidence: 'medium', activityStatus: 'parked', registrar: { name: 'Middle Registrar' } },
    }[domain] || {};
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, ...evidence },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }),
    });
  });

  await runBulkScan(page, ['charlie.example', 'alpha.example', 'bravo.example']);
  await openBulkFilters(page);
  const domains = () => page.locator('.results-table tbody td[data-label="Domain"] strong').allTextContents();
  await expect(page.getByRole('region', { name: 'Risk and opportunity matrix' })).toHaveCount(0);
  await expect(page.locator('#bulk-triage-plot')).toHaveCount(0);
  await expect(page.locator('.results-table tbody tr')).toHaveCount(3);

  await page.getByLabel('Desktop result sort').selectOption('registrar');
  await expect.poll(domains).toEqual(['alpha.example', 'bravo.example', 'charlie.example']);

  await page.getByLabel('Desktop result sort').selectOption('confidence');
  await expect(page.getByLabel('Order')).toHaveValue('-1');
  await expect.poll(domains).toEqual(['alpha.example', 'bravo.example', 'charlie.example']);

  await page.getByLabel('Desktop result sort').selectOption('activity');
  await page.getByLabel('Order').selectOption('-1');
  await expect.poll(domains).toEqual(['bravo.example', 'alpha.example', 'charlie.example']);

  await page.locator('#result-filters-toggle').click();
  await page.getByRole('button', { name: /^Registration/ }).click();
  await expect.poll(domains).toEqual(['alpha.example', 'bravo.example', 'charlie.example']);

  await page.setViewportSize({ width: 390, height: 844 });
  await openBulkFilters(page);
  await expect(page.getByLabel('Mobile result sort')).toBeVisible();
  await expect(page.getByLabel('Order')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('keeps partial Bulk Risk evidence inconclusive and outside the comparable sort cohort', async ({ page }) => {
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const limited = domain === 'partial-risk.example';
    const incompleteWeb = domain === 'partial-web.example';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high',
          webCollectionQuality: { version: 1, page: 'complete', favicon: incompleteWeb ? 'unknown' : 'complete', combined: incompleteWeb ? 'partial' : 'complete' } },
        diagnostics: {
          version: 7,
          rdap: { status: limited ? 'partial' : 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  await runBulkScan(page, ['partial-risk.example', 'settled-risk.example', 'partial-web.example']);
  await openBulkFilters(page);
  const partial = page.locator('.results-table tbody tr', { hasText: 'partial-risk.example' });
  const settled = page.locator('.results-table tbody tr', { hasText: 'settled-risk.example' });
  const web = page.locator('.results-table tbody tr', { hasText: 'partial-web.example' });
  await expect(settled.locator('td[data-label="Risk"]')).toContainText('Low priority');
  await expect(partial.locator('td[data-label="Risk"]')).toContainText('Inconclusive');
  await expect(partial.locator('td[data-label="Risk"]')).not.toContainText('Low priority');
  await expect(web.locator('td[data-label="Risk"]')).toContainText('Inconclusive');
  await expect(web.locator('td[data-label="Risk"]')).not.toContainText('Low priority');
  await expect(page.getByText(/Risk sorting compares 1 of 3 rows/u)).toBeVisible();
  await expect(page.getByText(/2 incompatible or inconclusive rows sort last/u)).toBeVisible();
  await expect(page.locator('.results-table tbody td[data-label="Domain"] strong')).toHaveText([
    'settled-risk.example',
    'partial-risk.example',
    'partial-web.example',
  ]);
  await partial.getByRole('button', { name: /Risk factors/u }).click();
  await expect(page.getByRole('region', { name: 'Risk explanation for partial-risk.example' })).toContainText(/source evidence is partial or unavailable/u);
  await web.getByRole('button', { name: /Risk factors/u }).click();
  await expect(page.getByRole('region', { name: 'Risk explanation for partial-web.example' })).toContainText('Incomplete or unknown web collection; score is not comparable.');
});

test('keeps the current queue, results, filters, sort, and page during console navigation only', async ({ page }) => {
  const domains = invalidDomains(101);
  // Load the deferred controls against one result before the intentionally
  // large result DOM is present so snapshot collection cannot consume the
  // product deadline.
  await runBulkScan(page, [domains[0]!], { failed: 1 });
  await openBulkFilters(page);
  await runBulkScan(page, domains, { failed: domains.length });
  await openBulkFilters(page);
  await page.locator('.filters').getByRole('button', { name: /^Errors / }).click();
  await page.getByLabel('Desktop result sort').selectOption('domain');
  await page.getByLabel('Order').selectOption('-1');
  await page.getByRole('navigation', { name: 'Bulk result pages' }).getByRole('button', { name: 'Next' }).click();

  const consoleNavigation = page.locator('#console-navigation');
  await consoleNavigation.getByRole('link', { name: /^Dashboard/ }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await consoleNavigation.getByRole('link', { name: /^Bulk/ }).click();
  await expect(page.getByRole('heading', { name: 'Bulk', exact: true })).toBeVisible();
  await openBulkFilters(page);

  await expect(page.locator('#domains')).toHaveValue(domains.join('\n'));
  await expect(page.getByLabel('Desktop result sort')).toHaveValue('domain');
  await expect(page.getByLabel('Order')).toHaveValue('-1');
  await expect(page.getByRole('navigation', { name: 'Bulk result pages' })).toContainText('Page 2 of 2');
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.filters').getByRole('button', { name: /^Errors / })).toHaveClass(/active/);

  await page.reload();
  // A hard reload deliberately discards the in-memory session. Under the
  // four-shard suite the authenticated shell can still be resolving its
  // bounded session check when the default assertion deadline expires.
  await expect(page.locator('#domains')).toHaveValue('', { timeout: 15_000 });
  await expect(page.locator('.results-table')).toHaveCount(0);
});

test('Case presence, incident choice and the coverage filter use the loaded exact-domain grouping', async ({ page }, testInfo) => {
  const at = '2026-08-01T00:00:00.000Z';
  const single = createCase({ domain: 'one-case.example' }, at);
  const first = { ...createCase({ domain: 'two-cases.example' }, at), id: 'two-cases-first', title: 'First incident' };
  const second = { ...createCase({ domain: 'two-cases.example' }, at), id: 'two-cases-second', title: 'Second incident' };
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [single, first, second] }) });
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    // Only skipped sources are recorded for this row: no completed outcome.
    const skipped = domain === 'skipped-only.example';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      // Without a completed source, no registration state is claimed for the skipped-only row.
      availability: { applicable: true, domain, state: skipped ? 'unknown' : 'registered', confidence: skipped ? 'low' : 'high' },
      diagnostics: { version: 7, rdap: { status: skipped ? 'skipped' : 'complete' }, whois: { status: 'skipped' }, availability: { status: skipped ? 'disabled' : 'complete' } },
    }) });
  });
  await runBulkScan(page, ['none.example', 'one-case.example', 'two-cases.example', 'skipped-only.example']);
  const row = (domain: string) => page.locator('tr').filter({ has: page.getByText(domain, { exact: true }) });
  await expect(page.getByRole('button', { name: 'Create case for none.example', exact: true })).toBeVisible();
  await expect(row('one-case.example').getByRole('combobox', { name: 'Disposition for one-case.example' })).toBeVisible();
  await expect(row('one-case.example').getByLabel('Incident Case')).toHaveCount(0);
  await expect(row('one-case.example').getByRole('link', { name: 'Open case for one-case.example' }))
    .toHaveAttribute('href', `/cases?case=${encodeURIComponent(single.id)}`);
  const caseLink = row('one-case.example').getByRole('link', { name: 'Open case for one-case.example' });
  await row('one-case.example').getByRole('checkbox', { name: 'Mark one-case.example' }).check();
  await caseLink.click();
  await expect(page.getByRole('navigation', { name: 'Case sections', exact: true })).toBeVisible();
  await page.goBack();
  await expect(caseLink).toBeFocused();
  await expect(row('one-case.example').getByRole('checkbox', { name: 'Mark one-case.example' })).toBeChecked();
  // Two independent incidents need an explicit choice before a disposition is shown.
  const picker = row('two-cases.example').getByLabel('Incident Case');
  await expect(picker).toBeVisible();
  await expect(row('two-cases.example').getByRole('combobox', { name: 'Disposition for two-cases.example' })).toHaveCount(0);
  await picker.selectOption('two-cases-second');
  await expect(row('two-cases.example').getByRole('combobox', { name: 'Disposition for two-cases.example' })).toBeVisible();
  // A row with only skipped sources is not in the completed coverage group.
  await openBulkFilters(page);
  const coverage = page.getByRole('combobox', { name: 'Source coverage', exact: true });
  await expect(coverage.locator('option')).toHaveText(['Any coverage', 'A completed source, none limited', 'At least one limited source', 'No usable source outcome recorded']);
  await coverage.selectOption('complete');
  await expect(row('skipped-only.example')).toHaveCount(0);
  await expect(row('one-case.example')).toHaveCount(1);
  await coverage.selectOption('unrecorded');
  await expect(row('skipped-only.example')).toHaveCount(1);
  await expect(row('one-case.example')).toHaveCount(0);
  await expect(page.getByText('0 marked · 1 outside this view')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare up to 4' })).toHaveCount(0);
  await coverage.selectOption('');
  await expect(page.getByText('1 marked', { exact: true })).toBeVisible();
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1250, 'light'], [1280, 'light'], [1280, 'dark'], [1440, 'dark'], [1600, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    const single = row('one-case.example');
    if (width === 320 && theme === 'light') {
      await expect(single.getByText('Case: Unreviewed', { exact: true })).toBeVisible();
      await single.getByRole('button', { name: 'Show details for one-case.example' }).click();
    }
    const disposition = single.getByRole('combobox', { name: 'Disposition for one-case.example' });
    await expectOptionTextFits(disposition, 'all');
    await expectOptionTextFits(single.getByLabel('Review state for one-case.example'), 'all');
    const actions = single.getByRole('button', { name: 'Value actions for Website · one-case.example' });
    const risk = row('skipped-only.example').getByRole('button', { name: 'Risk factors for skipped-only.example: Inconclusive' });
    for (const control of [actions, risk]) {
      await expect(control).toBeVisible();
      expect(await control.evaluate(button => {
        const text = document.createRange();
        text.selectNodeContents(button);
        return text.getClientRects().length;
      })).toBe(1);
    }
    // A desktop list scrolls independently; focusing the field must reveal the entire control.
    await disposition.focus();
    await expect(disposition).toBeFocused();
    const clipped = await disposition.evaluate(select => {
      const table = select.closest('.results-table')!.getBoundingClientRect();
      const domain = select.closest('tr')!.querySelector('td[data-label="Domain"]')!;
      const left = getComputedStyle(domain).position === 'sticky' ? domain.getBoundingClientRect().right : table.left;
      const control = select.getBoundingClientRect();
      return Math.max(left - control.left, control.right - table.right);
    });
    expect(clipped, `Disposition control clipped at ${width}px`).toBeLessThanOrEqual(1);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`bulk-case-grouping-${width}-${theme}.png`) });
  }
});

test('the two-domain comparison focuses on differences or unresolved rows without changing totals or the export', async ({ page }, testInfo) => {
  // Bravo has MX; alpha and charlie have a definite negative MX answer despite a failed DMARC query.
  await page.route('**/api/lookup?*', async route => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    const bravo = domain.startsWith('bravo');
    const dns = await collectDnsIntelligence(domain, {
      observedAt: () => '2026-07-20T00:00:00.000Z',
      resolvers: {
        resolve4: async () => ['192.0.2.1'],
        resolve6: async () => ['2001:db8::1'],
        resolveCname: async () => [],
        resolveNs: async () => ['ns1.shared.example'],
        resolveMx: async () => {
          if (!bravo) throw Object.assign(new Error('No MX answer'), { code: 'ENODATA' });
          return [{ priority: 10, exchange: 'mail.bravo.example' }];
        },
        resolveTxt: async hostname => {
          if (!bravo && hostname.startsWith('_dmarc.')) {
            throw Object.assign(new Error('DMARC query failed'), { code: 'ESERVFAIL' });
          }
          return [];
        },
        resolveCaa: async () => [],
      },
    });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      observedAt: bravo ? '2026-07-21T01:02:03.000Z' : '2026-07-20T00:00:00.000Z',
      availability: { applicable: true, domain, state: 'registered', confidence: 'high',
        registrar: { name: bravo ? 'Second Registrar' : 'First Registrar' }, nameservers: bravo ? ['ns2.separate.example'] : ['ns1.shared.example'],
        dns, hasMx: dns.hasMx, hasNullMx: dns.hasNullMx, hasSpf: dns.hasSpf, hasDmarc: dns.hasDmarc },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.getByRole('radio', { name: 'Deep', exact: true }).check();
  await runBulkScan(page, ['alpha-focus.example', 'bravo-focus.example']);
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Domain comparison\b/u }).click();
  const comparison = page.getByRole('region', { name: 'Two-domain comparison' });
  const show = comparison.getByRole('combobox', { name: 'Show rows' });
  const rows = comparison.locator('tbody tr');
  await expect(comparison.getByRole('table')).toBeVisible();
  await expect(comparison.locator('time')).toHaveText(['2026-07-20T00:00:00.000Z', '2026-07-21T01:02:03.000Z']);
  for (const [label, state] of [
    ['MX observed', 'different'], ['Null MX observed', 'equal'],
    ['A records', 'equal'], ['AAAA records', 'equal'], ['DMARC observed', 'unavailable'],
  ] as const) {
    await expect(rows.filter({ has: page.getByText(label, { exact: true }) })).toHaveAttribute('data-state', state);
  }
  const total = await rows.count();
  expect(total).toBeGreaterThan(0);
  await expect(show).toHaveValue('all');
  const summary = comparison.getByRole('group', { name: 'Comparison summary' });
  const summaryText = await summary.textContent();
  const states = await rows.evaluateAll(items => items.map(item => item.getAttribute('data-state')));
  expect(states).toContain('equal');
  expect(states).toContain('different');
  expect(states.some(state => ['conflicting', 'missing', 'not_recorded', 'unavailable'].includes(state ?? ''))).toBe(true);

  // Differences shows only recorded differences; totals stay, and the export still holds every row.
  await show.focus();
  await show.selectOption('differences');
  await expect(show).toBeFocused();
  const different = states.filter(state => state === 'different').length;
  await expect(rows).toHaveCount(different);
  expect(await rows.evaluateAll(items => items.every(item => item.getAttribute('data-state') === 'different'))).toBe(true);
  await expect(comparison.getByRole('status')).toHaveText(`Showing ${different} of ${total} rows. The export still contains every row.`);
  await expect(summary).toHaveText(summaryText!);
  const download = page.waitForEvent('download');
  await comparison.getByRole('button', { name: 'Export comparison' }).click();
  const exported = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(exported.comparison.rows).toHaveLength(total);
  expect(exported.comparison.observedAt).toBeNull();
  expect(exported.comparison.freshness.state).toBe('unknown');
  expect(exported.integrity.digestSha256).toMatch(/^sha256:[a-f0-9]{64}$/u);

  // Unresolved keeps each subtype with its source states, limitations and evidence links.
  await show.selectOption('unresolved');
  const unresolved = states.filter(state => ['conflicting', 'missing', 'not_recorded', 'unavailable'].includes(state ?? '')).length;
  await expect(rows).toHaveCount(unresolved);
  expect(await rows.evaluateAll(items => items.every(item => ['conflicting', 'missing', 'not_recorded', 'unavailable'].includes(item.getAttribute('data-state') ?? '')))).toBe(true);
  await expect(rows.first()).toContainText('Exact source state');
  await expect(rows.first()).toContainText('Comparison state');
  await expect(comparison.getByRole('link', { name: 'View result row' })).toHaveCount(unresolved * 2);
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await show.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    // The shell clips overflow, so also prove that no comparison content extends past the section edge.
    expect(await comparison.evaluate(section => {
      const edge = section.getBoundingClientRect().right;
      const cells = section.querySelectorAll('tbody td');
      return cells.length > 0 ? [...section.querySelectorAll('*')].filter(element => element.getBoundingClientRect().right > edge + 0.5).length : -1;
    })).toBe(0);
    if (captureVisualEvidenceEnabled()) await comparison.screenshot({ path: testInfo.outputPath(`bulk-comparison-focus-${width}-${theme}.png`) });
  }

  // A new pair starts again from All. With no recorded difference, Differences says that is not equivalence.
  await runBulkScan(page, ['alpha-focus.example', 'charlie-focus.example']);
  await selectBulkResultView(page, 'Analysis');
  const domainComparison = page.getByRole('button', { name: /^Domain comparison\b/u });
  if (await domainComparison.getAttribute('aria-expanded') === 'false') await domainComparison.click();
  await expect(comparison).toContainText('charlie-focus.example');
  await expect(show).toHaveValue('all');
  await show.selectOption('differences');
  await expect(rows).toHaveCount(0);
  await expect(comparison.getByRole('status')).toHaveText(/^No row is recorded as different\. That is not equivalence: \d+ rows? (?:is|are) unresolved\.$/u);
  await expectNoHorizontalOverflow(page);
});
