import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import testDurationReporter, {
  createTestDurationReport,
  TEST_DURATION_DATA_BEGIN,
  type TestDurationRecord,
} from '../tools/test-duration-reporter.mts';
import {
  buildTestDurationHealth,
  formatTestDurationHealth,
  parseTestDurationData,
} from '../tools/test-duration-health.mts';
import type { VerificationTimingProfile } from '../tools/verification-timing-profile.mts';
import { environmentWithoutV8Coverage } from './helpers/subprocess-environment.mts';

function record(
  name: string,
  file: string,
  durationMs: number,
  failed = false,
): TestDurationRecord {
  return Object.freeze({ name, file, durationMs, failed });
}

const passed = (file: string, durationMs = 4) => ({ type: 'test:pass', data: { name: 'case', file, details: { duration_ms: durationMs } } });
const summary = ({ success = true, tests = 1, durationMs = 9, ...rest }: { success?: boolean; tests?: number; durationMs?: number; file?: string; counts?: object } = {}) => ({
  type: 'test:summary', data: { success, duration_ms: durationMs, file: rest.file, counts: { tests, passed: tests, cancelled: 0, skipped: 0, todo: 0, suites: 0, topLevel: tests, ...rest.counts } },
});
async function streamed(...events: object[]): Promise<string> {
  let output = '';
  for await (const part of testDurationReporter((async function* () { yield* events; })() as never)) output += part;
  return output;
}

describe('test duration report', () => {
  it('retains timing data only from a run that finished once and successfully', async () => {
    const file = 'test/a.test.mts';
    const accepted = await streamed(passed(file), summary({ file, durationMs: 5 }), summary());
    assert.deepEqual(parseTestDurationData(accepted), {
      version: 1,
      totals: { passed: 1, failed: 0, cancelled: 0, skipped: 0, todo: 0, durationMs: 9 },
      files: [{ file, durationMs: 4, tests: 1, failures: 0 }],
    });
    const diagnostic = { type: 'test:diagnostic', data: { message: 'duration_ms 9', nesting: 0, level: 'info' } };
    const coverage = { type: 'test:coverage', data: { nesting: 0, summary: {} } };
    assert.equal(await streamed(passed(file), summary({ file, durationMs: 5 }), summary(), diagnostic, coverage), accepted, 'reporting may follow the summary');
    for (const [label, events] of Object.entries({
      'no summary': [passed(file)],
      'only the summary of a file': [passed(file), summary({ file })],
      'two summaries': [passed(file), summary(), summary()],
      'an unsuccessful summary with clean counts': [passed(file), summary({ success: false })],
      'a failure followed by a success': [passed(file), summary({ success: false }), summary()],
      'a success with an unexplained test': [passed(file), summary({ tests: 2, counts: { passed: 1 } })],
      'more passes than tests': [passed(file), summary({ counts: { passed: 2 } })],
      'a failure count beside matching passes': [passed(file), summary({ counts: { failed: 1 } })],
      'a file that did not succeed': [passed(file), summary({ file, success: false }), summary()],
      'a summary before the outcomes it counts': [summary(), passed(file), summary({ file })],
      'a summary before only the summary of a file': [passed(file), summary(), diagnostic, summary({ file })],
      'a failure after the summary': [passed(file), summary(), { ...passed(file), type: 'test:fail' }],
      'a test that starts after the summary': [passed(file), summary(), { type: 'test:start', data: { name: 'late', file, nesting: 0 } }],
    })) {
      const output = await streamed(...events);
      assert.ok(output.includes(`${file} :: case`), `${label} keeps its measurements`);
      assert.ok(!output.includes(TEST_DURATION_DATA_BEGIN), label);
      assert.doesNotMatch(output, /accepted totals/iu, label);
      assert.throws(() => parseTestDurationData(output), /exactly one complete/u, label);
    }
  });

  it('reads the stream of a real run, including one that fails only after every test passed', async (context) => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'whoisleuth-duration-stream-')));
    context.after(() => rmSync(root, { recursive: true, force: true }));
    for (const directory of ['tools', 'lib', 'test']) mkdirSync(path.join(root, directory));
    copyFileSync(new URL('../tools/test-duration-reporter.mts', import.meta.url), path.join(root, 'tools/test-duration-reporter.mts'));
    const plain = 'test/plain.test.mts', partial = 'test/partial.test.mts', broken = 'test/broken.test.mts';
    for (const [file, source] of Object.entries({
      'lib/choice.mts': 'export function choose(first: boolean): number {\n  if (first) {\n    return 1;\n  }\n  return 2;\n}\n',
      [plain]: "import { describe, test } from 'node:test';\ntest('one', () => {});\ndescribe('group', () => { test('two', async (t) => { await t.test('inner', () => {}); }); });\n",
      [partial]: "import { test } from 'node:test';\nimport { choose } from '../lib/choice.mts';\ntest('half', () => { choose(true); });\n",
      [broken]: "import { test } from 'node:test';\ntest('fine', () => {});\nthrow new Error('controlled load failure');\n",
    })) writeFileSync(path.join(root, file), source);
    const environment = environmentWithoutV8Coverage();
    delete environment.NODE_TEST_CONTEXT;
    const run = (...args: string[]) => new Promise<{ code: unknown; output: string }>((resolve) => {
      execFile(process.execPath, ['--test', '--test-reporter=./tools/test-duration-reporter.mts', '--test-reporter-destination=stdout', ...args],
        { cwd: root, env: environment, timeout: 60_000 }, (error, stdout) => resolve({ code: error ? error.code : 0, output: stdout }));
    });
    const [complete, belowThreshold, unloaded] = await Promise.all([
      run(plain, partial), run('--experimental-test-coverage', '--test-coverage-lines=100', partial), run(plain, broken),
    ]);
    assert.equal(complete.code, 0);
    const data = parseTestDurationData(complete.output);
    assert.deepEqual([data.totals.passed, data.files.map(({ file, tests }) => [file, tests])], [4, [[partial, 1], [plain, 3]]]);
    for (const [refused, measured] of [[belowThreshold, `${partial} :: half`], [unloaded, `${plain} :: one`]] as const) {
      assert.equal(refused.code, 1);
      assert.ok(refused.output.includes(measured), measured);
      assert.throws(() => parseTestDurationData(refused.output), /exactly one complete/u, measured);
    }
    assert.match(belowThreshold.output, /1 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo/u, 'the counts alone look clean');
  });

  it('orders files and tests by measured duration', () => {
    const report = createTestDurationReport([
      record('quick case', 'test/second.test.mts', 2),
      record('slow case', 'test/first.test.mts', 25),
      record('medium case', 'test/second.test.mts', 10),
    ], 2);

    assert.match(report, /Measured 3 tests across 2 files; 0 failed\./u);
    assert.match(report, /Accepted totals: 3 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo\./u);
    assert.match(report, /Unit lane duration: 37\.0 ms\./u);
    assert.match(report, /test\/first\.test\.mts: 25\.0 ms[\s\S]*test\/second\.test\.mts: 12\.0 ms/u);
    assert.match(report, /slow case: 25\.0 ms[\s\S]*medium case: 10\.0 ms/u);
    assert.doesNotMatch(report, /quick case/u);
  });

  it('uses accepted runner totals for cancellation, skip, todo, and lane duration', () => {
    const report = createTestDurationReport([
      record('passed case', 'test/pass.test.mts', 5),
      record('failed case', 'test/fail.test.mts', 7, true),
    ], 20, {
      passed: 1,
      failed: 1,
      cancelled: 2,
      skipped: 3,
      todo: 4,
      durationMs: 123,
    });
    assert.match(report, /Accepted totals: 1 passed, 1 failed, 2 cancelled, 3 skipped, 4 todo\./u);
    assert.match(report, /Unit lane duration: 123 ms\./u);
  });

  it('reports failures and ignores invalid durations', () => {
    const report = createTestDurationReport([
      record('failed case', 'test/failing.test.mts', 4, true),
      record('invalid duration', 'test/invalid.test.mts', Number.NaN),
    ]);

    assert.match(report, /Measured 1 test across 1 file; 1 failed\./u);
    assert.match(report, /1 failed/u);
    assert.match(report, /\[failed\]/u);
    assert.doesNotMatch(report, /invalid duration/u);
  });

  it('bounds an invalid or excessive display limit', () => {
    const records = Array.from({ length: 120 }, (_, index) => (
      record(`case ${index}`, `test/${index}.test.mts`, index)
    ));
    const report = createTestDurationReport(records, 1_000);

    assert.match(report, /Slowest files \(top 100\)/u);
    assert.match(report, /Slowest tests \(top 100\)/u);
    assert.doesNotMatch(report, /^101\./mu);
  });

  it('retains a bounded machine-readable summary for every measured file', () => {
    const report = createTestDurationReport([
      record('case a', 'test/a.test.mts', 4),
      record('case b', 'test/a.test.mts', 6),
      record('case c', 'test/b.test.mts', 2),
    ], 1, { passed: 3, failed: 0, cancelled: 0, skipped: 0, todo: 0, durationMs: 20 });
    const data = parseTestDurationData(report);

    assert.deepEqual(data, {
      version: 1,
      totals: { passed: 3, failed: 0, cancelled: 0, skipped: 0, todo: 0, durationMs: 20 },
      files: [
        { file: 'test/a.test.mts', durationMs: 10, tests: 2, failures: 0 },
        { file: 'test/b.test.mts', durationMs: 2, tests: 1, failures: 0 },
      ],
    });
    assert.doesNotMatch(report.split('Slowest tests')[1]?.split('--- WHOISLEUTH')[0] ?? '', /case a|case c/u);
  });

  it('compares medians from three accepted runs without rewriting the retained profile', () => {
    const run = (a: number, b: number, wall: number) => parseTestDurationData(createTestDurationReport([
      record('a', 'test/a.test.mts', a),
      record('b', 'test/b.test.mts', b),
    ], 20, { passed: 2, failed: 0, cancelled: 0, skipped: 0, todo: 0, durationMs: wall }));
    const profile: VerificationTimingProfile = Object.freeze({
      profileVersion: 1,
      inventoryFingerprint: 'a'.repeat(64),
      provenance: Object.freeze([Object.freeze({
        id: 'unit', lane: 'unit', environmentClass: 'fixture', sampleBasis: 'fixture', sampleCount: 1,
      })]),
      files: Object.freeze([
        Object.freeze({ file: 'test/a.test.mts', lane: 'unit', weightMs: 10, sampleCount: 1, provenanceId: 'unit' }),
        Object.freeze({ file: 'test/b.test.mts', lane: 'unit', weightMs: 25, sampleCount: 1, provenanceId: 'unit' }),
      ]),
    });
    const health = buildTestDurationHealth([
      run(10, 30, 90),
      run(30, 20, 110),
      run(20, 10, 100),
    ], profile, ['test/a.test.mts', 'test/b.test.mts']);

    assert.equal(health.wallDurationMedianMs, 100);
    assert.equal(health.observedAggregateMs, 40);
    assert.equal(health.retainedAggregateMs, 35);
    assert.equal(health.aggregateDeltaMs, 5);
    assert.match(formatTestDurationHealth(health), /Median of 3 complete runs/u);
    assert.match(formatTestDurationHealth(health), /test\/a\.test\.mts: 20 ms \(\+10 ms, \+100%\)/u);
    assert.match(formatTestDurationHealth(health), /not rewritten automatically/u);
    const withoutB = { ...profile, files: profile.files.slice(0, 1) };
    const expanded = buildTestDurationHealth([run(10, 30, 90), run(30, 20, 110), run(20, 10, 100)],
      withoutB, ['test/a.test.mts', 'test/b.test.mts']);
    assert.deepEqual(expanded.unmeasured, [{ file: 'test/b.test.mts', observedMedianMs: 20 }]);
    assert.equal(expanded.observedAggregateMs, 20);
    assert.equal(expanded.retainedAggregateMs, 10);
    assert.equal(expanded.aggregateDeltaMs, 10, 'compare only files with retained observations');
    assert.match(formatTestDurationHealth(expanded), /test\/b\.test\.mts: 20 ms observed; no retained measurement/u);
  });

  it('rejects partial, repeated, malformed, and inventory-inconsistent timing data', () => {
    const valid = createTestDurationReport([
      record('a', 'test/a.test.mts', 1),
    ], 20, { passed: 1, failed: 0, cancelled: 0, skipped: 0, todo: 0, durationMs: 2 });
    assert.throws(() => parseTestDurationData(valid.replace('"failed":0', '"failed":1')), /complete passing/u);
    assert.throws(() => parseTestDurationData(`${valid}\n${valid}`), /exactly one complete/u);
    assert.throws(() => parseTestDurationData(valid.replaceAll('test/a.test.mts', '../a.test.mts')), /top-level unit test/u);

    const data = parseTestDurationData(valid);
    assert.throws(() => buildTestDurationHealth(
      [data, data],
      null as unknown as VerificationTimingProfile,
      ['test/a.test.mts'],
    ), /exactly 3/u);
  });
});
