#!/usr/bin/env node
// What a script can depend on in the CLI: commands, options with their defaults, accepted command lines, requests, file
// formats, printed fields and exit statuses. It is read from the real registry, parser and commands and compared with the
// record that a release left behind. Help text, terminal wording and internal names are not part of it.
// tools/cli-contract-package-check.mts repeats the runs with an installed package and adds what commands do with files.
//
// The comparison accepts new commands, optional options, further values, wider ranges, further readable versions and new
// formats. It reports anything that refuses an existing command line or changes what it means, so such a change needs an
// option of its own, or the next major version. A record is never rewritten. A later release that adds something gets a
// record of its own beside the earlier ones, and every build is compared with all of them. While a release is prepared, an
// addition may still be unrecorded. A release may not: tools/release-version-check.mts runs --release, and it also compares
// the record files with the ones that each release tag holds.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { admitBehaviourRecords, checkCliBehaviour, readBehaviourFiles } from './cli-behaviour-contract.mts';
import { parseCliArguments } from '../cli/arguments.mts';
import { CLI_COMMAND_REGISTRY, CLI_META_ACTIONS, cliInvocationNetworkEffect, commandDefinition, VERSION } from '../cli/command-reference.mts';
import { CliUsageError } from '../cli/errors.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { runCli } from '../cli/runner.mts';
import { parseBoundedJson } from '../packages/analysis/bounded-json.mts';
import type { CliGrammarConstraint, CliOptionSpec, CliPositionalSpec } from '../packages/contracts/cli-grammar.mts';
import { runBreaks, runContractExamples, writeContractInputs, type CliRunContract } from './cli-contract-runs.mts';
import type { RunInstalledCli } from './installed-cli-check.mts';
import { cliContractRecordPath, RELEASE_FIXTURES_PATH } from './release-version-contract.mts';
import { buildSchemaCompatibilityInventory } from './schema-compatibility.mts';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(REPOSITORY_ROOT, RELEASE_FIXTURES_PATH);
const MAX_RECORD_BYTES = 512 * 1024;

export type CliCommandContract = Readonly<{
  positionals: readonly string[];
  rules: readonly string[];
  /** The shortest command line that is accepted, without the program name. */
  example: readonly string[];
  requests: 'offline' | 'network';
  /** Single options that change `requests`. */
  requestOptions: readonly string[];
  /** For each option that has one, the value that means the same as leaving the option out. */
  defaults: Readonly<Record<string, string>>;
  /** Accepted command lines for options and operations that need more than the example. */
  uses: Readonly<Record<string, readonly string[]>>;
}>;
/** Which commands accept one form of an option. */
type OptionUsers = 'all' | readonly string[] | Readonly<{ except: readonly string[] }>;
/** The schema, the version that commands write, and the versions that they read. No command writes a format whose version is null. */
export type CliFormatContract = readonly [schema: string | null, writes: number | null, reads: readonly number[]];
export type CliPublicContract = Readonly<{
  release: string;
  commands: Readonly<Record<string, CliCommandContract>>;
  options: Readonly<Record<string, OptionUsers>>;
  meta: readonly string[];
  outputs: Readonly<Record<string, CliFormatContract>>;
  runs: Readonly<Record<string, CliRunContract>>;
  exitCodes: Readonly<Record<string, number>>;
}>;

// Forms: one short line for each option, positional value and rule, so that a record stays readable.

const rangeForm = (value: CliOptionSpec['integerRanges'][number]) => `${value.minimum}-${value.maximum}${value.whenOptionPresent ? ` with ${value.whenOptionPresent}` : ''}`;
export const optionForm = (value: CliOptionSpec): string => [value.option, value.valueKind, value.occurrence, ...(value.values.length ? [value.values.join('|')] : []),
  ...(value.integerRanges.length ? [value.integerRanges.map(rangeForm).join('; ')] : []), ...(value.acceptsOptionLikeValue ? ['option-like value'] : [])].join(', ');
export const positionalForm = (value: CliPositionalSpec): string => [value.name, value.valueKind, `${value.minimum}-${value.maximum}`, value.inputSource, ...(value.values.length ? [value.values.join('|')] : []),
  ...(value.requiredWhenOptions.length ? [`required with ${value.requiredWhenOptions.join(' ')}`] : [])].join(', ');
export function ruleForm(value: CliGrammarConstraint): string {
  if ('options' in value) return `${value.kind}: ${value.options.join(' ')}`;
  if ('requiredOptions' in value) return `${value.option} ${value.kind}: ${value.requiredOptions.join(' ')}`;
  return `${value.option}${'value' in value && value.value ? ` ${value.value}` : ''} ${value.kind}: ${value.excludedOptions.join(' ')}`;
}
/** The option forms of one command in a record. */
export const commandOptionForms = (contract: Pick<CliPublicContract, 'options'>, command: string): string[] => Object.entries(contract.options)
  .filter(([, users]) => users === 'all' || ('except' in users ? !users.except.includes(command) : users.includes(command))).map(([form]) => form);

type Range = Readonly<{ minimum: number; maximum: number; when: string }>;
interface Option { option: string; kind: string; occurrence: string; values: readonly string[]; ranges: readonly Range[]; optionLike: boolean }
interface Position { name: string; kind: string; minimum: number; maximum: number; source: string; values: readonly string[]; requiredWith: readonly string[] }

/** Kinds whose accepted values are listed. */
const hasValues = (kind: string) => kind === 'enum' || kind === 'policy_list';

function readOption(form: string): Option {
  const [option, kind, occurrence, ...rest] = form.split(', ') as [string, string, string, ...string[]], optionLike = rest.at(-1) === 'option-like value';
  if (optionLike) rest.pop();
  return { option, kind, occurrence, optionLike, values: hasValues(kind) && rest[0] ? rest[0].split('|') : [], ranges: kind === 'integer' && rest[0] ? rest[0].split('; ').map(text => {
    const [numbers, when = ''] = text.split(' with ') as [string, string?], [minimum, maximum] = numbers.split('-').map(Number) as [number, number];
    return { minimum, maximum, when };
  }) : [] };
}
function readPosition(form: string): Position {
  const [name, kind, count, source, ...rest] = form.split(', ') as [string, string, string, string, ...string[]], [minimum, maximum] = count.split('-').map(Number) as [number, number];
  const last = rest.at(-1), required = last?.startsWith('required with ') ? last.slice('required with '.length).split(' ') : [];
  return { name, kind, minimum, maximum, source, values: kind === 'enum' && rest[0] ? rest[0].split('|') : [], requiredWith: required };
}

// Accepted command lines. The parser decides; nothing here is taken from help text.

type Parse = (argv: readonly string[]) => unknown;
const parsedLines = new Map<string, unknown>();
/** What the real parser makes of a command line, or null when it refuses it. Many comparisons ask for the same line. */
const parseCurrent: Parse = argv => {
  const line = argv.join('\0');
  if (!parsedLines.has(line)) {
    try { parsedLines.set(line, parseCliArguments([...argv])); } catch (cause) { if (!(cause instanceof CliUsageError)) throw cause; parsedLines.set(line, null); }
  }
  return parsedLines.get(line);
};
const requestsCurrent = (argv: readonly string[]) => cliInvocationNetworkEffect(argv[0] as (typeof CLI_COMMAND_REGISTRY)[number]['command'], argv.slice(1));

const DIGEST = 'a'.repeat(64);
/** Values that some option or position accepts, the plainest first. */
const TEXTS = ['example', 'example.test', 'host:example.test', 'verify=evidence.json', 'verify:1=collect', '2026-11-01T00:00:00.000Z', '12h', `sha256:${DIGEST}`, DIGEST, '192.0.2.1', 'https://example.test/'];
const FILES = ['192.0.2.53', 'folder'];
const optionSamples = ({ option, kind, values, ranges }: Option): readonly string[] => kind === 'enum' ? values : kind === 'policy_list' ? [values.join(',')] : kind === 'integer' ? [String(ranges[0]!.minimum)]
  : kind === 'file' ? [`${option.slice(2)}.json`, ...FILES] : TEXTS;
const withOption = (argv: readonly string[], option: Option): string[][] => option.kind === 'flag' ? [[...argv, option.option]] : optionSamples(option).map(value => [...argv, option.option, value]);

/** Command lines that an option or operation needs and its grammar cannot tell. A record keeps them, so only a new record reads these. */
const LINES: Readonly<Record<string, string>> = {
  case: 'show cases.json', 'workflow-plan': 'domain-triage example.test', mcp: 'source.json --preview',
  'certificate-editions': 'current.json --previous earlier.json --source-cache cache.json',
  'certificate-editions --source-edition': `current.json --previous earlier.json --source-edition edition.json --source-digest sha256:${DIGEST}`,
  'certificate-editions --source-digest': `current.json --previous earlier.json --source-edition edition.json --source-digest sha256:${DIGEST}`,
  'case open': 'open --domain example.test --output cases.json', 'case note': 'note cases.json --text Reviewed --output updated.json', 'case compare': 'compare cases.json --input later.json',
  ...Object.fromEntries(['pin', 'link', 'withdraw-link', 'assess', 'recheck', 'incident-link', 'action', 'action-event', 'recheck-question', 'close-object']
    .map(operation => [`case ${operation}`, `${operation} cases.json --input change.json --output updated.json`])),
  ...Object.fromEntries(['--title', '--new-incident'].map(option => [`case ${option}`, 'open --domain example.test --title Review --new-incident --output cases.json'])),
  'case --text': 'note cases.json --text Reviewed --output updated.json', 'case --note-file': 'note cases.json --note-file note.txt --output updated.json',
  'case --input': 'compare cases.json --input later.json', 'case --show-values': 'compare cases.json --input later.json --show-values', 'case --browse': 'compare cases.json --input later.json --browse',
  'case --receipt-digest': `compare cases.json --input later.json --receipt-digest ${DIGEST}`,
  ...Object.fromEntries(['--manifest-entry', '--passphrase-file'].map(option => [`case ${option}`,
    `compare first.wlep --input later.json --manifest-entry artifact-1 --receipt-digest ${DIGEST} --passphrase-file passphrase.txt`])),
  ...Object.fromEntries(['--comparison-receipt-digest', '--comparison-manifest-entry', '--comparison-passphrase-file'].map(option => [`case ${option}`,
    `compare first.zip --input later.wlep --manifest-entry artifact-1 --receipt-digest ${DIGEST} --comparison-manifest-entry artifact-1 --comparison-receipt-digest ${DIGEST} --comparison-passphrase-file passphrase.txt`])),
  'workflow-plan --list': '--list', 'workflow-plan --explain': '--explain domain-triage', 'domain-feed watch-input': 'watch-input nrd7 feed.json context.json --select host:example.test',
  'manifest --bagit': 'evidence.json --workflow example --package --output package.zip --bagit',
  'manifest --passphrase-file': 'evidence.json --workflow example --package --output package.zip --passphrase-file passphrase.txt',
  'lookup --browse': 'example.test --browse', 'lookup --save-lookup': 'example.test --browse --save-lookup folder',
  'lookup --source-digest': `example.test --deep --source-edition edition.json --source-digest sha256:${DIGEST}`,
  'verify-artifact --package': 'package.zip --package', 'verify-artifact --bagit': 'package.zip --package --bagit', 'verify-artifact --pick-claim': 'package.zip --package --pick-claim',
  'verify-artifact --claim-pin': 'package.zip --package --claim-pin claim --claim-file claim.json', 'verify-artifact --claim-file': 'package.zip --package --claim-pin claim --claim-file claim.json',
  'review-evidence --require-intended': 'intended.json --against-lookup lookup.json --check-intended mx --require-intended mx',
  ...Object.fromEntries(['--anchor-ca', '--anchor-ca-sha256', '--anchor-signature'].map(option => [`review-evidence ${option}`,
    `evidence.json --anchor-at 2026-11-01T00:00:00.000Z --anchor-signature anchor.p7s --anchor-ca ca.pem --anchor-ca-sha256 ${DIGEST}`])),
  'indicator-set impact': 'impact rules.txt --inventory known.json', 'indicator-set --inventory': 'impact rules.txt --inventory known.json', 'indicator-set --previous': 'impact rules.txt --inventory known.json --previous earlier.json',
  'monitor-tick --events': 'plan.json --state state.json --approve-network --events',
  'mcp --stdio': 'source.json --stdio --allow-model-disclosure', 'mcp --allow-model-disclosure': 'source.json --stdio --allow-model-disclosure', 'mcp --preview-summary': 'source.json --preview-summary',
};

function chosen(command: string, name: string, lines: readonly (readonly string[])[]): string[] {
  const written = LINES[name ? `${command} ${name}` : command], all = [...written ? [[command, ...written.split(' ')]] : [], ...lines];
  const found = all.find(argv => parseCurrent(argv));
  if (!found) throw new TypeError(`No accepted command line was found for "${command}${name ? ` ${name}` : ''}". Add one to LINES in tools/cli-public-contract.mts.`);
  return [...found];
}

/** The value of an option that changes nothing, found by comparing what the parser returns. */
function defaultValue(argv: readonly string[], option: Option): string | null {
  const start = argv.lastIndexOf(option.option), before = [...argv.slice(0, start), ...argv.slice(start + (option.kind === 'flag' ? 1 : 2))], left = parseCurrent(before);
  if (!left) return null;
  if (option.kind === 'flag') return isDeepStrictEqual(parseCurrent(argv), left) ? 'on' : null;
  if (option.kind === 'file' || option.kind === 'policy_list') return null;
  const found = new Set<string>(option.values);
  const collect = (value: unknown): void => {
    if (typeof value === 'string' || typeof value === 'number') found.add(String(value));
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(left);
  return [...found].find(value => value && isDeepStrictEqual(parseCurrent([...before, option.option, value]), left)) ?? null;
}

/** Options that are read before the parser, so a command line for them is checked by running it. */
const readEarly = (option: string, options: readonly Option[]) => option === '--help' || option === '--config'
  || (option === '--profile' && options.some(item => item.option === '--config'));

function readCommand(command: (typeof CLI_COMMAND_REGISTRY)[number]['command']): CliCommandContract {
  const { grammar } = commandDefinition(command), positions = grammar.positionals.map(positionalForm).map(readPosition), options = grammar.options.map(optionForm).map(readOption);
  const named = (name: string) => options.find(option => option.option === name)!;
  let shortest: string[][] = [[command, ...positions.flatMap(({ name, kind, minimum, values }) => Array.from({ length: minimum }, (_, index) => kind === 'file' ? `${name}-${index + 1}.json` : values[0] ?? 'example.test'))]];
  for (const rule of grammar.constraints) if (rule.kind === 'required') for (const option of rule.options) shortest = shortest.flatMap(argv => withOption(argv, named(option)));
  const example = chosen(command, '', shortest), requests = requestsCurrent(example), defaults: Record<string, string> = {}, uses: Record<string, readonly string[]> = {}, requestOptions: string[] = [];
  for (const [index, { values }] of positions.entries()) for (const value of values) {
    const line = [...example];
    line.splice(index + 1, line[index + 1]?.startsWith('--') === false ? 1 : 0, value);
    if (!parseCurrent(line)) uses[value] = chosen(command, value, []);
  }
  for (const option of options) {
    if (readEarly(option.option, options)) continue;
    let lines: readonly string[][] = [example];
    for (const rule of grammar.constraints) if ((rule.kind === 'requires_all' || rule.kind === 'requires_any') && rule.option === option.option) {
      for (const other of rule.kind === 'requires_all' ? rule.requiredOptions : rule.requiredOptions.slice(0, 1)) if (!example.includes(other)) lines = lines.flatMap(argv => withOption(argv, named(other)));
    }
    const line = example.includes(option.option) ? example : chosen(command, option.option, [example, ...lines].flatMap(argv => withOption(argv, option)));
    if (!isDeepStrictEqual(line, simpleLine(example, option))) uses[option.option] = line;
    const value = defaultValue(line, option);
    if (value !== null) defaults[option.option] = value;
    for (const { when } of option.ranges) {
      const other = when ? defaultValue([...example, when, option.option, String(option.ranges[0]!.minimum)], option) : null;
      if (other !== null) defaults[`${option.option} with ${when}`] = other;
    }
    if (requestsCurrent(line) !== requests) requestOptions.push(option.option);
  }
  return { positionals: grammar.positionals.map(positionalForm), rules: grammar.constraints.map(ruleForm), example, requests, requestOptions, defaults, uses };
}
/** The command line that a record leaves out, because its example and the form of the option give it. */
const simpleLine = (example: readonly string[], option: Option): readonly string[] => example.includes(option.option) ? example : withOption(example, option)[0]!;

/** Reports that maintainers make about this repository. No command writes them. */
const isMaintainerReport = ({ owner }: Readonly<{ owner: string }>) => owner.startsWith('tools/');

/** Run a command inside this process, at a fixed time and with a saved answer in place of the collector. */
const runHere: RunInstalledCli = async (args, label, expectedExitCode = 0, expectedDiagnostics) => {
  let stdout = '', stderr = '';
  const saved = JSON.parse(readFileSync(path.join(FIXTURES, 'cli-lookup-v3.json'), 'utf8'));
  const refuse = () => { throw new Error('A contract run must not use the network.'); };
  const code = await runCli([...args], {
    stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } },
    environment: { NO_COLOR: '1' }, now: () => '2026-11-04T00:00:00.000Z',
    runUnifiedLookup: async target => ({ rdap: saved.rdap, whois: saved.whois, availability: { ...saved.availability, domain: target.value }, diagnostics: saved.diagnostics }),
    safeFetch: refuse, resolvePublicAddresses: refuse, whoisQuery: refuse, fetchHomepage: refuse, collectTlsIntelligence: refuse,
  });
  if (code !== expectedExitCode) throw new TypeError(`The ${label} run exited with ${code}, not ${expectedExitCode}.`);
  if (expectedDiagnostics ? !expectedDiagnostics.test(stderr) : stderr) throw new TypeError(`The ${label} run wrote unexpected diagnostics.`);
  return stdout;
};
async function readRuns(): Promise<CliPublicContract['runs']> {
  const directory = mkdtempSync(path.join(tmpdir(), 'whoisleuth-cli-contract-'));
  try {
    await writeContractInputs(REPOSITORY_ROOT, directory);
    return await runContractExamples(directory, runHere);
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

type InventoryEntry = ReturnType<typeof buildSchemaCompatibilityInventory>['entries'][number];
/** Whether a command writes a format. Case files are declared under the name of the saved collection. */
function isWritten({ id, kind, schema }: InventoryEntry, commandFormats: ReadonlySet<string | null>): boolean {
  return kind !== 'export' || commandFormats.has(schema) || id === 'export.cases' && commandFormats.has('whoisleuth.case-export');
}
/** The formats that the inventory already declares for the CLI and its files. */
function readFormats(entries: readonly InventoryEntry[], commandFormats: ReadonlySet<string | null>): Record<string, CliFormatContract> {
  const published = entries.filter(entry => /^(?:cli|export|import|filesystem)\./u.test(entry.id) && !isMaintainerReport(entry));
  return Object.fromEntries(published.map(entry => [entry.id, [entry.schema, isWritten(entry, commandFormats) ? entry.currentVersion : null, entry.supportedVersions]]));
}

/** The contract of this build. */
export async function readCliPublicContract(): Promise<CliPublicContract> {
  const registry = CLI_COMMAND_REGISTRY.map(({ command }) => command), forms = new Map<string, string[]>();
  for (const command of registry) for (const form of commandDefinition(command).grammar.options.map(optionForm)) forms.set(form, [...forms.get(form) ?? [], command]);
  const declared = new Set<string | null>(registry.flatMap(command => commandDefinition(command).documentation.supportedSchemaIdentifiers));
  return {
    release: VERSION,
    commands: Object.fromEntries(registry.map(command => [command, readCommand(command)])),
    options: Object.fromEntries([...forms].sort(([left], [right]) => left < right ? -1 : 1).map(([form, users]) => {
      const others = registry.filter(command => !users.includes(command));
      return [form, !others.length ? 'all' : others.length < users.length ? { except: others } : users];
    })),
    meta: CLI_META_ACTIONS.flatMap(action => action.aliases),
    outputs: readFormats(buildSchemaCompatibilityInventory().entries, declared),
    runs: await readRuns(),
    exitCodes: EXIT_CODES,
  };
}

// Comparison.

/** What the rules of a command refuse, in a form that does not depend on how the rules are grouped. */
function refusals(rules: readonly string[]) {
  const required = new Set<string>(), excluded = new Set<string>(), needs = new Set<string>(), needsAny = new Map<string, Set<string>>();
  const pair = (left: string, right: string) => excluded.add([left, right].sort().join(' and '));
  for (const rule of rules) {
    const [head, list] = rule.split(': ') as [string, string], words = head.split(' '), kind = words.pop()!, subject = words.join(' '), options = list.split(' ');
    if (kind === 'required') options.forEach(option => required.add(option));
    else if (kind === 'mutually_exclusive') options.forEach((left, index) => options.slice(index + 1).forEach(right => pair(left, right)));
    else if (kind === 'excludes_all' || kind === 'value_excludes') options.forEach(option => pair(subject, option));
    else if (kind === 'requires_all') options.forEach(option => needs.add(`${subject} ${option}`));
    else if (kind === 'requires_any') needsAny.set(subject, new Set(options));
    else throw new TypeError(`Unknown grammar rule: ${rule}`);
  }
  return { required, excluded, needs, needsAny };
}

/** `known` holds the options of the recorded command. A range that applies only with a newer option concerns no earlier command line. */
function optionBreaks(before: Option, after: Option, known: ReadonlySet<string>): string[] {
  const breaks: string[] = [], widened = before.kind === 'enum' && after.kind === 'text';
  if (before.kind !== after.kind && !widened) breaks.push(`takes ${after.kind} instead of ${before.kind}`);
  const dropped = hasValues(after.kind) ? before.values.filter(value => !after.values.includes(value)) : [];
  if (dropped.length) breaks.push(`no longer accepts ${dropped.join(', ')}`);
  if (before.occurrence !== after.occurrence && before.occurrence !== 'once') breaks.push(`is ${after.occurrence} instead of ${before.occurrence}`);
  if (before.optionLike && !after.optionLike) breaks.push('no longer accepts a value that starts with a dash');
  for (const when of new Set(['', ...before.ranges, ...after.ranges].map(range => typeof range === 'string' ? range : range.when))) {
    if (when && !known.has(when)) continue;
    const range = (ranges: readonly Range[]) => ranges.find(item => item.when === when) ?? ranges.find(item => !item.when), old = range(before.ranges), now = range(after.ranges);
    if (old && now && (now.minimum > old.minimum || now.maximum < old.maximum)) breaks.push(`accepts ${now.minimum}-${now.maximum} instead of ${old.minimum}-${old.maximum}${when ? ` with ${when}` : ''}`);
  }
  return breaks;
}

function positionBreaks(before: Position, after: Position | undefined, options: ReadonlySet<string>): string[] {
  if (!after) return ['is gone'];
  const breaks: string[] = [], dropped = after.kind === 'enum' ? before.values.filter(value => !after.values.includes(value)) : [];
  if (before.kind !== after.kind && !(before.kind === 'enum' && after.kind === 'text')) breaks.push(`takes ${after.kind} instead of ${before.kind}`);
  if (dropped.length) breaks.push(`no longer accepts ${dropped.join(', ')}`);
  if (after.minimum > before.minimum || after.maximum < before.maximum) breaks.push(`takes ${after.minimum}-${after.maximum} values instead of ${before.minimum}-${before.maximum}`);
  if (before.source === 'argv_or_stdin' && after.source !== before.source) breaks.push('no longer reads standard input');
  for (const option of after.requiredWith) if (options.has(option) && !before.requiredWith.includes(option)) breaks.push(`is now required with ${option}`);
  return breaks;
}

/** The parser of the build that a record is compared with. */
export type CliContractParser = Readonly<{ parse: Parse; requests: (argv: readonly string[]) => string }>;
export const CURRENT_PARSER: CliContractParser = { parse: parseCurrent, requests: requestsCurrent };

/** The part of a contract that the grammar alone decides. The 2.14.0 record names no defaults. They are unknown there, so they are not compared. */
export type CliGrammarContract = Readonly<{
  commands: Readonly<Record<string, Pick<CliCommandContract, 'positionals' | 'rules'> & Partial<Pick<CliCommandContract, 'defaults'>>>>;
  options: CliPublicContract['options'];
}>;

/** What the grammar of one command no longer accepts, or now takes differently. Wider values, ranges and counts are no break. */
export function cliGrammarBreaks(command: string, baseline: CliGrammarContract, current: CliGrammarContract): string[] {
  const before = baseline.commands[command]!, after = current.commands[command];
  if (!after) return ['is gone'];
  const breaks: string[] = [], options = commandOptionForms(baseline, command).map(readOption), known = new Set(options.map(option => option.option));
  const now = new Map(commandOptionForms(current, command).map(readOption).map(option => [option.option, option]));
  for (const option of options) {
    const found = now.get(option.option);
    breaks.push(...(found ? optionBreaks(option, found, known) : ['is gone']).map(text => `${option.option} ${text}`));
  }
  const positions = before.positionals.map(readPosition), nowPositions = after.positionals.map(readPosition);
  positions.forEach((position, index) => breaks.push(...positionBreaks(position, nowPositions[index], known).map(text => `value ${index + 1} ${text}`)));
  nowPositions.slice(positions.length).forEach((position, index) => { if (position.minimum) breaks.push(`value ${positions.length + index + 1} is new and required`); });

  const old = refusals(before.rules), rules = refusals(after.rules), isKnown = (name: string) => known.has(name.split(' ')[0]!);
  for (const option of rules.required) if (!old.required.has(option)) breaks.push(`${option} is now required`);
  for (const pair of rules.excluded) if (!old.excluded.has(pair) && pair.split(' and ').every(isKnown)
    && !old.excluded.has(pair.split(' and ').map(name => name.split(' ')[0]!).sort().join(' and '))) breaks.push(`now refuses ${pair} together`);
  for (const need of rules.needs) if (!old.needs.has(need) && isKnown(need)) breaks.push(`${need.replace(' ', ' now needs ')}`);
  for (const [option, any] of rules.needsAny) {
    const earlier = old.needsAny.get(option);
    if (isKnown(option) && ![...any].some(other => old.needs.has(`${option} ${other}`)) && !(earlier && [...earlier].every(other => any.has(other)))) breaks.push(`${option} now needs ${[...any].join(' or ')}`);
  }
  if (before.defaults && after.defaults) for (const name of new Set([...Object.keys(before.defaults), ...Object.keys(after.defaults)])) {
    const value = before.defaults[name], next = after.defaults[name];
    if (name.split(' with ').every(option => known.has(option)) && value !== next) breaks.push(`without ${name}, it now acts as ${next ?? 'something else'} instead of ${value ?? 'before'}`);
  }
  return breaks;
}

function commandBreaks(command: string, baseline: CliPublicContract, current: CliPublicContract, parser: CliContractParser | null): string[] {
  const breaks = cliGrammarBreaks(command, baseline, current);
  if (!parser || !current.commands[command]) return breaks;
  // The grammar gave the breaks above. The parser has rules of its own, so it also reads every recorded command line.
  const before = baseline.commands[command]!, options = commandOptionForms(baseline, command).map(readOption);
  const lines = new Map<string, readonly string[]>([['', before.example], ...Object.entries(before.uses)]);
  for (const option of options) if (!lines.has(option.option) && !readEarly(option.option, options)) lines.set(option.option, simpleLine(before.example, option));
  for (const [name, line] of lines) {
    if (!parser.parse(line)) { breaks.push(`refuses "whoisleuth ${line.join(' ')}"`); continue; }
    const other = before.requests === 'offline' ? 'network' : 'offline', expected = before.requestOptions.includes(name) ? other : before.requests;
    if (parser.requests(line) !== expected) breaks.push(`"whoisleuth ${line.join(' ')}" is now ${parser.requests(line)}, not ${expected}`);
  }
  return breaks;
}

/** Everything that can stop or change a command line, or a reader of its output, that worked with the recorded release.
 * Without a parser, only the two contracts are compared. */
export function cliContractBreaks(baseline: CliPublicContract, current: CliPublicContract, parser: CliContractParser | null = CURRENT_PARSER): string[] {
  const breaks = Object.keys(baseline.commands).flatMap(command => commandBreaks(command, baseline, current, parser).map(text => `${command}: ${text}`));
  for (const alias of baseline.meta) if (!current.meta.includes(alias)) breaks.push(`${alias} is gone`);
  for (const [name, code] of Object.entries(baseline.exitCodes)) if (current.exitCodes[name] !== code) breaks.push(`exit status ${name} is ${current.exitCodes[name] ?? 'gone'}, not ${code}`);
  for (const [id, [schema, writes, reads]] of Object.entries(baseline.outputs)) {
    const found = current.outputs[id] ?? Object.values(current.outputs).find(output => schema !== null && output[0] === schema), name = schema ?? id;
    if (!found) { breaks.push(`${name} is gone`); continue; }
    if (found[0] !== schema) breaks.push(`${name} is now ${found[0]}`);
    if (writes !== null && found[1] !== writes) breaks.push(`${name} is written as version ${found[1]}, not ${writes}`);
    const dropped = reads.filter(version => !found[2].includes(version));
    if (dropped.length) breaks.push(`${name} version ${dropped.join(', ')} can no longer be read`);
  }
  for (const [name, run] of Object.entries(baseline.runs)) breaks.push(...runBreaks(name, run, current.runs[name]));
  return breaks;
}

// Records. Each one is a file beside the other release fixtures, listed here with the digest of its text.

/** Add a line for each new record. Do not change or remove one. */
const RECORDED: Readonly<Record<string, string>> = {
  '3.0.0': 'ca07dc7641c1c2a8a41c5085528db2fbf4b0f3d51482001db044fc0520dce857',
};
const FINAL_RELEASE = /^\d+\.\d+\.\d+$/u;
const major = (release: string) => release.split('.')[0]!;
const isLater = (left: string, right: string) => left.localeCompare(right, 'en', { numeric: true }) > 0;
const digestOf = (text: string) => createHash('sha256').update(text).digest('hex');
const parseRecord = (text: string) => parseBoundedJson(text, { label: 'CLI contract record', maximumBytes: MAX_RECORD_BYTES }) as CliPublicContract;

/** The records that a version has to keep, oldest first. `texts` holds the files that were found and `recorded` their digests. */
export function admitContractRecords(version: string, texts: Readonly<Record<string, string>>, recorded: Readonly<Record<string, string>> = RECORDED): CliPublicContract[] {
  const own = (values: Readonly<Record<string, string>>) => Object.keys(values).filter(release => major(release) === major(version));
  const first = `${major(version)}.0.0`, expected = [...new Set([first, ...own(recorded)])];
  for (const release of own(texts)) if (!(release in recorded)) throw new TypeError(`The CLI contract record of ${release} is not listed. Add '${release}': '${digestOf(texts[release]!)}' to RECORDED in tools/cli-public-contract.mts.`);
  return expected.sort((left, right) => isLater(left, right) ? 1 : -1).map(release => {
    const text = texts[release];
    if (text === undefined || !(release in recorded)) throw new TypeError(`The CLI contract record of ${release} is missing.`);
    if (digestOf(text) !== recorded[release]) throw new TypeError(`The CLI contract record of ${release} was changed. Restore it. A later release gets a record of its own.`);
    const record = parseRecord(text);
    if (record.release !== release) throw new TypeError(`The CLI contract record of ${release} is for release ${record.release}.`);
    if (isLater(release, version.split('-')[0]!)) throw new TypeError(`The CLI contract record of ${release} is later than this build, ${version}.`);
    return record;
  });
}

/** What a contract offers that an earlier one did not, as the breaks that going back to the earlier one would cause.
 * A further example run shows more, but adds nothing. */
export const cliContractAdditions = (current: CliPublicContract, earlier: CliPublicContract): string[] =>
  cliContractBreaks(current, { ...earlier, runs: { ...current.runs, ...earlier.runs } }, null);
const listed = (heading: string, items: readonly string[]) => `${heading}\n- ${items.join('\n- ')}\n`;
const additionList = (earlier: CliPublicContract, additions: readonly string[]) => listed(`Without them, as in the record of ${earlier.release}:`, additions);

function assertKept(current: CliPublicContract, records: readonly CliPublicContract[], parser: CliContractParser): void {
  const breaks = records.flatMap(record => cliContractBreaks(record, current, parser).map(text => `${record.release}: ${text}`));
  if (breaks.length) throw new TypeError(`${listed('This build breaks the published CLI contract:', breaks)}Keep the earlier behaviour and add an option for the new one. docs/cli.md explains the rules.`);
}

/** `development` lets the version that was recorded last gain something, until the next version is chosen. `release` does not,
 * because the record of a release has to hold everything that the release offers. */
export type CliContractStage = 'development' | 'release';

/** Fails when a build breaks any record, or when it adds something that no record would protect afterwards. */
export function assertCliPublicContract(current: CliPublicContract, records: readonly CliPublicContract[], parser = CURRENT_PARSER, stage: CliContractStage = 'development'): void {
  const latest = records.at(-1);
  if (!latest) throw new TypeError('There is no CLI contract record to compare with.');
  assertKept(current, records, parser);
  const additions = cliContractAdditions(current, latest);
  if (!additions.length) return;
  if (current.release !== latest.release) {
    throw new TypeError(`${current.release} adds to the CLI contract of ${latest.release}. ${additionList(latest, additions)}Record it with node tools/cli-public-contract.mts --record, so that later releases keep it.`);
  }
  if (stage === 'release') {
    throw new TypeError(`This build adds to the CLI contract that is already recorded for ${latest.release}. ${additionList(latest, additions)}A record is not rewritten. Give the additions a later version and a record of its own. docs/releasing.md explains how.`);
  }
}

/** The text of the record for a new release. The first one starts a major version. Any other has to keep every earlier
 * record and add something, so a release without additions, such as a patch, gets none. */
export function newContractRecord(current: CliPublicContract, records: readonly CliPublicContract[], parser = CURRENT_PARSER): string {
  const { release } = current, latest = records.at(-1);
  if (!FINAL_RELEASE.test(release)) throw new TypeError(`${release} is not a final version, so it is not recorded.`);
  if (records.some(record => record.release === release)) throw new TypeError(`${release} is already recorded. A record is not rewritten.`);
  if (!latest) {
    if (release !== `${major(release)}.0.0`) throw new TypeError(`The CLI contract record of ${major(release)}.0.0 is missing.`);
  } else {
    if (!isLater(release, latest.release)) throw new TypeError(`${release} is not later than ${latest.release}, which is already recorded.`);
    assertKept(current, records, parser);
    if (!cliContractAdditions(current, latest).length) throw new TypeError(`${release} adds nothing to the CLI contract of ${latest.release}, so it needs no record.`);
  }
  return serialise(current);
}

const recordFile = (folder: string, release: string) => path.join(folder, cliContractRecordPath(release));
/** The record files of one major version. */
export const readContractFiles = (version = VERSION, folder = FIXTURES): Record<string, string> => Object.fromEntries(readdirSync(folder).flatMap(name => {
  const release = /^cli-release-(\d+\.\d+\.\d+)$/u.exec(name)?.[1];
  return release && major(release) === major(version) && existsSync(recordFile(folder, release)) ? [[release, readFileSync(recordFile(folder, release), 'utf8')]] : [];
}));

/** Save the record of a new release beside the earlier ones, and return the line that lists it. No file is ever replaced. */
export function writeContractRecord(current: CliPublicContract, folder = FIXTURES, recorded = RECORDED, parser = CURRENT_PARSER): string {
  const { release } = current, files = readContractFiles(release, folder);
  // A listed release whose file is gone is lost history, not a new major version, so the list counts as well as the files.
  const started = [...Object.keys(files), ...Object.keys(recorded)].some(known => major(known) === major(release));
  const text = newContractRecord(current, started ? admitContractRecords(release, files, recorded) : [], parser), file = recordFile(folder, release);
  // Added after the record, the release itself would be one more value of that option, which the record does not hold.
  if (!commandOptionForms(current, 'doctor').map(readOption).some(({ option, values }) => option === '--upgrade-from' && values.includes(release))) {
    throw new TypeError(`doctor --upgrade-from does not accept ${release} yet. Add it to CLI_UPGRADE_SOURCE_RELEASES in packages/contracts/cli-doctor.mts before you record ${release}.`);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, { flag: 'wx' });
  return `  '${release}': '${digestOf(text)}',`;
}

/** One line for each command, option, format and run. */
function serialise({ commands, options, outputs, runs, ...rest }: CliPublicContract): string {
  const block = (value: object) => `{\n${Object.entries(value).map(([key, item]) => `    ${JSON.stringify(key)}: ${JSON.stringify(item)}`).join(',\n')}\n  }`;
  const { release, ...last } = rest;
  return `{\n  "release": ${JSON.stringify(release)},\n  "commands": ${block(commands)},\n  "options": ${block(options)},\n  "outputs": ${block(outputs)},\n  "runs": ${block(runs)},\n${Object.entries(last).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')}\n}\n`;
}

/** Compare this build with every record of its major version. It needs no Git history, so it also runs in a shallow checkout. */
export async function checkCliPublicContract(stage: CliContractStage = 'development'): Promise<string> {
  const current = await readCliPublicContract(), records = admitContractRecords(VERSION, readContractFiles()), latest = records.at(-1)!;
  assertCliPublicContract(current, records, CURRENT_PARSER, stage);
  const examples = await checkCliBehaviour(REPOSITORY_ROOT, admitBehaviourRecords(VERSION, readBehaviourFiles(VERSION), undefined, stage));
  const additions = cliContractAdditions(current, latest);
  return `Checked ${examples.length} behavioural examples. This build keeps the CLI contract of ${records.map(record => record.release).join(', ')}.${additions.length
    ? ` It also adds to it, and a release needs a record of that. ${additionList(latest, additions).trimEnd()}` : ''}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  if (rest.length || !['--check', '--release', '--record'].includes(mode!)) throw new TypeError('Use --check, --release before a release, or --record for a new release that adds to the contract.');
  if (mode === '--release') {
    // The release check prints this message, so it is written without a stack.
    try { process.stdout.write(`${await checkCliPublicContract('release')}\n`); } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : 'The CLI contract could not be checked.'}\n`);
      process.exitCode = 2;
    }
  } else if (mode === '--check') process.stdout.write(`${await checkCliPublicContract()}\n`);
  else process.stdout.write(`Recorded the CLI contract of ${VERSION}. Review the new file, then add this line to RECORDED in tools/cli-public-contract.mts:\n${writeContractRecord(await readCliPublicContract())}\n`);
}
