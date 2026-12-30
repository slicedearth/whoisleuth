#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import {
  boundedControlFreeText,
  canonicalControlFreeTimestamp,
  optionalJsonRecord,
  readBoundedStableRegularFileSync,
  type MaintainerJsonRecord,
} from './maintainer-tool-helpers.mts';
import {
  MAX_MONITOR_BENCHMARK_ACTION_MS,
  MONITOR_BENCHMARK_BROWSERS,
  MONITOR_BENCHMARK_LINK_ACTIONS,
  MONITOR_BENCHMARK_METHOD,
  MONITOR_BENCHMARK_SAVED_ACTION,
  MONITOR_BENCHMARK_SIZES,
  MONITOR_BENCHMARK_TARGET_MS,
  monitorBenchmarkActions,
  monitorBenchmarkReport,
  nearestRank,
  parseMonitorBenchmarkArguments,
  summarizeMonitorBenchmark,
  type MonitorBenchmarkOptions,
  type MonitorBenchmarkSample,
  type MonitorBenchmarkSummary,
} from './monitor-performance-benchmark.mts';

/*
 * An offline comparison of saved Monitor measurements: one report of each engine for a baseline, and one of each for a candidate. Every
 * engine is compared only with itself. No gate runs it, because the times describe one computer. Its limits are local rules for what to
 * review, and not a test of significance. It prints no path and no computer name.
 */

type Browser = MonitorBenchmarkOptions['browser'];
type Side = 'baseline' | 'candidate';
const MAX_REPORT_BYTES = 2 * 1024 * 1024;
/** With fewer times, the 95th percentile would only be the slowest one. The small lists have this many as their default. */
export const MIN_MONITOR_COMPARISON_SAMPLES = 20;
/** The same work can start and end one frame earlier or later. This assumes 60 frames a second. */
const TWO_FRAMES_MS = 2 * 1_000 / 60;
/** Longer work can vary by more than a few frames. The share is an assumption. */
const NOISE_SHARE = 0.1;
/** More than one visit in four. This share is an assumption too. */
const MISS_SHARE = 0.25;

const USAGE = `Usage: node tools/monitor-performance-comparison.mts --baseline FILE FILE [FILE] --candidate FILE FILE [FILE]
Each side needs one complete report of chromium and firefox, in any order. Include webkit on both sides except on Windows, where it is optional.
It ends with 0 when no time rose above the noise floor, 1 when something needs a look and 2 when the reports cannot be compared.`;

export function parseMonitorComparisonArguments(args: readonly string[]): Readonly<Record<Side, readonly string[]>> {
  const second = args.indexOf('--candidate'), baseline = args.slice(1, second), candidate = args.slice(second + 1), most = MONITOR_BENCHMARK_BROWSERS.length;
  if (args[0] !== '--baseline' || second < 0 || [baseline, candidate].some(files => !files.length || files.length > most || files.some(file => !file || file.startsWith('--')))) {
    throw new TypeError(USAGE);
  }
  return { baseline, candidate };
}

export type MonitorBenchmarkSavedReport = Readonly<{
  method: number; options: MonitorBenchmarkOptions; version: string; started: string; build: string;
  computer: string; node: string; load: Readonly<{ before: string; after: string }>; samples: readonly MonitorBenchmarkSample[];
}>;

/** Two to four whole numbers, as the three engines name their versions. */
const ENGINE_VERSION = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){1,3}$/u;
const NODE_VERSION = /^v(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){2}$/u;

/** One time of a sample. A clock that went backwards, or a time that no measurement could have waited for, is not one. */
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_MONITOR_BENCHMARK_ACTION_MS;

/** Every action of every visit, once and in order. The first visit is the cold one. */
function admitSamples(value: unknown, options: MonitorBenchmarkOptions, method: number, refuse: (why: string) => never): MonitorBenchmarkSample[] {
  const actions = monitorBenchmarkActions(options), expected = actions.length * (options.samples + 1);
  if (!Array.isArray(value) || value.length !== expected) return refuse('does not hold every action of every visit once');
  const keys = ['action', 'cold', 'acknowledged', 'result', 'offScreen', 'saved', 'settled', 'longestGap', ...(method === 1 ? [] : ['ready'])].sort();
  return value.map((item: unknown, index): MonitorBenchmarkSample => {
    const sample = optionalJsonRecord(item), action = actions[index % actions.length]!, cold = index < actions.length;
    if (!sample || !isDeepStrictEqual(Object.keys(sample).sort(), keys) || typeof sample.offScreen !== 'boolean') return refuse('holds a time in an unknown form');
    if (sample.action !== action || sample.cold !== cold) return refuse('does not hold every action of every visit once');
    const { offScreen, result, settled, longestGap, acknowledged, saved } = sample, ready = method === 1 ? null : sample.ready;
    if (!isTime(result) || !isTime(settled) || !isTime(longestGap) || (acknowledged !== null && !isTime(acknowledged)) || (saved !== null && !isTime(saved))
      || (ready !== null && !isTime(ready))) return refuse('holds a time that no clock could have measured');
    if ((saved !== null) !== (action === MONITOR_BENCHMARK_SAVED_ACTION) || (method !== 1 && (ready !== null) !== MONITOR_BENCHMARK_LINK_ACTIONS.includes(action))) {
      return refuse('holds a time for the wrong action, or lacks one');
    }
    // The page settles after everything that was seen of the action.
    if (settled < Math.max(result, saved ?? 0, acknowledged ?? 0)) return refuse('holds times in an impossible order');
    return { action, cold, ready, acknowledged, result, offScreen, saved, settled, longestGap };
  });
}

/**
 * Accept a report of a complete run that does not contradict itself. Its totals are worked out again from its times by the code that
 * writes them. This finds inconsistencies inside a report, and cannot tell whether a consistent one was edited.
 */
export function admitMonitorBenchmarkReport(value: unknown, label: string, now = Date.now()): MonitorBenchmarkSavedReport {
  const refuse: (why: string) => never = why => { throw new TypeError(`${label} ${why}.`); };
  const record: MaintainerJsonRecord = optionalJsonRecord(value) ?? refuse('is not a report of the Monitor measurement');
  const { complete, completedVisits, requestedVisits, pageErrors, stopped, missing } = record;
  if (complete !== true || completedVisits !== requestedVisits || pageErrors !== 0 || stopped !== null || !Array.isArray(missing) || missing.length) {
    const counts = Number.isSafeInteger(completedVisits) && Number.isSafeInteger(requestedVisits) ? ` (${String(completedVisits)} of ${String(requestedVisits)} visits)` : '';
    refuse(`is not from a complete run without page errors${counts}`);
  }
  const method = record.method === undefined ? 1 : record.method === MONITOR_BENCHMARK_METHOD ? MONITOR_BENCHMARK_METHOD : refuse('uses an unknown measurement method');
  let options: MonitorBenchmarkOptions, started: string, computer: string;
  try {
    options = parseMonitorBenchmarkArguments(['browser', 'size', 'storage', 'height', 'port'].flatMap(name => [`--${name}`, String(record[name])])
      .concat('--samples', String(record.requestedSamples)));
    started = canonicalControlFreeTimestamp(record.started, 'Start');
    computer = boundedControlFreeText(record.computer, 'Computer', 240);
  } catch { return refuse('does not name its settings, start and computer'); }
  // The list size decides both counts, so a report cannot bring its own.
  const { domains, checks } = MONITOR_BENCHMARK_SIZES[options.size];
  if (record.domains !== domains || record.checks !== checks) return refuse('does not hold the domains and checks of its list size');
  const { version, build, node, output } = record, load = optionalJsonRecord(record.load);
  if (typeof version !== 'string' || !ENGINE_VERSION.test(version) || typeof node !== 'string' || !NODE_VERSION.test(node)
    || typeof build !== 'string' || !/^[0-9a-f]{64}$/u.test(build) || (output !== null && typeof output !== 'string')) return refuse('does not name its engine, build and Node.js version');
  if (started !== record.started || Date.parse(started) > now) return refuse('has an invalid start time');
  const isLoad = (text: unknown): text is string => typeof text === 'string' && /^\d{1,5}\.\d(?: \d{1,5}\.\d){2}$/u.test(text);
  if (!load || !isLoad(load.before) || !isLoad(load.after)) return refuse('does not name the load of the computer');
  const samples = admitSamples(record.samples, options, method, refuse), environment = { before: load.before, after: load.after };

  const { contents } = monitorBenchmarkReport({ ...options, output }, { samples, completedVisits: options.samples + 1, missing: [], pageErrors: 0, stopped: null },
    { version, domains, checks, started, build, computer, load: environment });
  const rebuilt = JSON.parse(JSON.stringify({ ...contents, node, samples: record.samples })) as MaintainerJsonRecord & { summary: MaintainerJsonRecord[] };
  if (method === 1) { delete rebuilt.method; for (const row of rebuilt.summary) delete row.ready; }
  if (!isDeepStrictEqual(rebuilt, record)) refuse('has totals or fields that do not follow from its times');
  return { method, options, version, started, build, computer, node, load: environment, samples };
}

/** Read one report. A message names its side and number only, because a path, an error of the system or a piece of the file can be private. */
export function readMonitorBenchmarkReport(file: string, label: string, now = Date.now()): MonitorBenchmarkSavedReport {
  let value: unknown;
  try {
    value = JSON.parse(readBoundedStableRegularFileSync(file, MAX_REPORT_BYTES, label).toString('utf8'));
  } catch { throw new TypeError(`${label} could not be read as a regular JSON file of at most ${MAX_REPORT_BYTES / 1024 / 1024} MiB.`); }
  return admitMonitorBenchmarkReport(value, label, now);
}

/** The settings that have to match across reports. The port and the output file are left out. The names are for the reader, and no value is ever shown. */
const conditions = ({ method, options: { size, storage, samples, height }, computer, node }: MonitorBenchmarkSavedReport) => ({
  'measurement method': method, 'list size': size, storage, 'counted visits': samples, 'window height': height, computer, 'Node.js version': node,
});

/** One report of each engine on each side, with matching measurement settings. All that is wrong is named at once. */
function pairReports(sides: Readonly<Record<Side, readonly MonitorBenchmarkSavedReport[]>>) {
  const problems: string[] = [], all = [...sides.baseline, ...sides.candidate];
  // Compare the recorded platform, not the computer running this tool. Never discard a supplied report.
  const windowsPair = all.length > 0 && all.every(({ computer, options }) =>
    /, win32 \d+\.\d+\.\d+$/u.test(computer) && options.browser !== 'webkit');
  const browsers = MONITOR_BENCHMARK_BROWSERS.filter(browser => !windowsPair || browser !== 'webkit');
  for (const side of ['baseline', 'candidate'] as const) {
    for (const browser of browsers) {
      const count = sides[side].filter(report => report.options.browser === browser).length;
      if (count !== 1) problems.push(count ? `the ${side} has ${count} reports of ${browser}` : `the ${side} has no report of ${browser}`);
    }
    if (new Set(sides[side].map(report => report.build)).size > 1) problems.push(`the ${side} reports are of different builds`);
  }
  const first = all[0] && conditions(all[0]);
  for (const name of Object.keys(first ?? {}) as (keyof ReturnType<typeof conditions>)[]) {
    if (all.some(report => conditions(report)[name] !== first![name])) problems.push(`the reports differ in ${name}`);
  }
  if (all.some(({ options }) => options.samples < MIN_MONITOR_COMPARISON_SAMPLES)) problems.push(`a comparison needs at least ${MIN_MONITOR_COMPARISON_SAMPLES} counted visits`);
  for (const browser of browsers) {
    const runs = all.filter(report => report.options.browser === browser);
    if (new Set(runs.map(report => report.version)).size > 1) problems.push(`the ${browser} reports are of different ${browser} versions`);
    if (runs.some((run, index) => runs.slice(index + 1).some(other => other.started === run.started || isDeepStrictEqual(other.samples, run.samples)))) {
      problems.push(`one ${browser} run was given twice`);
    }
  }
  if (problems.length) throw new TypeError(`These reports cannot be compared: ${problems.join('; ')}.`);
  return browsers.map(browser => ({
    browser,
    baseline: sides.baseline.find(report => report.options.browser === browser)!,
    candidate: sides.candidate.find(report => report.options.browser === browser)!,
  }));
}

type Verdict = 'higher' | 'lower' | 'within the floor' | 'not judged';
type Change = Readonly<{ baseline: number | null; candidate: number | null; floor: number | null; verdict: Verdict }>;
const MEASURES = ['visible result', 'off-screen first draw', 'durable save', 'settled page', 'link ready'] as const;
type Measure = typeof MEASURES[number];
export type MonitorComparisonRow = Readonly<{
  browser: Browser; action: string; times: Readonly<Record<Measure, Readonly<{ p50: Change; p95: Change }>>>;
  /** Visible results over the target, results that stayed outside the window, and the one time of the first visit. */
  misses: Change; offScreen: Change; cold: Readonly<{ baseline: number | null; candidate: number | null }>;
}>;

/**
 * How far a time has to move before it is worth a review: two frames, a tenth of the baseline or the middle half of the baseline times,
 * whichever is the largest. This is a local rule, and says nothing about significance. The candidate's own spread is left out, because a
 * candidate that became uneven would otherwise hide itself.
 */
export function monitorNoiseFloor(baseline: readonly number[], percentile: number): number {
  return Math.max(TWO_FRAMES_MS, NOISE_SHARE * nearestRank(baseline, percentile), nearestRank(baseline, 0.75) - nearestRank(baseline, 0.25));
}

function changeOf(baseline: readonly number[], candidate: readonly number[], percentile: number): Change {
  const at = (values: readonly number[]) => values.length ? nearestRank(values, percentile) : null, before = at(baseline), after = at(candidate);
  if (before === null || after === null || Math.min(baseline.length, candidate.length) < MIN_MONITOR_COMPARISON_SAMPLES) return { baseline: before, candidate: after, floor: null, verdict: 'not judged' };
  const floor = monitorNoiseFloor(baseline, percentile), difference = after - before;
  return { baseline: before, candidate: after, floor, verdict: difference > floor ? 'higher' : -difference > floor ? 'lower' : 'within the floor' };
}

const timesOf = (samples: readonly MonitorBenchmarkSample[], measure: Measure): number[] => samples.flatMap(({ cold, offScreen, result, saved, settled, ready }) => {
  const time = measure === 'visible result' ? offScreen ? null : result : measure === 'off-screen first draw' ? offScreen ? result : null
    : measure === 'durable save' ? saved : measure === 'settled page' ? settled : ready;
  return cold || time === null ? [] : [time];
});

/** Compare every engine with itself. There is no figure over all engines, because a better one would hide a worse one. */
export function compareMonitorBenchmarks(baseline: readonly MonitorBenchmarkSavedReport[], candidate: readonly MonitorBenchmarkSavedReport[]) {
  const pairs = pairReports({ baseline, candidate });
  const rows = pairs.flatMap(pair => monitorBenchmarkActions(pair.baseline.options).map((action): MonitorComparisonRow => {
    const { browser } = pair;
    const samples = (side: Side) => pair[side].samples.filter(sample => sample.action === action);
    const before = samples('baseline'), after = samples('candidate');
    const only = (all: readonly MonitorBenchmarkSample[], visible: boolean): MonitorBenchmarkSummary | undefined => summarizeMonitorBenchmark(visible ? all.filter(sample => !sample.offScreen) : all)[0];
    const count = (all: readonly MonitorBenchmarkSample[], part: 'overTarget' | 'offScreen') => only(all, part === 'overTarget')?.[part] ?? 0;
    // A result just over the target may differ by a frame from one just under it. Only what lies clearly over it counts as a new miss.
    const clear = timesOf(after, 'visible result').filter(time => time > MONITOR_BENCHMARK_TARGET_MS + TWO_FRAMES_MS).length;
    const missed = count(before, 'overTarget'), missFloor = MISS_SHARE * timesOf(after, 'settled page').length;
    const out = count(before, 'offScreen'), outNow = count(after, 'offScreen');
    return {
      browser, action,
      times: Object.fromEntries(MEASURES.map(measure => {
        const [a, b] = [timesOf(before, measure), timesOf(after, measure)];
        return [measure, { p50: changeOf(a, b, 0.5), p95: changeOf(a, b, 0.95) }];
      })) as unknown as MonitorComparisonRow['times'],
      misses: { baseline: missed, candidate: count(after, 'overTarget'), floor: missFloor, verdict: clear - missed > missFloor ? 'higher' : 'within the floor' },
      // Whether a result reaches the window is a place and not a time, so no floor applies, and one more outside is worth a review.
      offScreen: { baseline: out, candidate: outNow, floor: 0, verdict: outNow > out ? 'higher' : outNow < out ? 'lower' : 'within the floor' },
      cold: { baseline: only(before, false)?.cold ?? null, candidate: only(after, false)?.cold ?? null },
    };
  }));
  const regressions = rows.flatMap(({ browser, action, times, misses, offScreen }) => [
    ...MEASURES.flatMap(measure => (['p50', 'p95'] as const).flatMap(part => times[measure][part].verdict === 'higher'
      ? [{ browser, action, what: `${measure} ${part}`, tail: part === 'p95' && times[measure].p50.verdict !== 'higher', ...times[measure][part] }] : [])),
    ...(misses.verdict === 'higher' ? [{ browser, action, what: `visible results over ${MONITOR_BENCHMARK_TARGET_MS} ms`, tail: false, ...misses }] : []),
    ...(offScreen.verdict === 'higher' ? [{ browser, action, what: 'results outside the window', tail: false, ...offScreen }] : []),
  ]);
  // The result has to be judged as a visible one or as one outside the window. A few of the other kind are only counted.
  const unjudged = rows.filter(({ times }) => (['visible result', 'off-screen first draw'] as const).every(measure => times[measure].p50.verdict === 'not judged'))
    .map(({ browser, action }) => ({ browser, action }));
  return { pairs, rows, regressions, unjudged, sameBuild: baseline[0]!.build === candidate[0]!.build };
}

const whole = (value: number | null) => value === null ? '-' : value.toFixed(0);

export function formatMonitorComparison({ pairs, rows, regressions, unjudged, sameBuild }: ReturnType<typeof compareMonitorBenchmarks>): string {
  const cell = ({ baseline, candidate, verdict }: Omit<Change, 'floor' | 'verdict'> & { verdict?: Verdict }) =>
    baseline === null && candidate === null ? '-' : `${whole(baseline)} to ${whole(candidate)}${verdict === 'higher' ? ' *' : verdict === 'lower' ? ' -' : verdict === 'not judged' ? ' ?' : ''}`;
  const heading = ['Action', 'visible p50', 'p95', `over ${MONITOR_BENCHMARK_TARGET_MS}`, 'outside', 'outside p50', 'p95', 'first visit', 'saved p50', 'p95', 'settled p50', 'p95', 'ready p50', 'p95'];
  const table = (browser: Browser) => {
    const lines = rows.filter(row => row.browser === browser).map(({ action, times, misses, offScreen, cold }) => {
      const pair = (measure: Measure) => [cell(times[measure].p50), cell(times[measure].p95)];
      return [action, ...pair('visible result'), cell(misses), cell(offScreen), ...pair('off-screen first draw'), cell(cold), ...pair('durable save'), ...pair('settled page'), ...pair('link ready')];
    });
    const widths = heading.map((_, column) => Math.max(...[heading, ...lines].map(line => line[column]!.length)));
    return [heading, ...lines].map(line => line.map((text, column) => column ? text.padStart(widths[column]!) : text.padEnd(widths[column]!)).join('  '));
  };
  const { baseline, candidate } = pairs[0]!;
  const { options: { size, storage, height, samples }, method, build } = baseline, { domains, checks } = MONITOR_BENCHMARK_SIZES[size];
  return [
    `Baseline build ${build.slice(0, 12)}, candidate build ${candidate.build.slice(0, 12)}. Each engine is compared only with itself.`,
    `${size} lists, ${storage}, ${domains} domains, ${checks} checks, window height ${height}, ${samples} counted visits, method ${method}. Baseline to candidate, in milliseconds.`,
    ...(sameBuild ? ['Both sides are the same build. This is a useful control, but the load, the browser and the computer can still behave differently in each run, so a difference is not always noise.'] : []),
    ...pairs.flatMap(({ browser, baseline, candidate }) => ['', `${browser} ${baseline.version}, load ${baseline.load.before} to ${candidate.load.before}`, ...table(browser)]),
    '',
    `"*" rose above the noise floor, "-" fell below it and "?" has too few times to judge. The floor is the largest of two frames (${whole(TWO_FRAMES_MS)} ms), ${NOISE_SHARE * 100}% of the baseline and the middle half of the baseline times.`,
    'These limits are local rules for what to review. They are not a test of significance.',
    '"Outside" results never reached the window and are timed at first draw, so they are kept apart from the visible ones. The first visit is one time and is not judged.',
    ...(method === 1 ? [] : ['"Ready" is only how long a console link still moved after the request to scroll to it, up to the last change of layout, before the click.']),
    ...(regressions.length ? [`Rose above the noise floor (${regressions.length}):`, ...regressions.map(({ browser, action, what, baseline, candidate, floor, tail }) =>
      `  ${browser}: ${action}, ${what}, ${whole(baseline)} to ${whole(candidate)}, floor ${whole(floor)}${tail ? '. Only the slowest visits changed, so repeat both runs first' : ''}`)] : []),
    ...(unjudged.length ? ['Could not be judged, because too few results were visible, or outside the window, on both sides:', ...unjudged.map(({ browser, action }) => `  ${browser}: ${action}`)] : []),
    ...(regressions.length || unjudged.length ? [] : [`No time rose above the noise floor in ${pairs.length === 2 ? 'either of the two engines' : 'any of the three engines'}. A smaller change is not flagged, which does not mean that there was none.`]),
    'These are differences between single runs on one computer. They do not show a cause.', '',
  ].join('\n');
}

export function main(args = process.argv.slice(2)): number {
  try {
    const files = parseMonitorComparisonArguments(args);
    const read = (side: Side) => files[side].map((file, index) => readMonitorBenchmarkReport(file, `${side === 'baseline' ? 'Baseline' : 'Candidate'} report ${index + 1}`));
    const comparison = compareMonitorBenchmarks(read('baseline'), read('candidate'));
    process.stdout.write(formatMonitorComparison(comparison));
    return comparison.regressions.length || comparison.unjudged.length ? 1 : 0;
  } catch (error) {
    process.stderr.write(`${error instanceof TypeError ? error.message : 'The reports could not be compared.'}\n`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
