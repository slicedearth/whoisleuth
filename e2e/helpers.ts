import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import type {
  AnyLocalDataCollectionDefinition,
  BrowserLocalCollectionManifest,
  BrowserLocalStoredRecord,
} from '../frontend/src/lib/browser-local-data';
import { BROWSER_LOCAL_COLLECTIONS, WATCHLISTS_COLLECTION, decodeBrowserLocalCollectionRecord } from '../frontend/src/lib/browser-local-data-definitions';
import type {
  BrowserLocalDecodedCollectionRecord,
  BrowserLocalCollectionId,
} from '../frontend/src/lib/browser-local-data-definitions';
import { classifyQuery } from '../lib/classify.mts';
import { WHOISLEUTH_SOURCE_REPOSITORY_URL } from '../lib/project-metadata.mts';
import { BRAND_PROFILE_SCHEMA_VERSION } from '../packages/contracts/workspace-portability.mts';
import { summarizeBulkProfileContexts, unavailableBulkProfileContext } from '../packages/workspace/bulk-session-model.mts';
import { ALLOWED_ORIGIN } from './constants';

// A few px of tolerance for subpixel layout rounding across engines.
const OVERFLOW_TOLERANCE_PX = 1;
const THEME_STORAGE_KEY = 'whoisleuth:theme:v1';
const initialThemePreferences = new WeakMap<Page, 'dark' | 'light' | 'system'>();
const LOCAL_DATA_DATABASE_NAME = 'whoisleuth-browser-data-v1';

/** Verify native modifier handling, then activate the destination for UI checks. */
export async function openNativeLinkInNewTab(page: Page, link: Locator): Promise<Page> {
  await page.bringToFront();
  await expect(link).toBeVisible();
  const originalUrl = page.url();
  // Observe the background-tab gesture after application handlers, then cancel
  // only its browser default. The foreground gesture activates the destination
  // before the driver exposes it, so UI checks do not depend on an inactive tab.
  await link.evaluate(element => {
    element.removeAttribute('data-native-click');
    window.addEventListener('click', event => {
      element.setAttribute('data-native-click', JSON.stringify({
        intercepted: event.defaultPrevented,
        modified: event.ctrlKey || event.metaKey,
        shift: event.shiftKey,
      }));
      event.preventDefault();
    }, { once: true });
  });
  await link.click({ modifiers: ['ControlOrMeta'] });
  await expect(link).toHaveAttribute('data-native-click', JSON.stringify({ intercepted: false, modified: true, shift: false }));
  await expect(page).toHaveURL(originalUrl);
  const target = await link.evaluate(element => {
    if (!(element instanceof HTMLAnchorElement)) throw new Error('Native navigation requires an anchor.');
    return element.href;
  });
  expect(new URL(target).origin, 'native test destinations must stay on the fixture origin').toBe(ALLOWED_ORIGIN);
  const [destination] = await Promise.all([
    page.context().waitForEvent('page'),
    link.click({ modifiers: ['ControlOrMeta', 'Shift'] }),
  ]);
  await destination.bringToFront();
  // A new Page can still own its initial empty document. Wait for the actual
  // fixture navigation before consumers inspect its DOM or execution context.
  await destination.waitForURL(url => url.href === target, { waitUntil: 'domcontentloaded' });
  return destination;
}

export async function openTabReferences(page: Page): Promise<Locator> {
  const tray = page.getByRole('complementary', { name: 'Tab reference bench', exact: true });
  if (!await tray.isVisible()) {
    const settings = await openConsoleSettings(page);
    await settings.getByRole('button', { name: 'Tab references', exact: true }).click();
  }
  await expect(tray).toBeVisible();
  return tray;
}

export async function choosePresentation(page: Page, name: 'Analyst Desk' | 'Evidence Bench' | 'Field Journal') {
  const settings = await openConsoleSettings(page);
  const option = settings.getByRole('radio', { name, exact: true });
  await option.check();
  await expect(option).toBeChecked();
  await option.press('Escape');
  await expect(settings).toBeHidden();
}

export async function openBulkOutput(page: Page): Promise<void> {
  const output = page.locator('#result-output-toggle');
  await expect(output).toBeAttached();
  if (await output.isVisible()) {
    if (await output.getAttribute('aria-expanded') !== 'true') await output.click();
  } else {
    await openBulkFilters(page);
    const actions = page.locator('button[aria-controls="bulk-output-tools"]');
    if (await actions.isVisible() && await actions.getAttribute('aria-expanded') !== 'true') await actions.click();
  }
  await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toBeVisible();
}

type LegacyStorageValue = string | number | boolean | null | Record<string, unknown> | unknown[];

type BrowserLocalCollectionSnapshot<Collection extends BrowserLocalCollectionId> = {
  manifest: BrowserLocalCollectionManifest;
  records: BrowserLocalDecodedCollectionRecord<Collection>[];
};

type RawBrowserLocalCollectionSnapshot = {
  manifest: BrowserLocalCollectionManifest;
  records: BrowserLocalStoredRecord[];
};

type BrowserLocalCollectionReadOptions = Readonly<{
  databaseName?: string;
  minimumRecords?: number;
  minimumRevision?: number;
  timeout?: number;
}>;

export function lookupDomainIdentity(query: string) {
  const classified = classifyQuery(query);
  if (classified.type !== 'domain') throw new Error(`Expected a domain fixture, received ${classified.type}.`);
  return {
    query,
    type: 'domain' as const,
    inputHostname: classified.inputHostname,
    registrableDomain: classified.registrableDomain,
    isSubdomain: classified.isSubdomain,
  };
}

export function currentBrowserLocalDocument(
  collection: BrowserLocalCollectionId,
  document: unknown,
): Record<string, unknown> {
  const definition = BROWSER_LOCAL_COLLECTIONS.find((candidate) => candidate.id === collection) as
    | AnyLocalDataCollectionDefinition
    | undefined;
  if (!definition) throw new Error(`The ${collection} browser-local fixture owner is unavailable.`);
  const emptyRoot = definition.join([], definition.schemaVersion);
  const documentRecord = !Array.isArray(document)
    && document !== null
    && typeof document === 'object'
    ? document as Record<string, unknown>
    : null;
  const emptyRecord = emptyRoot !== null
    && typeof emptyRoot === 'object'
    && !Array.isArray(emptyRoot)
    ? emptyRoot as Record<string, unknown>
    : null;
  const ownsEnvelopePayload = documentRecord !== null
    && emptyRecord !== null
    && Object.keys(emptyRecord)
      .some((key) => key !== 'schema' && key !== 'version' && Object.hasOwn(documentRecord, key));
  const currentRoot = !Array.isArray(document)
    && documentRecord !== null
    && emptyRecord !== null
    && ownsEnvelopePayload
    ? {
        ...emptyRecord,
        ...documentRecord,
        ...Object.fromEntries(
          Object.entries(emptyRecord)
            .filter(([key]) => key === 'schema' || key === 'version'),
        ),
      }
    : document;
  const parsed: unknown = JSON.parse(definition.serialize(definition.normalize(currentRoot)));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`The ${collection} browser-local fixture owner emitted an invalid root.`);
  }
  return parsed as Record<string, unknown>;
}

export function currentBrandProfileBrowserStore(profiles: readonly unknown[]) {
  return currentBrowserLocalDocument('brand_profiles', {
    version: BRAND_PROFILE_SCHEMA_VERSION,
    profiles: [...profiles],
  });
}

export function currentBulkSessionBrowserStore(sessions: readonly Record<string, unknown>[]) {
  return currentBrowserLocalDocument('bulk_sessions', {
    sessions: sessions.map((session) => {
      const results = Array.isArray(session.results)
        ? session.results.map((result) => result !== null
          && typeof result === 'object'
          && !Array.isArray(result)
          && !Object.hasOwn(result, 'profileContext')
          ? { ...result, profileContext: unavailableBulkProfileContext() }
          : result)
        : [];
      return {
        ...session,
        results,
        profileContext: summarizeBulkProfileContexts(
          results as Array<{ profileContext: ReturnType<typeof unavailableBulkProfileContext> }>,
        ),
      };
    }),
  });
}

export async function useTheme(page: Page, preference: 'dark' | 'light' | 'system') {
  if (page.url() === 'about:blank') {
    const initial = initialThemePreferences.get(page);
    if (initial !== undefined && initial !== preference) {
      throw new Error('Set one initial theme before navigation; switch the active page after it loads.');
    }
    if (initial === undefined) {
      await page.addInitScript(({ key, value }) => {
        const seedKey = `${key}:test-seeded`;
        if (sessionStorage.getItem(seedKey)) return;
        localStorage.setItem(key, value);
        sessionStorage.setItem(seedKey, '1');
      }, { key: THEME_STORAGE_KEY, value: preference });
      initialThemePreferences.set(page, preference);
    }
    return;
  }
  const root = page.locator('html');
  if (await root.getAttribute('data-theme-preference') !== preference) {
    // The protected shell attaches after session initialisation. Absence is
    // not evidence of a closed mobile menu. Public headers may contain both
    // responsive controls, so wait for attachment before selecting visibility.
    await expect(page.getByRole('button', { name: /^Colour theme,/u, includeHidden: true })).not.toHaveCount(0);
    const trigger = page.getByRole('button', { name: /^Colour theme,/u });
    const navigation = page.getByRole('button', { name: /^(?:More destinations|Open navigation|Close navigation)$/u });
    const openedNavigation = !await trigger.isVisible();
    if (openedNavigation) {
      await expect(navigation).toBeVisible();
      await expect(navigation).toHaveAttribute('aria-expanded', 'false');
      await navigation.click();
    }
    await trigger.click();
    const label = preference === 'dark' ? 'Dark' : preference === 'light' ? 'Light' : 'System';
    await page.getByRole('option', { name: `${label} theme`, exact: true }).click();
    if (openedNavigation && await navigation.getAttribute('aria-expanded') === 'true') await navigation.click();
  }
  await expect(root).toHaveAttribute('data-theme-preference', preference);
  if (preference !== 'system') await expect(root).toHaveAttribute('data-theme', preference);
}

export async function expectFocusedResultsVisible(page: Page, results: Locator, firstResult = results.getByRole('heading').first()) {
  await expect(results).toBeFocused();
  const header = page.getByRole('banner');
  await expect(header).toBeVisible();
  await expect.poll(async () => {
    const [target, banner] = await Promise.all([results.boundingBox(), header.boundingBox()]);
    if (!target || !banner) throw new Error('Focused result geometry is unavailable.');
    return target.y - (banner.y + banner.height);
  }).toBeGreaterThanOrEqual(0);
  await expect(firstResult).toBeInViewport({ ratio: 1 });
}

// Bounds alone miss a visually lopsided mark. Sample the painted union in
// StatusMark's 16-unit drawing space. Ignore the common circular frame and
// sample each distinct drawing just once, even in a long evidence table.
export async function statusMarkWeights(scope: Locator) {
  return scope.locator('svg.status-mark:visible .ink').evaluateAll(groups => {
    const measured = new Set<string>();
    return groups.flatMap(group => {
      const shapes = [...group.querySelectorAll<SVGGeometryElement>('path,circle')].map(shape => {
        const style = getComputedStyle(shape);
        return { shape, fill: style.fill !== 'none', stroke: style.stroke !== 'none', width: style.strokeWidth };
      });
      const key = shapes.map(({ shape, fill, stroke, width }) =>
        [shape.outerHTML, fill, stroke, width].join(':')).join('|');
      if (measured.has(key)) return [];
      measured.add(key);
      let count = 0;
      let totalX = 0;
      let totalY = 0;
      for (let y = 0.25; y < 16; y += 0.5) {
        for (let x = 0.25; x < 16; x += 0.5) {
          const point = new DOMPoint(x, y);
          if (!shapes.some(({ shape, fill, stroke }) =>
            (fill && shape.isPointInFill(point)) || (stroke && shape.isPointInStroke(point)))) continue;
          count++;
          totalX += x;
          totalY += y;
        }
      }
      return [{ name: group.closest('svg')?.getAttribute('data-icon'),
        offset: count ? Math.hypot(totalX / count - 8, totalY / count - 8) : null }];
    });
  });
}

export async function expectCentredStatusMarks(scope: Locator) {
  const marks = scope.locator('svg.status-mark:visible');
  await expect(marks.first()).toBeVisible();
  const geometry = await marks.evaluateAll(elements => elements.map(element => {
    const ink = element.querySelector<SVGGraphicsElement>('.ink');
    const bounds = ink?.getBBox();
    const matrix = ink?.getScreenCTM();
    if (!bounds || !matrix || (bounds.width === 0 && bounds.height === 0)) return null;
    const glyph = new DOMPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2).matrixTransform(matrix);
    // In a chart, compare the painted glyph with the actual node behind it.
    // Some engines include the offset from the parent SVG origin in a nested SVG's bounds.
    const frame = element.matches('.agreement-glyph') ? element.parentElement?.querySelector('.agreement-marker') : element;
    if (!frame) return null;
    const box = frame.getBoundingClientRect();
    return { name: element.getAttribute('data-icon'), offsetX: Math.abs(glyph.x - (box.left + box.width / 2)),
      offsetY: Math.abs(glyph.y - (box.top + box.height / 2)) };
  }));
  expect(geometry.filter(value => !value || value.offsetX > 0.6 || value.offsetY > 0.6)).toEqual([]);
  const weights = await statusMarkWeights(scope);
  expect(weights.length).toBeGreaterThan(0);
  // Allow for asymmetry (a question mark, for example), up to 10% of the frame.
  expect(weights.filter(mark => mark.offset === null || mark.offset > 1.6)).toEqual([]);
}

export async function expectOptionTextFits(select: Locator, options: 'selected' | 'all' = 'selected') {
  await expect(select).toBeVisible();
  const fit = await select.evaluate(async (element: HTMLSelectElement, mode) => {
    await document.fonts.ready;
    const style = getComputedStyle(element);
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
    const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const labels = Array.from(mode === 'all' ? element.options : element.selectedOptions, option => option.label);
    return { count: labels.length, clipped: labels.filter(label => context.measureText(label).width > width) };
  }, options);
  expect(fit.count).toBeGreaterThan(0);
  expect(fit.clipped).toEqual([]);
}

export async function expectNoHorizontalOverflow(page: Page) {
  // Viewport updates can precede media-query layout. Wait for rendered fit
  // within the normal assertion deadline; persistent overflow still fails.
  await expect.poll(() => page.evaluate(tolerance => {
    const doc = document.documentElement;
    if (doc.scrollWidth <= doc.clientWidth + tolerance) return null;
    const offenders = [...document.querySelectorAll<HTMLElement>('body *')]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${element.classList.length ? `.${[...element.classList].join('.')}` : ''}`,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
        };
      })
      .filter((item) => item.right > doc.clientWidth + tolerance || item.left < -tolerance)
      .sort((left, right) => right.right - left.right)
      .slice(0, 8);
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, offenders };
  }, OVERFLOW_TOLERANCE_PX), { message: 'horizontal overflow: rendered content must fit the viewport' }).toBeNull();
}

/** Reopens the Lookup setup (depth, sources, preflight and intake tools) that a shown result collapses. */
export async function openLookupOptions(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Lookup options', exact: true });
  if (await toggle.count() === 0) return;
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

export async function openLookupOptionalSources(page: Page): Promise<void> {
  await openLookupOptions(page);
  const option = page.getByRole('button', { name: /^Optional sources\b/u });
  if (await option.getAttribute('aria-pressed') !== 'true') await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.optional-sources')).toBeVisible();
}

export async function openLookupOverviewReviews(page: Page): Promise<void> {
  const overview = page.getByRole('region', { name: 'Checks and disagreements', exact: true });
  const review = page.getByRole('button', { name: 'Review checks and questions', exact: true });
  await expect(overview).toBeVisible();
  if (await review.isVisible()) await review.click();
  const summary = overview.getByText('Observations and next reviews', { exact: true });
  const details = summary.locator('..');
  await expect(summary).toBeVisible();
  if (await details.getAttribute('open') === null) await summary.click();
  await expect(details).toHaveJSProperty('open', true);
}

export async function expandLookupFamilies(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Run lookup', exact: true })).toBeEnabled();
  const layout = page.getByRole('group', { name: 'Reading layout' });
  const full = layout.getByRole('button', { name: 'Full report' });
  await expect(layout).toBeVisible();
  if (await full.isVisible()) await full.click();
  await expect(layout.getByRole('button', { name: 'One section' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print report', exact: true })).toBeVisible();
}

export async function openDashboardSecondaryWorkspaces(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Preparing your Dashboard' })).toHaveCount(0);
  const trigger = page.getByRole('button', { name: 'Open saved-work tools' });
  await expect(trigger).toBeVisible();
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('heading', { name: 'Saved-work tools', exact: true })).toBeVisible();
}

export async function openDashboardGuidedInvestigation(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Preparing your Dashboard' })).toHaveCount(0);
  const returningTrigger = page.getByRole('button', { name: 'Open saved-work tools' });
  const firstUseTrigger = page.getByRole('button', { name: /^Start a guided investigation/u });
  await expect(returningTrigger.or(firstUseTrigger).first()).toBeVisible();
  if (await returningTrigger.isVisible()) {
    await openDashboardSecondaryWorkspaces(page);
    return;
  }
  await expect(firstUseTrigger).toBeVisible();
  if (await firstUseTrigger.getAttribute('aria-expanded') !== 'true') await firstUseTrigger.click();
  await expect(firstUseTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('heading', { name: 'Start a guided investigation', exact: true })).toBeVisible();
}

export async function openBulkShortlist(page: Page): Promise<void> {
  const trigger = page.locator('button.mobile-disclosure-toggle', { hasText: 'Shortlist' });
  await expect(trigger).toBeVisible();
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('heading', { name: /^Shortlist ·/u })).toBeVisible();
}

export async function openBrandProfileList(page: Page): Promise<void> {
  const summary = page.locator('#brand-profiles-summary');
  await expect(summary).toBeVisible();
  const disclosure = summary.locator('..');
  if (await disclosure.getAttribute('open') === null) await summary.click();
  await expect(disclosure).toHaveAttribute('open', '');
}

export async function openBrandWorkbench(
  page: Page,
  workbench: 'attestations' | 'baselines' | 'certificates' | 'control' | 'mail' | 'passport' | 'portfolio' | 'posture',
): Promise<void> {
  const tools = page.getByRole('tab', { name: 'Tools', exact: true });
  await expect(tools).toBeVisible();
  if (await tools.getAttribute('aria-selected') !== 'true') await tools.click();
  const panel = page.getByRole('region', { name: 'Profile tools' });
  const back = panel.getByRole('button', { name: 'All profile tools' });
  if (await back.isVisible()) await back.click();
  const labels = {
    attestations: 'Reviewed account controls',
    baselines: 'Expected domain settings',
    certificates: 'Certificate events',
    control: 'Domain controls',
    mail: 'Mail reports',
    passport: 'Portable domain settings',
    portfolio: 'Compare owned domains',
    posture: 'Review current settings',
  };
  await panel.getByRole('button', { name: labels[workbench], exact: true }).click();
  await expect(back).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get('workbench')).toBe(workbench);
}

/** Opens the console's storage and presentation settings. */
export async function openConsoleSettings(page: Page): Promise<Locator> {
  const settings = page.getByRole('dialog', { name: 'Workspace', exact: true });
  if (!await settings.isVisible()) await page.getByRole('button', { name: /^Workspace: /u }).click();
  await expect(settings).toBeVisible();
  return settings;
}

export async function openBulkWorkspaceTools(
  page: Page,
  tool: 'review' | 'sessions' | 'indicators' = 'sessions',
): Promise<void> {
  const trigger = page.getByRole('button', { name: /^Sessions\b/u });
  await expect(trigger).toBeVisible();
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const switcher = page.getByRole('group', { name: 'Bulk workspace tool' });
  const option = switcher.getByRole('button', {
    name: tool === 'sessions' ? 'Saved sessions' : tool === 'review' ? 'Saved review views' : 'Indicator revisions',
  });
  if (await option.getAttribute('aria-pressed') !== 'true') await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
}

export async function openBulkFilters(page: Page): Promise<void> {
  const disclosure = page.locator('#result-filters-toggle');
  await expect(disclosure).toBeVisible();
  if (await disclosure.getAttribute('aria-expanded') !== 'true') await disclosure.click();
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  const compactToggle = page.getByRole('button', { name: /^Filters \d+$/u });
  if ((page.viewportSize()?.width ?? 1_280) <= 700) {
    await expect(compactToggle).toBeVisible();
    if (await compactToggle.getAttribute('aria-expanded') !== 'true') await compactToggle.click();
    await expect(compactToggle).toHaveAttribute('aria-expanded', 'true');
  }
  const sourceCoverage = page.getByRole('combobox', { name: 'Source coverage', exact: true });
  await expect(sourceCoverage).toBeVisible();
}

export async function selectBulkResultView(
  page: Page,
  view: 'Analysis' | 'List' | 'Review',
): Promise<void> {
  const option = page.getByRole('group', { name: 'Bulk result view' })
    .getByRole('button', { name: view, exact: true });
  if (await option.getAttribute('aria-pressed') !== 'true') await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
}

export async function expectNoHorizontalScrollContainers(locator: Locator) {
  const offenders = await locator.evaluate((root) => {
    const elements = root instanceof HTMLElement
      ? [root, ...root.querySelectorAll<HTMLElement>('*')]
      : [...root.querySelectorAll<HTMLElement>('*')];
    return elements
      .filter((element) => {
        const { overflowX } = getComputedStyle(element);
        return (overflowX === 'auto' || overflowX === 'scroll')
          && element.clientWidth > 0
          && element.scrollWidth > element.clientWidth + 1;
      })
      .slice(0, 8)
      .map((element) => ({
        element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${element.classList.length ? `.${[...element.classList].join('.')}` : ''}`,
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }));
  });
  expect(
    offenders,
    `nested horizontal scroll containers: ${JSON.stringify(offenders)}`,
  ).toEqual([]);
}

export async function boundingBox(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box, 'expected element to have a rendered bounding box').not.toBeNull();
  return box!;
}

export async function expectVersionedSourceLink(locator: Locator) {
  const href = await locator.getAttribute('href');
  expect(href, 'expected an exact deployed-source link').not.toBeNull();
  const actual = new URL(href!);
  const repository = new URL(WHOISLEUTH_SOURCE_REPOSITORY_URL);
  const revisionPrefix = `${repository.pathname.replace(/\/$/u, '')}/tree/`;
  expect(actual.origin).toBe(repository.origin);
  expect(actual.pathname.startsWith(revisionPrefix)).toBe(true);
  expect(actual.pathname.slice(revisionPrefix.length)).toMatch(/^[a-f0-9]{40}$/u);
  expect(actual.search).toBe('');
  expect(actual.hash).toBe('');
}

export function requiredValue<Value>(
  value: Value | null | undefined,
  message: string,
): Value {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

async function tryReadBrowserLocalCollection<Collection extends BrowserLocalCollectionId>(
  page: Page,
  collection: Collection,
  databaseName = LOCAL_DATA_DATABASE_NAME,
): Promise<BrowserLocalCollectionSnapshot<Collection> | null> {
  const snapshot = await page.evaluate(async ({
    databaseName,
    collectionId,
  }): Promise<RawBrowserLocalCollectionSnapshot | null> => {
    if (typeof indexedDB.databases !== 'function') {
      throw new Error('The browser does not support non-creating IndexedDB discovery.');
    }
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === databaseName)) return null;

    const request = indexedDB.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      if (!database.objectStoreNames.contains('records')
        || !database.objectStoreNames.contains('manifests')) return null;

      const transaction = database.transaction(['records', 'manifests'], 'readonly');
      const manifestRequest = transaction.objectStore('manifests').get(collectionId) as
        IDBRequest<BrowserLocalCollectionManifest | undefined>;
      const recordRequest = transaction.objectStore('records').index('collection').getAll(collectionId) as
        IDBRequest<BrowserLocalStoredRecord[]>;
      const [manifest, records] = await Promise.all([
        new Promise<BrowserLocalCollectionManifest | undefined>((resolve, reject) => {
          manifestRequest.onsuccess = () => resolve(manifestRequest.result);
          manifestRequest.onerror = () => reject(manifestRequest.error);
        }),
        new Promise<BrowserLocalStoredRecord[]>((resolve, reject) => {
          recordRequest.onsuccess = () => resolve(recordRequest.result);
          recordRequest.onerror = () => reject(recordRequest.error);
        }),
      ]);
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        transaction.onerror = () => undefined;
      });
      if (!manifest) return null;
      return {
        manifest,
        records: records.sort((left, right) => left.ordinal - right.ordinal),
      };
    } finally {
      database.close();
    }
  }, { databaseName, collectionId: collection });
  if (!snapshot) return null;
  return {
    manifest: snapshot.manifest,
    records: await Promise.all(snapshot.records.map((record) => (
      decodeBrowserLocalCollectionRecord(collection, record, snapshot.manifest)
    ))),
  };
}

export async function readBrowserLocalCollection<Collection extends BrowserLocalCollectionId>(
  page: Page,
  collection: Collection,
  options: BrowserLocalCollectionReadOptions = {},
): Promise<BrowserLocalCollectionSnapshot<Collection>> {
  const minimumRecords = options.minimumRecords ?? 0;
  const minimumRevision = options.minimumRevision ?? 1;
  let snapshot: BrowserLocalCollectionSnapshot<Collection> | null = null;

  await expect.poll(async () => {
    snapshot = await tryReadBrowserLocalCollection(page, collection, options.databaseName);
    return snapshot !== null
      && snapshot.records.length >= minimumRecords
      && Number(snapshot.manifest?.revision) >= minimumRevision;
  }, {
    message: `waiting for the ${collection} IndexedDB collection to be ready`,
    timeout: options.timeout ?? 5_000,
  }).toBe(true);

  return snapshot!;
}

/** Approve the review of an earlier workspace. A test that seeds one calls this itself, so a review never passes unnoticed. */
export async function convertWorkspace(page: Page) {
  await page.getByRole('button', { name: 'Convert and open', exact: true }).click();
}

/**
 * Recreates a browser that has legacy localStorage data but has not completed
 * the IndexedDB migration yet. This is intentionally test-only: production
 * code migrates once and then treats IndexedDB as authoritative.
 *
 * Documents that all state the current format stand for a workspace this version saved. Such a workspace always has a
 * Watchlist collection, so an empty one is added when the test has none. Nothing is added beside an older, newer or
 * damaged document, or without any saved document, and nothing is approved. Pass null for Watchlists to leave them out.
 */
export async function migrateLegacyBrowserData(
  page: Page,
  entries: Record<string, LegacyStorageValue>,
  options: Readonly<{ clearStorage?: boolean; destination?: string }> = {},
) {
  const current = new URL(page.url());
  const destination = options.destination
    ?? `${current.pathname}${current.search}${current.hash}`;
  // Use a static same-origin document before deleting the database. That
  // closes any live IndexedDB connection without starting another application
  // session or storage load that the fixture would immediately abort.
  await page.goto('/robots.txt');
  const watchlists = { key: WATCHLISTS_COLLECTION.legacyKey, value: JSON.stringify(currentBrowserLocalDocument('watchlists', {})) };
  const currentVersions = BROWSER_LOCAL_COLLECTIONS.map(({ id, legacyKey, empty }) => [legacyKey, currentBrowserLocalDocument(id, empty()).version] as const);
  await page.evaluate(async ({ databaseName, values, clearStorage, watchlists, currentVersions }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(databaseName);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error(`Could not reset ${databaseName} for the migration fixture.`));
    });
    if (clearStorage) localStorage.clear();
    for (const [key, value] of Object.entries(values)) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
    const current = currentVersions.flatMap(([key, version]) => {
      const saved = localStorage.getItem(key);
      if (saved === null) return [];
      try { return [JSON.parse(saved)?.version === version]; } catch { return [false]; }
    });
    if (current.length && current.every(Boolean) && !(watchlists.key in values) && localStorage.getItem(watchlists.key) === null) {
      localStorage.setItem(watchlists.key, watchlists.value);
    }
  }, { databaseName: LOCAL_DATA_DATABASE_NAME, values: entries, clearStorage: options.clearStorage === true, watchlists, currentVersions });
  await page.goto(destination);
}

export async function failBrowserLocalManifestWrites(page: Page, collection: string) {
  await page.evaluate((collectionId) => {
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.name === 'manifests'
        && value !== null
        && typeof value === 'object'
        && (value as { collection?: unknown }).collection === collectionId) {
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      }
      return key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key);
    };
  }, collection);
}

export async function failNextBrowserLocalManifestWrite(page: Page, collection: string) {
  await page.evaluate((collectionId) => {
    const originalPut = IDBObjectStore.prototype.put;
    let pending = true;
    IDBObjectStore.prototype.put = function put(value: unknown, key?: IDBValidKey) {
      if (pending
        && this.name === 'manifests'
        && value !== null
        && typeof value === 'object'
        && Reflect.get(value, 'collection') === collectionId) {
        pending = false;
        throw new DOMException('Storage quota exceeded once', 'QuotaExceededError');
      }
      return key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key);
    };
  }, collection);
}

export async function failBrowserLocalReads(page: Page) {
  await page.evaluate(() => {
    const originalGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function get(query: IDBValidKey | IDBKeyRange) {
      if (this.name === 'manifests') {
        throw new DOMException('Browser-local reads are unavailable', 'InvalidStateError');
      }
      return originalGet.call(this, query);
    };
  });
}

export async function failBrowserLocalCollectionReads(
  page: Page,
  collection: BrowserLocalCollectionId,
) {
  const installFailure = (collectionId: BrowserLocalCollectionId) => {
    const originalGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function get(query: IDBValidKey | IDBKeyRange) {
      if (this.name === 'manifests' && query === collectionId) {
        throw new DOMException(`Browser-local ${collectionId} reads are unavailable`, 'InvalidStateError');
      }
      return originalGet.call(this, query);
    };
  };
  await page.evaluate(installFailure, collection);
}

export async function failNextBrowserLocalCollectionRead(
  page: Page,
  collection: BrowserLocalCollectionId,
) {
  await page.evaluate((collectionId) => {
    const originalGet = IDBObjectStore.prototype.get;
    let pending = true;
    IDBObjectStore.prototype.get = function get(query: IDBValidKey | IDBKeyRange) {
      if (pending && this.name === 'manifests' && query === collectionId) {
        pending = false;
        throw new DOMException(`Browser-local ${collectionId} read is unavailable once`, 'InvalidStateError');
      }
      return originalGet.call(this, query);
    };
  }, collection);
}

export async function failNextBrowserLocalCollectionReadAfterWrite(
  page: Page,
  collection: BrowserLocalCollectionId,
) {
  await page.evaluate((collectionId) => {
    const originalGet = IDBObjectStore.prototype.get;
    const originalPut = IDBObjectStore.prototype.put;
    let active = true;
    let failNextRead = false;
    IDBObjectStore.prototype.put = function put(value: unknown, key?: IDBValidKey) {
      if (active
        && this.name === 'manifests'
        && value
        && typeof value === 'object'
        && Reflect.get(value, 'collection') === collectionId) failNextRead = true;
      return key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key);
    };
    IDBObjectStore.prototype.get = function get(query: IDBValidKey | IDBKeyRange) {
      if (active && failNextRead && this.name === 'manifests' && query === collectionId) {
        active = false;
        failNextRead = false;
        throw new DOMException(`Browser-local ${collectionId} post-write read is unavailable`, 'InvalidStateError');
      }
      return originalGet.call(this, query);
    };
  }, collection);
}

/** Close an open disclosure and open it again in one task, before the browser can report either change. */
export async function reopenDisclosureAtOnce(summary: Locator): Promise<void> {
  await summary.evaluate((element: HTMLElement) => { element.click(); element.click(); });
}

export async function holdBrowserLocalTransaction(page: Page): Promise<() => Promise<void>> {
  await page.evaluate((databaseName) => new Promise<void>((resolve, reject) => {
    const state = { released: false, finished: false };
    const target = window as typeof window & { heldLocalTransaction?: typeof state };
    if (target.heldLocalTransaction && !target.heldLocalTransaction.finished) {
      reject(new Error('A browser-local transaction is already held.'));
      return;
    }
    target.heldLocalTransaction = state;
    const request = indexedDB.open(databaseName);
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('manifests', 'readwrite');
      const store = transaction.objectStore('manifests');
      const deadline = performance.now() + 20_000;
      transaction.oncomplete = () => { state.finished = true; database.close(); };
      transaction.onabort = () => { state.finished = true; database.close(); reject(transaction.error); };
      const keepAlive = () => {
        const read = store.get('__held_transaction_control__');
        read.onerror = () => reject(read.error);
        read.onsuccess = () => {
          resolve();
          if (!state.released && performance.now() < deadline) keepAlive();
          else if (!state.released) transaction.abort();
        };
      };
      keepAlive();
    };
  }), LOCAL_DATA_DATABASE_NAME);
  return async () => {
    await page.evaluate(() => {
      const state = (window as typeof window & { heldLocalTransaction?: { released: boolean } }).heldLocalTransaction;
      if (state) state.released = true;
    });
    await expect.poll(() => page.evaluate(() =>
      (window as typeof window & { heldLocalTransaction?: { finished: boolean } }).heldLocalTransaction?.finished
    )).toBe(true);
  };
}

/** Hold one real commit's acknowledgement without blocking unrelated collections. */
export async function holdNextBrowserLocalCommitAcknowledgement(page: Page, collection: BrowserLocalCollectionId) {
  await page.evaluate(collectionId => {
    const descriptor = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    if (!descriptor?.set) throw new Error('Native transaction completion is unavailable.');
    const originalPut = IDBObjectStore.prototype.put;
    let transaction: IDBTransaction | null = null;
    let acknowledge: (() => void) | null = null;
    let released = false;
    const state = { held: false, release: () => {
      released = true;
      IDBObjectStore.prototype.put = originalPut;
      Object.defineProperty(IDBTransaction.prototype, 'oncomplete', descriptor);
      acknowledge?.();
      acknowledge = null;
    } };
    (window as typeof window & { heldCommitAcknowledgement?: typeof state }).heldCommitAcknowledgement = state;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...descriptor,
      set(this: IDBTransaction, callback: IDBTransaction['oncomplete']) {
        descriptor.set!.call(this, callback && ((event: Event) => {
          if (this === transaction && !released) {
            state.held = true;
            acknowledge = () => callback.call(this, event);
          } else callback.call(this, event);
        }));
      },
    });
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (!transaction && this.name === 'manifests' && value !== null && typeof value === 'object'
        && Reflect.get(value, 'collection') === collectionId) transaction = this.transaction;
      return key === undefined ? originalPut.call(this, value) : originalPut.call(this, value, key);
    };
  }, collection);
  return {
    wait: () => expect.poll(() => page.evaluate(() =>
      (window as typeof window & { heldCommitAcknowledgement?: { held: boolean } }).heldCommitAcknowledgement?.held
    )).toBe(true),
    release: () => page.evaluate(() =>
      (window as typeof window & { heldCommitAcknowledgement?: { release: () => void } }).heldCommitAcknowledgement?.release()
    ),
  };
}

export async function holdBrowserLocalReads(page: Page, delayMs = 750, triggerSelector?: string) {
  await page.evaluate(({ databaseName, delay, selector }) => new Promise<void>((resolve, reject) => {
    const trigger = selector ? document.querySelector<HTMLElement>(selector) : null;
    if (selector && !trigger) {
      reject(new Error(`Could not find the browser-local read hold trigger: ${selector}`));
      return;
    }
    const readyDeadline = performance.now() + 5_000;
    const openReadyDatabase = () => {
      const openRequest = indexedDB.open(databaseName);
      let abortedEmptyCreation = false;
      openRequest.onupgradeneeded = () => {
        // Production owns schema creation. Aborting here keeps this timing
        // helper from winning the race and creating an empty test database.
        abortedEmptyCreation = true;
        openRequest.transaction?.abort();
      };
      openRequest.onerror = () => {
        if (abortedEmptyCreation && performance.now() < readyDeadline) {
          window.requestAnimationFrame(() => openReadyDatabase());
          return;
        }
        reject(openRequest.error);
      };
      openRequest.onsuccess = () => {
        const database = openRequest.result;
        if (!database.objectStoreNames.contains('manifests')) {
          database.close();
          if (performance.now() < readyDeadline) {
            window.requestAnimationFrame(() => openReadyDatabase());
            return;
          }
          reject(new Error('Browser-local manifests store was not ready before the read hold deadline.'));
          return;
        }
        const transaction = database.transaction('manifests', 'readwrite');
        const store = transaction.objectStore('manifests');
        const releaseAt = performance.now() + delay;
        let started = false;
        const keepAlive = () => {
          const request = store.get('__playwright_read_hold__');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            if (!started) {
              started = true;
              // Trigger inside the page task that observes the active hold so
              // constrained full-suite workers cannot let a timed hold expire
              // between separate host-side Playwright commands.
              trigger?.click();
              resolve();
            }
            if (performance.now() < releaseAt) keepAlive();
            else database.close();
          };
        };
        keepAlive();
      };
    };
    openReadyDatabase();
  }), { databaseName: LOCAL_DATA_DATABASE_NAME, delay: delayMs, selector: triggerSelector });
}

// Computed content of a pseudo-element - used to check the CSS-only
// data-label treatment that only applies to Bulk's stacked mobile cards.
export async function pseudoContent(locator: Locator, pseudo: '::before' | '::after') {
  return locator.evaluate((el, p) => window.getComputedStyle(el, p).content, pseudo);
}

// Fills Bulk's domain queue and runs it to completion. Shared by every Bulk
// spec that needs a finished scan rather than just the empty queue state.
export async function runBulkScan(page: Page, domains: string[], { failed = 0 }: { failed?: number } = {}) {
  // A completed run shrinks the inputs to an editable summary.
  const edit = page.getByRole('button', { name: 'Edit inputs', exact: true });
  if (await edit.isVisible()) await edit.click();
  await page.locator('#domains').fill(domains.join('\n'));
  await page.getByRole('button', { name: `Scan ${domains.length} domain${domains.length === 1 ? '' : 's'}` }).click();
  const expected = failed
    ? `Attempted ${domains.length} of ${domains.length} lookups · ${domains.length - failed} returned results · ${failed} failed.`
    : `Completed ${domains.length} of ${domains.length} lookups.`;
  await expect(page.locator('.status')).toHaveText(expected, {
    timeout: 20_000,
  });
}
