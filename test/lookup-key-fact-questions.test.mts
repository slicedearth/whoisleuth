import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupKeyFactQuestions } from '../frontend/src/lib/analysis/lookup-key-fact-questions.ts';
import type { LookupClaimReadiness } from '../frontend/src/lib/analysis/lookup-claim-readiness.ts';
import { LOOKUP_CLAIM_READINESS_VERSION, LOOKUP_CLAIM_REQUIREMENTS, type LookupClaimId, type LookupClaimRequirementId } from '../packages/investigation/lookup-claim-readiness.mts';
import { DATE_ONLY_ORDER_UNKNOWN } from '../packages/evidence/registry-dates.mts';
import { buildLookupKeyFacts, lookupKeyFactProvenance } from '../lib/lookup-key-facts.mts';

const facts = buildLookupKeyFacts({ type: 'domain', registrableDomain: 'example.test' });

function readiness(
  open: readonly (readonly [LookupClaimId, readonly LookupClaimRequirementId[]])[],
  disagreements: readonly (readonly [string, string])[] = [],
): LookupClaimReadiness {
  return {
    version: LOOKUP_CLAIM_READINESS_VERSION,
    entries: open.map(([id, needed]) => ({
      id, label: id, state: 'limited' as const, conclusion: '', requiredEvidence: [], missingEvidence: [],
      requiredEvidenceIds: [], missingEvidenceIds: [], limitations: [], href: '#overview' as const,
      requirements: needed.map(requirement => ({
        ...LOOKUP_CLAIM_REQUIREMENTS[requirement], coverageState: 'skipped' as const, state: 'skipped' as const, limitations: [],
      })),
    })),
    disagreements: disagreements.map(([id, field]) => ({ id, field, hypothesis: '', detail: '', basis: [] })),
    counts: { ready: 0, limited: open.length, not_ready: 0 },
    limitation: '',
  };
}

test('an open question appears once, beside its first displayed value, with every source it needs', () => {
  const questions = lookupKeyFactQuestions(readiness([
    ['current-web-observation', ['http-observation', 'tls-observation']],
    ['controlled-change', ['dns-observation', 'registry-rdap']],
  ]), facts);
  assert.deepEqual([...questions].map(([id, items]) => [id, items.map(item => item.id)]), [
    ['http.response_status', ['current-web-observation']],
    ['dns.addresses', ['controlled-change']],
  ]);
  assert.deepEqual(questions.get('http.response_status')?.[0]?.sources, [
    { label: 'HTTP observation', state: 'Not collected', href: '#evidence-http' },
    { label: 'TLS observation', state: 'Not collected', href: '#evidence-tls' },
  ]);
});

test('disagreements stay with the compared value and local reviews are not tied to one', () => {
  const questions = lookupKeyFactQuestions(readiness(
    [['incident-response', ['reviewed-case-recipient']]],
    [['whois-registrar', 'Registrar'], ['registrar-rdap-registrar', 'Registrar'], ['whois-dnssec', 'DNSSEC']],
  ), facts);
  assert.deepEqual([...questions.keys()], ['registration.registrar']);
  assert.deepEqual(questions.get('registration.registrar')?.map(item => item.question), [
    'Why do Registry RDAP and WHOIS differ?', 'Why do Registry RDAP and Registrar RDAP differ?',
  ]);
});

test('questions need a displayed value, so a result without key facts has none', () => {
  assert.equal(lookupKeyFactQuestions(readiness([['current-web-observation', ['http-observation']]]), []).size, 0);
});

test('a list that explains date-only values once still marks each of them', () => {
  const created = { ...facts.find(fact => fact.id === 'registration.created')!, value: '2026-10-04', sourceState: 'success' };
  const dateOnly = { ...created, dateOnlyOrderUnknown: true as const };
  assert.match(lookupKeyFactProvenance(dateOnly), new RegExp(`success · ${DATE_ONLY_ORDER_UNKNOWN}`, 'u'));
  assert.match(lookupKeyFactProvenance(dateOnly, true), /success · date only$/u);
  assert.equal(lookupKeyFactProvenance({ ...created, complete: false }, true), 'Registry RDAP · success · incomplete field');
});
