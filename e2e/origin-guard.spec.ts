import { expect, test } from '@playwright/test';
import { createServer } from 'node:net';
import { BASE_URL } from './constants.ts';
import { ALLOWED_ORIGIN, installNetworkGuard, installBrowserGuards, isAllowedRequestOrigin, isLookupEndpointUrl, test as guardedTest } from './fixtures';
import { blockLocalBrowserDatabase } from './local-application-fixtures';
import { holdFixtureResponse } from './held-response';

guardedTest('the default context receives the service-worker block before guard installation', async ({ serviceWorkers }) => {
  expect(serviceWorkers).toBe('block');
});

guardedTest('offline collection interceptors match both query-bearing and body-bearing Lookup requests', async ({ page }) => {
  const requests: string[] = [];
  await page.route(url => isLookupEndpointUrl(url.href), async route => {
    requests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}${new URL(route.request().url()).search}`);
    await route.fulfill({ status: 200, json: { intercepted: true } });
  });
  await page.goto('/dashboard');
  const results = await page.evaluate(async () => Promise.all([
    fetch('/api/lookup?q=fixture.example.test&mode=fast').then(response => response.json()),
    fetch('/api/lookup', { method: 'POST', body: '{}' }).then(response => response.json()),
  ]));
  expect(results).toEqual([{ intercepted: true }, { intercepted: true }]);
  expect(requests.sort()).toEqual(['GET /api/lookup?q=fixture.example.test&mode=fast', 'POST /api/lookup']);
  for (const url of ['https://example.invalid/api/lookup?q=fixture.example.test', `${ALLOWED_ORIGIN}/api/lookup-extra`, `${ALLOWED_ORIGIN}/api/lookup/other`]) {
    expect(isLookupEndpointUrl(url)).toBe(false);
  }
});

guardedTest('released response fixtures fall through without removing in-flight page interception', async ({ page }) => {
  const matches = (url: URL) => url.pathname === '/fixture-held-response';
  let fallbackRequests = 0;
  await page.route(url => url.origin === ALLOWED_ORIGIN && matches(url), async route => {
    fallbackRequests++;
    await route.fulfill({ json: { source: 'fallback' } });
  });
  await page.goto('/dashboard');
  const request = () => page.evaluate(() => fetch('/fixture-held-response').then(response => response.json()));

  for (const source of ['first', 'second']) {
    const held = await holdFixtureResponse(page, matches, { json: { source } });
    const response = request();
    await held.received;
    await held.release();
    expect(await response).toEqual({ source });
    await held.release();
    expect(await request()).toEqual({ source: 'fallback' });
  }
  expect(fallbackRequests).toBe(2);
});

// Exercises the predicate every spec's automatic network guard
// (fixtures.ts's networkAndConsoleGuard) relies on, so a change that
// weakens or removes the origin check gets caught here even in a run where
// no test happens to make an off-origin request.
test.describe('network origin guard', () => {
  test('filesystem database checks cover the app and its popups without hiding lookalike diagnostics', async ({ browser, browserName }) => {
    const context = await browser.newContext();
    const guard = await installBrowserGuards(browser, { browserName, networkGuardOrigin: ALLOWED_ORIGIN,
      allowExpectedBulkLookup400Noise: false, allowExpectedLookup429Noise: false,
      allowExpectedLookup504Noise: false, allowExpectedLogout500Noise: false });
    const warning = "The resource edge://downloads-hub/mai-link.css was preloaded using link preload but not used within a few seconds from the window's load event. Please make sure it has an appropriate `as` value and it is preloaded intentionally.";
    const failure = 'Cannot redefine property: __unexpectedBrowserDatabaseCalls';
    try {
      await context.addInitScript(blockLocalBrowserDatabase, ALLOWED_ORIGIN);
      const page = await context.newPage();
      expect(await page.evaluate(() => Object.hasOwn(window, '__unexpectedBrowserDatabaseCalls'))).toBe(false);
      const url = ALLOWED_ORIGIN + '/database-fixture';
      await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<a href="/database-fixture" target="_blank">Open</a>' }));
      await page.goto(url);
      const opened = page.waitForEvent('popup');
      await page.getByRole('link').click();
      const popup = await opened;
      await popup.waitForLoadState();
      for (const target of [page, popup]) {
        await expect(target.evaluate(() => { indexedDB.open('fixture'); })).rejects.toThrow('Filesystem mode must not open a browser database.');
        await target.evaluate(blockLocalBrowserDatabase, ALLOWED_ORIGIN);
        expect(await target.evaluate(() => Reflect.get(window, '__unexpectedBrowserDatabaseCalls'))).toBe(1);
        const error = target.waitForEvent('pageerror');
        await target.evaluate(({ warning, failure }) => {
          console.warn(warning);
          queueMicrotask(() => { throw new TypeError(failure); });
        }, { warning, failure });
        await error;
      }
    } finally { await guard.dispose(); await context.close(); }
    expect(guard.offOriginRequests).toEqual([]);
    expect(guard.consoleIssues).toEqual([
      `console.warning: ${warning}`, `console.warning: ${warning}`, `pageerror: ${failure}`, `pageerror: ${failure}`,
    ]);
  });

  test('failed build assets retain bounded path-only first-failure diagnostics', async ({ browser, browserName }) => {
    const context = await browser.newContext();
    const guard = await installBrowserGuards(browser, { browserName, networkGuardOrigin: ALLOWED_ORIGIN,
      allowExpectedBulkLookup400Noise: false, allowExpectedLookup429Noise: false,
      allowExpectedLookup504Noise: false, allowExpectedLogout500Noise: false });
    const asset = '/_app/immutable/chunks/fixture.A.js';
    let disposed = false;
    try {
      const page = await context.newPage();
      await page.route(`**${asset}*`, route => route.abort('failed'));
      const failed = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === asset);
      await page.evaluate(url => fetch(url).catch(() => undefined), ALLOWED_ORIGIN + asset + '?private=sentinel');
      await failed;
      await guard.dispose(); disposed = true;
      expect(guard.assetIssues).toEqual([`${asset}: request failed`]);
      expect(JSON.stringify(guard.assetIssues)).not.toContain('sentinel');
      expect(guard.offOriginRequests).toEqual([]);
    } finally { if (!disposed) await guard.dispose(); await context.close(); }
  });
  test('guards existing pages, later pages and separately created contexts with real negative controls', async ({ browser, browserName }) => {
    let connections = 0;
    const sink = createServer(socket => { connections++; socket.destroy(); });
    await new Promise<void>((resolve, reject) => { sink.once('error', reject); sink.listen(0, '127.0.0.1', resolve); });
    const address = sink.address();
    if (!address || typeof address === 'string') throw new Error('Loopback fixture did not start.');
    const existing = await browser.newContext();
    const first = await existing.newPage();
    const guard = await installBrowserGuards(browser, { browserName, networkGuardOrigin: ALLOWED_ORIGIN,
      allowExpectedBulkLookup400Noise: false, allowExpectedLookup429Noise: false,
      allowExpectedLookup504Noise: false, allowExpectedLogout500Noise: false });
    let disposed = false;
    const owned = [existing];
    try {
      const separate = await browser.newContext(); owned.push(separate);
      const independentlyOwned = await browser.newPage(); owned.push(independentlyOwned.context());
      const pages = [first, await existing.newPage(), await separate.newPage(), independentlyOwned];
      for (const [index, page] of pages.entries()) {
        // A matching application path on another port must still reach the
        // context guard, even with a local capability override installed.
        await page.route(`${ALLOWED_ORIGIN}/api/capabilities`, route => route.fulfill({ json: {} }));
        const target = `http://127.0.0.1:${address.port}/api/capabilities`;
        const failed = page.waitForEvent('requestfailed', request => request.url() === target);
        await page.evaluate(url => fetch(url).then(() => 'unexpected', () => 'denied'), target);
        expect((await failed).failure()?.errorText).toContain('ERR_BLOCKED_BY_CLIENT');
        const error = page.waitForEvent('pageerror');
        await page.evaluate(value => { queueMicrotask(() => { throw new Error(value); }); }, `page-${index}-sentinel`);
        await error;
      }
      await guard.dispose(); disposed = true;
      expect(connections).toBe(0);
      expect(guard.offOriginRequests).toEqual(pages.map(() => `GET http://127.0.0.1:${address.port}/api/capabilities`));
      expect(guard.consoleIssues.filter(value => value.startsWith('pageerror:'))).toEqual(pages.map((_, index) => `pageerror: page-${index}-sentinel`));
    } finally {
      if (!disposed) await guard.dispose();
      for (const context of owned) await context.close();
      await new Promise<void>((resolve, reject) => sink.close(error => error ? reject(error) : resolve()));
    }
  });
  test('allows the local test server origin and rejects everything else', () => {
    expect(ALLOWED_ORIGIN).toBe(BASE_URL);

    expect(isAllowedRequestOrigin(`${ALLOWED_ORIGIN}/`)).toBe(true);
    expect(isAllowedRequestOrigin(`${ALLOWED_ORIGIN}/api/login`)).toBe(true);

    expect(isAllowedRequestOrigin('http://127.0.0.1:9999/')).toBe(false);
    expect(isAllowedRequestOrigin('https://example.com/')).toBe(false);
    expect(isAllowedRequestOrigin('https://attacker.example/track')).toBe(false);
    expect(isAllowedRequestOrigin('not a url')).toBe(false);
  });

  // The predicate test above only proves isAllowedRequestOrigin's return
  // value - it says nothing about whether the browser request behind an
  // off-origin URL is actually stopped. A rejected fetch alone doesn't prove
  // that either: `example.invalid` is RFC 2606-reserved and will never
  // resolve, so a DNS failure would reject the same fetch with the same
  // generic "Failed to fetch" message even if the route guard did nothing at
  // all. This drives installNetworkGuard (the same function fixtures.ts's
  // automatic guard uses) directly against a real page, waits for the
  // page's own `requestfailed` event for this exact URL, and asserts its
  // failure reason is specifically ERR_BLOCKED_BY_CLIENT - the error Chrome
  // reports only when a request is stopped by client-side interception
  // (route.abort('blockedbyclient')), not by DNS resolution or any other
  // network-level failure. The abort happens at Playwright's
  // request-interception layer, before any DNS lookup or network egress is
  // even attempted, so this never reaches the internet regardless of what
  // the target host is.
  test('an off-origin browser request is actually aborted, not just flagged', async ({ browser }) => {
    const context = await browser.newContext();
    const guard = await installNetworkGuard(context);
    const offOriginUrl = 'https://example.invalid/off-origin-probe';

    try {
      const page = await context.newPage();
      await page.goto('about:blank');

      const requestFailedPromise = page.waitForEvent('requestfailed', (req) => req.url() === offOriginUrl);

      const [failedRequest, outcome] = await Promise.all([
        requestFailedPromise,
        page.evaluate(async (url) => {
          try {
            await fetch(url);
            return 'resolved';
          } catch (error) {
            return `rejected:${error instanceof Error ? error.message : String(error)}`;
          }
        }, offOriginUrl),
      ]);

      expect(outcome.startsWith('rejected:'), `expected the fetch to be aborted, got: ${outcome}`).toBe(true);
      expect(failedRequest.url()).toBe(offOriginUrl);
      expect(failedRequest.failure()?.errorText).toContain('ERR_BLOCKED_BY_CLIENT');
      expect(guard.offOriginRequests).toEqual([`GET ${offOriginUrl}`]);
    } finally {
      await guard.dispose();
      await context.close();
    }
  });
});
