import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, expectFocusedResultsVisible, useTheme } from './helpers';
import { PUBLIC_RESOURCES, publicResource } from '../frontend/src/lib/public-resources';
import { PUBLIC_EXAMPLE as preflight } from '../frontend/src/lib/generated/public-example-outputs/lookup-preflight';
import { PUBLIC_EXAMPLES_INDEX } from '../frontend/src/lib/generated/public-examples-index';
import { publicExampleReadings } from '../frontend/src/lib/analysis/public-example-readings';
import { PUBLIC_REFERENCE_DESTINATIONS } from '../frontend/src/lib/public-reference-navigation';
import { glossaryTerms, guideFaqs, publicGuideGoals, publicInputRoutes, resourceGuideGoals, resultStates, toolGuides, referenceGuides } from '../frontend/src/lib/public-guide';

test('reference chapters stay on one line and keep the current link in view', async ({ page }) => {
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/resources', '/cli']) {
      await page.goto(path);
      const chapters = page.locator('#reading-directory');
      const links = chapters.getByRole('link');
      await expect(links.first()).toBeVisible();
      await expect(links.last()).toBeVisible();
      const top = await chapters.evaluate(node => node.getBoundingClientRect().top);
      for (const link of (await links.all()).reverse()) {
        await link.press('Enter');
        await expect(link).toHaveAttribute('aria-current', 'page');
        await expect(link).toBeInViewport({ ratio: 1 });
        expect(await chapters.evaluate(node => node.getBoundingClientRect().top)).toBeCloseTo(top, 0);
        expect(await links.evaluateAll(nodes => new Set(nodes.map(node => node.getBoundingClientRect().top)).size)).toBe(1);
        const first = page.locator('.reference-content > :is(section, details):visible').first();
        const gap = await first.evaluate(node => node.getBoundingClientRect().top) - top;
        const height = await chapters.evaluate(node => node.getBoundingClientRect().height);
        expect(gap - height).toBeGreaterThanOrEqual(12);
        expect(gap - height).toBeLessThanOrEqual(24);
        await expect(first).toHaveCSS('border-top-width', '0px');
        const headings = page.locator('.reference-content > :is(section, details) > h2:visible, .reference-content > section > .section-intro > h2:visible, .reference-content > details > summary > h2:visible');
        const sizes = await headings.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).fontSize));
        expect(new Set(sizes).size).toBe(1);
      }
      await expectNoHorizontalOverflow(page);
    }
  }
});

test('CLI guide previews actual terminal panels and generated command output without collection', async ({ page }, testInfo) => {
  const collectionRequests: string[] = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) collectionRequests.push(pathname);
  });
  await page.goto('/');
  const plan = page.getByRole('group', { name: 'Fictional lookup plan' });
  await expect(plan.locator('code')).toHaveText(preflight.command);
  await expect(plan.locator('samp')).toHaveText('Network requests made: no');
  expect(preflight.content).toContain(await plan.locator('samp').innerText());
  await page.goto('/cli');
  await expect(page.getByRole('link', { name: 'Read a fictional lookup plan' })).toHaveAttribute('href', '/examples#example-lookup-preflight');
  await page.getByRole('navigation', { name: 'CLI chapters' }).getByRole('link', { name: 'Tasks', exact: true }).click();
  const demo = page.getByLabel('Offline terminal preview', { exact: true });
  await demo.getByRole('button', { name: 'DNS', exact: true }).click();
  const frame = demo.locator('textarea:visible');
  await expect(frame).toHaveValue(/192\.0\.2\.10/u);
  const prompt = demo.locator('header > svg[aria-hidden="true"]');
  await expect(prompt).toHaveCount(1);
  await expect(demo.getByRole('button', { name: 'DNS', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await demo.getByRole('button', { name: 'Compare browser, terminal and JSON' }).press('Enter');
  const trace = demo.getByRole('region', { name: 'Same field in three views' });
  await expect(trace.locator('dt')).toHaveText(['Browser', 'Terminal', 'JSON']);
  await expect(trace.locator('dd')).toContainText(['192.0.2.10', '192.0.2.10', '192.0.2.10']);
  await expect(trace.locator('dd code')).toHaveText('availability.dns.records.a[0]');
  await expect(trace.getByRole('link')).toHaveAttribute('href', '/examples#example-saved-lookup-earlier');
  await demo.getByRole('button', { name: 'Mail', exact: true }).click();
  await expect(trace).toContainText('mail summary is unavailable');
  await expect(trace.locator('dd')).toHaveCount(0);
  await demo.getByRole('button', { name: 'DNS', exact: true }).click();
  await expect(trace.locator('dd strong')).toHaveText('192.0.2.10');
  const exampleCommand = demo.locator('.copyable-command').first().locator('code');
  const savedLookup = PUBLIC_EXAMPLES_INDEX.examples.find(example => example.id === 'saved-lookup-earlier')!;
  expect(await exampleCommand.textContent()).toBe(savedLookup.command);
  await expect(exampleCommand.locator('[data-token="command"]')).toHaveText(['whoisleuth', 'view']);
  await expect(exampleCommand.locator('[data-token="file"]')).toHaveText('earlier.json');
  await expect(exampleCommand.locator('[data-token="flag"]')).toHaveText('--browse');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      const colours = await exampleCommand.locator('[data-token]').evaluateAll(elements =>
        elements.map(element => getComputedStyle(element).color));
      expect(new Set(colours).size).toBe(3);
      await expectNoHorizontalOverflow(page);
      expect(await prompt.evaluate(icon => {
        const bounds = icon.getBoundingClientRect();
        const holder = icon.parentElement!.getBoundingClientRect();
        return bounds.height > 0 && bounds.width === bounds.height
          && Math.abs(bounds.top + bounds.height / 2 - holder.top - holder.height / 2) <= 0.5;
      })).toBe(true);
      if (captureVisualEvidenceEnabled()) await testInfo.attach(`terminal-preview-${width}-${theme}`, { body: await demo.screenshot(), contentType: 'image/png' });
    }
  }
  await page.goto('/cli/commands#command-lookup');
  const command = page.locator('[data-command-detail="lookup"]');
  const preview = command.getByTestId('public-example-gallery');
  await preview.getByRole('button', { name: /^Open fictional output for / }).click();
  await expect(preview.getByRole('textbox')).toHaveValue(/lookup preflight/iu);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await testInfo.attach(`inline-output-${width}-${theme}`, { body: await preview.screenshot(), contentType: 'image/png' });
    }
  }
  expect(collectionRequests).toEqual([]);
});

test('application version checks omit the current document URL and investigation payloads', async ({ page }) => {
  const collections: string[] = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) collections.push(pathname);
  });
  await page.goto('/cli?q=private-review-marker#commands');
  await expect(page).toHaveURL(/\/cli\/commands\?q=private-review-marker#commands$/u);
  await expect(page.getByTestId('public-cli-catalogue')).toHaveAttribute('data-client-ready', 'true');
  const requested = page.waitForRequest(request => new URL(request.url()).pathname === '/_app/version.json');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const request = await requested;
  const url = new URL(request.url());
  const headers = await request.allHeaders();
  expect(url.origin).toBe(new URL(page.url()).origin);
  expect(url.search).toBe('');
  expect(url.hash).toBe('');
  expect(request.method()).toBe('GET');
  expect(request.postData()).toBeNull();
  expect(headers.referer).toBeUndefined();
  // A same-origin framework check still carries the eligible session cookie.
  // Check its presence without printing authentication material on failure.
  expect(Boolean(headers.cookie)).toBe(true);
  expect(collections).toEqual([]);
});

test('missing-page artefact provides usable navigation without a client runtime', async ({ browser, request }, testInfo) => {
  const missing = await request.get('/missing-page?private=not-for-display');
  expect(missing.status()).toBe(404);
  const body = await missing.text();
  expect(body).toContain('Page not found');
  expect(body).not.toContain('not-for-display');
  expect(body).not.toContain('Cannot GET');
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    for (const theme of ['light', 'dark'] as const) {
      await page.goto('/404');
      // Exercise both CSS palettes while application scripts remain disabled.
      await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
      for (const viewport of [{ width: 320, height: 700 }, { width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 1280, height: 720 }]) {
        await page.setViewportSize(viewport);
        await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Continue browsing' }).getByRole('link')).toHaveCount(3);
        await expectNoHorizontalOverflow(page);
        if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`not-found-${theme}-${viewport.width}.png`), fullPage: true });
      }
    }
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'WHOISleuth', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Homepage', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/$/u);
  } finally { await context.close(); }
});

for (const theme of ['light', 'dark'] as const) {
  test(`every reference introduction remains readable on mobile and tablet in ${theme}`, async ({ page }, testInfo) => {
    test.slow();
    const measurements: unknown[] = [];
    await useTheme(page, theme);
    for (const destination of PUBLIC_REFERENCE_DESTINATIONS) {
      await page.goto(destination.href);
      for (const viewport of [{ width: 320, height: 700 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => scrollTo(0, 0));
        await expect(page.locator('main h1')).toHaveCount(1);
        await expect(page.locator('main h1')).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Browse documentation', exact: true })).toBeVisible();
        await expectNoHorizontalOverflow(page);
        const bodyTop = await page.locator('.reference-body').evaluate(element => element.getBoundingClientRect().top);
        measurements.push({ href: destination.href, theme, ...viewport, bodyTop });
        expect(bodyTop, `${destination.href} places all practical content below the first viewport`).toBeLessThan(viewport.height);
        if (viewport.width === 320) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`${destination.href.replaceAll('/', '-')}-${theme}-320.png`) }); }
      }
    }
    await testInfo.attach('reference-introductions.json', { body: JSON.stringify(measurements), contentType: 'application/json' });
  });
}

test('delivered third-party notices include browser framework code independently of dependency classification', async ({ request }) => {
  const response = await request.get('/third-party-notices.txt');
  expect(response.ok()).toBe(true);
  const notice = await response.text();
  expect(notice).toMatch(/^svelte@\d+\.\d+\.\d+\nRelationship: bundled browser dependency/mu);
  expect(notice).toMatch(/^@sveltejs\/kit@\d+\.\d+\.\d+\nRelationship: bundled browser dependency/mu);
  expect(notice).not.toMatch(/^(?:typescript|eslint|@playwright\/test)@/mu);
  expect(notice).not.toContain('This is the production-package base.');
});

test('public task guides and reference sections are available before client hydration', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto('/');
    const starts = page.getByRole('region', { name: 'WHOISleuth investigation paths', exact: true });
    await expect(page.locator('.hero .access-note')).toHaveText('Try either without signing in.');
    for (const goal of publicGuideGoals) {
      const card = starts.getByRole('article', { name: goal.title, exact: true });
      await expect(card.getByRole('link', { name: 'Read the guide' })).toHaveAttribute('href', `/resources#${goal.id}`);
      await expect(card.getByRole('link', { name: goal.example.label })).toHaveAttribute('href', goal.example.href);
    }
    const caseGuide = starts.getByRole('article', { name: 'Continue a saved case', exact: true }).getByRole('link', { name: 'Read the guide' });
    await caseGuide.focus(); await caseGuide.press('Enter');
    await expect(page).toHaveURL(/\/resources#track-important-findings$/u);
    await expect(page.getByRole('button', { name: 'Search documentation', exact: true })).toBeDisabled();
    const task = page.locator('#track-important-findings');
    await expect(task).toBeInViewport();
    const summary = task.locator('summary');
    await expect(summary).toContainText('Continue a saved case');
    await summary.focus();
    if (!await task.evaluate(element => element.hasAttribute('open'))) await summary.press('Enter');
    await expect(task.getByRole('link', { name: 'Reopen the case' })).toBeVisible();
    await summary.press('Space');
    await expect(task).not.toHaveAttribute('open', '');
    await page.goto('/cli');
    const demo = page.getByLabel('Offline terminal preview', { exact: true });
    await expect(demo.getByRole('button', { name: 'DNS', exact: true })).toBeDisabled();
    await expect(demo.getByRole('button', { name: 'Compare browser, terminal and JSON' })).toBeDisabled();
    const sections = page.getByRole('navigation', { name: 'CLI sections' });
    await expect(sections).toBeVisible();
    await expect(sections.locator('.outline-rail')).toBeVisible();
    const commands = sections.getByRole('link', { name: 'Command reference' });
    await expect(commands).toHaveAttribute('href', '#commands');
    await expect(sections.getByRole('link', { name: 'Optional rendered capture' })).toHaveAttribute('href', '#capture-companion');
    await expect(sections.getByRole('link', { name: 'Compare ways to run' })).toHaveAttribute('href', '#choose-mode');
    const targets = await sections.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    expect(new Set(targets).size).toBe(targets.length);
    for (const target of targets) {
      expect(target).toMatch(/^#[a-z][a-z0-9-]*$/u);
      await expect(page.locator(target!)).toHaveCount(1);
    }
    await sections.getByRole('link', { name: 'Compare ways to run' }).click();
    await expect(page).toHaveURL(/\/cli#choose-mode$/u);
    const modes = page.getByRole('region', { name: 'Compare ways to run', exact: true });
    for (const name of ['Hosted console', 'Local application', 'Command-line tool', 'Capture companion']) {
      const mode = modes.getByRole('article', { name, exact: true });
      await expect(mode).toBeVisible();
      await expect(mode.getByRole('link')).toHaveCount(1);
    }
    await expect(modes.getByRole('article', { name: 'Local application', exact: true })).toContainText('SQLite folder in plaintext');
    await expect(modes.getByRole('article', { name: 'Local application', exact: true })).toContainText('host-scoped, not isolated by port');
    await expect(modes.getByRole('article', { name: 'Capture companion', exact: true })).toContainText('Separate local archive only');
    await modes.getByRole('link', { name: 'CLI installation commands', exact: true }).click();
    await expect(page).toHaveURL(/\/cli#start$/u);
    await commands.click();
    await expect(page).toHaveURL(/\/cli#commands$/u);
    await expect(page.locator('#commands a[href="/cli/commands"]')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/coverage');
    await expect(page.getByRole('button', { name: 'Browse documentation', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Open capability catalogue', exact: true })).toBeDisabled();

    await page.goto('/resources/rdap-vs-whois');
    const guide = page.locator('.field-guide');
    await guide.locator('summary').press('Enter');
    await guide.getByRole('link', { name: 'Browse the full glossary' }).click();
    await expect(page).toHaveURL(/\/resources#glossary$/u);
    await expect(page.locator('#glossary > summary')).toBeInViewport();
  } finally {
    await context.close();
  }
});

test('installation modes stay accessible without collecting evidence or opening saved work', async ({ page }, testInfo) => {
  const collectionRequests: string[] = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) collectionRequests.push(pathname);
  });
  await page.addInitScript(() => {
    const scope = window as unknown as { guideStorageAttempts: number };
    scope.guideStorageAttempts = 0;
    Object.defineProperty(indexedDB, 'open', { value: () => { scope.guideStorageAttempts++; throw new Error('Public guide must not open saved work'); } });
  });
  await page.goto('/cli#choose-mode');
  await expect(page.getByRole('heading', { name: 'Compare ways to run', exact: true })).toBeVisible();
  const modes = page.getByRole('region', { name: 'Compare ways to run', exact: true });
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('#choose-mode').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await modes.screenshot({ path: testInfo.outputPath(`operation-modes-${theme}-${width}.png`) });
  }
  const localSetup = modes.getByRole('link', { name: 'Local application setup', exact: true });
  await localSetup.focus(); await localSetup.press('Enter');
  await expect(page).toHaveURL(/\/cli#local-application$/u);
  await expect(page.getByRole('heading', { name: 'Optional filesystem console', exact: true })).toBeInViewport();
  const local = page.getByRole('region', { name: 'Optional filesystem console', exact: true });
  for (const label of ['Verify and install a local archive', 'Upgrade without replacing saved work']) {
    const summary = local.getByText(label, { exact: true });
    await summary.focus(); await page.keyboard.press('Enter');
  }
  await expect(local).toContainText('archiveSha256');
  await expect(local).toContainText('leave the recovery copy untouched');
  await expect(local.locator('code').filter({ hasText: 'npm install' })).toContainText('--offline --ignore-scripts --omit=optional');
  const reopen = local.locator('code').filter({ hasText: 'npx --no-install whoisleuth-local --workspace ./review-workspace --offline' });
  await expect(reopen).toHaveCount(1);
  await expect(reopen).not.toContainText('--init');
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 1280]) {
    await useTheme(page, theme); await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('#local-application').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await local.screenshot({ path: testInfo.outputPath(`local-upgrade-${theme}-${width}.png`) });
  }
  expect(collectionRequests).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { guideStorageAttempts: number }).guideStorageAttempts)).toBe(0);
});

test('browser tasks point to catalogue commands, exact example output and next steps', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/cli#task-examples');
  const tasks = page.locator('#task-examples details');
  await expect(tasks).toHaveCount(3);
  for (const [index, id] of (['lookup-preflight', 'case-handoff', 'claim-check-package'] as const).entries()) {
    const task = tasks.nth(index);
    await task.locator('summary').press('Enter');
    const sample = PUBLIC_EXAMPLES_INDEX.examples.find(example => example.id === id)!;
    await expect(task.getByRole('link', { name: 'Read the browser steps' })).toHaveAttribute('href', /^\/(resources|examples)#/u);
    await expect(task.locator('.copyable-command code')).toHaveText(sample.command);
    await expect(task.getByRole('link', { name: / reference$/u })).toHaveAttribute('href', '/cli/commands#command-' + sample.command.split(' ')[1]);
    await expect(task.locator('samp')).toHaveText(publicExampleReadings[id].cue);
    await expect(task.getByRole('link', { name: 'See ' + sample.title })).toHaveAttribute('href', '/examples#example-' + id);
    await expect(task).toContainText(publicExampleReadings[id].next);
    await expectNoHorizontalOverflow(page);
  }
});

test('the homepage carries only a selected fictional example into the walkthrough', async ({ page }) => {
  await page.goto('/');
  const preview = page.getByRole('region', { name: 'Fictional name comparison', exact: true });
  await preview.getByRole('button', { name: /^examplesh0p\.example\b/u }).click();
  const example = page.getByRole('link', { name: /^Explore this example/u });
  await expect(example).toHaveAccessibleName(/examplesh0p\.example/u);
  await expect(example).toHaveAttribute('href', '/demo?example=character-edit');
  await example.press('Enter');
  await expect(page.locator('.example-entry')).toContainText('examplesh0p.example');
  await page.getByRole('button', { name: 'Start this example' }).click();
  await expect(page.locator('.demo-decision-brief')).toBeVisible();
  const handoff = page.getByRole('button', { name: 'Open walkthrough Case' });
  await expect(handoff).toBeEnabled();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await handoff.scrollIntoViewIfNeeded();
    const contrast = await new AxeBuilder({ page }).include('.lookup-handoff .primary').withRules(['color-contrast']).analyze();
    expect(contrast.violations).toEqual([]);
    expect(contrast.incomplete).toEqual([]);
    expect(contrast.passes.flatMap(rule => rule.nodes)).toHaveLength(1);
  }
  await page.goto('/demo?example=credential-lure');
  await page.getByRole('button', { name: 'Keep current progress' }).click();
  await expect(page.locator('.demo-workspace')).toContainText('examplesh0p.example');
  await page.goto('/demo?example=character-edit&example=credential-lure');
  await expect(page.locator('.demo-workspace')).toContainText('examplesh0p.example');
  await expect(page.locator('.example-entry')).toHaveCount(0);
});

test('homepage preview keeps the selected evidence view or retained timeline behind confirmation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [label, view, destination] of [
    ['Evidence', 'sources', '#demo-visual-tab-evidence'],
    ['Timeline', 'timeline', '#demo-checks-title'],
  ] as const) {
    await page.goto('/');
    await page.getByRole('group', { name: 'Example domains' }).getByRole('button', { name: /^examplesh0p\.example\b/u }).click();
    await page.getByRole('tab', { name: label, exact: true }).click();
    const link = page.getByRole('link', { name: /^Explore this example/u });
    await expect(link).toHaveAttribute('href', `/demo?example=character-edit&view=${view}`);
    await link.press('Enter');
    const entry = page.locator('.example-entry');
    await expect(entry).toContainText('examplesh0p.example');
    if (view === 'timeline') await expect(entry.getByRole('button', { name: 'Keep current progress' })).toBeVisible();
    await entry.getByRole('button', { name: 'Start this example' }).click();
    await expect(page.locator(destination)).toBeFocused();
    await expect(page.locator(destination)).toBeInViewport();
    if (view === 'sources') await expect(page.locator(destination)).toHaveAttribute('aria-selected', 'true');
    else await expect(page.locator('.change-review')).toContainText('3 checks');
  }
});

test('gallery interpretation keeps data position and exposes only a summary of binary examples', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async () => { throw new Error('Unavailable'); },
  } }));
  await page.goto('/examples');
  const card = page.locator('article[data-example="case-handoff"]');
  await card.getByRole('button', { name: /^Open fictional output/u }).click();
  const data = card.getByRole('textbox');
  const initial = await data.evaluate(field => { field.scrollTop = 150; return field.scrollTop; });
  expect(initial).toBeGreaterThan(0);
  const reading = card.getByRole('button', { name: 'Interpretation', exact: true });
  await reading.press('Enter');
  await expect(reading).toBeFocused();
  await expect(reading).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByRole('region', { name: /^Interpretation of/u })).toContainText('"disposition": "unreviewed"');
  await expect(data).toBeHidden();
  await card.getByRole('button', { name: 'Example data', exact: true }).click();
  await expect(data).toBeVisible();
  expect(await data.evaluate(field => field.scrollTop)).toBe(initial);
  await card.getByRole('button', { name: 'Annotated', exact: true }).click();
  await expect(card.locator('.annotated mark')).toHaveText('"disposition": "unreviewed"');
  await card.getByRole('button', { name: /^Select line \d+ excerpt in data/u }).click();
  await expect(data).toBeFocused();
  expect(await data.evaluate((field: HTMLTextAreaElement) =>
    field.value.slice(field.selectionStart, field.selectionEnd))).toBe('"disposition": "unreviewed"');
  await reading.click();
  await card.getByRole('button', { name: /Copy example/u }).click();
  await expect(data).toBeFocused();
  await expect(card.getByRole('status')).toContainText('Clipboard unavailable');
  expect(await data.evaluate((field: HTMLTextAreaElement) =>
    field.selectionStart === 0 && field.selectionEnd === field.value.length)).toBe(true);
  await page.setViewportSize({ width: 320, height: 700 });
  const archive = page.locator('article[data-example="claim-check-package"]');
  await archive.getByRole('button', { name: /^Open fictional input/u }).click();
  await expect(archive.getByRole('button', { name: 'ZIP summary' })).toHaveAttribute('aria-pressed', 'true');
  await expect(archive.getByRole('textbox')).toHaveValue(/Expected outcome: Reproduced from this copy/u);
  await archive.getByRole('button', { name: 'Interpretation', exact: true }).click();
  await expect(archive.getByRole('region', { name: /^Interpretation of/u })).toContainText('MX records');
  await archive.getByRole('button', { name: 'Annotated', exact: true }).click();
  await expect(archive.locator('.annotated mark')).toHaveText('Expected outcome: Reproduced from this copy.');
  await archive.getByRole('button', { name: /^Select line \d+ excerpt in summary/u }).click();
  await expect(archive.getByRole('textbox')).toBeFocused();
  await expect(archive.getByRole('button', { name: /copy example/iu })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('wide guides separate the outline from the guide tree while preserving active links and exercises', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 900 });
  await page.goto('/resources/rdap-vs-whois#steps');
  const outline = page.locator('.current-sections');
  const tree = page.locator('.desktop-navigation');
  const article = page.locator('.reference-document');
  for (const part of [outline, tree, article]) await expect(part).toBeVisible();
  const [left, middle, right] = await Promise.all([tree.boundingBox(), article.boundingBox(), outline.boundingBox()]);
  expect(left!.x + left!.width).toBeLessThan(middle!.x);
  expect(middle!.width).toBeGreaterThanOrEqual(880);
  expect(middle!.x + middle!.width).toBeLessThan(right!.x);
  await expect(tree.locator('h2')).toHaveText(['Start', 'Learn', 'Reference']);
  const exercise = page.locator('#steps li').first().locator('.exercise');
  await exercise.locator('summary').press('Enter');
  await expect(exercise.locator('details p')).toContainText('registry record');
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(outline).toBeVisible();
  expect((await outline.boundingBox())!.x).toBeLessThan((await article.boundingBox())!.x);
  await expect(outline.getByRole('link', { name:'What each source can tell you' })).toBeVisible();
  await article.getByRole('heading', { name:'Suggested steps' }).click();
  await expect(outline.getByRole('link', { name:'What each source can tell you' })).toBeVisible();
  await expect(exercise.locator('details p')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('each page outline uses the name at its destination', async ({ page }) => {
  for (const path of ['/coverage', '/cli', '/examples', '/methodology', '/resources', '/resources/rdap-vs-whois', '/privacy']) {
    await page.goto(path);
    const links = page.locator('.current-sections .outline-rail a, .policy-index a');
    await expect(links.first(), path).toBeAttached();
    const pairs = await links.evaluateAll(items => items.map(item => {
      const target = document.getElementById((item as HTMLAnchorElement).hash.slice(1));
      const heading = target?.matches('h2') ? target : target?.querySelector(':scope > summary, h2');
      const label = target?.matches('nav, section[aria-label]') ? target.getAttribute('aria-label') : heading?.textContent;
      return [item.textContent?.trim(), label?.trim().replace(/^\d+\. /u, '')];
    }));
    expect(pairs.length, path).toBeGreaterThan(1);
    for (const [link, heading] of pairs) expect(link, path).toBe(heading);
  }
});

test('desktop resource shortcuts support keyboard and pointer without replacing the direct link', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto('/');
  const header = page.getByRole('banner');
  const menu = header.locator('.resource-menu');
  const trigger = menu.locator('summary');
  const panel = menu.getByRole('group', { name: 'Resource shortcuts' });
  await expect(trigger).toHaveAccessibleName('Browse resources');
  const direct = header.getByRole('link', { name: 'Resources', exact: true });
  await expect(direct).toHaveAttribute('href', '/resources');
  const linkBox = await direct.boundingBox();
  const menuBox = await trigger.boundingBox();
  expect(menuBox!.width).toBeGreaterThanOrEqual(24);
  expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(menuBox!.x);
  const indicator = trigger.locator('.menu-chevron');
  const closed = await indicator.boundingBox();
  await trigger.press('Enter');
  await expect(panel).toBeVisible();
  const opened = await indicator.boundingBox();
  for (const icon of [closed, opened]) {
    expect(Math.abs(icon!.x + icon!.width / 2 - menuBox!.x - menuBox!.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(icon!.y + icon!.height / 2 - menuBox!.y - menuBox!.height / 2)).toBeLessThanOrEqual(1);
  }
  for (const [label, path] of [['Methodology', '/methodology'], ['Examples', '/examples'], ['CLI commands', '/cli/commands'], ['Coverage', '/coverage']] as const) {
    await expect(panel.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', path);
  }
  await page.keyboard.press('Tab');
  await expect(panel.getByRole('link', { name: 'Investigate a domain' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(panel).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click();
  await expect(panel).toBeHidden();
  await trigger.click();
  await panel.getByRole('link', { name: 'RDAP versus WHOIS' }).click();
  await expect(page).toHaveURL('/resources/rdap-vs-whois');
  await expect(panel).toBeHidden();
  const left = page.locator('.reference-sidebar');
  const brand = header.locator('.public-brand');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await expect.poll(async () => Math.abs((await left.boundingBox())!.x - (await brand.boundingBox())!.x)).toBeLessThan(2);
  }
  await page.setViewportSize({ width: 320, height: 700 });
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  const browse = page.getByRole('button', { name: 'Browse documentation' });
  const search = page.getByRole('button', { name: 'Search documentation' });
  const outline = page.locator('.current-sections summary');
  for (const control of [crumbs, browse, search, outline]) await expect(control).toBeVisible();
  const boxes = await Promise.all([crumbs, browse, search, outline].map(control => control.boundingBox()));
  expect(Math.max(...boxes.map(box => box!.y))).toBeLessThan(Math.min(...boxes.map(box => box!.y + box!.height)));
  await outline.press('Enter');
  await page.locator('.current-sections').getByRole('link', { name:'What each source can tell you' }).press('Enter');
  await expect(page).toHaveURL(/#evidence$/u);
  await expect(page.locator('#evidence')).toBeFocused();
  await expect(page.locator('#evidence-title')).toBeInViewport({ ratio: 1 });
  const bar = await page.locator('.site-header').boundingBox();
  expect(bar!.y).toBeCloseTo(0, 0);
  expect((await page.locator('#evidence-title').boundingBox())!.y).toBeGreaterThanOrEqual(bar!.height);
  await expect(page.locator('.current-sections details')).not.toHaveAttribute('open');
  await expectNoHorizontalOverflow(page);
});

test('homepage presents plain-language goals, restrained branding, and synthetic product previews', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: /Understand a domain.+Before you act/u })).toBeVisible();
  await expect(page.locator('.public-brand small')).toHaveText('Domain intelligence console');
  await expect(page.locator('.public-brand small')).toBeVisible();
  await expect(page.locator('.hero-kicker')).toHaveCount(1);
  await expect(page.locator('.hero-kicker')).toBeHidden();
  // The combined wordmark carries the magnifier, so the header shows one wordmark and no separate mark.
  await expect(page.locator('.public-header .wordmark')).toHaveCount(1);
  await expect(page.locator('.public-header .mark')).toHaveCount(0);
  await expect(page.locator('.hero .mark')).toHaveCount(0);
  await expect(page.locator('.goal-paths article')).toHaveCount(publicGuideGoals.length);
  for (const goal of publicGuideGoals) {
    const card = page.getByRole('article', { name: goal.title, exact: true });
    await expect(card).toBeVisible();
    await expect(card.getByRole('link', { name: 'Read the guide' })).toHaveAttribute('href', `/resources#${goal.id}`);
    await expect(card.getByRole('link', { name: goal.example.label })).toHaveAttribute('href', goal.example.href);
  }
  await expect(page.getByRole('link', { name: /Browse the topic library/u })).toHaveAttribute('href', '/resources');
  const preview = page.getByRole('region', { name: 'Fictional name comparison' });
  await expect(page.locator('.frame-path strong')).toHaveText('exampleshop.example');
  const subject = preview.locator('.subject');
  await expect(subject).toHaveText('exampleshop-login.example');
  await expect(subject.locator('mark')).toHaveText('-login');
  await expect(page.locator('.frame-chip')).toHaveText('Fictional data');
  const choices = preview.getByRole('group', { name: 'Example domains' });
  const previewTabs = page.getByRole('tablist', { name: 'Fictional example views' });
  await expect(previewTabs.getByRole('tab', { name: 'At a glance' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'At a glance' })).toBeVisible();
  await previewTabs.getByRole('tab', { name: 'Evidence' }).click();
  await expect(previewTabs.getByRole('tab', { name: 'Evidence' })).toHaveAttribute('aria-selected', 'true');
  const topology = page.getByRole('region', { name: 'Where this result comes from' });
  await expect(topology).toBeVisible();
  const topologyGraphic = topology.getByRole('img', { name: 'Separately attributed evidence flow' });
  await expect(topologyGraphic).toBeVisible();
  const sources = page.getByRole('list', { name: 'Fictional source status' });
  await expect(choices.getByRole('button')).toHaveCount(3);
  await expect(choices.getByRole('button', { name: /^exampleshop-login\.example\b/u })).toHaveAttribute('aria-pressed', 'true');
  await choices.getByRole('button', { name: /^examplesh0p\.example\b/u }).press('Enter');
  await expect(choices.getByRole('button', { name: /^examplesh0p\.example\b/u })).toBeFocused();
  await expect(subject).toHaveText('examplesh0p.example');
  await expect(subject.locator('mark')).toHaveText('0');
  await expect(page.locator('.preview-note').getByRole('status')).toContainText('examplesh0p.example: 2 of 4 sources complete');
  await expect(topology).toContainText('Unavailable');
  await expect(topology).toContainText('Repeat certificate');
  await previewTabs.getByRole('tab', { name: 'At a glance' }).click();
  await expect(sources.getByRole('listitem')).toHaveText([/Registry\s*Complete/u, /DNS\s*Complete/u, /Website\s*Limited/u, /Certificate\s*Unavailable/u]);
  const cues = page.getByRole('group', { name: 'Fictional review cues' });
  await expect(cues.getByText('Letter o replaced by zero', { exact: true }).locator('..')).toContainText('Context');
  await expect(cues.getByText('Parked page pattern', { exact: true })).toBeVisible();
  const previewOverview = page.getByRole('tabpanel', { name: 'At a glance' });
  await expect(previewOverview).toContainText('Risk triage 34/100');
  await expect(previewOverview).toContainText('2/4 sources complete');
  await expect(previewOverview).toContainText('Repeat certificate');
  await expect(topology).toHaveCount(0);
  const overviewTab = previewTabs.getByRole('tab', { name: 'At a glance' });
  await overviewTab.focus();
  await overviewTab.press('End');
  await expect(previewTabs.getByRole('tab', { name: 'Timeline' })).toBeFocused();
  await expect(previewTabs.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true');
  const lookupTimeline = page.getByRole('list', { name: 'Fictional example timeline' });
  await expect(lookupTimeline).toBeVisible();
  await expect(lookupTimeline.getByText('Material change', { exact: true })).toBeVisible();
  await expect(lookupTimeline.getByText(/changed fields · Website activity/)).toBeVisible();
  await expect(lookupTimeline.getByRole('listitem')).toHaveCount(3);
  await expect(preview.locator('.monitor-summary > div strong')).toHaveText(['3', '3']);
  await previewTabs.getByRole('tab', { name: 'Timeline' }).press('ArrowLeft');
  await expect(previewTabs.getByRole('tab', { name: 'Evidence' })).toBeFocused();
  await expect(previewTabs.getByRole('tab', { name: 'Evidence' })).toHaveAttribute('aria-selected', 'true');
  await expect(topology).toBeVisible();
  await expect(page.locator('.hero-preview .preview-note')).toBeVisible();
  await expect(page.locator('.hero-actions').getByRole('link', { name: 'Open console' })).toHaveAttribute('href', '/dashboard');
  await expect(page.locator('.hero .access-note')).toHaveCount(0);
  await expect(page.locator('.hero').getByRole('link', { name: 'Inspect a link without opening it' })).toHaveAttribute('href', '/link-inspector');
  await expect(page.getByRole('link', { name: 'Sign in to investigate' })).toHaveCount(0);
  await expect(page.locator('.learn article')).toHaveCount(4);
  await expect(page.getByRole('link', { name: 'Browse the topic library' })).toHaveAttribute('href', '/resources');

  await page.setViewportSize({ width: 390, height: 844 });
  const examplePicker = page.getByRole('combobox', { name: 'Example domain', exact: true });
  await examplePicker.selectOption({ label: 'exampleshop.invalid' });
  await expect(examplePicker.locator('option:checked')).toHaveText('exampleshop.invalid');
  await expect(page.getByRole('link', { name: /^Explore this example/u })).toHaveAccessibleName(/exampleshop\.invalid/u);
  await previewTabs.getByRole('tab', { name: 'At a glance' }).click();
  await expect(previewOverview).toContainText('Unknown');
  await expect(previewOverview).toContainText('Repeat registration');
  await expect(cues.getByText('Official label on alternate TLD', { exact: true }).locator('..')).toContainText('Context');
  await expect(sources).toBeVisible();
  await expect(sources.locator('.state-inconclusive', { hasText: 'Registry' })).toBeVisible();
  await expect(sources.locator('.state-unavailable')).toHaveCount(2);
  await expect(sources.locator('.state-partial', { hasText: 'Website' })).toContainText('Limited');
  const sourceStateColors = await sources.evaluate((summary) => {
    const warning = summary.querySelector('.state-inconclusive b');
    const unavailable = summary.querySelector('.state-unavailable b');
    const reference = document.createElement('span');
    reference.style.color = 'var(--amber)';
    const mutedReference = document.createElement('span');
    mutedReference.style.color = 'var(--muted)';
    document.body.append(reference);
    document.body.append(mutedReference);
    const colors = {
      warning: warning ? getComputedStyle(warning).color : '',
      unavailable: unavailable ? getComputedStyle(unavailable).color : '',
      amber: getComputedStyle(reference).color,
      muted: getComputedStyle(mutedReference).color,
    };
    reference.remove();
    mutedReference.remove();
    return colors;
  });
  expect(sourceStateColors.warning).toBe(sourceStateColors.amber);
  expect(sourceStateColors.unavailable).toBe(sourceStateColors.muted);
  expect(sourceStateColors.unavailable).not.toBe(sourceStateColors.warning);
  await expectNoHorizontalOverflow(page);
});

test('homepage preview keeps the reference and selection readable and the chosen example at every column width', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const preview = page.getByRole('region', { name: 'Fictional name comparison', exact: true });
  const reference = page.locator('.frame-path strong');
  const picker = preview.getByRole('combobox', { name: 'Example domain' });
  const subject = preview.locator('.subject');
  await page.evaluate(() => document.fonts.ready);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [1680, 1440, 1040, 960, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(reference).toBeVisible();
      await expect(reference).toHaveText('exampleshop.example');
      if (await picker.isVisible()) {
        await expect(picker).toHaveValue('credential-lure');
        await expect(picker.locator('option:checked')).toHaveText('exampleshop-login.example');
      } else {
        await expect(subject).toBeVisible();
        await expect(subject).toHaveText('exampleshop-login.example');
        await expect(subject.locator('mark')).toHaveText('-login');
      }
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await page.locator('.hero').screenshot({ path: testInfo.outputPath(`homepage-preview-${theme}-${width}.png`) });
      }
    }
  }
  await picker.selectOption('character-edit');
  for (const width of [320, 1040, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    if (await picker.isVisible()) {
      await expect(picker).toHaveValue('character-edit');
    } else {
      await expect(subject).toHaveText('examplesh0p.example');
      await expect(subject.locator('mark')).toHaveText('0');
    }
  }
  await expectNoHorizontalOverflow(page);
});

test('public resources offer task-specific source boundaries on desktop and mobile', async ({ page }, testInfo) => {
  await page.goto('/resources');

  await expect(page.getByRole('heading', { name: 'What are you working with?' })).toBeVisible();
  await expect(page.locator('.page-sections')).toBeVisible();
  const inputs = page.getByRole('region', { name: 'Choose an input' });
  await expect(inputs.getByRole('heading')).toHaveText(publicInputRoutes.map(input => input.name));
  for (const input of publicInputRoutes) {
    const link = inputs.getByRole('link', { name: `${input.name} ${input.boundary}`, exact: true });
    await expect(link).toHaveAttribute('href', input.href);
  }
  await inputs.getByRole('link', { name: 'A message or file' }).press('Enter');
  await expect(page.locator('#review-a-message')).toHaveAttribute('open', '');
  await expect(page.locator('#review-a-message')).toBeInViewport();
  await page.goBack();
  await expect(page).toHaveURL('/resources');
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Read evidence', exact: true }).click();
  const filter = page.getByRole('searchbox', { name: 'Filter guides' });
  await filter.fill('unmatched term');
  await expect(page.getByText(/No matching guide/u)).toBeVisible();
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await expect(filter).toBeFocused();
  await expect(page.locator('.resource-grid article')).toHaveCount(PUBLIC_RESOURCES.length);
  await filter.fill('RDAP WHOIS');
  await page.locator('.resource-grid').getByRole('link', { name: 'RDAP versus WHOIS', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'RDAP versus WHOIS', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'Resources' })).toHaveAttribute('aria-current', 'location');
  await expect(page.getByRole('table', { name: 'Evidence sources and limitations' })).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(4);
  await expect(page.getByRole('heading', { name: 'Before you decide' })).toBeVisible();
  const references = page.locator('#primary-references');
  await expect(references.getByRole('heading', { name: 'Further reading' })).toBeVisible();
  await expect(references.getByRole('link')).toHaveCount(publicResource('rdap-vs-whois')!.references.length);
  await expect(references.getByRole('link', { name: /IETF RFC 3912: WHOIS protocol/u })).toHaveAttribute('href', 'https://www.rfc-editor.org/rfc/rfc3912');
  await expect(page.getByRole('link', { name: 'Inspect fictional registration evidence', exact: true })).toHaveAttribute('href', '/demo');
  await expect(page.getByRole('link', { name: 'Read the technical guide' })).toHaveAttribute(
    'href',
    'https://github.com/slicedearth/whoisleuth/blob/main/docs/registry-data-contract.md',
  );
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(breadcrumb.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
  await expect(breadcrumb.getByRole('link', { name: 'Resources' })).toHaveAttribute('href', '/resources');
  await expect(breadcrumb.locator(':scope > span').last()).toHaveText('RDAP versus WHOIS');
  await expect(breadcrumb).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 320, height: 700 });
  await page.reload();
  const action = page.getByRole('link', { name: 'Inspect fictional registration evidence', exact: true });
  await expect(action).toBeVisible();
  const lines = await action.evaluate(async element => {
    await document.fonts.ready;
    const box = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].filter(line => line.width > 0).map(line => ({
      offset: Math.abs(line.left + line.width / 2 - (box.left + box.width / 2)),
      inset: Math.min(line.top - box.top, box.bottom - line.bottom),
    }));
  });
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) {
    expect(line.offset).toBeLessThanOrEqual(1);
    expect(line.inset).toBeGreaterThanOrEqual(5);
  }
  const evidenceTable = page.getByRole('table', { name: 'Evidence sources and limitations' });
  await expect(evidenceTable).toBeVisible();
  await expect(evidenceTable.getByRole('columnheader')).toHaveText(['Source', 'Useful for', 'Important limit']);
  await expect(evidenceTable.getByRole('row').nth(1).locator('.mobile-column-label')).toHaveText(['Source', 'Useful for', 'Important limit']);
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    await evidenceTable.scrollIntoViewIfNeeded();
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`resource-table-${theme}.png`) });
  }
  await page.getByRole('button', { name: 'Browse documentation', exact: true }).click();
  const library = page.getByRole('dialog');
  await expect(library.getByRole('navigation', { name: 'Documentation' })).toBeVisible();
  await expect(library.locator('.page-sections')).toHaveCount(0);
  await library.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('.current-sections summary').click();
  await expect(page.locator('.current-sections details').getByRole('link')).toHaveCount(5);
  await page.locator('.current-sections summary').click();
  await expect(breadcrumb).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.goto('/resources/reporting-and-takedown-guidance');
  await expect(page.getByRole('heading', { name: 'Prepare an abuse or infringement report' })).toBeVisible();
  const reportingReferences = page.locator('#primary-references');
  await expect(reportingReferences.getByRole('heading', { name: 'Official reporting guidance' })).toBeVisible();
  await expect(reportingReferences).toContainText('verify the current reporting route, eligibility and disclosure terms');
  await expect(reportingReferences.getByRole('link')).toHaveCount(publicResource('reporting-and-takedown-guidance')!.references.length);
  await expect(reportingReferences.getByRole('link', { name: /Google Play: Review app or developer reporting/u })).toHaveAttribute('href', 'https://support.google.com/googleplay/answer/2853570?hl=en');
  await expect(reportingReferences.getByRole('link', { name: /Shopify: Choose a merchant abuse route/u })).toHaveAttribute('href', 'https://www.shopify.com/legal/tools/report-an-issue/report-a-merchant');
  await expect(reportingReferences.getByRole('link', { name: /TikTok report form/u })).toHaveAttribute('href', 'https://www.tiktok.com/legal/report/feedback');
  await expect(reportingReferences.getByRole('link', { name: /Telegram reporting guidance/u })).toHaveAttribute('href', /telegram\.org\/faq/iu);
  await expectNoHorizontalOverflow(page);
});

test('reference tools match file tasks, fictional answers and printable shortcuts', async ({ page }) => {
  await page.goto('/resources#files');
  const files = page.locator('#files');
  await expect(files.locator('article')).toHaveCount(6);
  await files.getByRole('button', { name:'Import', exact:true }).press('Enter');
  await expect(files.locator('article')).toHaveCount(2);
  await expect(files.locator('article')).toContainText(['Case JSON', 'Workspace backup']);
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Practice', exact: true }).click();
  const exercise = page.locator('#try-evidence');
  await expect(exercise.getByRole('status')).toContainText('Registered at the time');
  await exercise.locator('select').first().selectOption('unavailable');
  await exercise.locator('select').last().selectOption('answered');
  await expect(exercise.getByRole('status')).toContainText('Registration unknown. A page responded.');
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Reference', exact: true }).click();
  await expect(page.locator('#keys')).not.toHaveAttribute('open', '');
  await page.locator('#keys > summary').press('Enter');
  await page.getByLabel('Find a shortcut').fill('launcher');
  await expect(page.locator('#keys dt')).toHaveCount(4);
  await page.getByLabel('Find a shortcut').fill('CLI browser :');
  await expect(page.locator('#keys kbd')).toHaveText([':']);
  await page.evaluate(() => { window.print = () => window.dispatchEvent(new Event('beforeprint')); });
  await page.getByRole('button', { name:'Print listed shortcuts' }).click();
  await page.emulateMedia({media:'print'});
  await expect(page.locator('#keys dt').first()).toBeVisible();
  await expect(page.locator('#keys dd')).toContainText('local action');
  await expect(files).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.emulateMedia({media:'screen'});
  await expect(files).toBeVisible();
});

test('public guide explains tasks, result states, glossary terms, and common questions', async ({ page }) => {
  await page.goto('/resources');

  await expect(page.getByRole('heading', { name: 'What are you working with?' })).toBeVisible();
  await expect(page.locator('.page-sections')).toBeVisible();
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Workflows', exact: true }).click();
  const taskPaths = page.getByRole('region', { name: 'Common WHOISleuth tasks' });
  await expect(taskPaths).toBeVisible();
  const domain = taskPaths.locator('#inspect-one-domain');
  await expect(domain.locator('summary')).toContainText('Investigate a domain');
  await expect(domain).not.toHaveAttribute('open', '');
  await domain.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(domain).toHaveAttribute('open', '');
  const lookupStep = taskPaths
    .getByRole('list', { name: 'Investigate a domain steps' })
    .getByRole('link', { name: 'Lookup', exact: true });
  await expect(lookupStep).toHaveAttribute('href', '#tool-lookup');
  await lookupStep.click();
  await expect(page.locator('#tool-lookup')).toBeInViewport();
  await taskPaths.locator('#track-important-findings summary').click();
  const trackingPath = taskPaths.getByRole('list', { name: 'Continue a saved case steps' });
  const trackingSteps = trackingPath.getByRole('link');
  await expect(trackingSteps).toHaveCount(3);
  await expect(trackingSteps.nth(0)).toHaveAttribute('href', '#tool-cases-input');
  await expect(trackingSteps.nth(1)).toHaveAttribute('href', '#tool-monitor-result');
  await expect(trackingSteps.nth(2)).toHaveAttribute('href', '#tool-monitor-next');
  await trackingSteps.nth(2).click();
  await expect(page.locator('#tool-monitor-next')).toBeInViewport();
  await expect(page.locator('.goal-paths article')).toHaveCount(resourceGuideGoals.length);
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Practice', exact: true }).click();
  await page.getByRole('button', { name: 'Open offline practice' }).click();
  const practice = page.getByRole('region', { name: 'Try a guided analyst decision.' });
  await expect(practice).toBeVisible();
  await expect(practice.getByLabel('Practice scenario')).toHaveValue('brand-boundary-review');
  await practice.getByLabel('Review the official domain and trusted allowlists before generating candidates.').check();
  await expect(practice.getByText('Defensible choice')).toBeVisible();
  await expect(practice.getByRole('button', { name: 'Next decision' })).toBeEnabled();
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Workflows', exact: true }).click();
  const toolCards = page.locator('#tools .tool-guide details');
  const referenceCards = page.locator('#reference article');
  await expect(toolCards).toHaveCount(toolGuides.length);
  const cases = page.locator('#tool-cases');
  await cases.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(cases).toHaveAttribute('open', '');
  await expect(cases.locator('dl')).toContainText('Each case holds evidence');
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Reference', exact: true }).click();
  await expect(referenceCards).toHaveCount(referenceGuides.length);
  for (const guide of referenceGuides) {
    const link = referenceCards.getByRole('link', { name: guide.name, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', guide.href);
  }
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Workflows', exact: true }).click();
  await expect(page.locator('#tool-monitor')).toHaveAttribute('open', '');
  const monitorGuide = toolGuides.find(guide => guide.id === 'monitor');
  expect(monitorGuide).toBeDefined();
  await expect(page.locator('#tool-monitor-next')).toContainText(monitorGuide!.next);
  await expect(page.locator('#tool-monitor-next')).toContainText('Collection, response submission and control changes remain separate actions.');
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Read evidence', exact: true }).click();
  const resultLayout = page.getByRole('article', { name: 'Checks, disagreements and open questions' });
  await expect(resultLayout).toBeVisible();
  await expect(resultLayout.getByText('Shared infrastructure', { exact: true })).toBeVisible();
  await expect(resultLayout).toContainText('Choose Full report to read the sections together.');
  await expect(page.locator('.state-grid article')).toHaveCount(resultStates.length);
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Reference', exact: true }).click();
  await expect(page.locator('.glossary-grid > div')).toHaveCount(glossaryTerms.length);
  await page.locator('#glossary > summary').click();
  await expect(page.locator('.glossary-grid').getByText('DANE', { exact: true })).toBeVisible();
  await expect(page.locator('.glossary-grid').getByText('MTA-STS', { exact: true })).toBeVisible();
  await expect(page.locator('.glossary-grid').getByText('TLSA', { exact: true })).toBeVisible();
  await expect(page.locator('.glossary-grid').getByText('Browser-library advisory match', { exact: true })).toBeVisible();
  await expect(page.locator('.glossary-grid').getByText('HTTPS service binding', { exact: true })).toBeVisible();
  await expect(page.locator('.glossary-grid').getByText('PTR', { exact: true })).toBeVisible();
  await expect(page.locator('.glossary-grid').getByText('SOA', { exact: true })).toBeVisible();
  await expect(page.locator('.glossary-grid').getByText('Website profile snapshot', { exact: true })).toBeVisible();
  await expect(page.locator('.faq-list details')).toHaveCount(guideFaqs.length);

  await page.locator('#faq > summary').click();
  const [firstFaq] = guideFaqs;
  await page.getByText(firstFaq!.question, { exact: true }).click();
  await expect(page.getByText(firstFaq!.answer, { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Start here' }).click();
  await expect(page.getByRole('link', { name: 'Try this example', exact: true })).toHaveAttribute('href', '/demo');
  await expect(page.locator('.reference-actions').getByRole('link', { name: 'Open console' })).toHaveAttribute('href', '/dashboard');
  await expect(page.getByRole('link', { name: 'Sign in to investigate' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Workflows', exact: true }).click();
  await expect(cases.locator('dl')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('privacy policy offers concise section navigation at desktop and mobile widths', async ({ page }) => {
  await page.goto('/privacy');

  const sectionNavigation = page.getByRole('navigation', { name: 'Privacy policy sections' });
  await expect(sectionNavigation).toBeVisible();
  const headingIds = await page.locator('.policy h2[id]').evaluateAll((headings) => headings.map((heading) => heading.id));
  expect(headingIds.length).toBeGreaterThan(0);
  expect(new Set(headingIds).size).toBe(headingIds.length);
  await expect(sectionNavigation.getByRole('link')).toHaveCount(headingIds.length);
  const indexedIds = await sectionNavigation.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')?.slice(1)));
  expect(indexedIds).toEqual(headingIds);
  const topics = await page.locator('.policy h3[id]').evaluateAll(nodes => nodes.map(node => node.id));
  expect(topics.length).toBeGreaterThan(0);
  expect(new Set([...topics, ...headingIds]).size).toBe(topics.length + headingIds.length);
  expect(await page.locator('.policy details nav a').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('href')?.slice(1)))).toEqual(topics);
  const security = sectionNavigation.getByRole('link', { name: 'Security' });
  await expect(security).toHaveAttribute('href', '#privacy-security');
  await security.click();
  await expect(page.locator('#privacy-security')).toBeInViewport();

  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/privacy');
  await expect(sectionNavigation).toBeVisible();
  await sectionNavigation.getByRole('link', { name: 'Hosted and third-party processing' }).click();
  await expect(page.getByRole('heading', { name: /hosted and third-party processing/iu })).toBeInViewport();
  await page.locator('#privacy-network + details summary').click();
  await page.getByRole('link', { name: 'Optional providers and source files' }).click();
  await expect(page.locator('#privacy-providers')).toBeInViewport();
  expect(await sectionNavigation.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await expectNoHorizontalOverflow(page);
});

test('the policy opens with an index by task that leads to the governing section', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/privacy');
  const index = page.getByRole('region', { name: 'Find your task', exact: true });
  const rows = index.getByRole('listitem');
  await expect(index.getByRole('heading', { level: 3 })).toHaveCount(await rows.count());
  for (const row of await rows.all()) {
    await expect(row.getByRole('term')).toHaveText(['Sent', 'Kept']);
    const target = await row.getByRole('link').getAttribute('href');
    await expect(page.locator(`.policy ${target}`)).toHaveCount(1);
  }
  await expect(rows.filter({ hasText: 'Review a link, message or file' })).toContainText('Links are not opened');
  await rows.filter({ hasText: 'Back up or restore' }).getByRole('link').press('Enter');
  await expect(page).toHaveURL(/#privacy-backups$/u);
  await expect(page.locator('#privacy-backups')).toBeInViewport();
  await expectNoHorizontalOverflow(page);
});

test('CLI task routes open folded detail in place, and printing includes all of it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/cli');
  const routes = page.getByRole('navigation', { name: 'Other tasks', exact: true });
  for (const link of await routes.getByRole('link').all()) {
    const href = (await link.getAttribute('href'))!;
    if (href.startsWith('#')) await expect(page.locator(href)).toHaveCount(1);
  }
  const caseTasks = page.locator('#task-group-respond');
  const command = page.locator('details').filter({ has: caseTasks }).locator('code').first();
  await expect(caseTasks).toBeHidden();
  await expect(command).toBeHidden();
  await routes.getByRole('link', { name: 'Update a local Case file', exact: true }).press('Enter');
  await expect(caseTasks).toBeVisible();
  await expect(command).toBeVisible();
  await expect(caseTasks).toBeInViewport();
  await page.goBack();
  await expect(page).toHaveURL(/\/cli$/u);
  // Every folded section opens for paper and returns to how the reader left it.
  const folded = page.locator('.reference-document details:not([open])'), closed = await folded.count();
  expect(closed).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(folded).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(folded).toHaveCount(closed);
});

test('homepage and guide remain usable on a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });

  await page.goto('/');
  await expect(page.locator('.hero-kicker')).toBeVisible();
  await expect(page.locator('.hero-kicker')).toHaveText('Domain intelligence console');
  await expect(page.locator('.public-brand small')).toHaveCount(1);
  await expect(page.locator('.public-brand small')).toBeHidden();
  await expect(page.locator('.hero .mark')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Fictional name comparison' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.goto('/resources');
  await page.getByRole('button', { name: 'Browse documentation', exact: true }).click();
  const library = page.getByRole('dialog');
  await expect(library.getByRole('link', { name: 'Methodology', exact: true })).toBeVisible();
  await expect(library.getByRole('link', { name: 'Choose the right tool', exact: true })).toHaveCount(0);
  await library.getByRole('button', { name: 'Close', exact: true }).click();
  const resourceSections = page.locator('.current-sections details');
  await resourceSections.locator('summary').click();
  await expect(resourceSections.getByRole('link', { name: 'Evidence guides', exact: true })).toHaveAttribute('href', '#topics');
  await expect(resourceSections.getByRole('link', { name: 'Choose the right tool', exact: true })).toHaveAttribute('href', '#tools');
  await expect(resourceSections.getByRole('link', { name: 'Practise with fictional evidence', exact: true })).toHaveAttribute('href', '#practice');
  await expect(resourceSections.getByRole('link', { name: 'Product and source references', exact: true })).toHaveAttribute('href', '#reference');
  await resourceSections.locator('summary').click();
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Workflows', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Common WHOISleuth tasks' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Reference', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Domain investigation terms' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Read evidence', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Checks, disagreements and open questions' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('public starting points keep guide and fictional practice navigation separate from saved work', async ({ page }, testInfo) => {
  await page.context().clearCookies();
  const collectionRequests: string[] = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(pathname)) collectionRequests.push(pathname);
  });
  await page.addInitScript(() => {
    const scope = window as unknown as { guideStorageAttempts: number };
    scope.guideStorageAttempts = 0;
    Object.defineProperty(indexedDB, 'open', { value: () => { scope.guideStorageAttempts++; throw new Error('Public starting points must not open saved work'); } });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const pathname of ['/', '/resources']) {
    await page.goto(pathname);
    if (pathname === '/') {
      const example = page.getByRole('link', { name: 'Explore the demo', exact: true });
      await expect(example).toHaveAttribute('href', '/demo');
      await example.focus();
      await example.press('Enter');
      await expect(page).toHaveURL('/demo');
      await expect(page.getByRole('button', { name: 'Inspect suspicious domain', exact: true })).toBeEnabled();
      expect(await page.evaluate(() => (window as unknown as { guideStorageAttempts: number }).guideStorageAttempts)).toBe(0);
      await page.goto('/');
    }
    if (pathname === '/resources') {
      await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Workflows', exact: true }).click();
    }
    const paths = page.getByRole('region', { name: pathname === '/' ? 'WHOISleuth investigation paths' : 'Common WHOISleuth tasks', exact: true });
    const goals = pathname === '/' ? publicGuideGoals : resourceGuideGoals;
    await expect(paths.getByRole('article')).toHaveCount(goals.length);
    for (const goal of goals) {
      const card = paths.getByRole('article', { name: goal.title, exact: true });
      if (pathname === '/resources') {
        const disclosure = card.locator('details');
        await expect(disclosure).toHaveAttribute('id', goal.id);
        await expect(disclosure.locator('summary svg')).toHaveAttribute('data-sketch', goal.scene);
        await expect(disclosure).not.toHaveAttribute('open', '');
        await disclosure.locator('summary').click();
        await expect(disclosure).toHaveAttribute('open', '');
      }
      await expect(card).toContainText(goal.requirements);
      await expect(card.getByRole('link', { name: goal.example.label })).toHaveAttribute('href', goal.example.href);
    }
    for (const density of ['comfortable', 'compact'] as const) {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.getByRole('button', { name: /^Colour theme,/u }).click();
      await page.getByLabel('Reading density').selectOption(density);
      await page.getByLabel('Reading density').press('Escape');
      await expect(page.locator('html')).toHaveAttribute('data-density', density);
      for (const theme of ['light', 'dark'] as const) {
        await useTheme(page, theme);
        for (const [width, height] of [[320, 700], [390, 844], [1024, 768], [1280, 720]] as const) {
          await page.setViewportSize({ width, height });
          await expectNoHorizontalOverflow(page);
          if (pathname === '/') {
            const comparison = page.locator('.frame-path strong').first();
            await expect(comparison).toHaveText('exampleshop.example');
            const lines = await comparison.evaluate(el => {
              const range = document.createRange();
              range.selectNodeContents(el);
              return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
            });
            expect(lines).toBe(1);
          }
          const links = paths.getByRole('link');
          await links.nth(1).focus(); await page.keyboard.press('Shift+Tab');
          await expectFocusedResultsVisible(page, links.first(), links.first());
          expect((await new AxeBuilder({ page }).include('.goal-paths').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
          if ((width === 320 || width === 1280) && captureVisualEvidenceEnabled()) {
            const name = `${pathname === '/' ? 'home' : 'resources'}-${density}-${theme}-${width}`;
            await page.screenshot({ path: testInfo.outputPath(`starting-points-${name}-viewport.png`) });
            await paths.screenshot({ path: testInfo.outputPath(`starting-points-${name}.png`) });
          }
        }
      }
    }
    expect(await page.evaluate(() => (window as unknown as { guideStorageAttempts: number }).guideStorageAttempts)).toBe(0);
  }
  const messageGuide = page.locator('#review-a-message');
  await messageGuide.getByRole('link', { name: 'Supply material', exact: true }).click();
  await expect(page.locator('#tool-lookup')).toHaveAttribute('open', '');
  await expect(page.locator('#tool-lookup-input')).toBeInViewport();
  await page.goBack();
  await messageGuide.getByRole('link', { name: 'Fictional message review', exact: true }).click();
  await expect(page).toHaveURL(/\/demo\?practice=email-only#case-practice$/u);
  const practiceScenario = page.getByRole('combobox', { name: 'Practice scenario', exact: true });
  await expect(practiceScenario).toBeVisible();
  await expect(practiceScenario).toHaveValue('email-only');
  expect(await page.evaluate(() => (window as unknown as { guideStorageAttempts: number }).guideStorageAttempts)).toBe(0);
  expect(collectionRequests).toEqual([]);
});

test('resource task links open the intended instructions and preserve the other choices', async ({ page }) => {
  await page.goto('/resources#review-a-message');
  const tasks = page.getByRole('region', { name: 'Common WHOISleuth tasks' });
  await expect(tasks.locator('summary')).toHaveCount(resourceGuideGoals.length);
  await expect(tasks.locator('details[open]')).toHaveAttribute('id', 'review-a-message');
  await expect(tasks.getByRole('link', { name: 'Supply material', exact: true })).toBeVisible();
  await tasks.locator('#review-a-message summary').click();
  await expect(tasks.locator('details[open]')).toHaveCount(0);
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const sizes = await tasks.locator('summary svg').evaluateAll(elements => elements.map(element => {
      const {width, height} = element.getBoundingClientRect();
      return {width, height};
    }));
    expect(sizes).toHaveLength(resourceGuideGoals.length);
    expect(sizes.every(size => size.width >= 50 && size.height >= 28 && size.width === sizes[0]?.width)).toBe(true);
    await expectNoHorizontalOverflow(page);
  }
});

test('a returning reader reaches each monitoring answer and the reporting guide by keyboard', async ({ page }) => {
  await page.goto('/resources');
  await page.getByRole('navigation', { name: 'Resource directory' }).getByRole('link', { name: 'Workflows', exact: true }).click();
  const tasks = page.getByRole('region', { name: 'Common WHOISleuth tasks' });
  const changes = tasks.locator('#see-what-changed');
  await changes.locator('summary').press('Enter');
  await changes.getByRole('link', { name: 'Know when checks ran', exact: true }).press('Enter');
  const checks = page.locator('#question-when-do-monitoring-checks-run');
  await expect(page.locator('#faq')).toHaveAttribute('open', '');
  await expect(checks).toHaveAttribute('open', '');
  await expect(checks).toBeInViewport();
  await expect(checks).toContainText('shown as a gap, not as no change');
  await page.goBack();
  await tasks.locator('#report-a-harmful-site summary').press('Enter');
  await tasks.getByRole('link', { name: 'Follow the reporting guide', exact: true }).press('Enter');
  await expect(page).toHaveURL('/resources/reporting-and-takedown-guidance');
  await page.goto('/resources#reference-registry-support');
  await page.locator('#reference-registry-support').getByRole('link', { name: 'Registry support', exact: true }).click();
  await expect(page).toHaveURL('/coverage');
});

test('public footer links remain reachable without overlap on mobile', async ({ page }) => {
  for (const width of [320, 390, 412]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const footer = page.locator('footer.site-footer');
    const links = footer.locator('.footer-links a');
    await expect(footer).toBeVisible();
    for (const [label, href] of [['Privacy', '/privacy'], ['Terms', '/terms'], ['Request policy', '/request-policy'], ['Contact', '/contact']] as const) {
      await expect(footer.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', href);
    }
    await expect(links).toHaveCount(5);
    const layout = await links.evaluateAll((elements) => elements.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height, href: element.getAttribute('href') };
    }));
    expect(new Set(layout.map(link => link.href)).size).toBe(5);
    expect(layout.every(link => link.height >= 44 && link.x >= 0 && link.x + link.width <= width)).toBe(true);
    for (const [index, link] of layout.entries()) {
      for (const other of layout.slice(index + 1)) {
        const overlaps = Math.min(link.x + link.width, other.x + other.width) > Math.max(link.x, other.x)
          && Math.min(link.y + link.height, other.y + other.height) > Math.max(link.y, other.y);
        expect(overlaps).toBe(false);
      }
    }
    await expectNoHorizontalOverflow(page);
  }
});

test('authenticated console groups its public reference without duplicating Ctrl+K', async ({ page }) => {
  await page.goto('/lookup');
  await expect(page.locator('header.site-header').getByText('Domain intelligence console', { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible();
  const reference = page.getByRole('navigation', { name: 'Reference' });
  await expect(reference.getByRole('link')).toHaveCount(3);
  await expect(reference.getByRole('link', { name: /^Public homepage/u })).toHaveAttribute('href', '/');
  await expect(reference.getByRole('link', { name: /Registry support/ })).toHaveAttribute('href', '/registry-support');
  await expect(reference.getByRole('link', { name: /Registry support/ })).not.toHaveAttribute('target', '_blank');

  await expect(page.getByRole('navigation', { name: 'Public site' })).toHaveCount(0);
  const resources = reference.getByRole('link', { name: /Resources/ });
  await expect(resources).toHaveAttribute('href', '/resources');
  await expect(resources).toHaveAttribute('target', '_blank');
  await expect(resources).toHaveAttribute('rel', 'noopener noreferrer');
  await page.locator('#query').fill('preserved-console-state.example');
  const resourcesPagePromise = page.waitForEvent('popup');
  await resources.click();
  const resourcesPage = await resourcesPagePromise;
  await resourcesPage.waitForLoadState('domcontentloaded');
  await expect(resourcesPage).toHaveURL(/\/resources$/u);
  await expect(page).toHaveURL(/\/lookup$/u);
  await expect(page.locator('#query')).toHaveValue('preserved-console-state.example');
  await resourcesPage.close();
  await expect(page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name: /Registry support/ })).toHaveCount(0);
});

test('legacy guide links redirect to the consolidated Resources hub', async ({ page }) => {
  await page.goto('/guide');
  await expect(page).toHaveURL('/resources');
  await expect(page.getByRole('heading', { name: 'What are you working with?' })).toBeVisible();
});
