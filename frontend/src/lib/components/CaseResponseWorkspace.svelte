<script lang="ts">
  import { tick, type ComponentProps, type Snippet } from 'svelte';
  import { caseInvestigationContext } from '../../../../packages/cases/case-incident-context.mts';
  import { caseTypeSummary } from '../../../../packages/cases/case-type-presentation.mts';
  import { dispositionLabel } from '../../../../packages/cases/case-record-decisions.mts';
  import { editCase, importCaseReviewReturn, type CaseRecord } from '../cases.ts';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import { failedLocalMutationOutcome } from '#lib/local-mutation-outcome.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { initialHandoffStage } from '#lib/analysis/case-handoff-stage.ts';
  import { buildCaseResponseProgress } from '#lib/analysis/case-response-progress.ts';
  import CaseObservationStage from '#lib/components/CaseObservationStage.svelte';
  import CaseAssessmentStage from '#lib/components/CaseAssessmentStage.svelte';
  import CaseHistoryStage from '#lib/components/CaseHistoryStage.svelte';
  import CaseActionStage from '#lib/components/CaseActionStage.svelte';
  import CaseOutcomeStage from '#lib/components/CaseOutcomeStage.svelte';
  import CaseMessageIntake from './CaseMessageIntake.svelte';
  import { containmentProposalFiles } from '../../../../packages/cases/case-containment-proposal.mts';
  import { caseRecordedDeliveries } from '../../../../packages/cases/case-delivery-comparison.mts';
  import CaseToolDisclosure from './CaseToolDisclosure.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import CaseContextReviewEntry from './CaseContextReviewEntry.svelte';
  import CaseAttachments from '#lib/components/CaseAttachments.svelte';
  import CaseWorkflowDetails from '#lib/components/CaseWorkflowDetails.svelte';
  import CaseTitleForm from '#lib/components/CaseTitleForm.svelte';
  import CaseDecisionOverview from '#lib/components/CaseDecisionOverview.svelte';
  import CaseCompletionReview from '#lib/components/CaseCompletionReview.svelte';
  import CaseResponseQueue from '#lib/components/CaseResponseQueue.svelte';
  import type { CaseReviewReturn as ReviewReturn } from '../../../../packages/cases/case-review-return.mts';
  import CaseResponsePacketWorkspace from '#lib/components/CaseResponsePacketWorkspace.svelte';
  import {
    CASE_STAGE_SECTION,
    caseHasResponseWork,
    caseWorkspaceHref,
    type CaseWorkspaceSection,
    type CaseResponsePresentation,
    type CaseResponseStage,
    type CaseResponseStageId,
  } from '#lib/analysis/case-response-stage.ts';
  import '#lib/components/case-response-stage.css';
  import type { CaseDraftReceipt } from '../../../../packages/contracts/case-drafts.mts';

  let {
    record,
    onsaved,
    oncommitted,
    onmessage,
    sectionId,
    advancedInitially = false,
    activeSection,
    selectSection,
    onopennote,
    sourcePinTarget = null,
    summary,
    evidence,
    history,
    exports,
  }: {
    record: CaseRecord;
    onsaved: () => void | Promise<void>;
    oncommitted: (cases: CaseRecord[]) => void;
    onmessage: (message: string) => void;
    sectionId?: string;
    advancedInitially?: boolean;
    activeSection: CaseWorkspaceSection;
    selectSection: (section: CaseWorkspaceSection) => void | Promise<void>;
    onopennote: (origin: HTMLElement, view: 'editor' | 'saved') => void | Promise<void>;
    sourcePinTarget?: Readonly<{ anchorId: string; pinId: string }> | null;
    summary: Snippet;
    evidence: Snippet;
    history: Snippet;
    exports: Snippet;
  } = $props();
  // Closure checks wait until the Case has work or leaves New, so a new Case starts with its first step.
  const caseHasWork = $derived(caseHasResponseWork(record));
  const caseHasStarted = $derived(record.status !== 'new' || caseHasWork);

  let presentationMode = $state<CaseResponsePresentation>('quick');
  $effect(() => { if (advancedInitially) presentationMode = 'advanced'; });

  let mutationBusy = $state(false);
  let attachments = $state<ReturnType<typeof CaseAttachments>>();
  let actionStage = $state<ReturnType<typeof CaseActionStage>>();
  let packetWorkspace = $state<ReturnType<typeof CaseResponsePacketWorkspace>>();
  let outcomeStage = $state<ReturnType<typeof CaseOutcomeStage>>();
  const investigationContext = $derived(caseInvestigationContext(record));
  const reviewNow = $derived(new Date($reviewClock).toISOString());
  // CaseWorkspace keys the whole detail by Case ID. Once opened, a section
  // stays mounted for this Case, including across history navigation.
  let visited = $state<Partial<Record<CaseWorkspaceSection, boolean>>>({});
  $effect(() => { visited[activeSection] = true; });
  const proposals = $derived(containmentProposalFiles(record));
  let comparing = $state(false);
  let reviewHeading = $state<HTMLHeadingElement>();
  let editedHandoff = $state.raw<CaseResponseStage | null>(null);
  const evidenceHandoffStage = $derived(editedHandoff ?? initialHandoffStage(record, reviewNow));
  const progress = $derived(buildCaseResponseProgress(record, evidenceHandoffStage, reviewNow));
  const actionSummary = $derived(progress.actionSummary);
  const evidenceLinkedDecisionCount = $derived(progress.evidenceLinkedDecisionCount);
  // Until a decision rests on saved evidence, closure guidance stays available but folded.
  const caseInIntake = $derived(!evidenceLinkedDecisionCount && !record.actions.length && !record.closures.records.length);
  const currentResponseStage = $derived(progress.currentStage);

  function updateEvidenceHandoffStage(stage: CaseResponseStage): void {
    editedHandoff = stage;
  }

  function countLabel(count: number, singular: string, plural = `${singular}s`): string {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  function prunedNote(pruned: number): string {
    return pruned ? ` Pruned ${pruned} old evidence snapshot${pruned === 1 ? '' : 's'} to stay within storage.` : '';
  }

  async function reconcileCommitted(
    committed: Awaited<ReturnType<typeof editCase>>,
    success: string,
  ): Promise<void> {
    try {
      await onsaved();
    } catch {
      try {
        oncommitted(committed.cases);
      } catch {
        onmessage(`${success} The change was saved, but cases could not be reread or reconciled in the current view. Reload before recording another response.${prunedNote(committed.pruned)}`);
        return;
      }
      onmessage(`${success} The change was saved, but cases could not be reread. The complete committed case snapshot is shown locally; reload to retry the workspace read.${prunedNote(committed.pruned)}`);
      return;
    }
    onmessage(`${success}${prunedNote(committed.pruned)}`);
  }

  async function persist(
    patch: Parameters<typeof editCase>[1],
    success: string,
    focusFallback: (() => HTMLElement | null) | null = null,
    draft?: CaseDraftReceipt,
  ): Promise<boolean> {
    return persistOperation(() => editCase(record.id, patch, draft), success, focusFallback, { recoveryOwnsFailure: Boolean(draft) });
  }

  async function persistReviewReturn(preview: ReviewReturn, keys: readonly string[], focus: () => HTMLElement | null): Promise<boolean> {
    return persistOperation(() => importCaseReviewReturn(preview, keys), 'Added the selected review entries.', focus);
  }

  async function persistOperation(
    operation: () => ReturnType<typeof editCase>,
    success: string,
    focusFallback: (() => HTMLElement | null) | null,
    { recoveryOwnsFailure = false, onFailure = onmessage }: { recoveryOwnsFailure?: boolean; onFailure?: (message: string) => void } = {},
  ): Promise<boolean> {
    if (mutationBusy) return false;
    const focusTarget = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    mutationBusy = true;
    try {
      let committed: Awaited<ReturnType<typeof editCase>>;
      try {
        committed = await operation();
      } catch (cause) {
        onFailure(cause instanceof Error ? cause.message : 'Could not update the case response record.');
        if (recoveryOwnsFailure && failedLocalMutationOutcome(cause) === 'unknown') throw cause;
        return false;
      }
      await reconcileCommitted(committed, success);
      return true;
    } finally {
      mutationBusy = false;
      await tick();
      const activeTarget = document.activeElement;
      const focusWasDisplaced = activeTarget === null
        || activeTarget === document.body
        || activeTarget === document.documentElement;
      if (activeTarget === focusTarget || focusWasDisplaced) {
        const restoreTarget = focusFallback?.() ?? (focusTarget?.isConnected ? focusTarget : null);
        if (restoreTarget?.isConnected && !restoreTarget.matches(':disabled')) {
          restoreTarget.focus({ preventScroll: true });
        }
      }
    }
  }

  async function openFiles(origin: HTMLElement) {
    await selectSection('evidence');
    await tick();
    if (activeSection === 'evidence') attachments?.openFiles(origin);
  }

  export function nextStage() { return currentResponseStage; }

  export async function openStage(stage: CaseResponseStageId | 'questions') {
    const section = stage === 'questions' ? 'assessment' : CASE_STAGE_SECTION[stage];
    if (stage === 'questions') presentationMode = 'advanced';
    await selectSection(section);
    await tick();
    if (activeSection !== section) return;
    const targets: Record<CaseResponseStageId | 'questions', string> = {
      observation: `case-response-observation-${record.id}`,
      assessment: `case-response-assessment-${record.id}`,
      questions: `case-response-assessment-assertions-${record.id}`,
      response_decision: `case-response-decision-${record.id}`,
      outcome_tracking: `case-response-outcome-${record.id}`,
      evidence_handoff: `case-response-preflight-${record.id}`,
    };
    const target = document.getElementById(targets[stage]) as HTMLDetailsElement | null;
    if (!target) return;
    target.open = true;
    const heading = target.querySelector<HTMLElement>(':scope > summary');
    heading?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    heading?.focus({ preventScroll: true });
  }

  export async function openAdvancedStage(stage: CaseResponseStageId) {
    presentationMode = 'advanced';
    await openStage(stage);
  }

  async function openQueuedAction(id: string) {
    if (!await actionStage?.selectReceipt(id)) return;
    presentationMode = 'quick';
    await openStage('response_decision');
    if (activeSection === 'response') document.getElementById(`case-response-decision-${record.id}`)
      ?.querySelector<HTMLElement>('form[aria-label="Record response event"] :is(input,select,button):not(:disabled)')?.focus();
  }

  /** Opens the existing correction form at the delivery that the analyst chose. */
  async function prepareCorrection(actionId: string, eventId: string) {
    // The response section is first rendered when it opens, so its form does not exist before that.
    await openStage('response_decision');
    if (activeSection !== 'response' || !actionStage) {
      onmessage('Response could not be opened, so no correction was prepared. Nothing was changed.');
      return;
    }
    if (!await actionStage.prepareCorrection(actionId, eventId)) {
      onmessage('The correction form still holds entries that could not be kept for recovery. Review that form before preparing another correction.');
    }
    await tick();
    if (activeSection === 'response') actionStage?.showCorrection();
  }

  async function openQueuedRecheck(id: string, object = '') {
    if (!await outcomeStage?.selectQuestion(id, object)) return;
    presentationMode = 'quick';
    await openStage('outcome_tracking');
    if (activeSection === 'response') document.getElementById(`case-response-outcome-${record.id}`)
      ?.querySelector<HTMLElement>('form[data-recovery-form="observed-effect"] select')?.focus();
  }

  /** Follows a link to one saved question. The form keeps an unfinished entry instead of replacing it. */
  export async function openRecheckQuestion(id: string) {
    await openStage('outcome_tracking');
    if (activeSection === 'response') await openQueuedRecheck(id);
  }

  async function openQueuedQuestion(id: string) {
    presentationMode = 'quick';
    await openStage('outcome_tracking');
    if (activeSection === 'response') await outcomeStage?.showQuestion(id);
  }

  async function openQueuedClosure() {
    presentationMode = 'quick';
    await openStage('outcome_tracking');
  }

  async function openRequestedEvidence(actionId: string, requestId: string) {
    presentationMode = 'quick';
    await openStage('response_decision');
    if (activeSection === 'response') await actionStage?.selectEvidenceRequest(actionId, requestId);
  }

  async function preparePacketDeliveryRecord(exported: Parameters<ComponentProps<typeof CaseResponsePacketWorkspace>['onpacketexported']>[0]) {
    const action = record.actions.find((item) => item.id === exported.actionId);
    if (record.id !== exported.caseId || !action || !actionStage || JSON.stringify(action) !== exported.actionSignature || JSON.stringify(record) !== exported.responseContext) {
      onmessage('The packet was exported, but its Case action has changed or is no longer available. Review and export the current packet before recording delivery.');
      return;
    }
    if (!await actionStage.prepareDeliveryRecord(action.id, exported.digestSha256, exported.packetReceipt, exported.actionSignature, exported.responseContext)) {
      onmessage('The packet was exported, but the current receipt draft could not be confirmed for recovery. Keep this form open and review its recovery status before preparing another receipt.');
      return;
    }
    presentationMode = 'quick';
    await selectSection('response');
    await tick();
    if (activeSection !== 'response') {
      onmessage('The delivery draft was saved, but Response could not be opened. Open that section to review the retained draft; do not repeat the export.');
      return;
    }
    document.getElementById(`quick-action-advance-${record.id}`)?.focus({ preventScroll: true });
    onmessage(action.state === 'authorised'
      ? 'Prepared the delivery record with the exported packet digest. Select Mark sent only after actual delivery.'
      : `Selected the packet action and prepared its export digest. Its current state is ${action.state.replaceAll('_', ' ')}; complete each review state only after it occurs.`);
  }
</script>

<section id={sectionId || `case-response-${record.id}`} class="response-workspace" aria-labelledby={`response-title-${record.id}`} tabindex="-1">
  <h2 id={`response-title-${record.id}`} class="visually-hidden">Case evidence, reasoning and actions</h2>
  <div class="presentation-switch" role="group" aria-label="Case response presentation" hidden={activeSection === 'summary' || activeSection === 'history'}>
    <button type="button" aria-pressed={presentationMode === 'quick'} onclick={() => presentationMode = 'quick'}>Essentials</button>
    <button type="button" aria-pressed={presentationMode === 'advanced'} onclick={() => presentationMode = 'advanced'}>All tools</button>
  </div>
  <div class="case-section" role="group" hidden={activeSection !== 'summary'} aria-label="Case summary">
  {#if !caseHasWork}
    <div role="group" aria-label="Retained Case records">
      <section class="case-intro" aria-label={record.notes.length ? 'Saved local notes' : 'Start this Case'}>
        {#if record.notes.length}
          <h3>{countLabel(record.notes.length, 'local note')} saved</h3>
          <p>No Lookup snapshot attached to this Case.</p>
        {:else}
          <h3>Start with a note or evidence</h3>
          <p>Record what you know, keep an original file or pin an observation.</p>
        {/if}
        <div class="case-summary-actions">
          {#if record.notes.length}
            <button class="btn" type="button" onclick={(event) => void onopennote(event.currentTarget, 'saved')}>Review saved notes</button>
          {:else}
            <button class="btn" type="button" onclick={(event) => void onopennote(event.currentTarget, 'editor')}>Record a note without collecting</button>
          {/if}
          <button class="btn" type="button" onclick={(event) => void openFiles(event.currentTarget)}>Attach original files</button>
          <button class="btn" type="button" onclick={() => void openStage('observation')}>Record an observation</button>
        </div>
        {#if record.manualTrail.length}
          <a class="text-link" href={caseWorkspaceHref(record.id, 'history')}>Review {countLabel(record.manualTrail.length, 'manual step')}</a>
        {/if}
      </section>
    </div>
  {/if}
  {#if investigationContext}
    <dl class="case-context" aria-label="Current Case context">
      <div class="context-objective"><dt>Objective</dt><dd>{investigationContext.objective}</dd></div>
      <div><dt>Incident URL</dt><dd>{investigationContext.urlRetention === 'exact' ? investigationContext.incidentUrl : `${investigationContext.incidentUrl} (origin only)`}</dd></div>
      <div><dt>Disposition</dt><dd>{dispositionLabel(record.disposition)}</dd></div>
      <div><dt>Evidence</dt><dd>{evidenceLinkedDecisionCount ? `${evidenceLinkedDecisionCount} linked conclusion${evidenceLinkedDecisionCount === 1 ? '' : 's'}` : 'Conclusion link needed'}</dd></div>
      <div><dt>Next action</dt><dd>{currentResponseStage?.label ?? 'Review Case'}</dd></div>
    </dl>
  {/if}
  {#if caseHasWork}<CaseDecisionOverview {record} {selectSection} onrequest={openRequestedEvidence} />{/if}
  {#if actionSummary.total}
    <div class="action-summary" role="group" aria-label="Case action outcome summary">
      <span><strong>{actionSummary.active}</strong> active</span>
      <span><strong>{actionSummary.drafting}</strong> drafting</span>
      <span><strong>{actionSummary.readyForReview}</strong> ready</span>
      <span><strong>{actionSummary.reviewed}</strong> reviewed</span>
      <span><strong>{actionSummary.authorised}</strong> authorised</span>
      <span><strong>{actionSummary.submitted}</strong> submitted</span>
      <span><strong>{actionSummary.acknowledged}</strong> acknowledged</span>
      <span><strong>{actionSummary.terminal}</strong> terminal</span>
      <span class={{ attention: actionSummary.overdue > 0 }}><strong>{actionSummary.overdue}</strong> overdue</span>
      <span class={{ attention: actionSummary.followUpDue > 0 }}><strong>{actionSummary.followUpDue}</strong> follow-up due</span>
    </div>
  {/if}

    {#if caseHasWork}
    <div class="summary-links" role="group" aria-label="Retained Case records">
      {#each [
        { section: 'evidence', label: 'Evidence', detail: `${countLabel(record.evidenceHistory.length, 'snapshot')} · ${countLabel(record.evidencePins.length, 'pin')} · ${countLabel(record.sightings.length, 'sighting')}${record.attachments?.length ? ` · ${countLabel(record.attachments.length, 'file')}` : ''}` },
        { section: 'assessment', label: 'Assessment', detail: `${countLabel(record.decisions.length, 'decision')} · ${countLabel(record.assertions.length, 'assertion')}` },
        { section: 'response', label: 'Response', detail: `${countLabel(record.actions.length, 'action')} · ${countLabel(actionSummary.followUpDue, 'follow-up')} due` },
        { section: 'history', label: 'History', detail: `${countLabel(record.notes.length, 'note')} · ${countLabel(record.manualTrail.length, 'manual step')}` },
      ] as item}
        <a href={caseWorkspaceHref(record.id, item.section as CaseWorkspaceSection)} onclick={(event) => {
          if (handlesLocalLink(event)) { event.preventDefault(); void selectSection(item.section as CaseWorkspaceSection); }
        }}><strong>{item.label}</strong><span>{item.detail}</span></a>
      {/each}
    </div>
    {/if}
    <div class="summary-rows">
    {#if caseHasStarted}<CaseCompletionReview {record} {selectSection} visible={activeSection === 'summary'} intake={caseInIntake} />{/if}
    <details class="summary-editor">
      <summary>Classification and incident links <span>{caseTypeSummary(record)}</span></summary>
      <CaseWorkflowDetails {record} {onsaved} {oncommitted} {onmessage} />
    </details>
    <CaseTitleForm {record} {mutationBusy} {persist} />
    {@render summary()}
    </div>
  </div>

  <div class={['response-stages', { 'quick-workspace': presentationMode === 'quick' }]}>
    {#key record.id}
      <div class="case-section" role="group" hidden={activeSection !== 'evidence'} aria-label="Case evidence">
        {#if activeSection === 'evidence' || visited.evidence}
          {@render evidence()}
          <CaseObservationStage {record} {mutationBusy} {persist} {sourcePinTarget} mode={presentationMode} />
          <CaseAttachments bind:this={attachments} {record} {mutationBusy} {persistOperation} {onmessage} />
          <CaseMessageIntake {record} {mutationBusy} {persistOperation} />
          <CaseContextReviewEntry {record} {mutationBusy} {persistOperation} />
          <DeferredSurface load={() => import('./CaseRenderedCapture.svelte')}
            loadingLabel="Opening capture review…" unavailableLabel="The capture review could not be opened. Your Case has not changed."
            props={{ record, visible: activeSection === 'evidence', persist, exactIncidentUrl: investigationContext?.urlRetention === 'exact' ? investigationContext.incidentUrl : null, persistOperation, mutationBusy, onmessage }} />
        {/if}
      </div>
      <div class="case-section" role="group" hidden={activeSection !== 'assessment'} aria-label="Case assessment workspace">
        {#if activeSection === 'assessment' || visited.assessment}
            <CaseAssessmentStage allowCheckpointPin {record} {mutationBusy} {persist} {onmessage} mode={presentationMode} onpreparecorrection={prepareCorrection} />
        {/if}
      </div>
      <div class="case-section" role="group" hidden={activeSection !== 'response'} aria-label="Case response workspace">
        {#if activeSection === 'response' || visited.response}
          <CaseResponseQueue {record} {mutationBusy} onaction={openQueuedAction} onrecheck={openQueuedRecheck} onquestion={openQueuedQuestion} onclosure={openQueuedClosure} onrequest={openRequestedEvidence} />
          <CaseToolDisclosure kind="rehearsal" label="Rehearse a proposed containment control">
            {#snippet children(toggle)}
              <DeferredSurface load={() => import('./CaseContainmentRehearsal.svelte')}
                loadingLabel="Opening control rehearsal…" unavailableLabel="The control rehearsal could not be opened. Your Case has not changed."
                props={{ record, mutationBusy, persistOperation, toggle }} />
            {/snippet}
          </CaseToolDisclosure>
          <CaseToolDisclosure kind="identity" label="Account and device recovery">
            <DeferredSurface load={() => import('./CaseIdentityReview.svelte')}
              loadingLabel="Opening identity review…" unavailableLabel="The identity review could not be opened. Your Case has not changed."
              props={{ record, mutationBusy, persist, persistOperation }} />
          </CaseToolDisclosure>
          <CaseActionStage bind:this={actionStage} {record} {mutationBusy} {persist} mode={presentationMode} onadvanced={() => void openAdvancedStage('response_decision')}
            oncomparedelivery={(key, origin) => void packetWorkspace?.openComparisonForDelivery(key, origin)} />
          <CaseResponsePacketWorkspace
            bind:this={packetWorkspace}
            {record}
            visible={activeSection === 'response'}
            {onmessage}
            onstagechange={updateEvidenceHandoffStage}
            onpacketexported={preparePacketDeliveryRecord}
          />

          <CaseOutcomeStage bind:this={outcomeStage} {record} {mutationBusy} {persist} mode={presentationMode} />
          <CaseToolDisclosure kind="outcome" label={`Review a containment outcome independently · ${countLabel(proposals.reviewed.length, 'reviewed proposal')}`}>
            {#snippet children(toggle)}
              <DeferredSurface load={() => import('./CaseContainmentOutcomeReview.svelte')}
                loadingLabel="Opening control outcomes…" unavailableLabel="The control outcomes could not be opened. Your Case has not changed."
                props={{ record, mutationBusy, persistOperation, toggle, proposals }} />
            {/snippet}
          </CaseToolDisclosure>
          {@render exports()}
          <section class="case-response-stage review-return" aria-labelledby={`case-review-heading-${record.id}`}>
            <h3 id={`case-review-heading-${record.id}`} tabindex="-1" bind:this={reviewHeading}>Review with another analyst</h3>
            <details ontoggle={event => comparing = event.currentTarget.open}>
              <summary>Compare Case exports or response packets</summary>
              {#if comparing}
                <DeferredSurface load={() => import('./CaseHandoffComparison.svelte')}
                  loadingLabel="Opening comparison…" unavailableLabel="The comparison could not be opened. Your Case has not changed."
                  props={{ caseId: record.id, domain: record.domain, deliveries: caseRecordedDeliveries(record) }} />
              {/if}
            </details>
            <CaseToolDisclosure kind="sharing" label="Share a copy or review returned entries">
              {#if reviewHeading}
                <DeferredSurface load={() => import('./CaseReviewReturn.svelte')}
                  loadingLabel="Opening returned review…" unavailableLabel="The returned review could not be opened. Your Case has not changed."
                  props={{ record, mutationBusy, persist: persistReviewReturn, heading: reviewHeading }} />
              {/if}
            </CaseToolDisclosure>
          </section>
        {/if}
      </div>
      <div class="case-section" role="group" hidden={activeSection !== 'history'} aria-label="Case history">
        {#if activeSection === 'history' || visited.history}
            {@render history()}
            <CaseToolDisclosure kind="fields" label="Explain a registration date, registrar or nameserver difference">
              <DeferredSurface load={() => import('./RegistrationFieldHistory.svelte')}
                loadingLabel="Opening field history…" unavailableLabel="The field history could not be opened. Your Case has not changed."
                props={{ record }} />
            </CaseToolDisclosure>
            <CaseHistoryStage {record} {mutationBusy} {persist} />
        {/if}
      </div>
    {/key}
  </div>
</section>

<style>
  .review-return { border-top: 1px solid var(--border); padding-top: 16px; }
  .review-return h3 { margin: 0; overflow-wrap: anywhere; }
  .response-workspace, .response-stages, .case-section { display: grid; gap: 16px; min-width: 0; }
  .response-workspace { padding-block: 16px; }
  .case-section[hidden], .presentation-switch[hidden] { display: none; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .presentation-switch { display:flex; flex-wrap:wrap; justify-self:start; gap:2px; padding:2px; border-radius:var(--radius-sm); background:var(--panel-raised); }
  .presentation-switch button { min-height:44px; padding:6px 12px; border:1px solid transparent; border-radius:var(--radius-sm); background:none; color:var(--muted); cursor:pointer; font:650 var(--text-xs) var(--font-sans); }
  .presentation-switch button:hover { color:var(--text); }
  .presentation-switch button[aria-pressed='true'] { border-color:var(--interface-accent); color:var(--text); background:var(--selection-surface); }
  .case-context { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px 20px; margin: 0; padding-block: 12px; border-block: 1px solid var(--border); }
  .case-context > div { min-width: 0; }
  .case-context .context-objective { grid-column: 1/-1; }
  .case-context dt { color: var(--muted); font-size: var(--text-xs); }
  .case-context dd { margin: 4px 0 0; font-size: var(--text-sm); line-height: 1.5; overflow-wrap: anywhere; }
  .action-summary { display: flex; flex-wrap: wrap; gap: 6px 12px; }
  .action-summary span { color: var(--muted); font-size: var(--text-xs); }
  .action-summary strong { color: var(--text); }
  .action-summary .attention, .action-summary .attention strong { color: var(--amber); }
  .summary-links { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr)); gap:0 var(--space-4); border-top:1px solid var(--border); }
  .summary-links a { display:flex; flex-wrap:wrap; align-items:baseline; gap:3px 12px; min-height:44px; padding:12px 4px; border-bottom:1px solid var(--border); text-decoration:none; min-width:0; font-size:var(--text-sm); }
  .summary-links strong { flex:0 0 6rem; }
  .summary-links a:is(:hover,:focus-visible) strong { text-decoration:underline; text-underline-offset:.18em; }
  .summary-links a:hover { background: var(--panel-raised); }
  .summary-links span { color: var(--muted); font-size: var(--text-xs); overflow-wrap: anywhere; }
  .summary-rows { display: grid; min-width: 0; border-top: 1px solid var(--border); }
  .summary-rows > :global(details) { display: block; min-width: 0; margin: 0; padding: 0; border: 0; border-bottom: 1px solid var(--border); }
  .summary-rows > :global(details > summary) { min-height: 44px; padding: 10px 0; align-content: center; cursor: pointer; font: 600 var(--text-sm)/1.5 var(--font-sans); overflow-wrap: anywhere; }
  .summary-rows > :global(details[open]) { padding-bottom: 14px; }
  .summary-editor > summary > span { margin-left: 10px; color: var(--muted); font-size: var(--text-xs); font-weight: 400; }
  .case-intro { display:grid; justify-items:start; gap:6px; padding-block:4px; min-width:0; }
  .case-intro h3,.case-intro p { margin:0; }
  .case-intro p { color:var(--muted); font-size:var(--text-sm); line-height:1.5; }
  .case-summary-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:6px; }
  .case-summary-actions .btn { min-height:44px; }
  @media (max-width: 480px) {
    .case-summary-actions,.case-summary-actions .btn { width:100%; }
    .case-context { grid-template-columns: minmax(0,1fr); }
    .summary-links { grid-template-columns: minmax(0,1fr); }
  }
</style>
