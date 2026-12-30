import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  opendirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  assertFrontendBuildIntegrity,
  FRONTEND_BUILD_INTEGRITY_MARKER,
} from './frontend-build-integrity.mts';
import {
  boundedSafeRelativePath,
  compareCodeUnits,
  hasMaintainerUnsafeCharacters,
  readBoundedStableRegularFileSync,
  requireJsonRecord,
  sha256Bytes,
} from './maintainer-tool-helpers.mts';
import { playwrightRunArtifacts } from './playwright-run-artifacts.mts';
import { MAX_PLAYWRIGHT_RESULTS_BYTES } from './playwright-results-summary.mts';

const MAX_CHECKOUT_FILES = 4_096;
const MAX_CHECKOUT_FILE_BYTES = 32 * 1024 * 1024;
const MAX_CHECKOUT_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_GIT_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_PATH_LENGTH = 1_024;

export const HOSTED_BROWSER_DIAGNOSTIC_LIMITS = Object.freeze({
  entries: 2_048,
  depth: 8,
  fileBytes: MAX_PLAYWRIGHT_RESULTS_BYTES,
  totalBytes: 2 * MAX_PLAYWRIGHT_RESULTS_BYTES,
});

type FailedBrowserOutcome = 'failed' | 'interrupted';
type HostedBrowserDiagnostics = Readonly<{
  directory: string;
  retainedFiles: number;
  retainedBytes: number;
  omittedEntries: number;
}>;

export type HostedBrowserWorkspace = Readonly<{
  root: string;
  revision: string;
  dispose: () => void;
  retainDiagnostics: (outcome: FailedBrowserOutcome) => HostedBrowserDiagnostics;
}>;

function retainDiagnostics(root: string, revision: string, outcome: FailedBrowserOutcome): HostedBrowserDiagnostics {
  // Reduce a disposable workspace in place. Authentication, source and
  // dependencies are not roots. The contributor checkout is never pruned.
  // Prefer JSON and traces over HTML when the retained-byte ceiling is reached.
  const artifacts = [{}, { WHOISLEUTH_PLAYWRIGHT_RUN_KIND: 'performance' }].map(playwrightRunArtifacts);
  const roots = [...new Set((['jsonResults', 'testResults', 'htmlReport'] as const).flatMap((key) => (
    artifacts.map((item) => item[key].split('/')[0]!)
  )))];
  const keep = new Set(roots);
  const directory = opendirSync(root);
  try {
    for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
      if (!keep.has(entry.name)) rmSync(path.join(root, entry.name), { recursive: true, force: true });
    }
  } finally {
    directory.closeSync();
  }
  chmodSync(root, 0o700);

  let entries = 0;
  let retainedFiles = 0;
  let retainedBytes = 0;
  let omittedEntries = 0;
  const prune = (relative: string, depth: number): void => {
    const filename = path.join(root, relative);
    const stat = lstatSync(filename);
    entries += 1;
    const unsafe = relative.length > MAX_PATH_LENGTH || hasMaintainerUnsafeCharacters(relative)
      || relative.includes('\\') || stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile());
    const excessive = entries > HOSTED_BROWSER_DIAGNOSTIC_LIMITS.entries
      || depth > HOSTED_BROWSER_DIAGNOSTIC_LIMITS.depth
      || (stat.isFile() && (stat.nlink !== 1 || stat.size > HOSTED_BROWSER_DIAGNOSTIC_LIMITS.fileBytes
        || retainedBytes + stat.size > HOSTED_BROWSER_DIAGNOSTIC_LIMITS.totalBytes));
    if (unsafe || excessive) {
      rmSync(filename, { recursive: true, force: true });
      omittedEntries += 1;
      return;
    }
    if (stat.isFile()) {
      chmodSync(filename, 0o600);
      retainedFiles += 1;
      retainedBytes += stat.size;
      return;
    }
    chmodSync(filename, 0o700);
    const children = opendirSync(filename);
    try {
      for (let entry = children.readSync(); entry; entry = children.readSync()) {
        prune(`${relative}/${entry.name}`, depth + 1);
      }
    } finally {
      children.closeSync();
    }
  };
  for (const relative of roots) {
    // lstat also finds dangling symbolic links, which must not survive cleanup.
    if (lstatSync(path.join(root, relative), { throwIfNoEntry: false })) prune(relative, 1);
  }
  writeFileSync(path.join(root, 'diagnostics.json'), `${JSON.stringify({
    revision,
    outcome,
    retainedFiles,
    retainedBytes,
    omittedEntries,
    limits: HOSTED_BROWSER_DIAGNOSTIC_LIMITS,
    note: 'Omitted entries count files or whole subtrees. Interrupted runs may contain incomplete reports. Remove this private directory after review.',
  }, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  return Object.freeze({ directory: root, retainedFiles, retainedBytes, omittedEntries });
}

export async function runHostedBrowserWorkspace(
  workspace: HostedBrowserWorkspace,
  execute: () => Promise<number>,
  isInterrupted: () => boolean = () => false,
  report: (message: string) => void = (message) => { process.stderr.write(message); },
): Promise<number> {
  let exit: number | undefined;
  try {
    exit = await execute();
    if (isInterrupted()) exit = 130;
    return exit;
  } finally {
    const outcome = isInterrupted() || exit === 130 ? 'interrupted' : exit === 0 ? 'passed' : 'failed';
    if (outcome === 'passed') workspace.dispose();
    else {
      try {
        const diagnostics = workspace.retainDiagnostics(outcome);
        report(`Browser ${outcome} diagnostics retained at ${diagnostics.directory}: `
          + `${diagnostics.retainedFiles} files, ${diagnostics.retainedBytes} bytes, `
          + `${diagnostics.omittedEntries} omitted files/subtrees. Remove after review.\n`);
      } catch (cause) {
        // Do not erase the only remaining evidence if retention itself fails.
        throw new Error(`Browser diagnostic cleanup failed; inspect the retained workspace at ${workspace.root}.`, { cause });
      }
    }
  }
}

function checkoutFiles(repositoryRoot: string): readonly string[] {
  const child = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    {
      cwd: repositoryRoot,
      encoding: 'buffer',
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  if (child.error) throw child.error;
  if (child.status !== 0) {
    throw new TypeError(`Hosted browser workspace could not inventory the checkout: ${child.stderr.toString('utf8').trim() || `exit ${child.status ?? 2}`}.`);
  }
  if (child.stdout.byteLength > MAX_GIT_OUTPUT_BYTES) {
    throw new TypeError('Hosted browser checkout inventory exceeds its byte limit.');
  }
  const files = child.stdout.toString('utf8').split('\0').filter(Boolean).map((value) => (
    boundedSafeRelativePath(value, 'Hosted browser checkout path', MAX_PATH_LENGTH)
  )).filter((value) => (
    value !== FRONTEND_BUILD_INTEGRITY_MARKER
    && !value.startsWith('frontend/build/')
    && !value.startsWith('frontend/.svelte-kit/')
    // The index still lists unstaged deletions. Materialise the current
    // checkout, not missing historical entries; later copy races fail closed.
    && lstatSync(path.join(repositoryRoot, value), { throwIfNoEntry: false }) !== undefined
  )).sort(compareCodeUnits);
  if (files.length < 1 || files.length > MAX_CHECKOUT_FILES || new Set(files).size !== files.length) {
    throw new TypeError('Hosted browser checkout inventory is empty, duplicated, or exceeds its file bound.');
  }
  return Object.freeze(files);
}

function copyRegularFile(source: string, destination: string, label: string, expected?: Readonly<{
  bytes: number;
  sha256: string;
}>): number {
  const before = lstatSync(source);
  if (!before.isFile() || before.isSymbolicLink() || !Number.isSafeInteger(before.size)
    || before.size < 0 || before.size > MAX_CHECKOUT_FILE_BYTES) {
    throw new TypeError(`${label} must be a bounded stable regular file.`);
  }
  mkdirSync(path.dirname(destination), { recursive: true });
  copyFileSync(source, destination);
  const copied = readFileSync(destination);
  const after = lstatSync(source);
  if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || copied.byteLength !== before.size) {
    throw new TypeError(`${label} changed while the hosted browser workspace was created.`);
  }
  if (expected && (copied.byteLength !== expected.bytes || sha256Bytes(copied) !== expected.sha256)) {
    throw new TypeError(`${label} does not match the declared frontend build identity.`);
  }
  return copied.byteLength;
}

function materialiseDependencies(
  repositoryRoot: string, temporaryRoot: string, files: readonly string[],
  include: (source: string, destination: string) => void,
): void {
  const lockfile = requireJsonRecord(JSON.parse(readBoundedStableRegularFileSync(
    path.join(repositoryRoot, 'package-lock.json'), MAX_CHECKOUT_FILE_BYTES, 'Browser workspace lockfile',
  ).toString('utf8')), 'Browser workspace lockfile');
  const packages = requireJsonRecord(lockfile.packages, 'Browser workspace locked packages');
  const entries = Object.keys(packages);
  if (entries.length > MAX_CHECKOUT_FILES) throw new TypeError('Browser workspace locked packages exceed the inventory bound.');
  // npm may hoist a dependency or install it beneath its workspace. Preserve
  // both layouts from the lockfile instead of assuming everything is hoisted.
  const roots = ['', ...entries.filter(entry => entry && !entry.split('/').includes('node_modules'))];
  const canonicalRoot = realpathSync(repositoryRoot);
  for (const root of roots) {
    if (root) {
      boundedSafeRelativePath(root, 'Browser dependency workspace', MAX_PATH_LENGTH);
      if (!files.includes(`${root}/package.json`) || requireJsonRecord(packages[root], 'Locked workspace').link === true) {
        throw new TypeError('Browser dependency workspace requires a checked-out package manifest.');
      }
    }
    const relative = path.join(root, 'node_modules');
    const source = path.join(canonicalRoot, relative);
    const stat = lstatSync(source, { throwIfNoEntry: false });
    if (!stat && root) continue; // A fully hoisted workspace has no local directory.
    if (!stat?.isDirectory() || stat.isSymbolicLink() || realpathSync(source) !== source) {
      throw new TypeError('Hosted browser workspace requires checked-out dependency directories without linked traversal.');
    }
    const destination = path.join(temporaryRoot, relative);
    mkdirSync(path.dirname(destination), { recursive: true });
    include(source, destination);
  }
}

function copyCheckout(repositoryRoot: string, temporaryRoot: string, files: readonly string[]) {
  let totalBytes = 0;
  for (const relative of files) {
    totalBytes += copyRegularFile(
      path.join(repositoryRoot, relative),
      path.join(temporaryRoot, relative),
      `Hosted browser checkout file ${relative}`,
    );
    if (totalBytes > MAX_CHECKOUT_TOTAL_BYTES) {
      throw new TypeError('Hosted browser checkout exceeds its aggregate byte limit.');
    }
  }
  return totalBytes;
}

/** No served files or build identity. Keep simulated releases outside the working checkout. */
export async function withRehearsalCheckout<T>(repositoryRoot: string, run: (root: string) => T | Promise<T>): Promise<T> {
  const files = checkoutFiles(repositoryRoot);
  const root = mkdtempSync(path.join(tmpdir(), 'whoisleuth-rehearsal-'));
  try {
    copyCheckout(repositoryRoot, root, files);
    // The package inventory resolves real paths. Links back to the contributor checkout
    // would put bundled modules outside the rehearsal. No linked bins or caches are needed.
    let remaining = MAX_CHECKOUT_TOTAL_BYTES;
    let entries = 0;
    materialiseDependencies(repositoryRoot, root, files, (source, destination) => {
      cpSync(source, destination, {
        recursive: true, mode: constants.COPYFILE_FICLONE, force: false, errorOnExist: true,
        filter(file) {
          if (++entries > 65_536) throw new RangeError('Installed dependencies exceed the entry limit.');
          if (path.basename(file).startsWith('.')) return false;
          const stat = lstatSync(file);
          if (stat.isSymbolicLink()) return false;
          if (stat.isDirectory()) return true;
          if (!stat.isFile() || stat.size > MAX_CHECKOUT_FILE_BYTES || stat.size > remaining) {
            throw new RangeError('Invalid or oversized dependency file.');
          }
          remaining -= stat.size;
          return true;
        },
      });
    });
    return await run(realpathSync(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function createHostedBrowserWorkspace(
  repositoryRoot: string,
  environment: NodeJS.ProcessEnv = process.env,
): HostedBrowserWorkspace {
  const snapshot = assertFrontendBuildIntegrity(repositoryRoot, environment);
  const files = checkoutFiles(repositoryRoot);
  const temporaryRoot = mkdtempSync(path.join(tmpdir(), 'whoisleuth-hosted-browser-'));
  let complete = false;
  try {
    let totalBytes = copyCheckout(repositoryRoot, temporaryRoot, files);
    for (const file of snapshot.served.files) {
      totalBytes += copyRegularFile(
        path.join(repositoryRoot, 'frontend/build', file.path),
        path.join(temporaryRoot, 'frontend/build', file.path),
        `Hosted browser served file ${file.path}`,
        file,
      );
      if (totalBytes > MAX_CHECKOUT_TOTAL_BYTES) {
        throw new TypeError('Hosted browser workspace exceeds its aggregate byte limit.');
      }
    }
    totalBytes += copyRegularFile(
      path.join(repositoryRoot, FRONTEND_BUILD_INTEGRITY_MARKER),
      path.join(temporaryRoot, FRONTEND_BUILD_INTEGRITY_MARKER),
      'Hosted browser build-integrity marker',
    );
    if (totalBytes > MAX_CHECKOUT_TOTAL_BYTES) {
      throw new TypeError('Hosted browser workspace exceeds its aggregate byte limit.');
    }
    materialiseDependencies(repositoryRoot, temporaryRoot, files, (source, destination) => {
      symlinkSync(source, destination, 'dir');
    });
    if (existsSync(path.join(temporaryRoot, 'frontend/.svelte-kit'))) {
      throw new TypeError('Hosted browser workspace contains undeclared SvelteKit builder output.');
    }
    assertFrontendBuildIntegrity(temporaryRoot, {
      ...environment,
      WHOISLEUTH_BUILD_REVISION: snapshot.runtime.revision,
    });
    complete = true;
    return Object.freeze({
      // Node canonicalises an executed module before exposing import.meta.url.
      // Return the same canonical spelling so absolute runner paths still
      // satisfy their entry-point guard on platforms where tmpdir crosses a
      // filesystem alias (for example /var to /private/var on macOS).
      root: realpathSync(temporaryRoot),
      revision: snapshot.runtime.revision,
      dispose: () => rmSync(temporaryRoot, { recursive: true, force: true }),
      retainDiagnostics: (outcome: FailedBrowserOutcome) => retainDiagnostics(
        realpathSync(temporaryRoot), snapshot.runtime.revision, outcome,
      ),
    });
  } finally {
    if (!complete) rmSync(temporaryRoot, { recursive: true, force: true });
  }
}
