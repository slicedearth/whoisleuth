import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compareCliFootprints, measureDependencies, readCliFootprint } from '../tools/cli-footprint.mts';
import { parseArguments } from '../tools/cli-package.mts';
import { MAX_CLI_DOCUMENT_SOURCE_BYTES, MAX_CLI_MODULE_SOURCE_BYTES, MAX_CLI_PACKAGE_UNPACKED_BYTES, MAX_CLI_TOTAL_SOURCE_BYTES } from '../tools/cli-package-contract.mts';

const earlier = {
  format: 1, platform: 'linux-x64-glibc', version: '1.0.0', packedBytes: 300, sourceBytes: 500,
  files: { 'cli/old.mjs': 80, 'cli/runner.mjs': 100, NOTICE: 10 },
  dependencies: { 'node_modules/parser': 100, 'node_modules/decoder': 300 },
};

test('footprint modes are private, explicit and separate from release reports', () => {
  assert.equal(parseArguments(['--footprint']).footprint, true);
  assert.equal(parseArguments(['--compare-footprint', 'prior.json']).compareFootprint, 'prior.json');
  for (const args of [
    ['--compare-footprint'], ['--compare-footprint', '--json'], ['--footprint', '--json'],
    ['--release-candidate', 'build', '--tag', 'v1.0.0', '--footprint'],
  ]) assert.throws(() => parseArguments(args));
});

test('compares archive and installation separately and reports additions and removals', () => {
  const before = readCliFootprint(earlier);
  const after = readCliFootprint({
    ...earlier, version: '1.1.0', packedBytes: 275, sourceBytes: 510,
    files: { 'cli/new.mjs': 10, 'cli/runner.mjs': 120, NOTICE: 10 },
    dependencies: { 'node_modules/parser': 200, 'node_modules/new': 50 },
  });
  const text = compareCliFootprints(before, after);
  assert.match(text, /Source inputs: \+10 bytes; packed archive: -25 bytes/u);
  assert.match(text, /Unpacked archive files: -50 bytes; 3 changed/u);
  assert.match(text, /-80  cli\/old\.mjs[\s\S]+\+20  cli\/runner\.mjs[\s\S]+\+10  cli\/new\.mjs/u);
  assert.match(text, /outside the archive: -150 bytes; 3 changed/u);
  assert.match(text, /-300  node_modules\/decoder/u);
  assert.doesNotMatch(text, /NOTICE|\(modules/u, 'an earlier measurement has no separate kinds');
  assert.throws(() => compareCliFootprints(before, { ...after, platform: 'linux-x64-musl' }), /platform/u);
});

test('modules and documents are measured against their own limits and must add up to the total', () => {
  const measured = (modules: unknown, documents: unknown, sourceBytes: number) => readCliFootprint({ ...earlier, sourceBytes, sources: { modules, documents } });
  assert.match(compareCliFootprints(measured(400, 100, 500), measured(390, 120, 510)), /Source inputs: \+10 bytes \(modules -10, documents and manifests \+20\)/u);
  assert.deepEqual(measured(MAX_CLI_MODULE_SOURCE_BYTES, MAX_CLI_DOCUMENT_SOURCE_BYTES, MAX_CLI_TOTAL_SOURCE_BYTES).sources, { modules: MAX_CLI_MODULE_SOURCE_BYTES, documents: MAX_CLI_DOCUMENT_SOURCE_BYTES });
  for (const [modules, documents, total] of [
    [400, 99, 500], [MAX_CLI_MODULE_SOURCE_BYTES + 1, 1, MAX_CLI_MODULE_SOURCE_BYTES + 2], [1, MAX_CLI_DOCUMENT_SOURCE_BYTES + 1, MAX_CLI_DOCUMENT_SOURCE_BYTES + 2],
    ['400', 100, 500], [500, undefined, 500], [-1, 501, 500],
  ] as const) assert.throws(() => measured(modules, documents, total), TypeError);
  assert.throws(() => readCliFootprint({ ...earlier, sourceBytes: MAX_CLI_TOTAL_SOURCE_BYTES + 1 }), TypeError);
});

test('rejects malformed measurements and unsafe labels in supplied baselines', () => {
  for (const change of [
    { format: 2 }, { platform: 'other\nplatform' }, { version: '1' },
    { packedBytes: -1 }, { sourceBytes: 1.5 }, { files: { '/outside': 3 } },
    { files: { 'cli/../outside': 3 } }, { files: { 'cli/terminal\u001b': 4 } },
    { files: { a: MAX_CLI_PACKAGE_UNPACKED_BYTES, b: 1 } },
    { dependencies: { 'node_modules/../private': 3 } }, { dependencies: {} },
  ]) assert.throws(() => readCliFootprint({ ...earlier, ...change }));
});

test('counts nested installs once and never follows links or inventories the CLI itself', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cli-inventory-'));
  const first = 'node_modules/parser', nested = first + '/node_modules/decoder';
  try {
    await mkdir(path.join(root, nested), { recursive: true });
    await writeFile(path.join(root, nested, 'index.js'), 'sixsix');
    await writeFile(path.join(root, first, 'index.js'), 'four');
    const evidence = {
      packageName: '@example/cli',
      manifestSha256: { [first]: 'a', [nested]: 'b', 'node_modules/@example/cli': 'c', 'node_modules/optional': null },
    };
    assert.deepEqual(measureDependencies(root, evidence), { [first]: 4, [nested]: 6 });
    await symlink(path.join(root, 'node_modules'), path.join(root, 'node_modules/@scope'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => measureDependencies(root, {
      ...evidence, manifestSha256: { 'node_modules/@scope/parser': 'c' },
    }), /directory/u);
    await symlink(root, path.join(root, first, 'loop'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => measureDependencies(root, evidence), /regular files|directory/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
