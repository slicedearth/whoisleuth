import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { caseExposureCohortCandidates } from '../frontend/src/lib/analysis/case-exposure-cohort.ts';
import { migrationDesiredEvidence, migrationDomainChoices, migrationSubject } from '../frontend/src/lib/analysis/dns-migration-workbench.ts';
import type { BrandProfile } from '../frontend/src/lib/analysis/brand-profile-model.ts';

const NOW = '2026-03-01T00:00:00.000Z';

test('the replay cohort lists only exact retained hostnames and campaigns that already include the Case', () => {
  let record = createCase({ domain: 'shared.example', incidentTarget: 'https://cdn.shared.example/login' }, NOW);
  record = updateCase([record], record.id, { evidencePin: { label: 'Pinned host', value: 'Pinned host', source: 'Fixture', observedAt: NOW, completeness: 'complete', observationHostname: 'help.shared.example' } }, NOW).record;
  const candidates = caseExposureCohortCandidates(record, [
    { id: 'joined', name: 'Joined campaign', domains: ['shared.example', 'sibling.example'] },
    { id: 'other', name: 'Unrelated campaign', domains: ['unrelated.example'] },
  ]);
  assert.deepEqual(candidates.map(item => item.hostname), ['cdn.shared.example', 'help.shared.example', 'shared.example', 'sibling.example']);
  assert.deepEqual(candidates.find(item => item.hostname === 'shared.example')?.sources, ['Campaign: Joined campaign', 'Case domain']);
  assert.ok(!candidates.some(item => item.hostname === 'unrelated.example'));
});

test('migration subjects keep register provenance and an unconfigured profile is not treated as expected settings', () => {
  const profile = { id: 'p', officialDomains: ['beta.example', 'alpha.example'], desiredPostureBaselines: [] } as unknown as BrandProfile;
  const choices = migrationDomainChoices(profile, null);
  assert.deepEqual(choices.map(item => [item.domain, item.classification]), [['alpha.example', null], ['beta.example', null]]);
  assert.deepEqual(migrationSubject(choices[0]!), { hostname: 'alpha.example', role: 'domain', parent: 'alpha.example',
    register: { classification: null, provenance: ['Brand Profile official domain'] } });
  assert.equal(migrationSubject(choices[0]!, 'www.alpha.example').role, 'service_hostname');
  assert.deepEqual(migrationDesiredEvidence(profile, 'alpha.example', NOW), { configured: false, nameservers: [], tlsSpkiSha256: null, updatedAt: null, rows: [] });
});
