import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  currentBrowserLocalDocument, expectFocusedResultsVisible, expectNoHorizontalOverflow,
  migrateLegacyBrowserData, readBrowserLocalCollection, useTheme,
} from './helpers';
import type { WebsiteProfileSnapshot } from '../packages/workspace/website-snapshot-model.mts';
import { caseRecord } from './case-test-fixtures';

function savedProfile(index: number): WebsiteProfileSnapshot {
  const domain = `target-${String(index).padStart(2, '0')}.example`;
  return {
    id: `saved-profile-${index}`, domain, observedAt: '2026-09-01T00:00:00.000Z', savedAt: '2026-09-01T00:00:00.000Z',
    complete: true, truncated: false,
    profileProvenance: { technology: { version: 11, state: 'known' }, securityPosture: { version: 2, state: 'known' }, pageFingerprint: { version: 1, state: 'known' } },
    technologies: Array.from({ length: 10 }, (_, offset) => ({ id: `platform-${offset}`, name: `Platform ${offset}`, category: 'framework', confidence: index === 0 ? 'medium' : 'high', roles: ['framework_runtime'] })),
    posture: [], sources: [{ source: 'http', state: 'success' }], dependencies: [], certificate: null,
    identity: { normalizedHtml: 'a'.repeat(64), visibleText: null, domStructure: null, formStructure: null, resourceHosts: null, trackingIdentifiers: null, faviconHash: 'b'.repeat(64) },
    identityValues: {
      resourceHosts: Array.from({ length: 30 }, (_, offset) => `asset-${offset}.example`),
      trackingIdentifiers: Array.from({ length: 10 }, (_, offset) => ({ type: 'analytics', value: `TRACK-${offset}` })),
      formActionOrigins: Array.from({ length: 10 }, (_, offset) => `https://form-${offset}.example`),
    },
  };
}

test('website relationship leads require a deliberate same-domain incident selection', async ({ page }) => {
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [
      { ...caseRecord({ id: 'first-incident', domain: 'target-00.example' }), title: 'First website incident' },
      { ...caseRecord({ id: 'second-incident', domain: 'target-00.example' }), title: 'Separate website incident' },
    ] }),
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', { snapshots: [savedProfile(0), savedProfile(1)] }),
  }, { clearStorage: true, destination: '/monitor?view=relationships' });
  const workspace = page.getByRole('region', { name: 'Cross-domain website pivots' });
  await workspace.getByRole('combobox', { name: 'Relationship type' }).selectOption('technology');
  const cluster = workspace.getByRole('list', { name: 'Saved website relationship results' }).locator(':scope > li').first();
  const target = cluster.locator(':scope > ul > li').filter({ has: page.getByRole('link', { name: 'target-00.example', exact: true }) });
  await expect(target).toContainText('medium signature strength');
  await expect(target).not.toContainText('high signature strength');
  await expect(target.getByRole('button', { name: 'Record review lead', exact: true })).toBeDisabled();
  await target.getByRole('combobox', { name: 'Incident Case', exact: true }).selectOption('second-incident');
  await target.getByRole('button', { name: 'Record review lead', exact: true }).click();
  await expect(workspace.getByRole('status').last()).toContainText('Recorded');
  const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 });
  expect(saved.records.find(item => item.value.id === 'first-incident')!.value.assertions).toHaveLength(0);
  expect(saved.records.find(item => item.value.id === 'second-incident')!.value.assertions)
    .toMatchObject([{ rationale: expect.stringContaining('medium signature strength') }]);
  await page.setViewportSize({ width: 320, height: 700 });
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    await expect(target.getByRole('combobox', { name: 'Incident Case', exact: true })).toHaveValue('second-incident');
  }
});

test('a review lead does not join a Case that another tab saved after the relationships were shown', async ({ context, page }) => {
  await migrateLegacyBrowserData(page, {
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', { snapshots: [savedProfile(0), savedProfile(1)] }),
  }, { clearStorage: true, destination: '/monitor?view=relationships' });
  const workspaceIn = (tab: Page) => tab.getByRole('region', { name: 'Cross-domain website pivots' });
  const record = async (tab: Page) => {
    await workspaceIn(tab).getByRole('combobox', { name: 'Relationship type' }).selectOption('technology');
    const cluster = workspaceIn(tab).getByRole('list', { name: 'Saved website relationship results' }).locator(':scope > li').first();
    return cluster.locator(':scope > ul > li').filter({ has: tab.getByRole('link', { name: 'target-00.example', exact: true }) })
      .getByRole('button', { name: 'Record review lead', exact: true });
  };
  const button = await record(page);
  await expect(button).toBeEnabled();
  const peer = await context.newPage();
  try {
    await peer.goto('/monitor?view=relationships');
    await (await record(peer)).click();
    await expect(workspaceIn(peer).getByRole('status').last()).toContainText('Recorded');
    const saved = await readBrowserLocalCollection(peer, 'cases', { minimumRecords: 1 });
    expect(saved.records[0]!.value.assertions).toHaveLength(1);
    await page.bringToFront();
    await button.click();
    await expect(workspaceIn(page).getByRole('status').last()).toContainText('saved after this view was read');
    const unchanged = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    expect(unchanged.manifest.revision).toBe(saved.manifest.revision);
    expect(unchanged.records).toEqual(saved.records);
    // The row now names the Case that the next click is about, and links to it.
    const id = saved.records[0]!.value.id;
    await expect(workspaceIn(page).locator(`a[href="/cases?case=${id}"]`).first()).toContainText('target-00.example');
    await button.click();
    await expect(workspaceIn(page).getByRole('status').last()).toContainText('already open');
    expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).records).toEqual(saved.records);
  } finally { await peer.close(); }
});

test('saved website relationships retain complete membership and reach the last result page', async ({ page }) => {
  const profiles = Array.from({ length: 60 }, (_, index) => savedProfile(index));
  await page.goto('/monitor?view=campaigns');
  await migrateLegacyBrowserData(page, {
    'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', { snapshots: profiles }),
  });
  const tab = page.getByRole('tab', { name: /^Relationships/u });
  await expect(tab).toBeVisible();
  await page.mouse.move(0, 0);
  const probe = await tab.evaluateHandle((button) => {
    const marks = { startedAt: 0, readyAt: 0 };
    const tasks: { start: number; duration: number }[] = [];
    let taskOverflow = false;
    const collect = (entries: readonly PerformanceEntry[]) => { for (const entry of entries) {
      if (tasks.length >= 1_000) taskOverflow = true;
      else tasks.push({ start: entry.startTime, duration: entry.duration });
    } };
    const supported = PerformanceObserver.supportedEntryTypes.includes('longtask');
    const observer = supported ? new PerformanceObserver((list) => collect(list.getEntries())) : null;
    observer?.observe({ type: 'longtask' });
    const start = () => { if (!marks.startedAt) marks.startedAt = performance.now(); };
    button.addEventListener('pointerover', start);
    const ready = new MutationObserver(() => {
      const results = document.querySelector('ol[aria-label="Saved website relationship results"]');
      const status = document.querySelector('.profile-clusters [role="status"]');
      if (marks.startedAt && results?.children.length === 20 && status?.textContent?.includes('of 1832 matching relationships')) {
        marks.readyAt = performance.now();
        ready.disconnect();
      }
    });
    ready.observe(document.body, { childList: true, subtree: true, characterData: true });
    return { finish: () => {
      collect(observer?.takeRecords() ?? []); observer?.disconnect(); ready.disconnect(); button.removeEventListener('pointerover', start);
      return { ...marks, mainThreadLongTasks: supported ? tasks.filter((task) => task.start < marks.readyAt && task.start + task.duration > marks.startedAt) : null, taskOverflow };
    } };
  });
  try {
    await tab.click();
    const workspace = page.getByRole('region', { name: 'Cross-domain website pivots' });
    const results = workspace.getByRole('list', { name: 'Saved website relationship results' });
    const pagination = workspace.getByRole('navigation', { name: 'Website relationship pages' });
    await expect(workspace.getByRole('status').first()).toHaveText('Showing 1–20 of 1832 matching relationships · similarity model 4');
    await expect(results.locator(':scope > li')).toHaveCount(20);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const measurement = await probe.evaluate((value) => value.finish());
    expect(measurement.startedAt).toBeGreaterThan(0);
    expect(measurement.readyAt).toBeGreaterThan(measurement.startedAt);
    expect(measurement.taskOverflow).toBe(false);
    const retained = await readBrowserLocalCollection(page, 'website_snapshots');
    expect(retained.records).toHaveLength(60);
    expect(retained.manifest?.serializedBytes).toBeGreaterThan(0);
    expect(retained.manifest?.serializedBytes).toBeLessThanOrEqual(512 * 1024);
    await test.info().attach('website-relationship-capacity', { body: JSON.stringify({
      ...measurement, snapshots: 60, storedBytes: retained.manifest?.serializedBytes ?? null, weightedPairs: 1770, exactPivots: 62,
      timingAcceptance: 'informational', scope: 'pointer approach through collection read and first usable relationship page', peakMemoryAvailable: false,
    }), contentType: 'application/json' });

    const pageInput = pagination.getByRole('spinbutton', { name: 'Website relationship page' });
    await pageInput.fill('93');
    await pagination.getByRole('button', { name: 'Go', exact: true }).click();
    await expect(pagination.getByRole('status')).toHaveText('Page 1 of 92');
    await pageInput.fill('92');
    await pageInput.press('Enter');
    await expect(pagination.getByRole('status')).toHaveText('Page 92 of 92');
    await expect(results.locator(':scope > li')).toHaveCount(12);
    await expectFocusedResultsVisible(page, results);
    await expect(workspace.getByRole('status').first()).toHaveText('Showing 1821–1832 of 1832 matching relationships · similarity model 4');
    await expect(pagination.getByRole('button', { name: 'Next', exact: true })).toHaveAttribute('aria-disabled', 'true');

    await workspace.getByRole('combobox', { name: 'Relationship type' }).selectOption('technology');
    await expect(results.locator(':scope > li')).toHaveCount(10);
    await expect(workspace.getByRole('status').first()).toHaveText('Showing 1–10 of 10 matching relationships · similarity model 4');
    const cluster = results.locator(':scope > li').first();
    await expect(cluster.getByRole('link')).toHaveCount(60);
    await expect(cluster.getByRole('link', { name: 'target-59.example', exact: true })).toBeVisible();

    await workspace.getByRole('combobox', { name: 'Relationship type' }).selectOption('similarity');
    await page.getByRole('region', { name: 'Retained evidence gallery', exact: true }).getByRole('searchbox', { name: 'Search retained metadata' }).fill('target-59.example');
    await expect(workspace.getByRole('status').first()).toHaveText('Showing 1–20 of 59 matching relationships · similarity model 4');
    await pagination.getByRole('spinbutton', { name: 'Website relationship page' }).fill('3');
    await pagination.getByRole('spinbutton', { name: 'Website relationship page' }).press('Enter');
    await expect(results.locator(':scope > li')).toHaveCount(19);
    await expect(results.getByRole('link', { name: 'target-58.example', exact: true })).toBeVisible();
    await expectFocusedResultsVisible(page, results);
    await page.getByRole('region', { name: 'Retained evidence gallery', exact: true }).getByRole('searchbox', { name: 'Search retained metadata' }).fill('asset-29.example');
    await expect(workspace.getByRole('status').first()).toHaveText('Showing 1–20 of 1770 matching relationships · similarity model 4');
    await expect(page).toHaveURL('/monitor?view=relationships');
    expect(await readBrowserLocalCollection(page, 'website_snapshots')).toEqual(retained);
  } finally { await probe.evaluate((value) => value.finish()).catch(() => undefined); await probe.dispose(); }
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 320, height: 700 }]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`saved website relationship pages remain usable at ${viewport.width} in ${theme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await useTheme(page, theme);
      await page.goto('/monitor?view=relationships');
      await migrateLegacyBrowserData(page, {
        'whoisleuth-website-snapshots-v1': currentBrowserLocalDocument('website_snapshots', { snapshots: Array.from({ length: 8 }, (_, index) => savedProfile(index)) }),
      });
      const workspace = page.getByRole('region', { name: 'Cross-domain website pivots' });
      const results = workspace.getByRole('list', { name: 'Saved website relationship results' });
      const pagination = workspace.getByRole('navigation', { name: 'Website relationship pages' });
      await expect(results.locator(':scope > li')).toHaveCount(20);
      await expect(workspace.getByRole('status').first()).toHaveText('Showing 1–20 of 90 matching relationships · similarity model 4');
      await pagination.getByRole('button', { name: 'Next', exact: true }).focus();
      await pagination.getByRole('button', { name: 'Next', exact: true }).press('Enter');
      await expect(pagination.getByRole('status')).toHaveText('Page 2 of 5');
      await expectFocusedResultsVisible(page, results);
      await expectNoHorizontalOverflow(page);
      const counters = results.locator('.cluster-head > strong > small');
      await expect(counters).toHaveCount(20);
      const counterGeometry = await counters.evaluateAll((labels) => labels.map((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        const title = label.parentElement?.previousElementSibling?.getBoundingClientRect();
        const counter = label.getBoundingClientRect();
        return { lines: range.getClientRects().length, separate: Boolean(title && title.right <= counter.left) };
      }));
      expect(counterGeometry).toEqual(Array.from({ length: 20 }, () => ({ lines: 1, separate: true })));
      if (captureVisualEvidenceEnabled()) { await test.info().attach(`website-relationships-${viewport.width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
      await pagination.getByRole('spinbutton', { name: 'Website relationship page' }).fill('5');
      await pagination.getByRole('spinbutton', { name: 'Website relationship page' }).press('Enter');
      await expect(pagination.getByRole('status')).toHaveText('Page 5 of 5');
      await expect(results.locator(':scope > li')).toHaveCount(10);
      await expectFocusedResultsVisible(page, results);
      await pagination.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await test.info().attach(`website-pagination-${viewport.width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
    });
  }
}
