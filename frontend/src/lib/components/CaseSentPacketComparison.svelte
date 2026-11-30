<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
  import { MAX_CASE_HANDOFF_INPUT_BYTES, compareCaseHandoffCopies, readCaseHandoffCopy, type CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import {
    caseDeliveryEvidenceTiming, caseHandoffCopyFromPacket, caseRecordedDeliveries, groupCaseHandoffComparison, verifyCaseSentPacket,
    type CaseRecordedDelivery,
    type CaseSentPacketVerification,
  } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { caseDeliveryNoticeHref } from '#lib/analysis/case-response-stage.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import CaseDeliveryOriginals from './CaseDeliveryOriginals.svelte';
  import CaseHandoffComparisonView from './CaseHandoffComparisonView.svelte';

  // Compares the packet that was actually sent with the packet prepared now.
  // Nothing is imported or saved; the selected file stays in page memory.
  let { record, current }: { record: CaseRecord; current: CaseResponsePacket | null } = $props();
  const id = $props.id();
  const deliveries = $derived(caseRecordedDeliveries(record));
  let deliveryKey = $state('');
  let sent = $state.raw<CaseHandoffCopy | null>(null);
  let verification = $state.raw<CaseSentPacketVerification | null>(null);
  let verifiedIdentity = $state('');
  let busy = $state(false), error = $state('');
  let input = $state<HTMLInputElement>();
  let generation = 0;
  const delivery = $derived(deliveries.find((item) => item.key === deliveryKey) ?? null);
  const identity = (item: CaseRecordedDelivery) => JSON.stringify([item.key, item.receipt.caseId, item.receipt.target,
    item.receipt.packetVersion, item.receipt.packetDigestSha256, item.event.occurredAt]);
  const activeVerification = $derived(delivery && verifiedIdentity === identity(delivery) ? verification : null);
  const groups = $derived(sent && current && activeVerification?.state === 'matched'
    ? groupCaseHandoffComparison(compareCaseHandoffCopies(sent, caseHandoffCopyFromPacket(current)), 'response_packet')
    : []);
  const timing = $derived(sent && delivery && activeVerification?.state === 'matched'
    ? caseDeliveryEvidenceTiming(sent, current, record, delivery.event.occurredAt) : null);
  const labels = ['Sent packet', 'Current packet'] as const;
  const sides = ['sent packet', 'current packet'] as const;

  function reset() {
    generation++;
    sent = null; verification = null; verifiedIdentity = ''; error = ''; busy = false;
    if (input) input.value = '';
  }
  onDestroy(reset);
  onMount(() => {
    const owner = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (next.workspaceId !== owner.workspaceId || next.generation !== owner.generation) reset();
    });
  });

  async function selectFile(event: Event) {
    const control = event.currentTarget as HTMLInputElement, file = control.files?.[0];
    const revision = ++generation;
    const chosen = delivery;
    sent = null; verification = null; verifiedIdentity = ''; error = '';
    if (!file || !chosen) { busy = false; return; }
    const chosenIdentity = identity(chosen);
    busy = true;
    let bytes: Uint8Array | undefined;
    try {
      if (!file.size || file.size > MAX_CASE_HANDOFF_INPUT_BYTES) throw new Error(`Select a response packet between 1 and ${MAX_CASE_HANDOFF_INPUT_BYTES} bytes.`);
      bytes = new Uint8Array(await file.arrayBuffer());
      const copy = await readCaseHandoffCopy(bytes);
      const result = await verifyCaseSentPacket(copy, chosen.receipt);
      if (revision !== generation || !delivery || identity(delivery) !== chosenIdentity) return;
      sent = copy; verification = result; verifiedIdentity = chosenIdentity;
    } catch (cause) {
      if (revision === generation) error = cause instanceof Error ? cause.message : 'The selected packet could not be read.';
    } finally {
      bytes?.fill(0);
      if (revision === generation) { busy = false; control.value = ''; }
    }
  }
</script>

<svelte:window onpagehide={reset} />
<section class="sent-comparison" aria-label="Changes since a recorded delivery">
  <label for={`${id}-delivery`}>Recorded delivery</label>
  <select id={`${id}-delivery`} bind:value={deliveryKey} onchange={reset}>
    <option value="">Select a delivery</option>
    {#each deliveries as item (item.key)}<option value={item.key}>{item.receipt.recipient} · {formatEvidenceDate(item.event.occurredAt)} · packet v{item.receipt.packetVersion}</option>{/each}
  </select>
  {#if delivery}
    <a href={caseDeliveryNoticeHref(record.id, delivery.action.id, delivery.event.id)}>Review a notice for this delivery</a>
    <label for={`${id}-file`}>Packet file that was sent (JSON)</label>
    <input bind:this={input} id={`${id}-file`} type="file" accept="application/json,.json" onchange={(event) => void selectFile(event)}>
    {#if busy}<p role="status">Checking the selected packet…</p>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if activeVerification?.state === 'mismatched'}<p role="alert">{activeVerification.reason} Nothing was compared.</p>{/if}
    {#if activeVerification?.state === 'matched'}
      <p role="status">Matches the packet recorded for this delivery.</p>
      {#if sent}
        {#key sent}<CaseDeliveryOriginals references={sent.record.artefactReferences as CaseResponsePacket['artefactReferences']} />{/key}
      {/if}
      {#if timing}
        <details class="evidence-timing">
          <summary>Evidence at delivery and added to the current packet</summary>
          <div>
            <section aria-label="Evidence in the verified sent packet">
              <h5>In the verified sent packet · {timing.included.length}</h5>
              <ul>{#each timing.included as pin}<li>{pin.label} · {pin.source}</li>{/each}</ul>
            </section>
            {#if current}
              <section aria-label="Current pins dated after delivery">
                <h5>Current pins dated after delivery · {timing.laterDated.length}</h5>
                <ul>{#each timing.laterDated as row}<li>{row.pin.label} · {formatEvidenceDate(row.pinDate!)}</li>{/each}</ul>
              </section>
            {/if}
          </div>
          {#if timing.availabilityUnknown.length}
            <section aria-label="Evidence with unconfirmed earlier availability">
              <h5>Only in the current packet; earlier availability unconfirmed · {timing.availabilityUnknown.length}</h5>
              <ul>{#each timing.availabilityUnknown as row}<li>{row.pin.label} · {row.pin.source}</li>{/each}</ul>
            </section>
          {/if}
          <p>Pin dates can come from an import or migration. They are not observation times and do not show when evidence became available here or what an analyst knew. Omission from the sent packet does not establish deletion.</p>
        </details>
      {/if}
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
  .evidence-timing>div{display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr));margin-block:10px}
  .evidence-timing ul{margin:6px 0;padding-inline-start:18px;overflow-wrap:anywhere;font-size:var(--text-xs)}
  @media(max-width:650px){.evidence-timing>div{grid-template-columns:1fr}}
</style>
