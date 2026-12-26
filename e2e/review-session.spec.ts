import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { currentCaseFixture, currentCaseCollection } from '../test/support/current-case.mts';
import { openCaseMetadata, openInboxReview, inboxReviewControls } from './console-navigation';
import { migrateLegacyBrowserData, readBrowserLocalCollection, expectNoHorizontalOverflow, expectFocusedResultsVisible, useTheme, failNextBrowserLocalCollectionRead } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { REVIEW_SESSION_SCHEMA, REVIEW_SESSION_VERSION } from '../packages/contracts/review-session-contract.mts';

const NOW = '2026-09-13T10:00:00.000Z';
test.use({ timezoneId: 'America/New_York' });
async function seed(page: Page, count = 30) {
  await page.clock.setFixedTime(NOW);
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentCaseCollection(
    Array.from({ length: count }, (_, index) => currentCaseFixture({ id: `resume-${String(index).padStart(2, '0')}`, domain: `resume${String(index).padStart(2, '0')}.example`,
      status: 'new', createdAt: NOW, updatedAt: NOW })),
  ) }, { clearStorage: true, destination: '/monitor?view=inbox&queue=all' });
}
async function checkpoint(page: Page) {
  const control = page.locator('.review-session');
  if (await control.getAttribute('open') === null) await control.locator(':scope > summary').click();
  await expect(control.getByRole('button', { name: 'Save current position', exact: true })).toBeEnabled();
  return control;
}

test('skipping does not save and moving after a save opens the next retained item', async ({ page }) => {
  await seed(page, 4);
  const inbox = page.getByRole('region', { name: 'Review inbox', exact: true });
  await inbox.getByText('Advanced filters', { exact: true }).click();
  await inbox.getByRole('combobox', { name: 'Item type', exact: true }).selectOption('case');
  const items = inbox.locator('.items > li');
  await expect(items).toHaveCount(4);
  await items.first().getByRole('button', { name: 'Skip to next unresolved' }).press('Enter');
  await expect(items.nth(1).locator(':scope > article > header > h4')).toBeFocused();
  expect((await readBrowserLocalCollection(page, 'analyst_review_state')).records).toHaveLength(0);
  await items.nth(1).locator('details.lifecycle-controls > summary').click();
  await items.nth(1).getByRole('combobox', { name:'Review outcome', exact:true }).selectOption('open');
  await items.nth(1).getByLabel('Rationale', { exact:true }).fill('Still waiting for the original.');
  await items.nth(1).getByRole('button', { name: 'Save and review next' }).press('Enter');
  await expect(items.nth(2).locator(':scope > article > header > h4')).toBeFocused();
  const saved = await readBrowserLocalCollection(page, 'analyst_review_state', { minimumRecords:1 });
  expect(saved.records).toHaveLength(1);
  expect(saved.records[0]!.value.rationale).toBe('Still waiting for the original.');
});

test('review navigation spans pages and an explicit checkpoint restores filters, selection and separate drafts', async ({ page }, testInfo) => {
  const requests: string[] = [];
  await page.route(/\/api\/(lookup|dns|tls|certificates?|certificate-transparency)(\/|\?|$)/u, async route => { requests.push(route.request().url()); await route.abort(); });
  await seed(page);
  const checkpointSummary = page.locator('.review-session > summary');
  await expect(checkpointSummary).toContainText('Pause and resume review');
  await expect(checkpointSummary).toContainText('No saved checkpoint');
  await checkpointSummary.focus(); await checkpointSummary.press('Enter');
  await expect(page.getByRole('region', { name: 'Current review position', exact: true })).toContainText('0 unfinished review forms');
  expect((await readBrowserLocalCollection(page, 'review_session')).records).toHaveLength(0);
  await checkpointSummary.press('Enter');
  const inbox = page.getByRole('region', { name: 'Review inbox', exact: true });
  await inbox.getByText('Advanced filters', { exact: true }).click();
  await inbox.getByRole('combobox', { name: 'Item type', exact: true }).selectOption('case');
  await inbox.getByRole('combobox', { name: 'Source', exact: true }).selectOption('case');
  const items = inbox.locator('.items > li');
  await expect(items).toHaveCount(25);
  const inspectFirst = inboxReviewControls(page).first();
  await expect(inspectFirst, 'the first review is open beside the queue').toHaveAttribute('aria-pressed', 'true');
  await expect(inbox.getByRole('button', { name: 'Back to queue', exact: true, includeHidden: true })).toBeHidden();
  await items.first().locator(':scope > article > header > h4').focus();
  await page.keyboard.press('Escape');
  await expect(inspectFirst).toHaveAttribute('aria-pressed', 'false');
  await inspectFirst.focus(); await inspectFirst.press('p');
  await expect(items.first()).toBeVisible();
  await expect(inbox.getByRole('heading', { name: 'Review 1 of 30', exact: true })).toBeFocused();
  await items.first().locator('details.lifecycle-controls > summary').click();
  await items.first().getByRole('combobox', { name: 'Review outcome', exact: true }).selectOption('open');
  await items.first().getByLabel('Rationale', { exact: true }).fill('Unfinished first review.\nKeep the contrary observation.');
  await items.first().getByLabel('Next review', { exact: true }).fill('2026-10-15T12:30:45.678');
  await openInboxReview(inboxReviewControls(page).nth(1));
  await openInboxReview(inboxReviewControls(page).first());
  await expect(items.first().getByLabel('Rationale', { exact: true })).toHaveValue('Unfinished first review.\nKeep the contrary observation.');
  await items.first().locator(':scope > article > header > h4').focus();
  await page.keyboard.press('Escape');
  const detailId = await items.first().getAttribute('id');
  await expect(inbox.locator(`button[aria-controls=${JSON.stringify(detailId)}]`)).toBeFocused();
  await openInboxReview(inboxReviewControls(page).first());
  const firstTitle = await items.first().getByRole('heading').textContent();
  await openInboxReview(inboxReviewControls(page).nth(24));
  await items.nth(24).getByRole('button', { name: 'Next item', exact: true }).click();
  const pages = inbox.getByRole('navigation', { name: 'Review inbox pages', exact: true });
  await expect(pages.getByRole('status')).toHaveText('Page 2 of 2');
  await expect(items).toHaveCount(5);
  await expect(items.first().locator(':scope > article > header > h4')).toBeFocused();
  const selectedTitle = await items.first().getByRole('heading').textContent();
  let control = await checkpoint(page);
  await expect(control.getByRole('region', { name: 'Current review position', exact: true })).toContainText('1 unfinished review form');
  await expect(control.getByRole('region', { name: 'Saved review checkpoint', exact: true })).toHaveCount(0);
  await control.getByRole('textbox', { name: 'Question for your next review (optional)', exact: true }).fill('Which retained observations still need independent support?');
  await control.getByRole('button', { name: 'Save current position', exact: true }).click();
  await expect(control.getByRole('status')).toContainText('Review position saved');
  const cases = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 30 });
  const saved = (await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value;
  expect(saved.drafts).toHaveLength(1);
  expect(saved.drafts[0]!.rationale).toContain('contrary observation');
  expect(saved.question).toBe('Which retained observations still need independent support?');
  expect(saved.baseline).not.toBeNull();
  expect(saved.baseline!.items).toHaveLength(30);
  expect(saved.baseline!.sourcesAvailable).toBe(true);
  expect(saved.baseline!.truncated).toBe(false);
  expect(saved.baseline!.items.every((item: Record<string, unknown>) => Object.keys(item).sort().join(',') === 'completeness,id,materialFingerprint,sourceIds,subjectKey')).toBe(true);
  await expect(control.getByRole('region', { name: 'Saved review checkpoint', exact: true })).toContainText('1 review-form copy');
  await expect(checkpointSummary.locator('time')).toHaveAttribute('datetime', saved.updatedAt);
  await items.first().locator('details.lifecycle-controls > summary').click();
  await items.first().getByLabel('Rationale', { exact: true }).fill('This later draft is not in the saved checkpoint.');
  await expect(control.getByRole('region', { name: 'Current review position', exact: true })).toContainText('2 unfinished review forms');
  await expect(control.getByRole('region', { name: 'Saved review checkpoint', exact: true })).toContainText('1 review-form copy');
  expect((await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value).toEqual(saved);
  await page.reload();
  control = await checkpoint(page);
  await control.getByRole('button', { name: 'Resume saved review', exact: true }).click();
  await expect(pages.getByRole('status')).toHaveText('Page 2 of 2');
  await expect(items.first().getByRole('heading')).toHaveText(selectedTitle!);
  await expect(items.first().locator(':scope > article > header > h4')).toBeFocused();
  const briefing = control.getByRole('region', { name: 'Return-to-work briefing', exact: true });
  await expect(briefing).toContainText(`${selectedTitle} · unchanged`);
  await expect(briefing).toContainText('1 restored from the checkpoint · 0 already-open forms kept');
  await expect(briefing).toContainText('30 at resume, not a count of newly collected evidence');
  await expect(briefing).toContainText(saved.question!);
  await expect(briefing).toContainText('30 unchanged · 0 changed · 0 newly matching');
  await inbox.getByText('Advanced filters · 2 active', { exact: true }).click();
  await expect(inbox.getByRole('combobox', { name: 'Item type', exact: true })).toHaveValue('case');
  await expect(inbox.getByRole('combobox', { name: 'Source', exact: true })).toHaveValue('case');
  await items.first().getByRole('button', { name: 'Previous item', exact: true }).click();
  await expect(pages.getByRole('status')).toHaveText('Page 1 of 2');
  await expect(items.nth(24).locator(':scope > article > header > h4')).toBeFocused();
  await openInboxReview(inboxReviewControls(page).first());
  await expect(items.first().getByRole('heading')).toHaveText(firstTitle!);
  await items.first().locator('details.lifecycle-controls > summary').click();
  await expect(items.first().getByLabel('Rationale', { exact: true })).toHaveValue('Unfinished first review.\nKeep the contrary observation.');
  await expect(items.first().getByLabel('Next review', { exact: true })).toHaveValue('2026-10-15T12:30:45.678');
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 30 })).records).toEqual(cases.records);
  expect((await readBrowserLocalCollection(page, 'analyst_review_state')).records).toHaveLength(0);
  await items.first().getByRole('button', { name: 'Record decision', exact: true }).click();
  const decision = (await readBrowserLocalCollection(page, 'analyst_review_state', { minimumRecords: 1 })).records[0]!.value;
  expect(decision.reviewDueAt).toBe('2026-10-15T12:30:45.678Z');
  expect(decision.rationale).toBe('Unfinished first review. Keep the contrary observation.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const density of ['comfortable', 'compact'] as const) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: /^Colour theme,/u }).click();
    await page.getByLabel('Reading density').selectOption(density);
    await page.getByLabel('Reading density').press('Escape');
    await expect(page.locator('html')).toHaveAttribute('data-density', density);
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      for (const [width, height] of [[320, 700], [390, 844], [1024, 768], [1280, 720]] as const) {
        await page.setViewportSize({ width, height }); await expectNoHorizontalOverflow(page);
        await control.getByRole('button', { name: 'Save current position', exact: true }).focus();
        await page.keyboard.press('Shift+Tab');
        const questionInput = control.getByRole('textbox', { name: 'Question for your next review (optional)', exact: true });
        await expectFocusedResultsVisible(page, questionInput, questionInput);
        expect((await new AxeBuilder({ page }).include('.review-session').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
        if ((width === 320 || width === 1280) && captureVisualEvidenceEnabled()) {
          await page.screenshot({ path: testInfo.outputPath(`review-session-${density}-${theme}-${width}-viewport.png`) });
          await control.screenshot({ path: testInfo.outputPath(`review-session-${density}-${theme}-${width}.png`) });
        }
      }
    }
  }
  await failNextBrowserLocalCollectionRead(page, 'review_session');
  await control.getByRole('button', { name: 'Reload saved position', exact: true }).click();
  await expect(control.getByRole('status')).toContainText('could not be read');
  await expect(checkpointSummary).toContainText('Saved checkpoint unavailable');
  await expect(control.getByRole('region', { name: 'Saved review checkpoint', exact: true })).toHaveCount(0);
  await expect(briefing).toHaveCount(0);
  await expect(control.getByRole('button', { name: 'Save current position', exact: true })).toBeDisabled();
  await expect(control.getByRole('button', { name: 'Resume saved review', exact: true })).toBeDisabled();
  expect((await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value).toEqual(saved);
  if (captureVisualEvidenceEnabled()) await control.screenshot({ path: testInfo.outputPath('review-session-unavailable.png') });
  await control.getByRole('button', { name: 'Reload saved position', exact: true }).click();
  await expect(checkpointSummary.locator('time')).toHaveAttribute('datetime', saved.updatedAt);
  await expect(control.getByRole('region', { name: 'Saved review checkpoint', exact: true })).toContainText('1 review-form copy');
  expect(requests).toEqual([]);
});

test('saving a review position rejects a peer-tab creation or replacement until explicitly reloaded', async ({ page, context }) => {
  await seed(page, 2);
  const peer = await context.newPage();
  try {
    await peer.clock.setFixedTime(NOW); await peer.goto('/monitor?view=inbox&queue=all');
    const current = await checkpoint(page), other = await checkpoint(peer);
    await current.getByRole('button', { name: 'Save current position', exact: true }).click();
    await expect(current.getByRole('status')).toContainText('Review position saved');
    const first = (await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records;
    await other.getByRole('button', { name: 'Save current position', exact: true }).click();
    await expect(other.getByRole('status')).toContainText('Another tab saved a review position');
    expect((await readBrowserLocalCollection(peer, 'review_session', { minimumRecords: 1 })).records).toEqual(first);
    await other.getByRole('button', { name: 'Reload saved position', exact: true }).click();
    await other.getByRole('button', { name: 'Save current position', exact: true }).click();
    await expect(other.getByRole('status')).toContainText('Review position saved');
    await current.getByRole('button', { name: 'Save current position', exact: true }).click();
    await expect(current.getByRole('status')).toContainText('Nothing was overwritten');
  } finally { await peer.close(); }
});

test('resume compares the saved filtered view and keeps a newer question without treating matches as new collection', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { const path = new URL(request.url()).pathname; if (path.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(path)) requests.push(path); });
  await seed(page, 2);
  const inbox = page.getByRole('region', { name: 'Review inbox', exact: true });
  await inbox.getByText('Advanced filters', { exact: true }).click();
  await inbox.getByRole('textbox', { name: 'Case', exact: true }).fill('resume00');
  await expect(inbox.locator('.items > li')).toHaveCount(1);
  let control = await checkpoint(page);
  await control.getByRole('textbox', { name: 'Question for your next review (optional)', exact: true }).fill('What still needs an independent source?');
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.exposeFunction('holdReviewCheckpointDigest', async () => { entered(); await held; });
  await page.evaluate(() => {
    const original = SubtleCrypto.prototype.digest;
    SubtleCrypto.prototype.digest = async function(algorithm, input) {
      const bytes = ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
      if (!new TextDecoder().decode(bytes).includes('What still needs an independent source?')) return original.call(this, algorithm, input);
      SubtleCrypto.prototype.digest = original;
      const digest = await original.call(this, algorithm, input);
      await (window as unknown as { holdReviewCheckpointDigest: () => Promise<void> }).holdReviewCheckpointDigest();
      return digest;
    };
  });
  try {
    await control.getByRole('button', { name: 'Save current position', exact: true }).click();
    await started;
    await control.getByRole('textbox', { name: 'Question for your next review (optional)', exact: true }).fill('A newer question while the save completes.');
    await inbox.getByRole('textbox', { name: 'Case', exact: true }).fill('resume01');
    release();
    await expect(control.getByRole('status')).toContainText('Review position saved');
    await expect(control.getByRole('textbox', { name: 'Question for your next review (optional)', exact: true })).toHaveValue('A newer question while the save completes.');
  } finally { release(); }
  const saved = (await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value;
  expect(saved.question).toBe('What still needs an independent source?');
  expect(saved.filters.caseQuery).toBe('resume00');
  expect(saved.baseline).not.toBeNull();
  expect(saved.baseline!.items).toHaveLength(1);
  const cases = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records.map(record => record.value);
  const changed = cases.map(record => record.id === 'resume-00' ? { ...record, status: 'reviewing', updatedAt: '2026-09-13T11:00:00.000Z' } : record);
  changed.push(currentCaseFixture({ id: 'resume-new-match', domain: 'resume00-child.example', status: 'new', createdAt: NOW, updatedAt: NOW }));
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: changed },
    'whoisleuth-review-session-v1': { schema: REVIEW_SESSION_SCHEMA, version: REVIEW_SESSION_VERSION, records: [saved] },
  }, { clearStorage: true, destination: '/monitor?view=inbox&queue=all' });
  control = await checkpoint(page);
  await control.getByRole('textbox', { name: 'Question for your next review (optional)', exact: true }).fill('Keep this newer unfinished question.');
  await control.getByRole('button', { name: 'Resume saved review', exact: true }).click();
  const briefing = control.getByRole('region', { name: 'Return-to-work briefing', exact: true });
  await expect(briefing).toContainText('What still needs an independent source?');
  await expect(briefing).toContainText('0 unchanged · 1 changed · 1 newly matching · 0 ambiguous · 0 unavailable or not comparable');
  await expect(inbox.locator('.items > li')).toHaveCount(2);
  await expect(control.getByRole('textbox', { name: 'Question for your next review (optional)', exact: true })).toHaveValue('Keep this newer unfinished question.');
  expect((await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value).toEqual(saved);
  expect((await readBrowserLocalCollection(page, 'analyst_review_state')).records).toHaveLength(0);
  expect(requests).toEqual([]);
});

test('resume keeps newer open forms and does not substitute another review after a saved Case is removed', async ({ page }) => {
  await seed(page, 2);
  let item = await openInboxReview(inboxReviewControls(page).first());
  await item.locator('details.lifecycle-controls > summary').click();
  await item.getByRole('combobox', { name: 'Review outcome', exact: true }).selectOption('open');
  await item.getByLabel('Rationale', { exact: true }).fill('Earlier checkpoint reasoning.');
  let control = await checkpoint(page);
  await control.getByRole('button', { name: 'Save current position', exact: true }).click();
  await expect(control.getByRole('status')).toContainText('Review position saved');
  const saved = (await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value;
  const cases = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records;
  expect(saved.selected?.caseId).toBeTruthy();
  await item.getByLabel('Rationale', { exact: true }).fill('Newer reasoning kept in the open form.');
  await control.getByRole('button', { name: 'Resume saved review', exact: true }).click();
  await expect(control.getByRole('region', { name: 'Return-to-work briefing', exact: true })).toContainText('0 restored from the checkpoint · 1 already-open forms kept');
  item = page.locator('.review-inbox .items > li').first();
  await item.locator('details.lifecycle-controls > summary').click();
  await expect(item.getByLabel('Rationale', { exact: true })).toHaveValue('Newer reasoning kept in the open form.');
  expect((await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value).toEqual(saved);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records).toEqual(cases);
  expect((await readBrowserLocalCollection(page, 'analyst_review_state')).records).toHaveLength(0);

  await item.getByRole('link', { name: 'Open Case', exact: true }).click();
  await page.locator('.case-more > summary').click();
  page.once('dialog', dialog => { void dialog.accept(); });
  await page.getByRole('button', { name: 'Delete case', exact: true }).click();
  const remaining = cases.filter(record => record.value.id !== saved.selected?.caseId);
  expect(remaining).toHaveLength(1);
  await expect.poll(async () => (await readBrowserLocalCollection(page, 'cases')).records).toEqual(remaining);
  await page.goto('/monitor?view=inbox&queue=all');
  control = await checkpoint(page);
  await control.getByRole('button', { name: 'Resume saved review', exact: true }).click();
  const briefing = control.getByRole('region', { name: 'Return-to-work briefing', exact: true });
  await expect(briefing).toContainText('No current review selected · unavailable');
  await expect(briefing).toContainText('1 unchanged · 0 changed · 0 newly matching · 0 ambiguous · 1 unavailable or not comparable');
  await expect(briefing).toContainText('1 restored from the checkpoint · 0 already-open forms kept');
  await expect(page.locator('.review-inbox .items > li')).toHaveCount(1);
  await expect(page.locator('.review-inbox .items > li:not([hidden])')).toHaveCount(0);
  const drafts = page.locator('.current-drafts');
  await drafts.locator(':scope > summary').click();
  await expect(drafts).toContainText('Earlier checkpoint reasoning.');
  expect((await readBrowserLocalCollection(page, 'cases')).records).toEqual(remaining);
  expect((await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value).toEqual(saved);
  expect((await readBrowserLocalCollection(page, 'analyst_review_state')).records).toHaveLength(0);
});

test('returning from a Case revalidates the saved review and blocks an older-evidence draft', async ({ page }) => {
  await seed(page, 1);
  const item = await openInboxReview(inboxReviewControls(page).first());
  await item.locator('details.lifecycle-controls > summary').click();
  await item.getByRole('combobox', { name: 'Review outcome', exact: true }).selectOption('open');
  await item.getByLabel('Rationale', { exact: true }).fill('An earlier-evidence draft.');
  const control = await checkpoint(page);
  await control.getByRole('button', { name: 'Save current position', exact: true }).click();
  await expect(control.getByRole('status')).toContainText('Review position saved');
  await item.getByRole('link', { name: 'Open Case', exact: true }).click();
  await openCaseMetadata(page);
  await page.getByRole('combobox', { name: /^Status/u }).selectOption('reviewing');
  await expect(page.getByRole('status', { name: 'Case workspace action status', exact: true })).toContainText('Set resume00.example to Reviewing.');
  await page.reload();
  await page.getByRole('link', { name: 'Return to saved review', exact: true }).click();
  await expect(page.locator('.review-session').getByRole('status')).toContainText('changed since this checkpoint');
  await expect(page.getByRole('region', { name: 'Return-to-work briefing', exact: true })).toContainText('· changed');
  await expect(page.getByRole('region', { name: 'Return-to-work briefing', exact: true })).toContainText('0 unchanged · 1 changed · 0 newly matching');
  await item.locator('details.lifecycle-controls > summary').click();
  await expect(item.getByLabel('Rationale', { exact: true })).toHaveValue('An earlier-evidence draft.');
  await expect(item.getByRole('button', { name: 'Record decision', exact: true })).toBeDisabled();
  await item.getByRole('button', { name: 'Use draft with current evidence', exact: true }).click();
  await expect(item.getByRole('button', { name: 'Record decision', exact: true })).toBeEnabled();
  expect((await readBrowserLocalCollection(page, 'analyst_review_state')).records).toHaveLength(0);
});

test('an uncertain restored review cannot be resubmitted and draft removal recovers keyboard focus', async ({ page }) => {
  await seed(page, 1);
  let item = await openInboxReview(inboxReviewControls(page).first());
  await item.locator('details.lifecycle-controls > summary').click();
  await item.getByRole('combobox', { name: 'Review outcome', exact: true }).selectOption('open');
  await item.getByLabel('Rationale', { exact: true }).fill('Keep this uncertain review separate from committed decisions.');
  let control = await checkpoint(page);
  await control.getByRole('button', { name: 'Save current position', exact: true }).click();
  await expect(control.getByRole('status')).toContainText('Review position saved');
  const cases = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records.map(record => record.value);
  const saved = (await readBrowserLocalCollection(page, 'review_session', { minimumRecords: 1 })).records[0]!.value;
  expect(saved.drafts).toHaveLength(1);
  const uncertainSaved = { ...saved, drafts: saved.drafts.map(draft => ({ ...draft, uncertain: true })) };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases },
    'whoisleuth-review-session-v1': { schema: REVIEW_SESSION_SCHEMA, version: REVIEW_SESSION_VERSION, records: [uncertainSaved] },
  }, { clearStorage: true, destination: '/monitor?view=inbox&queue=all' });
  control = await checkpoint(page);
  await control.getByRole('button', { name: 'Resume saved review', exact: true }).click();
  await expect(control.getByRole('region', { name: 'Return-to-work briefing', exact: true })).toContainText('1 form still requires review of the saved record before another submission');
  item = page.locator('.review-inbox .items > li').first();
  await item.locator('details.lifecycle-controls > summary').click();
  await expect(item.getByText('This draft may already have been saved.', { exact: false })).toBeVisible();
  await expect(item.getByRole('button', { name: 'Record decision', exact: true })).toBeDisabled();
  await expect(item.getByLabel('Rationale', { exact: true })).toBeDisabled();
  const drafts = page.locator('.current-drafts');
  await drafts.locator(':scope > summary').click();
  await expect(drafts).toContainText('does not cancel or undo a write');
  await drafts.getByRole('button', { name: /^Discard uncertain draft 1:/u }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#review-inbox-title')).toBeFocused();
  await expect(drafts).toHaveCount(0);
  await item.locator('details.lifecycle-controls > summary').click();
  await expect(item.getByLabel('Rationale', { exact: true })).toHaveValue('');
  expect((await readBrowserLocalCollection(page, 'analyst_review_state')).records).toHaveLength(0);
  await control.getByRole('button', { name: 'Discard saved position and forms', exact: true }).click();
  await expect(control.getByRole('button', { name: 'Save current position', exact: true })).toBeFocused();
  await expect(control.locator('summary')).toContainText('No saved checkpoint');
  await expect(control.getByRole('region', { name: 'Saved review checkpoint', exact: true })).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'review_session')).records).toHaveLength(0);
});
