import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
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
