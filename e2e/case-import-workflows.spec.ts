import type { Locator } from '@playwright/test';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { openCaseMetadata, openCaseSection, openConsoleView } from './console-navigation';
import { createHash } from 'node:crypto';
import { gzipSync, zipSync } from 'fflate';
import { expect, test } from './fixtures';
import { expectFocusedResultsVisible, expectNoHorizontalOverflow, failNextBrowserLocalCollectionReadAfterWrite, failNextBrowserLocalManifestWrite, holdBrowserLocalTransaction, readBrowserLocalCollection, reopenDisclosureAtOnce, runBulkScan, useTheme } from './helpers';
import { createCase, openCaseResponseWorkspace, openCasesView, openSeededTimelineCase } from './case-test-fixtures';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { EXTERNAL_FINDINGS_VERSION } from '../packages/interchange/external-findings-import.mts';
import { caseWorkspaceActionStatus } from './case-response-fixtures';
import { caseStoreAtCapacity } from '../test/workspace-backup-capacity-fixture.mts';
import { responseCase } from '../test/case-outcome-capacity-fixture.mts';
import { buildCaseExport, serializeCaseStore } from '../packages/cases/case-storage-model.mts';
import { MAX_CASE_IMPORT_BYTES, MAX_CASE_STORE_BYTES } from '../packages/contracts/case-portability.mts';
import { correctionFixture, CORRECTION_FIXTURE_TIME } from '../test/case-delivery-correction-fixture.mts';
import { createCase as createCaseRecord, updateCase } from '../packages/cases/case-model.mts';
import { externalIntelligenceAssertionContent, parseExternalIntelligenceDocument } from '../frontend/src/lib/analysis/external-intelligence-import.ts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';

// Bounded external evidence imports, Case management and Bulk handoff coverage.

test('selected reconnaissance JSONL is reviewed locally before exact-host Case import', async ({ page }, testInfo) => {
  await openCasesView(page);
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  await importer.locator(':scope > summary').click();
  await importer.getByRole('combobox', { name: 'For JSONL files, select the producer' }).selectOption('httpx-jsonl');
  await importer.locator('input[type="file"]').setInputFiles({ name: 'observations.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(JSON.stringify({ url: 'https://portal.example.test/private?token=secret',
      timestamp: '2026-08-01T00:00:00.000Z', status_code: 200, failed: false, title: 'Retained example page', body: 'private-body' })) });
  const review = importer.getByRole('region', { name: 'Import content review' });
  await expect(review).toContainText('Retained example page');
  await expect(review).toContainText('unknown');
  await expect(page.locator('.case-head')).toHaveCount(0);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await testInfo.attach(`recon-import-${width}-${theme}`, {
        body: await importer.screenshot(), contentType: 'image/png',
      });
    }
  }
  await review.getByRole('button', { name: 'Import into cases', exact: true }).click();
  await expect(page.locator('.case-head')).toContainText('portal.example.test');
  const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const retained = JSON.stringify(saved.records);
  expect(retained).toContain('portal.example.test');
  expect(retained).not.toMatch(/token=|private-body/);
});

test('a full Case previews excluded actions and branches and saves the original history intact', async ({ page }) => {
  const local = responseCase(50, 8, 1);
  const incoming = { ...responseCase(1, 1, 80), id: local.id, title: 'Newer case title' };
  await openCasesView(page);
  await page.locator('.file-tools > summary').click();
  const input = page.getByRole('region', { name: 'Case workspace controls' }).getByLabel('Import Cases JSON', { exact: true });
  const preview = page.getByRole('region', { name: 'Case import preview', exact: true });
  const merge = preview.getByRole('button', { name: 'Merge reviewed Cases' });
  for (const record of [local, incoming]) {
    await input.setInputFiles({ name: 'history.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(buildCaseExport([record], '2026-09-13T00:00:00.000Z'))) });
    await expect(preview).toBeVisible();
    if (record === incoming) {
      await expect(preview).toContainText('response actions: 1');
      await expect(preview).toContainText('investigation branches: 1');
      await page.setViewportSize({ width: 320, height: 720 });
      await expectNoHorizontalOverflow(page);
    }
    await merge.click();
    await expect(preview).toBeHidden();
  }
  const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(saved.records[0]?.value).toMatchObject({ title: incoming.title, actions: local.actions, branches: local.branches });
});

test('closing a Case import preview returns to its file control unless the analyst has moved on', async ({ page }) => {
  await openCasesView(page);
  await page.locator('.file-tools > summary').click();
  const input = page.getByRole('region', { name: 'Case workspace controls' }).getByLabel('Import Cases JSON', { exact: true });
  const preview = page.getByRole('region', { name: 'Case import preview', exact: true });
  const close = preview.getByRole('button', { name: 'Close Case preview' }), newCase = page.locator('#new-case');
  const payload = Buffer.from(JSON.stringify(buildCaseExport([responseCase(1, 1, 1)], '2026-09-13T00:00:00.000Z')));
  const openPreview = async () => {
    await input.setInputFiles({ name: 'history.json', mimeType: 'application/json', buffer: payload });
    await expect(preview).toContainText('1 new');
  };
  await openPreview(); await close.click();
  await expect(preview).toHaveCount(0); await expect(input).toBeFocused();
  await openPreview(); await close.press('Enter');
  await expect(preview).toHaveCount(0); await expect(input).toBeFocused();
  await openPreview();
  await close.evaluate((button: HTMLElement) => { button.focus(); button.click(); document.getElementById('new-case')!.focus(); });
  await expect(preview).toHaveCount(0); await expect(input).toBeEnabled(); await expect(newCase).toBeFocused();
  expect((await readBrowserLocalCollection(page, 'cases')).records).toHaveLength(0);
});

test('a complete maximum-size Case file imports without losing records or notes', async ({ page }, testInfo) => {
  const source = caseStoreAtCapacity();
  const raw = JSON.stringify(buildCaseExport(source.cases, '2026-09-13T00:00:00.000Z'), null, 2);
  expect(Buffer.byteLength(serializeCaseStore(source.cases))).toBe(MAX_CASE_STORE_BYTES);
  expect(Buffer.byteLength(raw)).toBeGreaterThan(MAX_CASE_STORE_BYTES);
  expect(Buffer.byteLength(raw)).toBeLessThan(MAX_CASE_IMPORT_BYTES);
  await openCasesView(page);
  await page.locator('.file-tools > summary').click();
  const input = page.getByRole('region', { name: 'Case workspace controls' }).getByLabel('Import Cases JSON', { exact: true });
  const start = performance.now();
  await input.setInputFiles({ name: 'complete-cases.json', mimeType: 'application/json', buffer: Buffer.from(raw) });
  const preview = page.getByRole('region', { name: 'Case import preview', exact: true });
  await expect(preview).toContainText('500 new');
  await preview.getByRole('button', { name: 'Merge reviewed Cases' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Imported 500 new and 0 merged cases.');
  const imported = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 500 });
  const retained = imported.records.map(record => record.value);
  const byId = new Map(retained.map(record => [record.id, record]));
  expect(byId.size).toBe(source.cases.length);
  for (const record of source.cases) expect(byId.get(record.id)).toEqual(record);
  await testInfo.attach('complete-case-import-measurement', { contentType: 'application/json', body: Buffer.from(JSON.stringify({
    sourceBytes: Buffer.byteLength(raw), canonicalBytes: Buffer.byteLength(serializeCaseStore(retained)), records: retained.length,
    notes: retained.reduce((sum, record) => sum + record.notes.length, 0), hostElapsedMs: performance.now() - start,
  })) });
  await input.setInputFiles({ name: 'over-bound-cases.json', mimeType: 'application/json', buffer: Buffer.alloc(MAX_CASE_IMPORT_BYTES + 1, 32) });
  await expect(preview.getByRole('alert')).toContainText(`Case imports are limited to ${MAX_CASE_IMPORT_BYTES} bytes.`);
  const after = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 500 });
  expect(after.records).toEqual(imported.records);
  await expectNoHorizontalOverflow(page);
});

function pagedFindingFile(count = 100, longFields = false) {
  return {
    name: 'bounded-review.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      schema: 'whoisleuth.external-findings', schemaVersion: EXTERNAL_FINDINGS_VERSION,
      source: { name: longFields ? 'S'.repeat(80) : 'Paged source review', reference: longFields ? 'r'.repeat(500) : 'Local fixture' },
      findings: Array.from({ length: count }, (_, index) => ({
        domain: `review-${Math.floor(index / 5)}.invalid`, category: 'page', evidenceClass: 'provider_report',
        summary: longFields ? `${index + 1}: ${'v'.repeat(880)}` : `Independent observation ${index + 1}`,
        observedAt: '2026-08-01T00:00:00.000Z', completeness: 'partial',
        limitations: longFields ? Array.from({ length: 8 }, (_, number) => `Supplied qualification ${number + 1}`) : ['Not independently collected.'],
        reference: longFields ? `${'x'.repeat(480)}-${index + 1}` : `finding-${index + 1}`,
      })),
    })),
  };
}

test('every accepted finding is reachable and the final deselection stays empty across pages', async ({ page }) => {
  await openCasesView(page);
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  await importer.getByText('Import external observations and claims', { exact: true }).click();
  const fileInput = importer.locator('input[type="file"]');
  await fileInput.setInputFiles(pagedFindingFile());
  const review = importer.getByRole('region', { name: 'Import content review' });
  await expect(review).toContainText('100 findings · 20 domains');
  const navigation = review.getByRole('navigation', { name: 'Import preview pages' });
  const encountered: string[] = [];
  await review.getByRole('button', { name: 'Clear selection' }).click();
  for (let index = 0; index < 10; index += 1) {
    await expect(navigation).toContainText(`Page ${index + 1} of 10`);
    const checkboxes = review.getByRole('checkbox');
    await expect(checkboxes).toHaveCount(10);
    encountered.push(...await checkboxes.evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label') ?? '')));
    if (index < 9) {
      const next = navigation.getByRole('button', { name: 'Next', exact: true });
      await next.focus(); await page.keyboard.press('Enter');
      await expect(next).toBeFocused();
    }
  }
  expect(encountered).toEqual(Array.from({ length: 100 }, (_, index) => `Include finding ${index + 1}: review-${Math.floor(index / 5)}.invalid`));
  await expect(review).toContainText('0 of 100 findings selected');
  await expect(review.getByRole('button', { name: 'Import into cases', exact: true })).toBeDisabled();
  const last = review.getByRole('checkbox', { name: 'Include finding 100: review-19.invalid', exact: true });
  await last.check();
  await last.uncheck();
  await expect(review).toContainText('0 of 100 findings selected');
  await navigation.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(review).toContainText('0 of 100 findings selected');
  await expect(review.getByRole('checkbox')).toHaveCount(10);
  await expect(review.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  await navigation.getByRole('button', { name: 'Next', exact: true }).click();
  await last.check();
  await review.getByRole('button', { name: 'Import into cases', exact: true }).click();
  await expect(page.locator('.case-head')).toHaveCount(1);
  await expect(page.locator('.case-head')).toContainText('review-19.invalid');
  await expect(fileInput).toBeFocused();
  await page.locator('.case-head').click();
  const response = await openCaseResponseWorkspace(page);
  await expect(response).toContainText('Independent observation 100');
  await expect(response).not.toContainText('Independent observation 99');
});

test('new files and cancellation reset review selection without writing Cases', async ({ page }, testInfo) => {
  await openCasesView(page);
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  await importer.getByText('Import external observations and claims', { exact: true }).click();
  const fileInput = importer.locator('input[type="file"]');
  await fileInput.setInputFiles(pagedFindingFile());
  const review = importer.getByRole('region', { name: 'Import content review' });
  await review.getByRole('button', { name: 'Clear selection' }).click();
  await review.getByRole('navigation', { name: 'Import preview pages' }).getByRole('button', { name: 'Next' }).click();
  const source = pagedFindingFile(1, true);
  await fileInput.setInputFiles(source);
  await expect(review).toContainText('1 of 1 finding selected');
  await expect(review.getByRole('checkbox', { name: 'Include finding 1: review-0.invalid' })).toBeChecked();
  await expect(review.getByRole('navigation', { name: 'Import preview pages' })).toHaveCount(0);
  const before = await readBrowserLocalCollection(page, 'cases');
  const copies: string[] = [];
  let rejectCopy = false;
  await page.exposeFunction('recordImportedFieldCopy', (value: string) => {
    if (rejectCopy) throw new Error('private clipboard failure');
    copies.push(value);
  });
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: (value: string) => (window as unknown as { recordImportedFieldCopy(value: string): Promise<void> }).recordImportedFieldCopy(value),
  } }));
  const explanation = review.getByText('Explain a field for finding 1', { exact: true }).locator('..');
  await explanation.locator(':scope > summary').focus(); await page.keyboard.press('Enter');
  await expect(explanation.getByRole('combobox', { name: 'Field for finding 1', exact: true })).toBeVisible();
  await expect(explanation.locator('pre')).toHaveCount(0);
  await explanation.getByRole('combobox', { name: 'Field for finding 1', exact: true }).selectOption('value');
  const copy = explanation.getByRole('button', { name: /^(?:Copy|Copied) finding 1 accepted finding\.summary$/u });
  await copy.focus(); await page.keyboard.press('Enter');
  const suppliedSummary = `1: ${'v'.repeat(880)}`;
  await expect.poll(() => copies).toEqual([suppliedSummary]);
  await expect(copy).toBeFocused();
  const original = explanation.getByText('Show in selected original: finding.summary', { exact: true }).locator('..');
  await original.locator(':scope > summary').focus(); await page.keyboard.press('Enter');
  await expect(original.locator('pre')).toHaveText(JSON.stringify(suppliedSummary));
  const originalDigest = createHash('sha256').update(source.buffer).digest('hex');
  await expect(original).toContainText(originalDigest);
  await expect(original).toContainText('$.findings[0].summary');
  await original.getByRole('button', { name: 'Copy finding 1 original value finding.summary', exact: true }).click();
  await expect.poll(() => copies.at(-1)).toBe(suppliedSummary);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 }); await useTheme(page, theme);
    const trigger = original.locator(':scope > summary'); await trigger.focus();
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    await expectFocusedResultsVisible(page, trigger, trigger); await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`selected-original-${theme}-${width}.png`) });
  }
  await page.emulateMedia({ media: 'print' }); await expect(original).not.toBeVisible(); await page.emulateMedia({ media: null });
  rejectCopy = true;
  await explanation.getByRole('button', { name: 'Copy finding 1 proposed evidencePin.value', exact: true }).click();
  await expect(explanation.locator('.copy-fallback')).toHaveText(`${suppliedSummary} Reference: ${'x'.repeat(480)}-1`.slice(0, 1000));
  await expect(explanation).not.toContainText('private clipboard failure');
  await fileInput.setInputFiles(pagedFindingFile(1));
  await expect(explanation).not.toHaveAttribute('open');
  await explanation.locator(':scope > summary').click();
  await expect(explanation.getByRole('combobox', { name: 'Field for finding 1', exact: true })).toHaveValue('hostname');
  await expect(explanation.locator('.copy-fallback')).toHaveCount(0);
  await expect(explanation.locator('pre')).toHaveCount(0);
  await expect(explanation).not.toContainText(originalDigest);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(fileInput).toBeFocused();
  await expect(page.locator('.case-head')).toHaveCount(0);
});

test('an import review ends with its panel, even when the panel reopens at once', async ({ page }) => {
  await openCasesView(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  const toggle = importer.getByText('Import external observations and claims', { exact: true });
  const fileInput = importer.locator('input[type="file"]'), review = importer.getByRole('region', { name: 'Import content review' });
  await toggle.press('Enter');
  await fileInput.setInputFiles(pagedFindingFile(12)); await expect(review).toContainText('12 of 12 findings selected');
  await reopenDisclosureAtOnce(toggle);
  await expect(importer).toHaveAttribute('open'); await expect(review).toHaveCount(0);
  await fileInput.setInputFiles(pagedFindingFile(1));
  await expect(review).toContainText('1 of 1 finding selected');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
});

test('finishing or cancelling an import leaves focus with an analyst who has moved on', async ({ page }) => {
  await openCasesView(page);
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  await importer.getByText('Import external observations and claims', { exact: true }).click();
  const fileInput = importer.locator('input[type="file"]'), newCase = page.locator('#new-case');
  const review = importer.getByRole('region', { name: 'Import content review' });
  const submit = review.getByRole('button', { name: 'Import into cases', exact: true });
  // The analyst moves on in the same task, before the action has finished.
  const activateAndMoveOn = (action: Locator) => action.evaluate((button: HTMLElement) => {
    button.focus(); button.click(); document.getElementById('new-case')!.focus();
  });
  await fileInput.setInputFiles(pagedFindingFile(1));
  await activateAndMoveOn(review.getByRole('button', { name: 'Cancel', exact: true }));
  await expect(review).toHaveCount(0); await expect(newCase).toBeFocused();
  await fileInput.setInputFiles(pagedFindingFile(1)); await expect(submit).toBeEnabled();
  await failNextBrowserLocalManifestWrite(page, 'cases');
  await activateAndMoveOn(submit);
  await expect(caseWorkspaceActionStatus(page)).toContainText('out of storage space');
  await expect(submit).toBeEnabled(); await expect(newCase).toBeFocused();
  await activateAndMoveOn(submit);
  await expect(review).toHaveCount(0); await expect(page.locator('.case-head')).toHaveCount(1);
  await expect(newCase).toBeFocused();
});

for (const format of ['json', 'csv'] as const) for (const phase of ['file', 'digest'] as const) for (const exit of ['replace', 'navigate'] as const) {
  test(`selected ${format} original ${phase} completion cannot survive ${exit}`, async ({ page }) => {
    await openCasesView(page);
    const before = await readBrowserLocalCollection(page, 'cases');
    const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
    const toggle = importer.getByText('Import external observations and claims', { exact: true });
    await toggle.click();
    await page.evaluate(phase => {
      const scope = window as unknown as { originalImportHeld: boolean; releaseOriginalImport(): Promise<void> };
      scope.originalImportHeld = false;
      let release!: () => void, finished!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; }), done = new Promise<void>(resolve => { finished = resolve; });
      scope.releaseOriginalImport = async () => { release(); await done; await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); };
      if (phase === 'file') {
        const original = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = async function() {
          if (!this.name.startsWith('held-original.')) return original.call(this);
          File.prototype.arrayBuffer = original; scope.originalImportHeld = true;
          await held;
          try { return await original.call(this); } finally { finished(); }
        };
      } else {
        const original = crypto.subtle.digest.bind(crypto.subtle);
        crypto.subtle.digest = async (algorithm, data) => {
          if (!new TextDecoder().decode(data as ArrayBuffer).includes('Held source')) return original(algorithm, data);
          crypto.subtle.digest = original; scope.originalImportHeld = true;
          await held;
          try { return await original(algorithm, data); } finally { finished(); }
        };
      }
    }, phase);
    const file = pagedFindingFile(1);
    await importer.locator('input[type="file"]').setInputFiles(format === 'json'
      ? { ...file, name: 'held-original.json', buffer: Buffer.from(file.buffer.toString().replace('Paged source review', 'Held source')) }
      : { name: 'held-original.csv', mimeType: 'text/csv', buffer: Buffer.from('domain,category,summary,observed_at,completeness,limitation,reference\nheld.example,dns,Held source,2026-10-01T00:00:00Z,partial,Fixture,') });
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'originalImportHeld'))).toBe(true);
    if (exit === 'replace') {
      await toggle.click(); await expect(importer).not.toHaveAttribute('open');
      await expect(importer.locator('input[type="file"]')).toBeEnabled(); await toggle.click();
      await importer.locator('input[type="file"]').setInputFiles(file);
      await expect(importer.getByRole('region', { name: 'Import content review' })).toContainText('Paged source review');
    } else {
      await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Lookup', exact: true }).click();
      await expect(page).toHaveURL(/\/lookup$/u);
    }
    await page.evaluate(() => (window as unknown as { releaseOriginalImport(): Promise<void> }).releaseOriginalImport());
    await expect(page.getByText('Held source', { exact: true })).toHaveCount(0);
    if (exit === 'replace') await expect(importer.getByRole('region', { name: 'Import content review' })).toContainText('Paged source review');
    else await expect(page.getByRole('region', { name: 'Import content review' })).toHaveCount(0);
    expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  });
}

test('selected CSV explains exact cells without exporting raw spelling or retaining preview identity', async ({ page }, testInfo) => {
  await openCasesView(page);
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  await importer.locator(':scope > summary').click();
  const raw = '\ufeffdomain,category,summary,observed_at,completeness,limitation,reference\r\nLogin.Example.TEST.,dns,"=literal, ""quoted"" observation",2026-10-01T01:00:00+10:00,partial,Fixture,';
  await importer.locator('input[type="file"]').setInputFiles({ name: 'selected.csv', mimeType: 'text/csv', buffer: Buffer.from(raw) });
  const review = importer.getByRole('region', { name: 'Import content review' });
  const before = await readBrowserLocalCollection(page, 'cases');
  const explanation = review.getByText('Explain a field for finding 1', { exact: true }).locator('..');
  await explanation.locator(':scope > summary').click();
  await explanation.getByRole('combobox', { name: 'Field for finding 1', exact: true }).selectOption('value');
  const original = explanation.getByText('Show in selected original: finding.summary', { exact: true }).locator('..');
  await original.locator(':scope > summary').focus(); await page.keyboard.press('Enter');
  await expect(original.locator('pre')).toHaveText('"=literal, ""quoted"" observation"');
  await expect(original).toContainText('CSV record 2, column 3 (summary)');
  await expect(original).toContainText(createHash('sha256').update(raw).digest('hex'));
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 }); await useTheme(page, theme);
    const trigger = original.locator(':scope > summary'); await trigger.focus();
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    await expectFocusedResultsVisible(page, trigger, trigger); await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`selected-csv-${theme}-${width}.png`) });
  }
  await page.emulateMedia({ media: 'print' }); await expect(original).not.toBeVisible(); await page.emulateMedia({ media: null });
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await review.getByRole('button', { name: 'Import into cases', exact: true }).click();
  await expect(review).toHaveCount(0);
  const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(saved.records[0]!.value.evidencePins[0]!.observationHostname).toBe('login.example.test');
  expect(JSON.stringify(saved)).not.toContain('Login.Example.TEST.');
  expect(JSON.stringify(saved)).not.toContain('CSV record');
  expect(JSON.stringify(saved)).not.toContain(createHash('sha256').update(raw).digest('hex'));
});

for (const outcome of ['write-failure', 'refresh-failure'] as const) {
  test(`import selection preserves the correct retry boundary after ${outcome}`, async ({ page }) => {
    await openCasesView(page);
    await createCase(page, 'review-2.invalid');
    await page.getByRole('link', { name: 'All Cases', exact: true }).click();
    const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
    await importer.getByText('Import external observations and claims', { exact: true }).click();
    await importer.locator('input[type="file"]').setInputFiles(pagedFindingFile(12));
    const review = importer.getByRole('region', { name: 'Import content review' });
    await review.getByRole('button', { name: 'Clear selection' }).click();
    const navigation = review.getByRole('navigation', { name: 'Import preview pages' });
    await navigation.getByRole('button', { name: 'Next', exact: true }).click();
    const selected = review.getByRole('checkbox', { name: 'Include finding 12: review-2.invalid', exact: true });
    await selected.check();
    if (outcome === 'write-failure') await failNextBrowserLocalManifestWrite(page, 'cases');
    else await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
    const submit = review.getByRole('button', { name: 'Import into cases', exact: true });
    await submit.click();
    if (outcome === 'write-failure') {
      await expect(caseWorkspaceActionStatus(page)).toContainText('out of storage space');
      await expect(review).toContainText('1 of 12 findings selected');
      await expect(navigation).toContainText('Page 2 of 2');
      await expect(selected).toBeChecked();
      await expect(submit).toBeFocused();
      expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).manifest.revision).toBe(before.manifest.revision);
      await submit.click();
    } else {
      await expect(caseWorkspaceActionStatus(page)).toContainText('The import was saved, but cases could not be reread');
    }
    await expect(review).toHaveCount(0);
    const committed = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: before.manifest.revision + 1 });
    expect(committed.manifest.revision).toBe(before.manifest.revision + 1);
    expect(committed.records).toHaveLength(1);
    expect(committed.records[0]!.value.evidencePins).toHaveLength(1);
    expect(committed.records[0]!.value.sightings).toHaveLength(1);
    await expect(page.locator('.case-head')).toContainText('review-2.invalid');
  });
}

for (const width of [320, 390, 1024, 1280, 1920, 3840]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`retained import fields remain readable and keyboard-scrollable at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
      await useTheme(page, theme);
      await openCasesView(page);
      const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
      await importer.getByText('Import external observations and claims', { exact: true }).click();
      await importer.locator('input[type="file"]').setInputFiles(pagedFindingFile(100, true));
      const review = importer.getByRole('region', { name: 'Import content review' });
      await expect(review).toContainText('100 findings · 20 domains');
      await expect(review.getByText(/Shortened Case fields:/)).toHaveCount(10);
      await expect(review).toContainText('Retained observation hostname: review-0.invalid · Retained completeness: partial · Storage truncation: yes');
      const caveats = review.getByText('Retained caveats for finding 1', { exact: true });
      await caveats.focus(); await page.keyboard.press('Enter');
      await expect(caveats.locator('..')).toContainText('4 supplied limitations were omitted');
      await caveats.click();
      const summary = review.getByText('Retained fields for finding 1', { exact: true });
      await summary.focus();
      await page.keyboard.press('Enter');
      const region = review.getByRole('region', { name: 'Retained Case fields for finding 1', exact: true });
      await expect(region).toBeVisible();
      const retained = JSON.parse(await region.innerText()) as { evidencePin: { value: string; source: string; truncated: boolean; limitations: string[] }; sighting: { observedAt: string; state: string } };
      expect(retained.evidencePin.value).toHaveLength(1_000);
      expect(retained.evidencePin.source).toHaveLength(80);
      expect(retained.evidencePin.truncated).toBe(true);
      expect(retained.evidencePin.limitations).toHaveLength(8);
      expect(retained.evidencePin.limitations.some((value) => value.includes('4 supplied limitations were omitted'))).toBe(true);
      expect(retained.sighting).toMatchObject({ observedAt: '2026-08-01T00:00:00.000Z', state: 'reported_by_provider' });
      await page.keyboard.press('Tab');
      await expect(region).toBeFocused();
      expect(await region.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
      await page.keyboard.press('PageDown');
      await expect.poll(() => region.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await summary.click();
      const explanation = review.getByText('Explain a field for finding 1', { exact: true }).locator('..');
      await explanation.locator(':scope > summary').click();
      await explanation.getByRole('combobox', { name: 'Field for finding 1', exact: true }).selectOption('value');
      await expect(explanation.getByRole('button', { name: 'Copy finding 1 accepted finding.summary', exact: true })).toBeVisible();
      await expect(explanation.getByRole('button', { name: 'Copy finding 1 proposed evidencePin.value', exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await testInfo.attach(`import-review-${width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
    });
  }
}

test('external findings require a validated preview before creating local evidence pins', async ({ page }) => {
  await openCasesView(page);
  const externalImport = page.locator('details', { hasText: 'Import external observations and claims' });
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  const payload = JSON.stringify({
    schema: 'whoisleuth.external-findings',
    schemaVersion: EXTERNAL_FINDINGS_VERSION,
    source: { name: 'Local analyst export', reference: 'offline review' },
    findings: [{
      domain: 'external-review.invalid',
      category: 'page',
      evidenceClass: 'provider_report',
      summary: 'A credential form was reported in a retained external observation.',
      observedAt: '2026-07-28T01:00:00.000Z',
      completeness: 'partial',
      limitations: ['Rendered behavior was not retained.'],
      reference: 'finding-17',
    }],
  });
  const file = { name: 'external-findings.json', mimeType: 'application/json', buffer: Buffer.from(payload) };

  await externalImport.locator('input[type="file"]').setInputFiles(file);
  await expect(externalImport.getByRole('heading', { name: 'Local analyst export' })).toBeVisible();
  await expect(externalImport).toContainText('1 finding · 1 domain');
  await expect(externalImport).toContainText('page · provider report · partial');
  await expect(page.locator('.case-head', { hasText: 'external-review.invalid' })).toHaveCount(0);

  await externalImport.getByRole('button', { name: 'Import into cases' }).click();
  await expect(page.locator('.case-head', { hasText: 'external-review.invalid' })).toBeVisible();
  await page.locator('.case-head', { hasText: 'external-review.invalid' }).click();
  const externalWorkspace=await openCaseResponseWorkspace(page);
  await expect(externalWorkspace).toContainText('External page finding');
  await expect(externalWorkspace).toContainText('Provider report: Local analyst export');
  await expect(externalWorkspace).toContainText('reported by provider · website');
  await expect(externalWorkspace).toContainText('WHOISleuth did not collect or independently verify this provider finding');

  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  await externalImport.locator('input[type="file"]').setInputFiles(file);
  await externalImport.getByRole('button', { name: 'Import into cases' }).click();
  await expect(caseWorkspaceActionStatus(page).filter({ hasText: 'skipped 1 duplicate' })).toBeVisible();
  await page.locator('.case-head', { hasText: 'external-review.invalid' }).click();
  await openCaseSection(page, 'Summary');
  await expect(page.getByRole('group', { name: 'Retained Case records' })).toContainText('1 pin · 1 sighting');
});

test('external findings serialize file parsing before exposing import actions', async ({ page }) => {
  await openCasesView(page);
  const externalImport = page.locator('details', { hasText: 'Import external observations and claims' });
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  await page.evaluate(() => {
    const originalArrayBuffer = File.prototype.arrayBuffer;
    let holdNextRead = true;
    File.prototype.arrayBuffer = function arrayBuffer() {
      if (!holdNextRead) return originalArrayBuffer.call(this);
      holdNextRead = false;
      return new Promise<ArrayBuffer>((resolve, reject) => {
        Reflect.set(window, '__releaseExternalFileRead', () => {
          void originalArrayBuffer.call(this).then(resolve, reject);
        });
      });
    };
  });
  const payload = JSON.stringify({
    schema: 'whoisleuth.external-findings',
    schemaVersion: EXTERNAL_FINDINGS_VERSION,
    source: { name: 'Serialized local review', reference: 'offline fixture' },
    findings: [{
      domain: 'serialized-review.invalid',
      category: 'page',
      evidenceClass: 'provider_report',
      summary: 'A bounded retained observation.',
      observedAt: '2026-07-28T01:00:00.000Z',
      completeness: 'partial',
      limitations: ['Rendered behavior was not retained.'],
      reference: 'serialized-17',
    }],
  });

  await externalImport.locator('input[type="file"]').setInputFiles({
    name: 'serialized-findings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(payload),
  });
  await expect(externalImport).toHaveAttribute('aria-busy', 'true');
  await expect(externalImport.locator('input[type="file"]')).toBeDisabled();
  await expect(externalImport.getByText('Reading selected file…', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const release = Reflect.get(window, '__releaseExternalFileRead');
    if (typeof release !== 'function') throw new Error('The external-file read gate was not installed.');
    release();
  });

  await expect(externalImport).toHaveAttribute('aria-busy', 'false');
  await expect(externalImport.getByRole('heading', { name: 'Serialized local review' })).toBeVisible();
  await expect(externalImport.getByRole('button', { name: 'Import into cases' })).toBeEnabled();
});

test('portable WARC evidence is normalized locally before deliberate case import', async ({ page }) => {
  await openCasesView(page);
  const externalImport = page.locator('details', { hasText: 'Import external observations and claims' });
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  const prefix = [
    'HTTP/1.1 200 OK',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<!doctype html><html><head><title>Reviewed archive page</title></head><body>private body',
  ].join('\r\n');
  const suffix = '</body></html>';
  const recordBytes = 1_048_576;
  const block = Buffer.from(prefix + 'x'.repeat(recordBytes - Buffer.byteLength(prefix + suffix)) + suffix);
  expect(block.byteLength).toBe(recordBytes);
  function archiveFor(response: Buffer): Buffer {
    const headers = Buffer.from([
      'WARC/1.1',
      'WARC-Type: response',
      'WARC-Date: 2026-07-28T01:00:00.000Z',
      'WARC-Record-ID: <urn:uuid:e2e-response>',
      'WARC-Target-URI: https://archive-review.invalid/private?token=secret',
      `WARC-Block-Digest: sha256:${createHash('sha256').update(response).digest('hex')}`,
      'Content-Type: application/http; msgtype=response',
      `Content-Length: ${response.byteLength}`,
      '',
      '',
    ].join('\r\n'));
    return Buffer.concat([headers, response, Buffer.from('\r\n\r\n')]);
  }
  const malformedPrefix = 'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n';
  const malformed = Buffer.from((malformedPrefix + '<title '.repeat(150_000)).slice(0, recordBytes));
  expect(malformed.byteLength).toBe(recordBytes);
  await externalImport.locator('input[type="file"]').setInputFiles({
    name: 'unfinished-title.warc', mimeType: 'application/warc', buffer: archiveFor(malformed),
  });
  await expect(externalImport.getByRole('heading', { name: 'Portable WARC evidence' })).toBeVisible();
  await expect(externalImport).toHaveAttribute('aria-busy', 'false');
  await expect(externalImport).toContainText('HTTP status 200');
  await expect(externalImport).not.toContainText('Observed title');
  await externalImport.locator('input[type="file"]').setInputFiles({
    name: 'reviewed-evidence.warc',
    mimeType: 'application/warc',
    buffer: archiveFor(block),
  });
  await expect(externalImport.getByRole('heading', { name: 'Portable WARC evidence' })).toBeVisible();
  await expect(externalImport).toContainText('Reviewed archive page');
  await expect(externalImport).not.toContainText('private body');
  await expect(externalImport).not.toContainText('token=secret');
  await externalImport.getByRole('button', { name: 'Import into cases' }).click();
  await expect(caseWorkspaceActionStatus(page).filter({ hasText: 'Imported 1 finding into 1 new and 0 existing case.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cases', exact: true })).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
  await expect(page.locator('.case-head', { hasText: 'archive-review.invalid' })).toBeVisible();
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(JSON.stringify(stored.records)).not.toContain('private body');
  expect(JSON.stringify(stored.records)).not.toContain('token=secret');
});

test('portable WACZ evidence verifies package fixity before using the WARC privacy filter', async ({ page }, testInfo) => {
  await openCasesView(page);
  const externalImport = page.locator('details', { hasText: 'Import external observations and claims' });
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  const block = Buffer.from([
    'HTTP/1.1 200 OK',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<!doctype html><html><head><title>Reviewed packaged page</title></head><body>discarded package body</body></html>',
  ].join('\r\n'));
  const recordDigest = createHash('sha256').update(block).digest('hex');
  const headers = Buffer.from([
    'WARC/1.1',
    'WARC-Type: response',
    'WARC-Date: 2026-07-28T01:00:00.000Z',
    'WARC-Record-ID: <urn:uuid:wacz-e2e-response>',
    'WARC-Target-URI: https://package-review.invalid/private?token=secret',
    `WARC-Block-Digest: sha256:${recordDigest}`,
    'Content-Type: application/http; msgtype=response',
    `Content-Length: ${block.byteLength}`,
    '',
    '',
  ].join('\r\n'));
  const compressedWarc = gzipSync(Buffer.concat([headers, block, Buffer.from('\r\n\r\n')]));
  function packageWarc(bytes: Uint8Array) {
    const manifest = Buffer.from(JSON.stringify({
      profile: 'data-package', wacz_version: '1.1.1',
      resources: [{
        name: 'capture.warc.gz', path: 'archive/capture.warc.gz',
        hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
        bytes: bytes.byteLength,
      }],
    }));
    return zipSync({
      'archive/capture.warc.gz': [bytes, { level: 0 }],
      'datapackage.json': manifest,
      'datapackage-digest.json': Buffer.from(JSON.stringify({
        path: 'datapackage.json',
        hash: `sha256:${createHash('sha256').update(manifest).digest('hex')}`,
      })),
    });
  }
  for (const offsets of [[8], [4], [8, 4]]) {
    const corrupt = compressedWarc.slice();
    for (const offset of offsets) corrupt[corrupt.length - offset]! ^= 1;
    // The outer manifest digests and ZIP CRCs are valid. Only GZIP is corrupt.
    await externalImport.locator('input[type="file"]').setInputFiles({
      name: 'corrupt-evidence.wacz', mimeType: 'application/wacz', buffer: Buffer.from(packageWarc(corrupt)),
    });
    await expect(caseWorkspaceActionStatus(page)).toContainText('A compressed WACZ WARC resource could not be safely decompressed.');
    await expect(externalImport.locator('input[type="file"]')).toBeEnabled();
    await expect(externalImport.getByRole('button', { name: 'Import into cases' })).toHaveCount(0);
    await expect(page.locator('.case-head', { hasText: 'package-review.invalid' })).toHaveCount(0);
  }
  const wacz = packageWarc(compressedWarc);
  await externalImport.locator('input[type="file"]').setInputFiles({
    name: 'reviewed-evidence.wacz',
    mimeType: 'application/wacz',
    buffer: Buffer.from(wacz),
  });
  await expect(externalImport.getByRole('heading', { name: 'Portable WACZ evidence' })).toBeVisible();
  await expect(externalImport).toContainText('Reviewed packaged page');
  await expect(externalImport).not.toContainText('discarded package body');
  await expect(externalImport).not.toContainText('token=secret');
  const explanation = externalImport.getByText('Explain a field for finding 1', { exact: true }).locator('..');
  await explanation.locator(':scope > summary').click();
  const provenance = explanation.getByText('Show selected archive provenance for finding 1', { exact: true }).locator('..');
  await provenance.locator(':scope > summary').focus(); await page.keyboard.press('Enter');
  await expect(provenance).toContainText(createHash('sha256').update(wacz).digest('hex'));
  await expect(provenance).toContainText('archive/capture.warc.gz');
  await expect(provenance).toContainText(createHash('sha256').update(compressedWarc).digest('hex'));
  await expect(provenance).toContainText(`Record byte range [0, ${headers.length + block.length})`);
  await expect(provenance).toContainText('not ZIP offsets');
  await expect(provenance).not.toContainText('token=secret'); await expect(provenance).not.toContainText('discarded package body');
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 }); await useTheme(page, theme);
    const trigger = provenance.locator(':scope > summary'); await trigger.focus();
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    await expectFocusedResultsVisible(page, trigger, trigger); await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`selected-wacz-${theme}-${width}.png`) });
  }
  await page.emulateMedia({ media: 'print' }); await expect(provenance).not.toBeVisible(); await page.emulateMedia({ media: null });
  // Hold the final record digest, after package/resource verification, then
  // replace the selection. Its completion cannot restore the old context.
  await page.evaluate(() => {
    const scope = window as unknown as { archiveRecordHeld: boolean; releaseArchiveRecord(): Promise<void> };
    scope.archiveRecordHeld = false;
    let release!: () => void, finished!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), done = new Promise<void>(resolve => { finished = resolve; });
    scope.releaseArchiveRecord = async () => { release(); await done; await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); };
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = async (algorithm, data) => {
      if (!new TextDecoder().decode(data as ArrayBuffer).startsWith('HTTP/1.1 200 OK')) return digest(algorithm, data);
      crypto.subtle.digest = digest; scope.archiveRecordHeld = true;
      await held;
      try { return await digest(algorithm, data); } finally { finished(); }
    };
  });
  await externalImport.locator('input[type="file"]').setInputFiles({ name: 'held.wacz', mimeType: 'application/wacz', buffer: Buffer.from(wacz) });
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'archiveRecordHeld'))).toBe(true);
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  await expect(externalImport).not.toHaveAttribute('open');
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  await externalImport.locator('input[type="file"]').setInputFiles(pagedFindingFile(1));
  await page.evaluate(() => (window as unknown as { releaseArchiveRecord(): Promise<void> }).releaseArchiveRecord());
  await expect(externalImport.getByRole('heading', { name: 'Paged source review', exact: true })).toBeVisible();
  await expect(provenance).toHaveCount(0);
  await externalImport.locator('input[type="file"]').setInputFiles({ name: 'reviewed.wacz', mimeType: 'application/wacz', buffer: Buffer.from(wacz) });
  await expect(externalImport.getByRole('heading', { name: 'Portable WACZ evidence', exact: true })).toBeVisible();
  await externalImport.getByRole('button', { name: 'Import into cases' }).click();
  await expect(page.locator('.case-head', { hasText: 'package-review.invalid' })).toBeVisible();
  await expect(provenance).toHaveCount(0);
  const retained = JSON.stringify(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 }));
  expect(retained).not.toContain('archive/capture.warc.gz');
  expect(retained).toContain(`urn:sha256:${createHash('sha256').update(wacz).digest('hex')}`);
});

test('STIX claims require an existing selected case and remain separate from collected evidence', async ({ page }, testInfo) => {
  await openCasesView(page);
  await createCase(page, 'reported.invalid');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await expect(page).toHaveURL(/\/cases$/u);
  await createCase(page, 'intelligence-case.invalid');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  const externalImport = page.locator('details', { hasText: 'Import external observations and claims' });
  await externalImport.getByText('Import external observations and claims', { exact: true }).click();
  const payload = JSON.stringify({
    type: 'bundle',
    id: 'bundle--00000000-0000-4000-8000-000000000101',
    objects: [
      {
        type: 'identity',
        spec_version: '2.1',
        id: 'identity--00000000-0000-4000-8000-000000000102',
        name: 'External review source',
      },
      {
        type: 'indicator',
        spec_version: '2.1',
        id: 'indicator--00000000-0000-4000-8000-000000000103',
        created_by_ref: 'identity--00000000-0000-4000-8000-000000000102',
        pattern_type: 'stix',
        pattern: "[domain-name:value = 'reported.invalid']",
        valid_from: '2026-07-28T01:00:00.000Z',
        valid_until: '2099-01-01T00:00:00.000Z',
        labels: ['analyst-review'],
        confidence: 60,
      },
      {
        type: 'indicator',
        spec_version: '2.1',
        id: 'indicator--00000000-0000-4000-8000-000000000106',
        pattern_type: 'stix',
        pattern: "[domain-name:value = 'withdrawn.invalid']",
        valid_from: '2026-07-28T01:00:00.000Z',
        revoked: true,
      },
      {
        type: 'relationship', spec_version: '2.1',
        id: 'relationship--00000000-0000-4000-8000-000000000104',
        relationship_type: 'related-to',
        source_ref: 'indicator--00000000-0000-4000-8000-000000000103',
        target_ref: 'infrastructure--00000000-0000-4000-8000-000000000105',
      },
    ],
  });
  await externalImport.locator('input[type="file"]').setInputFiles({
    name: 'external-review.stix.json',
    mimeType: 'application/stix+json',
    buffer: Buffer.from(payload),
  });

  await expect(externalImport.getByRole('heading', { name: /bundle--/ })).toBeVisible();
  await expect(externalImport).toContainText('1 accepted');
  // The withdrawn indicator is an exclusion, and the accepted one keeps its validity window.
  await expect(externalImport).toContainText('1 excluded');
  await expect(externalImport.locator('.records')).not.toContainText('withdrawn.invalid');
  await expect(externalImport.locator('.publisher-validity')).toHaveCount(1);
  const storedBeforeReview = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  await externalImport.getByText('Check selected claims against saved Cases', { exact: true }).click();
  const matches = externalImport.getByRole('region', { name: 'Saved Case indicator matches' });
  await expect(matches.getByRole('link', { name: 'reported.invalid' })).toBeVisible();
  await expect(matches).toContainText('Case domain');
  await expect(matches.locator('time')).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records).toEqual(storedBeforeReview.records);
  const structure = externalImport.getByLabel('Interchange source structure', { exact: true });
  await structure.getByText('Source objects, relationships and transformations', { exact: true }).click();
  await expect(structure).toContainText('Relationships — preview only, not imported');
  await expect(structure).toContainText('Referenced object not present');
  await expect(structure).toContainText('related-to');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await structure.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`source-structure-${theme}-${width}.png`) });
    }
  }
  await expect(externalImport.getByRole('button', { name: 'Merge assertions into case' })).toBeDisabled();
  const selectedCase = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records.find(item => item.value.domain === 'intelligence-case.invalid')!;
  const destination = externalImport.getByLabel('Merge into existing case');
  await expect(destination.getByRole('option', { name: /intelligence-case\.invalid/u })).toHaveCount(1);
  await destination.selectOption(selectedCase.value.id);
  await externalImport.getByRole('button', { name: 'Merge assertions into case' }).click();
  await expect(caseWorkspaceActionStatus(page).filter({ hasText: 'Merged 1 external assertion' })).toBeVisible();

  const caseHead = page.locator('.case-head', { hasText: 'intelligence-case.invalid' });
  await caseHead.click();
  const response = await openCaseResponseWorkspace(page, '', 'advanced', 'Assessment');
  await response.getByText('Structure facts, hypotheses, unknowns, and next steps', { exact: true }).click();
  await expect(response).toContainText('external import · open');
  await expect(response).toContainText('External review source');
  await expect(response).toContainText('File SHA-256');
  await expect(response.locator('.publisher-validity time')).toHaveAttribute('datetime', '2099-01-01T00:00:00.000Z');
  await expect(response).toContainText('WHOISleuth did not collect or independently verify this claim');
});

test('a reported withdrawal traces exact claims across Cases without changing their decisions or receipts', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(CORRECTION_FIXTURE_TIME);
  const fixture = correctionFixture();
  const pin = fixture.record.evidencePins[0]!;
  const indicator = { type: 'indicator', spec_version: '2.1', id: 'indicator--00000000-0000-4000-8000-000000000006',
    pattern_type: 'stix', pattern: "[domain-name:value = 'example.test']", valid_from: CORRECTION_FIXTURE_TIME };
  const bundle = { type: 'bundle', id: 'bundle--00000000-0000-4000-8000-000000000001', objects: [indicator] };
  const preview = parseExternalIntelligenceDocument(bundle, 'a'.repeat(64), { now: CORRECTION_FIXTURE_TIME });
  const claim = externalIntelligenceAssertionContent(preview.items[0]!, preview);
  fixture.change({ assertion: { ...claim, evidencePinIds: [pin.id] } });
  fixture.change({ decision: { summary: 'Revisit the observation', rationale: 'The supplied source needs a second review.', evidencePinIds: [pin.id] } });
  fixture.change({ decision: { summary: 'Separate decision without the pin', rationale: 'Reviewed independently of the selected capture.' } });
  const sent = await fixture.deliver();
  const unrelated = await fixture.preparePacket(fixture.originalId, { category: 'A separate draft' });
  const another = createCaseRecord({ domain: 'second.example', title: 'Other retained copy' }, CORRECTION_FIXTURE_TIME);
  const other = updateCase([another], another.id, { assertion: claim }, CORRECTION_FIXTURE_TIME).record;
  const nonmatch = createCaseRecord({ domain: 'example.test', title: 'Only the hostname matches' }, CORRECTION_FIXTURE_TIME);
  await openSeededTimelineCase(page, fixture.record.domain, [fixture.record, other, nonmatch], CASE_SCHEMA_VERSION);
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  await importer.locator(':scope > summary').click();
  const saveBefore = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 3 });
  const blob = (name: string, json: unknown) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  await importer.locator(':scope > div input[type="file"]').first().setInputFiles(blob('withdrawal.stix.json', {
    ...bundle, objects: [{ ...indicator, revoked: true }],
  }));
  await importer.getByText('Review reported withdrawals · 2 matching Cases', { exact: true }).click();
  const review = importer.getByRole('region', { name: 'Reported withdrawal review' });
  const chooser = review.getByRole('combobox', { name: 'Matching Case to review' });
  await expect(chooser.getByRole('option', { name: /Only the hostname matches/u })).toHaveCount(0);
  await chooser.selectOption(fixture.record.id);
  await expect(review.getByRole('link', { name: 'Open Case assessment' })).toHaveAttribute('href', `/cases?case=${fixture.record.id}&section=assessment`);
  await review.getByText('Linked pins (1) and decisions sharing them (1)', { exact: true }).click();
  await expect(review.getByText('Revisit the observation', { exact: false })).toBeVisible();
  await expect(review.getByText('Separate decision without the pin', { exact: false })).toHaveCount(0);
  const packet = review.getByLabel('Earlier packet copies (JSON)');
  await expect(review.getByText('Unknown · no verified copy')).toBeVisible();
  await packet.setInputFiles(blob('different.json', unrelated.json));
  await expect(review.getByRole('status')).toContainText('0 verified');
  await expect(review.getByText('Unknown · no verified copy')).toBeVisible();
  const savedCopy = await buildInvestigationPackage({ workflow: 'Earlier response review', configurationDigestSha256: null,
    artifacts: [{ content: JSON.stringify(sent.packet.json) }] }, CORRECTION_FIXTURE_TIME, '2.11.0');
  await review.getByText('Use an earlier packet from a package', { exact: true }).click();
  await review.getByLabel('Earlier evidence package').setInputFiles({ name: 'recorded.zip', mimeType: 'application/zip', buffer: Buffer.from(savedCopy.bytes) });
  await review.getByRole('combobox', { name: 'Response packet entry' }).selectOption('artifact-1');
  await review.getByRole('button', { name: 'Add packet to this check' }).press('Enter');
  await expect(review.getByText('1 linked pin ID in this verified copy')).toBeVisible();
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await review.screenshot({ path: testInfo.outputPath(`withdrawal-${theme}-${width}.png`) });
  }
  await chooser.selectOption(other.id);
  await expect(review.getByText('There are no retained pins', { exact: false })).toBeVisible();
  await expect(packet).toHaveCount(0);
  await chooser.selectOption(fixture.record.id);
  await expect(review.getByText('Unknown · no verified copy')).toBeVisible();
  await expect(importer.getByRole('button', { name: 'Merge assertions into case' })).toBeDisabled();
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 3 })).records).toEqual(saveBefore.records);
});

test('MISP sightings qualify a claim in the preview without creating a retained finding of safety', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'intake.example');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  const importer = page.locator('details').filter({ has: page.getByText('Import external observations and claims', { exact: true }) });
  await importer.locator(':scope > summary').click();
  const uuid = '00000000-0000-4000-8000-000000000091';
  // Documented MISP shape: each sighting has its own UUID and names the attribute separately.
  const expiry = Math.floor(Date.now() / 1000) + 30 * 86_400;
  await importer.getByLabel('Choose an evidence file').setInputFiles({ name: 'sightings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ Event: {
    info: 'Example evidence', Attribute: [{ uuid, type: 'domain', value: 'intake.example' }],
    Sighting: [{ uuid: '00000000-0000-4000-8000-0000000000a1', attribute_uuid: uuid, type: '1', date_sighting: '1785376800', org_id: '7', Organisation: { id: '7', name: 'Example review team' }, source: 'private-reporter-note' },
      { uuid: '00000000-0000-4000-8000-0000000000a2', attribute_uuid: uuid, type: '2', date_sighting: String(expiry) }],
  } })) });
  await importer.getByText('MISP false-positive and expiry reports (2)', { exact: true }).click();
  await expect(importer.getByText('Reported false positive', { exact: true })).toBeVisible();
  await expect(importer.getByText('Declared expiry', { exact: true })).toBeVisible();
  await expect(importer).toContainText('a future expiry time is kept with the claim');
  await expect(importer).toContainText('Example review team');
  await expect(importer).not.toContainText('private-reporter-note');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await importer.getByLabel('Merge into existing case').selectOption(before.records[0]!.value.id);
  await importer.getByRole('button', { name: 'Merge assertions into case' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Merged 1 external assertion');
  const after = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(after.records[0]!.value.assertions[0]).toMatchObject({ kind: 'unknown', state: 'open',
    provenance: { externalId: uuid, publisherValidity: { validFrom: null, validUntil: new Date(expiry * 1000).toISOString() } } });
  expect(JSON.stringify(after)).not.toMatch(/Example review team|private-reporter-note|0000000000a[12]/u);
});

test('deleting a case removes it after confirmation', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'delete-me.invalid');

  page.on('dialog', (dialog) => dialog.accept());
  await page.getByText('Manage Case', { exact: true }).click();
  await page.locator('.case-actions .danger').click();

  await expect(page.locator('.case-head', { hasText: 'delete-me.invalid' })).toHaveCount(0);
});

test('a Case file needs a fresh workspace preview before the toolbar can merge it', async ({ page }, testInfo) => {
  await openCasesView(page);
  await createCase(page, 'local.invalid');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();

  const importPayload = {
    version: CASE_SCHEMA_VERSION,
    exportedAt: '2026-07-01T00:00:00.000Z',
    cases: [
      {
        id: 'imported-1',
        domain: 'imported.invalid',
        status: 'reviewing',
        disposition: 'suspicious',
        tags: ['phishing'],
        notes: [],
        source: 'lookup',
        evidenceHistory: [],
        createdAt: '2026-06-15T00:00:00.000Z',
        updatedAt: '2026-06-15T00:00:00.000Z',
      },
    ],
  };

  const fileChooserPromise = page.waitForEvent('filechooser');
  await page.locator('.file-tools > summary').click();
  await page.locator('.case-toolbar label', { hasText: 'Import Cases JSON' }).click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: 'cases.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(importPayload)),
  });

  const preview = page.getByRole('region', { name: 'Case import preview', exact: true });
  await expect(preview).toContainText('1 new · 0 existing Cases changed · 0 skipped');
  await preview.getByText('See new and changed Cases', { exact: true }).click();
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await preview.screenshot({ path: testInfo.outputPath(`case-import-${width}-${theme}.png`) });
  }
  const merge = preview.getByRole('button', { name: 'Merge reviewed Cases' });
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(before.records.map(item => item.value.domain)).toEqual(['local.invalid']);
  const peer = await page.context().newPage();
  try {
    await peer.goto('/cases');
    await createCase(peer, 'peer-change.example');
    const afterPeer = await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 2 });
    await merge.click();
    await expect(preview.getByRole('alert')).toContainText('Saved Cases changed');
    await expect(merge).toHaveCount(0);
    expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).toEqual(afterPeer);
    await preview.getByRole('button', { name: 'Review again' }).click();
    await expect(preview).toContainText('1 new · 0 existing Cases changed');
    await merge.click();
  } finally { await peer.close(); }
  await expect(caseWorkspaceActionStatus(page).filter({ hasText: 'Imported 1 new' })).toBeVisible();
  await expect(page.locator('.case-head', { hasText: 'local.invalid' })).toBeVisible();
  await expect(page.locator('.case-head', { hasText: 'imported.invalid' })).toBeVisible();
});

test('filtering by status narrows the visible cases', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'filter-a.invalid');
  await createCase(page, 'filter-b.invalid');

  // Escalate one.
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await page.locator('.case-head', { hasText: 'filter-a.invalid' }).click();
  await openCaseMetadata(page);
  await page.locator('.metadata-fields .field-grid select').first().selectOption('escalated');

  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await page.locator('.case-filters select').first().selectOption('escalated');
  await expect(page.locator('.case-head', { hasText: 'filter-a.invalid' })).toBeVisible();
  await expect(page.locator('.case-head', { hasText: 'filter-b.invalid' })).toHaveCount(0);
});

test('the Cases view has no horizontal overflow on a short mobile viewport', {
  tag: ['@analyst-journey', '@journey-reviewed-response-decision'],
}, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 });
  await openCasesView(page);
  await createCase(page, 'mobile.invalid');
  await openCaseSection(page, 'History');
  await page.locator('.note-edit textarea').fill('A fairly long note that should wrap rather than push the layout wider than the viewport.');
  await expectNoHorizontalOverflow(page);
});

test('the Lookup query prefills from the q parameter for case navigation', async ({ page }) => {
  await page.goto('/lookup?q=lookmeup.invalid');
  await expect(page.locator('#query')).toHaveValue('lookmeup.invalid');
});

test.describe('cases from Bulk', () => {
  test.use({ allowExpectedBulkLookup400Noise: true });

  const bulkDomains = ['bad-domain-1.invalid', 'bad-domain-2.invalid'];

  test('a case opened from a Bulk row appears in Monitor and marks the row', async ({ page }) => {
    await page.route('**/api/lookup**', (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Rejected in test', errorCode: 'INVALID_QUERY' }),
      }),
    );

    await page.goto('/bulk');
    await runBulkScan(page, bulkDomains, { failed: bulkDomains.length });

    const caseCell = page.locator('td[data-label="Case"]').first();
    const create = caseCell.getByRole('button', { name: /Create case/ });
    const disposition = caseCell.locator('select.case-disp');
    const release = await holdBrowserLocalTransaction(page);
    try {
      await create.focus();
      await page.keyboard.press('Enter');
      await expect(create).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(disposition).toHaveCount(0);
    } finally {
      await release();
    }
    // The repeat activation did not take focus ownership from the original save.
    await expect(disposition).toBeVisible();
    await expect(disposition).toBeFocused();
    await expect(caseCell.getByRole('link', { name: /^Open case for / })).toBeVisible();

    await page.goto('/monitor');
    await openConsoleView(page, 'cases');
    await expect(page.locator('.case-head', { hasText: 'bad-domain-1.invalid' })).toBeVisible();
    await expect(page.locator('.case-head', { hasText: 'bad-domain-1.invalid' }).locator('.badge').first()).toHaveText('New');
  });
});
