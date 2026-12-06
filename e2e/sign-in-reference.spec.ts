import AxeBuilder from '@axe-core/playwright';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { test, expect, isLookupEndpointUrl } from './fixtures';
import { expectNoHorizontalOverflow, readBrowserLocalCollection, useTheme } from './helpers';
import { openSeededTimelineCase, caseRecord } from './case-test-fixtures';
import { CASE_SCHEMA_VERSION } from '../packages/cases/case-record-contracts.mts';

const TENANT = '00000000-0000-4000-8000-000000000001';
const APPLICATION = '00000000-0000-4000-8000-0000000000a1';
const OTHER_APPLICATION = '00000000-0000-4000-8000-0000000000b2';

test('a reported sign-in link is compared with an independently entered reference without saving either', async ({ page }, testInfo) => {
  const requests: string[] = [];
  await openSeededTimelineCase(page, 'incident.example', [caseRecord({ domain: 'incident.example' })], CASE_SCHEMA_VERSION);
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  await page.route(url => isLookupEndpointUrl(url.href) || url.hostname.endsWith('.example'), route => { requests.push(route.request().url()); return route.abort(); });
  await page.getByText('Review a message, link or selected file', { exact: true }).click();
  const intake = page.locator('details.intake');
  await intake.getByLabel('Text to review').fill([
    `https://login.example/${TENANT}/oauth2/v2.0/authorize?client_id=${APPLICATION}&response_type=code&state=fixture-private-state`,
    `https://login.example/common/oauth2/v2.0/authorize?client_id=${APPLICATION}&response_type=code`,
  ].join('\n'));
  await intake.getByRole('button', { name: 'Review locally', exact: true }).click();
  const opens = intake.getByText('Compare with the expected sign-in application', { exact: true });
  await expect(opens).toHaveCount(2);
  await opens.first().focus(); await page.keyboard.press('Enter');
  const panel = intake.getByRole('region', { name: 'Expected sign-in application comparison' }).first();
  // Nothing from the reported request is offered as a trusted value.
  for (const label of ['Market', 'Expected HTTPS sign-in origin', 'Expected tenant (optional)', 'Expected application ID (optional)', 'Reference reviewed on'])
    await expect(panel.getByLabel(label, { exact: true })).toHaveValue('');
  await panel.getByLabel('Market', { exact: true }).fill('au');
  await panel.getByLabel('Expected HTTPS sign-in origin', { exact: true }).fill('https://login.example');
  await panel.getByLabel('Expected tenant (optional)', { exact: true }).fill(TENANT);
  await panel.getByLabel('Expected application ID (optional)', { exact: true }).fill(APPLICATION);
  await panel.getByLabel('Reference reviewed on', { exact: true }).fill('2025-06-01');
  const compare = panel.getByRole('button', { name: 'Compare with reviewed reference', exact: true });
  await compare.focus(); await page.keyboard.press('Enter');
  const state = panel.locator('.result .state');
  await expect(state).toBeFocused();
  await expect(state).toContainText('Matches the reviewed reference · AU');

  await panel.getByLabel('Expected application ID (optional)', { exact: true }).fill(OTHER_APPLICATION);
  await expect(panel.locator('.result')).toHaveCount(0);
  await compare.click();
  await expect(state).toContainText('Same provider, different application');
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

  await opens.nth(1).click();
  const placeholder = intake.getByRole('region', { name: 'Expected sign-in application comparison' }).nth(1);
  await placeholder.getByLabel('Market', { exact: true }).fill('AU');
  await placeholder.getByLabel('Expected HTTPS sign-in origin', { exact: true }).fill('https://login.example');
  await placeholder.getByLabel('Expected tenant (optional)', { exact: true }).fill(TENANT);
  await placeholder.getByLabel('Expected application ID (optional)', { exact: true }).fill(APPLICATION);
  await placeholder.getByLabel('Reference reviewed on', { exact: true }).fill('2025-06-01');
  await placeholder.getByRole('button', { name: 'Compare with reviewed reference', exact: true }).click();
  await expect(placeholder.locator('.result .state')).toContainText('Not established');
  await expect(placeholder.getByRole('listitem').filter({ hasText: 'Tenant · Not in the reported request' })).toHaveCount(1);

  const [download] = await Promise.all([page.waitForEvent('download'), intake.getByRole('button', { name: 'Download review', exact: true }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  const exported = Buffer.concat(chunks).toString('utf8');
  expect(exported).not.toContain(OTHER_APPLICATION);
  expect(exported).not.toContain(TENANT);
  expect(exported).not.toContain('fixture-private-state');
  expect(await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 })).toEqual(before);
  expect(requests).toEqual([]);
});
