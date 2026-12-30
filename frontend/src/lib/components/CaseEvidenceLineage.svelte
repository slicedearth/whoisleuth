<script lang="ts">
  import { untrack } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { caseEvidenceChoiceName, caseEvidenceOrigin } from '#lib/analysis/case-evidence-presentation.ts';
  import { caseEvidenceReferenceResolver } from '../../../../packages/cases/case-evidence-references.mts';
  import { caseEvidenceTrail } from '#lib/analysis/case-evidence-trail.ts';
  import CasePinDeliveryReview from './CasePinDeliveryReview.svelte';
  import Pagination from './Pagination.svelte';
  import CaseEvidenceFact from './CaseEvidenceFact.svelte';
  import CollectionReceiptReview from './CollectionReceiptReview.svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';

  let { record, pinIds, packet = false }: { record: CaseRecord; pinIds: readonly string[]; packet?: boolean } = $props();
  let expanded = $state(false), selectedId = $state('');
  const identity = $derived(JSON.stringify([record.id, pinIds]));
  const references = $derived(expanded ? caseEvidenceReferenceResolver(record.evidencePins)(pinIds) : []);
  const origin = $derived(selectedId && references.some(reference => reference.id === selectedId)
    ? caseEvidenceOrigin(record, selectedId) : null);
  const trail = $derived(origin?.pin ? caseEvidenceTrail(record, origin.pin.id) : null);
  const pageSize = 10;
  let page = $state(1);
  const pages = $derived(Math.ceil((trail?.entries.length ?? 0) / pageSize));
  const current = $derived(Math.min(page, pages || 1));
  $effect(() => { identity; untrack(() => { expanded = false; selectedId = ''; }); });
</script>

<details class="evidence-lineage" bind:open={expanded}>
  <summary>{packet ? 'Trace selected evidence to its source' : 'Collection context for selected checkpoints'}</summary>
  {#if expanded}
    <p>{packet
      ? 'Local Case context for the pins selected above. It is not added to the recipient copy; use What this recipient will receive to inspect that copy.'
      : 'Follow one retained pin to its exact checkpoint and collection choices. This does not collect or save evidence.'}</p>
    {#if references.length}
      <label>Evidence reference to trace
        <select bind:value={selectedId} onchange={() => { page = 1; }}>
          <option value="">Choose a retained reference</option>
          {#each references as reference, index (reference.id)}
            <option value={reference.id}>{reference.pin ? caseEvidenceChoiceName(reference.pin, index) : `Unavailable reference · ${reference.id}`}</option>
          {/each}
        </select>
      </label>
      {#if origin}
        <section aria-label="Selected checkpoint collection context">
          {#if origin.pin}
            <h5>Retained observation</h5>
            <CaseEvidenceFact pin={origin.pin} copyable />
            <dl>
              <div><dt>Case reference</dt><dd><code>{record.id}</code></dd></div>
              <div><dt>Pin reference</dt><dd><code>{origin.pin.id}</code></dd></div>
              <div><dt>Saved to Case</dt><dd><EvidenceTimestamp value={origin.pin.createdAt} copyable={false} /></dd></div>
              <div><dt>Exact object scope</dt><dd>{#if origin.pin.responseObject}{origin.pin.responseObject.kind.replaceAll('_', ' ')} · <code>{origin.pin.responseObject.identifier}</code>{:else}Not recorded; the Case domain is not substituted.{/if}</dd></div>
              <div><dt>Checkpoint reference</dt><dd>{#if origin.pin.checkpointId}<code>{origin.pin.checkpointId}</code>{:else}Not recorded{/if}</dd></div>
              {#if origin.pin.importContentSha256}<div><dt>Imported finding identity</dt><dd><code>{origin.pin.importContentSha256}</code></dd></div>{/if}
            </dl>
            <h5>What the copies retain</h5>
            {#if origin.pin.truncated}<p>Shortened at retention. The omitted part cannot be recovered from this pin.</p>
            {:else if origin.pin.truncated == null}<p>Whether the value was shortened is unknown.</p>{/if}
            <p>The full Case report lists the saved value, source, observation time and limits.
              The response packet’s selected evidence lists references, not the pin value,
              checkpoint or collection receipt.</p>
            {#if trail}
              <h5>Recorded links ({trail.entries.length})</h5>
              {#if trail.unresolved}<p>Unavailable source references: {trail.unresolved}.</p>{/if}
              {#if trail.entries.length}
                <ol start={(current - 1) * pageSize + 1}>
                  {#each trail.entries.slice((current - 1) * pageSize, current * pageSize) as item}
                    <li><strong>{item.kind}</strong> · {item.at}<br />
                      {item.detail} · <code>{item.id}</code></li>
                  {/each}
                </ol>
                <Pagination currentPage={current} pageCount={pages} setPage={value => { page = value; }} ariaLabel="Recorded links" />
              {:else}<p>No retained relationships or citations for this pin.</p>{/if}
            {/if}
            {#key selectedId}<CasePinDeliveryReview {record} selectedPin={selectedId} />{/key}
            {#if origin.receipt}<CollectionReceiptReview receipt={origin.receipt} />
            {:else}<p>Collection context is unavailable for this exact reference. It is not reconstructed from matching labels, timestamps, values or the collection depth.</p>{/if}
          {:else}<p>This exact evidence reference is unavailable or ambiguous in the current Case: <code>{selectedId}</code>. No other pin or collection context was substituted.</p>{/if}
        </section>
      {/if}
    {:else}<p>{packet ? 'No evidence pins are selected for this packet.' : 'No evidence pins are retained in this Case.'}</p>{/if}
  {/if}
</details>

<style>
  .evidence-lineage{min-width:0;overflow-wrap:anywhere;margin-block:12px}
  summary{cursor:pointer;min-height:44px;align-content:center;font-weight:600}
  label{display:grid;gap:6px;max-width:100%;font-size:var(--text-sm)}
  select{width:100%;max-width:100%;min-width:0}
  section{min-width:0;padding-block:12px}h5{font-size:var(--text-sm);margin:8px 0}
  p,dt,dd{font-size:var(--text-xs);line-height:1.6;overflow-wrap:anywhere}
  ol{padding-inline-start:1.5rem;font-size:var(--text-sm)}li{margin-block:.6rem}
  dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:12px 0}dt{color:var(--muted)}dd{margin:4px 0 0}
  code{white-space:normal;overflow-wrap:anywhere;font-size:inherit}
  @media(max-width:600px){dl{grid-template-columns:minmax(0,1fr)}}
  @media print{.evidence-lineage{display:none}}
</style>
