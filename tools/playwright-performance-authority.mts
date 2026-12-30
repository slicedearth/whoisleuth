#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PERFORMANCE_TIMING_POLICY,
  PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT,
  PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS,
  playwrightPerformanceAuthorityArguments,
} from './playwright-execution-contract.mts';
import {
  assertPlaywrightExecution,
  isCleanPlaywrightRun,
  readPlaywrightResultData,
  summarizePlaywrightResults,
  type PlaywrightResultSummary,
} from './playwright-results-summary.mts';
import { assertFrontendBuildIntegrity } from './frontend-build-integrity.mts';
import { playwrightJsonReporterEnvironment, playwrightJsonResultsPath } from './playwright-run-artifacts.mts';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLAYWRIGHT_CLI = path.join(REPOSITORY_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

function execute(args: readonly string[], environment: NodeJS.ProcessEnv): number {
  const child = spawnSync(process.execPath, args, { cwd: REPOSITORY_ROOT, env: environment, stdio: 'inherit' });
  if (child.error) throw child.error;
  return child.status ?? 2;
}

/**
 * The only way in which a performance run is accepted, here and in the complete browser suite. A zero exit says
 * only that nothing failed. The report has to show that every measured specification ran.
 */
export function acceptedPerformanceSummary(report: unknown): PlaywrightResultSummary {
  const summary = summarizePlaywrightResults(report, 'performance');
  if (!isCleanPlaywrightRun(summary)) {
    throw new Error('Isolated performance evidence is empty, incomplete, skipped, retried or failed.');
  }
  assertPlaywrightExecution(report, { [PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT]: PLAYWRIGHT_PERFORMANCE_AUTHORITY_SPECS });
  return summary;
}

/** Runs the measurements against this checkout and accepts only the report that this run wrote. */
export function runPerformanceMeasurements(
  environment: NodeJS.ProcessEnv = process.env,
  run = execute,
  root = REPOSITORY_ROOT,
): number {
  const childEnvironment = {
    ...environment,
    WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance',
    WHOISLEUTH_E2E_PERFORMANCE_FIRST: '1',
  };
  const results = playwrightJsonResultsPath(root, childEnvironment);
  // The run replaces this file. An earlier report must not stand in for one that was never written.
  rmSync(results, { force: true });
  const status = run([
    ...playwrightPerformanceAuthorityArguments(PLAYWRIGHT_CLI),
    // The hosted configuration already writes the report. A local one only lists its progress.
    ...(environment.CI ? [] : ['--reporter=list,json']),
  ], { ...childEnvironment, ...playwrightJsonReporterEnvironment(root, childEnvironment) });
  if (status === 0) acceptedPerformanceSummary(readPlaywrightResultData(results));
  return status;
}

export function main(args = process.argv.slice(2)): number {
  try {
    if (args.length) throw new TypeError('Usage: node tools/playwright-performance-authority.mts');
    process.stdout.write(`Performance timing policy: ${PERFORMANCE_TIMING_POLICY}; readiness, safety, resource and layout checks remain blocking.\n`);
    if (process.env.CI || process.env.WHOISLEUTH_E2E_USE_BUILD === '1') {
      assertFrontendBuildIntegrity(REPOSITORY_ROOT);
    }
    return runPerformanceMeasurements();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Playwright performance measurement failed.'}\n`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
