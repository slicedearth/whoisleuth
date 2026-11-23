import { expect, test } from './fixtures';
import { readFile } from 'node:fs/promises';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, failBrowserLocalManifestWrites, holdBrowserLocalReads, readBrowserLocalCollection, requiredValue, migrateLegacyBrowserData, useTheme } from './helpers';
import type { Page, Route } from '@playwright/test';
import type { ScheduledMonitoringRecoveryReport } from '../frontend/src/lib/scheduled-monitoring.ts';

const NOW = '2026-07-16T12:00:00.000Z';
const WATCHLIST_KEY = 'whois-rdap-watchlist-v1';

function localEntry(domain = 'alpha.invalid') {
  return {
    updatedAt: NOW,
    results: [{
      domain,
      scanDepth: 'fast',
      availability: 'registered',
      mutationTypes: [],
    }],
    baseline: [],
    history: [],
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
    state: { schema: 'whoisleuth.scheduled-monitor', version: 1, watchlists },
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

async function seedLocalWatchlist(page: Page) {
  const value = currentBrowserLocalDocument('watchlists', {
    watchlists: { 'Priority domains': localEntry() },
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
  await page.route('**/api/scheduled-monitor', async (route: Route) => {
    if (route.request().method() === 'GET') {
      readCount += 1;
      if (refreshGate && readCount > 1) {
        refreshGate.started();
        await refreshGate.wait;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(managementResponse(watchlists, null, null, recovery)) });
      return;
    }
    const command = route.request().postDataJSON() as Record<string, unknown>;
    commands.push(structuredClone(command));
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
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(managementResponse(watchlists, action, id, recovery)),
    });
  });
  return { commands, watchlists: () => structuredClone(watchlists) };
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
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  await expect(hosted).toContainText('Disabled');
  await expect(hosted).toContainText('Ordinary watchlists stay in this workspace');
  await expect(page.locator('.watchlists', { hasText: 'Priority domains' })).toBeVisible();
  expect(managementRequests).toBe(0);
});

test('a signed-in user explicitly schedules, pauses, resumes, replaces, restores, and deletes a hosted copy', async ({ page }) => {
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  const mock = await installManagementMock(page);
  page.on('dialog', (dialog) => dialog.accept());

  await page.goto('/monitor?view=watchlists');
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
  await replace.click();
  expect(mock.commands.at(-1)?.action).toBe('update');
  expect(mock.commands.at(-1)?.entry).toBeTruthy();

  await page.getByRole('button', { name: 'Clear all watchlists', exact: true }).click();
  const cleared = await readBrowserLocalCollection(page, 'watchlists', { minimumRevision: 2 });
  expect(cleared.records).toEqual([]);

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

test('hosted controls stay usable without horizontal overflow on a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedLocalWatchlist(page);
  await mockCapability(page, 'supported');
  await installManagementMock(page, [hostedWatchlist()]);
  await page.goto('/monitor?view=watchlists');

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

  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  const restore = hosted.getByRole('button', { name: 'Restore to browser' });
  await expect(restore).toBeVisible();
  await restore.click();
  await holdBrowserLocalReads(page, 2_000, '.restore-preview .primary');
  await expect(restore).toBeDisabled();
  await expect(hosted.getByRole('status')).toHaveCount(0);
  await expect(hosted.getByRole('status')).toContainText('Restored evidence', { timeout: 8_000 });
  await expect(restore).toBeEnabled();

  const localTable = page.locator('table').filter({ hasText: 'Latest changes' });
  await localTable.getByRole('button', { name: 'Delete' }).click();
  await expect(localTable.getByText('Priority domains', { exact: true })).toHaveCount(0);
  await failBrowserLocalManifestWrites(page, 'watchlists');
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
  const row=page.getByRole('row',{name:/Priority domains/});
  await expect(row.getByRole('cell').first()).toHaveText('4');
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
  const affected=page.getByRole('row',{name:/Retained/});
  await expect(affected).toContainText('Paused — recovery required');
  await expect(affected.getByRole('button',{name:'Rescan in Bulk'})).toBeDisabled();
  const healthy=page.getByRole('row',{name:/Unaffected/});
  await expect(healthy.getByRole('button',{name:'Rescan in Bulk'})).toBeEnabled();
  await affected.getByRole('button',{name:'History',exact:true}).click();
  const recovery=page.getByRole('region',{name:'Watchlist membership recovery'});
  await expect(recovery).toContainText('2000 membership records · 1 current observation · 0 active scan targets');
  const download=page.waitForEvent('download');
  await recovery.getByRole('button',{name:'Export preserved watchlists'}).click();
  const path=await(await download).path(); expect(path).not.toBeNull();
  const exported=JSON.parse(await readFile(path!,'utf8'));
  expect(exported.version).toBe(6);
  expect(exported.watchlists.Retained.domainMetadata).toEqual(original.watchlists.Retained.domainMetadata);
  expect(exported.watchlists.Retained.results).toEqual(original.watchlists.Retained.results);
  expect(exported.watchlists.Retained.membershipRecovery).toBe('legacy_overflow');
  await page.reload(); await expect(affected).toContainText('Paused — recovery required');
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
