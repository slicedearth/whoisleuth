// @ts-check
// Popup: shows the pending selection for the active tab, or prepares the
// tab's own address after an explicit click. Files are local downloads only.
import { buildIntakeHandoff, pageOrigin, prepareSelection, refusal, selectionTabRefusal, sourceReference } from './companion-core.js';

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

/** Re-check the tab immediately before any file is produced. */
async function currentSelection() {
  if (!pending) return null;
  const problem = selectionTabRefusal(pending, await activeTab());
  if (problem) { await discard(problem.message); return null; }
  return pending.selection.state === 'ready' ? pending.selection : null;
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

async function discard(/** @type {string} */ message) {
  if (pending) {
    await chrome.storage.session.remove(key(pending.tabId));
    try { await chrome.action.setBadgeText({ tabId: pending.tabId, text: '' }); } catch { /* The tab may have closed. */ }
  }
  pending = null;
  byId('preview').hidden = true;
  status(message);
}

async function init() {
  const tab = await activeTab();
  if (!tab || typeof tab.id !== 'number') { status(refusal('page_unavailable').message); return; }
  const stored = (await chrome.storage.session.get(key(tab.id)))[key(tab.id)];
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
  pending = { tabId: tab.id, pageOrigin: pageOrigin(tab.url), selection };
  await chrome.storage.session.set({ [key(tab.id)]: pending });
  show(selection);
});
byId('save-link').addEventListener('click', async () => {
  const selection = await currentSelection();
  if (!selection) return;
  const handoff = buildIntakeHandoff(selection);
  download(handoff.linkFileName, handoff.linkText, 'text/plain');
  status(`Saved ${handoff.linkFileName}. Open WHOISleuth intake and choose it as pasted text or links.`);
});
byId('save-context').addEventListener('click', async () => {
  const selection = await currentSelection();
  if (!selection) return;
  const handoff = buildIntakeHandoff(selection);
  download(handoff.contextFileName, `${JSON.stringify(handoff.context, null, 2)}\n`, 'application/json');
  status(`Saved ${handoff.contextFileName}. Apply it as the intake distribution context.`);
});
byId('discard').addEventListener('click', () => { void discard('Selection discarded. Nothing was kept.'); });
// Finish reading the previous selection before a new one can replace it.
void init().finally(() => byId('use-page').removeAttribute('disabled'));
