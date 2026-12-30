#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PLAYWRIGHT_FUNCTIONAL_PROJECT, playwrightPerformanceAuthorityArguments } from './playwright-execution-contract.mts';
import { acceptedPerformanceSummary } from './playwright-performance-authority.mts';
import { assertRequiredBrowsersInstalled, criticalBrowserInventory, CROSS_BROWSER_CRITICAL_TAG } from './playwright-browser-requirements.mts';
import { runPlaywrightProcess } from './playwright-process.mts';
import {
  createHostedBrowserWorkspace,
  runHostedBrowserWorkspace,
  type HostedBrowserWorkspace,
} from './hosted-browser-workspace.mts';
import {
  localPortIsFree,
  npmInvocation,
} from './maintainer-tool-helpers.mts';
import {
  aggregatePlaywrightShardTimings,
  renderBrowserShardTimingSummary,
} from './playwright-shard-aggregate.mts';
import {
  assertPlaywrightExecution,
  readPlaywrightResultData,
  renderPlaywrightResultSummary,
  summarizePlaywrightResults,
  isCleanPlaywrightRun,
  type PlaywrightResultSummary,
} from './playwright-results-summary.mts';
import { writeCiSummary } from './ci-summary.mts';
import {
  playwrightJsonReporterEnvironment,
  playwrightJsonResultsPath,
  playwrightRunArtifacts,
} from './playwright-run-artifacts.mts';
import {
  buildBalancedBrowserShardPlan,
  buildVerificationTimingUpdateCandidate,
  readVerificationTimingProfile,
  VERIFICATION_BROWSER_SHARD_COUNT,
} from './verification-timing-profile.mts';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_BASE_PORT = 4180;
const MAX_PORT_SEARCH = 100;
const interruption = new AbortController();

type SuiteOptions = Readonly<{ useBuild: boolean; criticalOnly: boolean }>;

function checkBrowserJobs(count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > VERIFICATION_BROWSER_SHARD_COUNT) {
    throw new TypeError(`WHOISLEUTH_E2E_LOCAL_JOBS must be an integer from 1 to ${VERIFICATION_BROWSER_SHARD_COUNT}.`);
  }
  return count;
}

export function localBrowserJobs(environment: NodeJS.ProcessEnv = process.env): number {
  const value = environment.WHOISLEUTH_E2E_LOCAL_JOBS ?? '1';
  return checkBrowserJobs(/^[1-9]\d*$/u.test(value) ? Number(value) : NaN);
}

type FunctionalRun = Readonly<{
  label: string;
  environment: NodeJS.ProcessEnv;
  port: number;
  args: readonly string[];
}>;

type FunctionalRunDependencies = Readonly<{
  execute: (run: FunctionalRun) => Promise<number>;
  verifyPortFree: (run: FunctionalRun) => Promise<void>;
  readResult: (run: FunctionalRun) => unknown;
  isInterrupted: () => boolean;
}>;

function parseOptions(args: readonly string[]): SuiteOptions {
  if (args.length > 2 || new Set(args).size !== args.length || args.some((value) => !['--use-build', '--critical-only'].includes(value))) {
    throw new TypeError('Usage: node tools/playwright-balanced-suite.mts [--use-build] [--critical-only]');
  }
  return Object.freeze({ useBuild: args.includes('--use-build'), criticalOnly: args.includes('--critical-only') });
}

function configuredBasePort(): number {
  const configured = process.env.WHOISLEUTH_E2E_PARALLEL_BASE_PORT?.trim();
  if (!configured) return DEFAULT_BASE_PORT;
  const value = Number(configured);
  if (!Number.isSafeInteger(value) || value < 1024 || value > 65_000) {
    throw new TypeError('WHOISLEUTH_E2E_PARALLEL_BASE_PORT must be an integer from 1024 through 65000.');
  }
  return value;
}

async function selectPortRange(count: number): Promise<readonly number[]> {
  const preferred = configuredBasePort();
  for (let offset = 0; offset <= MAX_PORT_SEARCH; offset += count) {
    const ports = Array.from({ length: count }, (_, index) => preferred + offset + index);
    if (ports.at(-1)! > 65_535) break;
    if ((await Promise.all(ports.map((port) => localPortIsFree(port)))).every(Boolean)) return Object.freeze(ports);
  }
  throw new Error(`Could not find ${count} consecutive free local ports from ${preferred}.`);
}

async function requirePortRangeFree(ports: readonly number[]): Promise<void> {
  const occupied = (await Promise.all(ports.map(async (port) => ({ port, free: await localPortIsFree(port) }))))
    .filter((item) => !item.free)
    .map((item) => item.port);
  if (occupied.length) throw new Error(`Playwright left local test ports occupied: ${occupied.join(', ')}.`);
}

function runBuild(): void {
  const child = spawnSync(...npmInvocation(['run', 'build']), {
    cwd: REPOSITORY_ROOT,
    env: process.env,
    stdio: 'inherit',
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`Frontend build failed with exit code ${child.status ?? 2}.`);
}

async function runProcess(
  executionRoot: string,
  label: string,
  args: readonly string[],
  environment: NodeJS.ProcessEnv,
): Promise<number> {
  process.stdout.write(`Starting ${label}.\n`);
  const code = await runPlaywrightProcess(args, {
    cwd: executionRoot,
    env: environment,
    signal: interruption.signal,
  });
  process.stdout.write(`${label} finished with exit code ${code}.\n`);
  return code;
}

function runEnvironment(
  executionRoot: string,
  port: number,
  kind: 'functional' | 'performance',
  revision: string,
  shard?: string,
): NodeJS.ProcessEnv {
  const environment = {
    ...process.env,
    CI: '1',
    WHOISLEUTH_E2E_USE_BUILD: '1',
    WHOISLEUTH_BUILD_REVISION: revision,
    WHOISLEUTH_E2E_PORT: String(port),
    WHOISLEUTH_PLAYWRIGHT_RUN_KIND: kind,
    WHOISLEUTH_PLAYWRIGHT_SHARD: shard ?? '',
    ...(kind === 'performance' ? { WHOISLEUTH_E2E_PERFORMANCE_FIRST: '1' } : {}),
  };
  return {
    ...environment,
    ...playwrightJsonReporterEnvironment(executionRoot, environment),
  };
}

function resultData(executionRoot: string, environment: NodeJS.ProcessEnv): unknown {
  return readPlaywrightResultData(playwrightJsonResultsPath(executionRoot, environment));
}

function resultSummary(environment: NodeJS.ProcessEnv, parsed: unknown): PlaywrightResultSummary {
  return summarizePlaywrightResults(parsed, playwrightRunArtifacts(environment).identity);
}

function verifyHostedBrowserHealth(reports: readonly unknown[]): string {
  const result = aggregatePlaywrightShardTimings(reports);
  const directory = mkdtempSync(path.join(tmpdir(), 'whoisleuth-browser-health-'));
  const aggregatePath = path.join(directory, 'playwright-browser-aggregate.json');
  try {
    writeFileSync(aggregatePath, `${JSON.stringify(result.aggregate, null, 2)}\n`, 'utf8');
    const candidate = buildVerificationTimingUpdateCandidate([
      '--update-candidate',
      '--lane=browser',
      `--report=${aggregatePath}`,
      `--provenance-id=browser-local-parity-${process.pid}-${Date.now()}`,
      `--environment=${process.platform}-${process.arch}-node${process.versions.node.split('.')[0]}-local-jobs${localBrowserJobs()}`,
      '--sample-basis=complete-functional-shard-run',
    ]);
    if (result.aggregate.files.some((measured) => !candidate.files.some((item) =>
      item.file === measured.file && item.weightMs === measured.weightMs && item.sampleCount === measured.sampleCount))) {
      throw new TypeError('Local browser timing candidate does not retain every executed measurement.');
    }
    return renderBrowserShardTimingSummary(result.summary);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function runFunctionalRuns(
  runs: readonly FunctionalRun[],
  dependencies: FunctionalRunDependencies,
  jobs = 1,
): Promise<Readonly<{ exits: readonly number[]; reports: readonly unknown[]; interrupted: boolean }>> {
  checkBrowserJobs(jobs);
  const exits: number[] = [];
  const reports: unknown[] = [];
  let next = 0;
  let stopped = false;
  let failure: unknown;
  async function worker(): Promise<void> {
    while (!stopped && !dependencies.isInterrupted() && next < runs.length) {
      const index = next++;
      const run = runs[index]!;
      try {
        const exit = await dependencies.execute(run);
        exits[index] = exit;
        if (exit !== 0) stopped = true;
        await dependencies.verifyPortFree(run);
        if (exit === 0) reports[index] = dependencies.readResult(run);
      } catch (error) {
        stopped = true;
        failure ??= error;
      }
    }
  }
  // Drain already-running jobs before cleanup or throwing. Never leave a child
  // using the isolated workspace after its owner starts removing it.
  await Promise.all(Array.from({ length: Math.min(jobs, runs.length) }, worker));
  if (failure !== undefined) throw failure;
  return Object.freeze({
    exits: Object.freeze(exits),
    reports: Object.freeze(reports),
    interrupted: dependencies.isInterrupted(),
  });
}

async function criticalBrowserSummary(workspace: HostedBrowserWorkspace, port: number): Promise<PlaywrightResultSummary> {
  const environment = runEnvironment(workspace.root, port, 'functional', workspace.revision);
  const code = await runProcess(workspace.root, 'critical cross-browser checks', [
    path.join(workspace.root, 'node_modules/@playwright/test/cli.js'),
    'test', '--config=e2e/cross-browser.config.ts', `--grep=${CROSS_BROWSER_CRITICAL_TAG}`, '--workers=1', '--retries=0',
  ], environment);
  let report: unknown;
  try {
    report = resultData(workspace.root, environment);
  } catch (error) {
    writeCiSummary('## Critical browser results unavailable\n\nThe runner did not leave a readable report. Check the build identity, browser startup and retained runner diagnostics.');
    if (code !== 0) throw new Error(`Critical cross-browser checks failed with exit ${code}.`);
    throw error;
  }
  const summary = summarizePlaywrightResults(report, 'critical cross-browser');
  const reportDirectory = path.join(REPOSITORY_ROOT, 'playwright-results');
  mkdirSync(reportDirectory, { recursive: true });
  writeFileSync(path.join(reportDirectory, 'critical-browser.json'), `${JSON.stringify(report)}\n`, { mode: 0o600 });
  writeCiSummary(renderPlaywrightResultSummary(summary));
  if (code !== 0) throw new Error(`Critical cross-browser checks failed with exit ${code}.`);
  if (!isCleanPlaywrightRun(summary)) {
    throw new Error('Critical cross-browser evidence is empty, incomplete, skipped, retried or failed.');
  }
  assertPlaywrightExecution(report, criticalBrowserInventory(workspace.root));
  return summary;
}

async function runSuite(workspace: HostedBrowserWorkspace, criticalOnly: boolean, jobs: number): Promise<number> {
  const executionRoot = workspace.root;
  const playwrightCli = path.join(executionRoot, 'node_modules', '@playwright', 'test', 'cli.js');
  const shardRunner = path.join(executionRoot, 'tools', 'playwright-balanced-shard.mts');

  if (interruption.signal.aborted) return 130;

  const plan = buildBalancedBrowserShardPlan(readVerificationTimingProfile());
  // Check every executable the selected lanes use before any server or browser starts.
  assertRequiredBrowsersInstalled(executionRoot, criticalOnly
    ? [{ lane: 'critical', specs: 'all' }]
    : [
        { lane: 'performance', specs: 'all' },
        { lane: 'functional', specs: plan.shards.flatMap((shard) => shard.files) },
        { lane: 'critical', specs: 'all' },
      ]);
  const ports = await selectPortRange(plan.shardCount + 1);
  try {
    if (interruption.signal.aborted) return 130;
    if (criticalOnly) {
      const summary = await criticalBrowserSummary(workspace, ports[0]!);
      process.stdout.write(`Accepted critical browser suite: ${summary.passed}/${summary.total} passed; 0 failed, flaky, retried or skipped.\n`);
      return 0;
    }
    const performanceEnvironment = runEnvironment(
      executionRoot,
      ports[plan.shardCount]!,
      'performance',
      workspace.revision,
    );
    const performanceExit = await runProcess(
      executionRoot,
      'isolated performance measurements',
      playwrightPerformanceAuthorityArguments(playwrightCli),
      performanceEnvironment,
    );
    if (interruption.signal.aborted) return 130;
    if (performanceExit !== 0) return performanceExit;
    const performanceSummary = acceptedPerformanceSummary(resultData(executionRoot, performanceEnvironment));

    const functionalRuns = plan.shards.map((shard, index) => {
      const identity = `${shard.shard}/${plan.shardCount}`;
      const environment = runEnvironment(executionRoot, ports[index]!, 'functional', workspace.revision, identity);
      return Object.freeze({
        label: `functional shard ${identity}`,
        environment,
        port: ports[index]!,
        args: Object.freeze([shardRunner, `--run=${identity}`]),
      });
    });
    process.stdout.write(`Functional browser concurrency: ${jobs}; performance measurements remain isolated.\n`);
    const functionalResult = await runFunctionalRuns(functionalRuns, {
      execute: (run) => runProcess(executionRoot, run.label, run.args, run.environment),
      verifyPortFree: (run) => requirePortRangeFree([run.port]),
      readResult: (run) => resultData(executionRoot, run.environment),
      isInterrupted: () => interruption.signal.aborted,
    }, jobs);
    if (functionalResult.interrupted) return 130;
    if (functionalResult.exits.some((code) => code !== 0)) return 2;

    const functionalResults = functionalResult.reports;
    for (const [index, shard] of plan.shards.entries()) {
      assertPlaywrightExecution(functionalResults[index], { [PLAYWRIGHT_FUNCTIONAL_PROJECT]: shard.files }, plan.setupFiles);
    }
    process.stdout.write(verifyHostedBrowserHealth(functionalResults));
    const criticalSummary = await criticalBrowserSummary(workspace, ports[0]!);
    const summaries = [
      performanceSummary,
      ...functionalRuns.map((run, index) => resultSummary(run.environment, functionalResults[index])),
      criticalSummary,
    ];
    const totals = summaries.reduce((summary, item) => ({
      total: summary.total + item.total,
      passed: summary.passed + item.passed,
      failed: summary.failed + item.failed,
      flaky: summary.flaky + item.flaky,
      skipped: summary.skipped + item.skipped,
      retried: summary.retried + item.retried,
    }), { total: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, retried: 0 });
    process.stdout.write(
      `Accepted Playwright suite: ${totals.passed}/${totals.total} passed; `
      + `${totals.failed} failed, ${totals.flaky} flaky, ${totals.retried} retried, ${totals.skipped} skipped.\n`,
    );
    return totals.failed || totals.flaky || totals.retried ? 2 : 0;
  } finally {
    await requirePortRangeFree(ports);
  }
}

export async function main(args = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseOptions(args);
    const jobs = options.criticalOnly ? 1 : localBrowserJobs();
    if (!options.useBuild) runBuild();
    const workspace = createHostedBrowserWorkspace(REPOSITORY_ROOT);
    return await runHostedBrowserWorkspace(workspace, () => runSuite(workspace, options.criticalOnly, jobs), () => interruption.signal.aborted);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Balanced Playwright suite failed.'}\n`);
    return interruption.signal.aborted ? 130 : 2;
  }
}

function installSignalHandlers(): void {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      interruption.abort();
      process.exitCode = 130;
    });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  installSignalHandlers();
  process.exitCode = await main();
}
