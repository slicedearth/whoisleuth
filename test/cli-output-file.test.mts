import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { link, mkdtemp, open, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  cleanupPendingOutputFiles,
  createBufferedOutput,
  checkNewReportSupport,
  writePrivateFile,
  type OutputFileOperations,
} from '../cli/output-file.mts';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';

test('binary output retains owned bytes and rejects text without altering the text-output contract', async () => {
  const source = new Uint8Array([0, 255, 128, 1]);
  const buffer = createBufferedOutput({ binary: true });
  buffer.writeBinary(source);
  source.fill(4);
  assert.deepEqual(buffer.value(), new Uint8Array([0, 255, 128, 1]));
  assert.throws(() => buffer.stream.write('text'), /terminal text/u);
  const textBuffer = createBufferedOutput();
  assert.throws(() => textBuffer.writeBinary(source), /explicit package/u);
  textBuffer.stream.write('text');
  assert.equal(textBuffer.value(), 'text');
  let opened!: () => void;
  const pendingOpen = new Promise<void>(resolve => { opened = resolve; });
  let captured: string | Uint8Array | null = null;
  const original = new Uint8Array([1, 255]);
  const writing = writePrivateFile(join(process.cwd(), 'owned-fixture.bin'), original, {}, {
    randomUUID: () => '00000000-0000-4000-8000-000000000004',
    async open() { await pendingOpen; return { async writeFile(value) { captured = value; }, async sync() {}, async close() {} }; },
    async link() {}, async rename() {}, async unlink() {},
  });
  original.fill(9); opened(); await writing;
  assert.deepEqual(captured, new Uint8Array([1, 255]));
});

test('a published output remains successful when the first temporary-file cleanup fails', async () => {
  let linked = false;
  let unlinkCalls = 0;
  const operations: OutputFileOperations = {
    randomUUID: () => '00000000-0000-4000-8000-000000000000',
    async open() {
      return {
        async writeFile() {},
        async sync() {},
        async close() {},
      };
    },
    async link() { linked = true; },
    async rename() { throw new Error('rename is not used by this fixture'); },
    async unlink() {
      unlinkCalls += 1;
      if (unlinkCalls === 1) throw new Error('temporary cleanup unavailable');
    },
  };
  const target = join(process.cwd(), 'fixture-output.json');

  await assert.doesNotReject(async () => {
    assert.equal(await writePrivateFile(target, '{}\n', {}, operations), target);
  });
  assert.equal(linked, true);
  assert.equal(unlinkCalls, 2);
});

test('normal cleanup does not race an in-progress output write', async () => {
  let releaseWrite!: () => void;
  let announceWrite!: () => void;
  const writeStarted = new Promise<void>((resolve) => { announceWrite = resolve; });
  const writeReleased = new Promise<void>((resolve) => { releaseWrite = resolve; });
  const operations: OutputFileOperations = {
    randomUUID: () => '00000000-0000-4000-8000-000000000002',
    async open() {
      return {
        async writeFile() {
          announceWrite();
          await writeReleased;
        },
        async sync() {},
        async close() {},
      };
    },
    async link() {},
    async rename() { throw new Error('rename is not used by this fixture'); },
    async unlink() {},
  };
  const target = join(process.cwd(), 'concurrent-fixture-output.json');
  const writing = writePrivateFile(target, '{}\n', {}, operations);
  await writeStarted;

  assert.deepEqual(await cleanupPendingOutputFiles(), {
    attempted: 0, removed: 0, retained: 0, retainedPublished: 0, retainedUnpublished: 0,
  });

  releaseWrite();
  assert.equal(await writing, target);
});

test('publication preconditions run after the temporary file is closed and failure removes only that temporary file', async () => {
  const calls: string[] = [];
  const operations: OutputFileOperations = {
    randomUUID: () => '00000000-0000-4000-8000-000000000003',
    async open() {
      calls.push('open');
      return {
        async writeFile() { calls.push('write'); },
        async sync() { calls.push('sync'); },
        async close() { calls.push('close'); },
      };
    },
    async link() { calls.push('link'); },
    async rename() { calls.push('rename'); },
    async unlink() { calls.push('unlink'); },
  };
  await assert.rejects(writePrivateFile(join(process.cwd(), 'fixture-state.json'), '{}', {
    force: true,
    async beforePublish() { calls.push('validate'); throw new Error('fixture state changed'); },
  }, operations), /fixture state changed/u);
  assert.deepEqual(calls, ['open', 'write', 'sync', 'close', 'validate', 'unlink']);
});

test('an unsupported report folder stops collection before a request and leaves no probe files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cli-output-volume-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'private.json');
  let requests = 0;
  for (const code of ['ENOTSUP', 'EPERM']) {
    let message = '';
    const exit = await runCli(['lookup', 'example.test', '--json', '--output', target, '--force'], {
      stdout: { write() { throw new Error('Unexpected report'); } },
      stderr: { write(value) { message += value; } },
      checkNewReportSupport: path => checkNewReportSupport(path, async (from, to) => {
        assert.notEqual(from, target);
        assert.notEqual(to, target);
        assert.equal((await readFile(from)).length, 0);
        throw Object.assign(new Error(root), { code });
      }),
      async runUnifiedLookup() { requests++; throw new Error('Unexpected collection'); },
    });
    assert.equal(exit, EXIT_CODES.LOOKUP_FAILED);
    assert.equal(requests, 0);
    assert.match(message, /hard links/u);
    assert.ok(message.includes(code) && !message.includes(root));
    assert.deepEqual(await readdir(root), []);
  }
  await checkNewReportSupport(target);
  assert.deepEqual(await readdir(root), []);
});

test('a late hard-link failure leaves a competing report untouched and allows saving elsewhere', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cli-output-recover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'selected.json');
  const alternate = join(root, 'alternative.json');
  await writePrivateFile(target, 'new report', {
    async recover(message) {
      assert.match(message, /hard links/u);
      assert.ok(!message.includes(root));
      return { saveAs: alternate };
    },
  }, {
    randomUUID, open, unlink, rename,
    async link(from, to) {
      if (to !== target) return link(from, to);
      await writeFile(to, 'other writer', { flag: 'wx' });
      throw Object.assign(new Error(root), { code: 'EOPNOTSUPP' });
    },
  });
  assert.equal(await readFile(target, 'utf8'), 'other writer');
  assert.equal(await readFile(alternate, 'utf8'), 'new report');
  assert.deepEqual((await readdir(root)).sort(), ['alternative.json', 'selected.json']);
});

test('storage failure at each save boundary preserves the last file and permits a fresh save', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cli-output-faults-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const phase of ['open', 'write', 'sync', 'close', 'rename', 'link'] as const) {
    const destination = join(root, 'report.bin');
    const replace = phase !== 'link';
    if (replace) await writeFile(destination, 'last good output');
    const reject = (step: typeof phase) => {
      if (step === phase) throw Object.assign(new Error(`Storage failure at ${root}`), { code: 'ENOSPC' });
    };
    await assert.rejects(writePrivateFile(destination, 'next output', { force: replace }, {
      randomUUID, unlink,
      async open(path, flags, mode) {
        reject('open');
        const handle = await open(path, flags, mode);
        return {
          async writeFile(...args) { reject('write'); await handle.writeFile(...args); },
          async sync() { reject('sync'); await handle.sync(); },
          async close() { await handle.close(); reject('close'); },
        };
      },
      async rename(from, to) { reject('rename'); await rename(from, to); },
      async link(from, to) { reject('link'); await link(from, to); },
    }), error => {
      assert.ok(error instanceof Error && 'code' in error);
      assert.equal(error.code, 'ENOSPC');
      assert.ok(!error.message.includes(root));
      return true;
    });
    assert.deepEqual(await readdir(root), replace ? ['report.bin'] : []);
    if (replace) assert.equal(await readFile(destination, 'utf8'), 'last good output');
    await writePrivateFile(destination, 'fresh output', { force: replace });
    assert.equal(await readFile(destination, 'utf8'), 'fresh output');
    await unlink(destination);
  }
});

test('a busy replacement only retries unchanged files with fresh publication checks', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cli-replacement-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [scenario, triggerMs] of [
    ['transient', 250], ['transient', 1_200], ['locked', 0],
    ['destination', 25], ['temporary', 25], ['cancel', 25],
    ['destination', 1_200], ['temporary', 1_200], ['cancel', 1_200],
    ['denied', 0], ['other', 0],
  ] as const) {
    const target = join(root, 'output');
    await writeFile(target, 'original');
    let temporary = '', attempts = 0, checks = 0, waited = 0;
    const blocked = Object.assign(new Error(`Cannot rename .output.private.tmp to ${target}`), {
      code: scenario === 'other' ? 'EIO' : scenario === 'denied' ? 'EACCES' : 'EPERM',
    });
    const publish = writePrivateFile(target, 'new', {
      force: true,
      beforePublish: async () => {
        checks++;
        if (scenario === 'cancel' && waited >= triggerMs) throw new Error('cancelled');
      },
    }, {
      randomUUID, open, link, unlink,
      async rename(from, to) {
        temporary = from;
        attempts++;
        if (waited < triggerMs || scenario !== 'transient') throw blocked;
        await rename(from, to);
      },
      async waitForRename(ms) {
        waited += ms;
        if (waited < triggerMs) return;
        if (scenario === 'destination') await writeFile(target, 'concurrent edit');
        if (scenario === 'temporary') {
          await unlink(temporary);
          await writeFile(temporary, 'unrelated');
        }
      },
    });
    if (scenario === 'transient') await publish;
    else if (scenario === 'cancel') await assert.rejects(publish, /cancelled/u);
    else if (scenario === 'destination' || scenario === 'temporary') await assert.rejects(publish, /changed/u);
    else await assert.rejects(publish, error => {
      assert.ok(error instanceof Error && 'code' in error);
      assert.equal(error.code, blocked.code);
      assert.ok(!error.message.includes(target) && !error.message.includes('.tmp'));
      if (scenario === 'locked') assert.match(error.message, /7 attempts/u);
      if (scenario === 'denied') assert.match(error.message, /permission/iu);
      return true;
    });
    if (scenario === 'locked' || triggerMs === 1_200) {
      assert.equal(waited, 1_275);
      assert.equal(attempts, scenario === 'locked' || scenario === 'transient' ? 7 : 6);
    } else if (scenario === 'transient') assert.ok(attempts > 1 && waited < 1_000);
    else assert.equal(attempts, 1);
    assert.equal(checks, scenario === 'cancel' ? attempts + 1 : attempts);
    if (scenario === 'other' || scenario === 'denied') assert.equal(waited, 0);
    assert.equal(await readFile(target, 'utf8'), scenario === 'transient' ? 'new'
      : scenario === 'destination' ? 'concurrent edit' : 'original');
    if (scenario === 'temporary') {
      assert.equal(await readFile(temporary, 'utf8'), 'unrelated');
      await unlink(temporary);
    }
    assert.deepEqual(await readdir(root), ['output']);
  }
});

if (process.platform === 'win32') {
  test('a real sharing denial recovers automatically when the holder releases the destination', async t => {
    const root = await mkdtemp(join(tmpdir(), 'cli-sharing-'));
    const target = join(root, 'report');
    await writeFile(target, 'original');
    const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const holder = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $file = [IO.File]::Open($env:VERIFY_OUTPUT, 'Open', 'Read', 'Read')
      try { [Console]::Write('!'); [void][Console]::ReadLine() }
      finally { $file.Dispose() }
    `], { env: { ...process.env, VERIFY_OUTPUT: target }, timeout: 15_000, windowsHide: true });
    const closed = once(holder, 'close');
    t.after(async () => {
      if (!holder.stdin.writableEnded) holder.stdin.end();
      await closed;
      await rm(root, { recursive: true, force: true });
    });
    const [ready] = await Promise.race([once(holder.stdout, 'data'), closed]);
    assert.equal(String(ready), '!');
    let waits = 0;
    await writePrivateFile(target, 'updated', { force: true }, {
      randomUUID, open, link, unlink, rename,
      async waitForRename() {
        // Release only after the operating system has denied a real rename.
        if (++waits !== 1) return;
        assert.equal(await readFile(target, 'utf8'), 'original');
        holder.stdin.end('\n');
        assert.equal((await closed)[0], 0);
      },
    });
    assert.ok(waits > 0);
    assert.equal(await readFile(target, 'utf8'), 'updated');
    assert.deepEqual(await readdir(root), ['report']);
  });
}

test('the extra save attempt cannot overwrite a concurrent edit or a different existing file', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cli-save-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'report');
  const other = join(root, 'other');
  await writeFile(other, 'keep');
  for (const scenario of ['retry', 'changed', 'removed', 'existing', 'still denied']) {
    await writeFile(target, 'original');
    let prompts = 0;
    const saving = writePrivateFile(target, 'report bytes', {
      force: true,
      async recover(_message, canRetry) {
        assert.equal(++prompts, 1);
        assert.equal(canRetry, true);
        assert.deepEqual((await readdir(root)).sort(), ['other', 'report']);
        if (scenario === 'changed') await writeFile(target, 'concurrent edit');
        if (scenario === 'removed') await unlink(target);
        return scenario === 'existing' ? { saveAs: other } : 'retry';
      },
    }, {
      randomUUID, open, link, unlink,
      async rename(from, to) {
        if (!prompts || scenario === 'still denied') throw Object.assign(new Error(), { code: 'EPERM' });
        await rename(from, to);
      },
    });
    if (scenario === 'retry') assert.equal(await saving, target);
    else if (scenario === 'removed') await assert.rejects(saving, /verify/u);
    else await assert.rejects(saving, scenario === 'existing' ? /exists/u : scenario === 'changed' ? /changed/u : /EPERM/u);
    assert.equal(prompts, 1);
    if (scenario === 'removed') assert.deepEqual(await readdir(root), ['other']);
    else assert.equal(await readFile(target, 'utf8'), scenario === 'retry' ? 'report bytes'
      : scenario === 'changed' ? 'concurrent edit' : 'original');
    assert.equal(await readFile(other, 'utf8'), 'keep');
    if (scenario !== 'removed') assert.deepEqual((await readdir(root)).sort(), ['other', 'report']);
  }
});

test('persistent temporary-file cleanup failure is reported and remains retryable', async () => {
  let cleanupAllowed = false;
  let unlinkCalls = 0;
  const operations: OutputFileOperations = {
    randomUUID: () => '00000000-0000-4000-8000-000000000001',
    async open() {
      return {
        async writeFile() {},
        async sync() {},
        async close() {},
      };
    },
    async link() {},
    async rename() { throw new Error('rename is not used by this fixture'); },
    async unlink() {
      unlinkCalls += 1;
      if (!cleanupAllowed) throw new Error('temporary cleanup unavailable');
    },
  };
  const target = join(process.cwd(), 'persistent-fixture-output.json');

  assert.equal(await writePrivateFile(target, '{}\n', {}, operations), target);
  assert.equal(unlinkCalls, 2);
  assert.deepEqual(await cleanupPendingOutputFiles(), {
    attempted: 1, removed: 0, retained: 1, retainedPublished: 1, retainedUnpublished: 0,
  });

  cleanupAllowed = true;
  assert.deepEqual(await cleanupPendingOutputFiles(), {
    attempted: 1, removed: 1, retained: 0, retainedPublished: 0, retainedUnpublished: 0,
  });
});

test('the CLI preserves success while disclosing retained temporary output', async () => {
  let stdout = '';
  let stderr = '';
  const code = await runCli(['commands', '--json'], {
    stdout: { write(chunk) { stdout += String(chunk); } },
    stderr: { write(chunk) { stderr += String(chunk); } },
    cleanupPendingOutputFiles: async () => ({
      attempted: 1, removed: 0, retained: 1, retainedPublished: 1, retainedUnpublished: 0,
    }),
  });

  assert.equal(code, EXIT_CODES.SUCCESS);
  assert.match(stdout, /whoisleuth\.cli\.command-catalogue/u);
  assert.match(stderr, /Published output is intact.*1 linked temporary output file remains/u);
});
