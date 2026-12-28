import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { LOOKUP_EVIDENCE_SCHEMA_VERSION } from '../lib/evidence-export.mts';
import {
  appendCaseAction,
  appendCaseActionTransition,
  appendCaseAssertion,
  appendCaseClosure,
  appendCaseDecision,
  appendCaseEvidencePin,
  appendCaseEvidencePins,
  appendCaseManualTrailEvent,
  appendCaseObservedEffectReview,
  appendCaseSighting,
  buildCaseActionOutcomeSummary,
  buildCaseClosureLinkContext,
  buildCaseInvestigationTrail,
  buildCaseResponseLifecycleSummary,
  countEvidenceLinkedCaseDecisions,
  isLegalCaseActionTransition,
  MAX_CASE_ACTION_BYTES,
  MAX_CASE_ACTION_EVENTS_PER_ACTION,
  MAX_CASE_ACTION_HISTORY_BYTES_PER_CASE,
  MAX_CASE_ACTIONS,
  MAX_CASE_ASSERTIONS,
  MAX_CASE_DECISIONS,
  MAX_CASE_EVIDENCE_PINS,
  MAX_CASE_MANUAL_TRAIL_EVENTS,
  MAX_CASE_SIGHTINGS,
  mergeCaseActions,
  normalizeCaseActions,
  normalizeCaseClosureHistory,
  normalizeCaseDecisions,
  normalizeCaseEvidencePins,
  normalizeCaseObservedEffectHistory,
  normalizeCaseSightings,
  updateCaseAction,
  updateCaseAssertion,
} from '../frontend/src/lib/analysis/case-response-model.ts';
import { CASE_RESPONSE_STAGE_DEFINITIONS } from '../frontend/src/lib/analysis/case-response-stage.ts';
import * as caseModel from '../frontend/src/lib/analysis/case-model.ts';
import { requiredValue } from './value-assertions.mts';
import { caseClosureReviewBlocker } from '../packages/cases/case-response-outcomes.mts';
import { MAX_CASE_CHECKPOINT_FACTS } from '../packages/contracts/case-portability.mts';
import { readEditableCaseExport } from '../packages/cases/case-export-input.mts';

const NOW = '2026-07-28T01:00:00.000Z';
const LATER = '2026-07-29T01:00:00.000Z';
const NEXT = '2026-07-30T01:00:00.000Z';
const LATEST = '2026-07-31T01:00:00.000Z';

test('new independent non-reproduction closures require complete evidence without rewriting historical closures', () => {
  const original = { id: 'historical-review', state: 'not_reproduced', observedAt: NOW, createdAt: LATER,
    sourceClass: 'analyst', source: 'Manual observation', completeness: 'partial', limitations: ['One source unavailable.'] };
  const effects = normalizeCaseObservedEffectHistory({ reviews: [original] }, NEXT);
  const rawClosure = { id: 'historical-closure', reason: 'independently_not_reproduced', summary: 'Historical analyst decision.',
    observedEffectReviewId: original.id, actionId: null, limitations: [], createdAt: NEXT };
  const historical = normalizeCaseClosureHistory({ records: [rawClosure] }, NEXT, new Set([original.id]), new Set(), {}, buildCaseClosureLinkContext(effects, []));
  assert.equal(historical.records.length, 1);
  assert.equal(historical.records[0]?.id, rawClosure.id);
  assert.equal(effects.reviews[0]?.completeness, 'partial');
  const retained = { ...caseModel.createCase({ domain: 'example.test' }, NOW), observedEffects: effects, closures: historical };
  const payload = caseModel.buildCaseExport([retained], NEXT);
  const imported = caseModel.mergeCases([], payload).cases[0]!;
  assert.equal(imported.closures.records[0]?.id, rawClosure.id);
  assert.equal(imported.observedEffects.reviews[0]?.completeness, 'partial');
  assert.equal(readEditableCaseExport(JSON.stringify(payload))[0]?.closures.records[0]?.id, rawClosure.id);
  assert.throws(() => appendCaseClosure(historical, rawClosure, LATEST, effects, []), /requires a complete observation/u);
  assert.equal(historical.records.length, 1);
  for (const completeness of ['unknown', 'partial', 'inconclusive', 'complete']) {
    const reviews = normalizeCaseObservedEffectHistory({ reviews: [{ ...original, completeness }] }, NEXT);
    const review = reviews.reviews[0]!;
    assert.equal(caseClosureReviewBlocker('independently_not_reproduced', review, LATEST) === null, completeness === 'complete');
    if (completeness === 'complete') {
      assert.equal(appendCaseClosure(historical, rawClosure, LATEST, reviews, []).records.length, 2);
      for (const [field, value] of [['observedAt', 'invalid'], ['createdAt', 'invalid'], ['observedAt', '2030-01-01T00:00:00Z'], ['createdAt', '2030-01-01T00:00:00Z']]) {
        assert.notEqual(caseClosureReviewBlocker('independently_not_reproduced', { ...review, [field!]: value }, LATEST), null);
      }
      assert.notEqual(caseClosureReviewBlocker('independently_not_reproduced', review, 'invalid'), null);
      const recheck = { targetHostname: 'example.test', baselinePinId: null, conditions: 'Same hostname and source',
        questionId: 'question', question: 'Is the selected content still observed?', conditionsMatch: 'comparable' as const };
      assert.equal(caseClosureReviewBlocker('independently_not_reproduced', { ...review, recheck }, LATEST), null);
      assert.notEqual(caseClosureReviewBlocker('independently_not_reproduced', { ...review, recheck: { ...recheck, conditionsMatch: 'unknown' } }, LATEST), null);
      assert.notEqual(caseClosureReviewBlocker('independently_not_reproduced', { ...review, recheck: { ...recheck, conditionsMatch: 'different' } }, LATEST), null);
    }
  }
  assert.equal(appendCaseClosure(historical, { reason: 'unable_to_proceed', summary: 'Evidence is incomplete.' }, LATEST, effects, []).records.length, 2);
});

test('oversized checkpoint writes reject the whole selection rather than silently dropping evidence', () => {
  const selected = Array.from({ length: MAX_CASE_CHECKPOINT_FACTS + 1 }, (_, index) => ({ label: `Fact ${index}`, value: 'Retained value' }));
  assert.throws(() => appendCaseEvidencePins([], selected, NOW), /No evidence was saved/u);
  assert.equal(selected.length, MAX_CASE_CHECKPOINT_FACTS + 1);
});

test('the response workflow retains one ordered canonical stage vocabulary', () => {
  assert.deepEqual(Object.entries(CASE_RESPONSE_STAGE_DEFINITIONS), [
    ['observation', { number: 1, label: 'Observation' }],
    ['assessment', { number: 2, label: 'Assessment' }],
    ['response_decision', { number: 3, label: 'Response decision' }],
    ['evidence_handoff', { number: 4, label: 'Evidence handoff' }],
    ['outcome_tracking', { number: 5, label: 'Outcome tracking' }],
  ]);
  assert.equal(Object.isFrozen(CASE_RESPONSE_STAGE_DEFINITIONS), true);
  assert.equal(Object.values(CASE_RESPONSE_STAGE_DEFINITIONS).every(Object.isFrozen), true);
});

describe('case response record normalization', () => {
  test('retains undated pins and sightings without substituting creation or import time', () => {
    for (const observedAt of [undefined, null, '', '2026-02-30T10:00:00Z', '2026-07-28T01:00:00', 'not-a-time']) {
      const pin = requiredValue(appendCaseEvidencePin([], { label: 'Retained fact', value: 'Observed content', observedAt }, LATER)[0]);
      const sighting = requiredValue(appendCaseSighting([], { state: 'reported_by_provider', source: 'Fixture report', observedAt }, LATER)[0]);
      assert.equal(pin.observedAt, null);
      assert.equal(sighting.observedAt, null);
      assert.equal(pin.createdAt, LATER);
      assert.equal(sighting.createdAt, LATER);
      assert.equal(requiredValue(normalizeCaseEvidencePins([pin], LATEST)[0]).observedAt, null);
      assert.equal(requiredValue(normalizeCaseSightings([sighting], LATEST)[0]).observedAt, null);
    }
    const pin = requiredValue(appendCaseEvidencePin([], { label: 'Dated fact', value: 'Observed content', observedAt: NOW }, LATER)[0]);
    assert.equal(pin.observedAt, NOW);
    assert.equal(pin.createdAt, LATER);
    const sights = normalizeCaseSightings([
      { id: 'dated', state: 'analyst_confirmed', source: 'Fixture review', observedAt: NOW, createdAt: LATER },
      { id: 'undated', state: 'analyst_confirmed', source: 'Fixture review', observedAt: null, createdAt: NEXT },
    ], LATEST);
    assert.deepEqual(sights.map((item) => item.id), ['dated', 'undated']);
    const trail = buildCaseInvestigationTrail({ sightings: sights });
    assert.equal(trail[0]?.createdAt, NEXT);
    assert.match(trail[0]?.detail ?? '', /observed time unavailable/);
    assert.equal(trail[1]?.createdAt, LATER);
    assert.match(trail[1]?.detail ?? '', new RegExp(NOW.replaceAll('.', '\\.')));
  });

  test('import content identity is optional, bounded and not inferred for historical pins', () => {
    const input = { label: 'Imported fact', value: 'Retained observation', importContentSha256: 'a'.repeat(64) };
    const current = requiredValue(normalizeCaseEvidencePins([input], NOW, { sourceVersion: 15 })[0]);
    assert.equal(current.importContentSha256, 'a'.repeat(64));
    assert.equal(requiredValue(appendCaseEvidencePin([], input, NOW)[0]).importContentSha256, 'a'.repeat(64));
    for (const sourceVersion of [12, 13, 14]) {
      assert.equal(Object.hasOwn(requiredValue(normalizeCaseEvidencePins([input], NOW, { sourceVersion })[0]), 'importContentSha256'), false);
    }
    for (const value of [undefined, null, '', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), 'A'.repeat(64)]) {
      assert.equal(Object.hasOwn(requiredValue(normalizeCaseEvidencePins([{ ...input, importContentSha256: value }], NOW)[0]), 'importContentSha256'), false);
    }
  });

  test('pins keep bounded provenance and explicit completeness', () => {
    const pins = appendCaseEvidencePin([], {
      label: 'Observed form',
      value: 'A credential form was present.',
      source: 'deep lookup',
      observedAt: NOW,
      completeness: 'partial',
      limitations: ['Rendered JavaScript was not evaluated.'],
    }, NOW);
    const pin = requiredValue(pins[0]);
    assert.equal(pin.label, 'Observed form');
    assert.equal(pin.completeness, 'partial');
    assert.deepEqual(pin.limitations, ['Rendered JavaScript was not evaluated.']);
  });

  test('decisions retain only valid references to existing pins', () => {
    const pins = appendCaseEvidencePin([], { label: 'Fact', value: 'Observed value' }, NOW);
    const pin = requiredValue(pins[0]);
    const decisions = appendCaseDecision([], {
      summary: 'Escalate for review',
      rationale: 'The selected evidence warrants a provider review.',
      evidencePinIds: [pin.id, 'missing-pin'],
    }, NOW, new Set([pin.id]));
    assert.deepEqual(requiredValue(decisions[0]).evidencePinIds, [pin.id]);
  });

  test('decision support counts each linked decision once and excludes missing pins', () => {
    const decisions = [
      { evidencePinIds: [] },
      { evidencePinIds: ['pin-retired'] },
      { evidencePinIds: ['pin-kept', 'pin-kept'] },
      { evidencePinIds: ['pin-retired', 'pin-kept'] },
    ];
    const original = structuredClone(decisions);
    assert.equal(countEvidenceLinkedCaseDecisions([], [{ id: 'pin-kept' }]), 0);
    assert.equal(countEvidenceLinkedCaseDecisions(decisions, []), 0);
    assert.equal(countEvidenceLinkedCaseDecisions(decisions, [{ id: 'pin-other' }]), 0);
    assert.equal(countEvidenceLinkedCaseDecisions(decisions, [{ id: 'pin-kept' }]), 2);
    assert.equal(countEvidenceLinkedCaseDecisions(decisions, [{ id: 'pin-kept' }, { id: 'pin-retired' }]), 3);
    assert.deepEqual(decisions, original);
  });

  test('current decisions retain bounded confidence while older schemas migrate without inventing it', () => {
    const current = requiredValue(normalizeCaseDecisions([{
      summary: 'Escalate for review',
      rationale: 'The selected evidence warrants review.',
      confidence: 'moderate',
      confidenceBasis: 'Two consistent retained observations.',
      createdAt: NOW,
    }], NOW, undefined, { sourceVersion: 15 })[0]);
    assert.equal(current.confidence, 'moderate');
    assert.equal(current.confidenceBasis, 'Two consistent retained observations.');

    const migrated = requiredValue(normalizeCaseDecisions([current], NOW, undefined, { sourceVersion: 14 })[0]);
    assert.equal(migrated.confidence, 'unknown');
    assert.equal(migrated.confidenceBasis, '');
  });

  test('checkpoints append bounded selected facts with typed provenance metadata', () => {
    const pins = appendCaseEvidencePins([], [
      {
        checkpointId: 'checkpoint-one',
        field: 'dns.mx',
        category: 'dns',
        label: 'MX hosts',
        value: 'mx.response.example',
        source: 'DNS',
        sourceState: 'success',
        sourceSchema: {
          collection: 'lookup_result',
          schema: 'whoisleuth.lookup-evidence',
          version: LOOKUP_EVIDENCE_SCHEMA_VERSION,
        },
        observedAt: NOW,
        collectionDepth: 'deep',
        completeness: 'complete',
        truncated: false,
      },
      {
        checkpointId: 'checkpoint-one',
        field: 'tls.protocol',
        category: 'tls',
        label: 'TLS protocol',
        value: 'TLSv1.3',
        source: 'TLS',
        sourceState: 'partial',
        observedAt: NOW,
        collectionDepth: 'deep',
        completeness: 'partial',
        truncated: true,
      },
    ], NOW);
    assert.equal(pins.length, 2);
    assert.equal(pins[0]?.field, 'dns.mx');
    assert.equal(pins[0]?.sourceSchema?.version, LOOKUP_EVIDENCE_SCHEMA_VERSION);
    assert.equal(pins[1]?.truncated, true);
  });

  test('actions retain explicit legal transitions and derive mutable projections from history', () => {
    assert.equal(isLegalCaseActionTransition('drafting', 'ready_for_review', 'analyst'), true);
    assert.equal(isLegalCaseActionTransition('acknowledged', 'submitted', 'analyst'), false);
    let actions = appendCaseAction([], {
      type: 'registrar_report',
      recipient: 'abuse@example.test',
      contactSource: 'registrar RDAP',
      contactLimitations: ['Contact monitoring is not verified.'],
    }, NOW);
    const action = requiredValue(actions[0]);
    assert.equal(action.state, 'drafting');
    assert.equal(Object.hasOwn(requiredValue(action.history[0]), 'actionId'), false);
    assert.throws(() => appendCaseActionTransition(actions, action.id, {
      nextState: 'ready_for_review',
      sourceClass: 'provider',
      provenance: 'provider_pre_submission_review',
    }, LATER), /not permitted/iu);
    actions = appendCaseActionTransition(actions, action.id, {
      nextState: 'ready_for_review',
      occurredAt: LATER,
      sourceClass: 'analyst',
      provenance: 'analyst_readiness_review',
      evidencePinId: 'pin-one',
      limitations: ['Recipient monitoring remains unverified.'],
    }, LATER);
    assert.equal(requiredValue(actions[0]).state, 'ready_for_review');
    assert.throws(() => appendCaseActionTransition(actions, action.id, {
      nextState: 'submitted',
      sourceClass: 'analyst',
    }, NEXT), /not permitted/iu);
    actions = appendCaseActionTransition(actions, action.id, {
      nextState: 'reviewed', sourceClass: 'analyst', provenance: 'analyst_content_review',
    }, NEXT);
    actions = appendCaseActionTransition(actions, action.id, {
      nextState: 'authorised', sourceClass: 'analyst', provenance: 'explicit_analyst_authorisation',
    }, '2026-07-30T02:00:00.000Z');
    assert.throws(() => appendCaseActionTransition(actions, action.id, {
      nextState: 'submitted', sourceClass: 'analyst', provenance: 'submission_with_conflated_outcome',
      providerOutcome: 'accepted_for_review',
    }, '2026-07-30T03:00:00.000Z'), /invalid time, provider outcome, or provenance/iu);
    actions = appendCaseActionTransition(actions, action.id, {
      nextState: 'submitted', sourceClass: 'analyst', provenance: 'deliberate_external_submission',
    }, '2026-07-30T03:00:00.000Z');
    assert.throws(() => appendCaseActionTransition(actions, action.id, {
      nextState: 'submitted', sourceClass: 'provider', provenance: 'misattributed_no_response',
      providerOutcome: 'no_response',
    }, '2026-07-30T03:30:00.000Z'), /explicit analyst transition/iu);
    const pending = appendCaseActionTransition(actions, action.id, {
      nextState: 'submitted', sourceClass: 'analyst', providerOutcome: 'no_response',
    }, LATEST);
    const previous = requiredValue(requiredValue(pending[0]).history.at(-1));
    assert.ok(previous.applied);
    // A retained identifier that sorts after the new event must not turn a
    // previously applied observation into an unapplied conflict.
    const retained = pending.map(row => ({ ...row, history: row.history.map(event =>
      event === previous ? { ...event, id: 'z-prior' } : event) }));
    const reply = { nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'accepted_for_review' };
    assert.throws(() => appendCaseActionTransition(retained, action.id, reply, LATEST), /more precise/iu);
    const later = new Date(Date.parse(LATEST) + 1000).toISOString();
    assert.ok(appendCaseActionTransition(retained, action.id, reply, later)[0]?.history.every(event => event.applied));
    actions = appendCaseActionTransition(actions, action.id, {
      nextState: 'acknowledged',
      sourceClass: 'provider',
      provenance: 'provider_acknowledgement',
      reference: 'CASE-123',
      providerOutcome: 'accepted_for_review',
      outcomeDetail: 'Provider acknowledged receipt for review.',
    }, LATEST);
    const updated = requiredValue(actions[0]);
    assert.equal(updated.state, 'acknowledged');
    assert.equal(updated.reference, 'CASE-123');
    assert.equal(updated.providerOutcome, 'accepted_for_review');
    assert.equal(updated.history.length, 6);
    assert.equal(updated.history[1]?.occurredAt, LATER);
    assert.equal(updated.history[1]?.evidencePinId, 'pin-one');
    assert.equal(new Set(updated.history.map((event) => event.id)).size, updated.history.length);
    assert.equal(updated.history.every((event) => event.applied), true);

    assert.throws(() => updateCaseAction(actions, {
      id: action.id, state: 'terminal', reference: 'rewritten', providerOutcome: 'duplicate',
    }, LATEST), /append-only action transition/iu);
    assert.throws(() => updateCaseAction(actions, {
      id: action.id, recipient: 'Rewritten response desk',
    }, LATEST), /cannot be rewritten.*follow-on action/iu);

    let withdrawn = appendCaseAction([], { recipient: 'Cancelled draft owner' }, NOW);
    const withdrawnId = requiredValue(withdrawn[0]).id;
    assert.throws(() => appendCaseActionTransition(withdrawn, withdrawnId, {
      nextState: 'terminal', sourceClass: 'analyst', provenance: 'analyst_cancelled_draft',
    }, LATER), /invalid time, provider outcome, or provenance/iu);
    withdrawn = appendCaseActionTransition(withdrawn, withdrawnId, {
      nextState: 'terminal', sourceClass: 'analyst', provenance: 'analyst_withdrawal',
      providerOutcome: 'withdrawn', outcomeDetail: 'The analyst withdrew the draft before authorisation.',
    }, LATER);
    assert.equal(requiredValue(withdrawn[0]).state, 'terminal');
    assert.equal(requiredValue(withdrawn[0]).providerOutcome, 'withdrawn');
  });

  test('action summaries separate each explicit state, deadlines, and typed provider outcomes', () => {
    let actions = appendCaseAction([], {
      type: 'registrar_report', recipient: 'Registrar response desk',
      dueAt: '2026-07-27T01:00:00.000Z', followUpAt: NOW,
    }, NOW);
    const firstId = requiredValue(actions[0]).id;
    for (const [index, nextState] of (['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const).entries()) {
      actions = appendCaseActionTransition(actions, firstId, {
        nextState, sourceClass: 'analyst', provenance: `analyst_${nextState}`,
      }, new Date(Date.parse(NOW) + (index + 1) * 60_000).toISOString());
    }
    actions = appendCaseAction(actions, {
      type: 'registry_report', recipient: 'Registry response desk',
    }, '2026-07-28T02:00:00.000Z');
    const secondId = requiredValue(actions[1]).id;
    for (const [index, nextState] of (['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const).entries()) {
      actions = appendCaseActionTransition(actions, secondId, {
        nextState, sourceClass: 'analyst', provenance: `analyst_${nextState}`,
      }, new Date(Date.parse(NOW) + (index + 61) * 60_000).toISOString());
    }
    actions = appendCaseActionTransition(actions, secondId, {
      nextState: 'acknowledged', sourceClass: 'provider', provenance: 'provider_response',
      providerOutcome: 'partially_remediated', outcomeDetail: 'Provider reported a partial change.',
    }, NEXT);
    actions = appendCaseActionTransition(actions, secondId, {
      nextState: 'terminal', sourceClass: 'provider', provenance: 'provider_terminal_handling',
      providerOutcome: 'provider_reports_resolved', outcomeDetail: 'Provider reported resolution.',
    }, LATEST);
    const summary = buildCaseActionOutcomeSummary(actions, LATER);
    assert.deepEqual({
      total: summary.total,
      active: summary.active,
      drafting: summary.drafting,
      readyForReview: summary.readyForReview,
      reviewed: summary.reviewed,
      authorised: summary.authorised,
      submitted: summary.submitted,
      acknowledged: summary.acknowledged,
      terminal: summary.terminal,
      overdue: summary.overdue,
      followUpDue: summary.followUpDue,
      withProviderOutcome: summary.withProviderOutcome,
    }, {
      total: 2,
      active: 1,
      drafting: 0,
      readyForReview: 0,
      reviewed: 0,
      authorised: 0,
      submitted: 1,
      acknowledged: 0,
      terminal: 1,
      overdue: 1,
      followUpDue: 1,
      withProviderOutcome: 1,
    });
    assert.equal(summary.latestOutcomes[0]?.providerOutcome, 'provider_reports_resolved');
    assert.equal(summary.latestOutcomes[0]?.outcomeDetail, 'Provider reported resolution.');
  });

  test('material edits append an invalidation instead of rewriting reviewed history', () => {
    let actions = appendCaseAction([], { recipient: 'Initial review desk' }, NOW);
    const id = requiredValue(actions[0]).id;
    actions = appendCaseActionTransition(actions, id, { nextState: 'ready_for_review' }, LATER);
    actions = appendCaseActionTransition(actions, id, { nextState: 'reviewed' }, NEXT);
    const beforeIds = requiredValue(actions[0]).history.map((event) => event.id);
    actions = updateCaseAction(actions, { id, recipient: 'Changed review desk' }, LATEST);
    const changed = requiredValue(actions[0]);
    assert.equal(changed.state, 'drafting');
    assert.deepEqual(changed.history.slice(0, beforeIds.length).map((event) => event.id), beforeIds);
    assert.equal(changed.history.at(-1)?.provenance, 'material_action_change');
    assert.match(changed.history.at(-1)?.limitations.join(' ') ?? '', /prior readiness.*no longer applies/iu);
  });

  test('editing a route deadline invalidates review but operational follow-up does not', () => {
    let actions = appendCaseAction([], { recipient: 'Published review desk', routeObservedAt: NOW, routeReviewAfter: LATEST }, NOW);
    const id = requiredValue(actions[0]).id;
    actions = appendCaseActionTransition(actions, id, { nextState: 'ready_for_review' }, LATER);
    actions = appendCaseActionTransition(actions, id, { nextState: 'reviewed' }, NEXT);
    const operational = updateCaseAction(actions, { id, followUpAt: LATEST }, LATEST);
    assert.equal(operational[0]?.state, 'reviewed');
    const changed = updateCaseAction(operational, { id, routeReviewAfter: NEXT }, LATEST);
    assert.equal(changed[0]?.routeReviewAfter, NEXT);
    assert.equal(changed[0]?.state, 'drafting');
    assert.equal(changed[0]?.history.at(-1)?.provenance, 'material_action_change');
    assert.deepEqual(changed[0]?.history.slice(0, -1), actions[0]?.history);
    const submitted = appendCaseActionTransition(actions, id, { nextState: 'authorised' }, LATEST);
    const sent = appendCaseActionTransition(submitted, id, { nextState: 'submitted' }, '2026-07-31T01:01:00.000Z');
    assert.throws(() => updateCaseAction(sent, { id, routeReviewAfter: NEXT }, '2026-07-31T01:02:00.000Z'), /cannot be rewritten/u);
  });

  test('migrates a v12 action as one deterministic legacy snapshot without inventing a sequence', () => {
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/case-v12-response-lifecycle.json', import.meta.url), 'utf8'));
    const raw = fixture.cases[0].actions;
    raw[0].providerOutcome = 'accepted_for_review';
    const first = normalizeCaseActions(raw, fixture.cases[0].updatedAt, { sourceVersion: 12, legacyTimestamps: true });
    const second = normalizeCaseActions(first, fixture.cases[0].updatedAt, { sourceVersion: 13 });
    const migrated = requiredValue(first[0]);
    assert.equal(migrated.history.length, 1);
    assert.equal(migrated.history[0]?.previousState, null);
    assert.equal(migrated.history[0]?.nextState, 'acknowledged');
    assert.equal(migrated.history[0]?.occurredAt, '2026-08-01T12:00:00.000Z');
    assert.equal(migrated.history[0]?.provenance, 'case_v12_legacy_snapshot');
    assert.equal(migrated.reference, 'LEGACY-RESPONSE-42');
    assert.equal(migrated.providerOutcome, null);
    assert.equal(migrated.outcome, 'A provider acknowledgement was recorded.');
    assert.equal(migrated.createdAt, '2026-07-28T12:00:00.000Z');
    assert.deepEqual(migrated.contactLimitations, ['Route freshness was not retained.']);
    assert.match(migrated.history[0]?.limitations.join(' ') ?? '', /pre-v13 transition history is unavailable/iu);
    assert.deepEqual(second, first);
  });

  test('retains current route-review deadlines and narrowly migrates exact legacy platform routes', () => {
    const current = requiredValue(normalizeCaseActions([{
      recipient: 'Application platform reporting form',
      type: 'platform_report',
      contactSource: 'Official provider guidance',
      routeObservedAt: NOW,
      routeReviewAfter: LATER,
      createdAt: NOW,
    }], NOW, { sourceVersion: 15 })[0]);
    assert.equal(current.type, 'platform_report');
    assert.equal(current.routeObservedAt, NOW);
    assert.equal(current.routeReviewAfter, LATER);

    const legacy = requiredValue(normalizeCaseActions([{
      recipient: 'Application platform reporting form',
      type: 'security_contact_report',
      contactSource: 'Official Application platform, reviewed 2026-07-28',
      routeObservedAt: LATER,
      routeReviewAfter: NEXT,
      createdAt: NOW,
    }], NOW, { sourceVersion: 14 })[0]);
    assert.equal(legacy.type, 'platform_report');
    assert.equal(legacy.routeObservedAt, '2026-07-28T00:00:00.000Z');
    assert.equal(legacy.routeReviewAfter, null);

    const unrelated = requiredValue(normalizeCaseActions([{
      recipient: 'Security contact',
      type: 'security_contact_report',
      contactSource: 'Official security contact',
      createdAt: NOW,
    }], NOW, { sourceVersion: 14 })[0]);
    assert.equal(unrelated.type, 'security_contact_report');
  });

  test('merges action histories by stable event identity and reports bounded omissions', () => {
    let actions = appendCaseAction([], { recipient: 'Concurrent review desk' }, NOW);
    const id = requiredValue(actions[0]).id;
    const local = appendCaseActionTransition(actions, id, { nextState: 'ready_for_review' }, LATER);
    const duplicate = mergeCaseActions(local, structuredClone(local), NEXT);
    assert.deepEqual(duplicate, local);
    assert.equal(requiredValue(duplicate[0]).history.length, 2);

    const concurrent = appendCaseActionTransition(actions, id, {
      nextState: 'ready_for_review', occurredAt: LATER, provenance: 'concurrent_analyst_review',
    }, LATER);
    const merged = mergeCaseActions(local, concurrent, NEXT);
    const mergedAction = requiredValue(merged[0]);
    assert.equal(mergedAction.history.length, 3);
    assert.equal(new Set(mergedAction.history.map((event) => event.id)).size, 3);
    assert.equal(mergedAction.history.filter((event) => event.nextState === 'ready_for_review' && event.applied).length, 1);
    assert.equal(mergedAction.history.filter((event) => event.nextState === 'ready_for_review' && !event.applied).length, 1);
    assert.match(mergedAction.historyLimitations.join(' '), /retained concurrent transition.*not applied/iu);
    assert.deepEqual(mergeCaseActions(merged, concurrent, LATEST), merged);

    const seed = requiredValue(duplicate[0]);
    const oversized = normalizeCaseActions([{
      ...seed,
      history: Array.from({ length: MAX_CASE_ACTION_EVENTS_PER_ACTION + 7 }, (_, index) => ({
        ...seed.history[0],
        id: `event-${String(index).padStart(3, '0')}`,
        previousState: index === 0 ? null : 'submitted',
        nextState: index === 0 ? 'drafting' : 'submitted',
        sourceClass: index === 0 ? 'analyst' : 'provider',
        occurredAt: new Date(Date.parse(NOW) + index * 1_000).toISOString(),
      })),
    }], LATEST, { sourceVersion: 13 });
    assert.equal(requiredValue(oversized[0]).history.length <= MAX_CASE_ACTION_EVENTS_PER_ACTION, true);
    assert.equal(requiredValue(oversized[0]).historyOmitted > 0, true);
    assert.match(requiredValue(oversized[0]).historyLimitations.join(' '), /omitted/iu);
  });

  test('backwards delivery and provider transitions cannot be saved as unapplied history', () => {
    let actions = appendCaseAction([], { recipient: 'Review owner' }, NOW);
    const id = requiredValue(actions[0]).id;
    for (const nextState of ['ready_for_review', 'reviewed', 'authorised']) {
      actions = appendCaseActionTransition(actions, id, { nextState }, LATER);
    }
    const original = structuredClone(actions);
    const delivery = { nextState: 'submitted', reference: 'DELIVERY-1', occurredAt: NOW };
    assert.throws(() => appendCaseActionTransition(actions, id, delivery, NEXT), /cannot precede/u);
    assert.throws(() => updateCaseAction(actions, { id, transition: delivery }, NEXT), /cannot precede/u);
    assert.throws(() => updateCaseAction(actions, { id, recipient: 'New owner' }, NOW), /cannot precede/u);
    assert.throws(() => updateCaseAction(actions, { id, transition: { ...delivery, occurredAt: 'invalid' } }, NEXT), /valid UTC/u);
    assert.deepEqual(actions, original);
    const stored = updateCaseAction(actions, { id, transition: { ...delivery, occurredAt: NEXT } }, LATEST);
    const response = { nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'accepted_for_review',
      reference: 'RECEIPT-1', occurredAt: LATER };
    const record = { ...caseModel.createCase({ domain: 'review.example' }, NOW), actions: stored };
    assert.throws(() => caseModel.updateCase([record], record.id, { actionUpdate: { id, transition: response } }, LATEST), /cannot precede/u);
    assert.equal(record.actions[0]?.state, 'submitted');
    assert.equal(record.actions[0]?.reference, 'DELIVERY-1');
    assert.equal(record.actions[0]?.history.length, 5);
    // Metadata time is not delivery time; equal source clocks remain admissible.
    const accepted = updateCaseAction(stored, { id, transition: { ...response, occurredAt: NEXT } }, LATEST);
    assert.equal(accepted[0]?.state, 'acknowledged');
    assert.equal(accepted[0]?.reference, 'RECEIPT-1');
  });

  test('equal-clock transitions follow their state prerequisites without rewriting source time', () => {
    const seed = requiredValue(appendCaseAction([], { recipient: 'Same-clock review owner' }, NOW)[0]);
    const root = requiredValue(seed.history[0]);
    const states = [null, 'drafting', 'ready_for_review', 'reviewed', 'authorised'] as const;
    const history = states.slice(1).map((nextState, index) => ({
      ...root, id: `event-${9 - index}`, previousState: states[index]!, nextState,
    }));
    const historyLimitations = [
      '2 retained concurrent transitions are not applied to the current-state projection.',
      'The original provider receipt could not be independently verified.',
    ];
    const forward = requiredValue(normalizeCaseActions([{ ...seed, history, historyLimitations }], NOW, { sourceVersion: 15 })[0]);
    const reversed = requiredValue(normalizeCaseActions([{ ...seed, history: [...history].reverse(), historyLimitations }], NOW, { sourceVersion: 15 })[0]);
    assert.deepEqual(forward, reversed);
    assert.equal(forward.state, 'authorised');
    assert.deepEqual(forward.history.map((event) => [event.id, event.applied, event.occurredAt]), [
      ['event-9', true, NOW], ['event-8', true, NOW], ['event-7', true, NOW], ['event-6', true, NOW],
    ]);
    assert.deepEqual(forward.historyLimitations, ['The original provider receipt could not be independently verified.']);
    const sent = requiredValue(appendCaseActionTransition([forward], forward.id, {
      nextState: 'submitted', occurredAt: NOW, reference: 'LOCAL-RECEIPT',
    }, NOW)[0]);
    assert.equal(sent.state, 'submitted');
    assert.equal(sent.reference, 'LOCAL-RECEIPT');
    assert.ok(sent.history.every((event) => event.applied && event.occurredAt === NOW));
    assert.deepEqual(normalizeCaseActions([sent], LATEST, { sourceVersion: 15 }), [sent]);
  });

  test('state prerequisites do not reorder an event across a different source time', () => {
    const seed = requiredValue(appendCaseAction([], { recipient: 'Source-clock review owner' }, NOW)[0]);
    const root = requiredValue(seed.history[0]);
    const result = requiredValue(normalizeCaseActions([{ ...seed, history: [
      root,
      { ...root, id: 'later-ready', previousState: 'drafting', nextState: 'ready_for_review', occurredAt: NEXT },
      { ...root, id: 'earlier-review', previousState: 'ready_for_review', nextState: 'reviewed', occurredAt: LATER },
    ] }], LATEST, { sourceVersion: 15 })[0]);
    assert.equal(result.state, 'ready_for_review');
    assert.equal(result.history.find((event) => event.id === 'earlier-review')?.applied, false);
    assert.equal(result.history.find((event) => event.id === 'earlier-review')?.occurredAt, LATER);
  });

  test('normalises malformed and conflicting lifecycle histories idempotently with explicit omissions', () => {
    const seed = requiredValue(appendCaseAction([], { recipient: 'Bounded lifecycle desk' }, NOW)[0]);
    const initial = requiredValue(seed.history[0]);
    const actions = normalizeCaseActions([{
      ...seed,
      history: [
        initial,
        { ...initial, provenance: 'conflicting_same_identity' },
        {
          ...initial, id: 'non-analyst-review-event', previousState: 'drafting', nextState: 'ready_for_review',
          occurredAt: LATER, sourceClass: 'import', provenance: 'imported_readiness_claim',
        },
        { id: 'malformed-event' },
      ],
    }], LATEST, { sourceVersion: 13 });
    const action = requiredValue(actions[0]);
    assert.equal(action.historyOmitted, 3);
    assert.match(action.historyLimitations.join(' '), /3 earlier action transition events omitted/iu);
    assert.match(action.historyLimitations.join(' '), /malformed or illegal/iu);
    assert.match(action.historyLimitations.join(' '), /conflicting duplicate event identity/iu);
    assert.deepEqual(normalizeCaseActions(actions, LATEST, { sourceVersion: 13 }), actions);

    const review = {
      id: 'effect-review-shared', state: 'changed', observedAt: NEXT, sourceClass: 'analyst',
      source: 'Independent fixture review', completeness: 'partial', limitations: [],
      evidencePinId: null, sightingId: null, followUpAt: null, createdAt: NEXT,
    };
    const effects = normalizeCaseObservedEffectHistory({
      reviews: [review, { ...review, state: 'still_observed' }, { id: 'malformed-review' }],
    }, LATEST);
    assert.equal(effects.reviews.length, 1);
    assert.equal(effects.omitted, 2);
    assert.match(effects.limitations.join(' '), /malformed or unlinked observed-effect review/iu);
    assert.match(effects.limitations.join(' '), /conflicting observed-effect review identity/iu);
    assert.deepEqual(normalizeCaseObservedEffectHistory(effects, LATEST), effects);

    const closure = {
      id: 'closure-shared', reason: 'risk_accepted', summary: 'Fixture risk acceptance.',
      observedEffectReviewId: null, actionId: null, limitations: [], createdAt: LATEST,
    };
    const closures = normalizeCaseClosureHistory({
      records: [closure, { ...closure, summary: 'Conflicting fixture risk acceptance.' }, { id: 'malformed-closure' }],
    }, LATEST);
    assert.equal(closures.records.length, 1);
    assert.equal(closures.omitted, 2);
    assert.match(closures.limitations.join(' '), /malformed, unsupported, or unlinked closure record/iu);
    assert.match(closures.limitations.join(' '), /conflicting closure record identity/iu);
    assert.deepEqual(normalizeCaseClosureHistory(closures, LATEST), closures);
  });

  test('enforces per-action and per-Case response-history byte bounds with stable omission reporting', () => {
    const repeatedDetail = 'Bounded provider detail. '.repeat(100);
    const rawActions = Array.from({ length: MAX_CASE_ACTIONS }, (_, actionIndex) => ({
      id: `bounded-action-${actionIndex}`,
      type: 'registrar_report',
      recipient: `Bounded response owner ${actionIndex}`,
      contactSource: 'fixture policy',
      contactLimitations: [],
      createdAt: new Date(Date.parse(NOW) + actionIndex * 1_000).toISOString(),
      metadataUpdatedAt: new Date(Date.parse(NOW) + actionIndex * 1_000).toISOString(),
      history: Array.from({ length: MAX_CASE_ACTION_EVENTS_PER_ACTION }, (_, eventIndex) => ({
        id: `bounded-event-${actionIndex}-${eventIndex}`,
        previousState: eventIndex === 0 ? null
          : eventIndex === 1 ? 'drafting'
            : eventIndex === 2 ? 'ready_for_review'
              : eventIndex === 3 ? 'reviewed'
                : eventIndex === 4 ? 'authorised' : 'submitted',
        nextState: eventIndex === 0 ? 'drafting'
          : eventIndex === 1 ? 'ready_for_review'
            : eventIndex === 2 ? 'reviewed'
              : eventIndex === 3 ? 'authorised' : 'submitted',
        occurredAt: new Date(Date.parse(NOW) + actionIndex * 1_000 + eventIndex).toISOString(),
        sourceClass: eventIndex <= 4 ? 'analyst' : 'provider',
        provenance: eventIndex <= 4 ? 'analyst_fixture_transition' : 'provider_fixture_update',
        reference: null,
        evidencePinId: null,
        limitations: [],
        providerOutcome: eventIndex <= 4 ? null : 'accepted_for_review',
        outcomeDetail: eventIndex <= 4 ? null : repeatedDetail,
        originActionId: null,
      })),
    }));
    const bounded = normalizeCaseActions(rawActions, LATEST, { sourceVersion: 13 });
    const encoded = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    assert.equal(bounded.every((action) => encoded(action.history) <= MAX_CASE_ACTION_BYTES), true);
    assert.equal(encoded(bounded) <= MAX_CASE_ACTION_HISTORY_BYTES_PER_CASE, true);
    assert.equal(bounded.reduce((total, action) => total + action.historyOmitted, 0) > 0, true);
    assert.match(bounded.flatMap((action) => action.historyLimitations).join(' '), /transition events? omitted/iu);
    assert.deepEqual(normalizeCaseActions(bounded, LATEST, { sourceVersion: 13 }), bounded);
  });

  test('retains the latest typed provider outcome across later detail-only events', () => {
    let actions = appendCaseAction([], { recipient: 'Provider outcome desk' }, NOW);
    const actionId = requiredValue(actions[0]).id;
    for (const [index, nextState] of (['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const).entries()) {
      actions = appendCaseActionTransition(actions, actionId, { nextState, sourceClass: 'analyst' },
        new Date(Date.parse(NOW) + (index + 1) * 60_000).toISOString());
    }
    actions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'provider_reports_resolved',
      outcomeDetail: 'The provider reported resolution.', provenance: 'provider_reported_resolution',
    }, LATER);
    actions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider',
      outcomeDetail: 'A later response supplied procedural detail only.', provenance: 'provider_detail_only',
    }, NEXT);
    const action = requiredValue(actions[0]);
    assert.equal(action.providerOutcome, 'provider_reports_resolved');
    assert.equal(action.outcome, 'The provider reported resolution.');
    const closures = appendCaseClosure(normalizeCaseClosureHistory(undefined, NOW), {
      reason: 'provider_reported_resolution_not_independently_checked',
      summary: 'Closed on the typed provider report without an independent check.', actionId,
    }, LATEST, normalizeCaseObservedEffectHistory(undefined, NOW), actions);
    assert.equal(closures.records[0]?.actionId, actionId);

    actions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'more_information_requested',
      provenance: 'later_provider_update',
    }, new Date(Date.parse(LATEST) + 60_000).toISOString());
    const retained = normalizeCaseClosureHistory(
      closures,
      LATEST,
      new Set<string>(),
      new Set([actionId]),
      {},
      buildCaseClosureLinkContext(normalizeCaseObservedEffectHistory(undefined, NOW), actions),
    );
    assert.equal(retained.records[0]?.id, closures.records[0]?.id);
  });

  test('rejects a closure that predates its linked review or provider-resolution event', () => {
    const reviewId = 'review-future';
    const actionId = 'action-future';
    const linkContext = {
      reviewEvidence: new Map([[reviewId, { state: 'changed' as const, observedAt: LATEST, createdAt: LATEST }]]),
      providerResolutionEvents: new Map([[actionId, [{ eventId: 'event-future', occurredAt: LATEST }]]]),
    };
    const closures = normalizeCaseClosureHistory({ records: [{
      id: 'closure-before-review', reason: 'infrastructure_changed', summary: 'Invalid temporal link.',
      observedEffectReviewId: reviewId, actionId: null, limitations: [], createdAt: NEXT,
    }, {
      id: 'closure-before-provider', reason: 'provider_reported_resolution_not_independently_checked',
      summary: 'Invalid temporal provider link.', observedEffectReviewId: null, actionId,
      limitations: [], createdAt: NEXT,
    }] }, LATEST, new Set([reviewId]), new Set([actionId]), {}, linkContext);
    assert.equal(closures.records.length, 0);
    assert.equal(closures.omitted, 2);
  });

  test('omits imported closure reasons whose typed evidence links do not support them', () => {
    const reviewEvidence = new Map([['review-changed', {
      state: 'changed' as const,
      observedAt: NEXT,
      createdAt: NEXT,
    }]]);
    const providerResolutionEvents = new Map([['action-accepted', []]]);
    const linkContext = { reviewEvidence, providerResolutionEvents };
    const closures = normalizeCaseClosureHistory({
      records: [{
        id: 'closure-wrong-review', reason: 'independently_not_reproduced',
        summary: 'The linked review has a different state.', observedEffectReviewId: 'review-changed',
        actionId: null, limitations: [], createdAt: NEXT,
      }, {
        id: 'closure-wrong-outcome', reason: 'provider_reported_resolution_not_independently_checked',
        summary: 'The linked action has a different provider outcome.', observedEffectReviewId: null,
        actionId: 'action-accepted', limitations: [], createdAt: LATEST,
      }],
    }, LATEST, new Set(reviewEvidence.keys()), new Set(providerResolutionEvents.keys()), {}, linkContext);
    assert.equal(closures.records.length, 0);
    assert.equal(closures.omitted, 2);
    assert.match(closures.limitations.join(' '), /unlinked closure records omitted/iu);
    assert.deepEqual(
      normalizeCaseClosureHistory(closures, LATEST, new Set(reviewEvidence.keys()), new Set(providerResolutionEvents.keys()), {}, linkContext),
      closures,
    );

    const normalized = caseModel.normalizeCase({
      domain: 'invalid-closure.example', status: 'resolved', observedEffects: {
        reviews: [{
          id: 'review-changed', state: 'changed', observedAt: NEXT, sourceClass: 'analyst',
          source: 'Independent fixture review', completeness: 'partial', limitations: [],
          evidencePinId: null, sightingId: null, followUpAt: null, createdAt: NEXT,
        }],
      },
      closures: { records: [{
        id: 'closure-wrong-review', reason: 'independently_not_reproduced',
        summary: 'The linked review has a different state.', observedEffectReviewId: 'review-changed',
        actionId: null, limitations: [], createdAt: LATEST,
      }] },
      createdAt: NOW, updatedAt: LATEST,
    }, undefined, LATEST, 13);
    assert.equal(normalized?.status, 'reviewing');
    assert.equal(normalized?.closures.records.length, 0);
    assert.equal(normalized?.closures.omitted, 1);
  });

  test('keeps provider workflow separate from independent observed effect and deliberate closure', () => {
    let actions = appendCaseAction([], { recipient: 'Provider response desk' }, NOW);
    const actionId = requiredValue(actions[0]).id;
    for (const [index, nextState] of (['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const).entries()) {
      actions = appendCaseActionTransition(actions, actionId, { nextState, sourceClass: 'analyst' },
        new Date(Date.parse(NOW) + (index + 1) * 60_000).toISOString());
    }
    actions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'provider_reports_resolved',
      provenance: 'provider_reported_outcome',
    }, LATER);
    const emptyEffects = normalizeCaseObservedEffectHistory(undefined, NOW);
    const emptyClosures = normalizeCaseClosureHistory(undefined, NOW);
    const providerOnly = buildCaseResponseLifecycleSummary({ actions, observedEffects: emptyEffects, closures: emptyClosures });
    assert.equal(providerOnly.providerOutcomeState, 'available');
    assert.equal(providerOnly.latestProviderOutcome?.occurredAt, LATER);
    assert.equal(providerOnly.observedChangeState, 'missing');
    assert.equal(providerOnly.latestObservedEffect, null);
    assert.equal(providerOnly.latestObservedChangeAt, null);

    const effects = appendCaseObservedEffectReview(emptyEffects, {
      state: 'changed', observedAt: NEXT, sourceClass: 'analyst', source: 'Independent fixture review',
      completeness: 'partial', limitations: ['Only the retained path was reviewed.'], followUpAt: LATEST,
    }, NEXT);
    const reviewId = requiredValue(effects.reviews[0]).id;
    assert.throws(() => appendCaseClosure(emptyClosures, {
      reason: 'independently_not_reproduced', summary: 'Would require a not-reproduced review.', observedEffectReviewId: reviewId,
    }, LATEST, effects, actions), /requires a linked independent not-reproduced review/iu);
    const closures = appendCaseClosure(emptyClosures, {
      reason: 'infrastructure_changed', summary: 'Independent review recorded changed infrastructure.',
      observedEffectReviewId: reviewId, limitations: ['This does not establish safety.'],
    }, LATEST, effects, actions);
    const lifecycle = buildCaseResponseLifecycleSummary({ actions, observedEffects: effects, closures });
    assert.equal(lifecycle.providerOutcomeState, 'available');
    assert.equal(lifecycle.latestProviderOutcome?.occurredAt, LATER);
    assert.equal(lifecycle.observedChangeState, 'available');
    assert.equal(lifecycle.latestObservedChangeAt, NEXT);
    assert.equal(lifecycle.latestClosure?.createdAt, LATEST);
    assert.notEqual(lifecycle.latestProviderOutcome?.occurredAt, lifecycle.latestObservedChangeAt);

    let ambiguousActions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'more_information_requested',
      provenance: 'first_same_time_provider_event',
    }, LATEST);
    ambiguousActions = appendCaseActionTransition(ambiguousActions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider', providerOutcome: 'referred_elsewhere',
      provenance: 'second_same_time_provider_event',
    }, LATEST);
    const ambiguousEffects = appendCaseObservedEffectReview(effects, {
      state: 'changed', observedAt: NEXT, sourceClass: 'analyst', source: 'Second independent fixture review',
      completeness: 'partial', limitations: ['The same observation time prevents an ordered change measure.'],
    }, LATEST);
    const ambiguous = buildCaseResponseLifecycleSummary({ actions: ambiguousActions, observedEffects: ambiguousEffects });
    assert.equal(ambiguous.providerOutcomeState, 'ambiguous');
    assert.equal(ambiguous.latestProviderOutcome, null);
    assert.equal(ambiguous.observedChangeState, 'ambiguous');
    assert.equal(ambiguous.latestObservedChangeAt, null);
  });

  test('does not select an independent effect by identifier when latest reviews disagree', () => {
    const effects = normalizeCaseObservedEffectHistory({ reviews: [
      { id: 'first', state: 'still_observed', observedAt: NEXT, sourceClass: 'analyst', source: 'First independent check', completeness: 'complete', createdAt: NEXT },
      { id: 'second', state: 'not_reproduced', observedAt: NEXT, sourceClass: 'analyst', source: 'Second independent check', completeness: 'complete', createdAt: NEXT },
    ] }, NEXT);
    assert.equal(effects.reviews.length, 2);
    for (const reviews of [effects.reviews, [...effects.reviews].reverse(), effects.reviews.map((review, index) => ({ ...review, id: index ? 'a' : 'z' }))]) {
      const summary = buildCaseResponseLifecycleSummary({ observedEffects: { ...effects, reviews } });
      assert.equal(summary.latestObservedEffect, null);
    }
    const later = { ...effects.reviews[0]!, id: 'later', observedAt: LATEST };
    assert.equal(buildCaseResponseLifecycleSummary({ observedEffects: { ...effects, reviews: [...effects.reviews, later] } }).latestObservedEffect?.reviewId, 'later');
    assert.equal(effects.reviews.length, 2);
  });

  test('keeps analyst assertions distinct from evidence and derives an explicit trail', () => {
    const pins = appendCaseEvidencePin([], { label: 'Registration', value: 'Observed as registered' }, NOW);
    const pin = requiredValue(pins[0]);
    const assertions = appendCaseAssertion([], {
      kind: 'hypothesis',
      statement: 'The domain may be related to the reviewed campaign.',
      rationale: 'Infrastructure overlap needs independent verification.',
      evidencePinIds: [pin.id, 'missing-pin'],
    }, NOW, new Set([pin.id]));
    const assertion = requiredValue(assertions[0]);
    assert.equal(assertion.kind, 'hypothesis');
    assert.deepEqual(assertion.evidencePinIds, [pin.id]);
    assert.deepEqual(assertion.evidenceRelations, [{ evidencePinId: pin.id, stance: 'supports' }]);
    const resolved = updateCaseAssertion(assertions, { id: assertion.id, state: 'resolved' }, LATER, new Set([pin.id]));
    assert.equal(requiredValue(resolved[0]).state, 'resolved');

    const manualTrail = appendCaseManualTrailEvent([], {
      kind: 'pivot',
      summary: 'Reviewed the certificate relationship.',
      target: 'certificate fingerprint',
    }, LATER);
    const trail = buildCaseInvestigationTrail({ assertions: resolved, manualTrail });
    assert.equal(trail.length, 2);
    assert.equal(trail[0]?.kind, 'assertion');
    assert.equal(trail[1]?.kind, 'manual');
  });

  test('retains explicit supporting, contradicting, and unresolved hypothesis evidence', () => {
    const pins = [
      requiredValue(appendCaseEvidencePin([], { label: 'Registration', value: 'Observed' }, NOW)[0]),
      requiredValue(appendCaseEvidencePin([], { label: 'Hosting', value: 'Different network' }, NOW)[0]),
      requiredValue(appendCaseEvidencePin([], { label: 'Certificate', value: 'Incomplete' }, NOW)[0]),
    ];
    const validIds = new Set(pins.map((pin) => pin.id));
    const assertions = appendCaseAssertion([], {
      kind: 'hypothesis',
      statement: 'The observations may describe related infrastructure.',
      evidenceRelations: [
        { evidencePinId: pins[0]?.id, stance: 'supports' },
        { evidencePinId: pins[1]?.id, stance: 'contradicts' },
        { evidencePinId: pins[2]?.id, stance: 'unresolved' },
        { evidencePinId: 'missing-pin', stance: 'supports' },
      ],
    }, NOW, validIds);

    const assertion = requiredValue(assertions[0]);
    assert.deepEqual(assertion.evidenceRelations?.map((item) => item.stance), ['supports', 'contradicts', 'unresolved']);
    assert.deepEqual(assertion.evidencePinIds, pins.map((pin) => pin.id));
  });

  test('keeps deployment, provider, and analyst sighting states source-qualified', () => {
    const pin = requiredValue(appendCaseEvidencePin([], {
      label: 'Observed certificate',
      value: 'Leaf certificate fingerprint was retained.',
    }, NOW)[0]);
    const deployment = requiredValue(appendCaseSighting([], {
      state: 'observed_by_deployment',
      category: 'certificate',
      source: 'WHOISleuth deep lookup',
      observedAt: NOW,
      completeness: 'partial',
      evidencePinId: pin.id,
      limitations: ['One point-in-time handshake.'],
    }, NOW, new Set([pin.id]))[0]);
    const reviewed = requiredValue(appendCaseSighting([deployment], {
      state: 'not_reproduced',
      category: 'certificate',
      source: 'Manual analyst review',
      observedAt: LATER,
      completeness: 'inconclusive',
      evidencePinId: 'missing-pin',
    }, LATER, new Set([pin.id]))[1]);
    assert.equal(deployment.sourceClass, 'deployment');
    assert.equal(reviewed.sourceClass, 'analyst');
    assert.equal(reviewed.evidencePinId, null);
    assert.deepEqual(deployment.limitations, ['One point-in-time handshake.']);
    assert.equal(normalizeCaseSightings([{ state: 'missing', source: 'invalid' }], NOW).length, 0);
    const trail = buildCaseInvestigationTrail({ sightings: [deployment, reviewed] });
    assert.deepEqual(trail.map((item) => item.kind), ['sighting', 'sighting']);
  });

  test('collections reject malformed entries and enforce record caps', () => {
    const pins = Array.from({ length: MAX_CASE_EVIDENCE_PINS + 5 }, (_, index) => ({
      label: `Pin ${index}`,
      value: `Value ${index}`,
      createdAt: new Date(Date.parse(NOW) + index * 1000).toISOString(),
    }));
    const decisions = Array.from({ length: MAX_CASE_DECISIONS + 5 }, (_, index) => ({
      summary: `Decision ${index}`,
      rationale: `Rationale ${index}`,
      createdAt: new Date(Date.parse(NOW) + index * 1000).toISOString(),
    }));
    const actions = Array.from({ length: MAX_CASE_ACTIONS + 5 }, (_, index) => ({
      recipient: `owner-${index}`,
      createdAt: new Date(Date.parse(NOW) + index * 1000).toISOString(),
    }));
    assert.equal(normalizeCaseEvidencePins([...pins, null, {}], NOW).length, MAX_CASE_EVIDENCE_PINS);
    assert.equal(normalizeCaseDecisions([...decisions, null, {}], NOW).length, MAX_CASE_DECISIONS);
    const boundedActions = normalizeCaseActions([...actions, null, {}], NOW);
    assert.equal(boundedActions.length, MAX_CASE_ACTIONS);
    assert.match(boundedActions[0]?.historyLimitations.join(' ') ?? '', /5 earlier response actions? omitted/iu);
    assert.throws(
      () => appendCaseAction(boundedActions, { recipient: 'one-more-owner' }, LATER),
      /at most 50 response actions.*No additional action was retained/iu,
    );
  });

  test('live authored-record admission never evicts retained Case history', () => {
    let pins = [] as ReturnType<typeof appendCaseEvidencePin>;
    for (let index = 0; index < MAX_CASE_EVIDENCE_PINS; index += 1) {
      pins = appendCaseEvidencePin(pins, {
        label: `Evidence ${index}`,
        value: `Observed value ${index}`,
      }, new Date(Date.parse(NOW) + index * 1_000).toISOString());
    }
    const firstPinId = requiredValue(pins[0]).id;
    const referencedDecision = requiredValue(appendCaseDecision([], {
      summary: 'Retain the original evidence reference',
      rationale: 'The oldest retained pin remains material to this decision.',
      evidencePinIds: [firstPinId],
    }, LATER, new Set(pins.map((pin) => pin.id)))[0]);
    const retainedPins = structuredClone(pins);
    assert.throws(
      () => appendCaseEvidencePin(pins, { label: 'One more pin', value: 'Must be rejected' }, LATER),
      /at most 40 evidence pins.*No existing evidence was removed/iu,
    );
    assert.deepEqual(pins, retainedPins);
    assert.deepEqual(referencedDecision.evidencePinIds, [firstPinId]);

    let decisions = [referencedDecision];
    for (let index = decisions.length; index < MAX_CASE_DECISIONS; index += 1) {
      decisions = appendCaseDecision(decisions, {
        summary: `Decision ${index}`,
        rationale: `Retained rationale ${index}`,
      }, new Date(Date.parse(LATER) + index * 1_000).toISOString());
    }
    const retainedDecisions = structuredClone(decisions);
    assert.throws(
      () => appendCaseDecision(decisions, { summary: 'One more', rationale: 'Must be rejected' }, NEXT),
      /at most 30 decisions.*No existing decision was removed/iu,
    );
    assert.deepEqual(decisions, retainedDecisions);

    let assertions = [] as ReturnType<typeof appendCaseAssertion>;
    for (let index = 0; index < MAX_CASE_ASSERTIONS; index += 1) {
      assertions = appendCaseAssertion(assertions, { statement: `Assertion ${index}` }, LATER);
    }
    const retainedAssertions = structuredClone(assertions);
    assert.throws(
      () => appendCaseAssertion(assertions, { statement: 'One more assertion' }, NEXT),
      /at most 50 assertions.*No existing assertion was removed/iu,
    );
    assert.deepEqual(assertions, retainedAssertions);

    let trail = [] as ReturnType<typeof appendCaseManualTrailEvent>;
    for (let index = 0; index < MAX_CASE_MANUAL_TRAIL_EVENTS; index += 1) {
      trail = appendCaseManualTrailEvent(trail, { summary: `Trail entry ${index}` }, LATER);
    }
    const retainedTrail = structuredClone(trail);
    assert.throws(
      () => appendCaseManualTrailEvent(trail, { summary: 'One more trail entry' }, NEXT),
      /at most 80 investigation-trail entries.*No existing entry was removed/iu,
    );
    assert.deepEqual(trail, retainedTrail);

    let sightings = [] as ReturnType<typeof appendCaseSighting>;
    for (let index = 0; index < MAX_CASE_SIGHTINGS; index += 1) {
      sightings = appendCaseSighting(sightings, {
        state: 'analyst_confirmed',
        source: `Analyst source ${index}`,
      }, LATER);
    }
    const retainedSightings = structuredClone(sightings);
    assert.throws(
      () => appendCaseSighting(sightings, { state: 'analyst_confirmed', source: 'One more source' }, NEXT),
      /at most 80 sightings.*No existing sighting was removed/iu,
    );
    assert.deepEqual(sightings, retainedSightings);
  });

  test('removes every control character from normalized analyst records', () => {
    const control = /[\u0000-\u001f\u007f]/u;
    const pin = requiredValue(appendCaseEvidencePin([], {
      label: 'Observed\rform\n\u0007',
      value: 'Credential\trequest\u007fdetected',
      source: 'deep\rlookup\n',
      limitations: ['Rendered\rcontent\nwas\u0007not evaluated.'],
    }, NOW)[0]);
    const decision = requiredValue(appendCaseDecision([], {
      summary: 'Escalate\rfor\nreview',
      rationale: 'Selected\tevidence\u007frequires review.',
    }, NOW)[0]);
    let actions = appendCaseAction([], {
      recipient: 'abuse@example.test\r\n\u0007',
      contactSource: 'registrar\tRDAP\u007f',
      contactLimitations: ['Monitoring\rstatus\nis\u0007unknown.'],
    }, NOW);
    const actionId = requiredValue(actions[0]).id;
    actions = appendCaseActionTransition(actions, actionId, { nextState: 'ready_for_review' }, '2026-07-28T01:01:00.000Z');
    actions = appendCaseActionTransition(actions, actionId, { nextState: 'reviewed' }, '2026-07-28T01:02:00.000Z');
    actions = appendCaseActionTransition(actions, actionId, { nextState: 'authorised' }, '2026-07-28T01:03:00.000Z');
    actions = appendCaseActionTransition(actions, actionId, { nextState: 'submitted' }, '2026-07-28T01:04:00.000Z');
    actions = appendCaseActionTransition(actions, actionId, {
      nextState: 'acknowledged', sourceClass: 'provider',
      reference: 'CASE\r123\n\u0007',
      outcomeDetail: 'Pending\tprovider\u007freview.',
      providerOutcome: 'accepted_for_review',
    }, LATER);
    const action = requiredValue(actions[0]);

    for (const value of [
      pin.label,
      pin.value,
      pin.source,
      ...pin.limitations,
      decision.summary,
      decision.rationale,
      action.recipient,
      action.contactSource,
      ...action.contactLimitations,
      action.reference ?? '',
      action.outcome ?? '',
    ]) {
      assert.doesNotMatch(value, control);
    }
  });
});

describe('merging two copies of one response action', () => {
  type Copy = caseModel.CaseRecord;
  const at = (minute: number) => new Date(Date.parse(NOW) + minute * 60_000).toISOString();
  const page = 'https://incident.example/offer';
  const base = caseModel.createCase({ domain: 'incident.example', incidentTarget: page }, at(0));
  const object = { kind: 'page', identifier: page, incidentTargetId: requiredValue(base.workflowMetadata?.incidentTargets[0]).id };
  const draft = caseModel.updateCase([base], base.id, { action: { type: 'network_hosting_report', recipient: 'Original desk', responseObjects: [object] } }, at(0)).record;
  const action = (copy: Copy) => requiredValue(copy.actions[0]);
  const edit = (copy: Copy, patch: Record<string, unknown>, minute: number) =>
    caseModel.updateCase([copy], copy.id, { actionUpdate: { id: action(copy).id, ...patch } }, at(minute)).record;
  /** Take the action to a state, one minute after another. */
  const progress = (copy: Copy, to: string, from: number) => {
    const states = ['ready_for_review', 'reviewed', 'authorised', 'submitted'], first = states.indexOf(action(copy).state) + 1;
    return states.slice(first, states.indexOf(to) + 1).reduce((next, nextState, index) => edit(next, { transition: { nextState, sourceClass: 'analyst' } }, from + index), copy);
  };
  /** What a reader has after the import was saved and opened again. */
  const merge = (local: Copy, imported: Copy) => {
    const { cases } = caseModel.mergeCases([local], JSON.parse(JSON.stringify(caseModel.buildCaseExport([imported], LATEST))));
    const reopened = requiredValue(caseModel.mergeCases([], JSON.parse(JSON.stringify(caseModel.buildCaseExport(cases, LATEST)))).cases[0]);
    assert.deepEqual(reopened.actions, requiredValue(cases[0]).actions);
    return action(reopened);
  };
  const bothOrders = (left: Copy, right: Copy) => [[left, right], [right, left]] as const;
  const material = ({ recipient, responseObjects }: ReturnType<typeof action>) => ({ recipient, responseObjects });

  test('never moves a review or a delivery to a recipient or scope that was not reviewed', () => {
    const edits: Record<string, unknown>[] = [{ recipient: 'Replacement desk' }, { responseObjects: [] }];
    for (const state of ['ready_for_review', 'reviewed', 'authorised', 'submitted']) {
      const reviewed = progress(draft, state, 1);
      for (const change of edits) {
        for (const [local, imported] of bothOrders(reviewed, edit(draft, change, 8))) {
          assert.throws(() => merge(local, imported), /not moved to the other version/u, `${state} ${Object.keys(change).join()}`);
        }
        // With equal times, the copy that was reviewed keeps its own material.
        for (const [local, imported] of bothOrders(reviewed, edit(draft, change, 0))) {
          const merged = merge(local, imported);
          assert.deepEqual([merged.state, material(merged)], [state, material(action(reviewed))]);
        }
      }
    }
    // One copy was sent while the other was changed, before or after that delivery.
    const authorised = progress(draft, 'authorised', 1);
    for (const minute of [4, 9]) {
      const sent = progress(authorised, 'submitted', minute), changed = edit(authorised, { recipient: 'Replacement desk' }, 6);
      assert.equal(action(changed).state, 'drafting');
      for (const [local, imported] of bothOrders(sent, changed)) assert.throws(() => merge(local, imported), /not moved to the other version/u);
    }
    // A copy cannot claim the same review for somebody else.
    const contradicted = structuredClone(authorised);
    Object.assign(action(contradicted), { recipient: 'Replacement desk', metadataUpdatedAt: at(8) });
    for (const [local, imported] of bothOrders(authorised, contradicted)) assert.throws(() => merge(local, imported), /not moved to the other version/u);
  });

  test('still accepts a later version of the same work, in both orders', () => {
    const authorised = progress(draft, 'authorised', 1), changed = edit(authorised, { recipient: 'Replacement desk', responseObjects: [] }, 5);
    const renewed = progress(changed, 'submitted', 6);
    for (const [older, newer, state] of [[draft, changed, 'drafting'], [authorised, changed, 'drafting'], [authorised, renewed, 'submitted'], [changed, renewed, 'submitted']] as const) {
      for (const [local, imported] of bothOrders(older, newer)) {
        const merged = merge(local, imported);
        assert.deepEqual([merged.state, merged.recipient, merged.responseObjects], [state, 'Replacement desk', []]);
        assert.deepEqual(merged.history, action(newer).history, 'each recorded event keeps its own objects');
      }
    }
    // An edit of the draft that was replaced before the review does not rename what was reviewed.
    const reviewedLater = progress(edit(draft, { recipient: 'Final desk' }, 2), 'authorised', 3);
    for (const [local, imported] of bothOrders(reviewedLater, edit(draft, { recipient: 'Replacement desk' }, 1))) {
      assert.deepEqual([merge(local, imported).state, merge(local, imported).recipient], ['authorised', 'Final desk']);
    }
  });

  test('combines a date with concurrent progress and keeps every receipt for the same material', () => {
    const authorised = progress(draft, 'authorised', 1), dated = edit(draft, { dueAt: LATER, followUpAt: NEXT }, 8);
    for (const [local, imported] of bothOrders(authorised, dated)) {
      const merged = merge(local, imported);
      assert.deepEqual([merged.state, merged.dueAt, merged.followUpAt, material(merged)], ['authorised', LATER, NEXT, material(action(draft))]);
    }
    const receipt = (reference: string, minute: number) => edit(authorised, { transition: { nextState: 'submitted', sourceClass: 'analyst', reference } }, minute);
    for (const [local, imported] of bothOrders(receipt('FIRST-1', 5), receipt('SECOND-1', 6))) {
      const merged = merge(local, imported);
      assert.deepEqual(merged.history.filter(event => event.nextState === 'submitted').map(event => [event.reference, event.applied]), [['FIRST-1', true], ['SECOND-1', false]]);
      assert.deepEqual(merged.recipient, 'Original desk');
    }
    assert.deepEqual(merge(authorised, authorised), action(authorised));
  });
});

describe('case store integration', () => {
  test('new response records survive normalization, export, and import', () => {
    const created = caseModel.createCase({
      domain: 'response.example',
      evidencePin: { label: 'Observed URL', value: 'https://response.example/path', observedAt: NOW },
      decision: { summary: 'Review', rationale: 'An analyst review is required.' },
      action: { recipient: 'security@example.test', type: 'security_contact_report' },
      assertion: { kind: 'unknown', statement: 'The operator remains unknown.' },
      trailEvent: { kind: 'review', summary: 'Reviewed the retained evidence.' },
      sighting: { state: 'reported_by_provider', category: 'website', source: 'Reviewed provider report', observedAt: NOW },
    }, NOW);
    const payload = caseModel.buildCaseExport([created], NOW);
    const imported = requiredValue(caseModel.mergeCases([], payload).cases[0]);
    assert.equal(imported.evidencePins.length, 1);
    assert.equal(imported.decisions.length, 1);
    assert.equal(imported.actions.length, 1);
    assert.equal(imported.assertions.length, 1);
    assert.equal(imported.manualTrail.length, 1);
    assert.equal(imported.sightings.length, 1);
    assert.equal(imported.sightings[0]?.sourceClass, 'provider');
    assert.equal(imported.actions[0]?.type, 'security_contact_report');
  });

  test('updates append response records without replacing collected evidence', () => {
    const created = caseModel.createCase({
      domain: 'response.example',
      evidence: { availability: 'registered', capturedAt: NOW },
    }, NOW);
    const result = caseModel.updateCase([created], created.id, {
      evidencePin: { label: 'Registration', value: 'Registered', observedAt: NOW },
      decision: { summary: 'Monitor', rationale: 'Retain for comparison.' },
      action: { recipient: 'internal queue', type: 'internal_review' },
      assertion: { kind: 'next_step', statement: 'Verify the contact destination.' },
      trailEvent: { kind: 'handoff', summary: 'Handed off for internal review.' },
      sighting: { state: 'analyst_confirmed', category: 'website', source: 'Manual analyst review', observedAt: LATER },
    }, LATER);
    assert.equal(result.record.evidenceHistory.length, 1);
    assert.equal(result.record.evidencePins.length, 1);
    assert.equal(result.record.decisions.length, 1);
    assert.equal(result.record.actions.length, 1);
    assert.equal(result.record.assertions.length, 1);
    assert.equal(result.record.manualTrail.length, 1);
    assert.equal(result.record.sightings.length, 1);
  });
});
