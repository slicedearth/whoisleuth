import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { certificateRollout, type AssignedSample } from '../frontend/src/lib/analysis/certificate-rollout.ts';
import { exampleRollout as plan } from '../frontend/src/lib/analysis/certificate-rollout-example.ts';
import { runLookupEvidenceReplayOperation } from '../frontend/src/lib/lookup-evidence-replay-worker-model.ts';
import { buildCliLookupDocument } from '../cli/saved-lookup.mts';
import { rolloutSample } from './rollout-sample.mts';

const now = '2026-06-01T00:00:00Z';
const read = (...inputs: AssignedSample[]) => certificateRollout(plan, now, inputs);
async function sample(destination: string, leaf: string, overrides: Record<string, unknown> = {}) {
  const body = JSON.stringify(rolloutSample(leaf, overrides));
  const reply = await runLookupEvidenceReplayOperation({kind:'deployment', file: new Blob([body])});
  assert.equal(reply.kind, 'deployment');
  assert.equal(reply.result.fileDigest, createHash('sha256').update(body).digest('hex'));
  return { ...reply.result, destination };
}

test('a selected file supplies the certificate, name, SNI and port, but not destination attribution', async () => {
  const first = await sample('east-1', plan.previous);
  const second = await sample('east-2', plan.intended);
  const review = read(first, second);
  assert.equal(review.summary, 'Mixed rollout');
  assert.deepEqual(review.rows.map(row => row.result), ['Previous leaf still served','New leaf seen','Not sampled']);
  assert.throws(() => read(first, {...first, destination:'east-3'}));
  assert.throws(() => certificateRollout({...plan, samples:[first]}, now));
  for (const change of [{port:8443},{service:'imap'},{sni:'other.example'},{hostname:'other.example'}]) {
    assert.throws(() => certificateRollout({...plan, plan:{...plan.plan,...change}}, now, [first]));
  }
  for (const change of [{port:undefined},{port:8443},{sniHost:null},{complete:false}]) {
    assert.equal(read(await sample('east-2',plan.intended,change)).tested,0);
  }
  const ct = await sample('east-1',plan.intended,{source:'ct'});
  assert.throws(() => read(ct));
});

test('conflicting files and later incomplete TLS samples cannot carry a past match forward', async () => {
  const first = await sample('east-1', plan.previous);
  const second = await sample('east-1', plan.intended);
  for (const pair of [[first, second], [second, first]]) assert.equal(read(...pair).rows[0]?.result,'Conflicting samples');
  const partial = await sample('east-1', plan.intended, {complete:false, observedAt:'2026-05-18T12:00:00Z'});
  assert.equal(read(second, partial).tested, 0);
});

test('the private saved Lookup reader pins the actual child service and byte identity', async () => {
  const parent = 'store.example';
  const child = 'pay.' + parent;
  const document = buildCliLookupDocument(child, {
    type: 'domain', value: parent, registrableDomain: parent, inputHostname: child, isSubdomain: true,
  }, { diagnostics: { rdap: { status: 'skipped' }, whois: { status: 'skipped' } },
    availability: { domain: parent, observationHostname: child, tls: {
    source: 'tls', scanMode: 'deep', status: 'success', complete: true, truncated: false, sniHost: child,
    port: 443, observedAt: '2026-05-16T12:15:00Z', certificate: { fingerprintSha256: plan.intended },
  } } }, now, 'deep');
  const body = JSON.stringify(document);
  const reply = await runLookupEvidenceReplayOperation({ kind: 'deployment', file: new Blob([body]) });
  assert.equal(reply.kind, 'deployment');
  const assigned = { ...reply.result, destination: 'east-1' };
  assert.equal(assigned.fileDigest, createHash('sha256').update(body).digest('hex'));
  const exact = { ...plan, plan: { ...plan.plan, hostname: child, sni: child } };
  assert.equal(certificateRollout(exact, now, [assigned]).tested, 1);
  const apex = { ...plan, plan: { ...plan.plan, hostname: parent, sni: parent } };
  assert.throws(() => certificateRollout(apex, now, [assigned]));
});
