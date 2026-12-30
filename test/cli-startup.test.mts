import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formatStartup, measureStartup, parseStartupArguments } from '../tools/cli-startup.mts';

test('startup comparisons accept labelled installations and a bounded number of runs', () => {
  const parsed = parseStartupArguments(['--runs', '3', 'before=one', 'after=two', '--json']);
  assert.deepEqual([parsed.runs, parsed.json, parsed.installations.map(entry => entry.label)], [3, true, ['before', 'after']]);
  for (const args of [[], ['before'], ['before=one', 'before=two'], ['--runs', '0', 'a=b'], ['--runs', '26', 'a=b'], ['--runs'], ['Label=a'],
    ['a=1', 'b=2', 'c=3', 'd=4', 'e=5']]) assert.throws(() => parseStartupArguments(args), TypeError);
});

test('startup comparisons report different output and leave review times out of the comparison', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cli startup-'));
  try {
    const install = async (label: string, source: string) => {
      const directory = path.join(root, label, 'node_modules/@slicedearth/whoisleuth-cli/bin');
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, 'whoisleuth.mjs'), source);
      return `${label}=${path.join(root, label)}`;
    };
    const timed = "process.stdout.write(new Date(Date.now() + Math.random() * 9e9).toISOString() + ' same');";
    const same = measureStartup(parseStartupArguments(['--runs', '1', await install('one', timed), await install('two', timed)]));
    assert.ok(Object.values(same).every(rows => rows.length === 2 && rows.every(row => row.exitCode === 0 && row.files === 1 && row.peakMiB > 0)));
    assert.doesNotMatch(formatStartup(same), /differs/u);
    const changed = measureStartup(parseStartupArguments(['--runs', '1', `one=${path.join(root, 'one')}`, await install('three', "process.stdout.write('other'); process.exitCode = 3;")]));
    assert.match(formatStartup(changed), /differs[\s\S]+three.+exit 3/u);
    assert.throws(() => measureStartup(parseStartupArguments([`gone=${path.join(root, 'gone')}`])), /no command-line package/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});
