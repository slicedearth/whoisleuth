import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArguments } from '../cli/arguments.mts';
import { CLI_COMMAND_REGISTRY, cliInvocationNetworkEffect, commandDefinition, commandHelp, VERSION } from '../cli/command-reference.mts';
import { CliUsageError } from '../cli/errors.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { runCli } from '../cli/runner.mts';
import { buildCliUpgradeReport, CLI_UPGRADE_ACTIONS, CLI_UPGRADE_CHANGES, formatCliUpgradeReport, type CliUpgradeReport } from '../cli/upgrade-report.mts';
import { CLI_UPGRADE_REPORT_SCHEMA, CLI_UPGRADE_SOURCE_RELEASES } from '../packages/contracts/cli-doctor.mts';
import { cliGrammarBreaks, commandOptionForms, readCliPublicContract, type CliGrammarContract, type CliPublicContract } from '../tools/cli-public-contract.mts';
import { createInstalledCliRunner } from '../tools/installed-cli-check.mts';
import { buildSchemaCompatibilityInventory } from '../tools/schema-compatibility.mts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
type Json = Record<string, any>;
const NOW = '2026-11-01T00:00:00.000Z';
/** What the installed release reports, and everything that is written down so far. While the next release is prepared, its
 * entries are already there and the installed release does not show them yet. */
const report = buildCliUpgradeReport('2.14.0', VERSION), written = buildCliUpgradeReport('2.14.0', '9999.0.0');
const roots: string[] = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

/** A private folder with the files that an example names, and the offline CLI run inside it. */
function workspace(files: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'whoisleuth-upgrade-report-'));
  roots.push(root);
  const path = (name: string) => join(root, name);
  const save = (name: string, value: unknown) => writeFileSync(path(name), typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 });
  for (const [name, value] of Object.entries(files)) save(name, value);
  const run = async (line: string | readonly string[], now = NOW) => {
    const words = typeof line === 'string' ? line.split(' ').slice(1) : line;
    let stdout = '', stderr = '';
    const code = await runCli(words.map(word => /\.(?:json|txt)$/u.test(word) && !word.includes('=') ? path(word) : word.replace(/^(\w+)=(\w+\.json)$/u, (_, step, name) => `${step}=${path(name)}`)), {
      now: () => now, environment: { NO_COLOR: '1' },
      stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } },
      runUnifiedLookup: async () => assert.fail('An offline example must not collect evidence.'),
    });
    return { code, stdout, stderr, json: () => JSON.parse(stdout) as Json };
  };
  return { path, save, run, read: (name: string) => readFileSync(path(name), 'utf8'), names: () => readdirSync(root).sort() };
}

// The recorded contracts, and the same facts read from this build. 2.14.0 was written down from its published sources in a
// slightly different layout.

type Recorded = Readonly<{
  release: string;
  commands: Readonly<Record<string, Readonly<{ positionals: readonly string[]; rules: readonly string[]; network?: string }>>>;
  options: CliPublicContract['options']; outputs: CliPublicContract['outputs']; exitCodes: Readonly<Record<string, number>>;
}> & CliGrammarContract;
const recorded = new Map(CLI_UPGRADE_SOURCE_RELEASES.map(release => [release, JSON.parse(fixture(`cli-release-${release}/contract.json`)) as Recorded]));
const previous = recorded.get('2.14.0')!;
const firstChanges = buildCliUpgradeReport('2.14.0', '3.0.0').changes;
const current = await readCliPublicContract();
const missing = (from: readonly string[], to: readonly string[]) => from.filter(item => !to.includes(item));

type InventoryEntry = ReturnType<typeof buildSchemaCompatibilityInventory>['entries'][number];
/** Changed files that no command reads or writes, so a CLI report has nothing to say about them. Any other change has to be
 * listed. The commands' own schema declarations cannot decide this alone: review-evidence does not declare its review formats. */
const OUTSIDE_THE_CLI: Readonly<Record<string, string>> = {
  'browser.watchlists': 'the store that the browser keeps its Watchlists in',
  'hosted.scheduled-monitor': 'the store that hosted monitoring keeps its state in',
  'export.monitor-choice-note': 'a note that only the browser saves, in builds that have it',
  'browser.case-claim-links': 'numbered selections for an exact encrypted browser handoff, not CLI selectors',
  'browser.watchlists-with-capabilities': 'an opt-in Watchlist file that only the browser reads and writes',
};
const declaredSchemas = new Set(CLI_COMMAND_REGISTRY.flatMap(({ command }) => commandDefinition(command).documentation.supportedSchemaIdentifiers));
/** The 3.0.0 record leaves out the browser and hosted stores, and has no written version for a format that no command writes. */
const changedSince = (entries: readonly InventoryEntry[], from: Recorded) => entries.filter(entry => {
  const before = from.outputs[entry.id];
  if (!before) return from.release === '2.14.0' || /^(?:cli|export|import|filesystem)\./u.test(entry.id) && !entry.owner.startsWith('tools/');
  return (before[1] ?? entry.currentVersion) !== entry.currentVersion || JSON.stringify(before[2]) !== JSON.stringify(entry.supportedVersions);
});
/** Changed formats that the report leaves out without a reason. An exception ends as soon as a command declares the format. */
const unexplained = (entries: readonly InventoryEntry[], from = previous, against = written) => changedSince(entries, from)
  .filter(entry => !against.changes.some(item => item.outputs.some(output => output.schema === entry.schema)))
  .filter(entry => !(entry.id in OUTSIDE_THE_CLI) || (entry.schema !== null && declaredSchemas.has(entry.schema)))
  .map(entry => entry.id as string);
const optionNames = (contract: CliGrammarContract, command: string) => commandOptionForms(contract, command).map(form => form.split(',')[0]!);
/** What an earlier command line would lose. A further value, a wider range or a loosened rule takes nothing away. */
const narrowed = (from: Recorded, now: CliGrammarContract = current) =>
  Object.keys(from.commands).flatMap(command => cliGrammarBreaks(command, from, now).map(text => `${command}: ${text}`));
/** Commands and options that the report does not name as added, and named ones that are not new. They are compared by name,
 * because an option that accepts more than before is still the same option. */
function unlisted(from: Recorded, against: CliUpgradeReport, now: CliGrammarContract = current) {
  const names = Object.keys(from.commands), added = missing(Object.keys(now.commands), names);
  const options = names.flatMap(command => missing(optionNames(now, command), optionNames(from, command)).map(option => `${command} ${option}`));
  const listedCommands = against.changes.filter(item => item.action === 'added' && !item.addedOptions.length).flatMap(item => item.commands as readonly string[]);
  const listedOptions = against.changes.flatMap(item => item.commands.flatMap(command => item.addedOptions.map(option => `${command} ${option}`)));
  return [...missing(added, listedCommands), ...missing(options, listedOptions), ...missing(listedCommands, added), ...missing(listedOptions, options)];
}

for (const [release, from] of recorded) describe(`CLI upgrade report against the recorded ${release} contract`, () => {
  const names = Object.keys(from.commands), against = buildCliUpgradeReport(release, '9999.0.0');

  test('lists every command and option that was added, and removes or narrows none', () => {
    assert.equal(from.release, release);
    assert.deepEqual(missing(names, Object.keys(current.commands)), against.removedCommands);
    assert.deepEqual(names.flatMap(command => missing(optionNames(from, command), optionNames(current, command))), against.removedOptions);
    assert.deepEqual(unlisted(from, against), []);
    assert.deepEqual(narrowed(from), []);
    const network = new Map<string, string>(CLI_COMMAND_REGISTRY.map(({ command }) => [command, commandDefinition(command).execution.networkEffect]));
    for (const command of names) if (from.commands[command]!.network) assert.equal(network.get(command), from.commands[command]!.network, command);
    for (const [name, status] of Object.entries(from.exitCodes)) assert.equal((EXIT_CODES as Readonly<Record<string, number>>)[name], status, name);
  });

  test('gives the exact versions of every changed CLI format and leaves out no change', () => {
    const { entries } = buildSchemaCompatibilityInventory();
    assert.deepEqual(missing(Object.keys(from.outputs), entries.map(entry => entry.id)), []);
    const changed = changedSince(entries, from);
    assert.deepEqual(unexplained(entries, from, against), []);
    // Entries of several releases can name one format. Together they lead from the recorded versions to the installed ones.
    const outputs = against.changes.flatMap(item => item.outputs);
    for (const schema of new Set(outputs.map(output => output.schema))) {
      const listed = outputs.filter(output => output.schema === schema), entry = changed.find(item => item.schema === schema), reads = new Set(listed.flatMap(output => output.readsVersions));
      assert.ok(entry, `${schema} has not changed since ${release}`);
      assert.equal(listed.at(-1)!.currentVersion, entry.currentVersion, schema);
      assert.equal(listed[0]!.previousVersion, from.outputs[entry.id]?.[1] ?? null, schema);
      if (reads.size) assert.deepEqual([...reads].sort((a, b) => a - b), [...entry.supportedVersions].sort((a, b) => a - b), schema);
    }
  });
});

describe('CLI upgrade report', () => {
  test('starts from every recorded release and from no other one', () => {
    const releases = readdirSync(new URL('./fixtures/', import.meta.url)).filter(name => name.startsWith('cli-release-')).map(name => name.slice('cli-release-'.length));
    assert.deepEqual([...CLI_UPGRADE_SOURCE_RELEASES].sort(), releases.sort());
  });

  test('adds up the changes of every release after the earlier one, up to the installed one', () => {
    // Later releases exist only here. They are out of order on purpose, and 3.10.0 is later than 3.9.0.
    const entry = (release: string) => ({ ...firstChanges.at(-1)!, id: `example-${release.replaceAll('.', '-')}`, release });
    const all = [...firstChanges, ...['3.1.0', '3.2.0', '3.10.0', '3.9.0', '4.0.0'].map(entry)];
    const releases = (from: '2.14.0' | '3.0.0', installed: string) => [...new Set(buildCliUpgradeReport(from, installed, all).changes.map(item => item.release))];
    assert.deepEqual(releases('2.14.0', '3.0.0'), ['3.0.0']);
    assert.deepEqual(releases('3.0.0', '3.0.0'), []);
    assert.deepEqual(releases('3.0.0', '3.0.7'), []);
    assert.deepEqual(releases('2.14.0', '3.1.0'), ['3.0.0', '3.1.0']);
    assert.deepEqual(releases('3.0.0', '3.1.4'), ['3.1.0']);
    assert.deepEqual(releases('3.0.0', '3.9.0'), ['3.1.0', '3.2.0', '3.9.0']);
    assert.deepEqual(releases('2.14.0', '4.0.0'), ['3.0.0', '3.1.0', '3.2.0', '3.10.0', '3.9.0', '4.0.0']);
    // A preview of a release already has its changes, and none of the next one.
    assert.deepEqual(releases('3.0.0', '3.1.0-rc.1'), ['3.1.0']);
    assert.deepEqual(buildCliUpgradeReport('2.14.0', '3.1.0', all).changes.slice(0, -1), firstChanges);
    const text = formatCliUpgradeReport(buildCliUpgradeReport('3.0.0', '3.1.0', all));
    assert.ok(text.includes('Since 3.1.0') && !text.includes('Since 3.2.0') && !text.includes('Since 3.0.0'));
  });

  test('keeps every change from 2.14.0 to 3.0.0 for scripts that are upgraded later', () => {
    assert.ok(firstChanges.length > 0);
    assert.deepEqual(firstChanges, CLI_UPGRADE_CHANGES.filter(item => item.release === '3.0.0'));
    assert.deepEqual(report.changes.slice(0, firstChanges.length), firstChanges);
  });

  // The frozen record is both the earlier release and the starting point of the later one, so these stay true in every build.
  const frozen = recorded.get('3.0.0')!;
  /** The frozen contract with one option form, positional value, rule list or default replaced. */
  type Draft = { commands: Record<string, { positionals: string[]; rules: string[]; defaults: Record<string, string> }>; options: Record<string, unknown> };
  function changedFrom(change: (draft: Draft) => void): CliGrammarContract {
    const draft = structuredClone(frozen) as unknown as Draft;
    change(draft);
    assert.notDeepEqual(draft, frozen);
    return draft as unknown as CliGrammarContract;
  }
  const reform = (option: string, change: (form: string) => string) => (draft: Draft) => {
    const forms = Object.keys(draft.options).filter(form => form.startsWith(`${option}, `));
    assert.equal(forms.length, 1, option);
    const users = draft.options[forms[0]!];
    delete draft.options[forms[0]!];
    draft.options[change(forms[0]!)] = users;
  };
  const reposition = (command: string, before: RegExp, after: string) => (draft: Draft) => {
    const { positionals } = draft.commands[command]!, index = positionals.findIndex(form => before.test(form));
    assert.ok(index >= 0, command);
    positionals[index] = positionals[index]!.replace(before, after);
  };
  const nothingListed = buildCliUpgradeReport('3.0.0', '3.1.0', []);

  const wider: Readonly<Record<string, (draft: Draft) => void>> = {
    'a further release for --upgrade-from': reform('--upgrade-from', form => `${form}|3.1.0`),
    'a higher limit for --chunk-size': reform('--chunk-size', form => form.replace(/-(\d+)$/u, '-9999')),
    'an option that may now be repeated': reform('--chunk-size', form => form.replace('once', 'repeatable')),
    'a further operation': reposition('case', /\|close-object/u, '|close-object|example'),
    'more input files': reposition('manifest', /1-129/u, '1-999'),
    'a further optional value': draft => { draft.commands.diff!.positionals.push('note, file, 0-1, argv'); },
    'a loosened rule': draft => { draft.commands.manifest!.rules = draft.commands.manifest!.rules.filter(rule => rule !== 'mutually_exclusive: --package --json'); },
  };
  for (const [name, change] of Object.entries(wider)) test(`takes ${name} neither for a removal nor for a new option`, () => {
    const now = changedFrom(change);
    assert.deepEqual(narrowed(frozen, now), []);
    assert.deepEqual(unlisted(frozen, nothingListed, now), []);
  });

  const narrower: Readonly<Record<string, readonly [(draft: Draft) => void, RegExp]>> = {
    'a release that --upgrade-from no longer accepts': [reform('--upgrade-from', form => form.replace('2.14.0|', '')), /^doctor: --upgrade-from no longer accepts 2\.14\.0$/u],
    'an exchanged release, although one was added': [reform('--upgrade-from', form => form.replace('2.14.0', '3.1.0')), /^doctor: --upgrade-from no longer accepts 2\.14\.0$/u],
    'a lower limit for --chunk-size': [reform('--chunk-size', form => form.replace(/-(\d+)$/u, '-99')), /^discover-scan: --chunk-size accepts 1-99 instead of 1-100$/u],
    'a higher minimum, although the limit was raised': [reform('--chunk-size', form => form.replace(/1-(\d+)$/u, '2-9999')), /^discover-scan: --chunk-size accepts 2-9999/u],
    'an operation that is gone': [reposition('case', /\|close-object/u, ''), /^case: value 1 no longer accepts close-object$/u],
    'fewer input files': [reposition('manifest', /1-129/u, '1-9'), /^manifest: value 1 takes 1-9 values/u],
    'a further required value': [draft => { draft.commands.diff!.positionals.push('note, file, 1-1, argv'); }, /^diff: value \d is new and required$/u],
    'a rule for options that worked together': [draft => { draft.commands.bulk!.rules.push('mutually_exclusive: --deep --checkpoint'); }, /^bulk: now refuses --checkpoint and --deep together$/u],
    'another default': [draft => { draft.commands.bulk!.defaults['--concurrency'] = '8'; }, /^bulk: without --concurrency, it now acts as 8 instead of 4$/u],
  };
  for (const [name, [change, expected]] of Object.entries(narrower)) test(`notices ${name}`, () => {
    const breaks = narrowed(frozen, changedFrom(change));
    assert.equal(breaks.length, 1, breaks.join('\n'));
    assert.match(breaks[0]!, expected);
  });

  test('does not guess a default that a record does not name', () => {
    // 2.14.0 was recorded without defaults. Rules are recorded, so a new one between earlier options still counts.
    assert.ok(Object.values(previous.commands).every(command => command.defaults === undefined));
    const now = changedFrom(draft => { draft.commands.bulk!.defaults['--concurrency'] = '8'; });
    assert.deepEqual(narrowed(previous, now), []);
    const ruled = changedFrom(draft => { draft.commands.bulk!.rules.push('required: --concurrency'); });
    assert.deepEqual(narrowed(previous, ruled), ['bulk: --concurrency is now required']);
  });

  test('notices a later addition that no entry lists', () => {
    const from = frozen, none = nothingListed;
    const now = changedFrom(draft => {
      draft.commands['example-review'] = structuredClone(draft.commands.diff!);
      draft.options['--example, flag, idempotent'] = ['diff'];
    });
    assert.deepEqual(unlisted(from, none, now), ['example-review', 'diff --example']);
    const { entries } = buildSchemaCompatibilityInventory(), like = entries.find(entry => entry.id === 'cli.doctor')!;
    assert.deepEqual(unexplained([...entries, { ...like, id: 'cli.example-review', schema: 'whoisleuth.cli.example-review' } as unknown as InventoryEntry], from, none), ['cli.example-review']);
  });

  test('accepts a new browser-only note, but no other new or changed format', () => {
    const { entries } = buildSchemaCompatibilityInventory(), like = entries.find(entry => entry.id === 'export.watchlists')!;
    const added = (id: string, schema: string) => ({ ...like, id, schema, currentVersion: 1, supportedVersions: [1] }) as InventoryEntry;
    const others = entries.filter(entry => entry.id !== 'export.monitor-choice-note');
    const withFormat = (id: string, schema: string) => unexplained([...others, added(id, schema)]);
    assert.deepEqual(withFormat('export.monitor-choice-note', 'example.browser-note'), []);
    assert.deepEqual(withFormat('export.another-note', 'example.browser-note'), ['export.another-note']);
    assert.deepEqual(withFormat('cli.another-review', 'example.review'), ['cli.another-review']);
    // The same note has to be listed once a command reads or writes it.
    const declared = 'whoisleuth.cli.lookup-timeline';
    assert.ok(declaredSchemas.has(declared));
    assert.deepEqual(withFormat('export.monitor-choice-note', declared), ['export.monitor-choice-note']);
    const newer = entries.map(entry => entry.id === 'cli.doctor' ? { ...entry, currentVersion: entry.currentVersion + 1 } as InventoryEntry : entry);
    assert.deepEqual(unexplained(newer), ['cli.doctor']);
  });

  test('names only commands, options and exit statuses that exist', () => {
    assert.equal(new Set(written.changes.map(item => item.id)).size, written.changes.length);
    const statuses = new Set<number>(Object.values(EXIT_CODES));
    for (const item of written.changes) {
      assert.match(item.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
      for (const command of item.commands) assert.ok(command in current.commands, command);
      for (const exit of item.exits) {
        assert.ok(item.commands.includes(exit.command), item.id);
        for (const status of [...exit.previous, exit.current]) assert.ok(statuses.has(status), `${item.id}: ${status}`);
        assert.ok(!exit.previous.includes(exit.current), item.id);
      }
      for (const field of ['title', 'previous', 'current', 'migration'] as const) assert.ok(item[field].trim(), `${item.id}: ${field}`);
      for (const line of item.example.commands) {
        const [program, command, ...words] = line.split(' ');
        assert.equal(program, 'whoisleuth');
        assert.equal(parseCliArguments([command!, ...words]).action, command, line);
        assert.equal(cliInvocationNetworkEffect(command as never, words), 'offline', line);
      }
    }
  });
});

describe('doctor --upgrade-from', () => {
  const doctor = (args: readonly string[]) => workspace().run(['doctor', ...args]);

  test('prints the same report every time as text and versioned JSON', async () => {
    const json = await doctor(['--upgrade-from', '2.14.0', '--json']);
    assert.equal(json.code, EXIT_CODES.SUCCESS);
    assert.equal(json.stderr, '');
    const value = json.json() as CliUpgradeReport;
    assert.equal(value.schema, CLI_UPGRADE_REPORT_SCHEMA);
    assert.equal(value.previousRelease, '2.14.0');
    assert.equal(value.installedRelease, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    assert.deepEqual(value.changes, JSON.parse(JSON.stringify(report.changes)));
    assert.equal((await workspace().run(['doctor', '--json', '--upgrade-from', '2.14.0'], '2027-01-01T00:00:00.000Z')).stdout, json.stdout);
    const text = await doctor(['--upgrade-from', '2.14.0']);
    assert.equal(text.code, EXIT_CODES.SUCCESS);
    for (const item of value.changes) {
      assert.ok(text.stdout.includes(item.title), item.id);
      for (const line of item.example.commands) assert.ok(text.stdout.includes(line), line);
      for (const output of item.outputs) assert.ok(text.stdout.includes(output.schema), output.schema);
    }
    for (const action of CLI_UPGRADE_ACTIONS) assert.ok(value.changes.some(item => item.action === action), action);
  });

  test('says so when nothing has changed since the installed release', async () => {
    // The release that was recorded last is this one, or a patch without additions followed it.
    const latest = CLI_UPGRADE_SOURCE_RELEASES.at(-1)!;
    const json = await doctor(['--upgrade-from', latest, '--json']), text = await doctor(['--upgrade-from', latest]);
    assert.deepEqual([json.code, json.stderr, text.code, text.stderr], [EXIT_CODES.SUCCESS, '', EXIT_CODES.SUCCESS, '']);
    const value = json.json() as CliUpgradeReport;
    assert.deepEqual([value.previousRelease, value.changes, value.removedCommands, value.removedOptions], [latest, [], [], []]);
    assert.ok(!text.stdout.includes('2.14.0'));
    const lines = (stdout: string) => stdout.split('\n').filter(Boolean).length;
    assert.ok(lines(text.stdout) > 0 && lines(text.stdout) < lines((await doctor(['--upgrade-from', '2.14.0'])).stdout));
  });

  test('refuses a release that was not compared and options that would run or hide something', async () => {
    const releases = ['2.13.0', '3.0.1', '9999.0.0', 'v2.14.0', 'latest', ''].map(release => ['--upgrade-from', release]);
    const mixed = [['--network'], ['--summary-json'], ['--quiet'], ['--upgrade-from', '2.14.0'], ['extra']].map(extra => ['--upgrade-from', '2.14.0', ...extra]);
    for (const args of [...releases, ['--upgrade-from'], ...mixed]) {
      assert.throws(() => parseCliArguments(['doctor', ...args]), CliUsageError, args.join(' '));
      const result = await doctor(args);
      assert.equal(result.code, EXIT_CODES.USAGE, args.join(' '));
      assert.equal(result.stdout, '');
      assert.notEqual(result.stderr, '');
    }
  });

  test('runs as its own process without network access and leaves the folder empty', async () => {
    const files = workspace(), cwd = files.path(''), executable = fileURLToPath(new URL('../bin/whoisleuth.mts', import.meta.url));
    // The runner fails when the process or a worker attempts any request.
    const { run, completed } = createInstalledCliRunner(executable, cwd);
    const value = JSON.parse(await run(['doctor', '--upgrade-from', '2.14.0', '--json'], 'report')) as CliUpgradeReport;
    assert.deepEqual(value.changes, JSON.parse(JSON.stringify(report.changes)));
    assert.equal(await run(['doctor', '--upgrade-from', '2.14.0', '--network'], 'refusal', EXIT_CODES.USAGE, /--network/u), '');
    assert.deepEqual(completed(), ['report', 'refusal']);
    assert.deepEqual(files.names(), []);
  });

  test('reads a configuration or writes a file only when a common option asks for it', async () => {
    const files = workspace(), json = ['doctor', '--upgrade-from', '2.14.0', '--json'];
    const printed = await files.run(json);
    assert.deepEqual(files.names(), []);
    const saved = await files.run([...json, '--output', 'report.json']);
    assert.equal(saved.code, EXIT_CODES.SUCCESS, saved.stderr);
    assert.equal(files.read('report.json'), printed.stdout);
    assert.deepEqual(files.names(), ['report.json']);
    assert.equal((await files.run([...json, '--output', 'report.json'])).code, EXIT_CODES.USAGE, 'an existing file is kept without --force');
    const refused = await files.run([...json, '--config', 'missing.json']);
    assert.equal(refused.code, EXIT_CODES.USAGE);
    assert.equal(refused.stdout, '');
    const boundary = commandHelp('doctor').split('Boundary:')[1]!.split('Common options:')[0]!;
    for (const option of ['--config', '--output']) assert.ok(boundary.includes(option), `the boundary explains ${option}`);
  });

  test('leaves the ordinary diagnosis as it was and is described in help and command search', async () => {
    assert.deepEqual(parseCliArguments(['doctor', '--json']), { action: 'doctor', network: false, output: 'json', quiet: false, color: true });
    const ordinary = (await doctor(['--json'])).json();
    assert.equal(ordinary.schema, 'whoisleuth.cli.doctor');
    assert.equal(ordinary.version, 1);
    assert.equal('changes' in ordinary, false);
    assert.match(commandHelp('doctor'), /--upgrade-from/u);
    for (const release of CLI_UPGRADE_SOURCE_RELEASES) assert.ok(commandHelp('doctor').includes(release));
    for (const query of ['upgrade', 'compatibility']) {
      const found = (await workspace().run(['commands', '--find', query, '--json'])).json();
      assert.ok(found.commands.some((item: Json) => item.command === 'doctor'), query);
    }
  });

  test('cannot print terminal control text from the installed release name', () => {
    const text = formatCliUpgradeReport(buildCliUpgradeReport('2.14.0', '3.0.0'));
    assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u);
  });
});

// Every example runs exactly as it is printed, with files that show what the report says about them.

const lookup = JSON.parse(fixture('cli-lookup-v3.json')) as Json;
const at = (value: Json, generatedAt: string, domain = value.registrableDomain): Json => ({ ...structuredClone(value), generatedAt, registrableDomain: domain, availability: { ...structuredClone(value.availability), domain } });
const examples = new Map(written.changes.map(item => [item.id, item.example.commands]));
const line = (id: string, index = 0) => examples.get(id)![index]!;
const tried = new Set<string>();
const example = (id: string, run: () => Promise<void>) => { tried.add(id); test(`${id} behaves as its example says`, run); };
const EARLIER = '2026-10-29T00:00:00.000Z', LATER = '2026-10-30T00:00:00.000Z';

describe('CLI upgrade report examples', () => {
  /** An evidence handoff run that reads one offline artefact, saved with the first step finished. */
  async function savedWorkflow() {
    const files = workspace({ 'lookup.json': lookup });
    files.save('evidence.json', (await files.run(['export', 'lookup.json'])).stdout);
    const started = await files.run(['workflow-run', 'evidence-handoff', 'example-review', '--select', 'verify=evidence.json', '--json', '--output', 'run.json']);
    return { files, started };
  }

  example('workflow-run-saved-run-kept', async () => {
    const { files } = await savedWorkflow();
    const saved = files.read('run.json');
    const refused = await files.run(line('workflow-run-saved-run-kept').replace(' --json', ''));
    assert.equal(refused.code, EXIT_CODES.USAGE);
    assert.equal(files.read('run.json'), saved, 'the saved workflow is untouched');
    const updated = await files.run(line('workflow-run-saved-run-kept'));
    assert.notEqual(updated.code, EXIT_CODES.USAGE, updated.stderr);
    assert.equal(JSON.parse(files.read('run.json')).schema, JSON.parse(saved).schema);
    const kept = files.read('run.json');
    await files.run(line('workflow-run-saved-run-kept', 1));
    assert.throws(() => JSON.parse(files.read('report.txt')));
    assert.equal(files.read('run.json'), kept);
    // Anything that is not a saved workflow can still be replaced.
    const again = await files.run(`${line('workflow-run-saved-run-kept', 1)} --force`);
    assert.notEqual(again.code, EXIT_CODES.USAGE, again.stderr);
  });

  example('workflow-run-failed-step-saved', async () => {
    const files = workspace({ 'lookup.json': lookup });
    files.save('evidence.json', (await files.run(['export', 'lookup.json'])).stdout);
    const failed = await files.run(['workflow-run', 'evidence-handoff', 'example-review', '--select', 'verify=evidence.json', '--select', 'package=evidence.json', '--confirm-review', 'package', '--json', '--output', 'run.json']);
    assert.notEqual(failed.code, EXIT_CODES.SUCCESS);
    assert.equal(JSON.parse(files.read('run.json')).state, 'step_failed');
    const saved = files.read('run.json'), preview = await files.run(line('workflow-run-failed-step-saved'));
    assert.equal(preview.code, EXIT_CODES.SUCCESS, preview.stderr);
    assert.ok(preview.json().steps.some((step: Json) => step.state === 'retryable_failure'));
    assert.equal(files.read('run.json'), saved);
  });

  example('watchlist-version', async () => {
    const input = JSON.parse(fixture('brand-candidate-workflow/candidate-watch-input-v1.json')) as Json;
    const files = workspace({ 'selection.json': { ...input, watchlists: JSON.parse(fixture('cli-release-2.14.0/watchlists-v7.json')), selection: { ...input.selection, name: 'Second review' } } });
    const exported = await files.run(line('watchlist-version'));
    assert.equal(exported.code, EXIT_CODES.SUCCESS, exported.stderr);
    assert.equal(exported.json().version, 9);
    for (const list of Object.values<Json>(exported.json().watchlists)) { assert.ok('domains' in list); assert.equal('results' in list, false); }
  });

  /** A plan and the version 1 state that 2.14.0 wrote for it. */
  const monitoring = () => workspace({
    'plan.json': { schema: 'whoisleuth.monitoring-plan.input', version: 2, watchlists: JSON.parse(fixture('cli-release-2.14.0/watchlists-v7.json')), purpose: 'registration', intervalHours: 24 },
    'monitor-state.json': fixture('cli-release-2.14.0/monitor-state-v1.json'),
  });

  example('monitor-state-version', async () => {
    const files = monitoring(), before = files.read('monitor-state.json');
    assert.equal(JSON.parse(before).version, 1);
    const preview = await files.run(line('monitor-state-version'), '2026-11-04T00:00:00.000Z');
    assert.equal(preview.code, EXIT_CODES.SUCCESS, preview.stderr);
    assert.equal(files.read('monitor-state.json'), before);
  });

  example('monitor-review', async () => {
    const files = monitoring(), before = files.read('monitor-state.json');
    const review = await files.run(line('monitor-review'), '2026-11-04T00:00:00.000Z');
    assert.equal(review.code, EXIT_CODES.SUCCESS, review.stderr);
    assert.equal(review.json().waitingChanges, 1);
    assert.equal(files.read('monitor-state.json'), before);
    // Recording the review is what saves the newer format.
    const recorded = await files.run(['monitor-review', 'monitor-state.json', '--acknowledge', review.json().reviewCode, '--json'], '2026-11-04T00:00:00.000Z');
    assert.equal(recorded.code, EXIT_CODES.SUCCESS, recorded.stderr);
    assert.equal(JSON.parse(files.read('monitor-state.json')).version, 2);
  });

  const observedAt = '2026-10-31T00:00:00.000Z', servers = ['ns1.example.test', 'ns2.example.test'];
  const nameservers = (version: number, state: string) => ({
    schema: 'whoisleuth.nameserver-preflight.input', version, domain: 'example.test', intendedNameservers: servers,
    observations: servers.map((nameserver, index) => ({ nameserver, state: index ? state : 'observed', source: 'supplied record', observedAt, addresses: [`8.8.${index}.8`], authoritative: true, servedNameservers: servers, soaPrimary: servers[0], soaSerial: 1 })),
  });

  example('nameserver-review-version', async () => {
    const files = workspace({ 'nameservers.json': nameservers(1, 'partial') });
    const reviewed = await files.run(line('nameserver-review-version')), value = reviewed.json();
    assert.equal(reviewed.code, EXIT_CODES.SUCCESS, reviewed.stderr);
    assert.deepEqual([value.version, value.result.version], [1, 2]);
    assert.ok(value.result.dependencies);
    assert.equal(value.result.rows.find((row: Json) => row.observationState === 'partial').addressState, 'unknown');
    files.save('nameservers.json', nameservers(2, 'observed'));
    assert.equal((await files.run(line('nameserver-review-version'))).code, EXIT_CODES.USAGE, 'the input is still version 1');
  });

  example('reopenable-json', async () => {
    // test/cli-lookup-evidence-replay.test.mts covers a Lookup that is too large to open again.
    const ordinary = workspace({ 'lookup.json': lookup });
    assert.equal((await ordinary.run(line('reopenable-json'))).code, EXIT_CODES.SUCCESS);
    assert.equal((await ordinary.run(line('reopenable-json', 1))).code, EXIT_CODES.SUCCESS);
  });

  example('domain-feed-selector-exit', async () => {
    const files = workspace({ 'feed.txt': 'www.example.test\n' });
    const refused = await files.run(line('domain-feed-selector-exit').replace('term:example', 'term:ab'));
    assert.equal(refused.code, EXIT_CODES.USAGE);
    assert.equal(refused.stdout, '');
    const corrected = await files.run(line('domain-feed-selector-exit'));
    assert.equal(corrected.code, EXIT_CODES.SUCCESS, corrected.stderr);
  });

  example('evidence-registration-mismatch', async () => {
    const files = workspace({ 'lookup.json': lookup });
    const evidence = JSON.parse((await files.run(['export', 'lookup.json'])).stdout) as Json;
    files.save('evidence.json', evidence);
    assert.equal((await files.run(line('evidence-registration-mismatch'))).code, EXIT_CODES.SUCCESS);
    const mismatched = { ...evidence, query: { ...evidence.query, submitted: 'other.example', inputHostname: 'other.example', registrableDomain: 'other.example' } };
    files.save('evidence.json', mismatched);
    assert.equal((await files.run(line('evidence-registration-mismatch'))).code, EXIT_CODES.LOOKUP_FAILED);
    assert.equal((await files.run(['view', 'evidence.json', '--json'])).code, EXIT_CODES.USAGE);
    // An earlier export without observations of a host still opens, and only its decision is withheld.
    const earlier = JSON.parse(fixture('lookup-evidence-v30-negative-whois.json')) as Json;
    files.save('evidence.json', { ...earlier, query: { ...earlier.query, submitted: 'other.example', inputHostname: 'other.example', registrableDomain: 'other.example' } });
    const withheld = await files.run(['view', 'evidence.json', '--json']);
    assert.equal(withheld.code, EXIT_CODES.SUCCESS, withheld.stderr);
    assert.equal(withheld.json().replay.availability, 'unknown');
    assert.equal((await files.run(line('evidence-registration-mismatch'))).code, EXIT_CODES.SUCCESS);
  });

  example('risk-calibrate-providers', async () => {
    const dataset = JSON.parse(fixture('risk-calibration-dataset-v3.json')) as Json, [first] = dataset.records;
    const withTarget = (value: string) => ({ ...dataset, records: [{ ...first, evidence: { ...first.evidence, threatIntelligence: { providers: [{
      provider: { id: 'urlhaus_host' }, state: 'success', observation: { observedAt: '2026-10-01T00:00:00Z' }, findings: [{ category: 'phishing', lastObservedAt: '2026-10-01T00:00:00Z' }],
      target: { type: 'domain', exposure: 'registrable_domain', value } }] } } }, ...dataset.records.slice(1)] });
    const files = workspace({ 'calibration.json': withTarget('other.example') });
    assert.equal((await files.run(line('risk-calibrate-providers'))).code, EXIT_CODES.USAGE);
    files.save('calibration.json', withTarget('example.test'));
    const corrected = await files.run(line('risk-calibrate-providers'));
    assert.equal(corrected.code, EXIT_CODES.SUCCESS, corrected.stderr);
  });

  example('domain-spelling', async () => {
    const files = workspace({ 'earlier.json': at(lookup, EARLIER), 'later.json': at(lookup, LATER, 'EXAMPLE.TEST.') });
    for (const text of [line('domain-spelling'), 'whoisleuth diff earlier.json later.json --json', 'whoisleuth reconcile earlier.json later.json --json']) {
      const compared = await files.run(text);
      assert.equal(compared.code, EXIT_CODES.SUCCESS, `${text}: ${compared.stderr}`);
    }
    const deep = workspace({ 'earlier.json': { ...at(lookup, EARLIER), mode: 'deep' }, 'later.json': { ...at(lookup, LATER, 'EXAMPLE.TEST'), mode: 'deep' } });
    assert.equal((await deep.run('whoisleuth page-compare earlier.json later.json --json')).code, EXIT_CODES.USAGE);
  });

  example('dns-answer-time', async () => {
    const answered = (generatedAt: string, dnsAt: string, priority: number) => {
      const value = { ...at(lookup, generatedAt), mode: 'deep' } as Json, query = { status: 'success', detail: 'records' };
      Object.assign(value.availability, { hasMx: true, hasNullMx: false, dns: { status: 'success', source: 'dns', observedAt: dnsAt,
        records: { a: ['192.0.2.1'], aaaa: [], ns: [], mx: [{ priority, exchange: 'mx.example' }] }, diagnostics: { a: query, mx: query } } });
      return value;
    };
    const files = workspace({ 'earlier.json': answered(EARLIER, EARLIER, 10), 'later.json': answered(LATER, '2026-10-31T00:00:00.000Z', 20) });
    const mail = async () => { const result = await files.run(line('dns-answer-time')); assert.equal(result.code, EXIT_CODES.SUCCESS, result.stderr); return result.json().comparison.rows.find((row: Json) => row.id === 'dns-mx').state; };
    assert.equal(await mail(), 'unavailable');
    files.save('later.json', answered(LATER, LATER, 20));
    assert.equal(await mail(), 'different');
  });

  example('uninspected-page-values', async () => {
    const files = workspace({ 'lookup.json': { ...lookup, availability: { ...lookup.availability, hasPasswordField: null } } });
    const viewed = await files.run(line('uninspected-page-values'));
    assert.equal(viewed.code, EXIT_CODES.SUCCESS, viewed.stderr);
    assert.equal(viewed.json().availability.hasPasswordField, null);
  });

  example('registrar-abuse-contact', async () => {
    const routing = [{ kind: 'registrar', label: 'Example Registrar', emails: ['abuse@registrar.example'] }];
    const files = workspace({ 'lookup.json': { ...lookup, registryInsights: { ...lookup.registryInsights, abuseRouting: routing } } });
    const viewed = await files.run(line('registrar-abuse-contact'));
    assert.equal(viewed.code, EXIT_CODES.SUCCESS, viewed.stderr);
    assert.deepEqual(viewed.json().registryInsights.abuseRouting.map((item: Json) => item.kind), ['registrar']);
  });

  example('posture-incomplete-evidence', async () => {
    const planned = await workspace().run(line('posture-incomplete-evidence'));
    assert.equal(planned.code, EXIT_CODES.SUCCESS, planned.stderr);
    assert.ok(planned.json().steps.some((step: Json) => step.command === 'posture'));
  });

  example('discover-scan-baseline', async () => {
    const files = workspace(), planned = await files.run(line('discover-scan-baseline'));
    assert.equal(planned.code, EXIT_CODES.SUCCESS, planned.stderr);
    assert.equal(planned.json().networkRequestsMade, false);
    assert.deepEqual(files.names(), []);
  });

  example('portfolio-overdue-days', async () => {
    const portfolio = (hours: number) => ({ schema: 'whoisleuth.domain-portfolio.input', version: 1, portfolioLabel: 'Example', assets: [{
      domain: 'one.example', criticality: 'standard', registrar: 'Example Registrar', registrarAccount: 'Example account', expiresAt: new Date(Date.parse(NOW) + hours * 3_600_000).toISOString(),
      autoRenew: true, dnsProviders: [], mailProviders: [], certificateProviders: [], recoveryDomains: [], reviewedAt: NOW }] });
    const files = workspace();
    for (const [hours, days] of [[-36, -2], [-12, -1], [36, 2]] as const) {
      files.save('portfolio.json', portfolio(hours));
      const reviewed = await files.run(line('portfolio-overdue-days'));
      assert.equal(reviewed.code, EXIT_CODES.SUCCESS, reviewed.stderr);
      assert.equal(reviewed.json().result.renewalQueue[0].daysUntilExpiry, days, String(hours));
    }
  });

  example('command-search', async () => {
    const found = await workspace().run(line('command-search'));
    assert.equal(found.code, EXIT_CODES.SUCCESS);
    assert.ok(found.json().commands.some((item: Json) => item.command === 'registrar-route'));
    assert.equal(found.json().commands.length, 3);
  });

  example('timeline-field', async () => {
    const files = workspace({ 'earlier.json': at(lookup, EARLIER), 'later.json': at(lookup, LATER) });
    const field = await files.run(line('timeline-field')), ordinary = await files.run(line('timeline-field').replace(' --field registrar', ''));
    assert.equal(field.code, EXIT_CODES.SUCCESS, field.stderr);
    assert.equal(field.json().schema, 'whoisleuth.cli.field-history');
    assert.notEqual(ordinary.json().schema, field.json().schema);
  });

  example('doctor-upgrade-from', async () => {
    const files = workspace(), shown = await files.run(line('doctor-upgrade-from'));
    assert.equal(shown.json().changes.length, report.changes.length);
    assert.deepEqual(files.names(), []);
  });

  test('covers every entry', () => assert.deepEqual([...tried].sort(), written.changes.map(item => item.id).sort()));
});
