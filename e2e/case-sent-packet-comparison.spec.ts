import { expect, test, isLookupEndpointUrl } from './fixtures';
import { openSeededTimelineCase, openCaseResponseWorkspace } from './case-test-fixtures';
import { openPacketWizardStep } from './case-response-fixtures';
import { openCasePacket } from './console-navigation';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { correctionFixture } from '../test/case-delivery-correction-fixture.mts';
import { caseDeliveryKey } from '../packages/cases/case-delivery-comparison.mts';

test('review a notice with the selected resend rather than another delivery on the same action', async ({ page }) => {
  const fixture = correctionFixture();
  const first = await fixture.deliver();
  const second = await fixture.deliver(fixture.originalId, { category: 'A separately prepared follow-up' });
  let lookups = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { lookups++; return route.abort(); });
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const packet = await openCasePacket(page);
  await openPacketWizardStep(packet, 'Export and record');
  await packet.getByText('Compare with a sent packet', { exact: true }).click();
  const comparison = packet.getByRole('region', { name: 'Changes since a recorded delivery' });
  await comparison.getByRole('combobox', { name: 'Recorded delivery', exact: true }).selectOption(caseDeliveryKey(fixture.originalId, second.event.id));
  await comparison.getByRole('link', { name: 'Review a notice for this delivery' }).click();
  const intake = page.locator('details.intake');
  await expect(intake).toHaveAttribute('open', '');
  await intake.getByLabel('Input type').selectOption('text');
  await intake.getByRole('textbox', { name: 'Text to review' }).fill('Fictional response notice');
  await intake.getByRole('button', { name: 'Review locally' }).click();
  const notice = intake.locator('details.notice');
  await expect(notice).toHaveAttribute('open', '');
  await expect(notice.getByText('Selected recorded delivery:', { exact: true })).toBeVisible();
  const reference = notice.getByLabel('Reference in the notice');
  await reference.fill(first.event.reference!);
  await expect(notice.getByText('Delivery reference · mismatch', { exact: true })).toBeVisible();
  await reference.fill(second.event.reference!);
  await expect(notice.getByText('Delivery reference · match', { exact: true })).toBeVisible();
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before.records);
  expect(lookups).toBe(0);
});

test('an analyst can trace uncited pins to verified packet copies without treating a missing copy as an omission', async ({ page }) => {
  const fixture = correctionFixture();
  const included = fixture.record.evidencePins[0]!;
  fixture.change({ evidencePin: { label: included.label, source: 'Selected fixture', value: 'Another observation', observedAt: '2026-09-24T00:00:00Z' } });
  const omitted = fixture.record.evidencePins.at(-1)!;
  const sent = await fixture.deliver(fixture.originalId, { selectedEvidencePinIds: [included.id] });
  const unrelated = await fixture.preparePacket(fixture.originalId, { category: 'A different packet' });
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick', 'Assessment');
  await page.getByText('Check which recorded deliveries included a pin', { exact: true }).click();
  const panel = page.getByRole('region', { name: 'Evidence pin delivery review' });
  await expect(panel.getByRole('option', { name: /Correction observation · Fixture corrected capture/u })).toHaveCount(1);
  await expect(panel.getByRole('option', { name: /Correction observation · Selected fixture/u })).toHaveCount(1);
  await panel.getByRole('combobox').selectOption(included.id);
  const row = panel.getByRole('listitem').filter({ hasText: sent.receipt.recipient });
  await expect(row).toContainText('Unknown');
  const file = (json: unknown) => ({ name: 'packet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  const input = panel.getByLabel('Earlier packet copies (JSON)');
  await input.setInputFiles(file(unrelated.json));
  await expect(panel.getByRole('status')).toContainText('0 verified');
  await expect(row).toContainText('Unknown');
  await input.setInputFiles(file(sent.packet.json));
  await expect(row).toContainText('Included in this verified copy');
  await panel.getByRole('combobox').selectOption(omitted.id);
  await expect(row).toContainText('Not included in this verified copy');
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }
});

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
  await panel.getByRole('combobox', { name: 'Recorded delivery', exact: true }).selectOption(caseDeliveryKey(fixture.originalId, delivered.event.id));
  const file = panel.getByLabel('Packet file that was sent (JSON)', { exact: true });

  await file.setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(unrelated.json)) });
  await expect(panel.getByRole('alert')).toContainText('not the one recorded for this delivery');
  await expect(panel.getByRole('region', { name: 'Claims and evidence' })).toHaveCount(0);

  await file.setInputFiles({ name: 'sent.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(delivered.packet.json, null, 2)) });
  await expect(panel.getByRole('status').filter({ hasText: 'Matches the packet recorded' })).toBeVisible();
  await panel.getByText('Evidence at delivery and added to the current packet', { exact: true }).click();
  await expect(panel.getByRole('region', { name: 'Evidence in the verified sent packet' })).toContainText('Correction observation');
  const evidence = panel.getByRole('region', { name: 'Claims and evidence' });
  await expect(evidence.getByRole('status', { name: 'Claims and evidence comparison status' })).not.toContainText('0 changed');
  await expect(evidence).toContainText('Incident');
  await expect(panel.getByRole('region', { name: 'Recipient and disclosure scope' })).toBeVisible();
  const issuance = panel.locator('details', { has: page.locator('summary', { hasText: 'Issuance details' }) });
  await expect(issuance).not.toHaveAttribute('open');

  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = evidence.getByRole('button', { name: /Inspect values for Incident/u });
  const row = evidence.getByRole('listitem').filter({ has: page.getByRole('button', { name: /Inspect values for Incident/u }) });
  const values = evidence.getByRole('region', { name: 'Claims and evidence: selected values' });
  await trigger.press('Enter');
  await expect(values.getByRole('heading', { name: 'Incident', exact: true })).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(row.getByRole('region', { name: 'Claims and evidence: selected values' })).toBeVisible();
  await values.getByRole('button', { name: 'Close values' }).press('Enter');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(values).toHaveCount(0);
  await expect(evidence.getByLabel('Show unchanged content')).not.toBeChecked();
  await trigger.press('Enter');

  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(values).toBeVisible();
      await expect(row.getByRole('region', { name: 'Claims and evidence: selected values' })).toHaveCount(width === 320 ? 1 : 0);
      await expectNoHorizontalOverflow(page);
      // An ancestor can clip overflow, so check the panel itself as well as the page.
      expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});

test('two deliveries with the same event ID on different actions are listed and checked separately', async ({ page }) => {
  await page.clock.setFixedTime('2026-10-03T12:00:00.000Z');
  const fixture = correctionFixture();
  const first = await fixture.deliver();
  fixture.change({ action: { type: 'internal_review', recipient: 'Second review desk', contactSource: 'Reviewed fixture route',
    routeObservedAt: '2026-10-03T10:00:00.000Z', routeReviewAfter: '2026-10-05T10:00:00.000Z', responseObjects: fixture.objects } });
  const secondId = fixture.record.actions.at(-1)!.id;
  const second = await fixture.deliver(secondId);
  // Event IDs are unique only within an action; give both deliveries the same one.
  const record = structuredClone(fixture.record);
  const secondEvent = record.actions.find((action) => action.id === secondId)!.history.find((event) => event.id === second.event.id)!;
  secondEvent.id = first.event.id;
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'quick');
  const packet = await openCasePacket(page);
  await openPacketWizardStep(packet, 'Export and record');
  const disclosure = packet.locator('details', { has: page.getByText('Compare with a sent packet', { exact: true }) });
  await disclosure.getByText('Compare with a sent packet', { exact: true }).click();
  const panel = disclosure.getByRole('region', { name: 'Changes since a recorded delivery', exact: true });
  const select = panel.getByRole('combobox', { name: 'Recorded delivery', exact: true });
  await expect(select.locator('option')).toHaveCount(3);
  const file = panel.getByLabel('Packet file that was sent (JSON)', { exact: true });

  await select.selectOption(caseDeliveryKey(secondId, first.event.id));
  await file.setInputFiles({ name: 'first.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(first.packet.json)) });
  await expect(panel.getByRole('alert')).toContainText('not the one recorded for this delivery');
  await file.setInputFiles({ name: 'second.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(second.packet.json)) });
  await expect(panel.getByRole('status').filter({ hasText: 'Matches the packet recorded' })).toBeVisible();

  await select.selectOption(caseDeliveryKey(fixture.originalId, first.event.id));
  await file.setInputFiles({ name: 'first.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(first.packet.json)) });
  await expect(panel.getByRole('status').filter({ hasText: 'Matches the packet recorded' })).toBeVisible();
});
