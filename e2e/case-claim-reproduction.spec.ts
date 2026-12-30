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
import { appendCaseEvidencePin } from '../packages/cases/case-response-model.mts';
import { RECHECK_AT } from '../test/dns-change-verification-fixture.mts';

async function checkClaim(region: Locator, page: Page) {
  const check = region.getByRole('button', { name: 'Check claim', exact: true });
  await expect(check).toBeDisabled();
  // Nothing is preselected; the observation is ticked from the keyboard.
  const observation = region.getByRole('group', { name: 'Retained observations (up to 5)', exact: true }).getByRole('checkbox').first();
  await expect(observation).not.toBeChecked();
  await observation.focus(); await page.keyboard.press('Space');
  await expect(observation).toBeChecked();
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
  // Two more retained MX observations: one holds other hosts, one is partial.
  let evidencePins = fixture.record.evidencePins;
  for (const [value, completeness] of [['mx-other.example', 'complete'], ['mx-intended.example', 'partial']] as const) {
    evidencePins = appendCaseEvidencePin(evidencePins, { field: 'dns.mx', label: 'MX hosts', value, source: 'Recursive resolver',
      observationHostname: fixture.record.domain, observedAt: RECHECK_AT, collectionDepth: 'fast', completeness, truncated: false }, CLAIM_CASE_AT);
  }
  const seeded = { ...fixture.record, evidencePins, attachments: [] };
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
  const claim = handoff.getByRole('region', { name: 'Check claims against one original', exact: true });
  const result = await checkClaim(claim, page);
  await expect(result).toHaveText('Reproduced from this copy');
  await expect(claim.locator('.claim-result')).toContainText('mx-intended.example');
  await claim.getByText('What this check does not establish', { exact: true }).click();
  await expect(claim).toContainText('do not establish factual accuracy, currentness, delivery or safe sharing');
  await inspectLayouts(page, claim, 'claim-sender', testInfo);

  // Changing the selection clears the result rather than leaving a stale conclusion.
  await claim.getByLabel('Original to check against', { exact: true }).selectOption({ index: 0 });
  await expect(claim.locator('.claim-result')).toHaveCount(0);

  // The sender can check the three observations together against the same original, each with its own outcome.
  const boxes = claim.getByRole('group', { name: 'Retained observations (up to 5)', exact: true }).getByRole('checkbox');
  for (const index of [1, 2]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
  await claim.getByLabel('Original to check against', { exact: true }).selectOption({ index: 1 });
  await claim.getByRole('button', { name: 'Check 3 claims', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(claim.locator('.claim-group h5')).toBeFocused();
  await expect(claim.locator('.claim-counts')).toContainText('1 reproduced · 1 inconsistent · 1 cannot reproduce.');
  await expect(claim.locator('.claim-outcomes > li strong')).toHaveText(['Observation 1: Reproduced from this copy', 'Observation 2: Inconsistent', 'Observation 3: Cannot reproduce from this copy']);
  await inspectLayouts(page, claim, 'claim-sender-group', testInfo);
  await boxes.nth(1).focus(); await page.keyboard.press('Space');
  await expect(claim.locator('.claim-result')).toHaveCount(0);
  for (const index of [0, 2]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
  await expect(boxes.and(claim.getByRole('checkbox', { checked: true }))).toHaveCount(0);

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
  // Five more retained MX observations: one matches the original, two are partial and two hold other hosts.
  let evidencePins = fixture.record.evidencePins;
  for (const [value, completeness] of [['mx-backup.example · mx-intended.example', 'complete'], ['mx-intended.example', 'partial'],
    ['mx-third.example', 'complete'], ['mx-fourth.example', 'partial'], ['mx-fifth.example', 'complete']] as const) {
    evidencePins = appendCaseEvidencePin(evidencePins, { field: 'dns.mx', label: 'MX hosts', value, source: 'Recursive resolver',
      observationHostname: fixture.record.domain, observedAt: RECHECK_AT, collectionDepth: 'fast', completeness, truncated: false }, CLAIM_CASE_AT);
  }
  const other = await claimCaseFixture({ original: Buffer.from('{"unrelated":true}') });
  const omitted = await claimCaseFixture({ original: new Uint8Array(6 * 1024 * 1024) });
  const record = { ...fixture.record, evidencePins,
    attachments: [fixture.attachment, { ...other.attachment, id: 'same-file-name' },
      { ...omitted.attachment, id: 'missing-large-file' }] };
  const built = await buildInvestigationPackage({ workflow: 'Case review', configurationDigestSha256: null, artifacts: [
    { content: caseReviewDocument(record, CLAIM_CASE_AT) }, { content: fixture.original, mediaType: 'application/octet-stream' },
    { content: other.original, mediaType: 'application/octet-stream' },
  ] }, CLAIM_CASE_AT, '2.4.0');
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [createCase({ domain: 'existing.example' }, CLAIM_CASE_AT)] }) }, { clearStorage: true, destination: '/dashboard' });
  await openDashboardSecondaryWorkspaces(page);
  const before = await readBrowserLocalCollection(page, 'cases');
  const packages = page.getByRole('region', { name: 'Package and review evidence files', exact: true });
  await packages.getByLabel('Review evidence package', { exact: true }).setInputFiles({ name: 'review.zip', mimeType: 'application/zip', buffer: Buffer.from(built.bytes) });
  const completeness = packages.getByRole('region', { name: 'Case handoff completeness', exact: true });
  await completeness.getByRole('button', { name: 'Open temporary Case review', exact: true }).click();
  const temporary = page.getByRole('dialog', { name: 'Temporary Case review', exact: true });
  const claim = temporary.getByRole('region', { name: 'Check claims against one original', exact: true });
  const original = claim.getByLabel('Original to check against', { exact: true });
  const choices = original.locator('option');
  await expect(choices).toHaveCount(4);
  for (const [index, item] of [fixture, other].entries()) {
    await expect(choices.nth(index + 1)).toContainText(item.attachment.fileName);
    await expect(choices.nth(index + 1)).toContainText(item.attachment.digestSha256.slice(7, 19));
    await expect(choices.nth(index + 1)).not.toHaveText(/not in this package/u);
  }
  const result = await checkClaim(claim, page);
  await expect(result).toHaveText('Inconsistent');
  await expect(claim.locator('.claim-result')).toContainText('different MX hosts for the same hostname and time');
  await expect(claim.locator('.claim-result')).toContainText('mx-other.example');
  await expect(claim.locator('.claim-result')).toContainText('mx-intended.example');

  await original.selectOption({ index: 2 });
  await expect(claim.locator('.claim-result')).toHaveCount(0);
  await claim.getByRole('button', { name: 'Check claim', exact: true }).click();
  await expect(claim.locator('.claim-result')).toContainText(other.attachment.digestSha256.slice(7, 19));
  await expect(result).toHaveText(/Cannot reproduce/u);
  await original.selectOption('missing-large-file');
  await claim.getByRole('button', { name: 'Check claim', exact: true }).press('Enter');
  await expect(claim.locator('.claim-result')).toContainText('Omission or redaction is not a contradiction.');
  await original.selectOption({ index: 1 });

  // A group from the same Case: the limit is stated and enforced, and every claim keeps its own outcome.
  const observations = claim.getByRole('group', { name: 'Retained observations (up to 5)', exact: true });
  const boxes = observations.getByRole('checkbox');
  await expect(boxes).toHaveCount(6);
  for (const index of [1, 2, 3, 4]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
  await expect(observations.getByRole('status')).toHaveText('5 of 5 selected. Untick one to choose another.');
  await expect(boxes.nth(5)).toBeDisabled();
  await expect(claim.locator('.claim-result')).toHaveCount(0);
  for (const index of [3, 4]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
  await expect(observations.getByRole('status')).toHaveText('3 of 5 selected.');
  const checkGroup = claim.getByRole('button', { name: 'Check 3 claims', exact: true });
  await checkGroup.focus(); await page.keyboard.press('Enter');
  const summary = claim.locator('.claim-group h5');
  await expect(summary).toBeFocused();
  await expect(summary).toHaveText('Results for 3 selected claims');
  await expect(claim.locator('.claim-group')).toContainText('Selected original: lookup-evidence.json');
  await expect(claim.locator('.claim-counts')).toHaveText('1 reproduced · 1 inconsistent · 1 cannot reproduce. Each claim has its own result; there is no combined result, and the file\'s identity does not verify any claim.');
  const outcomes = claim.locator('.claim-outcomes > li');
  await expect(outcomes.locator('strong')).toHaveText(['Observation 1: Inconsistent', 'Observation 2: Reproduced from this copy', 'Observation 3: Cannot reproduce from this copy']);
  await expect(outcomes.nth(2)).toContainText('The retained observation is partial');
  const compare = outcomes.nth(0).locator(':scope > details');
  await compare.locator(':scope > summary').focus(); await page.keyboard.press('Enter');
  await expect(compare).toHaveAttribute('open', '');
  await expect(compare).toContainText('mx-other.example');
  await expect(compare).toContainText('mx-intended.example');
  // From an empty selection after reopening: tick the same three observations and check them again.
  const rerunGroup = async () => {
    for (const index of [0, 1, 2]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
    await claim.getByLabel('Original to check against', { exact: true }).selectOption({ index: 1 });
    await checkGroup.focus(); await page.keyboard.press('Enter');
    await expect(summary).toBeFocused();
  };
  const reopen = completeness.getByRole('button', { name: 'Open temporary Case review', exact: true });
  await inspectLayouts(page, claim, 'claim-group', testInfo, async theme => {
    await temporary.getByRole('button', { name: 'Return to package', exact: true }).click();
    await expect(reopen).toBeFocused();
    await useTheme(page, theme);
    await reopen.click();
    await rerunGroup();
  });
  // Unticking an observation or changing the original discards the group result.
  await boxes.nth(2).focus(); await page.keyboard.press('Space');
  await expect(claim.locator('.claim-result')).toHaveCount(0);
  await boxes.nth(2).focus(); await page.keyboard.press('Space');
  await checkGroup.click();
  await expect(summary).toBeFocused();
  await claim.getByLabel('Original to check against', { exact: true }).selectOption({ index: 0 });
  await expect(claim.locator('.claim-result')).toHaveCount(0);

  // Ticked out of order and not next to each other: each result carries its own observation number, not a click position.
  for (const index of [0, 1, 2]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
  await expect(observations.getByRole('checkbox', { checked: true })).toHaveCount(0);
  for (const index of [5, 1]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
  await claim.getByLabel('Original to check against', { exact: true }).selectOption({ index: 1 });
  await claim.getByRole('button', { name: 'Check 2 claims', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(summary).toBeFocused();
  await expect(summary).toHaveText('Results for 2 selected claims');
  await expect(outcomes.locator('strong')).toHaveText(['Observation 2: Reproduced from this copy', 'Observation 6: Inconsistent']);
  const sixth = claim.locator('.claim-outcomes > li[data-observation="6"]');
  const sixthSummary = sixth.locator(':scope > details > summary');
  await expect(sixthSummary).toHaveText('Compare values for observation 6');
  await sixthSummary.focus(); await page.keyboard.press('Enter');
  await expect(sixth.locator(':scope > details')).toContainText('mx-fifth.example');
  await expect(claim.locator('.claim-outcomes > li[data-observation="2"] > details > summary')).toHaveText('Compare values for observation 2');

  // Two observations that cannot be compared on their own: separate results, and nothing says the original was read.
  for (const index of [5, 1, 2, 4]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }
  await expect(observations.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await claim.getByRole('button', { name: 'Check 2 claims', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(summary).toHaveText('Results for 2 selected claims');
  await expect(claim.locator('.claim-group')).toContainText('Selected original: lookup-evidence.json');
  await expect(claim.locator('.claim-counts')).toContainText('0 reproduced · 0 inconsistent · 2 cannot reproduce.');
  await expect(outcomes.locator('strong')).toHaveText(['Observation 3: Cannot reproduce from this copy', 'Observation 5: Cannot reproduce from this copy']);
  await expect(outcomes).toContainText(['The retained observation is partial', 'The retained observation is partial']);
  await expect(claim.locator('.claim-group')).not.toContainText(/checked against|read from/u);
  await claim.locator('.claim-outcomes > li[data-observation="3"] > details > summary').click();
  await expect(claim.locator('.claim-outcomes > li[data-observation="3"] > details')).toContainText('No comparable observation was read.');
  for (const index of [2, 4]) { await boxes.nth(index).focus(); await page.keyboard.press('Space'); }

  // Closing the temporary review clears the selection and any result; reopening starts empty.
  await temporary.getByRole('button', { name: 'Return to package', exact: true }).click();
  await completeness.getByRole('button', { name: 'Open temporary Case review', exact: true }).click();
  await expect(claim.locator('.claim-result')).toHaveCount(0);
  await expect(observations.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(claim.getByLabel('Original to check against', { exact: true })).toHaveValue('');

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

test('the walkthrough recovers its example from filtered results and opens the signed-in reviewer', async ({ page }) => {
  await page.goto('/examples#mail-claim');
  const lesson = page.getByRole('region', { name: 'Does the saved DNS answer list both mail servers?' });
  await expect(lesson.getByRole('list', { name: 'Mail servers named in the Case' }).locator('li')).toHaveText(['backup.example.test', 'mail.example.test']);
  const reveal = lesson.getByText('Reveal the original MX answer', { exact: true });
  await reveal.focus();
  await reveal.press('Enter');
  await expect(lesson.getByRole('list', { name: 'Mail servers in the original' }).locator('li'))
    .toHaveText(['mail.example.test (priority 10)', 'backup.example.test (priority 20)']);
  await expect(lesson.getByText('Both names match.', { exact: true })).toBeVisible();
  await reveal.press('Enter');
  await expect(lesson).toContainText('whoisleuth verify-artifact synthetic-claim-review.zip --package --pick-claim');
  await page.getByLabel('Example type').selectOption('output');
  await expect(page.locator('article[data-example="claim-check-package"]')).toHaveCount(0);
  await lesson.getByRole('link', { name: 'Open the example ZIP in the gallery' }).focus();
  await page.keyboard.press('Enter');
  const card = page.locator('article[data-example="claim-check-package"]');
  await expect(card.getByRole('button', { name: 'Download example' })).toBeVisible();
  await expect(card.getByRole('button', { name: /Close fictional input/u })).toBeFocused();
  await lesson.getByRole('link', { name: 'Open the package reviewer' }).click();
  await expect(page.getByLabel('Review evidence package', { exact: true })).toHaveValue('');
  await expect(page.locator('#investigation-package-title')).toBeInViewport();
});

test('the public claim example downloads as one package whose claim the recipient review reproduces', async ({ page }) => {
  let lookupRequests = 0;
  await page.route('**/api/lookup**', async route => { lookupRequests++; await route.abort(); });
  await page.goto('/examples');
  const card = page.locator('article[data-example="claim-check-package"]');
  const open = card.getByRole('button', { name: /Open fictional input for Evidence package with one claim to check/u });
  await expect(open).toBeEnabled();
  await open.focus();
  await expect(open).toBeFocused();
  await page.keyboard.press('Enter');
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
  const claim = page.getByRole('dialog', { name: 'Temporary Case review', exact: true }).getByRole('region', { name: 'Check claims against one original', exact: true });
  await expect(await checkClaim(claim, page)).toHaveText('Reproduced from this copy');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(lookupRequests).toBe(0);
});
