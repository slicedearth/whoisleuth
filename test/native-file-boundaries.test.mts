import assert from 'node:assert/strict';
import { mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { prepareInvestigationCheckpoint } from '../cli/investigation-checkpoint.mts';
import { writePrivateFile } from '../cli/output-file.mts';
import { BoundedFileChangedError, readBoundedRegularFile } from '../lib/bounded-file.mts';
import { assertPrivateOutput, privateTempDirectory } from './helpers/private-storage.mts';

test('a private fixture owns newly created subdirectories and output without repairing their permissions', async t => {
  const root = await privateTempDirectory(join(tmpdir(), 'private-parent-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const child = await mkdtemp(join(root, 'child-'));
  const filename = join(child, 'result');
  await writeFile(filename, 'fixture', { mode: 0o600, flag: 'wx' });
  await assertPrivateOutput(root, 0o700);
  await assertPrivateOutput(child, 0o700);
  await assertPrivateOutput(filename, 0o600);
});

test('long selected names retain exclusive ownership and leave no temporary files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'long-name-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['x'.repeat(222), 'y'.repeat(248), '界'.repeat(82)]) {
    const destination = join(root, name);
    await writePrivateFile(destination, 'initial', {});
    await assert.rejects(writePrivateFile(destination, 'other', {}), /already exists/u);
    const acquire = () => prepareInvestigationCheckpoint({ destination, resumeSource: destination, force: true });
    const checkpoint = await acquire();
    try {
      await assert.rejects(acquire(), /already locked/u);
      assert.equal(await readFile(destination, 'utf8'), 'initial');
      await checkpoint.publish('updated');
    } finally {
      assert.equal(await checkpoint.release(), 0);
    }
    assert.equal(await readFile(destination, 'utf8'), 'updated');
  }
  assert.equal((await readdir(root)).length, 3);
});

test('descriptor changes remain distinguishable above the safe integer range without disclosing metadata', async t => {
  const root = await mkdtemp(join(tmpdir(), 'descriptor-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'private-input');
  await writeFile(file, 'stable');
  const large = 2n ** 60n;
  for (const [reason, changes] of [
    ['identity_changed', { ino: large + 1n }], ['identity_changed', { dev: large + 1n }],
    ['metadata_changed', { mtimeNs: large + 1n }], ['metadata_changed', { ctimeNs: large + 1n }],
    ['size_changed', { size: 7n }], ['short_read', {}],
  ] as const) {
    const handle = await open(file, 'r');
    let first = true;
    const reader = {
      async stat(options: { bigint: true }) {
        const metadata = await handle.stat(options);
        const overrides = first ? {} : changes;
        first = false;
        return Object.assign(metadata, { ino: large, dev: large, mtimeNs: large, ctimeNs: large }, overrides);
      },
      read: reason === 'short_read' ? async () => ({ bytesRead: 0 }) : handle.read.bind(handle),
      close: handle.close.bind(handle),
    };
    await assert.rejects(readBoundedRegularFile(file, { maximumBytes: 8, expectedBytes: 6, allowSymbolicLink: true }, {
      openFile: async () => reader as unknown as typeof handle,
    }), error => {
      assert.ok(error instanceof BoundedFileChangedError);
      assert.equal(error.reason, reason);
      assert.doesNotMatch(error.message, /private-input|\d/u);
      return true;
    });
  }
});
