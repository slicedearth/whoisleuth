<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { identifySavedFile, previewSavedCaseFile } from '#lib/analysis/saved-file-review.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import CopyableCommand from './CopyableCommand.svelte';
  import DeferredSurface from './DeferredSurface.svelte';

  let { onworkspace }: { onworkspace: (file: File) => Promise<void> } = $props();
  type Format = NonNullable<Awaited<ReturnType<typeof identifySavedFile>>>;
  let opened = $state(false);
  let selected = $state.raw<{ file: File | null; format: Format } | null>(null);
  let replayFile = $state.raw<File | null>(null);
  let casePreview = $state.raw<Awaited<ReturnType<typeof previewSavedCaseFile>> | null>(null);
  let busy = $state(false), message = $state(''), error = $state('');
  let generation = 0;
  const loadReplay = () => import('./LookupEvidenceReplayForm.svelte');

  function clear() {
    generation++;
    selected = null; replayFile = null; casePreview = null;
    busy = false; message = ''; error = '';
  }
  onDestroy(clear);
  onMount(() => {
    let owner = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (owner.workspaceId !== next.workspaceId || owner.generation !== next.generation) clear();
      owner = next;
    });
  });

  async function select(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || busy) return;
    clear();
    const turn = generation;
    busy = true;
    try {
      const format = await identifySavedFile(file);
      if (turn !== generation) return;
      if (!format) { message = 'File format not recognised by this picker. Use the original tool or the offline CLI artefact verifier.'; return; }
      // There is no reason to keep bytes for an unsupported format or a private original.
      selected = { file: format.supported && format.id !== 'private_lookup' ? file : null, format };
      message = format.supported ? `${format.label} · format v${format.version}.`
        : `${format.label} · unsupported or missing version. No preview was opened.`;
    } catch {
      if (turn === generation) error = 'Could not read this file as bounded UTF-8 JSON. Check the format and size; nothing was imported.';
    } finally { if (turn === generation) busy = false; }
  }

  async function review() {
    const choice = selected;
    if (busy || !choice?.file || !choice.format.supported) return;
    const { file, format } = choice;
    if (format.id === 'private_lookup') return;
    if (format.id === 'replay') { replayFile = file; selected = null; return; }
    const turn = generation;
    busy = true; error = '';
    try {
      if (format.id === 'cases') {
        const preview = await previewSavedCaseFile(file);
        if (turn === generation) casePreview = preview;
      } else {
        await onworkspace(file);
        if (turn === generation) message = format.id === 'encrypted_workspace'
          ? 'Opened the backup review. The selected file is still locked.'
          : 'Opened the workspace backup preview. Nothing was imported.';
      }
    } catch {
      if (turn === generation) error = 'The selected file could not be opened in its review. Nothing was imported.';
    } finally {
      if (turn === generation) { busy = false; selected = null; }
    }
  }
</script>

<svelte:window onpagehide={clear} />
<details bind:open={opened} ontoggle={event => { if (!event.currentTarget.open) clear(); }} class="card saved-file">
  <summary>Review a saved file</summary>
  {#if opened}<div class="body">
    <p>Identify one local JSON file before opening its review. Choosing a file does not import, unlock, upload or collect anything.</p>
    <label>Choose saved JSON <input type="file" accept="application/json,.json" disabled={busy} onchange={event => void select(event)} /></label>
    <p role="status">{busy ? 'Reading the selected file…' : message}</p>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if selected?.format.supported}
      {#if selected.format.id === 'private_lookup'}
        <p>Keep the private CLI original. Create a separate, minimised replay file to open here:</p>
        <CopyableCommand command="whoisleuth export lookup.json --output evidence.json" label="create a browser replay file command" compact />
      {:else}
        <button class="btn" type="button" disabled={busy} onclick={() => void review()}>{selected.format.id === 'replay' ? 'Open Lookup replay' : selected.format.id === 'cases' ? 'Preview Case export' : 'Open backup review'}</button>
      {/if}
    {/if}
    {#if casePreview}
      <div role="region" aria-label="Read-only Case export preview">
        <p>{casePreview.count} readable {casePreview.count === 1 ? 'Case' : 'Cases'} · {casePreview.skipped} skipped. This is a trial read, not a comparison with your workspace.</p>
        {#if casePreview.brandProfileReferencesOmitted || casePreview.authoredHistoryOmitted || casePreview.evidenceHistoryOmitted}
          <p>Not admitted by the reader: {casePreview.brandProfileReferencesOmitted} Brand references, {casePreview.authoredHistoryOmitted} authored history records and {casePreview.evidenceHistoryOmitted} evidence snapshots.</p>
        {/if}
        <a href="/cases">Open Cases for deliberate import</a>
      </div>
    {/if}
    {#if replayFile}
      {#key replayFile}<DeferredSurface load={loadReplay} props={{ initialFile: replayFile }} loadingLabel="Opening Lookup replay…" unavailableLabel="Lookup replay could not be opened." />{/key}
    {/if}
    {#if !busy && (selected || replayFile || casePreview || message || error)}<button class="btn" type="button" onclick={clear}>Clear file review</button>{/if}
  </div>{/if}
</details>

<style>
  .saved-file { margin-block: 1rem; min-width: 0; padding: var(--card-pad); overflow-wrap: anywhere; }
  summary { cursor: pointer; font-weight: 700; }
  .body { min-width: 0; display: grid; gap: .65rem; margin-top: .75rem; }
  label { display: grid; gap: .25rem; min-width: 0; }
  input { max-width: 100%; min-width: 0; }
  p { margin: 0; font-size: var(--text-sm); }
  p:empty { display: none; }
  button { justify-self: start; }
</style>
