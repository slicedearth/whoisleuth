import type { LookupConclusionEvidenceSelection } from './lookup-case-controller.ts';
import type { LookupCaseState } from './lookup-case-workspace.ts';
import type { caseInvestigationContext } from '../../../../packages/cases/case-incident-context.mts';

/** Temporary form values only. These never enter session recovery or exports. */
export function createLookupCaseDraft() {
  return {
    conclusionRationale: '',
    conclusionEvidence: [] as LookupConclusionEvidenceSelection[],
    contextObjective: '',
    retainExactIncidentUrl: false,
    appliedContextKey: '',
    incidentTitle: '',
    recheckDraftEdited: false,
  };
}
export type LookupCaseDraft = ReturnType<typeof createLookupCaseDraft>;

/** Selecting a Case clears its form, but keeps the independent new-incident title. */
export function resetLookupCaseDraft(draft: LookupCaseDraft): LookupCaseDraft {
  return { ...createLookupCaseDraft(), incidentTitle: draft.incidentTitle };
}

/** The context form before any edit. Keeping an exact URL is a choice about that URL, so another one starts unticked. */
export function lookupCaseContextDefaults(retained: ReturnType<typeof caseInvestigationContext>, incidentUrl: string) {
  return {
    contextObjective: retained?.objective ?? '',
    retainExactIncidentUrl: retained?.urlRetention === 'exact' && retained.incidentUrl === incidentUrl,
  };
}

/** A recheck replaces the whole result, so it also discards the title typed for a separate incident. */
export function recheckDiscardsLookupCaseEdits(...form: Parameters<typeof hasLookupCaseDraftEdits>): boolean {
  return Boolean(form[0].incidentTitle.trim()) || hasLookupCaseDraftEdits(...form);
}

export function hasLookupCaseDraftEdits(
  draft: LookupCaseDraft,
  state: Pick<LookupCaseState, 'note' | 'record' | 'disposition' | 'reviewReason'>,
  retained: ReturnType<typeof caseInvestigationContext>,
  incidentUrl: string,
): boolean {
  const context = lookupCaseContextDefaults(retained, incidentUrl);
  return Boolean(
    state.note ||
    draft.conclusionRationale ||
    draft.conclusionEvidence.length ||
    draft.recheckDraftEdited ||
    draft.contextObjective !== context.contextObjective ||
    draft.retainExactIncidentUrl !== context.retainExactIncidentUrl ||
    (state.record &&
      (state.disposition !== state.record.disposition ||
        state.reviewReason !== (state.record.reviewReasonCode ?? ''))),
  );
}
