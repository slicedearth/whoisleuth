// What each command really does, beyond the first two levels of fields that the CLI contract records: nested values, unknown
// values that stay null, refused input, and results without records. Every expectation is written by hand from the input of
// the run, so it does not repeat whatever a build happens to print.
//
// The records are files beside the CLI contract records and add to them. A new command needs runs of its own here, because the
// check asks what the runs did, not whether a command has an entry.

import { createHash } from 'node:crypto';
import { constants, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseCliArguments } from '../cli/arguments.mts';
import { CLI_COMMAND_REGISTRY } from '../cli/command-reference.mts';
import { runCli } from '../cli/runner.mts';
import { parseBoundedJson } from '../packages/analysis/bounded-json.mts';
import { behaviourCollectors, NETWORK_ANSWERS, type NetworkAnswer } from './cli-behaviour-collectors.mts';
import { writeBehaviourInputs } from './cli-behaviour-inputs.mts';
import { expectedPartBreaks, readExpectedPart, resultBreaks, type ExpectedPart } from './cli-output-paths.mts';

export type CliBehaviourRun = Readonly<{
  /** The command line. A word with a file ending names a file in the folder of the run. */
  line: string;
  /** What every source answers. Without it, a run that collects anything fails. */
  network?: NetworkAnswer;
  /** An installed package repeats the run. Only for a command that no other installed check starts. */
  installed?: true;
  exit?: number;
  /** Parts of the printed JSON, as tools/cli-output-paths.mts reads them. */
  result?: readonly string[];
  /** Text that the output contains. */
  text?: readonly string[];
  /** Text from the input that neither the output nor the diagnostics may repeat. */
  never?: readonly string[];
  /** Text that the diagnostics contain. Without it, there are none. */
  error?: string;
  /** Files that the run writes, with parts of their JSON. It leaves every other file as it was. */
  saved?: Readonly<Record<string, readonly string[]>>;
}>;
export type CliBehaviourRecord = Readonly<{ release: string; runs: readonly CliBehaviourRun[] }>;
/** What a run did. `changed` names the files that it added, changed or removed, with their new text. */
export type CliBehaviourOutcome = Readonly<{ exit: number; stdout: string; stderr: string; changed: Readonly<Record<string, string | null>> }>;
export type CliBehaviourResult = Readonly<{ run: CliBehaviourRun; command: string | null; outcome: CliBehaviourOutcome; breaks: readonly string[] }>;

const FIXTURES = path.resolve(import.meta.dirname, '../test/fixtures');
const MAX_RECORD_BYTES = 512 * 1024;
const MAX_RUNS = 500;
const MAX_PARTS = 60;
export const BEHAVIOUR_TIME = '2026-11-04T00:00:00.000Z';

/** Add a line for each new record. Do not change or remove the line of a published release. */
const RECORDED: Readonly<Record<string, string>> = {
  '3.0.0': 'd1e433b32f2e3788b03b26c745deb7f02c9dfdeb1d981dcc83d83cf26f46c8db',
};
const major = (release: string) => release.split('.')[0]!;
const digestOf = (text: string) => createHash('sha256').update(text).digest('hex');
export const labelOf = ({ line, network }: CliBehaviourRun): string => `"whoisleuth ${line}"${network ? ` when its source ${{ answers: 'answers', empty: 'has no record', fails: 'fails' }[network]}` : ''}`;

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= MAX_PARTS && value.every(item => typeof item === 'string' && item.length > 0) && new Set(value).size === value.length;
/** The fields of a run and what each may hold. */
const RUN_FIELDS: Readonly<Record<string, (value: unknown) => boolean>> = {
  line: value => typeof value === 'string' && /^\S+(?: \S+)*$/u.test(value),
  network: value => NETWORK_ANSWERS.includes(value as NetworkAnswer),
  installed: value => value === true,
  exit: value => Number.isInteger(value) && value !== 0,
  result: isTextList, text: isTextList, never: isTextList,
  error: value => typeof value === 'string' && value.length > 0,
  saved: value => Boolean(value) && typeof value === 'object' && Object.values(value as object).every(isTextList),
};

/** Read one record. An expectation that cannot be checked is refused here, so it does not pass unnoticed. */
export function readBehaviourRecord(text: string): CliBehaviourRecord {
  const { release, runs, ...rest } = parseBoundedJson(text, { label: 'CLI behaviour record', maximumBytes: MAX_RECORD_BYTES }) as CliBehaviourRecord;
  if (typeof release !== 'string' || !Array.isArray(runs) || !runs.length || runs.length > MAX_RUNS || Object.keys(rest).length) throw new TypeError(`A CLI behaviour record needs a release and 1 to ${MAX_RUNS} runs.`);
  const seen = new Set<string>();
  for (const run of runs as CliBehaviourRun[]) {
    const label = labelOf(run), wrong = Object.entries(run).find(([field, value]) => !Object.hasOwn(RUN_FIELDS, field) || !RUN_FIELDS[field]!(value));
    if (!run.line || wrong) throw new TypeError(`The behaviour run ${label} has an invalid ${wrong?.[0] ?? 'line'}.`);
    if (seen.has(label)) throw new TypeError(`The behaviour run ${label} is recorded twice.`);
    if (run.installed && (run.network || run.saved || run.error || run.exit || !CLI_COMMAND_REGISTRY.some(item =>
      item.command === run.line.split(' ')[0] && item.collection.mode === 'offline'))) throw new TypeError(`The behaviour run ${label} cannot be repeated by an installed package.`);
    seen.add(label);
    [run.result ?? [], ...Object.values(run.saved ?? {})].flat().forEach(readExpectedPart);
  }
  return { release, runs };
}

/** The records that a version has to keep, oldest first. A record may already describe the next release, because a new command
 * needs its runs before the version changes. */
export function admitBehaviourRecords(version: string, texts: Readonly<Record<string, string>>, recorded: Readonly<Record<string, string>> = RECORDED, stage: 'development' | 'release' = 'development'): CliBehaviourRecord[] {
  const own = (values: Readonly<Record<string, string>>) => Object.keys(values).filter(release => major(release) === major(version));
  for (const release of own(texts)) if (!Object.hasOwn(recorded, release)) throw new TypeError(`The CLI behaviour record of ${release} is not listed. Add '${release}': '${digestOf(texts[release]!)}' to RECORDED in tools/cli-behaviour-contract.mts.`);
  const releases = own(recorded).sort((left, right) => left.localeCompare(right, 'en', { numeric: true }));
  if (!releases.length) throw new TypeError(`There is no CLI behaviour record for version ${major(version)}.`);
  return releases.map(release => {
    if (stage === 'release' && release.localeCompare(version, 'en', { numeric: true }) > 0) {
      throw new TypeError(`The CLI behaviour record of ${release} is newer than the proposed release ${version}.`);
    }
    const text = texts[release];
    if (text === undefined) throw new TypeError(`The CLI behaviour record of ${release} is missing.`);
    if (digestOf(text) !== recorded[release]) throw new TypeError(`The CLI behaviour record of ${release} was changed. Restore it if ${release} is published. A later release gets a record of its own.`);
    const record = readBehaviourRecord(text);
    if (record.release !== release) throw new TypeError(`The CLI behaviour record of ${release} is for release ${record.release}.`);
    return record;
  });
}

const recordFile = (folder: string, release: string) => path.join(folder, `cli-release-${release}`, 'behaviour.json');
export const readBehaviourFiles = (version: string, folder = FIXTURES): Record<string, string> => Object.fromEntries(readdirSync(folder).flatMap(name => {
  const release = /^cli-release-(\d+\.\d+\.\d+)$/u.exec(name)?.[1];
  return release && major(release) === major(version) && existsSync(recordFile(folder, release)) ? [[release, readFileSync(recordFile(folder, release), 'utf8')]] : [];
}));

// Running and checking.

/** The printed JSON. A result with one document on each line counts as a list. */
function parseResult(line: string, text: string): unknown {
  const rows = () => text.trim().split('\n').map(row => JSON.parse(row) as unknown);
  if (line.split(' ').includes('--jsonl')) return rows();
  try { return JSON.parse(text); } catch { return rows(); }
}
/** Whatever the output of a run does not show as expected. */
export function outputBreaks(run: CliBehaviourRun, stdout: string): string[] {
  const breaks: string[] = [];
  if (!run.result && !run.text && stdout) breaks.push('prints a result');
  if (run.result) {
    let document: unknown;
    try { document = parseResult(run.line, stdout); } catch { return ['does not print JSON']; }
    breaks.push(...resultBreaks(document, run.result));
  }
  for (const text of run.text ?? []) if (!stdout.includes(text)) breaks.push(`does not print ${JSON.stringify(text)}`);
  for (const text of run.never ?? []) if (stdout.includes(text)) breaks.push(`prints ${JSON.stringify(text)}`);
  return breaks;
}

export function outcomeBreaks(run: CliBehaviourRun, outcome: CliBehaviourOutcome): string[] {
  const { exit, stdout, stderr, changed } = outcome, saved = run.saved ?? {}, breaks: string[] = [];
  if (exit !== (run.exit ?? 0)) breaks.push(`exits ${exit}, not ${run.exit ?? 0}`);
  if (run.error ? !stderr.includes(run.error) : stderr) breaks.push(run.error ? `does not report ${JSON.stringify(run.error)}` : 'reports a problem');
  for (const text of run.never ?? []) if (stderr.includes(text)) breaks.push(`reports ${JSON.stringify(text)}`);
  for (const name of Object.keys(changed)) if (!Object.hasOwn(saved, name)) breaks.push(`changes ${name}`);
  for (const [name, parts] of Object.entries(saved)) {
    const text = changed[name];
    if (typeof text !== 'string') { breaks.push(`does not save ${name}`); continue; }
    breaks.push(...resultBreaks(JSON.parse(text), parts).map(item => `saves ${name}: ${item}`));
  }
  return [...breaks, ...outputBreaks(run, stdout)];
}

/** The words of a command line, with each file in the folder of the run. */
export const wordsOf = (line: string, directory: string): string[] => line.split(' ').map(word => /\.(?:jsonl?|txt|eml|pem)$/u.test(word) ? path.join(directory, word) : word);
function commandOf(args: readonly string[]): string | null {
  try { parseCliArguments([...args]); return args[0]!; } catch { return null; }
}
const readFiles = (directory: string) => new Map(readdirSync(directory).map(name => [name, readFileSync(path.join(directory, name), 'utf8')]));

/** Run every line here, each with its own copy of the input, so no run depends on an earlier one. */
export async function runCliBehaviours(repositoryRoot: string, runs: readonly CliBehaviourRun[], now = BEHAVIOUR_TIME): Promise<CliBehaviourResult[]> {
  const root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-cli-behaviour-')), input = path.join(root, 'input'), directory = path.join(root, 'run'), results: CliBehaviourResult[] = [];
  try {
    await mkdir(input, { mode: 0o700 });
    await writeBehaviourInputs(repositoryRoot, input);
    const before = readFiles(input);
    for (const run of runs) {
      cpSync(input, directory, { recursive: true, mode: constants.COPYFILE_FICLONE });
      const { dependencies, refused, attempted } = behaviourCollectors(repositoryRoot, now, run.network), args = wordsOf(run.line, directory);
      let stdout = '', stderr = '';
      const exit = await runCli(args, { ...dependencies, stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } }, environment: { NO_COLOR: '1' }, now: () => now });
      const after = readFiles(directory), changed = Object.fromEntries([...new Set([...before.keys(), ...after.keys()])].filter(name => before.get(name) !== after.get(name)).map(name => [name, after.get(name) ?? null]));
      const outcome = { exit, stdout, stderr, changed };
      const breaks = [...outcomeBreaks(run, outcome), ...[...new Set(refused)].map(source => `collects ${source}`)];
      if (run.network && !attempted.size) breaks.push('never asks the recorded source');
      results.push({ run, command: commandOf(args), outcome, breaks });
      rmSync(directory, { recursive: true, force: true });
    }
    return results;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

// Coverage.

const isEmpty = (value: unknown): boolean => value === null || value === false || value === 0 || value === '' || Array.isArray(value) && value.length === 0;
/** Expected values that say something about the subject, so neither a format name nor the absence of a value. */
function knownValues({ result = [], text = [], saved = {} }: CliBehaviourRun): number {
  const says = (part: ExpectedPart) => part.exact && !isEmpty(part.value) && !/(?:^|\.)(?:schema|version|schemaVersion)$/u.test(part.path);
  return [...result, ...Object.values(saved).flat()].map(readExpectedPart).filter(says).length + text.length;
}
/** Whether a run shows a failure, or an empty or unknown value where a complete run has one. Another subject alone is no other outcome. */
function endsDifferently({ run, outcome }: CliBehaviourResult, complete: CliBehaviourResult): boolean {
  if (outcome.exit !== 0) return true;
  if (!run.result || !complete.run.result) return false;
  const document = parseResult(complete.run.line, complete.outcome.stdout);
  return run.result.map(readExpectedPart).some(part => part.exact && isEmpty(part.value) && expectedPartBreaks(document, part).length > 0);
}

export type CoveredCommand = Readonly<{ command: string; collection: Readonly<{ mode: string }> }>;
/** Commands whose behaviour the runs do not show. It counts what each run did and what it expected, so an entry that only names
 * a command, its format or the same result again covers nothing. */
export function coverageBreaks(results: readonly CliBehaviourResult[], commands: readonly CoveredCommand[] = CLI_COMMAND_REGISTRY): string[] {
  return commands.flatMap(({ command, collection }) => {
    const own = results.filter(result => result.command === command && !result.breaks.length), complete = own.filter(({ run, outcome }) => outcome.exit === 0 && knownValues(run) >= 2);
    if (!complete.length) return [`${command} has no run that succeeds with two known values`];
    const missing = own.some(result => complete.some(other => other !== result && endsDifferently(result, other))) ? [] : [`${command} has no run with an empty, unknown or refused outcome`];
    const answers = collection.mode === 'offline' ? [] : NETWORK_ANSWERS.filter(answer => !own.some(({ run }) => run.network === answer));
    return [...missing, ...answers.map(answer => `${command} has no run whose source ${{ answers: 'answers', empty: 'has no record', fails: 'fails' }[answer]}`)];
  });
}

/** Run the records of this major version, and fail with everything that a script would notice. */
export async function checkCliBehaviour(repositoryRoot: string, records: readonly CliBehaviourRecord[]): Promise<readonly CliBehaviourResult[]> {
  const results = await runCliBehaviours(repositoryRoot, records.flatMap(({ runs }) => runs));
  const breaks = [...results.flatMap(({ run, breaks: found }) => found.map(text => `${labelOf(run)} ${text}`)), ...coverageBreaks(results)];
  if (breaks.length) throw new TypeError(`This build does not behave as recorded:\n- ${breaks.join('\n- ')}`);
  return results;
}
