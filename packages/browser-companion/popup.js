// @ts-check
// Popup: shows the pending selection for the active tab, or prepares the
// tab's own address after an explicit click. Files are local downloads only.
import { buildIntakeHandoff, pageOrigin, prepareSelection, refusal, sameSelection, selectionTabRefusal, sourceReference, withFreeTabSelection, withTabSelection } from './companion-core.js';

const byId = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const key = (/** @type {number} */ tabId) => `pending:${tabId}`;
/** @type {PendingSelection | null} */
let pending = null;

function status(/** @type {string} */ message) { byId('status').textContent = message; }

/** The page window behind the companion: the last focused normal browser window. */
async function activeTab() {
  const window = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
  if (typeof window.id !== 'number') return undefined;
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  return tab;
}

function show(/** @type {import('./companion-core.js').Selection} */ selection) {
  byId('kind').textContent = selection.kind === 'link' ? 'Selected link' : 'This page’s address';
  byId('host').textContent = selection.hostname;
  byId('path').textContent = selection.path;
  const host = selection.seenOnHostname;
  byId('seen-on').textContent = host && !sourceReference(host)
    ? `${host} (too long for the intake declaration; omitted)`
    : host ?? 'Not recorded';
  byId('selected-at').textContent = selection.selectedAt;
  byId('removed').textContent = [selection.queryRemoved ? 'The query was removed and is not kept.' : '', selection.fragmentRemoved ? 'The fragment was removed.' : ''].filter(Boolean).join(' ');
  byId('preview').hidden = false;
  status('');
  byId('preview-title').focus();
}

/** The tab's selection as saved now. It can be cleared or replaced while this popup stays open. */
async function savedSelection(/** @type {number} */ tabId) {
  return (await chrome.storage.session.get(key(tabId)))[key(tabId)];
}

/**
 * Produce one file from the selection on screen. The active tab is checked first and the saved
 * selection last. While another step for the tab is under way, nothing is saved or discarded.
 */
async function save(/** @type {(handoff: ReturnType<typeof buildIntakeHandoff>) => void} */ produce) {
  const shown = pending;
  if (!shown) return;
  const tab = await activeTab();
  const done = await withFreeTabSelection(shown.tabId, async () => {
    const saved = await savedSelection(shown.tabId);
    if (pending !== shown || shown.selection.state !== 'ready') return null;
    const refused = selectionTabRefusal(shown, tab) ?? (sameSelection(shown, saved) ? null : refusal('selection_changed'));
    if (!refused) produce(buildIntakeHandoff(shown.selection));
    return refused;
  });
  if (pending !== shown) return;
  if (!done) status('No file was saved, because the selection for that tab was being updated. Try again.');
  else if (done.value) await discard(done.value.message);
}

function download(/** @type {string} */ name, /** @type {string} */ text, /** @type {string} */ type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** End this preview. Only the selection it showed is removed, never a newer one for the same tab. */
async function discard(/** @type {string} */ message) {
  const shown = pending;
  pending = null;
  byId('preview').hidden = true;
  const newer = shown && await withTabSelection(shown.tabId, async () => {
    const saved = await savedSelection(shown.tabId);
    if (!sameSelection(shown, saved)) return Boolean(saved);
    await chrome.storage.session.remove(key(shown.tabId));
    try { await chrome.action.setBadgeText({ tabId: shown.tabId, text: '' }); } catch { /* The tab may have closed. */ }
    return false;
  });
  if (!pending) status(newer ? `${message} A newer selection for that tab is still ready.` : message);
}

async function init() {
  const tab = await activeTab();
  if (!tab || typeof tab.id !== 'number') { status(refusal('page_unavailable').message); return; }
  const stored = await savedSelection(tab.id);
  if (stored) {
    const problem = selectionTabRefusal(stored, tab);
    pending = stored;
    if (problem) { await discard(problem.message); return; }
    if (stored.selection.state === 'refused') { await discard(stored.selection.message); return; }
    show(stored.selection);
  } else {
    const message = await chrome.runtime.sendMessage({ type: 'take-refusal', tabId: tab.id });
    if (message) status(message);
  }
}

byId('use-page').addEventListener('click', async () => {
  const tab = await activeTab();
  if (!tab || typeof tab.id !== 'number' || !tab.url) { await discard(refusal('page_unavailable').message); return; }
  const selection = prepareSelection({ kind: 'page', url: tab.url, pageUrl: tab.url, selectedAt: new Date().toISOString() });
  if (selection.state === 'refused') { await discard(selection.message); return; }
  const own = { tabId: tab.id, pageOrigin: pageOrigin(tab.url), selection };
  pending = own;
  await withTabSelection(own.tabId, () => chrome.storage.session.set({ [key(own.tabId)]: own }));
  if (pending === own) show(selection);
});
byId('save-link').addEventListener('click', () => save(handoff => {
  download(handoff.linkFileName, handoff.linkText, 'text/plain');
  status(`Saved ${handoff.linkFileName}. Open WHOISleuth intake and choose it as pasted text or links.`);
}));
byId('save-context').addEventListener('click', () => save(handoff => {
  download(handoff.contextFileName, `${JSON.stringify(handoff.context, null, 2)}\n`, 'application/json');
  status(`Saved ${handoff.contextFileName}. Apply it as the intake distribution context.`);
}));
byId('discard').addEventListener('click', () => { void discard('Selection discarded. None of it was kept.'); });
// Finish reading the previous selection before a new one can replace it.
void init().finally(() => byId('use-page').removeAttribute('disabled'));
