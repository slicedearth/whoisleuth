import { deleteWatchlist, manageWatchlists, openConsoleView, openWatchlist, savedWatchlist } from './console-navigation';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, failBrowserLocalManifestWrites, failNextBrowserLocalCollectionReadAfterWrite, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { caseRecord } from './case-test-fixtures';
import { LOOKUP_EVIDENCE_SCHEMA, LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../packages/contracts/lookup-evidence.mts';
import { MEASURING_WORKER, routeLargeSaveWorkers } from './local-worker-fixtures';
import { mailWatchlistRows, nearlyShortenedWatchlists, noisyWatchlistRows, saveWatchlistRows } from './watchlist-storage-fixtures';
import { appendWatchlistScan } from '../packages/workspace/watchlist-history.mts';
import { buildWatchlistExport, normalizeWatchlistStore, packWatchlistStore, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { buildMonitoringPlan } from '../packages/monitoring/monitoring-plan.mts';
import { WATCHLIST_EXCHANGE_VERSION } from '../packages/contracts/workspace-portability.mts';
import { watchlistV5Boundary } from '../test/helpers/watchlist-v5-boundary.mts';

const WATCHLIST_KEY = 'whois-rdap-watchlist-v1';
const NOW = '2026-07-14T08:00:00.000Z';

function entry(domain: string) {
  return {
    updatedAt: NOW,
    results: [{ domain, availability: 'registered', scanDepth: 'fast', mutationTypes: ['omission'] }],
    baseline: [],
    history: [],
  };
}

async function seed(page: import('@playwright/test').Page, value: unknown) {
  const stored = currentBrowserLocalDocument('watchlists', value);
  await page.addInitScript(({ key, stored: fixture }) => localStorage.setItem(key, JSON.stringify(fixture)), { key: WATCHLIST_KEY, stored });
  await page.goto('/monitor');
  await openConsoleView(page, 'watchlists');
}

test('registration gaps preserve list identity and open only the reviewed page in Bulk', async ({page}, testInfo) => {
  const recent = new Date(Date.now() - 60_000).toISOString();
  const dated = (domain: string, observedAt: string) => ({ ...entry(domain).results[0]!, observedAt });
  const rows = Array.from({ length: 21 }, (_, i) => dated('member-' + i + '.invalid', '2019-01-01T00:00:00.000Z'));
  await seed(page, {
    First: { ...entry('shared.invalid'), results: [dated('shared.invalid', recent), ...rows] },
    Second: { ...entry('shared.invalid'), results: [{ ...dated('shared.invalid', recent), observedAtBasis: 'receipt' }] },
  });
  const coverage = page.getByRole('region', { name: 'Evidence coverage by member' });
  await coverage.getByRole('button', { name: 'Review evidence coverage' }).press('Enter');
  await expect(coverage.getByText(/1 of 23 active memberships/)).toBeVisible();
  await expect(coverage.getByRole('status').filter({ hasText: '22 matching' })).toBeVisible();
  const evidence = coverage.getByRole('combobox', { name: 'Evidence', exact: true });
  await evidence.selectOption('receipt');
  await expect(coverage.getByRole('listitem')).toHaveCount(1);
  await expect(coverage.getByRole('status')).toHaveText('1 matching membership');
  await expect(coverage.getByRole('listitem')).toContainText('Second');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({width, height: 814});
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({page}).include('[aria-label="Evidence coverage by member"]').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) {
      await evidence.evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: testInfo.outputPath(`coverage-${width}.png`) });
    }
  }
  await coverage.getByRole('button', {name: 'Open history for shared.invalid in Second'}).press('Enter');
  await expect(page.locator('#domain-history-heading')).toBeFocused();
  await coverage.getByRole('combobox', { name: 'Watchlist', exact: true }).selectOption('First');
  await expect(coverage.getByText('No memberships match these filters.')).toBeVisible();
  await evidence.selectOption('older');
  await coverage.getByRole('button', {name: 'Next', exact: true}).click();
  const result = coverage.getByRole('listitem');
  await expect(result).toHaveCount(1);
  const expected = await result.getByRole('button').innerText();
  await coverage.getByRole('button', {name: 'Review page in Bulk (1)'}).press('Enter');
  await expect(page.getByLabel('Domains')).toHaveValue(expected.trim());
});

test('evidence coverage reads only dated exact-host Case checkpoints alongside the Watchlist', async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW));
  const domain = 'watched.example';
  const pin = { checkpointId: 'saved', observationHostname: domain, observedAt: NOW, createdAt: NOW, completeness: 'complete',
    sourceState: 'success', collectionDepth: 'deep', truncated: false,
    sourceSchema: { collection: 'lookup_result', schema: LOOKUP_EVIDENCE_SCHEMA, version: LOOKUP_EVIDENCE_SCHEMA_VERSION } };
  const record = caseRecord({ domain, updatedAt: NOW, evidencePins: [
    { ...pin, id: 'a', category: 'dns', source: 'DNS', field: 'dns.a', label: 'IPv4', value: '192.0.2.1' },
    { ...pin, id: 'aaaa', category: 'dns', source: 'DNS', field: 'dns.aaaa', label: 'IPv6', value: '2001:db8::1' },
    { ...pin, id: 'leaf', category: 'tls', source: 'TLS', field: 'tls.certificate_sha256', label: 'Leaf', value: 'b'.repeat(64), truncated: true },
    { ...pin, id: 'mx', category: 'dns', source: 'DNS', field: 'dns.mx', label: 'MX', value: 'mx.example', observedAt: '2026-07-01T00:00:00.000Z' },
    { ...pin, id: 'page', category: 'page_identity', source: 'static homepage observation', field: 'page.title',
      label: 'Title', value: 'Private title', observationHostname: 'other.example' },
  ] });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [record] }),
    [WATCHLIST_KEY]: currentBrowserLocalDocument('watchlists', { List: entry(domain) }),
  }, { clearStorage: true, destination: '/monitor?view=watchlists' });
  const coverage = page.getByRole('region', { name: 'Evidence coverage by member' });
  await coverage.getByRole('button', { name: 'Review evidence coverage' }).press('Enter');
  const requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/lookup')) requests.push(request.url()); });
  const saved = async () => (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records;
  const before = await saved();
  await expect(coverage.getByRole('listitem')).toContainText('Observation time unknown');
  await coverage.getByRole('button', { name: 'Include saved Case checkpoints' }).press('Enter');
  await coverage.getByRole('button', { name: /DNS · A and AAAA 1/ }).press('Enter');
  await expect(coverage.getByText('No memberships match these filters.')).toBeVisible();
  await coverage.getByRole('button', { name: /Certificate · TLS leaf 0/ }).press('Enter');
  await expect(coverage.getByRole('listitem')).toContainText('Incomplete or unverified checkpoint');
  await coverage.getByRole('button', { name: /Website · page title 0/ }).press('Enter');
  await expect(coverage.getByRole('listitem')).toContainText('No matching checkpoint');
  await coverage.getByRole('button', { name: /Mail · MX hosts 0/ }).press('Enter');
  await expect(coverage.getByRole('listitem')).toContainText('Older than the window');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 850 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('[aria-label="Evidence coverage by member"]').analyze()).violations).toEqual([]);
  }
  await coverage.getByRole('combobox', { name: 'Window', exact: true }).selectOption({ label: '30 days' });
  await expect(coverage.getByRole('button', { name: /Mail · MX hosts 1/ })).toHaveAttribute('aria-pressed', 'true');
  expect(await saved()).toEqual(before);
  expect(requests).toEqual([]);
});

test('an export without check history can add a list but cannot replace the saved history', async ({ page }, testInfo) => {
  await seed(page, { Priority: { ...entry('priority.invalid'), history: [
    { checkedAt: NOW, mode: 'fast', resultCount: 1, conclusiveCount: 1, changeCount: 0, omittedChanges: 0, changes: [] },
  ] } });
  const management = await manageWatchlists(page);
  const button = management.getByRole('button', { name: 'Export without check history' });
  for (const [theme, width] of [['dark', 320], ['light', 1280]] as const) {
    await page.setViewportSize({ width, height: 810 });
    await useTheme(page, theme);
    await button.focus();
    await expect(button).toBeFocused();
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`history-free-${width}.png`) });
  }
  const pending = page.waitForEvent('download');
  await button.press('Enter');
  const path = await (await pending).path();
  const exported = JSON.parse(readFileSync(path!, 'utf8'));
  expect(exported.capabilities).toContainEqual({ id: 'history-omitted', required: true, version: 1, counts: { checks: 1, 'waiting-domains': 0 } });
  const original = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  const importFile = (value: unknown) => page.getByLabel('Import JSON', { exact: true }).setInputFiles({
    name: 'lists.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
  });
  await importFile(exported);
  await expect(page.getByText(/already saved here.*leaves out check history/)).toBeVisible();
  expect(await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).toEqual(original);

  const extended = { ...exported, file: { ...exported.file, watchlists: { Copy: exported.file.watchlists.Priority } } };
  const extra = { id: 'other-totals', version: 1, required: true, counts: { events: 1 } };
  extended.capabilities.push(extra);
  await importFile(extended);
  await expect(page.getByText(/needs other-totals/)).toBeVisible();
  extra.required = false;
  page.once('dialog', dialog => dialog.dismiss());
  await importFile(extended);
  await expect(page.getByText(/file was not imported/)).toBeVisible();
  expect(await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).toEqual(original);
  page.once('dialog', dialog => dialog.accept());
  await importFile(extended);
  await expect(page.getByText(/Imported 1 new.*leaves out 1 earlier check/)).toBeVisible();
  const later = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 2 });
  expect(later.records.map(row => row.id).sort()).toEqual(['Copy', 'Priority']);
  expect(later.records.find(row => row.id === 'Priority')).toEqual(original.records[0]);
});

test('a maximum historical watchlist imports into paused recovery and downloads a re-importable export', async ({ page }) => {
  const historical = watchlistV5Boundary(readFileSync('test/fixtures/workspace-lifecycle/watchlist-v5-membership-overflow.json', 'utf8'), 2097152, 2);
  await page.goto('/monitor'); await openConsoleView(page, 'watchlists');
  // Without a saved list, the file can be chosen at once.
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'historical-watchlists.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(historical)) });
  const row = savedWatchlist(page, 'Retained').filter({ hasText: 'Paused' });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('button', { name: 'Rescan in Bulk', exact: true })).toBeDisabled();
  await row.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Watchlist membership recovery', exact: true })).toBeVisible();
  const stored = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 3 });
  expect(stored.manifest.serializedBytes).toBeLessThanOrEqual(2097152);
  await manageWatchlists(page);
  const event = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const stream = await (await event).createReadStream();
  if (!stream) throw new Error('Watchlist export stream is unavailable.');
  const chunks: Buffer[] = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  const exported = JSON.parse(bytes.toString('utf8'));
  for (const [name, entry] of Object.entries(normalizeWatchlistStore(exported).watchlists)) {
    const { membershipRecovery: _marker, ...retained } = entry;
    expect(retained).toEqual(historical.watchlists[name]);
  }
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'recovered-watchlists.json', mimeType: 'application/json', buffer: bytes });
  await expect(page.getByRole('status').filter({ hasText: 'Imported 0 new and 0 updated watchlists' })).toBeVisible();
  await page.reload(); await openConsoleView(page, 'watchlists');
  await expect(row).toContainText('Paused');
  expect((await readBrowserLocalCollection(page, 'watchlists')).records).toEqual(stored.records);
});

test('incomplete web collection is visible while a usable Watchlist baseline survives reload', async ({ page }) => {
  const complete = { domain: 'quality.invalid', availability: 'registered', scanDepth: 'deep', pageTitle: 'Earlier page',
    hasPasswordField: true, riskScore: 80, riskModelVersion: 8, webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' } };
  const first = appendWatchlistScan(null, [complete], { checkedAt: '2026-07-13T08:00:00.000Z', mode: 'deep' }).entry;
  const latest = appendWatchlistScan(first, [{ ...complete, hasPasswordField: false, riskScore: 10,
    webCollectionQuality: { version: 1, page: 'unavailable', favicon: 'unknown', combined: 'partial' } }], { checkedAt: NOW, mode: 'deep' }).entry;
  await seed(page, { Quality: latest });
  await openWatchlist(page, 'Quality');
  await expect(page.locator('.events article').first()).toContainText('Web comparison was limited for 1 domain');
  await expect(page.locator('.events article').first().locator('li')).toHaveCount(0);
  await page.getByLabel('History focus', { exact: true }).selectOption('quality.invalid');
  await expect(page.locator('.history-summary')).toContainText('Page: unavailable · Favicon: unknown');
  const stored = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  expect(stored.records[0]!.value.baseline[0]!.riskScore).toBe(80);
  expect(stored.records[0]!.value.results[0]!.riskScore).toBe(10);
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
});

test('watchlist workload preview separates purpose and cadence without collecting or changing saved state', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date(NOW));
  let requests = 0;
  await page.route('**/api/lookup?*', () => { requests++; throw new Error('Planning must not collect'); });
  await seed(page, { Example: entry('example.test') });
  const original = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  await openWatchlist(page, 'Example');
  const plan = page.locator('.monitoring-plan');
  await plan.locator(':scope > summary').click();
  await expect(plan.locator('dd').nth(0)).toHaveText('1');
  await expect(plan.locator('dd').nth(1)).toHaveText('7');
  await plan.getByRole('combobox', { name: 'Collection purpose', exact: true }).selectOption('configuration');
  await plan.getByRole('combobox', { name: 'Check interval', exact: true }).selectOption('6');
  await expect(plan.locator('dd').nth(1)).toHaveText('28');
  const capacity = plan.getByRole('region', { name: 'Local monitoring capacity' });
  await plan.getByLabel('Local daily attempt quota').selectOption({ label: '1 Lookup attempts' });
  await expect(capacity).toContainText('Nominal weekly shortfall: 21');
  await expect(capacity).toContainText('Recurring daily shortfall: 3');
  await plan.getByText('Targets and execution requirements', { exact: true }).click();
  await expect(plan).toContainText('example.test');
  await expect(plan).toContainText('Deep collection is not available in hosted monitoring');
  await plan.getByText('Per-domain collection settings', { exact: true }).click();
  await plan.getByRole('combobox', { name: 'Domain collection purpose', exact: true }).selectOption('registration');
  await plan.getByRole('combobox', { name: 'Domain check interval', exact: true }).selectOption('24');
  await plan.getByRole('combobox', { name: 'Domain review priority', exact: true }).selectOption('p1');
  await expect(plan.locator('dd').nth(1)).toHaveText('7');
  await expect(capacity).not.toContainText('shortfall');
  await expect(plan.getByRole('combobox', { name: 'Collection purpose', exact: true })).toHaveValue('configuration');
  const downloaded = page.waitForEvent('download');
  await plan.getByRole('button', { name: 'Download local monitoring plan', exact: true }).click();
  const stream = await (await downloaded).createReadStream();
  if (!stream) throw new Error('The selected local plan download was unavailable.');
  const chunks: Buffer[] = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const selection = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  expect(selection.targetPolicies).toEqual([{ domain: 'example.test', purpose: 'registration', intervalHours: 24, priority: 'p1' }]);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(plan.getByRole('combobox', { name: 'Collection purpose', exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await plan.evaluate(element => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - 140, behavior: 'instant' }));
        await page.screenshot({ path: testInfo.outputPath(`monitoring-plan-${theme}-${width}.png`) });
      }
    }
  }
  expect((await readBrowserLocalCollection(page, 'watchlists')).records).toEqual(original.records);
  expect(requests).toBe(0);
});

test('a local simulation combines overlapping lists and shows which checks wait after downtime', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date(NOW));
  await seed(page, {
    First: entry('one.test'),
    Second: { ...entry('one.test'), results: ['one.test', 'two.test', 'three.test'].flatMap(domain => entry(domain).results) },
    second: entry('separate.test'),
    Unsupported: entry('child.one.test'),
  });
  const saved = async () => (await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 3 })).records;
  const before = await saved();
  const requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/lookup')) requests.push(request.url()); });
  await openWatchlist(page, 'First');
  const plan = page.locator('.monitoring-plan');
  await plan.locator(':scope > summary').press('Enter');
  await plan.getByText(/^Combine active Watchlists/).press('Enter');
  await plan.getByRole('checkbox', { name: 'Unsupported' }).press('Space');
  await expect(plan.getByRole('button', { name: 'Download local monitoring plan' })).toBeDisabled();
  await expect(plan.getByText(/Local runs require exact registrable domains/)).toBeVisible();
  await plan.getByRole('checkbox', { name: 'Unsupported' }).press('Space');
  await plan.getByRole('checkbox', { name: 'Second', exact: true }).press('Space');
  const conflict = plan.getByRole('checkbox', { name: 'second', exact: true });
  await conflict.check();
  await expect(plan.getByRole('status')).toContainText('differ only in letter case');
  await expect(plan.getByText('Simulate local checks')).toHaveCount(0);
  await conflict.uncheck();
  await plan.getByText('Simulate local checks', { exact: true }).press('Enter');
  const simulation = plan.getByRole('region', { name: 'Local monitoring simulation' });
  await expect(simulation).toContainText('4 memberships, 3 distinct targets');
  await simulation.getByLabel('Downtime').selectOption('24');
  await expect(simulation).toContainText('24 skipped cycles');
  await expect(simulation).toContainText('Catch-up: 1 h after return');
  await expect(simulation.locator('dd')).toHaveText(['18', '18 of 21', '3']);
  await simulation.getByText('Daily limits and missed checks', { exact: true }).press('Enter');
  await expect(simulation.getByRole('listitem').nth(1)).toContainText('Day 2 · 0 attempts · 3 missed');
  await simulation.getByRole('button', { name: 'By domain' }).press('Enter');
  await expect(simulation.getByRole('listitem').filter({ hasText: 'one.test' })).toContainText('2 lists');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) {
      await simulation.getByText('Daily limits and missed checks').evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: testInfo.outputPath(`simulation-${width}.png`) });
    }
    expect((await new AxeBuilder({ page }).include('.monitoring-plan').analyze()).violations).toEqual([]);
  }
  await simulation.getByLabel('Simulation window').selectOption('90');
  await simulation.getByLabel('Simulated cycle frequency').selectOption('1440');
  await expect(simulation).toContainText('Attempts in expired groups: 2');
  await simulation.getByLabel('Offline from midnight').selectOption('90');
  await simulation.getByLabel('Downtime').selectOption('0');
  await simulation.getByLabel('Simulation window').selectOption('7');
  await expect(simulation.locator('dd')).toHaveText(['11', '9 of 21', '12']);
  const file = page.waitForEvent('download');
  await plan.getByRole('button', { name: 'Download local monitoring plan' }).click();
  const input = JSON.parse(readFileSync(await (await file).path(), 'utf8'));
  expect(buildMonitoringPlan(input, NOW).counts).toMatchObject({ watchlistMemberships: 4, distinctTargets: 3, sharedMemberships: 1 });
  expect(Object.keys(normalizeWatchlistStore(input.watchlists).watchlists).sort()).toEqual(['First', 'Second']);
  expect(await saved()).toEqual(before);
  expect(requests).toEqual([]);
});

test('a list of 2,000 changing domains opens with its monitoring plan, and a smaller one downloads', async ({ page }) => {
  // Each scan covers every member. Build the histories independently so preparing the small list never repacks the large one.
  const lists: WatchlistCollection = {};
  for (let hour = 0; hour < 13; hour++) {
    for (const [name, prefix, size] of [['Large', 'l', 2_000], ['Small', 's', 100]] as const) {
      const rows = mailWatchlistRows(prefix, size, hour);
      lists[name] = appendWatchlistScan(lists[name], rows, { mode: 'deep', checkedAt: rows[0]!.observedAt }).entry;
    }
  }
  await seed(page, packWatchlistStore(lists));
  const open = async (name: string) => {
    await openWatchlist(page, name);
    await expect(page.getByRole('heading', { name: `History of ${name}`, exact: true })).toBeVisible();
    const plan = page.locator('.monitoring-plan');
    if (!await plan.evaluate(element => (element as HTMLDetailsElement).open)) await plan.locator(':scope > summary').click();
    return plan;
  };
  const large = await open('Large');
  await expect(large.locator('dd').nth(0)).toHaveText('2000');
  await large.getByRole('combobox', { name: 'Check interval', exact: true }).selectOption('168');
  await expect(large.locator('dd').nth(1)).toHaveText('2000');
  await expect(large.getByRole('button', { name: 'Download local monitoring plan', exact: true })).toBeDisabled();

  const small = await open('Small');
  await expect(small.locator('dd').nth(0)).toHaveText('100');
  const downloaded = page.waitForEvent('download');
  await small.getByRole('button', { name: 'Download local monitoring plan', exact: true }).click();
  const plan = JSON.parse(readFileSync(await (await downloaded).path(), 'utf8'));
  expect(buildMonitoringPlan(plan, NOW).counts.distinctTargets).toBe(100);
  expect(normalizeWatchlistStore(plan.watchlists).watchlists).toEqual({ Small: lists.Small });
});

test('unknown Watchlist times remain visible and portable without invented dates', async ({ page, browserName }) => {
  await seed(page, { Undated: { ...entry('undated.invalid'), updatedAt: null, history: [{
    checkedAt: null, mode: 'saved', resultCount: 1, conclusiveCount: 1, changeCount: 1, omittedChanges: 0,
    changes: [{ domain: 'undated.invalid', field: 'nameservers', before: ['ns1.example.test'],
      after: ['ns2.example.test'], kind: 'infrastructure_changed', tone: 'warn' }],
  }] } });
  const row = savedWatchlist(page, 'Undated');
  await expect(row).toContainText('Time unknown');
  await row.getByRole('button', { name: 'History', exact: true }).click();
  await page.getByLabel('History focus', { exact: true }).selectOption('undated.invalid');
  await expect(page.locator('.history')).toContainText('cannot be placed on the dated chart');
  await expect(page.locator('.domain-events')).toContainText('Time unknown');
  await expect(page.locator('.domain-events')).not.toContainText('1970');
  const stored = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  expect(stored.records[0]!.value.updatedAt).toBeNull();
  expect(stored.records[0]!.value.history[0]!.checkedAt).toBeNull();
  await manageWatchlists(page);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const download = await downloadEvent;
  const stream = await download.createReadStream();
  if (!stream) throw new Error('Watchlist export stream is unavailable.');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  expect(exported.version).toBe(WATCHLIST_EXCHANGE_VERSION);
  expect(normalizeWatchlistStore(exported).watchlists.Undated!.history[0]!.checkedAt).toBeNull();
  // Native macOS WebKit uses Option–Tab to include buttons.
  const previousControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Shift+Tab' : 'Shift+Tab';
  for (const theme of ['dark', 'light']) for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
    await expect(page.locator('.domain-events')).toContainText('Time unknown');
    await expect(page.locator('.history-summary')).toContainText('Times unknown');
    await expectNoHorizontalOverflow(page);
    if (width === 320) {
      // History keeps its focus from the theme before, so it is reached from the next button each time.
      await row.getByRole('button', { name: 'Rescan in Bulk', exact: true }).focus();
      await page.keyboard.press(previousControl);
      await expect(row.getByRole('button', { name: 'History', exact: true })).toBeFocused();
      await expect(row.getByRole('button', { name: 'History', exact: true })).toBeInViewport({ ratio: 1 });
    }
    if (process.env.WHOISLEUTH_E2E_VISUAL_EVIDENCE === '1') {
      await test.info().attach(`watchlist-unknown-${theme}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    }
  }
});

for (const all of [false, true]) test(`a committed watchlist ${all ? 'clear' : 'deletion'} remains visible when rereading fails`, async ({ page }) => {
  await seed(page, { Priority: entry('priority.invalid'), Other: entry('other.invalid') });
  const before = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 2 });
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'watchlists');
  page.once('dialog', dialog => dialog.accept());
  if (all) await (await manageWatchlists(page)).getByRole('button', { name: 'Clear all watchlists', exact: true }).click();
  else await deleteWatchlist(page, 'Priority');
  const result = page.getByRole('status').filter({ hasText: all ? 'Cleared all watchlists.' : 'Deleted "Priority".' });
  await expect(result).toContainText('committed');
  await expect(savedWatchlist(page, 'Priority')).toHaveCount(0);
  await expect(result).not.toContainText('Could not');
  const after = await readBrowserLocalCollection(page, 'watchlists', { minimumRevision: before.manifest.revision + 1 });
  expect(after.records.map(record => record.id)).toEqual(all ? [] : ['Other']);
});

test('history distinguishes omitted changes from a completed check with no changes', async ({ page }) => {
  await seed(page, { Priority: { ...entry('priority.invalid'), history: [
    { checkedAt: NOW, mode: 'fast', resultCount: 1, conclusiveCount: 1, changeCount: 0, omittedChanges: 3, changes: [] },
    { checkedAt: '2026-07-13T08:00:00.000Z', mode: 'fast', resultCount: 1, conclusiveCount: 1, changeCount: 0, omittedChanges: 0, changes: [] },
  ] } });
  await openWatchlist(page, 'Priority');
  const events = page.locator('.history .events article');
  await expect(events).toHaveCount(2);
  const omitted = events.filter({ hasText: '3 change details were omitted' });
  await expect(omitted).toHaveCount(1);
  await expect(omitted).not.toContainText('No comparable material changes');
  await expect(events.filter({ hasText: 'No comparable material changes' })).toHaveCount(1);
});

test('Watchlist storage warns before waiting changes are shortened, and an import says what it shortened', async ({ page }) => {
  const lists = nearlyShortenedWatchlists();
  await seed(page, packWatchlistStore(lists));
  // The warning stays above the lists, and opens the storage detail that explains it.
  await expect(savedWatchlist(page, 'Busy')).toBeVisible();
  await page.getByRole('button', { name: /^Changes awaiting review use/u }).click();
  const storage = page.getByRole('region', { name: 'Watchlist storage', exact: true });
  await expect(storage.getByRole('status')).toContainText('Changes awaiting review use');
  await expect(storage.getByRole('status')).toContainText('review changes');
  await expect(storage.getByRole('progressbar')).toHaveCount(2);
  const summary = storage.getByText('Size of each list', { exact: true });
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(storage.getByRole('term').filter({ hasText: 'Busy' })).toBeVisible();
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.storage').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await storage.screenshot({ path: test.info().outputPath(`storage-${theme}-${width}.png`) });
  }

  let other = saveWatchlistRows({}, 'Other', noisyWatchlistRows('o', 400, 0), 0);
  other = saveWatchlistRows(other, 'Other', noisyWatchlistRows('o', 400, 1), 1);
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(buildWatchlistExport(other, NOW))) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported 1 new' })).toContainText('waiting changes were shortened');
  await expect(storage.getByRole('status')).toContainText('fewer values of a waiting change');
  await expect(storage.getByRole('term').filter({ hasText: 'Other' })).toBeVisible();
});

/** Read something from the page at every animation frame until `stop`. */
async function everyFrame<Seen>(page: import('@playwright/test').Page, reader: () => () => Seen) {
  const read = await page.evaluateHandle(reader);
  const frames = await page.evaluateHandle(look => {
    const seen: string[] = [];
    let running = true, count = 0;
    const next = () => {
      if (!running) return;
      count++;
      const now = JSON.stringify(look());
      if (seen.at(-1) !== now) seen.push(now);
      requestAnimationFrame(next);
    };
    next();
    return { stop: () => { running = false; return { count, seen }; } };
  }, read as import('@playwright/test').JSHandle<() => unknown>);
  return async () => {
    const { count, seen } = await frames.evaluate(value => value.stop());
    await Promise.all([frames.dispose(), read.dispose()]);
    expect(count).toBeGreaterThan(1);
    return seen.map(state => JSON.parse(state) as Seen);
  };
}

test('the sizes of removed lists disappear with them, while the open size list keeps its place', async ({ page }) => {
  let lists = saveWatchlistRows({}, 'Small', mailWatchlistRows('small', 2, 0), 0);
  for (const hour of [0, 1, 2, 3]) lists = saveWatchlistRows(lists, 'Large', mailWatchlistRows('large', 900, hour), hour);
  await seed(page, packWatchlistStore(lists));
  const storage = page.getByRole('region', { name: 'Watchlist storage', exact: true }), summary = storage.getByText('Size of each list', { exact: true });
  await manageWatchlists(page);
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(storage.getByRole('term')).toHaveText(['Large', 'Small']);
  const [before] = await storage.getByRole('progressbar').evaluateAll(bars => bars.map(bar => (bar as HTMLProgressElement).value));

  const stop = await everyFrame(page, () => () => ({
    lists: [...document.querySelectorAll('[aria-label="Saved watchlists"] > li')].map(card => card.querySelector('h2')?.textContent?.trim() ?? ''),
    sizes: [...document.querySelectorAll('.storage dt')].map(term => term.textContent),
    busy: document.querySelector('.storage')?.getAttribute('aria-busy') ?? null,
    open: document.querySelector<HTMLDetailsElement>('.storage details')?.open ?? null,
  }));
  page.once('dialog', dialog => dialog.accept());
  await deleteWatchlist(page, 'Large');
  await expect(page.getByRole('status').filter({ hasText: 'Deleted "Large".' })).toBeVisible();
  await expect(storage.getByRole('term')).toHaveText(['Small']);
  const frames = await stop();
  const shown = (state: (typeof frames)[number], name: string) => state.lists.some(text => text.startsWith(name));
  expect(frames.some(state => shown(state, 'Large'))).toBe(true);
  expect(frames.filter(state => state.sizes.includes('Large') && !shown(state, 'Large'))).toEqual([]);
  expect(frames.filter(state => state.open !== true)).toEqual([]);
  expect(frames.filter(state => state.busy === 'true' && state.sizes.length)).toEqual([]);
  await expect(storage).toHaveAttribute('aria-busy', 'false');
  expect(await storage.getByRole('progressbar').first().evaluate(bar => (bar as HTMLProgressElement).value)).toBeLessThan(before!);
});

test('the sizes are measured again after a review, with or without a worker', async ({ page }) => {
  let lists: WatchlistCollection = {}, answer = async (route: Route) => route.continue();
  // Only lists that are large enough for a worker can be saved without one.
  for (const hour of [0, 1, 2]) lists = saveWatchlistRows(lists, 'Large', noisyWatchlistRows('large', 400, hour), hour);
  const measured: string[] = [];
  await routeLargeSaveWorkers<typeof MEASURING_WORKER>(page, async (worker, route) => { measured.push(worker); await answer(route); }, [MEASURING_WORKER]);
  await seed(page, packWatchlistStore(lists));
  const storage = page.getByRole('region', { name: 'Watchlist storage', exact: true }), size = storage.getByRole('definition');
  const review = async (left: number) => {
    await page.getByRole('button', { name: /^Mark as reviewed: changes to large/u }).first().click();
    await expect(savedWatchlist(page, 'Large')).toContainText(`${left} to review`);
  };
  await openWatchlist(page, 'Large', 'Review changes');
  await manageWatchlists(page);
  await storage.getByText('Size of each list', { exact: true }).click();
  await expect(size).toContainText('changes awaiting review');
  await expect(size, 'nothing is reviewed yet').not.toContainText('reviewed changes');
  expect(measured, 'opening the lists already sized them').toEqual([]);

  // The review is saved and shown while its worker still loads.
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  answer = async route => { await held; await route.continue(); };
  await review(399);
  await expect.poll(() => measured.length).toBe(1);
  await expect(storage).toHaveAttribute('aria-busy', 'true');
  await expect(storage.getByText('Measuring…', { exact: true })).toHaveCount(2);
  await expect(size).toHaveCount(0);
  release();
  await expect(size).toContainText('reviewed changes');
  const reviewedSize = await size.textContent();

  answer = async route => route.abort('failed');
  await review(398);
  await expect.poll(() => measured.length).toBe(2);
  await expect(size).toContainText('reviewed changes');
  expect(await size.textContent()).not.toBe(reviewedSize);
  await expect(storage).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('History always describes the list and the version that the page shows', async ({ page }) => {
  const checks = (count: number, hours: number) => Array.from({ length: hours }, (_, hour) => hour).reduce((lists, hour) => saveWatchlistRows(lists, 'Mail', mailWatchlistRows('mail', count, hour), hour), {} as WatchlistCollection);
  const lists = { ...checks(50, 13), ...saveWatchlistRows({}, 'Other', mailWatchlistRows('other', 3, 0), 0) };
  const next = saveWatchlistRows({ Mail: lists.Mail! }, 'Mail', mailWatchlistRows('mail', 65, 13), 13);
  await seed(page, packWatchlistStore(lists));
  const history = page.getByRole('region', { name: 'History of Mail', exact: true }), focus = page.getByLabel('History focus', { exact: true });
  await openWatchlist(page, 'Mail');
  await expect(focus.locator('option')).toHaveCount(51);
  await focus.selectOption('mail7.example');
  await expect(history.getByRole('heading', { name: 'mail7.example', exact: true })).toBeVisible();

  const look = () => () => {
    const section = document.querySelector('#watchlist-history');
    return section && {
      name: section.querySelector('h2')!.textContent!.replace(/^History of /u, ''), busy: section.getAttribute('aria-busy'),
      domains: Number(/(\d+) current domain/u.exec(section.textContent!)?.[1]), options: [...section.querySelectorAll<HTMLOptionElement>('#watchlist-history-domain option')].slice(1).map(option => option.value.replace(/\d+/u, '')),
      latest: section.querySelector('.events article .event-head small')?.textContent ?? null,
    };
  };
  const coherent = (states: ReturnType<ReturnType<typeof look>>[], counts: Readonly<Record<string, number[]>>) => {
    for (const state of states) if (state) {
      expect(counts[state.name!]).toContain(state.domains);
      if (state.busy === 'true') expect(state.latest).toBeNull();
      else expect(state.options).toEqual(Array.from({ length: state.domains }, () => `${state.name!.toLowerCase()}.example`));
      if (state.latest) expect(state.latest).toContain(` of ${state.domains} `);
    }
  };
  let stop = await everyFrame(page, look);
  await manageWatchlists(page);
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'mail.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(buildWatchlistExport(next, NOW))) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported 0 new and 1 updated' })).toBeVisible();
  await expect(history).toContainText('65 current domains');
  await expect(focus.locator('option')).toHaveCount(66);
  await expect(focus, 'the chosen domain stays chosen').toHaveValue('mail7.example');
  let frames = await stop();
  expect(new Set(frames.map(state => state?.domains))).toEqual(new Set([50, 65]));
  coherent(frames, { Mail: [50, 65] });

  await focus.selectOption('');
  await expect(history.locator('.events article')).toHaveCount(12);
  stop = await everyFrame(page, look);
  await openWatchlist(page, 'Other');
  await expect(focus.locator('option')).toHaveCount(4);
  frames = await stop();
  expect(new Set(frames.map(state => state?.name))).toEqual(new Set(['Mail', 'Other']));
  coherent(frames, { Mail: [65], Other: [3] });
});

test('a check with many changes shows them a page at a time, with every one of them within reach', async ({ page }) => {
  let lists: WatchlistCollection = {};
  for (const hour of [0, 1, 2]) lists = saveWatchlistRows(lists, 'Titles', noisyWatchlistRows('t', hour === 2 ? 20 : 60, hour), hour);
  await seed(page, packWatchlistStore(lists));
  await openWatchlist(page, 'Titles');
  const checks = page.locator('.history .events article');
  await expect(checks).toHaveCount(3);
  for (const check of [checks.nth(0), checks.nth(1)]) await check.locator('summary').press('Enter');
  await expect(checks.nth(0).getByRole('navigation'), 'a short check has no pages').toHaveCount(0);
  await expect(checks.nth(0).getByRole('listitem')).toHaveCount(20);
  const long = checks.nth(1), pages = long.getByRole('navigation', { name: /^Pages of changes, check of/u });
  await expect(long).toContainText('Changes 1 to 25 of 60 retained in this check');
  const seen: string[] = [];
  for (const [index, position] of ['1 to 25', '26 to 50', '51 to 60'].entries()) {
    if (index) {
      await pages.getByRole('button', { name: 'Next', exact: true }).press('Enter');
      await expect(long.getByText(`Changes ${position} of 60`)).toBeFocused();
    }
    seen.push(...await long.getByRole('listitem').locator(':scope > strong').allTextContents());
  }
  expect(new Set(seen).size).toBe(60);
  await expect(pages.getByRole('button', { name: 'Next', exact: true })).toHaveAttribute('aria-disabled', 'true');
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.history').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await long.screenshot({ path: test.info().outputPath(`check-${theme}-${width}.png`) });
  }
});

test('a future watchlist schema is never overwritten by an older app', async ({ page }) => {
  const future = { schema: 'whoisleuth.watchlists', version: 99, watchlists: { Future: entry('future.invalid') }, futureMetadata: { retain: true } };
  await page.addInitScript(({ key, stored }) => localStorage.setItem(key, JSON.stringify(stored)), { key: WATCHLIST_KEY, stored: future });
  await page.goto('/monitor');

  await expect(page.getByRole('heading', { name: 'Browser-local data unavailable' })).toBeVisible();
  await expect(page.getByText('Watchlists schema 99 was created by a newer app version. Update the app before migration; no data was changed.')).toBeVisible();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), WATCHLIST_KEY);
  expect(stored).toEqual(future);
});

test('a watchlist quota failure reports a stable message and preserves the previous store', async ({ page }) => {
  const previous = { watchlists: { Priority: entry('priority.invalid') } };
  await seed(page, previous);
  await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  await failBrowserLocalManifestWrites(page, 'watchlists');

  page.once('dialog', (dialog) => dialog.accept());
  await (await manageWatchlists(page)).getByRole('button', { name: 'Clear all watchlists', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'out of storage space' })).toBeVisible();
  const stored = await readBrowserLocalCollection(page, 'watchlists');
  expect(stored.records.map((entry) => entry.id)).toEqual(['Priority']);
});

test('watchlist history filters material changes and hands retained domains back to Bulk', async ({ page }) => {
  const retained = {
    ...entry('priority.invalid'),
    history: [
      {
        checkedAt: '2026-07-13T08:00:00.000Z', mode: 'fast', resultCount: 1,
        conclusiveCount: 1, changeCount: 0, omittedChanges: 0, changes: [],
      },
      {
        checkedAt: NOW, mode: 'deep', resultCount: 1, conclusiveCount: 1,
        changeCount: 1, omittedChanges: 0,
        changes: [{
          domain: 'priority.invalid', field: 'availability', before: 'available',
          after: 'registered', kind: 'changed', tone: 'danger',
        }],
      },
    ],
  };
  await seed(page, { Priority: retained });

  const activity = page.getByRole('region', { name: 'Watchlist activity' });
  await expect(activity).toBeVisible();
  await expect(activity).toContainText('2 saved checks on 2 days, with 1 material change');
  await expect(activity.locator('[data-state="changed"]')).toHaveCount(1);
  await expect(activity.locator('[data-state="checked"]')).toHaveCount(1);
  await activity.getByText('Exact activity by day', { exact: true }).click();
  for (const [date, changes] of [['2026-07-13', '0'], ['2026-07-14', '1']] as const) {
    const day = activity.getByRole('row').filter({ has: page.locator(`time[datetime="${date}"]`) });
    await expect(day.getByRole('cell')).toHaveText(['1', changes]);
  }

  await openWatchlist(page, 'Priority');
  const history = page.locator('.history');
  await expect(history.getByRole('heading', { name: 'History of Priority', exact: true })).toBeVisible();
  await expect(history.locator('.events article')).toHaveCount(2);
  await expect(history).toContainText('Availability');
  await history.getByRole('button', { name: 'Material changes only' }).click();
  await expect(history.locator('.events article')).toHaveCount(1);
  await expect(history.getByRole('button', { name: 'Material changes only' })).toHaveAttribute('aria-pressed', 'true');

  await page.setViewportSize({ width: 390, height: 700 });
  await expectNoHorizontalOverflow(page);
  await history.getByRole('button', { name: 'Close' }).click();
  await expect(history).toHaveCount(0);

  await savedWatchlist(page, 'Priority').getByRole('button', { name: 'Rescan in Bulk', exact: true }).click();
  await expect(page).toHaveURL(/\/bulk\?source=watchlist&handoff=[0-9a-f]{32}$/u);
  await expect(page.getByLabel('Domains')).toHaveValue('priority.invalid');
});

test('watchlist history focuses one domain without implying complete coverage', async ({ page }) => {
  const retained = {
    updatedAt: NOW,
    results: [
      { domain: 'priority.invalid', availability: 'registered', scanDepth: 'deep' },
      { domain: 'other.invalid', availability: 'registered', scanDepth: 'fast' },
    ],
    baseline: [],
    history: [
      {
        checkedAt: '2026-07-12T08:00:00.000Z', mode: 'saved', resultCount: 2,
        conclusiveCount: 2, changeCount: 0, omittedChanges: 0, changes: [],
      },
      {
        checkedAt: '2026-07-13T08:00:00.000Z', mode: 'fast', resultCount: 2,
        conclusiveCount: 2, changeCount: 2, omittedChanges: 0, changes: [
          {
            domain: 'priority.invalid', field: 'nameservers', before: ['ns1.old.invalid'],
            after: ['ns1.new.invalid'], kind: 'infrastructure_changed', tone: 'warn',
          },
          {
            domain: 'other.invalid', field: 'availability', before: 'available',
            after: 'registered', kind: 'new_registration', tone: 'danger',
          },
        ],
      },
      {
        checkedAt: NOW, mode: 'deep', resultCount: 2,
        conclusiveCount: 2, changeCount: 2, omittedChanges: 3, changes: [
          {
            domain: 'priority.invalid', field: 'hasMx', before: false,
            after: true, kind: 'mail_activated', tone: 'warn',
          },
          {
            domain: 'priority.invalid', field: 'riskScore', before: 20,
            after: 80, kind: 'high_risk', tone: 'danger',
          },
        ],
      },
    ],
  };
  await seed(page, { Priority: retained });

  await openWatchlist(page, 'Priority');
  const history = page.locator('.history');
  await history.getByLabel('History focus').selectOption('priority.invalid');

  const domainHistory = history.locator('.domain-history');
  await expect(domainHistory.getByRole('heading', { name: 'priority.invalid' })).toBeVisible();
  await expect(domainHistory).toContainText('Retained watchlist window');
  await expect(domainHistory).toContainText('Material changes');
  await expect(domainHistory).toContainText('Delegation');
  await expect(domainHistory).toContainText('Mail');
  await expect(domainHistory).toContainText('Risk');
  await expect(domainHistory.getByRole('img', { name: 'Domain check history with 2 checks and 3 evidence categories' })).toBeVisible();
  await expect(domainHistory).not.toContainText('other.invalid');
  await expect(domainHistory).toContainText('does not prove this domain was included in every check');
  await expect(domainHistory).toContainText('cannot be attributed reliably to this domain');

  await page.setViewportSize({ width: 360, height: 740 });
  await expectNoHorizontalOverflow(page);

  await domainHistory.getByRole('button', { name: 'Open case' }).click();
  await expect(page).toHaveURL(/\/cases\?case=/u);
  await expect(page.getByRole('navigation', { name: 'Main destinations' }).getByRole('link', { name: 'Cases', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('article.case-detail')).toContainText('priority.invalid');
  await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('Watchlist history remains separately attributed');
  const returnLink = page.getByRole('link', { name: 'Return to Watchlist history' });
  const returnHref = await returnLink.getAttribute('href');
  expect(returnHref).toMatch(/^\/monitor\?view=watchlists&watchlist-return=[a-f0-9-]+$/u);
  await page.goBack();
  const selectedHeading = domainHistory.getByRole('heading', { name: 'priority.invalid' });
  await expect(selectedHeading).toBeFocused();
  await expect(history.getByLabel('History focus')).toHaveValue('priority.invalid');
  await domainHistory.getByRole('button', { name: 'Open case' }).click();
  await returnLink.click();
  await expect(selectedHeading).toBeFocused();
  await page.reload();
  await expect(page.getByRole('button', { name: 'History', exact: true }).first()).toBeVisible();
  await expect(domainHistory).toHaveCount(0);
});
