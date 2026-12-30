<script lang="ts">
  import { compareControls } from '#lib/analysis/control-comparison.ts';
  import { onDestroy, tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import type { PersistCaseOperation } from '#lib/analysis/case-response-stage.ts';
  import { caseResponseObjectNotes } from '../../../../packages/cases/case-response-object.mts';
  import { caseIncidentObjects } from '../../../../packages/cases/case-object-coverage.mts';
  import {
    CONTAINMENT_CANNOT_TEST_REASONS,
    CONTAINMENT_CONTROL_LAYERS,
    CONTAINMENT_CONTROL_SCOPES,
    CONTAINMENT_EXPOSURE_RELATION_LABELS,
    CONTAINMENT_REHEARSAL_FILE_NAME,
    CONTAINMENT_REHEARSAL_RESULT_LABELS,
    MAX_REHEARSAL_PROTECTED_REFERENCES,
    MAX_REHEARSAL_REPORTED_OBJECTS,
    containmentAdmittedName,
    containmentObjectKey,
    formatContainmentRehearsal,
    previewContainmentRehearsal,
    type ContainmentControlLayer,
    type ContainmentRehearsal,
  } from '../../../../packages/cases/case-containment-rehearsal.mts';
  import type { DnsExposureReplay } from '../../../../packages/interchange/zeek-dns-preview.mts';
  import { CONTAINMENT_PROPOSAL_REVIEW_TITLE } from '../../../../packages/cases/case-control-outcome-review.mts';
  import { prepareCaseAttachmentFiles, retainCaseAttachments } from '#lib/case-attachments.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { trackTransientCaseDraft } from '#lib/controllers/case-draft.svelte.ts';
  import CaseExposureReplay from './CaseExposureReplay.svelte';

  let { record, mutationBusy, persistOperation, toggle }: {
    record: CaseRecord; toggle: HTMLElement;
    mutationBusy: boolean; persistOperation: PersistCaseOperation;
  } = $props();
  const layers = Object.keys(CONTAINMENT_CONTROL_LAYERS) as ContainmentControlLayer[];
  let objectKeys = $state<string[]>([]);
  let protectedReferences = $state<{ label: string; reference: string }[]>([]);
  let draftLabel = $state(''), draftReference = $state('');
  let layer = $state<ContainmentControlLayer>('dns_resolver'), scope = $state<string>('exact_host'), value = $state('');
  let pathsVisible = $state(false), includeExactPaths = $state(false);
  let exposure = $state.raw<DnsExposureReplay | null>(null);
  let report = $state.raw<ContainmentRehearsal | null>(null), signature = $state(''), reviewed = $state(false);
  let error = $state(''), message = $state(''), saving = $state(false), owner = $state('');
  let heading = $state<HTMLHeadingElement>();
  let active = true;
  onDestroy(() => { active = false; });
  trackTransientCaseDraft(() => objectKeys.length > 0 || protectedReferences.length > 0 || Boolean(value));
  const objects = $derived(caseIncidentObjects(record).map(item => item.object));
  const note = $derived(caseResponseObjectNotes(record));
  const selectedObjects = $derived(objects.filter(object => objectKeys.includes(containmentObjectKey(object))));
  const scopes = $derived(CONTAINMENT_CONTROL_LAYERS[layer].scopes);
  const selection = $derived({
    reportedObjects: selectedObjects,
    protectedReferences,
    control: { layer, scope, value: value.trim(), httpsPathVisibility: pathsVisible ? 'declared' as const : 'not_declared' as const },
    exposure,
    includeExactPaths,
  });
  let baseline = $state.raw<{control: typeof selection.control; inputs:string} | null>(null);
  const selectedInputs = $derived(JSON.stringify([record.id,record.updatedAt,selectedObjects,protectedReferences,exposure]));
  const currentSignature = $derived(JSON.stringify([record.id, record.updatedAt, objects, selection]));
  const differences = $derived(report && baseline?.inputs === selectedInputs && signature === currentSignature ?
    compareControls(previewContainmentRehearsal(record,{...selection,control:baseline.control,includeExactPaths:false},report.generatedAt),report) : null);
  $effect(() => {
    if (owner !== record.id) {
      owner = record.id;
      objectKeys = []; protectedReferences = []; value = ''; exposure = null; report = null; reviewed = false; error = ''; message = '';
    }
    if (baseline && baseline.inputs !== selectedInputs) baseline = null;
    if (report && signature !== currentSignature) {
      report = null;
      reviewed = false;
      message = 'The Case or rehearsal inputs changed. Rehearse again before saving or downloading.';
    }
  });
  function chooseLayer(next: ContainmentControlLayer) {
    layer = next;
    if (!(CONTAINMENT_CONTROL_LAYERS[next].scopes as readonly string[]).includes(scope)) scope = CONTAINMENT_CONTROL_LAYERS[next].scopes[0];
  }
  function addReference() {
    error = '';
    const label = draftLabel.trim(), reference = draftReference.trim();
    if (!label || !reference) { error = 'Enter a short label and an exact URL or hostname for the protected reference.'; return; }
    if (protectedReferences.some(item => item.reference === reference)) { error = 'That protected reference is already listed.'; return; }
    protectedReferences = [...protectedReferences, { label, reference }];
    draftLabel = ''; draftReference = '';
  }
  async function rehearse() {
    error = ''; message = ''; reviewed = false;
    try {
      report = previewContainmentRehearsal(record, selection, new Date().toISOString());
      signature = currentSignature;
      await tick();
      heading?.focus();
    } catch (cause) {
      report = null;
      error = cause instanceof Error ? cause.message : 'The rehearsal could not be prepared.';
    }
  }
  function current(): ContainmentRehearsal {
    if (!report || signature !== currentSignature) throw new Error('Rehearse the current inputs before saving or downloading.');
    return report;
  }
  function download() {
    try {
      downloadLocalFile(new Blob([JSON.stringify(current(), null, 2)], { type: 'application/json' }), CONTAINMENT_REHEARSAL_FILE_NAME);
    } catch (cause) { error = cause instanceof Error ? cause.message : 'The rehearsal could not be downloaded.'; }
  }
  async function save() {
    if (saving || mutationBusy || !reviewed) return;
    saving = true; error = ''; message = '';
    try {
      const selected = current(), caseId = record.id, expected = currentSignature;
      const files = await prepareCaseAttachmentFiles([new File([JSON.stringify(selected, null, 2)], CONTAINMENT_REHEARSAL_FILE_NAME, { type: 'application/json' })],
        CONTAINMENT_PROPOSAL_REVIEW_TITLE, null);
      if (!active || caseId !== record.id || expected !== currentSignature) return;
      const reviewSummary = {
        title: CONTAINMENT_PROPOSAL_REVIEW_TITLE,
        reviewedAt: selected.generatedAt,
        reportDigestSha256: files[0]!.attachment.digestSha256,
        completeness: 'inconclusive' as const,
        summary: `Proposed ${selected.control.layer?.replaceAll('_', ' ') ?? 'unsupported'} rule (${selected.control.scope?.replaceAll('_', ' ') ?? 'unread scope'}): ${CONTAINMENT_REHEARSAL_RESULT_LABELS[selected.result]}. Intended matches ${selected.counts.intendedMatches}; protected matches ${selected.counts.protectedMatches}; misses ${selected.counts.missedTargets}; not tested ${selected.counts.cannotTest}. No control was applied.`,
        limitations: ['A rehearsal compares the selected inputs only and does not establish enforcement or protection.', 'Later drafts are saved as separate files; this reviewed proposal is not rewritten.'],
      };
      if (await persistOperation(() => retainCaseAttachments(caseId, files, { reviewSummary }), 'Saved the reviewed containment rehearsal as a Case file.',
        () => (heading?.isConnected ? heading : (toggle ?? null))))
        message = 'Reviewed proposal saved. Later changes are saved as a new proposal; this one stays unchanged.';
      else message = 'The save was not confirmed. Check retained files before retrying.';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'The rehearsal save was not confirmed. Check retained files before retrying.';
    } finally { saving = false; }
  }
  const inputName = (item: ContainmentRehearsal['inputs'][number]) => containmentAdmittedName(item);
  const reported = (role: 'reported' | 'protected', outcome: string) => report?.inputs.filter(item => item.role === role && item.outcome === outcome) ?? [];
</script>

<div class="body">
  <p>Compare one literal host or URL-path rule with reported objects and legitimate references you select. Nothing is applied, sent or collected, and no result claims protection for traffic you did not select.</p>
  <fieldset disabled={mutationBusy || saving}><legend>Reported objects (up to {MAX_REHEARSAL_REPORTED_OBJECTS})</legend>
    {#each objects as object (containmentObjectKey(object))}
      <label class="choice"><input type="checkbox" checked={objectKeys.includes(containmentObjectKey(object))}
        disabled={!objectKeys.includes(containmentObjectKey(object)) && objectKeys.length >= MAX_REHEARSAL_REPORTED_OBJECTS}
        onchange={event => { const key = containmentObjectKey(object); objectKeys = event.currentTarget.checked ? [...objectKeys, key] : objectKeys.filter(item => item !== key); }} /><span>{object.kind.replaceAll('_', ' ')}<small>{object.identifier}{note(object)}</small></span></label>
    {:else}<p>No exact incident object is retained. Add an incident link to this Case first.</p>{/each}
  </fieldset>
  <fieldset disabled={mutationBusy || saving}><legend>Protected references ({protectedReferences.length} of up to {MAX_REHEARSAL_PROTECTED_REFERENCES})</legend>
    {#if protectedReferences.length}<ul class="references">{#each protectedReferences as item (item.reference)}<li><span>{item.label}<small>{item.reference}</small></span><button class="btn" type="button" aria-label={`Remove protected reference ${item.label}`} onclick={() => (protectedReferences = protectedReferences.filter(other => other.reference !== item.reference))}>Remove</button></li>{/each}</ul>{/if}
    <div class="pair">
      <label>Label<input type="text" maxlength="80" bind:value={draftLabel} placeholder="Customer support page" /></label>
      <label>Exact URL or hostname<input type="text" maxlength="2048" bind:value={draftReference} placeholder="https://shared.example/support" /></label>
    </div>
    <button class="btn" type="button" disabled={protectedReferences.length >= MAX_REHEARSAL_PROTECTED_REFERENCES} onclick={addReference}>Add protected reference</button>
  </fieldset>
  <fieldset disabled={mutationBusy || saving}><legend>Proposed control</legend>
    <div class="pair">
      <label>Layer<select value={layer} onchange={event => chooseLayer(event.currentTarget.value as ContainmentControlLayer)}>{#each layers as id}<option value={id}>{CONTAINMENT_CONTROL_LAYERS[id].label}</option>{/each}</select></label>
      <label>Scope<select bind:value={scope}>{#each scopes as id}<option value={id}>{CONTAINMENT_CONTROL_SCOPES[id]}</option>{/each}</select></label>
    </div>
    <small>{CONTAINMENT_CONTROL_LAYERS[layer].sees}</small>
    <label>Literal rule value<input type="text" maxlength="2048" bind:value={value} placeholder={layer === 'http_url' ? 'https://shared.example/login' : 'shared.example'} /></label>
    {#if layer === 'http_url'}<label class="choice"><input type="checkbox" bind:checked={pathsVisible} /><span>The operator declares that this layer can read HTTPS paths<small>Without this declaration, HTTPS inputs are not tested against a path rule.</small></span></label>{/if}
    <label class="choice"><input type="checkbox" bind:checked={includeExactPaths} /><span>Include exact paths in the result<small>Off by default: paths are replaced by digests. Hosts are always shown; queries, fragments, credentials and unreadable input are never included.</small></span></label>
  </fieldset>
  <CaseExposureReplay {record} selected={exposure} onselect={replay => (exposure = replay)} />
  <button class="btn" type="button" disabled={mutationBusy || saving || !selectedObjects.length || !value.trim()} onclick={() => void rehearse()}>Rehearse proposed control</button>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if baseline}
    <p>Baseline held for these inputs. Edit only the control and rehearse again. Changing the inputs clears this comparison.</p>
    <button class="btn" type="button" onclick={() => {baseline=null;}}>Clear comparison baseline</button>
  {/if}
  {#if report}
    <section class="result" aria-label="Containment rehearsal result">
      <h5 bind:this={heading} tabindex="-1">{CONTAINMENT_REHEARSAL_RESULT_LABELS[report.result]}</h5>
      {#if !baseline}
        <button type="button" class="btn" onclick={() => {baseline={control:{...selection.control},inputs:selectedInputs};}}>Use this rule as the comparison baseline</button>
      {:else if differences}
        <section aria-label="Change from baseline">
          <h6>Change from baseline</h6>
          {#each differences as group (group.key)}
            {#if group.examples.length}
              <details>
                <summary>{group.label} · {group.examples.length}</summary>
                <ul>{#each group.examples as example}
                  <li>{example.id}<small>Baseline: {example.before}</small><small>Proposed: {example.after}</small></li>
                {/each}</ul>
              </details>
            {/if}
          {/each}
          <p>One rule at a time. The comparison is not saved with the proposed rule.</p>
        </section>
      {/if}
      <p>Control {report.control.support.replaceAll('_', ' ')} · intended {report.counts.intendedMatches} · protected matched {report.counts.protectedMatches} · missed {report.counts.missedTargets} · not tested {report.counts.cannotTest} · enforcement not assessed</p>
      <div class="actionable">
        <section aria-label="Protected references matched"><h6>Protected references matched · {report.counts.protectedMatches}</h6>
          <ul>{#each reported('protected', 'matches') as item (item.id)}<li>{item.label}<small>{inputName(item)}</small></li>{:else}<li>None among the selected references.</li>{/each}</ul></section>
        <section aria-label="Reported objects missed"><h6>Reported objects the rule misses · {report.counts.missedTargets}</h6>
          <ul>{#each reported('reported', 'does_not_match') as item (item.id)}<li>{item.objectKind?.replaceAll('_', ' ')}<small>{inputName(item)}</small></li>{:else}<li>None among the selected objects.</li>{/each}</ul></section>
        <section aria-label="Inputs that cannot be tested"><h6>Cannot be tested · {report.counts.cannotTest}</h6>
          <ul>{#each report.inputs.filter(item => item.outcome === 'cannot_test') as item (item.id)}<li>{item.label ?? item.objectKind?.replaceAll('_', ' ')}<small>{inputName(item)} · {item.reason ? CONTAINMENT_CANNOT_TEST_REASONS[item.reason] : ''}</small></li>{:else}<li>Every selected input was testable under this profile.</li>{/each}</ul></section>
      </div>
      <details><summary>Intended matches, unmatched references and DNS rows</summary><div class="details">
        <p>Intended matches: {reported('reported', 'matches').map(inputName).join('; ') || 'none'}</p>
        <p>Protected references not matched by this rule (selected references only): {reported('protected', 'does_not_match').map(item => item.label).join('; ') || 'none'}</p>
        {#if report.dnsExposure}<ul>{#each report.dnsExposure.hostnames as item (item.hostname)}<li>{item.hostname}: {item.rows} rows · {CONTAINMENT_EXPOSURE_RELATION_LABELS[item.relation]}</li>{/each}</ul><p>{report.dnsExposure.note}</p>{:else}<p>No DNS rows selected.</p>{/if}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -- the named scroll region gives keyboard access to the full text -->
        <div class="text-scroll" role="region" tabindex="0" aria-label="Rehearsal text"><pre>{formatContainmentRehearsal(report)}</pre></div>
      </div></details>
      <label class="choice"><input type="checkbox" bind:checked={reviewed} disabled={saving || mutationBusy} /><span>I reviewed this proposed rule, its inputs and these results.</span></label>
      <div class="buttons">
        <button class="btn" type="button" onclick={download}>Download rehearsal</button>
        <button class="btn" type="button" disabled={!reviewed || saving || mutationBusy} onclick={() => void save()}>Save reviewed proposal in Case</button>
      </div>
    </section>
  {/if}
  <p role="status" aria-label="Containment rehearsal status">{message}</p>
</div>

<style>
  .body, fieldset, .result, .actionable section, .details { min-width: 0; }
  .body, fieldset, .result, .details { display: grid; gap: 10px; }
  .body { padding-block: 12px; }
  summary { cursor: pointer; min-height: 32px; padding-block: 6px; }
  fieldset { border: 0; margin: 0; padding: 0; }
  legend { font-size: var(--text-sm); font-weight: 600; margin-bottom: 8px; }
  label { display: grid; gap: 6px; min-width: 0; }
  .choice { display: flex; align-items: start; gap: 8px; min-height: 36px; }
  .choice input { flex: none; margin-top: 4px; }
  .choice span, .references span { min-width: 0; }
  small { display: block; color: var(--muted); }
  p, h5, h6, ul { margin: 0; }
  h6 { font-size: var(--text-xs); }
  p, li, label, small { font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere; }
  input, select { max-width: 100%; min-width: 0; }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .references { list-style: none; padding: 0; display: grid; gap: 6px; }
  .references li { display: flex; gap: 8px; justify-content: space-between; align-items: start; border-top: 1px solid var(--border); padding-top: 6px; }
  .actionable { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .actionable section { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px; display: grid; gap: 6px; align-content: start; }
  .actionable ul, .details ul { padding-left: 18px; display: grid; gap: 4px; }
  pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--text-xs); line-height: 1.6; }
  .text-scroll { max-height: 420px; overflow: auto; min-width: 0; }
  .text-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
  button { white-space: normal; max-width: 100%; justify-self: start; }
  [role='status']:empty { display: none; }
  @media (max-width: 760px) { .actionable, .pair { grid-template-columns: minmax(0, 1fr); } }
</style>
