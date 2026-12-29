#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { PLAYWRIGHT_FUNCTIONAL_PROJECT, PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT,
  isPlaywrightFunctionalSpec, isPlaywrightPerformanceAuthoritySpec } from './playwright-execution-contract.mts';
import { runPlaywrightProcess } from './playwright-process.mts';
import { createHostedBrowserWorkspace, runHostedBrowserWorkspace } from './hosted-browser-workspace.mts';
import { assertFrontendBuildIntegrity } from './frontend-build-integrity.mts';
import { playwrightRunArtifacts } from './playwright-run-artifacts.mts';
import {
  assertPlaywrightExecution,
  readPlaywrightResultData,
  MAX_PLAYWRIGHT_RESULTS_BYTES,
  playwrightReportedSpecFiles,
  renderPlaywrightResultSummary,
  summarizePlaywrightResults,
  isCleanPlaywrightRun,
} from './playwright-results-summary.mts';
import { compilerHeapOptions } from './compiler-heap.mts';
import { assertFocusedTestCoverage, focusedTestArguments } from './focused-test-results.mts';
import { inspectVerificationArtifacts } from './verification-artifact-status.mts';
import { localPortIsFree, npmInvocation, readBoundedStableRegularFileSync } from './maintainer-tool-helpers.mts';
import { isNodeIntegrationTest } from './toolchain-compatibility.mts';
import {
  createVerificationOwnershipPlan,
  readVerificationSourceInventory,
  type SpecialisedCheck,
  type VerificationBrowserReason,
  type VerificationOwnershipPlan,
} from './verification-ownership.mts';
import { OPT_IN_LOCAL_CHECKS } from './verification-policy.mts';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLAYWRIGHT_CLI = path.join(REPOSITORY_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
const DEFAULT_PLAYWRIGHT_PORT = 4180;
const MAX_PORT_SEARCH = 100;
const MAX_GIT_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_TEST_RESULTS_BYTES = 1024 * 1024;

type FocusedCommand = Readonly<{
  id: string;
  selectedBy: readonly string[];
  executable: string;
  args: readonly string[];
  environment?: Readonly<Record<string, string>>;
}>;

type GeneratedOutput = 'unit' | 'browser';

/** Commands that leave ignored output in this checkout, by cleanup group. Incremental compiler caches are kept on purpose. */
const GENERATED_OUTPUT = new Map<string, GeneratedOutput>([
  ['typecheck', 'browser'],
  ['check', 'browser'],
  ['architecture:check', 'browser'],
  ['build', 'browser'],
  ['frontend:loading-report', 'browser'],
  ['local:package:check', 'browser'],
  ['test:coverage', 'unit'],
]);

export type FocusedVerificationOptions = Readonly<{
  list: boolean;
  review?: true;
  changed: boolean;
  iteration?: true;
  reuseBuild?: true;
  paths: readonly string[];
  since?: string;
  browserSpecs?: readonly string[];
}>;

export type FocusedVerificationExecution = Readonly<{
  scope: 'iteration' | 'integration' | 'browser-subset';
  commands: readonly FocusedCommand[];
  browserSpecs: readonly string[];
  reuseBuild: boolean;
  deferredSpecialisedChecks: readonly SpecialisedCheck[];
  deferredBrowserSpecs: readonly string[];
  deferredIntegrationChecks: readonly string[];
  /** Opt-in suites that the changed files belong to. This command never runs them. */
  optInLocalChecks: readonly Readonly<{ id: string; command: string }>[];
}>;

type SpecialisedExecution = Readonly<{ script: string }> | 'focused-tests' | 'delivery-only';
const SPECIALISED_EXECUTION: Readonly<Record<SpecialisedCheck, SpecialisedExecution>> = Object.freeze({
  architecture: { script: 'architecture:check' },
  'capability-catalogue': { script: 'capabilities:check' },
  'privacy-catalogue': { script: 'privacy:check' },
  'schema-inventory': { script: 'schema:inventory' },
  'cli-package': { script: 'cli:package:check' },
  'capture-package': { script: 'capture:package:check' },
  'local-package': { script: 'local:package:check' },
  'release-contract': { script: 'version:check' },
  licences: { script: 'licenses:check' },
  'production-dependency-audit': { script: 'dependencies:audit' },
  'browser-build': { script: 'build' },
  'browser-loading-report': { script: 'frontend:loading-report' },
  'browser-timing-plan': { script: 'verification:timing:check' },
  'analyst-journey-assurance': { script: 'verification:journeys:check' },
  'critical-mutation': { script: 'test:mutation' },
  'critical-io-coverage': { script: 'test:coverage' },
  'workflow-closure': { script: 'workflow:check' },
  'native-terminal': 'delivery-only',
  documentation: 'focused-tests',
  // The staged scanner deliberately reads only staged or committed additions.
  // A dirty-tree iteration cannot honestly claim this delivery gate.
  'staged-security': 'delivery-only',
});

function npmCommand(script: string, selectedBy: readonly string[], scriptArgs: readonly string[] = []): FocusedCommand {
  const [executable, args] = npmInvocation(['run', script, ...(scriptArgs.length ? ['--', ...scriptArgs] : [])]);
  return Object.freeze({
    id: script, selectedBy: Object.freeze([...selectedBy]), executable, args: Object.freeze(args),
  });
}

export function focusedBrowserLanes(specs: readonly string[]) {
  if (new Set(specs).size !== specs.length || specs.some(spec => !isPlaywrightFunctionalSpec(spec) && !isPlaywrightPerformanceAuthoritySpec(spec))) {
    throw new TypeError('Focused browser selection must contain unique maintained specifications.');
  }
  return [
    { kind: 'performance', project: PLAYWRIGHT_PERFORMANCE_AUTHORITY_PROJECT, specs: specs.filter(isPlaywrightPerformanceAuthoritySpec) },
    { kind: 'functional', project: PLAYWRIGHT_FUNCTIONAL_PROJECT, specs: specs.filter(isPlaywrightFunctionalSpec) },
  ].filter(lane => lane.specs.length > 0);
}

export function assertFocusedBrowserCoverage(specs: readonly string[], report: unknown): void {
  const actual = playwrightReportedSpecFiles(report);
  const missing = specs.filter(spec => !actual.includes(spec));
  const unexpected = actual.filter(spec => !specs.includes(spec));
  if (!specs.length || missing.length || unexpected.length) {
    throw new Error(`Focused browser inventory differs from its plan. Missing: ${missing.join(', ') || 'none'}; unexpected: ${unexpected.join(', ') || 'none'}.`);
  }
}

export function parseFocusedVerificationOptions(args: readonly string[]): FocusedVerificationOptions {
  const separator = args.indexOf('--');
  const options = separator < 0 ? args : args.slice(0, separator);
  const explicitPaths = separator < 0 ? [] : args.slice(separator + 1);
  const listCount = options.filter((value) => value === '--list').length;
  const reviewCount = options.filter(value => value === '--review').length;
  const changedCount = options.filter((value) => value === '--changed').length;
  const iterationCount = options.filter(value => value === '--iteration').length;
  const reuseBuildCount = options.filter(value => value === '--reuse-build').length;
  const sinceOptions = options.filter(value => value.startsWith('--since='));
  const since = sinceOptions[0]?.slice('--since='.length);
  const browserPrefix = '--browser-spec=';
  const browserSpecs = options.filter(value => value.startsWith(browserPrefix)).map(value => value.slice(browserPrefix.length));
  const paths = [
    ...options.filter((value) => value !== '--list' && value !== '--review' && value !== '--changed' && value !== '--iteration'
      && value !== '--reuse-build' && !value.startsWith('--since=') && !value.startsWith(browserPrefix)),
    ...explicitPaths,
  ];
  if (listCount > 1 || reviewCount > 1 || (listCount && reviewCount) || changedCount > 1
    || iterationCount > 1 || reuseBuildCount > 1 || paths.some((value) => value.startsWith('-'))
    || (changedCount > 0 && paths.length > 0) || sinceOptions.length > 1 || (iterationCount && (browserSpecs.length || reuseBuildCount))
    || (since !== undefined && (!since || since.length > 320 || /^[\s-]|[\s\0]/u.test(since) || changedCount || paths.length))) {
    throw new TypeError('Usage: node tools/focused-verification.mts [--list | --review] [--iteration | [--reuse-build] [--browser-spec=<selected-spec> ...]] [--changed | --since=<commit> | [--] <changed-path> ...]');
  }
  if (browserSpecs.length) focusedBrowserLanes(browserSpecs);
  return Object.freeze({
    list: listCount === 1,
    ...(reviewCount ? { review: true as const } : {}),
    changed: changedCount === 1 || paths.length === 0,
    paths: Object.freeze(paths),
    ...(iterationCount ? { iteration: true as const } : {}),
    ...(reuseBuildCount ? { reuseBuild: true as const } : {}),
    ...(since === undefined ? {} : { since }),
    ...(browserSpecs.length ? { browserSpecs: Object.freeze(browserSpecs) } : {}),
  });
}

function gitOutput(args: readonly string[], repositoryRoot = REPOSITORY_ROOT): string {
  const child = spawnSync('git', args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`Git changed-path discovery failed: ${child.stderr.trim() || `exit ${child.status ?? 2}`}.`);
  return child.stdout;
}

function nulPaths(value: string): readonly string[] {
  return Object.freeze(value.split('\0').filter(Boolean));
}

export function discoverFocusedVerificationChanges(since = 'HEAD', repositoryRoot = REPOSITORY_ROOT) {
  const base = gitOutput(['rev-parse', '--verify', '--end-of-options', `${since}^{commit}`], repositoryRoot).trim();
  const records = nulPaths(gitOutput([
    '-c', 'core.quotePath=false', 'diff', '--no-renames', '--name-status', '-z', '--diff-filter=ACMTD', base, '--',
  ], repositoryRoot));
  if (records.length % 2 !== 0) throw new Error('Git changed-path discovery returned an incomplete record.');
  const tracked: string[] = [];
  const removedBrowserSpecs: string[] = [];
  for (let index = 0; index < records.length; index += 2) {
    const file = records[index + 1]!;
    tracked.push(file);
    if (records[index] === 'D' && isPlaywrightFunctionalSpec(file)) removedBrowserSpecs.push(file);
  }
  const untracked = nulPaths(gitOutput([
    '-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z', '--',
  ], repositoryRoot));
  const paths = [...new Set([...tracked, ...untracked])].sort();
  if (!paths.length) throw new Error('Focused verification found no changed paths.');
  return Object.freeze({ base, paths: Object.freeze(paths), removedBrowserSpecs: Object.freeze(removedBrowserSpecs.sort()) });
}

/** Guard an interactive handoff using local file identities, not cached test results. */
export function focusedReviewFingerprint(since = 'HEAD', repositoryRoot = REPOSITORY_ROOT): string {
  const hash = createHash('sha256');
  const commit = (ref: string) => gitOutput(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], repositoryRoot).trim();
  hash.update(JSON.stringify([commit('HEAD'), commit(since)]) + '\n');
  const files = readVerificationSourceInventory(repositoryRoot);
  // Also track the independent installed dependency inventory, if npm created
  // one. The application lockfile and dependency configuration are tracked.
  for (const file of new Set([...files, 'node_modules/.package-lock.json'])) {
    const stat = lstatSync(path.join(repositoryRoot, file), { bigint: true, throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw new Error('Cannot review a focused plan with a non-regular source entry. Run without --review.');
    hash.update(JSON.stringify([file, stat ? [
      stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeNs, stat.ctimeNs,
    ].map(value => value.toString()) : null]) + '\n');
  }
  return hash.digest('hex');
}

function confirmFocusedReview(): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    prompt.once('close', () => resolve(false));
    prompt.question('Run this verification plan? [y/N] ', answer => {
      resolve(/^(?:y|yes)$/iu.test(answer.trim()));
      prompt.close();
    });
  });
}

export function buildFocusedVerificationExecution(
  plan: VerificationOwnershipPlan,
  options: Pick<FocusedVerificationOptions, 'iteration' | 'browserSpecs' | 'reuseBuild'> = {},
  baseCommit = 'HEAD',
): FocusedVerificationExecution {
  const requested = options.browserSpecs;
  if (requested) {
    if (options.iteration || !requested.length) throw new TypeError('Choose a nonempty browser subset without --iteration.');
    focusedBrowserLanes(requested);
    const outsidePlan = requested.filter(spec => !plan.focusedBrowserChecks.includes(spec));
    if (outsidePlan.length) throw new TypeError(`Browser specs not selected by the ownership plan: ${outsidePlan.join(', ')}.`);
  }
  const discoverySpecs = requested ?? plan.focusedBrowserChecks;
  const commands: FocusedCommand[] = [];
  const unitChecks = plan.focusedUnitChecks.filter(file => !isNodeIntegrationTest(file));
  const integrationChecks = plan.focusedUnitChecks.filter(isNodeIntegrationTest);
  const browserPaths = plan.assignments.filter(assignment => assignment.focusedBrowserChecks.length).map(assignment => assignment.changedPath);
  if (discoverySpecs.length) {
    // Discovery loads the real configuration and selected specifications but
    // does not start the server, setup, or a browser. A broken import should
    // fail before unit coverage, package assembly, or a production build.
    commands.push(Object.freeze({
      id: 'browser-discovery', executable: process.execPath,
      selectedBy: browserPaths,
      args: Object.freeze([PLAYWRIGHT_CLI, 'test', ...discoverySpecs,
        ...focusedBrowserLanes(discoverySpecs).map(lane => `--project=${lane.project}`), '--list', '--reporter=json']),
      environment: Object.freeze({ CI: '', WHOISLEUTH_E2E_USE_BUILD: '0', WHOISLEUTH_E2E_PERFORMANCE_FIRST: '1', PLAYWRIGHT_JSON_OUTPUT_FILE: '' }),
    }));
  }
  if (unitChecks.length) {
    commands.push(Object.freeze({
      id: 'focused-unit',
      selectedBy: plan.assignments.filter(assignment => assignment.focusedUnitChecks.some(file => !isNodeIntegrationTest(file))).map(assignment => assignment.changedPath),
      executable: process.execPath,
      args: Object.freeze([
        '--test',
        '--test-concurrency=4',
        ...unitChecks,
      ]),
    }));
  }
  if (integrationChecks.length && !options.iteration) {
    commands.push(Object.freeze({
      id: 'focused-integration',
      selectedBy: plan.assignments.filter(assignment => assignment.focusedUnitChecks.some(isNodeIntegrationTest)).map(assignment => assignment.changedPath),
      executable: process.execPath,
      // The existing entry point probes native shells before starting workers
      // and forwards their resolved paths, including paths containing spaces.
      args: Object.freeze([
        path.join(REPOSITORY_ROOT, 'tools/toolchain-compatibility.mts'),
        '--unit-tests', '--test', '--test-concurrency=1', ...integrationChecks,
      ]),
    }));
  }

  const typedPaths = plan.changedPaths.filter((value) => /\.(?:[cm]?ts|svelte)$/u.test(value));
  // Runtime import selection deliberately excludes erased type edges. Shared
  // source changes therefore retain compiler coverage of every consuming
  // project, even when those consumers need no behavioural test rerun.
  const sharedPaths = typedPaths.filter(value => !value.startsWith('frontend/src/')
    && !value.startsWith('test/') && !value.startsWith('e2e/') && value !== 'playwright.config.ts');
  const fullCompilerPaths = [...sharedPaths, ...plan.conservativeFallbackPaths];
  const sharedSourceChanged = fullCompilerPaths.length > 0;
  const frontendPaths = typedPaths.filter((value) => value.startsWith('frontend/src/'));
  const frontendChanged = frontendPaths.length > 0 || plan.conservativeFallbackPaths.length > 0;
  // Svelte check already checks the frontend TypeScript project. Do not also
  // typecheck the server, CLI, test and browser-test projects for a UI edit.
  if (frontendChanged) commands.push(npmCommand('check', [...frontendPaths, ...plan.conservativeFallbackPaths]));
  const compilerProjects = new Map<string, string[]>();
  if (sharedSourceChanged) commands.push(npmCommand('typecheck', fullCompilerPaths, options.iteration ? ['--incremental'] : []));
  for (const file of typedPaths) {
    if (sharedSourceChanged) break;
    if (file.startsWith('frontend/src/')) continue;
    const project = file.startsWith('e2e/') || file === 'playwright.config.ts' ? 'e2e/tsconfig.json'
      : file.startsWith('test/') ? 'test/tsconfig.json' : 'tsconfig.json';
    compilerProjects.set(project, [...(compilerProjects.get(project) ?? []), file]);
  }
  for (const [project, selectedBy] of compilerProjects) {
    commands.push(Object.freeze({
      id: `typecheck (${project})`, executable: process.execPath,
      selectedBy,
      args: Object.freeze([...compilerHeapOptions(project), path.join(REPOSITORY_ROOT, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', project]),
    }));
  }

  const deferred = new Set<SpecialisedCheck>();
  for (const check of plan.mandatorySpecialisedChecks) {
    const execution = SPECIALISED_EXECUTION[check];
    if (!execution) throw new TypeError(`Focused verification has no execution owner for ${check}.`);
    if (execution === 'focused-tests') continue;
    if (execution === 'delivery-only' || options.iteration) {
      deferred.add(check);
      continue;
    }
    const { script } = execution;
    const selectedBy = plan.assignments.filter(assignment => assignment.mandatorySpecialisedChecks.includes(check)).map(assignment => assignment.changedPath);
    if (check === 'local-package' && !commands.some(command => command.id === 'build')) commands.push(npmCommand('build', selectedBy));
    if (!commands.some((command) => command.id === script)) commands.push(npmCommand(script, selectedBy));
  }

  const browserSpecs = Object.freeze(options.iteration ? [] : [...discoverySpecs]);
  const reuseBuild = options.reuseBuild === true;
  if (reuseBuild && (!browserSpecs.length || plan.changedPaths.some(file => !file.startsWith('e2e/'))
    || commands.some(command => command.id === 'build'))) {
    throw new TypeError('--reuse-build requires a focused browser run for browser-test-only paths with no required build.');
  }
  if (!reuseBuild && browserSpecs.length && !commands.some((command) => command.id === 'build')) {
    commands.push(npmCommand('build', browserPaths));
  }
  if (baseCommit !== 'HEAD' && !/^[a-f0-9]{40}$/u.test(baseCommit)) throw new TypeError('Use a resolved whitespace baseline.');
  commands.push(Object.freeze({ id: 'diff-whitespace', selectedBy: plan.changedPaths, executable: 'git', args: Object.freeze(['diff', '--check', baseCommit, '--']) }));

  return Object.freeze({
    scope: options.iteration ? 'iteration' : requested ? 'browser-subset' : 'integration',
    commands: Object.freeze(commands),
    browserSpecs,
    reuseBuild,
    deferredSpecialisedChecks: Object.freeze([...deferred].sort()),
    deferredBrowserSpecs: Object.freeze(plan.focusedBrowserChecks.filter(spec => !browserSpecs.includes(spec))),
    deferredIntegrationChecks: Object.freeze(options.iteration ? integrationChecks : []),
    optInLocalChecks: Object.freeze(OPT_IN_LOCAL_CHECKS.filter(({ suite }) => plan.changedPaths.some(file => suite.test(file)))),
  });
}

// Order from a specific recorded link to broader precautionary coverage.
const BROWSER_REASON_LABELS = {
  'edited-spec': 'Edited specifications',
  'component-contract': 'Named component contracts',
  'resolved-test-import': 'Resolved test imports',
  'route-reference': 'Detected route references',
  'route-or-owner': 'Route family or owner coverage',
  'conservative-fallback': 'Conservative fallback',
} satisfies Record<VerificationBrowserReason, string>;

function renderBrowserReasons(plan: VerificationOwnershipPlan, specs: readonly string[]): readonly string[] {
  if (!specs.length) return [];
  const remaining = new Set(specs);
  const evidence = new Map<VerificationBrowserReason, Set<string>>();
  for (const assignment of plan.assignments) for (const group of assignment.browserEvidence) {
    const matches = evidence.get(group.reason) ?? new Set<string>();
    for (const spec of group.specs) if (remaining.has(spec)) matches.add(spec);
    evidence.set(group.reason, matches);
  }
  const lines = ['Browser selection reasons (strongest recorded link per spec; a route reference does not prove component coverage):'];
  for (const reason of Object.keys(BROWSER_REASON_LABELS) as VerificationBrowserReason[]) {
    const matches = specs.filter(spec => evidence.get(reason)?.has(spec) && remaining.delete(spec));
    if (matches.length) lines.push(`  ${BROWSER_REASON_LABELS[reason]} (${matches.length}): ${matches.join(', ')}.`);
  }
  if (remaining.size) lines.push(`  No recorded reason (${remaining.size}): ${[...remaining].join(', ')}.`);
  return lines;
}

function renderOptInChecks({ optInLocalChecks }: FocusedVerificationExecution): readonly string[] {
  return optInLocalChecks.map(({ id, command }) => (
    `Separate local check, not run by this command or by hosted checks: ${id}. The selected browser tests do not cover it. Run ${command}.`));
}

export function renderExecutionPlan(
  plan: VerificationOwnershipPlan,
  execution: FocusedVerificationExecution,
): string {
  const lines = [
    `Focused ${execution.scope} verification: ${plan.changedPaths.length} changed path(s) across ${plan.ownershipAreas.length} owner and ${plan.impactAreas.length} impact area(s).`,
    `Focused unit files: ${plan.focusedUnitChecks.filter(file => !isNodeIntegrationTest(file)).length}.`,
    `Focused integration files: ${plan.focusedUnitChecks.filter(isNodeIntegrationTest).length}.`,
    ...plan.assignments.flatMap((assignment) => [
      `Selected for ${assignment.changedPath}: ${assignment.impactAreas.join('; ')}.`,
      ...assignment.selectionNotes.map(note => `  ${assignment.changedPath}: ${note}`),
    ]),
    ...plan.focusedUnitChecks.map(check => {
      const selectedBy = plan.assignments.filter(assignment => assignment.focusedUnitChecks.includes(check));
      return `Selected ${isNodeIntegrationTest(check) ? 'integration' : 'unit'} test: ${check} — selected by ${selectedBy.map(assignment => assignment.changedPath).join(', ')}.`;
    }),
    ...plan.interpretation.slice(-1),
    ...execution.commands.map((command) => `Run: ${command.id}${command.args.includes('--incremental') ? ' (incremental)' : ''} — selected by ${command.selectedBy.join(', ')}.`),
    ...(execution.reuseBuild ? ['Frontend build: verify and reuse existing output for this local browser run.'] : []),
    `Focused browser specs: ${execution.browserSpecs.length}.`,
    ...(execution.deferredSpecialisedChecks.length
      ? [`Checks deferred: ${execution.deferredSpecialisedChecks.join(', ')}.`]
      : []),
    ...(execution.deferredSpecialisedChecks.includes('native-terminal')
      ? ['Native terminal behaviour requires the Windows job or the ConPTY checks in the contributor guide.'] : []),
    ...(execution.deferredBrowserSpecs.length ? [`Browser execution deferred: ${execution.scope === 'iteration'
      ? `${execution.deferredBrowserSpecs.length} planned specs (reasons below)` : execution.deferredBrowserSpecs.join(', ')}.`] : []),
    ...renderBrowserReasons(plan, execution.scope === 'iteration' ? execution.deferredBrowserSpecs : execution.browserSpecs),
    ...(execution.deferredIntegrationChecks.length ? [`Integration execution deferred: ${execution.deferredIntegrationChecks.join(', ')}.`] : []),
    ...renderOptInChecks(execution),
    ...(execution.scope === 'iteration'
      ? ['Iteration is not integration acceptance. Run the same selection without --iteration before completing the batch.'] : []),
    ...(execution.scope === 'browser-subset'
      ? [`Local browser subset: ${execution.browserSpecs.length} of ${plan.focusedBrowserChecks.length} selected specs. This is not the full local browser plan.`] : []),
    'This plan covers the listed paths and checks only. Complete hosted checks are required before merge; release checks remain separate.',
    `Optional full local CI reproduction: npm run ${plan.fullVerificationScript} -- --list. Omit -- --list to execute it.`,
    'Timing-sensitive changes also require npm run test:e2e:stress. Release-only checks, including the production dependency audit, follow docs/releasing.md.',
  ];
  return `${lines.join('\n')}\n`;
}

/** A signal stopped the check, so it neither passed nor failed. */
export class FocusedInterruption extends Error {}

/** Runs one planned command and returns what it covered, where its exit status alone does not say. */
function runCommand(command: FocusedCommand, repositoryRoot: string, environment: NodeJS.ProcessEnv): string {
  process.stdout.write(`\n> ${command.id}\n`);
  const discovery = command.id === 'browser-discovery';
  const tests = command.id === 'focused-unit' || command.id === 'focused-integration'
    ? command.args.filter(arg => /^test\/[^/]+\.test\.mts$/u.test(arg)) : null;
  const directory = tests && mkdtempSync(path.join(tmpdir(), 'whoisleuth-focused-'));
  try {
    const results = directory && path.join(directory, 'results.json');
    const child = spawnSync(command.executable, results ? focusedTestArguments(command.args, results) : command.args, {
      cwd: repositoryRoot,
      env: { ...environment, ...command.environment },
      stdio: discovery ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      encoding: 'utf8',
      maxBuffer: MAX_PLAYWRIGHT_RESULTS_BYTES,
    });
    if (child.error) throw child.error;
    if (child.signal) throw new FocusedInterruption(`${command.id} was stopped by ${child.signal}.`);
    if (child.status !== 0) {
      if (discovery) process.stderr.write(child.stderr || child.stdout || '');
      throw new Error(`${command.id} failed with exit code ${child.status ?? 2}.`);
    }
    if (discovery) {
      const specs = command.args.filter(arg => arg.endsWith('.spec.ts'));
      assertFocusedBrowserCoverage(specs, JSON.parse(child.stdout));
      process.stdout.write(`Discovered every selected browser specification (${specs.length}).\n`);
      return 'lists specifications, runs none';
    }
    return tests && results ? assertFocusedTestCoverage(tests,
      JSON.parse(readBoundedStableRegularFileSync(results, MAX_TEST_RESULTS_BYTES, 'Focused test results').toString('utf8'))) : '';
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}

async function selectPlaywrightPort(): Promise<number> {
  const configured = process.env.WHOISLEUTH_E2E_FOCUSED_BASE_PORT?.trim();
  const first = configured ? Number(configured) : DEFAULT_PLAYWRIGHT_PORT;
  if (!Number.isSafeInteger(first) || first < 1024 || first > 65_000) {
    throw new TypeError('WHOISLEUTH_E2E_FOCUSED_BASE_PORT must be an integer from 1024 through 65000.');
  }
  for (let offset = 0; offset <= MAX_PORT_SEARCH && first + offset <= 65_535; offset += 1) {
    if (await localPortIsFree(first + offset)) return first + offset;
  }
  throw new Error(`Could not find a free local Playwright port from ${first}.`);
}

/** Accepts one finished lane only when each of its specifications ran and passed at the first attempt. */
export function acceptFocusedBrowserLane(
  lane: ReturnType<typeof focusedBrowserLanes>[number],
  run: Readonly<{ exitCode: number; report: unknown }>,
): string {
  const summary = summarizePlaywrightResults(run.report, `focused ${lane.kind}`);
  process.stdout.write(renderPlaywrightResultSummary(summary));
  if (run.exitCode !== 0 || !isCleanPlaywrightRun(summary)) {
    throw new Error(
      `Focused browser verification was not clean: ${summary.passed}/${summary.total} passed, ${summary.failed} failed, ${summary.flaky} flaky, ${summary.retried} retried, ${summary.skipped} skipped, ${summary.runErrors.length} run error classes; truncated: ${summary.truncated}.`,
    );
  }
  assertPlaywrightExecution(run.report, { [lane.project]: lane.specs });
  return `${lane.specs.length} specification(s), ${summary.passed} test(s) with setup`;
}

/** Runs one planned step and keeps its outcome. */
type FocusedAttempt = (id: string, run: () => string | Promise<string>) => Promise<void>;

async function runFocusedBrowserSpecs(specs: readonly string[], attempt: FocusedAttempt): Promise<void> {
  const lanes = focusedBrowserLanes(specs);
  if (!lanes.length) throw new Error('Focused browser verification requires selected specifications.');
  const port = await selectPlaywrightPort();
  const workspace = createHostedBrowserWorkspace(REPOSITORY_ROOT);
  const environment = {
    ...process.env,
    CI: '1',
    WHOISLEUTH_E2E_USE_BUILD: '1',
    WHOISLEUTH_E2E_PORT: String(port),
    WHOISLEUTH_PLAYWRIGHT_RUN_LABEL: 'focused iteration',
    WHOISLEUTH_BUILD_REVISION: workspace.revision,
  };
  process.stdout.write(`\n> focused-browser (${specs.length} spec file(s), frozen checkout, port ${port})\n`);
  const interruption = new AbortController();
  let requestedSignal: NodeJS.Signals | null = null;
  const stop = (signal: NodeJS.Signals) => {
    requestedSignal = signal;
    interruption.abort();
  };
  const onInterrupt = () => stop('SIGINT');
  const onTerminate = () => stop('SIGTERM');
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);

  try {
    const exit = await runHostedBrowserWorkspace(workspace, async () => {
      for (const lane of lanes) await attempt(browserStep(lane), async () => {
        const laneEnvironment = { ...environment, WHOISLEUTH_PLAYWRIGHT_RUN_KIND: lane.kind,
          WHOISLEUTH_PLAYWRIGHT_SHARD: '', WHOISLEUTH_E2E_PERFORMANCE_FIRST: '1' };
        const exitCode = await runPlaywrightProcess([
          path.join(workspace.root, 'node_modules/@playwright/test/cli.js'),
          'test',
          ...lane.specs,
          `--project=${lane.project}`,
          '--workers=1',
          '--retries=0',
        ], {
          cwd: workspace.root,
          env: laneEnvironment,
          signal: interruption.signal,
        });
        if (requestedSignal) throw new FocusedInterruption(`Focused browser verification was interrupted by ${requestedSignal}.`);

        const resultPath = path.join(workspace.root, playwrightRunArtifacts(laneEnvironment).jsonResults);
        if (!existsSync(resultPath)) throw new Error('Focused Playwright results were not written.');
        const covered = acceptFocusedBrowserLane(lane, { exitCode, report: readPlaywrightResultData(resultPath) });
        if (!(await localPortIsFree(port))) throw new Error(`Focused Playwright left port ${port} occupied.`);
        return covered;
      });
      return 0;
    }, () => requestedSignal !== null);
    // A signal can still arrive while the last lane is being checked or its workspace removed.
    if (exit !== 0) throw new FocusedInterruption(`Focused browser verification was interrupted by ${requestedSignal}.`);
  } finally {
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onTerminate);
  }
}

/** Runs the commands, then removes only the output that they generated, whether or not they all passed. */
export async function runFocusedCommands(
  commands: readonly FocusedCommand[],
  run: (command: FocusedCommand) => void | Promise<void>,
  afterwards: () => Promise<void> = async () => {},
  repositoryRoot = REPOSITORY_ROOT,
): Promise<void> {
  const preserve = (await inspectVerificationArtifacts('none', false, { repositoryRoot })).remaining;
  const generated = new Set<GeneratedOutput>();
  let failure: unknown;
  try {
    for (const command of commands) {
      // A command can write its output and then fail, so the output is claimed before the command starts.
      const output = GENERATED_OUTPUT.get(command.id);
      if (output) generated.add(output);
      await run(command);
    }
    await afterwards();
  } catch (error) {
    failure = error;
  }
  if (generated.size) {
    try {
      const [only] = generated;
      const cleanup = await inspectVerificationArtifacts(generated.size > 1 ? 'all' : only, false, { preserve, repositoryRoot });
      process.stdout.write(`Focused verification cleanup removed ${cleanup.removed.length} new generated path(s); pre-existing paths were preserved.\n`);
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
}

type FocusedStep = { outcome: 'passed' | 'failed' | 'interrupted' | 'not reached'; covered: string };

const browserStep = (lane: ReturnType<typeof focusedBrowserLanes>[number]) => `browser-${lane.kind}`;

/** States what the run established, from the recorded steps. Anything planned that did not run is named, with the reason. */
function renderFocusedResult(execution: FocusedVerificationExecution, steps: ReadonlyMap<string, FocusedStep>, accepted: boolean): string {
  const group = (outcome: FocusedStep['outcome'], label: string) => {
    const matches = [...steps].filter(([, step]) => step.outcome === outcome);
    return matches.length ? [`${label} (${matches.length}): ${matches.map(([id, step]) => step.covered ? `${id} [${step.covered}]` : id).join(', ')}.`] : [];
  };
  const deferred = [
    ...execution.deferredSpecialisedChecks.map(check => SPECIALISED_EXECUTION[check] === 'delivery-only' ? `${check} (delivery only)` : check),
    ...(execution.deferredIntegrationChecks.length ? [`${execution.deferredIntegrationChecks.length} integration test file(s)`] : []),
    ...(execution.deferredBrowserSpecs.length ? [`${execution.deferredBrowserSpecs.length} browser specification(s)`] : []),
  ];
  const tested = [...steps].some(([id, step]) => step.outcome === 'passed' && /^(?:focused-|test:|browser-(?!discovery))/u.test(id));
  const scope = { integration: 'the focused plan', iteration: 'an iteration, which is not integration acceptance',
    'browser-subset': 'a browser subset, which is not the full local browser plan' }[execution.scope];
  return `${[
    '',
    accepted ? 'Focused verification passed for the listed scope.' : 'Focused verification did not pass. Nothing below accepts the change.',
    `Scope: ${scope}, on this computer (${process.platform}).`,
    ...group('passed', 'Passed'),
    ...group('failed', 'Failed'),
    ...group('interrupted', 'Interrupted'),
    ...group('not reached', 'Planned but not reached'),
    ...(deferred.length ? [`Deferred by the plan: ${deferred.join(', ')}.`] : []),
    ...renderOptInChecks(execution),
    ...(tested ? [] : ['No whole test command passed in this run.']),
    'Hosted and release checks are separate and did not run here. Report any checks not run when opening a pull request; complete hosted verification remains required before merge.',
  ].join('\n')}\n`;
}

/** Runs a plan and reports its result. Only a run in which every planned step passed returns 0. */
export async function executeFocusedVerification(
  execution: FocusedVerificationExecution,
  { repositoryRoot = REPOSITORY_ROOT, environment = process.env, runBrowser = runFocusedBrowserSpecs }: Readonly<{
    repositoryRoot?: string;
    environment?: NodeJS.ProcessEnv;
    runBrowser?: typeof runFocusedBrowserSpecs;
  }> = {},
): Promise<number> {
  // Each step starts as not reached, so one that never reports back cannot read as passed.
  const steps = new Map<string, FocusedStep>([
    ...execution.commands.map(command => command.id), ...focusedBrowserLanes(execution.browserSpecs).map(browserStep),
  ].map((id): [string, FocusedStep] => [id, { outcome: 'not reached', covered: '' }]));
  const attempt: FocusedAttempt = async (id, run) => {
    try {
      const covered = await run();
      steps.set(id, { outcome: 'passed', covered });
    } catch (error) {
      steps.set(id, { outcome: error instanceof FocusedInterruption ? 'interrupted' : 'failed', covered: '' });
      throw error;
    }
  };
  let accepted = false;
  try {
    if (execution.reuseBuild) {
      if (!existsSync(path.join(repositoryRoot, 'frontend', 'build'))) {
        throw new Error('No frontend build to verify. Run npm run build before using --reuse-build.');
      }
      assertFrontendBuildIntegrity(repositoryRoot);
    }
    await runFocusedCommands(execution.commands, command => attempt(command.id, () => runCommand(command, repositoryRoot, environment)), async () => {
      if (execution.browserSpecs.length) await runBrowser(execution.browserSpecs, attempt);
    }, repositoryRoot);
    if ([...steps.values()].some(step => step.outcome !== 'passed')) throw new Error('Focused verification ended before every planned check had run.');
    accepted = true;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Focused verification failed.'}\n`);
  }
  process.stdout.write(renderFocusedResult(execution, steps, accepted));
  return accepted ? 0 : 2;
}

export async function main(args = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseFocusedVerificationOptions(args);
    if (options.review && (process.env.CI || !process.stdin.isTTY || !process.stdout.isTTY)) {
      throw new Error('--review requires a local interactive terminal. Use --list to print without running.');
    }
    if ((options.browserSpecs || options.reuseBuild) && process.env.CI) {
      throw new Error('--browser-spec and --reuse-build are for local diagnosis only.');
    }
    const reviewFingerprint = options.review ? focusedReviewFingerprint(options.since) : null;
    const changes = options.changed ? discoverFocusedVerificationChanges(options.since) : null;
    const plan = await createVerificationOwnershipPlan(changes?.paths ?? options.paths, changes?.removedBrowserSpecs, changes ?? undefined);
    const execution = buildFocusedVerificationExecution(plan, options, changes?.base);
    process.stdout.write(renderExecutionPlan(plan, execution));
    if (options.list) {
      process.stdout.write('Preview only; no verification checks ran.\n');
      return 0;
    }
    if (reviewFingerprint !== null) {
      if (!await confirmFocusedReview()) {
        process.stdout.write('Plan declined; no verification checks ran.\n');
        return 0;
      }
      if (reviewFingerprint !== focusedReviewFingerprint(options.since)) {
        throw new Error('Source or dependency inputs changed during review. Run focused verification again to review a fresh plan.');
      }
    }
    return await executeFocusedVerification(execution);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Focused verification failed.'}\n`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
