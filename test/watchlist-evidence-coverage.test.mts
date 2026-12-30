import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLookupCheckpointFacts, checkpointPinInputs } from '../frontend/src/lib/analysis/case-evidence-checkpoint.ts';
import { checkpointCoverage } from '../frontend/src/lib/analysis/watchlist-evidence-coverage.ts';
import { normalizeCaseEvidencePins } from '../packages/cases/case-response-model.mts';
import type { CaseEvidencePin } from '../packages/cases/case-response-records.mts';
import { capturedWebCollectionQuality } from '../packages/evidence/collection-quality.mts';

const host = 'checkpoint.example', other = 'page.example';
const start = '2026-12-14T00:00:00.000Z', earlier = '2026-12-13T23:59:59.999Z', end = '2026-12-21T00:00:00.000Z';
const success = { status: 'success', complete: true, truncated: false };
const answer = { status: 'success', detail: 'records' };
const facts = buildLookupCheckpointFacts({
  query: host, type: 'domain', inputHostname: host, registrableDomain: host, generatedAt: end,
  rdap: {}, whois: {}, diagnostics: {}, availability: {
    domain: host, observationHostname: host, state: 'registered', applicable: true, pageTitle: 'Private fixture title',
    webCollectionQuality: capturedWebCollectionQuality('complete', 'complete'),
    dns: { ...success, source: 'dns', observedAt: start, records: { a: ['192.0.2.1'], aaaa: [], mx: [{ priority: 10, exchange: 'mx.example' }] },
      diagnostics: { a: answer, aaaa: { status: 'not_found', detail: 'no_data' }, mx: answer } },
    tls: { ...success, source: 'tls', sniHost: host, observedAt: earlier, certificate: { fingerprintSha256: 'b'.repeat(64) } },
    http: { ...success, source: 'http', finalUrl: 'https://page.example/', observedAt: end,
      response: { status: 200, bodyInspected: true, capturedBodyBytes: 48 } },
  },
}, { collectionDepth: 'deep' });
const pins = normalizeCaseEvidencePins(checkpointPinInputs(facts, [
  'dns.a', 'dns.aaaa', 'dns.mx', 'tls.certificate_sha256', 'page.title',
], { checkpointId: 'first' }), end);
const read = (evidencePins: readonly CaseEvidencePin[]) => checkpointCoverage([{ id: 'one', evidencePins }], start, end);

test('actual Lookup checkpoints date each exact host from its own source, including a complete negative AAAA answer', () => {
  assert.equal(pins.length, 5);
  const original = structuredClone(pins), review = read(pins);
  assert.deepEqual(review(host, 'dns'), { observedAt: start, state: 'recent' });
  assert.deepEqual(review(host, 'certificate'), { observedAt: earlier, state: 'older' });
  assert.deepEqual(review(host, 'mail'), { observedAt: start, state: 'recent' });
  assert.deepEqual(review(host, 'website'), { observedAt: null, state: 'unrecorded' });
  assert.deepEqual(review(other, 'website'), { observedAt: end, state: 'recent' });
  assert.deepEqual(review(other, 'mail'), { observedAt: null, state: 'unrecorded' });
  assert.deepEqual(pins, original);
});

test('DNS does not borrow another check, an unscoped answer, or a conflicting or malformed value', () => {
  const a = pins.find(pin => pin.field === 'dns.a')!, aaaa = pins.find(pin => pin.field === 'dns.aaaa')!;
  assert.equal(read([a])(host, 'dns').state, 'incomplete');
  assert.equal(read([a, { ...aaaa, checkpointId: 'other' }])(host, 'dns').state, 'ambiguous');
  assert.equal(checkpointCoverage([{ id: 'one', evidencePins: [a] }, { id: 'two', evidencePins: [aaaa] }], start, end)(host, 'dns').state, 'ambiguous');
  assert.equal(read([a, { ...aaaa, observationHostname: other }])(host, 'dns').state, 'incomplete');
  assert.equal(read([a, { ...aaaa, observedAt: end }])(host, 'dns').state, 'incomplete');
  assert.equal(read([a, aaaa, { ...a, value: '192.0.2.2' }])(host, 'dns').state, 'ambiguous');
  assert.equal(read([a, { ...aaaa, value: 'Unconfirmed' }])(host, 'dns').state, 'incomplete');
  assert.equal(read([{ ...a, value: '2001:db8::1' }, aaaa])(host, 'dns').state, 'incomplete');
});

test('a newer limited, unsupported or undated checkpoint cannot be replaced by a recent older one', () => {
  const mx = pins.find(pin => pin.field === 'dns.mx')!;
  const latest = { ...mx, id: 'later', checkpointId: 'later', observedAt: end };
  for (const patch of [
    { truncated: true }, { completeness: 'partial' }, { sourceState: 'skipped' }, { source: 'Other' }, { collectionDepth: 'fast' },
    { sourceSchema: null }, { sourceSchema: { ...mx.sourceSchema!, version: 99 } }, { createdAt: start }, { value: 'Not available' },
  ] satisfies Partial<CaseEvidencePin>[]) {
    const review = read([...pins, { ...latest, ...patch }]);
    assert.equal(review(host, 'mail').state, 'incomplete');
    assert.equal(review(host, 'dns').state, 'recent');
  }
  const future = { ...latest, observedAt: '2026-12-21T00:00:00.001Z' };
  assert.equal(read([mx, future])(host, 'mail').state, 'future');
  assert.deepEqual(read([mx, { ...latest, observedAt: null }])(host, 'mail'), { state: 'undated', observedAt: null });
  const [leaf, page] = ['tls.certificate_sha256', 'page.title'].map(field => pins.find(pin => pin.field === field)!);
  assert.equal(read([{ ...leaf!, value: 'bad digest' }])(host, 'certificate').state, 'incomplete');
  assert.equal(read([{ ...leaf!, field: 'tls.spki_sha256' }])(host, 'certificate').state, 'unrecorded');
  assert.equal(read([{ ...page!, webObservationMode: 'selected_url' }])(other, 'website').state, 'incomplete');
});
