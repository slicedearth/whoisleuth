import { ALLOWED_ORIGIN, expect, test } from './fixtures';
import { TEST_SITE_PASSWORD } from './constants.ts';
import { protectedDestinations } from '../frontend/src/lib/workspaces';
import { playwrightRunArtifacts } from '../tools/playwright-run-artifacts.mts';
import { boundingBox, expectVersionedSourceLink } from './helpers';

// This spec starts with no session, overriding the project's default
// authenticated storageState - it's the one place the login *form* itself
// is driven end-to-end. Every other spec reuses the session auth.setup.ts
// already created via the API. fixtures.ts's automatic guard covers request
// origin and console errors/warnings for every test in this file already.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('session reconciliation', () => {
  test.use({ storageState: playwrightRunArtifacts().authFile });

  for (const destination of ['/lookup', '/privacy']) {
    test(`recovers a committed sign-out after losing the acknowledgement on ${destination}`, async ({ page }) => {
      await page.goto(destination);
      const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
      await expect(signOut).toBeVisible();
      let logoutRequests = 0, sessionChecksBeforeLeaving = 0;
      await page.route('**/api/session', route => {
        if (new URL(page.url()).pathname === destination) sessionChecksBeforeLeaving++;
        return route.fallback();
      });
      await page.route(`${ALLOWED_ORIGIN}/api/logout`, async route => {
        logoutRequests++;
        const response = await route.fetch({ maxRedirects: 0 });
        expect(response.ok()).toBe(true);
        await route.fulfill({ response, json: {} });
      });
      await signOut.click();
      await expect(page).toHaveURL('/login');
      expect(sessionChecksBeforeLeaving).toBe(1);
      expect(logoutRequests).toBe(1);
      expect(await (await page.request.get('/api/session')).json()).toMatchObject({ authenticated: false });
    });
  }

  test('an uncertain session does not redirect or discard transient work, and can be checked without another sign-out', async ({ page }) => {
    let sessionUnavailable = true, logoutRequests = 0;
    await page.route('**/api/session', async route => {
      if (sessionUnavailable) await route.fulfill({ status: 200, json: {} });
      else await route.fallback();
    });
    await page.goto('/lookup');
    await expect(page.getByRole('heading', { name: 'Session service unavailable' })).toBeVisible();
    await expect(page).toHaveURL('/lookup');
    sessionUnavailable = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    const query = page.locator('#query');
    await query.fill('review.example.test');
    await page.setViewportSize({ width: 320, height: 800 });
    await page.route(`${ALLOWED_ORIGIN}/api/logout`, async route => {
      logoutRequests++;
      await route.fulfill({ status: 200, json: {} });
    });
    sessionUnavailable = true;
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    const alert = page.getByRole('banner').getByRole('alert');
    await expect(alert).toBeVisible();
    const bounds = await boundingBox(alert);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    await expect(query).toHaveValue('review.example.test');
    sessionUnavailable = false;
    await page.getByRole('button', { name: 'Check session', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeEnabled();
    await expect(query).toHaveValue('review.example.test');
    expect(logoutRequests).toBe(1);
  });
});

test('sign-in retains a direct Case response link without creating the missing Case', async ({ page }) => {
  const destination = '/cases?case=case-not-in-this-browser#case-response-case-not-in-this-browser';
  await page.goto(destination);
  await expect(page).toHaveURL(`/login?next=${encodeURIComponent(destination)}`);
  await page.getByLabel('Password').fill(TEST_SITE_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(destination);
  await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Case workspace action status' })).toContainText('That case is not available in this workspace.');
  await expect(page.locator('.case-head')).toHaveCount(0);
});

for (const authenticated of [false, true]) {
  test(`preserves a protected investigation deep link ${authenticated ? 'with an existing session' : 'through sign-in'}`, async ({ page }) => {
    const collectors: string[] = [];
    page.on('request', (request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/') && !['/api/login', '/api/session', '/api/capabilities'].includes(pathname)) {
        collectors.push(pathname);
      }
    });
    const target = '/lookup?q=continuation.invalid&task=brand&depth=deep#query';
    const signIn = `/login?next=${encodeURIComponent(target)}`;
    if (authenticated) {
      await page.goto('/login');
      await page.getByLabel('Password').fill(TEST_SITE_PASSWORD);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page).toHaveURL('/dashboard');
      await page.goto(signIn);
    } else {
      await page.goto(target);
      await expect(page).toHaveURL(signIn);
      await page.getByLabel('Password').fill(TEST_SITE_PASSWORD);
      await page.getByRole('button', { name: 'Sign in' }).click();
    }
    await expect(page).toHaveURL(target);
    await expect(page.locator('#query')).toHaveValue('continuation.invalid');
    await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
    await expect(page.getByLabel('Analyst question')).toHaveValue('brand');
    await expect(page.getByRole('button', { name: 'Run lookup' })).toBeEnabled();
    expect(collectors).toEqual([]);
  });
}

test('signs in through the login form and back out again', async ({ page }) => {
  test.slow();
  // A local, all-levels console capture just for the password-leak check
  // below - separate from (and in addition to) the shared fixture's
  // error/warning-only guard, which wouldn't catch a plain console.log leak.
  const consoleTexts: string[] = [];
  page.on('console', (message) => consoleTexts.push(message.text()));

  let publicSessionRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/session') publicSessionRequests += 1;
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Understand a domain.+Before you act/u })).toBeVisible();
  await expect(page.locator('.public-header').getByRole('link', { name: 'Privacy' })).toHaveCount(0);
  const publicFooter = page.locator('.public-footer');
  const publicPrivacyLink = publicFooter.getByRole('link', { name: 'Privacy' });
  const publicSourceLink = publicFooter.getByRole('link', { name: /Source and licence/ });
  await expect(publicPrivacyLink).toHaveAttribute('href', '/privacy');
  await expectVersionedSourceLink(publicSourceLink);
  await expect(publicFooter.locator('.new-tab')).toHaveCount(0);
  await expect(page.getByText('See the workflow', { exact: true })).toHaveCount(0);
  await expect.poll(() => publicSessionRequests).toBe(1);
  const publicConsole = page.getByRole('banner').getByRole('link', { name: 'Open console' });
  await expect(publicConsole).toHaveAttribute('href', '/login');
  await expect(page.getByRole('link', { name: 'Sign in to investigate' })).toHaveAttribute('href', '/login');
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  const publicFooterBuild = await page.locator('footer.site-footer .footer-meta > p').evaluate((element) => {
    const visibleCopy = element.cloneNode(true) as HTMLElement;
    visibleCopy.querySelectorAll('.sr-only').forEach((item) => item.remove());
    return visibleCopy.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
  });
  const desktopPublicNavigation = page.locator('.public-navigation-desktop');
  const mobilePublicHeader = page.locator('.public-navigation-mobile');
  const mobileSiteMenu = page.locator('.site-menu');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(desktopPublicNavigation).toBeHidden();
  await expect(mobilePublicHeader).toHaveCSS('display', 'flex');
  const publicBrand = page.getByRole('link', { name: 'WHOISleuth overview' });
  await expect(publicBrand).toBeVisible();
  await expect(page.locator('.public-brand .brand-copy')).toBeVisible();
  const compactBrandBox = await publicBrand.boundingBox();
  expect(compactBrandBox).not.toBeNull();
  expect(compactBrandBox!.width).toBeGreaterThanOrEqual(24);
  expect(compactBrandBox!.height).toBeGreaterThanOrEqual(24);
  await expect(mobileSiteMenu).not.toHaveAttribute('open', '');
  await expect(mobilePublicHeader.getByRole('link', { name: 'Open console' })).toBeVisible();
  await expect(mobilePublicHeader.getByRole('button', { name: /^Colour theme,/ })).toBeVisible();
  await mobileSiteMenu.locator('summary').click();
  const anonymousMobileNavigation = mobileSiteMenu.getByRole('navigation', { name: 'Public navigation' });
  await expect(anonymousMobileNavigation).toBeVisible();
  await expect(anonymousMobileNavigation.getByRole('link', { name: 'Demo' })).toBeVisible();
  await expect(anonymousMobileNavigation.getByRole('link', { name: 'Resources' })).toBeVisible();
  await expect(anonymousMobileNavigation.getByRole('link', { name: 'CLI' })).toBeVisible();
  await expect(anonymousMobileNavigation.getByRole('link', { name: 'Overview' })).toHaveCount(0);
  await mobileSiteMenu.locator('summary').click();
  const anonymousConsoleLinkBox = await mobilePublicHeader.getByRole('link', { name: 'Open console' }).boundingBox();
  expect(anonymousConsoleLinkBox).not.toBeNull();
  expect(anonymousConsoleLinkBox!.x + anonymousConsoleLinkBox!.width).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.public-brand .brand-copy')).toBeVisible();

  await page.goto('/lookup');
  await expect(page).toHaveURL(/\/login\?next=%2Flookup$/u);

  const loginForm = page.locator('form.login');
  await expect(loginForm).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Continue to WHOISleuth' })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Console sign-in' })).toBeVisible();
  await expect(loginForm.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'current-password');
  await expect(page.getByRole('link', { name: 'Privacy' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Source and licence' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Public overview' })).toHaveCount(0);
  const passwordField = page.getByLabel('Password');
  const signInButton = page.getByRole('button', { name: 'Sign in' });
  await expect(signInButton).toBeEnabled();
  await signInButton.click();
  await expect(passwordField).toBeFocused();
  await expect(passwordField).toHaveAccessibleDescription('Enter your password to continue.');

  await passwordField.fill(TEST_SITE_PASSWORD);
  await expect(signInButton).toBeEnabled();
  await signInButton.click();

  await expect(page.locator('.shell')).toBeVisible();
  await expect(loginForm).not.toBeVisible();
  await expect(page).toHaveURL('/lookup');
  await expect(page.getByRole('heading', { name: 'Lookup' })).toBeVisible();
  const context = page.getByRole('region', { name: 'Current investigation context' });
  const backend = context.getByRole('note', { name: 'Backend', exact: true });
  await expect(backend).toBeVisible();
  await expect(backend).toContainText('Express');
  const settings = context.getByText('Storage and display', { exact: true }).locator('..');
  await expect(settings).toHaveJSProperty('open', false);

  const signOutButton = page.getByRole('button', { name: 'Sign out' });
  await expect(signOutButton).toBeVisible();
  await expect(signOutButton).toHaveCSS('white-space', 'nowrap');
  await expect(page.locator('footer.site-footer').getByRole('link', { name: 'Privacy' })).toHaveCount(1);
  await expect.poll(() => page.locator('footer.site-footer .footer-meta > p').evaluate((element) => {
    const visibleCopy = element.cloneNode(true) as HTMLElement;
    visibleCopy.querySelectorAll('.sr-only').forEach((item) => item.remove());
    return visibleCopy.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
  })).toBe(publicFooterBuild);
  const consoleFooterLinks = page.locator('footer.site-footer .footer-links');
  await expect(consoleFooterLinks.getByRole('link')).toHaveCount(5);
  await expect(consoleFooterLinks.getByRole('link', { name: 'Resources', exact: true })).toHaveCount(0);
  await expect(page.locator('footer.site-footer .new-tab')).toHaveCount(0);

  const dashboardLink = page.getByRole('banner').getByRole('link', { name: /^WHOISleuth Dashboard\b/u });
  await expect(dashboardLink).toBeVisible();
  await expect(dashboardLink).toHaveAttribute('href', '/dashboard');
  await page.locator('#query').fill('public-signout-state.example.test');
  await dashboardLink.click();
  await expect(page).toHaveURL('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(settings).toHaveJSProperty('open', false);
  const publicHomepageLink = context.getByRole('link', { name: /View public homepage/u });
  await expect(page.getByRole('banner').getByRole('link', { name: /View public homepage/u })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /View public homepage/u })).toHaveCount(1);
  await expect(publicHomepageLink).toBeVisible();
  await expect(publicHomepageLink).toHaveAttribute('target', '_blank');
  await expect(publicHomepageLink).toHaveAttribute('rel', 'noopener noreferrer');
  const homepagePromise = page.waitForEvent('popup');
  await publicHomepageLink.click();
  const publicHomepagePage = await homepagePromise;
  await expect(page).toHaveURL('/dashboard');
  await expect(publicHomepagePage).toHaveURL('/');
  await expect(publicHomepagePage.getByRole('heading', { name: /Understand a domain.+Before you act/u })).toBeVisible();
  await expect(publicHomepagePage.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'Open console' })).toHaveAttribute('href', '/dashboard');
  await expect(publicHomepagePage.locator('.hero-actions').getByRole('link', { name: 'Open console' })).toHaveAttribute('href', '/dashboard');
  await expect(publicHomepagePage.getByRole('link', { name: 'Sign in to investigate' })).toHaveCount(0);
  await publicHomepagePage.close();
  await expect(publicHomepageLink).toBeVisible();

  const publicResourcesLink = page.getByRole('navigation', { name: 'Reference' }).getByRole('link', { name: /^Resources/u });
  await expect(publicResourcesLink).toHaveAttribute('target', '_blank');
  await expect(publicResourcesLink).toHaveAttribute('rel', 'noopener noreferrer');
  const resourcesPromise = page.waitForEvent('popup');
  await publicResourcesLink.click();
  const publicResourcesPage = await resourcesPromise;
  await expect(page).toHaveURL('/dashboard');
  await expect(publicResourcesPage).toHaveURL('/resources');
  await expect(publicResourcesPage.getByRole('heading', { name: 'Guides for common investigation tasks' })).toBeVisible();
  await expect(publicResourcesPage.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await publicResourcesPage.close();
  const publicSignOutButton = desktopPublicNavigation.getByRole('button', { name: 'Sign out', exact: true });
  await page.goto('/demo');
  // An "Open console" link can be rendered while the session check is still pending.
  await expect(publicSignOutButton).toBeVisible();
  await expect(page.locator('.demo-footer').getByRole('link', { name: 'Open console' })).toHaveAttribute('href', '/dashboard');
  await expect(page.locator('.demo-footer').getByRole('link', { name: 'Sign in to investigate' })).toHaveCount(0);
  await page.goto('/resources');
  await expect(publicSignOutButton).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Open console', exact: true })).toHaveAttribute('href', '/dashboard');
  await expect(page.getByRole('link', { name: 'Sign in to investigate' })).toHaveCount(0);
  await page.goto('/');
  await expect(publicSignOutButton).toBeVisible();
  await expect(publicSignOutButton).toHaveCSS('white-space', 'nowrap');
  await page.setViewportSize({ width: 860, height: 844 });
  const [brandBox, linkBox] = await Promise.all([boundingBox(publicBrand), boundingBox(publicConsole)]);
  expect(brandBox.x + brandBox.width).toBeLessThanOrEqual(linkBox.x);
  expect(Math.min(brandBox.y + brandBox.height, linkBox.y + linkBox.height))
    .toBeGreaterThan(Math.max(brandBox.y, linkBox.y));
  for (const viewportWidth of [390, 320]) {
    await page.setViewportSize({ width: viewportWidth, height: 844 });
    await expect(desktopPublicNavigation).toBeHidden();
    await expect(mobilePublicHeader).toHaveCSS('display', 'flex');
    const menuSummary = mobileSiteMenu.locator('summary');
    const themeButton = mobilePublicHeader.getByRole('button', { name: /^Colour theme,/ });
    const themeBox = await themeButton.boundingBox();
    const consoleBox = await mobilePublicHeader.getByRole('link', { name: 'Open console' }).boundingBox();
    const menuBox = await menuSummary.boundingBox();
    expect(themeBox).not.toBeNull();
    expect(consoleBox).not.toBeNull();
    expect(menuBox).not.toBeNull();
    await expect(themeButton).toBeVisible();
    const menuTops = [themeBox!.y, consoleBox!.y, menuBox!.y];
    const menuBottoms = [themeBox!.y + themeBox!.height, consoleBox!.y + consoleBox!.height, menuBox!.y + menuBox!.height];
    expect(Math.max(...menuTops)).toBeLessThan(Math.min(...menuBottoms));
    await menuSummary.click();
    const mobileNavigation = mobileSiteMenu.getByRole('navigation', { name: 'Public navigation' });
    const mobileSignOut = mobileNavigation.getByRole('button', { name: 'Sign out' });
    await expect(mobileNavigation.getByRole('link', { name: 'Demo' })).toBeVisible();
    await expect(mobileNavigation.getByRole('link', { name: 'Resources' })).toBeVisible();
    await expect(mobileNavigation.getByRole('link', { name: 'CLI' })).toBeVisible();
    await expect(mobileSignOut).toBeVisible();
    const signOutBox = await mobileSignOut.boundingBox();
    expect(signOutBox).not.toBeNull();
    expect(signOutBox!.x).toBeGreaterThanOrEqual(0);
    expect(signOutBox!.x + signOutBox!.width).toBeLessThanOrEqual(viewportWidth);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(viewportWidth);
    await menuSummary.click();
  }
  await mobileSiteMenu.locator('summary').click();
  await mobileSiteMenu.getByRole('button', { name: 'Sign out' }).click();

  await expect(page).toHaveURL('/login');
  await expect(loginForm).toBeVisible();
  await expect(page.locator('.shell')).not.toBeVisible();

  await passwordField.fill(TEST_SITE_PASSWORD);
  await signInButton.click();
  await expect(page).toHaveURL('/dashboard');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#console-navigation').getByRole('link', { name: /^Lookup/ }).click();
  await expect(page.locator('#query')).toHaveValue('');

  // The password only ever reaches the masked <input type="password">; the
  // page's own text/console output must never echo it back.
  const pageText = await page.locator('body').innerText();
  expect(pageText).not.toContain(TEST_SITE_PASSWORD);
  expect(consoleTexts.join('\n')).not.toContain(TEST_SITE_PASSWORD);
});

test('the Dashboard and every protected destination require sign-in and unsafe return targets are ignored', async ({ page }) => {
  test.slow();
  for (const { href: path } of protectedDestinations) {
    await page.goto(path);
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(path)}`);
    await expect(page.locator('form.login')).toBeVisible();
  }

  await page.goto('/login?next=https%3A%2F%2Foutside.invalid%2Fcapture');
  await page.getByLabel('Password').fill(TEST_SITE_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
});

test.describe('rejected sign-in', () => {
  test.use({ allowExpectedLogin401Noise: true });

  test('returns focus to the password and links the announced error', async ({ page }) => {
    await page.goto('/login');
    const passwordField = page.getByLabel('Password');
    await expect(passwordField).toBeEnabled();
    let submitted = false;
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/login') submitted = true; });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Enter your password to continue.');
    await expect(passwordField).toBeFocused();
    await expect(passwordField).toHaveAttribute('aria-describedby', 'password-error');
    expect(submitted).toBe(false);
    await passwordField.fill('not-the-test-password');
    await passwordField.press('Enter');
    const error = page.getByRole('alert').filter({ hasText: 'Incorrect password' });
    await expect(error).toBeVisible();
    await expect(passwordField).toBeFocused();
    await expect(passwordField).toHaveAttribute('aria-invalid', 'true');
    await expect(passwordField).toHaveAttribute('aria-describedby', await error.getAttribute('id') ?? 'missing-error-id');
    await expect(page).toHaveURL(/\/login/u);
  });
});
