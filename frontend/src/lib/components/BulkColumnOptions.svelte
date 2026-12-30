<script lang="ts">
  import FieldGuide from './FieldGuide.svelte';
  import {
    BULK_RESULT_COLUMNS,
    type BulkResultColumn,
  } from '../../../../packages/workspace/bulk-columns.mts';
  let {
    columns,
    emptyListColumns,
    setColumns,
  }: {
    columns: readonly BulkResultColumn[];
    emptyListColumns: readonly BulkResultColumn[];
    setColumns: (value: BulkResultColumn[]) => void;
  } = $props();
  // Each explanation sits with the column that it explains.
  const COLUMN_NOTES: Readonly<Record<BulkResultColumn, string>> = {
    registration:
      'Whether registration evidence shows that the name is registered, and how much confidence it supports.',
    risk: 'Risk sets review priority, not safety. Scores are compared only within the same model.',
    website: 'What the website and mail checks recorded. A Fast lookup does not collect them.',
    registrar: 'The company named in the registration data.',
    created: 'The creation date, with the publication that supplied it.',
    mutation: 'How a generated name differs from its reference name.',
    review: 'Your progress on this row. It does not change the evidence.',
    case: 'The Case saved for exactly this domain, if there is one.',
  };
  const removableColumns = $derived(
    BULK_RESULT_COLUMNS.filter(({ id }) => columns.includes(id) && emptyListColumns.includes(id)),
  );
</script>
<details class="column-picker">
  <summary class="utility-action"
    >Columns and terms{#if columns.length < BULK_RESULT_COLUMNS.length}{` · ${BULK_RESULT_COLUMNS.length - columns.length} hidden`}{/if}</summary
  >
  <fieldset>
    <legend>Show in the result list</legend>
    {#each BULK_RESULT_COLUMNS as column}
      <div
        ><label
          ><input
            type="checkbox"
            checked={columns.includes(column.id)}
            aria-describedby={`bulk-column-${column.id}`}
            onchange={(event) =>
              setColumns(
                event.currentTarget.checked
                  ? [...columns, column.id]
                  : columns.filter((id) => id !== column.id),
              )}
          />{column.label}</label
        >
        <small id={`bulk-column-${column.id}`}>{COLUMN_NOTES[column.id]}</small></div
      >
    {/each}
  </fieldset>
  <p
    >Domain and actions stay available. This only changes the List view, not evidence or exports.
    Save a review view to reuse these choices.</p
  >
  <div class="toolbar">
    <button
      type="button"
      class="btn small"
      onclick={() => setColumns(BULK_RESULT_COLUMNS.map(({ id }) => id))}>Show all columns</button
    >
    <button
      type="button"
      class="btn small"
      disabled={!removableColumns.length}
      onclick={() => setColumns(columns.filter((id) => !emptyListColumns.includes(id)))}
    >
      Hide empty columns{#if removableColumns.length}{` (${removableColumns.map(({ label }) => label).join(', ')})`}{/if}
    </button>
  </div>
  <FieldGuide terms={['Fast lookup', 'Deep lookup', 'Authoritative evidence']} />
</details>
<style>
  .column-picker[open] {
    flex: 1 0 100%;
  }
  .column-picker summary {
    min-height: 44px;
    align-content: center;
    cursor: pointer;
    font: 650 var(--text-xs) var(--font-heading);
  }
  .column-picker fieldset {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
    gap: 8px 18px;
    min-width: 0;
    margin: 6px 0 10px;
    padding: 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .column-picker legend {
    font: 650 var(--text-xs) var(--font-sans);
  }
  .column-picker label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .column-picker small {
    display: block;
    padding-left: 22px;
    color: var(--muted);
    font-size: var(--text-xs);
    line-height: 1.45;
  }
  .column-picker input {
    width: 16px;
    height: 16px;
    min-height: 0;
  }
  .column-picker p {
    margin: 8px 0;
    color: var(--muted);
    font-size: var(--text-xs);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
</style>
