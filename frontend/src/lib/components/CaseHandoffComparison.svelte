<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { CLI_CASE_PACK_INPUT_CASE_VERSIONS, SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS } from '../../../../packages/contracts/case-portability.mts';
  import { MAX_CASE_HANDOFF_INPUT_BYTES, compareCaseHandoffCopies, readCaseHandoffCopy, type CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { caseDeliveryCopyKey, verifyCaseSentPacket, type CaseRecordedDelivery } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { restoreSubmittedFocus } from '#lib/controllers/submitted-draft.ts';
  import CaseHandoffComparisonView from './CaseHandoffComparisonView.svelte';
  import CasePacketPackagePicker from './CasePacketPackagePicker.svelte';

  let { caseId, domain, deliveries }: { caseId: string; domain: string; deliveries: readonly CaseRecordedDelivery[] } = $props();
  const id = $props.id();
  const labels = ['Baseline export', 'Comparison export'] as const;
  const packageLabels = ['Baseline packet package', 'Comparison packet package'] as const;
  let admitted = $state.raw<({ copy: CaseHandoffCopy; receiptKey: string | null } | null)[]>([null, null]);
  let verifyDeliveries = $state(false);
  let choices = $state(['', '']);
  const selected = $derived(choices.map(key => verifyDeliveries ? deliveries.find(delivery => delivery.key === key) : undefined));
  const copies = $derived(admitted.map((item, side) => {
    const delivery = selected[side];
    if (!item) return null;
    return verifyDeliveries
      ? delivery && item.receiptKey === caseDeliveryCopyKey(delivery.receipt) ? item.copy : null
      : item.receiptKey === null ? item.copy : null;
  }));
  let busy = $state([false, false]), errors = $state(['', '']);
  let packageSide = $state<number | null>(null);
  let inputs: (HTMLInputElement | undefined)[] = [];
  let packageButtons: (HTMLButtonElement | undefined)[] = [];
  let packageArea = $state<HTMLDivElement>();
  const generation = [0, 0];
  const result = $derived(compareCaseHandoffCopies(copies[0] ?? null, copies[1] ?? null));

  function resetSide(side: number) {
    generation[side]!++;
    admitted = admitted.map((item, index) => index === side ? null : item);
    errors[side] = ''; busy[side] = false;
    const input = inputs[side];
    if (input) input.value = '';
    return generation[side]!;
  }

  function clear() {
    generation[0]!++; generation[1]!++;
    admitted = [null, null]; busy = [false, false]; errors = ['', '']; packageSide = null;
    for (const input of inputs) if (input) input.value = '';
  }
  onDestroy(clear);

  async function admit(copy: CaseHandoffCopy, side: number, revision: number): Promise<boolean> {
    if (copy.caseId !== caseId || copy.domain !== domain) throw new Error('Select an export for this exact Case ID and domain.');
    const chosen = selected[side];
    let receiptKey: string | null = null;
    if (verifyDeliveries) {
      if (!chosen || chosen.key === choices[1 - side]) throw new Error('Choose a different recorded delivery for each packet.');
      receiptKey = caseDeliveryCopyKey(chosen.receipt);
      const verification = await verifyCaseSentPacket(copy, chosen.receipt);
      const current = selected[side];
      if (generation[side] !== revision || !current || current.key !== chosen.key || caseDeliveryCopyKey(current.receipt) !== receiptKey) return false;
      if (verification.state !== 'matched') throw new Error(verification.reason);
    }
    if (generation[side] !== revision) return false;
    const next = copies.map((previous, index) => index === side ? copy : previous);
    compareCaseHandoffCopies(next[0] ?? null, next[1] ?? null);
    admitted = admitted.map((item, index) => index === side ? { copy, receiptKey } : item);
    return true;
  }

  async function selectFile(event: Event, side: number) {
    const input = event.currentTarget as HTMLInputElement, file = input.files?.[0];
    if (packageSide === side) packageSide = null;
    const revision = resetSide(side);
    if (!file) return;
    busy[side] = true;
    let bytes: Uint8Array | undefined;
    try {
      if (!file.size || file.size > MAX_CASE_HANDOFF_INPUT_BYTES) throw new Error(`Select a Case export or response packet between 1 and ${MAX_CASE_HANDOFF_INPUT_BYTES} bytes.`);
      bytes = new Uint8Array(await file.arrayBuffer());
      if (generation[side] !== revision) return;
      const copy = await readCaseHandoffCopy(bytes);
      if (generation[side] !== revision) return;
      await admit(copy, side, revision);
    } catch (cause) {
      if (generation[side] === revision) errors[side] = cause instanceof Error ? cause.message : 'The selected Case export could not be read.';
    } finally { bytes?.fill(0); if (generation[side] === revision) busy[side] = false; }
  }

  async function acceptPackagedCopy(copy: CaseHandoffCopy, side: number) {
    if (packageSide !== side) return;
    const revision = resetSide(side), origin = document.activeElement;
    const ownsFocus = origin === document.body || packageArea?.contains(origin);
    busy[side] = true;
    try { if (!await admit(copy, side, revision)) return; }
    catch (cause) {
      if (generation[side] === revision) errors[side] = cause instanceof Error ? cause.message : 'The selected response packet could not be compared.';
      return;
    } finally { if (generation[side] === revision) busy[side] = false; }
    if (packageSide !== side || generation[side] !== revision) return;
    packageSide = null;
    await tick();
    const button = packageButtons[side];
    if (ownsFocus && packageSide === null && revision === generation[side]) restoreSubmittedFocus(origin, button, button);
  }

  function chooseDelivery(side: number, key: string) {
    if (key && choices[1 - side] === key) return;
    choices[side] = key;
    if (packageSide === side) packageSide = null;
    resetSide(side);
  }

  function togglePackage(side: number) {
    const previous = packageSide;
    if (previous !== null) { generation[previous]!++; busy[previous] = false; }
    packageSide = previous === side ? null : side;
  }
</script>

<svelte:window onpagehide={clear} />
<section class="handoff-comparison" aria-label="Read-only Case export comparison">
  <p>Compare two Case exports or two response packets for this Case. Nothing is imported or saved. Missing entries are absent from that selected copy, not proven deleted from the Case.</p>
  {#if deliveries.length >= 2 || verifyDeliveries}
    <label><input type="checkbox" bind:checked={verifyDeliveries} onchange={() => { clear(); choices = ['', '']; }}> Verify both packets against recorded deliveries</label>
    {#if verifyDeliveries}<p>Choose two different deliveries, then select the recorded packet for each. A match identifies the packet, not whether the recipient received or accepted it.</p>{/if}
  {/if}
  <div class="selectors">
    {#each labels as label, side}<div>
      {#if verifyDeliveries}
        <label for={`${id}-receipt-${side}`}>{side === 0 ? 'Baseline' : 'Comparison'} recorded delivery</label>
        <select id={`${id}-receipt-${side}`} value={choices[side]} onchange={event => chooseDelivery(side, event.currentTarget.value)}>
          <option value="">Choose a recorded delivery</option>
          {#each deliveries as delivery, index (delivery.key)}
            <option value={delivery.key} disabled={delivery.key === choices[1 - side]}>
              {index + 1}. {formatEvidenceDate(delivery.event.occurredAt, 'time not recorded')} · {delivery.receipt.recipient}
            </option>
          {/each}
        </select>
      {/if}
      <label for={`${id}-${side}`}>{label} (JSON)</label>
      <input bind:this={inputs[side]} id={`${id}-${side}`} type="file" accept="application/json,.json" disabled={verifyDeliveries && !selected[side]} onchange={event => void selectFile(event, side)}>
      <button type="button" class="btn" bind:this={packageButtons[side]} disabled={verifyDeliveries && !selected[side]} aria-expanded={packageSide === side}
        aria-controls={packageSide === side ? `${id}-package-${side}` : undefined}
        onclick={() => togglePackage(side)}>Use a package for {side === 0 ? 'the baseline' : 'the comparison'}</button>
      {#if packageSide === side}
        <div id={`${id}-package-${side}`} bind:this={packageArea}>
          <CasePacketPackagePicker label={packageLabels[side]!} confirmLabel={side === 0 ? 'Use packet as baseline' : 'Use packet as comparison'}
            onchange={() => { if (packageSide === side) resetSide(side); }} onpacket={copy => acceptPackagedCopy(copy, side)} />
        </div>
      {/if}
      {#if busy[side]}<p role="status">Reading {label.toLowerCase()}…</p>{/if}
      {#if errors[side]}<p role="alert">{errors[side]}</p>{/if}
      {#if copies[side]}<p>{copies[side]!.kind === 'response_packet' ? 'Response packet' : 'Case'} schema {copies[side]!.version} · exported {formatEvidenceDate(copies[side]!.exportedAt, 'time not recorded')}</p>
        {#if verifyDeliveries}<p role="status">Packet matches the {side === 0 ? 'baseline' : 'comparison'} delivery receipt.</p>{/if}
        <details><summary>{label} file identity</summary><code>{copies[side]!.digest}</code></details>{/if}
    </div>{/each}
  </div>
  <button type="button" class="btn" onclick={() => clear()}>Clear comparison</button>
  <CaseHandoffComparisonView comparison={result} />
  <details><summary>Formats and comparison scope</summary>
    <p>Choose two ordinary single-Case exports (schemas {CLI_CASE_PACK_INPUT_CASE_VERSIONS.join(', ')}) or two response packets (schemas {SUPPORTED_CASE_RESPONSE_PACKET_VERSIONS.join(', ')}). Select packets as JSON or choose a packet entry from a verified ZIP or encrypted evidence package. Delivery receipts are checked only in the optional recorded-delivery mode. CLI packs and packaged Case exports are not accepted.</p>
    <p>Records are matched by exact ID, and every selected field is compared, including recipient routes, limitations and scope. Order changes in shared records are shown separately. Packet times, authorisations and integrity blocks describe the packet itself, not new evidence or permission to act. This view is read-only.</p>
    <p>Copies remain in page memory until replaced, cleared, this comparison is closed or the Case is left. These full private exports can contain notes, filenames and response details.</p>
  </details>
</section>

<style>
  .handoff-comparison { display: grid; gap: 12px; min-width: 0; }
  p { margin: 0; overflow-wrap: anywhere; }
  p { max-width: 85ch; color: var(--muted); font-size: var(--text-xs); line-height: 1.6; }
  .selectors { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .selectors > div { min-width: 0; display: grid; align-content: start; gap: 6px; }
  label { display: block; }
  select { min-width: 0; width: 100%; }
  input[type='file'] { max-width: 100%; min-height: var(--control-h); font: inherit; color: var(--text); }
  input[type='file']::file-selector-button { min-height: var(--control-h); padding: 8px; margin-right: 8px; color: var(--text); background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius-sm); }
  code { overflow-wrap: anywhere; }
  button { justify-self: start; max-width: 100%; white-space: normal; }
  @media (max-width: 700px) { .selectors { grid-template-columns: minmax(0, 1fr); } }
</style>
