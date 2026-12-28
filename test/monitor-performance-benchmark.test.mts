import '../tools/browser-server-egress-guard.mts';
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';

import type { Page } from '@playwright/test';

import { watchlistActiveDomains } from '../packages/workspace/watchlist-history.mts';
import {
  MAX_MONITOR_BENCHMARK_SAMPLES,
  MONITOR_BENCHMARK_SIZES,
  contentBefore,
  createMonitorBenchmarkReport,
  formatMonitorBenchmark,
  installMeasurement,
  main,
  maximumMonitorBenchmarkSamples,
  measure,
  monitorBenchmarkReport,
  monitorBenchmarkWatchlists,
  nearestRank,
  parseMonitorBenchmarkArguments,
  recordMonitorBenchmark,
  summarizeMonitorBenchmark,
  type MonitorBenchmarkSample,
  type MonitorBenchmarkSession,
} from '../tools/monitor-performance-benchmark.mts';

// The measured times are not tested. These tests cover what turns them into a report, and the lists that they describe.

const parse = (...args: string[]) => parseMonitorBenchmarkArguments(args);
const sample = (action: string, result: number, others: Partial<MonitorBenchmarkSample> = {}): MonitorBenchmarkSample =>
  ({ action, cold: false, acknowledged: null, result, offScreen: false, saved: null, settled: result, longestGap: 0, ...others });

/** A page without a browser. The real measurement runs over places that have only text, and `input` is what a browser sends for a click. */
function syntheticPage(places: Record<string, string>) {
  const listeners = new Map<string, (event: { isTrusted: boolean; timeStamp: number }) => void>();
  const find = (selector: string) => places[selector] === undefined ? []
    : [{ textContent: places[selector], getBoundingClientRect: () => ({ width: 10, height: 10, top: 0, bottom: 10 }) }];
  const context = vm.createContext({
    Error, MessageChannel, performance, setTimeout, innerHeight: 100, requestAnimationFrame: (frame: () => void) => setTimeout(frame, 1),
    addEventListener: (type: string, listener: (event: { isTrusted: boolean; timeStamp: number }) => void) => { listeners.set(type, listener); },
    document: { querySelectorAll: find, getElementsByTagName: () => [] },
  });
  const inPage = (work: unknown) => vm.runInContext(`(${String(work)})`, context) as (value: unknown) => unknown;
  inPage(installMeasurement)(undefined);
  const page = {
    evaluate: async (work: unknown, value: unknown) => inPage(work)(value),
    locator: (selector: string) => ({ evaluate: async (work: unknown) => inPage(work)(find(selector)[0]) }),
  } as unknown as Pick<Page, 'evaluate' | 'locator'>;
  return { page, places, input: (isTrusted = true) => { listeners.get('click')!({ isTrusted, timeStamp: performance.now() }); } };
}
const never = () => new Promise<void>(() => undefined);
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const ROW = '.row';

describe('Monitor benchmark', () => {
  test('needs one browser, and has large encrypted lists as its default', () => {
    assert.deepEqual(parse('--browser', 'webkit'), { browser: 'webkit', size: 'large', storage: 'encrypted', samples: MONITOR_BENCHMARK_SIZES.large.samples, height: 1200, port: 4173, output: null });
    assert.ok(MONITOR_BENCHMARK_SIZES.large.samples >= 30, 'a 95th percentile of fewer samples is close to the slowest one');
    const output = path.resolve('report.json');
    assert.deepEqual(parse('--browser', 'firefox', '--size', 'small', '--storage', 'plain', '--samples', '7', '--height', '815', '--port', '4200', '--output', output),
      { browser: 'firefox', size: 'small', storage: 'plain', samples: 7, height: 815, port: 4200, output });
    for (const args of [[], ['--browser'], ['--browser', 'safari'], ['--browser', 'chromium', '--browser', 'webkit'], ['--browser', 'chromium', '--size', 'huge'],
      ['--browser', 'chromium', '--storage', 'hosted'], ['--browser', 'chromium', '--unknown', '1'], ['--browser', 'chromium', '--port', '80'], ['--browser', 'chromium', '--height', '100'],
      ...['0', '1.5', 'many', String(MAX_MONITOR_BENCHMARK_SAMPLES + 1)].map(samples => ['--browser', 'chromium', '--samples', samples])]) {
      assert.throws(() => parse(...args), /Usage/u, args.join(' '));
    }
  });

  test('accepts only as many visits as every list has changes for', () => {
    for (const size of ['small', 'large'] as const) {
      const most = maximumMonitorBenchmarkSamples(size), { domains, samples } = MONITOR_BENCHMARK_SIZES[size];
      assert.ok(samples <= most, `the ${size} default is one of the accepted counts`);
      assert.equal(parse('--browser', 'webkit', '--size', size, '--samples', String(most)).samples, most);
      assert.throws(() => parse('--browser', 'webkit', '--size', size, '--samples', String(most + 1)), /Usage/u);
      // One visit before the counted ones, and one reviewed domain for each. The last one still turns to a second page of two.
      assert.ok(domains - most >= 25 + 2);
    }
  });

  test('writes its report only to a new file that is really outside the repository', t => {
    const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'monitor-benchmark-'))), root = path.join(folder, 'repository');
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const inside = path.join(root, 'nested'), outside = path.join(folder, '..reports');
    for (const made of [inside, outside, path.join(root, '..prefix')]) mkdirSync(made, { recursive: true });
    symlinkSync(inside, path.join(outside, 'link-in'));
    symlinkSync(outside, path.join(root, 'link-out'));
    for (const file of [path.join(root, 'report.json'), path.join(inside, 'report.json'), path.join(root, '..prefix', 'report.json'), path.join(root, '..report.json'),
      path.join(outside, 'link-in', 'report.json')]) {
      assert.throws(() => createMonitorBenchmarkReport(file, root), /outside the repository/u, file);
      assert.equal(existsSync(file), false);
    }
    assert.throws(() => createMonitorBenchmarkReport(path.join(folder, 'missing', 'report.json'), root), /does not exist/u);

    const kept = path.join(outside, 'kept.json'), target = path.join(inside, 'target.json'), dangling = path.join(outside, 'dangling.json');
    writeFileSync(kept, 'earlier report');
    writeFileSync(target, 'a file of the repository');
    symlinkSync(target, path.join(outside, 'link.json'));
    symlinkSync(path.join(inside, 'not-there.json'), dangling);
    for (const file of [kept, path.join(outside, 'link.json'), dangling]) assert.throws(() => createMonitorBenchmarkReport(file, root), /exists already/u, file);
    assert.deepEqual([readFileSync(kept, 'utf8'), readFileSync(target, 'utf8'), readdirSync(inside)], ['earlier report', 'a file of the repository', ['target.json']]);

    for (const file of [path.join(outside, 'report.json'), path.join(root, 'link-out', 'second.json')]) {
      const report = createMonitorBenchmarkReport(file, root);
      writeFileSync(report, 'times');
      closeSync(report);
      assert.equal(readFileSync(file, 'utf8'), 'times');
      assert.throws(() => createMonitorBenchmarkReport(file, root), /exists already/u);
    }
  });

  test('refuses unusable arguments before it starts anything', async t => {
    const written: string[] = [];
    t.mock.method(process.stderr, 'write', (text: string) => { written.push(text); return true; });
    assert.equal(await main(['--browser', 'none']), 2);
    assert.match(written.join(''), /Usage/u);
  });

  test('reports measured times, with the first visit and the start of the work apart from the results', () => {
    assert.equal(nearestRank([5, 1, 4, 2, 3], 0.5), 3);
    assert.equal(nearestRank([...Array(30).keys()], 0.95), 28);
    assert.equal(nearestRank([7], 0.95), 7);
    assert.throws(() => nearestRank([], 0.5), TypeError);

    const warm = [80, 120, 90, 100].map(result => sample('Review', result, { acknowledged: 10, saved: result + 50, settled: result + 60, longestGap: 30 }));
    const [review, open] = summarizeMonitorBenchmark([sample('Review', 900, { cold: true, acknowledged: 700, saved: 950, longestGap: 800 }), sample('Open', 40, { cold: true, offScreen: true }), ...warm]);
    assert.deepEqual(review, {
      action: 'Review', samples: 4, acknowledged: { p50: 10, p95: 10, max: 10 }, result: { p50: 90, p95: 120, max: 120 }, overTarget: 1, offScreen: 0,
      saved: { p50: 140, p95: 170, max: 170 }, settled: { p50: 150, p95: 180, max: 180 }, gap: { p50: 30, p95: 30, max: 30 }, cold: 900,
    });
    // One cold time says nothing about a warm one, so only its own column has a value.
    assert.deepEqual(open, { action: 'Open', samples: 0, acknowledged: null, result: null, overTarget: null, offScreen: null, saved: null, settled: null, gap: null, cold: 40 });
    const lines = formatMonitorBenchmark([review!, open!]).split('\n');
    assert.equal(lines.length, 3);
    assert.equal(new Set(lines.map(line => line.length)).size, 1);
    assert.deepEqual(lines[1]!.trim().split(/\s{2,}/u), ['Review', '4', '10', '90', '120', '120', '1', '0', '900', '140', '170', '170', '150', '180', '30', '30', '30']);
    assert.deepEqual(lines[2]!.trim().split(/\s{2,}/u), ['Open', '0', '-', '-', '-', '-', '-', '-', '40', ...Array(8).fill('-')]);
  });

  test('says in the report and its text when a run did not measure everything that was asked for', () => {
    const options = parse('--browser', 'chromium', '--size', 'small', '--samples', '2');
    const environment = { version: '1', domains: 60, checks: 2, started: '2026-07-01T00:00:00.000Z', build: 'a'.repeat(64), computer: 'fixture', load: { before: '1', after: '1' } };
    type Saved = Pick<ReturnType<typeof monitorBenchmarkReport>['contents'], 'complete' | 'requestedSamples' | 'requestedVisits' | 'completedVisits' | 'missingSamples' | 'pageErrors' | 'summary' | 'samples'>;
    type Report = Readonly<{ text: string; saved: Saved }>;
    const report = (samples: MonitorBenchmarkSample[], completedVisits: number, missing: string[] = [], pageErrors = 0, requested = options): Report => {
      const { contents, text } = monitorBenchmarkReport(requested, { samples, completedVisits, missing, pageErrors, stopped: null }, environment);
      return { text, saved: JSON.parse(JSON.stringify(contents)) as Saved };
    };
    const visit = (cold: boolean, ...actions: string[]) => actions.map(action => sample(action, cold ? 240 : 40, { cold }));
    const whole = [...visit(true, 'Open', 'Review'), ...visit(false, 'Open', 'Review'), ...visit(false, 'Open', 'Review')];

    const clean = report(whole, 3);
    assert.deepEqual([clean.saved.complete, clean.saved.requestedSamples, clean.saved.requestedVisits, clean.saved.completedVisits, clean.saved.missingSamples], [true, 2, 3, 3, []]);
    assert.deepEqual(clean.saved.samples, whole, 'the requested count does not replace the measured times');
    assert.doesNotMatch(clean.text, /incomplete|missing/iu);

    const incomplete: readonly (readonly [label: string, partial: Report, lacking: Readonly<Record<string, number>>])[] = [
      ['an action that only the first visit reached', report([...visit(true, 'Open', 'Review'), ...visit(false, 'Open'), ...visit(false, 'Open')], 3), { Review: 2 }],
      ['an action that this build cannot measure', report([...visit(true, 'Open'), ...visit(false, 'Open'), ...visit(false, 'Open')], 3, ['Review']), { Review: 2 }],
      ['a run that stopped inside its second visit', report(whole.slice(0, 3), 1), { Open: 1, Review: 2 }],
      ['a run that stopped after a whole visit', report(whole.slice(0, 4), 2), { Open: 1, Review: 1 }],
      ['a run that measured nothing', report([], 0), {}],
    ];
    for (const [label, partial, lacking] of incomplete) {
      assert.equal(partial.saved.complete, false, label);
      assert.deepEqual(Object.fromEntries(partial.saved.missingSamples.map(({ action, count }) => [action, count])), lacking, label);
      assert.match(partial.text, /incomplete/iu, label);
      assert.ok(partial.text.includes(`${partial.saved.completedVisits} of 3`), label);
      for (const action of Object.keys(lacking)) assert.ok(partial.text.split('\n').some(line => /missing/iu.test(line) && line.includes(action)), label);
    }

    // Every visit can finish on a page that reports an error. Its times are kept, but the run is not a complete one.
    const once = { ...options, samples: 1 }, opened = [...visit(true, 'Open'), ...visit(false, 'Open')];
    const working = report(opened, 2, [], 0, once), faulty = report(opened, 2, [], 3, once);
    assert.deepEqual([working.saved.complete, working.saved.pageErrors], [true, 0]);
    assert.deepEqual(faulty.saved, { ...working.saved, complete: false, pageErrors: 3 }, 'only the outcome differs');
    assert.deepEqual([faulty.saved.summary[0]?.result?.max, faulty.saved.summary[0]?.cold, faulty.saved.missingSamples], [40, 240, []]);
    assert.match(faulty.text, /incomplete: 2 of 2 visits.*errors \(3\)/iu);
  });

  test('reads a row in the same way before and after the input that changes it', async () => {
    // A row ends with the space before its closed menu, on both pages.
    const { page, places, input } = syntheticPage({ [ROW]: ' d0.example  ' }), before = await contentBefore(page, ROW);
    assert.equal(before, 'd0.example');
    const [action, measured] = await measure(page, 'Next page', { result: { selector: ROW, not: before } }, async () => {
      input();
      await delay(20);
      places[ROW] = ' d8.example  ';
    });
    assert.equal(action, 'Next page');
    assert.ok(measured.result >= 15, 'the row that was there at the input is not its result');
    assert.deepEqual([measured.offScreen, measured.acknowledged, measured.saved], [false, null, null]);
  });

  test('refuses a result that was there before the input, and an input that no one made', async () => {
    const early = syntheticPage({ [ROW]: 'd0.example ' }), before = await contentBefore(early.page, ROW);
    early.places[ROW] = 'd8.example ';
    // The page refuses it while the action is still at work, and the action never ends.
    await assert.rejects(measure(early.page, 'Next page', { result: { selector: ROW, not: before } }, () => { early.input(); return never(); }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /^Next page: .*before the input/u);
      assert.doesNotMatch(error.message, /d8\.example/u);
      return true;
    });
    const scripted = syntheticPage({});
    await assert.rejects(measure(scripted.page, 'Open', { result: { selector: ROW } }, async () => scripted.input(false)), /not a real one/u);
  });

  test('ends a measurement at the first failure and follows the other side to its own end', async t => {
    const closed = deferred<never>(), failing = { evaluate: () => closed.promise } as unknown as Pick<Page, 'evaluate'>;
    // The page still waits for the input when the action fails. It fails too, once it is closed.
    await assert.rejects(measure(failing, 'Open', { result: { selector: ROW } }, async () => { throw new Error('Timeout exceeded.\n<li>private row</li>'); }),
      { message: 'Open: Timeout exceeded.' });
    closed.reject(new Error('The page was closed.'));
    const refused = { evaluate: async () => { throw new Error('Refused.'); } } as unknown as Pick<Page, 'evaluate'>, acting = deferred<void>();
    await assert.rejects(measure(refused, 'Open', { result: { selector: ROW } }, () => acting.promise), /Open: Refused/u);
    acting.reject(new Error('The page was closed.'));
    // A failure that no one follows fails this test here.
    await delay(5);

    // The input went well, but its result never comes.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const waiting = measure({ evaluate: never } as unknown as Pick<Page, 'evaluate'>, 'Open', { result: { selector: ROW } }, async () => undefined);
    t.mock.timers.tick(60_000);
    await assert.rejects(waiting, /^Error: Open: .*in time/u);
  });

  describe('a whole run', () => {
    const options = parse('--browser', 'chromium', '--size', 'small', '--samples', '1');
    type Visits = Awaited<ReturnType<Parameters<typeof recordMonitorBenchmark>[3]>>;
    const measured = { acknowledged: null, result: 40, offScreen: false, saved: null, settled: 40, longestGap: 0 };
    const good: Visits = async function* () { yield ['Open', measured]; yield ['Review', measured]; };

    /** Run it with a real report file, and return everything that a reader could see. */
    async function record(t: TestContext, open: (session: MonitorBenchmarkSession) => Promise<Visits>, cancelled = new AbortController().signal) {
      const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'monitor-benchmark-'))), file = path.join(folder, 'report.json');
      t.after(() => rmSync(folder, { recursive: true, force: true }));
      let text = '', diagnostic = '';
      const write = process.stdout.write.bind(process.stdout) as (chunk: unknown, ...rest: unknown[]) => boolean;
      // The test runner sends its own messages the same way.
      const output = t.mock.method(process.stdout, 'write', (chunk: unknown, ...rest: unknown[]) => {
        if (typeof chunk !== 'string' || !chunk.startsWith('chromium ')) return write(chunk, ...rest);
        text += chunk;
        return true;
      });
      const errors = t.mock.method(process.stderr, 'write', (chunk: string) => { diagnostic += chunk; return true; });
      try {
        const status = await recordMonitorBenchmark(options, 'a'.repeat(64), createMonitorBenchmarkReport(file), open, cancelled);
        const written = readFileSync(file, 'utf8');
        return { status, text, diagnostic, written, saved: JSON.parse(written) as Pick<ReturnType<typeof monitorBenchmarkReport>['contents'], 'complete' | 'completedVisits' | 'requestedVisits' | 'pageErrors' | 'stopped' | 'samples' | 'version'> };
      } finally { output.mock.restore(); errors.mock.restore(); }
    }

    test('succeeds only when every visit was measured without a page error', async t => {
      const closed: string[] = [];
      const clean = await record(t, async session => {
        session.version = '1.2';
        session.closers.push(() => { closed.push('server'); }, () => { closed.push('browser'); });
        return good;
      });
      assert.deepEqual([clean.status, clean.saved.complete, clean.saved.completedVisits, clean.saved.stopped, clean.saved.version, clean.diagnostic], [0, true, 2, null, '1.2', '']);
      assert.deepEqual(clean.saved.samples.map(({ action, cold }) => [action, cold]), [['Open', true], ['Review', true], ['Open', false], ['Review', false]]);
      assert.deepEqual(closed, ['browser', 'server']);
      assert.doesNotMatch(clean.text, /incomplete|ended early/iu);

      const faulty = await record(t, async session => { session.pageErrors = 1; return good; });
      const without = await record(t, async () => async function* () { yield ['Open', measured]; yield ['Review', null]; });
      for (const run of [faulty, without]) assert.deepEqual([run.status, run.saved.complete, run.saved.completedVisits, run.saved.stopped], [1, false, 2, null]);
    });

    test('reports the times until a failure, and closes everything', async t => {
      const closed: string[] = [], privateRowText = 'private-row.example';
      const failed = await record(t, async session => {
        session.closers.push(() => { closed.push('server'); }, () => { closed.push('browser'); throw new Error('The browser was gone.'); });
        return async function* (cycle) {
          yield ['Open', measured];
          if (cycle === 0) { yield ['Review', measured]; return; }
          const { page, input } = syntheticPage({ [ROW]: privateRowText });
          yield await measure(page, 'Review', { result: { selector: ROW, not: 'd0.example' } }, () => { input(); return never(); });
        };
      });
      assert.deepEqual([failed.status, failed.saved.complete, failed.saved.completedVisits, failed.saved.requestedVisits, failed.saved.stopped], [2, false, 1, 2, 'Review']);
      assert.deepEqual(failed.saved.samples.map(({ action, cold }) => [action, cold]), [['Open', true], ['Review', true], ['Open', false]]);
      assert.deepEqual(closed, ['browser', 'server']);
      assert.match(failed.text, /incomplete: 1 of 2 visits/iu);
      assert.match(failed.text, /ended early: Review/iu);
      assert.match(failed.diagnostic, /^Review: .*before the input/u);
      assert.doesNotMatch(failed.written + failed.text, /before the input/u, 'the report names the place, not the error');
      assert.ok(!(failed.written + failed.text + failed.diagnostic).includes(privateRowText));

      const unopened = await record(t, async session => { session.closers.push(() => { closed.push('late server'); }); throw new Error('The local server did not start.'); });
      assert.deepEqual([unopened.status, unopened.saved.complete, unopened.saved.completedVisits, unopened.saved.stopped, unopened.saved.samples, closed.at(-1)], [2, false, 0, 'Preparation', [], 'late server']);
    });

    test('ends a cancelled run although its action and its browser never finish', async t => {
      const cancelled = new AbortController(), reached = deferred<void>(), closing = deferred<void>();
      let server = 'open', ended = false;
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const run = record(t, async session => {
        session.closers.push(() => { server = 'closed'; }, () => { closing.resolve(); return never(); });
        return async function* () { yield ['Open', measured]; reached.resolve(); await never(); };
      }, cancelled.signal).finally(() => { ended = true; });
      await reached.promise;
      cancelled.abort();
      await closing.promise;
      assert.deepEqual([server, ended], ['open', false], 'the browser gets some time to close');
      t.mock.timers.tick(60_000);
      const { status, saved, text } = await run;
      assert.deepEqual([status, saved.complete, saved.completedVisits, saved.stopped, saved.samples.length, server], [2, false, 0, 'Cancelled', 1, 'closed']);
      assert.match(text, /incomplete: 0 of 2 visits/iu);
    });
  });

  test('describes lists in which every domain changes at every check', () => {
    const { domains, checks } = MONITOR_BENCHMARK_SIZES.small;
    const [entry, ...others] = Object.values(monitorBenchmarkWatchlists(domains, checks));
    assert.equal(others.length, 0);
    assert.equal(watchlistActiveDomains(entry!).length, domains);
    assert.equal(entry!.history.length, checks);
    assert.deepEqual(entry!.history.map(({ changes }) => changes.length).sort((left, right) => left - right), [0, ...Array(checks - 1).fill(domains * 3)]);
    // The next page of a check is recognised by the domain of its first row. A page has 25 rows.
    const latest = entry!.history.at(-1)!.changes;
    assert.notEqual(latest[0]!.domain, latest[25]!.domain);
  });
});
