<script lang="ts">
  import type { compareCaseDeliveryOriginals } from '../../../../packages/cases/case-delivery-comparison.mts';

  let { comparison }: { comparison: ReturnType<typeof compareCaseDeliveryOriginals> } = $props();
  const matched = $derived(comparison.rows.filter(row => row.state === 'matched').length);
  const states = {
    matched: 'Matches SHA-256 and byte length',
    not_found: 'No matching file in this package',
    length_undeclared: 'Not comparable: the packet does not declare a byte length',
    length_mismatch: 'Not comparable: the digest matches but the byte length differs',
  } as const;
</script>

{#if comparison.rows.length}
  <p role="status">{matched} of {comparison.rows.length} packet file references matched · {comparison.unreferencedIds.length} verified package {comparison.unreferencedIds.length === 1 ? 'file' : 'files'} without a declared digest.</p>
  <ul aria-label="Packet file references">
    {#each comparison.rows as row (row.id)}
      <li><strong>{row.label}</strong> · {states[row.state]}{row.matchingIds.length ? ` · ${row.matchingIds.join(', ')}` : ''}</li>
    {/each}
  </ul>
  {#if comparison.unreferencedIds.length}
    <details><summary>Package files with no reference in the packet</summary><ul>{#each comparison.unreferencedIds as id (id)}<li>{id}</li>{/each}</ul></details>
  {/if}
{:else}
  <p>No supporting files are declared in this packet.</p>
{/if}
<p>This identifies bytes in the selected package, not what was transferred or received.</p>

<style>
  p, ul { margin: 0; }
  p, li, summary { font-size: var(--text-xs); }
  summary { cursor: pointer; }
  ul { padding-inline-start: 1.4rem; }
</style>
