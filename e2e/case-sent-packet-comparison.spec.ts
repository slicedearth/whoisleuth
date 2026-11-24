import { expect, test } from './fixtures';
import { openSeededTimelineCase, openCaseResponseWorkspace } from './case-test-fixtures';
import { openPacketWizardStep } from './case-response-fixtures';
import { openCasePacket } from './console-navigation';
import { expectNoHorizontalOverflow, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { correctionFixture } from '../test/case-delivery-correction-fixture.mts';

test('a sent packet is compared with the current packet only after it matches its recorded delivery', async ({ page }) => {
  await page.clock.setFixedTime('2026-10-03T12:00:00.000Z');
  const fixture = correctionFixture();
  const delivered = await fixture.deliver();
  const unrelated = await fixture.preparePacket(fixture.originalId, { category: 'A different retained review' });
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick');
  const packet = await openCasePacket(page);

  // Prepare the current packet for the same action with a changed category.
  await openPacketWizardStep(packet, 'Prepare');
  await packet.getByRole('combobox', { name: 'Audience profile', exact: true }).selectOption('internal_soc');
  await packet.getByLabel('Abuse category', { exact: true }).fill('A revised retained review');
  await packet.getByLabel('Affected party', { exact: true }).fill('Example service');
  await packet.getByLabel('Observed harm', { exact: true }).fill('The original observation requires review against the corrected retained capture.');
  await packet.getByLabel('Observed at', { exact: true }).fill('2026-10-03T10:00');
  await packet.getByLabel(/Exact abusive HTTP/u).fill('https://delivery.example.test/one');
  await openPacketWizardStep(packet, 'Export and record');
  await packet.getByRole('button', { name: 'Preview manual complaint', exact: true }).click();

  const disclosure = packet.locator('details', { has: page.getByText('Compare with a sent packet', { exact: true }) });
  await disclosure.getByText('Compare with a sent packet', { exact: true }).click();
  const panel = disclosure.getByRole('region', { name: 'Changes since a recorded delivery', exact: true });
  await panel.getByRole('combobox', { name: 'Recorded delivery', exact: true }).selectOption(delivered.event.id);
  const file = panel.getByLabel('Packet file that was sent (JSON)', { exact: true });

  await file.setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(unrelated.json)) });
  await expect(panel.getByRole('alert')).toContainText('not the one recorded for this delivery');
  await expect(panel.getByRole('region', { name: 'Claims and evidence' })).toHaveCount(0);

  await file.setInputFiles({ name: 'sent.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(delivered.packet.json, null, 2)) });
  await expect(panel.getByRole('status').filter({ hasText: 'Matches the packet recorded' })).toBeVisible();
  const evidence = panel.getByRole('region', { name: 'Claims and evidence' });
  await expect(evidence.getByRole('status', { name: 'Claims and evidence comparison status' })).not.toContainText('0 changed');
  await expect(evidence).toContainText('Incident');
  await expect(panel.getByRole('region', { name: 'Recipient and disclosure scope' })).toBeVisible();
  const issuance = panel.locator('details', { has: page.locator('summary', { hasText: 'Issuance details' }) });
  await expect(issuance).not.toHaveAttribute('open');

  await evidence.getByRole('button', { name: /Inspect values for Incident/u }).click();
  await expect(evidence.getByRole('region', { name: 'Claims and evidence: selected values' })).toBeVisible();

  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalOverflow(page);
      // An ancestor can clip overflow, so check the panel itself as well as the page.
      expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});
