import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { openCaseClassification, openCaseMetadata, openCaseSection, openConsoleView, openInboxReview, inboxReviewControls } from './console-navigation';
import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import { convertWorkspace, currentBrowserLocalDocument, currentBulkSessionBrowserStore, expectNoHorizontalOverflow, failBrowserLocalCollectionReads, failNextBrowserLocalCollectionReadAfterWrite, holdBrowserLocalReads, holdBrowserLocalTransaction, migrateLegacyBrowserData, readBrowserLocalCollection, requiredValue, useTheme } from './helpers';
import { caseRecord, createCase, openCaseResponseWorkspace, openCasesView, snapshot } from './case-test-fixtures';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { DETECTION_RULE_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { RISK_CALIBRATION_DATASET_VERSION } from '../packages/contracts/risk-calibration.mts';
import { caseWorkspaceActionStatus, currentActionFixture, openPacketWizardStep, operationsReportActionStatus, reviewInboxActionStatus } from './case-response-fixtures';
import { caseNumber, formattedCaseNumber } from '../packages/cases/case-workflow-metadata.mts';
import { INCIDENT_PLATFORMS } from '../packages/cases/platform-reporting-routes.mts';
import type { WebsiteProfileSnapshot } from '../packages/workspace/website-snapshot-model.mts';

// Monitor workflows, retained evidence and local control coverage.

test('Monitor views support roving keyboard navigation within the selected workspace', async ({ page }) => {
  await page.goto('/monitor');
  const tabs = page.getByRole('tablist', { name: 'Monitor views' });
  await expect(tabs.getByRole('tab')).toHaveCount(3);
  const inbox = tabs.getByRole('tab', { name: /^Inbox/ });
  await inbox.focus();
  await inbox.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: /^Campaigns/ })).toBeFocused();
  await expect(page).toHaveURL('/monitor?view=campaigns');
  await tabs.getByRole('tab', { name: /^Campaigns/ }).press('End');
  await expect(tabs.getByRole('tab', { name: /^Relationships/ })).toBeFocused();
  await expect(page).toHaveURL('/monitor?view=relationships');
  await openConsoleView(page, 'timeline');
  const timeline = tabs.getByRole('tab', { name: /^Timeline/ });
  await timeline.focus();
  await timeline.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: /^Certificates/ })).toBeFocused();
  await tabs.getByRole('tab', { name: /^Certificates/ }).press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: /^Watchlists/ })).toBeFocused();
  await expect(page).toHaveURL('/monitor?view=watchlists');
  await page.reload();
  await expect(page.getByRole('tab', { name: /^Watchlists/ })).toHaveAttribute('aria-selected', 'true');
});

test('console workflow destinations preserve active state and browser history', async ({ page }) => {
  await page.goto('/monitor');
  const navigation = page.getByRole('navigation', { name: 'Console', exact: true });
  const respond = navigation.getByRole('link', { name: 'Review inbox', exact: true });
  const cases = navigation.getByRole('link', { name: 'Cases', exact: true });
  const monitoring = navigation.getByRole('link', { name: 'Monitoring', exact: true });
  await expect(respond).toHaveAttribute('aria-current', 'page');
  await cases.click();
  await expect(page).toHaveURL('/cases');
  await expect(cases).toHaveAttribute('aria-current', 'page');
  await expect(respond).not.toHaveAttribute('aria-current', 'page');
  await monitoring.click();
  await expect(page).toHaveURL('/monitor?view=watchlists');
  await expect(monitoring).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL('/cases');
  await expect(cases).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL('/monitor');
  await expect(respond).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(page).toHaveURL('/cases');
  await page.goForward();
  await expect(page).toHaveURL('/monitor?view=watchlists');
  await expect(page.getByRole('tab', { name: /^Watchlists/ })).toHaveAttribute('aria-selected', 'true');
});

test('legacy Case destinations retain guided inputs and canonical navigation clears them', async ({ page }) => {
  await page.goto('/monitor?view=cases');
  await expect(page).toHaveURL('/cases');
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();
  await openConsoleView(page, 'inbox');
  await expect(page).toHaveURL('/monitor');
  await page.reload();
  await expect(page.getByRole('tab', { name: /^Inbox/ })).toHaveAttribute('aria-selected', 'true');
  await page.goto('/monitor?view=not-a-view');
  await expect(page.getByRole('tab', { name: /^Inbox/ })).toHaveAttribute('aria-selected', 'true');

  await page.goto('/monitor?view=cases&investigation=1&domain=guided.invalid&response=1#case-review-queue');
  await expect(page).toHaveURL('/cases?investigation=1&domain=guided.invalid&response=1#case-review-queue');
  await expect(page.locator('#case-review-queue')).toBeFocused();
  await openConsoleView(page, 'inbox');
  await expect(page).toHaveURL('/monitor');
  await page.reload();
  await expect(page.getByRole('tab', { name: /^Inbox/ })).toHaveAttribute('aria-selected', 'true');

  await page.locator('#console-navigation a[href="/monitor"]').evaluate((link) => {
    link.setAttribute('href', '/monitor?view=cases&investigation=1&domain=guided.invalid#case-review-queue');
    (link as HTMLAnchorElement).click();
  });
  await expect(page).toHaveURL('/cases?investigation=1&domain=guided.invalid#case-review-queue');
  await expect(page.getByRole('heading', { name: '1 domain carried from Bulk' })).toBeVisible();
  await expect(page.locator('#case-review-queue')).toBeFocused();
  for (const reservedName of ['__proto__', 'constructor']) {
    await page.goto(`/monitor?view=watchlists&watchlist=${reservedName}`);
    await expect(page.getByRole('tab', { name: /^Watchlists/u })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#watchlist-history')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'No watchlists saved' })).toBeVisible();
  }
});

test('Cases and monitoring report unreadable collections without false empty states', async ({ page }) => {
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [
      caseRecord({ id: 'read-recovery', domain: 'retained-case.example' }),
    ] }),
  }, { destination: '/monitor' });
  const retained = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const release = await holdBrowserLocalTransaction(page);
  const workspace = page.getByRole('region', { name: 'Cases', exact: true });
  try {
    await openConsoleView(page, 'cases');
    await expect(workspace.getByRole('heading', { name: 'Opening saved cases' })).toBeVisible();
    await expect(workspace).toHaveAttribute('aria-busy', 'true');
    await expect(workspace.getByText('Reading case records from this workspace.')).toBeVisible();
    await expect(workspace.getByRole('heading', { name: 'No cases yet' })).toHaveCount(0);
    await expect(workspace.getByRole('button', { name: 'Open or create Case', exact: true })).toHaveCount(0);
  } finally {
    await release();
  }
  await expect(page.locator('#case-head-read-recovery')).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Open or create Case', exact: true })).toBeVisible();
  await expect(workspace).toHaveAttribute('aria-busy', 'false');
  await expect(workspace.getByRole('heading', { name: 'Opening saved cases' })).toHaveCount(0);
  const monitorPanel = page.locator('#monitor-view-panel');
  const openingViews = [
    ['inbox', ['Opening review inbox']],
    ['certificates', ['Opening certificate review']],
    ['timeline', ['Opening retained timeline']],
    ['campaigns', ['Opening saved campaigns']],
    ['relationships', ['Opening website relationships', 'Opening saved relationships', 'Opening Case relationships']],
    ['rules', ['Opening custom rules']],
    ['watchlists', ['Opening saved watchlists']],
  ] as const;
  for (const [view, headings] of openingViews) {
    await openConsoleView(page, 'cases');
    await expect(page.locator('#case-head-read-recovery')).toBeVisible();
    const releaseView = await holdBrowserLocalTransaction(page);
    try {
      await openConsoleView(page, view);
      await expect(monitorPanel.locator('.local-collection-state h2')).toHaveText([...headings]);
      await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/count loading$/u);
      for (const state of await monitorPanel.locator('.local-collection-state').all()) {
        await expect(state).toHaveAttribute('aria-busy', 'true');
      }
    } finally { await releaseView(); }
    await expect(monitorPanel.locator('.local-collection-state')).toHaveCount(0);
  }
  // A readable Case remains available while the relationship-only sources open.
  await openConsoleView(page, 'cases');
  await expect(page.locator('#case-head-read-recovery')).toBeVisible();
  await openConsoleView(page, 'inbox');
  await expect(monitorPanel.locator('.local-collection-state')).toHaveCount(0);
  const releaseRelationships = await holdBrowserLocalTransaction(page);
  try {
    await openConsoleView(page, 'relationships');
    await expect(monitorPanel.getByRole('heading', { name: 'Completing relationship context', exact: true })).toBeVisible();
    await expect(monitorPanel.getByRole('heading', { name: 'Opening Case relationships', exact: true })).toHaveCount(0);
    await expect(monitorPanel.getByRole('region', { name: 'Relationship workspace', exact: true })).toBeVisible();
    // Leave before completion: the old view's loading status must not return.
    await openConsoleView(page, 'inbox');
    await expect(monitorPanel.getByRole('heading', { name: 'Completing relationship context', exact: true })).toHaveCount(0);
  } finally { await releaseRelationships(); }
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/^Inbox /u);
  await expect(monitorPanel.locator('.local-collection-state')).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(retained.records);
  await openConsoleView(page, 'inbox');
  await expect(page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible();
  await failBrowserLocalCollectionReads(page, 'cases');
  await failBrowserLocalCollectionReads(page, 'watchlists');
  await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL('/dashboard');
  await openConsoleView(page, 'inbox');
  await expect(page.locator('.local-context-status')).toContainText('Some saved context could not be loaded');
  await openConsoleView(page, 'cases');
  await expect(page.getByRole('heading', { name: 'Cases unavailable' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No cases yet' })).toHaveCount(0);
  await openConsoleView(page, 'watchlists');
  await expect(page.getByRole('tab', { name: /^Watchlists/ })).toHaveAccessibleName('Watchlists count unavailable');
  await expect(page.getByRole('heading', { name: 'Watchlists unavailable' })).toBeVisible();
  await expect(page.getByText(/No watchlists/i)).toHaveCount(0);
  await openConsoleView(page, 'cases');
  await expect(workspace.getByRole('heading', { name: 'Cases unavailable' })).toBeVisible();
  await expect(workspace).toContainText('Reload to retry');
  await page.reload();
  await expect(page.locator('#case-head-read-recovery')).toBeVisible();
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(retained.records);
});

test('recorded operations reporting stays aggregate, source-qualified, and usable on mobile', async ({ page }) => {
  const now = Date.now();
  const actionUpdatedAt = new Date(now - 60_000).toISOString();
  const actionCreatedAt = new Date(now - 9 * 86_400_000).toISOString();
  const overdueAt = new Date(now - 86_400_000).toISOString();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [
        caseRecord({
          id: 'case-operations-prepared',
          domain: 'prepared.invalid',
          actions: [currentActionFixture({
            id: 'action-prepared', type: 'registrar_report', recipient: 'Reviewed registrar route',
            contactSource: 'Published registrar policy', contactLimitations: ['Reachability was not tested.'],
            routeObservedAt: actionCreatedAt,
            dueAt: overdueAt, targetState: 'ready_for_review', reference: null,
            followUpAt: null, outcome: null, createdAt: actionCreatedAt, updatedAt: actionUpdatedAt,
          })],
        }),
        caseRecord({
          id: 'case-operations-resolved',
          domain: 'resolved.invalid',
          actions: [currentActionFixture({
            id: 'action-resolved', type: 'security_contact_report', recipient: 'Private response route',
            contactSource: 'Analyst supplied', contactLimitations: [], dueAt: null, targetState: 'terminal',
            routeObservedAt: actionCreatedAt,
            reference: 'PRIVATE-CASE-7', followUpAt: null, outcome: 'Private analyst outcome text.',
            createdAt: actionCreatedAt, updatedAt: actionUpdatedAt,
          })],
        }),
        caseRecord({ id: 'case-packet-only', domain: 'packet-only.invalid', actions: [] }),
      ],
    },
  });

  await page.getByText('Case reports and follow-up tools', { exact: true }).click();
  const report = page.locator('.operations-report');
  await expect(report).toContainText('2 current action records across 2 of 3 inspected Cases');
  await expect(report.getByText('Ready for review', { exact: true })).toBeVisible();
  await expect(report).toContainText('Readiness is distinct from review or authorisation');
  await report.getByText('What did later checks show?').press('Enter');
  await report.getByRole('button', { name: '7 days', exact: true }).click();
  await expect(report.getByLabel('Minimum hours after submission')).toHaveValue('168');
  await expect(report.getByText(/Submissions without exact scope: 1/u)).toBeVisible();
  await expect(report.getByText(/Not reproduced at latest comparable check: 0 of 0 due/u)).toBeVisible();
  await report.getByText('What did later checks show?').click();
  const history = report.getByRole('region', { name: 'Response history by recipient', exact: true });
  await expect(history.locator('li', { hasText: 'Private response route' })).toContainText('of 1 sent');
  await expect(history).toContainText('not a rating of any recipient');
  await report.getByLabel('Audience').selectOption('executive');
  await expect(report.getByRole('group', { name: 'Executive recorded outcome counts', exact: true })
    .getByText('Cases with actions', { exact: true })).toBeVisible();
  await expect(report).toContainText('Denominator: 3 inspected Cases');
  await report.getByLabel('Time window').selectOption('all');
  await report.getByText('Exact current-state and action-type counts', { exact: true }).click();
  await report.getByText('Typed-event duration context', { exact: true }).click();
  const exactSections = report.locator('.exact-grid > section');
  const durationCards = report.locator('.duration-grid > article');
  expect(new Set(await exactSections.evaluateAll((sections) => sections.map((section) => Math.round(section.getBoundingClientRect().top)))).size).toBe(2);
  expect(new Set(await durationCards.evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().top)))).size).toBe(2);
  await page.setViewportSize({ width: 320, height: 700 });
  expect(new Set(await exactSections.evaluateAll((sections) => sections.map((section) => Math.round(section.getBoundingClientRect().top)))).size).toBe(2);
  expect(new Set(await durationCards.evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().top)))).size).toBe(2);
  await expectNoHorizontalOverflow(page);

  const pending = page.waitForEvent('download');
  await report.getByRole('button', { name: 'Export aggregate JSON' }).click();
  const download = await pending;
  const path = await download.path();
  expect(path).not.toBeNull();
  const body = await readFile(path!, 'utf8');
  const exported = JSON.parse(body);
  expect(exported).toMatchObject({
    schema: 'whoisleuth.brand-protection-operations-report',
    version: 2,
    sourceState: 'ready',
    counts: { casesInspected: 3, casesWithActions: 2, actions: 2, readyForReview: 1, submitted: 0, terminal: 1 },
  });
  expect(Object.keys(exported).sort()).toEqual([
    'actionTypes', 'counts', 'durations', 'generatedAt', 'limitations', 'omissions', 'schema', 'sourceState', 'states', 'version', 'window',
  ]);
  expect(Object.keys(exported.window).sort()).toEqual(['basis', 'endAt', 'id', 'startAt']);
  expect(Object.keys(exported.omissions).sort()).toEqual(['actionsBeyondLimit', 'actionsOutsideWindow', 'actionsWithInvalidTime', 'casesBeyondLimit', 'observedEffectReviewsOmitted', 'transitionEventsOmitted']);
  for (const sentinel of [
    'case-operations-prepared', 'case-operations-resolved', 'prepared.invalid', 'resolved.invalid',
    'Reviewed registrar route', 'Published registrar policy', 'Reachability was not tested.',
    'Private response route', 'Analyst supplied', 'PRIVATE-CASE-7', 'Private analyst outcome text.',
  ]) expect(body).not.toContain(sentinel);
  await expect(operationsReportActionStatus(page, 'No response was submitted')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('response lifecycle surfaces remain accessible across major desktop and mobile viewports and both themes', async ({ page }) => {
  test.slow();
  const now = new Date().toISOString();
  const createdAt = new Date(Date.parse(now) - 5_000).toISOString();
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [caseRecord({
        id: 'response-layout-case',
        domain: 'response-layout.invalid',
        actions: [currentActionFixture({
          id: 'response-layout-action', type: 'registrar_report', recipient: 'Reserved review route',
          contactSource: 'Reserved fixture source', contactLimitations: ['Reachability was not tested.'],
          routeObservedAt: createdAt,
          dueAt: null, targetState: 'acknowledged', reference: 'CASE-EXAMPLE-LAYOUT', followUpAt: null,
          outcome: 'Acknowledged for bounded review.', createdAt, updatedAt: now,
        })],
      })],
    },
  });

  for (const surface of [
    { width: 1440, height: 1000, theme: 'light' },
    { width: 1024, height: 768, theme: 'dark' },
    { width: 390, height: 844, theme: 'light' },
    { width: 320, height: 700, theme: 'dark' },
  ] as const) {
    await page.setViewportSize({ width: surface.width, height: surface.height });
    await page.evaluate((theme) => localStorage.setItem('whoisleuth:theme:v1', theme), surface.theme);
    await page.reload();
    await openConsoleView(page, 'cases');
    const head = page.locator('.case-head', { hasText: 'response-layout.invalid' });
    if (!new URL(page.url()).searchParams.has('case')) await head.click();
    const workspace = await openCaseResponseWorkspace(page, '', 'advanced', 'Response');
    const actions = workspace.locator('details', { hasText: 'Track append-only response actions' });
    await actions.getByText('Track append-only response actions', { exact: true }).click();
    const actionTimelines = actions.getByRole('list', { name: 'Response action transition timelines' });
    await expect(actionTimelines).toContainText('submitted → acknowledged');
    await expect(actionTimelines).toContainText('Provider outcome: accepted for review · Acknowledged for bounded review.');
    await actions.getByRole('button', { name: 'Review or append event' }).focus();
    await expect(actions.getByRole('button', { name: 'Review or append event' })).toBeFocused();
    const remediation = workspace.locator('details', { hasText: 'Review independent observations and record closure' });
    await remediation.getByText('Review independent observations and record closure', { exact: true }).click();
    await expect(remediation).toContainText('Provider outcome time');
    await expect(remediation).toContainText('Independently observed change time');
    const packet = workspace.locator('details', { hasText: 'Prepare a reviewed abuse evidence packet' });
    await packet.getByText('Prepare a reviewed abuse evidence packet', { exact: true }).click();
    await openPacketWizardStep(packet, 'Review');
    await expect(packet.locator('.readiness-matrix tbody tr')).toHaveCount(10);
    await expect(packet).toContainText('Partial and stale states remain visible and require deliberate freshness and limitation confirmation');
    await expect(page.locator('html')).toHaveAttribute('data-theme', surface.theme);
    await expectNoHorizontalOverflow(page);
  }
});


test('@timing-sensitive a case created from Monitor persists across a reload', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'tracked.invalid');

  await expect(caseWorkspaceActionStatus(page)).toHaveText(/Opened a new case for tracked\.invalid/);
  const head = page.locator('.case-heading', { hasText: 'tracked.invalid' });
  await expect(head.locator('.badge').first()).toHaveText('New');
  await expect(head.locator('.badge').nth(1)).toHaveText('Unreviewed');

  await page.reload();
  await openConsoleView(page, 'cases');
  await expect(page.getByRole('heading', { name: 'tracked.invalid', exact: true })).toBeVisible();
});

test('a custom storefront needs an ephemeral explicit platform choice before preparing a scoped route', async ({ page }) => {
  await page.clock.setFixedTime('2026-10-03T12:00:00.000Z');
  const requests: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(path)) requests.push(path);
  });
  await openCasesView(page);
  await createCase(page, 'custom-store.example');
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseClassification(page);
  const incident = 'https://custom-store.example/products/item-seven';
  await workspace.getByLabel('Exact HTTP(S) URL').fill(incident);
  await workspace.getByRole('button', { name: 'Add incident link', exact: true }).click();
  const routes = workspace.locator('.reporting-routes');
  await expect(routes.getByRole('button', { name: 'Create drafting action', exact: true })).toHaveCount(0);
  const platform = workspace.getByRole('combobox', { name: `Reporting platform for ${incident}`, exact: true });
  await platform.selectOption('shopify');
  const merchant = routes.locator('.route', { hasText: 'Choose a merchant abuse route' });
  await expect(merchant).toContainText('evidence of Shopify involvement');
  await expect(merchant.getByRole('link', { name: /Official guidance/u })).toHaveAttribute('href', 'https://www.shopify.com/legal/tools/report-an-issue/report-a-merchant');
  await merchant.getByRole('button', { name: 'Create drafting action', exact: true }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Nothing was submitted');
  const saved = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value;
  expect(saved.actions).toEqual([expect.objectContaining({ type: 'platform_report', state: 'drafting',
    recipient: 'https://www.shopify.com/legal/tools/report-an-issue/report-a-merchant', routeObservedAt: '2026-10-03T00:00:00.000Z' })]);
  expect(saved.actions[0]!.history.some(event => event.nextState === 'submitted')).toBe(false);
  const matchedIncident = 'https://reserved-fixture.myshopify.com/products/item-eight';
  await workspace.getByLabel('Exact HTTP(S) URL').fill(matchedIncident);
  await workspace.getByRole('button', { name: 'Add incident link', exact: true }).click();
  const groups = routes.locator('.route-groups > article');
  await expect(groups).toHaveCount(2);
  await expect(groups.filter({ hasText: incident })).toContainText('was selected by the analyst');
  await expect(groups.filter({ hasText: matchedIncident })).toContainText('matched the exact incident hostname');
  await page.reload();
  await openCaseResponseWorkspace(page);
  await openCaseClassification(page);
  await expect(platform).toHaveValue('');
  await expect(groups.filter({ hasText: incident })).toContainText('No reviewed platform route matches this exact incident URL');
  await expect(groups.filter({ hasText: matchedIncident })).toContainText('matched the exact incident hostname');
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value.actions).toEqual(saved.actions);
  expect(requests).toEqual([]);
});

test('a marketplace checklist is specific to one listing and does not create an action', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-06T00:00:00Z'));
  await openCasesView(page);
  await createCase(page, 'marketplace-intake.example');
  const workspace = await openCaseResponseWorkspace(page);
  await openCaseClassification(page);
  const host = INCIDENT_PLATFORMS.find(platform => platform.exactListing)!.hosts.at(-1);
  const items = ['000000000001', '000000000002'] as const;
  for (const path of [...items.map(id => `itm/${id}`), 'str/example-store']) {
    await workspace.getByLabel('Exact HTTP(S) URL').fill(`https://${host}/${path}`);
    await workspace.getByRole('button', { name: 'Add incident link', exact: true }).click();
    await expect(workspace.getByLabel('Exact HTTP(S) URL')).toHaveValue('');
  }
  const routes = workspace.getByRole('region', { name: 'Official platform routes' });
  const listings = routes.locator('.route-groups > article').filter({ hasText: 'Review general listing policy reporting' });
  await expect(listings).toHaveCount(2);
  const first = listings.filter({ hasText: items[0] });
  const second = listings.filter({ hasText: items[1] });
  await first.getByRole('checkbox').first().check();
  await expect(second.getByRole('checkbox').first()).not.toBeChecked();
  await expect(routes.locator('.route-groups > article').filter({ hasText: 'str/example-store' })).not.toContainText('Preparation checklist');
  await expect(routes.getByRole('link', { name: /Read official reporting guidance/u })).toHaveCount(2);
  await expect(routes.getByRole('button', { name: 'Create drafting action' })).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0]!.value.actions).toEqual([]);
  for (const [theme, width] of [['dark', 320], ['light', 1280]] as const) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
  }
});

test('packet defaults disclose additional exact URLs retained in historical Case data', async ({ page }) => {
  const now = '2026-06-01T00:00:00.000Z';
  const incidentTargets = Array.from({ length: 21 }, (_, index) => ({
    id: `target-${index}`, url: `https://review.example/item/${index}`, state: 'open', createdAt: now, updatedAt: now,
  }));
  const record = { ...caseRecord({ id: 'retained-links', domain: 'review.example' }),
    workflowMetadata: { types: [], incidentTargets, investigationContext: null } };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [record] },
  }, { destination: '/monitor' });
  await openConsoleView(page, 'cases');
  await page.locator('.case-head', { hasText: record.domain }).click();
  const workspace = await openCaseResponseWorkspace(page, '', 'advanced', 'Response');
  const packet = workspace.locator('details', { hasText: 'Prepare a reviewed abuse evidence packet' });
  await packet.getByText('Prepare a reviewed abuse evidence packet', { exact: true }).click();
  await expect(packet.getByLabel('Exact abusive HTTP(S) URLs')).toHaveValue(incidentTargets.slice(0, 20).map(target => target.url).join('\n'));
  await expect(packet.getByText(/Additional URLs retained in this Case: 1\./u)).toBeVisible();
});

test('a Case keeps its stable reference, controlled types, exact incident links and reporting route together', async ({ page }, testInfo) => {
  test.slow();
  await openCasesView(page);
  await createCase(page, 'reported-content.invalid');
  const initial = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const stored = requiredValue(initial.records[0], 'The created Case is missing.').value;
  const expectedNumber = caseNumber(stored.id);
  // The short reference stands beside the heading. The complete one is a disclosure away.
  await expect(page.locator('.case-heading')).toContainText(`Case …${expectedNumber.slice(-8)}`);
  await page.getByText('Manage Case', { exact: true }).click();
  await expect(page.locator('details.case-more')).toContainText(expectedNumber);

  const workspace = await openCaseResponseWorkspace(page);
  await openCaseClassification(page);
  await expect(workspace.locator('.case-number code')).toHaveText(formattedCaseNumber(stored.id), { useInnerText: true });
  await workspace.getByRole('checkbox', { name: /^Phishing/u }).check();
  await workspace.getByRole('checkbox', { name: /^Trademark infringement/u }).check();
  await workspace.getByRole('checkbox', { name: /^Copyright infringement/u }).check();
  await workspace.getByRole('button', { name: 'Save Case types', exact: true }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Saved case types');
  await expect(workspace.locator('.case-types')).not.toHaveAttribute('open', '');
  await expect(workspace.locator('.case-types').locator(':scope > summary')).toContainText('Phishing, Trademark infringement and 1 more');
  const typeReadiness = workspace.getByRole('region', { name: 'Evidence readiness by Case type' });
  await expect(typeReadiness).toContainText('required missing');
  await expect(typeReadiness).toContainText('Exact incident link');

  const incidentUrl = 'https://www.tiktok.com/@example/video/7';
  await workspace.getByLabel('Exact HTTP(S) URL').fill(incidentUrl);
  await workspace.getByRole('button', { name: 'Add incident link' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Added an exact incident target');
  const routes = workspace.locator('.reporting-routes');
  await expect(routes).toContainText('TikTok');
  await expect(routes).toContainText('Report an account or content');
  await expect(routes).toContainText('Submit a trademark or counterfeit report');
  const trademarkRoute = routes.locator('.route', { hasText: 'Submit a trademark or counterfeit report' });
  const copyrightRoute = routes.locator('.route', { hasText: 'Submit a copyright report' });
  await trademarkRoute.getByRole('checkbox').first().check();
  await expect(copyrightRoute.getByRole('checkbox').first()).not.toBeChecked();
  await workspace.locator('.case-types').locator(':scope > summary').click();
  await workspace.getByRole('checkbox', { name: /^Trademark infringement/u }).uncheck();
  await expect(trademarkRoute).toHaveCount(0);
  await expect(copyrightRoute.getByRole('checkbox').first()).not.toBeChecked();
  await workspace.getByRole('checkbox', { name: /^Trademark infringement/u }).check();
  await expect(trademarkRoute.getByRole('checkbox').first()).not.toBeChecked();
  await workspace.getByRole('button', { name: 'Save Case types', exact: true }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Saved case types');
  await routes.locator('.route', { hasText: 'Report an account or content' }).getByRole('button', { name: 'Create drafting action' }).click();
  await expect(caseWorkspaceActionStatus(page)).toContainText('Nothing was submitted');
  for (const width of [1280, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : width === 1024 ? 768 : width === 390 ? 844 : 700 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await trademarkRoute.getByRole('group', { name: 'Preparation checklist', exact: true }).scrollIntoViewIfNeeded();
      await expect(trademarkRoute.getByRole('checkbox').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await testInfo.attach(`route-checklist-${width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
    }
  }

  const packet = workspace.locator('details', { hasText: 'Prepare a reviewed abuse evidence packet' });
  await openCaseSection(page, 'Response');
  await packet.getByText('Prepare a reviewed abuse evidence packet', { exact: true }).click();
  await expect(packet.getByLabel('Abuse category')).toHaveValue('Phishing, Trademark infringement and 1 more');
  await expect(packet.getByLabel('Exact abusive HTTP(S) URLs')).toHaveValue(incidentUrl);

  await openCaseMetadata(page);
  await page.getByLabel('Additional tags').fill('priority-review');
  await page.getByRole('button', { name: 'Save tags' }).click();
  await expect.poll(async () => {
    const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    return saved.records.find((item) => item.value.id === stored.id)?.value.tags;
  }).toEqual(['priority-review']);
  const updated = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const updatedCase = requiredValue(updated.records[0], 'The updated Case is missing.').value;
  expect(updatedCase.workflowMetadata?.types).toEqual(['phishing', 'trademark_infringement', 'copyright_infringement']);
  expect(updatedCase.workflowMetadata?.incidentTargets).toEqual([expect.objectContaining({ url: incidentUrl, state: 'open' })]);
  expect(updatedCase.assertions).toEqual([]);
  expect(updatedCase.actions).toEqual(expect.arrayContaining([expect.objectContaining({
    type: 'platform_report',
    recipient: 'https://www.tiktok.com/legal/report/feedback',
    routeReviewAfter: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/u),
  })]));

  await page.reload();
  await openConsoleView(page, 'cases');
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill('copyright infringement');
  const restoredHead = page.locator('.case-head', { hasText: 'reported-content.invalid' });
  await expect(page.locator('.tag', { hasText: 'Phishing' })).toBeVisible();
  await restoredHead.click();
  await openCaseMetadata(page);
  await expect(page.getByLabel('Additional tags')).toHaveValue('priority-review');
  await expectNoHorizontalOverflow(page);
});

test('the evidence-gap inbox filters and dismisses a stale failed source on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [{
        ...caseRecord({
          id: 'case-gap-mobile',
          domain: 'gap-mobile.invalid',
          status: 'reviewing',
          disposition: 'suspicious',
          updatedAt: '2026-05-01T00:00:00.000Z',
        }),
        evidencePins: [{
          id: 'pin-gap-mobile',
          checkpointId: null,
          field: 'whois.registrar',
          category: 'registration',
          label: 'WHOIS registrar',
          value: 'Unavailable',
          source: 'whois',
          sourceState: 'failed',
          sourceSchema: null,
          observedAt: '2026-05-01T00:00:00.000Z',
          collectionDepth: 'deep',
          completeness: 'partial',
          truncated: false,
          transitionExpectation: null,
          limitations: ['The source did not answer.'],
          createdAt: '2026-05-01T00:00:00.000Z',
        }],
        decisions: [],
        actions: [],
        assertions: [],
        manualTrail: [],
      }],
    },
  });

  const reviewInbox = page.locator('.review-inbox');
  await expect(reviewInbox).toBeVisible();
  await reviewInbox.locator('details.advanced-filters > summary').click();
  const detailFilters = reviewInbox.getByRole('group', { name: 'Advanced review filters' });
  await detailFilters.getByRole('combobox', { name: 'Source', exact: true }).selectOption('whois');
  await detailFilters.getByRole('combobox', { name: 'Age', exact: true }).selectOption('stale');
  await detailFilters.getByRole('textbox', { name: 'Case', exact: true }).fill('gap-mobile');
  await detailFilters.getByRole('combobox', { name: 'Priority', exact: true }).selectOption('high');
  await detailFilters.getByRole('combobox', { name: 'Next action', exact: true }).selectOption('refresh');
  await expect(inboxReviewControls(page)).toHaveCount(1);
  const item = await openInboxReview(inboxReviewControls(page));
  await expect(item).toContainText('stale');
  await expect(item.getByRole('link', { name: 'Refresh evidence' })).toHaveAttribute('href', '/lookup?q=gap-mobile.invalid&depth=deep&case=case-gap-mobile');
  await item.getByRole('combobox').selectOption('accepted_limitation');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'cases');
  await item.getByRole('button', { name: 'Dismiss gap' }).click();
  await expect(item).toHaveCount(0);
  await expect(reviewInboxActionStatus(page, 'Recorded the reviewed evidence-gap dismissal')).toBeVisible();
  await expect(reviewInboxActionStatus(page, 'The change was saved, but cases could not be reread')).toBeVisible();
  const committed = await readBrowserLocalCollection(page, 'cases', {
    minimumRecords: 1,
    minimumRevision: before.manifest.revision + 1,
  });
  expect(requiredValue(committed.records[0], 'The dismissed evidence-gap Case is missing.').value.manualTrail).toHaveLength(1);
  await expectNoHorizontalOverflow(page);
});

test('the mobile review inbox reveals and focuses a saved Bulk session', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([{
        id: 'inbox-partial-session',
        name: 'Incomplete review',
        mode: 'fast',
        state: 'partial',
        inputDigest: `sha256:${'a'.repeat(64)}`,
        domains: ['pending.invalid'],
        results: [],
        startedAt: '2026-08-07T00:00:00.000Z',
        updatedAt: '2026-08-07T00:00:00.000Z',
        completedAt: null,
      }]),
  });

  const item = await openInboxReview(inboxReviewControls(page, 'Continue Incomplete review'));
  await item.getByRole('link', { name: 'Open Bulk', exact: true }).click();

  await expect(page).toHaveURL(/\/bulk#bulk-sessions-title$/u);
  await expect(page.getByRole('button', { name: /^Sessions\b/u })).toHaveAttribute('aria-expanded', 'true');
  const title = page.getByRole('heading', { name: 'Saved Bulk sessions' });
  await expect(title).toBeVisible();
  await expect(title).toBeFocused();
  await expectNoHorizontalOverflow(page);
});

test('status and disposition edits persist across a reload', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'triage.invalid');
  const metadata = await openCaseMetadata(page);

  await metadata.getByRole('combobox', { name: /^Status/u }).selectOption('escalated');
  await metadata.getByRole('combobox', { name: 'Disposition', exact: true }).selectOption('confirmed_abuse');

  const head = page.locator('.case-heading', { hasText: 'triage.invalid' });
  await expect(head.getByText('Escalated', { exact: true })).toBeVisible();
  await expect(head.getByText('Confirmed abuse', { exact: true })).toBeVisible();

  await page.reload();
  await openConsoleView(page, 'cases');
  const reloaded = page.locator('.case-heading', { hasText: 'triage.invalid' });
  await expect(reloaded.getByText('Escalated', { exact: true })).toBeVisible();
  await expect(reloaded.getByText('Confirmed abuse', { exact: true })).toBeVisible();
  const restoredMetadata = await openCaseMetadata(page);
  await expect(restoredMetadata.getByRole('combobox', { name: /^Status/u })).toHaveValue('escalated');
  await expect(restoredMetadata.getByRole('combobox', { name: 'Disposition', exact: true })).toHaveValue('confirmed_abuse');
});

test('reviewed cases export an explicitly selected privacy-bounded Risk calibration dataset', async ({ page }) => {
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [
        caseRecord({
          id: 'reviewed-calibration',
          domain: 'reviewed-calibration.invalid',
          disposition: 'confirmed_abuse',
          notes: [{ createdAt: '2026-07-29T00:00:00.000Z', body: 'Private analyst note' }],
          evidenceHistory: [snapshot({
            id: 'reviewed-calibration-evidence',
            riskScore: 75,
            faviconMatch: true,
            hasPasswordField: true,
          })],
        }),
        caseRecord({
          id: 'unreviewed-calibration',
          domain: 'unreviewed-calibration.invalid',
          disposition: 'unreviewed',
          evidenceHistory: [snapshot({ id: 'unreviewed-calibration-evidence' })],
        }),
      ],
    },
  });
  await openConsoleView(page, 'cases');

  const reviewed = page.getByRole('article').filter({
    has: page.getByText('reviewed-calibration.invalid', { exact: true }),
  });
  const unreviewed = page.getByRole('article').filter({
    has: page.getByText('unreviewed-calibration.invalid', { exact: true }),
  });
  await page.locator('.file-tools > summary').click();
  await expect(page.getByRole('button', { name: /^Review calibration export/u })).toHaveCount(0);
  await page.getByText('Advanced Case tools', { exact: true }).click();
  await page.getByRole('button', { name: 'Select Cases for calibration export', exact: true }).click();
  await expect(unreviewed.getByRole('checkbox', { name: 'Include in offline Risk calibration export' })).toBeDisabled();

  await reviewed.getByRole('checkbox', { name: 'Include in offline Risk calibration export' }).check();
  await expect(page.getByRole('button', { name: 'Review calibration export (1)' })).toBeEnabled();
  await page.getByRole('button', { name: 'Review calibration export (1)' }).click();
  const review = page.getByRole('dialog', { name: 'Confirm Risk calibration dataset' });
  await expect(review).toContainText('1 selected');
  await expect(review).toContainText('1 included');
  await expect(review).toContainText('0 excluded');
  await expect(review).toContainText('reviewed-calibration.invalid');
  await expect(review).toContainText('Confirmed abuse');
  await expect(review).toContainText('Notes, tags, assertions, actions, contacts, raw evidence');
  const downloadPromise = page.waitForEvent('download');
  await review.getByRole('button', { name: 'Confirm local export' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^whoisleuth-risk-calibration-\d{4}-\d{2}-\d{2}\.json$/);
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const exported = JSON.parse(await readFile(downloadPath!, 'utf8'));

  expect(exported).toMatchObject({
    schema: 'whoisleuth.risk-calibration-dataset',
    version: RISK_CALIBRATION_DATASET_VERSION,
    records: [{
      id: 'reviewed-calibration',
      domain: 'reviewed-calibration.invalid',
      analystDisposition: 'confirmed_abuse',
      evidence: {
        availability: 'registered',
        faviconMatch: true,
        hasPasswordField: true,
      },
    }],
    export: { selected: 1, included: 1, excluded: 0 },
  });
  expect(JSON.stringify(exported)).not.toContain('Private analyst note');
  expect(JSON.stringify(exported)).not.toContain('"riskScore"');
  await expect(caseWorkspaceActionStatus(page)).toContainText('No model setting was changed');

  await page.setViewportSize({ width: 390, height: 844 });
  await reviewed.getByRole('checkbox', { name: 'Include in offline Risk calibration export' }).uncheck();
  await expect(page.getByRole('button', { name: /^Review calibration export/u })).toHaveCount(0);
  await reviewed.getByRole('checkbox', { name: 'Include in offline Risk calibration export' }).check();
  await page.getByRole('button', { name: 'Review calibration export (1)' }).click();
  await expect(page.getByRole('dialog', { name: 'Confirm Risk calibration dataset' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('same-domain calibration incidents export the exact reviewed payload after a peer changes its label', async ({ page, context }) => {
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [
    caseRecord({ id: 'incident-one', domain: 'shared.invalid', disposition: 'confirmed_abuse', evidenceHistory: [snapshot({ id: 'evidence-one', hasPasswordField: true })] }),
    caseRecord({ id: 'incident-two', domain: 'shared.invalid', disposition: 'false_positive', evidenceHistory: [snapshot({ id: 'evidence-two', hasPasswordField: false })] }),
  ] } });
  await openConsoleView(page, 'cases');
  await page.getByText('Advanced Case tools', { exact: true }).click();
  await page.getByRole('button', { name: 'Select Cases for calibration export', exact: true }).click();
  const selections = page.getByRole('checkbox', { name: 'Include in offline Risk calibration export' });
  await expect(selections).toHaveCount(2);
  await selections.nth(0).check(); await selections.nth(1).check();
  await page.locator('.file-tools > summary').click();
  await page.getByRole('button', { name: 'Review calibration export (2)' }).click();
  const review = page.getByRole('dialog', { name: 'Confirm Risk calibration dataset' });
  await expect(review.locator('li')).toHaveCount(2);
  await expect(review).toContainText('Confirmed abuse');
  await expect(review).toContainText('False positive');
  const peer = await context.newPage();
  try {
    await peer.goto('/cases?case=incident-one');
    await openCaseMetadata(peer);
    await peer.getByRole('combobox', { name: 'Disposition', exact: true }).selectOption('expected');
    await expect.poll(async () => (await readBrowserLocalCollection(peer, 'cases')).records.find(record => record.value.id === 'incident-one')?.value.disposition).toBe('expected');
    const pending = page.waitForEvent('download');
    await review.getByRole('button', { name: 'Confirm local export' }).click();
    const download = await pending;
    const filename = await download.path();
    expect(filename).not.toBeNull();
    const actual = JSON.parse(await readFile(filename!, 'utf8'));
    expect(actual.records.map((record: { id: string; analystDisposition: string }) => [record.id, record.analystDisposition]).sort()).toEqual([
      ['incident-one', 'confirmed_abuse'], ['incident-two', 'false_positive'],
    ]);
    expect(actual.records.find((record: { id: string }) => record.id === 'incident-one').evidence.hasPasswordField).toBe(true);
  } finally { await peer.close(); }
});

test('a held calibration preview cannot replace a newer selected Case set', { tag: '@timing-sensitive' }, async ({ page }) => {
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [
    caseRecord({ id: 'selected-one', domain: 'first.invalid', disposition: 'confirmed_abuse', evidenceHistory: [snapshot({ id: 'first-evidence' })] }),
    caseRecord({ id: 'selected-two', domain: 'second.invalid', disposition: 'false_positive', evidenceHistory: [snapshot({ id: 'second-evidence' })] }),
  ] } });
  await openConsoleView(page, 'cases');
  await page.getByText('Advanced Case tools', { exact: true }).click();
  await page.getByRole('button', { name: 'Select Cases for calibration export', exact: true }).click();
  const first = page.locator('article').filter({ has: page.locator('#case-head-selected-one') }).getByRole('checkbox');
  const second = page.locator('article').filter({ has: page.locator('#case-head-selected-two') }).getByRole('checkbox');
  await page.locator('.file-tools > summary').click();
  await first.check();
  const release = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Review calibration export (1)' }).click();
    await first.uncheck(); await second.check();
    await page.getByRole('button', { name: 'Review calibration export (1)' }).click();
  } finally { await release(); }
  const review = page.getByRole('dialog', { name: 'Confirm Risk calibration dataset' });
  await expect(review).toContainText('second.invalid');
  await expect(review).not.toContainText('first.invalid');
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('case tags offer bounded in-tab undo', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'undo-review.invalid');
  await openCaseMetadata(page);

  const tags = page.getByLabel('Tags');
  await tags.fill('review, phishing');
  await page.getByRole('button', { name: 'Save tags' }).click();
  await expect(page.getByRole('region', { name: 'Undo analyst change' })).toContainText('undo-review.invalid');
  await page.getByRole('region', { name: 'Undo analyst change' }).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tags).toHaveValue('');
});

test('Case tag undo preserves a newer change from another tab', async ({ page }) => {
  await page.clock.setFixedTime('2026-09-08T00:00:00.000Z');
  await openCasesView(page);
  await createCase(page, 'undo-conflict.invalid');
  await openCaseMetadata(page);
  const other = await page.context().newPage();
  try {
    await other.goto('/monitor?view=cases');
    await other.locator('.case-head', { hasText: 'undo-conflict.invalid' }).click();
    await openCaseMetadata(other);
    await page.getByRole('textbox', { name: /^Additional tags\b/u }).fill('first-review');
    await page.getByRole('button', { name: 'Save tags', exact: true }).click();
    const undo = page.getByRole('region', { name: 'Undo analyst change' });
    await expect(undo).toBeVisible();
    await other.reload();
    await openCaseMetadata(other);
    await other.getByRole('textbox', { name: /^Additional tags\b/u }).fill('later-review');
    await other.getByRole('button', { name: 'Save tags', exact: true }).click();
    await expect.poll(async () => (await readBrowserLocalCollection(other, 'cases')).records[0]?.value.tags).toEqual(['later-review']);
    await undo.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('The saved value changed after this action. Undo was not applied; the newer changes were preserved.', { exact: true })).toBeVisible();
    const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    expect(stored.records[0]?.value.tags).toEqual(['later-review']);
  } finally {
    await other.close();
  }
});

test('stale Case status and tag edits preserve the peer record and the local draft', async ({ page, context }) => {
  await openCasesView(page);
  await createCase(page, 'stale-edit.invalid');
  await openCaseMetadata(page);
  const tags = page.getByRole('textbox', { name: /^Additional tags\b/u });
  await tags.fill('local-draft');
  const peer = await context.newPage();
  try {
    await peer.goto(page.url());
    await openCaseMetadata(peer);
    const peerStatus = peer.getByRole('combobox', { name: /^Status\b/u });
    await expect(peerStatus).toBeVisible();
    await peerStatus.selectOption('monitoring');
    await expect(caseWorkspaceActionStatus(peer)).toContainText('Set stale-edit.invalid');
    await peer.getByRole('textbox', { name: /^Additional tags\b/u }).fill('peer-tags');
    await peer.getByRole('button', { name: 'Save tags', exact: true }).click();
    await expect(caseWorkspaceActionStatus(peer)).toContainText('Updated tags');
    const before = await readBrowserLocalCollection(peer, 'cases');
    await page.getByRole('combobox', { name: /^Status\b/u }).selectOption('escalated');
    await expect(caseWorkspaceActionStatus(page)).toContainText('Case status changed after this edit');
    await page.getByRole('button', { name: 'Save tags', exact: true }).click();
    await expect(caseWorkspaceActionStatus(page)).toContainText('Case tags changed after this edit');
    await expect(tags).toHaveValue('local-draft');
    const after = await readBrowserLocalCollection(page, 'cases');
    expect(after.records).toEqual(before.records);
    expect(after.manifest.revision).toBe(before.manifest.revision);
  } finally { await peer.close(); }
});

test('projects retained evidence into a filterable source-attributed timeline', async ({ page }) => {
  await page.goto('/monitor?view=timeline');
  const observedAt = new Date(Date.now() - 9 * 86_400_000).toISOString();
  const storedAt = new Date(Date.parse(observedAt) + 86_400_000).toISOString();
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [caseRecord({
        id: 'timeline-case',
        domain: 'timeline-case.invalid',
        updatedAt: storedAt,
        evidenceHistory: [snapshot({ id: 'timeline-snapshot', capturedAt: observedAt })],
        evidencePins: [{
          id: 'timeline-pin', checkpointId: null, field: 'registration.status', category: 'registration',
          label: 'Registration status', value: 'registered', source: 'registry evidence', sourceState: 'complete',
          sourceSchema: null, observedAt, collectionDepth: 'deep', completeness: 'complete', truncated: false,
          transitionExpectation: null, limitations: ['Retained fixture evidence.'], createdAt: storedAt,
        }],
      })],
    },
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', {
      watchlists: {
        'Timeline watchlist': {
          updatedAt: storedAt,
          results: [],
          baseline: [],
          history: [{
            checkedAt: observedAt,
            mode: 'deep',
            resultCount: 1,
            conclusiveCount: 1,
            changeCount: 1,
            omittedChanges: 0,
            changes: [{ domain: 'timeline-case.invalid', field: 'availability', before: 'available', after: 'registered', kind: 'new_registration', tone: 'danger' }],
          }],
        },
      },
    }),
    'whoisleuth-relationship-observations-v1': currentBrowserLocalDocument('relationship_observations', {
      observations: [{
        id: 'relationship-timeline-fixture',
        type: 'ip_address',
        label: 'Shared IP address',
        method: 'Exact normalized address',
        normalizedValue: '192.0.2.40',
        displayValue: '192.0.2.40',
        domains: ['timeline-case.invalid', 'timeline-related.invalid'],
        description: 'Bounded relationship fixture.',
        classification: 'derived',
        source: 'bulk_relationship_analysis',
        sourceVersion: 1,
        observedAt,
        retainedAt: storedAt,
        complete: true,
        truncated: false,
        limitations: ['Shared infrastructure is not proof of common control.'],
      }],
    }),
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', {
      snapshots: [{
        id: 'timeline-website-snapshot',
        domain: 'timeline-case.invalid',
        observedAt,
        savedAt: storedAt,
        complete: false,
        truncated: true,
        technologies: [],
        posture: [],
        identity: {},
        sources: [{ source: 'page', state: 'partial' }],
      }],
    }),
    'whoisleuth-bulk-sessions-v1': currentBulkSessionBrowserStore([{
        id: 'timeline-bulk-session',
        name: 'Timeline Bulk review',
        mode: 'deep',
        state: 'partial',
        inputDigest: `sha256:${'a'.repeat(64)}`,
        domains: ['timeline-case.invalid'],
        results: [],
        startedAt: observedAt,
        updatedAt: storedAt,
        completedAt: observedAt,
      }]),
  });

  await expect(page.getByRole('tab', { name: /Timeline/ })).toHaveAttribute('aria-selected', 'true');
  const workspace = page.getByRole('region', { name: 'Investigation timeline' });
  await expect(workspace.locator('.timeline-list article')).toHaveCount(6);
  await expect(workspace).toContainText('Observed');
  await expect(workspace).toContainText('Stored');
  await expect(workspace).toContainText('Derived relationship');
  const pinnedEvidence = workspace.locator('.timeline-list article', { hasText: 'Evidence pin' });
  await pinnedEvidence.getByRole('link', { name: /Open Case · timeline-case\.invalid/u }).click();
  await expect(page).toHaveURL('/cases?case=timeline-case&section=evidence');
  await expect(page.getByRole('navigation', { name: 'Case sections', exact: true }).getByRole('link', { name: 'Evidence', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#case-head-timeline-case')).toBeFocused();
  await openConsoleView(page, 'timeline');
  await expect(page.getByRole('region', { name: 'Investigation timeline' })).toBeVisible();
  await page.getByLabel('Area').selectOption('bulk');
  await expect(workspace.locator('.timeline-list article')).toHaveCount(1);
  await expect(workspace).toContainText('Timeline Bulk review retained');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Freshness').selectOption('stale');
  await expect(workspace.locator('.timeline-list article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Type').selectOption('change');
  await expect(workspace.locator('.timeline-list article')).toHaveCount(1);
  await expect(workspace).toContainText('watchlist change');
  await workspace.getByRole('link', { name: /Open Watchlist · Timeline watchlist/u }).click();
  await expect(page).toHaveURL('/monitor?view=watchlists&watchlist=Timeline%20watchlist');
  await expect(page.getByRole('heading', { name: 'History of Timeline watchlist', exact: true })).toBeVisible();
  await expect(page.locator('#watchlist-history')).toBeFocused();
  await openConsoleView(page, 'timeline');
  await page.getByRole('searchbox', { name: 'Entity', exact: true }).fill('timeline-related.invalid');
  await expect(workspace.locator('.timeline-list article')).toHaveCount(1);
  await expect(workspace.getByRole('link', { name: /Open Retained relationship/ })).toHaveAttribute('href', /view=relationships/);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('timeline family coverage preserves source clocks, same-time records and undated evidence', async ({ page }, testInfo) => {
  const observedAt = '2026-07-20T00:00:00.000Z';
  const storedAt = '2026-07-25T00:00:00.000Z';
  await page.clock.setFixedTime(storedAt);
  await page.goto('/monitor?view=timeline');
  const evidencePins = [
    { category: 'registration', label: 'Registrar', value: 'Example registrar' },
    { category: 'dns', label: 'Resolver one answer', value: '192.0.2.1' },
    { category: 'dns', label: 'Resolver two answer', value: '192.0.2.2' },
    { category: 'dns', label: 'Undated mail check', value: 'Unavailable', observedAt: null, completeness: 'inconclusive' },
    { category: 'tls', label: 'Certificate context', value: 'Retained certificate', observedAt: '2026-07-19T00:00:00.000Z' },
    { category: 'page_identity', label: 'Page title', value: 'Example page' },
    { category: 'other', label: 'DNS mentioned in text', value: 'Other context' },
  ].map((pin, index) => ({ id: `family-pin-${index}`, checkpointId: null, field: null, source: 'Fixture source', sourceState: 'complete',
    sourceSchema: null, observedAt, collectionDepth: 'deep', completeness: 'complete', truncated: false, transitionExpectation: null,
    limitations: [], createdAt: storedAt, ...pin }));
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [caseRecord({ id: 'family-case', domain: 'family.example',
      evidenceHistory: [snapshot({ capturedAt: storedAt })], evidencePins, updatedAt: storedAt,
    })] },
  }, { clearStorage: true, destination: '/monitor?view=timeline' });
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(before.records[0]?.value.evidencePins).toHaveLength(7);
  const timeline = page.getByRole('region', { name: 'Investigation timeline', exact: true });
  await expect(timeline.locator('.timeline-list article')).toHaveCount(8);
  const periods = timeline.getByRole('group', { name: 'Timeline periods' });
  const firstPeriod = periods.getByRole('button', { name: / 6 records · UTC$/u });
  await firstPeriod.press('Enter');
  await expect(firstPeriod).toHaveAttribute('aria-pressed', 'true');
  await expect(timeline.locator('.timeline-list article')).toHaveCount(6);
  await expect(timeline.locator('.timeline-list')).toContainText('Resolver one answer');
  await expect(timeline.locator('.timeline-list')).toContainText('Resolver two answer');
  await periods.getByRole('button', { name: 'Undated (1)' }).press('Space');
  await expect(timeline.locator('.timeline-list article')).toHaveCount(1);
  await expect(timeline.locator('.timeline-list')).toContainText('Undated mail check');
  await periods.getByRole('button', { name: 'All periods' }).click();
  await expect(timeline.locator('.timeline-list article')).toHaveCount(8);
  const coverage = timeline.locator('details').filter({ has: page.locator(':scope > summary', { hasText: 'Evidence family coverage' }) });
  await coverage.locator(':scope > summary').focus();
  await page.keyboard.press('Enter');
  await expect(coverage).toHaveAttribute('open', '');
  const dns = coverage.getByRole('button', { name: 'Show DNS', exact: true });
  const lane = coverage.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Show DNS', exact: true }) });
  await expect(lane).toContainText('3 retained records · 1 undated');
  await expect(lane.locator('time')).toHaveCount(2);
  expect(await lane.locator('time').evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')))).toEqual([observedAt, observedAt]);
  await dns.focus();
  await page.keyboard.press('Enter');
  await expect(dns).toHaveAttribute('aria-pressed', 'true');
  await expect(dns).toBeFocused();
  await expect(timeline.locator('.timeline-list article')).toHaveCount(3);
  await expect(timeline.getByRole('heading', { name: 'Evidence pin · Resolver one answer', exact: true })).toBeVisible();
  await expect(timeline.getByRole('heading', { name: 'Evidence pin · Resolver two answer', exact: true })).toBeVisible();
  await expect(timeline).toContainText('Observation time unavailable');
  await timeline.getByRole('combobox', { name: 'Event time', exact: true }).selectOption('undated');
  await expect(timeline.locator('.timeline-list article')).toHaveCount(1);
  await expect(timeline.getByRole('heading', { name: 'Evidence pin · Undated mail check', exact: true })).toBeVisible();
  await timeline.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(timeline.locator('.timeline-list article')).toHaveCount(8);
  await coverage.getByRole('button', { name: 'Show External reports', exact: true }).click();
  await expect(timeline.getByRole('heading', { name: 'No retained events match', exact: true })).toBeVisible();
  await coverage.getByRole('button', { name: 'Show all families', exact: true }).click();
  for (const viewport of [{ width: 1280, height: 720 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await dns.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      await expect(dns).toBeVisible();
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`timeline-families-${viewport.width}-${theme}.png`) });
    }
  }
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(before);
});

test('the timeline renders every supported Case snapshot after storage admission', async ({ page }) => {
  await page.goto('/monitor?view=timeline');
  const start = Date.parse('2026-07-22T00:00:00.000Z');
  const historyOf = (length: number) => Array.from({ length }, (_, index) => snapshot({
    registrar: `Fixture registrar ${index}`,
    capturedAt: new Date(start + index * 60_000).toISOString(),
  }));
  const newestFirst = (history: ReturnType<typeof historyOf>) => history.map(item => item.capturedAt).reverse();
  const history = historyOf(25);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: [caseRecord({ evidenceHistory: history })] },
  });
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  expect(stored.records[0]?.value.evidenceHistory).toHaveLength(25);
  const timeline = page.getByRole('region', { name: 'Investigation timeline' });
  const list = timeline.locator('.timeline-list');
  const pages = page.getByRole('navigation', { name: 'Investigation timeline pages', exact: true });
  const turn = (direction: 'Previous' | 'Next') => pages.getByRole('button', { name: direction, exact: true });
  /** Reads the page on screen and every further one that the pager offers. The page size is whatever the first page holds. */
  const readPages = async (direction: 'Previous' | 'Next') => {
    const read: { start: number; observed: (string | null)[] }[] = [];
    for (;;) {
      await expect(timeline.locator('.partial')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      const shown = await list.evaluate((element: HTMLOListElement) => ({
        start: element.start,
        observed: [...element.querySelectorAll('article')].map(article => [...article.querySelectorAll('dl div')]
          .find(part => part.querySelector('dt')?.textContent === 'Observed')?.querySelector('time')?.getAttribute('datetime') ?? null),
      }));
      read.push(shown);
      if (!await pages.count() || !await turn(direction).isEnabled()) return read;
      expect(read.length, 'the pager must come to an end').toBeLessThan(history.length);
      await turn(direction).click();
      await expect(list).not.toHaveJSProperty('start', shown.start);
    }
  };
  /** Each page continues where the one before it stopped, and together they hold every snapshot once, newest first. */
  const expectComplete = (read: Awaited<ReturnType<typeof readPages>>, expected: ReturnType<typeof historyOf>) => {
    expect(read.flatMap(item => item.observed)).toEqual(newestFirst(expected));
    let position = 1;
    for (const item of read) {
      expect(item.start).toBe(position);
      position += item.observed.length;
    }
  };

  await expect(list.locator('article')).not.toHaveCount(0);
  await expect(turn('Previous')).toBeDisabled();
  const forward = await readPages('Next');
  expect(forward.length).toBeGreaterThan(1);
  expectComplete(forward, history);
  await expect(turn('Next')).toBeDisabled();
  await page.setViewportSize({ width: 320, height: 700 });
  const backward = await readPages('Previous');
  expect(backward.reverse()).toEqual(forward);
  await expect(turn('Previous')).toBeDisabled();

  // A full page needs no second one, and one more snapshot must not be lost behind it.
  const pageSize = forward[0]!.observed.length;
  const boundary = [{ id: 'full-page', length: pageSize }, { id: 'one-more', length: pageSize + 1 }];
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': { version: CASE_SCHEMA_VERSION, cases: boundary.map(({ id, length }) =>
      caseRecord({ id, domain: `${id}.invalid`, evidenceHistory: historyOf(length) })) },
  });
  for (const { id, length } of boundary) {
    await timeline.getByRole('combobox', { name: 'Case', exact: true }).selectOption(id);
    await expect(timeline.locator('.result-count')).toContainText(String(length));
    const read = await readPages('Next');
    expect(read.map(item => item.observed.length)).toEqual(length > pageSize ? [pageSize, 1] : [pageSize]);
    expectComplete(read, historyOf(length));
  }
});

test('saved website profiles form searchable cross-domain pivots without another request', async ({ page }, testInfo) => {
  const observedAt = '2026-07-01T00:00:00.000Z';
  const identity = {
    normalizedHtml: 'a'.repeat(64),
    visibleText: null,
    domStructure: null,
    formStructure: null,
    resourceHosts: null,
    trackingIdentifiers: null,
    faviconHash: 'b'.repeat(64),
  };
  const snapshotRecord = (domain: string, id: string): WebsiteProfileSnapshot => ({
    id,
    domain,
    observedAt,
    savedAt: '2026-07-02T00:00:00.000Z',
    complete: true,
    truncated: false,
    profileProvenance: {
      technology: { version: 1, state: 'known' }, securityPosture: { version: 1, state: 'known' },
      pageFingerprint: { version: 1, state: 'known' },
    },
    technologies: [{ id: 'example-commerce', name: 'Example commerce', category: 'commerce', confidence: 'high', roles: [] }],
    posture: [],
    identity,
    identityValues: { resourceHosts: [], trackingIdentifiers: [], formActionOrigins: [] },
    sources: [{ source: 'http', state: 'success' }],
    dependencies: [],
    certificate: null,
  });
  const collectorRequests: string[] = [];
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) collectorRequests.push(pathname);
  });
  await page.goto('/monitor?view=relationships');
  await migrateLegacyBrowserData(page, {
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', {
      snapshots: [
        snapshotRecord('first.invalid', 'profile-first'),
        snapshotRecord('second.invalid', 'profile-second'),
      ],
    }),
  });

  const workspace = page.getByRole('region', { name: 'Cross-domain website pivots' });
  await expect(workspace.getByText('50/100 across 3 contributing fields', { exact: true })).toBeVisible();
  await expect(workspace.getByText('Example commerce', { exact: true })).toBeVisible();
  await expect(workspace.getByRole('link', { name: 'first.invalid' }).first()).toBeVisible();
  await expect(workspace.getByRole('link', { name: 'second.invalid' }).first()).toBeVisible();
  await migrateLegacyBrowserData(page, {
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', {
      snapshots: ['first', 'second'].map((name) => {
        const record = snapshotRecord(`${name}.invalid`, `profile-${name}`);
        return { ...record, profileProvenance: {
          ...record.profileProvenance, pageFingerprint: { version: null, state: 'legacy_unknown' },
        } };
      }),
    }),
  });
  await expect(workspace.getByText('30/100 across 2 contributing fields', { exact: true })).toBeVisible();
  await expect(workspace.getByText('50/100 across 3 contributing fields', { exact: true })).toHaveCount(0);
  await page.getByRole('region', { name: 'Retained evidence gallery', exact: true }).getByLabel('Search retained metadata').fill('DOM structure');
  await expect(workspace.getByText('No saved website-profile cluster matches these filters.')).toBeVisible();
  await page.getByRole('region', { name: 'Retained evidence gallery', exact: true }).getByLabel('Search retained metadata').fill('second.invalid');
  await expect(workspace.getByText('Example commerce', { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
  await migrateLegacyBrowserData(page, {
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', {
      snapshots: [
        { ...snapshotRecord('first.invalid', 'profile-first'), sources: [{ source: 'http', state: 'partial' }] },
        snapshotRecord('second.invalid', 'profile-second'),
      ],
    }),
  });
  await expect(workspace.getByText('Example commerce', { exact: true })).toBeVisible();
  await expect(workspace.getByText('Weighted website-profile relationship', { exact: true })).toHaveCount(0);
  await expect(workspace.locator('.cluster-head > strong')).toHaveText(['2 domains', '2 domains', '2 domains']);
  const observedDomain = workspace.locator('li', { has: page.getByRole('link', { name: 'first.invalid', exact: true }) });
  expect(await observedDomain.count()).toBeGreaterThan(0);
  for (const observation of await observedDomain.all()) await expect(observation).toContainText('Partial saved evidence');
  await workspace.getByLabel('Relationship type').selectOption('similarity');
  await expect(workspace.getByText('No saved website-profile cluster matches these filters.')).toBeVisible();
  await workspace.getByLabel('Relationship type').selectOption('all');
  await expectNoHorizontalOverflow(page);
  await workspace.getByText('Example commerce', { exact: true }).scrollIntoViewIfNeeded();
  if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath('partial-profile-pivots.png') }); }
  expect(collectorRequests).toEqual([]);
});

test('custom detection rules evaluate existing cases without rewriting built-in scores', async ({ page }) => {
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [caseRecord({ domain: 'rule-match.invalid', evidenceHistory: [snapshot({ riskScore: 65, hasPasswordField: true })] })],
    },
  });
  await openConsoleView(page, 'rules');

  const conditions = page.getByRole('group', { name: 'Conditions', exact: true });
  const editor = page.locator('form').filter({ has: conditions });
  await editor.getByLabel('Name', { exact: true }).fill('Password page above threshold');
  await editor.getByLabel('Custom contribution').fill('15');
  await editor.getByLabel('Suggested tag').fill('manual-review');
  await conditions.getByLabel('Field').selectOption('hasPasswordField');
  await conditions.getByRole('button', { name: 'Add condition' }).click();
  await conditions.getByLabel('Field').nth(1).selectOption('riskScore');
  await conditions.getByLabel('Comparison').nth(1).selectOption('at_least');
  await conditions.getByLabel('Value').nth(1).fill('60');
  await editor.getByRole('button', { name: 'Create custom rule' }).click();

  const result = page.locator('.test-results li', { hasText: 'rule-match.invalid' });
  await expect(result).toContainText('Built-in 65');
  await expect(result).toContainText('Custom +15');
  await expect(result).toContainText('Context 80');
  await expect(result).toContainText('Suggested: manual-review');
  const storedCase = requiredValue(
    (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records[0],
    'The saved case fixture is missing.',
  ).value;
  const storedScore = requiredValue(
    storedCase.evidenceHistory[0],
    'The saved case evidence fixture is missing.',
  ).riskScore;
  expect(storedScore).toBe(65);
});

test('shows saved custom rules when the tab opens before browser-local loading finishes', async ({ page }) => {
  await page.goto('/dashboard');
  await migrateLegacyBrowserData(page, {
    'whoisleuth-detection-rules-v1': {
      version: 1,
      rules: [{
        id: 'delayed-rule',
        name: 'Delayed custom rule',
        enabled: true,
        match: 'all',
        conditions: [{ field: 'status', operator: 'equals', value: 'new' }],
        riskDelta: 0,
        tag: '',
      }],
    },
  });
  await convertWorkspace(page);
  await expect(page.locator('a[href="/monitor?view=watchlists"]').first()).toBeVisible();
  await holdBrowserLocalReads(page, 4_000, 'a[href="/monitor?view=watchlists"]');
  await page.waitForURL(/\/monitor(?:\?|$)/u);
  await openConsoleView(page, 'rules');

  await expect(page.getByRole('region', { name: 'Custom detection rules' })
    .getByRole('article').filter({ hasText: 'Delayed custom rule' })).toBeVisible({ timeout: 10_000 });
});

test('custom rules persist, can be disabled, and export a versioned safe schema', async ({ page }) => {
  await page.goto('/monitor');
  await openConsoleView(page, 'rules');
  await page.getByLabel('Name', { exact: true }).fill('Registered domains');
  await page.getByRole('button', { name: 'Create custom rule' }).click();
  const customRules = page.getByRole('region', { name: 'Custom detection rules' });
  await expect(customRules.getByRole('article').filter({ hasText: 'Registered domains' })).toBeVisible();

  await openConsoleView(page, 'cases');
  await openConsoleView(page, 'rules');
  await expect(page.getByRole('region', { name: 'Custom detection rules' }).getByRole('article').filter({ hasText: 'Registered domains' })).toBeVisible();

  await page.reload({ waitUntil: 'domcontentloaded' });
  const customRulesTab = page.getByRole('tab', { name: /Custom rules/ });
  await expect(customRulesTab).toBeVisible();
  await customRulesTab.click();
  const rule = page
    .getByRole('region', { name: 'Custom detection rules' })
    .getByRole('article')
    .filter({ hasText: 'Registered domains' });
  await expect(rule).toBeVisible();
  await rule.getByRole('button', { name: 'Enabled' }).click();
  await expect(rule.getByRole('button', { name: 'Disabled' })).toHaveAttribute('aria-pressed', 'false');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^whoisleuth-custom-rules-\d{4}-\d{2}-\d{2}\.json$/);
  const body = await (await download.createReadStream()).toArray();
  const payload = JSON.parse(Buffer.concat(body).toString('utf8'));
  expect(payload.schema).toBe('whoisleuth.detection-rules');
  expect(payload.version).toBe(DETECTION_RULE_SCHEMA_VERSION);
  expect(payload.rules[0].enabled).toBe(false);
  expect(JSON.stringify(payload)).not.toContain('function');

  payload.rules[0].enabled = true;
  const older = { name: 'old-rules.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) };
  const upload = page.getByLabel('Import JSON', { exact: true });
  await page.setViewportSize({ width: 320, height: 700 });
  await upload.setInputFiles(older);
  const review = page.getByRole('region', { name: 'Review custom rule replacements' });
  await expect(review.getByRole('heading')).toBeFocused();
  await expect(review).toContainText('Saved · Disabled');
  await expect(review).toContainText('Incoming · Enabled');
  await expect(rule).toHaveCSS('opacity', '1');
  await expectNoHorizontalOverflow(page);
  await review.getByRole('button', { name: 'Cancel import' }).press('Enter');
  await expect(rule.getByRole('button', { name: 'Disabled' })).toHaveAttribute('aria-pressed', 'false');
  await upload.setInputFiles(older);
  await review.getByRole('button', { name: 'Replace saved rules and import' }).press('Enter');
  await expect(rule.getByRole('button', { name: 'Enabled' })).toHaveAttribute('aria-pressed', 'true');
});

test('custom-rule controls and results avoid horizontal overflow on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/monitor');
  await openConsoleView(page, 'rules');
  await page.getByLabel('Name', { exact: true }).fill('Mobile layout rule');
  await page.getByRole('button', { name: 'Create custom rule' }).click();
  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole('button', { name: 'Add condition' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export JSON' })).toBeVisible();
});

test('a new Case starts with its first step and shows closure checks once it has work', async ({ page }) => {
  await openCasesView(page);
  await createCase(page, 'first-step.example');
  await openCaseSection(page, 'Summary');
  const start = page.getByRole('region', { name: 'Start this Case', exact: true });
  await expect(start.getByRole('button', { name: 'Record an observation', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Decision overview', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Next reviews before pausing or closing this Case' })).toHaveCount(0);
  await expect(page.locator('.case-heading')).not.toContainText('Case record updated');
  const lookupRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/lookup') lookupRequests.push(request.url());
  });
  const noteShortcut = start.getByRole('button', { name: 'Record a note without collecting' });
  await expect(noteShortcut).toBeVisible();
  await expect(page.getByRole('group', { name: 'Retained Case records' })).not.toContainText('0 snapshots');
  await start.getByRole('button', { name: 'Attach original files' }).press('Enter');
  const files = page.locator('.case-files');
  await expect(files.locator(':scope > summary')).toBeFocused();
  await expect(files.getByText('Choose original files')).toBeVisible();
  await openCaseSection(page, 'Summary');
  await noteShortcut.press('Enter');
  const note = page.getByRole('textbox', { name: 'Add note', exact: true });
  await expect(note).toBeFocused();
  await expect(note).toBeInViewport();
  await note.fill('Follow-up from a retained conversation.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByText('Follow-up from a retained conversation.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  await page.locator('.case-head', { hasText: 'first-step.example' }).click();
  const notesSummary = page.getByRole('region', { name: 'Saved local notes' });
  await expect(notesSummary.getByRole('heading')).toHaveText('1 local note saved');
  await expect(notesSummary).toContainText('No Lookup snapshot attached');
  await expect(notesSummary.getByRole('button', { name: 'Attach original files' })).toBeVisible();
  await expect(start).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 700 });
  await useTheme(page, 'dark');
  await notesSummary.getByRole('button', { name: 'Review saved notes' }).press('Enter');
  const savedNotes = page.getByRole('heading', { name: 'Saved notes', exact: true });
  await expect(savedNotes).toBeFocused();
  await expect(savedNotes).toBeInViewport();
  await expect(page.getByText('Follow-up from a retained conversation.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  const caseRow = page.getByRole('article').filter({ has: page.locator('.case-head', { hasText: 'first-step.example' }) });
  const notesLink = caseRow.getByRole('link', { name: /^Review saved notes for Case/u });
  await expect(notesLink).toBeVisible();
  await expect(caseRow.getByRole('button', { name: /^Inspect retained evidence/u })).toHaveCount(0);
  await notesLink.press('Enter');
  await expect(page).toHaveURL(/section=history#case-saved-notes-/u);
  await expect(savedNotes).toBeFocused();
  await expect(savedNotes).toBeInViewport();
  await expect(page.getByText('Follow-up from a retained conversation.', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(lookupRequests).toEqual([]);
  await openCaseSection(page, 'Summary');
  await expect(page.getByRole('heading', { name: 'Decision overview', exact: true })).toHaveCount(0);
  const metadata = await openCaseMetadata(page);
  await metadata.getByRole('combobox', { name: /^Status/u }).selectOption('reviewing');
  // Closure checks stay within reach while the Case is still gathering evidence, but they do not lead.
  const closing = page.getByRole('region', { name: 'Next reviews before pausing or closing this Case' });
  await expect(closing).toHaveCount(0);
  await page.locator('.completion-review > summary').click();
  await expect(closing).toBeVisible();
});
