import type { ArchiveInspectionReport } from '../cli/archive-inspect.mts';
import type { EncryptedWorkspaceArchiveEnvelope } from '../frontend/src/lib/analysis/workspace-archive-crypto';
import type { WorkspaceArchiveDocument } from '../frontend/src/lib/analysis/workspace-archive';
import { normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { caseRecord, DASHBOARD_FIXTURE_TIME as NOW, seedArchiveWorkspace } from './dashboard-fixtures';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection } from './helpers';
import { runOfflineCliHandoff } from './offline-cli-handoff';
import { downloadEncryptedWorkspaceArchive, downloadWorkspaceArchive, reviewWorkspaceBackup, workspaceArchivePreview, workspaceArchiveRegion, workspaceArchiveSections, workspaceArchiveStatus } from './workspace-backup';

async function runOfflineCliJson<T>(argv: string[], input: unknown): Promise<T> {
  const execution = runOfflineCliHandoff(argv, {
    input: JSON.stringify(input),
    maxBuffer: 32 * 1024 * 1024,
  });
  expect(execution.status, execution.stderr).toBe(0);
  expect(execution.stderr).toBe('');
  return JSON.parse(execution.stdout) as T;
}

test('reviewed case evidence keeps the same workspace content through two CLI and browser hand-offs', {
  tag: ['@analyst-journey', '@journey-workspace-portability-review'],
}, async ({ page }) => {
  test.slow();
  const importReviewedPack = async (name: string, payload: Record<string, unknown>) => {
    const controls = page.getByRole('region', { name: 'Case workspace controls' });
    await page.locator('.file-tools > summary').click();
    await controls.getByLabel('Import Cases JSON', { exact: true }).setInputFiles({
      name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)),
    });
    const preview = controls.getByRole('region', { name: 'Case import preview' });
    await expect(preview).toContainText('1 new');
    await preview.getByRole('button', { name: 'Merge reviewed Cases' }).click();
    await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('Imported 1 new');
    await expect(page.locator('.case-head', { hasText: 'round-trip.invalid' })).toBeVisible();
  };
  const caseExport = {
    version: CASE_SCHEMA_VERSION,
    exportedAt: NOW,
    cases: normalizeCaseStore({
      version: CASE_SCHEMA_VERSION,
      cases: [caseRecord('round-trip-case', 'round-trip.invalid', 'reviewing')],
    }).cases,
  };

  const firstCasePack = await runOfflineCliJson<Record<string, unknown>>([
    'case-pack', '--audience', 'trusted', '--reviewed', '--json',
  ], caseExport);

  await page.goto('/monitor?view=cases');
  await migrateLegacyBrowserData(page, {}, { clearStorage: true });
  await importReviewedPack('reviewed-case-pack.json', firstCasePack);

  await page.goto('/dashboard');
  const firstWebExport = await downloadWorkspaceArchive(page);
  const firstArchive = JSON.parse(firstWebExport.content) as WorkspaceArchiveDocument;
  const firstInspection = await runOfflineCliJson<ArchiveInspectionReport>([
    'inspect-archive', '--json',
  ], firstArchive);
  expect(firstInspection.summary.recordCount).toBeGreaterThanOrEqual(1);

  const secondCasePack = await runOfflineCliJson<Record<string, unknown>>([
    'case-pack', '--audience', 'trusted', '--reviewed', '--json',
  ], firstArchive.sections.cases);

  await migrateLegacyBrowserData(page, {}, { clearStorage: true });
  await page.goto('/monitor?view=cases');
  await importReviewedPack('reviewed-case-pack-second-pass.json', secondCasePack);

  await page.goto('/dashboard');
  const secondWebExport = await downloadWorkspaceArchive(page);
  const secondArchive = JSON.parse(secondWebExport.content) as WorkspaceArchiveDocument;
  const secondInspection = await runOfflineCliJson<ArchiveInspectionReport>([
    'inspect-archive',
    '--expect-content-digest',
    firstInspection.summary.contentDigestSha256,
    '--json',
  ], secondArchive);
  expect(secondInspection.summary.contentDigestSha256).toBe(firstInspection.summary.contentDigestSha256);
  expect(secondArchive.sections.cases.cases).toEqual(firstArchive.sections.cases.cases);
});

test('the dashboard encrypts and locally unlocks a portable workspace backup', async ({ page }) => {
  // Three 600,000-iteration key derivations and two complete CLI archive
  // inspections can exceed the default timeout while CI shards share a host.
  test.slow();
  const passphrase = 'portable archive fixture passphrase';
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);

  const originalWorkspace = JSON.parse(
    (await downloadWorkspaceArchive(page)).content,
  ) as WorkspaceArchiveDocument;
  const originalInspection = await runOfflineCliJson<ArchiveInspectionReport>([
    'inspect-archive', '--json',
  ], originalWorkspace);

  const backup = workspaceArchiveRegion(page);
  const toggleEncryption = backup.getByRole('button', { name: 'Download encrypted backup' });
  await toggleEncryption.click();
  for (const close of [backup.getByRole('button', { name: 'Cancel', exact: true }), toggleEncryption]) {
    await backup.getByLabel(/^Passphrase/).fill(passphrase);
    await backup.getByLabel('Confirm passphrase').fill(passphrase);
    await close.click();
    await toggleEncryption.click();
    await expect(backup.getByLabel(/^Passphrase/)).toBeEmpty();
    await expect(backup.getByLabel('Confirm passphrase')).toBeEmpty();
  }
  await toggleEncryption.click();
  const { download, content } = await downloadEncryptedWorkspaceArchive(page, passphrase);
  expect(download.suggestedFilename()).toMatch(/^whoisleuth-workspace-encrypted-\d{4}-\d{2}-\d{2}\.json$/);
  const envelope = JSON.parse(content) as EncryptedWorkspaceArchiveEnvelope;
  expect(envelope.schema).toBe('whoisleuth.encrypted-workspace-archive');
  expect(envelope.version).toBe(1);
  expect(envelope.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000 });
  expect(envelope.cipher).toMatchObject({ name: 'AES-GCM', keyBits: 256, tagBits: 128 });
  expect(content).not.toContain('archive-case.invalid');
  expect(content).not.toContain('Analyst archive note');
  expect(content).not.toContain(passphrase);
  await expect(workspaceArchiveStatus(page)).toContainText('keep its passphrase separately');

  await migrateLegacyBrowserData(page, {}, { clearStorage: true });
  await reviewWorkspaceBackup(page, {
    name: 'workspace-encrypted.json',
    mimeType: 'application/json',
    buffer: Buffer.from(content),
  });
  await expect(workspaceArchiveStatus(page)).toContainText('Encrypted backup selected');
  await page.getByLabel('Backup passphrase').fill('incorrect archive passphrase');
  await page.getByRole('button', { name: 'Unlock and review' }).click();
  await expect(workspaceArchiveStatus(page)).toContainText('passphrase is incorrect or the encrypted file is corrupted');
  await expect(page.getByLabel('Backup passphrase')).toHaveValue('');

  await page.getByLabel('Backup passphrase').fill(passphrase);
  await page.getByRole('button', { name: 'Unlock and review' }).click();
  const preview = workspaceArchivePreview(page);
  await expect(preview.getByRole('heading', { name: 'Choose saved data to add' })).toBeVisible();
  await expect(workspaceArchiveSections(page)).toHaveCount(originalWorkspace.manifest.sectionCount);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
  await preview.getByRole('button', { name: 'Add selected data' }).click();
  const cases = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: 2 });
  expect(cases.records.map((record) => record.value.domain)).toContain('archive-case.invalid');

  const restoredWorkspace = JSON.parse(
    (await downloadWorkspaceArchive(page)).content,
  ) as WorkspaceArchiveDocument;
  const restoredInspection = await runOfflineCliJson<ArchiveInspectionReport>([
    'inspect-archive',
    '--expect-content-digest',
    originalInspection.summary.contentDigestSha256,
    '--json',
  ], restoredWorkspace);
  expect(restoredInspection.summary.contentDigestSha256).toBe(originalInspection.summary.contentDigestSha256);
});
