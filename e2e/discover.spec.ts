import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import { currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, failBrowserLocalManifestWrites, holdBrowserLocalReads, holdBrowserLocalTransaction, holdNextBrowserLocalCommitAcknowledgement, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { BASE_URL } from './constants.ts';
import type { Page } from '@playwright/test';
import { buildLookalikeCalibration } from '../packages/investigation/lookalike-calibration.mts';

// Every CT search below is fulfilled locally with fixture JSON, so no test
// contacts crt.sh, WHOIS, RDAP, DNS, or any external service. Canonical
// fixture domains use the reserved `.invalid` TLD so that, in the one test
// that also scans them in Bulk, the /api/lookup call is likewise mocked and
// never reaches the network. The shared fixture's network + console guard
// (auto) is the backstop that enforces this.

const structuredResponse = {
  keyword: 'example',
  domains: ['a.example.invalid', 'login.example.invalid', 'shop.other.invalid'],
  certCount: 12,
  truncated: false,
  matches: [
    {
      domain: 'example.invalid',
      hostnames: ['a.example.invalid', 'login.example.invalid'],
      firstObservedAt: '2026-01-01T00:00:00.000Z',
      lastObservedAt: '2026-06-01T00:00:00.000Z',
      certificateCount: 4,
    },
    {
      domain: 'other.invalid',
      hostnames: ['shop.other.invalid'],
      firstObservedAt: '2026-02-01T00:00:00.000Z',
      lastObservedAt: '2026-09-01T00:00:00.000Z',
      certificateCount: 2,
    },
  ],
};

const initialBaselineResponse = {
  ...structuredResponse,
  certCount: 4,
  matches: [structuredResponse.matches[0]],
  domains: ['a.example.invalid', 'login.example.invalid'],
};

const otherOnlyResponse = {
  ...structuredResponse,
  certCount: 2,
  matches: [structuredResponse.matches[1]],
  domains: ['shop.other.invalid'],
};

function ctHistoryStoreFixture(checkCount: number) {
  const history = Array.from({ length: checkCount }, (_, index) => ({
    checkedAt: new Date(Date.UTC(2026, 0, index + 1, 12, index)).toISOString(),
    resultCount: index + 1,
    certificateCount: index + 1,
    newCount: index === 0 ? 0 : 1,
    newDomains: index === 0 ? [] : [`history-${index}.invalid`],
    truncated: false,
  }));
  return currentBrowserLocalDocument('ct_history', {
    entries: [{
      query: 'retention fixture',
      baselineAt: history.at(-1)?.checkedAt || null,
      updatedAt: history.at(-1)?.checkedAt,
      domains: ['history.invalid'],
      history,
      discardedCheckCount: 0,
      discardedCheckCountKnown: true,
      discardedCheckCountCapped: false,
    }],
  });
}

async function mockCtSearch(page: Page, body: unknown, status = 200) {
  await page.route('**/api/ct-search**', (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function runCtSearch(page: Page, keyword = 'example') {
  await page.getByRole('tab', { name: 'Certificates' }).click();
  await page.locator('.fields input').first().fill(keyword);
  await page.getByRole('button', { name: 'Search certificates' }).click();
}

async function mockRdapNameserverSearch(page: Page) {
  await page.route('**/api/rdap-nameserver-search?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      schema: 'whoisleuth.rdap-nameserver-search',
      version: 1,
      state: 'partial',
      nameserver: 'ns1.infrastructure.example',
      registryScope: 'example',
      lowerBound: true,
      observedAt: '2026-08-01T00:00:00.000Z',
      source: { endpoint: 'https://registry.example/rdap/domains?nsLdhName=ns1.infrastructure.example' },
      domains: [{
        domain: 'matched.example',
        unicodeDomain: null,
        statuses: ['active'],
        nameserverObserved: true,
        partial: false,
      }],
      truncated: true,
      omittedInvalid: 1,
      limitations: ['Results cover only the .example registry selected for this request.'],
    }),
  }));
}

async function generateCards(page: Page) {
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await page.getByRole('group', { name: 'Candidate layout' }).getByRole('button', { name: 'Cards' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/discover');
});

test('Back from Bulk restores just the generated list and its original selection in this tab', async ({ page }) => {
  await page.getByRole('tab', { name: 'Name ideas' }).click();
  await page.getByRole('textbox', { name: 'Keyword' }).fill('example');
  await page.getByRole('textbox', { name: 'TLDs', exact: true }).fill('test');
  await page.getByRole('button', { name: 'Generate candidates' }).press('Enter');
  await expect(page.locator('#discover-candidates-title')).toBeFocused();
  const filter = page.getByRole('textbox', { name: 'Filter candidates' });
  await filter.fill('getexample.test');
  await page.getByRole('button', { name: 'Select filtered (1)' }).click();
  const transfer = page.getByRole('button', { name: 'Continue to Bulk with 1', exact: true });
  await transfer.click();
  await expect(page.locator('#domains')).toHaveValue('getexample.test');
  await page.goBack();
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Name ideas' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('checkbox', { name: /^getexample\.test /u })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /^myexample\.test /u })).not.toBeChecked();
  const current = page.getByRole('tab', { name: 'Name ideas' });
  await current.click();
  await current.press('Enter');
  await current.press('Space');
  await expect(page.getByRole('checkbox', { name: /^getexample\.test /u })).toBeChecked();
  await expect(transfer).toBeVisible();
  await transfer.click();
  await expect(page.locator('#domains')).toHaveValue('getexample.test');
  await page.goto('/discover');
  await expect(page.getByRole('textbox', { name: 'Brand or domain' })).toHaveValue('');
  await expect(page.locator('.candidate')).toHaveCount(0);
});

test('mobile candidate selection shortlists names without a profile and keeps Undo clear of shortlist actions', async ({ page }) => {
  const observed = 'exampleshop-login.example';
  const unobserved = 'examplesh0p.example';
  const requests: string[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-shortlist-v1': currentBrowserLocalDocument('shortlist', {
      entries: [{ domain: observed, availability: 'registered', riskScore: 72, savedAt: '2026-06-26T11:15:00.000Z' }],
    }),
  }, { destination: '/discover' });
  await useTheme(page, 'dark');
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q') ?? '';
    requests.push(domain);
    return route.fulfill({ json: {
      availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } });
  });
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('exampleshop.example');
  await page.getByRole('textbox', { name: 'TLDs', exact: true }).fill('example');
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Impersonation/ }).click();
  await page.getByRole('button', { name: 'Generate candidates' }).press('Enter');
  await expect(page.getByRole('heading', { name: /^0 selected of/ })).toBeFocused();
  const filter = page.getByRole('textbox', { name: 'Filter candidates' });
  for (const domain of [observed, unobserved]) {
    await filter.fill(domain);
    await page.getByRole('button', { name: 'Select filtered (1)' }).click();
  }
  const layout = page.getByRole('group', { name: 'Candidate layout' });
  const list = layout.getByRole('button', { name: 'List', exact: true });
  await list.press('Enter');
  await expect(list).toBeFocused();
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.candidate-list.dense input:checked')).toHaveCount(1);
  await expect(filter).toHaveValue(unobserved);
  await layout.getByRole('button', { name: 'Cards' }).press('Enter');
  await expect(page.locator('.candidate input:checked')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Lookalikes' }).press('Home');
  await expect(page.locator('.candidate input:checked')).toHaveCount(1);
  const seedMatch = page.locator('.candidate').getByText('Visual match to seed: exampleshop.example', { exact: true });
  await expect(seedMatch).toBeVisible();
  await expect(page.locator('.candidate .reference-matches')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('different.example');
  await expect(seedMatch).toBeVisible();
  const handoff = page.getByRole('button', { name: 'Continue to Bulk with 2' });
  const save = page.getByRole('button', { name: 'Save to shortlist' });
  await expect(save).toHaveAccessibleDescription(/No Brand Profile or Lookup needed/u);
  const brandReview = page.getByRole('region', { name: 'Review before monitoring', exact: true });
  await expect(brandReview.getByRole('button', { name: 'Retain selected for Brand review' })).toBeDisabled();
  expect(await save.evaluate(button => Boolean(button.compareDocumentPosition(
    document.getElementById('discover-brand-retention')!,
  ) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await page.locator('.candidate').first().scrollIntoViewIfNeeded();
  await expect(handoff).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(page.getByText('1 added to Shortlist · 1 already saved and unchanged · 0 skipped', { exact: false })).toBeVisible();
  const { records } = await readBrowserLocalCollection(page, 'shortlist', { minimumRecords: 2 });
  expect(records.map(record => record.value)).toEqual(expect.arrayContaining([
    expect.objectContaining({ domain: observed, availability: 'registered', riskScore: 72, savedAt: '2026-06-26T11:15:00.000Z' }),
    expect.objectContaining({ domain: unobserved, availability: 'unknown', riskScore: null }),
  ]));
  expect(requests).toEqual([]);
  await expectNoHorizontalOverflow(page);

  await page.getByRole('link', { name: 'Open shortlist in Bulk' }).click();
  const open = page.getByRole('button', { name: 'Load for scan' });
  await expect(open).toBeVisible();
  await open.click();
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'Scan 2 domains', exact: true }).click();
  const remove = page.getByRole('button', { name: `Remove ${unobserved} from shortlist`, exact: true });
  await remove.click();
  const undo = page.getByRole('region', { name: 'Undo analyst change' });
  await expect(undo).toBeVisible();
  await open.evaluate(button => button.scrollIntoView({ block: 'center' }));
  await expect(undo).toBeInViewport({ ratio: 1 });
  await expect(open).toBeInViewport({ ratio: 1 });
  const noticeBox = await undo.boundingBox();
  const actionBox = await open.boundingBox();
  expect(noticeBox).not.toBeNull();
  expect(actionBox).not.toBeNull();
  expect(noticeBox!.y + noticeBox!.height <= actionBox!.y || actionBox!.y + actionBox!.height <= noticeBox!.y).toBe(true);
  await open.click();
  expect(requests.slice().sort()).toEqual([observed, unobserved].sort());
});

test('downloads only explicitly labelled lookalikes for offline yield calibration', async ({ page }) => {
  await page.getByLabel('Brand or domain').fill('example');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('example');
  await generateCards(page);
  const checkboxes = page.locator('.candidate input[type="checkbox"]');
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();
  await page.locator('.view-options > summary').click();
  const review = page.locator('details.calibration');
  await review.locator(':scope > summary').press('Enter');
  await review.getByRole('button', { name: /Start sample from selection/u }).click();
  const labels = review.getByRole('combobox', { name: /Calibration disposition for/u });
  await expect(labels).toHaveCount(2);
  await expect(labels.first()).toHaveValue('');
  await labels.first().selectOption('false_positive');
  await checkboxes.nth(2).check();
  await expect(labels).toHaveCount(2);
  await expect(review.getByRole('status')).toContainText('1 labelled of 2 eligible');
  await expect(review.getByText(/Small sample/u).first()).toBeVisible();
  for (const [theme, width] of [['dark', 320], ['light', 1280]] as const) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    review.getByRole('button', { name: 'Download calibration dataset' }).click(),
  ]);
  const raw = await readFile((await download.path())!, 'utf8');
  expect(raw).not.toContain('.example');
  expect(JSON.parse(raw).records).toEqual([
    { id: 'sample-1', disposition: 'false_positive', mutationFamilies: expect.arrayContaining([expect.any(String)]) },
  ]);
  expect(buildLookalikeCalibration(raw).summary).toMatchObject({ reviewedCandidates: 1, falsePositiveRate: 1 });
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(review.getByRole('button', { name: 'Download calibration dataset' })).toHaveCount(0);
});

for (const contextChange of ['none', 'leave', 'selection', 'mode'] as const) {
  test(`candidate retention preserves its destination after ${contextChange} context change`, { tag: '@timing-sensitive' }, async ({ page }) => {
    const profile = { id: 'retention-brand', name: 'Retention Brand', officialDomains: ['owned.example'],
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    await migrateLegacyBrowserData(page, {
      'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
      'whois-rdap-active-brand-profile-v1': profile.id,
    });
    await mockCtSearch(page, structuredResponse);
    await runCtSearch(page);
    const checkbox = page.locator('.candidate input[type="checkbox"]').first();
    await checkbox.check();
    const selectedDomain = await page.locator('.candidate').filter({ has: page.locator('input:checked') }).locator('.candidate-name > strong').innerText();
    const retain = page.getByRole('button', { name: 'Retain selected for Brand review', exact: true });
    const release = await holdBrowserLocalTransaction(page);
    try {
      await retain.click();
      await expect(retain).toBeDisabled();
      if (contextChange === 'leave') {
        await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/u }).click();
        await expect(page).toHaveURL(/\/dashboard$/u);
      } else if (contextChange === 'selection') await checkbox.uncheck();
      else if (contextChange === 'mode') await page.getByRole('tab', { name: 'Lookalikes' }).click();
    } finally { await release(); }
    await expect.poll(async () => {
      const stored = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
      return stored.records.find(row => row.value.id === profile.id)?.value.candidateObservations.map(row => row.domain);
    }).toEqual([selectedDomain]);
    if (contextChange === 'none') await expect(page).toHaveURL(/\/brands#brand-candidate-review$/u);
    else if (contextChange === 'leave') await expect(page).toHaveURL(/\/dashboard$/u);
    else if (contextChange === 'selection') {
      await expect(page.locator('.status')).toContainText('1 candidate domains retained for Brand review');
      await expect(page).toHaveURL(/\/discover$/u);
      await expect(checkbox).not.toBeChecked();
    } else {
      await expect(page).toHaveURL(/\/discover$/u);
      await expect(page.getByRole('tab', { name: 'Lookalikes' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByText(/candidate domains retained for Brand review/u)).toHaveCount(0);
    }
  });
}

for (const source of ['certificates', 'nameservers'] as const) {
  for (const resultsFirst of [false, true]) {
    test(`earlier ${source} retention cannot displace a successor search whose results finish ${resultsFirst ? 'before' : 'after'} acknowledgement`, { tag: '@timing-sensitive' }, async ({ page }) => {
      await page.setViewportSize(resultsFirst ? { width: 390, height: 844 } : { width: 1280, height: 720 });
      await useTheme(page, resultsFirst ? 'light' : 'dark');
      const profile = { id: 'search-retention-brand', name: 'Search retention', officialDomains: ['owned.example'],
        createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
      await migrateLegacyBrowserData(page, {
        'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
        'whois-rdap-active-brand-profile-v1': profile.id,
      });
      if (source === 'certificates') {
        await mockCtSearch(page, initialBaselineResponse);
        await runCtSearch(page);
      } else {
        await mockRdapNameserverSearch(page);
        await page.getByRole('tab', { name: 'Nameservers' }).click();
        await page.getByRole('textbox', { name: 'Nameserver hostname' }).fill('ns1.infrastructure.example');
        await page.getByRole('textbox', { name: 'Registry suffix' }).fill('example');
        await page.getByRole('button', { name: 'Search registry' }).click();
      }
      const candidate = page.locator('.candidate').first();
      await candidate.locator('input[type="checkbox"]').check();
      const submittedDomain = await candidate.locator('.candidate-name > strong').innerText();
      const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
      const acknowledgement = await holdNextBrowserLocalCommitAcknowledgement(page, 'brand_profiles');
      const retain = page.getByRole('button', { name: 'Retain selected for Brand review', exact: true });
      const endpoint = source === 'certificates' ? '/api/ct-search' : '/api/rdap-nameserver-search';
      const failedRequests: string[] = [];
      page.on('requestfailed', request => {
        if (new URL(request.url()).pathname === endpoint) failedRequests.push(request.failure()?.errorText ?? 'failed');
      });
      let releaseResponse = () => {};
      const responseHeld = new Promise<void>(resolve => { releaseResponse = resolve; });
      const submittedSearches: string[] = [];
      const responseErrors: string[] = [];
      await page.route(`**${endpoint}?*`, async route => {
        submittedSearches.push(route.request().url());
        await responseHeld;
        const response = source === 'certificates' ? { ...otherOnlyResponse, keyword: 'successor' } : {
          schema: 'whoisleuth.rdap-nameserver-search', version: 1, state: 'success',
          nameserver: 'ns2.infrastructure.example', registryScope: 'example', lowerBound: true,
          observedAt: '2026-08-01T00:00:00.000Z',
          source: { endpoint: 'https://registry.example/rdap/domains?nsLdhName=ns2.infrastructure.example' },
          domains: [{ domain: 'successor.example', unicodeDomain: null, statuses: ['active'], nameserverObserved: true, partial: false }],
          truncated: false, omittedInvalid: 0, limitations: [],
        };
        try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) }); }
        catch (cause) { responseErrors.push(String(cause)); }
      });
      try {
        await retain.click();
        await acknowledgement.wait();
        await expect(retain).toBeDisabled();
        // Keep the same mode and old candidate/selection identities while the
        // admitted successor owns a pending HTTP request.
        await page.getByRole('textbox', { name: source === 'certificates' ? 'Certificate-log keyword' : 'Nameserver hostname' })
          .fill(source === 'certificates' ? 'successor' : 'ns2.infrastructure.example');
        await page.getByRole('button', { name: source === 'certificates' ? 'Search certificates' : 'Search registry' }).click();
        await expect.poll(() => submittedSearches.length).toBe(1);
        await expect(page.getByRole('button', { name: 'Searching…', exact: true })).toBeDisabled();
        const expectSuccessor = async () => {
          await expect(page.locator('.candidate-name > strong')).toHaveText([source === 'certificates' ? 'other.invalid' : 'successor.example']);
          await expect(page.getByRole('button', { name: 'Searching…', exact: true })).toHaveCount(0);
        };
        if (resultsFirst) {
          releaseResponse();
          await expectSuccessor();
          await acknowledgement.release();
        } else {
          await acknowledgement.release();
          await expect(retain).toBeEnabled();
          await expect(page).toHaveURL(/\/discover$/u);
          await expect(page.locator('.status')).toContainText('Searching');
          releaseResponse();
          await expectSuccessor();
        }
        // Re-selecting is local intent only; enabled retention also proves the
        // earlier continuation's finally block completed before assertions.
        await page.locator('.candidate input[type="checkbox"]').first().check();
        await expect(retain).toBeEnabled();
        await expect(page).toHaveURL(/\/discover$/u);
        await expect(page.locator('.status')).not.toContainText('retained for Brand review');
        const stored = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
        expect(stored.manifest.revision).toBe(before.manifest.revision + 1);
        expect(stored.records.find(row => row.value.id === profile.id)?.value.candidateObservations.map(row => row.domain)).toEqual([submittedDomain]);
        expect(failedRequests).toEqual([]);
        expect(responseErrors).toEqual([]);
        await expectNoHorizontalOverflow(page);
      } finally { releaseResponse(); await acknowledgement.release(); }
    });
  }
}

test('certificate search exposes and enforces the shared bounded query contract', async ({ page, request }) => {
  await page.getByRole('tab', { name: 'Certificates' }).click();
  const input = page.getByRole('textbox', { name: 'Certificate-log keyword' });
  await expect(input).toHaveAttribute('maxlength', '200');
  await expect(page.locator('#ct-query-guidance')).toContainText('up to 200 characters');
  await expect(page.locator('#ct-query-guidance')).toContainText('Search public certificate names');

  const sameOriginHeaders = { Origin: BASE_URL, 'Sec-Fetch-Site': 'same-origin' };
  const missingResponse = await request.get('/api/ct-search', { headers: sameOriginHeaders });
  expect(missingResponse.status()).toBe(400);
  expect(missingResponse.headers()['cache-control']).toBe('no-store');
  expect(await missingResponse.json()).toMatchObject({ errorCode: 'MISSING_QUERY' });

  const invalidResponse = await request.get(`/api/ct-search?q=${encodeURIComponent('x'.repeat(201))}`, {
    headers: sameOriginHeaders,
  });
  expect(invalidResponse.status()).toBe(400);
  expect(await invalidResponse.json()).toMatchObject({ errorCode: 'INVALID_CT_QUERY' });
});

test('does not publish a superseded certificate result after delayed history persistence', async ({ page }) => {
  await mockCtSearch(page, structuredResponse);
  await page.getByRole('tab', { name: 'Certificates' }).click();
  await page.locator('.fields input').first().fill('example');
  // Trigger the search from the browser task that observes the active hold so
  // the persistence race remains deterministic under full-suite worker load.
  await holdBrowserLocalReads(page, 4_000, '#discovery-method-panel button.primary');
  await expect(page.getByRole('button', { name: 'Searching…' })).toBeDisabled();

  await page.getByRole('tab', { name: 'Lookalikes' }).click();
  await page.getByLabel('Brand or domain').fill('superseding');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('example');
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  const generationStatus = page.locator('p.status[role="status"]').filter({ hasText: /^Generated /u });
  await expect(generationStatus).toBeVisible();

  await readBrowserLocalCollection(page, 'ct_history', { minimumRecords: 1, timeout: 10_000 });
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Lookalikes' })).toHaveAttribute('aria-selected', 'true');
  await expect(generationStatus).toBeVisible();
  await expect(page.getByText('a.example.invalid', { exact: true })).toHaveCount(0);
});

test('registry searches admit hostname-only requests and reject a different response target', async ({ page }) => {
  await mockRdapNameserverSearch(page);
  const requests: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/rdap-nameserver-search') requests.push(url.search);
  });
  await page.getByRole('tab', { name: 'Nameservers' }).click();
  const host = page.getByRole('textbox', { name: 'Nameserver hostname' });
  const search = page.getByRole('button', { name: 'Search registry' });
  await page.getByRole('textbox', { name: 'Registry suffix' }).fill('.EXAMPLE');
  await host.fill('https://ns1.infrastructure.example/?dummy=example');
  await search.click();
  await expect(page.getByRole('alert')).toContainText('Enter a nameserver hostname');
  expect(requests).toEqual([]);
  await host.fill('NS.BÜCHER.test.');
  await search.click();
  await expect(page.getByRole('alert')).toContainText('invalid nameserver-search response');
  expect(requests).toEqual(['?nameserver=ns.xn--bcher-kva.test&scope=example']);
  await expect(page.locator('.candidate')).toHaveCount(0);
});

test('registry-scoped nameserver results disclose their lower-bound scope and continue to Bulk', async ({ page }) => {
  await mockRdapNameserverSearch(page);
  await page.getByRole('tab', { name: 'Nameservers' }).click();
  await page.getByRole('textbox', { name: 'Nameserver hostname' }).fill('NS1.Infrastructure.Example.');
  await page.getByRole('textbox', { name: 'Registry suffix' }).fill('.example');
  await page.getByRole('button', { name: 'Search registry' }).click();

  await expect(page.getByRole('note').filter({ hasText: 'Registry-scoped result' })).toContainText('.example');
  await expect(page.locator('.status')).toContainText('1 bounded partial domain result');
  await expect(page.locator('.candidate-name > strong')).toHaveText(['matched.example']);
  const scopeGuidance = page.locator('#rdap-search-guidance');
  await expect(scopeGuidance).toContainText('that domain ending only');
  await expect(scopeGuidance).toContainText('may be incomplete');

  await page.getByRole('button', { name: 'Select filtered (1)' }).click();
  await page.getByRole('button', { name: 'Continue to Bulk with 1' }).click();
  await expect(page).toHaveURL(/\/bulk/);
  await expect(page.locator('#domains')).toHaveValue('matched.example');
  await expect(page.locator('.handoff')).toContainText('Loaded 1 candidate from Nameservers');
});

test('a selected popularity list marks ranked candidates without uploading the list', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('com');
  await generateCards(page);
  const first = page.locator('.candidate').first();
  const domain = (await first.locator('label strong').textContent())?.trim() ?? '';
  expect(domain).toMatch(/\.com$/u);
  const uploads: string[] = [];
  page.on('request', (request) => { if (request.method() !== 'GET') uploads.push(request.url()); });

  await page.locator('.view-options > summary').click();
  const picker = page.locator('details.popularity-list');
  await picker.locator(':scope > summary').click();
  await picker.locator('input[type="file"]').setInputFiles({ name: 'tranco.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`rank,domain\n1,unrelated.example\n42,${domain}\nnot-a-row,,\n`) });
  await expect(picker.getByRole('status')).toHaveText('Using 2 ranked domains; 1 unreadable line skipped.');
  await expect(picker).toContainText('lookalikes can also be popular');
  await expect(first.getByText('Ranked #42 in selected list', { exact: true })).toBeVisible();
  await expect(page.getByText(/Ranked #\d+ in selected list/u)).toHaveCount(1);
  expect(uploads).toEqual([]);
  await picker.getByRole('button', { name: 'Clear list', exact: true }).click();
  await expect(page.getByText(/Ranked #\d+ in selected list/u)).toHaveCount(0);

  // A slower earlier read never replaces a later choice or brings back a cleared list.
  // Holding the request for slow.csv delays that worker's read until it is released.
  await page.evaluate(() => {
    const state = window as typeof window & { releaseSlowList?: () => void };
    type Post = (this: Worker, message: unknown) => void;
    const post = Worker.prototype.postMessage as Post;
    (Worker.prototype as unknown as { postMessage: Post }).postMessage = function (message) {
      const send = () => post.call(this, message);
      if ((message as { file?: File } | null)?.file?.name === 'slow.csv') state.releaseSlowList = send;
      else send();
    };
  });
  const choose = (name: string, rank: number) => picker.locator('input[type="file"]').setInputFiles({
    name, mimeType: 'text/csv', buffer: Buffer.from(`rank,domain\n${rank},${domain}\n`) });
  const release = () => page.evaluate(() => (window as typeof window & { releaseSlowList?: () => void }).releaseSlowList?.());
  await choose('slow.csv', 7);
  await expect(picker.getByRole('status')).toHaveText('Reading slow.csv…');
  await choose('fast.csv', 9);
  await expect(first.getByText('Ranked #9 in selected list', { exact: true })).toBeVisible();
  await release();
  await expect(picker.getByRole('status')).toHaveText('Using 1 ranked domain.');
  await expect(first.getByText('Ranked #9 in selected list', { exact: true })).toBeVisible();
  await expect(page.getByText('Ranked #7 in selected list', { exact: true })).toHaveCount(0);
  await choose('slow.csv', 7);
  await picker.getByRole('button', { name: 'Clear list', exact: true }).click();
  await release();
  await expect(picker.getByRole('status')).toHaveText('Popularity list cleared.');
  await expect(page.getByText(/Ranked #\d+ in selected list/u)).toHaveCount(0);
});

test.describe('popularity rank in Bulk', () => {
  test.use({ allowExpectedBulkLookup400Noise: true });

  test('a selected list rank and digest travel to Bulk without the list', async ({ page }) => {
    await page.route('**/api/lookup**', (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Rejected in test' }) }));
    await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme');
    await page.getByRole('textbox', { name: 'TLDs' }).fill('com');
    await generateCards(page);
    const first = page.locator('.candidate').first();
    const domain = (await first.locator('label strong').textContent())?.trim() ?? '';
    expect(domain).toMatch(/\.com$/u);
    const list = `rank,domain\n1,unrelated.example\n42,${domain}\n`;
  await page.locator('.view-options > summary').click();
    const picker = page.locator('details.popularity-list');
    await picker.locator(':scope > summary').click();
    await picker.locator('input[type="file"]').setInputFiles({ name: 'tranco.csv', mimeType: 'text/csv', buffer: Buffer.from(list) });
    await expect(first.getByText('Ranked #42 in selected list', { exact: true })).toBeVisible();

    await first.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'Continue to Bulk with 1' }).click();
    await expect(page).toHaveURL(/\/bulk/);
    expect(JSON.stringify(await page.evaluate(() => ({ ...sessionStorage })))).not.toContain('unrelated.example');
    await page.getByRole('button', { name: /^Scan 1 domain$/ }).click();
    await expect(page.locator('.status')).toHaveText('Attempted 1 of 1 lookups · 0 returned results · 1 failed.', { timeout: 20_000 });
    const digest = createHash('sha256').update(list).digest('hex').slice(0, 12);
    await expect(page.locator('.results-table tbody tr', { hasText: domain }).first().locator('.popularity-label'))
      .toHaveText(`Ranked #42 in selected list · sha256:${digest}`);
  });
});

test('lookalike generation discloses its limits and paginates every retained candidate', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const tlds = Array.from({ length: 25 }, (_, index) =>
    `${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))}`,
  );
  await expect(page.locator('.generation-limits')).toContainText('20 TLDs, 1,500 label variants, and 2,000 candidates');
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme');
  await page.getByRole('textbox', { name: 'TLDs' }).fill(tlds.join(', '));
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.locator('.candidate')).toHaveCount(50);
  await page.setViewportSize({ width: 1440, height: 900 });
  const table = page.locator('.candidate-grid table');
  await expect(table.getByRole('checkbox')).toHaveCount(50);
  const first = table.getByRole('checkbox').first();
  const name = await first.getAttribute('aria-label');
  await first.check();
  await page.getByRole('combobox', { name: 'Rows', exact: true }).selectOption('100');
  await expect(table.getByRole('checkbox')).toHaveCount(100);
  await expect(table.getByRole('checkbox', { name: name!, exact: true })).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  const selected = page.locator('.candidate:has(input:checked)');
  await expect(selected.locator('.candidate-name > strong')).toHaveText(name!.slice('Select '.length));
  await selected.getByRole('checkbox').uncheck();

  await expect(page.getByRole('heading', { name: '0 selected of 2000' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Continue to Bulk/u })).toHaveCount(0);
  await page.getByText('Filters and sort', { exact: true }).click();
  await expect(page.locator('.status')).toContainText('Generation limits were reached');
  await expect(page.locator('.candidate')).toHaveCount(100);
  await expect(page.getByRole('status').filter({ hasText: 'Showing 1–100 of 2000 matching candidates' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Show candidate scope' }).locator('option[value="all"]')).toHaveText('All candidates (2000)');
  await expect(page.locator('.sort-guidance')).toContainText('Generated candidates are ordered by visible review cues');
  await expect(page.locator('.sort-guidance')).toContainText('Generated candidates are ordered by visible review cues, then generation paths and domain.');

  const pagination = page.getByRole('navigation', { name: 'Discover candidate pages' });
  await expect(pagination).toContainText('Page 1 of 20');
  const previousPage = pagination.getByRole('button', { name: 'Previous' });
  const nextPage = pagination.getByRole('button', { name: 'Next' });
  await expect(previousPage).toHaveAttribute('aria-disabled', 'true');
  await previousPage.focus();
  await expect(previousPage).toBeFocused();
  await nextPage.click();
  await expect(nextPage).toBeFocused();
  await expect(pagination).toContainText('Page 2 of 20');
  await expect(page.locator('.candidate')).toHaveCount(100);
  await expect(page.getByRole('status').filter({ hasText: 'Showing 101–200 of 2000 matching candidates' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole('textbox', { name: 'Filter candidates' }).fill('login-acme.aa');
  await expect(page.locator('.candidate-name > strong')).toHaveText(['login-acme.aa']);
  await expect(page.getByRole('navigation', { name: 'Discover candidate pages' })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Showing 1–1 of 1 matching candidate' })).toBeVisible();
  await page.getByRole('button', { name: 'Select filtered (1)' }).click();
  await expect(page.getByRole('heading', { name: '1 selected of 2000' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to Bulk with 1' })).toBeEnabled();
  await page.getByRole('button', { name: 'Reset view' }).click();
  await expect(page.locator('.candidate')).toHaveCount(100);
  await expect(page.getByRole('status').filter({ hasText: 'Showing 1–100 of 2000 matching candidates' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Show candidate scope' })).toHaveValue('all');
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toHaveValue('review-signals');
  await page.getByRole('button', { name: 'Clear filtered (1)' }).click();
  await expect(page.getByRole('heading', { name: '0 selected of 2000' })).toBeVisible();
});

test('lookalike presets expose a live upper-bound estimate and clear stale results', async ({ page }) => {
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  const allFamilies = page.getByRole('button', { name: /^All families\b/u });
  const impersonation = page.getByRole('button', { name: /^Impersonation\b/u });
  await expect(allFamilies).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme.test');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('com, net, org');
  await expect(page.locator('.generation-estimate')).toContainText('Estimated maximum before validation and deduplication');
  await expect(page.locator('.generation-estimate')).toContainText('across 4 TLDs');

  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.locator('.candidate')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await impersonation.click();
  await expect(impersonation).toHaveAttribute('aria-pressed', 'true');
  await expect(allFamilies).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.candidate')).toHaveCount(0);
  await expect(page.locator('.status')).toHaveCount(0);

  await generateCards(page);
  await page.getByRole('combobox', { name: 'Rows', exact: true }).selectOption('100');
  await page.locator('.view-options > summary').click();
  await page.getByRole('combobox', { name: 'Candidate sort' }).selectOption('generated');
  await expect(page.locator('.candidate-name > strong', { hasText: /^loginacme\.com$/ })).toBeVisible();
  const expandedTerm = page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^signin-acme\.com$/ }),
  });
  await expect(expandedTerm).toContainText('Impersonation term');
  await expect(page.locator('.candidate-name > strong', { hasText: /^acm\.com$/ })).toHaveCount(0);
});

test('one fictional example per family appears before a run, follows the chosen families and folds for results', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  const preview = page.locator('details').filter({ has: page.getByText(/^One example from each family/u) });
  const families = preview.locator('[data-family]');
  await preview.locator('summary').click();
  await expect(preview).toHaveAttribute('open', '');
  await expect(families.first()).toBeVisible();
  const all = await families.count();
  await page.getByRole('button', { name: /^Common edits\b/u }).click();
  await expect.poll(() => families.count()).toBeLessThan(all);
  expect(await families.count()).toBeGreaterThan(0);
  await expect(preview).toContainText('Fictional examples');
  await expectNoHorizontalOverflow(page);
  // The examples never become candidates.
  await expect(page.locator('.candidate')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme.test');
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.locator('.candidate')).not.toHaveCount(0);
  await expect(page.locator('.candidate-name > strong', { hasText: 'example-shop' })).toHaveCount(0);
  await expect(preview).not.toHaveAttribute('open', '');
  // Opening it again is the reader's choice, and another run keeps it.
  await preview.locator('summary').press('Enter');
  await expect(families.first()).toBeVisible();
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.locator('.candidate')).not.toHaveCount(0);
  await expect(preview).toHaveAttribute('open', '');
});

test('Unicode lookalikes show both domain forms and support evidence-aware filtering', async ({ page }) => {
  const profile = {
    id: 'visual-references', name: 'Reference set',
    officialDomains: ['scope.invalid', 'xn--scpe-1nd.invalid', 'xn--scpe-65d.invalid', 'xn--cope-f9d.invalid'],
    productNames: [], tlds: [], approvedPartnerDomains: [], allowlistedDomains: [],
    allowlistedRegistrars: [], dkimSelectors: [], trademarkOwner: '', trademarkRegistration: '',
    officialFaviconHash: '', officialFaviconPHash: '',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': profile.id,
  });
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Impersonation\b/u }).click();
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('scope.invalid');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('invalid');
  await generateCards(page);

  await page.locator('.view-options > summary').click();
  await page.getByRole('combobox', { name: 'Mutation family' }).selectOption('unicode_whole_label');
  await expect(page.locator('.candidate')).toHaveCount(1);
  const candidate = page.locator('.candidate');
  const ascii = candidate.locator('.candidate-name > strong');
  await expect(ascii).toHaveText(/^xn--/u);
  await expect(ascii.locator('mark').first()).toBeVisible();
  expect(await ascii.evaluate(node => Array.from(node.querySelectorAll('mark'), mark => {
    const prefix = document.createRange();
    prefix.selectNodeContents(node);
    prefix.setEndBefore(mark);
    return prefix.toString().length;
  }).every(offset => offset >= 4))).toBe(true);
  await expect(candidate).toContainText('Unicode: ѕсоре.invalid');
  await expect(candidate).toContainText('Scripts: Cyrillic, Latin');
  await expect(candidate).toContainText('Whole-label Unicode confusable');
  await expect(candidate).toContainText('Source or profile visual match');
  const selectedBeforeReview = await candidate.getByRole('checkbox').isChecked();
  const reviewSignals = candidate.locator('.review-cues > summary');
  await expect(reviewSignals).toHaveText(/[2-5] review cues/u);
  const cueList = candidate.locator('.review-cues ul');
  await expect(cueList).toBeHidden();
  await reviewSignals.focus();
  await reviewSignals.press('Enter');
  await expect(cueList).toBeVisible();
  await expect(cueList).toContainText('source or profile character match');
  await expect(candidate.getByRole('checkbox')).toBeChecked({ checked: selectedBeforeReview });
  const references = candidate.locator('.reference-matches');
  await references.locator('summary').click();
  await expect(references.locator('summary')).toContainText('4 visual matches');
  await expect(references.getByRole('listitem')).toHaveText(profile.officialDomains);
  await expect(references.getByRole('listitem').last()).toBeVisible();
  await expect(candidate.getByRole('checkbox')).toBeChecked({ checked: selectedBeforeReview });
  await expect(page.getByText('Visual matches and review cues are leads for further review, not findings.', { exact: true })).toBeVisible();
  const reviewCueScope = page.getByRole('combobox', { name: 'Show candidate scope' }).locator('option[value="review-cues"]');
  const unicodeScope = page.getByRole('combobox', { name: 'Show candidate scope' }).locator('option[value="unicode"]');
  const referenceScope = page.getByRole('combobox', { name: 'Show candidate scope' }).locator('option[value="reference"]');
  await expect(reviewCueScope).toHaveText(/Has review cues \([1-9]\d*\)/u);
  await expect(unicodeScope).toHaveText(/Internationalised \([1-9]\d*\)/u);
  await expect(referenceScope).toHaveText(/Source or profile match \([1-9]\d*\)/u);
  expect(Number((await reviewCueScope.textContent())?.match(/\((\d+)\)/u)?.[1] || 0)).toBeGreaterThan(1);
  expect(Number((await unicodeScope.textContent())?.match(/\((\d+)\)/u)?.[1] || 0)).toBeGreaterThan(1);
  expect(Number((await referenceScope.textContent())?.match(/\((\d+)\)/u)?.[1] || 0)).toBeGreaterThan(1);
  await expect(page.getByRole('combobox', { name: 'Mutation family' }).locator('option[value="unicode_whole_label"]')).toHaveText('Whole-label Unicode confusable (1)');
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toContainText('Most generation paths');
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toContainText('Most review cues');
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toContainText('Reference matches first');
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toHaveValue('review-signals');
  await expect(page.locator('.sort-guidance')).toContainText('Generated candidates are ordered by visible review cues');

  await page.getByRole('combobox', { name: 'Show candidate scope' }).selectOption('review-cues');
  await expect(candidate).toBeVisible();
  await page.getByRole('combobox', { name: 'Show candidate scope' }).selectOption('reference');
  await expect(candidate).toBeVisible();
  await page.getByRole('combobox', { name: 'Candidate sort' }).selectOption('review-signals');
  await expect(candidate).toBeVisible();
  await page.getByRole('combobox', { name: 'Candidate sort' }).selectOption('domain');
  await expect(candidate).toBeVisible();
  await expect(page.locator('.sort-guidance')).toContainText('ordered alphabetically by domain');

  const checkbox = candidate.locator('input[type="checkbox"]');
  await checkbox.check();
  await expect(page.getByRole('combobox', { name: 'Show candidate scope' }).locator('option[value="selected"]')).toHaveText('Selected only (1)');
  await page.getByRole('combobox', { name: 'Show candidate scope' }).selectOption('selected');
  await expect(candidate).toBeVisible();
  await checkbox.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('.candidate')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'No candidates match the current filters' })).toBeVisible();
});

test('serializes local IDN policy provenance while a selected file is being read', async ({ page }) => {
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Impersonation\b/u }).click();
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('scope.invalid');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('invalid');
  await generateCards(page);

  const policy = page.locator('details.idn-policy');
  await policy.locator('summary').click();
  await page.evaluate(() => {
    const original = File.prototype.text;
    let hold = true;
    File.prototype.text = function text() {
      if (!hold) return original.call(this);
      hold = false;
      return new Promise<string>((resolve, reject) => {
        Reflect.set(window, '__releaseIdnPolicyRead', () => {
          void original.call(this).then(resolve, reject);
        });
      });
    };
  });
  const suffix = policy.getByLabel('Registry suffix');
  const file = policy.locator('input[type="file"]');
  await suffix.fill('invalid');
  await file.setInputFiles({
    name: 'reviewed-invalid-lgr.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<?xml version="1.0"?><lgr><data><range first-cp="0061" last-cp="007A"/><char cp="0455"/><char cp="0441"/><char cp="043E"/><char cp="0440"/><char cp="0435"/></data></lgr>'),
  });
  await policy.getByRole('button', { name: 'Review local table' }).click();
  await expect(policy.getByRole('button', { name: 'Reviewing…' })).toBeDisabled();
  await expect(suffix).toBeDisabled();
  await expect(file).toBeDisabled();
  await page.evaluate(() => {
    const release = Reflect.get(window, '__releaseIdnPolicyRead');
    if (typeof release !== 'function') throw new Error('The IDN policy read gate was not installed.');
    release();
  });
  await expect(policy.getByText('Source:')).toContainText('reviewed-invalid-lgr.xml');
  await expect(policy.getByText('Outside .invalid')).toBeVisible();
  await expect(suffix).toBeEnabled();
  await expect(file).toBeEnabled();
});

test('candidate filters remain contained at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('scope.invalid');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('invalid');
  await page.getByRole('button', { name: 'Generate candidates' }).click();

  await expect(page.locator('#discover-candidates-title')).toBeFocused();
  const first = page.locator('.candidate').first();
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(first.getByRole('checkbox')).toBeEnabled();
  await expect(first.locator('label small')).toHaveText(/\S/u);
  const controls = page.locator('.view-options > summary');
  await controls.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Show candidate scope' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Mutation family' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('lookalike estimate discloses when the hard generation cap may apply', async ({ page }) => {
  const tlds = Array.from({ length: 20 }, (_, index) =>
    `${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))}`,
  );
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme');
  await page.getByRole('textbox', { name: 'TLDs' }).fill(tlds.join(', '));
  await expect(page.locator('.generation-estimate')).toContainText('up to 2,000 candidates');
  await expect(page.locator('.generation-estimate')).toContainText('hard cap may apply');
});

test('keyboard layout selection adds locale-specific neighbours and clears stale results', async ({ page }) => {
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Common edits\b/u }).click();
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('z.com');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('com');

  const keyboardLayout = page.getByRole('combobox', { name: 'Keyboard layout' });
  await expect(keyboardLayout).toHaveValue('qwerty');
  await generateCards(page);
  await expect(page.locator('.candidate-name > strong', { hasText: /^e\.com$/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await keyboardLayout.selectOption('azerty');
  await expect(page.locator('.candidate')).toHaveCount(0);
  await generateCards(page);
  const azertyNeighbour = page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^e\.com$/ }),
  });
  await expect(azertyNeighbour).toContainText('Keyboard substitution');

  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await page.getByRole('button', { name: /^Impersonation\b/u }).click();
  await expect(keyboardLayout).toBeDisabled();
  await expect(page.locator('.generation-options')).toContainText('Not used by the selected preset');
});

test('all-layout mode and a local custom dictionary add bounded reviewable candidates', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Common edits\b/u }).click();
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('z.test');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('test');
  await page.getByRole('combobox', { name: 'Keyboard layout' }).selectOption('all');
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.locator('.candidate-name > strong', { hasText: /^e\.test$/ })).toBeVisible();
  await expect(page.locator('.candidate-name > strong', { hasText: /^t\.test$/ })).toBeVisible();

  await page.getByRole('button', { name: /^Impersonation\b/u }).click();
  await page.getByText(/^Custom dictionary/u).click();
  const dictionaryInput = page.locator('.dictionary-file input[type="file"]');
  const dictionaryPicker = page.locator('.dictionary-file label');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await dictionaryInput.focus();
    await expect(dictionaryInput).toBeFocused();
    await expect(dictionaryPicker).toHaveCSS('outline-style', 'solid');
    await expect(dictionaryPicker).toHaveCSS('outline-width', '2px');
  }
  await dictionaryInput.setInputFiles({
    name: 'review-terms.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('invoice\ncustomer-care\nbad!\n'),
  });
  await expect(page.getByText('Loaded review-terms.txt.')).toBeVisible();
  await expect(page.getByText(/^Custom dictionary · 2 accepted terms$/u)).toBeVisible();
  await expect(page.getByText('1 invalid term will be ignored.')).toBeVisible();

  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme.test');
  await generateCards(page);
  await page.getByRole('combobox', { name: 'Rows', exact: true }).selectOption('100');
  await expect(page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^invoice-acme\.test$/ }),
  })).toContainText('Impersonation term');
  await expect(page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^acme-customer-care\.test$/ }),
  })).toContainText('Impersonation term');
  await expect(page.locator('.status')).toContainText('Ignored 1 invalid custom dictionary term');
  await expectNoHorizontalOverflow(page);
});

test('custom dictionary can replace explicit first and last domain tokens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Custom families\b/u }).click();
  for (const checkbox of await page.locator('.family-grid input[type="checkbox"]').all()) await checkbox.uncheck();
  await page.getByRole('checkbox', { name: 'Dictionary token replacement' }).check();
  await page.getByText(/^Custom dictionary/u).click();
  await page.getByRole('textbox', { name: 'Dictionary terms' }).fill('account\nsupport');
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('alpha-portal.test');
  await generateCards(page);

  for (const domain of [
    'account-portal.test',
    'alpha-account.test',
    'support-portal.test',
    'alpha-support.test',
  ]) {
    await expect(page.locator('.candidate').filter({
      has: page.locator('strong', { hasText: new RegExp(`^${domain.replace('.', '\\.')}$`) }),
    })).toContainText('Dictionary token replacement');
  }
  await expect(page.locator('.candidate-name > strong', { hasText: /^login-alpha-portal\.test$/ })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('custom family mode generates only the analyst-selected mutation families', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Custom families\b/u }).click();

  const familyCheckboxes = page.locator('.family-grid input[type="checkbox"]');
  expect(await familyCheckboxes.count()).toBeGreaterThan(10);
  for (const checkbox of await familyCheckboxes.all()) await checkbox.uncheck();
  await expect(page.getByText('Select at least one family before generating candidates.')).toBeVisible();

  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme.test');
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.getByRole('alert')).toContainText('Select at least one custom mutation family');

  await page.getByRole('checkbox', { name: 'Plural form' }).check();
  await page.getByRole('checkbox', { name: 'TLD embedded in label' }).check();
  await page.getByRole('button', { name: 'Generate candidates' }).click();

  await expect(page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^acmes\.test$/ }),
  })).toContainText('Plural form');
  await expect(page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^acmetest\.test$/ }),
  })).toContainText('TLD embedded in label');
  await expect(page.locator('.candidate-name > strong', { hasText: /^acm\.com$/ })).toHaveCount(0);
  await page.locator('.view-options > summary').click();
  await expect(page.getByRole('combobox', { name: 'Mutation family' }).locator('option')).toHaveCount(3);
  await expectNoHorizontalOverflow(page);
});

test('advanced two-character Unicode generation is explicit, bounded, and reviewable', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('scope.invalid');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('invalid');
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await page.locator('.view-options:not([open]) > summary').click();
  await expect(page.getByRole('combobox', { name: 'Mutation family' })
    .locator('option[value="unicode_homoglyph_depth_2"]')).toHaveCount(0);
  await page.locator('.view-options[open] > summary').click();

  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Custom families\b/u }).click();
  const advanced = page.getByRole('checkbox', { name: /Advanced two-character Unicode confusable/u });
  await expect(advanced).not.toBeChecked();
  await expect(page.getByText(/Advanced generation is excluded from every preset/u)).toBeVisible();
  for (const checkbox of await page.locator('.family-grid input[type="checkbox"]').all()) await checkbox.uncheck();
  await advanced.check();
  await generateCards(page);

  await expect(page.locator('.status')).toContainText(/generated \d+ label variants/u);
  await expect(page.locator('.candidate').first()).toBeVisible();
  await page.getByRole('combobox', { name: 'Rows', exact: true }).selectOption('100');
  const count = await page.locator('.candidate').count();
  expect(count).toBeGreaterThan(0);
  await expect(page.locator('.status')).toContainText(`generated ${count} label variants`);
  await expect(page.locator('.status')).toContainText(/excluded [1-9]\d* cross-script or invalid combinations by policy/u);
  await page.locator('.view-options:not([open]) > summary').click();
  await expect(page.getByRole('combobox', { name: 'Mutation family' })
    .locator('option[value="unicode_homoglyph_depth_2"]'))
    .toHaveText(`Advanced two-character Unicode confusable (${count})`);
  await expect(page.locator('.candidate').first()).toContainText('Unicode:');
  await expect(page.locator('.candidate').first()).toContainText('Advanced two-character Unicode confusable');
  await expect(page.locator('.candidate').first()).toContainText('Visual match to seed: scope.invalid');
  await expectNoHorizontalOverflow(page);
});

test('multi-word lookalikes retain separator and reordering provenance', async ({ page }) => {
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await page.getByRole('button', { name: /^Common edits\b/u }).click();
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('Acme Pay');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('com');
  await generateCards(page);
  await page.locator('.view-options > summary').click();
  await page.getByRole('combobox', { name: 'Candidate sort' }).selectOption('generated');

  const hyphenated = page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^acme-pay\.com$/ }),
  });
  await expect(hyphenated).toContainText('Hyphen insertion');
  const reordered = page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^pay-acme\.com$/ }),
  });
  await expect(reordered).toContainText('Word reordering');
});

test('lookalike generation rejects ambiguous dotted input and invalid mutation labels', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('portal.example.co.uk');
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.getByRole('alert')).toContainText('registrable domain, without a subdomain or URL');
  await expect(page.locator('.candidate')).toHaveCount(0);

  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('m.com');
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.locator('.candidate-name > strong', { hasText: /^-\.com$/ })).toHaveCount(0);
  await expect(page.locator('.candidate')).not.toHaveCount(0);
});

test('domain seeds expand across selected TLDs with combined provenance', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('acme.test');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('com, net');
  await generateCards(page);
  await page.locator('.view-options > summary').click();
  await page.getByRole('combobox', { name: 'Candidate sort' }).selectOption('generated');

  const exactSubstitution = page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^acme\.net$/ }),
  });
  await expect(exactSubstitution).toContainText('Selected TLD substitution');
  await page.getByRole('textbox', { name: 'Filter candidates' }).fill('acm.net');
  const combined = page.locator('.candidate').filter({
    has: page.locator('strong', { hasText: /^acm\.net$/ }),
  });
  await expect(combined).toContainText('Character omission');
  await expect(combined).toContainText('Selected TLD substitution');
  await page.getByRole('textbox', { name: 'Filter candidates' }).fill('acme.test');
  await expect(page.locator('.candidate-name > strong', { hasText: /^acme\.test$/ })).toHaveCount(0);
});

test('multi-part suffix generation preserves selection and remains offline', async ({ page }) => {
  const collection: string[] = [];
  await page.route('**/api/lookup**', async route => { collection.push(route.request().url()); await route.abort(); });
  await page.getByRole('textbox', { name: 'Brand or domain' }).fill('example.co.uk');
  await page.getByRole('textbox', { name: 'TLDs' }).fill('com.au');
  await generateCards(page);
  await page.getByRole('combobox', { name: 'Rows', exact: true }).selectOption('100');
  await page.getByRole('textbox', { name: 'Filter candidates' }).fill('exampl.co.uk');
  const originalSuffix = page.locator('.candidate').filter({ has: page.locator('strong', { hasText: /^exampl\.co\.uk$/u }) });
  await expect(originalSuffix).toContainText('Character omission');
  await page.getByRole('textbox', { name: 'Filter candidates' }).fill('example.com.au');
  const selectedSuffix = page.locator('.candidate').filter({ has: page.locator('strong', { hasText: /^example\.com\.au$/u }) });
  await expect(selectedSuffix).toContainText('Selected TLD substitution');
  await selectedSuffix.getByRole('checkbox').check();
  await expect(selectedSuffix.getByRole('checkbox')).toBeChecked();
  await page.setViewportSize({ width: 320, height: 844 });
  await expectNoHorizontalOverflow(page);
  expect(collection).toEqual([]);
});

test('name-idea generation refuses labels that exceed DNS bounds', async ({ page }) => {
  await page.getByRole('tab', { name: 'Name ideas' }).click();
  await page.getByRole('textbox', { name: 'Keyword' }).fill('a'.repeat(80));
  await page.getByRole('button', { name: 'Generate candidates' }).click();
  await expect(page.getByRole('alert')).toContainText('shorter keyword');
  await expect(page.locator('.candidate')).toHaveCount(0);
});

test('candidate limit guidance and controls do not overflow at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /^Configure generation/u }).click();
  await expect(page.locator('.generation-limits')).toBeVisible();
  await expect(page.locator('.generation-presets')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Keyboard layout' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('structured CT matches render one candidate per canonical domain, newest first', async ({ page }) => {
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);

  await expect(page.locator('.candidate')).toHaveCount(2);
  await page.locator('.view-options > summary').click();
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toHaveValue('certificate-newest');
  await expect(page.locator('.sort-guidance')).toContainText('Certificate-log candidates are ordered by their latest retained observation');
  // Newest last-observation first: other.invalid (2026-09) before example.invalid (2026-06).
  await expect(page.locator('.candidate-name > strong')).toHaveText(['other.invalid', 'example.invalid']);

  await page.getByRole('combobox', { name: 'Candidate sort' }).selectOption('domain');
  await expect(page.getByRole('button', { name: 'Reset view' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset view' }).click();
  await expect(page.getByRole('combobox', { name: 'Candidate sort' })).toHaveValue('certificate-newest');
  await expect(page.locator('.candidate-name > strong')).toHaveText(['other.invalid', 'example.invalid']);

  // Observed hostnames are provenance (rendered as <code>), never separate
  // selectable candidates - the count of checkboxes stays at the two domains.
  await expect(page.locator('.candidate input[type="checkbox"]')).toHaveCount(2);
  await expect(page.locator('.candidate-name > strong', { hasText: 'a.example.invalid' })).toHaveCount(0);
  await expect(page.locator('.ct-hosts code', { hasText: 'a.example.invalid' })).toBeVisible();
});

test('certificate count and CT observation times render as time elements', async ({ page }) => {
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);

  const exampleCard = page.locator('.candidate', { hasText: 'example.invalid' }).first();
  await expect(exampleCard.locator('.ct-stat', { hasText: '4 certificate observations' })).toBeVisible();
  await expect(exampleCard.locator('time[datetime="2026-01-01T00:00:00.000Z"]')).toHaveText('2026-01-01');
  await expect(exampleCard.locator('time[datetime="2026-06-01T00:00:00.000Z"]')).toHaveText('2026-06-01');
});

test('filtering by an observed hostname finds its canonical candidate', async ({ page }) => {
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);

  await page.getByRole('textbox', { name: 'Filter candidates' }).fill('login');
  await expect(page.locator('.candidate')).toHaveCount(1);
  await expect(page.locator('.candidate-name > strong')).toHaveText(['example.invalid']);
});

test('certificate issuance-group pagination exposes every retained group', async ({ page }) => {
  const certificateGroups = Array.from({ length: 13 }, (_, index) => ({
    certificateKey: `id:${index + 1}`,
    domains: [`group-${index + 1}.invalid`],
    hostnames: [`host-${index + 1}.group-${index + 1}.invalid`],
    observedAt: '2026-06-01T00:00:00.000Z',
    wildcardObserved: index === 12,
  }));
  await mockCtSearch(page, {
    ...structuredResponse,
    certCount: certificateGroups.length,
    certificateGroups,
    certificateGroupsTruncated: false,
  });
  await runCtSearch(page);

  const groups = page.locator('.certificate-groups');
  const pagination = groups.getByRole('navigation', { name: 'Certificate issuance group pages' });
  await expect(groups.locator('article')).toHaveCount(12);
  await expect(groups.getByRole('status').first()).toContainText('Showing 1–12 of 13');
  await pagination.getByRole('button', { name: 'Next' }).click();
  await expect(pagination).toContainText('Page 2 of 2');
  await expect(groups.getByText('Certificate group 13', { exact: true })).toBeVisible();
  await expect(groups.locator('article')).toHaveCount(1);
});

test('selection is keyed by canonical domain and is keyboard-accessible', async ({ page }) => {
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);

  await expect(page.getByRole('heading', { name: '0 selected of 2' })).toBeVisible();

  const firstCheckbox = page.locator('.candidate input[type="checkbox"]').first();
  await firstCheckbox.focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { name: '1 selected of 2' })).toBeVisible();
});

test('an allowlisted canonical domain is excluded when a profile is active', async ({ page }) => {
  const profile = {
      id: 'p1', name: 'Example', officialDomains: ['example.invalid'], productNames: [], tlds: [],
      approvedPartnerDomains: [], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [],
      trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': 'p1',
    'whoisleuth:ct-search-history:v1': currentBrowserLocalDocument('ct_history', {
      entries: [{
        query: 'example', baselineAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z',
        domains: ['other.invalid'],
        history: [{ checkedAt: '2026-05-01T00:00:00.000Z', resultCount: 1, certificateCount: 1, newCount: 0, newDomains: [], truncated: false }],
      }],
    }),
  });
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);

  const scope = page.getByRole('region', { name: 'Active Brand Profile', exact: true });
  await expect(scope).toContainText('Example');
  await expect(scope).toContainText('example.invalid');
  await expect(page.locator('.candidate')).toHaveCount(1);
  await expect(page.locator('.candidate-name > strong')).toHaveText(['other.invalid']);
  await expect(page.locator('.status')).toContainText('excluded 1 exact profile match');
  await page.getByText('Excluded by exact profile match (1)', { exact: true }).click();
  const excluded = page.getByRole('list', { name: 'Excluded discovery candidates', exact: true });
  await expect(excluded.getByRole('listitem')).toHaveCount(1);
  await expect(excluded).toContainText('example.invalid');
  await expect(excluded).toContainText('Exact official-domain declaration');
  await expect(excluded.getByRole('checkbox')).toHaveCount(0);
  await expect(page.locator('.status')).toContainText('0 first observed · 0 reappeared · 1 continuing since the previous complete search');
  await expect(page.getByRole('button', { name: 'Not in prior complete · 0' })).toBeVisible();
  await expect(page.locator('.ct-history-state.continuing')).toHaveCount(1);
});

test('fully excluded candidates remain inspectable without being selectable for collection', async ({ page }) => {
  const profile = {
    id: 'all-excluded', name: 'Review fixture', officialDomains: ['example.invalid'], productNames: [], tlds: [],
    approvedPartnerDomains: ['other.invalid'], allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [],
    trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': profile.id,
  });
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);
  await expect(page.locator('.candidate')).toHaveCount(0);
  await page.getByText('Excluded by exact profile match (2)', { exact: true }).click();
  const excluded = page.getByRole('list', { name: 'Excluded discovery candidates', exact: true });
  await expect(excluded.getByRole('listitem')).toHaveCount(2);
  await expect(excluded).toContainText('Exact official-domain declaration');
  await expect(excluded).toContainText('Exact approved-partner declaration');
  await expect(excluded.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Continue to Bulk/u })).toHaveCount(0);
});

test('Continue to Bulk loads canonical domains and CT provenance survives the handoff', async ({ page }) => {
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);

  await page.getByRole('button', { name: 'Select filtered (2)' }).click();
  await page.getByRole('button', { name: 'Continue to Bulk with 2' }).click();
  await expect(page).toHaveURL(/\/bulk/);

  const textarea = page.locator('#domains');
  await expect(textarea).toHaveValue(/example\.invalid/);
  await expect(textarea).toHaveValue(/other\.invalid/);
  await expect(page.locator('.handoff')).toContainText('Loaded 2 candidates from Certificates');
});

test.describe('CT provenance badge in Bulk results', () => {
  test.use({ allowExpectedBulkLookup400Noise: true });

  test('a scanned CT candidate shows the Certificate Transparency provenance indicator', async ({ page }) => {
    await page.route('**/api/lookup**', (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Rejected in test' }) }),
    );
    await mockCtSearch(page, structuredResponse);
    await runCtSearch(page);
    await page.getByRole('button', { name: 'Select filtered (2)' }).click();
    await page.getByRole('button', { name: 'Continue to Bulk with 2' }).click();
    await expect(page).toHaveURL(/\/bulk/);

    await page.getByRole('button', { name: /^Scan 2 domains$/ }).click();
    await expect(page.locator('.status')).toHaveText('Attempted 2 of 2 lookups · 0 returned results · 2 failed.', { timeout: 20_000 });

    const exampleRow = page.locator('.results-table tbody tr', { hasText: 'example.invalid' }).first();
    const ctDetails = exampleRow.locator('details.ct-source');
    await expect(ctDetails.locator('summary')).toHaveText('Certificate Transparency');
    await ctDetails.locator('summary').click();
    await expect(ctDetails).toContainText('2 observed hostnames');
    await expect(ctDetails).toContainText('4 certificate observations');
    await expect(ctDetails.locator('time[datetime="2026-06-01T00:00:00.000Z"]')).toBeVisible();
  });
});

test('Bulk marks a CT candidate whose earliest certificate predates its current registration', async ({ page }) => {
  // example.invalid was first logged on 1 January 2026; other.invalid on 1 February 2026.
  const created: Record<string, string> = { 'example.invalid': '2026-05-01T00:00:00.000Z', 'other.invalid': '2025-01-01T00:00:00.000Z' };
  const requests: string[] = [];
  await page.route('**/api/lookup?*', (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') ?? '';
    requests.push(domain);
    return route.fulfill({ json: {
      availability: { applicable: true, domain, observedAt: '2026-07-20T00:05:00.000Z', state: 'registered', confidence: 'high',
        registrar: { name: 'Example Registrar' }, createdDate: created[domain], source: 'rdap', nameservers: ['ns1.shared.example'] },
      diagnostics: { version: 7, rdap: { status: 'complete', fetchedAt: '2026-07-20T00:00:00.000Z' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } });
  });
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);
  await page.getByRole('button', { name: 'Select filtered (2)' }).click();
  await page.getByRole('button', { name: 'Continue to Bulk with 2' }).click();
  await page.getByRole('button', { name: /^Scan 2 domains$/ }).click();
  await expect(page.locator('.status')).toHaveText('Completed 2 of 2 lookups.', { timeout: 20_000 });

  const earlier = page.locator('.results-table tbody tr', { hasText: 'example.invalid' }).first();
  await expect(earlier.getByText('Certificate logged before current registration', { exact: true })).toBeVisible();
  await earlier.locator('details.ct-source summary').click();
  await expect(earlier.locator('details.ct-source')).toContainText('120 days before the current registration was created');
  await expect(earlier.locator('details.ct-source')).toContainText('does not identify a previous or current owner');
  const later = page.locator('.results-table tbody tr', { hasText: 'other.invalid' }).first();
  await expect(later.getByText('Certificate logged before current registration', { exact: true })).toHaveCount(0);
  await later.locator('details.ct-source summary').click();
  await expect(later.locator('details.ct-source')).toContainText('does not show that the current registration is the first');

  // The original Discover URL still names a consumed handoff. Returning must
  // reopen its collected rows, not an empty queue or a different session.
  await earlier.getByRole('button', { name: 'Open Lookup for example.invalid', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lookup', exact: true })).toBeVisible();
  const returnLink = page.getByRole('link', { name: 'Back to Bulk results' });
  await expect(returnLink).toBeVisible();
  await page.goBack();
  await expect(page.locator('.results-table tbody tr')).toHaveCount(2);
  await expect(earlier.getByText('Certificate logged before current registration', { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const openLookup = earlier.getByRole('button', { name: 'Open Lookup for example.invalid', exact: true });
  const more = earlier.getByRole('button', { name: /details for example\.invalid/u });
  const risk = earlier.getByRole('button', { name: 'Risk factors for example.invalid: Low priority', exact: true });
  const riskDetails = page.getByRole('region', { name: 'Risk explanation for example.invalid' });
  const riskWidthRatio = () => riskDetails.evaluate(detail => detail.getBoundingClientRect().width / detail.closest('tr')!.getBoundingClientRect().width);
  await expect(openLookup).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(risk).toHaveAttribute('aria-expanded', 'false');
  await expect(riskDetails).toHaveCount(0);
  await more.click();
  await risk.click();
  await expect(riskDetails).toContainText('No profile applied to this scan');
  await expect.poll(riskWidthRatio).toBeGreaterThan(0.8);
  const save = earlier.getByRole('button', { name: 'Add example.invalid to shortlist', exact: true });
  await save.click();
  const shortlist = page.getByRole('region', { name: 'Results', exact: true }).getByRole('button', { name: /^Shortlist \(1\)/u });
  await expect(shortlist).toBeVisible();
  await openLookup.press('Enter');
  await expect(returnLink).toBeInViewport({ ratio: 1 });
  await expect.poll(() => returnLink.evaluate(link =>
    link.getBoundingClientRect().top >= document.querySelector('.shell .site-header')!.getBoundingClientRect().bottom)).toBe(true);
  await returnLink.press('Enter');
  await expect(page.locator('.results-table tbody tr[id]')).toHaveCount(2);
  await expect(openLookup).toBeFocused();
  await expect(openLookup).toBeInViewport();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(risk).toHaveAttribute('aria-expanded', 'true');
  await expect(riskDetails).toBeVisible();
  await expect.poll(riskWidthRatio).toBeGreaterThan(0.8);
  await expect(page.locator('#domains')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit inputs', exact: true })).toBeVisible();
  await shortlist.click();
  await expect(page.getByRole('heading', { name: 'Shortlist · 1', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(requests.slice().sort()).toEqual(['example.invalid', 'other.invalid']);
});

test('a complete CT baseline persists across reload and labels newly observed domains', async ({ page }) => {
  let requestCount = 0;
  await page.route('**/api/ct-search**', (route) => {
    requestCount += 1;
    const body = requestCount === 1 ? initialBaselineResponse : structuredResponse;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await runCtSearch(page);
  await expect(page.locator('.status')).toContainText('Saved as the first local baseline');
  await expect(page.locator('.ct-history-state.first_observed')).toHaveCount(1);

  await page.reload();
  await runCtSearch(page);
  await expect(page.locator('.status')).toContainText('1 first observed · 0 reappeared · 1 continuing since the previous complete search');
  await expect(page.locator('.ct-history-state.first_observed')).toHaveCount(1);
  await expect(page.locator('.candidate', { has: page.locator('.ct-history-state.first_observed') }).locator('.candidate-name > strong')).toHaveText('other.invalid');
  const history = page.locator('details.ct-history');
  await history.locator(':scope > summary').click();
  await history.locator('.ct-checks > summary').click();
  const plot = history.getByRole('img', { name: 'Certificate search trend across 2 retained checks, including 0 capped lower-bound checks, positioned by elapsed check time' });
  await expect(plot).toBeVisible();
  await expect(plot.locator('.axis-timestamp')).toHaveCount(2);
  for (const label of await plot.locator('.axis-timestamp').allTextContents()) {
    expect(label).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
  }
  await expect(plot.locator('line.trend-segment')).toHaveCount(1);
  await expect(history).toContainText('Horizontal spacing represents elapsed time');

  const newOnly = page.getByRole('button', { name: 'Not in prior complete · 1' });
  await newOnly.click();
  await expect(newOnly).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.candidate')).toHaveCount(1);
  await expect(page.locator('.candidate-name > strong')).toHaveText(['other.invalid']);
});

test('complete CT history distinguishes a reappearance from first and continuing observations', async ({ page }) => {
  let requestCount = 0;
  await page.route('**/api/ct-search**', (route) => {
    requestCount += 1;
    const body = requestCount === 1
      ? initialBaselineResponse
      : requestCount === 2
        ? otherOnlyResponse
        : structuredResponse;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await runCtSearch(page);
  await runCtSearch(page);
  await expect(page.locator('.status')).toContainText('1 first observed · 0 reappeared · 0 continuing since the previous complete search');
  await runCtSearch(page);
  await expect(page.locator('.status')).toContainText('0 first observed · 1 reappeared · 1 continuing since the previous complete search');
  const reappeared = page.locator('.candidate', { has: page.locator('.ct-history-state.reappeared') });
  await expect(reappeared.locator('.candidate-name > strong')).toHaveText('example.invalid');
  await expect(reappeared).toContainText('Reappeared after complete-baseline absence');
  await expect(page.locator('.candidate', { has: page.locator('.ct-history-state.continuing') }).locator('.candidate-name > strong')).toHaveText('other.invalid');
});

test('a repeated certificate search cannot roll the saved baseline backwards', async ({ page }) => {
  let count = 0;
  await page.route('**/api/ct-search**', route => route.fulfill({ json: ++count === 1 ? initialBaselineResponse : otherOnlyResponse }));
  await page.clock.setFixedTime('2026-12-10T00:00:00Z');
  await runCtSearch(page);
  const before = await readBrowserLocalCollection(page, 'ct_history', { minimumRecords: 1 });
  await page.clock.setFixedTime('2026-12-09T00:00:00Z');
  await runCtSearch(page);
  await expect(page.getByRole('status').filter({ hasText: 'not later than the saved history' })).toBeVisible();
  await expect(page.locator('.candidate-name > strong')).toHaveText('other.invalid');
  const after = await readBrowserLocalCollection(page, 'ct_history', { minimumRecords: 1 });
  expect(after.records).toEqual(before.records);
});

test('certificate history uses a compact mobile summary without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  let requestCount = 0;
  await page.route('**/api/ct-search**', (route) => {
    requestCount += 1;
    const body = requestCount === 1 ? initialBaselineResponse : structuredResponse;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await runCtSearch(page);
  await runCtSearch(page);
  const history = page.locator('details.ct-history');
  await history.locator(':scope > summary').click();
  await history.locator('.ct-checks > summary').click();

  const summary = history.locator('.ct-trend-summary');
  await expect(summary).toBeVisible();
  await expect(summary.locator('dt')).toHaveText(['First', 'Latest', 'Peak', 'Newly found', 'Capped checks']);
  await expect(summary.locator('dd')).toHaveText(['1', '2', '2', '1', '0']);
  const desktopCertificateTrend = history.locator('.ct-trend svg');
  await expect(desktopCertificateTrend).toHaveCount(1);
  await expect(desktopCertificateTrend).toBeHidden();
  await expect.poll(() => history.locator('.ct-trend').evaluate((element) => (
    element.scrollWidth <= element.clientWidth
  ))).toBe(true);
  await expect.poll(() => page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ))).toBe(true);
});

test('previous certificate searches can be reused and deleted', async ({ page }) => {
  await mockCtSearch(page, { ...initialBaselineResponse, keyword: 'Example Brand' });
  await runCtSearch(page, 'Example Brand');

  const history = page.locator('details.ct-history');
  const historySummary = history.locator(':scope > summary');
  await expect(historySummary).toContainText('Previous certificate searches · 1');
  await historySummary.click();
  await expect(history).toContainText('example brand');
  await expect(history).toContainText('1 retained check');
  await history.locator('.ct-checks > summary', { hasText: 'View check history' }).click();
  await expect(history.locator('.ct-checks')).toContainText('1 result · 1 first · 0 reappeared · 0 continuing');

  await page.locator('.fields input').first().fill('different');
  await history.getByRole('button', { name: 'Use example brand certificate search' }).click();
  await expect(page.locator('.fields input').first()).toHaveValue('example brand');

  page.once('dialog', (dialog) => dialog.accept());
  await history.getByRole('button', { name: 'Delete example brand certificate history' }).click();
  await expect(page.locator('details.ct-history')).toHaveCount(0);
});

test('certificate history distinguishes exact capacity from confirmed pruning', async ({ page }) => {
  test.slow();
  await migrateLegacyBrowserData(page, {
    'whoisleuth:ct-search-history:v1': ctHistoryStoreFixture(20),
  }, { clearStorage: true });
  await page.getByRole('tab', { name: 'Certificates' }).click();

  let history = page.locator('details.ct-history');
  await history.locator(':scope > summary').click();
  await history.locator('.ct-checks > summary').click();
  await expect(history.locator('.history-limit')).toContainText('At capacity with 20 retained checks');
  await expect(history.locator('.history-limit')).toContainText('No older check has been discarded');
  await expect(history.locator('.axis-timestamp')).toHaveText([
    '2026-01-01T12:00:00.000Z',
    '2026-01-20T12:19:00.000Z',
  ]);

  await migrateLegacyBrowserData(page, {
    'whoisleuth:ct-search-history:v1': ctHistoryStoreFixture(21),
  }, { clearStorage: true });
  await page.getByRole('tab', { name: 'Certificates' }).click();
  history = page.locator('details.ct-history');
  await history.locator(':scope > summary').click();
  await history.locator('.ct-checks > summary').click();
  await expect(history.locator('.history-limit')).toContainText('1 older check was discarded by local retention');
  await expect(history.locator('.history-limit')).not.toContainText('No older check has been discarded');
  await expect(history.locator('.axis-timestamp')).toHaveText([
    '2026-01-02T12:01:00.000Z',
    '2026-01-21T12:20:00.000Z',
  ]);
  const stored = await readBrowserLocalCollection(page, 'ct_history', { minimumRecords: 1 });
  expect(stored.manifest.schemaVersion).toBe(3);
  expect(stored.records[0]?.value).toMatchObject({
    discardedCheckCount: 1,
    discardedCheckCountKnown: true,
    discardedCheckCountCapped: false,
  });
});

test('a capped search does not replace the previous complete baseline', async ({ page }) => {
  let requestCount = 0;
  await page.route('**/api/ct-search**', (route) => {
    requestCount += 1;
    const body = requestCount === 2
      ? { ...structuredResponse, truncated: true }
      : initialBaselineResponse;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await runCtSearch(page);
  const complete = await readBrowserLocalCollection(page, 'ct_history', { minimumRecords: 1 });
  const completeValue = complete.records[0]!.value as { domains: string[]; baselineAt: string };
  expect(completeValue.domains).toEqual(['example.invalid']);
  await runCtSearch(page);
  await expect(page.locator('.status')).toContainText('Capped results did not replace that baseline');
  const capped = await readBrowserLocalCollection(page, 'ct_history', { minimumRecords: 1 });
  expect(capped.records[0]?.value).toMatchObject({ domains: completeValue.domains, baselineAt: completeValue.baselineAt });
  await expect(page.locator('.ct-history-state.unclassified_partial')).toHaveCount(2);
  await expect(page.locator('.ct-history-state.reappeared')).toHaveCount(0);
  const history = page.locator('details.ct-history');
  await history.locator(':scope > summary').click();
  await history.locator('.ct-checks > summary').click();
  const plot = history.getByRole('img', { name: /including 1 capped lower-bound check, positioned by elapsed check time/u });
  await expect(plot).toBeVisible();
  const cappedMarker = plot.locator('polygon.trend-marker.capped');
  await expect(cappedMarker).toHaveCount(1);
  await expect(cappedMarker.locator('title')).toContainText('at least 2 results, at least 1 new');
  await expect(plot.locator('line.trend-segment')).toHaveCount(0);
  await expect(plot.locator(':scope > title')).toContainText('including 1 capped lower-bound check');
  await expect(history).toContainText('1 capped check is a diamond lower-bound marker');
  await expect(history).toContainText('Segments touching a capped check are omitted, leaving visible gaps');
  const cappedHistoryRow = history.locator('.ct-checks li', { hasText: 'capped lower bound' });
  await expect(cappedHistoryRow).toContainText('At least 2 results · continuity and reappearance unclassified · capped lower bound');

  await page.setViewportSize({ width: 393, height: 852 });
  const summary = history.locator('.ct-trend-summary');
  await expect(summary).toBeVisible();
  await expect(summary.locator('dd')).toHaveText(['1', 'At least 2', 'At least 2', 'At least 1', '1']);

  // Continue after independently proving that the capped write preserved the
  // exact complete baseline, rather than inferring it from set intersection.
  await runCtSearch(page);
  await expect(page.locator('.status')).toContainText('0 first observed · 0 reappeared · 1 continuing since the previous complete search');
  await expect(page.locator('.ct-history-state.continuing')).toHaveCount(1);
});

test('corrupt local CT history remains unavailable and is never replaced by a new baseline', async ({ page }) => {
  const malformed = '{broken-json';
  await migrateLegacyBrowserData(page, { 'whoisleuth:ct-search-history:v1': malformed });

  await expect(page.getByRole('heading', { name: 'Browser-local data unavailable' })).toBeVisible();
  await expect(page.getByText('Legacy Certificate Transparency history data is malformed and was not migrated.')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('whoisleuth:ct-search-history:v1'))).toBe(malformed);
  const retained = await page.evaluate(async (collectionId) => {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'whoisleuth-browser-data-v1')) {
      return { manifest: false, records: 0 };
    }
    const request = indexedDB.open('whoisleuth-browser-data-v1');
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(['manifests', 'records'], 'readonly');
      const manifestRequest = transaction.objectStore('manifests').get(collectionId);
      const recordsRequest = transaction.objectStore('records').index('collection').count(collectionId);
      const [manifest, records] = await Promise.all([
        new Promise<unknown>((resolve, reject) => {
          manifestRequest.onsuccess = () => resolve(manifestRequest.result);
          manifestRequest.onerror = () => reject(manifestRequest.error);
        }),
        new Promise<number>((resolve, reject) => {
          recordsRequest.onsuccess = () => resolve(recordsRequest.result);
          recordsRequest.onerror = () => reject(recordsRequest.error);
        }),
      ]);
      return { manifest: manifest !== undefined, records };
    } finally {
      database.close();
    }
  }, 'ct_history');
  expect(retained).toEqual({ manifest: false, records: 0 });
});

test('a browser storage write failure does not hide valid CT search results', async ({ page }) => {
  await expect(page.getByRole('tab', { name: 'Certificates' })).toBeVisible();
  await readBrowserLocalCollection(page, 'ct_history');
  await failBrowserLocalManifestWrites(page, 'ct_history');
  await mockCtSearch(page, initialBaselineResponse);
  await runCtSearch(page);

  await expect(page.locator('.candidate')).toHaveCount(1);
  await expect(page.locator('.candidate-name > strong')).toHaveText(['example.invalid']);
  await expect(page.locator('.status')).toContainText('Found 1 registrable domain from 4 certificate log rows');
  await expect(page.locator('.ct-history-notice')).toContainText('out of storage space');
});

test('a future CT history schema is never overwritten by an older app', async ({ page }) => {
  const future = { version: 4, entries: [{ future: true }] };
  await migrateLegacyBrowserData(page, { 'whoisleuth:ct-search-history:v1': future });

  await expect(page.getByRole('heading', { name: 'Browser-local data unavailable' })).toBeVisible();
  await expect(page.getByText(/created by a newer app version/)).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('whoisleuth:ct-search-history:v1') || 'null'));
  expect(stored).toEqual(future);
});

test('switching tabs during an in-flight CT request does not leave the UI stuck', { tag: '@timing-sensitive' }, async ({ page }) => {
  let markFirstRequestStarted = () => {};
  const firstRequestStarted = new Promise<void>((resolve) => {
    markFirstRequestStarted = resolve;
  });
  let releaseFirstResponse = () => {};
  const firstResponseReleased = new Promise<void>((resolve) => {
    releaseFirstResponse = resolve;
  });
  let requestCount = 0;
  await page.route('**/api/ct-search**', async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      markFirstRequestStarted();
      await firstResponseReleased;
    }
    try {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(structuredResponse) });
    } catch {
      /* request was aborted by the tab switch; nothing to fulfill */
    }
  });

  await page.getByRole('tab', { name: 'Certificates' }).click();
  await page.locator('.fields input').first().fill('example');
  await page.getByRole('button', { name: 'Search certificates' }).click();
  await firstRequestStarted;
  await expect(page.getByRole('button', { name: /Searching/ })).toBeDisabled();

  // Switch tabs mid-request: the loading/disabled state must not get stuck.
  await page.getByRole('tab', { name: 'Lookalikes' }).click();
  releaseFirstResponse();
  await expect(page.getByRole('button', { name: 'Generate candidates' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Searching/ })).toHaveCount(0);

  // A fresh search still works after returning to the Certificates tab.
  await page.getByRole('tab', { name: 'Certificates' }).click();
  await page.locator('.fields input').first().fill('example');
  await page.getByRole('button', { name: 'Search certificates' }).click();
  await expect(page.locator('.candidate')).toHaveCount(2);
});

test('a malformed structured response shows a visible error and no stale candidates', async ({ page }) => {
  await mockCtSearch(page, { keyword: 'example', matches: 'not-an-array' });
  await runCtSearch(page);

  await expect(page.getByRole('alert')).toContainText('malformed');
  await expect(page.locator('.candidate')).toHaveCount(0);
});

test('no horizontal overflow at 390px for structured CT results', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCtSearch(page, structuredResponse);
  await runCtSearch(page);

  await expect(page.locator('.candidate')).toHaveCount(2);
  await expectNoHorizontalOverflow(page);
});

test('discovery methods share one row and reveal either end without moving the page', async ({ page }) => {
  for (const width of [320, 360, 375]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto('/discover');
    const methods = page.getByRole('tablist', { name: 'Discovery method' });
    await expect(methods.getByRole('tab')).toHaveCount(4);
    const tabs = methods.getByRole('tab');
    const first = tabs.first(), last = tabs.last();
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await first.focus();
    const top = await methods.evaluate(node => node.getBoundingClientRect().top);
    for (const [key, previous, next] of [['End', first, last], ['Home', last, first]] as const) {
      await previous.press(key);
      await expect(next).toBeFocused();
      await expect(next).toHaveAttribute('aria-selected', 'true');
      await expect(next).toBeInViewport({ ratio: 1 });
      expect(await tabs.evaluateAll(nodes => new Set(nodes.map(node => node.getBoundingClientRect().top)).size)).toBe(1);
      expect(await methods.evaluate(node => node.getBoundingClientRect().top)).toBeCloseTo(top, 0);
    }
    await expectNoHorizontalOverflow(page);
  }
});
