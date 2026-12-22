<script lang="ts">
  import { compareCaseHandoffCopies } from '../../../../packages/cases/case-handoff-comparison.mts';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { CaseImportPreview } from '../../../../packages/cases/case-storage-model.mts';
  import CaseHandoffComparisonView from './CaseHandoffComparisonView.svelte';

  let { review, disabled }: { review: CaseImportPreview; disabled: boolean } = $props();
  let selection = $state('');
  const changed = $derived(review.changes.filter(change => change.kind === 'update'));
  const selected = $derived(changed.find(change => change.id === selection));
  function content(record: CaseRecord) {
    return { kind: 'case_export' as const, caseId: record.id, domain: record.domain, record: { ...record } };
  }
  const comparison = $derived.by(() => {
    const before = review.current.find(item => item.id === selected?.id);
    const after = review.cases.find(item => item.id === selected?.id);
    return before && after ? compareCaseHandoffCopies(content(before), content(after)) : null;
  });
</script>

<p role="status">{review.added} new · {review.updated} changed · {review.skipped} skipped. {#if review.pruned}{review.pruned} evidence {review.pruned === 1 ? 'snapshot' : 'snapshots'} would be pruned to fit.{/if}</p>
{#if changed.length}
  <label>Existing Case to inspect
    <select bind:value={selection} {disabled}>
      <option value="">Choose a changed Case</option>
      {#each changed as item (item.id)}
        {const record = $derived(review.current.find(record => record.id === item.id))}
        <option value={item.id}>{record?.title || item.domain} · {item.id}</option>
      {/each}
    </select>
  </label>
  {#if comparison}<CaseHandoffComparisonView {comparison} labels={['Saved Case', 'Proposed Case']}
    sides={['saved', 'proposed']} name="Case merge comparison" valuesName="Selected Case merge values" />{/if}
{:else}
  <p>No existing Case contents would change.</p>
{/if}

<style>
  label { display: grid; gap: .3rem; min-width: 0; }
  p { margin: 0; overflow-wrap: anywhere; }
  select { min-width: 0; width: 100%; max-width: 44rem; }
</style>
