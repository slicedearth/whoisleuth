import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { openDashboardSecondaryWorkspaces, currentBrowserLocalDocument, migrateLegacyBrowserData, readBrowserLocalCollection, expectNoHorizontalOverflow, useTheme } from './helpers';
import { directoryRows, namedDatabase, openManager, SELECTION } from './browser-workspace-fixtures';
import { downloadWorkspaceArchive, reviewWorkspaceBackup, workspaceArchivePreview, workspaceArchiveRegion, workspaceArchiveSections, workspaceArchiveStatus } from './workspace-backup';
import { openConsoleView } from './console-navigation';
import { openImageReview } from './case-image-fixtures';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openRetainedFiles, storedFiles } from './case-attachment-fixtures';
import { buildWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { encryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { emptyAnalystReviewStateStore } from '../packages/monitoring/analyst-review-state-store.mts';
import type { CaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { decryptInvestigationPackage } from '../packages/investigation/investigation-package-crypto.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';

const NOW = '2026-09-01T00:00:00.000Z', PASSWORD = '<synthetic recovery fixture>';
const panel = (page: Page) => page.locator('details.recovery');

async function expectReadyPreview(page: Page) {
  const title = workspaceArchivePreview(page).getByRole('heading', { name: 'Choose saved data to add' });
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport({ ratio: 1 });
  const header = await page.locator('.shell > header').boundingBox();
  expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(header!.height);
}

async function review(page: Page, content: string) {
  await reviewWorkspaceBackup(page, { name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  await expect(panel(page).locator(':scope > summary')).toBeVisible();
  await panel(page).locator(':scope > summary').click();
}
test('compare two backups without importing, including a failed replacement and an encrypted copy', async ({page}, testInfo) => {
  const first = { ...createCase({domain: 'desk.example'}, NOW), id: 'first-record' };
  const a = await buildWorkspaceArchive({cases: [first]}, {generatedAt: NOW});
  const b = await buildWorkspaceArchive({cases: [{...first, id: 'second-record'}]}, {generatedAt: NOW});
  const encrypted = await encryptWorkspaceArchive(b, PASSWORD);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: /Import existing work/u }).click();
  const archive = workspaceArchiveRegion(page);
  const button = archive.getByRole('button', { name: 'Compare two backups' });
  await button.click();
  await expect(archive.getByLabel('File A', { exact: true })).toBeVisible();

  const saved = { ...createCase({ domain: 'existing.example' }, NOW), id: 'keep-me' };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [saved] }),
  }, { clearStorage: true, destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  await button.press('Enter');
  const region = archive.getByRole('region', { name: 'Compare two backups' });
  const choose = (side: string, value: unknown) => region.getByLabel('File ' + side, {exact: true}).setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
  });
  await choose('A', a);
  await choose('B', encrypted);
  const phrase = region.getByLabel('Passphrase B', {exact: false});
  await phrase.fill(PASSWORD);
  const compare = region.getByRole('button', {name: 'Compare files'});
  await compare.press('Enter');
  const changes = region.getByRole('list', {name: 'Changed records'});
  await expect(changes.getByRole('listitem')).toHaveCount(2);
  await expect(changes).toContainText('first-record');
  await expect(changes).toContainText('second-record');
  await expect(region.getByText('Neither backup requires original files.')).toBeVisible();
  await expect(phrase).toHaveValue('');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({width, height: 844});
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({page}).include('[aria-label="Compare two backups"]').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) {
      await region.getByLabel('Hide identical sections').evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: testInfo.outputPath(`compare-${width}.png`) });
    }
  }
  await region.getByLabel('Hide identical sections').uncheck();
  await expect(region.getByRole('list', {name: 'Backup sections compared'}).getByRole('listitem')).toHaveCount(a.manifest.sectionCount);
  await phrase.fill('different backup passphrase');
  await compare.click();
  await expect(region.getByRole('alert')).toContainText('Could not check backup B');
  await expect(changes).toHaveCount(0);
  await choose('B', a);
  await compare.click();
  await expect(region.getByRole('status')).toContainText(`${a.manifest.sectionCount} of ${a.manifest.sectionCount}`);
  await region.getByLabel('File A', { exact: true }).setInputFiles([]);
  await expect(compare).toBeDisabled();
  await expect(region.getByRole('list', { name: 'Backup sections compared' })).toHaveCount(0);
  await choose('A', a);
  await expect(compare).toBeEnabled();
  await region.getByRole('button', {name: 'Clear files'}).click();
  await expect(compare).toBeDisabled();
  await archive.getByRole('button', {name: 'Close comparison'}).click();
  await expect(region).toHaveCount(0);
  const { content } = await downloadWorkspaceArchive(page);
  expect(JSON.parse(content).sections.cases.cases.map(({ id }: { id: string }) => id)).toEqual([saved.id]);
});

test('compare two backups and preview only chosen records from the encrypted source before adding data', async ({ page }) => {
  const saved = { ...createCase({ domain: 'saved.example' }, NOW), id: 'saved' };
  const shared = { ...createCase({ domain: 'review.example' }, NOW), id: 'case-review' };
  const original = Buffer.from('retained original');
  const a = await buildWorkspaceArchive({ cases: [{ ...shared, status: 'reviewing' }] }, { generatedAt: NOW });
  const b = await buildWorkspaceArchive({
    cases: [{ ...shared, status: 'monitoring',
      notes: [{ id: 'note', body: 'Private saved note', createdAt: NOW }],
      attachments: [{ id: 'attachment', fileName: 'private-original.txt', mediaType: 'application/octet-stream',
        observedAt: NOW, retainedAt: NOW, source: null, digestSha256: 'sha256:' + createHash('sha256').update(original).digest('hex'), byteLength: original.length }],
    }, { ...createCase({ domain: 'unselected.example' }, NOW), id: 'unselected',
      decisions: [{ id: 'review-only', summary: 'Private summary', rationale: 'Private reason', confidence: 'low',
        confidenceBasis: '', evidencePinIds: [], createdAt: NOW }] }],
    watchlists: { Pending: { updatedAt: NOW, results: [{ domain: 'waiting.example', availability: 'registered' }], history: [], baseline: [] } },
  }, { generatedAt: NOW });
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [saved] }),
  }, { clearStorage: true, destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const archive = workspaceArchiveRegion(page);
  await archive.getByRole('button', { name: 'Compare two backups' }).press('Enter');
  const region = archive.getByRole('region', { name: 'Compare two backups' });
  for (const [side, value] of [['A', a], ['B', await encryptWorkspaceArchive(b, PASSWORD)]] as const) {
    await region.getByLabel('File ' + side, { exact: true }).setInputFiles({
      name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
    });
  }
  await region.getByLabel('Passphrase B').fill(PASSWORD);
  await region.getByRole('button', { name: 'Compare files' }).press('Enter');
  await region.getByText(/Cases that require originals/u).press('Enter');
  const requirements = region.getByRole('list', { name: 'Different original requirements' });
  await expect(requirements).toContainText('case-review');
  await expect(requirements).toContainText('Only B: 1');
  const changed = region.getByRole('list', { name: 'Changed records' }).getByRole('listitem');
  await expect(changed).toHaveCount(3);
  const candidate = changed.filter({ hasText: 'case-review' });
  await candidate.locator('summary').press('Enter');
  await expect(candidate.getByText(/A: Reviewing · B: Monitoring/u)).toBeVisible();
  await expect(region).not.toContainText(/private-original|Private saved note|review\.example/u);
  const filter = region.getByLabel('Show records');
  await filter.selectOption('decisions');
  await expect(changed).toHaveCount(2);
  const unique = changed.filter({ hasText: 'unselected' });
  await unique.getByText(/Saved decisions \(1\)/u).press('Enter');
  await expect(unique).toContainText('Decision review-only · Only B');
  await expect(unique).not.toContainText(/Private summary|Private reason|unselected\.example/u);
  const pick = candidate.getByRole('checkbox');
  await pick.press('Space');
  await expect(pick).toBeChecked();
  await region.getByLabel('Recovery source').selectOption('B');
  await expect(pick).not.toBeChecked();
  await pick.press('Space');
  await filter.selectOption('');
  await changed.filter({ hasText: 'Pending' }).getByRole('checkbox').check();
  await expect(region).toContainText('2 selected from B');
  const show = region.getByRole('button', { name: 'Preview selected records from B' });
  await expect(show).toBeDisabled();
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('[aria-label="Compare two backups"]').analyze()).violations).toEqual([]);
  }
  const unlock = region.getByLabel('Re-enter passphrase for backup B');
  await unlock.fill('wrong passphrase for this file');
  await show.press('Enter');
  await expect(region.getByRole('alert')).toContainText('Could not reopen');
  await expect(unlock).toHaveValue('');
  await expect(workspaceArchivePreview(page)).toHaveCount(0);
  await unlock.fill(PASSWORD);
  await show.press('Enter');
  const preview = workspaceArchivePreview(page);
  await expect(preview).toContainText('Reviewing 2 selected records from backup B');
  await expectReadyPreview(page);
  await expect(workspaceArchiveSections(page)).toHaveCount(2);
  await expect(preview).not.toContainText('unselected');
  await expect(panel(page)).toHaveCount(0);
  await preview.getByText('Check backup files without restoring').click();
  await preview.getByLabel('Choose originals to check').setInputFiles({ name: 'renamed.txt', mimeType: 'text/plain', buffer: original });
  await expect(preview).toContainText('1 of 1 required originals matched');
  await preview.getByRole('checkbox', { name: /Watchlists/u }).uncheck();
  const add = preview.getByRole('button', { name: 'Add selected data' });
  await expect(add).toBeEnabled();
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await add.press('Enter');
  await expect(workspaceArchiveStatus(page)).toContainText('Added backup data from 1 section');
  await page.reload();
  const restored = JSON.parse((await downloadWorkspaceArchive(page)).content).sections;
  expect(restored.cases.cases.map((item: { id: string }) => item.id).sort()).toEqual(['case-review', 'saved']);
  expect(restored.cases.cases.find((item: { id: string }) => item.id === 'case-review')).toMatchObject({
    status: 'monitoring', notes: [{ body: 'Private saved note' }],
  });
  expect(restored.watchlists.watchlists).toEqual({});
  expect(await storedFiles(page)).toHaveLength(0);
});

test('a concurrent decision stops the whole selected import until its preview is refreshed', async ({ page }) => {
  const saved = { ...createCase({ domain: 'saved.example' }, NOW), id: 'keep' };
  const pending = { ...createCase({ domain: 'pending.example' }, NOW), id: 'pending' };
  const decision = { subjectKey: 'review:case:' + 'a'.repeat(64), evidenceFamily: 'case', reviewedFingerprint: 'material:' + 'b'.repeat(64),
    disposition: 'resolved', reviewedAt: NOW, reviewDueAt: null, expiresAt: null, rationale: 'Private decision',
    caseIds: [pending.id], campaignIds: [], history: [], historyOmitted: 0 };
  const backup = async (data: unknown) => ({
    name: 'backup.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(await buildWorkspaceArchive(data, { generatedAt: NOW }))),
  });
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [saved] }),
  }, { clearStorage: true, destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  const archive = workspaceArchiveRegion(page);
  await archive.getByRole('button', { name: 'Compare two backups' }).click();
  const region = archive.getByRole('region', { name: 'Compare two backups' });
  await region.getByLabel('File A', { exact: true }).setInputFiles(await backup({
    cases: [pending], analystReviewState: { ...emptyAnalystReviewStateStore(), records: [decision] },
  }));
  await region.getByLabel('File B', { exact: true }).setInputFiles(await backup({}));
  await region.getByRole('button', { name: 'Compare files' }).click();
  const rows = region.getByRole('list', { name: 'Changed records' });
  await rows.getByRole('checkbox', { name: /Case ID pending/u }).check();
  await rows.getByRole('checkbox', { name: /Review subject/u }).check();
  await region.getByRole('button', { name: 'Preview selected records from A' }).click();
  const preview = workspaceArchivePreview(page);
  await expect(preview).toContainText('New · Saved disposition: Not saved → Resolved');
  await expect(preview).not.toContainText('Private decision');
  const peer = await page.context().newPage();
  try {
    await peer.goto('/dashboard');
    const prior = { ...decision, disposition: 'open', reviewedAt: '2026-08-31T12:00:00.000Z', rationale: 'Earlier review' };
    await reviewWorkspaceBackup(peer, await backup({ analystReviewState: { ...emptyAnalystReviewStateStore(), records: [prior] } }));
    await workspaceArchivePreview(peer).getByRole('button', { name: 'Add selected data' }).click();
    await expect(workspaceArchiveStatus(peer)).toContainText('Added backup data');
  } finally { await peer.close(); }
  const add = preview.getByRole('button', { name: 'Add selected data' });
  await add.click();
  await expect(workspaceArchiveStatus(page)).toContainText('selected decisions changed');
  await expect(add).toBeDisabled();
  expect((await readBrowserLocalCollection(page, 'cases')).records.map(record => record.value.id)).toEqual(['keep']);
  await preview.getByRole('button', { name: 'Refresh decision preview' }).press('Enter');
  await expect(preview).toContainText('Updated · Saved disposition: Open → Resolved');
  await expect(preview).not.toContainText('Earlier review');
  await expect(add).toBeEnabled();
  await add.click();
  await expect(workspaceArchiveStatus(page)).toContainText('Added backup data from 2 sections');
  await page.reload();
  const restored = JSON.parse((await downloadWorkspaceArchive(page)).content).sections;
  expect(restored.cases.cases.map((item: { id: string }) => item.id).sort()).toEqual(['keep', 'pending']);
  expect(restored.analystReviewState.records).toMatchObject([{ disposition: 'resolved', history: [{ disposition: 'open' }] }]);
});

async function start(page: Page, name = 'Recovery fixture', encrypted = false) {
  const recovery = panel(page);
  await recovery.getByLabel('Rehearsal workspace name', { exact: true }).fill(name);
  if (encrypted) {
    await recovery.getByLabel('Rehearsal passphrase', { exact: true }).fill(PASSWORD);
    await recovery.getByLabel('Confirm rehearsal passphrase', { exact: true }).fill(PASSWORD);
  } else await recovery.getByRole('checkbox', { name: 'Encrypt rehearsal workspace', exact: true }).uncheck();
  await recovery.getByRole('button', { name: 'Create rehearsal and restore', exact: true }).focus();
  await page.keyboard.press('Enter');
  return recovery;
}
async function deleteRehearsal(page: Page) {
  await panel(page).getByRole('button', { name: 'Delete rehearsal workspace', exact: true }).click();
  await panel(page).getByRole('button', { name: 'Confirm rehearsal deletion', exact: true }).click();
  await expect(panel(page).getByRole('status')).toHaveText('Rehearsal workspace deleted. The active workspace is unchanged.');
  await expect(panel(page).getByRole('status')).toBeFocused();
  expect(await directoryRows(page)).toEqual([]);
}
async function simpleBackup(attachments: CaseAttachment[] = []) {
  return JSON.stringify(await buildWorkspaceArchive({ cases: [{ ...createCase({ domain: 'recovery.example' }, NOW), id: 'recovery-case', ...(attachments.length ? { attachments } : {}) }] }, { generatedAt: NOW }));
}

test('a deletion confirmation never carries over to another rehearsal', async ({ page }) => {
  await page.goto('/dashboard');
  await review(page, await simpleBackup());
  const recovery = await start(page, 'First rehearsal');
  const remove = recovery.getByRole('button', { name: 'Delete rehearsal workspace', exact: true });
  const confirm = recovery.getByRole('button', { name: 'Confirm rehearsal deletion', exact: true });
  await remove.click();
  await expect(confirm).toBeVisible();
  await recovery.getByRole('button', { name: 'Keep rehearsal workspace' }).click();
  await expect(recovery.getByRole('status')).toContainText('Kept First rehearsal');
  await start(page, 'Second rehearsal');
  await expect(remove).toHaveAttribute('aria-expanded', 'false');
  await expect(confirm).toHaveCount(0);
  expect((await directoryRows(page)).map(row => row.name).sort()).toEqual(['First rehearsal', 'Second rehearsal']);
});

test('encrypted recovery reopens both case-distinct originals byte for byte', { tag: '@native-edge-encrypted' }, async ({ page }) => {
  // Use Node's native ESM loader for the real worker-backed package writers.
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', `
    import { makeWorkspaceFixture, passphrase } from './test/native-workspace-fixture.mts';
    process.stdout.write(JSON.stringify({ ...await makeWorkspaceFixture(), passphrase }));
  `], { timeout: 15_000, maxBuffer: 128 * 1024 });
  const { backup, bundle, filesOnly, passphrase } = JSON.parse(stdout);
  await page.goto('/dashboard');
  await reviewWorkspaceBackup(page, { name: 'protected.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  const archive = workspaceArchiveRegion(page);
  await archive.getByLabel('Backup passphrase', { exact: true }).fill(passphrase);
  await page.setViewportSize({ width: 320, height: 700 });
  await archive.getByRole('button', { name: 'Unlock and review', exact: true }).press('Enter');
  await expectReadyPreview(page);
  await panel(page).locator(':scope > summary').click();
  const name = 'Reopened recovery';
  const recovery = await start(page, name, true);
  const packageInput = recovery.getByLabel('Restore evidence package', { exact: true });
  const select = async (zip: string) => {
    await expect(packageInput).toBeEnabled();
    await packageInput.setInputFiles({
      name: 'evidence.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64'),
    });
  };
  await select(bundle);
  await expect(recovery.getByRole('alert')).toContainText('No files from this operation were added');
  await select(filesOnly);
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  await recovery.getByRole('button', { name: 'Keep rehearsal workspace' }).click();
  await expect(recovery.getByRole('status')).toContainText(`Kept ${name}`);
  await page.reload();
  const manager = await openManager(page);
  await manager.getByRole('button', { name: `Open workspace ${name}`, exact: true }).click();
  await Promise.all([page.waitForEvent('load'), manager.getByRole('button', { name: 'Switch workspace', exact: true }).click()]);
  await expect(page.getByRole('heading', { name: `Unlock ${name}`, exact: true })).toBeVisible();
  await page.getByLabel('Workspace passphrase', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await openConsoleView(page, 'cases');
  await page.getByRole('link', { name: /Café review handoff\.example/u }).click();
  const files = await openRetainedFiles(page);
  for (const [prefix, expected] of [['Café', '000d0a80ff00'], ['café', '000d0a80ff01']] as const) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      files.getByRole('button', { name: new RegExp('^Download original ' + prefix, 'u') }).click(),
    ]);
    expect((await readFile(await download.path())).toString('hex')).toBe(expected);
  }
});

test('downloaded backup and file packages rehearse independently without switching or changing the active workspace', async ({ page }, testInfo) => {
  test.slow(); // One behavioural journey includes the complete rendering matrix.
  const { bytes } = await openImageReview(page, 2);
  await page.goto('/dashboard');
  const before = await readBrowserLocalCollection(page, 'cases');
  const originalSelection = await page.evaluate(key => sessionStorage.getItem(key), SELECTION);
  const { content } = await downloadWorkspaceArchive(page);
  const archiveRegion = workspaceArchiveRegion(page);
  await archiveRegion.getByText('Storage and backup health', { exact: true }).click();
  const footprintSummary = archiveRegion.getByText('Space used by this workspace', { exact: true });
  await footprintSummary.click();
  const footprint = archiveRegion.getByRole('region', { name: 'Workspace storage breakdown' });
  const casesSize = footprint.getByText('Cases', { exact: true }).locator('..');
  await expect(casesSize).toContainText(`1 distinct original referenced · ${bytes.byteLength.toLocaleString('en-AU')} bytes`);
  await expect(casesSize).toContainText(/\d+ records? · [\d,]+ bytes of [\d,]+ bytes/u);
  await footprintSummary.click(); await expect(footprint).toHaveCount(0);
  const preparedCoverage = page.locator('.backup-coverage');
  await preparedCoverage.locator(':scope > summary').click();
  await expect(preparedCoverage).toContainText('2 Case file references require 1 distinct original file (');
  await expect(preparedCoverage).toContainText('Saved review position');
  await expect(preparedCoverage).toContainText('Unfinished Case forms');
  await expect(preparedCoverage).toContainText('not confirmation of a completed download or restore');
  const fileBackup = page.locator('.file-backup');
  await expect(fileBackup.locator(':scope > summary')).toContainText('1 referenced file separately');
  await fileBackup.locator(':scope > summary').click();
  const packagePassphrase = 'independent recovery package passphrase';
  await fileBackup.getByRole('checkbox', { name: 'Encrypt package download', exact: true }).check();
  await fileBackup.getByLabel('Package passphrase', { exact: true }).fill(packagePassphrase);
  await fileBackup.getByLabel('Confirm package passphrase', { exact: true }).fill(packagePassphrase);
  const pending = page.waitForEvent('download');
  await fileBackup.getByRole('button', { name: 'Download private package', exact: true }).click();
  await expect(fileBackup.getByRole('status').filter({ hasText: '1 of 1 groups prepared here' })).toBeVisible();
  const filePackage = await readFile((await (await pending).path())!);
  const independent = (await decryptInvestigationPackage(filePackage, packagePassphrase)).review;
  expect(independent.identityVerified).toBe(true); expect(independent.contents.size).toBe(1);
  expect(Buffer.from(independent.contents.get('artifact-1')!)).toEqual(bytes);
  expect(independent.manifest.artifacts[0]).toMatchObject({ source: { identity: null, observedAt: null } });
  await review(page, content);
  const coverage = panel(page).locator('.backup-coverage');
  await coverage.locator(':scope > summary').click();
  await expect(coverage).toContainText('2 Case file references require 1 distinct original file (');
  const checkSummary = workspaceArchiveRegion(page).getByText('Check backup files without restoring', { exact: true });
  const databases = () => page.evaluate(async () => (await indexedDB.databases()).map(info => info.name).sort());
  const observedDatabases = await databases();
  await checkSummary.click();
  const check = workspaceArchiveRegion(page).getByRole('region', { name: 'Backup file check', exact: true });
  await check.getByText('See which originals still need a match', { exact: true }).click();
  const missing = check.getByRole('region', { name: 'Originals not matched in this check', exact: true });
  await expect(missing.getByText(`sha256:${createHash('sha256').update(bytes).digest('hex')}`, { exact: true })).toBeVisible();
  await check.getByLabel('Choose originals to check').setInputFiles({ name: 'same-name.png', mimeType: 'image/png', buffer: Buffer.alloc(bytes.length, 1) });
  await expect(check.getByRole('status')).toContainText('0 of 1 required originals matched · 1 not matched');
  await expect(check.getByRole('status')).toContainText('1 unrelated file');
  await expect(check).toContainText('0 of 1 covered by selections usable for recovery');
  const mixed = await buildInvestigationPackage({ workflow: 'Recovery fixture', configurationDigestSha256: null,
    artifacts: [{ content: bytes, mediaType: 'image/png' }, { content: '{"note":"Supplemental report"}' }] }, NOW, '2.6.0');
  const mixedFile = { name: 'mixed.zip', mimeType: 'application/zip', buffer: Buffer.from(mixed.bytes) };
  await check.getByLabel('Choose a backup evidence package').setInputFiles(mixedFile);
  await expect(check.getByRole('status')).toContainText('1 of 1 required originals matched · 0 not matched');
  await expect(check.getByRole('status')).toContainText('1 unrelated file');
  await expect(check.getByRole('status')).toContainText('cannot be used for recovery as selected');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    await expect(check.getByText(/cannot be used for recovery as selected/u)).toBeVisible();
    if (captureVisualEvidenceEnabled()) await check.screenshot({ path: testInfo.outputPath(`backup-preflight-${width}-${theme}.png`) });
  }
  await check.getByLabel('Choose a backup evidence package').setInputFiles({ name: 'files.wlep', mimeType: 'application/octet-stream', buffer: filePackage });
  const checkPassphrase = check.getByLabel('Unlock package passphrase');
  await expect(checkPassphrase).toBeVisible();
  await expect(check.getByRole('status')).toContainText('1 of 1 required originals matched');
  await expect(check.getByRole('status')).not.toContainText('cannot be used for recovery as selected');
  await expect(check.getByRole('status')).not.toContainText('meets the recovery file requirements');
  await checkPassphrase.fill(packagePassphrase); await checkPassphrase.press('Enter');
  await expect(check.getByRole('status')).toContainText('meets the recovery file requirements');
  await expect(check).toContainText('1 of 1 covered by selections usable for recovery');
  await expect(check.getByText('See which originals still need a match', { exact: true })).toHaveCount(0);
  expect(await databases()).toEqual(observedDatabases);
  expect((await readBrowserLocalCollection(page, 'cases')).records).toEqual(before.records);
  expect(await page.evaluate(key => sessionStorage.getItem(key), SELECTION)).toBe(originalSelection);
  await checkSummary.click(); await expect(check).toHaveCount(0); await checkSummary.click();
  await expect(check.getByRole('status')).toContainText('0 of 1 required originals matched');
  await checkSummary.click();
  const recovery = await start(page);
  await recovery.getByText('Recovery set index', { exact: true }).click();
  const archiveIndex = recovery.getByRole('region', { name: 'Selected workspace backup', exact: true });
  const sourceIndex = recovery.getByRole('region', { name: 'Matching recovery sources', exact: true });
  await expect(archiveIndex).toContainText(`sha256:${createHash('sha256').update(content).digest('hex')}`);
  await expect(archiveIndex).toContainText(`${Buffer.byteLength(content).toLocaleString()} bytes`);
  await expect(archiveIndex).toContainText(`whoisleuth.workspace-archive v${JSON.parse(content).version}`);
  await expect(sourceIndex.locator('ol > li')).toHaveCount(0);
  await expect(recovery.getByRole('status')).toContainText('recovery is not fully verified');
  await expect(recovery.locator('.result')).toContainText('0 of 1 unique files verified · 1 missing');
  const [row] = await directoryRows(page); expect(row).toBeDefined();
  const destination = namedDatabase(row!.id);
  expect((await readBrowserLocalCollection(page, 'cases', { databaseName: destination })).records.map(item => item.value)).toEqual(before.records.map(item => item.value));
  expect(await page.evaluate(id => navigator.locks.request(`whoisleuth-workspace:whoisleuth-workspace-${id}-v1`, { mode: 'shared', ifAvailable: true }, lock => Boolean(lock)), row!.id)).toBe(false);
  await recovery.getByLabel('Restore evidence package', { exact: true }).setInputFiles(mixedFile);
  await expect(recovery.getByRole('alert')).toContainText('No files from this operation were added');
  await expect(sourceIndex.locator('ol > li')).toHaveCount(0);
  expect(await storedFiles(page, destination)).toHaveLength(0);
  await recovery.getByLabel('Restore evidence package', { exact: true }).setInputFiles({ name: 'files.wlep', mimeType: 'application/octet-stream', buffer: filePackage });
  const packagePassword = recovery.getByLabel('Unlock package passphrase', { exact: true });
  await expect(packagePassword).toBeFocused();
  expect(await storedFiles(page, destination)).toHaveLength(0);
  await packagePassword.fill('wrong recovery package passphrase'); await page.keyboard.press('Enter');
  await expect(recovery.getByRole('alert')).toContainText('could not be unlocked and verified');
  await expect(sourceIndex.locator('ol > li')).toHaveCount(0);
  expect(await storedFiles(page, destination)).toHaveLength(0);
  await expect(packagePassword).toBeFocused(); await expect(packagePassword).toHaveValue('');
  await packagePassword.fill(packagePassphrase); await page.keyboard.press('Enter');
  await expect(recovery.getByRole('status')).toContainText('Recovery verified for the selected backup data and every referenced file.');
  const packageDigest = `sha256:${createHash('sha256').update(filePackage).digest('hex')}`;
  await expect(sourceIndex.locator('ol > li')).toHaveCount(1);
  await expect(sourceIndex).toContainText(packageDigest);
  await expect(sourceIndex).toContainText(`${filePackage.length.toLocaleString()} bytes`);
  await expect(sourceIndex).toContainText('whoisleuth.investigation-manifest v4');
  await expect(sourceIndex).toContainText('Encrypted package v1 · 1 matched original');
  await expect(sourceIndex).not.toContainText('files.wlep');
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: async (value: string) => { Reflect.set(window, 'recoverySetCopiedDigest', value); } } }); });
  const packageRow = sourceIndex.getByRole('listitem').filter({ has: page.getByText(packageDigest, { exact: true }) });
  await expect(packageRow).toHaveCount(1);
  const copyPackageDigest = packageRow.getByRole('button');
  await expect(copyPackageDigest).toHaveCount(1);
  await copyPackageDigest.focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => Reflect.get(window, 'recoverySetCopiedDigest'))).toBe(packageDigest);
  expect((await storedFiles(page, destination))[0]!.bytes).toEqual([...bytes]);
  await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles({ name: 'renamed.png', mimeType: 'image/png', buffer: bytes });
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  await expect(sourceIndex.locator('ol > li')).toHaveCount(0);
  await expect(sourceIndex).toContainText('1 original file supplied directly');
  await recovery.getByLabel('Restore evidence package', { exact: true }).setInputFiles({ name: 'renamed-package.wlep', mimeType: 'application/octet-stream', buffer: filePackage });
  await packagePassword.fill(packagePassphrase); await page.keyboard.press('Enter');
  await expect(sourceIndex.locator('ol > li')).toHaveCount(1);
  await expect(sourceIndex).toContainText(packageDigest);
  await expect(sourceIndex).toContainText('0 original files supplied directly');
  expect(await storedFiles(page, destination)).toHaveLength(1);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(await page.evaluate(key => sessionStorage.getItem(key), SELECTION)).toBe(originalSelection);
  await recovery.getByText('Section comparison', { exact: true }).click();
  expect((await new AxeBuilder({ page }).include('details.recovery').analyze()).violations).toEqual([]);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 1920, 2560, 3840]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await recovery.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
      expect(await recovery.evaluate(element => [...element.querySelectorAll('button,input')].filter(control => control.getClientRects().length).every(control => {
        const parent = element.getBoundingClientRect(), rect = control.getBoundingClientRect();
        return rect.width > 0 && rect.left >= parent.left - 1 && rect.right <= parent.right + 1;
      }))).toBe(true);
      if (captureVisualEvidenceEnabled()) { await recovery.screenshot({ path: testInfo.outputPath(`recovery-${theme}-${width}.png`) }); }
      if (captureVisualEvidenceEnabled() && (width === 320 || width === 1280)) {
        await sourceIndex.evaluate(element => element.scrollIntoView({ block: 'center' }));
        await page.screenshot({ path: testInfo.outputPath(`recovery-set-viewport-${theme}-${width}.png`) });
      }
      if (width === 320 || width === 1280 || width === 3840) {
        const summary = recovery.locator(':scope > summary');
        // Element screenshots reposition the page without changing focus. Make
        // each viewport exercise a new focus transition, not an already-focused
        // control moved by the screenshot operation itself.
        await summary.evaluate(element => (element as HTMLElement).blur());
        await summary.focus(); await expect(summary).toBeInViewport({ ratio: 1 });
        const header = await page.getByRole('banner').boundingBox(), target = await summary.boundingBox();
        expect(header).not.toBeNull(); expect(target).not.toBeNull();
        expect(target!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`recovery-viewport-${theme}-${width}.png`) }); }
      }
    }
  }
  await deleteRehearsal(page);
  await expect(sourceIndex.locator('ol > li')).toHaveCount(0);
  expect(await page.evaluate(name => indexedDB.databases().then(rows => rows.some(item => item.name === name)), destination)).toBe(false);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await review(page, `${content}\n`);
  await panel(page).getByText('Recovery set index', { exact: true }).click();
  await expect(archiveIndex).toContainText(`sha256:${createHash('sha256').update(`${content}\n`).digest('hex')}`);
  await expect(archiveIndex).not.toContainText(`sha256:${createHash('sha256').update(content).digest('hex')}`);
  await expect(sourceIndex.locator('ol > li')).toHaveCount(0);
  await expect(panel(page).locator('.result')).toHaveCount(0);
});

test('selecting the next backup group retains keyboard focus and clears the previous group error', async ({ page }) => {
  // Metadata-only fixtures deliberately leave both retained bodies unavailable.
  const attachments: CaseAttachment[] = ['a', 'b'].map((id) => ({
    id: `original-${id}`, fileName: `attachment-${id}.bin`, mediaType: 'application/octet-stream',
    source: null, observedAt: null, retainedAt: NOW, byteLength: 40 * 1024 * 1024, digestSha256: `sha256:${id.repeat(64)}`,
  }));
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', {
    cases: [{ ...createCase({ domain: 'recovery.example' }, NOW), attachments }],
  }) }, { clearStorage: true, destination: '/dashboard' });
  await downloadWorkspaceArchive(page);
  const backup = page.locator('.file-backup');
  await backup.locator(':scope > summary').click();
  const group = backup.getByRole('combobox', { name: 'Backup file group', exact: true });
  await expect(group.getByRole('option')).toHaveCount(2);
  await group.selectOption('1');
  await backup.getByRole('button', { name: 'Download private package', exact: true }).click();
  await expect(backup.getByRole('alert')).toBeVisible();
  await backup.getByRole('button', { name: 'Select next unprepared group', exact: true }).press('Enter');
  await expect(group).toHaveValue('0');
  await expect(group).toBeFocused();
  await expect(backup.getByRole('alert')).toHaveCount(0);
  await expect(backup.getByRole('status').filter({ hasText: '0 of 2 groups prepared' })).toBeVisible();
});

test('encrypted backup cannot create a plaintext rehearsal and leaving does not silently delete it', async ({ page }, testInfo) => {
  const body = Buffer.from('Encrypted rehearsal original bytes.');
  const envelope = await encryptWorkspaceArchive(JSON.parse(await simpleBackup([{ id: 'protected-original', fileName: 'original.bin', mediaType: 'application/octet-stream',
    source: null, observedAt: null, retainedAt: NOW, byteLength: body.length, digestSha256: `sha256:${createHash('sha256').update(body).digest('hex')}` }])), PASSWORD);
  await page.goto('/dashboard');
  await reviewWorkspaceBackup(page, { name: 'protected.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(envelope)) });
  await workspaceArchiveRegion(page).getByLabel('Backup passphrase', { exact: true }).fill(PASSWORD);
  await workspaceArchiveRegion(page).getByRole('button', { name: 'Unlock and review', exact: true }).click();
  await panel(page).locator(':scope > summary').click();
  await panel(page).getByText('Recovery set index', { exact: true }).click();
  const archiveIndex = panel(page).getByRole('region', { name: 'Selected workspace backup', exact: true });
  await expect(archiveIndex).toContainText(`sha256:${createHash('sha256').update(JSON.stringify(envelope)).digest('hex')}`);
  await expect(archiveIndex).toContainText('whoisleuth.encrypted-workspace-archive v1');
  await expect(panel(page).getByRole('checkbox', { name: 'Encrypt rehearsal workspace', exact: true })).toBeChecked();
  await expect(panel(page).getByRole('checkbox', { name: 'Encrypt rehearsal workspace', exact: true })).toBeDisabled();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 }); await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await panel(page).screenshot({ path: testInfo.outputPath(`recovery-form-${theme}-${width}.png`) }); }
    }
  }
  const recovery = await start(page, 'Protected rehearsal', true);
  await expect(recovery.getByRole('status')).toContainText('recovery is not fully verified');
  await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles({ name: 'renamed.bin', mimeType: 'application/octet-stream', buffer: body });
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  const [row] = await directoryRows(page); expect(row).toHaveProperty('encryption');
  const persisted = await storedFiles(page, namedDatabase(row!.id));
  expect(persisted).toHaveLength(1); expect(persisted[0]!.codec).toBe('aes-gcm-hmac-v1');
  expect(persisted[0]!.bytes).toHaveLength(body.length + 28); expect(persisted[0]!.bytes).not.toEqual([...body]);
  const raw = await page.evaluate(async name => {
    const request = indexedDB.open(name); const db = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const tx = db.transaction('records'), records = tx.objectStore('records').getAll();
      await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
      return JSON.stringify(records.result);
    } finally { db.close(); }
  }, namedDatabase(row!.id));
  expect(raw).not.toContain('recovery.example'); expect(raw).not.toContain('recovery-case'); expect(raw).toContain('aes-gcm-hmac-v1');
  await page.reload();
  expect(await directoryRows(page)).toHaveLength(1);
  expect(await page.evaluate(id => navigator.locks.request(`whoisleuth-workspace:whoisleuth-workspace-${id}-v1`, { mode: 'shared', ifAvailable: true }, lock => Boolean(lock)), row!.id)).toBe(true);
});

test('recovery package index keeps distinct matching groups separate from failed destination verification', async ({ page }, testInfo) => {
  const bodies = [Buffer.from('First recovery group'), Buffer.from('Second recovery group')];
  const references: CaseAttachment[] = bodies.map((body, index) => ({ id: `group-${index}`, fileName: `private-group-${index}.txt`,
    mediaType: 'application/octet-stream', source: null, observedAt: null, retainedAt: NOW, byteLength: body.length,
    digestSha256: `sha256:${createHash('sha256').update(body).digest('hex')}` }));
  const packages = await Promise.all(bodies.map(content => buildInvestigationPackage({ workflow: 'Recovery fixture', configurationDigestSha256: null,
    artifacts: [{ content, mediaType: 'application/octet-stream' }] }, NOW, '2.6.0')));
  const backup = await simpleBackup(references);
  await page.goto('/dashboard'); await review(page, backup);
  await page.evaluate(() => {
    const original = crypto.subtle.digest.bind(crypto.subtle);
    const scope = window as unknown as { recoveryDigestHeld: boolean; releaseRecoveryDigest: () => void };
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    scope.recoveryDigestHeld = false;
    scope.releaseRecoveryDigest = () => { crypto.subtle.digest = original; release(); };
    crypto.subtle.digest = async (algorithm, data) => {
      if (new TextDecoder().decode(data).includes('"id":"recovery-case"')) {
        crypto.subtle.digest = original;
        scope.recoveryDigestHeld = true;
        await held;
      }
      return original(algorithm, data);
    };
  });
  const recovery = await start(page);
  await recovery.getByText('Recovery set index', { exact: true }).click();
  const index = recovery.getByRole('region', { name: 'Matching recovery sources', exact: true });
  const packageInput = recovery.getByLabel('Restore evidence package', { exact: true });
  const inventoryButton = recovery.getByRole('button', { name: 'Download recovery set inventory', exact: true });
  const downloadInventory = async () => {
    const pending = page.waitForEvent('download');
    await inventoryButton.focus(); await page.keyboard.press('Enter');
    const downloaded = await pending;
    expect(downloaded.suggestedFilename()).toBe('whoisleuth-recovery-set.txt');
    return readFile((await downloaded.path())!, 'utf8');
  };
  await expect.poll(() => page.evaluate(() => (window as unknown as { recoveryDigestHeld: boolean }).recoveryDigestHeld)).toBe(true);
  try {
    await expect(packageInput).toBeDisabled();
    await expect(inventoryButton).toBeDisabled();
    // Negative control: the driver can bypass a disabled file picker, but the
    // application must discard the selection while restoration owns the write.
    await packageInput.setInputFiles({ name: 'premature.zip', mimeType: 'application/zip', buffer: Buffer.from(packages[0]!.bytes) });
    expect(await packageInput.evaluate((input: HTMLInputElement) => input.files?.length)).toBe(0);
    await expect(index.locator('ol > li')).toHaveCount(0);
    await expect(recovery.locator('.result')).toHaveCount(0);
  } finally {
    await page.evaluate(() => (window as unknown as { releaseRecoveryDigest: () => void }).releaseRecoveryDigest());
  }
  const add = async (position: number) => {
    // File injection does not wait for an enabled control. Initial restoration
    // and each preceding package operation must relinquish it first.
    await expect(packageInput).toBeEnabled();
    await packageInput.setInputFiles({ name: `renamed-${position}.zip`, mimeType: 'application/zip', buffer: Buffer.from(packages[position]!.bytes) });
  };
  await add(0);
  await expect(recovery.locator('.result')).toContainText('1 of 2 unique files verified · 1 missing');
  await expect(index.locator('ol > li')).toHaveCount(1);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put, transaction = IDBDatabase.prototype.transaction;
    let failRead = false, armed = true;
    IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) {
      if (armed && this.transaction.db.name.startsWith('whoisleuth-workspace-') && this.name === 'files') { armed = false; failRead = true; }
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    };
    IDBDatabase.prototype.transaction = function(...args: Parameters<IDBDatabase['transaction']>) {
      if (this.name.startsWith('whoisleuth-workspace-') && this.name !== 'whoisleuth-workspace-directory-v1' && (!args[1] || args[1] === 'readonly') && failRead) {
        failRead = false; throw new DOMException('Synthetic package post-commit read failure', 'UnknownError');
      }
      return transaction.apply(this, args);
    };
  });
  await add(1);
  await expect(recovery.getByRole('alert')).toContainText('The write completed');
  await expect(index.locator('ol > li')).toHaveCount(2);
  for (const item of packages) await expect(index).toContainText(`sha256:${createHash('sha256').update(item.bytes).digest('hex')}`);
  await expect(index).not.toContainText('private-group-');
  await expect(index).not.toContainText('renamed-');
  await expect(recovery.locator('.result')).toContainText('Last completed verification:');
  await expect(recovery.locator('.result')).toContainText('1 of 2 unique files verified');
  const brief = recovery.getByRole('region', { name: 'Last completed recovery check', exact: true });
  await expect(brief.getByRole('heading', { name: 'Earlier recovery result', exact: true })).toBeVisible();
  await expect(brief).toContainText('does not verify later selections or writes');
  const inventory = await downloadInventory();
  expect(inventory).toContain(`Full selected-file SHA-256: sha256:${createHash('sha256').update(backup).digest('hex')}\nBytes: ${Buffer.byteLength(backup)}`);
  for (const item of packages) expect(inventory).toContain(`Full selected-file SHA-256: sha256:${createHash('sha256').update(item.bytes).digest('hex')}\nBytes: ${item.bytes.length}`);
  expect(inventory).toContain('Matching packages: 2');
  expect(inventory).toContain('Expected package groups: unknown');
  expect(inventory).toContain('Unmatched or unreadable selections are not listed');
  expect(inventory).toContain('Destination verification is not included');
  expect(inventory).not.toMatch(/private-group-|renamed-|recovery-case|recovery\.example|First recovery group|Second recovery group|1 of 2|Recovery verified/u);
  await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles({ name: 'unmatched-private.txt', mimeType: 'text/plain', buffer: Buffer.from('Unmatched private content') });
  await expect(recovery.getByRole('alert')).toContainText('does not match any file reference');
  expect(await downloadInventory()).toBe(inventory);
  await recovery.getByRole('button', { name: 'Verify restored data', exact: true }).click();
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  await expect(recovery.locator('.result')).toContainText('2 of 2 unique files verified');
  await expect(brief.getByRole('heading', { name: 'Selected backup recovered and verified', exact: true })).toBeVisible();
  await expect(brief).not.toContainText('does not verify later selections or writes');
  await add(0);
  await expect(index.locator('ol > li')).toHaveCount(2);
  expect((await new AxeBuilder({ page }).include('details.recovery').analyze()).violations).toEqual([]);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await inventoryButton.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
      await expect(inventoryButton).toBeInViewport();
      if (captureVisualEvidenceEnabled()) {
        await page.screenshot({ path: testInfo.outputPath(`recovery-inventory-${theme}-${width}.png`) });
        await recovery.locator('details.set-index').screenshot({ path: testInfo.outputPath(`recovery-inventory-content-${theme}-${width}.png`) });
      }
    }
  }
  await deleteRehearsal(page);
  const cleared = await downloadInventory();
  expect(cleared).toContain('Matching packages: 0');
  for (const item of packages) expect(cleared).not.toContain(createHash('sha256').update(item.bytes).digest('hex'));
  const replacement = `${backup}\n`;
  await review(page, replacement);
  await recovery.getByText('Recovery set index', { exact: true }).click();
  const replaced = await downloadInventory();
  expect(replaced).toContain(createHash('sha256').update(replacement).digest('hex'));
  expect(replaced).not.toContain(createHash('sha256').update(backup).digest('hex'));
  expect(replaced).toContain('Matching packages: 0');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect(inventoryButton).toBeDisabled();
});

test('recovery separates missing originals from a failed integrity group and verifies exact replacement bytes', async ({ page }, testInfo) => {
  const bodies = [Buffer.from('First intact original'), Buffer.from('Second intact original')];
  const references: CaseAttachment[] = bodies.map((body, index) => ({ id: `integrity-${index}`, fileName: `original-${index}.txt`,
    mediaType: 'application/octet-stream', source: null, observedAt: null, retainedAt: NOW, byteLength: body.length,
    digestSha256: `sha256:${createHash('sha256').update(body).digest('hex')}` }));
  await page.goto('/dashboard'); await review(page, await simpleBackup(references));
  const recovery = await start(page);
  const brief = recovery.getByRole('region', { name: 'Last completed recovery check', exact: true });
  await expect(brief).toContainText('0 of 2 unique files verified · 2 missing · 0 unverified');
  await expect(brief).toContainText('locate exact missing originals');
  const [row] = await directoryRows(page), destination = namedDatabase(row!.id);
  const before = await readBrowserLocalCollection(page, 'cases', { databaseName: destination });
  const restore = async () => recovery.getByLabel('Restore original files', { exact: true }).setInputFiles(bodies.map((buffer, index) => ({ name: `renamed-${index}.txt`, mimeType: 'text/plain', buffer })));
  await restore();
  await expect(brief).toContainText('2 of 2 unique files verified · 0 missing · 0 unverified');
  const restored = await readBrowserLocalCollection(page, 'cases', { databaseName: destination });
  expect(restored.records).toEqual(before.records);
  await page.evaluate(async databaseName => {
    const request = indexedDB.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const transaction = database.transaction('files', 'readwrite'), files = transaction.objectStore('files');
      const rows = files.getAll();
      rows.onsuccess = () => {
        if (rows.result.length !== 2) { transaction.abort(); return; }
        const first = rows.result[0] as { payload: ArrayBuffer };
        const bytes = new Uint8Array(first.payload);
        bytes[0] = bytes[0]! ^ 1;
        files.put(first);
      };
      await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error); });
    } finally { database.close(); }
  }, destination);
  await recovery.getByRole('button', { name: 'Verify restored data', exact: true }).click();
  await expect(brief).toContainText('0 of 2 unique files verified · 0 missing · 2 unverified');
  await expect(brief).toContainText('no individual file is identified as damaged');
  await expect(brief.getByText('Unverified — integrity check failed in this group', { exact: true })).toHaveCount(2);
  expect(await readBrowserLocalCollection(page, 'cases', { databaseName: destination })).toEqual(restored);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await brief.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`recovery-brief-${theme}-${width}.png`) });
    }
  }
  expect((await new AxeBuilder({ page }).include('details.recovery').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
  await restore();
  await expect(brief).toContainText('2 of 2 unique files verified · 0 missing · 0 unverified');
  await expect(brief.getByText('Unverified — integrity check failed in this group', { exact: true })).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { databaseName: destination })).records).toEqual(before.records);
  await deleteRehearsal(page);
});

test('a committed restore followed by failed reconciliation offers verification, not a second restore', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.goto('/dashboard'); await review(page, await simpleBackup());
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put, transaction = IDBDatabase.prototype.transaction;
    let failRead = false;
    IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) {
      if (this.transaction.db.name.startsWith('whoisleuth-workspace-') && this.name === 'manifests' && value && typeof value === 'object'
        && Reflect.get(value, 'collection') === 'cases' && Reflect.get(value, 'revision') === 2) {
        // The next readonly transaction follows this awaited write. Arming in
        // the put avoids relying on microtasks between completion listeners.
        failRead = true;
      }
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    };
    IDBDatabase.prototype.transaction = function(...args: Parameters<IDBDatabase['transaction']>) {
      if (this.name.startsWith('whoisleuth-workspace-') && this.name !== 'whoisleuth-workspace-directory-v1' && (!args[1] || args[1] === 'readonly') && failRead) {
        failRead = false; throw new DOMException('Synthetic post-commit read failure', 'UnknownError');
      }
      return transaction.apply(this, args);
    };
  });
  const recovery = await start(page);
  await expect(recovery.getByRole('alert')).toContainText('The write completed');
  await expect(recovery.getByRole('alert')).toBeFocused();
  await expect(recovery.getByRole('button', { name: 'Create rehearsal and restore', exact: true })).toHaveCount(0);
  const [row] = await directoryRows(page);
  expect((await readBrowserLocalCollection(page, 'cases', { databaseName: namedDatabase(row!.id) })).records).toHaveLength(1);
  await recovery.getByRole('button', { name: 'Verify restored data', exact: true }).click();
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  await deleteRehearsal(page);
});

test('unmatched recovery files do not change saved metadata or retain unreferenced bytes', async ({ page }) => {
  await page.goto('/dashboard'); await review(page, await simpleBackup()); const recovery = await start(page);
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  const [row] = await directoryRows(page), destination = namedDatabase(row!.id);
  const before = await readBrowserLocalCollection(page, 'cases', { databaseName: destination });
  await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles({ name: 'unmatched.txt', mimeType: 'text/plain', buffer: Buffer.from('Not in this backup') });
  await expect(recovery.getByRole('alert')).toContainText('No files from this operation were added.');
  await expect(recovery.getByRole('alert')).not.toContainText('The write completed');
  expect(await readBrowserLocalCollection(page, 'cases', { databaseName: destination })).toEqual(before);
  expect(await storedFiles(page, destination)).toEqual([]);
  await deleteRehearsal(page);
});

test('paged recovery checklist retains shared provenance and clears only after exact original recovery', async ({ page }) => {
  const bodies = Array.from({ length: 21 }, (_, index) => Buffer.from(`Paged exact original ${index}`));
  const references: CaseAttachment[] = bodies.map((body, index) => ({ id: `paged-${index}`, fileName: `original-${index}.txt`,
    mediaType: 'application/octet-stream', source: 'Selected original source', observedAt: null, retainedAt: NOW,
    digestSha256: `sha256:${createHash('sha256').update(body).digest('hex')}`, byteLength: body.length }));
  const archive = await buildWorkspaceArchive({ cases: [
    { ...createCase({ domain: 'paged-recovery.example' }, NOW), id: 'paged-case', attachments: references },
    { ...createCase({ domain: 'shared-recovery.example' }, NOW), id: 'shared-case', attachments: [{ ...references[0]!, id: 'shared-reference', source: 'Independent source declaration' }] },
  ] }, { generatedAt: NOW });
  await page.goto('/dashboard'); await review(page, JSON.stringify(archive)); const recovery = await start(page);
  const checklist = recovery.getByRole('region', { name: 'Original-file recovery checklist' });
  await expect(checklist).toContainText('21 unique originals still need verification');
  await expect(checklist.locator(':scope > ol > li')).toHaveCount(20);
  await checklist.getByText('2 provenance references', { exact: true }).click();
  await expect(checklist).toContainText('Independent source declaration');
  await expect(checklist).toContainText(references[0]!.digestSha256);
  await expect(checklist).toContainText(`${bodies[0]!.length} bytes`);
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: async (value: string) => { Reflect.set(window, 'recoveryCopiedDigest', value); } } }); });
  const originalRow = checklist.getByRole('listitem').filter({ has: page.getByText(references[0]!.digestSha256, { exact: true }) });
  await expect(originalRow).toHaveCount(1);
  const copy = originalRow.getByRole('button', { name: /^Copy\b/u });
  await expect(copy).toHaveCount(1);
  await copy.focus(); await page.keyboard.press('Enter');
  await expect(originalRow.getByRole('button', { name: /^Copied\b/u })).toHaveCount(1);
  expect(await page.evaluate(() => Reflect.get(window, 'recoveryCopiedDigest'))).toBe(references[0]!.digestSha256);
  const next = checklist.getByRole('button', { name: 'Next originals', exact: true });
  await next.focus(); await page.keyboard.press('Enter');
  await expect(checklist.locator(':scope > ol > li')).toHaveCount(1);
  await expect(checklist).toContainText(references[20]!.digestSha256);
  await page.setViewportSize({ width: 320, height: 844 }); await expectNoHorizontalOverflow(page);
  await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles(bodies.slice(0, 10).map((buffer, index) => ({ name: `renamed-${index}.txt`, mimeType: 'text/plain', buffer })));
  await expect(checklist).toContainText('11 unique originals still need verification');
  const [row] = await directoryRows(page), destination = namedDatabase(row!.id);
  expect(await storedFiles(page, destination)).toHaveLength(10);
  await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles([
    { name: 'renamed-exact.txt', mimeType: 'text/plain', buffer: bodies[10]! },
    { name: references[11]!.fileName, mimeType: 'text/plain', buffer: Buffer.from('Same filename, different bytes.') },
  ]);
  await expect(recovery.getByRole('alert')).toContainText('No files from this operation were added');
  expect(await storedFiles(page, destination)).toHaveLength(10);
  await expect(checklist).toContainText('11 unique originals still need verification');
  await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles(bodies.slice(10).map((buffer, index) => ({ name: `renamed-final-${index}.txt`, mimeType: 'text/plain', buffer })));
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  await expect(checklist.locator(':scope > ol > li')).toHaveCount(0);
  expect(await storedFiles(page, destination, bodies.length)).toHaveLength(bodies.length);
  await recovery.getByRole('button', { name: 'Keep rehearsal workspace', exact: true }).click();
  await expect(checklist).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases')).records).toHaveLength(0);
});

test('an aborted restore cannot be reported as saved and its empty destination can be inspected and deleted', async ({ page }) => {
  await page.goto('/dashboard'); await review(page, await simpleBackup());
  const before = await readBrowserLocalCollection(page, 'cases');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put; let pending = true;
    IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) {
      if (pending && this.transaction.db.name.startsWith('whoisleuth-workspace-') && this.name === 'manifests' && value && typeof value === 'object'
        && Reflect.get(value, 'collection') === 'cases' && Reflect.get(value, 'revision') === 2) {
        pending = false; throw new DOMException('Synthetic restore quota failure', 'QuotaExceededError');
      }
      return key === undefined ? original.call(this, value) : original.call(this, value, key);
    };
  });
  const recovery = await start(page);
  await expect(recovery.getByRole('alert')).toContainText('write outcome is unconfirmed');
  await expect(recovery.getByRole('alert')).toBeFocused();
  await expect(recovery.locator(':scope > .status')).toHaveCount(1);
  await expect(recovery.locator(':scope > .status')).toHaveText('');
  const [row] = await directoryRows(page); expect(row).toBeDefined();
  expect((await readBrowserLocalCollection(page, 'cases', { databaseName: namedDatabase(row!.id) })).records).toEqual([]);
  await recovery.getByRole('button', { name: 'Verify restored data', exact: true }).click();
  await expect(recovery.getByRole('status')).toContainText('recovery is not fully verified');
  await expect(recovery.locator('.result')).toContainText('0 Cases · Case identities not verified');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await deleteRehearsal(page);
});

test('a workspace larger than one file-operation allowance recovers every original across separate batches', async ({ page }) => {
  test.slow();
  const size = 33 * 1024 * 1024;
  const references = [1, 2].map(value => ({ id: `large-${value}`, fileName: `original-${value}.bin`, mediaType: 'application/octet-stream' as const,
    source: null, observedAt: null, retainedAt: NOW, byteLength: size,
    digestSha256: `sha256:${createHash('sha256').update(Buffer.alloc(size, value)).digest('hex')}` }));
  const archive = await buildWorkspaceArchive({ cases: [{ ...createCase({ domain: 'large-recovery.example' }, NOW), id: 'large-recovery', attachments: references }] }, { generatedAt: NOW });
  await page.goto('/dashboard'); await review(page, JSON.stringify(archive)); const recovery = await start(page);
  await expect(recovery.locator('.result')).toContainText('0 of 2 unique files verified · 2 missing');
  for (const value of [1, 2]) {
    await recovery.getByLabel('Restore original files', { exact: true }).setInputFiles({ name: `renamed-${value}.bin`, mimeType: 'application/octet-stream', buffer: Buffer.alloc(size, value) });
    await expect(recovery.locator('.result')).toContainText(`${value} of 2 unique files verified · ${2 - value} missing`);
  }
  await expect(recovery.getByRole('status')).toContainText('Recovery verified');
  const [row] = await directoryRows(page);
  const actual = await page.evaluate(async name => {
    const request = indexedDB.open(name); const db = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const read = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const keys = await read(db.transaction('files').objectStore('files').getAllKeys());
      if (keys.length !== 2) throw new Error('The independent large-file fixture requires exactly two stored files.');
      const results: { bytes: number; digest: string }[] = [];
      for (const key of keys) {
        const item = await read(db.transaction('files').objectStore('files').get(key)) as { payload: ArrayBuffer };
        if (!(item.payload instanceof ArrayBuffer) || item.payload.byteLength !== 33 * 1024 * 1024) throw new Error('Unexpected retained fixture size.');
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', item.payload));
        results.push({ bytes: item.payload.byteLength, digest: `sha256:${Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')}` });
      }
      return results;
    } finally { db.close(); }
  }, namedDatabase(row!.id));
  expect(actual.map(item => item.digest).sort()).toEqual(references.map(item => item.digestSha256).sort());
  expect(actual.reduce((sum, item) => sum + item.bytes, 0)).toBe(66 * 1024 * 1024);
  expect((await readBrowserLocalCollection(page, 'cases')).records).toEqual([]);
  await deleteRehearsal(page);
});
