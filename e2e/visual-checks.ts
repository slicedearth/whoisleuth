import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, runBulkScan, selectBulkResultView, useTheme } from './helpers';
import { sectionedLookupFixture } from './lookup-design-fixtures';

const snapshots = { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.001 } as const;
const profiles = [
  { label: 'phone', width: 320, theme: 'dark' },
  { label: 'tablet', width: 768, theme: 'light' },
  { label: 'desktop', width: 1440, theme: 'dark' },
  { label: 'contrast', width: 390, theme: 'light' },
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
    await page.getByRole('button', { name: 'Expand details: Relationships and history evidence' }).click();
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
