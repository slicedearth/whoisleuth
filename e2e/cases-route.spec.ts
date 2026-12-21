import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { openCaseMetadata, openCaseSection } from './console-navigation';
import { caseRecord, createCase, populatedCaseSourceJourney, populatedJourneyStore, snapshot } from './case-test-fixtures';
import { currentActionFixture } from './case-response-fixtures';
import {
  currentBrowserLocalDocument,
  expectNoHorizontalOverflow,
  failBrowserLocalCollectionReads,
  failNextBrowserLocalCollectionReadAfterWrite,
  holdBrowserLocalTransaction,
  migrateLegacyBrowserData,
  readBrowserLocalCollection,
  useTheme,
} from './helpers';

test('Evidence Bench keeps the active Case, earlier evidence and working draft together across widths', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  const at = '2026-06-01T00:00:00.000Z';
  const shared = ['ns.shared.example'];
  const first = caseRecord({ id: 'bench-case', domain: 'bench.example',
    evidenceHistory: [
      snapshot({ id: 'before', inputHostname: 'earlier.bench.example', pageTitle: 'Earlier title' }),
      snapshot({ id: 'later', capturedAt: '2026-06-02T00:00:00.000Z', nameservers: shared, inputHostname: 'later.bench.example' }),
    ],
    evidencePins: [{ id: 'saved-pin', checkpointId: null, field: 'http.status', category: 'http', label: 'Recorded page',
      value: 'Page supplied', source: 'Retained fixture', sourceState: 'complete', sourceSchema: null,
      observedAt: at, collectionDepth: 'deep', completeness: 'complete', truncated: false, transitionExpectation: null, limitations: [], createdAt: at }],
  });
  const other = caseRecord({ id: 'other-bench', domain: 'other.example', evidenceHistory: [snapshot({ nameservers: shared })] });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [first, other] }),
  }, { clearStorage: true, destination: '/cases?case=bench-case&section=evidence' });
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  const requests: string[] = [];
  page.on('request', request => { if (/\/api\/(lookup|bulk|domain-feed|discover)(?:[/?]|$)/u.test(request.url())) requests.push(request.url()); });
  const settings = page.getByRole('region', { name: 'Current investigation context', exact: true }).locator('details.context-settings');
  await settings.locator(':scope > summary').click();
  await settings.getByRole('combobox', { name: 'Presentation in this tab' }).selectOption('bench');
  await settings.locator(':scope > summary').click();
  const subjects = page.getByRole('navigation', { name: 'Bench subjects' });
  const workpad = page.getByRole('complementary', { name: 'Case workpad' });
  const evidence = page.getByRole('group', { name: 'Case evidence', exact: true });
  const views = page.getByRole('group', { name: 'Evidence Bench views' });
  const switchTo = (name: string) => views.getByRole('button', { name, exact: true }).click();
  await expect(subjects.getByRole('link', { name: /other\.example/u })).toContainText('Shared nameserver set');
  await expect(workpad).toBeVisible();
  await expect(evidence).toBeVisible();
  const references = page.getByRole('complementary', { name: 'Tab reference bench', exact: true });
  await expect(references).toContainText('Navigation trail');
  const tray = await references.boundingBox();
  const workspace = await page.locator('.investigation-content').boundingBox();
  expect(tray!.y + tray!.height).toBeLessThanOrEqual(workspace!.y);
  const [left, middle, right] = await Promise.all([subjects.boundingBox(), evidence.boundingBox(), workpad.boundingBox()]);
  expect(left!.x + left!.width).toBeLessThanOrEqual(middle!.x);
  expect(middle!.x + middle!.width).toBeLessThanOrEqual(right!.x);
  const limitation = evidence.getByText(/score is not comparable\./u).first();
  await expect(limitation).toBeVisible();
  expect(await limitation.evaluate(note =>
    getComputedStyle(note).fontSize === getComputedStyle(note.parentElement!).fontSize)).toBe(true);
  const note = workpad.getByRole('textbox', { name: 'Add note', exact: true });
  await note.fill('Pending Case note');
  await expect(subjects).toContainText('Other Cases · 1 of 1');
  const rail = page.getByRole('button', { name: /^(Hide|Show) Workpad/u });
  await rail.press('Enter');
  await expect(rail).toHaveAttribute('aria-expanded', 'false');
  await expect(rail).toContainText('Unsaved note');
  await expect(page.locator('[data-case-pane="Workpad"]')).toHaveCount(1);
  await expect(page.locator('[data-case-pane="Workpad"]')).toBeHidden();
  expect((await evidence.boundingBox())!.width).toBeGreaterThan(middle!.width);
  await rail.press('Enter');
  await expect(rail).toHaveAttribute('aria-expanded', 'true');
  await expect(note).toHaveValue('Pending Case note');
  await evidence.getByText('Compare checkpoints in this Case', { exact: true }).click();
  const comparison = evidence.getByRole('region', { name: 'Compare Case checkpoints' });
  await expect(comparison.getByRole('checkbox')).toHaveCount(2);
  for (const checkbox of await comparison.getByRole('checkbox').all()) await checkbox.check();
  await comparison.getByLabel('Interval to inspect').selectOption({ index: 1 });
  await expect(comparison.getByRole('heading', { name: 'Selected checkpoint interval' })).toBeVisible();
  await evidence.getByText('Compare checkpoints in this Case', { exact: true }).click();
  await evidence.getByRole('button', { name: 'Collapse all', exact: true }).click();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await switchTo('Workpad');
      await expect(note).toHaveValue('Pending Case note');
      await note.fill('Revising Case note');
      await expect(note).toBeFocused();
      await note.fill('Pending Case note');
      await expect(note).toHaveValue('Pending Case note');
      await expectNoHorizontalOverflow(page);
      await switchTo('Subjects');
      await expectNoHorizontalOverflow(page);
      await subjects.getByRole('button', { name: /earlier\.bench\.example/u }).click();
      await expect(views.getByRole('button', { name: 'Case', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(evidence.locator('.timeline-toggle[aria-expanded="true"]')).toBeFocused();
      await expect(evidence.locator('.timeline-detail')).toContainText('Earlier title');
      await expectNoHorizontalOverflow(page);
    }
  }
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).toEqual(before);
  await switchTo('Workpad');
  await workpad.getByRole('button', { name: 'Open decision editor' }).click();
  const assessment = page.getByRole('region', { name: 'Case assessment', exact: true });
  await assessment.getByRole('combobox', { name: 'Disposition', exact: true }).selectOption('suspicious');
  await assessment.getByRole('combobox', { name: 'Review reason', exact: true }).selectOption('other_reviewed');
  await assessment.getByLabel('Conclusion summary', { exact: true }).fill('Review the retained page');
  await assessment.getByLabel('Evidence-based rationale', { exact: true }).fill('There is a dated but limited observation.');
  await assessment.getByRole('checkbox', { name: /^Pin 1: Recorded page/u }).check();
  await assessment.getByRole('button', { name: 'Record conclusion', exact: true }).click();
  await expect(assessment.locator('ol.records > li')).toHaveCount(1);
  await switchTo('Workpad');
  await expect(note).toHaveValue('Pending Case note');
  await workpad.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(note).toHaveValue('');
  await switchTo('Subjects');
  await subjects.getByRole('link', { name: /other\.example/u }).click();
  await expect(page).toHaveURL('/cases?case=other-bench&section=evidence');
  await expect(page.getByRole('heading', { name: 'other.example', exact: true })).toBeVisible();
  const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(saved.records.find(item => item.value.id === first.id)?.value).toMatchObject({
    notes: [{ body: 'Pending Case note' }], decisions: [{ evidencePinIds: ['saved-pin'] }],
  });
  expect(saved.records.find(item => item.value.id === other.id)?.value).toMatchObject({ notes: [], decisions: [] });
  expect(requests).toEqual([]);
});

test('Case activity filters retained events, pages notes and reopens the exact snapshot', async ({ page }) => {
  const at = '2026-06-01T00:00:00.000Z';
  const action = currentActionFixture({ id: 'activity-action', type: 'registrar_report', recipient: 'Private recipient',
    contactSource: 'Private route', routeObservedAt: at, contactLimitations: [], dueAt: null, targetState: 'ready_for_review',
    reference: null, followUpAt: null, outcome: null, createdAt: at, updatedAt: '2026-06-09T00:00:00.000Z' });
  const record = caseRecord({ id: 'activity-case', domain: 'activity.example', actions: [action],
    evidenceHistory: [snapshot({ pageTitle: 'Recorded observation' })],
    notes: Array.from({ length: 13 }, (_, index) => ({ createdAt: new Date(Date.parse(at) + index * 1000).toISOString(), body: `Local observation ${index + 1}.` })),
  });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [record] }),
  }, { clearStorage: true, destination: '/cases?case=activity-case&section=history' });
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const feed = page.getByRole('region', { name: 'Case activity', exact: true });
  const events = feed.getByRole('list', { name: 'Retained Case events', exact: true }).getByRole('listitem');
  await expect(events.first()).toContainText('ready for review');
  await expect(feed).not.toContainText('Private recipient');
  await page.setViewportSize({ width: 320, height: 844 });
  const type = feed.getByRole('combobox', { name:'Event type', exact:true });
  await type.selectOption('Response');
  await expect(events).toHaveCount(2);
  await feed.getByLabel('Activity order').selectOption('oldest');
  await expect(events.first()).toContainText('drafting');
  await type.selectOption('Notes');
  await expect(events).toHaveCount(12);
  await feed.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(events).toHaveCount(1);
  await events.first().getByRole('button').click();
  await expect(page.locator('.notes > li:focus')).toContainText('Local observation 13.');
  await type.selectOption('Decisions');
  await expect(feed).toContainText('No retained events match this filter.');
  await type.selectOption('Evidence');
  await expectNoHorizontalOverflow(page);
  await feed.getByRole('button', { name: 'Inspect snapshot #1' }).click();
  await expect(page.locator('.timeline-detail')).toContainText('Recorded observation');
  await openCaseSection(page, 'History');
  await expect(type).toHaveValue('Evidence');
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(before);
});

test('retained Case inspection leaves the saved record and queue filters unchanged', async ({ page }, testInfo) => {
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [
      caseRecord({ id: 'peek-case', domain: 'peek.example', evidenceHistory: [snapshot()] }),
      caseRecord({ id: 'other-case', domain: 'other.example' }),
    ] }),
  }, { destination: '/cases' });
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()); });
  const search = page.getByRole('textbox', { name: 'Search', exact: true });
  await search.fill('peek');
  const workbench = page.getByRole('region', { name: 'Saved Case review', exact: true });
  const inspect = workbench.getByRole('button', { name: /^Inspect retained evidence/u });
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1280, 1920]) {
      await page.setViewportSize({ width, height: 844 });
      await inspect.focus(); await inspect.press('p');
      await expect(workbench.getByRole('heading', { name: 'peek.example', exact: true })).toBeFocused();
      await expect(workbench.getByRole('button', { name: 'Copy Case number', exact: true })).toBeVisible();
      await expect(workbench.getByRole('complementary')).toContainText('0 retained pins');
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`case-inspector-${theme}-${width}.png`), fullPage: true });
      await workbench.getByRole('button', { name: 'Back to queue', exact: true }).click();
      await expect(inspect).toBeFocused();
      await expect(search).toHaveValue('peek');
      await expect(page).toHaveURL('/cases');
    }
  }
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).toEqual(before);
  expect(requests).toEqual([]);
});

test('direct and legacy Cases navigation restore the same canonical selection', async ({ page }) => {
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', {
      cases: [caseRecord({ id: 'direct-case', domain: 'direct-case.example' })],
    }),
  }, { destination: '/cases?case=direct-case' });
  const header = page.locator('#case-head-direct-case');
  await expect(page.getByRole('heading', { name: 'direct-case.example', exact: true })).toBeVisible();
  await expect(header).toBeFocused();
  const navigation = page.getByRole('navigation', { name: 'Console', exact: true });
  await expect(navigation.getByRole('link', { name: /^Cases/u })).toHaveAttribute('aria-current', 'page');
  await expect(navigation.getByRole('link', { name: /^Review inbox/u })).not.toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'All Cases', exact: true })).toHaveAttribute('href', '/cases');
  await page.reload();
  await expect(header).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Case sections', exact: true })).toBeVisible();
  await page.goto('/monitor?view=cases&case=direct-case');
  await expect(header).toBeFocused();
  await expect(page).toHaveURL('/cases?case=direct-case');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await page.locator('#case-head-direct-case').click();
  await expect(page).toHaveURL('/cases?case=direct-case');
  await expect(page.getByRole('navigation', { name: 'Case sections', exact: true })).toBeVisible();
});

test('the command palette includes the direct Cases destination', async ({ page }) => {
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Search console navigation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Go to' });
  await dialog.getByRole('combobox', { name: 'Search pages and tools' }).fill('Cases');
  await dialog.getByRole('option', { name: /^Cases\b/u }).click();
  await expect(page).toHaveURL('/cases');
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Open a Case for a domain' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No cases yet' })).toBeVisible();
  // Filters, saved views and tag tools act on existing Cases, so an empty workspace has no choices to make.
  const workspace = page.getByRole('region', { name: 'Cases', exact: true });
  const tools = workspace.getByRole('group', { name: 'Case tools', exact: true });
  await expect(tools.locator('svg[data-sketch="records"]')).toBeVisible();
  await expect(tools.locator('summary').filter({ hasText: /^Draft inventory$/u })).toBeVisible();
  await expect(tools.locator('label').filter({ hasText: 'Import Cases JSON' })).toBeVisible();
  await expect(tools.locator('summary').filter({ hasText: 'Import external observations and claims' })).toBeVisible();
  await expect(workspace.getByRole('combobox')).toHaveCount(0);
  await expect(workspace.getByRole('button', { name: /export/iu }).first()).toBeDisabled();
});

test('missing direct Cases are explicit without selecting an unrelated record', async ({ page }) => {
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', {
      cases: [caseRecord({ id: 'retained-case', domain: 'retained-case.example' })],
    }),
  }, { destination: '/cases?case=missing-case#case-response-missing-case' });
  await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('That case is not available in this workspace.');
  await expect(page.locator('#case-head-retained-case')).toHaveAttribute('href', '/cases?case=retained-case');
  await expect(page.locator('.response-workspace')).toHaveCount(0);
});

test('direct Cases do not offer empty-state mutations when local storage is unreadable', async ({ page }) => {
  await page.goto('/cases');
  await expect(page.getByRole('textbox', { name: 'Open a Case for a domain' })).toBeVisible();
  await failBrowserLocalCollectionReads(page, 'cases');
  const navigation = page.getByRole('navigation', { name: 'Console', exact: true });
  await navigation.getByRole('link', { name: /^Bulk/u }).click();
  await expect(page).toHaveURL('/bulk');
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toHaveCount(0);
  await navigation.getByRole('link', { name: /^Cases/u }).click();
  await expect(page).toHaveURL('/cases');
  await expect(page.getByRole('heading', { name: 'Cases unavailable' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No cases yet' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open or create Case' })).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
});

test('the Case toolbar keeps its domain action on one line and fills narrow screens', async ({ page }) => {
  await page.goto('/cases');
  const domain = page.getByRole('textbox', { name: 'Open a Case for a domain' });
  const open = page.getByRole('button', { name: 'Open or create Case' });
  for (const width of [1440, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    const [field, action] = await Promise.all([domain.boundingBox(), open.boundingBox()]);
    expect(field).not.toBeNull(); expect(action).not.toBeNull();
    expect(Math.abs(action!.height - field!.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(action!.y - field!.y)).toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const actions = page.locator('.case-toolbar .top-actions > *');
  const [toolbar, first, last] = await Promise.all([page.locator('.case-toolbar form').boundingBox(), actions.first().boundingBox(), actions.last().boundingBox()]);
  expect(toolbar).not.toBeNull(); expect(first).not.toBeNull(); expect(last).not.toBeNull();
  expect(Math.abs(first!.x - toolbar!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(last!.x + last!.width - (toolbar!.x + toolbar!.width))).toBeLessThanOrEqual(1);
  await expectNoHorizontalOverflow(page);
});

test('Case creation preserves a later domain draft and opens records hidden by filters', async ({ page }) => {
  await page.goto('/cases');
  await createCase(page, 'existing-draft.example');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  const domain = page.getByRole('textbox', { name: 'Open a Case for a domain' });
  await domain.fill('submitted-draft.example');
  const release = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Open or create Case' }).click();
    await expect(page.getByRole('button', { name: 'Open or create Case' })).toBeDisabled();
    await domain.fill('later-draft.example');
  } finally {
    await release();
  }
  await expect(page.locator('.case-head', { hasText: 'submitted-draft.example' })).toBeVisible();
  await expect(domain).toHaveValue('later-draft.example');
  await expect(domain).toBeFocused();
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill('not-retained.example');
  await expect(page.locator('.case-head')).toHaveCount(0);
  await domain.fill('submitted-draft.example');
  await page.getByRole('button', { name: 'Open or create Case' }).click();
  await expect(page.getByRole('heading', { name: 'submitted-draft.example', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Search', exact: true })).toHaveValue('');
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(stored.records).toHaveLength(2);
});

test('Case note and tag saves preserve later drafts and conditional undo does not change another editor', async ({ page }) => {
  await page.goto('/cases');
  await createCase(page, 'other-editor.example');
  await createCase(page, 'submitted-editor.example');
  await openCaseSection(page, 'History');
  const note = page.getByRole('textbox', { name: 'Add note', exact: true });
  await note.fill('Submitted note');
  const releaseNote = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Adding…', exact: true })).toBeDisabled();
    await note.fill('Later note draft');
  } finally {
    await releaseNote();
  }
  await expect(page.locator('.notes')).toContainText('Submitted note');
  await expect(note).toHaveValue('Later note draft');
  await openCaseMetadata(page);
  const tags = page.getByRole('textbox', { name: /^Additional tags\b/u });
  await tags.fill('submitted-tag');
  const releaseTags = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Save tags', exact: true }).click();
    await tags.fill('later-tag-draft');
  } finally {
    await releaseTags();
  }
  const undo = page.getByRole('region', { name: 'Undo analyst change' });
  await expect(undo).toBeVisible();
  await expect(tags).toHaveValue('later-tag-draft');
  await Promise.all([
    page.waitForEvent('dialog').then(async dialog => {
      try {
        expect(dialog.type()).toBe('confirm');
        expect(dialog.message()).toMatch(/\b(?:unsaved|not saved)\b/iu);
        expect(dialog.message()).toMatch(/\b(?:lose|discard)\b/iu);
      }
      finally { await dialog.dismiss(); }
    }),
    page.getByRole('link', { name: 'All Cases', exact: true }).click(),
  ]);
  await expect(tags).toHaveValue('later-tag-draft');
  await openCaseSection(page, 'History');
  await expect(note).toHaveValue('Later note draft');
  await Promise.all([
    page.waitForEvent('dialog').then(async dialog => {
      try {
        expect(dialog.type()).toBe('confirm');
        expect(dialog.message()).toMatch(/\b(?:unsaved|not saved)\b/iu);
        expect(dialog.message()).toMatch(/\b(?:lose|discard)\b/iu);
      }
      finally { await dialog.accept(); }
    }),
    page.getByRole('link', { name: 'All Cases', exact: true }).click(),
  ]);
  await page.locator('.case-head', { hasText: 'other-editor.example' }).click();
  await openCaseMetadata(page);
  await tags.fill('other-unsaved-draft');
  await undo.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.undo-outcome')).toContainText('Restored the previous tags');
  await expect(tags).toHaveValue('other-unsaved-draft');
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  const submitted = stored.records.find(entry => entry.value.domain === 'submitted-editor.example');
  expect(submitted?.value.tags).toEqual([]);
  expect(submitted?.value.notes).toMatchObject([{ body: 'Submitted note' }]);
});

test('a committed Case note remains saved when refreshing the list fails', async ({ page }) => {
  await page.goto('/cases');
  await createCase(page, 'committed-note.example');
  await openCaseSection(page, 'History');
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await page.getByRole('textbox', { name: 'Add note', exact: true }).fill('Committed note');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('The change was saved, but cases could not be reread.');
  await expect(page.locator('.notes')).toContainText('Committed note');
  await expect(page.getByRole('textbox', { name: 'Add note', exact: true })).toHaveValue('');
  expect((await readBrowserLocalCollection(page, 'cases')).records[0]?.value.notes).toHaveLength(1);
});

test('Case creation completing after navigation does not return to its old editor', async ({ page }) => {
  await page.goto('/cases');
  await page.getByRole('textbox', { name: 'Open a Case for a domain' }).fill('background-save.example');
  const release = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Open or create Case' }).click();
    await expect(page.getByRole('button', { name: 'Open or create Case' })).toBeDisabled();
    await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: /^Bulk/u }).click();
    await expect(page).toHaveURL('/bulk');
  } finally {
    await release();
  }
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(stored.records[0]?.value.domain).toBe('background-save.example');
  await expect(page).toHaveURL('/bulk');
  await expect(page.getByRole('heading', { name: 'Bulk', exact: true })).toBeVisible();
});

for (const anotherCase of [false, true]) {
  test(`a pending new Case does not replace later edits in ${anotherCase ? 'another' : 'the same'} retained Case`, async ({ page }) => {
    await page.goto('/cases');
    await migrateLegacyBrowserData(page, {
      'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', {
        cases: [
          caseRecord({ id: 'first-editor', domain: 'first-editor.example' }),
          caseRecord({ id: 'second-editor', domain: 'second-editor.example' }),
        ],
      }),
    }, { destination: '/cases?case=first-editor' });
    await expect(page.getByRole('heading', { name: 'first-editor.example', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'All Cases', exact: true }).click();
    await page.getByRole('textbox', { name: 'Open a Case for a domain' }).fill('pending-creation.example');
    const release = await holdBrowserLocalTransaction(page);
    const selected = anotherCase ? 'second-editor' : 'first-editor';
    try {
      await page.getByRole('button', { name: 'Open or create Case' }).click();
      await expect(page.getByRole('button', { name: 'Open or create Case' })).toBeDisabled();
      await page.locator(`#case-head-${selected}`).click();
      await openCaseSection(page, 'History');
      await page.getByRole('textbox', { name: 'Add note', exact: true }).fill('Later retained-Case note');
      await openCaseMetadata(page);
      await page.getByRole('textbox', { name: /^Additional tags\b/u }).fill('later-retained-tag');
    } finally {
      await release();
    }
    await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('Opened a new case for pending-creation.example.');
    await expect(page.getByRole('heading', { name: `${selected}.example`, exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: /^Additional tags\b/u })).toHaveValue('later-retained-tag');
    await expect(page.getByRole('textbox', { name: /^Additional tags\b/u })).toBeFocused();
    expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 3 })).records).toHaveLength(3);
    await expect(page).toHaveURL(`/cases?case=${selected}`);
    await openCaseSection(page, 'History');
    await expect(page.getByRole('textbox', { name: 'Add note', exact: true })).toHaveValue('Later retained-Case note');
  });
}

test('Cases first use and retained records remain readable across major widths and themes', async ({ page }, testInfo) => {
  test.slow();
  await page.goto('/cases');
  const viewports = [
    { width: 320, height: 700 }, { width: 390, height: 844 },
    { width: 1024, height: 768 }, { width: 1280, height: 720 },
    { width: 1920, height: 1080 }, { width: 2560, height: 1440 },
    { width: 3840, height: 2160 },
  ];
  const headingPositions = new Map<string, number>();
  for (const populated of [false, true]) {
    if (populated) {
      await migrateLegacyBrowserData(page, {
        'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', {
          cases: [caseRecord({
            id: 'case-layout', domain: 'retained-investigation.example',
            disposition: 'suspicious', evidenceHistory: [snapshot()],
            notes: [{ createdAt: '2026-06-01T00:00:00.000Z', body: 'Source limitations remain under review.' }],
          })],
        }),
      }, { destination: '/cases' });
    }
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => localStorage.setItem('whoisleuth:theme:v1', value), theme);
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const heading = page.getByRole('heading', { name: 'Cases', exact: true });
        const domain = page.getByRole('textbox', { name: 'Open a Case for a domain' });
        await expect(heading).toBeVisible();
        await expect(domain).toBeVisible();
        await expect(page.locator('input[type="file"]').first()).toBeAttached();
        await expect(page.getByRole('button', { name: /^Review calibration export/u })).toHaveCount(0);
        if (populated) {
          await expect(page.locator('#case-head-case-layout')).toBeVisible();
          await page.locator('#case-head-case-layout').click();
          await openCaseSection(page, 'History');
          await expect(page.getByRole('textbox', { name: 'Add note', exact: true })).toBeVisible();
          await page.getByRole('link', { name: 'All Cases', exact: true }).click();
        } else {
          await expect(page.getByRole('heading', { name: 'No cases yet' })).toBeVisible();
        }
        await expectNoHorizontalOverflow(page);
        await domain.focus();
        await expect(domain).toBeFocused();
        await page.evaluate(() => window.scrollTo(0, 0));
        const bounds = await heading.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.y).toBeGreaterThanOrEqual(0);
        expect(bounds!.y + bounds!.height).toBeLessThan(viewport.height / 2);
        const key = `${theme}-${viewport.width}`;
        if (populated) expect(Math.abs(bounds!.y - headingPositions.get(key)!)).toBeLessThanOrEqual(1);
        else headingPositions.set(key, bounds!.y);
        const main = await page.getByRole('main').boundingBox();
        const header = await page.getByRole('banner').boundingBox();
        expect(main).not.toBeNull();
        expect(header).not.toBeNull();
        expect(Math.abs(main!.y - header!.y - header!.height)).toBeLessThanOrEqual(1);
        const button = await page.getByRole('button', { name: 'Open or create Case' }).boundingBox();
        expect(button).not.toBeNull();
        expect(button!.height).toBeGreaterThanOrEqual(44);
        const name = `cases-${populated ? 'retained' : 'empty'}-${theme}-${viewport.width}.png`;
        const screenshot = testInfo.outputPath(name);
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: screenshot }); }
        if (captureVisualEvidenceEnabled()) { await testInfo.attach(name, { path: screenshot, contentType: 'image/png' }); }
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('a populated browser-storage workspace finds a Case, opens its supporting evidence and returns with the selection intact', async ({ page }, testInfo) => {
  test.slow();
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': populatedJourneyStore() }, { clearStorage: true, destination: '/cases' });
  await populatedCaseSourceJourney(page, testInfo, 'browser-storage');
});
