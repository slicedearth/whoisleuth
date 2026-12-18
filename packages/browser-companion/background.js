// @ts-check
// Service worker: records one explicit link selection per tab in session
// memory. It never reads pages, injects scripts, fetches or navigates.
import { navigationKeepsSelection, pageOrigin, prepareSelection } from './companion-core.js';

const MENU_ID = 'whoisleuth-prepare-link';
const key = (/** @type {number} */ tabId) => `pending:${tabId}`;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: 'Prepare this link for WHOISleuth intake', contexts: ['link'] });
});

/**
 * The context-menu click is the user gesture. Only the clicked link and the
 * page origin are kept, and only until the tab closes or navigates elsewhere.
 * @param {{ linkUrl?: string, pageUrl?: string }} info
 * @param {{ id?: number } | undefined} tab
 */
export async function onLinkSelected(info, tab) {
  if (!tab || typeof tab.id !== 'number') return;
  const selection = prepareSelection({ kind: 'link', url: info.linkUrl, pageUrl: info.pageUrl, selectedAt: new Date().toISOString() });
  await chrome.storage.session.set({ [key(tab.id)]: { tabId: tab.id, pageOrigin: pageOrigin(info.pageUrl), selection } });
  await chrome.action.setBadgeText({ tabId: tab.id, text: '1' });
  try { await chrome.action.openPopup(); } catch { /* The badge asks the user to open the companion. */ }
}

async function clear(/** @type {number} */ tabId) {
  await chrome.storage.session.remove(key(tabId));
  try { await chrome.action.setBadgeText({ tabId, text: '' }); } catch { /* The tab may already be closed. */ }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID) void onLinkSelected(info, tab);
});
chrome.tabs.onRemoved.addListener(tabId => { void clear(tabId); });
chrome.tabs.onReplaced.addListener((_added, removed) => { void clear(removed); });
// Any navigation of the tab ends the selection unless its new address is visible
// and on the same origin. Without temporary access the address is hidden, so the
// selection is cleared rather than kept across an unobservable navigation.
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== 'loading' && change.url === undefined) return;
  void chrome.storage.session.get(key(tabId)).then(stored => {
    const pending = stored[key(tabId)];
    if (pending && !navigationKeepsSelection(pending, change.url ?? tab?.url)) void clear(tabId);
  });
});
// Expose the listener body to a local test harness running in this worker.
Object.assign(globalThis, { whoisleuthCompanion: Object.freeze({ onLinkSelected }) });
