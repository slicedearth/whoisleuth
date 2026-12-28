<script lang="ts">
  import { onDestroy } from 'svelte';
  import { caseResponseObjectChoices, sameCaseResponseObject } from '../../../../packages/cases/case-response-object.mts';
  import { ADVERTISEMENT_LIBRARY_SOURCE, prepareCaseAdvertisementPin } from '../../../../packages/cases/case-advertisement-context.mts';
  import type { PersistCaseResponse } from '#lib/analysis/case-response-stage.ts';
  import type { CaseRecord } from '../cases.ts';
  import CaseLinkedEvidence from './CaseLinkedEvidence.svelte';

  let { record, mutationBusy, persist }: { record: CaseRecord; mutationBusy: boolean; persist: PersistCaseResponse } = $props();
  let open = $state(false), selected = $state(''), pending = $state(false), error = $state('');
  let details = $state({ library: '', creativeId: '', advertiser: '', market: '', lastShown: '' });
  let disposed = false;
  onDestroy(() => { disposed = true; });
  const adObjects = $derived(open ? caseResponseObjectChoices(record).filter(choice => choice.object.kind === 'advertisement'
    && record.workflowMetadata?.incidentTargets.some(target => target.id === choice.object.incidentTargetId && target.url === choice.object.identifier)) : []);
  const object = $derived(adObjects.find(choice => choice.value === selected)?.object);
  const retained = $derived(object ? record.evidencePins.filter(pin => pin.source !== ADVERTISEMENT_LIBRARY_SOURCE
    && sameCaseResponseObject(pin.responseObject, object)) : []);

  async function save() {
    if (!object || mutationBusy || pending) return;
    error = ''; pending = true;
    try {
      const recordId = record.id;
      const evidencePin = prepareCaseAdvertisementPin(record, selected, details);
      if (await persist({ evidencePin }, 'Pinned platform-reported advertisement details.')
        && !disposed && record.id === recordId) {
        details = { library: '', creativeId: '', advertiser: '', market: '', lastShown: '' };
      }
    } catch (cause) {
      if (!disposed) error = cause instanceof Error ? cause.message : 'The advertisement details could not be pinned.';
    } finally { if (!disposed) pending = false; }
  }
</script>

<details bind:open class="advertisement">
  <summary>Record an advertisement library entry</summary>
  {#if open}
    <form aria-label="Pin advertisement library details" onsubmit={event => { event.preventDefault(); void save(); }}>
      <p>Use the exact advertisement link already saved on this Case. Record what the library reported; retain captures and landing-page observations separately.</p>
      {#if !adObjects.length}<p>No incident link is saved. Add the exact advertisement reference under incident details first.</p>{/if}
      <fieldset disabled={pending || mutationBusy || !adObjects.length}>
        <legend class="sr-only">Platform-reported details</legend>
        <label>Exact advertisement link
          <select bind:value={selected} required><option value="">Choose an incident link</option>
            {#each adObjects as choice (choice.value)}<option value={choice.value}>{choice.object.identifier}{choice.note}</option>{/each}
          </select>
        </label>
        <div class="fields">
          <label>Library name<input bind:value={details.library} maxlength="80" required /></label>
          <label>Creative ID<input bind:value={details.creativeId} maxlength="128" required /></label>
          <label>Displayed advertiser<input bind:value={details.advertiser} maxlength="120" /></label>
          <label>Displayed market<input bind:value={details.market} maxlength="80" /></label>
          <label>Last shown by the platform<input type="date" bind:value={details.lastShown} /></label>
        </div>
        <button type="submit" class="btn" disabled={!object}>Pin library details</button>
      </fieldset>
      {#if error}<p role="alert">{error}</p>{/if}
      {#if retained.length}<details>
        <summary>Other retained evidence for this exact advertisement ({retained.length})</summary>
        <CaseLinkedEvidence pins={retained} ids={retained.map(pin => pin.id)} />
      </details>{/if}
    </form>
  {/if}
</details>

<style>
  .advertisement{min-width:0;overflow-wrap:anywhere}
  summary{cursor:pointer}
  form, fieldset, label{display:grid;gap:.5rem;min-width:0}
  form{padding-block:.6rem;font-size:var(--text-xs)}
  fieldset{border:0;padding:0;margin:0}
  p{margin:0}
  .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:.5rem}
  input,select{min-width:0;width:100%;max-width:100%}
  button{justify-self:start}
</style>
