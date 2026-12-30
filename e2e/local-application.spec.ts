import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { test, expect, openLocalApplication } from './local-application-fixtures';
import { createCase, openCasesView, openCaseResponseWorkspace, populatedCaseSourceJourney, populatedJourneyStore } from './case-test-fixtures';
import { selectOriginal, openRetainedFiles, FILE_BYTES, FILE_NAME } from './case-attachment-fixtures';
import { downloadWorkspaceArchive, downloadEncryptedWorkspaceArchive, reviewWorkspaceBackup, workspaceArchiveRegion } from './workspace-backup';
import { convertWorkspace, expectNoHorizontalOverflow, useTheme } from './helpers';
import { consoleWorkspaceIdentity, openCaseSection, openConsoleView } from './console-navigation';
import { earlierWatchlists } from '../test/support/earlier-watchlists.mts';
import { caseStoreAtCapacity } from '../test/workspace-backup-capacity-fixture.mts';
import { serializeCaseStore } from '../packages/cases/case-storage-model.mts';
import { normalizeCaseStore } from '../packages/cases/case-migration-model.mts';
import { CASE_SCHEMA_VERSION, MAX_CASE_STORE_BYTES } from '../packages/contracts/case-portability.mts';
import { MAX_SELECTED_FILE_TOTAL_BYTES } from '../packages/contracts/selected-file-limits.mts';
import { LOCAL_APPLICATION_RECOVERY_TAG } from '../tools/local-application-process.mts';
import type { CaseRecord } from '../packages/cases/case-model.mts';
import { caseWorkspaceActionStatus } from './case-response-fixtures';
import { RETAINED_RECHECK_DOMAIN, retainedRecheckCase, retainedRecheckJourney } from './case-recheck-retained-fixtures';

/** Write a valid on-disk Case collection, independently of the application's own writer. */
function writeFilesystemCases(directory: string, cases: readonly CaseRecord[], files: readonly { key: string; content: Buffer }[] = []) {
  const database = new DatabaseSync(path.join(directory, 'workspace.sqlite'));
  try {
    const manifest = JSON.parse(String(database.prepare('SELECT manifest FROM collections WHERE id=?').get('cases')!.manifest));
    const rows = cases.map((item, ordinal) => {
      const payload = JSON.stringify({ id: item.id, value: item });
      return [item.id, ordinal, 'json-v1', payload, Buffer.byteLength(payload)];
    });
    manifest.revision++; manifest.recordCount = cases.length; manifest.serializedBytes = Buffer.byteLength(serializeCaseStore([...cases]));
    manifest.digest = createHash('sha256').update(JSON.stringify(rows)).digest('base64url'); manifest.source = 'application';
    database.exec('BEGIN IMMEDIATE');
    database.prepare('DELETE FROM records WHERE collection=?').run('cases');
    database.prepare('UPDATE collections SET manifest=? WHERE id=?').run(JSON.stringify(manifest), 'cases');
    const insert = database.prepare('INSERT INTO records(collection,key,ordinal,payload,bytes) VALUES(?,?,?,?,?)');
    for (const row of rows) insert.run('cases', String(row[0]), Number(row[1]), String(row[3]), Number(row[4]));
    for (const file of files) database.prepare('INSERT INTO files(key,content) VALUES(?,?)').run(file.key, file.content);
    database.exec('COMMIT');
  } finally { database.close(); }
}

/** Read the on-disk Case collection independently of the application's own reader. */
function readFilesystemCases(directory: string): CaseRecord[] {
  // The standalone process can still be committing a recovery draft during this
  // independent assertion. Wait only for a short lock, not for a different result.
  const database = new DatabaseSync(path.join(directory, 'workspace.sqlite'), { readOnly: true, timeout: 1_000 });
  try {
    return database.prepare('SELECT payload FROM records WHERE collection=? ORDER BY ordinal').all('cases')
      .map((row) => (JSON.parse(String(row.payload)) as { value: CaseRecord }).value);
  } finally { database.close(); }
}

async function pinForm(page: import('@playwright/test').Page) {
  const workspace = await openCaseResponseWorkspace(page);
  const details = workspace.locator('details').filter({ has: page.getByText('Pin an observed fact', { exact: true }) });
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  return details.locator('form').first();
}

for (const entry of ['fresh launch', 'already-open login fragment'] as const) {
test(`${entry} clears its token and history before one delayed local session exchange`, async ({ page, localApplication }) => {
  let exchanges = 0;
  let scrubbedBeforeExchange = false;
  let received!: () => void, release!: () => void;
  const requested = new Promise<void>(resolve => { received = resolve; });
  const permitted = new Promise<void>(resolve => { release = resolve; });
  await page.route(`${localApplication.instance.origin}/api/local-session`, async route => {
    exchanges++;
    const location = new URL(page.url());
    scrubbedBeforeExchange = location.pathname === '/login' && location.hash === '';
    received();
    await permitted;
    await route.fallback();
  });
  try {
    if (entry === 'fresh launch') await page.goto(localApplication.instance.launchUrl);
    else {
      await page.goto(`${localApplication.instance.origin}/login?next=https%3A%2F%2Foutside.invalid%2F`);
      await expect(page.getByRole('heading', { name: 'Open local workspace', exact: true })).toBeVisible();
      await expect(page.getByRole('status')).toHaveCount(0);
      await page.evaluate(hash => { location.hash = hash; }, new URL(localApplication.instance.launchUrl).hash);
    }
    await requested;
    expect(scrubbedBeforeExchange).toBe(true);
    const token = new URL(localApplication.instance.launchUrl).hash.slice(1);
    expect(await page.evaluate(value => !JSON.stringify(history.state).includes(value), token)).toBe(true);
    expect(exchanges).toBe(1);
    release();
    await expect(page).toHaveURL(`${localApplication.instance.origin}/dashboard`);
    await expect(consoleWorkspaceIdentity(page)).toHaveText('Filesystem workspace');
    expect(exchanges).toBe(1);
  } finally { release(); }
});
}

test('an unconfirmed filesystem recovery write keeps the form and blocks repeat writes until review', async ({ page, localApplication }) => {
  await openLocalApplication(page, localApplication);
  await openCasesView(page); await createCase(page, 'uncertain-recovery.example');
  let form = await pinForm(page);
  let commits = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/local-workspace/commit') commits++; });
  await page.route(`${localApplication.instance.origin}/api/local-workspace/commit`, async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    expect(response.ok()).toBe(true);
    // The real transaction commits, but neither response can prove its digest.
    // A successful HTTP status alone is deliberately insufficient.
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  }, { times: 1 });
  await page.route('**/api/local-workspace/receipt/*', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await form.getByLabel('Label', { exact: true }).fill('Committed recovery copy');
  await expect(form.getByRole('status')).toContainText('The write may have succeeded');
  await expect(form.getByRole('button', { name: 'Retry recovery save', exact: true })).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Discard this draft', exact: true })).toBeDisabled();
  await page.clock.install();
  await form.getByLabel('Fact', { exact: true }).fill('Later text remains only in this form');
  await page.clock.fastForward(1000);
  await form.getByRole('button', { name: 'Pin evidence', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('The write may have succeeded');
  await expect(form.getByLabel('Fact', { exact: true })).toHaveValue('Later text remains only in this form');
  expect(commits).toBe(1);
  await page.unroute('**/api/local-workspace/receipt/*');
  page.once('dialog', dialog => dialog.accept());
  await form.getByRole('button', { name: 'Reload and review saved records', exact: true }).click();
  form = await pinForm(page);
  await form.getByText('1 saved draft for this form', { exact: true }).click();
  await form.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Committed recovery copy');
  await expect(form.getByLabel('Fact', { exact: true })).toHaveValue('');
  expect(commits).toBe(1);
});

test('a filesystem Case tag batch commits once and blocks replay after an unknown acknowledgement', async ({ page, localApplication }) => {
  await openLocalApplication(page, localApplication);
  for (const domain of ['first-tags.example', 'second-tags.example']) { await openCasesView(page); await createCase(page, domain); }
  await openCasesView(page); await page.getByText('Organise Case tags', { exact: true }).click();
  const panel = page.getByRole('region', { name: 'Case batch tagging', exact: true });
  const selection = page.getByRole('checkbox', { name: /^Select Case .+ for tag changes$/u });
  await expect(selection).toHaveCount(2); await selection.nth(0).check(); await selection.nth(1).check();
  await panel.getByLabel('Batch tags', { exact: true }).fill('Review later');
  const prepare = panel.getByRole('button', { name: 'Preview exact tag changes', exact: true }); await prepare.click();
  let commits = 0;
  await page.route(`${localApplication.instance.origin}/api/local-workspace/commit`, async route => {
    commits++; const response = await route.fetch({ maxRedirects: 0 }); expect(response.ok()).toBe(true);
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  }, { times: 1 });
  await page.route('**/api/local-workspace/receipt/*', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await panel.getByRole('button', { name: 'Apply reviewed tag changes', exact: true }).click();
  await expect(panel.getByRole('status', { name: 'Case tag batch status', exact: true })).toContainText('write outcome is unknown');
  await expect(prepare).toBeDisabled(); await expect(panel.getByRole('button', { name: 'Discard tag draft and selection' })).toBeDisabled();
  await expect(panel.getByLabel('Batch tags', { exact: true })).toHaveValue('Review later'); expect(commits).toBe(1);
  await page.unroute('**/api/local-workspace/receipt/*'); page.once('dialog', dialog => dialog.accept());
  await panel.getByRole('button', { name: 'Reload saved Cases', exact: true }).click();
  const list = page.getByRole('region', { name: 'Saved Cases', exact: true });
  await expect(list.getByText('Review later', { exact: true })).toHaveCount(2); expect(commits).toBe(1);
});

test('filesystem records, original files and recovery drafts survive restart and browser-data removal', { tag: '@native-edge-persistence' }, async ({ page, context, localApplication }) => {
  test.slow();
  await openLocalApplication(page, localApplication);
  await openCasesView(page); await createCase(page, 'filesystem.example');
  const selected = page.url();
  let files = await selectOriginal(page);
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files).toContainText(FILE_NAME);
  let form = await pinForm(page);
  await form.getByLabel('Label', { exact: true }).fill('Unsubmitted local observation');
  await form.getByLabel('Fact', { exact: true }).fill('Recovery text is not submitted evidence.');
  await expect(form.getByRole('status')).toContainText('Draft saved in this workspace');
  await page.goto('/dashboard');
  const backup = await downloadWorkspaceArchive(page);
  expect(backup.content).toContain('filesystem.example');
  expect(backup.content).not.toContain('Recovery text is not submitted evidence.');
  expect(backup.content).not.toContain(localApplication.instance.directory);
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await context.clearCookies();
  await localApplication.restart();
  await openLocalApplication(page, localApplication);
  await page.goto(selected); form = await pinForm(page);
  await form.getByText('1 saved draft for this form', { exact: true }).click();
  await form.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(form.getByLabel('Fact', { exact: true })).toHaveValue('Recovery text is not submitted evidence.');
  await form.getByRole('button', { name: 'Pin evidence', exact: true }).click();
  await expect(form.getByLabel('Fact', { exact: true })).toHaveValue('');
  files = await openRetainedFiles(page);
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name: `Download original ${FILE_NAME}`, exact: true }).click();
  expect(Buffer.concat(await (await (await pending).createReadStream()).toArray())).toEqual(FILE_BYTES);
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});

test('filesystem recovery restores encrypted backup metadata and verifies separate originals after restart', {
  tag: [LOCAL_APPLICATION_RECOVERY_TAG, '@native-edge-restore'],
}, async ({ page, context, localApplication }) => {
  test.slow();
  await openLocalApplication(page, localApplication);
  await openCasesView(page); await createCase(page, 'restored-filesystem.example');
  const sourceCase = page.url();
  async function downloadOriginal() {
    const files = await openRetainedFiles(page);
    const pending = page.waitForEvent('download');
    await files.getByRole('button', { name: `Download original ${FILE_NAME}`, exact: true }).click();
    return Buffer.concat(await (await (await pending).createReadStream()).toArray());
  }
  let files = await selectOriginal(page);
  await files.getByLabel('Source', { exact: true }).fill('Separately retained fixture');
  await files.getByLabel('Observed at (UTC)', { exact: true }).fill('2026-08-01T12:30');
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files.getByRole('heading', { name: FILE_NAME, exact: true })).toBeVisible();
  const retainedMetadata = await files.locator('.retained-files > li > p').allTextContents();
  expect(retainedMetadata).toHaveLength(3);
  const original = await downloadOriginal();
  const digest = `sha256:${createHash('sha256').update(original).digest('hex')}`;
  expect(original).toEqual(FILE_BYTES);
  await page.goto('/dashboard');
  const password = '<synthetic filesystem backup passphrase>';
  const backup = await downloadEncryptedWorkspaceArchive(page, password);
  expect(backup.content).not.toContain('restored-filesystem.example');
  const previousId = await page.locator('meta[name="whoisleuth-local-workspace"]').getAttribute('content');
  await localApplication.restart(true);
  await openLocalApplication(page, localApplication);
  expect(await page.locator('meta[name="whoisleuth-local-workspace"]').getAttribute('content')).not.toBe(previousId);
  await reviewWorkspaceBackup(page, { name: 'encrypted-workspace.json', mimeType: 'application/json', buffer: Buffer.from(backup.content) });
  const archive = workspaceArchiveRegion(page);
  await archive.getByLabel('Backup passphrase', { exact: true }).fill(password);
  await archive.getByRole('button', { name: 'Unlock and review', exact: true }).click();
  await expect(archive.getByText('Rehearse filesystem recovery', { exact: true })).toBeVisible();
  await expect(archive.getByRole('button', { name: 'Create rehearsal and restore', exact: true })).toHaveCount(0);
  await archive.getByText('Check backup files without restoring', { exact: true }).click();
  const check = archive.getByRole('region', { name: 'Backup file check', exact: true });
  const wrong = Buffer.from(original);
  wrong[0] = wrong[0]! ^ 1;
  await check.getByLabel('Choose originals to check').setInputFiles({ name: FILE_NAME, mimeType: 'application/json', buffer: wrong });
  await expect(check.getByRole('status')).toContainText('0 of 1 required originals matched · 1 not matched');
  await expect(check.getByRole('status')).toContainText('1 unrelated file');
  await check.getByLabel('Choose originals to check').setInputFiles({ name: FILE_NAME, mimeType: 'application/json', buffer: original });
  await expect(check.getByRole('status')).toContainText('1 of 1 required originals matched · 0 not matched');
  await archive.getByRole('button', { name: 'Add selected data', exact: true }).click();
  await expect(archive.locator(':scope > [role=status]')).toContainText('1 new, 0 existing matches, 0 skipped');
  await page.goto(sourceCase);
  files = await openRetainedFiles(page);
  await expect(files).toContainText(digest);
  await files.getByRole('button', { name: `Download original ${FILE_NAME}`, exact: true }).click();
  await expect(files.getByRole('alert')).toContainText('original bytes are missing');

  const restore = files.getByLabel(`Restore matching original for ${FILE_NAME}`, { exact: true });
  await restore.setInputFiles({ name: FILE_NAME, mimeType: 'application/json', buffer: wrong });
  await expect(files.getByRole('alert')).toContainText('does not match the recorded size and SHA-256');
  // The original name is irrelevant to byte identity; it is not replaced.
  await restore.setInputFiles({ name: 'separate-recovery-original.json', mimeType: 'application/json', buffer: original });
  await expect(caseWorkspaceActionStatus(page)).toContainText('Restored the verified bytes');
  await expect(files.locator('.retained-files > li')).toHaveCount(1);
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await context.clearCookies();
  await localApplication.restart();
  await openLocalApplication(page, localApplication);
  await page.goto(sourceCase);
  const restored = await downloadOriginal();
  expect(restored).toEqual(original);
  expect(`sha256:${createHash('sha256').update(restored).digest('hex')}`).toBe(digest);
  await expect(files.locator('.retained-files > li')).toHaveCount(1);
  expect(await files.locator('.retained-files > li > p').allTextContents()).toEqual(retainedMetadata);
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});

test('a historical Case retains its identity and qualified response history after a filesystem restart', {
  tag: LOCAL_APPLICATION_RECOVERY_TAG,
}, async ({ page, context, localApplication }) => {
  test.slow();
  const original = await readFile(path.resolve(__dirname, '../test/fixtures/case-lifecycle/case-export-v20.json'));
  const source = JSON.parse(original.toString()) as { version: number; cases: CaseRecord[] };
  const [legacy] = source.cases;
  const action = legacy!.actions[0]!;
  await openLocalApplication(page, localApplication);
  await openCasesView(page);
  const controls = page.getByRole('region', { name: 'Case workspace controls' });
  await page.locator('.file-tools > summary').click();
  await controls.getByLabel('Import Cases JSON').setInputFiles({ name: 'historical-case.json', mimeType: 'application/json', buffer: original });
  const preview = page.getByRole('region', { name: 'Case import preview', exact: true });
  await expect(preview).toContainText('1 new · 0 existing Cases changed · 0 skipped');
  await preview.getByRole('button', { name: 'Merge reviewed Cases' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Imported 1 new and 0 merged cases.');
  await context.clearCookies();
  await localApplication.restart();
  await openLocalApplication(page, localApplication);
  await openCasesView(page);
  await page.locator('.file-tools > summary').click();
  const pending = page.waitForEvent('download');
  await controls.getByRole('button', { name: 'Export Cases JSON' }).click();
  const exported = JSON.parse(Buffer.concat(await (await (await pending).createReadStream()).toArray()).toString()) as typeof source;
  expect(exported.version).toBeGreaterThan(source.version);
  expect(exported.cases).toHaveLength(1);
  expect(exported.cases[0]).toMatchObject({ id: legacy!.id, domain: legacy!.domain, createdAt: legacy!.createdAt, updatedAt: legacy!.updatedAt,
    actions: [{ id: action.id, reference: action.reference, state: 'acknowledged', routeObservedAt: null, providerOutcome: null,
      history: [{ id: action.history[0]!.id, occurredAt: action.history[0]!.occurredAt, sourceClass: 'migration', providerOutcome: null }] }] });
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});

test('an earlier filesystem workspace shows the folder to copy before it is converted', async ({ page, localApplication }) => {
  await openLocalApplication(page, localApplication);
  await openCasesView(page); await createCase(page, 'earlier-workspace.example');
  const { directory } = localApplication.instance, earlier = await earlierWatchlists();
  const database = new DatabaseSync(path.join(directory, 'workspace.sqlite'), { timeout: 1_000 });
  try {
    const manifest = JSON.parse(String(database.prepare('SELECT manifest FROM collections WHERE id=?').get('watchlists')!.manifest));
    database.exec('BEGIN IMMEDIATE');
    database.prepare('UPDATE collections SET manifest=? WHERE id=?').run(JSON.stringify({ ...manifest, ...earlier.manifest, revision: manifest.revision + 1 }), 'watchlists');
    for (const { lookupKey, ordinal, payload, payloadBytes } of earlier.records) {
      database.prepare('INSERT INTO records(collection,key,ordinal,payload,bytes) VALUES(?,?,?,?,?)').run('watchlists', lookupKey, ordinal, payload, payloadBytes);
    }
    database.exec('COMMIT');
  } finally { database.close(); }
  await localApplication.restart();
  let commits = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/local-workspace/commit') commits++; });
  await page.goto(localApplication.instance.launchUrl);
  await expect(page.getByRole('heading', { name: 'Review this workspace before it is converted', exact: true })).toBeFocused();
  const preview = page.locator('.workspace-upgrade');
  await expect(preview).toContainText(directory);
  await expect(preview.getByRole('button', { name: /backup/iu })).toHaveCount(0);
  expect(commits).toBe(0);
  await convertWorkspace(page);
  await expect(page.locator('#main-content')).toBeFocused();
  expect(readFilesystemCases(directory).map(({ domain }) => domain)).toEqual(['earlier-workspace.example']);
});

test('a filesystem workspace with a newer Watchlist section opens read-only and is not written', async ({ page, localApplication }) => {
  await openLocalApplication(page, localApplication);
  await openCasesView(page); await createCase(page, 'readable-workspace.example');
  const { directory } = localApplication.instance;
  const database = new DatabaseSync(path.join(directory, 'workspace.sqlite'), { timeout: 1_000 });
  try { database.prepare("UPDATE collections SET manifest=json_set(manifest,'$.schemaVersion',99) WHERE id='watchlists'").run(); } finally { database.close(); }
  await localApplication.restart();
  let commits = 0;
  const captured = new Set<string>();
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname === '/api/local-workspace/commit') commits++;
    if (pathname === '/api/local-workspace/capture') for (const id of (request.postDataJSON() as { collections: string[] }).collections) captured.add(id);
  });
  await page.goto(localApplication.instance.launchUrl);
  const notice = page.getByRole('region', { name: 'Read-only workspace', exact: true });
  await expect(notice).toContainText(/Watchlists.*newer version/u);
  await openCasesView(page);
  await expect(page.getByText('readable-workspace.example', { exact: true }).first()).toBeVisible();
  await openConsoleView(page, 'watchlists');
  await expect(page.getByRole('heading', { name: 'Watchlists unavailable', exact: true })).toBeVisible();
  await openConsoleView(page, 'inbox');
  await expect(page.getByRole('heading', { name: 'Review inbox evidence unavailable', exact: true })).toBeVisible();
  await expect(notice).toBeVisible();
  // The views asked for Watchlists, and every request was refused in the page.
  expect(captured).toContain('cases');
  expect(captured).not.toContain('watchlists');
  expect(commits).toBe(0);
  expect(readFilesystemCases(directory).map(({ domain }) => domain)).toEqual(['readable-workspace.example']);
});

for (const theme of ['light', 'dark'] as const) {
  test(`local session and filesystem workspace use the shared layout in ${theme}`, async ({ page, localApplication }, testInfo) => {
    test.slow();
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Open local workspace', exact: true })).toBeVisible();
    await useTheme(page, theme);
    const viewports = [{ width: 320, height: 700 }, { width: 390, height: 844 }, { width: 1024, height: 768 },
      { width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 2560, height: 1440 }, { width: 3840, height: 2160 }];
    for (const viewport of viewports) {
      await page.setViewportSize(viewport); await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`local-login-${theme}-${viewport.width}.png`) }); }
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await openLocalApplication(page, localApplication);
    await page.locator('#workspaces > summary').click();
    const workspace = page.getByRole('region', { name: 'Filesystem workspace', exact: true });
    await expect(workspace).toContainText('Offline — network collection disabled');
    await expect(workspace.locator('dl > div').filter({ has: page.getByText('Workspace format at launch', { exact: true }) }).locator('dd')).toHaveText('1');
    await expect(workspace.locator('dl > div').filter({ has: page.getByText('Lock observation', { exact: true }) }).locator('dd')).toHaveText('Unavailable');
    await expect(page.getByRole('button', { name: 'Create workspace', exact: true })).toHaveCount(0);
    const operations: string[] = [];
    const observe = (request: import('@playwright/test').Request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/local-workspace/')) operations.push(pathname);
    };
    page.on('request', observe);
    const copied: string[] = [];
    await page.exposeFunction('recordLocalExampleCopy', (value: string) => { copied.push(value); });
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (value: string) =>
        (window as unknown as { recordLocalExampleCopy(value: string): Promise<void> }).recordLocalExampleCopy(value) } });
    });
    const guide = workspace.getByText('Use another filesystem workspace', { exact: true }).and(workspace.locator('summary'));
    await guide.focus(); await guide.press('Enter');
    const commands = workspace.locator('.restart-guidance .copyable-command code');
    await expect(commands).toHaveCount(2);
    const examples = await commands.allTextContents();
    expect(examples.every(value => value.includes('./review-workspace') && value.includes('--offline'))).toBe(true);
    expect(examples[0]).not.toContain('--init'); expect(examples[1]).toContain('--init');
    expect(examples.join('\n')).not.toContain(localApplication.instance.directory);
    expect(examples.join('\n')).not.toContain(localApplication.instance.launchUrl);
    await workspace.getByRole('button', { name: 'Copy existing filesystem workspace command', exact: true }).click();
    await expect.poll(() => copied).toEqual([examples[0]]);
    await expect(workspace.getByRole('button', { name: 'Copied existing filesystem workspace command', exact: true })).toBeFocused();
    expect(operations).toEqual([]); page.off('request', observe);
    for (const viewport of viewports) {
      await page.setViewportSize(viewport); await expectNoHorizontalOverflow(page);
      await page.locator('#workspaces > summary').focus();
      await page.locator('#workspaces').evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
      const header = await page.locator('.shell > header').boundingBox();
      const heading = await workspace.getByRole('heading', { name: 'Filesystem workspace', exact: true }).boundingBox();
      expect(header).not.toBeNull(); expect(heading).not.toBeNull();
      expect(heading!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`local-workspace-${theme}-${viewport.width}.png`) }); }
      if (captureVisualEvidenceEnabled() && (viewport.width === 320 || viewport.width === 1280)) await workspace.locator('.restart-guidance').screenshot({ path: testInfo.outputPath(`local-restart-guide-${theme}-${viewport.width}.png`) });
      if (viewport.width === 320 || viewport.width === 1280) expect((await new AxeBuilder({ page }).include('.local-workspace').analyze()).violations).toEqual([]);
    }
    const link = workspace.getByRole('link', { name: 'Local application setup and recovery', exact: true });
    await link.focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Optional filesystem console', exact: true })).toBeInViewport();
  });
}

test('temporary restart references stay private, nonexecuting and clear with the workspace panel', async ({ page, localApplication }, testInfo) => {
  await openLocalApplication(page, localApplication);
  await page.locator('#workspaces > summary').click();
  const workspace = page.getByRole('region', { name: 'Filesystem workspace', exact: true });
  await expect(workspace).toContainText(localApplication.instance.directory);
  const shortlist = workspace.locator('.temporary-workspace-shortlist');
  await shortlist.locator(':scope > summary').focus(); await shortlist.locator(':scope > summary').press('Enter');
  const enabled = shortlist.getByRole('checkbox', { name: 'Use temporary folder references', exact: true });
  await expect(enabled).not.toBeChecked();
  const operations: string[] = [];
  const observe = (request: import('@playwright/test').Request) => { if (new URL(request.url()).pathname.startsWith('/api/local-workspace/')) operations.push(new URL(request.url()).pathname); };
  page.on('request', observe);
  await enabled.check();
  await shortlist.getByRole('button', { name: 'Add displayed launch folder', exact: true }).click();
  await shortlist.getByRole('textbox', { name: 'Reference label', exact: true }).fill('Separate review');
  await shortlist.getByRole('textbox', { name: 'Supplied folder reference', exact: true }).fill('./operator-selected review');
  await shortlist.getByRole('button', { name: 'Add supplied reference', exact: true }).click();
  await expect(shortlist.locator('ol > li')).toHaveCount(2);
  const declared = shortlist.locator('ol > li').first();
  await expect(declared).toContainText('Format/version: Not checked · Lock observation: Unavailable');
  await expect(shortlist.locator('ol > li').last()).toContainText('Format/version: 1 (validated at launch) · Lock observation: Unavailable');
  await expect(declared.locator('code')).not.toBeVisible();
  await declared.getByText('Reveal supplied path', { exact: true }).click();
  await expect(declared.locator('code')).toHaveText('./operator-selected review');
  const removeReference = declared.getByRole('button', { name: /^Remove from shortlist/u });
  await expect(removeReference).toHaveAccessibleName('Remove from shortlist — Separate review');
  await expect(removeReference).not.toHaveAccessibleName(/operator-selected/u);
  await page.emulateMedia({ media: 'print' }); await expect(shortlist).not.toBeVisible(); await page.emulateMedia({ media: null });
  await removeReference.click();
  await expect(shortlist.getByRole('heading', { name: 'Restart references in this page', exact: true })).toBeFocused();
  await expect(shortlist.locator('ol > li')).toHaveCount(1);
  await shortlist.getByRole('button', { name: 'Clear shortlist', exact: true }).click();
  await expect(shortlist.locator('ol > li')).toHaveCount(0);
  await shortlist.getByRole('button', { name: 'Add displayed launch folder', exact: true }).click();
  await enabled.uncheck(); await enabled.check(); await expect(shortlist.locator('ol > li')).toHaveCount(0);
  await shortlist.getByRole('button', { name: 'Add displayed launch folder', exact: true }).click();
  await shortlist.getByRole('textbox', { name: 'Supplied folder reference', exact: true }).fill('./unfinished');
  await page.locator('#workspaces > summary').click(); await page.locator('#workspaces > summary').click();
  await expect(enabled).not.toBeChecked(); await enabled.check();
  await expect(shortlist.locator('ol > li')).toHaveCount(0);
  await expect(shortlist.getByRole('textbox', { name: 'Supplied folder reference', exact: true })).toHaveValue('');
  await shortlist.getByRole('button', { name: 'Add displayed launch folder', exact: true }).click();
  const longPath = `./${'segment/'.repeat(480)}selected`;
  for (let index = 1; index <= 4; index++) {
    await shortlist.getByRole('textbox', { name: 'Reference label', exact: true }).fill(index === 4 ? `Long ${'reference'.repeat(10)}` : `Review ${index}`);
    await shortlist.getByRole('textbox', { name: 'Supplied folder reference', exact: true }).fill(index === 4 ? longPath : `./review-${index}`);
    await shortlist.getByRole('button', { name: 'Add supplied reference', exact: true }).click();
  }
  await expect(shortlist.locator('ol > li')).toHaveCount(5);
  await shortlist.locator('ol > li').first().getByText('Reveal supplied path', { exact: true }).click();
  await expect(shortlist.locator('ol > li').first().locator('code')).toHaveText(longPath);
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 }); await useTheme(page, theme);
    await shortlist.locator(':scope > summary').scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.temporary-workspace-shortlist').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`temporary-workspace-${theme}-${width}.png`) });
  }
  expect(operations).toEqual([]); page.off('request', observe);
  expect(await page.evaluate(() => (window as unknown as { __unexpectedBrowserDatabaseCalls: number }).__unexpectedBrowserDatabaseCalls)).toBe(0);
  await shortlist.locator(':scope > summary').click(); await shortlist.locator(':scope > summary').click();
  await expect(enabled).not.toBeChecked(); await enabled.check(); await expect(shortlist.locator('ol > li')).toHaveCount(0);
  await shortlist.getByRole('button', { name: 'Add displayed launch folder', exact: true }).click();
  await page.goto(`${localApplication.instance.origin}/lookup`); await page.goBack();
  if (!(await page.locator('#workspaces').evaluate(element => (element as HTMLDetailsElement).open))) await page.locator('#workspaces > summary').click();
  if (!(await shortlist.evaluate(element => (element as HTMLDetailsElement).open))) await shortlist.locator(':scope > summary').click();
  await expect(enabled).not.toBeChecked();
  await enabled.check(); await expect(shortlist.locator('ol > li')).toHaveCount(0);
  await shortlist.getByRole('button', { name: 'Add displayed launch folder', exact: true }).click();
  await localApplication.restart(true); await openLocalApplication(page, localApplication);
  await page.locator('#workspaces > summary').click(); await shortlist.locator(':scope > summary').click();
  await expect(enabled).not.toBeChecked(); await enabled.check(); await expect(shortlist.locator('ol > li')).toHaveCount(0);
});

test('a maximum Case collection and retained file reach the filesystem Console without pruning', async ({ page, localApplication }, testInfo) => {
  test.slow();
  await openLocalApplication(page, localApplication);
  await page.goto('/cli');
  const { cases } = caseStoreAtCapacity();
  const bytes = Buffer.alloc(MAX_SELECTED_FILE_TOTAL_BYTES, 83);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const record = cases[0]!;
  record.attachments = [{ id: 'maximum-original', fileName: 'maximum-original.bin', mediaType: 'application/octet-stream',
    source: null, observedAt: null, retainedAt: record.updatedAt, byteLength: bytes.byteLength, digestSha256: `sha256:${digest}` }];
  const extra = Buffer.byteLength(serializeCaseStore(cases)) - MAX_CASE_STORE_BYTES;
  expect(extra).toBeGreaterThan(0);
  const note = cases.flatMap(item => item.notes).find(item => item.body.length > extra)!;
  expect(note).toBeDefined(); note.body = note.body.slice(0, -extra);
  expect(normalizeCaseStore(JSON.parse(serializeCaseStore(cases))).cases).toEqual(cases);
  expect(Buffer.byteLength(serializeCaseStore(cases))).toBe(MAX_CASE_STORE_BYTES);
  // Independently populate a valid on-disk fixture. Driver tests separately
  // exercise maximum writes; this test measures actual browser admission.
  writeFilesystemCases(localApplication.instance.directory, cases, [{ key: `sha256:${digest}`, content: bytes }]);
  await page.goto(`/cases?case=${record.id}`);
  await expect(page.getByRole('heading', { name: record.domain, exact: true })).toBeVisible({ timeout: 30_000 });
  const browserElapsedAtVerifiedRender = await page.evaluate(() => performance.now());
  const files = await openRetainedFiles(page);
  await expect(files).toContainText('maximum-original.bin');
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Download original maximum-original.bin', exact: true }).click();
  const downloaded = Buffer.concat(await (await (await pending).createReadStream()).toArray());
  expect(downloaded.byteLength).toBe(MAX_SELECTED_FILE_TOTAL_BYTES);
  expect(createHash('sha256').update(downloaded).digest('hex')).toBe(digest);
  await testInfo.attach('filesystem-maximum-observation', { contentType: 'application/json', body: JSON.stringify({
    cases: cases.length, caseBytes: MAX_CASE_STORE_BYTES, retainedFileBytes: downloaded.byteLength,
    browserElapsedAtVerifiedRender, interpretation: 'Browser elapsed time at the host assertion, not a universal performance threshold or peak-memory measurement.',
  }) });
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});

test('the same populated journey works against the standalone filesystem workspace', async ({ page, localApplication }, testInfo) => {
  test.slow();
  await openLocalApplication(page, localApplication);
  await page.goto('/cli');
  writeFilesystemCases(localApplication.instance.directory, populatedJourneyStore().cases);
  await page.goto('/cases');
  await populatedCaseSourceJourney(page, testInfo, 'standalone-filesystem');
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});

test('a saved question is answered from a retained Lookup original in the standalone filesystem workspace', async ({ page, localApplication }, testInfo) => {
  test.slow();
  await openLocalApplication(page, localApplication);
  await page.goto('/cli');
  // Store the record in its current normalised form, as the application's own writer would.
  writeFilesystemCases(localApplication.instance.directory, normalizeCaseStore({ version: CASE_SCHEMA_VERSION, cases: [await retainedRecheckCase()] }).cases);
  await page.goto('/cases');
  await page.locator('.case-head', { hasText: RETAINED_RECHECK_DOMAIN }).click();
  await openCaseSection(page, 'Evidence');
  const current = () => readFilesystemCases(localApplication.instance.directory)[0]!;
  // Replace only the stored baseline observation's source; the question, its revision and the originals are unchanged.
  const changeBaseline = async (change: 'alter' | 'restore') => {
    const record = current();
    writeFilesystemCases(localApplication.instance.directory, [{ ...record, evidencePins: record.evidencePins.map((pin) =>
      pin.id === 'baseline-pin' ? { ...pin, source: change === 'alter' ? 'Registry WHOIS' : 'Registry RDAP' } : pin) }]);
  };
  await retainedRecheckJourney(page, testInfo, 'standalone-filesystem',
    async () => current().observedEffects.reviews.length, async () => current().evidencePins.length, changeBaseline);
  const saved = current().observedEffects.reviews[0]!;
  expect([saved.source, saved.observedAt, saved.completeness, saved.evidencePinId]).toEqual(['Registry RDAP', '2026-08-10T00:00:00.000Z', 'complete', null]);
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});
