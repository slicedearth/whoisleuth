import AxeBuilder from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './fixtures';
import { currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, lookupDomainIdentity, migrateLegacyBrowserData, runBulkScan, useTheme } from './helpers';
import { caseRecord, snapshot } from './case-test-fixtures';
import { openCaseSection } from './console-navigation';
import { PUBLIC_REFERENCE_DESTINATIONS } from '../frontend/src/lib/public-reference-navigation.ts';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';

const REQUIRED_MANUAL_RULES = new Set([
  'aria-prohibited-attr',
  'aria-valid-attr-value',
  'link-in-text-block',
]);
// A gradient can prevent automated contrast measurement. Record the affected
// nodes as unresolved, never as a WCAG pass or a required positive count.
const AUTOMATION_LIMITATIONS = new Set(['color-contrast']);

async function expectResolvedDocumentReferences(page: Page, state: string) {
  const integrity = await page.evaluate(() => {
    const duplicateIds = [...document.querySelectorAll<HTMLElement>('[id]')]
      .map((element) => element.id)
      .filter((id, index, ids) => id && ids.indexOf(id) !== index)
      .filter((id, index, ids) => ids.indexOf(id) === index);
    const missingReferences: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>('[aria-controls],[aria-labelledby],[aria-describedby]')) {
      for (const attribute of ['aria-controls', 'aria-labelledby', 'aria-describedby']) {
        const references = element.getAttribute(attribute)?.trim().split(/\s+/u).filter(Boolean) ?? [];
        for (const reference of references) {
          if (!document.getElementById(reference)) {
            missingReferences.push(`${element.tagName.toLowerCase()}[${attribute}] -> #${reference}`);
          }
        }
      }
    }
    return { duplicateIds, missingReferences };
  });
  expect(integrity.duplicateIds, `${state} contained duplicate document IDs`).toEqual([]);
  expect(integrity.missingReferences, `${state} contained unresolved accessibility references`).toEqual([]);
}

function expectCheckedHeadingOrder(results: Awaited<ReturnType<AxeBuilder['analyze']>>, state: string) {
  expect(results.violations.filter(rule => rule.id === 'heading-order'), `${state} produced a heading-order violation`).toEqual([]);
  expect([...results.passes, ...results.inapplicable].some(rule => rule.id === 'heading-order'),
    `${state} did not report a heading-order result`).toBe(true);
}

async function expectNoAccessibilityViolations(
  page: Page, testInfo: TestInfo, state: string, { headingOrder = false } = {},
) {
  const startedAt = Date.now();
  const results = await new AxeBuilder({ page })
    .options({
      // Keep axe's default coverage, including best-practice rules. Only
      // findings and manual-review results need every affected node.
      rules: { 'target-size': { enabled: true }, 'heading-order': { enabled: true } },
      resultTypes: ['violations', 'incomplete'],
    })
    .analyze();
  const durationMs = Date.now() - startedAt;
  await testInfo.attach(`axe-${state}.json`, {
    body: JSON.stringify({
      state,
      durationMs,
      passes: results.passes.length,
      incomplete: results.incomplete.map((result) => ({
        id: result.id, requiresManualReview: true,
        nodes: result.nodes.map(node => ({ target: node.target, summary: node.failureSummary })),
      })),
      unresolved: results.incomplete.filter(result => REQUIRED_MANUAL_RULES.has(result.id)).map(result => ({
        id: result.id, nodes: result.nodes.map(node => ({ target: node.target, summary: node.failureSummary })),
      })),
      violations: results.violations.map(result => ({
        id: result.id, nodes: result.nodes.map(node => ({ target: node.target, summary: node.failureSummary })),
      })),
      inapplicable: results.inapplicable.length,
    }),
    contentType: 'application/json',
  });
  const unrecognised = results.incomplete.filter(result => !AUTOMATION_LIMITATIONS.has(result.id)
    && !(state === 'console-drawer-dark-mobile' && result.id === 'skip-link'));
  expect(unrecognised, `${state} introduced an unresolved accessibility rule`).toEqual([]);
  expect(results.violations, `${state} produced accessibility violations`).toEqual([]);
  const unresolvedRequiredRules = results.incomplete
    .filter((result) => REQUIRED_MANUAL_RULES.has(result.id))
    .map((result) => ({
      id: result.id,
      targets: result.nodes.map((node) => node.target),
    }));
  expect(
    unresolvedRequiredRules,
    `${state} left required accessibility rules unresolved`,
  ).toEqual([]);
  await expectResolvedDocumentReferences(page, state);
  if (headingOrder) expectCheckedHeadingOrder(results, state);
}

test('reference actions keep their contrast from the first frame', async ({ page }, testInfo) => {
  await useTheme(page, 'dark');
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/resources/ip-asn-investigation');
  await expect(page.locator('.reference-actions a.primary')).toBeVisible();
  // Hold any entrance animation at its initial keyframe for the entire scan.
  await page.addStyleTag({ content: '.reference-intro { animation-delay: 60s !important; animation-fill-mode: backwards !important }' });
  await expectNoAccessibilityViolations(page, testInfo, 'reference-initial-frame');
});

for (const destination of PUBLIC_REFERENCE_DESTINATIONS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`public reference accessibility ${destination.href} ${theme}`, async ({ page }, testInfo) => {
      test.slow();
      await useTheme(page, theme);
      for (const viewport of [{ width: 1280, height: 720 }, { width: 320, height: 700 }]) {
        await page.setViewportSize(viewport);
        await page.goto(destination.href);
        await expect(page).toHaveURL(destination.href);
        await expect(page.locator('main h1')).toHaveCount(1);
        await expect(page.locator('main h1')).toBeVisible();
        await expect(page.locator('main')).not.toContainText('Internal Error');
        const state = `reference-${destination.href.replaceAll('/', '-')}-${theme}-${viewport.width}`;
        await expectNoAccessibilityViolations(page, testInfo, state, { headingOrder: true });
      }
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  test(`reference navigation keeps unique landmarks and visible keyboard focus in ${theme} mode`, async ({ page }) => {
    await useTheme(page, theme);
    for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto('/resources');
      await expect(page.getByRole('heading', { name: 'Evidence guides', exact: true }).last()).toBeVisible();
      await expect(page.getByRole('region', { name: 'Evidence guides', exact: true })).toHaveCount(1);
      if (viewport.width < 1080) {
        const navigator = page.getByRole('button', { name: 'Browse documentation', exact: true });
        await navigator.click();
        await expect(page.getByRole('dialog', { name: 'Documentation', exact: true })).toBeVisible();
      }
      const navigation = page.getByRole('navigation', { name: 'Documentation', exact: true });
      await expect(navigation).toBeVisible();
      // Check the landmark in its opened state as well as in the initial page.
      const landmarks = await new AxeBuilder({ page }).withRules(['landmark-unique']).analyze();
      expect(landmarks.violations).toEqual([]);

      const link = navigation.getByRole('link').first();
      await expect(link).toBeVisible();
      await link.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(link).toBeFocused();
      const hasVisibleOutline = () => link.evaluate((element) => {
        const style = getComputedStyle(element);
        return element.matches(':focus-visible')
          && !['none', 'hidden'].includes(style.outlineStyle)
          && Number.parseFloat(style.outlineWidth) > 0
          && !['transparent', 'rgba(0, 0, 0, 0)'].includes(style.outlineColor);
      });
      expect(await hasVisibleOutline()).toBe(true);
      // A negative control proves that the focus check cannot always pass.
      const hiddenOutline = await page.addStyleTag({ content: 'a:focus-visible { outline: none !important; }' });
      expect(await hasVisibleOutline()).toBe(false);
      await hiddenOutline.evaluate((element) => element.parentNode?.removeChild(element));
      expect(await hasVisibleOutline()).toBe(true);
    }
  });
}

async function installLookupFixture(page: Page) {
  await page.route('**/api/lookup?*', async (route) => {
    const url = new URL(route.request().url());
    const domain = url.searchParams.get('q') || 'portal.example.test';
    const identity = lookupDomainIdentity(domain);
    const diagnostics = {
      version: 7,
      rdap: { status: 'complete' },
      whois: { status: url.searchParams.get('fast') === '1' ? 'skipped' : 'complete' },
      availability: { status: 'complete' },
    };
    const availability = {
      applicable: true,
      state: 'registered',
      confidence: 'high',
      domain: identity.registrableDomain,
      deepScanComplete: url.searchParams.get('fast') !== '1',
      registrar: { name: 'Example Registrar' },
      nameservers: ['ns1.example.net', 'ns2.example.net'],
      dns: {
        status: 'complete',
        records: {
          a: ['192.0.2.10'],
          mx: [{ priority: 10, exchange: 'mail.example.net' }],
        },
      },
    };
    const body = url.searchParams.get('compact') === '1'
      ? { availability, diagnostics }
      : {
          ...identity,
          availability,
          rdap: {
            upstreamStatus: 200,
            parsed: {
              handle: 'EXAMPLE-1',
              statuses: ['active'],
              lifecycle: { createdDate: '2020-01-02T03:04:05Z', updatedDate: '2026-06-07T08:09:10Z' },
              entities: [],
            },
          },
          whois: { parsed: { registrar: 'Example Registrar' }, chain: [] },
          diagnostics,
        };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

test('public and dashboard support content exposes semantic labels and keyboard-accessible attribution', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('region', { name: 'Fictional name comparison' }),
  ).toBeVisible();
  const attribution = page.getByRole('link', { name: 'slicedearth' });
  await expect(attribution).toBeVisible();
  await attribution.focus();
  await expect(attribution).toBeFocused();
  await expect(attribution).toHaveAccessibleName(/opens in a new tab/);

  await page.goto('/dashboard');
  await page.getByRole('button', { name: /Start a guided investigation/u }).click();
  await expect(
    page.getByRole('navigation', { name: 'Investigation help' }),
  ).toBeVisible();
});

test('scans representative public initial, error, populated, and expanded states', async ({ page }, testInfo) => {
  test.slow();
  await useTheme(page, 'dark');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expectNoAccessibilityViolations(page, testInfo, 'public-initial-dark-desktop', { headingOrder: true });

  await page.goto('/resources/rdap-vs-whois');
  await expectNoAccessibilityViolations(page, testInfo, 'public-resource-dark-desktop');

  await page.goto('/demo');
  await expect(page.getByRole('heading', { name: 'Choose a walkthrough' })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('whoisleuth:synthetic-demo:v1', '{malformed'));
  await page.reload();
  await expect(page.getByRole('status')).toContainText('Stored demo progress was invalid');
  // Contrast is measured on the settled panel, not part-way through its short entrance fade.
  await page.locator('.demo-panel').evaluate(panel => Promise.all(panel.getAnimations({ subtree: true }).map(animation => animation.finished)));
  await expectNoAccessibilityViolations(page, testInfo, 'public-error-dark-desktop');

  await page.setViewportSize({ width: 390, height: 844 });
  await useTheme(page, 'light');
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Begin with Brands' }).click();
  await page.getByRole('button', { name: 'Use profile' }).click();
  await page.getByRole('button', { name: 'Show example candidates' }).click();
  await page.getByRole('button', { name: 'Review 3 candidates in Bulk' }).click();
  await page.getByRole('button', { name: 'Inspect exampleshop-login.example' }).click();
  await page.getByRole('button', { name: 'Expand details: Registration evidence' }).click();
  const mobileComparison = page.locator('.lane-card').first();
  await expect(mobileComparison).toBeVisible();
  await mobileComparison.locator('summary').click();
  await expect(mobileComparison).toHaveAttribute('open', '');
  await expectNoAccessibilityViolations(page, testInfo, 'public-populated-expanded-light-mobile', { headingOrder: true });
  await page.getByRole('button', { name: 'Open walkthrough Case' }).click();
  await expect(page.getByRole('heading', { name: 'Document and revisit exampleshop-login.example' })).toBeVisible();
  expectCheckedHeadingOrder(await new AxeBuilder({ page }).withRules(['heading-order']).analyze(), 'public monitor demo');
});

test('scans public policy and protected-contact routes', async ({ page }, testInfo) => {
  test.slow();
  await useTheme(page, 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/contact-route', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ available: false, siteKey: null, categories: [] }),
  }));

  for (const [route, state] of [
    ['/contact', 'public-contact-unavailable-dark-mobile'],
    ['/privacy', 'public-privacy-dark-mobile'],
    ['/resources', 'public-resources-dark-mobile'],
    ['/terms', 'public-terms-dark-mobile'],
    ['/request-policy', 'public-request-policy-dark-mobile'],
  ] as const) {
    await page.goto(route);
    await expectNoAccessibilityViolations(page, testInfo, state, { headingOrder: true });
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`scans empty console workspaces on narrow and desktop screens in ${theme}`, async ({ page }, testInfo) => {
    test.slow();
    await useTheme(page, theme);
    for (const [route, heading] of [
      ['/dashboard', 'Dashboard'], ['/lookup', 'Lookup'], ['/bulk', 'Bulk'], ['/brands', 'Brands'],
      ['/discover', 'Discover'], ['/monitor', 'Review inbox'], ['/monitor?view=watchlists', 'Monitoring'], ['/cases', 'Cases'],
    ] as const) {
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(route);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.getByRole('heading', { name: heading, exact: true, level: 1 })).toBeVisible();
        await expect(page.locator('main')).toBeVisible();
        await expect(page).toHaveTitle(/WHOISleuth/u);
        const state = `console-${heading.replaceAll(' ', '-').toLowerCase()}-empty-${theme}-${width}`;
        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations(page, testInfo, state);
        if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(state + '.png') });
      }
    }
  });
}

test('scans authenticated mobile assets, drawer and registry details', async ({ page }, testInfo) => {
  test.slow();

  await useTheme(page, 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([{
        id: 'accessibility-asset-profile',
        name: 'Accessibility asset profile',
        officialDomains: ['official.example'],
        productNames: [],
        tlds: ['example'],
        approvedPartnerDomains: [],
        allowlistedDomains: [],
        allowlistedRegistrars: [],
        dkimSelectors: [],
        retiredDkimSelectors: [],
        mailProtectionProfile: 'standard',
        protectionAttestations: [],
        desiredPostureBaselines: [],
        trademarkOwner: '',
        trademarkRegistration: '',
        officialFaviconHash: '',
        officialFaviconPHash: '',
        pageBaseline: null,
        createdAt: '2026-08-13T00:00:00.000Z',
        updatedAt: '2026-08-13T00:00:00.000Z',
      }]),
    'whois-rdap-active-brand-profile-v1': 'accessibility-asset-profile',
  }, { destination: '/brands?view=assets' });
  await expect(page.getByRole('region', { name: 'Brand asset register' })).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo, 'console-brand-assets-dark-mobile', { headingOrder: true });

  await page.goto('/lookup');
  await expect(page.getByRole('heading', { name: 'Lookup', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();
  await expectNoAccessibilityViolations(page, testInfo, 'console-drawer-dark-mobile');

  await page.goto('/registry-support');
  await expect(page.getByRole('heading', { name: 'Registry support', exact: true })).toBeVisible();
  await page.getByLabel('Suffix or capability').fill('bv');
  await page.getByText('Review BV profile', { exact: true }).click();
  await expectNoAccessibilityViolations(page, testInfo, 'console-registry-support-expanded-dark-mobile');
});

for (const theme of ['light', 'dark'] as const) {
  test(`scans every selected Case section in ${theme}`, async ({ page }, testInfo) => {
    test.slow();
    await page.setViewportSize(theme === 'light' ? { width: 1280, height: 800 } : { width: 320, height: 700 });
    await migrateLegacyBrowserData(page, {
      'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [caseRecord({
        id: 'accessibility-case', domain: 'review.example', evidenceHistory: [snapshot()],
      })] }),
    }, { clearStorage: true, destination: '/cases?case=accessibility-case' });
    await useTheme(page, theme);
    await expect(page.getByRole('heading', { name: 'review.example', exact: true })).toBeVisible();
    for (const section of ['Summary', 'Evidence', 'Assessment', 'Response', 'History'] as const) {
      await openCaseSection(page, section);
      const state = `console-case-${section.toLowerCase()}-${theme}`;
      if (section === 'Evidence') {
        const timeline = page.getByRole('region', { name: /^Evidence timeline/u });
        const snapshotToggle = timeline.getByRole('button', { name: /^#1 Captured/u });
        await snapshotToggle.click();
        await expect(snapshotToggle).toHaveAttribute('aria-expanded', 'true');
        await expectResolvedDocumentReferences(page, `${state}-expanded-snapshot`);
        await snapshotToggle.click();
        await expect(snapshotToggle).toHaveAttribute('aria-expanded', 'false');
        await expectResolvedDocumentReferences(page, `${state}-collapsed-snapshot`);
        await timeline.getByRole('button', { name: 'Collapse all', exact: true }).click();
        await expectResolvedDocumentReferences(page, `${state}-collapsed-timeline`);
        await timeline.getByRole('button', { name: 'Expand all', exact: true }).click();
      }
      await expectNoAccessibilityViolations(page, testInfo, state, { headingOrder: true });
    }
  });
}

test('scans populated Lookup, Bulk, and guided-investigation states', async ({ page }, testInfo) => {
  test.slow();
  await installLookupFixture(page);
  await useTheme(page, 'dark');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/lookup');
  await page.locator('#query').fill('portal.example.test');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.getByRole('heading', { name: 'registered' })).toBeVisible();
  const visibility = page.getByRole('group', { name: 'Evidence family visibility' });
  const collapseAll = visibility.getByRole('button', { name: 'Collapse all' });
  const expandAll = visibility.getByRole('button', { name: 'Expand all' });
  await expect(collapseAll).toHaveAttribute('aria-disabled', 'true');
  await expandAll.click();
  await expect(expandAll).toBeFocused();
  await expect(expandAll).toHaveAttribute('aria-disabled', 'true');
  await collapseAll.click();
  await expect(collapseAll).toBeFocused();
  await expect(collapseAll).toHaveAttribute('aria-disabled', 'true');
  await expandAll.click();
  await page.locator('details.detailed-assessment > summary').click();
  const registrySource = page.locator('.sources > details').first();
  await registrySource.locator(':scope > summary').click();
  await expect(registrySource).toHaveAttribute('open', '');
  await expectNoAccessibilityViolations(page, testInfo, 'console-lookup-populated-expanded-dark-desktop');

  await useTheme(page, 'light');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/bulk');
  await runBulkScan(page, ['portal.test', 'peer.test', 'mail.test']);
  await expect(page.locator('.results-table tbody tr')).toHaveCount(3);
  await expectNoAccessibilityViolations(page, testInfo, 'console-bulk-populated-light-mobile');
  const shortlist = page.getByRole('button', { name: /^(?:Add portal\.test to|Remove portal\.test from) shortlist$/u });
  await expect(shortlist).toHaveAccessibleName('Add portal.test to shortlist');
  await expect(shortlist).toHaveAttribute('aria-pressed', 'false');
  await shortlist.focus();
  await shortlist.press('Enter');
  await expect(shortlist).toHaveAccessibleName('Remove portal.test from shortlist');
  await expect(shortlist).toHaveAttribute('aria-pressed', 'true');
  await expect(shortlist).toBeFocused();
  await expect(shortlist).toBeInViewport({ ratio: 1 });
  expect(await shortlist.evaluate((button) => {
    const box = button.getBoundingClientRect();
    return [[.25, .25], [.75, .25], [.25, .75], [.75, .75], [.5, .5]].every(([x, y]) => {
      const hit = document.elementFromPoint(box.left + box.width * x!, box.top + box.height * y!);
      return hit === button || button.contains(hit);
    });
  })).toBe(true);
  if (captureVisualEvidenceEnabled()) {
    for (const [width, theme] of [[390, 'light'], [1280, 'dark']] as const) {
      await page.setViewportSize({ width, height: 844 });
      await useTheme(page, theme);
      await shortlist.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`shortlist-selected-${width}-${theme}.png`) });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await useTheme(page, 'light');
  }
  await shortlist.focus();
  await shortlist.press('Enter');
  await expect(shortlist).toHaveAccessibleName('Add portal.test to shortlist');
  await expect(shortlist).toHaveAttribute('aria-pressed', 'false');
  await expect(shortlist).toBeFocused();
  await expect(shortlist).toBeInViewport({ ratio: 1 });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: /Start a guided investigation/u }).click();
  await page.getByRole('textbox', { name: 'Domain', exact: true }).fill('portal.example.test');
  await page.getByRole('button', { name: 'Start guide' }).click();
  const currentAction = page.locator('.guide .current-action');
  await currentAction.getByRole('button', { name: 'Review requests' }).click();
  await expect(currentAction.getByRole('region', { name: /Review requests for/ })).toBeVisible();
  const resources = page.getByRole('navigation', { name: 'Investigation help' }).getByRole('link', { name: /^Open resources\b/u });
  await expect(resources).toHaveCount(1);
  await expect(resources).toHaveAccessibleName(/ Opens in a new tab\.$/u);
  await expect(resources).toHaveAttribute('href', '/resources#start');
  await expect(resources).toHaveAttribute('target', '_blank');
  await expect(resources).toHaveAttribute('rel', 'noopener noreferrer');
  await expectNoAccessibilityViolations(page, testInfo, 'console-guided-investigation-request-review-light-desktop');
  if (captureVisualEvidenceEnabled()) await resources.screenshot({ path: testInfo.outputPath('guided-resources-link.png') });
});

test.describe('anonymous login accessibility', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('scans the unauthenticated login form', async ({ page }, testInfo) => {
    await useTheme(page, 'dark');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/login');
    await expect(page.getByRole('form', { name: 'Console sign-in' })).toBeVisible();
    await expectNoAccessibilityViolations(page, testInfo, 'public-login-dark-mobile', { headingOrder: true });
  });
});
