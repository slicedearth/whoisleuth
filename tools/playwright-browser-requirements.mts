import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS } from './playwright-execution-contract.mts';

/**
 * Browser executables a verification lane needs, derived from the pinned
 * Playwright installation rather than a separate browser catalogue. Nothing
 * here downloads, substitutes or skips a browser.
 */
export type ManagedBrowser = 'chromium-headless-shell' | 'chromium' | 'firefox' | 'webkit';
export type BrowserLane = 'functional' | 'performance' | 'critical';

/** Device descriptors used by the cross-browser configuration. */
export const CROSS_BROWSER_DEVICES = Object.freeze(['Desktop Firefox', 'Desktop Safari'] as const);

/** Specifications that launch the explicit full Chromium channel themselves. */
export const FULL_CHROMIUM_SPECS = Object.freeze(['e2e/browser-companion.spec.ts', 'e2e/native-tab-boundary.spec.ts'] as const);

const LABELS: Readonly<Record<ManagedBrowser, string>> = Object.freeze({
  'chromium-headless-shell': 'Managed Chromium headless shell',
  chromium: "Full Chromium (explicit channel 'chromium')",
  firefox: 'Firefox',
  webkit: 'WebKit',
});

const INSTALL: Readonly<Record<ManagedBrowser, string>> = Object.freeze({
  'chromium-headless-shell': 'npx playwright install --only-shell chromium',
  chromium: 'npx playwright install --no-shell chromium',
  firefox: 'npx playwright install firefox',
  webkit: 'npx playwright install webkit',
});

function specMatches(selected: readonly string[], spec: string): boolean {
  const normalised = spec.replace(/^e2e\//u, '');
  return selected.some((file) => {
    const candidate = file.replaceAll('\\', '/');
    return candidate === spec || candidate.endsWith(`/${normalised}`) || candidate === normalised;
  });
}

/**
 * Executables for one lane. `specs` is the exact selection, or 'all' when the
 * lane runs every specification it owns. Every lane includes the setup project,
 * which runs on the managed headless shell.
 */
export function requiredBrowsers(lane: BrowserLane, specs: readonly string[] | 'all', devices: Readonly<Record<string, { defaultBrowserType: string }>>): readonly ManagedBrowser[] {
  const required = new Set<ManagedBrowser>(['chromium-headless-shell']);
  if (lane === 'critical') {
    for (const name of CROSS_BROWSER_DEVICES) {
      const type = devices[name]?.defaultBrowserType;
      if (type !== 'firefox' && type !== 'webkit') throw new TypeError(`Cross-browser device ${name} does not name a managed engine.`);
      required.add(type);
    }
  } else {
    const owned = lane === 'performance' ? PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS : null;
    const selection = specs === 'all' ? (owned ?? FULL_CHROMIUM_SPECS) : specs;
    // The performance lane owns only its matched specifications.
    const effective = owned ? selection.filter((file) => owned.some((spec) => specMatches([file], spec))) : selection;
    if (FULL_CHROMIUM_SPECS.some((spec) => specMatches(effective, spec))) required.add('chromium');
  }
  return Object.freeze([...required]);
}

export function requiredBrowsersForLanes(lanes: readonly Readonly<{ lane: BrowserLane; specs: readonly string[] | 'all' }>[], devices: Readonly<Record<string, { defaultBrowserType: string }>>): readonly ManagedBrowser[] {
  const all = new Set<ManagedBrowser>();
  for (const { lane, specs } of lanes) for (const browser of requiredBrowsers(lane, specs, devices)) all.add(browser);
  return Object.freeze([...all]);
}

/** The single pinned revision of one managed browser in Playwright's metadata. */
export function pinnedBrowserRevision(metadata: unknown, name: string): string {
  const browsers = (metadata as { browsers?: unknown } | null)?.browsers;
  if (!Array.isArray(browsers)) throw new TypeError('Pinned browser metadata is unavailable.');
  const matches = browsers.filter((value) => value?.name === name);
  if (matches.length !== 1 || typeof matches[0]?.revision !== 'string' || !/^\d{1,8}$/u.test(matches[0].revision)) {
    throw new TypeError(`Pinned ${name} revision is missing or ambiguous.`);
  }
  return matches[0].revision;
}

/** The pinned Playwright registry's own resolution of one browser on this platform. */
export type RegistryExecutableLike = Readonly<{ directory?: string; executablePath(language: string): string | undefined }>;
export type PlaywrightRegistryLike = Readonly<{
  findExecutable(name: ManagedBrowser): RegistryExecutableLike | undefined;
  markerFile(directory: string): string;
}>;
export type BrowserLocation = Readonly<{ browser: ManagedBrowser; directory: string; executable: string; marker: string; revision: string }>;

/**
 * Locations Playwright's registry resolves for this host, for the selected engines only, so an engine another
 * lane uses can never block this one. There is no separate path table here.
 */
export function locateManagedBrowsers(registry: PlaywrightRegistryLike, browsers: readonly ManagedBrowser[]): ReadonlyMap<ManagedBrowser, BrowserLocation> {
  return new Map(browsers.map((browser) => {
    const resolved = registry.findExecutable(browser);
    const directory = resolved?.directory, executable = resolved?.executablePath('javascript');
    const revision = directory ? /-(\d{1,8})$/u.exec(path.basename(directory))?.[1] : undefined;
    if (!directory || !executable || !revision || !path.isAbsolute(executable) || path.relative(directory, executable).startsWith('..')) {
      throw new TypeError(`Playwright did not resolve a pinned ${browser} executable for this platform.`);
    }
    return [browser, Object.freeze({ browser, directory, executable, marker: registry.markerFile(directory), revision })] as const;
  }));
}

/** A regular file that this user may execute on POSIX; Windows has no execute bit, so a regular file suffices. */
export function isRunnableFile(file: string, platform: NodeJS.Platform = process.platform): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (platform !== 'win32') accessSync(file, constants.X_OK);
    return true;
  } catch { return false; }
}

export type MissingBrowser = Readonly<{ browser: ManagedBrowser; revision: string; message: string }>;

/** An installation is complete when Playwright's marker and the executable both exist. */
export function missingBrowsers(required: readonly ManagedBrowser[], locations: ReadonlyMap<ManagedBrowser, BrowserLocation>,
  checks: Readonly<{ exists: (file: string) => boolean; runnable: (file: string) => boolean }> = { exists: existsSync, runnable: (file) => isRunnableFile(file) }): readonly MissingBrowser[] {
  return Object.freeze(required.flatMap((browser) => {
    const location = locations.get(browser);
    if (!location) throw new TypeError(`No location was resolved for ${browser}.`);
    // Both Playwright's completion marker and the resolved executable itself must be present.
    if (checks.exists(location.marker) && checks.runnable(location.executable)) return [];
    const usedBy = browser === 'chromium' ? ` It is used by ${FULL_CHROMIUM_SPECS.join(', ')}.` : '';
    return [{ browser, revision: location.revision, message: `${LABELS[browser]} revision ${location.revision} is not installed.${usedBy} Install it with \`${INSTALL[browser]}\`, then rerun this verification.` }];
  }));
}

export function browserPreflightError(missing: readonly MissingBrowser[]): Error | null {
  if (!missing.length) return null;
  return new Error(['Browser verification cannot start: a required browser is missing. No browser was downloaded or substituted.', ...missing.map((item) => `- ${item.message}`)].join('\n'));
}

/** Resolve the pinned installation from the given checkout and check the selected lanes. */
export function assertRequiredBrowsersInstalled(root: string, lanes: readonly Readonly<{ lane: BrowserLane; specs: readonly string[] | 'all' }>[]): readonly ManagedBrowser[] {
  const require = createRequire(path.join(root, 'package.json'));
  const core = require('playwright-core') as { devices: Record<string, { defaultBrowserType: string }> };
  const bundle = require('playwright-core/lib/coreBundle') as { registry?: { registry?: { findExecutable?: unknown }; browserDirectoryToMarkerFilePath?: unknown } };
  const resolved = bundle.registry?.registry, markerFile = bundle.registry?.browserDirectoryToMarkerFilePath;
  if (typeof resolved?.findExecutable !== 'function' || typeof markerFile !== 'function') throw new TypeError('The pinned Playwright browser registry is unavailable.');
  const registry: PlaywrightRegistryLike = {
    findExecutable: (name) => (resolved.findExecutable as (name: string) => RegistryExecutableLike | undefined).call(resolved, name),
    markerFile: (directory) => (markerFile as (directory: string) => string)(directory),
  };
  const required = requiredBrowsersForLanes(lanes, core.devices);
  const error = browserPreflightError(missingBrowsers(required, locateManagedBrowsers(registry, required)));
  if (error) throw error;
  return required;
}
