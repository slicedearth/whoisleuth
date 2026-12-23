import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBulkPeerOutlierExport,
  buildBulkPeerOutlierMatrix,
  filterBulkPeerOutlierRows,
} from '../frontend/src/lib/analysis/bulk-peer-outliers.ts';
import { buildBulkDomainComparison } from '../packages/investigation/bulk-domain-comparison.mts';
import { toBulkSessionResult, type ScanResult } from '../frontend/src/lib/analysis/bulk-result-model.ts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';

function row(domain: string, overrides: Partial<ScanResult> = {}): ScanResult {
  return {
    domain,
    status: 'complete',
    availability: 'registered',
    confidence: 'high',
    registrar: 'Common Registrar',
    activity: 'active',
    risk: 10,
    opportunity: 0,
    mutationTypes: [],
    trusted: null,
    error: '',
    saved: {
      domain,
      capturedAt: '2026-07-31T00:00:00.000Z',
      source: 'lookup',
      scanDepth: 'deep',
      webCollectionQuality: capturedWebCollectionQuality('complete', 'complete'),
      activityStatus: 'active',
      availability: 'registered',
      confidence: 'high',
      registrarName: 'Common Registrar',
      nameservers: ['ns1.example.test', 'ns2.example.test'],
      hasMx: true,
      hasNullMx: false,
      hasSpf: true,
      hasDmarc: true,
      faviconHash: 'a'.repeat(64),
      faviconPHash: null,
      riskModelVersion: 1,
      riskScore: 10,
      riskFactors: [],
      opportunityScore: 0,
      opportunityFactors: [],
      mutationTypes: [],
      profileContext: {
        sourceState: 'ready',
        activeProfileId: null,
        profileUpdatedAt: null,
        limitation: '',
      },
    },
    nameservers: ['ns1.example.test', 'ns2.example.test'],
    faviconHash: 'a'.repeat(64),
    faviconPHash: null,
    faviconMatch: false,
    faviconNearMatch: false,
    reusesOfficialAssets: false,
    hasPasswordField: false,
    hasExternalFormAction: false,
    phishingLanguageMatch: null,
    registrant: null,
    abuseEvidence: null,
    ct: null,
    idn: null,
    dns: {
      status: 'success',
      records: {
        a: ['192.0.2.10'],
        aaaa: [],
        cname: [],
        caa: [],
      },
    },
    dnssec: 'signed',
    comparisonEvidence: {
      version: 1,
      technology: {
        state: 'success',
        ids: ['shop-platform', 'web-framework'],
        truncated: false,
      },
      tls: {
        state: 'success',
        issuerLabel: 'Common Issuing CA',
        spkiSha256: 'd'.repeat(64),
      },
    },
    relationship: {
      version: 2,
      nameservers: ['ns1.example.test', 'ns2.example.test'],
      ipAddresses: ['192.0.2.10'],
      trackingIdentifiers: ['google-analytics:G-COMMON'],
      officialAssetHosts: ['cdn.example.test'],
      faviconHash: 'a'.repeat(64),
      faviconPHash: null,
      certificateFingerprint: 'b'.repeat(64),
      truncated: false,
    },
    sourceCoverage: [
      { source: 'rdap', state: 'complete' },
      { source: 'dns', state: 'complete' },
    ],
    ...overrides,
  } as ScanResult;
}

test('limited publication and TLS data remain context, not scored peer differences', () => {
  const peers = ['a.example', 'b.example', 'c.example', 'd.example'].map(domain => row(domain));
  const limited = row('limited.example');
  limited.sourceCoverage = [{ source: 'rdap', state: 'partial' }, { source: 'tls', state: 'partial' }];
  limited.saved.registrarName = limited.registrar = 'Partial registrar';
  limited.nameservers = ['ns.partial.example'];
  Object.assign(limited.comparisonEvidence!.tls, { state: 'partial', issuerLabel: 'Other issuer', spkiSha256: 'a'.repeat(64) });
  const review = buildBulkPeerOutlierMatrix([...peers, limited]);
  assert.deepEqual(review.rows.find(item => item.domain === limited.domain)?.findings.map(item => item.dimension), ['source_coverage']);
  const comparison = buildBulkDomainComparison(toBulkSessionResult(peers[0]!), toBulkSessionResult(limited));
  for (const id of ['registrar', 'nameservers', 'tls-issuer', 'tls-spki']) {
    assert.equal(comparison?.rows.find(item => item.id === id)?.state, 'unavailable', id);
  }
});

test('peer outliers require a local majority and exclude unavailable values', () => {
  const rows = [
    row('one.example'),
    row('two.example'),
    row('three.example'),
    row('different.example', {
      registrar: 'Different Registrar',
      nameservers: ['ns9.example.test'],
      saved: {
        ...row('temporary.example').saved,
        registrarName: 'Different Registrar',
        nameservers: ['ns9.example.test'],
      },
    }),
    row('missing.example', {
      registrar: '',
      nameservers: [],
      saved: { ...row('temporary.example').saved, registrarName: '', nameservers: [] },
    }),
  ];
  const matrix = buildBulkPeerOutlierMatrix(rows);
  const different = matrix.rows.find((item) => item.domain === 'different.example');
  assert.ok(different?.findings.some((finding) => finding.dimension === 'registrar'));
  assert.ok(different?.findings.some((finding) => finding.dimension === 'nameserver_set'));
  assert.ok((different?.reviewScore ?? 0) > 0);
  assert.equal(different?.strongFindingCount, 0);
  assert.equal(different?.findings[0]?.strength, 'moderate');
  assert.equal(different?.findings[0]?.baselineShare, 0.75);
  assert.equal(matrix.rows.some((item) => item.domain === 'missing.example'), false);
  assert.equal(matrix.dimensions.find((item) => item.id === 'registrar')?.excludedCount, 1);
});

test('a nameserver set at the compact retention bound cannot establish an outlier or equality', () => {
  const names = Array.from({ length: 20 }, (_, i) => 'ns' + i + '.example');
  const peers = ['a', 'b', 'c', 'd'].map(name => row(name + '.example', { nameservers: [...names, 'tail.example'] }));
  const other = row('other.example', { nameservers: [...names, 'other.example'] });
  const pair = buildBulkDomainComparison(toBulkSessionResult(peers[0]!), toBulkSessionResult(other));
  assert.equal(pair?.rows.find(item => item.id === 'nameservers')?.state, 'unavailable');
  const matrix = buildBulkPeerOutlierMatrix([...peers, other]);
  assert.ok(!matrix.rows.some(item => item.findings.some(finding => finding.dimension === 'nameserver_set')));
});

test('small or fragmented cohorts do not manufacture outliers', () => {
  assert.equal(buildBulkPeerOutlierMatrix([row('one.example'), row('two.example')]).rows.length, 0);
  const fragmented = buildBulkPeerOutlierMatrix([
    row('one.example', { registrar: 'Registrar One' }),
    row('two.example', { registrar: 'Registrar Two' }),
    row('three.example', { registrar: 'Registrar Three' }),
  ]);
  assert.equal(fragmented.rows.some((item) => item.findings.some((finding) => finding.dimension === 'registrar')), false);
});

test('display placeholders and unavailable registration sources cannot form a registrar baseline', () => {
  const unavailable = Array.from({ length: 4 }, (_, index) => row(`missing-${index}.example`, {
    registrar: '—',
    saved: { ...row('temporary.example').saved, registrarName: '—' },
    sourceCoverage: [{ source: 'rdap', state: 'unavailable' }],
  }));
  const matrix = buildBulkPeerOutlierMatrix([...unavailable, row('observed.example')]);
  assert.equal(matrix.dimensions.some((item) => item.id === 'registrar'), false);
  assert.equal(matrix.rows.some((item) => item.domain === 'observed.example' && item.findings.some((finding) => finding.dimension === 'registrar')), false);
});

test('peer outliers compare bounded relationship evidence without adding collection', () => {
  const rows = [
    row('one.example'),
    row('two.example'),
    row('three.example'),
    row('different.example', {
      comparisonEvidence: {
        version: 1,
        technology: { state: 'success', ids: ['different-platform'], truncated: false },
        tls: {
          state: 'success',
          issuerLabel: 'Different Issuing CA',
          spkiSha256: 'e'.repeat(64),
        },
      },
      relationship: {
        ...row('temporary.example').relationship,
        trackingIdentifiers: ['google-analytics:G-DIFFERENT'],
        officialAssetHosts: ['assets.different.example'],
        certificateFingerprint: 'c'.repeat(64),
      },
    }),
    row('unavailable.example', {
      relationship: {
        ...row('temporary.example').relationship,
        trackingIdentifiers: [],
        officialAssetHosts: [],
        certificateFingerprint: null,
      },
    }),
  ];
  const matrix = buildBulkPeerOutlierMatrix(rows);
  const different = matrix.rows.find((item) => item.domain === 'different.example');
  assert.ok(different?.findings.some((finding) => finding.dimension === 'tracking_identifier_set'));
  assert.ok(different?.findings.some((finding) => finding.dimension === 'official_asset_host_set'));
  assert.ok(different?.findings.some((finding) => finding.dimension === 'certificate_fingerprint'));
  assert.ok(different?.findings.some((finding) => finding.dimension === 'technology_set'));
  assert.ok(different?.findings.some((finding) => finding.dimension === 'tls_issuer'));
  assert.ok(different?.findings.some((finding) => finding.dimension === 'tls_spki'));
  assert.equal(matrix.dimensions.find((item) => item.id === 'certificate_fingerprint')?.excludedCount, 1);
});

test('peer outliers omit official-asset claims for rows without ready profile context', () => {
  const unavailableSaved = {
    ...row('temporary.example').saved,
    profileContext: {
      sourceState: 'unavailable' as const,
      activeProfileId: null,
      profileUpdatedAt: null,
      limitation: 'Imported profile-derived conclusions require a local rescan.',
    },
  };
  const matrix = buildBulkPeerOutlierMatrix([
    row('one.example'),
    row('two.example'),
    row('three.example'),
    row('unavailable.example', {
      saved: unavailableSaved,
      relationship: {
        ...row('temporary.example').relationship,
        officialAssetHosts: ['attacker-claimed-assets.invalid'],
      },
    }),
  ]);
  assert.equal(matrix.profileContextExcludedRows, 1);
  assert.equal(
    matrix.rows.find((item) => item.domain === 'unavailable.example')?.findings
      .some((finding) => finding.dimension === 'official_asset_host_set') ?? false,
    false,
  );
  assert.equal(matrix.dimensions.find((item) => item.id === 'official_asset_host_set')?.excludedCount, 1);
  assert.match(matrix.limitations.join(' '), /Official-asset outlier analysis excluded 1 row/u);
});

test('partial page and capped technology observations cannot vote as complete sets', () => {
  const usual = ['a.example', 'b.example', 'c.example', 'd.example'].map(domain => row(domain, {
    hasExternalFormAction: true,
    sourceCoverage: [{ source: 'http', state: 'complete' }],
  }));
  const limited = row('limited.example', {
    saved: { ...row('limited.example').saved, webCollectionQuality: capturedWebCollectionQuality('partial', 'complete') },
    hasExternalFormAction: false,
    sourceCoverage: [{ source: 'http', state: 'partial' }],
    comparisonEvidence: {
      ...row('limited.example').comparisonEvidence!,
      technology: { state: 'success', ids: ['one-retained-identifier'], truncated: true },
    },
  });
  const matrix = buildBulkPeerOutlierMatrix([...usual, limited]);
  for (const id of ['form_destination', 'technology_set']) {
    assert.equal(matrix.dimensions.find(item => item.id === id)?.excludedCount, 1);
    assert.equal(matrix.rows.some(item => item.findings.some(finding => finding.dimension === id)), false);
  }
  assert.ok(matrix.rows.find(item => item.domain === limited.domain)?.findings.some(finding => finding.dimension === 'source_coverage'));
});

test('source-coverage outliers ignore expected unpublished registry protocols', () => {
  const matrix = buildBulkPeerOutlierMatrix([
    row('one.example'),
    row('two.example'),
    row('three.example'),
    row('example.dev', {
      sourceCoverage: [
        { source: 'rdap', state: 'complete' },
        { source: 'whois', state: 'unsupported' },
      ],
    }),
    row('example.com', {
      sourceCoverage: [
        { source: 'rdap', state: 'complete' },
        { source: 'whois', state: 'unsupported' },
      ],
    }),
  ]);
  const expectedAbsence = matrix.rows.find((item) => item.domain === 'example.dev');
  const unexpectedAbsence = matrix.rows.find((item) => item.domain === 'example.com');
  assert.equal(expectedAbsence?.findings.some((finding) => finding.dimension === 'source_coverage') ?? false, false);
  assert.equal(
    unexpectedAbsence?.findings.find((finding) => finding.dimension === 'source_coverage')?.value,
    'limited: whois',
  );
  assert.match(matrix.limitations.join(' '), /expected unpublished registry protocols/i);
});

test('incomplete DNS does not vote in exact-set or mail comparisons', () => {
  const dns = (address: string, cname: string, status: string | null = 'success') => ({
    status, records: { a: [address], aaaa: [], cname: [cname], caa: [] },
  });
  const commonDns = dns('192.0.2.10', 'shared.example');
  const common = ['one.example', 'two.example', 'three.example'].map(domain => row(domain, { dns: commonDns }));
  const incompleteMail = row('unrecorded-mail.example', { dns: commonDns });
  incompleteMail.saved.hasSpf = null;
  const retained = row('uncommon.example', { dns: dns('192.0.2.20', 'other.example') });
  // Older compact results can retain a completed DNS block without a separate coverage summary.
  retained.sourceCoverage = [{ source: 'rdap', state: 'complete' }];
  retained.saved.hasDmarc = false;
  const limited = row('partial.example', {
    dns: dns('192.0.2.30', 'partial-target.example', 'partial'),
    sourceCoverage: [{ source: 'rdap', state: 'complete' }, { source: 'dns', state: 'partial' }],
  });
  limited.saved.hasSpf = false;
  const contradictory = row('contradictory.example', { dns: dns('192.0.2.40', 'conflicting-target.example', 'error') });
  const unrecorded = row('unrecorded.example', {
    dns: dns('192.0.2.50', 'unrecorded-target.example', null), sourceCoverage: [],
  });
  const foreignStatus = row('foreign-status.example', {
    dns: dns('192.0.2.60', 'foreign-status-target.example', 'complete'), sourceCoverage: [],
  });

  const matrix = buildBulkPeerOutlierMatrix([...common, incompleteMail, retained, limited, contradictory, unrecorded, foreignStatus]);
  for (const id of ['address_set', 'cname_set', 'mail_posture'] as const) {
    const dimension = matrix.dimensions.find(candidate => candidate.id === id);
    const eligible = id === 'mail_posture' ? 4 : 5;
    assert.equal(dimension?.observedCount, eligible);
    assert.equal(dimension?.excludedCount, matrix.cohortSize - eligible);
    assert.deepEqual(matrix.rows.filter(item => item.findings.some(finding => finding.dimension === id))
      .map(item => item.domain), [retained.domain]);
  }
  assert.deepEqual(matrix.rows.find(item => item.domain === limited.domain)?.findings.map(finding => finding.dimension),
    ['source_coverage']);
});

test('CNAME outliers distinguish complete hostnames that share a long prefix', () => {
  const prefix = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.`;
  const scan = (domain: string, suffix: string) => {
    const current = row(domain);
    current.dns!.records.cname = [`${prefix}${suffix}.example`];
    return current;
  };
  const matrix = buildBulkPeerOutlierMatrix([
    scan('one.example', 'common'), scan('two.example', 'common'), scan('three.example', 'common'),
    scan('different.example', 'distinct'),
  ]);
  const found = matrix.rows.find(item => item.domain === 'different.example')?.findings.find(item => item.dimension === 'cname_set');
  assert.deepEqual([found?.value, found?.baselineValue], [`${prefix}distinct.example`, `${prefix}common.example`]);
});

test('outlier export is formula-safe and includes the local baseline', () => {
  const matrix = buildBulkPeerOutlierMatrix([
    row('one.example'),
    row('two.example'),
    row('three.example'),
    row('=different.example', {
      registrar: 'Different Registrar',
      saved: { ...row('=different.example').saved, registrarName: 'Different Registrar' },
    }),
  ]);
  assert.ok(matrix.rows.some((item) => item.domain === '=different.example' && item.findings.length > 0));
  const output = buildBulkPeerOutlierExport(matrix, '2026-07-31T00:00:00.000Z');
  assert.match(output.filename, /2026-07-31/u);
  assert.match(output.content, /cohort_baseline/u);
  assert.match(output.content, /contrast_percent/u);
  assert.match(output.content, /(?:^|\n)'=different\.example,/u);
  assert.doesNotMatch(output.content, /(?:^|\n)=different\.example,/u);
});

test('peer outlier rows filter by bounded domain, evidence, and dimension values', () => {
  const matrix = buildBulkPeerOutlierMatrix([
    row('one.example'),
    row('two.example'),
    row('three.example'),
    row('different.example', {
      registrar: 'Different Registrar',
      nameservers: ['ns9.example.test'],
      saved: {
        ...row('temporary.example').saved,
        registrarName: 'Different Registrar',
        nameservers: ['ns9.example.test'],
      },
    }),
  ]);

  assert.deepEqual(filterBulkPeerOutlierRows(matrix, 'different.example').map((item) => item.domain), ['different.example']);
  assert.deepEqual(filterBulkPeerOutlierRows(matrix, 'ns9.example.test').map((item) => item.domain), ['different.example']);
  assert.deepEqual(
    filterBulkPeerOutlierRows(matrix, '', 'registrar')[0]?.findings.map((finding) => finding.dimension),
    ['registrar'],
  );
  assert.equal(filterBulkPeerOutlierRows(matrix, '', 'technology_set').length, 0);
  assert.deepEqual(filterBulkPeerOutlierRows(matrix, '', 'unsupported'), matrix.rows);
});

test('peer outlier filtering is non-mutating and removes control characters before matching', () => {
  const matrix = buildBulkPeerOutlierMatrix([
    row('one.example'),
    row('two.example'),
    row('three.example'),
    row('different.example', { registrar: 'Different Registrar' }),
  ]);
  const before = structuredClone(matrix);
  assert.deepEqual(filterBulkPeerOutlierRows(matrix, 'different\u0000.example'), []);
  assert.deepEqual(matrix, before);
});
