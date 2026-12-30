import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { readBoundedRegularTextFile } from '../lib/bounded-file.mts';
import { readBoundedStableRegularFileSync } from './maintainer-tool-helpers.mts';
import {
  buildBalancedBrowserShardPlan,
  normalisePlaywrightTestPath,
  readVerificationTestInventory,
  readVerificationTimingProfile,
} from './verification-timing-profile.mts';
import { PLAYWRIGHT_SETUP_PROJECT } from './playwright-execution-contract.mts';
import { playwrightRunArtifacts } from './playwright-run-artifacts.mts';
import { summaryText as markdown, writeCiSummary } from './ci-summary.mts';

export const MAX_PLAYWRIGHT_RESULTS_BYTES = 64 * 1024 * 1024;

/** Full reports contain attachments; compact timing profiles have a separate bound. */
export function readPlaywrightResultData(filename: string): unknown {
  const bytes = readBoundedStableRegularFileSync(filename, MAX_PLAYWRIGHT_RESULTS_BYTES, 'Playwright result data');
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    throw new TypeError('Playwright result data must be valid JSON.');
  }
}
const MAX_TEST_RESULTS = 4_000;
const MAX_TREE_DEPTH = 32;
const MAX_TEXT_LENGTH = 180;
const SLOW_TEST_LIMIT = 10;

type RecordValue = Record<string, unknown>;

type PlaywrightTestResult = Readonly<{
  title: string;
  file: string;
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  durationMs: number;
  retried: boolean;
  extraAttempts: number;
  attachments: readonly string[];
  line: number | null;
  failureLine: number | null;
  project: string;
  reason: string | null;
}>;

export type PlaywrightResultSummary = Readonly<{
  label: string;
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  retried: number;
  extraAttempts: number;
  observedDurationMs: number;
  attemptDurationMs: number;
  laneDurations: Readonly<{ setup: number; browser: number }>;
  shard: string | null;
  plannedWeightMs: number | null;
  projectedImbalanceMs: number | null;
  truncated: boolean;
  slowest: readonly PlaywrightTestResult[];
  findings: readonly PlaywrightTestResult[];
  runErrors: readonly string[];
  failureAttachments: readonly string[];
}>;

function record(value: unknown): RecordValue | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordValue
    : null;
}

function boundedText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return normalized.slice(0, MAX_TEXT_LENGTH);
}

function relativeFile(value: unknown): string {
  const normalized = boundedText(value).replaceAll('\\', '/');
  const e2ePosition = normalized.lastIndexOf('/e2e/');
  if (e2ePosition >= 0) return normalized.slice(e2ePosition + 1);
  return normalized.startsWith('e2e/') ? normalized : path.basename(normalized) || '(unknown file)';
}

function finiteDuration(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(value, 24 * 60 * 60 * 1_000)
    : 0;
}

function resultStatus(test: RecordValue, results: readonly RecordValue[]): PlaywrightTestResult['status'] {
  if (test.status === 'flaky') return 'flaky';
  if (test.status === 'unexpected') return 'failed';
  if (test.status === 'skipped') return 'skipped';
  const finalStatus = results.at(-1)?.status;
  if (finalStatus === 'skipped') return 'skipped';
  if (finalStatus === 'passed' && (test.expectedStatus === undefined || test.expectedStatus === 'passed')) {
    return results.length > 1 ? 'flaky' : 'passed';
  }
  return 'failed';
}

function failureReason(error: unknown, status?: unknown): string {
  const value = record(error);
  const message = typeof value?.message === 'string' ? value.message.slice(0, 2_000) : '';
  // Report the failure class, not a stack, actual assertion values, target
  // URLs, attachment contents or machine-specific paths from the report.
  if (/SIG(?:SEGV|ABRT|KILL)|process (?:crashed|exited)|browser (?:has been )?closed|target page, context or browser has been closed|target closed/iu.test(message)) {
    return 'Browser or worker stopped before completion';
  }
  if (/no tests found/iu.test(message)) return 'No tests matched the selection';
  if (/webServer|failed to launch|browserType\.launch|executable does(?:n.t| not) exist/iu.test(message)) return 'Browser or test server could not start';
  if (/expect\(|ERR_ASSERTION|assertion error/iu.test(message)) return 'An assertion was not satisfied';
  if (status === 'timedOut' || /timeout|timed out/iu.test(message)) return 'The operation timed out';
  if (status === 'interrupted') return 'Execution was interrupted';
  return 'Execution failed; see the original diagnostic';
}

function testResult(
  rawTest: unknown,
  title: string,
  file: string,
  line: unknown,
): PlaywrightTestResult | null {
  const test = record(rawTest);
  if (!test) return null;
  const results = Array.isArray(test.results)
    ? test.results.map(record).filter((value): value is RecordValue => value !== null)
    : [];
  const attachments = [...new Set(results.flatMap((result) => (
    Array.isArray(result.attachments)
      ? result.attachments.map((attachment) => boundedText(record(attachment)?.name)).filter(Boolean)
      : []
  )))].slice(0, 20);
  const retryValues = results.map((result) => (
    typeof result.retry === 'number' && Number.isSafeInteger(result.retry) && result.retry > 0
      ? result.retry
      : 0
  ));
  const extraAttempts = Math.max(results.length - 1, ...retryValues, 0);
  const status = Array.isArray(test.results) && results.length !== test.results.length ? 'failed' : resultStatus(test, results);
  let failedAttempt: RecordValue | undefined;
  for (let index = results.length - 1; index >= 0; index--) {
    const attempt = results[index]!;
    if (!['failed', 'timedOut', 'interrupted'].includes(String(attempt.status))) continue;
    failedAttempt = attempt;
    break;
  }
  const error = failedAttempt?.error ?? (Array.isArray(failedAttempt?.errors) ? failedAttempt.errors[0] : undefined);
  const failureLocation = record(failedAttempt?.errorLocation);
  const failureFile = relativeFile(failureLocation?.file);
  const failureLine = failureLocation?.line;
  return Object.freeze({
    title: boundedText(title) || '(unnamed test)',
    file: relativeFile(file),
    status,
    durationMs: results.reduce((total, result) => total + finiteDuration(result.duration), 0),
    retried: extraAttempts > 0,
    extraAttempts,
    attachments,
    line: Number.isSafeInteger(line) && Number(line) > 0 ? Number(line) : null,
    failureLine: (failureFile === file || failureFile === `e2e/${file}`)
      && Number.isSafeInteger(failureLine) && Number(failureLine) > 0 ? Number(failureLine) : null,
    project: boundedText(test.projectName),
    reason: status === 'failed' || status === 'flaky' ? failureReason(error, failedAttempt?.status) : null,
  });
}

export function isCleanPlaywrightRun(summary: PlaywrightResultSummary): boolean {
  return summary.total > 0 && summary.passed === summary.total
    && !summary.failed && !summary.flaky && !summary.retried && !summary.skipped
    && !summary.truncated && !summary.runErrors.length;
}

function collectSuites(
  rawSuites: unknown,
  output: PlaywrightTestResult[],
  parentTitles: readonly string[],
  depth: number,
): boolean {
  if (!Array.isArray(rawSuites) || depth > MAX_TREE_DEPTH) return depth > MAX_TREE_DEPTH;
  let truncated = false;
  for (const rawSuite of rawSuites) {
    if (output.length >= MAX_TEST_RESULTS) return true;
    const suite = record(rawSuite);
    if (!suite) continue;
    const suiteTitle = boundedText(suite.title);
    const defaultFile = relativeFile(suite.file);
    const titles = suiteTitle && suiteTitle !== path.basename(defaultFile)
      ? [...parentTitles, suiteTitle]
      : parentTitles;
    if (Array.isArray(suite.specs)) {
      for (const rawSpec of suite.specs) {
        if (output.length >= MAX_TEST_RESULTS) return true;
        const spec = record(rawSpec);
        if (!spec) continue;
        const specTitle = boundedText(spec.title);
        const title = [...titles, specTitle].filter(Boolean).join(' › ');
        const file = boundedText(spec.file) ? relativeFile(spec.file) : defaultFile;
        if (!Array.isArray(spec.tests)) continue;
        for (const rawTest of spec.tests) {
          if (output.length >= MAX_TEST_RESULTS) return true;
          const projected = testResult(rawTest, title, file, spec.line);
          if (projected) output.push(projected);
        }
      }
    }
    truncated = collectSuites(suite.suites, output, titles, depth + 1) || truncated;
  }
  return truncated;
}

function identifyingText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`Browser evidence has a test without its ${label}.`);
  return value;
}

/**
 * Discovery and clean execution must name the same tests. The list reporter counts each planned
 * test as skipped with no attempts. A finished run must have exactly one clean pass per execution.
 */
export function playwrightTestIdentities(report: unknown, mode: 'list' | 'passed'): readonly Readonly<{ project: string; file: string; title: string }>[] {
  const isEmpty = (value: unknown) => Array.isArray(value) && value.length === 0;
  const root = record(report), stats = record(root?.stats);
  if (!isEmpty(root?.errors) || stats?.unexpected !== 0 || stats.flaky !== 0 || (mode === 'list' ? stats.expected : stats.skipped) !== 0) {
    throw new TypeError('Browser evidence needs a complete run without failed, flaky or skipped tests or run errors.');
  }
  const executed: { project: string; file: string; title: string }[] = [];
  const visit = (suites: unknown, parents: readonly string[]): void => {
    if (parents.length >= MAX_TREE_DEPTH) throw new TypeError('Browser evidence exceeds the suite-depth bound.');
    if (!Array.isArray(suites)) throw new TypeError('Browser evidence has an unreadable suite.');
    for (const suite of suites.map(record)) {
      if (typeof suite?.title !== 'string' || !Array.isArray(suite.specs)) throw new TypeError('Browser evidence has an unreadable suite.');
      const titles = [...parents, suite.title];
      for (const spec of suite.specs.map(record)) {
        if (spec?.ok !== true || !Array.isArray(spec.tests) || !spec.tests.length) {
          throw new TypeError('Browser evidence has a specification that is unreadable or did not pass.');
        }
        const file = normalisePlaywrightTestPath(spec.file), title = JSON.stringify([...titles, identifyingText(spec.title, 'title')]);
        for (const test of spec.tests.map(record)) {
          if (executed.length >= MAX_TEST_RESULTS) throw new TypeError('Browser evidence exceeds the test-result bound.');
          const attempt = Array.isArray(test?.results) && test.results.length === 1 ? record(test.results[0]) : null;
          if (mode === 'list') {
            if (test?.status !== 'skipped' || test.expectedStatus !== 'passed' || !isEmpty(test.results)) {
              throw new TypeError('Browser discovery needs unexecuted tests that are expected to pass.');
            }
          } else if (test?.status !== 'expected' || test.expectedStatus !== 'passed' || attempt?.status !== 'passed' || attempt.retry !== 0
            || attempt.error !== undefined || !isEmpty(attempt.errors) || !Number.isFinite(attempt.duration) || Number(attempt.duration) < 0) {
            throw new TypeError(`Browser evidence has a test of ${file} without exactly one clean, expected pass.`);
          }
          executed.push({ project: identifyingText(test.projectName, 'project'), file, title });
        }
      }
      if (suite.suites !== undefined) visit(suite.suites, titles);
    }
  };
  visit(root?.suites, []);
  if ((mode === 'list' ? stats.skipped : stats.expected) !== executed.length) throw new TypeError('Browser evidence does not hold every test that it counts.');
  return executed;
}

/** The specifications that each project has to run, by project name. */
export type PlaywrightExecutionInventory = Readonly<Record<string, readonly string[]>>;

/**
 * Accepts a report as evidence that every named project ran exactly its own specifications, and that setup ran.
 * A summary describes whatever a report holds. A lane that relies on the report needs this check as well.
 */
export function assertPlaywrightExecution(
  report: unknown,
  lane: PlaywrightExecutionInventory,
  setupFiles: readonly string[] = readVerificationTestInventory().filter(file => file.endsWith('.setup.ts')),
): void {
  const required = new Map(Object.entries({ ...lane, [PLAYWRIGHT_SETUP_PROJECT]: setupFiles }));
  if (required.size < 2 || [...required.values()].some(files => !files.length)) {
    throw new TypeError('Browser evidence needs at least one project, with setup and specifications to run.');
  }
  const ran = new Map<string, Set<string>>();
  const identities = new Set<string>();
  for (const { project, file, title } of playwrightTestIdentities(report, 'passed')) {
    const identity = JSON.stringify([project, file, title]);
    if (identities.has(identity)) throw new TypeError(`Browser evidence repeats a test of ${file} in ${project}.`);
    identities.add(identity);
    ran.set(project, (ran.get(project) ?? new Set()).add(file));
  }
  const problems = [...new Set([...required.keys(), ...ran.keys()])].flatMap(project => {
    const expected = required.get(project) ?? [], actual = [...ran.get(project) ?? []];
    const missing = expected.filter(file => !actual.includes(file)), unexpected = actual.filter(file => !expected.includes(file));
    return missing.length || unexpected.length
      ? [`${project}: missing ${missing.join(', ') || 'none'}; unexpected ${unexpected.join(', ') || 'none'}`] : [];
  });
  if (problems.length) throw new TypeError(`Browser evidence does not cover its declared specifications. ${problems.join('. ')}.`);
}

/** Specifications actually reported by discovery or execution, excluding setup. */
export function playwrightReportedSpecFiles(raw: unknown): readonly string[] {
  const root = record(raw);
  if (!root || !Array.isArray(root.suites)) throw new TypeError('Playwright report has no suite inventory.');
  const results: PlaywrightTestResult[] = [];
  if (collectSuites(root.suites, results, [], 0)) throw new TypeError('Playwright report inventory is truncated.');
  return Object.freeze([...new Set(results.map(result => result.file)
    .filter(file => file.endsWith('.spec.ts'))
    .map(file => file.startsWith('e2e/') ? file : `e2e/${file}`))].sort());
}

export function summarizePlaywrightResults(
  raw: unknown,
  rawLabel = '',
  planning: Readonly<{
    shard: string;
    plannedWeightMs: number;
    projectedImbalanceMs: number;
  }> | null = null,
): PlaywrightResultSummary {
  const root = record(raw);
  if (!root) throw new Error('Playwright result data must be an object.');
  const results: PlaywrightTestResult[] = [];
  const truncated = collectSuites(root.suites, results, [], 0);
  const failures = results.filter(({ status }) => status === 'failed');
  const diagnostics = results.filter(({ status }) => status === 'failed' || status === 'flaky');
  const stats = record(root.stats);
  const attemptDurationMs = results.reduce((total, result) => total + result.durationMs, 0);
  return Object.freeze({
    label: boundedText(rawLabel) || 'run',
    total: results.length,
    passed: results.filter(({ status }) => status === 'passed').length,
    failed: failures.length,
    flaky: results.filter(({ status }) => status === 'flaky').length,
    skipped: results.filter(({ status }) => status === 'skipped').length,
    retried: results.filter(({ retried }) => retried).length,
    extraAttempts: results.reduce((total, result) => total + result.extraAttempts, 0),
    observedDurationMs: finiteDuration(stats?.duration),
    attemptDurationMs,
    laneDurations: Object.freeze({
      setup: results.filter((item) => item.file.endsWith('.setup.ts')).reduce((total, item) => total + item.durationMs, 0),
      browser: results.filter((item) => !item.file.endsWith('.setup.ts')).reduce((total, item) => total + item.durationMs, 0),
    }),
    shard: planning?.shard ?? null,
    plannedWeightMs: planning?.plannedWeightMs ?? null,
    projectedImbalanceMs: planning?.projectedImbalanceMs ?? null,
    truncated,
    slowest: [...results]
      .sort((left, right) => right.durationMs - left.durationMs || left.title.localeCompare(right.title))
      .slice(0, SLOW_TEST_LIMIT),
    findings: [...failures, ...diagnostics.filter(result => result.status === 'flaky')].slice(0, 12),
    runErrors: Array.isArray(root.errors) ? [...new Set(root.errors.slice(0, 12).map(error => failureReason(error)))].slice(0, 5) : [],
    failureAttachments: [...new Set(diagnostics.flatMap(({ attachments }) => attachments))].slice(0, 20),
  });
}

export function renderPlaywrightResultSummary(summary: PlaywrightResultSummary): string {
  const lines = [
    `## Playwright result summary: ${markdown(summary.label)}`,
    '',
    ...(summary.label === 'performance' ? [
      'Timing measurements are observational. Passing this lane does not certify a universal response-time target. Individual samples and execution context are retained in JSON attachments.',
      '',
    ] : []),
    '| Result | Count |',
    '| --- | ---: |',
    `| Passed | ${summary.passed} |`,
    `| Failed | ${summary.failed} |`,
    `| Flaky | ${summary.flaky} |`,
    `| Skipped | ${summary.skipped} |`,
    `| Retried tests | ${summary.retried} |`,
    `| Extra attempts | ${summary.extraAttempts} |`,
    '',
    `Total recorded tests: ${summary.total}${summary.truncated ? ' (bounded summary truncated)' : ''}.`,
    `Observed run duration: ${Math.round(summary.observedDurationMs)} ms; recorded attempt duration: ${Math.round(summary.attemptDurationMs)} ms.`,
    `Lane durations: setup ${Math.round(summary.laneDurations.setup)} ms; browser ${Math.round(summary.laneDurations.browser)} ms.`,
    ...(summary.shard === null ? [] : [
      `Balanced shard ${markdown(summary.shard)} planned weight: ${summary.plannedWeightMs} ms; projected complete-plan imbalance: ${summary.projectedImbalanceMs} ms.`,
    ]),
    ...(summary.runErrors.length ? ['', '### Run or setup errors', '', ...summary.runErrors.map(reason => `- ${reason}.`)] : []),
    ...(summary.findings.length ? [
      '', '### Failed or flaky tests', '',
      ...summary.findings.map(result => `- ${markdown(result.file)}${result.line ? `:${result.line}` : ''}`
        + `${result.project ? ` (${markdown(result.project)})` : ''} — ${markdown(result.title)}: ${result.reason ?? 'Unavailable'}`
        + (result.status === 'flaky' ? ' (passed on retry; still flaky).' : '.')),
      ...(summary.failed + summary.flaky > summary.findings.length ? ['- More failures are listed in the retained report.'] : []),
    ] : []),
    '',
    '### Slowest tests',
    '',
    ...(summary.slowest.length
      ? summary.slowest.map((result, index) => (
        `${index + 1}. ${markdown(result.file)}: ${markdown(result.title)} (${Math.round(result.durationMs)} ms, ${result.status})`
      ))
      : ['No test results were recorded.']),
  ];
  if (summary.failureAttachments.length) {
    lines.push('', `Failure attachment types: ${summary.failureAttachments.map(markdown).join(', ')}.`);
  }
  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  const resultPath = process.argv[2] || playwrightRunArtifacts().jsonResults;
  let output: string;
  try {
    const source = await readBoundedRegularTextFile(resultPath, {
      maximumBytes: MAX_PLAYWRIGHT_RESULTS_BYTES,
      minimumBytes: 1,
      label: 'Playwright result data',
      // The path is selected by a maintainer or CI workflow. Preserve support
      // for workspace symlinks while the opened target remains a stable,
      // bounded regular file.
      allowSymbolicLink: true,
    });
    const parsed: unknown = JSON.parse(source);
    let planning: { shard: string; plannedWeightMs: number; projectedImbalanceMs: number } | null = null;
    const shardIdentity = process.env.WHOISLEUTH_PLAYWRIGHT_SHARD;
    if (shardIdentity) {
      const match = /^(\d+)\/(\d+)$/u.exec(shardIdentity);
      const plan = buildBalancedBrowserShardPlan(readVerificationTimingProfile());
      const shard = match && Number(match[2]) === plan.shardCount
        ? plan.shards.find((item) => item.shard === Number(match[1]))
        : null;
      if (!shard) throw new TypeError('Playwright summary shard does not match the retained balanced plan.');
      planning = {
        shard: shardIdentity,
        plannedWeightMs: shard.plannedWeightMs,
        projectedImbalanceMs: plan.unavoidableImbalanceMs,
      };
    }
    output = renderPlaywrightResultSummary(summarizePlaywrightResults(parsed, process.env.WHOISLEUTH_PLAYWRIGHT_RUN_LABEL, planning));
  } catch (error) {
    const detail = error instanceof TypeError ? boundedText(error.message) : 'a readable result file was not produced';
    output = `## Playwright result summary\n\nResult data was unavailable: ${markdown(detail)}. Check the build, browser installation or runner-startup steps before treating this as a failed test.\n`;
  }
  process.stdout.write(output);
  writeCiSummary(output);
}

const entryPoint = process.argv[1];
if (entryPoint && pathToFileURL(entryPoint).href === import.meta.url) await main();
