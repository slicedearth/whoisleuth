import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { sectionedLookupFixture } from './lookup-design-fixtures';
import { currentBulkSessionBrowserStore, migrateLegacyBrowserData, openBulkWorkspaceTools } from './helpers';
import { richBulkSessionStore } from '../test/bulk-session-fixture.mts';

// A region that follows its own size must take that size from the resize entry. Reading layout inside the delivery makes
// WebKit lay the page out again while a stylesheet is still loading, and it then reports "ResizeObserver loop completed with
// undelivered notifications". The page guard fails a test on that report. Lazy panels load their stylesheets at any time, so
// here one stays in flight while the sizes change.

const SIZES = [[320, 800], [1280, 800], [700, 640], [1440, 900], [1181, 500], [390, 844], [1920, 1080], [900, 700]] as const;

async function holdStylesheet(page: Page) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const requested = page.waitForRequest('**/still-loading.css');
  await page.route('**/still-loading.css', async route => {
    await held;
    await route.fulfill({ status: 200, contentType: 'text/css', body: '.not-on-this-page{color:inherit}' });
  });
  await page.evaluate(() => {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/still-loading.css' });
    Reflect.set(window, '__stylesheetLoaded', new Promise(resolve => { link.onload = resolve; }));
    document.head.append(link);
  });
  await requested;
  return async () => {
    release();
    await page.evaluate(() => Reflect.get(window, '__stylesheetLoaded'));
  };
}

/**
 * Open and close a disclosure once a frame, so that new elements appear while the stylesheet is pending. A frame starts with
 * its callbacks, and then lays the page out and delivers its resize entries, so every step is delivered before the next one.
 */
const toggleEveryFrame = (control: Locator) => control.evaluate(async (node: HTMLElement) => {
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  for (let step = 0; step < 12; step++) {
    await nextFrame();
    node.click();
  }
  await nextFrame();
});

test('the Bulk result list follows its size while a stylesheet is still loading', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.goto('/bulk');
  const session = richBulkSessionStore(60).sessions[0]!;
  await migrateLegacyBrowserData(page, { 'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]) });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) })
    .getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Scrollable result columns', exact: true }).getByRole('button', { name: /^Risk factors for/u }).first()).toBeVisible();
  // While a stylesheet is pending an engine may leave new elements undrawn, so these do not depend on what is visible.
  const region = page.locator('.results-table'), risk = region.locator('button[aria-label^="Risk factors for"]').first();
  const release = await holdStylesheet(page);
  const tabStops = new Set<boolean>();
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await toggleEveryFrame(risk);
    const scrolls = await region.evaluate(node => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight);
    // The region is a tab stop exactly while it can scroll.
    await expect.poll(() => region.evaluate(node => node.tabIndex)).toBe(scrolls ? 0 : -1);
    tabStops.add(scrolls);
  }
  expect([...tabStops].sort(), 'the sizes must cover a list that scrolls and one that does not').toEqual([false, true]);
  await release();
});

test('the Lookup result index follows its size while a stylesheet is still loading', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.route('**/api/lookup?*', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(sectionedLookupFixture('measured-index.invalid')),
  }));
  await page.goto('/lookup');
  await page.locator('#query').fill('measured-index.invalid');
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expect(page.locator('#result')).toBeVisible();
  await page.getByRole('button', { name: 'Select facts' }).click();
  const release = await holdStylesheet(page);
  const heights = new Set<number>();
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    // A single-line strip no longer wraps on resize. Vary text size to
    // exercise the measured height even while the stylesheet is pending.
    await page.locator('.local-nav-shell').evaluate((node, wide) => {
      node.ownerDocument.documentElement.style.fontSize = wide ? '200%' : '100%';
    }, width > 900);
    const drawn = () => page.locator('.local-nav-shell').evaluate(node => Math.round(node.getBoundingClientRect().height));
    await expect.poll(async () => await page.locator('.evidence-sections').evaluate(node =>
      Math.round(Number.parseFloat(getComputedStyle(node).getPropertyValue('--index-height')))) === await drawn()).toBe(true);
    heights.add(await drawn());
  }
  expect(heights.size, 'the sizes must change the height of the index').toBeGreaterThan(1);
  await release();
});

test('the selected tab stays visible as a strip changes size while styles are loading', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.goto('/brands?view=tools');
  const strip = page.locator('.brand-views');
  const last = strip.getByRole('tab', { name: 'Tools', exact: true });
  await expect(last).toHaveAttribute('aria-selected', 'true');
  const release = await holdStylesheet(page);
  const overflow = new Set<boolean>();
  try {
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await strip.evaluate((node, narrow) => {
        node.ownerDocument.documentElement.style.fontSize = narrow ? '200%' : '100%';
      }, width < 600);
      await expect.poll(() => strip.evaluate(node => {
        const selected = node.querySelector('[aria-selected="true"]');
        if (!selected) return false;
        const tab = selected.getBoundingClientRect();
        const bounds = node.getBoundingClientRect();
        return tab.left >= bounds.left - 1 && tab.right <= bounds.right + 1;
      })).toBe(true);
      overflow.add(await strip.evaluate(node => node.scrollWidth > node.clientWidth));
    }
  } finally {
    await release();
  }
  expect([...overflow].sort()).toEqual([false, true]);
  await expect(last).toBeInViewport({ ratio: 0.99 });
});

test('a new Monitor tab group follows size and direction changes without taking over a scroll', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/monitor?view=rules');
  const strip = page.getByRole('tablist', { name: 'Monitor views' });
  const rules = strip.getByRole('tab').last();
  await expect(rules).toHaveId('tab-rules');
  await expect(rules).toHaveAttribute('aria-selected', 'true');
  await expect(rules.locator('.tab-count')).toHaveText(/^\d+$/u);
  await expect(strip).toHaveAttribute('data-more-left', '');
  await expect(rules).toBeInViewport({ ratio: 0.99 });
  const original = await strip.evaluate(node => node.scrollWidth);
  await page.evaluate(() => { document.documentElement.style.fontSize = '125%'; });
  await expect.poll(() => strip.evaluate(node => node.scrollWidth)).toBeGreaterThan(original);
  await expect(rules).toBeInViewport({ ratio: 0.99 });
  await expect(strip).not.toHaveAttribute('data-more-right', '');

  await strip.evaluate(node => { node.scrollLeft = 0; });
  await expect(strip).not.toHaveAttribute('data-more-left', '');
  await expect(strip).toHaveAttribute('data-more-right', '');
  await expect(rules).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(url => url.searchParams.get('view') === 'rules');

  await strip.evaluate(node => node.setAttribute('dir', 'rtl'));
  await expect(rules).toBeInViewport({ ratio: 0.99 });
  await expect(strip).toHaveAttribute('data-more-right', '');
  await expect(strip).not.toHaveAttribute('data-more-left', '');
});
