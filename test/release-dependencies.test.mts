import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import { releaseExample, recoveryExample } from '../frontend/src/lib/analysis/release-example.ts';
import { recoveryDrill } from '../packages/investigation/recovery-drill.mts';
import { selectedHarFixture } from '../fixtures/selected-input-examples.mts';
import { runCli } from '../cli/runner.mts';
import { RELEASE_INPUT_SCHEMA } from '../packages/contracts/release-dependencies.mts';
import { reviewReleaseDependencies } from '../packages/investigation/release-dependencies.mts';

const now = '2026-05-01T00:00:00.000Z';
const target = 'login.example.test';
function release(sequence: number, listed = false) {
  return {
    sequence, version: 'r' + sequence, observedAt: '2026-04-0' + sequence + 'T00:00:00Z',
    support: { from: '2026-04-01T00:00:00Z', until: '2026-06-01T00:00:00Z' }, coverage: 'complete',
    dependencies: [{ host: listed ? target : 'example.test', role: 'callback' }],
  };
}
function inventory(...releases: unknown[]) {
  return { schema: RELEASE_INPUT_SCHEMA, version: 1, service: 'store', target, policy: 'supported_releases', releases,
    sightings: [{ host: target, source: 'dns', observedAt: now }, { host: 'example.test', source: 'har', observedAt: now }] };
}

test('orders by release, retains supported older clients, and distinguishes a gap from reintroduction', () => {
  const review = reviewReleaseDependencies(inventory(release(3, true), release(1, true), release(2)), now);
  assert.deepEqual(review.rows.map(row => [row.reference, row.reintroduced]), [['listed', false], ['not_listed', false], ['listed', true]]);
  assert.deepEqual(review.sightings, [{ host: target, source: 'dns', observedAt: now }]);
  assert.equal(review.references, 2);
  for (const middle of [release(3), { ...release(3), coverage: 'partial' }]) {
    const gap = reviewReleaseDependencies(inventory(release(1, true), middle, release(4, true)), now);
    assert.equal(gap.rows.at(-1)?.reintroduced, false);
    assert.equal(gap.incomplete, true);
  }
  assert.throws(() => reviewReleaseDependencies(inventory(release(1), release(1)), now));
});

test('only explicitly selected service endpoints enter the comparison and no URL is retained', () => {
  const selected = { 'bom-ref': 'id', endpoints: ['https://login.example.test/private?receipt=secret'] };
  const bom = { bomFormat: 'CycloneDX', specVersion: '1.6', services: [selected, { 'bom-ref': 'other', endpoints: ['https://other.example/'] }] };
  const selection = { bom, selection: [{ ref: 'id', role: 'api' }] };
  const data = inventory({ ...release(1), cycloneDx: selection });
  const result = reviewReleaseDependencies(data, now);
  assert.deepEqual(result.rows[0]?.roles, ['api']);
  assert.doesNotMatch(JSON.stringify(result), /private|secret|other\.example/u);
  selected.endpoints = ['mailto:help@example.test'];
  assert.equal(reviewReleaseDependencies(data, now).state, 'incomplete');
  bom.services.push(selected);
  assert.throws(() => reviewReleaseDependencies(data, now));
});

test('strict offline policy distinguishes a reference, unknown support and complete non-listing', async () => {
  for (const [data, state, exit] of [
    [inventory(release(1, true), release(2)), 'reference_found', 4],
    [inventory({ ...release(1), support: null }), 'incomplete', 4],
    [inventory({ ...release(1), coverage: 'partial' }), 'incomplete', 4],
    [inventory(release(1), {...release(2, true), support: { from: '2026-06-01T00:00:00Z', until: '2026-07-01T00:00:00Z' }}), 'reference_found', 4],
    [inventory({...release(1, true), support: null}), 'reference_found', 4],
    [inventory(release(1), {...release(2), observedAt: '2026-03-15T00:00:00Z'}), 'incomplete', 4],
    [inventory(release(1)), 'not_listed', 0],
  ] as const) {
    let output = '';
    const code = await runCli(['review-evidence', 'input.json', '--strict-exit', '--json'], {
      readArtifactInput: () => JSON.stringify(data), now: () => now,
      stdout: { write: (value: string) => { output += value; } }, stderr: { write() {} },
      runUnifiedLookup: async () => { throw new Error('Unexpected collection'); },
    });
    assert.equal(code, exit);
    assert.equal(JSON.parse(output).result.state, state);
  }
});

test('the worker only returns the time and position of the selected endpoint in each source', async () => {
  const hostname = 'request.example';
  const dns = [hostname, 'later.example'].map(query =>
    JSON.stringify({ ts: Date.parse(now) / 1000, query, qtype: 1, rcode: 0, uid: 'not-retained' })).join('\n');
  for (const [source, file, at] of [
    ['dns', new Blob([dns]), now],
    ['har', new Blob([Uint8Array.from(selectedHarFixture())]), '2026-09-20T00:01:00.000Z'],
  ] as const) {
    const reply = await runLookupEvidenceReplayOperation({
      kind: 'endpoint_sightings', source, file, hostname, at: '2026-10-11T12:00:00Z',
    });
    assert.equal(reply.kind, 'endpoint_sightings');
    assert.deepEqual(reply.result.rows, [{ source, at, position: 1 }]);
  }
});

test('the downloadable inventories show a returning dependency and a usable alternative recovery path', () => {
  const at = '2026-07-01T00:00:00Z';
  const review = reviewReleaseDependencies(releaseExample, at);
  assert.equal(review.state, 'reference_found');
  assert.deepEqual(review.rows.filter(row => row.reintroduced).map(row => row.sequence), [3]);
  const recovery = recoveryDrill(recoveryExample, at);
  assert.equal(recovery.outcome, 'available');
  assert.deepEqual(recovery.path, ['registration', 'recovery-mail', 'sign-in', 'spare-device']);
});
