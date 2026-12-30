#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, linkSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Locator, Page } from '@playwright/test';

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
const ACTION_TIMEOUT_MS = 30_000, CLOSE_TIMEOUT_MS = 10_000;
export const MONITOR_BENCHMARK_TARGET_MS = 100;
export const MAX_MONITOR_BENCHMARK_SAMPLES = 200;
/** The longest that one action can take before its measurement ends without a time. */
export const MAX_MONITOR_BENCHMARK_ACTION_MS = 2 * ACTION_TIMEOUT_MS;
/**
 * How the times are taken. Reports with different numbers must not be compared. The first method, which its reports do not name, pressed a
 * console link while the page could still be moving. The second first waits until the link stands still, and lists as `ready` how long it moved.
 */
export const MONITOR_BENCHMARK_METHOD = 2;
export const MONITOR_BENCHMARK_BROWSERS = Object.freeze(['chromium', 'firefox', 'webkit'] as const);
export const MONITOR_BENCHMARK_SIZES = Object.freeze({
  small: Object.freeze({ domains: 60, checks: 4, samples: 20 }),
  large: Object.freeze({ domains: 2_000, checks: 13, samples: 30 }),
});

const ACTIONS = Object.freeze({
  reopen: 'Reopen the encrypted workspace', open: 'Open the lists', select: 'Select the list', nextWaiting: 'Next page of waiting changes',
  expand: 'Expand the changes of a check', nextChanges: 'Next page of a check', search: 'Type one letter in the domain search',
  history: 'Open the history of one domain', review: 'Mark one domain as reviewed', inbox: 'Open the review inbox', back: 'Return to the lists',
});
/** The one action with a durable save, and the actions that press a console link. */
export const MONITOR_BENCHMARK_SAVED_ACTION = ACTIONS.review;
export const MONITOR_BENCHMARK_LINK_ACTIONS: readonly string[] = Object.freeze([ACTIONS.open, ACTIONS.inbox, ACTIONS.back]);

/** Every action of one visit, in its order. */
export const monitorBenchmarkActions = ({ size, storage }: Pick<MonitorBenchmarkOptions, 'size' | 'storage'>): readonly string[] => [
  storage === 'encrypted' ? ACTIONS.reopen : ACTIONS.open, ACTIONS.select, ACTIONS.nextWaiting, ACTIONS.expand, ACTIONS.nextChanges,
  ...(size === 'large' ? [ACTIONS.search] : []), ACTIONS.history, ACTIONS.review, ACTIONS.inbox, ACTIONS.back,
];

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
type Timed = Readonly<{
  acknowledged: number | null; result: number; offScreen: boolean; saved: number | null; settled: number; longestGap: number;
}>;
/**
 * `ready` runs from the end of the request to scroll to a console link until the last change of layout or place before the press. It leaves out
 * the wait for the link to appear, the scroll request and the fixed time without a change that confirms the rest. Null for every other control.
 */
type Measured = Timed & Readonly<{ ready: number | null }>;
export type MonitorBenchmarkSample = Measured & Readonly<{ action: string; cold: boolean }>;
type Spread = Readonly<{ p50: number; p95: number; max: number }>;
export type MonitorBenchmarkSummary = Readonly<{
  action: string; samples: number; ready: Spread | null; acknowledged: Spread | null; result: Spread | null; overTarget: number | null; offScreen: number | null;
  saved: Spread | null; settled: Spread | null; gap: Spread | null; cold: number | null;
}>;
/**
 * What a run measured, whether or not it came to its end. `missing` names the actions that this build has no control for.
 * `pageErrors` is only a count, because the text of an error can hold what the page was showing. For the same reason, `stopped` only
 * names the place where a run ended early.
 */
export type MonitorBenchmarkObservations = Readonly<{
  samples: readonly MonitorBenchmarkSample[]; completedVisits: number; missing: readonly string[]; pageErrors: number; stopped: string | null;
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
  const destination = path.join(folder, path.basename(file));
  try {
    if (process.platform !== 'win32') return openSync(destination, 'wx', 0o600);

    // Exclusive creation on Windows can follow a dangling file link. Claim the
    // requested name without opening it, keeping the handle to our own file.
    const temporary = path.join(folder, `.report-${randomUUID()}.tmp`);
    const report = openSync(temporary, 'wx', 0o600);
    try {
      try { linkSync(temporary, destination); }
      finally { unlinkSync(temporary); }
      return report;
    } catch (cause) {
      closeSync(report);
      throw cause;
    }
  } catch (cause) {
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

/** Warm samples only. The first visit has cold code and caches, so its time is listed by itself and never stands in for a warm one. */
export function summarizeMonitorBenchmark(samples: readonly MonitorBenchmarkSample[]): MonitorBenchmarkSummary[] {
  return [...new Set(samples.map(sample => sample.action))].map(action => {
    const all = samples.filter(sample => sample.action === action), warm = all.filter(sample => !sample.cold);
    const recorded = (part: 'ready' | 'acknowledged' | 'saved') => warm.flatMap(sample => sample[part] === null ? [] : [sample[part]]);
    return {
      action, samples: warm.length, ready: spread(recorded('ready')), acknowledged: spread(recorded('acknowledged')), result: spread(warm.map(sample => sample.result)),
      overTarget: warm.length ? warm.filter(sample => sample.result > MONITOR_BENCHMARK_TARGET_MS).length : null,
      offScreen: warm.length ? warm.filter(sample => sample.offScreen).length : null,
      saved: spread(recorded('saved')), settled: spread(warm.map(sample => sample.settled)), gap: spread(warm.map(sample => sample.longestGap)), cold: all.find(sample => sample.cold)?.result ?? null,
    };
  });
}

/** Whether every visit was finished without a page error, and how many counted times each action lacks. One uncounted visit comes before the counted ones. */
function completion(requestedSamples: number, { samples, completedVisits, missing, pageErrors, stopped }: MonitorBenchmarkObservations) {
  const lacking = new Map([...missing, ...samples.map(sample => sample.action)].map(action => [action, requestedSamples]));
  for (const { action, cold } of samples) if (!cold) lacking.set(action, lacking.get(action)! - 1);
  const missingSamples = [...lacking].filter(([, count]) => count > 0).map(([action, count]) => ({ action, count }));
  const requestedVisits = requestedSamples + 1;
  const complete = completedVisits === requestedVisits && !missing.length && !missingSamples.length && pageErrors === 0 && !stopped;
  return { complete, requestedSamples, requestedVisits, completedVisits, missingSamples, pageErrors, stopped };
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
/** The centre of a control that stands still, and how long it had moved before that. */
type Place = Readonly<{ x: number; y: number; ready: number }>;
type BenchmarkWindow = typeof globalThis & {
  /** Listens for the input before it returns. The other two belong to the measurement that this started last. */
  monitorBenchmarkStart: (watched: Watched, typed: boolean, target: Element | null) => void;
  monitorBenchmarkResult: () => Promise<Timed>;
  monitorBenchmarkMissing: () => string;
  monitorBenchmarkPlace: (target: Element, limit: number) => Promise<Place>;
  monitorBenchmarkContent: (element: Element) => string;
};

/** Runs in the page. It reads the page once a frame and adds nothing to it. */
export function installMeasurement(): void {
  const QUIET_MS = 250, QUIET_LOOKS = 5;
  /** The only reading of a place, both for its text before the input and for every later look at it. */
  const contentOf = (element: Element) => element.textContent?.trim() ?? '';
  (globalThis as BenchmarkWindow).monitorBenchmarkContent = contentOf;
  const matching = ({ selector, text, not }: Shown) => [...document.querySelectorAll(selector)].filter(element => {
    const content = contentOf(element);
    return content !== '' && (text === undefined || content.includes(text)) && content !== not;
  });
  /** Whether the content is drawn, and whether that is inside the window. */
  const drawn = (wanted: Shown) => {
    const boxes = matching(wanted).map(element => element.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0);
    return { any: boxes.length > 0, onScreen: boxes.some(box => box.bottom > 0 && box.top < innerHeight) };
  };
  /** Only the kind of element. Its text could be what the page was showing. */
  const kind = (element: unknown) => (element as Element | null)?.tagName ?? 'nothing';
  /**
   * Follow a control until the page has stopped scrolling and laying out, and a click on its centre would reach it. A driver looks at the
   * place of a control and presses a moment later, when a page that still moves can have something else there.
   */
  (globalThis as BenchmarkWindow).monitorBenchmarkPlace = (target, limit) => new Promise((resolve, reject) => {
    const started = performance.now();
    let place = '', since = started, looks = 0;
    const look = () => {
      if (!target.isConnected) { reject(new Error('The control was removed before it could be pressed.')); return; }
      const now = performance.now(), { left, top, width, height } = target.getBoundingClientRect();
      const x = left + width / 2, y = top + height / 2, hit = document.elementFromPoint(x, y), reached = target.contains(hit);
      const seen = [left, top, width, height, scrollX, scrollY, document.documentElement.scrollHeight, reached].join();
      if (seen !== place) {
        if (place) since = now;
        place = seen;
        looks = 0;
      }
      looks++;
      const still = looks > QUIET_LOOKS && now - since > QUIET_MS;
      if (still && reached) resolve({ x, y, ready: since - started });
      else if (now - started > limit) reject(new Error(still ? `A click on the control would reach ${kind(hit)}.` : 'The control did not stand still.'));
      else requestAnimationFrame(look);
    };
    look();
  });
  let started: Promise<Timed> = Promise.reject(new Error('The page was loaded again before the measurement ended.'));
  let missing = () => 'The page was loaded again before the measurement ended.';
  // A refusal can come before the driver asks for the result. It must not count as an error of the page until then.
  started.catch(() => undefined);
  (globalThis as BenchmarkWindow).monitorBenchmarkResult = () => started;
  (globalThis as BenchmarkWindow).monitorBenchmarkMissing = () => missing();
  const follow = (watched: Watched, typed: boolean, target: Element | null) => new Promise<Timed>((resolve, reject) => {
    const wanted = Object.entries(watched) as ['acknowledged' | 'result' | 'saved', Shown][];
    const seen = new Map<string, number>(), found = new Set<string>();
    let pressed = '', reached = '';
    let input: number | null = null, last = performance.now(), busyUntil = last, longestGap = 0, offScreen = false, elements = 0, changed = 0, done = false;
    // A message sent from a frame callback arrives when the page has finished the style, layout and paint work of that frame.
    const afterRendering = (record: (at: number) => void) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { record(performance.now()); channel.port1.close(); };
      channel.port2.postMessage(null);
    };
    const refuse = (message: string) => { done = true; reject(new Error(message)); };
    const missed = (event: Event) => target !== null && !event.composedPath().includes(target);
    // A press and its release can reach two elements. The click then belongs to what holds both of them, or there is none at all.
    if (!typed) addEventListener('pointerdown', event => {
      if (done) return;
      pressed = kind(event.target);
      if (missed(event)) refuse(`The press reached ${pressed} and not the intended control.`);
    }, { capture: true, once: true });
    addEventListener(typed ? 'keydown' : 'click', event => {
      if (done) return;
      if (!event.isTrusted) { refuse('The input was not a real one.'); return; }
      if (missed(event)) { refuse(`The click reached ${kind(event.target)} and not the intended control.`); return; }
      // The page has not handled the click yet. Whatever matches now would not be a result of it, on screen or not.
      const early = wanted.find(([, value]) => matching(value).length > 0);
      if (early) { refuse(`The ${early[0]} content was there before the input.`); return; }
      reached = kind(event.target);
      input = event.timeStamp;
      last = Math.max(last, input);
      busyUntil = performance.now();
    }, { capture: true, once: true });
    const complete = () => wanted.every(([name]) => name === 'acknowledged' || seen.has(name));
    // An input that never came, one that went elsewhere and content that never appeared need different repairs.
    missing = () => {
      if (input === null) return pressed ? `The press reached ${pressed}, but no click followed in time.` : `No ${typed ? 'key press' : 'click'} reached the page in time.`;
      const absent = wanted.filter(([name]) => name !== 'acknowledged' && !seen.has(name)).map(([name]) => name);
      return `The ${typed ? 'key press' : 'click'} reached ${reached}, but ${absent.length ? `its ${absent.join(' and ')} content was not shown` : 'the page did not stop changing'} in time.`;
    };
    const beat = () => {
      if (done) return;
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
  (globalThis as BenchmarkWindow).monitorBenchmarkStart = (watched, typed, target) => {
    started = follow(watched, typed, target);
    started.catch(() => undefined);
  };
}

export const PASSPHRASE = 'local synthetic benchmark only';

const firstLine = (error: unknown) => (error instanceof Error ? error.message : 'The Monitor measurement failed.').split('\n', 1)[0]!;

/** An action that was not measured. The rest of its cause can quote the page, so only the first line is kept. */
class UnmeasuredAction extends Error {
  readonly action: string;
  constructor(action: string, cause: unknown) {
    super(`${action}: ${firstLine(cause)}`);
    this.action = action;
  }
}

/** Why an action has no result yet. The page knows whether the input came, unless it does not answer at all. */
async function missingFrom(page: Pick<Page, 'evaluate'>): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const silent = new Promise<string>(resolve => { timer = setTimeout(() => resolve('The page did not answer in time.'), CLOSE_TIMEOUT_MS); });
  try {
    return await Promise.race([page.evaluate(() => (globalThis as BenchmarkWindow).monitorBenchmarkMissing()), silent]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Measure one action. An input and an evaluation take different routes to the page, and the one that was sent later can arrive first. The
 * one input is therefore sent only after the page has answered that it listens. The page can then refuse the input while the action is
 * still at work, and the action can fail while the page still waits for it. Both are followed, and the first failure ends the
 * measurement. All of this together has the usual time, and the measured times begin at the input itself.
 */
export async function measure(page: Pick<Page, 'evaluate'>, action: string, watched: Watched, act: () => Promise<void>, typed = false,
  target: Awaited<ReturnType<Locator['elementHandle']>> | null = null): Promise<readonly [string, Measured]> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), MAX_MONITOR_BENCHMARK_ACTION_MS); });
  try {
    const listens = page.evaluate(([value, key, element]) => {
      (globalThis as BenchmarkWindow).monitorBenchmarkStart(value, key, element);
      return true;
    }, [watched, typed, target] as const);
    if (!await Promise.race([listens, late])) throw new Error('The page did not listen for the input in time, so none was sent.');
    const result = page.evaluate(() => (globalThis as BenchmarkWindow).monitorBenchmarkResult());
    const ended = await Promise.race([Promise.all([result, Promise.resolve().then(act)]), late]);
    if (!ended) throw new Error(await missingFrom(page));
    return [action, { ready: null, ...ended[0] }];
  } catch (error) {
    throw new UnmeasuredAction(action, error);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Measure one click on a console link. The page first comes to rest, and how long it still moved is kept as `ready`, not left out. The one real
 * click goes to the place that was confirmed. The driver's own click would look for the link again and repeat a press that it saw go wrong.
 */
export async function measureLink(page: Pick<Page, 'evaluate' | 'mouse'>, action: string, watched: Watched, link: Pick<Locator, 'elementHandle'>): Promise<readonly [string, Measured]> {
  let target: Awaited<ReturnType<Locator['elementHandle']>>, place: Place;
  try {
    target = await link.elementHandle({ timeout: ACTION_TIMEOUT_MS });
    if (!target) throw new Error('The link was not there.');
    await target.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS });
    place = await target.evaluate((element, limit) => (globalThis as BenchmarkWindow).monitorBenchmarkPlace(element, limit), ACTION_TIMEOUT_MS);
  } catch (error) {
    throw new UnmeasuredAction(action, error);
  }
  const { x, y, ready } = place;
  const [, measured] = await measure(page, action, watched, () => page.mouse.click(x, y), false, target);
  return [action, { ...measured, ready }];
}

/** The text of one place before an input, read exactly as the measurement reads it afterwards. More than one such place is an error. */
export const contentBefore = (page: Pick<Page, 'locator'>, selector: string): Promise<string> =>
  page.locator(selector).evaluate(element => (globalThis as BenchmarkWindow).monitorBenchmarkContent(element));

const consoleLink = (page: Page, name: string) => page.getByRole('navigation', { name: 'Console', exact: true }).getByRole('link', { name, exact: true });
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) });
/** The first useful row: a saved list with the number of domains that are waiting. */
const LISTS: Shown = { selector: '.list.card', text: 'to review' };
const FIRST_ROW = '.waiting-rows > .waiting-row:first-child > header > h4';
/** The latest check, and the domain of the first change that it shows. A change also holds a closed menu with text of its own. */
const LATEST_CHECK = '.history > .events > article:first-child', FIRST_CHANGE = `${LATEST_CHECK} > details > ul > li:first-child > strong`;
const DOMAIN_MATCHES = '#watchlist-history-matches', REVIEW_STATUS = '.outstanding > .feedback > [role="status"]';

export async function createEncryptedBenchmarkWorkspace(page: Page): Promise<void> {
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

async function prepareWorkspace(page: Page, options: MonitorBenchmarkOptions, lists: WatchlistCollection): Promise<void> {
  if (options.storage === 'encrypted') await createEncryptedBenchmarkWorkspace(page);
  await page.goto('/monitor?view=watchlists');
  if (options.storage === 'encrypted') {
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(PASSPHRASE);
    await button(page, 'Unlock workspace').click();
  }
  await page.getByLabel('Import JSON', { exact: true }).setInputFiles({ name: 'lists.json', mimeType: 'application/json', buffer: Buffer.from(serializeWatchlistExport(lists)) });
  await page.getByRole('status').filter({ hasText: 'Imported 1 new' }).waitFor();
}

/** One whole visit: a new document, one list, its changes and history, a review, the inbox and back. Null means that this build has no such control. */
async function* visit(page: Page, options: MonitorBenchmarkOptions, reviewed: number): AsyncGenerator<Taken> {
  if (options.storage === 'encrypted') {
    await page.goto('/monitor?view=watchlists');
    await page.getByLabel('Workspace passphrase', { exact: true }).fill(PASSPHRASE);
    yield await measure(page, ACTIONS.reopen,
      { acknowledged: { selector: '.workspace-unlock button', text: 'Unlocking' }, result: LISTS }, () => button(page, 'Unlock workspace').click());
  } else {
    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle');
    yield await measureLink(page, ACTIONS.open, { acknowledged: { selector: 'h1', text: 'Monitoring' }, result: LISTS }, consoleLink(page, 'Monitoring'));
  }
  // The reviews of the earlier visits were read back from storage by this new document.
  const list = page.getByRole('list', { name: 'Saved watchlists', exact: true }).getByRole('listitem').filter({ has: page.getByRole('heading', { name: LIST_NAME, exact: true }) });
  const waitingDomains = (await list.getByText(/ to review$/u).textContent())?.replace(/\D/gu, '');
  if (Number(waitingDomains) !== MONITOR_BENCHMARK_SIZES[options.size].domains - reviewed) throw new Error(`Expected ${reviewed} saved reviews, but ${waitingDomains} domains are waiting.`);
  await list.evaluate(element => element.scrollIntoView({ block: 'start' }));
  yield await measure(page, ACTIONS.select, { result: { selector: FIRST_ROW } },
    () => list.getByRole('button', { name: 'Review changes', exact: true }).click());

  const first = await contentBefore(page, FIRST_ROW);
  const waiting = page.getByRole('navigation', { name: 'Pages of changes awaiting review', exact: true });
  yield await measure(page, ACTIONS.nextWaiting, { result: { selector: FIRST_ROW, not: first } },
    () => waiting.getByRole('button', { name: /^Next/u }).click());

  const check = page.locator(LATEST_CHECK), toggle = check.locator(':scope > details > summary');
  if (await toggle.count()) {
    await toggle.scrollIntoViewIfNeeded();
    yield await measure(page, ACTIONS.expand, { result: { selector: FIRST_CHANGE } }, () => toggle.click());
  } else yield [ACTIONS.expand, null];
  const next = check.getByRole('button', { name: /^Next/u });
  if (await next.count()) {
    const change = await contentBefore(page, FIRST_CHANGE);
    yield await measure(page, ACTIONS.nextChanges, { result: { selector: FIRST_CHANGE, not: change } }, () => next.click());
  } else yield [ACTIONS.nextChanges, null];
  // Only a list with more domains than its choices can show has a search.
  if (options.size === 'large') {
    const search = page.getByLabel('Find a domain', { exact: true });
    // Type the prefix to place the caret. End scrolls the page on some platforms.
    await search.click();
    await search.pressSequentially('d1');
    const before = await contentBefore(page, DOMAIN_MATCHES);
    yield await measure(page, ACTIONS.search, { result: { selector: DOMAIN_MATCHES, not: before } }, () => search.press('9'), true);
    if (await search.inputValue() !== 'd19') throw new Error('The domain search did not append the measured character.');
    await search.fill('');
  }
  const domain = await contentBefore(page, FIRST_ROW);
  yield await measure(page, ACTIONS.history, { result: { selector: '#domain-history-heading', text: domain } },
    () => button(page, `History of ${domain}`).click());

  yield await measure(page, ACTIONS.review, {
    acknowledged: { selector: REVIEW_STATUS, text: 'Saving' },
    result: { selector: FIRST_ROW, not: domain },
    saved: { selector: REVIEW_STATUS, text: 'marked as reviewed' },
  }, () => button(page, `Mark as reviewed: changes to ${domain}`).click());

  // Only the item that is open has a size. The others are in the document as well, but hidden.
  yield await measureLink(page, ACTIONS.inbox, { result: { selector: '.review-inbox .items > li:not([hidden])' } }, consoleLink(page, 'Review inbox'));
  yield await measureLink(page, ACTIONS.back, { result: LISTS }, consoleLink(page, 'Monitoring'));
}

const load = () => os.loadavg().map(value => value.toFixed(1)).join(' ');
const ms = (value: number | null | undefined) => typeof value === 'number' ? value.toFixed(0) : '-';

export function formatMonitorBenchmark(rows: readonly MonitorBenchmarkSummary[]): string {
  const heading = ['Action', 'n', 'ready p95', 'started p95', 'result p50', 'p95', 'max', `>${MONITOR_BENCHMARK_TARGET_MS}`, 'off screen', 'cold', 'saved p50', 'p95', 'max', 'settled p50', 'p95', 'gap p50', 'p95', 'max'];
  const lines = rows.map(({ action, samples, ready, acknowledged, result, overTarget, offScreen, cold, saved, settled, gap }) => [action, String(samples), ms(ready?.p95), ms(acknowledged?.p95),
    ms(result?.p50), ms(result?.p95), ms(result?.max), ms(overTarget), ms(offScreen), ms(cold), ms(saved?.p50), ms(saved?.p95), ms(saved?.max),
    ms(settled?.p50), ms(settled?.p95), ms(gap?.p50), ms(gap?.p95), ms(gap?.max)]);
  const widths = heading.map((_, column) => Math.max(...[heading, ...lines].map(line => line[column]!.length)));
  return [heading, ...lines].map(line => line.map((cell, column) => column ? cell.padStart(widths[column]!) : cell.padEnd(widths[column]!)).join('  ')).join('\n');
}

/** The report to keep and its text. Both say when the run is incomplete, because a saved report is read without its exit code. */
export function monitorBenchmarkReport(options: MonitorBenchmarkOptions, observed: MonitorBenchmarkObservations, environment: Readonly<{
  version: string | undefined; domains: number; checks: number; started: string; build: string; computer: string; load: Readonly<{ before: string; after: string }>;
}>) {
  const { samples: requestedSamples, ...settings } = options;
  const { samples, missing } = observed, { version, domains, checks, build, load } = environment;
  const status = completion(requestedSamples, observed), summary = summarizeMonitorBenchmark(samples);
  const text = [
    `${options.browser} ${version ?? ''}, ${options.storage}, ${domains} domains, ${checks} checks, build ${build.slice(0, 12)}, load ${load.before} then ${load.after}`,
    ...(status.complete ? [] : [`Incomplete: ${status.completedVisits} of ${status.requestedVisits} visits finished${status.pageErrors ? `, and the page reported errors (${status.pageErrors})` : ''}. Do not compare these times with those of a complete run.`]),
    ...(status.stopped ? [`The run ended early: ${status.stopped}.`] : []),
    ...(status.missingSamples.length ? [`Counted times missing: ${status.missingSamples.map(({ action, count }) => `${action} ${count} of ${requestedSamples}`).join(', ')}.`] : []),
    `Milliseconds from the input to the rendering step that brings the result into view. Window ${WIDTH} by ${options.height}. ${status.pageErrors} page errors.`,
    '"Ready" is how long a console link still moved after the request to scroll to it, up to the last change of layout. The wait for the link to appear, the scroll request',
    'and the fixed time without a change that follows are not in it, and it is in none of the other times.',
    '"Started" only says that the work has begun. "Off screen" counts results that stayed outside the window, timed at first draw.',
    '"Cold" is the first visit, which the other columns leave out. "Saved" is durable completion. "Settled" is when the page stopped changing. "Gap" is the longest pause.',
    formatMonitorBenchmark(summary), ...(missing.length ? [`Not measured, because this build has no such control: ${missing.join(', ')}.`] : []), ''].join('\n');
  return { contents: { method: MONITOR_BENCHMARK_METHOD, ...settings, ...environment, ...status, node: process.version, targetMs: MONITOR_BENCHMARK_TARGET_MS, summary, missing, samples }, text };
}

/** One action of a visit with its times, or null when this build has no such control. */
type Taken = readonly [action: string, measured: Measured | null];
/** What a run has opened and seen. It is kept outside the work, so that nothing of it is lost when the work fails. */
export type MonitorBenchmarkSession = { version: string | undefined; pageErrors: number; closers: (() => unknown)[] };

/** Close the latest first. Closing can fail or never finish, and neither may keep the report back. */
export async function closeBenchmarkSession({ closers }: MonitorBenchmarkSession): Promise<void> {
  for (const close of closers.reverse()) {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>(resolve => { timer = setTimeout(resolve, CLOSE_TIMEOUT_MS); });
    await Promise.race([Promise.resolve().then(close).catch(() => undefined), late]);
    clearTimeout(timer);
  }
}

/** Take every visit, close what was opened and finish the report. Whatever ends the run, the times until then are reported as a part of it. */
export async function recordMonitorBenchmark(options: MonitorBenchmarkOptions, build: string, report: number | null,
  open: (session: MonitorBenchmarkSession) => Promise<(cycle: number) => AsyncIterable<Taken>>, cancelled: AbortSignal): Promise<number> {
  const { domains, checks } = MONITOR_BENCHMARK_SIZES[options.size], started = new Date().toISOString(), loadBefore = load();
  const session: MonitorBenchmarkSession = { version: undefined, pageErrors: 0, closers: [] };
  const samples: MonitorBenchmarkSample[] = [], missing = new Set<string>();
  let completedVisits = 0, stopped: string | null = null, place = 'Preparation';
  const work = async () => {
    const visits = await open(session);
    place = 'Between two actions';
    for (let cycle = 0; cycle <= options.samples; cycle++) {
      for await (const [action, measured] of visits(cycle)) {
        if (measured) samples.push({ action, cold: cycle === 0, ...measured });
        else missing.add(action);
      }
      completedVisits++;
    }
  };
  const cancellation = new Promise<never>((_, reject) => { cancelled.addEventListener('abort', () => reject(new Error('The run was cancelled.')), { once: true }); });
  try {
    await Promise.race([work(), cancellation]);
  } catch (error) {
    stopped = cancelled.aborted ? 'Cancelled' : error instanceof UnmeasuredAction ? error.action : place;
    process.stderr.write(`${firstLine(error)}\n`);
  }
  // Closing a page in the middle of its work can raise errors that belong to the end of the run.
  const observed = { samples: [...samples], completedVisits, missing: [...missing], pageErrors: session.pageErrors, stopped };
  await closeBenchmarkSession(session);
  const { contents, text } = monitorBenchmarkReport(options, observed, {
    version: session.version, domains, checks, started, build, computer: `${os.cpus()[0]?.model ?? 'unknown'}, ${os.platform()} ${os.release()}`, load: { before: loadBefore, after: load() },
  });
  process.stdout.write(text);
  if (report !== null) { writeFileSync(report, `${JSON.stringify(contents, null, 2)}\n`); closeSync(report); }
  return stopped ? 2 : contents.complete ? 0 : 1;
}

/** Both local benchmarks use this exact checked build, loopback server and browser probe. */
export async function benchmarkBuild(port: number): Promise<string> {
  assertFrontendBuildIntegrity(REPOSITORY_ROOT);
  const build = createHash('sha256').update(readFileSync(path.join(REPOSITORY_ROOT, FRONTEND_BUILD_INTEGRITY_MARKER))).digest('hex');
  const origin = `http://127.0.0.1:${port}`;
  if (await fetch(origin).then(() => true, () => false)) throw new Error(`Port ${port} is in use. Stop that program or choose another port.`);
  return build;
}

export async function openBenchmarkBrowser(options: Pick<MonitorBenchmarkOptions, 'port' | 'browser' | 'height'>, session: MonitorBenchmarkSession, width = WIDTH) {
  const origin = `http://127.0.0.1:${options.port}`;
  const password = randomUUID();
  const server = spawn(process.execPath, ['--import', './tools/browser-server-egress-guard.mts', './tools/browser-fixture-server.mts'], {
    cwd: REPOSITORY_ROOT, stdio: 'ignore',
    env: { ...process.env, PORT: String(options.port), SITE_PASSWORD: password, SESSION_SECRET: randomUUID() },
  });
  server.on('error', () => undefined);
  session.closers.push(() => server.kill());
  for (let attempt = 0; !await fetch(origin).then(() => true, () => false); attempt++) {
    if (attempt === 100 || server.exitCode !== null || server.signalCode !== null) throw new Error('The local server did not start.');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const browser = await (await import('@playwright/test'))[options.browser].launch({ handleSIGINT: false, handleSIGTERM: false });
  session.version = browser.version();
  session.closers.push(() => browser.close());
  return async () => {
    const context = await browser.newContext({ baseURL: origin, viewport: { width, height: options.height } });
    const login = await context.request.post('/api/login', { data: { password }, headers: { Origin: origin } });
    if (!login.ok()) throw new Error('Could not sign in to the local benchmark.');
    await context.addInitScript(installMeasurement);
    const page = await context.newPage();
    page.on('pageerror', () => { session.pageErrors++; });
    page.on('console', message => { if (message.type() === 'error') session.pageErrors++; });
    return page;
  };
}

async function run(options: MonitorBenchmarkOptions): Promise<number> {
  const build = await benchmarkBuild(options.port);
  const { domains, checks } = MONITOR_BENCHMARK_SIZES[options.size], lists = monitorBenchmarkWatchlists(domains, checks);
  const report = options.output ? createMonitorBenchmarkReport(options.output) : null;
  const cancelled = new AbortController();
  // The first signal ends the measurement and keeps its report. A second one ends the program at once.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => cancelled.abort());
  return recordMonitorBenchmark(options, build, report, async session => {
    const newPage = await openBenchmarkBrowser(options, session);
    const page = await newPage();
    await prepareWorkspace(page, options, lists);
    return cycle => visit(page, options, cycle);
  }, cancelled.signal);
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
  // A browser that did not close must not keep the finished program. Ending it also ends that browser.
  setTimeout(() => process.exit(), CLOSE_TIMEOUT_MS).unref();
}
