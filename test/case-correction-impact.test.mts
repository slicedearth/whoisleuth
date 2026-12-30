import assert from 'node:assert/strict';
import test from 'node:test';
import { caseCorrectionImpact } from '../packages/cases/case-correction-impact.mts';
import { caseDeliveryCopyKey, caseHandoffCopyFromPacket, caseRecordedDeliveries, verifiedDeliveryPinInventory } from '../packages/cases/case-delivery-comparison.mts';
import { caseEvidenceTrail } from '../frontend/src/lib/analysis/case-evidence-trail.ts';
import { correctionFixture } from './case-delivery-correction-fixture.mts';

const inventoriesOf = async (record: ReturnType<typeof correctionFixture>['record'], packets: readonly Parameters<typeof caseHandoffCopyFromPacket>[0][]) => {
  const found = await Promise.all(packets.map(packet => verifiedDeliveryPinInventory(caseHandoffCopyFromPacket(packet), caseRecordedDeliveries(record))));
  return new Map(found.flatMap(item => item ? [[item.key, item.pinIds] as const] : []));
};

test('one claim joins its pins, the decisions that share them and only verified packet contents', async () => {
  const fixture = correctionFixture(), first = fixture.record.evidencePins[0]!;
  fixture.change({ evidencePin: { label: 'Unlinked observation', source: 'Fixture', value: 'Other', observedAt: '2026-09-24T00:00:00Z' } });
  const second = fixture.record.evidencePins.at(-1)!;
  fixture.change({ assertion: { kind: 'fact', statement: 'The form accepted real credentials.', evidenceRelations: [{ evidencePinId: first.id, stance: 'supports' }] } });
  const claim = fixture.record.assertions.at(-1)!;
  fixture.change({ assertion: { kind: 'hypothesis', statement: 'An unrelated claim.', evidenceRelations: [{ evidencePinId: second.id, stance: 'supports' }] } });
  fixture.change({ decision: { summary: 'Shares the pin', rationale: 'Reviewed', confidence: 'low', confidenceBasis: 'One capture', evidencePinIds: [first.id, second.id] } });
  fixture.change({ decision: { summary: 'Cites another pin', rationale: 'Reviewed', confidence: 'low', confidenceBasis: 'One capture', evidencePinIds: [second.id] } });
  const included = await fixture.deliver(fixture.originalId, { selectedEvidencePinIds: [first.id] });
  const omitted = await fixture.deliver(fixture.originalId, { selectedEvidencePinIds: [second.id] });

  const before = JSON.stringify(fixture.record), unknown = caseCorrectionImpact(fixture.record, claim.id)!;
  assert.deepEqual(unknown.pins.map(item => [item.pin.id, item.stance]), [[first.id, 'supports']]);
  assert.deepEqual(unknown.decisions.map(item => [item.decision.summary, item.pinIds]), [['Shares the pin', [first.id]]]);
  assert.deepEqual(unknown.otherClaims, []);
  assert.deepEqual(unknown.deliveries.map(item => item.includedPinIds), [null, null], 'a packet that was not supplied stays unknown');
  assert.ok(unknown.deliveries.every(item => item.unavailable), 'no draft is offered from a decision or a receipt alone');

  const known = caseCorrectionImpact(fixture.record, claim.id, await inventoriesOf(fixture.record, [included.packet.json, omitted.packet.json]))!;
  const of = (event: { id: string }, impact = known) => impact.deliveries.find(item => item.event.id === event.id)!;
  assert.deepEqual([of(included.event).includedPinIds, of(included.event).unavailable], [[first.id], null]);
  assert.deepEqual(of(omitted.event).includedPinIds, []);
  assert.ok(of(omitted.event).unavailable, 'a verified packet without the pins gives no reason to correct it');
  assert.equal(JSON.stringify(fixture.record), before);
  assert.equal(caseCorrectionImpact(fixture.record, 'missing'), null);
});

test('a Case trail follows recorded references, not matching text, timestamps or packet receipts', async () => {
  const fixture = correctionFixture();
  const first = fixture.record.evidencePins[0]!;
  fixture.change({ evidencePin: {
    label: first.label, source: first.source, value: first.value, observedAt: first.observedAt,
  } });
  const second = fixture.record.evidencePins.at(-1)!;
  assert.notEqual(second.id, first.id);
  fixture.change({ assertion: { kind: 'fact', statement: 'Counterexample',
    evidenceRelations: [{ evidencePinId: first.id, stance: 'contradicts' }] } });
  fixture.change({ decision: { summary: 'Revisit', rationale: 'Reviewed', confidence: 'low',
    confidenceBasis: 'One capture', evidencePinIds: [second.id] } });
  await fixture.deliver(fixture.originalId, { selectedEvidencePinIds: [first.id] });
  const record = fixture.record;
  const links = caseEvidenceTrail(record, first.id)!;
  assert.ok(links.entries.some(row => row.kind === 'Claim' && row.detail === 'contradicts · Counterexample'));
  assert.ok(!links.entries.some(row => row.kind === 'Decision' && row.detail === 'Revisit'));
  const other = caseEvidenceTrail(record, second.id)!;
  assert.deepEqual(other.entries.map(row => row.detail), ['Revisit']);
  assert.equal(caseEvidenceTrail({ ...record, evidencePins: [first, first] }, first.id), null);
  assert.equal(caseEvidenceTrail(record, 'unknown'), null);
});

test('corrections are listed by exact delivery, and an unfinished one is not offered again', async () => {
  const fixture = correctionFixture(), pin = fixture.record.evidencePins[0]!;
  fixture.change({ assertion: { kind: 'fact', statement: 'The form accepted real credentials.', evidenceRelations: [{ evidencePinId: pin.id, stance: 'supports' }] } });
  const claim = fixture.record.assertions.at(-1)!, first = await fixture.deliver(), second = await fixture.deliver();
  const packets = [first.packet.json, second.packet.json];
  fixture.change({ action: fixture.correctionInput(first.event.id) });
  const correction = fixture.record.actions.at(-1)!;
  const review = async () => { const impact = caseCorrectionImpact(fixture.record, claim.id, await inventoriesOf(fixture.record, packets))!; return [first, second].map(({ event }) => impact.deliveries.find(item => item.event.id === event.id)!); };
  let [one, two] = await review();
  assert.deepEqual([one!.corrections.map(action => action.id), two!.corrections], [[correction.id], []]);
  assert.ok(one!.unavailable);
  assert.equal(two!.unavailable, null, 'the other delivery of the same action is separate');
  await fixture.deliver(correction.id);
  [one, two] = await review();
  assert.equal(one!.corrections[0]!.state, 'submitted');
  assert.equal(one!.unavailable, null, 'a delivered correction does not close the matter');
  assert.equal(caseCorrectionImpact(fixture.record, claim.id)!.deliveries.length, 3);
});

test('a claim without retained pins connects to nothing, and a forged copy proves nothing', async () => {
  const fixture = correctionFixture();
  fixture.change({ assertion: { kind: 'hypothesis', statement: 'No evidence yet.' } });
  const delivered = await fixture.deliver(), impact = caseCorrectionImpact(fixture.record, fixture.record.assertions.at(-1)!.id)!;
  assert.deepEqual([impact.pins, impact.decisions, impact.deliveries], [[], [], []]);
  const forged = { ...delivered.packet.json, selectedEvidence: [] };
  assert.equal((await inventoriesOf(fixture.record, [forged])).has(caseDeliveryCopyKey(delivered.receipt)), false);
});
