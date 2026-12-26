import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import type { BrowserReadinessTarget } from './performance-sampling';

// An editable loading shell is not usable navigation. The list and its first
// destination must have reached the same rendered frame as the active input.
export const COMMAND_NAVIGATION_READINESS: readonly BrowserReadinessTarget[] = [
  { selector: '[role="dialog"][aria-labelledby="command-palette-title"]' },
  { selector: '#command-search[aria-expanded="true"]', requireEnabled: true },
  { selector: '#command-results [role="option"]', requireEnabled: true },
];

type ConsoleView = 'cases' | 'inbox' | 'campaigns' | 'relationships' | 'timeline' | 'certificates' | 'watchlists' | 'rules';
/** Workspace identity is semantic, independent of Console shell nesting. */
export function consoleWorkspaceIdentity(page: Page) {
  return page.getByRole('note', { name: 'Active workspace', exact: true }).locator('strong');
}

export async function openTabFavourites(page: Page) {
  const sidebar = page.locator('#console-navigation');
  const disclosure = sidebar.locator('details').filter({ has: page.locator('summary', { hasText: /^Favourites in this tab$/u }) });
  if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click();
  const favourites = sidebar.getByRole('region', { name: 'Favourites in this tab', exact: true });
  await expect(favourites.getByRole('button', { name: 'Add destination favourite', exact: true })).toBeEnabled();
  return favourites;
}

const monitoringViews = new Set<ConsoleView>(['timeline', 'certificates', 'watchlists', 'rules']);
const viewLabels = { inbox: 'Inbox', campaigns: 'Campaigns', relationships: 'Relationships', timeline: 'Timeline', certificates: 'Certificates', watchlists: 'Watchlists', rules: 'Custom rules' } as const;

/** Exercise the visible navigation without making each domain test own its layout. */
export async function openConsoleView(page: Page, view: ConsoleView) {
  const url = new URL(page.url());
  if (view === 'cases' && url.pathname === '/cases') {
    await expect(page.getByRole('region', { name: 'Cases', exact: true })).toBeVisible();
    return;
  }
  const current = (url.searchParams.get('view') ?? 'inbox') as ConsoleView;
  const needsDestination = view === 'cases' || url.pathname !== '/monitor'
    || monitoringViews.has(current) !== monitoringViews.has(view);
  if (needsDestination) {
    const toggle = page.getByRole('button', { name: /^(?:Toggle|Close) navigation$/u, includeHidden: true });
    await expect(toggle).toBeAttached();
    if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    await page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', {
      name: view === 'cases' ? 'Cases' : monitoringViews.has(view) ? 'Monitoring' : 'Review inbox', exact: true,
    }).click();
  }
  if (view === 'cases') {
    await expect(page.getByRole('heading', { name: 'Cases', exact: true })).toBeVisible();
    return;
  }
  const tab = page.getByRole('tablist', { name: 'Monitor views', exact: true }).getByRole('tab', { name: new RegExp(`^${viewLabels[view]}\\b`) });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

export async function openCaseSection(page: Page, section: 'Summary' | 'Evidence' | 'Assessment' | 'Response' | 'History') {
  const navigation = page.getByRole('navigation', { name: 'Case sections', exact: true });
  const selector = navigation.getByRole('combobox', { name: 'Case section', exact: true, includeHidden: true });
  await expect(selector).toBeAttached();
  if (await selector.isVisible()) {
    await selector.selectOption({ label: section });
    await expect(selector.locator('option:checked')).toHaveText(section);
    return;
  }
  const link = navigation.getByRole('link', { name: section, exact: true });
  await expect(link).toBeVisible();
  if (await link.getAttribute('aria-current') !== 'page') await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
}

export async function openCaseMetadata(page: Page) {
  await openCaseSection(page, 'Summary');
  const details = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Edit status, tags and Brand associations' }) });
  const summary = page.getByText('Edit status, tags and Brand associations', { exact: true });
  await expect(summary).toBeVisible();
  if (await details.getAttribute('open') === null) await summary.click();
  return details;
}

export async function openCaseClassification(page: Page) {
  await openCaseSection(page, 'Summary');
  const details = page.locator('.summary-editor');
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  await expect(details.locator('.workflow-details')).toBeVisible();
}

export async function openCasePacket(page: Page) {
  await openCaseSection(page, 'Response');
  const details = page.locator('details[id^="case-response-preflight-"]');
  await expect(details).toBeVisible();
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  return details;
}

/** Queue identity is available before its detail is inspected, including in mobile single-pane mode. */
export function inboxReviewControls(page: Page, title?: string) {
  return page.getByRole('region', { name: 'Review items', exact: true }).getByRole('button', {
    name: title ? `Inspect review: ${title}` : /^Inspect review:/u,
    exact: Boolean(title), includeHidden: true,
  });
}

/** Activate the real queue control before resolving the visible detail it owns. */
export async function openInboxReview(inspect: Locator) {
  const workbench = inspect.page().getByRole('region', { name: 'Review items', exact: true });
  await expect(inspect).toBeAttached();
  if (!(await inspect.isVisible())) await workbench.getByRole('button', { name: 'Back to queue', exact: true }).click();
  await expect(inspect).toBeVisible();
  const id = await inspect.getAttribute('aria-controls');
  expect(id).toBeTruthy();
  await inspect.click();
  const item = workbench.locator(`[id=${JSON.stringify(id)}]`);
  await expect(item).toBeVisible();
  return item;
}

/** The card of one saved list on the Watchlists page. */
export function savedWatchlist(page: Page, name: string) {
  return page.getByRole('list', { name: 'Saved watchlists', exact: true }).getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
}

/** Open a saved list at the changes that wait in it, or at its history. */
export async function openWatchlist(page: Page, name: string, part: 'Review changes' | 'History' = 'History') {
  await savedWatchlist(page, name).getByRole('button', { name: part, exact: true }).click();
}

/** Files, storage and deletion are kept apart from the lists themselves. */
export async function manageWatchlists(page: Page) {
  const toggle = page.getByRole('button', { name: 'Manage lists', exact: true });
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const management = page.getByRole('region', { name: 'Manage lists', exact: true });
  await expect(management).toBeVisible();
  return management;
}

/** Choose one list in the management view and press its delete button. The caller answers the confirmation. */
export async function deleteWatchlist(page: Page, name: string) {
  const management = await manageWatchlists(page);
  await management.getByRole('combobox', { name: 'List to delete', exact: true }).selectOption(name);
  await management.getByRole('button', { name: 'Delete list', exact: true }).click();
}
