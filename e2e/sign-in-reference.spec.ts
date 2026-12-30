import type { Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { test, expect, isLookupEndpointUrl } from './fixtures';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import { openSeededTimelineCase, caseRecord } from './case-test-fixtures';
import { CASE_SCHEMA_VERSION } from '../packages/cases/case-record-contracts.mts';
import { MAX_INTAKE_URL_LENGTH } from '../packages/contracts/message-intake.mts';

const TENANT = '00000000-0000-4000-8000-000000000001';
const OTHER_TENANT = '00000000-0000-4000-8000-000000000002';
const APPLICATION = '00000000-0000-4000-8000-0000000000a1';
const OTHER_APPLICATION = '00000000-0000-4000-8000-0000000000b2';
const PADDING = 'x'.repeat(4096);
/** Each character is one pasted character and six encoded ones, so the exact URL outgrows the pasted-link bound. */
const EXPANDING = '\u00e9'.repeat(1500);
const authorize = (path: string, query: string) => `https://login.example/${path}oauth2/v2.0/authorize?${query}&response_type=code`;

async function fillReference(panel: Locator, market = 'au', applicationId = APPLICATION) {
  await panel.getByLabel('Market', { exact: true }).fill(market);
  await panel.getByLabel('Expected HTTPS sign-in origin', { exact: true }).fill('https://login.example');
  await panel.getByLabel('Expected tenant (optional)', { exact: true }).fill(TENANT);
  await panel.getByLabel('Expected application ID (optional)', { exact: true }).fill(applicationId);
  await panel.getByLabel('Reference reviewed on', { exact: true }).fill('2025-06-01');
}

test('reported sign-in links are compared with an independently entered reference without saving either', async ({ page }, testInfo) => {
  const requests: string[] = [];
  await openSeededTimelineCase(page, 'incident.example', [caseRecord({ domain: 'incident.example' })], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await page.route(url => isLookupEndpointUrl(url.href) || url.hostname.endsWith('.example'), route => { requests.push(route.request().url()); return route.abort(); });
  await page.getByText('Review a message, link or selected file', { exact: true }).click();
  const intake = page.locator('details.intake');
  const links = [
    authorize(`${TENANT}/`, `client_id=${APPLICATION}&state=fixture-private-state&redirect_uri=https%3A%2F%2Fapp.example%2Fcallback&scope=openid%20profile%20Mail.Read`),
    authorize(`${OTHER_TENANT}/`, `client_id=${APPLICATION}`),
    authorize('', 'client_id='),
    authorize(`${TENANT}/`, `client_id=${APPLICATION}&state=${PADDING}`),
    authorize(`${TENANT}/`, `client_id=${APPLICATION}&state=${EXPANDING}`),
  ];
  expect(links[3]!.length).toBeGreaterThan(2048);
  expect(links[4]!.length).toBeLessThan(MAX_INTAKE_URL_LENGTH);
  expect(new URL(links[4]!).href.length).toBeGreaterThan(MAX_INTAKE_URL_LENGTH);
  await intake.getByLabel('Text to review').fill(links.join('\n'));
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const opens = intake.getByText('Compare with the expected sign-in application', { exact: true });
  await expect(opens).toHaveCount(links.length);
  const panels = intake.getByRole('region', { name: 'Expected sign-in application comparison' });

  await opens.first().focus(); await page.keyboard.press('Enter');
  const panel = panels.first();
  // Nothing from the reported request is offered as a trusted value.
  for (const label of ['Market', 'Expected HTTPS sign-in origin', 'Expected tenant (optional)', 'Expected application ID (optional)', 'Expected return origin (optional)', 'Expected scopes (optional, separated by spaces)', 'Reference reviewed on'])
    await expect(panel.getByLabel(label, { exact: true })).toHaveValue('');
  await fillReference(panel);
  const compare = panel.getByRole('button', { name: 'Compare with reviewed reference', exact: true });
  await compare.focus(); await page.keyboard.press('Enter');
  const state = panel.locator('.result .state');
  await expect(state).toBeFocused();
  await expect(state).toContainText('Matches the reviewed reference · AU');

  // Without an expected application ID, the same origin and tenant do not establish the application.
  await panel.getByLabel('Expected application ID (optional)', { exact: true }).fill('');
  await expect(panel.locator('.result')).toHaveCount(0);
  await compare.click();
  await expect(state).toContainText('application not established');
  await expect(state).not.toContainText('Matches');

  await panel.getByLabel('Expected application ID (optional)', { exact: true }).fill(OTHER_APPLICATION);
  await compare.click();
  await expect(state).toContainText('different application');
  const application = panel.getByRole('listitem').filter({ hasText: 'Application · Different' });
  await expect(application).toContainText(OTHER_APPLICATION);
  await expect(application).toContainText(APPLICATION);
  await panel.getByText('What this comparison does not establish', { exact: true }).click();
  await expect(panel).toContainText('not an authentication, consent or safety verdict');
  for (const [width, height] of [[320, 844], [1280, 800]] as const) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height }); await useTheme(page, theme);
    await panel.locator('.result').scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    // Reference and reported values stay side by side, even at phone widths.
    const [expected, reported] = await Promise.all([application.locator('dl > div').nth(0).boundingBox(), application.locator('dl > div').nth(1).boundingBox()]);
    expect(expected && reported && Math.abs(expected.y - reported.y)).toBeLessThan(2);
    expect((await new AxeBuilder({ page }).include('.sign-in-reference').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`sign-in-reference-${theme}-${width}.png`) });
  }

  // An optional expected return origin is compared with the declared redirect_uri origin, and only when entered.
  await expect(panel.getByRole('listitem').filter({ hasText: 'Return origin' })).toHaveCount(0);
  await panel.getByLabel('Expected application ID (optional)', { exact: true }).fill(APPLICATION);
  const expectedReturn = panel.getByLabel('Expected return origin (optional)', { exact: true });
  for (const [value, headline, field] of [['https://app.example', 'Matches the reviewed reference', 'Return origin · Matches'],
    ['https://other.example', 'different return origin', 'Return origin · Different']] as const) {
    await expectedReturn.fill(value);
    await compare.focus(); await page.keyboard.press('Enter');
    await expect(state).toBeFocused();
    await expect(state).toContainText(headline);
    await expect(panel.getByRole('listitem').filter({ hasText: field })).toHaveCount(1);
  }
  await expect(panel).toContainText('not redirect-URI validation');
  const uri = panel.getByLabel('Exact registered return URI (optional)');
  await uri.fill('https://app.example/Callback?local=secret');
  await compare.click();
  await expect(panel).toContainText('Registered URI · Different: path, query');
  await expect(panel).not.toContainText('local=secret');
  await uri.fill('https://app.example/callback');
  await compare.click();
  await expect(panel).toContainText('Registered URI · Exact match');
  // Expected scopes are compared as exact tokens beside the headline, which they never change.
  await expect(panel.getByRole('region', { name: 'Scopes compared' })).toHaveCount(0);
  await expectedReturn.fill('https://app.example');
  await panel.getByLabel('Expected scopes (optional, separated by spaces)', { exact: true }).fill('openid profile mail.read');
  await compare.focus(); await page.keyboard.press('Enter');
  await expect(state).toBeFocused();
  await expect(state).toContainText('Matches the reviewed reference');
  const scopes = panel.getByRole('region', { name: 'Scopes compared' });
  await expect(scopes.getByRole('definition').nth(0)).toHaveText('Mail.Read');
  await expect(scopes.getByRole('definition').nth(1)).toHaveText('mail.read');
  for (const [width, height] of [[320, 844], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await panel.getByRole('region', { name: 'Scopes compared' }).scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.sign-in-reference').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`sign-in-return-origin-${width}.png`) });
  }

  const outcomes = [
    { index: 1, headline: 'different tenant', field: 'Tenant · Different' },
    { index: 2, headline: 'application not established', field: 'Application · Not in the reported request' },
    { index: 3, headline: 'Matches the reviewed reference', field: 'Tenant · Matches' },
    { index: 4, headline: 'Matches the reviewed reference', field: 'Tenant · Matches' },
  ];
  for (const { index, headline, field } of outcomes) {
    await opens.nth(index).click();
    const other = panels.nth(index);
    await fillReference(other);
    await other.getByRole('button', { name: 'Compare with reviewed reference', exact: true }).click();
    await expect(other.locator('.result .state')).toContainText(headline);
    await expect(other.getByRole('listitem').filter({ hasText: field })).toHaveCount(1);
  }
  // Long admitted links, including one whose encoded form outgrows the pasted-link bound, still state their origin and tenant.
  for (const index of [3, 4]) {
    await expect(panels.nth(index).getByRole('listitem').filter({ hasText: 'Sign-in origin · Matches' })).toHaveCount(1);
    await panels.nth(index).locator('.result').scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
  }

  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  const exported = Buffer.concat(chunks).toString('utf8');
  for (const value of [OTHER_APPLICATION, TENANT, OTHER_TENANT, 'fixture-private-state', PADDING.slice(0, 64), '%C3%A9%C3%A9']) expect(exported).not.toContain(value);
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(before);
  expect(requests).toEqual([]);
});

test('a complete scope list is compared beside an unrelated omitted parameter, and incomplete lists stay not comparable', async ({ page }, testInfo) => {
  const requests: string[] = [];
  await page.route(url => isLookupEndpointUrl(url.href) || url.hostname.endsWith('.example'), route => { requests.push(route.request().url()); return route.abort(); });
  await page.goto('/lookup');
  await page.getByRole('group', { name: 'Lookup tools', exact: true }).getByRole('button', { name: 'Message, link or file', exact: true }).click();
  const intake = page.locator('details.intake');
  const clipped = Array.from({ length: 65 }, (_, index) => `scope.${index}`).join('%20');
  await intake.getByLabel('Text to review').fill([
    authorize(`${TENANT}/`, `client_id=${APPLICATION}&scope=openid%20profile&prompt=unsupported_value`),
    authorize(`${TENANT}/`, `client_id=${APPLICATION}&scope=${clipped}&prompt=unsupported_value`),
    authorize(`${TENANT}/`, `client_id=${APPLICATION}&scope=%3Cbad%3E`),
  ].join('\n'));
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const opens = intake.getByText('Compare with the expected sign-in application', { exact: true });
  await expect(opens).toHaveCount(3);
  const panels = intake.getByRole('region', { name: 'Expected sign-in application comparison' });
  for (const [index, expected] of [[0, 'Scopes · Compared as exact tokens'], [1, 'Scopes · Not comparable'], [2, 'Scopes · Not comparable']] as const) {
    await opens.nth(index).focus(); await page.keyboard.press('Enter');
    const panel = panels.nth(index);
    await fillReference(panel);
    await panel.getByLabel('Expected scopes (optional, separated by spaces)', { exact: true }).fill('openid profile');
    const compare = panel.getByRole('button', { name: 'Compare with reviewed reference', exact: true });
    await compare.focus(); await page.keyboard.press('Enter');
    await expect(panel.locator('.result .state')).toBeFocused();
    // The headline is unchanged either way; scopes are reported beside it.
    await expect(panel.locator('.result .state')).toContainText('Matches the reviewed reference');
    const scopes = panel.getByRole('region', { name: 'Scopes compared' });
    await expect(scopes.locator('.field-name')).toHaveText(expected);
    if (index === 0) await expect(scopes).toContainText('The request states exactly the expected scope tokens.');
    else if (index === 1) await expect(scopes).toContainText('clipped or partly unreadable');
    // A declaration whose only token was rejected is never described as stating no scope.
    else {
      await expect(scopes).toContainText('No readable scope token was retained from the request');
      await expect(scopes).not.toContainText('states no scope');
    }
    for (const [width, height] of [[320, 844], [1280, 800]] as const) {
      await page.setViewportSize({ width, height });
      await scopes.scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`sign-in-scope-${index}-${width}.png`) });
    }
  }
  expect(requests).toEqual([]);
});
