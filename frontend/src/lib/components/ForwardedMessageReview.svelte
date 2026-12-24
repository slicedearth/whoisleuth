<script lang="ts">
  import { onDestroy } from 'svelte';
  import { MESSAGE_INTAKE_INPUTS, MAX_MESSAGE_INTAKE_BYTES, MAX_MESSAGE_BATCH_FILES } from '../../../../packages/contracts/message-intake.mts';
  import { runMessageBatchWorker } from '#lib/message-intake-worker.ts';
  import type { MessageBatchReview } from '#lib/message-intake-worker-model.ts';

  let { onreview, disabled = false }: { onreview: (file: File) => void; disabled?: boolean } = $props();
  let files = $state.raw<readonly File[]>([]);
  let result = $state.raw<MessageBatchReview | null>(null);
  let pending = $state(false), error = $state('');
  let input: HTMLInputElement;
  let active: AbortController | null = null;
  const limitText = `Select two to ${MAX_MESSAGE_BATCH_FILES} non-empty EML files, up to ${MAX_MESSAGE_INTAKE_BYTES / 1024 ** 2} MiB total.`;
  const limitedFiles = $derived(result?.files.filter(state => state !== 'reviewed').length ?? 0);

  function cancel() {
    active?.abort();
    active = null;
    pending = false;
  }
  onDestroy(cancel);

  function clear() {
    cancel();
    input.value = '';
    files = [];
    result = null;
    error = '';
  }

  function select() {
    cancel();
    error = '';
    result = null;
    const selected = input.files;
    if (!selected?.length) { files = []; return; }
    if (selected.length >= 2 && selected.length <= MAX_MESSAGE_BATCH_FILES) {
      const admitted = Array.from(selected);
      if (admitted.every(file => file.size > 0) && admitted.reduce((total, file) => total + file.size, 0) <= MAX_MESSAGE_INTAKE_BYTES) {
        files = admitted;
        return;
      }
    }
    clear();
    error = limitText;
  }

  async function compare() {
    if (disabled || pending || files.length < 2) return;
    error = '';
    result = null;
    pending = true;
    const operation = new AbortController();
    active = operation;
    try {
      const compared = await runMessageBatchWorker({ kind: 'email-batch', files, reviewedAt: new Date().toISOString() }, operation.signal);
      if (active === operation) result = compared;
    } catch (cause) {
      if (active === operation) error = cause instanceof Error ? cause.message : 'The selected emails could not be compared.';
    } finally {
      if (active === operation) cancel();
    }
  }
</script>

<section aria-label="Forwarded email comparison">
  <p>{limitText} Compare exact message bytes, not subject lines or recipients. Files and results stay in this review.</p>
  <label>Select EML files <input type="file" multiple accept={MESSAGE_INTAKE_INPUTS.email.accept} bind:this={input} onchange={select} {disabled} /></label>
  <div class="actions">
    <button type="button" class="btn" disabled={disabled || pending || files.length < 2} onclick={() => void compare()}>Compare selected emails</button>
    {#if pending}<button type="button" class="btn" onclick={cancel}>Cancel comparison</button>{/if}
    {#if files.length}<button type="button" class="btn" onclick={clear}>Clear selected emails</button>{/if}
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if pending}<p role="status">Comparing selected email files locally…</p>{/if}
  {#if result}
    <p role="status">{result.groups.length} repeated email {result.groups.length === 1 ? 'group' : 'groups'} shown across {files.length} selected files.{#if result.omittedGroups} {result.omittedGroups} additional groups not shown.{/if}</p>
    {#if limitedFiles}
      <ul aria-label="Limited file coverage">
        {#each result.files as state, index}{#if state !== 'reviewed'}<li>{files[index]?.name}: {state}</li>{/if}{/each}
      </ul>
    {/if}
    <details>
      <summary>Where did the supplier’s instructions change?</summary>
      <p>{result.conversation.first ? 'First comparable change by stated date: ' + result.conversation.first : 'No change established between directly linked copies.'}</p>
      <p>Reply headers and dates are claims. Compare only direct replies from the same stated sender. Quoted history is not an original. Confirm changes using a known route.</p>
      {#if result.conversation.clipped}<p>More than 96 parts. Select fewer files for this check.</p>{/if}
      <ol>
        {#each result.conversation.rows as row}
          <li>
            <strong>File {row.file+1} · {row.attached ? 'attached message ' + row.part : 'separate original'} · {row.time ?? 'Undated'}</strong>
            <p>{row.status}{row.quoted ? ' · quoted text left out' : ''}</p>
            {#if row.parents.length}
              <p>Reply header points to {row.parents.map(item => 'file ' + (item.file+1) + (item.attached ? ', part ' + item.part : '')).join('; ')}</p>
              <p>Reply route: {row.route} · payment instructions: {row.payment}</p>
            {/if}
          </li>
        {/each}
      </ol>
      <p>Payment comparison uses labelled bank details in one plain-text body. Multipart or incomplete instructions remain unresolved.</p>
    </details>
    {#each result.groups as group (group.digest)}
      {const representative = $derived(group.entries.find(entry => entry.originalFile) ?? group.entries[0])}
      <details>
        <summary>Same message bytes in {group.entries.length} selected files</summary>
        <ul>{#each group.entries as entry (entry.file)}
          <li>{files[entry.file]?.name} · {entry.originalFile ? 'whole file' : `attached email, part ${entry.part}`}</li>
        {/each}</ul>
        {#if representative && files[representative.file]}
          <button type="button" class="btn small" {disabled} onclick={() => onreview(files[representative.file]!)}>Review {files[representative.file]!.name}</button>
        {/if}
      </details>
    {/each}
    <p>Counts describe selected files, not recipients, delivery or confirmed incidents.</p>
  {/if}
</section>

<style>
  section,label{display:grid;gap:.5rem;min-width:0;font-size:var(--text-xs);overflow-wrap:anywhere}
  section{padding-block:.6rem}
  summary{cursor:pointer}
  p,ul{margin:0}
  input,button{min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere}
  ul{padding-inline-start:1.35rem}
  .actions{display:flex;flex-wrap:wrap;gap:.5rem}
</style>
