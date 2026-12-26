import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { savedWatchlist } from './console-navigation';
import { expect, test, isLookupEndpointUrl } from './fixtures';
import { currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection, useTheme } from './helpers';
import { appendWatchlistScan, normalizeWatchlistEntry, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';
import { dnsChangePlan, INTENDED_MX, NEW_NS, OLD_NS } from '../test/dns-change-verification-fixture.mts';

const PROFILE_ID = 'planned-profile', DOMAIN = 'service.example', NOW = '2026-08-23T00:00:00.000Z';
const BEFORE = '2026-08-19T00:00:00.000Z', DURING = '2026-08-21T01:00:00.000Z';
const SUMMARY = 'Move the public DNS zone to the replacement hosting service, then retire the earlier nameservers after both teams confirm that mail still arrives';
const profile = (windows = true) => ({
  id: PROFILE_ID, name: 'Planned change profile', officialDomains: [DOMAIN, 'other.example'], productNames: [], tlds: ['example'], approvedPartnerDomains: [],
  allowlistedDomains: [], allowlistedRegistrars: [], dkimSelectors: [], retiredDkimSelectors: [], mailProtectionProfile: 'standard', protectionAttestations: [],
  desiredPostureBaselines: windows ? [{ domain: DOMAIN, lifecycle: 'change_planned', updatedAt: BEFORE,
    approvedChangeWindows: [{ id: 'move', startsAt: '2026-08-21T00:00:00.000Z', endsAt: '2026-08-21T04:00:00.000Z', summary: SUMMARY }] }] : [],
  trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '', pageBaseline: null, createdAt: BEFORE, updatedAt: BEFORE,
});
const row = (observedAt: string, more: Record<string, unknown> = {}) => ({ domain: DOMAIN, scanDepth: 'deep', observedAt, availability: 'registered', registrationSource: 'rdap',
  registrarName: 'Example Registrar', nameservers: [OLD_NS], hasMx: true, mutationTypes: [], ...more });
const list = () => [row(BEFORE), row(DURING, { nameservers: [NEW_NS], hasMx: false })]
  .reduce<WatchlistEntry | null>((entry, value) => normalizeWatchlistEntry(appendWatchlistScan(entry, [value], { checkedAt: value.observedAt, mode: 'deep' }).entry), null)!;
const file = (domain = DOMAIN) => ({ name: 'rehearsal.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(dnsChangePlan(domain, { proposedMx: INTENDED_MX }))) });

async function seed(page: Page, destination: string, windows = true) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, {
    'whois-rdap-brand-profiles-v1': currentBrandProfileBrowserStore([profile(windows)]), 'whois-rdap-active-brand-profile-v1': PROFILE_ID,
    'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { watchlists: { Owned: list() } }),
  }, { clearStorage: true, destination });
}

test('an ended change window is compared with saved changes, and nothing is approved or reviewed', async ({ page }) => {
  let collections = 0;
  await page.route(url => isLookupEndpointUrl(url.href), route => { collections++; return route.abort(); });
  await seed(page, '/brands?view=overview');
  await page.getByRole('link', { name: 'Compare it with saved changes', exact: true }).click();
  const tool = page.getByRole('region', { name: 'Compare a planned change', exact: true });
  await expect(tool.getByLabel('Approved change window')).toHaveValue(`${DOMAIN}:move`);
  const compare = tool.getByRole('button', { name: 'Compare with saved changes', exact: true }), input = tool.getByLabel(`DNS change rehearsal for ${DOMAIN}`);
  await expect(compare).toBeDisabled();
  await input.setInputFiles(file('other.example'));
  await expect(tool.getByRole('alert')).toContainText('covers other.example');
  await expect(compare).toBeDisabled();
  await input.setInputFiles(file());
  const before = await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 });
  await compare.click();

  const result = tool.getByRole('region', { name: `${DOMAIN} beside its plan`, exact: true });
  await expect(result.getByRole('heading', { level: 3 })).toBeFocused();
  const matches = result.getByRole('region', { name: 'Equals the plan', exact: true }), other = result.getByRole('region', { name: 'Changed outside the plan', exact: true });
  await expect(matches.getByRole('listitem')).toHaveCount(1);
  await expect(matches).toContainText(NEW_NS);
  await expect(matches).toContainText('During the window');
  // Losing mail during a nameserver move stays in view, and both changes still wait for a review.
  await expect(other.getByRole('listitem')).toHaveCount(1);
  await expect(other).toContainText('MX');
  await expect(result.getByRole('region', { name: 'Could not be compared', exact: true })).toContainText('Exact MX records');
  await expect(result.getByRole('region', { name: 'Differs from the plan', exact: true }).getByRole('listitem')).toHaveCount(0);
  await expect(result.getByRole('button')).toHaveCount(0);
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    await expect(tool.getByText(SUMMARY, { exact: true })).toBeVisible();
    expect((await new AxeBuilder({ page }).include('.planned').analyze()).violations).toEqual([]);
  }
  expect(await readBrowserLocalCollection(page, 'watchlists', { minimumRecords: 1 })).toEqual(before);
  expect(collections).toBe(0);
  await other.getByRole('link', { name: 'Review in Owned', exact: true }).click();
  await expect(savedWatchlist(page, 'Owned')).toContainText('1 to review');
  await expect(page.getByRole('region', { name: 'Changes awaiting review', exact: true }).locator('.waiting-row')).toHaveCount(1);
});

test('another file or window discards an earlier comparison, and a profile without a window says where to add one', async ({ page }) => {
  await seed(page, '/brands?workbench=planned');
  const tool = page.getByRole('region', { name: 'Compare a planned change', exact: true }), input = tool.getByLabel(`DNS change rehearsal for ${DOMAIN}`);
  await input.setInputFiles(file());
  await tool.getByRole('button', { name: 'Compare with saved changes', exact: true }).click();
  await expect(tool.getByRole('region', { name: `${DOMAIN} beside its plan`, exact: true })).toBeVisible();
  await input.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(tool.getByRole('alert')).toContainText('rehearsal');
  await expect(tool.getByRole('region', { name: `${DOMAIN} beside its plan`, exact: true })).toHaveCount(0);

  await seed(page, '/brands?workbench=planned', false);
  await expect(tool).toContainText('no approved change window');
  await expect(tool.getByRole('link')).toHaveAttribute('href', '/brands?workbench=baselines');
});
