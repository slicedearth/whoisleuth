import { createCase, updateCase } from '../packages/cases/case-record-operations.mts';
import { caseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';
import type { CaseRecord } from '../packages/cases/case-record-contracts.mts';
import type { CaseObservedEffectState } from '../packages/cases/case-response-records.mts';

export function postClosureFixture() {
  const first = '2026-09-01T10:00:00.000Z', absentAt = '2026-09-02T10:00:00.000Z';
  const returnAt = '2026-09-04T10:00:00.000Z', closureTime = '2026-09-03T10:00:00.000Z';
  const url = 'https://incident.example/offer';
  let record = createCase({ domain: 'incident.example', incidentTarget: url }, first);
  const responseObject = { kind: 'page' as const, identifier: url, incidentTargetId: record.workflowMetadata!.incidentTargets[0]!.id };
  const otherUrl = 'https://incident.example/other';
  record = updateCase([record], record.id, { incidentTarget: otherUrl }, first).record;
  const otherObject = { kind: 'page' as const, identifier: otherUrl, incidentTargetId: record.workflowMetadata!.incidentTargets.find(target => target.url === otherUrl)!.id };
  const save = (current: CaseRecord, patch: Parameters<typeof updateCase>[2], at: string) => updateCase([current], current.id, patch, at).record;
  const addPin = (current: CaseRecord, at: string, label: string, object = responseObject, completeness = 'complete') => save(current, { evidencePin: {
    label, value: label, source: 'Selected page observation', field: 'reviewed_offer', sourceState: 'reviewed',
    observedAt: at, completeness, observationHostname: 'incident.example', responseObject: object,
  } }, at);
  record = addPin(record, first, 'Original condition observed');
  record = save(record, { assertion: { kind: 'next_step', statement: 'Does the same offer appear?',
    recheck: { targetHostname: 'incident.example', conditions: 'Same unauthenticated page view', baselinePinId: record.evidencePins[0]!.id, responseObject },
  } }, first);
  const answer = caseRecheckAnswerContext(record.assertions[0]!, 'comparable');
  function review(current: CaseRecord, at: string, state: CaseObservedEffectState, options: { comparable?: boolean; completeness?: string; other?: boolean } = {}) {
    const object = options.other ? otherObject : responseObject;
    const { completeness = 'complete' } = options;
    current = addPin(current, at, `Supplied ${state.replaceAll('_', ' ')} observation`, object, completeness);
    return save(current, { observedEffectReview: {
      state, observedAt: at, evidencePinId: current.evidencePins.at(-1)!.id, completeness, sourceClass: 'analyst', source: 'Analyst compared supplied captures',
      responseObject: object, ...(options.other ? {} : { recheck: { ...answer, conditionsMatch: options.comparable === false ? 'different' : 'comparable' } }),
    } }, at);
  }
  const absent = review(record, absentAt, 'not_reproduced');
  const closed = save(absent, { closure: { reason: 'independently_not_reproduced', summary: 'Offer not reproduced in a comparable observation.',
    observedEffectReviewId: absent.observedEffects.reviews.at(-1)!.id, responseObject } }, closureTime);
  return { closed, returned: review(closed, returnAt, 'still_observed'), returnAt, responseObject, review };
}
