import { openConsoleView } from './console-navigation';
import { createCase, updateCase, buildCaseExport } from '../packages/cases/case-model.mts';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { currentBrandProfileBrowserStore, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';

const NOW = '2026-06-01T00:00:00.000Z';

test('a fictional release decision follows the evidence and returns to the same version', async ({ page }) => {
  await page.goto('/examples');
  await page.getByRole('button', { name: 'Check the fictional releases' }).press('Enter');
  const review = page.locator('#client-versions').locator('..');
  await expect(review.getByRole('status')).toContainText('Version 3');
  const v3 = review.getByRole('button', { name: /v3 .*reintroduced/u });
  await v3.press('Enter');
  const evidence = review.getByRole('article', { name: 'Release evidence' });
  await expect(evidence).toBeFocused();
  await expect(evidence).toContainText('sign-in');
  for (const width of [320, 390, 768, 1280]) for (const theme of ['dark', 'light'] as const) {
    await page.setViewportSize({ width, height: 850 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    await expect(evidence).toBeVisible();
  }
  // A wide viewport can leave a narrow article alongside the guide navigation.
  await page.locator('html').evaluate(root => { root.style.zoom = '2'; });
  for (const name of ['Example type', 'Format']) {
    const filter = page.getByRole('combobox', { name, exact: true });
    await filter.scrollIntoViewIfNeeded();
    await expect(filter).toBeInViewport({ ratio: 1 });
  }
  await expectNoHorizontalOverflow(page);
  await evidence.getByRole('button', { name: 'Return to release' }).press('Enter');
  await expect(v3).toBeFocused();
  expect((await new AxeBuilder({ page }).include('.decision-review').analyze()).violations).toEqual([]);
});

test('reviewing client continuity and channel instructions never edits the active profile', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  const id = 'client-releases';
  const profile = { id, name: 'Fictional service', officialDomains: ['service.example'], productNames: [], tlds: ['example'],
    allowlistedDomains: [], approvedPartnerDomains: [], createdAt: NOW, updatedAt: NOW };
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile]),
    'whois-rdap-active-brand-profile-v1': id,
  }, { destination: '/brands?workbench=continuity' });
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  const tool = page.getByRole('region', { name: 'Profile tools' });
  for (const [name, evidence] of [
    ['continuity', 'reintroduced'], ['drill', 'registration without usual-device'],
    ['preflight', 'received versus approved'], ['association', 'Certificate SHA-256'], ['referrers', 'unlisted host and origin pairs'],
  ] as const) {
    if (name === 'drill') await page.getByRole('button', { name: 'Recovery drill', exact: true }).click();
    else if (name !== 'continuity') {
      await tool.getByRole('button', { name: 'All profile tools' }).click();
      const label = { preflight: 'Customer communication preflight', association: 'App and site declarations', referrers: 'Review referring origins' }[name];
      await tool.getByRole('button', { name: label, exact: true }).click();
    }
    const review = page.locator('.decision-review');
    await review.getByRole('button', { name: 'Try a fictional example' }).press('Enter');
    await expect(review).toContainText(evidence);
    await expectNoHorizontalOverflow(page);
    if (name === 'continuity' || name === 'drill') {
      const [note] = await Promise.all([
        page.waitForEvent('download'), review.getByRole('button', { name: 'Download follow-up note' }).press('Enter'),
      ]);
      const chunks: Buffer[] = [];
      for await (const part of await note.createReadStream()) chunks.push(Buffer.from(part));
      const body = Buffer.concat(chunks).toString('utf8');
      expect(body).toContain('Fictional example');
      expect(body).toContain(name === 'drill' ? 'Simulated result: available' : 'reintroduced');
      expect(body).not.toMatch(/\.example|usual-device|registration|recovery-mail|orders/u);
    }
    await review.getByRole('button', { name: 'Clear review' }).click();
    await expect(review).not.toContainText(evidence);
  }
  expect(await readBrowserLocalCollection(page, 'brand_profiles')).toEqual(before);
});

test('an offline rule replay withholds the later registrar until the reviewer makes a decision', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': null });
  await openConsoleView(page, 'rules');
  const conditions = page.getByRole('group', { name: 'Conditions', exact: true });
  const editor = page.locator('form').filter({ has: conditions });
  async function draft(name: string, value: string) {
    await editor.getByLabel('Name', { exact: true }).fill(name);
    await conditions.getByLabel('Field').selectOption('registrar');
    await conditions.getByLabel('Comparison').selectOption('equals');
    await conditions.getByLabel('Value').fill(value);
  }
  await draft('First registrar', 'initial');
  await conditions.getByRole('button', { name: 'Add condition' }).click();
  await conditions.getByLabel('Field').nth(1).selectOption('nameservers');
  await conditions.getByLabel('Comparison').nth(1).selectOption('contains');
  await conditions.getByLabel('Value').nth(1).fill('ns5-');
  await editor.getByRole('button', { name: 'Create custom rule' }).click();
  await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('');
  await draft('Other registrar', 'replacement');
  const replay = page.locator('details').filter({ hasText: 'Replay earlier evidence against this draft' }).last();
  await replay.locator(':scope > summary').press('Enter');
  await replay.getByLabel('Baseline rule').selectOption({ label: 'First registrar' });
  const first = '2026-02-01T00:00:00Z', second = '2026-02-04T00:00:00Z';
  const nameservers = Array.from({ length: 6 }, (_, index) => 'ns' + index + '-' + 'a'.repeat(42) + '.example');
  const early = createCase({ domain: 'store.example', evidence: { registrar: 'Initial', capturedAt: first, nameservers } }, first);
  const later = updateCase([early], early.id, { evidence: { registrar: 'Replacement', capturedAt: second } }, second).record;
  const duplicate = Buffer.from(JSON.stringify(buildCaseExport([early], first)));
  await replay.getByLabel('Frozen Case exports').setInputFiles(['a', 'b'].map(name => ({
    name: name + '.json', mimeType: 'application/json', buffer: duplicate,
  })));
  await expect(replay.getByRole('alert')).toContainText('strictly advancing');
  await replay.getByLabel('Frozen Case exports').setInputFiles([later, early].map((item, i) => ({
    name: 'case-' + i + '.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(buildCaseExport([item], i ? '2026-02-02T00:00:00Z' : second))),
  })));
  await expect(replay.getByRole('heading', { name: /Checkpoint 1 of 2/u })).toBeFocused();
  await expect(replay.locator('time')).toHaveText([/01 Feb 2026.*UTC/u, /02 Feb 2026.*UTC/u]);
  await expect(replay.locator('time').first()).toHaveAttribute('datetime', new Date(first).toISOString());
  await replay.getByText('nameservers · Show full value').press('Enter');
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    const full = replay.getByText(nameservers.join(', '));
    await expect(full).toBeVisible();
    expect(await full.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await expectNoHorizontalOverflow(page);
  }
  await expect(replay).not.toContainText('Replacement');
  await expect(replay.getByText('Open next checkpoint')).toHaveCount(0);
  await replay.getByLabel('Family alias').fill('shared-template');
  await replay.getByRole('combobox', { name: 'Use', exact: true }).selectOption('assessment');
  await replay.getByLabel('Next action').selectOption('Monitor');
  await replay.getByLabel('Independent reference label').selectOption('benign');
  await replay.getByRole('button', { name: 'Reveal rule results' }).press('Enter');
  await expect(replay.getByRole('status')).toContainText('baseline: match · draft: no match');
  await expect(replay.getByText(
    'Baseline · correct: 0 of 1 labelled · abstained on 0 labelled · false positives: 1 · unknown labels excluded: 0',
    { exact: true },
  )).toBeVisible();
  await replay.getByRole('button', { name: 'Open next checkpoint' }).click();
  await expect(replay.getByRole('heading', { name: /Checkpoint 2 of 2/u })).toBeFocused();
  await expect(replay).toContainText('Replacement');
  await expect(replay.getByText('What explains the result?')).toHaveCount(0);
  await replay.getByLabel('Next action').selectOption('Monitor');
  await replay.getByRole('button', { name: 'Reveal rule results' }).press('Enter');
  await expect(replay).toContainText('registrar: different recorded evidence.');
  await conditions.getByLabel('Value').fill('Different');
  await expect(page.getByText(/Checkpoint 2 of 2/u)).toHaveCount(0);
  await conditions.getByLabel('Value').fill('replacement');
  await replay.locator(':scope > summary').press('Enter');
  await replay.getByLabel('Review mode').selectOption({ label: 'Compare rules on one frozen Case' });
  await replay.getByLabel('Historical rule export').setInputFiles({
    name: 'prior.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      schema: 'whoisleuth.detection-rules', version: 1, exportedAt: first,
      rules: [{ id: 'prior', name: 'Previous registrar', enabled: false, match: 'all',
        riskDelta: 2, tag: '', conditions: [{ field: 'registrar', operator: 'equals', value: 'initial' }] }],
    })),
  });
  await expect(replay).toContainText('not imported');
  await replay.getByLabel('Baseline rule').selectOption('prior');
  await expect(replay.getByText(/would match if enabled/)).toBeVisible();
  await replay.getByLabel('Frozen Case export').setInputFiles({
    name: 'case.json', mimeType: 'application/json', buffer: duplicate,
  });
  await expect(replay).toContainText('Fixed evidence · baseline: match · draft: no match');
  await expect(replay).toContainText('rule choice changes the result');
  await expect(replay.getByText('Baseline (if enabled) · all conditions')).toBeVisible();
  await expect(replay.getByText('Assessment only')).toHaveCount(0);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 850 });
    await useTheme(page, theme);
    if (captureVisualEvidenceEnabled()) {
      await replay.getByText('What explains the result?').evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: testInfo.outputPath(`replay-${width}.png`) });
    }
    await expectNoHorizontalOverflow(page);
  }
  await replay.getByRole('button', { name: 'Remove rule file' }).press('Enter');
  await expect(replay.getByLabel('Baseline rule').locator('option[value=prior]')).toHaveCount(0);
  await expect(replay.getByLabel('Frozen Case export')).toBeDisabled();
});
