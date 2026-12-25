import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDomainControlCentre, buildNameserverDependencyPreview, nameserverDependencyOptions } from '../frontend/src/lib/analysis/domain-control-centre.ts';
import type { BrandProfile, DesiredPostureBaseline } from '../frontend/src/lib/analysis/brand-profile-model.ts';
import { postureObservation, postureSource } from './posture-observation-fixture.mts';

const NOW = '2026-08-05T10:00:00.000Z';

function baseline(domain: string, overrides: Partial<DesiredPostureBaseline> = {}): DesiredPostureBaseline {
  return {
    version: 1,
    domain,
    nameservers: ['ns1.example.invalid', 'ns2.example.invalid'],
    ds: [],
    mx: [],
    caa: [],
    tlsIssuer: '',
    tlsSanPatterns: [],
    tlsSpkiSha256: '',
    registrarLock: 'required',
    renewalReviewAt: null,
    zoneIntent: 'active_service',
    lifecycle: 'active',
    recoveryDependency: 'Reviewed registrar account',
    approvedChangeWindows: [],
    suppressions: [],
    note: '',
    previousObservation: null,
    observationHistory: [],
    updatedAt: NOW,
    ...overrides,
  };
}

function profile(baselines: DesiredPostureBaseline[]): BrandProfile {
  return {
    id: 'profile-1',
    name: 'Example',
    officialDomains: ['one.example.invalid', 'two.example.invalid', 'three.example.invalid'],
    productNames: [], tlds: [], approvedPartnerDomains: [], allowlistedDomains: [], allowlistedRegistrars: [], candidateObservations: [], candidateExceptions: [],
    officialChannels: [], rightsReferences: [],
    dkimSelectors: [], retiredDkimSelectors: [], mailProtectionProfile: 'standard', protectionAttestations: [],
    desiredPostureBaselines: baselines,
    trademarkOwner: '', trademarkRegistration: '', officialFaviconHash: '', officialFaviconPHash: '', pageBaseline: null,
    createdAt: NOW, updatedAt: NOW,
  };
}

test('summarises baseline coverage, change windows, lifecycle and exact shared dependencies', () => {
  const observation = postureObservation(profile([]), 'one.example.invalid', {
    observedAt: '2026-08-05T09:00:00.000Z',
    checks: [{ id: 'nameservers', status: 'pass' as const, records: ['ns2.example.invalid', 'ns1.example.invalid'], sourceContext: postureSource('dns_ns', '2026-08-05T09:00:00.000Z') }],
  });
  const report = buildDomainControlCentre(profile([
    baseline('one.example.invalid', {
      previousObservation: observation,
      observationHistory: [observation],
      approvedChangeWindows: [{ id: 'change-window-1', startsAt: '2026-08-05T09:30:00.000Z', endsAt: '2026-08-05T10:30:00.000Z', summary: 'Reviewed migration' }],
    }),
    baseline('two.example.invalid', { lifecycle: 'retiring' }),
  ]), NOW);

  assert.deepEqual(report.counts, {
    domains: 3,
    baselines: 2,
    retainedObservations: 1,
    plannedOrActiveChanges: 1,
    retiringOrRetired: 1,
  });
  assert.equal(report.rows[0]?.nameserverPreflight, 'aligned');
  assert.equal(report.rows[0]?.activeWindow?.summary, 'Reviewed migration');
  assert.equal(report.rows[2]?.nameserverPreflight, 'not_configured');
  assert.deepEqual(report.concentrations.map((item) => [item.kind, item.domains.length]), [
    ['nameserver_set', 2],
    ['recovery_dependency', 2],
  ]);
});

test('does not treat incomplete retained nameserver evidence as drift', () => {
  const report = buildDomainControlCentre(profile([
    baseline('one.example.invalid', {
      previousObservation: {
        observedAt: NOW,
        checks: [{ id: 'nameservers', status: 'info', records: [] }],
      },
    }),
  ]), NOW);
  assert.equal(report.rows[0]?.nameserverPreflight, 'incomplete');
});

const PORTFOLIO = ['alpha.example.invalid', 'beta.example.invalid', 'gamma.example.invalid', 'delta.example.invalid',
  'epsilon.example.invalid', 'zeta.example.invalid', 'eta.example.invalid', 'theta.example.invalid'];

function portfolio(baselines: DesiredPostureBaseline[]): BrandProfile {
  return { ...profile(baselines), officialDomains: PORTFOLIO };
}

test('previews one nameserver across overlapping expected sets and admitted retained answers only', () => {
  const shell = portfolio([]);
  const ns = (records: string[], observedAt: string, options: { state?: 'complete' | 'partial'; domain?: string; captured?: string } = {}) =>
    postureObservation(shell, options.domain ?? 'alpha.example.invalid', {
      observedAt: options.captured ?? observedAt,
      checks: [{ id: 'nameservers', status: 'pass' as const, records, sourceContext: postureSource('dns_ns', observedAt, options.state ?? 'complete') }],
    });
  const retained = (domain: string, observation: ReturnType<typeof ns>) => ({ previousObservation: observation, observationHistory: [observation] });
  const shared = 'NS2.Shared.Example.Invalid.';
  const tied = [ns(['ns2.shared.example.invalid'], '2026-08-05T08:00:00.000Z', { domain: 'zeta.example.invalid' }),
    ns(['ns9.other.example.invalid'], '2026-08-05T08:00:00.000Z', { domain: 'zeta.example.invalid' })];
  const report = portfolio([
    // Overlapping but not identical expected sets.
    baseline('alpha.example.invalid', { nameservers: ['ns1.alpha.example.invalid', 'ns2.shared.example.invalid'],
      ...retained('alpha.example.invalid', ns(['ns2.shared.example.invalid', 'ns1.alpha.example.invalid'], '2026-08-05T09:00:00.000Z')) }),
    baseline('beta.example.invalid', { nameservers: ['ns2.shared.example.invalid', 'ns3.beta.example.invalid'],
      ...retained('beta.example.invalid', ns(['ns3.beta.example.invalid', 'ns4.beta.example.invalid'], '2026-08-05T09:00:00.000Z', { domain: 'beta.example.invalid' })) }),
    // Partial and older retained answers stay unassessed.
    baseline('gamma.example.invalid', { nameservers: ['ns2.shared.example.invalid'],
      ...retained('gamma.example.invalid', ns(['ns2.shared.example.invalid'], '2026-08-05T09:00:00.000Z', { domain: 'gamma.example.invalid', state: 'partial' })) }),
    baseline('delta.example.invalid', { nameservers: ['ns2.shared.example.invalid'],
      ...retained('delta.example.invalid', ns(['ns2.shared.example.invalid'], '2026-06-01T09:00:00.000Z', { domain: 'delta.example.invalid' })) }),
    // Another host's observation and a tied latest cohort are not used.
    baseline('epsilon.example.invalid', { nameservers: [], recordModes: { nameservers: 'observe_only' },
      ...retained('epsilon.example.invalid', ns(['ns2.shared.example.invalid'], '2026-08-05T09:00:00.000Z', { domain: 'alpha.example.invalid' })) }),
    baseline('zeta.example.invalid', { nameservers: ['ns2.shared.example.invalid'], previousObservation: tied[1]!, observationHistory: tied }),
    baseline('eta.example.invalid', { nameservers: [], recordModes: { nameservers: 'expect_none' } }),
  ]);

  const options = nameserverDependencyOptions(report, NOW);
  assert.deepEqual(options.options, ['ns1.alpha.example.invalid', 'ns2.shared.example.invalid', 'ns3.beta.example.invalid', 'ns4.beta.example.invalid']);
  assert.equal(options.omitted, 0);

  const preview = buildNameserverDependencyPreview(report, shared, NOW);
  assert.ok(preview);
  assert.equal(preview.nameserver, 'ns2.shared.example.invalid');
  const byDomain = new Map(preview.rows.map((row) => [row.domain, row]));
  assert.deepEqual(preview.rows.map((row) => [row.domain, row.declaration, row.retained]), [
    ['alpha.example.invalid', 'includes', 'includes'],
    ['beta.example.invalid', 'includes', 'excludes'],
    ['gamma.example.invalid', 'includes', 'unassessed'],
    ['delta.example.invalid', 'includes', 'unassessed'],
    ['epsilon.example.invalid', 'not_declared', 'unassessed'],
    ['zeta.example.invalid', 'includes', 'unassessed'],
    ['eta.example.invalid', 'excludes', 'unassessed'],
    ['theta.example.invalid', 'not_declared', 'unassessed'],
  ]);
  assert.deepEqual(preview.counts, { declared: 5, retainedIncludes: 1, retainedExcludes: 1, unassessed: 6 });
  assert.equal(byDomain.get('alpha.example.invalid')?.evidence.sourceObservedAt, '2026-08-05T09:00:00.000Z');
  assert.deepEqual(byDomain.get('beta.example.invalid')?.evidence.records, ['ns3.beta.example.invalid', 'ns4.beta.example.invalid']);
  assert.match(byDomain.get('gamma.example.invalid')?.evidence.limitation ?? '', /incomplete/u);
  assert.equal(byDomain.get('gamma.example.invalid')?.evidence.records, null);
  assert.deepEqual(byDomain.get('gamma.example.invalid')?.evidence.retainedValues, ['ns2.shared.example.invalid']);
  assert.match(byDomain.get('delta.example.invalid')?.evidence.limitation ?? '', /more than 30 days old/u);
  assert.match(byDomain.get('epsilon.example.invalid')?.evidence.limitation ?? '', /different target/u);
  assert.match(byDomain.get('zeta.example.invalid')?.evidence.limitation ?? '', /share the latest capture time/u);
  assert.match(byDomain.get('theta.example.invalid')?.evidence.limitation ?? '', /No retained posture observation/u);

  const narrower = buildNameserverDependencyPreview(report, 'ns1.alpha.example.invalid', NOW);
  assert.deepEqual(narrower?.rows.slice(0, 2).map((row) => [row.declaration, row.retained]), [['includes', 'includes'], ['excludes', 'excludes']]);
  assert.equal(buildNameserverDependencyPreview(report, 'not a nameserver', NOW), null);
});

test('shows the shared parent of expected or retained nameserver names, and nothing when none are known', () => {
  const row = (overrides: Partial<DesiredPostureBaseline>) => buildDomainControlCentre(profile([baseline('one.example.invalid', overrides)]), NOW).rows[0]?.nameserverNames;
  assert.deepEqual(row({ nameservers: ['ns1.dns.invalid', 'ns2.dns.invalid'] }), { basis: 'expected', summary: 'All 2 names are under dns.invalid.' });
  assert.deepEqual(row({ nameservers: ['ns1.dns.invalid', 'ns2.dns.invalid', 'ns1.other.invalid'] }), { basis: 'expected', summary: '2 of 3 names are under dns.invalid.' });
  assert.deepEqual(row({ nameservers: ['ns1.dns.invalid', 'ns1.other.invalid'] }), { basis: 'expected', summary: '2 names under 2 different parent domains.' });
  assert.equal(buildDomainControlCentre(profile([]), NOW).rows[0]?.nameserverNames, null);
});
