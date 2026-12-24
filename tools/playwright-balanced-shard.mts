#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PLAYWRIGHT_FUNCTIONAL_PROJECT } from './playwright-execution-contract.mts';
import { assertRequiredBrowsersInstalled } from './playwright-browser-requirements.mts';
import { assertFrontendBuildIntegrity } from './frontend-build-integrity.mts';
import {
  buildBalancedBrowserShardPlan,
  readVerificationTimingProfile,
  type VerificationBrowserShardPlan,
} from './verification-timing-profile.mts';
import { playwrightJsonReporterEnvironment } from './playwright-run-artifacts.mts';
import { runPlaywrightProcess } from './playwright-process.mts';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLAYWRIGHT_CLI = path.join(REPOSITORY_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

export function browserVerificationMatrix(plan: VerificationBrowserShardPlan = buildBalancedBrowserShardPlan(readVerificationTimingProfile())) {
  return { include: [
    ...plan.shards.map(shard => ({ kind: 'functional' as const, shard: `${shard.shard}/${plan.shardCount}`, label: `${shard.shard}-of-${plan.shardCount}` })),
    { kind: 'performance' as const, label: 'performance' },
  ] };
}

export function selectBalancedBrowserShard(value: string) {
  const match = /^(\d+)\/(\d+)$/u.exec(value);
  if (!match) throw new TypeError('Balanced browser shard must use N/TOTAL.');
  const requested = Number(match[1]);
  const declared = Number(match[2]);
  const plan = buildBalancedBrowserShardPlan(readVerificationTimingProfile());
  if (declared !== plan.shardCount || requested < 1 || requested > plan.shardCount) {
    throw new TypeError(`Balanced browser shard must select 1/${plan.shardCount} through ${plan.shardCount}/${plan.shardCount}.`);
  }
  const shard = plan.shards.find((item) => item.shard === requested);
  if (!shard) throw new TypeError('Balanced browser shard was not found in the retained plan.');
  return Object.freeze({ plan, shard });
}

export async function main(args = process.argv.slice(2)): Promise<number> {
  const interruption = new AbortController();
  const stop = () => interruption.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    if (args.length === 1 && args[0] === '--matrix') {
      process.stdout.write(`${JSON.stringify(browserVerificationMatrix())}\n`);
      return 0;
    }
    const runOptions = args.filter((value) => value.startsWith('--run='));
    const list = args.includes('--list');
    if (runOptions.length !== 1 || args.length !== (list ? 2 : 1) || args.some((value) => value !== '--list' && !value.startsWith('--run='))) {
      throw new TypeError('Usage: node tools/playwright-balanced-shard.mts --matrix | --run=N/TOTAL [--list]');
    }
    assertFrontendBuildIntegrity(REPOSITORY_ROOT);
    const selection = selectBalancedBrowserShard(runOptions[0]!.slice('--run='.length));
    if (!list) assertRequiredBrowsersInstalled(REPOSITORY_ROOT, [{ lane: 'functional', specs: selection.shard.files }]);
    process.stdout.write(
      `Balanced browser shard ${selection.shard.shard}/${selection.plan.shardCount}: `
      + `${selection.shard.files.length} specs, ${selection.shard.plannedWeightMs} ms planned weight; `
      + `${selection.plan.unavoidableImbalanceMs} ms projected imbalance.\n`,
    );
    const childEnvironment = {
      ...process.env,
      CI: '1',
      WHOISLEUTH_E2E_USE_BUILD: '1',
      WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'functional',
      WHOISLEUTH_PLAYWRIGHT_SHARD: `${selection.shard.shard}/${selection.plan.shardCount}`,
      WHOISLEUTH_PLAYWRIGHT_PLANNED_WEIGHT_MS: String(selection.shard.plannedWeightMs),
    };
    return await runPlaywrightProcess(
      [
        PLAYWRIGHT_CLI,
        'test',
        ...selection.shard.files,
        `--project=${PLAYWRIGHT_FUNCTIONAL_PROJECT}`,
        '--workers=1',
        '--retries=0',
        ...(list ? ['--list'] : []),
      ],
      {
        cwd: REPOSITORY_ROOT,
        env: {
          ...childEnvironment,
          ...playwrightJsonReporterEnvironment(REPOSITORY_ROOT, childEnvironment),
        },
        signal: interruption.signal,
      },
    );
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Balanced browser shard failed.'}\n`);
    return 2;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
