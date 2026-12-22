// Derived local comparison of one selected reviewed proposal, the reports that
// were explicitly linked to it and later comparable observations of its exact
// objects. It reads the retained Case only: it never changes action, assertion
// or closure state, and never sends, applies or schedules a control.
import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseAttachment } from './case-attachment-model.mts';
import type { CaseActionTransitionEvent, CaseObservedEffectReview } from './case-response-records.mts';
import { containmentProposalSummaryPin } from './case-containment-proposal.mts';
import { caseIncidentObjects } from './case-object-coverage.mts';
import { sameCaseResponseObject, type CaseResponseObject } from './case-response-object.mts';
import { isCaseDeliveryEvent } from './case-packet-correction.mts';
import { comparableEffectPin } from './case-response-outcomes.mts';
import { escapeCaseMarkdownInline } from './case-markdown.mts';
import {
  CONTAINMENT_CONTROL_LAYERS,
  CONTAINMENT_REHEARSAL_RESULT_LABELS,
  containmentObjectKey,
  type RetainedContainmentRehearsal,
} from './case-containment-rehearsal.mts';
import { iso } from '../evidence/artifact-structure.mts';
import { sha256IdentityHex } from '../evidence/record-identity.mts';

export const CONTAINMENT_OUTCOME_REVIEW_SCHEMA = 'whoisleuth.containment-outcome-review';
export const CONTAINMENT_OUTCOME_REVIEW_VERSION = 1;
export const CONTAINMENT_OUTCOME_REVIEW_FILE_NAME = 'containment-outcome-review.json';
export { CONTAINMENT_PROPOSAL_REVIEW_TITLE, containmentProposalSummaryPin } from './case-containment-proposal.mts';
export const MAX_OUTCOME_REVIEW_PROPOSALS = 12;
export const MAX_OUTCOME_REVIEW_BYTES = 128 * 1024;

export type ContainmentProposal = Readonly<{
  attachment: Pick<CaseAttachment, 'id' | 'digestSha256' | 'byteLength' | 'retainedAt'>;
  rehearsal: RetainedContainmentRehearsal;
}>;

export const OUTCOME_REPORT_CATEGORIES = Object.freeze({
  delivery_recorded: 'Request delivery recorded',
  acknowledgement: 'Acknowledgement only',
  configured_action_reported: 'Containing action reported',
  other_report: 'Other or contrary recorded response',
});
export type OutcomeReportCategory = keyof typeof OUTCOME_REPORT_CATEGORIES;
export const OUTCOME_OBSERVATION_STATES = Object.freeze({
  change_recorded: 'Later comparable observation recorded a change or non-reproduction',
  still_observed: 'Later comparable observation still recorded the object',
  partial: 'Partial or unavailable observation',
  conditions_not_recorded: 'No recorded recheck conditions; not assessed',
  conditions_not_comparable: 'Recheck conditions or exact-object evidence could not be matched',
  before_proposal_retained: 'Stale: measured before this proposal was retained',
  before_reported_action: 'Stale: measured before the linked reported action',
});
export type OutcomeObservationState = keyof typeof OUTCOME_OBSERVATION_STATES;
export const OUTCOME_TARGET_STATES = Object.freeze({
  later_change_recorded: 'Later comparable observation recorded a change (cause not established)',
  still_observed: 'Still observed in a later comparable observation',
  reported_not_independently_observed: 'Linked report only; no later comparable observation',
  acknowledged_only: 'Linked acknowledgement only',
  unassessed: 'Only stale, partial or unqualified evidence',
  no_linked_evidence: 'No linked report or eligible observation',
  object_not_retained: 'Object no longer retained in this Case',
});
export type OutcomeTargetState = keyof typeof OUTCOME_TARGET_STATES;

// Outcomes consistent with the proposed containment. Restoration, dispute,
// warnings and transfers are recorded responses, not a reported containing action.
const CONTAINING_OBJECT_OUTCOMES = new Set(['removed', 'restricted', 'suspended', 'delisted']);
const CONTAINING_PROVIDER_OUTCOMES = new Set(['provider_reports_resolved', 'partially_remediated']);

function digestText(value: string): string {
  return `sha256:${sha256IdentityHex(new TextEncoder().encode(value))}`;
}

function hostOf(object: CaseResponseObject): string {
  return object.kind === 'domain' || object.kind === 'hostname' ? object.identifier : new URL(object.identifier).hostname;
}

function reportCategory(event: CaseActionTransitionEvent): OutcomeReportCategory {
  if (isCaseDeliveryEvent(event)) return 'delivery_recorded';
  if ((event.objectOutcome && CONTAINING_OBJECT_OUTCOMES.has(event.objectOutcome))
    || (!event.objectOutcome && event.providerOutcome && CONTAINING_PROVIDER_OUTCOMES.has(event.providerOutcome))) return 'configured_action_reported';
  if (event.nextState === 'acknowledged' && !event.objectOutcome
    && (!event.providerOutcome || event.providerOutcome === 'accepted_for_review')) return 'acknowledgement';
  return 'other_report';
}

const time = (value: string) => Date.parse(value);

/**
 * Compare one explicitly selected reviewed proposal with reports linked to its
 * own review record and later comparable observations of its exact objects.
 * Other retained proposals are context only: they never take over a report or
 * an observation, and chronology alone never links a report to a proposal.
 */
export function reviewContainmentOutcome(record: CaseRecord, proposals: readonly ContainmentProposal[], selectedAttachmentId: string, generatedAt: string) {
  iso(generatedAt, 'Outcome review time');
  if (!proposals.length || proposals.length > MAX_OUTCOME_REVIEW_PROPOSALS) throw new TypeError(`Select from 1 to ${MAX_OUTCOME_REVIEW_PROPOSALS} retained proposals.`);
  for (const proposal of proposals) if (proposal.rehearsal.caseId !== record.id || proposal.rehearsal.domain !== record.domain)
    throw new TypeError('A retained proposal belongs to another Case. It was not compared.');
  const selected = proposals.filter(proposal => proposal.attachment.id === selectedAttachmentId);
  if (selected.length !== 1) throw new TypeError('Select one retained reviewed proposal.');
  const proposal = selected[0]!;
  const current = (record.attachments ?? []).filter(item => item.id === proposal.attachment.id);
  if (current.length !== 1 || current[0]!.digestSha256 !== proposal.attachment.digestSha256 || current[0]!.byteLength !== proposal.attachment.byteLength
    || current[0]!.retainedAt !== proposal.attachment.retainedAt) throw new TypeError('The selected proposal file changed or is no longer retained. Read the retained proposals again.');
  const retainedAt = proposal.attachment.retainedAt;
  if (time(retainedAt) > time(generatedAt)) throw new TypeError('The selected proposal was retained after this review time.');
  if (time(proposal.rehearsal.generatedAt) > time(retainedAt)) throw new TypeError('The selected rehearsal was generated after the proposal was retained.');
  const cutoff = time(generatedAt);
  const evidencePins = record.evidencePins.filter(pin => time(pin.createdAt) <= cutoff
    && (!pin.observedAt || time(pin.observedAt) <= cutoff));
  const summaryPin = containmentProposalSummaryPin({ evidencePins }, proposal.attachment.digestSha256);
  const objects = caseIncidentObjects(record).map(item => item.object);
  const others = proposals.filter(item => item !== proposal && time(item.attachment.retainedAt) <= cutoff
    && time(item.rehearsal.generatedAt) <= time(item.attachment.retainedAt));
  const reviews = (record.observedEffects?.reviews ?? []).filter(review =>
    time(review.observedAt) <= cutoff && time(review.createdAt) <= cutoff);
  const targets = proposal.rehearsal.inputs.filter(input => input.role === 'reported').map(input => {
    const object = objects.find(candidate => digestText(containmentObjectKey(candidate)) === input.objectDigest) ?? null;
    const otherProposals = others.filter(item => item.rehearsal.inputs.some(other => other.objectDigest === input.objectDigest))
      .map(item => ({ attachmentId: item.attachment.id, retainedAt: item.attachment.retainedAt, controlDigest: item.rehearsal.control.digest }));
    if (!object) return { inputId: input.id, objectDigest: input.objectDigest!, object: null, plannedOutcome: input.outcome, reports: [], contextReports: [],
      unscopedReports: 0, reportsAfterReviewTime: 0, observations: [], hostObservations: [], otherProposals, state: 'object_not_retained' as OutcomeTargetState };
    const scoped: { event: CaseActionTransitionEvent; actionId: string }[] = [];
    let unscopedReports = 0, reportsAfterReviewTime = 0;
    for (const action of record.actions) for (const event of action.history) {
      const relevant = isCaseDeliveryEvent(event) || event.nextState === 'acknowledged' || event.providerOutcome || event.objectOutcome;
      if (!relevant) continue;
      const afterReview = time(event.occurredAt) > cutoff;
      // Only the event's own recorded scope counts; the action's current scope is mutable.
      if (!event.responseObjects) {
        if (!afterReview && action.responseObjects?.some(bound => sameCaseResponseObject(bound, object))) unscopedReports++;
        continue;
      }
      if (!event.responseObjects.some(bound => sameCaseResponseObject(bound, object))) continue;
      // As-of cutoff: a later event for this exact object is outside the result and only counted.
      if (afterReview) { reportsAfterReviewTime++; continue; }
      scoped.push({ event, actionId: action.id });
    }
    const describeReport = ({ event, actionId }: { event: CaseActionTransitionEvent; actionId: string }) => ({
      actionId, eventId: event.id, occurredAt: event.occurredAt, sourceClass: event.sourceClass, category: reportCategory(event),
      providerOutcome: event.providerOutcome, objectOutcome: event.objectOutcome ?? null, nextState: event.nextState,
    });
    const byTime = <T extends { occurredAt: string; eventId: string }>(items: T[]) => items.sort((left, right) => time(left.occurredAt) - time(right.occurredAt) || (left.eventId < right.eventId ? -1 : 1));
    const linked = summaryPin ? scoped.filter(({ event }) => event.evidencePinId === summaryPin.id && time(event.occurredAt) >= time(retainedAt)) : [];
    const reports = byTime(linked.map(describeReport));
    const contextReports = byTime(scoped.filter(item => !linked.includes(item)).map(describeReport));
    const latestConfiguredAt = reports.filter(report => report.category === 'configured_action_reported').at(-1)?.occurredAt ?? null;
    const host = hostOf(object);
    const describeObservation = (review: CaseObservedEffectReview) => {
      let state: OutcomeObservationState;
      if (time(review.observedAt) <= time(retainedAt)) state = 'before_proposal_retained';
      else if (latestConfiguredAt && time(review.observedAt) <= time(latestConfiguredAt)) state = 'before_reported_action';
      else if (!review.recheck) state = 'conditions_not_recorded';
      else if (review.recheck.conditionsMatch !== 'comparable') state = 'conditions_not_comparable';
      else if (review.completeness !== 'complete' || review.state === 'not_checked' || review.state === 'unavailable') state = 'partial';
      else if (!comparableEffectPin(review, evidencePins)) state = 'conditions_not_comparable';
      else state = review.state === 'still_observed' ? 'still_observed' : 'change_recorded';
      return { reviewId: review.id, observedAt: review.observedAt, sourceClass: review.sourceClass, recordedState: review.state,
        completeness: review.completeness, conditions: review.recheck?.conditionsMatch ?? 'not_recorded', state };
    };
    const byObserved = <T extends { observedAt: string; reviewId: string }>(items: T[]) => items.sort((left, right) => time(left.observedAt) - time(right.observedAt) || (left.reviewId < right.reviewId ? -1 : 1));
    const observations = byObserved(reviews.filter(review => review.responseObject && sameCaseResponseObject(review.responseObject, object)).map(describeObservation));
    // Host-level observations stay separate context; they never stand in for an exact URL object.
    const hostObservations = byObserved(reviews.filter(review => review.responseObject && review.responseObject.kind !== object.kind
      && (review.responseObject.kind === 'domain' || review.responseObject.kind === 'hostname') && review.responseObject.identifier === host)
      .map(review => ({ reviewId: review.id, observedAt: review.observedAt, recordedState: review.state, completeness: review.completeness })));
    const eligible = observations.filter(item => item.state === 'change_recorded' || item.state === 'still_observed');
    const latestEligible = eligible.filter(item => item.observedAt === eligible.at(-1)?.observedAt);
    let state: OutcomeTargetState;
    if (latestEligible.length) {
      state = latestEligible.every(item => item.state === 'change_recorded') ? 'later_change_recorded' : 'still_observed';
    } else if (reports.some(report => report.category === 'configured_action_reported')) {
      state = 'reported_not_independently_observed';
    } else if (reports.some(report => report.category === 'acknowledgement')) {
      state = 'acknowledged_only';
    } else {
      state = observations.length || reports.length ? 'unassessed' : 'no_linked_evidence';
    }
    return { inputId: input.id, objectDigest: input.objectDigest!, object, plannedOutcome: input.outcome, reports, contextReports, unscopedReports,
      reportsAfterReviewTime, observations, hostObservations, otherProposals, state };
  });
  const count = (state: OutcomeTargetState) => targets.filter(target => target.state === state).length;
  const report = {
    schema: CONTAINMENT_OUTCOME_REVIEW_SCHEMA,
    version: CONTAINMENT_OUTCOME_REVIEW_VERSION,
    generatedAt,
    case: { id: record.id, domain: record.domain, recordedStatus: record.status },
    proposal: {
      attachmentId: proposal.attachment.id, digestSha256: proposal.attachment.digestSha256, byteLength: proposal.attachment.byteLength,
      retainedAt, draftGeneratedAt: proposal.rehearsal.generatedAt, reviewSummaryPinId: summaryPin?.id ?? null,
      reportLink: summaryPin ? 'review_summary_pin' as const : 'not_established' as const,
      controlDigest: proposal.rehearsal.control.digest, layer: proposal.rehearsal.control.layer,
      scope: proposal.rehearsal.control.scope, rehearsalResult: proposal.rehearsal.result,
    },
    targets: targets.map(({ object, ...target }) => ({ ...target, objectKind: object?.kind ?? null, host: object ? hostOf(object) : null })),
    counts: {
      targets: targets.length,
      laterChangeRecorded: count('later_change_recorded'), stillObserved: count('still_observed'),
      reportedNotIndependentlyObserved: count('reported_not_independently_observed'), acknowledgedOnly: count('acknowledged_only'),
      unassessed: count('unassessed'), noLinkedEvidence: count('no_linked_evidence'), objectNotRetained: count('object_not_retained'),
    },
    caseStatusChanged: false as const,
    actionsPerformed: false as const,
    limitations: [
      'Only action events whose own recorded scope names the exact object and which cite this proposal’s retained review summary are linked. Other scoped events are context; unscoped events are counted but not associated.',
      'A recorded delivery, an acknowledgement and a reported containing action are claims. None closes the Case, proves enforcement or establishes what caused a change.',
      'Independent support needs a complete observation of the same exact object, with comparable recorded recheck conditions, measured after the proposal was retained and after any linked containing-action report, and no later than this review.',
      'A later change or non-reproduction applies to the observed object and time only. Host-level observations of a URL object are shown separately and are not assessed.',
      'Other retained proposals naming the same object are context. They do not take over reports or observations, and this review never rewrites an earlier proposal or review.',
    ],
  };
  if (new TextEncoder().encode(JSON.stringify(report)).byteLength > MAX_OUTCOME_REVIEW_BYTES) throw new TypeError('The outcome review exceeds 128 KiB. Nothing was omitted silently.');
  return report;
}

export type ContainmentOutcomeReview = ReturnType<typeof reviewContainmentOutcome>;

export function formatContainmentOutcomeReview(review: ContainmentOutcomeReview): string {
  const escape = escapeCaseMarkdownInline;
  const layer = review.proposal.layer ? CONTAINMENT_CONTROL_LAYERS[review.proposal.layer].label : 'Unsupported or unreadable rule';
  const lines = [
    '# Containment outcome review', '',
    `Case: ${escape(review.case.domain)} · ${escape(review.case.id)} · recorded status ${escape(review.case.recordedStatus)} (unchanged)`,
    `Proposal: ${escape(review.proposal.digestSha256)} · retained ${review.proposal.retainedAt} · ${escape(layer)} · ${escape(review.proposal.scope ?? 'unread scope')} · ${CONTAINMENT_REHEARSAL_RESULT_LABELS[review.proposal.rehearsalResult]}`,
    `Report link: ${review.proposal.reportLink === 'review_summary_pin' ? 'events citing this proposal’s review summary' : 'not established; no review summary for this file'}`,
    `Generated ${review.generatedAt} · no actions performed`,
  ];
  for (const target of review.targets) {
    lines.push('', `## ${escape(target.objectKind ?? 'object')} on ${escape(target.host ?? 'unretained object')} (${target.inputId})`, '',
      `State: ${OUTCOME_TARGET_STATES[target.state]}`);
    for (const category of Object.keys(OUTCOME_REPORT_CATEGORIES) as OutcomeReportCategory[]) {
      const items = target.reports.filter(item => item.category === category);
      lines.push(`- Linked ${OUTCOME_REPORT_CATEGORIES[category].toLowerCase()}: ${items.length ? items.map(item => `${item.occurredAt} (${item.sourceClass}, ${escape(item.objectOutcome ?? item.providerOutcome ?? item.nextState)})`).join('; ') : 'none'}`);
    }
    if (target.contextReports.length) lines.push(`- Context only, not linked to this proposal: ${target.contextReports.length} scoped event(s)`);
    if (target.unscopedReports) lines.push(`- Not associated: ${target.unscopedReports} event(s) without recorded object scope`);
    if (target.reportsAfterReviewTime) lines.push(`- Outside this review: ${target.reportsAfterReviewTime} event(s) recorded after the review time`);
    for (const item of target.observations) lines.push(`- Observation ${item.observedAt}: ${OUTCOME_OBSERVATION_STATES[item.state]} (${item.recordedState}, ${item.completeness}, conditions ${item.conditions.replaceAll('_', ' ')})`);
    if (!target.observations.length) lines.push('- No observation of this exact object by the review time.');
    for (const item of target.hostObservations) lines.push(`- Host-level context ${item.observedAt}: ${item.recordedState}, not assessed for this URL object`);
    if (target.otherProposals.length) lines.push(`- Other retained proposals also name this object: ${target.otherProposals.map(item => `${escape(item.attachmentId)} (retained ${item.retainedAt})`).join('; ')}`);
  }
  lines.push('', '## Boundaries', '', ...review.limitations.map(value => `- ${value}`));
  return `${lines.join('\n')}\n`;
}
