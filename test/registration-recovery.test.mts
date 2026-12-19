import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registryEvidence } from './registration-recovery-fixture.mts';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import { compareRecoveryPublications } from '../lib/registration-recovery.mts';
import { inspectRegistryAuthorityEdition } from '../packages/investigation/registry-authority-edition.mts';

const now = '2026-06-01T00:00:00.000Z';
const first = '2026-04-01T00:00:00.000Z';
const last = '2026-05-01T00:00:00.000Z';
const domain = 'example.test';

async function publication(fetchedAt: string, registrarIanaId: string, name: string, partial = false) {
  const evidence = registryEvidence(fetchedAt, registrarIanaId, name, partial);
  const file = new Blob([JSON.stringify(evidence)]);
  const reply = await runLookupEvidenceReplayOperation({ kind: 'recovery', file });
  assert.equal(reply.kind, 'recovery');
  return reply.result;
}

test('registrar changes are ordered by registry times, not by the export or notice', async () => {
  const earlier = await publication(first, '900001', 'Example');
  const later = await publication(last, '900002', 'Example');
  const actual = compareRecoveryPublications([later, earlier], domain, now);
  assert.equal(actual.changed, 'id_changed');
  assert.equal(actual.intent, 'unknown');
  assert.deepEqual(actual.holdChanged, ['client']);
  const expected = compareRecoveryPublications([earlier, later], domain, now, { start: first, end: last });
  assert.equal(expected.intent, 'within');
  for (const day of [first, last]) {
    assert.equal(compareRecoveryPublications([earlier, later], domain, now, { start: day, end: day }).intent, 'overlap');
  }
  assert.throws(() => compareRecoveryPublications([earlier, later], domain, now, { start: last, end: first }));
  const html = '<table><tr><th>Terminated Registrar</th><th>Gaining Registrar</th><th>Termination Date</th></tr>' +
    '<tr><td>Example IANA #900001</td><td>Other IANA #900002</td><td>7 March 2026</td></tr></table>';
  const notice = await inspectRegistryAuthorityEdition({ kind: 'transfers', bytes: new TextEncoder().encode(html), tld: 'test',
    previousRegistrarId: actual.before.registrarId!, currentRegistrarId: actual.after.registrarId! });
  assert.equal(notice.kind, 'transfers');
  assert.equal(notice.matches[0]?.terminatedOn, '2026-03-07');
  assert.equal(actual.intent, 'unknown');
  assert.throws(() => compareRecoveryPublications([earlier, earlier], domain, now));
  assert.throws(() => compareRecoveryPublications([earlier, later], 'other.test', now));
  assert.throws(() => compareRecoveryPublications([earlier, later], domain, first));
});

test('a name edit and a partial publication are not transfers', async () => {
  const earlier = await publication(first, '900001', 'Example');
  const renamed = await publication(last, '900001', 'Renamed');
  const partial = await publication(last, '900002', 'Other', true);
  assert.equal(compareRecoveryPublications([earlier, renamed], domain, now).changed, 'display_changed');
  assert.equal(compareRecoveryPublications([earlier, partial], domain, now).changed, 'unknown');
});
