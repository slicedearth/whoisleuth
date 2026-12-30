import AxeBuilder from '@axe-core/playwright';

import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { correctionFixture } from '../test/case-delivery-correction-fixture.mts';
import { openCaseResponseWorkspace, openSeededTimelineCase } from './case-test-fixtures';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';

const CLAIM = 'The form accepted real credentials.';

test('a claim is traced to verified packets, and only a chosen delivery opens a correction', async ({ page }) => {
  await page.clock.setFixedTime('2026-10-03T12:00:00.000Z');
  const s = correctionFixture(), pin = s.record.evidencePins[0]!;
  s.change({ evidencePin: { label: 'Another observation', source: 'Fixture', value: 'Other', observedAt: '2026-09-24T00:00:00Z' } });
  const other = s.record.evidencePins.at(-1)!;
  s.change({ decision: { summary: 'Asked for removal', rationale: 'Reviewed', confidence: 'low', confidenceBasis: 'One capture', evidencePinIds: [pin.id] } });
  const included = await s.deliver(s.originalId, { selectedEvidencePinIds: [pin.id] });
  const without = await s.deliver(s.originalId, { selectedEvidencePinIds: [other.id] });
  await s.deliver(s.originalId, { selectedEvidencePinIds: [pin.id, other.id] });
  // A hypothesis recorded after these packets were sent is not their wording, even if it cites a delivered pin.
  s.change({ assertion: { kind: 'hypothesis', statement: CLAIM, evidenceRelations: [{ evidencePinId: pin.id, stance: 'supports' }] } });
  await openSeededTimelineCase(page, s.record.domain, [s.record], CASE_SCHEMA_VERSION);
  await openCaseResponseWorkspace(page, '', 'advanced', 'Assessment');
  const before = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records;

  const claims = page.getByText('Structure facts, hypotheses, unknowns, and next steps', { exact: true });
  await claims.click();
  await page.getByRole('button', { name: `Trace impact: ${CLAIM}`, exact: true }).click();
  const impact = page.getByRole('region', { name: 'Impact of a correction', exact: true });
  await expect(impact.getByRole('combobox', { name: 'Claim', exact: true })).toBeFocused();
  await expect(impact).toContainText('Decision: Asked for removal');
  await expect(impact).toContainText('0 contained linked evidence, 0 did not, 3 unknown.');
  await expect(impact.getByRole('button', { name: /^Prepare a correction/u }), 'a receipt alone does not show what a packet held').toHaveCount(0);

  const packets = impact.locator('input[type="file"]').first();
  await packets.setInputFiles([included, without].map((delivery, index) => ({ name: `sent-${index}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(delivery.packet.json)) })));
  await expect(impact).toContainText('1 contained linked evidence, 1 did not, 1 unknown.');
  await expect(impact.getByRole('listitem').filter({ hasText: 'lists none of the linked pins' })).toHaveCount(1);
  const prepare = impact.getByRole('button', { name: /^Prepare a correction/u });
  await expect(prepare).toHaveCount(1);
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.impact').analyze()).violations).toEqual([]);
  }
  await expect(page.locator('details[id^="case-response-decision-"]')).toHaveCount(0);
  await prepare.press('Enter');
  const form = page.getByRole('form', { name: 'Linked correction preparation', exact: true });
  await expect(form.getByRole('combobox', { name: 'Original delivery', exact: true })).toHaveValue(`${s.originalId}|${included.event.id}`);
  await expect(form.getByLabel('Precise previous statement', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Analyst reason', { exact: true })).toBeFocused();
  await expect(form.getByLabel('Corrected statement', { exact: true })).toHaveValue('');
  await expect(form.getByRole('checkbox', { checked: true }), 'the analyst still chooses the objects and the evidence').toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases')).records, 'tracing and opening the form change no Case').toEqual(before);

  // The saved correction appears beside that delivery only.
  await form.getByLabel('Analyst reason', { exact: true }).fill('The capture was read too broadly.');
  await form.getByLabel('Precise previous statement', { exact: true }).fill('An active form was observed.');
  await form.getByLabel('Corrected statement', { exact: true }).fill('Only a demonstration form is established.');
  await form.getByRole('checkbox', { name: `page · ${s.objects[0]!.identifier}`, exact: true }).check();
  await form.getByRole('checkbox', { name: 'Correction observation · Fixture corrected capture', exact: true }).check();
  await form.getByRole('button', { name: 'Preview linked correction', exact: true }).click();
  await page.getByRole('button', { name: 'Create linked draft', exact: true }).click();
  await expect(page.locator('.correction')).not.toContainText('Review the new linked draft');
  await openCaseResponseWorkspace(page, '', 'advanced', 'Assessment');
  await expect(impact.getByRole('listitem').filter({ hasText: 'Correction: drafting, not sent' })).toHaveCount(1);
  await expect(prepare, 'one unfinished correction is not offered twice').toHaveCount(0);
});
