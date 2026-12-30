import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isEdgeDownloadsPreloadDiagnostic, isInjectedBrowserLayoutDiagnostic, isNativePromiseResolutionDiagnostic, isCancelledSessionPageDiagnostic, isNativePreloadTimingDiagnostic, isPolicyFixtureDiagnostic, layoutShortfall } from '../tools/playwright-execution-contract.mts';

test('a reserved size may lose only rounding, never a visible part of a pixel', () => {
  for (const height of [220, 219.99998474121094, 220.5, 400]) assert.equal(layoutShortfall(height, 220), 0, String(height));
  assert.equal(layoutShortfall(219, 220), 1);
  assert.ok(layoutShortfall(219.9, 220) > 0);
  for (const missing of [undefined, null, 0, Number.NaN]) assert.equal(layoutShortfall(missing, 220), 220, String(missing));
});

test('native policy diagnostics cannot suppress application errors or errors from another document', () => {
  const origin = 'http://127.0.0.1:4173', fixture = `${origin}/__policy-fixture`;
  const text = "Executing inline script violates the following Content Security Policy directive 'script-src \'none\''. Either a hash or a nonce is required. The action has been blocked.";
  for (const source of ['', fixture]) assert.equal(isPolicyFixtureDiagnostic('chromium', 'error', text, source, fixture, origin), true);
  for (const [browser, type, diagnostic, source, page] of [
    ['webkit', 'error', text, fixture, fixture], ['chromium', 'warning', text, fixture, fixture],
    ['chromium', 'error', text, '', `${origin}/lookup`], ['chromium', 'error', text, `${origin}/cli`, fixture],
    ['chromium', 'error', text, fixture, `${fixture}?other`], ['chromium', 'error', 'TypeError: application failed', fixture, fixture],
    ['chromium', 'error', text + ' unexpected failure', fixture, fixture],
  ]) assert.equal(isPolicyFixtureDiagnostic(browser!, type!, diagnostic!, source!, page!, origin), false);
});

test('Edge downloads warnings require the exact panel, source and stylesheet notice', () => {
  const panel = 'edge://downloads-hub/', app = 'http://127.0.0.1:4173/dashboard';
  const location = { url: panel, lineNumber: 0, columnNumber: 0 };
  const text = "The resource edge://downloads-hub/mai-link.css was preloaded using link preload but not used within a few seconds from the window's load event. Please make sure it has an appropriate `as` value and it is preloaded intentionally.";
  for (const name of ['link', 'message-bar', 'menu-item', 'menu-list']) {
    assert.equal(isEdgeDownloadsPreloadDiagnostic('chromium', 'warning', text.replace('mai-link', 'mai-' + name), location, panel), true);
  }
  for (const [browser, type, message, source, page] of [
    ['webkit', 'warning', text, location, panel], ['chromium', 'error', text, location, panel],
    ['chromium', 'warning', text, location, app], ['chromium', 'warning', text, location, panel + '?other'],
    ['chromium', 'warning', text, { ...location, url: app }, panel],
    ['chromium', 'warning', text, { ...location, url: '' }, panel],
    ['chromium', 'warning', text, { ...location, lineNumber: 1 }, panel],
    ['chromium', 'warning', text, { ...location, columnNumber: 1 }, panel],
    ['chromium', 'warning', text.replace('mai-link', 'mai-other'), location, panel],
    ['chromium', 'warning', text + ' Application warning', location, panel],
    ['chromium', 'warning', 'Cannot redefine property: __unexpectedBrowserDatabaseCalls', location, panel],
  ] as const) assert.equal(isEdgeDownloadsPreloadDiagnostic(browser, type, message, source, page), false);
});

test('only the exact injected Firefox layout warning is a retained tool diagnostic', () => {
  const text = '[JavaScript Warning: "Layout was forced before the page was fully loaded. If stylesheets are not yet loaded this may cause a flash of unstyled content." {file: "debugger eval code" line: 393}]';
  assert.equal(isInjectedBrowserLayoutDiagnostic('firefox', 'warning', text, 'debugger eval code'), true);
  for (const browser of ['chromium', 'webkit', 'unknown']) {
    assert.equal(isInjectedBrowserLayoutDiagnostic(browser, 'warning', text, 'debugger eval code'), false);
  }
  for (const url of ['http://127.0.0.1:4173/_app/immutable/app.js', '', 'http://example.test/debugger eval code']) {
    assert.equal(isInjectedBrowserLayoutDiagnostic('firefox', 'warning', text, url), false);
  }
  assert.equal(isInjectedBrowserLayoutDiagnostic('firefox', 'error', text, 'debugger eval code'), false);
  assert.equal(isInjectedBrowserLayoutDiagnostic('firefox', 'warning', 'Unrelated warning', 'debugger eval code'), false);
  assert.equal(isInjectedBrowserLayoutDiagnostic('firefox', 'warning', text + ' Additional warning', 'debugger eval code'), false);
});

test('native promise diagnostics require the exact engine, document, source line and notice', () => {
  const origin = 'http://127.0.0.1:4180', page = `${origin}/example?view=review`;
  const text = `[JavaScript Warning: "The execution of microtasks on this page was reordered to avoid unsafe execution." {file: "${page}" line: 0}]`;
  assert.equal(isNativePromiseResolutionDiagnostic('firefox', 'warning', text, page, 0, page, origin), true);
  for (const [browser, type, message, source, line, document, allowed] of [
    ['chromium', 'warning', text, page, 0, page, origin], ['webkit', 'warning', text, page, 0, page, origin],
    ['firefox', 'error', text, page, 0, page, origin], ['firefox', 'warning', text, page, 1, page, origin],
    ['firefox', 'warning', text, `${origin}/_app/immutable/application.js`, 0, page, origin],
    ['firefox', 'warning', text, page, 0, `${origin}/other`, origin],
    ['firefox', 'warning', text, page, 0, page, 'http://127.0.0.1:4181'],
    ['firefox', 'warning', text + ' Another failure', page, 0, page, origin],
    ['firefox', 'warning', 'Application warning', page, 0, page, origin],
    ['firefox', 'warning', text, 'invalid', 0, 'invalid', origin],
  ] as const) assert.equal(isNativePromiseResolutionDiagnostic(browser, type, message, source, line, document, allowed), false);
});

test('session cancellation diagnostics require the exact browser, origin, endpoint and lifecycle evidence', () => {
  const origin = 'http://127.0.0.1:4180';
  const message = '/127.0.0.1:4180/api/session due to access control checks.';
  assert.equal(isCancelledSessionPageDiagnostic('webkit', message, origin, true, true), true);
  for (const [browser, text, source, cancelled, navigated] of [
    ['chromium', message, origin, true, true], ['firefox', message, origin, true, true],
    ['webkit', message, origin, false, true], ['webkit', message, origin, true, false],
    ['webkit', message, 'http://127.0.0.1:4181', true, true],
    ['webkit', message.replace('/session', '/logout'), origin, true, true],
    ['webkit', 'TypeError: Load failed', origin, true, true],
    ['webkit', message + ' additional failure', origin, true, true],
  ] as const) assert.equal(isCancelledSessionPageDiagnostic(browser, text, source, cancelled, navigated), false);
});

test('native preload timing diagnostics require a completed local script and cannot hide other console failures', () => {
  const origin = 'http://127.0.0.1:4180';
  const resource = `${origin}/_app/immutable/chunks/fixture-build.js`;
  const text = `The resource ${resource} was preloaded using link preload but not used within a few seconds from the window's load event. Please make sure it wasn't preloaded for nothing.`;
  const completed = new Set([resource]);
  assert.equal(isNativePreloadTimingDiagnostic('webkit', 'warning', text, '', origin, completed), true);
  assert.equal(isNativePreloadTimingDiagnostic('webkit', 'warning', text, '', origin, new Set()), false);
  for (const [browser, type, message, source, allowed] of [
    ['chromium', 'warning', text, '', origin], ['firefox', 'warning', text, '', origin],
    ['webkit', 'error', text, '', origin], ['webkit', 'warning', text, resource, origin],
    ['webkit', 'warning', text, '', 'http://127.0.0.1:4181'],
    ['webkit', 'warning', text + ' Another error', '', origin],
    ['webkit', 'warning', text.replace('.js ', '.css '), '', origin],
    ['webkit', 'warning', text.replace('fixture-build.js', 'fixture-build.js?other'), '', origin],
    ['webkit', 'warning', text.replace('/_app/immutable/chunks/', '/api/'), '', origin],
    ['webkit', 'warning', text.replace('127.0.0.1', 'example.test'), '', origin],
    ['webkit', 'warning', 'Application warning', '', origin],
  ]) assert.equal(isNativePreloadTimingDiagnostic(browser!, type!, message!, source!, allowed!, completed), false);
});
