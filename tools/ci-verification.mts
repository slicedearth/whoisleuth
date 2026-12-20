#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FRONTEND_BROWSER_ARTIFACT_PATHS } from './frontend-build-integrity.mts';
import { npmInvocation } from './maintainer-tool-helpers.mts';
import { codeqlRamMegabytes } from './local-codeql.mts';
import { resolveUnitTestExecutables, unitTestExecutableEnvironment } from './toolchain-compatibility.mts';
import { renderCiStageSummary, writeCiSummary } from './ci-summary.mts';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FULL_SHA = /^[a-f0-9]{40}$/u;
export const CI_FRONTEND_BUILD_ARTIFACT_NAME = 'frontend-build-${{ github.sha }}-${{ github.run_attempt }}';

export const CI_QUALITY_SCRIPTS = Object.freeze([
  'workflow:check',
  'toolchain:check',
  'dependencies:review',
  'verification:timing:check',
  'verification:ownership:check',
  'verification:journeys:check',
  'capabilities:check',
  'privacy:check',
  'schema:inventory',
  'test:mutation',
  'licenses:check',
  'providers:policy-check',
  'technology:coverage-check',
  'architecture:check',
  'typecheck',
  'check',
] as const);

export const CI_PREFLIGHT_SCRIPTS = Object.freeze([
  'version:check',
] as const);

export const CI_UNIT_SCRIPTS = Object.freeze([
  'verification:redis:check',
  'test:coverage',
  'test:integration',
] as const);

export const CI_BROWSER_BUILD_SCRIPTS = Object.freeze([
  'build',
  'frontend:loading-report',
  'security:retire',
  'frontend:build:integrity',
] as const);

export const CI_HOSTED_ONLY_BROWSER_SCRIPTS = Object.freeze([
  'frontend:build:integrity',
  'test:e2e:install',
  'test:e2e:shard',
  'frontend:authenticated-loading-report',
  'test:e2e:summary',
  'verification:artifacts',
] as const);

export const CI_BROWSER_HEALTH_SCRIPTS = Object.freeze([
  'test:e2e:aggregate', // Machine inventory consumed by timing evidence.
  'test:e2e:aggregate', // Human summary, selected with --summary.
  'verification:timing:update-candidate',
] as const);

export const CI_CRITICAL_BROWSER_SCRIPTS = Object.freeze([
  'frontend:build:integrity',
  'test:e2e:critical:install',
  'test:e2e:critical',
  'verification:artifacts',
] as const);

export const CI_CLI_RUNTIME_NODE_MAJOR = 26;
export const CI_CLI_RUNTIME_SCRIPTS = Object.freeze([
  'frontend:build:integrity',
  'cli:package:check',
  'capture:package:check',
  'local:package:check',
] as const);
export const CI_NATIVE_SCRIPTS = Object.freeze([
  'test:native',
  'test:mutation',
  ...CI_CLI_RUNTIME_SCRIPTS,
] as const);
export const CI_COMMAND_GROUPS = Object.freeze([
  'preflight',
  'quality',
  'unit',
  'browser-build',
  'cli-runtime',
  'native',
] as const);
export type CiCommandGroup = typeof CI_COMMAND_GROUPS[number];

export type HostedCiScriptPlan = Readonly<{
  quality: readonly string[];
  unit: readonly string[];
  browserBuild: readonly string[];
  browser: readonly string[];
  browserHealth: readonly string[];
  criticalBrowser: readonly string[];
  cliRuntime: readonly string[];
  windows: readonly string[];
}>;

export function assertLocalCiRuntime(
  actual = process.versions.node,
  expected = readFileSync(path.join(REPOSITORY_ROOT, '.nvmrc'), 'utf8').trim(),
): void {
  if (!/^\d+\.\d+\.\d+$/u.test(expected) || actual !== expected) {
    throw new Error(`Local CI requires Node.js ${expected || 'from .nvmrc'}; running ${actual}.`);
  }
}

export function playwrightBrowserCacheDirectory(
  environment: NodeJS.ProcessEnv = process.env,
  platform = process.platform,
  home = homedir(),
  cwd = REPOSITORY_ROOT,
): string {
  const configured = environment.PLAYWRIGHT_BROWSERS_PATH;
  if (configured === '0') return path.join(cwd, 'node_modules', 'playwright-core', '.local-browsers');
  if (configured) return path.resolve(environment.INIT_CWD || cwd, configured);
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright');
  if (platform === 'linux') return path.join(environment.XDG_CACHE_HOME || path.join(home, '.cache'), 'ms-playwright');
  if (platform === 'win32') {
    return path.join(environment.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ms-playwright');
  }
  throw new Error(`Local CI does not support Playwright cache discovery on ${platform}.`);
}

export function assertPlaywrightBrowserCacheWritable(cacheDirectory = playwrightBrowserCacheDirectory()): void {
  let probeDirectory = '';
  try {
    mkdirSync(cacheDirectory, { recursive: true });
    probeDirectory = mkdtempSync(path.join(cacheDirectory, '.whoisleuth-write-check-'));
    rmSync(probeDirectory, { recursive: true });
  } catch (cause) {
    if (probeDirectory) {
      try {
        rmSync(probeDirectory, { recursive: true, force: true });
      } catch {
        // Preserve the original writability failure.
      }
    }
    const detail = cause instanceof Error ? ` ${cause.message}` : '';
    throw new Error(
      `Local CI requires write access to the Playwright browser cache at ${cacheDirectory}.${detail}`,
    );
  }
}

function gitOutput(args: readonly string[], repositoryRoot = REPOSITORY_ROOT): string {
  const child = spawnSync('git', args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (child.error) throw child.error;
  if (child.status !== 0) {
    throw new Error(`Git preflight failed: ${child.stderr.trim() || `exit ${child.status ?? 2}`}.`);
  }
  return child.stdout.trim();
}

export function localCiRevisionRange(explicitBase?: string, repositoryRoot = REPOSITORY_ROOT): string {
  if (explicitBase !== undefined && !FULL_SHA.test(explicitBase)) {
    throw new TypeError('The explicit CI base must be a full lowercase commit SHA.');
  }
  const head = gitOutput(['rev-parse', '--verify', 'HEAD'], repositoryRoot);
  const base = explicitBase === undefined
    ? gitOutput(['merge-base', 'HEAD', 'refs/remotes/origin/main'], repositoryRoot)
    : gitOutput(['rev-parse', '--verify', '--end-of-options', `${explicitBase}^{commit}`], repositoryRoot);
  if (!FULL_SHA.test(base) || !FULL_SHA.test(head)) throw new TypeError('Local CI requires full Git revision identities.');
  if (explicitBase !== undefined && (base !== explicitBase || base === head
    || gitOutput(['merge-base', head, base], repositoryRoot) !== base)) {
    throw new TypeError('The explicit CI base must identify a commit strictly before HEAD in its ancestry.');
  }
  return `${base}..${head}`;
}

function run(command: string, args: readonly string[], environment: NodeJS.ProcessEnv = process.env): void {
  process.stdout.write(`\n> ${command} ${args.join(' ')}\n`);
  const child = spawnSync(command, args, {
    cwd: REPOSITORY_ROOT,
    env: { ...environment, CI: '1' },
    stdio: 'inherit',
  });
  if (child.error) throw child.error;
  if (child.signal) throw new Error(`Verification command stopped on ${child.signal}.`);
  if (child.status !== 0) throw new Error(`Verification command failed with exit code ${child.status ?? 2}.`);
}

function npmRun(
  script: string,
  extra: readonly string[] = [],
  environment: NodeJS.ProcessEnv = process.env,
): void {
  const [command, args] = npmInvocation(['run', script, ...extra]);
  if (process.platform === 'win32' && script === 'test:native') {
    // Only the native fixture process needs the per-user creation default.
    run('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File',
      path.join(REPOSITORY_ROOT, 'test', 'windows-fixture-owner.ps1'), command, ...args], environment);
    return;
  }
  run(command, args, environment);
}

export function ciCommandGroupScripts(group: CiCommandGroup): readonly string[] {
  if (group === 'preflight') return CI_PREFLIGHT_SCRIPTS;
  if (group === 'quality') return CI_QUALITY_SCRIPTS;
  if (group === 'unit') return CI_UNIT_SCRIPTS;
  if (group === 'browser-build') return CI_BROWSER_BUILD_SCRIPTS;
  if (group === 'native') return CI_NATIVE_SCRIPTS;
  return CI_CLI_RUNTIME_SCRIPTS;
}

export function runCiCommandGroup(
  group: CiCommandGroup,
  execute: (script: string, args: readonly string[]) => void = (script, args) => npmRun(script, args),
  report?: (markdown: string) => void,
): void {
  const stages = ciCommandGroupScripts(group).map(script => ({ name: `npm run ${script}`, outcome: 'skipped', action: '' }));
  try {
    for (const [index, script] of ciCommandGroupScripts(group).entries()) {
      const stage = stages[index]!;
      try {
        execute(script, []);
        stage.outcome = 'success';
      } catch (error) {
        stage.outcome = 'failure';
        // Only the bounded diagnosis from the launcher, not arbitrary command output.
        const message = error instanceof Error ? error.message : '';
        stage.action = /^Verification command (?:failed with exit code \d+|stopped on SIG[A-Z0-9]+)\.$/u.test(message)
          ? `${message} See this command's diagnostic or evidence below.`
          : 'The command could not complete. See the named command diagnostic.';
        throw error;
      }
    }
  } finally {
    report?.(renderCiStageSummary(`Verification: ${group}`, stages));
  }
}

function nodeVersion(executable: string): string | null {
  const child = spawnSync(executable, ['--version'], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (child.error || child.status !== 0) return null;
  const match = /^v(\d+)\.\d+\.\d+$/u.exec(child.stdout.trim());
  return match ? match[1] as string : null;
}

export function selectNodeRuntimeExecutable(
  expectedMajor: number,
  candidates: readonly string[],
  readMajor: (candidate: string) => string | null = nodeVersion,
): string {
  if (!Number.isSafeInteger(expectedMajor) || expectedMajor < 1) {
    throw new TypeError('CLI compatibility runtime major must be a positive integer.');
  }
  const unique = [...new Set(candidates.filter(Boolean).map((candidate) => path.resolve(candidate)))];
  const selected = unique.find((candidate) => readMajor(candidate) === String(expectedMajor));
  if (!selected) {
    throw new Error(
      `Local CI requires a Node.js ${expectedMajor} executable for the hosted CLI compatibility lane. `
      + `Install that runtime or set WHOISLEUTH_CLI_RUNTIME_NODE to its absolute path.`,
    );
  }
  return selected;
}

function cliRuntimeExecutable(): string {
  const executableName = process.platform === 'win32' ? 'node.exe' : 'node';
  const pathCandidates = (process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
    .map((directory) => path.join(directory, executableName));
  return selectNodeRuntimeExecutable(CI_CLI_RUNTIME_NODE_MAJOR, [
    process.env.WHOISLEUTH_CLI_RUNTIME_NODE || '',
    process.execPath,
    ...pathCandidates,
  ]);
}

function runCliRuntimeCheck(executable: string): void {
  run(process.execPath, [path.join(REPOSITORY_ROOT, 'tools', 'ci-verification.mts'), '--group=cli-runtime'], {
    ...process.env,
    WHOISLEUTH_CLI_RUNTIME_NODE: executable,
  });
}

export function criticalBrowserInstallArguments(systemDependencies = process.env.WHOISLEUTH_BROWSER_SYSTEM_DEPS): readonly string[] {
  if (systemDependencies !== undefined && systemDependencies !== '' && systemDependencies !== 'preinstalled') {
    throw new TypeError('Browser system dependencies must use the default installer or the prepared container image.');
  }
  return Object.freeze(['install', ...(systemDependencies === 'preinstalled' ? [] : ['--with-deps']), 'chromium', 'firefox', 'webkit']);
}

type WorkflowStep = {
  id?: string;
  uses?: string;
  run?: string;
  shell?: string;
  if?: string | boolean;
  'continue-on-error'?: boolean | string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
};
type WorkflowJob = {
  outputs?: Record<string, string>;
  'runs-on'?: string;
  steps: WorkflowStep[];
  needs?: string | string[];
  if?: string | boolean;
  'continue-on-error'?: boolean | string;
  permissions?: unknown;
  env?: Record<string, unknown>;
};
type Workflow = { jobs: Record<string, WorkflowJob>; permissions?: unknown };

function parseWorkflow(source: string): Workflow {
  if (Buffer.byteLength(source, 'utf8') > 512 * 1024) throw new TypeError('Hosted CI workflow exceeds the parsing bound.');
  // Pre-install release checks and --list remain dependency-free.
  const { parseDocument } = createRequire(import.meta.url)('yaml') as typeof import('yaml');
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length) throw new TypeError('Hosted CI workflow is not valid YAML.');
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (!value || typeof value !== 'object' || !('jobs' in value)
    || !value.jobs || typeof value.jobs !== 'object' || Array.isArray(value.jobs)) {
    throw new TypeError('Hosted CI workflow must declare jobs.');
  }
  return value as Workflow;
}

function workflowJob(workflow: Workflow, name: string): WorkflowJob {
  const job = workflow.jobs[name];
  if (!job || !Array.isArray(job.steps)) throw new TypeError(`Hosted CI workflow is missing the ${name} job.`);
  return job;
}

function condition(value: unknown): string {
  return String(value ?? '').replace(/^\s*\$\{\{\s*|\s*\}\}\s*$/gu, '').trim();
}

function dependencies(job: WorkflowJob): readonly string[] {
  return typeof job.needs === 'string' ? [job.needs] : job.needs ?? [];
}

function stepScripts(step: WorkflowStep): readonly string[] {
  if (typeof step.run !== 'string') return [];
  const command = step.run.replace(/\\\r?\n/gu, ' ').trim();
  const match = /^npm run (?:--silent\s+)?([a-z0-9:.-]+)(?:\s|$)/u.exec(command);
  if (!match) return [];
  // Required gates are direct commands, not shell programmes whose control flow
  // this policy would have to interpret. Redirection of reports remains allowed.
  if (/[\n;&|]/u.test(command)) throw new Error('Required CI commands must run directly without swallowed failures or shell control flow.');
  const script = match[1] as string;
  if (script !== 'verification:ci') return [script];
  const group = /^npm run verification:ci -- --group[= ]([a-z-]+)$/u.exec(command)?.[1];
  if (!CI_COMMAND_GROUPS.includes(group as CiCommandGroup)) throw new Error('Hosted CI uses an unknown verification group.');
  return ciCommandGroupScripts(group as CiCommandGroup);
}

function npmScripts(job: WorkflowJob): readonly string[] {
  return Object.freeze(job.steps.flatMap(stepScripts));
}

function scriptPlan(workflow: Workflow): HostedCiScriptPlan {
  return Object.freeze({
    quality: npmScripts(workflowJob(workflow, 'quality')),
    unit: npmScripts(workflowJob(workflow, 'unit')),
    browserBuild: npmScripts(workflowJob(workflow, 'browser-build')),
    browser: npmScripts(workflowJob(workflow, 'browser')),
    browserHealth: npmScripts(workflowJob(workflow, 'browser-health')),
    criticalBrowser: npmScripts(workflowJob(workflow, 'critical-browser')),
    cliRuntime: npmScripts(workflowJob(workflow, 'cli-runtime')),
    windows: npmScripts(workflowJob(workflow, 'windows')),
  });
}

export function readHostedCiScriptPlan(workflow: string): HostedCiScriptPlan {
  return scriptPlan(parseWorkflow(workflow));
}

function verifiedDownload(producer: WorkflowJob, upload: WorkflowStep, consumer: WorkflowJob,
  job: string, output: string, destination: string): WorkflowStep {
  const id = `\${{ needs.${job}.outputs.${output} || 'rerun-${job}' }}`;
  const download = consumer.steps.find(step => step.uses?.startsWith('actions/download-artifact@')
    && step.with?.['artifact-ids'] === id);
  if (!upload.id || producer.outputs?.[output] !== `\${{ steps.${upload.id}.outputs.artifact-id }}`
    || !download || condition(download.if) || download.with?.path !== destination
    || Object.keys(download.with).some(key => !['artifact-ids', 'path'].includes(key))
    || !dependencies(consumer).includes(job)) {
    throw new Error(`Hosted job must download the exact verified ${job} artefact by producer ID.`);
  }
  return download;
}

function assertFrontendBuildArtifactFlow(workflow: Workflow): void {
  const build = workflowJob(workflow, 'browser-build');
  const upload = build.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@')
    && step.with?.name === CI_FRONTEND_BUILD_ARTIFACT_NAME);
  const paths = String(upload?.with?.path ?? '').trim().split(/\r?\n/u).map((value) => value.trim()).sort();
  if (!upload || condition(upload.if) || upload.with?.['if-no-files-found'] !== 'error'
    || JSON.stringify(paths) !== JSON.stringify([...FRONTEND_BROWSER_ARTIFACT_PATHS].sort())) {
    throw new Error('Hosted browser-build artefact publication must contain the served build and its identity only.');
  }
  const buildVerification = build.steps.findIndex((step) => stepScripts(step).includes('frontend:build:integrity'));
  if (buildVerification < 0 || buildVerification >= build.steps.indexOf(upload)) {
    throw new Error('The frontend build must be verified before publication.');
  }
  for (const name of ['browser', 'cli-runtime', 'critical-browser', 'windows']) {
    const consumer = workflowJob(workflow, name);
    const download = verifiedDownload(build, upload, consumer, 'browser-build', 'build-id', 'frontend');
    const execution = consumer.steps.flatMap((step, index) => stepScripts(step).map(script => ({ script, index })));
    const integrity = execution.findIndex(({ script }) => script === 'frontend:build:integrity');
    const users = execution.flatMap(({ script }, index) =>
      ['test:e2e:shard', 'test:e2e:critical', 'frontend:authenticated-loading-report', 'local:package:check'].includes(script) ? [index] : []);
    if (integrity < 0 || execution[integrity]!.index <= consumer.steps.indexOf(download)
      || users.some(index => index <= integrity) || npmScripts(consumer).includes('build')) {
      throw new Error('Browser and local package checks must consume the downloaded, verified build without rebuilding it.');
    }
  }
  const cli = workflowJob(workflow, 'cli-runtime');
  const archive = cli.steps.find(step => step.uses?.startsWith('actions/upload-artifact@')
    && step.with?.path === '${{ runner.temp }}/cli-handoff/checked-cli.tgz');
  if (!archive || condition(archive.if) || archive.with?.['if-no-files-found'] !== 'error') {
    throw new Error('CLI package handoff requires the checked archive only.');
  }
  verifiedDownload(cli, archive, workflowJob(workflow, 'windows'), 'cli-runtime', 'archive-id', '${{ runner.temp }}/cli-handoff');
}

function assertReadOnlyPermissions(value: unknown): void {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.values(value).some((permission) => permission !== 'read' && permission !== 'none')) {
    throw new Error('CI permissions must remain explicitly read-only.');
  }
}

function assertBrowserInvocationBindings(workflow: Workflow): void {
  const browser = workflowJob(workflow, 'browser');
  const shard = browser.steps.find(step => stepScripts(step).includes('test:e2e:shard'));
  const command = shard?.run ?? '';
  if ((command.match(/(?:^|\s)--run(?:=|\s)/gu) ?? []).length !== 1
    || !/--run(?:=|\s+)["']?\$\{\{\s*matrix\.shard\s*\}\}["']?(?:\s|$)/u.test(command)
    || condition(browser.env?.WHOISLEUTH_PLAYWRIGHT_RUN_KIND) !== 'matrix.kind') {
    throw new Error('Functional browser execution must select its matrix shard and run kind.');
  }
  const summary = browser.steps.find(step => stepScripts(step).includes('test:e2e:summary'));
  if (condition(summary?.env?.WHOISLEUTH_PLAYWRIGHT_SHARD) !== 'matrix.shard'
    || condition(summary?.env?.WHOISLEUTH_PLAYWRIGHT_RUN_LABEL) !== 'matrix.label') {
    throw new Error('Browser result summaries must identify their executed matrix shard and label.');
  }
  const reports = workflowJob(workflow, 'browser-health').steps
    .filter(step => stepScripts(step).includes('test:e2e:aggregate'));
  const human = reports.filter(step => /(?:^|\s)--summary(?:\s|$)/u.test(step.run ?? ''));
  if (reports.length !== 2 || human.length !== 1) {
    throw new Error('Browser health requires one machine inventory and one human summary.');
  }
}

export function expectedHostedCiScriptPlan(): HostedCiScriptPlan {
  return Object.freeze({
    quality: Object.freeze(['security:staged', ...CI_PREFLIGHT_SCRIPTS, ...CI_QUALITY_SCRIPTS]),
    unit: Object.freeze([...CI_UNIT_SCRIPTS, 'verification:artifacts']),
    browserBuild: CI_BROWSER_BUILD_SCRIPTS,
    browser: CI_HOSTED_ONLY_BROWSER_SCRIPTS,
    browserHealth: CI_BROWSER_HEALTH_SCRIPTS,
    criticalBrowser: CI_CRITICAL_BROWSER_SCRIPTS,
    cliRuntime: CI_CLI_RUNTIME_SCRIPTS,
    windows: CI_NATIVE_SCRIPTS,
  });
}

export function assertHostedCiParity(
  workflow = readFileSync(path.join(REPOSITORY_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'),
): void {
  const parsed = parseWorkflow(workflow);
  const actual = scriptPlan(parsed);
  const native = workflowJob(parsed, 'windows');
  if (!native['runs-on']?.startsWith('windows-')) {
    throw new Error('Native Windows checks require a Windows runner.');
  }
  for (const [label, command] of [
    ['Command Prompt', './test/windows-terminal.ps1'],
    ['Windows PowerShell 5.1', './test/windows-terminal.ps1 -Shell powershell -SaveScenarios'],
    ['PowerShell 7', './test/windows-terminal.ps1 -Shell pwsh -SaveScenarios'],
  ] as const) {
    if (!native.steps.some(step => step.run === command && step.shell === 'pwsh' && !condition(step.if))) {
      throw new Error(`Native Windows checks must exercise ${label} unconditionally through PowerShell 7.`);
    }
  }
  const expected = expectedHostedCiScriptPlan();
  for (const lane of Object.keys(expected) as Array<keyof HostedCiScriptPlan>) {
    if (JSON.stringify([...actual[lane]].sort()) !== JSON.stringify([...expected[lane]].sort())) {
      throw new Error(
        `Hosted ${lane} scripts have drifted from the maintained local CI contract.\n`
        + `Expected: ${expected[lane].join(', ')}\nActual: ${actual[lane].join(', ')}`,
      );
    }
  }
  if (parsed.permissions === undefined) throw new Error('CI permissions must be explicit.');
  assertReadOnlyPermissions(parsed.permissions);
  for (const [name, job] of Object.entries(parsed.jobs)) {
    assertReadOnlyPermissions(job.permissions);
    if (job['continue-on-error']
      || name !== 'verify' && condition(job.if)) throw new Error(`Required CI job ${name} must not be skipped or ignore failure.`);
    for (const step of job.steps) {
      if (step['continue-on-error']) throw new Error(`CI job ${name} must not ignore step failures.`);
      if (step.uses && !/^[^@\s]+@[a-f0-9]{40}$/u.test(step.uses)) throw new Error('CI actions must be pinned to immutable revisions.');
      if (step.uses?.startsWith('actions/checkout@') && step.with?.['persist-credentials'] !== false) {
        throw new Error('CI checkouts must not retain credentials.');
      }
      const scripts = stepScripts(step);
      const guard = condition(step.if);
      if (scripts.length && guard && !(
        scripts.every((script) => ['verification:artifacts', 'test:e2e:summary'].includes(script)) && guard === 'always()'
        || scripts.length === 1 && scripts[0] === 'test:e2e:shard' && guard === "matrix.kind == 'functional'"
        || scripts.length === 1 && scripts[0] === 'frontend:authenticated-loading-report' && guard === "matrix.kind == 'performance'"
      )) throw new Error(`Required CI commands in ${name} have an unsupported skip condition.`);
    }
  }
  const verify = workflowJob(parsed, 'verify');
  const lanes = Object.keys(parsed.jobs).filter((name) => name !== 'verify').sort();
  if (condition(verify.if) !== 'always()' || JSON.stringify([...dependencies(verify)].sort()) !== JSON.stringify(lanes)) {
    throw new Error('The required verify job must always account for every verification lane.');
  }
  assertFrontendBuildArtifactFlow(parsed);
  assertBrowserInvocationBindings(parsed);
}

export function formatLocalCiPlan(): string {
  return [
    'Playwright browser-cache writability',
    'security analyser memory allocation',
    'changed-line secret scan',
    ...CI_PREFLIGHT_SCRIPTS,
    'locked install (install-time audit disabled; scheduled and release audits are separate)',
    ...CI_QUALITY_SCRIPTS,
    'security:codeql (application and workflow analyses; no upload)',
    ...CI_UNIT_SCRIPTS,
    ...CI_BROWSER_BUILD_SCRIPTS,
    'test:e2e:critical:install',
    'test:e2e:built (performance, functional shards, browser-health aggregation and timing candidate)',
    'critical cross-browser checks (same isolated built suite)',
    ...CI_CLI_RUNTIME_SCRIPTS.map(script => `${script} (one assembly; primary and Node ${CI_CLI_RUNTIME_NODE_MAJOR} installations)`),
    'verification:artifacts cleanup=all',
  ].join('\n');
}

export function parseCiVerificationArguments(args: readonly string[]): Readonly<{
  mode: 'full' | 'list' | 'group';
  group?: CiCommandGroup;
  base?: string;
}> {
  if (args.length === 0) return Object.freeze({ mode: 'full' });
  if (args.length === 1 && args[0] === '--list') return Object.freeze({ mode: 'list' });
  if (args.length === 1 && args[0]?.startsWith('--base=') && FULL_SHA.test(args[0].slice('--base='.length))) {
    return Object.freeze({ mode: 'full', base: args[0].slice('--base='.length) });
  }
  const group = args.length === 1 && args[0]?.startsWith('--group=')
    ? args[0].slice('--group='.length)
    : args.length === 2 && args[0] === '--group'
      ? args[1]
      : null;
  if (group && CI_COMMAND_GROUPS.includes(group as CiCommandGroup)) {
    return Object.freeze({ mode: 'group', group: group as CiCommandGroup });
  }
  throw new TypeError(`Usage: node tools/ci-verification.mts [--base=<full-commit-sha> | --list | --group=<${CI_COMMAND_GROUPS.join('|')}>]`);
}

export function main(args = process.argv.slice(2)): number {
  let cleanup = false;
  let failure: unknown;
  try {
    const parsed = parseCiVerificationArguments(args);
    if (parsed.mode === 'list') {
      process.stdout.write(`${formatLocalCiPlan()}\n`);
      return 0;
    }
    if (parsed.mode === 'group') {
      const group = parsed.group!;
      assertLocalCiRuntime();
      if (group === 'cli-runtime') process.env.WHOISLEUTH_CLI_RUNTIME_NODE = cliRuntimeExecutable();
      if (group === 'quality') assertHostedCiParity();
      runCiCommandGroup(group, undefined, writeCiSummary);
      return 0;
    }
    assertLocalCiRuntime();
    if (gitOutput(['status', '--porcelain=v1', '--untracked-files=all'])) {
      throw new Error('Local CI requires a clean worktree so it verifies the exact commit that would be pushed.');
    }
    Object.assign(process.env, unitTestExecutableEnvironment(resolveUnitTestExecutables(undefined, { cwd: REPOSITORY_ROOT })));
    cleanup = true;
    assertPlaywrightBrowserCacheWritable();
    process.stdout.write(`Security analyser memory budget: ${codeqlRamMegabytes()} MiB.\n`);
    const cliRuntime = cliRuntimeExecutable();
    const range = localCiRevisionRange(parsed.base);
    process.stdout.write(`Changed-line secret scan: ${range}\n`);
    npmRun('security:staged', ['--', '--range', range]);
    runCiCommandGroup('preflight');
    run(...npmInvocation(['ci', '--include=optional', '--ignore-scripts', '--audit=false']));
    assertHostedCiParity();
    runCiCommandGroup('quality');
    npmRun('security:codeql');
    runCiCommandGroup('unit');
    runCiCommandGroup('browser-build');
    run(process.execPath, [path.join(REPOSITORY_ROOT, 'node_modules/playwright/cli.js'), ...criticalBrowserInstallArguments()]);
    npmRun('test:e2e:built');
    runCliRuntimeCheck(cliRuntime);
  } catch (error) {
    failure = error;
  }
  if (cleanup) {
    try {
      npmRun('verification:artifacts', ['--', '--cleanup=all', '--skip-port-check']);
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) {
    process.stderr.write(`${failure instanceof Error ? failure.message : 'Local CI verification failed.'}\n`);
    return 2;
  }
  process.stdout.write('\nLocal CI passed the maintained quality, security, unit, browser and package gates. Hosted service checks remain separate.\n');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
