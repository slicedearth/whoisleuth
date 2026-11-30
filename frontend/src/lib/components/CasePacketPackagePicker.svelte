<script module lang="ts">
  import type { compareCaseDeliveryOriginals } from '../../../../packages/cases/case-delivery-comparison.mts';
  export type PackageSupportingFiles = Parameters<typeof compareCaseDeliveryOriginals>[1];
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { readPackagedResponsePacket, verifiedResponsePacketEntries, type CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
  import { runInvestigationPackageWorker } from '#lib/investigation-package-worker.ts';
  import type { BrowserInvestigationPackageReview } from '#lib/investigation-package-worker-model.ts';
  import EvidencePackageInput from './EvidencePackageInput.svelte';

  let { label, confirmLabel, disabled = false, onchange = () => {}, onpacket }: {
    label: string; confirmLabel: string; disabled?: boolean; onchange?: () => void;
    onpacket: (copy: CaseHandoffCopy, files: PackageSupportingFiles) => void | Promise<void>;
  } = $props();
  const id = $props.id();
  let picker = $state<ReturnType<typeof EvidencePackageInput>>();
  let control = $state<HTMLInputElement>();
  let selected = $state.raw<Pick<BrowserInvestigationPackageReview, 'entries' | 'identityVerified' | 'contents'> | null>(null);
  let entryId = $state(''), busy = $state(false), error = $state('');
  let inspection: AbortController | null = null;
  let generation = 0;
  const entries = $derived(selected ? verifiedResponsePacketEntries(selected) : []);
  const entrySize = $derived(entries.find(entry => entry.id === entryId)?.byteLength);

  function clear() {
    generation++; inspection?.abort(); inspection = null;
    selected = null; entryId = ''; error = ''; busy = false;
  }
  export function reset() { clear(); picker?.reset(); }
  onDestroy(clear);

  async function review(file: Blob, passphrase?: string): Promise<boolean> {
    const revision = ++generation, request = new AbortController();
    inspection = request; busy = true; error = '';
    try {
      const report = await runInvestigationPackageWorker('inspect', { file, ...(passphrase === undefined ? {} : { passphrase }) }, { signal: request.signal });
      if (revision !== generation) return false;
      if (!report.identityVerified) {
        error = 'Not all package files matched their manifest. No packet was accepted.';
        return true;
      }
      const candidates = verifiedResponsePacketEntries(report);
      if (!candidates.length) {
        error = 'This package contains no response packet entries.';
        return true;
      }
      // Keep only candidate packet bodies and verified sibling file identities.
      const contents = new Map<string, Blob>();
      for (const { id } of candidates) {
        const body = report.contents.get(id);
        if (body) contents.set(id, body);
      }
      selected = { identityVerified: true, entries: report.entries, contents };
      return true;
    } catch {
      if (revision === generation) error = 'The package could not be verified. Check the file and, if encrypted, its passphrase.';
      return false;
    } finally { if (revision === generation) { inspection = null; busy = false; } }
  }

  async function checkEntry() {
    const packageReview = selected, chosen = entryId;
    const file = packageReview?.contents.get(chosen);
    if (!packageReview || !file || disabled || busy) return;
    const revision = ++generation;
    error = ''; busy = true;
    let bytes: Uint8Array | undefined;
    try {
      const copy = await readPackagedResponsePacket(packageReview, chosen, async () => bytes = new Uint8Array(await file.arrayBuffer()));
      if (revision !== generation) return;
      await onpacket(copy, packageReview.entries.filter(item => item.entry.id !== chosen).map(item => item.entry));
    } catch {
      if (revision === generation) error = 'The selected response packet did not pass its independent file check.';
    } finally { bytes?.fill(0); if (revision === generation) busy = false; }
  }
</script>

<svelte:window onpagehide={reset} />
<div class="packet-package-picker">
  <EvidencePackageInput bind:this={picker} bind:control={control} {label} disabled={disabled || busy}
    onselect={() => { clear(); onchange(); }} onreview={review} />
  {#if selected}
    <p role="status">Package files verified. Choose the response packet to check.</p>
    <label for={id}>Response packet entry</label>
    <select {id} bind:value={entryId} onchange={() => { error = ''; onchange(); }} disabled={disabled || busy}
      aria-describedby={entrySize === undefined ? undefined : `${id}-size`}>
      <option value="">Choose a packet entry</option>
      {#each entries as entry (entry.id)}
        <option value={entry.id}>{entry.id} · packet v{entry.version ?? 'unknown'}</option>
      {/each}
    </select>
    {#if entrySize !== undefined}<p id={`${id}-size`}>{entrySize.toLocaleString('en-AU')} bytes</p>{/if}
    <div class="actions"><button class="btn" type="button" disabled={disabled || busy || !entryId} onclick={() => void checkEntry()}>{confirmLabel}</button>
      <button class="btn" type="button" onclick={() => { reset(); onchange(); control?.focus(); }}>Clear selected package</button></div>
  {/if}
  {#if busy}<p role="status">Checking selected file bytes…</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  .packet-package-picker { min-width: 0; display: grid; gap: .55rem; }
  p { margin: 0; overflow-wrap: anywhere; font-size: var(--text-sm); }
  select { min-width: 0; width: 100%; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .actions button { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
  [role='alert'] { color: var(--danger); }
</style>
