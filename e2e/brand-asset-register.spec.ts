import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { caseRecord } from './case-test-fixtures';
import {
  currentBrandProfileBrowserStore,
  currentBrowserLocalDocument,
  expectNoHorizontalOverflow,
  holdBrowserLocalTransaction,
  failBrowserLocalCollectionReads,
  migrateLegacyBrowserData,
  readBrowserLocalCollection,
  useTheme,
} from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';

const DATABASE_NAME = 'whoisleuth-browser-data-v1';
const PROFILES_KEY = 'whois-rdap-brand-profiles-v1';
const ACTIVE_KEY = 'whois-rdap-active-brand-profile-v1';
const CASES_KEY = 'whois-rdap-cases-v1';
const RELATIONSHIPS_KEY = 'whoisleuth-relationship-observations-v1';
const PROFILE_ID = 'asset-profile';
const NOW = '2026-08-13T00:00:00.000Z';
const LATER = '2026-08-13T01:00:00.000Z';

function profileFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: PROFILE_ID,
    name: 'Asset fixture profile',
    officialDomains: ['official.example'],
    productNames: [],
    tlds: ['example'],
    approvedPartnerDomains: ['partner.example'],
    allowlistedDomains: ['allowlisted.example'],
    allowlistedRegistrars: [],
    dkimSelectors: [],
    retiredDkimSelectors: [],
    mailProtectionProfile: 'standard',
    protectionAttestations: [],
    desiredPostureBaselines: [],
    trademarkOwner: '',
    trademarkRegistration: '',
    officialFaviconHash: '',
    officialFaviconPHash: '',
    pageBaseline: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function relationshipFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'relationship-imported-id-is-rederived',
    type: 'nameserver_set',
    label: 'Shared nameserver set',
    method: 'Exact normalised set',
    normalizedValue: 'ns1.shared.example · ns2.shared.example',
    displayValue: 'ns1.shared.example · ns2.shared.example',
    domains: ['official.example', 'lead.example'],
    description: 'Fixture relationship.',
    classification: 'derived',
    source: 'bulk_relationship_analysis',
    sourceVersion: 1,
    observedAt: NOW,
    retainedAt: LATER,
    complete: true,
    truncated: false,
    limitations: [],
    ...overrides,
  };
}

test('review a selected application CSV against the current Brand without changing it', async ({ page }) => {
  await page.clock.setFixedTime('2026-11-21T00:00:00.000Z');
  const profile = profileFixture({ name: 'example' });
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profile]), [ACTIVE_KEY]: PROFILE_ID,
  }, { destination: '/brands?workbench=applications' });
  const review = page.getByRole('region', { name: 'Compare top-level domain applications' });
  await expect(review).toBeVisible();
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  await review.getByLabel('Select Applications CSV').setInputFiles({ name: 'applications.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Primary String,Application ID,Applicant Name,Application Status\nexample,APP-7,Example Registry,Deactivated\nexamples,APP-8,Example Registry,Active\n') });
  await review.getByLabel('Date you obtained the CSV').fill('2026-11-20');
  await review.getByRole('button', { name: 'Compare selected applications' }).click();
  const matches = review.getByRole('list', { name: 'Matching application records' });
  await expect(matches.getByRole('listitem')).toHaveCount(1);
  await expect(matches).toContainText('.example · Deactivated');
  expect((await readBrowserLocalCollection(page, 'brand_profiles')).records).toEqual(before.records);
  for (const theme of ['dark', 'light'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
    }
  }
  await review.getByRole('button', { name: 'Remove file' }).click();
  await expect(matches).toHaveCount(0);
});

test('compare two dated application editions without reading absence as withdrawal', async ({ page }) => {
  await page.clock.setFixedTime('2026-11-21T00:00:00.000Z');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture({ name: 'example' })]), [ACTIVE_KEY]: PROFILE_ID,
  }, { destination: '/brands?workbench=applications' });
  const review = page.getByRole('region', { name: 'Compare two dated application editions' });
  const header = 'Primary String,Application ID,Applicant Name,Application Status,Application Type';
  const csv = (...rows: string[]) => ({ name: 'applications.csv', mimeType: 'text/csv', buffer: Buffer.from([header, ...rows].join('\n')) });
  await review.getByLabel('Select earlier Applications CSV').setInputFiles(csv(
    'example,APP-7,Example Registry,Active,New gTLD', 'example,APP-7,Example Registry,Active,Replacement String', 'example,APP-9,Other Registry,Active,New gTLD'));
  await review.getByLabel('Date you obtained the earlier CSV').fill('2026-10-07');
  await review.getByLabel('Select later Applications CSV').setInputFiles(csv(
    'example,APP-7,Example Registry,Deactivated,New gTLD', 'example,APP-7,Example Registry,Active,Replacement String'));
  await review.getByLabel('Date you obtained the later CSV').fill('2026-11-20');
  await review.getByRole('button', { name: 'Compare selected editions' }).click();
  const records = review.getByRole('list', { name: 'Compared application records' });
  await expect(records.locator(':scope > li')).toHaveCount(3);
  await expect(records).toContainText('original string · application APP-7');
  await expect(records).toContainText('designated replacement string · application APP-7');
  await expect(records).toContainText('Status Active → Deactivated (a final status in the later file)');
  await expect(records).toContainText('Not in the later file · this is not a withdrawal');
  await expect(review.getByText('By application ID and stated role')).toBeVisible();
  for (const theme of ['dark', 'light'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
    }
  }
  // A reversed date order is refused rather than compared backwards.
  await review.getByLabel('Date you obtained the earlier CSV').fill('2026-11-21');
  await review.getByRole('button', { name: 'Compare selected editions' }).click();
  await expect(review.getByRole('alert')).toContainText('obtained after the later one');
  await expect(records).toHaveCount(0);
});

function registerEntries(options: {
  profile?: Record<string, unknown>;
  cases?: unknown[];
  relationships?: unknown[];
  activeId?: string | null;
} = {}) {
  return {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([options.profile ?? profileFixture()]),
    [ACTIVE_KEY]: options.activeId === undefined ? PROFILE_ID : options.activeId,
    [CASES_KEY]: {
      version: CASE_SCHEMA_VERSION,
      cases: options.cases ?? [
        caseRecord({
          id: 'asset-case',
          domain: 'case.example',
          brandProfileIds: [PROFILE_ID],
          source: 'manual',
          createdAt: LATER,
          updatedAt: LATER,
        }),
      ],
    },
    [RELATIONSHIPS_KEY]: currentBrowserLocalDocument('relationship_observations', {
      observations: options.relationships ?? [relationshipFixture()],
    }),
  };
}

async function seedRegister(
  page: Page,
  destination = '/brands?view=assets',
  options: Parameters<typeof registerEntries>[0] = {},
) {
  await migrateLegacyBrowserData(page, registerEntries(options), { destination });
  await expect(page.getByRole('heading', {
    name: destination.startsWith('/brands') ? 'Brands' : 'Dashboard',
    exact: true,
  })).toBeVisible();
}

/** Compare the spoken name with the text on screen. Visually hidden text has a one-pixel box, but still counts as text content. */
async function expectAssetsTab(page: Page, name: string, shown: string) {
  const assets = page.getByRole('tab', { name: /^Assets/u });
  await expect(assets).toHaveAccessibleName(name);
  await expect.poll(() => assets.evaluate((tab) => {
    const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
    let text = '';
    while (walker.nextNode()) {
      const box = walker.currentNode.parentElement?.getBoundingClientRect();
      if (box && box.width > 1 && box.height > 1) text += walker.currentNode.textContent;
    }
    return text.replace(/\s+/gu, ' ').trim();
  })).toBe(shown);
}

test('allowlist impact previews exact draft entries without saving or reclassifying workspace Cases', async ({ page }) => {
  await seedRegister(page, '/brands');
  const manager = page.getByRole('region', { name: 'Allowlist', exact: true });
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  const casesBefore = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });
  await manager.getByText('Preview domain exclusions', { exact: true }).click();
  const preview = manager.getByLabel('Domains to preview');
  await preview.fill('official.example\npartner.example\nallowlisted.example\nsub.allowlisted.example\ncase.example');
  const show = manager.getByRole('button', { name: 'Preview draft effect', exact: true });
  await show.click();
  const impact = manager.getByRole('region', { name: 'Domain exclusion impact', exact: true });
  await expect(impact.getByRole('heading')).toBeFocused();
  await expect(impact).toContainText('0 would be newly excluded');
  await manager.getByLabel('Add domains').fill('case.example');
  await show.click();
  await expect(impact).toContainText('0 would be newly excluded');
  await manager.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(impact).toContainText('1 would be newly excluded');
  await expect(impact.getByRole('listitem').filter({ hasText: 'sub.allowlisted.example' })).toContainText('Draft: Not excluded');
  await expect(impact.getByRole('listitem').filter({ hasText: /^official\.example/u })).toContainText('Exact official-domain declaration');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 1920]) {
      await page.setViewportSize({ width, height: 844 }); await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await manager.evaluate(element => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - 90, behavior: 'instant' }));
        await page.screenshot({ path: test.info().outputPath(`allowlist-${theme}-${width}.png`) });
      }
    }
  }
  await preview.fill('valid.example\nhttps://invalid.example/path');
  await show.click();
  await expect(impact.getByRole('listitem')).toHaveCount(0);
  await expect(impact).toContainText('No partial preview');
  await preview.fill(Array.from({ length: 51 }, (_, index) => `preview-${index}.example`).join('\n'));
  await show.click();
  await expect(impact.getByRole('listitem')).toHaveCount(50);
  await impact.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(impact.getByRole('listitem')).toHaveCount(1);
  await expect(impact.getByRole('heading')).toBeFocused();
  await preview.fill('');
  await manager.getByLabel('Add a retained Case domain').selectOption('case.example');
  await expect(preview).toHaveValue('case.example');
  expect(await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).toEqual(before);
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(casesBefore);
  expect(requests).toEqual([]);
});

async function rawCollectionSnapshot(page: Page, collection: string) {
  return page.evaluate(async ({ databaseName, collectionId }) => {
    const request = indexedDB.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(['manifests', 'records'], 'readonly');
      const manifestRequest = transaction.objectStore('manifests').get(collectionId);
      const recordsRequest = transaction.objectStore('records').index('collection').getAll(collectionId);
      const [manifest, records] = await Promise.all([
        new Promise<unknown>((resolve, reject) => {
          manifestRequest.onsuccess = () => resolve(manifestRequest.result);
          manifestRequest.onerror = () => reject(manifestRequest.error);
        }),
        new Promise<unknown[]>((resolve, reject) => {
          recordsRequest.onsuccess = () => resolve(recordsRequest.result as unknown[]);
          recordsRequest.onerror = () => reject(recordsRequest.error);
        }),
      ]);
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        transaction.onerror = () => undefined;
      });
      return {
        manifest: JSON.stringify(manifest),
        records: records.map((record) => JSON.stringify(record)).sort(),
      };
    } finally {
      database.close();
    }
  }, { databaseName: DATABASE_NAME, collectionId: collection });
}

async function installFutureManifest(page: Page, collection: string) {
  await page.evaluate(async ({ databaseName, collectionId }) => {
    const request = indexedDB.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction('manifests', 'readwrite');
      const store = transaction.objectStore('manifests');
      const getRequest = store.get(collectionId);
      const manifest = await new Promise<Record<string, unknown>>((resolve, reject) => {
        getRequest.onsuccess = () => resolve(getRequest.result as Record<string, unknown>);
        getRequest.onerror = () => reject(getRequest.error);
      });
      store.put({ ...manifest, schemaVersion: 99, futureMarker: 'preserve-byte-equivalent-values' });
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        transaction.onerror = () => undefined;
      });
    } finally {
      database.close();
    }
  }, { databaseName: DATABASE_NAME, collectionId: collection });
}

test('renders the deterministic register as a desktop table and mobile cards in both compact widths', async ({ page }) => {
  await useTheme(page, 'dark');
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedRegister(page);

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('tab', { name: /Assets/u })).toHaveAttribute('aria-selected', 'true');
  const register = page.getByRole('region', { name: 'Brand asset register' });
  const registerTable = register.getByRole('table', { includeHidden: true });
  await expect(registerTable).toBeVisible();
  await expect(register.locator('.asset-cards')).toHaveCount(1);
  await expect(register.locator('.asset-cards')).toBeHidden();
  const officialRow = register.getByRole('row', { name: /official\.example/u });
  await expect(officialRow).toContainText('Official');
  await expect(officialRow).toContainText('Observed lead');
  const caseLink = register.getByRole('row', { name: /case\.example/u }).getByRole('link');
  await expect(caseLink).toHaveAccessibleName('Case · Manual Case — asset-case for case.example');
  await expect(caseLink).toHaveAttribute('href', '/cases?case=asset-case');
  const relationshipLink = officialRow.getByRole('link', { name: /^Shared nameserver set/u });
  await expect(relationshipLink).toHaveAttribute('href', /\/monitor\?view=relationships&observation=relationship-/u);
  await expect(relationshipLink).toHaveAccessibleName(/^Shared nameserver set — relationship-.+ for official\.example$/u);
  const relationshipHref = await relationshipLink.getAttribute('href');
  if (!relationshipHref) throw new Error('Expected the retained relationship destination.');
  await expect(register).not.toContainText('ns1.shared.example');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(registerTable).toHaveCount(1);
    await expect(registerTable).toBeHidden();
    await expect(register.locator('.asset-cards')).toBeVisible();
    await expect(register.locator('.asset-cards article', { hasText: 'official.example' })).toBeVisible();
    const caseCard = register.getByRole('article').filter({ has: page.getByRole('heading', { name: 'case.example', exact: true }) });
    await expect(caseCard.getByRole('link')).toHaveAccessibleName('Case · Manual Case — asset-case for case.example');
    await expect(caseCard.getByRole('link')).toHaveAttribute('href', '/cases?case=asset-case');
    const officialCard = register.getByRole('article').filter({ has: page.getByRole('heading', { name: 'official.example', exact: true }) });
    await expect(officialCard.getByRole('link', { name: /^Shared nameserver set/u })).toHaveAttribute('href', relationshipHref);
    await expectNoHorizontalOverflow(page);
  }
});

test('restores categorical filter URLs, keeps text filtering ephemeral, and normalizes invalid values in the controls', async ({ page }) => {
  await useTheme(page, 'light');
  await seedRegister(page, '/brands?view=assets&assetClass=authored_partner&assetSource=profile&assetEvidence=not_applicable');
  const register = page.getByRole('region', { name: 'Brand asset register' });
  const classification = register.getByRole('combobox', { name: 'Classification', exact: true });
  const source = register.getByRole('combobox', { name: 'Source', exact: true });
  const evidence = register.getByRole('combobox', { name: 'Observation evidence', exact: true });
  const textFilter = register.getByRole('searchbox', { name: 'Domain contains', exact: true });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(classification).toHaveValue('authored_partner');
  await expect(source).toHaveValue('profile');
  await expect(evidence).toHaveValue('not_applicable');
  await expect(register.getByRole('status').filter({ hasText: '1 matching asset row' })).toBeVisible();

  const unexpectedRequests: string[] = [];
  const origin = new URL(page.url()).origin;
  const requestListener = (request: { url(): string }) => {
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith('/api/')) unexpectedRequests.push(request.url());
  };
  page.on('request', requestListener);
  await classification.selectOption('retained_case_scope');
  await expect(page).toHaveURL(/assetClass=retained_case_scope/u);
  await expect(classification).toBeFocused();
  await source.selectOption('all');
  await expect(page).not.toHaveURL(/assetSource=/u);
  await expect(source).toBeFocused();
  await textFilter.fill('case.example');
  expect(new URL(page.url()).searchParams.has('domain')).toBe(false);
  expect(new URL(page.url()).searchParams.has('q')).toBe(false);
  await expect(register.getByRole('status').filter({ hasText: '1 matching asset row' })).toBeVisible();
  page.off('request', requestListener);
  expect(unexpectedRequests).toEqual([]);
  await page.reload();
  await expect(classification).toHaveValue('retained_case_scope');
  await expect(source).toHaveValue('all');
  await expect(textFilter).toHaveValue('');

  await page.goto('/brands?view=assets&assetClass=invalid&assetSource=invalid&assetEvidence=invalid&assetPage=-1');
  await expect(classification).toHaveValue('all');
  await expect(source).toHaveValue('all');
  await expect(evidence).toHaveValue('all');
  await expect(register.getByRole('status').filter({ hasText: /matching asset rows/u })).toBeVisible();
});

test('supports keyboard view selection and returns focus to the register heading after URL pagination', async ({ page }) => {
  const officialDomains = Array.from({ length: 55 }, (_, index) => `asset-${String(index).padStart(2, '0')}.example`);
  await seedRegister(page, '/brands', {
    profile: profileFixture({ officialDomains, approvedPartnerDomains: [], allowlistedDomains: [] }),
    cases: [],
    relationships: [],
  });
  const overview = page.getByRole('tab', { name: 'Overview' });
  await overview.focus();
  await overview.press('ArrowRight');
  const assets = page.getByRole('tab', { name: /Assets/u });
  await expect(assets).toHaveAttribute('aria-selected', 'true');
  await expect(assets).toBeFocused();

  await page.goto('/brands?view=assets&assetPage=2');
  const register = page.getByRole('region', { name: 'Brand asset register' });
  await expect(register.getByRole('status').filter({ hasText: 'Showing 51–55' })).toBeVisible();
  await register.getByRole('button', { name: 'Previous' }).click();
  await expect(page).not.toHaveURL(/assetPage=/u);
  await expect(register.getByRole('heading', { name: 'Brand asset register' })).toBeFocused();
  await expect(register.getByRole('status').filter({ hasText: 'Showing 1–50' })).toBeVisible();
});

test('each empty Brand state leads to its first useful action, and the active scope stays in view', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: null, [ACTIVE_KEY]: null }, { clearStorage: true, destination: '/brands' });
  const scope = page.getByRole('region', { name: 'Active Brand Profile', exact: true });
  await expect(page.getByRole('heading', { name: 'No brand profiles saved' })).toBeVisible();
  await expect(scope).toHaveCount(0);
  await page.getByRole('button', { name: 'New profile', exact: true }).press('Enter');
  await expect(page.getByLabel('Brand name')).toBeVisible();

  await seedRegister(page, '/brands?view=assets', { activeId: null });
  await page.getByRole('button', { name: 'Choose a profile', exact: true }).click();
  await page.getByRole('radio', { name: 'Set Asset fixture profile active' }).check();
  await expect(scope).toContainText('Asset fixture profile');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ['official.example', 'partner.example', 'allowlisted.example', '.example']) await expect(scope).toContainText(name);
    await expect(scope).toBeInViewport();
    await expectNoHorizontalOverflow(page);
  }
  await page.getByRole('tab', { name: 'Tools', exact: true }).click();
  await expect(scope).toBeVisible();
});

test('the Assets count stays pending while the profile read is held', async ({ page }) => {
  await seedRegister(page, '/dashboard', { cases: [], relationships: [] });
  const release = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: 'Brands' }).click();
    await expectAssetsTab(page, 'Assets count pending', 'Assets —');
  } finally {
    await release();
  }
  await expectAssetsTab(page, 'Assets 3 rows', 'Assets 3');
});

test('the Assets tab counts no rows and a single row, and says when that row is a partial count', async ({ page }) => {
  const seed = (destination: string, officialDomains: string[]) => seedRegister(page, destination, {
    profile: profileFixture({ officialDomains, approvedPartnerDomains: [], allowlistedDomains: [] }), cases: [], relationships: [],
  });
  await seed('/brands', []);
  await expectAssetsTab(page, 'Assets 0 rows', 'Assets 0');
  await seed('/brands', ['official.example']);
  await expectAssetsTab(page, 'Assets 1 row', 'Assets 1');

  await seed('/dashboard', ['official.example']);
  await failBrowserLocalCollectionReads(page, 'cases');
  await page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: 'Brands' }).click();
  await expectAssetsTab(page, 'Assets 1 row (partial)', 'Assets 1 row (partial)');
});

test('keeps no-active and unresolved-active states distinct without clearing the saved reference', async ({ page }) => {
  await seedRegister(page, '/brands?view=assets', { activeId: null });
  await expect(page.getByRole('heading', { name: 'No active Brand Profile' })).toBeVisible();
  await expectAssetsTab(page, 'Assets count unavailable', 'Assets —');

  await seedRegister(page, '/brands?view=assets', { activeId: 'missing-profile' });
  await expect(page.getByRole('heading', { name: 'Active profile unresolved' })).toBeVisible();
  await expectAssetsTab(page, 'Assets count unavailable', 'Assets —');
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), ACTIVE_KEY)).toBe('missing-profile');
});

test('shows independent Case and relationship failures as unavailable counts rather than zero', async ({ page }) => {
  await seedRegister(page, '/dashboard');
  await failBrowserLocalCollectionReads(page, 'cases');
  await failBrowserLocalCollectionReads(page, 'relationship_observations');
  await page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: 'Brands' }).click();
  await page.getByRole('tab', { name: /Assets/u }).click();
  const register = page.getByRole('region', { name: 'Brand asset register' });
  await expect(register.getByRole('alert').filter({ hasText: 'Cases could not be read' })).toBeVisible();
  await expect(register.getByRole('alert').filter({ hasText: 'Retained relationship observations could not be read' })).toBeVisible();
  await expect(register.getByText('Unavailable / Unavailable', { exact: true })).toHaveCount(2);
  await expectAssetsTab(page, 'Assets 3 rows (partial)', 'Assets 3 rows (partial)');
  await expect(register.getByText('official.example', { exact: true }).first()).toBeVisible();
});

test('refuses a future relationship manifest without changing its manifest, records, or active preference', async ({ page }) => {
  await seedRegister(page, '/dashboard');
  await readBrowserLocalCollection(page, 'relationship_observations', { minimumRecords: 1 });
  await installFutureManifest(page, 'relationship_observations');
  const before = await rawCollectionSnapshot(page, 'relationship_observations');
  const activeBefore = await page.evaluate((key) => localStorage.getItem(key), ACTIVE_KEY);

  await page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: 'Brands' }).click();
  await page.getByRole('tab', { name: /Assets/u }).click();
  await expect(page.getByRole('region', { name: 'Brand asset register' }).getByRole('alert').filter({ hasText: 'Retained relationship observations could not be read' })).toBeVisible();

  const after = await rawCollectionSnapshot(page, 'relationship_observations');
  expect(after).toEqual(before);
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), ACTIVE_KEY)).toBe(activeBefore);
});
