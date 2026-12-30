<script lang="ts">
  import CasePacketCopySelection from './CasePacketCopySelection.svelte';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import { caseDeliveryCopyKey, caseRecordedDeliveries, submissionsWithoutPacketReceipts } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { caseEvidenceChoiceName } from '#lib/analysis/case-evidence-presentation.ts';

  let { record, selectedPin }: { record: CaseRecord; selectedPin?: string } = $props();
  const deliveries = $derived(caseRecordedDeliveries(record));
  const withoutReceipts = $derived(submissionsWithoutPacketReceipts(record));
  const labelCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const pin of record.evidencePins) counts.set(pin.label, (counts.get(pin.label) ?? 0) + 1);
    return counts;
  });
  let chosen = $state(''), page = $state(0), expanded = $state(false);
  const pinId = $derived(selectedPin ?? chosen);
  let verified = $state.raw<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const pageSize = 20;
</script>

{#if record.evidencePins.length && (deliveries.length || withoutReceipts)}
  <details class="pin-delivery" bind:open={expanded} ontoggle={event => { if (!event.currentTarget.open) verified = new Map(); }}>
    <summary>Check which recorded deliveries included a pin</summary>
    <section aria-label="Evidence pin delivery review">
      <p>{selectedPin ? 'Choose earlier packet copies for this pin.' : 'Choose a pin and the earlier packet copies you have.'} A verified match shows what a copy contained, not whether its recipient received it.</p>
      {#if !selectedPin}
      <label>Evidence pin <select bind:value={chosen} onchange={() => { page = 0; }}>
        <option value="">Select a pin</option>
        {#each record.evidencePins as pin, index (pin.id)}
          <option value={pin.id}>{(labelCounts.get(pin.label) ?? 0) > 1 ? caseEvidenceChoiceName(pin, index) : pin.label}</option>
        {/each}
      </select></label>
      {/if}
      {#if expanded && pinId && deliveries.length}
        <CasePacketCopySelection {deliveries} onverified={(inventories) => { verified = inventories; page = 0; }} />
        <ol start={page * pageSize + 1}>
          {#each deliveries.slice(page * pageSize, (page + 1) * pageSize) as delivery (delivery.key)}
            {const pins = $derived(verified.get(caseDeliveryCopyKey(delivery.receipt)))}
            <li><strong>{delivery.receipt.recipient}</strong> · {formatEvidenceDate(delivery.event.occurredAt)}<br>
              {pins ? (pins.has(pinId) ? 'Included in this verified copy' : 'Not included in this verified copy') : 'Unknown · no verified copy'}</li>
          {/each}
        </ol>
        {#if deliveries.length > pageSize}
          <button type="button" disabled={page === 0} onclick={() => page--}>Previous deliveries</button>
          <button type="button" disabled={(page + 1) * pageSize >= deliveries.length} onclick={() => page++}>Next deliveries</button>
        {/if}
      {/if}
      {#if withoutReceipts}<p>Recorded submissions without a packet receipt: {withoutReceipts}. Their contents are unknown.</p>{/if}
    </section>
  </details>
{/if}

<style>
  .pin-delivery { margin-block: 1rem; overflow-wrap: anywhere; }
  section { display: grid; gap: .65rem; margin-block-start: .65rem; min-width: 0; }
  label { display: grid; gap: .25rem; min-width: 0; }
  select { box-sizing: border-box; max-width: 100%; min-width: 0; }
  p, ol { margin: 0; } p:empty { display: none; } li + li { margin-top: .5rem; }
  @media print { .pin-delivery { display: none; } }
</style>
