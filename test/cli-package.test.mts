import { describe, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { cliArchiveDifference } from '../tools/cli-archive-difference.mts';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { withPackageInstallation } from '../tools/package-runtime-check.mts';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
  CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS,
  CLI_PACKAGE_SUPPORT_FILES,
  CLI_RUNTIME_DEPENDENCIES,
  MAX_CLI_PACKAGE_PACKED_BYTES,
  MAX_CLI_PACKAGE_PROCESSING_ITEMS,
  buildCliPackageManifest,
  captureCliSources,
  checkCliArchiveHandoff,
  checkReviewedCliInstallation,
  formatCliPackageReport,
  retainInfrastructureData,
  sourceBreakdown,
  parseArguments,
  selectPackageSources,
  selectMaterializedPackageSources,
} from '../tools/cli-package.mts';
import { assertPackageSourceSnapshot, capturePackageSourceSnapshot, compilePackageSources, emittedPackageFiles, isPackageCompilerInputPath, materializePackageSourceSnapshot, validateCompiledPackageFiles } from '../tools/package-source.mts';
import { MAX_PACKAGE_FILE_BYTES, MAX_PACKAGE_SOURCE_BYTES, PACKAGE_PROCESS_TIMEOUT_MS } from '../tools/package-resource-bounds.mts';
import { MAX_CLI_DOCUMENT_SOURCE_BYTES, MAX_CLI_MODULE_SOURCE_BYTES, MAX_CLI_PACKAGE_UNPACKED_BYTES, MAX_CLI_TOTAL_SOURCE_BYTES } from '../tools/cli-package-contract.mts';
import { validateCandidateReport } from '../tools/published-cli-check.mts';
import { npmInvocation } from '../tools/maintainer-tool-helpers.mts';
import { assertInstalledPackageDependencies, optionalPackageLock } from '../tools/optional-package.mts';

const REPOSITORY_ROOT = fileURLToPath(new URL('..', import.meta.url));

// Synthetic versions exercise pin selection independently of current releases.
// Only dependency membership follows the package owner; no second pin inventory
// needs updating when an approved runtime dependency is added or removed.
const runtimePins = Object.fromEntries(CLI_RUNTIME_DEPENDENCIES.map((name, index) => [name, `1.1.${index}`]));
const selectedDependency = CLI_RUNTIME_DEPENDENCIES[0];
assert.ok(selectedDependency, 'The package fixture requires a runtime dependency.');
const rootManifest = {
  name: 'whoisleuth',
  version: '1.26.0',
  dependencies: {
    ...Object.fromEntries(Object.entries(runtimePins).map(([name, version]) => [name, `^${version}`])),
    express: '^5.2.1',
  },
};

const templateManifest = {
  name: '@slicedearth/whoisleuth-cli',
  private: true,
  type: 'module',
  license: 'AGPL-3.0-only',
  author: 'slicedearth',
  contentPolicy: { class: 'dual-use' },
  bin: { whoisleuth: 'bin/whoisleuth.mjs' },
  repository: { type: 'git', url: 'git+https://github.com/slicedearth/whoisleuth.git' },
  homepage: 'https://www.whoisleuth.com',
  bugs: { url: 'https://github.com/slicedearth/whoisleuth/issues' },
};

const lockfile = {
  name: 'whoisleuth',
  version: '1.26.0',
  lockfileVersion: 3,
  packages: {
    '': {
      name: 'whoisleuth',
      version: '1.26.0',
      dependencies: rootManifest.dependencies,
    },
    ...Object.fromEntries(Object.entries(runtimePins).map(([name, version]) => [`node_modules/${name}`, { version }])),
    'node_modules/express': { version: '5.2.1' },
  },
};

describe('scoped CLI package contract', () => {
  test('native archive diagnostics distinguish packaging from content without listing entries', () => {
    function item(name: string, body: string, mode = '0644', time = '0') {
      const data = Buffer.alloc(1024);
      data.write(name); data.write(mode, 100);
      data.write(body.length.toString(8), 124); data.write(time, 136);
      data.fill(32, 148, 156); data.write('0', 156);
      const checksum = data.reduce((total, byte) => total + byte, 0);
      data.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
      data.write(body, 512);
      return data;
    }
    const a = item('private-path', 'first'), b = item('second', 'second');
    const archive = (...files: Buffer[]) => Buffer.concat([...files, Buffer.alloc(1024)]);
    const tar = archive(a, b);
    const original = gzipSync(tar);
    const compare = (...files: Buffer[]) => cliArchiveDifference(original, gzipSync(archive(...files)));
    assert.match(cliArchiveDifference(original, gzipSync(tar, { level: 0 })), /gzip envelope/u);
    assert.match(compare(b, item('private-path', 'first', '0755')), /content: 0, permissions: 1, other headers: 0, reordered: true/u);
    assert.match(compare(item('private-path', 'change', '0644', '1'), b), /content: 1, permissions: 0, other headers: 1/u);
    const renamed = compare(b, item('renamed', 'first'));
    assert.match(renamed, /native only: 1, producer only: 1/u);
    assert.doesNotMatch(renamed, /private-path|renamed|first/u);
    assert.match(cliArchiveDifference(original, gzipSync(tar.subarray(0, 900))), /unavailable/u);
    assert.match(compare(a, a), /unavailable/u);
  });

  test('checks the exact shared CLI archive before installing or attesting to it', async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'cli-handoff-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const output = path.join(root, 'job-output');
    const producer = path.join(root, 'producer.tgz');
    const payload = Buffer.from('checked package');
    const digest = createHash('sha256').update(payload).digest('hex');
    const common = { RUNNER_TEMP: root, GITHUB_ACTIONS: 'true', GITHUB_OUTPUT: output };
    const unexpected = async () => assert.fail('Must not install unchecked or already verified bytes.');
    await writeFile(producer, payload);
    await checkCliArchiveHandoff(producer, digest, unexpected, { ...common, WHOISLEUTH_CLI_HANDOFF: 'produce' });
    const consumer = { ...common, WHOISLEUTH_CLI_HANDOFF: 'verify', WHOISLEUTH_CLI_SHA256: digest };
    const download = path.join(root, 'cli-handoff', 'checked-cli.tgz');
    const native = path.join(root, 'native.tgz');
    const nativeBytes = Buffer.from('native package');
    const otherDigest = createHash('sha256').update(nativeBytes).digest('hex');
    await writeFile(native, nativeBytes);
    await assert.rejects(checkCliArchiveHandoff(native, otherDigest, unexpected, {
      ...consumer, WHOISLEUTH_CLI_SHA256: '',
    }), /digest/u);
    await rm(download);
    await assert.rejects(checkCliArchiveHandoff(native, otherDigest, unexpected, consumer), { code: 'ENOENT' });
    await writeFile(download, Buffer.alloc(MAX_CLI_PACKAGE_PACKED_BYTES + 1));
    await assert.rejects(checkCliArchiveHandoff(native, otherDigest, unexpected, consumer), /maximum/u);
    await writeFile(download, 'changed');
    await assert.rejects(checkCliArchiveHandoff(native, otherDigest, unexpected, consumer), /SHA-256/u);
    await writeFile(download, payload);
    assert.equal(await readFile(output, 'utf8'), `cli_sha256=${digest}\n`);
    await assert.rejects(checkCliArchiveHandoff(native, 'b'.repeat(64), unexpected, consumer), /Native CLI archive changed/u);
    let installed = false;
    await checkCliArchiveHandoff(native, otherDigest, async (snapshot) => {
      await writeFile(download, 'changed again');
      assert.deepEqual(await readFile(snapshot), payload);
      installed = true;
    }, consumer);
    assert.ok(installed);
    assert.equal(await readFile(output, 'utf8'), `cli_sha256=${digest}\n`.repeat(2));
  });

  test('passes npm arguments literally through the same Windows Node runtime', () => {
    const node = "C:\\Program Files\\O'Brien\\node.exe";
    const args = ['pack', '--pack-destination', "D:\\資料\\O'Brien & 100% (test)"];
    assert.deepEqual(npmInvocation(args, 'win32', node), [
      node, ["C:\\Program Files\\O'Brien\\node_modules\\npm\\bin\\npm-cli.js", ...args],
    ]);
    assert.deepEqual(npmInvocation(args, 'darwin'), ['npm', args]);
    assert.deepEqual(npmInvocation(args, 'linux'), ['npm', args]);
  });

  test('bounds both long-running package assembly and installed command processes', () => {
    assert.equal(PACKAGE_PROCESS_TIMEOUT_MS, 120_000);
    assert.equal(CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS, 15_000);
    assert.ok(Number.isSafeInteger(MAX_CLI_PACKAGE_PROCESSING_ITEMS));
    assert.ok(MAX_CLI_PACKAGE_PROCESSING_ITEMS * 2 * 512 <= 4 * 1024 * 1024,
      'entry processing must keep tar header and padding overhead within 4 MiB');
  });

  test('allows source decomposition without a release-count baseline and still bounds processing', () => {
    const source = (index: number) => index === 0 ? 'bin/whoisleuth.mts' : `lib/extracted-${index}.mts`;
    const admitted = selectPackageSources({
      modules: Array.from({ length: 600 }, (_, index) => ({ source: source(index) })),
    }, { requiredSources: ['bin/whoisleuth.mts'] });
    assert.equal(admitted.length, 600);
    assert.throws(() => selectPackageSources({
      modules: Array.from({ length: MAX_CLI_PACKAGE_PROCESSING_ITEMS + 1 }, (_, index) => ({ source: source(index) })),
    }, { requiredSources: ['bin/whoisleuth.mts'] }), /between 1 and/u);
  });

  test('rejects excessive, missing, traversing and source-bearing packed contents', () => {
    assert.deepEqual(validateCompiledPackageFiles({
      files: [{ path: 'bin/whoisleuth.mjs' }, { path: 'package.json' }],
    }, ['bin/whoisleuth.mjs']), ['bin/whoisleuth.mjs', 'package.json']);
    assert.throws(() => validateCompiledPackageFiles({
      files: Array.from({ length: MAX_CLI_PACKAGE_PROCESSING_ITEMS + 1 }, (_, index) => ({ path: `lib/item-${index}.mjs` })),
    }), /expected between 1 and/u);
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: 'package.json' }] }, ['bin/whoisleuth.mjs']), /is missing/u);
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: '../outside.mjs' }] }), /safe relative path/u);
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: 'test/private.mjs' }] }), /excluded application or test path/u);
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: 'lib/source.mts' }] }), /source or source-map/u);
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: 'package.json' }, { path: 'lib/extra.mjs' }] },
      ['package.json'], { exact: true }), /complete compiled output/u);
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: 'package.json' }, { path: 'package.json' }] }),
      /complete compiled output/u);
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: 'package.json' }, { path: 'lib/unexpected.mjs' }] },
      ['package.json', 'lib/required.mjs'], { exact: true }), error => error instanceof TypeError
        && error.message.includes('lib/required.mjs') && error.message.includes('lib/unexpected.mjs'));
    assert.throws(() => validateCompiledPackageFiles({ files: [{ path: 'package.json' }] },
      ['package.json', ...Array.from({ length: 30 }, (_, index) => `lib/required-${index}.mjs`)], { exact: true }),
    error => error instanceof TypeError && error.message.includes('lib/required-0.mjs')
      && !error.message.includes('lib/required-29.mjs') && error.message.includes('more'));
  });

  test('packs a newly discovered module and the infrastructure data it uses', async () => {
    await withPackageInstallation(async ({ installed: staging, environment }) => {
      const manifest = buildCliPackageManifest(rootManifest, templateManifest, lockfile);
      await mkdir(path.join(staging, 'bin'));
      await mkdir(path.join(staging, 'packages/new-domain'), { recursive: true });
      await mkdir(path.join(staging, 'packages/relationships'), { recursive: true });
      const asset = 'packages/relationships/common-infrastructure-snapshot.json';
      await writeFile(path.join(staging, 'package.json'), JSON.stringify(manifest));
      await writeFile(path.join(staging, 'bin/whoisleuth.mjs'), 'import "../packages/new-domain/helper.mjs";\n');
      await writeFile(path.join(staging, 'packages/new-domain/helper.mjs'), 'export { default as value } from "../relationships/common-infrastructure-snapshot.json" with { type: "json" };\n');
      await writeFile(path.join(staging, asset), '{"value":1}\n');
      const packed = spawnSync(...npmInvocation(['pack', '--dry-run', '--json', '--ignore-scripts', '--offline']), {
        cwd: staging, env: environment, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
      });
      assert.equal(packed.status, 0, packed.stderr);
      const result = JSON.parse(packed.stdout)[0];
      const files = validateCompiledPackageFiles(result, await emittedPackageFiles(staging), { exact: true });
      assert.ok(files.includes('packages/new-domain/helper.mjs'));
      assert.ok(files.includes(asset));
      assert.throws(() => validateCompiledPackageFiles({ ...result,
        files: result.files.filter((entry: { path: string }) => entry.path !== 'packages/new-domain/helper.mjs'),
      }, files, { exact: true }), /complete compiled output/u);
    });
  });

  test('keeps per-file and aggregate source-byte ceilings independent of counts', async () => {
    const repository = await mkdtemp(path.join(tmpdir(), 'whoisleuth-cli-package-bytes-'));
    try {
      await mkdir(path.join(repository, 'lib'));
      await writeFile(path.join(repository, 'lib', 'small.mts'), '12345', 'utf8');
      await writeFile(path.join(repository, 'lib', 'large.mts'), '123456789', 'utf8');
      await assert.rejects(capturePackageSourceSnapshot(repository, ['lib/large.mts'], {
        totalBytes: 0,
        maximumBytes: 32,
        maximumFileBytes: 8,
      }), /exceeds/u);
      await assert.rejects(capturePackageSourceSnapshot(repository, ['lib/small.mts', 'lib/large.mts'], {
        totalBytes: 0,
        maximumBytes: 12,
        maximumFileBytes: MAX_PACKAGE_FILE_BYTES,
      }), /aggregate byte limit/u);
    } finally {
      await rm(repository, { recursive: true, force: true });
    }
  });

  test('admits modules and documents under separate limits and one total, and keeps every admitted byte', async () => {
    assert.deepEqual([MAX_CLI_MODULE_SOURCE_BYTES, MAX_CLI_DOCUMENT_SOURCE_BYTES, MAX_CLI_TOTAL_SOURCE_BYTES], [8_388_608, 524_288, 8_912_896]);
    assert.deepEqual([MAX_CLI_PACKAGE_PACKED_BYTES, MAX_CLI_PACKAGE_UNPACKED_BYTES, MAX_PACKAGE_SOURCE_BYTES], [2_097_152, 16_777_216, 8_388_608],
      'the archive limits and the limit of the other packages do not move with them');
    const repository = await mkdtemp(path.join(tmpdir(), 'whoisleuth-cli-limits-'));
    try {
      const files = { 'cli.mts': 6, 'guide.md': 3, 'package.json': 2 };
      for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(repository, name), 'x'.repeat(bytes));
      const sources = { modules: ['cli.mts'], support: ['guide.md'], manifests: ['package.json'] };
      const captured = await captureCliSources(repository, sources, { modules: 6, documents: 5, total: 11 });
      assert.deepEqual(captured.admission, { modules: { bytes: 6, limit: 6 }, documents: { bytes: 5, limit: 5 }, total: { bytes: 11, limit: 11 } });
      assert.deepEqual([captured.sourceSnapshot, captured.supportSnapshot, captured.manifestSnapshot].map(snapshot => [...snapshot.keys()]), [['cli.mts'], ['guide.md'], ['package.json']]);
      for (const [limits, refused] of [
        [{ modules: 5, documents: 500, total: 500 }, /^CLI modules exceed/u],
        [{ modules: 500, documents: 4, total: 500 }, /^CLI documents and manifests exceed/u],
        [{ modules: 500, documents: 500, total: 10 }, /^CLI sources exceed/u],
      ] as const) await assert.rejects(captureCliSources(repository, sources, limits), { name: 'TypeError', message: refused });
      await writeFile(path.join(repository, 'guide.md'), 'abc');
      await assert.rejects(assertPackageSourceSnapshot(repository, captured.supportSnapshot), /changed during/u, 'documents are still compared byte for byte');
    } finally {
      await rm(repository, { recursive: true, force: true });
    }
  });

  test('validates compiler context paths with bounded linear segment checks', () => {
    assert.equal(isPackageCompilerInputPath('node_modules/typescript/lib/lib.es2022.d.ts'), true);
    assert.equal(isPackageCompilerInputPath('node_modules/@types/node/index.d.ts'), true);
    assert.equal(isPackageCompilerInputPath('node_modules/example/package.json'), true);
    assert.equal(isPackageCompilerInputPath('node_modules/example/node_modules/@scope/types/index.d.mts'), true);
    assert.equal(isPackageCompilerInputPath('node_modules/example/index.js'), false);
    assert.equal(isPackageCompilerInputPath('node_modules/example/../outside.d.ts'), false);
    assert.equal(isPackageCompilerInputPath(`node_modules/${'-.'.repeat(4_096)}invalid.d.ts`), false);
  });
  test('selects only the bounded executable dependency closure', () => {
    const selected = selectPackageSources({
      modules: [
        { source: 'package.json', dependencies: [] },
        { source: 'bin/whoisleuth.mts', dependencies: [{ module: '../cli/runner.mts', couldNotResolve: false }] },
        { source: 'cli/runner.mts', dependencies: [] },
        { source: 'lib/lookup.mts', dependencies: [] },
        { source: 'frontend/src/lib/bounded-json.ts', dependencies: [] },
        { source: 'frontend/src/lib/analysis/workspace-archive.ts', dependencies: [] },
        { source: 'packages/contracts/risk-calibration.mts', dependencies: [] },
        { source: 'packages/comparison/page-similarity.mts', dependencies: [] },
        { source: 'packages/evidence/artifact-integrity.mts', dependencies: [] },
        { source: 'packages/evidence/observation.mts', dependencies: [] },
        { source: 'packages/interchange/external-findings-import.mts', dependencies: [] },
        { source: 'packages/investigation/investigation-capsule.mts', dependencies: [] },
        { source: 'packages/monitoring/analyst-review-state.mts', dependencies: [] },
        { source: 'packages/web-capture/capture.mts', dependencies: [] },
        { source: 'test/cli.test.mts', dependencies: [] },
      ],
    });
    assert.deepEqual(selected, [
      'bin/whoisleuth.mts',
      'cli/runner.mts',
      'frontend/src/lib/analysis/workspace-archive.ts',
      'frontend/src/lib/bounded-json.ts',
      'lib/lookup.mts',
      'packages/comparison/page-similarity.mts',
      'packages/contracts/risk-calibration.mts',
      'packages/evidence/artifact-integrity.mts',
      'packages/evidence/observation.mts',
      'packages/interchange/external-findings-import.mts',
      'packages/investigation/investigation-capsule.mts',
      'packages/monitoring/analyst-review-state.mts',
    ]);
  });

  test('retains released domain-control facade paths as explicit package roots', () => {
    const roots = [
      'bin/whoisleuth.mts',
      'cli/runner.mts',
      'frontend/src/lib/analysis/domain-control-manifest-core.ts',
      'frontend/src/lib/analysis/domain-control-records.ts',
    ];
    const selected = selectPackageSources({
      modules: [
        ...roots.map((source) => ({ source, dependencies: [] })),
        { source: 'packages/evidence/domain-control-runtime.mts', dependencies: [] },
        { source: 'packages/evidence/domain-name.mts', dependencies: [] },
      ],
    }, {
      maximumModules: 6,
      requiredSources: roots,
    });
    assert.deepEqual(selected, [
      'bin/whoisleuth.mts',
      'cli/runner.mts',
      'frontend/src/lib/analysis/domain-control-manifest-core.ts',
      'frontend/src/lib/analysis/domain-control-records.ts',
      'packages/evidence/domain-control-runtime.mts',
      'packages/evidence/domain-name.mts',
    ]);
    assert.throws(() => selectPackageSources({
      modules: roots.slice(0, -1).map((source) => ({ source, dependencies: [] })),
    }, {
      maximumModules: 4,
      requiredSources: roots,
    }), /missing required CLI source.*domain-control-records/iu);
  });

  test('rejects unresolved, traversing, and incomplete dependency graphs', () => {
    assert.throws(() => selectPackageSources({ modules: [{ source: '../bin/whoisleuth.mts' }] }), /safe relative path/u);
    assert.throws(() => selectPackageSources({
      modules: [
        { source: 'bin/whoisleuth.mts', dependencies: [{ module: '../cli/missing.mts', couldNotResolve: true }] },
        { source: 'cli/runner.mts' },
      ],
    }), /could not be resolved/u);
    assert.throws(() => selectPackageSources({ modules: [{ source: 'bin/whoisleuth.mts' }] }), /cli\/runner\.mts/u);
  });

  test('preserves compact data exactly and refuses changes to compiled values', async () => {
    const staging = await mkdtemp(path.join(tmpdir(), 'cli-snapshot-'));
    try {
      const key = 'packages/relationships/common-infrastructure-snapshot.json';
      const file = path.join(staging, key);
      await mkdir(path.dirname(file), { recursive: true });
      const compact = '{"values":[1,2]}\n';
      await writeFile(file, compact);
      const snapshot = await capturePackageSourceSnapshot(staging, [key]);
      await writeFile(file, '{ "values": [1, 2] }');
      await retainInfrastructureData(staging, snapshot);
      assert.equal(await readFile(file, 'utf8'), compact);
      await writeFile(file, '{"values":[2,1]}');
      await assert.rejects(retainInfrastructureData(staging, snapshot), /differs from the admitted snapshot/u);
      assert.equal(await readFile(file, 'utf8'), '{"values":[2,1]}');
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  });

  test('rejects linked package inputs and source changes after snapshot admission', async () => {
    const repository = await mkdtemp(path.join(tmpdir(), 'whoisleuth-cli-package-source-'));
    const outside = await mkdtemp(path.join(tmpdir(), 'whoisleuth-cli-package-outside-'));
    try {
      await mkdir(path.join(repository, 'lib'));
      await writeFile(path.join(repository, 'lib', 'needed.mts'), 'export const needed = 1;\n', 'utf8');
      await writeFile(path.join(repository, 'lib', 'stable.mts'), [
        '#!/usr/bin/env node',
        '// Implementation note',
        "import { needed } from './needed.mts';",
        'export const value = needed;',
        "export const label = '/* literal */';",
      ].join('\n'), 'utf8');
      await writeFile(path.join(repository, 'lib', 'unreferenced.mts'), 'export const unreviewed = 2;\n', 'utf8');
      const snapshot = await capturePackageSourceSnapshot(repository, [
        'lib/needed.mts',
        'lib/stable.mts',
        'lib/unreferenced.mts',
      ]);
      await assertPackageSourceSnapshot(repository, snapshot);

      const assemblyRoot = path.join(repository, 'assembly');
      const sourceRoot = path.join(assemblyRoot, 'source');
      const stagingRoot = path.join(assemblyRoot, 'staging');
      await mkdir(stagingRoot, { recursive: true });
      await materializePackageSourceSnapshot(sourceRoot, snapshot);
      await writeFile(path.join(repository, 'lib', 'stable.mts'), 'export const value = 2;\n', 'utf8');
      await compilePackageSources(
        REPOSITORY_ROOT,
        assemblyRoot,
        stagingRoot,
        sourceRoot,
        ['lib/stable.mts'],
        { removeComments: true },
      );
      const compiled = await readFile(path.join(stagingRoot, 'lib', 'stable.mjs'), 'utf8');
      assert.match(compiled, /^#!\/usr\/bin\/env node\r?\n/u);
      assert.ok(compiled.includes('/* literal */'));
      assert.doesNotMatch(compiled, /Implementation note/u);
      assert.match(compiled, /\.\/needed\.mjs/u);
      assert.doesNotMatch(compiled, /value = 2/u);
      await assert.rejects(
        readFile(path.join(stagingRoot, 'lib', 'unreferenced.mjs'), 'utf8'),
        /ENOENT/u,
      );
      await assert.rejects(
        assertPackageSourceSnapshot(repository, snapshot),
        /changed during Package assembly/iu,
      );

      await writeFile(path.join(outside, 'outside.mts'), 'export const outside = true;\n', 'utf8');
      const finalLink = path.join(repository, 'final-link.mts');
      if (process.platform === 'win32') await symlink(outside, finalLink, 'junction');
      else await symlink(path.join(outside, 'outside.mts'), finalLink);
      await assert.rejects(
        capturePackageSourceSnapshot(repository, ['final-link.mts']),
        /symbolic link/iu,
      );
      await symlink(outside, path.join(repository, 'linked-directory'), process.platform === 'win32' ? 'junction' : 'dir');
      await assert.rejects(
        capturePackageSourceSnapshot(repository, ['linked-directory/outside.mts']),
        /symbolic link/iu,
      );
    } finally {
      await rm(repository, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  test('rejects a dependency-discovery hint that is absent from the materialized entrypoint closure', () => {
    assert.deepEqual(selectMaterializedPackageSources(
      ['bin/whoisleuth.mts', 'cli/runner.mts'],
      ['bin/whoisleuth.mts', 'cli/runner.mts', 'lib/needed.mts'],
    ), ['bin/whoisleuth.mts', 'cli/runner.mts', 'lib/needed.mts']);
    assert.throws(() => selectMaterializedPackageSources(
      ['bin/whoisleuth.mts', 'cli/runner.mts', 'lib/unreferenced.mts'],
      ['bin/whoisleuth.mts', 'cli/runner.mts', 'lib/needed.mts'],
    ), /not reachable from the materialised entrypoint closure/iu);
  });

  test('rejects the schema inventory even through a compiler-only edge', () => {
    const runtime = ['cli/runner.mts', 'packages/contracts/domain-control-manifest.mts'];
    assert.deepEqual(selectMaterializedPackageSources(runtime, runtime), runtime);
    assert.throws(() => selectMaterializedPackageSources(runtime, [
      ...runtime, 'packages/contracts/schema-lifecycle.mts',
    ]), /repository schema inventory/u);
  });

  test('generates a private version-aligned manifest with exact locked runtime dependencies', () => {
    const manifest = buildCliPackageManifest(rootManifest, templateManifest, lockfile);
    assert.equal(manifest.name, '@slicedearth/whoisleuth-cli');
    assert.equal(manifest.version, '1.26.0');
    assert.equal(manifest.private, true);
    assert.deepEqual(manifest.contentPolicy, { class: 'dual-use' });
    assert.deepEqual(manifest.dependencies, runtimePins);
    assert.equal(Object.hasOwn(manifest.dependencies as object, 'express'), false);
    assert.equal(Object.hasOwn(manifest, 'publishConfig'), false);
    assert.ok((manifest.files as string[]).includes('frontend/src/lib/**/*.js'));
    for (const [, destination] of CLI_PACKAGE_SUPPORT_FILES) assert.ok((manifest.files as string[]).includes(destination));
  });

  test('generates public metadata only for an explicit release candidate', () => {
    const manifest = buildCliPackageManifest(rootManifest, templateManifest, lockfile, { publicationEnabled: true });
    assert.equal(Object.hasOwn(manifest, 'private'), false);
    assert.deepEqual(manifest.publishConfig, {
      access: 'public',
      provenance: true,
    });
  });

  test('checks the reviewed archive against the exact source pins and producer digest before installation', async (t) => {
    const readJson = async (filename: string) => JSON.parse(await readFile(new URL(filename, import.meta.url), 'utf8'));
    const [root, template, lock] = await Promise.all([
      readJson('../package.json'), readJson('../packages/cli/package.template.json'), readJson('../package-lock.json'),
    ]);
    const manifest = buildCliPackageManifest(root, template, lock, { publicationEnabled: true });
    const candidate = {
      schema: 'whoisleuth.cli-package-check', version: 3,
      packageName: manifest.name, packageVersion: root.version,
      sourceModuleCount: 1, packedEntryCount: 1, packedBytes: 1, unpackedBytes: 1,
      runtimeDependencies: manifest.dependencies, installedChecks: ['help'], publicationEnabled: true,
      archiveFilename: `whoisleuth-cli-${root.version}.tgz`, archiveSha256: createHash('sha256').update('a').digest('hex'),
    };
    assert.deepEqual(validateCandidateReport(candidate, root.version).runtimeDependencies, manifest.dependencies);
    const directory = await mkdtemp(path.join(tmpdir(), 'reviewed-cli-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const original = path.join(directory, candidate.archiveFilename);
    await writeFile(original, 'a');
    await writeFile(path.join(directory, 'cli-package-report.json'), JSON.stringify(candidate));
    const args = [REPOSITORY_ROOT, directory, root.version] as const;
    const unexpected = async () => assert.fail('Unverified archive reached installation');
    await assert.rejects(checkReviewedCliInstallation(...args, '0'.repeat(64), unexpected), /digest/u);
    await assert.rejects(checkReviewedCliInstallation(...args, candidate.archiveSha256,
      async () => ({ installedChecks: ['version'] })), /installed commands/u);
    // An earlier report can hold one name twice. One completed check of that name does not cover both.
    const reportFile = path.join(directory, 'cli-package-report.json');
    const repeated = ['help', 'version', 'help'];
    await writeFile(reportFile, JSON.stringify({ ...candidate, installedChecks: repeated }));
    const installed = (...installedChecks: string[]) => checkReviewedCliInstallation(...args, candidate.archiveSha256, async () => ({ installedChecks }));
    // Checks that only the second platform has are extra, wherever they come and however many there are.
    const native = ['cmd launcher version', 'cmd launcher UTF-8 handoff', 'cmd launcher version'];
    for (const [index, missing] of repeated.entries()) {
      const rest = repeated.filter((_, position) => position !== index);
      for (const completed of [[...native, ...rest], [...rest, ...native], rest.flatMap((check, position) => [native[position]!, check])]) {
        await assert.rejects(installed(...completed), /installed commands/u, `${missing} at ${index}`);
      }
    }
    assert.equal(await installed(...native, 'help', 'help', 'version'), 6);
    await writeFile(reportFile, JSON.stringify(candidate));
    assert.equal(await checkReviewedCliInstallation(...args, candidate.archiveSha256, async (file, input) => {
      await writeFile(original, 'b');
      assert.equal(await readFile(file, 'utf8'), 'a');
      assert.deepEqual(input.manifest, manifest);
      return { installedChecks: ['help', 'native'] };
    }), 2);
    await assert.rejects(checkReviewedCliInstallation(...args, candidate.archiveSha256, unexpected), /archive bytes/u);
  });

  test('refuses an unscoped or publication-enabled template', () => {
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, name: 'whoisleuth-cli' }, lockfile), /must remain scoped/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, private: false }, lockfile), /must remain private/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, publishConfig: { access: 'public' } }, lockfile), /must not contain release-only/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, scripts: { postinstall: 'node install.mjs' } }, lockfile), /must not declare scripts/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, contentPolicy: { class: 'ordinary' } }, lockfile), /dual-use class/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, contentPolicy: { class: 'dual-use', extra: true } }, lockfile), /dual-use class/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, homepage: 'https://different.example/' }, lockfile), /shared project metadata/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, { ...templateManifest, homepage: 'https://www.whoisleuth.com/' }, lockfile), /shared project metadata/u);
  });

  test('refuses dependency ranges that drift from the reviewed lockfile', () => {
    assert.throws(() => buildCliPackageManifest(
      { ...rootManifest, dependencies: { ...rootManifest.dependencies, [selectedDependency]: '^99.0.0' } },
      templateManifest,
      lockfile,
    ), /must match the lockfile request/u);
    assert.throws(() => buildCliPackageManifest(rootManifest, templateManifest, {
      ...lockfile,
      packages: {
        ...lockfile.packages,
        [`node_modules/${selectedDependency}`]: { version: '^1.1.0' },
      },
    }), /Release version must contain major, minor, and patch/u);
    const missingRootDependency = structuredClone(rootManifest);
    Reflect.deleteProperty(missingRootDependency.dependencies, selectedDependency);
    assert.throws(() => buildCliPackageManifest(missingRootDependency, templateManifest, lockfile), /Root dependency/u);
    const missingLockedDependency = structuredClone(lockfile);
    Reflect.deleteProperty(missingLockedDependency.packages, `node_modules/${selectedDependency}`);
    assert.throws(() => buildCliPackageManifest(rootManifest, templateManifest, missingLockedDependency), /Locked dependency/u);
  });

  test('keeps arguments and the human report explicit', () => {
    assert.equal(parseArguments(['--compare-report', 'prior.json']).compareReport, 'prior.json');
    assert.throws(() => parseArguments(['--compare-report', 'prior.json', '--json']));
    assert.deepEqual(parseArguments([]), { json: false, publicationEnabled: false });
    assert.deepEqual(parseArguments(['--json']), { json: true, publicationEnabled: false });
    assert.deepEqual(parseArguments(['--release-candidate', '/tmp/release', '--tag', 'v1.26.0', '--json']), {
      json: true,
      publicationEnabled: true,
      artifactDirectory: '/tmp/release',
      expectedTag: 'v1.26.0',
    });
    assert.throws(() => parseArguments(['--publish']), /Usage/u);
    assert.throws(() => parseArguments(['--release-candidate', '/tmp/release']), /Usage/u);
    const report = {
      schema: 'whoisleuth.cli-package-check',
      version: 3,
      packageName: '@slicedearth/whoisleuth-cli',
      packageVersion: '1.26.0',
      sourceModuleCount: 156,
      packedEntryCount: 165,
      packedBytes: 700_000,
      unpackedBytes: 2_800_000,
      runtimeDependencies: {
        '@peculiar/x509': '2.0.0',
        maxmind: '5.0.7',
        parse5: '8.0.1',
        'reflect-metadata': '0.2.2',
        tldts: '7.4.10',
        undici: '8.9.0',
      },
      installedChecks: ['help', 'zero-argument-help', 'version', 'doctor', 'lookup-plan', 'direct-lookup-plan', 'completion', 'manual', 'registry-support', 'discover'],
      publicationEnabled: false,
      archiveFilename: null,
      archiveSha256: null,
    } as const;
    const files = (name: string, size: number) => new Map([[name, { bytes: Buffer.alloc(size), digestSha256: '' }]]);
    const output = formatCliPackageReport(report, {
      runtimeGraphModuleCount: 166,
      packageGraphModuleCount: 168,
      compilerSourceCount: 156,
      packedEntryCount: 165,
      archiveSha256: 'a'.repeat(64),
      sourceAdmission: { modules: { bytes: 7_915_618, limit: 8_388_608 }, documents: { bytes: 433_443, limit: 524_288 }, total: { bytes: 8_349_061, limit: 8_912_896 } },
      sourceBreakdown: sourceBreakdown(files('example.mts', 42), files('guide.md', 19), files('manifest.json', 56)),
    }, { ...report, packedBytes: report.packedBytes - 50, unpackedBytes: report.unpackedBytes + 81 });
    assert.match(output, /42 module bytes, 19 support bytes, 56 metadata bytes/u);
    assert.match(output, /manifest\.json \(56\).*example\.mts \(42\).*guide\.md \(19\)/u);
    assert.match(output, /\+50 packed bytes, -81 unpacked bytes, 0 entries/u);
    assert.match(output, /Publication: disabled/u);
    assert.match(output, /Module source bytes: 7915618 used \/ 8388608 limit \/ 472990 remaining/u);
    assert.match(output, /Document and manifest source bytes: 433443 used \/ 524288 limit \/ 90845 remaining/u);
    assert.match(output, /Total source bytes: 8349061 used \/ 8912896 limit \/ 563835 remaining/u);
    assert.match(output, new RegExp(`Archive headroom: ${MAX_CLI_PACKAGE_PACKED_BYTES - 700_000} of ${MAX_CLI_PACKAGE_PACKED_BYTES} packed`, 'u'));
    // Without the maintainer inventory, the report alone cannot claim source headroom.
    assert.doesNotMatch(formatCliPackageReport(report), /source bytes/u);
    assert.match(output, /Runtime dependency graph: 166 modules/u);
    assert.match(output, /Package dependency graph: 168 modules/u);
    assert.match(output, /Compiler source closure: 156 sources/u);
    assert.match(output, /Runtime dependencies: @peculiar\/x509@2\.0\.0, maxmind@5\.0\.7, parse5@8\.0\.1, reflect-metadata@0\.2\.2, tldts@7\.4\.10, undici@8\.9\.0/u);
    assert.match(output, /Installed checks: help, zero-argument-help, version, doctor, lookup-plan, direct-lookup-plan, completion, manual, registry-support, discover/u);
  });
});

describe('installed CLI dependency parity', () => {
  const locked = (name: string, version: string, extra: Record<string, unknown> = {}) => ({
    version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity: `sha512-${Buffer.from(`${name}@${version}`).toString('base64')}`, ...extra,
  });
  const cli = '@example/cli';
  // `native-gated` is reached only through an optional edge, but its lock entry has no
  // application-wide optional flag. `legacy` needs an older engine than the direct one.
  const reviewed = optionalPackageLock({ name: cli, version: '1.0.0', license: 'AGPL-3.0-only', dependencies: { parent: '1.0.0', engine: '2.0.0' } }, { packages: {
    '': { dependencies: { parent: '1.0.0', engine: '2.0.0' } },
    'node_modules/parent': locked('parent', '1.0.0', { dependencies: { child: '^1.0.0', legacy: '^1.0.0' }, optionalDependencies: { 'native-gated': '1.0.0' }, peerDependencies: { engine: '^2.0.0' } }),
    'node_modules/child': locked('child', '1.0.0'),
    'node_modules/legacy': locked('legacy', '1.0.0', { dependencies: { engine: '^1.0.0' } }),
    'node_modules/legacy/node_modules/engine': locked('engine', '1.0.0'),
    'node_modules/engine': locked('engine', '2.0.0'),
    'node_modules/native-gated': locked('native-gated', '1.0.0', { os: ['win32'] }),
    'node_modules/unrelated': locked('unrelated', '9.0.0'),
  } });
  // A fresh consumer install: child is nested under its parent and the OS-gated package is absent.
  const installation = (changes: Record<string, unknown> = {}) => ({ lockfileVersion: 3, packages: {
    '': { dependencies: { [cli]: '^1.0.0' } },
    [`node_modules/${cli}`]: { version: '1.0.0', resolved: 'file:../candidate.tgz', integrity: 'sha512-Y2xp' },
    'node_modules/parent': locked('parent', '1.0.0'),
    'node_modules/parent/node_modules/child': locked('child', '1.0.0'),
    'node_modules/legacy': locked('legacy', '1.0.0'),
    'node_modules/legacy/node_modules/engine': locked('engine', '1.0.0'),
    'node_modules/engine': locked('engine', '2.0.0'),
    ...changes,
  } });
  const check = (value: unknown) => assertInstalledPackageDependencies(value, reviewed, ['parent', 'engine'], cli,
    { installedFrom: `node_modules/${cli}`, requireReviewedClosure: true });

  test('admits valid nesting and an absent package reached only through an optional edge', () => {
    assert.equal((reviewed.packages['node_modules/native-gated'] as Record<string, unknown>).optional, undefined);
    assert.equal(check(installation()), 5);
    assert.equal(check(installation({ 'node_modules/native-gated': locked('native-gated', '1.0.0') })), 6);
    assert.equal(Object.hasOwn(reviewed.packages, 'node_modules/unrelated'), false);
  });

  test('rejects a changed transitive version or integrity even when direct declarations agree', () => {
    const child = 'node_modules/parent/node_modules/child';
    assert.throws(() => check(installation({ [child]: locked('child', '1.0.1') })), /child@1\.0\.1 differs from the reviewed lockfile/u);
    assert.throws(() => check(installation({ [child]: { ...locked('child', '1.0.0'), integrity: 'sha512-b3RoZXI=' } })), /child@1\.0\.0 differs from the reviewed lockfile/u);
  });

  test('rejects unidentified, missing mandatory and wrongly resolved direct dependencies', () => {
    assert.throws(() => check(installation({ 'node_modules/extra': locked('extra', '1.0.0') })), /extra@1\.0\.0 differs/u);
    const { 'node_modules/parent/node_modules/child': _child, ...withoutChild } = installation().packages;
    assert.throws(() => check({ lockfileVersion: 3, packages: withoutChild }), /Reviewed runtime dependency child is missing/u);
    // engine@1.0.0 is a reviewed identity elsewhere in the closure, so the inventory admits it,
    // but the CLI would resolve it ahead of the reviewed direct engine@2.0.0.
    assert.throws(() => check(installation({ [`node_modules/${cli}/node_modules/engine`]: locked('engine', '1.0.0') })), /direct dependency engine does not resolve/u);
    const { 'node_modules/parent': _parent, ...withoutParent } = installation().packages;
    assert.throws(() => check({ lockfileVersion: 3, packages: withoutParent }), /direct dependency parent does not resolve/u);
  });
});
