<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import MessageCaseSightings from './MessageCaseSightings.svelte';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { runMessageIntakeWorker } from '#lib/message-intake-worker.ts';
  import { MAX_MESSAGE_BATCH_FILES, MAX_MESSAGE_INTAKE_BYTES, MESSAGE_INTAKE_INPUTS } from '../../../../packages/contracts/message-intake.mts';
  import {
    compareReportedMessages, MIN_REPORTED_FILES, REPORTED_MESSAGE_KINDS, REPORTED_ROLES,
    type ReportedFile, type ReportedInput, type ReportedMessageComparison, type ReportedPlace, type ReportedRole,
  } from '../../../../packages/investigation/reported-message-comparison.mts';

  let { onselect, disabled = false }: { onselect: (target: string) => void | Promise<void>; disabled?: boolean } = $props();

  type Selected = Readonly<{ file: File; kind: typeof REPORTED_MESSAGE_KINDS[number] }>;
  const LIMIT = `${MIN_REPORTED_FILES} to ${MAX_MESSAGE_BATCH_FILES} files, up to ${MAX_MESSAGE_INTAKE_BYTES / 1024 ** 2} MiB together`;
  const ACCEPT = REPORTED_MESSAGE_KINDS.map(kind => MESSAGE_INTAKE_INPUTS[kind].accept).join(',');
  const ROLE_LABELS: Readonly<Record<ReportedRole, string>> = {
    displayed: 'Displayed name', text: 'Extracted text', link: 'Link in the file', embedded: 'Inside another link', qr: 'QR code',
  };
  const STATE = { reviewed: 'Read completely', partial: 'Read in part', unavailable: 'Could not be read' } as const;

  let selected = $state.raw<readonly Selected[]>([]), result = $state.raw<ReportedMessageComparison | null>(null);
  let reading = $state(0), busy = $state(false), error = $state(''), message = $state(''), pasted = $state(''), differing = $state(false);
  let input = $state<HTMLInputElement>(), heading = $state<HTMLHeadingElement>();
  let active: AbortController | null = null;
  const hosts = $derived(result ? differing ? result.hosts.filter(host => host.mismatch) : result.hosts : []);
  const mismatches = $derived(result?.hosts.filter(host => host.mismatch).length ?? 0);

  function stop() { active?.abort(); active = null; busy = false; }
  function clearResult() { stop(); result = null; error = ''; message = ''; differing = false; }
  function clear() { clearResult(); selected = []; pasted = ''; if (input) input.value = ''; }
  onDestroy(stop);
  // Locking, signing out or switching workspace ends the review, as leaving the page does.
  onMount(() => {
    let owner = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (owner.workspaceId !== next.workspaceId || owner.generation !== next.generation) clear();
      owner = next;
    });
  });

  const kindOf = (file: File) => {
    const name = file.name.toLowerCase();
    // A generic text MIME type must not override a document extension or the document reader's limits.
    const extension = REPORTED_MESSAGE_KINDS.find(kind =>
      MESSAGE_INTAKE_INPUTS[kind].accept.split(',').some(type => type.startsWith('.') && name.endsWith(type)));
    const mime = REPORTED_MESSAGE_KINDS.find(kind => MESSAGE_INTAKE_INPUTS[kind].accept.split(',').includes(file.type));
    return extension === 'text' ? mime ?? extension : extension ?? mime ?? null;
  };
  /** Refuses a selection as a whole, so no file is left out without a word. */
  function add(files: readonly File[]) {
    clearResult();
    const next = [...selected];
    for (const file of files) {
      const kind = kindOf(file);
      if (!kind) { error = `${file.name} is not a supported format. No file was added.`; return; }
      if (!file.size) { error = `${file.name} is empty. No file was added.`; return; }
      next.push({ file, kind });
    }
    if (next.length > MAX_MESSAGE_BATCH_FILES || next.reduce((total, item) => total + item.file.size, 0) > MAX_MESSAGE_INTAKE_BYTES) { error = `Choose ${LIMIT}. No file was added.`; return; }
    selected = next;
  }
  function choose() {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = '';
    if (files.length) add(files);
  }
  function addPasted() {
    const count = selected.filter(item => item.file.name.startsWith('Pasted text')).length;
    add([new File([pasted], `Pasted text ${count + 1}.txt`, { type: 'text/plain' })]);
    if (!error) pasted = '';
  }
  async function compare() {
    if (busy || disabled || selected.length < MIN_REPORTED_FILES) return;
    clearResult();
    const own = active = new AbortController(), items = selected, reviewedAt = new Date().toISOString(), inputs: ReportedInput[] = [];
    busy = true;
    for (const [index, { file, kind }] of items.entries()) {
      reading = index + 1;
      // Each file is read in its own worker. One that fails is listed, and never hides the others.
      const report = await runMessageIntakeWorker({ kind, file, reviewedAt }, own.signal).then(review => review.report, () => null);
      if (own.signal.aborted) return;
      inputs.push({ name: file.name, kind, report });
    }
    active = null; busy = false;
    result = compareReportedMessages(inputs);
    const found = result.hosts.length + result.omittedHosts;
    message = `${found} ${found === 1 ? 'address' : 'addresses'} compared across ${items.length} files. Nothing was opened or saved.`;
    await tick();
    heading?.focus();
  }
  const fileNotes = (file: ReportedFile) => [STATE[file.state], ...file.sameAs === null ? [] : [`identical to file ${file.sameAs + 1}`],
    ...file.unreviewedAttachments ? [file.unreviewedAttachments === 1 ? '1 attachment was not read; add it as a separate file' : `${file.unreviewedAttachments} attachments were not read; add them as separate files`] : []];
  const places = (items: readonly ReportedPlace[]) => {
    const files = new Map<number, ReportedPlace[]>();
    for (const item of items) files.set(item.file, [...files.get(item.file) ?? [], item]);
    return [...files];
  };
</script>

<svelte:window onpagehide={clear} />

<div class="reported">
  <p>Choose the messages or documents that people reported. Every address is lined up by where it appeared. Files stay on this device, nothing is opened and nothing is saved.</p>
  <fieldset disabled={busy || disabled}>
    <legend class="sr-only">Reported files</legend>
    <label class="field">Add files ({LIMIT})
      <input type="file" multiple accept={ACCEPT} bind:this={input} onchange={choose} aria-describedby="reported-formats" /></label>
    <p id="reported-formats" class="note">Email, text, calendar, PNG with a QR code, PDF or Word.</p>
    <details>
      <summary>Add pasted text</summary>
      <label class="field">Text of one message<textarea rows="3" bind:value={pasted} maxlength={MAX_MESSAGE_INTAKE_BYTES} spellcheck="false"></textarea></label>
      <button class="btn small" type="button" disabled={!pasted.trim()} onclick={addPasted}>Add this text</button>
    </details>
  </fieldset>
  {#if selected.length}
    <ol class="files" aria-label="Selected files">
      {#each selected as item, index (item)}
        {const read = $derived(result?.files[index])}
        <li>
          <span class="name">{item.file.name}</span>
          <span class="note">{[MESSAGE_INTAKE_INPUTS[item.kind].label, ...read ? fileNotes(read) : []].join(' · ')}</span>
          <button class="btn small" type="button" disabled={busy || disabled} aria-label={`Remove file ${index + 1}, ${item.file.name}`} onclick={() => { clearResult(); selected = selected.filter(other => other !== item); }}>Remove</button>
          {#if read?.notes.length}<ul class="note">{#each read.notes as note}<li>{note}</li>{/each}</ul>{/if}
        </li>
      {/each}
    </ol>
  {/if}
  <div class="actions">
    <button class="btn primary" type="button" disabled={busy || disabled || selected.length < MIN_REPORTED_FILES} onclick={() => void compare()}>Compare {selected.length > 1 ? `${selected.length} files` : 'files'}</button>
    {#if busy}<button class="btn" type="button" onclick={() => { clearResult(); message = 'Comparison cancelled. Nothing was saved.'; }}>Cancel</button><span role="status">Reading file {reading} of {selected.length}…</span>
    {:else if selected.length}<button class="btn" type="button" onclick={clear}>Clear files</button>{/if}
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  <p class="note" role="status">{message}</p>

  {#if result}
    <section class="result" aria-labelledby="reported-result">
      <h3 id="reported-result" bind:this={heading} tabindex="-1">Addresses in these reports</h3>
      {#if result.hosts.length}
        {#if mismatches}<label class="choice"><input type="checkbox" bind:checked={differing} />Only where a displayed name and its link differ ({mismatches})</label>{/if}
        <div class="table-wrap">
          <table>
            <caption class="sr-only">Each address with the files it appeared in and the way it appeared</caption>
            <thead><tr><th scope="col">Address</th>{#each REPORTED_ROLES as role}<th scope="col">{ROLE_LABELS[role]}</th>{/each}</tr></thead>
            <tbody>
              {#each hosts as host (host.hostname)}
                <tr>
                  <th scope="row"><code>{host.hostname}</code>
                    <span class="note">In {host.files.length} of {result.files.length} files{host.distinctReports < host.files.length ? ` · counts as ${host.distinctReports} after identical copies` : ''}</span>
                    <button class="text-link" type="button" {disabled} onclick={() => void onselect(host.hostname)} aria-label={`Use in Lookup: ${host.hostname}`}>Use in Lookup</button></th>
                  {#each REPORTED_ROLES as role}
                    <td data-label={ROLE_LABELS[role]} class={{ empty: !host.places[role].length }}>
                      {#each places(host.places[role]) as [file, items] (file)}
                        <p><b>File {file + 1}</b>{#each items as item}<span>{item.where}{#if item.other}<em>{role === 'displayed' ? 'links to' : role === 'embedded' ? 'inside a link to' : 'shown as'} <code>{item.other}</code></em>{/if}</span>{/each}</p>
                      {:else}<span aria-hidden="true">–</span><span class="sr-only">Not found</span>{/each}
                    </td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if result.omittedHosts}<p class="note">{result.omittedHosts} more {result.omittedHosts === 1 ? 'address is' : 'addresses are'} not listed. Compare fewer files to see them.</p>{/if}
        {#if hosts.some(host => host.omittedPlaces)}<p class="note">Some addresses appear in more places than are listed.</p>{/if}
        <p class="note">Extracted text can include hidden link destinations. A shared address does not identify the sender. No links were opened.</p>
        <MessageCaseSightings hostnames={result.hosts.map(host => host.hostname)} originalDigest={null} />
      {:else}<p>No supported web address was found in these files. That does not show that they are genuine.</p>{/if}
    </section>
  {/if}
</div>

<style>
  .reported,fieldset,.result,details{display:grid;gap:12px;min-width:0}
  .reported{padding-block:14px}
  fieldset{margin:0;padding:0;border:0}
  p,h3,ul{margin:0}
  h3{font-size:var(--text-md);scroll-margin-top:76px}
  p{max-width:85ch;font-size:var(--text-xs);line-height:1.55;overflow-wrap:anywhere}
  input,textarea{min-width:0;max-width:100%}
  textarea{width:100%;resize:vertical}
  summary{min-height:32px;padding-block:4px;line-height:1.5;cursor:pointer;font-size:var(--text-xs)}
  details .btn{justify-self:start}
  .note{color:var(--muted);font-size:var(--text-xs)}
  .files{display:grid;margin:0;padding:0 0 0 1.6rem;font-size:var(--text-sm)}
  .files>li{padding:8px 0;border-top:1px solid var(--border)}
  .files .name{margin-right:10px;font-family:var(--mono);font-size:var(--text-xs);overflow-wrap:anywhere}
  .files .btn{margin-left:10px}
  .files ul{padding-left:1.1rem}
  .actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;font-size:var(--text-xs)}
  .choice{display:flex;align-items:center;gap:8px;min-height:36px;font-size:var(--text-xs)}
  .table-wrap{min-width:0;overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:var(--text-xs)}
  th,td{padding:9px 10px;border-top:1px solid var(--border);text-align:left;vertical-align:top}
  tbody th{min-width:12rem;font-weight:400}
  tbody th>*{display:block}
  tbody th code{font-weight:700}
  code{overflow-wrap:anywhere}
  td p{display:grid;gap:2px}
  td p+p{margin-top:6px}
  em{display:block;color:var(--amber);font-style:normal}
  .empty{color:var(--muted)}
  @media(max-width:820px){
    .table-wrap{overflow:visible}
    thead{display:none}
    table,tbody,tr,th,td{display:block}
    tr{padding:10px 0;border-top:1px solid var(--border)}
    th,td{padding:0;border:0}
    tbody th{min-width:0}
    td{margin-top:8px}
    td.empty{display:none}
    td::before{content:attr(data-label);display:block;color:var(--muted)}
  }
</style>
