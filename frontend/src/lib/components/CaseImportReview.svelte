<script lang="ts">
  import { onMount } from 'svelte';
  import { readCaseImportFile } from '#lib/analysis/saved-file-review.ts';
  import { CaseImportPreviewChangedError, confirmCaseImport, previewCaseImport } from '#lib/cases.ts';
  import { BrowserLocalDataError } from '#lib/browser-local-data-content.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import type { CaseImportPreview } from '../../../../packages/cases/case-storage-model.mts';

  let { file, onclose, oncommitted, onmerging }: {
    file: File;
    onclose: (restoreFocus: boolean) => void;
    oncommitted: (result: Awaited<ReturnType<typeof confirmCaseImport>>, message: string) => void;
    onmerging?: (file: File, pending: boolean) => void;
  } = $props();
  let heading = $state<HTMLHeadingElement>();
  let panel = $state<HTMLElement>();
  let preview = $state.raw<CaseImportPreview | null>(null);
  let busy = $state<'reading' | 'saving' | null>('reading');
  let error = $state(''), stale = $state(false);
  let controller: AbortController | null = null;

  function close() {
    controller?.abort();
    preview = null;
    onclose(panel?.contains(document.activeElement) === true || document.activeElement === document.body);
  }

  async function review() {
    const request = new AbortController();
    controller = request;
    preview = null; stale = false; error = ''; busy = 'reading';
    try {
      const value = await readCaseImportFile(file);
      if (request.signal.aborted) return;
      const prepared = await previewCaseImport(value);
      if (!request.signal.aborted) preview = prepared;
    } catch (cause) {
      if (!request.signal.aborted) error = cause instanceof Error ? cause.message : 'The Case file could not be reviewed.';
    } finally { if (!request.signal.aborted) busy = null; }
  }

  async function commit() {
    if (!preview?.changes.length || busy) return;
    const reviewed = preview;
    const request = new AbortController();
    controller = request;
    busy = 'saving'; error = '';
    onmerging?.(file, true);
    let committed: Awaited<ReturnType<typeof confirmCaseImport>>;
    try {
      committed = await confirmCaseImport(reviewed, request.signal);
    } catch (cause) {
      if (request.signal.aborted) return;
      error = cause instanceof Error ? cause.message : 'The Case import could not be completed.';
      if (cause instanceof CaseImportPreviewChangedError || cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_COMMIT_UNKNOWN') {
        preview = null;
        stale = cause instanceof CaseImportPreviewChangedError;
      }
      return;
    } finally {
      onmerging?.(file, false);
      if (!request.signal.aborted) busy = null;
    }
    if (request.signal.aborted) return;
    close();
    oncommitted(committed, `Imported ${reviewed.added} new and ${reviewed.updated} merged cases.`);
  }

  function clearScope() {
    controller?.abort();
    preview = null;
    onclose(false);
  }

  onMount(() => {
    const owner = captureConsoleReferenceScope();
    const unsubscribe = subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (next.workspaceId !== owner.workspaceId || next.generation !== owner.generation) clearScope();
    });
    heading?.focus();
    void review();
    return () => { unsubscribe(); controller?.abort(); };
  });
</script>

<svelte:window onpagehide={clearScope} />
<section class="card case-import-review" aria-label="Case import preview" aria-busy={busy !== null} bind:this={panel}>
  <h3 tabindex="-1" bind:this={heading}>Review Cases before merging</h3>
  <p>Newer local values take precedence for matching Cases. Nothing is written to this workspace until you confirm.</p>
  {#if busy === 'reading'}<p role="status">Reading the selected Case file…</p>{/if}
  {#if busy === 'saving'}<p role="status">Merging the reviewed Cases…</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if preview}
    <p><strong>{preview.added} new · {preview.updated} existing Cases changed · {preview.skipped} skipped</strong></p>
    {#if preview.skipped}<p>Skipped records were invalid or beyond the Case limit.</p>{/if}
    {#if preview.brandProfileReferencesOmitted || preview.authoredHistoryOmitted || preview.evidenceHistoryOmitted}
      <p>Not included in the merge: {preview.brandProfileReferencesOmitted} Brand references, {preview.authoredHistoryOmitted} authored-history records and {preview.evidenceHistoryOmitted} imported evidence snapshots.</p>
    {/if}
    {#if preview.pruned}
      <p><strong>Storage limit:</strong> merging will omit {preview.pruned} older evidence {preview.pruned === 1 ? 'snapshot' : 'snapshots'} to fit.</p>
      <details>
        <summary>See Cases affected by the storage limit</summary>
        <ul>{#each preview.removed as item (item.caseId)}<li>{item.domain} · {item.caseId} · {item.snapshotIds.length} omitted · {item.remainingSnapshots} retained</li>{/each}</ul>
      </details>
    {/if}
    {#if preview.changes.length}
      <details>
        <summary>See new and changed Cases</summary>
        <ul>{#each preview.changes as item (item.id)}<li>{item.kind === 'add' ? 'New' : 'Changed'} · {item.domain} · {item.id}</li>{/each}</ul>
      </details>
    {:else}
      <p>No changes to merge.</p>
    {/if}
  {/if}
  <div class="toolbar">
    {#if preview?.changes.length}
      <button type="button" class="primary" disabled={busy !== null} onclick={() => void commit()}>Merge reviewed Cases</button>
    {:else if stale}
      <button type="button" class="primary" disabled={busy !== null} onclick={() => { heading?.focus(); void review(); }}>Review again</button>
    {/if}
    <button type="button" class="btn" disabled={busy === 'saving'} onclick={close}>Close Case preview</button>
  </div>
</section>

<style>
  .case-import-review { display: grid; gap: 10px; margin-block: 12px; padding: var(--card-pad); min-width: 0; overflow-wrap: anywhere; }
  h3, p, ul { margin: 0; }
  p, li { font-size: var(--text-sm); }
  summary { cursor: pointer; }
  ul { padding-inline-start: 1.5rem; }
</style>
