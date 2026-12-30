import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { readFile } from 'node:fs/promises';
import type { Page, Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { CLI_COMMANDS, RUNNABLE_INVESTIGATION_PLAN_RECIPES } from '../cli/command-reference.mts';
import { PUBLIC_COVERAGE_SUMMARY } from '../frontend/src/lib/generated/public-coverage-summary.ts';
import { PUBLIC_METHODOLOGY } from '../frontend/src/lib/generated/public-methodology.ts';
import { PUBLIC_EXAMPLES_INDEX } from '../frontend/src/lib/generated/public-examples-index.ts';
import { expect, test } from './native-tab-fixtures';
import { expectNoHorizontalOverflow, openNativeLinkInNewTab, useTheme } from './helpers';
import { productionChunkPath } from './production-build';
import { atNativeClose } from './dialog-focus';

function collectInvestigationRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request: Request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith('/api/')) return;
    if (url.pathname === '/api/session' || url.pathname === '/api/capabilities') return;
    requests.push(`${request.method()} ${url.pathname}`);
  });
  return requests;
}

async function visitPublicPage(page: Page, path: string) {
  // Prerendered content can be ready before the public shell checks its session.
  // Let that request settle before replacing the document with another visit.
  const [session] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/session'),
    page.goto(path),
  ]);
  await session.finished();
}

test('CLI workflow recipes and review confirmation remain reachable without empty planning groups', async ({ page }, testInfo) => {
  await page.goto('/cli/commands');
  const workflows = page.locator('[aria-labelledby="runnable-recipes-title"]');
  await expect(workflows.locator('li > code')).toHaveText([...RUNNABLE_INVESTIGATION_PLAN_RECIPES]);
  await expect(workflows).toContainText('certificate-anomaly');
  await expect(workflows).toContainText('evidence-handoff');
  await expect(page.getByRole('heading', { name: 'Planning templates', exact: true })).toHaveCount(0);
  await page.goto('/cli/commands#command-workflow-run');
  const command = page.locator('.command-workspace');
  await expect(command.getByRole('heading', { name: 'workflow-run', exact: true })).toBeVisible();
  await expect(command).toContainText('--confirm-review');
  await expect(command).toContainText('Checkpoints do not grant later approvals.');
  await expect(command).toContainText('--interactive');
  await expect(command).toContainText('New runs connect compatible earlier outputs');
  await expect(command).toContainText('It grants neither network approval nor human-review confirmation.');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await command.screenshot({ path: testInfo.outputPath(`workflow-review-${theme}-${width}.png`) }); }
    }
  }
});

test('offline Case file guidance is reachable from tasks and direct command links', async ({ page }, testInfo) => {
  const investigationRequests = collectInvestigationRequests(page);
  await visitPublicPage(page, '/cli#tasks');
  await expect(page.locator('#tasks a[href$="docs/cli.md#local-case-files"]')).toHaveCount(1);
  await visitPublicPage(page, '/cli/commands#command-case');
  const command = page.locator('article[data-command-detail="case"]');
  await expect(command.getByRole('heading', { name: 'case', exact: true })).toBeVisible();
  await expect(command).toContainText('Mutations require --output');
  await command.locator('summary').filter({ hasText: /^Interpretation and limits$/u }).click();
  await expect(command.getByRole('region', { name: 'Operational boundary' })).toBeVisible();
  await expect(command).toContainText('Not reproduced requires an existing saved question');
  await expect(command).toContainText('without pruning');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalOverflow(page);
      if (width === 320 || width === 1280) {
        const skip = page.getByRole('link', { name: 'Skip to main content', exact: true });
        await expect(skip).not.toBeFocused();
        expect(await skip.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
        if (captureVisualEvidenceEnabled()) { await command.screenshot({ path: testInfo.outputPath(`case-files-${theme}-${width}.png`) }); }
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`case-files-viewport-${theme}-${width}.png`) }); }
      }
    }
  }
  expect(investigationRequests).toEqual([]);
});

test('keeps desktop and narrow public navigation complete and request-free', async ({ page }) => {
  const investigationRequests = collectInvestigationRequests(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await visitPublicPage(page, '/');

  const navigation = page.getByRole('navigation', { name: 'Public navigation' });
  await expect(page.getByRole('link', { name: 'WHOISleuth overview' })).toHaveAttribute('href', '/');
  await expect(navigation.getByRole('link', { name: 'Demo' })).toHaveAttribute('href', '/demo');
  await expect(navigation.locator('a[href="/cli"]')).toHaveCount(1);
  await expect(navigation.getByRole('link', { name: 'Resources' })).toHaveAttribute('href', '/resources');
  await expect(navigation.getByText('More', { exact: true })).toHaveCount(0);

  await visitPublicPage(page, '/resources');
  let documentation = page.getByRole('navigation', { name: 'Documentation' });
  for (const [label, href] of [['Resources', '/resources'], ['CLI', '/cli'], ['Methodology', '/methodology'], ['Coverage', '/coverage'], ['Examples', '/examples']] as const) {
    await expect(documentation.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', href);
  }
  const productReferences = page.getByRole('navigation', { name: 'Product references' });
  await expect(productReferences.getByRole('heading')).toHaveText(['Start', 'Learn', 'Reference']);
  const inPage = await productReferences.locator('a[href^="#"]').evaluateAll(links => links.map(link => link.getAttribute('href')!));
  expect(inPage).toContain('#topics');
  for (const fragment of inPage) await expect(page.locator(fragment)).toHaveCount(1);
  for (const href of ['/cli', '/cli/commands', '/methodology', '/coverage', '/examples']) {
    await expect(productReferences.locator(`a[href="${href}"]`)).toHaveCount(1);
  }

  for (const [path, heading] of [
    ['/cli', 'WHOISleuth CLI'],
    ['/methodology', 'Evidence methodology'],
    ['/coverage', 'Capability and registry coverage'],
    ['/examples', 'Prepare inputs and understand the output'],
  ] as const) {
    await visitPublicPage(page, path);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    documentation = page.getByRole('navigation', { name: 'Documentation' });
    await expect(documentation.getByRole('link', { name: path === '/cli' ? 'CLI' : path === '/methodology' ? 'Methodology' : path === '/coverage' ? 'Coverage' : 'Examples', exact: true })).toHaveAttribute('aria-current', 'page');
    if (path !== '/cli') {
      await expect(navigation.getByRole('link', { name: 'Resources' })).toHaveAttribute('aria-current', 'location');
    }
    await expectNoHorizontalOverflow(page);
  }

  await page.setViewportSize({ width: 1280, height: 820 });
  await visitPublicPage(page, '/cli');
  await expect(page.locator('.reference-tree')).toBeVisible();
  await expect(page.locator('.page-sections')).toBeVisible();
  const outline = page.locator('.page-sections .outline-rail');
  await expect(outline.getByRole('link', { name: 'Command reference' })).toHaveAttribute('href', '#commands');
  await page.setViewportSize({ width: 980, height: 820 });
  const toggle = page.locator('.page-sections summary');
  await toggle.press('Enter');
  await expect(page.locator('.page-sections details')).toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(page.locator('.page-sections details')).not.toHaveAttribute('open');
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.locator('.public-section-navigation')).toHaveCount(0);
  expect((await page.locator('.reference-document').boundingBox())?.width ?? 0).toBeGreaterThan(800);
  await page.getByRole('navigation', { name: 'CLI chapters' }).getByRole('link', { name: 'Help' }).click();
  const configuration = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^Configuration profiles$/u }) });
  const handoffs = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^Browser and evidence handoffs$/u }) });
  await expect(configuration).not.toHaveAttribute('open');
  await expect(handoffs).not.toHaveAttribute('open');
  await configuration.locator('summary').click();
  await expect(configuration).toHaveAttribute('open');
  await expect(configuration.getByRole('list')).toBeVisible();
  await expect(handoffs).not.toHaveAttribute('open');

  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('.reference-tree')).toBeHidden();
  await expect(page.locator('.reference-browser')).toBeVisible();
  await page.getByRole('button', { name: 'Browse documentation' }).click();
  await expect(page.getByRole('dialog', { name: 'Documentation', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  expect((await page.locator('.reference-document').boundingBox())?.width ?? 0).toBeGreaterThan(880);
  await expectNoHorizontalOverflow(page);

  const footer = page.getByRole('navigation', { name: 'Footer' });
  for (const label of ['Privacy', 'Terms', 'Request policy', 'Contact', 'Source and licence']) {
    await expect(footer.getByRole('link', { name: label })).toBeVisible();
  }
  for (const label of ['Overview', 'Demo', 'CLI', 'Resources', 'Methodology', 'Coverage', 'Examples']) {
    await expect(footer.getByRole('link', { name: label, exact: true })).toHaveCount(0);
  }

  await page.setViewportSize({ width: 320, height: 700 });
  await visitPublicPage(page, '/cli');
  const siteMenu = page.locator('.site-menu');
  await siteMenu.locator('summary').click();
  const mobileNavigation = siteMenu.getByRole('navigation', { name: 'Public navigation' });
  for (const [label, href] of [['Demo', '/demo'], ['Resources', '/resources'], ['CLI', '/cli']] as const) {
    await expect(mobileNavigation.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', href);
  }
  await expect(mobileNavigation.getByRole('link', { name: 'Overview', exact: true })).toHaveCount(0);
  await siteMenu.locator('summary').click();
  await page.getByRole('button', { name: 'Browse documentation', exact: true }).click();
  documentation = page.getByRole('navigation', { name: 'Documentation' });
  await expect(documentation.getByRole('link', { name: 'Methodology', exact: true })).toBeVisible();
  await expect(documentation.getByRole('link', { name: 'CLI', exact: true })).toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);
  expect(investigationRequests).toEqual([]);
});

test('the narrow homepage menu closes on outside clicks without blocking other controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await visitPublicPage(page, '/');
  const menu = page.locator('.site-menu');
  const trigger = menu.locator('summary');
  const navigation = menu.getByRole('navigation', { name: 'Public navigation' });

  await expect(trigger).toHaveAccessibleName('Menu');
  await trigger.press('Enter');
  await expect(navigation).toBeVisible();
  await navigation.click({ position: { x: 4, y: 4 } });
  await expect(navigation).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click({ position: { x: 5, y: 8 } });
  await expect(navigation).toBeHidden();

  await trigger.click();
  await expect(navigation).toBeVisible();
  const theme = page.getByRole('banner').getByRole('button', { name: /^Colour theme,/u });
  await theme.click();
  await expect(navigation).toBeHidden();
  await expect(theme).toHaveAttribute('aria-expanded', 'true');

  await trigger.click();
  await expect(theme).toHaveAttribute('aria-expanded', 'false');
  await navigation.getByRole('link', { name: 'Demo', exact: true }).click();
  await expect(page).toHaveURL('/demo');
  await expect(navigation).toBeHidden();
});

test('long reference labels remain distinct and the mobile navigator works by keyboard', async ({ page }, testInfo) => {
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await page.goto('/resources/reporting-and-takedown-guidance');
    for (const viewport of [
      { width: 1280, height: 720 }, { width: 1024, height: 768 },
      { width: 390, height: 844 }, { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
      const browser = page.locator('.reference-browser');
      const trigger = browser.getByRole('button', { name: 'Browse documentation' });
      if (viewport.width > 1080) {
        await expect(browser).toBeHidden();
        await expect(page.locator('.reference-tree').getByRole('link', { name: 'Reporting and takedown guidance', exact: true })).toHaveAttribute('aria-current', 'page');
      } else {
        await expect(trigger).toBeVisible();
        await expect(trigger).toBeEnabled();
        await trigger.focus();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Documentation', exact: true });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('link', { name: 'Reporting and takedown guidance', exact: true })).toHaveAttribute('aria-current', 'page');
        await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(trigger).toBeFocused();
        await trigger.click();
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect(trigger).toBeFocused();
        const contents = page.getByRole('navigation', { name: 'Reporting and takedown guidance sections' });
        const outline = contents.locator('summary');
        await outline.focus();
        await page.keyboard.press('Enter');
        const destination = contents.locator('details').getByRole('link').first();
        await expect(destination).toBeVisible();
        const href = await destination.getAttribute('href');
        await destination.focus();
        await page.keyboard.press('Enter');
        await expect(destination).toBeHidden();
        expect(href).toMatch(/^#[a-z]/u);
        await expect(page.locator(href!)).toBeFocused();
        await expect(page.locator(href!).getByRole('heading').first()).toBeInViewport({ ratio: 1 });
      }
      await expectNoHorizontalOverflow(page);
      await page.evaluate(() => scrollTo(0, 0));
      if (viewport.width === 320 || viewport.width === 1280) {
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`reference-labels-${viewport.width}-${theme}.png`) }); }
      }
    }
  }
});

async function openDocumentation(page: Page) {
  const trigger = page.getByRole('button', { name: 'Browse documentation', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Documentation', exact: true });
  await expect(trigger).toBeEnabled();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  return { trigger, dialog, close: dialog.getByRole('button', { name: 'Close', exact: true }) };
}

for (const dismissal of ['click', 'Enter', 'Escape'] as const) test(`focus already on the page outline stays there when Documentation closes by ${dismissal}`, { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/resources/reporting-and-takedown-guidance');
  const outline = page.getByRole('navigation', { name: 'Reporting and takedown guidance sections' }).locator('details');
  const summary = outline.locator('summary');
  const { trigger, dialog, close } = await openDocumentation(page);
  await expect(close).toBeFocused();
  const movedOn = await atNativeClose(dialog, summary, 'focus');
  if (dismissal === 'click') await close.click();
  else await page.keyboard.press(dismissal);
  await movedOn();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(summary).toBeFocused();
  // The next key belongs to the outline, not to the button that opened Documentation.
  await page.keyboard.press('Enter');
  await expect(outline.getByRole('link').first()).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('closing Documentation recovers lost focus and respects a reopened menu or a chosen section', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/link-inspector');
  const { trigger, dialog, close } = await openDocumentation(page);
  const lost = await atNativeClose(dialog, trigger, 'blur');
  await close.click();
  await lost();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await openDocumentation(page);
  const reopened = await atNativeClose(dialog, trigger, 'click');
  await close.click();
  await reopened();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.locator(':focus')).toHaveCount(1);

  const section = dialog.getByRole('navigation', { name: /sections$/u }).getByRole('link').last();
  const href = await section.getAttribute('href');
  expect(href).toMatch(/^#[a-z]/u);
  await section.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog).toBeHidden();
  await expect(page.locator(href!)).toBeFocused();
});

test('going back with Documentation open leaves the previous page ready to use', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/examples');
  const title = page.getByRole('heading', { level: 1 });
  const previous = (await title.textContent())!;
  const { dialog } = await openDocumentation(page);
  await dialog.getByRole('link', { name: 'Methodology', exact: true }).press('Enter');
  await expect(page).toHaveURL('/methodology');
  await expect(title).not.toHaveText(previous);
  await openDocumentation(page);
  // The shared page guard also fails this test if the abandoned dialog raises an error.
  await page.goBack();
  await expect(page).toHaveURL('/examples');
  await expect(title).toHaveText(previous);
  await expect(dialog).toBeHidden();
  await openDocumentation(page);
});

test('reference pages expose the first recipe on mobile and constrain wide prose', async ({ page }, testInfo) => {
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await page.setViewportSize({ width: 320, height: 700 });
    await visitPublicPage(page, '/cli');
    // The installation chapter and both reference links remain available.
    const quickTasks = page.getByRole('region', { name: 'Common workflows', exact: true });
    const firstTask = quickTasks.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Inspect a saved file', exact: true }) });
    const title = firstTask.getByRole('heading', { name: 'Inspect a saved file', exact: true });
    const copy = firstTask.getByRole('button', { name: 'Copy Inspect a saved file command', exact: true });
    const sample = firstTask.getByRole('button', { name: /^Earlier JSON\b/u });
    const command = firstTask.locator('code');
    await expect(quickTasks.getByRole('link', { name: 'All commands', exact: true })).toHaveAttribute('href', '/cli/commands');
    await expect(quickTasks.getByRole('link', { name: 'Installation steps' })).toHaveAttribute('href', '#start');
    await expect(command).toBeVisible();
    // Check actual viewport edges: WebKit rounds the command's fractional clip rect.
    await expect.poll(() => page.locator('.first-commands code').first().evaluate(element => {
      const { top, right, bottom, left } = element.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      return {
        scrollY: window.scrollY,
        above: Math.max(0, -top), left: Math.max(0, -left),
        below: Math.max(0, bottom - clientHeight), right: Math.max(0, right - clientWidth),
      };
    }), { message: 'The entire first CLI command fits without scrolling' }).toEqual({ scrollY: 0, above: 0, left: 0, below: 0, right: 0 });
    await firstTask.evaluate(task => task.scrollIntoView({ block: 'center' }));
    await expect(copy).toBeInViewport({ ratio: 1 });
    await expect(sample).toBeInViewport({ ratio: 1 });
    // The task card puts a full-size copy target beside the title on narrow screens.
    const [heading, button] = await Promise.all([title.boundingBox(), copy.boundingBox()]);
    expect(heading).not.toBeNull(); expect(button).not.toBeNull();
    expect(button!.height).toBeGreaterThanOrEqual(44);
    expect(heading!.x + heading!.width).toBeLessThanOrEqual(button!.x);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`first-recipe-${theme}.png`) });
    // The initial recipe was checked without scrolling. Centre the control for
    // the separate keyboard check; nearest-edge scrolling can round below it.
    await copy.evaluate(element => element.scrollIntoView({ block: 'center' }));
    await copy.focus();
    await expect(copy).toBeFocused();
    await expect(copy).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
    if (theme === 'light') {
      const [download] = await Promise.all([page.waitForEvent('download'), sample.click()]);
      expect((await command.textContent())?.split(/\s+/u)).toContain(download.suggestedFilename());
      expect(JSON.parse(await readFile((await download.path())!, 'utf8')).query).toBe('example.test');
    }

    for (const width of [1180, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const boxes = await quickTasks.locator('.copyable-command').evaluateAll(elements => elements.map(element => {
        const { top, bottom } = element.getBoundingClientRect();
        return { top, bottom };
      }));
      expect(boxes).toHaveLength(3);
      const sampleStarts = await quickTasks.locator('.sample-downloads').evaluateAll(groups =>
        groups.map(group => group.querySelector('button,a')!.getBoundingClientRect().top));
      expect(sampleStarts).toHaveLength(3);
      expect(Math.max(...sampleStarts) - Math.min(...sampleStarts)).toBeLessThanOrEqual(1);
      const copyBoxes = await quickTasks.locator('li .copy-control button').evaluateAll(buttons =>
        buttons.map(button => button.getBoundingClientRect().top + button.getBoundingClientRect().height / 2));
      expect(copyBoxes).toHaveLength(3);
      const headings = await quickTasks.locator('li header').evaluateAll(elements =>
        elements.map(element => element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2));
      expect(headings).toHaveLength(3);
      for (const [i, box] of boxes.entries()) {
        expect(copyBoxes[i]!).toBeLessThan(box.top);
        expect(Math.abs(copyBoxes[i]! - headings[i]!)).toBeLessThanOrEqual(1);
      }
      for (const edge of ['top', 'bottom'] as const) {
        const positions = boxes.map(box => box[edge]);
        expect(Math.max(...positions) - Math.min(...positions)).toBeLessThanOrEqual(1);
      }
    }

    for (const width of [1920, 3840]) {
      await page.setViewportSize({ width, height: 1080 });
      await visitPublicPage(page, '/resources/lookalike-domain-checker');
      const paragraph = page.locator('.reference-heading > p:not(.eyebrow)');
      await expect(paragraph).toContainText('Similar spelling is a lead');
      const proseBox = await paragraph.boundingBox();
      expect(proseBox).not.toBeNull();
      expect(proseBox!.width).toBeLessThanOrEqual(800);
      await expectNoHorizontalOverflow(page);
    }
  }
});

test('the command index stays beside the current detail on wide screens, with a filtered keyboard return', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 900 });
  await page.goto('/cli/commands#command-lookup');
  const index = page.getByRole('navigation', { name: 'Filtered commands' });
  const detail = page.locator('[data-command-detail="lookup"]');
  await expect(detail).toBeFocused();
  await expect(index.locator('[aria-current] code')).toHaveText('lookup');
  const left = (await index.boundingBox())!;
  expect(left.x + left.width).toBeLessThanOrEqual((await detail.boundingBox())!.x);
  const search = page.getByRole('searchbox', { name: 'Search commands' });
  await search.fill('workflow-plan');
  await expect(index.getByRole('link')).toHaveCount(1);
  await detail.locator('.back-to-results').click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('workflow-plan');
  await page.locator('article[data-command="workflow-plan"] .command-open').press('Enter');
  await expect(index.locator('[aria-current] code')).toHaveText('workflow-plan');
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(index).toBeHidden();
  await expect(page.locator('[data-command-detail="workflow-plan"]')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('an everyday task finds existing commands and says what they do not do', async ({ page }) => {
  await page.goto('/cli/commands');
  const catalogue = page.getByTestId('public-cli-catalogue'), search = catalogue.getByRole('searchbox', { name: 'Search commands' });
  const found = catalogue.locator('article[data-command]');
  await expect(search).toBeEnabled();
  await search.fill('takedown');
  await expect(found).toHaveCount(3);
  await expect(found.filter({ has: page.locator('code', { hasText: /^registrar-route$/u }) })).toContainText('nothing is sent');
  await search.fill('still live');
  await expect(found).toHaveCount(3);
  await expect(found.filter({ hasText: /·\s*Offline\s*$/u })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 720 });
  await expectNoHorizontalOverflow(page);
  await search.fill('zebra crossing');
  await expect(catalogue).toContainText('No commands match all selected filters.');
});

test('filters and opens the canonical CLI catalogue entirely by keyboard', async ({ page }) => {
  const investigationRequests = collectInvestigationRequests(page);
  await page.goto('/cli/commands');
  const catalogue = page.getByTestId('public-cli-catalogue');
  const search = catalogue.getByRole('searchbox', { name: 'Search commands' });
  await expect(search).toBeEnabled();
  await search.fill('JUnit');
  await expect(catalogue.locator('article[data-command]')).toHaveCount(3);
  await expect(catalogue.locator('article[data-command="monitor-once"]')).toBeVisible();
  await search.fill('');
  await catalogue.getByText('Find a worked example by input or output').click();
  await catalogue.getByLabel('Example input').selectOption('Saved Lookup');
  await catalogue.getByLabel('Example output').selectOption('Comparison report');
  await expect(catalogue.locator('article[data-command]')).toHaveCount(1);
  await expect(catalogue.locator('article[data-command="diff"]')).toBeVisible();
  await catalogue.getByLabel('Example output').selectOption('');
  await catalogue.getByLabel('Example input').selectOption('');
  await search.focus();
  await page.keyboard.type('workflow-plan');
  await expect(search).toBeFocused();
  await expect(catalogue.getByRole('status')).toHaveText(`Showing 1 of ${CLI_COMMANDS.length} commands.`);

  const command = catalogue.locator('article[data-command="workflow-plan"]');
  const open = command.getByRole('link');
  await expect(open).toHaveAttribute('href', '#command-workflow-plan');
  await expect(open).toHaveAccessibleName(/^workflow-plan\b.*View command$/u);
  await expect(open).toContainText('View command');
  await open.focus();
  await page.keyboard.press('Enter');
  const workspace = catalogue.locator('article[data-command-detail="workflow-plan"]');
  await expect(workspace).toBeFocused();
  await expect(workspace.getByRole('link', { name: 'Direct link to workflow-plan command' })).toHaveAttribute('href', '#command-workflow-plan');
  await expect(workspace.locator('.command-detail')).toContainText('Runs locally.');
  await expect(workspace.locator('.command-detail')).toContainText('Schemas');
  await workspace.getByRole('link', { name: /Back to 1 filtered command/u }).click();
  await expect(catalogue.locator('article[data-command="workflow-plan"] .command-open')).toBeFocused();
  await expect(page).toHaveURL(/\?q=workflow-plan#commands$/u);
  await open.click();
  await workspace.getByRole('combobox', { name: 'Jump to command' }).selectOption('lookup');
  const lookup = catalogue.locator('article[data-command-detail="lookup"]');
  await expect(lookup).toBeFocused();
  await expect(lookup).toContainText('Network unless --plan');
  await expect(page).toHaveURL(/\/cli\/commands#command-lookup$/u);
  await catalogue.locator('summary').filter({ hasText: /^Interpretation and limits$/u }).click();
  await expect(catalogue.getByRole('region', { name: 'Operational boundary' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(investigationRequests).toEqual([]);
});

test('keeps legacy CLI filters shareable and distinguishes conditional networking', async ({ page }) => {
  await page.goto('/cli?group=utilities&mode=network&q=doctor&common=1');
  await expect(page).toHaveURL('/cli/commands?group=utilities&mode=network&q=doctor&common=1');
  await expect(page.getByRole('searchbox', { name: 'Search commands' })).toHaveValue('doctor');
  await page.goto('/cli?group=utilities&mode=network&common=1#commands');
  await expect(page).toHaveURL('/cli/commands?group=utilities&mode=network&common=1#commands');
  const catalogue = page.getByTestId('public-cli-catalogue');
  const mode = catalogue.getByRole('combobox', { name: 'Mode' });
  const group = catalogue.getByRole('combobox', { name: 'Group' });
  const doctor = catalogue.locator('article[data-command="doctor"]');
  await expect(group).toHaveValue('utilities');
  await expect(mode).toHaveValue('network');
  await expect(catalogue.getByRole('checkbox', { name: 'Common commands only' })).toBeChecked();
  await expect(doctor).toContainText('Offline unless --network');
  await mode.selectOption('conditional_network');
  await expect(doctor).toBeVisible();
  const status = catalogue.getByRole('status');
  const before = await status.textContent();
  await expect(page).toHaveURL('/cli/commands?group=utilities&mode=conditional_network&common=1#commands');
  await page.reload();
  await expect(status).toHaveText(before ?? '');
  await expect(mode).toHaveValue('conditional_network');
  await expect(doctor).toBeVisible();
  await mode.selectOption('offline');
  await expect(doctor).toHaveCount(0);
  await expect(catalogue.locator('article[data-command="commands"]')).toBeVisible();
});

test('signer trust guidance is reachable by direct command link at supported widths and themes', async ({ page }, testInfo) => {
  const investigationRequests = collectInvestigationRequests(page);
  for (const viewport of [
    { width: 1280, height: 720 }, { width: 1024, height: 768 },
    { width: 390, height: 844 }, { width: 320, height: 700 },
  ]) {
    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize(viewport);
      await useTheme(page, theme);
      await page.goto('/cli/commands?q=verify-signature#command-verify-signature');
      const detail = page.locator('article[data-command-detail="verify-signature"]');
      await expect(detail).toBeVisible();
      await expect(detail).toContainText('--trust-store-file');
      await expect(detail).toContainText('whoisleuth.evidence-signer-trust-report');
      await expect(detail).toBeFocused();
      await detail.locator('summary').filter({ hasText: /^Interpretation and limits$/u }).click();
      await expect(detail.locator('.boundary p')).toBeVisible();
      await expect(detail.locator('.boundary p')).toContainText('unknown, retired, revoked or future-reviewed entries exit 4');
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await testInfo.attach(`signer-trust-${viewport.width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
      await detail.getByRole('link', { name: /Back to 1 filtered command/u }).click();
      await expect(page.locator('article[data-command="verify-signature"] .command-open')).toBeFocused();
    }
  }
  expect(investigationRequests).toEqual([]);
});

test('preserves CLI filter and router state across public Back and Forward navigation', async ({ page }) => {
  await page.goto('/cli/commands');
  const search = page.getByTestId('public-cli-catalogue').getByRole('searchbox', { name: 'Search commands' });
  await search.fill('lookup');
  await expect(page).toHaveURL(/\/cli\/commands\?q=lookup$/u);

  await page.getByRole('navigation', { name: 'Public navigation' })
    .getByRole('link', { name: 'Resources', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'What are you working with?' })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/cli\/commands\?q=lookup$/u);
  await expect(page.getByTestId('public-cli-catalogue')).toBeVisible();
  await expect(search).toHaveValue('lookup');

  await page.goForward();
  await expect(page).toHaveURL('/resources');
  await expect(page.getByRole('heading', { name: 'What are you working with?' })).toBeVisible();
});

test('a full public navigation wins over an overlapping shallow CLI filter update', async ({ page }) => {
  const requests = collectInvestigationRequests(page);
  await page.goto('/cli/commands');
  await expect(page.getByTestId('public-cli-catalogue')).toHaveAttribute('data-client-ready', 'true');
  const resources = page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'Resources', exact: true });
  await expect(resources).toHaveAttribute('href', '/resources');
  // Both native events run in one turn, before either router promise settles.
  await resources.evaluate(link => {
    const search = document.querySelector<HTMLInputElement>('[data-testid="public-cli-catalogue"] input[type="search"]');
    if (!search) throw new Error('The CLI filter is absent.');
    search.value = 'doctor';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    (link as HTMLAnchorElement).click();
  });
  await expect(page).toHaveURL('/resources');
  await expect(page.getByRole('heading', { name: 'What are you working with?' })).toBeVisible();
  await expect(page.getByTestId('public-cli-catalogue')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId('public-cli-catalogue')).toHaveAttribute('data-client-ready', 'true');
  await expect(page.getByRole('searchbox', { name: 'Search commands' })).toHaveValue('doctor');
  await page.goForward();
  await expect(page).toHaveURL('/resources');
  expect(requests).toEqual([]);
});

test('opens a directly linked CLI command without loading unrelated command details', async ({ page }) => {
  const investigationRequests = collectInvestigationRequests(page);
  await page.goto('/cli/commands#command-workflow-plan');
  const catalogue = page.getByTestId('public-cli-catalogue');
  const command = catalogue.locator('article[data-command-detail="workflow-plan"]');
  await expect(command).toBeVisible();
  await expect(command.locator('.command-detail')).toContainText('Interpretation and limits');
  await expect(catalogue.locator('.command-detail')).toHaveCount(1);
  await expect(command).toBeFocused();
  await expect(command.getByRole('heading', { name: 'workflow-plan', exact: true })).toBeInViewport({ ratio: 1 });
  await expectNoHorizontalOverflow(page);
  expect(investigationRequests).toEqual([]);
});

test('narrow command filters stay in place when a result opens in a separate tab', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/cli/commands');
  const catalogue = page.getByTestId('public-cli-catalogue');
  const filters = catalogue.getByRole('button', { name: /^Filters/u });
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await filters.click();
  await catalogue.getByRole('combobox', { name: 'Group' }).selectOption('utilities');
  await filters.click();
  await expect(filters).toHaveAccessibleName('Filters (1 active)');
  await expect(page).toHaveURL(/group=utilities/u);
  const result = catalogue.locator('article[data-command="doctor"]').getByRole('link');
  const destination = await openNativeLinkInNewTab(page, result);
  try {
    await expect(destination).toHaveURL(/group=utilities#command-doctor$/u);
    await expect(destination.locator('[data-command-detail="doctor"]')).toBeVisible();
  } finally {
    await destination.close();
    await page.bringToFront();
  }
  await expect(result).toBeVisible();
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
});

test('command and return links preserve open-in-new-tab activation @timing-sensitive', { tag: '@cross-browser-critical' }, async ({ page }) => {
  await page.goto('/cli/commands#command-lookup');
  const command = page.locator('[data-command-detail="lookup"]');
  await expect(command).toBeVisible();
  for (const link of [command.locator('.related-commands a').first(), command.locator('.back-to-results'), command.getByRole('link', { name: 'Direct link to lookup command' })]) {
    await page.bringToFront();
    await expect(link).toBeVisible();
    const href = await link.getAttribute('href');
    expect(href).toMatch(/^#(?:command-|commands)/u);
    const expectedHref = new URL(href!, page.url()).href;
    const expectedDetail = href!.startsWith('#command-') ? href!.slice('#command-'.length) : null;
    const destination = await openNativeLinkInNewTab(page, link);
    try {
      await destination.waitForURL(url => url.href === expectedHref, { waitUntil: 'load' });
      await expect(destination.getByTestId('public-cli-catalogue')).toHaveAttribute('data-client-ready', 'true');
      const details = destination.locator('[data-command-detail]');
      await expect(details).toHaveCount(expectedDetail ? 1 : 0);
      if (expectedDetail) await expect(details).toHaveAttribute('data-command-detail', expectedDetail);
    } finally {
      await destination.close();
      await page.bringToFront();
    }
    await expect(page).toHaveURL(/#command-lookup$/u);
    await expect(command).toBeVisible();
  }
});

test('command details distinguish an artefact from its presentation and destination', async ({ page }) => {
  await page.goto('/cli/commands#command-export');
  const command = page.locator('[data-command-detail="export"]');
  await expect(command).toBeVisible();
  await expect(command.locator('.command-facts')).toContainText('Portable evidence report');
  const formats = command.locator('dt').filter({ hasText: /^Formats$/u }).locator('..');
  await expect(formats).toContainText('--markdown');
  await expect(formats).toContainText('--html');
  await expect(formats).not.toContainText('--json');
  await expect(command.locator('.command-facts')).toContainText('--output <file>');
  await command.locator('summary').filter({ hasText: /^Interpretation and limits$/u }).click();
  await expect(command.locator('.contract-details')).toContainText('Exit 0 reports command completion');
});

test('distinguishes compact and metadata CSV in responsive command details', async ({ page }, testInfo) => {
  const requests = collectInvestigationRequests(page);
  for (const commandId of ['bulk', 'discover-scan']) {
    await page.goto(`/cli/commands#command-${commandId}`);
    const command = page.locator(`[data-command-detail="${commandId}"]`);
    await expect(command).toBeVisible();
    const presentations = command.locator('dt').filter({ hasText: /^Formats$/u }).locator('..');
    await expect(presentations.getByText('--csv', { exact: true })).toBeVisible();
    await expect(presentations.getByText('--csv-with-metadata', { exact: true })).toBeVisible();
    await expect(command.locator('.contract-details')).not.toHaveAttribute('open');
    await command.locator('summary').filter({ hasText: /^Interpretation and limits$/u }).click();
    await expect(command.getByRole('region', { name: 'Operational boundary' })).toBeVisible();
    const boundary = command.locator('.boundary p');
    await expect(boundary).toContainText('separate observation and report times');
    await expect(boundary).toContainText('--csv retains the compact columns');
    if (commandId !== 'bulk') continue;
    for (const viewport of [
      { width: 1280, height: 720 }, { width: 1024, height: 768 },
      { width: 390, height: 844 }, { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
      for (const theme of ['light', 'dark'] as const) {
        await useTheme(page, theme);
        await presentations.scrollIntoViewIfNeeded();
        await expect(presentations).toBeInViewport();
        await expectNoHorizontalOverflow(page);
        if (captureVisualEvidenceEnabled()) { await testInfo.attach(`csv-options-${viewport.width}-${theme}`, {
          body: await page.screenshot(), contentType: 'image/png',
        }); }
        await boundary.scrollIntoViewIfNeeded();
        await expect(boundary).toBeInViewport();
        await expectNoHorizontalOverflow(page);
      }
    }
  }
  expect(requests).toEqual([]);
});

test('opens a directly linked CLI workflow section after the responsive layout settles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/cli#browser-handoff');
  const handoff = page.locator('#browser-handoff');
  await expect(handoff).toBeVisible();
  await expect.poll(async () => {
    const box = await handoff.boundingBox();
    return box ? box.y >= 0 && box.y < 220 : false;
  }).toBe(true);
  await expectNoHorizontalOverflow(page);
});

test('keeps workflow partial-result and resume guidance readable across reference layouts', async ({ page }, testInfo) => {
  const requests = collectInvestigationRequests(page);
  await page.goto('/cli/commands#command-workflow-run');
  const detail = page.locator('article[data-command-detail="workflow-run"]');
  await expect(detail).toBeVisible();
  await detail.locator('summary').filter({ hasText: /^Interpretation and limits$/u }).click();
  const boundary = detail.getByRole('region', { name: 'Operational boundary' });
  await expect(boundary).toBeVisible();
  await expect(boundary).toContainText(/Partial collections pause for review.*not recollected.*resume/u);
  await expect(boundary).toContainText('failed validation or export steps remain retryable');
  await expect(boundary).toContainText(/diagnostics go to stderr/iu);
  await expect(boundary).toContainText('--use-artifact <step-id>:<input-number>=<earlier-step-id>');
  await expect(boundary).toContainText('Repeat --select for remaining placeholders in order');
  await expect(boundary).toContainText(/not (?:proof of )?authenticity or freshness/u);
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await boundary.scrollIntoViewIfNeeded();
      await expect(boundary).toBeInViewport();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await testInfo.attach(`workflow-artifact-${viewport.width}-${theme}`, {
        body: await page.screenshot(), contentType: 'image/png',
      }); }
    }
  }
  expect(requests).toEqual([]);
});

test('reveals related CLI commands even when the current filters exclude them', async ({ page }) => {
  await page.goto('/cli/commands');
  const catalogue = page.getByTestId('public-cli-catalogue');
  const search = catalogue.getByRole('searchbox', { name: 'Search commands' });
  await search.fill('lookup');
  const source = catalogue.locator('article[data-command="lookup"]');
  await source.locator(':scope > .command-row > a').click();
  const sourceDetail = catalogue.locator('article[data-command-detail="lookup"]');
  const related = sourceDetail.locator('.related-commands a').first();
  const targetId = (await related.getAttribute('href'))?.replace('#command-', '') ?? '';
  expect(targetId).not.toBe('');
  await related.click();
  await expect(page).toHaveURL(new RegExp(`/cli/commands#command-${targetId}$`, 'u'));
  const target = catalogue.locator(`article[data-command-detail="${targetId}"]`);
  await expect(target).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#command-${targetId}$`, 'u'));
});

test('keeps the final CLI section current at the end of the document', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/cli#behaviour');
  await expect(page.locator('#more')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const contents = page.locator('.page-sections');
  await expect(contents.getByRole('link', { name: 'Further reading' })).toHaveAttribute('aria-current', 'location');
  await expect(contents.getByRole('link', { name: 'Further reading' })).toHaveAttribute('aria-current', 'location');
});

test('the reference sidebar keeps the current page and active section in view without scrolling the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto('/coverage');
  const coverage = page.locator('.desktop-navigation').getByRole('link', { name: 'Coverage', exact: true });
  await expect(coverage).toHaveAttribute('aria-current', 'page');
  await expect(coverage).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/methodology');
  const sidebar = page.locator('.reference-sidebar');
  const tree = sidebar.locator('.desktop-navigation');
  const within = async (link: ReturnType<typeof page.locator>, container = tree) => {
    const [outer, inner] = await Promise.all([container.boundingBox(), link.boundingBox()]);
    expect(outer).not.toBeNull(); expect(inner).not.toBeNull();
    expect(inner!.y).toBeGreaterThanOrEqual(outer!.y);
    expect(inner!.y + inner!.height).toBeLessThanOrEqual(outer!.y + outer!.height + 1);
  };
  const current = sidebar.getByRole('navigation', { name: 'Documentation' }).getByRole('link', { name: 'Methodology', exact: true });
  await expect(current).toHaveAttribute('aria-current', 'page');
  // Methodology is listed below the first viewport of the sidebar tree.
  await expect.poll(() => tree.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await within(current);
  await expect(current).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const sections = sidebar.getByRole('navigation', { name: 'Methodology sections' });
  const atEnd = await page.evaluate(() => window.scrollY);
  const last = sections.getByRole('link').last();
  await expect(last).toHaveAttribute('aria-current', 'location');
  // The compact outline scrolls independently of the page tree.
  const sectionArea = sections.locator('.outline-rail ul');
  await expect.poll(async () => {
    const [outer, inner] = await Promise.all([sectionArea.boundingBox(), last.boundingBox()]);
    return Boolean(outer && inner && inner.y + inner.height <= outer.y + outer.height + 1);
  }).toBe(true);
  await within(last, sectionArea);
  await last.focus();
  await expect(last).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(atEnd);
  await within(current);
});

test('renders methodology and deferred coverage from fixed metadata without requests', async ({ page }, testInfo) => {
  const investigationRequests = collectInvestigationRequests(page);
  await page.context().clearCookies();
  await page.addInitScript(() => {
    Reflect.set(window, 'coverageStorageAttempts', 0);
    IDBFactory.prototype.open = function() {
      Reflect.set(window, 'coverageStorageAttempts', Number(Reflect.get(window, 'coverageStorageAttempts')) + 1);
      throw new Error('Public coverage must not open saved work');
    };
  });
  await page.goto('/methodology');
  await expect(page.locator('.topic-grid article')).toHaveCount(PUBLIC_METHODOLOGY.topics.length);
  await expect(page.getByRole('heading', { name: 'How to tell whether a domain is registered' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What the evidence cannot prove' })).toBeVisible();
  const authority = page.locator('#method-authority');
  await expect(authority).toContainText('positive authoritative DNS delegation can support registered status at medium confidence');
  await expect(authority).toContainText('Missing DNS never proves availability');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const viewport of [
      { width: 1280, height: 720 }, { width: 1024, height: 768 },
      { width: 390, height: 844 }, { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
      await authority.scrollIntoViewIfNeeded();
      await expect(authority).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (viewport.width === 320 || viewport.width === 1280) {
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`registration-authority-${viewport.width}-${theme}.png`) }); }
      }
    }
  }

  await page.goto('/coverage');
  await expect(page.locator('.distinction-grid article')).toHaveCount(PUBLIC_COVERAGE_SUMMARY.distinctions.length);
  await expect(page.getByRole('heading', { name: 'What we test' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Which sources responded during your lookup' })).toBeVisible();
  const open = page.getByRole('button', { name: 'Open capability catalogue' });
  await expect(open).toBeEnabled();
  await open.focus();
  await page.keyboard.press('Enter');
  const catalogue = page.getByTestId('public-coverage-catalogue');
  await expect(catalogue).toBeVisible();
  await expect(catalogue.getByRole('status')).toContainText('capabilities');
  await expect(catalogue).toContainText('tested behaviour, not live availability');
  await expect(catalogue.locator('dd').filter({ hasText: /^\s*$/u })).toHaveCount(0);
  const optional = catalogue.getByRole('heading', { name: 'Optional scheduled monitoring worker', exact: true });
  const standard = catalogue.getByRole('heading', { name: 'DNS intelligence', exact: true });
  await expect(optional).toBeVisible();
  await expect(standard).toBeVisible();
  const optionalOnly = catalogue.getByRole('checkbox', { name: 'Optional or configuration-dependent only' });
  await optionalOnly.check();
  await expect(optional).toBeVisible();
  await expect(standard).toHaveCount(0);
  await optionalOnly.uncheck();
  await expect(standard).toBeVisible();

  const search = catalogue.getByRole('searchbox', { name: 'Find a capability' });
  const scope = catalogue.getByRole('combobox', { name: 'Capability scope' });
  const reset = catalogue.getByRole('button', { name: 'Reset filters' });
  const cards = catalogue.locator('.capability-grid article');
  const total = PUBLIC_COVERAGE_SUMMARY.summary.capabilityFamilies;
  await search.fill('  DNS INTELLIGENCE  ');
  await expect(cards).toHaveCount(1);
  await expect(standard).toBeVisible();
  await expect(cards).toContainText('Resolver answers are point-in-time publications and do not prove provider ownership or control.');
  await expect(catalogue.getByRole('status')).toHaveText(`Showing 1 of ${total} capabilities.`);
  await search.fill('point-in-time publications');
  await expect(cards).toHaveCount(1);
  await expect(standard).toBeVisible();
  await scope.selectOption('respond');
  await expect(cards).toHaveCount(0);
  await optionalOnly.check();
  await search.fill('private-coverage-query.example.test');
  await expect(catalogue.getByRole('status')).toHaveText(`Showing 0 of ${total} capabilities.`);
  await expect(catalogue.getByText(/No capabilities match the selected filters/u)).toBeVisible();
  expect(await page.evaluate(() => `${location.href} ${JSON.stringify(localStorage)} ${JSON.stringify(sessionStorage)}`)).not.toContain('private-coverage-query');
  await reset.focus(); await page.keyboard.press('Enter');
  await expect(reset).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(scope).toHaveValue('all');
  await expect(optionalOnly).not.toBeChecked();
  await expect(cards).toHaveCount(total);
  await search.fill('DNS intelligence');

  for (const density of ['comfortable', 'compact'] as const) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: /^Colour theme,/u }).click();
    await page.getByLabel('Reading density').selectOption(density);
    await page.getByLabel('Reading density').press('Escape');
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      for (const [width, height] of [[320, 700], [390, 844], [1024, 768], [1280, 720]] as const) {
        await page.setViewportSize({ width, height });
        await scope.focus(); await page.keyboard.press('Shift+Tab');
        await expect(search).toBeFocused();
        await expect.poll(() => search.evaluate(input => {
          const bounds = input.getBoundingClientRect();
          return [bounds.top + 4, bounds.bottom - 4].every(y => input.contains(document.elementFromPoint(bounds.left + bounds.width / 2, y)));
        })).toBe(true);
        await expectNoHorizontalOverflow(page);
        expect((await new AxeBuilder({ page }).include('.coverage-catalogue').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
        if ((width === 320 || width === 1280) && captureVisualEvidenceEnabled()) {
          await page.screenshot({ path: testInfo.outputPath(`coverage-${density}-${theme}-${width}-viewport.png`) });
          await catalogue.screenshot({ path: testInfo.outputPath(`coverage-${density}-${theme}-${width}.png`) });
        }
      }
    }
  }
  expect(await page.evaluate(() => Reflect.get(window, 'coverageStorageAttempts'))).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  const documentation = page.getByRole('navigation', { name: 'Documentation', exact: true });
  await documentation.getByRole('link', { name: 'Examples', exact: true }).click();
  await expect(page).toHaveURL(/\/examples$/u);
  await documentation.getByRole('link', { name: 'Coverage', exact: true }).click();
  await page.getByRole('button', { name: 'Open capability catalogue' }).click();
  await expect(search).toHaveValue('');
  await expect(scope).toHaveValue('all');
  await expect(optionalOnly).not.toBeChecked();
  await expect(cards).toHaveCount(total);
  expect(await page.evaluate(() => Reflect.get(window, 'coverageStorageAttempts'))).toBe(0);
  expect(investigationRequests).toEqual([]);
});

test('contains an optional chunk preload failure without a page error', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const coverageChunkPath = productionChunkPath('src/lib/components/PublicCoverageCatalogue.svelte');
  const isCoverageChunk = (url: string) => {
    const pathname = new URL(url).pathname;
    return pathname === coverageChunkPath;
  };
  await page.route('**/*', (route) => (isCoverageChunk(route.request().url())
    ? route.fulfill({ status: 200, contentType: 'text/javascript', body: 'globalThis.__coverageFailureEvaluated = true; throw new Error("synthetic chunk failure");' })
    : route.fallback()));
  const failedChunk = page.waitForRequest((request) => isCoverageChunk(request.url()));
  await page.goto('/coverage');
  const open = page.getByRole('button', { name: 'Open capability catalogue' });
  await expect(open).toBeEnabled();
  await open.hover();
  await failedChunk;
  await page.waitForFunction(() => Reflect.get(window, '__coverageFailureEvaluated') === true);
  await open.click();
  await expect(page.getByRole('alert')).toContainText('Capability details could not be loaded.');
  expect(pageErrors).toEqual([]);
});

test('opens, filters and downloads a large synthetic example without workspace access', async ({ page, browserName }, testInfo) => {
  // Include links in native keyboard navigation on macOS WebKit.
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const investigationRequests = collectInvestigationRequests(page);
  const exampleChunks = new Map(PUBLIC_EXAMPLES_INDEX.examples.map(example =>
    [productionChunkPath(`src/lib/generated/public-example-outputs/${example.id}.ts`), example.id]));
  const requestedExamples = new Set<string>();
  page.on('request', request => {
    const id = exampleChunks.get(new URL(request.url()).pathname);
    if (id) requestedExamples.add(id);
  });
  await page.goto('/examples');
  const before = await page.evaluate(async () => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
    workspace: (await indexedDB.databases()).some((database) => database.name === 'whoisleuth-browser-data-v1'),
  }));
  expect(before.workspace).toBe(false);
  expect([...requestedExamples]).toEqual([]);

  const outcomes = page.getByRole('region', { name: 'Start with the investigation outcome' });
  const stories = outcomes.getByRole('article');
  await expect(stories).toHaveCount(4);
  const accounts = stories.filter({ has: page.getByRole('heading', { name: 'Two sources disagree', exact: true }) });
  const accountDetails = accounts.locator('details');
  await expect(accountDetails).not.toHaveAttribute('open', '');
  await accountDetails.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(accountDetails).toHaveAttribute('open', '');
  await expect(accounts).toContainText('neither the page path nor the size of the browser window');
  for (const story of await stories.all()) {
    const details = story.locator('details');
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
  }
  await expect(stories.nth(1)).toContainText('The advertisement was not rechecked');
  await expect(stories.nth(2)).toContainText('not attribution');
  await expect(stories.nth(3)).toContainText('not delivery or recipient acceptance');
  expect([...requestedExamples]).toEqual([]);

  const gallery = page.getByTestId('public-example-gallery');
  await gallery.getByLabel('Example type').selectOption('output');
  const exampleCards = gallery.locator('article[data-example]');
  await expect(exampleCards).toHaveCount(4);
  await expect(exampleCards.getByRole('button', { name: 'Open fictional output' })).toHaveCount(4);
  for (const button of await exampleCards.getByRole('button', { name: 'Open fictional output' }).all()) {
    await expect(button).not.toHaveAttribute('aria-controls');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  }
  const unchangedPeerHeight = (await exampleCards.nth(1).boundingBox())?.height ?? 0;
  await exampleCards.nth(0).getByRole('button', { name: 'Open fictional output' }).click();
  await expect(exampleCards.nth(0).getByRole('textbox')).toBeVisible();
  expect([...requestedExamples]).toEqual(['lookup-preflight']);
  expect((await exampleCards.nth(1).boundingBox())?.height ?? 0).toBeCloseTo(unchangedPeerHeight, 0);
  await gallery.getByLabel('Format').selectOption('JSON');
  await expect(gallery.locator('article[data-example]')).toHaveCount(1);
  const example = gallery.locator('article[data-example="case-handoff"]');
  const disclosure = example.getByRole('button', { name: 'Open fictional output' });
  await disclosure.focus();
  await page.keyboard.press('Enter');
  const output = example.getByRole('textbox', { name: 'Importable public Case handoff fictional output' });
  await expect(output).toHaveValue(/"schema": "whoisleuth\.cli\.case-pack"/u);
  await expect(output).toHaveValue(/"domain": "example\.test"/u);
  await expect(output).toHaveValue(/"digestSha256": "sha256:[a-f0-9]{64}"/u);
  await expect(example.getByRole('button', { name: 'Close fictional output' })).toHaveAttribute('aria-controls', 'example-output-case-handoff');
  await expect(example.locator('#example-output-case-handoff')).toBeVisible();
  expect([...requestedExamples].sort()).toEqual(['case-handoff', 'lookup-preflight']);

  const downloadPromise = page.waitForEvent('download');
  await example.getByRole('button', { name: 'Download example' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('synthetic-reviewed-case-handoff.json');
  await example.getByRole('button', { name: 'Close fictional output' }).click();
  await expect(example.locator('#example-output-case-handoff')).toHaveCount(0);
  await expect(example.getByRole('button', { name: 'Open fictional output' })).not.toHaveAttribute('aria-controls');

  await gallery.getByLabel('Example type').selectOption('input');
  for (const id of ['case-pin-input', 'case-assess-input', 'case-recheck-input']) {
    const input = gallery.locator(`article[data-example="${id}"]`);
    await input.getByRole('button', { name: 'Open fictional input' }).click();
    const document = JSON.parse(await input.getByRole('textbox').inputValue());
    expect(document).not.toHaveProperty('id');
    await expect(input).toContainText('--input');
    await input.getByRole('button', { name: 'Close fictional input' }).click();
  }

  const after = await page.evaluate(async () => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
    workspace: (await indexedDB.databases()).some((database) => database.name === 'whoisleuth-browser-data-v1'),
  }));
  expect(after).toEqual(before);
  expect(investigationRequests).toEqual([]);
  expect([...requestedExamples].sort()).toEqual(['case-assess-input', 'case-handoff', 'case-pin-input', 'case-recheck-input', 'lookup-preflight']);

  // Appearance controls deliberately save preferences; exercise them after the no-storage comparison.
  for (const density of ['comfortable', 'compact'] as const) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: /^Colour theme,/u }).click();
    await page.getByLabel('Reading density').selectOption(density);
    await page.getByLabel('Reading density').press('Escape');
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      for (const [width, height] of [[1280, 720], [1024, 768], [390, 844], [320, 700]] as const) {
        await page.setViewportSize({ width, height });
        // Start at the same anchor as the page outline. Centring the entire
        // expanded section can place an arbitrary control under the sticky bar.
        const heading = outcomes.locator('#worked-outcomes-title');
        await heading.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
        await expectNoHorizontalOverflow(page);
        if (width === 320) {
          const toolbar = page.locator('.site-header');
          const bar = await toolbar.boundingBox();
          expect(bar).not.toBeNull();
          const belowToolbar = bar!.y + bar!.height;
          expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(belowToolbar);
          expect((await new AxeBuilder({ page }).include('.worked-outcomes').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
          const controls = outcomes.locator('summary, a');
          await expect(controls).toHaveCount(9);
          await controls.first().focus();
          for (const [index, control] of (await controls.all()).entries()) {
            if (index) await page.keyboard.press(nextControl);
            await expect(control).toBeFocused();
            await expect(control).toBeInViewport({ ratio: 1 });
            expect((await control.boundingBox())!.y).toBeGreaterThanOrEqual(belowToolbar);
          }
        }
        if (density === 'comfortable' && (width === 320 || width === 1280) && captureVisualEvidenceEnabled()) {
          await outcomes.screenshot({ path: testInfo.outputPath(`examples-outcomes-${theme}-${width}.png`) });
        }
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await accounts.getByRole('link', { name: 'Compare the two reports', exact: true }).click();
  await expect(page).toHaveURL(/\/methodology#method-example-conflicting-page-accounts$/u);
  await expect(page.locator('#method-example-conflicting-page-accounts')).toHaveAttribute('open', '');
  await page.goto('/examples');
  const amendment = outcomes.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Amend the handoff without replacing its history', exact: true }) });
  await amendment.locator('summary').click();
  await amendment.getByRole('link', { name: 'Open the amendment practice', exact: true }).click();
  await expect(page).toHaveURL('/demo?practice=requested-amendment#case-practice');
  await expect(page.getByRole('combobox', { name: 'Practice scenario', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Practice scenario', exact: true })).toHaveValue('requested-amendment');
  expect(investigationRequests).toEqual([]);
});

test('uses Investigate, Respond and Assure as the only top-level product jobs', async ({ page }) => {
  const investigationRequests = collectInvestigationRequests(page);
  await page.goto('/');
  await expect(page.getByText('Investigate · Respond · Assure', { exact: true })).toBeVisible();
  await expect(page.getByTestId('practical-workflow')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Start with the work in front of you' })).toBeVisible();

  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(page.getByTestId('practical-workflow')).toHaveCount(0);
  const navigation = page.getByRole('navigation', { name: 'Console', exact: true });
  for (const job of ['Investigate', 'Respond', 'Assure']) {
    await expect(navigation.getByRole('group', { name: job, exact: true })).toBeVisible();
  }
  await expect(navigation.getByRole('group', { name: /^(Verify|Package|Recheck)$/u })).toHaveCount(0);
  expect(investigationRequests).toEqual([]);
});

test('keeps privacy detail on the policy page and links to it from resources', async ({ page }) => {
  const investigationRequests = collectInvestigationRequests(page);
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Privacy policy', exact: true })).toBeVisible();
  const compatibility = page.locator('p').filter({ has: page.getByText('Compatibility.', { exact: true }) });
  await expect(compatibility).toBeVisible();
  await expect(compatibility).toContainText('remain readable');
  await expect(page.getByTestId('privacy-data-flow-summary')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Privacy' })).toHaveAttribute('aria-current', 'page');

  await page.goto('/resources#privacy');
  const privacySection = page.locator('#privacy');
  await expect(privacySection.getByRole('heading', { name: 'Privacy and data handling' })).toBeVisible();
  await expect(privacySection.getByRole('link', { name: /Read the privacy policy/u })).toHaveAttribute('href', '/privacy');
  await expect(page.getByTestId('privacy-data-flow-summary')).toHaveCount(0);
  expect(investigationRequests).toEqual([]);
});
