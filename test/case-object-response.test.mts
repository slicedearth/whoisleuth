import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { followUpCohort } from '../frontend/src/lib/analysis/follow-up-cohort.ts';
import { observedObjectAtHorizon } from '../packages/cases/case-response-outcomes.mts';
import { test } from 'node:test';
import { createCase, updateCase, buildCaseExport, projectCaseForAudience, normalizeCaseStore, serializeCaseStore, mergeCases } from '../packages/cases/case-model.mts';
import { mergeCaseActions } from '../packages/cases/case-response-actions.mts';
import { buildCaseIncidentCoverage } from '../packages/cases/case-workflow-metadata.mts';
import { caseResponseObjectChoices, selectedCaseResponseObject, readCaseResponseObject, readCaseResponseObjects } from '../packages/cases/case-response-object.mts';
import { caseRecheckComparisonBlockers, caseRecheckAnswerContext, assertCaseObjectObservationOutcome } from '../packages/cases/case-recheck-model.mts';
import { buildCaseReport } from '../packages/cases/case-report.mts';
import { buildCaseResponseReviewInputs, validateCaseResponseReviewInputs } from '../packages/cases/case-response-packet.mts';
import { normalizeSnapshot, compareCaseEvidence } from '../packages/cases/case-evidence-model.mts';
import { caseClosureProviderBlocker, caseClosureActionBlocker, caseClosureHistoryQualification, caseObjectReturnReview, caseRecheckEvidenceWindow } from '../packages/cases/case-response-outcomes.mts';
import { prepareCaseAdvertisementPin } from '../packages/cases/case-advertisement-context.mts';
import { buildCaseObjectResults } from '../packages/cases/case-object-results.mts';
import { postClosureFixture } from './post-closure-fixture.mts';
import { correctionFixture } from './case-delivery-correction-fixture.mts';
const NOW = '2026-09-01T10:00:00.000Z', AFTER = '2026-09-02T10:00:00.000Z';
function scoped() {
  let record = createCase({ domain: 'incident.example', incidentTarget: 'https://incident.example/one' }, NOW);
  record = updateCase([record], record.id, { incidentTarget: 'https://incident.example/two' }, NOW).record;
  const objects = record.workflowMetadata!.incidentTargets.map(target => ({ kind: 'page' as const, identifier: target.url, incidentTargetId: target.id }));
  record = updateCase([record], record.id, { action: { type: 'network_hosting_report', recipient: 'Example hosting desk', contactSource: 'Analyst reviewed route', responseObjects: objects } }, NOW).record;
  return { record, objects };
}
function transition(record: ReturnType<typeof createCase>, nextState: string, extra: Record<string, unknown> = {}) {
  return updateCase([record], record.id, { actionUpdate: { id: record.actions[0]!.id, transition: { nextState, sourceClass: 'analyst', provenance: 'Reviewed manual event', ...extra } } }, AFTER).record;
}
function submitted() {
  const input = scoped();
  for (const state of ['ready_for_review', 'reviewed', 'authorised', 'submitted']) input.record = transition(input.record, state);
  return input;
}

test('post-closure return requires a later comparable observation of the exact object', () => {
  const { closed, returned, returnAt, responseObject, review } = postClosureFixture();
  assert.equal(caseObjectReturnReview(closed)[0]?.returned, null);
  const lead = caseObjectReturnReview(returned)[0]!;
  assert.equal(lead.returned?.observedAt, returnAt);
  assert.deepEqual(lead.object, responseObject);
  assert.deepEqual(returned.closures, closed.closures);
  assert.equal(returned.status, closed.status);
  for (const limited of [{ comparable: false }, { completeness: 'partial' }, { other: true }]) {
    assert.equal(caseObjectReturnReview(review(closed, returnAt, 'still_observed', limited))[0]?.returned, null);
  }
  const conflicted = review(returned, returnAt, 'not_reproduced');
  assert.equal(caseObjectReturnReview(conflicted)[0]?.returned, null);
});

test('an imported closure cannot rest on a review of a different object', () => {
  const { closed, responseObject } = postClosureFixture();
  const other = { ...responseObject, identifier: 'https://incident.example/other',
    incidentTargetId: closed.workflowMetadata!.incidentTargets.find(target => target.url === 'https://incident.example/other')!.id };
  type Scope = typeof responseObject | null;
  function reopened(reason: string, closureScope: Scope, reviewScope: Scope = responseObject, target: typeof closed[] = []) {
    const file = structuredClone(buildCaseExport([closed], closed.updatedAt));
    const record = file.cases[0]!;
    record.status = 'resolved';
    const review: Record<string, unknown> = record.observedEffects.reviews[0]!, closure: Record<string, unknown> = record.closures.records[0]!;
    if (reason === 'infrastructure_changed') review.state = 'changed';
    closure.reason = reason;
    if (closureScope) closure.responseObject = closureScope; else delete closure.responseObject;
    if (!reviewScope) { delete review.responseObject; delete review.recheck; }
    const merged = mergeCases(target, file);
    const store = normalizeCaseStore(JSON.parse(serializeCaseStore(merged.cases))).cases;
    // The same answer survives saving, exporting and importing it again.
    const again = mergeCases([], buildCaseExport(store, closed.updatedAt)).cases;
    assert.deepEqual(again[0]!.closures.records, store[0]!.closures.records);
    return { omitted: merged.authoredHistoryOmitted, record: store[0]! };
  }
  for (const reason of ['independently_not_reproduced', 'infrastructure_changed']) {
    for (const [label, scope] of [['another page', other], ['another link to the same page', { ...responseObject, incidentTargetId: 'added-again' }], ['the whole Case', null]] as const) {
      const { record, omitted } = reopened(reason, scope);
      assert.equal(record.closures.records.length, 0, `${reason}: ${label}`);
      assert.equal(record.closures.omitted, 1, label);
      assert.equal(omitted, 1, label);
      assert.notEqual(record.status, 'resolved', label);
      assert.equal(record.observedEffects.reviews.length, 1, label);
      const rows = buildCaseObjectResults(record, closed.updatedAt).objects;
      assert.equal(rows.find(row => row.object.identifier === other.identifier)?.next.kind, 'first_check', label);
    }
    const kept = reopened(reason, responseObject);
    assert.equal(kept.omitted, 0);
    assert.deepEqual(kept.record.closures.records[0]?.responseObject, responseObject);
    assert.equal(kept.record.closures.records[0]?.observedEffectReviewId, closed.observedEffects.reviews[0]!.id);
    // A review from before object scope existed says nothing about scope, so the decision made on it stays.
    for (const scope of [null, responseObject]) {
      const legacy = reopened(reason, scope, null);
      assert.equal(legacy.omitted, 0);
      assert.equal(legacy.record.closures.records[0]?.observedEffectReviewId, closed.observedEffects.reviews[0]!.id);
      assert.equal(legacy.record.status === 'resolved', scope === null);
    }
  }
  // A decision that does not depend on a recheck is kept, without the unrelated review as its support.
  const accepted = reopened('risk_accepted', other);
  assert.equal(accepted.omitted, 0);
  assert.equal(accepted.record.closures.records[0]?.observedEffectReviewId, null);
  assert.match(accepted.record.closures.records[0]!.limitations.join(' '), /review of a different object/u);
  // An import that contradicts the local closure leaves that closure as it was.
  assert.deepEqual(mergeCases([closed], (() => {
    const file = structuredClone(buildCaseExport([closed], closed.updatedAt));
    Object.assign(file.cases[0]!.closures.records[0]!, { id: 'other-page-closure', responseObject: other });
    return file;
  })()).cases[0]!.closures.records, closed.closures.records);
});

test('evidence windows retain exact dated endpoints and show only checks of the same question between them', () => {
  const { closed, returnAt, review } = postClosureFixture();
  const earlier = closed.observedEffects.reviews[0]!;
  const failedAt = '2026-09-03T11:00:00.000Z';
  const failed = review(closed, failedAt, 'unavailable', { completeness: 'partial' });
  const other = review(failed, '2026-09-03T12:00:00.000Z', 'still_observed', { other: true });
  const record = review(other, returnAt, 'still_observed');
  const lead = caseObjectReturnReview(record)[0]!;
  assert.equal(lead.window?.start, earlier.observedAt);
  assert.equal(lead.window?.end, returnAt);
  assert.equal(lead.window?.before.id, earlier.evidencePinId);
  assert.equal(lead.window?.after.id, lead.returned?.evidencePinId);
  assert.deepEqual(lead.window?.between.map(check => [check.observedAt, check.state, check.completeness]), [[failedAt, 'unavailable', 'partial']]);

  const baseline = caseRecheckEvidenceWindow(record, earlier);
  assert.equal(baseline?.before.id, earlier.recheck!.baselinePinId);
  assert.equal(baseline?.end, earlier.observedAt);
  assert.equal(baseline?.between.length, 0);
  assert.equal(caseRecheckEvidenceWindow(record, { ...earlier, sourceClass: 'import' }), null);
  assert.equal(caseRecheckEvidenceWindow(record, { ...earlier, observedAt: '2026-09-02T12:00:00.000Z' }), null);
  assert.equal(caseRecheckEvidenceWindow({ ...record, evidencePins: record.evidencePins.filter(pin => pin.id !== baseline?.before.id) }, earlier), null);
});

test('an advertisement library entry is retained as a claim on the selected object, not a captured page', () => {
  const { record, objects } = scoped();
  const advertisement = { ...objects[0]!, kind: 'advertisement' as const };
  const details = { library: 'Example transparency library', creativeId: 'CREATIVE-7', advertiser: 'Displayed trading name', market: 'AU', lastShown: '2026-08-31' };
  const pin = prepareCaseAdvertisementPin(record, JSON.stringify(advertisement), details);
  const saved = updateCase([record], record.id, { evidencePin: pin }, AFTER).record.evidencePins[0]!;
  assert.deepEqual(saved.responseObject, advertisement);
  assert.equal(saved.observedAt, null);
  assert.equal(saved.observationHostname, undefined);
  assert.equal(saved.completeness, 'unknown');
  assert.match(saved.value, /CREATIVE-7.*Last shown \(platform reported\): 2026-08-31/su);
  assert.throws(() => prepareCaseAdvertisementPin(record, JSON.stringify(objects[0]), details), /advertisement object/u);
  assert.throws(() => prepareCaseAdvertisementPin(record, JSON.stringify(advertisement), { ...details, advertiser: 'private@example.invalid' }), /without URLs or addresses/u);
});
test('one shared receipt can cover two exact objects without applying a partial result to both', () => {
  const { record: before, objects } = submitted();
  const record = transition(before, 'acknowledged', { sourceClass: 'provider', reference: 'TICKET-EXAMPLE', providerOutcome: 'provider_reports_resolved', responseObjects: [objects[0]], objectOutcome: 'removed' });
  const rows = buildCaseIncidentCoverage(record);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.providerEvents.at(-1)?.outcome, 'removed');
  assert.equal(rows[1]!.providerEvents.length, 0);
  assert.equal(rows[0]!.observationCoverage, 'unknown');
  assert.equal(rows[1]!.observationCoverage, 'unknown');
  assert.equal(record.actions.length, 1);
  assert.equal(record.actions[0]!.history.at(-1)?.responseObjects?.length, 1);
  assert.deepEqual(record.actions[0]!.responseObjects, before.actions[0]!.responseObjects);
});
test('generic acknowledgement stays separate from an object outcome and unknown historical binding', () => {
  const { record, objects } = submitted();
  assert.throws(() => transition(record, 'acknowledged', { sourceClass: 'provider', objectOutcome: 'removed' }), /Select the objects|explicit/i);
  const acknowledged = transition(record, 'acknowledged', { sourceClass: 'provider' });
  assert.ok(buildCaseIncidentCoverage(acknowledged).every(row => row.providerEvents.at(-1)?.outcome === null));
  const legacy = { ...acknowledged, actions: acknowledged.actions.map(action => {
    const { responseObjects: _scope, ...unbound } = action;
    return { ...unbound, history: action.history.map(event => { const { responseObjects: _eventScope, ...oldEvent } = event; return oldEvent; }) };
  }) };
  assert.ok(buildCaseIncidentCoverage(legacy).every(row => row.actionCoverage === 'unknown' && row.providerEvents.length === 0));
  assert.equal(objects.length, 2);
});
test('binding edits invalidate review and never rewrite earlier event snapshots', () => {
  const { record, objects } = scoped();
  const reviewed = transition(transition(record, 'ready_for_review'), 'reviewed');
  const saved = JSON.stringify(reviewed.actions[0]!.history);
  const changed = updateCase([reviewed], reviewed.id, { actionUpdate: { id: reviewed.actions[0]!.id, responseObjects: [objects[0]] } }, AFTER).record;
  assert.equal(changed.actions[0]!.state, 'drafting');
  assert.equal(JSON.stringify(changed.actions[0]!.history.slice(0, -1)), saved);
  assert.equal(changed.actions[0]!.history.at(-1)?.responseObjects?.length, 1);
  const sent = submitted().record;
  assert.throws(() => updateCase([sent], sent.id, { actionUpdate: { id: sent.actions[0]!.id, responseObjects: [] } }, AFTER), /submitted|locked|material|immutable/i);
});
test('scope validation is strict, bounded, detached and rejects stale or foreign identities', () => {
  const { record, objects } = scoped();
  const value = readCaseResponseObject(objects[0])!;
  assert.ok(Object.isFrozen(value));
  assert.throws(() => readCaseResponseObjects([], 17), /schema 18/);
  assert.throws(() => readCaseResponseObjects(Array.from({ length: 21 }, () => objects[0])), /bounded|array|Response objects/);
  assert.throws(() => readCaseResponseObjects([objects[0], objects[0]]), /unique/);
  assert.throws(() => updateCase([record], record.id, { evidencePin: { label: 'Foreign', value: 'Observed', responseObject: { ...objects[0], identifier: 'https://incident.example/unknown' } } }, AFTER), /changed|not retained/);
  assert.throws(() => updateCase([record], record.id, { evidencePin: { label: 'Foreign', value: 'Observed', responseObject: { kind: 'domain', identifier: 'other.example', incidentTargetId: null } } }, AFTER), /match this Case/);
});
test('unavailable is not removal; procedural dispute retains independent history without a technical state change', () => {
  let { record, objects } = scoped();
  assert.throws(() => updateCase([record], record.id, { observedEffectReview: { state: 'unavailable', source: 'Failed manual review', responseObject: objects[0], objectOutcome: 'removed' } }, AFTER), /unavailable|observed|baseline/i);
  assert.throws(() => updateCase([record], record.id, { observedEffectReview: { state: 'changed', observedAt: AFTER, sourceClass: 'analyst', source: 'Limited manual review', completeness: 'partial', responseObject: objects[0], objectOutcome: 'restored' } }, AFTER), /exact-object baseline|complete evidence/);
  record = updateCase([record], record.id, { observedEffectReview: { state: 'still_observed', observedAt: AFTER, sourceClass: 'analyst', source: 'Dispute correspondence reviewed', completeness: 'partial', responseObject: objects[0], objectOutcome: 'disputed' } }, AFTER).record;
  assert.deepEqual(record.observedEffects.reviews.map(review => review.objectOutcome), ['disputed']);
  const rows = buildCaseIncidentCoverage(record);
  assert.equal(rows[0]!.observationCoverage, 'available');
  assert.equal(rows[1]!.observationCoverage, 'unknown');
});
test('hostname similarity does not establish comparable exact-object non-reproduction', () => {
  const { record, objects } = scoped();
  const baseline = updateCase([record], record.id, { evidencePin: { label: 'Page', value: 'Observed', source: 'Manual', sourceState: 'reviewed', observedAt: NOW, completeness: 'complete', observationHostname: 'incident.example', responseObject: objects[0] } }, NOW).record.evidencePins[0]!;
  const context = { targetHostname: 'incident.example', baselinePinId: baseline.id, conditions: 'Same unauthenticated page condition', responseObject: objects[0]! };
  const question = { id: 'question-example', kind: 'next_step' as const, state: 'open' as const, statement: 'Is this page still present?', recheck: context, rationale: '', evidencePinIds: [], createdAt: NOW, updatedAt: NOW };
  const answer = caseRecheckAnswerContext(question, 'comparable');
  const current = { ...baseline, id: 'current-example', observedAt: AFTER, responseObject: objects[1]! };
  assert.ok(caseRecheckComparisonBlockers(answer, [baseline], current).includes('current_object_mismatch'));
  assert.deepEqual(caseRecheckComparisonBlockers(answer, [baseline], { ...current, responseObject: objects[0]! }), []);
  for (const outcome of ['removed', 'restricted', 'suspended', 'delisted', 'transferred', 'restored'] as const) {
    assert.doesNotThrow(() => assertCaseObjectObservationOutcome(outcome, answer, 'complete', [baseline], { ...current, responseObject: objects[0]! }, AFTER));
    assert.throws(() => assertCaseObjectObservationOutcome(outcome, answer, 'partial', [baseline], { ...current, responseObject: objects[0]! }, AFTER), /complete|comparison/);
    assert.throws(() => assertCaseObjectObservationOutcome(outcome, { ...answer, conditionsMatch: 'different' }, 'complete', [baseline], { ...current, responseObject: objects[0]! }, AFTER), /comparable|comparison/);
    assert.throws(() => assertCaseObjectObservationOutcome(outcome, answer, 'complete', [{ ...baseline, completeness: 'partial' }], { ...current, responseObject: objects[0]! }, AFTER), /complete|comparison/);
  }
  const { responseObject: _object, ...unboundBaseline } = baseline;
  assert.ok(caseRecheckComparisonBlockers(answer, [unboundBaseline], { ...current, responseObject: objects[0]! }).includes('baseline_object_mismatch'));
});
test('retained historical URL snapshots stay visible without binding to changed or missing metadata', () => {
  const { record: sent, objects } = submitted();
  const record = transition(sent, 'acknowledged', { sourceClass: 'provider', providerOutcome: 'provider_reports_resolved', responseObjects: [objects[0]], objectOutcome: 'removed' });
  const changed = { ...record, workflowMetadata: { ...record.workflowMetadata!, incidentTargets: [{ ...record.workflowMetadata!.incidentTargets[0]!, url: 'https://incident.example/replacement' }] } };
  const rows = buildCaseIncidentCoverage(changed);
  const historical = rows.find(row => row.responseObject.identifier === objects[0]!.identifier)!;
  assert.equal(historical.targetRetained, false);
  assert.equal(historical.providerEvents.at(-1)?.outcome, 'removed');
  const choice = caseResponseObjectChoices(changed).find(choice => choice.value === JSON.stringify(objects[0]))!;
  assert.match(choice.label, /historical/);
  assert.deepEqual(selectedCaseResponseObject(changed, choice.value), objects[0]);
  const later = transition(changed, 'terminal', { sourceClass: 'provider', responseObjects: [objects[0]], objectOutcome: 'restored', providerOutcome: 'partially_remediated' });
  assert.equal(buildCaseIncidentCoverage(later).find(row => row.responseObject.identifier === objects[0]!.identifier)!.providerEvents.at(-1)?.outcome, 'restored');
  assert.throws(() => transition(changed, 'terminal', { sourceClass: 'provider', responseObjects: [{ ...objects[0], identifier: 'https://incident.example/arbitrary' }], objectOutcome: 'removed' }), /changed|not retained/);
  const replacement = rows.find(row => row.responseObject.identifier === 'https://incident.example/replacement')!;
  assert.equal(replacement.targetRetained, true);
  assert.equal(replacement.providerEvents.length, 0);
  assert.equal(replacement.actionCoverage, 'unknown');
  assert.equal(buildCaseIncidentCoverage({ ...record, workflowMetadata: { ...record.workflowMetadata!, incidentTargets: [] } }).length, 2);
});
test('links to one URL that was resolved and added again can be told apart in every choice', () => {
  const url = 'https://incident.example/one';
  let record = createCase({ domain: 'incident.example', incidentTarget: url }, NOW);
  const page = () => caseResponseObjectChoices(record).filter(choice => choice.object.kind === 'page');
  assert.deepEqual(page().map(choice => choice.label), [`page · ${url}`]);
  const ids = ['4c5f1a22-0000-4000-8000-00000000000a', '4c5f1a22-0000-4000-8000-00000000000b', '9d5f1a22-0000-4000-8000-00000000000b'];
  // Two resolved links and an open one, all recorded at the same moment.
  record = { ...record, workflowMetadata: { ...record.workflowMetadata!, incidentTargets: ids.map((id, index) =>
    ({ id, url, state: index < 2 ? 'resolved' as const : 'open' as const, createdAt: NOW, updatedAt: NOW })) } };
  record = normalizeCaseStore(JSON.parse(serializeCaseStore([record]))).cases[0]!;
  const choices = caseResponseObjectChoices(record);
  assert.equal(new Set(choices.map(choice => choice.label)).size, choices.length);
  assert.equal(page().length, 3);
  for (const choice of page()) {
    const target = record.workflowMetadata!.incidentTargets.find(item => item.id === choice.object.incidentTargetId)!;
    assert.match(choice.label, new RegExp(`${target.state} link added 2026-09-01`, 'u'));
    assert.deepEqual(JSON.parse(choice.value), { kind: 'page', identifier: url, incidentTargetId: target.id });
    assert.deepEqual(selectedCaseResponseObject(record, choice.value), choice.object);
  }
  // A reference in use stays the same when the links are listed in another order.
  const labels = new Map(page().map(choice => [choice.value, choice.label]));
  record = { ...record, workflowMetadata: { ...record.workflowMetadata!, incidentTargets: [...record.workflowMetadata!.incidentTargets].reverse() } };
  for (const choice of page()) assert.equal(choice.label, labels.get(choice.value));
  // A link kept only by an earlier action is still separate from the one that replaced it.
  const { record: sent, objects } = submitted();
  const replaced = { ...sent, workflowMetadata: { ...sent.workflowMetadata!, incidentTargets: [{ ...sent.workflowMetadata!.incidentTargets[0]!, id: 'added-again' }] } };
  const pages = caseResponseObjectChoices(replaced).filter(choice => choice.object.kind === 'page' && choice.object.identifier === objects[0]!.identifier);
  assert.equal(pages.length, 2);
  assert.equal(pages.filter(choice => /historical/u.test(choice.label)).length, 1);
  assert.equal(new Set(pages.map(choice => choice.label)).size, 2);
});
test('scoped closures preserve the Case and other objects, and partial provider claims cannot close another object', () => {
  const { record: sent, objects } = submitted();
  const record = transition(sent, 'acknowledged', { sourceClass: 'provider', providerOutcome: 'provider_reports_resolved', responseObjects: [objects[0]], objectOutcome: 'removed' });
  assert.throws(() => updateCase([record], record.id, { closure: { reason: 'provider_reported_resolution_not_independently_checked', summary: 'Reviewed provider receipt', actionId: record.actions[0]!.id, responseObject: objects[1] } }, AFTER), /linked typed provider/);
  const closed = updateCase([record], record.id, { closure: { reason: 'provider_reported_resolution_not_independently_checked', summary: 'Reviewed provider receipt', actionId: record.actions[0]!.id, responseObject: objects[0] } }, AFTER).record;
  assert.equal(closed.status, record.status);
  assert.equal(closed.workflowMetadata!.incidentTargets[1]!.state, 'open');
  assert.equal(buildCaseReport(closed).json.responseLifecycle.latestClosure, null);
});
test('new object-specific technical closures reject unbound reviews without re-adjudicating legacy whole-Case closure', () => {
  const responseObject = { kind: 'domain' as const, identifier: 'incident.example', incidentTargetId: null };
  for (const [reason, state] of [['independently_not_reproduced', 'not_reproduced'], ['infrastructure_changed', 'changed']] as const) {
    const record = createCase({ domain: 'incident.example', observedEffectReview: { state, sourceClass: 'analyst', source: 'Retained legacy review', observedAt: NOW, completeness: 'complete' } }, NOW);
    const closure = { reason, summary: 'Review the retained technical observation.', observedEffectReviewId: record.observedEffects.reviews[0]!.id };
    const original = JSON.stringify(record);
    assert.throws(() => updateCase([record], record.id, { closure: { ...closure, responseObject } }, AFTER), /explicitly bound.*exact object/);
    assert.equal(JSON.stringify(record), original);
    assert.equal(updateCase([record], record.id, { closure }, AFTER).record.status, 'resolved');
    const retained = { ...record, closures: { ...record.closures, records: [{ ...closure, responseObject, id: 'retained-object-closure', actionId: null, limitations: [], createdAt: AFTER }] } };
    const restored = normalizeCaseStore(buildCaseExport([retained], AFTER)).cases[0]!;
    assert.deepEqual(restored.closures.records, retained.closures.records);
  }
});

test('provider closure follows the latest exact-object cohort, independently of other objects', () => {
  const { record: sent, objects } = submitted();
  const first = '2026-09-03T10:00:00.000Z', second = '2026-09-04T10:00:00.000Z', third = '2026-09-05T10:00:00.000Z', closedAt = '2026-09-06T10:00:00.000Z';
  const event = (record: typeof sent, object: typeof objects[number], providerOutcome: string, occurredAt: string, objectOutcome?: string) => transition(record, 'acknowledged', { sourceClass: 'provider', responseObjects: [object], providerOutcome, occurredAt, ...(objectOutcome ? { objectOutcome } : {}) });
  const resolved = event(sent, objects[0]!, 'provider_reports_resolved', first, 'removed');
  const unrelated = event(resolved, objects[1]!, 'partially_remediated', second);
  assert.equal(unrelated.actions[0]!.providerOutcome, 'partially_remediated');
  assert.equal(caseClosureProviderBlocker(unrelated.actions[0], objects[0], closedAt), null);
  assert.equal(caseClosureActionBlocker('risk_accepted', unrelated.actions[0], objects[0], closedAt), null);
  assert.notEqual(caseClosureActionBlocker('risk_accepted', unrelated.actions[0], undefined, closedAt), null);
  assert.notEqual(caseClosureActionBlocker('risk_accepted', unrelated.actions[0], { kind: 'domain', identifier: sent.domain, incidentTargetId: null }, closedAt), null);
  const closure = { reason: 'provider_reported_resolution_not_independently_checked', summary: 'Reviewed latest exact-object provider receipt', actionId: sent.actions[0]!.id, responseObject: objects[0] };
  const closed = updateCase([unrelated], unrelated.id, { closure }, closedAt).record;
  assert.equal(closed.closures.records.length, 1);
  assert.equal(closed.status, sent.status);
  assert.equal(closed.workflowMetadata!.incidentTargets[1]!.state, 'open');
  const restored = event(resolved, objects[0]!, 'partially_remediated', second, 'restored');
  const otherResolved = event(restored, objects[1]!, 'provider_reports_resolved', third);
  assert.equal(otherResolved.actions[0]!.providerOutcome, 'provider_reports_resolved');
  assert.throws(() => updateCase([otherResolved], otherResolved.id, { closure }, closedAt), /latest applicable/);
  assert.equal(caseClosureProviderBlocker(otherResolved.actions[0], objects[1], closedAt), null);
  assert.equal(caseClosureProviderBlocker(otherResolved.actions[0], objects[0], first), null);
  assert.notEqual(caseClosureProviderBlocker(otherResolved.actions[0], objects[0], AFTER), null);
  const action = structuredClone(resolved.actions[0]!);
  const receipt = action.history.at(-1)!;
  action.history.push({ ...receipt, id: 'conflicting-same-time', providerOutcome: 'partially_remediated', objectOutcome: 'restored' });
  assert.notEqual(caseClosureProviderBlocker(action, objects[0], closedAt), null);
  const unbound = { ...resolved.actions[0]!, history: resolved.actions[0]!.history.map(({ responseObjects: _scope, ...row }) => row) };
  assert.notEqual(caseClosureProviderBlocker(unbound, objects[0], closedAt), null);
  assert.notEqual(caseClosureProviderBlocker(resolved.actions[0], undefined, closedAt), null);
  const { responseObjects: _bindings, ...wholeCaseAction } = unbound;
  assert.equal(caseClosureProviderBlocker(wholeCaseAction, undefined, closedAt), null);
  assert.deepEqual(normalizeCaseStore(buildCaseExport([closed], closedAt)).cases[0]!.closures.records, closed.closures.records);
});

test('partial provider outcomes require an explicit nonempty affected scope while acknowledgements remain administrative', () => {
  const { record, objects } = submitted();
  for (const scope of [undefined, []]) assert.throws(() => transition(record, 'acknowledged', { sourceClass: 'provider', providerOutcome: 'partially_remediated', ...(scope ? { responseObjects: scope } : {}) }), /Explicitly select/);
  for (const responseObjects of [[objects[0]], objects]) {
    const changed = transition(record, 'acknowledged', { sourceClass: 'provider', providerOutcome: 'partially_remediated', responseObjects });
    const restored = normalizeCaseStore(buildCaseExport([changed], AFTER)).cases[0]!;
    assert.deepEqual(restored.actions[0]!.history.at(-1)!.responseObjects, responseObjects);
  }
  assert.doesNotThrow(() => transition(record, 'acknowledged', { sourceClass: 'provider' }));
});

test('normalised imported terminal receipts cannot hide conflicting exact-object closure evidence', () => {
  const { record: sent, objects } = submitted();
  const acknowledged = transition(sent, 'acknowledged', { sourceClass: 'provider' });
  const first = '2026-09-03T10:00:00.000Z', later = '2026-09-04T10:00:00.000Z', closedAt = '2026-09-05T10:00:00.000Z';
  function branch(base: typeof sent, object: typeof objects[number], resolved: boolean, at: string, id: string) {
    const result = transition(base, 'terminal', { sourceClass: 'provider', occurredAt: at, responseObjects: [object],
      providerOutcome: resolved ? 'provider_reports_resolved' : 'partially_remediated', objectOutcome: resolved ? 'removed' : 'restored' });
    // Legal IDs control the equal-time order. Projection flags are recomputed by
    // the real reader and merge; the fixture never assigns an applied flag.
    result.actions[0]!.history.at(-1)!.id = id;
    return normalizeCaseStore(JSON.parse(serializeCaseStore([result]))).cases[0]!;
  }
  const closure = { reason: 'provider_reported_resolution_not_independently_checked', summary: 'Review exact-object provider evidence', actionId: sent.actions[0]!.id, responseObject: objects[0] };
  for (const [resolutionId, conflictId, conflictAt] of [
    ['receipt-a', 'receipt-z', first], ['receipt-z', 'receipt-a', first], ['receipt-a', 'receipt-z', later],
  ]) {
    const resolved = branch(acknowledged, objects[0]!, true, first, resolutionId!);
    const contradicted = branch(acknowledged, objects[0]!, false, conflictAt!, conflictId!);
    const actions = mergeCaseActions(resolved.actions, contradicted.actions, closedAt);
    assert.equal(actions[0]!.history.filter(event => event.nextState === 'terminal' && event.applied).length, 1);
    assert.equal(actions[0]!.history.filter(event => event.nextState === 'terminal' && !event.applied).length, 1);
    assert.notEqual(caseClosureProviderBlocker(actions[0], objects[0], closedAt), null);
    const merged = mergeCases([resolved], JSON.parse(JSON.stringify(buildCaseExport([contradicted], closedAt)))).cases[0]!;
    const coverage = buildCaseIncidentCoverage(merged).find(row => row.responseObject.identifier === objects[0]!.identifier)!;
    assert.equal(coverage.unappliedProviderEvents.length, 1);
    assert.equal(coverage.unappliedProviderEvents[0]!.applied, false);
    assert.deepEqual(new Set([...coverage.providerEvents, ...coverage.unappliedProviderEvents]
      .filter(event => event.state === 'terminal').map(event => event.outcome)), new Set(['removed', 'restored']));
    assert.throws(() => updateCase([merged], merged.id, { closure }, closedAt), /latest applicable/);
    const reloaded = normalizeCaseStore(JSON.parse(serializeCaseStore([merged]))).cases[0]!;
    assert.deepEqual(reloaded.actions[0]!.history, merged.actions[0]!.history);
    assert.notEqual(caseClosureProviderBlocker(reloaded.actions[0], objects[0], closedAt), null);
    assert.equal(reloaded.closures.records.length, 0);
    assert.equal(reloaded.status, sent.status);
  }
  const resolved = branch(acknowledged, objects[0]!, true, first, 'receipt-a');
  const consistent = branch(acknowledged, objects[0]!, true, first, 'receipt-z');
  // A losing transition does not gain authority merely because its wording
  // agrees. A duplicated identical receipt, however, is one retained event.
  assert.notEqual(caseClosureProviderBlocker(mergeCaseActions(resolved.actions, consistent.actions, closedAt)[0], objects[0], closedAt), null);
  assert.equal(caseClosureProviderBlocker(mergeCaseActions(resolved.actions, resolved.actions, closedAt)[0], objects[0], closedAt), null);
  const aResolved = transition(acknowledged, 'acknowledged', { sourceClass: 'provider', occurredAt: first, responseObjects: [objects[0]], providerOutcome: 'provider_reports_resolved', objectOutcome: 'removed' });
  const bResolved = branch(aResolved, objects[1]!, true, later, 'receipt-a');
  const bContradicted = branch(aResolved, objects[1]!, false, later, 'receipt-z');
  const unrelated = mergeCases([bResolved], buildCaseExport([bContradicted], closedAt)).cases[0]!;
  assert.equal(caseClosureProviderBlocker(unrelated.actions[0], objects[0], closedAt), null);
  const closed = updateCase([unrelated], unrelated.id, { closure }, closedAt).record;
  assert.equal(closed.closures.records.length, 1);
  assert.equal(closed.status, sent.status);
  assert.deepEqual(normalizeCaseStore(buildCaseExport([closed], closedAt)).cases[0]!.closures.records, closed.closures.records);
});
test('Case import preserves authored provider closures through conflicting receipt projection and repeated exports', () => {
  const first = '2026-09-04T10:00:00.000Z', earlier = '2026-09-03T10:00:00.000Z', closedAt = '2026-09-05T10:00:00.000Z';
  for (const wholeCase of [false, true]) {
    let { record, objects } = scoped();
    if (wholeCase) record = updateCase([record], record.id, { actionUpdate: { id: record.actions[0]!.id, responseObjects: [] } }, NOW).record;
    for (const state of ['ready_for_review', 'reviewed', 'authorised', 'submitted', 'acknowledged']) record = transition(record, state);
    const responseObject = wholeCase ? undefined : objects[0];
    const closure = { reason: 'provider_reported_resolution_not_independently_checked', summary: 'A deliberate decision on the retained provider receipt.',
      actionId: record.actions[0]!.id, ...(responseObject ? { responseObject } : {}), limitations: ['No independent technical recheck.'] };
    function branch(resolved: boolean, at: string, id: string) {
      const result = transition(record, 'terminal', { sourceClass: 'provider', occurredAt: at,
        providerOutcome: resolved ? 'provider_reports_resolved' : 'rejected_outside_policy_scope',
        ...(responseObject ? { responseObjects: [responseObject], objectOutcome: resolved ? 'removed' : 'restored' } : {}) });
      result.actions[0]!.history.at(-1)!.id = id;
      return normalizeCaseStore(JSON.parse(serializeCaseStore([result]))).cases[0]!;
    }
    for (const [resolvedId, conflictId, conflictAt] of [
      ['receipt-a', 'receipt-z', first], ['receipt-z', 'receipt-a', first], ['receipt-a', 'receipt-z', earlier],
    ]) {
      const resolved = branch(true, first, resolvedId!);
      const closed = updateCase([resolved], resolved.id, { closure }, closedAt).record;
      const authored = structuredClone(closed.closures.records[0]!);
      assert.equal(caseClosureHistoryQualification(authored, closed.actions), null);
      const conflict = branch(false, conflictAt!, conflictId!);
      for (const [local, imported] of [[closed, conflict], [conflict, closed]] as const) {
        const result = mergeCases([local], buildCaseExport([imported], closedAt));
        assert.equal(result.authoredHistoryOmitted, 0);
        let merged = result.cases[0]!;
        for (let round = 0; round < 3; round++) {
          assert.deepEqual(merged.closures.records, [authored]);
          assert.equal(merged.closures.omitted, 0);
          assert.equal(merged.actions[0]!.history.filter(event => event.nextState === 'terminal').length, 2);
          assert.match(caseClosureHistoryQualification(authored, merged.actions)!, /As of the latest retained receipt.*historical analyst decision.*current remediation/, JSON.stringify({ wholeCase, resolvedId, conflictId, conflictAt, terminal: merged.actions[0]!.history.filter(event => event.nextState === 'terminal') }));
          assert.notEqual(caseClosureActionBlocker(authored.reason, merged.actions[0], responseObject, closedAt), null);
          assert.throws(() => updateCase([merged], merged.id, { closure }, closedAt), /latest applicable/);
          const report = buildCaseReport(merged);
          assert.deepEqual(report.json.analystResponse.closures.records, [authored]);
          assert.match(report.markdown, /History qualification:.*historical analyst decision/);
          merged = normalizeCaseStore(JSON.parse(serializeCaseStore(normalizeCaseStore(buildCaseExport([merged], closedAt)).cases))).cases[0]!;
        }
      }
      const duplicated = mergeCases([closed], buildCaseExport([closed], closedAt)).cases[0]!;
      assert.deepEqual(duplicated.closures.records, [authored]);
      assert.equal(caseClosureHistoryQualification(authored, duplicated.actions), null);
    }
  }
});

test('historical closure links reject dangling, wrong-scope and future receipts without rewriting unrelated object decisions', () => {
  const { record: sent, objects } = submitted();
  const resolved = transition(sent, 'acknowledged', { sourceClass: 'provider', providerOutcome: 'provider_reports_resolved', responseObjects: [objects[0]], objectOutcome: 'removed' });
  const input = { reason: 'provider_reported_resolution_not_independently_checked', summary: 'Historical decision', actionId: resolved.actions[0]!.id, responseObject: objects[0] };
  const closed = updateCase([resolved], resolved.id, { closure: input }, AFTER).record;
  for (const changed of [{ actionId: 'missing-action' }, { actionId: '!invalid' }, { responseObject: objects[1] }, { responseObject: undefined }, { createdAt: NOW }]) {
    const raw = structuredClone(closed);
    Object.assign(raw.closures.records[0]!, changed);
    if ('responseObject' in changed && changed.responseObject === undefined) delete raw.closures.records[0]!.responseObject;
    const imported = mergeCases([], buildCaseExport([raw], AFTER)).cases[0]!;
    assert.equal(imported.closures.records.length, 0);
    assert.equal(imported.closures.omitted, 1);
    assert.match(buildCaseReport(imported).markdown, /Closure records not retained: 1/);
  }
  const malformed = structuredClone(closed);
  malformed.closures.records[0]!.responseObject = { ...objects[0]!, identifier: 'not a URL' };
  assert.throws(() => normalizeCaseStore(buildCaseExport([malformed], AFTER)), /object|URL|identifier/i);
  const later = '2026-09-03T10:00:00.000Z';
  const b = (outcome: 'removed' | 'restored') => transition(closed, 'terminal', { sourceClass: 'provider', occurredAt: later, responseObjects: [objects[1]],
    providerOutcome: outcome === 'removed' ? 'provider_reports_resolved' : 'partially_remediated', objectOutcome: outcome });
  const merged = mergeCases([b('removed')], buildCaseExport([b('restored')], later)).cases[0]!;
  assert.deepEqual(merged.closures.records, closed.closures.records);
  assert.equal(caseClosureHistoryQualification(merged.closures.records[0]!, merged.actions), null);
});

test('scoped changed closure requires complete later same-object comparison evidence', () => {
  const responseObject = { kind: 'domain' as const, identifier: 'incident.example', incidentTargetId: null };
  const observation = { field: 'http.status', label: 'Baseline', value: '200', source: 'Retained fixture observation', sourceState: 'complete', completeness: 'complete', observedAt: NOW, observationHostname: 'incident.example', responseObject };
  let record = createCase({ domain: 'incident.example', evidencePin: observation }, NOW);
  const baseline = record.evidencePins[0]!;
  record = updateCase([record], record.id, { evidencePin: { ...observation, label: 'Current', value: '404', observedAt: AFTER } }, AFTER).record;
  const current = record.evidencePins.find(pin => pin.label === 'Current')!;
  record = updateCase([record], record.id, { assertion: { kind: 'next_step', statement: 'Did this exact condition change?', recheck: { responseObject, targetHostname: 'incident.example', baselinePinId: baseline.id, conditions: 'Same retained unauthenticated response condition.' } } }, NOW).record;
  const context = caseRecheckAnswerContext(record.assertions[0]!, 'comparable');
  record = updateCase([record], record.id, { observedEffectReview: { state: 'changed', observedAt: AFTER, sourceClass: 'analyst', source: observation.source, completeness: 'complete', responseObject, evidencePinId: current.id, recheck: context } }, AFTER).record;
  const review = record.observedEffects.reviews[0]!;
  const closure = { reason: 'infrastructure_changed', summary: 'A source-qualified exact-object change was reviewed.', observedEffectReviewId: review.id, responseObject };
  assert.equal(updateCase([record], record.id, { closure }, AFTER).record.closures.records.length, 1);
  const variants = [
    { ...record, observedEffects: { ...record.observedEffects, reviews: [{ ...review, completeness: 'partial' as const }] } },
    { ...record, observedEffects: { ...record.observedEffects, reviews: [{ ...review, recheck: { ...context, conditionsMatch: 'different' as const } }] } },
    { ...record, evidencePins: record.evidencePins.map(pin => pin.id === baseline.id ? { ...pin, completeness: 'partial' as const } : pin) },
    { ...record, evidencePins: record.evidencePins.filter(pin => pin.id !== current.id) },
    { ...record, evidencePins: record.evidencePins.map(pin => pin.id === current.id ? { ...pin, observedAt: NOW } : pin) },
  ];
  for (const invalid of variants) assert.throws(() => updateCase([invalid], invalid.id, { closure }, AFTER), /complete observation under comparable conditions/);
  const { recheck: _context, ...unplanned } = review;
  assert.throws(() => updateCase([{ ...record, observedEffects: { ...record.observedEffects, reviews: [unplanned] } }], record.id, { closure }, AFTER), /complete exact-object baseline/);
});
test('scope survives private portability but public evidence projection removes sensitive exact identifiers', () => {
  const { record, objects } = scoped();
  const pinned = updateCase([record], record.id, { evidencePin: { label: 'Exact object', value: 'Observed condition', responseObject: objects[0] } }, NOW).record;
  const restored = normalizeCaseStore(JSON.parse(serializeCaseStore([pinned]))).cases[0]!;
  assert.deepEqual(restored.actions[0]!.responseObjects, pinned.actions[0]!.responseObjects);
  assert.deepEqual(restored.evidencePins[0]!.responseObject, objects[0]);
  const projected = projectCaseForAudience(pinned, 'public');
  assert.equal(projected.evidencePins[0]!.responseObject, undefined);
  assert.equal(projected.actions.length, 0);
  const old = JSON.parse(readFileSync(new URL('./fixtures/case-lifecycle/browser-case-v17.json', import.meta.url), 'utf8'));
  old.cases[0].actions = pinned.actions;
  assert.throws(() => normalizeCaseStore(old), /schema 18/);
});
test('review-input digest material preserves exact immutable scope snapshots', () => {
  const { record } = scoped();
  const review = buildCaseResponseReviewInputs(record, { actionId: record.actions[0]!.id, profile: 'network_hosting', abusiveUrls: ['https://incident.example/one'] }, NOW);
  const parsed = validateCaseResponseReviewInputs(review);
  assert.deepEqual((parsed.escalationHistory as typeof record.actions)[0]!.responseObjects, record.actions[0]!.responseObjects);
  const historical = { ...review, version: 5 };
  assert.throws(() => validateCaseResponseReviewInputs(historical), /unsupported|unexpected|exact|field/i);
});
test('external password destination scalar preserves historical fingerprints and version-aware unknowns', () => {
  const input = { scanDepth: 'deep', capturedAt: NOW, riskModelVersion: 8, hasPasswordField: true, hasExternalFormAction: true };
  const old = normalizeSnapshot(input)!;
  const unknown = normalizeSnapshot({ ...input, hasExternalPasswordForm: null })!;
  assert.equal(unknown.fingerprint, old.fingerprint);
  const attributed = normalizeSnapshot({ ...input, capturedAt: AFTER, hasExternalPasswordForm: true })!;
  assert.notEqual(attributed.fingerprint, old.fingerprint);
  assert.equal(compareCaseEvidence(old, attributed).some(change => change.field === 'hasExternalPasswordForm'), false);
  const exportValue = buildCaseExport([createCase({ domain: 'incident.example', evidence: { ...input, hasExternalPasswordForm: true } }, NOW)], NOW);
  assert.throws(() => normalizeCaseStore({ ...exportValue, version: 17 }), /schema 18/);
});

test('follow-up windows count each delivery that recorded its own objects', async () => {
  const fixture = correctionFixture();
  const { event: first } = await fixture.deliver();
  const { event: repeat } = await fixture.deliver();
  const day = 24 * 3_600_000, cohort = (record: typeof fixture.record, startTime: number | null, endTime: number) => followUpCohort([record], { startTime, endTime }, 24);
  const firstAt = Date.parse(first.occurredAt), repeatAt = Date.parse(repeat.occurredAt);
  // The window opens at the moment of the second delivery.
  const later = cohort(fixture.record, repeatAt, repeatAt + day);
  assert.deepEqual([later.eligible, later.due, later.unscoped], [2, 2, 0]);
  assert.equal(cohort(fixture.record, repeatAt + 1, repeatAt + day).eligible, 0);
  // Both deliveries in one window are one entry per object, measured from the earlier one.
  assert.ok(firstAt < repeatAt);
  assert.deepEqual([cohort(fixture.record, firstAt, firstAt + day)].map(value => [value.eligible, value.due]), [[2, 2]]);
  assert.deepEqual([cohort(fixture.record, repeatAt, firstAt + day)].map(value => [value.eligible, value.due]), [[2, 0]]);
  // A status note after the delivery is not another delivery.
  fixture.transition(fixture.originalId, 'submitted', { reference: 'Chased by telephone' });
  const noteAt = Date.parse(fixture.record.actions[0]!.history.at(-1)!.occurredAt);
  assert.deepEqual([cohort(fixture.record, noteAt, noteAt + day)].map(value => [value.eligible, value.unscoped]), [[0, 0]]);

  // A submission that recorded no objects is not counted against the ones the action names now.
  const { record: ordinary } = submitted();
  assert.equal(cohort(ordinary, null, Date.parse(AFTER) + day).eligible, 2);
  const file = structuredClone(buildCaseExport([ordinary], AFTER));
  const submission: Record<string, unknown> = file.cases[0]!.actions[0]!.history.find(event => event.nextState === 'submitted')!;
  delete submission.responseObjects;
  const unscoped = mergeCases([], file).cases[0]!;
  assert.equal(unscoped.actions[0]!.responseObjects?.length, 2);
  const result = cohort(unscoped, null, Date.parse(AFTER) + day);
  assert.deepEqual([result.eligible, result.due, result.unscoped], [0, 0, 1]);
  assert.ok(buildCaseIncidentCoverage(unscoped).every(row => row.responseContexts.every(context => !context.deliveryEvents.length)));
});

test('follow-up windows keep unresolved objects in scope, including a second page on the same host', () => {
  const {record} = submitted();
  const window = {startTime:null,endTime:Date.parse('2026-09-05T00:00:00Z')};
  const due = followUpCohort([record],window,24);
  assert.equal(due.due,2);
  assert.equal(due.counts.missing,2);
  assert.equal(due.counts.notReproduced,0);
  assert.equal(followUpCohort([record],window,168).counts.pending,2);
  const {returned,closed,responseObject,returnAt} = postClosureFixture();
  const start = Date.parse(NOW);
  const check = (item:typeof closed,hours:number) => observedObjectAtHorizon(item,responseObject,start,start+hours*3600000,Date.parse(returnAt));
  assert.equal(check(returned,24),'returned');
  assert.equal(check(closed,48),'early');
  assert.equal(check(closed,24),'notReproduced');
  assert.equal(check({...closed,evidencePins:[]},24),'unobservable');
});
