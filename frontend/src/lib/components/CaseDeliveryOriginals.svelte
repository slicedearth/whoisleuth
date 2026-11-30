<script lang="ts">
  import { onDestroy } from 'svelte';
  import { compareCaseDeliveryOriginals } from '../../../../packages/cases/case-delivery-comparison.mts';
  import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
  import { runInvestigationPackageWorker } from '#lib/investigation-package-worker.ts';
  import EvidencePackageInput from './EvidencePackageInput.svelte';

  let { references }: { references: readonly CaseResponsePacket['artefactReferences'][number][] } = $props();
  let open = $state(false);
  let comparison = $state.raw<ReturnType<typeof compareCaseDeliveryOriginals> | null>(null);
  let busy = $state(false), error = $state('');
  let controller: AbortController | null = null;
  const matched = $derived(comparison?.rows.filter(row => row.state === 'matched').length ?? 0);
  const states = {
    matched: 'Matches SHA-256 and byte length',
    not_found: 'No matching file in this package',
    length_undeclared: 'Not comparable: the packet does not declare a byte length',
    length_mismatch: 'Not comparable: the digest matches but the byte length differs',
  } as const;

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
      {#if comparison}
        <p role="status">{matched} of {comparison.rows.length} packet file references matched · {comparison.unreferencedIds.length} verified package {comparison.unreferencedIds.length === 1 ? 'file' : 'files'} without a declared digest.</p>
        <ul aria-label="Packet file references">
          {#each comparison.rows as row (row.id)}
            <li><strong>{row.label}</strong> · {states[row.state]}{row.matchingIds.length ? ` · ${row.matchingIds.join(', ')}` : ''}</li>
          {/each}
        </ul>
        {#if comparison.unreferencedIds.length}
          <details><summary>Package files with no reference in the packet</summary><ul>{#each comparison.unreferencedIds as id (id)}<li>{id}</li>{/each}</ul></details>
        {/if}
        <p>This identifies bytes in the selected package, not what was transferred or received.</p>
      {/if}
    {/if}
  </section>{/if}
</details>

<style>
  section { min-width: 0; display: grid; gap: .55rem; margin-block: .55rem; overflow-wrap: anywhere; }
  p, ul { margin: 0; }
  p, li, summary { font-size: var(--text-xs); }
  summary { cursor: pointer; }
  ul { padding-inline-start: 1.4rem; }
  p[role='alert'] { color: var(--danger); }
</style>
