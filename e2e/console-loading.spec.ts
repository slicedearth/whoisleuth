import { performance as hostPerformance } from 'node:perf_hooks';
import { expect, test } from './fixtures';
import type { CDPSession, Page, TestInfo } from '@playwright/test';
import { currentBrandProfileBrowserStore, currentBrowserLocalDocument, expectNoHorizontalOverflow, migrateLegacyBrowserData, readBrowserLocalCollection } from './helpers';
import { populatedReviewProfiles } from '../test/populated-review-inbox-fixture.mts';
import { buildLocalAnalystReviewProjection } from '../frontend/src/lib/analysis/analyst-review-local-projections.ts';
import { emptyAnalystReviewStateStore, setAnalystReviewDecision } from '../packages/monitoring/analyst-review-state.mts';
import { LEGACY_ANALYST_REVIEW_STATE_KEY, LEGACY_PROFILES_KEY } from '../frontend/src/lib/browser-local-data-contract.ts';
import {
  PERFORMANCE_SAMPLE_COUNT,
  PERFORMANCE_TIMING_POLICY,
  installNavigationReadinessMark,
  performanceMeasurementContext,
  performanceSampleMedian,
  summarizePerformanceTimings,
  readNavigationReadinessMark,
  resetPerformanceSampleState,
  type BrowserReadinessTarget,
  type PerformanceMeasurementContext,
} from './performance-sampling.ts';

type ConsoleRoute = Readonly<{
  path: '/lookup' | '/monitor' | '/cli/commands';
  heading: 'Lookup' | 'Review inbox' | 'CLI command reference';
  readyControl: 'lookup-input' | 'monitor-inbox' | 'cli-search';
  readinessTargets: readonly BrowserReadinessTarget[];
  workload?: 'populated_review_inbox';
  budget: Readonly<{
    layoutShiftScore: number;
  }>;
}>;

type RuntimeProbe = Readonly<{
  longTaskSupported: boolean;
  longTaskCount: number;
  longTaskTotalMs: number;
  layoutShiftSupported: boolean;
  layoutShiftCount: number;
  layoutShiftScore: number;
  layoutShiftElements: readonly string[];
  firstContentfulPaintMs: number | null;
  domContentLoadedMs: number | null;
  loadEventMs: number | null;
}>;

type ConsoleLoadingMeasurement = RuntimeProbe & Readonly<{
  schema: 'whoisleuth.console-loading-measurement';
  version: 4;
  mode: 'authenticated_local_chromium_cold_load';
  readinessClock: 'navigation_start_to_animation_frame';
  path: ConsoleRoute['path'];
  workload?: ConsoleRoute['workload'];
  budget: ConsoleRoute['budget'];
  transferPolicy: 'observational';
  timingPolicy: typeof PERFORMANCE_TIMING_POLICY;
  execution: PerformanceMeasurementContext;
  encodedTransferBytes: number;
  completedRequestCount: number;
  usableMs: number;
  hostReadyMs: number;
  limitations: readonly string[];
}>;

type ConsoleLoadingSampleSet = Readonly<{
  schema: 'whoisleuth.console-loading-sample-set';
  version: 4;
  mode: 'authenticated_local_chromium_repeated_cold_load';
  path: ConsoleRoute['path'];
  workload?: ConsoleRoute['workload'];
  budget: ConsoleRoute['budget'];
  transferPolicy: 'observational';
  timingPolicy: typeof PERFORMANCE_TIMING_POLICY;
  execution: PerformanceMeasurementContext;
  sampleCount: number;
  usableMsMedian: number;
  usableMsMaximum: number;
  hostReadyMsMedian: number;
  hostReadyMsMaximum: number;
  encodedTransferBytesMedian: number;
  encodedTransferBytesMaximum: number;
  longTaskTotalMsMedian: number;
  longTaskTotalMsMaximum: number;
  samples: readonly ConsoleLoadingMeasurement[];
  limitations: readonly string[];
}>;

const monitorRoute: ConsoleRoute = Object.freeze({
  path: '/monitor',
  heading: 'Review inbox',
  readyControl: 'monitor-inbox',
  readinessTargets: Object.freeze([
    Object.freeze({ selector: 'h1', exactText: 'Review inbox' }),
    Object.freeze({ selector: '#tab-inbox', requireEnabled: true }),
  ]),
  // The compact empty inbox may move the footer as local reads settle;
  // primary navigation must remain stable. Retain the existing layout limit.
  budget: Object.freeze({ layoutShiftScore: 0.025 }),
});

const routes: readonly ConsoleRoute[] = Object.freeze([
  // Lookup and Monitor render their declared targets only after the protected
  // session and browser-local workspace gates complete in the client. The
  // public CLI route is prerendered, so it also requires its component-owned
  // initialisation signal to exclude enabled but inert static controls.
  Object.freeze({
    path: '/lookup',
    heading: 'Lookup',
    readyControl: 'lookup-input',
    readinessTargets: Object.freeze([
      Object.freeze({ selector: 'h1', exactText: 'Lookup' }),
      Object.freeze({ selector: '#query', requireEnabled: true }),
    ]),
    budget: Object.freeze({ layoutShiftScore: 0.01 }),
  }),
  monitorRoute,
  Object.freeze({
    ...monitorRoute,
    workload: 'populated_review_inbox',
    readinessTargets: Object.freeze([
      ...monitorRoute.readinessTargets,
      Object.freeze({ selector: '.admission-warning .warning' }),
    ]),
  }),
  Object.freeze({
    path: '/cli/commands',
    heading: 'CLI command reference',
    readyControl: 'cli-search',
    readinessTargets: Object.freeze([
      Object.freeze({ selector: 'h1', exactText: 'CLI command reference' }),
      Object.freeze({ selector: '.filters input[type="search"]', requireEnabled: true }),
      Object.freeze({ selector: '[data-testid="public-cli-catalogue"][data-client-ready="true"]' }),
    ]),
    budget: Object.freeze({ layoutShiftScore: 0.01 }),
  }),
]);

async function preparePopulatedReviewStorage(page: Page) {
  // Keep the scenario recent without replacing the browser's timing APIs.
  const now = new Date().toISOString();
  const profiles = populatedReviewProfiles(now);
  const items = buildLocalAnalystReviewProjection({ profiles }, now).items;
  const decisions = items.slice(0, 250).reduce((state, item) => setAnalystReviewDecision(state, item, {
    disposition: 'resolved', rationale: 'Reviewed this retained planned change.', reviewedAt: now,
  }), emptyAnalystReviewStateStore());
  expect(decisions.records).toHaveLength(250);
  const entries = {
    [LEGACY_PROFILES_KEY]: currentBrandProfileBrowserStore(profiles),
    [LEGACY_ANALYST_REVIEW_STATE_KEY]: currentBrowserLocalDocument('analyst_review_state', decisions),
  };
  return async () => {
    // Migrate the synthetic fixture outside the measured navigation. Each
    // sample then starts with saved IndexedDB data and a cleared HTTP cache.
    await migrateLegacyBrowserData(page, entries, { destination: '/dashboard' });
    await Promise.all([
      readBrowserLocalCollection(page, 'brand_profiles', { minimumRecords: profiles.length }),
      readBrowserLocalCollection(page, 'analyst_review_state', { minimumRecords: decisions.records.length }),
    ]);
    const attention = page.getByRole('region', { name: 'Attention needed', exact: true });
    await expect(attention.getByText(/review counts do not cover omitted items/iu)).toBeVisible();
    await page.goto('/robots.txt');
    const session = await page.context().newCDPSession(page);
    try { await session.send('Network.clearBrowserCache'); } finally { await session.detach(); }
  };
}

function numberField(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function attachTransferProbe(session: CDPSession) {
  let encodedTransferBytes = 0;
  let completedRequestCount = 0;
  session.on('Network.loadingFinished', (payload) => {
    const record = payload as Record<string, unknown>;
    const bytes = numberField(record.encodedDataLength);
    if (bytes === null) return;
    encodedTransferBytes += bytes;
    completedRequestCount += 1;
  });
  return () => ({ encodedTransferBytes, completedRequestCount });
}

async function installMainThreadProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = globalThis as typeof globalThis & {
      __whoisleuthLoadingRuntime?: {
        longTaskSupported: boolean;
        longTaskCount: number;
        longTaskTotalMs: number;
        layoutShiftSupported: boolean;
        layoutShiftCount: number;
        layoutShiftScore: number;
        layoutShiftElements: string[];
      };
    };
    const probe = scope.__whoisleuthLoadingRuntime = {
      longTaskSupported: false as boolean,
      longTaskCount: 0,
      longTaskTotalMs: 0,
      layoutShiftSupported: false as boolean,
      layoutShiftCount: 0,
      layoutShiftScore: 0,
      layoutShiftElements: [] as string[],
    };
    if (typeof PerformanceObserver === 'undefined') return;
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      probe.longTaskSupported = true;
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          probe.longTaskCount += 1;
          probe.longTaskTotalMs += entry.duration;
        }
      });
      observer.observe({ type: 'longtask', buffered: true });
    }
    if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
      probe.layoutShiftSupported = true;
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          hadRecentInput?: boolean; value?: number; sources?: readonly { node: Node | null }[];
        };
          if (shift.hadRecentInput || typeof shift.value !== 'number') continue;
          probe.layoutShiftCount += 1;
          probe.layoutShiftScore += shift.value;
        for (const { node } of shift.sources ?? []) {
          if (probe.layoutShiftElements.length >= 8) break;
          if (!(node instanceof Element)) continue;
          const tag = node.closest('footer, header, nav')?.tagName ?? node.tagName;
          if (!probe.layoutShiftElements.includes(tag)) probe.layoutShiftElements.push(tag);
        }
        }
      });
      observer.observe({ type: 'layout-shift', buffered: true });
    }
  });
}

async function browserRuntimeProbe(page: Page): Promise<RuntimeProbe> {
  return page.evaluate(() => {
    const scope = globalThis as typeof globalThis & {
      __whoisleuthLoadingRuntime?: {
        longTaskSupported: boolean;
        longTaskCount: number;
        longTaskTotalMs: number;
        layoutShiftSupported: boolean;
        layoutShiftCount: number;
        layoutShiftScore: number;
        layoutShiftElements: string[];
      };
    };
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const paint = performance.getEntriesByName('first-contentful-paint')[0];
    return {
      longTaskSupported: scope.__whoisleuthLoadingRuntime?.longTaskSupported ?? false,
      longTaskCount: scope.__whoisleuthLoadingRuntime?.longTaskCount ?? 0,
      longTaskTotalMs: Math.round((scope.__whoisleuthLoadingRuntime?.longTaskTotalMs ?? 0) * 100) / 100,
      layoutShiftSupported: scope.__whoisleuthLoadingRuntime?.layoutShiftSupported ?? false,
      layoutShiftCount: scope.__whoisleuthLoadingRuntime?.layoutShiftCount ?? 0,
      layoutShiftScore: Math.round((scope.__whoisleuthLoadingRuntime?.layoutShiftScore ?? 0) * 10_000) / 10_000,
      layoutShiftElements: scope.__whoisleuthLoadingRuntime?.layoutShiftElements ?? [],
      firstContentfulPaintMs: paint ? Math.round(paint.startTime * 100) / 100 : null,
      domContentLoadedMs: navigation ? Math.round(navigation.domContentLoadedEventEnd * 100) / 100 : null,
      loadEventMs: navigation ? Math.round(navigation.loadEventEnd * 100) / 100 : null,
    };
  });
}

async function measureConsoleRoute(
  page: Page,
  route: ConsoleRoute,
  testInfo: TestInfo,
  sample: number,
): Promise<ConsoleLoadingMeasurement> {
  const session = await page.context().newCDPSession(page);
  const transfer = attachTransferProbe(session);
  await session.send('Network.enable');
  try {
    const hostStartedAt = hostPerformance.now();
    await page.goto(route.path, { waitUntil: 'domcontentloaded' });
    const usableMs = await readNavigationReadinessMark(page);
    await page.getByRole('heading', { name: route.heading, exact: true }).waitFor();
    const readyControl = route.readyControl === 'lookup-input'
      ? page.getByRole('textbox', { name: 'Domain, IP address, ASN, or domain list' })
      : route.readyControl === 'monitor-inbox'
        ? page.getByRole('tab', { name: /^Inbox\b/u })
        : page.getByRole('searchbox', { name: 'Search commands' });
    await readyControl.waitFor();
    await expect(readyControl).toBeEnabled();
    if (route.workload) {
      const inbox = page.getByRole('region', { name: 'Review inbox', exact: true });
      await expect(inbox.getByText(/Showing 500 of 640 review items/u)).toBeVisible();
      await expect(inbox.getByRole('button', { name: 'Needs action 390', exact: true })).toBeVisible();
      await expect(inbox.getByRole('button', { name: 'Reviewed 110', exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
    const hostReadyMs = Math.round((hostPerformance.now() - hostStartedAt) * 100) / 100;
    await page.waitForLoadState('networkidle');
    const measurement: ConsoleLoadingMeasurement = Object.freeze({
      schema: 'whoisleuth.console-loading-measurement',
      version: 4,
      mode: 'authenticated_local_chromium_cold_load',
      readinessClock: 'navigation_start_to_animation_frame',
      path: route.path,
      ...(route.workload ? { workload: route.workload } : {}),
      budget: route.budget,
      transferPolicy: 'observational',
      timingPolicy: PERFORMANCE_TIMING_POLICY,
      execution: performanceMeasurementContext(page, testInfo),
      ...transfer(),
      usableMs,
      hostReadyMs,
      ...await browserRuntimeProbe(page),
      limitations: Object.freeze([
        'This is a local production-style server measurement, not production latency.',
        'The desktop Chromium result does not represent mobile hardware or visitor network conditions.',
        'Usable time is a browser-side navigation mark captured on the first animation frame where the route heading and primary control are ready; prerendered interactive surfaces also require a component-owned client initialisation signal.',
        'Host navigation, command and readiness-assertion duration is excluded from usable time and retained separately as hostReadyMs.',
        'The cold-load probe does not interact with the controls; separate browser scenarios verify their behaviour.',
        'Layout shift excludes entries associated with recent input, matching the browser CLS definition.',
        'Transfer is measured for review without a ceiling derived from a historical build. Build-input bounds, module isolation and layout checks remain independent.',
        'Elapsed time and long-task duration are observations for the recorded execution context, not universal performance guarantees or CI timing thresholds.',
      ]),
    });
    await testInfo.attach(`console-loading-${route.workload ?? route.path.slice(1)}-sample-${sample}.json`, {
      body: Buffer.from(`${JSON.stringify(measurement, null, 2)}\n`, 'utf8'),
      contentType: 'application/json',
    });
    process.stdout.write(`Console loading measurement: ${JSON.stringify(measurement)}\n`);
    return measurement;
  } finally {
    await session.detach();
  }
}

for (const route of routes) {
  test(`authenticated cold load for ${route.path}${route.workload ? ' with a populated workspace' : ''} preserves deterministic loading contracts`, async ({ page }, testInfo) => {
    const seed = route.workload ? await preparePopulatedReviewStorage(page) : null;
    await installMainThreadProbe(page);
    await installNavigationReadinessMark(page, route.readinessTargets);
    const measurements: ConsoleLoadingMeasurement[] = [];
    for (let sample = 1; sample <= PERFORMANCE_SAMPLE_COUNT; sample += 1) {
      await resetPerformanceSampleState(page);
      await seed?.();
      const measurement = await measureConsoleRoute(page, route, testInfo, sample);
      measurements.push(measurement);
      expect(measurement.completedRequestCount, 'the CDP transfer probe must observe the cold route load').toBeGreaterThan(0);
      expect(measurement.encodedTransferBytes).toBeGreaterThan(0);
      expect(measurement.usableMs).toBeGreaterThan(0);
      expect(measurement.longTaskSupported).toBe(true);
      expect(measurement.layoutShiftSupported).toBe(true);
      expect(measurement.layoutShiftScore).toBeLessThanOrEqual(route.budget.layoutShiftScore);
    }
    const sampleSet: ConsoleLoadingSampleSet = Object.freeze({
      schema: 'whoisleuth.console-loading-sample-set',
      version: 4,
      mode: 'authenticated_local_chromium_repeated_cold_load',
      path: route.path,
      ...(route.workload ? { workload: route.workload } : {}),
      budget: route.budget,
      transferPolicy: 'observational',
      timingPolicy: PERFORMANCE_TIMING_POLICY,
      execution: performanceMeasurementContext(page, testInfo),
      sampleCount: measurements.length,
      ...summarizePerformanceTimings(measurements),
      hostReadyMsMedian: performanceSampleMedian(measurements.map((measurement) => measurement.hostReadyMs)),
      hostReadyMsMaximum: Math.max(...measurements.map((measurement) => measurement.hostReadyMs)),
      encodedTransferBytesMedian: performanceSampleMedian(measurements.map((measurement) => measurement.encodedTransferBytes)),
      encodedTransferBytesMaximum: Math.max(...measurements.map((measurement) => measurement.encodedTransferBytes)),
      samples: Object.freeze([...measurements]),
      limitations: Object.freeze([
        seed
          ? 'Three cache-cleared samples start with the same synthetic IndexedDB workspace: 640 change windows and 250 retained review decisions. Fixture migration is outside the measured navigation.'
          : 'Three independently cache-cleared, browser-local-state-cleared samples retain their median and maximum for performance review.',
        'Samples share one Chromium and local server process; this reduces scheduler noise and is not a first-process cold-start claim.',
        'Browser readiness and host navigation/assertion duration remain separate observations; neither is converted into a host-derived acceptance limit.',
        'Compare repeated runs of the same workload under comparable conditions before attributing a timing difference to a code change.',
        'Every sample must record transfer and pass functional readiness and layout checks; the bounded test timeout still rejects hangs.',
      ]),
    });
    await testInfo.attach(`console-loading-${route.workload ?? route.path.slice(1)}-samples.json`, {
      body: Buffer.from(`${JSON.stringify(sampleSet, null, 2)}\n`, 'utf8'),
      contentType: 'application/json',
    });
    process.stdout.write(`Console loading sample set: ${JSON.stringify(sampleSet)}\n`);
  });
}
