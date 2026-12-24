import { defaultReporter, type Plugin } from 'fast-check';
import { isFastCheckPath, MAX_FAST_CHECK_SEED, MIN_FAST_CHECK_SEED } from '../../tools/property-test-replay.mts';

const MAX_RUN_MULTIPLIER = 20;
const MAX_PROPERTY_RUNS = 20_000;

type FastCheckEnvironment = Readonly<{
  WHOISLEUTH_FAST_CHECK_RUN_MULTIPLIER?: string;
  WHOISLEUTH_FAST_CHECK_SEED?: string;
  WHOISLEUTH_FAST_CHECK_PATH?: string;
}>;

export type FastCheckParameters = Readonly<{
  numRuns: number;
  seed?: number;
  path?: string;
  endOnFailure?: true;
  noDefaultPlugins: true;
  plugins: Plugin<unknown>[];
}>;

const reportCounterexample: Plugin<unknown> = (index, store) => {
  const report = defaultReporter()(index, store).onAllRunsComplete;
  if (!report) throw new Error('Property failure reporting is unavailable.');
  return {
    async onAllRunsComplete(details) {
      try {
        await report(details);
      } catch (error) {
        // Preserve the full local failure, but only pass replay coordinates to the CI summary.
        if (error instanceof Error && details.counterexamplePath !== null) {
          Object.defineProperty(error, 'propertyReplay', {
            value: { seed: details.seed, path: details.counterexamplePath },
          });
        }
        throw error;
      }
    },
  };
};

function optionalInteger(
  value: string | undefined,
  label: string,
  minimum: number,
  maximum: number,
): number | undefined {
  if (value === undefined || value === '') return undefined;
  if (!/^-?\d+$/u.test(value)) throw new Error(`${label} must be a base-10 integer.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${label} must be between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

/**
 * Keeps normal property checks quick while allowing scheduled runs to explore
 * more cases and to replay an exact failure seed. Fixed regression seeds remain
 * the default unless an explicit stress-run seed is supplied.
 */
export function fastCheckParameters(
  defaultRuns: number,
  regressionSeed?: number,
  environment: FastCheckEnvironment = process.env,
): FastCheckParameters {
  if (!Number.isSafeInteger(defaultRuns) || defaultRuns < 1 || defaultRuns > MAX_PROPERTY_RUNS) {
    throw new Error(`defaultRuns must be between 1 and ${MAX_PROPERTY_RUNS}.`);
  }
  const multiplier = optionalInteger(
    environment.WHOISLEUTH_FAST_CHECK_RUN_MULTIPLIER,
    'WHOISLEUTH_FAST_CHECK_RUN_MULTIPLIER',
    1,
    MAX_RUN_MULTIPLIER,
  ) ?? 1;
  const requestedSeed = optionalInteger(
    environment.WHOISLEUTH_FAST_CHECK_SEED,
    'WHOISLEUTH_FAST_CHECK_SEED',
    MIN_FAST_CHECK_SEED,
    MAX_FAST_CHECK_SEED,
  );
  const seed = requestedSeed ?? regressionSeed;
  const path = environment.WHOISLEUTH_FAST_CHECK_PATH || undefined;
  if (path !== undefined) {
    if (!isFastCheckPath(path)) throw new Error('WHOISLEUTH_FAST_CHECK_PATH must be a bounded colon-separated replay path.');
    if (seed === undefined) throw new Error('WHOISLEUTH_FAST_CHECK_PATH requires a known property seed.');
  }
  const numRuns = Math.min(defaultRuns * multiplier, MAX_PROPERTY_RUNS);
  return {
    numRuns,
    ...(seed === undefined ? {} : { seed }),
    ...(path === undefined ? {} : { path, endOnFailure: true }),
    noDefaultPlugins: true,
    plugins: [reportCounterexample],
  };
}
