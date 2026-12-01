import { readFile } from 'node:fs/promises';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { expect, test } from './fixtures';
import { currentBrandProfileBrowserStore, expectNoHorizontalOverflow, failNextBrowserLocalManifestWrite, migrateLegacyBrowserData, openBrandWorkbench, readBrowserLocalCollection, requiredValue, useTheme } from './helpers';
import { buildDomainControlManifest, DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA } from '../lib/domain-control-manifest.mts';
import { PROFILES_KEY, ACTIVE_KEY, ISO, profileFixture } from './brand-profile-fixtures';

test('passport export preserves an intentional empty selection and exports only reselected domains', async ({ page }) => {
  const profile = {
    ...profileFixture(), officialDomains: ['stored.example', 'second.example'],
    desiredPostureBaselines: ['stored.example', 'second.example'].map((domain) => ({ domain, nameservers: ['ns.example'], updatedAt: ISO })),
  };
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profile]), [ACTIVE_KEY]: profile.id,
  });
  await openBrandWorkbench(page, 'passport');
  const passport = page.getByRole('region', { name: 'Portable domain settings' });
  const first = passport.getByRole('checkbox', { name: 'stored.example', exact: true });
  const second = passport.getByRole('checkbox', { name: 'second.example', exact: true });
  await expect(first).toBeChecked();
  await expect(second).toBeChecked();
  await first.uncheck();
  await second.uncheck();
  await expect(first).not.toBeChecked();
  await expect(second).not.toBeChecked();
  await expect(passport.getByRole('button', { name: 'Export passport', exact: true })).toBeDisabled();
  await second.check();
  const downloaded = page.waitForEvent('download');
  await passport.getByRole('button', { name: 'Export passport', exact: true }).click();
  const file = await downloaded;
  const manifest = JSON.parse(await readFile(requiredValue(await file.path(), 'Passport download is missing.'), 'utf8'));
  expect(manifest.entries.map((entry: { domain: string }) => entry.domain)).toEqual(['second.example']);
  await expect(first).not.toBeChecked();
  await expect(second).toBeChecked();
});

test('exports and locally verifies a selective domain-control passport on desktop and mobile', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{
      ...profileFixture(),
      desiredPostureBaselines: [{
        version: 1,
        domain: 'stored.example',
        nameservers: ['ns1.stored.example'],
        mx: ['10 mail.stored.example'],
        caa: ['0 issue "ca.example"'],
        tlsIssuer: 'Fixture issuer',
        tlsSanPatterns: ['*.stored.example'],
        recoveryDependency: 'must-not-export',
        note: 'must-not-export',
        lifecycle: 'change_planned',
        updatedAt: ISO,
      }],
    }]),
    [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'passport');

  const passport = page.getByRole('region', { name: 'Portable domain settings' });
  await expect(passport).toContainText('stored.example');
  const downloadPromise = page.waitForEvent('download');
  await passport.getByRole('button', { name: 'Export passport' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  const content = await download.createReadStream().then(async (stream) => {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString('utf8');
  });
  expect(content).toContain('whoisleuth.domain-control-manifest');
  expect(content).toContain('10 mail.stored.example');
  expect(content).not.toMatch(/must-not-export|Stored Brand|change_planned/iu);

  const duplicateVersion = content.replace(/("version"\s*:\s*\d+)/u, '$1,$1');
  expect(duplicateVersion).not.toBe(content);
  await passport.getByLabel('Review passport').setInputFiles({
    name: 'duplicate-key-passport.json',
    mimeType: 'application/json',
    buffer: Buffer.from(duplicateVersion),
  });
  await expect(passport.getByRole('status')).toContainText('duplicate object key');

  await passport.getByLabel('Review passport').setInputFiles(path!);
  await expect(passport).toContainText('Checked the passport format and digest for 1 entry');
  await expect(passport.getByRole('heading', { name: 'Import preview' })).toBeVisible();
  await expect(passport.getByText('Not configured; destination remains unchanged').first()).toBeVisible();

  await failNextBrowserLocalManifestWrite(page, 'brand_profiles');
  await passport.getByRole('button', { name: 'Import selected fields' }).click();
  await expect(passport.getByRole('status')).toContainText(/storage|quota|write/iu);
  await expect(passport.getByRole('heading', { name: 'Import preview' })).toBeVisible();
  await passport.getByRole('button', { name: 'Import selected fields' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Imported the selected domain-control passport fields');
  await expect(passport.getByRole('heading', { name: 'Import preview' })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('requires an explicit official-domain choice before enabling new-domain passport fields', async ({ page }) => {
  await page.clock.setFixedTime(ISO);
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]),
    [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'passport');
  const passport = buildDomainControlManifest({
    schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA,
    version: 1,
    expiresAt: '2026-09-13T04:05:06.000Z',
    entries: [{
      domain: 'new-control.example',
      nameservers: ['ns1.new-control.example'],
      ds: [],
      mx: [],
      caa: [],
      tlsIssuer: null,
      tlsSpkiSha256: null,
      registrarLock: null,
      renewalReviewAt: null,
      note: null,
    }],
  }, ISO);
  const region = page.getByRole('region', { name: 'Portable domain settings' });
  await region.getByLabel('Review passport').setInputFiles({
    name: 'new-domain-passport.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(passport)),
  });
  const entry = region.locator('fieldset', { hasText: 'new-control.example' });
  const addDomain = entry.getByRole('checkbox', { name: 'Add as an official domain' });
  const entrySelection = entry.locator('legend').getByRole('checkbox');
  const nameservers = entry.getByRole('checkbox', { name: 'Nameservers' });
  await expect(entrySelection).not.toBeChecked();
  await expect(nameservers).toBeDisabled();

  await addDomain.check();
  await expect(entrySelection).toBeChecked();
  await expect(nameservers).toBeEnabled();
  await addDomain.uncheck();
  await expect(entrySelection).not.toBeChecked();
  await expect(nameservers).toBeDisabled();
  await expect(region.getByRole('button', { name: 'Import selected fields' })).toBeDisabled();

  const beforeExpiry = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  await page.clock.setFixedTime(new Date(Date.parse(passport.expiresAt!) + 1));
  await region.getByLabel('Review passport').setInputFiles({
    name: 'expired-domain-passport.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(passport)),
  });
  await expect(region.getByRole('status')).toContainText('Domain control passport has expired.');
  await expect(region.getByRole('heading', { name: 'Import preview' })).toHaveCount(0);
  expect(await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).toEqual(beforeExpiry);
});

test('passport capacity blocks new baselines while keeping existing baseline updates available', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(ISO);
  await page.goto('/brands');
  const domains = Array.from({ length: 20 }, (_, index) => `d${index}.example`);
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{ ...profileFixture(), officialDomains: [...domains, 'new.example'],
      desiredPostureBaselines: domains.map(domain => ({ domain, nameservers: ['ns.old.example'], updatedAt: ISO })),
    }]), [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'passport');
  const passport = buildDomainControlManifest({ schema: DOMAIN_CONTROL_MANIFEST_INPUT_SCHEMA, version: 1,
    expiresAt: '2026-09-13T04:05:06.000Z',
    entries: ['d0.example', 'new.example'].map(domain => ({ domain, nameservers: ['ns.updated.example'] })),
  }, ISO);
  const region = page.getByRole('region', { name: 'Portable domain settings' });
  await region.getByLabel('Review passport').setInputFiles({ name: 'capacity-passport.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(passport)) });
  const blocked = region.locator('fieldset', { hasText: 'new.example' });
  await expect(blocked.locator('legend').getByRole('checkbox')).toBeDisabled();
  await expect(blocked).toContainText('already has 20 configured baselines');
  await expect(region.locator('fieldset', { hasText: 'd0.example' }).locator('legend').getByRole('checkbox')).toBeEnabled();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expectNoHorizontalOverflow(page);
      if (captureVisualEvidenceEnabled() && width !== 390) {
        await blocked.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`passport-capacity-${width}-${theme}.png`) });
      }
    }
  }
  await region.getByRole('button', { name: 'Import selected fields' }).click();
  await expect(region.getByRole('status')).toContainText('Imported reviewed fields for 1 domain.');
  const saved = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  const baselines = saved.records[0]!.value.desiredPostureBaselines as Array<{ domain: string; nameservers: string[] }>;
  expect(baselines).toHaveLength(20);
  expect(baselines.find(item => item.domain === 'd0.example')?.nameservers).toEqual(['ns.updated.example']);
  expect(baselines.some(item => item.domain === 'new.example')).toBe(false);
});
