// @ts-check
// Service worker: records one explicit link selection per tab in session
// memory. It never reads pages, injects scripts, fetches or navigates.
import { navigationKeepsSelection, pageOrigin, prepareSelection, refusal, withTabSelection } from './companion-core.js';

const MENU_ID = 'whoisleuth-prepare-link';
const key = (/** @type {number} */ tabId) => `pending:${tabId}`;

// A refusal isn't a selection. Offer its fixed explanation once to the
// originating tab's popup, without putting either address in session storage.
/** @type {{ tabId: number, message: string } | null} */
let notice = null;
chrome.runtime.onMessage.addListener((request, _sender, reply) => {
  if (request?.type !== 'take-refusal') return;
  if (!notice || notice.tabId !== request.tabId) return reply(null);
  const { message } = notice;
  notice = null;
  reply(message);
});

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
  const origin = pageOrigin(info.pageUrl);
  if (selection.state === 'refused' || !origin) {
    await clear(tab.id);
    notice = { tabId: tab.id, message: selection.state === 'refused' ? selection.message : refusal('page_unavailable').message };
  } else {
    if (notice?.tabId === tab.id) notice = null;
    const pending = { tabId: tab.id, pageOrigin: origin, selection };
    await withTabSelection(pending.tabId, async () => {
      await chrome.storage.session.set({ [key(pending.tabId)]: pending });
      await chrome.action.setBadgeText({ tabId: pending.tabId, text: '1' });
    });
  }
  try { await chrome.action.openPopup(); } catch { /* The toolbar button can still open the companion. */ }
}

/** Clear the tab's selection, or only one that its new address does not keep. */
async function clear(/** @type {number} */ tabId, /** @type {(pending: PendingSelection) => boolean} */ keep = () => false) {
  if (notice?.tabId === tabId) notice = null;
  await withTabSelection(tabId, async () => {
    const pending = (await chrome.storage.session.get(key(tabId)))[key(tabId)];
    if (!pending || keep(pending)) return;
    await chrome.storage.session.remove(key(tabId));
    try { await chrome.action.setBadgeText({ tabId, text: '' }); } catch { /* The tab may already be closed. */ }
  });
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
  void clear(tabId, pending => navigationKeepsSelection(pending, change.url ?? tab?.url));
});
