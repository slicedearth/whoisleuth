import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLookupWebsiteSnapshot } from '../frontend/src/lib/analysis/lookup-snapshot-input.ts';
import { buildServiceDependencyReview } from '../frontend/src/lib/analysis/service-dependency-review.ts';
import { compareWebsiteSnapshots, serializeWebsiteSnapshotStore, websiteSnapshotFieldComplete } from '../frontend/src/lib/analysis/website-snapshot-model.ts';
import type { PageBaseline } from '../frontend/src/lib/analysis/page-baseline.ts';

const DIGEST = 'a'.repeat(64);
const SIMHASH = 'b'.repeat(16);
const NOW = '2026-07-29T04:00:00.000Z';

const baseline: PageBaseline = {
  baselineVersion: 1,
  domain: 'snapshot.example',
  lookupDomain: 'snapshot.example',
  observedAt: NOW,
  pageIdentityVersion: 3,
  fingerprintVersion: 1,
  pageTitle: 'Snapshot',
  canonicalHost: 'snapshot.example',
  faviconHash: DIGEST,
  faviconPHash: SIMHASH,
  normalizedHtml: { algorithm: 'sha256', value: DIGEST, tokenCount: 10, truncated: false },
  visibleText: { algorithm: 'simhash64-v1', value: SIMHASH, tokenCount: 4, featureCount: 4, truncated: false },
  domStructure: { algorithm: 'sha256', value: DIGEST, nodeCount: 6, parser: 'static-tag-sequence-v1', truncated: false },
  formStructure: { algorithm: 'sha256', value: DIGEST, formCount: 1, controlCount: 2, truncated: false },
  resourceHosts: { algorithm: 'set-sha256', value: DIGEST, values: ['assets.snapshot.example'], truncated: false },
  trackingIdentifiers: { algorithm: 'set-sha256', value: DIGEST, values: [], truncated: false },
  complete: true,
  truncated: false,
};

test('builds the compact lookup snapshot behind a typed behavior-neutral facade', () => {
  const snapshot = buildLookupWebsiteSnapshot({
    id: 'snapshot-1',
    domain: 'snapshot.example',
    observedAt: NOW,
    savedAt: NOW,
    lookupEvidenceDepth: 'deep',
    technologyProfile: { profileVersion: 11, complete: true, truncated: false },
    securityPosture: { postureVersion: 2, complete: true, truncated: false },
    tlsEvidence: {
      source: 'tls',
      scanMode: 'deep',
      complete: true,
      truncated: false,
      certificate: {
        fingerprintSha256: 'c'.repeat(64),
        serialNumber: '00a1',
        validFrom: '2026-07-01T00:00:00.000Z',
        validTo: '2026-08-01T00:00:00.000Z',
        subject: { commonNames: ['snapshot.example'] },
        issuer: { commonNames: ['Fixture issuing authority'] },
        publicKey: { fingerprintSha256: 'd'.repeat(64) },
      },
      authorization: { authorized: true },
      hostname: { matches: true },
      validity: { status: 'valid' },
    },
    baseline,
    pageIdentity: {
      forms: { externalActionOrigins: ['https://forms.snapshot.example'] },
      publicationMetadata: { version: 1, marker: 'publication metadata must not persist' },
    },
    technologyFindings: [{ id: 'framework', name: 'Framework', category: 'framework', confidence: 'high', roles: ['framework_runtime'] }],
    securityPostureFindings: [{ id: 'transport', state: 'observed' }],
    diagnostics: {
      rdap: { status: 'success' },
      whois: { status: 'partial' },
      ignored: { status: 'not retained' },
    },
  });

  assert.equal(snapshot.complete, true);
  assert.equal(snapshot.truncated, false);
  assert.equal(snapshot.identity.normalizedHtml, DIGEST);
  assert.deepEqual(snapshot.identityValues, {
    resourceHosts: ['assets.snapshot.example'],
    trackingIdentifiers: [],
    formActionOrigins: ['https://forms.snapshot.example'],
  });
  assert.deepEqual(snapshot.sources, [
    { source: 'rdap', state: 'success' },
    { source: 'whois', state: 'partial' },
  ]);
  assert.deepEqual(snapshot.technologies, [
    { id: 'framework', name: 'Framework', category: 'framework', confidence: 'high', roles: ['framework_runtime'] },
  ]);
  assert.deepEqual(snapshot.profileProvenance, {
    pageFingerprint: { version: 1, state: 'known' },
    technology: { version: 11, state: 'known' },
    securityPosture: { version: 2, state: 'known' },
  });
  assert.deepEqual(snapshot.certificate, {
    observationVersion: 1,
    source: 'tls',
    collectionDepth: 'deep',
    fingerprintSha256: 'c'.repeat(64),
    spkiFingerprintSha256: 'd'.repeat(64),
    issuer: 'Fixture issuing authority',
    subject: 'snapshot.example',
    serialNumber: '00a1',
    validFrom: '2026-07-01T00:00:00.000Z',
    validTo: '2026-08-01T00:00:00.000Z',
    authorized: true,
    hostnameMatches: true,
    validity: 'valid',
    complete: true,
    truncated: false,
  });
  assert.doesNotMatch(JSON.stringify(snapshot), /publication metadata|deliveryMetadata/u);
});

test('checks dependency coverage before the combined snapshot bound and after reload', () => {
  const base = {
    domain: baseline.domain, lookupEvidenceDepth: 'deep' as const, baseline, tlsEvidence: {},
    technologyProfile: { profileVersion: 11, complete: true }, securityPosture: { postureVersion: 2, complete: true },
    technologyFindings: [], securityPostureFindings: [], diagnostics: { dns: { status: 'success' } },
  };
  for (const count of [19, 20, 21]) {
    const review = buildServiceDependencyReview({
      domain: baseline.domain,
      dnsEvidence: { source: 'dns', complete: true, diagnostics: {
        cname: { status: 'not_found' }, https: { status: 'not_found' }, ns: { status: 'success' }, mx: { status: 'success' },
      } },
      dnsRecords: {
        ns: Array.from({ length: count - 10 }, (_, index) => `ns-${index}.example`),
        mx: Array.from({ length: 10 }, (_, index) => ({ exchange: `mx-${index}.example` })),
      },
    })!;
    assert.equal(review.dependencies.length, count);
    assert.equal(review.complete, true);
    for (const reverse of [false, true]) {
      const build = (id: string, observedAt: string, reversed: boolean) => buildLookupWebsiteSnapshot({
        ...base, id, observedAt, savedAt: observedAt, dependencies: reversed ? [...review.dependencies].reverse() : review.dependencies,
      });
      const first = build('first', NOW, reverse);
      const last = build('last', '2026-07-30T04:00:00.000Z', !reverse);
      assert.equal(first.dependencies.length, Math.min(count, 20));
      assert.equal(websiteSnapshotFieldComplete(first, 'dependency.NS'), count < 20);
      if (count > 20) assert.equal(first.complete, false);
      assert.equal(first.truncated, count > 20);
      const { snapshots } = JSON.parse(serializeWebsiteSnapshotStore([first, last]));
      const comparison = compareWebsiteSnapshots(snapshots[1], snapshots[0]);
      assert.equal(comparison.complete, count < 20);
      assert.equal(comparison.changes.length, count > 20 ? 2 : 0);
      assert.ok(comparison.changes.every(change => change.state === 'incomparable'));
      assert.deepEqual(comparison.dependencyTransitions, []);
    }
  }
  const partial = buildLookupWebsiteSnapshot({ ...base, id: 'partial', observedAt: NOW, savedAt: NOW,
    diagnostics: { dns: { status: 'success', complete: false }, http: { status: 'success', complete: true } },
  });
  assert.equal(websiteSnapshotFieldComplete(partial, 'dependency.MX'), false);
  assert.equal(websiteSnapshotFieldComplete(partial, 'dependency.HTTP'), true);
  assert.equal(websiteSnapshotFieldComplete(partial, 'technology'), true);
});

test('keeps a fast or incomplete lookup snapshot explicitly partial', () => {
  const snapshot = buildLookupWebsiteSnapshot({
    id: 'snapshot-2',
    domain: 'snapshot.example',
    observedAt: NOW,
    savedAt: NOW,
    lookupEvidenceDepth: 'fast',
    technologyProfile: { complete: true, truncated: true },
    securityPosture: { complete: true },
    tlsEvidence: {},
    baseline,
    technologyFindings: [],
    securityPostureFindings: [],
    diagnostics: {},
  });
  assert.equal(snapshot.complete, false);
  assert.equal(snapshot.truncated, true);
  assert.equal(snapshot.certificate, null);
});
