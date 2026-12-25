import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ALLOWED_ORIGIN, expect, test } from './fixtures';
import { caseRecord, createCase, openCasesView, openCaseResponseWorkspace, openSeededTimelineCase } from './case-test-fixtures';
import { addFixtureCasePin, currentActionFixture } from './case-response-fixtures';
import { openCaseSection } from './console-navigation';
import { expectNoHorizontalOverflow, failNextBrowserLocalCollectionRead, failNextBrowserLocalManifestWrite, holdNextBrowserLocalCommitAcknowledgement, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { downloadWorkspaceArchive, workspaceArchiveRegion } from './workspace-backup';
import { caseStoreAtCapacity } from '../test/workspace-backup-capacity-fixture.mts';
import { beginBrowserInteractionReadiness, readBrowserInteractionReadiness } from './performance-sampling';

async function pinForm(page: Page) {
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Evidence');
  const details = workspace.locator('details').filter({ has: page.getByText('Pin an observed fact', { exact: true }) });
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  return details.locator('form').first();
}

test('packet inputs entered before the native disclosure event survive initial defaults', { tag: '@cross-browser-critical' }, async ({ page }) => {
  const record = caseRecord({ id: 'case-queued-packet', domain: 'queued-packet.invalid', actions: [currentActionFixture({
    id: 'action-only', type: 'internal_review', recipient: 'Fixture reviewer', contactSource: 'Analyst supplied internal owner',
    routeObservedAt: null, contactLimitations: ['Internal review only'], dueAt: null, targetState: 'ready_for_review',
    reference: null, followUpAt: null, outcome: null, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z',
  })] });
  await openSeededTimelineCase(page, record.domain, [record]);
  await addFixtureCasePin(page, 'Queued packet observation');
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseSection(page, 'Response');
  const packet = workspace.locator('details', { hasText: 'Prepare a reviewed abuse evidence packet' });
  const category = packet.getByLabel('Abuse category', { exact: true });
  const urls = packet.getByLabel('Exact abusive HTTP(S) URLs');
  const action = packet.getByRole('combobox', { name: 'Case action for this packet', exact: true, includeHidden: true });
  const evidence = packet.getByRole('checkbox', { name: /Queued packet observation/, includeHidden: true });
  await expect(packet).not.toHaveAttribute('open', '');
  await expect(action.locator('option[value="action-only"]')).toHaveCount(1);
  await page.evaluate(async ({ details, category, urls, action, evidence }) => {
    if (!(details instanceof HTMLDetailsElement) || !(category instanceof HTMLInputElement)
      || !(urls instanceof HTMLTextAreaElement) || !(action instanceof HTMLSelectElement)
      || !(evidence instanceof HTMLInputElement)) throw new Error('Packet controls are missing.');
    const toggled = new Promise<void>(resolve => details.addEventListener('toggle', () => queueMicrotask(resolve), { once: true }));
    // Native toggle notification is queued: editing in the opening task must
    // still take precedence over defaults applied when that event arrives.
    details.open = true;
    category.value = 'Early analyst category';
    category.dispatchEvent(new Event('input', { bubbles: true }));
    urls.value = 'https://queued-packet.invalid/review';
    urls.dispatchEvent(new Event('input', { bubbles: true }));
    action.value = '';
    action.dispatchEvent(new Event('change', { bubbles: true }));
    evidence.checked = true;
    evidence.dispatchEvent(new Event('change', { bubbles: true }));
    await toggled;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }, {
    details: await packet.elementHandle(), category: await category.elementHandle(),
    urls: await urls.elementHandle(), action: await action.elementHandle(), evidence: await evidence.elementHandle(),
  });
  await expect(category).toHaveValue('Early analyst category');
  await expect(urls).toHaveValue('https://queued-packet.invalid/review');
  await expect(action).toHaveValue('');
  await expect(evidence).toBeChecked();
});

test('sign-out resolves unsaved Case edits before ending the session', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await openCasesView(page); await createCase(page, 'signout-draft.example');
  const form = await pinForm(page);
  await failNextBrowserLocalManifestWrite(page, 'case_drafts');
  await form.getByLabel('Label', { exact: true }).fill('Unsubmitted sign-out draft');
  await expect(form.getByRole('status')).toContainText('could not be saved for recovery');
  let logoutRequests = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/logout') logoutRequests++; });
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Unsubmitted sign-out draft');
  expect(logoutRequests).toBe(0);
  let prompts = 0;
  page.on('dialog', async dialog => { prompts++; await dialog.accept(); });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL('/login');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(logoutRequests).toBe(1);
  expect(prompts).toBe(1);
});

test('checking an uncertain sign-out protects edits made since the first attempt', async ({ page }) => {
  await openCasesView(page); await createCase(page, 'signout-draft.example');
  const form = await pinForm(page);
  let logoutRequests = 0, statusChecks = 0;
  await page.route(`${ALLOWED_ORIGIN}/api/logout`, async route => {
    logoutRequests++;
    const response = await route.fetch({ maxRedirects: 0 });
    expect(response.ok()).toBe(true);
    await route.fulfill({ response, json: {} });
  });
  await page.route('**/api/session', async route => {
    if (++statusChecks === 1) await route.fulfill({ status: 200, json: {} });
    else await route.fallback();
  });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  const check = page.getByRole('button', { name: 'Check session', exact: true });
  await expect(check).toBeEnabled();
  await failNextBrowserLocalManifestWrite(page, 'case_drafts');
  const label = form.getByLabel('Label', { exact: true });
  await label.fill('Unprotected edit after uncertain sign-out');
  await expect(form.getByRole('status')).toContainText('could not be saved for recovery');
  const prompt = page.waitForEvent('dialog').then(dialog => dialog.dismiss());
  await check.click(); await prompt;
  expect(statusChecks).toBe(1);
  await expect(label).toHaveValue('Unprotected edit after uncertain sign-out');
  page.once('dialog', dialog => dialog.accept());
  await check.click();
  await expect(page).toHaveURL('/login');
  expect(logoutRequests).toBe(1);
});

test('Case drafts recover after reload, stay out of backups and clear atomically on submission', { tag: '@cross-browser-critical' }, async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const observations = { deliveries: 0, writesDuringDelivery: 0 };
    Reflect.set(window, '__caseResizeObservations', observations);
    let delivering = false;
    const NativeObserver = window.ResizeObserver;
    window.ResizeObserver = class extends NativeObserver {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          const caseNavigation = entries.some(entry => entry.target.matches('[data-case-detail] .case-sections'));
          if (caseNavigation) { observations.deliveries++; delivering = true; }
          try { callback(entries, observer); }
          finally { if (caseNavigation) delivering = false; }
        });
      }
    };
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
      if (delivering && name === '--case-navigation-height') observations.writesDuringDelivery++;
      return setProperty.call(this, name, value, priority);
    };
  });
  await openCasesView(page); await createCase(page, 'draft-recovery.example');
  let form = await pinForm(page);
  await form.getByLabel('Label', { exact: true }).fill('Unsubmitted fixture evidence');
  await form.getByLabel('Fact', { exact: true }).fill('Private unfinished reasoning, not yet evidence.');
  await expect(form.getByRole('status')).toContainText('Draft saved in this workspace');
  const selected = page.url();
  const stored = await readBrowserLocalCollection(page, 'case_drafts', { minimumRecords: 1 });
  expect(stored.records).toHaveLength(1);
  await page.reload(); form = await pinForm(page);
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('');
  await form.getByText('1 saved draft for this form', { exact: true }).click();
  await form.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Unsubmitted fixture evidence');
  for (const [width, height] of [[1280, 720], [1024, 768], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme); await expectNoHorizontalOverflow(page);
      await expect(form.getByRole('button', { name: 'Discard this draft' })).toBeVisible();
      if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await form.screenshot({ path: testInfo.outputPath(`case-draft-${theme}-${width}.png`) }); }
    }
  }
  const resizeObservations = await page.evaluate(() => Reflect.get(window, '__caseResizeObservations'));
  expect(resizeObservations.deliveries).toBeGreaterThan(0);
  expect(resizeObservations.writesDuringDelivery).toBe(0);
  await expect.poll(() => page.getByRole('navigation', { name: 'Case sections', exact: true }).evaluate(navigation => {
    const article = navigation.closest<HTMLElement>('[data-case-detail]');
    const stored = Number.parseFloat(article?.style.getPropertyValue('--case-navigation-height') ?? '');
    const sticky = navigation.closest<HTMLElement>('.case-sections');
    return !!sticky && stored > 0 && Math.abs(stored - sticky.getBoundingClientRect().height) < 1;
  })).toBe(true);
  expect((await new AxeBuilder({ page }).include('.case-response-stage').analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  const backup = await downloadWorkspaceArchive(page);
  expect(backup.content).not.toContain('Private unfinished reasoning');
  expect(backup.content).not.toContain('case_drafts');
  await page.goto(selected); form = await pinForm(page);
  await form.getByText('1 saved draft for this form', { exact: true }).click();
  await form.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await form.getByRole('button', { name: 'Pin evidence', exact: true }).click();
  await expect(form.getByLabel('Fact', { exact: true })).toHaveValue('');
  expect((await readBrowserLocalCollection(page, 'case_drafts')).records).toHaveLength(0);
  const cases = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(cases.records[0]?.value.evidencePins).toHaveLength(1);
});

test('draft inventory reads saved copies without restoring forms and recovers from an unavailable read', async ({ page }, testInfo) => {
  await openCasesView(page); await createCase(page, 'inventory-draft.example');
  let form = await pinForm(page);
  await form.getByLabel('Label', { exact: true }).fill('Unsubmitted inventory example');
  await form.getByLabel('Fact', { exact: true }).fill('Private unfinished values stay in this workspace.');
  await expect(form.getByRole('status')).toContainText('Draft saved in this workspace');
  const before = await readBrowserLocalCollection(page, 'case_drafts', { minimumRecords: 1 });
  await page.reload();
  const disclosure = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^Draft inventory$/u }) });
  await expect(disclosure).toBeVisible();
  await expect(disclosure).not.toHaveAttribute('open', '');
  const toggle = disclosure.locator(':scope > summary');
  await toggle.focus(); await page.keyboard.press('Enter');
  const inventory = disclosure.getByRole('region', { name: 'Draft inventory', exact: true, includeHidden: true });
  await expect(inventory.getByRole('button', { name: 'Read saved drafts', exact: true })).toBeVisible();
  await expect(inventory.locator('.draft-list')).toHaveCount(0);
  await inventory.getByRole('button', { name: 'Read saved drafts', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(inventory.getByRole('status')).toContainText('1 saved draft · 0 with an unavailable Case reference');
  await expect(inventory.locator('pre')).toHaveCount(0);
  await inventory.getByRole('button', { name: 'View saved values', exact: true }).click();
  await expect(inventory.locator('pre')).toContainText('Private unfinished values stay in this workspace.');
  expect(await readBrowserLocalCollection(page, 'case_drafts')).toEqual(before);
  for (const [width, height] of [[1280, 720], [2560, 1440], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme); await expectNoHorizontalOverflow(page);
      await expect(inventory.getByRole('link', { name: 'Open Case', exact: true })).toBeVisible();
      if (width === 320 || width === 1280) {
        expect((await new AxeBuilder({ page }).include('.draft-inventory-disclosure').analyze()).violations).toEqual([]);
        if (captureVisualEvidenceEnabled()) await disclosure.screenshot({ path: testInfo.outputPath(`draft-inventory-${theme}-${width}.png`) });
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await failNextBrowserLocalCollectionRead(page, 'case_drafts');
  await inventory.getByRole('button', { name: 'Refresh saved drafts', exact: true }).click();
  await expect(inventory.getByRole('status')).toContainText('Saved drafts could not be read');
  await expect(inventory.locator('.draft-list,pre')).toHaveCount(0);
  await expect(inventory).not.toContainText('No saved recovery drafts were found');
  await inventory.getByRole('button', { name: 'Refresh saved drafts', exact: true }).click();
  await expect(inventory.getByRole('status')).toContainText('1 saved draft');
  await inventory.getByRole('link', { name: 'Open Case', exact: true }).click();
  // The link opens the Case summary. Choosing a section before that navigation ends would be undone by it.
  await expect(page.getByRole('navigation', { name: 'Case sections', exact: true }).getByRole('link', { name: 'Summary', exact: true })).toHaveAttribute('aria-current', 'page');
  form = await pinForm(page);
  await expect(inventory.getByRole('status')).toContainText('1 saved draft');
  await expect(inventory.locator('pre')).toHaveCount(0);
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('');
  await expect(form.getByText('1 saved draft for this form', { exact: true })).toBeVisible();
  expect(await readBrowserLocalCollection(page, 'case_drafts')).toEqual(before);
  await toggle.focus(); await page.keyboard.press('Enter');
  // The native disclosure hides the inventory before the queued toggle removes it.
  await expect(inventory).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(inventory.getByRole('button', { name: 'Read saved drafts', exact: true })).toBeVisible();
  await expect(inventory.locator('pre')).toHaveCount(0);
});

test('draft inventory does not turn a readable copy into confirmation of an unknown write', async ({ page }) => {
  await openCasesView(page); await createCase(page, 'uncertain-draft.example');
  const form = await pinForm(page);
  const acknowledgement = await holdNextBrowserLocalCommitAcknowledgement(page, 'case_drafts');
  try {
    await form.getByLabel('Label', { exact: true }).fill('An unconfirmed recovery write');
    await form.getByLabel('Fact', { exact: true }).fill('The original in-memory reasoning');
    await acknowledgement.wait();
    // The real write has committed, but its acknowledgement is held. Refusing
    // the reconciliation read leaves the provider unable to confirm its outcome.
    await failNextBrowserLocalCollectionRead(page, 'case_drafts');
    await expect(form.getByRole('status')).toContainText('The write may have succeeded');
    await acknowledgement.release();
    await page.locator('summary').filter({ hasText: /^Draft inventory$/u }).click();
    const inventory = page.getByRole('region', { name: 'Draft inventory', exact: true });
    await expect(inventory.getByRole('alert')).toContainText('Unconfirmed writes in open forms · 1');
    await inventory.getByRole('button', { name: 'Read saved drafts', exact: true }).click();
    await expect(inventory.getByRole('status')).toContainText('1 saved draft');
    await expect(inventory.getByRole('alert')).toContainText('Unconfirmed writes in open forms · 1');
    await form.getByLabel('Fact', { exact: true }).fill('Later edits must remain in the open form');
    await form.getByRole('button', { name: 'Pin evidence', exact: true }).click();
    await expect(form.getByRole('status')).toContainText('The write may have succeeded');
    await expect(form.getByLabel('Fact', { exact: true })).toHaveValue('Later edits must remain in the open form');
    expect((await readBrowserLocalCollection(page, 'cases')).records[0]?.value.evidencePins).toHaveLength(0);
    await inventory.getByRole('button', { name: 'View saved values', exact: true }).click();
    await expect(inventory.locator('pre')).toContainText('The original in-memory reasoning');
    await expect(inventory.locator('pre')).not.toContainText('Later edits must remain');
  } finally { await acknowledgement.release(); }
});

test('a failed recovery save protects navigation and can be retried without submitting evidence', async ({ page }) => {
  await openCasesView(page); await createCase(page, 'failed-draft.example');
  const form = await pinForm(page); const selected = page.url();
  await failNextBrowserLocalManifestWrite(page, 'case_drafts');
  await form.getByLabel('Label', { exact: true }).fill('Keep this unfinished form');
  await expect(form.getByRole('status')).toContainText('could not be saved for recovery');
  let dialogs = 0;
  page.on('dialog', async dialog => { await dialog.dismiss(); dialogs++; });
  await openCaseSection(page, 'Response');
  await openCaseSection(page, 'Evidence');
  expect(dialogs).toBe(0);
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await expect.poll(() => dialogs).toBe(1); await expect(page).toHaveURL(selected);
  await expect(form.getByLabel('Label', { exact: true })).toHaveValue('Keep this unfinished form');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect.poll(() => dialogs).toBe(2); await expect(page).toHaveURL(selected);
  await form.getByRole('button', { name: 'Retry recovery save', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Draft saved in this workspace');
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]?.value.evidencePins).toHaveLength(0);
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await expect(page).not.toHaveURL(selected); expect(dialogs).toBe(2);
});

test('storage estimates are independent of explicit retention requests and backup preparation', async ({ page }) => {
  await page.addInitScript(() => {
    let requests = 0;
    Object.defineProperty(navigator, 'storage', { configurable: true, value: {
      persisted: async () => false, estimate: async () => ({ usage: 2 * 1024 * 1024, quota: 20 * 1024 * 1024 }),
      persist: async () => { requests++; return false; },
    } });
    Object.defineProperty(window, '__persistenceRequests', { get: () => requests });
  });
  await openCasesView(page); await createCase(page, 'backup-health.example');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  await downloadWorkspaceArchive(page);
  const archive = workspaceArchiveRegion(page);
  const health = archive.locator('.storage-health');
  await health.locator(':scope > summary').click();
  await expect(health).toContainText('2 MiB');
  await expect(health).toContainText('20 MiB');
  await expect(health).not.toContainText('None recorded');
  expect(await page.evaluate(() => (window as unknown as { __persistenceRequests: number }).__persistenceRequests)).toBe(0);
  await health.getByRole('button', { name: 'Request persistent storage', exact: true }).click();
  await expect(health.getByRole('status')).toContainText('did not grant persistent storage');
  expect(await page.evaluate(() => (window as unknown as { __persistenceRequests: number }).__persistenceRequests)).toBe(1);
  await page.setViewportSize({ width: 320, height: 700 }); await expectNoHorizontalOverflow(page);
});

test('deleting a reviewed Case removes recovery copies but cannot delete a peer revision', async ({ page }) => {
  await openCasesView(page); await createCase(page, 'delete-draft.example');
  const form = await pinForm(page);
  await form.getByLabel('Label', { exact: true }).fill('Delete this recovery copy with its Case');
  await expect(form.getByRole('status')).toContainText('Draft saved in this workspace');
  await page.locator('summary').filter({ hasText: /^Draft inventory$/u }).click();
  const inventory = page.getByRole('region', { name: 'Draft inventory', exact: true });
  await inventory.getByRole('button', { name: 'Read saved drafts', exact: true }).click();
  await expect(inventory.getByRole('status')).toContainText('1 saved draft');
  const draft = (await readBrowserLocalCollection(page, 'case_drafts', { minimumRecords: 1 })).records[0]!;
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    await openCaseSection(peer, 'History');
    await peer.getByRole('textbox', { name: 'Add note', exact: true }).fill('Keep a newer note from another tab');
    await peer.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(peer.locator('.notes')).toContainText('Keep a newer note from another tab');
    const stored = await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 1 });
    await page.locator('.case-more > summary').click();
    page.once('dialog', dialog => { void dialog.accept(); });
    await page.getByRole('button', { name: 'Delete case', exact: true }).click();
    await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('Reopen it to review');
    expect((await readBrowserLocalCollection(page, 'cases')).records).toEqual(stored.records);
    expect((await readBrowserLocalCollection(page, 'case_drafts')).records).toEqual([draft]);
  } finally {
    await peer.close();
  }
  await page.reload();
  await expect(page.locator('.case-more > summary')).toBeVisible();
  await page.locator('summary').filter({ hasText: /^Draft inventory$/u }).click();
  await inventory.getByRole('button', { name: 'Read saved drafts', exact: true }).click();
  await page.locator('.case-more > summary').click();
  page.once('dialog', dialog => { void dialog.accept(); });
  await page.getByRole('button', { name: 'Delete case', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();
  expect((await readBrowserLocalCollection(page, 'cases')).records).toHaveLength(0);
  expect((await readBrowserLocalCollection(page, 'case_drafts')).records).toHaveLength(0);
  await expect(inventory.getByRole('status')).toContainText('0 saved drafts');
  await expect(inventory.locator('.draft-list')).toHaveCount(0);
});

test('action metadata and transition drafts keep independent targets through selection and recovery', async ({ page }) => {
  const recordedAt = '2026-10-16T06:00:00.000Z';
  await page.clock.setFixedTime(recordedAt);
  await openCasesView(page); await createCase(page, 'action-recovery.example');
  async function actionStage() {
    const workspace = await openCaseResponseWorkspace(page, '', 'advanced', 'Response');
    const stage = workspace.getByRole('region', { name: 'Case response actions', exact: true });
    const details = stage.locator(':scope > details');
    if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
    return stage;
  }
  let stage = await actionStage();
  for (const recipient of ['First fixture desk', 'Second fixture desk']) {
    await stage.getByLabel('Recipient or internal owner', { exact: true }).fill(recipient);
    await stage.getByRole('button', { name: 'Create drafting action', exact: true }).click();
    await expect(stage.getByLabel('Recipient or internal owner', { exact: true })).toHaveValue('');
  }
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const actions = stored.records[0]!.value.actions as { id: string; recipient: string }[];
  const first = actions.find(action => action.recipient === 'First fixture desk')!.id;
  const second = actions.find(action => action.recipient === 'Second fixture desk')!.id;
  const actionSelector = stage.getByRole('combobox', { name: 'Action metadata', exact: true });
  const recipient = stage.getByLabel('Recipient or internal owner', { exact: true });
  // Observe the control during the change event, before the async draft read can finish.
  expect(await actionSelector.evaluate((control, next) => {
    if (!(control instanceof HTMLSelectElement)) throw new Error('Action selector is missing.');
    control.value = next;
    control.dispatchEvent(new Event('change', { bubbles: true }));
    return control.value;
  }, first)).toBe('');
  await expect(recipient).toHaveValue('First fixture desk');
  await expect(actionSelector).toHaveValue(first);
  await stage.getByLabel(/Contact limitations/).fill('Unsubmitted metadata for the first desk');
  await stage.getByRole('combobox', { name: 'Action for transition', exact: true }).selectOption(first);
  await stage.getByLabel('Bounded reference', { exact: true }).fill('first-desk-event-reference');
  await expect(stage.locator('.draft-recovery[data-recovery-form="action-transition"]')).toHaveAttribute('data-recovery-status', 'saved');
  await stage.getByRole('combobox', { name: 'Action metadata', exact: true }).selectOption(second);
  await expect(stage.getByLabel('Recipient or internal owner', { exact: true })).toHaveValue('Second fixture desk');
  await expect(stage.getByLabel('Bounded reference', { exact: true })).toHaveValue('first-desk-event-reference');
  await page.reload(); stage = await actionStage();
  const metadata = stage.locator('.draft-recovery[data-recovery-form="action-details"]');
  await metadata.locator('summary').click(); await metadata.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(stage.getByRole('combobox', { name: 'Action metadata', exact: true })).toHaveValue(first);
  await expect(stage.getByLabel(/Contact limitations/)).toHaveValue('Unsubmitted metadata for the first desk');
  await expect(stage.locator('form[data-recovery-form="action-transition"]')).toHaveCount(0);
  const transition = stage.locator('.draft-recovery[data-recovery-form="action-transition"]');
  await transition.locator('summary').click(); await transition.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(stage.getByRole('combobox', { name: 'Action for transition', exact: true })).toHaveValue(first);
  await expect(stage.getByLabel('Bounded reference', { exact: true })).toHaveValue('first-desk-event-reference');
  await expect(stage.getByLabel(/^Event time/u)).toHaveValue('');
  await stage.getByRole('button', { name: 'Append transition', exact: true }).click();
  await expect.poll(async () => {
    const cases = await readBrowserLocalCollection(page, 'cases');
    return cases.records[0]!.value.actions.find(action => action.id === first)?.history.at(-1)?.reference;
  }).toBe('first-desk-event-reference');
  const appended = (await readBrowserLocalCollection(page, 'cases')).records[0]!.value.actions.find(action => action.id === first)!.history.at(-1)!;
  expect(appended.occurredAt).toBe(recordedAt);
  expect(appended.nextState).toBe('ready_for_review');
  await expect(stage.getByLabel(/Contact limitations/)).toHaveValue('Unsubmitted metadata for the first desk');
  await stage.getByRole('button', { name: 'Update metadata', exact: true }).click();
  await expect.poll(async () => {
    const cases = await readBrowserLocalCollection(page, 'cases');
    return Object.fromEntries(cases.records[0]!.value.actions.map(action => [action.id, action.contactLimitations]));
  }).toEqual({ [first]: ['Unsubmitted metadata for the first desk'], [second]: [] });
});

test('recovered malformed event times remain drafts instead of becoming current-time transitions', async ({ page }) => {
  const now = '2026-10-16T06:00:00.000Z';
  await page.clock.setFixedTime(now);
  await openCasesView(page);
  const action = currentActionFixture({
    id: 'recovered-time-action', type: 'internal_review', recipient: 'Fixture reviewer', contactSource: 'Analyst supplied',
    routeObservedAt: null, contactLimitations: [], dueAt: null, targetState: 'ready_for_review', reference: null,
    followUpAt: null, outcome: null, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
  });
  const record = caseRecord({ id: 'recovered-time-case', domain: 'recovered-time.example', actions: [action] });
  const fields = {
    transitionActionId: action.id, transitionNextState: 'reviewed', transitionOccurredAt: '2026-02-30T09:30',
    transitionProvenance: 'Recovered analyst event', transitionReference: 'retain-this-reference',
  };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: 13, cases: [record] },
    'whoisleuth-case-drafts-v1': { schema: 'whoisleuth.case-drafts', version: 1, records: [{
      id: 'recovered-event', revision: 'original-draft', caseId: record.id, form: 'action-transition', formVersion: 1, updatedAt: now, fields,
    }] },
  }, { destination: `/cases?case=${record.id}&section=response`, clearStorage: true });
  const workspace = await openCaseResponseWorkspace(page, '', 'advanced', 'Response');
  const stage = workspace.getByRole('region', { name: 'Case response actions', exact: true });
  const disclosure = stage.locator(':scope > details');
  if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click();
  const recovery = stage.locator('.draft-recovery[data-recovery-form="action-transition"]');
  await recovery.locator('summary').click();
  await recovery.getByRole('button', { name: 'Restore draft', exact: true }).click();
  const form = stage.locator('form[data-recovery-form="action-transition"]');
  const time = form.getByLabel(/^Event time/u);
  // A native picker clears the impossible date; a text fallback retains it.
  // Neither display permits treating the recovered draft as a request for now.
  await expect(time).toHaveAttribute('type', 'datetime-local');
  const nativePicker = await time.evaluate((input: HTMLInputElement) => input.type === 'datetime-local');
  await expect(time).toHaveValue(nativePicker ? '' : fields.transitionOccurredAt);
  expect(await form.evaluate(element => (element as HTMLFormElement).checkValidity())).toBe(true);
  const before = await readBrowserLocalCollection(page, 'cases');
  const draftBefore = await readBrowserLocalCollection(page, 'case_drafts');
  await form.getByRole('button', { name: 'Append transition', exact: true }).click();
  await expect(workspace.getByRole('alert')).toContainText('Enter a valid UTC event time');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(await readBrowserLocalCollection(page, 'case_drafts')).toEqual(draftBefore);
  await expect(form.getByLabel('Bounded reference', { exact: true })).toHaveValue('retain-this-reference');

  await time.fill('10000-01-01T00:00');
  await expect(time).toHaveValue('10000-01-01T00:00');
  if (nativePicker) expect(await time.evaluate((input: HTMLInputElement) => input.validity.rangeOverflow)).toBe(true);
  await form.getByRole('button', { name: 'Append transition', exact: true }).click();
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);

  await time.fill('2026-10-15T09:30:12.345');
  await form.getByRole('button', { name: 'Append transition', exact: true }).click();
  await expect.poll(async () => (await readBrowserLocalCollection(page, 'cases')).records[0]!.value.actions[0]!.history.length).toBe(action.history.length + 1);
  const event = (await readBrowserLocalCollection(page, 'cases')).records[0]!.value.actions[0]!.history.at(-1)!;
  expect(event.occurredAt).toBe('2026-10-15T09:30:12.345Z');
  expect(event.reference).toBe('retain-this-reference');
  expect(event.nextState).toBe('reviewed');
  expect((await readBrowserLocalCollection(page, 'case_drafts')).records).toHaveLength(0);
});

test('recovery saves retain a full-capacity Case workspace without rewriting its evidence', async ({ page }, testInfo) => {
  test.slow();
  const source = caseStoreAtCapacity();
  const record = source.cases[0]!;
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': source }, {
    clearStorage: true, destination: `/cases?case=${record.id}&section=evidence`,
  });
  // Separate full-store migration and first render from the draft-save measurements.
  await expect(page.getByRole('heading', { name: record.domain, exact: true })).toBeVisible({ timeout: 30_000 });
  const caseReadyMs = await page.evaluate(() => performance.now());
  const form = await pinForm(page);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 500 });
  const samples = [];
  for (let sample = 0; sample < 3; sample++) {
    const tasks = await page.evaluateHandle(() => {
      const durations: number[] = [];
      const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
        ? new PerformanceObserver(list => { durations.push(...list.getEntries().map(entry => entry.duration)); }) : null;
      observer?.observe({ type: 'longtask' });
      return { finish() {
        durations.push(...(observer?.takeRecords() ?? []).map(entry => entry.duration));
        observer?.disconnect();
        return observer ? durations : null;
      } };
    });
    await beginBrowserInteractionReadiness(page, {
      start: { event: 'input', selector: 'form[data-recovery-form="evidence-pin"] input' },
      targets: [{ selector: 'form[data-recovery-form="evidence-pin"] [data-recovery-status="saved"] [role="status"]', exactText: 'Draft saved in this workspace. Not yet added to the case.' }],
    });
    await form.getByLabel('Label', { exact: true }).fill(`Capacity recovery sample ${sample}`);
    await expect(form.getByRole('status')).toContainText('Draft saved in this workspace');
    samples.push({ ...await readBrowserInteractionReadiness(page), longTasksMs: await tasks.evaluate(probe => probe.finish()) });
    expect((await readBrowserLocalCollection(page, 'case_drafts', { minimumRecords: 1 })).records[0]?.value.fields.pinLabel).toBe(`Capacity recovery sample ${sample}`);
    await tasks.dispose();
  }
  const after = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 500 });
  expect(after.manifest.revision).toBe(before.manifest.revision);
  expect(after.manifest.digest).toBe(before.manifest.digest);
  expect((await readBrowserLocalCollection(page, 'case_drafts', { minimumRecords: 1 })).records).toHaveLength(1);
  await testInfo.attach('case-draft-capacity-measurements', { body: JSON.stringify({
    caseReadyMs, samples, scope: 'Navigation to the selected Case, then input through durable recovery including the debounce; local observations, not timing gates.',
  }), contentType: 'application/json' });
});
