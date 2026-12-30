<script lang="ts">
  import { recipientMailto } from '../../../../packages/evidence/email-recipient.mts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import {
    CASE_DISPOSITIONS,
    isReviewedCaseDisposition,
    statusLabel,
    dispositionLabel,
  } from '../../../../packages/cases/case-record-decisions.mts';
  import { CASE_REVIEW_REASONS } from '../../../../packages/cases/case-record-contracts.mts';
  import {
    caseInvestigationContext,
    parseIncidentUrlContext,
  } from '../../../../packages/cases/case-incident-context.mts';
  import { caseExactResponseHandoff } from '../../../../packages/cases/case-response-scope.mts';
  import type {
    AbuseRecipientResolution,
    ResolvedAbuseRecipient,
  } from '#lib/analysis/abuse-recipient-resolver.ts';
  import { abuseRecipientKindLabel } from '#lib/analysis/abuse-recipient-resolver.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { RegistrationReseller } from '../../../../packages/investigation/registration-resellers.mts';
  import type { CheckpointFact } from '#lib/analysis/case-evidence-checkpoint.ts';
  import type { LookupConclusionEvidenceSelection } from '#lib/controllers/lookup-case-controller.ts';
  import { closedBrowserLocalCollection } from '#lib/browser-local-data-service.ts';
  import { unavailableNextStep } from '#lib/local-context-load.ts';
  import { clearsLocalMutationDraft } from '#lib/local-mutation-outcome.ts';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import CasePicker from './CasePicker.svelte';
  import CaseRouteGuidance from './CaseRouteGuidance.svelte';
  import LookupRecheckReview from './LookupRecheckReview.svelte';
  import { MAX_CASE_OBJECTIVE_LENGTH, MAX_CASE_CHECKPOINT_FACTS } from '../../../../packages/contracts/case-portability.mts';

  import type {
    LookupCaseState,
    lookupCaseActions,
  } from '#lib/controllers/lookup-case-workspace.ts';
  import type { LookupWatchlistState } from '#lib/controllers/lookup-view-state.ts';
  import type { LookupTaskView } from '#lib/analysis/lookup-presentation.ts';
  import {
    createLookupCaseDraft,
    resetLookupCaseDraft,
    hasLookupCaseDraftEdits,
    lookupCaseContextDefaults,
    recheckDiscardsLookupCaseEdits,
  } from '#lib/controllers/lookup-case-form.ts';

  type DraftAction = { email: string; body: string; mailto: string };

  let {
    observation,
    caseState,
    actions,
    watchlist,
    reporting,
    oncaseopen,
    retryCaseRead,
    recheckCase,
  }: {
    observation: Readonly<{
      domain: string;
      lookupTarget: string;
      lookupDepth: 'fast' | 'deep';
      task: LookupTaskView;
      incidentUrl: string;
      selectedUrlCollected: boolean;
      checkpointFacts: readonly CheckpointFact[];
    }>;
    caseState: LookupCaseState;
    actions: Pick<
      ReturnType<typeof lookupCaseActions>,
      | 'select'
      | 'createIncident'
      | 'setNote'
      | 'setDisposition'
      | 'setReviewReason'
      | 'open'
      | 'addNote'
      | 'recordConclusion'
      | 'recordInvestigationContext'
      | 'recordRecheckOutcome'
      | 'recordRecipient'
    >;
    watchlist: Readonly<{
      state: LookupWatchlistState;
      setName: (name: string) => void;
      save: () => void | Promise<void>;
    }>;
    reporting: Readonly<{
      outreach: DraftAction | null;
      recipientResolution: AbuseRecipientResolution;
      resellers: readonly RegistrationReseller[];
      draftStatus: string;
      copyDraft: (text: string, label: string) => void | Promise<void>;
    }>;
    oncaseopen: () => void;
    retryCaseRead: () => void | Promise<void>;
    recheckCase: () => void;
  } = $props();

  const { domain, lookupTarget, lookupDepth, task, incidentUrl, selectedUrlCollected, checkpointFacts } =
    $derived(observation);
  const {
    record,
    candidates: cases,
    note,
    status: caseStatus,
    sourceState: caseSourceState,
    disposition: caseDisposition,
    reviewReason: caseReviewReason,
    comparison: recheckComparison,
    busy: actionBusy,
  } = $derived(caseState);
  const {
    select: selectCase,
    createIncident,
    setNote,
    setDisposition: setCaseDisposition,
    setReviewReason: setCaseReviewReason,
    open: createCase,
    addNote,
    recordConclusion,
    recordInvestigationContext,
    recordRecheckOutcome,
    recordRecipient,
  } = $derived(actions);
  const {
    names: linkedWatchlistNames,
    membershipPaused,
    sourceState: watchlistSourceState,
    name: watchlistName,
    status: watchlistStatus,
    busy: watchlistBusy,
  } = $derived(watchlist.state);
  const { setName: setWatchlistName, save: saveToWatchlist } = $derived(watchlist);
  const { outreach, recipientResolution, resellers, draftStatus, copyDraft } = $derived(reporting);
  // Display-only grouping by who published the route. The resolver already
  // orders the first route of each kind, so first appearance keeps that order;
  // recorded recipients and their attribution are unchanged.
  const recipientGroups = $derived.by(() => {
    const groups = new Map<ResolvedAbuseRecipient['kind'], ResolvedAbuseRecipient[]>();
    for (const route of recipientResolution.recipients) {
      const group = groups.get(route.kind);
      if (group) group.push(route);
      else groups.set(route.kind, [route]);
    }
    return [...groups].map(([kind, routes]) => ({ kind, routes }));
  });
  const ROUTE_CHANNEL_LABELS: Readonly<Record<ResolvedAbuseRecipient['channel'], string>> = { email: 'Email', phone: 'Phone', url: 'Reporting page' };
  let draft = $state(createLookupCaseDraft());
  const retainedContext = $derived(caseInvestigationContext(record));
  // The URL entered for this Lookup. A URL saved in the Case earlier is shown as saved, never as this one.
  const incidentUrlDetails = $derived(parseIncidentUrlContext(incidentUrl));
  const responseUrl = $derived(incidentUrlDetails ?? parseIncidentUrlContext(retainedContext?.incidentUrl));
  const responseHandoff = $derived(task === 'incident' && record && responseUrl
    ? caseExactResponseHandoff(record, responseUrl.exactUrl) : null);
  const selectableConclusionFacts = $derived(
    checkpointFacts.filter((fact) => fact.value !== null && fact.observedAt !== null),
  );
  const conclusionIncomplete = $derived(
    !isReviewedCaseDisposition(caseDisposition) ||
      !caseReviewReason ||
      !draft.conclusionRationale.trim() ||
      !draft.conclusionEvidence.some((item) => item.stance === 'supports'),
  );

  $effect(() => {
    const key =
      record ? JSON.stringify([record.id, retainedContext?.updatedAt, incidentUrl]) : '';
    if (!record || draft.appliedContextKey === key) return;
    Object.assign(draft, lookupCaseContextDefaults(retainedContext, incidentUrl), { appliedContextKey: key });
  });

  function confirmCaseChange(): boolean {
    return (
      !hasLookupCaseDraftEdits(draft, caseState, retainedContext, incidentUrl) ||
      window.confirm(
        'Change incident and discard unsaved Lookup Case form edits? Saved Case evidence and decisions will not change.',
      )
    );
  }
  function resetCaseForms() {
    setNote('');
    draft = resetLookupCaseDraft(draft);
  }
  function changeIncident(id: string): boolean {
    if (id === record?.id) return true;
    if (actionBusy || !confirmCaseChange()) return false;
    resetCaseForms();
    selectCase(id);
    return true;
  }
  async function newIncident() {
    if (actionBusy || !draft.incidentTitle.trim() || !confirmCaseChange()) return;
    if (clearsLocalMutationDraft(await createIncident(draft.incidentTitle))) {
      draft.incidentTitle = '';
      resetCaseForms();
    }
  }

  function startRecheck() {
    if (
      recheckDiscardsLookupCaseEdits(draft, caseState, retainedContext, incidentUrl) &&
      !window.confirm(
        'Recheck and discard unsaved Lookup Case form edits? Saved Case evidence, decisions and answers will not change.',
      )
    )
      return;
    draft.recheckDraftEdited = false;
    recheckCase();
  }

  function conclusionStance(field: string): LookupConclusionEvidenceSelection['stance'] {
    return draft.conclusionEvidence.find((item) => item.field === field)?.stance ?? 'supports';
  }

  function toggleConclusionFact(field: string, selected: boolean) {
    if (selected && draft.conclusionEvidence.length >= MAX_CASE_CHECKPOINT_FACTS) return;
    draft.conclusionEvidence = selected
      ? [...draft.conclusionEvidence, { field, stance: 'supports' }]
      : draft.conclusionEvidence.filter((item) => item.field !== field);
  }

  function setConclusionStance(field: string, stance: LookupConclusionEvidenceSelection['stance']) {
    draft.conclusionEvidence = draft.conclusionEvidence.map((item) =>
      item.field === field ? { ...item, stance } : item,
    );
  }

  async function submitConclusion() {
    if (conclusionIncomplete) return;
    if (
      clearsLocalMutationDraft(
        await recordConclusion(draft.conclusionRationale, draft.conclusionEvidence),
      )
    ) {
      draft.conclusionRationale = '';
      draft.conclusionEvidence = [];
    }
  }

  function routeHref(route: ResolvedAbuseRecipient): string | null {
    if (route.channel === 'email') return recipientMailto(route.contact);
    if (route.channel === 'phone') return `tel:${route.contact.replace(/[^+\d]/gu, '')}`;
    try {
      const parsed = new URL(route.contact);
      return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
        ? parsed.toString()
        : null;
    } catch {
      return null;
    }
  }
</script>

{#if domain}
  <section class="case-card evidence-card card">
    <div class="case-intro section-head"
      ><div><p class="eyebrow">Investigation</p><h4>Analyst case</h4></div>{#if record}<div
          class="case-badges"
          ><span class={`badge status-${record.status}`}>{statusLabel(record.status)}</span><span
            class={`badge disposition-${record.disposition}`}
            >{dispositionLabel(record.disposition)}</span
          ></div
        >{/if}</div
    >
    {#if caseSourceState === 'ready'}
      {#if cases.length > 1 || (cases.length && !record)}<CasePicker
          id="lookup-incident-case"
          records={cases}
          selectedId={record?.id ?? ''}
          disabled={actionBusy}
          select={changeIncident}
        />{/if}
      {#if record?.title}<p class="case-hint">{record.title}</p>{/if}
      <details class="incident-creation compact-disclosure">
        <summary>Create a separate incident</summary>
        <form
          onsubmit={(event) => {
            event.preventDefault();
            void newIncident();
          }}
        >
          <label class="field" for="lookup-incident-title"
            >Incident title<input
              id="lookup-incident-title"
              bind:value={draft.incidentTitle}
              required
              maxlength={MAX_CASE_OBJECTIVE_LENGTH}
              disabled={actionBusy}
              autocomplete="off"
            /></label
          >
          <button class="btn" type="submit" disabled={actionBusy || !draft.incidentTitle.trim()}
            >Create incident with this evidence</button
          >
        </form>
      </details>
    {/if}
    {#if caseSourceState === 'loading'}
      <p class="case-hint" role="status">Loading saved Case context…</p>
    {:else if caseSourceState === 'unavailable'}
      <div class="case-body"
        ><p class="case-hint" role="alert"
          >Saved Case context could not be read. {unavailableNextStep(['cases'], () =>
            'Existing work may still be retained in this workspace.')}</p
        >{#if !closedBrowserLocalCollection('cases')}<button class="btn" type="button" onclick={() => void retryCaseRead()}
          >Retry Case read</button
        >{/if}</div
      >
    {:else if record}
      <div class="case-body">
        <form
          class="note-edit"
          onsubmit={(event) => {
            event.preventDefault();
            addNote();
          }}
        >
          <label class="field" for="case-note">Add note</label>
          <textarea
            id="case-note"
            value={note}
            oninput={(event) => setNote(event.currentTarget.value)}
            rows="2"
            placeholder="Observed behaviour, evidence, decisions…"
            disabled={actionBusy}></textarea>
          <div class="case-actions"
            ><button class="btn" type="submit" disabled={actionBusy || !note.trim()}
              >Add note</button
            ><button
              class="btn"
              type="button"
              onclick={createCase}
              disabled={actionBusy}
              >Refresh case evidence<span class="sr-only"> for {domain}</span></button
            ><a
              href={caseWorkspaceHref(record.id)}
              onclick={(event) => {
                if (handlesLocalLink(event)) oncaseopen();
              }}>Open Case</a
            ></div
          >
        </form>
        <div class="case-tools independent-grid">
          {#if task === 'incident' && (incidentUrlDetails || retainedContext)}
            <form
              class="case-tool incident-context-tool"
              onsubmit={(event) => {
                event.preventDefault();
                void recordInvestigationContext(
                  draft.contextObjective,
                  draft.retainExactIncidentUrl,
                );
              }}
            >
              <div
                ><strong>Incident context</strong><p
                  >{#if !incidentUrlDetails}This Lookup had no Incident URL. You can change the objective; the
                    URL saved earlier stays as it is.{:else}{#if selectedUrlCollected}The website check requested the exact
                      URL below{incidentUrlDetails.hasFragment ? ', without its fragment' : ''}.{:else}Lookup sent only <code
                        >{incidentUrlDetails.hostname}</code
                      >.{/if} Decide what this saved Case should retain before the URL can enter an export.{/if}</p
                ></div
              >
              {#if incidentUrlDetails}<p class="incident-url"
                  ><span>Current URL</span><code>{incidentUrlDetails.exactUrl}</code></p
                >{/if}
              {#if retainedContext && retainedContext.incidentUrl !== incidentUrlDetails?.exactUrl}<p class="incident-url"
                  ><span>Saved in this Case · {retainedContext.urlRetention === 'exact' ? 'exact URL' : 'origin only'}{incidentUrlDetails
                      ? ' · replaced when you save'
                      : ''}</span><code>{retainedContext.incidentUrl}</code></p
                >{/if}
              {#if incidentUrlDetails?.hasQuery || incidentUrlDetails?.hasFragment}
                <p class="privacy-warning"
                  >This URL contains {incidentUrlDetails.hasQuery
                    ? 'a query'
                    : ''}{incidentUrlDetails.hasQuery && incidentUrlDetails.hasFragment
                    ? ' and '
                    : ''}{incidentUrlDetails.hasFragment ? 'a fragment' : ''}. Review it for tokens,
                  personal data or unnecessary identifiers before retaining the exact value.</p
                >
              {/if}
              <label class="field" for="lookup-case-objective"
                >Investigation objective<textarea
                  id="lookup-case-objective"
                  bind:value={draft.contextObjective}
                  rows="2"
                  maxlength="320"
                  placeholder="Determine whether the observed page is impersonating the affected service and preserve the evidence needed for review."
                  disabled={actionBusy}></textarea></label
              >
              {#if incidentUrlDetails}<label class="choice retain-url"
                ><input
                  type="checkbox"
                  bind:checked={draft.retainExactIncidentUrl}
                  disabled={actionBusy}
                /><span
                  ><strong>Retain the exact URL in this Case and its exports</strong><small
                    >If left clear, only the origin is retained. The exact URL remains transient in
                    this Lookup view.</small
                  ></span
                ></label
              >{/if}
              <button
                class="btn small"
                type="submit"
                disabled={actionBusy || !draft.contextObjective.trim()}
                >Save Incident context</button
              >
            </form>
          {/if}
          <form
            class="case-tool conclusion-tool"
            onsubmit={(event) => {
              event.preventDefault();
              void submitConclusion();
            }}
          >
            <div
              ><strong>Record conclusion</strong><p
                >Bind the analyst disposition and rationale to the exact normalised facts
                considered. Risk remains supporting context, not the conclusion.</p
              ></div
            >
            <div class="classification-fields">
              <label class="field" for="lookup-case-disposition"
                >Disposition<select
                  id="lookup-case-disposition"
                  value={caseDisposition}
                  onchange={(event) => setCaseDisposition(event.currentTarget.value)}
                  disabled={actionBusy}
                  >{#each CASE_DISPOSITIONS as option}<option value={option.value}
                      >{isReviewedCaseDisposition(option.value)
                        ? option.label
                        : 'Select a reviewed disposition'}</option
                    >{/each}</select
                ></label
              >
              <label class="field" for="lookup-case-review-reason"
                >Review reason<select
                  id="lookup-case-review-reason"
                  value={caseReviewReason}
                  onchange={(event) => setCaseReviewReason(event.currentTarget.value)}
                  disabled={actionBusy || !isReviewedCaseDisposition(caseDisposition)}
                  >{#each CASE_REVIEW_REASONS as option}<option value={option.value}
                      >{option.label}</option
                    >{/each}</select
                ></label
              >
            </div>
            <label class="field" for="lookup-case-conclusion-rationale"
              >Rationale<textarea
                id="lookup-case-conclusion-rationale"
                bind:value={draft.conclusionRationale}
                rows="3"
                maxlength="2000"
                placeholder="Explain what the evidence supports, what remains uncertain, and why this disposition is appropriate."
                disabled={actionBusy}></textarea></label
            >
            <details class="conclusion-evidence">
              <summary
                >Evidence considered <span>{draft.conclusionEvidence.length} selected</span
                ></summary
              >
              {#if selectableConclusionFacts.length}
                {#if draft.conclusionEvidence.length >= MAX_CASE_CHECKPOINT_FACTS}
                  <p role="status">A conclusion can link up to {MAX_CASE_CHECKPOINT_FACTS} facts. Deselect a fact to choose another.</p>
                {/if}
                <div class="conclusion-facts">
                  {#each selectableConclusionFacts as fact (fact.field)}
                    {const selected = $derived(draft.conclusionEvidence.some(
                      (item) => item.field === fact.field,
                    ))}
                    <div class={{ selected }}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected}
                          onchange={(event) =>
                            toggleConclusionFact(fact.field, event.currentTarget.checked)}
                          disabled={actionBusy || !selected && draft.conclusionEvidence.length >= MAX_CASE_CHECKPOINT_FACTS}
                        />
                        <span
                          ><strong>{fact.label}</strong><small>{fact.value}</small><small
                            >{fact.source} · {fact.completeness}</small
                          ></span
                        >
                      </label>
                      {#if selected}
                        <select
                          aria-label={`Relationship of ${fact.label} to the conclusion`}
                          value={conclusionStance(fact.field)}
                          onchange={(event) =>
                            setConclusionStance(
                              fact.field,
                              event.currentTarget
                                .value as LookupConclusionEvidenceSelection['stance'],
                            )}
                          disabled={actionBusy}
                        >
                          <option value="supports">Supports conclusion</option>
                          <option value="contradicts">Contradicts conclusion</option>
                          <option value="unresolved">Unresolved context</option>
                        </select>
                      {/if}
                    </div>
                  {/each}
                </div>
              {:else}
                <p class="field-note"
                  >No normalised fact is available to retain yet.</p
                >
              {/if}
            </details>
            <button class="btn small" type="submit" disabled={actionBusy || conclusionIncomplete}
              >Record evidence-linked conclusion</button
            >
            {#if conclusionIncomplete}<p class="field-note"
                >Choose a reviewed disposition and reason, provide a rationale, and mark at least
                one observed fact as supporting the conclusion.</p
              >{/if}
          </form>

          <section class="case-tool monitoring-tool" aria-labelledby="lookup-case-monitoring-title">
            <div
              ><strong id="lookup-case-monitoring-title">Monitoring and recheck</strong><p
                >Keep a saved baseline, or deliberately recollect the displayed observation target
                with the current Lookup settings.</p
              ></div
            >
            {#if watchlistSourceState === 'loading'}
              <p class="field-note" role="status">Checking saved watchlists…</p>
            {:else if watchlistSourceState === 'unavailable'}
              <p class="field-note warn-text"
                >Saved watchlists could not be read. Existing membership is unknown and no empty
                state is inferred.</p
              >
            {:else if linkedWatchlistNames.length}
              <p class="linked-watchlists"
                >Linked watchlist{linkedWatchlistNames.length === 1 ? '' : 's'}: {#each linkedWatchlistNames as name, index}<a
                    href={`/monitor?view=watchlists&watchlist=${encodeURIComponent(name)}`}
                    >{name}</a
                  >{index < linkedWatchlistNames.length - 1 ? ', ' : ''}{/each}</p
              >
            {:else if membershipPaused}
              <p class="field-note warn-text">A saved watchlist containing this target is paused for membership recovery. Review it in Monitor.</p>
            {:else}
              <p class="field-note">This observation target is not in a readable saved watchlist.</p
              >
            {/if}
            {#if record.status === 'monitoring' && watchlistSourceState === 'ready' && !membershipPaused && !linkedWatchlistNames.length}
              <p class="monitoring-warning" role="note"
                >This Case is marked Monitoring, but no readable watchlist currently contains {lookupTarget}.
                Add a local baseline or change its status in Cases.</p
              >
            {/if}
            <form
              class="watchlist-form"
              onsubmit={(event) => {
                event.preventDefault();
                saveToWatchlist();
              }}
            >
              <label class="field" for="lookup-case-watchlist-name"
                >Saved watchlist name<input
                  id="lookup-case-watchlist-name"
                  value={watchlistName}
                  oninput={(event) => setWatchlistName(event.currentTarget.value)}
                  maxlength="100"
                  autocomplete="off"
                  disabled={watchlistBusy}
                /></label
              >
              <button
                class="btn small"
                type="submit"
                disabled={watchlistBusy || !watchlistName.trim()}>Save current observation</button
              >
            </form>
            <div class="recheck-row"
              ><button
                class="btn small"
                type="button"
                onclick={startRecheck}
                disabled={actionBusy || watchlistBusy}>Recheck and refresh Case</button
              ><span
                >Runs a new {lookupDepth === 'deep' ? 'Deep' : 'Fast'} Lookup for {lookupTarget};
                any selected optional sources keep their current settings. The watchlist is
                unchanged until you save the new observation.</span
              ></div
            >
            {#if watchlistStatus}<p class="case-status" role="status" aria-live="polite"
                >{watchlistStatus}</p
              >{/if}
          </section>
          {#if recheckComparison}
            <div class="recheck-workspace">
              {#key `${record.id}:${recheckComparison.observedAt}`}
                <LookupRecheckReview
                  {record}
                  comparison={recheckComparison}
                  busy={actionBusy}
                  save={recordRecheckOutcome}
                  changed={(edited) => (draft.recheckDraftEdited = edited)}
                />
              {/key}
            </div>
          {/if}
        </div>
        <p class="case-hint"
          >{record.notes.length} note{record.notes.length === 1 ? '' : 's'} · Open Cases for the full
          evidence, assessment, response and history.</p
        >
      </div>
    {:else}
      <div class="case-body"
        >{#if cases.length}<p class="case-hint"
            >Choose an incident Case above to retain this evidence.</p
          >{:else if caseState.selectionNotice}<p class="case-hint">Use “Create a separate incident” above to keep this evidence.</p
          >{:else}<p class="case-hint">No case for {domain} yet.</p><button
            class="primary"
            onclick={createCase}
            disabled={actionBusy}>Create case</button
          >{/if}</div
      >
    {/if}
    {#if caseStatus}<p class="case-status" role="status" aria-live="polite">{caseStatus}</p>{/if}
  </section>
{/if}

{#if record && responseHandoff}
  <section class="response evidence-card card" aria-label="Exact-object response brief">
    <h4>Exact-object response brief</h4>
    <p class="card-note">Incident host: <strong>{responseHandoff.host}</strong> · Case registration: <strong>{record.domain}</strong>.</p>
    {#if responseHandoff.retained}
      <p class="card-note">The exact link is retained in this Case. {responseHandoff.exactActions} recorded actions name this object; {responseHandoff.broaderActions} other actions name its hostname or domain. These records do not establish delivery or removal.</p>
    {:else}
      <p class="card-note">This exact link is not an open object in the Case. An exact URL in Investigation context does not add it to the response scope.</p>
      <p class="route-packet"><a href={caseWorkspaceHref(record.id)} onclick={(event) => { if (handlesLocalLink(event)) oncaseopen(); }}>Review Classification and incident links in Cases</a></p>
    {/if}
    <p class="route-packet"><a href={`${caseWorkspaceHref(record.id, 'response')}#case-response-${encodeURIComponent(record.id)}`}
      onclick={(event) => { if (handlesLocalLink(event)) oncaseopen(); }}>Review objects and recipient in Cases</a></p>
  </section>
{/if}

{#if outreach || recipientResolution.recipients.length}
  <section class="response evidence-card card">
    <div class="section-head"
      ><div><p class="eyebrow">Respond</p><h4>Published routes and reviewed drafts</h4></div></div
    >
    <p class="card-note"
      >Nothing is sent automatically. Verify the recipient, evidence and message before recording a
      route in the case.</p
    >
    {#if record && !responseHandoff}
      <p class="route-packet"
        ><a
          href={`${caseWorkspaceHref(record.id, 'response')}#case-response-${encodeURIComponent(record.id)}`}
          onclick={(event) => {
            if (handlesLocalLink(event)) oncaseopen();
          }}>Review response packet</a
        ></p
      >
    {:else if !record && recipientResolution.recipients.length}
      <p class="card-note">Create a Case above to record a route.</p>
    {/if}
    {#each resellers as reseller (reseller.name)}
      <p class="route-reseller">Reseller: <strong>{reseller.name}</strong> · {reseller.sources.join(', ')}</p>
    {/each}
    <div class="response-actions">
      {#if outreach}<div class="route-group" data-route-count="1"
          ><h5>Acquisition outreach</h5><div class="route-grid"><article
          ><strong>Email draft</strong><span>{outreach.email}</span><div
            ><a class="btn small" href={outreach.mailto}>Open email draft</a><button
              class="btn small"
              onclick={() => copyDraft(outreach.body, 'outreach draft')}>Copy text</button
            ></div
          ></article></div></div
        >{/if}
      {#each recipientGroups as group (group.kind)}
        <div class="route-group" data-route-count={Math.min(group.routes.length, 3)}>
          <h5>{abuseRecipientKindLabel(group.kind)}</h5>
          <div class="route-grid">
            {#each group.routes as route (route.id)}
              <article>
                <strong>{ROUTE_CHANNEL_LABELS[route.channel]}</strong>
                <span>{route.contact}</span>
                <p>Source: {route.source}</p>
                {#if route.routeGuidance}<CaseRouteGuidance guidance={route.routeGuidance} recorded={false} />{/if}
                {#if route.limitations.length}
                  <details class="route-notes">
                    <summary>Source scope and limits</summary>
                    <ul>{#each route.limitations as limitation}<li>{limitation}</li>{/each}</ul>
                  </details>
                {/if}
                {#if route.officialSourceUrl}<p class="route-source"
                    ><a href={route.officialSourceUrl} target="_blank" rel="noreferrer"
                      >Review the official route source <IntelligenceIcon name="arrow-up-right" size={16} /></a
                    ></p
                  >{/if}
                {#if route.reviewAfter}<p class="route-source"
                    >Source review due <time datetime={route.reviewAfter}>{formatEvidenceDate(route.reviewAfter.slice(0, 10))}</time></p
                  >{/if}
                <div>
                  {#if record}<button
                      class="btn small"
                      type="button"
                      onclick={() => void recordRecipient(route)}
                      disabled={actionBusy}>Record in case</button
                    >{/if}
                  <button
                    class="btn small"
                    type="button"
                    onclick={() =>
                      copyDraft(
                        route.contact,
                        `${abuseRecipientKindLabel(route.kind).toLowerCase()} destination`,
                      )}>Copy destination</button
                  >
                  {#if routeHref(route)}<a
                      class="btn small"
                      href={routeHref(route) ?? undefined}
                      target={route.channel === 'url' ? '_blank' : undefined}
                      rel={route.channel === 'url' ? 'noreferrer' : undefined}
                      >Open {route.channel === 'email'
                        ? 'email'
                        : route.channel === 'phone'
                          ? 'phone'
                          : 'reporting route'}</a
                    >{/if}
                </div>
              </article>
            {/each}
          </div>
        </div>
      {/each}
    </div>
    <details class="coverage">
      <summary>Response-route coverage</summary>
      <ul>
        {#each recipientResolution.coverage as item}
          <li
            ><strong>{abuseRecipientKindLabel(item.kind)}</strong><span
              class={`coverage-state state-${item.state}`}>{item.state.replaceAll('_', ' ')}</span
            ><p>{item.detail}</p></li
          >
        {/each}
      </ul>
      {#each recipientResolution.limitations as limitation}<p>{limitation}</p>{/each}
    </details>
    {#if draftStatus}<p class="draft-status" aria-live="polite">{draftStatus}</p>{/if}
  </section>
{/if}

<style>
  .evidence-card {
    padding: var(--card-pad);
  }
  .card-note {
    margin: 12px 0 0;
    color: var(--muted);
    font-size: var(--text-xs);
    line-height: 1.55;
  }
  .case-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .badge.status-escalated,
  .badge.disposition-confirmed_abuse {
    color: var(--danger);
    border-color: rgb(var(--danger-rgb) / 0.4);
  }
  .badge.status-resolved,
  .badge.disposition-false_positive,
  .badge.disposition-expected {
    color: var(--accent2);
  }
  .badge.disposition-suspicious {
    color: var(--amber);
  }
  .case-body {
    margin-top: 12px;
  }
  .note-edit textarea {
    width: 100%;
    margin-top: 6px;
    font-size: var(--text-sm);
  }
  .case-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
    margin-top: 10px;
  }
  .case-actions a {
    color: var(--accent);
    font: 600 var(--text-xs) var(--mono);
  }
  .case-body > .primary {
    margin-top: 10px;
  }
  .case-hint,
  .case-status {
    margin: 10px 0 0;
    color: var(--muted);
    font-size: var(--text-xs);
  }
  .case-status,
  .draft-status {
    color: var(--accent);
  }
  .case-tools {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-top: 12px;
  }
  .recheck-workspace {
    grid-column: 1/-1;
  }
  .incident-creation {
    min-width: 0;
    margin-block-start: 12px;
  }
  .incident-creation > summary {
    align-content: center;
    overflow-wrap: anywhere;
  }
  .incident-creation > form {
    display: grid;
    gap: 10px;
    padding: 0 12px 12px;
  }
  .incident-creation button {
    justify-self: start;
  }
  .case-tool {
    display: grid;
    align-content: start;
    gap: 10px;
    min-width: 0;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--panel);
  }
  .case-tool > div > strong {
    font: 700 var(--text-xs) var(--mono);
  }
  .case-tool > div > p,
  .field-note,
  .linked-watchlists,
  .recheck-row span {
    margin: 4px 0 0;
    color: var(--muted);
    font-size: var(--text-2xs);
    line-height: 1.5;
  }
  .classification-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .classification-fields select,
  .watchlist-form input,
  .conclusion-tool textarea {
    width: 100%;
    margin-top: 5px;
  }
  .incident-context-tool {
    grid-column: 1/-1;
  }
  .incident-context-tool textarea {
    width: 100%;
    margin-top: 5px;
  }
  .incident-url {
    display: grid;
    gap: 4px;
    margin: 0;
  }
  .incident-url span {
    color: var(--muted);
    font: 650 var(--text-2xs) var(--mono);
    text-transform: uppercase;
  }
  .incident-url code {
    padding: 7px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    font-size: var(--text-2xs);
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .privacy-warning {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--amber);
    background: rgb(var(--amber-rgb) / 0.06);
    color: var(--muted);
    font-size: var(--text-2xs);
    line-height: 1.45;
  }
  .retain-url {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    cursor: pointer;
  }
  .retain-url input {
    flex: 0 0 auto;
    margin-top: 2px;
  }
  .retain-url span,
  .retain-url strong,
  .retain-url small {
    display: block;
    min-width: 0;
  }
  .retain-url strong {
    font-size: var(--text-xs);
  }
  .retain-url small {
    margin-top: 2px;
    color: var(--muted);
    font-size: var(--text-2xs);
    line-height: 1.45;
  }
  .conclusion-evidence {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
  }
  .conclusion-evidence summary {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 10px;
    cursor: pointer;
    font: 650 var(--text-2xs) var(--font-heading);
  }
  .conclusion-evidence summary span {
    color: var(--muted);
  }
  .conclusion-facts {
    display: grid;
    gap: 6px;
    padding: 0 9px 9px;
  }
  .conclusion-facts > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(145px, 0.42fr);
    gap: 8px;
    align-items: center;
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .conclusion-facts > div.selected {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
  }
  .conclusion-facts label {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
    cursor: pointer;
  }
  .conclusion-facts label > span,
  .conclusion-facts strong,
  .conclusion-facts small {
    display: block;
    min-width: 0;
  }
  .conclusion-facts input {
    flex: 0 0 auto;
    margin-top: 2px;
  }
  .conclusion-facts strong {
    font-size: var(--text-xs);
  }
  .conclusion-facts small {
    margin-top: 2px;
    color: var(--muted);
    font-size: var(--text-2xs);
    overflow-wrap: anywhere;
  }
  .conclusion-facts select {
    width: 100%;
  }
  .case-tool > .btn {
    justify-self: start;
  }
  .watchlist-form {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: end;
  }
  .linked-watchlists {
    overflow-wrap: anywhere;
  }
  .linked-watchlists a {
    color: var(--accent);
    font-weight: 650;
  }
  .monitoring-warning {
    margin: 0;
    padding: 8px 10px;
    border: 1px dotted var(--amber);
    border-radius: var(--radius-sm);
    color: var(--text);
    background: rgb(var(--amber-rgb) / 0.08);
    font-size: var(--text-2xs);
    line-height: 1.5;
  }
  .warn-text {
    color: var(--amber);
  }
  .recheck-row {
    display: flex;
    align-items: start;
    gap: 8px;
  }
  .recheck-row .btn {
    flex: 0 0 auto;
  }
  /* Groups share a row when they fit, so a one-card group does not take a full row. */
  .response-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 16px 8px;
    margin-top: 12px;
  }
  .response-actions article {
    padding: 13px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--panel);
  }
  .response-actions strong,
  .response-actions span {
    display: block;
  }
  .response-actions strong {
    font-size: var(--text-sm);
  }
  .response-actions span {
    margin-top: 5px;
    color: var(--muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  .response-actions article > div {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 11px;
  }
  .response-actions p {
    margin: 7px 0 0;
    color: var(--muted);
    font-size: var(--text-xs);
    line-height: 1.5;
  }
  .route-reseller {
    margin: 8px 0 0;
    color: var(--muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  .route-reseller strong {
    color: var(--text);
  }
  .route-packet {
    margin: 10px 0 0;
    font-size: var(--text-sm);
  }
  .route-group {
    flex: 1 1 250px;
    min-width: 0;
  }
  .route-group[data-route-count='2'] {
    flex: 2 1 508px;
  }
  .route-group[data-route-count='3'] {
    flex: 3 1 766px;
  }
  .route-group > h5 {
    margin: 0 0 8px;
    color: var(--muted);
    font: 650 var(--text-xs) var(--font-heading);
  }
  .route-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
    gap: 8px;
  }
  .response-actions :global(article > details) {
    margin-block-start: 8px;
  }
  .response-actions :global(article > details > summary) {
    color: var(--muted);
    font: 650 var(--text-2xs) var(--font-heading);
  }
  .response-actions :global(article > details > ul) {
    display: grid;
    gap: 4px;
    margin: 8px 0 0;
    padding-left: 18px;
    color: var(--muted);
    font-size: var(--text-2xs);
    line-height: 1.45;
  }
  .coverage {
    margin-top: 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--panel);
  }
  .coverage summary {
    padding: 10px 12px;
    cursor: pointer;
    font: 650 var(--text-xs) var(--font-heading);
  }
  .coverage > ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0 12px 10px;
    list-style: none;
  }
  .coverage li {
    display: grid;
    grid-template-columns: minmax(110px, 0.3fr) auto minmax(0, 1fr);
    gap: 8px;
    align-items: center;
    padding: 7px;
    border-top: 1px solid var(--border);
  }
  .coverage li > strong {
    font-size: var(--text-xs);
  }
  .coverage li > p,
  .coverage > p {
    margin: 0;
    color: var(--muted);
    font-size: var(--text-2xs);
    line-height: 1.45;
  }
  .coverage > p {
    padding: 0 12px 8px;
  }
  .coverage-state {
    padding: 3px 6px;
    border: 1px solid var(--border);
    border-radius: 999px;
    color: var(--muted);
    font: 650 var(--text-2xs) var(--mono);
    white-space: nowrap;
  }
  .coverage-state.state-found {
    color: var(--text);
    border-color: var(--border-strong);
  }
  .coverage-state.state-stale {
    color: var(--amber);
    border-color: var(--amber);
    border-style: dotted;
  }
  .coverage-state.state-not_collected,
  .coverage-state.state-unavailable {
    border-color: var(--muted);
    border-style: dotted;
    color: var(--muted);
  }
  .draft-status {
    margin: 10px 0 0;
    font-size: var(--text-xs);
  }
  @media (max-width: 800px) {
    .case-tools {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: 700px) {
    .coverage li {
      grid-template-columns: 1fr auto;
    }
    .coverage li > p {
      grid-column: 1/-1;
    }
    .classification-fields,
    .watchlist-form,
    .conclusion-facts > div {
      grid-template-columns: 1fr;
    }
    .watchlist-form .btn {
      justify-self: start;
    }
    .recheck-row {
      display: grid;
    }
  }
</style>
