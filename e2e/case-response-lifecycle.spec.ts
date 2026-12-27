import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { openCaseMetadata, openCaseSection, openConsoleView } from './console-navigation';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, failNextBrowserLocalCollectionReadAfterWrite, failNextBrowserLocalManifestWrite, holdBrowserLocalReads, holdBrowserLocalTransaction, readBrowserLocalCollection, requiredValue, useTheme } from './helpers';
import { caseRecord, createCase, openCaseResponseWorkspace, openCasesView, openSeededTimelineCase } from './case-test-fixtures';
import { addFixtureCasePin, caseWorkspaceActionStatus, currentActionFixture, openPacketWizardStep } from './case-response-fixtures';
import { CASE_RESPONSE_PACKET_VERSION } from '../packages/contracts/case-portability.mts';

// Case response mutation, failure recovery and lifecycle coverage.

async function expectNeighbourRetained(page: Page, domain: string) {
  const selectedUrl = page.url();
  expect(new URL(selectedUrl).searchParams.get('case')).toBeTruthy();
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await expect(page.locator('.case-head', { hasText: domain })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(selectedUrl);
}

test('equal-time independent reviews remain visible without a selected outcome', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'concurrent-reviews.invalid');
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const remediation = workspace.locator('details', { hasText: 'Review independent observations and record closure' });
  await remediation.locator(':scope > summary').click();
  const form = remediation.getByRole('form', { name: 'Record a recheck', exact: true });
  await expect(form).toHaveCount(1);
  const reviews = remediation.getByRole('list', { name: 'Independent observed-effect reviews' });
  for (const [index, state] of ['still_observed', 'not_reproduced'].entries()) {
    await form.getByRole('combobox', { name: 'Observed effect', exact: true }).selectOption(state);
    await form.getByLabel('Observation time', { exact: true }).fill('2026-09-01T10:00');
    await form.getByLabel('Separately attributed source', { exact: true }).fill(`Independent fixture ${index + 1}`);
    await form.getByRole('combobox', { name: 'Completeness', exact: true }).selectOption('complete');
    await form.getByRole('button', { name: 'Record independent review' }).click();
    await expect(reviews.locator('li')).toHaveCount(index + 1);
  }
  await expect(remediation).toContainText('A single latest independent review cannot be selected');
  await expect(reviews).toContainText('still observed');
  await expect(reviews).toContainText('not reproduced');
  await page.reload();
  await openConsoleView(page, 'cases');
  const reopened = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const retained = reopened.locator('details', { hasText: 'Review independent observations and record closure' });
  await retained.locator(':scope > summary').click();
  await expect(retained).toContainText('A single latest independent review cannot be selected');
  await expect(retained.getByRole('list', { name: 'Independent observed-effect reviews' }).locator('li')).toHaveCount(2);
});

test('a pending Case save retains a later draft in the same form', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'newer-draft.invalid');
  const workspace = await openCaseResponseWorkspace(page);
  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  await pin.locator(':scope > summary').click();
  await pin.getByLabel('Label', { exact: true }).fill('Submitted evidence');
  await pin.getByLabel('Fact', { exact: true }).fill('The submitted observation.');
  const release = await holdBrowserLocalTransaction(page);
  try {
    await pin.getByRole('button', { name: 'Pin evidence', exact: true }).click();
    await expect(pin.getByRole('button', { name: 'Pin evidence', exact: true })).toBeDisabled();
    await pin.getByLabel('Label', { exact: true }).fill('A later draft');
    await pin.getByLabel('Fact', { exact: true }).fill('The next unsaved observation.');
  } finally { await release(); }
  await expect(pin.locator('ol.records > li')).toHaveCount(1);
  await expect(pin.getByLabel('Label', { exact: true })).toHaveValue('A later draft');
  await expect(pin.getByLabel('Fact', { exact: true })).toHaveValue('The next unsaved observation.');
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(stored.records[0]!.value.evidencePins.map((item) => item.label)).toEqual(['Submitted evidence']);
  await pin.getByRole('button', { name: 'Pin evidence', exact: true }).click();
  await expect(pin.locator('ol.records > li')).toHaveCount(2);
  await expect(pin.getByLabel('Label', { exact: true })).toHaveValue('');
});

test('packet handoffs reject inputs changed during hashing and a stale delivery hand-off', async ({ page }) => {
  const record = caseRecord({ id: 'case-packet-selection', domain: 'packet-selection.invalid', actions: ['action-a', 'action-b'].map((id) => currentActionFixture({
    id, type: 'internal_review', recipient: `Owner ${id}`, contactSource: 'Analyst supplied internal owner',
    routeObservedAt: null, contactLimitations: ['Internal review only'], dueAt: null, targetState: 'ready_for_review',
    reference: null, followUpAt: null, outcome: null, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z',
  })) });
  await openSeededTimelineCase(page, record.domain, [record]);
  await addFixtureCasePin(page, 'Selected observation');
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const packet = workspace.locator('details', { hasText: 'Prepare a reviewed abuse evidence packet' });
  await packet.locator('summary').click();
  await packet.getByLabel('Abuse category', { exact: true }).fill('Internal review');
  await packet.getByLabel('Affected party', { exact: true }).fill('Example organisation');
  await packet.getByLabel('Observed harm', { exact: true }).fill('A source-qualified fixture observation.');
  await packet.getByLabel('Observed at', { exact: true }).fill('2026-09-07T10:00');
  await packet.getByLabel(/Exact abusive HTTP/).fill('https://packet-selection.invalid/review');
  await packet.getByRole('combobox', { name: 'Case action for this packet', exact: true }).selectOption('action-a');
  await packet.getByRole('checkbox', { name: /Selected observation/ }).check();
  await openPacketWizardStep(packet, 'Export and record');
  const exportButton = packet.getByRole('button', { name: 'Export JSON draft or authorised packet', exact: true });
  await expect(exportButton).toBeEnabled();
  let downloads = 0;
  let copies = 0;
  page.on('download', () => { downloads += 1; });
  await page.exposeFunction('countFixtureCopy', () => { copies += 1; });
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: () => (window as typeof window & { countFixtureCopy: () => Promise<void> }).countFixtureCopy(),
  } }));
  for (const [index, button] of [exportButton, packet.getByRole('button', { name: 'Copy email draft', exact: true }), packet.getByRole('button', { name: 'Preview manual complaint', exact: true }), packet.getByRole('button', { name: 'Preview printable report', exact: true })].entries()) {
    await openPacketWizardStep(packet, 'Export and record');
    if (index === 1) await packet.getByText('Other export formats', { exact: true }).click();
    await page.evaluate(() => {
      const target = window as typeof window & { heldDigest?: boolean; releaseDigest?: () => void };
      target.heldDigest = false;
      const original = SubtleCrypto.prototype.digest;
      SubtleCrypto.prototype.digest = async function (...args: Parameters<SubtleCrypto['digest']>) {
        SubtleCrypto.prototype.digest = original;
        target.heldDigest = true;
        await new Promise<void>((resolve) => { target.releaseDigest = resolve; });
        return original.apply(this, args);
      };
    });
    try {
      await button.click();
      await expect.poll(() => page.evaluate(() => (window as typeof window & { heldDigest?: boolean }).heldDigest)).toBe(true);
      await openPacketWizardStep(packet, 'Prepare');
      await packet.getByRole('combobox', { name: 'Case action for this packet', exact: true }).selectOption(index % 2 === 0 ? 'action-b' : 'action-a');
    } finally {
      await page.evaluate(() => (window as typeof window & { releaseDigest?: () => void }).releaseDigest?.());
    }
    await expect(exportButton).toBeHidden();
    await expect(caseWorkspaceActionStatus(page)).toContainText('Nothing was downloaded or copied');
    await openPacketWizardStep(packet, 'Export and record');
    if (index === 1) await packet.getByText('Other export formats', { exact: true }).click();
    await expect(button).toBeEnabled();
    expect(downloads).toBe(0);
    expect(copies).toBe(0);
    await expect(packet.getByRole('textbox', { name: /^Exact manual complaint/ })).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: record.domain, exact: true })).toHaveCount(0);
  }
  await openPacketWizardStep(packet, 'Export and record');
  await expect(packet.getByRole('button', { name: 'Continue to record delivery' })).toHaveCount(0);
  await openPacketWizardStep(packet, 'Prepare');
  await packet.getByRole('combobox', { name: 'Case action for this packet', exact: true }).selectOption('action-b');
  await openPacketWizardStep(packet, 'Export and record');
  const downloadPromise = page.waitForEvent('download');
  await exportButton.click();
  const downloaded = await downloadPromise;
  const exported = JSON.parse(await readFile(requiredValue(await downloaded.path(), 'Packet download is missing.'), 'utf8'));
  expect(exported.escalationHistory).toEqual([expect.objectContaining({ actionId: 'action-b' })]);
  await openPacketWizardStep(packet, 'Prepare');
  await packet.getByRole('combobox', { name: 'Case action for this packet', exact: true }).selectOption('action-a');
  await openPacketWizardStep(packet, 'Export and record');
  await packet.getByRole('button', { name: 'Continue to record delivery' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('changed after export');
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(stored.records[0]!.value.actions.map((action) => action.reference)).toEqual([null, null]);
});

test('rapid repeated note submission persists one note and is shown in the record', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'noted.invalid');
  await openCaseSection(page, 'History');

  await page.locator('[data-case-detail] .note-edit textarea').fill('This domain looks suspicious.');
  await page.locator('[data-case-detail] .note-edit').evaluate((form) => {
    (form as HTMLFormElement).requestSubmit();
    (form as HTMLFormElement).requestSubmit();
  });

  await expect(page.locator('.notes p').first()).toHaveText('This domain looks suspicious.');
  await expect(page.locator('.notes p')).toHaveCount(1);
  expect((await readBrowserLocalCollection(page, 'cases')).records[0]!.value.notes).toHaveLength(1);

  await page.reload();
  await openConsoleView(page, 'cases');
  await openCaseSection(page, 'History');
  await expect(page.getByRole('heading', { name: 'noted.invalid', exact: true })).toBeVisible();
  await expect(page.locator('.notes p').first()).toHaveText('This domain looks suspicious.');
});

test('a Case response save preserves unrelated analyst drafts and keyboard focus', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'draft-retention.invalid');

  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const packet = workspace.locator('details', { hasText: 'Prepare a reviewed abuse evidence packet' });
  await packet.getByText('Prepare a reviewed abuse evidence packet', { exact: true }).click();
  await packet.getByLabel('Abuse category').fill('Fixture abuse review');
  await packet.getByLabel('Affected party').fill('Fixture affected party');
  await packet.getByLabel('Exact abusive HTTP(S) URLs').fill('https://draft-retention.invalid/review');
  await packet.getByLabel('Observed harm').fill('A bounded draft that must survive an unrelated Case mutation.');

  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  await openCaseSection(page, 'Evidence');
  await pin.getByText('Pin an observed fact', { exact: true }).click();
  await pin.getByLabel('Label').fill('Draft-retention pin');
  await pin.getByLabel('Source').fill('Fixture evidence');
  await pin.getByLabel('Fact').fill('A separately reviewed fixture fact.');
  const submit = pin.getByRole('button', { name: 'Pin evidence' });
  await submit.click();

  await expect(workspace).toContainText('Draft-retention pin');
  await expect(submit).toBeFocused();
  await openCaseSection(page, 'Response');
  await expect(packet.getByLabel('Abuse category')).toHaveValue('Fixture abuse review');
  await expect(packet.getByLabel('Affected party')).toHaveValue('Fixture affected party');
  await expect(packet.getByLabel('Exact abusive HTTP(S) URLs')).toHaveValue('https://draft-retention.invalid/review');
  await expect(packet.getByLabel('Observed harm')).toHaveValue('A bounded draft that must survive an unrelated Case mutation.');
});

test('Quick and Advanced Case Response presentations keep one record and focus the selected work', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCasesView(page);
  await createCase(page, 'quick-response.invalid');

  const workspace = await openCaseResponseWorkspace(page, '', 'quick');
  await openCaseSection(page, 'Summary');
  const start = workspace.getByRole('region', { name: 'Start this Case', exact: true });
  await start.getByRole('button', { name: 'Record an observation', exact: true }).click();
  const quickObservation = workspace.getByRole('region', { name: 'Case observations', exact: true });
  await expect(quickObservation.getByRole('button', { name: 'Pin evidence', exact: true })).toBeVisible();
  await workspace.getByRole('button', { name: 'All tools', exact: true }).click();
  await workspace.getByText('Pin an observed fact', { exact: true }).click();
  const observation = workspace.locator('details[id^="case-response-observation-"]').first();
  await expect(observation).toHaveAttribute('open', '');
  await expect(observation.getByText('Pin an observed fact', { exact: true })).toBeFocused();
  await expect(workspace.getByRole('button', { name: 'All tools', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await workspace.getByRole('button', { name: 'Essentials', exact: true }).click();
  await expect(quickObservation.getByRole('button', { name: 'Pin evidence', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('observation drafts survive presentation changes and another stage save', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'observation-draft.invalid');
  const workspace = await openCaseResponseWorkspace(page);
  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  const sighting = workspace.locator('details[id^="case-response-observation-sightings-"]');
  await pin.locator(':scope > summary').click();
  await sighting.locator(':scope > summary').click();
  await pin.getByLabel('Label').fill('Retained draft');
  await pin.getByLabel('Fact', { exact: true }).fill('An unfinished evidence selection.');
  await pin.getByLabel('Source', { exact: true }).fill('Draft source');
  await pin.getByLabel('Observed at', { exact: true }).fill('2026-08-20T10:00');
  await pin.getByLabel('Completeness').selectOption('partial');
  await pin.getByLabel(/Limitations/).fill('Draft limit');
  await sighting.getByLabel('Source', { exact: true }).fill('Retained sighting source');
  await sighting.getByLabel('Evidence category').selectOption('delegation');
  await sighting.getByLabel(/Limitations/).fill('Retained sighting limit');
  await workspace.getByRole('button', { name: 'Essentials', exact: true }).click();
  await expect(pin.getByLabel('Label')).toHaveValue('Retained draft');
  await openCaseSection(page, 'Response');
  await workspace.getByLabel('Recipient or owner', { exact: true }).fill('Fixture internal reviewer');
  await workspace.getByRole('button', { name: 'Create drafting action' }).click();
  await expect(workspace.getByRole('button', { name: 'Ready for review', exact: true })).toBeVisible();
  const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(saved.records[0]!.value.actions).toHaveLength(1);
  expect(saved.records[0]!.value.actions[0]!.state).toBe('drafting');
  await workspace.getByRole('button', { name: 'All tools', exact: true }).click();
  await openCaseSection(page, 'Evidence');
  await pin.locator(':scope > summary').click();
  await expect(sighting).toHaveAttribute('open', '');
  await expect(pin.getByLabel('Label')).toHaveValue('Retained draft');
  await expect(pin.getByLabel('Fact', { exact: true })).toHaveValue('An unfinished evidence selection.');
  await expect(pin.getByLabel('Source', { exact: true })).toHaveValue('Draft source');
  await expect(pin.getByLabel('Observed at', { exact: true })).toHaveValue('2026-08-20T10:00');
  await expect(pin.getByLabel('Completeness')).toHaveValue('partial');
  await expect(pin.getByLabel(/Limitations/)).toHaveValue('Draft limit');
  await expect(sighting.getByLabel('Source', { exact: true })).toHaveValue('Retained sighting source');
  await expect(sighting.getByLabel('Evidence category')).toHaveValue('delegation');
  await expect(sighting.getByLabel(/Limitations/)).toHaveValue('Retained sighting limit');
});

test('observation validation and a failed write preserve a draft for deliberate retry', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'observation-retry.invalid');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const workspace = await openCaseResponseWorkspace(page);
  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  await pin.locator(':scope > summary').click();
  await pin.getByLabel('Label').fill('Retry evidence');
  const submit = pin.getByRole('button', { name: 'Pin evidence' });
  await submit.click();
  expect(await pin.getByLabel('Fact', { exact: true }).evaluate((element) => (element as HTMLTextAreaElement).validity.valueMissing)).toBe(true);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).manifest.revision).toBe(before.manifest.revision);
  await pin.getByLabel('Fact', { exact: true }).fill('Evidence retained for retry.');
  await pin.getByLabel(/Limitations/).fill('One selected fact only.');
  await failNextBrowserLocalManifestWrite(page, 'cases');
  await submit.click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('out of storage space');
  await expect(pin.getByLabel('Label')).toHaveValue('Retry evidence');
  await expect(pin.getByLabel('Fact', { exact: true })).toHaveValue('Evidence retained for retry.');
  await expect(pin.getByLabel(/Limitations/)).toHaveValue('One selected fact only.');
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).manifest.revision).toBe(before.manifest.revision);
  await submit.click();
  await expect(pin.locator('ol.records > li')).toHaveCount(1);
  await expect(pin.getByLabel('Label')).toHaveValue('');
  await expect(pin.getByLabel('Fact', { exact: true })).toHaveValue('');
  await expect(submit).toBeFocused();
});

test('a committed sighting is not offered as a failed write when refreshing Cases fails', async ({ page }, testInfo) => {
  await openCasesView(page);
  await createCase(page, 'sighting-committed.invalid');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const workspace = await openCaseResponseWorkspace(page);
  const sighting = workspace.locator('details[id^="case-response-observation-sightings-"]');
  await sighting.locator(':scope > summary').click();
  await sighting.getByLabel('Source', { exact: true }).fill('Fixture observation');
  await sighting.getByLabel(/Limitations/).fill('Selected source only.');
  await sighting.getByText('Encounter and capture context (optional)', { exact: true }).click();
  await sighting.getByRole('combobox', { name: 'Encounter channel', exact: true }).selectOption('search_result');
  await sighting.getByRole('combobox', { name: 'Declared device class', exact: true }).selectOption('mobile');
  await sighting.getByLabel(/^Declared country code/u).fill('AU');
  await sighting.getByRole('combobox', { name: 'Was a reviewed path supplied?', exact: true }).selectOption('yes');
  expect(await sighting.getByLabel(/^Declared country code/u).evaluate(element => (element as HTMLInputElement).validity.valid)).toBe(true);
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await sighting.getByRole('button', { name: 'Record sighting' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('The change was saved, but cases could not be reread');
  await expect(sighting.getByLabel(/Limitations/)).toHaveValue('');
  await expect(sighting.locator('ol.records > li')).toHaveCount(1);
  const committed = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: before.manifest.revision + 1 });
  expect(committed.manifest.revision).toBe(before.manifest.revision + 1);
  expect(committed.records[0]!.value.sightings).toHaveLength(1);
  expect(committed.records[0]!.value.sightings[0]!.context).toMatchObject({ channel: 'search_result', deviceClass: 'mobile', declaredCountryCode: 'AU', reviewedPathSupplied: 'yes' });
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await sighting.locator('details.sighting-context').scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`sighting-context-${width}-${theme}.png`) });
      }
    }
  }
  await page.reload();
  await openConsoleView(page, 'cases');
  const restored = await openCaseResponseWorkspace(page);
  const restoredSighting = restored.locator('details[id^="case-response-observation-sightings-"]');
  await restoredSighting.locator(':scope > summary').click();
  await expect(restoredSighting.locator('ol.records > li')).toHaveCount(1);
  await expect(restoredSighting.locator('.sighting-context-facts')).toContainText('AU');
});

test('observation writes preserve another tab edit and coordinate rapid submissions', async ({ page, context }) => {
  await openCasesView(page);
  await createCase(page, 'observation-concurrent.invalid');
  const workspace = await openCaseResponseWorkspace(page);
  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  await pin.locator(':scope > summary').click();
  await pin.getByLabel('Label').fill('Concurrent evidence');
  await pin.getByLabel('Fact', { exact: true }).fill('One appended evidence pin.');
  const other = await context.newPage();
  try {
    await openCasesView(other);
    const heading = other.locator('.case-head', { hasText: 'observation-concurrent.invalid' });
    await heading.click();
    await openCaseSection(other, 'History');
    await other.locator('[data-case-detail] .note-edit textarea').fill('Note from the other tab.');
    await other.locator('[data-case-detail] .note-edit').evaluate((form) => (form as HTMLFormElement).requestSubmit());
    await expect(other.locator('.notes p')).toContainText(['Note from the other tab.']);
    await expect(pin.getByLabel('Label')).toHaveValue('Concurrent evidence');
    await pin.locator(':scope > form').evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
    await expect(pin.locator('ol.records > li')).toHaveCount(1);
    const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    expect(saved.records[0]!.value.evidencePins).toHaveLength(1);
    expect(saved.records[0]!.value.notes).toHaveLength(1);
    expect(saved.records[0]!.value.notes[0]!.body).toBe('Note from the other tab.');
  } finally { await other.close(); }
});

test('Case stage forms remain usable across supported layouts and both themes', async ({ page }, testInfo) => {
  test.slow();
  await openCasesView(page);
  await createCase(page, 'observation-layout.invalid');
  const workspace = await openCaseResponseWorkspace(page);
  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  const sighting = workspace.locator('details[id^="case-response-observation-sightings-"]');
  await pin.locator(':scope > summary').click();
  await sighting.locator(':scope > summary').click();
  await pin.getByLabel('Label').fill('A source-qualified observation');
  await pin.getByLabel('Fact', { exact: true }).fill('Evidence remains separately attributed and available for review.');
  await pin.getByRole('button', { name: 'Pin evidence' }).click();
  await expect(pin.locator('ol.records > li')).toHaveCount(1);
  await sighting.getByRole('button', { name: 'Record sighting' }).click();
  await expect(sighting.locator('.chronology')).toBeVisible();
  await expect(pin).toHaveAttribute('open', '');
  const stagePanels = [
    workspace.getByRole('region', { name: 'Case assessment', exact: true }),
    workspace.getByRole('region', { name: 'Case response actions', exact: true }),
    workspace.getByRole('region', { name: 'Case independent review and closure', exact: true }),
  ];
  for (const [index, stage] of stagePanels.entries()) {
    await openCaseSection(page, index === 0 ? 'Assessment' : 'Response');
    await stage.locator(':scope > details > summary').first().click();
  }
  await openCaseSection(page, 'Assessment');
  await stagePanels[0]!.getByLabel('Decision summary', { exact: true }).fill('A reviewed conclusion with a deliberately long descriptive title');
  await stagePanels[0]!.getByLabel('Rationale', { exact: true }).fill('The observation and its limitations remain readable at every supported width. '.repeat(6));
  await openCaseSection(page, 'Response');
  await stagePanels[1]!.getByLabel('Recipient or internal owner', { exact: true }).fill('Long fixture review-desk reference '.repeat(6));
  await stagePanels[2]!.getByLabel('Closure summary', { exact: true }).fill('Retained observations remain separate from provider claims. '.repeat(6));
  for (const theme of ['Light theme', 'Dark theme']) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: /Colour theme/ }).click();
    await page.getByRole('option', { name: theme }).click();
    for (const [width, height] of [[1280, 720], [1024, 768], [390, 844], [320, 700], [1920, 1080], [2560, 1440], [3840, 2160]]) {
      await page.setViewportSize({ width: width!, height: height! });
      await expectNoHorizontalOverflow(page);
      await openCaseSection(page, 'Evidence');
      const fact = pin.getByLabel('Fact', { exact: true });
      await fact.focus();
      await expect(fact).toBeFocused();
      await expect(fact).toBeVisible();
      await expect(sighting.getByLabel('Source', { exact: true })).toBeVisible();
      const geometry = await pin.evaluate((element) => {
        const panel = element.getBoundingClientRect();
        const controls = [...element.querySelectorAll('input, select, textarea, button')]
          .filter(control => control.getClientRects().length > 0);
        return controls.length > 0 && controls.every((control) => {
          const box = control.getBoundingClientRect();
          return box.width > 0 && box.left >= panel.left && box.right <= panel.right + 1;
        });
      });
      expect(geometry).toBe(true);
      expect(await pin.locator(':scope > summary').evaluate((element) => getComputedStyle(element).cursor)).toBe('pointer');
      await pin.scrollIntoViewIfNeeded();
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`observation-${theme.split(' ')[0]!.toLowerCase()}-${width}.png`), animations: 'disabled' }); }
      if (captureVisualEvidenceEnabled()) { await sighting.screenshot({ path: testInfo.outputPath(`sighting-${theme.split(' ')[0]!.toLowerCase()}-${width}.png`), animations: 'disabled' }); }
      for (const [index, stage] of stagePanels.entries()) {
        await openCaseSection(page, index === 0 ? 'Assessment' : 'Response');
        const bounds = await stage.evaluate((element) => {
          const panel = element.getBoundingClientRect();
          const controls = [...element.querySelectorAll('input, select, textarea, button')]
            .filter((control) => control.getClientRects().length > 0);
          return {
            count: controls.length,
            tapReady: controls.every((control) =>
              control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)
                || control.getBoundingClientRect().height >= 44),
            fits: controls.every((control) => {
              const box = control.getBoundingClientRect();
              return box.width > 0 && box.left >= panel.left && box.right <= panel.right + 1;
            }),
          };
        });
        expect(bounds.count).toBeGreaterThan(0);
        expect(bounds.fits).toBe(true);
        expect(bounds.tapReady).toBe(true);
        const field = stage.getByRole('textbox').first();
        await field.focus();
        await expect(field).toBeFocused();
        await expect(field).toBeVisible();
        expect(await stage.locator(':scope > details > summary').first().evaluate((element) => getComputedStyle(element).cursor)).toBe('pointer');
        if (captureVisualEvidenceEnabled()) { await stage.screenshot({ path: testInfo.outputPath(`case-stage-${index}-${theme.split(' ')[0]!.toLowerCase()}-${width}.png`), animations: 'disabled' }); }
      }
    }
  }
});

test('Case mutation focus recovery respects deliberate movement and restores a displaced branch control', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'focus-recovery.invalid');

  const workspace = await openCaseResponseWorkspace(page);
  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  await openCaseSection(page, 'Evidence');
  await pin.getByText('Pin an observed fact', { exact: true }).click();
  await pin.getByLabel('Label').fill('Focus fixture pin');
  await pin.getByLabel('Source').fill('Fixture evidence');
  await pin.getByLabel('Fact').fill('A bounded fact used to exercise focus recovery.');
  const pinSubmit = pin.getByRole('button', { name: 'Pin evidence' });

  await holdBrowserLocalReads(page, 750);
  await pinSubmit.click();
  const caseSearch = page.getByRole('navigation', { name: 'Case sections' }).getByRole('link', { name: 'History', exact: true });
  await caseSearch.focus();
  await expect(workspace).toContainText('Focus fixture pin');
  await expect(caseSearch).toBeFocused();

  await openCaseSection(page, 'Assessment');
  const branch = workspace.locator('details', { hasText: 'Group evidence and decisions into investigation branches' });
  await branch.getByText('Group evidence and decisions into investigation branches', { exact: true }).click();
  await branch.getByLabel('Branch name').fill('Focus recovery branch');
  await branch.getByRole('checkbox', { name: 'Focus fixture pin' }).check();
  const branchSubmit = branch.getByRole('button', { name: 'Create branch' });
  await holdBrowserLocalReads(page, 750);
  await branchSubmit.click();
  await expect(branch).toContainText('Focus recovery branch');
  await expect(branch.getByLabel('Branch name')).toBeFocused();

  const assertions = workspace.locator('details', { hasText: 'Structure facts, hypotheses, unknowns, and next steps' });
  await assertions.getByText('Structure facts, hypotheses, unknowns, and next steps', { exact: true }).click();
  await assertions.getByLabel('Statement').fill('Focus fallback assertion');
  await assertions.getByRole('button', { name: 'Record assertion' }).click();
  const assertionItem = assertions.locator('ol.records > li', { hasText: 'Focus fallback assertion' });
  await expect(assertionItem).toBeVisible();
  const resolveAssertion = assertionItem.getByRole('button', { name: 'Mark resolved' });
  await holdBrowserLocalReads(page, 750);
  await resolveAssertion.click();
  await expect(assertionItem).toContainText('resolved');
  await expect(resolveAssertion).toHaveCount(0);
  await expect(assertionItem).toBeFocused();
});

test('a committed note remains singular when its immediate reread fails', async ({ page }) => {
  await openSeededTimelineCase(page, 'note-committed.invalid', [
    caseRecord({ id: 'case-note-neighbour', domain: 'note-neighbour.invalid' }),
    caseRecord({ id: 'case-note-committed', domain: 'note-committed.invalid' }),
  ]);
  await openCaseSection(page, 'History');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });

  const note = page.locator('[data-case-detail] .note-edit');
  await note.getByLabel('Add note').fill('One committed fixture note.');
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await note.getByRole('button', { name: 'Add note' }).click();

  await expect(caseWorkspaceActionStatus(page)).toContainText('The change was saved, but cases could not be reread');
  await expect(note.getByLabel('Add note')).toHaveValue('');
  await expectNeighbourRetained(page, 'note-neighbour.invalid');
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 2,
    minimumRevision: before.manifest.revision + 1,
  });
  const stored = requiredValue(
    committed.records.find((item) => item.value.domain === 'note-committed.invalid'),
    'The post-write note Case is missing.',
  ).value;
  expect(stored.notes).toHaveLength(1);
  expect(stored.notes[0]?.body).toBe('One committed fixture note.');

  await page.reload();
  await openConsoleView(page, 'cases');
  await expect(page.getByRole('heading', { name: 'note-committed.invalid', exact: true })).toBeVisible();
  const reloaded = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(requiredValue(
    reloaded.records.find((item) => item.value.domain === 'note-committed.invalid'),
    'The reloaded note Case is missing.',
  ).value.notes).toHaveLength(1);
});

test('committed Case status, tags and deletion reconcile when immediate rereads fail', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'reconcile-neighbour.invalid');
  await createCase(page, 'reconcile-target.invalid');
  await openCaseMetadata(page);
  const openCaseRecord = page.locator('[data-case-detail]');
  const status = openCaseRecord.getByRole('combobox', { name: /^Status/u });

  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await status.selectOption('reviewing');
  await expect(caseWorkspaceActionStatus(page).filter({
    hasText: 'Set reconcile-target.invalid to Reviewing. The change was saved, but cases could not be reread',
  })).toBeVisible();
  await expect(status).toHaveValue('reviewing');
  await expectNeighbourRetained(page, 'reconcile-neighbour.invalid');
  await openCaseMetadata(page);
  let committed = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(requiredValue(
    committed.records.find((item) => item.value.domain === 'reconcile-target.invalid'),
    'The reconciled status Case is missing.',
  ).value.status).toBe('reviewing');

  await page.getByLabel('Tags').fill('reviewed, retained');
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await page.getByRole('button', { name: 'Save tags' }).click();
  await expect(caseWorkspaceActionStatus(page).filter({
    hasText: 'Updated tags for reconcile-target.invalid. The change was saved, but cases could not be reread',
  })).toBeVisible();
  await expect(page.getByLabel('Tags')).toHaveValue('reviewed, retained');
  await expect(page.getByRole('textbox', { name: /^Additional tags/ })).toHaveValue('reviewed, retained');
  committed = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(requiredValue(
    committed.records.find((item) => item.value.domain === 'reconcile-target.invalid'),
    'The reconciled tag Case is missing.',
  ).value.tags).toEqual(['reviewed', 'retained']);

  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByText('Manage Case', { exact: true }).click();
  await page.getByRole('button', { name: 'Delete case' }).click();
  await expect(caseWorkspaceActionStatus(page).filter({
    hasText: 'Deleted the case for reconcile-target.invalid. The change was saved, but cases could not be reread',
  })).toBeVisible();
  await expect(page.locator('.case-head', { hasText: 'reconcile-target.invalid' })).toHaveCount(0);
  await expect(page).toHaveURL('/cases');
  await expect(page.locator('.case-head', { hasText: 'reconcile-neighbour.invalid' })).toBeVisible();
  committed = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(committed.records.map((item) => item.value.domain)).toEqual(['reconcile-neighbour.invalid']);
});

test('rapid repeated action submission persists one drafting action', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'action-single.invalid');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const details = (await openCaseResponseWorkspace(page, '', 'advanced', 'Response')).locator('details', { hasText: 'Track append-only response actions' });
  await details.getByText('Track append-only response actions', { exact: true }).click();
  await details.getByLabel('Recipient or internal owner').fill('Fixture review owner');
  await details.getByLabel('Contact source').fill('Fixture source');
  await details.locator('form').evaluate((form) => {
    (form as HTMLFormElement).requestSubmit();
    (form as HTMLFormElement).requestSubmit();
  });

  await expect(details).toContainText('internal review · drafting');
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: before.manifest.revision + 1,
  });
  const stored = requiredValue(committed.records[0], 'The rapid action Case is missing.').value;
  expect(stored.actions).toHaveLength(1);
  expect(stored.actions[0]).toMatchObject({ recipient: 'Fixture review owner', contactSource: 'Fixture source' });
  expect(committed.manifest.revision).toBe(before.manifest.revision + 1);
});

test('rapid repeated branch submission persists one investigation branch', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'branch-single.invalid');
  await addFixtureCasePin(page, 'Single branch pin');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Assessment');
  await expect(workspace.locator('.branches li')).toHaveCount(0);
  const details = workspace.locator('details', { hasText: 'Group evidence and decisions into investigation branches' });
  await details.getByText('Group evidence and decisions into investigation branches', { exact: true }).click();
  await details.getByLabel('Branch name').fill('Single branch');
  await details.getByRole('checkbox', { name: 'Single branch pin' }).check();
  await details.locator('form').evaluate((form) => {
    (form as HTMLFormElement).requestSubmit();
    (form as HTMLFormElement).requestSubmit();
  });

  await expect(details.locator('.branches li')).toHaveCount(1);
  await expect(details.locator('.branches li')).toContainText('Single branch');
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: before.manifest.revision + 1,
  });
  const stored = requiredValue(committed.records[0], 'The rapid branch Case is missing.').value;
  expect(stored.branches ?? []).toHaveLength(1);
  expect(stored.branches?.[0]).toMatchObject({ name: 'Single branch', state: 'active' });
  expect(committed.manifest.revision).toBe(before.manifest.revision + 1);
});

test('keeps a drafting action form when the Case update fails before commit', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'action-draft.invalid');

  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const action = workspace.locator('details', { hasText: 'Track append-only response actions' });
  await action.getByText('Track append-only response actions', { exact: true }).click();
  await action.getByLabel('Action type').selectOption('registrar_report');
  await action.getByLabel('Recipient or internal owner').fill('Fixture review desk');
  await action.getByLabel('Contact source').fill('Fixture registry role');
  await action.getByLabel('Due at').fill('2026-08-18T10:00');
  await action.getByLabel('Follow-up at').fill('2026-08-19T11:30');
  await action.getByLabel(/Contact limitations/).fill('Fixture contact route; no delivery attempted');

  await failNextBrowserLocalManifestWrite(page, 'cases');
  await action.getByRole('button', { name: 'Create drafting action' }).click();

  await expect(caseWorkspaceActionStatus(page)).toContainText('out of storage space');
  await expect(action.getByLabel('Action type')).toHaveValue('registrar_report');
  await expect(action.getByLabel('Recipient or internal owner')).toHaveValue('Fixture review desk');
  await expect(action.getByLabel('Contact source')).toHaveValue('Fixture registry role');
  await expect(action.getByLabel('Due at')).toHaveValue('2026-08-18T10:00');
  await expect(action.getByLabel('Follow-up at')).toHaveValue('2026-08-19T11:30');
  await expect(action.getByLabel(/Contact limitations/)).toHaveValue('Fixture contact route; no delivery attempted');

  const unchanged = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(unchanged.manifest.revision).toBe(before.manifest.revision);
  expect(requiredValue(unchanged.records[0], 'The action-draft Case is missing.').value.actions).toEqual([]);

  await action.getByRole('button', { name: 'Create drafting action' }).click();
  await expect(workspace).toContainText('registrar report · drafting');
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: before.manifest.revision + 1,
  });
  expect(requiredValue(committed.records[0], 'The committed action Case is missing.').value.actions).toHaveLength(1);
});

test('shows the complete committed Case snapshot when the immediate action reread fails', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'action-neighbour.invalid');
  await createCase(page, 'action-committed.invalid');

  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const action = workspace.locator('details', { hasText: 'Track append-only response actions' });
  await action.getByText('Track append-only response actions', { exact: true }).click();
  await action.getByLabel('Action type').selectOption('registry_report');
  await action.getByLabel('Recipient or internal owner').fill('Fixture registry desk');
  await action.getByLabel('Contact source').fill('Fixture registry evidence');

  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await action.getByRole('button', { name: 'Create drafting action' }).click();

  await expect(caseWorkspaceActionStatus(page).filter({ hasText: 'The change was saved, but cases could not be reread' })).toContainText('complete committed case snapshot');
  await expect(workspace).toContainText('registry report · drafting');
  await expectNeighbourRetained(page, 'action-neighbour.invalid');
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: before.manifest.revision + 1,
  });
  expect(committed.records).toHaveLength(2);
  const stored = requiredValue(
    committed.records.find((item) => item.value.domain === 'action-committed.invalid'),
    'The post-write action Case is missing.',
  ).value;
  expect(stored.actions).toHaveLength(1);
  expect(stored.actions[0]).toMatchObject({
    type: 'registry_report',
    recipient: 'Fixture registry desk',
    contactSource: 'Fixture registry evidence',
  });
});

test('keeps an investigation-branch draft when the Case update fails before commit', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'branch-draft.invalid');
  await addFixtureCasePin(page, 'Branch fixture pin');

  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Assessment');
  const branch = workspace.locator('details', { hasText: 'Group evidence and decisions into investigation branches' });
  await branch.getByText('Group evidence and decisions into investigation branches', { exact: true }).click();
  await branch.getByLabel('Branch name').fill('Draft branch');
  await branch.getByRole('checkbox', { name: 'Branch fixture pin' }).check();

  await failNextBrowserLocalManifestWrite(page, 'cases');
  await branch.getByRole('button', { name: 'Create branch' }).click();

  await expect(caseWorkspaceActionStatus(page)).toContainText('out of storage space');
  await expect(branch.getByLabel('Branch name')).toHaveValue('Draft branch');
  await expect(branch.getByRole('checkbox', { name: 'Branch fixture pin' })).toBeChecked();
  const unchanged = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(unchanged.manifest.revision).toBe(before.manifest.revision);
  expect(requiredValue(unchanged.records[0], 'The branch-draft Case is missing.').value.branches).toEqual([]);

  await branch.getByRole('button', { name: 'Create branch' }).click();
  await expect(workspace).toContainText('Draft branch');
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: before.manifest.revision + 1,
  });
  expect(requiredValue(committed.records[0], 'The committed branch Case is missing.').value.branches).toHaveLength(1);
});

test('shows the complete committed Case snapshot when an investigation-branch reread fails', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'branch-neighbour.invalid');
  await createCase(page, 'branch-committed.invalid');
  await addFixtureCasePin(page, 'Committed branch pin');

  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Assessment');
  const branch = workspace.locator('details', { hasText: 'Group evidence and decisions into investigation branches' });
  await branch.getByText('Group evidence and decisions into investigation branches', { exact: true }).click();
  await branch.getByLabel('Branch name').fill('Committed branch');
  await branch.getByRole('checkbox', { name: 'Committed branch pin' }).check();

  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await branch.getByRole('button', { name: 'Create branch' }).click();

  await expect(caseWorkspaceActionStatus(page).filter({ hasText: 'The change was saved, but cases could not be reread' })).toContainText('complete committed case snapshot');
  await expect(workspace).toContainText('Committed branch');
  await expectNeighbourRetained(page, 'branch-neighbour.invalid');
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 2,
    minimumRevision: before.manifest.revision + 1,
  });
  expect(committed.records).toHaveLength(2);
  const stored = requiredValue(
    committed.records.find((item) => item.value.domain === 'branch-committed.invalid'),
    'The post-write branch Case is missing.',
  ).value;
  expect(stored.branches ?? []).toHaveLength(1);
  expect(stored.branches?.[0]).toMatchObject({ name: 'Committed branch', state: 'active' });
});

test('append-only response review, exact authorisation, independent verification, and closure persist locally', {
  tag: ['@analyst-journey', '@journey-reviewed-response-decision'],
}, async ({ page }) => {
  test.slow();
  await openCasesView(page);
  await createCase(page, 'response.invalid');
  await openCaseMetadata(page);
  const caseMetadata = page.locator('.metadata-fields > .field-grid');
  await caseMetadata.getByLabel('Disposition').selectOption('confirmed_abuse');
  await caseMetadata.getByLabel('Review reason').selectOption('confirmed_credential_abuse');

  const workspace = await openCaseResponseWorkspace(page);
  const pin = workspace.locator('details', { hasText: 'Pin an observed fact' });
  await openCaseSection(page, 'Evidence');
  await pin.getByText('Pin an observed fact', { exact: true }).click();
  await pin.getByLabel('Label').fill('Observed credential form');
  await pin.getByLabel('Source').fill('Lookup evidence');
  await pin.getByLabel('Observed at').fill('2026-07-28T10:00');
  await pin.getByLabel('Fact').fill('A password field was observed in the captured static page.');
  await pin.getByLabel(/Limitations/).fill('Static page evidence only');
  await pin.getByRole('button', { name: 'Pin evidence' }).click();
  await expect(workspace).toContainText('Observed credential form');

  await openCaseSection(page, 'Assessment');
  const decision = workspace.locator('details', { hasText: 'Record an analyst decision' });
  await decision.getByText('Record an analyst decision', { exact: true }).click();
  await decision.getByLabel('Decision summary').fill('Escalate for reviewed reporting');
  await decision.getByLabel('Rationale').fill('The observed page and exact URL require human review.');
  await decision.getByRole('checkbox', { name: 'Observed credential form' }).check();
  await decision.getByRole('button', { name: 'Record decision' }).click();
  await expect(workspace).toContainText('Escalate for reviewed reporting');

  await workspace.getByRole('button', { name: 'Essentials', exact: true }).click();
  const nextRequirement = page.getByRole('status', { name: 'Next unanswered question' });
  await openCaseSection(page, 'Summary');
  await expect(nextRequirement).toHaveAttribute('data-status', 'not_started');
  await expect(nextRequirement).toContainText('Who needs to act, and by when?');
  await expect(nextRequirement.getByRole('button', { name: 'Open response decision', exact: true })).toBeVisible();
  await openCaseSection(page, 'Response');
  await workspace.getByRole('button', { name: 'All tools', exact: true }).click();

  const action = workspace.locator('details', { hasText: 'Track append-only response actions' });
  await action.getByText('Track append-only response actions', { exact: true }).click();
  await action.getByLabel('Action type').selectOption('registrar_report');
  await action.getByLabel('Recipient or internal owner').fill('Registrar abuse desk');
  await action.getByLabel('Contact source').fill('RDAP entity role');
  await action.getByRole('button', { name: 'Create drafting action' }).click();
  await expect(workspace).toContainText('registrar report · drafting');

  await openCaseSection(page, 'Assessment');
  const branch = workspace.locator('details', { hasText: 'Group evidence and decisions into investigation branches' });
  await branch.getByText('Group evidence and decisions into investigation branches', { exact: true }).click();
  await branch.getByLabel('Branch name').fill('Registrar response path');
  await branch.getByRole('checkbox', { name: 'Observed credential form' }).check();
  await branch.getByRole('checkbox', { name: /registrar report.*Registrar abuse desk/iu }).check();
  await branch.getByRole('button', { name: 'Create branch' }).click();
  await expect(branch).toContainText('Registrar response path');
  await expect(branch).toContainText('1 pin · 0 checkpoints · 0 assertions · 1 action');

  await openCaseSection(page, 'Response');
  await action.getByRole('button', { name: 'Review or append event' }).click();
  for (const state of ['ready_for_review', 'reviewed', 'authorised'] as const) {
    await action.getByLabel('Next state').selectOption(state);
    await action.getByRole('button', { name: 'Append transition' }).click();
    await expect(action).toContainText(`Current projection: ${state.replaceAll('_', ' ')}`);
  }
  await expect(action.locator('.transition-timeline > li')).toHaveCount(4);

  await openCaseSection(page, 'Response');
  const packet = workspace.locator('details', { hasText: 'Prepare a reviewed abuse evidence packet' });
  await packet.getByText('Prepare a reviewed abuse evidence packet', { exact: true }).click();
  await expect(packet.getByLabel('Audience profile')).toHaveValue('internal_soc');
  await expect(packet).toContainText('Internal security operations or incident-response team');
  await packet.getByLabel('Audience profile').selectOption('registrar');
  await expect(packet).toContainText('Domain registrar abuse or compliance team');
  await expect(packet).toContainText('Raw WHOIS or RDAP payloads');
  await packet.getByLabel('Abuse category').fill('Credential phishing');
  await packet.getByLabel('Affected party').fill('Example service');
  await packet.getByLabel('Observed at').fill('2026-07-28T10:00');
  await packet.getByLabel(/Exact abusive HTTP/).fill('https://response.invalid/sign-in');
  await packet.getByLabel('Observed harm').fill('The page solicited account credentials using the affected party name.');
  await packet.getByLabel('Case action for this packet').selectOption({ index: 1 });
  await expect(packet).toContainText('Registrar abuse desk');
  await expect(packet).toContainText('RDAP entity role');
  await packet.getByRole('checkbox', { name: /Observed credential form/ }).check();
  await openPacketWizardStep(packet, 'Review');
  await expect(packet).toContainText('review cautions');
  const infrastructure = packet.locator('.readiness-editor section', { hasText: 'Infrastructure responsibility' });
  await infrastructure.getByLabel('State').selectOption('complete');
  await infrastructure.getByLabel('Detail').fill('The selected registration evidence supports this bounded registrar route.');
  const authority = packet.locator('.readiness-editor section', { hasText: 'Analyst authority' });
  await authority.getByLabel('State').selectOption('complete');
  await authority.getByLabel('Detail').fill('The analyst confirmed authority for this exact recipient and scope.');
  const contradictionReview = packet.locator('.readiness-editor section', { hasText: 'Contradiction review' });
  await contradictionReview.getByLabel('State').selectOption('complete');
  await contradictionReview.getByLabel('Detail').fill('The exact selected inputs were reviewed for contradictions.');
  const sourceLimitations = packet.locator('.readiness-editor section', { hasText: 'Source limitations review' });
  await sourceLimitations.getByLabel('State').selectOption('partial');
  await sourceLimitations.getByLabel('Detail').fill('Known static-capture limitations remain explicit.');
  await sourceLimitations.getByLabel('Limitations').fill('No delivery or provider monitoring check was performed.');
  await expect(packet.locator('.readiness-matrix tbody tr')).toHaveCount(10);
  await expect(packet).toContainText('Profile-specific readiness matrix');
  await packet.getByLabel('Label', { exact: true }).last().fill('Reviewed static capture metadata');
  await packet.getByLabel('Captured at').fill('2026-07-28T10:00');
  await packet.getByLabel('SHA-256 digest').fill('a'.repeat(64));
  await packet.getByLabel('Byte length').fill('1024');
  await expect(packet).toContainText('review cautions');

  await packet.getByRole('button', { name: 'Review and bind exact inputs' }).click();
  await expect(packet).toContainText('draft · authorisation incomplete');
  await openPacketWizardStep(packet, 'Prepare');
  await packet.getByLabel('Observed harm').fill('The page solicited account credentials using the affected party name and logo.');
  await openPacketWizardStep(packet, 'Review');
  await expect(packet).toContainText('Material inputs changed after review');
  await packet.getByRole('button', { name: 'Review and bind exact inputs' }).click();
  for (const confirmation of [
    'I reviewed the exact selected evidence.',
    'I reviewed the recipient and scope.',
    'I reviewed privacy and redactions.',
    'I confirm analyst authority for this scope.',
    'I reviewed evidence freshness and retained cautions.',
  ]) await packet.getByRole('checkbox', { name: confirmation }).check();
  await expect(packet.getByLabel('Confirmation time')).toBeEnabled();
  await packet.getByRole('button', { name: 'Authorise exact bound inputs' }).click();
  await openPacketWizardStep(packet, 'Review');
  await expect(packet.getByLabel('Confirmation time')).not.toHaveValue('');
  await openPacketWizardStep(packet, 'Export and record');
  await expect(packet).toContainText('The current exact inputs are authorised for deliberate local export.');

  const downloadPromise = page.waitForEvent('download');
  await packet.getByRole('button', { name: 'Export JSON draft or authorised packet' }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const exported = JSON.parse(await readFile(downloadPath!, 'utf8'));
  expect(exported).toMatchObject({
    schema: 'whoisleuth.case-response-packet',
    reviewRequired: true,
    submissionPerformed: false,
    schemaVersion: CASE_RESPONSE_PACKET_VERSION,
    profile: {
      id: 'registrar',
      audience: 'Domain registrar abuse or compliance team',
    },
    incident: {
      category: 'Credential phishing',
      affectedParty: 'Example service',
      abusiveUrls: ['https://response.invalid/sign-in'],
    },
    provenance: { evidencePinCount: 1, decisionCount: 1 },
    escalationHistory: [{
      type: 'registrar_report',
      recipient: 'Registrar abuse desk',
      state: 'authorised',
      providerOutcome: null,
    }],
    readiness: { profileId: 'registrar' },
    artefactReferences: [{ label: 'Reviewed static capture metadata', byteLength: 1024 }],
    authorisation: { status: 'authorised', digestMatches: true, missingConfirmations: [] },
    responseLifecycle: {
      latestProviderOutcome: null,
      latestObservedEffect: null,
      latestObservedChangeAt: null,
    },
    preflight: {
      status: 'review_cautions',
      canExport: true,
      actionSummary: {
        total: 1,
        active: 1,
      },
    },
    integrity: {
      algorithm: 'SHA-256',
      canonicalization: 'sorted-json-v2',
      scope: 'packet excluding integrity',
    },
  });
  expect(exported.escalationHistory[0].transitions).toHaveLength(4);
  expect(exported.readiness.rows).toHaveLength(10);
  expect(exported.integrity.digestSha256).toMatch(/^[a-f0-9]{64}$/u);
  await expect(caseWorkspaceActionStatus(page)).toContainText('Nothing was submitted');
  await packet.getByRole('button', { name: 'Continue to record delivery' }).click();
  const quickResponse = workspace.locator('.quick-workspace');
  await expect(quickResponse.getByLabel('Delivery reference')).toHaveValue(`response-packet-sha256:${exported.integrity.digestSha256}`);
  await expect(caseWorkspaceActionStatus(page)).toContainText('Prepared the delivery record');
  await quickResponse.getByRole('button', { name: 'Mark sent' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Mark sent recorded');

  await workspace.getByRole('button', { name: 'All tools', exact: true }).click();
  await action.getByText('Track append-only response actions', { exact: true }).click();
  await openCaseSection(page, 'Response');
  await action.getByRole('button', { name: 'Review or append event' }).click();
  await action.getByLabel('Event source').selectOption('provider');
  await action.getByLabel('Next state').selectOption('acknowledged');
  await action.getByLabel('Bounded reference').fill('CASE-EXAMPLE-101');
  await action.getByLabel('Typed provider outcome').selectOption('accepted_for_review');
  await action.getByLabel('Provider outcome detail').fill('The provider acknowledged the bounded report for review.');
  await action.getByLabel('Event limitations').fill('Acknowledgement is not independent remediation evidence.');
  await action.getByRole('button', { name: 'Append transition' }).click();
  await expect(action).toContainText('registrar report · acknowledged');
  await expect(action).toContainText('Latest typed provider outcome: accepted for review');
  await expect(action.locator('.transition-timeline > li')).toHaveCount(6);

  await openCaseSection(page, 'Response');
  const remediation = workspace.locator('details', { hasText: 'Review independent observations and record closure' });
  await remediation.getByText('Review independent observations and record closure', { exact: true }).click();
  await expect(remediation).toContainText('accepted for review');
  await expect(remediation).toContainText('Withheld — missing');
  await remediation.getByLabel('Observed effect').selectOption('changed');
  await remediation.getByLabel('Separately attributed source').fill('Independent fixture review');
  await remediation.getByLabel('Completeness').selectOption('complete');
  await remediation.getByLabel('Evidence pin').selectOption({ index: 1 });
  await remediation.getByRole('checkbox', { name: 'Use selected source details', exact: true }).uncheck();
  await expect(remediation.getByLabel('Separately attributed source')).toHaveValue('Independent fixture review');
  await remediation.getByLabel('Limitations').first().fill('The independent check covers only the retained exact URL.');
  await remediation.getByRole('button', { name: 'Record independent review' }).click();
  await expect(remediation.getByRole('list', { name: 'Independent observed-effect reviews' })).toContainText('changed');
  await expect(remediation).not.toContainText('Withheld — no independent changed review');
  await remediation.getByLabel('Closure reason').selectOption('infrastructure_changed');
  await remediation.getByLabel('Independent review').selectOption({ index: 1 });
  await remediation.getByLabel('Provider action').selectOption({ index: 1 });
  await remediation.getByLabel('Closure summary').fill('Independent review recorded a bounded infrastructure change.');
  await remediation.getByLabel('Closure limitations').fill('Closure is not a safety or provider-performance conclusion.');
  await remediation.getByRole('button', { name: 'Close case with reason' }).click();
  await expect(remediation.getByRole('list', { name: 'Deliberate case closures' })).toContainText('infrastructure changed');

  const persisted = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const stored = requiredValue(persisted.records.find((item) => item.value.domain === 'response.invalid'), 'The response-lifecycle Case is missing.').value;
  const storedAction = requiredValue(stored.actions[0], 'The response action is missing.');
  expect(stored.status).toBe('resolved');
  expect(storedAction).toMatchObject({ state: 'acknowledged', providerOutcome: 'accepted_for_review', reference: 'CASE-EXAMPLE-101' });
  expect(storedAction.history).toHaveLength(6);
  expect(stored.observedEffects.reviews).toHaveLength(1);
  expect(stored.observedEffects.reviews[0]).toMatchObject({ state: 'changed', source: 'Independent fixture review' });
  expect(stored.closures.records).toHaveLength(1);
  expect(stored.closures.records[0]).toMatchObject({ reason: 'infrastructure_changed' });

  await page.reload();
  await openConsoleView(page, 'cases');
  await expect(page.getByRole('heading', { name: 'response.invalid', exact: true })).toBeVisible();
  const restoredWorkspace=await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Summary');
  await expect(restoredWorkspace.getByRole('group', { name: 'Retained Case records' })).toContainText('1 pin');
  await openCaseSection(page, 'Assessment');
  await branch.getByText('Group evidence and decisions into investigation branches', { exact: true }).click();
  await expect(branch.getByText('Registrar response path', { exact: true })).toBeVisible();
  await openCaseSection(page, 'Response');
  await action.getByText('Track append-only response actions', { exact: true }).click();
  await expect(action.getByText('registrar report · acknowledged', { exact: true })).toBeVisible();
});
