#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser, Page } from '@playwright/test';

import type { WatchlistComparableRecord } from '../packages/workspace/watchlist-history.mts';
import {
  applyReviewedWatchlistUpdate,
  planWatchlistUpdate,
  serializeWatchlistExport,
  type WatchlistCollection,
} from '../packages/workspace/watchlist-store.mts';
import { assertFrontendBuildIntegrity, FRONTEND_BUILD_INTEGRITY_MARKER } from './frontend-build-integrity.mts';
import { pathIsWithin } from './maintainer-tool-helpers.mts';

/*
 * An opt-in local measurement of the Monitor page. It is not a test and no gate runs it: elapsed times describe one
 * computer at one moment. Each time runs from the input to the end of the rendering step that brings the result into
 * view. That is a proxy. The browser composites and displays the frame after it, which a page cannot observe.
 */

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIST_NAME = 'Busy';
const WIDTH = 1280, HEIGHT = 1200, MIN_HEIGHT = 600, MAX_HEIGHT = 2_160;
/** Waiting domains on one page of a list. */
const WAITING_PAGE = 25;
const ACTION_TIMEOUT_MS = 30_000;
export const MONITOR_BENCHMARK_TARGET_MS = 100;
export const MAX_MONITOR_BENCHMARK_SAMPLES = 200;
export const MONITOR_BENCHMARK_BROWSERS = Object.freeze(['chromium', 'firefox', 'webkit'] as const);
export const MONITOR_BENCHMARK_SIZES = Object.freeze({
  small: Object.freeze({ domains: 60, checks: 4, samples: 20 }),
  large: Object.freeze({ domains: 2_000, checks: 13, samples: 30 }),
});

export type MonitorBenchmarkOptions = Readonly<{
  browser: typeof MONITOR_BENCHMARK_BROWSERS[number];
  size: keyof typeof MONITOR_BENCHMARK_SIZES;
  storage: 'encrypted' | 'plain';
  samples: number;
  height: number;
  port: number;
  output: string | null;
}>;
/**
 * Milliseconds from the input. `acknowledged` is a statement that the work has started. It is never counted as the result.
 * `result` is what the action is for. If it stays outside the window, `offScreen` flags the first draw as a fallback. `saved` is durable completion.
 * `settled` is when the page stopped changing.
 */
type Measured = Readonly<{
  acknowledged: number | null; result: number; offScreen: boolean; saved: number | null; settled: number; longestGap: number;
}>;
export type MonitorBenchmarkSample = Measured & Readonly<{ action: string; cold: boolean }>;
type Spread = Readonly<{ p50: number; p95: number; max: number }>;
export type MonitorBenchmarkSummary = Readonly<{
  action: string; samples: number; acknowledged: Spread | null; result: Spread; overTarget: number; offScreen: number;
  saved: Spread | null; settled: Spread; gap: Spread; cold: number | null;
}>;

/** Every visit reviews one domain, and still needs a second page of waiting ones with a domain that follows the reviewed one. */
export const maximumMonitorBenchmarkSamples = (size: keyof typeof MONITOR_BENCHMARK_SIZES) =>
  Math.min(MAX_MONITOR_BENCHMARK_SAMPLES, MONITOR_BENCHMARK_SIZES[size].domains - WAITING_PAGE - 2);

const USAGE = `Usage: node tools/monitor-performance-benchmark.mts --browser chromium|firefox|webkit
  [--size small|large] [--storage encrypted|plain] [--samples COUNT] [--height ${MIN_HEIGHT}-${MAX_HEIGHT}] [--port 1024-65535] [--output FILE]
Measures one browser against the existing production build. COUNT is up to ${maximumMonitorBenchmarkSamples('small')} for small lists and ${maximumMonitorBenchmarkSamples('large')} for large ones.
FILE must be a new file in a folder outside the repository.`;

export function parseMonitorBenchmarkArguments(args: readonly string[]): MonitorBenchmarkOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]!, value = args[index + 1];
    if (!['--browser', '--size', '--storage', '--samples', '--height', '--port', '--output'].includes(name) || !value || values.has(name)) throw new TypeError(USAGE);
    values.set(name, value);
  }
  const browser = MONITOR_BENCHMARK_BROWSERS.find(item => item === values.get('--browser'));
  const size = values.get('--size') ?? 'large', storage = values.get('--storage') ?? 'encrypted';
  if (!browser || (size !== 'small' && size !== 'large') || (storage !== 'encrypted' && storage !== 'plain')) throw new TypeError(USAGE);
  const whole = (name: string, fallback: number, least: number, most: number) => {
    const value = Number(values.get(name) ?? fallback);
    if (!Number.isSafeInteger(value) || value < least || value > most) throw new TypeError(USAGE);
    return value;
  };
  const output = values.get('--output');
  return {
    browser, size, storage, samples: whole('--samples', MONITOR_BENCHMARK_SIZES[size].samples, 1, maximumMonitorBenchmarkSamples(size)),
    height: whole('--height', HEIGHT, MIN_HEIGHT, MAX_HEIGHT), port: whole('--port', 4173, 1_024, 65_535), output: output === undefined ? null : path.resolve(output),
  };
}

/** Create the report before anything is measured. An existing file, a link and every folder that is really in the repository are refused. */
export function createMonitorBenchmarkReport(file: string, repositoryRoot = REPOSITORY_ROOT): number {
  let folder: string;
  try { folder = realpathSync.native(path.dirname(file)); } catch { throw new TypeError('The folder of the output file does not exist.'); }
  const root = realpathSync.native(repositoryRoot);
  if (folder === root || pathIsWithin(root, folder)) throw new TypeError('Choose an output file outside the repository.');
  try { return openSync(path.join(folder, path.basename(file)), 'wx', 0o600); } catch (cause) {
    throw new TypeError((cause as NodeJS.ErrnoException).code === 'EEXIST' ? 'The output file exists already. Choose a new one.' : 'The output file could not be created.');
  }
}

/** The nearest-rank percentile: always a time that was measured. */
export function nearestRank(values: readonly number[], percentile: number): number {
  if (!values.length) throw new TypeError('A percentile needs at least one value.');
  return [...values].sort((left, right) => left - right)[Math.max(0, Math.ceil(percentile * values.length) - 1)]!;
}

const spread = (values: readonly number[]): Spread | null =>
  values.length ? { p50: nearestRank(values, 0.5), p95: nearestRank(values, 0.95), max: Math.max(...values) } : null;

/** Warm samples only. The first visit has cold code and caches, so its time is listed by itself. */
export function summarizeMonitorBenchmark(samples: readonly MonitorBenchmarkSample[]): MonitorBenchmarkSummary[] {
  return [...new Set(samples.map(sample => sample.action))].map(action => {
    const all = samples.filter(sample => sample.action === action), warm = all.filter(sample => !sample.cold), used = warm.length ? warm : all;
    const recorded = (part: 'acknowledged' | 'saved') => used.flatMap(sample => sample[part] === null ? [] : [sample[part]]);
    return {
      action, samples: used.length, acknowledged: spread(recorded('acknowledged')), result: spread(used.map(sample => sample.result))!,
      overTarget: used.filter(sample => sample.result > MONITOR_BENCHMARK_TARGET_MS).length, offScreen: used.filter(sample => sample.offScreen).length,
      saved: spread(recorded('saved')), settled: spread(used.map(sample => sample.settled))!, gap: spread(used.map(sample => sample.longestGap))!, cold: all.find(sample => sample.cold)?.result ?? null,
    };
  });
}

/** Every domain changes three mail values at every check, so a small saved list opens into many records. */
export function monitorBenchmarkWatchlists(domains: number, checks: number): WatchlistCollection {
  let lists: WatchlistCollection = {};
  for (let check = 0; check < checks; check++) {
    const at = new Date(Date.UTC(2026, 5, 1) + check * 3_600_000).toISOString(), present = check % 2 === 1;
    const rows = Array.from({ length: domains }, (_, index): WatchlistComparableRecord => ({
      domain: `d${index}.example`, scanDepth: 'deep', observedAt: at, availability: 'registered',
      hasMx: present, hasSpf: present, hasDmarc: present, mutationTypes: [],
    }));
    lists = applyReviewedWatchlistUpdate(lists, planWatchlistUpdate(lists, LIST_NAME, rows, 'deep', 'merge'), at).watchlists;
  }
  return lists;
}

/** Content that must be drawn. `not` is the text that the same place had before the input. */
type Shown = Readonly<{ selector: string; text?: string; not?: string }>;
type Watched = Readonly<{ acknowledged?: Shown; result: Shown; saved?: Shown }>;
type BenchmarkWindow = typeof globalThis & { monitorBenchmark: (watched: Watched, typed: boolean) => Promise<Measured> };

/** Runs in the page. It reads the page once a frame and adds nothing to it. */
function installMeasurement(): void {
  const QUIET_MS = 250;
  const matching = ({ selector, text, not }: Shown) => [...document.querySelectorAll(selector)].filter(element => {
    const content = element.textContent?.trim() ?? '';
    return content !== '' && (text === undefined || content.includes(text)) && content !== not;
  });
  /** Whether the content is drawn, and whether that is inside the window. */
  const drawn = (wanted: Shown) => {
    const boxes = matching(wanted).map(element => element.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0);
    return { any: boxes.length > 0, onScreen: boxes.some(box => box.bottom > 0 && box.top < innerHeight) };
  };
  (globalThis as BenchmarkWindow).monitorBenchmark = (watched, typed) => new Promise((resolve, reject) => {
    const wanted = Object.entries(watched) as ['acknowledged' | 'result' | 'saved', Shown][];
    const seen = new Map<string, number>(), found = new Set<string>();
    let input: number | null = null, last = performance.now(), busyUntil = last, longestGap = 0, offScreen = false, elements = 0, changed = 0, done = false;
    // A message sent from a frame callback arrives when the page has finished the style, layout and paint work of that frame.
    const afterRendering = (record: (at: number) => void) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { record(performance.now()); channel.port1.close(); };
      channel.port2.postMessage(null);
    };
    addEventListener(typed ? 'keydown' : 'click', event => {
      // The page has not handled the click yet. Whatever matches now would not be a result of it, on screen or not.
      const early = wanted.find(([, value]) => matching(value).length > 0);
      if (early || !event.isTrusted) { reject(new Error(early ? `The ${early[0]} content was there before the input: ${JSON.stringify(early[1])}` : 'The input was not a real one.')); return; }
      input = event.timeStamp;
      last = Math.max(last, input);
      busyUntil = performance.now();
    }, { capture: true, once: true });
    const complete = () => wanted.every(([name]) => name === 'acknowledged' || seen.has(name));
    const beat = () => {
      const now = performance.now();
      if (input !== null) {
        longestGap = Math.max(longestGap, now - last);
        if (now - last > 30) busyUntil = now;
        const settled = Math.max(busyUntil, changed, ...seen.values());
        if (complete() && now - settled > QUIET_MS) {
          const since = (name: string) => seen.has(name) ? seen.get(name)! - input! : null;
          done = true;
          resolve({ acknowledged: since('acknowledged'), result: since('result')!, offScreen, saved: since('saved'), settled: settled - input, longestGap });
          return;
        }
      }
      last = now;
      setTimeout(beat, 0);
    };
    const frame = () => {
      const count = document.getElementsByTagName('*').length;
      if (input !== null && count !== elements) afterRendering(at => { changed = at; });
      elements = count;
      if (input !== null) for (const [name, value] of wanted) {
        // A page turn can draw the new rows one frame before focus scrolls them into view.
        const waitingForScroll = name === 'result' && offScreen;
        if (found.has(name) && !waitingForScroll) continue;
        const { any, onScreen } = drawn(value);
        if (!onScreen && (name !== 'result' || !any || waitingForScroll)) continue;
        if (waitingForScroll) seen.delete(name);
        found.add(name);
        if (name === 'result') offScreen = !onScreen;
        afterRendering(at => { seen.set(name, at); });
      }
      if (!done) requestAnimationFrame(frame);
    };
    setTimeout(beat, 0);
    requestAnimationFrame(frame);
  });
}

const PASSPHRASE = 'local synthetic benchmark only';

async function measure(page: Page, watched: Watched, act: () => Promise<void>, typed = false): Promise<Measured> {
  const result = page.evaluate(([value, key]) => (globalThis as BenchmarkWindow).monitorBenchmark(value, key), [watched, typed] as const);
  await act();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Not shown in ${ACTION_TIMEOUT_MS} ms: ${JSON.stringify(watched)}`)), ACTION_TIMEOUT_MS); });
  try { return await Promise.race([result, late]); } finally { clearTimeout(timer); }
}

const consoleLink = (page: Page, name: string) => page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name, exact: true });
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) });
/** The first useful row: a saved list with the number of domains that are waiting. */
const LISTS: Shown = { selector: '.list.card', text: 'to review' };
const FIRST_ROW = '.waiting-row:first-child h4';

async function prepareWorkspace(page: Page, options: MonitorBenchmarkOptions, lists: WatchlistCollection): Promise<void> {
  if (options.storage === 'encrypted') {
    await page.goto('/dashboard');
    const panel = page.getByRole('region', { name: 'Browser workspaces', exact: true }), disclosure = page.locator('#workspaces');
    await disclosure.waitFor();
    await page.waitForLoadState('networkidle');
    if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click();
    await panel.getByLabel('New workspace name', { exact: true }).fill('Benchmark');
    await panel.getByRole('checkbox', { name: 'Encrypt saved workspace records', exact: true }).check();
    await panel.getByLabel('New workspace passphrase', { exact: true }).fill(PASSPHRASE);
    await panel.getByLabel('Repeat workspace passphrase', { exact: true }).fill(PASSPHRASE);
    await panel.getByRole('button', { name: 'Create workspace', exact: true }).click();
    await panel.getByRole('button', { name: 'Open workspace Benchmark', exact: true }).click();
    await Promise.all([page.waitForEvent('load'), panel.getByRole('button', { name: 'Switch workspace', exact: true }).click()]);
  }
  await page.goto('/monitor?view=watchlists');
  if (options.storage === 'encrypted') {
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(PASSPHRASE);
    await button(page, 'Unlock workspace').click();
  }
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'lists.json', mimeType: 'application/json', buffer: Buffer.from(serializeWatchlistExport(lists)) });
  await page.getByRole('status').filter({ hasText: 'Imported 1 new' }).waitFor();
}

/** One whole visit: a new document, one list, its changes and history, a review, the inbox and back. Null means that this build has no such control. */
async function* visit(page: Page, options: MonitorBenchmarkOptions, reviewed: number): AsyncGenerator<readonly [string, Measured | null]> {
  if (options.storage === 'encrypted') {
    await page.goto('/monitor?view=watchlists');
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(PASSPHRASE);
    yield ['Reopen the encrypted workspace', await measure(page,
      { acknowledged: { selector: '.workspace-unlock button', text: 'Unlocking' }, result: LISTS }, () => button(page, 'Unlock workspace').click())];
  } else {
    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');
    yield ['Open the lists', await measure(page, { acknowledged: { selector: 'h1', text: 'Monitoring' }, result: LISTS }, () => consoleLink(page, 'Monitoring').click())];
  }
  // The reviews of the earlier visits were read back from storage by this new document.
  const list = page.getByRole('list', { name: 'Saved watchlists', exact: true }).getByRole('listitem').filter({ has: page.getByRole('heading', { name: LIST_NAME, exact: true }) });
  const waitingDomains = (await list.getByText(/ to review$/u).textContent())?.replace(/\D/gu, '');
  if (Number(waitingDomains) !== MONITOR_BENCHMARK_SIZES[options.size].domains - reviewed) throw new Error(`Expected ${reviewed} saved reviews, but ${waitingDomains} domains are waiting.`);
  await list.evaluate(element => element.scrollIntoView({ block: 'start' }));
  yield ['Select the list', await measure(page, { result: { selector: FIRST_ROW } },
    () => list.getByRole('button', { name: 'Review changes', exact: true }).click())];

  const first = await page.locator(FIRST_ROW).textContent() ?? '';
  const waiting = page.getByRole('navigation', { name: 'Pages of changes awaiting review', exact: true });
  yield ['Next page of waiting changes', await measure(page, { result: { selector: FIRST_ROW, not: first } },
    () => waiting.getByRole('button', { name: /^Next/u }).click())];

  const check = page.locator('.history .events article').first(), toggle = check.locator('summary').first();
  const expand = 'Expand the changes of a check', page2 = 'Next page of a check';
  if (await toggle.count()) {
    await toggle.scrollIntoViewIfNeeded();
    yield [expand, await measure(page, { result: { selector: '.history .events article:first-child li:first-child' } }, () => toggle.click())];
  } else yield [expand, null];
  const next = check.getByRole('button', { name: /^Next/u });
  if (await next.count()) {
    const change = await check.locator('li').first().textContent() ?? '';
    yield [page2, await measure(page, { result: { selector: '.history .events article:first-child li:first-child', not: change } }, () => next.click())];
  } else yield [page2, null];
  // Only a list with more domains than its choices can show has a search.
  if (options.size === 'large') {
    const search = page.getByLabel('Find a domain', { exact: true }), matches = '#watchlist-history-matches';
    // Type the prefix to place the caret. End scrolls the page on some platforms.
    await search.click();
    await search.pressSequentially('d1');
    const before = await page.locator(matches).textContent() ?? '';
    yield ['Type one letter in the domain search', await measure(page, { result: { selector: matches, not: before.trim() } }, () => search.press('9'), true)];
    if (await search.inputValue() !== 'd19') throw new Error('The domain search did not append the measured character.');
    await search.fill('');
  }
  const domain = await page.locator(FIRST_ROW).textContent() ?? '';
  yield ['Open the history of one domain', await measure(page, { result: { selector: '#domain-history-heading', text: domain } },
    () => button(page, `History of ${domain}`).click())];

  yield ['Mark one domain as reviewed', await measure(page, {
    acknowledged: { selector: '.outstanding [role="status"]', text: 'Saving' },
    result: { selector: FIRST_ROW, not: domain },
    saved: { selector: '.outstanding [role="status"]', text: 'marked as reviewed' },
  }, () => button(page, /^Mark as reviewed: /u).first().click())];

  yield ['Open the review inbox', await measure(page, { result: { selector: '.review-inbox .items > li' } }, () => consoleLink(page, 'Review inbox').click())];
  yield ['Return to the lists', await measure(page, { result: LISTS }, () => consoleLink(page, 'Monitoring').click())];
}

const load = () => os.loadavg().map(value => value.toFixed(1)).join(' ');
const ms = (value: number | null | undefined) => typeof value === 'number' ? value.toFixed(0) : '-';

export function formatMonitorBenchmark(rows: readonly MonitorBenchmarkSummary[]): string {
  const heading = ['Action', 'n', 'started p95', 'result p50', 'p95', 'max', `>${MONITOR_BENCHMARK_TARGET_MS}`, 'off screen', 'cold', 'saved p50', 'p95', 'max', 'settled p50', 'p95', 'gap p50', 'p95', 'max'];
  const lines = rows.map(({ action, samples, acknowledged, result, overTarget, offScreen, cold, saved, settled, gap }) => [action, String(samples), ms(acknowledged?.p95),
    ms(result.p50), ms(result.p95), ms(result.max), String(overTarget), String(offScreen), ms(cold), ms(saved?.p50), ms(saved?.p95), ms(saved?.max),
    ms(settled.p50), ms(settled.p95), ms(gap.p50), ms(gap.p95), ms(gap.max)]);
  const widths = heading.map((_, column) => Math.max(...[heading, ...lines].map(line => line[column]!.length)));
  return [heading, ...lines].map(line => line.map((cell, column) => column ? cell.padStart(widths[column]!) : cell.padEnd(widths[column]!)).join('  ')).join('\n');
}

async function run(options: MonitorBenchmarkOptions): Promise<number> {
  assertFrontendBuildIntegrity(REPOSITORY_ROOT);
  const build = createHash('sha256').update(readFileSync(path.join(REPOSITORY_ROOT, FRONTEND_BUILD_INTEGRITY_MARKER))).digest('hex');
  const origin = `http://127.0.0.1:${options.port}`;
  if (await fetch(origin).then(() => true, () => false)) throw new Error(`Port ${options.port} is in use. Stop that program or choose another port.`);
  const { domains, checks } = MONITOR_BENCHMARK_SIZES[options.size], started = new Date().toISOString(), loadBefore = load();
  const lists = monitorBenchmarkWatchlists(domains, checks);
  const report = options.output ? createMonitorBenchmarkReport(options.output) : null;
  const password = randomUUID();
  const server = spawn(process.execPath, ['--import', './tools/browser-server-egress-guard.mts', './tools/browser-fixture-server.mts'], {
    cwd: REPOSITORY_ROOT, stdio: 'ignore',
    env: { ...process.env, PORT: String(options.port), SITE_PASSWORD: password, SESSION_SECRET: randomUUID() },
  });
  const samples: MonitorBenchmarkSample[] = [], errors: string[] = [], missing = new Set<string>();
  let browser: Browser | undefined;
  try {
    for (let attempt = 0; !await fetch(origin).then(() => true, () => false); attempt++) {
      if (attempt === 100 || server.exitCode !== null) throw new Error('The local server did not start.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    browser = await (await import('@playwright/test'))[options.browser].launch();
    const context = await browser.newContext({ baseURL: origin, viewport: { width: WIDTH, height: options.height } });
    const login = await context.request.post('/api/login', { data: { password }, headers: { Origin: origin } });
    if (!login.ok()) throw new Error('Could not sign in to the local benchmark.');
    await context.addInitScript(installMeasurement);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await prepareWorkspace(page, options, lists);
    for (let cycle = 0; cycle <= options.samples; cycle++) {
      for await (const [action, measured] of visit(page, options, cycle)) {
        if (measured) samples.push({ action, cold: cycle === 0, ...measured });
        else missing.add(action);
      }
    }
  } finally {
    const version = browser?.version();
    await browser?.close();
    server.kill();
    const summary = summarizeMonitorBenchmark(samples);
    const contents = { ...options, version, domains, checks, started, build, node: process.version, computer: `${os.cpus()[0]?.model ?? 'unknown'}, ${os.platform()} ${os.release()}`,
      load: { before: loadBefore, after: load() }, targetMs: MONITOR_BENCHMARK_TARGET_MS, summary, missing: [...missing], errors, samples };
    process.stdout.write([
      `${options.browser} ${version ?? ''}, ${options.storage}, ${domains} domains, ${checks} checks, build ${build.slice(0, 12)}, load ${loadBefore} then ${load()}`,
      `Milliseconds from the input to the rendering step that brings the result into view. Window ${WIDTH} by ${options.height}. ${errors.length} page errors.`,
      '"Started" only says that the work has begun. "Off screen" counts results that stayed outside the window, timed at first draw.',
      '"Cold" is the first visit, which the other columns leave out. "Saved" is durable completion. "Settled" is when the page stopped changing. "Gap" is the longest pause.',
      formatMonitorBenchmark(summary), ...(missing.size ? [`Not measured, because this build has no such control: ${[...missing].join(', ')}.`] : []), ''].join('\n'));
    if (report !== null) { writeFileSync(report, `${JSON.stringify(contents, null, 2)}\n`); closeSync(report); }
  }
  return errors.length || missing.size ? 1 : 0;
}

export async function main(args = process.argv.slice(2)): Promise<number> {
  try {
    return await run(parseMonitorBenchmarkArguments(args));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'The Monitor measurement failed.'}\n`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
