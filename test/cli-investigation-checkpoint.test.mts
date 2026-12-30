import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, link, mkdir, open, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { assertPrivateOutput, privateTempDirectory } from './helpers/private-storage.mts';
import { fileURLToPath } from 'node:url';

import { prepareInvestigationCheckpoint } from '../cli/investigation-checkpoint.mts';
import { prepareLocalDocumentWrite } from '../cli/local-document-checkpoint.mts';
import { writePrivateFile } from '../cli/output-file.mts';
import { previewInvestigationRecipe } from '../cli/investigation-run.mts';
import { runCli } from '../cli/runner.mts';
import EXIT_CODES from '../cli/exit-codes.mts';
import { MAX_INVESTIGATION_RUN_BYTES } from '../packages/contracts/investigation-run.mts';
import { CLI_SOURCE_EXECUTABLE } from '../tools/cli-source-executable.mts';

async function directory(context: TestContext): Promise<string> {
  const path = await privateTempDirectory(join(tmpdir(), 'whoisleuth-workflow-files-'));
  context.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('checkpoint ownership spans private atomic publication and cannot be reused after settlement', async (context) => {
  const root = await directory(context);
  const destination = join(root, 'state.json');
  const checkpoint = await prepareInvestigationCheckpoint({ destination, resumeSource: null, force: false });
  assert.deepEqual(JSON.parse(await readFile(join(root, '.state.json.workflow.lock'), 'utf8')), { pid: process.pid });
  await assertPrivateOutput(join(root, '.state.json.workflow.lock'), 0o600);
  await checkpoint.publish('{"fixture":true}\n');
  assert.equal(await readFile(destination, 'utf8'), '{"fixture":true}\n');
  await assertPrivateOutput(destination, 0o600);
  assert.ok((await readdir(root)).includes('.state.json.workflow.lock'));
  await assert.rejects(checkpoint.publish('{}'), /settled/u);
  assert.equal(await checkpoint.release(), 0);
  assert.deepEqual(await readdir(root), ['state.json']);
  assert.equal(await checkpoint.release(), 0);
  await assert.rejects(checkpoint.publish('{}'), /settled/u);
});

test('an unconfirmed publication closes its owner until the saved checkpoint is opened again', async (context) => {
  const root = await directory(context);
  for (const fault of ['replaced', 'missing', 'lost'] as const) {
    const destination = join(root, fault + '.json');
    const options = { destination, source: null, force: true, label: 'Workflow state' as const,
      maximumInputBytes: 256, maximumOutputBytes: 256 };
    let writes = 0;
    const selected = await prepareLocalDocumentWrite({ ...options, async writeFile(...args) {
      writes++;
      const target = await writePrivateFile(...args);
      if (fault === 'lost') throw new Error('Publication reply lost');
      if (fault === 'missing') await unlink(target);
      else await writeFile(target, '{"other":true}');
      return target;
    } });
    try {
      const attempt = fault === 'lost' ? selected.publish : selected.checkpoint;
      await assert.rejects(attempt('{"saved":true}'), fault === 'lost' ? /reply lost/u : /identity could not be confirmed/u);
      await assert.rejects(selected.checkpoint('{}'), /settled/u);
      await assert.rejects(selected.publish('{}'), /settled/u);
      assert.equal(writes, 1);
    } finally { assert.equal(await selected.release(), 0); }
    const reopened = await prepareLocalDocumentWrite(options);
    try {
      assert.equal(reopened.destinationInput, fault === 'missing' ? null : fault === 'lost' ? '{"saved":true}' : '{"other":true}');
      await reopened.checkpoint('{"checked":1}');
      assert.equal(await readFile(destination, 'utf8'), '{"checked":1}');
      await reopened.publish('{"checked":2}');
      assert.equal(await readFile(destination, 'utf8'), '{"checked":2}');
    } finally { assert.equal(await reopened.release(), 0); }
  }
});

test('a distinct CLI process cannot acquire an active workflow output, including canonical parent aliases', async (context) => {
  const root = await directory(context);
  const destination = join(root, 'state.json');
  const alias = join(root, 'alias');
  await symlink(root, alias, 'dir');
  const checkpoint = await prepareInvestigationCheckpoint({ destination, resumeSource: null, force: false });
  try {
    for (const target of [destination, join(alias, 'state.json')]) {
      const child = spawnSync(process.execPath, [
        fileURLToPath(new URL(`../${CLI_SOURCE_EXECUTABLE}`, import.meta.url)),
        'workflow-run', 'domain-triage', 'example.test', '--json', '--output', target,
      ], { encoding: 'utf8', timeout: 30_000, maxBuffer: 256 * 1024 });
      assert.equal(child.error, undefined);
      assert.equal(child.signal, null);
      assert.equal(child.status, EXIT_CODES.USAGE, child.stderr);
      assert.equal(child.stdout, '');
      assert.match(child.stderr, /already locked/u);
    }
  } finally { assert.equal(await checkpoint.release(), 0); }
});

test('resume and output share one lease and publication retains the captured input', async (context) => {
  const root = await directory(context);
  const destination = join(root, 'state.json');
  await writeFile(destination, '{"fixture":"prior"}\n');
  const checkpoint = await prepareInvestigationCheckpoint({ destination, resumeSource: destination, force: true });
  assert.equal(checkpoint.resumeInput, '{"fixture":"prior"}\n');
  assert.deepEqual((await readdir(root)).sort(), ['.state.json.workflow.lock', 'state.json']);
  await checkpoint.publish('{"fixture":"next"}\n');
  assert.equal(await checkpoint.release(), 0);
  assert.equal(await readFile(destination, 'utf8'), '{"fixture":"next"}\n');
});

test('external replacement, edits, creation or deletion invalidate a captured state without overwriting it', async (context) => {
  const root = await directory(context);
  for (const kind of ['edit', 'replace', 'delete', 'create', 'source'] as const) {
    const targetRoot = join(root, kind);
    await mkdir(targetRoot);
    const destination = join(targetRoot, 'state.json');
    const source = join(targetRoot, 'resume.json');
    if (kind !== 'create') await writeFile(destination, '{}\n');
    if (kind === 'source') await writeFile(source, '{}\n');
    const checkpoint = await prepareInvestigationCheckpoint({
      destination, resumeSource: kind === 'source' ? source : null, force: true,
    });
    if (kind === 'replace') {
      await writeFile(join(targetRoot, 'replacement'), '{}\n');
      await rename(join(targetRoot, 'replacement'), destination);
    } else if (kind === 'delete') await unlink(destination);
    else await writeFile(kind === 'source' ? source : destination, '{"fixture":"external"}\n');
    await assert.rejects(checkpoint.publish('{"fixture":"must not replace"}'), /state changed/u, kind);
    assert.equal(await checkpoint.release(), 0);
    if (kind === 'delete') await assert.rejects(readFile(destination), { code: 'ENOENT' });
    else assert.equal(await readFile(destination, 'utf8'), kind === 'source' || kind === 'replace' ? '{}\n' : '{"fixture":"external"}\n');
    assert.ok((await readdir(targetRoot)).every((name) => !name.endsWith('.tmp') && !name.endsWith('.workflow.lock')));
  }
});

test('another owner’s replacement lease is neither trusted nor removed', async (context) => {
  const root = await directory(context);
  const checkpoint = await prepareInvestigationCheckpoint({ destination: join(root, 'state.json'), resumeSource: null, force: false });
  const lease = join(root, '.state.json.workflow.lock');
  await rename(lease, join(root, 'original-lock'));
  await writeFile(lease, '{"pid":1}\n');
  await assert.rejects(checkpoint.publish('{}'), /ownership changed/u);
  assert.equal(await checkpoint.release(), 1);
  assert.equal(await readFile(lease, 'utf8'), '{"pid":1}\n');
});

test('linked, nonregular, oversized and occupied state paths fail before retaining a lease', async (context) => {
  const root = await directory(context);
  const original = join(root, 'original.json');
  await writeFile(original, '{}');
  const symbolic = join(root, 'symbolic.json');
  await symlink(original, symbolic);
  await assert.rejects(prepareInvestigationCheckpoint({ destination: symbolic, resumeSource: null, force: true }), /regular files/u);
  const hard = join(root, 'hard.json');
  await link(original, hard);
  await assert.rejects(prepareInvestigationCheckpoint({ destination: hard, resumeSource: null, force: true }), /regular files/u);
  await unlink(hard);
  await assert.rejects(prepareInvestigationCheckpoint({ destination: root, resumeSource: null, force: true }), /regular files/u);
  await assert.rejects(prepareInvestigationCheckpoint({ destination: original, resumeSource: null, force: false }), /already exists/u);
  await assert.rejects(prepareInvestigationCheckpoint({ destination: join(root, '.reserved.workflow.lock'), resumeSource: null, force: true }), /reserved/u);
  const oversized = join(root, 'oversized.json');
  const handle = await open(oversized, 'w');
  try { await handle.truncate(MAX_INVESTIGATION_RUN_BYTES + 1); } finally { await handle.close(); }
  await assert.rejects(prepareInvestigationCheckpoint({ destination: oversized, resumeSource: null, force: true }), /maximum/u);
  assert.ok((await readdir(root)).every((name) => !name.endsWith('.workflow.lock')));
});

test('cancellation and excessive output leave the original state and release the lease deliberately', async (context) => {
  const root = await directory(context);
  const destination = join(root, 'state.json');
  await writeFile(destination, '{}\n');
  const controller = new AbortController();
  const checkpoint = await prepareInvestigationCheckpoint({ destination, resumeSource: null, force: true, signal: controller.signal });
  await assert.rejects(checkpoint.publish(' '.repeat(MAX_INVESTIGATION_RUN_BYTES + 1)), /limited/u);
  controller.abort();
  await assert.rejects(checkpoint.publish('{}'), { name: 'AbortError' });
  assert.equal(await checkpoint.release(), 0);
  assert.equal(await readFile(destination, 'utf8'), '{}\n');
  assert.deepEqual(await readdir(root), ['state.json']);
});

test('workflow execution refuses occupied output before collection and preserves externally changed output', async (context) => {
  const root = await directory(context);
  const destination = join(root, 'state.json');
  await writeFile(destination, '{}\n');
  let requests = 0;
  let stderr = '';
  const args = ['workflow-run', 'domain-triage', 'example.test', '--approve-network', '--json', '--output', destination];
  const dependencies = {
    stdout: { write() { throw new Error('File output must not reach stdout'); } },
    stderr: { write(value: string) { stderr += value; } },
    now: () => '2026-08-05T05:00:00.000Z',
    runUnifiedLookup: async () => {
      requests += 1;
      await writeFile(destination, '{"fixture":"external"}\n');
      return { diagnostics: { rdap: { status: 'unsupported' }, whois: { status: 'skipped' } }, availability: {} };
    },
  };
  assert.equal(await runCli(args, dependencies), EXIT_CODES.USAGE);
  assert.equal(requests, 0);
  assert.match(stderr, /already exists/u);
  stderr = '';
  assert.equal(await runCli([...args, '--force'], dependencies), EXIT_CODES.USAGE);
  assert.equal(requests, 1);
  assert.match(stderr, /state changed/u);
  assert.equal(await readFile(destination, 'utf8'), '{"fixture":"external"}\n');
  assert.deepEqual(await readdir(root), ['state.json']);
});

const SAVED_LOOKUP = new URL('./fixtures/cli-lookup-v3.json', import.meta.url);
const LOOKUP_RESULT = { diagnostics: { rdap: { status: 'unsupported' }, whois: { status: 'skipped' } }, availability: {} };

/** Call the CLI runner in this process, with stdout and stderr captured and only the lookup replaced. */
async function run(args: readonly string[], dependencies: Parameters<typeof runCli>[1] = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '', stderr = '';
  const code = await runCli(args, {
    stdout: { write(value: string) { stdout += value; } }, stderr: { write(value: string) { stderr += value; } },
    now: () => '2026-08-05T05:00:00.000Z',
    runUnifiedLookup: async () => { throw new Error('No lookup is expected'); },
    ...dependencies,
  });
  return { code, stdout, stderr };
}

test('a text report never replaces a saved workflow, and JSON resumes in place repeatedly', async (context) => {
  const root = await directory(context), state = join(root, 'run.json'), alias = join(root, 'alias');
  await symlink(root, alias, 'dir');
  const lookup = join(root, 'lookup.json');
  await writeFile(lookup, await readFile(SAVED_LOOKUP));
  const recipe = ['workflow-run', 'evidence-handoff', 'Fixture review'];
  assert.equal((await run([...recipe, '--select', `verify=${lookup}`, '--json', '--output', state])).code, EXIT_CODES.SUCCESS);
  const saved = await readFile(state);
  assert.equal(JSON.parse(saved.toString()).completedSteps.length, 1);

  for (const output of [state, join(alias, 'run.json'), `${root}/./run.json`]) for (const resume of [['--resume', state], []]) {
    const refused = await run([...recipe, ...resume, '--output', output, '--force']);
    assert.equal(refused.code, EXIT_CODES.USAGE);
    assert.match(refused.stderr, /--json/u);
    assert.deepEqual(await readFile(state), saved);
  }
  // A separate text report, and one that replaces an earlier text report, still work.
  const report = join(root, 'report.txt');
  for (const force of [[], ['--force']]) {
    assert.equal((await run([...recipe, '--resume', state, '--output', report, ...force])).code, EXIT_CODES.SUCCESS);
    assert.match(await readFile(report, 'utf8'), /^Investigation run: evidence-handoff/u);
  }
  assert.deepEqual(await readFile(state), saved);

  for (let pass = 0; pass < 2; pass++) {
    assert.equal((await run([...recipe, '--resume', state, '--output', state, '--force', '--json'])).code, EXIT_CODES.SUCCESS);
    const preview = await run([...recipe, '--resume', state, '--preview', '--json']);
    assert.equal(preview.code, EXIT_CODES.SUCCESS);
    assert.equal(JSON.parse(preview.stdout).steps[0].state, 'retained_complete');
  }
  assert.deepEqual((await readdir(root)).sort(), ['alias', 'lookup.json', 'report.txt', 'run.json']);
});

test('a run saved with fields or a state from another version is refused in place, and the unchanged run still resumes', async (context) => {
  const root = await directory(context), state = join(root, 'run.json'), lookup = join(root, 'lookup.json');
  await writeFile(lookup, await readFile(SAVED_LOOKUP));
  const recipe = ['workflow-run', 'evidence-handoff', 'Fixture review'];
  assert.equal((await run([...recipe, '--select', `verify=${lookup}`, '--json', '--output', state])).code, EXIT_CODES.SUCCESS);
  const saved = await readFile(state, 'utf8');
  type Run = { state: string; completedSteps: Record<string, unknown>[] } & Record<string, unknown>;
  const changes: readonly ((value: Run) => void)[] = [
    value => { value.retryPolicy = 'fixture'; },
    value => { value.completedSteps[0]!.superseded = true; },
    value => { value.currentStep = { id: value.completedSteps[0]!.id, approvalScope: 'fixture' }; },
    value => { value.state = 'awaiting_other_approval'; },
  ];
  for (const change of changes) {
    const value = JSON.parse(saved) as Run;
    change(value);
    const other = JSON.stringify(value);
    await writeFile(state, other);
    for (const action of [['--json', '--output', state, '--force'], ['--preview', '--json']]) {
      const refused = await run([...recipe, '--resume', state, ...action]);
      assert.equal(refused.code, EXIT_CODES.USAGE);
      assert.equal(refused.stdout, '');
      assert.match(refused.stderr, /does not support.*not changed/u);
      assert.equal(await readFile(state, 'utf8'), other);
    }
  }
  await writeFile(state, saved);
  assert.equal((await run([...recipe, '--resume', state, '--json', '--output', state, '--force'])).code, EXIT_CODES.SUCCESS);
  assert.equal(JSON.parse(await readFile(state, 'utf8')).completedSteps.length, 1);
  assert.deepEqual((await readdir(root)).sort(), ['lookup.json', 'run.json']);
});

test('a failed step keeps its checkpoint and exit status on stdout, in a new file and in place', async (context) => {
  const root = await directory(context), lookup = join(root, 'lookup.json'), state = join(root, 'run.json');
  await writeFile(lookup, await readFile(SAVED_LOOKUP));
  const recipe = ['workflow-run', 'evidence-handoff', 'Fixture review'];
  // A saved Lookup can be verified, but it holds no Cases to package.
  const inputs = ['--select', `verify=${lookup}`, '--select', `package=${lookup}`];
  const printed = await run([...recipe, ...inputs, '--confirm-review', 'package', '--json']);
  assert.equal(printed.code, EXIT_CODES.USAGE);
  const created = await run([...recipe, ...inputs, '--confirm-review', 'package', '--json', '--output', state]);
  assert.equal(created.code, printed.code);
  assert.equal(created.stdout, '');
  assert.equal(await readFile(state, 'utf8'), printed.stdout);

  const steps = async () => {
    const preview = await run([...recipe, '--resume', state, '--preview', '--json']);
    assert.equal(preview.code, EXIT_CODES.SUCCESS, preview.stderr);
    return JSON.parse(preview.stdout).steps.map((step: { state: string }) => step.state);
  };
  assert.deepEqual((await steps()).slice(0, 2), ['retained_complete', 'retryable_failure']);
  for (let pass = 0; pass < 2; pass++) {
    assert.equal((await run([...recipe, '--resume', state, '--confirm-review', 'package', '--json', '--output', state, '--force'])).code, printed.code);
    assert.deepEqual((await steps()).slice(0, 2), ['retained_complete', 'retryable_failure']);
  }
  const text = join(root, 'report.txt');
  assert.equal((await run([...recipe, '--resume', state, '--confirm-review', 'package', '--output', text])).code, printed.code);
  assert.deepEqual((await readdir(root)).sort(), ['lookup.json', 'run.json']);
});

test('a failed collection step is retried from its saved checkpoint', async (context) => {
  const root = await directory(context), state = join(root, 'run.json');
  const args = ['workflow-run', 'domain-triage', 'example.test', '--approve-network', '--json', '--output', state];
  const failed = await run(args, { runUnifiedLookup: async () => { throw new Error('Fixture collector unavailable'); } });
  assert.equal(failed.code, EXIT_CODES.LOOKUP_FAILED);
  assert.equal(JSON.parse(await readFile(state, 'utf8')).state, 'step_failed');
  let requests = 0;
  const retried = await run([...args, '--resume', state, '--force'], { runUnifiedLookup: async () => { requests += 1; return LOOKUP_RESULT; } });
  assert.notEqual(retried.code, EXIT_CODES.LOOKUP_FAILED);
  assert.equal(requests, 1);
  const after = JSON.parse(await readFile(state, 'utf8'));
  assert.notEqual(after.state, 'step_failed');
  assert.ok(after.completedSteps[0].artifact);
});

/** A Lookup within its own limits. Inside a checkpoint, more than 43 levels are nested too deeply to be read again. */
function nestedLookup(depth: number) {
  let nested: unknown = 'value';
  for (let level = 0; level < depth; level++) nested = { nested };
  return { ...LOOKUP_RESULT, availability: { nested } };
}

test('JSON on stdout is written only when the next run can resume it', async () => {
  const args = ['workflow-run', 'domain-triage', 'example.test', '--approve-network'];
  for (const [depth, readable] of [[0, true], [43, true], [44, false], [45, false]] as const) {
    const runUnifiedLookup = async () => nestedLookup(depth);
    const printed = await run([...args, '--json'], { runUnifiedLookup });
    if (readable) {
      assert.notEqual(printed.code, EXIT_CODES.USAGE);
      const step = previewInvestigationRecipe('domain-triage', 'example.test', { resumeInput: printed.stdout, generatedAt: '2026-08-05T05:00:00.000Z' }).steps[0]!;
      assert.match(step.state, /^retained_/u);
    } else {
      assert.equal(printed.code, EXIT_CODES.USAGE);
      assert.equal(printed.stdout, '');
      assert.match(printed.stderr, /cannot be resumed.*nesting limit/u);
    }
    // The text report and a quiet run are not checkpoints, so neither is refused.
    assert.match((await run(args, { runUnifiedLookup })).stdout, /^Investigation run: domain-triage/u);
    const quiet = await run([...args, '--quiet'], { runUnifiedLookup });
    assert.notEqual(quiet.code, EXIT_CODES.USAGE);
    assert.equal(quiet.stdout, '');
  }
});

test('a run that cannot be saved leaves the earlier checkpoint as it was', async (context) => {
  const root = await directory(context), state = join(root, 'run.json');
  const args = ['workflow-run', 'domain-triage', 'example.test', '--approve-network', '--json', '--output', state, '--resume', state, '--force'];
  assert.equal((await run(args.slice(0, 3).concat('--json', '--output', state))).code, EXIT_CODES.SUCCESS);
  const saved = await readFile(state);
  const unchanged = async () => assert.deepEqual(await readFile(state), saved);

  const controller = new AbortController();
  const cancelled = await run(args, { signal: controller.signal, runUnifiedLookup: async () => { controller.abort(); throw controller.signal.reason; } });
  assert.equal(cancelled.code, EXIT_CODES.CANCELLED);
  await unchanged();

  const unreadable = await run(args, { runUnifiedLookup: async () => nestedLookup(44) });
  assert.equal(unreadable.code, EXIT_CODES.USAGE);
  assert.match(unreadable.stderr, /cannot be resumed/u);
  await unchanged();

  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const blocked = await run(args, { runUnifiedLookup: async () => { await chmod(root, 0o500); throw new Error('Fixture collector unavailable'); } });
    await chmod(root, 0o700);
    assert.notEqual(blocked.code, EXIT_CODES.SUCCESS);
    assert.doesNotMatch(blocked.stderr, /checkpoint was saved/u);
    await unchanged();
    await rm(join(root, '.run.json.workflow.lock'));
  }

  const external = '{"fixture":"external"}\n';
  const stale = await run(args, { runUnifiedLookup: async () => { await writeFile(state, external); throw new Error('Fixture collector unavailable'); } });
  assert.equal(stale.code, EXIT_CODES.USAGE);
  assert.equal(await readFile(state, 'utf8'), external);
  // The same file is now a malformed checkpoint, which no step or save can follow.
  const malformed = await run(args);
  assert.equal(malformed.code, EXIT_CODES.USAGE);
  assert.equal(await readFile(state, 'utf8'), external);
  assert.deepEqual(await readdir(root), ['run.json']);
});

test('the runner resumes the locked snapshot and publishes one current checkpoint', async (context) => {
  const root = await directory(context);
  const destination = join(root, 'state.json');
  const args = ['workflow-run', 'domain-triage', 'example.test', '--json', '--output', destination];
  const errors: string[] = [];
  const dependencies = { stdout: { write() {} }, stderr: { write(value: string) { errors.push(value); } } };
  assert.equal(await runCli(args, dependencies), EXIT_CODES.SUCCESS);
  const before = JSON.parse(await readFile(destination, 'utf8'));
  assert.equal(before.state, 'awaiting_network_approval');
  assert.equal(await runCli([...args, '--resume', destination, '--force'], {
    ...dependencies,
    readDiffInput: async () => { throw new Error('The locked snapshot must not be reread through another owner'); },
  }), EXIT_CODES.SUCCESS);
  const after = JSON.parse(await readFile(destination, 'utf8'));
  assert.equal(after.state, before.state);
  assert.deepEqual(after.completedSteps, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(await readdir(root), ['state.json']);
});
