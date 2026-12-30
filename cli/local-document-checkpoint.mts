import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { decodeBoundedUtf8, readBoundedRegularFile } from '../lib/bounded-file.mts';
import { operationOutcome } from '../packages/contracts/operation-outcome.mts';
import { CliUsageError } from './errors.mts';
import { writePrivateFile } from './output-file.mts';

type FileIdentity = Readonly<{ device: bigint; inode: bigint; modified: bigint; changed: bigint; bytes: number; sha256: string }>;
type Snapshot = Readonly<{ identity: FileIdentity; text: string }>;
type Lease = Readonly<{ path: string; device: bigint; inode: bigint }>;

function missing(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

async function canonicalPath(value: string, allowMissing: boolean, label: string): Promise<string> {
  const absolute = resolve(value);
  if (basename(absolute).endsWith('.workflow.lock')) throw new CliUsageError('The .workflow.lock suffix is reserved for workflow file ownership.');
  try {
    const metadata = await lstat(absolute, { bigint: true });
    if (!metadata.isFile() || metadata.nlink !== 1n) {
      throw new CliUsageError(`${label} files must be regular files without symbolic or additional hard links.`, 'input_unavailable');
    }
    return await realpath(absolute);
  } catch (error) {
    if (!allowMissing || !missing(error)) throw error;
    return join(await realpath(dirname(absolute)), basename(absolute));
  }
}

async function snapshot(path: string, maximumBytes: number, label: string, signal?: AbortSignal): Promise<Snapshot | null> {
  let before;
  try { before = await lstat(path, { bigint: true }); } catch (error) { if (missing(error)) return null; throw error; }
  if (!before.isFile() || before.nlink !== 1n) throw new CliUsageError(`${label} files must be regular files without links.`);
  const bytes = await readBoundedRegularFile(path, {
    maximumBytes, label: `${label} file`, ...(signal ? { signal } : {}),
  });
  const after = await lstat(path, { bigint: true });
  if (!after.isFile() || after.nlink !== 1n || before.dev !== after.dev || before.ino !== after.ino
    || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || before.size !== after.size) {
    throw new CliUsageError(`${label} file changed while it was being read.`);
  }
  return {
    identity: { device: after.dev, inode: after.ino, modified: after.mtimeNs, changed: after.ctimeNs,
      bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
    text: decodeBoundedUtf8(bytes, `${label} file`),
  };
}

async function ownsLease(lease: Lease): Promise<boolean> {
  try {
    const current = await lstat(lease.path, { bigint: true });
    return current.isFile() && current.nlink === 1n && current.dev === lease.device && current.ino === lease.inode;
  } catch (error) { if (missing(error)) return false; throw error; }
}

// Keep the established sidecar wherever it fits so other versions contend
// on the same lock. Only shorten names the file system cannot represent.
async function openLease(path: string) {
  const name = basename(path);
  const sidecar = `.${name}.workflow.lock`;
  const create = async (file: string) => {
    const leasePath = join(dirname(path), file);
    return { leasePath, handle: await open(leasePath, 'wx', 0o600) };
  };
  if (process.platform !== 'win32' || sidecar.length <= 255) {
    try { return await create(sidecar); }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENAMETOOLONG')) throw error;
    }
  }
  const key = createHash('sha256').update(name.normalize('NFC').toUpperCase()).digest('hex');
  return create(`.long-${key}.workflow.lock`);
}

/** One selected document write, holding source and destination ownership until publication. */
export async function prepareLocalDocumentWrite(options: Readonly<{
  destination: string;
  source: string | null;
  force: boolean;
  maximumInputBytes: number;
  maximumOutputBytes: number;
  label: 'Workflow state' | 'Case' | 'Indicator revision' | 'Monitor state' | 'Source edition'
    | 'Bulk checkpoint' | 'Discovery observation snapshot';
  allowSourceReplacement?: boolean;
  signal?: AbortSignal;
  writeFile?: typeof writePrivateFile;
}>) {
  if (![options.maximumInputBytes, options.maximumOutputBytes].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError('Local document byte limits must be positive safe integers.');
  }
  const label = options.label;
  const leases: Lease[] = [];
  let released = false;
  let settled = false;
  async function release(): Promise<number> {
    released = true;
    let unresolved = 0;
    for (const lease of leases.splice(0).reverse()) {
      try {
        if (await ownsLease(lease)) await unlink(lease.path);
        else unresolved += 1;
      } catch { unresolved += 1; }
    }
    return unresolved;
  }
  try {
    options.signal?.throwIfAborted();
    const destination = await canonicalPath(options.destination, true, label);
    const source = options.source ? await canonicalPath(options.source, false, label) : null;
    if (source === destination && options.allowSourceReplacement === false) {
      throw new CliUsageError(`${label} review output must use a different path from its source file.`);
    }
    const paths = [...new Set([destination, ...(source ? [source] : [])])].sort();
    for (const path of paths) {
      options.signal?.throwIfAborted();
      let lease;
      try { lease = await openLease(path); } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
          throw new CliUsageError(`${label} is already locked. Wait for its owner; after an interrupted process, inspect and remove only its abandoned .workflow.lock file.`);
        }
        throw error;
      }
      const { handle, leasePath } = lease;
      try {
        const identity = await handle.stat({ bigint: true });
        leases.push({ path: leasePath, device: identity.dev, inode: identity.ino });
        await handle.writeFile(`${JSON.stringify({ pid: process.pid })}\n`, 'utf8');
        await handle.sync();
      } finally { await handle.close(); }
    }
    const snapshots = new Map<string, FileIdentity | null>();
    let sourceInput: string | null = null;
    let destinationInput: string | null = null;
    for (const path of paths) {
      const value = await snapshot(path, options.maximumInputBytes, label, options.signal);
      if (path === source) {
        if (!value) throw new CliUsageError(`${label} source file disappeared before it could be read.`);
        sourceInput = value.text;
      }
      if (path === destination && value && !options.force) {
        throw new CliUsageError(`${label} output already exists; use --force to replace it or choose another path.`);
      }
      if (path === destination) destinationInput = value?.text ?? null;
      snapshots.set(path, value?.identity ?? null);
    }
    async function assertUnchanged(): Promise<void> {
      if (released) throw new CliUsageError(`${label} file ownership has already been released.`);
      options.signal?.throwIfAborted();
      for (const lease of leases) {
        if (!await ownsLease(lease)) throw new CliUsageError(`${label} file ownership changed; output was not published.`);
      }
      for (const [path, expected] of snapshots) {
        const actual = (await snapshot(path, options.maximumInputBytes, label, options.signal))?.identity ?? null;
        if (!isDeepStrictEqual(actual, expected)) {
          throw new CliUsageError(`${label} changed during execution; output was not published. Review the current files before resuming.`);
        }
      }
    }
    async function write(content: string, settle: boolean): Promise<void> {
      if (settled || released) throw new CliUsageError(`${label} file publication has already settled.`);
      const bytes = Buffer.byteLength(content, 'utf8');
      if (bytes > options.maximumOutputBytes) throw new CliUsageError(`${label} output is limited to ${options.maximumOutputBytes} bytes.`);
      // Close this owner before dispatch. Only a verified intermediate checkpoint
      // can authorise another write; a lost reply requires opening the file anew.
      settled = true;
      await (options.writeFile ?? writePrivateFile)(destination, content, {
        force: options.force && snapshots.get(destination) !== null, beforePublish: assertUnchanged,
      });
      if (settle) return;
      // A checkpoint is an owned, durable write. Subsequent updates compare
      // against these exact bytes, never the originally opened file.
      const committed = await snapshot(destination, options.maximumOutputBytes, label).catch(() => null);
      const outcome = operationOutcome({
        acknowledged: true,
        verification: !committed ? 'unavailable'
          : committed.identity.bytes === bytes && committed.text === content ? 'exact' : 'different',
      });
      if (!committed || outcome !== 'committed') {
        throw new CliUsageError(`${label} was written but its committed identity could not be confirmed. Reopen it before continuing.`);
      }
      snapshots.set(destination, committed.identity);
      settled = false;
    }
    return Object.freeze({
      sourceInput,
      destinationInput,
      publish: (content: string) => write(content, true),
      checkpoint: (content: string) => write(content, false),
      release,
    });
  } catch (error) {
    const unresolved = await release();
    if (unresolved) {
      throw new CliUsageError(`${label} file preparation failed and lease cleanup could not be verified. Inspect the selected directory before resuming.`);
    }
    throw error;
  }
}
