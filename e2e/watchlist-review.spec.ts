import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { inboxReviewControls, openConsoleView, openInboxReview, openWatchlist, savedWatchlist } from './console-navigation';
import { expect, test } from './fixtures';
import {
  currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, failNextBrowserLocalManifestWrite, migrateLegacyBrowserData,
  readBrowserLocalCollection, runBulkScan, selectBulkResultView, useTheme,
} from './helpers';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { appendWatchlistScan, normalizeWatchlistEntry, watchlistOutstanding, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { applyReviewedHostedWatchlistRestore, planHostedWatchlistRestore, type WatchlistCollection } from '../packages/workspace/watchlist-store.mts';
import { noisyWatchlistRows, saveWatchlistRows } from './watchlist-storage-fixtures';
import { holdPageSave, routeLargeSaveWorkers, type LargeSaveWorker } from './local-worker-fixtures';
import { SCHEDULED_MONITOR_PROTOCOL_VERSION, unwrapScheduledMonitorCommand } from '../packages/monitoring/scheduled-monitor-command.mts';
import { reviewScheduledWatchlistChanges, createScheduledWatchlist, emptyScheduledMonitorState } from '../packages/monitoring/scheduled-monitor-model.mts';

const START = Date.UTC(2026, 8, 1);
const at = (check: number) => new Date(START + check * 3_600_000).toISOString();
const CHANGED = 'name-17.example', SHARED = 'name-03.example';
const NAMES = Array.from({ length: 40 }, (_, index) => `name-${String(index).padStart(2, '0')}.example`);
const row = (domain: string, check: number, overrides: Record<string, unknown> = {}) => ({
  domain, scanDepth: 'deep', observedAt: at(check), availability: 'registered', registrarName: 'Example Registrar', registrationSource: 'rdap',
  nameservers: ['ns1.example.net', 'ns2.example.net'], createdDate: '2026-01-01', expiryDate: '2027-01-01',
  hasMx: false, hasSpf: false, hasDmarc: false, activityStatus: 'parked', pageTitle: 'Parked', hasPasswordField: false, riskScore: 10, riskModelVersion: 2,
  webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' }, mutationTypes: [], ...overrides,
});
const append = (entry: WatchlistEntry | null, rows: object[], check: number, mode = 'deep') =>
  normalizeWatchlistEntry(appendWatchlistScan(entry, rows, { checkedAt: at(check), mode }).entry);

/** Forty names, one change on the third check, then more quiet checks than the history keeps. */
function monthAway(): WatchlistEntry {
  let entry = append(null, NAMES.map(domain => row(domain, 0)), 0);
  for (let check = 1; check <= 16; check++) {
    entry = append(entry, NAMES.map(domain => row(domain, check, domain === CHANGED && check >= 3 ? { hasMx: true, hasPasswordField: true, pageTitle: `Sign in ${'to continue '.repeat(12)}` } : {})), check);
  }
  return entry;
}

test('timeline links restore local lists and clear a stale selection for a missing list', async ({ page }) => {
  const lists = { Alpha: append(null, [row(CHANGED, 0)], 0), Beta: append(null, [row(SHARED, 1)], 1) };
  await seed(page, lists, '/monitor?view=watchlists&watchlist=Alpha');
  await expect(page.getByRole('heading', { name: 'History of Alpha' })).toBeVisible();
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const local = page.getByRole('button', { name: 'Local lists', exact: true });
  await expect(local).toHaveAttribute('aria-pressed', 'false');
  await openConsoleView(page, 'timeline');
  await page.getByRole('link', { name: 'Open Watchlist · Beta' }).first().click();
  await expect(local).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#watchlist-history')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'History of Beta' })).toBeVisible();

  await openConsoleView(page, 'timeline');
  // Follow a previously shared link whose local list no longer exists.
  const link = page.getByRole('link', { name: 'Open Watchlist · Alpha' }).first();
  await link.evaluate(anchor => anchor.setAttribute('href', '/monitor?view=watchlists&watchlist=Removed'));
  await link.click();
  await expect(page.locator('#missing-watchlist')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'History of Beta' })).not.toBeVisible();
});

function countCollection(page: Page) {
  let count = 0;
  page.on('request', request => { if (/\/api\/(?:lookup|bulk|discover)/u.test(request.url())) count += 1; });
  return () => count;
}

async function seed(page: Page, watchlists: Record<string, WatchlistEntry>, destination: string, profiles: readonly object[] = []) {
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { watchlists }),
    ...(profiles.length ? { 'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore(profiles) } : {}),
  }, { clearStorage: true, destination });
}

const waitingPanel = (page: Page) => page.getByRole('region', { name: 'Changes awaiting review' });
const savedEntry = async (page: Page, minimumRevision?: number) =>
  (await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1, ...(minimumRevision === undefined ? {} : { minimumRevision }) }));

test('a change found weeks ago leads the Dashboard and stays in its watchlist until it is reviewed', async ({ page }, testInfo) => {
  const collected = countCollection(page);
  await page.clock.setFixedTime(at(20));
  await seed(page, { Review: monthAway() }, '/dashboard');
  const attention = page.getByRole('region', { name: 'Attention needed', exact: true });
  const first = attention.getByRole('listitem').first();
  await expect(first).toContainText(CHANGED);
  await expect(attention.getByRole('listitem')).toHaveCount(1);
  await first.getByRole('link').first().click();
  await expect(inboxReviewControls(page)).toHaveCount(1);
  await page.getByRole('region', { name: 'Review items', exact: true }).getByRole('link', { name: 'Open Watchlist', exact: true }).click();

  await expect(page.getByRole('tab', { name: /^Watchlists/u })).toHaveAttribute('aria-selected', 'true');
  const panel = waitingPanel(page), heading = panel.getByRole('heading', { name: CHANGED, exact: true });
  await expect(heading).toBeFocused();
  await expect(panel).toContainText('1 domain needs a review.');
  const changes = panel.locator('.waiting-row');
  await expect(changes).toHaveCount(1);
  await expect(changes).toContainText(/MX\s*No\s*→\s*Yes/u);
  await expect(changes).toContainText('Still the same at the latest check.');
  await expect(savedWatchlist(page, 'Review')).toContainText('1 to review');
  expect((await new AxeBuilder({ page }).include('.outstanding').analyze()).violations).toEqual([]);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`waiting-${theme}-${width}.png`) });
    }
  }

  const before = await savedEntry(page);
  await panel.getByRole('button', { name: `Mark as reviewed: changes to ${CHANGED}` }).focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('status').filter({ hasText: 'marked as reviewed' })).toBeVisible();
  await expect(changes).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: 'Changes awaiting review' })).toBeFocused();
  await expect(savedWatchlist(page, 'Review')).toBeVisible();
  await expect(savedWatchlist(page, 'Review')).not.toContainText('to review');
  const after = await savedEntry(page, before.manifest.revision + 1);
  expect(after.records[0]!.value.results).toEqual(before.records[0]!.value.results);
  expect(after.records[0]!.value.history).toEqual(before.records[0]!.value.history);
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(page.getByText(CHANGED)).toHaveCount(0);
  await page.goto('/monitor?view=inbox&queue=all');
  await expect(inboxReviewControls(page)).toHaveCount(0);
  expect(collected()).toBe(0);
});

test('resolving a change in the inbox also marks exactly that change as reviewed in its watchlist', async ({ page }) => {
  await page.clock.setFixedTime(at(20));
  let entry = monthAway();
  entry = append(entry, NAMES.map(domain => row(domain, 17, domain === CHANGED ? { hasMx: true, hasPasswordField: true, pageTitle: 'Sign in' } : domain === SHARED ? { hasMx: true } : {})), 17);
  await seed(page, { Review: entry }, '/monitor?view=inbox');
  await expect(inboxReviewControls(page)).toHaveCount(2);
  const control = page.getByRole('region', { name: 'Review items', exact: true }).getByRole('button', { name: new RegExp(`^Inspect review: ${CHANGED}`, 'u'), includeHidden: true });
  const item = await openInboxReview(control);
  await item.locator('details.lifecycle-controls > summary').click();
  await item.getByLabel('Review outcome').selectOption('resolved');
  await item.getByLabel('Rationale').fill('The new sign-in page was checked and reported.');
  await item.getByRole('button', { name: 'Record decision' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'also marked as reviewed in the watchlist' })).toBeVisible();
  await expect(inboxReviewControls(page)).toHaveCount(1);
  const queues = page.getByRole('group', { name: 'Review queue' });
  await queues.getByRole('button', { name: /^Reviewed/u }).click();
  await expect(queues.getByRole('button', { name: /^Reviewed/u }), 'the first click after a decision opens the queue').toHaveAttribute('aria-pressed', 'true');
  await expect(inboxReviewControls(page)).toHaveCount(1);
  await expect(control).toHaveCount(1);
  await openConsoleView(page, 'watchlists');
  await expect(savedWatchlist(page, 'Review')).toContainText('1 to review');
  await openWatchlist(page, 'Review', 'Review changes');
  await expect(waitingPanel(page).locator('.waiting-row')).toHaveCount(1);
  await expect(waitingPanel(page)).toContainText(SHARED);
});

test('reviewing a change further down the list keeps the confirmation and the next domain in view', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const names = NAMES.slice(0, 12);
  const first = append(null, names.map(domain => row(domain, 0)), 0);
  const entry = append(first, names.map(domain => row(domain, 1, { hasMx: true, hasSpf: true, hasDmarc: true })), 1);
  await seed(page, { Review: entry }, '/monitor?view=watchlists');
  await openWatchlist(page, 'Review', 'Review changes');
  const panel = waitingPanel(page), headings = panel.locator('.waiting-row h4');
  await expect(headings).toHaveCount(names.length);
  for (const index of [5, 10]) {
    const before = await headings.allTextContents();
    const mark = panel.getByRole('button', { name: `Mark as reviewed: changes to ${before[index]}`, exact: true });
    await mark.focus();
    await page.keyboard.press('Enter');
    const saved = panel.getByRole('status').filter({ hasText: `The changes to ${before[index]} are marked as reviewed.` });
    const next = panel.getByRole('heading', { name: before[index + 1] ?? before[index - 1]!, exact: true });
    await expect(saved).toBeInViewport({ ratio: 1 });
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport({ ratio: 1 });
    await expect.poll(() => next.evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 1));
    })).toBe(true);
  }
});

test('two Brands review one domain separately, and a stale or failed review changes nothing', async ({ page, context }) => {
  let entry = append(null, [row(SHARED, 0), row(CHANGED, 0)], 0);
  const saved = { priority: 'p1' as const, reason: 'Watch the shared name', changedAt: at(0), reviewDueAt: null };
  entry = normalizeWatchlistEntry({ ...entry, domainMetadata: [{ domain: SHARED, candidate: null, contexts: ['first-brand', 'second-brand'].map(brandProfileId => ({ ...saved, brandProfileId })) },
    { domain: CHANGED, candidate: null, contexts: [{ ...saved, brandProfileId: null, priority: 'p3' }] }] });
  entry = append(entry, [row(SHARED, 1, { hasMx: true }), row(CHANGED, 1, { pageTitle: 'Changed title' })], 1);
  const profile = (id: string, name: string) => ({ id, name, officialDomains: [`${id}.example`], candidateObservations: [], createdAt: at(0), updatedAt: at(0) });
  await seed(page, { Review: entry }, '/monitor?view=watchlists&watchlist=Review', [profile('first-brand', 'First Brand'), profile('second-brand', 'Second Brand')]);
  const rows = waitingPanel(page).locator('.waiting-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText(CHANGED);
  for (const brand of ['First Brand', 'Second Brand']) await expect(rows.filter({ hasText: brand })).toContainText(SHARED);
  const peer = await context.newPage();
  await peer.goto('/monitor?view=watchlists&watchlist=Review');
  await expect(waitingPanel(peer).locator('.waiting-row')).toHaveCount(3);

  const first = (target: Page) => waitingPanel(target).getByRole('button', { name: `Mark as reviewed: changes to ${SHARED}, Brand First Brand` });
  await first(page).click();
  await expect(rows).toHaveCount(2);
  await expect(waitingPanel(page)).toContainText('Second Brand');
  await expect(rows.getByRole('heading').and(page.locator(':focus')), 'focus stays on a waiting domain').toHaveCount(1);
  const stored = await savedEntry(page);
  // The other tab still shows the reviewed change.
  if (await first(peer).count()) {
    await first(peer).click();
    await expect(waitingPanel(peer).getByRole('alert')).toContainText('no review was recorded');
  }
  expect((await savedEntry(page)).manifest.revision).toBe(stored.manifest.revision);
  await peer.close();

  await failNextBrowserLocalManifestWrite(page, 'watchlists');
  const all = waitingPanel(page).getByRole('button', { name: 'Mark the 2 shown here as reviewed' });
  await all.click();
  await expect(waitingPanel(page).getByRole('alert')).toBeVisible();
  await expect(rows).toHaveCount(2);
  await all.click();
  await expect(rows).toHaveCount(0);
  await expect(waitingPanel(page)).toContainText('No recorded change is waiting for a review.');
});

for (const place of ['page', 'worker'] as const) test(`reviews that overlap in two tabs are both kept, and one that comes too late records nothing, when the ${place} makes the change`, async ({ page, context }) => {
  let lists: WatchlistCollection = {};
  // Large enough for the local worker, whose script this tab waits for while the other tab saves.
  for (let hour = 0; hour < 3; hour++) lists = saveWatchlistRows(lists, 'Large', noisyWatchlistRows('large', 400, hour), hour);
  const held: (() => void)[] = [], started: LargeSaveWorker[] = [];
  let slow = false;
  await routeLargeSaveWorkers(page, async (worker, route) => {
    started.push(worker);
    if (slow) await new Promise<void>(resolve => { held.push(resolve); });
    await route.continue();
  });
  const link = '/monitor?view=watchlists&watchlist=Large', peer = await context.newPage();
  await seed(page, lists, link);
  await expect(waitingPanel(page).locator('.waiting-row')).toHaveCount(25);
  await peer.goto(link);
  await expect(waitingPanel(peer).locator('.waiting-row')).toHaveCount(25);
  const [first, second, third, ...others] = await waitingPanel(page).locator('.waiting-row h4').allTextContents() as [string, string, string, ...string[]];
  const row = (target: Page, domain: string) => waitingPanel(target).getByRole('heading', { name: domain, exact: true });
  const review = (target: Page, domain: string) => waitingPanel(target).getByRole('button', { name: `Mark as reviewed: changes to ${domain}`, exact: true }).click();
  const reviewElsewhere = async (domain: string) => { await review(peer, domain); await expect(row(peer, domain)).toHaveCount(0); };
  const status = (hasText: string) => waitingPanel(page).getByRole('status').filter({ hasText });
  const done: string[] = [];
  /** Start a review and hold it after it read the lists, or before its worker can change them. */
  const reviewSlowly = async (domain: string) => {
    let release: () => unknown;
    started.length = 0;
    if (place === 'page') {
      const save = await holdPageSave(page, 'digest');
      await review(page, domain);
      await save.reached();
      expect(started, 'nothing waits for a worker').toEqual([]);
      release = save.release;
    } else {
      // The page changes only the version that it shows. The lists are different after another tab saved them.
      const other = others.shift()!;
      await reviewElsewhere(other);
      done.push(other);
      slow = true;
      await review(page, domain);
      await expect.poll(() => held.length).toBe(1);
      expect(started).toEqual(['preparation']);
      slow = false;
      release = held.pop()!;
    }
    await expect(status('Saving…')).toBeVisible();
    const saving = waitingPanel(page).getByRole('button', { name: `Saving… review for ${domain}`, exact: true });
    await expect(saving).toBeDisabled();
    await expect(saving).toHaveText('Saving…');
    await expect(row(page, domain), 'nothing is said to be reviewed before it is saved').toBeVisible();
    return release;
  };
  const reviewed = async () => watchlistOutstanding((await savedEntry(page)).records[0]!.value).members
    .filter(member => member.reviews.length).map(member => member.domain).sort();

  let release = await reviewSlowly(first);
  await reviewElsewhere(second);
  await release();
  await expect(status(`The changes to ${first} are marked as reviewed.`)).toBeVisible();
  expect(started, 'the lists had changed, so the review was made again from what is stored').toEqual(place === 'page' ? ['preparation'] : ['preparation', 'preparation']);
  done.push(first, second);
  for (const domain of done) await expect(row(page, domain)).toHaveCount(0);
  expect(await reviewed()).toEqual([...done].sort());

  release = await reviewSlowly(third);
  await reviewElsewhere(third);
  const revision = (await savedEntry(page)).manifest.revision;
  await release();
  await expect(waitingPanel(page).getByRole('alert')).toContainText('no review was recorded');
  expect((await savedEntry(page)).manifest.revision).toBe(revision);
  expect(await reviewed()).toEqual([...done, third].sort());
  await peer.close();
});

test('an imported copy keeps the work it cannot account for and never confirms a value that was not checked', async ({ page }) => {
  await page.clock.setFixedTime(at(20));
  const copy = (first: string, changed: string, check: number) => append(append(null, [row(CHANGED, 0, { pageTitle: first }), row(SHARED, 0)], 0),
    [row(CHANGED, check - 1, { pageTitle: changed }), row(SHARED, check)], check);
  const mine = copy('Site A', 'Site B', 3), other = copy('Site C', 'Site B', 3), domains = watchlistOutstanding(other).members;
  const reviewed = { ...other, outstanding: { ...watchlistOutstanding(other), members: domains.map(member => ({ ...member, reviews: [{ brandProfileId: null, reviewedAt: at(4), through: member.n }] })) } };
  await seed(page, { Review: mine }, '/monitor?view=watchlists&watchlist=Review');
  const waiting = waitingPanel(page).locator('.waiting-row'), bring = async (entry: WatchlistEntry) => {
    await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'copy.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(currentBrowserLocalDocument('watchlists', { watchlists: { Review: entry } }))) });
    await expect(page.getByRole('status').filter({ hasText: /^Imported/u })).toBeVisible();
  };
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText('Found by the latest check.');
  await expect(waiting.locator(`time[datetime="${at(2)}"]`)).toHaveCount(1);
  await expect(waiting.locator(`time[datetime="${at(3)}"]`)).toHaveCount(0);
  await bring(normalizeWatchlistEntry(reviewed));
  await expect(waiting).toContainText(/Site A\s*→\s*Site B/u);
  // A newer copy that started from another title says nothing about the change that is waiting here.
  await bring(append(null, [row(CHANGED, 6, { pageTitle: 'Site D' }), row(SHARED, 6)], 6));
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText('The latest check shows a different value');
  await expect(waiting).not.toContainText('Still the same');
  await page.goto('/dashboard');
  await expect(page.getByRole('region', { name: 'Attention needed', exact: true })).toContainText(CHANGED);
});

test('a review date that passes while the page is open brings the domain back until it is moved or cleared', async ({ page }) => {
  await page.clock.install({ time: at(9) });
  let entry = append(null, NAMES.map(domain => row(domain, 0)), 0);
  entry = append(entry, NAMES.map(domain => row(domain, 1)), 1);
  entry = normalizeWatchlistEntry({ ...entry, domainMetadata: entry.domainMetadata.map(item => item.domain === CHANGED
    ? { ...item, contexts: [{ brandProfileId: null, priority: 'p2', reason: 'Renewal decision', changedAt: at(0), reviewDueAt: at(10) }] } : item) });
  await seed(page, { Review: entry }, '/monitor?view=watchlists&watchlist=Review');
  const panel = waitingPanel(page), rows = panel.locator('.waiting-row');
  await expect(panel).toContainText('No recorded change is waiting for a review.');
  await page.clock.fastForward('01:05:00');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Review date reached:');
  await expect(rows).toContainText('Renewal decision');
  await expect(rows.getByRole('button', { name: /as reviewed/u })).toHaveCount(0);
  await rows.getByLabel('Next review date (UTC)').fill('2026-10-01');
  await rows.getByRole('button', { name: `Save date for ${CHANGED}` }).click();
  await expect(rows).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: 'Changes awaiting review' })).toBeFocused();
  const context = (await savedEntry(page)).records[0]!.value.domainMetadata.find(item => item.domain === CHANGED)!.contexts[0]!;
  expect([context.reviewDueAt, context.reason, context.priority]).toEqual(['2026-10-01T00:00:00.000Z', 'Renewal decision', 'p2']);
  await page.clock.fastForward(30 * 86_400_000);
  await expect(rows).toHaveCount(1);
  await rows.getByRole('button', { name: `Clear date for ${CHANGED}` }).click();
  await expect(rows).toHaveCount(0);
});

test('the inbox and the lists agree on what is due when the device clock moves forward, or is set back', async ({ page }) => {
  const from = Date.parse(at(9)), clock = (seconds: number) => page.clock.setFixedTime(from + seconds * 1_000), due = [8, 16, 24, 32, 40];
  await clock(0);
  let entry = append(null, NAMES.map(domain => row(domain, 0)), 0);
  entry = normalizeWatchlistEntry({ ...entry, domainMetadata: entry.domainMetadata.map((item, index) => index < due.length
    ? { ...item, contexts: [{ brandProfileId: null, priority: 'p2', reason: 'Renewal decision', changedAt: at(0), reviewDueAt: new Date(from + due[index]! * 1_000).toISOString() }] } : item) });
  await seed(page, { Review: entry }, '/monitor?view=watchlists&watchlist=Review');
  const rows = waitingPanel(page).locator('.waiting-row'), items = inboxReviewControls(page);
  const saved = await savedEntry(page), dueBy = (seconds: number) => due.filter(time => time <= seconds).length;
  await expect(waitingPanel(page)).toContainText('No recorded change is waiting for a review.');

  await test.step('at each change of view', async () => {
    for (const seconds of [0, 8, 40, 8, 0, 32]) {
      await clock(seconds);
      await openConsoleView(page, 'inbox');
      await expect(items, `the inbox after ${seconds} seconds`).toHaveCount(dueBy(seconds));
      await openConsoleView(page, 'watchlists');
      await expect(rows, `the lists after ${seconds} seconds`).toHaveCount(dueBy(seconds));
    }
  });
  await test.step('in the view that is open, when somebody comes back to the page', async () => {
    for (const [view, shown] of [['watchlists', rows], ['inbox', items]] as const) {
      await openConsoleView(page, view);
      for (const seconds of [40, 8, 24, 0, 40]) {
        await clock(seconds);
        await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
        await expect(shown, `${view} after ${seconds} seconds`).toHaveCount(dueBy(seconds));
      }
      // The last signal of the clock was 8 seconds, but the open view was made at 40 seconds.
      await clock(8);
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
      await clock(40);
      await openConsoleView(page, view === 'inbox' ? 'watchlists' : 'inbox');
      await openConsoleView(page, view);
      await expect(shown).toHaveCount(dueBy(40));
      await clock(8);
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
      await expect(shown, `${view} at a time that the clock showed before`).toHaveCount(dueBy(8));
    }
  });
  expect(await savedEntry(page), 'a view changes no saved time').toEqual(saved);
});

test('a due domain with an undated check is told apart from one that was never checked', async ({ page }) => {
  await page.clock.setFixedTime(at(20));
  let entry = append(null, [row(CHANGED, 0, { observedAt: null }), row(SHARED, 0)], 0);
  entry = append(entry, [row(CHANGED, 1, { observedAt: null, pageTitle: 'Site B' }), row(SHARED, 1)], 1);
  const context = { brandProfileId: null, priority: 'p2', reason: 'Renewal decision', changedAt: at(0), reviewDueAt: at(10) };
  entry = normalizeWatchlistEntry({ ...entry, results: entry.results.filter(item => item.domain !== SHARED),
    domainMetadata: [CHANGED, SHARED].map(domain => ({ domain, contexts: [context] })) });
  await seed(page, { Review: entry }, '/monitor?view=watchlists&watchlist=Review');
  const rows = waitingPanel(page).locator('.waiting-row'), undated = rows.filter({ hasText: CHANGED }), missing = rows.filter({ hasText: SHARED });
  await expect(rows).toHaveCount(2);
  await expect(undated).toContainText('Review date reached:');
  await expect(undated).toContainText('has no recorded observation time');
  await expect(undated).not.toContainText('No check of this domain is saved');
  await expect(missing).toContainText('Review date reached:');
  await expect(missing).toContainText('No check of this domain is saved');
  await expect(missing).not.toContainText('has no recorded observation time');
});

test('a registrar preview names the publisher of every change that it lists', async ({ page }) => {
  await page.clock.setFixedTime(at(20));
  const registrar = (check: number, registrarName: string, registrationSource: string) => [row(CHANGED, check, { registrarName, registrationSource }), row(SHARED, check)];
  let entry: WatchlistEntry | null = null;
  for (const [check, name, source] of [[0, 'Registrar A', 'rdap'], [1, 'Registrar X', 'whois'], [2, 'Registrar B', 'rdap'], [3, 'Registrar Y', 'whois'], [4, 'Registrar X', 'whois']] as const) {
    entry = append(entry, registrar(check, name, source), check);
  }
  await seed(page, { Review: entry! }, '/monitor?view=watchlists&watchlist=Review');
  const reasons = page.getByRole('region', { name: 'Domain watch reasons and priorities' });
  await reasons.getByRole('checkbox', { name: new RegExp(`^${CHANGED}`, 'u') }).check();
  await reasons.getByLabel('New watch reason').fill('Same registrar');
  await reasons.getByRole('radio', { name: 'Choose conditions' }).check();
  await reasons.getByRole('checkbox', { name: /registrar/iu }).check();
  await reasons.getByRole('button', { name: 'Preview selected priority changes' }).click();
  const prompts = reasons.getByRole('region', { name: 'Domain priority change preview' }).locator('details ol > li');
  await expect(prompts).toHaveCount(3);
  const rdap = prompts.filter({ hasText: 'RDAP' }), whois = prompts.filter({ hasText: 'WHOIS' });
  await expect(rdap).toHaveCount(1);
  await expect(rdap).toContainText('Registrar A → Registrar B');
  await expect(rdap).not.toContainText('returned to the earlier value');
  await expect(whois).toHaveCount(2);
  await expect(whois.first()).toContainText('Registrar X → Registrar Y');
  await expect(whois.first()).toContainText('returned to the earlier value');
});

test('a restored check is shown as a return only when it is later than the change that broke the condition', async ({ page }) => {
  await page.clock.setFixedTime(at(20));
  const answer = (check: number, registrarName: string, registrationSource: string) => [row(CHANGED, check, { registrarName, registrationSource })];
  const list = (source: string, restoredAt: number): WatchlistEntry => {
    const start = append(null, answer(0, 'Registrar A', source), 0);
    const context = { brandProfileId: null, priority: 'p3', reason: 'Same registrar', changedAt: at(0), reviewDueAt: null, conditions: [{ id: 'registrar', confirmedAt: at(0), source, value: 'Registrar A' }] };
    const broken = append(normalizeWatchlistEntry({ ...start, domainMetadata: [{ domain: CHANGED, contexts: [context] }] }), answer(3, 'Registrar B', source), 3);
    const lists = { Review: broken };
    return applyReviewedHostedWatchlistRestore(lists, planHostedWatchlistRestore(lists, 'Review', append(null, answer(restoredAt, 'Registrar A', source), restoredAt))).Review!;
  };
  for (const [source, restoredAt, returned] of [['rdap', 2, false], ['whois', 3, false], ['whois', 4, true]] as const) {
    await seed(page, { Review: list(source, restoredAt) }, '/monitor?view=watchlists&watchlist=Review');
    const waiting = waitingPanel(page).locator('.waiting-row'), condition = waiting.getByRole('list', { name: 'Watch conditions' });
    await expect(waiting).toHaveCount(1);
    await expect(condition).toContainText(returned ? 'Stopped holding, then held again' : 'Stopped holding, could not confirm since');
    await expect(condition).toContainText('Registrar B');
    if (!returned) await expect(condition).not.toContainText('then held again');
  }
});

test('a saved condition is previewed against past checks and brings the domain back when it stops holding', async ({ page }, testInfo) => {
  const collected = countCollection(page);
  await page.clock.setFixedTime(at(20));
  let entry = append(null, [row(CHANGED, 0), row(SHARED, 0)], 0);
  entry = append(entry, [row(CHANGED, 1, { hasMx: true, expiryDate: '2028-01-01' }), row(SHARED, 1)], 1);
  entry = append(entry, [row(CHANGED, 2, { expiryDate: '2028-01-01' }), row(SHARED, 2)], 2);
  await seed(page, { Review: entry }, '/monitor?view=watchlists&watchlist=Review');
  const reasons = page.getByRole('region', { name: 'Domain watch reasons and priorities' });
  await reasons.getByRole('checkbox', { name: new RegExp(`^${CHANGED}`, 'u') }).check();
  await reasons.getByLabel('New watch reason').fill('Parked, with no mail server');
  await reasons.getByRole('radio', { name: 'Choose conditions' }).check();
  await reasons.getByRole('checkbox', { name: /^No mail server/u }).check();
  await reasons.getByRole('checkbox', { name: /^Website still parked/u }).check();
  await reasons.getByRole('checkbox', { name: /^Still not registered/u }).check();
  await reasons.getByRole('button', { name: 'Preview selected priority changes' }).click();
  const preview = reasons.getByRole('region', { name: 'Domain priority change preview' });
  await expect(preview).toContainText('Not saved: Still not registered.');
  await expect(preview).toContainText('would still have asked for a review');
  await expect(preview).toContainText('Saved changes these conditions do not cover: Expiry date.');
  expect((await new AxeBuilder({ page }).include('.domain-metadata').analyze()).violations).toEqual([]);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await reasons.screenshot({ path: testInfo.outputPath(`conditions-${theme}-${width}.png`) });
    }
  }
  await preview.getByRole('button', { name: 'Apply reviewed context changes' }).click();
  await expect(reasons.getByRole('status')).toContainText('1 exact domain contexts changed');
  await expect(reasons.getByRole('list', { name: 'Watch conditions' }).getByRole('listitem')).toHaveCount(2);
  const context = (await savedEntry(page)).records[0]!.value.domainMetadata.find(item => item.domain === CHANGED)!.contexts[0]!;
  expect(context.conditions).toEqual([{ id: 'no_mail', confirmedAt: at(2) }, { id: 'parked', confirmedAt: at(2) }]);

  // A later check finds a mail server. The condition leads the panel, and the renewal is still listed.
  const saved = (await savedEntry(page)).records[0]!.value as unknown as WatchlistEntry;
  await seed(page, { Review: append(saved, [row(CHANGED, 3, { hasMx: true, expiryDate: '2028-01-01' }), row(SHARED, 3)], 3) }, '/monitor?view=watchlists&watchlist=Review');
  const waiting = waitingPanel(page).locator('.waiting-row');
  await expect(waiting).toHaveCount(1);
  await expect(waiting.getByRole('list', { name: 'Watch conditions' })).toContainText(/No mail server \(MX\)\s*No longer holds/u);
  await expect(waiting).toContainText('Expiry date');
  await waiting.getByRole('button', { name: `Change watch reason for ${CHANGED}` }).click();
  const reason = reasons.getByLabel('New watch reason');
  await expect(reason).toBeFocused();
  await expect(reason).toHaveValue('Parked, with no mail server');
  await expect(reasons.getByRole('checkbox', { name: /^No mail server/u })).toBeChecked();
  await waiting.getByRole('button', { name: `Mark as reviewed: changes to ${CHANGED}` }).click();
  await expect(waiting).toHaveCount(0);
  expect(collected()).toBe(0);
});

test.describe('shared hosted review', () => {
  // The second review meets a handled 409 from the mocked endpoint.
  test.use({ allowExpectedScheduledMonitor409Noise: true });

test('a hosted review is shared, covers only the shown changes and reloads after a conflict', async ({ page }) => {
  const quiet = (domain: string, check: number, registrarName: string) => ({ domain, scanDepth: 'fast', observedAt: at(check), availability: 'registered', registrationSource: 'rdap', registrarName, mutationTypes: [] });
  const created = createScheduledWatchlist({ id: 'hosted-watchlist01', name: 'Priority domains', intervalHours: 24, now: at(0),
    entry: { updatedAt: at(0), results: [quiet(SHARED, 0, 'First Registrar'), quiet(CHANGED, 0, 'First Registrar')], baseline: [], history: [] } });
  let entry = append(created.entry as never, [SHARED, CHANGED].map(domain => quiet(domain, 1, 'First Registrar')), 1, 'fast');
  entry = append(entry, [quiet(SHARED, 1.5, 'Second Registrar'), quiet(CHANGED, 2, 'Second Registrar')], 2, 'fast');
  let state = { ...emptyScheduledMonitorState(), watchlists: [{ ...created, entry: entry as never }] };
  const commands: Record<string, unknown>[] = [];
  const response = (extra: object = {}) => {
    const item = state.watchlists[0]!;
    const { domainMetadata: _, ...hosted } = item.entry as unknown as WatchlistEntry;
    return JSON.stringify({ state: { schema: state.schema, version: SCHEDULED_MONITOR_PROTOCOL_VERSION, watchlists: [{ contentToken: `fixture-copy/${commands.length}`, id: item.id, name: item.name, enabled: true, intervalHours: 24, revision: 1, domainCount: 2,
      updatedAt: at(2), nextRunAt: at(26), lastRunAt: at(2), status: 'idle', lastError: null, prunedHistoryEvents: 0, entry: hosted, progress: null }] },
    capacity: { version: 1, triggerIntervalMinutes: 5, lookupLimitPerInvocation: 2, theoreticalLookupsPerWeek: 4032, admittedLookupsPerWeek: 3024, projectedLookupsPerWeek: 14,
      remainingLookupsPerWeek: 3010, utilizationPercent: 0.46, reservePercent: 25 }, recovery: null, ...extra });
  };
  await page.route('**/api/capabilities', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, runtime: 'netlify', authoritative: true,
    features: [{ id: 'scheduled_monitoring', status: 'supported', execution: 'worker', scanModes: ['fast'] }], controls: null, limitations: [] }) }));
  await page.route('**/api/scheduled-monitor', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: response() });
    const command = unwrapScheduledMonitorCommand(route.request().postDataJSON()) as { action: string; id: string; reviews: { domain: string; token: string }[] };
    commands.push(command);
    try { state = reviewScheduledWatchlistChanges(state, command.id, command.reviews, at(3)) as typeof state; }
    catch { return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'These changes were updated or reviewed after they were opened. Refresh them; no review was recorded.', errorCode: 'SCHEDULED_MONITOR_PRECONDITION_FAILED' }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: response({ action: 'reviewed', id: command.id }) });
  });
  await page.goto('/monitor?view=watchlists');
  await page.getByRole('button', { name: 'Scheduled checks', exact: true }).click();
  const hosted = page.getByRole('region', { name: 'Scheduled watchlists' });
  await hosted.getByText('Changes awaiting review: 2 domains').click();
  const panel = waitingPanel(page), rows = panel.locator('.waiting-row');
  await expect(rows).toHaveCount(2);
  await expect(panel).toContainText('applies to everyone signed in to this deployment');
  for (const [domain, checked] of [[SHARED, 1.5], [CHANGED, 2]] as const) {
    await expect(rows.filter({ hasText: domain }).locator(`time[datetime="${at(checked)}"]`)).toHaveCount(1);
  }
  // The hosted copy names the change that both domains share, but offers no decision for the pair.
  const group = panel.getByRole('region', { name: 'Shared changes', exact: true }).getByRole('listitem');
  await expect(group).toHaveCount(1);
  await expect(group).toContainText('Second Registrar');
  await group.getByRole('button', { name: /^Compare [\d,]+ domains:/u }).click();
  const comparison = panel.locator('.comparison');
  await expect(comparison).toContainText('First Registrar');
  await expect(comparison.getByRole('button')).toHaveText(['Show all waiting changes']);
  expect(commands).toEqual([]);
  await comparison.getByRole('button').click();
  await expect(rows).toHaveCount(2);
  await panel.getByRole('button', { name: `Mark as reviewed: changes to ${SHARED}` }).click();
  await expect(rows).toHaveCount(1);
  await expect(panel.getByRole('status').filter({ hasText: 'marked as reviewed' })).toBeVisible();
  expect(Object.keys(commands[0]!).sort()).toEqual(['action', 'id', 'reviews']);
  expect(watchlistOutstanding(state.watchlists[0]!.entry as never).members.filter(member => member.reviews.length).map(member => member.domain)).toEqual([SHARED]);

  // Someone else reviews the other change before this page does.
  const member = watchlistOutstanding(state.watchlists[0]!.entry as never).members.find(value => value.domain === CHANGED)!;
  const shown = panel.getByRole('button', { name: `Mark as reviewed: changes to ${CHANGED}` });
  await expect(shown).toBeVisible();
  state = { ...state, watchlists: [{ ...state.watchlists[0]!, entry: { ...(state.watchlists[0]!.entry as object), outstanding: { ...watchlistOutstanding(state.watchlists[0]!.entry as never),
    members: [{ ...member, reviews: [{ brandProfileId: null, reviewedAt: at(3), through: member.n, changedAt: at(2) }] }] } } as never }] };
  await shown.click();
  await expect(panel.getByRole('alert')).toContainText('no review was recorded');
  await expect(rows).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalOverflow(page);
});
});

for (const supplied of [false, true]) test(`a Bulk answer ${supplied ? 'with' : 'without'} an observation time ${supplied ? 'can' : 'cannot'} date or confirm a change in Monitor`, async ({ page }) => {
  let state = 'registered';
  await page.route('**/api/lookup?*', async route => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      ...(supplied ? { observedAt: new Date().toISOString() } : {}),
      availability: { applicable: true, domain, state, confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.goto('/bulk');
  for (const [index, next] of ['registered', 'available', 'available'].entries()) {
    state = next;
    await runBulkScan(page, [CHANGED]);
    await selectBulkResultView(page, 'Review');
    const inspector = page.getByRole('region', { name: 'Review one result' });
    await inspector.getByLabel('Monitor list for the current row').fill('Review');
    await inspector.getByRole('button', { name: 'Save current to Monitor' }).click();
    await expect(inspector.getByRole('status')).toHaveText(index === 1
      ? `Updated Review with ${CHANGED} and recorded 1 material change.` : `Saved ${CHANGED} to Review.`);
  }
  await page.goto('/monitor?view=watchlists&watchlist=Review');
  const change = waitingPanel(page).locator('.waiting-row');
  await expect(change).toHaveCount(1);
  if (supplied) await expect(change).toContainText('Still the same at the latest check.');
  else {
    await expect(change).toContainText(/Time unknown.*could not confirm this/u);
    await expect(change).not.toContainText('Still the same');
  }
  const saved = (await savedEntry(page)).records[0]!.value.results[0]!;
  expect(saved.observedAt).toEqual(expect.any(String));
  expect(saved.observedAtBasis).toBe(supplied ? undefined : 'receipt');
  await page.goto('/monitor?view=inbox&queue=all');
  await expect(inboxReviewControls(page)).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Review items', exact: true })).toContainText(supplied ? /complete/iu : /partial/iu);
});
