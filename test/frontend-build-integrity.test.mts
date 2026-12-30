import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';

import {
  assertFrontendBuildIntegrity,
  cleanFrontendBuildArtifacts,
  FRONTEND_BUILD_INTEGRITY_MARKER,
  FRONTEND_BUILD_INTEGRITY_VERSION,
  frontendBuildInputPaths,
  frontendProductionChunk,
  parseFrontendBuildIntegritySnapshot,
  recordFrontendBuildIntegrity,
} from '../tools/frontend-build-integrity.mts';
import { readFrontendRouteNodes } from '../tools/frontend-loading-report.mts';
import {
  createHostedBrowserWorkspace,
  HOSTED_BROWSER_DIAGNOSTIC_LIMITS,
  runHostedBrowserWorkspace,
  withRehearsalCheckout,
} from '../tools/hosted-browser-workspace.mts';
import { playwrightRunArtifacts } from '../tools/playwright-run-artifacts.mts';
import { RELEASE_IDENTITY_PATHS } from '../tools/release-version-check.mts';

const REVISION = '0123456789abcdef0123456789abcdef01234567';
const ENVIRONMENT = Object.freeze({ WHOISLEUTH_BUILD_REVISION: REVISION });
const SOURCE_DIRECTORIES = ['cli', 'frontend/src', 'frontend/static', 'lib', 'packages', 'tools'];
const SOURCE_FILES = [
  '.nvmrc',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'frontend/package.json',
  'frontend/tsconfig.json',
  'frontend/vite.config.ts',
];

function write(root: string, relative: string, source: string | Buffer): void {
  const filename = path.join(root, relative);
  mkdirSync(path.dirname(filename), { recursive: true });
  writeFileSync(filename, source);
}

function fixtureRepository(context: { after(callback: () => void): void }): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'whoisleuth-frontend-integrity-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  for (const directory of SOURCE_DIRECTORIES) {
    mkdirSync(path.join(root, directory), { recursive: true });
    write(root, `${directory}/.fixture`, `${directory}\n`);
  }
  for (const relative of SOURCE_FILES) write(root, relative, `${relative}\n`);
  write(root, 'package.json', JSON.stringify({ name: 'fixture-root', private: true, type: 'module', workspaces: ['frontend'] }));
  write(root, 'frontend/package.json', JSON.stringify({ name: 'fixture-frontend', private: true, type: 'module' }));
  write(root, 'package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': {}, frontend: {} } }));
  write(root, 'frontend/src/app.ts', 'export const app = true;\n');

  const script = 'console.log("fixture");\n';
  const style = 'body{color:black}\n';
  const html = [
    '<!doctype html>',
    '<link rel="stylesheet" href="./_app/immutable/assets/app.A.css">',
    '<script type="module" src="./_app/immutable/entry/app.A.js"></script>',
    '',
  ].join('\n');
  const redirect = '<script>location.href="/";</script>\n';
  const manifest = {
    '.svelte-kit/generated/build/client-optimized/app.js': { name: 'entry/app', file: '_app/immutable/entry/app.A.js' },
    'src/app.ts': {
      file: '_app/immutable/entry/app.A.js',
      css: ['_app/immutable/assets/app.A.css'],
    },
  };
  for (const [relative, source] of [
    ['frontend/.svelte-kit/generated/build/client-optimized/app.js', 'export const dictionary = {"/": [2]};\n'],
    ['frontend/.svelte-kit/output/client/_app/immutable/entry/app.A.js', script],
    ['frontend/.svelte-kit/output/client/_app/immutable/assets/app.A.css', style],
    ['frontend/.svelte-kit/output/client/.vite/manifest.json', JSON.stringify(manifest)],
    ['frontend/.svelte-kit/output/prerendered/pages/index.html', html],
    ['frontend/.svelte-kit/output/prerendered/pages/redirect.html', redirect],
    ['frontend/build/_app/immutable/entry/app.A.js', script],
    ['frontend/build/_app/immutable/assets/app.A.css', style],
    ['frontend/build/index.html', html],
    ['frontend/build/redirect.html', redirect],
  ] as const) write(root, relative, source);
  return root;
}

function markerObject(root: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(root, FRONTEND_BUILD_INTEGRITY_MARKER), 'utf8')) as Record<string, unknown>;
}

function initialiseFixtureCheckout(root: string): void {
  write(root, '.gitignore', [
    'node_modules',
    'frontend/build/',
    'frontend/build-identity.json',
    'frontend/.svelte-kit/',
    '.DS_Store',
    '',
  ].join('\n'));
  mkdirSync(path.join(root, 'node_modules'));
  for (const args of [['init', '--quiet'], ['add', '--all']] as const) {
    const child = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
  }
}

function diagnosticWorkspace(context: { after(callback: () => void): void }) {
  const repository = fixtureRepository(context);
  initialiseFixtureCheckout(repository);
  recordFrontendBuildIntegrity(repository, ENVIRONMENT);
  const workspace = createHostedBrowserWorkspace(repository, ENVIRONMENT);
  context.after(workspace.dispose);
  return { repository, workspace };
}

function writeDiagnosticFixture(root: string, environment: NodeJS.ProcessEnv) {
  const artifacts = playwrightRunArtifacts(environment);
  const files = [
    [artifacts.jsonResults, '{"fixture":"result"}\n'],
    [`${artifacts.testResults}/failed-check/trace.zip`, 'fixture trace'],
    [`${artifacts.testResults}/failed-check/test-failed-1.png`, 'fixture screenshot'],
    [`${artifacts.htmlReport}/index.html`, '<p>Fixture report</p>'],
  ] as const;
  for (const [relative, source] of files) write(root, relative, source);
  write(root, artifacts.authFile, '{"fixture":"authentication"}');
  return { artifacts, files };
}

function assertRetainedDiagnosticPath(filename: string, type: 'file' | 'directory'): void {
  const metadata = lstatSync(filename);
  assert.equal(type === 'file' ? metadata.isFile() : metadata.isDirectory(), true);
  // Windows inherits the temporary directory's ACL; its mode bits cannot
  // attest that access policy. File identity and pruning assertions still run.
  if (process.platform !== 'win32') assert.equal(metadata.mode & 0o777, type === 'file' ? 0o600 : 0o700);
}

describe('hosted browser workspace diagnostics', () => {
  test('ignores Finder metadata next to compiled sources but still fingerprints static inputs', (context) => {
    const repository = fixtureRepository(context);
    initialiseFixtureCheckout(repository);
    write(repository, 'lib/.DS_Store', 'local Finder metadata');
    const snapshot = recordFrontendBuildIntegrity(repository, ENVIRONMENT);
    assert.equal(snapshot.source.files.some(file => file.path === 'lib/.DS_Store'), false);
    const workspace = createHostedBrowserWorkspace(repository, ENVIRONMENT);
    context.after(workspace.dispose);
    assert.deepEqual(assertFrontendBuildIntegrity(workspace.root, ENVIRONMENT), snapshot);
    assert.equal(existsSync(path.join(workspace.root, 'lib/.DS_Store')), false);
    assert.equal(existsSync(path.join(repository, 'lib/.DS_Store')), true);
    write(repository, 'frontend/static/.DS_Store', 'static input');
    assert.throws(() => assertFrontendBuildIntegrity(repository, ENVIRONMENT), /stale or mixed/u);
  });

  test('preserves hoisted and workspace-local dependencies without builder intermediates', (context) => {
    const repository = fixtureRepository(context);
    initialiseFixtureCheckout(repository);
    const manifest = JSON.stringify({ name: '@fixture/plugin', type: 'module', exports: './index.js' });
    for (const root of ['node_modules', 'frontend/node_modules']) {
      write(repository, `${root}/@fixture/plugin/package.json`, manifest);
      write(repository, `${root}/@fixture/plugin/index.js`, `export const location = ${JSON.stringify(root)};\n`);
    }
    write(repository, 'frontend/vite.config.ts', 'import { location } from "@fixture/plugin"; export default { location };\n');
    const snapshot = recordFrontendBuildIntegrity(repository, ENVIRONMENT);
    const workspace = createHostedBrowserWorkspace(repository, ENVIRONMENT);
    context.after(workspace.dispose);
    assert.deepEqual(assertFrontendBuildIntegrity(workspace.root, ENVIRONMENT), snapshot);
    for (const root of ['', 'frontend']) {
      const resolved = createRequire(path.join(workspace.root, root, 'package.json')).resolve('@fixture/plugin');
      assert.equal(resolved, realpathSync(path.join(repository, root, 'node_modules/@fixture/plugin/index.js')));
    }
    assert.equal(existsSync(path.join(workspace.root, 'frontend/.svelte-kit')), false);
    workspace.dispose();
    assert.equal(existsSync(path.join(repository, 'frontend/node_modules/@fixture/plugin/index.js')), true);
  });

  test('upgrade rehearsals resolve packages inside the copy and remove it even after a late refusal', async context => {
    const repository = fixtureRepository(context);
    initialiseFixtureCheckout(repository);
    const location = 'node_modules/fixture/index.js';
    write(repository, location, 'original');
    let temporary = '';
    await assert.rejects(withRehearsalCheckout(repository, async root => {
      temporary = root;
      const resolved = createRequire(path.join(root, 'package.json')).resolve('fixture');
      await Promise.resolve();
      assert.equal(resolved, path.join(root, location));
      writeFileSync(resolved, 'changed');
      throw new Error('fixture refusal');
    }), /fixture refusal/u);
    assert.ok(temporary);
    assert.equal(existsSync(temporary), false);
    assert.equal(readFileSync(path.join(repository, location), 'utf8'), 'original');
  });

  test('rejects dependency directories reached through links or undeclared checkout owners', (context) => {
    const repository = fixtureRepository(context);
    initialiseFixtureCheckout(repository);
    symlinkSync(path.join(repository, 'node_modules'), path.join(repository, 'frontend/node_modules'), 'dir');
    recordFrontendBuildIntegrity(repository, ENVIRONMENT);
    assert.throws(() => createHostedBrowserWorkspace(repository, ENVIRONMENT), /without linked traversal/u);
    rmSync(path.join(repository, 'frontend/node_modules'));
    write(repository, 'package-lock.json', JSON.stringify({ packages: { '': {}, missing: {} } }));
    recordFrontendBuildIntegrity(repository, ENVIRONMENT);
    assert.throws(() => createHostedBrowserWorkspace(repository, ENVIRONMENT), /checked-out package manifest/u);
  });

  test('keeps focused failure and interruption diagnostics private without changing the contributor checkout', (context) => {
    for (const outcome of ['failed', 'interrupted'] as const) {
      const { repository, workspace } = diagnosticWorkspace(context);
      const root = workspace.root;
      const { files, artifacts } = writeDiagnosticFixture(root, {});
      const before = readFileSync(path.join(repository, 'package.json'));
      symlinkSync(path.join(root, 'package.json'), path.join(root, artifacts.testResults, 'source-link'));
      const excessive = path.join(root, artifacts.testResults, 'excessive.bin');
      writeFileSync(excessive, '');
      truncateSync(excessive, HOSTED_BROWSER_DIAGNOSTIC_LIMITS.fileBytes + 1);
      const retained = workspace.retainDiagnostics(outcome);
      context.after(() => rmSync(retained.directory, { recursive: true, force: true }));
      assert.notEqual(retained.directory, repository);
      assertRetainedDiagnosticPath(retained.directory, 'directory');
      for (const [relative, expected] of files) {
        assert.equal(readFileSync(path.join(root, relative), 'utf8'), expected);
        assert.equal(readFileSync(path.join(retained.directory, relative), 'utf8'), expected);
        assertRetainedDiagnosticPath(path.join(retained.directory, relative), 'file');
      }
      assert.deepEqual(readFileSync(path.join(repository, 'package.json')), before);
      assert.equal(existsSync(path.join(repository, 'node_modules')), true);
      for (const relative of ['package.json', 'node_modules', 'frontend', artifacts.authFile,
        `${artifacts.testResults}/source-link`, `${artifacts.testResults}/excessive.bin`]) {
        assert.equal(existsSync(path.join(retained.directory, relative)), false, relative);
      }
      const metadata = JSON.parse(readFileSync(path.join(retained.directory, 'diagnostics.json'), 'utf8'));
      assert.equal(metadata.outcome, outcome);
      assert.equal(metadata.retainedFiles, 4);
      assert.equal(metadata.omittedEntries, 2);
    }
  });

  test('retains available failure and interruption evidence at its original paths after cleanup', async (context) => {
    for (const exit of [2, 130]) {
      const { repository, workspace } = diagnosticWorkspace(context);
      const performance = writeDiagnosticFixture(workspace.root, { WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance' });
      const functional = writeDiagnosticFixture(workspace.root, {
        WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'functional', WHOISLEUTH_PLAYWRIGHT_SHARD: '1/4',
      });
      const messages: string[] = [];
      assert.equal(await runHostedBrowserWorkspace(workspace, async () => exit, () => false, (text) => messages.push(text)), exit);

      for (const [relative, source] of [...performance.files, ...functional.files]) {
        const filename = path.join(workspace.root, relative);
        assert.equal(readFileSync(filename, 'utf8'), source);
        assertRetainedDiagnosticPath(filename, 'file');
      }
      for (const relative of [
        ...SOURCE_DIRECTORIES, 'node_modules', 'package.json', FRONTEND_BUILD_INTEGRITY_MARKER,
        performance.artifacts.authFile, functional.artifacts.authFile,
      ]) assert.equal(existsSync(path.join(workspace.root, relative)), false, relative);
      assert.equal(existsSync(path.join(repository, 'node_modules')), true);
      assert.equal(existsSync(path.join(repository, 'frontend/build/index.html')), true);
      assertRetainedDiagnosticPath(workspace.root, 'directory');
      const summary = JSON.parse(readFileSync(path.join(workspace.root, 'diagnostics.json'), 'utf8'));
      assert.equal(summary.revision, REVISION);
      assert.equal(summary.outcome, exit === 130 ? 'interrupted' : 'failed');
      assert.equal(summary.retainedFiles, 8);
      assert.equal(summary.omittedEntries, 0);
      assert.equal(messages.length, 1);
      assert.ok(messages[0]!.includes(workspace.root));
    }
  });

  test('retains diagnostics for thrown validation failures and a signalled interruption', async (context) => {
    const { workspace } = diagnosticWorkspace(context);
    const { files } = writeDiagnosticFixture(workspace.root, { WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance' });
    const failure = new Error('Fixture result validation failed.');
    await assert.rejects(runHostedBrowserWorkspace(workspace, async () => { throw failure; }, () => true, () => {}), (error) => error === failure);
    assert.equal(JSON.parse(readFileSync(path.join(workspace.root, 'diagnostics.json'), 'utf8')).outcome, 'interrupted');
    for (const [relative] of files) assert.equal(existsSync(path.join(workspace.root, relative)), true);
    assert.equal(existsSync(path.join(workspace.root, 'frontend')), false);
  });

  test('removes the complete owned workspace after success and preserves the original checkout', async (context) => {
    const { repository, workspace } = diagnosticWorkspace(context);
    writeDiagnosticFixture(workspace.root, { WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance' });
    assert.equal(await runHostedBrowserWorkspace(workspace, async () => 0, () => false, () => assert.fail('Success must not retain diagnostics.')), 0);
    assert.equal(existsSync(workspace.root), false);
    assert.equal(existsSync(path.join(repository, 'node_modules')), true);
    assert.equal(existsSync(path.join(repository, 'frontend/build/index.html')), true);
  });

  test('does not report success when interruption arrives during final verification', async (context) => {
    const { workspace } = diagnosticWorkspace(context);
    writeDiagnosticFixture(workspace.root, { WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance' });
    const exit = await runHostedBrowserWorkspace(workspace, async () => 0, () => true, () => {});
    assert.equal(exit, 130);
    assert.equal(JSON.parse(readFileSync(path.join(workspace.root, 'diagnostics.json'), 'utf8')).outcome, 'interrupted');
  });

  test('records an early failure honestly when no browser diagnostics were produced', async (context) => {
    const { workspace } = diagnosticWorkspace(context);
    await runHostedBrowserWorkspace(workspace, async () => 2, () => false, () => {});
    const summary = JSON.parse(readFileSync(path.join(workspace.root, 'diagnostics.json'), 'utf8'));
    assert.equal(summary.retainedFiles, 0);
    assert.equal(summary.retainedBytes, 0);
    assert.equal(summary.omittedEntries, 0);
    assert.equal(summary.outcome, 'failed');
  });

  test('bounds retained files and bytes without reading oversized diagnostic contents', (context) => {
    const { workspace } = diagnosticWorkspace(context);
    const artifacts = playwrightRunArtifacts({ WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance' });
    const excessiveFile = path.join(workspace.root, artifacts.testResults, 'oversized.zip');
    write(workspace.root, `${artifacts.testResults}/oversized.zip`, '');
    truncateSync(excessiveFile, HOSTED_BROWSER_DIAGNOSTIC_LIMITS.fileBytes + 1);
    for (let index = 0; index < 3; index += 1) {
      const relative = `${artifacts.testResults}/trace-${index}.zip`;
      write(workspace.root, relative, '');
      truncateSync(path.join(workspace.root, relative), HOSTED_BROWSER_DIAGNOSTIC_LIMITS.fileBytes);
    }
    const retained = workspace.retainDiagnostics('failed');
    assert.equal(existsSync(excessiveFile), false);
    assert.equal(retained.retainedFiles, 2);
    assert.equal(retained.retainedBytes, HOSTED_BROWSER_DIAGNOSTIC_LIMITS.totalBytes);
    assert.equal(retained.omittedEntries, 2);
  });

  test('bounds diagnostic entry counts and depth and removes links without following them', (context) => {
    const { repository, workspace } = diagnosticWorkspace(context);
    const artifacts = playwrightRunArtifacts({ WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance' });
    const external = path.join(repository, 'private-fixture.txt');
    write(repository, 'private-fixture.txt', 'must remain untouched');
    const mode = lstatSync(external).mode;
    mkdirSync(path.join(workspace.root, artifacts.testResults), { recursive: true });
    symlinkSync(repository, path.join(workspace.root, artifacts.testResults, 'external'));
    symlinkSync(path.join(repository, 'missing'), path.join(workspace.root, artifacts.testResults, 'dangling'));
    linkSync(external, path.join(workspace.root, artifacts.testResults, 'hardlink.txt'));
    const deep = `${artifacts.testResults}/${'nested/'.repeat(HOSTED_BROWSER_DIAGNOSTIC_LIMITS.depth)}trace.zip`;
    write(workspace.root, deep, 'too deep');
    for (let index = 0; index < HOSTED_BROWSER_DIAGNOSTIC_LIMITS.entries; index += 1) {
      write(workspace.root, `${artifacts.testResults}/entry-${index}.txt`, '');
    }
    const retained = workspace.retainDiagnostics('interrupted');
    assert.ok(retained.retainedFiles <= HOSTED_BROWSER_DIAGNOSTIC_LIMITS.entries);
    assert.ok(retained.omittedEntries >= 4);
    for (const name of ['external', 'dangling', 'hardlink.txt']) {
      assert.equal(lstatSync(path.join(workspace.root, artifacts.testResults, name), { throwIfNoEntry: false }), undefined);
    }
    assert.equal(existsSync(path.join(workspace.root, deep)), false);
    assert.equal(readFileSync(external, 'utf8'), 'must remain untouched');
    assert.equal(lstatSync(external).mode, mode);
  });

  test('does not erase the workspace if diagnostic retention itself fails', async (context) => {
    const { workspace } = diagnosticWorkspace(context);
    const failure = new Error('Fixture retention failure.');
    await assert.rejects(runHostedBrowserWorkspace({
      ...workspace,
      retainDiagnostics: () => { throw failure; },
      dispose: () => assert.fail('Retention failure must not erase the source evidence.'),
    }, async () => 2, () => false, () => {}), (error) => (
      error instanceof Error && error.cause === failure && error.message.includes(workspace.root)
    ));
    assert.equal(existsSync(workspace.root), true);
  });
});

describe('frontend build integrity', () => {
  test('binds the current generated route source to the recorded build, including in-place edits', (context) => {
    const root = fixtureRepository(context);
    const snapshot = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    const frontend = path.join(root, 'frontend');
    const manifest = JSON.parse(readFileSync(path.join(frontend, '.svelte-kit/output/client/.vite/manifest.json'), 'utf8'));
    assert.deepEqual(readFrontendRouteNodes(frontend, manifest, snapshot.generatedRouteSource), [{ routeKey: '/', pageNode: 2, layoutNodes: [] }]);
    // The manifest, selected path and served bytes remain unchanged.
    write(root, `frontend/${snapshot.generatedRouteSource.path}`, 'export const dictionary = {"/": [3]};\n');
    assert.deepEqual(assertFrontendBuildIntegrity(root, ENVIRONMENT), snapshot);
    assert.throws(() => readFrontendRouteNodes(frontend, manifest, snapshot.generatedRouteSource), /recorded build identity/u);
    const malformed = { ...snapshot, generatedRouteSource: { ...snapshot.generatedRouteSource, path: 'outside.js' } };
    assert.throws(() => parseFrontendBuildIntegritySnapshot(JSON.stringify(malformed)), /path or byte bounds/u);
  });
  test('worker outputs require a manifest identity and remain verified without builder intermediates', (context) => {
    const root = fixtureRepository(context);
    const workerSource = 'src/lib/workers/search.worker.ts';
    const workerOutput = '_app/immutable/workers/search.A.js';
    write(root, `frontend/${workerSource}`, 'self.postMessage("ready");\n');
    write(root, `frontend/.svelte-kit/output/client/${workerOutput}`, 'self.postMessage("ready");\n');
    write(root, `frontend/build/${workerOutput}`, 'self.postMessage("ready");\n');
    assert.throws(() => recordFrontendBuildIntegrity(root, ENVIRONMENT), /immutable client assets do not exactly match/u);
    const manifestFile = path.join(root, 'frontend/.svelte-kit/output/client/.vite/manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    manifest[workerSource] = { file: workerOutput, assets: [] };
    writeFileSync(manifestFile, JSON.stringify(manifest));
    const recorded = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    assert.equal(frontendProductionChunk(recorded, workerSource), `/${workerOutput}`);
    rmSync(path.join(root, 'frontend/.svelte-kit'), { recursive: true });
    assert.deepEqual(assertFrontendBuildIntegrity(root, ENVIRONMENT), recorded);
    write(root, `frontend/build/${workerOutput}`, 'self.postMessage("changed");\n');
    assert.throws(() => assertFrontendBuildIntegrity(root, ENVIRONMENT), /build is stale or mixed/u);
  });

  test('records deterministic served bytes and verifies them after an absolute-root move', (context) => {
    const root = fixtureRepository(context);
    const first = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    assert.equal(first.runtime.revision, REVISION);
    assert.equal(first.served.fileCount, 4);
    assert.equal(first.htmlDocuments, 2);
    assert.equal(first.immutableReferences, 2);
    assert.equal(first.browserTestSupport.modules.length, 1);
    assert.equal(frontendProductionChunk(first, 'src/app.ts'), '/_app/immutable/entry/app.A.js');
    assert.deepEqual(assertFrontendBuildIntegrity(root, ENVIRONMENT), first);

    const copied = mkdtempSync(path.join(os.tmpdir(), 'whoisleuth-frontend-integrity-copy-'));
    context.after(() => rmSync(copied, { recursive: true, force: true }));
    cpSync(root, copied, { recursive: true });
    assert.deepEqual(assertFrontendBuildIntegrity(copied, ENVIRONMENT), first);
  });

  test('verifies the exact downloaded artifact without SvelteKit build intermediates', (context) => {
    const root = fixtureRepository(context);
    const retained = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    const artifact = mkdtempSync(path.join(os.tmpdir(), 'whoisleuth-frontend-artifact-only-'));
    context.after(() => rmSync(artifact, { recursive: true, force: true }));

    for (const directory of SOURCE_DIRECTORIES) {
      cpSync(path.join(root, directory), path.join(artifact, directory), { recursive: true });
    }
    for (const relative of SOURCE_FILES) {
      const destination = path.join(artifact, relative);
      mkdirSync(path.dirname(destination), { recursive: true });
      cpSync(path.join(root, relative), destination);
    }
    cpSync(path.join(root, 'frontend/build'), path.join(artifact, 'frontend/build'), { recursive: true });
    cpSync(
      path.join(root, FRONTEND_BUILD_INTEGRITY_MARKER),
      path.join(artifact, FRONTEND_BUILD_INTEGRITY_MARKER),
    );

    assert.equal(existsSync(path.join(artifact, 'frontend/.svelte-kit')), false);
    const verified = assertFrontendBuildIntegrity(artifact, ENVIRONMENT);
    assert.deepEqual(verified, retained);
    assert.equal(frontendProductionChunk(verified, 'src/app.ts'), '/_app/immutable/entry/app.A.js');
  });

  test('materialises local browser verification from only checkout files and declared artefacts', (context) => {
    const root = fixtureRepository(context);
    write(root, 'test/removed.test.mts', 'export const removed = true;\n');
    initialiseFixtureCheckout(root);
    rmSync(path.join(root, 'test/removed.test.mts'));
    write(root, 'test/replacement.test.mts', 'export const replacement = true;\n');
    const retained = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    const workspace = createHostedBrowserWorkspace(root, ENVIRONMENT);
    context.after(workspace.dispose);

    assert.equal(workspace.root, realpathSync(workspace.root));
    assert.equal(existsSync(path.join(workspace.root, 'frontend/.svelte-kit')), false);
    assert.equal(existsSync(path.join(workspace.root, 'frontend/build/index.html')), true);
    assert.equal(existsSync(path.join(workspace.root, 'test/removed.test.mts')), false);
    assert.equal(readFileSync(path.join(workspace.root, 'test/replacement.test.mts'), 'utf8'), 'export const replacement = true;\n');
    const verified = assertFrontendBuildIntegrity(workspace.root, {
      WHOISLEUTH_BUILD_REVISION: retained.runtime.revision,
    });
    assert.equal(frontendProductionChunk(verified, 'src/app.ts'), '/_app/immutable/entry/app.A.js');
  });

  test('rejects an aggregate-oversized sparse output before reading file contents', (context) => {
    const root = fixtureRepository(context);
    for (let index = 0; index < 9; index += 1) {
      const relative = `frontend/build/oversized-${index}.bin`;
      const filename = path.join(root, relative);
      write(root, relative, '');
      truncateSync(filename, 32 * 1024 * 1024);
    }
    assert.throws(
      () => recordFrontendBuildIntegrity(root, ENVIRONMENT),
      /aggregate byte limit before content is read/u,
    );
  });

  test('rejects modified, added, and missing served files', (context) => {
    const variants: Array<readonly [string, (root: string) => void]> = [
      ['modified', (root) => write(root, 'frontend/build/index.html', '<p>changed</p>\n')],
      ['added', (root) => write(root, 'frontend/build/unexpected.txt', 'unexpected\n')],
      ['missing', (root) => rmSync(path.join(root, 'frontend/build/index.html'))],
    ];
    for (const [label, mutate] of variants) {
      const root = fixtureRepository(context);
      recordFrontendBuildIntegrity(root, ENVIRONMENT);
      mutate(root);
      assert.throws(
        () => assertFrontendBuildIntegrity(root, ENVIRONMENT),
        /stale or mixed|no prerendered HTML|no immutable asset references/u,
        label,
      );
    }
  });

  test('binds reuse to source bytes and source revision', (context) => {
    const root = fixtureRepository(context);
    recordFrontendBuildIntegrity(root, ENVIRONMENT);
    write(root, 'frontend/src/app.ts', 'export const app = false;\n');
    assert.throws(() => assertFrontendBuildIntegrity(root, ENVIRONMENT), /stale or mixed/u);

    write(root, 'frontend/src/app.ts', 'export const app = true;\n');
    assert.throws(
      () => assertFrontendBuildIntegrity(root, { WHOISLEUTH_BUILD_REVISION: 'abcdef0123456789abcdef0123456789abcdef01' }),
      /stale or mixed/u,
    );
  });

  test('preserves producer runtime provenance without requiring the same consumer environment', (context) => {
    const root = fixtureRepository(context);
    recordFrontendBuildIntegrity(root, ENVIRONMENT);
    const retained = markerObject(root);
    const producer = { node: '24.18.0', platform: process.platform === 'linux' ? 'darwin' : 'linux', architecture: process.arch === 'x64' ? 'arm64' : 'x64', revision: REVISION };
    write(root, FRONTEND_BUILD_INTEGRITY_MARKER, JSON.stringify({ ...retained, runtime: producer }));
    assert.deepEqual(assertFrontendBuildIntegrity(root, ENVIRONMENT).runtime, producer);
    write(root, 'frontend/build/_app/immutable/entry/app.A.js', 'changed bytes');
    assert.throws(() => assertFrontendBuildIntegrity(root, ENVIRONMENT), /stale or mixed/u);
  });

  test('discovers build-tool helpers without a separate source-file declaration', (context) => {
    const root = fixtureRepository(context);
    write(root, 'frontend/vite.config.ts', 'import { value } from "../tools/ordinary-build-helper.mts"; export default { value };\n');
    write(root, 'tools/ordinary-build-helper.mts', 'export { value } from "./nested-helper.mts";\n');
    write(root, 'tools/nested-helper.mts', 'export const value = 1;\n');
    const snapshot = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    assert.ok(snapshot.source.files.some((file) => file.path === 'tools/ordinary-build-helper.mts'));
    assert.ok(snapshot.source.files.some((file) => file.path === 'tools/nested-helper.mts'));
    write(root, 'tools/nested-helper.mts', 'export const value = 2;\n');
    assert.throws(() => assertFrontendBuildIntegrity(root, ENVIRONMENT), /stale or mixed/u);
  });

  test('the release check lists every input of the real browser build', (context) => {
    const unlisted = (files: readonly string[]) => files.filter(file => !RELEASE_IDENTITY_PATHS
      .some(input => file === input || file.startsWith(`${input}/`)));
    const inputs = frontendBuildInputPaths(path.resolve(import.meta.dirname, '..'));
    // An empty or shallow import graph must not pass as complete.
    for (const helper of ['frontend/build-identity.ts', 'tools/frontend-worker-build.mts', 'tools/third-party-notices.mts']) {
      assert.ok(inputs.includes(helper), helper);
    }
    assert.deepEqual(unlisted(inputs), []);

    const root = fixtureRepository(context);
    write(root, 'frontend/vite.config.ts', 'import "../tools/new-output-helper.mts";\n');
    write(root, 'tools/new-output-helper.mts', 'export {};\n');
    write(root, 'tools/unrelated-helper.mts', 'export {};\n');
    assert.deepEqual(unlisted(frontendBuildInputPaths(root)), ['tools/new-output-helper.mts']);
  });

  test('unrelated maintainer tools do not invalidate an otherwise identical build', (context) => {
    const root = fixtureRepository(context);
    const snapshot = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    write(root, 'tools/ordinary-test-helper.mts', 'export const label = "changed test helper";\n');
    assert.deepEqual(assertFrontendBuildIntegrity(root, ENVIRONMENT), snapshot);
    assert.equal(snapshot.source.files.some(file => file.path.startsWith('tools/')), false);
  });

  test('new configuration dependencies are discovered and unresolved or linked helpers fail closed', (context) => {
    const root = fixtureRepository(context);
    recordFrontendBuildIntegrity(root, ENVIRONMENT);
    write(root, 'frontend/vite.config.ts', 'import "../tools/new-helper.mts";\n');
    assert.throws(() => assertFrontendBuildIntegrity(root, ENVIRONMENT), /import is unresolved/u);
    write(root, 'tools/new-helper.mts', 'export const value = true;\n');
    assert.throws(() => assertFrontendBuildIntegrity(root, ENVIRONMENT), /stale or mixed/u);
    const snapshot = recordFrontendBuildIntegrity(root, ENVIRONMENT);
    assert.ok(snapshot.source.files.some(file => file.path === 'tools/new-helper.mts'));
    rmSync(path.join(root, 'tools/new-helper.mts'));
    symlinkSync(path.join(root, 'frontend/src/app.ts'), path.join(root, 'tools/new-helper.mts'));
    assert.throws(() => assertFrontendBuildIntegrity(root, ENVIRONMENT), /symbolic links/u);
  });

  test('built-in imports need no file identity but unresolved aliases cannot hide a build input', (context) => {
    const root = fixtureRepository(context);
    write(root, 'frontend/vite.config.ts', 'import { readFileSync } from "node:fs"; import path from "path"; export default {};\n');
    recordFrontendBuildIntegrity(root, ENVIRONMENT);
    assert.doesNotThrow(() => assertFrontendBuildIntegrity(root, ENVIRONMENT));
    write(root, 'frontend/vite.config.ts', 'import "#unresolved-build-helper";\n');
    assert.throws(() => recordFrontendBuildIntegrity(root, ENVIRONMENT), /import is unresolved/u);
  });

  test('rejects malformed, future, oversized, and impossible markers', (context) => {
    const root = fixtureRepository(context);
    recordFrontendBuildIntegrity(root, ENVIRONMENT);
    const retained = markerObject(root);

    assert.throws(() => parseFrontendBuildIntegritySnapshot('{'), /JSON|parse/u);
    assert.throws(
      () => parseFrontendBuildIntegritySnapshot(JSON.stringify({ ...retained, version: FRONTEND_BUILD_INTEGRITY_VERSION + 1 })),
      /unsupported format or version/u,
    );
    assert.throws(
      () => parseFrontendBuildIntegritySnapshot(`{"padding":"${'x'.repeat(2 * 1024 * 1024)}"}`),
      /bytes|byte limit/u,
    );

    const invalidBytes = structuredClone(retained) as Record<string, any>;
    invalidBytes.source.files[0].bytes = (32 * 1024 * 1024) + 1;
    assert.throws(() => parseFrontendBuildIntegritySnapshot(JSON.stringify(invalidBytes)), /invalid byte/u);

    const excessiveTotal = structuredClone(retained) as Record<string, any>;
    excessiveTotal.source.files = Array.from({ length: 9 }, (_, index) => ({
      path: `source-${index}.mts`,
      bytes: 32 * 1024 * 1024,
      sha256: '0'.repeat(64),
    }));
    excessiveTotal.source.fileCount = 9;
    excessiveTotal.source.totalBytes = 9 * 32 * 1024 * 1024;
    assert.throws(() => parseFrontendBuildIntegritySnapshot(JSON.stringify(excessiveTotal)), /aggregate byte limit/u);

    const excessiveFiles = structuredClone(retained) as Record<string, any>;
    excessiveFiles.source.files = Array.from({ length: 4_097 }, (_, index) => ({
      path: `f-${String(index).padStart(4, '0')}`,
      bytes: 0,
      sha256: '0'.repeat(64),
    }));
    assert.throws(() => parseFrontendBuildIntegritySnapshot(JSON.stringify(excessiveFiles)), /invalid file inventory/u);

    const missingSupport = structuredClone(retained) as Record<string, any>;
    delete missingSupport.browserTestSupport;
    assert.throws(
      () => parseFrontendBuildIntegritySnapshot(JSON.stringify(missingSupport)),
      /exact fields/u,
    );

    const staleSupport = structuredClone(retained) as Record<string, any>;
    staleSupport.browserTestSupport.modules = [];
    assert.throws(
      () => parseFrontendBuildIntegritySnapshot(JSON.stringify(staleSupport)),
      /browser-test support is malformed/u,
    );

    const mismatchedSupport = structuredClone(retained) as Record<string, any>;
    mismatchedSupport.browserTestSupport.modules[0].output = '_app/immutable/assets/app.A.css';
    assert.throws(
      () => parseFrontendBuildIntegritySnapshot(JSON.stringify(mismatchedSupport)),
      /does not match the declared served build/u,
    );
  });

  test('rejects stale, missing, external, and traversing generated asset references', (context) => {
    const variants: Array<readonly [string, string, RegExp]> = [
      ['stale', '<script src="./_app/immutable/entry/stale.js"></script>\n', /absent from the current Vite manifest/u],
      ['external', '<script src="https://example.invalid/_app/immutable/entry/app.A.js"></script>\n', /non-local immutable asset/u],
      ['traversing', '<script src="../_app/immutable/entry/app.A.js"></script>\n', /safe relative|traverse|outside/u],
      ['missing', '<p>No client entry</p>\n', /contains no immutable asset references/u],
    ];
    for (const [label, html, expected] of variants) {
      const root = fixtureRepository(context);
      write(root, 'frontend/.svelte-kit/output/prerendered/pages/index.html', html);
      write(root, 'frontend/build/index.html', html);
      assert.throws(() => recordFrontendBuildIntegrity(root, ENVIRONMENT), expected, label);
    }
  });

  test('rejects symbolic links in source and generated trees', (context) => {
    for (const relative of ['frontend/src/linked.ts', 'frontend/build/linked.txt']) {
      const root = fixtureRepository(context);
      symlinkSync(path.join(root, 'package.json'), path.join(root, relative));
      assert.throws(() => recordFrontendBuildIntegrity(root, ENVIRONMENT), /rejects symbolic links/u, relative);
    }
  });

  test('prebuild rejects a hash in the physical frontend path before cleanup', (context) => {
    const parent = fixtureRepository(context);
    const outputs = ['frontend/build/index.html', 'frontend/.svelte-kit/output/client/app.js', FRONTEND_BUILD_INTEGRITY_MARKER];
    const prebuild = { npm_lifecycle_event: 'prebuild' };
    for (const name of ["O'Brien café #1", "O'Brien café"]) {
      const root = path.join(parent, name);
      for (const file of outputs) write(root, file, 'previous');
      if (name.includes('#')) {
        assert.throws(() => cleanFrontendBuildArtifacts(root, prebuild),
          error => error instanceof Error && error.message.includes('#') && !error.message.includes(name));
        for (const file of outputs) assert.equal(readFileSync(path.join(root, file), 'utf8'), 'previous');
        cleanFrontendBuildArtifacts(root, {});
      } else cleanFrontendBuildArtifacts(root, prebuild);
      for (const file of outputs) assert.equal(existsSync(path.join(root, file)), false);
    }
  });

  test('removes all reusable build state as one cleanup boundary', (context) => {
    const root = fixtureRepository(context);
    recordFrontendBuildIntegrity(root, ENVIRONMENT);
    cleanFrontendBuildArtifacts(root);
    for (const relative of ['frontend/build', 'frontend/.svelte-kit/output', FRONTEND_BUILD_INTEGRITY_MARKER]) {
      assert.equal(existsSync(path.join(root, relative)), false, relative);
    }
  });
});
