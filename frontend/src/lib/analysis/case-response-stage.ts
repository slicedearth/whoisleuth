import type { CaseRecord } from './case-model.ts';
import type { CaseResponseMutation } from '../../../../packages/cases/case-record-contracts.mts';
import type { CaseDraftReceipt } from '../../../../packages/contracts/case-drafts.mts';
import type { InfrastructureSourcePin } from '../../../../packages/investigation/investigation-projection.mts';

export const CASE_RESPONSE_STAGE_DEFINITIONS = Object.freeze({
  observation: Object.freeze({ number: 1, label: 'Observation' }),
  assessment: Object.freeze({ number: 2, label: 'Assessment' }),
  response_decision: Object.freeze({ number: 3, label: 'Response decision' }),
  evidence_handoff: Object.freeze({ number: 4, label: 'Evidence handoff' }),
  outcome_tracking: Object.freeze({ number: 5, label: 'Outcome tracking' }),
} as const);

export type CaseResponseStageId = keyof typeof CASE_RESPONSE_STAGE_DEFINITIONS;

export type CaseResponseStage = Readonly<{
  id: CaseResponseStageId;
  number: number;
  label: string;
  status: 'complete' | 'in_progress' | 'not_started' | 'attention';
  summary: string;
  nextRequirement: string;
}>;
export type CaseResponsePresentation = 'quick' | 'advanced';

export const CASE_WORKSPACE_SECTIONS = Object.freeze([
  { id: 'summary', label: 'Summary' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'assessment', label: 'Assessment' },
  { id: 'response', label: 'Response' },
  { id: 'history', label: 'History' },
] as const);
export type CaseWorkspaceSection = typeof CASE_WORKSPACE_SECTIONS[number]['id'];

export const CASE_STAGE_SECTION: Readonly<Record<CaseResponseStageId, CaseWorkspaceSection>> = {
  observation: 'evidence',
  assessment: 'assessment',
  response_decision: 'response',
  evidence_handoff: 'response',
  outcome_tracking: 'response',
};

export function caseWorkspaceSection(url: Readonly<Pick<URL, 'hash'>> & { searchParams: Pick<URLSearchParams, 'get'> }): CaseWorkspaceSection {
  const section = url.searchParams.get('section');
  const recognised = CASE_WORKSPACE_SECTIONS.find((item) => item.id === section);
  if (recognised) return recognised.id;
  if (url.hash.startsWith('#case-response-observation-')) return 'evidence';
  if (url.hash.startsWith('#case-response-assessment-')) return 'assessment';
  return url.searchParams.get('response') === '1' || url.hash.startsWith('#case-response-') ? 'response' : 'summary';
}

export function caseWorkspaceHref(id: string, section: CaseWorkspaceSection = 'summary'): string {
  const params = new URLSearchParams({ case: id });
  if (section !== 'summary') params.set('section', section);
  return `/cases?${params}`;
}

export function caseHasResponseWork(record: CaseRecord): boolean {
  return record.evidencePins.length > 0 || record.evidenceHistory.length > 0 || record.sightings.length > 0
    || record.decisions.length > 0 || record.assertions.length > 0 || record.actions.length > 0
    || (record.attachments?.length ?? 0) > 0;
}

export function caseSavedNotesAnchor(caseId: string): string {
  return `case-saved-notes-${caseId}`;
}

export function caseSavedNotesHref(caseId: string): string {
  return `${caseWorkspaceHref(caseId, 'history')}#${caseSavedNotesAnchor(caseId)}`;
}

const CASE_SOURCE_PIN_PREFIX = 'case-source-pin-';

export function caseSourcePinAnchor(navigationId: string): string {
  return `${CASE_SOURCE_PIN_PREFIX}${navigationId}`;
}

export function caseSourcePinNavigationId(hash: string): string | null {
  if (!hash.startsWith(`#${CASE_SOURCE_PIN_PREFIX}`)) return null;
  const id = hash.slice(CASE_SOURCE_PIN_PREFIX.length + 1);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id) ? id : null;
}

export function retainedCaseSourcePinId(record: Pick<CaseRecord, 'id' | 'evidencePins'>, source: InfrastructureSourcePin | null): string | null {
  if (!source || source.caseId !== record.id) return null;
  const pins = record.evidencePins.filter(pin => pin.id === source.pinId);
  return pins.length === 1 && pins[0]?.infrastructureObservation?.id === source.snapshotId ? source.pinId : null;
}

export function caseNoticeIntakeId(caseId: string): string {
  return `case-response-observation-notice-${caseId}`;
}

export function caseDeliveryNoticeHref(caseId: string, actionId: string, eventId: string): string {
  return `${caseWorkspaceHref(caseId, 'evidence')}#${caseNoticeIntakeId(caseId)}:${encodeURIComponent(actionId)}:${encodeURIComponent(eventId)}`;
}

export function caseNoticeIntakeRequest(hash: string, caseId: string) {
  const anchorId = caseNoticeIntakeId(caseId);
  const prefix = `#${anchorId}:`;
  if (!hash.startsWith(prefix)) return null;
  const match = /^([A-Za-z0-9_-]{1,64}):([A-Za-z0-9_-]{1,64})$/u.exec(hash.slice(prefix.length, prefix.length + 130));
  return { anchorId, selection: match ? { actionId: match[1]!, eventId: match[2]! } : null };
}

/** Opens the recheck form with one saved question chosen. It records nothing. */
export function caseRecheckQuestionHref(caseId: string, questionId: string): string {
  return `${caseWorkspaceHref(caseId, 'response')}#case-response-outcome-${caseId}:${encodeURIComponent(questionId)}`;
}

export function caseRecheckQuestionRequest(hash: string, caseId: string): string | null {
  const prefix = `#case-response-outcome-${caseId}:`;
  return hash.startsWith(prefix) ? /^[A-Za-z0-9_-]{1,64}$/u.exec(hash.slice(prefix.length, prefix.length + 65))?.[0] ?? null : null;
}

export function caseRecordedDeliveryPrefix(caseId: string): string {
  return `case-response-delivery-${caseId}:`;
}

export function caseRecordedDeliveryAnchor(caseId: string, actionId: string, eventId: string): string {
  // Retained action and event identifiers cannot contain the separator.
  return `${caseRecordedDeliveryPrefix(caseId)}${actionId}:${eventId}`;
}

export function caseRecordedDeliveryHref(caseId: string, actionId: string, eventId: string): string {
  return `${caseWorkspaceHref(caseId, 'response')}#${caseRecordedDeliveryAnchor(caseId, actionId, eventId)}`;
}

export function caseObjectReturnAnchor(caseId: string, closureId: string): string {
  return `case-response-return-${caseId}-${closureId}`;
}

export type PersistCaseResponse = (
  patch: CaseResponseMutation,
  success: string,
  focusFallback?: (() => HTMLElement | null) | null,
  draft?: CaseDraftReceipt,
) => Promise<boolean>;

export type PersistCaseOperation = (
  operation: () => Promise<{ record: CaseRecord; cases: CaseRecord[]; pruned: number }>,
  success: string,
  focusFallback: (() => HTMLElement | null) | null,
  options?: { onFailure?: (message: string) => void },
) => Promise<boolean>;
