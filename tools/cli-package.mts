#!/usr/bin/env node

import {
  packageProcessEnvironment, copyPackageFile, capturePackageSourceSnapshot,
  assertPackageSourceSnapshot, materializePackageSourceSnapshot,
  discoverPackageCompilerClosure, compilePackageSources, emittedPackageFiles, validateCompiledPackageFiles,
  type PackageSourceSnapshot, type PackageSnapshotState,
} from './package-source.mts';
import {
  MAX_PACKAGE_GRAPH_BYTES, MAX_PACKAGE_FILE_BYTES,
  MAX_PACKAGE_COMPILER_CONTEXT_BYTES, MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES,
  PACKAGE_PROCESS_TIMEOUT_MS,
} from './package-resource-bounds.mts';
import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { appendFile, chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';

import {
  WHOISLEUTH_SITE_ORIGIN,
  WHOISLEUTH_SOURCE_ISSUES_URL,
  WHOISLEUTH_SOURCE_REPOSITORY_GIT_URL,
} from '../packages/analysis/project-metadata.mts';
import { scanBoundedJson } from '../packages/analysis/bounded-json.mts';
import { MAX_SNAPSHOT_ENTRIES } from '../packages/contracts/common-infrastructure.mts';
import {
  readBoundedRegularFile,
  readBoundedRegularFileWithin,
} from '../lib/bounded-file.mts';
import { inspectReleaseVersionIdentity, normalizeSemanticVersion } from './release-version-check.mts';
import { buildThirdPartyNotices, MAX_NOTICE_LOCKFILE_BYTES } from './third-party-notices.mts';
import { checkInstalledSigningTrust } from './cli-signing-package-check.mts';
import { checkInstalledCaseFiles } from './cli-case-package-check.mts';
import { checkInstalledDecisionChecks } from './cli-decision-check-package-check.mts';
import { checkWindowsLaunchers, createInstalledCliRunner } from './installed-cli-check.mts';
import { verifyPackageRuntimes, readPackageRuntimeRequest, withPackageInstallation } from './package-runtime-check.mts';
import { checkInstalledCliContract } from './cli-contract-package-check.mts';
import { checkInstalledCliDiscovery } from './cli-discovery-package-check.mts';
import { checkInstalledCliEvidence, checkInstalledReadOnlyMcp } from './cli-evidence-package-check.mts';
import { checkInstalledCliWorkflows } from './cli-workflow-package-check.mts';
import { checkInstalledCliIncidents } from './cli-incident-package-check.mts';
import { installedDependencyEvidence } from './installed-dependency-evidence.mts';
import { assertInstalledPackageDependencies, optionalPackageLock } from './optional-package.mts';
import { cliArchiveDifference } from './cli-archive-difference.mts';
import {
  compareCliFootprints, measureDependencies, readCliFootprint, MAX_FOOTPRINT_BYTES, type CliFootprint,
} from './cli-footprint.mts';
import { readReviewedCandidate, validateCandidateReport } from './published-cli-check.mts';
import {
  CLI_PACKAGE_REPORT_SCHEMA,
  CLI_PACKAGE_REPORT_VERSION,
  CLI_PACKAGE_SUPPORT_FILES,
  CLI_SOURCE_EXECUTABLE,
  MAX_CLI_DOCUMENT_SOURCE_BYTES,
  MAX_CLI_MODULE_SOURCE_BYTES,
  MAX_CLI_TOTAL_SOURCE_BYTES,
  MAX_CLI_PACKAGE_PROCESSING_ITEMS,
  MAX_CLI_PACKAGE_PACKED_BYTES,
  MAX_CLI_PACKAGE_UNPACKED_BYTES,
  type CliPackageReport,
} from './cli-package-contract.mts';
export {
  CLI_PACKAGE_REPORT_SCHEMA,
  CLI_PACKAGE_REPORT_VERSION,
  CLI_PACKAGE_SUPPORT_FILES,
  MAX_CLI_PACKAGE_PROCESSING_ITEMS,
  MAX_CLI_PACKAGE_PACKED_BYTES,
  MAX_CLI_PACKAGE_UNPACKED_BYTES,
  type CliPackageReport,
} from './cli-package-contract.mts';
import {
  boundedPositiveInteger as positiveInteger,
  boundedUnpaddedText as boundedString,
  boundedSafeRelativePath as safeRelativePath,
  requireJsonRecord as record,
  dependencyCruiserExecutable,
  npmInvocation,
} from './maintainer-tool-helpers.mts';
import {
  CLI_COMMAND_REGISTRY,
  type CliHandlerOwner,
} from '../cli/command-reference.mts';

type JsonRecord = Record<string, unknown>;
type WritableLike = { write(value: string): unknown };
type MainOptions = Readonly<{
  repositoryRoot?: string;
  stdout?: WritableLike;
  stderr?: WritableLike;
}>;

type DependencyEntry = Readonly<{
  couldNotResolve?: unknown;
  module?: unknown;
}>;

type DependencyModule = Readonly<{
  source?: unknown;
  dependencies?: unknown;
}>;

type AdmittedBytes = Readonly<{ bytes: number; limit: number }>;
/** Program modules, the documents and manifests that travel with them, and both together. */
export type CliSourceAdmission = Readonly<{ modules: AdmittedBytes; documents: AdmittedBytes; total: AdmittedBytes }>;

export type CliPackageInventory = Readonly<{
  runtimeGraphModuleCount: number;
  packageGraphModuleCount: number;
  compilerSourceCount: number;
  packedEntryCount: number;
  archiveSha256: string;
  /** Bytes that each source limit admitted; maintainer output only. */
  sourceAdmission: CliSourceAdmission;
  sourceBreakdown: Readonly<{ modules: number; support: number; metadata: number; largest: readonly string[] }>;
}>;

type CliPackageOptions = Readonly<{
  publicationEnabled?: boolean;
  artifactDirectory?: string;
  expectedTag?: string;
  observeInventory?: (inventory: CliPackageInventory) => void;
  observeFootprint?: (footprint: CliFootprint) => void;
}>;

type ParsedArguments = Readonly<{
  footprint?: true;
  compareFootprint?: string;
  compareReport?: string;
  json: boolean;
  publicationEnabled: boolean;
  artifactDirectory?: string;
  expectedTag?: string;
}>;

const execFile = promisify(execFileCallback);
export { CLI_PACKAGE_INSTALLED_CHECK_TIMEOUT_MS } from './installed-cli-check.mts';

const LOCAL_SOURCE_PATTERN = /^(?:bin|cli|lib|frontend\/src\/lib|packages\/(?!(?:web-capture|local-application)\/)[A-Za-z0-9._-]+)\/[A-Za-z0-9._/-]+\.(?:mts|ts|json)$/u;
const CLI_RUNTIME_ENTRY_MODULES = Object.freeze([CLI_SOURCE_EXECUTABLE, 'cli/runner.mts']);
// Released deep imports remain entry points independently of current consumers.
const CLI_COMPATIBILITY_ENTRY_MODULES = Object.freeze([
  'frontend/src/lib/analysis/domain-control-manifest-core.ts',
  'frontend/src/lib/analysis/domain-control-records.ts',
  'lib/analyst-taxonomy.mts',
  'lib/bounded-json.mts',
  'lib/candidate-provenance-bounds.mts',
  'lib/ct-query.mts',
  'lib/ct-response-bounds.mts',
  'lib/external-intelligence-risk.mts',
  'lib/http-evidence-bounds.mts',
  'lib/opportunity-scoring.mts',
  'lib/perceptual-hash-comparison.mts',
  'lib/portable-generator.mts',
  'lib/project-metadata.mts',
  'lib/registrable-domain.mts',
  'lib/risk-calibration-summary.mts',
  'lib/risk-scoring.mts',
  'lib/scoring-evidence-quality.mts',
  'lib/semantic-version.mts',
  'lib/threat-intelligence-types.mts',
]);
const INSTALLED_COMPATIBILITY_FACADES = Object.freeze([
  Object.freeze({
    path: 'frontend/src/lib/analysis/domain-control-manifest-core.js',
    owner: '../../../../packages/evidence/domain-control-runtime.mjs',
    exports: Object.freeze([
      'DOMAIN_CONTROL_MANIFEST_VERSION',
      'DOMAIN_CONTROL_PASSPORT_INPUT_SCHEMA',
      'DOMAIN_CONTROL_PASSPORT_LIMITATIONS',
      'DOMAIN_CONTROL_PASSPORT_SCHEMA',
      'DOMAIN_CONTROL_PASSPORT_VERSION',
      'MAX_DOMAIN_CONTROL_MANIFEST_BYTES',
      'MAX_DOMAIN_CONTROL_PASSPORT_BYTES',
      'MAX_DOMAIN_CONTROL_PASSPORT_ENTRIES',
      'assertDomainControlPassportByteBudget',
      'buildUnsignedDomainControlPassport',
      'domainControlPassportSerialisedBytes',
      'normalizeDomainControlPassportDocument',
    ]),
  }),
  Object.freeze({
    path: 'frontend/src/lib/analysis/domain-control-records.js',
    owner: '../../../../packages/evidence/domain-control-runtime.mjs',
    exports: Object.freeze([
      'MAX_CANONICAL_DOMAIN_CONTROL_RECORDS',
      'canonicalCaaRecord',
      'canonicalDomainControlRecordList',
      'canonicalDsRecord',
      'canonicalMxRecord',
    ]),
  }),
]);
const CLI_PACKAGE_ENTRY_MODULES = Object.freeze([
  ...CLI_RUNTIME_ENTRY_MODULES,
  ...CLI_COMPATIBILITY_ENTRY_MODULES,
]);
const INSTALLED_HANDLER_MODULES: Readonly<Record<Exclude<CliHandlerOwner, 'inline'>, Readonly<{
  source: string;
  exportName: string;
}>>> = Object.freeze({
  bulk: Object.freeze({ source: 'cli/bulk-command-runner.mjs', exportName: 'runBulkCommand' }),
  discovery: Object.freeze({ source: 'cli/discovery-command-runner.mjs', exportName: 'runDiscoveryCommand' }),
  discovery_scan: Object.freeze({ source: 'cli/discovery-scan-command-runner.mjs', exportName: 'runDiscoveryScanCommand' }),
  evidence: Object.freeze({ source: 'cli/evidence-command-runner.mjs', exportName: 'runEvidenceCommand' }),
  lookup: Object.freeze({ source: 'cli/lookup-command-runner.mjs', exportName: 'runLookupCommand' }),
  network: Object.freeze({ source: 'cli/network-command-runner.mjs', exportName: 'runNetworkCommand' }),
});
const INSTALLED_INLINE_FAMILY_MODULES = Object.freeze([
  Object.freeze({ source: 'cli/support-command-runner.mjs', exportName: 'runSupportCommand', label: 'support-family-handler' }),
  Object.freeze({ source: 'cli/review-command-runner.mjs', exportName: 'runReviewCommand', label: 'review-family-handler' }),
  Object.freeze({ source: 'cli/assurance-command-runner.mjs', exportName: 'runAssuranceCommand', label: 'assurance-family-handler' }),
  Object.freeze({ source: 'cli/workflow-command-runner.mjs', exportName: 'runWorkflowCommand', label: 'workflow-family-handler' }),
  Object.freeze({ source: 'cli/history-command-runner.mjs', exportName: 'runHistoryCommand', label: 'history-family-handler' }),
]);
export const CLI_RUNTIME_DEPENDENCIES = Object.freeze([
  '@modelcontextprotocol/server',
  '@nuintun/qrcode',
  '@peculiar/asn1-schema',
  '@peculiar/asn1-x509',
  '@peculiar/asn1-x509-logotype',
  'asn1js',
  'fast-png',
  'fflate',
  'mmdb-lib',
  'parse5',
  'pdfjs-dist',
  'pkijs',
  'postal-mime',
  'saxes',
  'tldts',
  'undici',
  'zod',
]);
const CLI_PACKAGE_COMPILER_CONTEXT_FILES = Object.freeze([
  'frontend/package.json',
]);
const INFRASTRUCTURE_DATA = 'packages/relationships/common-infrastructure-snapshot.json';

function dependencies(value: unknown): readonly DependencyEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 512) throw new TypeError('Dependency graph entries must be a bounded array.');
  return value.map((entry, index) => record(entry, `Dependency ${index + 1}`));
}

export function selectPackageSources(
  graphValue: unknown,
  options: Readonly<{
    maximumModules?: number;
    requiredSources?: readonly string[];
  }> = {},
): readonly string[] {
  const graph = record(graphValue, 'Dependency graph');
  const maximumModules = options.maximumModules ?? MAX_CLI_PACKAGE_PROCESSING_ITEMS;
  const requiredSources = options.requiredSources ?? CLI_RUNTIME_ENTRY_MODULES;
  if (!Number.isSafeInteger(maximumModules) || maximumModules < 1 || maximumModules > MAX_CLI_PACKAGE_PROCESSING_ITEMS) {
    throw new TypeError('Dependency graph module ceiling is invalid.');
  }
  if (!Array.isArray(graph.modules) || graph.modules.length === 0 || graph.modules.length > maximumModules) {
    throw new TypeError(`Dependency graph must contain between 1 and ${maximumModules} modules.`);
  }

  const selected = new Set<string>();
  for (const [index, moduleValue] of graph.modules.entries()) {
    const module = record(moduleValue, `Dependency module ${index + 1}`) as DependencyModule;
    const source = safeRelativePath(module.source, `Dependency module ${index + 1} source`);
    for (const [dependencyIndex, dependency] of dependencies(module.dependencies).entries()) {
      if (dependency.couldNotResolve === true) {
        const unresolved = typeof dependency.module === 'string' ? dependency.module.slice(0, 160) : 'unknown';
        throw new TypeError(`CLI dependency ${source} -> ${unresolved} could not be resolved (${dependencyIndex + 1}).`);
      }
    }
    if (LOCAL_SOURCE_PATTERN.test(source)) selected.add(source);
  }

  for (const required of requiredSources) {
    if (!selected.has(required)) throw new TypeError(`Dependency graph is missing required CLI source ${required}.`);
  }
  return Object.freeze([...selected].sort());
}

function dependencyGraphModuleCount(graphValue: unknown): number {
  const graph = record(graphValue, 'Dependency graph');
  if (!Array.isArray(graph.modules)) throw new TypeError('Dependency graph modules must be an array.');
  return graph.modules.length;
}

export function buildCliPackageManifest(
  rootManifestValue: unknown,
  templateManifestValue: unknown,
  lockfileValue: unknown,
  options: Readonly<{ publicationEnabled?: boolean }> = {},
): JsonRecord {
  const rootManifest = record(rootManifestValue, 'Root package manifest');
  const templateManifest = record(templateManifestValue, 'CLI package template');
  const lockfile = record(lockfileValue, 'Root package lockfile');
  const rootDependencies = record(rootManifest.dependencies, 'Root package dependencies');
  const lockPackages = record(lockfile.packages, 'Root package lockfile packages');
  const lockRoot = record(lockPackages[''], 'Root package lockfile root');
  const lockRootDependencies = record(lockRoot.dependencies, 'Root package lockfile dependencies');
  const packageName = boundedString(templateManifest.name, 'CLI package name', 128);
  const packageVersion = normalizeSemanticVersion(rootManifest.version);
  const contentPolicy = record(templateManifest.contentPolicy, 'CLI package content policy');
  const repository = record(templateManifest.repository, 'CLI package repository');
  const bugs = record(templateManifest.bugs, 'CLI package issue tracker');

  if (!packageName.startsWith('@') || !packageName.includes('/')) {
    throw new TypeError('CLI package name must remain scoped.');
  }
  if (templateManifest.private !== true) {
    throw new TypeError('CLI package template must remain private until publication is explicitly approved.');
  }
  if (Object.hasOwn(templateManifest, 'publishConfig')) {
    throw new TypeError('CLI package template must not contain release-only publication configuration.');
  }
  for (const field of ['scripts', 'main', 'module', 'exports', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    if (Object.hasOwn(templateManifest, field)) {
      throw new TypeError(`CLI package template must not declare ${field}.`);
    }
  }
  if (contentPolicy.class !== 'dual-use' || Object.keys(contentPolicy).length !== 1) {
    throw new TypeError('CLI package content policy must declare only the dual-use class.');
  }
  if (
    repository.type !== 'git'
    || repository.url !== WHOISLEUTH_SOURCE_REPOSITORY_GIT_URL
    || templateManifest.homepage !== WHOISLEUTH_SITE_ORIGIN
    || bugs.url !== WHOISLEUTH_SOURCE_ISSUES_URL
  ) {
    throw new TypeError('CLI package public links must match the shared project metadata.');
  }

  if (lockfile.lockfileVersion !== 3) throw new TypeError('Root package lockfile must use lockfile version 3.');
  if (
    lockfile.name !== rootManifest.name
    || lockRoot.name !== rootManifest.name
    || normalizeSemanticVersion(lockfile.version) !== packageVersion
    || normalizeSemanticVersion(lockRoot.version) !== packageVersion
  ) {
    throw new TypeError('Root package manifest and lockfile identity must match before CLI assembly.');
  }

  const selectedDependencies: Record<string, string> = {};
  for (const dependency of CLI_RUNTIME_DEPENDENCIES) {
    const requested = boundedString(rootDependencies[dependency], `Root dependency ${dependency}`, 128);
    if (lockRootDependencies[dependency] !== requested) {
      throw new TypeError(`Root dependency ${dependency} must match the lockfile request.`);
    }
    const lockedPackage = record(lockPackages[`node_modules/${dependency}`], `Locked dependency ${dependency}`);
    selectedDependencies[dependency] = normalizeSemanticVersion(lockedPackage.version);
  }

  const publicationEnabled = options.publicationEnabled === true;
  const generatedTemplate = { ...templateManifest };
  if (publicationEnabled) delete generatedTemplate.private;

  return {
    ...generatedTemplate,
    version: packageVersion,
    contentPolicy: { class: 'dual-use' },
    dependencies: selectedDependencies,
    files: [
      'bin/**/*.mjs',
      'cli/**/*.mjs',
      'lib/**/*.mjs',
      'frontend/src/lib/**/*.js',
      'packages/**/*.mjs',
      INFRASTRUCTURE_DATA,
      ...CLI_PACKAGE_SUPPORT_FILES.map(([, destination]) => destination),
      'third-party-notices.txt',
    ],
    ...(publicationEnabled ? {
      publishConfig: {
        access: 'public',
        provenance: true,
      },
    } : {}),
  };
}

function parseBoundedJsonBytes(bytes: Buffer, label: string, limits: Parameters<typeof scanBoundedJson>[1] = {}): unknown {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TypeError(`${label} is not valid UTF-8 JSON.`);
  }
  try {
    scanBoundedJson(text, limits);
    return JSON.parse(text);
  } catch {
    throw new TypeError(`${label} is not valid bounded JSON.`);
  }
}

async function readBoundedJson(filename: string, maxBytes = MAX_PACKAGE_GRAPH_BYTES): Promise<unknown> {
  const bytes = await readBoundedRegularFile(filename, {
    maximumBytes: maxBytes,
    minimumBytes: 1,
    label: path.basename(filename),
  });
  return parseBoundedJsonBytes(bytes, path.basename(filename));
}

/** The compiler reformats JSON. Ship the admitted bytes only if the values still agree. */
export async function retainInfrastructureData(staging: string, snapshot: PackageSourceSnapshot): Promise<void> {
  const original = snapshotBytes(snapshot, INFRASTRUCTURE_DATA);
  const emitted = await readBoundedRegularFileWithin(staging, INFRASTRUCTURE_DATA, {
    maximumBytes: MAX_PACKAGE_FILE_BYTES, label: 'Compiled infrastructure data',
  });
  if (original.equals(emitted)) return;
  const limits = { maximumContainerItems: MAX_SNAPSHOT_ENTRIES };
  if (!isDeepStrictEqual(parseBoundedJsonBytes(original, 'Infrastructure data', limits),
    parseBoundedJsonBytes(emitted, 'Compiled infrastructure data', limits))) {
    throw new TypeError('Compiled infrastructure data differs from the admitted snapshot.');
  }
  const temporary = INFRASTRUCTURE_DATA + '.compact';
  await copyPackageFile(staging, temporary, original);
  await rename(path.join(staging, temporary), path.join(staging, INFRASTRUCTURE_DATA));
}

async function dependencyGraph(repositoryRoot: string, entrySources: readonly string[]): Promise<unknown> {
  const executable = dependencyCruiserExecutable(repositoryRoot);
  const { stdout } = await execFile(process.execPath, [
    executable,
    '--config',
    path.join(repositoryRoot, '.dependency-cruiser.json'),
    '--output-type',
    'json',
    ...entrySources,
  ], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    timeout: PACKAGE_PROCESS_TIMEOUT_MS,
    killSignal: 'SIGTERM',
    maxBuffer: MAX_PACKAGE_GRAPH_BYTES,
    env: packageProcessEnvironment({ NODE_ENV: 'production' }),
  });
  try {
    scanBoundedJson(stdout);
    return JSON.parse(stdout);
  } catch {
    throw new TypeError('CLI dependency graph is not valid JSON.');
  }
}

async function assertInstalledCompatibilityFacade(
  installedPackageRoot: string,
  contract: typeof INSTALLED_COMPATIBILITY_FACADES[number],
): Promise<void> {
  const bytes = await readBoundedRegularFileWithin(installedPackageRoot, contract.path, {
    maximumBytes: 16 * 1024,
    minimumBytes: 1,
    label: contract.path,
  });
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TypeError(`Installed compatibility facade ${contract.path} is not valid UTF-8.`);
  }
  const ts = (await import('typescript')).default;
  const sourceFile = ts.createSourceFile(contract.path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const statement = sourceFile.statements.length === 1 ? sourceFile.statements[0] : null;
  if (!statement
    || !ts.isExportDeclaration(statement)
    || statement.isTypeOnly
    || !statement.exportClause
    || !ts.isNamedExports(statement.exportClause)
    || !statement.moduleSpecifier
    || !ts.isStringLiteral(statement.moduleSpecifier)
    || statement.moduleSpecifier.text !== contract.owner) {
    throw new TypeError(`Installed compatibility facade ${contract.path} must be one pure named re-export from its canonical owner.`);
  }
  const exported = statement.exportClause.elements.map((element) => {
    if (element.isTypeOnly || element.propertyName) {
      throw new TypeError(`Installed compatibility facade ${contract.path} must not rename or type-erase runtime exports.`);
    }
    return element.name.text;
  }).sort();
  if (exported.length !== contract.exports.length
    || exported.some((name, index) => name !== [...contract.exports].sort()[index])) {
    throw new TypeError(`Installed compatibility facade ${contract.path} changed its released runtime exports.`);
  }
}

function snapshotBytes(snapshot: PackageSourceSnapshot, source: string): Buffer {
  const identity = snapshot.get(source);
  if (!identity) throw new TypeError(`CLI package snapshot is missing ${source}.`);
  return identity.bytes;
}

export function sourceBreakdown(modules: PackageSourceSnapshot, support: PackageSourceSnapshot, metadata: PackageSourceSnapshot) {
  const size = (snapshot: PackageSourceSnapshot) =>
    [...snapshot.values()].reduce((sum, file) => sum + file.bytes.length, 0);
  const largest = [...modules, ...support, ...metadata]
    .sort((a, b) => b[1].bytes.length - a[1].bytes.length || a[0].localeCompare(b[0], 'en'))
    .slice(0, 5).map(([name, file]) => `${name} (${file.bytes.length})`);
  return { modules: size(modules), support: size(support), metadata: size(metadata), largest };
}

/** Read every admitted source once, under the limit of its kind and the limit of both kinds together. */
export async function captureCliSources(
  repositoryRoot: string,
  sources: Readonly<{ modules: readonly string[]; support: readonly string[]; manifests: readonly string[] }>,
  limits = { modules: MAX_CLI_MODULE_SOURCE_BYTES, documents: MAX_CLI_DOCUMENT_SOURCE_BYTES, total: MAX_CLI_TOTAL_SOURCE_BYTES },
) {
  const total: PackageSnapshotState = { totalBytes: 0, maximumBytes: limits.total, label: 'CLI sources' };
  const modules: PackageSnapshotState = { totalBytes: 0, maximumBytes: limits.modules, label: 'CLI modules', within: total };
  const documents: PackageSnapshotState = { totalBytes: 0, maximumBytes: limits.documents, label: 'CLI documents and manifests', within: total };
  const [sourceSnapshot, supportSnapshot, manifestSnapshot] = await Promise.all([
    capturePackageSourceSnapshot(repositoryRoot, sources.modules, modules),
    capturePackageSourceSnapshot(repositoryRoot, sources.support, documents),
    capturePackageSourceSnapshot(repositoryRoot, sources.manifests, documents),
  ]);
  const admitted = (state: PackageSnapshotState): AdmittedBytes => ({ bytes: state.totalBytes, limit: state.maximumBytes! });
  const admission: CliSourceAdmission = { modules: admitted(modules), documents: admitted(documents), total: admitted(total) };
  return { sourceSnapshot, supportSnapshot, manifestSnapshot, admission };
}

export function selectMaterializedPackageSources(
  runtimeSources: readonly string[],
  materializedSources: readonly string[],
): readonly string[] {
  const selected = new Set(materializedSources);
  // A type-only edge also makes the compiler copy the entire imported module.
  // Fail on a misplaced dependency; never silently filter a required file.
  if (selected.has('packages/contracts/schema-lifecycle.mts')) {
    throw new TypeError('CLI sources must use runtime contracts, not the repository schema inventory.');
  }
  for (const source of runtimeSources) {
    if (!selected.has(source)) {
      throw new TypeError(`CLI dependency graph source ${source} is not reachable from the materialised entrypoint closure.`);
    }
  }
  return Object.freeze([...selected].sort());
}

function parsePackResult(value: unknown): JsonRecord {
  if (!Array.isArray(value) || value.length !== 1) throw new TypeError('npm pack must return exactly one package result.');
  return record(value[0], 'npm pack result');
}

// `reviewedLock` is the bounded runtime projection of the one reviewed repository
// lock; the independent installation must resolve exactly those identities.
type CliInstalledInput = Readonly<{ repositoryRoot: string; manifest: JsonRecord; publicationEnabled: boolean; reviewedLock: JsonRecord }>;

async function verifyInstalledCli(tarball: string, input: CliInstalledInput, measure = false) {
  const { repositoryRoot, manifest, publicationEnabled } = input;
  const reviewedLock = record(input.reviewedLock, 'Reviewed CLI runtime lock');
  return withPackageInstallation(async ({ temporary: temporaryRoot, installed: installRoot, environment: commonEnvironment }) => {
    await writeFile(path.join(installRoot, 'package.json'), '{"private":true}\n', 'utf8');
    await execFile(...npmInvocation(['install', '--package-lock=true', '--ignore-scripts', '--no-audit', '--no-fund', tarball]), {
      cwd: installRoot,
      encoding: 'utf8',
      timeout: PACKAGE_PROCESS_TIMEOUT_MS,
      killSignal: 'SIGTERM',
      maxBuffer: 4 * 1024 * 1024,
      env: commonEnvironment,
    });
    const packageName = boundedString(manifest.name, 'Generated package name', 128);
    // Compare npm's actual fresh resolution with the reviewed lock: every installed
    // runtime identity, each direct dependency where the CLI resolves it, and every
    // mandatory reviewed identity. Nothing seeds or alters the resolver.
    assertInstalledPackageDependencies(
      await readBoundedJson(path.join(installRoot, 'package-lock.json'), MAX_NOTICE_LOCKFILE_BYTES),
      reviewedLock, CLI_RUNTIME_DEPENDENCIES, packageName,
      { installedFrom: `node_modules/${packageName}`, requireReviewedClosure: true },
    );
    const packageVersion = boundedString(manifest.version, 'Generated package version', 128);
    const executable = path.join(installRoot, 'node_modules', ...packageName.split('/'), 'bin', 'whoisleuth.mjs');
    const installedManifest = record(await readBoundedJson(path.join(path.dirname(executable), '..', 'package.json')), 'Installed package manifest');
    if (
      installedManifest.name !== packageName
      || installedManifest.version !== packageVersion
      || installedManifest.license !== 'AGPL-3.0-only'
      || installedManifest.author !== 'slicedearth'
    ) {
      throw new TypeError('Installed CLI identity metadata does not match the reviewed package contract.');
    }
    const installedBin = record(installedManifest.bin, 'Installed CLI executable mapping');
    const installedEngines = record(installedManifest.engines, 'Installed CLI engine requirement');
    if (installedBin.whoisleuth !== 'bin/whoisleuth.mjs' || Object.keys(installedBin).length !== 1 || installedEngines.node !== '>=24') {
      throw new TypeError('Installed CLI executable or runtime boundary does not match the reviewed package contract.');
    }
    const installedContentPolicy = record(installedManifest.contentPolicy, 'Installed package content policy');
    if (installedContentPolicy.class !== 'dual-use' || Object.keys(installedContentPolicy).length !== 1) {
      throw new TypeError('Installed CLI does not retain the dual-use content declaration.');
    }
    for (const field of ['scripts', 'main', 'module', 'exports', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      if (Object.hasOwn(installedManifest, field)) throw new TypeError(`Installed CLI must not declare ${field}.`);
    }
    const installedDependencies = record(installedManifest.dependencies, 'Installed CLI dependencies');
    const generatedDependencies = record(manifest.dependencies, 'Generated CLI dependencies');
    if (Object.keys(installedDependencies).length !== CLI_RUNTIME_DEPENDENCIES.length) {
      throw new TypeError('Installed CLI must retain only the bounded runtime dependencies.');
    }
    for (const dependency of CLI_RUNTIME_DEPENDENCIES) {
      if (installedDependencies[dependency] !== generatedDependencies[dependency]) {
        throw new TypeError(`Installed CLI dependency ${dependency} does not match the generated exact version.`);
      }
    }
    const runtimeDependencies = Object.freeze(Object.fromEntries(
      CLI_RUNTIME_DEPENDENCIES.map((dependency) => [
        dependency,
        boundedString(generatedDependencies[dependency], `Generated CLI dependency ${dependency}`, 128),
      ]),
    ));
    const installedPackageRoot = path.dirname(path.dirname(executable));
    await Promise.all(INSTALLED_COMPATIBILITY_FACADES.map((contract) => (
      assertInstalledCompatibilityFacade(installedPackageRoot, contract)
    )));
    const [installedDomainControlRuntime, installedDomainName] = await Promise.all([
      import(pathToFileURL(path.join(installedPackageRoot, 'packages/evidence/domain-control-runtime.mjs')).href),
      import(pathToFileURL(path.join(installedPackageRoot, 'packages/evidence/domain-name.mjs')).href),
    ]);
    if (typeof installedDomainControlRuntime.serializeDomainControlManifest !== 'function'
      || installedDomainName.normalizeDomain('EXAMPLE.TEST.') !== 'example.test') {
      throw new TypeError('Installed canonical domain-control modules did not retain their reviewed runtime contract.');
    }
    const installedHandlerChecks: string[] = [];
    const handlerOwners = new Set(CLI_COMMAND_REGISTRY.map((definition) => definition.execution.handlerOwner));
    for (const owner of handlerOwners) {
      if (owner === 'inline') continue;
      const handler = INSTALLED_HANDLER_MODULES[owner];
      const handlerModule = await import(pathToFileURL(path.join(installedPackageRoot, handler.source)).href);
      if (typeof handlerModule[handler.exportName] !== 'function') {
        throw new TypeError(`Installed CLI handler ${owner} does not export ${handler.exportName}.`);
      }
      installedHandlerChecks.push(`${owner}-handler`);
    }
    for (const handler of INSTALLED_INLINE_FAMILY_MODULES) {
      const handlerModule = await import(pathToFileURL(path.join(installedPackageRoot, handler.source)).href);
      if (typeof handlerModule[handler.exportName] !== 'function') {
        throw new TypeError(`Installed CLI command family does not export ${handler.exportName}.`);
      }
      installedHandlerChecks.push(handler.label);
    }
    if (publicationEnabled) {
      const publishConfig = record(installedManifest.publishConfig, 'Installed package publishConfig');
      if (Object.hasOwn(installedManifest, 'private') || publishConfig.access !== 'public' || publishConfig.provenance !== true) {
        throw new TypeError('Installed release candidate does not retain the public provenance contract.');
      }
    } else if (installedManifest.private !== true || Object.hasOwn(installedManifest, 'publishConfig')) {
      throw new TypeError('Installed package check does not retain its private publication boundary.');
    }
    const installed = createInstalledCliRunner(executable, temporaryRoot, commonEnvironment);
    await checkInstalledCliDiscovery(temporaryRoot, packageVersion, installed.run);
    await checkInstalledCliContract(repositoryRoot, temporaryRoot, packageVersion, installed.run);
    await checkInstalledCliEvidence(repositoryRoot, temporaryRoot, installed.run);
    await checkInstalledReadOnlyMcp(executable, path.join(temporaryRoot, 'package-source.json'), commonEnvironment);
    await checkInstalledSigningTrust(repositoryRoot, temporaryRoot, installed.run);
    await checkInstalledCliWorkflows(repositoryRoot, temporaryRoot, installed.run);
    await checkInstalledCaseFiles(temporaryRoot, installed.run);
    await checkInstalledDecisionChecks(temporaryRoot, installed.run);
    await checkInstalledCliIncidents(repositoryRoot, temporaryRoot, packageVersion, installed.run);

    const installedChecks = Object.freeze([
      'installed-transitive-dependency-identities',
      'domain-control-deep-imports',
      'installed-read-only-mcp-exchange',
      ...installedHandlerChecks,
      ...await checkWindowsLaunchers(installRoot, commonEnvironment, packageVersion),
      ...installed.completed(),
    ]);
    if (installedChecks.length === 0 || installedChecks.length > MAX_CLI_PACKAGE_PROCESSING_ITEMS) {
      throw new TypeError('Installed CLI checks exceed the package processing bound.');
    }

    const digest = createHash('sha256').update(await readFile(tarball)).digest('hex');
    const dependencies = await installedDependencyEvidence(installRoot, packageName, digest);
    const sizes = measure ? measureDependencies(installRoot, dependencies) : undefined;
    return { installedChecks, runtimeDependencies, dependencies, sizes };
  });
}

// Native packers need not encode the same executable mode. Test both the
// native build and the producer's exact bytes, without rewriting either tar.
export async function checkCliArchiveHandoff(
  nativeArchive: string,
  nativeDigest: string,
  verify: (archive: string) => Promise<void>,
  environment: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  const { WHOISLEUTH_CLI_HANDOFF: role, RUNNER_TEMP: root, GITHUB_OUTPUT: output } = environment;
  if (!role) return;
  if (environment.GITHUB_ACTIONS !== 'true' || !output || !root || !path.isAbsolute(root)
    || (role !== 'produce' && role !== 'verify')) {
    throw new Error('Private CLI archive handoff requires a configured workflow job.');
  }
  const directory = path.join(root, 'cli-handoff');
  const filename = 'checked-cli.tgz';
  const digest = role === 'produce' ? nativeDigest : environment.WHOISLEUTH_CLI_SHA256;
  if (!digest || !/^[0-9a-f]{64}$/u.test(digest)) throw new Error('Missing or invalid checked CLI archive digest.');
  const bytes = await readBoundedRegularFileWithin(
    role === 'produce' ? path.dirname(nativeArchive) : root,
    role === 'produce' ? path.basename(nativeArchive) : `cli-handoff/${filename}`,
    { minimumBytes: 1, maximumBytes: MAX_CLI_PACKAGE_PACKED_BYTES, label: 'Checked CLI archive' },
  );
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw new Error('Checked CLI archive does not match its expected SHA-256.');
  }
  if (role === 'produce') {
    await mkdir(directory, { mode: 0o700 });
    await writeFile(path.join(directory, filename), bytes, { flag: 'wx', mode: 0o600 });
  } else if (nativeDigest !== digest) {
    const nativeBytes = await readBoundedRegularFileWithin(path.dirname(nativeArchive), path.basename(nativeArchive),
      { minimumBytes: 1, maximumBytes: MAX_CLI_PACKAGE_PACKED_BYTES, label: 'Native CLI archive' });
    if (createHash('sha256').update(nativeBytes).digest('hex') !== nativeDigest) {
      throw new Error('Native CLI archive changed after verification.');
    }
    process.stderr.write(`CLI archive differences: ${cliArchiveDifference(bytes, nativeBytes)}.\n`);
    // Install from a private snapshot, never reopen the downloaded path.
    const snapshot = path.join(path.dirname(nativeArchive), filename);
    await writeFile(snapshot, bytes, { flag: 'wx', mode: 0o600 });
    await verify(snapshot);
  }
  await appendFile(output, `cli_sha256=${digest}\n`);
  return digest;
}

/** Install the producer's exact bytes, not an archive rebuilt on the second host. */
export async function checkReviewedCliInstallation(
  repositoryRoot: string, directory: string, version: string, expectedDigest: string,
  install: (archive: string, input: CliInstalledInput) => Promise<{ installedChecks: readonly string[] }> = verifyInstalledCli,
): Promise<number> {
  if (!/^[a-f0-9]{64}$/u.test(expectedDigest)) throw new TypeError('Missing reviewed archive SHA-256.');
  const { candidate, archiveBytes } = await readReviewedCandidate(normalizeSemanticVersion(version),
    path.join(directory, 'cli-package-report.json'), path.join(directory, `whoisleuth-cli-${version}.tgz`));
  if (candidate.archiveSha256 !== expectedDigest) throw new TypeError('Archive differs from the release job digest.');
  const lockfile = await readBoundedJson(path.join(repositoryRoot, 'package-lock.json'));
  const manifest = buildCliPackageManifest(
    await readBoundedJson(path.join(repositoryRoot, 'package.json')),
    await readBoundedJson(path.join(repositoryRoot, 'packages/cli/package.template.json')),
    lockfile,
    { publicationEnabled: true },
  );
  if (manifest.version !== version || !isDeepStrictEqual(manifest.dependencies, candidate.runtimeDependencies)) {
    throw new TypeError('Reviewed archive does not match the selected source version and dependency pins.');
  }
  const temporary = await mkdtemp(path.join(tmpdir(), 'whoisleuth-reviewed-'));
  try {
    const snapshot = path.join(temporary, candidate.archiveFilename);
    await writeFile(snapshot, archiveBytes, { flag: 'wx', mode: 0o600 });
    const result = await install(snapshot, { repositoryRoot, manifest, publicationEnabled: true, reviewedLock: optionalPackageLock(manifest, lockfile) });
    // Two checks can share a name in an earlier report. Each recorded one needs a completed one of its own.
    const unmatched = [...result.installedChecks];
    for (const check of candidate.installedChecks) {
      const index = unmatched.indexOf(check);
      if (index < 0) throw new Error('Not all reviewed installed commands completed on the second platform.');
      unmatched.splice(index, 1);
    }
    return result.installedChecks.length;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function checkCliPackage(repositoryRoot: string, options: CliPackageOptions = {}): Promise<CliPackageReport> {
  const publicationEnabled = options.publicationEnabled === true;
  if (publicationEnabled && (!options.artifactDirectory || !options.expectedTag)) {
    throw new TypeError('Release-candidate assembly requires an artefact directory and expected semantic tag.');
  }
  if (!publicationEnabled && (options.artifactDirectory || options.expectedTag)) {
    throw new TypeError('Artefact output and tag validation are available only for release-candidate assembly.');
  }
  // Private contribution checks can assemble changed sources at the current
  // version. A publishable candidate cannot reuse an existing release identity.
  if (publicationEnabled) inspectReleaseVersionIdentity(repositoryRoot, options.expectedTag!);
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'whoisleuth-cli-package-'));
  const stagingRoot = path.join(temporaryRoot, 'staging');
  const sourceRoot = path.join(temporaryRoot, 'source');
  const artifactsRoot = path.join(temporaryRoot, 'artifacts');
  try {
    await Promise.all([
      mkdir(stagingRoot, { recursive: true }),
      mkdir(sourceRoot, { recursive: true }),
      mkdir(artifactsRoot, { recursive: true }),
    ]);
    const [runtimeGraph, packageGraph] = await Promise.all([
      dependencyGraph(repositoryRoot, CLI_RUNTIME_ENTRY_MODULES),
      dependencyGraph(repositoryRoot, CLI_PACKAGE_ENTRY_MODULES),
    ]);
    const executableSources = selectPackageSources(runtimeGraph, {
      maximumModules: MAX_CLI_PACKAGE_PROCESSING_ITEMS,
      requiredSources: CLI_RUNTIME_ENTRY_MODULES,
    });
    const runtimeSources = selectPackageSources(packageGraph, {
      maximumModules: MAX_CLI_PACKAGE_PROCESSING_ITEMS,
      requiredSources: CLI_PACKAGE_ENTRY_MODULES,
    });
    const runtimeGraphModuleCount = dependencyGraphModuleCount(runtimeGraph);
    const packageGraphModuleCount = dependencyGraphModuleCount(packageGraph);
    if (executableSources.some((source) => !runtimeSources.includes(source))) {
      throw new TypeError('CLI package roots do not preserve the complete executable dependency graph.');
    }
    // Live graph/compiler discovery is admission-only. Every byte it names is
    // captured before a second trusted closure pass runs from the private
    // materialized tree; an ephemeral extra root can therefore only cause a
    // rejection, never an emitted package module.
    const liveClosure = await discoverPackageCompilerClosure(repositoryRoot, temporaryRoot, runtimeSources, { acceptsSource: source => LOCAL_SOURCE_PATTERN.test(source), contextFiles: CLI_PACKAGE_COMPILER_CONTEXT_FILES });
    const compilerState: PackageSnapshotState = {
      totalBytes: 0,
      maximumBytes: MAX_PACKAGE_COMPILER_CONTEXT_BYTES,
      maximumFileBytes: MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES,
    };
    const [{ sourceSnapshot, supportSnapshot, manifestSnapshot, admission }, compilerSnapshot] = await Promise.all([
      captureCliSources(repositoryRoot, {
        modules: liveClosure.sources,
        support: CLI_PACKAGE_SUPPORT_FILES.map(([source]) => source),
        manifests: ['package.json', ...CLI_PACKAGE_COMPILER_CONTEXT_FILES, 'packages/cli/package.template.json', 'package-lock.json'],
      }),
      capturePackageSourceSnapshot(repositoryRoot, liveClosure.contextFiles, compilerState),
    ]);
    const rootManifest = parseBoundedJsonBytes(snapshotBytes(manifestSnapshot, 'package.json'), 'package.json');
    const templateManifest = parseBoundedJsonBytes(
      snapshotBytes(manifestSnapshot, 'packages/cli/package.template.json'),
      'package.template.json',
    );
    const lockfile = parseBoundedJsonBytes(snapshotBytes(manifestSnapshot, 'package-lock.json'), 'package-lock.json');
    const manifest = buildCliPackageManifest(rootManifest, templateManifest, lockfile, { publicationEnabled });
    await materializePackageSourceSnapshot(sourceRoot, sourceSnapshot);
    await materializePackageSourceSnapshot(sourceRoot, manifestSnapshot);
    await materializePackageSourceSnapshot(sourceRoot, compilerSnapshot);
    const materializedClosure = await discoverPackageCompilerClosure(
      sourceRoot,
      temporaryRoot,
      CLI_PACKAGE_ENTRY_MODULES,
      { acceptsSource: source => LOCAL_SOURCE_PATTERN.test(source), contextFiles: CLI_PACKAGE_COMPILER_CONTEXT_FILES },
    );
    for (const source of materializedClosure.sources) {
      if (!sourceSnapshot.has(source)) {
        throw new TypeError(`Materialised CLI compiler closure requires uncaptured source ${source}.`);
      }
    }
    for (const contextFile of materializedClosure.contextFiles) {
      if (!compilerSnapshot.has(contextFile)) {
        throw new TypeError(`Materialised CLI compiler closure requires uncaptured context ${contextFile}.`);
      }
    }
    const sources = selectMaterializedPackageSources(runtimeSources, materializedClosure.sources);
    await compilePackageSources(
      repositoryRoot,
      temporaryRoot,
      stagingRoot,
      sourceRoot,
      CLI_PACKAGE_ENTRY_MODULES,
      // Only first-party modules are compiled. Licences, attribution and
      // third-party notices are separate, required package entries.
      { compilerRoot: sourceRoot, dependencyRoot: sourceRoot, removeComments: true },
    );
    await retainInfrastructureData(stagingRoot, sourceSnapshot);
    await chmod(path.join(stagingRoot, 'bin', 'whoisleuth.mjs'), 0o755);
    await Promise.all([
      assertPackageSourceSnapshot(repositoryRoot, sourceSnapshot),
      assertPackageSourceSnapshot(
        repositoryRoot,
        compilerSnapshot,
        MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES,
      ),
    ]);
    for (const [source, destination] of CLI_PACKAGE_SUPPORT_FILES) {
      await copyPackageFile(stagingRoot, destination, snapshotBytes(supportSnapshot, source));
    }
    const noticeOptions = {
      directDependencyNames: CLI_RUNTIME_DEPENDENCIES,
      scopeLabel: 'CLI',
      lockfileValue: lockfile,
    } as const;
    const cliNotices = await buildThirdPartyNotices(repositoryRoot, noticeOptions);
    await Promise.all([
      assertPackageSourceSnapshot(repositoryRoot, sourceSnapshot),
      assertPackageSourceSnapshot(repositoryRoot, supportSnapshot),
      assertPackageSourceSnapshot(repositoryRoot, manifestSnapshot),
      assertPackageSourceSnapshot(
        repositoryRoot,
        compilerSnapshot,
        MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES,
      ),
    ]);
    if (await buildThirdPartyNotices(repositoryRoot, noticeOptions) !== cliNotices) {
      throw new TypeError('CLI third-party notice inputs changed during package assembly.');
    }
    const cliNoticeBytes = Buffer.byteLength(cliNotices, 'utf8');
    // Notices are generated output, not captured compiler inputs. Preserve
    // the input budget, the notice file bound and the shipped archive bounds.
    if (cliNoticeBytes > MAX_PACKAGE_FILE_BYTES) {
      throw new TypeError(`Generated CLI third-party notices exceed the ${MAX_PACKAGE_FILE_BYTES}-byte file limit.`);
    }
    await writeFile(path.join(stagingRoot, 'third-party-notices.txt'), cliNotices, { encoding: 'utf8', mode: 0o644 });
    await writeFile(path.join(stagingRoot, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o644 });

    const expectedEntries = await emittedPackageFiles(stagingRoot);
    const npmCache = path.join(temporaryRoot, 'npm-cache');
    const commonEnvironment = packageProcessEnvironment({
      npm_config_audit: 'false',
      npm_config_cache: npmCache,
      npm_config_fund: 'false',
      npm_config_ignore_scripts: 'true',
    });
    const { stdout: packOutput } = await execFile(...npmInvocation(['pack', '--json', '--pack-destination', artifactsRoot]), {
      cwd: stagingRoot,
      encoding: 'utf8',
      timeout: PACKAGE_PROCESS_TIMEOUT_MS,
      killSignal: 'SIGTERM',
      maxBuffer: 4 * 1024 * 1024,
      env: commonEnvironment,
    });
    const packResult = parsePackResult(JSON.parse(packOutput));
    const entries = validateCompiledPackageFiles(packResult, expectedEntries, { exact: true });
    const packedBytes = positiveInteger(packResult.size, 'Packed CLI bytes', MAX_CLI_PACKAGE_PACKED_BYTES);
    const unpackedBytes = positiveInteger(packResult.unpackedSize, 'Unpacked CLI bytes', MAX_CLI_PACKAGE_UNPACKED_BYTES);
    const filename = safeRelativePath(packResult.filename, 'Packed CLI filename');
    const tarball = path.join(artifactsRoot, filename);
    await Promise.all([
      assertPackageSourceSnapshot(repositoryRoot, sourceSnapshot),
      assertPackageSourceSnapshot(repositoryRoot, supportSnapshot),
      assertPackageSourceSnapshot(repositoryRoot, manifestSnapshot),
      assertPackageSourceSnapshot(
        repositoryRoot,
        compilerSnapshot,
        MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES,
      ),
    ]);
    if (await buildThirdPartyNotices(repositoryRoot, noticeOptions) !== cliNotices) {
      throw new TypeError('CLI third-party notice inputs changed during package assembly.');
    }

    const packageName = boundedString(manifest.name, 'Generated package name', 128);
    const packageVersion = boundedString(manifest.version, 'Generated package version', 128);
    if (publicationEnabled && options.expectedTag !== `v${packageVersion}`) throw new TypeError(`Release-candidate tag must equal v${packageVersion}.`);
    const checkArchive = (archive: string) => verifyPackageRuntimes(
      fileURLToPath(import.meta.url), archive, MAX_CLI_PACKAGE_PACKED_BYTES,
      { repositoryRoot, manifest, publicationEnabled, reviewedLock: optionalPackageLock(manifest, lockfile) },
      (file, input) => verifyInstalledCli(file, input, !!options.observeFootprint),
    );
    const { installedChecks, runtimeDependencies, dependencies, sizes } = await checkArchive(tarball);

    let archiveFilename: string | null = null;
    let archiveSha256: string | null = null;
    const candidateDigest = createHash('sha256').update(await readFile(tarball)).digest('hex');
    if (publicationEnabled) {
      // Recheck after assembly and installed tests, before emitting artefacts;
      // source snapshots above and immutable tag identity protect separate seams.
      inspectReleaseVersionIdentity(repositoryRoot, `v${packageVersion}`);
      const artifactDirectory = path.resolve(options.artifactDirectory as string);
      await mkdir(artifactDirectory, { recursive: true });
      archiveFilename = `whoisleuth-cli-${packageVersion}.tgz`;
      const archivePath = path.join(artifactDirectory, archiveFilename);
      await copyFile(tarball, archivePath, fsConstants.COPYFILE_EXCL);
      archiveSha256 = candidateDigest;
      await writeFile(path.join(artifactDirectory, `${archiveFilename}.sha256`), `${archiveSha256}  ${archiveFilename}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o644 });
    }
    if (!publicationEnabled) {
      const shared = await checkCliArchiveHandoff(tarball, candidateDigest, async (snapshot) => {
        const checked = await checkArchive(snapshot);
        if (!isDeepStrictEqual(checked.installedChecks, installedChecks)) {
          throw new Error('Shared and native CLI archives did not complete the same installed checks.');
        }
      }, process.env);
      if (shared) process.stderr.write(`Shared CLI archive: ${installedChecks.length} checks passed; SHA-256 ${shared}.\n`);
    }
    const inventory = Object.freeze({
      runtimeGraphModuleCount,
      packageGraphModuleCount,
      compilerSourceCount: sources.length,
      packedEntryCount: entries.length,
      archiveSha256: candidateDigest,
      sourceAdmission: admission,
      sourceBreakdown: sourceBreakdown(sourceSnapshot, supportSnapshot, manifestSnapshot),
    });
    options.observeInventory?.(inventory);
    if (options.observeFootprint) {
      const { os, cpu, libc } = dependencies.installationPlatform;
      const files = (packResult.files as JsonRecord[]).map((file, index) => [entries[index], file.size]);
      const footprint = readCliFootprint({
        format: 1, version: packageVersion, platform: [os, cpu, libc].filter(Boolean).join('-'),
        sourceBytes: admission.total.bytes, sources: { modules: admission.modules.bytes, documents: admission.documents.bytes }, packedBytes,
        files: Object.fromEntries(files), dependencies: sizes,
      });
      if (Object.values(footprint.files).reduce((a, b) => a + b, 0) !== unpackedBytes) {
        throw new TypeError('Package footprint does not match the unpacked byte count.');
      }
      options.observeFootprint(footprint);
    }
    const report = Object.freeze({
      schema: CLI_PACKAGE_REPORT_SCHEMA,
      version: CLI_PACKAGE_REPORT_VERSION,
      packageName,
      packageVersion,
      sourceModuleCount: inventory.compilerSourceCount,
      packedEntryCount: inventory.packedEntryCount,
      packedBytes,
      unpackedBytes,
      runtimeDependencies,
      installedChecks,
      publicationEnabled,
      archiveFilename,
      archiveSha256,
    });
    if (publicationEnabled) {
      validateCandidateReport(report, packageVersion);
      const artifactDirectory = path.resolve(options.artifactDirectory as string);
      await writeFile(path.join(artifactDirectory, 'cli-package-report.json'), `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o644 });
      await writeFile(path.join(artifactDirectory, 'installed-dependencies.json'), `${JSON.stringify(dependencies, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o644 });
    }
    return report;
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

export function formatCliPackageReport(
  report: CliPackageReport,
  inventory?: CliPackageInventory,
  baseline?: CliPackageReport,
): string {
  const delta = (now: number, then: number) => `${now > then ? '+' : ''}${now - then}`;
  return [
    'WHOISleuth scoped CLI package check',
    `Package: ${report.packageName}@${report.packageVersion}`,
    ...(inventory
      ? [
          `Runtime dependency graph: ${inventory.runtimeGraphModuleCount} modules`,
          `Package dependency graph: ${inventory.packageGraphModuleCount} modules`,
          ...(!report.publicationEnabled ? [`Checked archive SHA-256: ${inventory.archiveSha256}`] : []),
        ]
      : []),
    `Compiler source closure: ${report.sourceModuleCount} sources`,
    `Packed entries: ${report.packedEntryCount}`,
    `Archive bytes: ${report.packedBytes} packed / ${report.unpackedBytes} unpacked`,
    `Archive headroom: ${MAX_CLI_PACKAGE_PACKED_BYTES - report.packedBytes} of ${MAX_CLI_PACKAGE_PACKED_BYTES} packed / ${MAX_CLI_PACKAGE_UNPACKED_BYTES - report.unpackedBytes} of ${MAX_CLI_PACKAGE_UNPACKED_BYTES} unpacked bytes remaining`,
    ...(baseline ? [
      `Against supplied candidate report ${baseline.packageVersion}: ${delta(report.packedBytes, baseline.packedBytes)} packed bytes, ${delta(report.unpackedBytes, baseline.unpackedBytes)} unpacked bytes, ${delta(report.packedEntryCount, baseline.packedEntryCount)} entries`,
    ] : []),
    ...(inventory ? [
      ...([['modules', 'Module'], ['documents', 'Document and manifest'], ['total', 'Total']] as const).map(([kind, label]) => {
        const { bytes, limit } = inventory.sourceAdmission[kind];
        return `${label} source bytes: ${bytes} used / ${limit} limit / ${limit - bytes} remaining`;
      }),
      `Inputs: ${inventory.sourceBreakdown.modules} module bytes, ${inventory.sourceBreakdown.support} support bytes, ${inventory.sourceBreakdown.metadata} metadata bytes`,
      `Largest inputs (bytes): ${inventory.sourceBreakdown.largest.join(', ')}`,
    ] : []),
    `Runtime dependencies: ${Object.entries(report.runtimeDependencies).map(([name, version]) => `${name}@${version}`).join(', ')}`,
    `Installed checks: ${report.installedChecks.join(', ')}`,
    ...(report.publicationEnabled
      ? [
          'Publication candidate: enabled',
          `Archive: ${report.archiveFilename}`,
          `SHA-256: ${report.archiveSha256}`,
          'Registry action: not performed',
        ]
      : ['Publication: disabled']),
  ].join('\n');
}

export function parseArguments(args: readonly string[]): ParsedArguments {
  const usage = 'Usage: node tools/cli-package.mts [--json] | --compare-report <file> | --footprint | --compare-footprint <file> | --release-candidate <directory> --tag <vX.Y.Z> [--json]';
  if (args.length === 0) return { json: false, publicationEnabled: false };
  if (args.length === 1 && args[0] === '--json') return { json: true, publicationEnabled: false };
  if (args.length === 1 && args[0] === '--footprint') return { json: false, publicationEnabled: false, footprint: true };
  if (args.length === 2 && args[1] && args[1].length <= 1_024 && !args[1].startsWith('-')) {
    if (args[0] === '--compare-report') return { json: false, publicationEnabled: false, compareReport: args[1] };
    if (args[0] === '--compare-footprint') return { json: false, publicationEnabled: false, compareFootprint: args[1] };
  }

  let json = false;
  let artifactDirectory: string | undefined;
  let expectedTag: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--json' && !json) {
      json = true;
      continue;
    }
    if (argument === '--release-candidate' && artifactDirectory === undefined) {
      artifactDirectory = args[index + 1];
      index += 1;
      continue;
    }
    if (argument === '--tag' && expectedTag === undefined) {
      expectedTag = args[index + 1];
      index += 1;
      continue;
    }
    throw new TypeError(usage);
  }
  if (!artifactDirectory || artifactDirectory.length > 1_024 || !expectedTag || expectedTag.length > 129) {
    throw new TypeError(usage);
  }
  return { json, publicationEnabled: true, artifactDirectory, expectedTag };
}

export async function main(args = process.argv.slice(2), options: MainOptions = {}): Promise<number> {
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  try {
    if (args.length === 2 && args[0] === '--installed-check') {
      const { archive, input } = await readPackageRuntimeRequest<CliInstalledInput>(args[1]!, MAX_CLI_PACKAGE_PACKED_BYTES);
      stdout.write(JSON.stringify(await verifyInstalledCli(archive, input)) + '\n');
      return 0;
    }
    const repositoryRoot = path.resolve(options.repositoryRoot || process.cwd());
    if (args.length === 4 && args[0] === '--verify-reviewed') {
      const checks = await checkReviewedCliInstallation(repositoryRoot, args[1]!, args[2]!, args[3]!);
      stdout.write(`Reviewed archive: ${checks} installed checks passed; SHA-256 ${args[3]}.\n`);
      return 0;
    }
    const parsed = parseArguments(args);
    const prior = parsed.compareReport
      ? record(await readBoundedJson(parsed.compareReport, 64 * 1024), 'Earlier candidate report')
      : undefined;
    const baseline = prior ? validateCandidateReport(prior, prior.packageVersion) : undefined;
    const previous = parsed.compareFootprint
      ? readCliFootprint(await readBoundedJson(parsed.compareFootprint, MAX_FOOTPRINT_BYTES))
      : undefined;
    let footprint: CliFootprint | undefined;
    let inventory: CliPackageInventory | undefined;
    const report = await checkCliPackage(repositoryRoot, {
      publicationEnabled: parsed.publicationEnabled,
      ...(parsed.artifactDirectory ? { artifactDirectory: parsed.artifactDirectory } : {}),
      ...(parsed.expectedTag ? { expectedTag: parsed.expectedTag } : {}),
      observeInventory: (measured) => { inventory = measured; },
      ...(parsed.footprint || previous ? { observeFootprint: (value: CliFootprint) => { footprint = value; } } : {}),
    });
    if (parsed.footprint || previous) {
      if (!footprint) throw new TypeError('Missing package footprint.');
      const text = previous ? compareCliFootprints(previous, footprint) : JSON.stringify(footprint);
      if (Buffer.byteLength(text) + 1 > MAX_FOOTPRINT_BYTES) throw new TypeError('Package footprint is too large.');
      stdout.write(text + '\n');
    } else {
      stdout.write(`${parsed.json ? JSON.stringify(report, null, 2) : formatCliPackageReport(report, inventory, baseline)}\n`);
    }
    return 0;
  } catch (error) {
    stderr.write(`${error instanceof Error ? error.message : 'CLI package check failed.'}\n`);
    return 2;
  }
}

const invokedAsScript = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (invokedAsScript) process.exitCode = await main();
