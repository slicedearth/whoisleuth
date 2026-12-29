import { expect, test } from './fixtures';
import { readFile } from 'node:fs/promises';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { WATCHLIST_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { convertWorkspace, currentBrowserLocalDocument, expectNoHorizontalOverflow, failBrowserLocalManifestWrites, holdBrowserLocalReads, readBrowserLocalCollection, requiredValue, migrateLegacyBrowserData, useTheme } from './helpers';
import { savedWatchlist, manageWatchlists, deleteWatchlist } from './console-navigation';
import type { Page, Route } from '@playwright/test';
import type { ScheduledMonitoringRecoveryReport } from '../frontend/src/lib/scheduled-monitoring.ts';
import { scheduledWatchlistContentPrecondition } from '../packages/monitoring/scheduled-watchlist-replacement.mts';
import { SCHEDULED_MONITOR_VERSION_MISMATCH, SCHEDULED_MONITOR_VERSION_MISMATCH_MESSAGE, unwrapScheduledMonitorCommand } from '../packages/monitoring/scheduled-monitor-command.mts';
import { projectHostedWatchlistEntry } from '../packages/monitoring/scheduled-monitor-model.mts';
import { appendWatchlistScan, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { normalizeWatchlistStore } from '../packages/workspace/watchlist-store.mts';
import { SCHEDULED_MONITOR_SCHEMA_VERSION } from '../packages/contracts/monitoring-portability.mts';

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
    state: { schema: 'whoisleuth.scheduled-monitor', version: SCHEDULED_MONITOR_SCHEMA_VERSION, watchlists },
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
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(managementResponse(watchlists, null, null, recovery)) });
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
    // Mirrors the hosted rule: a deletion must name the reviewed content, an update may omit it, and named content must match the stored watchlist.
    const target = watchlists.find(item => item.id === command.id);
    const named = Object.hasOwn(command, 'expectedContent');
    if ((named || command.action === 'delete')
      && (!target || scheduledWatchlistContentPrecondition(target) !== command.expectedContent)) {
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
    const reply = managementResponse(watchlists, action, id, recovery);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(otherVersion === 'saves'
        ? { ...reply, state: { ...reply.state, version: SCHEDULED_MONITOR_SCHEMA_VERSION + 1 } } : reply),
    });
  });
  return {
    commands, watchlists: () => structuredClone(watchlists), reads: () => readCount,
    setWatchlists: (next: HostedItem[]) => { watchlists = structuredClone(next); },
    failNextReads: (count: number) => { malformedReads = count; },
    moveToOtherVersion: (behaviour: 'refuses' | 'saves') => { otherVersion = behaviour; }, refusals: () => refusals,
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
  expect(mock.commands.at(-1)?.expectedContent).toMatch(/^watchlist-content-v1:[0-9a-f]{64}$/u);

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
  expect(exported.version).toBe(WATCHLIST_SCHEMA_VERSION);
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
  await expect(reserveReview.getByRole('alert')).toContainText('Nothing was sent for this watchlist. Choose Review again to refresh hosted monitoring');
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
  expect(sent?.expectedContent).toMatch(/^watchlist-content-v1:[0-9a-f]{64}$/u);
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
  await expect(review.getByRole('alert').filter({ hasText: 'No replacement was saved' })).toBeVisible();
  await expect(confirm).toHaveCount(0);
  expect(mock.commands).toHaveLength(2);
  expect(mock.commands[1]?.expectedContent).toBe(mock.commands[0]?.expectedContent);
  expect(mock.watchlists()[0]?.revision).toBe(2);
});
});
