import assert from 'node:assert/strict';
import { relationshipObservation } from '../packages/comparison/relationship-evidence.mts';
import test from 'node:test';
import { createCase } from '../frontend/src/lib/analysis/case-model.ts';
import {
  buildBulkRiskComparison,
  buildBulkRiskPresentation,
  buildBulkResultDisplayRows,
  comparableBulkRiskScore,
  countBulkRouteFilters,
  matchesBulkRouteFilter,
  toBulkRouteTriageRow,
} from '../frontend/src/lib/analysis/bulk-route-model.ts';
import type { ScanResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { RISK_MODEL_VERSION } from '../packages/analysis/risk-scoring.mts';
import { normalizeCtProvenance } from '../packages/investigation/ct-results.mts';
import { requiredValue } from './value-assertions.mts';

function result(overrides: Partial<ScanResult> = {}): ScanResult {
  const domain = overrides.domain ?? 'candidate.example';
  const base: ScanResult = {
    domain,
    status: 'complete',
    availability: 'registered',
    confidence: 'high',
    registrar: 'Example Registrar',
    activity: 'Active site',
    risk: 75,
    opportunity: 20,
    mutationTypes: ['dictionary'],
    trusted: null,
    error: '',
    saved: {
      domain,
      scanDepth: 'deep',
      webCollectionQuality: { version: 1, page: 'complete', favicon: 'complete', combined: 'complete' },
      availability: 'registered',
      registrarName: 'Example Registrar',
      nameservers: ['ns1.example'],
      faviconHash: null,
      faviconPHash: null,
      riskModelVersion: RISK_MODEL_VERSION,
      riskScore: 75,
      riskFactors: [{ label: 'Observed review signal', points: 12 }],
      mutationTypes: ['dictionary'],
      profileContext: {
        sourceState: 'ready',
        activeProfileId: null,
        profileUpdatedAt: null,
        limitation: '',
      },
    },
    nameservers: ['ns1.example'],
    faviconHash: null,
    faviconPHash: null,
    faviconMatch: false,
    faviconNearMatch: false,
    reusesOfficialAssets: false,
    hasPasswordField: false,
    hasExternalFormAction: null,
    hasExternalPasswordForm: null,
    phishingLanguageMatch: null,
    registrant: null,
    abuseEvidence: null,
    ct: null,
    idn: null,
    dns: null,
    dnssec: null,
    relationship: relationshipObservation({}),
    sourceCoverage: [{ source: 'lookup', state: 'complete' }],
  };
  return {
    ...base,
    ...overrides,
    saved: { ...base.saved, ...overrides.saved, domain },
  };
}

test('centralizes Bulk filter counts and trusted-domain risk semantics', () => {
  const rows = [
    result(),
    result({ domain: 'trusted.example', trusted: 'official', risk: 90 }),
    result({ domain: 'available.example', availability: 'available', risk: null }),
    result({ domain: 'failed.example', status: 'error', availability: 'error', risk: null }),
  ];
  assert.deepEqual(countBulkRouteFilters(rows), {
    all: 4,
    available: 1,
    registered: 2,
    high_risk: 1,
    trusted: 1,
    profile_unevaluated: 0,
    errors: 1,
  });
  assert.equal(matchesBulkRouteFilter(rows[0]!, {
    filter: 'high_risk',
    mutationFilter: 'dictionary',
    signalFilters: new Set(),
  }), true);
  assert.equal(matchesBulkRouteFilter(rows[1]!, {
    filter: 'high_risk',
    mutationFilter: '',
    signalFilters: new Set(),
  }), false);
});

test('distinguishes profile-unevaluated rows from false trust and high Risk', () => {
  const row = result({
    risk: 90,
    trusted: null,
    saved: {
      profileContext: {
        sourceState: 'unavailable',
        activeProfileId: null,
        profileUpdatedAt: null,
        limitation: 'Profile context unavailable.',
      },
    } as ScanResult['saved'],
  });
  assert.equal(countBulkRouteFilters([row]).high_risk, 0);
  assert.equal(countBulkRouteFilters([row]).trusted, 0);
  assert.equal(countBulkRouteFilters([row]).profile_unevaluated, 1);
  assert.equal(matchesBulkRouteFilter(row, {
    filter: 'profile_unevaluated',
    mutationFilter: '',
    signalFilters: new Set(),
  }), true);
});

test('identifies which Brand Profile context was retained with a Risk result', () => {
  const knownNoProfile = result();
  const context = knownNoProfile.saved.profileContext;
  const withContext = (profileContext: typeof context) => result({
    saved: { ...knownNoProfile.saved, profileContext },
  });
  const contexts = [
    [knownNoProfile, 'No profile applied'],
    [withContext({ ...context, activeProfileId: 'profile-1', profileUpdatedAt: '2026-07-20T00:00:00Z' }), 'Profile applied'],
    [withContext({ ...context, sourceState: 'mixed' }), 'Mixed profile context'],
    [withContext({ ...context, sourceState: 'unavailable' }), 'Profile context unavailable'],
  ] as const;
  for (const [row, label] of contexts) {
    assert.ok(buildBulkRiskPresentation(row, buildBulkRiskComparison([row])).provenanceLabel.startsWith(label));
  }
});

test('derives one transient comparable cohort and keeps incompatible Risk evidence inconclusive', () => {
  const comparable = result({ domain: 'comparable.example', risk: 12 });
  const peer = result({ domain: 'peer.example', risk: 84 });
  const partial = result({
    domain: 'partial.example',
    risk: 4,
    sourceCoverage: [{ source: 'lookup', state: 'partial' }],
  });
  const legacy = result({
    domain: 'legacy.example',
    risk: 92,
    saved: { riskModelVersion: 7 } as ScanResult['saved'],
  });
  const comparison = buildBulkRiskComparison([comparable, peer, partial, legacy]);
  assert.equal(comparison.comparableCount, 2);
  assert.equal(comparison.inconclusiveCount, 2);
  assert.equal(comparableBulkRiskScore(comparable, comparison), 12);
  assert.equal(comparableBulkRiskScore(partial, comparison), null);
  assert.equal(buildBulkRiskPresentation(comparable, comparison).band, 'lower');
  assert.equal(buildBulkRiskPresentation(comparable, comparison).summary, 'Lower review priority. A low score doesn’t establish that a domain is safe.');
  assert.equal(buildBulkRiskPresentation(partial, comparison).label, 'Inconclusive');
  assert.match(buildBulkRiskPresentation(partial, comparison).summary, /partial or unavailable/u);
  assert.equal(buildBulkRiskPresentation(legacy, comparison).exactScore, 92);
  assert.match(buildBulkRiskPresentation(legacy, comparison).summary, /model v7 is not comparable/u);
});

test('incomplete web collection cannot enter live Bulk score bands, sorting or filters', () => {
  const complete = result({ domain: 'complete.example', risk: 12 });
  for (const webCollectionQuality of [undefined, { version: 1, page: 'complete', favicon: 'unknown', combined: 'partial' } as const]) {
    const row = result({ domain: 'partial.example', risk: 2, saved: { webCollectionQuality } as ScanResult['saved'] });
    const comparison = buildBulkRiskComparison([complete, row]);
    assert.equal(comparison.comparableCount, 1);
    assert.equal(comparableBulkRiskScore(row, comparison), null);
    assert.equal(buildBulkRiskPresentation(row, comparison).label, 'Inconclusive');
    assert.equal(buildBulkRiskPresentation(row, comparison).exactScore, 2);
    assert.match(buildBulkRiskPresentation(row, comparison).summary, /web collection/iu);
  }
});

test('builds triage and table rows without route-owned transformation logic', () => {
  const row = result({
    faviconNearMatch: true,
    abuseEvidence: { abuseEmail: 'abuse@example.test' },
  });
  const caseRecord = createCase({ domain: row.domain, disposition: 'suspicious', source: 'bulk' });
  assert.equal(toBulkRouteTriageRow(row, caseRecord).caseDisposition, 'suspicious');
  assert.equal(matchesBulkRouteFilter(row, {
    filter: 'all',
    mutationFilter: '',
    signalFilters: new Set(['favicon']),
  }), true);

  const display = buildBulkResultDisplayRows({
    visibleResults: [row],
    allResults: [row],
    shortlistedDomains: new Set([row.domain]),
    caseByDomain: new Map([[row.domain, caseRecord]]),
    reviewStateByDomain: new Map([[row.domain, 'reviewing']]),
    mutationLabels: { dictionary: 'Dictionary term' },
  })[0]!;
  assert.equal(display.resultIndex, 0);
  assert.equal(display.shortlisted, true);
  assert.equal(display.mutationLabel, 'Dictionary term');
  assert.equal(display.reviewState, 'reviewing');
  assert.equal(display.risk.modelLabel, `Risk model v${RISK_MODEL_VERSION}`);
  assert.equal(display.risk.exactScore, 75);
  assert.match(display.risk.factors[0]?.label ?? '', /Observed review signal/u);
  assert.match(display.responseHref, /monitor\?case=/u);
});

test('explains missing website evidence without changing the retained activity or mail flags', () => {
  const missing = result({ activity: '—' });
  const fast = result({ activity: '— · MX+SPF', saved: { ...missing.saved, scanDepth: 'fast' } });
  const partial = result({ activity: '—', saved: {
    ...missing.saved, webCollectionQuality: { version: 1, page: 'partial', favicon: 'complete', combined: 'partial' },
  } });
  const unavailable = result({ activity: '—', saved: {
    ...missing.saved, webCollectionQuality: { version: 1, page: 'unavailable', favicon: 'unknown', combined: 'partial' },
  } });
  const active = result();
  const failed = result({ activity: '—', status: 'error' });
  const rows = [fast, partial, unavailable, missing, active, failed];
  const display = buildBulkResultDisplayRows({
    visibleResults: rows, allResults: rows, shortlistedDomains: new Set(), caseByDomain: new Map(),
    reviewStateByDomain: new Map(), mutationLabels: {},
  });
  assert.deepEqual(display.map(row => row.activity), [
    'Not collected · MX+SPF', 'Website evidence incomplete', 'Website evidence unavailable',
    'Website status unknown', 'Active site', 'No website result retained',
  ]);
  assert.equal(fast.activity, '— · MX+SPF');
});

test('Bulk rows compare the earliest logged certificate with the current registration date', () => {
  const ct = { firstObservedAt: '2019-06-10T12:00:00.000Z', lastObservedAt: '2026-06-01T00:00:00.000Z', certificateCount: 3, hostnames: ['candidate.example'] };
  const display = (createdDate: string | null) => buildBulkResultDisplayRows({
    visibleResults: [result({ ct, registrationCreation: createdDate ? { createdAt: createdDate, source: 'Registry RDAP' } : null })],
    allResults: [], shortlistedDomains: new Set(), caseByDomain: new Map(), reviewStateByDomain: new Map(), mutationLabels: {},
  })[0]!.ct!;
  const earlier = display('2024-03-01T00:00:00.000Z');
  assert.equal(earlier.firstObservedAt, ct.firstObservedAt);
  assert.equal(earlier.priorRegistration.state, 'earlier_observation');
  assert.equal(earlier.priorRegistration.observations[0]?.daysBeforeRegistration, 1725);
  assert.equal(display('2019-06-09T00:00:00.000Z').priorRegistration.state, 'no_earlier_observation');
  assert.equal(display(null).priorRegistration.state, 'not_comparable');
  assert.equal(earlier.chronologyContradicted, false);
});

test('Bulk rows do not compare a contradictory certificate chronology with the registration date', () => {
  // A Discover candidate whose source reported first after last, carried through the handoff.
  const ct = requiredValue(normalizeCtProvenance({ firstObservedAt: '2025-01-01T00:00:00Z', lastObservedAt: '2019-01-01T00:00:00Z', certificateCount: 1 }));
  const display = buildBulkResultDisplayRows({
    visibleResults: [result({ ct, registrationCreation: { createdAt: '2024-03-01T00:00:00.000Z', source: 'Registry RDAP' } })],
    allResults: [], shortlistedDomains: new Set(), caseByDomain: new Map(), reviewStateByDomain: new Map(), mutationLabels: {},
  })[0]!.ct!;
  assert.equal(display.chronologyContradicted, true);
  assert.equal(display.firstObservedAt, '2019-01-01T00:00:00.000Z', 'the ordered pair is still shown');
  assert.equal(display.priorRegistration.state, 'not_comparable');
  assert.deepEqual(display.priorRegistration.observations, []);
});

test('Bulk rows show a Discover popularity rank with the selected list digest', () => {
  const popularity = { rank: 42, listSha256: 'c'.repeat(64) };
  const rows = buildBulkResultDisplayRows({
    visibleResults: [result({ popularity }), result({ domain: 'unranked.example' })],
    allResults: [], shortlistedDomains: new Set(), caseByDomain: new Map(), reviewStateByDomain: new Map(), mutationLabels: {},
  });
  assert.deepEqual(rows.map((row) => row.popularity), [popularity, null]);
});

test('Bulk compares only a creation date from a successful, complete registration source', () => {
  const ct = { firstObservedAt: '2019-06-10T12:00:00.000Z', lastObservedAt: '2026-06-01T00:00:00.000Z', certificateCount: 1, hostnames: [] };
  // The saved display value alone, without a qualified source, is not compared.
  const display = buildBulkResultDisplayRows({
    visibleResults: [result({ ct, registrationCreation: null, saved: { createdDate: '2024-03-01T00:00:00.000Z' } as Partial<ScanResult['saved']> as ScanResult['saved'] })],
    allResults: [], shortlistedDomains: new Set(), caseByDomain: new Map(), reviewStateByDomain: new Map(), mutationLabels: {},
  })[0]!.ct!;
  assert.equal(display.priorRegistration.state, 'not_comparable');
  assert.match(display.priorRegistration.limitations[0] ?? '', /successful, complete registration source/u);
});
