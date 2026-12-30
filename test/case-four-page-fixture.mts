import { createCase, updateCase } from '../packages/cases/case-model.mts';
import { buildCaseObjectResults } from '../packages/cases/case-object-results.mts';
import { caseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';

export const DAY = 86_400_000, START = Date.parse('2026-09-01T10:00:00.000Z');
export const at = (day: number) => new Date(START + day * DAY).toISOString();
const NAMES = ['one', 'two', 'three', 'four'] as const;

/** One report covers four pages on the same hostname; each page has its own baseline and question. */
export function fourPages() {
  let record = createCase({ domain: 'reported.example' }, at(0));
  const change = (patch: Parameters<typeof updateCase>[2], when: string) => (record = updateCase([record], record.id, patch, when).record);
  for (const name of NAMES) change({ incidentTarget: `https://reported.example/${name}` }, at(0));
  const objects = record.workflowMetadata!.incidentTargets.map(target => ({ kind: 'page' as const, identifier: target.url, incidentTargetId: target.id }));
  change({ action: { type: 'network_hosting_report', recipient: 'Example hosting desk', contactSource: 'Reviewed fixture route', responseObjects: objects } }, at(0));
  for (const object of objects) {
    change({ evidencePin: { label: 'Reported page', value: 'Observed', source: 'Manual review', sourceState: 'reviewed', observedAt: at(0),
      completeness: 'complete', observationHostname: 'reported.example', responseObject: object } }, at(0));
    change({ assertion: { kind: 'next_step', statement: `Is ${object.identifier} still served?`, state: 'open', recheck: {
      targetHostname: 'reported.example', baselinePinId: record.evidencePins.at(-1)!.id, conditions: 'Same signed-out desktop view', responseObject: object } } }, at(0));
  }
  const answer = (index: number, state: string, day: number, extra: Record<string, unknown> = {}) => {
    const completeness = state === 'unavailable' ? 'partial' : 'complete';
    change({ evidencePin: { label: `Check ${index + 1}`, value: state, source: 'Manual review', sourceState: 'reviewed', observedAt: at(day),
      completeness, observationHostname: 'reported.example', responseObject: objects[index] } }, at(day));
    return change({ observedEffectReview: { state, observedAt: at(day), sourceClass: 'analyst', source: `Check ${index + 1}`,
      completeness, responseObject: objects[index], evidencePinId: record.evidencePins.at(-1)!.id,
      recheck: caseRecheckAnswerContext(record.assertions[index]!, 'comparable'), ...extra } }, at(day));
  };
  const row = (object: typeof objects[number], now: string) => buildCaseObjectResults(record, now).objects.find(item => item.object.identifier === object.identifier)!;
  return { get record() { return record; }, objects, change, answer, row };
}
