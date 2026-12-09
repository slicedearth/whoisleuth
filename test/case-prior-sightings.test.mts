import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCase, updateCase } from '../packages/cases/case-model.mts';
import { casePriorFileSightings, casePriorFileSightingsForDigests, casePriorHostnameSightings, MAX_CASE_PRIOR_SIGHTING_CASES, reviewCaseIndicatorSightings } from '../packages/cases/case-prior-sightings.mts';
import { parseExternalIntelligenceDocument, mergeExternalIntelligenceIntoCase } from '../frontend/src/lib/analysis/external-intelligence-import.ts';
import { CERTIFICATE_OBSERVATION_ROWS_SCHEMA } from '../packages/contracts/external-observation-interchange.mts';

const NOW = '2026-10-03T10:00:00.000Z';
const LATER = '2026-10-04T10:00:00.000Z';
const pin = (hostname: string, observedAt: string) => ({ label: 'Retained page', value: 'A retained page observation.', source: 'Fixture capture',
  sourceState: 'complete', completeness: 'complete', observedAt, observationHostname: hostname });

test('finds exact retained hostnames in other Cases and never similar names', () => {
  const campaign = createCase({ domain: 'campaign.example.test', title: 'Campaign review', evidencePin: pin('login.lookalike.example.test', NOW) }, NOW);
  const linked = updateCase([campaign], campaign.id, { incidentTarget: 'https://login.lookalike.example.test/path' }, LATER).record;
  const unrelated = createCase({ domain: 'other.example.test', evidencePin: pin('login.lookalike.example.test.evil.test', LATER) }, NOW);
  const own = createCase({ domain: 'login.lookalike.example.test' }, NOW);
  const records = [linked, unrelated, own];

  const found = casePriorHostnameSightings(records, 'LOGIN.lookalike.example.test.');
  assert.deepEqual(found.cases.map((item) => item.caseId), [linked.id]);
  assert.deepEqual(found.cases[0]?.sources, ['evidence_pin', 'incident_link']);
  assert.equal(found.cases[0]?.latestObservedAt, NOW);
  assert.equal(found.cases[0]?.caseTitle, 'Campaign review');

  const withOwn = casePriorHostnameSightings(records, 'login.lookalike.example.test', { includeCaseDomain: true });
  assert.deepEqual(withOwn.cases.map((item) => item.caseId).sort(), [linked.id, own.id].sort());
  assert.deepEqual(casePriorHostnameSightings(records, 'not a hostname').cases, []);
});

test('a submitted hostname is not reported as observed when the Lookup observed another host', () => {
  const base = createCase({ domain: 'example.test' }, NOW);
  const snapshot = (inputHostname: string, observationHostname: string) => ({ ...base.evidenceHistory[0], id: `snapshot-${inputHostname}-${observationHostname}`,
    capturedAt: LATER, inputHostname, observationHostname });
  const submittedOnly = { ...base, evidenceHistory: [snapshot('a.example.test', 'example.test')] } as typeof base;
  const found = casePriorHostnameSightings([submittedOnly], 'a.example.test', { includeCaseDomain: true });
  assert.deepEqual(found.cases[0]?.sources, ['lookup_submitted']);
  assert.equal(found.cases[0]?.latestObservedAt, null);
  const observed = { ...base, evidenceHistory: [snapshot('a.example.test', 'a.example.test')] } as typeof base;
  const exact = casePriorHostnameSightings([observed], 'a.example.test', { includeCaseDomain: true });
  assert.deepEqual(exact.cases[0]?.sources, ['lookup_snapshot']);
  assert.equal(exact.cases[0]?.latestObservedAt, LATER);
});

test('a snapshot from a format without an observed hostname observed the Case domain', () => {
  const base = createCase({ domain: 'example.test' }, NOW);
  const historical = (inputHostname: string) => {
    const { observationHostname: _omitted, ...snapshot } = { ...base.evidenceHistory[0], id: `historical-${inputHostname}`, capturedAt: LATER, inputHostname, observationHostname: null };
    return snapshot;
  };
  const apex = { ...base, evidenceHistory: [historical('example.test')] } as typeof base;
  const found = casePriorHostnameSightings([apex], 'example.test', { includeCaseDomain: true });
  assert.deepEqual(found.cases[0]?.sources, ['case_domain', 'lookup_snapshot']);
  assert.equal(found.cases[0]?.latestObservedAt, LATER);
  // A child named only as input is still not an observation of the child.
  const child = { ...base, evidenceHistory: [historical('a.example.test')] } as typeof base;
  const submitted = casePriorHostnameSightings([child], 'a.example.test', { includeCaseDomain: true });
  assert.deepEqual(submitted.cases[0]?.sources, ['lookup_submitted']);
  assert.equal(submitted.cases[0]?.latestObservedAt, null);
});

test('matches retained files only by exact digest', () => {
  const digest = 'a'.repeat(64);
  const base = createCase({ domain: 'files.example.test' }, NOW) as Parameters<typeof casePriorFileSightings>[0][number];
  const record = { ...base, attachments: [{ id: 'file-1', fileName: 'capture.png', mediaType: 'image/png', source: null, observedAt: NOW,
    retainedAt: NOW, digestSha256: digest, byteLength: 10 }] } as typeof base;
  assert.deepEqual(casePriorFileSightings([record], digest.toUpperCase()).cases.map((item) => item.sources), [['attachment']]);
  assert.deepEqual(casePriorFileSightings([record], 'b'.repeat(64)).cases, []);
  assert.deepEqual(casePriorFileSightings([record], 'not-a-digest').cases, []);
});

test('an advisory finds exact retained evidence without counting its own previous import', () => {
  const host = 'portal.example.test', fingerprint = 'a'.repeat(64);
  const external = { Event: { Attribute: [
    { uuid: '00000000-0000-4000-8000-000000000001', type: 'hostname', value: host },
    { uuid: '00000000-0000-4000-8000-000000000002', type: 'x509-fingerprint-sha256', value: fingerprint },
    { uuid: '00000000-0000-4000-8000-000000000003', type: 'url', value: 'https://irrelevant.example.test/' },
  ] } };
  const parsed = parseExternalIntelligenceDocument(external, 'b'.repeat(64), { now: LATER });
  const submitted = createCase({ domain: 'example.test', evidence: { inputHostname: host, observationHostname: 'example.test', capturedAt: NOW, availability: 'registered' } }, NOW);
  const captured = createCase({ domain: 'review.example.test', evidencePin: pin(host, NOW) }, NOW);
  const certificate = createCase({ domain: 'cert.example.test', evidencePin: {
    ...pin('cert.example.test', NOW), field: 'fingerprintSha256', value: fingerprint,
    sourceSchema: { collection: 'external_observations', schema: CERTIFICATE_OBSERVATION_ROWS_SCHEMA, version: 1 },
  } }, NOW);
  const unrelated = createCase({ domain: 'unrelated.example.test', evidencePin: pin('portal.example.test.other.test', NOW) }, NOW);
  const prior = mergeExternalIntelligenceIntoCase([unrelated], unrelated.id, parsed, NOW).record;
  const revised = parseExternalIntelligenceDocument(external, 'c'.repeat(64), { now: LATER });
  for (const preview of [parsed, revised]) {
    const review = reviewCaseIndicatorSightings([captured, submitted, certificate, prior], preview);
    assert.equal(review.unsupported, 1);
    const hostname = review.indicators.find(item => item.type === 'hostname');
    const cert = review.indicators.find(item => item.type === 'certificate');
    assert.deepEqual(hostname?.cases.map(item => [item.caseId, item.sources, item.latestObservedAt]), [
      [captured.id, ['evidence_pin'], NOW], [submitted.id, ['lookup_submitted'], null],
    ]);
    assert.deepEqual(cert?.cases.map(item => [item.caseId, item.sources]), [[certificate.id, ['certificate_pin']]]);
  }
});

test('several selected files are matched in one pass with the same results as one digest at a time', () => {
  type Record = Parameters<typeof casePriorFileSightings>[0][number];
  const first = 'a'.repeat(64), second = 'b'.repeat(64), absent = 'c'.repeat(64);
  const attachment = (digest: string, observedAt: string | null, id: string) => ({ id, fileName: `${id}.bin`, mediaType: 'application/octet-stream',
    byteLength: 1, digestSha256: `sha256:${digest}`, source: null, observedAt, retainedAt: NOW });
  const withFiles = (domain: string, files: ReturnType<typeof attachment>[]) => ({ ...(createCase({ domain }, NOW) as Record), attachments: files }) as Record;
  // One Case retains the first file twice, with two observation times; another retains both files.
  const repeated = withFiles('repeat.example.test', [attachment(first, NOW, 'one'), attachment(first, LATER, 'two')]);
  const both = withFiles('both.example.test', [attachment(second, null, 'three'), attachment(first.toUpperCase(), null, 'four')]);
  const none = withFiles('none.example.test', [attachment('d'.repeat(64), NOW, 'five')]);
  const records = [none, both, repeated];
  const selected = [`sha256:${first}`, second.toUpperCase(), absent, 'not-a-digest'];
  const found = casePriorFileSightingsForDigests(records, selected);
  assert.deepEqual([...found.keys()], selected);
  // Each selected digest is keyed as given and matches exactly what the single-digest call returns.
  for (const digest of selected) assert.deepEqual(found.get(digest), casePriorFileSightings(records, digest), digest);
  const firstFound = found.get(`sha256:${first}`)!;
  assert.deepEqual(firstFound.cases.map(item => [item.caseDomain, item.matches, item.latestObservedAt]),
    [['repeat.example.test', 2, LATER], ['both.example.test', 1, null]]);
  assert.deepEqual(found.get(second.toUpperCase())!.cases.map(item => item.caseDomain), ['both.example.test']);
  assert.deepEqual([found.get(absent), found.get('not-a-digest')], [{ cases: [], omittedCases: 0 }, { cases: [], omittedCases: 0 }]);
  // The result cap and omission count are unchanged.
  const many = Array.from({ length: MAX_CASE_PRIOR_SIGHTING_CASES + 3 }, (_, index) => withFiles(`case${index}.example.test`, [attachment(first, null, `file-${index}`)]));
  const capped = casePriorFileSightingsForDigests(many, [first]).get(first)!;
  assert.deepEqual([capped.cases.length, capped.omittedCases], [MAX_CASE_PRIOR_SIGHTING_CASES, 3]);
  assert.deepEqual(capped, casePriorFileSightings(many, first));
  assert.equal(casePriorFileSightingsForDigests(records, []).size, 0);
});
