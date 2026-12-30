<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { readSelectedCaseFileBodies } from '#lib/case-attachments.ts';
  import { loadWatchlists } from '#lib/watchlists.ts';
  import { readCaseAttachments, type CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
  import {
    readRetainedRecheckFacts, retainedMonitorContext, retainedRecheckBaseline, retainedRecheckCandidate, retainedRecheckPrefill,
    RETAINED_RECHECK_PROVENANCE_PREFIX, type RetainedMonitorContext, type RetainedRecheckCandidate, type RetainedRecheckPrefill,
  } from '#lib/analysis/case-recheck-retained-evidence.ts';
  import {
    CASE_OBSERVED_EFFECT_SOURCE_CLASSES,
    CASE_OBSERVED_EFFECT_STATES,
    CASE_PIN_COMPLETENESS,
  } from '../../../../packages/cases/case-response-records.mts';
  import type { CaseRecord } from '../cases.ts';
  import { caseRecheckEvidence } from '#lib/analysis/case-evidence-presentation.ts';
  import {
    isoFromUtcInput,
    utcDateTimeInputAttributes,
    list,
  } from '#lib/analysis/case-response-form-values.ts';
  import type {
    CaseResponsePresentation,
    PersistCaseResponse,
  } from '#lib/analysis/case-response-stage.ts';
  import { createCaseDraft } from '#lib/controllers/case-draft.svelte.ts';
  import CaseDraftRecovery from './CaseDraftRecovery.svelte';
  import CaseEvidencePinSelect from './CaseEvidencePinSelect.svelte';
  import CaseResponseObjectSelect from './CaseResponseObjectSelect.svelte';
  import { selectedCaseResponseObject, CASE_RESPONSE_OBJECT_OUTCOMES, type CaseResponseObjectOutcome } from '../../../../packages/cases/case-response-object.mts';
  import {
    CASE_RECHECK_CONDITIONS,
    selectCaseRecheckQuestion,
    caseRecheckComparisonWarnings,
    assertRecheckNonReproduction,
    assertCaseObjectObservationOutcome,
    type CaseRecheckAnswerContext,
  } from '../../../../packages/cases/case-recheck-model.mts';

  let {
    record,
    mode,
    mutationBusy,
    persist,
  }: {
    record: CaseRecord;
    mode: CaseResponsePresentation;
    mutationBusy: boolean;
    persist: PersistCaseResponse;
  } = $props();

  const draft = createCaseDraft(() => record.id, 'observed-effect', {
    effectState: 'not_checked' as (typeof CASE_OBSERVED_EFFECT_STATES)[number],
    effectObservedAt: '',
    effectSourceClass: 'analyst' as (typeof CASE_OBSERVED_EFFECT_SOURCE_CLASSES)[number],
    effectSource: 'Analyst review',
    effectCompleteness: 'unknown' as (typeof CASE_PIN_COMPLETENESS)[number],
    effectEvidencePinId: '',
    effectSightingId: '',
    effectFollowUpAt: '',
    effectLimitations: '',
    effectUsePinMetadata: false,
    questionId: '',
    questionUpdatedAt: '',
    conditionsMatch: 'unknown' as CaseRecheckAnswerContext['conditionsMatch'],
    responseObject: '', objectOutcome: '' as '' | CaseResponseObjectOutcome,
  });
  const sourceClasses = CASE_OBSERVED_EFFECT_SOURCE_CLASSES.filter((value) => value !== 'import');
  const selected = $derived(
    record.evidencePins.find((pin) => pin.id === draft.value.effectEvidencePinId),
  );
  const retained = $derived(
    selected && draft.value.effectUsePinMetadata ? caseRecheckEvidence(selected) : null,
  );
  const selection = $derived(selectCaseRecheckQuestion(record.assertions, draft.value));
  const questions = $derived(selection.questions);
  const recheck = $derived(selection.context);
  const allowsObjectOutcome = $derived(!recheck || Boolean(recheck.responseObject));
  const comparisonWarnings = $derived(
    recheck
      ? caseRecheckComparisonWarnings(recheck, record.evidencePins, retained ? selected : undefined)
      : [],
  );
  const evidenceProblem = $derived(
    !draft.value.effectEvidencePinId
      ? null
      : !selected
        ? 'The selected evidence is no longer available. Choose another pin or record a manual observation.'
        : retained && !retained.observedAt
          ? 'This evidence has no observation time. It cannot date a recheck. Keep the pin as evidence, or record a separate dated observation.'
          : null,
  );
  let error = $state('');

  // Retained evidence is read only after the analyst opens the panel and chooses one Case original.
  // Only a workspace-retained form may read retained originals and Monitor context; document-only practice may not.
  const retainedAllowed = draft.retention === 'workspace';
  const retainedBaseline = $derived(retainedAllowed && recheck && !selection.stale ? retainedRecheckBaseline(recheck, record.evidencePins) : null);
  const retainedOriginals = $derived((readCaseAttachments(record.attachments) ?? []).filter((item) => item.mediaType === 'application/json'));
  let retainedOpen = $state(false);
  let retainedAttachmentId = $state('');
  let retainedReading = $state(false);
  // One in-memory reading: the question/baseline key it was judged against, the exact original and its result.
  type RetainedReading = Readonly<{ key: string; original: string; attachment: CaseAttachment; candidate: RetainedRecheckCandidate }>;
  let retainedReadingResult = $state.raw<RetainedReading | null>(null);
  const retainedCandidate = $derived(retainedReadingResult?.candidate ?? null);
  let retainedMonitor = $state.raw<Readonly<{ rows: readonly RetainedMonitorContext[]; omitted: number }> | null>(null);
  let retainedMonitorUnavailable = $state(false);
  let retainedStatus = $state('');
  let retainedOpener = $state<HTMLButtonElement>();
  let retainedHeading = $state<HTMLElement>();
  let retainedResultHeading = $state<HTMLElement>();
  let observationTimeInput = $state<HTMLInputElement>();
  let retainedRun = 0;
  // A prepared observation is bound to one Case, question revision and baseline. It is kept only in memory: a
  // provenance line restored from a recovery draft, or left after any of these change, must be prepared again.
  type PrefillValues = Pick<typeof draft.value, 'effectObservedAt' | 'effectSourceClass' | 'effectSource' | 'effectCompleteness' | 'effectLimitations'>;
  type RetainedBinding = Readonly<{ key: string; original: string; prefill: RetainedRecheckPrefill; previous: PrefillValues }>;
  let retainedBinding = $state.raw<RetainedBinding | null>(null);
  // The Case, the selected question and revision, and the eligible baseline's exact identity.
  const retainedKey = $derived(retainedBaseline?.state === 'ready'
    ? JSON.stringify([record.id, draft.value.questionId, draft.value.questionUpdatedAt, retainedBaseline.baseline.id, retainedBaseline.baseline.field,
      retainedBaseline.baseline.source, retainedBaseline.baseline.observationHostname, retainedBaseline.baseline.observedAt, retainedBaseline.baseline.value]) : null);
  /** An original's exact reference: its Case attachment ID, digest and byte length. */
  const originalIdentity = (attachment: CaseAttachment) => JSON.stringify([attachment.id, attachment.digestSha256, attachment.byteLength]);
  const originalStillReferenced = (identity: string) => retainedOriginals.some((attachment) => originalIdentity(attachment) === identity);
  /** A prepared observation stays usable only while its question, baseline and exact original are all current. */
  const bindingCurrent = (binding: RetainedBinding | null) => Boolean(binding && binding.key === retainedKey && originalStillReferenced(binding.original));
  function currentPrefillValues(): PrefillValues {
    const { effectObservedAt, effectSourceClass, effectSource, effectCompleteness, effectLimitations } = draft.value;
    return { effectObservedAt, effectSourceClass, effectSource, effectCompleteness, effectLimitations };
  }
  /** Set the prefilled fields; with `unless`, a field is set only while it still holds that value. */
  function setPrefillValues(values: PrefillValues, unless?: PrefillValues) {
    if (!unless || draft.value.effectObservedAt === unless.effectObservedAt) draft.value.effectObservedAt = values.effectObservedAt;
    if (!unless || draft.value.effectSourceClass === unless.effectSourceClass) draft.value.effectSourceClass = values.effectSourceClass;
    if (!unless || draft.value.effectSource === unless.effectSource) draft.value.effectSource = values.effectSource;
    if (!unless || draft.value.effectCompleteness === unless.effectCompleteness) draft.value.effectCompleteness = values.effectCompleteness;
    if (!unless || draft.value.effectLimitations === unless.effectLimitations) draft.value.effectLimitations = values.effectLimitations;
  }
  const hasRetainedProvenance = $derived(draft.value.effectLimitations.split(/\r?\n/u).some((line) => line.startsWith(RETAINED_RECHECK_PROVENANCE_PREFIX)));
  const retainedUnconfirmed = $derived(hasRetainedProvenance && !bindingCurrent(retainedBinding));
  const originalLabel = (attachment: CaseAttachment) =>
    `${attachment.fileName} · ${attachment.byteLength.toLocaleString('en-AU')} bytes · SHA-256 ${attachment.digestSha256.slice(7, 19)}…`;

  function resetRetainedResult() { retainedRun += 1; retainedReadingResult = null; retainedReading = false; }
  // A changed or resolved question discards any retained reading and closes the panel. The staleness flag is
  // tracked as a value, so an unrelated save that refreshes the record does not reset the analyst's choice.
  const selectionStale = $derived(selection.stale);
  $effect(() => {
    void draft.value.questionId; void draft.value.questionUpdatedAt; void selectionStale;
    untrack(() => { resetRetainedResult(); retainedOpen = false; retainedAttachmentId = ''; retainedMonitor = null; retainedStatus = ''; });
  });
  // When the Case, question revision, baseline or exact original changes, withdraw prefilled values the analyst has not edited.
  $effect(() => {
    void retainedKey; void retainedOriginals;
    untrack(() => {
      const binding = retainedBinding;
      if (!binding || bindingCurrent(binding)) return;
      setPrefillValues(binding.previous, binding.prefill);
      retainedBinding = null;
      draft.changed();
      retainedStatus = 'The retained observation no longer matches the selected question, its baseline or the original it came from, so its unchanged values were removed. The Case is unchanged.';
    });
  });
  // A reading is discarded once the question, its baseline or the exact original it was judged against changes.
  $effect(() => {
    void retainedOriginals; void retainedKey;
    untrack(() => {
      const reading = retainedReadingResult;
      if (reading && (reading.key !== retainedKey || !originalStillReferenced(reading.original))) resetRetainedResult();
    });
  });

  async function openRetained() {
    if (retainedBaseline?.state !== 'ready') return;
    retainedOpen = true; retainedStatus = ''; resetRetainedResult(); retainedMonitorUnavailable = false;
    const run = retainedRun;
    await tick(); retainedHeading?.focus();
    try {
      const monitor = retainedMonitorContext(await loadWatchlists(), retainedBaseline.baseline.observationHostname!, retainedBaseline.baseline.field);
      if (run === retainedRun && retainedOpen) retainedMonitor = monitor;
    } catch { if (run === retainedRun) retainedMonitorUnavailable = true; }
  }

  async function closeRetained() {
    retainedOpen = false; resetRetainedResult();
    await tick(); retainedOpener?.focus();
  }

  async function readRetained() {
    const attachment = retainedOriginals.find((item) => item.id === retainedAttachmentId);
    const context = recheck, key = retainedKey;
    if (!attachment || !context || !key || retainedReading) return;
    const identity = originalIdentity(attachment);
    const run = ++retainedRun;
    retainedReading = true; retainedReadingResult = null;
    try {
      const [body] = await readSelectedCaseFileBodies([attachment]);
      const read = await readRetainedRecheckFacts(body?.file ?? null, attachment);
      // Discard a reading that finished after the Case, question, baseline or chosen original changed.
      if (run !== retainedRun || key !== retainedKey || retainedAttachmentId !== attachment.id || !originalStillReferenced(identity)) return;
      retainedReadingResult = { key, original: identity, attachment,
        candidate: retainedRecheckCandidate(context, record.evidencePins, read, new Date().toISOString()) };
      await tick(); if (run === retainedRun) retainedResultHeading?.focus();
    } catch {
      if (run === retainedRun) retainedReadingResult = { key, original: identity, attachment,
        candidate: { eligible: false, reasons: ['The selected original could not be read from this workspace. Nothing was changed.'], fact: null } };
    } finally { if (run === retainedRun) retainedReading = false; }
  }

  async function useRetained() {
    const reading = retainedReadingResult, key = retainedKey;
    const candidate = reading?.candidate, attachment = reading?.attachment;
    // The result applies only to the exact question, baseline and original it was judged against.
    if (!reading || !candidate?.eligible || !candidate.fact || !attachment || !key || reading.key !== key || selection.stale
      || retainedAttachmentId !== attachment.id || !originalStillReferenced(reading.original)) {
      resetRetainedResult();
      retainedStatus = 'The retained observation no longer matches the selected question, its baseline or the original it came from. Read it again. The Case is unchanged.';
      return;
    }
    const prefill = retainedRecheckPrefill(candidate.fact, attachment);
    const previous = currentPrefillValues();
    draft.value.effectEvidencePinId = '';
    draft.value.effectUsePinMetadata = false;
    setPrefillValues(prefill);
    // A new observation needs its own comparison confirmation and observed-effect choice.
    draft.value.conditionsMatch = 'unknown';
    draft.value.effectState = 'not_checked';
    retainedBinding = { key, original: reading.original, prefill, previous };
    draft.changed();
    retainedOpen = false; resetRetainedResult();
    retainedStatus = `Prefilled from ${attachment.fileName}. Review the values, confirm the comparison conditions and choose the observed effect before recording. The Case is unchanged until you record the recheck.`;
    await tick(); observationTimeInput?.focus();
  }

  /** A question names its own object; without one, the exact object can be preselected. */
  export async function selectQuestion(id: string, object = ''): Promise<boolean> {
    const responseObject = id ? '' : object;
    if (draft.value.questionId === id && (!responseObject || draft.value.responseObject === responseObject)) return true;
    if (!(await draft.leaveForm())) return false;
    const selectedQuestion = questions.find((item) => item.id === id);
    if (id && !selectedQuestion) {
      error = 'The selected question changed or was resolved. Choose a current question.';
      return false;
    }
    draft.value.questionId = id;
    draft.value.questionUpdatedAt = selectedQuestion?.updatedAt ?? '';
    if (responseObject) draft.value.responseObject = responseObject;
    draft.changed();
    return true;
  }

  async function save() {
    error = '';
    if (retainedUnconfirmed) {
      error = 'This recheck carries a retained observation that is not confirmed for the selected question. Use retained evidence again, or remove that limitation line to record a manual observation.';
      return;
    }
    if (selection.stale) {
      error = 'The selected question changed or was resolved. Choose a current question.';
      return;
    }
    if (evidenceProblem) {
      error = evidenceProblem;
      return;
    }
    if (recheck) {
      try {
        assertRecheckNonReproduction(
          draft.value.effectState,
          recheck,
          retained?.completeness ?? draft.value.effectCompleteness,
          record.evidencePins,
          retained ? selected : undefined,
          retained?.observedAt ??
            isoFromUtcInput(draft.value.effectObservedAt) ??
            new Date().toISOString(),
        );
      } catch (cause) {
        error = cause instanceof Error ? cause.message : 'Review the comparison conditions.';
        return;
      }
    }
    const manualTime = isoFromUtcInput(draft.value.effectObservedAt);
    const followUpAt = isoFromUtcInput(draft.value.effectFollowUpAt);
    if (
      (!retained && draft.value.effectObservedAt && !manualTime) ||
      (draft.value.effectFollowUpAt && !followUpAt)
    ) {
      error = 'Enter a valid UTC date and time.';
      return;
    }
    const unchanged = draft.capture();
    let responseObject;
    try {
      responseObject = recheck ? recheck.responseObject : selectedCaseResponseObject(record, draft.value.responseObject);
      assertCaseObjectObservationOutcome(allowsObjectOutcome && draft.value.objectOutcome || undefined, recheck ?? undefined,
        retained?.completeness ?? draft.value.effectCompleteness, record.evidencePins, retained ? selected : undefined,
        retained?.observedAt ?? manualTime ?? new Date().toISOString());
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Review the exact-object comparison.'; return; }
    // A retained-prefilled answer is written only against the Case it was checked against: if the original or the
    // baseline is removed or changed after this click, the store refuses the write rather than saving stale evidence.
    const expectedContext = hasRetainedProvenance && bindingCurrent(retainedBinding) ? { expectedResponseContext: JSON.stringify(record) } : {};
    if (
      !(await draft.persist(
        persist,
        {
          ...expectedContext,
          observedEffectReview: {
            state: draft.value.effectState,
            observedAt: retained?.observedAt ?? manualTime ?? new Date().toISOString(),
            sourceClass: retained?.sourceClass ?? draft.value.effectSourceClass,
            source: retained?.source ?? draft.value.effectSource,
            completeness: retained?.completeness ?? draft.value.effectCompleteness,
            evidencePinId: draft.value.effectEvidencePinId || null,
            sightingId: draft.value.effectSightingId || null,
            followUpAt,
            // Source limitations remain on the linked pin; this field records the analyst's additional qualifications.
            limitations: list(draft.value.effectLimitations),
            ...(recheck ? { recheck } : {}),
            ...(responseObject ? { responseObject } : {}),
            ...(allowsObjectOutcome && draft.value.objectOutcome ? { objectOutcome: draft.value.objectOutcome } : {}),
          },
        },
        `Recorded an independent observed-effect review for ${record.domain}.`,
      )) ||
      !unchanged()
    )
      return;
    draft.value.effectLimitations = '';
    retainedBinding = null;
    draft.value.effectEvidencePinId = '';
    draft.value.effectSightingId = '';
    draft.value.effectUsePinMetadata = false;
    draft.value.objectOutcome = '';
  }
</script>

<form
  class="stack"
  data-recovery-form={draft.form}
  aria-labelledby={`effect-review-title-${record.id}`}
  oninput={() => {
    error = '';
    draft.changed();
  }}
  onsubmit={(event) => {
    event.preventDefault();
    void save();
  }}
>
  <strong id={`effect-review-title-${record.id}`}>Record a recheck</strong>
  {#if questions.length || draft.value.questionId}
    <label class="field"
      >Saved question<select
        bind:value={draft.value.questionId}
        onchange={(event) => {
          draft.value.questionUpdatedAt =
            questions.find((item) => item.id === event.currentTarget.value)?.updatedAt ?? '';
          draft.changed();
        }}
        ><option value="">Independent review without a saved question</option
        >{#each questions as item}<option value={item.id}>{item.statement}</option>{/each}</select
      ></label
    >
    {#if recheck}
      <p class="notice"
        ><strong>{recheck.question}</strong><br />Target: {recheck.targetHostname}<br />Compare: {recheck.conditions}</p
      >
      <label class="field"
        >Comparison conditions<select bind:value={draft.value.conditionsMatch}
          >{#each Object.entries(CASE_RECHECK_CONDITIONS) as [value, label]}<option {value}
              >{label}</option
            >{/each}</select
        ></label
      >
      {#if comparisonWarnings.length}<ul class="notice" aria-label="Recheck comparison limitations"
          >{#each comparisonWarnings as warning}<li>{warning}</li>{/each}</ul
        >{/if}
      {#if retainedBaseline?.state === 'ready'}
        <button class="btn" type="button" bind:this={retainedOpener} aria-expanded={retainedOpen} disabled={retainedOpen || draft.state.busy || mutationBusy} onclick={() => void openRetained()}>Use retained evidence</button>
      {:else if retainedBaseline}
        <p class="notice">Retained evidence: {retainedBaseline.reason}</p>
      {/if}
      {#if retainedStatus}<p class="notice" role="status">{retainedStatus}</p>{/if}
      {#if retainedUnconfirmed}<p class="notice" role="status">This recheck carries a retained observation that is not confirmed for the selected question. Use retained evidence again, or remove that limitation line to record a manual observation.</p>{/if}
      {#if retainedOpen && retainedBaseline?.state === 'ready'}
        {const baseline = $derived(retainedBaseline.baseline)}
        <section class="retained-recheck" aria-labelledby={`retained-recheck-${record.id}`}>
          <h5 id={`retained-recheck-${record.id}`} bind:this={retainedHeading} tabindex="-1">Retained evidence for this question</h5>
          <p>Baseline: {baseline.label} · {baseline.source} · {baseline.observationHostname ?? 'no recorded hostname'} · observed {formatEvidenceDate(baseline.observedAt)}. Choose one original this Case references. Its bytes are checked against the reference and read offline; nothing is collected, pinned or saved.</p>
          {#if retainedOriginals.length}
            <label class="field">Original to read<select bind:value={retainedAttachmentId} onchange={resetRetainedResult} disabled={retainedReading}>
              <option value="">Choose an original</option>
              {#each retainedOriginals as attachment, position (attachment.id)}<option value={attachment.id}>{position + 1}. {originalLabel(attachment)}</option>{/each}
            </select></label>
            <button class="btn" type="button" disabled={!retainedAttachmentId || retainedReading} onclick={() => void readRetained()}>{retainedReading ? 'Reading…' : 'Read observation'}</button>
          {:else}
            <p>This Case references no Lookup evidence originals.</p>
          {/if}
          {#if retainedCandidate}
            {const fact = $derived(retainedCandidate.fact)}
            <div class="retained-result" data-eligible={retainedCandidate.eligible}>
              <h6 bind:this={retainedResultHeading} tabindex="-1">{retainedCandidate.eligible ? 'Can prefill this recheck' : 'Cannot answer this question'}</h6>
              {#if fact}
                <dl>
                  <div><dt>{fact.category === 'registration' ? 'Registrable scope' : 'Observed hostname'}</dt><dd>{fact.observationHostname ?? 'Not recorded'}</dd></div>
                  <div><dt>Field</dt><dd>{fact.label}</dd></div>
                  <div><dt>Source</dt><dd>{fact.source}</dd></div>
                  <div><dt>Measured observation time</dt><dd>{formatEvidenceDate(fact.observedAt)}</dd></div>
                  <div><dt>Completeness</dt><dd>{fact.completeness}{fact.truncated ? ' (truncated)' : ''}</dd></div>
                  <div><dt>Value</dt><dd>{fact.value ?? 'Not recorded'}</dd></div>
                </dl>
                {#if fact.limitations.length}<details><summary>Limits of this observation</summary><ul>{#each fact.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>{/if}
              {/if}
              {#if retainedCandidate.reasons.length}<ul class="notice" aria-label="Why this observation cannot answer the question">{#each retainedCandidate.reasons as reason}<li>{reason}</li>{/each}</ul>{/if}
              {#if retainedCandidate.eligible}<button class="btn primary" type="button" onclick={() => void useRetained()}>Use in recheck</button>{/if}
            </div>
          {/if}
          {#if retainedMonitor?.rows.length}
            <div class="retained-monitor">
              <h6>Monitor context only</h6>
              <p>Monitor keeps a compact Fast value and its scan time, without a per-source observation time, source or completeness, so it cannot date or answer this recheck.</p>
              <ul>{#each retainedMonitor.rows as row}<li>{row.watchlist}: {row.value ?? 'No value recorded'} · latest watchlist check {formatEvidenceDate(row.latestWatchlistCheck)}, not when this value was observed</li>{/each}</ul>
              {#if retainedMonitor.omitted}<p>{retainedMonitor.omitted} more Monitor records are not listed.</p>{/if}
            </div>
          {:else if retainedMonitorUnavailable}<p>Monitor context could not be read. Nothing was changed.</p>{/if}
          <button class="btn" type="button" onclick={() => void closeRetained()}>Cancel</button>
        </section>
      {/if}
    {/if}
  {/if}
  <CaseEvidencePinSelect
    label={mode === 'quick' ? 'Current evidence' : 'Evidence pin'}
    pins={record.evidencePins}
    bind:value={draft.value.effectEvidencePinId}
    emptyLabel="Enter a manual observation"
    onselect={(id) => {
      draft.value.effectUsePinMetadata = Boolean(id);
      draft.changed();
    }}
  />
  {#if recheck?.responseObject}<p class="notice">Object: {recheck.responseObject.kind.replaceAll('_', ' ')} · {recheck.responseObject.identifier}. Current evidence must explicitly concern this same object.</p>
  {:else if recheck}<p class="notice">This question covers {recheck.targetHostname}. To record an outcome for a specific object, choose a question that names it.</p>
  {:else}<CaseResponseObjectSelect {record} label="Object independently observed" bind:value={draft.value.responseObject} />{/if}
  {#if allowsObjectOutcome}
  <label class="field">Independent object outcome<select bind:value={draft.value.objectOutcome}><option value="">No object outcome</option>{#each CASE_RESPONSE_OBJECT_OUTCOMES as outcome}<option value={outcome}>{outcome.replaceAll('_', ' ')}</option>{/each}</select><small>Record a change only when complete checks of the same item can be compared. A failed check is not evidence of removal.</small></label>
  {/if}
  {#if selected}
    <label class="choice source-choice"
      ><input type="checkbox" bind:checked={draft.value.effectUsePinMetadata} />Use selected source details</label
    >
  {/if}
  {#if evidenceProblem}<p class="notice" role="status">{evidenceProblem}</p>{/if}
  {#if retained}
    <p class="notice">Uses the source, time and completeness of the selected evidence.</p>
  {/if}
  <div class="two-columns">
    <label class="field"
      >Observed effect<select bind:value={draft.value.effectState}
        >{#each CASE_OBSERVED_EFFECT_STATES as value}<option {value}
            >{value.replaceAll('_', ' ')}</option
          >{/each}</select
      ></label
    >
    {#if !retained}
      <div class="field"
        ><label for={`effect-observation-time-${record.id}`}
          >{mode === 'quick' ? 'Observed at' : 'Observation time'}</label
        ><input
          id={`effect-observation-time-${record.id}`}
          bind:this={observationTimeInput}
          type="datetime-local"
          {...utcDateTimeInputAttributes}
          bind:value={draft.value.effectObservedAt}
          aria-describedby={`effect-time-${record.id}`}
        /><small id={`effect-time-${record.id}`}
          >UTC. Leave blank to record an observation made now.</small
        ></div
      >
      <label class="field"
        >Source class<select bind:value={draft.value.effectSourceClass}
          >{#each sourceClasses as value}<option {value}>{value}</option>{/each}</select
        ></label
      >
      <label class="field"
        >{mode === 'quick' ? 'Source' : 'Separately attributed source'}<input
          bind:value={draft.value.effectSource}
          maxlength="80"
          required
        /></label
      >
      <label class="field"
        >Completeness<select bind:value={draft.value.effectCompleteness}
          >{#each CASE_PIN_COMPLETENESS as value}<option {value}>{value}</option>{/each}</select
        ></label
      >
    {/if}
    <div class="field"
      ><label for={`effect-follow-up-${record.id}`}
        >{mode === 'quick' ? 'Follow up at' : 'Scheduled local follow-up'}</label
      ><input
        id={`effect-follow-up-${record.id}`}
        type="datetime-local"
        {...utcDateTimeInputAttributes}
        bind:value={draft.value.effectFollowUpAt}
        aria-describedby={`effect-follow-up-timezone-${record.id}`}
      /><small id={`effect-follow-up-timezone-${record.id}`}>UTC</small></div
    >
  </div>
  <details>
    <summary>Additional context</summary>
    <div class="stack">
      <label class="field"
        >Existing sighting<select bind:value={draft.value.effectSightingId}
          ><option value="">No sighting</option>{#each record.sightings as sighting}<option
              value={sighting.id}>{sighting.state.replaceAll('_', ' ')} · {sighting.source}</option
            >{/each}</select
        ></label
      >
    </div>
  </details>
  <label class="field"
    >Limitations <small>one per line</small><textarea
      bind:value={draft.value.effectLimitations}
      maxlength="2000"
      rows="2"></textarea></label
  >
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  <button
    class="btn"
    type="submit"
    disabled={draft.state.busy ||
      mutationBusy ||
      Boolean(evidenceProblem) ||
      (mode === 'quick' && draft.value.effectState === 'not_checked')}
    >{mode === 'quick' ? 'Record independent outcome' : 'Record independent review'}</button
  >
  <CaseDraftRecovery {draft} />
</form>

<style>
  .source-choice {
    min-height: 44px;
  }
  .retained-recheck,.retained-result,.retained-monitor{display:grid;gap:10px;min-width:0;overflow-wrap:anywhere}
  .retained-recheck{padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm)}
  .retained-recheck h5,.retained-recheck h6{margin:0;font:650 var(--text-sm)/1.4 var(--font-sans)}
  .retained-recheck p,.retained-recheck li{margin:0;font-size:var(--text-xs);line-height:1.6}
  .retained-result dl{display:grid;gap:6px;margin:0}
  .retained-result dl>div{display:grid;grid-template-columns:minmax(0,12rem) minmax(0,1fr);gap:8px}
  .retained-result dt{font-weight:650}.retained-result dd{margin:0;min-width:0}
  @media (max-width:600px){.retained-result dl>div{grid-template-columns:minmax(0,1fr);gap:2px}}
</style>
