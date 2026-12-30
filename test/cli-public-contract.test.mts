// The published CLI contract: what the comparison refuses, what it accepts, and how a later release is recorded.
// Later releases exist only in memory here. The repository holds records of real releases.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCliArguments } from '../cli/arguments.mts';
import { admitContractRecords, assertCliPublicContract, cliContractAdditions, cliContractBreaks, CURRENT_PARSER, newContractRecord, readCliPublicContract, readContractFiles, writeContractRecord, type CliPublicContract } from '../tools/cli-public-contract.mts';

type Mutable<T> = T extends readonly (infer Item)[] ? Mutable<Item>[] : T extends object ? { -readonly [Key in keyof T]: Mutable<T[Key]> } : T;
type Draft = Omit<Mutable<CliPublicContract>, 'options' | 'outputs'> & { options: Record<string, unknown>; outputs: Record<string, [string | null, number | null, number[]]> };
const RECORD = new URL('./fixtures/cli-release-3.0.0/contract.json', import.meta.url);
const firstText = readFileSync(RECORD, 'utf8'), first = JSON.parse(firstText) as CliPublicContract, current = await readCliPublicContract();

/** A changed copy. Every change has to take effect, so that no probe passes by doing nothing. */
function changed(from: CliPublicContract, change: (draft: Draft) => void): CliPublicContract {
  const draft = structuredClone(from) as unknown as Draft;
  change(draft);
  assert.notDeepEqual(draft, from);
  return draft as unknown as CliPublicContract;
}
/** Replace one option form for every command that uses it. */
const reform = (before: string, after: string | null) => (draft: Draft) => {
  assert.ok(before in draft.options, before);
  if (after) { assert.ok(!(after in draft.options), after); draft.options[after] = draft.options[before]; }
  delete draft.options[before];
};
/** Replace text in the only positional value or rule of a command that contains it. */
const reword = (command: string, list: 'positionals' | 'rules', before: string, after: string) => (draft: Draft) => {
  const items = draft.commands[command]![list], index = items.findIndex(item => item.includes(before));
  assert.ok(index >= 0, before);
  items[index] = items[index]!.replace(before, after);
};
const rule = (command: string, text: string) => (draft: Draft) => { draft.commands[command]!.rules.push(text); };
const formOf = (option: string) => {
  const forms = Object.keys(first.options).filter(form => form.startsWith(`${option}, `));
  assert.equal(forms.length, 1, option);
  return forms[0]!;
};

describe('published CLI contract', () => {
  test('holds for this build', () => {
    assert.deepEqual(cliContractBreaks(first, current), []);
    assertCliPublicContract(current, admitContractRecords(current.release, readContractFiles()));
  });

  test('describes real behaviour of the parser, not only its grammar', () => {
    // Written by hand, so a mistake in the reader cannot confirm itself.
    const bulk = parseCliArguments(['bulk']) as unknown as Record<string, unknown>, deep = parseCliArguments(['bulk', '--deep']) as unknown as Record<string, unknown>;
    assert.deepEqual([bulk.concurrency, deep.concurrency], [4, 2]);
    assert.deepEqual([first.commands.bulk!.defaults['--concurrency'], first.commands.bulk!.defaults['--concurrency with --deep']], ['4', '2']);
    assert.deepEqual([first.commands.lookup!.requests, first.commands.lookup!.requestOptions], ['network', ['--plan']]);
    assert.deepEqual([first.commands['monitor-tick']!.requests, first.commands['monitor-tick']!.requestOptions], ['offline', ['--approve-network', '--events']]);
    assert.deepEqual(first.outputs['export.watchlists'], ['whoisleuth.watchlists', 9, [2, 3, 4, 5, 6, 7, 8, 9]]);
    assert.deepEqual(first.exitCodes, { SUCCESS: 0, USAGE: 2, LOOKUP_FAILED: 3, PARTIAL_FAILURE: 4, INTERNAL_ERROR: 70, CANCELLED: 130 });
  });

  const breaking: Record<string, [(draft: Draft) => void, RegExp]> = {
    'a removed command': [draft => { delete draft.commands.diff; }, /^diff: is gone$/u],
    'a removed option': [reform(formOf('--checkpoint'), null), /: --checkpoint is gone$/u],
    'an option without its value': [reform(formOf('--checkpoint'), '--checkpoint, flag, idempotent'), /--checkpoint takes flag instead of file/u],
    'an option that may be given only once': [reform('--select, text, repeatable', '--select, text, once'), /^monitor-review: --select is once instead of repeatable$/u],
    'a dropped option value': [draft => { const form = formOf('--preset'); reform(form, form.replace(/\|[a-z_]+$/u, ''))(draft); }, /--preset no longer accepts/u],
    'a dropped failure policy': [draft => { const form = Object.keys(draft.options).find(item => item.startsWith('--fail-on,') && item.includes('|'))!; reform(form, form.replace(/\|[a-z-]+$/u, ''))(draft); }, /--fail-on no longer accepts/u],
    'a lower limit': [draft => { const form = Object.keys(draft.options).find(item => item.startsWith('--chunk-size,'))!; reform(form, form.replace(/-(\d+)$/u, '-2'))(draft); }, /--chunk-size accepts/u],
    'a command that no longer reads standard input': [reword('bulk', 'positionals', 'argv_or_stdin', 'argv'), /^bulk: value 1 no longer reads standard input$/u],
    'an optional value that is now required': [reword('bulk', 'positionals', '0-1', '1-1'), /^bulk: value 1 takes 1-1 values instead of 0-1$/u],
    'a dropped operation': [reword('case', 'positionals', '|close-object', ''), /^case: value 1 no longer accepts close-object$/u],
    'a further required value': [draft => { draft.commands.diff!.positionals.push('note, file, 1-1, argv'); }, /^diff: value \d is new and required$/u],
    'a required option': [rule('bulk', 'required: --checkpoint'), /^bulk: --checkpoint is now required$/u],
    'options that no longer work together': [rule('bulk', 'mutually_exclusive: --deep --checkpoint'), /^bulk: now refuses --checkpoint and --deep together$/u],
    'an option that needs another one': [rule('bulk', '--checkpoint requires_all: --jsonl'), /^bulk: --checkpoint now needs --jsonl$/u],
    'a changed default': [draft => { draft.commands.bulk!.defaults['--concurrency'] = '8'; }, /^bulk: without --concurrency, it now acts as 8 instead of 4$/u],
    'a changed conditional default': [draft => { draft.commands.bulk!.defaults['--concurrency with --deep'] = '4'; }, /^bulk: without --concurrency with --deep/u],
    'a lost default': [draft => { delete draft.commands.discover!.defaults['--preset']; }, /^discover: without --preset/u],
    'a missing alias': [draft => { draft.meta = draft.meta.filter(alias => alias !== '-h'); }, /^-h is gone$/u],
    'a changed exit status': [draft => { draft.exitCodes.PARTIAL_FAILURE = 5; }, /^exit status PARTIAL_FAILURE is 5, not 4$/u],
    'a newer version written by default': [draft => { draft.outputs['cli.lookup']![1] = 4; draft.outputs['cli.lookup']![2].push(4); }, /^whoisleuth\.cli\.lookup is written as version 4, not 3$/u],
    'an input version that is no longer read': [draft => { draft.outputs['export.watchlists']![2].shift(); }, /^whoisleuth\.watchlists version 2 can no longer be read$/u],
    'a printed field that is gone': [draft => { const { fields } = draft.runs.Lookup!; fields.splice(fields.indexOf('availability.state string'), 1); }, /^"whoisleuth lookup example\.test --json" no longer prints availability\.state$/u],
    'a printed field of another type': [draft => { const { fields } = draft.runs.Lookup!; fields[fields.indexOf('availability.state string')] = 'availability.state object'; }, /prints availability\.state as object, not string$/u],
    'a printed version that no other part of the contract names': [draft => { const { fields } = draft.runs['nameserver review']!; fields[fields.indexOf('result.version = 2')] = 'result.version = 3'; }, /prints result\.version as 3, not 2$/u],
    'a moved CSV column': [draft => { const { fields } = draft.runs['Bulk table']!; fields[0] = 'columns[0] = index'; }, /prints columns\[0\] as index, not query$/u],
    'another exit status of a command': [draft => { draft.runs['missing file']!.exit = 3; }, /^"whoisleuth view missing\.json --json" exits 3, not 2$/u],
    'a dropped example run': [draft => { delete draft.runs.Lookup; }, /^the run "Lookup" is gone$/u],
    'a renamed format': [draft => { draft.outputs['cli.lookup']![0] = 'example.lookup'; }, /whoisleuth\.cli\.lookup is now example\.lookup/u],
  };
  for (const [name, [change, expected]] of Object.entries(breaking)) test(`refuses ${name}`, () => {
    const breaks = cliContractBreaks(first, changed(first, change));
    assert.ok(breaks.some(text => expected.test(text)), breaks.join('\n'));
  });

  test('accepts a range and a default that apply only with a new option', () => {
    const form = Object.keys(first.options).find(item => item.startsWith('--concurrency,') && item.includes(' with --deep'))!;
    const next = changed(first, draft => {
      draft.options['--example, flag, idempotent'] = ['bulk'];
      reform(form, `${form}; 1-1 with --example`)(draft);
      draft.commands.bulk!.defaults['--concurrency with --example'] = '1';
    });
    assert.deepEqual(cliContractBreaks(first, next, null), []);
    assert.ok(cliContractAdditions(next, first).includes('bulk: --example is gone'));
    // The same change for an option that scripts already use is a break.
    const known = changed(first, draft => { reform(form, `${form}; 1-1 with --checkpoint`)(draft); draft.commands.bulk!.defaults['--concurrency with --checkpoint'] = '1'; });
    const breaks = cliContractBreaks(first, known, null);
    assert.ok(breaks.some(text => /^bulk: --concurrency accepts 1-1 .* with --checkpoint$/u.test(text)), breaks.join('\n'));
    assert.ok(breaks.some(text => /^bulk: without --concurrency with --checkpoint/u.test(text)), breaks.join('\n'));
  });

  test('fails the check with every break and the way out of it', () => {
    const next = changed(first, draft => { delete draft.commands.diff; draft.exitCodes.USAGE = 1; });
    assert.throws(() => assertCliPublicContract(next, [first]), /3\.0\.0: diff: is gone\n- 3\.0\.0: exit status USAGE is 1, not 2\n[\s\S]*docs\/cli\.md/u);
  });

  test('refuses a command line that the parser rejects or sends to the network, whatever the grammar says', () => {
    const { requests } = CURRENT_PARSER;
    const refusing = cliContractBreaks(first, first, { parse: argv => argv.includes('--checkpoint') ? null : {}, requests });
    assert.ok(refusing.some(text => text.startsWith('bulk: refuses "whoisleuth bulk --checkpoint ')), refusing.join('\n'));
    const collecting = cliContractBreaks(first, first, { parse: () => ({}), requests: argv => argv[0] === 'diff' ? 'network' : requests(argv) });
    assert.ok(collecting.length > 0 && collecting.every(text => /^diff: "whoisleuth diff .*" is now network, not offline$/u.test(text)), collecting.join('\n'));
  });
});

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const digests = (texts: Record<string, string>) => Object.fromEntries(Object.entries(texts).map(([release, text]) => [release, digest(text)]));
const as = (release: string, from: CliPublicContract = first) => ({ ...from, release });

/** Let doctor start a report from one more release. */
const reportFrom = (release: string) => (draft: Draft) => {
  const form = Object.keys(draft.options).find(item => item.startsWith('--upgrade-from,'))!;
  reform(form, `${form}|${release}`)(draft);
};
/** A release that only adds: a command, an option with a rule of its own, a value, a wider range, a readable version, a
 * printed field and a last CSV column. It also loosens an option that existed. */
const extend = (draft: Draft) => {
  reportFrom('3.1.0')(draft);
  draft.commands['example-review'] = { positionals: ['source, file, 1-1, argv'], rules: [], example: ['example-review', 'source-1.json'], requests: 'offline', requestOptions: [], defaults: {}, uses: {} };
  draft.options['--example, flag, idempotent'] = ['bulk', 'example-review'];
  draft.commands.bulk!.rules.push('--example excludes_all: --checkpoint', '--example requires_all: --deep');
  draft.commands.bulk!.uses['--example'] = ['bulk', '--deep', '--example'];
  const form = Object.keys(draft.options).find(item => item.startsWith('--chunk-size,'))!;
  reform(form, form.replace(/-(\d+)$/u, '-9999'))(draft);
  reword('case', 'positionals', '|close-object', '|close-object|example')(draft);
  reform('--checkpoint, file, once', '--checkpoint, file, repeatable')(draft);
  draft.outputs['export.watchlists']![2].push(10);
  draft.runs.Lookup!.fields.push('availability.example string');
  draft.runs['Bulk table']!.fields.push('columns[14] = example');
  draft.outputs['cli.example-review'] = ['whoisleuth.cli.example-review', 1, [1]];
};
const later = as('3.1.0', changed(first, extend));
/** The parser of that later release. It accepts everything that this build accepts, and the additions. */
const laterParser = {
  parse: (argv: readonly string[]) => argv[0] === 'example-review' || argv.includes('--example') ? {} : CURRENT_PARSER.parse(argv),
  requests: (argv: readonly string[]) => argv[0] === 'example-review' ? 'offline' : CURRENT_PARSER.requests(argv),
};

test('the compatibility check of this repository fails when the build breaks the contract', { timeout: 60_000 }, async () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
  const [program, ...args] = scripts['compatibility:check']!.split(' ');
  assert.equal(program, 'node');
  // A build whose partial failures exit with another status, made without changing a file.
  const hook = `import { registerHooks } from 'node:module'; registerHooks({ load(url, context, next) { const loaded = next(url, context);
    return url.endsWith('/cli/exit-codes.mts') ? { ...loaded, source: String(loaded.source).replace('PARTIAL_FAILURE: 4', 'PARTIAL_FAILURE: 5') } : loaded; } });`;
  const run = (...options: string[]) => new Promise<{ code: unknown; stdout: string; stderr: string }>(resolve => execFile(process.execPath, [...options, ...args],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), timeout: 50_000 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
  const [kept, broken] = await Promise.all([run(), run('--import', `data:text/javascript,${encodeURIComponent(hook)}`)]);
  assert.deepEqual([kept.code, kept.stdout.includes('CLI contract of 3.0.0')], [0, true], kept.stderr);
  assert.equal(broken.code, 1);
  assert.match(broken.stderr, /exit(?:ed|s)?(?: status PARTIAL_FAILURE is| with) 5, not 4/u);
});

test('a build with an unrecorded addition passes the check of a contribution, but not that of a release', { timeout: 60_000 }, async () => {
  // One more exit status, made without changing a file.
  const hook = `import { registerHooks } from 'node:module'; registerHooks({ load(url, context, next) { const loaded = next(url, context);
    return url.endsWith('/cli/exit-codes.mts') ? { ...loaded, source: String(loaded.source).replace('PARTIAL_FAILURE: 4', 'PARTIAL_FAILURE: 4, EXAMPLE_ADDITION: 99') } : loaded; } });`;
  const run = (mode: string) => new Promise<{ code: unknown; stdout: string; stderr: string }>(resolve => execFile(process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(hook)}`, 'tools/cli-public-contract.mts', mode],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), timeout: 50_000 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
  const [contribution, release] = await Promise.all([run('--check'), run('--release')]);
  // Once a later version is chosen, a contribution has to record its additions as well.
  const isRecorded = admitContractRecords(current.release, readContractFiles()).at(-1)!.release === current.release;
  assert.equal(contribution.code, isRecorded ? 0 : 1, contribution.stderr);
  assert.match(contribution.stdout + contribution.stderr, /EXAMPLE_ADDITION/u);
  assert.deepEqual([release.code, release.stdout], [2, '']);
  assert.match(release.stderr, /EXAMPLE_ADDITION/u);
  assert.doesNotMatch(release.stderr, /^\s+at /mu);
});

test('the release check still loads without installed packages, although it shares a module with the contract check', { timeout: 60_000 }, async () => {
  const refuseInstalled = "import { registerHooks } from 'node:module'; registerHooks({ resolve(name, context, next) { const found = next(name, context);"
    + " if (found.url.includes('/node_modules/')) throw new Error('loads an installed package: ' + name); return found; } });";
  const load = (file: string) => new Promise<string>(resolve => execFile(process.execPath,
    ['--no-warnings', '--input-type=module', '--eval', `${refuseInstalled} await import(${JSON.stringify(new URL(file, import.meta.url).href)}); console.log('loaded');`],
    { timeout: 50_000 }, (_error, stdout, stderr) => resolve(stdout + stderr)));
  const [release, contract] = await Promise.all([load('../tools/release-version-check.mts'), load('../tools/cli-public-contract.mts')]);
  assert.equal(release, 'loaded\n');
  assert.match(contract, /loads an installed package/u);
});

describe('recording a later release', () => {
  test('accepts additions and keeps the earlier record beside the new one', () => {
    assert.deepEqual(cliContractBreaks(first, later, laterParser), []);
    const text = newContractRecord(later, [first], laterParser), texts = { '3.0.0': firstText, '3.1.0': text };
    assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(later)));
    const records = admitContractRecords('3.1.0', texts, digests(texts));
    assert.deepEqual(records.map(record => record.release), ['3.0.0', '3.1.0']);
    assertCliPublicContract(later, records, laterParser);
    // A patch of that release is covered by the same two records.
    assertCliPublicContract(as('3.1.1', later), records, laterParser);
  });

  test('compares the next release with every record, not only the newest', () => {
    const records = [first, later];
    // Without the additions of 3.1.0, a build is no valid 3.2.0.
    assert.throws(() => newContractRecord(as('3.2.0'), records, laterParser), /3\.1\.0: example-review: is gone/u);
    // A newer record that lost something does not release the build from the first one.
    const weaker = as('3.1.0', changed(later, draft => { delete draft.commands.diff; }));
    const without = as('3.2.0', changed(weaker, draft => { draft.options['--further, flag, idempotent'] = ['bulk']; }));
    assert.throws(() => newContractRecord(without, [first, weaker], laterParser), /3\.0\.0: diff: is gone/u);
    assert.throws(() => assertCliPublicContract(without, [first, weaker], laterParser), /3\.0\.0: diff: is gone/u);
  });

  test('refuses a record that breaks, repeats or replaces another one', () => {
    const mixed = as('3.1.0', changed(later, draft => { delete draft.outputs['cli.lookup']; }));
    assert.throws(() => newContractRecord(mixed, [first], laterParser), /3\.0\.0: whoisleuth\.cli\.lookup is gone/u);
    assert.throws(() => newContractRecord(as('3.0.1'), [first]), /3\.0\.1 adds nothing/u);
    assert.throws(() => newContractRecord(as('3.1.1', later), [first, later], laterParser), /3\.1\.1 adds nothing/u);
    assert.throws(() => newContractRecord(as('3.0.0', later), [first], laterParser), /already recorded/u);
    assert.throws(() => newContractRecord(as('3.0.5', later), [first, later], laterParser), /not later than 3\.1\.0/u);
    assert.throws(() => newContractRecord(as('3.2.0-beta.1', later), [first], laterParser), /not a final version/u);
  });

  test('asks for a record when a new version adds something, but not for a patch', () => {
    assert.throws(() => assertCliPublicContract(later, [first], laterParser), /3\.1\.0 adds to the CLI contract of 3\.0\.0/u);
    assertCliPublicContract(as('3.0.1'), [first]);
    // A further example run tells more about the same release.
    assertCliPublicContract(as('3.0.1', changed(first, draft => { draft.runs['another example'] = { args: ['commands'], exit: 0, fields: [] }; })), [first]);
    assert.throws(() => assertCliPublicContract(as('3.1.0', changed(first, draft => { draft.runs.Lookup!.fields.push('example string'); })), [first]), /3\.1\.0 adds/u);
    assertCliPublicContract(as('3.0.0', later), [first], laterParser);
  });

  test('lets a recorded version gain something while it is developed, but not when it is released', () => {
    const same = as('3.0.0', later), release = (build: CliPublicContract, records: readonly CliPublicContract[]) => assertCliPublicContract(build, records, laterParser, 'release');
    assertCliPublicContract(same, [first], laterParser, 'development');
    assert.throws(() => release(same, [first]), /already recorded for 3\.0\.0/u);
    assert.throws(() => release(later, [first]), /3\.1\.0 adds to the CLI contract of 3\.0\.0/u);
    // One small addition is enough, also to the version that was recorded last.
    const small: readonly ((draft: Draft) => void)[] = [reportFrom('3.2.0'), draft => { draft.runs.Lookup!.fields.push('example string'); }, draft => { draft.meta.push('--example'); }, draft => { draft.exitCodes.EXAMPLE = 99; }];
    for (const change of small) {
      assert.throws(() => release(changed(first, change), [first]), /already recorded for 3\.0\.0/u);
      assert.throws(() => release(changed(later, change), [first, later]), /already recorded for 3\.1\.0/u);
    }
    // What is recorded can be released, and so can a patch that adds nothing.
    release(first, [first]);
    release(as('3.0.1'), [first]);
    release(later, [first, later]);
    release(as('3.1.1', later), [first, later]);
    // A break is refused at every stage.
    for (const stage of ['development', 'release'] as const) assert.throws(() => assertCliPublicContract(changed(first, draft => { delete draft.commands.diff; }), [first], undefined, stage), /3\.0\.0: diff: is gone/u);
  });

  test('names each addition that has no record, in every place that refuses or reports it', () => {
    const additions = cliContractAdditions(later, first), expected = [/^example-review: /u, /^bulk: --example /u, /--chunk-size accepts 1-100 instead of 1-9999$/u,
      /^doctor: --upgrade-from .*3\.1\.0$/u, /^case: value 1 .*example$/u, /^whoisleuth\.watchlists version 10 /u, /availability\.example$/u, /^whoisleuth\.cli\.example-review /u];
    for (const pattern of expected) assert.ok(additions.some(text => pattern.test(text)), `${pattern}\n${additions.join('\n')}`);
    assert.deepEqual(cliContractAdditions(first, first), []);
    for (const [build, stage] of [[later, 'development'], [as('3.0.0', later), 'release']] as const) {
      assert.throws(() => assertCliPublicContract(build, [first], laterParser, stage), (error: Error) => additions.every(text => error.message.includes(`\n- ${text}`)));
    }
  });

  test('requires the first record of the major version', () => {
    assert.throws(() => newContractRecord(later, [], laterParser), /3\.0\.0 is missing/u);
    assert.equal(newContractRecord(as('4.0.0'), []), newContractRecord(as('4.0.0'), []));
    assert.throws(() => admitContractRecords('3.1.0', {}, {}), /3\.0\.0 is missing/u);
    const text = newContractRecord(later, [first], laterParser);
    assert.throws(() => admitContractRecords('3.1.0', { '3.1.0': text }, digests({ '3.1.0': text })), /3\.0\.0 is missing/u);
  });

  test('admits only the listed records, unchanged and for their own release', () => {
    const text = newContractRecord(later, [first], laterParser), texts = { '3.0.0': firstText, '3.1.0': text }, listed = digests(texts);
    assert.throws(() => admitContractRecords('3.1.0', { '3.0.0': firstText }, listed), /3\.1\.0 is missing/u);
    assert.throws(() => admitContractRecords('3.1.0', texts, digests({ '3.0.0': firstText })), /3\.1\.0 is not listed/u);
    assert.throws(() => admitContractRecords('3.1.0', { ...texts, '3.0.0': firstText.replace('"--version",', '') }, listed), /3\.0\.0 was changed/u);
    const misfiled = { ...texts, '3.1.0': firstText };
    assert.throws(() => admitContractRecords('3.1.0', misfiled, digests(misfiled)), /3\.1\.0 is for release 3\.0\.0/u);
    assert.throws(() => admitContractRecords('3.0.1', texts, listed), /later than this build/u);
    // Another major version has records of its own.
    const next = { ...texts, '4.0.0': JSON.stringify(as('4.0.0')) };
    assert.deepEqual(admitContractRecords('4.0.0', next, digests(next)).map(record => record.release), ['4.0.0']);
  });

  test('writes a new file beside the earlier record and never replaces one', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cli-contract-records-')), file = (release: string) => join(folder, `cli-release-${release}`, 'contract.json');
    try {
      mkdirSync(join(folder, 'cli-release-3.0.0'));
      writeFileSync(file('3.0.0'), firstText);
      const listed = digests({ '3.0.0': firstText }), line = writeContractRecord(later, folder, listed, laterParser), text = readFileSync(file('3.1.0'), 'utf8');
      assert.ok(line.includes('3.1.0') && line.includes(digest(text)));
      assert.throws(() => writeContractRecord(later, folder, listed, laterParser), /3\.1\.0 is not listed/u);
      const both = { ...listed, '3.1.0': digest(text) };
      for (const release of ['3.0.0', '3.1.0']) assert.throws(() => writeContractRecord(as(release, later), folder, both, laterParser), /later than this build|already recorded/u);
      assert.throws(() => writeContractRecord(as('3.1.1', later), folder, both, laterParser), /adds nothing/u);
      assert.deepEqual([readFileSync(file('3.0.0'), 'utf8'), readFileSync(file('3.1.0'), 'utf8')], [firstText, text]);
      assert.deepEqual(readdirSync(folder).sort(), ['cli-release-3.0.0', 'cli-release-3.1.0']);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  test('records a release only after doctor can start a report from it', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cli-contract-records-'));
    try {
      mkdirSync(join(folder, 'cli-release-3.0.0'));
      writeFileSync(join(folder, 'cli-release-3.0.0', 'contract.json'), firstText);
      const listed = digests({ '3.0.0': firstText }), unprepared = as('3.1.0', changed(first, draft => { draft.options['--example, flag, idempotent'] = ['bulk']; }));
      assert.throws(() => writeContractRecord(unprepared, folder, listed, laterParser), /CLI_UPGRADE_SOURCE_RELEASES/u);
      assert.deepEqual(readdirSync(folder), ['cli-release-3.0.0']);
      // A patch without additions needs no record, so it is not asked for that.
      assert.throws(() => writeContractRecord(as('3.0.1'), folder, listed), /adds nothing/u);
      const prepared = changed(unprepared, reportFrom('3.1.0'));
      writeContractRecord(prepared, folder, listed, laterParser);
      const text = readFileSync(join(folder, 'cli-release-3.1.0', 'contract.json'), 'utf8');
      // In that order, the finished build has nothing left that its own record does not hold.
      assertCliPublicContract(prepared, [first, JSON.parse(text) as CliPublicContract], laterParser, 'release');
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  test('refuses to write while a listed record has no file, and starts only an unrecorded major version', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cli-contract-records-')), listed = digests({ '3.0.0': firstText });
    const missing = (current: CliPublicContract, recorded?: Record<string, string>) => assert.throws(() => writeContractRecord(current, folder, recorded, laterParser), /record of 3\.[01]\.0 is missing/u);
    try {
      // The history of this major version is lost. The real list and a synthetic one both say that it existed.
      for (const release of ['3.0.0', '3.0.1', '3.1.0']) { missing(as(release, later)); missing(as(release, later), listed); }
      missing(as('3.0.0'), { '3.1.0': digest(firstText) });
      assert.deepEqual(readdirSync(folder), []);
      // Nothing of this major version is listed or saved, so its first release starts a history. Other majors do not matter.
      const line = writeContractRecord(as('4.0.0', changed(first, reportFrom('4.0.0'))), folder, listed), text = readFileSync(join(folder, 'cli-release-4.0.0', 'contract.json'), 'utf8');
      assert.ok(line.includes('4.0.0') && line.includes(digest(text)));
      assert.deepEqual(admitContractRecords('4.0.0', { '4.0.0': text }, { ...listed, '4.0.0': digest(text) }).map(record => record.release), ['4.0.0']);
      // One listed record of several is lost.
      mkdirSync(join(folder, 'cli-release-3.0.0'));
      writeFileSync(join(folder, 'cli-release-3.0.0', 'contract.json'), firstText);
      missing(as('3.2.0', later), { ...listed, '3.1.0': digest(text) });
      assert.deepEqual(readdirSync(folder).sort(), ['cli-release-3.0.0', 'cli-release-4.0.0']);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  test('the repository keeps its first record', () => {
    assert.equal(admitContractRecords(current.release, readContractFiles())[0]!.release, '3.0.0');
  });
});
