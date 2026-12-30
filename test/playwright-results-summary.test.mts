import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  assertPlaywrightExecution,
  renderPlaywrightResultSummary,
  summarizePlaywrightResults,
  isCleanPlaywrightRun,
  playwrightReportedSpecFiles,
  readPlaywrightResultData,
  MAX_PLAYWRIGHT_RESULTS_BYTES,
} from '../tools/playwright-results-summary.mts';
import {
  aggregatePlaywrightShardTimings,
  renderBrowserShardTimingSummary,
} from '../tools/playwright-shard-aggregate.mts';
import { scheduledBrowserPlan, verifyScheduledBrowserShard } from '../tools/scheduled-browser-shard.mts';
import { PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT, PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS } from '../tools/playwright-execution-contract.mts';
import { criticalBrowserInventory } from '../tools/playwright-browser-requirements.mts';
import { runPerformanceMeasurements } from '../tools/playwright-performance-authority.mts';
import { parsePlaywrightTimingData, VERIFICATION_BROWSER_SHARD_COUNT, type VerificationTimingProfile } from '../tools/verification-timing-profile.mts';
import { environmentWithoutV8Coverage } from './helpers/subprocess-environment.mts';

function fixture(attachmentBody?: string) {
  return {
    stats: { duration: 1_500 },
    suites: [{
      title: 'Console',
      file: '/checkout/e2e/console.spec.ts',
      specs: [{
        title: 'loads a saved view',
        file: '/checkout/e2e/console.spec.ts',
        tests: [{
          status: 'expected',
          results: [{ status: 'passed', duration: 220, retry: 0, attachments: attachmentBody ? [{ name: 'geometry', body: attachmentBody }] : [] }],
        }, {
          status: 'flaky',
          results: [
            { status: 'failed', duration: 140, retry: 0, attachments: [{ name: 'screenshot', path: '/private/result.png' }] },
            { status: 'passed', duration: 180, retry: 1, attachments: [{ name: 'trace', path: '/private/trace.zip' }] },
          ],
        }],
      }, {
        title: 'shows a bounded error',
        line: 42,
        tests: [{
          status: 'unexpected',
          projectName: 'chromium',
          results: [{ status: 'failed', duration: 800, retry: 0, attachments: [{ name: 'trace' }],
            errorLocation: { file: '/checkout/e2e/console.spec.ts', line: 47, column: 5 },
            errors: [{ message: 'Error: expect(locator).toBeVisible()\nReceived: private assertion values /home/runner/private.txt' }] }],
        }],
      }],
    }],
  };
}

type Row = readonly [project: string, file: string, title?: string];
const SETUP: Row = ['setup', 'auth.setup.ts'];
/** A finished run as the reporter writes it, with every file reported relative to the browser test directory. */
function execution(rows: readonly Row[], stats: object = {}) {
  return {
    errors: [], stats: { expected: rows.length, unexpected: 0, flaky: 0, skipped: 0, duration: 1_500, ...stats },
    suites: rows.map(([projectName, file, title = 'works']) => ({
      title: file, file, specs: [{
        title, file, ok: true, tests: [{ projectName, expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed', duration: 10, retry: 0, errors: [] }] }],
      }],
    })),
  };
}
const rowsOf = (inventory: Readonly<Record<string, readonly string[]>>): Row[] => Object.entries(inventory)
  .flatMap(([project, files]) => files.map((file): Row => [project, file.slice('e2e/'.length)]));

describe('scheduled browser shards', () => {
  function discovery(rows: Row[]) {
    const report = execution(rows);
    for (const suite of report.suites) for (const spec of suite.specs) for (const test of spec.tests) {
      test.results = [];
      test.status = 'skipped';
    }
    return { ...report, stats: { ...report.stats, expected: 0, skipped: rows.length } };
  }

  for (const lane of ['stress', 'firefox', 'webkit'] as const) {
    test(`${lane} places each file once, retains setup and verifies each execution, not just totals`, () => {
      const project = lane === 'stress' ? 'chromium' : lane;
      const rows = ['auth', 'cases', 'workspace-recovery', 'new-file', 'new-file-2']
        .flatMap(name => ['read', 'write'].flatMap(title => Array.from({ length: lane === 'stress' ? 10 : 1 },
          (): Row => [project, name + '.spec.ts', title])));
      const shards = scheduledBrowserPlan(lane, discovery([SETUP, ...rows]));
      assert.deepEqual(shards.flatMap(shard => shard.files).sort(), [...new Set(rows.map(row => 'e2e/' + row[1]))].sort());
      for (const shard of shards) {
        const selected = rows.filter(row => shard.files.includes('e2e/' + row[1]));
        verifyScheduledBrowserShard(shard.expected, execution([SETUP, ...selected.slice().reverse()]));
        const substituted = selected.map((row, index): Row => index ? row : [row[0], row[1], 'write']);
        assert.throws(() => verifyScheduledBrowserShard(shard.expected, execution([SETUP, ...substituted])), /planned test/u);
        assert.throws(() => verifyScheduledBrowserShard(shard.expected, execution(selected)), /planned test/u);
        assert.throws(() => verifyScheduledBrowserShard(shard.expected, execution([SETUP, ...selected.slice(1)])), /planned test/u);
      }
      if (lane === 'stress') assert.throws(() => scheduledBrowserPlan(lane, discovery([SETUP, ...rows.slice(1)])), /repeat count/u);
      assert.throws(() => scheduledBrowserPlan(lane, discovery(rows)), /setup/u);
    });
  }
});

describe('browser execution evidence', () => {
  const root = path.join(import.meta.dirname, '..');
  const performance = { [PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT]: PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS };
  const critical = criticalBrowserInventory(root);
  const clean = (report: unknown) => isCleanPlaywrightRun(summarizePlaywrightResults(report));

  test('a lane is complete only when each of its projects ran all of its specifications once', () => {
    assert.deepEqual(Object.keys(critical), ['firefox', 'webkit']);
    for (const lane of [performance, critical]) {
      const complete = [SETUP, ...rowsOf(lane)];
      assert.doesNotThrow(() => assertPlaywrightExecution(execution(complete), lane));
      for (const [index, row] of complete.entries()) {
        const without = execution(complete.filter((_, position) => position !== index));
        assert.equal(clean(without), true, 'the summary alone cannot show what is absent');
        assert.throws(() => assertPlaywrightExecution(without, lane), /does not cover/u, row.join(' '));
      }
      assert.throws(() => assertPlaywrightExecution(execution([SETUP]), lane), /does not cover/u);
      assert.throws(() => assertPlaywrightExecution(execution([...complete, [complete[1]![0], 'auth.spec.ts']]), lane), /unexpected e2e\/auth\.spec\.ts/u);
      assert.throws(() => assertPlaywrightExecution(execution([...complete, complete[1]!]), lane), /repeats a test/u);
      assert.doesNotThrow(() => assertPlaywrightExecution(execution([...complete, [complete[1]![0], complete[1]![1], 'also works']]), lane));
    }
    const firefoxOnly = [SETUP, ...rowsOf(critical).filter(([project]) => project === 'firefox')];
    assert.throws(() => assertPlaywrightExecution(execution(firefoxOnly), critical), /webkit: missing/u);
    // The same specifications under another name are not the engine that was asked for.
    const renamed = rowsOf(critical).map(([project, file]): Row => [project === 'webkit' ? 'chromium' : project, file]);
    assert.throws(() => assertPlaywrightExecution(execution([SETUP, ...renamed]), critical), /webkit: missing/u);
    assert.throws(() => assertPlaywrightExecution(execution([SETUP]), {}), /at least one project/u);
    assert.throws(() => assertPlaywrightExecution(execution([SETUP]), { firefox: [] }), /at least one project/u);
  });

  test('a partial or contradictory report cannot be accepted for the part that passed', () => {
    const complete = [SETUP, ...rowsOf(performance)];
    for (const report of [
      execution(complete, { expected: complete.length - 1, unexpected: 1 }), execution(complete, { expected: complete.length + 1 }),
      execution(complete, { skipped: 1 }), execution(complete, { flaky: 1 }), { ...execution(complete), stats: undefined },
    ]) {
      assert.equal(clean(report), true, 'the readable rows all passed');
      assert.throws(() => assertPlaywrightExecution(report, performance), TypeError);
    }
    type Fields = Record<string, unknown>;
    type Change = (parts: Readonly<Record<'report' | 'suite' | 'spec' | 'test' | 'attempt', Fields>>) => void;
    const changes: Readonly<Record<string, Change>> = {
      'an unreadable suite': ({ report }) => { (report.suites as unknown[]).push(null); },
      'unreadable specifications': ({ suite }) => { suite.specs = {}; },
      'unreadable nested suites': ({ suite }) => { suite.suites = 'none'; },
      'a missing error list': ({ report }) => { delete report.errors; },
      'a specification that is not ok': ({ spec }) => { spec.ok = false; },
      'a specification without its outcome': ({ spec }) => { delete spec.ok; },
      'a specification without tests': ({ spec }) => { spec.tests = []; },
      'a specification without a title': ({ spec }) => { delete spec.title; },
      'a specification with a blank title': ({ spec }) => { spec.title = ' '; },
      'a specification without a file': ({ spec }) => { delete spec.file; },
      'an unreadable test': ({ spec }) => { spec.tests = [null]; },
      'a test without a project': ({ test }) => { delete test.projectName; },
      'an expected failure': ({ test }) => { test.expectedStatus = 'failed'; },
      'a test without its expectation': ({ test }) => { delete test.expectedStatus; },
      'a flaky test': ({ test }) => { test.status = 'flaky'; },
      'a test without attempts': ({ test }) => { test.results = []; },
      'an unreadable extra attempt': ({ test, attempt }) => { test.results = [attempt, null]; },
      'a pass that holds an error': ({ attempt }) => { attempt.errors = [{ message: 'synthetic' }]; },
      'a pass with a single error': ({ attempt }) => { attempt.error = { message: 'synthetic' }; },
      'a retried pass': ({ attempt }) => { attempt.retry = 1; },
      'a failed attempt': ({ attempt }) => { attempt.status = 'failed'; },
    };
    for (const [label, change] of Object.entries(changes)) {
      const report = execution(complete), suite = report.suites.at(-1)!, spec = suite.specs[0]!, test = spec.tests[0]!;
      assert.doesNotThrow(() => assertPlaywrightExecution(report, performance));
      change({ report, suite, spec, test, attempt: test.results[0]! });
      assert.throws(() => assertPlaywrightExecution(report, performance), TypeError, label);
      assert.doesNotThrow(() => summarizePlaywrightResults(report), label);
    }
  });

  test('execution evidence keeps the bounds of a summary, and the other readers still accept a compact report', () => {
    const complete = [SETUP, ...rowsOf(performance)];
    const [, first] = complete;
    const sized = (total: number) => execution([...complete, ...Array.from({ length: total - complete.length }, (_, index): Row => [first![0], first![1], `case ${index}`])]);
    const nested = (levels: number) => {
      const report = execution(complete);
      for (let level = 1; level < levels; level += 1) report.suites = [{ title: 'group', file: '', specs: [], suites: report.suites }] as never;
      return report;
    };
    for (const [within, beyond] of [[sized(4_000), sized(4_001)], [nested(32), nested(33)]]) {
      assert.equal(clean(within), true);
      assert.doesNotThrow(() => assertPlaywrightExecution(within, performance));
      assert.equal(clean(beyond), false);
      assert.throws(() => assertPlaywrightExecution(beyond, performance), /bound/u);
    }
    // Discovery and timing data identify files. They never needed the fields that prove an outcome.
    const compact = { stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 0 }, suites: [{ specs: [{ file: 'cases.spec.ts', tests: [{ status: 'expected', results: [{ status: 'passed', duration: 10 }] }] }] }] };
    assert.deepEqual([...parsePlaywrightTimingData(compact)], [['e2e/cases.spec.ts', 10]]);
    assert.deepEqual(playwrightReportedSpecFiles(compact), ['e2e/cases.spec.ts']);
    assert.throws(() => assertPlaywrightExecution(compact, { chromium: ['e2e/cases.spec.ts'] }), TypeError);
  });

  test('the performance command accepts the report of its own run and nothing older', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'browser-performance-run-'));
    const complete = execution([SETUP, ...rowsOf(performance)]);
    try {
      const measure = (report: unknown, status = 0, environment: NodeJS.ProcessEnv = {}) => {
        let started: readonly string[] = [];
        const result = () => runPerformanceMeasurements(environment, (args, child) => {
          started = args;
          const filename = child.PLAYWRIGHT_JSON_OUTPUT_FILE!;
          assert.equal(existsSync(filename), false, 'an earlier report is gone before the run starts');
          if (report) {
            mkdirSync(path.dirname(filename), { recursive: true });
            writeFileSync(filename, JSON.stringify(report));
          }
          return status;
        }, directory);
        return { result, started: () => started };
      };
      const local = measure(complete);
      assert.equal(local.result(), 0);
      assert.ok(local.started().some(argument => /^--reporter=.*json/u.test(argument)), 'a local run has to write the report as well');
      const hosted = measure(complete, 0, { CI: '1' });
      assert.equal(hosted.result(), 0);
      assert.ok(!hosted.started().some(argument => argument.startsWith('--reporter')), 'the hosted configuration keeps its own reporters');
      assert.throws(measure(null).result, /ENOENT|no such file/iu);
      assert.throws(measure(execution([SETUP, ...rowsOf(performance).slice(0, 1)])).result, /missing e2e\/deferred-interactions/u);
      assert.equal(measure(null, 3).result(), 3);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('a local run writes its report through the ordinary configuration, and half of the lane is refused although the runner succeeds', () => {
    const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'browser-local-performance-')));
    const runner = JSON.stringify(path.join(root, 'node_modules/@playwright/test/index.js'));
    const environment = environmentWithoutV8Coverage();
    for (const name of ['CI', 'WHOISLEUTH_E2E_USE_BUILD', 'WHOISLEUTH_PLAYWRIGHT_SHARD']) delete environment[name];
    let status: number | null = null;
    const measure = () => runPerformanceMeasurements(environment, (args, env) => {
      const child = spawnSync(process.execPath, args, { cwd: directory, env, encoding: 'utf8' });
      assert.ifError(child.error);
      status = child.status;
      return child.status ?? 2;
    }, directory);
    try {
      // Only the server and the locations differ. These files open no page, so no browser starts.
      writeFileSync(path.join(directory, 'playwright.config.ts'), [
        `import { defineConfig } from ${runner};`,
        `import ordinary from ${JSON.stringify(path.join(root, 'playwright.config.ts'))};`,
        "export default defineConfig({ ...ordinary, testDir: './e2e', outputDir: './results', webServer: undefined, globalTeardown: undefined });",
      ].join('\n'));
      mkdirSync(path.join(directory, 'e2e'));
      for (const file of ['e2e/auth.setup.ts', ...PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS]) {
        writeFileSync(path.join(directory, file), `import { test } from ${runner};\ntest('works', () => {});\n`);
      }
      assert.equal(measure(), 0);
      rmSync(path.join(directory, PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS[1]!));
      assert.throws(measure, /performance-measurement: missing e2e\/deferred-interactions/u);
      assert.equal(status, 0, 'the runner itself reports success');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('Playwright result summary', () => {
  test('accepts one executed success, not expected failures, absent attempts or run errors', () => {
    function report(attempts: unknown[], expectedStatus = 'passed', errors: unknown[] = []) {
      return { errors, suites: [{ specs: [{ title: 'fixture', tests: [{ status: 'expected', expectedStatus, results: attempts }] }] }] };
    }
    const passing = [{ status: 'passed', retry: 0 }];
    assert.equal(isCleanPlaywrightRun(summarizePlaywrightResults(report(passing))), true);
    for (const incomplete of [
      report([]), report([{ status: 'failed' }], 'failed'), report([null, ...passing]),
      report(passing, 'passed', [{ message: 'Fixture teardown failed' }]),
    ]) assert.equal(isCleanPlaywrightRun(summarizePlaywrightResults(incomplete)), false);
  });

  test('admits attachment-rich raw reports without relaxing failure or byte admission', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'browser-report-admission-'));
    const filename = path.join(directory, 'report.json');
    try {
      const value = fixture('a'.repeat(12 * 1024 * 1024));
      writeFileSync(filename, JSON.stringify(value));
      const parsed = readPlaywrightResultData(filename);
      assert.deepEqual(summarizePlaywrightResults(parsed), summarizePlaywrightResults(value));
      assert.equal(summarizePlaywrightResults(parsed).failed, 1);
      assert.equal(summarizePlaywrightResults(parsed).flaky, 1);
      writeFileSync(filename, '{broken');
      assert.throws(() => readPlaywrightResultData(filename), /valid JSON/u);
      writeFileSync(filename, '');
      assert.throws(() => readPlaywrightResultData(filename), /byte limits/u);
      truncateSync(filename, MAX_PLAYWRIGHT_RESULTS_BYTES + 1);
      assert.throws(() => readPlaywrightResultData(filename), /byte limits/u);
      assert.throws(() => readPlaywrightResultData(directory), /regular file/u);
      writeFileSync(filename, '{}');
      const link = path.join(directory, 'linked.json');
      symlinkSync(filename, link);
      assert.throws(() => readPlaywrightResultData(link), /ELOOP|symbolic/i);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  test('counts retries and failures while retaining only bounded diagnostic labels', () => {
    const summary = summarizePlaywrightResults(fixture(), '1-of-2');
    const markdown = renderPlaywrightResultSummary(summary);
    assert.match(markdown, /console\.spec\.ts:42 \(chromium\).*assertion was not satisfied/u);
    assert.equal(summary.findings.find(result => result.status === 'failed')?.failureLine, 47);
    assert.doesNotMatch(markdown, /private assertion values|\/home\/runner/u);
    assert.deepEqual({
      total: summary.total,
      passed: summary.passed,
      failed: summary.failed,
      flaky: summary.flaky,
      skipped: summary.skipped,
      retried: summary.retried,
      extraAttempts: summary.extraAttempts,
      observedDurationMs: summary.observedDurationMs,
      attemptDurationMs: summary.attemptDurationMs,
      laneDurations: summary.laneDurations,
    }, {
      total: 3,
      passed: 1,
      failed: 1,
      flaky: 1,
      skipped: 0,
      retried: 1,
      extraAttempts: 1,
      observedDurationMs: 1_500,
      attemptDurationMs: 1_340,
      laneDurations: { setup: 0, browser: 1_340 },
    });
    assert.equal(summary.slowest[0]?.file, 'e2e/console.spec.ts');
    assert.deepEqual(summary.failureAttachments, ['screenshot', 'trace']);
    assert.doesNotMatch(JSON.stringify(summary), /private\/result|private\/trace/u);
  });

  test('renders a safe concise GitHub summary', () => {
    const report = renderPlaywrightResultSummary(summarizePlaywrightResults(fixture(), 'shard | one', {
      shard: '1/2',
      plannedWeightMs: 24_000,
      projectedImbalanceMs: 120,
    }));
    assert.match(report, /Playwright result summary: shard &#124; one/u);
    assert.match(report, /\| Flaky \| 1 \|/u);
    assert.match(report, /Retried tests/u);
    assert.match(report, /Failure attachment types: screenshot, trace/u);
    assert.match(report, /Observed run duration: 1500 ms/u);
    assert.match(report, /Lane durations: setup 0 ms; browser 1340 ms/u);
    assert.match(report, /Balanced shard 1\/2 planned weight: 24000 ms; projected complete-plan imbalance: 120 ms/u);
    assert.doesNotMatch(report, /\/private\//u);
  });

  test('rejects malformed top-level result data', () => {
    assert.throws(() => summarizePlaywrightResults(null), /must be an object/u);
  });

  test('distinguishes recorded performance from a universal response-time guarantee', () => {
    const report = renderPlaywrightResultSummary(summarizePlaywrightResults(fixture(), 'performance'));
    assert.match(report, /Timing measurements are observational/u);
    assert.match(report, /does not certify a universal response-time target/u);
    assert.match(report, /execution context.*JSON attachments/u);
    assert.match(report, /\| Failed \| 1 \|/u);
    assert.match(report, /\| Flaky \| 1 \|/u);
    assert.match(report, /Observed run duration: 1500 ms/u);
    const functional = renderPlaywrightResultSummary(summarizePlaywrightResults(fixture(), '1-of-4'));
    assert.doesNotMatch(functional, /Timing measurements are observational/u);
  });

  test('aggregates the exact functional shard inventory without hiding retries or duplicates', () => {
    const shardCount = VERIFICATION_BROWSER_SHARD_COUNT;
    const files = Array.from({ length: shardCount }, (_, index) => Object.freeze({
      file: `e2e/fixture-${index}.spec.ts`,
      lane: 'browser' as const,
      weightMs: 100 - index,
      sampleCount: 1,
      provenanceId: 'browser',
    }));
    const profile: VerificationTimingProfile = Object.freeze({
      profileVersion: 1,
      inventoryFingerprint: 'a'.repeat(64),
      provenance: Object.freeze([Object.freeze({
        id: 'browser', lane: 'browser', environmentClass: 'fixture', sampleBasis: 'fixture', sampleCount: shardCount,
      })]),
      files: Object.freeze([
        ...files,
        ...PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS.map((file) => Object.freeze({
          file, lane: 'browser' as const, weightMs: 500, sampleCount: 1, provenanceId: 'browser',
        })),
        Object.freeze({
          file: 'e2e/auth.setup.ts', lane: 'browser_setup' as const, weightMs: 10, sampleCount: shardCount, provenanceId: 'browser',
        }),
      ]),
    });
    const report = (file: string, setupDuration: number) => ({
      stats: { expected: 2, unexpected: 0, flaky: 0, skipped: 0, duration: 100 },
      suites: [{
        title: file,
        specs: [
          {
            file: 'auth.setup.ts',
            tests: [{ status: 'expected', results: [{ status: 'passed', duration: setupDuration, retry: 0 }] }],
          },
          {
            file: file.slice('e2e/'.length),
            tests: [{ status: 'expected', results: [{ status: 'passed', duration: 50, retry: 0 }] }],
          },
        ],
      }],
    });
    const accepted = files.map((item, index) => report(item.file, 10 + index));
    const inventory = [...files.map((item) => item.file), ...PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS, 'e2e/auth.setup.ts'];
    const result = aggregatePlaywrightShardTimings(accepted, profile, inventory);
    assert.equal(result.summary.passed, shardCount * 2);
    assert.equal(result.summary.browserSpecifications, shardCount);
    assert.equal(result.summary.setupFiles, 1);
    assert.deepEqual(result.summary.observedShardWeightsMs, Array.from({ length: shardCount }, () => 50));
    assert.equal(result.aggregate.files.find((item) => item.file === 'e2e/auth.setup.ts')?.sampleCount, shardCount);
    assert.equal(result.aggregate.files.find((item) => item.file === 'e2e/auth.setup.ts')?.weightMs, Math.round(10 + (shardCount - 1) / 2));
    assert.ok(PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS.every((file) => (
      result.aggregate.files.every((item) => item.file !== file)
    )));
    assert.match(renderBrowserShardTimingSummary(result.summary), /0 failed, flaky, skipped, or retried/u);

    assert.throws(
      () => aggregatePlaywrightShardTimings([accepted[0]!, accepted[0]!, ...accepted.slice(2)], profile, inventory),
      /uniquely match/u,
    );
    assert.throws(() => aggregatePlaywrightShardTimings(accepted.slice(1), profile, inventory), /exactly/u);
    assert.throws(() => aggregatePlaywrightShardTimings([...accepted, accepted[0]], profile, inventory), /exactly/u);
    const retried = structuredClone(accepted);
    const retryTest = retried[0]!.suites[0]!.specs[1]!.tests[0]!;
    retryTest.status = 'flaky';
    retryTest.results.push({ status: 'passed', duration: 1, retry: 1 });
    assert.throws(() => aggregatePlaywrightShardTimings(retried, profile, inventory), /complete passing/u);
    const teardownError = [{ ...accepted[0], errors: [{ message: 'Fixture teardown failed' }] }, ...accepted.slice(1)];
    assert.throws(() => aggregatePlaywrightShardTimings(teardownError, profile, inventory), /complete passing/u);
    assert.throws(() => aggregatePlaywrightShardTimings(accepted, profile, [...inventory, 'e2e/new.spec.ts']),
      /uniquely match/u, 'an unmeasured new specification must not be omitted from execution');
  });
});
