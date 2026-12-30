import { requiredValue } from './value-assertions.mts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { syntheticDemoEvidenceScope } from '../frontend/src/lib/analysis/demo-lookup-scope.ts';
import { createCasePracticeRecord } from '../frontend/src/lib/analysis/case-practice.ts';
import { previewTimeline } from '../frontend/src/lib/analysis/public-preview.ts';
import { buildRetainedEvidenceTimeline, retainedTimelineLanes } from '../frontend/src/lib/analysis/retained-evidence-timeline.ts';

import {
  buildSyntheticDemoExport, createSyntheticDemoState, startSyntheticDemoScenario, MAX_SYNTHETIC_DEMO_NOTE_LENGTH,
  MAX_SYNTHETIC_DEMO_SERIALIZED_BYTES, normalizeSyntheticDemoState, parseSyntheticDemoState,
  SYNTHETIC_DEMO_CANDIDATES, SYNTHETIC_DEMO_EXPORT_SCHEMA,
  SYNTHETIC_DEMO_EXPORT_VERSION, SYNTHETIC_DEMO_PROFILE, SYNTHETIC_DEMO_STAGES,
  syntheticDemoCandidate, syntheticDemoCaseRecord, syntheticDemoLookupView,
  syntheticDemoRelationshipGroups, syntheticDemoStage, syntheticDemoTimeline,
} from '../frontend/src/lib/analysis/demo-model.ts';

function completeState(overrides = {}) {
  return { version: 1, started: true, profileReady: true, candidatesReady: true, selectedCandidateId: 'credential-lure', caseReady: true, caseStatus: 'reviewing', note: 'Synthetic analyst note', followUpReady: true, ...overrides };
}

describe('synthetic demo state', () => {
  test('the homepage retains the exact Case check dates and changed fields for each candidate', () => {
    for (const id of ['credential-lure', 'character-edit', 'alternate-tld'] as const) {
      const preview = previewTimeline(id);
      assert.deepEqual(preview.map(item => item.capturedAt), syntheticDemoCandidate(id)!.observations.map(item => item.capturedAt));
      const changes = syntheticDemoTimeline(id, true).flatMap(item => item.changes.map(change => change.field));
      assert.deepEqual(preview[2].changes, changes);
    }
  });
  test('starts each task independently without completing its evidence review', () => {
    for (const [scenario, stage] of [['suspicious-domain', 'lookup'], ['brand-lookalike', 'brands'], ['reported-change', 'monitor']] as const) {
      const state = startSyntheticDemoScenario(scenario);
      assert.equal(syntheticDemoStage(state), stage);
      assert.deepEqual(parseSyntheticDemoState(JSON.stringify(state)), state);
      assert.equal(state.followUpReady, false);
      assert.equal(state.note, '');
    }
  });
  test('creates a bounded empty state', () => {
    assert.deepEqual(createSyntheticDemoState(), { version: 1, started: false, profileReady: false, candidatesReady: false, selectedCandidateId: '', caseReady: false, caseStatus: 'new', note: '', followUpReady: false });
  });

  test('rejects malformed and future state envelopes', () => {
    assert.deepEqual(normalizeSyntheticDemoState(null), createSyntheticDemoState());
    assert.deepEqual(normalizeSyntheticDemoState({ version: 2, profileReady: true }), createSyntheticDemoState());
  });

  test('bounds serialized tab state before parsing', () => {
    assert.equal(parseSyntheticDemoState('{broken'), null);
    assert.equal(parseSyntheticDemoState(JSON.stringify({ version: 2 })), null);
    assert.equal(parseSyntheticDemoState('x'.repeat(MAX_SYNTHETIC_DEMO_SERIALIZED_BYTES + 1)), null);
    assert.equal(parseSyntheticDemoState(JSON.stringify(completeState()))?.caseReady, true);
  });

  test('enforces stage dependencies and known candidate ids', () => {
    const missingProfile = normalizeSyntheticDemoState({ ...completeState(), profileReady: false });
    assert.equal(missingProfile.started, true);
    assert.equal(missingProfile.profileReady, false);
    assert.equal(missingProfile.candidatesReady, false);
    assert.equal(missingProfile.selectedCandidateId, '');
    const unknown = normalizeSyntheticDemoState({ ...completeState(), selectedCandidateId: 'not-a-fixture' });
    assert.equal(unknown.selectedCandidateId, '');
    assert.equal(unknown.caseReady, false);
  });

  test('migrates earlier valid progress by inferring the dashboard start state', () => {
    const migrated = normalizeSyntheticDemoState({ version: 1, profileReady: true, candidatesReady: false });
    assert.equal(migrated.started, true);
    assert.equal(migrated.profileReady, true);
    assert.equal(migrated.followUpReady, false);
  });

  test('bounds notes, removes unsafe controls, and validates status', () => {
    const result = normalizeSyntheticDemoState(completeState({ caseStatus: 'escalated', note: `safe\u0000${'x'.repeat(MAX_SYNTHETIC_DEMO_NOTE_LENGTH + 20)}` }));
    assert.equal(result.caseStatus, 'new');
    assert.equal(result.note.includes('\u0000'), false);
    assert.equal(result.note.length, MAX_SYNTHETIC_DEMO_NOTE_LENGTH);
  });

  test('derives the furthest valid stage', () => {
    assert.equal(syntheticDemoStage(createSyntheticDemoState()), 'dashboard');
    assert.equal(syntheticDemoStage({ ...createSyntheticDemoState(), started: true }), 'brands');
    assert.equal(syntheticDemoStage({ ...completeState(), candidatesReady: false, selectedCandidateId: '', caseReady: false, followUpReady: false }), 'discover');
    assert.equal(syntheticDemoStage({ ...completeState(), selectedCandidateId: '', caseReady: false, followUpReady: false }), 'bulk');
    assert.equal(syntheticDemoStage({ ...completeState(), caseReady: false, followUpReady: false }), 'lookup');
    assert.equal(syntheticDemoStage(completeState()), 'monitor');
  });

  test('exposes only the fixed candidate inventory', () => {
    assert.deepEqual(SYNTHETIC_DEMO_CANDIDATES.map(candidate => candidate.domain), [
      'exampleshop-login.example', 'examplesh0p.example', 'exampleshop.invalid',
    ]);
    assert.equal(syntheticDemoCandidate('credential-lure')?.domain, 'exampleshop-login.example');
    assert.equal(syntheticDemoCandidate('character-edit')?.mutation, 'Character substitution');
    assert.equal(syntheticDemoCandidate('unknown'), null);
  });

  test('uses the production-shaped profile and centralized stage manifest', () => {
    assert.deepEqual(SYNTHETIC_DEMO_STAGES.map((stage) => stage.id), ['dashboard', 'brands', 'discover', 'bulk', 'lookup', 'monitor']);
    assert.deepEqual(SYNTHETIC_DEMO_PROFILE.officialDomains, ['exampleshop.example']);
    assert.equal(SYNTHETIC_DEMO_PROFILE.name, 'Example Shop');
    assert.equal(SYNTHETIC_DEMO_PROFILE.pageBaseline?.complete, true);
    assert.equal(Object.isFrozen(SYNTHETIC_DEMO_PROFILE.pageBaseline), true);
  });

  test('derives the bounded timeline through production case normalization', () => {
    const baseline = syntheticDemoTimeline('credential-lure');
    const complete = syntheticDemoTimeline('credential-lure', true);
    assert.equal(baseline.length, 1);
    assert.equal(complete.length, 2);
    assert.equal(requiredValue(complete[0]).repeated, true);
    assert.ok(requiredValue(complete[1]).changes.some((change) => change.field === 'Risk score'));
    requiredValue(requiredValue(complete[1]).changes[0]).field = 'Changed copy';
    assert.equal(requiredValue(requiredValue(SYNTHETIC_DEMO_CANDIDATES[0]).observations[2]).riskScore, 86);
    assert.deepEqual(syntheticDemoTimeline('unknown', true), []);
  });

  test('adapts fixtures to production lookup, relationship, and case component contracts', () => {
    const lookup = syntheticDemoLookupView('credential-lure');
    assert.ok(lookup);
    assert.equal(lookup.assessment.risk.score, 78);
    assert.equal(lookup.registry.rdapParsed.domain, 'exampleshop-login.example');
    assert.deepEqual(
      [lookup.dns.status, lookup.http.status, lookup.securityPosture.status, lookup.technology.status, lookup.network.status, lookup.tls.status],
      ['Success', 'Success', 'Success', 'Success', 'Success', 'Success'],
    );
    assert.equal(requiredValue(lookup.dns.rows[0]).label, 'Nameservers');
    assert.deepEqual(lookup.http.attempts, []);
    assert.equal(lookup.securityTxt.state, 'present');
    assert.equal(lookup.credentialSurface.classifiedCount, 3);
    assert.equal(lookup.credentialSurface.categories.password, 1);
    assert.equal(lookup.credentialSurface.actions.external, 1);
    assert.equal(SYNTHETIC_DEMO_CANDIDATES[0]?.observations[0]?.hasExternalFormAction, true);
    assert.equal(lookup.securityPosture.summary.potentialExposure, 1);
    assert.deepEqual(lookup.technology.findings.map((finding) => finding.name), ['Example CMS', 'Example Commerce', 'Example Edge']);
    assert.equal(lookup.network.address, '203.0.113.44');
    assert.equal(lookup.tls.alternativeNames.length, 2);
    const tlsObservedAt = requiredValue(lookup.tls.observedAt);
    assert.ok(Date.parse(lookup.tls.validFrom!) <= Date.parse(tlsObservedAt));
    assert.ok(Date.parse(tlsObservedAt) <= Date.parse(lookup.tls.validTo!));
    const parked = requiredValue(syntheticDemoLookupView('character-edit'));
    const parkedCandidate = requiredValue(SYNTHETIC_DEMO_CANDIDATES.find((candidate) => candidate.id === 'character-edit'));
    assert.equal(parkedCandidate.observations[0]?.hasMx, false);
    assert.equal(parked.tls.complete, false);
    assert.equal(parked.securityPosture.findings.some((finding) => finding.id === 'certificate-hostname'), false);
    assert.equal(syntheticDemoLookupView('unknown'), null);

    const relationships = syntheticDemoRelationshipGroups();
    assert.equal(relationships.length, 1);
    assert.deepEqual(requiredValue(relationships[0]).domains, ['examplesh0p.example', 'exampleshop-login.example']);

    const record = syntheticDemoCaseRecord(completeState());
    assert.ok(record);
    assert.equal(record.domain, 'exampleshop-login.example');
    assert.equal(record.evidenceHistory.length, 2);
    assert.notEqual(requiredValue(record.evidenceHistory[0]).firstCapturedAt, requiredValue(record.evidenceHistory[0]).capturedAt);
    assert.equal(syntheticDemoCaseRecord(createSyntheticDemoState()), null);
  });

  test('keeps synthetic HTTP origins separate from unavailable full URL provenance', () => {
    const before = structuredClone(SYNTHETIC_DEMO_CANDIDATES);
    for (const [id, origin, response] of [
      ['credential-lure', 'https://exampleshop-login.example', 'HTTP 200'],
      ['character-edit', 'https://examplesh0p.example', 'HTTP 200'],
      ['alternate-tld', 'Not retained', 'Not observed'],
    ] as const) {
      const http = requiredValue(syntheticDemoLookupView(id)).http;
      const rows = Object.fromEntries(http.rows.map(row => [row.label, row.value]));
      assert.equal(rows['Requested URL'], 'Not retained');
      assert.equal(rows['Final URL'], 'Not retained');
      assert.equal(rows['Final origin'], origin);
      assert.equal(rows.Response, response);
      assert.deepEqual(http.attempts, []);
      assert.deepEqual(http.redirects, []);
      assert.equal(http.complete, id !== 'alternate-tld');
    }
    assert.deepEqual(SYNTHETIC_DEMO_CANDIDATES, before);
  });

  test('projects only the clocks and scope actually supplied by each demo source', () => {
    const before = structuredClone(SYNTHETIC_DEMO_CANDIDATES);
    const scope = requiredValue(syntheticDemoEvidenceScope('credential-lure'));
    const source = (id: string) => requiredValue(scope.sources.find(item => item.id === id));
    const rows = (id: string) => Object.fromEntries(source(id).rows.map(row => [row.label, row.value]));
    assert.equal(rows('registry')['Returned domain'], 'exampleshop-login.example');
    assert.equal(rows('whois')['Returned domain'], 'exampleshop-login.example');
    assert.equal(source('registry').observedAt, '2026-06-26T11:12:00.000Z');
    assert.equal(source('tls').observedAt, '2026-06-26T11:14:00.000Z');
    assert.equal(syntheticDemoCandidate('credential-lure')?.provenance.lastObservedAt, '2026-06-26T11:10:00.000Z');
    assert.equal(syntheticDemoLookupView('credential-lure')?.network.fetchedAt, '');
    assert.equal(source('whois').observedAt, null);
    assert.equal(source('dns').observedAt, null);
    assert.equal(rows('dns')['NS outcome'], 'Exact outcome not retained');
    assert.equal(rows('dns')['Retained HTTPS answer owners'], 'Not retained');
    assert.equal(rows('http')['Requested URL'], 'Not retained');
    assert.equal(rows('http')['Final URL'], 'Not retained');
    assert.equal(source('http').observedAt, null);
    assert.equal(rows('tls')['Connection hostname (SNI)'], 'Not retained');
    assert.equal(rows('tls')['Certificate DNS names'], 'exampleshop-login.example, www.exampleshop-login.example');
    const incomplete = requiredValue(syntheticDemoEvidenceScope('alternate-tld'));
    assert.ok(incomplete.sources.every(item => item.observedAt === null));
    for (const id of ['registry', 'whois']) assert.equal(incomplete.sources.find(item => item.id === id)?.rows[0]?.value, 'Not retained');
    assert.equal(syntheticDemoEvidenceScope('unknown'), null);
    assert.deepEqual(SYNTHETIC_DEMO_CANDIDATES, before);
  });

  test('projects fictional Case history as combined observations without multiplying family evidence', () => {
    const record = requiredValue(syntheticDemoCaseRecord(completeState()));
    const before = structuredClone(record);
    const timeline = buildRetainedEvidenceTimeline({ cases: [record], now: record.updatedAt });
    const observations = timeline.items.filter(item => item.kind === 'case_snapshot');
    assert.equal(observations.length, 2);
    assert.ok(observations.every(item => item.family === 'combined'));
    assert.deepEqual(observations.map(item => item.observedAt).sort(), ['2026-06-27T11:15:00.000Z', '2026-07-01T11:15:00.000Z']);
    assert.equal(timeline.evaluatedAt, '2026-07-01T11:20:00.000Z');
    const lanes = retainedTimelineLanes(timeline.items);
    assert.equal(lanes.find(lane => lane.family === 'combined')?.count, 2);
    for (const family of ['registration', 'dns', 'tls', 'page']) assert.equal(lanes.find(lane => lane.family === family)?.count, 0);
    assert.deepEqual(record, before);
  });
});

describe('synthetic demo export', () => {
  test('builds an explicitly synthetic deterministic package', () => {
    const payload = buildSyntheticDemoExport(completeState(), '2026-07-14T01:02:03.000Z');
    assert.equal(payload.schema, SYNTHETIC_DEMO_EXPORT_SCHEMA);
    assert.equal(payload.version, SYNTHETIC_DEMO_EXPORT_VERSION);
    assert.equal(payload.synthetic, true);
    assert.equal(payload.generatedAt, '2026-07-14T01:02:03.000Z');
    assert.equal(payload.case.domain, 'exampleshop-login.example');
    assert.equal(payload.timeline.length, 2);
    assert.equal(payload.provenance.source, 'Certificate Transparency');
    assert.equal(payload.evidence.securityTxt.state, 'present');
    assert.equal(payload.evidence.credentialSurface.categories.password, 1);
    assert.equal(requiredValue(payload.evidence.structuredIdentity.entities[0]).name, 'Example Shop account service');
    assert.deepEqual(payload.evidence.technology.findings.map((finding) => finding.name), ['Example CMS', 'Example Commerce', 'Example Edge']);
    assert.equal(payload.evidence.observedNetwork.address, '203.0.113.44');
    assert.match(payload.warning, /Synthetic demonstration data only/);
    assert.ok(payload.limitations.every((item) => /fixture|request|live assessment/i.test(item)));
  });

  test('attributes only the evidence to fixtures and names what was entered, for each walkthrough and after a reload', () => {
    for (const scenario of ['suspicious-domain', 'brand-lookalike', 'reported-change'] as const) {
      const started = { ...startSyntheticDemoScenario(scenario), profileReady: true, candidatesReady: true,
        selectedCandidateId: 'credential-lure', caseReady: true, followUpReady: true, caseStatus: 'monitoring' };
      const reports = ['', 'My own typed note'].map(note => {
        // The page restores exactly this text from tab storage after a reload.
        const restored = parseSyntheticDemoState(JSON.stringify({ ...started, note }));
        const report = buildSyntheticDemoExport(restored, '2026-07-02T12:00:00.000Z');
        assert.deepEqual(report.case, { domain: 'exampleshop-login.example', status: 'monitoring', note: note || null }, scenario);
        const limitations = report.limitations.join(' ');
        assert.doesNotMatch(limitations, /All values are fixed/iu);
        assert.match(limitations, /evidence[^.]*fixed local fixtures/iu);
        assert.match(limitations, /status was set in the walkthrough/iu);
        assert.match(limitations, /export time[^.]*device[^.]*not from a fixture/iu);
        assert.equal(/note was typed there; it is not a fixture/iu.test(limitations), Boolean(note), scenario);
        assert.equal(/no note was typed/iu.test(limitations), !note, scenario);
        assert.match(report.warning, /apart from what you entered/iu);
        return report;
      });
      assert.deepEqual(reports[0]!.evidence, reports[1]!.evidence);
      assert.deepEqual(reports[0]!.timeline, reports[1]!.timeline);
    }
    // Resetting leaves nothing to report.
    assert.throws(() => buildSyntheticDemoExport(createSyntheticDemoState(), '2026-07-02T12:00:00.000Z'), /Complete the monitored synthetic case/);
    // The separate Case-form practice is another record and never enters this report.
    assert.match(JSON.stringify(createCasePracticeRecord()), /case-practice\.example/u);
    assert.doesNotMatch(JSON.stringify(buildSyntheticDemoExport(completeState(), '2026-07-02T12:00:00.000Z')), /case-practice\.example/u);
  });

  test('does not mutate state or shared fixtures', () => {
    const state = completeState();
    const before = structuredClone(state);
    const payload = buildSyntheticDemoExport(state, '2026-07-14T01:02:03.000Z');
    payload.assessment.signals.push('Changed export');
    payload.evidence.dns.nameservers.push('changed.invalid');
    payload.evidence.securityTxt.contacts.push('mailto:changed@invalid.example');
    requiredValue(requiredValue(payload.timeline[1]).changes[0]).field = 'Changed timeline';
    assert.deepEqual(state, before);
    assert.equal(requiredValue(SYNTHETIC_DEMO_CANDIDATES[0]).signals.includes('Changed export'), false);
    assert.equal(requiredValue(SYNTHETIC_DEMO_CANDIDATES[0]).evidence.dns.nameservers.includes('changed.invalid'), false);
    assert.equal(requiredValue(requiredValue(SYNTHETIC_DEMO_CANDIDATES[0]).observations[2]).riskScore, 86);
  });

  test('refuses incomplete state and malformed timestamps', () => {
    assert.throws(() => buildSyntheticDemoExport(createSyntheticDemoState(), '2026-07-14T00:00:00.000Z'), /Complete the monitored synthetic case/);
    assert.throws(() => buildSyntheticDemoExport(completeState({ followUpReady: false }), '2026-07-14T00:00:00.000Z'), /Complete the monitored synthetic case/);
    assert.throws(() => buildSyntheticDemoExport(completeState(), 'not-a-date'), /valid export timestamp/);
    assert.throws(() => buildSyntheticDemoExport(completeState(), `2026-07-14T00:00:00.000Z\n`), /valid export timestamp/);
  });
});
