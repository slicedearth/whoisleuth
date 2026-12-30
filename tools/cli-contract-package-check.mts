import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { admitBehaviourRecords, outputBreaks, readBehaviourFiles, wordsOf } from './cli-behaviour-contract.mts';
import { writeBehaviourInputs } from './cli-behaviour-inputs.mts';
import { isOfflineRun, runBreaks, runContractExamples } from './cli-contract-runs.mts';
import { admitContractRecords, readContractFiles } from './cli-public-contract.mts';
import type { RunInstalledCli } from './installed-cli-check.mts';
import { requireJsonRecord as record } from './maintainer-tool-helpers.mts';

function assertContract(value: unknown, message: string): asserts value {
  if (!value) throw new TypeError(`Installed CLI contract failed: ${message}`);
}

/** The installed package keeps what its release promised: printed fields, exit statuses, saved files and the exchange format.
 * No run collects anything. */
export async function checkInstalledCliContract(repositoryRoot: string, temporaryRoot: string, packageVersion: string, run: RunInstalledCli): Promise<void> {
  const directory = path.join(temporaryRoot, 'cli-contract'), at = (name: string) => path.join(directory, name);
  await mkdir(directory, { mode: 0o700 });
  await writeBehaviourInputs(repositoryRoot, directory);
  const read = (name: string) => readFile(at(name), 'utf8'), json = async (name: string) => record(JSON.parse(await read(name)), `Contract file ${name}`);
  const parsed = (text: string, label: string) => record(JSON.parse(text), `Installed ${label}`);
  const stateBefore = await read('monitor-state.json');

  const printed = await runContractExamples(directory, run, true);
  const breaks = admitContractRecords(packageVersion, readContractFiles(packageVersion))
    .flatMap(({ release, runs }) => Object.entries(runs).filter(([name]) => isOfflineRun(name)).flatMap(([name, before]) => runBreaks(name, before, printed[name]).map(text => `${release}: ${text}`)));
  assertContract(!breaks.length, breaks.join('; '));
  assertContract(await read('monitor-state.json') === stateBefore, 'a preview or review changed the monitoring state.');

  // --output saves what would be printed, keeps an existing file, and replaces it only with --force.
  const catalogue = ['commands', '--json'], text = await run(catalogue, 'contract printed result');
  assertContract(await run([...catalogue, '--output', at('saved.json')], 'contract saved result') === '', '--output also printed the result.');
  assertContract(await read('saved.json') === text, '--output saved something else than the printed result.');
  if (process.platform !== 'win32') assertContract(((await stat(at('saved.json'))).mode & 0o777) === 0o600, '--output made a file that others can read.');
  await writeFile(at('kept.json'), 'keep', { mode: 0o600, flag: 'wx' });
  await run([...catalogue, '--output', at('kept.json')], 'contract existing file refused', 2, /\S/u);
  assertContract(await read('kept.json') === 'keep', '--output changed an existing file without --force.');
  await run([...catalogue, '--output', at('kept.json'), '--force'], 'contract existing file replaced');
  assertContract(await read('kept.json') === text, '--output --force did not replace the file.');

  // A profile sets a default, and an option on the command line still wins.
  await writeFile(at('config.json'), JSON.stringify({ schema: 'whoisleuth.cli.config', version: 1, profiles: { review: { arguments: ['--concurrency', '1'] } } }), { mode: 0o600, flag: 'wx' });
  const bulk = ['bulk', at('domains.txt'), '--plan', '--json'], concurrency = async (label: string, ...extra: string[]) =>
    record(parsed(await run([...bulk, ...extra], label), 'Bulk plan').scope, 'Installed Bulk plan scope').concurrency;
  const profile = ['--config', at('config.json'), '--profile', 'review'];
  assertContract(isDeepStrictEqual([await concurrency('contract default'), await concurrency('contract profile', ...profile), await concurrency('contract option over profile', ...profile, '--concurrency', '3')], [4, 1, 3]),
    'a default, a profile and an option no longer set the Bulk concurrency in that order.');

  // The exchange format keeps every earlier list as 3.0.0 wrote it, and the export can be read again.
  const lists = record((await json('lists.json')).watchlists, 'Contract lists'), selection = await json('selection.json');
  const exportLists = async (file: string, label: string) => {
    const value = parsed(await run(['watchlist-review', 'export', at(file), '--json'], label), 'Watchlist export'), found = record(value.watchlists, 'Installed Watchlist export');
    assertContract(value.schema === 'whoisleuth.watchlists' && value.version === 9, 'Watchlists are not exported as version 9.');
    assertContract(Object.keys(lists).every(name => isDeepStrictEqual(found[name], lists[name])), 'an exported Watchlist differs from the one that was read.');
    return { schema: value.schema, version: value.version, watchlists: found };
  };
  const first = await exportLists('selection.json', 'contract Watchlist exchange');
  await writeFile(at('exchanged.json'), JSON.stringify({ ...selection, watchlists: first, selection: { ...record(selection.selection, 'Contract selection'), name: 'Second review' } }), { mode: 0o600, flag: 'wx' });
  const second = await exportLists('exchanged.json', 'contract Watchlist read again');
  assertContract(Object.keys(first.watchlists).every(name => isDeepStrictEqual(second.watchlists[name], first.watchlists[name])), 'an exported Watchlist changed when it was read again.');

  // Only an acknowledgement rewrites the state file. A state file of 2.14.0 is then saved as version 2.
  const review = parsed(await run(['monitor-review', at('monitor-state.json'), '--json'], 'contract monitoring review code'), 'monitoring review');
  await run(['monitor-review', at('monitor-state.json'), '--acknowledge', String(review.reviewCode), '--json'], 'contract monitoring acknowledgement');
  assertContract(JSON.parse(stateBefore).version === 1 && (await json('monitor-state.json')).version === 2, 'an acknowledged review did not save the monitoring state as version 2.');

  for (const record of admitBehaviourRecords(packageVersion, readBehaviourFiles(packageVersion))) {
    // The position in the frozen record identifies the example without copying its arguments into the report.
    for (const [index, example] of record.runs.entries()) {
      if (!example.installed) continue;
      const args = wordsOf(example.line, directory);
      const label = `behaviour ${record.release} #${index + 1} ${args[0]}`;
      const failures = outputBreaks(example, await run(args, label));
      assertContract(!failures.length, `${label}: ${failures.join('; ')}`);
    }
  }

  const upgrade = parsed(await run(['doctor', '--upgrade-from', '3.0.0', '--json'], 'contract upgrade report from the first release'), 'upgrade report');
  assertContract(upgrade.previousRelease === '3.0.0' && Array.isArray(upgrade.changes) && upgrade.changes.every(item => record(item, 'Installed upgrade change').release !== '3.0.0'),
    'the upgrade report from 3.0.0 lists changes of 3.0.0 itself.');
}
