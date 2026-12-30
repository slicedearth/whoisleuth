import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { DEFAULT_DATABASE, directoryRows, namedDatabase, openArchive, openManager } from './browser-workspace-fixtures';
import { openCaseResponseWorkspace } from './case-test-fixtures';
import { openCaseSection, openConsoleView, openTabFavourites, savedWatchlist } from './console-navigation';
import { expect, test } from './fixtures';
import { convertWorkspace, currentBrowserLocalDocument, expectNoHorizontalOverflow, failNextBrowserLocalCollectionRead, migrateLegacyBrowserData, openBulkWorkspaceTools, openDashboardSecondaryWorkspaces, readBrowserLocalCollection, runBulkScan, selectBulkResultView } from './helpers';
import { unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption';
import { readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { decryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { WATCHLIST_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { earlierWatchlists, LISTS_7 } from '../test/support/earlier-watchlists.mts';
import { frozenRows, PLAIN } from '../test/support/frozen-workspace.mts';

const DOMAIN = 'saved-shortlist.example', PASSPHRASE = 'synthetic workspace fixture phrase', BACKUP_PASSPHRASE = 'a separate backup phrase';
const review = (page: Page) => page.getByRole('heading', { name: 'Review this workspace before it is converted', exact: true });
const shell = (page: Page) => page.locator('#main-content');
const readOnly = (page: Page) => page.getByRole('region', { name: 'Read-only workspace', exact: true });

/** Put lists back as the earlier version saved them, or remove the collection as a workspace without one has it. */
async function saveEarlierLists(page: Page, earlier: Awaited<ReturnType<typeof earlierWatchlists>> | null, databaseName = DEFAULT_DATABASE) {
  await page.evaluate(async ({ earlier, databaseName }) => {
    const request = indexedDB.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const transaction = database.transaction(['manifests', 'records'], 'readwrite');
      const manifests = transaction.objectStore('manifests'), records = transaction.objectStore('records');
      records.delete(IDBKeyRange.bound(['watchlists'], ['watchlists', []]));
      if (earlier) {
        const saved = manifests.get('watchlists');
        saved.onsuccess = () => { manifests.put({ ...saved.result, ...earlier.manifest, revision: saved.result.revision + 1 }); };
        for (const record of earlier.records) records.put(record);
      } else manifests.delete('watchlists');
      await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error); });
    } finally { database.close(); }
  }, { earlier, databaseName });
}

async function stored(page: Page, databaseName = DEFAULT_DATABASE) {
  return page.evaluate(async name => {
    const request = indexedDB.open(name);
    const database = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const transaction = database.transaction(['manifests', 'records']);
      const manifests = transaction.objectStore('manifests').getAll(), records = transaction.objectStore('records').getAll();
      await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error); });
      return JSON.stringify([manifests.result, records.result]);
    } finally { database.close(); }
  }, databaseName);
}

/** One saved shortlist entry in the current format, beside lists from the earlier version. */
async function seedEarlierWorkspace(page: Page, lists: typeof LISTS_7 | null = LISTS_7) {
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, { 'whois-rdap-shortlist-v1': currentBrowserLocalDocument('shortlist', { entries: [{ domain: DOMAIN, savedAt: '2026-07-19T02:00:00.000Z' }] }) });
  await readBrowserLocalCollection(page, 'shortlist', { minimumRecords: 1 });
  await page.goto('/robots.txt');
  await page.evaluate(() => localStorage.clear());
  await saveEarlierLists(page, lists && await earlierWatchlists(lists));
  const before = await stored(page);
  await page.goto('/monitor');
  await expect(review(page)).toBeFocused();
  return before;
}

async function download(page: Page, action: () => Promise<void>) {
  const pending = page.waitForEvent('download');
  await action();
  const file = await pending;
  return { name: file.suggestedFilename(), content: Buffer.concat(await (await file.createReadStream()).toArray()).toString() };
}

test('an earlier workspace stays unchanged until its review, backup and conversion are chosen', async ({ page }) => {
  const before = await seedEarlierWorkspace(page);
  await expect(shell(page)).toHaveCount(0);
  await expect(page.getByText(/Watchlists.*2 records.*saved in format 7/u)).toBeVisible();

  const { name, content } = await download(page, () => page.getByRole('button', { name: 'Download unencrypted backup', exact: true }).click());
  await expect(page.getByRole('status').filter({ hasText: name })).toBeVisible();
  const archive = JSON.parse(content), sections = (await readWorkspaceArchive(archive)).sections;
  expect(archive.sections.watchlists).toMatchObject({ version: 7, watchlists: LISTS_7 });
  expect(sections.find(({ id }) => id === 'shortlist')).toMatchObject({ status: 'ready', recordCount: 1 });

  await page.getByRole('button', { name: 'Leave unchanged', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This workspace was left unchanged', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Review again', exact: true }).click();
  await expect(review(page)).toBeFocused();
  expect(await stored(page)).toBe(before);

  await convertWorkspace(page);
  await expect(shell(page)).toBeFocused();
  await openConsoleView(page, 'watchlists');
  await expect(savedWatchlist(page, 'Review')).toBeVisible();
  expect((await readBrowserLocalCollection(page, 'watchlists')).manifest.schemaVersion).toBe(WATCHLIST_SCHEMA_VERSION);
  await page.reload();
  await expect(shell(page)).toBeVisible();
  await expect(review(page)).toHaveCount(0);
});

test('a change after the review converts nothing and shows the workspace again', async ({ page }) => {
  await seedEarlierWorkspace(page);
  await saveEarlierLists(page, await earlierWatchlists({ Second: LISTS_7.Second }));
  const changed = await stored(page);
  await convertWorkspace(page);
  await expect(page.getByRole('status').filter({ hasText: 'changed after your review' })).toBeVisible();
  await expect(review(page)).toBeFocused();
  await expect(page.getByText(/Watchlists.*1 record:/u)).toBeVisible();
  expect(await stored(page)).toBe(changed);
  // A backup of the earlier review is not prepared from changed data either.
  await saveEarlierLists(page, await earlierWatchlists());
  await page.getByRole('button', { name: 'Download unencrypted backup', exact: true }).click();
  await expect(page.getByText(/Watchlists.*2 records:/u)).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'No backup has been prepared' })).toBeVisible();
});

test('a workspace without a Watchlist collection is reviewed before an empty one closes it to the earlier version', async ({ page }) => {
  const before = await seedEarlierWorkspace(page, null);
  await expect(page.getByText(/Watchlists.*not saved here yet/u)).toBeVisible();
  expect(await stored(page)).toBe(before);
  await convertWorkspace(page);
  await expect(shell(page)).toBeFocused();
  expect((await readBrowserLocalCollection(page, 'shortlist')).records.map(({ value }) => value.domain)).toEqual([DOMAIN]);
});

test('an encrypted workspace is reviewed after it is unlocked and gives only an encrypted backup', async ({ page }) => {
  await page.goto('/dashboard');
  const panel = await openManager(page), name = 'Earlier private work';
  await panel.getByLabel('New workspace name', { exact: true }).fill(name);
  await panel.getByRole('checkbox', { name: 'Encrypt saved workspace records', exact: true }).check();
  await panel.getByLabel('New workspace passphrase', { exact: true }).fill(PASSPHRASE);
  await panel.getByLabel('Repeat workspace passphrase', { exact: true }).fill(PASSPHRASE);
  await panel.getByRole('button', { name: 'Create workspace', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Workspace created.');
  const row = (await directoryRows(page)).find(item => item.name === name)!;
  if (!('encryption' in row)) throw new Error('The workspace has no encryption details.');
  const unlocked = await unlockBrowserWorkspaceEncryption(row.id, row.encryption as Parameters<typeof unlockBrowserWorkspaceEncryption>[1], PASSPHRASE);
  try { await saveEarlierLists(page, await earlierWatchlists(LISTS_7, 7, unlocked.codec), namedDatabase(row.id)); } finally { unlocked.lock(); }
  const before = await stored(page, namedDatabase(row.id));
  await panel.getByRole('button', { name: `Open workspace ${name}`, exact: true }).click();
  await Promise.all([page.waitForEvent('load'), panel.getByRole('button', { name: 'Switch workspace', exact: true }).click()]);
  const unlock = async () => {
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
    await expect(review(page)).toBeFocused();
  };
  await unlock();

  await expect(page.getByRole('button', { name: 'Download unencrypted backup', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Download encrypted backup', exact: true }).click();
  await page.getByLabel(/^Backup passphrase/u).fill(BACKUP_PASSPHRASE);
  await page.getByLabel('Confirm backup passphrase', { exact: true }).fill('another backup phrase');
  await page.getByRole('button', { name: 'Encrypt and download', exact: true }).click();
  await expect(page.locator('.workspace-upgrade').getByRole('alert')).toContainText('do not match');
  await page.getByLabel(/^Backup passphrase/u).fill(BACKUP_PASSPHRASE);
  await page.getByLabel('Confirm backup passphrase', { exact: true }).fill(BACKUP_PASSPHRASE);
  const { content } = await download(page, () => page.getByRole('button', { name: 'Encrypt and download', exact: true }).click());
  expect(content).not.toContain('saved.example');
  const { sections } = await readWorkspaceArchive(await decryptWorkspaceArchive(JSON.parse(content), BACKUP_PASSPHRASE));
  expect(sections.find(({ id }) => id === 'watchlists')).toMatchObject({ status: 'ready', version: 7, recordCount: 2 });

  // Leaving locks the workspace, so another review needs its passphrase.
  await page.getByRole('button', { name: 'Leave unchanged', exact: true }).click();
  await page.getByRole('button', { name: 'Review again', exact: true }).click();
  expect(await stored(page, namedDatabase(row.id))).toBe(before);
  await unlock();
  await convertWorkspace(page);
  await expect(shell(page)).toBeFocused();
  expect(await stored(page, namedDatabase(row.id))).not.toContain('saved.example');
});

/** Replace every saved row with fixed ones, or with `newerFormat` only state that the Watchlists were saved in that format. */
async function replaceStored(page: Page, change: Readonly<{ rows?: ReturnType<typeof frozenRows>; newerFormat?: number }>, databaseName = DEFAULT_DATABASE) {
  await page.evaluate(async ({ captures, newerFormat, databaseName }) => {
    const request = indexedDB.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const transaction = database.transaction(['manifests', 'records'], 'readwrite');
      const manifests = transaction.objectStore('manifests'), records = transaction.objectStore('records');
      if (captures) {
        manifests.clear(); records.clear();
        for (const capture of captures) { manifests.put(capture.manifest); for (const record of capture.records) records.put(record); }
      }
      if (newerFormat) {
        const saved = manifests.get('watchlists');
        saved.onsuccess = () => { manifests.put({ ...saved.result, schemaVersion: newerFormat }); };
      }
      await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error); });
    } finally { database.close(); }
  }, { captures: change.rows ? [...change.rows.values()] : null, newerFormat: change.newerFormat ?? null, databaseName });
}

test('a newer Watchlist section stays closed while Cases and Brands remain readable, and nothing can be changed', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(shell(page)).toBeVisible();
  await page.goto('/robots.txt');
  await replaceStored(page, { rows: frozenRows(PLAIN, { newer: true }) });
  const before = await stored(page);

  await page.goto('/cases');
  await expect(readOnly(page)).toContainText(/Watchlists.*format 99/u);
  await expect(review(page)).toHaveCount(0);
  await expect(page.getByText('response-history.example', { exact: true }).first()).toBeVisible();
  await page.locator('#new-case').fill('another.example');
  await page.getByRole('button', { name: 'Open or create Case' }).click();
  await expect(page.getByText(/open read-only.*Nothing was saved/u).first()).toBeVisible();
  await page.goto('/brands');
  await expect(page.getByText('Example Brand').first()).toBeVisible();

  await openConsoleView(page, 'watchlists');
  await expect(page.getByRole('heading', { name: 'Watchlists unavailable', exact: true })).toBeVisible();
  await expect(page.getByText(/newer version saved the watchlists/iu)).toBeVisible();
  await expect(page.getByText(/No watchlists/iu)).toHaveCount(0);

  // The inbox needs every section, and reloading never opens a closed one.
  await openConsoleView(page, 'inbox');
  const inbox = page.locator('#monitor-view-panel');
  await expect(inbox.getByRole('heading', { name: 'Review inbox evidence unavailable', exact: true })).toBeVisible();
  await expect(inbox).toContainText(/watchlists.*version that saved it/u);
  await expect(page.locator('#main-content').getByText(/reload/iu).filter({ visible: true })).toHaveCount(0);

  await page.goto('/dashboard');
  await expect(page.locator('.summary-error')).toContainText(/Watchlists.*version that saved it/u);
  await expect(page.locator('.summary-error').getByRole('button')).toHaveCount(0);
  const archive = await openArchive(page);
  await archive.getByText('How workspace backups work', { exact: true }).click();
  let downloads = 0;
  page.on('download', () => { downloads++; });
  await archive.getByRole('button', { name: 'Download unencrypted backup', exact: true }).click();
  await expect(archive.getByRole('status').filter({ hasText: /Watchlists.*newer/u })).toBeVisible();
  expect(downloads).toBe(0);

  await page.reload();
  await expect(readOnly(page)).toBeVisible();
  expect(await stored(page)).toBe(before);
});

test('newer saved views and templates close only themselves, and no other attempt is offered for them', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(shell(page)).toBeVisible();
  await page.goto('/robots.txt');
  const rows = frozenRows(PLAIN);
  for (const id of ['case_views', 'investigation_templates']) {
    const { manifest, records } = rows.get(id)!;
    rows.set(id, { manifest: { ...manifest, schemaVersion: 99 }, records });
  }
  // Sections that were never saved cannot be added here either, so another attempt does not help them.
  for (const id of ['bulk_sessions', 'bulk_review']) rows.delete(id);
  await replaceStored(page, { rows });
  const before = await stored(page);

  await page.goto('/cases');
  await expect(readOnly(page)).toContainText(/Closed: Saved Case views and Investigation templates/u);
  await expect(page.getByText('response-history.example', { exact: true }).first()).toBeVisible();
  const views = page.locator('details.saved-views');
  await views.locator(':scope > summary').click();
  await expect(views.getByRole('status')).toContainText(/Saved Case views.*newer version/u);
  await expect(views.getByLabel('View name', { exact: true })).toBeDisabled();
  await expect(views.getByRole('button', { name: 'Refresh saved views', exact: true })).toHaveCount(0);

  await page.goto('/dashboard');
  await expect(page.locator('.summary-error')).toContainText(/Investigation templates.*version that saved it/u);
  await expect(page.locator('.summary-error').getByRole('button')).toHaveCount(0);
  await openDashboardSecondaryWorkspaces(page);
  await expect(page.getByText(/Saved investigation templates are unavailable/u)).toBeVisible();
  await expect(page.getByText(/No custom templates are saved/u)).toHaveCount(0);

  await page.goto('/bulk');
  await openBulkWorkspaceTools(page);
  const sessions = page.getByRole('region', { name: 'Saved Bulk sessions', exact: true });
  await expect(sessions.getByRole('alert')).toContainText(/Saved Bulk sessions.*version that saved it/u);
  await expect(sessions.getByText(/reload/iu)).toHaveCount(0);
  await openBulkWorkspaceTools(page, 'review');
  const reviewViews = page.getByRole('region', { name: 'Saved views and review queue', exact: true });
  await expect(reviewViews.getByRole('alert')).toContainText(/version that saved it/u);
  await expect(reviewViews.getByText(/reload/iu)).toHaveCount(0);
  expect(await stored(page)).toBe(before);
});

test('sections that a read-only workspace never had offer no other attempt, and an unread selection plans no retry', async ({ page }) => {
  const lookups: string[] = [];
  await page.route('**/api/lookup?*', async route => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    lookups.push(domain);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'partial' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.goto('/dashboard');
  await expect(shell(page)).toBeVisible();
  await page.goto('/robots.txt');
  const rows = frozenRows(PLAIN), views = rows.get('case_views')!;
  rows.set('case_views', { ...views, manifest: { ...views.manifest, schemaVersion: 99 } });
  for (const id of ['evidence_cases', 'review_session', 'shortlist']) rows.delete(id);
  await replaceStored(page, { rows });
  const before = await stored(page);

  await page.goto('/cases');
  await page.locator('summary').filter({ hasText: /^Evidence-first Cases$/u }).click();
  const evidence = page.getByRole('region', { name: 'Evidence-first Cases' });
  await expect(evidence.getByRole('status')).toContainText(/not saved in this workspace.*version that saved it/u);
  await expect(evidence.getByRole('button')).toHaveCount(0);

  await page.goto('/monitor?view=inbox&queue=all');
  const position = page.locator('details.review-session');
  await position.locator(':scope > summary').click();
  await expect(position.getByRole('status')).toContainText(/could not be read.*version that saved it/u);
  await expect(position.getByRole('button', { name: 'Reload saved position' })).toHaveCount(0);
  await expect(position.getByRole('button', { name: 'Save current position' })).toBeDisabled();

  await page.goto('/bulk');
  await runBulkScan(page, ['first-retry.example', 'second-retry.example']);
  await selectBulkResultView(page, 'Review');
  const cockpit = page.getByRole('region', { name: 'Review one result' });
  await expect(cockpit).toContainText(/no retry is planned.*version that saved it/u);
  await expect(cockpit).toContainText('Not counted');
  await expect(cockpit.getByText(/reload/iu)).toHaveCount(0);
  await expect(cockpit.getByRole('button', { name: 'Run reviewed retry' })).toHaveCount(0);
  expect(lookups).toHaveLength(2);
  expect(await stored(page)).toBe(before);
});

test('a read-only workspace keeps a real recovery apart from the drafts that it never had', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(shell(page)).toBeVisible();
  await page.goto('/robots.txt');
  const rows = frozenRows(PLAIN, { newer: true });
  rows.delete('case_drafts');
  await replaceStored(page, { rows });
  const before = await stored(page);

  // The Cases can be read, so a failed read of them can be tried again.
  await page.goto('/lookup?case=case-v12-response');
  const selected = page.getByRole('region', { name: 'Selected Case', exact: true }), link = selected.getByRole('link', { name: 'response-history.example', exact: true });
  await expect(link).toBeVisible();
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: /^Bulk\b/u }).click();
  await expect(page).toHaveURL('/bulk');
  await expect(link).toBeVisible();
  await failNextBrowserLocalCollectionRead(page, 'cases');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await selected.getByRole('button', { name: 'Retry Case read', exact: true }).click();
  await expect(link).toBeVisible();

  // The drafts were never saved here, so neither reading nor saving them can succeed.
  await page.goto('/cases?case=case-v12-response');
  const response = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Evidence');
  const pin = response.locator('details').filter({ has: page.getByText('Pin an observed fact', { exact: true }) });
  if (await pin.getAttribute('open') === null) await pin.locator(':scope > summary').click();
  const form = pin.locator('form').first(), recovery = form.locator('.draft-recovery');
  await expect(recovery).toContainText(/not saved in this workspace/u);
  await form.getByLabel('Label', { exact: true }).fill('Unfinished observation');
  await expect(recovery).toContainText(/read-only.*only on this page/su);
  await expect(recovery.getByRole('button')).toHaveText(['Discard this draft']);
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Unfinished observation');
  await page.locator('summary').filter({ hasText: /^Draft inventory$/u }).click();
  const inventory = page.getByRole('region', { name: 'Draft inventory', exact: true });
  await expect(inventory.getByRole('status')).toContainText(/could not be read.*version that saved it/u);
  await expect(inventory.getByRole('button')).toHaveCount(0);
  await recovery.getByRole('button', { name: 'Discard this draft', exact: true }).click();
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('');

  // A refused save leaves the Brand Profiles that were read in place.
  await page.goto('/brands');
  await page.getByRole('button', { name: /^Edit Example Brand/u }).click();
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  const outcome = page.getByRole('status', { name: 'Brand Profile action status', exact: true });
  await expect(outcome).toContainText(/open read-only.*Nothing was saved/u);
  await expect(outcome).not.toContainText(/reload/iu);
  await expect(page.locator('#brand-profiles-summary')).toContainText('Manage profiles (1)');
  expect(await stored(page)).toBe(before);
});

test('Cases and Brand Profiles that a read-only workspace never had are not shown as none', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(shell(page)).toBeVisible();
  await page.goto('/robots.txt');
  const rows = frozenRows(PLAIN, { newer: true });
  for (const id of ['cases', 'brand_profiles']) rows.delete(id);
  await replaceStored(page, { rows });
  const before = await stored(page);

  await page.goto('/cases');
  await expect(page.getByText(/Saved cases could not be read.*version that saved it/u)).toBeVisible();
  await expect(page.locator('.case-workspace').getByText(/reload/iu).filter({ visible: true })).toHaveCount(0);

  await page.goto('/lookup?case=case-v12-response');
  const selected = page.getByRole('region', { name: 'Selected Case', exact: true });
  await expect(selected.getByRole('status')).toContainText(/state is unknown.*version that saved it/u);
  await expect(selected.getByRole('button')).toHaveText(['Clear selection']);
  const favourites = await openTabFavourites(page);
  await expect(favourites.getByRole('alert')).toContainText(/could not be read.*version that saved it/u);
  await expect(favourites.getByRole('button', { name: 'Retry favourite Case read', exact: true })).toHaveCount(0);

  await page.goto('/brands');
  await expect(page.locator('#brand-profile-source-state')).toContainText(/could not be loaded.*version that saved it/u);
  await expect(page.locator('#brand-profile-source-state')).not.toContainText(/refresh/iu);
  expect(await stored(page)).toBe(before);
});

test('an encrypted workspace with a newer Watchlist section opens read-only after it is unlocked', async ({ page }) => {
  await page.goto('/dashboard');
  const panel = await openManager(page), name = 'Newer private work';
  await panel.getByLabel('New workspace name', { exact: true }).fill(name);
  await panel.getByRole('checkbox', { name: 'Encrypt saved workspace records', exact: true }).check();
  await panel.getByLabel('New workspace passphrase', { exact: true }).fill(PASSPHRASE);
  await panel.getByLabel('Repeat workspace passphrase', { exact: true }).fill(PASSPHRASE);
  await panel.getByRole('button', { name: 'Create workspace', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Workspace created.');
  const databaseName = namedDatabase((await directoryRows(page)).find(item => item.name === name)!.id);
  await replaceStored(page, { newerFormat: 99 }, databaseName);
  const before = await stored(page, databaseName);
  await panel.getByRole('button', { name: `Open workspace ${name}`, exact: true }).click();
  await Promise.all([page.waitForEvent('load'), panel.getByRole('button', { name: 'Switch workspace', exact: true }).click()]);
  await expect(readOnly(page)).toHaveCount(0);
  await page.getByLabel('Workspace passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await expect(readOnly(page)).toContainText(/Watchlists.*format 99/u);
  expect(await stored(page, databaseName)).toBe(before);
});

test('the read-only notice fits narrow screens and both themes', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(shell(page)).toBeVisible();
  await page.goto('/robots.txt');
  await replaceStored(page, { rows: frozenRows(PLAIN, { newer: true }) });
  await page.goto('/cases');
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(readOnly(page)).toContainText(/Closed: Watchlists.*newer version that saved it/u);
  await expect(readOnly(page).getByText(/format 99/u)).toBeHidden();
  expect((await readOnly(page).boundingBox())!.height, 'the notice leaves the page its space').toBeLessThan(140);
  const details = readOnly(page).getByText('Details and next steps', { exact: true });
  await details.focus();
  await details.press('Enter');
  await expect(readOnly(page).getByText(/format 99.*not read or checked/u)).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(page);
    }
    expect((await new AxeBuilder({ page }).include('.read-only').analyze()).violations).toEqual([]);
  }
});

test('shared setup opens current data directly, and never passes the review of an earlier workspace', async ({ page }) => {
  const shortlist = currentBrowserLocalDocument('shortlist', { entries: [{ domain: DOMAIN, savedAt: '2026-07-19T02:00:00.000Z' }] });
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, { 'whois-rdap-shortlist-v1': shortlist }, { clearStorage: true });
  await expect(shell(page)).toBeVisible();
  for (const entries of [
    { 'whois-rdap-shortlist-v1': shortlist, 'whois-rdap-watchlist-v1': null },
    { 'whois-rdap-shortlist-v1': shortlist, 'whoisleuth-detection-rules-v1': { version: 1, rules: [] } },
  ]) {
    await migrateLegacyBrowserData(page, entries, { clearStorage: true });
    await expect(review(page)).toBeVisible();
    await expect(shell(page)).toHaveCount(0);
  }
});

test('the review fits narrow screens and both themes', async ({ page }) => {
  await seedEarlierWorkspace(page);
  await page.getByRole('button', { name: 'Download encrypted backup', exact: true }).click();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(page);
    }
    expect((await new AxeBuilder({ page }).include('.workspace-upgrade').analyze()).violations).toEqual([]);
  }
});
