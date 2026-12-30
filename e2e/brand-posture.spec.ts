import { exampleRollout } from '../frontend/src/lib/analysis/certificate-rollout-example.ts';
import { rolloutSample } from '../test/rollout-sample.mts';
import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { captureVisualEvidenceEnabled } from '../tools/playwright-execution-contract.mts';
import { openInboxReview, inboxReviewControls } from './console-navigation';
import { expect, test } from './fixtures';
import { convertWorkspace, currentBrandProfileBrowserStore, expectCentredStatusMarks, expectNoHorizontalOverflow, failBrowserLocalManifestWrites, failNextBrowserLocalManifestWrite, holdBrowserLocalReads, migrateLegacyBrowserData, openBrandProfileList, openBrandWorkbench, readBrowserLocalCollection, requiredValue, useTheme } from './helpers';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { PUBLIC_BRAND_PROFILE_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { brandPostureObservationContext, normalizeBrandProfile } from '../packages/workspace/brand-profile-model.mts';
import type { DomainPostureHttpResponse } from '../frontend/src/lib/analysis/client-response-contracts';
import { bimiCertificateFixture, BIMI_REVIEW_TIME } from '../fixtures/bimi-certificate.mts';
import { PROFILES_KEY, ACTIVE_KEY, ISO, profileFixture, cleanBrandStorage, openProfileForm } from './brand-profile-fixtures';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

function postureFixture(domain: string, checkedAt = ISO): DomainPostureHttpResponse {
  return {
    domain,
    checkedAt,
    dkimSelectors: [],
    retiredDkimSelectors: [],
    mailProtectionProfile: 'standard',
    summary: { pass: 1, warning: 0, danger: 0, info: 0 },
    checks: [{
      id: 'nameservers',
      label: 'Nameservers',
      status: 'pass',
      summary: 'Observed configured delegation',
      detail: '',
      records: [`ns1.${domain}`],
      remediation: '',
      sourceContext: { version: 1, source: 'dns_ns', observedAt: checkedAt, state: 'complete', omittedRecords: 0 },
    }],
    spfExpansion: {
      version: 1,
      state: 'complete',
      lookupLimit: 10,
      lookupsUsed: 0,
      voidLookupLimit: 2,
      voidLookups: 0,
      maxDepth: 5,
      dnsLookupTerms: 0,
      branches: [],
      issues: [],
    },
    dmarcAuthorizations: [],
    externalDependencies: [],
  };
}

test('selected mark certificates are reviewed offline without retaining original files in a Brand', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date(BIMI_REVIEW_TIME));
  const input = await bimiCertificateFixture();
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([
    profileFixture(), { ...profileFixture(), id: 'profile-2', name: 'Other Brand' },
  ]), [ACTIVE_KEY]: 'profile-1' }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');
  const requests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });
  const panel = page.locator('.bimi-review');
  await panel.locator(':scope > summary').click();
  const form = panel.getByRole('form', { name: 'Offline BIMI certificate review' });
  await form.getByLabel('Exact domain', { exact: true }).fill('example.test');
  await form.getByLabel(/^Certificate PEM/u).setInputFiles({ name: 'mark.pem', mimeType: 'text/plain', buffer: Buffer.from(input.certificatePem) });
  await form.getByLabel(/^Trusted CA anchors PEM/u).setInputFiles({ name: 'anchors.pem', mimeType: 'text/plain', buffer: Buffer.from(input.trustAnchorsPem) });
  await form.getByLabel(/^Logo SVG/u).setInputFiles({ name: 'mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(input.logoSvg) });
  await form.getByRole('button', { name: 'Review selected files offline', exact: true }).click();
  const report = panel.getByRole('region', { name: 'example.test', exact: true });
  await expect(report).toContainText('The supported checks passed.');
  await expect(report.locator('dl > div').filter({ hasText: 'Embedded logo digest' }).locator('dd > strong')).toHaveText(/^matched$/iu);
  for (const width of [390, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) {
      await page.evaluate(() => window.scrollTo(0, 0));
      const clip = await panel.boundingBox(); expect(clip).not.toBeNull();
      await testInfo.attach(`bimi-review-${width}-${theme}`, { body: await page.screenshot({ fullPage: true, clip: clip! }), contentType: 'image/png' });
    }
  }
  const brands = await readBrowserLocalCollection(page, 'brand_profiles');
  expect(JSON.stringify(brands.records)).not.toMatch(/BEGIN CERTIFICATE|<svg|bimi-certificate/u);
  expect(requests).toEqual([]);
  await openBrandProfileList(page); await page.getByRole('radio', { name: 'Set Other Brand active', exact: true }).check();
  await expect(panel.getByRole('region', { name: 'example.test', exact: true })).toHaveCount(0);
  await expect(panel.getByLabel('Exact domain', { exact: true })).toHaveValue('');
});

test('expected-setting domain switches require an explicit decision before discarding a draft', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{ ...profileFixture(), officialDomains: ['first.example', 'second.example'] }]),
    [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'baselines');
  const baseline = page.locator('#desired-posture-baseline');
  const domain = baseline.getByRole('combobox', { name: 'Official domain', exact: true });
  await expect(domain).toHaveValue('first.example');
  await baseline.getByLabel('Analyst note', { exact: true }).fill('Keep this unsaved domain note');
  page.once('dialog', dialog => dialog.dismiss());
  await domain.selectOption('second.example');
  await expect(domain).toHaveValue('first.example');
  await expect(baseline.getByLabel('Analyst note', { exact: true })).toHaveValue('Keep this unsaved domain note');
  page.once('dialog', dialog => dialog.accept());
  await domain.selectOption('second.example');
  await expect(domain).toHaveValue('second.example');
  await expect(baseline.getByLabel('Analyst note', { exact: true })).toHaveValue('');
  const stored = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  expect(stored.records[0]?.value.desiredPostureBaselines).toEqual([]);
});

test('official-domain review and comparison include later batches without implicit collection', async ({ page }) => {
  const officialDomains = Array.from({ length: 21 }, (_, index) => `d${String(index).padStart(2, '0')}.example`);
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{ ...profileFixture(), officialDomains }]), [ACTIVE_KEY]: 'profile-1',
  });
  const requested: string[] = [];
  await page.route('**/api/domain-posture?*', async route => {
    const domain = new URL(route.request().url()).searchParams.get('q')!;
    requested.push(domain);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(postureFixture(domain)) });
  });
  await openBrandWorkbench(page, 'posture');
  await page.getByRole('combobox', { name: 'Official-domain batch', exact: true }).selectOption('1');
  expect(requested).toEqual([]);
  await page.getByRole('button', { name: 'Review official domains', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toHaveText('Reviewed 1/1 official domain in this batch; 21 domains in the profile.');
  expect(requested).toEqual(['d20.example']);
  await openBrandWorkbench(page, 'portfolio');
  const matrix = page.getByRole('region', { name: 'Official-domain settings comparison' });
  await matrix.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(matrix).toContainText('d20.example');
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ['light', 'dark'] as const) { await useTheme(page, theme); await expectNoHorizontalOverflow(page); }
  }
  expect(requested).toEqual(['d20.example']);
});

for (const activeCount of [9, 10]) {
  test(`settings review with ${activeCount} active and one retired selector keeps the exact approved scope`, async ({ page }) => {
    const dkimSelectors = Array.from({ length: activeCount }, (_, i) => `key${i}`);
    const profile = { ...profileFixture(), officialDomains: ['stored.example', 'portal.stored.example'],
      dkimSelectors, retiredDkimSelectors: ['old'] };
    await page.goto('/brands');
    await migrateLegacyBrowserData(page, {
      [PROFILES_KEY]: currentBrandProfileBrowserStore([profile]), [ACTIVE_KEY]: profile.id,
    });
    const requested: string[][] = [];
    await page.route('**/api/domain-posture?*', async route => {
      const params = new URL(route.request().url()).searchParams;
      requested.push(['q', 'selectors', 'retiredSelectors'].map(key => params.get(key) ?? ''));
      const report = postureFixture('stored.example');
      report.dkimSelectors = dkimSelectors;
      report.retiredDkimSelectors = ['old'];
      for (const id of ['dkim', 'dkim_retired']) {
        report.checks.push({ id, label: id, status: 'pass', summary: 'Checked', detail: '', records: [], remediation: '' });
        report.summary.pass++;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report) });
    });
    await openBrandWorkbench(page, 'posture');
    await page.getByRole('button', { name: 'Review official domains', exact: true }).click();
    const status = page.getByRole('status', { name: 'Brand Profile action status' });
    if (activeCount === 10) {
      await expect(status).toContainText('No requests sent');
      expect(requested).toEqual([]);
    } else {
      await expect(status).toHaveText('Reviewed 1/2 official domains.');
      await expect(page.locator('.audit-results')).toContainText('No request was made for this entry');
      expect(requested).toEqual([['stored.example', dkimSelectors.join(','), 'old']]);
    }
  });
}

test('expected-setting drafts follow the selected profile even for a shared domain', async ({ page }) => {
  const profiles = ['a', 'b'].map((suffix) => ({
    ...profileFixture(), id: `profile-${suffix}`, name: `Profile ${suffix}`,
    desiredPostureBaselines: [{ domain: 'stored.example', nameservers: [`ns-${suffix}.example`], updatedAt: ISO }],
  }));
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore(profiles), [ACTIVE_KEY]: 'profile-a',
  });
  await openBrandWorkbench(page, 'baselines');
  const baseline = page.locator('#desired-posture-baseline');
  await expect(baseline.getByLabel('Nameservers', { exact: true })).toHaveValue('ns-a.example');
  await baseline.getByLabel('Nameservers', { exact: true }).fill('unsaved-a.example');
  await openBrandProfileList(page);
  await page.getByRole('radio', { name: 'Set Profile b active', exact: true }).check();
  await expect(baseline.getByLabel('Nameservers', { exact: true })).toHaveValue('ns-b.example');
  await baseline.getByRole('button', { name: 'Save expected settings', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved expected domain settings');
  const snapshot = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 2 });
  expect(snapshot.records.find((item) => item.id === 'profile-a')?.value.desiredPostureBaselines[0]?.nameservers).toEqual(['ns-a.example']);
  expect(snapshot.records.find((item) => item.id === 'profile-b')?.value.desiredPostureBaselines[0]?.nameservers).toEqual(['ns-b.example']);
});

test('a malformed successful posture report renders as an explicit audit error', async ({ page }) => {
  await page.route('**/api/domain-posture?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ summary: 'complete', checks: [] }),
  }));
  await cleanBrandStorage(page);
  await openProfileForm(page);
  await page.getByRole('button', { name: 'Save profile' }).click();
  await openBrandWorkbench(page, 'posture');

  await page.getByRole('button', { name: 'Review official domains' }).click();
  await expect(page.getByRole('status')).toHaveText('Reviewed 0/1 official domain.');
  await expect(page.getByText('Official-domain review returned an invalid response.', { exact: true })).toBeVisible();
});

test('a profile switch invalidates an in-flight posture audit before it can publish stale results', async ({ page }) => {
  let releaseAudit = () => {};
  let markAuditStarted = () => {};
  let requestSettled = false;
  const auditGate = new Promise<void>((resolve) => { releaseAudit = resolve; });
  const auditStarted = new Promise<void>((resolve) => { markAuditStarted = resolve; });
  await page.route('**/api/domain-posture?*', async (route) => {
    markAuditStarted();
    await auditGate;
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ summary: 'complete', checks: [] }),
      });
    } catch {
      // Switching profiles aborts the browser request; the stale route may
      // therefore already be closed when the fixture releases it.
    } finally {
      requestSettled = true;
    }
  });
  const secondProfile = {
    ...profileFixture(),
    id: 'profile-2',
    name: 'Second stored brand',
    officialDomains: ['second.example'],
  };
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture(), secondProfile]),
    [ACTIVE_KEY]: 'profile-1',
  }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');

  await page.getByRole('button', { name: 'Review official domains' }).click();
  await auditStarted;
  await expect(page.getByRole('button', { name: 'Reviewing…' })).toBeDisabled();
  await openBrandProfileList(page);
  await page.getByRole('radio', { name: 'Set Second stored brand active' }).check();
  await expect(page.getByRole('radio', { name: 'Set Second stored brand active' })).toBeChecked();
  await expect(page.getByRole('status').filter({ hasText: 'Set "Second stored brand" active.' })).toBeVisible();

  releaseAudit();
  await expect.poll(() => requestSettled).toBe(true);
  await expect(page.getByText('Official-domain review returned an invalid response.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Reviewed 0/1 official domain.' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review official domains' })).toBeEnabled();
});

test('editing the active profile invalidates its in-flight posture audit before stale publication', async ({ page }) => {
  let releaseAudit = () => {};
  let markAuditStarted = () => {};
  let requestSettled = false;
  const auditGate = new Promise<void>((resolve) => { releaseAudit = resolve; });
  const auditStarted = new Promise<void>((resolve) => { markAuditStarted = resolve; });
  await page.route('**/api/domain-posture?*', async (route) => {
    markAuditStarted();
    await auditGate;
    try {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'complete', checks: [] }) });
    } catch {
      // Saving the edited profile aborts the obsolete request.
    } finally {
      requestSettled = true;
    }
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]),
    [ACTIVE_KEY]: 'profile-1',
  }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');

  await page.getByRole('button', { name: 'Review official domains' }).click();
  await auditStarted;
  await openBrandProfileList(page);
  await page.getByRole('button', { name: 'Edit Stored Brand' }).click();
  await page.getByLabel('Official domains').fill('changed.example');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Stored Brand"');

  releaseAudit();
  await expect.poll(() => requestSettled).toBe(true);
  await expect(page.getByText('Official-domain review returned an invalid response.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review official domains' })).toBeEnabled();
});

test('creating a new active profile clears ownership of an older in-flight posture audit', async ({ page }) => {
  let releaseAudit = () => {};
  let markAuditStarted = () => {};
  let requestSettled = false;
  const requestedDomains: Array<string | null> = [];
  const auditGate = new Promise<void>((resolve) => { releaseAudit = resolve; });
  const auditStarted = new Promise<void>((resolve) => { markAuditStarted = resolve; });
  await page.route('**/api/domain-posture?*', async (route) => {
    requestedDomains.push(new URL(route.request().url()).searchParams.get('q'));
    markAuditStarted();
    await auditGate;
    try {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'complete', checks: [] }) });
    } catch {
      // Creating the replacement profile aborts the obsolete request.
    } finally {
      requestSettled = true;
    }
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]),
    [ACTIVE_KEY]: 'profile-1',
  }, { destination: '/brands' });
  const allowlist = page.getByRole('region', { name: 'Allowlist', exact: true });
  await allowlist.getByLabel('Add domains').fill('previous-profile-draft.example');
  await openBrandWorkbench(page, 'posture');

  await page.getByRole('button', { name: 'Review official domains' }).click();
  await auditStarted;
  await page.getByRole('button', { name: 'New profile' }).click();
  await page.getByLabel('Brand name').fill('Replacement Brand');
  await page.getByLabel('Official domains').fill('replacement.example');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved "Replacement Brand"');

  releaseAudit();
  await expect.poll(() => requestSettled).toBe(true);
  await expect(page.getByText('Official-domain review returned an invalid response.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review official domains' })).toBeEnabled();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(allowlist.getByLabel('Add domains')).toHaveValue('');
  await page.getByRole('tab', { name: 'Tools', exact: true }).click();
  await page.getByRole('button', { name: 'Review official domains' }).click();
  await expect.poll(() => requestedDomains).toEqual(['stored.example', 'replacement.example']);
  await expect(page.locator('.audit-results h3')).toHaveText('replacement.example');
});

test('valid posture results disclose bounded SPF and external-dependency evidence', async ({ page }) => {
  await page.route('**/api/domain-posture?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      domain: 'example.com',
      checkedAt: ISO,
      dkimSelectors: [],
      retiredDkimSelectors: [],
      mailProtectionProfile: 'standard',
      summary: { pass: 1, warning: 0, danger: 0, info: 0 },
      checks: [{
        id: 'spf',
        label: 'SPF',
        status: 'pass',
        summary: 'Restrictive fail-all policy',
        detail: '',
        records: ['v=spf1 -all'],
        remediation: '',
      }],
      spfExpansion: {
        version: 1,
        state: 'complete',
        lookupLimit: 10,
        lookupsUsed: 1,
        voidLookupLimit: 2,
        voidLookups: 0,
        maxDepth: 5,
        dnsLookupTerms: 0,
        branches: [{
          domain: 'example.com',
          parent: null,
          relation: 'root',
          depth: 0,
          state: 'success',
          terminalPolicy: 'fail',
          dnsLookupTerms: 0,
          issues: [],
        }],
        issues: [],
      },
      dmarcAuthorizations: [],
      externalDependencies: [{
        kind: 'nameserver',
        target: 'ns1.example.net',
        source: 'DNS NS',
        scope: 'external',
        state: 'observed',
        limitation: 'A shared or external dependency is an operational review lead, not evidence of common ownership, insecurity, exploitability, or availability.',
      }],
    }),
  }));
  await cleanBrandStorage(page);
  await openProfileForm(page);
  await page.getByRole('button', { name: 'Save profile' }).click();
  await openBrandWorkbench(page, 'posture');
  await page.getByRole('button', { name: 'Review official domains' }).click();

  await expect(page.getByRole('status')).toHaveText('Reviewed 1/1 official domain.');
  await expect(page.getByText('SPF expansion', { exact: true })).toBeVisible();
  await page.getByText('External dependency review', { exact: true }).click();
  await expect(page.getByText('ns1.example.net', { exact: true })).toBeVisible();
});

test('additional DNS review is explicit, visible and not retained as a background preference', async ({ page }, testInfo) => {
  const selections: Array<string | null> = [];
  await page.route('**/api/domain-posture?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    selections.push(query.get('includeInheritedDns'));
    const report = postureFixture(query.get('q') || 'stored.example');
    if (query.get('includeInheritedDns') === '1') {
      const inheritance: import('../packages/evidence/domain-posture-context.mts').DomainPostureCheck = { id: 'dmarc_inheritance', label: 'Inherited DMARC policy', status: 'info', summary: 'Inherited policy published at _dmarc.example.', detail: 'Existing and nonexistent names remain separate.', records: ['Recursive DNS TXT _dmarc.example · policy reject'], remediation: '',
        dmarcPolicyContext: { version: 1, source: 'recursive_dns_txt', relation: 'inherited', complete: true,
          owner: 'example', observedAt: '2026-06-01T00:00:00.000Z', policy: 'reject', subdomainPolicy: 'quarantine', nonexistentPolicy: 'reject', psd: 'y', testMode: false,
          discovery: [{ owner: query.get('q')!, state: 'not_found', observedAt: '2026-06-01T00:00:00.000Z' }, { owner: 'example', state: 'observed', observedAt: '2026-06-01T00:00:00.000Z' }] } };
      report.checks.push(inheritance);
      report.summary.info += 1;
      report.dmarcAuthorizations = [
        { destination: 'reports.stored.example', reportType: 'aggregate', recordName: null, state: 'self', error: null },
        { destination: 'reports.other.example', reportType: 'aggregate', recordName: null, state: 'unavailable', error: 'The organisational boundary is unknown; no authorisation requirement can be inferred from the missing record.' },
      ];
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report) });
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');
  const option = page.getByRole('checkbox', { name: 'Include inherited DMARC and direct parent delegation' });
  await expect(option).not.toBeChecked();
  await expect(page.locator('.inheritance-detail')).toContainText('32 additional TXT queries within ten seconds');
  const button = page.getByRole('button', { name: 'Review official domains' });
  const status = page.getByRole('status', { name: 'Brand Profile action status' });
  await button.click(); await expect(status).toHaveText('Reviewed 1/1 official domain.');
  expect(selections).toEqual([null]);
  await option.focus(); await page.keyboard.press('Space'); await expect(option).toBeChecked();
  expect(selections).toEqual([null]);
  await button.click(); await expect(status).toHaveText('Reviewed 1/1 official domain.');
  expect(selections).toEqual([null, '1']);
  const disclosure = page.locator('.checks details').filter({ has: page.getByText('Inherited DMARC policy', { exact: true }) });
  await disclosure.locator('summary').click(); await expect(disclosure).toContainText('Recursive DNS TXT _dmarc.example');
  const scope = disclosure.getByRole('region', { name: 'DMARC policy scope', exact: true });
  await expect(scope).toContainText('Inherited from an ancestor');
  await expect(scope).toContainText('_dmarc.example');
  await expect(scope.locator('div').filter({ hasText: 'Existing subdomain policy' }).locator('dd')).toHaveText('quarantine');
  const reporting = page.locator('.audit details').filter({ has: page.getByText('DMARC reporting authorisation', { exact: true }) });
  await reporting.locator('summary').click();
  await expect(reporting).toContainText('same organisational scope');
  await expect(reporting).toContainText('no authorisation requirement can be inferred');
  for (const width of [320, 1280]) for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 800 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('[aria-label="DMARC policy scope"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
    if (captureVisualEvidenceEnabled()) await scope.screenshot({ path: testInfo.outputPath(`policy-scope-${width}-${theme}.png`) });
    if (captureVisualEvidenceEnabled()) await reporting.screenshot({ path: testInfo.outputPath(`reporting-${width}-${theme}.png`) });
  }
  await page.reload(); await openBrandWorkbench(page, 'posture'); await expect(option).not.toBeChecked();
  expect(selections).toEqual([null, '1']);
});

test('retains two completed posture observations sequentially without discarding either audit result', async ({ page }) => {
  await page.route('**/api/domain-posture?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || 'first.example';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(postureFixture(domain)) });
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{
      ...profileFixture(),
      officialDomains: ['first.example', 'second.example'],
      desiredPostureBaselines: [
        { domain: 'first.example', nameservers: ['ns1.first.example'], updatedAt: ISO },
        { domain: 'second.example', nameservers: ['ns1.second.example'], updatedAt: ISO },
      ],
    }]),
    [ACTIVE_KEY]: 'profile-1',
  }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');

  await page.getByRole('button', { name: 'Review official domains' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toHaveText('Reviewed 2/2 official domains.');
  const results = page.locator('.audit-results > article');
  await expect(results).toHaveCount(2);
  await results.filter({ hasText: 'first.example' }).getByRole('button', { name: 'Retain this observation' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('first.example');
  await expect(results).toHaveCount(2);
  await results.filter({ hasText: 'second.example' }).getByRole('button', { name: 'Retain this observation' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('second.example');
  await expect(results).toHaveCount(2);

  const persisted = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The saved brand-profile fixture is missing.',
  ).value;
  expect(persisted.desiredPostureBaselines).toEqual(expect.arrayContaining([
    expect.objectContaining({ domain: 'first.example', observationHistory: [expect.objectContaining({ observedAt: ISO })] }),
    expect.objectContaining({ domain: 'second.example', observationHistory: [expect.objectContaining({ observedAt: ISO })] }),
  ]));
});

test('keeps completed posture results visible when retaining an observation cannot be written', async ({ page }) => {
  await page.route('**/api/domain-posture?*', async (route) => {
    const domain = new URL(route.request().url()).searchParams.get('q') || 'first.example';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(postureFixture(domain)) });
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{
      ...profileFixture(),
      officialDomains: ['first.example', 'second.example'],
      desiredPostureBaselines: [
        { domain: 'first.example', nameservers: ['ns1.first.example'], updatedAt: ISO },
        { domain: 'second.example', nameservers: ['ns1.second.example'], updatedAt: ISO },
      ],
    }]),
    [ACTIVE_KEY]: 'profile-1',
  }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');

  await page.getByRole('button', { name: 'Review official domains' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toHaveText('Reviewed 2/2 official domains.');
  const results = page.locator('.audit-results > article');
  await expect(results).toHaveCount(2);
  await failBrowserLocalManifestWrites(page, 'brand_profiles');
  await results.filter({ hasText: 'first.example' }).getByRole('button', { name: 'Retain this observation' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('out of storage space');
  await expect(results).toHaveCount(2);
  await expect(page.getByText(/Brand Profiles could not be read/u)).toHaveCount(0);
});

test('equal-time posture captures retain both source records and remain unknown in portfolio views', async ({ page }) => {
  let requestCount = 0;
  await page.route('**/api/domain-posture?*', async (route) => {
    const report = postureFixture('stored.example');
    report.checks[0]!.records = [`ns${++requestCount}.stored.example`];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report) });
  });
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{ ...profileFixture(), desiredPostureBaselines: [{ domain: 'stored.example', nameservers: ['ns1.stored.example'], updatedAt: ISO }] }]),
    [ACTIVE_KEY]: 'profile-1',
  }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');
  const status = page.getByRole('status', { name: 'Brand Profile action status' });
  for (let index = 0; index < 2; index += 1) {
    await page.getByRole('button', { name: 'Review official domains' }).click();
    await expect(status).toHaveText('Reviewed 1/1 official domain.');
    await page.getByRole('button', { name: 'Retain this observation' }).click();
    await expect(status).toContainText(`Saved the ${ISO} settings observation`);
  }
  const saved = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The saved profile is missing.').value;
  const baseline = requiredValue(saved.desiredPostureBaselines[0], 'The saved baseline is missing.');
  const history = requiredValue(baseline.observationHistory, 'The saved observation history is missing.');
  expect(baseline.previousObservation).toBeNull();
  expect(history).toHaveLength(2);
  expect(history.map((value) => value.checks[0]?.records[0]).sort()).toEqual(['ns1.stored.example', 'ns2.stored.example']);
  const first = requiredValue(history[0], 'The first retained observation is missing.');
  expect(first.context).toMatchObject({ version: 1, domain: 'stored.example', profileId: 'profile-1' });
  expect(requiredValue(first.checks[0], 'The retained check is missing.').sourceContext).toEqual({ version: 1, source: 'dns_ns', observedAt: ISO, state: 'complete', omittedRecords: 0 });
  await expect(page.getByRole('list', { name: 'Evidence limits for stored.example' })).toContainText('Distinct observations share the latest capture time');
  const comparison = page.getByRole('region', { name: 'Expected and observed settings for stored.example' });
  const allComparisons = await comparison.locator('.comparison-grid > article').count();
  expect(allComparisons).toBeGreaterThan(0);
  await comparison.getByRole('combobox', { name: 'Show fields for stored.example' }).selectOption('configured');
  await expect(comparison.locator('.comparison-grid > article')).toHaveCount(1);
  await comparison.getByRole('combobox', { name: 'Show fields for stored.example' }).selectOption('unknown');
  await expect(comparison.locator('.comparison-grid > article').first()).toBeVisible();
  await comparison.getByRole('combobox', { name: 'Show fields for stored.example' }).selectOption('all');
  await expect(comparison.locator('.comparison-grid > article')).toHaveCount(allComparisons);
  await openBrandWorkbench(page, 'portfolio');
  const matrix = page.getByRole('region', { name: 'Official-domain settings comparison' });
  await expect(matrix.locator('tbody tr')).toContainText('Unknown');
  const records = matrix.locator('[id="retained-posture-observation-stored.example"]');
  expect(await records.locator(':scope > summary').evaluate((element) => getComputedStyle(element).display)).toBe('list-item');
  await records.locator(':scope > summary').focus();
  await records.locator(':scope > summary').press('Enter');
  await expect(records).toContainText('Distinct observations share the latest capture time');
  await expect(records.locator('summary').filter({ hasText: /^Capture / })).toHaveCount(2);
  await records.locator('summary').filter({ hasText: /^Source comparisons/u }).click();
  const comparisonFilter = records.getByRole('combobox', { name: 'Show comparisons' });
  await comparisonFilter.selectOption('changed');
  await expect(records.getByRole('status')).toHaveText('Showing 0 of 1 source comparisons. All retained captures remain below.');
  await comparisonFilter.selectOption('unknown');
  await expect(records.getByRole('status')).toHaveText('Showing 1 of 1 source comparisons. All retained captures remain below.');
  expect((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0]!.value).toEqual(saved);
  for (const summary of await records.locator('summary').filter({ hasText: /^Capture / }).all()) { await summary.focus(); await summary.press('Enter'); }
  await expect(records.locator('pre').filter({ hasText: /^ns1\.stored\.example$/ })).toBeVisible();
  await expect(records.locator('pre').filter({ hasText: /^ns2\.stored\.example$/ })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
  expect(requestCount).toBe(2);
});

test('legacy posture records remain readable without claiming current alignment', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/domain-posture**', (route) => { requests += 1; return route.abort(); });
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{ ...profileFixture(), desiredPostureBaselines: [{
      domain: 'stored.example', nameservers: ['ns1.stored.example'], updatedAt: ISO,
      previousObservation: { observedAt: ISO, checks: [{ id: 'nameservers', status: 'pass', records: ['ns1.stored.example'] }] },
    }] }]), [ACTIVE_KEY]: 'profile-1',
  }, { destination: '/brands' });
  await openBrandWorkbench(page, 'portfolio');
  const matrix = page.getByRole('region', { name: 'Official-domain settings comparison' });
  await expect(matrix.locator('tbody tr')).toContainText('Unknown');
  await expect(matrix.locator('tbody tr')).not.toContainText('Aligned');
  const retained = matrix.locator('[id="retained-posture-observation-stored.example"]');
  await retained.locator(':scope > summary').click();
  await retained.locator('summary').filter({ hasText: /^Capture / }).click();
  await expect(retained).toContainText('Target and collection context were not retained');
  await expect(retained.getByText('ns1.stored.example', { exact: true })).toBeVisible();
  expect(requests).toBe(0);
  await page.goto('/monitor?view=inbox');
  const inbox = page.getByRole('region', { name: 'Review inbox', exact: true });
  await expect(inbox.getByText('at an unknown time', { exact: true })).toBeVisible();
  await inbox.getByText('Advanced filters', { exact: true }).click();
  await inbox.getByRole('combobox', { name: 'Age', exact: true }).selectOption('unknown');
  await expect(inboxReviewControls(page)).toHaveCount(1);
  const item = await openInboxReview(inboxReviewControls(page));
  await item.locator('summary', { hasText: 'Review state:' }).click();
  await expect(item.getByRole('option', { name: 'Resolved', exact: true })).toHaveJSProperty('disabled', true);
  await page.setViewportSize({ width: 320, height: 700 });
  const filter = inbox.getByRole('combobox', { name: 'Age', exact: true });
  await expect(filter).toBeVisible();
  const widths = await inbox.locator('.detail-filters').evaluate((element) => {
    const controls = [...element.querySelectorAll('select')];
    return controls.map((control) => ({ width: control.getBoundingClientRect().width, parentWidth: element.clientWidth, height: control.getBoundingClientRect().height }));
  });
  expect(widths.length).toBeGreaterThan(0);
  for (const control of widths) { expect(control.width).toBeGreaterThan(control.parentWidth * 0.8); expect(control.height).toBeGreaterThanOrEqual(44); }
  for (const width of [320, 390, 1024, 1280, 1920, 2560, 3840]) {
    await page.setViewportSize({ width, height: 800 });
    const form = item.locator('.lifecycle-controls');
    await expect(form).toBeVisible();
    const geometry = await form.evaluate((element) => ({
      width: element.clientWidth, scrollWidth: element.scrollWidth,
      controls: [...element.querySelectorAll('input,select,textarea,button')].map((control) => ({
        width: control.getBoundingClientRect().width, height: control.getBoundingClientRect().height,
      })),
    }));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
    expect(geometry.controls.length).toBe(5);
    for (const control of geometry.controls) {
      expect(control.width).toBeGreaterThanOrEqual(Math.min(200, geometry.width));
      if (width <= 640) expect(control.height).toBeGreaterThanOrEqual(44);
    }
    const cardBounds = requiredValue(await inbox.boundingBox(), 'Review inbox geometry is missing.');
    const itemBounds = requiredValue(await item.boundingBox(), 'Review Item geometry is missing.');
    expect(itemBounds.x + itemBounds.width).toBeLessThanOrEqual(cardBounds.x + cardBounds.width);
    await expectNoHorizontalOverflow(page);
  }
  expect(requests).toBe(0);
});

test('posture disclosures retain native markers and wrap every admitted source record', async ({ page }) => {
  const report = postureFixture('stored.example');
  const records = Array.from({ length: 64 }, (_, index) => `ns-${index}.${'d'.repeat(50)}.example.test`);
  report.checks[0]!.records = records;
  let requests = 0;
  await page.route('**/api/domain-posture?*', (route) => { requests += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(report) }); });
  await migrateLegacyBrowserData(page, { [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]), [ACTIVE_KEY]: 'profile-1' }, { destination: '/brands' });
  await openBrandWorkbench(page, 'posture');
  await page.getByRole('button', { name: 'Review official domains' }).click();
  const check = page.locator('.checks > details');
  await expect(check).toHaveCount(1);
  const summary = check.locator(':scope > summary');
  await summary.focus(); await summary.press('Enter');
  await expect(summary).toBeFocused();
  const source = check.locator('pre');
  await expect(source).toHaveText(records.join('\n'));
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const theme of ['light', 'dark'] as const) {
      await useTheme(page, theme);
      await expect(source).toBeVisible();
      const marker = await summary.evaluate((element) => ({ display: getComputedStyle(element).display, type: getComputedStyle(element).listStyleType }));
      expect(marker.display).toBe('list-item'); expect(marker.type).not.toBe('none');
      expect(await source.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await expectNoHorizontalOverflow(page);
    }
  }
  expect(requests).toBe(1);
});

test('cross-domain posture matrix links exact retained baselines and observations without collection', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date(ISO));
  let postureRequests = 0;
  await page.route('**/api/domain-posture**', (route) => {
    postureRequests += 1;
    return route.abort();
  });
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{
      ...profileFixture(),
      officialDomains: ['stored.example', 'unavailable.example', 'unset.example'],
      desiredPostureBaselines: [{
        domain: 'stored.example',
        nameservers: ['ns1.stored.example'],
        mx: ['10 mail.stored.example'],
        ds: ['12345 13 2 abcdef'],
        renewalReviewAt: '2026-07-12T00:00:00.000Z',
        approvedChangeWindows: [{ startsAt: '2026-07-11T00:00:00.000Z', endsAt: '2026-07-13T00:00:00.000Z', summary: 'Reviewed nameserver migration' }],
        observationHistory: [{
          observedAt: '2026-07-12T00:00:00.000Z',
          context: brandPostureObservationContext(requiredValue(normalizeBrandProfile({ ...profileFixture(), officialDomains: ['stored.example', 'unavailable.example', 'unset.example'] }), 'The profile fixture is invalid.'), 'stored.example'),
          checks: [
            { id: 'nameservers', status: 'pass', records: ['ns1.stored.example'], sourceContext: { version: 1, source: 'dns_ns', observedAt: '2026-07-12T00:00:00.000Z', state: 'complete', omittedRecords: 0 } },
            { id: 'mx', status: 'pass', records: ['20 changed-mail.stored.example'], sourceContext: { version: 1, source: 'dns_mx', observedAt: '2026-07-12T00:00:00.000Z', state: 'complete', omittedRecords: 0 } },
          ],
        }],
        updatedAt: ISO,
      }, {
        domain: 'unavailable.example',
        nameservers: ['ns1.unavailable.example'],
        updatedAt: ISO,
      }],
    }]),
    [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'portfolio');

  const matrix = page.getByRole('region', { name: 'Official-domain settings comparison' });
  await expect(matrix).toContainText('2/3 configured · 1 with retained observations');
  const storedRow = matrix.locator('tbody tr', { hasText: 'stored.example' });
  await expect(storedRow).toContainText('Aligned');
  await expect(storedRow).toContainText('Unsupported');
  await expect(storedRow).toContainText('Review due');
  await expect(storedRow.locator('.state-approved_window')).toContainText('Window · all settings');
  await expect(storedRow.locator('.state-approved_window .window-context')).toBeVisible();
  await expect(storedRow.locator('.state-approved_window')).toContainText('Reviewed nameserver migration');
  await expect(storedRow).not.toContainText('Drift');
  const unavailableRow = matrix.locator('tbody tr', { hasText: 'unavailable.example' });
  await expect(unavailableRow).toContainText('Unavailable');
  const unconfiguredRow = matrix.locator('tbody tr', { hasText: 'unset.example' });
  await expect(unconfiguredRow).toContainText('Not configured');
  await expect(storedRow.getByRole('link', { name: 'Observed' }).first()).toHaveAttribute('href', '#retained-posture-observation-stored.example');

  await storedRow.getByRole('link', { name: 'Expected' }).first().click();
  await expect(page).toHaveURL(/baseline=stored\.example#desired-posture-baseline/u);
  await expect(page.getByLabel('Official domain')).toHaveValue('stored.example');
  await openBrandWorkbench(page, 'portfolio');
  await expect(matrix.locator('[id="retained-posture-observation-stored.example"]')).toContainText('nameservers · pass');
  expect(postureRequests).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(matrix.locator('.mobile-rows')).toBeVisible();
  await expect(matrix.locator('.mobile-rows')).toContainText('Review due');
  await expect(matrix.locator('.mobile-rows .state-approved_window')).toContainText('Window · all settings');
  await expect(matrix.locator('.mobile-rows .state-approved_window .window-context')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  if (captureVisualEvidenceEnabled()) {
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ['light', 'dark'] as const) {
        await useTheme(page, theme);
        await expectNoHorizontalOverflow(page);
        await matrix.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`renewal-comparison-${width}-${theme}.png`) });
      }
    }
  }
});

test('retained certificate events replay reviewed expectations without mobile overflow', async ({ page }) => {
  await page.goto('/brands');
  const profile = {
    ...profileFixture(),
    officialDomains: [...Array.from({ length: 20 }, (_, index) => `d${String(index).padStart(2, '0')}.example`), 'stored.example'],
    desiredPostureBaselines: [{
      domain: 'stored.example',
      tlsIssuer: 'Fixture issuer',
      tlsSanPatterns: ['stored.example'],
      updatedAt: ISO,
    }],
  };
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profile]),
    [ACTIVE_KEY]: 'profile-1',
    'whois-rdap-cases-v1': {
      version: CASE_SCHEMA_VERSION,
      cases: [{
        id: 'case-certificate-event',
        domain: 'stored.example',
        status: 'reviewing',
        disposition: 'unreviewed',
        source: 'import',
        evidencePins: [{
          id: 'pin-certificate-event',
          label: 'External certificate finding',
          value: SHA_A,
          field: 'certificateSha256',
          category: 'certificate',
          source: 'Deployment observation: Fixture feed',
          sourceSchema: { collection: 'external_observations', schema: 'whoisleuth.certificate-observation-rows', version: 1 },
          observedAt: ISO,
          completeness: 'complete',
          certificateObservation: {
            eventId: SHA_B,
            logId: 'fixture-log',
            certificateSha256: SHA_A,
            issuer: 'Fixture issuer',
            notAfter: '2026-12-01T00:00:00.000Z',
            dnsNameCount: 1,
            namesComplete: true,
          },
          limitations: [],
          createdAt: ISO,
        }],
        createdAt: ISO,
        updatedAt: ISO,
      }],
    },
  });
  await openBrandWorkbench(page, 'certificates');

  const replay = page.getByRole('region', { name: 'Certificate event review' });
  await expect(replay).toContainText('1 retained event');
  await replay.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(replay).toContainText('Aligned');
  const certificateSummary = replay.locator('summary').filter({ hasText: /Certificate …/u });
  await expectCentredStatusMarks(certificateSummary);
  await replay.getByText(/Certificate …/u).click();
  await expect(replay).toContainText('The retained event matches the reviewed expectation.');
  await expect(replay.getByRole('link', { name: 'stored.example' })).toHaveAttribute('href', '/cases?case=case-certificate-event&section=evidence');

  await page.setViewportSize({ width: 390, height: 844 });
  await expectCentredStatusMarks(certificateSummary);
  await replay.getByText('Did the new certificate reach each destination?').click();
  await replay.getByRole('button', { name: 'Try a fictional example' }).click();
  await expect(replay.getByRole('heading', { name: 'Mixed rollout' })).toBeVisible();
  await expect(replay).toContainText('east-1 · Previous leaf still served');
  await expect(replay).toContainText('east-3 · Not sampled');
  const local = (input: unknown) => ({name:'sample.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(input))});
  await replay.getByLabel(/^Certificate rollout · JSON/u).setInputFiles(local(exampleRollout));
  const file = replay.getByLabel(/^Saved Lookup ·/u);
  const retained = local(rolloutSample(exampleRollout.intended));
  await file.setInputFiles(retained);
  await expect(replay).toContainText('east-1 · New leaf seen');
  const destination = replay.getByRole('combobox', { name: 'Destination', exact: true });
  await destination.selectOption('east-2');
  await expect(destination).toHaveValue('east-2');
  await file.setInputFiles(retained);
  await expect(replay).toContainText('already assigned');
  await expect(replay).toContainText('east-2 · Not sampled');
  await replay.getByRole('button', {name:/Remove sample/u}).click();
  await expect(replay).toContainText('east-1 · Not sampled');
  await expectNoHorizontalOverflow(page);
});

test('owned-domain baseline feedback reflects the committed browser-local write', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]),
    [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'baselines');
  const baseline = page.locator('#desired-posture-baseline');
  const consumers = baseline.getByRole('complementary', { name: 'Where these expectations are reviewed' });
  await expect(consumers).toContainText('owned-domain posture matrix currently marks DS comparison unsupported');
  await expect(consumers).toContainText('certificate-policy review');
  await expect(consumers).toContainText('SAN patterns are not a posture-matrix column');
  await expect(baseline.getByLabel('TLS SAN patterns', { exact: true })).toHaveAttribute('aria-describedby', 'tls-san-expectation-help');
  await expect(baseline.locator('#tls-san-expectation-help')).toContainText('every pattern must match a name, and every name must match a pattern');
  await expect(baseline.getByText('Each window covers all expected settings', { exact: false })).toBeVisible();
  await expect(consumers).toContainText('DNS change rehearsal');
  await baseline.getByRole('combobox', { name: 'Nameservers expectation', exact: true }).selectOption('expect_records');
  await baseline.getByRole('textbox', { name: 'Nameservers', exact: true }).fill('ns1.stored.example');
  await failNextBrowserLocalManifestWrite(page, 'brand_profiles');
  await baseline.getByRole('button', { name: 'Save expected settings' }).click();
  await expect(baseline.getByRole('status')).toContainText(/storage|quota|write/iu);
  await expect(baseline.getByRole('status')).not.toContainText('Saved expected domain settings');
  let stored = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The Brand Profile fixture is missing.',
  ).value;
  expect(stored.desiredPostureBaselines).toEqual([]);

  await holdBrowserLocalReads(page, 1_200, '#desired-posture-baseline button.primary');
  await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toBeDisabled();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved expected domain settings.');
  await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toBeEnabled();
  await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveValue('ns1.stored.example');
  stored = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The updated Brand Profile fixture is missing.',
  ).value;
  expect(stored.desiredPostureBaselines).toEqual([
    expect.objectContaining({ domain: 'stored.example', nameservers: ['ns1.stored.example'] }),
  ]);
});

test('preserves explicit record expectations, null MX and complete record sets through save and export', async ({ page }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([profileFixture()]),
    [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'baselines');
  const baseline = page.locator('#desired-posture-baseline');
  const nameservers = Array.from({ length: 64 }, (_, index) => `ns${String(index + 1).padStart(2, '0')}.stored.example`);
  for (const name of ['Nameservers', 'DS records', 'Mail exchangers', 'CAA policy']) {
    await expect(baseline.getByRole('combobox', { name: `${name} expectation`, exact: true })).toHaveValue('unconfigured');
    await expect(baseline.getByRole('textbox', { name, exact: true })).toHaveCount(0);
  }
  await baseline.getByRole('combobox', { name: 'Nameservers expectation', exact: true }).selectOption('expect_records');
  await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveAccessibleDescription(/One record per line/u);
  await baseline.getByRole('textbox', { name: 'Nameservers', exact: true }).fill(nameservers.join('\n'));
  await baseline.getByRole('combobox', { name: 'Nameservers expectation', exact: true }).selectOption('observe_only');
  await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveCount(0);
  await baseline.getByRole('combobox', { name: 'Nameservers expectation', exact: true }).selectOption('expect_records');
  await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveValue(nameservers.join('\n'));
  await baseline.getByRole('combobox', { name: 'DS records expectation', exact: true }).selectOption('expect_none');
  await baseline.getByRole('combobox', { name: 'Mail exchangers expectation', exact: true }).selectOption('expect_records');
  await baseline.getByRole('textbox', { name: 'Mail exchangers', exact: true }).fill('0 .');
  await baseline.getByRole('combobox', { name: 'CAA policy expectation', exact: true }).selectOption('observe_only');
  await baseline.getByRole('button', { name: 'Save expected settings' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved expected domain settings.');
  await expect(baseline.getByRole('button', { name: 'Save expected settings' })).toBeFocused();

  const expectedModes = { nameservers: 'expect_records', ds: 'expect_none', mx: 'expect_records', caa: 'observe_only' };
  const stored = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The saved profile is missing.').value;
  expect(stored.desiredPostureBaselines[0]).toEqual(expect.objectContaining({ nameservers, ds: [], mx: ['0 .'], caa: [], recordModes: expectedModes }));
  await page.reload();
  await openBrandWorkbench(page, 'baselines');
  await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveValue(nameservers.join('\n'));
  await expect(baseline.getByRole('combobox', { name: 'DS records expectation', exact: true })).toHaveValue('expect_none');
  await expect(baseline.getByRole('textbox', { name: 'Mail exchangers', exact: true })).toHaveValue('0 .');
  await expect(baseline.getByRole('combobox', { name: 'CAA policy expectation', exact: true })).toHaveValue('observe_only');

  await openBrandWorkbench(page, 'passport');
  const passport = page.getByRole('region', { name: 'Portable domain settings' });
  const downloadPromise = page.waitForEvent('download');
  await passport.getByRole('button', { name: 'Export passport' }).click();
  const file = requiredValue(await (await downloadPromise).path(), 'The exported passport is missing.');
  const exported = JSON.parse(await readFile(file, 'utf8'));
  expect(exported.entries[0]).toEqual(expect.objectContaining({ nameservers, ds: [], mx: ['0 .'], caa: [], recordModes: expectedModes }));
  await passport.getByLabel('Review passport').setInputFiles(file);
  await expect(passport).toContainText('Checked the passport format and digest for 1 entry');
  await expect(passport.getByRole('heading', { name: 'Import preview' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalOverflow(page);
});

test('a stale expected-settings editor preserves its draft and cannot overwrite another tab', async ({ page, context }) => {
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: currentBrandProfileBrowserStore([{
      ...profileFixture(),
      desiredPostureBaselines: [{ domain: 'stored.example', nameservers: ['ns1.stored.example'], updatedAt: ISO }],
    }]),
    [ACTIVE_KEY]: 'profile-1',
  });
  await openBrandWorkbench(page, 'baselines');
  const baseline = page.locator('#desired-posture-baseline');
  await baseline.getByRole('textbox', { name: 'Nameservers', exact: true }).fill('draft.stored.example');
  const other = await context.newPage();
  try {
    await other.goto('/brands');
    await openBrandWorkbench(other, 'baselines');
    const current = other.locator('#desired-posture-baseline');
    await current.getByRole('textbox', { name: 'Nameservers', exact: true }).fill('concurrent.stored.example');
    await current.getByRole('button', { name: 'Save expected settings' }).click();
    await expect(other.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved expected domain settings.');
    await page.bringToFront();
    await baseline.getByRole('button', { name: 'Save expected settings' }).click();
    await expect(baseline.getByRole('status')).toContainText('Brand Profile changed or was deleted');
    await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveValue('draft.stored.example');
    await expect(page.getByRole('button', { name: 'Refresh saved profiles', exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Refresh saved profiles', exact: true }).click();
    await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveValue('draft.stored.example');
    await baseline.getByRole('button', { name: 'Reopen saved settings', exact: true }).click();
    await expect(baseline.getByRole('textbox', { name: 'Nameservers', exact: true })).toHaveValue('concurrent.stored.example');
    const stored = requiredValue((await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0], 'The current profile is missing.').value;
    expect(stored.desiredPostureBaselines[0]?.nameservers).toEqual(['concurrent.stored.example']);
  } finally {
    await other.close();
  }
});

test('Brand Profile v6 change windows migrate to stable v7 identities and round-trip', async ({ page }) => {
  const storedProfile = {
    ...profileFixture(),
    desiredPostureBaselines: [{
      domain: 'stored.example',
      approvedChangeWindows: [{
        startsAt: '2026-09-01T00:00:00.000Z',
        endsAt: '2026-09-01T02:00:00.000Z',
        summary: 'Existing reviewed maintenance',
      }],
      suppressions: [{ field: 'nameservers', expiresAt: null, reason: 'Existing reviewed exception' }],
      updatedAt: ISO,
    }],
  };
  await page.goto('/brands');
  await migrateLegacyBrowserData(page, {
    [PROFILES_KEY]: { version: PUBLIC_BRAND_PROFILE_SCHEMA_VERSION, profiles: [storedProfile] },
    [ACTIVE_KEY]: 'profile-1',
  });
  await convertWorkspace(page);
  await openBrandWorkbench(page, 'baselines');
  const baseline = page.locator('#desired-posture-baseline');
  const existingWindow = baseline.locator('.change-window-row').first();
  await expect(existingWindow.getByLabel('Reviewed summary')).toHaveValue('Existing reviewed maintenance');
  await expect(baseline.locator('.suppression-row').first().getByLabel('Reviewed rationale')).toHaveValue('Existing reviewed exception');
  await expect(baseline.getByText(/No expiry is set/iu)).toBeVisible();

  await baseline.getByRole('button', { name: 'Add change window' }).click();
  const addedWindow = baseline.locator('.change-window-row').nth(1);
  await addedWindow.getByLabel('Start timestamp with timezone').fill('2026-09-02T10:00:00+10:00');
  await addedWindow.getByLabel('End timestamp with timezone').fill('2026-09-02T09:00:00+10:00');
  await addedWindow.getByLabel('Reviewed summary').fill('Second reviewed maintenance');
  await baseline.getByRole('button', { name: 'Save expected settings' }).click();
  await expect(baseline.getByRole('status')).toContainText('must end after it starts');
  await addedWindow.getByLabel('End timestamp with timezone').fill('2026-09-02T12:00:00+10:00');

  await baseline.getByRole('button', { name: 'Add suppression' }).click();
  const addedSuppression = baseline.locator('.suppression-row').nth(1);
  await addedSuppression.getByLabel('Supported field').selectOption('nameservers');
  await addedSuppression.getByLabel('Expiry with timezone').fill('2026-10-01T00:00:00Z');
  await addedSuppression.getByLabel('Reviewed rationale').fill('Second reviewed exception');
  await baseline.getByRole('button', { name: 'Save expected settings' }).click();
  await expect(baseline.getByRole('status')).toContainText('Only one suppression may be retained for nameservers');
  await addedSuppression.getByLabel('Supported field').selectOption('caa');
  await baseline.getByRole('button', { name: 'Save expected settings' }).click();
  await expect(page.getByRole('status', { name: 'Brand Profile action status' })).toContainText('Saved expected domain settings.');

  const stored = requiredValue(
    (await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).records[0],
    'The structured Brand Profile fixture is missing.',
  ).value;
  expect(stored.desiredPostureBaselines[0]?.approvedChangeWindows).toEqual([
    expect.objectContaining({
      id: expect.stringMatching(/^cw-[0-9a-f]{32}$/u),
      startsAt: '2026-09-01T00:00:00.000Z',
      endsAt: '2026-09-01T02:00:00.000Z',
      summary: 'Existing reviewed maintenance',
    }),
    expect.objectContaining({
      id: expect.stringMatching(/^cw-/u),
      startsAt: '2026-09-02T00:00:00.000Z',
      endsAt: '2026-09-02T02:00:00.000Z',
      summary: 'Second reviewed maintenance',
    }),
  ]);
  expect(stored.desiredPostureBaselines[0]?.suppressions).toEqual([
    { field: 'nameservers', expiresAt: null, reason: 'Existing reviewed exception' },
    { field: 'caa', expiresAt: '2026-10-01T00:00:00.000Z', reason: 'Second reviewed exception' },
  ]);

  await baseline.getByRole('button', { name: 'Remove change window 1' }).click();
  await expect(baseline.locator('.change-window-row').first().getByLabel('Reviewed summary')).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});
