import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { expectLookupTargetAligned, sectionedLookupFixture } from './lookup-design-fixtures';
import { productionChunkPath } from './production-build';
import { expandLookupFamilies, expectNoHorizontalOverflow, openLookupOverviewReviews, useTheme } from './helpers';
import { skippedTlsObservation } from '../lib/tls-intelligence.mts';
import { analyzeWebsiteTechnology } from '../lib/website-technology.mts';
import { analyzeStructuredDataIdentity } from '../lib/structured-data-identity.mts';
import { analyzeWebsiteSecurityPosture } from '../lib/website-security-posture.mts';

// Lookup section and evidence-map anchor stability coverage.

test('evidence cards and source labels remain separated across map and mobile layouts', async ({ page }, testInfo) => {
  const domain = 'evidence-geometry.invalid';
  const fixture = sectionedLookupFixture(domain);
  const observedAt = '2026-07-13T00:00:00.000Z';
  const html = '<html><head><script type="application/ld+json">{"@type":"Organization","name":"Fixture organisation"}</script></head><body>Fixture</body></html>';
  const tls = { ...skippedTlsObservation('Not collected in this fixture.'), observedAt };
  Object.assign(fixture.availability, {
    tls,
    structuredDataIdentity: analyzeStructuredDataIdentity({ html, baseUrl: `https://${domain}/`, observedAt }),
    technologyProfile: await analyzeWebsiteTechnology({ html, observedAt }),
    securityPosture: analyzeWebsiteSecurityPosture({ http: fixture.availability.http, tls, observedAt }),
  });
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(fixture),
  }));
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    await page.goto('/lookup');
    await page.locator('#query').fill(domain);
    await page.getByRole('button', { name: 'Run lookup' }).click();
    await expandLookupFamilies(page);
    await expect(page.getByText('1 published route', { exact: true })).toBeVisible();
    await page.locator('.local-nav a[href="#relationships-history"]').click();
    const topology = page.getByRole('region', { name: 'Where this result came from' });
    const sources = topology.getByRole('list', { name: 'Evidence item status' });
    await expect(sources.getByRole('listitem').first()).toBeVisible();
    const count = await sources.getByRole('listitem').count();
    expect(count).toBe(10);
    for (const viewport of [
      { width: 2560, height: 1440 }, { width: 1280, height: 720 }, { width: 1024, height: 768 },
      { width: 390, height: 844 }, { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
      await topology.scrollIntoViewIfNeeded();
      const graphic = topology.locator('.topology-frame');
      await expect(graphic).toHaveCount(1);
      if (viewport.width > 700) {
        await expect(graphic).toBeVisible();
        const boxes = await graphic.locator('.source-node > .node-surface').evaluateAll((elements) => elements.map((element) => {
          const box = element.getBoundingClientRect();
          return { x: box.x, y: box.y, right: box.right, bottom: box.bottom };
        }));
        expect(boxes).toHaveLength(count);
        const midpoint = (Math.min(...boxes.map((box) => box.x)) + Math.max(...boxes.map((box) => box.x))) / 2;
        expect(boxes.filter((box) => box.x < midpoint)).toHaveLength(3);
        expect(boxes.filter((box) => box.x > midpoint)).toHaveLength(7);
        for (let a = 0; a < boxes.length; a += 1) for (let b = a + 1; b < boxes.length; b += 1) {
          expect(boxes[a]!.right <= boxes[b]!.x || boxes[b]!.right <= boxes[a]!.x
            || boxes[a]!.bottom < boxes[b]!.y || boxes[b]!.bottom < boxes[a]!.y).toBe(true);
        }
      } else {
        await expect(graphic).toBeHidden();
        for (const item of await sources.getByRole('listitem').all()) await expect(item).toBeVisible();
      }
      const mappedCount = topology.locator('.topology-summary > strong');
      await expect(mappedCount).toHaveText('10');
      expect(await mappedCount.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      })).toBe(1);
      await expectNoHorizontalOverflow(page);
      if ([2560, 1280, 320].includes(viewport.width)) {
        if (viewport.width === 320) await mappedCount.scrollIntoViewIfNeeded();
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`evidence-map-${viewport.width}-${theme}.png`) }); }
        await sources.getByRole('listitem').last().scrollIntoViewIfNeeded();
        if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`evidence-map-end-${viewport.width}-${theme}.png`) }); }
      }
    }
  }
});

test('Lookup section and mapped-evidence navigation settle at the requested anchor', async ({ page }) => {
  test.slow();
  const domain = 'lookup-scroll.invalid';
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(sectionedLookupFixture(domain)),
  }));
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();

  await expandLookupFamilies(page);
  await page.locator('.local-nav a[href="#relationships-history"]').click();
  const topology = page.getByRole('region', { name: 'Where this result came from' });
  const sourceRail = topology.getByRole('list', { name: 'Evidence item status' });
  const dnsSource = sourceRail.getByRole('link', { name: /DNS.*partial/iu });
  const resultNavigation = page.getByRole('navigation', { name: 'Result sections' });
  await expect(dnsSource).toBeVisible();

  const registryNode = topology.locator('.source-node[data-source-id="registry-rdap"]').locator('xpath=..');
  await registryNode.dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', clientX: 20, clientY: 20, button: 0 });
  await registryNode.dispatchEvent('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 20, clientY: 20, button: 0 });
  await expect(page).toHaveURL(/#evidence-registry$/u);
  await expectLookupTargetAligned(page, '#evidence-registry');
  await page.locator('.local-nav a[href="#registry"]').click();
  await expectLookupTargetAligned(page, '#registry');

  await resultNavigation.getByRole('link', { name: 'Relationships & history' }).click();
  await dnsSource.click();
  await expect(page).toHaveURL(/#evidence-dns$/u);
  await expectLookupTargetAligned(page, '#evidence-dns');

  // A settled nested hash must not pull a later disclosure back to the old
  // evidence item when its deferred content becomes ready.
  for (const [label, selector] of [
    ['Registration', '#registry'],
    ['Source quality', '#source-quality'],
    ['Case and response', '#case-response'],
    ['Advanced', '#advanced-evidence'],
  ] as const) {
    const link = resultNavigation.locator(`a[href="${selector}"]`);
    await link.click();
    await expect(link, label).toHaveAttribute('aria-current', 'location');
    await expectLookupTargetAligned(page, selector);
  }

  await page.locator('.local-nav a[href="#overview"]').click();
  await page.locator('.local-nav a[href="#relationships-history"]').click();
  await expect(topology).toBeVisible();
  await expectLookupTargetAligned(page, '#relationships-history');

  // Visual nodes, keyboard-operable rail links, delegated evidence links,
  // local navigation, and direct hashes share the same destination contract.
  await resultNavigation.getByRole('link', { name: 'Relationships & history' }).click();
  await dnsSource.focus();
  await dnsSource.press('Enter');
  await expect(page).toHaveURL(/#evidence-dns$/u);
  await expectLookupTargetAligned(page, '#evidence-dns');

  await page.locator('.local-nav a[href="#overview"]').click();
  await resultNavigation.getByRole('link', { name: 'Source quality' }).click();
  await expect(page).toHaveURL(/#source-quality$/u);
  await expectLookupTargetAligned(page, '#source-quality');

  await page.evaluate(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname);
    window.location.hash = '#evidence-registry';
  });
  await expect(page).toHaveURL(/#evidence-registry$/u);
  await expect(page.locator('.local-nav a[href="#registry"][aria-current]')).toBeVisible();
  await expectLookupTargetAligned(page, '#evidence-registry');

  await openLookupOverviewReviews(page);
  const delegatedQualityLink = page.getByRole('link', { name: /^Review limited or stale sources/u }).first();
  await expect(delegatedQualityLink).toBeVisible();
  await expect(delegatedQualityLink).toHaveAttribute('href', '#evidence-quality');
  await page.locator('.local-nav a[href="#overview"]').click();
  await delegatedQualityLink.click();
  await expect(page).toHaveURL(/#evidence-quality$/u);
  await expect(page.locator('.local-nav a[href="#source-quality"][aria-current]')).toBeVisible();
  await expectLookupTargetAligned(page, '#evidence-quality');

  const sources = page.getByRole('article').filter({ has: delegatedQualityLink }).locator('.action-evidence');
  await sources.locator('summary').click();
  const pageSource = sources.getByRole('link', { name: /^Page identity/u });
  await pageSource.press('Enter');
  await expect(page.locator('#evidence-page')).toContainText('Page identity');
  await expect(page.locator('#evidence-page')).toContainText('Not requested');
  await expectLookupTargetAligned(page, '#evidence-page');
  await dnsSource.click();
  await expect(page.locator('#evidence-dns')).toBeVisible();
  await expectLookupTargetAligned(page, '#evidence-dns');

  for (const eventName of ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const) {
    const cancellation = await page.evaluate((name) => {
      const button = document.querySelector<HTMLAnchorElement>('.local-nav a[href="#registry"]');
      const root = document.getElementById('result');
      if (!button || !root) throw new Error('The Lookup cancellation fixture is incomplete.');
      button.click();
      const activeBeforeInput = root.classList.contains('lookup-scroll-aligning');
      const inputEvent = name === 'wheel'
        ? new WheelEvent(name, { bubbles: true, deltaY: 120 })
        : name === 'pointerdown'
          ? new PointerEvent(name, { bubbles: true, pointerType: 'mouse' })
          : name === 'keydown'
            ? new KeyboardEvent(name, { bubbles: true, key: 'ArrowDown' })
            : new Event(name, { bubbles: true });
      window.dispatchEvent(inputEvent);
      return {
        activeBeforeInput,
        activeAfterInput: root.classList.contains('lookup-scroll-aligning'),
      };
    }, eventName);
    expect(cancellation).toEqual({ activeBeforeInput: true, activeAfterInput: false });
  }
});

test('Back and Forward restore the chosen result topic and the control that chose it without another lookup', async ({ page }) => {
  const domain = 'topic-history.invalid';
  let requests = 0;
  await page.route('**/api/lookup?*', route => { requests += 1; return route.fulfill({ json: sectionedLookupFixture(domain) }); });
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await page.getByRole('navigation', { name: 'Result sections' }).getByRole('link', { name: 'Web & DNS', exact: true }).click();
  const topics = page.getByRole('group', { name: 'Web and DNS topics', exact: true });
  const chosen = topics.locator('button[aria-pressed="true"]');
  await expect(chosen).toHaveText('DNS records');
  for (const [from, to] of [['DNS records', 'Website'], ['Website', 'Snapshots and comparisons']] as const) {
    await topics.getByRole('button', { name: to, exact: true }).press('Enter');
    await expect(chosen).toHaveText(to);
    await page.goBack();
    await expect(chosen).toHaveText(from);
    await expect(topics.getByRole('button', { name: to, exact: true })).toBeFocused();
    await page.goForward();
    await expect(chosen).toHaveText(to);
  }
  await expect(page.getByRole('heading', { name: domain, exact: true })).toBeVisible();
  expect(requests).toBe(1);
});

test('Lookup keeps a deferred mapped-evidence hash aligned through post-release layout changes @timing-sensitive', async ({ page }) => {
  test.slow();
  const dnsChunkPath = productionChunkPath('src/lib/components/LookupDnsEvidence.svelte');

  let releaseChunk = () => {};
  let markChunkRequested = () => {};
  const chunkGate = new Promise<void>((resolve) => { releaseChunk = resolve; });
  const chunkRequested = new Promise<void>((resolve) => { markChunkRequested = resolve; });
  let chunkHeld = false;
  await page.route('**/*', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === dnsChunkPath) {
      if (!chunkHeld) {
        chunkHeld = true;
        markChunkRequested();
      }
      await chunkGate;
    }
    await route.fallback();
  });
  await page.route('**/api/lookup?*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(sectionedLookupFixture('deferred-anchor.invalid')),
  }));

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/lookup');
  await page.locator('#query').fill('deferred-anchor.invalid');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await page.locator('.local-nav a[href="#relationships-history"]').click();
  const topology = page.getByRole('region', { name: 'Where this result came from' });
  const dnsSource = topology.getByRole('list', { name: 'Evidence item status' })
    .getByRole('link', { name: /DNS.*partial/iu });
  await expect(dnsSource).toBeVisible();
  await dnsSource.click();
  await chunkRequested;

  await expect(page).toHaveURL(/#evidence-dns$/u);
  await expect(page.locator('#result')).toHaveClass(/lookup-scroll-aligning/u);
  await page.evaluate(() => {
    const runtime = window as typeof window & { __lookupReleaseShiftDone?: boolean };
    const root = document.getElementById('result');
    const web = document.getElementById('web-evidence');
    if (!root || !web) throw new Error('The Lookup alignment fixture could not find its result geometry.');
    document.documentElement.style.overflowAnchor = 'none';
    const spacer = document.createElement('div');
    spacer.dataset.lookupReleaseShift = 'true';
    spacer.style.height = '0px';
    spacer.style.pointerEvents = 'none';
    web.before(spacer);
    runtime.__lookupReleaseShiftDone = false;
    const observer = new MutationObserver(() => {
      if (root.classList.contains('lookup-scroll-aligning')) return;
      observer.disconnect();
      void (async () => {
        for (const height of [96, 24, 144, 48, 113]) {
          spacer.style.height = `${height}px`;
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        runtime.__lookupReleaseShiftDone = true;
      })();
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
  });

  releaseChunk();
  await expect(page.locator('#evidence-dns')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (
    (window as typeof window & { __lookupReleaseShiftDone?: boolean }).__lookupReleaseShiftDone
  ))).toBe(true);
  await expect(page).toHaveURL(/#evidence-dns$/u);
  await expectLookupTargetAligned(page, '#evidence-dns');
  await expect(page.locator('#result')).not.toHaveClass(/lookup-scroll-aligning/u);
});
