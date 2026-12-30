import '../tools/browser-server-egress-guard.mts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCaseExport, prepareCaseImport, serializeCaseStore, updateCase } from '../packages/cases/case-model.mts';
import { MAX_CASE_STORE_BYTES } from '../packages/contracts/case-portability.mts';
import { readWorkspaceArchive } from '../packages/workspace/workspace-archive.mts';
import { decryptWorkspaceArchive } from '../packages/workspace/workspace-archive-crypto.mts';
import {
  checkWorkspaceReadback, formatWorkspaceSummary, takeWorkspaceVisits, workspaceFixture, workspaceOptions,
} from '../tools/workspace-performance-benchmark.mts';
import { workspaceSummary, type WorkspaceVisit } from '../tools/workspace-performance-measurements.mts';

const draw = (result: number) => ({ result, acknowledged: 5, settled: result + 10, longestGap: 10, offScreen: false });
const sample: WorkspaceVisit = {
  preview: draw(300), merge: draw(400), open: 200, unlock: draw(350), importVerified: 4_000,
  firstCase: draw(50), switchCase: draw(100), save: draw(120), saveVerified: 2_000, lookup: draw(90),
};

test('workspace measurement fixes its fixture and bounds the number of new profiles', () => {
  const parse = (...args: string[]) => workspaceOptions(['--browser', 'chromium', ...args]);
  assert.deepEqual(parse(), { browser: 'chromium', samples: 3, port: 4173, output: null, height: 1200, visitLimitMs: 180_000 });
  assert.equal(parse('--visit-seconds', '360', '--samples', '1').visitLimitMs, 360_000);
  assert.equal(parse('--samples', '20').samples, 20);
  for (const args of [['--samples', '0'], ['--samples', '21'], ['--samples', '0.5'], ['--browser', 'webkit'],
    ['--visit-seconds', '0'], ['--visit-seconds', '361'], ['--visit-seconds', '1.5'], ['--visit-seconds'],
    ['--visit-seconds', '180', '--visit-seconds', '360'], ['--storage', 'plain'], ['--size', 'small'], ['--port', '80'], ['--output']]) {
    assert.throws(() => parse(...args), /Usage:/u);
  }
});

test('a visit timeout names the interrupted readback and cannot admit an unfinished edit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const seconds of [180, 360]) {
    const session = { version: undefined, pageErrors: 0, closers: [] };
    const { summary, visits } = await takeWorkspaceVisits(1, session, new AbortController().signal, async () => async stage => {
      stage('Verify saved Case edit: unlock workspace');
      t.mock.timers.tick(seconds * 1_000 - 1);
      stage('Verify saved Case edit: check edited tag');
      t.mock.timers.tick(1);
      return new Promise<never>(() => {});
    }, seconds * 1_000);
    assert.equal(summary.stopped, 'Visit timed out: Verify saved Case edit: check edited tag');
    assert.equal(summary.complete, false);
    assert.deepEqual(visits, []);
  }
});

test('a quick acknowledgement never covers a slow save, off-screen draw or outlier', () => {
  const slow = { ...sample, save: draw(1_501), saveVerified: 6_001, lookup: { ...draw(20), offScreen: true } };
  const report = workspaceSummary(3, [sample, sample, slow], 0, null);
  assert.equal(report.complete, true);
  assert.equal(report.rows.length, 10);
  assert.equal(report.interactionMs, 100);
  const result = (phase: keyof WorkspaceVisit) => report.rows.find(row => row.phase === phase)!;
  assert.deepEqual(result('save'), { phase: 'save', label: 'Save encrypted Case edit', budgetMs: 1_500, overBudget: 1,
    offScreen: 0, interactionMisses: 3, p50: 120, p95: 1_501, max: 1_501 });
  assert.equal(result('saveVerified').overBudget, 1);
  assert.equal(result('saveVerified').interactionMisses, null);
  assert.equal(result('switchCase').interactionMisses, 0);
  assert.equal(result('unlock').interactionMisses, 3);
  assert.equal(result('unlock').overBudget, 0);
  assert.equal(result('lookup').interactionMisses, 1);
  assert.equal(result('lookup').offScreen, 1);
  assert.equal(result('lookup').overBudget, 0);
  assert.match(formatWorkspaceSummary(report), /Save encrypted Case edit\s+1500\s+120\.0\s+1501\.0\s+1501\.0\s+1\s+3\s+0/u);
});

test('missing stages, errors, interrupted visits and inconsistent clock readings are never complete', () => {
  for (const report of [
    workspaceSummary(1, [sample], 1, null), workspaceSummary(1, [sample], 0, 'Cancelled'),
    workspaceSummary(2, [sample], 0, null), workspaceSummary(1, [], 0, 'Save Case edit'),
  ]) {
    assert.equal(report.complete, false);
    assert.match(formatWorkspaceSummary(report), /INCOMPLETE/u);
    if (report.completed === 0) assert.ok(report.rows.every(row => row.p95 === null && row.overBudget === null && row.interactionMisses === null));
  }
  for (const replacement of [
    { open: NaN }, { importVerified: Infinity }, { saveVerified: 50 }, { importVerified: 600 }, { merge: draw(-2) },
    { switchCase: { ...draw(30), settled: 29 } }, { save: { acknowledged: 1 } }, { lookup: undefined },
  ]) {
    assert.throws(() => workspaceSummary(1, [{ ...sample, ...replacement } as WorkspaceVisit], 0, null));
  }
  assert.throws(() => workspaceSummary(1, [sample, sample], 0, null));
  assert.throws(() => workspaceSummary(0, [], 0, null));
});

test('an interrupted readback contributes no partial times, exposes no error text and closes the session', async () => {
  for (const failure of ['interruption', 'page error', 'missing measurement', 'readback mismatch']) {
    const controller = new AbortController();
    let closed = 0, taken = 0;
    const session = { version: undefined, pageErrors: 0, closers: [() => { closed++; }] };
    const result = await takeWorkspaceVisits(3, session, controller.signal, async () => async stage => {
      if (++taken === 1) return sample;
      stage('Verify saved Case edit');
      if (failure === 'page error') { session.pageErrors++; return sample; }
      if (failure === 'interruption') { controller.abort(); return new Promise<never>(() => {}); }
      if (failure === 'missing measurement') return { ...sample, importVerified: NaN };
      throw new Error('Fixture content must not reach the report.');
    });
    assert.equal(taken, 2);
    assert.equal(closed, 1);
    assert.deepEqual(result.visits, [sample]);
    assert.equal(result.summary.complete, false);
    assert.equal(result.summary.stopped, failure === 'interruption' ? 'Cancelled' : failure === 'page error' ? null : 'Verify saved Case edit');
    assert.equal(JSON.stringify(result).includes('Fixture content'), false);
  }
});

test('the near-full encrypted backup must read back each Case before and after the exact edit', async () => {
  const { expected, backup, lookup } = await workspaceFixture();
  assert.equal(lookup.rdap.parsed.registrar.name, 'Example Registrar');
  assert.ok(lookup.availability.dns.records.mx.length > 1);
  const envelope = JSON.parse(backup.buffer.toString());
  const archive = await readWorkspaceArchive(await decryptWorkspaceArchive(envelope, 'local synthetic archive only'));
  const { cases, added, pruned } = prepareCaseImport([], archive.sections.find(section => section.id === 'cases')!.data);
  assert.equal(added, 500);
  assert.equal(pruned, 0);
  assert.ok(Buffer.byteLength(serializeCaseStore(cases)) > MAX_CASE_STORE_BYTES - 4_096);
  const before = JSON.stringify(buildCaseExport(cases));
  checkWorkspaceReadback(expected, before, false);
  assert.throws(() => checkWorkspaceReadback(expected, before, true), /timestamp/u);
  const save = (id: string) => buildCaseExport(updateCase(cases, id, { tags: ['sample-review'] }, '2026-09-12T00:00:00.000Z').cases);
  const after = save('capacity-case-1');
  after.cases.reverse();
  checkWorkspaceReadback(expected, JSON.stringify(after), true);
  assert.throws(() => checkWorkspaceReadback(expected, JSON.stringify(save('capacity-case-0')), true));
  const changed = after.cases.find(record => record.id === 'capacity-case-1')!;
  changed.tags = [];
  assert.throws(() => checkWorkspaceReadback(expected, JSON.stringify(after), true), /expected records/u);
  const duplicate = buildCaseExport(cases);
  duplicate.cases[0] = duplicate.cases[1]!;
  assert.throws(() => checkWorkspaceReadback(expected, JSON.stringify(duplicate), false), /repeated/u);
  duplicate.cases.pop();
  assert.throws(() => checkWorkspaceReadback(expected, JSON.stringify(duplicate), false), /Unexpected Case export/u);
});
