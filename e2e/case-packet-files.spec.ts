import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { caseRecord, openCaseResponseWorkspace, openSeededTimelineCase } from './case-test-fixtures';
import { currentActionFixture, openPacketWizardStep } from './case-response-fixtures';
import { openRetainedFiles, storedFiles } from './case-attachment-fixtures';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, reopenDisclosureAtOnce, useTheme } from './helpers';
import { inspectInvestigationPackage } from '../packages/investigation/investigation-package.mts';
import { decryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';

const original = Buffer.from('{"observation":"Exact recipient fixture bytes","markings":["TLP:AMBER"],"email":"private-fixture-value"}\n');
async function prepareReview(page: Page) {
  const now = '2000-01-03T00:00:00.000Z'; await page.clock.setFixedTime(now);
  const record = caseRecord({ id: 'recipient-files', domain: 'recipient-files.example', actions: [currentActionFixture({
    id: 'recipient-action', type: 'internal_review', recipient: 'Internal review desk', contactSource: 'Analyst supplied', routeObservedAt: now,
    contactLimitations: [], dueAt: null, targetState: 'ready_for_review', reference: null, followUpAt: null, outcome: null, createdAt: now, updatedAt: now,
  })] });
  await openSeededTimelineCase(page, record.domain, [record]);
  const files = await openRetainedFiles(page);
  await files.getByLabel('Choose original files', { exact: true }).setInputFiles([
    { name: 'selected.json', mimeType: 'application/json', buffer: original },
    { name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"other":"not selected"}') },
  ]);
  await files.getByLabel('Source', { exact: true }).fill('Recipient fixture source');
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files.getByRole('button', { name: 'Download original selected.json', exact: true })).toBeVisible();
  const before = await readBrowserLocalCollection(page, 'cases');
  const selected = before.records[0]!.value.attachments!.find(file => file.fileName === 'selected.json')!;
  const workspace = await openCaseResponseWorkspace(page, '', 'advanced', 'Response');
  const packet = workspace.locator('details[id^="case-response-preflight-"]'); await packet.locator(':scope > summary').click();
  await packet.getByLabel('Abuse category', { exact: true }).fill('Review');
  await packet.getByLabel('Affected party', { exact: true }).fill('Example organisation');
  await packet.getByLabel('Observed at', { exact: true }).fill('2000-01-03T00:00');
  await packet.getByLabel(/Exact abusive HTTP/).fill('https://recipient-files.example/page');
  await packet.getByLabel('Observed harm', { exact: true }).fill('A source-qualified observation for manual review.');
  await openPacketWizardStep(packet, 'Review');
  const reference = packet.getByRole('group', { name: 'Optional integrity-checked capture reference', exact: true });
  await reference.getByLabel('Label', { exact: true }).fill('selected.json');
  await reference.getByLabel('Captured at', { exact: true }).fill('2000-01-03T00:00');
  await reference.getByLabel('SHA-256 digest', { exact: true }).fill(selected.digestSha256.slice(7));
  await packet.getByText('Prepare original files separately · 2 retained references', { exact: true }).click();
  const review = packet.getByRole('region', { name: 'Recipient file preparation', exact: true });
  return { packet, reference, review, before, selected };
}

async function changeStoredFile(page: Page, bytes: readonly number[], kind: 'remove' | 'corrupt') {
  await page.evaluate(async ({ bytes, kind }) => {
    const request = indexedDB.open('whoisleuth-browser-data-v1');
    const database = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const transaction = database.transaction('files', 'readwrite'), store = transaction.objectStore('files'), rows = store.getAll();
      let found = false;
      rows.onsuccess = () => {
        for (const row of rows.result) {
          const content = new Uint8Array(row.payload);
          if (content.length !== bytes.length || !content.every((value, index) => value === bytes[index])) continue;
          found = true;
          if (kind === 'remove') store.delete(row.key); else store.put({ ...row, payload: new Uint8Array(content.length).fill(65).buffer });
        }
      };
      await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error); });
      if (!found) throw new Error('Synthetic file was not present.');
    } finally { database.close(); }
  }, { bytes: [...bytes], kind });
}

test('recipient file preparation distinguishes references from verified bytes and exports only deliberate selections', async ({ page }, testInfo) => {
  const { packet, reference, review, before, selected } = await prepareReview(page);
  const first = review.getByRole('checkbox', { name: /^selected\.json/ }), other = review.getByRole('checkbox', { name: /^other\.json/ });
  await expect(review).toContainText('1 packet capture reference without an exact retained-file match');
  await expect(first).toBeEnabled(); await expect(other).toBeEnabled();
  await expect(review.getByRole('button', { name: 'Check selected originals', exact: true })).toBeDisabled();
  await reference.getByLabel('Byte length', { exact: true }).fill(String(selected.byteLength + 1));
  await expect(review).toContainText('without an exact retained-file match');
  await reference.getByLabel('Byte length', { exact: true }).fill(String(selected.byteLength));
  await expect(review).not.toContainText('without an exact retained-file match');
  await expect(review.getByText('1 exact packet capture reference', { exact: true })).toBeVisible();
  await changeStoredFile(page, [...Buffer.from('{"other":"not selected"}')], 'remove');
  const bodies = await storedFiles(page);
  await first.check();
  await expect(review.getByRole('button', { name: 'Download private package', exact: true })).toHaveCount(0);
  await review.getByRole('button', { name: 'Check selected originals', exact: true }).click();
  await expect(review.getByRole('status', { name: 'Recipient original-file check', exact: true })).toContainText('1 reference · 1 verified · 0 missing · 0 unverified');
  const fileRow = review.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: /^selected\.json/u }) });
  await expect(fileRow).toContainText('Sharing metadata: not checked');
  await review.getByRole('button', { name: 'Check selected JSON sharing metadata', exact: true }).click();
  await expect(fileRow).toContainText('TLP:AMBER');
  await expect(review.getByRole('status', { name: 'Original-file sharing metadata' })).toContainText('1 of 1 selected files');
  await expect(review).not.toContainText('private-fixture-value');
  await expect(review.locator('.check-context time')).toHaveAttribute('datetime', '2000-01-03T00:00:00.000Z');
  await expect(review.locator('.check-comparison')).toHaveCount(0);
  await expect(other).toHaveAccessibleName(/Not checked/u);
  await other.check();
  await expect(fileRow).toContainText('Sharing metadata: not checked');
  await expect(review.getByRole('button', { name: 'Download private package', exact: true })).toHaveCount(0);
  await page.clock.setFixedTime('2000-01-03T00:01:00.000Z');
  await review.getByRole('button', { name: 'Check all Case originals', exact: true }).click();
  await expect(review.getByRole('status', { name: 'Recipient original-file check', exact: true })).toContainText('1 verified · 1 missing · 0 unverified');
  await expect(review.locator('.check-context time')).toHaveAttribute('datetime', '2000-01-03T00:01:00.000Z');
  await expect(review.locator('.check-comparison')).toContainText('identical references rechecked: 1; changed results: 0; newly checked: 1; earlier references not rechecked: 0');
  await expect(first).toBeChecked(); await expect(other).toBeChecked();
  await expect(other).toHaveAccessibleName(/Missing bytes/u);
  await expect(review.getByRole('button', { name: 'Download private package', exact: true })).toHaveCount(0);
  await other.uncheck(); await expect(review).toContainText('1 selected · 1 not selected');
  const download = page.waitForEvent('download');
  await review.getByRole('button', { name: 'Download private package', exact: true }).click();
  const result = await download, inspected = await inspectInvestigationPackage(await readFile((await result.path())!));
  expect(inspected.identityVerified).toBe(true); expect(inspected.entries).toHaveLength(1);
  expect(Buffer.from(inspected.contents.get('artifact-1')!)).toEqual(original);
  expect(inspected.manifest.artifacts[0]).toMatchObject({ contentDigestSha256: selected.digestSha256, source: { identity: selected.source, observedAt: selected.observedAt } });
  for (const excluded of ['recipient-files.example', 'Internal review desk', 'other.json', 'selected.json']) expect(JSON.stringify(inspected.manifest)).not.toContain(excluded);
  await expect(packet.getByRole('button', { name: 'Continue to record delivery' })).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before); expect(await storedFiles(page)).toEqual(bodies);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 }); await expectNoHorizontalOverflow(page);
      const layout = await review.evaluate(element => {
        const describe = (node: Element) => { const box = node.getBoundingClientRect(); const css = getComputedStyle(node); return { tag: node.tagName, class: node.className, left: box.left, right: box.right, width: box.width, grid: css.gridTemplateColumns, minWidth: css.minWidth, overflow: css.overflowX }; };
        const ancestors = []; for (let node: Element | null = element; node; node = node.parentElement) ancestors.push(describe(node));
        return { ancestors, viewport: innerWidth };
      });
      expect(layout.ancestors[0]!.right, JSON.stringify(layout)).toBeLessThanOrEqual(layout.viewport);
    }
    await page.setViewportSize({ width: theme === 'light' ? 320 : 1280, height: 900 });
    const check = review.getByRole('button', { name: 'Check all Case originals', exact: true });
    await check.focus(); await expect(check).toBeFocused();
    expect(await check.evaluate(element => { const box = element.getBoundingClientRect(); const navigation = document.querySelector('.case-sections')!.getBoundingClientRect(); return box.top > navigation.bottom && box.bottom < innerHeight; })).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`recipient-files-${theme}.png`) });
    expect((await new AxeBuilder({ page }).include('.packet-files').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
  }
  await changeStoredFile(page, [...original], 'corrupt');
  await page.clock.setFixedTime('2000-01-03T00:02:00.000Z');
  await review.getByRole('button', { name: 'Check selected originals', exact: true }).click();
  await expect(review.getByRole('status', { name: 'Recipient original-file check', exact: true })).toContainText('0 verified · 0 missing · 1 unverified');
  await expect(review.locator('.check-comparison')).toContainText('identical references rechecked: 1; changed results: 1; newly checked: 0; earlier references not rechecked: 1');
  await expect(review).toContainText('Check result changed: verified → unverified');
  await expect(other).toHaveAccessibleName(/Not checked/u);
  await expect(first).toHaveAccessibleName(/Unverified bytes/u);
  await expect(review.getByRole('button', { name: 'Download private package', exact: true })).toHaveCount(0);
  await reference.getByLabel('Label', { exact: true }).fill('Changed capture declaration');
  await expect(first).toHaveAccessibleName(/Not checked/u); await expect(first).not.toBeChecked();
  await expect(review.locator('.check-context, .check-comparison')).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
});

test('downloads the exact packet with only checked originals and reads it in a clean recipient workspace', async ({ page, browser }, testInfo) => {
  const { packet, reference, before, selected } = await prepareReview(page);
  await reference.getByLabel('Byte length', { exact: true }).fill(String(selected.byteLength));
  await openPacketWizardStep(packet, 'Export and record');
  await packet.getByText('Package response packet with selected originals', { exact: true }).click();
  const review = packet.getByRole('region', { name: 'Recipient file preparation', exact: true });
  const summary = review.getByRole('region', { name: 'Recipient package contents', exact: true });
  const download = review.getByRole('button', { name: 'Download private package', exact: true });
  const prepare = review.getByRole('button', { name: 'Prepare exact packet copy', exact: true });
  const named = review.getByRole('checkbox', { name: /^selected\.json/u });
  const unrelated = review.getByRole('checkbox', { name: /^other\.json/u });
  await unrelated.check();
  await review.getByRole('button', { name: 'Check selected originals', exact: true }).click();
  await expect(review.getByRole('status', { name: 'Recipient original-file check' })).toContainText('1 verified');
  await expect(download).toHaveCount(0);
  await prepare.focus(); await prepare.press('Enter');
  await expect(review.getByRole('button', { name: 'Refresh exact packet copy', exact: true })).toBeFocused();
  await expect(summary).toContainText('Draft packet');
  await expect(summary).toContainText('Internal review desk');
  const references = summary.getByRole('list', { name: 'Packet file references', exact: true });
  await expect(references).toContainText('selected.json · No matching file selected for this package');
  await expect(summary.getByRole('status')).toContainText('0 of 1 packet file references matched · 1 selected file');
  await summary.getByText('Selected files with no reference in the packet', { exact: true }).click();
  await expect(summary.getByText('other.json', { exact: true })).toBeVisible();
  await expect(download).toBeEnabled();
  await expect(named).not.toBeChecked();
  await unrelated.uncheck(); await named.check();
  await expect(summary).toHaveCount(0); // The newly selected original has not been checked.
  await review.getByRole('button', { name: 'Check selected originals', exact: true }).click();
  await expect(references).toContainText('Matches SHA-256 and byte length');
  await expect(summary.getByRole('status')).toContainText('1 of 1 packet file references matched');
  await expect(summary.getByText('Selected files with no reference in the packet', { exact: true })).toHaveCount(0);
  const listed = summary.getByRole('list', { name: 'Selected original files' }).getByRole('listitem');
  await expect(listed).toHaveCount(1); await expect(listed).toContainText('selected.json');
  const firstDigest = await summary.locator('code').textContent();
  expect(firstDigest).toMatch(/^[0-9a-f]{64}$/u);
  let observedDownloads = 0;
  page.on('download', () => { observedDownloads++; });
  await review.getByText('Check the delivery size limit', { exact: true }).click();
  const maximum = review.getByLabel('Maximum package size in bytes', { exact: true });
  const measure = review.getByRole('button', { name: 'Measure selected package', exact: true });
  const sizeStatus = review.getByRole('status', { name: 'Prepared package size', exact: true });
  await maximum.fill('1');
  await measure.click(); await expect(sizeStatus).toHaveText(/^ZIP: [\d,]+ bytes · over the 1 byte limit\.$/u);
  await page.clock.setFixedTime('2000-01-03T00:01:00.000Z');
  await review.getByRole('button', { name: 'Refresh exact packet copy', exact: true }).click();
  await expect(summary.locator('code')).not.toHaveText(firstDigest!);
  const expectedDigest = await summary.locator('code').textContent();
  expect(expectedDigest).toMatch(/^[0-9a-f]{64}$/u);
  await expect(sizeStatus).toHaveCount(0);
  await expect(maximum).toHaveValue('1');
  await download.click(); await expect(review.getByRole('alert')).toContainText('Nothing was downloaded; no files were omitted.');
  expect(observedDownloads).toBe(0);
  await maximum.fill('10000000');
  const passphrase = 'synthetic recipient test passphrase';
  await review.getByLabel('Encrypt package download', { exact: true }).check();
  await review.getByLabel('Package passphrase', { exact: true }).fill(passphrase);
  await review.getByLabel('Confirm package passphrase', { exact: true }).fill(passphrase);
  await measure.click(); await expect(sizeStatus).toHaveText(/^WLEP: [\d,]+ bytes · within the 10,000,000 bytes limit\.$/u);
  expect(observedDownloads).toBe(0);
  await review.getByLabel('Package passphrase', { exact: true }).fill(passphrase);
  await review.getByLabel('Confirm package passphrase', { exact: true }).fill(passphrase);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await useTheme(page, theme); await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await summary.screenshot({ path: testInfo.outputPath(`recipient-export-${width}-${theme}.png`) });
  }
  const saved = page.waitForEvent('download');
  await download.click();
  const archive = await saved;
  expect(archive.suggestedFilename()).toMatch(/\.wlep$/u);
  const encrypted = await readFile((await archive.path())!);
  await expect(sizeStatus).toContainText(`WLEP: ${encrypted.length.toLocaleString('en-AU')} bytes`);
  const inspected = await inspectInvestigationPackage((await decryptInvestigationPackage(encrypted, passphrase)).bytes);
  expect(inspected.identityVerified).toBe(true);
  expect(inspected.entries).toHaveLength(2);
  const bundledPacket = Buffer.from(inspected.contents.get('artifact-1')!);
  expect(JSON.parse(bundledPacket.toString()).integrity.digestSha256).toEqual(expectedDigest);
  expect(Buffer.from(inspected.contents.get('artifact-2')!)).toEqual(original);
  await expect(packet.getByRole('button', { name: 'Continue to record delivery' })).toBeVisible();
  const savedJson = page.waitForEvent('download');
  await packet.getByRole('button', { name: 'Export JSON draft or authorised packet', exact: true }).click();
  expect(await readFile((await (await savedJson).path())!)).toEqual(bundledPacket);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await packet.getByRole('button', { name: 'Preview printable report', exact: true }).click();
  const report = page.getByRole('dialog', { name: 'recipient-files.example', exact: true });
  const senderOverview = report.getByRole('region', { name: 'Packet at a glance', exact: true });
  await expect(senderOverview).toBeVisible();
  const senderValues = await senderOverview.locator('dd').allTextContents();
  expect(senderValues).toContain('Internal review desk');
  if (captureVisualEvidenceEnabled()) await senderOverview.screenshot({ path: testInfo.outputPath('sent-packet-overview.png') });
  await report.getByRole('button', { name: 'Close report', exact: true }).click();

  await review.getByLabel('Encrypt package download', { exact: true }).uncheck();
  const extraDownloads: string[] = [];
  page.on('download', item => extraDownloads.push(item.suggestedFilename()));
  // Neither an expired preview nor a prior check of now-missing bytes permits export.
  await page.clock.setFixedTime('2000-01-11T00:00:00.000Z');
  await download.click();
  await expect(packet.getByRole('status').filter({ hasText: 'preview is out of date' })).toBeVisible();
  await expect(download).toHaveCount(0);
  await prepare.click(); await expect(summary).toBeVisible();
  await changeStoredFile(page, [...original], 'remove');
  await download.click();
  await expect(review.getByRole('alert')).toContainText('original bytes are missing');
  expect(extraDownloads).toEqual([]);

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 320, height: 900 },
    storageState: { cookies: await page.context().cookies(), origins: [] } });
  try {
    const recipient = await context.newPage();
    await recipient.goto('/dashboard');
    await expect(recipient.getByRole('heading', { name: 'Other ways to start', exact: true })).toBeVisible();
    const reviewFile = recipient.getByRole('button', { name: 'Review a saved file', exact: true });
    await reviewFile.focus(); await reviewFile.press('Enter');
    const picker = recipient.locator('details.saved-file');
    const choose = picker.getByLabel('Choose saved file');
    await expect(choose).toBeFocused();
    await expect(choose).toBeInViewport({ ratio: 1 });
    const packages = recipient.getByRole('region', { name: 'Package and review evidence files' });
    const collectionRequests: string[] = [];
    recipient.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) collectionRequests.push(request.url()); });
    await choose.setInputFiles({ name: 'selected.wlep', mimeType: 'application/octet-stream', buffer: encrypted });
    await expect(packages.getByLabel('Unlock package passphrase', { exact: true })).toHaveCount(0);
    await picker.getByRole('button', { name: 'Review evidence package', exact: true }).click();
    const unlock = packages.getByLabel('Unlock package passphrase', { exact: true });
    await unlock.fill(passphrase); await unlock.press('Enter');
    await packages.getByRole('button', { name: 'Review response packet artifact-1', exact: true }).click();
    const verified = packages.getByRole('region', { name: 'Response packet verification', exact: true });
    await expect(verified).toContainText('1 of 1 packet file references matched');
    await verified.getByText('Read verified packet', { exact: true }).click();
    const contents = verified.getByRole('region', { name: 'Verified packet contents', exact: true });
    const recipientOverview = contents.getByRole('region', { name: 'Packet at a glance', exact: true });
    await expect(recipientOverview).toBeVisible();
    expect(await recipientOverview.locator('dd').allTextContents()).toEqual(senderValues);
    const paired = await recipientOverview.locator('dl > div').first().evaluate(row => {
      const label = row.querySelector('dt')!.getBoundingClientRect();
      const value = row.querySelector('dd')!.getBoundingClientRect();
      return value.left >= label.right && value.top < label.bottom;
    });
    expect(paired).toBe(true);
    await expectNoHorizontalOverflow(recipient);
    if (captureVisualEvidenceEnabled()) await recipientOverview.screenshot({ path: testInfo.outputPath('received-packet-overview.png') });
    await expect(contents).toContainText('internal review');
    await expect(contents).toContainText('A source-qualified observation for manual review.');
    await expect(contents.getByRole('link')).toHaveCount(0);
    await verified.getByRole('button', { name: 'Match against saved delivery receipts' }).click();
    await expect(verified).toContainText('No matching delivery receipt in this workspace');
    expect((await readBrowserLocalCollection(recipient, 'cases')).records).toHaveLength(0);
    expect(collectionRequests).toEqual([]);
  } finally { await context.close(); }
});

async function holdOriginalRead(page: Page) {
  return page.evaluateHandle(expected => {
    const originalDigest = SubtleCrypto.prototype.digest;
    let release!: () => void, entered!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    SubtleCrypto.prototype.digest = async function(algorithm, input) {
      const bytes = ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
      const matches = bytes.length === expected.length && bytes.every((value, index) => value === expected[index]);
      if (matches) { SubtleCrypto.prototype.digest = originalDigest; entered(); }
      const result = await originalDigest.call(this, algorithm, input); if (matches) await held; return result;
    };
    return { wait: () => started, release: () => { SubtleCrypto.prototype.digest = originalDigest; release(); } };
  }, [...original]);
}

/** Start the check and return the native signal that this single action creates, without changing its behaviour. */
const startObservedCheck = (check: Locator) => check.evaluateHandle((button: HTMLButtonElement) => {
  const Native = window.AbortController;
  const signals: AbortSignal[] = [];
  window.AbortController = class extends Native {
    constructor() { super(); signals.push(this.signal); }
  };
  try { button.click(); } finally { window.AbortController = Native; }
  if (signals.length !== 1) throw new Error('Expected a signal for the original-file check.');
  return signals[0]!;
});

test('closing original-file preparation and reopening it at once clears the check and aborts a held one', { tag: '@timing-sensitive' }, async ({ page }) => {
  const { packet, review, before } = await prepareReview(page);
  const toggle = packet.getByText('Prepare original files separately · 2 retained references', { exact: true });
  const check = review.getByRole('button', { name: 'Check all Case originals', exact: true });
  const status = review.getByRole('status', { name: 'Recipient original-file check', exact: true });
  const selected = review.getByRole('checkbox', { name: /^selected\.json/ });
  await check.click(); await expect(status).toContainText('2 verified · 0 missing · 0 unverified'); await selected.check();
  await reopenDisclosureAtOnce(toggle);
  await expect(status).toContainText('has not been checked'); await expect(selected).not.toBeChecked();
  const gate = await holdOriginalRead(page);
  try {
    await expect(check).toBeEnabled();
    const signal = await startObservedCheck(check);
    try {
      await gate.evaluate(control => control.wait());
      const aborted = await toggle.evaluate(async (summary: HTMLElement, [active, control]) => {
        summary.click(); summary.click(); control.release();
        await Promise.resolve();
        return active.aborted;
      }, [signal, gate] as const);
      expect(aborted).toBe(true);
      await expect(status).toContainText('has not been checked'); await expect(check).toBeEnabled();
    } finally { await signal.dispose(); }
    await check.click(); await expect(status).toContainText('2 verified · 0 missing · 0 unverified'); await expect(selected).not.toBeChecked();
    expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  } finally { await gate.evaluate(control => control.release()); await gate.dispose(); }
});

test('closing original-file preparation aborts a held byte check before reopening', { tag: '@timing-sensitive' }, async ({ page }) => {
  const { packet, review, before } = await prepareReview(page);
  const gate = await holdOriginalRead(page);
  try {
    const check = review.getByRole('button', { name: 'Check all Case originals', exact: true });
    await expect(check).toBeEnabled();
    const signal = await startObservedCheck(check);
    try {
      await gate.evaluate(control => control.wait());
      expect(await signal.evaluate(value => value.aborted)).toBe(false);
      const toggle = packet.getByText('Prepare original files separately · 2 retained references', { exact: true });
      await toggle.press('Enter');
      await expect(review).toHaveCount(0);
      expect(await signal.evaluate(value => value.aborted)).toBe(true);
      await gate.evaluate(control => control.release());
      await toggle.press('Enter');
      await expect(review.getByRole('status', { name: 'Recipient original-file check', exact: true })).toContainText('has not been checked');
      expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
    } finally { await signal.dispose(); }
  } finally { await gate.evaluate(control => control.release()); await gate.dispose(); }
});

test('closing recipient preparation discards a late real byte check and cannot restore selections', { tag: '@timing-sensitive' }, async ({ page }) => {
  const { packet, review, before } = await prepareReview(page);
  const gate = await holdOriginalRead(page);
  try {
    await review.getByRole('button', { name: 'Check all Case originals', exact: true }).click(); await gate.evaluate(control => control.wait());
    await openPacketWizardStep(packet, 'Prepare'); await openPacketWizardStep(packet, 'Review');
    await packet.getByText('Prepare original files separately · 2 retained references', { exact: true }).click();
    await gate.evaluate(control => control.release());
    await expect(review.getByRole('status', { name: 'Recipient original-file check', exact: true })).toContainText('has not been checked');
    await expect(review.getByRole('checkbox', { name: /^selected\.json/ })).toHaveAccessibleName(/Not checked/u);
    await review.getByRole('button', { name: 'Check all Case originals', exact: true }).click();
    await expect(review.getByRole('status', { name: 'Recipient original-file check', exact: true })).toContainText('2 verified · 0 missing · 0 unverified');
    await review.getByRole('checkbox', { name: /^selected\.json/ }).check();
    await packet.locator(':scope > summary').click(); await packet.locator(':scope > summary').click();
    await packet.getByText('Prepare original files separately · 2 retained references', { exact: true }).click();
    await expect(review.getByRole('checkbox', { name: /^selected\.json/ })).toHaveAccessibleName(/Not checked/u);
    await expect(review.getByRole('checkbox', { name: /^selected\.json/ })).not.toBeChecked();
    expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  } finally { await gate.evaluate(control => control.release()); await gate.dispose(); }
});

test('a pending separate-file export cannot survive closing its review or clear a replacement selection', { tag: '@timing-sensitive' }, async ({ page }) => {
  const { packet, review, before } = await prepareReview(page);
  const check = review.getByRole('button', { name: 'Check all Case originals', exact: true });
  const selected = review.getByRole('checkbox', { name: /^selected\.json/ });
  const download = review.getByRole('button', { name: 'Download private package', exact: true });
  await check.click(); await expect(selected).toHaveAccessibleName(/Verified bytes/u); await selected.check();
  await page.evaluate(() => {
    Reflect.set(window, 'recipientFileDownloads', 0);
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() { if (this.download) Reflect.set(window, 'recipientFileDownloads', Number(Reflect.get(window, 'recipientFileDownloads')) + 1); else click.call(this); };
  });
  const gate = await holdOriginalRead(page);
  try {
    await download.click(); await gate.evaluate(control => control.wait());
    await expect(download).toBeDisabled();
    const toggle = packet.getByText('Prepare original files separately · 2 retained references', { exact: true });
    await toggle.click(); await toggle.click();
    await expect(selected).toHaveAccessibleName(/Not checked/u);
    await check.click(); await expect(selected).toHaveAccessibleName(/Verified bytes/u); await selected.check();
    await gate.evaluate(control => control.release());
    await download.click();
    await expect(review.getByRole('status').filter({ hasText: 'Prepared a private package of 1 unchanged file' })).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, 'recipientFileDownloads'))).toBe(1);
    await expect(selected).toBeChecked(); await expect(download).toBeEnabled();
    expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  } finally { await gate.evaluate(control => control.release()); await gate.dispose(); }
});

test('changing candidate references cancels the pending original check and only the replacement selection becomes exportable', { tag: '@timing-sensitive' }, async ({ page }) => {
  const { review, before } = await prepareReview(page);
  const first = review.getByRole('checkbox', { name: /^selected\.json/ });
  const other = review.getByRole('checkbox', { name: /^other\.json/ });
  const check = review.getByRole('button', { name: 'Check selected originals', exact: true });
  await first.check();
  await check.click(); await expect(first).toHaveAccessibleName(/Verified bytes/u);
  const completedAt = await review.locator('.check-context time').getAttribute('datetime');
  await page.clock.setFixedTime('2000-01-03T00:01:00.000Z');
  const gate = await holdOriginalRead(page);
  try {
    await check.click(); await gate.evaluate(control => control.wait());
    await expect(review.locator('.check-context time')).toHaveAttribute('datetime', completedAt!);
    await first.uncheck(); await other.check();
    await expect(review.locator('.check-context time')).toHaveAttribute('datetime', completedAt!);
    await check.click();
    await expect(other).toHaveAccessibleName(/Verified bytes/u);
    await expect(review.locator('.check-comparison')).toContainText('identical references rechecked: 0; changed results: 0; newly checked: 1; earlier references not rechecked: 1');
    await expect(review.locator('.check-context time')).toHaveAttribute('datetime', '2000-01-03T00:01:00.000Z');
    await expect(first).toHaveAccessibleName(/Not checked/u);
    await gate.evaluate(control => control.release());
    await expect(review.locator('.check-context time')).toHaveAttribute('datetime', '2000-01-03T00:01:00.000Z');
    await expect(first).not.toBeChecked(); await expect(other).toBeChecked();
    await expect(first).toHaveAccessibleName(/Not checked/u);
    const download = page.waitForEvent('download');
    await review.getByRole('button', { name: 'Download private package', exact: true }).click();
    const result = await download, inspected = await inspectInvestigationPackage(await readFile((await result.path())!));
    expect(inspected.entries).toHaveLength(1);
    expect(Buffer.from(inspected.contents.get('artifact-1')!)).toEqual(Buffer.from('{"other":"not selected"}'));
    expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  } finally { await gate.evaluate(control => control.release()); await gate.dispose(); }
});

for (const mutation of ['remove', 'corrupt'] as const) test(`recipient export rechecks selected original bytes after they ${mutation === 'remove' ? 'disappear' : 'change'}`, async ({ page }) => {
  const { review, before } = await prepareReview(page);
  const first = review.getByRole('checkbox', { name: /^selected\.json/ });
  await first.check();
  await review.getByRole('button', { name: 'Check selected originals', exact: true }).click();
  await expect(first).toHaveAccessibleName(/Verified bytes/u);
  await changeStoredFile(page, [...original], mutation);
  const downloads: string[] = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  const exportButton = review.getByRole('button', { name: 'Download private package', exact: true });
  await exportButton.click();
  await expect(review.getByRole('alert')).toBeVisible();
  await expect(exportButton).toBeEnabled();
  expect(downloads).toEqual([]);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
});
