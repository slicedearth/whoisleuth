<script module lang="ts">
  export type SavedFileOpenRequest = Readonly<{ focusOwner: Element | null }>;
</script>

<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { identifySavedFile } from '#lib/analysis/saved-file-review.ts';
  import type { WorkspaceBackupFile } from '#lib/analysis/saved-file-review.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { onDisclosureClose } from '#lib/disclosure-close.ts';
  import CaseImportReview from './CaseImportReview.svelte';
  import CopyableCommand from './CopyableCommand.svelte';
  import DeferredSurface from './DeferredSurface.svelte';

  let { onworkspace, onpackage, openRequest }: {
    onworkspace: (file: WorkspaceBackupFile) => Promise<void>;
    onpackage: (file: File) => Promise<boolean>;
    openRequest?: SavedFileOpenRequest | undefined;
  } = $props();
  type Format = NonNullable<Awaited<ReturnType<typeof identifySavedFile>>>;
  let opened = $state(false);
  let selected = $state.raw<{ file: File | null; format: Format } | null>(null);
  let replayFile = $state.raw<File | null>(null);
  let caseFile = $state.raw<File | null>(null);
  let caseSearchFile = $state.raw<File | null>(null);
  let packetFile = $state.raw<File | null>(null);
  let fileInput = $state<HTMLInputElement>();
  let busy = $state(false), message = $state(''), error = $state('');
  let caseMergePending = $state(false);
  let generation = 0;
  const loadReplay = () => import('./LookupEvidenceReplayForm.svelte');
  const loadPacketReview = () => import('./SavedResponsePacketReview.svelte');
  const loadCaseSearch = () => import('./SelectedCaseFileSearch.svelte');
  const reviewLabels = {
    replay: 'Open Lookup replay',
    cases: 'Preview Case export',
    response_packet: 'Verify response packet',
    package: 'Review evidence package',
    workspace: 'Open backup review',
    encrypted_workspace: 'Open backup review',
  } as const;

  $effect(() => {
    if (!openRequest) return;
    const { focusOwner } = openRequest;
    opened = true;
    let current = true;
    void tick().then(() => {
      // Loading the workspace tools can take long enough for the analyst to
      // move elsewhere. Open the picker without taking focus back from them.
      if (!current || document.activeElement !== focusOwner || !fileInput?.isConnected || fileInput.disabled) return;
      fileInput.focus({ preventScroll: true });
      fileInput.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => { current = false; };
  });

  function clear() {
    generation++;
    selected = null; replayFile = null; caseFile = null; caseSearchFile = null; packetFile = null;
    busy = false; caseMergePending = false; message = ''; error = '';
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
      // A backup handoff owns its decoded document; other supported reviewers
      // still receive the selected File. Neither is kept for a private original.
      selected = { file: format.supported && format.id !== 'private_lookup' && !format.openBackup ? file : null, format };
      message = !format.supported ? `${format.label} · unsupported or missing version. No preview was opened.`
        : format.version === null ? `${format.label} · contents not checked.` : `${format.label} · format v${format.version}.`;
    } catch {
      if (turn === generation) error = 'Could not identify this file. Check its format and size; nothing was imported.';
    } finally { if (turn === generation) busy = false; }
  }

  async function review() {
    const choice = selected;
    if (busy || !choice?.format.supported) return;
    const { file, format } = choice;
    if (format.id === 'private_lookup' || (!file && !format.openBackup)) return;
    if (file && format.id === 'replay') { replayFile = file; selected = null; return; }
    if (file && format.id === 'cases') { caseSearchFile = null; caseFile = file; selected = null; message = ''; return; }
    if (file && format.id === 'response_packet') { packetFile = file; selected = null; message = ''; return; }
    const turn = generation;
    busy = true; error = '';
    try {
      if (format.openBackup) {
        await onworkspace(format.openBackup());
        if (turn === generation) message = format.id === 'encrypted_workspace'
          ? 'Opened the backup review. The selected file is still locked.'
          : 'Opened the workspace backup preview. Nothing was imported.';
      } else {
        if (!file || format.id !== 'package' || !await onpackage(file)) throw new Error('Package review did not open.');
        if (turn === generation) message = 'Opened the evidence package review below.';
      }
      if (turn === generation) selected = null;
    } catch {
      if (turn === generation) error = 'The selected file could not be opened in its review. Nothing was imported.';
    } finally { if (turn === generation) busy = false; }
  }

  // A pointer click does not focus the button in every browser, so focus can still be where it was.
  function returnToPicker(focusOrigin: Element | null) {
    const focused = document.activeElement;
    if (focusOrigin && fileInput?.isConnected && (focused === document.body || focused === focusOrigin)) fileInput.focus();
  }

  async function closeCasePreview(focusOrigin: Element | null, status: string) {
    caseFile = null;
    caseMergePending = false;
    if (status) message = status;
    await tick();
    returnToPicker(focusOrigin);
  }

  async function clearAndFocus() {
    const focusOrigin = document.activeElement;
    clear();
    await tick();
    returnToPicker(focusOrigin);
  }
</script>

<svelte:window onpagehide={clear} />
<details bind:open={opened} {@attach onDisclosureClose(clear)} class="card saved-file">
  <summary aria-disabled={caseMergePending || undefined} onclick={event => { if (caseMergePending) event.preventDefault(); }}>Saved file review</summary>
  {#if opened}<div class="body">
    {#if !caseFile}
      <p>Identify a local JSON, ZIP or encrypted <code>.wlep</code> file. Selecting it does not import or upload anything.</p>
      <label>Choose saved file <input bind:this={fileInput} type="file" accept="application/json,application/zip,.json,.zip,.wlep" disabled={busy} onchange={event => void select(event)} /></label>
      <p role="status">{busy ? 'Reading the selected file…' : message}</p>
      {#if error}<p role="alert">{error}</p>{/if}
      {#if selected?.format.supported}
        {#if selected.format.id === 'private_lookup'}
          <p>Keep the private CLI original. Create a separate, minimised replay file to open here:</p>
          <CopyableCommand command="whoisleuth export lookup.json --output evidence.json" label="create a browser replay file command" compact />
        {:else}
          <button class="btn" type="button" disabled={busy} onclick={() => void review()}>{reviewLabels[selected.format.id]}</button>
          {#if selected.format.id === 'cases' && selected.file}
            <button class="btn" type="button" disabled={busy} aria-expanded={caseSearchFile !== null}
              onclick={() => { caseSearchFile = caseSearchFile ? null : selected?.file ?? null; }}>{caseSearchFile ? 'Close selected Case search' : 'Search this Case export without importing'}</button>
          {/if}
        {/if}
      {/if}
    {:else}
      <CaseImportReview file={caseFile} onclose={closeCasePreview} oncommitted={(_, status) => { message = status; }}
        onmerging={(file, pending) => { if (file === caseFile) caseMergePending = pending; }} />
    {/if}
    {#if caseSearchFile}
      {#key caseSearchFile}<DeferredSurface load={loadCaseSearch} props={{ file: caseSearchFile }} loadingLabel="Opening selected Case search…" unavailableLabel="Selected Case search could not be opened." />{/key}
    {/if}
    {#if replayFile}
      {#key replayFile}<DeferredSurface load={loadReplay} props={{ initialFile: replayFile }} loadingLabel="Opening Lookup replay…" unavailableLabel="Lookup replay could not be opened." />{/key}
    {/if}
    {#if packetFile}
      {#key packetFile}<DeferredSurface load={loadPacketReview} props={{ file: packetFile }} loadingLabel="Opening response packet verification…" unavailableLabel="Response packet verification could not be opened." />{/key}
    {/if}
    {#if !busy && !caseFile && (selected || replayFile || packetFile || caseSearchFile || message || error)}<button class="btn" type="button" onclick={clearAndFocus}>Clear file review</button>{/if}
  </div>{/if}
</details>

<style>
  .saved-file { margin-block: 1rem; min-width: 0; padding: var(--card-pad); overflow-wrap: anywhere; }
  summary { cursor: pointer; font-weight: 700; }
  summary[aria-disabled='true'] { cursor: default; }
  .body { min-width: 0; display: grid; gap: .65rem; margin-top: .75rem; }
  label { display: grid; gap: .25rem; min-width: 0; }
  input { max-width: 100%; min-width: 0; }
  p { margin: 0; font-size: var(--text-sm); }
  p:empty { display: none; }
  button { justify-self: start; }
</style>
