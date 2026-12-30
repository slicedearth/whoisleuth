<script lang="ts">
  import { onMount } from 'svelte';
  import { readCaseImportFile } from '#lib/analysis/saved-file-review.ts';
  import { boundedTechnologyText } from '#lib/analysis/lookup-display-shared.ts';
  import { CaseImportPreviewChangedError, confirmCaseImport, previewCaseImport } from '#lib/cases.ts';
  import { BrowserLocalDataError } from '#lib/browser-local-data-content.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import type { CaseImportPreview } from '../../../../packages/cases/case-storage-model.mts';

  let { file, onclose, oncommitted, onmerging }: {
    file: File;
    /** `focusOrigin` is what held focus when the review closed, or null when focus should stay where it is. */
    onclose: (focusOrigin: Element | null, message: string) => void;
    oncommitted: (result: Awaited<ReturnType<typeof confirmCaseImport>>, message: string) => void;
    onmerging?: (file: File, pending: boolean) => void;
  } = $props();
  let heading = $state<HTMLHeadingElement>();
  let panel = $state<HTMLElement>();
  let preview = $state.raw<CaseImportPreview | null>(null);
  let busy = $state<'reading' | 'saving' | null>('reading');
  let error = $state(''), stale = $state(false);
  let controller: AbortController | null = null;
  let mergeAttempted = false;
  const fileName = $derived(boundedTechnologyText(file.name, 180));
  const visibleChanges = $derived(preview?.changes.slice(0, 3) ?? []);

  function close(focusOrigin: Element | null, previewOnly: boolean) {
    controller?.abort();
    preview = null;
    onclose(focusOrigin, previewOnly ? 'Preview closed. No Cases were changed by this preview.' : '');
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
    mergeAttempted = true;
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
    const focused = document.activeElement;
    close(panel?.contains(focused) || focused === document.body ? focused : null, false);
    oncommitted(committed, `Imported ${reviewed.added} new and ${reviewed.updated} merged cases.`);
  }

  function clearScope() {
    controller?.abort();
    preview = null;
    onclose(null, '');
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
  <dl class="preview-file">
    <div><dt>Selected file</dt><dd><bdi>{fileName || 'Unnamed file'}</bdi></dd></div>
    {#if preview}<div><dt>Format</dt><dd>Case export (JSON)</dd></div>{/if}
  </dl>
  {#if busy === 'reading'}<p role="status">Reading the selected Case file…</p>{/if}
  {#if busy === 'saving'}<p role="status">Merging the reviewed Cases…</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if preview}
    <div class="preview-summary">
      {#if busy !== 'saving'}<p>Preview only — no changes made</p>{/if}
      <p><strong><span>{preview.added} new</span> <span>· {preview.updated} existing Cases changed</span> <span>· {preview.skipped} skipped</span></strong></p>
      {#if visibleChanges.length}
        <ul aria-label="Cases in this preview">
          {#each visibleChanges as item (item.id)}
            <li>{item.kind === 'add' ? 'New' : 'Changed'} · <bdi>{item.domain}</bdi></li>
          {/each}
          {#if preview.changes.length > visibleChanges.length}<li>And {preview.changes.length - visibleChanges.length} more. Open the full list below.</li>{/if}
        </ul>
      {/if}
    </div>
    {#if preview.skipped}<p>Skipped records were invalid or beyond the Case limit.</p>{/if}
    {#if preview.brandProfileReferencesOmitted || preview.authoredHistoryOmitted || preview.evidenceHistoryOmitted}
      <p>Not included in the merge: {preview.brandProfileReferencesOmitted} Brand references, {preview.authoredHistoryOmitted} authored-history records and {preview.evidenceHistoryOmitted} imported evidence snapshots.</p>
    {/if}
    {#if preview.actionsOmitted || preview.branchesOmitted}
      <p>Of the omitted history, response actions: {preview.actionsOmitted}; investigation branches: {preview.branchesOmitted}. Saved records take priority.</p>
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
  <div class="toolbar preview-actions">
    <button type="button" class="btn" disabled={busy === 'saving'} onclick={() => close(document.activeElement, !mergeAttempted)}>Close Case preview</button>
    {#if preview?.changes.length}
      <div class="merge-action">
        <p>Merging writes to this workspace. Newer local values take precedence for matching Cases.</p>
        <button type="button" class="btn" disabled={busy !== null} onclick={() => void commit()}>Merge reviewed Cases</button>
      </div>
    {:else if stale}
      <button type="button" class="primary" disabled={busy !== null} onclick={() => { heading?.focus(); void review(); }}>Review again</button>
    {/if}
  </div>
</section>

<style>
  .case-import-review { display: grid; gap: 10px; margin-block: 12px; padding: var(--card-pad); min-width: 0; overflow-wrap: anywhere; }
  h3, p, ul, dl, dd { margin: 0; }
  p, li { font-size: var(--text-sm); }
  .preview-file { display: flex; flex-wrap: wrap; gap: .45rem 1.25rem; font-size: var(--text-sm); }
  .preview-file div { min-width: 0; }
  dt, .merge-action p { color: var(--muted); font-size: var(--text-xs); }
  dd { font-weight: 650; }
  .preview-summary { display: grid; gap: .25rem; padding: .65rem .8rem; background: var(--panel-raised); border: 1px solid var(--border); border-radius: var(--radius-sm); }
  .preview-summary strong span { white-space: nowrap; }
  .preview-actions { margin-block-start: .25rem; align-items: end; justify-content: space-between; }
  .merge-action { display: grid; gap: .4rem; justify-items: start; }
  summary { cursor: pointer; }
  ul { padding-inline-start: 1.5rem; }
</style>
