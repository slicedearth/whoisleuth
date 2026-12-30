<script lang="ts">
  import { onDestroy } from 'svelte';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { BackupComparison } from '#lib/analysis/workspace-backup-comparison.ts';
  import type { BackupCandidates, RecoveryChoice } from '#lib/analysis/workspace-backup-selection.ts';
  import { compareInWorker, selectInWorker } from '#lib/workspace-backup-comparison-worker.ts';
  import { MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES } from '#lib/workspace-archive.ts';
  import Pagination from './Pagination.svelte';
  import WorkspaceBackupDifferences from './WorkspaceBackupDifferences.svelte';

  let { onpreview }: { onpreview: (candidates: BackupCandidates, side: 'A' | 'B', choices: readonly RecoveryChoice[]) => Promise<void> } = $props();
  const sides = ['A', 'B'] as const;
  const pageSize = 15;
  let form: HTMLFormElement;
  let files = $state.raw<Partial<Record<'A' | 'B', File>>>({});
  let phrases = $state({ A: '', B: '' });
  let result = $state.raw<BackupComparison | null>(null);
  let pending = $state.raw<AbortController | null>(null);
  let error = $state('');
  let page = $state(1);
  let differencesOnly = $state(true);
  const different = $derived(result?.sections.filter(section => section.state !== 'Same') ?? []);

  function clear() {
    pending?.abort();
    pending = null;
    phrases = { A: '', B: '' };
    form?.reset();
    files = {};
    result = null;
    error = '';
    page = 1;
  }
  onDestroy(clear);

  async function preview(side: 'A' | 'B', choices: readonly RecoveryChoice[], passphrase: string) {
    const file = files[side];
    if (pending || !file || !result) return;
    const operation = new AbortController();
    pending = operation;
    error = '';
    phrases = { A: '', B: '' };
    try {
      const identity = side === 'A' ? result.first : result.second;
      const selected = await selectInWorker({ source: { file, passphrase }, identity, choices }, operation.signal);
      if (!operation.signal.aborted) await onpreview(selected, side, choices);
    } catch (cause) {
      if (!operation.signal.aborted) error = cause instanceof Error ? cause.message : 'Could not reopen this selection.';
    } finally {
      if (pending === operation) pending = null;
    }
  }

  async function compare() {
    if (pending || !files.A || !files.B) return;
    const operation = new AbortController();
    pending = operation;
    result = null;
    error = '';
    page = 1;
    differencesOnly = true;
    try {
      const task = compareInWorker({ file: files.A, passphrase: phrases.A }, { file: files.B, passphrase: phrases.B }, operation.signal);
      phrases = { A: '', B: '' };
      const answer = await task;
      if (!operation.signal.aborted) result = answer;
    } catch (cause) {
      if (!operation.signal.aborted) error = cause instanceof Error ? cause.message : 'Could not compare these files.';
    } finally {
      if (pending === operation) pending = null;
    }
  }
</script>
<svelte:window onpagehide={clear} />

<section class="comparison card" aria-label="Compare two backups">
  <h3>Compare two backups</h3>
  <p>Choose two workspace files. A and B follow your selection, not the dates. Neither file is imported.</p>
  <form bind:this={form} onsubmit={event => { event.preventDefault(); void compare(); }}>
    <div class="inputs">
      {#each sides as side}
        <fieldset disabled={!!pending}>
          <legend>Backup {side}</legend>
          <label>File {side}
            <input type="file" accept=".json,application/json" onchange={event => {
              files = { ...files, [side]: event.currentTarget.files?.[0] };
              phrases[side] = '';
              result = null;
              error = '';
            }}>
          </label>
          <label>Passphrase {side} (if encrypted)
            <input type="password" autocomplete="new-password" maxlength={MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES}
              bind:value={phrases[side]} disabled={!files[side]} />
          </label>
        </fieldset>
      {/each}
    </div>
    <div class="toolbar">
      <button class="primary" type="submit" disabled={!files.A || !files.B || !!pending}>Compare files</button>
      <button class="btn" type="button" onclick={clear}>{pending ? 'Cancel comparison' : 'Clear files'}</button>
    </div>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  <p role="status">
    {#if pending}{result ? 'Checking the selected records locally…' : 'Checking both files locally…'}
    {:else if result}Same contents: {result.sections.length - different.length} of {result.sections.length} sections, ignoring export times.{/if}
  </p>
  {#if result}
    <div class="inputs">
      {#each [result.first, result.second] as file, index}
        <p><strong>{sides[index]} · v{file.version}</strong> · {file.encrypted ? 'Encrypted' : 'Plain text'}<br>
          {file.created ? formatEvidenceDate(file.created) : 'Creation time not recorded'}</p>
      {/each}
    </div>
    {#if result.originals && !result.originals.onlyA && !result.originals.onlyB && !result.originals.both}
      <p>Neither backup requires original files.</p>
    {:else if result.originals}
      <p><strong>Original files required:</strong> {result.originals.onlyA} only by A · {result.originals.both} by both · {result.originals.onlyB} only by B. File contents were not checked.</p>
      {#if result.originalCases?.length}
        <details>
          <summary>Cases that require originals not listed in the other backup ({result.originalCases.length})</summary>
          <p>These are reference differences, not missing files on disk. One original can belong to several Cases. Use the separate file check in a backup review to match the bytes.</p>
          <ul aria-label="Different original requirements">
            {#each result.originalCases.slice((page - 1) * pageSize, page * pageSize) as item}
              <li><code>{item.caseId}</code><span>Only A: {item.onlyA}</span><span>Only B: {item.onlyB}</span></li>
            {/each}
          </ul>
          <Pagination currentPage={page} pageCount={Math.ceil(result.originalCases.length / pageSize)} setPage={value => page = value} ariaLabel="Original requirement pages" />
        </details>
      {/if}
    {:else}<p>Could not compare original file requirements. Check each backup separately.</p>{/if}
    <label class="toggle"><input type="checkbox" bind:checked={differencesOnly}> Hide identical sections</label>
    <ul aria-label="Backup sections compared">
      {#each differencesOnly ? different : result.sections as section (section.id)}
        <li>
          <strong>{section.label}</strong>
          <span>A: {section.a ?? 'Unknown'} · B: {section.b ?? 'Unknown'}</span>
          <span>{section.state}</span>
          {#if section.state === 'Not comparable' && section.recordSection}
            <small>Could not pair individual records.</small>
          {:else if section.changes?.length === 0}
            <small>The section differs but no individual record changed. Check record order and section metadata.</small>
          {/if}
        </li>
      {/each}
    </ul>
    {#key result}<WorkspaceBackupDifferences {result} disabled={!!pending} onpreview={preview} />{/key}
    <p>Different formats and sections missing from older files are not compared. Use <strong>Review backup file</strong> for a whole backup, including other sections or a recovery rehearsal.</p>
  {/if}
</section>

<style>
  .comparison { display: grid; gap: 14px; padding: var(--card-pad); margin-block: 16px; overflow-wrap: anywhere; }
  .inputs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: 12px; }
  .toolbar { margin-top: 12px; }
  h3, p, ul, fieldset { margin: 0; }
  summary { cursor: pointer; font-size: var(--text-sm); font-weight: 700; }
  .comparison > * { min-width: 0; }
  p, li, label { font-size: var(--text-sm); }
  p:empty, ul:empty { display: none; }
  fieldset { border: 1px solid var(--border); border-radius: var(--radius-sm); min-width: 0; padding: 10px 14px 14px; }
  legend { font-weight: 700; padding-inline: .35rem; }
  label { display: grid; gap: 5px; }
  label + label { margin-top: 10px; }
  .toggle { display: flex; align-items: center; gap: 8px; }
  fieldset input { width: 100%; min-width: 0; }
  ul { list-style: none; padding: 0; }
  li { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: 4px 12px; padding: 10px 0; border-top: 1px solid var(--border); }
  code { white-space: normal; overflow-wrap: anywhere; }
  li small { grid-column: 1 / -1; }
  [role='alert'] { color: var(--danger); }
</style>
