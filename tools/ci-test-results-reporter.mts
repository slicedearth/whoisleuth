import type { TestEvent } from 'node:test/reporters';
import path from 'node:path';
import { summaryText, writeCiSummary } from './ci-summary.mts';
import { isFastCheckPath, isFastCheckSeed } from './property-test-replay.mts';
import { REDIS_VERIFICATION_GUIDANCE, REDIS_VERIFICATION_SETUP_CODE } from './redis-verification.mts';

const MAX_FAILURES = 12;
const TEST_FILE = /^test\/[\w.-]+\.test\.mts$/u;

function propertyReplayCommand(relative: string, name: string, replay: { seed?: unknown; path?: unknown } | undefined): string | null {
  // Only source labels with a literal, bounded name may become a shell argument.
  if (!replay || !isFastCheckSeed(replay.seed) || !isFastCheckPath(replay.path)
    || !TEST_FILE.test(relative) || !/^[\w .,'()-]{1,160}$/u.test(name)) return null;
  const pattern = name.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&').replaceAll("'", "'\\''");
  return `WHOISLEUTH_FAST_CHECK_SEED=${replay.seed} WHOISLEUTH_FAST_CHECK_PATH=${replay.path} node --test --test-name-pattern='^${pattern}$' ${relative}`;
}

export default async function* ciTestResultsReporter(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  let totals: string | null = null;
  let failures = 0;
  const findings: string[] = [];
  for await (const event of source) {
    if (!process.env.GITHUB_STEP_SUMMARY) continue;
    if (event.type === 'test:summary' && event.data.file === undefined) {
      const { tests, passed, cancelled, skipped, todo } = event.data.counts;
      const failed = Math.max(0, tests - passed - cancelled - skipped - todo);
      totals = `${passed} passed · ${failed} failed · ${cancelled} cancelled · ${skipped} skipped · ${todo} todo`;
      if (!event.data.success && failed === 0 && cancelled === 0) {
        totals += '. The runner did not accept the run; check coverage or startup diagnostics';
      }
    }
    if (event.type !== 'test:fail') continue;
    const { file, line, name, details } = event.data;
    const error = details.error as Error & {
      code?: string;
      cause?: { code?: string; propertyReplay?: { seed?: unknown; path?: unknown } };
      failureType?: string;
    };
    // Node reports an aggregate failure for a parent and cancellation for each
    // child when a suite hook fails. Keep the hook, not the duplicate symptoms.
    if (error.failureType === 'subtestsFailed' || error.failureType === 'cancelledByParent') continue;
    failures++;
    if (findings.length >= MAX_FAILURES) continue;
    const relative = file ? path.relative(process.cwd(), file).split(path.sep).join('/') : '';
    const location = TEST_FILE.test(relative) ? `${relative}${line ? `:${line}` : ''}` : 'Test runner';
    const command = propertyReplayCommand(relative, name, error.cause?.propertyReplay);
    const reason = error.failureType === 'hookFailed'
      ? error.cause?.code === REDIS_VERIFICATION_SETUP_CODE ? `Isolated Redis setup failed. ${REDIS_VERIFICATION_GUIDANCE}` : 'A setup or teardown hook failed.'
      : command ? 'A property failed. Replay the counterexample from the repository root:'
      : error.cause?.code === 'ERR_ASSERTION' || error.code === 'ERR_ASSERTION'
        ? 'Assertion failed.' : 'Test or worker did not complete successfully.';
    findings.push([
      `- ${summaryText(location)} — ${summaryText(name)}: ${reason}`,
      ...(command ? ['', '  ```sh', `  ${command}`, '  ```'] : []),
    ].join('\n'));
  }
  if (totals === null && failures === 0) return;
  const seed = process.env.WHOISLEUTH_FAST_CHECK_SEED;
  const seedNote = seed && /^-?\d{1,10}$/u.test(seed) && isFastCheckSeed(Number(seed)) ? ` Property seed: ${Number(seed)}.` : '';
  const sample = process.env.WHOISLEUTH_CI_PROFILE_SAMPLE;
  const label = process.env.npm_lifecycle_event;
  writeCiSummary([
    `## Node test results${label ? ` · ${summaryText(label)}` : ''}${sample && /^[123]$/u.test(sample) ? ` · sample ${sample}` : ''}`,
    '',
    (totals ?? 'No complete test totals were reported.') + seedNote,
    '',
    ...findings,
    ...(failures > findings.length ? [`- ${failures - findings.length} further failed results are in the test output.`] : []),
  ].join('\n'));
}
