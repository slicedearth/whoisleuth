import AxeBuilder from '@axe-core/playwright';
import { expect, test, isLookupEndpointUrl } from './fixtures';
import { currentBrandProfileBrowserStore, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { dnsChangeGaps, dnsChangePlan, dnsChangeRecheck, NEW_NS, RECHECK_AT } from '../test/dns-change-verification-fixture.mts';

const PROFILE_ID = 'migration-profile', NOW = '2026-08-22T00:00:00.000Z';
const ALPHA = 'alpha.example', BETA = 'beta.example', GAMMA = 'gamma.example';
const NEW_KEY = 'b'.repeat(64), OLD_KEY = 'c'.repeat(64), WRONG_KEY = 'e'.repeat(64);
const rotation = { certificateKeyChange: 'rotate' as const, proposedTlsSpkiSha256: NEW_KEY, currentTlsSpkiSha256: OLD_KEY, certificateReplacementReady: true };

function profile() {
  return { id: PROFILE_ID, name: 'Migration fixture profile', officialDomains: [ALPHA, BETA, GAMMA], productNames: [], tlds: ['example'], approvedPartnerDomains: [],
    allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [], retiredDkimSelectors: [], mailProtectionProfile: 'standard', protectionAttestations: [],
    desiredPostureBaselines: [], trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '', pageBaseline: null, createdAt: NOW, updatedAt: NOW };
}

function savedLookup(domain: string, later: ReturnType<typeof dnsChangeRecheck>, publicKey?: string) {
  // The saved Lookup carries the exact host's TLS public-key digest, distinct from the leaf fingerprint.
  const tls = publicKey ? { tls: { status: 'success', observedAt: RECHECK_AT, certificate: { fingerprintSha256: 'd'.repeat(64), publicKey: { fingerprintSha256: publicKey } } } } : {};
  return serializeCliLookupDocument(buildCliLookupDocument(domain, { type: 'domain', inputHostname: domain, registrableDomain: domain, isSubdomain: false, value: domain },
    { diagnostics: later.diagnostics, rdap: later.rdap, availability: { domain, observationHostname: domain, dns: later.dns, ...tls, applicable: true, state: 'registered', confidence: 'high' } },
    RECHECK_AT, 'deep'));
}

test('a two-domain cutover review names the unverified dependency that prevents progress, offline and read-only', async ({ page }) => {
  const alphaLater = dnsChangeRecheck(ALPHA);
  alphaLater.dns.records.ns = [NEW_NS];
  const gaps = dnsChangeGaps(BETA);
  // Registry and recursive answers match; only the unsampled intended nameserver remains unverified.
  gaps.later.dns.records.ns = [NEW_NS, gaps.unsampled];
  const gammaLater = dnsChangeRecheck(GAMMA);
  gammaLater.dns.records.ns = [NEW_NS];
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  // Hold one named file's read until the test releases it, so a newer choice for the same slot finishes first.
  await page.addInitScript(() => {
    const original = Blob.prototype.text;
    const state = globalThis as unknown as { releaseSlowPlan?: () => void; slowPlanSettled?: boolean };
    const held = new Promise<void>(resolve => { state.releaseSlowPlan = resolve; });
    Blob.prototype.text = function text(this: Blob) {
      if ((this as File).name !== 'slow-plan.json') return original.call(this);
      return held.then(() => original.call(this)).finally(() => { queueMicrotask(() => { state.slowPlanSettled = true; }); });
    };
  });
  await page.clock.setFixedTime(NOW);
  await migrateLegacyBrowserData(page, { 'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile()]), 'whois-rdap-active-brand-profile-v1': PROFILE_ID },
    { destination: '/brands?workbench=migration' });
  const before = await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 });
  const review = page.getByRole('region', { name: 'Plan a multi-domain DNS migration' });
  await expect(review).toBeVisible();
  for (const domain of [ALPHA, BETA, GAMMA]) await review.getByRole('checkbox', { name: new RegExp(domain.replace('.', '\\.'), 'u') }).check();
  const alphaSlot = review.getByLabel(`DNS change rehearsal for ${ALPHA}`);
  // A slow earlier read for the wrong domain must not replace the newer choice for the same slot.
  await alphaSlot.setInputFiles({ name: 'slow-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(dnsChangePlan(GAMMA))) });
  await alphaSlot.setInputFiles({ name: 'alpha-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(dnsChangePlan(ALPHA, rotation))) });
  await review.getByLabel(`DNS change rehearsal for ${BETA}`).setInputFiles({ name: 'beta-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(gaps.plan)) });
  await review.getByLabel(`DNS change rehearsal for ${GAMMA}`).setInputFiles({ name: 'gamma-plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(dnsChangePlan(GAMMA, rotation))) });
  await expect(review.getByText(/Rehearsal generated/u)).toHaveCount(3);
  await page.evaluate(() => (globalThis as unknown as { releaseSlowPlan: () => void }).releaseSlowPlan());
  await page.waitForFunction(() => (globalThis as unknown as { slowPlanSettled?: boolean }).slowPlanSettled === true);
  await expect(review.getByRole('alert')).toHaveCount(0);
  await expect(review.getByText(/Rehearsal generated/u)).toHaveCount(3);
  await review.getByLabel(/Saved Lookups measured after the change/u).setInputFiles([
    { name: 'alpha-later.json', mimeType: 'application/json', buffer: Buffer.from(savedLookup(ALPHA, alphaLater, NEW_KEY)) },
    { name: 'beta-later.json', mimeType: 'application/json', buffer: Buffer.from(savedLookup(BETA, gaps.later as ReturnType<typeof dnsChangeRecheck>)) },
    { name: 'gamma-later.json', mimeType: 'application/json', buffer: Buffer.from(savedLookup(GAMMA, gammaLater, WRONG_KEY)) },
  ]);
  await expect(review.getByRole('status')).toContainText('3 domain');
  await review.getByRole('button', { name: 'Review migration readiness' }).click();
  const result = review.getByRole('region', { name: 'Migration review' });
  await expect(result.getByRole('heading', { level: 3 })).toBeFocused();
  await expect(result.getByRole('heading', { level: 3 })).toContainText(BETA);
  const beta = result.getByRole('article', { name: `Migration subject ${BETA}` });
  await expect(beta).toContainText('Prevents progress');
  await expect(beta).toContainText('not verified by the supplied observations');
  await expect(beta.getByRole('region', { name: `Intended state checks for ${BETA}` })).toContainText(gaps.unsampled);
  const alpha = result.getByRole('article', { name: `Migration subject ${ALPHA}` });
  await expect(alpha).toContainText('No prerequisite blocks');
  await expect(alpha.getByRole('region', { name: `Intended state checks for ${ALPHA}` })).toContainText(/certificate · TLS public key · Selected Lookup 1 · SPKI SHA-256: Matches plan/u);
  const gamma = result.getByRole('article', { name: `Migration subject ${GAMMA}` });
  await expect(gamma.getByRole('region', { name: `Intended state checks for ${GAMMA}` })).toContainText(/certificate · TLS public key · Selected Lookup 3 · SPKI SHA-256: Differs from plan/u);
  await expect(gamma).toContainText('differs from the intended state');
  await expect(alpha.getByRole('region', { name: `Rollback checks for ${ALPHA}` })).toContainText('No rollback claimed');
  const claim = review.getByLabel(/Claimed rollback time/u).first();
  await claim.fill('2026-08-19T00:00:00Z');
  await review.getByRole('button', { name: 'Review migration readiness' }).click();
  await expect(review.getByRole('alert')).toContainText('after its rehearsal');
  await expect(result).toHaveCount(0);
  await claim.fill('2026-08-20T12:00:00Z');
  await review.getByRole('button', { name: 'Review migration readiness' }).click();
  await expect(alpha.getByRole('region', { name: `Rollback checks for ${ALPHA}` })).toContainText('previous DS');
  for (const [width, theme] of [[390, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 }); await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('section.migration').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
  }
  expect(await readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: 1 })).toEqual(before);
  expect(collections).toBe(0);
});

test('an apex address change needs its own answers and planned hosts cannot be skipped', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile()]),
    'whois-rdap-active-brand-profile-v1': PROFILE_ID,
  }, { destination: '/brands?workbench=migration' });
  const review = page.getByRole('region', { name: 'Plan a multi-domain DNS migration' });
  await review.getByRole('checkbox', { name: /^alpha\.example/u }).check();
  const plan = review.getByLabel(`DNS change rehearsal for ${ALPHA}`);
  const picker = review.getByLabel(/Saved Lookups measured after the change/u);
  const run = review.getByRole('button', { name: 'Review migration readiness' });
  const result = review.getByRole('region', { name: 'Migration review' });
  const intended = result.getByRole('region', { name: `Intended state checks for ${ALPHA}` });
  const target = '93.184.216.35';
  const selectPlan = async (extra = '') => {
    const payload = dnsChangePlan(ALPHA, { proposedCriticalAddresses: `${ALPHA} ${target}${extra}` });
    await plan.setInputFiles({ name: 'apex.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
    await expect(review.getByText(/Rehearsal generated/u)).toBeVisible();
  };
  await selectPlan();
  for (const [address, label] of [['93.184.216.34', 'Differs from plan'], [null, 'Not verified'], [target, 'Matches plan']] as const) {
    const later = dnsChangeRecheck(ALPHA);
    later.dns.records.ns = [NEW_NS];
    if (address) {
      Object.assign(later.dns.records, { a: [address], aaaa: [] });
      Object.assign(later.dns.diagnostics, {
        a: { status: 'success', detail: 'records', truncated: false, discarded: 0 },
        aaaa: { status: 'not_found', detail: 'no_data', truncated: false, discarded: 0 },
      });
    }
    await picker.setInputFiles({ name: 'apex-lookup.json', mimeType: 'application/json', buffer: Buffer.from(savedLookup(ALPHA, later)) });
    await expect(review.getByRole('status')).toContainText('1 domain');
    await run.click();
    await expect(intended).toContainText(`A and AAAA: ${label}`);
    await expect(result).toContainText(address === target ? '0 blocked' : '1 blocked');
  }
  await selectPlan(`\nwww.${ALPHA} ${target}`);
  await page.clock.setFixedTime('2026-08-22T00:00:30.000Z');
  await review.getByLabel(/Claimed rollback time/u).fill('2026-08-22T00:00:25Z');
  await run.click();
  await expect(result).toContainText('1 blocked');
  await expect(result).toContainText(`Planned addresses not checked: www.${ALPHA}`);
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
    await expect(result).toBeVisible();
  }
});

test('rollback keeps the two delegation sources separate and labels an empty address baseline', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile()]),
    'whois-rdap-active-brand-profile-v1': PROFILE_ID,
  }, { destination: '/brands?workbench=migration' });
  const review = page.getByRole('region', { name: 'Plan a multi-domain DNS migration' });
  await review.getByRole('checkbox', { name: /^alpha\.example/u }).check();
  const later = dnsChangeRecheck(ALPHA);
  later.dns.records.ns = [NEW_NS];
  const noData = { status: 'not_found', detail: 'no_data', truncated: false, discarded: 0 };
  Object.assign(later.dns.records, { a: [], aaaa: [] });
  Object.assign(later.dns.diagnostics, { a: noData, aaaa: noData });
  await review.getByLabel(/Saved Lookups measured after the change/u).setInputFiles({
    name: 'later.json', mimeType: 'application/json', buffer: Buffer.from(savedLookup(ALPHA, later)),
  });
  await expect(review.getByRole('status')).toContainText('1 domain');
  const result = review.getByRole('region', { name: 'Migration review' });
  const rollback = result.getByRole('region', { name: `Rollback checks for ${ALPHA}` });
  for (const complete of [true, false]) {
    const file = dnsChangePlan(ALPHA, {
      currentNameservers: [NEW_NS, 'ns-other.example'], registryNameservers: [NEW_NS],
      proposedCriticalAddresses: `${ALPHA} 93.184.216.34`,
    });
    const observed = { ...file.observed, criticalAddresses: [
      { hostname: ALPHA, addresses: [], aComplete: complete, aaaaComplete: complete },
    ] };
    await review.getByLabel(`DNS change rehearsal for ${ALPHA}`).setInputFiles({
      name: 'before.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...file, observed })),
    });
    await expect(review.getByText(/Rehearsal generated/u)).toBeVisible();
    await review.getByLabel(/Claimed rollback time/u).fill('2026-08-20T12:00:00Z');
    await review.getByRole('button', { name: 'Review migration readiness' }).click();
    await expect(result).toContainText(complete ? 'A and AAAA returned no data' : 'previous answers unverified');
    await expect(rollback).toContainText(complete ? 'A and AAAA: Matches previous state' : 'A and AAAA: Not verified');
    await expect(rollback).toContainText('Registry RDAP publication · NS: Matches previous state');
    await expect(rollback).toContainText('Recursive resolver · NS: Differs from previous state');
    await expect(rollback).toContainText('did not establish a common previous nameserver set');
  }
});

test('a service keeps its selected parent when two official domains overlap', async ({ page }) => {
  const parent = 'sub.alpha.example', host = 'www.sub.alpha.example';
  const selected = { ...profile(), officialDomains: [ALPHA, parent] };
  await migrateLegacyBrowserData(page, { 'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([selected]), 'whois-rdap-active-brand-profile-v1': PROFILE_ID },
    { destination: '/brands?workbench=migration' });
  const review = page.getByRole('region', { name: 'Plan a multi-domain DNS migration' });
  const outer = review.getByRole('checkbox', { name: /^alpha\.example/u });
  const inner = review.getByRole('checkbox', { name: /^sub\.alpha\.example/u });
  await outer.check();
  await inner.check();
  const select = review.getByRole('combobox', { name: 'Parent domain' });
  await select.selectOption(parent);
  await review.getByLabel('Exact service hostname').fill(host);
  await review.getByRole('button', { name: 'Add service hostname' }).click();
  const remove = review.getByRole('button', { name: `Remove service hostname ${host}` });
  await expect(remove).toBeVisible();
  const run = review.getByRole('button', { name: 'Review migration readiness' });
  await run.click();
  const service = review.getByRole('article', { name: `Migration subject ${host}` });
  await expect(service.getByRole('heading', { level: 4 })).toContainText(`Service hostname under ${parent}`);
  await outer.uncheck();
  await run.click();
  await expect(service).toBeVisible();
  for (const [width, theme] of [[320, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await useTheme(page, theme);
    await expectNoHorizontalOverflow(page);
  }
  await outer.check();
  await inner.uncheck();
  await expect(select).toHaveValue(ALPHA);
  await expect(remove).toHaveCount(0);
});

test('migration review uses every admitted Lookup and refuses an oversized selection as a whole', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await migrateLegacyBrowserData(page, { 'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile()]), 'whois-rdap-active-brand-profile-v1': PROFILE_ID },
    { destination: '/brands?workbench=migration' });
  const review = page.getByRole('region', { name: 'Plan a multi-domain DNS migration' });
  await review.getByRole('checkbox', { name: /^alpha\.example/u }).check();
  await review.getByLabel(`DNS change rehearsal for ${ALPHA}`).setInputFiles({
    name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(dnsChangePlan(ALPHA))),
  });
  await expect(review.getByText(/Rehearsal generated/u)).toBeVisible();
  const files = Array.from({ length: 25 }, (_, index) => {
    const later = dnsChangeRecheck(ALPHA);
    if (index !== 6) later.dns.records.ns = [NEW_NS];
    return { name: `lookup-${index}.json`, mimeType: 'application/json', buffer: Buffer.from(savedLookup(ALPHA, later)) };
  });
  const picker = review.getByLabel(/Saved Lookups measured after the change/u);
  const run = review.getByRole('button', { name: 'Review migration readiness' });
  const result = review.getByRole('region', { name: 'Migration review' });
  await picker.setInputFiles(files.slice(0, 7));
  await expect(review.getByRole('status')).toContainText('7 domain');
  await run.click();
  await expect(result).toContainText('7 DNS observations');
  await expect(result).toContainText('measured at the same time disagree');
  await picker.setInputFiles(files);
  await expect(review.getByRole('alert')).toContainText('No files were read');
  await expect(result).toHaveCount(0);
  await run.click();
  await expect(result).toContainText('0 DNS observations');
  await expect(result.getByRole('heading', { level: 3 })).toContainText('Blocked');
});
