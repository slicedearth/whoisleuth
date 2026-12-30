import { readFile } from 'node:fs/promises';
import type { Locator } from '@playwright/test';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, openDashboardSecondaryWorkspaces, readBrowserLocalCollection, useTheme } from './helpers';
import { claimCaseFixture, CLAIM_CASE_AT } from '../test/case-claim-reproduction-fixture.mts';
import { selectOriginal, storedFiles } from './case-attachment-fixtures';
import { openCaseSection } from './console-navigation';

async function open(details: Locator) {
  const summary = details.locator(':scope > summary');
  await expect(summary).toBeVisible();
  if (await details.getAttribute('open') === null) await summary.press('Enter');
  await expect(details).toHaveAttribute('open', '');
}

test('an analyst shares separate links and the recipient checks the same six claims without importing or collecting', async ({ page }, testInfo) => {
  test.slow();
  let requests = 0;
  await page.route('**/api/lookup**', async route => { requests++; await route.abort(); });
  const { record, pin, original } = await claimCaseFixture();
  const evidencePins = Array.from({ length: 7 }, (_, index) => ({
    ...pin, id: `observation-${index}`, sourceState: 'complete', field: index ? 'dns.mx' : 'dns.caa',
    value: index === 2 ? 'other.example' : pin.value, completeness: index === 3 ? 'partial' as const : 'complete' as const,
  }));
  const seeded = { ...record, evidencePins, attachments: [], assertions: [
    { id: 'question', kind: 'unknown' as const, statement: 'Which records were checked?', rationale: null, state: 'open' as const,
      evidencePinIds: [], createdAt: CLAIM_CASE_AT, updatedAt: CLAIM_CASE_AT },
  ] };
  await migrateLegacyBrowserData(page, { 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [seeded] }) }, {
    clearStorage: true, destination: `/cases?case=${record.id}&section=response`,
  });
  const files = await selectOriginal(page, 'evidence.json', Buffer.from(original));
  await files.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(files.getByRole('button', { name: 'Preview evidence.json', exact: true })).toBeVisible();
  await openCaseSection(page, 'Response');
  const before = await readBrowserLocalCollection(page, 'cases', { minimumRecords: 1 });
  const originals = await storedFiles(page, undefined, 1, 5 * 1024 * 1024);
  const closure = page.getByRole('region', { name: 'Case independent review and closure', exact: true });
  await open(closure.locator(':scope > details'));
  const quality = closure.locator('.case-quality');
  await open(quality);
  await expect(quality).toContainText('Which records were checked?');
  await expect(quality).toContainText('Availability unchecked');
  await quality.getByRole('button', { name: 'Check local originals before closing' }).press('Enter');
  await expect(quality.getByRole('status')).toContainText('1 of 1 distinct local file matched');
  await expect(quality).not.toContainText('Availability unchecked');
  await page.getByText('Share a copy or review returned entries', { exact: true }).click();
  const handoff = page.getByRole('region', { name: 'Prepare an encrypted handoff', exact: true });
  const sharing = handoff.locator('.case-quality');
  await open(sharing);
  const originalBox = handoff.getByRole('checkbox', { name: /evidence\.json/u });
  const prepare = handoff.getByRole('button', { name: 'Check handoff contents' });
  await originalBox.uncheck(); await prepare.press('Enter');
  await expect(sharing).toContainText('No matching bytes in this copy');
  await originalBox.check(); await prepare.press('Enter');
  await expect(sharing).toContainText('Matching bytes in this handoff: 1 of 1 file reference');
  const sender = handoff.locator('.claim-links');
  await open(sender);
  const add = sender.getByRole('button', { name: 'Add selected links' });
  const downloadLinks = sender.getByRole('button', { name: 'Download claim links' });
  await expect(add).toBeDisabled();
  const boxes = handoff.getByRole('group', { name: 'Retained observations (up to 5)' }).getByRole('checkbox');
  await expect(boxes).toHaveCount(6);
  for (const group of [[0, 1, 2, 3, 4], [5]]) {
    for (const index of group) await boxes.nth(index).press('Space');
    await handoff.getByLabel('Original to check against', { exact: true }).selectOption({ index: 1 });
    await add.press('Enter');
    await expect(sender.locator(':scope > summary')).toBeFocused();
    await expect(boxes.and(handoff.getByRole('checkbox', { checked: true }))).toHaveCount(0);
  }
  await expect(sender).toContainText('6 linked · 0 supported but not linked · 1 unsupported');
  await expect(downloadLinks).toBeDisabled();
  await sender.getByRole('button', { name: 'Check all linked claims' }).press('Enter');
  const totals = '4 reproduced · 1 inconsistent · 1 cannot reproduce.';
  await expect(sender).toContainText(totals);
  for (const [theme, width] of [['light', 320], ['dark', 1280]] as const) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 800 });
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) {
      await sender.getByRole('button', { name: 'Check all linked claims' }).evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: testInfo.outputPath(`claims-${width}.png`) });
    }
    await expect(downloadLinks).toBeVisible();
    expect((await new AxeBuilder({ page }).include('.case-quality[open], .claim-links[open]').analyze()).violations).toEqual([]);
  }
  const passphrase = 'Private Case example phrase';
  await handoff.getByLabel('Package passphrase', { exact: true }).fill(passphrase);
  await handoff.getByLabel('Confirm package passphrase', { exact: true }).fill(passphrase);
  const [envelope] = await Promise.all([page.waitForEvent('download'),
    handoff.getByRole('button', { name: 'Download encrypted Case handoff' }).press('Enter')]);
  await expect(downloadLinks).toBeEnabled();
  const [sidecar] = await Promise.all([page.waitForEvent('download'), downloadLinks.press('Enter')]);
  const encrypted = await readFile(await envelope.path()), links = await readFile(await sidecar.path());
  expect(sidecar.suggestedFilename()).toBe('case-claim-links.json');
  expect(JSON.parse(links.toString()).links).toEqual([2, 3, 4, 5, 6, 7].map(pin => ({ pin, original: 1 })));
  expect(links.toString()).not.toMatch(/example|evidence\.json|observation-|private|reproduced/iu);
  await originalBox.uncheck();
  await expect(sender).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await page.goto('/dashboard');
  await openDashboardSecondaryWorkspaces(page);
  const review = page.getByRole('region', { name: 'Package and review evidence files', exact: true });
  await review.getByLabel('Review evidence package', { exact: true }).setInputFiles({ name: 'review.wlep', mimeType: 'application/octet-stream', buffer: encrypted });
  await review.getByLabel('Unlock package passphrase', { exact: true }).fill(passphrase);
  await review.getByRole('button', { name: 'Unlock evidence package' }).click();
  const temporary = review.getByRole('button', { name: 'Open temporary Case review' });
  await temporary.click();
  const dialog = page.getByRole('dialog', { name: 'Temporary Case review' });
  const recipient = dialog.locator('.claim-links');
  await open(recipient);
  const select = recipient.getByLabel('Open claim links', { exact: true });
  const file = { name: 'links.json', mimeType: 'application/json', buffer: links };
  await select.setInputFiles({ ...file, buffer: Buffer.from(links.toString().replace('"original": 1', '"original": 2')) });
  await expect(recipient.getByRole('alert')).toContainText('do not match this exact encrypted handoff');
  await expect(recipient).toContainText('0 linked · 6 supported but not linked');
  await select.setInputFiles(file);
  await expect(recipient).toContainText('Selections match this encrypted file');
  await expect(recipient).not.toContainText(totals);
  await recipient.getByRole('button', { name: 'Check all linked claims' }).press('Enter');
  await expect(recipient).toContainText(totals);
  await recipient.getByText('Compare linked values for observation 2', { exact: true }).press('Enter');
  await expect(recipient.getByText('other.example', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 760 });
  await expectNoHorizontalOverflow(page);
  await recipient.getByRole('button', { name: 'Remove link for observation 2' }).press('Enter');
  await expect(recipient).toContainText('5 linked · 1 supported but not linked');
  await expect(recipient).not.toContainText(totals);
  await dialog.getByRole('button', { name: 'Return to package' }).click();
  await temporary.click(); await open(recipient);
  await expect(recipient).toContainText('0 linked · 6 supported but not linked');
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  expect(await storedFiles(page, undefined, 1, 5 * 1024 * 1024)).toEqual(originals);
  expect(requests).toBe(0);
});
