import { expect, test } from './fixtures';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { WATCHLIST_EXCHANGE_VERSION } from '../packages/contracts/workspace-portability.mts';
import { convertWorkspace, currentBrowserLocalDocument, expectNoHorizontalOverflow, failBrowserLocalManifestWrites, holdBrowserLocalReads, readBrowserLocalCollection, requiredValue, migrateLegacyBrowserData, useTheme } from './helpers';
import { savedWatchlist, manageWatchlists, deleteWatchlist } from './console-navigation';
import type { Locator, Page, Route } from '@playwright/test';
import type { ScheduledMonitoringRecoveryReport } from '../frontend/src/lib/scheduled-monitoring.ts';
import { scheduledWatchlistContentPrecondition } from '../packages/monitoring/scheduled-monitor-protocol.mts';
import { SCHEDULED_MONITOR_PROTOCOL_VERSION, SCHEDULED_MONITOR_VERSION_MISMATCH, SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE, unwrapScheduledMonitorCommand } from '../packages/monitoring/scheduled-monitor-command.mts';
import { projectHostedWatchlistEntry } from '../packages/monitoring/scheduled-monitor-model.mts';
import { appendWatchlistScan, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { normalizeWatchlistStore } from '../packages/workspace/watchlist-store.mts';

const NOW = '2026-07-16T12:00:00.000Z';
const WATCHLIST_KEY = 'whois-rdap-watchlist-v1';

function localEntry(domain = 'alpha.invalid', ...more: string[]) {
  return {
    updatedAt: NOW,
    results: [domain, ...more].map(name => ({
      domain: name,
      scanDepth: 'fast',
      availability: 'registered',
      mutationTypes: [],
    })),
    baseline: [],
    history: [] as Array<Record<string, unknown>>,
  };
}

function capability(status: 'supported' | 'disabled' | 'unavailable', reason: string | null = null) {
  return {
    version: 1,
    runtime: 'netlify',
    authoritative: true,
    features: [{
      id: 'scheduled_monitoring',
      status,
      execution: 'worker',
      scanModes: ['fast'],
      ...(reason ? { reason } : {}),
    }],
    controls: null,
    limitations: [],
  };
}

type HostedItem = {
  id: string;
  name: string;
  enabled: boolean;
  intervalHours: number;
  revision: number;
  domainCount: number;
  updatedAt: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  status: string;
  lastError: string | null;
  prunedHistoryEvents: number;
  entry: ReturnType<typeof localEntry>;
  progress: { completed: number; total: number } | null;
};

function hostedWatchlist(entry = localEntry(), overrides: Partial<HostedItem> = {}): HostedItem {
  return {
    id: 'hosted-watchlist01',
    name: 'Priority domains',
    enabled: true,
    intervalHours: 24,
    revision: 1,
    domainCount: entry.results.length,
    updatedAt: NOW,
    nextRunAt: NOW,
    lastRunAt: null,
    status: 'idle',
    lastError: null,
    prunedHistoryEvents: 0,
    entry,
    progress: null,
    ...overrides,
  };
}

/** Names one hosted copy in a form that only this host knows, so a page must return what it was sent. */
function hostedContentToken(item: HostedItem): string {
  return `fixture-copy/${createHash('sha256').update(JSON.stringify(item)).digest('base64url')}`;
}

const RECOVERY_FIXTURE = {
  version: 1,
  recoveredItems: 5,
  categories: {
    invalidWatchlists: 1,
    duplicateIdentifiers: 1,
    duplicateNames: 1,
    truncatedInputs: 0,
    normalisedWatchlists: 0,
    invalidActiveRuns: 1,
    releasedMalformedLeases: 1,
    resetInconsistentStatuses: 0,
  },
} as const;

function managementResponse(
  watchlists: HostedItem[],
  action: string | null = null,
  id: string | null = null,
  recovery: ScheduledMonitoringRecoveryReport | null = null,
) {
  const projected = watchlists.reduce((total, item) => (
    total + (item.enabled ? item.domainCount * (7 * 24 / item.intervalHours) : 0)
  ), 0);
  return {
    state: { schema: 'whoisleuth.scheduled-monitor', version: SCHEDULED_MONITOR_PROTOCOL_VERSION, watchlists },
    capacity: {
      version: 1,
      triggerIntervalMinutes: 5,
      lookupLimitPerInvocation: 2,
      theoreticalLookupsPerWeek: 4032,
      admittedLookupsPerWeek: 3024,
      projectedLookupsPerWeek: projected,
      remainingLookupsPerWeek: Math.max(0, 3024 - projected),
      utilizationPercent: Number((projected / 3024 * 100).toFixed(2)),
      reservePercent: 25,
    },
    recovery,
    ...(action ? { action, id } : {}),
  };
}

async function seedLocalWatchlist(page: Page, entry = localEntry(), others: Record<string, ReturnType<typeof localEntry>> = {}) {
  const value = currentBrowserLocalDocument('watchlists', {
    watchlists: { 'Priority domains': entry, ...others },
  });
  await page.addInitScript(({ key, value }) => {
    localStorage.setItem(key, JSON.stringify(value));
  }, {
    key: WATCHLIST_KEY,
    value,
  });
}

async function mockCapability(page: Page, status: 'supported' | 'disabled' | 'unavailable', reason: string | null = null) {
  await page.route('**/api/capabilities', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(capability(status, reason)),
  }));
}

async function installManagementMock(
  page: Page,
  initial: HostedItem[] = [],
  mutationGate: Promise<void> | null = null,
  refreshGate: { wait: Promise<void>; started: () => void } | null = null,
  recovery: ScheduledMonitoringRecoveryReport | null = null,
) {
  let watchlists = structuredClone(initial);
  const commands: Array<Record<string, unknown>> = [];
  let readCount = 0;
  let malformedReads = 0;
  let otherVersion: 'refuses' | 'saves' | null = null;
  let refusals = 0;
  let sendsTokens = true;
  const reviewed = (item: HostedItem) => sendsTokens ? hostedContentToken(item) : scheduledWatchlistContentPrecondition(item);
  const response = (action: string | null = null, id: string | null = null) => managementResponse(
    sendsTokens ? watchlists.map(item => ({ ...item, contentToken: hostedContentToken(item) })) : watchlists, action, id, recovery);
  await page.route('**/api/scheduled-monitor', async (route: Route) => {
    if (route.request().method() === 'GET') {
      readCount += 1;
      if (malformedReads > 0) {
        // A malformed snapshot is rejected by the client's response parser.
        malformedReads -= 1;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ malformed: true }) });
        return;
      }
      if (refreshGate && readCount > 1) {
        refreshGate.started();
        await refreshGate.wait;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response()) });
      return;
    }
    // Mirrors the hosted rule: only a change from a page in the host's own version is read.
    const command = otherVersion === 'refuses' ? null : unwrapScheduledMonitorCommand(route.request().postDataJSON());
    if (!command) {
      refusals += 1;
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({
        error: SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE, errorCode: SCHEDULED_MONITOR_VERSION_MISMATCH,
      }) });
      return;
    }
    commands.push(structuredClone(command));
    // Mirrors the hosted rule: a deletion and a replacement must name the reviewed content. A change of settings may omit it. Named content must match.
    const target = watchlists.find(item => item.id === command.id);
    const named = Object.hasOwn(command, 'expectedContent');
    if ((named || command.action === 'delete' || (command.action === 'update' && Object.hasOwn(command, 'entry')))
      && (!target || reviewed(target) !== command.expectedContent)) {
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({
        error: command.action === 'delete'
          ? named ? 'The hosted copy changed after it was shown. Nothing was deleted. Review the current copy before deleting it.'
            : 'The request did not say which version of the hosted copy was confirmed. Nothing was deleted. Reload the page to refresh hosted monitoring, review the current copy, then confirm the deletion again.'
          : 'The hosted watchlist changed after review. Preview the replacement again; nothing was changed.',
        errorCode: 'SCHEDULED_MONITOR_PRECONDITION_FAILED',
      }) });
      return;
    }
    let action = 'updated';
    let id = String(command.id || 'hosted-watchlist01');
    if (command.action === 'create') {
      action = 'created';
      const entry = structuredClone(command.entry) as ReturnType<typeof localEntry>;
      watchlists = [hostedWatchlist(entry, {
        name: String(command.name),
        intervalHours: Number(command.intervalHours),
      })];
      const created = watchlists[0];
      if (!created) throw new Error('The hosted watchlist mock did not create a record.');
      id = created.id;
    } else if (command.action === 'update') {
      watchlists = watchlists.map((item) => item.id === command.id ? {
        ...item,
        ...(typeof command.enabled === 'boolean' ? {
          enabled: command.enabled,
          status: command.enabled ? 'idle' : 'paused',
          nextRunAt: command.enabled ? NOW : null,
        } : {}),
        ...(typeof command.intervalHours === 'number' ? { intervalHours: command.intervalHours } : {}),
        ...(command.entry ? {
          entry: structuredClone(command.entry) as ReturnType<typeof localEntry>,
          domainCount: (command.entry as ReturnType<typeof localEntry>).results.length,
        } : {}),
        revision: item.revision + 1,
        updatedAt: NOW,
      } : item);
    } else if (command.action === 'delete') {
      action = 'deleted';
      watchlists = watchlists.filter((item) => item.id !== command.id);
    }
    if (mutationGate) await mutationGate;
    const reply = response(action, id);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(otherVersion === 'saves'
        ? { ...reply, state: { ...reply.state, version: SCHEDULED_MONITOR_PROTOCOL_VERSION + 1 } } : reply),
    });
  });
  return {
    commands, watchlists: () => structuredClone(watchlists), reads: () => readCount,
    setWatchlists: (next: HostedItem[]) => { watchlists = structuredClone(next); },
    failNextReads: (count: number) => { malformedReads = count; },
    moveToOtherVersion: (behaviour: 'refuses' | 'saves' | null) => { otherVersion = behaviour; }, refusals: () => refusals,
    // Earlier hosts of the same version send no token and compare the digest of the copy in their reply.
    withoutTokens: () => { sendsTokens = false; },
  };
}

test('disabled hosted monitoring stays read-only and makes no management request', async ({ page }) => {
  let managementRequests = 0;
  await seedLocalWatchlist(page);
  await mockCapability(page, 'disabled', 'Scheduled monitoring is not enabled in this deployment.');
  await page.route('**/api/scheduled-monitor', (route) => {
    managementRequests += 1;
    return route.abort();
  });

  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  await expect(hosted).toContainText('Disabled');
  await expect(hosted).toContainText('Ordinary watchlists stay in this workspace');
  await page.getByRole('button', { name: 'Local lists', exact: true }).click();
  await expect(savedWatchlist(page, 'Priority domains')).toBeVisible();
  expect(managementRequests).toBe(0);
});

test('a signed-in user explicitly schedules, pauses, resumes, replaces, restores, and deletes a hosted copy', async ({ page }) => {
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  const mock = await installManagementMock(page);
  page.on('dialog', (dialog) => dialog.accept());

  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  await expect(hosted).toContainText('No watchlists are scheduled');
  await hosted.getByLabel('Saved watchlist').selectOption('Priority domains');
  await hosted.getByLabel('Interval').selectOption('12');
  const schedule = hosted.getByRole('button', { name: 'Schedule watchlist' });
  await expect(schedule).toHaveAccessibleDescription(/anyone signed in.*view and manage/i);
  await schedule.click();

  const item = hosted.getByRole('article').filter({ hasText: 'Priority domains' });
  await expect(item).toContainText('Every 12 hours');
  await expect(item).toContainText('Idle');
  const createCommand = mock.commands[0];
  if (!createCommand) throw new Error('The hosted monitor did not receive a create command.');
  expect(createCommand.action).toBe('create');
  expect(createCommand.intervalHours).toBe(12);

  await item.getByRole('button', { name: 'Pause' }).click();
  await expect(item).toContainText('Paused');
  await item.getByRole('button', { name: 'Resume' }).click();
  await expect(item).toContainText('Idle');
  const replace = item.getByRole('button', { name: 'Replace from browser' });
  await expect(replace).toHaveAccessibleDescription(/anyone signed in.*view and manage/i);
  const commandsBeforeReplace = mock.commands.length;
  await replace.click();
  const review = hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true });
  await expect(review.getByRole('heading', { level: 3 })).toBeFocused();
  expect(mock.commands).toHaveLength(commandsBeforeReplace);
  await review.getByRole('button', { name: 'Replace hosted snapshot', exact: true }).click();
  await expect(review).toHaveCount(0);
  expect(mock.commands.at(-1)?.action).toBe('update');
  expect(mock.commands.at(-1)?.entry).toBeTruthy();
  expect(mock.commands.at(-1)?.expectedContent).toMatch(/^fixture-copy\//u);

  await page.getByRole('button', { name: 'Local lists', exact: true }).click();
  await (await manageWatchlists(page)).getByRole('button', { name: 'Clear all watchlists', exact: true }).click();
  const cleared = await readBrowserLocalCollection(page, 'watchlists', { minimumRevision: 2 });
  expect(cleared.records).toEqual([]);

  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  await item.getByRole('button', { name: 'Restore to browser' }).click();
  await hosted.getByRole('button', { name: 'Restore reviewed evidence' }).click();
  const restored = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1, minimumRevision: 3 });
  const restoredWatchlist = requiredValue(restored.records[0], 'The restored watchlist fixture is missing.').value;
  expect(requiredValue(restoredWatchlist.results[0], 'The restored watchlist result is missing.').domain).toBe('alpha.invalid');

  await item.getByRole('button', { name: 'Delete hosted copy' }).click();
  await expect(hosted).toContainText('No watchlists are scheduled');
  expect(mock.watchlists()).toEqual([]);
  const retained = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1, minimumRevision: 3 });
  const retainedWatchlist = requiredValue(retained.records[0], 'The retained watchlist fixture is missing.').value;
  expect(requiredValue(retainedWatchlist.results[0], 'The retained watchlist result is missing.').domain).toBe('alpha.invalid');
});

test.describe('a hosted copy that changed after it was shown', () => {
  test.use({ allowExpectedScheduledMonitor409Noise: true });

  test('is not deleted until its new changes have been confirmed', async ({ page }) => {
    await seedLocalWatchlist(page);
    await mockCapability(page, 'supported');
    const scan = (previous: WatchlistEntry | null, day: number, registrarName: string) => appendWatchlistScan(previous, [{ domain: 'alpha.invalid', scanDepth: 'fast',
      availability: 'registered', registrationSource: 'rdap', registrarName, observedAt: `2026-07-0${day}T00:00:00.000Z`, mutationTypes: [] }],
      { checkedAt: `2026-07-0${day}T00:00:00.000Z`, mode: 'fast' }).entry;
    const first = scan(null, 1, 'First Registrar');
    const hostedCopy = (entry: WatchlistEntry) => hostedWatchlist(projectHostedWatchlistEntry(entry) as unknown as ReturnType<typeof localEntry>);
    const mock = await installManagementMock(page, [hostedCopy(first)]);
    const questions: string[] = [];
    page.on('dialog', dialog => { questions.push(dialog.message()); return dialog.accept(); });
    await page.goto('/monitor?view=watchlists');
    await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
    const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
    const remove = hosted.getByRole('button', { name: 'Delete hosted copy' });
    await expect(remove).toBeEnabled();

    // A scheduled check records a change while the earlier copy is still on screen.
    mock.setWatchlists([hostedCopy(scan(first, 2, 'Second Registrar'))]);
    const kept = mock.watchlists(), reads = mock.reads();
    await remove.click();
    await expect(hosted.getByRole('alert')).toContainText('Nothing was deleted');
    await expect.poll(mock.reads).toBe(reads + 1);
    expect(mock.watchlists()).toEqual(kept);
    expect(questions).toHaveLength(1);
    expect(questions[0]).not.toContain('Unreviewed changes');

    // The next confirmation counts the change, and accepting it deletes the copy.
    await expect(remove).toBeEnabled();
    await remove.click();
    await expect(hosted).toContainText('No watchlists are scheduled');
    expect(questions[1]).toContain('Unreviewed changes to 1 domain');
    expect(mock.watchlists()).toEqual([]);
    expect(mock.commands.map(command => command.action)).toEqual(['delete', 'delete']);
  });

  test('stays unchanged when the host moves to another version, and the page asks for a reload', async ({ page }) => {
    await seedLocalWatchlist(page);
    await mockCapability(page, 'supported');
    const mock = await installManagementMock(page, [hostedWatchlist()]);
    page.on('dialog', dialog => dialog.accept());
    await page.goto('/monitor?view=watchlists');
    await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
    const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
    const item = hosted.getByRole('article').filter({ hasText: 'Priority domains' });
    await expect(item).toBeVisible();

    mock.moveToOtherVersion('refuses');
    const kept = mock.watchlists(), reads = mock.reads();
    for (const [index, name] of ['Pause', 'Delete hosted copy'].entries()) {
      await item.getByRole('button', { name }).click();
      await expect.poll(mock.refusals).toBe(index + 1);
      await expect(hosted.getByRole('alert').filter({ hasText: 'Reload the page' })).toContainText('nothing was changed');
    }
    expect(mock.refusals()).toBe(2);
    expect(mock.commands).toEqual([]);
    expect(mock.watchlists()).toEqual(kept);
    expect(mock.reads()).toBe(reads);
  });
});

test.describe('a choice that a version mismatch interrupts', () => {
  // The mocked host refuses changes from another version, and a stale review, with a handled 409.
  test.use({ allowExpectedScheduledMonitor409Noise: true });

  const KEPT_KEY = 'whoisleuth:monitor-choice-key:v1';
  const offerIn = (hosted: Locator) => hosted.getByRole('region', { name: 'Keep your choice for after the reload', exact: true });
  const comparisonIn = (hosted: Locator) => hosted.getByRole('region', { name: 'Your earlier choice and the current lists', exact: true });

  async function openScheduledChecks(page: Page) {
    await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
    const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
    await expect(hosted.getByLabel('Saved watchlist')).toBeEnabled();
    return hosted;
  }

  async function chooseWatchlist(hosted: Locator, interval: string) {
    await hosted.getByLabel('Saved watchlist').selectOption('Priority domains');
    await hosted.getByLabel('Interval').selectOption(interval);
  }

  async function downloadNote(page: Page, hosted: Locator) {
    const [download] = await Promise.all([
      page.waitForEvent('download'), offerIn(hosted).getByRole('button', { name: 'Download comparison note', exact: true }).click(),
    ]);
    await expect(offerIn(hosted).getByRole('status')).toContainText('Reload the page');
    expect(download.suggestedFilename()).toMatch(/^whoisleuth-comparison-note-\d{4}-\d{2}-\d{2}\.json$/u);
    const path = await download.path(), kept = await page.evaluate(name => JSON.parse(sessionStorage.getItem(name) ?? 'null'), KEPT_KEY);
    // The file names no list, domain or hosted copy and keeps nothing that could be sent. The tab keeps only the random value.
    expect(await readFile(path, 'utf8')).not.toMatch(/Priority domains|\.invalid|hosted-watchlist|watchlist-content|fixture-copy|contentToken|expectedContent/u);
    expect(Object.keys(kept).sort()).toEqual(['expiresAt', 'key', 'workspace']);
    return path;
  }

  test('local refusal never turns an unsent choice into a possible hosted save', async ({ page }) => {
    const large = localEntry('first.example', ...Array.from({ length: 100 }, (_, index) => `item-${index}.example`));
    await seedLocalWatchlist(page, localEntry(), { Large: large });
    await mockCapability(page, 'supported');
    const mock = await installManagementMock(page);
    await page.goto('/monitor?view=watchlists');
    const hosted = await openScheduledChecks(page);
    await expect(hosted).toContainText('No watchlists are scheduled');
    const schedule = hosted.getByRole('button', { name: 'Schedule watchlist', exact: true });
    await chooseWatchlist(hosted, '24');
    mock.moveToOtherVersion('refuses');
    await schedule.click();
    await expect(offerIn(hosted)).toContainText('This page did not send it, or the host refused it.');

    await hosted.getByLabel('Saved watchlist').selectOption('Large');
    await schedule.click();
    await expect(hosted.getByRole('alert')).toContainText('limited to 100 domains');
    await expect(offerIn(hosted)).toContainText('“Large”, Daily. This page did not send it, or the host refused it.');
    const note = await downloadNote(page, hosted);
    expect(JSON.parse(await readFile(note, 'utf8')).delivery).toBe('not_accepted');
    expect(mock.refusals()).toBe(1);
    expect(mock.commands).toEqual([]);

    mock.moveToOtherVersion(null);
    await chooseWatchlist(hosted, '24');
    await schedule.click();
    await expect(hosted.getByRole('status').filter({ hasText: 'Scheduled "Priority domains"' })).toBeVisible();
    await expect(offerIn(hosted)).toHaveCount(0);
    expect(mock.commands.map(command => command.action)).toEqual(['create']);
  });

  /** At 320px the text needs the panel's whole inner width, and each button stays inside the panel and apart from the others. */
  async function expectPanelLayout(panel: Locator, buttonCount: number) {
    const layout = await panel.evaluate(element => {
      const style = getComputedStyle(element), box = element.getBoundingClientRect();
      const inner = { left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) };
      const boxes = (selector: string) => [...element.querySelectorAll(selector)].map(part => part.getBoundingClientRect()).filter(part => part.width > 0 && part.height > 0);
      const text = boxes(':scope > h3, :scope > p, section > h3, section > p, section > dl'), buttons = boxes('button');
      return {
        textCount: text.length, buttonCount: buttons.length, innerWidth: inner.right - inner.left, narrowestText: Math.min(...text.map(part => part.width)),
        overflow: Math.max(...[...text, ...buttons].map(part => Math.max(inner.left - part.left, part.right - inner.right))),
        closestButtons: Math.min(...buttons.flatMap((one, index) => buttons.slice(index + 1).map(other => Math.max(
          one.top - other.bottom, other.top - one.bottom, one.left - other.right, other.left - one.right)))),
      };
    });
    expect(layout.textCount).toBeGreaterThanOrEqual(3);
    expect(layout.buttonCount).toBe(buttonCount);
    expect(layout.innerWidth).toBeGreaterThan(200);
    expect(layout.narrowestText).toBeGreaterThanOrEqual(layout.innerWidth - 1);
    expect(layout.overflow).toBeLessThanOrEqual(1);
    if (buttonCount > 1) expect(layout.closestButtons).toBeGreaterThanOrEqual(8);
  }

  async function expectReadable(page: Page, panel: Locator, buttonCount: number, name: string) {
    for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
      await page.setViewportSize({ width, height: 900 });
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (width === 320) await expectPanelLayout(panel, buttonCount);
      if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: test.info().outputPath(`${name}-${theme}-${width}.png`) });
    }
  }

  test('is compared with the current lists after a reload, and is saved only by a new review', async ({ page }) => {
    await seedLocalWatchlist(page, localEntry('alpha.invalid', 'gamma.invalid'));
    await mockCapability(page, 'supported');
    const original = hostedWatchlist(localEntry('alpha.invalid', 'beta.invalid'));
    const mock = await installManagementMock(page, [original]);
    await page.goto('/monitor?view=watchlists');
    let hosted = await openScheduledChecks(page);
    const replace = () => hosted.locator('.schedule-form').getByRole('button', { name: 'Replace hosted snapshot', exact: true });
    const review = () => hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true });
    const confirm = () => review().getByRole('button', { name: 'Replace hosted snapshot', exact: true });
    await expect(hosted.getByRole('article')).toBeVisible();
    await chooseWatchlist(hosted, '168');
    await replace().click();
    await expect(offerIn(hosted)).toHaveCount(0);

    mock.moveToOtherVersion('refuses');
    await confirm().click();
    await expect(offerIn(hosted)).toContainText('replace the hosted copy of “Priority domains”, Weekly. This page did not send it, or the host refused it.');
    await expectReadable(page, offerIn(hosted), 1, 'choice-offer');
    const note = await downloadNote(page, hosted);

    // The hosted copy changes before the reload, which reads the lists once and sends nothing.
    const changed = { ...original, revision: 2, intervalHours: 12, domainCount: 3, entry: localEntry('alpha.invalid', 'beta.invalid', 'delta.invalid') };
    mock.setWatchlists([changed]);
    mock.moveToOtherVersion(null);
    const reads = mock.reads();
    await page.reload();
    hosted = await openScheduledChecks(page);
    await expect(hosted.getByRole('article')).toContainText('3 domains');
    await expect(hosted.getByLabel('Saved watchlist')).toHaveValue('');
    await expect(comparisonIn(hosted)).toHaveCount(0);
    await hosted.getByLabel('Comparison note').setInputFiles(note);
    const comparison = comparisonIn(hosted);
    await expect(comparison).toContainText('That page did not send this choice, or the host refused it.');
    await expect(comparison).toContainText('“Priority domains” has the same domains, save time and latest check time.');
    await expect(comparison).toContainText('It has different domains now.');
    await expect(comparison).toContainText('You chose Weekly instead of Daily. The hosted copy now uses Every 12 hours.');
    // Remove file, Review with the current lists, and Discard.
    await expectReadable(page, hosted.locator('details').filter({ has: page.getByRole('region', { name: 'Your earlier choice and the current lists', exact: true }) }), 3, 'choice-comparison');
    expect(mock.commands).toEqual([]);
    expect(mock.reads()).toBe(reads + 1);

    // The note opens the ordinary review of the current lists. A later change still refuses that review.
    await comparison.getByRole('button', { name: 'Review with the current lists', exact: true }).click();
    await expect(review().getByRole('heading', { level: 3 })).toBeFocused();
    await expect(review()).toContainText('1 added · 2 removed · 1 retained.');
    await expect(review()).toContainText('Every 12 hours → Weekly');
    expect(mock.commands).toEqual([]);
    mock.setWatchlists([{ ...changed, revision: 3 }]);
    await confirm().click();
    await expect(review().getByRole('alert').filter({ hasText: 'No replacement was saved' })).toBeVisible();
    await expect(confirm()).toHaveCount(0);
    expect(mock.watchlists()[0]?.revision).toBe(3);

    // The refusal loaded the current copy. Reviewing again keeps the chosen interval, and nothing else from the refused review.
    await review().getByRole('button', { name: 'Review again', exact: true }).click();
    await expect(review().getByRole('alert')).toHaveCount(0);
    await expect(review()).toContainText('Every 12 hours → Weekly');
    expect(mock.commands).toHaveLength(1);
    await confirm().click();
    await expect(hosted.getByRole('status').filter({ hasText: 'Updated the hosted snapshot for "Priority domains".' })).toBeVisible();
    expect(mock.commands).toHaveLength(2);
    expect(mock.commands[1]?.expectedContent).toBe(hostedContentToken({ ...changed, revision: 3 }));
    expect(mock.watchlists()[0]).toMatchObject({ revision: 4, intervalHours: 168 });
    expect(mock.watchlists()[0]?.entry.results.map(record => record.domain)).toEqual(['alpha.invalid', 'gamma.invalid']);
    // The saved choice no longer needs its note, here or after another reload.
    await expect(comparison).toHaveCount(0);
    await expect(hosted.getByLabel('Comparison note')).toHaveCount(0);
    await page.reload();
    hosted = await openScheduledChecks(page);
    await expect(hosted.getByText('Compare a choice from before a reload', { exact: true })).toHaveCount(0);
    expect(mock.commands).toHaveLength(2);
  });

  test('says when an unconfirmed schedule may already be saved, and forgets a discarded or expired note', async ({ page }) => {
    await seedLocalWatchlist(page);
    await mockCapability(page, 'supported');
    const mock = await installManagementMock(page);
    await page.goto('/monitor?view=watchlists');
    let hosted = await openScheduledChecks(page);
    await expect(hosted.getByText('No watchlists are scheduled.')).toBeVisible();
    await chooseWatchlist(hosted, '6');
    mock.moveToOtherVersion('saves');
    await hosted.getByRole('button', { name: 'Schedule watchlist', exact: true }).click();
    await expect(hosted.getByRole('alert')).toContainText('it is not known whether the change was saved');
    await expect(offerIn(hosted)).toContainText('schedule “Priority domains”, Every 6 hours. It was sent without a confirmed result, so it may have been saved.');
    // An edit after that is a new selection. It is never described as the change that was sent.
    await hosted.getByLabel('Interval').selectOption('168');
    await expect(offerIn(hosted)).not.toContainText('It was sent');
    await expect(offerIn(hosted)).toContainText('Weekly. This is your current selection, not a record of what was sent. An earlier change for this watchlist has no confirmed result and may have been saved.');
    await hosted.getByLabel('Interval').selectOption('6');
    await expect(offerIn(hosted)).toContainText('Every 6 hours. It was sent without a confirmed result');

    // A later list without the change does not settle that, and neither does a refusal of the next attempt.
    const saved = mock.watchlists();
    mock.setWatchlists([]);
    mock.moveToOtherVersion(null);
    await hosted.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(offerIn(hosted)).toHaveCount(0);
    await expect(hosted.getByRole('alert')).toHaveCount(0);
    mock.moveToOtherVersion('refuses');
    await hosted.getByRole('button', { name: 'Schedule watchlist', exact: true }).click();
    await expect(offerIn(hosted)).toContainText('so it may have been saved');
    const note = await downloadNote(page, hosted);

    mock.setWatchlists(saved);
    mock.moveToOtherVersion(null);
    await page.reload();
    hosted = await openScheduledChecks(page);
    const file = hosted.getByLabel('Comparison note');
    await file.setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from((await readFile(note, 'utf8')).replace('"delivery": "unknown"', '"delivery": "not_accepted"')) });
    await expect(hosted.getByRole('alert')).toContainText('This comparison note was changed');
    await expect(comparisonIn(hosted)).toHaveCount(0);
    await file.setInputFiles(note);
    await expect(comparisonIn(hosted)).toContainText('A copy with this name is listed now.');
    await expect(comparisonIn(hosted)).toContainText('The hosted copy now has the domains and interval you chose, so it may already be saved.');
    await expect(hosted.getByRole('alert')).toHaveCount(0);

    await hosted.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(comparisonIn(hosted)).toHaveCount(0);
    await expect(file).toHaveCount(0);
    await expect(hosted.getByText('Compare a choice from before a reload', { exact: true })).toBeFocused();
    await expect(hosted.getByRole('status').filter({ hasText: 'Discarded.' })).toBeVisible();
    const kept = () => page.evaluate(name => sessionStorage.getItem(name), KEPT_KEY);
    expect(await kept()).toBeNull();

    // Pausing is refused too, but a selected list without a new interval is no choice to keep.
    await hosted.getByLabel('Saved watchlist').selectOption('Priority domains');
    await expect(hosted.getByLabel('Interval')).toHaveValue('6');
    mock.moveToOtherVersion('refuses');
    await hosted.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(hosted.getByRole('alert')).toContainText('nothing was changed');
    await expect(offerIn(hosted)).toHaveCount(0);
    await hosted.getByLabel('Interval').selectOption('12');
    await expect(offerIn(hosted)).toContainText('replace the hosted copy of “Priority domains”, Every 12 hours. This page did not send it, or the host refused it.');
    await hosted.locator('.schedule-form').getByRole('button', { name: 'Replace hosted snapshot', exact: true }).click();
    await hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true }).getByRole('button', { name: 'Replace hosted snapshot', exact: true }).click();
    await downloadNote(page, hosted);
    // A note that is not used in time is refused at the next visit, and its key is removed then.
    await page.evaluate(name => sessionStorage.setItem(name, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(name)!), expiresAt: Date.now() - 1 })), KEPT_KEY);
    mock.moveToOtherVersion(null);
    await page.reload();
    hosted = await openScheduledChecks(page);
    await expect(hosted.getByRole('status').filter({ hasText: 'has expired' })).toBeVisible();
    await expect(file).toHaveCount(0);
    expect(await kept()).toBeNull();
    expect(mock.commands).toHaveLength(1);
  });
});

test('hosted controls stay usable without horizontal overflow on a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  await installManagementMock(page, [hostedWatchlist()]);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();

  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  await expect(hosted.getByRole('button', { name: 'Restore to browser' })).toBeVisible();
  await expect(hosted.getByRole('button', { name: 'Delete hosted copy' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('announces plural count-only corrections and whether canonical recovery is persisted', async ({ page }) => {
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  await installManagementMock(page, [], null, null, RECOVERY_FIXTURE);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();

  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const recovery = hosted.getByRole('status').filter({ hasText: '5 hosted-monitoring recovery corrections' });
  await expect(recovery).toContainText('1 invalid watchlist');
  await expect(recovery).toContainText('1 duplicate identifier');
  await expect(recovery).toContainText('1 duplicate name');
  await expect(recovery).toContainText('1 invalid active run');
  await expect(recovery).toContainText('1 released malformed lease');
  await expect(recovery).toContainText('These corrections remain view-only until the next successful hosted change');
  await expect(recovery).toContainText('No malformed values were included in this status or displayed');
  await expect(recovery).not.toContainText('private-target.invalid');

  await hosted.getByLabel('Saved watchlist').selectOption('Priority domains');
  await hosted.getByRole('button', { name: 'Schedule watchlist' }).click();
  await expect(recovery).toContainText('These corrections were saved with the successful hosted change');
  await expect(hosted.getByRole('status').filter({ hasText: 'Scheduled "Priority domains"' })).toBeVisible();
});

test('announces a singular count-only recovery correction', async ({ page }) => {
  await mockCapability(page, 'supported');
  await installManagementMock(page, [], null, null, {
    version: 1,
    recoveredItems: 1,
    categories: {
      invalidWatchlists: 0,
      duplicateIdentifiers: 0,
      duplicateNames: 0,
      truncatedInputs: 0,
      normalisedWatchlists: 0,
      invalidActiveRuns: 0,
      releasedMalformedLeases: 1,
      resetInconsistentStatuses: 0,
    },
  });
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();

  const recovery = page.getByRole('region', { name: 'Scheduled watchlists' })
    .getByRole('status')
    .filter({ hasText: '1 hosted-monitoring recovery correction was applied' });
  await expect(recovery).toContainText('1 released malformed lease');
  await expect(recovery).toContainText('This correction remains view-only until the next successful hosted change');
});

test('serializes hosted refresh and mutation controls while a command is pending', async ({ page }) => {
  let releaseMutation = () => {};
  const mutationGate = new Promise<void>((resolve) => { releaseMutation = resolve; });
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  const mock = await installManagementMock(page, [hostedWatchlist()], mutationGate);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();

  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const item = hosted.getByRole('article').filter({ hasText: 'Priority domains' });
  await item.getByRole('button', { name: 'Pause' }).click();
  await expect(item.getByRole('button', { name: 'Pause' })).toBeDisabled();
  await expect(item.getByRole('button', { name: 'Replace from browser' })).toBeDisabled();
  await expect(item.getByRole('button', { name: 'Restore to browser' })).toBeDisabled();
  await expect(item.getByRole('button', { name: 'Delete hosted copy' })).toBeDisabled();
  await expect(hosted.getByRole('button', { name: 'Schedule watchlist' })).toBeDisabled();
  expect(mock.commands).toHaveLength(1);

  releaseMutation();
  await expect(item).toContainText('Paused');
  await expect(item.getByRole('button', { name: 'Resume' })).toBeEnabled();
  expect(mock.commands).toHaveLength(1);
});

test('announces a hosted restore only after browser-local persistence succeeds', async ({ page }) => {
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  await installManagementMock(page, [hostedWatchlist()]);
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();

  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const restore = hosted.getByRole('button', { name: 'Restore to browser' });
  await expect(restore).toBeVisible();
  await restore.click();
  await holdBrowserLocalReads(page, 2_000, '.restore-preview .primary');
  await expect(restore).toBeDisabled();
  await expect(hosted.getByRole('status')).toHaveCount(0);
  await expect(hosted.getByRole('status')).toContainText('Restored evidence', { timeout: 8_000 });
  await expect(restore).toBeEnabled();

  await page.getByRole('button', { name: 'Local lists', exact: true }).click();
  await deleteWatchlist(page, 'Priority domains');
  await expect(savedWatchlist(page, 'Priority domains')).toHaveCount(0);
  await failBrowserLocalManifestWrites(page, 'watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  await restore.click();
  await hosted.getByRole('button', { name: 'Restore reviewed evidence' }).click();
  await expect(hosted.getByRole('alert')).toContainText(/storage|write|quota/iu);
  await expect(hosted.getByRole('status')).toHaveCount(0);
});

test('hosted restore consent, reloaded membership and the next Bulk queue agree', async ({page})=>{
  const contexts=[{brandProfileId:'brand-retained',priority:'p2',reason:'Keep this context',changedAt:NOW,reviewDueAt:null}];
  const value=currentBrowserLocalDocument('watchlists',{watchlists:{'Priority domains':{...localEntry('a.example'),results:[...localEntry('a.example').results,...localEntry('b.example').results],domainMetadata:[{domain:'a.example',contexts,candidate:null},{domain:'candidate.example',contexts:[],candidate:null}]},Other:localEntry('other.example')}});
  await page.addInitScript(({key,value})=>localStorage.setItem(key,JSON.stringify(value)),{key:WATCHLIST_KEY,value});
  await mockCapability(page,'supported'); await installManagementMock(page,[hostedWatchlist(localEntry('c.example'),{name:'PRIORITY DOMAINS'})]);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted=page.getByRole('region',{name:'Scheduled watchlists'});
  await hosted.getByRole('button',{name:'Restore to browser'}).click();
  const preview=hosted.getByRole('region',{name:'Review hosted restore: Priority domains'});
  await expect(preview.getByRole('heading')).toBeFocused();
  await expect(preview).toContainText('3 retained · 1 added · 0 removed');
  await expect(preview).toContainText('The next Bulk queue contains 4 of 2000 permitted domains');
  await preview.getByText('Retained domains (3)',{exact:true}).click();
  for(const domain of ['a.example','b.example','candidate.example'])await expect(preview.getByText(domain,{exact:true})).toBeVisible();
  for(const width of [320,390,1280]) for(const theme of ['light','dark'] as const){
    await page.setViewportSize({width,height:844}); await useTheme(page,theme); await expectNoHorizontalOverflow(page);
    if(captureVisualEvidenceEnabled()){await preview.evaluate(element=>window.scrollTo({top:window.scrollY+element.getBoundingClientRect().top-90,behavior:'instant'}));await page.screenshot({path:test.info().outputPath(`hosted-restore-${theme}-${width}.png`)});}
  }
  await preview.getByRole('button',{name:'Restore reviewed evidence'}).click();
  await expect(hosted.getByRole('status')).toContainText('4 active domains');
  await expect(hosted.getByRole('button',{name:'Restore to browser'})).toBeFocused();
  const saved=(await readBrowserLocalCollection(page,'watchlists')).records;
  const retained=saved.find(row=>row.id==='Priority domains')!.value;
  expect(retained.domainMetadata.find(row=>row.domain==='a.example')!.contexts).toEqual(contexts);
  expect(retained.domainMetadata.map(row=>row.domain).sort()).toEqual(['a.example','b.example','c.example','candidate.example']);
  expect(saved.find(row=>row.id==='Other')!.value.results[0]!.domain).toBe('other.example');
  await page.reload();
  const row=savedWatchlist(page,'Priority domains');
  await expect(row).toContainText(/4\s*domains/u);
  await row.getByRole('button',{name:'Rescan in Bulk'}).click();
  await expect(page).toHaveURL(/\/bulk\?source=watchlist&handoff=/);
  await expect(page.getByLabel('Domains',{exact:true})).toHaveValue(retained.domainMetadata.map(row=>row.domain).join('\n'));
});

test('older overflow watchlists remain reviewable and exportable without blocking healthy records or enabling scans',async({page})=>{
  const bytes=await readFile('test/fixtures/workspace-lifecycle/watchlist-v5-membership-overflow.json','utf8');
  const original=JSON.parse(bytes);
  await mockCapability(page,'disabled');
  await page.goto('/monitor?view=watchlists');
  await migrateLegacyBrowserData(page,{[WATCHLIST_KEY]:bytes});
  await convertWorkspace(page);
  const affected=savedWatchlist(page,'Retained');
  await expect(affected).toContainText('Paused: recovery required');
  await expect(affected.getByRole('button',{name:'Rescan in Bulk'})).toBeDisabled();
  const healthy=savedWatchlist(page,'Unaffected');
  await expect(healthy.getByRole('button',{name:'Rescan in Bulk'})).toBeEnabled();
  await affected.getByRole('button',{name:'History',exact:true}).click();
  const recovery=page.getByRole('region',{name:'Watchlist membership recovery'});
  await expect(recovery).toContainText('2000 membership records · 1 current observation · 0 active scan targets');
  const download=page.waitForEvent('download');
  await recovery.getByRole('button',{name:'Export preserved watchlists'}).click();
  const path=await(await download).path(); expect(path).not.toBeNull();
  const exported=JSON.parse(await readFile(path!,'utf8'));
  expect(exported.version).toBe(WATCHLIST_EXCHANGE_VERSION);
  const preserved=normalizeWatchlistStore(exported).watchlists.Retained!;
  expect(preserved.domainMetadata).toEqual(original.watchlists.Retained.domainMetadata);
  expect(preserved.results).toEqual(original.watchlists.Retained.results);
  expect(preserved.membershipRecovery).toBe('legacy_overflow');
  await page.reload(); await expect(affected).toContainText('Paused: recovery required');
  await affected.getByRole('button',{name:'History',exact:true}).click();
  for(const width of [320,1280])for(const theme of ['light','dark'] as const){
    await page.setViewportSize({width,height:844});await useTheme(page,theme);await expectNoHorizontalOverflow(page);
    if(captureVisualEvidenceEnabled()){await recovery.scrollIntoViewIfNeeded();await page.screenshot({path:test.info().outputPath(`watchlist-recovery-${theme}-${width}.png`)});}
  }
  await healthy.getByRole('button',{name:'Rescan in Bulk'}).click();
  await expect(page.getByLabel('Domains',{exact:true})).toHaveValue('unaffected.example');
});

test('disables every mutation while a hosted refresh is pending', async ({ page }) => {
  let releaseRefresh = () => {};
  let markRefreshStarted = () => {};
  const refreshWait = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  const refreshStarted = new Promise<void>((resolve) => { markRefreshStarted = resolve; });
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  const mock = await installManagementMock(page, [hostedWatchlist()], null, {
    wait: refreshWait,
    started: markRefreshStarted,
  });
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();

  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const item = hosted.getByRole('article').filter({ hasText: 'Priority domains' });
  await expect(item).toBeVisible();
  await hosted.getByRole('button', { name: 'Refresh' }).click();
  await refreshStarted;
  await expect(hosted.getByRole('button', { name: 'Refreshing…' })).toBeDisabled();
  await expect(hosted.getByLabel('Saved watchlist')).toBeDisabled();
  await expect(item.getByRole('button', { name: 'Pause' })).toBeDisabled();
  await expect(item.getByRole('button', { name: 'Replace from browser' })).toBeDisabled();
  await expect(item.getByRole('button', { name: 'Restore to browser' })).toBeDisabled();
  await expect(item.getByRole('button', { name: 'Delete hosted copy' })).toBeDisabled();
  expect(mock.commands).toEqual([]);

  releaseRefresh();
  await expect(hosted.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  await item.getByRole('button', { name: 'Pause' }).click();
  await expect(item).toContainText('Paused');
  expect(mock.commands).toHaveLength(1);
});

test.describe('hosted replacement review', () => {
  // The stale-precondition step receives a handled 409 from the mocked endpoint.
  test.use({ allowExpectedScheduledMonitor409Noise: true });

test('replacing a hosted watchlist previews exact membership, cadence, history and active work before sending anything', async ({ page }, testInfo) => {
  await seedLocalWatchlist(page, localEntry('alpha.invalid', 'gamma.invalid'), { 'Reserve domains': localEntry('delta.invalid') });
  await mockCapability(page, 'supported');
  const hostedEntry = localEntry('alpha.invalid', 'beta.invalid');
  hostedEntry.history = [{ checkedAt: '2026-07-16T06:00:00.000Z', mode: 'scheduled', resultCount: 2, conclusiveCount: 2, changeCount: 0, omittedChanges: 0, changes: [] }];
  const initial = hostedWatchlist(hostedEntry, { progress: { completed: 1, total: 2 }, status: 'running' });
  const reserve = hostedWatchlist(localEntry('delta.invalid'), { id: 'hosted-watchlist02', name: 'Reserve domains' });
  const mock = await installManagementMock(page, [initial, reserve]);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const item = hosted.getByRole('article').filter({ hasText: 'Priority domains' });
  const replace = item.getByRole('button', { name: 'Replace from browser' });
  const review = hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true });
  const confirm = review.getByRole('button', { name: 'Replace hosted snapshot', exact: true });

  await replace.focus();
  await replace.press('Enter');
  await expect(review.getByRole('heading', { level: 3 })).toBeFocused();
  await expect(review).toContainText('Nothing is sent until you choose it.');
  await expect(review).toContainText('1 added · 1 removed · 1 retained. The hosted watchlist will monitor 2 domains.');
  for (const [label, domain] of [['Added domains (1)', 'gamma.invalid'], ['Removed domains (1)', 'beta.invalid'], ['Retained domains (1)', 'alpha.invalid']] as const) {
    const group = review.locator('details').filter({ has: page.getByText(label, { exact: true }) });
    await group.locator(':scope > summary').click();
    await expect(group.getByRole('listitem')).toHaveText([domain]);
  }
  const effect = (term: string) => review.locator('dl > div').filter({ has: page.getByText(term, { exact: true }) }).locator('dd');
  await expect(effect('Interval')).toHaveText('Daily (unchanged)');
  await expect(effect('Hosted history')).toContainText('1 saved hosted check');
  // The write's own normalisation records the saved watchlist's results as one replacement event.
  await expect(effect('Hosted history')).toContainText('replaced by 1 from this browser');
  await expect(effect('Active work')).toContainText('The hosted scan in progress (1 of 2 checked) stops, and its partial results are discarded.');
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await review.screenshot({ path: testInfo.outputPath(`hosted-replacement-${theme}-${width}.png`) });
  }

  // Cancel sends nothing and returns focus to the opener.
  await review.getByRole('button', { name: 'Cancel replacement', exact: true }).press('Enter');
  await expect(review).toHaveCount(0);
  await expect(replace).toBeFocused();
  expect(mock.commands).toEqual([]);

  // A scheduler write after review, without a revision change, is caught by the hosted precondition.
  // The follow-up refresh and the first renewed attempt receive malformed snapshots.
  await replace.click();
  mock.setWatchlists([{ ...initial, lastRunAt: NOW, entry: { ...hostedEntry, history: [...hostedEntry.history, { ...hostedEntry.history[0], checkedAt: NOW }] } }, reserve]);
  mock.failNextReads(2);
  const readsBeforeConflict = mock.reads();
  await confirm.focus();
  await confirm.press('Enter');
  // The refused review is retired at once and keeps the server's refusal, even though the refresh failed.
  const refusal = review.getByRole('alert').filter({ hasText: 'Preview the replacement again; nothing was changed.' });
  await expect(refusal).toContainText('No replacement was saved, and this review can’t be sent again.');
  await expect(review.getByRole('heading', { level: 3 })).toBeFocused();
  await expect.poll(mock.reads).toBe(readsBeforeConflict + 1);
  await expect(hosted.getByRole('alert')).toHaveCount(2);
  await expect(confirm).toHaveCount(0);
  const again = review.getByRole('button', { name: 'Review again', exact: true });
  await expect(again).toBeEnabled();
  expect(mock.commands).toHaveLength(1);
  expect(mock.watchlists()[0]?.revision).toBe(1);

  // Cancelling and reopening from the cached snapshot, from either entry point, keeps that review retired.
  const formReplace = hosted.locator('.schedule-form').getByRole('button', { name: 'Replace hosted snapshot', exact: true });
  await review.getByRole('button', { name: 'Cancel replacement', exact: true }).press('Enter');
  await expect(review).toHaveCount(0);
  await hosted.getByLabel('Saved watchlist').selectOption('Priority domains');
  await formReplace.press('Enter');
  await expect(refusal).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await review.getByRole('button', { name: 'Cancel replacement', exact: true }).press('Enter');
  await expect(formReplace).toBeFocused();
  await hosted.getByLabel('Saved watchlist').selectOption('');
  await replace.press('Enter');
  await expect(review.getByRole('heading', { level: 3 })).toBeFocused();
  await expect(refusal).toBeVisible();
  await expect(confirm).toHaveCount(0);
  expect(mock.commands).toHaveLength(1);
  expect(mock.reads()).toBe(readsBeforeConflict + 1);

  // Another row from the same stale snapshot also needs a refresh, without borrowing the refusal.
  await review.getByRole('button', { name: 'Cancel replacement', exact: true }).press('Enter');
  const reserveReplace = hosted.getByRole('article').filter({ hasText: 'Reserve domains' }).getByRole('button', { name: 'Replace from browser' });
  const reserveReview = hosted.getByRole('region', { name: 'Review hosted replacement: Reserve domains', exact: true });
  await reserveReplace.press('Enter');
  await expect(reserveReview.getByRole('heading', { level: 3 })).toBeFocused();
  await expect(reserveReview.getByRole('alert')).toContainText('This review was not sent. Choose Review again to refresh hosted monitoring');
  await expect(reserveReview).not.toContainText('Preview the replacement again; nothing was changed.');
  await expect(reserveReview.getByRole('button', { name: 'Replace hosted snapshot', exact: true })).toHaveCount(0);
  await reserveReview.getByRole('button', { name: 'Cancel replacement', exact: true }).press('Enter');
  await expect(reserveReplace).toBeFocused();
  // The refused watchlist still carries the exact refusal.
  await replace.press('Enter');
  await expect(refusal).toBeVisible();
  await expect(confirm).toHaveCount(0);
  expect(mock.commands).toHaveLength(1);
  expect(mock.reads()).toBe(readsBeforeConflict + 1);

  // Without a hosted snapshot received after the refusal, the review stays refused and sends nothing.
  await again.focus();
  await again.press('Enter');
  await expect.poll(mock.reads).toBe(readsBeforeConflict + 2);
  await expect(again).toBeFocused();
  await expect(refusal).toBeVisible();
  await expect(confirm).toHaveCount(0);
  expect(mock.commands).toHaveLength(1);

  // A successful refresh followed by a fresh review is what can be sent.
  await expect(again).toBeEnabled();
  await again.press('Enter');
  await expect.poll(mock.reads).toBe(readsBeforeConflict + 3);
  await expect(review.getByRole('heading', { level: 3 })).toBeFocused();
  await expect(refusal).toHaveCount(0);
  await expect(confirm).toBeVisible();
  await expect(effect('Hosted history')).toContainText('2 saved hosted checks');
  expect(mock.commands).toHaveLength(1);
  await confirm.click();
  await expect(review).toHaveCount(0);
  const sent = mock.commands.at(-1);
  expect(sent?.expectedContent).toMatch(/^fixture-copy\//u);
  expect(sent?.expectedContent).not.toBe(mock.commands[0]?.expectedContent);
  expect((sent?.entry as ReturnType<typeof localEntry>).results.map(record => record.domain)).toEqual(['alpha.invalid', 'gamma.invalid']);
  expect(Object.hasOwn(sent ?? {}, 'intervalHours')).toBe(false);
  await expect(hosted.getByRole('status').filter({ hasText: 'Updated the hosted snapshot for "Priority domains".' })).toBeVisible();

  // Changing the interval after reviewing a scheduled replacement requires a fresh review.
  await hosted.getByLabel('Saved watchlist').selectOption('Priority domains');
  await hosted.getByLabel('Interval').selectOption('12');
  await hosted.locator('.schedule-form').getByRole('button', { name: 'Replace hosted snapshot', exact: true }).click();
  await expect(effect('Interval')).toHaveText('Daily → Every 12 hours');
  await hosted.getByLabel('Interval').selectOption('6');
  await expect(review.getByRole('alert')).toContainText('Review the replacement again before saving.');
  await expect(confirm).toHaveCount(0);
  const sentCount = mock.commands.length;
  await review.getByRole('button', { name: 'Cancel replacement', exact: true }).click();
  expect(mock.commands).toHaveLength(sentCount);
});

test('a refused replacement keeps the chosen interval for the next review, until the analyst edits it', async ({ page }) => {
  await seedLocalWatchlist(page, localEntry('alpha.invalid', 'gamma.invalid'), { 'Reserve domains': localEntry('delta.invalid') });
  await mockCapability(page, 'supported');
  const original = hostedWatchlist(localEntry('alpha.invalid', 'beta.invalid'));
  const mock = await installManagementMock(page, [original]);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const review = hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true });
  const confirm = review.getByRole('button', { name: 'Replace hosted snapshot', exact: true });
  const again = review.getByRole('button', { name: 'Review again', exact: true });
  const interval = review.locator('dl > div').filter({ has: page.getByText('Interval', { exact: true }) }).locator('dd');
  const list = hosted.getByLabel('Saved watchlist'), choice = hosted.getByLabel('Interval');
  await list.selectOption('Priority domains');
  await choice.selectOption('168');
  await hosted.locator('.schedule-form').getByRole('button', { name: 'Replace hosted snapshot', exact: true }).click();
  await expect(interval).toHaveText('Daily → Weekly');

  // The hosted copy changes its interval before the save. The next review compares the same request with it.
  mock.setWatchlists([{ ...original, revision: 2, intervalHours: 12 }]);
  await confirm.click();
  await expect(review.getByRole('alert').filter({ hasText: 'No replacement was saved' })).toBeVisible();
  await again.click();
  await expect(interval).toHaveText('Every 12 hours → Weekly');
  await expect(choice).toHaveValue('168');

  // Another list in the form does not change what this review asks for, even after a second refusal.
  await list.selectOption('Reserve domains');
  mock.setWatchlists([{ ...original, revision: 3, intervalHours: 12 }]);
  await confirm.click();
  await again.click();
  await expect(interval).toHaveText('Every 12 hours → Weekly');
  expect(mock.commands).toHaveLength(2);

  // Going back shows the hosted interval in the form. Only a new choice there replaces the one under review.
  await list.selectOption('Priority domains');
  await expect(choice).toHaveValue('12');
  await expect(confirm).toBeEnabled();
  await choice.selectOption('6');
  await expect(confirm).toHaveCount(0);
  await again.click();
  await expect(interval).toHaveText('Every 12 hours → Every 6 hours');
  await confirm.click();
  await expect(review).toHaveCount(0);
  expect(mock.commands.map(command => command.intervalHours)).toEqual([168, 168, 6]);
  expect(new Set(mock.commands.map(command => command.expectedContent)).size).toBe(3);
  expect(mock.commands[2]?.expectedContent).toBe(hostedContentToken({ ...original, revision: 3, intervalHours: 12 }));
  expect(mock.watchlists()[0]).toMatchObject({ revision: 4, intervalHours: 6 });
  await expect(choice).toHaveValue('6');
});

test('a host that sends no content token still protects the reviewed copy', async ({ page }) => {
  await seedLocalWatchlist(page, localEntry('alpha.invalid', 'gamma.invalid'));
  await mockCapability(page, 'supported');
  const original = hostedWatchlist(localEntry('alpha.invalid', 'beta.invalid'));
  const mock = await installManagementMock(page, [original]);
  mock.withoutTokens();
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const item = hosted.getByRole('article').filter({ hasText: 'Priority domains' });
  const review = hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true });
  const confirm = review.getByRole('button', { name: 'Replace hosted snapshot', exact: true });
  await item.getByRole('button', { name: 'Replace from browser' }).click();

  // The copy changes after the review, so nothing is replaced until the current one is reviewed.
  mock.setWatchlists([{ ...original, revision: 2, intervalHours: 12 }]);
  await confirm.click();
  await expect(review.getByRole('alert').filter({ hasText: 'No replacement was saved' })).toBeVisible();
  expect(mock.watchlists()[0]?.revision).toBe(2);
  await review.getByRole('button', { name: 'Review again', exact: true }).click();
  await confirm.click();
  await expect(review).toHaveCount(0);
  expect(mock.watchlists()[0]?.entry.results.map(record => record.domain)).toEqual(['alpha.invalid', 'gamma.invalid']);
  await item.getByRole('button', { name: 'Delete hosted copy' }).click();
  await expect(hosted).toContainText('No watchlists are scheduled');
  expect(mock.watchlists()).toEqual([]);
  expect(mock.commands.map(command => command.action)).toEqual(['update', 'update', 'delete']);
});

test('a hosted replacement keeps a definite refusal separate from an inconsistent reply until saved', async ({ page }) => {
  await seedLocalWatchlist(page, localEntry('alpha.invalid', 'gamma.invalid'));
  await mockCapability(page, 'supported');
  const mock = await installManagementMock(page, [hostedWatchlist(localEntry('alpha.invalid', 'beta.invalid'))]);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  await hosted.getByRole('article').filter({ hasText: 'Priority domains' }).getByRole('button', { name: 'Replace from browser' }).click();
  const review = hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true });
  const confirm = review.getByRole('button', { name: 'Replace hosted snapshot', exact: true });
  const unconfirmed = review.getByRole('alert').filter({ hasText: 'no saved replacement was confirmed' });
  const reads = mock.reads(), sent: unknown[] = [];
  const answer = (errorCode: string, error: string) => page.route('**/api/scheduled-monitor', async route => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ errorCode, error }) });
  }, { times: 1 });

  await answer('SCHEDULED_MONITOR_CAPACITY_EXCEEDED', 'No scheduling capacity remains.');
  await confirm.click();
  await expect(hosted.getByRole('alert').filter({ hasText: 'No scheduling capacity remains.' })).toBeVisible();
  await expect(unconfirmed).toHaveCount(0);

  // The host uses 404 for this code. A conflicting reply cannot prove that a write was refused.
  await answer('SCHEDULED_MONITOR_NOT_FOUND', 'Nothing was changed.');
  await confirm.press('Enter');
  await expect(unconfirmed).toBeVisible();
  await expect(hosted).not.toContainText('Nothing was changed.');
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(mock.commands).toEqual([]);
  expect(mock.reads()).toBe(reads);

  // Even a successful update for this list cannot confirm the previous members as the submitted ones.
  const previous = requiredValue(mock.watchlists()[0], 'Expected the original hosted copy.');
  await page.route('**/api/scheduled-monitor', async route => {
    sent.push(route.request().postDataJSON());
    const stale = managementResponse([{ ...previous, revision: previous.revision + 1 }], 'updated', previous.id);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stale) });
  }, { times: 1 });
  await confirm.click();
  await expect(hosted.getByRole('alert').filter({ hasText: 'without confirming this change' })).toBeVisible();
  await expect(unconfirmed).toBeVisible();
  expect(sent).toHaveLength(3);
  expect(sent[2]).toEqual(sent[0]);
  expect(mock.commands).toEqual([]);
  expect(mock.reads()).toBe(reads);

  await confirm.click();
  await expect(hosted.getByRole('status').filter({ hasText: 'Updated the hosted snapshot' })).toBeVisible();
  await expect(review).toHaveCount(0);
  expect(mock.commands).toEqual([unwrapScheduledMonitorCommand(sent[0])]);
  expect(mock.watchlists()[0]?.entry.results.map(record => record.domain)).toEqual(['alpha.invalid', 'gamma.invalid']);
});

test('a replacement answered in another version stays unconfirmed, while a refused one is known to be unsaved', async ({ page }) => {
  await seedLocalWatchlist(page, localEntry('alpha.invalid', 'gamma.invalid'));
  await mockCapability(page, 'supported');
  const mock = await installManagementMock(page, [hostedWatchlist(localEntry('alpha.invalid', 'beta.invalid'))]);
  const domains = () => mock.watchlists()[0]?.entry.results.map(record => record.domain);
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const review = hosted.getByRole('region', { name: 'Review hosted replacement: Priority domains', exact: true });
  const confirm = review.getByRole('button', { name: 'Replace hosted snapshot', exact: true });
  const reload = hosted.getByRole('alert').filter({ hasText: 'Reload the page' });
  const unsaved = hosted.getByRole('alert').filter({ hasText: /nothing was changed/iu });
  const unconfirmed = review.getByRole('alert').filter({ hasText: 'no saved replacement was confirmed' });
  await hosted.getByRole('article').filter({ hasText: 'Priority domains' }).getByRole('button', { name: 'Replace from browser' }).click();
  const reads = mock.reads();

  mock.moveToOtherVersion('refuses');
  await confirm.click();
  await expect(reload).toBeVisible();
  await expect(unsaved).toBeVisible();
  await expect(unconfirmed).toHaveCount(0);
  expect(mock.refusals()).toBe(1);
  expect(mock.commands).toEqual([]);
  expect(domains()).toEqual(['alpha.invalid', 'beta.invalid']);

  // This host saves the replacement, but its reply is in a version that the page cannot read.
  mock.moveToOtherVersion('saves');
  await confirm.click();
  await expect(unconfirmed).toBeVisible();
  await expect(reload).toBeVisible();
  await expect(unsaved).toHaveCount(0);
  expect(mock.commands).toHaveLength(1);
  expect(domains()).toEqual(['alpha.invalid', 'gamma.invalid']);
  expect(mock.reads()).toBe(reads);

  // Only the reader sends it again, and the same content check stops a second save.
  await confirm.click();
  // That refusal is for the second request. The first one may have been saved, and here it was.
  await expect(review.getByRole('alert').filter({ hasText: 'An earlier request had no confirmed result and may have been saved.' })).toBeVisible();
  await expect(hosted.getByText('No replacement was saved')).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect(mock.commands).toHaveLength(2);
  expect(mock.commands[1]?.expectedContent).toBe(mock.commands[0]?.expectedContent);
  expect(mock.watchlists()[0]?.revision).toBe(2);
});
});
