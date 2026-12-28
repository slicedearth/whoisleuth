import type { Page, TestInfo } from '@playwright/test';
import path from 'node:path';

export const PLAYWRIGHT_FUNCTIONAL_PROJECT = 'chromium';
export const PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT = 'performance-measurement';
/** Every other project depends on this one, so a finished run always includes it. */
export const PLAYWRIGHT_SETUP_PROJECT = 'setup';

export const PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS = Object.freeze([
  'e2e/console-loading.spec.ts',
  'e2e/deferred-interactions.spec.ts',
] as const);

const PERFORMANCE_AUTHORITY_BASENAMES = PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS
  .map((file) => file.slice('e2e/'.length).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));

export const PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPEC_PATTERN = new RegExp(
  `(?:^|[/\\\\])(?:${PERFORMANCE_AUTHORITY_BASENAMES.join('|')})$`,
  'u',
);
export const PLAYWRIGHT_NETWORK_GUARD_ROUTE_PATTERN = '**/*';
export const PLAYWRIGHT_AUTOMATIC_GUARD_OPTIONS = Object.freeze({ auto: true as const });

/** Passing screenshots are review artefacts, not assertions. Failures always retain
 * the configured trace and screenshot independently of this opt-in gallery. */
export function captureVisualEvidenceEnabled(environment: NodeJS.ProcessEnv = process.env): boolean {
  const value = environment.WHOISLEUTH_E2E_VISUAL_EVIDENCE;
  if (value !== undefined && value !== '' && value !== '0' && value !== '1') {
    throw new TypeError('WHOISLEUTH_E2E_VISUAL_EVIDENCE must be 0 or 1.');
  }
  return value === '1';
}

/** Browsers lay out in fractions of a pixel. A box may report one sixty-fourth less than its declared size, and no more. */
const LAYOUT_ROUNDING_PX = 1 / 64;

/** How far a measured box falls short of its declared size, or 0 if only rounding separates them. A missing box is missing entirely. */
export function layoutShortfall(measured: number | null | undefined, declared: number): number {
  const shortfall = declared - (measured || 0);
  return shortfall <= LAYOUT_ROUNDING_PX ? 0 : shortfall;
}

/** Diagnostics retain build-asset paths only, never target URLs or queries. */
export function browserBuildAssetPath(value: string, origin: string): string | null {
  if (value.length > 2_048) return null;
  try {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password
      && /^\/_app\/immutable\/(?:chunks|nodes|entry|assets)\/[A-Za-z0-9_.-]+\.(?:js|css)$/u.test(url.pathname)
      ? url.pathname : null;
  } catch { return null; }
}

/** Only the synthetic policy document deliberately exercises native CSP denials. */
export function isPolicyFixtureDiagnostic(browser: string, type: string, text: string, messageUrl: string, pageUrl: string, origin: string): boolean {
  const fixture = `${origin}/__policy-fixture`;
  if (browser !== 'chromium' || type !== 'error' || pageUrl !== fixture || (messageUrl !== '' && messageUrl !== fixture)) return false;
  return /^The source list for the Content Security Policy directive '[a-z-]+' contains an invalid source: '[^\n]+'. It will be ignored\.$/u.test(text)
    || /^Executing inline (?:script|event handler) violates the following Content Security Policy directive '[^\n]+'. [^\n]+The action has been blocked\.$/u.test(text)
    || /^Ignoring duplicate Content-Security-Policy directive '[a-z-]+'\.$/u.test(text);
}

/** Edge opens a browser-owned downloads panel alongside the application. */
export function isEdgeDownloadsPreloadDiagnostic(
  browserName: string, type: string, text: string,
  location: Readonly<{ url: string; lineNumber: number; columnNumber: number }>, pageUrl: string,
): boolean {
  const panel = 'edge://downloads-hub/';
  return browserName === 'chromium' && type === 'warning' && pageUrl === panel && location.url === panel
    && location.lineNumber === 0 && location.columnNumber === 0
    && /^The resource edge:\/\/downloads-hub\/mai-(?:link|message-bar|menu-item|menu-list)\.css was preloaded using link preload but not used within a few seconds from the window's load event\. Please make sure it has an appropriate `as` value and it is preloaded intentionally\.$/u.test(text);
}

/** Firefox can report layout reads made by the injected automation script. */
export function isInjectedBrowserLayoutDiagnostic(browserName: string, type: string, text: string, url: string): boolean {
  return browserName === 'firefox' && type === 'warning' && url === 'debugger eval code'
    && /^\[JavaScript Warning: "Layout was forced before the page was fully loaded\. If stylesheets are not yet loaded this may cause a flash of unstyled content\." \{file: "debugger eval code" line: \d+\}\]$/u.test(text);
}

/** The engine can defer native promise resolution; application warnings are not this notice. */
export function isNativePromiseResolutionDiagnostic(browserName: string, type: string, text: string, messageUrl: string, lineNumber: number, pageUrl: string, origin: string): boolean {
  if (browserName !== 'firefox' || type !== 'warning' || lineNumber !== 0 || messageUrl !== pageUrl) return false;
  try {
    const page = new URL(pageUrl);
    if (page.origin !== origin || page.protocol !== 'http:' || page.hostname !== '127.0.0.1') return false;
  } catch { return false; }
  return text === `[JavaScript Warning: "The execution of microtasks on this page was reordered to avoid unsafe execution." {file: "${pageUrl}" line: 0}]`;
}

/** WebKit can report a handled same-origin fetch cancelled by navigation. */
export function isCancelledSessionPageDiagnostic(browserName: string, message: string, origin: string, cancelledSession: boolean, navigated: boolean): boolean {
  if (browserName !== 'webkit' || !cancelledSession || !navigated) return false;
  const url = new URL(origin);
  return url.origin === origin && url.protocol === 'http:' && url.hostname === '127.0.0.1'
    && message === `/${url.host}/api/session due to access control checks.`;
}

/** Native preload timing is observational; failed loads and application warnings are not. */
export function isNativePreloadTimingDiagnostic(browserName: string, type: string, text: string, messageUrl: string, origin: string, completedScripts: ReadonlySet<string>): boolean {
  if (browserName !== 'webkit' || type !== 'warning' || messageUrl !== '') return false;
  const match = /^The resource (http:\/\/127\.0\.0\.1:\d{1,5}\/_app\/immutable\/(?:chunks|nodes|entry)\/[A-Za-z0-9_.-]+\.js) was preloaded using link preload but not used within a few seconds from the window's load event\. Please make sure it wasn't preloaded for nothing\.$/u.exec(text);
  return !!match && match[1]!.startsWith(origin + '/_app/immutable/') && completedScripts.has(match[1]!);
}

export function isPlaywrightPerformanceAuthoritySpec(file: string): boolean {
  const normalized = file.replaceAll('\\', '/');
  return PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS.some((candidate) => (
    normalized === candidate || normalized.endsWith(`/${candidate}`)
  ));
}

export function isPlaywrightFunctionalSpec(file: string): boolean {
  const normalized = file.replaceAll('\\', '/');
  return /^e2e\/[a-zA-Z0-9._-]+\.spec\.ts$/u.test(normalized)
    && !isPlaywrightPerformanceAuthoritySpec(normalized);
}

// Repeated observations expose variation; they do not turn one host's speed
// into a release requirement. Readiness, safety, transfer and layout checks
// remain independent, blocking assertions in the owning specifications.
export const PERFORMANCE_SAMPLE_COUNT = 3;
export const PERFORMANCE_TIMING_POLICY = 'observational' as const;

type PerformanceTimingSample = Readonly<{
  usableMs: number;
  longTaskTotalMs: number;
}>;

export function summarizePerformanceTimings(samples: readonly PerformanceTimingSample[]) {
  const usable = samples.map((sample) => sample.usableMs);
  const longTasks = samples.map((sample) => sample.longTaskTotalMs);
  return Object.freeze({
    usableMsMedian: performanceSampleMedian(usable),
    usableMsMaximum: Math.max(...usable),
    longTaskTotalMsMedian: performanceSampleMedian(longTasks),
    longTaskTotalMsMaximum: Math.max(...longTasks),
  });
}

export function performanceMeasurementContext(page: Page, testInfo: TestInfo) {
  const browser = page.context().browser();
  return Object.freeze({
    hostPlatform: process.platform,
    hostArchitecture: process.arch,
    nodeVersion: process.versions.node,
    browserName: browser?.browserType().name() ?? null,
    browserVersion: browser?.version() ?? null,
    viewport: page.viewportSize(),
    project: testInfo.project.name,
    configuredWorkers: testInfo.config.workers,
  });
}

export type PerformanceMeasurementContext = ReturnType<typeof performanceMeasurementContext>;

export type BrowserReadinessTarget = Readonly<{
  selector: string;
  exactText?: string;
  requireEnabled?: boolean;
  visibility?: 'visible' | 'attached';
}>;

export function validateBrowserReadinessTargets(targets: readonly BrowserReadinessTarget[]): void {
  if (targets.length < 1 || targets.length > 4) {
    throw new TypeError('Browser readiness requires between one and four target definitions.');
  }
  for (const target of targets) {
    if (!target.selector.trim() || target.selector.length > 240) {
      throw new TypeError('Browser readiness selectors must be bounded non-empty strings.');
    }
    if (target.exactText !== undefined && target.exactText.length > 500) {
      throw new TypeError('Browser readiness text must remain within the maintained bound.');
    }
    if (target.visibility !== undefined && target.visibility !== 'visible' && target.visibility !== 'attached') {
      throw new TypeError('Browser readiness visibility is unsupported.');
    }
  }
}

export async function installNavigationReadinessMark(
  page: Page,
  targets: readonly BrowserReadinessTarget[],
): Promise<void> {
  validateBrowserReadinessTargets(targets);
  await page.addInitScript((definitions) => {
    const scope = globalThis as typeof globalThis & { __whoisleuthNavigationReadyAt?: number | null };
    scope.__whoisleuthNavigationReadyAt = null;
    const normalizeText = (value: string): string => value.replace(/\s+/gu, ' ').trim();
    const targetReady = (target: BrowserReadinessTarget): boolean => (
      [...document.querySelectorAll(target.selector)].some((element) => {
        const style = getComputedStyle(element);
        if (target.visibility !== 'attached'
          && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
          || element.getClientRects().length === 0)) return false;
        if (target.exactText !== undefined && normalizeText(element.textContent ?? '') !== normalizeText(target.exactText)) return false;
        if (target.requireEnabled && (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true')) return false;
        return true;
      })
    );
    const poll = (): void => {
      if (definitions.every(targetReady)) {
        scope.__whoisleuthNavigationReadyAt = performance.now();
      } else {
        requestAnimationFrame(poll);
      }
    };
    requestAnimationFrame(poll);
  }, targets);
}

export async function resetPerformanceSampleState(
  page: Page,
  allowedOrigin: string,
): Promise<void> {
  if (page.url() === allowedOrigin || page.url().startsWith(`${allowedOrigin}/`)) {
    await page.evaluate(() => sessionStorage.clear());
  }
  await page.goto('about:blank');
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Network.enable');
    await session.send('Network.clearBrowserCache');
    await session.send('Storage.clearDataForOrigin', {
      origin: allowedOrigin,
      storageTypes: 'appcache,cache_storage,indexeddb,local_storage,service_workers,websql',
    });
  } finally {
    await session.detach();
  }
}

export function performanceSampleMedian(values: readonly number[]): number {
  if (values.length !== PERFORMANCE_SAMPLE_COUNT || values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new TypeError(`Performance reporting requires exactly ${PERFORMANCE_SAMPLE_COUNT} finite non-negative samples.`);
  }
  return [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)]!;
}

type Environment = Readonly<Record<string, string | undefined>>;

export function resolvePlaywrightExecutionContract(environment: Environment = process.env, repositoryRoot = process.cwd()) {
  const hosted = Boolean(environment.CI);
  const useExistingBuild = hosted || environment.WHOISLEUTH_E2E_USE_BUILD === '1';
  const guardedServer = 'node --import ./tools/browser-server-egress-guard.mts ./tools/browser-fixture-server.mts';
  return Object.freeze({
    hosted,
    useExistingBuild,
    serverCommand: useExistingBuild ? guardedServer : `npm run build && ${guardedServer}`,
    serverWorkingDirectory: path.resolve(repositoryRoot),
    serverEgressTeardown: path.resolve(repositoryRoot, 'tools', 'browser-server-egress-teardown.cts'),
    includePerformanceAuthority: environment.WHOISLEUTH_E2E_PERFORMANCE_FIRST === '1',
    forbidOnly: true as const,
    failOnFlakyTests: true as const,
    retries: 0 as const,
    workers: 1 as const,
    // Operational hang guards, not performance targets. A cold instrumented
    // browser may need more than the framework's five-second assertion default.
    // Successful assertions return immediately in every execution environment.
    testTimeoutMs: 90_000,
    assertionTimeoutMs: 15_000,
    trace: 'retain-on-failure' as const,
    screenshot: 'only-on-failure' as const,
    functionalProject: Object.freeze({
      name: PLAYWRIGHT_FUNCTIONAL_PROJECT,
      excludedSpecs: PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPEC_PATTERN,
      dependencies: Object.freeze(['setup'] as const),
    }),
    performanceProject: Object.freeze({
      name: PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT,
      matchedSpecs: PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPEC_PATTERN,
      dependencies: Object.freeze(['setup'] as const),
      workers: 1 as const,
      fullyParallel: false as const,
      retries: 0 as const,
    }),
  });
}

export function playwrightPerformanceAuthorityArguments(playwrightCli: string): readonly string[] {
  return Object.freeze([
    playwrightCli,
    'test',
    ...PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS,
    `--project=${PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT}`,
    '--workers=1',
    '--retries=0',
  ]);
}
