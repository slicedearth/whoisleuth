import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { parseLocalApplicationArguments } from '../packages/local-application/arguments.mts';
import { installedLocalRecoveryEntry, LOCAL_APPLICATION_INSTALLED_EXECUTABLE, LOCAL_APPLICATION_RECOVERY_ENTRY_ENV,
  LOCAL_APPLICATION_SOURCE_EXECUTABLE as entry } from '../tools/local-application-process.mts';
import { localApplicationPackageInputs, localApplicationPackageManifest, localArchiveChecksum } from '../tools/local-application-package.mts';
import { optionalPackageLock, assertInstalledPackageDependencies, captureOptionalPackageFiles, assertInstalledOptionalPackage, validateOptionalPackageFiles, bundledPackageDependencyNames } from '../tools/optional-package.mts';
import { CI_CLI_RUNTIME_SCRIPTS } from '../tools/ci-verification.mts';
import { buildVerificationOwnershipPlan } from '../tools/verification-ownership.mts';
import { buildFocusedVerificationExecution } from '../tools/focused-verification.mts';

const worker = 'lib/local-application-worker.mts';
const manifest = { name: '@slicedearth/whoisleuth-local', private: true, version: '1.0.0', license: 'AGPL-3.0-only', description: 'Local application.' };
const graph = (sources: string[]) => ({ modules: sources.map(source => ({ source, dependencies: [] })) });
const dependency = (version: string, dependencies = {}) => ({ version, dependencies, resolved: 'https://registry.npmjs.org/example/-/example-1.0.0.tgz', integrity: 'sha512-Zml4dHVyZQ==' });

describe('local application package', () => {
  test('installed recovery only accepts an explicitly selected compiled entry', () => {
    const installed = path.resolve('installed', LOCAL_APPLICATION_INSTALLED_EXECUTABLE);
    assert.equal(installedLocalRecoveryEntry({}), undefined);
    assert.equal(installedLocalRecoveryEntry({ [LOCAL_APPLICATION_RECOVERY_ENTRY_ENV]: installed }), installed);
    for (const invalid of ['', path.resolve(entry), LOCAL_APPLICATION_INSTALLED_EXECUTABLE]) {
      assert.throws(() => installedLocalRecoveryEntry({ [LOCAL_APPLICATION_RECOVERY_ENTRY_ENV]: invalid }), /source fallback is disabled/iu);
    }
  });
  test('native help and argument failures need neither a workspace nor a server', () => {
    const extra = spawnSync(process.execPath, [path.resolve(entry), '--check-workspace', '--workspace', 'first', 'private-marker'], {
      encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(extra.status, 2);
    assert.doesNotMatch(extra.stdout + extra.stderr, /private-marker/);
    const unopened = path.join(tmpdir(), 'local-port-refusal', 'absent', 'workspace');
    for (const args of [[], ['--help'], ['-h'], ['--version'], ['--offline'], ['--host', '0.0.0.0'], ['--workspace', unopened, '--init', '--port', '80']]) {
      const result = spawnSync(process.execPath, ['--import', new URL('../tools/browser-server-egress-guard.mts', import.meta.url).href, path.resolve(entry), ...args], {
        encoding: 'utf8', timeout: 10_000, maxBuffer: 16_384,
      });
      assert.equal(result.error, undefined); assert.equal(result.signal, null);
      const invalid = ['--offline', '--host', '--workspace'].includes(args[0] ?? '');
      assert.equal(result.status, invalid ? 2 : 0);
      if (invalid) {
        assert.equal(result.stdout, ''); assert.match(result.stderr, /^Local application error: /u);
        assert.ok(result.stderr.length < 1_024);
        if (args.includes('80')) { assert.match(result.stderr, /--port 0/u); assert.ok(!result.stderr.includes(unopened)); }
      } else {
        assert.equal(result.stderr, '');
        if (args[0] === '--version') assert.match(result.stdout, /^\d+\.\d+\.\d+\n$/u);
        else assert.match(result.stdout, /The application listens only on 127\.0\.0\.1/u);
      }
    }
  });

  test('the checksum file accepts its own archive and rejects a changed one', async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'local-archive-checksum-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const name = 'whoisleuth-local-1.0.0.tgz', archive = Buffer.from('archive fixture'), line = localArchiveChecksum(name, archive);
    assert.match(line, /^[a-f0-9]{64} {2}whoisleuth-local-1\.0\.0\.tgz\n$/u);
    if (process.platform === 'win32') return;
    await writeFile(path.join(directory, name), archive); await writeFile(path.join(directory, `${name}.sha256`), line);
    const [tool, args] = process.platform === 'darwin' ? ['shasum', ['-a', '256']] as const : ['sha256sum', []] as const;
    const check = () => spawnSync(tool, [...args, '-c', `${name}.sha256`], { cwd: directory, encoding: 'utf8', timeout: 10_000 });
    assert.equal(check().status, 0);
    await writeFile(path.join(directory, name), 'changed archive');
    assert.notEqual(check().status, 0);
  });

  test('requires an explicit workspace and rejects ambiguous or oversized arguments', () => {
    assert.deepEqual(parseLocalApplicationArguments([]), { operation: 'help' });
    assert.deepEqual(parseLocalApplicationArguments(['-h']), { operation: 'help' });
    assert.deepEqual(parseLocalApplicationArguments(['--version']), { operation: 'version' });
    assert.deepEqual(parseLocalApplicationArguments(['--workspace', './review folder', '--init', '--offline', '--port', '65535']),
      { operation: 'start', workspace: './review folder', create: true, offline: true, port: 65535 });
    assert.deepEqual(parseLocalApplicationArguments(['--workspace', './existing', '--check-contents']), { operation: 'check', workspace: './existing', contents: true });
    for (const extra of [['--check-workspace'], ['--init'], ['--offline'], ['--port', '0']]) {
      assert.throws(() => parseLocalApplicationArguments(['--workspace', './existing', '--check-contents', ...extra]), /only with --workspace/u);
    }
    assert.equal(parseLocalApplicationArguments(['--workspace', './existing']).port, 0);
    for (const port of [0, 79, 81, 443, 8080]) {
      assert.equal(parseLocalApplicationArguments(['--workspace', './existing', '--port', String(port)]).port, port);
    }
    for (const port of ['80', '65536', '-1']) {
      assert.throws(() => parseLocalApplicationArguments(['--workspace', './existing', `--port=${port}`]), /port/iu, port);
    }
    assert.deepEqual(parseLocalApplicationArguments(['--workspace', './existing', '--check-workspace']), { operation: 'check', workspace: './existing', contents: false });
    assert.throws(() => parseLocalApplicationArguments(['--check-workspace']));
    for (const flags of [['--init'], ['--offline'], ['--port=0']]) {
      assert.throws(() => parseLocalApplicationArguments(['--workspace', './existing', '--check-workspace', ...flags]));
    }
    for (const args of [['--offline'], ['--workspace', ''], ['--workspace', './one', '--workspace', './two'], ['--workspace', './one', '--port', '065'],
      ['--workspace', './one', '--port', '65536'], ['--host', '0.0.0.0'], ['--workspace', 'a\nb'], ['--workspace', 'a'.repeat(4097)], ['--help', '--init']]) {
      assert.throws(() => parseLocalApplicationArguments(args));
    }
  });

  test('discovers source helpers but requires the runtime worker and reviewed dependencies', () => {
    const sources = [entry, worker, 'server.mts', ...Array.from({ length: 300 }, (_, i) => `lib/helper-${i}.mts`)];
    assert.deepEqual(localApplicationPackageInputs(graph([...sources, 'node_modules/express/index.js']), { dependencies: { express: '^5.0.0' } }),
      { sources: sources.sort(), dependencies: ['express'] });
    for (const sources of [[entry], [worker], [entry, worker, 'frontend/private.ts'], [entry, worker, 'lib/../outside.mts'], [entry, worker, 'node_modules/unreviewed/index.js']]) {
      assert.throws(() => localApplicationPackageInputs(graph(sources), { dependencies: {} }));
    }
  });

  test('pins package dependencies without enabling publication', () => {
    const result = localApplicationPackageManifest(manifest, { packages: { 'node_modules/express': { version: '5.1.0' } } }, ['express']);
    assert.deepEqual(result.dependencies, { express: '5.1.0' });
    assert.equal(result.private, true);
    assert.deepEqual(result.engines, { node: '>=24.19.0' });
    assert.throws(() => localApplicationPackageManifest({ ...manifest, private: false }, {}, []));
  });

  test('locks only the reviewed transitive closure and rejects missing registry integrity', () => {
    const root = { ...manifest, dependencies: { parent: '1.0.0' }, engines: { node: '>=24.19.0' } };
    const lock = { packages: { 'node_modules/parent': { ...dependency('1.0.0', { child: '^1.0.0' }), dev: true },
      'node_modules/child': dependency('1.1.0'), 'node_modules/unrelated': dependency('2.0.0') } };
    const result = optionalPackageLock(root, lock);
    assert.deepEqual(Object.keys(result.packages), ['', 'node_modules/child', 'node_modules/parent']);
    assert.equal((result.packages['node_modules/parent'] as Record<string, unknown>).dev, undefined);
    assert.equal(lock.packages['node_modules/parent'].dev, true);
    assert.equal(assertInstalledPackageDependencies(result, lock, ['parent'], String(root.name)), 2);
    for (const invalid of [{ ...dependency('1.1.0'), integrity: '' }, { ...dependency('1.1.0'), resolved: 'file:../other' }, { ...dependency('1.1.0'), link: true }]) {
      assert.throws(() => optionalPackageLock(root, { packages: { ...lock.packages, 'node_modules/child': invalid } }));
    }
  });

  test('bundles required locked peers without adding optional peers or flattening nested versions', () => {
    const lock = { packages: {
      'node_modules/parent': { ...dependency('1.0.0'), peerDependencies: { engine: '^2.0.0', optional: '^1.0.0' }, peerDependenciesMeta: { optional: { optional: true } } },
      'node_modules/engine': { ...dependency('2.0.0', { child: '^2.0.0' }), peerDependencies: { schema: '^1.0.0' } },
      'node_modules/schema': dependency('1.0.0'),
      'node_modules/child': dependency('1.0.0'),
      'node_modules/engine/node_modules/child': { ...dependency('2.0.0'), peer: true },
      'node_modules/optional': { ...dependency('1.0.0'), peer: true, optional: true },
      'node_modules/unrelated': { ...dependency('1.0.0'), peer: true },
    } };
    const result = localApplicationPackageManifest(manifest, lock, ['parent']);
    assert.deepEqual(result.dependencies, { engine: '2.0.0', parent: '1.0.0', schema: '1.0.0' });
    assert.deepEqual(result.bundleDependencies, ['engine', 'parent', 'schema']);
    assert.equal((optionalPackageLock(result, lock).packages['node_modules/engine/node_modules/child'] as Record<string, unknown>).version, '2.0.0');
    assert.deepEqual(bundledPackageDependencyNames({ packages: {} }, []), []);
    const nested = { packages: { ...lock.packages, 'node_modules/parent/node_modules/engine': { ...dependency('2.1.0'), peer: true } } };
    assert.throws(() => localApplicationPackageManifest(manifest, nested, ['parent']), /node_modules\/parent\/node_modules\/engine/u);
  });

  test('selects a verified build before local packaging in both runtime lanes and focused checks', () => {
    assert.ok(CI_CLI_RUNTIME_SCRIPTS.indexOf('frontend:build:integrity') < CI_CLI_RUNTIME_SCRIPTS.indexOf('local:package:check'));
    const plan = buildVerificationOwnershipPlan([entry]);
    assert.ok(plan.mandatorySpecialisedChecks.includes('local-package'));
    const execution = buildFocusedVerificationExecution(plan);
    const commands = execution.commands.map(command => command.id);
    assert.ok(commands.indexOf('build') >= 0 && commands.indexOf('build') < commands.indexOf('local:package:check'));
  });

  test('bundled vendor files are retained but application sources and altered installed bytes are rejected', async () => {
    const files = ['package.json', 'runtime/main.mjs', 'node_modules/parent/package.json', 'node_modules/parent/index.d.ts'];
    assert.deepEqual(validateOptionalPackageFiles({ files: files.map(path => ({ path })) }, files), files);
    for (const bad of ['runtime/main.mts', '../outside.js']) {
      const candidate = [...files, bad];
      assert.throws(() => validateOptionalPackageFiles({ files: candidate.map(path => ({ path })) }, candidate));
    }
    assert.throws(() => validateOptionalPackageFiles({ files: [...files, files[0]].map(path => ({ path })) }, files));
    assert.throws(() => validateOptionalPackageFiles({ files: files.slice(0, -1).map(path => ({ path })) }, files), /node_modules\/parent\/index\.d\.ts/u);
    assert.throws(() => validateOptionalPackageFiles({ files: [...files, 'unexpected.txt'].map(path => ({ path })) }, files), /unexpected\.txt/u);
    const directory = await mkdtemp(path.join(tmpdir(), 'optional-package-files-'));
    try {
      for (const file of files) { await mkdir(path.dirname(path.join(directory, file)), { recursive: true }); await writeFile(path.join(directory, file), file); }
      const expected = await captureOptionalPackageFiles(directory);
      const reviewed = { packages: { 'node_modules/parent': dependency('1.0.0') } };
      const bundled = { version: '1.0.0', inBundle: true };
      const installed = { packages: { '': {}, 'node_modules/example-local': { version: '1.0.0' }, 'node_modules/example-local/node_modules/parent': bundled } };
      assert.equal(await assertInstalledOptionalPackage(directory, expected, installed, reviewed, ['parent'], 'example-local'), 1);
      for (const entries of [{ ...installed.packages, 'node_modules/outside': bundled }, { ...installed.packages, 'node_modules/example-local/node_modules/parent': { ...bundled, version: '2.0.0' } }]) {
        await assert.rejects(assertInstalledOptionalPackage(directory, expected, { packages: entries }, reviewed, ['parent'], 'example-local'));
      }
      await writeFile(path.join(directory, 'runtime/main.mjs'), 'altered');
      await assert.rejects(assertInstalledOptionalPackage(directory, expected, installed, reviewed, ['parent'], 'example-local'), /bytes differ/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
