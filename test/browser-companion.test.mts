import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import {
  buildIntakeHandoff,
  navigationKeepsSelection,
  pageOrigin,
  prepareSelection,
  selectionTabRefusal,
} from '../packages/browser-companion/companion-core.js';
import { reviewMessageInput } from '../packages/investigation/message-intake.mts';
import { applyIntakeContextInput } from '../packages/investigation/intake-context.mts';

const SELECTED_AT = '2026-03-01T10:00:00.000Z';
const manifest = JSON.parse(readFileSync(new URL('../packages/browser-companion/manifest.json', import.meta.url), 'utf8'));

test('the shipped companion asks only for user-invoked access and loads no page scripts', () => {
  assert.deepEqual(manifest.permissions, ['activeTab', 'contextMenus', 'storage']);
  for (const broad of ['host_permissions', 'optional_host_permissions', 'content_scripts', 'externally_connectable', 'web_accessible_resources'])
    assert.equal(Object.hasOwn(manifest, broad), false, broad);
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/u);
  for (const file of ['background.js', 'popup.js', 'companion-core.js']) {
    const source = readFileSync(new URL(`../packages/browser-companion/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|executeScript|chrome\.cookies|chrome\.tabs\.update|chrome\.tabs\.create|\.navigate\(/u, file);
  }
});

test('a selected link is previewed without its query or fragment, and refusals keep nothing', () => {
  const selection = prepareSelection({ kind: 'link', url: 'https://Shared.Example/login/verify?session=private-token#step', pageUrl: 'https://shared.example/support/help?q=1', selectedAt: SELECTED_AT });
  assert.equal(selection.state, 'ready');
  if (selection.state !== 'ready') return;
  assert.deepEqual([selection.url, selection.hostname, selection.path, selection.queryRemoved, selection.fragmentRemoved, selection.seenOnHostname],
    ['https://shared.example/login/verify', 'shared.example', '/login/verify', true, true, 'shared.example']);
  for (const [url, reason] of [['chrome://settings', 'unsupported_scheme'], ['file:///etc/hosts', 'unsupported_scheme'], ['javascript:alert(1)', 'unsupported_scheme'],
    ['https://user:secret@shared.example/', 'credentials'], ['not a url', 'unreadable'], [undefined, 'missing'], [`https://shared.example/${'a'.repeat(2048)}`, 'too_long']] as const) {
    const refused = prepareSelection({ kind: 'link', url, selectedAt: SELECTED_AT });
    assert.equal(refused.state, 'refused', String(url));
    if (refused.state === 'refused') assert.equal(refused.reason, reason);
    assert.doesNotMatch(JSON.stringify(refused), /secret|hosts|settings/u);
  }
});

test('a selection belongs to its tab and page origin only', () => {
  const pending = { tabId: 7, pageOrigin: pageOrigin('https://shared.example/support/help') };
  assert.equal(selectionTabRefusal(pending, { id: 7, url: 'https://shared.example/other' }), null);
  assert.equal(selectionTabRefusal(pending, { id: 8, url: 'https://shared.example/support/help' })?.reason, 'tab_changed');
  assert.equal(selectionTabRefusal(pending, { id: 7, url: 'https://other.example/' })?.reason, 'tab_changed');
  assert.equal(selectionTabRefusal(pending, { id: 7 })?.reason, 'page_unavailable');
  assert.equal(selectionTabRefusal(pending, undefined)?.reason, 'tab_changed');
  // A navigation keeps the selection only when the new address is visible and same-origin.
  assert.equal(navigationKeepsSelection(pending, 'https://shared.example/other'), true);
  assert.equal(navigationKeepsSelection(pending, 'http://localhost:4173/'), false);
  assert.equal(navigationKeepsSelection(pending, undefined), false, 'an unobservable navigation clears the selection');
  assert.equal(navigationKeepsSelection({ pageOrigin: null }, 'https://shared.example/'), false);
});

test('long source hostnames are never clipped or allowed to invalidate the intake declaration', async () => {
  for (const length of [152, 153, 160]) {
    const suffix = `.${'a'.repeat(60)}.${'b'.repeat(60)}.example`;
    const host = 'c'.repeat(length - suffix.length) + suffix;
    const selection = prepareSelection({ kind: 'link', url: 'https://store.example/', pageUrl: `https://${host}/private?omitted`, selectedAt: SELECTED_AT });
    assert.equal(selection.state, 'ready');
    if (selection.state !== 'ready') return;
    assert.equal(selection.seenOnHostname, host);
    const handoff = buildIntakeHandoff(selection);
    const result = await reviewMessageInput(new TextEncoder().encode(handoff.linkText), 'text', SELECTED_AT);
    const report = applyIntakeContextInput(result, JSON.stringify(handoff.context));
    assert.equal(report.distributionContext?.reference, length === 152 ? `Seen on ${host}` : null);
    assert.doesNotMatch(JSON.stringify(handoff.context), /private|omitted/);
  }
});

test('the handoff is the existing private intake input and declaration, admitted by the real readers', async () => {
  const selection = prepareSelection({ kind: 'link', url: 'https://shared.example/login/verify?session=private-token', pageUrl: 'https://shared.example/support/help', selectedAt: SELECTED_AT });
  assert.equal(selection.state, 'ready');
  if (selection.state !== 'ready') return;
  const handoff = buildIntakeHandoff(selection);
  assert.equal(handoff.linkText, 'https://shared.example/login/verify\n');
  const result = await reviewMessageInput(new TextEncoder().encode(handoff.linkText), 'text', '2026-03-01T10:05:00.000Z');
  assert.ok(result.targets.some(target => JSON.stringify(target).includes('shared.example')));
  const report = applyIntakeContextInput(result, JSON.stringify(handoff.context));
  assert.equal(report.schemaVersion, 2);
  assert.deepEqual(report.distributionContext, { channel: 'website', observedAt: SELECTED_AT, sourceLabel: 'Browser companion selection',
    reference: 'Seen on shared.example', observerLabel: null, vantageLabel: null });
  assert.doesNotMatch(JSON.stringify(report), /private-token|login\/verify/u);
  assert.throws(() => buildIntakeHandoff({ state: 'refused' } as never), /prepared selection/u);
});

type Handler = (...args: any[]) => unknown;
type HeldCall = 'query' | 'get' | 'set';

/** The shipped worker and popups over one session store. Only the extension and page APIs are substituted. */
async function companion(t: TestContext) {
  const tabs = new Map([[7, 'https://shared.example/support'], [8, 'https://shared.example/other']]);
  const state = { active: 7, store: {} as Record<string, unknown>, badges: new Map<number, string>(), files: [] as string[], held: new Map<HeldCall, () => unknown>() };
  /** What happens elsewhere while one browser call, which already has its answer, has not returned yet. */
  const answered = async <T,>(call: HeldCall, answer: T): Promise<T> => {
    const meanwhile = state.held.get(call);
    state.held.delete(call);
    await meanwhile?.();
    return answer;
  };
  const listeners: Record<string, Handler> = {};
  const event = (name: string) => ({ addListener: (handler: Handler) => { listeners[name] = handler; } });
  // Session storage returns a copy whose fields are in name order.
  const stored = (value: unknown): unknown => value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, item]) => [name, stored(item)])) : value;
  const chrome = {
    runtime: { onMessage: event('message'), onInstalled: event('installed'), sendMessage: async () => null },
    contextMenus: { create() {}, onClicked: event('menu') },
    action: { setBadgeText: async ({ tabId, text }: { tabId: number; text: string }) => { state.badges.set(tabId, text); }, openPopup: async () => {} },
    tabs: { onRemoved: event('removed'), onReplaced: event('replaced'), onUpdated: event('updated'), query: async () => answered('query', [{ id: state.active, url: tabs.get(state.active) }]) },
    windows: { getLastFocused: async () => ({ id: 1 }) },
    storage: { session: {
      get: async (key: string) => answered('get', Object.hasOwn(state.store, key) ? { [key]: stored(state.store[key]) } : {}),
      set: async (values: Record<string, unknown>) => { Object.assign(state.store, values); await answered('set', null); },
      remove: async (key: string) => { delete state.store[key]; },
    } },
  };
  let nodes: Record<string, { hidden: boolean; textContent: string; click?: Handler }> = {};
  const document = {
    getElementById: (id: string) => nodes[id] ??= Object.assign({ hidden: id === 'preview', textContent: '' }, {
      addEventListener(_type: string, handler: Handler) { nodes[id]!.click = handler; }, removeAttribute() {}, focus() {} }),
    createElement: () => ({ download: '', click() { state.files.push(this.download); }, remove() {} }),
    body: { append() {} },
  };
  for (const [name, value] of Object.entries({ chrome, document })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  /** Every step already asked for, by the worker or a popup, has finished. */
  const settle = async () => {
    for (const tab of [7, 8]) await navigator.locks.request(`pending:${tab}`, () => {});
    await new Promise(resolve => { setImmediate(resolve); });
  };
  const load = (file: string) => import(new URL(`../packages/browser-companion/${file}?${++loads}`, import.meta.url).href);
  const { onLinkSelected } = await load('background.js');
  return {
    state, settle,
    select: (path: string) => onLinkSelected({ linkUrl: `https://selected.example/${path}`, pageUrl: tabs.get(7) }, { id: 7 }) as Promise<void>,
    async navigate(url: string) { tabs.set(7, url); listeners.updated!(7, { status: 'loading', url }, { id: 7, url }); await settle(); },
    /** Open a popup that then stays open. */
    async open() {
      nodes = {};
      await load('popup.js');
      await settle();
      const own = nodes;
      return { press: async (id: string) => { await own[id]!.click!(); await settle(); }, shown: () => !own.preview!.hidden, path: () => own.path!.textContent, status: () => own.status!.textContent };
    },
  };
}
let loads = 0;

test('an open popup saves only the selection it shows and never removes a newer one', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(SELECTED_AT) });
  const { state, select, navigate, open } = await companion(t);
  const saves = [['save-link', 'whoisleuth-intake-link.txt'], ['save-context', 'whoisleuth-intake-context.json']] as const;
  const page = 'https://shared.example/support', key = 'pending:7';
  for (const [button, file] of saves) {
    // Unchanged, including across a same-origin navigation: the file is saved each time.
    await select('first');
    const unchanged = await open();
    await unchanged.press(button);
    await navigate(`${page}?later`);
    await unchanged.press(button);
    assert.deepEqual(state.files.splice(0), [file, file], button);

    // Away and back: the worker cleared the selection while the popup stayed open.
    await navigate('https://elsewhere.example/');
    await navigate(page);
    assert.deepEqual(state.store, {});
    await unchanged.press(button);
    assert.deepEqual([state.files, unchanged.shown()], [[], false], button);
    assert.match(unchanged.status(), /cleared or replaced/u);

    // Replaced on the same page, for either active tab. The newer selection and its badge stay.
    for (const active of [7, 8]) {
      for (const [path, wait] of [['second', 1_000], ['first', 1_000], ['second', 0]] as const) {
        await select('first');
        const stale = await open();
        t.mock.timers.setTime(Date.now() + wait);
        await select(path);
        const newer = structuredClone(state.store[key]);
        state.active = active;
        await stale.press(button);
        await stale.press(button);
        assert.deepEqual([state.files, stale.shown(), state.store[key], state.badges.get(7)], [[], false, newer, '1'], `${button} ${active} ${path}`);
        assert.match(stale.status(), /newer selection/iu);
        state.active = 7;
        const current = await open();
        assert.equal(current.path(), `/${path}`);
        await current.press(button);
        assert.deepEqual(state.files.splice(0), [file]);
      }
    }
  }

  // Discard, and a page address prepared for another tab, leave a newer selection alone too.
  for (const action of ['discard', 'use-page'] as const) {
    await select('first');
    const stale = await open();
    await select('second');
    const newer = structuredClone(state.store[key]);
    if (action === 'use-page') state.active = 8;
    await stale.press(action);
    assert.deepEqual([state.store[key], state.badges.get(7)], [newer, '1'], action);
  }
  // The popup's own page selection is saved like any other, and discarding what is shown removes it.
  const own = await open();
  await own.press('use-page');
  await own.press('save-link');
  assert.deepEqual([own.path(), state.files.splice(0)], ['/other', ['whoisleuth-intake-link.txt']]);
  await own.press('discard');
  assert.deepEqual([Object.keys(state.store), own.shown(), state.files], [[key], false, []]);
  state.active = 7;
  const last = await open();
  await last.press('discard');
  assert.deepEqual([state.store, state.badges.get(7)], [{}, '']);

  // Leaving for another tab still discards the selection that was shown.
  await select('first');
  const left = await open();
  state.active = 8;
  await left.press('save-link');
  assert.deepEqual([state.files, state.store], [[], {}]);
  assert.match(left.status(), /tab changed/u);
});

test('a selection that changes while the companion is waiting for the browser is neither saved nor lost', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(SELECTED_AT) });
  const { state, select, navigate, open, settle } = await companion(t);
  const page = 'https://shared.example/support', key = 'pending:7';
  const pause = () => new Promise(resolve => { setImmediate(() => setImmediate(resolve)); });
  let later: Promise<unknown> = Promise.resolve();
  // The other step is started, never awaited, because it may have to wait its turn.
  const during = (call: HeldCall, start: () => Promise<unknown>) => { state.held.set(call, () => { later = start(); return pause(); }); };
  const awayAndBack = async () => { await navigate('https://elsewhere.example/'); await navigate(page); };
  for (const [button, file] of [['save-link', 'whoisleuth-intake-link.txt'], ['save-context', 'whoisleuth-intake-context.json']] as const) {
    // While the active tab is being read.
    for (const change of ['none', 'cleared', 'replaced'] as const) {
      await select('first');
      const popup = await open();
      if (change !== 'none') during('query', change === 'cleared' ? awayAndBack : () => select('second'));
      else state.held.set('query', pause);
      await popup.press(button);
      await later;
      assert.deepEqual([state.files.splice(0), popup.shown()], change === 'none' ? [[file], true] : [[], false], `${button} ${change}`);
      assert.deepEqual([Object.keys(state.store), state.badges.get(7)], change === 'cleared' ? [[], ''] : [[key], '1'], `${button} ${change}`);
      if (change !== 'none') assert.match(popup.status(), /cleared or replaced/u);
    }
    // Discarded in this popup meanwhile: the click before it produces nothing.
    await select('first');
    const discarded = await open();
    during('query', () => discarded.press('discard'));
    await discarded.press(button);
    await later;
    assert.deepEqual([state.files, state.store, discarded.shown()], [[], {}, false], button);
  }

  // Another step for the tab is still running when the file is asked for. Nothing is saved or discarded, and trying again checks everything again.
  for (const [button, file] of [['save-link', 'whoisleuth-intake-link.txt'], ['save-context', 'whoisleuth-intake-context.json']] as const) {
    for (const change of ['none', 'switched', 'cleared', 'replaced'] as const) {
      const label = `${button} ${change}`;
      await select('first');
      const popup = await open();
      let release = () => {};
      const running = navigator.locks.request(key, () => new Promise<void>(resolve => { release = resolve; }));
      await pause();
      const pressed = popup.press(button);
      await pause();
      later = change === 'cleared' ? awayAndBack() : change === 'replaced' ? select('second') : Promise.resolve();
      if (change === 'switched') state.active = 8;
      assert.deepEqual([state.files, popup.shown(), Object.keys(state.store), state.badges.get(7)], [[], true, [key], '1'], label);
      assert.match(popup.status(), /No file was saved.*Try again/u, label);
      release();
      await Promise.all([running, pressed, later]);
      assert.deepEqual([state.files, popup.shown()], [[], true], label);
      await popup.press(button);
      state.active = 7;
      assert.deepEqual([state.files.splice(0), popup.shown()], change === 'none' ? [[file], true] : [[], false], label);
      assert.deepEqual(Object.keys(state.store), change === 'none' || change === 'replaced' ? [key] : [], label);
      if (change === 'switched') assert.match(popup.status(), /tab changed/u);
    }
  }

  // A newer selection that arrives while an older one is being discarded stays, with its badge.
  await select('first');
  const old = await open();
  during('get', () => select('second'));
  await old.press('discard');
  await later;
  assert.deepEqual([Object.keys(state.store), state.badges.get(7)], [[key], '1']);
  assert.equal((await open()).path(), '/second');

  // So does one made on the next page while the worker is still clearing the last page's selection.
  await select('first');
  during('get', () => select('second'));
  await navigate('https://shared.other/');
  await later;
  await settle();
  assert.deepEqual([Object.keys(state.store), state.badges.get(7)], [[key], '1']);

  // A page address that is discarded before it is stored is not shown again.
  await navigate(page);
  const own = await open();
  during('set', () => own.press('discard'));
  await own.press('use-page');
  await later;
  assert.deepEqual([own.shown(), state.store], [false, {}]);
});
