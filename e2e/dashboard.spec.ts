import type { Locator } from '@playwright/test';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, isLookupEndpointUrl, test } from './fixtures';
import { openConsoleSettings, currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, expectOptionTextFits, failBrowserLocalCollectionReads, failBrowserLocalManifestWrites, holdNextBrowserLocalCommitAcknowledgement, migrateLegacyBrowserData, openBrandProfileList, openBulkFilters, openBulkWorkspaceTools, openDashboardSecondaryWorkspaces, readBrowserLocalCollection, reopenDisclosureAtOnce, requiredValue, selectBulkResultView, useTheme } from './helpers';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { WHOISLEUTH_APPLICATION_VERSION } from '../lib/application-version.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { formattedCaseNumber } from '../packages/cases/case-workflow-metadata.mts';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { buildCaseExport } from '../packages/cases/case-storage-model.mts';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { correctionFixture } from '../test/case-delivery-correction-fixture.mts';
import { caseDeliveryKey } from '../packages/cases/case-delivery-comparison.mts';
import { canonicalArtifactJson, sha256ArtifactDigest } from '../frontend/src/lib/analysis/artifact-integrity';
import { createCase as createCaseInBrowser } from './case-test-fixtures';
import { buildWorkspaceArchive, WORKSPACE_ARCHIVE_VERSION, type WorkspaceArchiveDocument } from '../frontend/src/lib/analysis/workspace-archive';
import { richSourceQualifiedBulkSessionStore } from '../test/bulk-session-fixture.mts';
import { BULK_SESSIONS_COLLECTION } from '../frontend/src/lib/browser-local-data-definitions';
import { downloadWorkspaceArchive, downloadEncryptedWorkspaceArchive, reviewWorkspaceBackup, workspaceArchivePreview, workspaceArchiveRegion, workspaceArchiveSections, workspaceArchiveStatus } from './workspace-backup';
import { caseRecord, DASHBOARD_FIXTURE_TIME as NOW, seedArchiveWorkspace, UNRELATED_STORAGE_FIXTURE } from './dashboard-fixtures';
import { caseStoreAtCapacity } from '../test/workspace-backup-capacity-fixture.mts';

test('Dashboard reviews selected saved formats locally before opening their dedicated previews', async ({ page }, testInfo) => {
  const retained = createCase({ domain: 'already-saved.example' }, NOW);
  const input = createCase({ domain: 'selected-private.example' }, NOW);
  let lookups = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { lookups++; return route.abort(); });
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [retained] } }, { destination: '/dashboard' });
  const reviewFile = page.getByRole('button', { name: 'Review a saved file', exact: true });
  await expect(page.getByRole('heading', { name: 'Saved-work tools', exact: true })).toHaveCount(0);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await reviewFile.scrollIntoViewIfNeeded();
    await expect(reviewFile).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`review-launcher-${width}-${theme}.png`) });
  }
  await reviewFile.focus(); await reviewFile.press('Enter');
  const picker = page.locator('details.saved-file');
  const fileInput = picker.getByLabel('Choose saved file');
  await expect(fileInput).toBeFocused();
  await expect(fileInput).toBeInViewport({ ratio: 1 });
  const choose = async (name: string, payload: Buffer) => fileInput.setInputFiles({ name, mimeType: 'application/json', buffer: payload });
  const json = (value: unknown) => Buffer.from(JSON.stringify(value));
  const before = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records;

  await choose('cases.json', json(buildCaseExport([input], NOW)));
  await expect(picker.getByRole('status')).toContainText('Ordinary Case export');
  const casePreview = picker.getByRole('region', { name: 'Case import preview', exact: true });
  await expect(casePreview).toHaveCount(0);
  await picker.getByRole('button', { name: 'Preview Case export' }).click();
  await expect(casePreview).toContainText('1 new · 0 existing Cases changed · 0 skipped');
  await expect(casePreview).toContainText('Preview only — no changes made');
  await expect(casePreview).toContainText('Case export (JSON)');
  await expect(casePreview.getByText('cases.json', { exact: true })).toBeVisible();
  await expect(casePreview.getByRole('list', { name: 'Cases in this preview' })).toContainText(input.domain);
  await expect(fileInput).toHaveCount(0);
  await casePreview.getByText('See new and changed Cases', { exact: true }).click();
  await expect(casePreview.getByText(`New · ${input.domain} · ${input.id}`, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
  await useTheme(page, 'dark');
  await expect(casePreview.getByText('cases.json', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before);
  await casePreview.getByRole('button', { name: 'Close Case preview' }).click();
  await expect(picker.getByLabel('Choose saved file')).toBeFocused();
  await expect(picker.getByRole('status')).toHaveText('Preview closed. No Cases were changed by this preview.');
  await page.setViewportSize({ width: 1280, height: 900 });
  await useTheme(page, 'light');

  await choose('cases.json', json(buildCaseExport([input], NOW)));
  await picker.getByRole('button', { name: 'Search this Case export without importing' }).press('Enter');
  const closeSearch = picker.getByRole('button', { name: 'Close selected Case search' });
  await expect(closeSearch).toBeFocused();
  await expect(closeSearch).toHaveAttribute('aria-expanded', 'true');
  const corpus = picker.getByRole('region', { name: 'Selected Case export', exact: true });
  await corpus.getByLabel('Search this Case export').fill(input.domain);
  const results = corpus.getByRole('list', { name: 'Local investigation search results', exact: true });
  const selected = results.getByRole('listitem').filter({ has: page.getByRole('heading', { name: input.domain, exact: true }) }).first();
  await selected.getByText('Retained history', { exact: true }).click();
  const history = selected.getByRole('region', { name: 'Retained observation history', exact: true });
  await expect(history).toContainText('Case record update (not a sighting)');
  await expect(history.getByRole('link')).toHaveCount(0);
  await history.getByText('Filter history', { exact: true }).click();
  await history.getByLabel('Record role').selectOption('case_evidence');
  await history.getByRole('button', { name: 'Apply history filters' }).click();
  await expect(history).toContainText('No saved observations match this view');
  await corpus.getByLabel('Search this Case export').fill(retained.domain);
  await expect(results).toHaveCount(0);
  await expect(corpus).toContainText('No indexed saved work matched that search');
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before);
  await closeSearch.press('Enter');
  await expect(corpus).toHaveCount(0);
  await expect(picker.getByRole('button', { name: 'Search this Case export without importing' })).toBeFocused();
  await picker.getByRole('button', { name: 'Clear file review' }).click();

  await choose('private.json', await readFile(resolve('test/fixtures/cli-lookup-v1.json')));
  await expect(picker.getByRole('status')).toContainText('Private CLI Lookup');
  await expect(picker).toContainText('whoisleuth export lookup.json --output evidence.json');
  await expect(picker.getByRole('button', { name: 'Open Lookup replay' })).toHaveCount(0);
  await choose('replay.json', json(buildLookupEvidence({ query: 'replay.example', type: 'domain', registrableDomain: 'replay.example' }, { generatedAt: NOW })));
  await expect(picker.getByRole('status')).toContainText('Lookup replay');
  await expect(picker.getByText('Retained normalised facts', { exact: true })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Open Lookup replay' }).click();
  await expect(picker.getByText('Retained normalised facts', { exact: true })).toBeVisible();
  await picker.getByRole('button', { name: 'Clear file review' }).click();
  await expect(picker.getByText('Retained normalised facts', { exact: true })).toHaveCount(0);

  await choose('backup.json', await readFile(resolve('test/fixtures/case-lifecycle/encrypted-workspace-archive-v1.json')));
  await expect(picker.getByRole('status')).toContainText('Encrypted workspace backup');
  const archive = workspaceArchiveRegion(page);
  await expect(archive).toBeVisible();
  await expect(archive.getByLabel('Backup passphrase', { exact: true })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Open backup review' }).click();
  await expect(workspaceArchiveStatus(page)).toContainText('Encrypted backup selected');
  await expect(archive.getByLabel('Backup passphrase', { exact: true })).toBeVisible();
  await expect(archive.getByRole('button', { name: 'Unlock and review' })).toBeDisabled();
  await expect(workspaceArchivePreview(page)).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before);
  expect(lookups).toBe(0);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await choose('cases.json', json(buildCaseExport([input], NOW)));
  await picker.getByRole('button', { name: 'Preview Case export' }).click();
  const acknowledgement = await holdNextBrowserLocalCommitAcknowledgement(page, 'cases');
  const summary = picker.getByText('Saved file review', { exact: true });
  try {
    await casePreview.getByRole('button', { name: 'Merge reviewed Cases' }).click();
    await acknowledgement.wait();
    // The records are already durable, but the preview has not received the result.
    expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records.map(item => item.value.domain).sort())
      .toEqual([retained.domain, input.domain].sort());
    await summary.press('Enter');
  } finally { await acknowledgement.release(); }
  await expect(picker.getByRole('status')).toContainText('Imported 1 new');
  await summary.press('Enter');
  await expect(fileInput).toHaveCount(0);
});

test('Saved file review ends with its panel, and closing a review leaves focus with an analyst who has moved on', async ({ page }) => {
  const retained = createCase({ domain: 'already-saved.example' }, NOW), input = createCase({ domain: 'selected-private.example' }, NOW);
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [retained] } }, { destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  const picker = page.locator('details.saved-file'), summary = picker.getByText('Saved file review', { exact: true });
  const fileInput = picker.getByLabel('Choose saved file');
  const open = picker.getByRole('button', { name: 'Preview Case export' }), clear = picker.getByRole('button', { name: 'Clear file review' });
  const casePreview = picker.getByRole('region', { name: 'Case import preview', exact: true });
  const choose = async () => {
    await fileInput.setInputFiles({ name: 'cases.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(buildCaseExport([input], NOW))) });
    await expect(open).toBeVisible();
  };
  const expectCleared = async () => {
    await expect(picker).toHaveAttribute('open'); await expect(fileInput).toBeEnabled();
    await expect(open).toHaveCount(0); await expect(casePreview).toHaveCount(0); await expect(clear).toHaveCount(0);
  };
  await summary.press('Enter');
  await choose(); await reopenDisclosureAtOnce(summary);
  await expectCleared();
  await choose(); await open.click(); await expect(casePreview).toContainText('1 new');
  await reopenDisclosureAtOnce(summary);
  await expectCleared();

  // The analyst moves on in the same task, before the page has removed the action.
  const activateAndMoveOn = (action: Locator) => action.evaluate((button: HTMLElement) => {
    button.focus(); button.click(); button.closest('details')!.querySelector('summary')!.focus();
  });
  await choose(); await open.click(); await expect(casePreview).toContainText('1 new');
  await activateAndMoveOn(casePreview.getByRole('button', { name: 'Close Case preview' }));
  await expect(casePreview).toHaveCount(0); await expect(fileInput).toBeVisible(); await expect(summary).toBeFocused();
  await activateAndMoveOn(clear);
  await expect(clear).toHaveCount(0); await expect(summary).toBeFocused();
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records.map(item => item.value.domain)).toEqual([retained.domain]);
});

test('Dashboard verifies a response packet before matching exact saved receipts', async ({ page }, testInfo) => {
  const fixture = correctionFixture();
  const { packet, event } = await fixture.deliver();
  const repeated = await fixture.deliver(fixture.originalId, { category: 'Packet with two recorded receipts' });
  fixture.transition(fixture.originalId, 'submitted', {
    reference: `response-packet-sha256:${repeated.receipt.packetDigestSha256}`,
    responseObjects: repeated.receipt.responseObjects,
    packetReceipt: repeated.receipt,
  });
  const resend = fixture.record.actions.find(item => item.id === fixture.originalId)!.history.at(-1)!;
  expect(resend.id).not.toEqual(repeated.event.id);
  const unsent = await fixture.preparePacket(fixture.originalId, { category: 'Prepared separately' });
  const requests: string[] = [];
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [fixture.record] } }, { destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url());
  });
  await page.getByText('Saved file review', { exact: true }).click();
  const picker = page.locator('details.saved-file');
  const input = picker.getByLabel('Choose saved file');
  const panel = picker.getByRole('region', { name: 'Response packet verification' });
  const match = panel.getByRole('button', { name: 'Match against saved delivery receipts' });
  const link = panel.getByRole('link', { name: 'Open recorded delivery' });
  const matchingDelivery = panel.getByLabel('Matching recorded delivery');
  const anchor = (eventId: string) => `case-response-delivery-${fixture.record.id}:${fixture.originalId}:${eventId}`;
  const href = (eventId: string) => `/cases?case=${fixture.record.id}&section=response#${anchor(eventId)}`;
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  async function select(value: unknown) {
    await input.setInputFiles({ name: 'packet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value, null, 2)) });
    await expect(picker.getByRole('status')).toContainText('Case response packet');
    await expect(panel).toHaveCount(0);
    await picker.getByRole('button', { name: 'Verify response packet' }).click();
    await expect(panel.getByRole('heading')).toBeFocused();
  }

  // Receipts use the canonical packet, not a digest of its on-disk JSON layout.
  await select(packet.json);
  await expect(panel).toContainText('Packet integrity verified');
  await panel.getByText('Read verified packet', { exact: true }).click();
  const contents = panel.getByRole('region', { name: 'Verified packet contents', exact: true });
  await expect(contents).toContainText(packet.json.profile.subject);
  await expect(contents.getByRole('list', { name: 'Incident URLs' })).toContainText(packet.json.incident.abusiveUrls[0]!);
  await expect(contents.getByRole('link')).toHaveCount(0);
  await expect(link).toHaveCount(0);
  await match.focus();
  await match.press('Enter');
  await expect(panel).toContainText('Matches 1 saved delivery receipt');
  await expect(link).toHaveAttribute('href', href(event.id));
  await expect(matchingDelivery).toHaveCount(0);
  for (const width of [320, 390, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await picker.screenshot({ path: testInfo.outputPath(`saved-packet-${width}-${theme}.png`) });
  }

  await select(unsent.json);
  await expect(panel).toContainText('Packet integrity verified');
  await match.click();
  await expect(panel).toContainText('No matching delivery receipt');
  await expect(link).toHaveCount(0);

  await select({ ...packet.json, generatedAt: '2026-09-30T10:00:00.000Z' });
  await expect(panel.getByRole('alert')).toContainText('could not be verified');
  await expect(match).toHaveCount(0);
  await picker.getByRole('button', { name: 'Clear file review' }).click();
  await expect(input).toBeFocused();
  await expect(panel).toHaveCount(0);

  await select(repeated.packet.json);
  await match.click();
  await expect(panel).toContainText('Matches 2 saved delivery receipts');
  await expect(matchingDelivery).toBeVisible();
  await expect(link).toHaveCount(0);
  await matchingDelivery.selectOption(caseDeliveryKey(fixture.originalId, resend.id));
  await expect(link).toHaveAttribute('href', href(resend.id));
  await matchingDelivery.selectOption(caseDeliveryKey(fixture.originalId, repeated.event.id));
  await expect(link).toHaveAttribute('href', href(repeated.event.id));
  await page.setViewportSize({ width: 320, height: 844 });
  await expectNoHorizontalOverflow(page);
  expect(requests).toEqual([]);
  await link.focus();
  await link.press('Enter');
  const selected = page.locator(`[id="${anchor(repeated.event.id)}"]`);
  await expect(selected).toBeFocused();
  await expect(selected).toContainText(repeated.event.occurredAt);
  await expect(selected).toContainText('Local recorded receipt');
  await expect(page.locator(`[id="${anchor(resend.id)}"]`)).not.toBeFocused();
  await expectNoHorizontalOverflow(page);
  if (captureVisualEvidenceEnabled()) await selected.screenshot({ path: testInfo.outputPath('exact-delivery-320-dark.png') });
  await selected.getByRole('button', { name: 'Compare this delivery', exact: true }).press('Enter');
  const comparison = page.getByRole('region', { name: 'Changes since a recorded delivery', exact: true });
  await expect(comparison.getByRole('combobox', { name: 'Recorded delivery', exact: true })).toHaveValue(caseDeliveryKey(fixture.originalId, repeated.event.id));
  const sentFile = comparison.getByLabel('Packet file that was sent (JSON)', { exact: true });
  await expect(sentFile).toBeFocused();
  await expect(sentFile).toBeInViewport({ ratio: 1 });
  await expect(comparison.getByRole('region', { name: 'Claims and evidence' })).toHaveCount(0);
  await page.goto(href('no-longer-retained'));
  await expect(page.getByRole('status').filter({ hasText: 'That recorded delivery is no longer available' })).toBeVisible();
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(before);
});

function watchlistEntry(domain: string) {
  return {
    updatedAt: NOW,
    results: [{ domain, availability: 'registered', scanDepth: 'fast', mutationTypes: [] }],
    baseline: [],
    history: [],
  };
}

function profile(id: string, name: string) {
  return {
    id,
    name,
    officialDomains: [],
    productNames: [],
    tlds: [],
    approvedPartnerDomains: [],
    allowlistedDomains: [],
    allowlistedRegistrars: [],
    dkimSelectors: [],
    trademarkOwner: '',
    trademarkRegistration: '',
    officialFaviconHash: '',
    officialFaviconPHash: '',
    pageBaseline: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

async function seedDashboardAttentionSources(page: import('@playwright/test').Page) {
  const snapshot = (id: string, observedAt: string, technology: string, digest: string) => ({
    id,
    domain: 'attention-source.invalid',
    observedAt,
    savedAt: observedAt,
    complete: true,
    truncated: false,
    technologies: [{ id: technology.toLowerCase().replaceAll(' ', '-'), name: technology, category: 'cms', confidence: 'high' }],
    posture: [{ id: 'https', state: 'observed' }],
    identity: {
      normalizedHtml: digest,
      visibleText: null,
      domStructure: null,
      formStructure: null,
      resourceHosts: null,
      trackingIdentifiers: null,
      faviconHash: null,
    },
    sources: [{ source: 'page', state: 'success' }],
  });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [caseRecord('attention-source-case', 'attention-source.invalid', 'new')],
    },
    'whoisleuth-detection-rules-v1': currentBrowserLocalDocument('detection_rules', {
      rules: [{
        id: 'attention-source-rule',
        name: 'Review new Cases',
        enabled: true,
        match: 'all',
        conditions: [{ field: 'status', operator: 'equals', value: 'new' }],
        riskDelta: 0,
        tag: 'review-source',
      }],
    }),
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', {
      snapshots: [
        snapshot('snapshot-earlier', '2026-07-14T06:00:00.000Z', 'CMS One', 'a'.repeat(64)),
        snapshot('snapshot-later', '2026-07-14T07:00:00.000Z', 'CMS Two', 'b'.repeat(64)),
      ],
    }),
  }, { clearStorage: true });
  await Promise.all([
    readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 }),
    readBrowserLocalCollection(page, 'detection_rules', { minimumRecords: 1 }),
    readBrowserLocalCollection(page, 'website_snapshots', { minimumRecords: 2 }),
  ]);
}

test('Dashboard opens the named saved Bulk session at its results without collecting', async ({ page }) => {
  const store = richSourceQualifiedBulkSessionStore(2);
  const original = store.sessions[0]!;
  const second = {
    ...original, id: 'second-saved-session', name: 'Second saved review',
    domains: ['retained-second.example'], results: [{ ...original.results[0]!, domain: 'retained-second.example' }],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await migrateLegacyBrowserData(page, { [BULK_SESSIONS_COLLECTION.legacyKey]: { ...store, sessions: [original, second] } }, { clearStorage: true, destination: '/dashboard' });
  const sessions = page.getByRole('region', { name: 'Saved Bulk sessions', exact: true });
  await expect(sessions.getByRole('link', { name: /Retained Bulk workload/u })).toBeVisible();
  await expect(sessions.getByRole('link', { name: 'All sessions' })).toHaveAttribute('href', '/bulk#bulk-sessions-title');
  const lookups: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/lookup') lookups.push(request.method());
  });
  await sessions.getByRole('link', { name: /Second saved review/u }).click();
  const heading = page.getByRole('heading', { name: 'Results', exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.getByText('retained-second.example', { exact: true })).toBeVisible();
  await expect(page.getByText('item0000.example', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Scan [0-9]/u })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  const domains = page.getByLabel('Domains', { exact: true });
  await expect(domains).toHaveValue('retained-second.example');
  await domains.fill('unsaved-input.example');
  await openBulkFilters(page);
  const coverage = page.getByRole('combobox', { name: 'Source coverage', exact: true });
  await coverage.selectOption('unrecorded');
  await expect(page.getByText('retained-second.example', { exact: true })).toHaveCount(0);

  async function askToOpenOriginal() {
    await page.getByRole('navigation', { name: 'Main destinations' }).getByRole('link', { name: 'Dashboard' }).click();
    await sessions.getByRole('link', { name: /Retained Bulk workload/u }).click();
    await expect(page.getByRole('button', { name: 'Keep current work' })).toBeVisible();
  }
  await askToOpenOriginal();
  await page.getByRole('button', { name: 'Keep current work' }).click();
  if (!await domains.isVisible()) await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  await expect(domains).toHaveValue('unsaved-input.example');
  await openBulkFilters(page);
  await expect(coverage).toHaveValue('unrecorded');
  await askToOpenOriginal();
  await page.getByRole('button', { name: 'Open saved session' }).click();
  await expect(heading).toBeFocused();
  await expect(page.getByText('item0000.example', { exact: true })).toBeVisible();
  await expect(page.getByText('retained-second.example', { exact: true })).toHaveCount(0);
  await openBulkFilters(page);
  await expect(coverage).toHaveValue('');
  expect(lookups).toEqual([]);
  await expectNoHorizontalOverflow(page);
});

test('a rich 2,000-row Bulk workspace remains readable after saving and plain or encrypted restore', async ({ page }, testInfo) => {
  test.slow();
  const store = richSourceQualifiedBulkSessionStore();
  const startedAt = performance.now();
  const productRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) productRequests.push(url.pathname);
  });
  await migrateLegacyBrowserData(page, { [BULK_SESSIONS_COLLECTION.legacyKey]: store }, { clearStorage: true, destination: '/bulk' });
  const migrated = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 1 });
  expect(migrated.records[0]?.value.results).toHaveLength(2_000);
  expect(migrated.manifest?.source).toBe('legacy-localstorage');
  expect(await page.evaluate((key) => localStorage.getItem(key), BULK_SESSIONS_COLLECTION.legacyKey)).toBe(JSON.stringify(store));
  await openBulkWorkspaceTools(page);
  await page.locator('.session-list article', { hasText: 'Retained Bulk workload' }).getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /Loaded Retained Bulk workload: 2000 of 2000/ })).toBeVisible();
  await openBulkWorkspaceTools(page);
  await page.getByLabel('Session name').fill('Updated retained workload');
  await page.getByRole('button', { name: 'Update saved session', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Updated Updated retained workload.' })).toBeVisible();
  await page.reload();
  const saved = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 1, minimumRevision: 2 });
  expect(saved.records[0]?.value.results).toHaveLength(2_000);
  expect(saved.records[0]?.value.results.at(-1)?.domain).toBe('item1999.example');

  await page.goto('/dashboard');
  const plain = await downloadWorkspaceArchive(page);
  const encrypted = await downloadEncryptedWorkspaceArchive(page, 'Example local archive passphrase');
  expect(JSON.parse(plain.content).sections.bulkSessions.sessions[0].results).toHaveLength(2_000);
  for (const [name, content] of [['plain', plain.content], ['encrypted', encrypted.content]] as const) {
    await migrateLegacyBrowserData(page, {}, { clearStorage: true, destination: '/dashboard' });
    await reviewWorkspaceBackup(page, { name: `${name}-workspace.json`, mimeType: 'application/json', buffer: Buffer.from(content) });
    if (name === 'encrypted') {
      await page.getByLabel('Backup passphrase').fill('Example local archive passphrase');
      await page.getByRole('button', { name: 'Unlock and review' }).click();
    }
    const preview = workspaceArchivePreview(page);
    await expect(preview.getByRole('heading', { name: 'Choose saved data to add' })).toBeVisible();
    await preview.getByRole('button', { name: 'Add selected data' }).click();
    await expect(workspaceArchiveStatus(page)).toContainText('Added backup data');
    await page.goto('/bulk');
    const restored = await readBrowserLocalCollection(page, 'bulk_sessions', { minimumRecords: 1, minimumRevision: 2 });
    expect(restored.records[0]?.value.results).toHaveLength(2_000);
    expect(restored.records[0]?.value.results.at(-1)?.hasDmarc).toBe(true);
    expect(restored.records[0]?.value.results.at(-1)?.profileContext.sourceState).toBe('unavailable');
    expect(restored.records[0]?.value.results.at(-1)?.observedAt).toBe('2026-08-01T01:00:00.000Z');
    expect(restored.records[0]?.value.results.at(-1)?.relationship.sourceEvidence.certificate?.[0]?.status).toBe('partial');
    await openBulkWorkspaceTools(page);
    await page.locator('.session-list article', { hasText: 'Updated retained workload' }).getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /Loaded Updated retained workload: 2000 of 2000/ })).toBeVisible();
    await page.setViewportSize({ width: name === 'plain' ? 1_280 : 390, height: name === 'plain' ? 720 : 844 });
    const theme = name === 'plain' ? 'dark' : 'light';
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expectNoHorizontalOverflow(page);
  }
  await selectBulkResultView(page, 'Analysis');
  await page.getByRole('button', { name: /^Mail exposure\b/u }).click();
  const mail = page.getByRole('region', { name: 'Lookalike mail exposure' });
  await expect(mail.locator('tbody tr')).toHaveCount(2_000);
  await expect(mail.getByRole('link', { name: 'item1999.example', exact: true })).toHaveCount(1);
  const mailGroup = mail.getByRole('button', { name: /2000 Mail with SPF \+ DMARC/u });
  await mailGroup.click();
  await expect(mailGroup).toHaveAttribute('aria-pressed', 'true');
  await expect(mail.locator('tbody tr')).toHaveCount(2_000);
  await expectNoHorizontalOverflow(page);
  await mail.getByRole('heading').scrollIntoViewIfNeeded();
  expect(productRequests.filter((path) => !['/api/session', '/api/capabilities'].includes(path))).toEqual([]);
  await testInfo.attach('bulk-workspace-admission', { body: JSON.stringify({
    rows: 2_000,
    storedBytes: saved.manifest?.serializedBytes,
    plainDownloadBytes: Buffer.byteLength(plain.content),
    encryptedDownloadBytes: Buffer.byteLength(encrypted.content),
    durationMs: performance.now() - startedAt,
  }), contentType: 'application/json' });
  if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath('restored-bulk-mobile.png'), fullPage: false }); }
});

test('the Dashboard waits for every collection and then presents only genuine first-use actions', {
  tag: ['@analyst-journey', '@journey-first-domain-assessment'],
}, async ({ page }) => {
  await page.goto('/dashboard');

  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  const homepage = page.getByRole('navigation', { name: 'Reference', exact: true }).getByRole('link', { name: /^Public homepage/u });
  await expect(homepage).toBeVisible();
  await expect(homepage).toHaveAttribute('href', '/');
  await expect(homepage).toHaveAttribute('target', '_blank');
  await expect(homepage).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByRole('heading', { name: 'Other ways to start' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Try the fictional example/u })).toHaveAttribute('href', '/demo');
  await expect(page.getByRole('textbox', { name: 'Start a lookup' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Start a guided investigation/u })).toBeVisible();
  await expect(page.getByRole('button', { name: /Import existing work/u })).toBeVisible();
  for (const [width, columns] of [[1440, 3], [1000, 2], [390, 1]] as const) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = await page.locator('.getting-started-action').evaluateAll((cards) => cards.map((card) => {
      const box = card.getBoundingClientRect();
      return { top: Math.round(box.top), height: Math.round(box.height) };
    }));
    expect(boxes).toHaveLength(3);
    expect(boxes.filter((box) => box.top === boxes[0]!.top)).toHaveLength(columns);
    expect(new Set(boxes.slice(0, columns).map((box) => box.height)).size).toBe(1);
    await expectNoHorizontalOverflow(page);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole('region', { name: 'Continue a Case', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Continue saved work' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Follow a guided investigation' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Back up or move saved work' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Attention needed', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open saved-work tools' })).toHaveCount(0);
  await page.getByRole('button', { name: /Start a guided investigation/u }).click();
  await expect(page.getByRole('heading', { name: 'Follow a guided investigation' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Back up or move saved work' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Guide' })).toBeVisible();
  await page.getByRole('button', { name: /Import existing work/u }).click();
  await expect(page.getByRole('heading', { name: 'Import a workspace', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download encrypted backup' })).toHaveCount(0);
  await expect(page.locator('.saved-file')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review a saved file', exact: true })).toBeVisible();
});

test('Workspace opens both backup actions from Lookup below the fixed header', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/lookup');
  const settings = await openConsoleSettings(page);
  await settings.getByRole('link', { name: 'Backup and restore' }).press('Enter');
  const title = page.getByRole('heading', { name: 'Back up or move saved work', exact: true });
  await expect(title).toBeInViewport({ ratio: 1 });
  const header = await page.locator('.shell > header').boundingBox();
  expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(header!.height);
  await expect(page.getByRole('button', { name: 'Download encrypted backup' })).toBeEnabled();
  await expect(page.getByLabel('Review backup file', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('the Dashboard keeps review counts neutral rather than implying an outcome in the dark theme', async ({ page }) => {
  await useTheme(page, 'dark');
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [caseRecord('dark-case', 'dark.invalid', 'new')] },
  });
  const review = page.getByRole('region', { name: 'Attention needed', exact: true });
  const metric = page.getByRole('group', { name: 'Review counts' }).getByRole('link', { name: /Open Case$/u }).locator('strong');
  await expect(metric).toHaveText('1');
  await expect(metric).toHaveCSS('color', await review.evaluate(element => getComputedStyle(element).color));
  await expect(review.getByRole('link', { name: 'Open review inbox' })).toBeVisible();
});

test('the Dashboard never classifies an unavailable required collection as empty', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Other ways to start' })).toBeVisible();
  await failBrowserLocalCollectionReads(page, 'analyst_review_state');
  const navigation = page.getByRole('navigation', { name: 'Console' });
  await navigation.getByRole('link', { name: /^Review inbox/u }).click();
  await expect(page).toHaveURL('/monitor');
  await expect(page.getByRole('heading', { name: 'Review inbox', exact: true })).toBeVisible();
  await navigation.getByRole('link', { name: /^Dashboard/u }).click();
  await expect(page).toHaveURL('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();

  await expect(page.getByText(/cannot classify this workspace as empty/iu)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Other ways to start' })).toHaveCount(0);
  await expect(page.getByText(/no work/iu)).toHaveCount(0);
});

for (const unavailableSource of ['detection_rules', 'website_snapshots'] as const) {
  test(`the Dashboard withholds attention counts when ${unavailableSource} cannot be read`, async ({ page }) => {
    await page.goto('/dashboard');
    await seedDashboardAttentionSources(page);
    const attentionMetric = page.getByRole('group', { name: 'Review counts', exact: true })
      .getByRole('link', { name: /3 Need attention/u });
    await expect(page.getByRole('heading', { name: 'Attention needed', exact: true })).toBeVisible();
    await expect(attentionMetric).toBeVisible();
    await expect(page.getByRole('list', { name: 'Items needing attention' })).toContainText('Review custom-rule match for attention-source.invalid');
    await expect(page.getByRole('list', { name: 'Items needing attention' })).toContainText(/attention-source\.invalid: .+ could not be compared/u);

    await page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: /^Bulk/u }).click();
    await expect(page).toHaveURL('/bulk');
    await failBrowserLocalCollectionReads(page, unavailableSource);
    await page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: /^Dashboard/u }).click();

    await expect(page.getByRole('heading', { name: 'Attention summary unavailable' })).toBeVisible();
    await expect(attentionMetric).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Attention needed', exact: true })).toHaveCount(0);
    await expect(page.getByText(/No current Review Item requires attention/u)).toHaveCount(0);
    await expect(page.getByText('The review summary is unavailable. Open the available saved work below.')).toBeVisible();
  });
}

test('the Dashboard opens a retained Brand candidate in the same Review Inbox', async ({ page }) => {
  const { selection } = JSON.parse(await readFile(resolve('test/fixtures/brand-candidate-workflow/candidate-watch-input-v1.json'), 'utf8'));
  const candidate = selection.candidates[0].domain;
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([{
      id: selection.brandProfileId, name: 'Example Brand', officialDomains: ['brand.example'],
      createdAt: NOW, updatedAt: NOW, candidateObservations: selection.candidates,
    }]),
  }, { destination: '/dashboard' });
  const attention = page.getByRole('region', { name: 'Attention needed', exact: true });
  const subject = `Review candidate ${candidate}`;
  const link = attention.getByRole('link', { name: subject, exact: true });
  await expect(link).toBeVisible();
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await link.focus();
  await link.press('Enter');
  await expect(page.getByRole('heading', { name: 'Review inbox', exact: true })).toBeVisible();
  const detail = page.getByRole('region', { name: 'Review inbox', exact: true }).getByRole('heading', { name: subject, exact: true });
  for (const [width, theme] of [[1280, 'light'], [320, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expect(detail).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
});

test('the Console navigation exposes semantic groups without changing link order or mobile keyboard access', {
  tag: [
    '@analyst-journey',
    '@journey-first-domain-assessment',
    '@journey-acquisition-uncertainty-review',
  ],
}, async ({ page, browserName }) => {
  await page.goto('/dashboard');
  const consoleNavigation = page.getByRole('navigation', { name: 'Console' });
  const start = consoleNavigation.getByRole('group', { name: 'Start' });
  const investigate = consoleNavigation.getByRole('group', { name: 'Investigate' });
  const respond = consoleNavigation.getByRole('group', { name: 'Respond' });
  const assure = consoleNavigation.getByRole('group', { name: 'Assure' });
  await expect(start.getByRole('link')).toHaveCount(1);
  await expect(investigate.getByRole('link')).toHaveCount(3);
  await expect(respond.getByRole('link')).toHaveCount(2);
  await expect(assure.getByRole('link')).toHaveCount(2);
  await expect(consoleNavigation.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).resolves.toEqual([
    '/dashboard', '/lookup', '/discover', '/bulk', '/cases', '/monitor', '/monitor?view=watchlists', '/brands',
  ]);

  await investigate.getByRole('link', { name: /^Lookup/ }).focus();
  // On macOS, WebKit includes links in native keyboard navigation with Option–Tab.
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(investigate.getByRole('link', { name: /^Discover/ })).toBeFocused();

  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole('button', { name: /^(?:Open navigation|More destinations)$/u }).click();
  const quick = page.getByRole('navigation', { name: 'Main destinations' });
  await expect(quick.getByRole('link')).toHaveCount(4);
  const destinations = await quick.getByRole('link').or(consoleNavigation.getByRole('link'))
    .evaluateAll(links => links.map(link => link.getAttribute('href')).sort());
  expect(destinations).toEqual(['/dashboard', '/lookup', '/discover', '/bulk', '/cases', '/monitor', '/monitor?view=watchlists', '/brands'].sort());
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^(?:Open navigation|More destinations)$/u })).toHaveAttribute('aria-expanded', 'false');
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await expectNoHorizontalOverflow(page);
  }
});

test('the privacy-safe browser handoff previews exact third-party disclosure before opening', async ({ page }) => {
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [
      caseRecord('handoff-case', 'handoff.invalid', 'new'),
      caseRecord('handoff-case-two', 'handoff.invalid', 'new'),
      caseRecord('closed-case', 'closed.invalid', 'resolved'),
    ] },
  }, { destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  await page.getByLabel('Domain or URL').fill('https://user:secret@Sub.Example.Invalid:8443/private?token=secret#fragment');
  await page.getByLabel('Destination', { exact: true }).selectOption('external_https');
  await page.getByLabel('Disclose', { exact: true }).selectOption('sanitized_url');
  await expectOptionTextFits(page.getByLabel('Destination', { exact: true }));
  await expectOptionTextFits(page.getByLabel('Disclose', { exact: true }));
  await page.getByLabel('Exact endpoint').fill('https://analyst-service.invalid/review');
  await page.getByRole('button', { name: 'Prepare exact preview' }).click();

  const preview = page.locator('.browser-handoff .preview');
  await expect(preview).toContainText('Configured external service');
  await expect(preview).toContainText('https://sub.example.invalid/');
  await expect(preview).toContainText('third party');
  await expect(preview).toContainText('https://analyst-service.invalid/review?target=https%3A%2F%2Fsub.example.invalid%2F');
  await expect(preview).toContainText('Removed: credentials, port, path, query, fragment.');
  await expect(preview).not.toContainText('secret');
  await expect(preview).not.toContainText('token');
  await expect(page.getByRole('button', { name: 'Open reviewed destination' })).toBeDisabled();
  await page.getByLabel(/I reviewed the exact endpoint/).check();
  await expect(page.getByRole('button', { name: 'Open reviewed destination' })).toBeEnabled();

  await page.evaluate(() => { window.open = () => null; });
  await page.getByRole('button', { name: 'Open reviewed destination' }).click();
  await expect(page.getByRole('alert')).toContainText('The new tab was blocked');
  await expect(preview).toBeVisible();

  const caseSelector = page.getByLabel('Optional case trail');
  const firstLabel = `handoff.invalid · ${formattedCaseNumber('handoff-case')}`;
  const secondLabel = `handoff.invalid · ${formattedCaseNumber('handoff-case-two')}`;
  await expect(caseSelector.getByRole('option', { name: firstLabel, exact: true })).toHaveCount(1);
  await expect(caseSelector.getByRole('option', { name: secondLabel, exact: true })).toHaveCount(1);
  await caseSelector.selectOption({ label: secondLabel });
  await page.getByRole('button', { name: 'Record handoff locally' }).click();
  await expect(page.locator('.browser-handoff [role="status"]')).toContainText('Recorded the reviewed handoff');
  await expect(caseSelector.getByRole('option', { name: firstLabel, exact: true })).toHaveCount(1);
  await expect(caseSelector.getByRole('option', { name: /closed\.invalid/ })).toHaveCount(0);
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2, minimumRevision: 2 });
  const records = stored.records.map(record => record.value);
  expect(records.find(record => record.id === 'handoff-case')?.manualTrail).toEqual([]);
  expect(records.find(record => record.id === 'closed-case')?.status).toBe('resolved');
  expect(records.find(record => record.id === 'handoff-case-two')?.manualTrail).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'handoff' })]));

  await page.setViewportSize({ width: 320, height: 700 });
  await expectOptionTextFits(page.getByLabel('Destination', { exact: true }));
  await expectOptionTextFits(page.getByLabel('Disclose', { exact: true }));
  await expectNoHorizontalOverflow(page);
});

test('support diagnostics expose only coarse allowlisted browser state', async ({ page }) => {
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [caseRecord('diagnostic-case', 'diagnostic.invalid', 'new')] },
  });
  await openDashboardSecondaryWorkspaces(page);
  await page.locator('details.support-diagnostics > summary').click();
  await page.getByRole('button', { name: 'Prepare support diagnostics' }).click();
  const output = page.getByRole('textbox', { name: 'Support diagnostics' });
  await expect(output).toHaveValue(/\S/u);
  expect(JSON.parse(await output.inputValue())).toMatchObject({
    applicationVersion: WHOISLEUTH_APPLICATION_VERSION,
    viewportClass: 'wide',
  });
  await expect(output).not.toHaveValue(/diagnostic\.invalid|\/dashboard|case|evidence|url|userAgent/iu);
});

test('the dashboard reports bounded browser-local counts and recent saved work', async ({ page }) => {
  await page.goto('/dashboard');
  const stored = {
    cases: {
      version: CASE_SCHEMA_VERSION,
      cases: [
        caseRecord('case-open', 'open.invalid', 'new'),
        caseRecord('case-resolved', 'resolved.invalid', 'resolved'),
      ],
    },
    watchlists: {
      First: watchlistEntry('first.invalid'),
      Second: watchlistEntry('second.invalid'),
    },
    profiles: [profile('profile-one', 'First profile'), profile('profile-two', 'Second profile')],
  };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': stored.cases,
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', stored.watchlists),
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore(stored.profiles),
  }, { clearStorage: true });

  const openCount = page.getByRole('group', { name: 'Review counts' }).getByRole('link', { name: /Open Case$/u });
  await expect(openCount.locator('strong')).toHaveText('1');
  const recent = page.getByRole('region', { name: 'Continue a Case' });
  await expect(recent.getByRole('listitem')).toHaveCount(1);
  await expect(recent.getByRole('listitem').getByRole('link')).toHaveAttribute('href', '/cases?case=case-resolved');
  await expect(page.getByRole('list', { name: 'Items needing attention' }).getByRole('link', { name: /^Open Case for open\.invalid/u }))
    .toHaveAttribute('href', '/cases?case=case-open');
  await expect(recent.getByRole('link', { name: /^Watchlists/ })).toContainText('2');
  await expect(recent.getByRole('link', { name: /^Brand profiles/ })).toContainText('2');
  await expect(page.getByRole('heading', { name: 'Attention needed' })).toBeVisible();
  await openDashboardSecondaryWorkspaces(page);
  const recentWork = page.getByRole('list', { name: 'Recent local investigation work', includeHidden: true });
  const recentToggle = page.getByRole('region', { name: 'Search saved work', exact: true })
    .locator('summary').filter({ hasText: /^Recent saved work$/u });
  await expect(recentToggle).toBeVisible();
  await expect(recentWork).toHaveCount(1);
  await expect(recentWork).toBeHidden();
  await recentToggle.focus();
  await page.keyboard.press('Enter');
  await expect(recentWork).toBeVisible();
  await expect(recentWork.locator(':scope > li')).toHaveCount(6);
  await expect(recentWork).toContainText('open.invalid');
  await expect(recentWork).toContainText('First profile');

  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);

  // The count opens exactly the Cases that it counted, and says what that leaves out.
  await openCount.click();
  await expect(page).toHaveURL(/\/cases\?status=open$/u);
  await expect(page.locator('.case-head')).toHaveCount(1);
  await expect(page.locator('#case-head-case-open')).toBeVisible();
  await expect(page.getByText('1 closed Case is left out.')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.reload();
  await expect(page.locator('.case-head')).toHaveCount(1);
  await page.getByRole('link', { name: 'Show all Cases', exact: true }).click();
  await expect(page.locator('.case-head')).toHaveCount(2);
  await page.goBack();
  await expect(page.locator('.case-head')).toHaveCount(1);
});

test('saved collections open their canonical workspaces', async ({ page }) => {
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [caseRecord('saved-card-case', 'saved-card.invalid', 'new')] },
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { Saved: watchlistEntry('saved-card.invalid') }),
  });
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await expect(page).toHaveURL('/cases');
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();

  await page.goto('/dashboard');
  await page.getByRole('navigation', { name: 'Saved collections' }).getByRole('link', { name: /^Watchlists/ }).click();
  await expect(page).toHaveURL('/monitor?view=watchlists');
  await expect(page.getByRole('tab', { name: /Watchlists/ })).toHaveAttribute('aria-selected', 'true');
});

test('the dashboard exports one checksummed workspace archive without unrelated storage', {
  tag: ['@analyst-journey', '@journey-workspace-portability-review'],
}, async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  expect(await page.evaluate(key => localStorage.getItem(key), UNRELATED_STORAGE_FIXTURE.key)).toBe(UNRELATED_STORAGE_FIXTURE.value);

  const { download, content } = await downloadWorkspaceArchive(page);
  expect(download.suggestedFilename()).toMatch(/^whoisleuth-workspace-\d{4}-\d{2}-\d{2}\.json$/);
  const archive = JSON.parse(content) as WorkspaceArchiveDocument;
  expect(archive.schema).toBe('whoisleuth.workspace-archive');
  expect(archive.version).toBe(WORKSPACE_ARCHIVE_VERSION);
  expect(archive.manifest.sectionCount).toBe(14);
  expect(archive.manifest.sections.map((section) => section.id)).toEqual([
    'cases', 'campaigns', 'brandProfiles', 'watchlists', 'shortlist', 'detectionRules', 'relationshipObservations', 'bulkSessions', 'websiteSnapshots', 'investigationTemplates', 'bulkReview', 'analystReviewState', 'caseViews', 'settings',
  ]);
  expect(archive.manifest.sections.every((section) => /^sha256:[a-f0-9]{64}$/.test(section.checksum))).toBe(true);
  const archivedCase = requiredValue(archive.sections.cases.cases[0], 'The exported case fixture is missing.');
  expect(requiredValue(archivedCase.notes[0], 'The exported case note fixture is missing.').body).toBe('Analyst archive note');
  expect(archive.sections.relationshipObservations.observations).toHaveLength(1);
  expect(requiredValue(
    archive.sections.relationshipObservations.observations[0],
    'The exported relationship fixture is missing.',
  ).normalizedValue).toBe('192.0.2.20');
  expect(archive.sections.websiteSnapshots.snapshots).toHaveLength(1);
  expect(archive.sections.websiteSnapshots.snapshots[0]?.domain).toBe('archive-case.invalid');
  expect(archive.sections.investigationTemplates.templates[0]?.label).toBe('Archive review template');
  expect(archive.sections.bulkReview.presets[0]?.name).toBe('Archive priority review');
  expect(archive.sections.bulkReview.rows[0]?.state).toBe('reviewing');
  expect(archive.sections.settings).toMatchObject({ activeProfileId: 'archive-profile', theme: 'light' });
  expect(content).not.toContain(UNRELATED_STORAGE_FIXTURE.value);
  expect(content).not.toContain('private.invalid');
  expect(content).not.toContain('wrt_session');
  await expect(workspaceArchiveStatus(page)).toContainText(`Prepared an unencrypted workspace backup with ${archive.manifest.sectionCount} verified data sections`);
});

test('workspace archive import previews conflicts before a non-destructive mobile-safe merge', {
  tag: ['@analyst-journey', '@journey-workspace-portability-review'],
}, async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  const archive = JSON.parse(content) as WorkspaceArchiveDocument;

  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [{
      id: 'local-case', domain: 'local-only.invalid', status: 'new', disposition: 'unreviewed', tags: [], notes: [],
      source: 'manual', evidenceHistory: [], createdAt: NOW, updatedAt: NOW,
    }] },
  }, { clearStorage: true });
  await reviewWorkspaceBackup(page, { name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(content) });

  const preview = workspaceArchivePreview(page);
  await expect(preview.getByRole('heading', { name: 'Choose saved data to add' })).toBeVisible();
  await expect(workspaceArchiveSections(page)).toHaveCount(archive.manifest.sectionCount);
  await expect(workspaceArchiveSections(page).filter({ hasText: 'Cases' })).toContainText('1 new');
  await expect(workspaceArchiveSections(page).filter({ hasText: 'Workspace settings' })).toContainText('Ready');
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);

  await preview.getByRole('button', { name: 'Add selected data' }).click();
  await expect(workspaceArchiveStatus(page)).toContainText(`Added backup data from ${archive.manifest.sectionCount} sections`);
  const [cases, campaigns, profiles, relationshipObservations, websiteSnapshots, investigationTemplates, bulkReview, settings] = await Promise.all([
    readBrowserLocalCollection(page, 'cases', { minimumRevision: 2 }),
    readBrowserLocalCollection(page, 'campaigns', { minimumRevision: 2 }),
    readBrowserLocalCollection(page, 'brand_profiles', { minimumRevision: 2 }),
    readBrowserLocalCollection(page, 'relationship_observations', { minimumRevision: 2 }),
    readBrowserLocalCollection(page, 'website_snapshots', { minimumRevision: 2 }),
    readBrowserLocalCollection(page, 'investigation_templates', { minimumRevision: 2 }),
    readBrowserLocalCollection(page, 'bulk_review', { minimumRevision: 2 }),
    page.evaluate(() => ({
    activeProfile: localStorage.getItem('whois-rdap-active-brand-profile-v1'),
    theme: localStorage.getItem('whoisleuth:theme:v1'),
    })),
  ]);
  expect(cases.records.map((record) => record.value.domain).sort()).toEqual(['archive-case.invalid', 'local-only.invalid']);
  expect(campaigns.records).toHaveLength(1);
  expect(profiles.records).toHaveLength(1);
  expect(profiles.records[0]?.value.updatedAt).toBe(archive.sections.brandProfiles.profiles[0]?.updatedAt);
  expect(relationshipObservations.records).toHaveLength(1);
  expect(websiteSnapshots.records).toHaveLength(1);
  expect(investigationTemplates.records).toHaveLength(1);
  expect(bulkReview.records).toHaveLength(2);
  expect(settings.activeProfile).toBe('archive-profile');
  expect(settings.theme).toBe('light');
});

test('workspace selection reuses verified content while preview and merge see peer changes', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  const archive = JSON.parse(content) as WorkspaceArchiveDocument;
  await migrateLegacyBrowserData(page, {}, { clearStorage: true });
  await page.evaluate((sectionJson) => {
    const state = window as typeof window & { archiveChecksumCalls: number };
    state.archiveChecksumCalls = 0;
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const sections = new Set(sectionJson);
    crypto.subtle.digest = function (algorithm, data) {
      if (sections.has(new TextDecoder().decode(data))) state.archiveChecksumCalls += 1;
      return digest(algorithm, data);
    };
  }, Object.values(archive.sections).map((section) => canonicalArtifactJson(section)));
  const checksumCalls = () => page.evaluate(() => (window as typeof window & { archiveChecksumCalls: number }).archiveChecksumCalls);
  await reviewWorkspaceBackup(page, { name: 'verified-workspace.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  const preview = workspaceArchivePreview(page);
  const cases = workspaceArchiveSections(page).filter({ hasText: 'Cases' });
  await expect(cases).toContainText('1 new');
  expect(await checksumCalls()).toBe(archive.manifest.sectionCount);

  const peer = await page.context().newPage();
  try {
    await peer.goto('/monitor?view=cases');
    await createCaseInBrowser(peer, 'archive-case.invalid');
    const original = (await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 1 })).records[0]!;
    expect(original.value.id).not.toBe(archive.sections.cases.cases[0]?.id);
    await cases.getByRole('checkbox').uncheck();
    await expect(cases).toContainText('1 new');
    await expect(cases).toContainText('0 existing matches');
    expect(await checksumCalls()).toBe(archive.manifest.sectionCount);

    await peer.getByRole('link', { name: 'All Cases', exact: true }).click();
    await peer.locator('.file-tools > summary').click();
    await peer.getByLabel('Import Cases JSON', { exact: true }).setInputFiles({
      name: 'same-incident.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(archive.sections.cases)),
    });
    await peer.getByRole('region', { name: 'Case import preview' }).getByRole('button', { name: 'Merge reviewed Cases' }).click();
    await expect(peer.getByRole('status', { name: 'Case workspace action status' })).toContainText('Imported 1 new');
    await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 2 });
    await cases.getByRole('checkbox').check();
    await expect(cases).toContainText('0 new');
    await expect(cases).toContainText('1 existing match');
    await expect(preview.getByRole('button', { name: 'Add selected data' })).toBeEnabled();
    expect(await checksumCalls()).toBe(archive.manifest.sectionCount);

    await createCaseInBrowser(peer, 'peer-added.invalid');
    await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 3 });
    await preview.getByRole('button', { name: 'Add selected data' }).click();
    await expect(workspaceArchiveStatus(page)).toContainText(`Added backup data from ${archive.manifest.sectionCount} sections`);
    const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 3 });
    expect(stored.records.map((record) => record.value.domain).sort()).toEqual(['archive-case.invalid', 'archive-case.invalid', 'peer-added.invalid']);
    expect(stored.records.find((record) => record.value.id === original.value.id)?.value).toEqual(original.value);
    expect(stored.records.filter((record) => record.value.id === archive.sections.cases.cases[0]?.id)).toHaveLength(1);
    expect(await checksumCalls()).toBe(archive.manifest.sectionCount);
  } finally {
    await peer.close();
  }
});

test('workspace backup reports excluded campaign domains separately and preserves disabled local rules', async ({ page }) => {
  const domains = Array.from({ length: 50 }, (_, i) => `local-${i}.example`).sort();
  const campaign = { id: 'at-capacity', name: 'Saved campaign', domains, createdAt: NOW, updatedAt: NOW };
  const rule = { id: 'custom-rule', name: 'Saved rule', enabled: false, match: 'all', riskDelta: 1, tag: '',
    conditions: [{ field: 'status', operator: 'equals', value: 'new' }] };
  await migrateLegacyBrowserData(page, {
    'whoisleuth-campaigns-v1': currentBrowserLocalDocument('campaigns', { campaigns: [campaign] }),
    'whoisleuth-detection-rules-v1': currentBrowserLocalDocument('detection_rules', { rules: [rule] }),
  }, { destination: '/dashboard' });
  const backup = await buildWorkspaceArchive({
    campaigns: [{ ...campaign, domains: [domains[0], 'extra.example'] }],
    detectionRules: [{ ...rule, enabled: true }],
  }, { generatedAt: NOW });
  await page.setViewportSize({ width: 320, height: 700 });
  await reviewWorkspaceBackup(page, { name: 'campaign.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  const preview = workspaceArchivePreview(page);
  await expect(preview.getByText(/Campaign domains that won’t fit: 1/)).toBeVisible();
  await expect(preview.getByText(/Conflicting local rules kept: 1/)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await preview.getByRole('button', { name: 'Add selected data' }).click();
  await expect(workspaceArchiveStatus(page)).toContainText('campaign domains omitted: 1, conflicting local rules kept: 1');
  expect((await readBrowserLocalCollection(page, 'campaigns')).records).toMatchObject([{ value: { domains } }]);
  expect((await readBrowserLocalCollection(page, 'detection_rules')).records).toMatchObject([{ value: { enabled: false } }]);
});

test('workspace backup shows exact Case changes and requires refresh after a peer edit', async ({ page }, testInfo) => {
  const local = { ...createCase({ domain: 'merge-review.example', note: 'Keep the saved review note' }, NOW), id: 'merge-review-case' };
  const changedAt = '2026-07-15T08:00:00.000Z';
  const incoming = updateCase([local], local.id, { note: 'Note added by the backup' }, changedAt).record;
  const addedNote = incoming.notes.find(note => note.body === 'Note added by the backup')!;
  const archive = await buildWorkspaceArchive({
    cases: [incoming],
    brandProfiles: [profile('backup-case-profile', 'Backup Case profile')],
    watchlists: { Weekly: watchlistEntry('backup.example') },
  }, { generatedAt: changedAt });
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [local] }) }, { destination: '/dashboard' });
  const before = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records;
  await reviewWorkspaceBackup(page, { name: 'changed-case-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archive)) });
  const preview = workspaceArchivePreview(page);
  const caseSummary = preview.getByText('Review exact Case changes', { exact: true });
  await caseSummary.click();
  const changes = preview.getByRole('region', { name: 'Proposed Case changes' });
  const selector = changes.getByLabel('Existing Case to inspect');
  await selector.selectOption(local.id);
  await changes.getByRole('button', { name: `Inspect values for Notes ${addedNote.id}`, exact: true }).press('Enter');
  const values = changes.getByRole('region', { name: 'Selected Case merge values' });
  await expect(values.getByRole('region', { name: 'Proposed Case text', exact: true })).toContainText('Note added by the backup');
  await expect(values.getByRole('region', { name: 'Saved Case value', exact: true })).toContainText('Not present');
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(before);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await values.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`workspace-case-merge-${width}-${theme}.png`) });
  }
  await preview.getByText('Review exact Brand Profile and Watchlist changes', { exact: true }).click();
  const records = preview.getByRole('region', { name: 'Proposed Brand Profile and Watchlist changes' });
  const recordRefresh = records.getByRole('button', { name: 'Refresh record change preview' });
  await expect(records.getByLabel('Brand Profile or Watchlist to inspect')).toBeVisible();
  const peer = await page.context().newPage();
  try {
    await peer.goto('/monitor?view=cases');
    await createCaseInBrowser(peer, 'peer-merge-review.example');
    await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 2 });
    const add = preview.getByRole('button', { name: 'Add selected data' });
    await add.click();
    await expect(workspaceArchiveStatus(page)).toContainText('Saved Cases changed after this review');
    await expect(add).toBeDisabled();
    expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records.find(item => item.value.id === local.id)).toEqual(before[0]);
    await caseSummary.press('Enter');
    await expect(changes).toHaveCount(0);
    const watchlists = workspaceArchiveSections(page).getByRole('checkbox', { name: /^Watchlists/iu });
    await expect(watchlists).toBeChecked();
    await watchlists.uncheck();
    await expect(preview.getByRole('status').filter({ hasText: /selection changed/iu })).toBeVisible();
    await recordRefresh.click();
    await expect(workspaceArchiveStatus(page)).toContainText('Record change preview refreshed');
    await expect(add).toBeDisabled();
    const caseBlocker = preview.getByRole('status').filter({ hasText: /Saved Cases changed/iu });
    for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
      await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
      await add.scrollIntoViewIfNeeded();
      await expect(caseBlocker).toBeInViewport();
      await expectNoHorizontalOverflow(page);
    }

    await caseSummary.press('Enter');
    await changes.getByRole('button', { name: 'Refresh Case change preview' }).click();
    await expect(caseBlocker).toHaveCount(0);
    await expect(add).toBeEnabled();
    await add.click();
    await expect(workspaceArchiveStatus(page)).toContainText('Added backup data');
    const after = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records;
    expect(after.find(item => item.value.id === local.id)?.value.notes.map((note: { body: string }) => note.body).sort()).toEqual(['Keep the saved review note', 'Note added by the backup']);
    expect(after.some(item => item.value.domain === 'peer-merge-review.example')).toBe(true);
  } finally { await peer.close(); }
});

test('workspace backup shows Brand and Watchlist changes and preserves a same-clock peer edit', async ({ page }) => {
  const name = 'Backup profile', updatedAt = '2026-07-15T08:00:00.000Z';
  const local = { ...profile('backup-profile', name), officialDomains: ['saved.example'] };
  const archive = await buildWorkspaceArchive({
    brandProfiles: [{ ...local, officialDomains: ['older-copy.example'] }],
    watchlists: { Weekly: { ...watchlistEntry('added.example'), updatedAt } },
  }, { generatedAt: updatedAt });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([local]),
    'whois-rdap-active-brand-profile-v1': local.id,
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { Weekly: watchlistEntry('original.example') }),
  }, { destination: '/dashboard' });
  const watchlistsBefore = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  await reviewWorkspaceBackup(page, { name: 'selected-records.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archive)) });
  const preview = workspaceArchivePreview(page);
  const sections = workspaceArchiveSections(page);
  await expect(sections.getByRole('checkbox', { name: /^Brand profiles/iu })).toBeChecked();
  for (const checkbox of await sections.getByRole('checkbox').all()) {
    const label = await checkbox.evaluate(element => element.closest('label')?.querySelector('strong')?.textContent?.toLowerCase());
    if (label !== 'brand profiles' && label !== 'watchlists' && await checkbox.isChecked()) await checkbox.uncheck();
  }
  await expect(sections.getByRole('checkbox', { checked: true })).toHaveCount(2);
  // The review may be opened while the last section change is still being checked. It loads when that check ends.
  const recordSummary = preview.getByText('Review exact Brand Profile and Watchlist changes', { exact: true });
  await recordSummary.press('Enter');
  const records = preview.getByRole('region', { name: 'Proposed Brand Profile and Watchlist changes' });
  const picker = records.getByLabel('Brand Profile or Watchlist to inspect');
  await picker.selectOption({ label: 'Backup profile · Saved values kept' });
  await expect(records.getByText('No fields in this record would change.')).toBeVisible();
  await picker.selectOption({ label: 'Weekly · Would change' });
  await records.getByRole('button', { name: /^Inspect values for Active domains added\.example$/iu }).press('Enter');
  const values = records.getByRole('region', { name: 'Selected backup record values' });
  await expect(values.getByRole('region', { name: 'Proposed record text', exact: true })).toContainText('added.example');
  await expect(values.getByRole('region', { name: 'Saved record value', exact: true })).toContainText('Not present');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 844 }); await useTheme(page, theme);
    await values.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
  }
  expect((await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).records).toEqual(watchlistsBefore.records);

  const add = preview.getByRole('button', { name: 'Add selected data' });
  const watchlistsSelection = sections.getByRole('checkbox', { name: /^Watchlists/iu });
  await recordSummary.press('Enter');
  await expect(records).toHaveCount(0);
  await watchlistsSelection.uncheck();
  await expect(add).toBeDisabled();
  await expect(preview.getByRole('status').filter({ hasText: /selection changed/iu })).toBeVisible();
  await watchlistsSelection.check();
  await recordSummary.press('Enter');
  await records.getByRole('button', { name: 'Refresh record change preview' }).click();
  await expect(add).toBeEnabled();

  const peer = await page.context().newPage();
  try {
    await peer.clock.setFixedTime(NOW);
    await peer.goto('/brands');
    await openBrandProfileList(peer);
    await peer.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
    await peer.getByLabel('Official domains', { exact: true }).fill('peer.example');
    await peer.getByRole('button', { name: 'Save profile', exact: true }).click();
    await expect(peer.getByRole('status', { name: 'Brand Profile action status' })).toContainText(`Saved "${name}"`);
    await add.click();
    await expect(workspaceArchiveStatus(page)).toContainText('changed after this review');
    await expect(add).toBeDisabled();
    expect((await readBrowserLocalCollection(page, 'watchlists')).records).toEqual(watchlistsBefore.records);
    await records.getByRole('button', { name: 'Refresh record change preview' }).click();
    await expect(add).toBeEnabled();
    await add.click();
    await expect(workspaceArchiveStatus(page)).toContainText('Added backup data from 2 sections');
    const saved = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
    expect(saved.records[0]?.value.officialDomains).toEqual(['peer.example']);
    const watchlists = await readBrowserLocalCollection(page, 'watchlists', { minimumRevision: watchlistsBefore.manifest.revision + 1 });
    expect(JSON.stringify(watchlists.records)).toContain('added.example');
  } finally { await peer.close(); }
});

test('workspace application skips the same malformed Brand Profile identifiers as preview', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  const archive = JSON.parse(content) as WorkspaceArchiveDocument;
  const profile = archive.sections.brandProfiles.profiles[0] as unknown as Record<string, unknown>;
  profile.id = ' malformed-profile';
  const profileManifest = archive.manifest.sections.find((section) => section.id === 'brandProfiles');
  if (!profileManifest) throw new Error('The workspace fixture is missing its Brand Profiles manifest.');
  profileManifest.bytes = new TextEncoder().encode(JSON.stringify(archive.sections.brandProfiles)).byteLength;
  profileManifest.checksum = await sha256ArtifactDigest(archive.sections.brandProfiles);

  await migrateLegacyBrowserData(page, {}, { clearStorage: true });
  await reviewWorkspaceBackup(page, {
    name: 'workspace-malformed-profile.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(archive)),
  });
  const preview = workspaceArchivePreview(page);
  const profiles = workspaceArchiveSections(page).filter({ hasText: 'Brand Profiles' });
  const settings = workspaceArchiveSections(page).filter({ hasText: 'Workspace settings' });
  await expect(profiles).toContainText('1 skipped');
  await expect(settings).toContainText('1 skipped');
  for (const checkbox of await preview.getByRole('checkbox').all()) {
    if (await checkbox.isChecked()) await checkbox.uncheck();
  }
  await profiles.getByRole('checkbox').check();
  await settings.getByRole('checkbox').check();
  await preview.getByRole('button', { name: 'Add selected data' }).click();

  const storedProfiles = await readBrowserLocalCollection(page, 'brand_profiles');
  expect(storedProfiles.records).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem('whois-rdap-active-brand-profile-v1'))).toBeNull();
});

test('workspace Settings preview and application preserve the active profile when imported Profiles are deselected', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile('local-profile', 'Local retained profile')]),
    'whois-rdap-active-brand-profile-v1': 'local-profile',
  }, { clearStorage: true });
  await reviewWorkspaceBackup(page, {
    name: 'workspace-settings-with-profile.json',
    mimeType: 'application/json',
    buffer: Buffer.from(content),
  });

  const preview = workspaceArchivePreview(page);
  const profiles = workspaceArchiveSections(page).filter({ hasText: 'Brand Profiles' });
  const settings = workspaceArchiveSections(page).filter({ hasText: 'Workspace settings' });
  await expect(settings).toContainText('0 skipped');
  await profiles.getByRole('checkbox').uncheck();
  await expect(settings).toContainText('1 skipped');
  await expect(settings).toContainText('not available in the selected Profile data or the current browser');
  for (const checkbox of await preview.getByRole('checkbox').all()) {
    const isSettings = await checkbox.evaluate((element) => (
      element.closest('li')?.textContent?.includes('Workspace settings') === true
    ));
    if (await checkbox.isChecked() && !isSettings) {
      await checkbox.uncheck();
    }
  }
  if (!await settings.getByRole('checkbox').isChecked()) await settings.getByRole('checkbox').check();
  await preview.getByRole('button', { name: 'Add selected data' }).click();

  await expect(workspaceArchiveStatus(page)).toContainText('1 skipped');
  expect(await page.evaluate(() => localStorage.getItem('whois-rdap-active-brand-profile-v1'))).toBe('local-profile');
  const storedProfiles = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(storedProfiles.records.map((record) => record.value.name)).toEqual(['Local retained profile']);
});

test('a section that another tab blocks after the preview is reported, shown as blocked and not applied', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  const { id, name } = (JSON.parse(content) as WorkspaceArchiveDocument).sections.brandProfiles.profiles[0]!;
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile(id, name), profile('second-profile', 'Second profile')]),
    'whois-rdap-active-brand-profile-v1': 'second-profile',
  }, { clearStorage: true });
  await reviewWorkspaceBackup(page, { name: 'workspace-settings.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  const preview = workspaceArchivePreview(page);
  const settings = preview.getByRole('checkbox', { name: /^Workspace settings/iu });
  await expect(settings).toBeEnabled();
  for (const checkbox of await preview.getByRole('checkbox').all()) {
    const label = await checkbox.evaluate(element => element.closest('label')?.querySelector('strong')?.textContent);
    if (label !== 'Workspace settings' && await checkbox.isChecked()) await checkbox.uncheck();
  }
  await expect(preview.getByRole('checkbox', { checked: true })).toHaveCount(1);
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 2 });
  const activeProfile = () => page.evaluate(() => localStorage.getItem('whois-rdap-active-brand-profile-v1'));
  const peer = await page.context().newPage();
  try {
    await peer.goto('/brands');
    await openBrandProfileList(peer);
    await peer.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
    await peer.getByLabel('Brand name', { exact: true }).fill('Renamed elsewhere');
    await peer.getByRole('button', { name: 'Save profile', exact: true }).click();
    const renamed = await readBrowserLocalCollection(peer, 'brand_profiles', { minimumRevision: before.manifest.revision + 1 });
    expect(renamed.records.find(item => item.value.id === id)?.value.name).toBe('Renamed elsewhere');
    // Saving a Brand also makes it active, so choose the other one again before the import.
    await openBrandProfileList(peer);
    await peer.getByRole('radio', { name: 'Set Second profile active', exact: true }).check();
    await expect.poll(activeProfile).toBe('second-profile');
    await page.bringToFront();
    const add = preview.getByRole('button', { name: 'Add selected data' });
    await add.click();
    await expect(workspaceArchiveStatus(page)).toContainText('no longer ready');
    await expect(settings).not.toBeChecked();
    await expect(settings).toBeDisabled();
    await expect(workspaceArchiveSections(page).filter({ hasText: 'Workspace settings' })).toContainText('Blocked');
    await expect(add).toBeDisabled();
    expect(await activeProfile()).toBe('second-profile');
    await page.reload();
    expect(await activeProfile()).toBe('second-profile');
  } finally { await peer.close(); }
});

test('workspace Settings application leaves a skipped preference unwritten and honours an exact clear', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  const sourceArchive = JSON.parse(content) as WorkspaceArchiveDocument;
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([
      profile('local-profile', 'Local retained profile'), profile('peer-profile', 'Peer selected profile'),
    ]),
    'whois-rdap-active-brand-profile-v1': 'local-profile',
    'whoisleuth:theme:v1': 'dark',
  }, { clearStorage: true });

  const importOnlySettings = async (archive: WorkspaceArchiveDocument, filename: string) => {
    await reviewWorkspaceBackup(page, {
      name: filename,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(archive)),
    });
    const preview = workspaceArchivePreview(page);
    const settings = workspaceArchiveSections(page).filter({ hasText: 'Workspace settings' });
    await expect(settings.getByRole('checkbox')).toBeVisible();
    for (const checkbox of await preview.getByRole('checkbox').all()) {
      const isSettings = await checkbox.evaluate((element) => (
        element.closest('li')?.textContent?.includes('Workspace settings') === true
      ));
      if (await checkbox.isChecked() && !isSettings) await checkbox.uncheck();
    }
    if (!await settings.getByRole('checkbox').isChecked()) await settings.getByRole('checkbox').check();
    return { preview, settings };
  };

  const malformed = structuredClone(sourceArchive);
  malformed.sections.settings.activeProfileId = ' malformed-profile';
  const malformedEntry = malformed.manifest.sections.find((section) => section.id === 'settings');
  if (!malformedEntry) throw new Error('The workspace fixture is missing its Settings manifest.');
  malformedEntry.bytes = new TextEncoder().encode(JSON.stringify(malformed.sections.settings)).byteLength;
  malformedEntry.checksum = await sha256ArtifactDigest(malformed.sections.settings);
  const malformedPreview = await importOnlySettings(malformed, 'workspace-settings-malformed.json');
  await expect(malformedPreview.settings).toContainText('1 skipped');
  await expect(malformedPreview.settings).toContainText('missing or malformed');
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'whoisleuth:theme:v1') {
        Storage.prototype.setItem = write;
        // A second writer changes a different preference as the merge saves theme.
        write.call(this, 'whois-rdap-active-brand-profile-v1', 'peer-profile');
      }
      return write.call(this, key, value);
    };
  });
  await malformedPreview.preview.getByRole('button', { name: 'Add selected data' }).click();
  await expect(workspaceArchiveStatus(page)).toContainText('1 skipped');
  expect(await page.evaluate(() => localStorage.getItem('whois-rdap-active-brand-profile-v1'))).toBe('peer-profile');
  expect(await page.evaluate(() => localStorage.getItem('whoisleuth:theme:v1'))).toBe('light');

  const clear = structuredClone(sourceArchive);
  clear.sections.settings.activeProfileId = '';
  const clearEntry = clear.manifest.sections.find((section) => section.id === 'settings');
  if (!clearEntry) throw new Error('The workspace fixture is missing its Settings manifest.');
  clearEntry.bytes = new TextEncoder().encode(JSON.stringify(clear.sections.settings)).byteLength;
  clearEntry.checksum = await sha256ArtifactDigest(clear.sections.settings);
  const clearPreview = await importOnlySettings(clear, 'workspace-settings-clear.json');
  await expect(clearPreview.settings).toContainText('0 skipped');
  await clearPreview.preview.getByRole('button', { name: 'Add selected data' }).click();
  await expect(workspaceArchiveStatus(page)).toContainText(/Added backup data from 1 sections:.*0 skipped/u);
  expect(await page.evaluate(() => localStorage.getItem('whois-rdap-active-brand-profile-v1'))).toBeNull();
  const storedProfiles = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(storedProfiles.records.map((record) => record.value.id).sort()).toEqual(['local-profile', 'peer-profile']);
});

test('a backup that would prune saved Case evidence requires exact review before it can write', async ({ page }) => {
  test.slow();
  const stored = caseStoreAtCapacity(cases => {
    const last = cases.at(-1)!;
    const record = createCase({ domain: last.domain, evidence: {
      scanDepth: 'fast', capturedAt: NOW, availability: 'registered',
    } }, NOW);
    last.evidenceHistory = record.evidenceHistory;
  });
  const withEvidence = stored.cases.find(record => record.evidenceHistory.length > 0)!;
  expect(withEvidence.evidenceHistory).toHaveLength(1);
  const note = 'Keep this imported note only after reviewing the proposed removal';
  const incoming = updateCase([withEvidence], withEvidence.id, { note }, NOW).record;
  const backup = await buildWorkspaceArchive({ cases: [incoming] }, { generatedAt: NOW });
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': stored }, { destination: '/dashboard' });
  const original = await readBrowserLocalCollection(page, 'cases', { minimumRecords: stored.cases.length });
  const saved = original.records.find(item => item.value.id === withEvidence.id);
  expect(saved?.value.evidenceHistory).toHaveLength(1);
  await reviewWorkspaceBackup(page, { name: 'bounded-case-archive.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  const preview = workspaceArchivePreview(page);
  const add = preview.getByRole('button', { name: 'Add selected data' });
  await add.click();
  await expect(workspaceArchiveStatus(page)).toContainText('This merge would prune Case evidence');
  await expect(add).toBeDisabled();
  const unchanged = await readBrowserLocalCollection(page, 'cases');
  expect(unchanged.manifest.digest).toBe(original.manifest.digest);
  await preview.getByRole('button', { name: 'Refresh Case change preview' }).click();
  await expect(preview.getByRole('region', { name: 'Proposed Case changes' })).toContainText('snapshot would be pruned');
  await add.click();
  await expect(workspaceArchiveStatus(page)).toContainText('1 evidence snapshot pruned');
  const updated = await readBrowserLocalCollection(page, 'cases', { minimumRevision: original.manifest.revision + 1 });
  const checked = updated.records.find(item => item.value.id === withEvidence.id)?.value;
  expect(checked?.notes.some(entry => entry.body === note)).toBe(true);
  expect(checked?.evidenceHistory).toHaveLength(0);
});

test('workspace identifier collisions cannot rebind Cases or the active-profile setting', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  // The downloaded Case names no Brand. The linked backup has the same Brand, Campaign and setting, but its Case names that Brand.
  const downloaded = JSON.parse(content) as WorkspaceArchiveDocument;
  const { cases: { cases: [archivedCase] }, brandProfiles, campaigns, settings: archivedSettings } = downloaded.sections;
  const unrelatedCase = requiredValue(archivedCase, 'The workspace fixture is missing its Case.');
  expect(unrelatedCase.brandProfileIds).toEqual([]);
  expect(archivedSettings.activeProfileId).toBe('archive-profile');
  const linked = await buildWorkspaceArchive({
    cases: updateCase([unrelatedCase], unrelatedCase.id, { brandProfileIds: ['archive-profile'] }, NOW).cases,
    brandProfiles: brandProfiles.profiles, campaigns: campaigns.campaigns, settings: archivedSettings,
  }, { generatedAt: NOW });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([
      profile('archive-profile', 'Local distinct profile'), profile('local-profile', 'Local active profile'),
    ]),
    'whois-rdap-active-brand-profile-v1': 'local-profile',
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [{ ...caseRecord('local-collision-case', 'local-collision.invalid', 'new'), brandProfileIds: ['archive-profile'] }] },
  }, { clearStorage: true });

  const savedRecords = async () => {
    const [storedProfiles, storedCases, activeProfile] = await Promise.all([
      readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 2 }),
      readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 }),
      page.evaluate(() => localStorage.getItem('whois-rdap-active-brand-profile-v1')),
    ]);
    return {
      profiles: storedProfiles.records.map(record => record.value),
      linkedCase: storedCases.records.find(record => record.value.id === 'local-collision-case')?.value,
      activeProfile,
    };
  };
  const original = await savedRecords();
  expect(original.profiles.find(item => item.id === 'archive-profile')?.name).toBe('Local distinct profile');
  expect(original.linkedCase?.brandProfileIds).toEqual(['archive-profile']);
  expect(original.activeProfile).toBe('local-profile');

  const profiles = workspaceArchiveSections(page).filter({ hasText: 'Brand Profiles' });
  const cases = workspaceArchiveSections(page).filter({ hasText: 'Cases' });
  const settings = workspaceArchiveSections(page).filter({ hasText: 'Workspace settings' });
  const expectBlocked = async (section: Locator) => {
    await expect(section).toContainText('Blocked');
    await expect(section.getByRole('checkbox')).toBeDisabled();
    await expect(section.getByRole('checkbox')).not.toBeChecked();
  };
  const addOnly = async (section: Locator) => {
    const preview = workspaceArchivePreview(page);
    for (const checkbox of await preview.getByRole('checkbox').all()) {
      if (await checkbox.isChecked()) await checkbox.uncheck();
    }
    await section.getByRole('checkbox').check();
    await preview.getByRole('button', { name: 'Add selected data' }).click();
    await expect(workspaceArchiveStatus(page)).toContainText('Added backup data from 1 sections: 1 new');
  };

  await reviewWorkspaceBackup(page, {
    name: 'workspace-linked-collision.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(linked)),
  });
  for (const section of [profiles, cases, settings]) await expectBlocked(section);
  expect(await profiles.locator('.state').evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--danger)';
    document.body.append(probe);
    const matches = getComputedStyle(element).color === getComputedStyle(probe).color;
    probe.remove();
    return matches;
  })).toBe(true);
  await addOnly(workspaceArchiveSections(page).filter({ hasText: 'Campaigns' }));
  const storedCampaigns = await readBrowserLocalCollection(page, 'campaigns', { minimumRecords: 1 });
  expect(storedCampaigns.records.map(record => record.value.name)).toEqual(['Archive campaign']);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toHaveLength(1);
  expect(await savedRecords()).toEqual(original);

  // The same collision does not hold back a Case that names no Brand.
  await page.reload();
  await reviewWorkspaceBackup(page, {
    name: 'workspace-unrelated-case.json', mimeType: 'application/json', buffer: Buffer.from(content),
  });
  for (const section of [profiles, settings]) await expectBlocked(section);
  await expect(cases).toContainText('Ready');
  await expect(cases.getByRole('checkbox')).toBeChecked();
  await addOnly(cases);
  const restored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(restored.records.map(record => record.value.id).sort()).toEqual([unrelatedCase.id, 'local-collision-case']);
  expect(restored.records.find(record => record.value.id === unrelatedCase.id)?.value).toMatchObject({
    domain: unrelatedCase.domain, brandProfileIds: [], notes: unrelatedCase.notes,
  });
  expect(await savedRecords()).toEqual(original);
});

test('a profile conflict blocks dependent Watchlists but not an unrelated restore', async ({ page }) => {
  const id = 'review-profile';
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile(id, 'Existing profile')]),
  }, { clearStorage: true, destination: '/dashboard' });
  const initial = (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records;
  const domain = 'watch.example';
  for (const linked of [true, false]) {
    const contexts = linked ? [{ brandProfileId: id, priority: 'p1', reason: 'Review', changedAt: NOW }] : [];
    const archive = await buildWorkspaceArchive({
      brandProfiles: [profile(id, 'Different profile')],
      watchlists: { Review: linked ? { results: [], domainMetadata: [{ domain, contexts }] } : watchlistEntry(domain) },
    }, { generatedAt: NOW });
    await reviewWorkspaceBackup(page, { name: 'watch-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archive)) });
    const watchlists = workspaceArchiveSections(page).getByRole('checkbox', { name: /^Watchlists/iu });
    if (linked) {
      await expect(watchlists).toBeDisabled();
      await expect(watchlists).not.toBeChecked();
      await page.reload();
      continue;
    }
    await expect(watchlists).toBeChecked();
    for (const checkbox of await workspaceArchivePreview(page).getByRole('checkbox').all()) {
      if (await checkbox.isChecked()) await checkbox.uncheck();
    }
    await watchlists.check();
    await workspaceArchivePreview(page).getByRole('button', { name: 'Add selected data' }).click();
    await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
    expect((await readBrowserLocalCollection(page, 'brand_profiles')).records).toEqual(initial);
  }
});

test('workspace archive import reports future sections and rolls back an interrupted merge', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  const future = JSON.parse(content) as WorkspaceArchiveDocument;
  const futureWatchlistManifest = future.manifest.sections.find((section) => section.id === 'watchlists');
  if (!futureWatchlistManifest) throw new Error('The workspace fixture is missing its watchlists manifest.');
  Reflect.set(future.sections.watchlists, 'version', 999);
  futureWatchlistManifest.version = 999;
  futureWatchlistManifest.bytes = new TextEncoder().encode(JSON.stringify(future.sections.watchlists)).byteLength;
  futureWatchlistManifest.checksum = await sha256ArtifactDigest(future.sections.watchlists);
  await reviewWorkspaceBackup(page, { name: 'future.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(future)) });
  const futureWatchlists = workspaceArchiveSections(page).filter({ hasText: 'Watchlists' });
  await expect(futureWatchlists).toContainText('Unsupported');
  await expect(futureWatchlists.getByRole('checkbox')).toBeDisabled();
  expect(await futureWatchlists.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--muted)';
    document.body.append(probe);
    const result = {
      borderStyle: getComputedStyle(element).borderStyle,
      colourMatches: getComputedStyle(element.querySelector('.state')!).color === getComputedStyle(probe).color,
    };
    probe.remove();
    return result;
  })).toEqual({ borderStyle: 'dotted', colourMatches: true });

  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [{
      id: 'rollback-case', domain: 'rollback.invalid', status: 'new', disposition: 'unreviewed', tags: [], notes: [],
      source: 'manual', evidenceHistory: [], createdAt: NOW, updatedAt: NOW,
    }] },
  }, { clearStorage: true });
  await reviewWorkspaceBackup(page, { name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  const preview = workspaceArchivePreview(page);
  for (const checkbox of await preview.getByRole('checkbox').all()) {
    if (await checkbox.isChecked()) await checkbox.uncheck();
  }
  await workspaceArchiveSections(page).filter({ hasText: 'Cases' }).getByRole('checkbox').check();
  await workspaceArchiveSections(page).filter({ hasText: 'Campaigns' }).getByRole('checkbox').check();
  await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await failBrowserLocalManifestWrites(page, 'campaigns');
  await preview.getByRole('button', { name: 'Add selected data' }).click();
  await expect(workspaceArchiveStatus(page)).toContainText('No archive changes were kept');
  const domains = (await readBrowserLocalCollection(page, 'cases')).records.map((record) => record.value.domain);
  expect(domains).toEqual(['rollback.invalid']);
});

test('workspace rollback preserves a settings value changed after the import begins', async ({ page }) => {
  await page.goto('/dashboard');
  await seedArchiveWorkspace(page);
  const { content } = await downloadWorkspaceArchive(page);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [{
      id: 'settings-rollback-case', domain: 'settings-rollback.invalid', status: 'new', disposition: 'unreviewed', tags: [], notes: [],
      source: 'manual', evidenceHistory: [], createdAt: NOW, updatedAt: NOW,
    }] },
    'whoisleuth:theme:v1': 'dark',
  }, { clearStorage: true });
  await reviewWorkspaceBackup(page, { name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  const preview = workspaceArchivePreview(page);
  for (const checkbox of await preview.getByRole('checkbox').all()) {
    if (await checkbox.isChecked()) await checkbox.uncheck();
  }
  await workspaceArchiveSections(page).filter({ hasText: 'Cases' }).getByRole('checkbox').check();
  await workspaceArchiveSections(page).filter({ hasText: 'Workspace settings' }).getByRole('checkbox').check();
  await page.evaluate(() => {
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key: string, value: string) {
      if (key === 'whoisleuth:theme:v1' && value === 'light') {
        originalSetItem.call(this, key, 'system');
        throw new DOMException('A concurrent settings update won the import race.', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    };
  });
  await preview.getByRole('button', { name: 'Add selected data' }).click();

  await expect(workspaceArchiveStatus(page)).toContainText('could not be fully restored');
  expect(await page.evaluate(() => localStorage.getItem('whoisleuth:theme:v1'))).toBe('system');
  const domains = (await readBrowserLocalCollection(page, 'cases')).records.map((record) => record.value.domain);
  expect(domains).toEqual(['settings-rollback.invalid']);
});
