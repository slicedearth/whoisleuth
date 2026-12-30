import type { TestEvent } from 'node:test/reporters';
import path from 'node:path';

type FileResult = Readonly<{ passed: number; skipped: number; unfinished: number; excluded: number }>;

/**
 * Tests that an operating system rules out on purpose, by file and title. Any other skipped test leaves the run partly
 * unchecked, so a new exclusion has to be added here with its reason.
 */
export const NATIVE_TEST_EXCLUSIONS: readonly Readonly<{ file: string; title: string; platform: NodeJS.Platform; needs: string }>[] = Object.freeze([
  {
    file: 'test/local-web-capture.test.mts', title: 'handles real isolated process-group interrupts without launching a browser',
    platform: 'win32', needs: 'POSIX process groups',
  },
]);
const NOTHING: FileResult = Object.freeze({ passed: 0, skipped: 0, unfinished: 0, excluded: 0 });

/**
 * Records what each test file did, from the runner's own events. A file has a summary of its own only when it declared
 * tests: the runner reports a module without any as one passed test, and leaves a skipped suite out of its totals. A test
 * that a helper declares is reported under the helper, so an omission there has a record of its own.
 */
export default async function* focusedTestResults(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const files = new Map<string, FileResult>();
  const add = (filename: string | undefined, field: keyof FileResult, value: number) => {
    const file = filename === undefined ? '' : path.relative(process.cwd(), filename).split(path.sep).join('/');
    const result = files.get(file) ?? NOTHING;
    files.set(file, { ...result, [field]: result[field] + value });
    return file;
  };
  for await (const event of source) {
    if (event.type === 'test:summary' && event.data.file !== undefined) add(event.data.file, 'passed', event.data.counts.passed);
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const { file, name, skip, todo } = event.data;
    if (skip !== undefined) {
      const intended = NATIVE_TEST_EXCLUSIONS.some(item => item.title === name && file !== undefined && path.resolve(item.file) === file);
      add(file, intended ? 'excluded' : 'skipped', 1);
    } else if (todo !== undefined) add(file, 'unfinished', 1);
  }
  yield JSON.stringify(Object.fromEntries(files));
}

/** The runner's ordinary output, with the account above written beside it. */
export function focusedTestArguments(args: readonly string[], destination: string): readonly string[] {
  const start = args.indexOf('--test') + 1;
  if (!start) throw new TypeError('Focused test results need a Node test run.');
  return [
    ...args.slice(0, start),
    '--test-reporter=spec', '--test-reporter-destination=stdout',
    `--test-reporter=${import.meta.url}`, `--test-reporter-destination=${destination}`,
    ...args.slice(start),
  ];
}

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

/**
 * Refuses a run in which a selected file ran no test, or in which any test was left out, including one that a selected file
 * takes from a helper. Otherwise describes what ran.
 */
export function assertFocusedTestCoverage(
  selected: readonly string[],
  results: Readonly<Record<string, FileResult>>,
  platform: NodeJS.Platform = process.platform,
): string {
  const problems: string[] = [];
  const excluded: string[] = [];
  let tests = 0;
  for (const file of new Set([...selected, ...Object.keys(results)])) {
    const result = results[file] ?? NOTHING;
    tests += result.passed;
    const exclusion = NATIVE_TEST_EXCLUSIONS.find(item => item.file === file && item.platform === platform);
    if (exclusion && result.excluded) excluded.push(`${count(result.excluded, 'test')} of ${file} not run here, needs ${exclusion.needs}`);
    const skipped = result.skipped + (exclusion ? 0 : result.excluded);
    const omitted = [skipped ? `${skipped} skipped` : '', result.unfinished ? `${result.unfinished} marked as unfinished` : ''].filter(Boolean).join(', ');
    if (selected.includes(file)) {
      if (!result.passed) problems.push(`${file} ran no test${omitted && ` (${omitted})`}`);
      else if (omitted) problems.push(`${file} left tests out (${omitted})`);
    } else if (omitted) {
      const helper = !file || file.startsWith('../') || path.isAbsolute(file) ? 'a file outside the repository' : file;
      problems.push(`${helper}, loaded by a selected file, left tests out (${omitted})`);
    }
  }
  if (!selected.length || problems.length) {
    throw new Error(`The selected tests did not all run: ${problems.join('; ') || 'none was selected'}.`);
  }
  return [`${count(selected.length, 'file')}, ${count(tests, 'test')}`, ...excluded].join('; ');
}
