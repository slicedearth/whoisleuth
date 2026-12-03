import assert from 'node:assert/strict';
import test from 'node:test';
import { caseEscalationMaterial, selectedGenericScope } from '../frontend/src/lib/analysis/case-escalation-review.ts';
import { caseRecordedDeliveries, verifyCaseSentPacket } from '../packages/cases/case-delivery-comparison.mts';
import { readCaseHandoffCopy } from '../packages/cases/case-handoff-comparison.mts';
import { REGISTRY_AUTHORITY_EDITIONS, reviewSelectedRegistryEdition } from '../packages/investigation/registry-authority-edition.mts';
import { correctionFixture } from './case-delivery-correction-fixture.mts';

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

test('escalation material is bound to the matching authorised packet, domain, recipient and dated pin', async () => {
  const fixture = correctionFixture({ domain: 'example.com', audience: 'registrar' });
  const { packet } = await fixture.deliver(fixture.originalId, { category: 'Phishing' });
  fixture.transition(fixture.originalId, 'acknowledged', { sourceClass: 'provider', providerOutcome: 'accepted_for_review' });
  const selected = caseRecordedDeliveries(fixture.record)[0]!;
  const copy = await readCaseHandoffCopy(json(packet.json));
  assert.equal((await verifyCaseSentPacket(copy, selected.receipt)).state, 'matched');
  const review = caseEscalationMaterial(fixture.record.domain, selected, copy);
  assert.equal(review.state, 'review');
  if (review.state !== 'review') assert.fail(review.reason);
  assert.equal(review.target, 'example.com');
  assert.equal(review.route, 'registrar');
  assert.equal(review.category, 'Phishing');
  assert.deepEqual(review.pins.map(pin => pin.id), [fixture.record.evidencePins[0]!.id]);
  assert.deepEqual(review.later.map(event => event.providerOutcome), ['accepted_for_review']);
  assert.equal(caseEscalationMaterial(fixture.record.domain, selected, null).state, 'needs_packet');
  for (const different of [
    { ...selected, action: { ...selected.action, recipient: 'Another contact' } },
    { ...selected, receipt: { ...selected.receipt, recipient: 'Another contact' }, action: { ...selected.action, recipient: 'Another contact' } },
    { ...selected, receipt: { ...selected.receipt, responseObjects: [{ kind: 'hostname' as const, identifier: 'login.example.com', incidentTargetId: null }] } },
  ]) assert.equal(caseEscalationMaterial(fixture.record.domain, different, copy).state, 'blocked');
  assert.equal(caseEscalationMaterial('other.example.com', selected, copy).state, 'blocked');
});

test('country-code delivery and insufficient pin evidence do not complete the worksheet', async () => {
  const country = correctionFixture({ domain: 'example.co.uk', audience: 'registry' });
  const countryPacket = await country.deliver();
  const countryDelivery = caseRecordedDeliveries(country.record)[0]!;
  const countryCopy = await readCaseHandoffCopy(json(countryPacket.packet.json));
  assert.equal(caseEscalationMaterial(country.record.domain, countryDelivery, countryCopy).state, 'blocked');
  const incomplete = correctionFixture({ domain: 'example.com', audience: 'registry' });
  incomplete.change({ evidencePin: { label: 'Only partial evidence', value: 'Fixture', source: 'Supplied file', completeness: 'partial',
    observedAt: '2026-10-03T10:00:00.000Z', observationHostname: 'example.com' } });
  const partial = incomplete.record.evidencePins.find(pin => pin.label === 'Only partial evidence')!;
  const { packet } = await incomplete.deliver(incomplete.originalId, { selectedEvidencePinIds: [partial.id] });
  const review = caseEscalationMaterial(incomplete.record.domain, caseRecordedDeliveries(incomplete.record)[0]!, await readCaseHandoffCopy(json(packet.json)));
  assert.equal(review.state, 'blocked');
  if (review.state !== 'review') assert.match(review.reason, /no complete, dated evidence pin/u);
});

test('only an exact active generic record in the selected edition supports the scope check', async () => {
  const meta = { source: REGISTRY_AUTHORITY_EDITIONS.root.declaredSource, specversion: 1, generated: '2026-10-03T10:00:00Z' };
  const root = (name: string, type: string, status = 'active') => ({ name, type, status });
  const read = (tld: string, ...domains: unknown[]) => reviewSelectedRegistryEdition({ kind: 'root', tld }, json({ meta, domains }));
  const generic = root('com', 'generic');
  assert.equal(selectedGenericScope('com', await read('com', generic)), 'reported_generic');
  assert.equal(selectedGenericScope('com', await read('com', generic, generic)), 'unknown');
  assert.equal(selectedGenericScope('com', await read('com', root('com', 'generic', 'retired'))), 'unknown');
  assert.equal(selectedGenericScope('com', await read('com', root('net', 'generic'))), 'unknown');
  assert.equal(selectedGenericScope('com', await read('net', root('net', 'generic'))), 'unknown');
  assert.equal(selectedGenericScope('uk', await read('uk', root('uk', 'country-code'))), 'country_code');
});
