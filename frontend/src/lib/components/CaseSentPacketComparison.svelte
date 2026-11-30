<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
  import { MAX_CASE_HANDOFF_INPUT_BYTES, compareCaseHandoffCopies, readCaseHandoffCopy, readPackagedResponsePacket,
    verifiedResponsePacketEntries, type CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import {
    caseDeliveryEvidenceTiming, caseHandoffCopyFromPacket, caseRecordedDeliveries, compareCaseDeliveryOriginals, groupCaseHandoffComparison, verifyCaseSentPacket,
    type CaseRecordedDelivery,
    type CaseSentPacketVerification,
  } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { caseDeliveryNoticeHref } from '#lib/analysis/case-response-stage.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { runInvestigationPackageWorker } from '#lib/investigation-package-worker.ts';
  import type { BrowserInvestigationPackageReview } from '#lib/investigation-package-worker-model.ts';
  import CaseDeliveryOriginals from './CaseDeliveryOriginals.svelte';
  import CasePacketOriginalMatches from './CasePacketOriginalMatches.svelte';
  import CaseHandoffComparisonView from './CaseHandoffComparisonView.svelte';
  import EvidencePackageInput from './EvidencePackageInput.svelte';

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
  let packageInput = $state<ReturnType<typeof EvidencePackageInput>>();
  let packageControl = $state<HTMLInputElement>();
  let selectedPackage = $state.raw<Pick<BrowserInvestigationPackageReview, 'entries' | 'identityVerified' | 'contents'> | null>(null);
  let entryId = $state('');
  let packageRequest: AbortController | null = null;
  let generation = 0;
  const delivery = $derived(deliveries.find((item) => item.key === deliveryKey) ?? null);
  const identity = (item: CaseRecordedDelivery) => JSON.stringify([item.key, item.receipt.caseId, item.receipt.target,
    item.receipt.packetVersion, item.receipt.packetDigestSha256, item.event.occurredAt]);
  const activeVerification = $derived(delivery && verifiedIdentity === identity(delivery) ? verification : null);
  const packageEntries = $derived(selectedPackage ? verifiedResponsePacketEntries(selectedPackage) : []);
  const references = $derived(Array.isArray(sent?.record.artefactReferences)
    ? sent.record.artefactReferences as CaseResponsePacket['artefactReferences'] : null);
  const packageFiles = $derived(references && selectedPackage && activeVerification?.state === 'matched'
    ? compareCaseDeliveryOriginals(references, selectedPackage.entries.filter(item => item.entry.id !== entryId).map(item => item.entry)) : null);
  const groups = $derived(sent && current && activeVerification?.state === 'matched'
    ? groupCaseHandoffComparison(compareCaseHandoffCopies(sent, caseHandoffCopyFromPacket(current)), 'response_packet')
    : []);
  const timing = $derived(sent && delivery && activeVerification?.state === 'matched'
    ? caseDeliveryEvidenceTiming(sent, current, record, delivery.event.occurredAt) : null);
  const labels = ['Sent packet', 'Current packet'] as const;
  const sides = ['sent packet', 'current packet'] as const;

  function clearResult() {
    generation++;
    sent = null; verification = null; verifiedIdentity = ''; error = ''; busy = false;
  }
  function clearPackage() {
    packageRequest?.abort(); packageRequest = null;
    selectedPackage = null; entryId = '';
    clearResult();
  }
  function reset() {
    clearPackage(); packageInput?.reset();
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
    reset();
    if (!file) return;
    await verify(() => {
      if (!file.size || file.size > MAX_CASE_HANDOFF_INPUT_BYTES) throw new Error(`Select a response packet between 1 and ${MAX_CASE_HANDOFF_INPUT_BYTES} bytes.`);
      return readSelectedBytes(file, readCaseHandoffCopy);
    });
  }

  async function readSelectedBytes<T>(file: Blob, read: (bytes: Uint8Array) => Promise<T>) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try { return await read(bytes); }
    finally { bytes.fill(0); }
  }

  async function reviewPackage(file: Blob, passphrase?: string): Promise<boolean> {
    const chosen = delivery;
    if (!chosen) return false;
    const revision = ++generation, request = new AbortController();
    const chosenIdentity = identity(chosen);
    packageRequest = request; busy = true; error = '';
    try {
      const reviewed = await runInvestigationPackageWorker('inspect', { file, ...(passphrase === undefined ? {} : { passphrase }) }, { signal: request.signal });
      if (revision !== generation || !delivery || identity(delivery) !== chosenIdentity) return false;
      if (!reviewed.identityVerified) {
        error = 'Not all package files matched their manifest. Nothing was compared.';
        return true;
      }
      const entries = verifiedResponsePacketEntries(reviewed);
      if (!entries.length) {
        error = 'This package contains no response packet entries. Nothing was compared.';
        return true;
      }
      const contents = new Map<string, Blob>();
      for (const { id } of entries) {
        const file = reviewed.contents.get(id);
        if (file) contents.set(id, file);
      }
      selectedPackage = { identityVerified: true, entries: reviewed.entries, contents };
      return true;
    } catch {
      if (revision === generation) error = 'The package could not be verified. Check the file and, if encrypted, its passphrase. Nothing was compared.';
      return false;
    } finally { if (revision === generation) { packageRequest = null; busy = false; } }
  }

  async function comparePackageEntry() {
    const review = selectedPackage, selection = entryId;
    const file = review?.contents.get(selection);
    if (!review || !file) return;
    await verify(() => readSelectedBytes(file, bytes => readPackagedResponsePacket(review, selection, () => bytes)));
  }

  async function verify(read: () => Promise<CaseHandoffCopy>) {
    clearResult();
    const revision = generation;
    const chosen = delivery;
    if (!chosen) return;
    const chosenIdentity = identity(chosen);
    busy = true;
    try {
      const copy = await read();
      if (revision !== generation) return;
      const result = await verifyCaseSentPacket(copy, chosen.receipt);
      if (revision !== generation || !delivery || identity(delivery) !== chosenIdentity) return;
      sent = result.state === 'matched' ? copy : null; verification = result; verifiedIdentity = chosenIdentity;
    } catch (cause) {
      if (revision === generation) error = cause instanceof Error ? cause.message : 'The selected packet could not be read.';
    } finally { if (revision === generation) busy = false; }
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
    <EvidencePackageInput bind:this={packageInput} bind:control={packageControl} label="Or choose the sent evidence package" disabled={busy} onselect={clearPackage} onreview={reviewPackage} />
    {#if selectedPackage}
      <p role="status">Package files verified. Choose the response packet to check against the delivery.</p>
      <label for={`${id}-entry`}>Response packet entry</label>
      <select id={`${id}-entry`} bind:value={entryId} onchange={clearResult} disabled={busy}>
        <option value="">Choose a packet entry</option>
        {#each packageEntries as entry (entry.id)}
          <option value={entry.id}>{entry.id} · packet v{entry.version ?? 'unknown'} · {entry.byteLength.toLocaleString('en-AU')} bytes</option>
        {/each}
      </select>
      <div class="package-actions"><button class="btn" type="button" disabled={busy || !entryId} onclick={() => void comparePackageEntry()}>Check selected packet against delivery</button>
        <button class="btn" type="button" onclick={() => { reset(); packageControl?.focus(); }}>Clear selected package</button></div>
    {/if}
    {#if busy}<p role="status">Checking the selected file…</p>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if activeVerification?.state === 'mismatched'}<p role="alert">{activeVerification.reason} Nothing was compared.</p>{/if}
    {#if activeVerification?.state === 'matched'}
      <p role="status">Matches the packet recorded for this delivery.</p>
      {#if packageFiles}
        <section aria-label="Supporting files in the selected sent package"><h5>Supporting files in the selected package</h5><CasePacketOriginalMatches comparison={packageFiles} /></section>
      {/if}
      {#if references}
        {#key sent}<CaseDeliveryOriginals {references} />{/key}
      {:else}<p>This packet format does not declare a file inventory, so supporting files cannot be checked.</p>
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
  .package-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .package-actions button { max-width: 100%; white-space: normal; }
  details > summary { cursor: pointer; font-size: var(--text-xs); }
  .evidence-timing>div{display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr));margin-block:10px}
  .evidence-timing ul{margin:6px 0;padding-inline-start:18px;overflow-wrap:anywhere;font-size:var(--text-xs)}
  @media(max-width:650px){.evidence-timing>div{grid-template-columns:1fr}}
</style>
