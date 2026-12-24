import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLookupSummaryModel } from '../frontend/src/lib/analysis/lookup-summary-model.ts';
import { buildFixtureRegistrarStanding as buildRegistrarStanding } from './registrar-standing-fixture.mts';
import { compareRegistrySources } from '../lib/registry-comparison.mts';

function lifecycle(created: string, expires: string, updated: string,
  source = 'Registry RDAP', sourceState = 'success', observedAt: string | null = null) {
  const fact = (value: string) => ({ value, source, sourceState, observedAt });
  return { created: fact(created), expires: fact(expires), updated: fact(updated) };
}

test('each registration inspector includes conflicts from the real comparison producer', () => {
  const rdap = { registrar: 'Registry Registrar', statuses: ['ok'],
    lifecycle: { createdDate: '2020-01-01', expiryDate: '2027-01-01', updatedDate: '2026-01-01' } };
  const whois = { registrar: 'WHOIS Registrar', statuses: ['clientHold'],
    createdDate: '2021-01-01', expiryDate: '2028-01-01', updatedDate: '2026-02-01' };
  const comparison = compareRegistrySources(rdap, whois, { rdapStatus: 'success', whoisStatus: 'success' });
  const summary = buildLookupSummaryModel({ rdapParsed: rdap, whoisParsed: whois,
    registryComparison: comparison, availability: { state: 'registered', source: 'rdap' },
    lifecycle: lifecycle(rdap.lifecycle.createdDate, rdap.lifecycle.expiryDate, rdap.lifecycle.updatedDate) });
  for (const [inspector, field] of [['Registration', 'Statuses'], ['Registrar', 'Registrar'],
    ['Created', 'Created'], ['Expires', 'Expires'], ['Updated', 'Last updated']]) {
    const conflict = comparison.fields.find(item => item.label === field);
    assert.equal(conflict?.status, 'conflict', `${field} must actually conflict`);
    assert.ok(summary.facts.find(fact => fact.label === inspector)?.provenance.conflicts
      .includes(`${conflict!.rdapDisplay} differs from ${conflict!.whoisDisplay}`), inspector);
  }
});

test('the registrar headline is incomplete when its own source or whole answer is limited', () => {
  const coverage = (id: 'rdap' | 'whois', diagnostic: object, answer: object) => buildLookupSummaryModel({
    diagnostics: { rdap: { status: 'success' }, [id]: { status: 'success', ...diagnostic } }, [id]: answer,
    rdapParsed: { domain: 'example.test', registrar: { name: 'Example Registrar' } }, domain: 'example.test',
    availability: { state: 'registered', source: 'rdap' },
  }).facts.find(fact => fact.label === 'Registrar')?.provenance.completeness;
  assert.equal(coverage('rdap', {}, {}), 'success');
  for (const limit of [{ complete: false }, { truncated: true }]) {
    assert.equal(coverage('rdap', limit, {}), 'success · incomplete field');
    assert.equal(coverage('rdap', {}, limit), 'success · incomplete field');
    assert.equal(coverage('whois', limit, limit), 'success');
  }
});

test('website coverage reflects the source outcome rather than enabled Deep capabilities', () => {
  for (const [http, expected] of [
    [undefined, 'unknown'], [{ status: 'error', complete: false }, 'unknown'],
    [{ status: 'skipped', complete: false }, 'unknown'], [{ status: 'partial', complete: false }, 'partial'],
    [{ status: 'success', complete: true }, 'complete'], [{ status: 'success' }, 'unknown'],
  ] as const) {
    const summary = buildLookupSummaryModel({ availability: { deepScanComplete: true, http } });
    assert.equal(summary.facts.find(fact => fact.label === 'Website')?.provenance.completeness, expected);
  }
});

test('builds bounded assessment signals and separately attributed diagnostics', () => {
  const summary = buildLookupSummaryModel({
    availability: {
      state: 'registered',
      confidence: 'high',
      registrar: { name: 'Example Registrar' },
      domainAgeDays: 4,
      expiresInDays: 40,
      privacyProtected: true,
      activityStatus: 'active',
      websiteProbeDetail: 'HTTPS content responded.',
      source: 'rdap',
      hasMx: true,
      hasSpf: false,
      hasDmarc: false,
      phishingLanguageMatch: 'Verify your account',
    },
    profileSignals: {
      faviconNearMatch: true,
      reusesOfficialAssets: true,
    },
    idnAnalysis: {
      mixedScript: true,
      referenceMatches: [{ domain: 'reference.example.test' }],
    },
    rdapParsed: {
      conformance: ['rdap_level_0'],
      serverTruncated: true,
      serverTruncationReasons: ['privacy policy'],
    },
    whoisParsed: {},
    registrarRdap: {
      status: 'success',
      endpoint: 'https://registrar-rdap.example.test',
      parsed: { conformance: ['rdap_level_0'] },
    },
    registrarStanding: buildRegistrarStanding({
      registrarIanaId: '900003',
      now: new Date('2026-09-03T12:00:00.000Z'),
    }),
    registryComparison: {
      fields: [{
        label: 'Registrar',
        status: 'conflict',
        assessment: 'The registry and WHOIS publications differ.',
      }],
    },
    diagnostics: {
      rdap: {
        status: 'success',
        endpoint: 'https://rdap.example.test',
        fetchedAt: '2026-03-02T03:04:05.000Z',
        attempts: [{
          endpoint: 'https://rdap.example.test',
          outcome: 'success',
          status: 200,
        }],
        registrar: { status: 'success', endpoint: 'https://registrar-rdap.example.test' },
      },
      whois: { status: 'partial', attempts: [{ outcome: 'timeout' }, { outcome: 'success' }] },
      availability: { status: 'success' },
      reverseDns: { status: 'not_found' },
    },
    lifecycle: lifecycle('2026-01-02T03:04:05.000Z', '2027-01-02T03:04:05.000Z', '2026-02-02T03:04:05.000Z'),
  });

  assert.equal(summary.facts.find((fact) => fact.label === 'Registration')?.value, 'registered');
  assert.equal(summary.facts.find((fact) => fact.label === 'Registrar')?.value, 'Example Registrar');
  assert.deepEqual(
    summary.facts.find((fact) => fact.label === 'Registration')?.provenance.sources,
    ['Registry RDAP'],
  );
  assert.match(
    summary.facts.find((fact) => fact.label === 'Registrar')?.provenance.conflicts[0] || '',
    /publications differ/u,
  );
  assert.ok(summary.signals.some((signal) => signal.label === 'Favicon near-match' && signal.tone === 'warn'));
  assert.ok(summary.signals.some((signal) => signal.label === 'Mixed-script IDN' && signal.tone === 'warn'));
  assert.ok(summary.signals.some((signal) => signal.label === 'Privacy protected' && signal.tone === 'neutral'));
  assert.ok(summary.signals.some((signal) => signal.label.includes('Active') && signal.tone === 'neutral'));
  assert.ok(summary.signals.some((signal) => signal.label === 'Official termination notice found' && signal.tone === 'warn'));
  assert.match(
    summary.signals.find((signal) => signal.label === 'Official termination notice found')?.detail || '',
    /does not classify this domain/u,
  );
  assert.equal(summary.diagnostics.find((item) => item.source === 'whois')?.label, 'partial');
  assert.match(summary.diagnostics.find((item) => item.source === 'whois')?.detail || '', /attempts: timeout → success/u);
  assert.deepEqual(summary.diagnostics[0]?.conformance, ['rdap_level_0']);
  assert.equal(summary.diagnostics[0]?.attempts[0]?.outcome, 'success');
  assert.ok(summary.diagnostics.some((item) => item.source === 'registrar RDAP'));
  assert.equal(summary.diagnostics.at(-1)?.source, 'reverse DNS');
});

test('age and remaining days describe only the selected lifecycle dates', () => {
  const createdDateIso = '2025-01-01T00:00:00.000Z';
  const expiryDateIso = '2026-01-01T00:00:00.000Z';
  for (const same of [false, true]) {
    const summary = buildLookupSummaryModel({
      availability: { createdDateIso, expiryDateIso, domainAgeDays: 4, expiresInDays: 361 },
      lifecycle: lifecycle(same ? createdDateIso : '2021-01-01', same ? expiryDateIso : '2029-01-01', '2025-01-03'),
    });
    for (const label of ['Created', 'Expires']) {
      const detail = summary.facts.find(fact => fact.label === label)!.detail;
      assert.equal(detail === 'Registry lifecycle date', !same);
    }
  }
});

test('bounds hostile strings and preserves unknown source states', () => {
  const summary = buildLookupSummaryModel({
    availability: {
      state: `unknown\u0000${'x'.repeat(800)}`,
      confidence: '',
    },
    diagnostics: {
      rdap: { endpoint: `https://rdap.example.test/${'x'.repeat(4_000)}` },
      whois: {},
      availability: {},
    },
  });

  assert.ok((summary.facts[0]?.value.length || 0) <= 320);
  assert.ok((summary.facts[0]?.provenance.normalization.length || 0) <= 320);
  assert.equal(summary.diagnostics.map((item) => item.label).join(','), 'unknown,unknown,unknown');
  assert.ok((summary.diagnostics[0]?.detail.length || 0) <= 2_400);
  assert.equal(summary.signals.length, 0);
});

test('unsupported protocol diagnostics explain service discovery rather than claiming a failed publication', () => {
  const summary = buildLookupSummaryModel({ diagnostics: {
    rdap: { status: 'unsupported' }, whois: { status: 'unsupported' }, availability: { status: 'complete' },
  } });
  for (const source of summary.diagnostics.slice(0, 2)) {
    assert.equal(source.status, 'unsupported');
    assert.match(source.detail, /No (?:RDAP|WHOIS) service.*not a failed lookup/u);
    assert.doesNotMatch(source.route, /endpoint was selected|response follows/u);
    assert.equal(source.endpoint, '');
  }
  const failed = buildLookupSummaryModel({ diagnostics: { rdap: { status: 'error', errorCode: 'RDAP_UPSTREAM_FAILED' } } });
  assert.equal(failed.diagnostics[0]?.status, 'error');
  assert.match(failed.diagnostics[0]?.detail ?? '', /RDAP_UPSTREAM_FAILED/u);
});

test('attributes each fallback registration fact to the publication that supplied it', () => {
  const whoisTime = '2026-03-01T01:02:03.000Z';
  const summary = buildLookupSummaryModel({
    availability: {
      state: 'registered',
      confidence: 'high',
      source: 'rdap',
      registrar: 'WHOIS Registrar',
      createdDateIso: '2020-01-01T00:00:00.000Z',
      expiryDateIso: '2027-01-01T00:00:00.000Z',
    },
    rdapParsed: { domain: 'EXAMPLE.TEST', lifecycle: {} },
    whoisParsed: {
      registrar: 'WHOIS Registrar',
      createdDateIso: '2020-01-01T00:00:00.000Z',
      expiryDateIso: '2027-01-01T00:00:00.000Z',
      updatedDateIso: '2026-02-01T00:00:00.000Z',
      lifecycle: {},
    },
    diagnostics: {
      rdap: { status: 'success', fetchedAt: '2026-03-02T01:02:03.000Z' },
      whois: { status: 'partial', queriedAt: whoisTime },
      availability: { status: 'complete' },
    },
    lifecycle: lifecycle('2020-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z',
      'WHOIS', 'partial', whoisTime),
  });

  for (const label of ['Registrar', 'Created', 'Expires', 'Updated']) {
    const fact = summary.facts.find((candidate) => candidate.label === label);
    assert.deepEqual(fact?.provenance.sources, ['WHOIS']);
    assert.equal(fact?.provenance.observedAt, '01 Mar 2026, 01:02:03 UTC');
    assert.equal(fact?.provenance.completeness, 'partial');
  }
  assert.deepEqual(summary.facts.find((fact) => fact.label === 'Registration')?.provenance.sources, ['Registry RDAP']);
});
