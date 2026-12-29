import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import focusedTestResults, { assertFocusedTestCoverage, focusedTestArguments, NATIVE_TEST_EXCLUSIONS } from '../tools/focused-test-results.mts';
import {
  buildFocusedVerificationExecution, focusedBrowserLanes, renderExecutionPlan, type FocusedVerificationExecution,
} from '../tools/focused-verification.mts';
import { PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS } from '../tools/playwright-execution-contract.mts';
import { buildVerificationOwnershipPlan } from '../tools/verification-ownership.mts';
import { environmentWithoutV8Coverage } from './helpers/subprocess-environment.mts';

const RUNNER = new URL('../tools/focused-verification.mts', import.meta.url).href;
const HEADER = "import { describe, test } from 'node:test';\n";
const FILES: Readonly<Record<string, string>> = {
  complete: `${HEADER}test('one', () => {}); describe('group', () => { test('two', () => {}); });\n`,
  single: `${HEADER}test('only', () => {});\n`,
  empty: 'export const value = 1;\n',
  hollow: `${HEADER}describe('group', () => {});\n`,
  skipped: `${HEADER}test('omitted', { skip: 'not here' }, () => {});\n`,
  suite: `${HEADER}test('ran', () => {}); describe.skip('group', () => { test('omitted', () => {}); });\n`,
  mixed: `${HEADER}test('ran', () => {}); test('omitted', context => { context.skip(); });\n`,
  unfinished: `${HEADER}test('ran', () => {}); test('later', { todo: true }, () => {});\n`,
  borrowed: `${HEADER}import './support.mts'; test('ran', () => {});\n`,
  borrowing: "import './passing-support.mts';\n",
  // These share a file and a count with the intentional exclusion, but not its title.
  'local-web-capture': `${HEADER}test('ran', () => {}); test('another capture test', { skip: true }, () => {});\n`,
  failing: `${HEADER}test('ran', () => {}); test('broken', () => { throw new Error('controlled failure'); });\n`,
  broken: "throw new Error('controlled load failure');\n",
};
const HELPERS: Readonly<Record<string, string>> = {
  'test/support.mts': `${HEADER}describe.skip('group', () => { test('omitted', () => {}); });\ntest('later', { todo: true }, () => {});\n`,
  'test/passing-support.mts': `${HEADER}describe('group', () => { test('shared', () => {}); });\n`,
};
const testFile = (name: string) => `test/${name}.test.mts`;

type Command = FocusedVerificationExecution['commands'][number];
/** What a browser lane left behind: its exit code with a report, or the interruption that stopped it. */
type Lane = Readonly<{ exitCode: number; report: unknown }> | 'interrupted';
type Run = Readonly<{ status: number | null; output: string; errors: string }>;
type Planned = Readonly<{ commands?: readonly Command[]; options?: Partial<FocusedVerificationExecution>; lanes?: Readonly<Record<string, Lane>> }>;

const script = (id: string, source: string): Command => ({ id, selectedBy: [], executable: process.execPath, args: ['-e', source] });
const unit = (...names: string[]): Command => ({
  id: 'focused-unit', selectedBy: [], executable: process.execPath, args: ['--test', '--test-concurrency=1', ...names.map(testFile)],
});
const LATER = script('later-check', '');

describe('focused verification results', () => {
  let root = '';
  before(() => {
    root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-focused-results-'));
    mkdirSync(path.join(root, 'test'));
    for (const [name, source] of Object.entries(FILES)) writeFileSync(path.join(root, testFile(name)), source);
    for (const [file, source] of Object.entries(HELPERS)) writeFileSync(path.join(root, file), source);
    // The runner itself executes here. Only the browser process is replaced, by the result that it would have left.
    writeFileSync(path.join(root, 'run.mts'), `
      import { readFileSync } from 'node:fs';
      import { acceptFocusedBrowserLane, executeFocusedVerification, focusedBrowserLanes, FocusedInterruption } from ${JSON.stringify(RUNNER)};
      for (const { execution, lanes } of JSON.parse(readFileSync(0, 'utf8'))) {
        const status = await executeFocusedVerification(execution, {
          repositoryRoot: import.meta.dirname,
          runBrowser: async (specs, attempt) => {
            for (const lane of focusedBrowserLanes(specs)) {
              const run = lanes[lane.kind];
              if (run) await attempt('browser-' + lane.kind, () => {
                if (run === 'interrupted') throw new FocusedInterruption('controlled interruption');
                return acceptFocusedBrowserLane(lane, run);
              });
            }
          },
        });
        process.stdout.write('\\n<status ' + status + '>\\n');
        process.stderr.write('\\n<end>\\n');
      }
    `);
  });
  after(() => { rmSync(root, { recursive: true, force: true }); });

  /** One process executes each plan in turn, because loading the runner takes longer than its checks here. */
  function runAll(plans: readonly Planned[]): readonly Run[] {
    const input = JSON.stringify(plans.map(({ commands = [], options, lanes = {} }) => {
      const execution: FocusedVerificationExecution = {
        scope: 'integration', commands, browserSpecs: [], reuseBuild: false,
        deferredSpecialisedChecks: [], deferredBrowserSpecs: [], deferredIntegrationChecks: [], optInLocalChecks: [], ...options,
      };
      return { execution, lanes };
    }));
    const environment = environmentWithoutV8Coverage();
    // A nested test run skips its files while it believes that it is a worker of this one.
    delete environment.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, [path.join(root, 'run.mts')], { cwd: root, env: environment, encoding: 'utf8', input, timeout: 60_000 });
    assert.equal(child.status, 0, child.stderr);
    const output = child.stdout.split(/\n<status (\d+)>\n/u), errors = child.stderr.split('\n<end>\n');
    return plans.map((_, index) => ({ status: Number(output[index * 2 + 1]), output: output[index * 2]!, errors: errors[index]! }));
  }
  const run = (commands: readonly Command[], options?: Partial<FocusedVerificationExecution>): Run => runAll([{ commands, ...(options ? { options } : {}) }])[0]!;
  /** The final account names each step under exactly one outcome. */
  function outcomes({ output }: Run): Readonly<Record<string, readonly string[]>> {
    const labels = { passed: /^Passed \(\d+\): (.+)\.$/mu, failed: /^Failed \(\d+\): (.+)\.$/mu,
      interrupted: /^Interrupted \(\d+\): (.+)\.$/mu, unreached: /^Planned but not reached \(\d+\): (.+)\.$/mu };
    return Object.fromEntries(Object.entries(labels).flatMap(([label, pattern]) => {
      const steps = pattern.exec(output)?.[1];
      return steps ? [[label, steps.replace(/ \[[^\]]*\]/gu, '').split(', ')]] : [];
    }));
  }
  const accepted = ({ output }: Run) => /^Focused verification passed/mu.test(output);

  test('a complete run passes and counts the files and tests that ran', () => {
    const result = run([unit('complete', 'single'), LATER]);
    assert.deepEqual([result.status, accepted(result), outcomes(result)], [0, true, { passed: ['focused-unit', 'later-check'] }], result.errors);
    assert.match(result.output, /focused-unit \[2 files, 3 tests\]/u);
    assert.match(result.output, /Hosted and release checks are separate and did not run/u);
    assert.doesNotMatch(result.output, /No whole test command passed/u);
  });

  test('a test that a helper leaves out fails the run, and one that it runs counts', () => {
    const [omitted, complete] = runAll([{ commands: [unit('borrowed'), LATER] }, { commands: [unit('borrowing'), LATER] }]) as [Run, Run];
    assert.deepEqual([omitted.status, accepted(omitted), outcomes(omitted)], [2, false, { failed: ['focused-unit'], unreached: ['later-check'] }]);
    assert.match(omitted.errors, /test\/support\.mts, loaded by a selected file, left tests out \(1 skipped, 1 marked as unfinished\)/u);
    assert.doesNotMatch(omitted.errors, /borrowed\.test\.mts/u, 'the selected file ran its own test');
    assert.match(omitted.output, /No whole test command passed/u);
    assert.deepEqual([complete.status, accepted(complete), outcomes(complete)], [0, true, { passed: ['focused-unit', 'later-check'] }], complete.errors);
    assert.match(complete.output, /focused-unit \[1 file, 1 test\]/u);
  });

  test('a selected file that ran no test, or left one out, fails the run even beside complete files', () => {
    const incomplete: Readonly<Record<string, RegExp>> = {
      empty: /empty\.test\.mts ran no test/u, hollow: /hollow\.test\.mts ran no test/u, skipped: /skipped\.test\.mts ran no test \(1 skipped\)/u,
      suite: /suite\.test\.mts left tests out \(1 skipped\)/u, mixed: /mixed\.test\.mts left tests out \(1 skipped\)/u,
      unfinished: /unfinished\.test\.mts left tests out \(1 marked as unfinished\)/u,
      'local-web-capture': /local-web-capture\.test\.mts left tests out \(1 skipped\)/u,
    };
    const result = run([unit('complete', ...Object.keys(incomplete)), LATER]);
    assert.deepEqual([result.status, accepted(result), outcomes(result)], [2, false, { failed: ['focused-unit'], unreached: ['later-check'] }]);
    for (const reason of Object.values(incomplete)) assert.match(result.errors, reason);
    assert.doesNotMatch(result.errors, /complete\.test\.mts/u, 'a complete file is not named');
    assert.ok(!result.errors.includes(root), 'the account keeps to repository paths');
  });

  test('a failure or an interruption is named apart from the checks that it left unreached', () => {
    const stop = script('stopped-check', "process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 10_000)");
    const [failed, stopped] = runAll([{ commands: [LATER, unit('failing', 'broken'), script('last-check', '')] }, { commands: [stop, LATER] }]) as [Run, Run];
    assert.deepEqual([failed.status, accepted(failed), outcomes(failed)],
      [2, false, { passed: ['later-check'], failed: ['focused-unit'], unreached: ['last-check'] }]);
    for (const cause of [/controlled failure/u, /controlled load failure/u]) assert.match(failed.output, cause, 'the ordinary test output still shows the cause');
    assert.match(failed.output, /No whole test command passed/u);
    assert.equal(stopped.status, 2);
    // Windows ends the process with an exit code and reports no signal.
    assert.deepEqual(outcomes(stopped), { [process.platform === 'win32' ? 'failed' : 'interrupted']: ['stopped-check'], unreached: ['later-check'] });
  });

  test('a passing iteration keeps its status and names everything that it left for later', () => {
    const plan = buildVerificationOwnershipPlan([
      'cli/doctor.mts', 'frontend/src/routes/(console)/lookup/+page.svelte', 'test/repository-closure.integration.test.mts',
    ]);
    const planned = buildFocusedVerificationExecution(plan, { iteration: true });
    assert.ok(planned.deferredBrowserSpecs.length && planned.deferredIntegrationChecks.length && planned.deferredSpecialisedChecks.length);
    const result = run([unit('single')], { ...planned, commands: [unit('single')] });
    assert.deepEqual([result.status, outcomes(result)], [0, { passed: ['focused-unit'] }]);
    assert.match(result.output, /Scope: an iteration, which is not integration acceptance/u);
    const deferred = /^Deferred by the plan: (.+)\.$/mu.exec(result.output)?.[1] ?? '';
    for (const check of planned.deferredSpecialisedChecks) assert.ok(deferred.includes(check), check);
    assert.ok(deferred.includes(`${planned.deferredIntegrationChecks.length} integration`) && deferred.includes(`${planned.deferredBrowserSpecs.length} browser`));
  });

  test('a run without any test command says so', () => {
    const result = run([script('diff-whitespace', '')]);
    assert.equal(result.status, 0);
    assert.match(result.output, /No whole test command passed in this run/u);
  });

  test('a browser lane passes only when every selected specification ran', () => {
    const specs = [PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS[0]!, 'e2e/dashboard.spec.ts', 'e2e/artifact-review.spec.ts'];
    const complete = (kind: string, omit?: string): Lane => {
      const lane = focusedBrowserLanes(specs).find(item => item.kind === kind)!;
      const rows = [['setup', 'auth.setup.ts'], ...lane.specs.filter(spec => spec !== omit).map(spec => [lane.project, spec.slice('e2e/'.length)])];
      return { exitCode: 0, report: {
        errors: [], stats: { expected: rows.length, unexpected: 0, flaky: 0, skipped: 0, duration: 10 },
        suites: rows.map(([projectName, file]) => ({ title: file, file, specs: [{ title: 'works', file, ok: true, tests: [{
          projectName, expectedStatus: 'passed', status: 'expected', results: [{ status: 'passed', duration: 1, retry: 0, errors: [] }],
        }] }] })),
      } };
    };
    const performance = complete('performance'), functional = complete('functional');
    const both = ['browser-performance', 'browser-functional'];
    const cases: readonly Readonly<{ lanes: Record<string, Lane>; expected: Record<string, readonly string[]> }>[] = [
      { lanes: { performance, functional }, expected: { passed: both } },
      { lanes: { performance, functional: complete('functional', specs[2]) }, expected: { passed: [both[0]!], failed: [both[1]!] } },
      { lanes: { performance: { ...performance as object, exitCode: 1 } as Lane, functional }, expected: { failed: [both[0]!], unreached: [both[1]!] } },
      { lanes: { performance: 'interrupted', functional }, expected: { interrupted: [both[0]!], unreached: [both[1]!] } },
      // The browser step returned without an error, but one lane never reported.
      { lanes: { performance }, expected: { passed: [both[0]!], unreached: [both[1]!] } },
      { lanes: {}, expected: { unreached: both } },
    ];
    const results = runAll(cases.map(({ lanes }) => ({ options: { browserSpecs: specs }, lanes })));
    for (const [index, { expected }] of cases.entries()) {
      const result = results[index]!;
      const clean = !expected.failed && !expected.interrupted && !expected.unreached;
      assert.deepEqual([outcomes(result), result.status, accepted(result)], [expected, clean ? 0 : 2, clean], result.errors);
    }
  });

  test('visual reference sources keep their browser coverage and name the local suite that nothing else runs', () => {
    const optIn = (file: string, options: { iteration?: true } = {}) => {
      const plan = buildVerificationOwnershipPlan([file]), execution = buildFocusedVerificationExecution(plan, options);
      return { plan, execution, separate: execution.optInLocalChecks };
    };
    const portable = optIn('e2e/playwright-helpers.ts').execution.browserSpecs;
    assert.ok(portable.length > 20);
    // Portable tests also import the Lookup fixtures, so those tests still have to run beside the reminder.
    const planned = ['visual-checks', 'interface-lab', 'interface-reading', 'reading-geometry', 'lookup-design-fixtures', 'visual.config']
      .flatMap(name => [optIn(`e2e/${name}.ts`), optIn(`e2e/${name}.ts`, { iteration: true })]);
    const results = runAll(planned.map(({ separate }) => ({ commands: [LATER], options: { optInLocalChecks: separate } })));
    for (const [index, { plan, execution, separate }] of planned.entries()) {
      assert.deepEqual([...execution.browserSpecs, ...execution.deferredBrowserSpecs], portable, 'the portable selection is unchanged');
      assert.equal(separate.length, 1);
      assert.ok(execution.commands.every(command => !command.args.some(arg => arg.includes('visual.config'))), 'the plan does not run it');
      for (const output of [renderExecutionPlan(plan, execution), results[index]!.output]) {
        assert.match(output, /Separate local check, not run by this command.*--config=e2e\/visual\.config\.ts/u);
      }
      assert.deepEqual(outcomes(results[index]!), { passed: ['later-check'] });
    }
    for (const file of ['e2e/playwright-helpers.ts', 'e2e/dashboard.spec.ts', 'frontend/src/app.css']) assert.deepEqual(optIn(file).separate, [], file);
  });

  test('only the test that a platform rules out on purpose may be left out, and it is reported', async () => {
    const [{ file, title, platform, needs }] = NATIVE_TEST_EXCLUSIONS as [typeof NATIVE_TEST_EXCLUSIONS[number]];
    for (const item of NATIVE_TEST_EXCLUSIONS) {
      const declaration = readFileSync(new URL(`../${item.file}`, import.meta.url), 'utf8').split('\n').filter(line => line.includes(`'${item.title}'`));
      assert.equal(declaration.length, 1, item.file);
      assert.ok(declaration[0]!.includes(`skip: process.platform === '${item.platform}'`), 'the exclusion matches the condition in the test');
    }
    type Entry = Readonly<{ name: string; skip?: true }>;
    // The events that the runner sends for one file, as recorded from it on another platform.
    const recorded = async (entries: readonly Entry[]) => {
      async function* events() {
        for (const { name, skip } of entries) yield { type: 'test:pass', data: { name, file: path.resolve(file), nesting: 1, testNumber: 1, details: {}, ...(skip ? { skip } : {}) } };
        yield { type: 'test:summary', data: { file: path.resolve(file), success: true, counts: { passed: entries.filter(entry => !entry.skip).length } } };
      }
      let text = '';
      for await (const chunk of focusedTestResults(events() as unknown as Parameters<typeof focusedTestResults>[0])) text += chunk;
      return JSON.parse(text) as Parameters<typeof assertFocusedTestCoverage>[1];
    };
    const ran: Entry = { name: 'ran' }, intended: Entry = { name: title, skip: true }, other: Entry = { name: 'another capture test', skip: true };
    const accept = assertFocusedTestCoverage([file], await recorded([ran, intended]), platform);
    assert.ok(accept.startsWith('1 file, 1 test; 1 test of ') && accept.includes(needs));
    assert.doesNotMatch(assertFocusedTestCoverage([file], await recorded([ran, { name: title }]), platform), /not run here/u);
    for (const [entries, on] of [[[ran, other], platform], [[ran, intended, other], platform], [[intended], platform], [[ran, intended], 'linux']] as const) {
      const results = await recorded(entries);
      assert.throws(() => assertFocusedTestCoverage([file], results, on), /did not all run/u);
    }
    const complete = await recorded([ran]);
    assert.throws(() => assertFocusedTestCoverage([file, 'test/absent.test.mts'], complete), /absent\.test\.mts ran no test/u);
    assert.throws(() => assertFocusedTestCoverage([], {}), /none was selected/u);
    const outside = { ...complete, '../elsewhere/private-name.mts': { passed: 0, skipped: 1, unfinished: 0, excluded: 0 } };
    assert.throws(() => assertFocusedTestCoverage([file], outside), (error: Error) => /outside the repository/u.test(error.message) && !error.message.includes('private-name'));
    assert.throws(() => focusedTestArguments(['script.mts'], 'results.json'), TypeError);
  });
});
