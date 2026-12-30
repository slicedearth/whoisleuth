import { randomUUID } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { link, lstat, open, rename, stat, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';

import { CliOperationError, CliUsageError } from './errors.mts';
import type { WritableTerminal } from './terminal-presentation.mts';
import { MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES } from '../packages/contracts/investigation-package-limits.mts';
import { formatJsonDocument } from '../packages/interchange/json-output.mts';

export const MAX_CLI_OUTPUT_BYTES = 32 * 1024 * 1024;
const MAX_CLI_OUTPUT_PATH_LENGTH = 4096;

type OutputOptions = Readonly<{
  force?: boolean;
  existingFileMessage?: string;
  beforePublish?: (destination: string) => Promise<void>;
  recover?: (message: string, canRetry: boolean) => Promise<'retry' | { saveAs: string }>;
}>;

class OutputExistsError extends CliUsageError {}

class OutputWriteError extends CliOperationError {
  readonly code: string;
  readonly destination: string | null;

  constructor(code: string, message: string, destination: string | null = null) {
    super(message);
    this.code = code;
    this.destination = destination;
  }
}

// A system error can include both the private path and the temporary filename.
// In particular EPERM alone cannot identify a conflicting process or a lock.
function outputFailure(error: unknown, attempts = 0, destination: string | null = null, linking = false): Error {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  const operation = attempts ? 'replace the output' : 'write the output';
  const count = attempts > 1 ? ` after ${attempts} attempts` : '';
  const reason = code === 'EPERM' ? 'Access was denied. Close any application using the file and check file and folder permissions.'
    : code === 'EACCES' ? 'Access was denied. Check write and replacement permissions for the file and folder.'
    : code === 'EBUSY' ? 'The file or device is busy. Close any application using it.'
    : code === 'EROFS' ? 'The file system is read-only. Choose a writable folder.'
    : code === 'ENOSPC' ? 'There is not enough space on the destination device.'
    : code === 'ENOENT' || code === 'ENOTDIR' ? 'Check that the output folder exists.'
    : 'Check the destination and available space.';
  const label = typeof code === 'string' && /^E[A-Z0-9_]{1,24}$/u.test(code) ? code : 'UNKNOWN';
  const guidance = linking && ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EPERM', 'EACCES'].includes(label)
    ? 'New reports need hard links. Check folder permissions or choose a private folder on a drive that supports hard links.'
    : reason;
  return new OutputWriteError(label, `Could not ${operation}${count} (${label}). ${guidance}`, destination);
}

type PendingOutputFile = {
  remove(): Promise<void>;
  published: boolean;
  settled: boolean;
};
const pendingOutputFiles = new Map<string, PendingOutputFile>();

type BufferedOutput = Readonly<{
  stream: WritableTerminal;
  writeBinary(value: Uint8Array): void;
  value(): string;
}>;
type BinaryBufferedOutput = Readonly<{ stream: WritableTerminal; writeBinary(value: Uint8Array): void; value(): Uint8Array }>;

type OutputFileHandle = Readonly<{
  writeFile(content: string | Uint8Array, options: Readonly<{ encoding: 'utf8' }>): Promise<unknown>;
  sync(): Promise<void>;
  close(): Promise<void>;
}>;

export type OutputFileOperations = Readonly<{
  randomUUID(): string;
  open(path: string, flags: 'wx', mode: number): Promise<OutputFileHandle>;
  link(existingPath: string, newPath: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(path: string): Promise<void>;
  waitForRename?(ms: number): Promise<void>;
}>;

export type OutputCleanupReport = Readonly<{
  attempted: number;
  removed: number;
  retained: number;
  retainedPublished: number;
  retainedUnpublished: number;
}>;

const OUTPUT_FILE_OPERATIONS: OutputFileOperations = Object.freeze({
  randomUUID,
  open,
  link,
  rename,
  unlink,
  ...(process.platform === 'win32' ? { waitForRename: (ms: number) => delay(ms) } : {}),
});

// A Windows replacement can still return EPERM after 800 ms and succeed
// just past a second. Only retry the same two regular files, never unlink
// to force a replacement.
const REPLACEMENT_WAITS_MS = [25, 50, 100, 200, 400, 500] as const;
function replacementStamp(file: BigIntStats | null): string | null {
  return file?.isFile() && file.nlink === 1n && file.ino
    ? [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':') : null;
}

async function replacementIdentity(path: string) {
  return replacementStamp(await lstat(path, { bigint: true }).catch(() => null));
}

async function requireSameOutput(target: string, expected: string): Promise<void> {
  const current = await replacementIdentity(target);
  if (!current) throw new CliUsageError('Cannot verify the original output file. Review it before trying again.');
  if (current !== expected) throw new CliUsageError('Output changed during replacement. Review it before trying again.');
}

function safeOutputPath(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > MAX_CLI_OUTPUT_PATH_LENGTH) {
    throw new CliUsageError(`Output paths are limited to ${MAX_CLI_OUTPUT_PATH_LENGTH} characters.`);
  }
  if (/[\x00-\x1f\x7f]/u.test(value)) {
    throw new CliUsageError('Output paths cannot contain control characters.');
  }
  const target = resolve(value);
  const leaf = basename(target).toLowerCase();
  if ((process.platform === 'win32' ? leaf.replace(/[ .]+$/u, '') : leaf).endsWith('.workflow.lock')) {
    throw new CliUsageError('The .workflow.lock suffix is reserved for local file ownership.');
  }
  return target;
}

/** Exercise exclusive publication with an empty file, never the requested filename. */
export async function checkNewReportSupport(path: string, linkFile: typeof link = link): Promise<void> {
  const folder = dirname(safeOutputPath(path));
  const probe = join(folder, `.output.${randomUUID()}.tmp`);
  const alias = probe + '.link';
  const owned: string[] = [];
  let linking = false;
  const track = (name: string) => {
    owned.push(name);
    pendingOutputFiles.set(name, { remove: () => unlink(name), published: false, settled: false });
  };
  try {
    const handle = await open(probe, 'wx', 0o600);
    track(probe);
    await handle.close();
    linking = true;
    await linkFile(probe, alias);
    track(alias);
  } catch (error) {
    throw outputFailure(error, 0, null, linking);
  } finally {
    for (const name of owned.reverse()) {
      const pending = pendingOutputFiles.get(name);
      if (!pending) continue;
      try {
        await pending.remove();
        pendingOutputFiles.delete(name);
      } catch {
        pending.settled = true;
      }
    }
  }
  if (owned.some(name => pendingOutputFiles.has(name))) {
    throw new CliOperationError('Could not remove the output check files. Inspect the selected folder before trying again.');
  }
}

/** Check observable constraints without creating a file or promising write access. */
export async function preflightPrivateOutput(path: string, force: boolean) {
  const target = safeOutputPath(path);
  try {
    if (!(await stat(dirname(target))).isDirectory()) throw outputFailure({ code: 'ENOTDIR' });
  } catch (error) { throw error instanceof OutputWriteError ? error : outputFailure(error); }
  let existing;
  try { existing = await lstat(target, { bigint: true }); } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return { force: false, async beforePublish() {} };
    }
    throw outputFailure(error);
  }
  if (!force) throw new OutputExistsError('Output file already exists. Use --force to replace it or choose another path.');
  const identity = replacementStamp(existing);
  if (!identity) throw new CliUsageError('An output replacement requires a regular file without links.');
  return {
    force,
    async beforePublish(destination: string) {
      if (destination === target) await requireSameOutput(target, identity);
    },
  };
}

function createBufferedOutput(): BufferedOutput;
function createBufferedOutput(options: { binary: boolean }): BufferedOutput | BinaryBufferedOutput;
function createBufferedOutput(options: { binary: boolean } = { binary: false }): BufferedOutput | BinaryBufferedOutput {
  const chunks: string[] = [];
  const binaryChunks: Uint8Array[] = [];
  let bytes = 0;
  const writeBinary = (chunk: Uint8Array): void => {
    if (!options.binary || !(chunk instanceof Uint8Array)) throw new CliUsageError('Binary output requires an explicit package destination.');
    if (chunk.byteLength > MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES - bytes) throw new CliUsageError('Binary package output exceeds its byte limit.');
    bytes += chunk.byteLength;
    binaryChunks.push(new Uint8Array(chunk));
  };
  return Object.freeze({
    writeBinary,
    stream: {
      isTTY: false,
      columns: 80,
      write(chunk: string | Uint8Array) {
        if (options.binary) throw new CliUsageError('Binary package output cannot contain terminal text.');
        const value = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
        bytes += Buffer.byteLength(value, 'utf8');
        if (bytes > MAX_CLI_OUTPUT_BYTES) {
          throw new CliUsageError(`Generated output is limited to ${MAX_CLI_OUTPUT_BYTES} bytes.`);
        }
        chunks.push(value);
        return true;
      },
    },
    value: () => {
      if (!options.binary) return chunks.join('');
      const result = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of binaryChunks) { result.set(chunk, offset); offset += chunk.byteLength; }
      return result;
    },
  }) as BufferedOutput | BinaryBufferedOutput;
}

async function writePrivateFile(
  pathValue: unknown,
  content: string | Uint8Array,
  options: OutputOptions = {},
  operations: OutputFileOperations = OUTPUT_FILE_OPERATIONS,
): Promise<string> {
  const target = safeOutputPath(pathValue);
  const maximumBytes = typeof content === 'string' ? MAX_CLI_OUTPUT_BYTES : MAX_ENCRYPTED_INVESTIGATION_PACKAGE_BYTES;
  if ((typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.byteLength) > maximumBytes) {
    throw new CliUsageError(`Generated output is limited to ${maximumBytes} bytes.`);
  }
  const captured = typeof content === 'string' ? content : new Uint8Array(content);
  try {
    return await publishOutput(target, captured, options, operations);
  } catch (error) {
    if (!options.recover || !(error instanceof OutputWriteError || error instanceof OutputExistsError)) throw error;
    // The failed attempt finishes its cleanup before we wait for input.
    // Never carry overwrite permission across to an analyst-selected new path.
    const destination = error instanceof OutputWriteError ? error.destination : null;
    const canRetry = error instanceof OutputWriteError && (!options.force || destination !== null);
    const choice = await options.recover(error.message, canRetry);
    if (choice === 'retry') {
      if (!canRetry) throw error;
      return publishOutput(target, captured, options, operations, destination);
    }
    const alternate = safeOutputPath(choice.saveAs);
    if (!relative(target, alternate)) throw new CliUsageError('Choose a different output file.');
    return publishOutput(alternate, captured, {
      ...(options.beforePublish ? { beforePublish: options.beforePublish } : {}),
      existingFileMessage: 'The new output file already exists. Nothing was replaced.',
    }, operations);
  }
}

async function publishOutput(
  target: string,
  captured: string | Uint8Array,
  options: OutputOptions,
  operations: OutputFileOperations,
  expectedDestination: string | null = null,
): Promise<string> {
  const directory = dirname(target);
  const temporary = join(directory, `.output.${process.pid}.${operations.randomUUID()}.tmp`);
  let temporaryCreated = false;
  try {
    try {
      const handle = await operations.open(temporary, 'wx', 0o600);
      temporaryCreated = true;
      pendingOutputFiles.set(temporary, {
        remove: () => operations.unlink(temporary),
        published: false,
        settled: false,
      });
      try {
        await handle.writeFile(captured, { encoding: 'utf8' });
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      throw outputFailure(error);
    }
    if (options.force) {
      const destination = expectedDestination
        ?? (operations.waitForRename || options.recover ? await replacementIdentity(target) : null);
      const source = destination && await replacementIdentity(temporary);
      for (let attempt = 0; ; attempt++) {
        await options.beforePublish?.(target);
        if (attempt === 0 && expectedDestination) await requireSameOutput(target, expectedDestination);
        try {
          await operations.rename(temporary, target);
          temporaryCreated = false;
          break;
        } catch (error) {
          const ms = REPLACEMENT_WAITS_MS[attempt];
          if (!source || !destination || !operations.waitForRename || ms === undefined
            || !(error instanceof Error && 'code' in error && error.code === 'EPERM')) {
            throw outputFailure(error, attempt + 1, source ? destination : null);
          }
          await operations.waitForRename(ms);
          if (await replacementIdentity(temporary) !== source) {
            // Do not clean up another writer's file.
            temporaryCreated = false;
            throw new CliOperationError('Temporary output changed or could not be verified. Inspect the output folder before trying again.');
          }
          await requireSameOutput(target, destination);
        }
      }
    } else {
      await options.beforePublish?.(target);
      try {
        await operations.link(temporary, target);
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
        if (code === 'EEXIST') {
          throw new OutputExistsError(options.existingFileMessage || 'Output file already exists. Use --force to replace it.');
        }
        throw outputFailure(error, 0, null, true);
      }
      const pending = pendingOutputFiles.get(temporary);
      if (pending) pending.published = true;
      try {
        await operations.unlink(temporary);
        temporaryCreated = false;
      } catch {
        // The target is already published. A second best-effort cleanup runs
        // below, and signal cleanup retains ownership if it still cannot run.
      }
    }
    return target;
  } finally {
    if (temporaryCreated) {
      try {
        await operations.unlink(temporary);
        temporaryCreated = false;
      } catch {
        // Keep the path registered for best-effort signal cleanup.
      }
    }
    if (temporaryCreated) {
      const pending = pendingOutputFiles.get(temporary);
      if (pending) pending.settled = true;
    }
    if (!temporaryCreated) pendingOutputFiles.delete(temporary);
  }
}

async function cleanupPendingOutputFiles(): Promise<OutputCleanupReport> {
  const entries = [...pendingOutputFiles].filter(([, pending]) => pending.settled);
  let removed = 0;
  for (const [path, pending] of entries) {
    try {
      await pending.remove();
      pendingOutputFiles.delete(path);
      removed += 1;
    } catch {
      // The caller receives an explicit retained count and can disclose that
      // the published output is intact while temporary cleanup remains due.
    }
  }
  const retainedFiles = [...pendingOutputFiles.values()].filter((item) => item.settled);
  return Object.freeze({
    attempted: entries.length,
    removed,
    retained: retainedFiles.length,
    retainedPublished: retainedFiles.filter((item) => item.published).length,
    retainedUnpublished: retainedFiles.filter((item) => !item.published).length,
  });
}

function cleanupPendingOutputFilesSync(): void {
  for (const path of pendingOutputFiles.keys()) {
    try {
      unlinkSync(path);
    } catch {
      // A second interrupt is an emergency exit. Best-effort cleanup must not
      // delay it or replace the analyst-requested exit status.
    } finally {
      pendingOutputFiles.delete(path);
    }
  }
}

/** JSON that a later command reads back: indented, or on one line where only that fits what its reader accepts. */
function formatReopenableJson(document: unknown, maximumBytes: number, label: string): string {
  const text = formatJsonDocument(document, maximumBytes);
  if (text === null) {
    throw new CliUsageError(`${label} is larger than the ${maximumBytes} bytes that can be opened again. No output was written.`);
  }
  return text;
}

export { formatReopenableJson, cleanupPendingOutputFiles, cleanupPendingOutputFilesSync, createBufferedOutput, writePrivateFile };
