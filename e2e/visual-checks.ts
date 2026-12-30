import type { Locator, Page } from '@playwright/test';
import { openWatchlist } from './console-navigation';
import { expect, test } from './fixtures';
import {
  boundingBox, currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, runBulkScan, selectBulkResultView, useTheme,
} from './helpers';
import { LONG_LOOKUP_SUBJECT, LONG_NAMESERVERS, longLookupFixture, sectionedLookupFixture } from './lookup-design-fixtures';
import { exposedPoint, keepsPlace, openFactInPlace, openSectionInPlace, openTopicInPlace, placeBelowPinned, pressInPlace } from './reading-geometry';
import { mailWatchlistRows, saveWatchlistRows } from './watchlist-storage-fixtures';

const snapshots = { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.001 } as const;
const profiles = [
  { label: 'phone', width: 320, height: 700, touch: true, theme: 'dark' },
  { label: 'tablet', width: 768, height: 1024, touch: true, theme: 'light' },
  { label: 'desktop', width: 1440, height: 720, touch: false, theme: 'dark' },
  { label: 'contrast', width: 390, height: 844, touch: true, theme: 'light' },
] as const;

for (const { label, width, theme } of profiles) {
  test(`visual references: ${label}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 920 });
    if (label === 'contrast') await page.emulateMedia({ forcedColors: 'active' });
    await useTheme(page, theme);
    await page.mouse.move(0, 0);
    const snapshot = async (selector: string, name: string) => {
      const area = page.locator(selector);
      await expect(area).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expect(area).toHaveScreenshot(`${label}-${name}.png`, snapshots);
    };
    await page.goto('/');
    await snapshot('.site-header', 'masthead');
    await snapshot('.preview-frame', 'preview');
    await snapshot('.site-footer .footer-links', 'public-links');

    const domain = 'visual.example';
    await page.route('**/api/lookup?*', route => {
      const query = new URL(route.request().url()).searchParams.get('q');
      if (query !== domain && query !== 'second.example') throw new Error('Unexpected visual fixture target');
      const result = page.url().endsWith('/bulk') ? {
        availability: { applicable: true, domain: query, state: 'registered', confidence: 'high', registrarName: 'Sample registrar' },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      } : sectionedLookupFixture(query);
      return route.fulfill({ json: result });
    });
    await page.goto('/lookup');
    await expect(page.getByLabel('Backend')).not.toContainText('Loading');
    await snapshot('.shell > header', 'toolbar');
    await snapshot('form.search', 'empty-lookup');
    await snapshot('.site-footer .footer-links', 'console-links');
    await page.locator('#query').fill(domain);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await snapshot('#result .at-a-glance', 'evidence');
    await page.locator('.local-nav a[href="#relationships-history"]').click();
    // A locator taller than the viewport can scroll behind the sticky
    // navigation. Give the diagram its own canvas at the same column width.
    await page.setViewportSize({ width, height: 1900 });
    await page.locator('#result .evidence-topology').evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await snapshot('#result .evidence-topology', 'source-map');
    await page.setViewportSize({ width, height: 920 });

    await page.goto('/bulk');
    await runBulkScan(page, [domain, 'second.example']);
    await selectBulkResultView(page, 'List');
    await snapshot('.results-table', 'list');
  });
}

// Populated states at the usual height of each window. Every step first proves on the untouched page that the pinned controls, the
// pressed control and the result can be read and reached together. Only then is a small part of it compared with its reference.
for (const { label, width, height, touch, theme } of profiles) {
  test.describe(`visual states: ${label}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch });

    test.beforeEach(async ({ page }) => {
      if (label === 'contrast') await page.emulateMedia({ forcedColors: 'active' });
      await useTheme(page, theme);
    });

    /** One area, brought below the pinned controls by a scroll and shown whole. */
    const readArea = async (page: Page, area: Locator) => {
      await page.mouse.move(0, 0);
      await placeBelowPinned(area);
      await exposedPoint(area);
      await expectNoHorizontalOverflow(page);
    };
    const compareArea = async (page: Page, area: Locator, state: string) => {
      await readArea(page, area);
      await expect(area).toHaveScreenshot(`${label}-${state}.png`, snapshots);
    };
    /** The top of the window down to the end of an area, exactly as the last action left it. */
    const compareTop = async (page: Page, last: Locator, state: string) => {
      await page.mouse.move(0, 0);
      await exposedPoint(last);
      const box = await boundingBox(last);
      await expect(page).toHaveScreenshot(`${label}-${state}.png`, { ...snapshots, clip: { x: 0, y: 0, width, height: Math.ceil(box.y + box.height) } });
    };

    test('Lookup: read a long fact, then change section and topic', async ({ page }) => {
      await page.clock.setFixedTime('2026-07-14T00:00:00.000Z');
      await page.route('**/api/lookup?*', route => route.fulfill({ json: longLookupFixture() }));
      await page.goto('/lookup');
      await expect(page.getByLabel('Backend')).not.toContainText('Loading');
      await page.locator('#query').fill(LONG_LOOKUP_SUBJECT);
      await page.getByRole('button', { name: 'Run lookup', exact: true }).click();

      const fact = await openFactInPlace(page, 'registration.nameservers', LONG_NAMESERVERS.join(', '), touch);
      const subject = page.locator('.reading-subject');
      await expect(subject).toHaveClass(/condensed/u);
      for (const pinned of [page.getByRole('banner'), subject]) await exposedPoint(pinned);
      // The first action of the open fact takes the keyboard focus, and has to be in view without a pointer.
      await page.keyboard.press('Tab');
      const focused = fact.locator(':focus');
      await expect(focused).toHaveCount(1);
      await exposedPoint(focused);
      await compareArea(page, fact, 'lookup-open-fact');

      for (const section of ['relationships-history', 'web-evidence', 'registry']) {
        await compareTop(page, await openSectionInPlace(page, section, touch), `lookup-open-${section}`);
      }
      const names = page.locator('#evidence-registry details.comparison tbody tr').filter({ has: page.getByRole('rowheader').filter({ hasText: /^Name servers$/u }) });
      const part = (name: string) => names.locator(`[data-label="${name}"]`);
      for (const source of ['Registry RDAP', 'WHOIS']) await expect(part(source)).toHaveText(LONG_NAMESERVERS.join(', '));
      await expect(part('Assessment')).toHaveText('Equivalent');
      // The stacked record is longer than the smallest window, so its reader scrolls. The field, each source and the assessment have to
      // fit between the pinned controls one after the other, and there each has a reference of its own. Elsewhere the record fits whole.
      await expect(names.locator('th, td')).toHaveCount(4);
      for (const name of ['Field', 'Registry RDAP', 'WHOIS', 'Assessment']) {
        if (label === 'phone') await compareArea(page, part(name), `lookup-long-records-${name.toLowerCase().replace(' ', '-')}`);
        else await readArea(page, part(name));
      }
      if (label !== 'phone') await compareArea(page, names, 'lookup-long-records');
      await compareArea(page, await openTopicInPlace(page, 'Registration topics', 'Published records', touch), 'lookup-open-topic');
    });

    test('Bulk: decide on one of many records', async ({ page }) => {
      const domains = [LONG_LOOKUP_SUBJECT, ...Array.from({ length: 11 }, (_, index) => `record-${index + 1}.example`)];
      await page.route('**/api/lookup?*', route => {
        const domain = new URL(route.request().url()).searchParams.get('q');
        if (!domain || !domains.includes(domain)) throw new Error('Unexpected visual fixture target');
        return route.fulfill({ json: {
          availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrarName: 'Sample registrar' },
          diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
        } });
      });
      await page.goto('/bulk');
      await expect(page.getByLabel('Backend')).not.toContainText('Loading');
      await runBulkScan(page, domains);
      await selectBulkResultView(page, 'List');
      const row = page.locator('.results-table tbody tr[id]')
        .filter({ has: page.getByRole('button', { name: `Open Lookup for ${LONG_LOOKUP_SUBJECT}`, exact: true }) });
      const cell = (name: string) => row.locator(`td[data-label="${name}"]`);
      await placeBelowPinned(row);
      // A narrow row keeps its controls in its details. A wide one shows them, and can be marked.
      await keepsPlace(row, async () => {
        if (width > 900) {
          const mark = row.getByRole('checkbox', { name: `Mark ${LONG_LOOKUP_SUBJECT}`, exact: true });
          await pressInPlace(page, mark, touch);
          await expect(mark).toBeChecked();
        } else {
          await pressInPlace(page, row.getByRole('button', { name: `Show details for ${LONG_LOOKUP_SUBJECT}`, exact: true }), touch);
          await exposedPoint(row.getByRole('button', { name: `Hide details for ${LONG_LOOKUP_SUBJECT}`, exact: true }));
        }
      });
      const review = row.getByLabel(`Review state for ${LONG_LOOKUP_SUBJECT}`, { exact: true });
      await placeBelowPinned(cell('Review'));
      await keepsPlace(cell('Review'), async () => {
        await exposedPoint(review);
        await review.selectOption('reviewed');
        await expect(review).toHaveValue('reviewed');
      });
      await placeBelowPinned(cell('Case'));
      await keepsPlace(cell('Case'), async () => {
        await pressInPlace(page, row.getByRole('button', { name: `Create case for ${LONG_LOOKUP_SUBJECT}`, exact: true }), touch);
        await exposedPoint(row.getByLabel(`Disposition for ${LONG_LOOKUP_SUBJECT}`, { exact: true }));
      });

      const bar = page.locator('.result-bar'), banner = page.getByRole('banner');
      for (const pinned of [banner, bar, bar.getByRole('button', { name: 'List', exact: true })]) await exposedPoint(pinned);
      const [above, below] = [await boundingBox(banner), await boundingBox(bar)], gap = below.y - above.y - above.height;
      expect(gap, 'the result bar does not lie under the toolbar').toBeGreaterThanOrEqual(-1);
      expect(gap, 'the result bar is pinned right below the toolbar').toBeLessThanOrEqual(9);
      await compareTop(page, bar, 'bulk-pinned');
      for (const name of ['Domain', 'Review', 'Case']) await compareArea(page, cell(name), `bulk-decided-${name.toLowerCase()}`);
    });

    test('Monitor: review one of many waiting changes from the keyboard', async ({ page }) => {
      await page.clock.setFixedTime('2026-06-01T02:00:00.000Z');
      const prefix = `customer-service-${'n'.repeat(28)}-`;
      let watchlists = saveWatchlistRows({}, 'Review', mailWatchlistRows(prefix, 8, 0), 0);
      watchlists = saveWatchlistRows(watchlists, 'Review', mailWatchlistRows(prefix, 8, 1), 1);
      await migrateLegacyBrowserData(page, { 'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { watchlists }) },
        { destination: '/monitor?view=watchlists' });
      await expect(page.getByLabel('Backend')).not.toContainText('Loading');
      await openWatchlist(page, 'Review', 'Review changes');
      const panel = page.getByRole('region', { name: 'Changes awaiting review' }), headings = panel.locator('.waiting-row h4');
      await expect(headings).toHaveCount(8);
      const [first, reviewed, following] = await headings.allTextContents();
      const mark = panel.getByRole('button', { name: `Mark as reviewed: changes to ${reviewed}`, exact: true });
      await panel.getByRole('link', { name: `Cases for ${first}`, exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(mark).toBeFocused();
      await exposedPoint(mark);
      await page.keyboard.press('Enter');

      const saved = panel.getByRole('status').filter({ hasText: `The changes to ${reviewed} are marked as reviewed.` });
      const next = page.getByRole('heading', { name: following!, exact: true });
      await expect(headings).toHaveCount(7);
      await expect(next).toBeFocused();
      for (const part of [page.getByRole('banner'), saved, next]) await exposedPoint(part);
      await compareTop(page, saved, 'monitor-saved');
      await compareArea(page, panel.locator('.waiting-row').filter({ has: next }), 'monitor-next');
    });
  });
}
