import '../tools/browser-server-egress-guard.mts';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import {
  MONITOR_BENCHMARK_BROWSERS,
  MONITOR_BENCHMARK_LINK_ACTIONS,
  MONITOR_BENCHMARK_SAVED_ACTION,
  MONITOR_BENCHMARK_SIZES,
  monitorBenchmarkActions,
  monitorBenchmarkReport,
  parseMonitorBenchmarkArguments,
  type MonitorBenchmarkSample,
} from '../tools/monitor-performance-benchmark.mts';
import {
  admitMonitorBenchmarkReport,
  compareMonitorBenchmarks,
  formatMonitorComparison,
  main,
  monitorNoiseFloor,
  parseMonitorComparisonArguments,
  type MonitorBenchmarkSavedReport,
} from '../tools/monitor-performance-comparison.mts';

// The times are made up. These tests cover which reports can be compared, and what a comparison says about a change that is known.

type Browser = typeof MONITOR_BENCHMARK_BROWSERS[number];
type Saved = Record<string, unknown> & { samples: Record<string, unknown>[]; summary: Record<string, unknown>[] };
type Edit = (sample: MonitorBenchmarkSample, visit: number) => Partial<MonitorBenchmarkSample>;
const NOW = Date.parse('2026-12-01T00:00:00.000Z');
const COMPUTER = 'Private Processor 9, darwin 25.1.0', FOLDER = '/private/reports/of/someone', INBOX = 'Open the review inbox', SELECT = 'Select the list';
const ENGINE_VERSIONS: Readonly<Record<Browser, string>> = { chromium: '149.0.1', firefox: '159.0', webkit: '26.4' };

const listsOf = (size: keyof typeof MONITOR_BENCHMARK_SIZES) => ({ domains: MONITOR_BENCHMARK_SIZES[size].domains, checks: MONITOR_BENCHMARK_SIZES[size].checks });

/** A report as the benchmark writes it. `run` moves every time by a few milliseconds, as a second run of the same build would. */
function report(browser: Browser, { run = 0, build = 'a', edit = () => ({}), args = [] }: Readonly<{ run?: number; build?: string; edit?: Edit; args?: readonly string[] }> = {}): Saved {
  const options = { ...parseMonitorBenchmarkArguments(['--browser', browser, ...args]), output: `${FOLDER}/${browser}-${run}.json` };
  const samples = Array.from({ length: options.samples + 1 }, (_, visit) => monitorBenchmarkActions(options).map((action, index): MonitorBenchmarkSample => {
    const result = (visit ? 60 : 300) + index * 3 + (visit * 7 + run * 3) % 11, saves = action === MONITOR_BENCHMARK_SAVED_ACTION;
    const usual: MonitorBenchmarkSample = {
      action, cold: visit === 0, ready: MONITOR_BENCHMARK_LINK_ACTIONS.includes(action) ? (visit + run) % 3 * 16 : null, acknowledged: saves ? 20 : null, result, offScreen: false,
      saved: saves ? result + 150 : null, settled: result + (saves ? 160 : 40), longestGap: 18,
    };
    return { ...usual, ...edit(usual, visit) };
  })).flat();
  const { contents } = monitorBenchmarkReport(options, { samples, completedVisits: options.samples + 1, missing: [], pageErrors: 0, stopped: null }, {
    version: ENGINE_VERSIONS[browser], ...listsOf(options.size), started: new Date(Date.UTC(2026, 6, 1, run, MONITOR_BENCHMARK_BROWSERS.indexOf(browser))).toISOString(),
    build: build.repeat(64), computer: COMPUTER, load: { before: '1.2 1.1 1.0', after: '1.4 1.2 1.1' },
  });
  return JSON.parse(JSON.stringify(contents)) as Saved;
}
/** What the tool wrote before it named a method and waited for a console link. */
function earlier(saved: Saved): Saved {
  const { method, ...rest } = saved;
  assert.equal(method, 2);
  const without = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([name]) => name !== 'ready'));
  return { ...rest, samples: saved.samples.map(without), summary: saved.summary.map(without) } as Saved;
}
const admit = (value: unknown): MonitorBenchmarkSavedReport => admitMonitorBenchmarkReport(value, 'The report', NOW);
const trio = (options: Parameters<typeof report>[1] = {}, changed: Partial<Record<Browser, Parameters<typeof report>[1]>> = {}): MonitorBenchmarkSavedReport[] =>
  MONITOR_BENCHMARK_BROWSERS.map(browser => admit(report(browser, { ...options, ...changed[browser] })));
/** Change the counted times of one action, and what follows them. */
const slower = (action: string, by: (visit: number) => number): Edit => (sample, visit) => sample.action !== action || !visit ? {} : {
  result: sample.result + by(visit), settled: sample.settled + by(visit), saved: sample.saved === null ? null : sample.saved + by(visit),
};
const flagged = (comparison: ReturnType<typeof compareMonitorBenchmarks>) => comparison.regressions.map(({ browser, action, what }) => [browser, action, what]);

describe('Monitor comparison', () => {
  test('needs both sides, with at most one file for each engine', () => {
    assert.deepEqual(parseMonitorComparisonArguments(['--baseline', 'a', 'b', 'c', '--candidate', 'd', 'e', 'f']), { baseline: ['a', 'b', 'c'], candidate: ['d', 'e', 'f'] });
    for (const args of [[], ['--help'], ['a', 'b'], ['--baseline', 'a'], ['--baseline', '--candidate', 'b'], ['--baseline', 'a', '--candidate'], ['--candidate', 'a', '--baseline', 'b'],
      ['--baseline', 'a', 'b', 'c', 'd', '--candidate', 'e'], ['--baseline', 'a', '--candidate', 'b', '--output', 'c']]) {
      assert.throws(() => parseMonitorComparisonArguments(args), /Usage/u, args.join(' '));
    }
  });

  test('finds nothing in a second run of the same build, and says that it is one', () => {
    const comparison = compareMonitorBenchmarks(trio(), trio({ run: 1 })), text = formatMonitorComparison(comparison);
    assert.deepEqual([comparison.regressions, comparison.unjudged, comparison.sameBuild], [[], [], true]);
    assert.ok(comparison.rows.every(({ times }) => Object.values(times).every(({ p50, p95 }) => [p50, p95].every(({ verdict }) => verdict === 'within the floor' || verdict === 'not judged'))));
    assert.match(text, /Both sides are the same build/u);
    assert.match(text, /No time rose above the noise floor in any of the three engines/u);
  });

  test('compares both Windows engines without silently dropping any supplied browser', () => {
    const windows = (run: number) => MONITOR_BENCHMARK_BROWSERS.map(browser =>
      admit({ ...report(browser, { run }), computer: 'Private Processor 9, win32 10.0.26100' }));
    const before = windows(0), after = windows(1);
    const ordinary = compareMonitorBenchmarks(before.slice(0, 2), after.slice(0, 2).reverse());
    assert.deepEqual([...new Set(ordinary.rows.map(row => row.browser))], ['chromium', 'firefox']);
    const text = formatMonitorComparison(ordinary);
    assert.match(text, /either of the two engines/u);
    assert.doesNotMatch(text, /webkit|Private Processor/u);
    assert.throws(() => compareMonitorBenchmarks(before, after.slice(0, 2)), /no report of webkit/u);
    assert.throws(() => compareMonitorBenchmarks(before.slice(0, 1), after.slice(0, 2)), /no report of firefox/u);
    assert.throws(() => compareMonitorBenchmarks(before.slice(0, 2), trio({ run: 1 }).slice(0, 2)), /differ in computer/u);
    assert.ok(compareMonitorBenchmarks(before, after).rows.some(row => row.browser === 'webkit'));
  });

  test('flags a slower action in the one engine that has it, and never averages it away', () => {
    // The other two engines are much faster, so an average over all three would look like an improvement.
    const better: Edit = sample => sample.cold ? {} : { result: 10, settled: sample.saved === null ? 40 : 200, saved: sample.saved === null ? null : 160 };
    const comparison = compareMonitorBenchmarks(trio(), trio({ run: 1, build: 'b', edit: better }, { webkit: { run: 1, build: 'b', edit: slower(INBOX, () => 90) } }));
    assert.deepEqual(flagged(comparison), [
      ['webkit', INBOX, 'visible result p50'], ['webkit', INBOX, 'visible result p95'], ['webkit', INBOX, 'settled page p50'], ['webkit', INBOX, 'settled page p95'],
      ['webkit', INBOX, 'visible results over 100 ms'],
    ]);
    const chromium = comparison.rows.find(({ browser, action }) => browser === 'chromium' && action === INBOX)!;
    assert.deepEqual([chromium.times['visible result'].p50.verdict, chromium.times['visible result'].p95.verdict], ['lower', 'lower']);
    const text = formatMonitorComparison(comparison);
    assert.match(text, /Rose above the noise floor \(5\)/u);
    assert.match(text, /do not show a cause/u);
    assert.doesNotMatch(text, /speed-?up|improve|faster|average/iu);
  });

  test('keeps a slow save, a slow page and a slow link apart from the visible result', () => {
    const review = MONITOR_BENCHMARK_SAVED_ACTION;
    const save = compareMonitorBenchmarks(trio(), trio({ run: 1 }, { firefox: { run: 1, edit: ({ action, cold, saved, settled }) => action === review && !cold ? { saved: saved! + 300, settled: settled + 300 } : {} } }));
    assert.deepEqual(flagged(save), ['durable save p50', 'durable save p95', 'settled page p50', 'settled page p95'].map(what => ['firefox', review, what]));
    const link = compareMonitorBenchmarks(trio(), trio({ run: 1 }, { webkit: { run: 1, edit: ({ action, cold }) => action === INBOX && !cold ? { ready: 400 } : {} } }));
    assert.deepEqual(flagged(link), ['link ready p50', 'link ready p95'].map(what => ['webkit', INBOX, what]));
    // The first visit is shown, but one time cannot be judged.
    const cold = compareMonitorBenchmarks(trio(), trio({ run: 1 }, { chromium: { run: 1, edit: sample => sample.cold && sample.action === SELECT ? { result: 4_000, settled: 4_100 } : {} } }));
    assert.deepEqual(flagged(cold), []);
    assert.equal(cold.rows.find(({ browser, action }) => browser === 'chromium' && action === SELECT)!.cold.candidate, 4_000);
  });

  test('tells a slow tail from a slower action, and an uneven candidate does not hide itself', () => {
    const tail = compareMonitorBenchmarks(trio(), trio({ run: 1 }, { webkit: { run: 1, edit: slower(SELECT, visit => visit % 10 ? 0 : 500) } }));
    assert.deepEqual(flagged(tail), [['webkit', SELECT, 'visible result p95'], ['webkit', SELECT, 'settled page p95']]);
    assert.ok(tail.regressions.every(regression => regression.tail));
    assert.match(formatMonitorComparison(tail), /Only the slowest visits changed, so repeat both runs first/u);
    const uneven = compareMonitorBenchmarks(trio(), trio({ run: 1 }, { webkit: { run: 1, edit: slower(SELECT, visit => visit % 3 ? 500 : 0) } }));
    assert.ok(flagged(uneven).some(([, , what]) => what === 'visible result p50'));
  });

  test('keeps a result that no longer reaches the window apart from the visible times', () => {
    // The first draw outside the window is quicker. It must not look like a quicker result.
    const comparison = compareMonitorBenchmarks(trio(), trio({ run: 1 }, { firefox: { run: 1, edit: ({ action }) => action === SELECT ? { offScreen: true, result: 5 } : {} } }));
    assert.deepEqual(flagged(comparison), [['firefox', SELECT, 'results outside the window']]);
    assert.deepEqual(comparison.unjudged, [{ browser: 'firefox', action: SELECT }]);
    const row = comparison.rows.find(({ browser, action }) => browser === 'firefox' && action === SELECT)!;
    assert.deepEqual([row.offScreen.baseline, row.offScreen.candidate, row.times['visible result'].p50.candidate, row.times['off-screen first draw'].p50.candidate, row.misses.candidate], [0, 30, null, 5, 0]);
    assert.doesNotMatch(formatMonitorComparison(comparison), /No time rose/u);
    // The same place on both sides can be judged, by its own times.
    const outside: Edit = ({ action, result }, visit) => action === SELECT ? { offScreen: true, result, ...(visit ? {} : { offScreen: false }) } : {};
    const both = compareMonitorBenchmarks(trio({ edit: outside }), trio({ run: 1, edit: (sample, visit) => ({ ...outside(sample, visit), ...slower(SELECT, () => 80)(sample, visit) }) }));
    assert.deepEqual(both.unjudged, []);
    assert.equal(both.regressions.filter(({ what }) => what === 'off-screen first draw p50').length, 3);
    // They are over the target too, but no visible result is.
    for (const { action, misses } of both.rows) if (action === SELECT) assert.deepEqual([misses.candidate, misses.verdict], [0, 'within the floor']);
  });

  test('does not count a result that only crossed the target by a little as a new miss', () => {
    const near = (time: number): Edit => ({ action, cold }) => action === SELECT && !cold ? { result: time, settled: time + 40 } : {};
    const row = (candidate: number) => compareMonitorBenchmarks(trio({ edit: near(99) }), trio({ run: 1, edit: near(candidate) })).rows.find(({ action }) => action === SELECT)!.misses;
    assert.deepEqual([row(102).baseline, row(102).candidate, row(102).verdict], [0, 30, 'within the floor']);
    assert.equal(row(150).verdict, 'higher');
  });

  test('has a noise floor of two frames, a tenth of the baseline or its middle half', () => {
    assert.equal(Math.round(monitorNoiseFloor(Array(30).fill(80), 0.5)), 33);
    assert.equal(monitorNoiseFloor(Array(30).fill(2_000), 0.5), 200);
    assert.equal(monitorNoiseFloor([...Array(30).keys()].map(index => 100 + index * 10), 0.5), 150);
  });

  test('refuses reports that no complete run could have written', () => {
    assert.equal(admit(report('webkit')).samples.length, 31 * 10);
    const broken: readonly (readonly [label: string, change: (saved: Saved) => unknown, message: RegExp])[] = [
      ['nothing', () => null, /not a report/u],
      ['a list', () => [], /not a report/u],
      ['an incomplete run', saved => ({ ...saved, complete: false, completedVisits: 11, stopped: INBOX }), /complete run .*11 of 31 visits/u],
      ['a run with page errors', saved => ({ ...saved, pageErrors: 1 }), /complete run/u],
      ['a missing control', saved => ({ ...saved, missing: [SELECT] }), /complete run/u],
      ['a run that only claims to be complete', saved => ({ ...saved, samples: saved.samples.slice(0, -10) }), /every action of every visit/u],
      ['one lost time', saved => ({ ...saved, samples: saved.samples.filter((_, index) => index !== 40) }), /every action of every visit/u],
      ['one time given twice', saved => ({ ...saved, samples: saved.samples.map((sample, index) => index === 40 ? saved.samples[41]! : sample) }), /every action of every visit/u],
      ['one time too many', saved => ({ ...saved, samples: [...saved.samples, saved.samples[41]!] }), /every action of every visit/u],
      ['an action left out of every visit', saved => ({ ...saved, samples: saved.samples.filter(({ action }) => action !== INBOX), summary: saved.summary.filter(({ action }) => action !== INBOX) }), /every action of every visit/u],
      ['a counted visit called cold', saved => { saved.samples[12]!.cold = true; return saved; }, /every action of every visit/u],
      ['a negative time', saved => { saved.samples[12]!.result = -1; return saved; }, /no clock/u],
      ['a time as text', saved => { saved.samples[12]!.result = '60'; return saved; }, /no clock/u],
      ['a time that is not a number', saved => { saved.samples[12]!.longestGap = null; return saved; }, /no clock/u],
      ['a time without an end', saved => { saved.samples[12]!.settled = Infinity; return saved; }, /no clock/u],
      ['a time longer than the limit', saved => { saved.samples[12]!.settled = 60_001; return saved; }, /no clock/u],
      ['a page that settled before its result', saved => { saved.samples[12]!.settled = 1; return saved; }, /impossible order/u],
      ['a save of the wrong action', saved => { saved.samples[12]!.saved = 1; return saved; }, /wrong action/u],
      ['no save', saved => { saved.samples.find(({ action }) => action === MONITOR_BENCHMARK_SAVED_ACTION)!.saved = null; return saved; }, /wrong action/u],
      ['no waiting time of a link', saved => { saved.samples.find(({ action }) => action === INBOX)!.ready = null; return saved; }, /wrong action/u],
      ['a sample with another field', saved => { saved.samples[12]!.note = 'x'; return saved; }, /unknown form/u],
      ['a better total', saved => { (saved.summary[1]!.result as Record<string, unknown>).p95 = 1; return saved; }, /do not follow/u],
      ['another target', saved => ({ ...saved, targetMs: 500 }), /do not follow/u],
      ['another field', saved => ({ ...saved, note: 'x' }), /do not follow/u],
      ['a height as text', saved => ({ ...saved, height: '1200' }), /do not follow/u],
      ['an unknown engine', saved => ({ ...saved, browser: 'safari' }), /settings/u],
      ['too many visits', saved => ({ ...saved, requestedSamples: 201 }), /settings/u],
      ['no version', ({ version: _version, ...saved }) => saved, /engine/u],
      ['a short build', saved => ({ ...saved, build: 'aaaa' }), /engine, build/u],
      ['a clock that cannot be read', saved => ({ ...saved, started: '2026-13-01T00:00:00.000Z' }), /start/u],
      ['a start in the future', saved => ({ ...saved, started: '2027-01-01T00:00:00.000Z' }), /invalid start/u],
      ['a start without its zone', saved => ({ ...saved, started: '2026-07-01T00:00:00' }), /start/u],
      ['a later method', saved => ({ ...saved, method: 3 }), /unknown measurement method/u],
      ['times of the later method under the earlier one', ({ method: _method, ...saved }) => saved, /unknown form/u],
    ];
    for (const [label, change, message] of broken) {
      assert.throws(() => admit(change(report('webkit'))), (error: unknown) => {
        assert.ok(error instanceof TypeError, label);
        assert.match(error.message, message, label);
        assert.ok(!error.message.includes(COMPUTER) && !error.message.includes(FOLDER), label);
        return true;
      }, label);
    }
  });

  test('refuses counts and versions that the benchmark never writes, whatever the other reports say', () => {
    const large: readonly (readonly [name: 'domains' | 'checks', values: readonly unknown[]])[] = [
      ['domains', [-9, 0, 60, 1_999, 2_000.5, 9_999_999, '2000', 'any words', [2_000], null, undefined]],
      ['checks', [-1, 0, 4, 12, 13.5, 9_999_999, '13', 'any words', [13], null, undefined]],
    ];
    for (const [name, values] of large) for (const value of values) {
      assert.throws(() => admit({ ...report('webkit'), [name]: value }), { name: 'TypeError', message: 'The report does not hold the domains and checks of its list size.' }, `${name} ${String(value)}`);
    }
    const small = report('webkit', { args: ['--size', 'small'] });
    assert.equal(admit(small).options.size, 'small');
    assert.throws(() => admit({ ...small, ...listsOf('large') }), /domains and checks of its list size/u);

    for (const version of ['161.0.8219.4', '162.0.1', '27.2']) assert.equal(admit({ ...report('webkit'), version }).version, version);
    for (const version of ['6....', '26', '26.', '.4', '26..4', '1.2.3.4.5', '026.4', '26.04', '123456.1', '26.4 ', '26.4\n', '26.4b', 'any words', '', 26.4, null]) {
      assert.throws(() => admit({ ...report('webkit'), version }), { name: 'TypeError', message: 'The report does not name its engine, build and Node.js version.' }, String(version));
    }
    for (const node of ['24.24.0', 'v24.24', 'v24.24.0.1', 'v24..0', 'v024.1.0', 'v9999999.1.0', 'any words']) {
      assert.throws(() => admit({ ...report('webkit'), node }), /engine, build and Node\.js version/u, node);
    }
  });

  test('accepts the reports of the earlier method, but only with each other', () => {
    const old = (run: number) => MONITOR_BENCHMARK_BROWSERS.map(browser => admit(earlier(report(browser, { run }))));
    const comparison = compareMonitorBenchmarks(old(0), old(1));
    assert.deepEqual([comparison.regressions, comparison.unjudged], [[], []]);
    assert.ok(comparison.rows.every(({ times }) => times['link ready'].p50.baseline === null));
    assert.throws(() => compareMonitorBenchmarks(old(0), trio({ run: 1 })), /cannot be compared: the reports differ in measurement method\.$/u);
  });

  test('refuses sides that are not three runs under the same conditions', () => {
    const [chromium, firefox, webkit] = trio({ run: 1 }) as [MonitorBenchmarkSavedReport, MonitorBenchmarkSavedReport, MonitorBenchmarkSavedReport];
    const other = (browser: Browser, change: Partial<Saved>, args: readonly string[] = []) => admit({ ...report(browser, { run: 1, args }), ...change });
    const cases: readonly (readonly [candidate: readonly MonitorBenchmarkSavedReport[], message: RegExp])[] = [
      [[chromium, firefox], /the candidate has no report of webkit/u],
      [[chromium, firefox, firefox], /has 2 reports of firefox; the candidate has no report of webkit/u],
      [[chromium, firefox, trio()[2]!], /one webkit run was given twice/u],
      [[chromium, firefox, admit({ ...report('webkit'), started: '2026-07-09T00:00:00.000Z' })], /one webkit run was given twice/u],
      [[chromium, firefox, admit({ ...report('webkit', { run: 2 }), started: report('webkit').started })], /one webkit run was given twice/u],
      [[chromium, firefox, other('webkit', { build: 'c'.repeat(64) })], /candidate reports are of different builds/u],
      [[chromium, firefox, other('webkit', { version: '26.5' })], /different webkit versions/u],
      [[chromium, firefox, other('webkit', { computer: 'Another one' })], /differ in computer\.$/u],
      [[chromium, firefox, other('webkit', { node: 'v24.1.0' })], /differ in Node\.js version\.$/u],
      [[chromium, firefox, other('webkit', {}, ['--storage', 'plain'])], /differ in storage\.$/u],
      [[chromium, firefox, other('webkit', {}, ['--size', 'small', '--samples', '30'])], /differ in list size\.$/u],
      [[chromium, firefox, other('webkit', {}, ['--height', '900'])], /differ in window height\.$/u],
      [[chromium, firefox, other('webkit', {}, ['--samples', '29'])], /differ in counted visits\.$/u],
    ];
    assert.doesNotThrow(() => compareMonitorBenchmarks(trio(), [webkit, chromium, firefox]), 'the order of the files does not matter');
    for (const [candidate, message] of cases) assert.throws(() => compareMonitorBenchmarks(trio(), candidate), { name: 'TypeError', message }, String(message));
    assert.throws(() => compareMonitorBenchmarks(trio({ args: ['--samples', '19'] }), trio({ run: 1, args: ['--samples', '19'] })), /at least 20 counted visits/u);
  });

  describe('the command', () => {
    function command(t: TestContext) {
      const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'monitor-comparison-')));
      t.after(() => rmSync(folder, { recursive: true, force: true }));
      const save = (name: string, contents: string) => { const file = path.join(folder, name); writeFileSync(file, contents); return file; };
      const side = (name: string, options: Parameters<typeof report>[1], webkit = options) =>
        MONITOR_BENCHMARK_BROWSERS.map(browser => save(`${name}-${browser}.json`, JSON.stringify(report(browser, browser === 'webkit' ? webkit : options))));
      const run = (baseline: readonly string[], candidate: readonly string[]) => {
        let text = '', errors = '';
        const write = process.stdout.write.bind(process.stdout) as (chunk: unknown, ...rest: unknown[]) => boolean;
        // The test runner sends its own messages the same way.
        const output = t.mock.method(process.stdout, 'write', (chunk: unknown, ...rest: unknown[]) => {
          if (typeof chunk !== 'string' || !chunk.startsWith('Baseline build ')) return write(chunk, ...rest);
          text += chunk;
          return true;
        });
        const diagnostic = t.mock.method(process.stderr, 'write', (chunk: string) => { errors += chunk; return true; });
        try {
          const status = main(['--baseline', ...baseline, '--candidate', ...candidate]);
          for (const secret of [folder, FOLDER, COMPUTER, 'Private Processor']) assert.ok(!(text + errors).includes(secret), 'no path and no computer is printed');
          return { status, text, errors };
        } finally { output.mock.restore(); diagnostic.mock.restore(); }
      };
      return { folder, save, side, run };
    }

    test('ends with 0 without a regression, 1 with one and 2 without a comparison', t => {
      const { side, run } = command(t), baseline = side('baseline', {});
      const same = run(baseline, side('same', { run: 1, build: 'b' }));
      assert.deepEqual([same.status, same.errors], [0, '']);
      const worse = run(baseline, side('worse', { run: 1, build: 'b' }, { run: 1, build: 'b', edit: slower(INBOX, () => 90) }));
      assert.deepEqual([worse.status, worse.errors], [1, '']);
      assert.match(worse.text, /webkit: Open the review inbox, visible result p50, \d+ to \d+, floor 33/u);
      const without = run(baseline, side('without', { run: 1 }).slice(0, 2));
      assert.deepEqual([without.status, without.text], [2, '']);
      assert.match(without.errors, /no report of webkit/u);
    });

    test('prints nothing of a field that all six reports made up alike', t => {
      const { save, run } = command(t);
      for (const [index, made] of [{ domains: 'made up' }, { checks: 'made up' }, { version: '6....' }, { node: 'made up' }].entries()) {
        const side = (name: string, from: number) => MONITOR_BENCHMARK_BROWSERS.map(browser =>
          save(`${name}-${index}-${browser}.json`, JSON.stringify({ ...report(browser, { run: from }), ...made })));
        const { status, text, errors } = run(side('baseline', 0), side('candidate', 1));
        assert.deepEqual([status, text], [2, '']);
        assert.match(errors, /^Baseline report 1 does not /u);
        assert.ok(!errors.includes('made up') && !errors.includes('6....'));
      }
    });

    test('names a file that it cannot use only by its side and number', t => {
      const { folder, save, side, run } = command(t), baseline = side('baseline', {}), [chromium, firefox, webkit] = side('candidate', { run: 1 }) as [string, string, string];
      const link = path.join(folder, 'link.json');
      symlinkSync(webkit, link);
      for (const unusable of [path.join(folder, 'missing.json'), folder, link, save('empty.json', ''), save('text.json', 'private words'), save('huge.json', ' '.repeat(2 * 1024 * 1024 + 1))]) {
        const { status, text, errors } = run(baseline, [chromium, firefox, unusable]);
        assert.deepEqual([status, text, errors], [2, '', 'Candidate report 3 could not be read as a regular JSON file of at most 2 MiB.\n']);
      }
    });
  });
});
