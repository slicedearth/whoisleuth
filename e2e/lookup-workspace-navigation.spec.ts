import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { INTELLIGENCE_CAPABILITIES, LONG_LOOKUP_SUBJECT, LONG_NAMESERVERS, longLookupFixture, sectionedLookupFixture } from './lookup-design-fixtures';
import { openFactInPlace, openSectionInPlace, openTopicInPlace } from './reading-geometry';
import { openConsoleSettings, currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, openLookupOptions, readBrowserLocalCollection, useTheme } from './helpers';
import { createWorkspace, switchWorkspace } from './browser-workspace-fixtures';
import { caseRecord } from './case-test-fixtures';

test.describe('Touch navigation within a Lookup', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('a failed web observation is explained once without combining its selectable facts', async ({ page }) => {
    const result = sectionedLookupFixture('unavailable.test');
    const http = {
      ...result.availability.http, status: 'error', complete: false, finalUrl: null,
      redirects: [], redirectCount: 0, response: null, limitations: ['The request timed out.'],
    };
    await page.route('**/api/lookup?*', route => route.fulfill({
      json: { ...result, availability: { ...result.availability, http } },
    }));
    await page.goto('/lookup');
    await page.locator('#query').fill(result.query);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).tap();
    const facts = page.getByRole('region', { name: 'Key facts', exact: true });
    const failure = facts.locator('.source-failure').filter({ hasText: 'HTTP' });
    await expect(failure).toHaveCount(1);
    await expect(failure).toContainText('HTTP · error');
    await expect(failure.locator('time')).toHaveAttribute('datetime', http.observedAt);
    const issuer = facts.locator('[data-fact-id="tls.issuer"]');
    await expect(issuer).toBeVisible();
    const issuerButton = issuer.getByRole('button', { name: /^TLS issuer/ });
    await expect(issuerButton).toHaveAccessibleDescription('TLS');
    await expect(issuer.getByText('TLS', { exact: true })).toHaveCount(1);
    await issuerButton.tap();
    await expect(issuerButton).toHaveAttribute('aria-expanded', 'true');
    await expect(issuer.getByText('TLS', { exact: true })).toHaveCount(1);
    await facts.getByRole('button', { name: 'Select facts' }).tap();
    for (const label of ['Final origin', 'HTTP status']) {
      const box = facts.getByRole('checkbox', { name: 'Keep on comparison shelf: ' + label, exact: true });
      await box.check();
      await expect(box).toBeChecked();
    }
  });

  test('the active Lookup section stays visible when rotating into portrait', async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 320 });
    await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture('rotate.example') }));
    await page.goto('/lookup');
    await page.locator('#query').fill('rotate.example');
    await page.getByRole('button', { name: 'Run lookup', exact: true }).tap();
    const tab = page.locator('.local-nav a[href="#source-quality"]');
    await tab.tap();
    await expect(tab).toHaveAttribute('aria-current', 'location');
    await page.setViewportSize({ width: 320, height: 700 });
    await expect.poll(() => tab.evaluate(link => {
      const strip = link.closest('.local-nav')!.getBoundingClientRect();
      const bounds = link.getBoundingClientRect();
      return bounds.left >= strip.left - 1 && bounds.right <= strip.right + 1;
    })).toBe(true);
  });

  test('swiping past an expanded fact and tapping plain DNS text keep the reading position', async ({ page }) => {
    await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture('reading.example') }));
    await page.goto('/lookup');
    await page.locator('#query').fill('reading.example');
    await page.getByRole('button', { name: 'Run lookup', exact: true }).tap();

    const position = () => page.evaluate(() => new Promise<number>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(scrollY)));
    }));
    const origin = page.locator('button.fact').filter({ hasText: 'Final origin' });
    await origin.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await origin.tap();
    await expect(origin).toHaveAttribute('aria-expanded', 'true');
    const start = await position();
    await page.evaluate(() => window.scrollBy(0, 500));
    const lower = await position();
    expect(lower).toBeGreaterThan(start + 350);
    await page.setViewportSize({ width: 390, height: 785 });
    expect(Math.abs(await position() - lower)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(Math.abs(await position() - lower)).toBeLessThanOrEqual(1);

    for (const [section, label] of [['web-evidence', 'Nameservers'], ['relationships-history', 'Evidence map']] as const) {
      const tab = page.locator(`.local-nav a[href="#${section}"]`);
      await tab.tap();
      const text = page.locator(`#${section}`).getByText(label, { exact: true }).first();
      await expect(tab).toHaveAttribute('aria-current', 'location');
      await expect(text).toBeVisible();
      await position();
      await text.evaluate(node => node.scrollIntoView({ block: 'center' }));
      const reading = await position();
      expect(reading).toBeGreaterThan(300);
      // A locator tap may scroll again before dispatch. Tap the visible text
      // at its screen position, as on a phone, without any automatic repositioning.
      const point = await text.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        return { x, y, visible: element.contains(document.elementFromPoint(x, y)) };
      });
      expect(point.visible).toBe(true);
      await page.touchscreen.tap(point.x, point.y);
      expect(Math.abs(await position() - reading)).toBeLessThanOrEqual(1);
      await expect(tab).toHaveAttribute('aria-current', 'location');
    }
  });
});

test('Lookup evidence navigation and its target remain below the console header', async ({ page }, testInfo) => {
  test.slow();
  await page.route('**/api/lookup?*', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(sectionedLookupFixture('workspace-evidence.invalid')),
  }));
  await page.goto('/lookup');
  await page.locator('#query').fill('workspace-evidence.invalid');
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await expect(page.locator('#result')).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const [width, height] of [[1280, 720], [1024, 768], [390, 844], [320, 700], [1920, 1080], [2560, 1440]] as const) {
      await page.setViewportSize({ width, height });
      const index = page.getByRole('navigation', { name: 'Result sections' });
      await index.locator('a[href="#overview"]').click();
      await expect(page.locator('.key-facts')).toBeVisible();
      await index.scrollIntoViewIfNeeded();
      const top = await index.evaluate(nav => nav.getBoundingClientRect().top);
      const registration = index.locator('a[href="#registry"]');
      await registration.click();
      await expect(registration).toHaveAttribute('aria-current', 'location');
      await expect(page.locator('#evidence-registry')).toBeVisible();
      await expect(page.locator('#registry [data-deferred-state="loading"]')).toHaveCount(0);
      await expect(page.locator('#result')).not.toHaveClass(/lookup-scroll-aligning/u);
      await expect.poll(async () => Math.abs(await index.evaluate(nav => nav.getBoundingClientRect().top) - top)).toBeLessThanOrEqual(2);
      const geometry = await page.evaluate(() => {
        const header = document.querySelector('.shell > header');
        const navigation = document.querySelector('.local-nav-shell');
        const target = document.getElementById('registry');
        if (!header || !navigation || !target) throw new Error('Lookup navigation geometry is unavailable.');
        const nav = navigation.getBoundingClientRect();
        const section = target.getBoundingClientRect();
        return { headerBottom: header.getBoundingClientRect().bottom, navTop: nav.top, navBottom: nav.bottom,
          navRight: nav.right, targetTop: section.top, targetLeft: section.left,
          sideRail: getComputedStyle(navigation.querySelector('.local-nav')!).flexDirection === 'column' };
      });
      expect(geometry.navTop).toBeGreaterThanOrEqual(geometry.headerBottom + 4);
      expect(geometry.sideRail).toBe(false);
      expect(geometry.targetTop).toBeGreaterThanOrEqual(geometry.navBottom + 4);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`lookup-navigation-${theme}-${width}.png`) }); }
      if (width === 320 || width === 1280) {
        await index.locator('a[href="#overview"]').click();
        await page.getByRole('button', { name: 'Explain terms' }).click();
        const guide = page.locator('.field-guide');
        await expect(guide).toHaveJSProperty('open', true);
        const browse = guide.getByRole('button', { name: 'Browse the full glossary' });
        await browse.focus();
        const position = await page.evaluate(() => window.scrollY);
        await browse.press('Enter');
        const glossary = page.getByRole('dialog', { name: 'Glossary' });
        await glossary.getByRole('searchbox').fill('Autonomous System Number');
        await expect(glossary.locator('dt')).toHaveText(['ASN']);
        await expectNoHorizontalOverflow(page);
        await page.keyboard.press('Escape');
        await expect(browse).toBeFocused();
        expect(await page.evaluate(() => window.scrollY)).toBe(position);
        await page.getByRole('button', { name: 'Back to key facts' }).click();
      }
    }
  }
});

for (const [width, height] of [[320, 700], [768, 1024], [1440, 720]] as const) {
  test(`a long key fact, each section and a topic open where they are pressed at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.route('**/api/lookup?*', route => route.fulfill({ json: longLookupFixture() }));
    await page.goto('/lookup');
    await page.locator('#query').fill(LONG_LOOKUP_SUBJECT);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await openFactInPlace(page, 'registration.nameservers', LONG_NAMESERVERS.join(', '));
    for (const section of ['relationships-history', 'web-evidence', 'registry']) await openSectionInPlace(page, section);
    await openTopicInPlace(page, 'Registration topics', 'Published records');
    await expectNoHorizontalOverflow(page);
  });
}

test('Lookup keeps completed evidence identity and a return to the saved Case without recollecting', async ({ page }) => {
  const id = 'lookup-workspace-case';
  const domain = 'workspace-evidence.invalid';
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [caseRecord({ id, domain })] }),
  }, { destination: `/cases?case=${id}` });
  await expect(page.locator(`#case-head-${id}`)).toBeVisible();
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  let collections = 0;
  await page.route('**/api/lookup?*', route => {
    collections += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sectionedLookupFixture(domain)) });
  });
  await page.locator('.case-more > summary').click();
  await page.getByRole('link', { name: 'Look up domain', exact: true }).click();
  const selected = page.getByRole('region', { name: 'Selected Case', exact: true });
  await expect(selected.getByRole('link', { name: domain, exact: true })).toBeVisible();
  await page.reload();
  await expect(selected.getByRole('link', { name: domain, exact: true })).toBeVisible();
  expect(collections).toBe(0);
  await page.getByRole('radio', { name: /Deep/u }).check();
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  const header = page.locator('.result-head');
  await expect(header.getByRole('heading', { name: domain, exact: true })).toBeVisible();
  await expect(header).toContainText('Deep lookup');
  const observed = await header.locator('time').getAttribute('datetime');
  expect(observed).toBe('2026-07-13T00:00:00.000Z');
  await page.getByRole('radio', { name: /Fast/u }).check();
  await page.locator('#query').fill('different-workspace.invalid');
  await expect(header).toContainText('Deep lookup');
  await expect(header.locator('time')).toHaveAttribute('datetime', observed!);
  await header.getByRole('link', { name: 'Open saved Case', exact: true }).click();
  await expect(page).toHaveURL(`/cases?case=${id}`);
  await page.getByRole('link', { name: 'Return to Lookup', exact: true }).click();
  await expect(header.getByRole('heading', { name: domain, exact: true })).toBeVisible();
  await expect(page.locator('.local-nav a[href="#case-response"][aria-current]')).toBeVisible();
  expect(collections).toBe(1);
  const after = await readBrowserLocalCollection(page, 'cases');
  expect(after.manifest.revision).toBe(before.manifest.revision);
  expect(after.records).toEqual(before.records);
});

test('explicit Lookup Case context can be cleared and invalid references do not select another record', async ({ page }) => {
  const id = 'lookup-linked-case';
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [caseRecord({ id, domain: 'linked-case.invalid' })] }),
  }, { destination: `/lookup?q=linked-case.invalid&case=${id}` });
  const selected = page.getByRole('region', { name: 'Selected Case', exact: true });
  await expect(selected).toContainText('linked-case.invalid');
  await selected.getByRole('button', { name: 'Clear Case selection' }).click();
  await page.evaluate(() => { location.hash = 'query'; });
  await expect(selected).toHaveCount(0);
  await page.goto('/lookup?q=linked-case.invalid&case=invalid%20reference');
  await expect(page.getByRole('status').filter({ hasText: 'The Case reference is invalid.' })).toBeVisible();
  await expect(selected).toHaveCount(0);
  await page.goto('/lookup?case=missing-workspace-case');
  await expect(selected).toContainText('no longer in this workspace');
  expect((await readBrowserLocalCollection(page, 'cases')).records).toHaveLength(1);
});

for (const reference of ['missing-reference', 'invalid%20reference', '']) {
  test(`a Case link that cannot be selected saves nothing elsewhere: ${reference || 'empty'}`, async ({ page }) => {
    const domain = 'linked-case.invalid', other = caseRecord({ id: 'only-other-case', domain });
    await page.route('**/api/lookup?*', route => route.fulfill({ json: { ...sectionedLookupFixture(domain), observedAt: '2026-08-06T00:00:00.000Z' } }));
    await migrateLegacyBrowserData(page, {
      'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [other] }),
    }, { destination: `/lookup?q=${domain}&depth=fast&case=${reference}` });
    const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    for (const depth of [/Fast/u, /Deep/u]) {
      // Another depth takes the launch link out of the address. The result still belongs to it.
      await openLookupOptions(page);
      await page.getByRole('radio', { name: depth }).check();
      await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
      await page.locator('.local-nav a[href="#web-evidence"]').click();
      const dns = page.locator('.source-checkpoint', { has: page.locator('summary', { hasText: 'Pin DNS facts to Case' }) });
      await dns.locator(':scope > summary').click();
      await expect(dns.getByRole('status')).toContainText('unavailable for this domain');
      await expect(dns.getByRole('button', { name: 'Save lookup to Case', exact: true })).toHaveCount(0);
    }
    const unchanged = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
    expect(unchanged.manifest.revision).toBe(before.manifest.revision);
    expect(unchanged.records).toEqual(before.records);
    // Choosing the incident is what allows the save.
    await page.locator('.source-checkpoint').getByRole('link', { name: 'Open Case and response', exact: true }).click();
    const card = page.locator('.case-card');
    await expect(card.getByRole('button', { name: 'Create case', exact: true })).toHaveCount(0);
    await card.getByRole('combobox', { name: 'Incident Case', exact: true }).selectOption(other.id);
    await card.getByRole('button', { name: /^Refresh case evidence/u }).click();
    const saved = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: before.manifest.revision + 1 });
    expect(saved.records.map(record => [record.value.id, record.value.evidenceHistory.length])).toEqual([[other.id, 1]]);
  });
}

test('optional sources are compact, keyboard accessible and retain explicit Deep consent', async ({ page }, testInfo) => {
  await page.route('**/api/capabilities', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ...INTELLIGENCE_CAPABILITIES,
      features: [...INTELLIGENCE_CAPABILITIES.features, { id: 'website_probe', status: 'supported', execution: 'hosted', scanModes: ['deep'] }],
    }),
  }));
  let collections = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/lookup') collections += 1; });
  await page.goto('/lookup');
  await page.locator('#query').fill('optional-evidence.invalid');
  const summary = page.getByRole('button', { name: /^Optional sources/u });
  const option = page.getByRole('checkbox', { name: /Search archived URLscan verdicts/u });
  await expect(summary).toHaveText('Optional sources');
  await expect(summary).toHaveAttribute('aria-pressed', 'false');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(option).toBeVisible();
  await expect(option).toBeDisabled();
  await page.getByRole('radio', { name: /Deep/u }).check();
  await option.check();
  await summary.click();
  await expect(summary).toContainText('(1)');
  await expect(option).not.toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const [width, height] of [[1280, 720], [1024, 768], [390, 844], [320, 700], [1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width: width!, height: height! });
      await page.locator('#query').scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`lookup-form-${theme}-${width}.png`) }); }
    }
  }
  await page.getByRole('radio', { name: /Fast/u }).check();
  await expect(summary).toContainText('(1)');
  await summary.click();
  await expect(option).toBeChecked();
  await expect(option).toBeDisabled();
  await page.getByRole('radio', { name: /Deep/u }).check();
  const contacts = page.getByRole('checkbox', { name: /Retrieve security.txt contacts/u });
  await contacts.check();
  await page.getByRole('button', { name: 'Request plan', exact: true }).click();
  const plannedContacts = page.getByRole('list', { name: 'Planned source families' }).getByRole('listitem').filter({ has: page.getByText('security.txt', { exact: true }) });
  await expect(plannedContacts.locator('small')).toHaveText('included');
  await page.locator('#query').fill('192.0.2.1');
  await expect(plannedContacts).toHaveCount(0);
  await summary.click();
  await expect(contacts).toBeChecked();
  await expect(contacts).toBeDisabled();
  await expect(summary).toHaveText('Optional sources');
  await page.locator('#query').fill('optional-evidence.invalid');
  await expect(contacts).toBeEnabled();
  await expect(summary).toContainText('(2)');
  await page.getByRole('button', { name: 'Request plan', exact: true }).click();
  await expect(plannedContacts.locator('small')).toHaveText('included');
  expect(collections).toBe(0);
});

test('the tray keeps the exact boundary but offers a full copy for oversized nameserver lists', async ({ page }) => {
  const names = (extra: number) => Array.from({ length: 64 }, (_, index) =>
    'ns' + String(index).padStart(2, '0') + '.' + 'x'.repeat(49 + (index === 0 ? extra : 0)) + '.example');
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    const result = sectionedLookupFixture(domain, names(domain === 'fits.test' ? 2 : 3));
    return route.fulfill({ json: result });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/lookup');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: (value: string) => { document.body.dataset.copied = value; },
  } }));
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  for (const [domain, size] of [['fits.test', 4096], ['oversized.test', 4097]] as const) {
    if (size > 4096) await page.getByRole('button', { name: 'Edit target', exact: true }).click();
    await page.locator('#query').fill(domain);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    const full = names(size - 4094).join(', ');
    expect(full).toHaveLength(size);
    await facts.getByRole('button', { name: /^Nameservers /u }).click();
    await facts.getByRole('button', { name: 'Add to tray', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: size === 4096 ? 'Added to investigation tray' : /4,096.*Copy value/u })).toBeInViewport();
    await facts.getByRole('button', { name: 'Copy value', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-copied', full);
  }
  await openConsoleSettings(page);
  await page.getByRole('button', { name: 'Investigation tray (1)' }).click();
  const tray = page.getByRole('dialog', { name: 'Investigation tray' });
  await expect(tray).toContainText(names(2).join(', '));
  await expect(tray).not.toContainText('oversized.test');
});

test('the focus shortcut returns from a secondary tool to the Lookup input', async ({ page }) => {
  await page.goto('/lookup?tool=review-svg');
  const tools = page.getByRole('group', { name: 'Lookup tools' });
  const svg = tools.getByRole('button', { name: /SVG/u });
  await expect(svg).toHaveAttribute('aria-pressed', 'true');
  await svg.press('/');
  await expect(page.locator('#query')).toBeFocused();
  await expect(svg).toHaveAttribute('aria-pressed', 'false');
  const query = page.locator('#query');
  await query.press('/');
  await expect(query).toHaveValue('/');
  await query.fill('');
  await svg.click();
  for (const value of ['', 'l']) {
    await page.getByRole('button', { name: /^Workspace:/u }).click();
    await page.getByRole('combobox', { name: 'Focus Lookup', exact: true }).selectOption(value);
    await page.getByRole('button', { name: 'Close workspace' }).click();
    await svg.press('/');
    await expect(svg).toHaveAttribute('aria-pressed', 'true');
    await svg.press('l');
    await expect(svg).toHaveAttribute('aria-pressed', value ? 'false' : 'true');
  }
  await expect(query).toBeFocused();
});

test('clearing navigation leaves the live reader, selections and unsaved investigation work intact', async ({ page }) => {
  const id = 'visit-one', domain = 'workspace-evidence.invalid';
  await page.setViewportSize({ width: 1440, height: 900 });
  await migrateLegacyBrowserData(page, {
    'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [caseRecord({ id, domain })] }),
  }, { destination: `/cases?case=${id}` });
  await expect(page.locator(`#case-head-${id}`)).toBeVisible();
  await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture(domain) }));
  await page.locator('.case-more > summary').click();
  await page.getByRole('link', { name: 'Look up domain', exact: true }).click();
  await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
  await page.getByRole('button', { name: 'Keep result', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Investigation', exact: true });
  await panel.getByRole('button', { name: 'Workpad', exact: true }).click();
  const draft = panel.getByLabel('Working text');
  await draft.fill('First note');
  await panel.getByRole('button', { name: /Keep in tab/u }).click();
  await panel.getByRole('button', { name: 'Add to brief' }).click();
  await draft.fill('Second draft');
  await panel.getByRole('button', { name: 'Tab references' }).click();
  const trail = page.locator('summary').filter({ hasText: 'Navigation trail' });
  await trail.click();
  await page.getByRole('button', { name: 'Clear all tab references, visits and favourites' }).click();
  await expect(trail).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Working set', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close tab references' }).click();
  await page.getByRole('button', { name: 'Working set', exact: true }).click();
  await expect(panel.getByRole('checkbox', { name: domain })).toBeChecked();
  await expect(panel.getByRole('button', { name: 'Brief 1' })).toBeVisible();
  await panel.getByRole('button', { name: 'Workpad', exact: true }).click();
  await expect(panel).toContainText('First note');
  await expect(draft).toHaveValue('Second draft');
});

test('four checked results are exactly the four columns after keyboard replacement', async ({ page }) => {
  const subjects = ['one.test', 'two.test', 'three.test', 'four.test', 'five.test'];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/lookup');
  const panel = page.getByRole('complementary', { name: 'Investigation', exact: true });
  let index = 0;
  await page.route('**/api/lookup?*', route => route.fulfill({ json: sectionedLookupFixture(subjects[index++]!) }));
  for (const name of subjects) {
    if (name !== subjects[0]) {
      await panel.getByRole('button', { name: 'Minimise' }).click();
      await page.getByRole('button', { name: 'Edit target', exact: true }).click();
    }
    await page.locator('#query').fill(name);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await page.getByRole('button', { name: 'Keep result', exact: true }).click();
    await expect(panel.getByRole('checkbox', { name, exact: true })).toBeVisible();
  }
  const last = panel.getByRole('checkbox', { name: 'five.test' });
  await expect(last).toBeDisabled();
  await expect(last).not.toBeChecked();
  await panel.getByRole('checkbox', { name: 'two.test' }).uncheck();
  await last.press('Space');
  await expect(panel.getByRole('checkbox', { checked: true })).toHaveCount(4);
  await panel.getByRole('button', { name: 'Compare (4)' }).click();
  const headers = panel.getByRole('table', { name: 'Observed values' }).getByRole('columnheader');
  await expect(headers).toHaveCount(5);
  await expect(headers).toContainText(['Observation', 'one.test', 'three.test', 'four.test', 'five.test']);
});

test('a retained comparison reopens the matching facts without collection and stays in one workspace', async ({ page }) => {
  const short = 'one.test';
  const long = 'long-subject-name-for-a-narrow-comparison.example';
  const queries = [short, long];
  const nameservers = Array.from({ length: 13 }, (_, index) => 'ns' + (index + 1) + '.' + short);
  let requests = 0;
  await page.route('**/api/lookup?*', async route => {
    const subject = queries[requests++];
    if (!subject) return route.abort();
    const fixture = sectionedLookupFixture(subject, subject === short ? nameservers : undefined);
    await route.fulfill({ json: fixture });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/lookup');
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  const panel = page.getByRole('complementary', { name: 'Investigation', exact: true });
  for (const name of queries) {
    if (name === long) await page.getByRole('button', { name: 'Edit target', exact: true }).click();
    await page.locator('#query').fill(name);
    await page.getByRole('button', { name: 'Run lookup', exact: true }).click();
    await expect(facts).toContainText('ns2.' + name);
    if (name === short) {
      const servers = facts.getByRole('button', { name: /^Nameservers /u });
      await expect(servers).toContainText('+5 more');
      await servers.click();
      await expect(servers).toContainText(nameservers.join(', '));
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: (value: string) => { document.body.dataset.copied = value; },
      } }));
      await facts.getByRole('button', { name: 'Copy value', exact: true }).click();
      await expect(page.locator('body')).toHaveAttribute('data-copied', nameservers.join(', '));
      await facts.getByRole('button', { name: 'Add to tray', exact: true }).click();
    }
    await page.getByRole('button', { name: 'Keep result', exact: true }).click();
    await expect(panel.getByRole('checkbox', { name, exact: true })).toBeChecked();
    if (name === short) await panel.getByRole('button', { name: 'Minimise' }).click();
  }
  await panel.getByRole('button', { name: 'Compare (2)', exact: true }).click();
  const matrix = panel.getByRole('table', { name: 'Observed values' });
  const cellsFor = (name: string) => matrix.getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name, exact: true }) }).getByRole('cell');
  const published = cellsFor('Registration nameservers');
  const observed = cellsFor('DNS nameservers');
  await expect(published).toHaveCount(2);
  await expect(published.first()).toContainText('ns13.' + short);
  await expect(published.first()).not.toContainText('+5 more');
  await expect(observed).toHaveCount(2);
  for (const [index, name] of queries.entries()) {
    await expect(published.nth(index)).toContainText('ns1.' + name);
    await expect(published.nth(index)).toContainText('ns2.' + name);
    await expect(observed.nth(index)).toContainText('ns1.' + name);
    await expect(observed.nth(index)).not.toContainText('ns2.' + name);
  }
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    await expectNoHorizontalOverflow(page);
    const viewport = panel.getByRole('region', { name: 'Comparison table' });
    expect(await viewport.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await panel.getByRole('button', { name: 'Source coverage' }).click();
  await expect(panel.getByRole('table', { name: 'Source coverage' }).getByRole('columnheader')).toHaveCount(3);
  await panel.getByRole('button', { name: 'Edit selection' }).click();
  await panel.getByRole('article').filter({ hasText: short }).getByRole('button', { name: 'Resume' }).click();
  await expect(facts).toContainText('ns2.' + short);
  expect(requests).toBe(2);
  await panel.getByRole('button', { name: 'Minimise' }).click();
  const settings = await openConsoleSettings(page);
  await expect(settings.getByRole('button', { name: 'Investigation tray (1)' })).toBeVisible();
  await settings.getByRole('link', { name: 'Manage workspaces', exact: true }).click();
  await expect(page.locator('#workspaces')).toBeVisible();
  const second = await createWorkspace(page, 'Separate desk');
  await switchWorkspace(page, second.name);
  await openConsoleSettings(page);
  await expect(settings.getByRole('button', { name: 'Investigation tray (0)' })).toBeVisible();
  await settings.getByRole('button', { name: 'Investigation panel' }).click();
  await expect(panel).toContainText('0/6 Lookups kept');
  await expect(panel).not.toContainText(short);
  expect(requests).toBe(2);
});
