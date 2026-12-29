import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { DEFAULT_DATABASE, directoryRows, namedDatabase, openManager } from './browser-workspace-fixtures';
import { savedWatchlist, openConsoleView } from './console-navigation';
import { expect, test } from './fixtures';
import { convertWorkspace, currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection } from './helpers';
import { unlockBrowserWorkspaceEncryption } from '../frontend/src/lib/browser-workspace-encryption';
import { readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { decryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { WATCHLIST_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { earlierWatchlists, LISTS_7 } from '../test/support/earlier-watchlists.mts';

const DOMAIN = 'saved-shortlist.example', PASSPHRASE = 'synthetic workspace fixture phrase', BACKUP_PASSPHRASE = 'a separate backup phrase';
const review = (page: Page) => page.getByRole('heading', { name: 'Review this workspace before it is converted', exact: true });
const shell = (page: Page) => page.locator('#main-content');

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
