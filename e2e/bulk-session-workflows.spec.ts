import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { BULK_SESSION_SCHEMA, BULK_SESSION_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { MAX_BULK_SESSIONS } from '../packages/workspace/bulk-session-model.mts';
import { RISK_MODEL_VERSION } from '../packages/analysis/risk-scoring.mts';
import { richBulkSessionStore } from '../test/bulk-session-fixture.mts';
import { fullWatchlists } from './watchlist-storage-fixtures';
import { packWatchlistStore } from '../packages/workspace/watchlist-store.mts';
import { currentBrowserLocalDocument, currentBulkSessionBrowserStore, expectNoHorizontalOverflow, expectNoHorizontalScrollContainers, holdBrowserLocalTransaction, migrateLegacyBrowserData, openBulkFilters, openBulkOutput, openBulkWorkspaceTools, readBrowserLocalCollection, runBulkScan, selectBulkResultView, useTheme } from './helpers';
import { deleteWatchlist, savedWatchlist } from './console-navigation';

// Saved Bulk sessions, provenance, resumption and cancellation coverage.

test.use({ allowExpectedBulkLookup400Noise: true });

test.beforeEach(async ({ page }) => {
  await page.goto('/bulk');
});

test('clearing filtered selection reaches a selected row beyond the shortlist capacity position', async ({ page }) => {
  const session = richBulkSessionStore(501).sessions[0]!;
  const domain = session.results.at(-1)!.domain;
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]),
    'whois-rdap-shortlist-v1': currentBrowserLocalDocument('shortlist', { entries: [{ domain, savedAt: session.updatedAt, scanDepth: 'deep', availability: 'registered', mutationTypes: [] }] }),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkFilters(page);
  await page.getByRole('combobox', { name: 'Desktop result sort', exact: true }).selectOption('domain');
  await page.getByRole('combobox', { name: /^Order\b/u }).selectOption('1');
  await expect(page.getByText('1 selected in the filtered set')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filtered selection', exact: true }).click();
  await expect(page.getByText('1 selected in the filtered set')).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'shortlist')).records).toHaveLength(0);
});

test('a stale saved-session deletion cannot remove a newer peer revision', async ({ page, context }) => {
  const base = richBulkSessionStore(1).sessions[0]!;
  await migrateLegacyBrowserData(page, { 'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([{ ...base, name: 'Original review' }]) });
  await openBulkWorkspaceTools(page);
  const stale = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Original review', exact: true }) });
  await expect(stale).toBeVisible();
  const peer = await context.newPage();
  try {
    await peer.goto('/bulk'); await openBulkWorkspaceTools(peer);
    await peer.getByRole('article').filter({ has: peer.getByRole('heading', { name: 'Original review', exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
    await peer.getByLabel('Session name').fill('Peer revised review');
    await peer.getByRole('button', { name: 'Update saved session', exact: true }).click();
    await expect(peer.getByRole('status').filter({ hasText: 'Updated Peer revised review.' })).toBeVisible();
    const updated = await readBrowserLocalCollection(peer, 'bulk_sessions', { minimumRecords: 1 });
    page.once('dialog', dialog => dialog.accept());
    await stale.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /changed|deleted/u })).toBeVisible();
    expect(await readBrowserLocalCollection(page, 'bulk_sessions')).toEqual(updated);
    await page.reload(); await openBulkWorkspaceTools(page);
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Peer revised review', exact: true }) }).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Deleted Peer revised review.' })).toBeVisible();
    expect((await readBrowserLocalCollection(page, 'bulk_sessions')).records).toHaveLength(0);
  } finally { await peer.close(); }
});

test('held domain file reading cannot replace a typed and admitted queue', { tag: '@timing-sensitive' }, async ({ page }) => {
  await page.route('**/api/lookup?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    availability: { applicable: true, domain: 'newer.example', state: 'registered', confidence: 'high' },
    diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  }) }));
  await page.evaluate(() => {
    const state = window as typeof window & { releaseDomainFile?: (value: string) => void; domainFileReleased?: boolean };
    const original = File.prototype.text;
    File.prototype.text = function text() {
      return this.name === 'held-domains.txt' ? new Promise<string>(resolve => {
        state.releaseDomainFile = value => { resolve(value); queueMicrotask(() => { state.domainFileReleased = true; }); };
      }) : original.call(this);
    };
  });
  await page.locator('.queue input[type=file]').setInputFiles({ name: 'held-domains.txt', mimeType: 'text/plain', buffer: Buffer.from('older.example') });
  await page.getByLabel('Domains', { exact: true }).fill('newer.example');
  await page.getByRole('button', { name: 'Scan 1 domain', exact: true }).click();
  await page.evaluate(() => (window as typeof window & { releaseDomainFile?: (value: string) => void }).releaseDomainFile?.('older.example'));
  await expect.poll(() => page.evaluate(() => (window as typeof window & { domainFileReleased?: boolean }).domainFileReleased)).toBe(true);
  // The completed run collapses the queue; reopening it shows the typed draft survived.
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await expect(page.getByLabel('Domains', { exact: true })).toHaveValue('newer.example');
  await expect(page.getByText(/Loaded.*held-domains.txt/u)).toHaveCount(0);
  await expect(page.getByText('Completed 1 of 1 lookups.', { exact: true })).toBeVisible();
});

test('saved Bulk results retain admitted targets and mode after next-run draft edits', async ({ page }) => {
  const session = richBulkSessionStore(2).sessions[0]!;
  session.inputDigest = `sha256:${createHash('sha256').update(`${session.mode}\u0000${session.domains.join('\n')}`).digest('hex')}`;
  await migrateLegacyBrowserData(page, { 'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]) });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await page.getByLabel('Domains', { exact: true }).fill('next-draft.example');
  const mode = page.getByRole('radio', { name: 'Fast', exact: true });
  await mode.check();
  await expect(mode).toBeChecked();
  await page.getByRole('button', { name: 'Update saved session', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Updated ${session.name}.` })).toBeVisible();
  const actual = (await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 1 })).records[0]!.value;
  expect(actual.domains).toEqual(session.domains);
  expect(actual.mode).toBe(session.mode);
  expect(actual.inputDigest).toBe(session.inputDigest);
  expect(actual.results.map((row: { domain: string }) => row.domain)).toEqual(session.results.map(row => row.domain));
});

test('queued shortlist add then clear preserves unrelated stored members', { tag: '@timing-sensitive' }, async ({ page }) => {
  const session = richBulkSessionStore(2).sessions[0]!;
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]),
    'whois-rdap-shortlist-v1': currentBrowserLocalDocument('shortlist', { entries: [
      { domain: session.domains[0], savedAt: session.updatedAt, scanDepth: 'deep', availability: 'registered', mutationTypes: [] },
      { domain: 'unrelated.example', savedAt: session.updatedAt, scanDepth: 'deep', availability: 'registered', mutationTypes: [] },
    ] }),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkFilters(page);
  await expect(page.getByText('1 selected in the filtered set')).toBeVisible();
  const release = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Select matched', exact: true }).click();
    await page.getByRole('button', { name: 'Clear filtered selection', exact: true }).click();
  } finally { await release(); }
  await expect.poll(async () => (await readBrowserLocalCollection(page, 'shortlist')).records.map(record => record.value.domain)).toEqual(['unrelated.example']);
  await expect(page.getByText('1 selected in the filtered set')).toHaveCount(0);
});

test('older saved Bulk results cannot replace a later Monitor check', async ({ page }) => {
  const session = richBulkSessionStore(1).sessions[0]!;
  const domain = session.domains[0]!;
  const checkedAt = '2026-08-03T00:00:00.000Z';
  const row = { domain, availability: 'available', scanDepth: 'fast' };
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([{
      ...session, results: session.results.map(record => ({ ...record, observedAt: session.startedAt })),
    }]),
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { Review: {
      updatedAt: checkedAt, results: [row], baseline: [row], history: [],
    } }),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkOutput(page);
  const previous = (await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).records;
  await page.getByLabel('Watchlist name', { exact: true }).fill('Review');
  await page.getByRole('button', { name: 'Save to Monitor', exact: true }).click();
  const review = page.getByRole('region', { name: 'Review Monitor membership' });
  await expect(review).toBeVisible();
  await review.getByRole('button', { name: 'Confirm snapshot replacement', exact: true }).click();
  await expect(review).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'watchlists')).records).toEqual(previous);
  await expect(page.getByText(/already contains a newer check/)).toBeVisible();
});

test('Monitor review conserves scoped membership and rejects stale replacement consent', async ({ page, context }) => {
  const session = richBulkSessionStore(1).sessions[0]!;
  const previous = { updatedAt: session.updatedAt, results: [
    { domain: 'retained-one.example', availability: 'registered', scanDepth: 'fast' },
    { domain: 'retained-two.example', availability: 'registered', scanDepth: 'fast' },
  ], baseline: [], history: [] };
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]),
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { Review: previous }),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkFilters(page);
  await page.getByRole('button', { name: 'Select matched', exact: true }).click();
  await expect(page.getByText('1 selected in the filtered set')).toBeVisible();
  await openBulkOutput(page);
  await page.getByLabel('Watchlist name', { exact: true }).fill('Review');
  await page.getByRole('button', { name: 'Save selected', exact: true }).click();
  const review = page.getByRole('region', { name: 'Review Monitor membership' });
  await expect(review).toContainText('Scoped merge');
  await expect(review).toContainText('Retained current members: 2');
  await expect(review).toContainText('Added current members: 1');
  await expect(review).toContainText('Removed current members: 0');
  await expectNoHorizontalOverflow(page);
  await review.getByRole('button', { name: 'Confirm scoped merge', exact: true }).click();
  await expect(review).toHaveCount(0);
  const merged = (await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).records[0]!.value;
  expect(merged.results.map((row: { domain: string }) => row.domain).sort()).toEqual([...session.domains, 'retained-one.example', 'retained-two.example'].sort());
  expect(merged.history.at(-1)).toMatchObject({ resultCount: 1 });
  await page.getByLabel('Watchlist name', { exact: true }).fill('Review');
  await page.getByRole('button', { name: 'Save to Monitor', exact: true }).click();
  await expect(review).toContainText('Full snapshot replacement');
  await expect(review).toContainText('Removed current members: 2');
  const peer = await context.newPage();
  try {
    await peer.goto('/monitor?view=watchlists');
    peer.once('dialog', dialog => dialog.accept());
    await deleteWatchlist(peer, 'Review');
    await expect.poll(async () => (await readBrowserLocalCollection(peer, 'watchlists')).records.length).toBe(0);
    await review.getByRole('button', { name: 'Confirm snapshot replacement', exact: true }).click();
    await expect(page.locator('.save-watchlist').getByRole('status')).toContainText('changed after review');
    expect((await readBrowserLocalCollection(page, 'watchlists')).records).toHaveLength(0);
  } finally { await peer.close(); }
});

test('Monitor review says that a save would be refused, does not offer it, and keeps the saved lists', async ({ page }) => {
  const session = richBulkSessionStore(1).sessions[0]!;
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]),
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', packWatchlistStore(fullWatchlists())),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkOutput(page);
  const before = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  await page.getByLabel('Watchlist name', { exact: true }).fill('One more');
  await page.getByRole('button', { name: 'Save to Monitor', exact: true }).click();
  const review = page.getByRole('region', { name: 'Review Monitor membership' });
  await expect(review.getByRole('status')).toContainText('This save would be refused.');
  for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 844 }); await expectNoHorizontalOverflow(page); }
  await expect(review.getByRole('button', { name: 'Confirm snapshot replacement', exact: true })).toBeDisabled();
  await review.getByRole('button', { name: 'Cancel Monitor save', exact: true }).click();
  await expect(review).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'watchlists')).toEqual(before);
});

test('confirmed Monitor replacement survives reload and prepares only the reviewed active members', async ({ page }) => {
  const session = richBulkSessionStore(1).sessions[0]!;
  const rows = ['removed-one.example', 'removed-two.example'].map(domain => ({ domain, availability: 'registered', scanDepth: 'fast' }));
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]),
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { Review: {
      updatedAt: session.updatedAt, results: rows, baseline: rows, history: [],
      domainMetadata: [{ domain: 'candidate-only.example', contexts: [], candidate: null }],
    } }),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkOutput(page);
  await page.getByLabel('Watchlist name', { exact: true }).fill('Review');
  await page.getByRole('button', { name: 'Save to Monitor', exact: true }).click();
  const review = page.getByRole('region', { name: 'Review Monitor membership' });
  await expect(review).toContainText('Removed current members: 3');
  await expect(review).toContainText('Added current members: 1');
  await review.getByRole('button', { name: 'Confirm snapshot replacement', exact: true }).click();
  await expect(review).toHaveCount(0);
  const saved = (await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).records[0]!.value;
  expect(saved.domainMetadata.map(row => row.domain)).toEqual(session.domains);
  expect(saved.results.map(row => row.domain)).toEqual(session.domains);
  await page.goto('/monitor?view=watchlists');
  await page.reload();
  const row = savedWatchlist(page, 'Review');
  await expect(row).toContainText(/1\s*domain/u);
  await row.getByRole('button', { name: 'Rescan in Bulk' }).click();
  await expect(page).toHaveURL(/\/bulk\?source=watchlist&handoff=[0-9a-f]{32}$/u);
  await expect(page.getByLabel('Domains', { exact: true })).toHaveValue(session.domains.join('\n'));
});

test('reviews capacity before saving and invalidates consent when another tab changes the affected records', async ({ page, context }) => {
  const base = richBulkSessionStore(1).sessions[0]!;
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore(Array.from({ length: MAX_BULK_SESSIONS }, (_, index) => ({
      ...base, id: `retained-${index}`, name: `Retained session ${index}`,
      updatedAt: new Date(Date.parse(base.updatedAt) + index * 1_000).toISOString(),
    }))),
  });
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain: 'new.example', state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }),
  }));
  await runBulkScan(page, ['new.example']);
  await openBulkWorkspaceTools(page);
  const before = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: MAX_BULK_SESSIONS });
  await page.getByLabel('Session name').fill('New retained review');
  await page.getByRole('button', { name: 'Save current session', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Review storage changes', exact: true });
  await expect(preview.getByRole('heading')).toBeFocused();
  await expect(preview.getByRole('list')).toContainText('Retained session 0');
  expect(await readBrowserLocalCollection(page, 'bulk_sessions')).toEqual(before);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await page.setViewportSize({ width: 320, height: 700 });
    await expectNoHorizontalOverflow(page);
    await expect(preview.getByRole('button', { name: 'Cancel save' })).toBeVisible();
  }
  const downloadEvent = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Export before saving' }).click();
  const downloaded = await downloadEvent;
  const archive = JSON.parse(await readFile((await downloaded.path())!, 'utf8'));
  expect(archive.sessions).toHaveLength(MAX_BULK_SESSIONS);
  await preview.getByRole('button', { name: 'Cancel save' }).click();
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save current session', exact: true })).toBeFocused();
  expect(await readBrowserLocalCollection(page, 'bulk_sessions')).toEqual(before);
  await page.getByRole('button', { name: 'Save current session', exact: true }).click();
  await expect(preview.getByRole('list')).toContainText('Retained session 0');

  const peer = await context.newPage();
  try {
    await peer.goto('/bulk');
    await openBulkWorkspaceTools(peer);
    await peer.getByRole('article').filter({ has: peer.getByRole('heading', { name: 'Retained session 0', exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
    await peer.getByLabel('Session name').fill('Peer revision');
    await peer.getByRole('button', { name: 'Update saved session', exact: true }).click();
    await expect(peer.getByRole('status').filter({ hasText: 'Updated Peer revision.' })).toBeVisible();
    const changed = await readBrowserLocalCollection(peer, 'bulk_sessions', { minimumRevision: before.manifest.revision + 1 });
    await page.bringToFront();
    await preview.getByRole('button', { name: 'Remove listed sessions and save' }).click();
    await expect(preview.getByRole('list')).toContainText('Retained session 1');
    await expect(preview.getByRole('list')).not.toContainText('Retained session 0');
    expect(await readBrowserLocalCollection(page, 'bulk_sessions')).toEqual(changed);
    await preview.getByRole('button', { name: 'Remove listed sessions and save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved New retained review. Removed 1 reviewed session.' })).toBeVisible();
    const after = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRevision: changed.manifest.revision + 1 });
    expect(after.records).toHaveLength(MAX_BULK_SESSIONS);
    expect(after.records.some((record) => record.value.name === 'Peer revision')).toBe(true);
    expect(after.records.some((record) => record.value.id === 'retained-1')).toBe(false);
    expect(after.records.some((record) => record.value.name === 'New retained review')).toBe(true);
  } finally { await peer.close(); }
});

test('saves compact Bulk sessions, restores them after reload, and compares later observations', async ({ page }) => {
  let availability = 'registered';
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: availability,
          confidence: 'high',
          registrant: { email: 'must-not-persist@priority.invalid' },
        },
        diagnostics: {
          version: 7,
          rdap: { status: availability === 'registered' ? 'complete' : 'not_found' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  await runBulkScan(page, ['priority.invalid']);
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Baseline review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Baseline review.' })).toBeVisible();

  availability = 'available';
  await page.getByRole('button', { name: 'Scan again', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Completed 1 of 1 lookups.' })).toBeVisible();
  await page.getByLabel('Session name').fill('Later review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Later review.' })).toBeVisible();

  const stored = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 2 });
  expect(stored.records).toHaveLength(2);
  expect(JSON.stringify(stored.records)).not.toContain('must-not-persist@priority.invalid');
  const baseline = stored.records.find((record) => record.value.name === 'Baseline review')?.value;
  expect(baseline?.profileContext).toEqual({
    sourceState: 'ready',
    activeProfileId: null,
    profileUpdatedAt: null,
    limitation: '',
  });
  expect(baseline?.results[0]).toMatchObject({
    risk: 6,
    riskModelVersion: RISK_MODEL_VERSION,
    trusted: null,
    faviconMatch: null,
    faviconNearMatch: null,
    reusesOfficialAssets: null,
    idnReferenceMatch: null,
    pageBaselineMatch: null,
    hasActiveBrandProfile: false,
  });
  expect(baseline?.results[0]?.riskFactors).toContainEqual({
    label: 'Base context for “registered”',
    points: 6,
  });

  await page.getByText('Compare two saved sessions', { exact: true }).click();
  await page.getByLabel('Baseline', { exact: true }).selectOption({ label: 'Baseline review' });
  await page.getByLabel('Later session', { exact: true }).selectOption({ label: 'Later review' });
  await expect(page.getByText('Saved availability values: registered vs available (observation order unknown).')).toBeVisible();
  await expect(page.getByText('Registration: registered → available')).toHaveCount(0);
  await expect(page.getByText(/with no comparable differences recorded/)).toBeVisible();
  await expect(page.getByText(/source-state change may reflect collection availability/i)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await openBulkWorkspaceTools(page);
  await expectNoHorizontalOverflow(page);
  await expectNoHorizontalScrollContainers(page.getByRole('region', { name: 'Saved Bulk sessions' }));

  await page.reload();
  await openBulkWorkspaceTools(page);
  await expect(page.getByRole('heading', { name: 'Saved Bulk sessions' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Baseline review' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Later review' })).toBeVisible();
  await page.locator('article').filter({ hasText: 'Baseline review' }).getByRole('button', { name: 'Load' }).click();
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await page.getByRole('group', { name: 'Bulk result view' }).getByRole('button', { name: 'List', exact: true }).click();
  const restoredRisk = page.locator('.results-table tbody tr').first().locator('td[data-label="Risk"]');
  await expect(restoredRisk).toContainText('Low priority');
  const factors = restoredRisk.getByRole('button', { name: 'Risk factors for priority.invalid: Low priority', exact: true });
  await expect(factors).toHaveAttribute('aria-expanded', 'false');
  await factors.press('Enter');
  await expect(factors).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('region', { name: /Risk explanation for/u })).toContainText('6/100');
  await expect(page.getByRole('status').filter({ hasText: /Loaded Baseline review/ })).toBeVisible();
});

test('isolates saved-session controls while an active scan owns the result state', async ({ page }) => {
  let releaseLookup = () => {};
  const lookupGate = new Promise<void>((resolve) => { releaseLookup = resolve; });
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    if (domain === 'active-review.invalid') await lookupGate;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  await runBulkScan(page, ['saved-review.invalid']);
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Saved review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Saved review.' })).toBeVisible();
  const savedSessions = page.getByRole('region', { name: 'Saved Bulk sessions' });
  const saved = savedSessions.getByRole('article').filter({ hasText: 'Saved review' });

  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await page.locator('#domains').fill('active-review.invalid');
  await page.getByRole('button', { name: 'Scan 1 domain' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Scanning 1 domain…' })).toBeVisible();
  await expect(saved.getByRole('button', { name: 'Load' })).toBeDisabled();
  await expect(saved.getByRole('button', { name: 'Delete' })).toBeDisabled();
  await expect(savedSessions.getByRole('button', { name: 'Export sessions' })).toBeDisabled();

  releaseLookup();
  await expect(page.getByRole('status').filter({ hasText: 'Completed 1 of 1 lookups.' })).toBeVisible();
  await expect(saved.getByRole('button', { name: 'Load' })).toBeEnabled();
  await expect(page.locator('.results-table tbody tr', { hasText: 'active-review.invalid' })).toHaveCount(1);
  await expect(page.locator('.results-table tbody tr', { hasText: 'saved-review.invalid' })).toHaveCount(0);
});

test('resumes only unstarted rows from an explicitly saved partial session', async ({ page }) => {
  const savedAt = '2026-07-28T03:00:00.000Z';
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([{
        id: 'partial-review',
        name: 'Partial review',
        mode: 'fast',
        state: 'partial',
        inputDigest: `sha256:${'a'.repeat(64)}`,
        domains: ['settled.invalid', 'pending.invalid'],
        results: [{
          domain: 'settled.invalid',
          status: 'error',
          availability: 'error',
          confidence: 'unknown',
          registrar: '—',
          activity: '—',
          risk: null,
          opportunity: null,
          mutationTypes: [],
          trusted: null,
          error: 'Earlier lookup failed',
          scanDepth: 'fast',
          nameservers: [],
          faviconMatch: false,
          faviconNearMatch: false,
          reusesOfficialAssets: false,
          hasPasswordField: false,
          riskFactors: [],
          relationship: {
            version: 2,
            nameservers: [],
            ipAddresses: [],
            trackingIdentifiers: [],
            officialAssetHosts: [],
            faviconHash: null,
            faviconPHash: null,
            certificateFingerprint: null,
            truncated: false,
          },
          sourceCoverage: [{ source: 'lookup', state: 'error' }],
        }],
        startedAt: savedAt,
        updatedAt: savedAt,
        completedAt: null,
      }]),
  });
  const requests: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    requests.push(domain);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });

  await openBulkWorkspaceTools(page);
  const saved = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Partial review', exact: true }) });
  await expect(saved).toContainText('Resume keeps 1 recorded row and collects only the 1 unstarted domain.');
  const before = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 1 });
  await saved.getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Loaded Partial review' })).toBeVisible();
  expect(requests).toEqual([]);
  expect(await readBrowserLocalCollection(page, 'bulk_sessions')).toEqual(before);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalOverflow(page);
      await expect(saved.getByRole('button', { name: 'Resume unstarted', exact: true })).toBeEnabled();
      if (captureVisualEvidenceEnabled()) await saved.screenshot({ path: test.info().outputPath(`saved-reuse-${theme}-${width}.png`) });
    }
  }
  await saved.getByRole('button', { name: 'Resume unstarted', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Completed 1 of 1 lookups.' })).toBeVisible();
  expect(requests).toEqual(['pending.invalid']);
  const stored = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 1, minimumRevision: 2 });
  expect(stored.records[0]?.value?.results).toHaveLength(2);
  const priorRow = before.records[0]!.value.results[0];
  const resumedRow = stored.records[0]!.value.results.find(row => row.domain === 'settled.invalid');
  if (!priorRow || !resumedRow) throw new Error('The recorded failed row must exist before and after Resume.');
  const { profileContext: priorProfile, ...priorEvidence } = priorRow;
  const { profileContext: resumedProfile, ...resumedEvidence } = resumedRow;
  expect(resumedEvidence).toEqual(priorEvidence);
  expect(priorProfile.sourceState).toBe('unavailable');
  expect(resumedProfile.sourceState).toBe('unavailable');
  expect(resumedProfile.activeProfileId).toBeNull();
  expect(resumedProfile.profileUpdatedAt).toBeNull();
  expect(resumedProfile.limitation).not.toBe('');
});

test('an unavailable Profile context stays inconclusive in Bulk rows, sessions, CSV, and Monitor actions', async ({ page }) => {
  const requestedDomains: string[] = [];
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    requestedDomains.push(domain);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: {
          applicable: true,
          domain,
          state: 'registered',
          confidence: 'high',
          registrar: { name: 'Example Registrar' },
          faviconHash: 'a'.repeat(64),
          pageTitle: 'Reserved fixture page',
        },
        diagnostics: {
          version: 7,
          rdap: { status: 'complete' },
          whois: { status: 'skipped' },
          availability: { status: 'complete' },
        },
      }),
    });
  });
  await page.goto('/lookup');
  await migrateLegacyBrowserData(page, {}, { destination: '/lookup' });
  await page.evaluate(() => {
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function getItem(name: string) {
      if (this === localStorage && name === 'whois-rdap-active-brand-profile-v1') {
        throw new DOMException('Preference read denied', 'SecurityError');
      }
      return originalGetItem.call(this, name);
    };
  });
  await page.locator('#console-navigation').getByRole('link', { name: /^Bulk/u }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Brand Profile context is unavailable' })).toBeVisible();
  await page.locator('#domains').fill('profile-context.invalid');
  await page.getByRole('button', { name: 'Scan 1 domain' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Completed 1 of 1 lookups.' })).toContainText('profile-derived fields are retained as inconclusive');
  expect(requestedDomains).toEqual(['profile-context.invalid']);

  const row = page.locator('.results-table tbody tr', { hasText: 'profile-context.invalid' });
  await expect(row).toContainText('Brand Profile context unevaluated');
  await expect(row.locator('td[data-label="Risk"]')).toContainText('Inconclusive');
  await expect(row.locator('td[data-label="Risk"]')).toContainText('Excluded from Risk comparison');
  await selectBulkResultView(page, 'Review');
  await page.getByLabel('Monitor list for the current row').fill('Unavailable context review');
  await expect(page.getByRole('button', { name: 'Save current to Monitor' })).toBeDisabled();
  await openBulkOutput(page);
  await expect(page.getByRole('button', { name: 'Save to Monitor' })).toBeDisabled();

  const csvPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const csvPath = await (await csvPromise).path();
  expect(csvPath).not.toBeNull();
  const csv = await readFile(csvPath!, 'utf8');
  expect(csv.split('\n')[0]).toContain('profile_context_state,profile_context_limitation,profile_status');
  expect(csv).toContain('profile-context.invalid,,Latin,false,,registered,high,unavailable');
  expect(csv).toContain('profile-dependent Risk assessment remain inconclusive');
  expect(csv).not.toContain(',official,');
  expect(csv).not.toContain(',allowlisted,');

  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Unavailable profile review');
  await page.getByRole('button', { name: 'Save current session' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Unavailable profile review.' })).toBeVisible();
  const stored = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 1 });
  expect(stored.manifest.schemaVersion).toBe(BULK_SESSION_SCHEMA_VERSION);
  expect(stored.records[0]?.value.profileContext).toMatchObject({ sourceState: 'unavailable' });
  expect(stored.records[0]?.value.results[0]).toMatchObject({
    risk: null,
    riskModelVersion: null,
    riskFactors: [],
    trusted: null,
    faviconMatch: null,
    faviconNearMatch: null,
    reusesOfficialAssets: null,
    idnReferenceMatch: null,
    pageBaselineMatch: null,
    hasActiveBrandProfile: null,
  });

  const exportPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export sessions' }).click();
  const exportPath = await (await exportPromise).path();
  expect(exportPath).not.toBeNull();
  const exported = JSON.parse(await readFile(exportPath!, 'utf8'));
  expect(exported).toMatchObject({ schema: BULK_SESSION_SCHEMA, version: BULK_SESSION_SCHEMA_VERSION });
  expect(exported.sessions[0].profileContext.sourceState).toBe('unavailable');
  expect(exported.sessions[0].results[0].risk).toBeNull();
  expect(exported.sessions[0].results[0].idnReferenceMatch).toBeNull();
});

test('aggregate Monitor saves are atomic when one settled row lacks ready profile provenance', async ({ page }) => {
  const savedAt = '2026-07-29T03:00:00.000Z';
  const readyContext = {
    sourceState: 'ready',
    activeProfileId: null,
    profileUpdatedAt: null,
    limitation: '',
  };
  const unavailableContext = {
    sourceState: 'unavailable',
    activeProfileId: null,
    profileUpdatedAt: null,
    limitation: 'This row requires a local profile-context rescan.',
  };
  const compactRow = (domain: string, profileContext: typeof readyContext | typeof unavailableContext) => ({
    domain,
    status: 'error',
    availability: 'error',
    confidence: 'unknown',
    registrar: '—',
    activity: '—',
    risk: null,
    opportunity: null,
    mutationTypes: [],
    trusted: null,
    error: 'Reserved fixture failure',
    scanDepth: 'fast',
    nameservers: [],
    faviconMatch: profileContext.sourceState === 'ready' ? false : null,
    faviconNearMatch: profileContext.sourceState === 'ready' ? false : null,
    reusesOfficialAssets: profileContext.sourceState === 'ready' ? false : null,
    hasPasswordField: false,
    idnReferenceMatch: profileContext.sourceState === 'ready' ? false : null,
    pageBaselineMatch: profileContext.sourceState === 'ready' ? false : null,
    hasActiveBrandProfile: profileContext.sourceState === 'ready' ? false : null,
    riskFactors: [],
    relationship: {
      version: 2,
      nameservers: [],
      ipAddresses: [],
      trackingIdentifiers: [],
      officialAssetHosts: [],
      faviconHash: null,
      faviconPHash: null,
      certificateFingerprint: null,
      truncated: false,
    },
    sourceCoverage: [{ source: 'lookup', state: 'error' }],
    profileContext,
  });
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([{
        id: 'mixed-profile-context',
        name: 'Mixed profile context',
        mode: 'fast',
        state: 'complete',
        inputDigest: `sha256:${'d'.repeat(64)}`,
        domains: ['ready-row.invalid', 'unavailable-row.invalid'],
        results: [
          compactRow('ready-row.invalid', readyContext),
          compactRow('unavailable-row.invalid', unavailableContext),
        ],
        startedAt: savedAt,
        updatedAt: savedAt,
        completedAt: savedAt,
        profileContext: {
          sourceState: 'mixed',
          activeProfileId: null,
          profileUpdatedAt: null,
          limitation: 'Rows in this saved Bulk session were evaluated under more than one Brand Profile context. Review each row provenance before comparison.',
        },
      }]),
  });

  await openBulkWorkspaceTools(page);
  await page.locator('article', { hasText: 'Mixed profile context' }).getByRole('button', { name: 'Load' }).click();
  await expect(page.locator('.results-table tbody tr')).toHaveCount(2);
  await openBulkOutput(page);
  await page.getByLabel('Watchlist name').fill('Atomic review');
  const saveAll = page.getByRole('button', { name: 'Save to Monitor', exact: true });
  await expect(saveAll).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: '1 result row requires a local rescan' })).toBeVisible();

  await saveAll.evaluate((element) => {
    (element as HTMLButtonElement).disabled = false;
    (element as HTMLButtonElement).click();
  });
  await expect(page.locator('.save-watchlist').getByRole('status')).toContainText('Nothing was saved. 1 target row has unevaluated Brand Profile context');
  expect((await readBrowserLocalCollection(page, 'watchlists')).records).toHaveLength(0);

  await openBulkFilters(page);
  await page.getByRole('button', { name: 'Select matched' }).click();
  await openBulkOutput(page);
  await expect(page.getByText(/1 selected row is excluded because Brand Profile context is unavailable/u)).toBeVisible();
  const saveSelected = page.getByRole('button', { name: 'Save selected', exact: true });
  await expect(saveSelected).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: '1 selected row requires a local rescan' })).toBeVisible();
  await saveSelected.evaluate((element) => {
    (element as HTMLButtonElement).disabled = false;
    (element as HTMLButtonElement).click();
  });
  await expect(page.locator('.save-watchlist').getByRole('status')).toContainText('Nothing was saved. 1 selected row has unevaluated Brand Profile context');
  expect((await readBrowserLocalCollection(page, 'watchlists')).records).toHaveLength(0);
});

test('leaving a paused scan retains every settled result and releases paused workers', async ({ page }) => {
  const domains = Array.from({ length: 13 }, (_, index) => `paused-${index + 1}.example`);
  let releaseDelayed!: () => void;
  const delayed = new Promise<void>((resolve) => { releaseDelayed = resolve; });
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || '';
    if (domain !== domains[0]) {
      await delayed;
      await route.abort('aborted').catch(() => {});
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
        diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
      }),
    });
  });

  await page.locator('#domains').fill(domains.join('\n'));
  await page.getByRole('button', { name: 'Scan 13 domains' }).click();
  await expect(page.getByRole('progressbar', { name: 'Bulk scan progress' })).toHaveAttribute('aria-valuenow', '1');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/ }).click();
  await expect(page).toHaveURL(/\/dashboard$/u);
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  releaseDelayed();
  await page.locator('#console-navigation').getByRole('link', { name: /^Bulk/ }).click();

  await expect(page.locator('#domains')).toHaveValue(domains.join('\n'));
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await expect(page.getByRole('status').filter({ hasText: 'Stopped after 1 of 13 lookups when you left Bulk.' })).toBeVisible();
});

test('a comparison evidence link opens the exact retained row on its page and returns with the comparison focus intact', async ({ page, browserName }, testInfo) => {
  // On macOS, WebKit uses Option–Tab to include every control in native keyboard navigation.
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  // 150 retained results sorted by domain put the second compared result on page 2.
  const session = richBulkSessionStore(150).sessions[0]!;
  const [first, last] = [session.results[0]!.domain, session.results.at(-1)!.domain];
  const entry = (domain: string) => ({ domain, savedAt: session.updatedAt, scanDepth: 'deep', availability: 'registered', mutationTypes: [] });
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]),
    'whois-rdap-shortlist-v1': currentBrowserLocalDocument('shortlist', { entries: [entry(first), entry(last)] }),
  });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkFilters(page);
  await page.getByRole('combobox', { name: 'Desktop result sort', exact: true }).selectOption('domain');
  await page.getByRole('combobox', { name: /^Order\b/u }).selectOption('1');
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Domain comparison\b/u }).click();
  const comparison = page.getByRole('region', { name: 'Two-domain comparison' });
  const show = comparison.getByRole('combobox', { name: 'Show rows' });
  await show.selectOption('differences');
  const opener = comparison.locator('tbody tr[data-state="different"]').first().locator('[data-comparison-opener$=":right"]');
  await expect(opener).toHaveAttribute('href', '#bulk-result-149');
  await opener.focus(); await page.keyboard.press('Enter');

  // The exact row is focused on page 2 of the unchanged sorted list, with the return control as the next Tab stop.
  const row = page.locator('#bulk-result-149');
  await expect(row).toBeFocused();
  await expect(row).toContainText(last);
  await expect(row.getByRole('status')).toHaveText('Shown from the domain comparison on page 2. Filters and sort are unchanged.');
  await expect(page.getByRole('navigation', { name: 'Bulk result pages' })).toContainText('Page 2 of 2');
  await expect(page.getByRole('combobox', { name: 'Desktop result sort', exact: true })).toHaveValue('domain');
  await page.keyboard.press(nextControl);
  const back = row.getByRole('button', { name: 'Return to comparison' });
  await expect(back).toBeFocused();
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await row.screenshot({ path: testInfo.outputPath(`bulk-comparison-target-${width}-${theme}.png`) });
  }
  await back.focus(); await page.keyboard.press('Enter');

  // Return reopens the comparison with Differences still selected and focus on the opener; the list is back on page 1.
  await expect(opener).toBeFocused();
  await expect(show).toHaveValue('differences');
  await selectBulkResultView(page, 'List');
  await expect(page.getByRole('navigation', { name: 'Bulk result pages' })).toContainText('Page 1 of 2');
  await expect(page.getByRole('button', { name: 'Return to comparison' })).toHaveCount(0);

  // The analyst's own sort change returns the list to page 1 while the opened result stays on page 2: the list says
  // where it is and keeps the return, without undoing the sort.
  const sort = page.getByRole('combobox', { name: 'Desktop result sort', exact: true });
  const order = page.getByRole('combobox', { name: /^Order\b/u });
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Domain comparison\b/u }).click();
  await opener.focus(); await page.keyboard.press('Enter');
  await expect(row).toBeFocused();
  await sort.selectOption('registrar');
  const note = page.locator('#bulk-comparison-jump-note');
  await expect(note).toHaveText(`${last} from the domain comparison is on page 2 of the current list.`);
  await expect(page.getByRole('navigation', { name: 'Bulk result pages' })).toContainText('Page 1 of 2');
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Return to comparison' })).toHaveCount(1);
  await expect(sort).toHaveValue('registrar');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await page.getByRole('button', { name: 'Show it on page 2' }).focus(); await page.keyboard.press('Enter');
  await expect(row).toBeFocused();
  await expect(row.getByRole('status')).toHaveText('Shown from the domain comparison on page 2. Filters and sort are unchanged.');

  // Reversing the order swaps the compared pair. Return then reports that the comparison is no longer shown and never
  // focuses the same field's link, which now belongs to the other domain.
  await sort.selectOption('domain');
  await order.selectOption('-1');
  const moved = page.locator('#bulk-result-149');
  await expect(moved.getByRole('status')).toHaveText('Shown from the domain comparison on page 1. Filters and sort are unchanged.');
  await moved.getByRole('button', { name: 'Return to comparison' }).focus(); await page.keyboard.press('Enter');
  const unavailable = page.locator('#bulk-comparison-return-note');
  await expect(unavailable).toBeFocused();
  await expect(unavailable).toHaveText(`The comparison of ${first} and ${last} is no longer shown because the compared results or their order changed. Your filters and sort are unchanged.`);
  await expect(page.locator('[data-comparison-opener]:focus')).toHaveCount(0);
  await expect(order).toHaveValue('-1');
  await expectNoHorizontalOverflow(page);
});

test('a compared result outside the current filters is named, shown only on request, and a replaced result is never opened', async ({ page, browserName }, testInfo) => {
  // On macOS, WebKit uses Option–Tab to include every control in native keyboard navigation.
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const session = richBulkSessionStore(2).sessions[0]!;
  session.results[1] = { ...session.results[1]!, registrar: 'Other Registrar' };
  await migrateLegacyBrowserData(page, { 'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([session]) });
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await openBulkFilters(page);
  const registrar = page.getByRole('combobox', { name: 'Registrar', exact: true });
  await registrar.selectOption({ label: 'Example Registrar' });
  await expect(page.locator('#bulk-result-1')).toHaveCount(0);
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Domain comparison\b/u }).click();
  const comparison = page.getByRole('region', { name: 'Two-domain comparison' });
  await comparison.getByRole('combobox', { name: 'Show rows' }).selectOption('unresolved');
  const opener = comparison.locator('[data-comparison-opener$=":right"]').first();
  await expect(opener).toHaveAttribute('href', '#bulk-result-1');
  await opener.focus(); await page.keyboard.press('Enter');

  // Excluded by the filter: named, nothing else changes, and the row appears only when explicitly requested.
  const note = page.locator('#bulk-comparison-jump-note');
  await expect(note).toBeFocused();
  await expect(note).toHaveText('item0001.example from the domain comparison is outside the current filters. Filters, sort, saved views and the shortlist are unchanged.');
  await expect(page.locator('#bulk-result-1')).toHaveCount(0);
  await page.keyboard.press(nextControl);
  await expect(page.getByRole('button', { name: 'Show only this result' })).toBeFocused();
  await page.keyboard.press('Enter');
  const row = page.locator('#bulk-result-1');
  await expect(row).toBeFocused();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(row.getByRole('status')).toHaveText('Shown on its own from the domain comparison. It is outside the current filters, which are unchanged.');
  await expect(registrar.locator('option:checked')).toHaveText('Example Registrar');
  await row.getByRole('checkbox', { name: 'Mark item0001.example', exact: true }).check();
  for (const [label, state] of [['Mark reviewed', 'reviewed'], ['Defer', 'deferred']] as const) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect.poll(async () => (await readBrowserLocalCollection(page, 'bulk_review')).records.map(record => record.value))
      .toMatchObject([{ kind: 'row', domain: 'item0001.example', state }]);
  }
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`bulk-comparison-outside-${width}-${theme}.png`) });
  }
  await row.focus(); await page.keyboard.press(nextControl);
  await expect(row.getByRole('button', { name: 'Return to comparison' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(opener).toBeFocused();
  await expect(comparison.getByRole('combobox', { name: 'Show rows' })).toHaveValue('unresolved');

  // Replacing the results (here by loading the session again) leaves an open jump bound to the old result: it is reported
  // as no longer present, and the row now at the same position is not marked or focused.
  await opener.focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#bulk-comparison-jump-note')).toBeFocused();
  await openBulkWorkspaceTools(page);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: session.name, exact: true }) }).getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page.locator('#bulk-comparison-jump-note')).toHaveText('The compared result for item0001.example is no longer in the current results, so nothing was opened.');
  await expect(page.getByRole('button', { name: 'Show only this result' })).toHaveCount(0);
  await expect(page.locator('tbody tr').getByRole('button', { name: 'Return to comparison' })).toHaveCount(0);
  // The replaced records are a different comparison, so return reports that instead of focusing a link in it.
  await page.getByRole('button', { name: 'Return to comparison' }).focus(); await page.keyboard.press('Enter');
  const unavailable = page.locator('#bulk-comparison-return-note');
  await expect(unavailable).toBeFocused();
  await expect(unavailable).toHaveText('The comparison of item0000.example and item0001.example is no longer shown because the compared results or their order changed. Your filters and sort are unchanged.');
  await expect(page.locator('[data-comparison-opener]:focus')).toHaveCount(0);
});
