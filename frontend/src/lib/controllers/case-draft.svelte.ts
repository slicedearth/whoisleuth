import { getContext, onMount, setContext, tick } from 'svelte';
import { restoreSubmittedFocus } from './submitted-draft.ts';
import { readBrowserLocalData, subscribeBrowserLocalData, updateBrowserLocalDataCollections } from '../browser-local-data-service.ts';
import type { CaseDraftFields } from '../../../../packages/contracts/case-drafts.mts';
import type { PersistCaseResponse } from '../analysis/case-response-stage.ts';
import { createCaseDraftRecovery, restoreCaseDraftFields, INITIAL_CASE_DRAFT_RECOVERY_STATE, type CaseDraftRecoveryState, type DraftStorage } from './case-draft-recovery.ts';
import { setCaseDraftUnprotected } from './case-draft-state.ts';
export { hasUnprotectedCaseDrafts } from './case-draft-state.ts';

const documentDraftStorage = Symbol('document-case-drafts');
/** A component subtree can rehearse the real forms without opening saved work. */
export function provideDocumentCaseDraftStorage(storage: DraftStorage): void {
  setContext(documentDraftStorage, storage);
}

const stageDrafts = Symbol('case-stage-drafts');
/** Lets a collapsible editor section know that one of its own forms holds unfinished entries. Call before creating its drafts. */
export function trackStageDrafts(): { readonly unfinished: boolean } {
  let forms = $state.raw<ReadonlySet<string>>(new Set());
  setContext(stageDrafts, (form: string, unfinished: boolean) => {
    if (forms.has(form) === unfinished) return;
    const next = new Set(forms);
    if (unfinished) next.add(form); else next.delete(form);
    forms = next;
  });
  return { get unfinished() { return forms.size > 0; } };
}

/** File selections and pixel edits remain in memory until an explicit save. */
export function trackTransientCaseDraft(dirty: () => boolean): void {
  const owner = {};
  $effect(() => {
    setCaseDraftUnprotected(owner, dirty());
    return () => { setCaseDraftUnprotected(owner, false); };
  });
}
export type CaseDraftValues<T extends CaseDraftFields> = {
  [K in keyof T]: T[K] extends boolean ? boolean : T[K];
};

/** Form defaults own scalar types; the one relation-list form declares its row shape. */
export function createCaseDraft<T extends CaseDraftFields>(
  caseId: () => string, form: string, initial: T,
  objectLists: Partial<Record<keyof T, Record<string, string>>> = {},
  onInvalidate: () => void = () => {},
) {
  // A checkbox default selects its initial value, not its only permitted value.
  const defaults = structuredClone(initial) as CaseDraftValues<T>;
  let value = $state<CaseDraftValues<T>>(structuredClone(defaults));
  let state = $state<CaseDraftRecoveryState>(INITIAL_CASE_DRAFT_RECOVERY_STATE);
  const transient = getContext<DraftStorage | undefined>(documentDraftStorage);
  const retention = transient ? 'document' as const : 'workspace' as const;
  const reportUnfinished = getContext<((form: string, unfinished: boolean) => void) | undefined>(stageDrafts);
  const owner = {};
  const recoveryCaseId = caseId();
  const recovery = createCaseDraftRecovery({
    caseId: recoveryCaseId, form,
    readFields: () => $state.snapshot(value) as CaseDraftValues<T>,
    restoreFields: fields => { value = restoreCaseDraftFields(fields, defaults, objectLists); },
    resetFields: () => { value = structuredClone(defaults); },
    retention,
    onInvalidate,
    storage: transient ?? {
      read: () => readBrowserLocalData('case_drafts'),
      update: async change => {
        await updateBrowserLocalDataCollections(['cases', 'case_drafts'], documents => {
          if (!documents.cases.some(record => record.id === caseId())) throw new Error('This Case was deleted. Its recovery drafts cannot be saved.');
          return { documents: { ...documents, case_drafts: change(documents.case_drafts) }, result: undefined };
        });
      },
    },
    notify: (next, unsafe) => {
      state = next;
      reportUnfinished?.(form, next.edited || next.candidates.length > 0);
      setCaseDraftUnprotected(owner, unsafe && !transient,
        next.status === 'unknown' ? { caseId: recoveryCaseId, form } : undefined);
    },
  });
  onMount(() => {
    void recovery.refresh();
    const unsubscribe = transient ? () => {} : subscribeBrowserLocalData('case_drafts', () => { void recovery.refresh(); });
    return () => { unsubscribe(); recovery.destroy(); setCaseDraftUnprotected(owner, false); };
  });
  return {
    form, retention,
    get value() { return value; }, get state() { return state; },
    ...recovery,
    persist: async (persist: PersistCaseResponse, ...args: Parameters<PersistCaseResponse>) => {
      const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const saved = await recovery.submit(receipt => persist(args[0], args[1], args[2], receipt));
      await tick();
      restoreSubmittedFocus(origin, args[2]?.() ?? origin, origin?.closest('form'));
      return saved;
    },
  };
}
