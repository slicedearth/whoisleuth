import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { normalizeBrandProfile } from '../packages/workspace/brand-profile-model.mts';
import { currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, expectOptionTextFits, migrateLegacyBrowserData, openBrandProfileList, readBrowserLocalCollection, runBulkScan, selectBulkResultView, useTheme } from './helpers';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { createWorkspace, openArchive, switchWorkspace } from './browser-workspace-fixtures';
import { caseNumber } from '../packages/cases/case-workflow-metadata.mts';

const viewports = [
  { width: 320, height: 700 }, { width: 390, height: 844 },
  { width: 1024, height: 768 }, { width: 1280, height: 720 },
  { width: 1920, height: 1080 }, { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
] as const;

test('desktop rail keeps labelled destinations across workspaces and restores full mobile navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1520, height: 880 });
  await page.goto('/dashboard');
  const sidebar = page.locator('#console-navigation');
  const rail = page.getByRole('button', { name: 'Collapse navigation' });
  const initial = await sidebar.evaluate(node => node.clientWidth);
  await rail.press('Enter');
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeFocused();
  expect(await sidebar.evaluate(node => node.clientWidth)).toBeLessThan(initial / 2);
  for (const [name, family] of [['Lookup', 'investigation'], ['Discover', 'triage'], ['Brands', 'management']] as const) {
    const link = sidebar.getByRole('link', { name, exact: true });
    await link.press('Enter');
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#main-content')).toHaveAttribute('data-workspace', family);
    await expectNoHorizontalOverflow(page);
  }
  await sidebar.getByRole('button', { name: /^Colour theme/ }).click();
  const appearance = sidebar.getByRole('dialog', { name: 'Appearance' });
  await expect(appearance).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(appearance).toBeHidden();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole('button', { name: /^(?:Open navigation|More destinations)$/u }).click();
  await expect(sidebar.getByRole('link', { name: 'Brands', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main destinations' }).getByRole('link', { name: 'Cases' })).toBeVisible();
  await expect(page.locator('.rail-toggle')).toBeHidden();
  await expectNoHorizontalOverflow(page);
});

test('public and console footers keep one layout and complete accessible links', async ({ page, browserName }, testInfo) => {
  for (const theme of ['light', 'dark'] as const) {
    const publicLayouts = new Map<number, number[]>();
    for (const path of ['/', '/resources', '/dashboard', '/lookup']) {
      await page.goto(path);
      if (path === '/') await useTheme(page, theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const footer = page.locator('.site-footer');
      const links = footer.getByRole('navigation', { name: 'Footer', exact: true });
      for (const [label, href] of [['Privacy', '/privacy'], ['Terms', '/terms'], ['Request policy', '/request-policy'], ['Contact', '/contact']] as const) {
        const link = links.getByRole('link', { name: new RegExp(`^${label}(?: \\(|$)`, 'u') });
        await expect(link).toHaveAttribute('href', href);
        await expect(link).toBeVisible();
        if (path === '/dashboard' || path === '/lookup') {
          await expect(link).toHaveAttribute('target', '_blank');
          await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        } else await expect(link).not.toHaveAttribute('target');
      }
      await expect(links.getByRole('link', { name: 'Source and licence (opens in a new tab)', exact: true })).toHaveAttribute('target', '_blank');
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 360, 390, 430, 768, 901, 1024, 1440, 1920]) {
        await test.step(`${path} at ${width}px in ${theme} mode`, async () => {
          await page.setViewportSize({ width, height: 900 });
          await expectNoHorizontalOverflow(page);
          const layout = await footer.evaluate(element => {
            const box = element.getBoundingClientRect();
            const metadata = element.querySelector('p')!.getBoundingClientRect();
            const author = element.querySelector('p a')!.getBoundingClientRect();
            const navigation = element.querySelector('nav')!.getBoundingClientRect();
            const linkBoxes = Array.from(element.querySelectorAll('nav > a'), link => link.getBoundingClientRect());
            return {
              linkTops: linkBoxes.map(bounds => bounds.top),
              metadataBottom: metadata.bottom,
              navigationTop: navigation.top,
              positions: [box.height, metadata.height, author.left - box.left, author.top - box.top,
                ...linkBoxes.flatMap(bounds => [bounds.left - box.left, bounds.top - box.top])],
            };
          });
          expect(layout.navigationTop).toBeGreaterThan(layout.metadataBottom);
          if (width >= 360) expect(Math.max(...layout.linkTops) - Math.min(...layout.linkTops)).toBeLessThan(1);
          const publicLayout = publicLayouts.get(width);
          if (publicLayout) {
            expect(layout.positions).toHaveLength(publicLayout.length);
            layout.positions.forEach((position, index) => expect(position).toBeCloseTo(publicLayout[index]!, 0));
          } else publicLayouts.set(width, layout.positions);
          if (captureVisualEvidenceEnabled() && [320, 390, 768, 1440].includes(width)) {
            await footer.screenshot({ path: testInfo.outputPath(`footer-${path.slice(1) || 'home'}-${width}-${theme}.png`) });
          }
        });
      }
    }
  }
  const links = page.getByRole('navigation', { name: 'Footer', exact: true });
  await links.getByRole('link', { name: /^Privacy/u }).focus();
  // WebKit on macOS includes links in the tab order when Option is held.
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(links.getByRole('link', { name: /^Terms/u })).toBeFocused();
  expect((await new AxeBuilder({ page }).include('.site-footer').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
});

test('optional Case covers and workspace markers stay temporary and retain exact identities and review clocks', async ({ page }, testInfo) => {
  const record = createCase({ domain: 'cover.example' }, '2026-09-01T00:00:00.000Z');
  record.updatedAt = '2026-09-20T00:00:00.000Z';
  record.decisions = [{ id: 'cover-review', summary: 'More evidence is needed', rationale: 'Separate evidence remains incomplete',
    confidence: 'low', confidenceBasis: 'Recorded scope', evidencePinIds: [], createdAt: '2026-09-05T00:00:00.000Z' }];
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [record] }) }, { clearStorage: true, destination: '/cases' });
  const retained = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const covers = page.getByRole('checkbox', { name: 'Preview Case covers', exact: true });
  await expect(covers).not.toBeChecked();
  const header = page.locator(`#case-head-${record.id}`);
  const href = await header.getAttribute('href');
  const before = await page.evaluate(() => ({ local: Object.entries(localStorage).sort(), session: Object.entries(sessionStorage).sort() }));
  await covers.focus(); await covers.press('Space');
  const cover = page.locator('.case.cover');
  await expect(cover).toContainText(caseNumber(record.id));
  await expect(cover.locator('.cover-context time')).toHaveAttribute('datetime', '2026-09-05T00:00:00.000Z');
  await expect(cover.locator('time.updated')).toHaveAttribute('datetime', '2026-09-20T00:00:00.000Z');
  await expect(header).toHaveAttribute('href', href!);
  const workspace = page.getByRole('button', { name: /^Workspace: /u });
  const storage = page.locator('#workspace-panel');
  await expect(storage).toHaveJSProperty('open', false);
  const marker = storage.getByRole('radio', { name: 'violet' });
  await workspace.press('Enter');
  await expect(storage.getByRole('radio', { name: 'none' })).toBeChecked();
  await marker.check();
  await page.keyboard.press('Escape');
  await expect(workspace).toBeFocused();
  await expect(workspace.locator('.tab-marker.violet')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(workspace.locator('.tab-marker.violet')).toBeVisible();
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(retained);
  expect(await page.evaluate(() => ({ local: Object.entries(localStorage).sort(), session: Object.entries(sessionStorage).sort() }))).toEqual(before);
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 }); await useTheme(page, theme);
    await covers.scrollIntoViewIfNeeded(); await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.case-list').include('.console-context').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) {
      await page.screenshot({ path: testInfo.outputPath(`optional-covers-${width}-${theme}.png`) });
      await workspace.screenshot({ path: testInfo.outputPath(`optional-marker-${width}-${theme}.png`) });
    }
  }
  await page.reload();
  await expect(covers).not.toBeChecked();
  await workspace.click();
  await expect(storage.getByRole('radio', { name: 'none' })).toBeChecked();
  await page.keyboard.press('Escape');
  await page.goto('/dashboard#workspaces');
  const created = await createWorkspace(page, 'Temporary marker check');
  await switchWorkspace(page, created.name);
  await workspace.click();
  await expect(storage.getByRole('radio', { name: 'none' })).toBeChecked();
  await page.keyboard.press('Escape');
  const archive = await openArchive(page, true);
  await expect(archive.locator('.workspace-scope').getByRole('combobox')).toHaveCount(0);
});

test('Monitor tabs keep names and counts together as they scroll without changing the selected view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/monitor');
  const inbox = page.getByRole('tab', { name: /^Inbox/u });
  await expect(inbox.locator('.tab-count')).toHaveText('0');
  const nameBox = await inbox.locator('.tab-label').boundingBox();
  const countBox = await inbox.locator('.tab-count').boundingBox();
  expect(Math.abs(nameBox!.y + nameBox!.height / 2 - countBox!.y - countBox!.height / 2)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 320, height: 700 });
  for (const direction of ['ltr', 'rtl']) {
    await page.goto('/monitor?view=timeline');
    const tabs = page.getByRole('tablist', { name: 'Monitor views', exact: true });
    await expect(tabs.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.getByRole('tab')).toHaveCount(4);
    // Counts appear as the corresponding collections are read. Visit each
    // deferred view before measuring a completely populated tab strip.
    for (const view of ['certificates', 'rules', 'timeline']) {
      const button = tabs.locator(`#tab-${view}`);
      await button.click();
      await expect(page).toHaveURL(url => url.searchParams.get('view') === view);
      await expect(button.locator('.tab-count')).toHaveText(/^\d+$/u);
    }
    await expect(tabs.locator('.tab-count')).toHaveCount(4);
    await tabs.evaluate((element, dir) => { element.setAttribute('dir', dir); }, direction);
    const before = page.url();
    await tabs.getByRole('tab').last().locator('.tab-label').evaluate(element => { element.textContent = 'A substantially longer translated navigation label'; });
    await expect.poll(() => tabs.evaluate(list => {
      const buttons = [...list.querySelectorAll('[role="tab"]')];
      return buttons.length === 4 && list.scrollWidth > list.clientWidth
        && new Set(buttons.map(button => button.getBoundingClientRect().top)).size === 1
        && buttons.every(button => {
          const box = button.getBoundingClientRect();
          const parts = [...button.querySelectorAll('.tab-label, .tab-count')];
          if (parts.length !== 2) return false;
          const label = parts[0]!.getBoundingClientRect(), count = parts[1]!.getBoundingClientRect();
          const gap = Math.max(count.left - label.right, label.left - count.right);
          return box.width <= list.clientWidth + 1 && gap >= 3 && gap <= 10
            && parts.every(part => part.getBoundingClientRect().left >= box.left && part.getBoundingClientRect().right <= box.right
              && part.scrollWidth <= part.clientWidth + 1);
        });
    })).toBe(true);
    expect(page.url()).toBe(before);
    await expect(tabs.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    // The strip marks only the side on which more views are out of sight.
    const [firstSide, lastSide] = direction === 'ltr' ? ['left', 'right'] : ['right', 'left'];
    await expect(tabs).toHaveAttribute(`data-more-${lastSide}`, '');
    await expect(tabs).not.toHaveAttribute(`data-more-${firstSide}`);
    await tabs.getByRole('tab').first().focus();
    await page.keyboard.press('End');
    const last = tabs.getByRole('tab').last();
    await expect(last).toBeFocused();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(tabs).toHaveAttribute(`data-more-${firstSide}`, '');
    await expect(tabs).not.toHaveAttribute(`data-more-${lastSide}`);
    await expectNoHorizontalOverflow(page);
    // Selection updates optimistically; reload only after navigation commits.
    await expect(page).toHaveURL(url => url.pathname === '/monitor' && url.searchParams.get('view') === 'rules');
    await page.reload();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await expect(last).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    expect(await tabs.getByRole('tab').evaluateAll(buttons => new Set(buttons.map(button => button.getBoundingClientRect().top)).size)).toBe(1);
    await page.setViewportSize({ width: 320, height: 700 });
  }
});

test('narrow rule choices keep the full meaning next to the field', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/monitor?view=rules');
  const field = page.getByRole('combobox', { name: 'Field', exact: true });
  for (const width of [640, 1024, 1440, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await expectOptionTextFits(field, 'all');
    await expectNoHorizontalOverflow(page);
  }
  await field.selectOption('hasExternalPasswordForm');
  await expect(field).toHaveAccessibleDescription('Password form declares external destination');
  const description = page.getByText('Password form declares external destination', { exact: true });
  await expect(description).toBeVisible();
  expect((await description.boundingBox())!.y).toBeGreaterThanOrEqual(await field.evaluate(node => node.getBoundingClientRect().bottom));
  await field.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('combobox', { name: 'Comparison', exact: true })).toBeFocused();
  await expectNoHorizontalOverflow(page);
});

test('an empty Tools destination creates a profile and returns focus to its saved record', async ({ page }) => {
  await migrateLegacyBrowserData(page, {}, { clearStorage: true, destination: '/brands?view=tools' });
  await expect(page.getByRole('tab', { name: 'Tools', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  const name = page.getByLabel('Brand name', { exact: true });
  await expect(name).toBeFocused();
  await name.fill('Navigation profile');
  await page.getByLabel('Official domains', { exact: true }).fill('official.example');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Edit Navigation profile/u })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Domain controls', exact: true })).toBeEnabled();
  await expect(page.getByRole('tab', { name: 'Tools', exact: true })).toHaveAttribute('aria-selected', 'true');
});

for (const theme of ['light', 'dark'] as const) {
  test(`Brand and review navigation preserve accessible active controls across viewports in ${theme}`, async ({ page }, testInfo) => {
    test.slow();
    const profile = normalizeBrandProfile({ id: 'navigation-profile', name: 'Example organisation with a longer profile name', officialDomains: ['official.example'] }, { nowIso: '2026-09-01T00:00:00.000Z' });
    expect(profile).not.toBeNull();
    await migrateLegacyBrowserData(page, {
      'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile!]),
      'whois-rdap-active-brand-profile-v1': profile!.id,
    }, { clearStorage: true, destination: '/brands' });
    await useTheme(page, theme);
    const requests: string[] = [];
    await page.route('**/api/lookup**', async route => { requests.push(route.request().url()); await route.abort(); });
    await page.goto('/brands?workbench=attestations');
    const tools = page.getByRole('tab', { name: 'Tools', exact: true });
    await expect(tools).toHaveAttribute('aria-selected', 'true');
    const controls = page.getByRole('region', { name: 'Reviewed account controls', exact: true });
    await expect(controls).toBeVisible();
    await expect(page.locator('#brand-profiles-summary').locator('..')).not.toHaveAttribute('open', '');
    await tools.focus();
    await tools.press('Home');
    const overview = page.getByRole('tab', { name: 'Overview', exact: true });
    await expect(overview).toBeFocused();
    await expect(overview).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('region', { name: 'Allowlist', exact: true })).toBeVisible();
    await overview.press('End');
    await expect(tools).toBeFocused();
    await expect(controls).toBeVisible();
    // Exercise the state transition once; resizing the same populated view
    // tests layout without repeating domain operations or route preparation.
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expectNoHorizontalOverflow(page);
      for (const tab of await page.getByRole('tablist', { name: 'Brands views', exact: true }).getByRole('tab').all()) {
        const box = await tab.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      }
      for (const control of await page.locator('.top-actions > button, .top-actions > label, .workbench-launcher button').all()) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`brands-tools-${theme}-${viewport.width}.png`), fullPage: false }); }
    }
    await openBrandProfileList(page);
    const onlyProfile = page.locator('.brand-profiles .profile.active');
    await expect(onlyProfile.getByRole('heading', { name: profile!.name, exact: true })).toBeVisible();
    await expect(onlyProfile.getByRole('radio', { name: `Set ${profile!.name} active` })).toBeChecked();
    await page.goto('/monitor?view=watchlists');
    const tabs = page.getByRole('tablist', { name: 'Monitor views', exact: true });
    const watchlists = tabs.getByRole('tab', { name: /^Watchlists/u });
    const empty = page.locator('.empty-state').filter({ has: page.getByRole('heading', { name: 'No watchlists saved' }) });
    await expect(empty).toBeVisible();
    await expect(empty.getByRole('link', { name: 'Open Bulk' })).toBeInViewport();
    await expect(empty.getByLabel('Import JSON')).toBeEnabled();
    await watchlists.focus();
    await watchlists.press('End');
    const selected = tabs.getByRole('tab', { name: /^Custom rules/u });
    await expect(selected).toBeFocused();
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expect(selected).toHaveAttribute('aria-selected', 'true');
      await expect(selected).toBeInViewport({ ratio: 1 });
      await expectNoHorizontalOverflow(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`monitor-${theme}-${viewport.width}.png`) }); }
      if (viewport.width < 500) {
        const toggle = page.getByRole('button', { name: /^(?:Open navigation|More destinations)$/u });
        await toggle.click();
        const navigation = page.getByRole('navigation', { name: 'Console', exact: true });
        await expect(navigation).toBeInViewport();
        const geometry = await navigation.evaluate(element => ({
          top: element.getBoundingClientRect().top,
          headerBottom: document.querySelector('.shell > header')?.getBoundingClientRect().bottom ?? null,
        }));
        expect(geometry.headerBottom).not.toBeNull();
        expect(geometry.top).toBeGreaterThanOrEqual(geometry.headerBottom!);
        await page.keyboard.press('Escape');
        await expect(toggle).toBeFocused();
      }
    }
    expect(requests).toEqual([]);
  });
}

test('Bulk keeps collection and result controls readable with a header-aware view switcher', async ({ page }, testInfo) => {
  test.slow();
  const targets = Array.from({ length: 24 }, (_, index) => `target-${index}.example`);
  await page.route('**/api/lookup**', async route => {
    const domain = new URL(route.request().url()).searchParams.get('q');
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.goto('/bulk');
  await runBulkScan(page, targets);
  await selectBulkResultView(page, 'List');
  // Reopen the collapsed inputs so the form and the results are checked together.
  await page.getByRole('button', { name: 'Edit inputs', exact: true }).click();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expect(page.getByRole('heading', { name: 'Results', exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (viewport.width <= 700) {
        const risk = page.locator('.results-table tbody tr').first().locator('td[data-label="Risk"]');
        await expect(risk.locator('.bulk-risk > small.sr-only')).toContainText('comparable cohort');
        const qualification = page.locator('.model-context');
        await expect(qualification).toBeVisible();
        await expect(page.locator('.bulk-risk > small:not(.sr-only)')).toHaveCount(0);
        await expect(qualification).toContainText('comparable cohort');
        const geometry = await qualification.evaluate(element => {
          const cell = element.getBoundingClientRect();
          const range = document.createRange(); range.selectNodeContents(element);
          return { left: cell.left, right: cell.right,
            text: [...range.getClientRects()].map(rect => ({ left: rect.left, right: rect.right, width: rect.width })) };
        });
        expect(geometry.text.length).toBeGreaterThan(0);
        for (const rect of geometry.text) {
          expect(rect.width).toBeGreaterThan(0);
          expect(rect.left).toBeGreaterThanOrEqual(geometry.left - 1);
          expect(rect.right).toBeLessThanOrEqual(Math.min(geometry.right, viewport.width) + 1);
        }
        // A closed row on a phone is a row of facts. Its controls belong to its open details.
        const details = page.getByRole('button', { name: new RegExp(`^(?:Show|Hide) details for ${targets[0]}$`, 'u') });
        if (await details.getAttribute('aria-expanded') === 'false') await details.click();
        await expect(details).toHaveAttribute('aria-expanded', 'true');
        await expect(risk.getByLabel(`Risk factors for ${targets[0]}:`)).toBeVisible();
      }
      for (const field of [page.locator('#domains'), page.getByRole('group', { name: 'Scan mode' }), page.getByRole('group', { name: 'Request pacing' })]) {
        const box = await field.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`bulk-form-${theme}-${viewport.width}.png`) }); }
      const nav = page.getByRole('group', { name: 'Bulk result view', exact: true });
      await nav.getByRole('button', { name: 'List', exact: true }).focus();
      const scroll = await nav.evaluate(element => ({
        delta: Math.max(0, element.getBoundingClientRect().top - 54 + 100),
        available: document.documentElement.scrollHeight - window.innerHeight - window.scrollY,
      }));
      await page.mouse.move(viewport.width - 30, viewport.height - 60);
      if (scroll.available >= scroll.delta) {
        await page.mouse.wheel(0, scroll.delta);
        await expect.poll(() => nav.evaluate(element => {
          const header = document.querySelector('.shell > header')!.getBoundingClientRect().bottom;
          const bar = element.closest('.result-bar')!.getBoundingClientRect();
          const box = element.getBoundingClientRect();
          return bar.top >= header - 1 && bar.top <= header + 9 && box.top >= bar.top && box.bottom <= bar.bottom + 1;
        })).toBe(true);
      } else {
        expect(viewport.height).toBeGreaterThan(1080);
        await expect(nav).toBeInViewport({ ratio: 1 });
      }
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`bulk-results-${theme}-${viewport.width}.png`) }); }
    }
    await page.setViewportSize({ width: 3840, height: 2160 });
    await page.evaluate(() => scrollTo(0, 0));
    const main = page.locator('.shell > main');
    const comfortableWidth = (await main.boundingBox())!.width;
    await page.getByRole('button', { name: /^Colour theme,/u }).click();
    await page.getByLabel('Reading density').selectOption('compact');
    await page.getByLabel('Reading density').press('Escape');
    const compactWidth = (await main.boundingBox())!.width;
    expect(compactWidth).toBeGreaterThan(comfortableWidth);
    const layout = await main.evaluate(element => ({
      right: element.getBoundingClientRect().right,
      tableWidth: element.querySelector('.results-table')?.getBoundingClientRect().width ?? 0,
      width: element.clientWidth,
    }));
    expect(layout.right).toBeLessThanOrEqual(3840);
    expect(layout.tableWidth).toBeGreaterThan(comfortableWidth - 120);
    await expect(page.locator('.results-table tbody tr')).toHaveCount(targets.length);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`bulk-compact-${theme}-3840.png`) }); }
    await page.getByRole('button', { name: /^Colour theme,/u }).click();
    await page.getByLabel('Reading density').selectOption('comfortable');
    await page.getByLabel('Reading density').press('Escape');
  }
});
