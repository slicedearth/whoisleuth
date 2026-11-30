<script lang="ts">
  import type { compareCaseDeliveryOriginals } from '../../../../packages/cases/case-delivery-comparison.mts';

  let { comparison, selectedNames }: {
    comparison: ReturnType<typeof compareCaseDeliveryOriginals>;
    selectedNames?: ReadonlyMap<string, string>;
  } = $props();
  const matched = $derived(comparison.rows.filter(row => row.state === 'matched').length);
  const extra = $derived(comparison.unreferencedIds.length);
  const states = $derived({
    matched: 'Matches SHA-256 and byte length',
    not_found: selectedNames ? 'No matching file selected for this package' : 'No matching file in this package',
    length_undeclared: 'Not comparable: the packet does not declare a byte length',
    length_mismatch: 'Not comparable: the digest matches but the byte length differs',
  } as const);
  const extraSummary = $derived(`${extra} ${selectedNames ? 'selected' : 'verified package'} ${extra === 1 ? 'file' : 'files'} without a declared digest.`);
</script>

{#if comparison.rows.length}
  <p role="status">{matched} of {comparison.rows.length} packet file references matched · {extraSummary}</p>
  <ul aria-label="Packet file references">
    {#each comparison.rows as row (row.id)}
      <li><strong>{row.label}</strong> · {states[row.state]}{row.matchingIds.length ? ` · ${row.matchingIds.map(id => selectedNames?.get(id) ?? id).join(', ')}` : ''}</li>
    {/each}
  </ul>
{:else}
  <p role="status">No supporting files are declared in this packet.{#if extra}{' '}{extraSummary}{/if}</p>
{/if}
{#if extra}
  <details><summary>{selectedNames ? 'Selected files with no reference in the packet' : 'Package files with no reference in the packet'}</summary><ul>{#each comparison.unreferencedIds as id (id)}<li>{selectedNames?.get(id) ?? id}</li>{/each}</ul></details>
{/if}
{#if !selectedNames}
  <p>This identifies bytes in the selected package, not what was transferred or received.</p>
{/if}

<style>
  p, ul { margin: 0; }
  p, li, summary { font-size: var(--text-xs); }
  summary { cursor: pointer; }
  ul { padding-inline-start: 1.4rem; }
</style>
