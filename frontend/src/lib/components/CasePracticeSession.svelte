<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { createCasePracticeSession, CASE_PRACTICE_INTAKE_TEXT, reviewCasePracticeInput, previewCasePracticeContainment, casePracticeDefinition, casePracticeRoutes, casePracticeJourneyActions, casePracticeJourneyMaterials, casePracticeFeedback, casePracticeIdentityReview, type CasePracticeScenario } from '#lib/analysis/case-practice.ts';
  import { caseSelectedEvidenceSourceLimitations } from '../../../../packages/cases/case-evidence-links.mts';
  import { provideDocumentCaseDraftStorage } from '#lib/controllers/case-draft.svelte.ts';
  import type { PersistCaseResponse } from '#lib/analysis/case-response-stage.ts';
  import { restoreSubmittedFocus } from '#lib/controllers/submitted-draft.ts';
  import CaseObservationStage from './CaseObservationStage.svelte';
  import CaseAssessmentStage from './CaseAssessmentStage.svelte';
  import CaseRecheckReview from './CaseRecheckReview.svelte';
  import CaseEvidenceFact from './CaseEvidenceFact.svelte';
  import CaseRequestedEvidence from './CaseRequestedEvidence.svelte';
  import CaseAssessmentComparison from './CaseAssessmentComparison.svelte';
  import CaseIncidentCoverage from './CaseIncidentCoverage.svelte';
  import CasePracticeInference from './CasePracticeInference.svelte';
  import CasePracticeWalkthrough from './CasePracticeWalkthrough.svelte';
  import CaptureConditionMatrix from './CaptureConditionMatrix.svelte';
  import CaseImageLineage from './CaseImageLineage.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import { casePracticeCaptureContexts, casePracticeImageLineage } from '#lib/analysis/case-practice.ts';
  import '#lib/components/case-response-stage.css';

  type PracticeStep = 'evidence' | 'assessment' | 'recheck';
  let { onreset, scenario, visible = true, startStep = 'evidence', stepRequest = null }: {
    onreset: () => void; scenario: CasePracticeScenario; visible?: boolean;
    /** The step a task-first entry opens on; the practice itself is unchanged. */
    startStep?: PracticeStep;
    /** A later request to show a step of this same practice, without discarding it. */
    stepRequest?: Readonly<{ step: PracticeStep; nonce: number }> | null;
  } = $props();
  const session = createCasePracticeSession(untrack(() => scenario));
  const captureContexts = casePracticeCaptureContexts(untrack(() => scenario));
  const imageLineage = untrack(() => scenario) === 'requested-amendment' ? casePracticeImageLineage() : null;
  const definition = $derived(casePracticeDefinition(scenario));
  const routes = $derived(casePracticeRoutes(scenario));
  const suppliedEvidence = session.read().evidencePins;
  const initialPinIds = suppliedEvidence.map(pin => pin.id);
  provideDocumentCaseDraftStorage(session.storage);
  // Session operations replace detached records; keep them cloneable for the
  // same audience projections used by the saved-workspace workflow.
  let record = $state.raw(session.read());
  const feedback = $derived(casePracticeFeedback(record, initialPinIds, scenario));
  const identityReview = $derived(scenario === 'identity-actions' ? casePracticeIdentityReview() : null);
  const sourceQualifications = $derived(caseSelectedEvidenceSourceLimitations(record.evidencePins, record.evidenceLinks, record.evidencePins.map(pin => pin.id)));
  let step = $state<string>(untrack(() => startStep));
  let handledStepRequest = untrack(() => stepRequest?.nonce ?? 0);
  $effect(() => {
    if (!stepRequest || stepRequest.nonce === handledStepRequest) return;
    handledStepRequest = stepRequest.nonce;
    void select(stepRequest.step);
  });
  let packetComparisonOpen = $state(false);
  let inferenceOpen = $state(false);
  $effect(() => { if (!visible || step !== 'response') packetComparisonOpen = false; });
  $effect(() => { if (!visible || step !== 'assessment') inferenceOpen = false; });
  let message = $state('');
  let mutationBusy = $state(false);
  let live = true;
  const steps = $derived([{ id: 'evidence', label: 'Pin a fact' }, { id: 'assessment', label: 'Record a conclusion' }, { id: 'recheck', label: 'Review a later check' },
    ...(['credential-form', 'requested-amendment'].includes(scenario) ? [{ id: 'response', label: scenario === 'credential-form' ? 'Try two separate reports' : 'Prepare requested evidence' }] : [])]);
  const materials = $derived(scenario === 'credential-form' ? casePracticeJourneyMaterials(record) : []);
  const journeyActions = $derived(casePracticeJourneyActions(record));
  const materialSignature = $derived(JSON.stringify(materials));
  let pageCopyReviewed = $state(false);
  let adCopyReviewed = $state(false);
  let reviewedSignature = $state('');
  let sourceReview = $state.raw<Awaited<ReturnType<typeof reviewCasePracticeInput>> | null>(null);
  let containment = $state.raw<Awaited<ReturnType<typeof previewCasePracticeContainment>> | null>(null);
  let practiceAudience = $state<'internal' | 'trusted' | 'public'>('internal'), includeSupportingPin = $state(true), localReviewBusy = $state(false);
  let sourceHeading = $state<HTMLHeadingElement>(), containmentHeading = $state<HTMLHeadingElement>();
  const localReviewScope = $derived(JSON.stringify([record.id, record.updatedAt, record.assertions, record.evidencePins, practiceAudience, includeSupportingPin]));
  let reviewedScope = $state('');
  $effect(() => { if (reviewedScope !== localReviewScope) { sourceReview = null; containment = null; } });
  $effect(() => { materialSignature; pageCopyReviewed = false; adCopyReviewed = false; reviewedSignature = ''; });
  onDestroy(() => { live = false; session.close(); });

  const persist: PersistCaseResponse = async (patch, success, focusFallback, receipt) => {
    if (mutationBusy || !live) return false;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    mutationBusy = true;
    try {
      record = session.edit(patch, receipt);
      message = patch.evidencePin ? 'Evidence added.' : patch.decision ? 'Conclusion recorded.' : patch.observedEffectReview ? 'Later check recorded.' : success;
      return true;
    } catch (cause) { message = cause instanceof Error ? cause.message : 'The practice change was not saved.'; return false; }
    finally {
      mutationBusy = false; await tick();
      if (live) restoreSubmittedFocus(origin, focusFallback?.() ?? origin, origin?.closest('form'));
    }
  };
  async function select(id: string) {
    step = id; await tick();
    if (live) document.getElementById(`practice-${id}`)?.focus();
  }
  async function advanceJourney(operation: 'prepare' | 'deliver' | 'close-page') {
    if (!live || mutationBusy) return;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const owner = document.getElementById('practice-response')?.closest('.case-practice');
    mutationBusy = true;
    try {
      record = session.journey(operation, reviewedSignature);
      message = operation === 'prepare' ? 'Both drafts are ready to review.'
        : operation === 'deliver' ? 'Two simulated deliveries recorded. Only the page report was acknowledged.'
        : 'The page review is closed. The advertisement remains unresolved.';
    } catch (cause) { message = cause instanceof Error ? cause.message : 'The practice step could not be recorded.'; }
    finally { mutationBusy = false; await tick(); if (live) restoreSubmittedFocus(origin, document.getElementById('practice-response'), owner); }
  }
  async function reviewSupplied(kind: 'source' | 'containment') {
    if (!live || localReviewBusy || mutationBusy) return;
    localReviewBusy = true;
    const selectedScope = localReviewScope;
    try {
      if (kind === 'source') {
        const reviewed = await reviewCasePracticeInput(record);
        if (!live || selectedScope !== localReviewScope) return;
        sourceReview = reviewed;
      } else {
        const reviewed = await previewCasePracticeContainment(record, practiceAudience, includeSupportingPin);
        if (!live || selectedScope !== localReviewScope) return;
        containment = reviewed;
      }
      reviewedScope = selectedScope;
      message = kind === 'source' ? 'Text review ready.' : 'Handoff preview ready.';
      await tick(); if (live) (kind === 'source' ? sourceHeading : containmentHeading)?.focus();
    } catch { if (live) message = 'The practice review could not be prepared. Your practice edits remain available.'; }
    finally { if (live) localReviewBusy = false; }
  }
</script>

<section class="case-practice" aria-labelledby="case-practice-title">
  <header><div><h2 id="case-practice-title" tabindex="-1">Practise a case review</h2><p><strong>{definition.title}</strong></p><p>Use the Case forms with sample evidence. Practice edits disappear when you restart, reload or leave this page. No reports are sent.</p></div><button class="btn" type="button" onclick={onreset} disabled={mutationBusy}>Discard practice and restart</button></header>
  <nav aria-label="Case practice steps">{#each steps as item, index}<button class="btn" type="button" aria-current={step === item.id ? 'step' : undefined} onclick={() => void select(item.id)}>{index + 1}. {item.label}</button>{/each}</nav>
  <p class="practice-status" role="status">{message}</p>
  <div hidden={step !== 'evidence'}>
    <h3 id="practice-evidence" tabindex="-1">Pin a fact with its source</h3>
    <p>{definition.observation}</p>
    <p>Pick one fact to record. Use the source and time shown on that fact.</p>
    {#each record.evidencePins.filter((_, index) => index !== 1) as pin}<CaseEvidenceFact {pin} />{/each}
    {#if captureContexts}<section aria-label="Fictional capture conditions">
      <p>Compare the phone and desktop settings. The later attempt doesn’t say how it was made. These records describe capture conditions, not the images.</p>
      <CaptureConditionMatrix {...captureContexts} active={visible && step === 'evidence'} firstPage="" secondPage="" choosePage={() => {}} />
    </section>{/if}
    {#if imageLineage}<details class="practice-local"><summary>Review fictional image history</summary>
      <p>The records describe an outlined copy of a redacted image. The next record back doesn’t describe its edits. No images are included, so we can’t verify the changes.</p>
      <CaseImageLineage review={imageLineage} />
      <p>An export of the selected image would describe the file it came from, not include that earlier image.</p>
    </details>{/if}
    {#if identityReview}<details class="practice-local"><summary>Review the account and device actions</summary>
      <p>Some entries describe what appeared on screen. Others say what a person did. Neither tells us what happened to the account afterwards.</p>
      <ol aria-label="Supplied identity action mechanisms">{#each identityReview.stages as stage}<li><strong>{stage.id.replaceAll('-', ' ')} · {stage.basis.replaceAll('_', ' ')}</strong><p>{stage.description}</p><p>{stage.source} · occurrence time {stage.occurredAt ?? 'unknown'}</p></li>{/each}</ol>
    </details>{/if}
    {#if scenario === 'dependent-sources'}<details class="practice-local"><summary>Review source reuse and disclosure</summary>
      <p>The provider says it used the original report, so the two records aren’t separate confirmations.</p>
      <p>In <strong>Record a conclusion</strong>, cite <strong>Provider explicitly reused the report</strong>. Come back here, open <strong>Evidence relationships and shared sources</strong>, and choose your conclusion under <strong>Trace sources for</strong>.</p>
      {#each sourceQualifications as limitation}<p>{limitation}</p>{:else}<p>No known shared-source relationship is retained. That does not establish independence.</p>{/each}
      <p>A handoff can note that sources overlap without sharing the private notes about how they are linked.</p>
    </details>{/if}
    {#if scenario === 'credential-form'}
      <details class="practice-local"><summary>Try source-linked offline review</summary>
        <p>Find IP addresses and labelled hashes in the sample text, and see how the report describes the ad and phone capture.</p>
        <pre>{CASE_PRACTICE_INTAKE_TEXT}</pre>
        <button class="btn" type="button" disabled={localReviewBusy || mutationBusy} onclick={() => void reviewSupplied('source')}>Review supplied text and context</button>
        {#if sourceReview}<section aria-label="Fictional source-linked review"><h4 bind:this={sourceHeading} tabindex="-1">Source-linked review</h4>
          <p>{sourceReview.intake.indicators.length} literal indicators · {sourceReview.intake.indicatorCoverage.state}.</p>
          <ul>{#each sourceReview.intake.indicators as indicator}<li>{indicator.kind}: <code>{indicator.value}</code> · {indicator.location.partId}</li>{/each}</ul>
          <p>Text checksum: <code>{sourceReview.intake.source.digestSha256}</code></p>
          <p>Reported context: {sourceReview.intake.distributionContext?.channel} · {sourceReview.intake.distributionContext?.vantageLabel}.</p>
          <h5>Registration history</h5><p>{sourceReview.history.summary}</p>
          <details><summary>Inspect the source-linked review reports</summary><pre>{JSON.stringify(sourceReview, null, 2)}</pre></details>
        </section>{/if}
      </details>
    {/if}
    {#if scenario === 'provider-resolved'}<p>Provider-reported outcome: <strong>{record.actions[0]!.providerOutcome?.replaceAll('_', ' ')}</strong>. No independent recheck is pre-recorded.</p>{/if}
    <CaseObservationStage {record} mode="quick" initialPinSource="" {mutationBusy} {persist} />
  </div>
  <div hidden={step !== 'assessment'}>
    <h3 id="practice-assessment" tabindex="-1">Explain what the evidence supports</h3>
    <p>Choose a conclusion, link the facts behind it and say what’s still unknown. {definition.assessment}</p>
    {#if 'inference' in definition}<details class="practice-local" bind:open={inferenceOpen}><summary>Find the weak inference</summary>
      {#if inferenceOpen && visible && step === 'assessment'}<CasePracticeInference exercise={definition.inference} evidence={suppliedEvidence} />{/if}
    </details>{/if}
    <details><summary>Compare an adequate and an inadequate report</summary><p><strong>Better report:</strong> {definition.adequate}</p><p><strong>What to avoid:</strong> {definition.inadequate}</p>{#each routes as route}<p><strong>{route.platformLabel}: {route.label}</strong> · reviewed {route.reviewedAt}, recheck before {route.reviewAfter}. See Resources for the reporting guide. {route.privacyNote}</p>{/each}</details>
    <CaseAssessmentStage {record} mode="quick" {mutationBusy} {persist} onmessage={value => message = value} />
    {#if scenario === 'trust-claim'}<CaseAssessmentComparison record={{ ...record, assertions: record.assertions.filter(assertion => assertion.kind === 'hypothesis') }} />{/if}
  </div>
  {#if scenario === 'credential-form'}
    <div hidden={step !== 'response'} class="practice-response">
      <h3 id="practice-response" tabindex="-1">Review the page and ad separately</h3>
      <p>The page requests login details. The sample ad was linked to the offer. Open <strong>Exact incident-object coverage</strong> to see each item and follow what happens to its report.</p>
      <CaseIncidentCoverage {record} />
      <details class="practice-local" bind:open={packetComparisonOpen}><summary>Compare fictional response drafts</summary>
        {#if packetComparisonOpen && visible && step === 'response'}<DeferredSurface load={() => import('./CasePracticePacketComparison.svelte')} props={{}}
          loadingLabel="Opening fictional packet comparison." unavailableLabel="The fictional packet comparison could not be opened." />{/if}
      </details>
      <details class="practice-local"><summary>Preview the separate internal follow-up</summary>
        <p>Choose who will see the follow-up request, then see what the handoff would include.</p>
        <label>Practice handoff audience<select bind:value={practiceAudience} disabled={localReviewBusy}><option value="internal">Internal</option><option value="trusted">Trusted recipient</option><option value="public">Public preview</option></select></label>
        <label><input type="checkbox" bind:checked={includeSupportingPin} disabled={localReviewBusy}>Include the linked supporting pin</label>
        <button class="btn" type="button" disabled={localReviewBusy || mutationBusy} onclick={() => void reviewSupplied('containment')}>Preview fictional internal handoff</button>
        {#if containment}<section aria-label="Fictional containment disclosure"><h4 bind:this={containmentHeading} tabindex="-1">Fictional containment disclosure</h4>
          <p>{containment.assertions.length} included requests · {containment.evidencePins.length} linked facts · {containment.state}.</p>
          {#each containment.assertions as request}<p>{request.statement} · recorded state {request.state}. {#each request.evidence as link}{link.stance}: {link.state.replaceAll('_', ' ')}. {/each}</p>{/each}
          <p>The public preview leaves out internal requests and their evidence.</p>
          <details><summary>Inspect exact fictional containment disclosure</summary><pre>{JSON.stringify(containment, null, 2)}</pre></details>
        </section>{/if}
      </details>
      {#if !materials.length}<p>First record a conclusion with evidence. Then prepare a draft for each sample recipient.</p><button class="btn" type="button" onclick={() => advanceJourney('prepare')}>Prepare fictional recipient copies</button>
      {:else}
        {#each materials as material, index}<section aria-label={`${index === 0 ? 'Page' : 'Advertisement'} recipient material`}><h4>{index === 0 ? 'Page report' : 'Advertisement report'}</h4><p>Recipient: <code>{material.recipientRoute?.contact}</code>. Address: <code>{material.incident.abusiveUrls[0]}</code></p><p>{material.selectedEvidence.length} evidence references; no evidence values or files in this preview.</p><details><summary>Inspect exact fictional recipient material</summary><pre>{JSON.stringify(material, null, 2)}</pre></details></section>{/each}
        {#if record.actions.every(action => action.state === 'drafting')}
          <label><input type="checkbox" bind:checked={pageCopyReviewed}>I checked the page report’s recipient, address and evidence</label>
          <label><input type="checkbox" bind:checked={adCopyReviewed}>I checked the ad report’s recipient, address and evidence</label>
          <button class="btn" type="button" disabled={!pageCopyReviewed || !adCopyReviewed} onclick={() => reviewedSignature = materialSignature}>Confirm fictional disclosure review</button>
          <button class="btn" type="button" disabled={reviewedSignature !== materialSignature} onclick={() => advanceJourney('deliver')}>Record separate simulated deliveries</button>
        {:else}
          <ul aria-label="Practice response records">{#each record.actions as action}<li><strong>{action.recipient}</strong> · {action.state === 'terminal' ? 'Closed after page review' : action.state === 'acknowledged' ? 'Acknowledged' : 'Simulated delivery'}<ul>{#each action.history.filter(event => event.reference) as event}<li>{event.reference} · {event.sourceClass}</li>{/each}</ul></li>{/each}</ul>
          {#if journeyActions[0]?.state === 'acknowledged'}<p><strong>Later page check:</strong> the same offer page was captured while signed out at the same screen size. It no longer showed a password form. Nobody rechecked the ad.</p><button class="btn" type="button" onclick={() => advanceJourney('close-page')}>Record the check and close the page review</button>
          {:else}<p>Only the page review is closed. The ad report and the Case are still open.</p>{/if}
        {/if}
      {/if}
    </div>
  {:else if scenario === 'requested-amendment'}
    <div hidden={step !== 'response'}><h3 id="practice-response" tabindex="-1">Draft a reply with the requested evidence</h3><p>Choose the evidence to send with the reply and explain what’s missing. This creates a new draft without changing the report that was sent.</p><CaseRequestedEvidence {record} {persist} {mutationBusy} onamendment={() => { message = 'New draft prepared. The original delivery is unchanged.'; }} /></div>
  {/if}
  <div hidden={step !== 'recheck'} class="case-response-stage">
    <h3 id="practice-recheck" tabindex="-1">Record what the later check found</h3>
    {#if !definition.urls.length}<p><strong>Question:</strong> {definition.question}</p>{/if}
    <p>{#if definition.urls.length}Choose the saved question. {/if}Under <strong>Current evidence</strong>, choose <strong>Later check incomplete</strong>, keep its source details and record <strong>unavailable</strong>. A failed check doesn’t show that the earlier finding has gone away.</p>
    <CaseEvidenceFact pin={record.evidencePins[1]!} />
    <CaseRecheckReview {record} mode="quick" {mutationBusy} {persist} />
    {#if record.observedEffects.reviews.length}<ul aria-label="Practice recheck records">{#each record.observedEffects.reviews as review}<li><strong>{review.state.replaceAll('_', ' ')}</strong> · {review.completeness} · {review.source}<br><small>{review.observedAt}</small></li>{/each}</ul>{/if}
  </div>
  <CasePracticeWalkthrough evidence={suppliedEvidence} {visible} />
  <details class="practice-check"><summary>Check your progress</summary><ul aria-label="Practice record checks">{#each feedback as item}<li>{item.complete ? 'Recorded' : 'Not yet recorded'}: {item.label}</li>{/each}</ul><p>This checks what you recorded, not whether your reasoning is correct.</p></details>
</section>

<style>
  .case-practice>[hidden]{display:none}
  .practice-local{min-width:0;padding-block:12px}.practice-local summary{cursor:pointer;min-height:44px}.practice-local pre{max-height:360px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:var(--text-xs)}.practice-local code{overflow-wrap:anywhere}.practice-local button,.practice-local select{max-width:100%;white-space:normal}.practice-local label{display:flex;flex-wrap:wrap;gap:8px;margin-block:10px}.practice-local select{min-width:0}
  .practice-response{display:grid;gap:12px;min-width:0}.practice-response section{padding-block:12px;border-top:1px solid var(--border);min-width:0}.practice-response pre{max-height:360px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}.practice-response code{overflow-wrap:anywhere}.practice-response label{display:flex;align-items:start;gap:8px;line-height:1.5}.practice-response input{flex:none;width:auto}
  .case-practice{display:grid;gap:18px;min-width:0}.case-practice header{display:flex;flex-wrap:wrap;align-items:start;justify-content:space-between;gap:16px}.case-practice header>div{flex:1 1 32rem;min-width:0}.case-practice h2{margin:0}.case-practice p{max-width:85ch;line-height:1.65;overflow-wrap:anywhere}.case-practice header p{margin-bottom:0;color:var(--muted)}nav{display:flex;flex-wrap:wrap;gap:8px}nav button[aria-current]{border-color:var(--interface-accent);background:rgb(var(--interface-accent-rgb)/.08);color:var(--interface-accent)}.practice-status{margin:0;color:var(--muted);min-height:1.5em}.practice-check{padding-top:16px;border-top:1px solid var(--border)}.practice-check summary{min-height:44px}.practice-check li{margin-block:8px;line-height:1.5}
  @media(max-width:560px){nav button,header>button{width:100%}.case-practice{gap:12px}}
</style>
