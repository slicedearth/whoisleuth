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
import {
  assertPackageSourceSnapshot, capturePackageSourceSnapshot, compilePackageSources,
  discoverPackageCompilerClosure, emittedPackageFiles, materializePackageSourceSnapshot,
} from './package-source.mts';
import { MAX_PACKAGE_COMPILER_CONTEXT_BYTES, MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES, MAX_PACKAGE_GRAPH_BYTES, PACKAGE_PROCESS_TIMEOUT_MS } from './package-resource-bounds.mts';
import { playwrightBrowserCacheDirectory } from './ci-verification.mts';
import { dependencyCruiserExecutable, npmInvocation } from './maintainer-tool-helpers.mts';
import { optionalPackageInputs, assertInstalledPackageDependencies, optionalPackageLock, captureOptionalPackageFiles, assertInstalledOptionalPackage, validateOptionalPackageFiles, buildOptionalPackageNotices, bundledPackageDependencyNames } from './optional-package.mts';

const execFile = promisify(execFileCallback);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_SOURCE = 'packages/web-capture/package.json';
const ENTRY = 'packages/web-capture/bin/whoisleuth-capture.mts';
const ENTRY_OUTPUT = ENTRY.replace(/\.mts$/u, '.mjs');
const SOURCE = /^(?:package\.json|(?:lib|packages\/(?!local-application\/)[A-Za-z0-9._-]+)\/[A-Za-z0-9._/-]+\.(?:mts|ts|json))$/u;
const SUPPORT = [['packages/web-capture/README.md', 'README.md'], ['LICENSE', 'LICENSE'], ['NOTICE', 'NOTICE'], ['DISCLOSURE', 'DISCLOSURE']] as const;
// This package includes its reviewed automation runtime, but no browser binary.
// Its processing bounds are independent of the main CLI's source-only archive.
export const MAX_CAPTURE_PACKAGE_PACKED_BYTES = 32 * 1024 * 1024;
export const MAX_CAPTURE_PACKAGE_UNPACKED_BYTES = 128 * 1024 * 1024;
type Json = Record<string, unknown>;
function object(value: unknown, label: string): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Json;
}
function parse(bytes: Buffer | string): Json { return object(parseBoundedJson(bytes.toString(), { label: 'Package input', maximumBytes: MAX_PACKAGE_GRAPH_BYTES }), 'Package input'); }

export function capturePackageInputs(value: unknown): Readonly<{ sources: readonly string[]; dependencies: readonly string[] }> {
  return optionalPackageInputs(value, { requiredSources: [ENTRY], acceptsSource: source => SOURCE.test(source), dependencies: ['playwright', 'undici'] });
}

export function capturePackageManifest(sourceValue: unknown, lockValue: unknown, dependencies: readonly string[]): Json {
  const source = object(sourceValue, 'Capture manifest');
  const requested = object(source.dependencies, 'Capture dependencies');
  const packages = object(object(lockValue, 'Lockfile').packages, 'Locked packages');
  if (source.name !== '@slicedearth/whoisleuth-web-capture' || source.private !== true || source.license !== 'AGPL-3.0-only') throw new Error('Unexpected capture package identity.');
  assert.deepEqual([...dependencies].sort(), Object.keys(requested).sort(), 'Declared capture dependencies must equal the actual runtime closure.');
  const pinned: Record<string, string> = {};
  for (const name of dependencies) {
    const version = normalizeBoundedStableSemanticVersion(object(packages[`node_modules/${name}`], `Locked ${name}`).version);
    const range = requested[name];
    // This private package uses exact browser and caret transport declarations,
    // not arbitrary package-manager expressions or implicit dependency upgrades.
    if (typeof range !== 'string' || !/^\^?\d+\.\d+\.\d+$/u.test(range)) throw new Error('Capture dependency declaration is unsupported.');
    const minimum = range.replace(/^\^/u, '').split('.').map(Number);
    const actual = version.split('.').map(Number);
    const satisfies = range.startsWith('^')
      ? minimum[0]! > 0 && actual[0] === minimum[0] && (actual[1]! > minimum[1]! || actual[1] === minimum[1] && actual[2]! >= minimum[2]!)
      : range === version;
    if (!satisfies) throw new Error(`Locked ${name} does not satisfy the reviewed companion declaration.`);
    pinned[name] = version;
  }
  const bundled = bundledPackageDependencyNames(lockValue, dependencies);
  for (const name of bundled) {
    pinned[name] ??= normalizeBoundedStableSemanticVersion(object(packages[`node_modules/${name}`], `Locked ${name}`).version);
  }
  return {
    name: source.name, version: normalizeBoundedStableSemanticVersion(source.version), private: true,
    type: 'module', license: source.license, description: source.description,
    bin: { 'whoisleuth-capture': `runtime/${ENTRY_OUTPUT}` }, engines: { node: '>=24' }, dependencies: pinned, bundleDependencies: bundled,
    contentPolicy: { class: 'dual-use' },
    repository: { type: 'git', url: WHOISLEUTH_SOURCE_REPOSITORY_GIT_URL }, homepage: WHOISLEUTH_PROJECT_URL,
  };
}

export function assertCaptureInstalledDependencies(installedValue: unknown, reviewedValue: unknown, direct: readonly string[]): number {
  return assertInstalledPackageDependencies(installedValue, reviewedValue, direct, '@slicedearth/whoisleuth-web-capture');
}

type CaptureInstalledInput = Readonly<{
  root: string; manifest: Json; lockfile: Json;
  dependencies: readonly string[]; fileIdentity: readonly (readonly [string, { bytes: number; sha256: string }])[];
  browserSmoke: boolean;
}>;

async function verifyInstalledCapture(archive: string, input: CaptureInstalledInput) {
  const { root, manifest, lockfile, dependencies, fileIdentity, browserSmoke } = input;
  return withPackageInstallation(async ({ installed, home, environment, run }) => {
    if (browserSmoke) environment.PLAYWRIGHT_BROWSERS_PATH = playwrightBrowserCacheDirectory();
    await writeFile(path.join(installed, 'package.json'), '{"private":true}\n');
    await run(...npmInvocation(['install', '--offline', '--package-lock=true', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', archive]), installed);
    const packageRoot = path.join(installed, 'node_modules', ...String(manifest.name).split('/'));
    const dependencyCount = await assertInstalledOptionalPackage(packageRoot, new Map(fileIdentity), parse(await readFile(path.join(installed, 'package-lock.json'))), lockfile, dependencies, String(manifest.name));
    assert.deepEqual(parse(await readFile(path.join(packageRoot, 'package.json'))), manifest);
    const executable = path.join(packageRoot, 'runtime', ENTRY_OUTPUT);
    const offlineGuard = ['--import', new URL('./browser-server-egress-guard.mts', import.meta.url).href];
    const checks: string[] = ['installed dependency identities and integrity'];
    for (const args of [[], ['--help'], ['-h'], ['compare', '--help'], ['--version']]) {
      const output = await run(process.execPath, [...offlineGuard, executable, ...args], home);
      assert.equal(output.stderr, '');
      if (args[0] === '--version') assert.equal(output.stdout, `${String(manifest.version)}\n`);
      else assert.match(output.stdout, /Compare verifies selected local artefacts and makes no network requests/u);
      checks.push(args.join(' ') || 'zero-argument help');
      if (args[0] === '--help') checks.push(...await checkWindowsLaunchers(installed, environment,
        String(manifest.version), { kind: 'capture', help: output.stdout }));
    }
    const smoke = await run(process.execPath, [...offlineGuard, path.join(root, 'tools/capture-package-smoke.mts'), packageRoot, ...(browserSmoke ? ['--browser'] : [])], home);
    assert.equal(smoke.stderr, '');
    const checked = JSON.parse(smoke.stdout) as string[];
    if (!Array.isArray(checked) || checked.some(value => typeof value !== 'string') || !checked.length) throw new Error('Installed capture smoke checks did not report completion.');
    checks.push(...checked);
    return { installedChecks: checks, dependencyCount };
  });
}

export async function checkCapturePackage(repositoryRoot = ROOT, candidateDirectory?: string, browserSmoke = false) {
  const root = await realpath(repositoryRoot);
  const temporary = await mkdtemp(path.join(tmpdir(), 'whoisleuth-capture-package-'));
  const sourceRoot = path.join(temporary, 'source');
  const staged = path.join(temporary, 'package');
  const runtime = path.join(staged, 'runtime');
  const packed = path.join(temporary, 'packed');
  const home = path.join(temporary, 'home');
  const environment: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, npm_config_registry: 'https://registry.npmjs.org', npm_config_cache: path.join(temporary, 'cache'), npm_config_userconfig: path.join(home, 'npmrc'), npm_config_globalconfig: path.join(home, 'global-npmrc'), npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false', PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' };
  if (browserSmoke) environment.PLAYWRIGHT_BROWSERS_PATH = playwrightBrowserCacheDirectory();
  for (const name of ['NODE_OPTIONS', 'NODE_PATH', 'NPM_TOKEN', 'NODE_AUTH_TOKEN']) delete environment[name];
  const run = (command: string, args: string[], cwd: string) => execFile(command, args, { cwd, env: environment, encoding: 'utf8', timeout: PACKAGE_PROCESS_TIMEOUT_MS, maxBuffer: MAX_PACKAGE_GRAPH_BYTES, killSignal: 'SIGTERM' });
  try {
    await Promise.all([sourceRoot, staged, packed, home].map(directory => mkdir(directory)));
    await Promise.all(['npmrc', 'global-npmrc'].map(name => writeFile(path.join(home, name), '')));
    // Retain external dependency edges in this package report. The shared
    // do-not-follow rule still prevents traversing dependency internals.
    const graph = parse((await run(process.execPath, [dependencyCruiserExecutable(root), '--config', path.join(root, '.dependency-cruiser.json'), '--exclude', '^$', '--output-type', 'json', ENTRY], root)).stdout);
    const inputs = capturePackageInputs(graph);
    const closure = await discoverPackageCompilerClosure(root, temporary, inputs.sources, { acceptsSource: source => SOURCE.test(source) });
    const state = { totalBytes: 0 };
    const sources = await capturePackageSourceSnapshot(root, closure.sources, state);
    const metadata = await capturePackageSourceSnapshot(root, ['package.json', 'package-lock.json', PACKAGE_SOURCE, ...SUPPORT.map(([source]) => source)], state);
    const compiler = await capturePackageSourceSnapshot(root, closure.contextFiles, { totalBytes: 0, maximumBytes: MAX_PACKAGE_COMPILER_CONTEXT_BYTES, maximumFileBytes: MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES });
    const manifest = capturePackageManifest(parse(metadata.get(PACKAGE_SOURCE)!.bytes), parse(metadata.get('package-lock.json')!.bytes), inputs.dependencies);
    const captured = new Map([...sources, ...metadata, ...compiler]);
    for (const [file, identity] of sources) if (metadata.has(file)) assert.deepEqual(metadata.get(file)!.bytes, identity.bytes, 'Capture source metadata changed during snapshotting.');
    await materializePackageSourceSnapshot(sourceRoot, captured);
    const verified = await discoverPackageCompilerClosure(sourceRoot, temporary, [ENTRY], { acceptsSource: source => SOURCE.test(source) });
    for (const file of verified.sources) if (!sources.has(file)) throw new Error('Materialised capture source closure changed.');
    for (const file of verified.contextFiles) if (!compiler.has(file)) throw new Error('Materialised capture compiler context changed.');
    await compilePackageSources(root, temporary, runtime, sourceRoot, [ENTRY], { compilerRoot: sourceRoot, dependencyRoot: sourceRoot });
    const runtimeFiles = await emittedPackageFiles(staged);
    if (!runtimeFiles.includes('runtime/packages/web-capture/anchored-artifact-writer.mjs')) throw new Error('Capture package is missing its isolated artefact writer.');
    const notices = await buildOptionalPackageNotices(root, inputs.dependencies, 'Capture companion', parse(metadata.get('package-lock.json')!.bytes));
    for (const [source, destination] of SUPPORT) await writeFile(path.join(staged, destination), metadata.get(source)!.bytes);
    await writeFile(path.join(runtime, PACKAGE_SOURCE), JSON.stringify({ name: manifest.name, version: manifest.version, type: 'module' }) + '\n');
    const applicationVersion = normalizeBoundedStableSemanticVersion(parse(metadata.get('package.json')!.bytes).version);
    await writeFile(path.join(runtime, 'package.json'), JSON.stringify({ name: 'whoisleuth', version: applicationVersion, type: 'module' }) + '\n');
    await writeFile(path.join(staged, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
    await writeFile(path.join(staged, 'package-lock.json'), JSON.stringify(optionalPackageLock(manifest, parse(metadata.get('package-lock.json')!.bytes)), null, 2) + '\n');
    await run(...npmInvocation(['ci', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund']), staged);
    assertCaptureInstalledDependencies(parse(await readFile(path.join(staged, 'package-lock.json'))), parse(metadata.get('package-lock.json')!.bytes), inputs.dependencies);
    await writeFile(path.join(staged, 'third-party-notices.txt'), notices);
    await chmod(path.join(runtime, ENTRY_OUTPUT), 0o755);
    const expected = await emittedPackageFiles(staged);
    const fileIdentity = await captureOptionalPackageFiles(staged, expected);
    const result = JSON.parse((await run(...npmInvocation(['pack', '--json', '--ignore-scripts', '--pack-destination', packed]), staged)).stdout) as unknown;
    if (!Array.isArray(result) || result.length !== 1) throw new Error('Expected exactly one capture archive.');
    const pack = object(result[0], 'Packed capture');
    const entries = validateOptionalPackageFiles(pack, expected);
    assert.deepEqual([...entries].sort(), expected, 'Capture package must contain only its reviewed closure and support files.');
    if (!Number.isSafeInteger(pack.size) || Number(pack.size) < 1 || Number(pack.size) > MAX_CAPTURE_PACKAGE_PACKED_BYTES || !Number.isSafeInteger(pack.unpackedSize) || Number(pack.unpackedSize) > MAX_CAPTURE_PACKAGE_UNPACKED_BYTES) throw new Error('Capture archive exceeds its byte bounds.');
    if (typeof pack.filename !== 'string' || !/^[A-Za-z0-9._-]+\.tgz$/u.test(pack.filename)) throw new Error('Invalid capture archive filename.');
    const archive = await readBoundedRegularFileWithin(packed, pack.filename, { maximumBytes: MAX_CAPTURE_PACKAGE_PACKED_BYTES, minimumBytes: 1, label: 'Capture archive' });
    await assertPackageSourceSnapshot(root, sources);
    await assertPackageSourceSnapshot(root, metadata);
    await assertPackageSourceSnapshot(root, compiler, MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES);
    assert.equal(await buildOptionalPackageNotices(root, inputs.dependencies, 'Capture companion', parse(metadata.get('package-lock.json')!.bytes)), notices, 'Capture licence inputs changed.');
    const { installedChecks: checks, dependencyCount } = await verifyPackageRuntimes(
      fileURLToPath(import.meta.url), path.join(packed, pack.filename), MAX_CAPTURE_PACKAGE_PACKED_BYTES,
      { root, manifest, lockfile: parse(metadata.get('package-lock.json')!.bytes), dependencies: inputs.dependencies, fileIdentity: [...fileIdentity], browserSmoke },
      verifyInstalledCapture,
    );
    const report = { packageName: manifest.name, packageVersion: manifest.version, applicationVersion, sourceModules: verified.sources.length, archiveFile: pack.filename, packedEntries: entries.length, packedBytes: archive.byteLength, unpackedBytes: pack.unpackedSize, archiveSha256: createHash('sha256').update(archive).digest('hex'), dependencies: manifest.dependencies, installedDependencies: dependencyCount, installedChecks: checks, publicationEnabled: false };
    if (candidateDirectory) {
      const destination = path.resolve(candidateDirectory);
      const parent = await realpath(path.dirname(destination));
      const relative = path.relative(root, parent);
      if (!relative || !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)) throw new Error('Capture candidates must be written outside the checkout.');
      await mkdir(destination, { mode: 0o700 });
      await copyFile(path.join(packed, pack.filename), path.join(destination, pack.filename), constants.COPYFILE_EXCL);
      await writeFile(path.join(destination, 'capture-package-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    return report;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 2 && args[0] === '--installed-check') {
      const { archive, input } = await readPackageRuntimeRequest<CaptureInstalledInput>(args[1]!, MAX_CAPTURE_PACKAGE_PACKED_BYTES);
      process.stdout.write(JSON.stringify(await verifyInstalledCapture(archive, input)) + '\n');
    } else {
      const browserSmoke = args[0] === '--browser-smoke';
      if (browserSmoke) args.shift();
      if (args.length && (args.length !== 2 || args[0] !== '--candidate' || !args[1])) throw new Error('Usage: capture-package [--browser-smoke] [--candidate <new-external-directory>]');
      process.stdout.write(JSON.stringify(await checkCapturePackage(ROOT, args[1], browserSmoke), null, 2) + '\n');
    }
  } catch (cause) { process.stderr.write((cause instanceof Error ? cause.message : 'Capture package verification failed.') + '\n'); process.exitCode = 1; }
}
