import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCertificatePolicyReview } from '../frontend/src/lib/analysis/certificate-policy-review.ts';
import type { DesiredPostureBaseline } from '../frontend/src/lib/analysis/brand-profile-model.ts';

const baseline: DesiredPostureBaseline = {
  version: 1,
  domain: 'example.test',
  nameservers: [],
  ds: [],
  mx: [],
  caa: [],
  tlsIssuer: 'Example Issuer',
  tlsSanPatterns: ['example.test', '*.example.test'],
  tlsSpkiSha256: 'a'.repeat(64),
  registrarLock: 'unconfigured',
  renewalReviewAt: null,
  zoneIntent: 'unconfigured',
  lifecycle: 'active',
  recoveryDependency: '',
  approvedChangeWindows: [],
  suppressions: [],
  note: '',
  previousObservation: null,
  updatedAt: '2026-07-31T00:00:00.000Z',
};

// These expectations are independent of the curated implementation table.
for (const [issuer, identifier] of [
  ["Let's Encrypt", 'letsencrypt.org'],
  ['ISRG', 'letsencrypt.org'],
  ['DigiCert', 'digicert.com'],
  ['GeoTrust', 'digicert.com'],
  ['Thawte', 'digicert.com'],
  ['RapidSSL', 'digicert.com'],
  ['Sectigo', 'sectigo.com'],
  ['Comodo', 'comodoca.com'],
  ['Google Trust', 'pki.goog'],
  ['GTS CA', 'pki.goog'],
  ['Amazon', 'amazon.com'],
  ['Amazon', 'amazontrust.com'],
  ['Amazon', 'awstrust.com'],
  ['Amazon', 'amazonaws.com'],
  ['GeoTrust', 'geotrust.com'],
  ['Thawte', 'thawte.com'],
  ['RapidSSL', 'rapidssl.com'],
  ['DigiCert', 'www.digicert.com'],
  ['DigiCert', 'digicert.ne.jp'],
  ['DigiCert', 'cybertrust.ne.jp'],
  ['DigiCert', 'symantec.com'],
  ['DigiCert', 'volusion.digitalcertvalidation.com'],
  ['DigiCert', 'stratossl.digitalcertvalidation.com'],
  ['DigiCert', 'intermediatecertificate.digitalcertvalidation.com'],
  ['DigiCert', '1and1.digitalcertvalidation.com'],
  ['DigiCert', 'amazontrust.com'],
  ['DigiCert', 'digitalcertvalidation.com'],
  ['DigiCert', 'quovadisglobal.com'],
  ['DigiCert', 'pkioverheid.nl'],
  ['GlobalSign', 'globalsign.com'],
  ['SSL.com', 'ssl.com'],
  ['Entrust', 'entrust.net'],
]) {
  test(`certificate issuer mapping distinguishes matching and unrelated CAA for ${issuer}`, () => {
    for (const [value, state] of [
      [identifier, 'aligned'],
      ['unmapped.example', 'indeterminate'],
      [identifier === 'pki.goog' ? 'letsencrypt.org' : 'pki.goog', 'apparently_outside_current_policy'],
    ]) {
      const review = buildCertificatePolicyReview({
        dnsEvidence: { source: 'dns', status: 'success', complete: true },
        dnsRecords: { caa: [{ tag: 'issue', value, critical: 0 }] },
        tlsEvidence: { source: 'tls', status: 'success', complete: true },
        tlsIssuer: { organization: issuer },
      });
      const caa = review.findings.find((item) => item.id === 'caa');
      assert.equal(caa?.state, state);
      assert.match(caa?.limitations.join(' ') ?? '', /does not cryptographically verify issuance/u);
    }
  });
}

test('literal issuer punctuation is not a wildcard or escaped input', () => {
  for (const issuer of ['SSLXcom', String.raw`SSL\.com`, 'Example Issuer']) {
    const review = buildCertificatePolicyReview({
      dnsEvidence: { source: 'dns', status: 'success', complete: true },
      dnsRecords: { caa: [{ tag: 'issue', value: 'ssl.com', critical: 0 }] },
      tlsEvidence: { source: 'tls', status: 'success', complete: true },
      tlsIssuer: { organization: issuer },
    });
    assert.equal(review.findings.find((item) => item.id === 'caa')?.state, 'indeterminate');
  }
});

test('certificate policy review aligns a recognized issuer with target CAA', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: { source: 'dns', status: 'success', complete: true, records: {} },
    dnsRecords: { caa: [{ tag: 'issue', value: 'letsencrypt.org', critical: 0 }] },
    tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: "Let's Encrypt" },
    tlsPublicKey: { fingerprintSha256: 'a'.repeat(64) },
    tlsAltNames: { dnsNames: ['example.test', 'www.example.test'] },
    baseline: { ...baseline, tlsIssuer: "Let's Encrypt" },
  });
  assert.equal(review.findings.find((item) => item.id === 'caa')?.state, 'aligned');
  assert.equal(review.findings.find((item) => item.id === 'expected_issuer')?.state, 'aligned');
  assert.equal(review.findings.find((item) => item.id === 'expected_san')?.state, 'aligned');
  assert.equal(review.findings.find((item) => item.id === 'expected_spki')?.state, 'aligned');
});

test('certificate policy review preserves bounded CAA account and validation constraints', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: { source: 'dns', status: 'success', complete: true },
    dnsRecords: {
      caa: [{
        tag: 'issue',
        value: 'letsencrypt.org; accounturi=https://acme.example.test/account/fixture; validationmethods=dns-01,http-01; future=value',
        critical: 0,
      }],
    },
    tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: "Let's Encrypt" },
  });
  assert.equal(review.version, 2);
  assert.deepEqual(review.caaAuthorizations, [{
    tag: 'issue',
    issuer: 'letsencrypt.org',
    critical: 0,
    accountUris: ['https://acme.example.test/account/fixture'],
    validationMethods: ['dns-01', 'http-01'],
    unrecognizedParameters: ['future=value'],
  }]);
  assert.equal(review.findings.find((item) => item.id === 'caa')?.state, 'aligned');
});

test('certificate policy review retains explicit issue and issuewild denial policies', () => {
  for (const tag of ['issue', 'issuewild'] as const) {
    const review = buildCertificatePolicyReview({
      dnsEvidence: { source: 'dns', status: 'success', complete: true, truncated: false },
      dnsRecords: { caa: [{ tag, value: ';', critical: 0 }] },
      tlsEvidence: { source: 'tls', status: 'success', complete: true, truncated: false },
      tlsIssuer: { organization: 'Example Issuer' },
      tlsAltNames: { dnsNames: tag === 'issuewild' ? ['*.example.test'] : ['example.test'] },
    });
    assert.deepEqual(review.caaAuthorizations, [{
      tag,
      issuer: '',
      critical: 0,
      accountUris: [],
      validationMethods: [],
      unrecognizedParameters: [],
    }]);
    const caa = review.findings.find((item) => item.id === 'caa');
    assert.equal(caa?.state, 'apparently_outside_current_policy');
    assert.deepEqual(caa?.expected, ['No issuer authorised']);
    assert.match(caa?.detail ?? '', /explicitly authorises no issuer/u);
  }
});

test('certificate policy review reports apparent mismatch without claiming historic violation', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: { source: 'dns', status: 'success', complete: true },
    dnsRecords: { caa: [{ tag: 'issue', value: 'pki.goog', critical: 0 }] },
    tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: "Let's Encrypt" },
  });
  const caa = review.findings.find((item) => item.id === 'caa');
  assert.equal(caa?.state, 'apparently_outside_current_policy');
  assert.match(caa?.limitations.join(' ') ?? '', /cannot establish which policy applied/u);
});

test('absent target CAA remains indeterminate because parent inheritance was not collected', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: { source: 'dns', status: 'not_found', complete: true },
    dnsRecords: { caa: [] },
    tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: 'Example Issuer' },
  });
  const caa = review.findings.find((item) => item.id === 'caa');
  assert.equal(caa?.state, 'no_target_policy_observed');
  assert.match(caa?.detail ?? '', /Parent-label inheritance was not collected/u);
});

test('completed inherited CAA is used as the effective certificate-policy source', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: {
      source: 'dns',
      status: 'success',
      complete: true,
      caaPolicy: {
        policyVersion: 1,
        source: 'dns',
        status: 'success',
        complete: true,
        truncated: false,
        effectiveOwner: 'example.test',
        inherited: true,
        records: [{ tag: 'issue', value: 'letsencrypt.org', critical: 0 }],
      },
    },
    dnsRecords: { caa: [] },
    tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: "Let's Encrypt" },
  });
  const caa = review.findings.find((item) => item.id === 'caa');
  assert.equal(caa?.state, 'aligned');
  assert.match(caa?.detail ?? '', /at example\.test/u);
});

test('unavailable current evidence never becomes a mismatch', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: { source: 'dns', status: 'partial', complete: false },
    dnsRecords: { caa: [{ tag: 'issue', value: 'pki.goog', critical: 0 }] },
    tlsEvidence: { source: 'tls', status: 'partial', complete: false },
    tlsIssuer: {},
    tlsAltNames: {},
    baseline,
  });
  assert.equal(review.findings.find((item) => item.id === 'caa')?.state, 'indeterminate');
  assert.equal(review.findings.find((item) => item.id === 'expected_issuer')?.state, 'indeterminate');
  assert.equal(review.findings.find((item) => item.id === 'expected_san')?.state, 'indeterminate');
  assert.equal(review.findings.find((item) => item.id === 'expected_spki')?.state, 'indeterminate');
});

test('certificate policy review reports missing reviewed SAN patterns without treating extra names as malicious', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: { source: 'dns', status: 'success', complete: true },
    dnsRecords: { caa: [] },
    tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: 'Example Issuer' },
    tlsAltNames: { dnsNames: ['example.test', 'deep.unexpected.example.test'] },
    baseline,
  });
  const finding = review.findings.find((item) => item.id === 'expected_san');
  assert.equal(finding?.state, 'changed');
  assert.match(finding?.limitations.join(' ') ?? '', /do not establish compromise/u);
});

test('certificate policy review treats complete names outside reviewed patterns as review material', () => {
  const review = buildCertificatePolicyReview({
    dnsEvidence: { source: 'dns', status: 'success', complete: true },
    dnsRecords: { caa: [] },
    tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: 'Example Issuer' },
    tlsPublicKey: { fingerprintSha256: 'a'.repeat(64) },
    tlsAltNames: { dnsNames: ['example.test', 'www.example.test', 'deep.extra.example.test'] },
    baseline,
  });
  const finding = review.findings.find((item) => item.id === 'expected_san');
  assert.equal(finding?.state, 'changed');
  assert.match(finding?.detail ?? '', /outside the reviewed patterns/u);
});

test('certificate policy review keeps a partial or truncated SAN set indeterminate', () => {
  for (const tlsAltNames of [
    { dnsNames: ['example.test'], dnsNameCount: 2, truncated: true },
    { dnsNames: ['example.test'], dnsNameCount: 2, truncated: false },
  ]) {
    const review = buildCertificatePolicyReview({
      dnsEvidence: { source: 'dns', status: 'success', complete: true },
      dnsRecords: { caa: [] },
      tlsEvidence: { source: 'tls', status: 'partial', complete: false, truncated: true },
      tlsIssuer: { organization: 'Example Issuer' },
      tlsAltNames,
      baseline,
    });
    const finding = review.findings.find((item) => item.id === 'expected_san');
    assert.equal(finding?.state, 'indeterminate');
    assert.deepEqual(finding?.observed, ['example.test']);
    assert.match(finding?.detail ?? '', /partial or truncated/u);
  }
});

test('CAA findings trace the queried name, inherited owner and collector, and never infer effect from a parameter', () => {
  const settled = { source: 'dns', status: 'success', complete: true };
  const query = (owner: string) => ({ owner, status: 'success', error: null, truncated: false, discarded: 0 });
  const walk = (overrides: Record<string, unknown>) => ({ ...settled, caaPolicy: { ...settled, policyVersion: 1, queriedOwners: [query('www.example.test'), query('example.test')],
    effectiveOwner: 'example.test', inherited: true, records: [{ tag: 'issue', value: 'letsencrypt.org; accounturi=https://acme.example/acct/1; policy=ev', critical: 0 }], ...overrides } });
  const caa = (dnsEvidence: unknown, dnsRecords: unknown = { caa: [] }) => buildCertificatePolicyReview({
    dnsEvidence, dnsRecords, tlsEvidence: { source: 'tls', status: 'success', complete: true },
    tlsIssuer: { organization: "Let's Encrypt" }, queriedName: 'www.example.test',
  }).findings.find(item => item.id === 'caa');
  const inherited = caa(walk({}));
  assert.equal(inherited?.state, 'aligned');
  assert.deepEqual(inherited?.sources, ['DNS', 'TLS certificate']);
  assert.ok(inherited?.limitations.includes('CAA source: DNS CAA effective-policy walk from www.example.test: inherited from example.test.'));
  assert.match(inherited?.limitations.join(' ') ?? '', /Retained CAA parameters \(accounturi, policy\) are shown as published; this observation cannot establish their effect/u);
  // The walk applied the queried name's own records, but the direct query of that name disagrees.
  const disagreement = caa(walk({ queriedOwners: [query('www.example.test')], effectiveOwner: 'www.example.test', inherited: false }),
    { caa: [{ tag: 'issue', value: 'pki.goog', critical: 0 }] });
  assert.equal(disagreement?.state, 'indeterminate');
  assert.match(disagreement?.detail ?? '', /returned different records for www\.example\.test/u);
  assert.equal(caa(walk({ queriedOwners: [query('unrelated.example.test')] }))?.state, 'indeterminate');
  // A direct query alone names its scope; an unsettled walk is not read as absence.
  const direct = caa(settled, { caa: [{ tag: 'issue', value: 'letsencrypt.org', critical: 0 }] });
  assert.ok(direct?.limitations.includes('CAA source: DNS CAA query at www.example.test only; parent labels were not walked.'));
  const missing = caa(walk({ status: 'error', complete: false }));
  assert.equal(missing?.state, 'indeterminate');
  assert.ok(missing?.limitations.some(item => /CAA source: DNS CAA effective-policy walk/u.test(item)));
});
