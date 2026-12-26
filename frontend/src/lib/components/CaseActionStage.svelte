<script lang="ts">
  import CaseRouteGuidance from './CaseRouteGuidance.svelte';
  import { tick, untrack } from 'svelte';
  import {
    CASE_ACTION_EVENT_SOURCE_CLASSES,
    CASE_ACTION_STATES,
    CASE_ACTION_TYPES,
    CASE_PROVIDER_OUTCOMES,
  } from '../../../../packages/cases/case-response-records.mts';
  import type { CaseRecord, CaseActionRecord, CaseActionState } from '../cases.ts';
  import { isLegalCaseActionTransition, providerOutcomeRequiresObjectScope, type CaseActionEventSourceClass } from '#lib/analysis/case-response-model.ts';
  import { isoFromUtcInput, utcInputFromIso, utcDateTimeInputAttributes, list } from '#lib/analysis/case-response-form-values.ts';
  import { caseRecordedDeliveryAnchor, type CaseResponsePresentation, type PersistCaseResponse } from '#lib/analysis/case-response-stage.ts';
  import { createCaseDraft, trackStageDrafts } from '#lib/controllers/case-draft.svelte.ts';
  import CaseDraftRecovery from './CaseDraftRecovery.svelte';
  import CaseEvidencePinSelect from './CaseEvidencePinSelect.svelte';
  import CaseLinkedEvidence from './CaseLinkedEvidence.svelte';
  import CaseActionReceipt from './CaseActionReceipt.svelte';
  import CasePacketCorrection from './CasePacketCorrection.svelte';
  import type { CaseDeliveryPacketReceipt } from '../../../../packages/cases/case-packet-correction.mts';
  import { caseDeliveryKey } from '../../../../packages/cases/case-delivery-comparison.mts';
  import CaseRequestedEvidence from './CaseRequestedEvidence.svelte';
  import CaseResponseObjectSelect from './CaseResponseObjectSelect.svelte';
  import { selectedCaseResponseObject, CASE_RESPONSE_OBJECT_OUTCOMES, type CaseResponseObjectOutcome } from '../../../../packages/cases/case-response-object.mts';

  let { record, mode, mutationBusy, persist, onadvanced, oncomparedelivery }: {
    record: CaseRecord;
    mode: CaseResponsePresentation;
    mutationBusy: boolean;
    persist: PersistCaseResponse;
    onadvanced: () => void;
    oncomparedelivery: (key: string, origin: Element | null) => void;
  } = $props();

  let expanded = $state(false);
  const drafts = trackStageDrafts();
  // Quick lists recorded actions above, so this editor opens on request, for unfinished entries or for the first action.
  $effect(() => { expanded = mode === 'quick' && untrack(() => record.actions.length === 0); });
  $effect(() => { if (mode === 'quick' && drafts.unfinished) expanded = true; });

  let receipt = $state<ReturnType<typeof CaseActionReceipt>>();
  let requestedEvidence = $state<ReturnType<typeof CaseRequestedEvidence>>();
  let correction = $state<ReturnType<typeof CasePacketCorrection>>();
  let metadataExpanded = $state(false);

  async function reviewRecipient(actionId: string) {
    if (!await selectAction(actionId)) return;
    metadataExpanded = true;
    await tick();
    document.getElementById(`case-action-route-time-${record.id}`)?.focus();
  }

  export async function prepareDeliveryRecord(actionId: string, digestSha256: string, packetReceipt?: CaseDeliveryPacketReceipt, actionSignature?: string, responseContext?: string): Promise<boolean> {
    return await receipt?.prepareDeliveryRecord(actionId, digestSha256, packetReceipt, actionSignature, responseContext) ?? false;
  }

  export function prepareCorrection(actionId: string, eventId: string): Promise<boolean> {
    return correction?.prepareFor(actionId, eventId) ?? Promise.resolve(false);
  }

  export function showCorrection() { correction?.show(); }

  export async function selectReceipt(actionId: string): Promise<boolean> {
    return await receipt?.selectReceipt(actionId) ?? false;
  }
  export async function selectEvidenceRequest(actionId: string, requestId: string): Promise<boolean> {
    expanded = true;
    await tick();
    return await requestedEvidence?.prepareRequest(actionId, requestId) ?? false;
  }
  const actionDraft = createCaseDraft(() => record.id, 'action-details', {
    actionType: 'internal_review' as typeof CASE_ACTION_TYPES[number],
    actionRecipient: '',
    actionContactSource: 'analyst supplied',
    actionRouteObservedAt: '',
    actionRouteReviewAfter: '',
    actionLimitations: '',
    actionDueAt: '',
    actionFollowUpAt: '',
    actionOriginId: '',
    selectedActionId: '',
    responseObjects: [] as string[],
  });
  const transitionDraft = createCaseDraft(() => record.id, 'action-transition', {
    transitionActionId: '',
    transitionNextState: 'ready_for_review' as CaseActionState,
    transitionOccurredAt: '',
    transitionSourceClass: 'analyst' as CaseActionEventSourceClass,
    transitionProvenance: 'analyst recorded event',
    transitionReference: '',
    transitionEvidencePinId: '',
    transitionLimitations: '',
    transitionProviderOutcome: '' as '' | typeof CASE_PROVIDER_OUTCOMES[number],
    transitionOutcomeDetail: '',
    responseObjects: [] as string[], objectOutcome: '' as '' | CaseResponseObjectOutcome
  });
  const selectedAction = $derived(record.actions.find((action) => action.id === actionDraft.value.selectedActionId) ?? null);
  const selectedActionIdentityLocked = $derived(Boolean(selectedAction
    && ['submitted', 'acknowledged', 'terminal'].includes(selectedAction.state)));
  const transitionAction = $derived(record.actions.find(action => action.id === transitionDraft.value.transitionActionId) ?? null);
  const userActionEventSourceClasses = $derived(CASE_ACTION_EVENT_SOURCE_CLASSES.filter((value) => value === 'analyst'
    || value === 'provider' && Boolean(transitionAction && ['submitted', 'acknowledged'].includes(transitionAction.state))));
  const legalTransitionStates = $derived(transitionAction
    ? CASE_ACTION_STATES.filter((nextState) => isLegalCaseActionTransition(transitionAction.state, nextState, transitionDraft.value.transitionSourceClass)
      && (!['ready_for_review', 'reviewed', 'authorised', 'submitted'].includes(nextState) || transitionDraft.value.transitionSourceClass === 'analyst')
      && (!(nextState === 'terminal' && ['drafting', 'ready_for_review', 'reviewed', 'authorised'].includes(transitionAction.state))
        || transitionDraft.value.transitionSourceClass === 'analyst'))
    : []);
  const availableTransitionProviderOutcomes = $derived(
    transitionAction && transitionDraft.value.transitionNextState === 'terminal'
      && ['drafting', 'ready_for_review', 'reviewed', 'authorised'].includes(transitionAction.state)
      ? ['withdrawn']
      : transitionAction && transitionDraft.value.transitionNextState === 'submitted' && transitionAction.state === 'authorised'
        ? []
      : ['submitted', 'acknowledged', 'terminal'].includes(transitionDraft.value.transitionNextState)
        ? CASE_PROVIDER_OUTCOMES.filter((value) => value !== 'withdrawn'
          && !(value === 'no_response' && transitionDraft.value.transitionSourceClass === 'provider'))
        : [],
  );
  function actionInput() {
    return {
      type: actionDraft.value.actionType,
      recipient: actionDraft.value.actionRecipient,
      contactSource: actionDraft.value.actionContactSource,
      routeObservedAt: isoFromUtcInput(actionDraft.value.actionRouteObservedAt),
      routeReviewAfter: isoFromUtcInput(actionDraft.value.actionRouteReviewAfter),
      contactLimitations: list(actionDraft.value.actionLimitations),
      dueAt: isoFromUtcInput(actionDraft.value.actionDueAt),
      followUpAt: isoFromUtcInput(actionDraft.value.actionFollowUpAt),
      originActionId: actionDraft.value.actionOriginId || null,
      ...(actionDraft.value.responseObjects.length ? { responseObjects: actionDraft.value.responseObjects.map(value => selectedCaseResponseObject(record, value)!) } : selectedAction?.responseObjects === undefined ? {} : { responseObjects: [] }),
    };
  }

  function clearAction() {
    actionDraft.value.selectedActionId = '';
    actionDraft.value.actionType = 'internal_review';
    actionDraft.value.actionRecipient = '';
    actionDraft.value.actionContactSource = 'analyst supplied';
    actionDraft.value.actionRouteObservedAt = '';
    actionDraft.value.actionRouteReviewAfter = '';
    actionDraft.value.actionLimitations = '';
    actionDraft.value.actionDueAt = '';
    actionDraft.value.actionFollowUpAt = '';
    actionDraft.value.actionOriginId = '';
    actionDraft.value.responseObjects = [];
  }

  async function selectAction(id: string): Promise<boolean> {
    if (!await actionDraft.leaveForm()) return false;
    actionDraft.value.selectedActionId = id;
    const action = record.actions.find((item) => item.id === id);
    if (!action) {
      clearAction();
      return true;
    }
    actionDraft.value.actionType = action.type;
    actionDraft.value.actionRecipient = action.recipient;
    actionDraft.value.actionContactSource = action.contactSource;
    actionDraft.value.actionRouteObservedAt = utcInputFromIso(action.routeObservedAt);
    actionDraft.value.actionRouteReviewAfter = utcInputFromIso(action.routeReviewAfter);
    actionDraft.value.actionLimitations = action.contactLimitations.join('\n');
    actionDraft.value.actionDueAt = utcInputFromIso(action.dueAt);
    actionDraft.value.actionFollowUpAt = utcInputFromIso(action.followUpAt);
    actionDraft.value.actionOriginId = action.originActionId || '';
    actionDraft.value.responseObjects = (action.responseObjects ?? []).map(object => JSON.stringify(object));
    return true;
  }

  async function selectTransitionAction(id: string): Promise<boolean> {
    if (!await transitionDraft.leaveForm()) return false;
    transitionDraft.value.transitionActionId = id;
    const action = record.actions.find(item => item.id === id);
    if (action) transitionDraft.value.transitionNextState = nextTransitionState(action, transitionDraft.value.transitionSourceClass);
    return true;
  }

  async function changeFormTarget(control: HTMLSelectElement, current: () => string, select: (id: string) => Promise<boolean>) {
    // Keep the current target visible while its draft is being protected.
    const next = control.value;
    control.value = current();
    await select(next);
    control.value = current();
  }

  async function saveAction() {
    selectionError = '';
    let input: ReturnType<typeof actionInput>;
    try { input = actionInput(); } catch (cause) { selectionError = cause instanceof Error ? cause.message : 'Review the selected objects.'; return; }
    const unchanged = actionDraft.capture();
    const patch = actionDraft.value.selectedActionId
      ? { actionUpdate: { id: actionDraft.value.selectedActionId, ...input } }
      : { action: input };
    if (!await actionDraft.persist(persist, patch, `${actionDraft.value.selectedActionId ? 'Updated' : 'Recorded'} a case action for ${record.domain}.`, () => document.getElementById(`quick-action-advance-${record.id}`)) || !unchanged()) return;
    clearAction();
  }

  function nextTransitionState(action: CaseActionRecord, sourceClass: CaseActionEventSourceClass): CaseActionState {
    return CASE_ACTION_STATES.find((nextState) => isLegalCaseActionTransition(action.state, nextState, sourceClass)
      && (!['ready_for_review', 'reviewed', 'authorised', 'submitted'].includes(nextState) || sourceClass === 'analyst')
      && (!(nextState === 'terminal' && ['drafting', 'ready_for_review', 'reviewed', 'authorised'].includes(action.state))
        || sourceClass === 'analyst')) ?? action.state;
  }

  function clearTransition() {
    transitionDraft.value.transitionOccurredAt = '';
    transitionDraft.value.transitionSourceClass = 'analyst';
    transitionDraft.value.transitionProvenance = 'analyst recorded event';
    transitionDraft.value.transitionReference = '';
    transitionDraft.value.transitionEvidencePinId = '';
    transitionDraft.value.transitionLimitations = '';
    transitionDraft.value.transitionProviderOutcome = '';
    transitionDraft.value.transitionOutcomeDetail = '';
    transitionDraft.value.responseObjects = [];
    transitionDraft.value.objectOutcome = '';
  }

  function setTransitionSourceClass(value: string) {
    transitionDraft.value.transitionSourceClass = value === 'provider' ? 'provider' : 'analyst';
    if (transitionAction) transitionDraft.value.transitionNextState = nextTransitionState(transitionAction, transitionDraft.value.transitionSourceClass);
    transitionDraft.value.transitionProviderOutcome = '';
  }

  function setTransitionNextState(value: string) {
    if (CASE_ACTION_STATES.includes(value as CaseActionState)) transitionDraft.value.transitionNextState = value as CaseActionState;
    transitionDraft.value.transitionProviderOutcome = '';
  }

  async function addActionTransition() {
    if (!transitionAction) return;
    selectionError = '';
    const occurredAt = isoFromUtcInput(transitionDraft.value.transitionOccurredAt);
    if (transitionDraft.value.transitionOccurredAt && !occurredAt) {
      selectionError = 'Enter a valid UTC event time, or explicitly clear it to use the current time.';
      return;
    }
    let responseObjects;
    try { responseObjects = transitionDraft.value.responseObjects.map(value => selectedCaseResponseObject(record, value)!); }
    catch (cause) { selectionError = cause instanceof Error ? cause.message : 'Review the selected objects.'; return; }
    const unchanged = transitionDraft.capture();
    if (!await transitionDraft.persist(persist, {
      actionUpdate: {
        id: transitionAction.id,
        transition: {
          nextState: transitionDraft.value.transitionNextState,
          occurredAt: occurredAt ?? new Date().toISOString(),
          sourceClass: transitionDraft.value.transitionSourceClass,
          provenance: transitionDraft.value.transitionProvenance,
          reference: transitionDraft.value.transitionReference || null,
          evidencePinId: transitionDraft.value.transitionEvidencePinId || null,
          limitations: list(transitionDraft.value.transitionLimitations),
          providerOutcome: transitionDraft.value.transitionProviderOutcome || null,
          outcomeDetail: transitionDraft.value.transitionOutcomeDetail || null,
          originActionId: transitionAction.originActionId,
          ...(responseObjects.length ? { responseObjects } : {}),
          ...(transitionDraft.value.objectOutcome ? { objectOutcome: transitionDraft.value.objectOutcome } : {}),
        },
      },
    }, `Appended a ${transitionDraft.value.transitionNextState.replaceAll('_', ' ')} action event for ${record.domain}.`) || !unchanged()) return;
    clearTransition();
    await tick();
    if (unchanged() && transitionAction) transitionDraft.value.transitionNextState = nextTransitionState(transitionAction, 'analyst');
  }

  let selectionError = $state('');
</script>

{#if selectionError}<p role="alert">{selectionError} The draft remains available.</p>{/if}

{#snippet metadataForm()}
  <form class="stack" data-recovery-form={actionDraft.form} oninput={actionDraft.changed} onsubmit={(event) => { event.preventDefault(); void saveAction(); }}>
    <CaseResponseObjectSelect {record} label="Objects concerned by this action" multiple bind:values={actionDraft.value.responseObjects} disabled={selectedActionIdentityLocked} />
    <p class="notice">Date and time fields use UTC.</p>
    {#if record.actions.length}
      <label class="field">Action metadata<select value={actionDraft.value.selectedActionId} oninput={(event) => event.stopPropagation()} onchange={(event) => void changeFormTarget(event.currentTarget, () => actionDraft.value.selectedActionId, selectAction)}><option value="">Create a new action</option>{#each record.actions as action}<option value={action.id}>{action.type.replaceAll('_', ' ')} · {action.recipient}</option>{/each}</select></label>
    {/if}
    {#if selectedActionIdentityLocked}<p class="notice">Submitted, acknowledged, and terminal action identity and recipient metadata are immutable. Update scheduling only, or create a linked follow-on action.</p>{/if}
    <div class="two-columns">
      <label class="field">Action type<select bind:value={actionDraft.value.actionType} disabled={selectedActionIdentityLocked}>{#each CASE_ACTION_TYPES as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
      <label class="field">{mode === 'quick' ? 'Recipient or owner' : 'Recipient or internal owner'}<input bind:value={actionDraft.value.actionRecipient} maxlength="320" required disabled={selectedActionIdentityLocked}></label>
      <label class="field">{mode === 'quick' ? 'How this route was found' : 'Contact source'}<input bind:value={actionDraft.value.actionContactSource} maxlength="80" required disabled={selectedActionIdentityLocked}></label>
      <label class="field">Route observed at<input id={`case-action-route-time-${record.id}`} type="datetime-local" {...utcDateTimeInputAttributes} bind:value={actionDraft.value.actionRouteObservedAt} disabled={selectedActionIdentityLocked}></label>
      <label class="field">Route review after<input type="datetime-local" {...utcDateTimeInputAttributes} bind:value={actionDraft.value.actionRouteReviewAfter} disabled={selectedActionIdentityLocked}></label>
      <label class="field">Originating action<select bind:value={actionDraft.value.actionOriginId} disabled={selectedActionIdentityLocked}><option value="">No originating action</option>{#each record.actions.filter((action) => action.id !== actionDraft.value.selectedActionId) as action}<option value={action.id}>{action.type.replaceAll('_', ' ')} · {action.recipient}</option>{/each}</select></label>
      <label class="field">Due at<input type="datetime-local" {...utcDateTimeInputAttributes} bind:value={actionDraft.value.actionDueAt}></label>
      <label class="field">Follow-up at<input type="datetime-local" {...utcDateTimeInputAttributes} bind:value={actionDraft.value.actionFollowUpAt}></label>
    </div>
    {#if !selectedActionIdentityLocked}<p class="notice">Record the source observation and its review deadline or published expiry after checking the route. Changing recipient evidence invalidates prior review and authorisation; follow-up dates do not refresh it.</p>{/if}
    <label class="field">Contact limitations <small>one per line</small><textarea bind:value={actionDraft.value.actionLimitations} maxlength="2000" rows="2" disabled={selectedActionIdentityLocked}></textarea></label>
    <div class="actions"><button class="btn" type="submit" disabled={actionDraft.state.busy || mutationBusy}>{mutationBusy ? 'Saving…' : actionDraft.value.selectedActionId ? 'Update metadata' : 'Create drafting action'}</button>{#if actionDraft.value.selectedActionId}<button class="btn" type="button" disabled={mutationBusy} onclick={() => void actionDraft.leaveForm()}>Cancel edit</button>{/if}</div>
    <CaseDraftRecovery draft={actionDraft} />
  </form>

{/snippet}

{#snippet receiptMetadata(inDisclosure: boolean)}
  {#if inDisclosure}
    <details class="action-metadata" bind:open={metadataExpanded}>
      <summary>Create an action or update scheduling</summary>
      {@render metadataForm()}
    </details>
  {:else}
    {@render metadataForm()}
  {/if}
{/snippet}

{#snippet actionHistory()}
  {#if record.actions.length}
    <ol class="records action-records" aria-label="Response action transition timelines">
      {#each [...record.actions].reverse() as action}
        <li id={`case-action-${record.id}-${action.id}`} tabindex="-1">
          <strong>{action.type.replaceAll('_', ' ')} · {action.state.replaceAll('_', ' ')}</strong>
          <p>{action.recipient}</p>
          <small>Action ID {action.id} · {action.contactSource} · created {action.createdAt}</small>
          <small>Route observed {action.routeObservedAt ?? 'time unavailable'}</small>
          <small>Route review after {action.routeReviewAfter ?? 'not recorded'} · follow-up {action.followUpAt ?? 'not scheduled'}</small>
          {#if action.routeGuidance}<CaseRouteGuidance guidance={action.routeGuidance} />{/if}
          {#if action.originActionId}<small>Originating action: {action.originActionId}</small>{/if}
          <small>Object binding: {action.responseObjects?.length ? action.responseObjects.map(object => `${object.kind.replaceAll('_', ' ')}: ${object.identifier}`).join('; ') : 'Unknown'}</small>
          {#if action.amendment}<small>Amends submitted packet SHA-256: {action.amendment.packetDigestSha256}</small>{/if}
          {#if action.correction}<details><summary>{action.correction.purpose === 'correction' ? 'Correction request' : 'Retraction request'} · original delivery</summary><p>Event {action.correction.deliveryEventId} · packet v{action.correction.packetVersion} · SHA-256 {action.correction.packetDigestSha256}</p><p>Reason: {action.correction.reason}</p><p>Previous statement: {action.correction.previousStatement}</p><p>Corrected statement: {action.correction.correctedStatement || 'Request to retract the previous statement'}</p><CaseLinkedEvidence pins={record.evidencePins} ids={[...action.correction.evidencePinIds]} /><p>Preparation does not undo the original delivery or establish acceptance, restoration or independent recheck.</p></details>{/if}
          {#if action.reference}<p>Latest reference: {action.reference}</p>{/if}
          {#if action.providerOutcome}<p>Latest typed provider outcome: {action.providerOutcome.replaceAll('_', ' ')}{action.outcome ? ` · ${action.outcome}` : ''}</p>{:else if action.outcome}<p>Recorded legacy outcome detail: {action.outcome}</p>{/if}
          <ol class="transition-timeline" aria-label={`Transitions for ${action.recipient}`}>
            {#each action.history as event}
              {const delivery = $derived(event.applied && event.packetReceipt?.caseId === record.id)}
              <li data-applied={event.applied}
                id={delivery ? caseRecordedDeliveryAnchor(record.id, action.id, event.id) : undefined}
                tabindex="-1">
                <strong>{event.previousState ?? 'none'} → {event.nextState.replaceAll('_', ' ')}</strong>
                <span>{event.occurredAt} · {event.sourceClass.replaceAll('_', ' ')} · {event.provenance}</span>
                <small>Event ID {event.id} · {event.applied ? 'applied to projection' : 'retained concurrent conflict'}</small>
                {#if event.providerOutcome}<p>Provider outcome: {event.providerOutcome.replaceAll('_', ' ')}{event.outcomeDetail ? ` · ${event.outcomeDetail}` : ''}</p>{:else if event.outcomeDetail}<p>Recorded outcome detail: {event.outcomeDetail}</p>{/if}
                {#if event.reference}<p>Reference: {event.reference}</p>{/if}
                {#if event.packetReceipt}<small>Retained packet v{event.packetReceipt.packetVersion} · generated {event.packetReceipt.packetGeneratedAt} · recipient {event.packetReceipt.recipient} · audience {event.packetReceipt.profile}. Local recorded receipt, not external acceptance or authenticated authorship.</small>{/if}
                {#if delivery}<button class="btn small" type="button" onclick={() => oncomparedelivery(caseDeliveryKey(action.id, event.id), document.activeElement)}>Compare this delivery</button>{/if}
                {#if event.responseObjects?.length}<small>Event scope: {event.responseObjects.map(object => `${object.kind.replaceAll('_', ' ')}: ${object.identifier}`).join('; ')}</small>{/if}
                {#if event.objectOutcome}<p>Reported object outcome: {event.objectOutcome.replaceAll('_', ' ')} · {event.sourceClass}. Not independently verified by this event.</p>{/if}
                {#if event.evidencePinId}<CaseLinkedEvidence pins={record.evidencePins} ids={[event.evidencePinId]} />{/if}
                {#if event.originActionId}<small>Originating action: {event.originActionId}</small>{/if}
                {#if event.limitations.length}<small>Limitations: {event.limitations.join('; ')}</small>{/if}
              </li>
            {/each}
          </ol>
          {#if action.historyOmitted}<p class="history-warning">{action.historyOmitted} earlier or invalid transition event{action.historyOmitted === 1 ? '' : 's'} omitted by bounded retention.</p>{/if}
          {#if action.historyLimitations.length}<small>History limitations: {action.historyLimitations.join('; ')}</small>{/if}
          <button class="btn small" type="button" onclick={async () => { if (await selectTransitionAction(action.id)) onadvanced(); }}>Review or append event</button>
        </li>
      {/each}
    </ol>
  {/if}

{/snippet}

<section class="case-response-stage" aria-label="Case response actions">
  <details id={`case-response-decision-${record.id}`} bind:open={expanded}>
    <summary>{mode === 'quick' ? 'Prepare and track response' : 'Track append-only response actions'}</summary>
    <div class="response-form">
      <CaseActionReceipt bind:this={receipt} {record} {mode} {mutationBusy} {persist} onreviewrecipient={reviewRecipient} metadata={receiptMetadata} />
      <CaseRequestedEvidence bind:this={requestedEvidence} {record} {mutationBusy} {persist} onamendment={async id => { await selectReceipt(id); await reviewRecipient(id); }} />
      <CasePacketCorrection bind:this={correction} {record} {mutationBusy} {persist} oncreated={async id => { await selectReceipt(id); await reviewRecipient(id); }} />
      {#if mode === 'advanced'}
        <CaseDraftRecovery draft={transitionDraft} />
        {#if record.actions.length}<label class="field">Action for transition<select value={transitionDraft.value.transitionActionId} onchange={(event) => void changeFormTarget(event.currentTarget, () => transitionDraft.value.transitionActionId, selectTransitionAction)}><option value="">Select an action</option>{#each record.actions as action}<option value={action.id}>{action.type.replaceAll('_', ' ')} · {action.recipient}</option>{/each}</select></label>{/if}
        {#if transitionAction}
          <form class="transition-form" data-recovery-form={transitionDraft.form} aria-labelledby={`transition-title-${record.id}`} oninput={transitionDraft.changed} onsubmit={(event) => { event.preventDefault(); void addActionTransition(); }}>
            <p class="notice">Date and time fields use UTC.</p>
            <div><strong id={`transition-title-${record.id}`}>Append transition for {transitionAction.recipient}</strong><span>Current projection: {transitionAction.state.replaceAll('_', ' ')}</span></div>
            {#if legalTransitionStates.length}
              {#if transitionAction.responseObjects?.length && ['submitted', 'acknowledged'].includes(transitionAction.state)}
                <CaseResponseObjectSelect {record} label="Objects affected by this event" multiple objects={transitionAction.responseObjects} bind:values={transitionDraft.value.responseObjects} />
                <label class="field">Reported object outcome<select bind:value={transitionDraft.value.objectOutcome}><option value="">No typed object outcome</option>{#each CASE_RESPONSE_OBJECT_OUTCOMES as outcome}<option value={outcome}>{outcome.replaceAll('_', ' ')}</option>{/each}</select></label>
                <p class="notice">A typed result concerns only the explicitly selected objects. It is a source-attributed claim, not an independent recheck.</p>
              {/if}
              <div class="two-columns">
                <label class="field">Event source<select value={transitionDraft.value.transitionSourceClass} onchange={(event) => setTransitionSourceClass(event.currentTarget.value)}>{#each userActionEventSourceClasses as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
                <label class="field">Next state<select value={transitionDraft.value.transitionNextState} onchange={(event) => setTransitionNextState(event.currentTarget.value)}>{#each legalTransitionStates as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
                <label class="field">Event time <small>UTC; leave blank only when recording the event as it happens</small><input type="datetime-local" {...utcDateTimeInputAttributes} bind:value={transitionDraft.value.transitionOccurredAt}></label>
                <label class="field">Provenance<input bind:value={transitionDraft.value.transitionProvenance} maxlength="80" required></label>
                <label class="field">Bounded reference<input id={`case-action-transition-reference-${record.id}`} bind:value={transitionDraft.value.transitionReference} maxlength="500"></label>
                <CaseEvidencePinSelect label="Evidence pin" pins={record.evidencePins} bind:value={transitionDraft.value.transitionEvidencePinId} />
                <label class="field">Typed provider outcome<select bind:value={transitionDraft.value.transitionProviderOutcome} required={transitionDraft.value.transitionNextState === 'terminal' && ['drafting', 'ready_for_review', 'reviewed', 'authorised'].includes(transitionAction.state)}><option value="">No provider outcome</option>{#each availableTransitionProviderOutcomes as value}<option {value}>{value.replaceAll('_', ' ')}</option>{/each}</select></label>
              </div>
              {#if transitionDraft.value.transitionNextState === 'terminal' && ['drafting', 'ready_for_review', 'reviewed', 'authorised'].includes(transitionAction.state)}
                <p class="notice">Ending a pre-authorisation action requires an analyst-sourced withdrawn outcome. It does not authorise or submit the action.</p>
              {/if}
              <label class="field">Provider outcome detail<textarea bind:value={transitionDraft.value.transitionOutcomeDetail} maxlength="2000" rows="2"></textarea></label>
              <label class="field">Event limitations <small>one per line</small><textarea bind:value={transitionDraft.value.transitionLimitations} maxlength="2000" rows="2"></textarea></label>
              <button class="btn" type="submit" disabled={transitionDraft.state.busy || mutationBusy || Boolean(transitionAction.responseObjects?.length && (transitionDraft.value.objectOutcome || providerOutcomeRequiresObjectScope(transitionDraft.value.transitionProviderOutcome)) && !transitionDraft.value.responseObjects.length)}>Append transition</button>
            {:else}
              <p class="notice">This action is terminal. Its retained transition history cannot be rewritten or extended.</p>
            {/if}
          </form>
        {/if}

      {/if}
    </div>
    {#if mode === 'quick' && record.actions.length}
      <details class="stage-history"><summary>Response action history ({record.actions.length})</summary>{@render actionHistory()}</details>
    {:else}
      {@render actionHistory()}
    {/if}
  </details>
</section>
