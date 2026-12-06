import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { test, expect, isLookupEndpointUrl } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { identityEventExample, identityEventScope } from '../fixtures/identity-event-examples.mts';
import { expectNoHorizontalOverflow, useTheme, readBrowserLocalCollection } from './helpers';
import { openSeededTimelineCase, caseRecord } from './case-test-fixtures';
import { CASE_SCHEMA_VERSION } from '../packages/cases/case-record-contracts.mts';
import { IDENTITY_EVENTS_INPUT_SCHEMA, IDENTITY_EVENTS_INPUT_VERSION } from '../packages/contracts/identity-events.mts';

test('identity preview compares only explicit scope and retains the minimised report through the Case owner', async ({ page }, testInfo) => {
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  await openSeededTimelineCase(page, 'incident.example', [caseRecord({ domain: 'incident.example' })], CASE_SCHEMA_VERSION);
  await page.getByText('Review a message, link or selected file', { exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Input type').selectOption('identity');
  await intake.getByLabel('Select a file').setInputFiles({ name: 'events.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(identityEventExample())) });
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  await expect(intake.getByRole('heading', { name: 'Identity event review', exact: true })).toBeFocused();
  const events = intake.getByRole('region', { name: 'Selected identity events' });
  await expect(events).toContainText('Actor 2'); await expect(events).toContainText('unknown');
  await expect(intake.getByLabel(/Also retain the private original/u)).not.toBeChecked();
  await events.getByText('Compare an application and time window', { exact: true }).click();
  const scope = identityEventScope();
  await events.getByLabel('Application ID', { exact: true }).fill(scope.applicationId);
  await events.getByLabel('Resource tenant ID (optional)').fill(scope.tenantId);
  await events.getByLabel('Actor in this file (optional)').fill(scope.actorLabel);
  await events.getByLabel('From (ISO time with timezone)').fill(scope.startedAt);
  await events.getByLabel('Until (ISO time with timezone)').fill(scope.endedAt);
  await events.getByRole('button', { name: 'Compare supplied fields' }).focus(); await page.keyboard.press('Enter');
  await expect(events.getByRole('status')).toContainText('Exact scoped matches: 1');
  await events.getByLabel('Until (ISO time with timezone)').fill('2026-01-01T00:04:00Z');
  await expect(events.getByRole('status')).toHaveCount(0);
  await events.getByRole('button', { name: 'Compare supplied fields' }).click();
  await expect(events.getByRole('status')).toContainText('Exact scoped matches: 0');
  for (const theme of ['light', 'dark'] as const) {
    await useTheme(page, theme);
    for (const width of [320, 390, 1024, 1280]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 768 });
      await expectNoHorizontalOverflow(page);
      expect((await new AxeBuilder({ page }).include('.identity-evidence').analyze()).violations).toEqual([]);
      if (width === 320 || width === 1280) if (captureVisualEvidenceEnabled()) { await events.screenshot({ path: testInfo.outputPath(`identity-${width}-${theme}.png`) }); }
    }
  }
  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  const output = Buffer.concat(chunks).toString('utf8');
  expect(JSON.parse(output).identityEventReview.comparison.scope.endedAt).toBe('2026-01-01T00:04:00.000Z');
  expect(output).not.toMatch(/private-|192\.0\.2|userPrincipalName|token/iu);
  await intake.getByRole('button', { name: 'Save review in Case' }).click();
  await expect(intake.locator('.status')).toHaveText('Saved the review in this Case.');
  const stored = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1, minimumRevision: 2 });
  expect(JSON.stringify(stored.records)).toContain('Selected identity-event review');
  expect(JSON.stringify(stored.records)).not.toContain('private-user');
  expect(stored.records[0]!.value.evidencePins[0]).toMatchObject({ observedAt: null, completeness: 'inconclusive' });
  expect(collections).toBe(0);
});

test('a selected authorisation link compares an independent tenant and time scope without retaining the event file', async ({ page }) => {
  const requests: string[] = [];
  await page.setViewportSize({ width: 320, height: 844 });
  await openSeededTimelineCase(page, 'incident.example', [caseRecord({ domain: 'incident.example' })], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await page.route(url => isLookupEndpointUrl(url.href) || url.hostname.endsWith('.example'), route => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.getByText('Review a message, link or selected file', { exact: true }).click();
  const intake = page.locator('details.intake');
  const scope = identityEventScope(), usedLink = 'https://login.example';
  const link = `${usedLink}/private-authorisation-path?client_id=${scope.applicationId}&response_type=code&state=fixture-private-state`;
  const text = intake.getByLabel('Text to review');
  await text.fill(`${link}\nhttps://ambiguous.example/?client_id=${scope.applicationId}&client_id=${scope.tenantId}&response_type=code`);
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const open = intake.getByText('Compare with Entra sign-in events', { exact: true });
  await expect(open).toHaveCount(1);
  await open.press('Enter');
  const comparison = intake.getByRole('region', { name: 'Selected link and sign-in comparison', exact: true });
  await expect(comparison).toContainText(usedLink);
  await expect(comparison).not.toContainText('private-authorisation-path');
  const file = comparison.getByLabel('Select a sign-in export');
  const select = (value: unknown) => file.setInputFiles({ name: 'selected-sign-ins.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
  const first = identityEventExample().value[0]!;
  const selectedRows = [
    ...identityEventExample().value.slice(0, 2),
    { ...first, resourceTenantId: '33333333-3333-4333-8333-333333333333' },
    { ...first, createdDateTime: '2026-01-01T00:15:00Z' },
  ];
  await select({ value: [...selectedRows, { ignored: true }], '@odata.nextLink': 'https://events.example/next-token' });
  const events = comparison.getByRole('region', { name: 'Selected identity events' });
  await expect(events).toContainText('Invalid records omitted: 1');
  await expect(events).toContainText('another page');
  await expect(events).not.toContainText(/events\.example|private-user|Actor \d/u);
  const app = events.getByLabel('Application ID from the link');
  await expect(app).toHaveValue(scope.applicationId);
  await expect(app).not.toBeEditable();
  const compare = events.getByRole('button', { name: 'Compare supplied fields' });
  await compare.click();
  await expect(events.getByRole('alert')).toContainText('resource tenant');
  await events.getByLabel('Resource tenant ID (required)').fill(scope.tenantId);
  await events.getByLabel('From (ISO time with timezone)').fill(scope.startedAt);
  await events.getByLabel('Until (ISO time with timezone)').fill(scope.endedAt);
  await compare.press('Enter');
  await expect(events.getByRole('status')).toContainText('Exact scoped matches: 1 · Outside selected scope: 2 · Incomplete comparisons: 1');
  await expect(events.getByRole('listitem').nth(1)).toContainText('Not established (incomplete)');
  await expect(events.getByRole('listitem').nth(2)).toContainText('Tenant: different');
  await expect(events.getByRole('listitem').nth(3)).toContainText('Time: different');
  await expectNoHorizontalOverflow(page);
  expect((await new AxeBuilder({ page }).include('.link-identity').analyze()).violations).toEqual([]);

  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  const exported = Buffer.concat(chunks).toString('utf8');
  expect(JSON.parse(exported)).not.toHaveProperty('identityEventReview');
  expect(exported).not.toContain(scope.tenantId);

  await select({ schema: IDENTITY_EVENTS_INPUT_SCHEMA, version: IDENTITY_EVENTS_INPUT_VERSION, provider: 'entra', events: selectedRows, match: scope });
  await expect(events.getByLabel('Resource tenant ID (required)')).toHaveValue('');
  await expect(events.getByRole('status')).toHaveCount(0);
  await comparison.getByRole('button', { name: 'Close comparison and return to link' }).press('Enter');
  await expect(open).toBeFocused();
  await expect(comparison).toHaveCount(0);
  await open.press('Enter');
  await expect(file).toHaveValue('');
  await expect(events).toHaveCount(0);
  await text.fill('A different message.');
  await expect(comparison).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(before);
  expect(requests).toEqual([]);
});
