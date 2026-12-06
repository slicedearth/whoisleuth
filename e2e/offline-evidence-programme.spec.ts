import { test, expect, isLookupEndpointUrl } from './fixtures';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { openSeededTimelineCase } from './case-test-fixtures';
import { openCaseSection } from './console-navigation';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { historyCase } from '../test/context-review-fixtures.mts';
import AxeBuilder from '@axe-core/playwright';

const NOW = '2026-01-02T03:04:05.000Z';

test('source-linked indicators and supplied distribution context retain only the explicitly reviewed report', async ({
  page,
}, testInfo) => {
  let requests = 0;
  await page.route(
    (url) => isLookupEndpointUrl(url.href),
    (route) => {
      requests++;
      return route.abort();
    },
  );
  const record = createCase({ domain: 'example.test' }, NOW);
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await page.getByText('Review a message, link or selected file', { exact: true }).click();
  const intake = page.locator('details.intake');
  await intake
    .getByLabel('Text to review')
    .fill(
      `192.0.2.17 SHA256:${'a'.repeat(64)}\nhttps://example.test/private-path?token=private-token`,
    );
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const context = intake.getByRole('region', {
    name: 'Source-linked indicators and distribution context',
  });
  await expect(context).toContainText('Literal IPs and labelled hashes · 2');
  await expect(
    context.getByRole('button', { name: 'Copy source citation for indicator-1' }),
  ).toBeVisible();
  await context.getByText('Declare distribution context', { exact: true }).click();
  await context.getByLabel('Declared distribution channel').selectOption('sms');
  await context.getByLabel('Context source label').fill('Reported message');
  await expect(
    intake.getByRole('button', { name: 'Save review in Case', exact: true }),
  ).toBeDisabled();
  await context.getByLabel('Declared observation time (ISO with timezone)').fill(NOW);
  await context.getByRole('button', { name: 'Apply distribution declaration' }).click();
  await expect(
    context.getByRole('region', { name: 'Applied distribution declaration' }),
  ).toContainText('sms · Reported message');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    intake.getByRole('button', { name: 'Download review', exact: true }).click(),
  ]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8'),
    report = JSON.parse(raw);
  expect(report.schemaVersion).toBe(2);
  expect(report.indicators).toHaveLength(2);
  expect(report.distributionContext.channel).toBe('sms');
  expect(raw).not.toContain('private-token');
  expect(raw).not.toContain('private-path');
  await intake.getByRole('button', { name: 'Save review in Case', exact: true }).click();
  await expect(intake.getByRole('status')).toHaveText('Saved the review in this Case.');
  const saved = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: 2,
  });
  expect(saved.records[0]!.value.attachments).toHaveLength(1);
  expect(JSON.stringify(saved.records)).toContain('source-linked literal indicators');
  expect(JSON.stringify(saved.records)).not.toContain('192.0.2.17');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(context).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled())
        await context.screenshot({
          path: testInfo.outputPath(`intake-context-${theme}-${width}.png`),
        });
    }
  }
  expect((await new AxeBuilder({ page }).include('.intake-context').analyze()).violations).toEqual(
    [],
  );
  expect(requests).toBe(0);
});

test('saved registration boundaries qualify an earlier exact hostname sighting without changing the Case', async ({
  page,
}) => {
  await page.clock.setFixedTime('2026-09-24T00:00:00.000Z');
  const earlierHostname = 'historical.example.test';
  const original = historyCase();
  const record = updateCase([original], original.id, { evidencePin: {
    label: 'Retained earlier hostname', value: 'Selected hostname observation', source: 'Fixture capture', sourceState: 'reviewed', completeness: 'complete',
    observationHostname: earlierHostname, observedAt: '2026-09-20T00:00:00.000Z',
  } }, original.updatedAt).record;
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseSection(page, 'Evidence');
  const entry = page.locator('.context-entry');
  await entry.locator(':scope > summary').click();
  await entry.getByRole('button', { name: 'Check domain history', exact: true }).click();
  const review = entry.getByRole('region', {
    name: 'Domain history and retired dependencies',
    exact: true,
  });
  await review
    .getByText('Declare a registration-lifecycle review boundary', { exact: true })
    .click();
  await review.getByLabel('Boundary kind').selectOption('reregistration_reported');
  await review.getByLabel('Declared boundary time (local)').fill('2026-09-21T00:00');
  await review.getByLabel('Boundary source label').fill('Selected publication');
  await review
    .getByLabel('Boundary rationale')
    .fill('Review prior relevance without discarding history');
  await review
    .getByLabel('Retained snapshot reference')
    .selectOption(record.evidenceHistory[0]!.id);
  await review.getByRole('button', { name: 'Add declared boundary' }).click();
  await review.getByRole('button', { name: 'Review retained history' }).click();
  const report = review.locator('.context-report');
  await expect(report).toContainText('Analyst-declared registration boundaries: 1');
  await expect(report).toContainText('Earlier evidence and open follow-ups remain unchanged');
  await report.getByRole('button', { name: 'Save review in Case', exact: true }).click();
  await expect(report.getByRole('status')).toContainText('Review saved');
  const saved = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: 2,
  });
  expect(saved.records[0]!.value.evidenceHistory).toEqual(record.evidenceHistory);
  expect(saved.records[0]!.value.assertions).toEqual(record.assertions);
  await page.setViewportSize({ width: 320, height: 900 });
  await expectNoHorizontalOverflow(page);

  await page.goto('/cases');
  const imports = page.locator('details', { has: page.getByText('Import external observations and claims', { exact: true }) });
  await imports.getByText('Import external observations and claims', { exact: true }).click();
  await imports.locator('input[type="file"]').setInputFiles({ name: 'earlier-host.stix.json', mimeType: 'application/stix+json', buffer: Buffer.from(JSON.stringify({
    type: 'bundle', id: 'bundle--00000000-0000-4000-8000-000000000201', objects: [{
      type: 'indicator', spec_version: '2.1', id: 'indicator--00000000-0000-4000-8000-000000000202', pattern_type: 'stix',
      pattern: `[domain-name:value = '${earlierHostname}']`, valid_from: '2026-09-22T00:00:00.000Z',
    }],
  })) });
  await imports.getByText('Check selected claims against saved Cases', { exact: true }).click();
  const sightings = imports.getByRole('region', { name: 'Saved Case indicator matches' });
  await sightings.getByText('Registration context from saved evidence', { exact: true }).click();
  const context = sightings.getByRole('region', { name: 'Saved registration context' });
  await expect(context.getByRole('list', { name: 'Later declared registration boundaries' })).toHaveCount(0);
  await context.getByRole('button', { name: 'Compare with saved registration boundaries' }).click();
  await expect(context.getByRole('status')).toContainText('The latest dated evidence predates a declared registration boundary');
  await expect(context.getByRole('list', { name: 'Later declared registration boundaries' })).toContainText('reregistration reported');
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(saved.records);
});

test('containment handoff selects exact retained requests, previews audience disclosure and preserves open state in a resolved Case', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date(NOW));
  let record = createCase({ domain: 'example.test', title: 'Unshared title' }, NOW);
  record = updateCase(
    [record],
    record.id,
    {
      evidencePin: {
        label: 'Selected context',
        value: 'Selected context value',
        source: 'Retained review',
        observedAt: NOW,
        completeness: 'partial',
      },
    },
    NOW,
  ).record;
  const pin = record.evidencePins[0]!;
  record = updateCase([record], record.id, { evidencePin: {
    label: 'Unselected related source', value: 'Private related value', source: 'Separate retained source',
    observedAt: NOW, completeness: 'complete',
  } }, NOW).record;
  record = updateCase(
    [record],
    record.id,
    {
      assertion: {
        kind: 'next_step',
        statement: 'Review the selected sessions',
        state: 'open',
        evidenceRelations: [{ evidencePinId: pin.id, stance: 'unresolved' }],
      },
    },
    NOW,
  ).record;
  record = { ...record, status: 'resolved' };
  const originalAssertions = structuredClone(record.assertions);
  await openSeededTimelineCase(page, record.domain, [record], CASE_SCHEMA_VERSION);
  await openCaseSection(page, 'Response');
  await page.getByText('Account and device recovery', { exact: true }).click();
  await page.getByText('Prepare an internal containment handoff', { exact: true }).click();
  const handoff = page.locator('details.containment');
  await handoff.getByLabel(/Review the selected sessions/u).check();
  await handoff.getByLabel(/Pin 1: Selected context/u).check();
  await handoff.getByLabel('Internal recipient role').selectOption('identity_response');
  await handoff.getByRole('button', { name: 'Preview containment disclosure' }).click();
  const preview = handoff.getByRole('region', { name: 'Containment disclosure preview' });
  await expect(
    preview.getByRole('heading', { name: 'Containment disclosure preview' }),
  ).toBeFocused();
  await expect(preview).toContainText('Coverage: partial');
  await expect(preview).toContainText('do not resolve open internal requests');
  await expect(
    handoff.getByRole('button', { name: 'Download containment handoff' }),
  ).toBeDisabled();
  await handoff.getByLabel('Disclosure audience').selectOption('public');
  await expect(preview).toHaveCount(0);
  await handoff.getByRole('button', { name: 'Preview containment disclosure' }).click();
  await expect(preview).toContainText('Included requests: 0');
  await expect(preview).not.toContainText('Selected context value');
  await expect(preview).not.toContainText('Review the selected sessions');
  await handoff.getByLabel('Disclosure audience').selectOption('trusted');
  await handoff.getByRole('button', { name: 'Preview containment disclosure' }).click();
  await handoff
    .getByLabel(
      'I reviewed these exact statements, evidence values and audience disclosures for this recipient.',
    )
    .check();
  await expect(handoff.getByRole('button', { name: 'Download containment handoff' })).toBeEnabled();
  // Sections remain mounted: a relationship-only save must invalidate this
  // approved disclosure even when the Case clock and selected pins are unchanged.
  await openCaseSection(page, 'Evidence');
  const relationships = page.locator('details.evidence-relationships');
  await relationships.locator(':scope > summary').click();
  const relationship = relationships.getByRole('form', { name: 'Record evidence relationship' });
  await relationship.getByLabel('Evidence pin', { exact: true }).selectOption(pin.id);
  await relationship.getByLabel('Source evidence pin', { exact: true }).selectOption(record.evidencePins[1]!.id);
  await relationship.getByLabel('Attribution basis').fill('Private relationship basis');
  await relationship.getByRole('button', { name: 'Record relationship' }).click();
  await expect(relationships.getByRole('list', { name: 'Analyst-declared evidence relationships' })).toContainText('Private relationship basis');
  const linked = await readBrowserLocalCollection(page, 'cases', { minimumRevision: 2 });
  expect(linked.records[0]!.value.updatedAt).toBe(record.updatedAt);
  expect(linked.records[0]!.value.evidencePins).toEqual(record.evidencePins);
  await openCaseSection(page, 'Response');
  await expect(preview).toHaveCount(0);
  await expect(handoff.getByRole('status')).toContainText('The Case or selected scope changed. Preview and review the handoff again.');
  await expect(handoff.getByRole('button', { name: 'Download containment handoff' })).toHaveCount(0);
  await expect(handoff.getByRole('button', { name: 'Save containment handoff in Case' })).toHaveCount(0);
  await handoff.getByRole('button', { name: 'Preview containment disclosure' }).click();
  await expect(preview).toContainText('Multiple references do not establish independent observations');
  await expect(preview).not.toContainText('Private relationship basis');
  await expect(handoff.getByLabel('I reviewed these exact statements, evidence values and audience disclosures for this recipient.')).not.toBeChecked();
  await handoff.getByLabel('I reviewed these exact statements, evidence values and audience disclosures for this recipient.').check();
  await handoff.getByRole('button', { name: 'Save containment handoff in Case' }).click();
  await expect(handoff.getByRole('status')).toContainText('Handoff saved');
  await expect(handoff.locator(':scope > summary')).toBeFocused();
  const saved = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: 2,
  });
  expect(saved.records[0]!.value.assertions).toEqual(originalAssertions);
  expect(saved.records[0]!.value.attachments).toHaveLength(1);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(handoff).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled())
        await handoff.screenshot({
          path: testInfo.outputPath(`containment-${theme}-${width}.png`),
        });
    }
  }
  expect((await new AxeBuilder({ page }).include('.containment').analyze()).violations).toEqual([]);
});
