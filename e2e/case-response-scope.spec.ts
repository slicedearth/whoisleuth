import { expect, test } from './fixtures';
import { openSeededTimelineCase, openCaseResponseWorkspace } from './case-test-fixtures';
import { openPacketWizardStep } from './case-response-fixtures';
import { openCasePacket } from './console-navigation';
import { expectNoHorizontalOverflow, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { responseScopeFixture } from '../test/case-response-scope-fixture.mts';

test('a packet shows what the selected request covers, leaves untouched and could also affect', async ({ page }) => {
  const { page: landing, advertOnly, domainWide, withDomainAndApex } = responseScopeFixture();
  const { record, domainAndApex } = withDomainAndApex();
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick');
  const packet = await openCasePacket(page);
  await openPacketWizardStep(packet, 'Prepare');
  const action = packet.getByRole('combobox', { name: 'Case action for this packet', exact: true });
  const scope = packet.getByRole('region', { name: 'What this request covers', exact: true });

  await action.selectOption(advertOnly);
  await expect(scope).toContainText('advertisement');
  await expect(scope.locator('li', { hasText: landing.url })).toContainText('Registrar desk');

  // A request naming both the domain and its apex hostname lists both and describes the host once.
  await action.selectOption(domainAndApex);
  await expect(scope.getByText('does not show whether mail')).toHaveCount(1);
  await expect(scope.getByRole('listitem').filter({ hasText: /^\s*domain\s+scope\.example\.test/iu })).toHaveCount(1);
  await expect(scope.getByRole('listitem').filter({ hasText: /^\s*hostname\s+scope\.example\.test/iu })).toHaveCount(1);
  await expect(page.getByText('Page unavailable')).toHaveCount(0);

  await action.selectOption(domainWide);
  await expect(scope).toContainText('narrower request');
  await expect(scope).toContainText('does not show whether mail');
  await expect(scope).toContainText('mail.scope.example.test');
  await scope.getByText('Incident hosts and possible recipients', { exact: true }).click();
  await expect(scope.getByRole('listitem').filter({ hasText: 'ads.example.test · not addressed' })).toContainText('Outside this Case');
  await expect(scope.getByRole('listitem').filter({ hasText: 'scope.example.test · addressed by this request' })).toContainText('registrable domain');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
      expect(await scope.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});
