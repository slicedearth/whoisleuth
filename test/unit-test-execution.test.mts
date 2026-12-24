import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseProductionCoverage, productionCoverageArguments } from '../tools/production-coverage.mts';
import { parseTestDurationData } from '../tools/test-duration-reporter.mts';
import { resolveUnitTestExecutables, runUnitTests, unitTestExecutablePath } from '../tools/toolchain-compatibility.mts';
import { environmentWithoutV8Coverage } from './helpers/subprocess-environment.mts';

const TOOLCHAIN = fileURLToPath(new URL('../tools/toolchain-compatibility.mts', import.meta.url));
const SHELLS = ['bash', 'zsh', 'fish', 'pwsh'] as const;

// Windows cannot execute a shebang fixture. Build one disposable console
// program and copy it under each shell name so the real launcher runs.
let probe: string | undefined;
after(() => { if (probe) rmSync(path.dirname(probe), { recursive: true, force: true }); });
function windowsProbe(): string {
  if (probe) return probe;
  const root = mkdtempSync(path.join(tmpdir(), 'unit-shell-'));
  probe = path.join(root, 'probe.exe');
  const compiler = path.join(process.env.SystemRoot!, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  writeFileSync(path.join(root, 'probe.cs'), `
    using System;
    using System.IO;
    class Shell {
      public static int Main() {
        string self = Environment.GetCommandLineArgs()[0];
        File.AppendAllText(Environment.GetEnvironmentVariable("WHOISLEUTH_TEST_SHELL_LOG"), self + "\\n");
        if (Environment.GetEnvironmentVariable("FAIL_SHELL") != self) return 0;
        Console.Error.WriteLine("controlled startup failure");
        return 7;
      }
    }`);
  const result = spawnSync(compiler, ['/nologo', 'probe.cs'], { cwd: root, encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, result.error?.message || result.stdout || result.stderr);
  return probe;
}

function executionFixture(context: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-unit-execution-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'shells with spaces');
  const log = path.join(root, 'shell-starts.txt');
  mkdirSync(bin);
  mkdirSync(path.join(root, 'test'));
  mkdirSync(path.join(root, 'lib'));
  const environment = environmentWithoutV8Coverage();
  delete environment.NODE_TEST_CONTEXT;
  // Nested fixture runs must not append their results to the real CI summary.
  delete environment.GITHUB_STEP_SUMMARY;
  environment.WHOISLEUTH_TEST_SHELL_LOG = log;
  for (const shell of SHELLS) {
    const filename = path.join(bin, process.platform === 'win32' ? `${shell}.exe` : shell);
    if (process.platform === 'win32') copyFileSync(windowsProbe(), filename);
    else writeFileSync(filename, '#!/bin/sh\nprintf "%s\\n" "$0" >> "$WHOISLEUTH_TEST_SHELL_LOG"\nexit 0\n', { mode: 0o755 });
    environment[`WHOISLEUTH_VERIFICATION_${shell.toUpperCase()}`] = filename;
  }
  writeFileSync(path.join(root, 'lib/ordinary.mts'), 'export function ready() { return true; }\n');
  writeFileSync(path.join(root, 'test/probe.test.mts'), [
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { ready } from '../lib/ordinary.mts';",
    `import { unitTestExecutablePath } from ${JSON.stringify(new URL('../tools/toolchain-compatibility.mts', import.meta.url).href)};`,
    "test('resolved paths remain usable without repeated probes', () => {",
    '  assert.equal(ready(), true);',
    `  for (const shell of ${JSON.stringify(SHELLS)}) {`,
    '    for (let index = 0; index < 3; index += 1) {',
    '      assert.equal(unitTestExecutablePath(shell), process.env[`WHOISLEUTH_VERIFICATION_${shell.toUpperCase()}`]);',
    '    }',
    '  }',
    '});',
  ].join('\n'));
  return { root, bin, log, environment };
}

function executeFixture(fixture: ReturnType<typeof executionFixture>, nodeArguments: readonly string[]) {
  return spawnSync(process.execPath, [TOOLCHAIN, '--unit-tests', ...nodeArguments], {
    cwd: fixture.root, env: fixture.environment, encoding: 'utf8',
    timeout: 120_000, maxBuffer: 1024 * 1024,
  });
}

for (const mode of ['ordinary', 'profile', 'coverage'] as const) {
  test(`${mode} explicit full-prerequisite execution probes each shell once before workers and retains its report`, (context) => {
    const fixture = executionFixture(context);
    let args = ['--test', '--test-concurrency=4', 'test/probe.test.mts'];
    if (mode === 'profile') {
      mkdirSync(path.join(fixture.root, 'tools'));
      copyFileSync(new URL('../tools/test-duration-reporter.mts', import.meta.url), path.join(fixture.root, 'tools/reporter.mts'));
      args = [
        '--test', '--test-concurrency=4', '--test-reporter=spec', '--test-reporter-destination=stderr',
        '--test-reporter=./tools/reporter.mts', '--test-reporter-destination=stdout', 'test/probe.test.mts',
      ];
    } else if (mode === 'coverage') args = productionCoverageArguments('test/probe.test.mts');

    const child = executeFixture(fixture, args);
    assert.equal(child.error, undefined);
    assert.equal(child.signal, null);
    assert.equal(child.status, 0, child.stderr || child.stdout);
    assert.deepEqual(readFileSync(fixture.log, 'utf8').trim().split('\n'), SHELLS.map(shell => fixture.environment[`WHOISLEUTH_VERIFICATION_${shell.toUpperCase()}`]));
    if (mode === 'profile') {
      const report = parseTestDurationData(child.stdout);
      assert.equal(report.totals.passed, 1);
      assert.equal(report.totals.failed, 0);
      assert.deepEqual(report.files.map(file => file.file), ['test/probe.test.mts']);
      assert.match(child.stderr, /resolved paths remain usable/u);
    } else {
      assert.match(child.stdout, /resolved paths remain usable/u);
      if (mode === 'coverage') {
        const report = parseProductionCoverage(readFileSync(path.join(fixture.root, 'test-coverage.lcov'), 'utf8'));
        assert.deepEqual(report.records.map(record => record.source), ['lib/ordinary.mts']);
        assert.equal(report.global.lines.percentage, 100);
      }
    }
  });
}

test('the unit lane runs without optional shell tooling while integration still rejects a missing prerequisite', (context) => {
  const fixture = executionFixture(context);
  const executed = path.join(fixture.root, 'unit-executed');
  fixture.environment.WHOISLEUTH_TEST_EXECUTED_FILE = executed;
  writeFileSync(path.join(fixture.root, 'test/probe.test.mts'), [
    "import { test } from 'node:test';",
    "import { writeFileSync } from 'node:fs';",
    "test('ordinary domain rule', () => writeFileSync(process.env.WHOISLEUTH_TEST_EXECUTED_FILE, 'passed'));",
  ].join('\n'));
  writeFileSync(path.join(fixture.root, 'test/shell.integration.test.mts'),
    "throw new Error('Integration must not start with missing prerequisites.');");
  fixture.environment.WHOISLEUTH_VERIFICATION_PWSH = path.join(fixture.root, 'missing');
  const unit = executeFixture(fixture, ['--lane=unit', '--test']);
  assert.equal(unit.error, undefined);
  assert.equal(unit.status, 0, unit.stderr || unit.stdout);
  assert.equal(readFileSync(executed, 'utf8'), 'passed');
  assert.equal(existsSync(fixture.log), false, 'The pure lane must not probe a shell.');
  const integration = executeFixture(fixture, ['--lane=integration', '--test']);
  assert.equal(integration.error, undefined);
  assert.equal(integration.status, 2);
  assert.match(integration.stderr, /pwsh: not found/u);
  assert.doesNotMatch(integration.stdout, /Integration must not start/u);
});

test('shell preflight rejects unusable overrides before a test can execute', (context) => {
  const fixture = executionFixture(context);
  const executed = path.join(fixture.root, 'test-executed');
  fixture.environment.WHOISLEUTH_TEST_EXECUTED_FILE = executed;
  writeFileSync(path.join(fixture.root, 'test/probe.test.mts'),
    "import { writeFileSync } from 'node:fs'; writeFileSync(process.env.WHOISLEUTH_TEST_EXECUTED_FILE, 'unexpected');");
  const failing = fixture.environment.WHOISLEUTH_VERIFICATION_PWSH!;
  if (process.platform === 'win32') fixture.environment.FAIL_SHELL = failing;
  else writeFileSync(failing, '#!/bin/sh\necho controlled startup failure >&2\nexit 7\n', { mode: 0o755 });
  const child = executeFixture(fixture, ['--test', 'test/probe.test.mts']);
  assert.equal(child.error, undefined);
  assert.equal(child.status, 2);
  assert.match(child.stderr, /pwsh: probe exited 7 \(controlled startup failure\)/u);
  assert.equal(existsSync(executed), false);
  assert.equal(child.stdout, '');
});

test('unit assertion failures remain failures after successful preflight', (context) => {
  const fixture = executionFixture(context);
  writeFileSync(path.join(fixture.root, 'test/probe.test.mts'), [
    "import { test } from 'node:test';",
    "test('controlled assertion failure', () => { throw new Error('expected negative control'); });",
  ].join('\n'));
  const child = executeFixture(fixture, ['--test', 'test/probe.test.mts']);
  assert.equal(child.error, undefined);
  assert.equal(child.status, 1);
  assert.match(child.stdout, /expected negative control/u);
  assert.equal(readFileSync(fixture.log, 'utf8').trim().split('\n').length, 4);
});

test('the CI test summary shows a suite setup failure once without listing cancelled children', (context) => {
  const fixture = executionFixture(context);
  const summary = path.join(fixture.root, 'ci-summary.md');
  fixture.environment.GITHUB_STEP_SUMMARY = summary;
  writeFileSync(path.join(fixture.root, 'test/probe.test.mts'), [
    "import assert from 'node:assert/strict';",
    "import { before, describe, test } from 'node:test';",
    `import { resolveRedisVerificationEngine } from ${JSON.stringify(new URL('../tools/redis-verification.mts', import.meta.url).href)};`,
    "describe('isolated fixture', () => {",
    "  before(() => resolveRedisVerificationEngine({ env: { WHOISLEUTH_VERIFICATION_REDIS_BIN_DIR: 'relative' } }));",
    "  test('dependent case one', () => assert.fail('should not start'));",
    "  test('dependent case two', () => assert.fail('should not start'));",
    '});',
    "test('unrelated assertion', () => assert.fail('private diagnostic detail'));",
  ].join('\n'));
  const reporter = new URL('../tools/ci-test-results-reporter.mts', import.meta.url).href;
  const child = executeFixture(fixture, ['--test', `--test-reporter=${reporter}`, 'test/probe.test.mts']);
  assert.equal(child.error, undefined);
  assert.equal(child.status, 1, child.stderr);
  const rendered = readFileSync(summary, 'utf8');
  assert.match(rendered, /1 failed · 2 cancelled/u);
  assert.equal(rendered.match(/isolated fixture/gu)?.length, 1);
  assert.match(rendered, /Isolated Redis setup failed.*WHOISLEUTH_VERIFICATION_REDIS_BIN_DIR/u);
  assert.match(rendered, /unrelated assertion: Assertion failed/u);
  assert.doesNotMatch(rendered, /dependent case|private diagnostic detail/u);
});

test('the CI summary can replay a shrunk property failure without publishing its values', (context) => {
  const { root, environment } = executionFixture(context);
  const summary = path.join(root, 'ci-summary.md');
  const trials = path.join(root, 'property-trials');
  const file = 'test/probe.test.mts';
  delete environment.WHOISLEUTH_FAST_CHECK_SEED;
  delete environment.WHOISLEUTH_FAST_CHECK_PATH;
  delete environment.WHOISLEUTH_FAST_CHECK_RUN_MULTIPLIER;
  writeFileSync(path.join(root, file), [
    "import assert from 'node:assert/strict';",
    "import { appendFileSync } from 'node:fs';",
    "import { describe, test } from 'node:test';",
    `import * as fc from ${JSON.stringify(import.meta.resolve('fast-check'))};`,
    `import { fastCheckParameters } from ${JSON.stringify(new URL('./helpers/fast-check-config.mts', import.meta.url).href)};`,
    "describe('generated fixture', () => {",
    `  test("fixture's property (bounded)", async () => {`,
    '    await fc.assert(fc.property(fc.integer({ min: 0, max: 100_000 }), async (value) => {',
    "      appendFileSync('property-trials', `${value}\\n`);",
    "      assert.ok(value < 64, 'private fixture diagnostic');",
    '    }), fastCheckParameters(20, -101));',
    '  });',
    "  test('nearby property', () => fc.assert(fc.property(fc.constant(null), () => fc.pre(false)),",
    '    { ...fastCheckParameters(2), maxSkipsPerRun: 0 }));',
    '});',
    "test('unrelated failure', () => {",
    '  throw Object.assign(new Error(\'private text { seed: 7, path: "1:0" }\'), { propertyReplay: { seed: 7, path: "1:unsafe" } });',
    '});',
  ].join('\n'));
  const reporter = new URL('../tools/ci-test-results-reporter.mts', import.meta.url).href;
  const run = (args: string[], env: NodeJS.ProcessEnv) => spawnSync(process.execPath, args, {
    cwd: root, env, encoding: 'utf8', timeout: 10_000, maxBuffer: 128 * 1024,
  });
  const failed = run(['--test', '--test-reporter=spec', '--test-reporter-destination=stdout',
    `--test-reporter=${reporter}`, '--test-reporter-destination=stdout', file], {
    ...environment, GITHUB_STEP_SUMMARY: summary,
  });
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stdout, /private fixture diagnostic/u);
  const rendered = readFileSync(summary, 'utf8');
  assert.match(rendered, /3 failed/u);
  assert.doesNotMatch(rendered, /private fixture diagnostic|private text|Counterexample:|unsafe/u);
  const commands = [...rendered.matchAll(/^  WHOISLEUTH_FAST_CHECK_SEED=(-?\d+) WHOISLEUTH_FAST_CHECK_PATH=([\d:]+) node --test --test-name-pattern='(.+)' (test\/probe\.test\.mts)$/gmu)];
  assert.equal(commands.length, 1, rendered);
  const [, seed, replayPath, quotedName, target] = commands[0]!;
  assert.ok(seed && replayPath && quotedName && target);
  assert.equal(seed, '-101');
  assert.ok(readFileSync(trials, 'utf8').trim().split('\n').length > 1, 'The counterexample must shrink.');

  writeFileSync(trials, '');
  const unquotedName = quotedName.replaceAll("'\\''", "'");
  assert.notEqual(unquotedName, quotedName, 'The name contains an apostrophe that must be shell-escaped.');
  const replayed = run(['--test', '--test-reporter=spec', `--test-name-pattern=${unquotedName}`, target], {
    ...environment, WHOISLEUTH_FAST_CHECK_SEED: seed, WHOISLEUTH_FAST_CHECK_PATH: replayPath,
  });
  assert.equal(replayed.status, 1, replayed.stderr);
  assert.match(replayed.stdout, /private fixture diagnostic/u);
  assert.doesNotMatch(replayed.stdout, /nearby property|unrelated failure/u);
  assert.equal(readFileSync(trials, 'utf8'), '64\n');
});

test('path reuse never probes again and never substitutes a broken explicit override', (context) => {
  const fixture = executionFixture(context);
  const resolved = resolveUnitTestExecutables(undefined, { cwd: fixture.root, environment: fixture.environment });
  const starts = readFileSync(fixture.log, 'utf8');
  for (const shell of SHELLS) assert.equal(unitTestExecutablePath(shell, fixture.environment), resolved.get(shell));
  assert.equal(readFileSync(fixture.log, 'utf8'), starts);
  const invalid = { ...fixture.environment, PATH: fixture.bin, WHOISLEUTH_VERIFICATION_PWSH: path.join(fixture.root, 'missing') };
  assert.throws(() => unitTestExecutablePath('pwsh', invalid), /pwsh: not found/u);
  const inert = path.join(fixture.root, 'not-executable');
  writeFileSync(inert, 'not executable', { mode: 0o600 });
  assert.throws(() => unitTestExecutablePath('pwsh', { ...invalid, WHOISLEUTH_VERIFICATION_PWSH: inert }), /pwsh: not found/u);
});

test('startup timeout is a bounded hang guard with a distinct failure, not a missing-shell report', () => {
  const timeout = Object.assign(new Error('controlled timeout'), { code: 'ETIMEDOUT' });
  assert.throws(() => resolveUnitTestExecutables(['pwsh'], {
    environment: { PATH: '/fixture' }, canExecute: () => true,
    probe: (_executable, args, options) => {
      assert.deepEqual(args, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'exit 0']);
      assert.ok(Number.isSafeInteger(options.timeout) && options.timeout >= 60_000 && options.timeout <= 120_000);
      assert.equal(options.killSignal, 'SIGKILL');
      assert.equal(options.input, '');
      return { error: timeout, signal: 'SIGKILL', status: null, stderr: '' };
    },
  }), /pwsh: startup probe exceeded its \d+ ms hang guard and was terminated/u);
  assert.throws(() => runUnitTests([]), /requires Node test-runner arguments/u);
  assert.throws(() => runUnitTests(['--eval', 'throw new Error()']), /requires Node test-runner arguments/u);
});
