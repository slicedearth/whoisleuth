import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { compareCaseHandoffCopies, readCaseHandoffCopy } from '../packages/cases/case-handoff-comparison.mts';
import {
  caseHandoffChangeGroup,
  caseDeliveryEvidenceTiming,
  caseRecordedDeliveries,
  caseHandoffCopyFromPacket,
  groupCaseHandoffComparison,
  verifyCaseSentPacket,
  verifiedDeliveryPinInventory,
  caseDeliveryCopyKey,
  compareCaseDeliveryOriginals,
} from '../packages/cases/case-delivery-comparison.mts';
import type { CaseResponsePacket } from '../packages/cases/case-response-packet-types.mts';

const PACKET_PATH = new URL('./fixtures/case-lifecycle/case-response-packet-v14.json', import.meta.url);
const packetBytes = readFileSync(PACKET_PATH);
const packet = JSON.parse(packetBytes.toString('utf8')) as CaseResponsePacket;
const receipt = { caseId: packet.case.id, target: packet.case.domain, packetDigestSha256: packet.integrity.digestSha256, packetVersion: packet.schemaVersion };

describe('sent packet comparison', () => {
  test('a file digest alone cannot establish a matching packet reference', () => {
    const digest = 'a'.repeat(64);
    const reference = { id: 'evidence-1', label: 'Retained original', digestSha256: digest, byteLength: 10,
      mediaType: 'application/octet-stream', capturedAt: '2026-10-01T00:00:00.000Z', source: 'Fixture', limitations: [] };
    const entry = { id: 'artifact-1', contentDigestSha256: `sha256:${digest}`, byteLength: 6 };
    const review = compareCaseDeliveryOriginals([reference], [entry]);
    assert.equal(review.rows[0]?.state, 'length_mismatch');
    assert.deepEqual(review.rows[0]?.matchingIds, []);
    assert.deepEqual(review.unreferencedIds, []);
    const duplicate = { ...entry, id: 'artifact-2', byteLength: 10 };
    const matches = compareCaseDeliveryOriginals([reference], [duplicate, { ...duplicate, id: 'artifact-3' }]);
    assert.deepEqual(matches.rows[0]?.matchingIds, ['artifact-2', 'artifact-3']);
  });

  test('the comparison shows the later current pin date, not an earlier capture date', async () => {
    const { correctionFixture } = await import('./case-delivery-correction-fixture.mts');
    const fixture = correctionFixture();
    fixture.change({ evidencePin: { label: 'Not selected for the sent packet', source: 'Selected fixture', value: 'Observation', observedAt: '2026-09-24T00:00:00Z' } });
    const earlierPin = fixture.record.evidencePins.at(-1)!;
    const original = fixture.record.evidencePins[0]!;
    const delivered = await fixture.deliver(fixture.originalId, { selectedEvidencePinIds: [original.id] });
    fixture.change({ evidencePin: { label: 'Older capture added after delivery', source: 'Selected fixture', value: 'Another observation', observedAt: '2026-09-20T00:00:00Z' } });
    const laterPin = fixture.record.evidencePins.at(-1)!;
    const sentCopy = await readCaseHandoffCopy(new TextEncoder().encode(JSON.stringify(delivered.packet.json)));
    assert.equal((await verifyCaseSentPacket(sentCopy, delivered.receipt)).state, 'matched');
    const deliveries = caseRecordedDeliveries(fixture.record);
    const inventory = await verifiedDeliveryPinInventory(sentCopy, deliveries);
    assert.equal(inventory?.key, caseDeliveryCopyKey(delivered.receipt));
    assert.notEqual(inventory?.key, caseDeliveryCopyKey({ ...delivered.receipt, target: 'other.example.test' }));
    assert.deepEqual([...(inventory?.pinIds ?? [])], [original.id]);
    const altered = { ...sentCopy, record: { ...sentCopy.record, selectedEvidence: [] } };
    assert.equal(await verifiedDeliveryPinInventory(altered, deliveries), null, 'a claimed digest is not proof');
    assert.equal(await verifiedDeliveryPinInventory(sentCopy, []), null, 'no receipt cannot establish omission');
    const current = await fixture.preparePacket(fixture.originalId, { selectedEvidencePinIds: [original.id, earlierPin.id, laterPin.id] });
    const timing = caseDeliveryEvidenceTiming(sentCopy, current.json, fixture.record, delivered.event.occurredAt);
    assert.deepEqual(timing.included.map(pin => pin.id), [original.id]);
    assert.deepEqual(timing.laterDated.map(row => [row.pin.id, row.pinDate]), [[laterPin.id, laterPin.createdAt]]);
    assert.deepEqual(timing.availabilityUnknown.map(row => row.pin.id), [earlierPin.id]);
  });
  test('accepts only the exact packet a receipt recorded', async () => {
    const sent = await readCaseHandoffCopy(new Uint8Array(packetBytes));
    assert.deepEqual(await verifyCaseSentPacket(sent, receipt), { state: 'matched' });
    // Reformatting the file does not change the canonical packet it carries.
    const reformatted = await readCaseHandoffCopy(new TextEncoder().encode(JSON.stringify(packet)));
    assert.deepEqual(await verifyCaseSentPacket(reformatted, receipt), { state: 'matched' });

    const other = await verifyCaseSentPacket(sent, { ...receipt, packetDigestSha256: 'f'.repeat(64) });
    assert.equal(other.state, 'mismatched');
    assert.match(other.state === 'mismatched' ? other.reason : '', /not the one recorded/u);
    assert.equal((await verifyCaseSentPacket(sent, { ...receipt, caseId: 'another-case' })).state, 'mismatched');
    assert.equal((await verifyCaseSentPacket(sent, { ...receipt, packetVersion: 13 })).state, 'mismatched');
    const tampered = { ...sent, record: { ...sent.record, generatedAt: '2026-08-23T00:00:00.000Z' } };
    const tamperedResult = await verifyCaseSentPacket(tampered, receipt);
    assert.match(tamperedResult.state === 'mismatched' ? tamperedResult.reason : '', /integrity block/u);
  });

  test('groups a new recipient apart from a regenerated timestamp, and every row lands in one group', async () => {
    const sent = caseHandoffCopyFromPacket(packet);
    const current = caseHandoffCopyFromPacket({
      ...packet,
      generatedAt: '2026-08-23T00:00:00.000Z',
      recipientRoute: { ...packet.recipientRoute!, contact: 'abuse@other.example.test' },
      selectedEvidence: [],
    });
    const comparison = compareCaseHandoffCopies(sent, current);
    const groups = groupCaseHandoffComparison(comparison, 'response_packet');
    assert.deepEqual(groups.map((group) => group.group), ['evidence', 'recipient_scope', 'issuance']);
    assert.equal(groups.reduce((total, group) => total + group.comparison.rows.length, 0), comparison.rows.length);
    const changed = (group: string) => groups.find((item) => item.group === group)!.comparison.rows
      .filter((row) => row.state !== 'unchanged').map((row) => row.field);
    assert.deepEqual(changed('recipient_scope'), ['recipientRoute']);
    assert.deepEqual(changed('issuance'), ['generatedAt']);
    assert.deepEqual(changed('evidence'), []);
  });

  test('keys a delivery by its action and event, since event IDs repeat across actions', async () => {
    const { correctionFixture } = await import('./case-delivery-correction-fixture.mts');
    const fixture = correctionFixture();
    const first = await fixture.deliver();
    fixture.change({ action: { type: 'internal_review', recipient: 'Second review desk', contactSource: 'Reviewed fixture route',
      routeObservedAt: '2026-10-03T10:00:00.000Z', responseObjects: fixture.objects } });
    const secondId = fixture.record.actions.at(-1)!.id;
    const second = await fixture.deliver(secondId);
    const record = structuredClone(fixture.record);
    record.actions.find((action) => action.id === secondId)!.history.find((event) => event.id === second.event.id)!.id = first.event.id;
    const deliveries = caseRecordedDeliveries(record);
    assert.equal(deliveries.length, 2);
    assert.equal(new Set(deliveries.map((item) => item.key)).size, 2);
    assert.deepEqual(new Set(deliveries.map((item) => item.receipt.recipient)), new Set(['Example review desk', 'Second review desk']));
  });

  test('files unrecognised fields as claims or evidence, never as routine issuance', () => {
    assert.equal(caseHandoffChangeGroup('response_packet', 'aNewDisclosureField'), 'evidence');
    assert.equal(caseHandoffChangeGroup('response_packet', 'integrity'), 'issuance');
    assert.equal(caseHandoffChangeGroup('case_export', 'actions'), 'recipient_scope');
    assert.equal(caseHandoffChangeGroup('case_export', 'evidencePins'), 'evidence');
  });
});
