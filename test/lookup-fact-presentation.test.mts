import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DecisionFactContributor, DecisionFactPresentationDescriptor } from '../packages/evidence/decision-fact.mts';
import { decisionFactPresentation, presentLookupContributor } from '../frontend/src/lib/analysis/lookup-fact-presentation.ts';
import { displayKeyFact } from '../frontend/src/lib/analysis/display-key-fact.ts';
import { buildLookupKeyFacts } from '../lib/lookup-key-facts.mts';

test('presentation keeps lifecycle and source clocks separate, including undated sources', () => {
  const facts = buildLookupKeyFacts({
    type: 'domain', observedAt: '2026-10-01T00:00:00Z',
    rdap: { status: 'success', fetchedAt: '2026-09-10T00:00:00+10:00', parsed: { createdDate: '2020-03-01' } },
    availability: { tls: { status: 'partial', certificate: { validTo: '2027-11-01T10:00:00Z' } } },
  });
  const created = displayKeyFact(facts.find(fact => fact.id === 'registration.created')!);
  assert.equal(created.datetime, '2020-03-01');
  assert.match(created.value, /2020/u);
  assert.equal(created.checked?.datetime, '2026-09-09T14:00:00.000Z');
  const expiry = facts.find(fact => fact.id === 'tls.valid_to')!;
  assert.equal(displayKeyFact(expiry).datetime, '2027-11-01T10:00:00.000Z');
  assert.equal(displayKeyFact(expiry).checked, null);
  assert.equal(displayKeyFact({ ...expiry, observedAt: '2027-11-01' }).checked, null);
  assert.equal(displayKeyFact({ ...expiry, value: '2026-02-30' }).value, 'Event time unavailable');
  assert.equal(displayKeyFact({ ...expiry, value: null }).value, 'Not reported; source incomplete');
});

test('contributor presentation preserves independent state and provenance without exporting references', () => {
  const limitations = ['This check was not requested.'];
  const input: DecisionFactContributor = {
    id: 'source-1', label: 'Analyst context', evidenceState: 'not_collected',
    provenance: 'analyst_supplied', observedAt: null, limitations,
    references: ['private-reference-not-for-display'],
  };
  const presented = presentLookupContributor(input);
  assert.deepEqual(presented, {
    id: 'source-1', label: 'Analyst context', evidenceState: 'not_collected',
    evidencePresentation: {
      label: 'Not collected', explanation: 'The source or check was not run for this fact.',
      tone: 'caution', icon: 'collection-not-run',
      assistiveText: 'This evidence was not collected, so there is no collection result to interpret.',
    },
    provenance: 'analyst_supplied',
    provenancePresentation: {
      label: 'Analyst supplied', explanation: 'The contributor was supplied through analyst-controlled context.',
      tone: 'neutral', icon: 'evidence-analyst-supplied',
      assistiveText: 'This contributor came from analyst-supplied context and retains that attribution.',
    },
    observedAt: null, limitations: ['This check was not requested.'],
  });
  assert.equal('references' in presented, false);
  limitations.push('Later source mutation');
  assert.deepEqual(presented.limitations, ['This check was not requested.']);
  for (const value of [presented, presented.limitations, presented.evidencePresentation, presented.provenancePresentation]) {
    assert.equal(Object.isFrozen(value), true);
  }
  assert.equal(Object.isFrozen(input), false);
});

test('descriptor presentation copies only its display fields and does not freeze the input', () => {
  const descriptor: DecisionFactPresentationDescriptor & { internal: string } = {
    label: 'Review', explanation: 'A bounded comparison.', tone: 'neutral',
    icon: 'state-unknown', assistiveText: 'Review remains incomplete.', internal: 'not displayed',
  };
  const result = decisionFactPresentation(descriptor);
  assert.deepEqual(result, {
    label: 'Review', explanation: 'A bounded comparison.', tone: 'neutral',
    icon: 'state-unknown', assistiveText: 'Review remains incomplete.',
  });
  assert.notEqual(result, descriptor);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(descriptor), false);
});
