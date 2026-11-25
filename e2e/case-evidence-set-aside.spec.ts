import { expect, test } from './fixtures';
import { openSeededTimelineCase, openCaseResponseWorkspace } from './case-test-fixtures';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { setAsideFixture } from '../test/case-evidence-set-aside-fixture.mts';

test('setting a pin aside shows which statements keep independent support, without changing the Case', async ({ page }) => {
  const record = setAsideFixture();
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick', 'Assessment');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const panel = page.locator('details.set-aside');
  await panel.locator(':scope > summary').click();
  await panel.getByLabel('Pin to set aside', { exact: true }).selectOption('report');
  const statements = panel.getByRole('region', { name: 'Statements that cite the set-aside pin' });
  await expect(statements.locator('li', { hasText: 'The page impersonates the brand.' })).toContainText('Other supporting evidence remains: 1 pin');
  await expect(statements.locator('li', { hasText: 'The infrastructure belongs to one operator.' })).toContainText('recorded as derived from or sharing a source with the set-aside pin');
  await expect(statements.locator('li', { hasText: 'Prepare a takedown request.' })).toContainText('No other cited evidence remains');
  await expect(statements.locator('li', { hasText: 'An unclassified citation.' })).toContainText('recorded as unresolved');
  await expect(statements.locator('li.attention')).toHaveCount(2);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
      expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});
