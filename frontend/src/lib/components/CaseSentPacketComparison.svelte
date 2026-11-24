<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
  import { MAX_CASE_HANDOFF_INPUT_BYTES, compareCaseHandoffCopies, readCaseHandoffCopy, type CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import {
    caseHandoffCopyFromPacket, caseRecordedDeliveries, groupCaseHandoffComparison, verifyCaseSentPacket,
    type CaseSentPacketVerification,
  } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import CaseHandoffComparisonView from './CaseHandoffComparisonView.svelte';

  // Compares the packet that was actually sent with the packet prepared now.
  // Nothing is imported or saved; the selected file stays in page memory.
  let { record, current }: { record: CaseRecord; current: CaseResponsePacket | null } = $props();
  const id = $props.id();
  const deliveries = $derived(caseRecordedDeliveries(record));
  let deliveryId = $state('');
  let sent = $state.raw<CaseHandoffCopy | null>(null);
  let verification = $state.raw<CaseSentPacketVerification | null>(null);
  let busy = $state(false), error = $state('');
  let input = $state<HTMLInputElement>();
  let generation = 0;
  const delivery = $derived(deliveries.find((item) => item.event.id === deliveryId) ?? null);
  const groups = $derived(sent && current && verification?.state === 'matched'
    ? groupCaseHandoffComparison(compareCaseHandoffCopies(sent, caseHandoffCopyFromPacket(current)), 'response_packet')
    : []);
  const labels = ['Sent packet', 'Current packet'] as const;
  const sides = ['sent packet', 'current packet'] as const;

  function reset() {
    generation++;
    sent = null; verification = null; error = ''; busy = false;
    if (input) input.value = '';
  }
  onDestroy(reset);

  async function selectFile(event: Event) {
    const control = event.currentTarget as HTMLInputElement, file = control.files?.[0];
    const revision = ++generation;
    sent = null; verification = null; error = '';
    if (!file || !delivery) return;
    busy = true;
    let bytes: Uint8Array | undefined;
    try {
      if (!file.size || file.size > MAX_CASE_HANDOFF_INPUT_BYTES) throw new Error(`Select a response packet between 1 and ${MAX_CASE_HANDOFF_INPUT_BYTES} bytes.`);
      bytes = new Uint8Array(await file.arrayBuffer());
      const copy = await readCaseHandoffCopy(bytes);
      const result = await verifyCaseSentPacket(copy, delivery.receipt);
      if (revision !== generation) return;
      sent = copy; verification = result;
    } catch (cause) {
      if (revision === generation) error = cause instanceof Error ? cause.message : 'The selected packet could not be read.';
    } finally {
      bytes?.fill(0);
      if (revision === generation) { busy = false; control.value = ''; }
    }
  }
</script>

<section class="sent-comparison" aria-label="Changes since a recorded delivery">
  <label for={`${id}-delivery`}>Recorded delivery</label>
  <select id={`${id}-delivery`} bind:value={deliveryId} onchange={reset}>
    <option value="">Select a delivery</option>
    {#each deliveries as item (item.event.id)}<option value={item.event.id}>{item.receipt.recipient} · {formatEvidenceDate(item.event.occurredAt)} · packet v{item.receipt.packetVersion}</option>{/each}
  </select>
  {#if delivery}
    <label for={`${id}-file`}>Packet file that was sent (JSON)</label>
    <input bind:this={input} id={`${id}-file`} type="file" accept="application/json,.json" onchange={(event) => void selectFile(event)}>
    {#if busy}<p role="status">Checking the selected packet…</p>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if verification?.state === 'mismatched'}<p role="alert">{verification.reason} Nothing was compared.</p>{/if}
    {#if verification?.state === 'matched'}
      <p role="status">Matches the packet recorded for this delivery.</p>
      {#if !current}
        <p>Prepare the current manual complaint preview to compare it with the sent packet.</p>
      {:else}
        {#each groups.filter((group) => group.group !== 'issuance') as group (group.group)}
          <section aria-labelledby={`${id}-${group.group}`}>
            <h5 id={`${id}-${group.group}`}>{group.label}</h5>
            <CaseHandoffComparisonView comparison={group.comparison} {labels} {sides} name={`${group.label} comparison`} valuesName={`${group.label}: selected values`} emptyMessage="No changes." />
          </section>
        {/each}
        {#each groups.filter((group) => group.group === 'issuance') as group (group.group)}
          <details>
            <summary>{group.label} · {group.comparison.counts.changed + group.comparison.counts.baseline_only + group.comparison.counts.comparison_only} changed</summary>
            <CaseHandoffComparisonView comparison={group.comparison} {labels} {sides} name={`${group.label} comparison`} valuesName={`${group.label}: selected values`} emptyMessage="No changes." />
          </details>
        {/each}
      {/if}
    {/if}
  {/if}
  <p class="note">A matching digest identifies the packet recorded for the delivery; it does not show that the recipient received or accepted it. Entries only in the sent packet are absent from the current one, not deleted from the Case.</p>
</section>

<style>
  .sent-comparison { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0; }
  .sent-comparison > * { min-width: 0; }
  .sent-comparison > section { display: grid; gap: 8px; }
  p, h5 { margin: 0; overflow-wrap: anywhere; }
  p { max-width: 85ch; color: var(--muted); font-size: var(--text-xs); line-height: 1.6; }
  h5 { font: 650 var(--text-sm) var(--font-heading); }
  select { width: 100%; }
  select, input[type='file'] { max-width: 100%; }
  details > summary { cursor: pointer; font-size: var(--text-xs); }
</style>
