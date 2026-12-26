import AxeBuilder from '@axe-core/playwright';

import { retainedEvidenceFile, retainedRecheckCase, RETAINED_LATER_AT } from './case-recheck-retained-fixtures';
import { caseRecord } from './case-test-fixtures';
import { openRetainedFiles } from './case-attachment-fixtures';
import { expect, test } from './fixtures';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';

const AT = '2026-08-01T00:00:00.000Z', HOST = 'www.mail.example';

/** Needs DNS for a host and the registry for the domain above it: one Lookup covers both. */
const mailCase = () => caseRecord({ id: 'mail-case', domain: 'mail.example',
  evidencePins: [
    { id: 'mx-pin', category: 'dns', field: 'dns.mx', label: 'MX hosts', value: 'mx1.host.example', source: 'DNS', observedAt: AT, observationHostname: HOST, sourceState: 'complete', completeness: 'complete', limitations: [], createdAt: AT },
    { id: 'registrar-pin', category: 'registration', field: 'registration.registrar', label: 'Registrar', value: 'Example Registrar', source: 'Registry RDAP', observedAt: AT, observationHostname: 'mail.example', sourceState: 'complete', completeness: 'complete', limitations: [], createdAt: AT },
  ],
  assertions: [['mx-question', 'Did mail move?', HOST, 'mx-pin'], ['registrar-question', 'Did the registrar change?', 'mail.example', 'registrar-pin'], ['manual-question', 'Is the notice still displayed?', HOST, null]].map(([id, statement, targetHostname, baselinePinId]) =>
    ({ id, kind: 'next_step', statement, state: 'open', createdAt: AT, updatedAt: AT, recheck: { targetHostname, baselinePinId, conditions: 'The same source.' } })),
} as Parameters<typeof caseRecord>[0]);

test('saved evidence is matched first and only the missing Lookups are planned, without a request or a change', async ({ page }) => {
  await page.clock.setFixedTime('2026-08-20T00:00:00.000Z');
  const retained = await retainedRecheckCase();
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [retained, mailCase()] }) }, { clearStorage: true, destination: `/cases?case=${retained.id}` });
  const files = await openRetainedFiles(page);
  await files.getByLabel('Choose original files', { exact: true }).setInputFiles([
    retainedEvidenceFile('earlier-evidence.json', '2026-07-20T00:00:00.000Z', ['ns0.example.test']), retainedEvidenceFile('later-evidence.json', RETAINED_LATER_AT, ['ns2.example.test'])]);
  await files.getByLabel('Source', { exact: true }).fill('Saved Lookup evidence');
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files.getByRole('button', { name: 'Download original later-evidence.json', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'All Cases', exact: true }).click();
  const before = (await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records, requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });
  await page.getByText(/^Plan missing rechecks/u).click();
  const plan = page.getByRole('region', { name: 'Plan of missing rechecks', exact: true });
  const check = plan.getByRole('button', { name: /^Check saved evidence for/u });
  await expect(check, 'questions without a due date are the analyst’s choice').toBeDisabled();
  await plan.getByRole('button', { name: /^Include all/u }).click();
  await check.click();
  await expect(plan.getByRole('heading', { level: 2 })).toBeFocused();

  const held = plan.getByRole('region', { name: 'Saved evidence to review first', exact: true }).locator('ul.rows > li');
  await expect(held).toHaveCount(2);
  for (const row of await held.all()) {
    await expect(row).toContainText('later-evidence.json');
    await expect(row).not.toContainText('earlier-evidence.json');
  }
  const needed = plan.getByRole('region', { name: 'Lookups still needed', exact: true }).locator('ul.rows > li');
  await expect(needed).toHaveCount(1);
  await expect(needed.getByRole('heading', { level: 4 })).toHaveText(`Deep Lookup of ${HOST}`);
  await expect(needed.locator('ol > li')).toHaveCount(2);
  await expect(plan.getByRole('region', { name: 'Needs a manual check', exact: true }).locator('ul.rows > li')).toHaveCount(1);

  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.recheck-plan').analyze()).violations).toEqual([]);
  }

  // A held question can be planned again, and the plan never survives a different selection.
  await held.first().getByRole('button', { name: /^Plan a new Lookup instead/u }).click();
  await expect(needed).toHaveCount(2);
  await needed.getByRole('button', { name: /^Use the saved evidence/u }).click();
  await expect(needed).toHaveCount(1);
  await plan.getByRole('checkbox', { name: /^Did mail move/u }).uncheck();
  await expect(needed).toHaveCount(0);
  await expect(plan.getByRole('status')).toContainText('Check again');
  await check.click();
  await expect(needed.getByRole('heading', { level: 4 }), 'without the host question the registry alone is enough').toHaveText('Fast Lookup of mail.example');
  await expect(needed.getByRole('link', { name: 'Prepare in Lookup for mail.example' })).toHaveAttribute('href', /[?&]depth=fast(?:&|#)/u);
  expect((await readBrowserLocalCollection(page, 'cases', { minimumRecords: 2 })).records).toEqual(before);

  await held.first().getByRole('link').click();
  const form = page.getByRole('form', { name: 'Record a recheck', exact: true }), question = form.getByRole('combobox', { name: 'Saved question', exact: true });
  await expect(question).toHaveValue('nameserver-question');
  await expect(question).toBeFocused();
  expect(requests).toEqual([]);
});

test('preparing a planned Lookup fills in the target and waits for the analyst', async ({ page }) => {
  await page.clock.setFixedTime('2026-08-20T00:00:00.000Z');
  await page.goto('/cases');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [mailCase()] }) }, { clearStorage: true, destination: '/cases' });
  const lookups: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/lookup') lookups.push(request.url()); });
  await page.getByText(/^Plan missing rechecks/u).click();
  const plan = page.getByRole('region', { name: 'Plan of missing rechecks', exact: true });
  await plan.getByRole('checkbox', { name: /^Did mail move/u }).check();
  await plan.getByRole('button', { name: /^Check saved evidence for/u }).click();
  await plan.getByRole('link', { name: `Prepare in Lookup for ${HOST}`, exact: true }).click();
  await expect(page).toHaveURL(/\/lookup\?q=www\.mail\.example&depth=deep&case=mail-case#query$/u);
  await expect(page.locator('#query')).toHaveValue(HOST);
  await expect(page.getByRole('button', { name: 'Run lookup', exact: true })).toBeEnabled();
  expect(lookups).toEqual([]);
});
