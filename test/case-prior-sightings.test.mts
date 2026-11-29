import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCase, updateCase } from '../packages/cases/case-model.mts';
import { casePriorFileSightings, casePriorHostnameSightings } from '../packages/cases/case-prior-sightings.mts';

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
