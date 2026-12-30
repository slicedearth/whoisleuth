import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import weights from '../fixtures/browser-shard-weights.json' with { type: 'json' };
import { npmInvocation } from './maintainer-tool-helpers.mts';
import { isPlaywrightFunctionalSpec, PLAYWRIGHT_FUNCTIONAL_PROJECT, PLAYWRIGHT_SETUP_PROJECT } from './playwright-execution-contract.mts';
import { playwrightTestIdentities, readPlaywrightResultData } from './playwright-results-summary.mts';
import { balanceBrowserSpecifications, MAX_TIMING_REPORT_BYTES } from './verification-timing-profile.mts';

export const shardCounts = { stress: 4, firefox: 2, webkit: 3 } as const;
type Lane = keyof typeof shardCounts;
type Test = ReturnType<typeof playwrightTestIdentities>[number];

function identity(test: Test) {
  return JSON.stringify([test.project, test.file, test.title]);
}

/** Discovery, not the retained timing sample, decides what runs. A new specification gets the lane median. */
export function scheduledBrowserPlan(lane: Lane, discovery: unknown) {
  const project = lane === 'stress' ? PLAYWRIGHT_FUNCTIONAL_PROJECT : lane;
  const tests = playwrightTestIdentities(discovery, 'list');
  const repeats = new Map<string, number>();
  const counts = new Map<string, number>();
  const setup: string[] = [];
  for (const test of tests) {
    if (test.project === PLAYWRIGHT_SETUP_PROJECT && test.file.endsWith('.setup.ts')) {
      setup.push(identity(test));
    } else if (test.project === project && isPlaywrightFunctionalSpec(test.file)) {
      repeats.set(identity(test), (repeats.get(identity(test)) ?? 0) + 1);
      counts.set(test.file, (counts.get(test.file) ?? 0) + 1);
    } else {
      throw new TypeError('Unexpected project or specification in browser discovery.');
    }
  }
  if (!setup.length || new Set(setup).size !== setup.length
      || [...repeats.values()].some(count => count !== (lane === 'stress' ? 10 : 1))) {
    throw new TypeError('Browser discovery needs setup once and every test at its full repeat count.');
  }
  const hints: Readonly<Record<string, number>> = weights[lane].msPerTest;
  const samples = Object.values(hints).sort((a, b) => a - b);
  const fallback = samples[Math.floor(samples.length / 2)]!;
  const files = [...counts].map(([file, count]) => {
    const key = path.basename(file, '.spec.ts');
    const cost = Object.hasOwn(hints, key) ? hints[key]! : fallback;
    if (!Number.isSafeInteger(cost) || cost < 1 || cost > 30 * 60_000) throw new TypeError('Invalid browser timing hint.');
    return { file, weightMs: count * cost };
  });
  return balanceBrowserSpecifications(files, shardCounts[lane]).map(shard => ({
    ...shard,
    expected: tests.filter(test => test.project === PLAYWRIGHT_SETUP_PROJECT || shard.files.includes(test.file)).map(identity).sort(),
  }));
}

export function verifyScheduledBrowserShard(expected: readonly string[], report: unknown): void {
  const actual = playwrightTestIdentities(report, 'passed').map(identity).sort();
  if (!expected.length || actual.length !== expected.length || actual.some((item, i) => item !== expected[i])) {
    throw new TypeError('Browser results do not match every planned test and repeat in this shard.');
  }
}

function run(args: string[]): number {
  const [name, number] = args;
  if (args.length !== 2 || !name || !Object.hasOwn(shardCounts, name) || !number || !/^[1-9]$/u.test(number)) {
    throw new TypeError('Select a stress, firefox or webkit shard by number.');
  }
  const lane = name as Lane;
  if (Number(number) > shardCounts[lane]) throw new RangeError('Unknown browser shard.');
  const command = lane === 'stress' ? ['test:e2e:stress', '--'] : ['test:e2e:cross-browser', '--', '--project=' + lane];
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const env: NodeJS.ProcessEnv = { ...process.env, CI: '1', WHOISLEUTH_E2E_USE_BUILD: '1' };
  // Keep the discovery JSON on stdout, separate from the runner's report and failure artefacts.
  for (const key of ['PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_NAME', 'PLAYWRIGHT_JSON_OUTPUT_DIR']) delete env[key];
  const listing = spawnSync(...npmInvocation(['run', '--silent', ...command, '--list', '--reporter=json']), {
    cwd, env, encoding: 'utf8', timeout: 180_000, maxBuffer: MAX_TIMING_REPORT_BYTES, stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (listing.error) throw listing.error;
  if (listing.status !== 0) return listing.status ?? 2;
  const shard = scheduledBrowserPlan(lane, JSON.parse(listing.stdout))[Number(number) - 1]!;
  process.stdout.write(`${lane} ${number}/${shardCounts[lane]}: ${shard.files.length} files, ${shard.expected.length} executions including setup.\n`);
  const filters = shard.files.map(file => file.replaceAll('.', '\\.') + '$');
  const result = spawnSync(...npmInvocation(['run', ...command, ...filters]), { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) return result.status ?? 2;
  verifyScheduledBrowserShard(shard.expected, readPlaywrightResultData(path.join(cwd, 'playwright-results.json')));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
