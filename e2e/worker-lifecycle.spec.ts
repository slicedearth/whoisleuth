import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { caseRecord } from './case-test-fixtures';
import { currentBrowserLocalDocument, currentBulkSessionBrowserStore, migrateLegacyBrowserData } from './helpers';
import { richBulkSessionStore } from '../test/bulk-session-fixture.mts';

// Leaving a page ends its workers. A worker that is still starting is then cut off inside its scripts, which Firefox reports
// as NS_BINDING_ABORTED. The page guard fails a test on any such report. WebKit reports a page's own modules in the same way,
// so each test opens the inbox first and leaves it only once everything else has arrived.

const INBOX = '/monitor?view=inbox';
const preparation = (page: Page) => page.locator('.retained-preparation');
const preparationStatus = (page: Page) => preparation(page).locator('.review-controls').getByRole('status');

/** Count what the current document starts and ends itself. Engines list a worker only after its script has loaded. */
async function countWorkers(page: Page, name = '') {
  await page.addInitScript(expected => {
    const counts = { started: 0, ended: 0 };
    Reflect.set(window, '__workerCounts', counts);
    window.Worker = class extends Worker {
      #counted: boolean;
      constructor(url: string | URL, options?: WorkerOptions) {
        const counted = String(url).includes(expected);
        const address = new URL(url, location.href);
        // Its own address, because an engine may keep a script that it has loaded before.
        if (counted) address.searchParams.set('started', `${performance.timeOrigin}-${++counts.started}`);
        super(address, options);
        this.#counted = counted;
      }
      override terminate() {
        if (this.#counted) counts.ended++;
        this.#counted = false;
        super.terminate();
      }
    };
  }, name);
  return () => page.evaluate(() => ({ ...Reflect.get(window, '__workerCounts') as { started: number; ended: number } }));
}

/** The inbox with its review and all its modules, so that a new review is the only thing that can still be loading. */
async function settledInbox(page: Page) {
  await expect(preparationStatus(page)).toContainText('Reviewed');
  await page.waitForLoadState('networkidle');
}
const reviewAgain = (page: Page) => preparation(page).getByRole('button', { name: 'Refresh evidence gaps', exact: true }).click();

test('a small review inbox can be left the moment its review starts', { tag: '@cross-browser-critical' }, async ({ page }) => {
  const workers = await countWorkers(page);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [caseRecord({ domain: 'left-at-once.invalid' })] }),
  }, { destination: INBOX });
  for (let round = 0; round < 8; round++) {
    await settledInbox(page);
    await reviewAgain(page);
    await page.reload();
  }
  await settledInbox(page);
  expect(await workers(), 'a workspace this small is reviewed without a worker').toEqual({ started: 0, ended: 0 });
});

test('a worker that is still loading ends with the page or view that needed it', { tag: '@cross-browser-critical' }, async ({ page }) => {
  const workers = await countWorkers(page, 'retained-review.worker');
  const held: (() => void)[] = [];
  let slow = false;
  await page.route('**/retained-review.worker*', async route => {
    if (slow) await new Promise<void>(resolve => { held.push(resolve); });
    await route.continue().catch(() => {});
  });
  const releaseHeld = () => { for (const release of held.splice(0)) release(); };
  const startHeldReview = async () => {
    await settledInbox(page);
    expect(await workers()).toEqual({ started: 1, ended: 1 });
    slow = true;
    await reviewAgain(page);
    await expect(preparationStatus(page)).toContainText('Preparing evidence gaps locally');
    await expect.poll(() => held.length).toBe(1);
    expect(await workers()).toEqual({ started: 2, ended: 1 });
    slow = false;
  };
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([richBulkSessionStore(400).sessions[0]!]),
  }, { destination: INBOX });
  await startHeldReview();
  await page.reload();
  // The reloaded page has its own worker, and nothing from the earlier one reaches it.
  await expect(preparationStatus(page)).toContainText('Reviewed');
  releaseHeld();
  await startHeldReview();
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect.poll(workers).toEqual({ started: 2, ended: 2 });
  releaseHeld();
});
