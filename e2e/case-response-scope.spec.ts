import { expect, test } from './fixtures';
import { openSeededTimelineCase, openCaseResponseWorkspace } from './case-test-fixtures';
import { openPacketWizardStep } from './case-response-fixtures';
import { openCasePacket } from './console-navigation';
import { expectNoHorizontalOverflow, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { responseScopeFixture } from '../test/case-response-scope-fixture.mts';

test('a packet shows what the selected request covers, leaves untouched and could also affect', async ({ page }) => {
  const { record, page: landing, advertOnly, domainWide } = responseScopeFixture();
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick');
  const packet = await openCasePacket(page);
  await openPacketWizardStep(packet, 'Prepare');
  const action = packet.getByRole('combobox', { name: 'Case action for this packet', exact: true });
  const scope = packet.getByRole('region', { name: 'What this request covers', exact: true });

  await action.selectOption(advertOnly);
  await expect(scope).toContainText('advertisement');
  await expect(scope.locator('li', { hasText: landing.url })).toContainText('Covered by: Registrar desk');

  await action.selectOption(domainWide);
  await expect(scope).toContainText('narrower request');
  await expect(scope).toContainText('does not show whether mail');
  await expect(scope).toContainText('mail.scope.example.test');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
      expect(await scope.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});
