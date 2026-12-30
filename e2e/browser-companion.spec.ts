import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from './fixtures';
import { createNativeTabTransport } from './native-tab-fixtures';
import { parseIntakeContextInput } from '../packages/investigation/intake-context.mts';

// Extension APIs exist only inside the companion's own worker and pages.
declare const chrome: any;

const EXTENSION = resolve('packages/browser-companion');
const SUPPORT = 'https://shared.example/support/help';
const REPORTED = 'https://other.example/login/verify?session=private-token#step';
const PAGES: Record<string, string> = {
  [SUPPORT]: `<!doctype html><title>Support</title><a id="reported" href="${REPORTED}">Verify your account</a>`,
  'https://shared.example/other?campaign=private-campaign': '<!doctype html><title>Other</title><p>Another reserved page</p>',
  'https://other.example/': '<!doctype html><title>Elsewhere</title><p>Different reserved origin</p>',
  'https://unlisted.example/': '<!doctype html><title>Unlisted</title><p>An origin the test copy has no access to</p>',
};

/**
 * Automation cannot press a toolbar button or open a native context menu, so
 * this disposable copy replaces the activeTab grant those gestures give with a
 * host permission limited to the two reserved test origins. The shipped
 * manifest is asserted unchanged and is never given that permission.
 */
function testCopy(directory: string) {
  cpSync(EXTENSION, directory, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  writeFileSync(join(directory, 'test-worker.js'), `import { onLinkSelected } from './background.js';
globalThis.selectLink = onLinkSelected;`);
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify({
    ...manifest, background: { ...manifest.background, service_worker: 'test-worker.js' },
    host_permissions: ['https://shared.example/*', 'https://other.example/*'],
  }));
}

async function launch(): Promise<{ context: BrowserContext; worker: Worker; requests: string[]; close: () => Promise<void> }> {
  const transport = await createNativeTabTransport();
  const root = mkdtempSync(join(tmpdir(), 'whoisleuth-companion-'));
  const extension = join(root, 'extension'), profile = join(root, 'profile');
  testCopy(extension);
  const options = transport.launchOptions({ args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const context = await chromium.launchPersistentContext(profile, { ...options, channel: 'chromium', headless: true, acceptDownloads: true });
  const close = async () => { await context.close(); await transport.close(); rmSync(root, { recursive: true, force: true }); };
  try {
    // Subscribe before yielding: the extension can start during route registration.
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 });
    const extensionRoot = `chrome-extension://${new URL(worker.url()).host}/`;
    const requests: string[] = [];
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(extensionRoot)) return route.continue();
      if (PAGES[url]) return route.fulfill({ contentType: 'text/html', body: PAGES[url] });
      requests.push(url);
      return route.abort('blockedbyclient');
    });
    return { context, worker, requests, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function openCompanion(context: BrowserContext, worker: Worker): Promise<Page> {
  const opened = context.waitForEvent('page', { predicate: page => page.url().endsWith('/popup.html'), timeout: 10_000 });
  await worker.evaluate(() => chrome.windows.create({ url: chrome.runtime.getURL('popup.html'), type: 'popup', focused: true }));
  const popup = await opened;
  await expect(popup.getByRole('button', { name: 'Use this page’s address' })).toBeEnabled();
  return popup;
}

async function tabId(worker: Worker, url: string) {
  return worker.evaluate(async target => (await chrome.tabs.query({ url: target }))[0]?.id ?? null, url.replace(/[?#].*$/u, '*'));
}

async function selectLink(worker: Worker, id: number, link: string) {
  await worker.evaluate(async ({ id, link, page }) => {
    const { selectLink } = globalThis as unknown as { selectLink: (info: object, tab: object) => Promise<void> };
    await selectLink({ linkUrl: link, pageUrl: page }, { id });
  }, { id, link, page: SUPPORT });
}

test('the unpacked companion previews one selected link and hands it to private intake through the validated readers', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes('firefox') || testInfo.project.name.includes('webkit'), 'The unpacked companion targets Chromium.');
  const shipped = JSON.parse(readFileSync(join(EXTENSION, 'manifest.json'), 'utf8'));
  expect(shipped.permissions).toEqual(['activeTab', 'contextMenus', 'storage']);
  expect(shipped.host_permissions).toBeUndefined();
  const browser = await launch();
  try {
    const { context, worker } = browser;
    const site = await context.newPage();
    await site.goto(SUPPORT);
    await expect(site.locator('#reported')).toBeVisible();
    // The context-menu listener receives the browser's click data: the link and its page.
    const id = await tabId(worker, SUPPORT);
    expect(id).not.toBeNull();
    await selectLink(worker, id!, REPORTED);
    expect(await worker.evaluate(async id => chrome.action.getBadgeText({ tabId: id }), id!)).toBe('1');

    const popup = await openCompanion(context, worker);
    const preview = popup.getByRole('region', { name: 'Selected address' });
    await expect(preview).toBeVisible();
    await expect(preview.locator('#host')).toHaveText('other.example');
    await expect(preview.locator('#seen-on')).toHaveText('shared.example');
    await expect(preview).toContainText('/login/verify');
    await expect(preview).not.toContainText('private-token');
    await expect(popup.getByRole('heading', { name: 'Selected address' })).toBeFocused();
    await popup.keyboard.press('Tab');
    await expect(popup.getByRole('button', { name: 'Save link file' })).toBeFocused();

    const [linkDownload] = await Promise.all([popup.waitForEvent('download'), popup.getByRole('button', { name: 'Save link file' }).click()]);
    const [contextDownload] = await Promise.all([popup.waitForEvent('download'), popup.getByRole('button', { name: 'Save context declaration' }).click()]);
    expect([linkDownload.suggestedFilename(), contextDownload.suggestedFilename()]).toEqual(['whoisleuth-intake-link.txt', 'whoisleuth-intake-context.json']);
    const linkText = readFileSync(await linkDownload.path(), 'utf8');
    const contextText = readFileSync(await contextDownload.path(), 'utf8');
    expect(linkText).toBe('https://other.example/login/verify\n');
    expect(`${linkText}${contextText}`).not.toMatch(/private-token|step|support\/help/u);

    // The declaration passes the intake context reader; the link file is reviewed in the app below.
    expect(parseIntakeContextInput(contextText).reference).toBe('Seen on shared.example');

    // A changed tab refuses the pending selection before any file is produced.
    const other = await context.newPage();
    await other.goto('https://shared.example/other?campaign=private-campaign');
    await other.bringToFront();
    await popup.bringToFront();
    await popup.getByRole('button', { name: 'Save link file' }).click();
    await expect(popup.getByRole('status')).toContainText('tab changed');
    await expect(preview).toBeHidden();
    await popup.close();

    // The page address of the current tab is a deliberate, query-free selection.
    await other.bringToFront();
    const pagePopup = await openCompanion(context, worker);
    await pagePopup.getByRole('button', { name: 'Use this page’s address' }).click();
    const pagePreview = pagePopup.getByRole('region', { name: 'Selected address' });
    await expect(pagePreview).toContainText('/other');
    await expect(pagePreview).toContainText('query was removed');
    await expect(pagePreview).not.toContainText('private-campaign');
    await pagePopup.close();

    // A refusal replaces the earlier selection without saving either address.
    await site.bringToFront();
    await selectLink(worker, id!, REPORTED);
    expect(await worker.evaluate(async id => chrome.action.getBadgeText({ tabId: id }), id!)).toBe('1');
    await selectLink(worker, id!, 'mailto:contact@example.test');
    expect(await worker.evaluate(async id => chrome.action.getBadgeText({ tabId: id }), id!)).toBe('');
    expect(await worker.evaluate(async id => chrome.storage.session.get(`pending:${id}`), id!)).toEqual({});
    const refused = await openCompanion(context, worker);
    await expect(refused.getByRole('status')).toContainText('Only http and https');
    await expect(refused.locator('#preview')).toBeHidden();
    await refused.close();
    const reopened = await openCompanion(context, worker);
    await expect(reopened.locator('#status')).toBeEmpty();
    await expect(reopened.locator('#preview')).toBeHidden();
    await reopened.close();

    // Navigating the original tab to another origin clears its selection.
    await selectLink(worker, id!, REPORTED);
    await site.goto('https://other.example/');
    await expect.poll(() => worker.evaluate(async id => Object.keys(await chrome.storage.session.get(`pending:${id}`)).length, id!)).toBe(0);
    const clearedPopup = await openCompanion(context, worker);
    await expect(clearedPopup.getByRole('region', { name: 'Selected address' })).toBeHidden();
    await clearedPopup.close();

    // Away to an address the extension cannot see and Back: the earlier selection does not return.
    await site.goto(SUPPORT);
    await selectLink(worker, id!, REPORTED);
    await site.goto('https://unlisted.example/');
    await expect.poll(() => worker.evaluate(async id => Object.keys(await chrome.storage.session.get(`pending:${id}`)).length, id!)).toBe(0);
    await site.goBack();
    await expect(site).toHaveURL(SUPPORT);
    const returnedPopup = await openCompanion(context, worker);
    await expect(returnedPopup.getByRole('region', { name: 'Selected address' })).toBeHidden();
    await returnedPopup.close();

    // A companion that stays open meanwhile saves nothing once its selection was cleared or replaced.
    for (const name of ['Save link file', 'Save context declaration']) {
      for (const replaced of [false, true]) {
        await site.bringToFront();
        await selectLink(worker, id!, REPORTED);
        const kept = await openCompanion(context, worker);
        let files = 0;
        kept.on('download', () => { files += 1; });
        await expect(kept.locator('#path')).toHaveText('/login/verify');
        if (replaced) await selectLink(worker, id!, 'https://other.example/newer');
        else {
          await site.goto('https://unlisted.example/');
          await expect.poll(() => worker.evaluate(async id => Object.keys(await chrome.storage.session.get(`pending:${id}`)).length, id!)).toBe(0);
          await site.goBack();
          await expect(site).toHaveURL(SUPPORT);
        }
        await kept.getByRole('button', { name }).click();
        await expect(kept.getByRole('status')).toContainText('cleared or replaced');
        await expect(kept.locator('#preview')).toBeHidden();
        expect(files).toBe(0);
        const saved = await worker.evaluate(async id => (await chrome.storage.session.get(`pending:${id}`))[`pending:${id}`]?.selection.path ?? null, id!);
        expect(saved).toBe(replaced ? '/newer' : null);
        await kept.close();
      }
    }

    for (const scheme of ['dark', 'light'] as const) {
      const view = await openCompanion(context, worker);
      await view.emulateMedia({ colorScheme: scheme });
      await view.setViewportSize({ width: 360, height: 640 });
      expect(await view.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await view.close();
    }
    expect(browser.requests).toEqual([]);

    // Preview-to-intake: the saved link file opens in WHOISleuth's local intake review.
    await page.goto('/lookup');
    await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
    const intake = page.locator('details.intake');
    await intake.getByLabel('Input type').selectOption('text');
    await intake.getByLabel('Or select a text file', { exact: true }).setInputFiles({ name: 'whoisleuth-intake-link.txt', mimeType: 'text/plain', buffer: Buffer.from(linkText) });
    await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
    await expect(intake).toContainText('other.example');
  } finally {
    await browser.close();
  }
});
