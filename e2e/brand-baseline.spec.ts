import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { convertWorkspace, currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, failBrowserLocalManifestWrites, failNextBrowserLocalManifestWrite, failNextBrowserLocalCollectionReadAfterWrite, holdBrowserLocalTransaction, migrateLegacyBrowserData, openBrandProfileList, openBrandWorkbench, readBrowserLocalCollection, reopenDisclosureAtOnce, requiredValue, useTheme } from './helpers';
import { createCase as makeCase } from '../packages/cases/case-record-operations.mts';
import { readCaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { createPageBaseline } from '../packages/workspace/page-baseline.mts';
import { openRetainedFiles, storedFiles } from './case-attachment-fixtures';
import { sourceImage } from './case-image-fixtures';
import { extractHtmlSignals } from '../lib/html-signals.mts';
import { LEGACY_WEBSITE_SNAPSHOTS_KEY } from '../frontend/src/lib/browser-local-data-contract.ts';
import { PROFILES_KEY, ACTIVE_KEY, ISO, profileFixture, cleanBrandStorage, openProfileForm } from './brand-profile-fixtures';
import { brandPostureObservationContext, type BrandProfile } from '../packages/workspace/brand-profile-model.mts';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);

test('temporary Brand references preserve original attribution and clear across source and view changes', async ({ page }, testInfo) => {
  const linked = { ...makeCase({ domain: 'reference.example' }, ISO), brandProfileIds: ['profile-1'] };
  const unrelated = { ...makeCase({ domain: 'reference.example' }, ISO), attachments: [readCaseAttachment({
    id: 'unrelated', fileName: 'unlinked.png', mediaType: 'image/png', source: null, observedAt: null,
    retainedAt: ISO, byteLength: 12, digestSha256: `sha256:${'c'.repeat(64)}`,
  })] };
  const missing = { ...makeCase({ domain: 'missing.example' }, ISO), brandProfileIds: ['profile-1'], attachments: [readCaseAttachment({
    ...unrelated.attachments[0], id: 'missing', fileName: 'missing.png', digestSha256: `sha256:${'f'.repeat(64)}`,
  })] };
  const baseline = createPageBaseline('example.com', availabilityFixture()); expect(baseline).not.toBeNull();
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([
      { ...profileFixture(), officialDomains: ['example.com'], pageBaseline: baseline },
      { ...profileFixture(), id: 'profile-2', name: 'Other Brand' },
    ]), [ACTIVE_KEY]: 'profile-1', 'whois-rdap-cases-v1': currentBrowserLocalDocument('cases', { cases: [linked, unrelated, missing] }),
  }, { destination: `/cases?case=${encodeURIComponent(linked.id)}` });
  const retained = await openRetainedFiles(page);
  await retained.getByLabel('Choose original files', { exact: true }).setInputFiles(['reference.png', 'comparison.png'].map(name => ({ name, mimeType: 'image/png', buffer: sourceImage() })));
  await retained.getByLabel('Source', { exact: true }).fill('Reviewed campaign reference');
  await retained.getByRole('button', { name: 'Retain selected files', exact: true }).click();
  await expect(retained.getByRole('button', { name: 'Download original reference.png', exact: true })).toBeVisible();
  const before = await readBrowserLocalCollection(page, 'cases'), brandsBefore = await readBrowserLocalCollection(page, 'brand_profiles'), bytes = await storedFiles(page);
  const requests: string[] = [];
  page.on('request', request => { if (/\/api\/(?:lookup|bulk|discover|domain-posture|ct-search)/u.test(request.url())) requests.push(request.url()); });
  await page.goto('/brands');
  const panel = page.locator('.brand-reference-review'), summary = panel.locator(':scope > summary');
  await expect(panel).not.toHaveAttribute('open');
  await summary.focus(); await summary.press('Enter');
  await panel.getByRole('checkbox', { name: 'Use the saved page baseline', exact: true }).check();
  await panel.getByRole('combobox', { name: 'Baseline context for this review', exact: true }).selectOption('Desktop');
  const picker = panel.getByRole('combobox', { name: 'Reference on this page', exact: true });
  await expect(picker).not.toContainText('unlinked.png');
  async function selectFile(name: string) {
    const option = picker.locator('option').filter({ hasText: name });
    await expect(option).toHaveCount(1);
    await picker.selectOption((await option.getAttribute('value'))!);
    await panel.getByRole('button', { name: 'Add review reference', exact: true }).click();
  }
  await selectFile('reference.png');
  await panel.getByRole('combobox', { name: 'Context for reference 1: reference.png', exact: true }).selectOption('Campaign');
  await expect(panel).toContainText('Observed: Unknown');
  await expect(panel).toContainText('Declared source: Reviewed campaign reference');
  const preview = panel.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'reference.png', exact: true }) }).getByRole('button', { name: /^Preview /u });
  await preview.focus(); await preview.press('Enter');
  const opened = panel.getByRole('region', { name: 'Selected Brand original', exact: true });
  await expect(opened.getByRole('heading', { name: 'reference.png', exact: true })).toBeFocused();
  await expect(opened.getByRole('img', { name: 'Selected screenshot reference.png, 640 by 360 pixels', exact: true })).toBeVisible();
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 720 }); await useTheme(page, theme);
    await opened.getByRole('heading', { name: 'reference.png', exact: true }).scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.brand-reference-review').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await panel.screenshot({ path: testInfo.outputPath(`brand-references-${width}-${theme}.png`) });
  }
  await panel.getByRole('button', { name: 'Close preview', exact: true }).click(); await expect(preview).toBeFocused();
  await selectFile('comparison.png');
  const side = panel.getByRole('combobox', { name: 'Reference PNG', exact: true });
  const otherSide = panel.getByRole('combobox', { name: 'Comparison PNG', exact: true });
  const referenceKey = (await side.locator('option').filter({ hasText: 'reference.png' }).getAttribute('value'))!;
  const comparisonKey = (await otherSide.locator('option').filter({ hasText: 'comparison.png' }).getAttribute('value'))!;
  await side.selectOption(referenceKey); await otherSide.selectOption(referenceKey);
  const compare = panel.getByRole('button', { name: 'Compare selected Brand PNGs', exact: true });
  await expect(compare).toBeDisabled();
  await otherSide.selectOption(comparisonKey);
  await compare.focus(); await compare.press('Enter');
  const pair = panel.getByRole('region', { name: 'Selected Brand image comparison', exact: true });
  await expect(pair.getByRole('heading', { name: 'Two verified Brand originals', exact: true })).toBeFocused();
  await expect(pair.getByRole('img', { name: /Reference: reference\.png/u })).toBeVisible();
  await expect(pair.getByRole('img', { name: /Comparison: comparison\.png/u })).toBeVisible();
  await pair.getByText('Compare image regions', { exact: true }).click();
  await pair.getByRole('button', { name: 'Calculate image changes', exact: true }).click();
  await expect(pair.getByRole('status').filter({ hasText: /0 of .* compared pixels differ/u })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
  await pair.getByRole('button', { name: 'Close comparison', exact: true }).click(); await expect(compare).toBeFocused();
  await selectFile('missing.png'); await panel.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'missing.png', exact: true }) }).getByRole('button', { name: /^Preview /u }).click();
  await expect(panel.getByRole('alert')).toContainText('original could not be read and verified'); await expect(opened).toHaveCount(0);
  const release = await holdBrowserLocalTransaction(page);
  try {
    const cancel = panel.getByRole('button', { name: 'Cancel preview', exact: true });
    await preview.click(); await expect(cancel).toBeVisible();
    await summary.press('Enter'); await expect(panel).not.toHaveAttribute('open');
    await expect(cancel).toHaveCount(0); await expect(opened).toHaveCount(0);
    await expect(summary).toBeFocused();
  } finally { await release(); }
  await summary.click(); await expect(panel.getByRole('list', { name: 'Selected Brand references', exact: true }).getByRole('listitem')).toHaveCount(0);
  await expect(opened).toHaveCount(0); await expect(panel.getByRole('checkbox')).not.toBeChecked();
  await selectFile('reference.png');
  // The panel can also close and reopen before the browser reports either change.
  await panel.getByRole('checkbox').check();
  const releaseReopened = await holdBrowserLocalTransaction(page);
  try {
    const cancel = panel.getByRole('button', { name: 'Cancel preview', exact: true });
    await preview.click(); await expect(cancel).toBeVisible();
    await reopenDisclosureAtOnce(summary);
    await expect(panel).toHaveAttribute('open'); await expect(cancel).toHaveCount(0);
    await expect(panel.getByRole('list', { name: 'Selected Brand references', exact: true }).getByRole('listitem')).toHaveCount(0);
    await expect(panel.getByRole('checkbox')).not.toBeChecked();
  } finally { await releaseReopened(); }
  // This read waits behind the one that the closed review started.
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before);
  await expect(opened).toHaveCount(0); await expect(panel.getByRole('alert')).toHaveCount(0);
  await selectFile('reference.png');
  await openBrandProfileList(page); await page.getByRole('radio', { name: 'Set Other Brand active', exact: true }).check();
  await expect(panel).toContainText('for Other Brand'); await expect(picker.locator('option')).toHaveCount(1);
  await expect(panel.getByRole('list', { name: 'Selected Brand references', exact: true }).getByRole('listitem')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Set Stored Brand active', exact: true }).check(); await selectFile('reference.png');
  await page.getByRole('tab', { name: 'Tools', exact: true }).click(); await expect(panel).toHaveCount(0);
  await page.getByRole('tab', { name: 'Overview', exact: true }).click(); await expect(panel).not.toHaveAttribute('open');
  await summary.click(); await expect(panel.getByRole('list', { name: 'Selected Brand references', exact: true }).getByRole('listitem')).toHaveCount(0);
  await page.emulateMedia({ media: 'print' }); await expect(panel).not.toBeVisible(); await page.emulateMedia({ media: null });
  expect(await readBrowserLocalCollection(page, 'cases')).toEqual(before); expect(await readBrowserLocalCollection(page, 'brand_profiles')).toEqual(brandsBefore);
  expect(await storedFiles(page)).toEqual(bytes); expect(requests).toEqual([]);
});

function availabilityFixture() {
  return {
    applicable: true,
    state: 'registered',
    confidence: 'high',
    domain: 'example.com',
    pageTitle: 'Official account centre',
    faviconHash: 'd'.repeat(64),
    faviconPHash: '1234567890abcdef',
    pageIdentity: {
      identityVersion: 3,
      version: 1,
      status: 'success',
      observedAt: ISO,
      scanMode: 'deep',
      source: 'html',
      complete: true,
      truncated: false,
      canonical: { url: 'https://www.example.com/private/path?token=secret' },
      fingerprints: {
        fingerprintVersion: 1,
        exact: { algorithm: 'sha256', value: 'e'.repeat(64), private: 'must-not-persist' },
        normalizedHtml: { algorithm: 'sha256', value: SHA_A, tokenCount: 20, truncated: false },
        visibleText: { algorithm: 'simhash64-v1', value: '1234567890abcdef', tokenCount: 12, featureCount: 10, truncated: false },
        domStructure: { algorithm: 'sha256', value: SHA_B, nodeCount: 15, parser: 'static-tag-sequence-v1', truncated: false },
        formStructure: { algorithm: 'sha256', value: SHA_C, formCount: 1, controlCount: 2, truncated: false },
        resourceHosts: { algorithm: 'set-sha256', value: SHA_B, values: ['cdn.example.net'], truncated: false },
        identifiers: { algorithm: 'set-sha256', value: SHA_C, values: [{ type: 'google-analytics', value: 'G-ABC123' }], truncated: false },
        complete: true,
        truncated: false,
        limitations: ['must-not-persist'],
      },
      rawHtml: '<main>must-not-persist</main>',
      diagnostics: { private: 'must-not-persist' },
    },
    http: { finalUrl: 'https://example.com/private/path?token=secret' },
    rawHtml: '<main>must-not-persist</main>',
  };
}

test('Brand Profile saving preserves a newer editable draft', async ({ page }) => {
  await cleanBrandStorage(page);
  await openProfileForm(page);
  const release = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Save profile', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
    await page.getByLabel('Brand name', { exact: true }).fill('Later unsaved brand');
  } finally { await release(); }
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Example Brand"');
  await expect(page.getByLabel('Brand name', { exact: true })).toHaveValue('Later unsaved brand');
  const snapshot = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(snapshot.records.map((item) => item.value.name)).toEqual(['Example Brand']);
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Later unsaved brand"');
  const updated = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRevision: snapshot.manifest.revision + 1 });
  expect(updated.records).toHaveLength(1);
  expect(updated.records[0]?.id).toBe(snapshot.records[0]?.id);
  expect(updated.records[0]?.value.name).toBe('Later unsaved brand');
});

test('Brand refresh preserves separate profile, allowlist and account-control drafts', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' });
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit Stored Brand', exact: true }).click();
  await page.getByLabel('Brand name', { exact: true }).fill('Unsaved profile name');
  const allowlist = page.getByRole('region', { name: 'Allowlist', exact: true });
  await allowlist.getByLabel('Add domains').fill('submitted.example');
  await allowlist.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
  await openBrandWorkbench(page, 'attestations');
  const control = page.getByRole('group', { name: 'Registrar MFA', exact: true });
  await control.getByLabel('Review state').selectOption('observed');
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  const release = await holdBrowserLocalTransaction(page);
  try {
    await allowlist.getByRole('button', { name: 'Save allowlist', exact: true }).click();
    await expect(allowlist.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
    await allowlist.getByLabel('Add domains').fill('later.example');
    await page.getByRole('tab', { name: 'Tools', exact: true }).click();
    await control.getByLabel('Review note').fill('A separate unsaved review');
    await expect(page.getByRole('button', { name: 'Save controls', exact: true })).toBeDisabled();
  } finally { await release(); }
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved the allowlist');
  await expect(page.getByLabel('Brand name', { exact: true })).toHaveValue('Unsaved profile name');
  await expect(page.getByRole('region', { name: 'Allowlist', exact: true, includeHidden: true }).getByLabel('Add domains')).toHaveValue('later.example');
  await expect(control.getByLabel('Review note')).toHaveValue('A separate unsaved review');
  await expect(control.getByLabel('Review note')).toBeFocused();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await allowlist.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
  await allowlist.getByRole('button', { name: 'Save allowlist', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved the allowlist');
  await page.getByRole('tab', { name: 'Tools', exact: true }).click();
  await page.getByRole('button', { name: 'Save controls', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved reviewed account controls');
  const stored = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The saved profile is missing.').value;
  expect(stored.allowlistedDomains).toEqual(['submitted.example', 'later.example']);
  expect(stored.name).toBe('Stored Brand');
  expect(stored.protectionAttestations).toHaveLength(1);
  expect(stored.protectionAttestations[0]?.note).toBe('A separate unsaved review');
});

test('a shared platform suffix allowance shows its tenant breadth before saving and is kept as chosen', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' });
  const allowlist = page.getByRole('region', { name: 'Allowlist', exact: true });
  const domains = allowlist.getByRole('region', { name: 'Domains', exact: true });
  await allowlist.getByLabel('Add domains').fill('reviewed.example\nherokuapp.com\ns3.amazonaws.com');
  await domains.getByRole('button', { name: 'Add', exact: true }).click();
  const breadth = domains.getByRole('status').filter({ hasText: 'shared platform suffix' });
  await expect(breadth).toContainText('herokuapp.com');
  await expect(breadth).toContainText('also covers unrelated tenants');
  await expect(breadth).toContainText('add the exact host instead');
  await expect(breadth).not.toContainText('reviewed.example');
  // A nested shared suffix is explained as never matching registrable-domain comparisons, not as a broad allowance.
  const nested = domains.getByRole('status').filter({ hasText: 'below a registrable domain' });
  await expect(nested).toContainText('s3.amazonaws.com (registrable domain amazonaws.com)');
  await expect(breadth).not.toContainText('s3.amazonaws.com');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
  }
  await allowlist.getByRole('button', { name: 'Save allowlist', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved the allowlist');
  const stored = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The saved profile is missing.').value;
  expect(stored.allowlistedDomains).toEqual(['reviewed.example', 'herokuapp.com', 's3.amazonaws.com']);
  await domains.getByRole('button', { name: 'Remove herokuapp.com from the domain allowlist' }).click();
  await expect(breadth).toHaveCount(0);
});

test('Brand tool and Assets navigation preserves each open draft without saving it', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' });
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  const allowlist = page.getByRole('region', { name: 'Allowlist', exact: true });
  await allowlist.getByLabel('Add domains').fill('unsaved.example');
  await openBrandWorkbench(page, 'baselines');
  await page.locator('#desired-posture-baseline').getByLabel('Analyst note').fill('Unsaved setting note');
  await openBrandWorkbench(page, 'attestations');
  await page.getByRole('group', { name: 'Registrar MFA', exact: true }).getByLabel('Review note').fill('Unsaved account review');
  const controls = page.getByRole('region', { name: 'Reviewed account controls', exact: true, includeHidden: true });
  await expect(controls).toBeVisible();
  await page.getByRole('tab', { name: /^Assets/u }).click();
  await expect(page.getByRole('tab', { name: /^Assets/u })).toHaveAttribute('aria-selected', 'true');
  await expect(controls).toHaveCount(1);
  await expect(controls).toBeHidden();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(allowlist.getByLabel('Add domains')).toHaveValue('unsaved.example');
  await expect(controls).toBeHidden();
  await page.getByRole('tab', { name: 'Tools', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Registrar MFA', exact: true }).getByLabel('Review note')).toHaveValue('Unsaved account review');
  await openBrandWorkbench(page, 'baselines');
  await expect(page.locator('#desired-posture-baseline').getByLabel('Analyst note')).toHaveValue('Unsaved setting note');
  await openBrandWorkbench(page, 'attestations');
  await expect(page.getByRole('group', { name: 'Registrar MFA', exact: true }).getByLabel('Review note')).toHaveValue('Unsaved account review');
  const after = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(after.manifest.revision).toBe(before.manifest.revision);
  expect(after.records).toEqual(before.records);
});

test('account controls preserve failed and later drafts without refreshing untouched review dates', async ({ page }) => {
  const firstTime = '2026-09-09T01:00:00.000Z';
  const secondTime = '2026-09-09T02:00:00.000Z';
  const thirdTime = '2026-09-09T03:00:00.000Z';
  const profile = { ...profileFixture(), protectionAttestations: [
    { control: 'registrar_mfa', state: 'observed', assertedAt: ISO, expiresAt: null, note: 'Previous MFA review' },
    { control: 'registry_lock', state: 'needs_confirmation', assertedAt: ISO, expiresAt: null, note: 'Previous lock review' },
  ] };
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profile]), [ACTIVE_KEY]: profile.id });
  await page.clock.setFixedTime(firstTime);
  await openBrandWorkbench(page, 'attestations');
  const mfa = page.getByRole('group', { name: 'Registrar MFA', exact: true });
  const lock = page.getByRole('group', { name: 'Registry lock', exact: true });
  await mfa.getByLabel('Review note').fill('Current MFA review');
  await failNextBrowserLocalManifestWrite(page, 'brand_profiles');
  await page.getByRole('button', { name: 'Save controls', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Could not save reviewed account controls');
  await expect(mfa.getByLabel('Review note')).toHaveValue('Current MFA review');
  expect((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0]?.value.protectionAttestations).toEqual(profile.protectionAttestations);
  const release = await holdBrowserLocalTransaction(page);
  try {
    await page.getByRole('button', { name: 'Save controls', exact: true }).click();
    await expect(page.locator('.attestations')).toHaveAttribute('aria-busy', 'true');
    await lock.getByLabel('Review note').fill('Later lock review');
  } finally { await release(); }
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved reviewed account controls');
  await expect(lock.getByLabel('Review note')).toHaveValue('Later lock review');
  await expect(lock.getByLabel('Review note')).toBeFocused();
  const first = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The first saved review is missing.').value.protectionAttestations;
  expect(first).toHaveLength(2);
  expect(first[0]).toMatchObject({ assertedAt: firstTime, note: 'Current MFA review' });
  expect(first[1]).toEqual(profile.protectionAttestations[1]);
  await page.clock.setFixedTime(secondTime);
  await page.getByRole('button', { name: 'Save controls', exact: true }).click();
  await expect(page.locator('.attestations')).toHaveAttribute('aria-busy', 'false');
  const second = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The second saved review is missing.').value.protectionAttestations;
  expect(second[0]).toEqual(first[0]);
  expect(second[1]).toMatchObject({ assertedAt: secondTime, note: 'Later lock review' });
  await page.clock.setFixedTime(thirdTime);
  await mfa.getByLabel('Reconfirmed this control').check();
  await page.getByRole('button', { name: 'Save controls', exact: true }).click();
  await expect(page.locator('.attestations')).toHaveAttribute('aria-busy', 'false');
  const third = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The reconfirmed review is missing.').value.protectionAttestations;
  expect(third).toHaveLength(2);
  expect(third[0]).toMatchObject({ assertedAt: thirdTime, note: 'Current MFA review' });
  expect(third[1]).toEqual(second[1]);
});

test('a committed Brand review with failed refresh retains drafts and retries only the read', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' });
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit Stored Brand', exact: true }).click();
  await page.getByLabel('Brand name', { exact: true }).fill('Retained primary draft');
  const allowlist = page.getByRole('region', { name: 'Allowlist', exact: true });
  await allowlist.getByLabel('Add domains').fill('unadded.example');
  await openBrandWorkbench(page, 'attestations');
  const mfa = page.getByRole('group', { name: 'Registrar MFA', exact: true });
  await mfa.getByLabel('Review note').fill('Committed review');
  await failNextBrowserLocalCollectionReadAfterWrite(page, 'brand_profiles');
  await page.getByRole('button', { name: 'Save controls', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('was committed, but Brand Profiles could not be reread');
  await expect(page.getByLabel('Brand name', { exact: true })).toHaveValue('Retained primary draft');
  await expect(mfa.getByLabel('Review note')).toHaveValue('Committed review');
  await expect(page.getByRole('button', { name: 'Save controls', exact: true })).toBeDisabled();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(allowlist.getByLabel('Add domains')).toHaveValue('unadded.example');
  const metric = page.getByRole('region', { name: 'Brand review inbox', exact: true }).locator('.review-heading > strong');
  await expect(metric).toHaveText('Unavailable');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 820 });
    expect(await metric.evaluate(node => {
      const text = document.createRange();
      text.selectNodeContents(node);
      return text.getClientRects().length;
    })).toBe(1);
    await expectNoHorizontalOverflow(page);
  }
  await page.setViewportSize({ width: 1440, height: 820 });
  const committed = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  await page.getByRole('button', { name: 'Refresh saved profiles', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Refreshed saved profiles');
  const refreshed = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(refreshed.manifest.revision).toBe(committed.manifest.revision);
  expect(refreshed.records).toEqual(committed.records);
  await expect(page.getByLabel('Brand name', { exact: true })).toHaveValue('Retained primary draft');
  await expect(allowlist.getByLabel('Add domains')).toHaveValue('unadded.example');
});

test('a refreshed peer selection does not replace the open Brand tool owner', async ({ page, context }) => {
  const profiles = [profileFixture(), { ...profileFixture(), id: 'profile-2', name: 'Second Brand' }];
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore(profiles), [ACTIVE_KEY]: 'profile-1' });
  const peer = await context.newPage();
  try {
    await peer.goto('/brands');
    const allowlist = page.getByRole('region', { name: 'Allowlist', exact: true });
    await allowlist.getByLabel('Add domains').fill('retained.example');
    await openBrandWorkbench(page, 'attestations');
    await page.getByRole('group', { name: 'Registrar MFA', exact: true }).getByLabel('Review note').fill('Submitted first-profile review');
    await failNextBrowserLocalCollectionReadAfterWrite(page, 'brand_profiles');
    await page.getByRole('button', { name: 'Save controls', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Refresh saved profiles', exact: true })).toBeVisible();
    await openBrandProfileList(peer);
    await peer.getByRole('radio', { name: 'Set Second Brand active', exact: true }).check();
    await page.getByRole('button', { name: 'Refresh saved profiles', exact: true }).click();
    await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Refreshed saved profiles');
    await page.getByRole('tab', { name: 'Overview', exact: true }).click();
    await expect(allowlist.getByLabel('Add domains')).toHaveValue('retained.example');
    await expect(page.getByText('Open drafts belong to “Stored Brand”.', { exact: false })).toBeVisible();
    await allowlist.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(allowlist.getByText('retained.example', { exact: true })).toBeVisible();
    await expect(allowlist.getByRole('button', { name: 'Save allowlist', exact: true })).toBeDisabled();
    await openBrandWorkbench(page, 'control');
    await expect(page.getByRole('region', { name: 'Domain controls', exact: true })).toHaveCount(0);
    await openBrandWorkbench(page, 'attestations');
    const switchProfile = page.getByRole('button', { name: 'Discard tool drafts and switch', exact: true });
    await expect(switchProfile).toHaveAccessibleDescription('Open drafts belong to “Stored Brand”. The selected profile is “Second Brand”.');
    await switchProfile.click();
    await expect(page.getByRole('group', { name: 'Registrar MFA', exact: true }).getByLabel('Review note')).toHaveValue('');
    await page.getByRole('tab', { name: 'Overview', exact: true }).click();
    await expect(allowlist.getByLabel('Add domains')).toHaveValue('');
    const saved = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 2 });
    expect(saved.records.find((item) => item.id === 'profile-2')?.value.protectionAttestations).toEqual([]);
    expect(saved.records.find((item) => item.id === 'profile-1')?.value.protectionAttestations).toHaveLength(1);
  } finally { await peer.close(); }
});

test('Brand editors reject same-clock peer changes without replacing unsaved drafts', async ({ page, context }) => {
  await page.clock.setFixedTime(ISO);
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' });
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit Stored Brand', exact: true }).click();
  await page.getByLabel('Brand name', { exact: true }).fill('Local name draft');
  const allowlist = page.getByRole('region', { name: 'Allowlist', exact: true });
  await allowlist.getByLabel('Add domains').fill('local.example');
  await allowlist.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
  await openBrandWorkbench(page, 'attestations');
  const mfa = page.getByRole('group', { name: 'Registrar MFA', exact: true });
  await mfa.getByLabel('Review note').fill('Local review draft');
  const peer = await context.newPage();
  try {
    await peer.clock.setFixedTime(ISO);
    await peer.goto('/brands');
    await openBrandProfileList(peer);
    await peer.getByRole('button', { name: 'Edit Stored Brand', exact: true }).click();
    await peer.getByLabel('Brand name', { exact: true }).fill('Peer profile');
    await peer.getByRole('button', { name: 'Save profile', exact: true }).click();
    await expect(peer.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Peer profile"');
    const peerList = peer.getByRole('region', { name: 'Allowlist', exact: true });
    await peerList.getByLabel('Add domains').fill('peer.example');
    await peerList.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
    await peerList.getByRole('button', { name: 'Save allowlist', exact: true }).click();
    await expect(peer.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved the allowlist');
    await openBrandWorkbench(peer, 'attestations');
    await peer.getByRole('group', { name: 'Registrar MFA', exact: true }).getByLabel('Review note').fill('Peer review');
    await peer.getByRole('button', { name: 'Save controls', exact: true }).click();
    await expect(peer.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved reviewed account controls');
    const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
    expect(before.records[0]?.value.updatedAt).toBe(ISO);
    for (const [view, button] of [['Overview', page.getByRole('button', { name: 'Save profile', exact: true })], ['Overview', allowlist.getByRole('button', { name: 'Save allowlist', exact: true })], ['Tools', page.getByRole('button', { name: 'Save controls', exact: true })]] as const) {
      await page.getByRole('tab', { name: view, exact: true }).click();
      await button.click();
      await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Brand Profile changed or was deleted');
      await page.getByRole('button', { name: 'Refresh saved profiles', exact: true }).click();
      await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Refreshed saved profiles');
      await expect(page.getByLabel('Brand name', { exact: true })).toHaveValue('Local name draft');
      await page.getByRole('tab', { name: 'Overview', exact: true }).click();
      await expect(allowlist.getByText('local.example', { exact: true })).toBeVisible();
      await page.getByRole('tab', { name: 'Tools', exact: true }).click();
      await expect(mfa.getByLabel('Review note')).toHaveValue('Local review draft');
    }
    const after = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
    expect(after.manifest.revision).toBe(before.manifest.revision);
    expect(after.records).toEqual(before.records);
  } finally { await peer.close(); }
});

for (const peerChangesBaseline of [false, true]) {
  test(`removing an official domain confirms expected-setting loss${peerChangesBaseline ? ' and rejects a stale confirmation' : ''}`, async ({ page, context }) => {
    await page.goto('/brands');
    await migrateLegacyBrowserData(page, {
      [PROFILES_KEY]: currentBrandProfileBrowserStore([{ ...profileFixture(), officialDomains: ['stored.example', 'kept.example'],
        desiredPostureBaselines: [{ domain: 'stored.example', nameservers: ['ns.original.example'], updatedAt: ISO }],
      }]), [ACTIVE_KEY]: 'profile-1',
    });
    await openBrandProfileList(page);
    await page.getByRole('button', { name: 'Edit Stored Brand', exact: true }).click();
    await page.getByLabel('Official domains').fill('kept.example');
    page.once('dialog', async dialog => {
      expect(dialog.message()).toContain('Remove expected settings for 1 official domain (stored.example)');
      await dialog.dismiss();
    });
    await page.getByRole('button', { name: 'Save profile', exact: true }).click();
    const status = page.getByRole('status', { name: 'Brand Profile action status' });
    await expect(status).toContainText('Profile not saved');
    await expect(page.getByLabel('Official domains')).toHaveValue('kept.example');
    const before = await readBrowserLocalCollection(page, 'brand_profiles');
    expect(before.records[0]?.value.desiredPostureBaselines).toHaveLength(1);
    const peer = peerChangesBaseline ? await context.newPage() : null;
    try {
      if (peer) {
        await peer.goto('/brands');
        await openBrandWorkbench(peer, 'baselines');
        const baseline = peer.locator('#desired-posture-baseline');
        await baseline.getByLabel('Nameservers', { exact: true }).fill('ns.peer.example');
        await baseline.getByRole('button', { name: 'Save expected settings', exact: true }).click();
        await expect(peer.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved expected domain settings');
      }
      const expected = await readBrowserLocalCollection(page, 'brand_profiles');
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: 'Save profile', exact: true }).click();
      await expect(status).toContainText(peer ? 'Brand Profile changed or was deleted' : 'Saved "Stored Brand"');
      const after = await readBrowserLocalCollection(page, 'brand_profiles');
      if (peer) {
        expect(after.records).toEqual(expected.records);
        expect(after.manifest.revision).toBe(expected.manifest.revision);
        await expect(page.getByLabel('Official domains')).toHaveValue('kept.example');
      } else {
        expect(after.records[0]?.value.officialDomains).toEqual(['kept.example']);
        expect(after.records[0]?.value.desiredPostureBaselines).toEqual([]);
      }
    } finally { await peer?.close(); }
  });
}

test('deleting a Brand Profile preserves later typing as a distinct new-identity draft', async ({ page, context }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' });
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit Stored Brand', exact: true }).click();
  const peer = await context.newPage();
  await peer.goto('/brands');
  await openBrandProfileList(peer);
  await expect(peer.getByRole('button', { name: 'Edit Stored Brand', exact: true })).toBeVisible();
  const dialogPromise = page.waitForEvent('dialog');
  const deletion = page.getByRole('button', { name: 'Delete Stored Brand', exact: true }).click();
  const dialog = await dialogPromise;
  // The confirmation follows the fresh Case-impact read. Hold only the
  // subsequent write, using the other tab while confirmation is open.
  const release = await holdBrowserLocalTransaction(peer);
  try {
    await dialog.accept();
    await deletion;
    await expect(page.getByRole('button', { name: 'Delete Stored Brand', exact: true })).toBeDisabled();
    await page.getByLabel('Brand name', { exact: true }).fill('Later retained profile');
  } finally { await release(); await peer.close(); }
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Deleted "Stored Brand"');
  await expect(page.getByLabel('Brand name', { exact: true })).toHaveValue('Later retained profile');
  await expect(page.getByLabel('Brand name', { exact: true })).toBeFocused();
  expect((await readBrowserLocalCollection(page, 'brand_profiles')).records).toHaveLength(0);
  await page.getByRole('button', { name: 'Save as new profile', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Later retained profile"');
  const restored = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(restored.records).toHaveLength(1);
  expect(restored.records[0]?.id).not.toBe('profile-1');
});

test('a rejected profile write keeps optional drafts for a deliberate retry and returns focus after success', async ({ page }) => {
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Matching and mail settings');
  await expect(page.getByLabel('Product names', { exact: true })).toHaveAccessibleDescription(/Discovery defaults/u);
  await page.getByLabel('Product names', { exact: true }).fill('Retained product draft');
  await page.getByText('Matching and mail settings', { exact: true }).click();
  await page.getByText('Rights and official channels', { exact: true }).click();
  await page.getByLabel('Trademark owner', { exact: true }).fill('Reserved rights holder');
  await page.getByText('Rights and official channels', { exact: true }).click();
  await failNextBrowserLocalManifestWrite(page, 'brand_profiles');
  const save = page.getByRole('button', { name: 'Save profile', exact: true });
  await save.focus(); await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('out of storage space');
  await expect(save).toBeFocused();
  await expect(page.getByLabel('Brand name', { exact: true })).toHaveValue('Example Brand');
  await page.getByText('Matching and mail settings', { exact: true }).click();
  await expect(page.getByLabel('Product names', { exact: true })).toHaveValue('Retained product draft');
  await page.getByText('Rights and official channels', { exact: true }).click();
  await expect(page.getByLabel('Trademark owner', { exact: true })).toHaveValue('Reserved rights holder');
  expect((await readBrowserLocalCollection(page, 'brand_profiles')).records).toHaveLength(0);
  await save.click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Example Brand"');
  const snapshot = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(snapshot.records).toHaveLength(1);
  expect(snapshot.records[0]?.value).toMatchObject({ productNames: ['Retained product draft'], trademarkOwner: 'Reserved rights holder' });
  await expect(page.getByRole('button', { name: /^Edit Example Brand/u })).toBeFocused();
});

test('rapid repeated Brand Profile save persists only one record', async ({ page }) => {
  await cleanBrandStorage(page);
  await openProfileForm(page);
  await page.getByRole('button', { name: 'Save profile' }).evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Example Brand"');
  const snapshot = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(snapshot.records).toHaveLength(1);
});

test('official channels and rights references remain editable and browser-local', async ({ page }) => {
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Rights and official channels');
  await page.getByRole('button', { name: 'Add channel' }).click();
  await page.getByLabel('Official channel 1 platform').selectOption('instagram');
  await page.getByLabel('Official channel 1 exact public URL').fill('https://social.example/example/');
  await page.getByLabel('Official channel 1 public handle').fill('@example');
  await page.getByLabel('Official channel 1 last reviewed').fill('2026-09-01');
  await page.getByRole('button', { name: 'Add reference' }).click();
  await page.getByLabel('Rights reference 1 owner').fill('Example Rights Holder');
  await page.getByLabel('Rights reference 1 identifier').fill('TM-123');
  await page.getByLabel('Rights reference 1 jurisdiction').fill('AU');
  await page.getByLabel('Rights reference 1 official reference URL').fill('https://register.example/record/123');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Example Brand"');

  const snapshot = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  const stored = requiredValue(snapshot.records[0], 'The saved Brand Profile is missing.').value;
  expect(stored.officialChannels).toEqual([expect.objectContaining({ platform: 'instagram', url: 'https://social.example/example/', handle: '@example' })]);
  expect(stored.rightsReferences).toEqual([expect.objectContaining({ kind: 'trademark', owner: 'Example Rights Holder', identifier: 'TM-123', jurisdiction: 'AU' })]);

  await page.reload();
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByText('Rights and official channels', { exact: true }).click();
  await expect(page.getByLabel('Official channel 1 exact public URL')).toHaveValue('https://social.example/example/');
  await expect(page.getByLabel('Rights reference 1 identifier')).toHaveValue('TM-123');
  const channel = page.getByRole('article', { name: 'Official channel 1', exact: true });
  const rights = page.getByRole('article', { name: 'Rights reference 1', exact: true });
  await channel.getByRole('button', { name: /^Remove channel/u }).click();
  await rights.getByRole('button', { name: /^Remove reference/u }).click();
  await expect(channel).toHaveCount(0);
  await expect(rights).toHaveCount(0);
  expect((await readBrowserLocalCollection(page, 'brand_profiles')).records).toEqual(snapshot.records);
});

test('the active Brand Profile has a separate maintainable allowlist', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]),
    [ACTIVE_KEY]: 'profile-1',
  });
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  const allowlist = page.getByRole('region', { name: 'Allowlist' });
  await expect(allowlist).toBeVisible();
  await allowlist.getByLabel('Add domains').fill('reviewed.example\nstored.example');
  await allowlist.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(allowlist.getByText('reviewed.example', { exact: true })).toBeVisible();
  await expect(allowlist.locator('li', { hasText: 'stored.example' })).toHaveCount(0);
  const registrarReferences = allowlist.locator('details.registrar-references');
  const registrarInput = registrarReferences.getByLabel('Add registrar names');
  await expect(registrarInput).toHaveCount(1);
  await expect(registrarInput).toBeHidden();
  await registrarReferences.locator('summary').press('Enter');
  await registrarInput.fill('Example Registrar');
  await registrarReferences.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(allowlist.getByText('Example Registrar', { exact: true })).toBeVisible();
  await expect(allowlist).toContainText('Unsaved allowlist changes');
  await allowlist.getByRole('button', { name: 'Save allowlist' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved the allowlist');

  const after = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1, minimumRevision: before.manifest.revision + 1 });
  const persisted = requiredValue(after.records[0], 'The saved Brand Profile is missing.').value;
  expect(persisted.allowlistedDomains).toEqual(['reviewed.example']);
  expect(persisted.allowlistedRegistrars).toEqual(['Example Registrar']);

  await page.reload();
  await expect(page.getByRole('region', { name: 'Allowlist' }).getByText('reviewed.example', { exact: true })).toBeVisible();
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Allowlisted domains')).toHaveCount(0);
  await expect(page.getByLabel('Allowlisted registrars')).toHaveCount(0);

  const openEditorAllowlist = page.getByRole('region', { name: 'Allowlist' });
  await openEditorAllowlist.getByLabel('Add domains').fill('later-review.example');
  await openEditorAllowlist.getByRole('region', { name: 'Domains', exact: true }).getByRole('button', { name: 'Add', exact: true }).click();
  await openEditorAllowlist.getByRole('button', { name: 'Save allowlist' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved the allowlist');
  await page.getByLabel('Brand name').fill('Renamed Example Brand');
  await page.getByRole('button', { name: 'Save profile' }).click();

  const afterEditorSave = await readBrowserLocalCollection(page, 'brand_profiles', {
    minimumRecords: 1,
    minimumRevision: after.manifest.revision + 2,
  });
  const edited = requiredValue(afterEditorSave.records[0], 'The edited Brand Profile is missing.').value;
  expect(edited.name).toBe('Renamed Example Brand');
  expect(edited.allowlistedDomains).toEqual(['reviewed.example', 'later-review.example']);
  expect(edited.allowlistedRegistrars).toEqual(['Example Registrar']);
  await expectNoHorizontalOverflow(page);
});

test('a domain-only identity capture never submits a pasted URL or falls through to another host', async ({ page }) => {
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Official-site identity');
  let requests = 0;
  await page.route('**/api/availability?*', async route => {
    requests++;
    await route.fulfill({ status: 400, body: '{}' });
  });
  await page.getByLabel('Official domains').fill('https://portal.example.test/private?dummy=example#fragment\nother.test');
  await page.getByRole('button', { name: 'Capture official-site baseline' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Enter a hostname only');
  expect(requests).toBe(0);
});

test('captures and persists only a bounded official-site baseline after profile save', async ({ page }) => {
  await page.route('**/api/availability?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(availabilityFixture()),
  }));
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Official-site identity');

  await page.getByRole('button', { name: 'Capture official-site baseline' }).click();
  await expect(page.getByRole('status')).toHaveText(/Captured a complete page baseline.*Save the profile/i);
  await expect(page.getByText('Official account centre', { exact: true })).toBeVisible();
  await expect(page.getByText('www.example.com', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save profile' }).click();

  await expect(page.getByText('Page baseline', { exact: true })).toBeVisible();
  await expect(page.getByText(/example\.com · Complete/)).toBeVisible();
  const persisted = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The saved brand-profile fixture is missing.',
  ).value;
  expect(persisted.pageBaseline).toMatchObject({
    baselineVersion: 1,
    domain: 'example.com',
    lookupDomain: 'example.com',
    observedAt: ISO,
    pageIdentityVersion: 3,
    fingerprintVersion: 1,
    pageTitle: 'Official account centre',
    canonicalHost: 'www.example.com',
    complete: true,
    truncated: false,
  });
  const pageBaseline = requiredValue(persisted.pageBaseline, 'The saved page baseline is missing.');
  expect(pageBaseline.resourceHosts.values).toEqual(['cdn.example.net']);
  expect(pageBaseline.trackingIdentifiers.values).toEqual([{ type: 'google-analytics', value: 'G-ABC123' }]);
  const serialized = JSON.stringify(persisted);
  expect(serialized).not.toMatch(/rawHtml|must-not-persist|private\/path|token=|diagnostics|limitations|"exact"/);
});

test('public HTML baselines migrate unchanged and a deliberate recapture adopts native fingerprints', async ({ page }) => {
  const archive = JSON.parse(await readFile('test/fixtures/workspace-html-baseline-v8-public.json', 'utf8'));
  const publishedBaseline = archive.sections.brandProfiles.profiles[0].pageBaseline;
  const publishedIdentity = archive.sections.websiteSnapshots.snapshots[0].identity;
  const domain = 'baseline.example';
  const html = `<main><h1>Current account centre</h1>${'<div>Account information</div>'.repeat(4_000)}<form><input type=password></form></main>`;
  const signals = await extractHtmlSignals(html, domain, { observedAt: ISO });
  const fingerprints = requiredValue(signals.pageIdentity, 'The recaptured page identity is missing.').fingerprints;
  expect(fingerprints.normalizedHtml.tokenCount).toBeGreaterThan(4_096);
  expect(fingerprints.domStructure.nodeCount).toBeGreaterThan(4_096);
  expect(fingerprints.complete).toBe(true);
  let requests = 0;
  await page.route('**/api/availability?*', async (route) => {
    requests += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      applicable: true, state: 'registered', confidence: 'high', domain, ...signals,
      faviconHash: null, faviconPHash: null, http: { finalUrl: `https://${domain}/` },
    }) });
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: { version: archive.sections.brandProfiles.version, profiles: archive.sections.brandProfiles.profiles },
    [ACTIVE_KEY]: 'baseline-profile',
    [LEGACY_WEBSITE_SNAPSHOTS_KEY]: archive.sections.websiteSnapshots,
  }, { clearStorage: true });
  await convertWorkspace(page);
  const migrated = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(migrated.records[0]?.value.pageBaseline).toEqual(publishedBaseline);
  const website = await readBrowserLocalCollection(page, 'website_snapshots', { minimumRecords: 1 });
  expect(website.records[0]?.value.identity).toEqual(publishedIdentity);
  expect(website.records[0]?.value.profileProvenance.pageFingerprint).toEqual({ version: 1, state: 'known' });
  expect(requests).toBe(0);
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit Example account', exact: true }).click();
  await page.getByText('Official-site identity', { exact: true }).click();
  await page.getByRole('button', { name: 'Update official-site baseline' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Captured a complete page baseline');
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved');
  await page.reload();
  const current = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(current.records[0]?.value.pageBaseline).toMatchObject({
    fingerprintVersion: 2,
    normalizedHtml: { tokenCount: fingerprints.normalizedHtml.tokenCount, truncated: false },
    domStructure: { parser: 'html-tree-v2', nodeCount: fingerprints.domStructure.nodeCount, truncated: false },
  });
  expect((await readBrowserLocalCollection(page, 'website_snapshots', { minimumRecords: 1 })).records[0]?.value.identity).toEqual(publishedIdentity);
  expect(requests).toBe(1);
});

test('a baseline is discarded when it no longer belongs to an official domain', async ({ page }) => {
  await page.route('**/api/availability?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(availabilityFixture()),
  }));
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Official-site identity');
  await page.getByRole('button', { name: 'Capture official-site baseline' }).click();
  await page.getByLabel('Official domains').fill('different.example');
  await page.getByRole('button', { name: 'Save profile' }).click();

  const persisted = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The saved brand-profile fixture is missing.',
  ).value;
  expect(persisted.officialDomains).toEqual(['different.example']);
  expect(persisted.pageBaseline).toBeNull();
  expect(persisted.officialFaviconHash).toBe('');
  expect(persisted.officialFaviconPHash).toBe('');
});

test('a late capture cannot bind one official domain identity to another', async ({ page }) => {
  let releaseCapture = () => {};
  let completeCapture = () => {};
  const captureGate = new Promise<void>((resolve) => { releaseCapture = resolve; });
  const captureCompleted = new Promise<void>((resolve) => { completeCapture = resolve; });
  await page.route('**/api/availability?*', async (route) => {
    try {
      await captureGate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(availabilityFixture()),
      }).catch(() => {});
    } finally {
      completeCapture();
    }
  });
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Official-site identity');

  await page.getByRole('button', { name: 'Capture official-site baseline' }).click();
  await expect(page.getByRole('button', { name: 'Capturing…' })).toBeVisible();
  await page.getByLabel('Official domains').fill('different.example');
  await expect(page.getByRole('button', { name: 'Capture official-site baseline' })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toHaveCount(0);
  releaseCapture();
  await captureCompleted;
  await expect(page.getByText('Not captured', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Official favicon hash')).toHaveValue('');
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save profile' }).click();

  const persisted = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The saved brand-profile fixture is missing.',
  ).value;
  expect(persisted.officialDomains).toEqual(['different.example']);
  expect(persisted.pageBaseline).toBeNull();
  expect(persisted.officialFaviconHash).toBe('');
  expect(persisted.officialFaviconPHash).toBe('');
});

test('an inconclusive recapture preserves the existing form baseline', async ({ page }) => {
  let captureCount = 0;
  await page.route('**/api/availability?*', async (route) => {
    captureCount += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(captureCount === 1 ? availabilityFixture() : {
        applicable: true,
        domain: 'example.com',
        state: 'registered',
        confidence: 'high',
        faviconHash: 'f'.repeat(64),
        faviconPHash: 'fedcba0987654321',
        pageIdentity: null,
      }),
    });
  });
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Official-site identity');
  await page.getByRole('button', { name: 'Capture official-site baseline' }).click();
  await page.getByRole('button', { name: 'Update official-site baseline' }).click();
  await expect(page.getByRole('status')).toHaveText(/existing baseline is unchanged/i);
  await expect(page.getByText('Official account centre', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Official favicon hash')).toHaveValue('d'.repeat(64));
});

test('a malformed successful capture cannot populate or persist identity evidence', async ({ page }) => {
  await page.route('**/api/availability?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ faviconHash: 'a'.repeat(64) }),
  }));
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Official-site identity');

  await page.getByRole('button', { name: 'Capture official-site baseline' }).click();
  await expect(page.getByRole('status')).toHaveText('Official-site capture returned an invalid response.');
  await expect(page.getByLabel('Official favicon hash')).toHaveValue('');
  await page.getByRole('button', { name: 'Save profile' }).click();

  const persisted = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The saved brand-profile fixture is missing.',
  ).value;
  expect(persisted.officialFaviconHash).toBe('');
  expect(persisted.pageBaseline).toBeNull();
});

test('defensive mail settings, retired selectors, and expiring reviewed controls persist locally', async ({ page }) => {
  await page.clock.setFixedTime(ISO);
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Matching and mail settings');
  await page.getByLabel('Mail posture profile').selectOption('defensive_no_mail');
  await page.getByLabel('Active DKIM selectors').fill('active');
  const retiredSelectors = page.getByLabel('Retired DKIM selectors', { exact: true });
  await expect(retiredSelectors).toHaveAccessibleDescription(/continued publication/u);
  await retiredSelectors.fill('retired, active');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await openBrandWorkbench(page, 'attestations');

  const registrarMfa = page.getByRole('group', { name: 'Registrar MFA' });
  await registrarMfa.getByLabel('Review state').selectOption('observed');
  await registrarMfa.getByLabel('Review expiry').fill('2026-10-01');
  await registrarMfa.getByLabel('Review note').fill('Reviewed with the domain owner.');
  await page.getByRole('button', { name: 'Save controls' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved reviewed account controls');

  const persisted = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The saved brand-profile fixture is missing.',
  ).value;
  expect(persisted.mailProtectionProfile).toBe('defensive_no_mail');
  expect(persisted.dkimSelectors).toEqual(['active']);
  expect(persisted.retiredDkimSelectors).toEqual(['retired']);
  expect(persisted.protectionAttestations).toContainEqual(expect.objectContaining({
    control: 'registrar_mfa',
    state: 'observed',
    expiresAt: '2026-10-01T23:59:59.999Z',
    note: 'Reviewed with the domain owner.',
  }));
});

test('official-site baseline controls fit a narrow mobile viewport without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await cleanBrandStorage(page);
  await openProfileForm(page, 'Official-site identity');
  const fieldset = page.locator('details.profile-options').filter({ has: page.getByText('Official-site identity', { exact: true }) });
  await expect(fieldset).toBeVisible();
  const layout = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
  }));
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
  const box = await fieldset.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const buttonBox = await page.getByRole('button', { name: 'Capture official-site baseline' }).boundingBox();
  expect(buttonBox).not.toBeNull();
  expect(buttonBox!.x).toBeGreaterThanOrEqual(box!.x);
  expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(box!.x + box!.width);
});

test('a future Brand Profile schema is never overwritten by an older app', async ({ page }) => {
  const future = { version: 99, profiles: [{ future: true }] };
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: future, [ACTIVE_KEY]: null }, { destination: '/brands' });

  await expect(page.getByRole('heading', { name: 'Browser-local data unavailable' })).toBeVisible();
  await expect(page.getByText(/created by a newer app version/)).toBeVisible();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), PROFILES_KEY);
  expect(stored).toEqual(future);
});

test('a browser quota failure reports a stable message and preserves the previous profiles', async ({ page }) => {
  const stored = [profileFixture()];
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore(stored), [ACTIVE_KEY]: null }, { destination: '/brands' });
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  await failBrowserLocalManifestWrites(page, 'brand_profiles');

  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Brand name').fill('Changed name');
  const save = page.getByRole('button', { name: 'Save profile', exact: true });
  await save.focus(); await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('out of storage space');
  await expect(page.locator('.local-context-status')).toHaveCount(0);
  await expect(page.getByLabel('Brand name')).toHaveValue('Changed name');
  await expect(save).toBeFocused();
  const after = await readBrowserLocalCollection(page, 'brand_profiles');
  expect(after.records.map((entry) => entry.value)).toEqual(before.records.map((entry) => entry.value));
});

test('Domain controls preview one nameserver without treating partial or older answers as complete', async ({ page }, testInfo) => {
  const requests: string[] = [];
  // Session and capability reads are page infrastructure, not collection.
  page.on('request', request => { const path = new URL(request.url()).pathname; if (path.startsWith('/api/') && !['/api/session', '/api/capabilities'].includes(path)) requests.push(path); });
  await page.clock.setFixedTime(ISO);
  const shell = { ...profileFixture(), officialDomains: ['alpha.example', 'beta.example', 'gamma.example', 'delta.example'] };
  const recent = '2026-07-13T03:05:06.000Z', older = '2026-05-01T03:05:06.000Z';
  const observation = (domain: string, records: string[], observedAt: string, state: 'complete' | 'partial' = 'complete') => ({
    observedAt, context: brandPostureObservationContext(shell as unknown as BrandProfile, domain),
    checks: [{ id: 'nameservers', status: 'pass', records, sourceContext: { version: 1, source: 'dns_ns', observedAt, state, omittedRecords: state === 'complete' ? 0 : null } }],
  });
  const baseline = (domain: string, nameservers: string[], retained: ReturnType<typeof observation>) => ({
    domain, nameservers, updatedAt: ISO, previousObservation: retained, observationHistory: [retained],
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([{ ...shell, desiredPostureBaselines: [
    baseline('alpha.example', ['ns1.alpha.example', 'ns2.shared.example'], observation('alpha.example', ['ns2.shared.example', 'ns1.alpha.example'], recent)),
    baseline('beta.example', ['ns2.shared.example', 'ns3.beta.example'], observation('beta.example', ['ns3.beta.example', 'ns4.beta.example'], recent)),
    baseline('gamma.example', ['ns2.shared.example'], observation('gamma.example', ['ns2.shared.example'], recent, 'partial')),
    baseline('delta.example', ['ns2.shared.example'], observation('delta.example', ['ns2.shared.example'], older)),
  ] }]), [ACTIVE_KEY]: 'profile-1' });
  await openBrandWorkbench(page, 'control');
  const controls = page.getByRole('region', { name: 'Domain controls', exact: true });
  const preview = controls.getByRole('region', { name: 'Nameserver dependency preview', exact: true });
  const card = (domain: string) => controls.getByRole('article').filter({ has: page.getByText(domain, { exact: true }) });
  await expect(card('alpha.example')).toContainText('2 names under 2 different parent domains.');
  await expect(card('gamma.example')).toContainText('One name, under shared.example.');
  await expect(controls).toContainText('whether these names share an address is unknown');
  const choice = preview.getByRole('combobox', { name: 'Nameserver', exact: true });
  await expect(choice.locator('option')).toHaveText(['Choose a nameserver', 'ns1.alpha.example', 'ns2.shared.example', 'ns3.beta.example', 'ns4.beta.example']);
  await choice.focus();
  await choice.selectOption('ns2.shared.example');
  await expect(preview.getByRole('status')).toHaveText('4 of 4 domains name ns2.shared.example in expected settings. Retained answers: 1 include it, 1 don’t, 2 not assessed.');
  const rows = preview.getByRole('list', { name: 'Official domains for ns2.shared.example', exact: true }).locator(':scope > li');
  await expect(rows).toHaveCount(4);
  const row = (domain: string) => rows.filter({ has: page.getByText(domain, { exact: true }) });
  await expect(row('alpha.example')).toHaveAttribute('data-retained', 'includes');
  await expect(row('beta.example')).toHaveAttribute('data-declaration', 'includes');
  await expect(row('beta.example')).toHaveAttribute('data-retained', 'excludes');
  await expect(row('gamma.example')).toHaveAttribute('data-retained', 'unassessed');
  await expect(row('gamma.example')).toContainText('Not assessed: The source observation is incomplete');
  await expect(row('delta.example')).toHaveAttribute('data-retained', 'unassessed');
  await expect(row('delta.example')).toContainText('more than 30 days old');
  const evidence = row('gamma.example').locator('details');
  const summary = evidence.locator(':scope > summary');
  await expect(summary).toHaveAccessibleName('Retained nameserver evidence for gamma.example');
  await summary.focus();
  await summary.press('Enter');
  await expect(evidence).toContainText('partial');
  await expect(evidence).toContainText('These values weren’t used in this preview.');
  await summary.press('Enter');
  await expect(evidence).not.toHaveAttribute('open');
  await expect(summary).toBeFocused();
  await choice.selectOption('ns1.alpha.example');
  await expect(preview.getByRole('status')).toHaveText('1 of 4 domains name ns1.alpha.example in expected settings. Retained answers: 1 include it, 1 don’t, 2 not assessed.');
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) await preview.screenshot({ path: testInfo.outputPath(`nameserver-preview-${theme}-${width}.png`) });
  }
  expect((await new AxeBuilder({ page }).include('.dependency-preview').analyze()).violations).toEqual([]);
  expect(requests).toEqual([]);

  // Preparing the existing Deep Lookup review fills the form without collecting; Back restores the preview and row.
  await choice.selectOption('ns2.shared.example');
  const prepare = row('gamma.example').getByRole('link', { name: 'Prepare Deep Lookup for gamma.example', exact: true });
  await expect(preview).toContainText('nothing is collected until you run it');
  await prepare.focus();
  await prepare.press('Enter');
  await expect(page).toHaveURL(/\/lookup\?q=gamma\.example&depth=deep#query$/u);
  await expect(page.locator('#query')).toHaveValue('gamma.example');
  await page.goBack();
  await expect(choice).toHaveValue('ns2.shared.example');
  await expect(prepare).toBeFocused();
  expect(requests).toEqual([]);
});
