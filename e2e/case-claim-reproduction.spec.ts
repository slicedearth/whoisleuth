import type { Locator, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { caseReviewDocument } from '../packages/cases/case-review-package.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';
import { claimCaseFixture, CLAIM_CASE_AT } from '../test/case-claim-reproduction-fixture.mts';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, openDashboardSecondaryWorkspaces, readBrowserLocalCollection, useTheme } from './helpers';
import { openCaseSection } from './console-navigation';
import { selectOriginal } from './case-attachment-fixtures';
import { createCase } from '../packages/cases/case-record-operations.mts';

async function checkClaim(region: Locator, page: Page) {
  const check = region.getByRole('button', { name: 'Check claim', exact: true });
  await expect(check).toBeDisabled();
  await region.getByLabel('Retained observation', { exact: true }).selectOption({ index: 1 });
  await region.getByLabel('Original to check against', { exact: true }).selectOption({ index: 1 });
  await check.focus(); await page.keyboard.press('Enter');
  const result = region.locator('.claim-result h5');
  await expect(result).toBeFocused();
  return result;
}

/** A modal review blocks the theme control, so the caller closes it, switches theme and repeats the check. */
async function inspectLayouts(page: Page, region: Locator, name: string, testInfo: { outputPath(path: string): string },
  switchTheme = async (theme: 'light' | 'dark') => useTheme(page, theme)) {
  for (const [width, height] of [[320, 760], [1280, 800]] as const) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height }); await switchTheme(theme);
    await region.locator('.claim-result').scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    const box = await region.locator('.claim-result').boundingBox();
    expect(box && box.width).toBeLessThanOrEqual(width);
    expect((await new AxeBuilder({ page }).include('.claim-check').analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await page.screenshot({ path: testInfo.outputPath(`${name}-${theme}-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('the sender preview reproduces one selected MX claim and treats an omitted original as not a contradiction', async ({ page }, testInfo) => {
  test.slow();
  let lookupRequests = 0;
  await page.route('**/api/lookup**', async route => { lookupRequests++; await route.abort(); });
  const fixture = await claimCaseFixture();
  const seeded = { ...fixture.record, attachments: [] };
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [seeded] }) }, {
    clearStorage: true, destination: `/cases?case=${seeded.id}&section=response`,
  });
  const files = await selectOriginal(page, 'lookup-evidence.json', Buffer.from(fixture.original));
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files.getByRole('button', { name: 'Preview lookup-evidence.json', exact: true })).toBeVisible();
  await openCaseSection(page, 'Response');
  const section = page.getByRole('region', { name: 'Review with another analyst', exact: true });
  await section.getByText('Share a copy or review returned entries', { exact: true }).click();
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const handoff = section.getByRole('region', { name: 'Prepare an encrypted handoff', exact: true });
  await handoff.getByRole('button', { name: 'Check handoff contents', exact: true }).click();
  const claim = handoff.getByRole('region', { name: 'Check one claim against this copy', exact: true });
  const result = await checkClaim(claim, page);
  await expect(result).toHaveText('Reproduced from this copy');
  await expect(claim.locator('.claim-result')).toContainText('mx-intended.example');
  await claim.getByText('What this check does not establish', { exact: true }).click();
  await expect(claim).toContainText('do not establish factual accuracy, currentness, delivery or safe sharing');
  await inspectLayouts(page, claim, 'claim-sender', testInfo);

  // Changing the selection clears the result rather than leaving a stale conclusion.
  await claim.getByLabel('Original to check against', { exact: true }).selectOption({ index: 0 });
  await expect(claim.locator('.claim-result')).toHaveCount(0);

  await handoff.getByRole('checkbox', { name: /lookup-evidence\.json/u }).uncheck();
  await handoff.getByRole('button', { name: 'Check handoff contents', exact: true }).click();
  await expect(handoff).toContainText('Partial file selection');
  await expect(claim.getByLabel('Original to check against', { exact: true }).locator('option').nth(1)).toHaveText(/not in this handoff/u);
  await expect(await checkClaim(claim, page)).toHaveText('Cannot reproduce from this copy');
  await expect(claim.locator('.claim-result')).toContainText('Omission or redaction is not a contradiction.');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(lookupRequests).toBe(0);
});

test('the recipient review reports a comparable contradiction from the packaged original without saving it', async ({ page }, testInfo) => {
  let lookupRequests = 0;
  await page.route('**/api/lookup**', async route => { lookupRequests++; await route.abort(); });
  const fixture = await claimCaseFixture({ value: 'mx-other.example' });
  const built = await buildInvestigationPackage({ workflow: 'Case review', configurationDigestSha256: null, artifacts: [
    { content: caseReviewDocument(fixture.record, CLAIM_CASE_AT) }, { content: fixture.original, mediaType: 'application/octet-stream' },
  ] }, CLAIM_CASE_AT, '2.4.0');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [createCase({ domain: 'existing.example' }, CLAIM_CASE_AT)] }) }, { clearStorage: true, destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const packages = page.getByRole('region', { name: 'Package and review evidence files', exact: true });
  await packages.getByLabel('Review evidence package', { exact: true }).setInputFiles({ name: 'review.zip', mimeType: 'application/zip', buffer: Buffer.from(built.bytes) });
  const completeness = packages.getByRole('region', { name: 'Case handoff completeness', exact: true });
  await completeness.getByRole('button', { name: 'Open temporary Case review', exact: true }).click();
  const temporary = page.getByRole('dialog', { name: 'Temporary Case review', exact: true });
  const claim = temporary.getByRole('region', { name: 'Check one claim against this copy', exact: true });
  await expect(claim.getByLabel('Original to check against', { exact: true }).locator('option').nth(1)).not.toHaveText(/not in this package/u);
  const result = await checkClaim(claim, page);
  await expect(result).toHaveText('Inconsistent');
  await expect(claim.locator('.claim-result')).toContainText('different MX hosts for the same hostname and time');
  await expect(claim.locator('.claim-result')).toContainText('mx-other.example');
  await expect(claim.locator('.claim-result')).toContainText('mx-intended.example');
  const open = completeness.getByRole('button', { name: 'Open temporary Case review', exact: true });
  await inspectLayouts(page, claim, 'claim-recipient', testInfo, async theme => {
    await temporary.getByRole('button', { name: 'Return to package', exact: true }).click();
    await expect(open).toBeFocused();
    await useTheme(page, theme);
    await open.click();
    await expect(await checkClaim(claim, page)).toHaveText('Inconsistent');
  });
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(lookupRequests).toBe(0);
});

test('the public claim example downloads as one package whose claim the recipient review reproduces', async ({ page }) => {
  let lookupRequests = 0;
  await page.route('**/api/lookup**', async route => { lookupRequests++; await route.abort(); });
  await page.goto('/examples');
  const card = page.locator('article[data-example="claim-check-package"]');
  const open = card.getByRole('button', { name: /Open synthetic input for Evidence package with one claim to check/u });
  await open.focus(); await page.keyboard.press('Enter');
  const output = card.locator('.example-output');
  await expect(output.getByRole('textbox')).toHaveValue(/Expected outcome: Reproduced from this copy/u);
  // A binary package offers a download, not a copy of its readable summary.
  await expect(output.getByRole('button', { name: 'Copy example', exact: true })).toHaveCount(0);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await card.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
  }
  const [download] = await Promise.all([page.waitForEvent('download'), output.getByRole('button', { name: 'Download example', exact: true }).click()]);
  expect(download.suggestedFilename()).toBe('synthetic-claim-review.zip');
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');

  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [createCase({ domain: 'existing.example' }, CLAIM_CASE_AT)] }) }, { clearStorage: true, destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const packages = page.getByRole('region', { name: 'Package and review evidence files', exact: true });
  await packages.getByLabel('Review evidence package', { exact: true }).setInputFiles({ name: 'synthetic-claim-review.zip', mimeType: 'application/zip', buffer: bytes });
  await packages.getByRole('region', { name: 'Case handoff completeness', exact: true }).getByRole('button', { name: 'Open temporary Case review', exact: true }).click();
  const claim = page.getByRole('dialog', { name: 'Temporary Case review', exact: true }).getByRole('region', { name: 'Check one claim against this copy', exact: true });
  await expect(await checkClaim(claim, page)).toHaveText('Reproduced from this copy');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(lookupRequests).toBe(0);
});
