import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { addCaseAttachments } from '../packages/cases/case-attachment-model.mts';
import { localCaseReviewPin } from '../packages/cases/case-review-summary.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import type { CaseObservedEffectState } from '../packages/cases/case-response-records.mts';
import { containmentProposalFiles } from '../packages/cases/case-containment-proposal.mts';
import { caseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';
import { sha256IdentityHex } from '../packages/evidence/record-identity.mts';
import {
  CONTAINMENT_REHEARSAL_FILE_NAME,
  previewContainmentRehearsal,
  readContainmentRehearsalDocument,
  type ContainmentControl,
} from '../packages/cases/case-containment-rehearsal.mts';
import {
  CONTAINMENT_PROPOSAL_REVIEW_TITLE,
  containmentProposalSummaryPin,
  formatContainmentOutcomeReview,
  reviewContainmentOutcome,
  type ContainmentProposal,
} from '../packages/cases/case-control-outcome-review.mts';

// Fixed clock: hours on one reserved day.
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 2, 1, hour, minute)).toISOString();
const REPORTED = 'https://shared.example/login/verify';
const hostRule: ContainmentControl = { layer: 'dns_resolver', scope: 'exact_host', value: 'shared.example', httpsPathVisibility: 'not_declared' };
const pathRule: ContainmentControl = { layer: 'http_url', scope: 'path_prefix', value: 'https://shared.example/login', httpsPathVisibility: 'declared' };
const save = (record: CaseRecord, patch: Parameters<typeof updateCase>[2], time: string) => updateCase([record], record.id, patch, time).record;
type Page = { kind: 'page'; identifier: string; incidentTargetId: string };

function setup() {
  let record = createCase({ domain: 'shared.example', incidentTarget: REPORTED }, at(0));
  const page: Page = { kind: 'page', identifier: REPORTED, incidentTargetId: record.workflowMetadata!.incidentTargets[0]!.id };
  record = save(record, { action: { type: 'defensive_control', recipient: 'Internal network operations', contactSource: 'Analyst reviewed internal route', responseObjects: [page] } }, at(0));
  record = save(record, { evidencePin: { label: 'Reported page observed', value: 'Reported page observed', source: 'Selected page observation', field: 'reviewed_page', sourceState: 'reviewed',
    observedAt: at(0), completeness: 'complete', observationHostname: 'shared.example', responseObject: page } }, at(0));
  record = save(record, { assertion: { kind: 'next_step', statement: 'Is the reported page still served?',
    recheck: { targetHostname: 'shared.example', conditions: 'Same unauthenticated page view', baselinePinId: record.evidencePins[0]!.id, responseObject: page } } }, at(0));
  return { record, page };
}

/** Retain a rehearsal through the same Case file and review-summary contract the browser uses. */
function retain(record: CaseRecord, page: Page | Page[], control: ContainmentControl, draftAt: string, retainedAt: string, id: string) {
  const rehearsal = previewContainmentRehearsal(record, { reportedObjects: Array.isArray(page) ? page : [page], protectedReferences: [{ label: 'Support page', reference: 'https://shared.example/support/help' }], control }, draftAt);
  const bytes = new TextEncoder().encode(JSON.stringify(rehearsal, null, 2));
  const digestSha256 = `sha256:${sha256IdentityHex(bytes)}`;
  const attachment = { id, fileName: CONTAINMENT_REHEARSAL_FILE_NAME, mediaType: 'application/json' as const, source: CONTAINMENT_PROPOSAL_REVIEW_TITLE,
    observedAt: null, retainedAt, digestSha256, byteLength: bytes.byteLength };
  let next = addCaseAttachments(record, [attachment], retainedAt);
  next = save(next, { evidencePin: localCaseReviewPin({ title: CONTAINMENT_PROPOSAL_REVIEW_TITLE, reviewedAt: draftAt, reportDigestSha256: digestSha256,
    completeness: 'inconclusive', summary: 'Reviewed proposal.', limitations: [] }) }, retainedAt);
  const proposal: ContainmentProposal = { attachment: { id, digestSha256, byteLength: bytes.byteLength, retainedAt },
    rehearsal: readContainmentRehearsalDocument(JSON.parse(new TextDecoder().decode(bytes))) };
  return { record: next, proposal, pinId: containmentProposalSummaryPin(next, digestSha256)!.id };
}

function transition(record: CaseRecord, hour: number, nextState: string, extra: Record<string, unknown> = {}, minute = 0) {
  // The action bound to the reported page; action order is not significant.
  const action = record.actions.find(item => item.responseObjects?.some(bound => bound.identifier === REPORTED))!;
  return save(record, { actionUpdate: { id: action.id, transition: { nextState, sourceClass: 'analyst', provenance: 'Reviewed manual event', occurredAt: at(hour, minute), ...extra } } }, at(hour, minute));
}

function observe(record: CaseRecord, hour: number, state: CaseObservedEffectState, object: { kind: 'page' | 'hostname'; identifier: string; incidentTargetId: string | null },
  options: { completeness?: 'complete' | 'partial'; conditions?: 'comparable' | 'different' | null; minute?: number } = {}) {
  const when = at(hour, options.minute ?? 0);
  const recheck = object.kind === 'page' && options.conditions !== null ? { recheck: caseRecheckAnswerContext(record.assertions[0]!, options.conditions ?? 'comparable') } : {};
  record = save(record, { evidencePin: { label: `Supplied ${state} observation`, value: `Supplied ${state} observation`, source: 'Selected page observation', field: 'reviewed_page', sourceState: 'reviewed',
    observedAt: when, completeness: options.completeness ?? 'complete', observationHostname: 'shared.example', responseObject: object } }, when);
  return save(record, { observedEffectReview: { state, observedAt: when, evidencePinId: record.evidencePins.at(-1)!.id, completeness: options.completeness ?? 'complete',
    sourceClass: 'analyst', source: 'Analyst compared supplied captures', responseObject: object, ...recheck } }, when);
}

test('a hostname answer cannot stand in for a page recheck, including in older reviews', () => {
  const { record, page } = setup();
  const first = retain(record, page, hostRule, at(1), at(1), 'broad');
  const withQuestion = save(first.record, { assertion: { kind: 'next_step', statement: 'Has the other hostname changed?',
    recheck: { targetHostname: 'other.shared.example', conditions: 'Same view', baselinePinId: null } } }, at(2));
  const generic = caseRecheckAnswerContext(withQuestion.assertions.at(-1)!, 'comparable');
  const manual = { state: 'changed', observedAt: at(3), completeness: 'complete', sourceClass: 'analyst',
    source: 'Supplied observation', responseObject: page } as const;
  assert.throws(() => save(withQuestion, { observedEffectReview: { ...manual, recheck: generic } }, at(3)), /general hostname/);
  const exact = caseRecheckAnswerContext(record.assertions[0]!, 'comparable');
  assert.throws(() => save(first.record, { observedEffectReview: { ...manual, recheck: exact } }, at(3)), /baseline and later evidence/);

  const current = observe(first.record, 3, 'changed', page);
  const assess = (value: CaseRecord) => reviewContainmentOutcome(value, [first.proposal], 'broad', at(4)).targets[0]!;
  assert.equal(assess(current).state, 'later_change_recorded');
  const review = current.observedEffects.reviews[0]!;
  for (const change of [{ recheck: generic, evidencePinId: null }, { evidencePinId: null }, { observedAt: at(2) }]) {
    const old = { ...current, observedEffects: { ...current.observedEffects, reviews: [{ ...review, ...change }] } };
    assert.equal(assess(old).observations[0]?.state, 'conditions_not_comparable');
  }
  const baseline = current.evidencePins.find(pin => pin.id === exact.baselinePinId)!;
  const { observationHostname: _host, ...unscoped } = baseline;
  for (const replacement of [{ ...baseline, observationHostname: 'other.shared.example' }, unscoped,
    { ...baseline, responseObject: { ...page, identifier: 'https://shared.example/other' } }]) {
    const evidencePins = current.evidencePins.map(pin => pin.id === exact.baselinePinId ? replacement : pin);
    assert.equal(assess({ ...current, evidencePins }).observations[0]?.state, 'conditions_not_comparable');
  }
});

test('the same review excludes later exact observations, host context and other proposals from every output', () => {
  const { record, page } = setup();
  const first = retain(record, page, hostRule, at(1), at(1), 'first');
  const later = retain(first.record, page, pathRule, at(3), at(4), 'unpublished');
  const exact = observe(later.record, 5, 'changed', page);
  const both = observe(exact, 6, 'still_observed', { kind: 'hostname', identifier: 'shared.example', incidentTargetId: null });
  const reviewAt = (hour: number) => reviewContainmentOutcome(both, [first.proposal, later.proposal], 'first', at(hour));
  const original = reviewContainmentOutcome(first.record, [first.proposal], 'first', at(2));
  assert.deepEqual(reviewAt(2), original);
  assert.equal(formatContainmentOutcomeReview(reviewAt(2)), formatContainmentOutcomeReview(original));
  assert.deepEqual(reviewAt(4).targets[0]?.otherProposals.map(item => item.attachmentId), ['unpublished']);
  assert.equal(reviewAt(5).targets[0]?.observations[0]?.observedAt, at(5));
  assert.deepEqual(reviewAt(5).targets[0]?.hostObservations, []);
  assert.equal(reviewAt(6).targets[0]?.hostObservations[0]?.observedAt, at(6));
  const enteredLater = structuredClone(both);
  for (const item of enteredLater.observedEffects.reviews) item.createdAt = at(7);
  const excluded = reviewContainmentOutcome(enteredLater, [first.proposal], 'first', at(6)).targets[0]!;
  assert.deepEqual(excluded.observations, []);
  assert.deepEqual(excluded.hostObservations, []);
  const summary = enteredLater.evidencePins.find(pin => pin.id === first.pinId)!;
  summary.createdAt = at(7);
  assert.equal(reviewContainmentOutcome(enteredLater, [first.proposal], 'first', at(6)).proposal.reportLink, 'not_established');
  const futureDraft = { ...first.proposal, rehearsal: { ...first.proposal.rehearsal, generatedAt: at(7) } };
  assert.throws(() => reviewContainmentOutcome(first.record, [futureDraft], 'first', at(2)), /generated after/u);
});

test('retained rehearsals must have a bounded unambiguous selection and agree with its outcomes', () => {
  const { record, page } = setup();
  const draft = previewContainmentRehearsal(record, {
    reportedObjects: [page], protectedReferences: [{ label: 'Support', reference: 'https://shared.example/support' }],
    control: hostRule,
  }, at(1));
  assert.equal(readContainmentRehearsalDocument(draft).result, 'touches_protected_reference');
  const reported = draft.inputs[0]!, protectedPage = draft.inputs[1]!;
  const read = (inputs: typeof draft.inputs) => readContainmentRehearsalDocument({ ...draft, inputs });
  assert.throws(() => read([reported, { ...protectedPage, id: reported.id }]), /unique/u);
  assert.throws(() => read([reported, { ...reported, id: 'reported-2' }]), /unique/u);
  assert.throws(() => read([protectedPage]), /reported object/u);
  assert.throws(() => read(Array.from({ length: 21 }, (_, i) => ({
    ...reported, id: 'input-' + i, objectDigest: 'sha256:' + i.toString(16).padStart(64, '0'),
  }))), /reported object/u);
  assert.throws(() => read([reported, ...Array.from({ length: 21 }, (_, i) => ({ ...protectedPage, id: 'input-' + i }))]), /protected reference/u);
  for (const mismatch of [
    { result: 'distinguishes_selected_inputs' }, { flags: [] }, { counts: { ...draft.counts, protectedMatches: 0 } },
    { inputs: [reported, { ...protectedPage, outcome: 'does_not_match' }] },
  ]) assert.throws(() => readContainmentRehearsalDocument({ ...draft, ...mismatch }), /summary/u);
});

test('only events citing the selected proposal’s review are linked, and only comparable later observations are independent support', () => {
  let { record, page } = setup();
  const first = retain(record, page, hostRule, at(1), at(1), 'broad');
  record = first.record;
  const earlierReview = reviewContainmentOutcome(record, [first.proposal], 'broad', at(1, 30));
  // A complete changed observation with no recorded recheck, after the narrow draft but before it was retained.
  record = observe(record, 2, 'changed', page, { conditions: null, minute: 30 });
  const second = retain(record, page, pathRule, at(2), at(3), 'narrow');
  record = second.record;
  for (const state of ['ready_for_review', 'reviewed', 'authorised']) record = transition(record, 4, state);
  record = transition(record, 4, 'submitted', { evidencePinId: second.pinId, responseObjects: [page] }, 10);
  record = transition(record, 5, 'acknowledged', { sourceClass: 'provider', provenance: 'Operator ticket reply', providerOutcome: 'accepted_for_review', responseObjects: [page], evidencePinId: second.pinId });
  record = observe(record, 6, 'changed', page, { conditions: null });
  const proposals = [first.proposal, second.proposal];
  let review = reviewContainmentOutcome(record, proposals, 'narrow', at(6, 30));
  const target = review.targets[0]!;
  assert.equal(review.proposal.reportLink, 'review_summary_pin');
  assert.equal(review.proposal.retainedAt, at(3));
  assert.deepEqual(target.reports.map(item => item.category), ['delivery_recorded', 'acknowledgement']);
  assert.deepEqual(target.observations.map(item => item.state), ['before_proposal_retained', 'conditions_not_recorded']);
  assert.equal(target.state, 'acknowledged_only');
  assert.deepEqual(target.otherProposals.map(item => item.attachmentId), ['broad']);

  record = observe(record, 7, 'unavailable', page, { completeness: 'partial' });
  record = observe(record, 8, 'changed', page, { conditions: 'different' });
  record = observe(record, 9, 'changed', { kind: 'hostname', identifier: 'shared.example', incidentTargetId: null });
  record = transition(record, 11, 'terminal', { sourceClass: 'provider', provenance: 'Operator change record', providerOutcome: 'provider_reports_resolved', responseObjects: [page], evidencePinId: second.pinId });
  review = reviewContainmentOutcome(record, proposals, 'narrow', at(11, 30));
  assert.equal(review.targets[0]?.state, 'reported_not_independently_observed');
  assert.deepEqual(review.targets[0]?.observations.slice(2).map(item => item.state), ['before_reported_action', 'before_reported_action']);
  assert.equal(review.targets[0]?.hostObservations.length, 1);
  record = observe(record, 12, 'not_reproduced', page);
  record = observe(record, 30, 'still_observed', page);
  review = reviewContainmentOutcome(record, proposals, 'narrow', at(13));
  assert.equal(review.targets[0]?.state, 'later_change_recorded');
  assert.equal(review.targets[0]?.observations.at(-1)?.state, 'change_recorded');
  assert.ok(!JSON.stringify(review).includes(at(30)));
  assert.ok(!formatContainmentOutcomeReview(review).includes(at(30)));
  assert.match(formatContainmentOutcomeReview(review), /cause not established/u);
  assert.equal(review.caseStatusChanged, false);

  // The earlier proposal keeps its own review: the narrow proposal’s events are context, never taken over.
  const broad = reviewContainmentOutcome(record, proposals, 'broad', at(13));
  assert.equal(broad.targets[0]?.reports.length, 0);
  assert.equal(broad.targets[0]?.contextReports.length, 3);
  assert.deepEqual(broad.targets[0]?.otherProposals.map(item => item.attachmentId), ['narrow']);
  const replay = reviewContainmentOutcome(first.record, [first.proposal], 'broad', at(1, 30));
  assert.deepEqual(replay, earlierReview);
});

test('same-time proposals, unscoped history, contrary outcomes and missing review provenance stay unlinked', () => {
  let { record, page } = setup();
  for (const state of ['ready_for_review', 'reviewed', 'authorised', 'submitted']) record = transition(record, 1, state);
  record = transition(record, 2, 'acknowledged', { sourceClass: 'provider', provenance: 'Historical reply', providerOutcome: 'accepted_for_review' });
  // A historical event recorded before object scope existed: the action is bound now, the event never was.
  record = structuredClone(record);
  delete (record.actions[0]!.history.at(-1) as { responseObjects?: unknown }).responseObjects;
  const one = retain(record, page, pathRule, at(3), at(3), 'one');
  const two = retain(one.record, page, hostRule, at(3), at(3), 'two');
  record = two.record;
  record = transition(record, 4, 'acknowledged', { sourceClass: 'provider', provenance: 'Reply citing the first proposal', objectOutcome: 'restored',
    providerOutcome: 'provider_reports_resolved', responseObjects: [page], evidencePinId: one.pinId });
  const proposals = [one.proposal, two.proposal];
  const first = reviewContainmentOutcome(record, proposals, 'one', at(5));
  assert.equal(first.targets[0]?.unscopedReports, 1, 'the historical event keeps its absent scope');
  assert.deepEqual(first.targets[0]?.reports.map(item => item.category), ['other_report']);
  assert.equal(first.targets[0]?.state, 'unassessed');
  const second = reviewContainmentOutcome(record, proposals, 'two', at(5));
  assert.equal(second.targets[0]?.reports.length, 0);
  assert.deepEqual(second.targets[0]?.contextReports.map(item => item.category), ['delivery_recorded', 'other_report']);
  assert.equal(second.targets[0]?.state, 'no_linked_evidence');

  const withoutSummary = { ...record, evidencePins: record.evidencePins.filter(pin => pin.id !== one.pinId) };
  const files = containmentProposalFiles(withoutSummary);
  assert.deepEqual(files.reviewed.map(file => file.id), ['two']);
  assert.equal(files.withoutReview, 1);
  const duplicate = record.evidencePins.find(pin => pin.id === one.pinId)!;
  const ambiguous = containmentProposalFiles({ ...record, evidencePins: [...record.evidencePins, { ...duplicate, id: 'copy' }] });
  assert.deepEqual(ambiguous.reviewed.map(file => file.id), ['two']);
  assert.equal(ambiguous.withoutReview, 1);
  const unlinked = reviewContainmentOutcome(withoutSummary, proposals, 'one', at(5));
  assert.equal(unlinked.proposal.reportLink, 'not_established');
  assert.equal(unlinked.targets[0]?.reports.length, 0);
  assert.throws(() => reviewContainmentOutcome(record, [{ ...one.proposal, attachment: { ...one.proposal.attachment, byteLength: 1 } }, two.proposal], 'one', at(5)), /changed or is no longer retained/u);
  assert.throws(() => reviewContainmentOutcome(record, proposals, 'one', at(2)), /retained after this review time/u);
  assert.throws(() => reviewContainmentOutcome(record, [{ ...one.proposal, rehearsal: { ...one.proposal.rehearsal, caseId: 'other' } }], 'one', at(5)), /another Case/u);
  assert.throws(() => reviewContainmentOutcome(record, proposals, 'missing', at(5)), /Select one/u);
});

test('a report recorded after the review time is outside the as-of result and cannot stale an eligible observation', () => {
  let { record, page } = setup();
  const OTHER = 'https://shared.example/login/other';
  record = save(record, { incidentTarget: OTHER }, at(0));
  const other: Page = { kind: 'page', identifier: OTHER, incidentTargetId: record.workflowMetadata!.incidentTargets.find(target => target.url === OTHER)!.id };
  record = save(record, { action: { type: 'defensive_control', recipient: 'Internal network operations', contactSource: 'Analyst reviewed internal route', responseObjects: [other] } }, at(0));
  const only = retain(record, [page, other], pathRule, at(1), at(1), 'only');
  record = only.record;
  for (const state of ['ready_for_review', 'reviewed', 'authorised', 'submitted']) record = transition(record, 2, state);
  record = observe(record, 5, 'not_reproduced', page);
  record = transition(record, 7, 'terminal', { sourceClass: 'provider', provenance: 'Operator change record', providerOutcome: 'provider_reports_resolved', responseObjects: [page], evidencePinId: only.pinId });
  // One later event for the other object only, on its own action.
  const second = record.actions.find(action => action.responseObjects?.some(bound => bound.identifier === OTHER))!;
  for (const state of ['ready_for_review', 'reviewed', 'authorised']) record = save(record, { actionUpdate: { id: second.id, transition: { nextState: state, sourceClass: 'analyst', provenance: 'Reviewed manual event', occurredAt: at(2) } } }, at(2));
  record = save(record, { actionUpdate: { id: second.id, transition: { nextState: 'submitted', sourceClass: 'analyst', provenance: 'Reviewed manual event', occurredAt: at(8), responseObjects: [other], evidencePinId: only.pinId } } }, at(8));
  const asOfSix = reviewContainmentOutcome(record, [only.proposal], 'only', at(6));
  // Targets follow the proposal's input order: the reported page, then the other object.
  assert.deepEqual(asOfSix.targets.map(target => [target.inputId, target.reportsAfterReviewTime]), [['reported-1', 1], ['reported-2', 1]],
    'each later event counts only under its own object');
  assert.equal(asOfSix.targets[0]?.state, 'later_change_recorded');
  assert.equal(asOfSix.targets[0]?.reportsAfterReviewTime, 1);
  assert.equal(asOfSix.targets[0]?.reports.some(item => item.category === 'configured_action_reported'), false);
  assert.equal(asOfSix.targets[0]?.observations.at(-1)?.state, 'change_recorded');
  // At the report's own time it is in scope, and the earlier observation precedes it.
  const asOfSeven = reviewContainmentOutcome(record, [only.proposal], 'only', at(7));
  assert.deepEqual(asOfSeven.targets.map(target => target.reportsAfterReviewTime), [0, 1]);
  assert.equal(asOfSeven.targets[0]?.observations.at(-1)?.state, 'before_reported_action');
  assert.equal(asOfSeven.targets[0]?.state, 'reported_not_independently_observed');
});
