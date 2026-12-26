import '../tools/browser-server-egress-guard.mts';
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { watchlistActiveDomains } from '../packages/workspace/watchlist-history.mts';
import {
  MAX_MONITOR_BENCHMARK_SAMPLES,
  MONITOR_BENCHMARK_SIZES,
  createMonitorBenchmarkReport,
  formatMonitorBenchmark,
  main,
  maximumMonitorBenchmarkSamples,
  monitorBenchmarkWatchlists,
  nearestRank,
  parseMonitorBenchmarkArguments,
  summarizeMonitorBenchmark,
  type MonitorBenchmarkSample,
} from '../tools/monitor-performance-benchmark.mts';

// The measured times are not tested. These tests cover what turns them into a report, and the lists that they describe.

const parse = (...args: string[]) => parseMonitorBenchmarkArguments(args);
const sample = (action: string, result: number, others: Partial<MonitorBenchmarkSample> = {}): MonitorBenchmarkSample =>
  ({ action, cold: false, acknowledged: null, content: null, result, offScreen: false, saved: null, settled: result, longestGap: 0, ...others });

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
    const [review, open] = summarizeMonitorBenchmark([sample('Review', 900, { cold: true, acknowledged: 700, saved: 950, longestGap: 800 }), sample('Open', 40, { cold: true, content: 20, offScreen: true }), ...warm]);
    assert.deepEqual(review, {
      action: 'Review', samples: 4, acknowledged: { p50: 10, p95: 10, max: 10 }, content: null, result: { p50: 90, p95: 120, max: 120 }, overTarget: 1, offScreen: 0,
      saved: { p50: 140, p95: 170, max: 170 }, settled: { p50: 150, p95: 180, max: 180 }, gap: { p50: 30, p95: 30, max: 30 }, cold: 900,
    });
    assert.deepEqual([open!.samples, open!.content!.p50, open!.result.p50, open!.offScreen, open!.saved, open!.acknowledged, open!.cold], [1, 20, 40, 1, null, null, 40]);
    const lines = formatMonitorBenchmark([review!, open!]).split('\n');
    assert.equal(lines.length, 3);
    assert.equal(new Set(lines.map(line => line.length)).size, 1);
    assert.deepEqual(lines[1]!.trim().split(/\s{2,}/u), ['Review', '4', '10', '-', '-', '90', '120', '120', '1', '0', '900', '140', '170', '170', '150', '180', '30', '30', '30']);
    assert.deepEqual(lines[2]!.trim().split(/\s{2,}/u), ['Open', '1', '-', '20', '20', '40', '40', '40', '0', '1', '40', '-', '-', '-', '40', '40', '0', '0', '0']);
  });

  test('describes lists in which every domain changes at every check', () => {
    const { domains, checks } = MONITOR_BENCHMARK_SIZES.small;
    const [entry, ...others] = Object.values(monitorBenchmarkWatchlists(domains, checks));
    assert.equal(others.length, 0);
    assert.equal(watchlistActiveDomains(entry!).length, domains);
    assert.equal(entry!.history.length, checks);
    assert.deepEqual(entry!.history.map(({ changes }) => changes.length).sort((left, right) => left - right), [0, ...Array(checks - 1).fill(domains * 3)]);
  });
});
