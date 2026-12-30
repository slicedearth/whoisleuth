// @ts-check
// Pure helpers shared by the unpacked browser companion and its tests. They
// read only a URL string and a time supplied by a user gesture: no page
// content, cookies, form values or network access are involved.

export const LINK_FILE_NAME = 'whoisleuth-intake-link.txt';
export const CONTEXT_FILE_NAME = 'whoisleuth-intake-context.json';
export const SOURCE_LABEL = 'Browser companion selection';
export const MAX_SELECTED_URL_LENGTH = 2048;
const MAX_CONTEXT_REFERENCE = 160;

export const REFUSALS = Object.freeze({
  missing: 'No link or page address was supplied by the selection.',
  too_long: `The selected address is longer than ${MAX_SELECTED_URL_LENGTH} characters and was not prepared.`,
  unreadable: 'The selected address could not be read as a URL.',
  unsupported_scheme: 'Only http and https addresses can be prepared. Browser, file, data and script addresses are refused.',
  credentials: 'The address contains embedded credentials, so it was refused and nothing was kept.',
  tab_changed: 'The selected tab changed or navigated after the selection. Select the link again on the current page.',
  selection_changed: 'This selection was cleared or replaced after it was shown. No file was saved. Reopen the companion to continue.',
  page_unavailable: 'This browser page does not expose its address to the companion. Nothing was prepared.',
});

/** @typedef {keyof typeof REFUSALS} RefusalReason */
/** @typedef {{ state: 'refused', reason: RefusalReason, message: string }} Refusal */
/**
 * @typedef {{ state: 'ready', kind: 'link' | 'page', url: string, hostname: string, path: string,
 *   queryRemoved: boolean, fragmentRemoved: boolean, seenOnHostname: string | null, selectedAt: string }} Selection
 */

/** @param {RefusalReason} reason @returns {Refusal} */
export function refusal(reason) {
  return { state: 'refused', reason, message: REFUSALS[reason] };
}

/**
 * Admit one http(s) address. The query and fragment are dropped before any
 * value is kept, so query-bearing URLs never reach the handoff.
 * @param {unknown} value
 * @returns {{ ok: true, url: URL, queryRemoved: boolean, fragmentRemoved: boolean } | { ok: false, reason: RefusalReason }}
 */
export function admitAddress(value) {
  if (typeof value !== 'string' || !value) return { ok: false, reason: 'missing' };
  if (value.length > MAX_SELECTED_URL_LENGTH) return { ok: false, reason: 'too_long' };
  if (/[\u0000-\u001f\u007f\s]/u.test(value)) return { ok: false, reason: 'unreadable' };
  let url;
  try { url = new URL(value); } catch { return { ok: false, reason: 'unreadable' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'unsupported_scheme' };
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  const queryRemoved = Boolean(url.search), fragmentRemoved = Boolean(url.hash);
  url.search = '';
  url.hash = '';
  return { ok: true, url, queryRemoved, fragmentRemoved };
}

/**
 * Prepare the user's explicit selection for preview.
 * @param {{ kind: 'link' | 'page', url: unknown, pageUrl?: unknown, selectedAt: string }} input
 * @returns {Selection | Refusal}
 */
export function prepareSelection(input) {
  const admitted = admitAddress(input.url);
  if (!admitted.ok) return refusal(admitted.reason);
  const page = input.pageUrl === undefined ? null : admitAddress(input.pageUrl);
  const selectedAt = new Date(input.selectedAt);
  if (!Number.isFinite(selectedAt.getTime())) return refusal('missing');
  return {
    state: 'ready', kind: input.kind, url: admitted.url.href, hostname: admitted.url.hostname, path: admitted.url.pathname,
    queryRemoved: admitted.queryRemoved, fragmentRemoved: admitted.fragmentRemoved,
    seenOnHostname: page?.ok ? page.url.hostname : null, selectedAt: selectedAt.toISOString(),
  };
}

/**
 * The page a selection was made on must still be the active tab's page.
 * Only the origin is compared; a same-origin navigation keeps the selection.
 * @param {{ tabId: number, pageOrigin: string | null }} pending
 * @param {{ id?: number, url?: string } | undefined} tab
 * @returns {Refusal | null}
 */
export function selectionTabRefusal(pending, tab) {
  if (!tab || typeof tab.id !== 'number' || tab.id !== pending.tabId) return refusal('tab_changed');
  if (!tab.url) return refusal('page_unavailable');
  const current = admitAddress(tab.url);
  if (!current.ok) return refusal('page_unavailable');
  return current.url.origin === pending.pageOrigin ? null : refusal('tab_changed');
}

/**
 * Whether two saved selections are the same one, down to its time. Session
 * storage does not keep the order of an object's fields.
 * @param {{ tabId: number, pageOrigin: string | null, selection: object } | null | undefined} left
 * @param {{ tabId: number, pageOrigin: string | null, selection: object } | null | undefined} right
 */
export function sameSelection(left, right) {
  if (!left || !right) return false;
  const [first, second] = [left, right].map(({ tabId, pageOrigin, selection }) =>
    JSON.stringify([tabId, pageOrigin, Object.entries(selection).sort(([a], [b]) => (a < b ? -1 : 1))]));
  return first === second;
}

/**
 * Let one step at a time read and change a tab's saved selection, in the order
 * asked for, across the service worker and every open popup.
 * @template T
 * @param {number} tabId
 * @param {() => T} step
 */
export function withTabSelection(tabId, step) {
  return navigator.locks.request(`pending:${tabId}`, step);
}

/**
 * Run a step for a tab only when no other one is running or waiting, because what
 * the caller has just read could be out of date after a wait.
 * @template T
 * @param {number} tabId
 * @param {() => Promise<T>} step
 * @returns {Promise<{ value: T } | null>} Null when the step did not run.
 */
export function withFreeTabSelection(tabId, step) {
  return navigator.locks.request(`pending:${tabId}`, { ifAvailable: true }, async lock => lock && { value: await step() });
}

/**
 * After a navigation, keep a pending selection only when the new address is
 * visible and on the selection's origin; an unobservable address clears it.
 * @param {{ pageOrigin: string | null }} pending
 * @param {string | undefined} url
 */
export function navigationKeepsSelection(pending, url) {
  return Boolean(url) && pending.pageOrigin !== null && pageOrigin(url) === pending.pageOrigin;
}

/** @param {unknown} value */
export function pageOrigin(value) {
  const admitted = admitAddress(value);
  return admitted.ok ? admitted.url.origin : null;
}

/** Keep the complete hostname or omit it. A shortened host can identify another site.
 * @param {string | null} hostname */
export function sourceReference(hostname) {
  if (!hostname) return null;
  const label = `Seen on ${hostname}`;
  return label.length <= MAX_CONTEXT_REFERENCE ? label : null;
}

/**
 * Build the existing private intake handoff: a plain-text input holding only
 * the selected address, and an optional version-1 distribution declaration.
 * WHOISleuth's own intake reader validates both when they are selected.
 * @param {Selection} selection
 */
export function buildIntakeHandoff(selection) {
  if (selection.state !== 'ready') throw new TypeError('Only a prepared selection can be handed off.');
  return {
    linkFileName: LINK_FILE_NAME,
    linkText: `${selection.url}\n`,
    contextFileName: CONTEXT_FILE_NAME,
    context: {
      // The existing version-1 declaration owned by WHOISleuth's intake reader.
      schema: 'whoisleuth.intake-context',
      version: 1,
      context: {
        channel: 'website',
        observedAt: selection.selectedAt,
        sourceLabel: SOURCE_LABEL,
        reference: sourceReference(selection.seenOnHostname),
        observerLabel: null,
        vantageLabel: null,
      },
    },
  };
}
