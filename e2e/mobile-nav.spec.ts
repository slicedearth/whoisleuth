import { expect, test } from './fixtures';
import { boundingBox, expectNoHorizontalOverflow, expectVersionedSourceLink, useTheme } from './helpers';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';

const VIEWPORTS = [
  { label: '320x640', width: 320, height: 640 },
  { label: '368x720', width: 368, height: 720 },
  { label: '390x568', width: 390, height: 568 },
  { label: '390x844', width: 390, height: 844 },
  { label: '416x844', width: 416, height: 844 },
  { label: '430x844', width: 430, height: 844 },
  { label: '600x844', width: 600, height: 844 },
  { label: '601x844', width: 601, height: 844 },
];


for (const viewport of VIEWPORTS) {
  test.describe(`mobile navigation @ ${viewport.label}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('header keeps sign out accessible while the drawer opens without overflow', async ({ page, browserName }, testInfo) => {
      await page.goto('/lookup');

      // Wait for the authenticated shell before checking the single wordmark.
      await expect(page.locator('.shell > header strong', { hasText: 'WHOISleuth' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'WHOISleuth Dashboard' })).toHaveAttribute('href', '/dashboard');
      const headerWordmark = page.locator('.shell > header > a strong');
      expect(await headerWordmark.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      const visibleBrandCount = await page
        .locator('strong', { hasText: 'WHOISleuth' })
        .evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent !== null).length);
      expect(visibleBrandCount).toBe(1);

      const header = page.locator('.shell > header');
      const signOutButton = header.getByRole('button', { name: 'Sign out' });
      const workspace = header.getByRole('button', { name: /^Workspace: /u });
      const settings = page.getByRole('dialog', { name: 'Workspace', exact: true });
      const bar = page.getByRole('navigation', { name: 'Main destinations' });
      for (const theme of ['light', 'dark'] as const) {
        await useTheme(page, theme);
        await page.evaluate(() => document.fonts.ready);
        await expect(header.getByRole('link', { name: 'WHOISleuth Dashboard', exact: true })).toBeVisible();
        await expect(workspace).toBeVisible();
        await expect(workspace).toHaveAccessibleName('Workspace: Default');
        const workspaceLabel = workspace.getByText('Workspace', { exact: true });
        const workspaceIcon = workspace.locator('[data-icon="workspace"]');
        if (viewport.width <= 480) {
          await expect(workspaceIcon).toBeVisible();
          await expect(workspaceLabel).toBeHidden();
        } else {
          await expect(workspaceLabel).toBeVisible();
          await expect(workspaceIcon).toBeHidden();
        }
        await workspace.press('Enter');
        await expect(settings.getByRole('note', { name: 'Backend', exact: true })).toBeVisible();
        await expect(settings.getByRole('note', { name: 'Active workspace' })).toContainText('Default');
      await expect(settings.getByRole('link', { name: /Public homepage/u })).toHaveCount(0);
        await expectNoHorizontalOverflow(page);
      const backup = settings.getByRole('link', { name: 'Backup and restore', exact: true });
      await expect(backup).toHaveCSS('text-decoration-line', 'underline');
      const reading = settings.getByRole('button', { name: 'Reading mode', exact: true });
      await expect(reading).toHaveAccessibleDescription(/Hide workspace controls/u);
        await page.keyboard.press('Escape');
        await expect(workspace).toBeFocused();
        await expect(header.getByRole('button', { name: 'Search console navigation', exact: true })).toBeVisible();
        await expect(signOutButton).toBeVisible();
        await expect(bar.getByRole('button', { name: 'More destinations' })).toBeVisible();
        const destinations = bar.getByRole('link');
        await expect(destinations).toHaveText(['Dashboard', 'Lookup', 'Bulk', 'Cases']);
        await expect(bar.getByRole('link', { name: 'Lookup', exact: true })).toHaveAttribute('aria-current', 'page');
        const controls = header.locator('a:visible, button:visible');
        const boxes = await controls.evaluateAll(elements => elements.map(element => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        }));
        const bounds = await boundingBox(header);
        for (const [index, box] of boxes.entries()) {
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(bounds.x);
          expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
          expect(Math.abs(box.y + box.height / 2 - (bounds.y + bounds.height / 2))).toBeLessThanOrEqual(1);
          expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height);
          for (const other of boxes.slice(index + 1)) {
            const overlap = Math.min(box.x + box.width, other.x + other.width) > Math.max(box.x, other.x)
              && Math.min(box.y + box.height, other.y + other.height) > Math.max(box.y, other.y);
            expect(overlap).toBe(false);
          }
        }
        await expectNoHorizontalOverflow(page);
        if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`private-header-${theme}-${viewport.label}.png`) });
      }
      await expect(signOutButton).toBeVisible();
      await expect(signOutButton).toBeEnabled();
      await expect(signOutButton).toHaveCSS('white-space', 'nowrap');
      await expect(page.locator('#console-navigation').getByRole('button', { name: 'Sign out' })).toHaveCount(0);

      const shell = page.locator('.shell');
      const toggle = bar.locator('button');
      await expect(toggle).toHaveAccessibleName('More destinations');
      const drawer = page.locator('#console-navigation');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle.locator('[data-icon="menu"]')).toBeVisible();
      await expect(shell).not.toHaveClass(/open/);
      await expect(drawer).toHaveCSS('visibility', 'hidden');

      await toggle.focus();
      for (let index = 0; index < 12; index += 1) {
        await page.keyboard.press('Tab');
        expect(await drawer.evaluate((element) => element.contains(document.activeElement))).toBe(false);
      }

      const menuBox = await boundingBox(toggle);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(shell).toHaveClass(/open/);
      await expect(drawer).toHaveCSS('visibility', 'visible');
    const homepage = page.getByRole('navigation', { name: 'Reference', exact: true }).getByRole('link', { name: /^Public homepage/u });
    await expect(homepage).toHaveAttribute('href', '/');
    await expect(homepage).toHaveAttribute('target', '_blank');
    await expect(homepage).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(homepage).toBeVisible();
      await expect(page.locator('#main-content')).toHaveAttribute('inert', '');

      const closeButton = bar.getByRole('button', { name: 'Close navigation', exact: true });
      await expect(closeButton).toBeFocused();
      await expect(closeButton.locator('[data-icon="close"]')).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Close navigation', exact: true })).toHaveCount(0);
      expect(await boundingBox(closeButton)).toEqual(menuBox);
      await closeButton.hover();
      // The drawer covers page content, so it must be opaque and the header
      // toggle must stay reachable while it is open.
      expect(await drawer.evaluate((element) => {
        const match = getComputedStyle(element).backgroundColor.match(/rgba?\(([^)]+)\)/u);
        return match ? Number(match[1]!.split(',')[3] ?? 1) : 0;
      })).toBe(1);
      // macOS WebKit uses Option+Tab to include links and buttons in the tab order.
      const tabModifier = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
      await page.keyboard.press(`${tabModifier}Tab`);
      expect(await drawer.evaluate(element => element.contains(document.activeElement))).toBe(true);
      await page.keyboard.press(`${tabModifier}Shift+Tab`);
      await expect(closeButton).toBeFocused();
      if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`private-drawer-dark-${viewport.label}.png`), animations: 'disabled' });

      const lastDrawerControl = drawer.locator('a[href], button:not([disabled])').last();
      const headerBrand = page.locator('.shell > header > a');
      await lastDrawerControl.focus();
      await page.keyboard.press('Tab');
      await expect(headerBrand).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(lastDrawerControl).toBeFocused();

      const drawerBox = await boundingBox(drawer);
      // Fits the dynamic viewport height and scrolls internally rather than
      // pushing content (or itself) past the bottom edge.
      expect(drawerBox.height).toBeLessThanOrEqual(viewport.height + 1);
      await expect(drawer).toHaveCSS('overflow-y', 'auto');
      const dock = await boundingBox(bar);
      expect(drawerBox.y + drawerBox.height).toBeLessThanOrEqual(dock.y + 2);
      expect(dock.y + dock.height).toBeCloseTo(viewport.height, 0);
      expect(dock.height).toBeGreaterThanOrEqual(58);

      if (viewport.width === 320) {
        // A larger safe area can change the dock height while the drawer is open.
        await bar.evaluate(element => { element.style.paddingBottom = '24px'; });
        const enlarged = await boundingBox(bar);
        expect(enlarged.height).toBeGreaterThan(dock.height);
        await expect.poll(async () => {
          const box = await boundingBox(drawer);
          return box.y + box.height;
        }).toBeLessThanOrEqual(enlarged.y + 2);
        await bar.evaluate(element => { element.style.removeProperty('padding-bottom'); });
      }

      await expect(page.locator('a[href="/privacy"]')).toHaveCount(1);
      await expect(page.getByRole('link', { name: 'Privacy' })).toHaveCount(0);

      // hover() performs the same occlusion/actionability checks Playwright
      // runs before a click, proving this is a real, unobstructed pointer
      // target rather than just a present-but-covered DOM node.
      await signOutButton.hover();

      const signOutBox = await boundingBox(signOutButton);
      expect(signOutBox.width).toBeGreaterThan(0);
      expect(signOutBox.height).toBeGreaterThan(0);
      const headerBox = await boundingBox(header);
      expect(signOutBox.y).toBeGreaterThanOrEqual(headerBox.y);
      expect(signOutBox.y + signOutBox.height).toBeLessThanOrEqual(headerBox.y + headerBox.height + 1);

      await expectNoHorizontalOverflow(page);
      await closeButton.click();
      await expect(toggle.locator('[data-icon="menu"]')).toBeVisible();
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(drawer).toHaveCSS('visibility', 'hidden');
    });

  });
}

test('the 320px header separates the wordmark and keeps actions usable with enlarged text', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto('/lookup');
  const header = page.locator('.shell > header');
  const logo = header.getByRole('link', { name: 'WHOISleuth Dashboard', exact: true }).locator('svg');
  const search = header.getByRole('button', { name: 'Search console navigation', exact: true });
  const signOut = header.getByRole('button', { name: 'Sign out', exact: true });
  const workspace = header.getByRole('button', { name: /^Workspace: /u });
  await page.setViewportSize({ width: 320, height: 640 });

  for (const scale of [100, 150]) {
    await page.evaluate(percent => { document.documentElement.style.fontSize = `${percent}%`; }, scale);
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await page.evaluate(() => document.fonts.ready);
      await expect(signOut).toHaveAccessibleName('Sign out');
      await expect(signOut.locator('.sign-out-icon')).toBeVisible();
      const wordmark = await boundingBox(logo);
      const buttons = await Promise.all([boundingBox(workspace), boundingBox(search), boundingBox(signOut)]);
      expect(buttons[0].x - (wordmark.x + wordmark.width), 'space after the wordmark').toBeGreaterThanOrEqual(11.5);
      for (const [index, box] of buttons.entries()) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.y).toBeCloseTo(buttons[0].y);
        expect(box.x + box.width).toBeLessThanOrEqual(buttons[index + 1]?.x ?? 320);
      }
      if (captureVisualEvidenceEnabled()) await header.screenshot({ path: testInfo.outputPath(`private-header-${theme}-320-text-${scale}.png`) });
    }
  }
});

test('switching themes keeps the desktop wordmark and navigation in the same place', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/dashboard');
  const header = page.getByRole('banner');
  const logo = header.getByRole('link', { name: 'WHOISleuth Dashboard Domain intelligence console', exact: true });
  const navigation = page.locator('#console-navigation');
  const geometry = async () => {
    await expect(logo).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const [mark, rail, bar] = await Promise.all([boundingBox(logo), boundingBox(navigation), boundingBox(header)]);
    expect(rail.y).toBeCloseTo(bar.y + bar.height);
    return { mark, rail, bar };
  };
  await useTheme(page, 'light');
  const light = await geometry();
  await useTheme(page, 'dark');
  expect(await geometry()).toEqual(light);
});

test('the workspace bar stays aligned across layouts and the theme control fits above the fold', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 850 });
  const starts: number[] = [];
  for (const route of ['/dashboard', '/discover', '/lookup', '/brands']) {
    await page.goto(route);
    const identity = page.getByRole('button', { name: /^Workspace: /u });
    await expect(identity).toBeVisible();
    starts.push((await boundingBox(identity)).x);
    const sidebar = page.locator('#console-navigation');
    await expect(sidebar.getByRole('button', { name: /^Colour theme,/u })).toBeInViewport({ ratio: 1 });
    await expect(sidebar.getByRole('link', { name: /^Resources/u })).toBeInViewport({ ratio: 1 });
    expect(await sidebar.evaluate(node => node.scrollTop)).toBe(0);
  }
  expect(Math.max(...starts) - Math.min(...starts)).toBeLessThan(1);
});

test('the desktop header keeps sign out reachable while the sidebar scrolls independently', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('/lookup');

  const sidebar = page.locator('#console-navigation');
  await expect(sidebar).toBeVisible();
  await expect(sidebar).toHaveCSS('overflow-y', 'auto');
  const theme = sidebar.getByRole('button', { name: /^Colour theme,/u });
  await expect(theme).toBeInViewport({ ratio: 1 });
  await theme.press('Enter');
  await expect(sidebar.getByRole('option', { name: 'Light theme' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(theme).toBeFocused();
  const tabModifier = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
  await page.keyboard.press(`${tabModifier}Shift+Tab`);
  const lastLink = sidebar.getByRole('link', { name: /^Public homepage/u });
  await expect(lastLink).toBeFocused();
  await expect.poll(async () => {
    const link = await boundingBox(lastLink);
    return (await boundingBox(sidebar.locator('.session'))).y - (link.y + link.height);
  }).toBeGreaterThanOrEqual(-1);
  await page.keyboard.press(`${tabModifier}Shift+Tab`);
  await expect(sidebar.getByRole('link', { name: /^Resources/u })).toBeFocused();
  expect(await sidebar.evaluate((element) => element.scrollHeight)).toBeGreaterThan(
    await sidebar.evaluate((element) => element.clientHeight),
  );

  const header = page.locator('.shell > header');
  const signOutButton = header.getByRole('button', { name: 'Sign out' });
  await expect(signOutButton).toBeVisible();
  await expect(signOutButton).toBeEnabled();
  await expect(sidebar.getByRole('button', { name: 'Sign out' })).toHaveCount(0);

  const headerBox = await boundingBox(header);
  const signOutBox = await boundingBox(signOutButton);
  expect(signOutBox.y).toBeGreaterThanOrEqual(headerBox.y);
  expect(signOutBox.y + signOutBox.height).toBeLessThanOrEqual(headerBox.y + headerBox.height + 1);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const scrolledHeaderBox = await boundingBox(header);
  const scrolledSignOutBox = await boundingBox(signOutButton);
  expect(scrolledHeaderBox.y).toBe(0);
  expect(scrolledSignOutBox.y).toBeGreaterThanOrEqual(scrolledHeaderBox.y);
  expect(scrolledSignOutBox.y + scrolledSignOutBox.height).toBeLessThanOrEqual(scrolledHeaderBox.y + scrolledHeaderBox.height + 1);
  await expectNoHorizontalOverflow(page);
});

test('closing the mobile drawer updates aria-expanded, and the footer exposes legal links', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/lookup');

  const shell = page.locator('.shell');
  const toggle = page.locator('.phone-nav .menu-toggle');
  await expect(toggle).toHaveAccessibleName('More destinations');
  await page.locator('#query').focus();
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(shell).toHaveClass(/open/);

  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(shell).not.toHaveClass(/open/);
  await expect(toggle).toBeFocused();
  await expect(page.locator('#main-content')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#console-navigation')).toHaveCSS('visibility', 'hidden');

  const footer = page.locator('footer.site-footer');
  await expect(footer).toBeVisible();
  await expect(footer.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
  await expectVersionedSourceLink(footer.getByRole('link', { name: 'Source and licence' }));
  await expectNoHorizontalOverflow(page);
});
