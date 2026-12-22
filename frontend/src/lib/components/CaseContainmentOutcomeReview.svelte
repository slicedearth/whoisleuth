<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import type { PersistCaseOperation } from '#lib/analysis/case-response-stage.ts';
  import {
    CONTAINMENT_REHEARSAL_RESULT_LABELS,
    CONTAINMENT_CONTROL_LAYERS,
    MAX_REHEARSAL_OUTPUT_BYTES,
    readContainmentRehearsalDocument,
  } from '../../../../packages/cases/case-containment-rehearsal.mts';
  import {
    CONTAINMENT_OUTCOME_REVIEW_FILE_NAME,
    MAX_OUTCOME_REVIEW_PROPOSALS,
    OUTCOME_OBSERVATION_STATES,
    OUTCOME_REPORT_CATEGORIES,
    OUTCOME_TARGET_STATES,
    formatContainmentOutcomeReview,
    reviewContainmentOutcome,
    type ContainmentOutcomeReview,
    type ContainmentProposal,
    type OutcomeReportCategory,
  } from '../../../../packages/cases/case-control-outcome-review.mts';
  import type { containmentProposalFiles } from '../../../../packages/cases/case-containment-proposal.mts';
  import { parseBoundedJson } from '../../../../packages/analysis/bounded-json.mts';
  import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';
  import { prepareCaseAttachmentFiles, readSelectedCaseFileBodies, retainCaseAttachments } from '#lib/case-attachments.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';

  let { record, mutationBusy, persistOperation, toggle, proposals: proposalFiles }: {
    record: CaseRecord; toggle: HTMLElement;
    proposals: ReturnType<typeof containmentProposalFiles>;
    mutationBusy: boolean; persistOperation: PersistCaseOperation;
  } = $props();
  let proposals = $state.raw<ContainmentProposal[]>([]), unreadable = $state(0), loadState = $state<'idle' | 'loading' | 'ready'>('idle');
  let loadedKey = $state(''), readingKey = $state(''), reviewedContext = $state(''), selectedId = $state(''), review = $state.raw<ContainmentOutcomeReview | null>(null), signature = $state('');
  let error = $state(''), message = $state(''), saving = $state(false), owner = $state('');
  let heading = $state<HTMLHeadingElement>();
  let active = true, readGeneration = 0;
  onDestroy(() => { active = false; });
  const reviewed = $derived(proposalFiles.reviewed);
  const retained = $derived(reviewed.slice(-MAX_OUTCOME_REVIEW_PROPOSALS));
  const omitted = $derived(Math.max(0, reviewed.length - retained.length));
  const withoutReview = $derived(proposalFiles.withoutReview);
  const retainedKey = $derived(JSON.stringify([record.id, retained.map(item => [item.id, item.digestSha256, item.byteLength, item.retainedAt])]));
  const currentSignature = $derived(JSON.stringify([record.id, record.updatedAt, selectedId, retainedKey]));
  $effect(() => {
    if (owner !== record.id) { owner = record.id; readGeneration++; proposals = []; unreadable = 0; loadState = 'idle'; loadedKey = ''; selectedId = ''; review = null; error = ''; message = ''; }
    else if ((loadState === 'ready' && loadedKey !== retainedKey) || (loadState === 'loading' && readingKey !== retainedKey)) {
      // A changed retained set supersedes a completed or an in-progress read; a fresh read is allowed.
      readGeneration++; proposals = []; loadState = 'idle'; loadedKey = ''; readingKey = ''; selectedId = ''; review = null;
      message = 'The retained proposals changed. Read them again before comparing.';
    }
    if (review && signature !== currentSignature) { review = null; message = 'The Case or proposal changed. Review the outcome again.'; }
  });
  async function load() {
    error = ''; message = ''; review = null; loadState = 'loading';
    const generation = ++readGeneration, key = retainedKey, selection = [...retained];
    readingKey = key;
    try {
      // Enforce the file bound from the retained reference before any body is read.
      const admissible = selection.filter(item => item.byteLength > 0 && item.byteLength <= MAX_REHEARSAL_OUTPUT_BYTES);
      const bodies = admissible.length ? await readSelectedCaseFileBodies(admissible) : [];
      const next: ContainmentProposal[] = [];
      let failed = selection.length - admissible.length;
      for (const body of bodies) {
        if (!body || body.file.size !== body.attachment.byteLength) { failed++; continue; }
        try {
          const bytes = new Uint8Array(await body.file.arrayBuffer());
          if (await sha256ArtifactBytes(bytes) !== body.attachment.digestSha256) throw new TypeError('Retained bytes do not match their reference.');
          const rehearsal = readContainmentRehearsalDocument(parseBoundedJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { label: 'Retained containment rehearsal', maximumBytes: MAX_REHEARSAL_OUTPUT_BYTES }));
          next.push({ attachment: { id: body.attachment.id, digestSha256: body.attachment.digestSha256, byteLength: body.attachment.byteLength, retainedAt: body.attachment.retainedAt }, rehearsal });
        } catch { failed++; }
      }
      // Discard a read that a later read, another Case or a changed retained set has superseded.
      if (!active || generation !== readGeneration) return;
      if (key !== retainedKey) { loadState = 'idle'; readingKey = ''; message = 'The retained proposals changed during the read. Read them again before comparing.'; return; }
      proposals = next.sort((left, right) => Date.parse(left.attachment.retainedAt) - Date.parse(right.attachment.retainedAt) || (left.attachment.id < right.attachment.id ? -1 : 1));
      unreadable = failed;
      loadedKey = key;
      readingKey = '';
      selectedId = '';
      loadState = 'ready';
    } catch (cause) {
      if (generation !== readGeneration) return;
      loadState = 'idle'; readingKey = '';
      error = cause instanceof Error ? cause.message : 'Retained proposals could not be read.';
    }
  }
  async function compare() {
    error = ''; message = '';
    try {
      if (loadedKey !== retainedKey) throw new Error('The retained proposals changed. Read them again before comparing.');
      review = reviewContainmentOutcome(record, proposals, selectedId, new Date().toISOString());
      reviewedContext = JSON.stringify(record);
      signature = currentSignature;
      await tick();
      heading?.focus();
    } catch (cause) {
      review = null;
      error = cause instanceof Error ? cause.message : 'The outcome review could not be prepared.';
    }
  }
  function current() {
    if (!review || signature !== currentSignature || loadedKey !== retainedKey) throw new Error('Review the current outcome before saving or downloading.');
    return review;
  }
  async function save() {
    if (saving || mutationBusy) return;
    saving = true; error = ''; message = '';
    try {
      const selected = current(), caseId = record.id, expected = currentSignature;
      const files = await prepareCaseAttachmentFiles([new File([JSON.stringify(selected, null, 2)], CONTAINMENT_OUTCOME_REVIEW_FILE_NAME, { type: 'application/json' })], 'Containment outcome review', null);
      if (!active || caseId !== record.id || expected !== currentSignature) { error = 'The Case changed while the review was prepared. Nothing was saved; review it again.'; return; }
      const counts = selected.counts;
      const reviewSummary = {
        title: 'Containment outcome review', reviewedAt: selected.generatedAt, reportDigestSha256: files[0]!.attachment.digestSha256,
        completeness: 'inconclusive' as const,
        summary: `Proposal ${selected.proposal.digestSha256}: ${counts.laterChangeRecorded} later comparable changes (cause not established), ${counts.stillObserved} still observed, ${counts.reportedNotIndependentlyObserved} linked report only, ${counts.acknowledgedOnly} linked acknowledgement only, ${counts.unassessed} unassessed, ${counts.noLinkedEvidence} without linked evidence. Case status and actions were not changed.`,
        limitations: ['Reports and acknowledgements are recorded claims linked through this proposal’s review summary; later comparable observations do not establish cause.', 'This review does not close the Case or perform any control.'],
      };
      const source = proposals.find(item => item.attachment.id === selected.proposal.attachmentId);
      if (!source) throw new Error('The reviewed proposal is no longer loaded. Read the retained proposals again.');
      const expectedSource = { responseContext: reviewedContext, attachment: source.attachment };
      if (await persistOperation(() => retainCaseAttachments(caseId, files, { reviewSummary, expectedSource }), 'Saved the containment outcome review as a Case file.', () => (heading?.isConnected ? heading : (toggle ?? null))))
        message = 'Outcome review saved. No action, closure or Case status was changed.';
      else message = 'The save was not confirmed. Check retained files before retrying.';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'The outcome review save was not confirmed.';
    } finally { saving = false; }
  }
  const layerLabel = (layer: keyof typeof CONTAINMENT_CONTROL_LAYERS | null) => layer ? CONTAINMENT_CONTROL_LAYERS[layer].label : 'Unsupported or unreadable rule';
  const categories = Object.keys(OUTCOME_REPORT_CATEGORIES) as OutcomeReportCategory[];

  function reportTimes(reports: ContainmentOutcomeReview['targets'][number]['reports'], category: OutcomeReportCategory) {
    return reports
      .filter(item => item.category === category)
      .map(item => `${item.occurredAt} (${item.sourceClass})`)
      .join('; ') || 'none';
  }
</script>

<div class="body">
  <p>Compare one saved reviewed proposal with the action events that cite its review summary, and with later comparable observations of its exact objects. Nothing is sent, applied, scheduled or closed.</p>
  {#if withoutReview}<p>{withoutReview} rehearsal file{withoutReview === 1 ? ' has' : 's have'} no recorded review summary and {withoutReview === 1 ? 'is' : 'are'} not treated as a reviewed proposal.</p>{/if}
  {#if omitted}<p>Only the latest {MAX_OUTCOME_REVIEW_PROPOSALS} reviewed proposals are read; {omitted} earlier {omitted === 1 ? 'one is' : 'ones are'} not shown.</p>{/if}
  {#if !retained.length}<p>No reviewed containment rehearsal is saved in this Case yet.</p>
  {:else}
    <button class="btn" type="button" disabled={loadState === 'loading'} onclick={() => void load()}>{loadState === 'loading' ? 'Reading retained proposals…' : 'Read retained proposals'}</button>
  {/if}
  {#if loadState === 'ready'}
    {#if unreadable}<p role="alert">{unreadable} retained proposal file{unreadable === 1 ? ' was' : 's were'} missing or unreadable and {unreadable === 1 ? 'was' : 'were'} not compared.</p>{/if}
    {#if proposals.length}
      <fieldset disabled={mutationBusy || saving}><legend>Reviewed proposal</legend>
        {#each proposals as item (item.attachment.id)}
          <label class="choice"><input type="radio" name={`outcome-proposal-${record.id}`} value={item.attachment.id} bind:group={selectedId} /><span>{layerLabel(item.rehearsal.control.layer)} · {item.rehearsal.control.scope?.replaceAll('_', ' ') ?? 'unread scope'} · {CONTAINMENT_REHEARSAL_RESULT_LABELS[item.rehearsal.result]}<small>Retained {item.attachment.retainedAt} · {item.attachment.digestSha256.slice(0, 23)}…</small></span></label>
        {/each}
      </fieldset>
      <button class="btn" type="button" disabled={!selectedId || mutationBusy || saving} onclick={() => void compare()}>Compare outcome evidence</button>
    {/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if review}
    <section class="result" aria-label="Containment outcome review">
      <h5 bind:this={heading} tabindex="-1">Outcome evidence for the selected proposal</h5>
      <p>Case status {review.case.recordedStatus} (unchanged) · {review.counts.laterChangeRecorded} later comparable change · {review.counts.reportedNotIndependentlyObserved} linked report only · {review.counts.acknowledgedOnly} linked acknowledgement only · {review.counts.unassessed} unassessed · {review.counts.noLinkedEvidence} without linked evidence</p>
      {#if review.proposal.reportLink !== 'review_summary_pin'}<p role="alert">This proposal has no unique review summary in the Case, so no report can be linked to it.</p>{/if}
      {#each review.targets as target (target.inputId)}
        <article aria-label={`Outcome for ${target.objectKind ?? 'object'} on ${target.host ?? 'unretained object'}`}>
          <h6>{target.objectKind?.replaceAll('_', ' ') ?? 'Object'} on {target.host ?? 'an unretained object'} · {OUTCOME_TARGET_STATES[target.state]}</h6>
          <div class="columns">
            <section aria-label="Planned">
              <strong>Plan</strong>
              <small>Rehearsal outcome: {target.plannedOutcome.replaceAll('_', ' ')}</small>
              {#if target.otherProposals.length}
                <small>Other retained proposals also name this object: {target.otherProposals.length} (context only)</small>
              {/if}
            </section>
            <section aria-label="Reported">
              <strong>Reported (linked to this proposal)</strong>
              {#each categories as category}
                <small>{OUTCOME_REPORT_CATEGORIES[category]}: {reportTimes(target.reports, category)}</small>
              {/each}
              {#if target.contextReports.length}
                <small>Context, not linked: {target.contextReports.length} scoped event{target.contextReports.length === 1 ? '' : 's'}</small>
              {/if}
              {#if target.unscopedReports}
                <small>Not associated: {target.unscopedReports} event{target.unscopedReports === 1 ? '' : 's'} without recorded object scope</small>
              {/if}
            </section>
            <section aria-label="Observed">
              <strong>Observed</strong>
              {#each target.observations as item (item.reviewId)}
                <small>{item.observedAt}: {OUTCOME_OBSERVATION_STATES[item.state]}</small>
              {:else}
                <small>No observation of this exact object by the review time.</small>
              {/each}
              {#each target.hostObservations as item (item.reviewId)}
                <small>Host-level context {item.observedAt}: {item.recordedState.replaceAll('_', ' ')}, not assessed for this object</small>
              {/each}
            </section>
          </div>
        </article>
      {/each}
      <details><summary>Review text and boundaries</summary>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -- the named scroll region gives keyboard access to the full text -->
        <div class="text-scroll" role="region" tabindex="0" aria-label="Outcome review text"><pre>{formatContainmentOutcomeReview(review)}</pre></div></details>
      <div class="buttons">
        <button class="btn" type="button" onclick={() => { try { downloadLocalFile(new Blob([JSON.stringify(current(), null, 2)], { type: 'application/json' }), CONTAINMENT_OUTCOME_REVIEW_FILE_NAME); } catch (cause) { error = cause instanceof Error ? cause.message : 'The outcome review could not be downloaded.'; } }}>Download outcome review</button>
        <button class="btn" type="button" disabled={saving || mutationBusy} onclick={() => void save()}>Save outcome review in Case</button>
      </div>
    </section>
  {/if}
  <p role="status" aria-label="Containment outcome status">{message}</p>
</div>

<style>
  .body, fieldset, .result, article, .columns section { min-width: 0; }
  .body, fieldset, .result, article { display: grid; gap: 10px; }
  .body { padding-block: 12px; }
  summary { cursor: pointer; min-height: 32px; padding-block: 6px; }
  fieldset { border: 0; margin: 0; padding: 0; }
  legend { font-size: var(--text-sm); font-weight: 600; margin-bottom: 8px; }
  .choice { display: flex; align-items: start; gap: 8px; min-height: 36px; }
  .choice input { flex: none; margin-top: 4px; }
  small { display: block; color: var(--muted); }
  p, h5, h6 { margin: 0; }
  h6 { font-size: var(--text-xs); }
  p, label, small, strong { font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere; }
  article { border-top: 1px solid var(--border); padding-top: 8px; }
  .columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .columns section { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px; display: grid; gap: 4px; align-content: start; }
  pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--text-xs); }
  .text-scroll { max-height: 420px; overflow: auto; min-width: 0; }
  .text-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
  button { white-space: normal; max-width: 100%; justify-self: start; }
  [role='status']:empty { display: none; }
  @media (max-width: 760px) { .columns { grid-template-columns: minmax(0, 1fr); } }
</style>
