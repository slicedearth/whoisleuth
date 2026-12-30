import { readFileSync } from 'node:fs';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import type { BrowserContext, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { DEFAULT_DATABASE, directoryRows, indicator, namedDatabase, openArchive, openManager, SELECTION, switchWorkspace } from './browser-workspace-fixtures';
import { openConsoleSettings, openTabReferences, expectNoHorizontalOverflow, failNextBrowserLocalManifestWrite, openBulkFilters, openBulkOutput, openDashboardSecondaryWorkspaces, runBulkScan, useTheme } from './helpers';
import { downloadEncryptedWorkspaceArchive } from './workspace-backup';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { buildWorkspaceArchive, readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { decryptWorkspaceArchive, encryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import { createCase as createCaseThroughForm, openCaseResponseWorkspace } from './case-test-fixtures';
import { inboxReviewControls, manageWatchlists, openCaseSection, openConsoleView, openInboxReview, savedWatchlist } from './console-navigation';
import { FILE_BYTES, FILE_NAME, openRetainedFiles, selectOriginal, storedFiles } from './case-attachment-fixtures';
import { mailWatchlistRows, noisyWatchlistRows, saveWatchlistRows } from './watchlist-storage-fixtures';
import { holdPageSave, LARGE_SAVE_WORKERS, routeLargeSaveWorkers, type LargeSaveWorker } from './local-worker-fixtures';
import { normalizeWatchlistStore, serializeWatchlistExport, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { WATCHLIST_SCHEMA, WATCHLIST_EXCHANGE_VERSION } from '../packages/contracts/workspace-portability.mts';
import { SCHEDULED_MONITOR_PROTOCOL_VERSION } from '../packages/monitoring/scheduled-monitor-command.mts';
import { SCHEDULED_MONITOR_PROTOCOL_SCHEMA } from '../packages/monitoring/scheduled-monitor-protocol.mts';

const cancelledLockDiagnostics = new WeakMap<Page, { events: unknown[]; omitted: number }>();
test.afterEach(async ({ page }, testInfo) => {
  const capture = cancelledLockDiagnostics.get(page);
  if (capture) await testInfo.attach('cancelled-lock-interactions', { body: JSON.stringify(capture), contentType: 'application/json' });
});

/** Observe synthetic interaction metadata; never change recovery, storage or input behaviour. */
async function observeCancelledLock(page: Page) {
  const capture = { events: [] as unknown[], omitted: 0 };
  cancelledLockDiagnostics.set(page, capture);
  await page.exposeFunction('__recordCancelledLockInteraction', (event: unknown) => {
    if (capture.events.length < 80) capture.events.push(event); else capture.omitted++;
  });
  await page.addInitScript(() => {
    let active = false;
    let remaining = 64;
    let observer: MutationObserver | null = null;
    const rectangle = (element: Element | null) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const snapshot = () => {
      const retries = [...document.querySelectorAll('.draft-recovery button')].filter(button => button.textContent?.trim() === 'Retry recovery save');
      const states = { idle: 0, pending: 0, saved: 0, error: 0, unknown: 0 };
      for (const element of document.querySelectorAll('[data-recovery-status]')) {
        const state = element.getAttribute('data-recovery-status');
        if (state && Object.hasOwn(states, state)) states[state as keyof typeof states]++;
      }
      return { notice: rectangle(document.querySelector('.workspace-lock [role="status"]')), retryCount: retries.length,
        retry: rectangle(retries.length === 1 ? retries[0]! : null), states };
    };
    const measure = () => {
      if (remaining === 0) return null;
      remaining--;
      const current = snapshot();
      if (remaining === 0) {
        observer?.disconnect();
        const record = Reflect.get(window, '__recordCancelledLockInteraction');
        if (typeof record === 'function') void Promise.resolve(record({ phase: 'diagnostic-limit-reached', time: performance.now(), limit: 64 })).catch(() => {});
      }
      return current;
    };
    const emit = (phase: string, extra: Record<string, unknown> = {}) => {
      const current = measure();
      if (!current) return;
      const record = Reflect.get(window, '__recordCancelledLockInteraction');
      if (typeof record === 'function') void Promise.resolve(record({ phase, time: performance.now(), ...current, ...extra })).catch(() => {});
    };
    Reflect.set(window, '__markCancelledLockInteraction', (phase: string) => { active = true; emit(phase); });
    for (const phase of ['beforeunload', 'pagehide', 'pageshow'] as const) window.addEventListener(phase, () => emit(phase));
    for (const phase of ['pointerdown', 'click'] as const) window.addEventListener(phase, event => {
      if (!active || remaining === 0) return;
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      const retry = [...document.querySelectorAll('.draft-recovery button')].filter(button => button.textContent?.trim() === 'Retry recovery save');
      const category = target && retry.length === 1 && target === retry[0] ? 'retry-save' : target?.textContent?.trim() === 'Lock workspace' ? 'lock-workspace' : 'other';
      emit(phase, { target: category, point: { x: event.clientX, y: event.clientY }, trusted: event.isTrusted });
    }, true);
    let previous = '';
    observer = new MutationObserver(() => {
      if (!active || remaining === 0) return;
      const current = measure();
      if (!current) return;
      const key = JSON.stringify(current);
      if (key !== previous) {
        previous = key;
        const record = Reflect.get(window, '__recordCancelledLockInteraction');
        if (typeof record === 'function') void Promise.resolve(record({ phase: 'geometry-or-status-change', time: performance.now(), ...current })).catch(() => {});
      }
    });
    observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-recovery-status'] });
  });
}

async function markCancelledLock(page: Page, phase: string) {
  await page.evaluate(value => { Reflect.get(window, '__markCancelledLockInteraction')(value); }, phase);
}

const WORKSPACE_PASSWORD = '<synthetic workspace fixture>';
const BACKUP_PASSWORD = '<separate archive fixture>';
const DOMAIN = 'private-investigation.example';
const NOTE = 'This retained observation belongs only to the protected fixture.';
const NOW = '2026-09-01T00:00:00.000Z';

test('saved inbox positions protect review drafts and stay outside encrypted portable backups', async ({ page }) => {
  await page.clock.setFixedTime('2026-09-13T10:00:00.000Z');
  await page.goto('/dashboard');
  const row = await createEncrypted(page, 'Encrypted review position'); await unlock(page, row.name);
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
  await createCaseThroughForm(page, 'private-review.example');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Review inbox', exact: true }).click();
  let item = await openInboxReview(inboxReviewControls(page).first());
  await item.locator('details.lifecycle-controls > summary').click();
  await item.getByLabel('Rationale', { exact: true }).fill('This unfinished review must remain in the encrypted working workspace.');
  let position = page.locator('.review-session'); await position.locator('summary').click();
  await position.getByRole('button', { name: 'Save current position', exact: true }).click();
  await expect(position.getByRole('status')).toContainText('Review position saved');
  const raw = await storedBytes(page, namedDatabase(row.id));
  expect(raw.manifests.find(manifest => manifest.collection === 'review_session')).toMatchObject({ codec: 'aes-gcm-hmac-v1', recordCount: 1 });
  expect(JSON.stringify(raw)).not.toContain('This unfinished review');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  const backup = await downloadEncryptedWorkspaceArchive(page, BACKUP_PASSWORD);
  const decrypted = await decryptWorkspaceArchive(JSON.parse(backup.content), BACKUP_PASSWORD);
  expect(JSON.stringify(decrypted)).not.toContain('This unfinished review');
  expect(JSON.stringify(decrypted)).not.toContain('review_session');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Review inbox', exact: true }).click();
  await expect(page).toHaveURL(/\/monitor(?:\?|$)/u);
  await expect(page.locator('.review-session')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(page.locator('.review-session')).toHaveCount(0);
  await unlock(page, row.name);
  position = page.locator('.review-session'); await position.locator('summary').click();
  await position.getByRole('button', { name: 'Resume saved review', exact: true }).click();
  item = page.locator('.review-inbox .items > li').first();
  await item.locator('details.lifecycle-controls > summary').click();
  await expect(item.getByLabel('Rationale', { exact: true })).toHaveValue('This unfinished review must remain in the encrypted working workspace.');
});

/** An unlocked workspace with one list that is large enough for the local worker, and a reader of what is stored. */
async function largeEncryptedList(page: Page) {
  let saved: WatchlistCollection = {};
  for (let hour = 0; hour < 4; hour++) saved = saveWatchlistRows(saved, 'Large', mailWatchlistRows('large', 900, hour), hour);
  await page.goto('/dashboard');
  const row = await createEncrypted(page, 'Large encrypted list'); await unlock(page, row.name);
  await openConsoleView(page, 'watchlists');
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: Buffer.from(serializeWatchlistExport(saved)) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported 1 new' })).toBeVisible();
  const list = savedWatchlist(page, 'Large');
  const storedList = async () => { const { records, manifests } = await storedBytes(page, namedDatabase(row.id)); return { records, manifests }; };
  return { row, list, storedList };
}

/**
 * The same workspace, unlocked in another tab. A tab changes only the version of the lists that it shows, so once they were
 * saved elsewhere, its next review takes the local worker.
 */
async function otherTab(context: BrowserContext, row: { id: string; name: string }) {
  const tab = await context.newPage();
  await tab.addInitScript(({ key, id }) => sessionStorage.setItem(key, id), { key: SELECTION, id: row.id });
  await tab.goto('/monitor?view=watchlists');
  await unlock(tab, row.name);
  let saves = 0;
  return { save: async () => {
    const name = `Elsewhere ${++saves}`;
    await tab.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'elsewhere.json', mimeType: 'application/json', buffer: Buffer.from(serializeWatchlistExport(saveWatchlistRows({}, name, mailWatchlistRows('elsewhere', 2, 0), 0))) });
    await expect(savedWatchlist(tab, name)).toBeVisible();
  } };
}

const reviewLarge = (page: Page) => page.getByRole('button', { name: /^Mark as reviewed: changes to large/u }).first();
const SMALL_LIST = Buffer.from(serializeWatchlistExport(saveWatchlistRows({}, 'Small', mailWatchlistRows('small', 2, 0), 0)));
/** A review of lists that another tab saved reads, changes and prepares them in one worker. An import reads them in one worker and prepares them in the next. */
const LARGE_SAVES = [
  { workers: ['preparation'], failure: 'alert', start: (page: Page) => reviewLarge(page).click() },
  { workers: LARGE_SAVE_WORKERS, failure: 'status', start: (page: Page) => page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'small.json', mimeType: 'application/json', buffer: SMALL_LIST }) },
] as const satisfies readonly { workers: readonly LargeSaveWorker[]; failure: 'alert' | 'status'; start: (page: Page) => Promise<void> }[];

test('a large encrypted save whose worker cannot start says that nothing was saved, and works when it is tried again', async ({ page, context }) => {
  let failing: LargeSaveWorker | null = null;
  const requested: LargeSaveWorker[] = [];
  await routeLargeSaveWorkers(page, async (worker, route) => {
    requested.push(worker);
    await (worker === failing ? route.abort('failed') : route.continue());
  });
  const { row, list, storedList } = await largeEncryptedList(page), elsewhere = await otherTab(context, row);
  await list.getByRole('button', { name: 'Review changes', exact: true }).click();
  await elsewhere.save();
  const stored = await storedList();
  for (const { workers, failure, start } of LARGE_SAVES) for (const [place, worker] of workers.entries()) {
    failing = worker;
    requested.length = 0;
    await start(page);
    await expect.poll(() => requested, 'nothing starts after the worker that failed').toEqual(workers.slice(0, place + 1));
    await expect(page.getByRole(failure).filter({ hasText: 'worker is unavailable' }).filter({ hasText: worker })).toBeVisible();
    await expect(list).toContainText('900 to review');
    expect(await storedList()).toEqual(stored);
  }
  failing = null;
  requested.length = 0;
  await reviewLarge(page).click();
  await expect(list).toContainText('899 to review');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(requested, 'one worker does all of a review').toEqual(['preparation']);
  const again = await storedList();
  expect(again).not.toEqual(stored);

  // This tab has the stored version now, and changes it without a worker.
  requested.length = 0;
  failing = 'preparation';
  await reviewLarge(page).click();
  await expect(list).toContainText('898 to review');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(requested).toEqual([]);
  // Both lists are encrypted again, so the stored data does not show which of them was reviewed.
  const sealed = ({ records }: Awaited<ReturnType<typeof storedList>>) => records.filter(({ collection }) => collection === 'watchlists').map(({ payload }) => payload), previous = sealed(again), current = sealed(await storedList());
  expect(current).toHaveLength(2);
  expect(current.filter(payload => previous.includes(payload))).toEqual([]);
});

test('leaving a large encrypted list while its worker is loading keeps the workspace locked and complete', async ({ page, context }) => {
  const held: (() => void)[] = [];
  let slow: LargeSaveWorker | null = null;
  await routeLargeSaveWorkers(page, async (worker, route) => {
    if (worker === slow) await new Promise<void>(resolve => { held.push(resolve); });
    await route.continue().catch(() => {});
  });
  const { row, list, storedList } = await largeEncryptedList(page), elsewhere = await otherTab(context, row);
  let stored = await storedList();
  const lockedAgain = () => expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  const arrive = () => { for (const release of held.splice(0)) release(); };
  const workerRequested = () => expect.poll(() => held.length).toBeGreaterThan(0);

  // The first read after unlocking is cut short by a reload.
  slow = 'verification';
  await page.reload();
  await page.getByLabel('Workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await workerRequested();
  await expect(list).toHaveCount(0);
  await page.reload();
  await lockedAgain();
  arrive();
  await expect(list).toHaveCount(0);
  await lockedAgain();

  const saveSlowly = async (heldWorker: LargeSaveWorker, start: (page: Page) => Promise<void>) => {
    slow = null;
    await unlock(page, row.name);
    await expect(list).toContainText('900 to review');
    await list.getByRole('button', { name: 'Review changes', exact: true }).click();
    await elsewhere.save();
    stored = await storedList();
    slow = heldWorker;
    await start(page);
    await workerRequested();
  };
  // Nothing is prepared before the held worker has answered, so leaving saves nothing, however the browser ends that worker.
  for (const { workers, start } of LARGE_SAVES) for (const heldWorker of workers) {
    await saveSlowly(heldWorker, start);
    await openConsoleSettings(page);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Lock workspace', exact: true }).click()]);
    await lockedAgain();
    expect(await storedList()).toEqual(stored);
    arrive();
  }
  await saveSlowly('preparation', LARGE_SAVES[0].start);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login/u);
  arrive();
  await expect(list).toHaveCount(0);
  expect(await storedList()).toEqual(stored);
});

test('leaving a large encrypted list while the page encrypts a review keeps the workspace locked and complete', async ({ page }) => {
  const started: LargeSaveWorker[] = [];
  await routeLargeSaveWorkers(page, async (worker, route) => { started.push(worker); await route.continue(); });
  const { row, list, storedList } = await largeEncryptedList(page), stored = await storedList();
  for (const leave of ['Lock workspace', 'Sign out']) {
    if (leave === 'Sign out') await unlock(page, row.name);
    await expect(list).toContainText('900 to review');
    await list.getByRole('button', { name: 'Review changes', exact: true }).click();
    const save = await holdPageSave(page, 'encrypt');
    started.length = 0;
    await reviewLarge(page).click();
    // The lists were read and changed, and nothing has been written.
    await save.reached();
    expect(started).toEqual([]);
    if (leave === 'Lock workspace') await openConsoleSettings(page);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: leave, exact: true }).click()]);
    if (leave === 'Lock workspace') await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
    else await expect(page).toHaveURL(/\/login/u);
    await expect(list).toHaveCount(0);
    expect(await storedList()).toEqual(stored);
  }
});

test('a hosted monitoring choice is compared after a reload only when its encrypted workspace is unlocked again', async ({ page }) => {
  let version: number = SCHEDULED_MONITOR_PROTOCOL_VERSION, changes = 0;
  await page.route('**/api/capabilities', route => route.fulfill({ json: { version: 1, runtime: 'netlify', authoritative: true, controls: null, limitations: [],
    features: [{ id: 'scheduled_monitoring', status: 'supported', execution: 'worker', scanModes: ['fast'] }] } }));
  await page.route('**/api/scheduled-monitor', async route => {
    const change = route.request().method() === 'POST';
    if (change) changes += 1;
    await route.fulfill({ json: { ...(change ? { action: 'created', id: 'hosted-watchlist01' } : {}), state: { schema: SCHEDULED_MONITOR_PROTOCOL_SCHEMA, version, watchlists: [] }, capacity: { version: 1, triggerIntervalMinutes: 5, lookupLimitPerInvocation: 2,
      theoreticalLookupsPerWeek: 4032, admittedLookupsPerWeek: 3024, projectedLookupsPerWeek: 0, remainingLookupsPerWeek: 3024, utilizationPercent: 0, reservePercent: 25 } } });
  });
  await page.goto('/dashboard');
  const row = await createEncrypted(page, 'Monitored list'); await unlock(page, row.name);
  await openConsoleView(page, 'watchlists');
  const lists = saveWatchlistRows({}, 'Quiet list', mailWatchlistRows('quiet', 2, 0), 0);
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'quiet.json', mimeType: 'application/json', buffer: Buffer.from(serializeWatchlistExport(lists)) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported 1 new' })).toBeVisible();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  await expect(hosted.getByText('No watchlists are scheduled.')).toBeVisible();
  await hosted.getByLabel('Saved watchlist').selectOption('Quiet list');
  await hosted.getByLabel('Interval').selectOption('168');
  version += 1;
  await hosted.getByRole('button', { name: 'Schedule watchlist', exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), hosted.getByRole('button', { name: 'Download comparison note', exact: true }).click()]);
  const note = await download.path();
  // Only the sealed key is in tab storage, so the note cannot be tested against a guess while the workspace is locked.
  const { session } = await storedBytes(page, namedDatabase(row.id));
  const kept = JSON.parse(session['whoisleuth:monitor-choice-key:v1'] ?? 'null');
  expect(Object.keys(kept).sort()).toEqual(['expiresAt', 'lookupKey', 'payload', 'workspace']);

  version -= 1;
  await page.reload();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(page.getByText('Compare a choice from before a reload', { exact: true })).toHaveCount(0);
  await unlock(page, row.name);
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  await expect(hosted.getByLabel('Comparison note')).toBeEnabled();
  await hosted.getByLabel('Comparison note').setInputFiles(note);
  const comparison = hosted.getByRole('region', { name: 'Your earlier choice and the current lists', exact: true });
  await expect(comparison).toContainText('This choice was sent without a confirmed result. These lists do not show it, but it may still have been saved.');
  await expect(comparison).toContainText('“Quiet list” has the same domains, save time and latest check time.');
  await expect(comparison).toContainText('No copy with this name is listed now.');
  await comparison.getByRole('button', { name: 'Fill in the form', exact: true }).click();
  await expect(hosted.getByLabel('Saved watchlist')).toHaveValue('Quiet list');
  await expect(hosted.getByLabel('Interval')).toHaveValue('168');
  await expect(hosted.getByRole('button', { name: 'Schedule watchlist', exact: true })).toBeFocused();
  expect(changes).toBe(1);
});

test('retained original bytes use encrypted keys and locking cancels an in-flight original export', async ({ page }) => {
  await page.goto('/dashboard');
  const row = await createEncrypted(page, 'Protected original files'); await unlock(page, row.name);
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
  await createCaseThroughForm(page, 'encrypted-file.example');
  let files = await selectOriginal(page);
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files.getByRole('button', { name: `Preview ${FILE_NAME}`, exact: true })).toBeVisible();
  const persisted = await storedFiles(page, namedDatabase(row.id));
  expect(persisted).toHaveLength(1);
  expect(persisted[0]!.codec).toBe('aes-gcm-hmac-v1');
  expect(persisted[0]!.bytes).toHaveLength(FILE_BYTES.length + 28);
  expect(persisted[0]!.bytes).not.toEqual([...FILE_BYTES]);
  expect(persisted[0]!.lookupKey).not.toContain('sha256:');
  for (const secret of [FILE_NAME, 'A deliberately retained original', 'encrypted-file.example']) {
    expect(JSON.stringify(await storedBytes(page, namedDatabase(row.id)))).not.toContain(secret);
    expect(Buffer.from(persisted[0]!.bytes).toString('utf8')).not.toContain(secret);
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `Preview ${FILE_NAME}`, exact: true })).toHaveCount(0);
  expect(await storedFiles(page, namedDatabase(row.id))).toEqual(persisted);
  await unlock(page, row.name); files = await openRetainedFiles(page);
  await files.getByRole('button', { name: `Preview ${FILE_NAME}`, exact: true }).click();
  await expect(files.locator('pre')).toContainText('A deliberately retained original');
  await expect(files.getByRole('status').filter({ hasText: 'Size and SHA-256 verified for this preview' })).toBeVisible();
  await files.getByRole('button', { name: 'Close file preview', exact: true }).click();
  await files.locator('.file-export-selection > summary').click();
  const selection = files.locator('.file-export-selection');
  await selection.getByRole('checkbox', { name: new RegExp(`^${FILE_NAME.replaceAll('.', '\\.')}`) }).check();
  const downloads: string[] = []; page.on('download', download => downloads.push(download.suggestedFilename()));
  let entered = false, release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.exposeFunction('holdEncryptedOriginalDigest', async () => { entered = true; await held; });
  await page.evaluate(exactBytes => {
    const digest = SubtleCrypto.prototype.digest;
    SubtleCrypto.prototype.digest = async function(algorithm, input) {
      const result = await digest.call(this, algorithm, input);
      if (new TextDecoder().decode(input as ArrayBuffer) === exactBytes) {
        SubtleCrypto.prototype.digest = digest;
        await Reflect.get(window, 'holdEncryptedOriginalDigest')();
      }
      return result;
    };
  }, FILE_BYTES.toString('utf8'));
  try {
    await selection.getByRole('button', { name: 'Download private package', exact: true }).click();
    await expect.poll(() => entered).toBe(true);
    await openConsoleSettings(page);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Lock workspace', exact: true }).click()]);
    await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
    release();
    await unlock(page, row.name); files = await openRetainedFiles(page);
    await expect(files.getByRole('button', { name: `Preview ${FILE_NAME}`, exact: true })).toBeVisible();
    await expect(files.locator('pre')).toHaveCount(0);
    await files.locator('.file-export-selection > summary').click();
    await expect(files.locator('.file-export-selection').getByRole('checkbox').first()).not.toBeChecked();
    await expect(files.getByRole('status').filter({ hasText: 'Prepared a private package' })).toHaveCount(0);
    expect(downloads).toEqual([]);
    expect(await storedFiles(page, namedDatabase(row.id))).toEqual(persisted);
  } finally { release(); }
});

async function createEncrypted(page: Page, name: string) {
  const panel = await openManager(page);
  await panel.getByLabel('New workspace name', { exact: true }).fill(name);
  await panel.getByRole('checkbox', { name: 'Encrypt saved workspace records', exact: true }).check();
  await panel.getByLabel('New workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await panel.getByLabel('Repeat workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await panel.getByRole('button', { name: 'Create workspace', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Workspace created.');
  const row = (await directoryRows(page)).find(item => item.name === name);
  expect(row).toBeDefined();
  await panel.getByRole('button', { name: `Open workspace ${name}`, exact: true }).click();
  await Promise.all([page.waitForEvent('load'), panel.getByRole('button', { name: 'Switch workspace', exact: true }).click()]);
  await expect(page.getByRole('heading', { name: `Unlock ${name}`, exact: true })).toBeVisible();
  return row!;
}

async function unlock(page: Page, name: string) {
  await page.getByLabel('Workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await expect(indicator(page)).toHaveText(name);
}

async function storedBytes(page: Page, databaseName: string) {
  return page.evaluate(async name => {
    const opened = indexedDB.open(name);
    const db = await new Promise<IDBDatabase>((resolve, reject) => { opened.onsuccess = () => resolve(opened.result); opened.onerror = () => reject(opened.error); });
    try {
      const tx = db.transaction(['records', 'manifests']);
      const records = tx.objectStore('records').getAll();
      const manifests = tx.objectStore('manifests').getAll();
      await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
      return { records: records.result as { collection: string; payload: string; lookupKey: string; codec: string }[], manifests: manifests.result as { codec: string; collection: string; recordCount: number; revision: number }[], session: { ...sessionStorage }, local: { ...localStorage } };
    } finally { db.close(); }
  }, databaseName);
}

async function recoveryPinForm(page: Page) {
  await openCaseResponseWorkspace(page); await openCaseSection(page, 'Evidence');
  const form = page.locator('details').filter({ has: page.getByText('Pin an observed fact', { exact: true }) });
  if (await form.getAttribute('open') === null) await form.locator(':scope > summary').click();
  return form;
}

async function replacementForm(page: Page, name: string) {
  const manager = await openManager(page), copy = manager.locator('.workspace-copy');
  await copy.locator(':scope > summary').click();
  await copy.getByLabel('Replacement workspace name', { exact: true }).fill(name);
  await copy.getByLabel('Replacement passphrase', { exact: true }).fill(BACKUP_PASSWORD);
  await copy.getByLabel('Confirm replacement passphrase', { exact: true }).fill(BACKUP_PASSWORD);
  return copy;
}

/**
 * The times below are written out, so that nothing the application calculates decides what is expected. A supplied time says
 * when its publisher was asked. A received time is only this computer's clock, and orders the checks of its domain.
 */
const CHECKS = [
  { domain: 'received-a.example', state: 'registered', received: '2026-09-01T01:10:01.001Z' },
  { domain: 'supplied-a.example', state: 'registered', supplied: '2026-09-01T02:05:02.002Z', received: '2026-09-01T02:10:12.012Z' },
  { domain: 'received-b.example', state: 'registered', received: '2026-09-01T03:10:03.003Z' },
  { domain: 'supplied-b.example', state: 'registered', supplied: '2026-09-01T04:05:04.004Z', received: '2026-09-01T04:10:14.014Z' },
  { domain: 'received-a.example', state: 'available', received: '2026-09-01T05:10:05.005Z' },
  { domain: 'supplied-a.example', state: 'available', supplied: '2026-09-01T06:05:06.006Z', received: '2026-09-01T06:10:16.016Z' },
] as const;
const SAVED_AT = '2026-09-01T06:30:26.026Z', REVIEWED_AT = '2026-09-01T07:30:07.007Z', REOPENED_AT = '2026-09-01T08:00:28.028Z', EXPORTED_AT = ['2026-09-01T07:00:29.029Z', '2026-09-01T09:00:09.009Z'] as const;
const EXPECTED_MEMBERS = [
  { domain: 'received-a.example', observedAt: '2026-09-01T05:10:05.005Z', observedAtBasis: 'receipt' },
  { domain: 'received-b.example', observedAt: '2026-09-01T03:10:03.003Z', observedAtBasis: 'receipt' },
  { domain: 'supplied-a.example', observedAt: '2026-09-01T06:05:06.006Z' },
  { domain: 'supplied-b.example', observedAt: '2026-09-01T04:05:04.004Z' },
];
const EXPECTED_CHECKS = ['2026-09-01T01:10:01.001Z', '2026-09-01T02:05:02.002Z', '2026-09-01T03:10:03.003Z', '2026-09-01T04:05:04.004Z', '2026-09-01T05:10:05.005Z', '2026-09-01T06:05:06.006Z'];

for (const place of ['page', 'worker'] as const) test(`source, receipt, list and review times survive a save, a review by the ${place}, a lock and an export unchanged`, async ({ page, context }) => {
  let lookup: typeof CHECKS[number] = CHECKS[0];
  await page.route('**/api/lookup?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ...('supplied' in lookup ? { observedAt: lookup.supplied } : {}),
    availability: { applicable: true, domain: lookup.domain, state: lookup.state, confidence: 'high' },
    diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }) }));
  const workers: LargeSaveWorker[] = [];
  await routeLargeSaveWorkers(page, async (worker, route) => { workers.push(worker); await route.continue(); });
  await page.goto('/dashboard');
  const workspace = await createEncrypted(page, 'Original times'), { name } = workspace; await unlock(page, name);

  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Bulk', exact: true }).click();
  for (lookup of CHECKS) {
    await page.clock.setFixedTime(lookup.received);
    await runBulkScan(page, [lookup.domain]);
    await openBulkFilters(page);
    await page.getByRole('button', { name: 'Select matched', exact: true }).click();
    await page.clock.setFixedTime(SAVED_AT);
    await openBulkOutput(page);
    await page.getByLabel('Watchlist name', { exact: true }).fill('Times');
    await page.getByRole('button', { name: 'Save selected', exact: true }).click();
    const membership = page.getByRole('region', { name: 'Review Monitor membership' });
    await membership.getByRole('button', { name: 'Confirm scoped merge', exact: true }).click();
    await expect(membership).toHaveCount(0);
    await expect(page.locator('.save-watchlist').getByRole('status')).toContainText('result to Times');
  }

  // A second list, which nobody touches, makes the collection large enough for the local worker.
  let others: WatchlistCollection = {};
  for (let hour = 0; hour < 3; hour++) others = saveWatchlistRows(others, 'Others', noisyWatchlistRows('other', 400, hour), hour);
  await openConsoleView(page, 'watchlists');
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'others.json', mimeType: 'application/json', buffer: Buffer.from(serializeWatchlistExport(others)) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported 1 new' })).toBeVisible();
  const list = savedWatchlist(page, 'Times'), waiting = page.getByRole('region', { name: 'Changes awaiting review' });
  await list.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(waiting.locator('.waiting-row')).toHaveCount(2);
  await manageWatchlists(page);

  const exported = async (exportedAt: string) => {
    await page.clock.setFixedTime(exportedAt);
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
    const text = readFileSync(await (await downloaded).path(), 'utf8'), file = JSON.parse(text);
    expect([file.schema, file.version, file.exportedAt]).toEqual([WATCHLIST_SCHEMA, WATCHLIST_EXCHANGE_VERSION, exportedAt]);
    // A supplied observation keeps its own time, not the later receipt, save or reopening time.
    for (const { received, ...check } of CHECKS) if ('supplied' in check) expect(text).not.toContain(received);
    expect(text).not.toContain(SAVED_AT);
    expect(text).not.toContain(REOPENED_AT);
    return normalizeWatchlistStore(file).watchlists;
  };
  const expectTimes = (lists: WatchlistCollection, reviews: readonly string[]) => {
    const times = lists.Times!, member = (domain: string) => times.outstanding!.members.find(item => item.domain === domain)!;
    expect(times.updatedAt).toBe('2026-09-01T06:05:06.006Z');
    expect(times.results.map(({ domain, observedAt, observedAtBasis }) => ({ domain, observedAt, ...(observedAtBasis ? { observedAtBasis } : {}) }))
      .sort((left, right) => left.domain.localeCompare(right.domain))).toEqual(EXPECTED_MEMBERS);
    expect(times.history.map(event => event.checkedAt)).toEqual(EXPECTED_CHECKS);
    // A received time never dates a change. A supplied one does.
    expect(times.history.flatMap(event => event.changes).map(({ domain, before, after, observedAt }) => ({ domain, before, after, observedAt }))).toEqual([
      { domain: 'received-a.example', before: 'registered', after: 'available', observedAt: null },
      { domain: 'supplied-a.example', before: 'registered', after: 'available', observedAt: '2026-09-01T06:05:06.006Z' },
    ]);
    expect(member('received-a.example').reviews.map(review => review.reviewedAt)).toEqual(reviews);
    expect(member('supplied-a.example').reviews).toEqual([]);
    expect(lists.Others).toEqual(others.Others);
  };
  const before = await exported(EXPORTED_AT[0]);
  expectTimes(before, []);

  if (place === 'worker') await (await otherTab(context, workspace)).save();
  workers.length = 0;
  await page.clock.setFixedTime(REVIEWED_AT);
  await waiting.getByRole('button', { name: 'Mark as reviewed: changes to received-a.example', exact: true }).click();
  await expect(waiting.locator('.waiting-row')).toHaveCount(1);
  expect(workers, `the review ran in the ${place}`).toEqual(place === 'worker' ? ['preparation'] : []);

  await page.clock.setFixedTime(REOPENED_AT);
  await openConsoleSettings(page);
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Lock workspace', exact: true }).click()]);
  await unlock(page, name);
  await list.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(waiting.locator('.waiting-row')).toHaveCount(1);
  await expect(waiting.locator('.waiting-row')).toContainText('supplied-a.example');
  await manageWatchlists(page);
  const after = await exported(EXPORTED_AT[1]);
  expectTimes(after, [REVIEWED_AT]);
  const withoutReviews = ({ Times }: WatchlistCollection) => ({ ...Times!, outstanding: { ...Times!.outstanding!, members: Times!.outstanding!.members.map(({ reviews: _, ...member }) => member) } });
  expect(withoutReviews(after), 'a review adds itself and changes nothing else').toEqual(withoutReviews(before));
});

for (const encryptedSource of [false, true]) {
  test(`workspace lifecycle copies ${encryptedSource ? 'encrypted' : 'unencrypted'} saved work and originals without changing the source`, async ({ page }, testInfo) => {
    test.slow(); // Complete copy, key separation, recovery and responsive presentation.
    await page.goto('/dashboard');
    const source = encryptedSource ? await createEncrypted(page, 'Source protected workspace') : null;
    if (source) await unlock(page, source.name);
    await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
    await createCaseThroughForm(page, 'replacement-source.example');
    const selectedCaseUrl = page.url();
    let originals = await selectOriginal(page);
    await originals.getByRole('button', { name: 'Retain selected files', exact: true }).click();
    await expect(originals.getByRole('button', { name: `Preview ${FILE_NAME}`, exact: true })).toBeVisible();
    let draft = await recoveryPinForm(page);
    await draft.getByLabel('Label', { exact: true }).fill('Retain this unfinished private draft');
    await draft.getByLabel('Fact', { exact: true }).fill('This unsubmitted fact must survive the encrypted replacement.');
    await expect(draft.getByRole('status')).toContainText('Draft saved in this workspace');
    await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
    const sourceDatabase = source ? namedDatabase(source.id) : DEFAULT_DATABASE;
    const before = await storedBytes(page, sourceDatabase), sourceFiles = await storedFiles(page, sourceDatabase);
    const copy = await replacementForm(page, 'Verified encrypted replacement');
    if (encryptedSource) {
      for (const theme of ['light', 'dark'] as const) {
        await useTheme(page, theme);
        for (const width of [320, 390, 1024, 1280, 1920, 2560, 3840]) {
          await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
          await copy.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
          const controls = copy.locator('input,button'); expect(await controls.count()).toBeGreaterThan(0);
          expect(await controls.evaluateAll(elements => elements.every(element => {
            const box = element.getBoundingClientRect(); return box.width > 0 && box.left >= 0 && box.right <= innerWidth + 1;
          }))).toBe(true);
          if (captureVisualEvidenceEnabled()) { await copy.screenshot({ path: testInfo.outputPath(`replacement-${theme}-${width}.png`) }); }
        }
        expect((await new AxeBuilder({ page }).include('.workspace-copy').analyze()).violations).toEqual([]);
      }
    }
    const start = copy.getByRole('button', { name: 'Create and verify encrypted copy', exact: true });
    await start.focus(); await page.keyboard.press('Enter');
    await expect(copy.getByRole('status')).toContainText('Encrypted copy verified');
    await expect(copy.getByRole('status')).toBeFocused();
    await expect(copy.locator('.copy-result')).toContainText('1 of 1 originals verified · 0 missing');
    const replacement = (await directoryRows(page)).find(item => item.name === 'Verified encrypted replacement');
    expect(replacement).toBeDefined();
    expect(await page.evaluate(id => navigator.locks.request(`whoisleuth-workspace:whoisleuth-workspace-${id}-v1`, { mode: 'shared', ifAvailable: true }, lock => Boolean(lock)), replacement!.id)).toBe(false);
    const stored = await storedBytes(page, namedDatabase(replacement!.id)), files = await storedFiles(page, namedDatabase(replacement!.id));
    expect(stored.records.length).toBeGreaterThan(0); expect(stored.records.every(item => item.codec === 'aes-gcm-hmac-v1')).toBe(true);
    expect(stored.manifests.find(item => item.collection === 'case_drafts')?.recordCount).toBeGreaterThan(0);
    for (const value of ['replacement-source.example', 'Retain this unfinished', FILE_NAME, WORKSPACE_PASSWORD, BACKUP_PASSWORD]) expect(JSON.stringify(stored)).not.toContain(value);
    expect(files).toHaveLength(1); expect(files[0]!.codec).toBe('aes-gcm-hmac-v1'); expect(files[0]!.bytes).not.toEqual([...FILE_BYTES]);
    const after = await storedBytes(page, sourceDatabase);
    expect(after.records).toEqual(before.records); expect(after.manifests).toEqual(before.manifests); expect(await storedFiles(page, sourceDatabase)).toEqual(sourceFiles);
    await copy.getByRole('button', { name: 'Keep copy and finish', exact: true }).click();
    await expect(copy.getByRole('status')).toContainText('The original remains available');
    const manager = await openManager(page);
    await manager.getByRole('button', { name: `Open workspace ${replacement!.name}`, exact: true }).click();
    await Promise.all([page.waitForEvent('load'), manager.getByRole('button', { name: 'Switch workspace', exact: true }).click()]);
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
    await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('incorrect or');
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(BACKUP_PASSWORD);
    await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
    await expect(indicator(page)).toHaveText(replacement!.name);
    // Same-origin navigation retains the selected workspace; a direct document
    // navigation deliberately requires its passphrase again.
    await page.goto(selectedCaseUrl);
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(BACKUP_PASSWORD);
    await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
    originals = await openRetainedFiles(page);
    await originals.getByRole('button', { name: `Preview ${FILE_NAME}`, exact: true }).click();
    await expect(originals.locator('pre')).toContainText('A deliberately retained original');
    draft = await recoveryPinForm(page);
    await draft.getByText('1 saved draft for this form', { exact: true }).click();
    await draft.getByRole('button', { name: 'Restore draft', exact: true }).click();
    await expect(draft.getByLabel('Fact', { exact: true })).toHaveValue('This unsubmitted fact must survive the encrypted replacement.');
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1280, height: 720 });
  });
}

for (const relock of ['manual', 'idle'] as const) test(`workspace lifecycle keeps the active key usable after cancellation and completes a later ${relock} lock`, { tag: '@cross-browser-critical' }, async ({ page }) => {
  await observeCancelledLock(page);
  await page.goto('/dashboard'); const row = await createEncrypted(page, 'Cancellable lock'); await unlock(page, row.name);
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
  await createCaseThroughForm(page, 'cancel-lock.example'); const form = await recoveryPinForm(page), url = page.url();
  await openTabReferences(page);
  await page.getByText('Navigation trail · 1', { exact: true }).click();
  const visits = page.getByRole('navigation', { name: 'Visited Console contexts', exact: true });
  await expect(visits.getByRole('link')).toHaveCount(1);
  await expect(visits.getByRole('link')).toBeVisible();
  const caseId = new URL(url).searchParams.get('case'); expect(caseId).toBeTruthy();
  expect(new URL((await visits.getByRole('link').getAttribute('href'))!, url).searchParams.get('case')).toBe(caseId);
  await failNextBrowserLocalManifestWrite(page, 'case_drafts');
  await markCancelledLock(page, 'before-initial-draft-edit');
  await form.getByLabel('Label', { exact: true }).fill('Keep this draft after cancelling lock');
  await expect(form.getByRole('status')).toContainText('could not be saved for recovery');
  await markCancelledLock(page, 'before-lock-approach');
  let cancelled = false;
  page.once('dialog', async dialog => { expect(dialog.type()).toBe('beforeunload'); await dialog.dismiss(); cancelled = true; });
  await openConsoleSettings(page);
  await page.getByRole('button', { name: 'Lock workspace', exact: true }).click();
  await expect.poll(() => cancelled).toBe(true); await expect(page).toHaveURL(url);
  await page.keyboard.press('Escape');
  await expect(visits.getByRole('link')).toBeVisible();
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Keep this draft after cancelling lock');
  await markCancelledLock(page, 'before-retry-approach');
  await form.getByRole('button', { name: 'Retry recovery save', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Draft saved in this workspace');
  await markCancelledLock(page, 'after-confirmed-draft-status');
  await openConsoleSettings(page);
  if (relock === 'idle') {
    await page.clock.install();
    await page.getByRole('combobox', { name: 'Auto-lock', exact: true }).selectOption('5');
    await page.clock.fastForward(300_000);
  } else await page.getByRole('button', { name: 'Lock workspace', exact: true }).click();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(visits).toHaveCount(0);
  await unlock(page, row.name); const restored = await recoveryPinForm(page);
  await restored.getByText('1 saved draft for this form', { exact: true }).click();
  await restored.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(restored.getByLabel('Label', { exact: true })).toHaveValue('Keep this draft after cancelling lock');
});

test('workspace lifecycle idle lock is opt-in, responds to activity and persists only its tab-local interval', async ({ page }) => {
  await page.goto('/dashboard'); const row = await createEncrypted(page, 'Idle lock fixture'); await unlock(page, row.name);
  await openConsoleSettings(page);
  const choice = page.getByRole('combobox', { name: 'Auto-lock', exact: true }); await expect(choice).toHaveValue('0');
  await page.clock.install(); await choice.selectOption('5');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === 'workspaces') {
        IDBObjectStore.prototype.getAll = original;
        throw new Error('Directory read interrupted');
      }
      return original.apply(this, args);
    };
    window.dispatchEvent(new Event('focus'));
  });
  await expect(indicator(page)).toHaveText('Unavailable');
  await expect(choice).toHaveValue('5');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(indicator(page)).toHaveText(row.name);
  await page.clock.fastForward(240_000); await page.keyboard.press('Shift');
  await page.clock.fastForward(240_000); await expect(indicator(page)).toHaveText(row.name);
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await unlock(page, row.name); await openConsoleSettings(page);
  await expect(choice).toHaveValue('5');
  const preferences = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.includes('idle-lock')));
  expect(preferences).toHaveLength(1); expect(preferences[0]![1]).toBe('5');
  await choice.selectOption('0');
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.includes('idle-lock')))).toEqual([]);
  await page.clock.fastForward(600_000); await expect(indicator(page)).toHaveText(row.name);
});

test('workspace lifecycle preserves an incomplete destination after its metadata write is refused', async ({ page }) => {
  await page.goto('/cases'); await createCaseThroughForm(page, 'copy-quota.example');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  const before = await storedBytes(page, DEFAULT_DATABASE), copy = await replacementForm(page, 'Incomplete replacement');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put; let pending = true;
    IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) {
      if (pending && this.name === 'manifests' && value && typeof value === 'object'
        && Reflect.get(value, 'collection') === 'cases' && Reflect.get(value, 'recordCount') > 0
        && this.transaction.db.name.startsWith('whoisleuth-workspace-')) {
        pending = false; throw new DOMException('Synthetic copy quota failure', 'QuotaExceededError');
      }
      return key === undefined ? original.call(this, value) : original.call(this, value, key);
    };
  });
  await copy.getByRole('button', { name: 'Create and verify encrypted copy', exact: true }).click();
  await expect(copy.getByRole('alert')).toContainText('write outcome is unconfirmed');
  await expect(copy.getByRole('alert')).toBeFocused();
  await expect(copy.getByRole('button', { name: 'Create and verify encrypted copy', exact: true })).toHaveCount(0);
  const created = (await directoryRows(page)).find(item => item.name === 'Incomplete replacement'); expect(created).toBeDefined();
  await copy.getByRole('button', { name: 'Verify encrypted copy', exact: true }).click();
  await expect(copy.getByRole('status')).toContainText('not fully verified');
  await copy.getByRole('button', { name: 'Copy missing originals', exact: true }).click();
  await expect(copy.getByRole('alert')).toContainText('Destination records do not match');
  const after = await storedBytes(page, DEFAULT_DATABASE); expect(after.records).toEqual(before.records); expect(after.manifests).toEqual(before.manifests);
  await copy.getByRole('button', { name: 'Keep copy and finish', exact: true }).click();
  expect((await directoryRows(page)).some(item => item.id === created!.id)).toBe(true);
});

test('unfinished Case forms use the encrypted workspace and remain outside its portable backup', async ({ page }) => {
  await page.goto('/dashboard');
  const row = await createEncrypted(page, 'Encrypted draft fixture'); await unlock(page, row.name);
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
  await createCaseThroughForm(page, 'encrypted-draft.example');
  await openCaseResponseWorkspace(page); await openCaseSection(page, 'Evidence');
  let details = page.locator('details').filter({ has: page.getByText('Pin an observed fact', { exact: true }) });
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  await details.getByLabel('Label', { exact: true }).fill('Protected unfinished fixture');
  await details.getByLabel('Fact', { exact: true }).fill('This recovery-only sentence must not enter a backup.');
  await expect(details.getByRole('status')).toContainText('Draft saved in this workspace');
  await page.locator('summary').filter({ hasText: /^Draft inventory$/u }).click();
  const inventory = page.getByRole('region', { name: 'Draft inventory', exact: true });
  await inventory.getByRole('button', { name: 'Read saved drafts', exact: true }).click();
  await inventory.getByRole('button', { name: 'View saved values', exact: true }).click();
  await expect(inventory.locator('pre')).toContainText('This recovery-only sentence must not enter a backup.');
  expect(JSON.stringify(await storedBytes(page, namedDatabase(row.id)))).not.toContain('recovery-only sentence');
  await page.reload();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(inventory).toHaveCount(0);
  await expect(page.getByText('This recovery-only sentence must not enter a backup.', { exact: false })).toHaveCount(0);
  await unlock(page, row.name);
  await openCaseResponseWorkspace(page); await openCaseSection(page, 'Evidence');
  details = page.locator('details').filter({ has: page.getByText('Pin an observed fact', { exact: true }) });
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  await details.getByText('1 saved draft for this form', { exact: true }).click();
  await details.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(details.getByLabel('Fact', { exact: true })).toHaveValue('This recovery-only sentence must not enter a backup.');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  const { content } = await downloadEncryptedWorkspaceArchive(page, BACKUP_PASSWORD);
  expect(JSON.stringify(await decryptWorkspaceArchive(JSON.parse(content), BACKUP_PASSWORD))).not.toContain('recovery-only sentence');
  await switchWorkspace(page, 'Default');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
  await page.locator('summary').filter({ hasText: /^Draft inventory$/u }).click();
  await inventory.getByRole('button', { name: 'Read saved drafts', exact: true }).click();
  await expect(inventory.getByRole('status')).toContainText('0 saved drafts');
  await expect(inventory).not.toContainText('recovery-only sentence');
});

test('encrypted workspace stays locked across reloads and supports a separately encrypted backup round trip', { tag: ['@cross-browser-critical', '@timing-sensitive'] }, async ({ page, context }) => {
  const unexpected: string[] = [];
  page.on('request', request => { const path = new URL(request.url()).pathname; if (path.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(path)) unexpected.push(path); });
  await page.goto('/dashboard');
  const row = await createEncrypted(page, 'Protected investigation');
  await expect(page.locator('#main-content')).toHaveCount(0);
  await page.getByLabel('Workspace passphrase', { exact: true }).fill('incorrect synthetic passphrase');
  await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('incorrect or');
  await expect(page.getByLabel('Workspace passphrase', { exact: true })).toHaveValue('');
  await expect(page.locator('#main-content')).toHaveCount(0);
  await unlock(page, row.name);
  const record = createCase({ domain: DOMAIN }, NOW);
  record.notes = [{ id: 'fixture-note', createdAt: NOW, body: NOTE }];
  const archive = await buildWorkspaceArchive({ cases: [record] }, { generatedAt: NOW });
  const encrypted = await encryptWorkspaceArchive(archive, BACKUP_PASSWORD);
  const panel = await openArchive(page, true);
  await panel.getByLabel('Review backup file', { exact: true }).setInputFiles({ name: 'protected-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(encrypted)) });
  await panel.getByLabel('Backup passphrase', { exact: true }).fill(BACKUP_PASSWORD);
  await panel.getByRole('button', { name: 'Unlock and review', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Choose saved data to add' })).toBeVisible();
  await panel.getByRole('button', { name: 'Add selected data', exact: true }).click();
  await expect(panel.locator('.status')).toContainText('Added backup data');
  const bytes = await storedBytes(page, namedDatabase(row.id));
  expect(bytes.records.length).toBeGreaterThan(0);
  expect(bytes.records.every(item => item.codec === 'aes-gcm-hmac-v1')).toBe(true);
  expect(bytes.manifests.every(item => item.codec === 'aes-gcm-hmac-v1')).toBe(true);
  for (const sensitive of [DOMAIN, NOTE, WORKSPACE_PASSWORD, BACKUP_PASSWORD, record.id]) expect(JSON.stringify(bytes)).not.toContain(sensitive);

  await page.reload();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(DOMAIN);
  expect((await storedBytes(page, namedDatabase(row.id))).records).toEqual(bytes.records);
  await unlock(page, row.name);
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
  await expect(page.getByText(DOMAIN, { exact: true }).first()).toBeVisible();
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  const { content: output } = await downloadEncryptedWorkspaceArchive(page, BACKUP_PASSWORD);
  expect(output).not.toContain(DOMAIN);
  const restored = await decryptWorkspaceArchive(JSON.parse(output), BACKUP_PASSWORD);
  expect(JSON.stringify(await readWorkspaceArchive(restored))).toContain(NOTE);

  const peer = await context.newPage();
  try {
    await peer.addInitScript(({ key, id }) => sessionStorage.setItem(key, id), { key: SELECTION, id: row.id });
    await peer.goto('/dashboard');
    await expect(peer.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
    await expect(peer.locator('body')).not.toContainText(DOMAIN);
  } finally { await peer.close(); }

  await openDashboardSecondaryWorkspaces(page);
  const query = page.getByRole('searchbox', { name: 'Search saved work', exact: true });
  await query.fill(DOMAIN);
  const results = page.getByRole('list', { name: 'Local investigation search results' });
  await expect(results).toContainText(DOMAIN);
  await openConsoleSettings(page);
  await page.getByRole('button', { name: 'Lock workspace', exact: true }).click();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(results).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(DOMAIN);
  await unlock(page, row.name);
  await expect(page.getByRole('link', { name: 'Privacy (opens in a new tab)', exact: true })).toHaveAttribute('target', '_blank');
  await page.goto('/privacy');
  await expect(page).toHaveURL(/\/privacy$/u);
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: `Unlock ${row.name}`, exact: true })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(DOMAIN);
  expect(unexpected).toEqual([]);
});

test('missing encrypted collection manifests never create replacement empty data', async ({ page }) => {
  await page.goto('/dashboard');
  const row = await createEncrypted(page, 'Missing-manifest fixture');
  await unlock(page, row.name);
  await page.evaluate(async name => {
    const request = indexedDB.open(name);
    const db = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
      const transaction = db.transaction('manifests', 'readwrite');
      transaction.objectStore('manifests').delete('cases');
      await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error); });
    } finally { db.close(); }
  }, namedDatabase(row.id));
  await page.reload();
  await page.getByLabel('Workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Browser-local data unavailable', exact: true })).toBeVisible();
  await expect(page.locator('.workspace-error')).toContainText('No empty collections were created');
  await expect(page.locator('#main-content')).toHaveCount(0);
  const records = await storedBytes(page, namedDatabase(row.id));
  expect(records.manifests.every(item => item.codec === 'aes-gcm-hmac-v1')).toBe(true);
  expect(records.manifests.length).toBeGreaterThan(0);
  expect(JSON.stringify(records)).not.toContain('"collection":"cases"');
});

for (const condition of ['empty', 'retained-record', 'retained-file', 'other-missing'] as const) {
  test(`explicit saved-view storage creation preserves an encrypted workspace with ${condition}`, async ({ page }, testInfo) => {
    await page.goto('/dashboard');
    const row = await createEncrypted(page, `Additional storage ${condition}`);
    await unlock(page, row.name);
    await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Cases', exact: true }).click();
    await createCaseThroughForm(page, 'retained-upgrade.example');
    if (condition === 'empty') await useTheme(page, 'system');
    if (condition === 'retained-record') {
      await page.getByRole('link', { name: 'All Cases', exact: true }).click();
      const panel = page.locator('details.saved-views');
      await panel.locator(':scope > summary').click();
      await panel.getByRole('textbox', { name: 'View name', exact: true }).fill('Existing private view');
      await panel.getByRole('button', { name: 'Save as new view', exact: true }).click();
      await expect(panel.getByRole('status')).toContainText('Saved the view');
    }
    await page.evaluate(async ({ name, condition }) => {
      const opened = indexedDB.open(name);
      const db = await new Promise<IDBDatabase>((resolve, reject) => { opened.onsuccess = () => resolve(opened.result); opened.onerror = () => reject(opened.error); });
      try {
        const tx = db.transaction(['manifests', 'files'], 'readwrite');
        tx.objectStore('manifests').delete('case_views');
        if (condition === 'other-missing') tx.objectStore('manifests').delete('cases');
        if (condition === 'retained-file') tx.objectStore('files').put({ key: ['case_views', 'unclaimed-file'], collection: 'case_views', lookupKey: 'unclaimed-file', codec: 'aes-gcm-hmac-v1', payload: new Uint8Array([1, 2, 3]).buffer });
        await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
      } finally { db.close(); }
    }, { name: namedDatabase(row.id), condition });
    const snapshot = async () => {
      const { records, manifests } = await storedBytes(page, namedDatabase(row.id));
      return { records, manifests };
    };
    const before = await snapshot();
    const filesBefore = await storedFiles(page, namedDatabase(row.id));
    const directoryBefore = await directoryRows(page);
    await page.reload();
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
    await page.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Browser-local data unavailable', exact: true })).toBeVisible();
    await expect(page.locator('#main-content')).toHaveCount(0);
    expect(await snapshot()).toEqual(before);
    const upgrade = page.locator('.storage-upgrade').filter({ has: page.getByRole('button', { name: 'Create saved-view storage', includeHidden:true }) });
    await upgrade.locator(':scope > summary').click();
    const create = upgrade.getByRole('button', { name: 'Create saved-view storage', exact: true });
    if (condition === 'empty') {
      for (const width of [320, 390, 1024, 1280, 2560]) for (const theme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
        await page.emulateMedia({ colorScheme: theme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await create.focus();
        await expect(create).toBeFocused();
        await expectNoHorizontalOverflow(page);
        const bounds = await create.evaluate(element => {
          const control = element.getBoundingClientRect();
          const parent = element.closest('.workspace-error')!.getBoundingClientRect();
          return { left: control.left - parent.left, right: control.right - parent.left, width: parent.width, height: control.height };
        });
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(bounds.width);
        if (width < 500) expect(bounds.height).toBeGreaterThanOrEqual(44);
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`saved-view-storage-${theme}-${width}.png`) }); }
      }
      expect((await new AxeBuilder({ page }).include('.workspace-error').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    page.once('dialog', dialog => dialog.dismiss());
    await create.click();
    expect(await snapshot()).toEqual(before);
    if (condition === 'empty') {
      await failNextBrowserLocalManifestWrite(page, 'case_views');
      page.once('dialog', dialog => dialog.accept()); await create.click();
      await expect(page.locator('.workspace-error')).toContainText(/quota|storage|write/iu);
      expect(await snapshot()).toEqual(before);
      // Retry reads normally; it must not inherit the earlier creation approval.
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      await expect(page.locator('.workspace-error')).toContainText('No empty collections were created');
      await upgrade.locator(':scope > summary').click();
    }
    page.once('dialog', dialog => dialog.accept()); await create.click();
    if (condition === 'empty') {
      await expect(indicator(page)).toHaveText(row.name);
      await expect(page.locator('#main-content')).toBeFocused();
      const after = await snapshot();
      expect(after.records).toEqual(before.records);
      expect(after.manifests.filter(item => item.collection !== 'case_views')).toEqual(before.manifests);
      expect(after.manifests.find(item => item.collection === 'case_views')).toMatchObject({ codec: 'aes-gcm-hmac-v1', recordCount: 0, revision: 1 });
    } else {
      await expect(page.getByRole('heading', { name: 'Browser-local data unavailable', exact: true })).toBeFocused();
      await expect(page.locator('.workspace-error')).toContainText(condition === 'other-missing' ? 'No empty collections were created' : 'still has retained records or files');
      expect(await snapshot()).toEqual(before);
    }
    expect(await storedFiles(page, namedDatabase(row.id))).toEqual(filesBefore);
    expect(await directoryRows(page)).toEqual(directoryBefore);
  });
}

for (const failure of ['directory', 'initialisation'] as const) test(`a refused encrypted ${failure} write removes only its newly prepared empty database`, async ({ page }) => {
  await page.goto('/dashboard');
  const panel = await openManager(page);
  const before = await page.evaluate(() => indexedDB.databases());
  await page.evaluate(failure => {
    const method = failure === 'directory' ? 'add' : 'put';
    const write = IDBObjectStore.prototype[method];
    let fail = true;
    IDBObjectStore.prototype[method] = function (value: unknown, key?: IDBValidKey) {
      const selected = failure === 'directory' ? this.name === 'workspaces' : this.transaction.db.name.startsWith('whoisleuth-workspace-') && this.name === 'manifests';
      if (selected && fail) { fail = false; throw new DOMException('Workspace quota fixture', 'QuotaExceededError'); }
      return key === undefined ? write.call(this, value) : write.call(this, value, key);
    };
  }, failure);
  await panel.getByLabel('New workspace name', { exact: true }).fill('Uncommitted protected workspace');
  await panel.getByRole('checkbox', { name: 'Encrypt saved workspace records', exact: true }).check();
  await panel.getByLabel('New workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await panel.getByLabel('Repeat workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await panel.getByRole('button', { name: 'Create workspace', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText(failure === 'directory' ? 'Workspace quota fixture' : 'Could not save browser-local data');
  await expect(panel.getByLabel('New workspace name', { exact: true })).toHaveValue('Uncommitted protected workspace');
  await expect(panel.getByLabel('New workspace passphrase', { exact: true })).toHaveValue('');
  expect(await directoryRows(page)).toEqual([]);
  expect((await page.evaluate(() => indexedDB.databases())).map(row => row.name).sort()).toEqual(before.map(row => row.name).sort());
  await panel.getByRole('button', { name: 'Refresh workspace directory', exact: true }).click();
  await panel.getByLabel('New workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await panel.getByLabel('Repeat workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await panel.getByRole('button', { name: 'Create workspace', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Workspace created.');
  expect((await directoryRows(page)).length).toBe(1);
});

test('workspace creation and unlock are usable at supported widths in both themes', async ({ page }, testInfo) => {
  await page.goto('/dashboard');
  const panel = await openManager(page);
  await panel.getByRole('checkbox', { name: 'Encrypt saved workspace records', exact: true }).check();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 320, height: 700 }]) {
      await page.setViewportSize(viewport);
      await expect(panel.getByLabel('New workspace passphrase', { exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  }
  const row = await createEncrypted(page, 'A deliberately long protected investigation workspace name');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [1280, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 768 });
      await expectNoHorizontalOverflow(page);
      await expect(page.getByLabel('Workspace passphrase', { exact: true })).toBeVisible();
      if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`unlock-${theme}-${width}.png`) }); }
    }
    expect((await new AxeBuilder({ page }).include('.workspace-unlock').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations).toEqual([]);
  }
  await page.getByLabel('Workspace passphrase', { exact: true }).fill(WORKSPACE_PASSWORD);
  await page.getByRole('button', { name: 'Unlock workspace', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(indicator(page)).toHaveText(row.name);
});
