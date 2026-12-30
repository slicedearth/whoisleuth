import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { resolveCliProfileArguments } from '../cli/config-profile.mts';
import { runCli } from '../cli/runner.mts';
import { createInstalledCliRunner, type RunInstalledCli } from '../tools/installed-cli-check.mts';
import { checkInstalledCliContract } from '../tools/cli-contract-package-check.mts';
import { checkInstalledCliDiscovery } from '../tools/cli-discovery-package-check.mts';
import { checkInstalledCliEvidence } from '../tools/cli-evidence-package-check.mts';
import { checkInstalledCliWorkflows, checkInstalledLocalMmdb } from '../tools/cli-workflow-package-check.mts';
import { checkInstalledCliIncidents } from '../tools/cli-incident-package-check.mts';
import { boundedSafeRelativePath, boundedUnpaddedText } from '../tools/maintainer-tool-helpers.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

test('installed check evidence records actual completed invocations, not declared coverage', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'installed-check-runner-'));
  try {
    const executable = join(directory, 'fixture.mjs');
    await writeFile(executable, "process.stdout.write(process.argv[2]); process.stderr.write(process.argv[3]); process.exitCode = Number(process.argv[4]);");
    const runner = createInstalledCliRunner(executable, directory);
    assert.deepEqual(runner.completed(), []);
    assert.equal(await runner.run(['value', '', '0'], 'ordinary output'), 'value');
    const snapshot = runner.completed();
    await assert.rejects(
      runner.run(['private output', 'private diagnostics', '1'], 'sample review'),
      { message: /^Installed CLI sample review exited with code 1 \(expected 0\) after \d+ ms\.$/u },
    );
    await assert.rejects(runner.run(['', 'unexpected', '0'], 'unexpected diagnostics'));
    await assert.rejects(runner.run(['', '', '0'], 'missing refusal', 2));
    assert.deepEqual(runner.completed(), ['ordinary output']);
    assert.equal(await runner.run(['review', 'Expected refusal\n', '2'], 'deliberate refusal', 2, /^Expected refusal\n$/u), 'review');
    assert.deepEqual(runner.completed(), ['ordinary output', 'deliberate refusal']);
    assert.deepEqual(snapshot, ['ordinary output']);
    assert.ok(Object.isFrozen(snapshot));

    const longest = 'x'.repeat(80);
    assert.equal(await runner.run(['value', '', '0'], longest), 'value');
    for (const label of ['', longest + 'x']) {
      await assert.rejects(runner.run(['value', '', '0'], label), /installed check label/iu);
    }
    assert.deepEqual(runner.completed(), ['ordinary output', 'deliberate refusal', longest]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('offline installed checks fail if an otherwise successful command attempted egress in a worker', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'installed-check-offline-'));
  try {
    const executable = join(directory, 'fixture.mjs');
    await writeFile(join(directory, 'worker.mjs'), 'void fetch("not-a-url").catch(() => {});');
    await writeFile(executable, `
      import { once } from 'node:events';
      import { Worker } from 'node:worker_threads';
      const worker = new Worker(new URL('./worker.mjs', import.meta.url));
      await once(worker, 'exit');
      process.stdout.write('Otherwise successful.');
    `);
    const runner = createInstalledCliRunner(executable, directory);
    await assert.rejects(runner.run([], 'offline command'), /Unexpected collector request.*fetch/u);
    assert.deepEqual(runner.completed(), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('package paths are admitted independently of the host operating system', () => {
  assert.equal(boundedSafeRelativePath('packages/example/helper.mjs', 'Source'), 'packages/example/helper.mjs');
  for (const value of ['/absolute', '../escape', 'C:/absolute', 'C:\\absolute', '//server/share', 'part/../escape', 'a\u0000b']) {
    assert.throws(() => boundedSafeRelativePath(value, 'Source'), /safe relative path/u);
  }
  assert.equal(boundedUnpaddedText('value', 'Name', 5), 'value');
  for (const value of ['', ' value', 'value ', 'larger', null]) assert.throws(() => boundedUnpaddedText(value, 'Name', 5));
});

async function checkContract(directory: string, run: RunInstalledCli) {
  const labels = new Set<string>(), commands = new Set<string>();
  await checkInstalledCliContract(root, directory, version, (args, label, ...options) => {
    if (label.startsWith('behaviour ')) {
      assert.ok(!labels.has(label), 'Each installed example needs a distinct report label.');
      assert.ok(label.length <= 80, `Installed check label exceeds 80 characters for ${args[0]}`);
      labels.add(label);
      commands.add(args[0]!);
    }
    return run(args, label, ...options);
  });
  // These two examples have command lines that did not fit in the release report.
  assert.ok(commands.has('registry-scaffold'));
  assert.ok(commands.has('sharing-review'));
}

const packets = [
  { name: 'discovery', run: (directory: string, run: RunInstalledCli) => checkInstalledCliDiscovery(directory, version, run),
    label: 'doctor', corrupt: (value: any) => { value.networkRequested = true; }, expected: /Installed offline doctor/u },
  { name: 'upgrade report', run: (directory: string, run: RunInstalledCli) => checkInstalledCliDiscovery(directory, version, run),
    label: 'upgrade report', corrupt: (value: any) => { value.installedRelease = value.previousRelease; }, expected: /Installed upgrade report returned the wrong contract/u },
  ...([
    ['a missing field', 'contract command catalogue', value => { for (const item of value.commands) delete item.usage; }, /no longer prints commands\[\]\.usage/u],
    ['a field of another type', 'contract Lookup timeline', value => { value.summary = 'none'; }, /prints summary as string, not object/u],
    ['an upgrade report that repeats a release', 'contract upgrade report from the first release', value => { value.changes = [{ release: '3.0.0' }]; }, /lists changes of 3\.0\.0 itself/u],
    ['a relabelled exchange', 'contract Watchlist exchange', value => { value.version = 10; }, /not exported as version 9/u],
    ['a lossy exchange', 'contract Watchlist read again', value => { delete Object.values<any>(value.watchlists)[0].current; }, /differs from the one that was read/u],
    ['a changed default', 'contract default', value => { value.scope.concurrency = 8; }, /no longer set the Bulk concurrency/u],
  ] as [string, string, (value: any) => void, RegExp][]).map(([name, label, corrupt, expected], index) => ({ repeats: index > 0,
    name: `contract with ${name}`, run: checkContract, label, corrupt, expected,
  })),
  { name: 'evidence', run: (directory: string, run: RunInstalledCli) => checkInstalledCliEvidence(root, directory, run),
    label: 'evidence package verification', corrupt: (value: any) => { value.package.entries[1].byteLength = 9; }, expected: /Installed package round trip/u },
  { name: 'image derivation', run: (directory: string, run: RunInstalledCli) => checkInstalledCliEvidence(root, directory, run),
    label: 'selected image derivation verification', corrupt: (value: any) => { value.package.entries[0].imageDerivation.source.byteLength = 99; }, expected: /Installed image review/u },
  { name: 'workflows', run: (directory: string, run: RunInstalledCli) => checkInstalledCliWorkflows(root, directory, run),
    label: 'offline handoff completion', corrupt: (value: any) => { value.networkApprovedForThisRun = true; }, expected: /Installed handoff did not finish offline/u },
  { name: 'incidents', run: (directory: string, run: RunInstalledCli) => checkInstalledCliIncidents(root, directory, version, run),
    label: 'incident pack internal', corrupt: (value: any) => { value.cases[1].id = value.cases[0].id; }, expected: /Installed incident pack lost Case identity/u },
];

test('installed local database checks reject changed identity, metadata, stale attribution, legacy shape and paths', async context => {
  for (const fault of ['none', 'digest', 'metadata', 'stale', 'historical', 'path']) await context.test(fault, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'installed-local-database-'));
    const invocations: string[] = [];
    let changed = false;
    try {
      const task = checkInstalledLocalMmdb(root, directory, async (args, label, expected = 0) => {
        let stdout = '', stderr = '';
        const deny = () => { throw new Error('Local database check attempted collection.'); };
        const code = await runCli(args, { stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } },
          now: () => '2026-10-03T00:00:00.000Z', runUnifiedLookup: deny, safeFetch: deny, resolvePublicAddresses: deny,
          whoisQuery: deny, fetchHomepage: deny, collectTlsIntelligence: deny });
        assert.equal(code, expected, stderr); assert.equal(stderr, ''); invocations.push(label);
        const document = JSON.parse(stdout);
        if (label === 'offline current local database review') {
          if (fault === 'digest') { document.result.database.sha256 = '0'.repeat(64); changed = true; }
          if (fault === 'metadata') { document.result.database.metadata.builtAt = '2025-01-01T00:00:00.000Z'; changed = true; }
          if (fault === 'path') { document.privatePath = directory; changed = true; }
        }
        if (fault === 'stale' && label === 'offline stale local database review') { document.result.state = 'matched'; changed = true; }
        if (fault === 'historical' && label === 'offline historical local database review') { document.result.database = {}; changed = true; }
        return JSON.stringify(document);
      });
      if (fault === 'none') {
        await task;
        assert.deepEqual(invocations, ['offline current local database review', 'offline stale local database review', 'offline historical local database review']);
      } else { await assert.rejects(task, /Installed (?:current|stale|historical)? ?local database/u); assert.equal(changed, true); }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

for (const packet of packets) test(`installed ${packet.name} checks preserve independent expectations`, async context => {
  // The unchanged run of one check is enough for all of its faults.
  for (const corrupt of 'repeats' in packet && packet.repeats ? [true] : [false, true]) await context.test(corrupt ? 'rejects changed behaviour' : 'accepts the offline workflow', async () => {
    const directory = await mkdtemp(join(tmpdir(), `installed-${packet.name}-`));
    let corrupted = false;
    try {
      const deny = () => { throw new Error('Package check attempted a network operation.'); };
      const task = packet.run(directory, async (args, label, expected = 0, diagnostics) => {
        let stdout = '', stderr = '';
        // The entry point reads --config and --profile before it runs a command.
        const code = await runCli(await resolveCliProfileArguments(args, { environment: {}, homeDirectory: directory }), {
          stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } },
          runUnifiedLookup: deny, safeFetch: deny, resolvePublicAddresses: deny,
          whoisQuery: deny, fetchHomepage: deny, collectTlsIntelligence: deny,
        });
        assert.equal(code, expected, stderr);
        if (diagnostics) assert.match(stderr, diagnostics); else assert.equal(stderr, '');
        if (corrupt && label === packet.label) {
          const value = JSON.parse(stdout);
          packet.corrupt(value); corrupted = true;
          return JSON.stringify(value);
        }
        return stdout;
      });
      if (corrupt) { await assert.rejects(task, packet.expected); assert.equal(corrupted, true); }
      else await task;
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
