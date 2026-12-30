#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_SEMANTIC_VERSION_LENGTH,
  normalizeBoundedSemanticVersion,
  normalizeBoundedStableSemanticVersion,
} from '../packages/analysis/semantic-version.mts';
import {
  CASE_SCHEMA_VERSION,
  CLI_CASE_PACK_SCHEMA,
  CLI_CASE_PACK_WRITER_FIXTURE_ID,
} from '../packages/contracts/case-portability.mts';
import { CASE_PORTABILITY_LIFECYCLE_FAMILY } from '../packages/contracts/case-portability-lifecycle.mts';
import { buildCaseSupportedContractBaseline, type CaseSupportedContractBaseline } from '../packages/contracts/case-supported-contract-baseline.mts';
import { assertCaseSupportedContractTransition, CASE_SUPPORTED_CONTRACT_BASELINE_PATH } from './case-supported-contract-baseline.mts';
import { readBoundedStableRegularFileSync, requireJsonRecord as record } from './maintainer-tool-helpers.mts';
import { CLI_PACKAGE_SUPPORT_FILES } from './cli-package-contract.mts';
import { cliContractRecordPath, RELEASE_FIXTURES_PATH, RELEASE_VERSION_CHECK_SCHEMA, RELEASE_VERSION_CHECK_VERSION } from './release-version-contract.mts';

export { RELEASE_VERSION_CHECK_SCHEMA, RELEASE_VERSION_CHECK_VERSION } from './release-version-contract.mts';

type JsonRecord = Record<string, unknown>;
type WritableLike = { write(value: string): unknown };
type MainOptions = Readonly<{
  repositoryRoot?: string;
  stdout?: WritableLike;
  stderr?: WritableLike;
  inspectIdentity?: typeof inspectReleaseVersionIdentity;
  inspectPublicBoundary?: typeof inspectPublicCompatibilityVersion;
}>;

export type ReleaseCheckMode = 'release' | 'contribution';

export type ReleaseVersionIdentity = Readonly<{
  state: 'unreleased' | 'tagged_current_sources';
  checkedPaths: number;
}>;

export type ReleaseVersionDerivedOutputIdentity = Readonly<{
  checkedFixtures: number;
  checkedReports: number;
}>;

export const MAX_RELEASE_VERSION_LENGTH = MAX_SEMANTIC_VERSION_LENGTH;
export const MAX_RELEASE_MANIFEST_BYTES = 2 * 1024 * 1024;
export const MAX_RELEASE_DERIVED_REPORTS = 1_000;
export const MAX_RELEASE_TAGS = 1_000;
/**
 * Tools whose own code decides bytes that users receive: the embedded build
 * identity, worker manifest and notices of the website, and the compiler
 * settings, manifest, file list and notices of the CLI archive. Tools that only
 * check, measure or refuse an output are not listed, and neither are the two
 * locally assembled companions, which have versions of their own.
 */
const RELEASE_OUTPUT_PRODUCERS = Object.freeze([
  'frontend/build-identity.ts',
  'tools/cli-package-contract.mts',
  'tools/cli-package.mts',
  'tools/cli-source-executable.mts',
  'tools/frontend-worker-build.mts',
  'tools/maintainer-tool-helpers.mts',
  'tools/package-source.mts',
  'tools/third-party-notices.mts',
] as const);
/** This check also runs before installation, so the list is fixed and its test compares it with the real import graphs. */
export const RELEASE_IDENTITY_PATHS = Object.freeze([
  '.nvmrc',
  ...CLI_PACKAGE_SUPPORT_FILES.map(([source]) => source),
  ...RELEASE_OUTPUT_PRODUCERS,
  // The notices copy a retained licence when an installed package has none.
  'LICENSES',
  'bin',
  'cli',
  'frontend/package.json',
  'frontend/src',
  'frontend/static',
  'frontend/tsconfig.json',
  'frontend/vite.config.ts',
  'lib',
  'netlify/functions',
  'netlify.toml',
  'package-lock.json',
  'package.json',
  'packages',
  'server.mts',
  'tsconfig.json',
] as const);

const FULL_SHA = /^[a-f0-9]{40}$/u;
const MAX_GIT_OUTPUT_BYTES = 1024 * 1024;
const CLI_CONTRACT_CHECK_TIMEOUT_MS = 120_000;
/** The first release whose own tag holds its CLI record. The record of 2.14.0 was written after that release. */
const FIRST_RECORDED_CLI_RELEASE = '3.0.0';
const RELEASE_FIXTURE_PATH = /^test\/fixtures\/cli-release-\d+\.\d+\.\d+\/./u;

export function normalizeSemanticVersion(value: unknown): string {
  return normalizeBoundedSemanticVersion(value, 'Release');
}

export function buildReleaseVersionReport(
  packageManifestValue: unknown,
  lockfileValue: unknown,
  identity: ReleaseVersionIdentity = Object.freeze({
    state: 'unreleased',
    checkedPaths: RELEASE_IDENTITY_PATHS.length,
  }),
) {
  const packageManifest = record(packageManifestValue, 'package.json');
  const lockfile = record(lockfileValue, 'package-lock.json');
  const packages = record(lockfile.packages, 'package-lock.json packages');
  const lockRoot = record(packages[''], 'package-lock.json root package');

  if (packageManifest.name !== 'whoisleuth') throw new TypeError('package.json must retain the whoisleuth package name.');
  if (packageManifest.private !== true) throw new TypeError('package.json must remain private to prevent accidental registry publication.');

  const version = normalizeSemanticVersion(packageManifest.version);
  const lockVersion = normalizeSemanticVersion(lockfile.version);
  const lockRootVersion = normalizeSemanticVersion(lockRoot.version);
  if (lockfile.name !== packageManifest.name || lockRoot.name !== packageManifest.name) {
    throw new TypeError('Package names must match across package.json and package-lock.json.');
  }
  if (lockVersion !== version || lockRootVersion !== version) {
    throw new TypeError('Release versions must match across package.json and package-lock.json.');
  }

  return Object.freeze({
    schema: RELEASE_VERSION_CHECK_SCHEMA,
    version: RELEASE_VERSION_CHECK_VERSION,
    releaseVersion: version,
    expectedTag: `v${version}`,
    packagePublishing: 'disabled',
    manifestLockstep: true,
    releaseIdentity: identity,
  });
}

function git(
  repositoryRoot: string,
  args: readonly string[],
): Readonly<{ status: number | null; stdout: string }> {
  const child = spawnSync('git', args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
  });
  if (child.error) throw new Error('Release identity could not invoke Git.');
  return Object.freeze({ status: child.status, stdout: child.stdout });
}

function requireSuccessfulGit(
  result: ReturnType<typeof git>,
  message: string,
): string {
  if (result.status !== 0) throw new Error(message);
  return result.stdout.trim();
}

function assertCompleteReleaseHistory(repositoryRoot: string): void {
  const shallow = requireSuccessfulGit(
    git(repositoryRoot, ['rev-parse', '--is-shallow-repository']),
    'Release identity requires a Git checkout with complete local tag history.',
  );
  if (shallow !== 'false') {
    throw new Error('Release identity requires a non-shallow Git checkout with complete local tag history.');
  }
}

function inspectReleaseInputs(
  repositoryRoot: string,
  expectedTag: string,
): ReleaseVersionIdentity {
  if (!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(expectedTag)) {
    throw new TypeError('Release identity requires the exact semantic-version tag.');
  }
  assertCompleteReleaseHistory(repositoryRoot);

  const tag = git(repositoryRoot, ['rev-parse', '--verify', '--quiet', `refs/tags/${expectedTag}^{commit}`]);
  if (tag.status === 1) {
    return Object.freeze({ state: 'unreleased', checkedPaths: RELEASE_IDENTITY_PATHS.length });
  }
  const tagCommit = requireSuccessfulGit(tag, 'Release identity could not inspect the existing semantic-version tag.');
  if (!FULL_SHA.test(tagCommit)) throw new Error('Release identity received an invalid tag commit.');

  const committed = git(repositoryRoot, [
    'diff', '--quiet', tagCommit, 'HEAD', '--', ...RELEASE_IDENTITY_PATHS,
  ]);
  const working = git(repositoryRoot, [
    'status', '--porcelain=v1', '--untracked-files=all', '--', ...RELEASE_IDENTITY_PATHS,
  ]);
  if ((committed.status !== 0 && committed.status !== 1) || working.status !== 0) {
    throw new Error('Release identity could not compare the current release inputs with the existing tag.');
  }
  if (committed.status === 1 || working.stdout.trim()) {
    throw new Error(
      `Release version ${expectedTag.slice(1)} already identifies different release inputs; choose a new semantic version before merging or releasing these changes.`,
    );
  }
  return Object.freeze({ state: 'tagged_current_sources', checkedPaths: RELEASE_IDENTITY_PATHS.length });
}

/**
 * Fails when the build breaks a CLI record or offers something that no record
 * holds. Reading the contract needs the installed packages, which this module
 * must load without, so the check runs as a process of its own.
 */
export function inspectReleaseCliContract(repositoryRoot: string): void {
  const child = spawnSync(process.execPath, [path.join(repositoryRoot, 'tools/cli-public-contract.mts'), '--release'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: CLI_CONTRACT_CHECK_TIMEOUT_MS,
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
  });
  if (!child.error && child.status === 0) return;
  // Exit 2 carries the reason. Anything else means that the check itself did not run.
  if (!child.error && child.status === 2 && child.stderr.trim()) throw new Error(child.stderr.trim());
  throw new Error('The CLI contract could not be checked. Install the locked dependencies, then run node tools/cli-public-contract.mts --release.');
}

/**
 * The gate for a version that is about to be released. Release assembly calls
 * it directly, so everything that a release has to satisfy, and a contribution
 * does not, belongs here.
 */
export function inspectReleaseVersionIdentity(
  repositoryRoot: string,
  expectedTag: string,
  inspectCliContract: (repositoryRoot: string) => void = inspectReleaseCliContract,
): ReleaseVersionIdentity {
  const identity = inspectReleaseInputs(repositoryRoot, expectedTag);
  if (compareStableVersions(expectedTag.slice(1).split(/[-+]/u)[0]!, FIRST_RECORDED_CLI_RELEASE) >= 0) {
    assertTaggedCliRecords(repositoryRoot, reachableReleaseTags(repositoryRoot));
    inspectCliContract(repositoryRoot);
  }
  return identity;
}

function stableVersionParts(value: string): readonly [string, string, string] {
  const version = normalizeBoundedStableSemanticVersion(value, 'Release tag');
  const parts = version.split('.');
  return Object.freeze([parts[0]!, parts[1]!, parts[2]!]);
}

function compareStableVersions(left: string, right: string): number {
  const leftParts = stableVersionParts(left);
  const rightParts = stableVersionParts(right);
  for (let index = 0; index < leftParts.length; index += 1) {
    const leftPart = leftParts[index]!;
    const rightPart = rightParts[index]!;
    if (leftPart.length !== rightPart.length) return leftPart.length - rightPart.length;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

/** The final releases among some tags, oldest first. */
function stableTagVersions(tagNames: readonly string[]): string[] {
  return tagNames.flatMap((tagName) => {
    if (typeof tagName !== 'string' || !/^v\d+\.\d+\.\d+$/u.test(tagName)) return [];
    try {
      return [normalizeBoundedStableSemanticVersion(tagName.slice(1), 'Release tag')];
    } catch {
      return [];
    }
  }).sort(compareStableVersions);
}

function reachableReleaseTags(repositoryRoot: string): readonly string[] {
  const output = requireSuccessfulGit(
    git(repositoryRoot, ['tag', '--merged', 'HEAD', '--list', 'v*']),
    'Release identity could not inspect reachable semantic-version tags.',
  );
  return output.split('\n').filter(Boolean);
}

/** The release fixtures that a tag holds, each with the name that Git gives its content. */
function taggedReleaseFixtures(repositoryRoot: string, version: string): ReadonlyMap<string, string> {
  const listing = requireSuccessfulGit(
    git(repositoryRoot, ['ls-tree', '-r', '-z', '--full-tree', `refs/tags/v${version}`, '--', `${RELEASE_FIXTURES_PATH}/`]),
    `Release identity could not list the release fixtures of tag v${version}.`,
  );
  return new Map(listing.split('\0').flatMap((entry) => {
    const [details = '', filename = ''] = entry.split('\t');
    return RELEASE_FIXTURE_PATH.test(filename) ? [[filename, details.split(' ')[2]!] as const] : [];
  }));
}

/** Whether a file in the checkout has exactly the content that Git gave this name. */
function hasTaggedContent(filename: string, objectName: string): boolean {
  let bytes: Uint8Array;
  try {
    bytes = readBoundedStableRegularFileSync(filename, MAX_RELEASE_MANIFEST_BYTES, 'Release fixture', 0);
  } catch {
    return false;
  }
  return createHash(objectName.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex') === objectName;
}

/**
 * Compares the CLI records and the other fixtures of each release with every
 * reachable release tag. The digests beside the contract check can be edited
 * together with a record, but a tag keeps what was released. A checkout may add
 * records of later releases. It may not lose or change one, or add one for a
 * release that a tag already covers. Without a tag from 3.0.0 or later there is
 * nothing to compare yet. Returns the number of tags that were compared.
 */
export function assertTaggedCliRecords(repositoryRoot: string, tagNames: readonly string[]): number {
  if (tagNames.length > MAX_RELEASE_TAGS) throw new TypeError('Release tag inventory exceeds its bound.');
  const isRecorded = (version: string) => compareStableVersions(version, FIRST_RECORDED_CLI_RELEASE) >= 0;
  const versions = stableTagVersions(tagNames).filter(isRecorded);
  if (!versions.length) return 0;
  const fixtures = path.join(repositoryRoot, RELEASE_FIXTURES_PATH);
  const recordOf = (release: string) => `${RELEASE_FIXTURES_PATH}/${cliContractRecordPath(release)}`;
  const present = (existsSync(fixtures) ? readdirSync(fixtures) : [])
    .flatMap((name) => /^cli-release-(\d+\.\d+\.\d+)$/u.exec(name)?.[1] ?? [])
    .filter(isRecorded)
    .flatMap((release) => readdirSync(path.join(fixtures, `cli-release-${release}`))
      .map(name => ({ release, filename: `${RELEASE_FIXTURES_PATH}/cli-release-${release}/${name}` })));
  const compared = new Set<string>();
  for (const version of versions) {
    const tagged = taggedReleaseFixtures(repositoryRoot, version);
    const first = `${version.split('.')[0]}.0.0`;
    if (!tagged.has(recordOf(first))) throw new Error(`Release tag v${version} holds no CLI contract record of ${first}.`);
    for (const [filename, objectName] of tagged) {
      if (compared.has(`${filename} ${objectName}`)) continue;
      const location = path.join(repositoryRoot, filename);
      if (!hasTaggedContent(location, objectName)) {
        throw new Error(`${filename} ${existsSync(location) ? 'was changed' : 'is missing'} since release v${version}. Restore it from that tag. A later release gets a record of its own.`);
      }
      compared.add(`${filename} ${objectName}`);
    }
    for (const { release, filename } of present) {
      if (compareStableVersions(release, version) <= 0 && !tagged.has(filename)) {
        const label = filename === recordOf(release) ? `The CLI contract record of ${release}` : filename;
        throw new Error(`${label} is not in release tag v${version}. A release that is already published cannot be recorded afterwards.`);
      }
    }
  }
  return versions.length;
}

export function selectPublicCompatibilityVersion(
  currentVersion: string,
  tagNames: readonly string[],
  mode: ReleaseCheckMode = 'release',
): string {
  const current = normalizeBoundedStableSemanticVersion(currentVersion, 'Current release');
  if (!Array.isArray(tagNames) || tagNames.length < 1 || tagNames.length > MAX_RELEASE_TAGS) {
    throw new TypeError('Release tag inventory is missing or exceeds its bound.');
  }
  const candidates = stableTagVersions(tagNames).filter((version) => mode === 'contribution' || compareStableVersions(version, current) < 0);
  const selected = candidates.at(-1);
  if (!selected) throw new TypeError(`No preceding public release tag is reachable before version ${current}.`);
  if (mode === 'contribution' && compareStableVersions(selected, current) > 0) {
    throw new TypeError(`Contribution version ${current} precedes the latest reachable public release ${selected}.`);
  }
  return selected;
}

export function inspectPublicCompatibilityVersion(
  repositoryRoot: string,
  currentVersion: string,
  mode: ReleaseCheckMode = 'release',
): string {
  assertCompleteReleaseHistory(repositoryRoot);
  const tags = reachableReleaseTags(repositoryRoot);
  const actual = selectPublicCompatibilityVersion(currentVersion, tags, mode);
  const baseline = requireSuccessfulGit(
    git(repositoryRoot, ['show', `refs/tags/v${actual}:${CASE_SUPPORTED_CONTRACT_BASELINE_PATH}`]),
    `Release identity could not read durable commitments from preceding tag v${actual}.`,
  );
  assertCaseSupportedContractTransition(
    JSON.parse(baseline) as CaseSupportedContractBaseline,
    buildCaseSupportedContractBaseline(),
  );
  assertTaggedCliRecords(repositoryRoot, tags);
  return actual;
}

async function readBoundedJson(filename: string): Promise<unknown> {
  const metadata = await stat(filename);
  if (!metadata.isFile() || metadata.size > MAX_RELEASE_MANIFEST_BYTES) {
    throw new TypeError(`${path.basename(filename)} is missing or exceeds the release-check byte limit.`);
  }
  const source = await readFile(filename, 'utf8');
  try {
    return JSON.parse(source);
  } catch {
    throw new TypeError(`${path.basename(filename)} is not valid JSON.`);
  }
}

export function assertReleaseVersionDerivedCasePack(
  value: unknown,
  releaseVersion: string,
): number {
  const root = record(value, 'Current Case-pack fixture');
  if (root.version !== CASE_SCHEMA_VERSION) {
    throw new TypeError('Current Case-pack fixture does not use the current Case schema.');
  }
  const packet = record(root.packet, 'Current Case-pack packet');
  if (packet.schema !== CLI_CASE_PACK_SCHEMA || !Array.isArray(packet.reports)
    || packet.reports.length < 1 || packet.reports.length > MAX_RELEASE_DERIVED_REPORTS) {
    throw new TypeError('Current Case-pack fixture has an invalid or unbounded report collection.');
  }
  for (const reportValue of packet.reports) {
    const report = record(reportValue, 'Current Case-pack report');
    const application = record(report.application, 'Current Case-pack report application');
    if (application.name !== 'WHOISleuth' || application.version !== releaseVersion) {
      throw new TypeError(
        `Generated Case-pack application metadata must match release version ${releaseVersion}. Check the canonical writer.`,
      );
    }
  }
  return packet.reports.length;
}

export async function inspectReleaseVersionDerivedOutputs(
  repositoryRoot: string,
  releaseVersion: string,
): Promise<ReleaseVersionDerivedOutputIdentity> {
  const { buildCliCasePack, verifyCliCasePack } = await import('../cli/case-pack.mts');
  const fixture = CASE_PORTABILITY_LIFECYCLE_FAMILY.fixtures.find(
    (fixture) => fixture.schema === CLI_CASE_PACK_SCHEMA && fixture.id === CLI_CASE_PACK_WRITER_FIXTURE_ID,
  );
  if (!fixture) throw new TypeError('Release version check found no fixture for the current Case writer.');
  // A published fixture remains immutable across application patches. Check
  // the current writer independently, rather than rewriting historical bytes
  // and their integrity metadata merely to update an application version.
  const value = record(await readBoundedJson(path.join(repositoryRoot, fixture.path)), 'Case-pack fixture');
  verifyCliCasePack(value);
  const packet = record(value.packet, 'Case-pack fixture packet');
  if ((packet.audience !== 'internal' && packet.audience !== 'public') || typeof value.exportedAt !== 'string') {
    throw new TypeError('Case-pack fixture has invalid writer inputs.');
  }
  const generated = buildCliCasePack(JSON.stringify(value), {
    audience: packet.audience, reviewed: true,
  }, value.exportedAt);
  const checkedReports = assertReleaseVersionDerivedCasePack(generated, releaseVersion);
  return Object.freeze({ checkedFixtures: 1, checkedReports });
}

export function formatReleaseVersionReport(report: ReturnType<typeof buildReleaseVersionReport>): string {
  return [
    'WHOISleuth release version check',
    `Version: ${report.releaseVersion}`,
    `Expected tag: ${report.expectedTag}`,
    'Manifest lockstep: pass',
    report.releaseIdentity.state === 'unreleased'
      ? `Release identity: untagged version; ${report.releaseIdentity.checkedPaths} release-input paths checked`
      : `Release identity: existing tag matches ${report.releaseIdentity.checkedPaths} release-input paths`,
    'Package publishing: disabled',
  ].join('\n');
}

export function parseArguments(args: readonly string[]): ReleaseCheckMode {
  if (args.length === 0) return 'release';
  if (args.length === 1 && args[0] === '--contribution') return 'contribution';
  throw new TypeError('Usage: npm run release:check [-- --contribution]');
}

export async function main(args = process.argv.slice(2), options: MainOptions = {}): Promise<number> {
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  try {
    const mode = parseArguments(args);
    const repositoryRoot = path.resolve(options.repositoryRoot || process.cwd());
    const [packageManifest, lockfile] = await Promise.all([
      readBoundedJson(path.join(repositoryRoot, 'package.json')),
      readBoundedJson(path.join(repositoryRoot, 'package-lock.json')),
    ]);
    const manifestReport = buildReleaseVersionReport(packageManifest, lockfile);
    const publicBoundary = (options.inspectPublicBoundary || inspectPublicCompatibilityVersion)(
      repositoryRoot,
      manifestReport.releaseVersion,
      mode,
    );
    if (mode === 'contribution') {
      stdout.write([
        'WHOISleuth contribution version check',
        `Version: ${manifestReport.releaseVersion}`,
        'Manifest lockstep: pass',
        `Public compatibility boundary: v${publicBoundary}`,
        'Release identity and unrecorded CLI additions: not assessed; run npm run release:check before release assembly',
        'Package publishing: disabled',
        '',
      ].join('\n'));
    } else {
      const identity = (options.inspectIdentity || inspectReleaseVersionIdentity)(repositoryRoot, manifestReport.expectedTag);
      stdout.write(`${formatReleaseVersionReport(buildReleaseVersionReport(packageManifest, lockfile, identity))}\n`);
      stdout.write(`Preceding public compatibility boundary: v${publicBoundary}\n`);
    }
    return 0;
  } catch (error) {
    stderr.write(`${error instanceof Error ? error.message : 'Release version check failed.'}\n`);
    return 2;
  }
}

const invokedAsScript = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedAsScript) process.exitCode = await main();
