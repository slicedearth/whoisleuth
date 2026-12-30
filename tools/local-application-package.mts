#!/usr/bin/env node
import assert from 'node:assert/strict';
import { verifyPackageRuntimes, readPackageRuntimeRequest, withPackageInstallation } from './package-runtime-check.mts';
import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkWindowsLaunchers } from './installed-cli-check.mts';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseBoundedJson } from '../packages/analysis/bounded-json.mts';
import { readBoundedRegularFileWithin } from '../lib/bounded-file.mts';
import { normalizeBoundedStableSemanticVersion } from '../packages/analysis/semantic-version.mts';
import { WHOISLEUTH_PROJECT_URL, WHOISLEUTH_SOURCE_REPOSITORY_GIT_URL } from '../packages/analysis/project-metadata.mts';
import { LOCAL_APPLICATION_WORKER_URL } from '../lib/local-application-worker-client.mts';
import { assertFrontendBuildIntegrity } from './frontend-build-integrity.mts';
import {
  assertPackageSourceSnapshot, capturePackageSourceSnapshot, compilePackageSources,
  discoverPackageCompilerClosure, emittedPackageFiles, materializePackageSourceSnapshot,
} from './package-source.mts';
import { MAX_PACKAGE_COMPILER_CONTEXT_BYTES, MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES, MAX_PACKAGE_GRAPH_BYTES, PACKAGE_PROCESS_TIMEOUT_MS } from './package-resource-bounds.mts';
import { optionalPackageInputs, assertInstalledPackageDependencies, optionalPackageLock, captureOptionalPackageFiles, assertInstalledOptionalPackage, validateOptionalPackageFiles, buildOptionalPackageNotices, bundledPackageDependencyNames } from './optional-package.mts';
import { pathIsWithin, requireJsonRecord as object, dependencyCruiserExecutable, npmInvocation } from './maintainer-tool-helpers.mts';
import { LOCAL_APPLICATION_SOURCE_EXECUTABLE as ENTRY, LOCAL_APPLICATION_INSTALLED_EXECUTABLE, LOCAL_APPLICATION_PACKAGE_SMOKE,
  LOCAL_APPLICATION_RECOVERY_ENTRY_ENV, LOCAL_APPLICATION_RECOVERY_SPEC } from './local-application-process.mts';
import { playwrightBrowserCacheDirectory } from './ci-verification.mts';
import { summarizePlaywrightResults } from './playwright-results-summary.mts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_SOURCE = 'packages/local-application/package.json';
const WORKER = path.relative(ROOT, fileURLToPath(LOCAL_APPLICATION_WORKER_URL)).split(path.sep).join('/');
const ENTRIES = [ENTRY, WORKER];
const SOURCE = /^(?:package\.json|server\.mts|(?:lib|packages)\/[A-Za-z0-9._/-]+\.(?:mts|ts|json))$/u;
const SUPPORT = [['packages/local-application/README.md', 'README.md'], ['LICENSE', 'LICENSE'], ['NOTICE', 'NOTICE'],
  ['DISCLOSURE', 'DISCLOSURE'], ['SECURITY.md', 'SECURITY.md'], ['LICENSES/Retire.js-Apache-2.0.txt', 'LICENSES/Retire.js-Apache-2.0.txt']] as const;
// Emergency processing ceilings for a complete static application plus server,
// not release-to-release source-count targets. The build has its own byte guard.
export const MAX_LOCAL_PACKAGE_PACKED_BYTES = 128 * 1024 * 1024;
export const MAX_LOCAL_PACKAGE_UNPACKED_BYTES = 320 * 1024 * 1024;
const execFile = promisify(execFileCallback);
const parse = (bytes: Buffer | string) => object(parseBoundedJson(bytes.toString(), { maximumBytes: MAX_PACKAGE_GRAPH_BYTES }), 'Package input');

export function localApplicationPackageInputs(graph: unknown, rootManifest: unknown) {
  return optionalPackageInputs(graph, { requiredSources: ENTRIES, acceptsSource: source => SOURCE.test(source),
    dependencies: Object.keys(object(object(rootManifest, 'Application manifest').dependencies, 'Application dependencies')) });
}

export function localApplicationPackageManifest(sourceValue: unknown, lockfileValue: unknown, dependencies: readonly string[]) {
  const source = object(sourceValue, 'Local package manifest');
  if (source.name !== '@slicedearth/whoisleuth-local' || source.private !== true || source.license !== 'AGPL-3.0-only') throw new Error('Unexpected local application package identity.');
  const lock = object(object(lockfileValue, 'Lockfile').packages, 'Locked packages');
  const bundled = bundledPackageDependencyNames(lockfileValue, dependencies);
  const pinned = Object.fromEntries(bundled.map(name => [name, normalizeBoundedStableSemanticVersion(object(lock[`node_modules/${name}`], 'Locked dependency').version)]));
  return { name: source.name, version: normalizeBoundedStableSemanticVersion(source.version), private: true, type: 'module', license: source.license,
    description: source.description, bin: { 'whoisleuth-local': LOCAL_APPLICATION_INSTALLED_EXECUTABLE }, engines: { node: '>=24.19.0' },
    dependencies: pinned, bundleDependencies: bundled, repository: { type: 'git', url: WHOISLEUTH_SOURCE_REPOSITORY_GIT_URL }, homepage: WHOISLEUTH_PROJECT_URL };
}

/** One line that `shasum -a 256 -c` and `sha256sum -c` read, so an archive can be checked without this checkout. */
export function localArchiveChecksum(archiveFile: string, archive: Uint8Array): string {
  return `${createHash('sha256').update(archive).digest('hex')}  ${archiveFile}\n`;
}

type LocalInstalledInput = Readonly<{
  root: string; manifest: ReturnType<typeof localApplicationPackageManifest>; lockfile: Record<string, unknown>;
  dependencies: readonly string[]; fileIdentity: readonly (readonly [string, { bytes: number; sha256: string }])[];
  browserRecovery: boolean;
}>;

function installedRecoveryFailure(cause: unknown): Error {
  if (cause instanceof Error && 'stdout' in cause && typeof cause.stdout === 'string') {
    try {
      const { findings, runErrors } = summarizePlaywrightResults(parse(cause.stdout));
      const details = findings.slice(0, 2).map(({ title, line, failureLine, reason }) =>
        `${title} (${LOCAL_APPLICATION_RECOVERY_SPEC}:${failureLine ?? line ?? '?'}): ${reason}`);
      details.push(...runErrors.slice(0, 2));
      if (details.length) return new Error(`Installed recovery failed: ${details.join('; ')}.`, { cause });
    } catch { /* The child may have stopped without a complete report. */ }
  }
  return new Error('Installed recovery did not produce a usable diagnostic. Check Chromium installation and the local test runtime.', { cause });
}

async function verifyInstalledLocal(archive: string, input: LocalInstalledInput) {
  const { root, manifest, lockfile, dependencies, fileIdentity } = input;
  return withPackageInstallation(async ({ temporary, installed, home, environment, run }) => {
    await writeFile(path.join(installed, 'package.json'), '{"private":true}\n');
    await run(...npmInvocation(['install', '--offline', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', archive]), installed);
    const packageRoot = path.join(installed, 'node_modules', ...manifest.name.split('/'));
    const dependencyCount = await assertInstalledOptionalPackage(packageRoot, new Map(fileIdentity), parse(await readFile(path.join(installed, 'package-lock.json'))), lockfile, dependencies, manifest.name);
    assert.deepEqual(parse(await readFile(path.join(packageRoot, 'package.json'))), manifest);
    const executable = path.join(packageRoot, LOCAL_APPLICATION_INSTALLED_EXECUTABLE);
    const guard = ['--import', new URL('./browser-server-egress-guard.mts', import.meta.url).href];
    const checks: string[] = ['exact installed package and dependency integrity'];
    for (const args of [[], ['--help'], ['-h'], ['--version']]) {
      const result = await run(process.execPath, [...guard, executable, ...args], home);
      assert.equal(result.stderr, '');
      if (args[0] === '--version') assert.equal(result.stdout, `${manifest.version}\n`); else assert.match(result.stdout, /Saved records, drafts and retained files live in the selected folder/u);
      checks.push(args.join(' ') || 'zero-argument help');
      if (args[0] === '--help') checks.push(...await checkWindowsLaunchers(installed, environment,
        manifest.version, { kind: 'local', help: result.stdout }));
    }
    const smoke = await run(process.execPath, [path.join(root, LOCAL_APPLICATION_PACKAGE_SMOKE), packageRoot, path.join(root, 'tools/browser-server-egress-guard.mts')], home);
    assert.equal(smoke.stderr, '');
    const smokeChecks: unknown = JSON.parse(smoke.stdout);
    if (!Array.isArray(smokeChecks) || !smokeChecks.length || smokeChecks.some(value => typeof value !== 'string')) throw new Error('Installed local checks did not report completion.');
    checks.push(...smokeChecks);
    if (input.browserRecovery) {
      environment[LOCAL_APPLICATION_RECOVERY_ENTRY_ENV] = executable;
      environment.PLAYWRIGHT_BROWSERS_PATH = playwrightBrowserCacheDirectory();
      delete environment.PLAYWRIGHT_JSON_OUTPUT_FILE;
      // The fixture starts the installed executable and uses its own local session.
      const recovery = await run(process.execPath, [path.join(root, 'node_modules', '@playwright', 'test', 'cli.js'),
        'test', '--config=e2e/local-application-recovery.config.ts', '--reporter=json', '--output', path.join(temporary, 'recovery-results')], root)
        .catch(cause => { throw installedRecoveryFailure(cause); });
      const stats = object(parse(recovery.stdout).stats, 'Installed recovery result');
      assert.deepEqual([stats.expected, stats.unexpected, stats.flaky, stats.skipped], [2, 0, 0, 0], 'Both installed recovery journeys must pass without skips or retries.');
      checks.push('installed browser restores backup metadata and verifies recovered original bytes after restart',
        'installed browser imports a historical Case and verifies its identity and retained history after restart');
    }
    return { installedChecks: checks, dependencyCount };
  });
}

export async function checkLocalApplicationPackage(repositoryRoot = ROOT, candidateDirectory?: string, browserRecovery = false) {
  const root = await realpath(repositoryRoot), build = assertFrontendBuildIntegrity(root);
  const temporary = await mkdtemp(path.join(tmpdir(), 'whoisleuth-local-package-'));
  const sourceRoot = path.join(temporary, 'source'), staged = path.join(temporary, 'package'), runtime = path.join(staged, 'runtime');
  const packed = path.join(temporary, 'packed'), home = path.join(temporary, 'home');
  const environment: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home,
    npm_config_registry: 'https://registry.npmjs.org', npm_config_cache: path.join(temporary, 'cache'), npm_config_userconfig: path.join(home, 'npmrc'),
    npm_config_globalconfig: path.join(home, 'global-npmrc'), npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false' };
  for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'NPM_TOKEN', 'NODE_AUTH_TOKEN', 'SITE_PASSWORD', 'SESSION_SECRET']) delete environment[key];
  const run = (command: string, args: string[], cwd: string) => execFile(command, args, { cwd, env: environment, encoding: 'utf8', timeout: PACKAGE_PROCESS_TIMEOUT_MS, maxBuffer: MAX_PACKAGE_GRAPH_BYTES, killSignal: 'SIGTERM' });
  try {
    await Promise.all([sourceRoot, staged, packed, home].map(directory => mkdir(directory)));
    await Promise.all(['npmrc', 'global-npmrc'].map(name => writeFile(path.join(home, name), '')));
    const metadata = await capturePackageSourceSnapshot(root, ['package.json', 'package-lock.json', PACKAGE_SOURCE, ...SUPPORT.map(([source]) => source)], { totalBytes: 0 });
    const lockfile = parse(metadata.get('package-lock.json')!.bytes);
    const graph = parse((await run(process.execPath, [dependencyCruiserExecutable(root), '--config', path.join(root, '.dependency-cruiser.json'), '--exclude', '^$', '--output-type', 'json', ...ENTRIES], root)).stdout);
    const inputs = localApplicationPackageInputs(graph, parse(metadata.get('package.json')!.bytes));
    const closure = await discoverPackageCompilerClosure(root, temporary, inputs.sources, { acceptsSource: source => SOURCE.test(source) });
    const sources = await capturePackageSourceSnapshot(root, closure.sources, { totalBytes: 0 });
    const compiler = await capturePackageSourceSnapshot(root, closure.contextFiles, { totalBytes: 0, maximumBytes: MAX_PACKAGE_COMPILER_CONTEXT_BYTES, maximumFileBytes: MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES });
    for (const [file, content] of metadata) if (sources.has(file)) assert.deepEqual(sources.get(file)!.bytes, content.bytes, 'Source metadata changed.');
    await materializePackageSourceSnapshot(sourceRoot, new Map([...sources, ...metadata, ...compiler]));
    const frozen = await discoverPackageCompilerClosure(sourceRoot, temporary, ENTRIES, { acceptsSource: source => SOURCE.test(source) });
    for (const file of frozen.sources) if (!sources.has(file)) throw new Error('Materialised local source closure changed.');
    for (const file of frozen.contextFiles) if (!compiler.has(file)) throw new Error('Materialised local compiler context changed.');
    await compilePackageSources(root, temporary, runtime, sourceRoot, ENTRIES, { compilerRoot: sourceRoot, dependencyRoot: sourceRoot });
    const manifest = localApplicationPackageManifest(parse(metadata.get(PACKAGE_SOURCE)!.bytes), lockfile, inputs.dependencies);
    const applicationVersion = normalizeBoundedStableSemanticVersion(parse(metadata.get('package.json')!.bytes).version);
    await writeFile(path.join(runtime, 'package.json'), JSON.stringify({ name: 'whoisleuth', version: applicationVersion, type: 'module' }) + '\n');
    await writeFile(path.join(runtime, PACKAGE_SOURCE), JSON.stringify({ name: manifest.name, version: manifest.version, type: 'module' }) + '\n');
    for (const file of build.served.files) {
      const relative = `frontend/build/${file.path}`;
      const bytes = await readBoundedRegularFileWithin(root, relative, { maximumBytes: Math.max(1, file.bytes), expectedBytes: file.bytes, label: 'Verified application asset' });
      if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error('The verified application asset changed.');
      const destination = path.join(runtime, relative); await mkdir(path.dirname(destination), { recursive: true }); await writeFile(destination, bytes);
    }
    for (const [source, destination] of SUPPORT) { await mkdir(path.dirname(path.join(staged, destination)), { recursive: true }); await writeFile(path.join(staged, destination), metadata.get(source)!.bytes); }
    const notices = await buildOptionalPackageNotices(root, inputs.dependencies, 'Local application server', lockfile);
    await writeFile(path.join(staged, 'third-party-notices.txt'), notices);
    await writeFile(path.join(staged, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
    await writeFile(path.join(staged, 'package-lock.json'), JSON.stringify(optionalPackageLock(manifest, lockfile), null, 2) + '\n');
    await run(...npmInvocation(['ci', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund']), staged);
    assertInstalledPackageDependencies(parse(await readFile(path.join(staged, 'package-lock.json'))), lockfile, inputs.dependencies, manifest.name);
    await chmod(path.join(runtime, ENTRY.replace(/\.mts$/u, '.mjs')), 0o755);
    const expected = await emittedPackageFiles(staged);
    const fileIdentity = await captureOptionalPackageFiles(staged, expected);
    assert.ok(expected.includes(`runtime/${WORKER.replace(/\.mts$/u, '.mjs')}`), 'The storage worker must be in the package.');
    const results: unknown = JSON.parse((await run(...npmInvocation(['pack', '--json', '--ignore-scripts', '--pack-destination', packed]), staged)).stdout);
    if (!Array.isArray(results) || results.length !== 1) throw new Error('Expected one local application archive.');
    const pack = object(results[0], 'Packed local application'), files = validateOptionalPackageFiles(pack, expected);
    assert.deepEqual([...files].sort(), expected, 'The archive must contain only the reviewed runtime, assets and support files.');
    if (!Number.isSafeInteger(pack.size) || Number(pack.size) < 1 || Number(pack.size) > MAX_LOCAL_PACKAGE_PACKED_BYTES
      || !Number.isSafeInteger(pack.unpackedSize) || Number(pack.unpackedSize) > MAX_LOCAL_PACKAGE_UNPACKED_BYTES) throw new Error('Local application archive exceeds its processing bounds.');
    if (typeof pack.filename !== 'string' || !/^[A-Za-z0-9._-]+\.tgz$/u.test(pack.filename)) throw new Error('Invalid local archive filename.');
    const archive = await readBoundedRegularFileWithin(packed, pack.filename, { maximumBytes: MAX_LOCAL_PACKAGE_PACKED_BYTES, minimumBytes: 1, label: 'Local application archive' });
    await assertPackageSourceSnapshot(root, sources); await assertPackageSourceSnapshot(root, metadata);
    await assertPackageSourceSnapshot(root, compiler, MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES);
    assert.deepEqual(assertFrontendBuildIntegrity(root), build);
    assert.equal(await buildOptionalPackageNotices(root, inputs.dependencies, 'Local application server', lockfile), notices);
    const { installedChecks: checks, dependencyCount } = await verifyPackageRuntimes(
      fileURLToPath(import.meta.url), path.join(packed, pack.filename), MAX_LOCAL_PACKAGE_PACKED_BYTES,
      { root, manifest, lockfile, dependencies: inputs.dependencies, fileIdentity: [...fileIdentity], browserRecovery },
      verifyInstalledLocal,
    );
    const archiveFile = `whoisleuth-local-${manifest.version}.tgz`;
    const report = { packageName: manifest.name, packageVersion: manifest.version, applicationVersion, sourceModules: frozen.sources.length,
      servedFiles: build.served.fileCount, servedBytes: build.served.totalBytes, servedDigestSha256: build.served.digestSha256,
      archiveFile, packedEntries: files.length, packedBytes: archive.byteLength, unpackedBytes: pack.unpackedSize,
      archiveSha256: createHash('sha256').update(archive).digest('hex'), dependencies: manifest.dependencies, installedDependencies: dependencyCount, installedChecks: checks, publicationEnabled: false };
    if (candidateDirectory) {
      const destination = path.resolve(candidateDirectory), parent = await realpath(path.dirname(destination));
      if (pathIsWithin(root, parent)) throw new Error('Local application candidates must be outside the checkout.');
      await mkdir(destination, { mode: 0o700 });
      await copyFile(path.join(packed, pack.filename), path.join(destination, archiveFile), constants.COPYFILE_EXCL);
      // A checksum file and the instructions sit beside the archive, so checking it needs no source checkout.
      await writeFile(path.join(destination, `${archiveFile}.sha256`), localArchiveChecksum(archiveFile, archive), { flag: 'wx', mode: 0o600 });
      await writeFile(path.join(destination, 'README.md'), metadata.get('packages/local-application/README.md')!.bytes, { flag: 'wx', mode: 0o600 });
      await writeFile(path.join(destination, 'local-application-package-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    return report;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 2 && args[0] === '--installed-check') {
      const { archive, input } = await readPackageRuntimeRequest<LocalInstalledInput>(args[1]!, MAX_LOCAL_PACKAGE_PACKED_BYTES);
      process.stdout.write(JSON.stringify(await verifyInstalledLocal(archive, input)) + '\n');
    } else {
      const browserRecovery = args[0] === '--browser-recovery';
      if (browserRecovery) args.shift();
      if (args.length && (args.length !== 2 || args[0] !== '--candidate' || !args[1])) throw new Error('Usage: local-application-package [--browser-recovery] [--candidate <new-external-directory>]');
      process.stdout.write(JSON.stringify(await checkLocalApplicationPackage(ROOT, args[1], browserRecovery), null, 2) + '\n');
    }
  } catch (cause) { process.stderr.write((cause instanceof Error ? cause.message : 'Local application package verification failed.') + '\n'); process.exitCode = 1; }
}
