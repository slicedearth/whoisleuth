import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, openDashboardSecondaryWorkspaces, readBrowserLocalCollection, useTheme } from './helpers';
import { buildInvestigationPackage, inspectInvestigationPackage, investigationPackageEntryPath } from '../packages/investigation/investigation-package.mts';
import { buildWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { unzipSync, zipSync } from 'fflate';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { writeInvestigationFolder } from '../cli/investigation-folder.mts';
import { MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES } from '../packages/investigation/investigation-manifest.mts';
import { captureReviewFixture } from '../test/capture-review-fixture.mts';
import { correctionFixture } from '../test/case-delivery-correction-fixture.mts';
import { expectedIconPixels } from '../test/favicon-image-fixtures.mts';
import { productionChunkPath } from './production-build';
import { expectCloseToRespectFocus } from './dialog-focus';
import { decryptInvestigationPackage, encryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { BROWSER_WORKER_OPERATION_TIMEOUT_MS } from '../frontend/src/lib/browser-worker-operation.ts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import AxeBuilder from '@axe-core/playwright';
import { encodeBagItEntries, inspectBagItEntries, prepareBagItEntries, readBagItZip } from '../packages/interchange/bagit.mts';

const NOW = '2026-09-11T00:00:00.000Z';
const makePackage = (artifacts: Parameters<typeof buildInvestigationPackage>[0]['artifacts']) => buildInvestigationPackage({ workflow: 'Evidence review', configurationDigestSha256: null, artifacts }, NOW, '2.3.1');

async function openPackages(page: import('@playwright/test').Page) {
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [createCase({ domain: 'existing.example' }, NOW)] }) }, { clearStorage: true, destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  return page.getByRole('region', { name: 'Package and review evidence files' });
}
const asFile = (bytes: Uint8Array) => ({ name: 'evidence.zip', mimeType: 'application/zip', buffer: Buffer.from(bytes) });

test('routes selected ZIP and encrypted evidence packages from the saved-file picker', async ({ page }, testInfo) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  const requests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url());
  });
  await page.getByText('Saved file review', { exact: true }).click();
  const picker = page.locator('details.saved-file');
  const input = picker.getByLabel('Choose saved file');
  const review = picker.getByRole('button', { name: 'Review evidence package', exact: true });
  const heading = panel.getByRole('heading', { name: 'Evidence package review', exact: true });
  const built = await makePackage([{ mediaType: 'application/json', content: new TextEncoder().encode('{"selected":"retained"}') }]);
  await panel.getByLabel('Review format').selectOption('bagit');
  await input.setInputFiles(asFile(built.bytes));
  await expect(picker.getByRole('status')).toContainText('ZIP archive');
  await expect(heading).toHaveCount(0);
  await review.click();
  await expect(heading).toBeFocused();
  await expect(panel).toContainText('Every file matches its manifest');
  await panel.getByRole('button', { name: 'Close package review' }).click();

  const passphrase = 'deterministic review fixture passphrase';
  await input.setInputFiles({ name: 'private.wlep', mimeType: 'application/octet-stream', buffer: Buffer.from(await encryptInvestigationPackage(built.bytes, passphrase)) });
  await expect(picker.getByRole('status')).toContainText('Encrypted evidence package');
  const password = panel.getByLabel('Unlock package passphrase', { exact: true });
  await expect(password).toHaveCount(0);
  await review.click();
  await expect(password).toBeFocused();
  await expect(heading).toHaveCount(0);
  for (const width of [320, 390, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`routed-locked-package-${width}-${theme}.png`) });
  }
  await password.fill(passphrase);
  await password.press('Enter');
  await expect(heading).toBeFocused();
  await expect(panel).toContainText('Encrypted container authenticated');
  await expect(password).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(requests).toEqual([]);
});

test('reviews a packaged response packet and its supporting files without importing a Case', async ({ page }, testInfo) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  const requests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url());
  });
  const encoder = new TextEncoder();
  const matching = encoder.encode('Selected original');
  const unmeasured = encoder.encode('Original with no declared length');
  const absent = encoder.encode('Original not carried in this package');
  const other = encoder.encode('Other verified bytes');
  const reference = async (id: string, label: string, content: Uint8Array, byteLength: number | null = content.byteLength) => ({
    id, label, byteLength, digestSha256: (await sha256ArtifactBytes(content)).slice('sha256:'.length),
    mediaType: 'application/octet-stream', capturedAt: NOW, source: 'Selected fixture original',
  });
  const fixture = correctionFixture();
  const { packet } = await fixture.deliver(fixture.originalId, { artefactReferences: await Promise.all([
    reference('present', 'Matching original', matching), reference('absent', 'Absent original', absent),
    reference('unmeasured', 'Unmeasured original', unmeasured, null),
  ]) });
  const packetFile = (content: string) => ({ content, mediaType: 'application/json' as const });
  const built = await makePackage([packetFile(JSON.stringify(packet.json)),
    ...[matching, unmeasured, other].map(content => ({ content, mediaType: 'application/octet-stream' as const }))]);
  const passphrase = 'local fixture review passphrase';
  const input = panel.getByLabel('Review evidence package', { exact: true });
  const trigger = panel.getByRole('button', { name: 'Review response packet artifact-1', exact: true });
  const packetView = panel.getByRole('region', { name: 'Response packet verification', exact: true });
  const packetHeading = packetView.getByRole('heading', { name: 'Review response packet artifact-1', exact: true });
  const supportingFiles = packetView.getByRole('region', { name: 'Supporting files in this package', exact: true });
  const rows = supportingFiles.getByRole('list', { name: 'Packet file references' }).getByRole('listitem');
  for (const encrypted of [false, true]) {
    const width = encrypted ? 320 : 1280;
    await page.setViewportSize({ width, height: 900 });
    await input.setInputFiles(encrypted
      ? { name: 'selected.wlep', mimeType: 'application/octet-stream', buffer: Buffer.from(await encryptInvestigationPackage(built.bytes, passphrase)) }
      : asFile(built.bytes));
    if (encrypted) {
      const password = panel.getByLabel('Unlock package passphrase', { exact: true });
      await expect(password).toBeVisible();
      await expect(trigger).toHaveCount(0);
      await password.fill(passphrase);
      await password.press('Enter');
    }
    await trigger.focus();
    await trigger.press('Enter');
    await expect(packetHeading).toBeFocused();
    await expect(packetHeading).toBeInViewport({ ratio: 1 });
    const banner = await page.getByRole('banner').boundingBox();
    expect(banner).not.toBeNull();
    expect((await packetHeading.boundingBox())!.y).toBeGreaterThanOrEqual(banner!.y + banner!.height);
    await expect(packetView).toContainText('Packet integrity verified');
    await expect(supportingFiles).toContainText('1 of 3 packet file references matched · 1 verified package file');
    await expect(rows.filter({ hasText: 'Matching original' })).toContainText('Matches SHA-256 and byte length · artifact-2');
    await expect(rows.filter({ hasText: 'Absent original' })).toContainText('No matching file in this package');
    await expect(rows.filter({ hasText: 'Unmeasured original' })).toContainText('does not declare a byte length');
    const read = packetView.getByText('Read verified packet', { exact: true });
    await read.focus(); await read.press('Enter');
    const contents = packetView.getByRole('region', { name: 'Verified packet contents', exact: true });
    await expect(contents).toContainText('Recorded as authorised');
    const overview = contents.getByRole('region', { name: 'Packet at a glance', exact: true });
    await overview.getByText(/^Exact objects named in the request/u).click();
    for (const object of fixture.objects) await expect(overview.getByRole('listitem').filter({ hasText: object.identifier })).toBeVisible();
    await expect(contents).toContainText('Example review desk');
    await expect(contents).toContainText('Correction observation');
    await expect(contents).toContainText('Fixture corrected capture');
    await expect(contents).toContainText('Only the supplied capture was reviewed.');
    await expect(contents.getByRole('link')).toHaveCount(0);
    await packetView.getByRole('button', { name: 'Match against saved delivery receipts' }).click();
    await expect(packetView).toContainText('No matching delivery receipt in this workspace');
    await expect(rows).toHaveCount(3);
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        // A tall element capture can stitch a sticky console header across the
        // report. Capture the reading disclosure in the actual viewport.
        await read.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.screenshot({ path: testInfo.outputPath(`packaged-packet-${width}-${theme}.png`) });
      }
    }
    expect((await new AxeBuilder({ page }).include('.packet-contents').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
    await panel.getByRole('button', { name: 'Close response packet review artifact-1', exact: true }).click();
    await expect(trigger).toBeFocused();
    await expect(packetView).toHaveCount(0);
    await panel.getByRole('button', { name: 'Close package review', exact: true }).click();
  }

  const invalidPacket = await makePackage([packetFile(JSON.stringify({ ...packet.json, generatedAt: NOW }))]);
  await input.setInputFiles(asFile(invalidPacket.bytes));
  await expect(panel).toContainText('Every file matches its manifest');
  await trigger.click();
  await expect(packetView.getByRole('alert')).toContainText('could not be verified');
  await expect(packetView.getByText('Read verified packet', { exact: true })).toHaveCount(0);
  await expect(supportingFiles).toHaveCount(0);

  const corruptPackage = unzipSync(built.bytes);
  const originalPath = investigationPackageEntryPath('artifact-2');
  corruptPackage[originalPath] = encoder.encode('Different original');
  await input.setInputFiles(asFile(zipSync(corruptPackage)));
  await expect(panel).toContainText('Some files were rejected');
  await expect(trigger).toHaveCount(0);
  await expect(packetView).toHaveCount(0);

  const undeclared = await fixture.preparePacket(fixture.originalId);
  const withExtra = await makePackage([packetFile(JSON.stringify(undeclared.json)), { content: other, mediaType: 'application/octet-stream' }]);
  await input.setInputFiles(asFile(withExtra.bytes));
  await trigger.click();
  await expect(supportingFiles).toContainText('No supporting files are declared in this packet');
  await expect(supportingFiles).toContainText('packet. 1 verified package file without a declared digest');
  await supportingFiles.getByText('Package files with no reference in the packet', { exact: true }).click();
  await expect(supportingFiles.getByRole('listitem')).toHaveText('artifact-2');

  const historical = await makePackage([packetFile(await readFile('test/fixtures/case-lifecycle/case-response-packet-v6.json', 'utf8'))]);
  await input.setInputFiles(asFile(historical.bytes));
  await trigger.click();
  await expect(packetView).toContainText('Packet integrity verified');
  await expect(supportingFiles).toContainText('does not declare a file inventory');
  await packetView.getByText('Read verified packet', { exact: true }).click();
  const legacy = packetView.getByRole('region', { name: 'Verified packet contents', exact: true });
  const overview = legacy.getByRole('region', { name: 'Packet at a glance', exact: true });
  for (const field of ['Requested action', 'Selected evidence', 'Required checks needing review']) {
    await expect(overview.getByText(field, { exact: true }).locator('..')).toContainText('Not recorded in this format');
  }
  await expect(legacy).toContainText('Selected evidence is not recorded separately');
  await expect(legacy).not.toContainText('No evidence was selected');
  await expect(rows).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(requests).toEqual([]);
});

test('package review discloses selected parent bytes without authenticating declared image edits', async ({ page }) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  const parent = new Uint8Array([1, 2, 3]);
  const imageDerivation = { method: 'png-regions-v1' as const, source: { digestSha256: await sha256ArtifactBytes(parent), byteLength: 3 }, operations: ['redact' as const] };
  for (const included of [false, true]) {
    const built = await makePackage([...(included ? [{ content: parent, mediaType: 'image/png' as const }] : []), { content: new Uint8Array([4, 5]), mediaType: 'image/png', imageDerivation }]);
    await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
    const details = panel.locator('.image-derivation');
    await expect(details).toHaveCount(1);
    await details.locator('summary').focus(); await page.keyboard.press('Enter');
    await expect(details).toContainText(included ? 'Declared in this manifest' : 'Not declared in this manifest');
    await expect(details).toContainText('does not prove the edits or complete redaction');
    for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme); await page.setViewportSize({ width, height: 900 }); await expectNoHorizontalOverflow(page);
    }
    await panel.getByRole('button', { name: 'Close package review', exact: true }).click();
  }
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
});

test('packaged Lookup review is temporary, source-qualified and independent of saved Cases', async ({ page }, testInfo) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  const artifact = { content: (await readFile('test/fixtures/lookup-evidence-v27.json', 'utf8')).trimEnd(), mediaType: 'application/json' as const, source: { identity: 'Selected export', observedAt: null } };
  const built = await makePackage([artifact]);
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
  // Check contrast from the first frame, even when the accessibility scan starts later.
  await page.addStyleTag({ content: '.shell [data-deferred-state="ready"] { animation-play-state: paused !important; }' });
  const trigger = panel.getByRole('button', { name: 'Review Lookup artifact-1', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Temporary Lookup review', exact: true });
  await expect(dialog).toContainText('Normalised facts');
  await expect(dialog).toContainText('matched to the package manifest; not source authentication');
  await expect(dialog.getByRole('button', { name: /Create Case|Add replay|Save|Collect|Import/u })).toHaveCount(0);
  for (const width of [320, 390, 1024, 1280]) for (const theme of ['light', 'dark'] as const) {
    await dialog.getByRole('button', { name: 'Return to package', exact: true }).click();
    await page.setViewportSize({ width, height: width < 700 ? 844 : 768 }); await useTheme(page, theme); await trigger.click();
    await expect(dialog).toBeVisible(); await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
    if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`lookup-review-${width}-${theme}.png`) }); }
  }
  await dialog.getByRole('button', { name: 'Return to package', exact: true }).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expectCloseToRespectFocus(dialog, dialog.getByRole('button', { name: 'Return to package', exact: true }), trigger,
    panel.getByRole('button', { name: 'Close package review', exact: true }));
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await panel.getByRole('button', { name: 'Close package review', exact: true }).click();
  await expect(trigger).toHaveCount(0); await expect(dialog).toHaveCount(0);
});

test('BagIt export and review preserve selected bytes, explicit encryption choices and accessible layouts', async ({ page }, testInfo) => {
  test.slow();
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  const requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });
  await panel.getByText('Create a package from files', { exact: true }).click();
  await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles({ name: 'selected.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 128, 255, 10]) });
  await panel.getByRole('checkbox', { name: 'Encrypt package download', exact: true }).check();
  await expect(panel.getByRole('combobox', { name: 'Export format', exact: true })).toBeDisabled();
  await panel.getByRole('checkbox', { name: 'Encrypt package download', exact: true }).uncheck();
  await panel.getByRole('combobox', { name: 'Export format', exact: true }).selectOption('bagit');
  await expect(panel.getByLabel('Package passphrase', { exact: true })).toHaveCount(0);
  const downloadPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download BagIt ZIP', exact: true }).click();
  const download = await downloadPromise, destination = testInfo.outputPath('export-bag.zip');
  await download.saveAs(destination);
  const { readFile } = await import('node:fs/promises');
  const files = readBagItZip(await readFile(destination));
  expect((await inspectBagItEntries(files)).review.state).toBe('valid');
  expect(files.get('data/artifact-1')).toEqual(new Uint8Array([0, 128, 255, 10]));
  await panel.getByRole('combobox', { name: 'Review format', exact: true }).selectOption('bagit');
  const input = panel.getByLabel('Review BagIt ZIP', { exact: true }); await input.setInputFiles(destination);
  const heading = panel.getByRole('heading', { name: 'BagIt result: valid', exact: true });
  await expect(heading).toBeFocused();
  await expect(panel.getByRole('button', { name: 'Download artifact-1', exact: true })).toBeVisible();
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1024, 1280, 1920, 2560, 3840]) {
    await useTheme(page, theme); await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
    await expectNoHorizontalOverflow(page); await expect(heading).toBeVisible();
    expect((await new AxeBuilder({ page }).include('.bagit-review').analyze()).violations).toEqual([]);
    if (width === 320 || width === 1280) {
      await heading.scrollIntoViewIfNeeded();
      if (captureVisualEvidenceEnabled()) { await testInfo.attach(`bagit-${width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
    }
  }
  const close = panel.getByRole('button', { name: 'Close BagIt review', exact: true });
  await close.focus(); await page.keyboard.press('Enter'); await expect(input).toBeFocused();
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before); expect(requests).toEqual([]);
});

test('BagIt browser verification distinguishes absent, corrupt and unsupported checks and never follows fetch declarations', async ({ page }, testInfo) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  await panel.getByRole('combobox', { name: 'Review format', exact: true }).selectOption('bagit');
  const base = await prepareBagItEntries(new Map([['data/private-file.bin', new TextEncoder().encode('retained')]]));
  let external = 0;
  await page.route('https://files.example.test/**', async route => { external++; await route.abort(); });
  const input = panel.getByLabel('Review BagIt ZIP', { exact: true });
  for (const state of ['incomplete', 'invalid', 'unsupported'] as const) {
    const files = new Map(base);
    if (state === 'incomplete') { files.delete('data/private-file.bin'); files.set('fetch.txt', new TextEncoder().encode('https://files.example.test/private?selected=1 - data/private-file.bin\n')); }
    if (state === 'invalid') files.set('data/private-file.bin', new TextEncoder().encode('changed'));
    if (state === 'unsupported') { files.delete('tagmanifest-sha512.txt'); files.set('manifest-md5.txt', new TextEncoder().encode(`${'0'.repeat(32)} data/private-file.bin\n`)); }
    await input.setInputFiles(asFile(encodeBagItEntries(files)));
    await expect(panel.getByRole('heading', { name: `BagIt result: ${state}`, exact: true })).toBeFocused();
    await expect(panel.locator('.bagit-review')).not.toContainText('private-file.bin');
    await expect(panel.getByRole('button', { name: 'Download artifact-1', exact: true })).toHaveCount(0);
  }
  const folder = testInfo.outputPath('selected-bag'); await mkdir(`${folder}/data`, { recursive: true });
  try {
    for (const [path, bytes] of base) if (!path.endsWith('/')) await writeFile(`${folder}/${path}`, bytes);
    await panel.getByLabel('Review BagIt folder', { exact: true }).setInputFiles(folder);
    await expect(panel.getByRole('heading', { name: 'BagIt result: valid', exact: true })).toBeFocused();
    const empty = await prepareBagItEntries(new Map());
    await input.setInputFiles(asFile(encodeBagItEntries(empty)));
    await expect(panel.getByRole('heading', { name: 'BagIt result: valid', exact: true })).toBeFocused();
    await expect(panel.locator('.bagit-review')).toContainText('0 of 0 files');
    const future = new Map(base); future.set('bagit.txt', new TextEncoder().encode('BagIt-Version: 2.0\nTag-File-Character-Encoding: UTF-8\n'));
    await input.setInputFiles(asFile(encodeBagItEntries(future)));
    await expect(panel.getByRole('alert')).toContainText('BagIt 1.0');
    await expect(panel.getByRole('heading', { name: /^BagIt result:/u })).toHaveCount(0);
    expect(external).toBe(0); expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('cancelling held BagIt processing restores file selection without a late result or saved mutation', async ({ page }) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  await panel.getByRole('combobox', { name: 'Review format', exact: true }).selectOption('bagit');
  let release = () => {}, held = false;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${productionChunkPath('src/lib/workers/investigation-package.worker.ts')}`, async route => { held = true; await wait; await route.fallback().catch(() => {}); });
  try {
    const input = panel.getByLabel('Review BagIt ZIP', { exact: true });
    await input.setInputFiles(asFile(encodeBagItEntries(await prepareBagItEntries(new Map([['data/file', new Uint8Array([1])]])))));
    await expect.poll(() => held).toBe(true);
    await expect(panel.getByRole('combobox', { name: 'Review format', exact: true })).toBeDisabled();
    await panel.getByRole('button', { name: 'Cancel BagIt review', exact: true }).click();
    await expect(input).toBeFocused(); await expect(input).toBeEnabled(); release();
    await expect(panel.getByRole('heading', { name: /^BagIt result:/u })).toHaveCount(0);
    expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  } finally { release(); }
});

test('encrypted package creation and unlock preserve exact files, private state and keyboard recovery', async ({ page }, testInfo) => {
  test.slow();
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  const requests: string[] = [];
  const recordPackageRequest = (request: import('@playwright/test').Request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(new URL(request.url()).pathname);
  };
  page.on('request', recordPackageRequest);
  const passphrase = 'browser package fixture passphrase', content = '{"selected":"private unchanged bytes"}\n';
  await panel.locator('.create-package > summary').click();
  await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles({ name: 'selected.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  await panel.getByRole('checkbox', { name: 'Encrypt package download', exact: true }).check();
  const password = panel.getByLabel('Package passphrase', { exact: true }), confirmation = panel.getByLabel('Confirm package passphrase', { exact: true });
  await password.fill(passphrase); await confirmation.fill('different fixture passphrase');
  const download = panel.getByRole('button', { name: 'Download private package', exact: true });
  await download.click(); await expect(panel.getByRole('alert')).toContainText('do not match');
  await expect(password).toHaveValue(passphrase);
  await confirmation.fill(passphrase);
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1024, 1280, 2560, 3840]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 }); await useTheme(page, theme);
    await password.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
    expect(await password.evaluate(element => { const parent = element.parentElement!.getBoundingClientRect(), rect = element.getBoundingClientRect(); return rect.width > 0 && rect.left >= parent.left - 1 && rect.right <= parent.right + 1; })).toBe(true);
    if ([320, 1280, 3840].includes(width)) if (captureVisualEvidenceEnabled()) { await testInfo.attach(`encrypted-export-${width}-${theme}`, { body: await panel.locator('.evidence-export').screenshot(), contentType: 'image/png' }); }
  }
  const pending = page.waitForEvent('download'); await download.focus(); await page.keyboard.press('Enter');
  const downloaded = await pending, archive = Buffer.concat(await (await downloaded.createReadStream()).toArray());
  expect(downloaded.suggestedFilename()).toMatch(/\.wlep$/u);
  expect(new TextDecoder().decode((await decryptInvestigationPackage(archive, passphrase)).review.contents.get('artifact-1'))).toBe(content);
  await expect(password).toHaveValue(''); await expect(confirmation).toHaveValue(''); await expect(download).toBeFocused();
  const input = panel.getByLabel('Review evidence package', { exact: true });
  const selected = { name: 'private.wlep', mimeType: 'application/octet-stream', buffer: archive };
  await input.setInputFiles(selected);
  const unlockPassword = panel.getByLabel('Unlock package passphrase', { exact: true });
  await expect(unlockPassword).toBeFocused(); await expect(panel.getByRole('heading', { name: 'Evidence package review', exact: true })).toHaveCount(0);
  await unlockPassword.fill('incorrect browser fixture passphrase'); await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('could not be unlocked and verified');
  await expect(unlockPassword).toBeFocused(); await expect(unlockPassword).toHaveValue('');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await unlockPassword.fill(passphrase); await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { name: 'Evidence package review', exact: true })).toBeFocused();
  await expect(unlockPassword).toHaveCount(0); await expect(panel).toContainText('Encrypted container authenticated');
  await panel.getByRole('button', { name: 'View artifact-1', exact: true }).click(); await expect(panel.locator('pre')).toHaveText(content.trimEnd());
  await panel.getByRole('button', { name: 'Close package review', exact: true }).click(); await expect(input).toBeFocused();
  await input.setInputFiles(selected); await expect(unlockPassword).toBeFocused(); await unlockPassword.fill(passphrase);
  await panel.getByRole('button', { name: 'Cancel encrypted package', exact: true }).click(); await expect(input).toBeFocused(); await expect(unlockPassword).toHaveCount(0);
  await input.setInputFiles(selected); await expect(unlockPassword).toHaveValue(''); await unlockPassword.fill(passphrase);
  expect(await page.evaluate(secret => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(secret), passphrase)).toBe(false);
  expect(requests).toEqual([]);
  page.off('request', recordPackageRequest);
  await page.goto('/cases');
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();
  await page.goto('/dashboard');
  await openDashboardSecondaryWorkspaces(page);
  await expect(page.getByLabel('Unlock package passphrase', { exact: true })).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
});

test('idle search indexing cannot displace a pressed package disclosure', { tag: '@timing-sensitive' }, async ({ page }, testInfo) => {
  let release = () => {};
  const released = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  await page.route(`**${productionChunkPath('src/lib/workers/investigation-search.worker.ts')}`, async route => {
    held = true; await released; await route.fallback();
  });
  try {
    const panel = await openPackages(page);
    await expect.poll(() => held).toBe(true);
    const summary = panel.locator('.create-package > summary');
    await summary.scrollIntoViewIfNeeded();
    const bounds = await summary.boundingBox();
    if (!bounds) throw new Error('The package disclosure is absent.');
    const pressedPoint = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const rasterPixel = await page.evaluate(() => 1 / devicePixelRatio);
    await page.mouse.move(pressedPoint.x, pressedPoint.y);
    await page.mouse.down();
    release();
    await expect(page.locator('.investigation-search .index-count')).toHaveText('2 searchable items');
    await expect(page.locator('.recent-work .result-list > li')).toHaveCount(2);
    const settledBounds = await summary.boundingBox();
    if (!settledBounds) throw new Error('The pressed package disclosure disappeared.');
    // Scroll anchoring may change the document offset while keeping the target
    // still. Measure viewport geometry within one raster pixel and hit-test the
    // original press, then require its actual release to open the disclosure.
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(settledBounds[key] - bounds[key]), key).toBeLessThanOrEqual(rasterPixel);
    }
    expect(await summary.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), pressedPoint)).toBe(true);
    await page.mouse.up();
    await expect(panel.getByLabel('Package purpose', { exact: true })).toBeVisible();
    const recent = page.locator('.recent-work > summary');
    await recent.focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('list', { name: 'Recent local investigation work' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('.recent-work')).not.toHaveAttribute('open');
    const search = page.getByRole('region', { name: 'Search saved work', exact: true });
    for (const width of [320, 390, 1024, 1280, 2560]) for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await useTheme(page, theme);
      await search.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      await expect(search.getByRole('searchbox')).toBeVisible();
      if (captureVisualEvidenceEnabled()) { await search.screenshot({ path: testInfo.outputPath(`idle-search-${width}-${theme}.png`) }); }
    }
  } finally { release(); await page.mouse.up(); }
});

test('an explicitly selected local folder uses the ZIP review without importing or ignoring unlisted files', async ({ page }, testInfo) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  const target = testInfo.outputPath('selected-evidence');
  await mkdir(dirname(target), { recursive: true });
  await writeInvestigationFolder(target, { workflow: 'Selected files', configurationDigestSha256: null, artifacts: [
    { content: '{"source":"retained exactly"}\n', source: { identity: 'Independent declaration', observedAt: null } },
  ] }, NOW, '2.4.0');
  const input = panel.getByLabel('Review evidence folder', { exact: true });
  await input.setInputFiles(target);
  const heading = panel.getByRole('heading', { name: 'Evidence folder review', exact: true });
  await expect(heading).toBeFocused();
  await expect(panel).toContainText('Every file matches its manifest');
  await panel.getByRole('button', { name: 'View artifact-1', exact: true }).click();
  await expect(panel.locator('pre')).toContainText('retained exactly');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await panel.getByRole('button', { name: 'Close package review', exact: true }).click();
  await expect(input).toBeFocused();
  await writeFile(`${target}/unexpected.txt`, 'not selected evidence');
  await input.setInputFiles(target);
  await expect(panel.getByRole('alert')).toContainText('unexpected entry path');
  await expect(heading).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
});

test('folder export uses direct activation and read-back verification, with a ZIP fallback when access is unavailable', async ({ page }) => {
  const panel = await openPackages(page), before = await readBrowserLocalCollection(page, 'cases');
  await panel.locator('.create-package > summary').click();
  await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles({ name: 'selected.png', mimeType: 'image/png', buffer: Buffer.from([0, 255, 128, 1]) });
  const native = await page.evaluate(() => typeof Reflect.get(window, 'showDirectoryPicker') === 'function');
  const write = panel.getByRole('button', { name: 'Write new evidence folder', exact: true });
  if (!native) {
    await expect(write).toHaveCount(0);
    await expect(panel).toContainText('extract the downloaded ZIP');
    await expect(panel.getByRole('button', { name: 'Download private package', exact: true })).toBeEnabled();
  } else {
    const parentName = await page.evaluate(async () => {
      const name = `evidence-export-fixture-${crypto.randomUUID()}`;
      const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
      Object.defineProperty(window, 'folderPickerProbe', { configurable: true, value: { calls: 0, active: false, mode: '' } });
      Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: async (options: { mode: string }) => {
        const probe = Reflect.get(window, 'folderPickerProbe'); probe.calls++; probe.active = navigator.userActivation.isActive; probe.mode = options.mode;
        return parent;
      } });
      return name;
    });
    try {
      await write.focus(); await page.keyboard.press('Enter');
      await expect(panel.getByRole('status')).toContainText('verified 1 file by reading it back');
      await expect(write).toBeFocused();
      const result = await page.evaluate(async name => {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
        const children: FileSystemHandle[] = []; for await (const entry of root.values()) children.push(entry);
        if (children.length !== 1 || children[0]!.kind !== 'directory') throw new Error('Expected exactly one output child.');
        const child = children[0] as FileSystemDirectoryHandle;
        const manifest = JSON.parse(await (await (await child.getFileHandle('manifest.json')).getFile()).text());
        const file = await (await (await child.getDirectoryHandle('artifacts')).getFileHandle('artifact-1')).getFile();
        return { name: child.name, bytes: [...new Uint8Array(await file.arrayBuffer())], manifest, probe: Reflect.get(window, 'folderPickerProbe') };
      }, parentName);
      expect(result.bytes).toEqual([0, 255, 128, 1]); expect(result.manifest.artifacts[0].source.observedAt).toBeNull();
      expect(result.probe).toEqual({ calls: 1, active: true, mode: 'readwrite' });
      // Hold a real payload close after it commits, then cancel before the
      // completion manifest. No production writer or verifier is replaced.
      await page.evaluate(() => {
        const create = FileSystemFileHandle.prototype.createWritable;
        let release!: () => void;
        const held = new Promise<void>(resolve => { release = resolve; });
        const probe = { entered: false, release, restore: () => { FileSystemFileHandle.prototype.createWritable = create; } };
        Reflect.set(window, 'interruptedFolderWrite', probe);
        FileSystemFileHandle.prototype.createWritable = async function(options) {
          const stream = await create.call(this, options);
          if (this.name === 'artifact-1') {
            probe.restore();
            const close = stream.close.bind(stream);
            Object.defineProperty(stream, 'close', { value: async () => { await close(); probe.entered = true; await held; } });
          }
          return stream;
        };
      });
      await write.click();
      await expect.poll(() => page.evaluate(() => Reflect.get(window, 'interruptedFolderWrite').entered)).toBe(true);
      await panel.getByRole('button', { name: 'Cancel export', exact: true }).click();
      await page.evaluate(() => Reflect.get(window, 'interruptedFolderWrite').release());
      await expect(panel.getByRole('alert')).toContainText('private partial output');
      await expect(panel.getByRole('alert')).toContainText('inspect or remove it before another export');
      await expect(write).toBeEnabled();
      await expect(panel.getByRole('status', { includeHidden: true })).toHaveText('');
      const partial = await page.evaluate(async ({ name, complete }) => {
        const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
        const children: FileSystemDirectoryHandle[] = [];
        for await (const item of parent.values()) if (item.kind === 'directory') children.push(item as FileSystemDirectoryHandle);
        const unfinished = children.filter(child => child.name !== complete);
        if (children.length !== 2 || unfinished.length !== 1) throw new Error('Expected one complete and one interrupted child.');
        const child = unfinished[0]!;
        const names: string[] = []; for await (const item of child.values()) names.push(item.name);
        const file = await (await (await child.getDirectoryHandle('artifacts')).getFileHandle('artifact-1')).getFile();
        const original = await parent.getDirectoryHandle(complete);
        return { names, bytes: [...new Uint8Array(await file.arrayBuffer())],
          previousManifest: JSON.parse(await (await (await original.getFileHandle('manifest.json')).getFile()).text()) };
      }, { name: parentName, complete: result.name });
      expect(partial.names).toEqual(['artifacts']); expect(partial.bytes).toEqual([0, 255, 128, 1]);
      expect(partial.previousManifest).toEqual(result.manifest);
    } finally { await page.evaluate(async name => {
      const probe = Reflect.get(window, 'interruptedFolderWrite'); probe?.release(); probe?.restore();
      await (await navigator.storage.getDirectory()).removeEntry(name, { recursive: true });
    }, parentName); }
  }
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
});

test('inline package review exposes all JSON text and actual PNG pixels without executing file content', async ({ page }, testInfo) => {
  const panel = await openPackages(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });
  const { manifestBytes, screenshot, dom } = captureReviewFixture();
  const hostileText = JSON.stringify({ html: '<script>window.sourceExecuted=true</script><a href="https://external.invalid/">External link</a>',
    text: 'x'.repeat(70_000), final: 'Last content remains reachable' });
  const built = await makePackage([
    { content: hostileText }, { content: screenshot, mediaType: 'image/png' },
    { content: manifestBytes, mediaType: 'application/json' }, { content: dom, mediaType: 'application/json' },
    { content: new TextEncoder().encode('<svg><script>window.sourceExecuted=true</script></svg>'), mediaType: 'application/octet-stream' },
  ]);
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
  await expect(panel.getByRole('region', { name: 'Capture attachment checks', exact: true })).toContainText('bytes match artifact-2');
  await expect(panel.getByRole('region', { name: 'Capture attachment checks', exact: true })).toContainText('bytes match artifact-4');
  const textTrigger = panel.getByRole('button', { name: 'View artifact-1', exact: true });
  await textTrigger.focus(); await page.keyboard.press('Enter');
  const textReview = panel.getByRole('region', { name: 'Inline review of artifact-1', exact: true });
  await expect(textReview).toBeFocused();
  await expect(textReview.locator('pre')).toContainText('<script>window.sourceExecuted=true</script>');
  await expect(textReview.locator('script, a')).toHaveCount(0);
  const scroller = textReview.getByRole('region', { name: 'artifact-1 text', exact: true });
  await scroller.focus(); await page.keyboard.press('PageDown');
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await textReview.getByRole('button', { name: 'Next text part' }).click();
  await textReview.getByRole('button', { name: 'Next text part' }).click();
  await expect(textReview.locator('pre')).toContainText('Last content remains reachable');
  await expect(textReview.getByRole('button', { name: 'Next text part' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Close inline review artifact-1', exact: true }).click();
  await expect(textTrigger).toBeFocused();
  await panel.getByRole('button', { name: 'View artifact-2', exact: true }).click();
  const image = panel.getByRole('img', { name: 'Selected screenshot artifact-2, 32 by 32 pixels', exact: true });
  await expect(image).toBeVisible();
  expect(await image.locator('canvas').evaluate(element => Array.from((element as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 32, 32).data)))
    .toEqual(expectedIconPixels());
  await expect(panel.getByRole('button', { name: 'View artifact-5', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(window, 'sourceExecuted'))).toBeUndefined();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await image.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
      if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`package-review-${theme}-${width}.png`) }); }
    }
  }
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(requests).toEqual([]);
  await panel.getByRole('button', { name: 'Close package review', exact: true }).click();
  await expect(image).toHaveCount(0);
});

test('oversized decoded images are rejected before native decoding while verified bytes remain downloadable', async ({ page }) => {
  await page.addInitScript(() => {
    const decode = window.createImageBitmap;
    let calls = 0;
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) => { calls++; return Reflect.apply(decode, window, args); }) as typeof createImageBitmap;
    Object.defineProperty(window, 'imageDecodeCount', { get: () => calls });
  });
  const panel = await openPackages(page);
  const { screenshot } = captureReviewFixture();
  const large = Buffer.from(screenshot); large.writeUInt32BE(100_000, 16);
  const built = await makePackage([{ content: large, mediaType: 'image/png' }]);
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
  await panel.getByRole('button', { name: 'View artifact-1', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('The original file is unchanged.');
  expect(await page.evaluate(() => Reflect.get(window, 'imageDecodeCount'))).toBe(0);
  await expect(panel.getByRole('img')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Download artifact-1', exact: true })).toBeEnabled();
});

test('selected JSON and opaque files round-trip without requests, redaction or automatic retention', async ({ page }) => {
  const panel = await openPackages(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(new URL(request.url()).pathname); });
  await panel.getByText('Create a package from files', { exact: true }).click();
  const bytes = Buffer.from([0, 255, 128, 13, 10]);
  await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles([
    { name: 'evidence.json', mimeType: 'application/json', buffer: Buffer.from('{"selected":"retained exactly"}\n') },
    { name: 'capture.png', mimeType: 'image/png', buffer: bytes },
  ]);
  await panel.getByLabel('Declared source for capture.png, selection 2', { exact: true }).fill('Analyst-supplied capture');
  const downloadPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download private package' }).click();
  const downloaded = await downloadPromise;
  const archive = Buffer.concat(await (await downloaded.createReadStream()).toArray());
  const inspected = await inspectInvestigationPackage(archive);
  expect(inspected.identityVerified).toBe(true);
  expect(inspected.contents.get('artifact-2')).toEqual(new Uint8Array(bytes));
  expect(new TextDecoder().decode(inspected.contents.get('artifact-1'))).toBe('{"selected":"retained exactly"}\n');
  expect(inspected.manifest).not.toHaveProperty('filenames');
  expect(JSON.stringify(inspected.manifest)).not.toMatch(/evidence\.json|capture\.png|retained exactly/u);
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(archive));
  await expect(panel.getByRole('heading', { name: 'Evidence package review' })).toBeFocused();
  await expect(panel.getByText('Every file matches its manifest')).toBeVisible();
  await expect(panel.getByText('Analyst-supplied capture', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'View artifact-1', exact: true })).toBeEnabled();
  await expect(panel.getByRole('button', { name: 'View artifact-2', exact: true })).toBeEnabled();
  await expect(panel.getByRole('region', { name: /Inline review/u })).toHaveCount(0);
  const restoredPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download artifact-2', exact: true }).click();
  const restored = await restoredPromise;
  expect(restored.suggestedFilename()).toBe('artifact-2.bin');
  expect(Buffer.concat(await (await restored.createReadStream()).toArray())).toEqual(bytes);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(requests).toEqual([]);
  await panel.getByRole('button', { name: 'Close package review' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { name: 'Evidence package review' })).toHaveCount(0);
  await expect(panel.getByLabel('Review evidence package', { exact: true })).toBeFocused();
});

test('duplicate filenames retain separate accessible source fields and removal controls', async ({ page }) => {
  const panel = await openPackages(page);
  await panel.getByText('Create a package from files', { exact: true }).click();
  await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles([
    { name: 'evidence.json', mimeType: 'application/json', buffer: Buffer.from('{"copy":1}') },
    { name: 'evidence.json', mimeType: 'application/json', buffer: Buffer.from('{"copy":2}') },
  ]);
  await panel.getByLabel('Declared source for evidence.json, selection 1', { exact: true }).fill('First capture');
  const retained = panel.getByLabel('Declared source for evidence.json, selection 2', { exact: true });
  await retained.fill('Second capture');
  await panel.getByRole('button', { name: 'Remove evidence.json, selection 1', exact: true }).click();
  await expect(retained).toHaveValue('Second capture');
  await expect(panel.getByLabel('Declared source for evidence.json, selection 1', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Remove evidence.json, selection 2', exact: true })).toBeEnabled();
  await expect(panel.getByRole('button', { name: 'Remove evidence.json, selection 2', exact: true })).toBeFocused();
});

for (const firstUse of [false, true]) test(`workspace package review preserves drafts across ${firstUse ? 'first-use' : 'returning'} workspace import`, async ({ page }) => {
  if (firstUse) {
    await migrateLegacyBrowserData(page, {}, { clearStorage: true, destination: '/dashboard' });
    await page.getByRole('button', { name: /Import existing work/u }).click();
  } else await openPackages(page);
  const panel = page.getByRole('region', { name: 'Package and review evidence files' });
  await panel.getByText('Create a package from files', { exact: true }).click();
  await panel.getByLabel('Package purpose', { exact: true }).fill('Unfinished handoff draft');
  await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles({ name: 'draft.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  const before = await readBrowserLocalCollection(page, 'cases');
  const incoming = createCase({ domain: 'imported.example' }, NOW);
  const workspace = await buildWorkspaceArchive({ cases: [incoming] }, { generatedAt: NOW });
  const built = await makePackage([{ content: JSON.stringify(workspace) }]);
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
  await expect(panel.getByRole('button', { name: 'Review workspace artifact-1' })).toBeVisible();
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await panel.getByRole('button', { name: 'Review workspace artifact-1' }).click();
  await expect(page.getByRole('heading', { name: 'Choose saved data to add' })).toBeVisible();
  await expect(page.getByRole('heading', { name: firstUse ? 'Import a workspace' : 'Back up or move saved work', exact: true })).toBeFocused();
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await page.getByRole('button', { name: 'Add selected data', exact: true }).click();
  const expectedDomains = firstUse ? ['imported.example'] : ['existing.example', 'imported.example'];
  const after = await readBrowserLocalCollection(page, 'cases', { minimumRecords: expectedDomains.length, minimumRevision: before.manifest.revision + 1 });
  expect(after.records.map(record => record.value.domain).sort()).toEqual(expectedDomains);
  await expect(page.locator('.workspace-archive .status')).toContainText('Added backup data');
  await expect(page.locator('.workspace-archive .status')).toBeFocused();
  await expect(panel.getByRole('heading', { name: 'Evidence package review' })).toBeVisible();
  await expect(panel.getByLabel('Package purpose', { exact: true })).toHaveValue('Unfinished handoff draft');
  await expect(panel.getByLabel('Declared source for draft.json, selection 1', { exact: true })).toBeVisible();
});

test('every entry is reachable and failed identities never expose a download or workspace action', async ({ page }) => {
  const panel = await openPackages(page);
  const built = await makePackage(Array.from({ length: 10 }, (_, index) => ({ content: new Uint8Array([index]), source: { identity: `Source ${index + 1}`, observedAt: null } })));
  const files = unzipSync(built.bytes);
  files['artifacts/artifact-10'] = new Uint8Array([99]);
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(zipSync(files)));
  await expect(panel.getByText('Some files were rejected')).toBeVisible();
  await expect(panel.locator('.review-entries > li')).toHaveCount(8);
  await panel.getByRole('button', { name: 'Next entries' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { name: 'artifact-10', exact: true })).toBeVisible();
  await expect(panel.locator('.review-entries > li')).toHaveCount(2);
  const rejected = panel.locator('.review-entries > li').filter({ has: page.getByRole('heading', { name: 'artifact-10', exact: true }) });
  await expect(rejected.getByText('Rejected', { exact: true })).toBeVisible();
  await expect(rejected.getByRole('button')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Previous entries' }).click();
  await expect(panel.getByRole('heading', { name: 'artifact-1', exact: true })).toBeVisible();
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles({ name: 'invalid.zip', mimeType: 'application/zip', buffer: Buffer.alloc(32, 1) });
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Evidence package review' })).toHaveCount(0);
});

test('cancelling or leaving a held package worker cannot reveal an old selection', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Worker.prototype.postMessage;
    const terminate = Worker.prototype.terminate;
    const held = new Set<Worker>();
    let stopped = 0;
    Worker.prototype.postMessage = function (message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
      const value = message as { kind?: unknown; input?: { file?: unknown } } | null;
      if (value?.kind === 'inspect' && value.input?.file instanceof Blob) { held.add(this); return; }
      return Reflect.apply(original, this, options === undefined ? [message] : [message, options]);
    };
    Worker.prototype.terminate = function () { if (held.delete(this)) stopped++; return terminate.call(this); };
    Object.defineProperty(window, '__packageWorkerProbe', { value: { snapshot: () => ({ held: held.size, stopped }) } });
  });
  const panel = await openPackages(page);
  const built = await makePackage([{ content: '{}' }]);
  const probe = () => page.evaluate(() => (window as unknown as { __packageWorkerProbe: { snapshot(): { held: number; stopped: number } } }).__packageWorkerProbe.snapshot());
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
  await expect.poll(probe).toEqual({ held: 1, stopped: 0 });
  await expect(panel.getByRole('heading', { name: 'Evidence package review' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Cancel package processing' }).click();
  await expect.poll(probe).toEqual({ held: 0, stopped: 1 });
  await expect(panel.getByLabel('Review evidence package', { exact: true })).toBeFocused();
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
  await expect.poll(probe).toEqual({ held: 1, stopped: 1 });
  await page.locator('a[href="/lookup"]:visible').first().click();
  await expect(page).toHaveURL('/lookup');
  await expect.poll(probe).toEqual({ held: 0, stopped: 2 });
});

test('package composition and review retain usable controls at supported widths in both themes', async ({ page }, testInfo) => {
  const panel = await openPackages(page);
  const built = await makePackage([{ content: '{}', source: { identity: 'Source '.repeat(30), observedAt: null } }, { content: new Uint8Array([0, 255]), mediaType: 'image/png' }]);
  await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(asFile(built.bytes));
  await expect(panel.getByRole('heading', { name: 'Evidence package review' })).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 320, height: 700 }]) {
      await page.setViewportSize(viewport);
      const heading = panel.getByRole('heading', { name: 'Evidence package review' });
      await heading.focus();
      await expect(heading).toBeFocused();
      await expectNoHorizontalOverflow(page);
      const control = panel.getByRole('button', { name: 'Download artifact-2', exact: true });
      await control.focus();
      await expect(control).toBeInViewport();
      if (captureVisualEvidenceEnabled()) { await testInfo.attach(`package-review-${theme}-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' }); }
      const create = panel.getByText('Create a package from files', { exact: true });
      await create.click();
      await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles({ name: 'selected-long-evidence-filename.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
      const source = panel.getByLabel(/^Declared source for selected-long-evidence-filename\.json, selection \d+$/u);
      await panel.getByLabel('Choose evidence files', { exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(source).toBeFocused();
      await expect(source).toBeInViewport();
      await source.fill('Selected source');
      await expect(source).toBeInViewport();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await testInfo.attach(`package-create-${theme}-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' }); }
      await panel.getByRole('button', { name: /^Remove selected-long-evidence-filename\.json, selection \d+$/u }).click();
      await create.click();
    }
  }
});

for (const encrypted of [false, true]) test(`a full per-file ${encrypted ? 'encrypted' : 'ordinary'} package payload remains usable through the browser worker without losing any file bytes`, async ({ page, browserName }, testInfo) => {
  test.slow();
  const panel = await openPackages(page);
  const sourcePath = testInfo.outputPath('capacity.bin');
  const packagePath = testInfo.outputPath(encrypted ? 'capacity.wlep' : 'capacity.zip');
  const passphrase = 'maximum package fixture passphrase';
  const source = new Uint8Array(MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES);
  source[0] = 255; source[source.length - 1] = 127;
  await writeFile(sourcePath, source, { flag: 'wx' });
  try {
    await panel.getByText('Create a package from files', { exact: true }).click();
    await panel.getByLabel('Choose evidence files', { exact: true }).setInputFiles(sourcePath);
    if (encrypted) {
      await panel.getByRole('checkbox', { name: 'Encrypt package download', exact: true }).check();
      await panel.getByLabel('Package passphrase', { exact: true }).fill(passphrase);
      await panel.getByLabel('Confirm package passphrase', { exact: true }).fill(passphrase);
    }
    const memory = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    const before = memory ? await memory.send('Runtime.getHeapUsage') : null;
    const probe = await page.evaluateHandle(() => {
      const startedAt = performance.now();
      let frames = 0;
      let animation = 0;
      const next = () => { frames++; animation = requestAnimationFrame(next); };
      animation = requestAnimationFrame(next);
      const tasks: number[] = [];
      const observer = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => { for (const item of list.getEntries()) tasks.push(item.duration); }) : null;
      observer?.observe({ type: 'longtask' });
      return { finish: () => {
        cancelAnimationFrame(animation);
        for (const item of observer?.takeRecords() ?? []) tasks.push(item.duration);
        observer?.disconnect();
        return { elapsedMs: performance.now() - startedAt, animationFrames: frames, mainThreadLongTasks: observer ? tasks : null };
      } };
    });
    try {
      const downloadPromise = page.waitForEvent('download');
      await panel.getByRole('button', { name: 'Download private package' }).click();
      const download = await downloadPromise;
      await download.saveAs(packagePath);
      await expect(panel.getByRole('status')).toContainText('1 unchanged file for download');
      await panel.getByLabel('Review evidence package', { exact: true }).setInputFiles(packagePath);
      if (encrypted) {
        await panel.getByLabel('Unlock package passphrase', { exact: true }).fill(passphrase);
        await panel.getByRole('button', { name: 'Unlock evidence package', exact: true }).click();
      }
      const reviewed = panel.getByRole('heading', { name: 'Evidence package review', exact: true });
      // Capacity work has the worker's bounded lifecycle, not a small-control assertion deadline.
      await expect(reviewed.or(panel.getByRole('alert'))).toBeVisible({ timeout: BROWSER_WORKER_OPERATION_TIMEOUT_MS });
      await expect(panel.getByRole('alert')).toHaveCount(0);
      await expect(reviewed).toBeVisible();
      if (encrypted) await expect(panel).toContainText('Encrypted container authenticated');
      await expect(panel.getByText('Every file matches its manifest')).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Download artifact-1', exact: true })).toBeEnabled();
      const restoredPromise = page.waitForEvent('download');
      await panel.getByRole('button', { name: 'Download artifact-1', exact: true }).click();
      const restored = await restoredPromise;
      const restoredBytes = Buffer.concat(await (await restored.createReadStream()).toArray());
      expect(restoredBytes.equals(Buffer.from(source))).toBe(true);
      const result = await probe.evaluate(value => value.finish());
      const after = memory ? await memory.send('Runtime.getHeapUsage') : null;
      await testInfo.attach('package-capacity-measurement', { body: JSON.stringify({
        ...result, bytes: source.byteLength, encrypted, browserName, heapBeforeBytes: before?.usedSize ?? null, heapAfterBytes: after?.usedSize ?? null,
        scope: 'one production browser build, main JavaScript isolate snapshots, not peak or worker/process memory',
        memoryAvailability: memory ? 'Chromium protocol snapshots' : 'unavailable in this engine',
        timingAcceptance: 'informational; includes browser, download and test-host work',
      }), contentType: 'application/json' });
      expect(result.animationFrames).toBeGreaterThan(0);
      await expectNoHorizontalOverflow(page);
    } finally { await probe.evaluate(value => value.finish()); await probe.dispose(); await memory?.detach(); }
  } finally { await rm(sourcePath, { force: true }); await rm(packagePath, { force: true }); }
});
