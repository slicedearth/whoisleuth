import AxeBuilder from '@axe-core/playwright';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { expectNoHorizontalOverflow, expectOptionTextFits, openBulkFilters, openBulkWorkspaceTools, readBrowserLocalCollection, runBulkScan, selectBulkResultView, useTheme } from './helpers';

test('the comparison table dates each registrar by its own publication', async ({ page }) => {
  const domains = ['one.example', 'two.example'];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/lookup?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json: {
      availability: { applicable: true, domain, state: 'registered', confidence: 'high', registrar: { name: 'Example Registrar' },
        source: domain === domains[0] ? 'rdap' : 'whois', observedAt: '2026-07-01T12:00:00.000Z' },
      diagnostics: { version: 7, rdap: { status: domain === domains[0] ? 'success' : 'not_found', fetchedAt: '2026-07-01T10:00:00.000Z' },
        whois: { status: domain === domains[0] ? 'partial' : 'complete', queriedAt: '2026-07-01T11:30:00.000Z' }, availability: { status: 'complete' } },
    } });
  });
  await page.goto('/bulk');
  await runBulkScan(page, domains);
  await selectBulkResultView(page, 'List');
  for (const domain of domains) await page.locator('.results-table').getByLabel('Mark ' + domain, { exact: true }).check();
  await page.getByRole('button', { name: 'Compare up to 4' }).click();
  const table = page.getByRole('table', { name: 'Observed values' });
  const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Registrar', exact: true }) });
  const headers = table.getByRole('columnheader');
  await expect(headers).toHaveCount(3);
  const subjects = (await headers.allTextContents()).slice(1);
  for (const [index, domain] of domains.entries()) {
    const column = subjects.findIndex(label => label.includes(domain));
    expect(column).toBeGreaterThanOrEqual(0);
    await expect(row.getByRole('cell').nth(column)).toHaveText(index === 0 ? /RDAP.*10:00/isu : /WHOIS.*11:30/isu);
  }
  await page.getByRole('button', { name: 'Source coverage', exact: true }).click();
  const sources = page.getByRole('table', { name: 'Source coverage' });
  const registry = sources.getByRole('rowheader', { name: /^rdap$/i });
  const directory = sources.getByRole('rowheader', { name: /^whois$/i });
  await expect(registry).toBeVisible();
  await expect(sources).toContainText(/not[ _-]found/iu);
  await page.getByRole('checkbox', { name: 'Only gaps' }).check();
  await expect(registry).toHaveCount(0);
  await expect(directory).toBeVisible();
});

test('saved Bulk columns survive reload without collecting targets or dropping result evidence', async ({ page }, testInfo) => {
  let requests = 0;
  await page.route('**/api/lookup?*', async (route) => {
    requests += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      availability: { applicable: true, domain: 'columns.example', state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.goto('/bulk');
  await runBulkScan(page, ['columns.example']);
  await selectBulkResultView(page, 'List');
  await expect(page.locator('.results-heading > p')).toHaveText('1 row');
  const picker = page.locator('.column-picker');
  await picker.locator(':scope > summary').click();
  const empty = picker.getByRole('button', { name: /^Hide empty columns/u });
  await expect(empty).toHaveText('Hide empty columns (Registrar, Mutation)');
  await empty.click();
  await expect(empty).toBeDisabled();
  await expect(picker.locator(':scope > summary')).toHaveText('Columns and terms · 3 hidden');
  await expect(page.locator('td[data-label="Registrar"], td[data-label="Mutation"]')).toHaveCount(0);
  await expect(page.locator('td[data-label="Website"]')).toBeVisible();
  await picker.getByRole('button', {name:'Show all columns'}).click();
  await expect(page.locator('td[data-label="Registrar"], td[data-label="Mutation"], td[data-label="Created"]')).toHaveCount(3);
  await picker.getByRole('checkbox', { name: 'Created', exact: true }).uncheck();
  const registration = picker.getByRole('checkbox', { name: 'Registration', exact: true });
  await registration.focus();
  await page.keyboard.press('Space');
  await expect(registration).not.toBeChecked();
  await expect(registration).toBeFocused();
  await picker.getByRole('checkbox', { name: 'Registrar', exact: true }).uncheck();
  const row = page.locator('.results-table tbody tr');
  await expect(row).toHaveCount(1);
  await expect(row.locator('td[data-label="Registration"]')).toHaveCount(0);
  await expect(row.locator('td[data-label="Registrar"]')).toHaveCount(0);
  await expect(row.locator('td[data-label="Risk"]')).toHaveCount(1);
  await expect(row.locator('td[data-label="Domain"]')).toContainText('columns.example');
  await expect(row.getByRole('button', { name: 'Open Lookup for columns.example', exact: true })).toBeVisible();
  await openBulkWorkspaceTools(page, 'review');
  await page.getByRole('textbox', { name: 'New view name' }).fill('Evidence columns');
  await page.getByRole('button', { name: 'Save current view', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Bulk review action status', exact: true })).toContainText('Saved');
  const store = await readBrowserLocalCollection(page, 'bulk_review', { minimumRecords: 1 });
  const preset = store.records.find((record) => record.value.kind === 'preset');
  expect(preset?.value.kind).toBe('preset');
  if (preset?.value.kind !== 'preset') throw new Error('The view was not persisted.');
  expect(preset.value.view.columns).toEqual(['risk', 'website', 'mutation', 'review', 'case']);
  expect(JSON.stringify(preset)).not.toContain('columns.example');
  await page.reload();
  await openBulkWorkspaceTools(page, 'review');
  await page.getByRole('combobox', { name: 'Saved view for Bulk review' }).selectOption({ label: 'Evidence columns' });
  await page.getByRole('button', { name: 'Load view', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Bulk review action status', exact: true })).toContainText('No scan was started');
  expect(requests).toBe(1);
  await runBulkScan(page, ['columns.example']);
  await selectBulkResultView(page, 'List');
  await expect(row.locator('td[data-label="Registration"]')).toHaveCount(0);
  await picker.locator(':scope > summary').click();
  await expect(picker.getByRole('checkbox', { name: 'Registration', exact: true })).not.toBeChecked();
  for (const width of [320, 390, 1024, 1280, 2560, 3840]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await picker.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      if (width >= 1024) {
        const labels = await page.locator('.results-table th,.results-table .open-lookup').evaluateAll(elements =>
          elements.flatMap(element => {
            // Tablet cards retain a clipped table header for assistive technology.
            const header = element.closest('thead');
            if ((header && header.offsetHeight <= 1) || element.getBoundingClientRect().height <= 1) return [];
            const label = element.querySelector('button') ?? element;
            const text = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
            const tops = new Set<number>();
            for (let node = text.nextNode(); node; node = text.nextNode()) {
              if (!node.textContent?.trim()) continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const rect of range.getClientRects()) if (rect.height > 0) tops.add(Math.round(rect.top));
            }
            return [{ text: label.textContent.trim(), lines: tops.size }];
          }));
        expect(labels).toContainEqual({ text: 'columns.example', lines: 1 });
        if (width >= 2560) expect(labels).toContainEqual({ text: 'Risk', lines: 1 });
        expect(labels.filter(label => label.lines !== 1)).toEqual([]);
      }
      for (const input of await picker.getByRole('checkbox').all()) {
        await expect(input).toBeVisible();
        const geometry = await input.evaluate((element) => {
          const control = element.getBoundingClientRect(), owner = element.closest('fieldset')!.getBoundingClientRect();
          return { within: control.left >= owner.left && control.right <= owner.right };
        });
        expect(geometry.within).toBe(true);
      }
      if ([320, 1280, 3840].includes(width)) if (captureVisualEvidenceEnabled()) { await testInfo.attach(`columns-${width}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' }); }
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await picker.getByRole('button', { name: 'Show all columns' }).click();
  await expect(row.locator('td[data-label="Registration"] .state')).toHaveText(/^registered$/iu);
  expect(requests).toBe(2);
});

test('sorting a Bulk list by creation date shows each date with its source and keeps unknown dates last', async ({ page }) => {
  const dates: Record<string, { date?: string; source?: string }> = {
    'older.example': { date: '2009-10-02T00:00:00.000Z', source: 'rdap' }, 'newer.example': { date: '2025-02-01T00:00:00.000Z', source: 'whois' },
    'undated.example': {}, 'middle.example': { date: '2019-06-10T00:00:00.000Z', source: 'rdap' },
  };
  await page.route('**/api/lookup?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q')!, { date, source } = dates[domain]!;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      observedAt: '2026-03-01T00:00:00.000Z',
      availability: { applicable: true, domain, state: 'registered', confidence: 'high', ...(date ? { createdDateIso: date } : {}), ...(source ? { source } : {}) },
      diagnostics: { version: 7, rdap: { status: source === 'whois' ? 'error' : 'complete' }, whois: { status: source === 'whois' ? 'complete' : 'skipped' }, availability: { status: 'complete' } },
    }) });
  });
  await page.goto('/bulk');
  await runBulkScan(page, Object.keys(dates));
  await selectBulkResultView(page, 'List');
  const rows = page.locator('.results-table tbody tr'), created = page.locator('.results-table td[data-label="Created"]');
  await expect(rows).toHaveCount(4);
  await expect(created).toHaveCount(0);
  await openBulkFilters(page);
  await page.getByLabel('Desktop result sort').selectOption('created');
  const newestFirst = ['newer.example', 'middle.example', 'older.example', 'undated.example'];
  await expect(rows.locator('td[data-label="Domain"] strong')).toHaveText(newestFirst);
  await expect(created).toHaveText([/2025\s*WHOIS/u, /2019\s*RDAP/u, /2009\s*RDAP/u, '—']);
  const header = page.getByRole('columnheader', { name: 'Created', exact: true });
  await page.locator('#result-filters-toggle').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.locator('td[data-label="Domain"] strong')).toHaveText(['older.example', 'middle.example', 'newer.example', 'undated.example']);
  await expect(rows.first().locator('td[data-label="Registration"] .state')).toHaveText(/^registered$/iu);
  for (const width of [320, 390, 1024, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(created.first()).toBeHidden();
  await page.getByRole('button', { name: 'Show details for older.example', exact: true }).click();
  await expect(created.first()).toContainText('RDAP');
  await openBulkFilters(page);
  await expect(page.getByLabel('Mobile result sort')).toHaveValue('created');
});

test('Bulk marks keep row positions, separate targets and return focus beside the results', async ({ page }, testInfo) => {
  const long = 'customer-service-' + 'n'.repeat(40) + '.example';
  await page.route('**/api/lookup?*', route => route.fulfill({ json: {
    availability: { applicable: true, domain: new URL(route.request().url()).searchParams.get('q'), state: 'registered', confidence: 'high' },
    diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
  } }));
  await page.goto('/bulk');
  await runBulkScan(page, [long, 'short.example']);
  await selectBulkResultView(page, 'List');
  const table = page.locator('.results-table');
  const mark = table.getByRole('checkbox', { name: 'Mark ' + long, exact: true });
  const star = table.getByRole('button', { name: 'Add ' + long + ' to shortlist' });
  const clear = page.getByRole('button', { name: 'Clear marks' });
  const top = () => mark.evaluate(el => el.getBoundingClientRect().top + scrollY);
  for (const width of [1001, 1100, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, width === 1280 ? 'light' : 'dark');
    await expect(mark).toBeVisible();
    const box = await mark.boundingBox(), next = await star.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(24);
    expect(box!.x + box!.width).toBeLessThan(next!.x);
    expect(Math.abs(box!.y + box!.height / 2 - next!.y - next!.height / 2)).toBeLessThan(1);
    const before = await top();
    await mark.check();
    await expect(clear).toBeVisible();
    expect(Math.abs(await top() - before), 'First mark at ' + width).toBeLessThanOrEqual(1);
    if (width >= 1280) {
      const headings = table.locator('th .sort, th .fixed-heading');
      const positions = await headings.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
      expect(positions.length).toBeGreaterThan(2);
      expect(Math.max(...positions) - Math.min(...positions)).toBeLessThanOrEqual(1);
      expect(await table.evaluate(node => node.scrollWidth - node.clientWidth), 'Standard columns at ' + width).toBeLessThanOrEqual(1);
    }
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`marks-${width}.png`) });
    await clear.press('Enter');
    await expect(mark).toBeFocused();
    expect(Math.abs(await top() - before)).toBeLessThanOrEqual(1);
  }
  await mark.check();
  const targets = await new AxeBuilder({ page }).include('.results-table').withRules(['target-size']).analyze();
  expect(targets.violations).toEqual([]);
  const compare = page.getByRole('button', { name: 'Compare up to 4' });
  await compare.press('Enter');
  await page.getByRole('button', { name: 'Close comparison', exact: true }).press('Enter');
  await expect(compare).toBeFocused();
  const review = page.locator('.list-tools').getByRole('button', { name: 'Mark reviewed' });
  await review.press('Enter');
  await expect(table.getByLabel('Review state for ' + long)).toHaveValue('reviewed');
  await expect(page.getByRole('status', { name: 'Bulk review action status' })).toHaveText('1 row marked reviewed.');
  await expect(page.getByRole('region', { name: 'Undo analyst change' }).getByText('1 row', { exact: true })).toBeVisible();
  await expect(review).toBeFocused();
  await table.getByRole('button', { name: 'Create case for ' + long }).click();
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectOptionTextFits(table.getByLabel('Disposition for ' + long), 'all');
    await expectOptionTextFits(table.getByLabel('Review state for ' + long), 'all');
    expect(await table.evaluate(node => node.scrollWidth - node.clientWidth), 'After Case creation at ' + width).toBeLessThanOrEqual(1);
  }
  for (const width of [900, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(page.getByText('1 marked', { exact: true })).toBeVisible();
    await expect(clear).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  await clear.click();
  await expect(clear).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(mark).not.toBeChecked();
});

test('marks and column arrangement follow the active results but never a replacement scan', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  let lookups = 0;
  await page.route('**/api/lookup?*', route => {
    lookups++;
    const domain = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json: {
      availability: { applicable: true, domain, state: 'registered', confidence: 'high' },
      diagnostics: { version: 7, rdap: { status: 'complete' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    } });
  });
  await page.goto('/bulk');
  const domain = 'columns.example';
  await runBulkScan(page, [domain]);
  await selectBulkResultView(page, 'List');
  const mark = page.getByRole('checkbox', { name: 'Mark ' + domain, exact: true });
  await mark.check();
  const columnSet = page.getByRole('combobox', { name: 'Column set' });
  await columnSet.selectOption('Review');
  const arrange = page.getByRole('button', { name: 'Arrange columns' });
  await arrange.click();
  const pin = page.getByRole('button', { name: 'Pin risk', exact: true });
  await pin.click();
  const width = page.getByRole('slider', { name: 'risk minimum width' });
  await width.press('Home');
  await width.press('ArrowRight');
  await selectBulkResultView(page, 'Review');
  await selectBulkResultView(page, 'List');
  await arrange.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(width).toHaveValue('120');
  await pin.click();
  await page.getByRole('button', { name: 'Open Lookup for ' + domain }).click();
  await expect(page.locator('#query')).toHaveValue(domain);
  await page.goBack();
  await expect(mark).toBeChecked();
  await expect(columnSet).toHaveValue('Review');
  await arrange.click();
  await expect(width).toHaveValue('120');
  expect(lookups).toBe(1);
  await page.getByRole('button', { name: 'Scan again', exact: true }).click();
  await expect(mark).not.toBeChecked();
  await expect.poll(() => lookups).toBe(2);
});
