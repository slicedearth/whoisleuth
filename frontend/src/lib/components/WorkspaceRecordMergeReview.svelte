<script lang="ts">
  import { compareWorkspaceMergeRecord, type WorkspaceRecordMergeReview } from '#lib/analysis/workspace-record-merge-review.ts';
  import CaseHandoffComparisonView from './CaseHandoffComparisonView.svelte';

  let { review, disabled }: { review: WorkspaceRecordMergeReview; disabled: boolean } = $props();
  let selection = $state('');
  const states = { new: 'New record', changed: 'Would change', kept: 'Saved values kept', skipped: 'Not added' };
  const groups = $derived(review.groups.map(group => ({ ...group, options: group.records.map(record => ({
    ...record, value: JSON.stringify([group.id, record.key]),
  })) })));
  const selected = $derived(groups.flatMap(group => group.options).find(record => record.value === selection));
  const comparison = $derived(selected ? compareWorkspaceMergeRecord(selected) : null);
</script>

{#if groups.some(group => group.options.length)}
  <label>Brand Profile or Watchlist to inspect
    <select bind:value={selection} {disabled}>
      <option value="">Choose a record</option>
      {#each groups as group (group.id)}
        {#if group.options.length}<optgroup label={group.label}>
          {#each group.options as record (record.value)}<option value={record.value}>{record.name} · {states[record.state]}</option>{/each}
        </optgroup>{/if}
      {/each}
    </select>
  </label>
  {#if selected}
    <p role="status">{selected.name} · {states[selected.state]}</p>
    {#if comparison?.state === 'ready'}<CaseHandoffComparisonView {comparison} labels={['Saved record', 'Proposed record']}
      sides={['saved', 'proposed']} name="Backup record comparison" valuesName="Selected backup record values"
      emptyMessage="No fields in this record would change." />{/if}
  {/if}
{:else}
  <p>No identifiable records in the selected sections to inspect. Check the section counts for skipped inputs.</p>
{/if}

<style>
  label { display: grid; gap: .3rem; min-width: 0; }
  p { margin: 0; overflow-wrap: anywhere; }
  select { min-width: 0; width: 100%; max-width: 44rem; }
</style>
