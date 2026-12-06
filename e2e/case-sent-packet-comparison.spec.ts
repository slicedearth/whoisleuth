import { expect, test, isLookupEndpointUrl } from './fixtures';
import type { Page } from '@playwright/test';
import { openSeededTimelineCase, openCaseResponseWorkspace } from './case-test-fixtures';
import { openPacketWizardStep } from './case-response-fixtures';
import { openCasePacket } from './console-navigation';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { correctionFixture } from '../test/case-delivery-correction-fixture.mts';
import { caseDeliveryKey } from '../packages/cases/case-delivery-comparison.mts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { encodeInvestigationPackageEntries, investigationPackageEntryPath, prepareInvestigationPackageEntries } from '../packages/investigation/investigation-package.mts';
import { encryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { REGISTRY_AUTHORITY_EDITIONS } from '../packages/investigation/registry-authority-edition.mts';

async function clearTabReferences(page: Page) {
  const tray = page.getByText('Tab references', { exact: true });
  if (await tray.locator('..').getAttribute('open') === null) await tray.click();
  await page.locator('summary').filter({ hasText: /^Navigation trail ·/u }).click();
  await page.getByRole('button', { name: 'Clear all tab references, visits and favourites', exact: true }).click();
}

async function addLookupFavourite(page: Page) {
  const summary = page.locator('#console-navigation').getByText('Favourites in this tab', { exact: true });
  if (await summary.locator('..').getAttribute('open') === null) await summary.click();
  const favourites = page.getByRole('region', { name: 'Favourites in this tab', exact: true });
  await favourites.getByRole('combobox', { name: 'Tool, view or reference', exact: true }).selectOption('/lookup');
  await favourites.getByRole('button', { name: 'Add destination favourite', exact: true }).click();
  await expect(favourites.getByRole('navigation', { name: 'Favourite destinations' }).locator('a[href="/lookup"]')).toBeVisible();
}

test('escalation review needs the exact sent packet and a selected generic scope before manual checks', async ({ page }) => {
  await page.clock.setFixedTime('2026-10-06T10:10:00.000Z');
  const fixture = correctionFixture({ domain: 'example.com', audience: 'registrar' });
  const first = await fixture.deliver(fixture.originalId, { category: 'Phishing' });
  const second = await fixture.deliver(fixture.originalId, { category: 'A separate follow-up review' });
  fixture.transition(fixture.originalId, 'acknowledged', { sourceClass: 'provider', providerOutcome: 'accepted_for_review' });
  const requests: string[] = [];
  await page.route(url => isLookupEndpointUrl(url.href), route => { requests.push(route.request().url()); return route.abort(); });
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await page.setViewportSize({ width: 320, height: 844 });
  await useTheme(page, 'dark');
  const packet = await openCasePacket(page);
  await openPacketWizardStep(packet, 'Export and record');
  await packet.getByText('Compare with a sent packet', { exact: true }).click();
  const panel = packet.getByRole('region', { name: 'Changes since a recorded delivery', exact: true });
  const deliveries = panel.getByRole('combobox', { name: 'Recorded delivery', exact: true });
  await deliveries.selectOption(caseDeliveryKey(fixture.originalId, first.event.id));
  const worksheet = panel.getByRole('region', { name: 'DNS-abuse escalation worksheet' });
  const openReview = () => panel.getByText('Review DNS-abuse escalation', { exact: true }).press('Enter');
  const selectPacket = (copy: unknown) => panel.getByLabel('Packet file that was sent (JSON)').setInputFiles({
    name: 'selected-packet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(copy)),
  });
  await openReview();
  await expect(worksheet).toContainText('contents cannot be reviewed');
  await expect(worksheet.getByLabel('Select a root edition')).toHaveCount(0);
  await selectPacket(second.packet.json);
  await expect(panel.getByRole('alert')).toContainText('canonical digest differs');
  await expect(panel.getByLabel('Select a root edition')).toHaveCount(0);
  await selectPacket(first.packet.json);
  await expect(panel.getByText('Matches the packet recorded for this delivery.', { exact: true })).toBeVisible();
  await openReview();
  await expect(worksheet).toContainText('example.com');
  await expect(worksheet).toContainText('Prior registrar recipient');
  await expect(worksheet).toContainText('Example review desk');
  await expect(worksheet).toContainText('Phishing');
  await worksheet.getByText('Complete dated pins at this scope (1)').click();
  await expect(worksheet.getByText('Correction observation', { exact: false })).toBeVisible();
  await worksheet.getByText('Later provider entries on this action (1)').click();
  await expect(worksheet).toContainText('accepted for review');
  await expect(worksheet).toContainText('not confirmed responses to this packet');
  const chooseEdition = (names: string[]) => worksheet.getByLabel('Select a root edition').setInputFiles({
    name: 'root-edition.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      meta: { specversion: 1, source: REGISTRY_AUTHORITY_EDITIONS.root.declaredSource, generated: '2026-10-05T10:00:00Z' },
      domains: names.map(name => ({ name, status: 'active', type: 'generic' })),
    })),
  });
  await chooseEdition(['net']);
  await expect(worksheet.getByRole('status')).toContainText('does not establish an active generic .com record');
  await expect(worksheet.getByLabel('Basis for review')).toHaveCount(0);
  await chooseEdition(['com']);
  await expect(worksheet.getByRole('status')).toContainText('reports an active generic .com record');
  await worksheet.getByLabel('Basis for review').selectOption('Phishing');
  const checks = worksheet.getByRole('checkbox');
  await expect(checks).toHaveCount(3);
  await checks.nth(0).check();
  await checks.nth(1).check();
  await expect(worksheet.getByText(/Checks marked for manual review/u)).toHaveCount(0);
  await checks.nth(2).check();
  await expect(worksheet.getByText(/Checks marked for manual review/u)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(await worksheet.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 844 });
  await useTheme(page, 'light');
  await expectNoHorizontalOverflow(page);

  await deliveries.selectOption(caseDeliveryKey(fixture.originalId, second.event.id));
  await expect(panel.getByText(/Checks marked for manual review/u)).toHaveCount(0);
  await selectPacket(second.packet.json);
  await expect(panel.getByText('Matches the packet recorded for this delivery.', { exact: true })).toBeVisible();
  await openReview();
  await expect(worksheet).toContainText('A separate follow-up review');
  await expect(worksheet.getByLabel('Select a root edition')).toHaveValue('');
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(before);
  expect(requests).toEqual([]);
});

test('review a notice with the selected resend rather than another delivery on the same action', async ({ page }) => {
  const fixture = correctionFixture();
  const first = await fixture.deliver();
  const second = await fixture.deliver(fixture.originalId, { category: 'A separately prepared follow-up' });
  fixture.transition(fixture.originalId, 'acknowledged', { sourceClass: 'provider', reference: 'PROVIDER-TICKET' });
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
  await reference.fill('PROVIDER-TICKET');
  await expect(notice.getByText('Delivery reference · unknown', { exact: true })).toBeVisible();
  await expect(notice.getByText('Latest action reference · match', { exact: true })).toBeVisible();
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before.records);
  expect(lookups).toBe(0);
});

test('a recorded delivery checks supporting files only after both the packet and the package verify', async ({ page }, testInfo) => {
  const fixture = correctionFixture(), encoder = new TextEncoder();
  const matched = encoder.encode('First selected file');
  const undeclaredLength = encoder.encode('Size not declared in the packet');
  const absent = encoder.encode('File not in this package');
  const extra = encoder.encode('Not referenced by the packet');
  const reference = async (id: string, label: string, content: Uint8Array, byteLength: number | null = content.byteLength) => ({
    id, label, byteLength, digestSha256: (await sha256ArtifactBytes(content)).slice('sha256:'.length), mediaType: 'application/octet-stream',
    capturedAt: '2026-10-01T00:00:00.000Z', source: 'Local fixture',
  });
  const sent = await fixture.deliver(fixture.originalId, { artefactReferences: await Promise.all([
    reference('matched', 'Matching original', matched), reference('missing', 'Absent original', absent),
    reference('unmeasured', 'Earlier unmeasured original', undeclaredLength, null),
  ]) });
  expect(sent.packet.json.artefactReferences).toHaveLength(3);
  const withoutReferences = await fixture.deliver(fixture.originalId, { category: 'Separate delivery, no references' });
  const prepared = await prepareInvestigationPackageEntries({
    workflow: 'Selected supporting files', configurationDigestSha256: null,
    artifacts: [matched, undeclaredLength, extra].map(content => ({ content, mediaType: 'application/octet-stream' })),
  }, '2026-10-03T00:01:00.000Z', '2.11.0');
  const valid = encodeInvestigationPackageEntries(prepared.files);
  const tampered = new Map(prepared.files);
  tampered.set(investigationPackageEntryPath(prepared.manifest.artifacts[0]!.id), encoder.encode('Different bytes'));
  const bad = encodeInvestigationPackageEntries(tampered);
  const zip = (bytes: Uint8Array) => ({ name: 'selected.zip', mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  const json = (document: unknown) => ({ name: 'packet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  const requests: string[] = [];
  await page.route(url => isLookupEndpointUrl(url.href), route => { requests.push(route.request().url()); return route.abort(); });
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const packet = await openCasePacket(page);
  await openPacketWizardStep(packet, 'Export and record');
  await packet.getByText('Compare with a sent packet', { exact: true }).click();
  const region = packet.getByRole('region', { name: 'Changes since a recorded delivery', exact: true });
  const delivery = region.getByRole('combobox', { name: 'Recorded delivery' });
  await delivery.selectOption(caseDeliveryKey(fixture.originalId, sent.event.id));
  const selected = region.getByLabel('Packet file that was sent (JSON)');
  const disclosure = region.getByText('Check supporting files against this delivery', { exact: true });
  await selected.setInputFiles(json(withoutReferences.packet.json));
  await expect(region.getByRole('alert')).toContainText('Nothing was compared');
  await expect(disclosure).toHaveCount(0);
  const match = region.getByRole('status').filter({ hasText: 'Matches the packet recorded for this delivery.' });
  await selected.setInputFiles(json(sent.packet.json));
  await expect(match).toBeVisible();
  await clearTabReferences(page);
  await expect(match).toHaveCount(0);
  await selected.setInputFiles(json(sent.packet.json));
  await expect(match).toBeVisible();
  await addLookupFavourite(page);
  await expect(match).toBeVisible();
  await disclosure.click();
  const files = region.getByRole('region', { name: 'Supporting files for the recorded delivery' });
  const input = files.getByLabel('Choose a supporting evidence package');
  await expect(input).toBeVisible();
  await input.setInputFiles(zip(bad));
  await expect(files.getByRole('alert')).toContainText('No comparison was made');
  await expect(files.getByRole('list', { name: 'Packet file references' })).toHaveCount(0);
  await input.setInputFiles(zip(valid));
  await expect(files.getByRole('status')).toContainText('1 of 3 packet file references matched · 1 verified package file');
  const rows = files.getByRole('list', { name: 'Packet file references' }).getByRole('listitem');
  await expect(rows.filter({ hasText: 'Matching original' })).toContainText('Matches SHA-256 and byte length');
  await expect(rows.filter({ hasText: 'Absent original' })).toContainText('No matching file in this package');
  await expect(rows.filter({ hasText: 'Earlier unmeasured original' })).toContainText('does not declare a byte length');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await files.screenshot({ path: testInfo.outputPath(`supporting-files-${width}-${theme}.png`) });
  }
  await delivery.selectOption(caseDeliveryKey(fixture.originalId, withoutReferences.event.id));
  await expect(files).toHaveCount(0);
  await selected.setInputFiles(json(withoutReferences.packet.json));
  await disclosure.click();
  await expect(files).toContainText('declares no supporting file references');
  await expect(input).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before.records);
  expect(requests).toEqual([]);
});

test('an analyst can trace uncited pins to verified packet copies without treating a missing copy as an omission', async ({ page }, testInfo) => {
  const fixture = correctionFixture();
  const included = fixture.record.evidencePins[0]!;
  fixture.change({ evidencePin: { label: included.label, source: 'Selected fixture', value: 'Another observation', observedAt: '2026-09-24T00:00:00Z' } });
  const omitted = fixture.record.evidencePins.at(-1)!;
  const sent = await fixture.deliver(fixture.originalId, { selectedEvidencePinIds: [included.id] });
  const unrelated = await fixture.preparePacket(fixture.originalId, { category: 'A different packet' });
  fixture.change({ action: { type: 'internal_review', recipient: 'Follow-up review desk', contactSource: 'Reviewed fixture route',
    routeObservedAt: '2026-10-03T10:00:00.000Z', routeReviewAfter: '2026-10-05T10:00:00.000Z', responseObjects: fixture.objects } });
  const followUp = await fixture.deliver(fixture.record.actions.at(-1)!.id, { selectedEvidencePinIds: [omitted.id] });
  const { files } = await prepareInvestigationPackageEntries({ workflow: 'Review earlier disclosure', configurationDigestSha256: null,
    artifacts: [unrelated.json, followUp.packet.json].map(value => ({ content: JSON.stringify(value) })),
  }, '2026-10-04T00:00:00.000Z', '2.11.0');
  const phrase = 'Synthetic earlier packet fixture';
  const encrypted = await encryptInvestigationPackage(encodeInvestigationPackageEntries(files), phrase);
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await openCaseResponseWorkspace(page, '', 'quick', 'Assessment');
  await page.getByText('Check which recorded deliveries included a pin', { exact: true }).click();
  const panel = page.getByRole('region', { name: 'Evidence pin delivery review' });
  await expect(panel.getByRole('option', { name: /Correction observation · Fixture corrected capture/u })).toHaveCount(1);
  await expect(panel.getByRole('option', { name: /Correction observation · Selected fixture/u })).toHaveCount(1);
  const pin = panel.getByRole('combobox', { name: 'Evidence pin' });
  await pin.selectOption(included.id);
  const row = panel.getByRole('listitem').filter({ hasText: sent.receipt.recipient });
  await expect(row).toContainText('Unknown');
  const file = (json: unknown) => ({ name: 'packet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  const input = panel.getByLabel('Earlier packet copies (JSON)');
  await input.setInputFiles(file(unrelated.json));
  await expect(panel.getByRole('status')).toContainText('0 verified');
  await expect(row).toContainText('Unknown');
  await input.setInputFiles(file(sent.packet.json));
  await expect(row).toContainText('Included in this verified copy');
  await clearTabReferences(page);
  await expect(row).toContainText('Unknown');
  await input.setInputFiles(file(sent.packet.json));
  await expect(row).toContainText('Included in this verified copy');
  await addLookupFavourite(page);
  await expect(row).toContainText('Included in this verified copy');
  await pin.selectOption(omitted.id);
  await expect(row).toContainText('Not included in this verified copy');
  const followUpRow = panel.getByRole('listitem').filter({ hasText: followUp.receipt.recipient });
  await panel.getByText('Use an earlier packet from a package', { exact: true }).press('Enter');
  await panel.getByLabel('Earlier evidence package').setInputFiles({ name: 'earlier.wlep', mimeType: 'application/octet-stream', buffer: Buffer.from(encrypted) });
  const unlock = panel.getByLabel('Unlock package passphrase');
  await unlock.fill(phrase); await unlock.press('Enter');
  const entry = panel.getByRole('combobox', { name: 'Response packet entry' });
  const add = panel.getByRole('button', { name: 'Add packet to this check' });
  await entry.selectOption('artifact-1'); await add.press('Enter');
  await expect(panel.getByRole('status', { name: 'Checked packet copies' })).toContainText('did not match a usable receipt');
  await expect(followUpRow).toContainText('Unknown');
  await entry.selectOption('artifact-2'); await add.press('Enter');
  await expect(panel.getByRole('status', { name: 'Checked packet copies' })).toContainText('2 verified packet inventories');
  await expect(followUpRow).toContainText('Included in this verified copy');
  await expect(row).toContainText('Not included in this verified copy');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`packaged-pin-history-${width}-${theme}.png`) });
  }
  await panel.getByRole('button', { name: 'Clear checked copies' }).press('Enter');
  await expect(input).toBeFocused();
  await expect(followUpRow).toContainText('Unknown');
  await expect(row).toContainText('Unknown');
  await expect(entry).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before.records);
});

test('a sent packet is compared with the current packet only after it matches its recorded delivery', async ({ page }, testInfo) => {
  await page.clock.setFixedTime('2026-10-03T12:00:00.000Z');
  const fixture = correctionFixture();
  const original = new TextEncoder().encode('One shared original');
  const delivered = await fixture.deliver(fixture.originalId, { artefactReferences: [{ id: 'shared-original', label: 'One shared original',
    byteLength: original.byteLength, digestSha256: (await sha256ArtifactBytes(original)).slice('sha256:'.length),
    mediaType: 'application/octet-stream', capturedAt: '2026-10-01T00:00:00.000Z', source: 'Supplied fixture' }] });
  expect(delivered.packet.json.artefactReferences).toHaveLength(1);
  const unrelated = await fixture.preparePacket(fixture.originalId, { category: 'A different retained review' });
  const { files } = await prepareInvestigationPackageEntries({ workflow: 'Selected sent package', configurationDigestSha256: null,
    artifacts: [{ content: JSON.stringify(unrelated.json) }, { content: JSON.stringify(delivered.packet.json) },
      { content: original, mediaType: 'application/octet-stream' }],
  }, '2026-10-03T10:30:00.000Z', '2.11.0');
  const passphrase = 'Synthetic sent package fixture';
  const encrypted = await encryptInvestigationPackage(encodeInvestigationPackageEntries(files), passphrase);
  const requests: string[] = [];
  await page.route(url => isLookupEndpointUrl(url.href), route => { requests.push(route.request().url()); return route.abort(); });
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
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

  const packageFile = panel.getByLabel('Or choose the sent evidence package');
  await packageFile.setInputFiles({ name: 'sent.wlep', mimeType: 'application/octet-stream', buffer: Buffer.from(encrypted) });
  await expect(evidence).toHaveCount(0);
  await expect(panel.getByRole('combobox', { name: 'Response packet entry' })).toHaveCount(0);
  const unlock = panel.getByLabel('Unlock package passphrase');
  await unlock.fill(passphrase); await unlock.press('Enter');
  const entry = panel.getByRole('combobox', { name: 'Response packet entry' });
  const check = panel.getByRole('button', { name: 'Check selected packet against delivery' });
  await expect(check).toBeDisabled();
  await expect(entry.getByRole('option')).toHaveCount(3);
  await entry.selectOption('artifact-1'); await check.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('Nothing was compared');
  await expect(evidence).toHaveCount(0);
  await entry.selectOption('artifact-2'); await check.press('Enter');
  await expect(evidence).toBeVisible();
  const included = panel.getByRole('region', { name: 'Supporting files in the selected sent package' });
  await expect(included.getByRole('status')).toContainText('1 of 1 packet file references matched');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await included.screenshot({ path: testInfo.outputPath(`sent-package-${width}-${theme}.png`) });
  }
  await panel.getByRole('button', { name: 'Clear selected package' }).press('Enter');
  await expect(packageFile).toBeFocused();
  await expect(entry).toHaveCount(0);
  await expect(evidence).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before.records);
  expect(requests).toEqual([]);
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
