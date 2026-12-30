import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { inboxReviewControls, openInboxReview, openWatchlist, savedWatchlist } from './console-navigation';
import { expect, test } from './fixtures';
import { currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, useTheme } from './helpers';
import { appendWatchlistScan, normalizeWatchlistEntry, type WatchlistEntry } from '../packages/workspace/watchlist-history.mts';

const at = (hour: number) => new Date(Date.UTC(2026, 8, 1) + hour * 3_600_000).toISOString();
const SHOPS = Array.from({ length: 6 }, (_, index) => `shop${index}.example`);
const OUTLIER = 'shop4.example', MISSING = 'shop5.example', COMMON = 4;
const row = (domain: string, hour: number, more: Record<string, unknown> = {}) => ({
  domain, scanDepth: 'deep', observedAt: at(hour), availability: 'registered', registrationSource: 'rdap', registrarName: 'Example Registrar',
  nameservers: ['ns1.old.example'], hasMx: false, mutationTypes: [], ...more,
});
/** Four domains move to the same nameservers, one moves elsewhere, and one has no comparable nameservers. */
const moved = (domain: string, hour: number) => row(domain, hour, domain === OUTLIER ? { nameservers: ['ns1.elsewhere.example'] }
  : domain === MISSING ? { nameservers: undefined } : { nameservers: ['ns1.shared.example'] });
const append = (entry: WatchlistEntry | null, rows: object[], hour: number) =>
  normalizeWatchlistEntry(appendWatchlistScan(entry, rows, { checkedAt: at(hour), mode: 'deep' }).entry);
const storefronts = () => append(append(null, SHOPS.map(domain => row(domain, 0)), 0), SHOPS.map(domain => moved(domain, 1)), 1);

async function seed(page: Page, destination: string) {
  await page.clock.setFixedTime(at(5));
  await page.goto('/monitor');
  await migrateLegacyBrowserData(page, { 'whois-rdap-watchlist-v1': currentBrowserLocalDocument('watchlists', { watchlists: { Storefronts: storefronts() } }) }, { clearStorage: true, destination });
}
const waiting = (page: Page) => page.getByRole('region', { name: 'Changes awaiting review', exact: true });

test('one row opens every domain that shares a change, marks the outlier, and each domain is still decided alone', async ({ page }) => {
  await seed(page, '/monitor?view=watchlists');
  await openWatchlist(page, 'Storefronts', 'Review changes');
  const panel = waiting(page), shared = panel.getByRole('region', { name: 'Shared changes', exact: true });
  await expect(shared.getByRole('listitem')).toHaveCount(1);
  await expect(shared.getByRole('listitem')).toContainText('1 differs');
  await expect(shared.getByRole('listitem')).toContainText('1 not compared');
  await shared.getByRole('button', { name: /^Compare [\d,]+ domains:/u }).click();

  const comparison = panel.locator('.comparison');
  await expect(comparison.getByRole('heading', { level: 4 })).toBeFocused();
  await expect(comparison).toContainText('ns1.shared.example');
  await expect(comparison).toContainText(MISSING);
  const rows = panel.locator('.waiting-row');
  await expect(rows).toHaveCount(COMMON + 1);
  await expect(rows.first().getByRole('heading', { level: 4 }), 'the domain that differs is read first').toHaveText(OUTLIER);
  await expect(rows.first()).toContainText('Differs from the common values');
  // No control decides for the whole group.
  await expect(comparison.getByRole('button')).toHaveText(['Show all waiting changes']);
  for (const theme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
    await useTheme(page, theme);
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).include('.outstanding').analyze()).violations).toEqual([]);
  }

  await rows.filter({ hasText: SHOPS[0]! }).getByRole('button', { name: /^Mark .*reviewed/u }).click();
  await expect(rows).toHaveCount(COMMON);
  await expect(rows.filter({ hasText: SHOPS[0]! })).toHaveCount(0);
  await expect(comparison, 'the evidence did not change, so the comparison stays open').toBeVisible();
  await comparison.getByRole('button', { name: 'Show all waiting changes' }).click();
  await expect(shared.getByRole('heading', { level: 4 })).toBeFocused();
  await expect(savedWatchlist(page, 'Storefronts')).toContainText(`${COMMON} to review`);
});

test('the inbox opens the same comparison, and evidence that changes under it closes it without a decision', async ({ page }) => {
  await seed(page, '/monitor?view=inbox');
  const other = await openInboxReview(inboxReviewControls(page, `${OUTLIER}: Nameservers changed`));
  await expect(other.getByRole('link', { name: /^Same change on/u })).toHaveCount(0);
  const item = await openInboxReview(inboxReviewControls(page, `${SHOPS[1]}: Nameservers changed`));
  await item.getByRole('link', { name: `Same change on ${COMMON - 1} other domains`, exact: true }).click();
  const comparison = waiting(page).locator('.comparison');
  await expect(comparison.getByRole('heading', { level: 4 })).toBeFocused();
  await expect(page).toHaveURL(/watchlist=Storefronts&shared=[0-9a-f]{24}/u);

  // A later check, saved from another device, moves one of these domains again.
  const later = append(storefronts(), SHOPS.map(domain => domain === SHOPS[1] ? row(domain, 2, { nameservers: ['ns1.third.example'] }) : moved(domain, 2)), 2);
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'copy.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(currentBrowserLocalDocument('watchlists', { watchlists: { Storefronts: later } }))) });
  await expect(waiting(page).getByRole('alert')).toContainText('No decision was made');
  await expect(comparison).toHaveCount(0);
  await expect(savedWatchlist(page, 'Storefronts')).toContainText(`${COMMON + 1} to review`);
  await waiting(page).getByRole('button', { name: /^Compare [\d,]+ domains:/u }).click();
  await expect(comparison, 'the shared check stays as recorded, and the later change is named').toContainText(`${COMMON} domains`);
  await expect(comparison).toContainText('1 changed again since');
});
