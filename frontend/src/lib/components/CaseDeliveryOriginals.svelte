<script lang="ts">
  import { onDestroy } from 'svelte';
  import { compareCaseDeliveryOriginals } from '../../../../packages/cases/case-delivery-comparison.mts';
  import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
  import { runInvestigationPackageWorker } from '#lib/investigation-package-worker.ts';
  import EvidencePackageInput from './EvidencePackageInput.svelte';
  import CasePacketOriginalMatches from './CasePacketOriginalMatches.svelte';

  let { references }: { references: readonly CaseResponsePacket['artefactReferences'][number][] } = $props();
  let open = $state(false);
  let comparison = $state.raw<ReturnType<typeof compareCaseDeliveryOriginals> | null>(null);
  let busy = $state(false), error = $state('');
  let controller: AbortController | null = null;

  function clear() {
    controller?.abort(); controller = null;
    comparison = null; busy = false; error = '';
  }
  onDestroy(() => controller?.abort());

  async function review(file: Blob, passphrase?: string): Promise<boolean> {
    clear();
    const request = new AbortController();
    controller = request; busy = true;
    try {
      const inspected = await runInvestigationPackageWorker('inspect', { file, ...(passphrase === undefined ? {} : { passphrase }) }, { signal: request.signal });
      if (request.signal.aborted) return false;
      if (!inspected.identityVerified) {
        error = 'Not all package files matched their manifest. No comparison was made.';
        // Integrity failure cannot be repaired by another passphrase attempt.
        return true;
      }
      comparison = compareCaseDeliveryOriginals(references, inspected.entries.map(item => item.entry));
      return true;
    } catch {
      if (!request.signal.aborted) error = 'The package could not be verified. Check the file and, if encrypted, its passphrase. No comparison was made.';
      return false;
    } finally { if (!request.signal.aborted) { controller = null; busy = false; } }
  }
</script>

<details ontoggle={event => { open = event.currentTarget.open; if (!open) clear(); }}>
  <summary>Check supporting files against this delivery</summary>
  {#if open}<section aria-label="Supporting files for the recorded delivery">
    {#if !references.length}
      <p>The matched packet declares no supporting file references. It does not establish whether files were sent separately.</p>
    {:else}
      <p>Choose a local evidence package. Files are compared with the matched packet’s references by SHA-256 and byte length. Nothing is imported or sent.</p>
      <EvidencePackageInput label="Choose a supporting evidence package" disabled={busy} onselect={clear} onreview={review} />
      {#if busy}<p role="status">Checking the package and its files…</p>{/if}
      {#if error}<p role="alert">{error}</p>{/if}
      {#if comparison}<CasePacketOriginalMatches {comparison} />{/if}
    {/if}
  </section>{/if}
</details>

<style>
  section { min-width: 0; display: grid; gap: .55rem; margin-block: .55rem; overflow-wrap: anywhere; }
  p { margin: 0; }
  p, summary { font-size: var(--text-xs); }
  summary { cursor: pointer; }
  p[role='alert'] { color: var(--danger); }
</style>
