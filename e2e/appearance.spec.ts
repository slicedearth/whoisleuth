import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import type { Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expectNoHorizontalOverflow, useTheme } from './helpers';

test('minimal decoration exposes measurable contrast on plain reference surfaces', async ({ page }, testInfo) => {
  await page.goto('/resources');
  await page.getByRole('button', { name: /^Colour theme,/u }).click();
  await page.getByLabel('Decorative effects').uncheck();
  await page.getByLabel('Reading density').press('Escape');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1280, 3840]) {
      await page.setViewportSize({ width, height: width === 320 ? 700 : 1080 });
      await page.goto('/resources#tasks');
      await expect(page.locator('body')).toHaveCSS('background-image', 'none');
      const paths = page.locator('.goal-paths article');
      await expect(paths.first()).toBeVisible();
      const images = await paths.evaluateAll(elements => elements.map(element => getComputedStyle(element).backgroundImage));
      expect(images.length).toBeGreaterThan(0);
      expect(images.every(image => image === 'none')).toBe(true);
      // Contrast must be measurable against the rendered surface, including
      // transparent items that inherit it; an opaque card is not a contract.
      const contrast = await new AxeBuilder({ page }).include('.reference-heading').include('.goal-paths').withRules(['color-contrast']).analyze();
      await testInfo.attach(`plain-contrast-${theme}-${width}.json`, { body: JSON.stringify({ passes: contrast.passes, incomplete: contrast.incomplete, violations: contrast.violations }), contentType: 'application/json' });
      expect(contrast.violations).toEqual([]);
      expect(contrast.incomplete).toEqual([]);
      expect(contrast.passes.length).toBeGreaterThan(0);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`plain-reference-${theme}-${width}.png`) }); }
    }
  }
});

test('minimal effects preserve the disabled state of the Dashboard action', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('whoisleuth:appearance:v1', 'comfortable:minimal'));
  await page.goto('/dashboard');
  await expect(page.locator('html')).toHaveAttribute('data-effects', 'minimal');
  const button = page.getByRole('button', { name: 'Open Lookup', exact: true });
  const target = page.locator('#dashboard-target');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await expect(button).toBeDisabled();
    const disabled = await button.evaluate(element => getComputedStyle(element).backgroundColor);
    await target.fill('sample.example');
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveCSS('background-color', disabled);
    await target.clear();
    await expect(button).toHaveCSS('background-color', disabled);
  }
});

test('the Dashboard hands off the selected depth without collecting', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/lookup**', async route => { requests++; await route.abort(); });
  await page.goto('/dashboard');
  await page.getByRole('radio', { name: 'Deep', exact:true }).check();
  await page.locator('#dashboard-target').fill('sample.example');
  await page.locator('#dashboard-target').press('Enter');
  await expect(page.locator('#query')).toHaveValue('sample.example');
  await expect(page.getByRole('radio', { name:'Deep', exact:true })).toBeChecked();
  await expect(page.getByRole('button', {name:'Run lookup'})).toBeEnabled();
  await page.getByRole('button', { name: 'Request plan', exact: true }).click();
  await expect(page.locator('.collection-preflight')).toBeVisible();
  expect(requests).toBe(0);
});

test('Dashboard keeps URL details out of Lookup navigation, history and reload requests', async ({ page }) => {
  const marker = 'private-dashboard-fixture';
  const unexpected: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/lookup' || request.url().includes(marker) || request.postData()?.includes(marker)) {
      unexpected.push(url.pathname);
    }
  });
  await page.goto('/dashboard');
  const target = page.locator('#dashboard-target');
  await target.fill(`https://${marker}@sample.example/`);
  await target.press('Enter');
  await expect(page.locator('#dashboard-target-error')).toContainText('without credentials');
  const authority = [...Array(4).fill('a'.repeat(59)), 'example'].join('.');
  const insert = async (value: string) => {
    await target.fill('');
    await page.keyboard.insertText(value);
    await target.press('Enter');
  };
  await insert(`https://${'a'.repeat(260)}@sample.example/`);
  await expect(page.locator('#dashboard-target-error')).toContainText('without credentials');
  await insert(`https://sample.example/${'a'.repeat(4096)}`);
  await expect(page.locator('#dashboard-target-error')).toContainText('at most 4096');
  await expect(target).toHaveValue('');
  await insert(`https://${authority}/${marker}`);
  await expect(page).toHaveURL(`/lookup?q=${authority}&depth=fast`);
  await page.goBack();
  await expect(target).toBeVisible();
  for (const depth of ['Fast', 'Deep']) {
    await page.getByRole('radio', { name: depth, exact: true }).check();
    await target.fill(`https://sample.example:8443/${marker}?${marker}#${marker}`);
    await target.press('Enter');
    const path = `/lookup?q=sample.example&depth=${depth.toLowerCase()}`;
    await expect(page).toHaveURL(path);
    await page.reload();
    await expect(page.locator('#query')).toHaveValue('sample.example');
    await page.goBack();
    await expect(target).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(path);
    await page.goBack();
  }
  expect(unexpected).toEqual([]);
});

test('reading preferences persist without touching saved work and synchronise between tabs', async ({ page }) => {
  await page.goto('/resources');
  const trigger = page.getByRole('button', { name: /^Colour theme,/u });
  await trigger.click();
  await page.getByLabel('Reading density').selectOption('compact');
  await page.getByLabel('Decorative effects').uncheck();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('html')).toHaveAttribute('data-effects', 'minimal');
  await page.getByLabel('Reading density').press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Appearance' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('html')).toHaveAttribute('data-effects', 'minimal');
  const other = await page.context().newPage();
  try {
    await other.goto('/cli');
    await expect(other.locator('html')).toHaveAttribute('data-density', 'compact');
    await trigger.click();
    await page.getByLabel('Reading density').selectOption('spacious');
    await expect(other.locator('html')).toHaveAttribute('data-density', 'spacious');
    expect(await page.evaluate(() => localStorage.getItem('whoisleuth:appearance:v1'))).toBe('spacious:minimal');
    await page.getByLabel('Reading density').selectOption('comfortable');
    await expect(other.locator('html')).toHaveAttribute('data-density', 'comfortable');
    expect(await page.evaluate(() => localStorage.getItem('whoisleuth:appearance:v1'))).toBe('comfortable:minimal');
    await page.getByLabel('Terminal-style headers', { exact: true }).check();
    await expect(other.locator('html')).toHaveAttribute('data-console-style', 'terminal');
    await expect(other.locator('html')).toHaveAttribute('data-effects', 'minimal');
  } finally { await other.close(); }
});

test('the blocking appearance initialiser works before application hydration', { tag: '@timing-sensitive' }, async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('whoisleuth:appearance:v1', 'compact:minimal:terminal');
    localStorage.setItem('whoisleuth:theme:v1', 'light');
  });
  for (const [path, width] of [['/resources', 1280], ['/methodology', 320]] as const) {
    await page.setViewportSize({ width, height: 720 });
    let release = () => {}, requested = 0;
    const held = new Promise<void>(resolve => { release = resolve; });
    const pattern = '**/_app/immutable/**/*.js';
    const holdScript = async (route: Route) => { requested += 1; await held; await route.fallback(); };
    await page.route(pattern, holdScript);
    try {
      await page.goto(path, { waitUntil: 'commit' });
      await expect.poll(() => requested).toBeGreaterThan(0);
      await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
      await expect(page.locator('html')).toHaveAttribute('data-effects', 'minimal');
      await expect(page.locator('html')).toHaveAttribute('data-console-style', 'terminal');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.locator('main h1')).toBeVisible();
      const trigger = page.getByRole('button', { name: 'Colour theme, System selected' });
      await expect(trigger).toBeVisible();
      // Script delivery is held, so this is a stable prerendered state rather
      // than a timing-based wait for the control to become interactive.
      expect(await trigger.isDisabled()).toBe(true);
    } finally { release(); }
    const trigger = page.getByRole('button', { name: /^Colour theme,/u });
    await expect(trigger).toBeEnabled();
    await expect(trigger).toHaveAccessibleName('Colour theme, Light selected');
    await page.unroute(pattern, holdScript);
    await trigger.click();
    await page.getByRole('option', { name: 'Dark theme', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'dark');
    await expect(trigger).toBeFocused();
    await trigger.press('ArrowDown');
    const dark = page.getByRole('option', { name: 'Dark theme', exact: true });
    await expect(dark).toBeFocused(); await dark.press('ArrowDown');
    const light = page.getByRole('option', { name: 'Light theme', exact: true });
    await expect(light).toBeFocused(); await light.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'light');
    await expect(trigger).toBeFocused();
  }
});

test('appearance controls remain usable at narrow and wide widths in both themes', async ({ page }, testInfo) => {
  await page.goto('/resources');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280, 1920, 2560, 3840]) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      const trigger = page.getByRole('button', { name: /^Colour theme,/u });
      await trigger.click();
      const panel = page.getByRole('dialog', { name: 'Appearance' });
      await expect(panel).toBeVisible();
      const box = await panel.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      await expect(page.getByLabel('Reading density')).toBeInViewport();
      await expect(page.getByLabel('Decorative effects')).toBeInViewport();
      await expect(page.getByLabel('Terminal-style headers', { exact: true })).toBeInViewport();
      await expectNoHorizontalOverflow(page);
      if (width === 390 || width === 1920) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`appearance-${theme}-${width}.png`) }); }
      await page.getByLabel('Reading density').press('Escape');
      await expect(trigger).toBeFocused();
    }
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`public reading surfaces remain usable from phones to wide desktops in ${theme}`, async ({ page }, testInfo) => {
    await useTheme(page, theme);
    for (const width of [320, 390, 768, 1024, 1280, 1920, 2560, 3840]) {
      await page.setViewportSize({ width, height: width === 320 ? 700 : width === 390 ? 844 : width < 1280 ? 768 : width === 1280 ? 720 : 1080 });
      for (const path of ['/', '/resources', '/cli#command-lookup', '/resources/lookalike-domain-checker']) {
        await page.goto(path);
        await expect(page.locator('main h1')).toHaveCount(1);
        if (path.includes('#')) await expect(page.locator('[data-command-detail="lookup"]')).toBeInViewport();
        else await expect(page.locator('main h1')).toBeInViewport();
        await expectNoHorizontalOverflow(page);
        if ([320, 1280, 3840].includes(width)) if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`reading-${theme}-${width}-${path.replace(/[^a-z]+/gu, '-')}.png`) }); }
      }
    }
  });
}
