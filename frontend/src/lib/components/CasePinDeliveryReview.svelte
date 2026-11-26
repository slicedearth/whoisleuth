<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import { caseDeliveryCopyKey, caseRecordedDeliveries, verifiedDeliveryPinInventory } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { readCaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { MAX_DOMAIN_CONTROL_MANIFEST_BYTES } from '../../../../packages/contracts/domain-control-manifest.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';

  let { record }: { record: CaseRecord } = $props();
  const deliveries = $derived(caseRecordedDeliveries(record));
  const withoutReceipts = $derived(record.actions.reduce((sum, action) => sum + action.history.filter(event => event.applied && event.nextState === 'submitted' && !event.packetReceipt).length, 0));
  let pinId = $state(''), page = $state(0), notice = $state(''), busy = $state(false);
  let verified = $state.raw<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  let generation = 0;
  onDestroy(() => { generation++; });
  const pageSize = 20;

  async function selectFiles(event: Event) {
    const input = event.currentTarget as HTMLInputElement, files = input.files;
    const turn = ++generation;
    verified = new Map(); notice = ''; page = 0; busy = false;
    if (!files?.length) return;
    if (files.length > 8) { notice = 'Select at most eight packet copies at a time.'; input.value = ''; return; }
    const selected = Array.from(files);
    input.value = '';
    if (selected.some(file => !file.size || file.size > MAX_DOMAIN_CONTROL_MANIFEST_BYTES)
      || selected.reduce((sum, file) => sum + file.size, 0) > 2 * MAX_DOMAIN_CONTROL_MANIFEST_BYTES) {
      notice = 'Select non-empty files up to 16 MiB each and 32 MiB combined.'; return;
    }
    const matches = new Map<string, ReadonlySet<string>>();
    let unmatched = 0;
    busy = true;
    for (const file of selected) {
      let bytes: Uint8Array | undefined;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
        if (turn !== generation) return;
        const inventory = await verifiedDeliveryPinInventory(await readCaseHandoffCopy(bytes), deliveries);
        if (inventory) matches.set(inventory.key, inventory.pinIds); else unmatched++;
      } catch { unmatched++; } finally { bytes?.fill(0); }
      if (turn !== generation) return;
    }
    verified = matches; busy = false;
    notice = `${matches.size} verified packet ${matches.size === 1 ? 'inventory' : 'inventories'}.` + (unmatched ? ` ${unmatched} selected copies could not be matched to a usable receipt and pin list.` : '');
  }
</script>

{#if record.evidencePins.length && (deliveries.length || withoutReceipts)}
  <details class="pin-delivery">
    <summary>Check which recorded deliveries included a pin</summary>
    <section aria-label="Evidence pin delivery review">
      <p>Choose a pin and the earlier packet copies you have. A verified match shows what a copy contained, not whether its recipient received it.</p>
      <label>Evidence pin <select bind:value={pinId} onchange={() => { page = 0; }}>
        <option value="">Select a pin</option>
        {#each record.evidencePins as pin (pin.id)}<option value={pin.id}>{pin.label}</option>{/each}
      </select></label>
      {#if pinId && deliveries.length}
        <label>Earlier packet copies (JSON) <input type="file" multiple accept="application/json,.json" onchange={selectFiles}></label>
        <p role="status">{busy ? 'Verifying selected copies…' : notice}</p>
        <ol start={page * pageSize + 1}>
          {#each deliveries.slice(page * pageSize, (page + 1) * pageSize) as delivery (delivery.key)}
            {@const pins = verified.get(caseDeliveryCopyKey(delivery.receipt))}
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
  input, select { box-sizing: border-box; max-width: 100%; min-width: 0; }
  p, ol { margin: 0; } p:empty { display: none; } li + li { margin-top: .5rem; }
  @media print { .pin-delivery { display: none; } }
</style>
