import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import type { WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { expect, test } from './fixtures';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, useTheme } from './helpers';
import { savedWatchlist, openWatchlist } from './console-navigation';
import { mailWatchlistRows, saveWatchlistRows } from './watchlist-storage-fixtures';

// A long list opens with what a reader needs first. The rest is drawn in later frames or when it is asked for, so these tests
// check that everything stays within reach, that every count is complete, and that nothing of another list is left behind.

const DOMAINS = 150, CHECKS = 4, CHANGES = DOMAINS * 3;
const checkedList = (name: string, prefix: string, domains: number, checks: number, lists: WatchlistCollection = {}) => {
  for (let hour = 0; hour < checks; hour++) lists = saveWatchlistRows(lists, name, mailWatchlistRows(prefix, domains, hour), hour);
  return lists;
};
const LISTS = checkedList('Short', 's', 8, 3, checkedList('Long', 'n', DOMAINS, CHECKS));

async function openLists(page: Page, destination = '/monitor?view=watchlists') {
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, { 'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { watchlists: LISTS }) }, { clearStorage: true, destination });
  await expect(savedWatchlist(page, 'Long')).toBeVisible();
}
const openList = (page: Page, name: string) => openWatchlist(page, name, 'Review changes');
const history = (page: Page) => page.locator('#watchlist-history');
const checks = (page: Page) => history(page).locator('.events > article');
const waiting = (page: Page) => page.getByRole('region', { name: 'Changes awaiting review' });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Find a domain' });
const choices = (page: Page) => page.getByRole('combobox', { name: 'History focus' });

test('a long history opens with the summary of every check, and builds its changes only when a check is opened', async ({ page }) => {
  await openLists(page);
  await openList(page, 'Long');
  await expect(checks(page)).toHaveCount(CHECKS);
  // Every total is complete before any detail exists.
  await expect(checks(page).filter({ hasText: `${CHANGES} changes` })).toHaveCount(CHECKS - 1);
  await expect(checks(page).filter({ hasText: 'No comparable material changes recorded.' })).toHaveCount(1);
  await expect(checks(page).locator('li')).toHaveCount(0);

  const latest = checks(page).first(), summary = latest.locator('summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(latest.getByText(`Changes 1 to 25 of ${CHANGES} retained`)).toBeVisible();
  await expect(checks(page).locator('li')).toHaveCount(25);
  await latest.getByRole('button', { name: 'Next', exact: true }).click();
  const second = latest.getByText(`Changes 26 to 50 of ${CHANGES} retained`);
  await expect(second).toBeFocused();
  const shown = await latest.locator('li').allTextContents();

  // Closing a check takes its changes off the page, and opening it again returns to the same place.
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(checks(page).locator('li')).toHaveCount(0);
  await expect(summary).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(second).toBeVisible();
  expect(await latest.locator('li').allTextContents()).toEqual(shown);

  await history(page).getByRole('button', { name: 'Material changes only', exact: true }).click();
  await expect(checks(page)).toHaveCount(CHECKS - 1);
  await expect(second, 'a filter keeps an open check open').toBeVisible();

  // Every change of the check can be reached, one page at a time.
  const seen = new Set(shown);
  await latest.getByRole('button', { name: 'Previous', exact: true }).click();
  for (let position = 1; position <= CHANGES; position += 25) {
    await expect(latest.getByText(`Changes ${position} to ${position + 24} of ${CHANGES} retained`)).toBeFocused();
    for (const change of await latest.locator('li').allTextContents()) seen.add(change);
    if (position + 25 <= CHANGES) await latest.getByRole('button', { name: 'Next', exact: true }).click();
  }
  expect(seen.size).toBe(CHANGES);

  await openList(page, 'Short');
  await expect(history(page).getByRole('heading', { name: 'History of Short', exact: true })).toBeVisible();
  await expect(checks(page).locator('details[open]'), 'a short history needs no extra step').toHaveCount(2);
  await expect(checks(page).locator('li')).toHaveCount(2 * 8 * 3);
});

for (const theme of ['light', 'dark'] as const) test(`any domain of a long list is found by its name on a narrow ${theme} screen`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openLists(page);
  await useTheme(page, theme);
  await openList(page, 'Long');
  const status = page.locator('#watchlist-history-matches'), options = choices(page).locator('option');
  await expect(status).toHaveText(`The first 100 of ${DOMAINS} domains are listed. Search to reach the others.`);
  await expect(options).toHaveCount(101);

  await search(page).focus();
  await page.keyboard.type('n14');
  await expect(status).toHaveText(`11 of ${DOMAINS} domains match.`);
  await expect(status).toBeInViewport({ ratio: 1 });
  const dock = page.getByRole('navigation', { name: 'Main destinations' });
  await expect(dock).toBeVisible();
  await expect.poll(async () => {
    const [control, feedback, nav] = await Promise.all([search(page).boundingBox(), status.boundingBox(), dock.boundingBox()]);
    return !!control && !!feedback && !!nav && control.y + control.height <= feedback.y && feedback.y + feedback.height <= nav.y;
  }).toBe(true);
  await expect(options).toHaveCount(12);
  await page.keyboard.press('Enter');
  await expect(choices(page), 'several matches lead to the choices').toBeFocused();

  await search(page).fill('nothing-like-this');
  await expect(status).toHaveText(`None of the ${DOMAINS} domains matches this search.`);
  await page.keyboard.press('Enter');
  await expect(search(page)).toBeFocused();
  await expect(choices(page)).toHaveValue('');

  // The last domain was not among the first choices.
  await search(page).fill(' N99.EXAMPLE. ');
  await page.keyboard.press('Enter');
  await expect(history(page).getByRole('heading', { name: 'n99.example', exact: true })).toBeVisible();
  await expect(search(page)).toBeFocused();
  await expect(choices(page)).toHaveValue('n99.example');
  await expect(history(page).locator('.history-summary > div').filter({ hasText: 'Material changes' }).getByRole('definition')).toHaveText(String((CHECKS - 1) * 3));
  await search(page).fill('n14');
  await expect(choices(page), 'another search keeps the domain that is open').toHaveValue('n99.example');
  await expect(status).toHaveText(`11 of ${DOMAINS} domains match.`);

  await expectNoHorizontalOverflow(page);
  expect((await new AxeBuilder({ page }).include('#watchlist-history').analyze()).violations).toEqual([]);
  if (captureVisualEvidenceEnabled()) await history(page).screenshot({ path: testInfo.outputPath(`domain-search-${theme}.png`) });

  await openList(page, 'Short');
  await expect(choices(page).locator('option')).toHaveCount(9);
  await expect(search(page), 'a short list needs no search').toHaveCount(0);
});

test('keyboard focus stays with history search while waiting changes finish drawing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openLists(page);
  // Reach the search as soon as it is available, before the next page of changes is drawn above it.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const field = document.getElementById('watchlist-history-search');
      if (!field) return;
      observer.disconnect();
      if (document.querySelector('.waiting-rows[aria-busy="true"]')) field.focus();
    });
    observer.observe(document.getElementById('main-content')!, { childList: true, subtree: true });
  });
  await openList(page, 'Long');
  await expect(waiting(page).locator('.waiting-rows[aria-busy="false"] .waiting-row')).toHaveCount(25);
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#watchlist-history-matches')).toBeInViewport({ ratio: 1 });
});

test('a link into a long list has everything above its target in place when the target takes the focus', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.addInitScript(() => {
    addEventListener('focusin', event => {
      const target = event.target as HTMLElement;
      if (target.id !== 'domain-history-heading' && !target.id.startsWith('watch-review-')) return;
      const count = (selector: string) => document.querySelectorAll(selector).length;
      Reflect.set(window, '__atFocus', { id: target.id, waiting: count('.waiting-row'), metadata: count('.metadata-grid > *'), undrawn: count('.waiting-rows[aria-busy="true"],.metadata-grid[aria-busy="true"]') });
    });
  });
  const atFocus = () => page.evaluate(() => Reflect.get(window, '__atFocus') as unknown);
  await openLists(page, '/monitor?view=watchlists&watchlist=Long&domain=n140.example');
  await expect(waiting(page).getByRole('heading', { name: 'n140.example', exact: true })).toBeFocused();
  expect(await atFocus()).toEqual({ id: 'watch-review-n140.example', waiting: 25, metadata: DOMAINS, undrawn: 0 });
  await expect(waiting(page).getByRole('heading', { name: 'n140.example', exact: true })).toBeInViewport();

  await waiting(page).getByRole('button', { name: 'History of n140.example', exact: true }).click();
  const heading = history(page).getByRole('heading', { name: 'n140.example', exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  expect(await atFocus()).toMatchObject({ id: 'domain-history-heading', undrawn: 0 });
});

test('changing to another list before the first one is complete leaves nothing of it behind', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await openLists(page);
  const historyButton = (name: string) => savedWatchlist(page, name).getByRole('button', { name: 'Review changes', exact: true }).elementHandle();
  const [long, short] = [await historyButton('Long'), await historyButton('Short')];
  // Each round changes the list in the frame after the one that opened it, while later rows are still to come.
  for (const order of [[long, short], [short, long], [long, short, long, short]]) {
    await page.evaluate(async buttons => {
      for (const button of buttons) {
        (button as HTMLElement).click();
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    }, order);
    const [name, prefix, domains, events] = order.at(-1) === short ? ['Short', 's', 8, 3] as const : ['Long', 'n', DOMAINS, CHECKS] as const;
    await expect(history(page).getByRole('heading', { name: `History of ${name}`, exact: true })).toBeVisible();
    await expect(checks(page)).toHaveCount(events);
    await expect(waiting(page).locator('.waiting-rows[aria-busy="false"] .waiting-row')).toHaveCount(Math.min(domains, 25));
    await expect(page.locator('.metadata-grid[aria-busy="false"] > *')).toHaveCount(domains);
    const names = await page.locator('.waiting-row h4, .metadata-grid strong').allTextContents();
    expect(names.length).toBeGreaterThan(domains);
    expect(names.filter(domain => !domain.startsWith(prefix)), name).toEqual([]);
  }
  // Everything on the page can be reviewed at once, and only that is saved.
  await waiting(page).getByRole('button', { name: 'Mark the 8 shown here as reviewed', exact: true }).click();
  await expect(waiting(page).getByText('8 domains are marked as reviewed.')).toBeVisible();
  await expect(savedWatchlist(page, 'Short')).not.toContainText('to review');
  await expect(savedWatchlist(page, 'Long')).toContainText(`${DOMAINS} to review`);
});
