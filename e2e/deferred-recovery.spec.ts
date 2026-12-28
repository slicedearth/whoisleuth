import { captureVisualEvidenceEnabled, layoutShortfall } from '../tools/playwright-execution-contract.mts';
import { openConsoleView } from './console-navigation';
import type { Page, Route } from '@playwright/test';

import { CLI_COMMANDS } from '../cli/command-reference.mts';
import { CASE_SCHEMA_VERSION } from '../packages/contracts/case-portability.mts';
import { caseRecord } from './case-test-fixtures';
import { ALLOWED_ORIGIN, expect, test } from './fixtures';
import { expectNoHorizontalOverflow, migrateLegacyBrowserData } from './helpers';
import { productionChunkPath } from './production-build';
import {
  beginBrowserInteractionReadiness,
  beginInteractionTransferProbe,
  installNavigationReadinessMark,
  isBrowserInteractionReadinessMarked,
  isNavigationReadinessMarked,
  readBrowserInteractionReadiness,
  readNavigationReadinessMark,
  readInteractionRuntimeProbe,
  resetInteractionRuntimeProbe,
} from './performance-sampling.ts';

const CASES_KEY = 'whois-rdap-cases-v1';

test('a failed opening action preserves an already loaded panel and does not repeat the action', async ({ page }, testInfo) => {
  await page.goto('/demo#case-practice');
  const practice = page.getByRole('region', { name: 'Practise a case review', exact: true });
  await expect(practice).toBeVisible();
  await page.evaluate(() => {
    const original = HTMLElement.prototype.focus;
    let calls = 0;
    Object.defineProperty(window, '__openingActionCalls', { get: () => calls });
    HTMLElement.prototype.focus = function (...args) {
      if (this.id === 'case-practice-title' && ++calls === 1) throw new Error('private opening-action sentinel');
      return original.apply(this, args);
    };
  });
  await practice.getByRole('button', { name: 'Discard practice and restart', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'This section loaded, but its opening action could not finish.' })).toBeVisible();
  await expect(practice).toBeVisible();
  await expect(practice.locator('xpath=ancestor::*[@data-deferred-state][1]')).toHaveAttribute('data-deferred-state', 'ready');
  const label = practice.locator('form[data-recovery-form="evidence-pin"]').getByLabel('Label', { exact: true });
  await label.fill('The loaded form is still usable');
  await expect(label).toHaveValue('The loaded form is still usable');
  for (const [theme, width] of [['light', 320], ['dark', 1280]] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await expectNoHorizontalOverflow(page);
    if (captureVisualEvidenceEnabled()) { await page.screenshot({ path: testInfo.outputPath(`opening-action-${theme}-${width}.png`), fullPage: true }); }
  }
  expect(await page.evaluate(() => (window as unknown as { __openingActionCalls: number }).__openingActionCalls)).toBe(1);
  await expect(page.locator('body')).not.toContainText('private opening-action sentinel');
  await expect(page.getByRole('button', { name: 'Reload page', exact: true })).toHaveCount(0);
  await practice.getByRole('button', { name: 'Discard practice and restart', exact: true }).click();
  await expect(practice.getByRole('heading', { name: 'Practise a case review', exact: true })).toBeFocused();
  await expect(label).toHaveValue('');
  await expect(page.getByText('This section loaded, but its opening action could not finish.', { exact: false })).toHaveCount(0);
});

function isChunk(route: Route, pathname: string): boolean {
  const url = new URL(route.request().url());
  return url.origin === ALLOWED_ORIGIN && url.pathname === pathname;
}

function failModule(route: Route): Promise<void> {
  return route.fulfill({ status: 200, contentType: 'text/javascript', body: 'throw new Error("Synthetic deferred module failure");' });
}

async function failChunkOnce(page: Page, pathname: string): Promise<() => number> {
  let requestCount = 0;
  await page.route('**/*', async (route) => {
    if (!isChunk(route, pathname)) {
      await route.fallback();
      return;
    }
    requestCount += 1;
    if (requestCount === 1) {
      await failModule(route);
      return;
    }
    await route.fallback();
  });
  return () => requestCount;
}

async function waitForAnimationFrames(page: Page, count = 3): Promise<void> {
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    throw new TypeError('The animation-frame control must remain between one and ten frames.');
  }
  await page.evaluate(async (frameCount) => new Promise<void>((resolve) => {
    let remaining = frameCount;
    const next = (): void => {
      remaining -= 1;
      if (remaining === 0) resolve();
      else requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }), count);
}

test('interaction observations exclude setup and retain movement before the driver reads readiness', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const original = PerformanceObserver;
    const callbacks = new Map<string, PerformanceObserverCallback>();
    const scope = window as typeof window & {
      emitInteractionEntries?: (type: string, entries: readonly object[]) => void;
      restoreInteractionObserver?: () => void;
    };
    class ControlledObserver {
      static supportedEntryTypes = ['longtask', 'layout-shift'];
      constructor(private callback: PerformanceObserverCallback) {}
      observe(options: PerformanceObserverInit) { callbacks.set(options.type!, this.callback); }
      disconnect() {}
    }
    Object.defineProperty(window, 'PerformanceObserver', { configurable: true, value: ControlledObserver });
    scope.emitInteractionEntries = (type, entries) => {
      const callback = callbacks.get(type);
      if (!callback) throw new Error(`No observer installed for ${type}.`);
      callback({ getEntries: () => entries } as unknown as PerformanceObserverEntryList, {} as PerformanceObserver);
    };
    scope.restoreInteractionObserver = () => {
      Object.defineProperty(window, 'PerformanceObserver', { configurable: true, value: original });
    };
  });
  try {
    await page.evaluate(resetInteractionRuntimeProbe);
    await page.evaluate(() => {
      const scope = window as typeof window & {
        __whoisleuthInteractionReadiness?: { startedAt: number | null; readyAt: number | null };
        emitInteractionEntries: (type: string, entries: readonly object[]) => void;
      };
      // Already-delivered setup and delayed delivery of pre-input records must
      // both be excluded; the task containing input is clipped at the event.
      scope.emitInteractionEntries('layout-shift', [{ startTime: 50, value: 0.2 }]);
      scope.__whoisleuthInteractionReadiness = { startedAt: 100, readyAt: null };
      scope.emitInteractionEntries('longtask', [{ startTime: 20, duration: 60 }, { startTime: 80, duration: 50 }]);
      scope.emitInteractionEntries('layout-shift', [{ startTime: 50, value: 0.2 }, { startTime: 110, value: 0.004 }]);
      scope.__whoisleuthInteractionReadiness.readyAt = 150;
      scope.emitInteractionEntries('layout-shift', [
        { startTime: 120, value: 0.002 },
        { startTime: 130, value: 0.007, hadRecentInput: true },
        { startTime: 160, value: 0.003, hadRecentInput: true },
        { startTime: 200, value: 0.005, hadRecentInput: false },
      ]);
    });
    expect(await readInteractionRuntimeProbe(page)).toEqual({
      longTaskSupported: true, longTaskCount: 1, longTaskTotalMs: 30,
      layoutShiftSupported: true, layoutShiftCount: 3, layoutShiftScore: 0.011,
      transitionLayoutShiftCount: 3, transitionLayoutShiftScore: 0.013,
      residualLayoutShiftCount: 2, residualLayoutShiftScore: 0.008,
    });
  } finally {
    await page.evaluate(() => (window as typeof window & { restoreInteractionObserver: () => void }).restoreInteractionObserver());
  }
});

test('interaction transfer excludes earlier requests that finish during activation', async ({ page }) => {
  let releaseEarlier = () => {};
  let markRequested = () => {};
  const earlierHeld = new Promise<void>((resolve) => { releaseEarlier = resolve; });
  const earlierRequested = new Promise<void>((resolve) => { markRequested = resolve; });
  const earlierBody = `/*${'x'.repeat(64 * 1024)}*/`;
  await page.route('**/interaction-transfer-fixture/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    if (name === 'earlier.js') {
      markRequested();
      await earlierHeld;
      await route.fulfill({ contentType: 'text/javascript', body: earlierBody });
    } else if (name === 'current.js') {
      await route.fulfill({ contentType: 'text/javascript', body: 'void 0;' });
    } else if (name === 'current.css') {
      await route.fulfill({ contentType: 'text/css', body: 'button { min-height: 44px; }' });
    } else {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><title>Transfer fixture</title><button>Load interaction assets</button></html>' });
    }
  });
  await page.goto('/interaction-transfer-fixture/');
  await page.evaluate(() => {
    const earlier = document.createElement('script');
    earlier.src = './earlier.js';
    earlier.onload = () => { document.documentElement.dataset.earlierLoaded = 'true'; };
    document.head.append(earlier);
    document.querySelector('button')!.onclick = () => {
      const script = document.createElement('script');
      script.src = './current.js';
      const style = document.createElement('link');
      style.rel = 'stylesheet';
      style.href = './current.css';
      let loaded = 0;
      const ready = () => { if (++loaded === 2) document.querySelector('button')!.textContent = 'Interaction assets loaded'; };
      script.onload = ready;
      style.onload = ready;
      document.head.append(script, style);
    };
  });
  await earlierRequested;
  const probe = await beginInteractionTransferProbe(page);
  try {
    releaseEarlier();
    await page.getByRole('button', { name: 'Load interaction assets', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-earlier-loaded', 'true');
    await expect(page.getByRole('button', { name: 'Interaction assets loaded', exact: true })).toBeVisible();
    const measured = await probe.close();
    expect(measured.completedAssetRequestCount).toBe(2);
    expect(measured.assetEncodedTransferBytes).toBeGreaterThan(0);
    expect(measured.assetEncodedTransferBytes).toBeLessThan(earlierBody.length);
    expect(await probe.close()).toEqual(measured);
  } finally {
    releaseEarlier();
    await probe.close();
  }
});

test('CLI navigation readiness waits for working client-side filtering', async ({ page }) => {
  const heading = 'CLI command reference';
  await page.setViewportSize({ width: 393, height: 852 });
  let releaseScripts = () => {};
  const scriptsReleased = new Promise<void>((resolve) => { releaseScripts = resolve; });
  let heldScriptCount = 0;

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ALLOWED_ORIGIN
      || request.resourceType() !== 'script'
      || !url.pathname.startsWith('/_app/')) {
      await route.fallback();
      return;
    }
    heldScriptCount += 1;
    await scriptsReleased;
    await route.fallback();
  });

  await installNavigationReadinessMark(page, [
    { selector: 'h1', exactText: heading },
    { selector: '.filters input[type="search"]', requireEnabled: true },
    { selector: '[data-testid="public-cli-catalogue"][data-client-ready="true"]' },
  ]);

  try {
    await page.goto('/cli/commands', { waitUntil: 'commit' });
    await expect.poll(() => heldScriptCount, {
      message: 'waiting for at least one application script to be held',
      timeout: 5_000,
    }).toBeGreaterThan(0);
    const catalogue = page.getByTestId('public-cli-catalogue');
    const search = catalogue.getByRole('searchbox', { name: 'Search commands' });
    const status = catalogue.getByRole('status');
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(search).toBeVisible();
    await expect(search).toBeDisabled();
    const filters = catalogue.getByRole('button', { name: 'Filters', exact: true });
    await expect(filters).toBeDisabled();
    await expect(filters).toHaveAttribute('aria-expanded', 'false');
    const extraControls = catalogue.locator('#command-extra-filters').locator('select, input');
    await expect(extraControls).toHaveCount(5);
    for (const control of await extraControls.all()) {
      await expect(control).toBeDisabled();
      await expect(control).toBeHidden();
    }
    await expect(catalogue.locator('article[data-command="workflow-plan"]').getByRole('link')).toHaveAttribute('href', '#command-workflow-plan');
    await expect(catalogue).toHaveAttribute('data-client-ready', 'false');
    await waitForAnimationFrames(page);
    expect(await isNavigationReadinessMarked(page)).toBe(false);

    // Prerendered controls cannot accept edits that hydration would overwrite.
    await expect(status).toHaveText(`Showing ${CLI_COMMANDS.length} of ${CLI_COMMANDS.length} commands.`);
    expect(await isNavigationReadinessMarked(page)).toBe(false);

    releaseScripts();
    await page.waitForLoadState('domcontentloaded', { timeout: 10_000 });
    await expect.poll(() => isNavigationReadinessMarked(page), {
      message: 'waiting for client-owned CLI readiness after releasing scripts',
      timeout: 5_000,
    }).toBe(true);
    expect(await readNavigationReadinessMark(page)).toBeGreaterThan(0);
    await expect(catalogue).toHaveAttribute('data-client-ready', 'true');
    await expect(search).toBeEnabled();
    await filters.click();
    await expect(catalogue.getByRole('combobox', { name: 'Group', exact: true })).toBeEnabled();
    await expect(catalogue.getByRole('combobox', { name: 'Mode', exact: true })).toBeEnabled();
    await expect(catalogue.getByRole('checkbox', { name: 'Common commands only', exact: true })).toBeEnabled();
    await filters.click();

    await search.fill('');
    await search.focus();
    await page.keyboard.type('workflow-plan');
    await expect(search).toBeFocused();
    await expect(status).toHaveText(`Showing 1 of ${CLI_COMMANDS.length} commands.`);
    const command = catalogue.locator('article[data-command="workflow-plan"]');
    const open = command.locator(':scope > .command-row > a');
    await expect(open).toBeEnabled();
    await open.focus();
    await page.keyboard.press('Enter');
    const workspace = catalogue.locator('article[data-command-detail="workflow-plan"]');
    await expect(workspace).toBeFocused();
    await workspace.getByRole('link', { name: /Back to 1 filtered command/u }).click();
    await expect(open).toBeFocused();
    await expectNoHorizontalOverflow(page);
    expect(heldScriptCount).toBeGreaterThan(0);
  } finally {
    releaseScripts();
  }
});

test('Case readiness cannot complete while its selected workspace is held', async ({ page }) => {
  const caseId = 'held-response-preparation';
  const chunkPath = productionChunkPath('src/lib/components/CaseDetail.svelte');
  let releaseChunk = () => {};
  const chunkReleased = new Promise<void>((resolve) => { releaseChunk = resolve; });
  let requestSeen = false;

  await page.route('**/*', async (route) => {
    if (!isChunk(route, chunkPath)) {
      await route.fallback();
      return;
    }
    if (!requestSeen) {
      requestSeen = true;
    }
    await chunkReleased;
    await route.fallback();
  });

  try {
    await migrateLegacyBrowserData(page, {
      [CASES_KEY]: {
        version: CASE_SCHEMA_VERSION,
        cases: [caseRecord({ id: caseId, domain: 'held-response.example.test' })],
      },
    }, { clearStorage: true, destination: '/monitor?view=cases' });
    const caseHeading = page.locator(`#case-head-${caseId}`);
    const detail = page.locator(`[data-case-detail="${caseId}"]`);
    await expect(caseHeading).toBeVisible();
    await expect.poll(() => requestSeen, {
      message: 'waiting for the Case response module request to be held',
      timeout: 5_000,
    }).toBe(true);

    await beginBrowserInteractionReadiness(page, {
      start: { event: 'click', selector: `#case-head-${caseId}` },
      targets: [
        { selector: `[data-case-detail="${caseId}"]` },
        { selector: '.case-sections a[aria-current="page"]', requireEnabled: true },
        { selector: '[aria-label="Retained Case records"]' },
      ],
    });
    await caseHeading.click();
    await expect(page).toHaveURL(`/cases?case=${caseId}`);
    await expect(detail).toHaveCount(0);
    await waitForAnimationFrames(page);
    expect(await isBrowserInteractionReadinessMarked(page)).toBe(false);

    await expect(page.getByText('Opening case…', { exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Case sections' })).toHaveCount(0);
    await waitForAnimationFrames(page);
    expect(await isBrowserInteractionReadinessMarked(page)).toBe(false);

    releaseChunk();
    await expect.poll(() => isBrowserInteractionReadinessMarked(page), {
      message: 'waiting for Case preparation readiness after releasing its workspace',
      timeout: 5_000,
    }).toBe(true);
    expect((await readBrowserInteractionReadiness(page)).browserReadyMs).toBeGreaterThan(0);
    await expect(detail).toBeVisible();
    const response = detail.getByRole('navigation', { name: 'Case sections' }).getByRole('link', { name: 'Response', exact: true });
    await response.click();
    await expect(detail.getByRole('textbox', { name: 'Recipient or owner', exact: true })).toBeEnabled();
    await expectNoHorizontalOverflow(page);
  } finally {
    releaseChunk();
  }
});

test('a pending protected module reaches a terminal reload state and ignores late completion', async ({ page }) => {
  test.slow();
  const chunkPath = productionChunkPath('src/lib/components/RetainedEvidenceGallery.svelte');
  let releaseChunk = () => {};
  let markRequested = () => {};
  const requested = new Promise<void>((resolve) => { markRequested = resolve; });
  const held = new Promise<void>((resolve) => { releaseChunk = resolve; });
  let requestSeen = false;

  await page.route('**/*', async (route) => {
    if (!isChunk(route, chunkPath)) {
      await route.fallback();
      return;
    }
    if (!requestSeen) {
      requestSeen = true;
      markRequested();
    }
    await held;
    const response = await route.fetch({ maxRedirects: 0 });
    const body = await response.text();
    await route.fulfill({
      response,
      body: `globalThis.__whoisleuthLateDeferredChunkEvaluated = true;\n${body}`,
    });
  });

  await page.goto('/monitor');
  await openConsoleView(page, 'relationships');
  await requested;
  const placeholder = page.locator('[data-deferred-placeholder="workspace"]').first();
  await expect(placeholder).toBeVisible();
  // The reserved size and the box that the browser reports are separate facts. Only the second one can be rounded.
  await expect(placeholder).toHaveCSS('min-block-size', '220px');
  expect(layoutShortfall((await placeholder.boundingBox())?.height, 220), 'CSS pixels missing from the reserved height').toBe(0);

  const unavailable = page.getByRole('alert').filter({
    hasText: 'The retained gallery could not be displayed. Saved evidence has not changed.',
  });
  await expect(unavailable).toBeVisible({ timeout: 7_000 });
  const surface = unavailable.locator('..');
  await expect(surface).toHaveAttribute('data-deferred-state', 'unavailable');
  await expect(surface).toHaveAttribute('aria-busy', 'false');
  await expect(unavailable.getByRole('button', { name: 'Reload page' })).toBeVisible();

  releaseChunk();
  await page.waitForFunction(() => Reflect.get(globalThis, '__whoisleuthLateDeferredChunkEvaluated') === true);
  await expect(surface).toHaveAttribute('data-deferred-state', 'unavailable');
  await expect(unavailable.getByRole('button', { name: 'Reload page' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

for (const navigation of ['back', 'back-forward', 'back-forward-back', 'another command', 'another page'] as const) {
  test(`late CLI catalogue completion respects navigation to ${navigation}`, async ({ page }) => {
    const chunkPath = productionChunkPath('src/lib/generated/public-cli-catalogue.ts');
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let heldRequests = 0;
    await page.route('**/*', async (route) => {
      if (!isChunk(route, chunkPath)) { await route.fallback(); return; }
      heldRequests += 1;
      await held;
      const response = await route.fetch({ maxRedirects: 0 });
      await route.fulfill({ response, body: `${await response.text()}\nglobalThis.__cliSelectionModuleEvaluated = true;` });
    });
    try {
      await page.goto('/cli/commands#commands');
      const catalogue = page.getByTestId('public-cli-catalogue');
      await expect(catalogue).toHaveAttribute('data-client-ready', 'true');
      await catalogue.locator('article[data-command="commands"] .command-open').click();
      await expect(page).toHaveURL('/cli/commands#command-commands');
      await expect.poll(() => heldRequests).toBe(1);
      await expect(catalogue.locator('[data-command-detail]')).toHaveCount(0);
      if (navigation.startsWith('back')) {
        await page.goBack();
        await expect(page).toHaveURL('/cli/commands#commands');
        if (navigation !== 'back') {
          await page.goForward();
          await expect(page).toHaveURL('/cli/commands#command-commands');
          if (navigation === 'back-forward-back') {
            await page.goBack();
            await expect(page).toHaveURL('/cli/commands#commands');
          }
        }
      } else if (navigation === 'another command') {
        await catalogue.locator('article[data-command="doctor"] .command-open').click();
        await expect(page).toHaveURL('/cli/commands#command-doctor');
      } else {
        await page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'Resources', exact: true }).click();
        await expect(page).toHaveURL('/resources');
        await expect(page.getByRole('heading', { name: 'What are you working with?' })).toBeVisible();
      }
      const focusBeforeRelease = await page.evaluateHandle(() => document.activeElement);
      release();
      await page.waitForFunction(() => Reflect.get(globalThis, '__cliSelectionModuleEvaluated') === true);
      await waitForAnimationFrames(page);
      if (navigation === 'another command' || navigation === 'back-forward') {
        const id = navigation === 'another command' ? 'doctor' : 'commands';
        await expect(catalogue.locator(`[data-command-detail="${id}"]`)).toBeFocused();
        await expect(catalogue.locator('[data-command-detail]')).toHaveCount(1);
        await expect(page).toHaveURL(`/cli/commands#command-${id}`);
      } else {
        await expect(page.locator('[data-command-detail]')).toHaveCount(0);
        await expect(page).toHaveURL(navigation.startsWith('back') ? '/cli/commands#commands' : '/resources');
        expect(await page.evaluate((previous) => document.activeElement === previous, focusBeforeRelease)).toBe(true);
      }
      if (navigation === 'back') {
        await page.goForward();
        await expect(catalogue.locator('[data-command-detail="commands"]')).toBeVisible();
        await expect(page).toHaveURL('/cli/commands#command-commands');
      }
      expect(heldRequests).toBe(1);
      await focusBeforeRelease.dispose();
    } finally { release(); }
  });
}

test('a cached CLI module failure recovers only after the accessible reload action', async ({ page }) => {
  const chunkPath = productionChunkPath('src/lib/generated/public-cli-catalogue.ts');
  const requestCount = await failChunkOnce(page, chunkPath);

  await page.goto('/cli/commands#command-commands');
  const alert = page.getByRole('alert').filter({ hasText: 'Command details are unavailable.' });
  await expect(alert).toBeVisible();
  const command = page.locator('article[data-command="commands"]');
  await expect(command.locator(':scope > .command-row > a')).toHaveAttribute('aria-disabled', 'true');
  await expect(page).toHaveURL('/cli/commands#command-commands');

  await alert.getByRole('button', { name: 'Reload page' }).click();
  const workspace = page.locator('article[data-command-detail="commands"]');
  await expect(workspace.locator('.command-detail')).toBeVisible();
  await expect(page).toHaveURL('/cli/commands#command-commands');
  expect(requestCount()).toBe(2);
  await expectNoHorizontalOverflow(page);
});

test('public examples and demo stages terminate failed module activation with reload recovery', async ({ page }) => {
  const examplesChunk = productionChunkPath('src/lib/generated/public-example-outputs/case-handoff.ts');
  const exampleRequests = await failChunkOnce(page, examplesChunk);
  let releaseScripts = () => {};
  const scriptsReleased = new Promise<void>((resolve) => { releaseScripts = resolve; });
  let heldScripts = 0;
  await page.route('**/_app/**', async (route) => {
    if (route.request().resourceType() === 'script') {
      heldScripts += 1;
      await scriptsReleased;
    }
    await route.fallback();
  });
  const gallery = page.getByTestId('public-example-gallery');
  const example = page.locator('article[data-example="case-handoff"]');
  const exampleButton = example.locator(':scope > button');
  try {
    await page.goto('/examples', { waitUntil: 'commit' });
    await expect.poll(() => heldScripts).toBeGreaterThan(0);
    await expect(gallery.getByRole('heading', { name: 'Open a fictional example' })).toBeVisible();
    await expect(gallery.getByRole('combobox', { name: 'Example type', exact: true })).toBeDisabled();
    await expect(gallery.getByRole('combobox', { name: 'Format', exact: true })).toBeDisabled();
    await expect(exampleButton).toBeDisabled();
    expect(exampleRequests()).toBe(0);
  } finally {
    releaseScripts();
  }
  await expect(gallery.getByRole('combobox', { name: 'Example type', exact: true })).toBeEnabled();
  await expect(gallery.getByRole('combobox', { name: 'Format', exact: true })).toBeEnabled();
  await expect(exampleButton).toBeEnabled();
  await exampleButton.focus();
  await expect(exampleButton).toBeFocused();
  await page.keyboard.press('Enter');
  const examplesAlert = page.getByRole('alert').filter({ hasText: 'The fictional example is unavailable.' });
  await expect(examplesAlert).toBeVisible();
  await expect(examplesAlert.getByRole('button', { name: 'Reload page' })).toBeVisible();
  await expect(exampleButton).toBeDisabled();
  expect(exampleRequests()).toBe(1);

  const demoChunk = productionChunkPath('src/lib/components/demo-stages/brands.ts');
  let failStage = true;
  let failedStageRequests = 0;
  // Focus and pointer movement can preload the module before activation.
  // Hold the fault through activation, not just the first speculative request.
  await page.route(url => url.origin === ALLOWED_ORIGIN && url.pathname === demoChunk, async (route) => {
    if (!failStage) return route.fallback();
    failedStageRequests++;
    await failModule(route);
  });
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Begin with Brands' }).click();
  const workspace = page.getByRole('region', { name: 'Brands demo workspace' });
  await expect(workspace.getByRole('alert')).toContainText('This part of the demo could not be loaded.');
  await expect(workspace).toHaveAttribute('aria-busy', 'false');
  expect(failedStageRequests).toBeGreaterThan(0);

  failStage = false;
  await workspace.getByRole('button', { name: 'Reload page', exact: true }).click();
  await expect(workspace.getByRole('heading', { name: 'Define the official identity', exact: true })).toBeVisible();
  await expect(workspace.getByRole('alert')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('a delayed demo stage leaves the step picker in control after keyboard use', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const chunk = productionChunkPath('src/lib/components/demo-stages/brands.ts');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(url => url.origin === ALLOWED_ORIGIN && url.pathname === chunk, async route => {
    await gate;
    await route.fallback();
  });
  const workspace = page.locator('#demo-workspace');
  const steps = page.getByRole('button', { name: 'All steps', exact: true });
  try {
    await page.goto('/demo');
    await page.getByRole('button', { name: 'Begin with Brands' }).click();
    await expect(workspace).toHaveAttribute('aria-busy', 'true');
    await steps.press('Enter');
    await expect(steps).toHaveAttribute('aria-expanded', 'true');
    await steps.press('Enter');
    await expect(steps).toHaveAttribute('aria-expanded', 'false');
    await expect(steps).toBeFocused();
  } finally {
    release();
  }
  await expect(workspace.getByRole('heading', { name: 'Define the official identity' })).toBeVisible();
  await expect(workspace).toHaveAttribute('aria-busy', 'false');
  await expect(steps).toBeFocused();
  await expect(steps).toBeInViewport({ ratio: 1 });
  await expect(workspace.getByRole('button', { name: 'Use profile' })).toBeInViewport({ ratio: 1 });
});
