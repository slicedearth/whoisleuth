import { readFile } from 'node:fs/promises';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { boundingBox, expandLookupFamilies, expectNoHorizontalOverflow, openLookupOverviewReviews, useTheme } from './helpers';
import { sectionedLookupFixture } from './lookup-design-fixtures';
import { RISK_MODEL_VERSION } from '../packages/analysis/risk-scoring.mts';

// Lookup response bounds, disclosure, analyst-task and URL reconciliation coverage.

function analystQuestion(page: import('@playwright/test').Page) {
  return page.locator('.task-guidance').getByLabel('Analyst question');
}

async function showQuestion(page: import('@playwright/test').Page) {
  const options = page.getByRole('button', { name: 'Lookup options', exact: true });
  if (await options.isVisible() && await options.getAttribute('aria-expanded') === 'false') await options.click();
  const choice = page.getByRole('button', { name: 'Analyst question', exact: true });
  if (await choice.getAttribute('aria-pressed') === 'false') await choice.click();
  await expect(analystQuestion(page)).toBeVisible();
}

test('the comparison shelf follows one observation and a presentation never opens with facts revealed', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  let lookups = 0;
  await page.route('**/api/lookup?*', route => {
    lookups++;
    return route.fulfill({ json: sectionedLookupFixture('reading.example') });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill('reading.example');
  const run = page.getByRole('button', { name: 'Run lookup', exact: true });
  await run.click();
  const facts = page.getByRole('region', { name:'Key facts', exact:true });
  const selected = facts.getByRole('checkbox', { name: /Keep on comparison shelf:/u });
  const shelf = page.getByRole('region', { name:'Comparison shelf' });
  const present = shelf.getByRole('button', { name: 'Present facts' });
  const room = page.getByRole('dialog', { name: 'Selected Lookup facts' });
  await facts.getByRole('button', { name: 'Select facts' }).click();
  const value = facts.locator('[data-fact-id] bdi').first();
  await expect(value).toBeVisible();
  const registrar = await value.innerText();
  // Exercise an unassisted pointer click as the first fact scrolls into view.
  await selected.first().check();
  await selected.nth(1).check();
  const selection = page.locator('#selection-panel');
  await shelf.getByRole('button', { name: 'Show shelf (2)' }).click();
  await expect(selection).toContainText(registrar);
  await shelf.getByRole('button', { name: 'Hide shelf (2)' }).click();
  await expect(selection).toHaveCount(0);
  await shelf.getByRole('button', { name: 'Review side by side' }).click();
  const comparison = page.getByRole('dialog', { name: /^Review selected facts/u });
  await expect(comparison.locator('dt').filter({ hasText: 'Created' }).locator('..')).toContainText('Check time not recorded');
  await comparison.getByRole('button', { name: 'Close review' }).click();
  for (const width of [320, 1366]) {
    await page.setViewportSize({ width, height:740 });
    await present.press('Enter');
    await expect(room).toBeVisible();
    await expect(room).not.toContainText(registrar);
    await expect(room.getByText('Concealed')).toHaveCount(2);
    await room.getByRole('button', { name: 'Reveal Registrar' }).press('Enter');
    await expect(room).toContainText(registrar);
    await expect(room.getByText('Concealed')).toHaveCount(1);
    const buttons = room.locator('dl button');
    await expect(buttons).toHaveCount(2);
    const [hide, reveal] = await buttons.evaluateAll(items => items.map(item => item.getBoundingClientRect().x));
    expect(Math.abs(hide! - reveal!)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Control+k');
    await expect(page.locator('.command-palette')).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(room).not.toContainText(registrar);
    await room.getByRole('button', { name: 'Reveal Registrar' }).press('Enter');
    await room.getByRole('button', { name: 'One at a time' }).press('Enter');
    await expect(room.getByRole('status')).toContainText('1 of 2');
    await expect(room.getByText('Concealed')).toHaveCount(1);
    await expect(room).not.toContainText(registrar);
    await room.getByRole('button', { name: 'Reveal Registrar' }).press('Enter');
    await expect(room).toContainText(registrar);
    const next = room.getByRole('button', { name: 'Next', exact: true });
    await next.press('Enter');
    await expect(next).toBeFocused();
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    await expect(room).not.toContainText(registrar);
    await expect(room).not.toContainText('Registry RDAP');
    await expect(room.getByRole('status')).toContainText('2 of 2');
    await room.getByRole('button', { name: 'Reveal Created' }).press('Enter');
    await expect(room).toContainText('Check time not recorded');
    await room.getByRole('button', { name: 'Previous' }).press('Enter');
    await expect(room.getByText('Concealed')).toBeVisible();
    await expect(room).not.toContainText(registrar);
    await room.getByRole('button', { name: 'All selected' }).press('Enter');
    await expect(room.getByText('Concealed')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(room.getByRole('alert')).toContainText('Stop sharing');
    await room.getByRole('button', { name:'Stay in presentation' }).click();
    await expect(room.getByRole('button', { name: 'Hide all' })).toBeFocused();
    await expect(room.getByText('Concealed')).toHaveCount(2);
    await room.getByRole('button', { name:'End presentation' }).click();
    await room.getByRole('button', { name:'Return to full Lookup' }).click();
    await expect(present).toBeFocused();
    await expectNoHorizontalOverflow(page);
  }
  await shelf.getByRole('button', { name:'Clear shelf' }).click();
  await expect(shelf).toHaveCount(0);
  await expect(facts.locator('input:checked')).toHaveCount(0);
  await selected.first().check();
  await expect(shelf).toBeVisible();
  expect(lookups).toBe(1);
  await run.click();
  await expect.poll(() => lookups).toBe(2);
  await expect(shelf).toHaveCount(0);
  await expect(selected).toHaveCount(0);
  await facts.getByRole('button', { name: 'Select facts' }).click();
  await expect(selected.first()).not.toBeChecked();
});

test('compact comparison and field return keep both ends of Key facts readable with a short or magnified viewport', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  let requests = 0;
  await page.route('**/api/lookup?*', route => {
    requests++;
    return route.fulfill({ json: sectionedLookupFixture('reading.example') });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill('reading.example');
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  const shelf = page.getByRole('region', { name: 'Comparison shelf' });
  const review = page.getByRole('dialog', { name: /^Review selected facts/u });
  const controls = facts.getByRole('checkbox');
  const first = controls.first();
  const last = controls.last();
  const readable = async (control: typeof first) => {
    await expect(control).toBeFocused();
    await expect.poll(() => control.evaluate(input => {
      const row = input.closest('[data-fact-id]')!.getBoundingClientRect();
      const checkbox = input.getBoundingClientRect();
      const dock = document.querySelector('.local-nav-shell .shelf')!.getBoundingClientRect();
      const windowBottom = (window.visualViewport?.height ?? innerHeight) + (window.visualViewport?.offsetTop ?? 0);
      return dock.height > 0 && dock.height < 65 && row.top > dock.bottom && row.bottom < windowBottom
        && document.elementFromPoint(checkbox.x + checkbox.width / 2, checkbox.y + checkbox.height / 2) === input;
    })).toBe(true);
  };
  await facts.getByRole('button', { name: 'Select facts' }).click();
  await expect(controls).toHaveCount(10);
  await first.check();
  await expect(shelf.getByRole('button', { name: 'Review (1)' })).toBeVisible();
  await expect(shelf.getByRole('button', { name: 'Present facts' })).toBeVisible();
  await expect(shelf.getByRole('button', { name: 'Review (1)' })).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(page.locator('#review-facts')).toBeHidden();
  await first.focus();
  await readable(first);
  await last.press('Space');
  await expect(last).toBeChecked();
  await readable(last);
  for (const viewport of [{ width: 640, height: 320 }, { width: 320, height: 320 }, { width: 320, height: 740 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(zoom => { document.documentElement.style.fontSize = zoom; }, viewport.height > 500 ? '125%' : '100%');
    await first.focus();
    await readable(first);
    await last.focus();
    await readable(last);
    await expectNoHorizontalOverflow(page);
  }
  await shelf.getByRole('button', { name: 'Review (2)' }).press('Enter');
  await expect(review).toBeVisible();
  const jump = review.getByRole('button', { name: 'Go to field: TLS expiry' });
  await jump.press('Enter');
  await expect(review).toHaveCount(0);
  await readable(last);
  // Include buttons in native keyboard navigation on macOS.
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  const back = facts.getByRole('button', { name: 'Return to shelf' });
  await expect(back).toBeFocused();
  await back.press('Enter');
  await expect(jump).toBeFocused();
  await review.getByRole('button', { name: 'Remove TLS expiry from shelf' }).press('Enter');
  const remaining = review.getByRole('button', { name: 'Remove Registrar from shelf' });
  await expect(remaining).toBeFocused();
  await remaining.press('Enter');
  await expect(first).toBeFocused();
  await expect(shelf).toHaveCount(0);
  await expect(facts.locator('input:checked')).toHaveCount(0);
  expect(requests).toBe(1);
});

test('Lookup leads with scoped evidence and keeps a long subject readable across themes and widths', async ({ page }, testInfo) => {
  const domain = 'example.test';
  const hostname = `account-access-verification-and-recovery-notifications.regional-service-gateway.${domain}`;
  const fixture = sectionedLookupFixture(domain);
  Object.assign(fixture, { query: hostname, inputHostname: hostname, isSubdomain: true });
  Object.assign(fixture.availability, { observationHostname: hostname, deepScanComplete: false });
  let requests = 0;
  await page.route('**/api/lookup?*', async (route) => {
    requests += 1;
    expect(new URL(route.request().url()).searchParams.get('q')).toBe(hostname);
    await route.fulfill({ json: fixture });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill(hostname);
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();

  const result = page.getByRole('region', { name: hostname, exact: true });
  const header = result.locator('.result-head');
  const subject = header.getByRole('heading', { name: hostname, exact: true });
  const depth = header.getByText('Deep lookup', { exact: true });
  const keepCase = header.getByRole('link', { name: 'Keep in Case', exact: true });
  const exportControl = header.locator('.export-menu > summary');
  const overview = result.getByRole('region', { name: 'Checks and disagreements', exact: true });
  const facts = result.getByRole('region', { name: 'Key facts', exact: true });
  const coverage = overview.getByRole('group', { name: 'Evidence coverage and review cues', exact: true });
  const reviewToggle = overview.getByText('Observations and next reviews', { exact: true });
  const nextReview = overview.getByText('Next review', { exact: true });
  await expect(header.locator('.result-context .chip')).toHaveText(`Registered · ${domain}`);
  await expect(header).toContainText(`Registration: ${domain}. DNS, TLS and web observation target: ${hostname}.`);
  await expect(overview).toBeVisible();
  await expect(coverage).toBeVisible();
  await expect(reviewToggle).toBeHidden();
  await expect(facts).toBeVisible();
  await expect(nextReview).toBeHidden();
  const limited = overview.locator('button[data-metric-id="limited"]');
  await expect(limited).toHaveAttribute('data-count', /^[1-9]\d*$/u);
  const reviews = page.getByRole('button', { name: 'Review checks and questions' });
  const back = page.getByRole('button', { name: 'Back to key facts' });
  await reviews.click();
  await expect(reviewToggle.locator('..')).toHaveJSProperty('open', false);
  await expect(nextReview).toHaveCount(1);
  await page.keyboard.press('Control+k');
  const palette = page.locator('.command-palette');
  await palette.getByRole('button', { name:'Focus on findings', exact:true }).press('Enter');
  await expect(coverage.locator('[data-metric-id]')).toHaveCount(2);
  await expect(nextReview).toBeVisible();
  await overview.locator('button[data-console-action="findings"]').press('Enter');
  await expect(coverage.locator('[data-metric-id]')).toHaveCount(4);
  await expect(nextReview).toBeHidden();
  await back.click();
  const wide = page.getByRole('button', { name: /^Workspace:/u });
  await wide.click();
  await page.getByRole('button', { name: 'Reading mode', exact: true }).press('Enter');
  await expect(page.locator('.shell')).toHaveClass(/\breading\b/u);
  await page.locator('.exit-reading').press('Enter');
  await expect(wide).toBeFocused();
  await expect(page.locator('.shell')).not.toHaveClass(/\breading\b/u);
  expect(requests).toBe(1);

  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect(subject).toBeVisible();
      const readingLink = result.locator('.reading-subject');
      await expect(readingLink).toHaveAttribute('href', '#overview');
      await expect(readingLink.locator('bdi[dir=ltr]')).toHaveText(hostname);
      await expect(depth).toBeVisible();
      await expect(keepCase).toBeVisible();
      await expect(exportControl).toBeVisible();
        await expect(coverage.locator('[data-metric-id="complete"]')).toBeVisible();
        await expect(coverage.locator('[data-metric-id="limited"]')).toBeVisible();
        for (const id of ['disagreements', 'unresolved']) {
          const metric = coverage.locator(`[data-metric-id="${id}"]`);
          if (await metric.count()) await expect(metric).not.toHaveAttribute('data-count', '0');
        }
      await expect.poll(async () => {
        const [titleBox, depthBox, overviewBox, factsBox, keepBox, exportBox] = await Promise.all([
          subject.boundingBox(), depth.boundingBox(), overview.boundingBox(), facts.boundingBox(),
          keepCase.boundingBox(), exportControl.boundingBox(),
        ]);
        if (!titleBox || !depthBox || !overviewBox || !factsBox || !keepBox || !exportBox) return false;
        const contextFits = depthBox.y >= titleBox.y + titleBox.height - 1
          && Math.abs(titleBox.x - depthBox.x) <= 1
          && depthBox.x + depthBox.width <= titleBox.x + titleBox.width + 1;
        return contextFits && overviewBox.y + overviewBox.height <= factsBox.y + 1
          && Math.abs(keepBox.y - exportBox.y) <= 1;
      }).toBe(true);
      await expect(result.getByRole('navigation', { name: 'Result sections' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) {
        await result.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
        await page.screenshot({ path: testInfo.outputPath(`lookup-hierarchy-${theme}-${width}.png`) });
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 1000 });
  await limited.click();
  await expect(limited).toHaveAttribute('aria-expanded', 'true');
  await expect(overview.getByRole('region', { name: /limited checks? detail/u })).toBeVisible();
  await expect(nextReview).toBeHidden();
  await limited.click();
  await reviews.click();
  const compactHeight = (await boundingBox(overview)).height;
  await reviewToggle.focus();
  await reviewToggle.press('Enter');
  await expect(nextReview).toBeVisible();
  await expect(overview.getByRole('heading', { name: 'Current observations', exact: true })).toBeVisible();
  await expect.poll(async () => (await boundingBox(overview)).height).toBeGreaterThan(compactHeight);
  if (captureVisualEvidenceEnabled()) await overview.screenshot({ path: testInfo.outputPath('lookup-overview-expanded-dark-320.png') });
  await reviewToggle.press('Enter');
  await expect(nextReview).toBeHidden();
  await expect(limited).toBeVisible();
  await back.click();
  await expect(facts).toBeVisible();
  const readingLink = result.locator('.reading-subject');
  // At intermediate widths the docked subject has its own row. Adding or
  // removing that row must not move a fact while it is being targeted.
  await page.setViewportSize({ width: 1100, height: 740 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(readingLink).not.toHaveClass(/condensed/u);
  const documentTop = () => facts.evaluate(node => node.getBoundingClientRect().top + window.scrollY);
  const initialTop = await documentTop();
  await facts.evaluate(node => node.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await expect(readingLink).toHaveClass(/condensed/u);
  expect(Math.abs(await documentTop() - initialTop)).toBeLessThanOrEqual(1);
  for (const width of [600, 521, 520, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await readingLink.focus();
    const sections = result.getByRole('navigation', { name: 'Result sections' });
    await expect(sections).toBeVisible();
    await expect(sections.getByRole('link', { name: 'Overview' })).toBeInViewport();
  }
  await readingLink.press('Enter');
  await expect(page).toHaveURL(/#overview$/u);
  await expect(overview).toBeInViewport();
  await expect(page.locator('form.search')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('form.search')).toBeHidden();
  await expect(readingLink).toBeHidden();
  await expect(subject).toBeVisible();
  await expect(facts).toBeVisible();
  await expect(nextReview).toBeHidden();
  expect(requests).toBe(1);
});

test('Deep Lookup keeps a cross-domain destination attached to the HTTP observation', async ({ page }) => {
  const domain = 'shop.invalid';
  const fixture = sectionedLookupFixture(domain);
  const finalUrl = 'https://checkout.example/offer';
  Object.assign(fixture.availability.http, {
    finalUrl, crossOriginRedirect: true,
    redirects: [{ status: 301, from: `https://${domain}/`, to: finalUrl, queryOmitted: true }],
  });
  await page.route('**/api/lookup?*', route => route.fulfill({ json: fixture }));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expect(page.locator('#lookup-result-title')).toHaveText(domain);
  await expect(page.locator('.result-head')).toContainText('Final website host: checkout.example');
  await openLookupOverviewReviews(page);
  const action = page.getByRole('link', { name: /^Review the website destination/u });
  await expect(action).toHaveAttribute('data-contributing-fact-ids', 'lookup-evidence:http');
  await expect(action).toContainText('The request for shop.invalid ended at checkout.example.');
  await expectNoHorizontalOverflow(page);
  await action.click();
  await expect(page.locator('#evidence-http')).toBeVisible();
});

test('Lookup accepts exact HTTP evidence bounds and rejects an over-bound success response', async ({ page }) => {
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || 'bounded-http.invalid';
    const fixture = sectionedLookupFixture(domain);
    const redirectCount = domain === 'overbound-http.invalid' ? 6 : 5;
    Object.assign(fixture.availability.http, {
      redirectCount,
      finalUrl: `https://hop-${redirectCount}.${domain}/`,
      redirects: Array.from({ length: redirectCount }, (_, index) => ({
        status: 302,
        from: `https://hop-${index}.${domain}/`,
        to: `https://hop-${index + 1}.${domain}/`,
        queryOmitted: false,
      })),
      attempts: [
        { url: `https://${domain}/`, outcome: 'error', httpStatus: null, error: 'Fixture connection failed.' },
        { url: `https://www.${domain}/`, outcome: 'response', httpStatus: 200, error: null },
      ],
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fixture),
    });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/lookup');
  await page.locator('#query').fill('bounded-http.invalid');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  await expandLookupFamilies(page);
  const httpCard = page.locator('.http-card');
  await expect(httpCard.getByRole('heading', { name: 'HTTP response' })).toBeVisible();
  await httpCard.getByText('Redirect chain · 5 hops').click();
  const mobileRedirects = httpCard.getByRole('list', { name: 'HTTP redirect steps' });
  await expect(mobileRedirects.getByRole('listitem')).toHaveCount(5);
  await expect(mobileRedirects).toContainText('https://hop-0.bounded-http.invalid/');
  await expect(mobileRedirects).toContainText('https://hop-5.bounded-http.invalid/');
  await expectNoHorizontalOverflow(page);

  await page.locator('#query').fill('overbound-http.invalid');
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.getByRole('alert')).toHaveText('Lookup returned an invalid response.');
  await expect(page.locator('#result')).toHaveCount(0);
});

test('Lookup analyst question and disclosure controls change presentation without changing evidence', async ({ page }) => {
  test.slow();
  const domain = 'presentation-options.invalid';
  const presentationFixture = sectionedLookupFixture(domain);
  presentationFixture.diagnostics.whois.status = 'unsupported';
  Object.assign(presentationFixture, {
    acceptedResponseDisplayProbe: `${'x'.repeat(70_000)}complete-response-tail`,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const lookupRequests: string[] = [];
  let fixtureResponses = 0;
  await page.route('**/api/lookup?*', (route) => {
    lookupRequests.push(route.request().url());
    fixtureResponses += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(presentationFixture),
    });
  });
  await page.goto('/lookup');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  expect(lookupRequests).toHaveLength(1);
  expect(fixtureResponses).toBe(1);

  const controls = page.getByRole('region', { name: 'Evidence families' });
  const task = analystQuestion(page);
  const localNav = page.getByRole('navigation', { name: 'Result sections' });
  await expect(task).toHaveValue('general');
  await expect(controls.getByLabel('Detail')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Checks and disagreements' })).toBeVisible();
  await expandLookupFamilies(page);
  await openLookupOverviewReviews(page);
  const atAGlance = page.locator('.at-a-glance');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const glanceGeometry = await atAGlance.evaluate((section) => {
    const controls = section.querySelector('.finding-controls');
    const heading = controls?.querySelector('.glance-intro');
    const action = controls?.querySelector('button');
    if (!controls || !heading || !action) throw new Error('Missing Lookup overview controls.');
    const range = document.createRange();
    range.selectNodeContents(heading);
    const headingBox = heading.getBoundingClientRect();
    const text = range.getBoundingClientRect();
    return {
      sectionClientWidth: section.clientWidth,
      sectionScrollWidth: section.scrollWidth,
      controlsWidth: controls.getBoundingClientRect().width,
      headingLines: range.getClientRects().length,
      textFits: text.width > 0 && text.left >= headingBox.left - 1 && text.right <= headingBox.right + 1,
      actionGap: action.getBoundingClientRect().left - headingBox.right,
    };
  });
  expect(glanceGeometry.sectionScrollWidth).toBeLessThanOrEqual(glanceGeometry.sectionClientWidth + 1);
  expect(glanceGeometry.controlsWidth).toBeGreaterThanOrEqual(230);
  expect(glanceGeometry.headingLines).toBe(1);
  expect(glanceGeometry.textFits).toBe(true);
  expect(glanceGeometry.actionGap).toBeGreaterThanOrEqual(0);
  const glanceMetrics = atAGlance.locator('.metric-trigger');
  await expect(glanceMetrics).toHaveCount(4);
  expect(await glanceMetrics.evaluateAll((metrics) => metrics.map((metric) => metric.getAttribute('data-metric-id')))).toEqual([
    'complete',
    'limited',
    'disagreements',
    'unresolved',
  ]);
  await expect(glanceMetrics.locator('.metric-label')).toHaveText([
    /complete checks?/u,
    /limited checks?/u,
    /disagreements?/u,
    /unresolved items?/u,
  ]);
  await expect(glanceMetrics.locator('.metric-icon')).toHaveCount(4);
  const disagreements = atAGlance.locator('[data-metric-id="disagreements"]');
  await expect(disagreements).toHaveAttribute('data-count', '0');
  const neutralColour = await atAGlance.locator('[data-metric-id="complete"] strong')
    .evaluate(value => getComputedStyle(value).color);
  await expect(disagreements.locator('strong')).toHaveCSS('color', neutralColour);
  const metricPresentation = await glanceMetrics.evaluateAll((metrics) => metrics.map((metric) => {
    const label = metric.querySelector('.metric-label');
    const icon = metric.querySelector('.metric-icon');
    return {
      tone: metric.getAttribute('data-tone'),
      label: label?.textContent?.trim() ?? '',
      icon: icon?.getAttribute('data-icon') ?? '',
      iconHidden: icon?.getAttribute('aria-hidden'),
      accessibleExplanation: metric.getAttribute('title') ?? document.getElementById(metric.getAttribute('aria-describedby') ?? '')?.textContent ?? '',
    };
  }));
  expect(metricPresentation.every((metric) => (
    ['neutral', 'caution', 'conflict'].includes(metric.tone ?? '')
      && metric.label.length > 0
      && metric.icon.length > 0
      && metric.iconHidden === 'true'
      && metric.accessibleExplanation.length > metric.label.length
  ))).toBe(true);
  await expect(atAGlance.getByText('Show what this count includes')).toHaveCount(0);
  expect(await glanceMetrics.evaluateAll((metrics) => metrics.every((metric) => {
    const box = metric.getBoundingClientRect();
    return metric.scrollWidth <= metric.clientWidth + 1 && box.height <= 48;
  }))).toBe(true);
  const metricPositions = await glanceMetrics.evaluateAll((metrics) => metrics.map((metric) => {
    const element = metric as HTMLElement;
    return { left: element.offsetLeft, top: element.offsetTop, width: element.offsetWidth };
  }));
  const readingOrder = await atAGlance.evaluate((section) => {
    const observations = section.querySelector('[aria-labelledby="lookup-key-findings-title"]');
    const reviews = section.querySelector('[aria-labelledby="lookup-next-review-title"]');
    if (!observations || !reviews) throw new Error('Expected both populated evidence sections.');
    return reviews.getBoundingClientRect().top - observations.getBoundingClientRect().bottom;
  });
  expect(readingOrder).toBeGreaterThanOrEqual(0);
  const nextActionsBeforeDisclosure = await atAGlance.locator('.next-actions .next-action').evaluateAll((actions) => (
    actions.map((action) => ({
      href: action.getAttribute('href'),
      text: action.textContent?.replace(/\s+/gu, ' ').trim(),
    }))
  ));
  expect(nextActionsBeforeDisclosure.length).toBeGreaterThan(0);
  expect(nextActionsBeforeDisclosure.length).toBeLessThanOrEqual(3);
  for (const metric of await glanceMetrics.all()) {
    const count = Number(await metric.getAttribute('data-count'));
    const label = await metric.locator('.metric-label').innerText();
    await expect(metric).toHaveAccessibleDescription(/.+/u);
    const displayedCount = Number(await metric.getAttribute('data-displayed-count'));
    const omittedCount = Number(await metric.getAttribute('data-omitted-count'));
    expect(count).toBe(displayedCount + omittedCount);
    if (count === 0) {
      await expect(metric).toHaveRole('group');
      await expect(metric).toHaveAccessibleName(`0 ${label}`);
      await expect(metric).not.toHaveAttribute('aria-expanded');
      continue;
    }
    await expect(metric).toHaveRole('button');
    await expect(metric).toHaveAccessibleName(`${count} ${label} Details`);
    await metric.focus();
    await expect(metric).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(metric).toHaveAttribute('aria-expanded', 'true');
    await expect(metric).toHaveAccessibleName(`${count} ${label} Close`);
    const metricDetail = atAGlance.locator('.metric-detail');
    await expect(metricDetail).toHaveAttribute('data-selected-metric-id', await metric.getAttribute('data-metric-id') ?? '');
    await expect(metricDetail.locator('header > p')).toBeVisible();
    await expect(metricDetail.locator('.metric-items > .metric-item')).toHaveCount(displayedCount);
    expect(await glanceMetrics.evaluateAll((metrics) => metrics.map((item) => {
      const element = item as HTMLElement;
      return { left: element.offsetLeft, top: element.offsetTop, width: element.offsetWidth };
    }))).toEqual(metricPositions);
    if (omittedCount > 0) {
      await expect(metricDetail.locator('.metric-omitted')).toContainText(`${omittedCount} additional contributing`);
    } else {
      await expect(metricDetail.locator('.metric-omitted')).toHaveCount(0);
    }
    await page.keyboard.press('Space');
    await expect(metric).toHaveAttribute('aria-expanded', 'false');
    await expect(metricDetail).toHaveCount(0);
  }
  expect(await atAGlance.locator('.next-actions .next-action').evaluateAll((actions) => (
    actions.map((action) => ({
      href: action.getAttribute('href'),
      text: action.textContent?.replace(/\s+/gu, ' ').trim(),
    }))
  ))).toEqual(nextActionsBeforeDisclosure);
  expect(lookupRequests).toHaveLength(1);
  expect(fixtureResponses).toBe(1);
  await expect(atAGlance.getByRole('button', { name: 'Focus on findings' })).toBeVisible();
  const detailedAssessment = page.locator('details.detailed-assessment');
  await expect(detailedAssessment).not.toHaveAttribute('open', '');
  await expect(page.getByRole('heading', { name: 'What the current evidence can support' })).toBeHidden();
  await page.getByText('Open assessment', { exact: true }).click();
  await expect(detailedAssessment).toHaveAttribute('open', '');
  await expect(page.getByRole('heading', { name: 'What the current evidence can support' })).toBeVisible();
  const readiness = detailedAssessment.locator('.claim-readiness');
  const states = await readiness.locator('.claims > li > .claim-head > .state').allTextContents();
  expect(states.length).toBeGreaterThan(0);
  for (const [label, summaryLabel] of [['Evidence ready', 'ready'], ['Limited', 'limited'], ['Not ready', 'not ready']]) {
    const count = states.filter(value => value.trim() === label).length;
    await expect(readiness.getByRole('group', { name: 'Evidence Readiness summary' }).locator('span').filter({ hasText: new RegExp(`^${count} ${summaryLabel}$`, 'u') })).toHaveCount(1);
  }
  await page.evaluate(() => {
    const state = window as typeof window & { __claimPassportWrites?: number };
    state.__claimPassportWrites = 0;
    const count = () => { state.__claimPassportWrites = (state.__claimPassportWrites ?? 0) + 1; };
    const originalPut = IDBObjectStore.prototype.put;
    const originalAdd = IDBObjectStore.prototype.add;
    const originalDelete = IDBObjectStore.prototype.delete;
    const originalClear = IDBObjectStore.prototype.clear;
    const originalSetItem = Storage.prototype.setItem;
    const originalRemoveItem = Storage.prototype.removeItem;
    const originalStorageClear = Storage.prototype.clear;
    IDBObjectStore.prototype.put = function put(value: unknown, key?: IDBValidKey) { count(); return key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key); };
    IDBObjectStore.prototype.add = function add(value: unknown, key?: IDBValidKey) { count(); return key === undefined ? originalAdd.call(this, value) : originalAdd.call(this, value, key); };
    IDBObjectStore.prototype.delete = function deleteRecord(query: IDBValidKey | IDBKeyRange) { count(); return originalDelete.call(this, query); };
    IDBObjectStore.prototype.clear = function clear() { count(); return originalClear.call(this); };
    Storage.prototype.setItem = function setItem(key: string, value: string) { count(); return originalSetItem.call(this, key, value); };
    Storage.prototype.removeItem = function removeItem(key: string) { count(); return originalRemoveItem.call(this, key); };
    Storage.prototype.clear = function clear() { count(); return originalStorageClear.call(this); };
  });
  const requestCountBeforeExport = lookupRequests.length;
  const passportDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download passport for Registration-state statement' }).click();
  const downloadedPassport = await passportDownload;
  expect(downloadedPassport.suggestedFilename()).toMatch(/^whoisleuth-claim-presentation-options\.invalid-registration-state-\d{4}-\d{2}-\d{2}\.json$/u);
  const passportPath = await downloadedPassport.path();
  expect(passportPath).not.toBeNull();
  const passport = JSON.parse(await readFile(passportPath!, 'utf8')) as Record<string, unknown>;
  expect(passport.schema).toBe('whoisleuth.lookup-claim-passport');
  expect(passport.version).toBe(1);
  expect(passport.target).toEqual({ type: 'domain', value: domain });
  expect((passport.claim as Record<string, unknown>).id).toBe('registration-state');
  expect((passport.claim as Record<string, unknown>).requiredEvidenceIds).toEqual([
    'authority-aware-availability',
  ]);
  const keys: string[] = [];
  const inspectKeys = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const item of value) inspectKeys(item); return; }
    for (const [key, item] of Object.entries(value)) { keys.push(key); inspectKeys(item); }
  };
  inspectKeys(passport);
  for (const forbidden of ['requestUrl', 'finalUrl', 'contacts', 'rawWhois', 'credential']) {
    expect(keys, `Portable passport must exclude ${forbidden} independently`).not.toContain(forbidden);
  }
  expect(JSON.stringify(passport)).not.toMatch(/\/home|abuse@example\.test|Fixture Registrar/iu);
  await expect(detailedAssessment.getByRole('status')).toContainText('Downloaded a portable passport for Registration-state statement.');
  expect(await page.evaluate(() => (window as typeof window & { __claimPassportWrites?: number }).__claimPassportWrites)).toBe(0);
  expect(lookupRequests).toHaveLength(requestCountBeforeExport);
  await page.getByText('Close assessment', { exact: true }).click();
  await expect(detailedAssessment).not.toHaveAttribute('open', '');
  const layout = page.getByRole('group', { name: 'Reading layout' });
  const oneSection = layout.getByRole('button', { name: 'One section' });
  await oneSection.click();
  await expect(page.getByRole('heading', { name: 'Validated lookup response' })).toBeHidden();
  await localNav.locator('a[href="#registry"]').click();
  await expect(page.locator('#evidence-registry')).toBeVisible();
  await localNav.locator('a[href="#web-evidence"]').click();
  await expect(page.locator('#evidence-registry')).toBeHidden();
  await expect(page.locator('#evidence-dns')).toBeVisible();
  await expect(page).toHaveURL(/#web-evidence$/);
  await expandLookupFamilies(page);
  const advanced = page.getByRole('region', { name: 'Advanced evidence', exact: true });
  const rawHeading = advanced.getByRole('heading', { name: 'Validated lookup response', exact: true });
  await expect(rawHeading).toBeVisible();
  await expect(advanced.getByRole('heading', { name: 'External intelligence', exact: true })).toHaveCount(0);
  const familySummary = await boundingBox(advanced.locator(':scope > .family-summary'));
  expect((await boundingBox(rawHeading)).y - (familySummary.y + familySummary.height)).toBeGreaterThanOrEqual(12);
  const validatedResponseRegion = page.locator('#raw-data .raw-response-scroll');
  const validatedResponse = validatedResponseRegion.locator('pre');
  await expect(validatedResponseRegion).toHaveAttribute('tabindex', '0');
  await expect(validatedResponseRegion).toHaveAttribute('aria-labelledby', 'raw-data-title');
  await expect(validatedResponse).toBeVisible();
  await expect(validatedResponse).toContainText('complete-response-tail');
  await expect(validatedResponse).not.toContainText('[preview omitted]');
  await expect(page.locator('#raw-data details')).toHaveCount(0);
  await expect(page.locator('#evidence-registry')).toBeVisible();
  const dns = page.locator('#evidence-dns section.dns-card');
  await expect(dns).toBeVisible();
  await showQuestion(page);
  await task.selectOption('acquisition');
  await expect(dns).toBeVisible();
  const acquisitionActions = await atAGlance.locator('.next-actions .next-action').allTextContents();
  expect(acquisitionActions.length).toBeLessThanOrEqual(3);
  expect(acquisitionActions.join(' ')).toMatch(/Review transfer dependencies/u);
  await expect(localNav.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')))).resolves.toEqual([
    '#overview', '#registry', '#relationships-history', '#web-evidence', '#source-quality', '#case-response', '#advanced-evidence',
  ]);
  await oneSection.click();
  await expect(localNav.locator('a[href="#registry"]')).toBeVisible();
  await expect(page.locator('#evidence-registry')).toBeHidden();
  await expect(localNav.locator('a[href="#source-quality"]')).toBeVisible();
  for (const surface of [
    { width: 1280, height: 720, theme: 'light' },
    { width: 1280, height: 720, theme: 'dark' },
    { width: 1024, height: 768, theme: 'light' },
    { width: 1024, height: 768, theme: 'dark' },
    { width: 390, height: 844, theme: 'light' },
    { width: 390, height: 844, theme: 'dark' },
    { width: 320, height: 700, theme: 'light' },
    { width: 320, height: 700, theme: 'dark' },
  ] as const) {
    await page.setViewportSize({ width: surface.width, height: surface.height });
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, surface.theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', surface.theme);
    await expectNoHorizontalOverflow(page);
    const metricGeometry = await glanceMetrics.evaluateAll((metrics) => metrics.map((metric) => {
      const box = metric.getBoundingClientRect();
      return {
        id: metric.getAttribute('data-metric-id'),
        top: Math.round(box.top),
        contained: metric.scrollWidth <= metric.clientWidth + 1,
        height: box.height,
      };
    }));
    if (surface.width <= 390) expect(new Set(metricGeometry.map(metric => metric.top)).size).toBe(1);
    expect(
      metricGeometry.every((metric) => metric.contained && metric.height <= 48),
      `${surface.width}px, ${surface.theme}: ${JSON.stringify(metricGeometry)}`,
    ).toBe(true);
  }

  await page.reload();
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  await expect(analystQuestion(page)).toHaveValue('acquisition');
  await expect(page.getByRole('region', { name: 'Evidence families' }).getByLabel('Detail')).toHaveCount(0);
  expect(lookupRequests).toHaveLength(2);
  expect(fixtureResponses).toBe(2);
});

test('Lookup task query context is bounded, transient, and changes only result presentation', async ({ page }) => {
  const domain = 'task-context.invalid';
  const lookupRequests: string[] = [];
  await useTheme(page, 'light');
  await page.addInitScript(() => {
    localStorage.setItem('whoisleuth:lookup-presentation:v1', JSON.stringify({ version: 1, task: 'brand' }));
  });
  await page.route('**/api/lookup?*', (route) => {
    lookupRequests.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(sectionedLookupFixture(domain)),
    });
  });

  await page.goto('/lookup?depth=deep&task=acquisition#query');
  expect(lookupRequests).toEqual([]);
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  await expect(analystQuestion(page)).toHaveValue('acquisition');
  expect(lookupRequests).toHaveLength(1);
  expect(new URL(lookupRequests[0]!).searchParams.has('task')).toBe(false);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('whoisleuth:lookup-presentation:v1') || '{}').task)).toBe('brand');

  await expandLookupFamilies(page);
  const acquisitionAssessment = page.locator('.availability');
  const acquisitionRisk = acquisitionAssessment.locator('.risk-band');
  const acquisitionOpportunity = acquisitionAssessment.locator('.opportunity-band');
  await expect(acquisitionRisk).toHaveCount(1);
  await expect(acquisitionRisk).toContainText('Secondary triage');
  await expect(acquisitionRisk).toContainText(`Risk model v${RISK_MODEL_VERSION}`);
  await expect(acquisitionRisk).toContainText(/Evidence coverage:/u);
  await expect(acquisitionOpportunity).toHaveCount(1);
  await expect(acquisitionOpportunity).toContainText('Acquisition task only');
  await expect(acquisitionOpportunity).toContainText(/not availability, value or price/u);
  await expect(acquisitionAssessment.locator('.exact-score')).toHaveCount(2);
  await expect(acquisitionAssessment.locator('.exact-score').first()).toBeHidden();
  await expect(acquisitionAssessment.locator('.exact-score').last()).toBeHidden();
  expect(await page.evaluate(() => {
    const glance = document.querySelector('.at-a-glance');
    const assessment = document.querySelector('.availability');
    return Boolean(glance && assessment
      && (glance.compareDocumentPosition(assessment) & Node.DOCUMENT_POSITION_FOLLOWING));
  })).toBe(true);
  const acquisitionDetails = acquisitionAssessment.locator('.score-detail');
  await expect(acquisitionDetails).toHaveCount(2);
  await acquisitionRisk.locator('summary').click();
  await acquisitionOpportunity.locator('summary').click();
  await expect(acquisitionDetails.locator('.exact-score')).toHaveCount(2);
  await expect(acquisitionAssessment.locator('.factor-list')).toHaveCount(2);
  await expect(acquisitionAssessment.locator('.factor-list').first()).toBeVisible();
  await openLookupOverviewReviews(page);
  const nextActions = page.locator('.at-a-glance .next-action');
  expect(await nextActions.count()).toBeLessThanOrEqual(3);
  await expect(nextActions.filter({ hasText: 'Review transfer dependencies' })).toHaveCount(1);
  await page.locator('details.detailed-assessment > summary').click();
  await expect(page.getByRole('heading', { name: 'Useful next actions' })).toHaveCount(0);
  await showQuestion(page);
  const question = analystQuestion(page);
  for (const nonAcquisitionTask of ['general', 'brand', 'incident', 'owned']) {
    await question.selectOption(nonAcquisitionTask);
    await expect(page.locator('.availability .opportunity-band')).toHaveCount(0);
    await expect(page.locator('.availability .risk-band')).toHaveCount(1);
    await expect(page.locator('.detailed-assessment details.acquisition')).toHaveCount(0);
  }
  await question.selectOption('acquisition');
  await expect(page.locator('.availability .opportunity-band')).toHaveCount(1);
  await expect(page.locator('.detailed-assessment details.acquisition')).toBeVisible();
  await question.selectOption('brand');
  await page.evaluate(() => { window.location.hash = 'registry'; });
  await expect(page).toHaveURL(/task=acquisition#registry$/u);
  await expect(question).toHaveValue('brand');

  await page.goto('/lookup?task=ACQUISITION');
  await page.locator('#query').fill(domain);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  await expect(analystQuestion(page)).toHaveValue('brand');
  await expandLookupFamilies(page);
  const brandAssessment = page.locator('.availability');
  const brandRisk = brandAssessment.locator('.risk-band');
  await expect(brandRisk).toHaveCount(1);
  await expect(brandAssessment.locator('.opportunity-band')).toHaveCount(0);
  await expect(brandRisk).toContainText('Secondary triage');
  await expect(brandRisk).toHaveAttribute('data-risk-band', 'lower');
  await expect(brandRisk.getByRole('heading', { name: /^Risk · /u })).toBeVisible();
  expect(await brandRisk.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.borderColor = 'var(--accent2)';
    document.body.append(probe);
    const success = getComputedStyle(probe).borderTopColor;
    probe.remove();
    return getComputedStyle(element).borderLeftColor !== success;
  })).toBe(true);
  await brandRisk.locator('summary').click();
  const brandDetails = brandAssessment.locator('.score-detail');
  await expect(brandDetails).toHaveCount(1);
  await expect(brandDetails.locator('.exact-score')).toContainText(/\/100/u);
  await expect(brandRisk.locator('.factor-list')).toBeVisible();
  const scoreCharts = brandDetails.locator('.factor-chart');
  await expect(scoreCharts).toHaveCount(1);
  expect(await scoreCharts.evaluateAll((charts) => charts.every((chart) => {
    const chartRect = chart.getBoundingClientRect();
    const labels = [...chart.querySelectorAll<HTMLElement>('.factor-label')];
    return chart.scrollWidth <= chart.clientWidth + 1
      && labels.length > 0
      && labels.every((label) => {
        const rect = label.getBoundingClientRect();
        return rect.left >= chartRect.left - 1
          && rect.right <= chartRect.right + 1
          && label.scrollWidth <= label.clientWidth + 1;
      });
  }))).toBe(true);
  for (const theme of ['Dark', 'Light'] as const) {
    await page.getByRole('button', { name: /^Colour theme,/u }).click();
    await page.getByRole('option', { name: `${theme} theme` }).click();
    await expect(brandRisk).toBeVisible();
    await expect(brandRisk.locator('.factor-list')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  expect(lookupRequests).toHaveLength(2);
  expect(lookupRequests.every((url) => !new URL(url).searchParams.has('task'))).toBe(true);

  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
});

test('a task-only Lookup navigation preserves the existing in-memory depth choice', async ({ page }) => {
  await page.goto('/lookup');
  await page.getByRole('radio', { name: /Fast/u }).check();
  await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/ }).click();
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/lookup?task=acquisition';
    link.textContent = 'Open task context';
    document.body.append(link);
    link.click();
  });
  await expect(page).toHaveURL(/\/lookup\?task=acquisition$/u);
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();
});

test('same-route Lookup URL changes reconcile retained evidence, depth, and transient task context', async ({ page }) => {
  test.slow();
  const retainedDomain = 'retained-fast.invalid';
  await page.addInitScript(() => {
    localStorage.setItem('whoisleuth:lookup-presentation:v1', JSON.stringify({ version: 1, task: 'brand' }));
  });
  await page.route('**/api/lookup?*', async (route) => {
    const url = new URL(route.request().url());
    const domain = url.searchParams.get('q') || retainedDomain;
    if (domain === '192.0.2.20' || domain === 'AS64497') {
      const type = domain.startsWith('AS') ? 'asn' : 'ipv4';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          query: domain,
          type,
          availability: { applicable: false, type },
          rdap: { upstreamStatus: 200, parsed: {} },
          whois: { skipped: true, detail: 'WHOIS is omitted in fast RDAP-only mode.' },
          diagnostics: {
            rdap: { status: 'success' },
            whois: { status: 'skipped' },
            availability: { status: 'not_applicable' },
          },
        }),
      });
      return;
    }
    const fixture = sectionedLookupFixture(domain);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fixture,
        availability: { ...fixture.availability, deepScanComplete: url.searchParams.get('fast') !== '1' },
      }),
    });
  });
  const navigate = async (href: string) => {
    await page.evaluate((destination) => {
      const link = document.createElement('a');
      link.href = destination;
      link.textContent = 'Lookup context link';
      document.body.append(link);
      link.click();
    }, href);
    await expect.poll(() => {
      const current = new URL(page.url());
      return `${current.pathname}${current.search}`;
    }).toBe(href);
  };

  await page.goto('/lookup');
  await page.locator('#query').fill(retainedDomain);
  await page.getByRole('radio', { name: /Fast/u }).check();
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();

  await navigate('/lookup?depth=deep&task=acquisition');
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await expect(page.locator('#query')).toHaveValue(retainedDomain);
  await expect(page.locator('#result')).toHaveCount(0);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  await expect(analystQuestion(page)).toHaveValue('acquisition');

  await navigate('/lookup?task=incident');
  await expect(page.getByRole('radio', { name: /Deep/u })).toBeChecked();
  await expect(analystQuestion(page)).toHaveValue('incident');
  await navigate('/lookup');
  await expect(analystQuestion(page)).toHaveValue('brand');

  await page.getByRole('radio', { name: /Fast/u }).check();
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  await navigate('/lookup?q=next-target.invalid&depth=fast&task=owned');
  await expect(page.locator('#query')).toHaveValue('next-target.invalid');
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();
  await expect(page.locator('#result')).toHaveCount(0);
  await page.getByRole('button', { name: 'Run lookup' }).click();
  await expect(page.locator('#result')).toBeVisible();
  await expect(analystQuestion(page)).toHaveValue('owned');

  await navigate('/lookup?q=%00ignored&depth=DEEP&task=OWNED');
  await expect(page.locator('#query')).toHaveValue('next-target.invalid');
  await expect(page.getByRole('radio', { name: /Fast/u })).toBeChecked();
  await expect(analystQuestion(page)).toHaveValue('brand');
  await page.goBack();
  await expect(analystQuestion(page)).toHaveValue('owned');
  await page.goBack();
  await expect(page).toHaveURL(/\/lookup$/u);
  await expect(analystQuestion(page)).toHaveValue('brand');
  await page.goForward();
  await expect(analystQuestion(page)).toHaveValue('owned');

  for (const [genericTarget, targetType] of [['192.0.2.20', 'ipv4'], ['AS64497', 'asn']] as const) {
    for (const completedDepth of ['fast', 'deep'] as const) {
      await navigate('/lookup');
      await page.locator('#query').fill(genericTarget);
      await page.getByRole('radio', { name: new RegExp(completedDepth, 'iu') }).check();
      await page.getByRole('button', { name: 'Run lookup' }).click();
      await expect(page.locator('#result')).toBeVisible();
  await page.locator('.local-nav a[href="#relationships-history"]').click();
      await page.getByRole('tab', { name: /^Evidence/u }).click();
      await expect(page.locator('.target-detail-copy')).toContainText(`${targetType} · ${completedDepth} lookup`);

      const otherDepth = completedDepth === 'fast' ? 'deep' : 'fast';
      await page.getByRole('radio', { name: new RegExp(otherDepth, 'iu') }).check();
      await expect(page.locator('.target-detail-copy')).toContainText(`${targetType} · ${completedDepth} lookup`);
      await page.locator('#console-navigation').getByRole('link', { name: /^Dashboard/u }).click();
      await page.locator('#console-navigation').getByRole('link', { name: /^Lookup/u }).click();
      await expect(page.locator('#result')).toBeVisible();
      await expect(page.getByRole('radio', { name: new RegExp(otherDepth, 'iu') })).toBeChecked();
  await page.locator('.local-nav a[href="#relationships-history"]').click();
      await page.getByRole('tab', { name: /^Evidence/u }).click();
      await expect(page.locator('.target-detail-copy')).toContainText(`${targetType} · ${completedDepth} lookup`);

      await navigate(`/lookup?q=${encodeURIComponent(genericTarget)}&depth=${otherDepth}`);
      await expect(page.locator('#result')).toHaveCount(0);
    }
  }
});
