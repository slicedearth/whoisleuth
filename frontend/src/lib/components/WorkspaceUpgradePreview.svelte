<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { BrowserLocalDataError, BrowserLocalDataUpgradeError, type BrowserLocalDataUpgradeReview } from '#lib/browser-local-data.ts';
  import { lockBrowserWorkspace } from '#lib/browser-workspace-unlock.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { localApplicationInfo } from '#lib/local-application-storage.ts';
  import { createUpgradeBackupDownload, MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES, MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS } from '#lib/workspace-archive.ts';
  import { WORKSPACE_ARCHIVE_COLLECTIONS } from '../../../../packages/contracts/browser-local-collection-manifest.mts';
  import { backupOpensIn, convertsOnOpening, releaseLeftBehind, wayBack } from '../../../../packages/workspace/workspace-upgrade.mts';

  let { review, changed, localApplication, onconvert, onreview, onrefresh }: {
    review: BrowserLocalDataUpgradeReview;
    changed: boolean;
    localApplication: boolean;
    onconvert: (review: BrowserLocalDataUpgradeReview) => Promise<void>;
    /** The saved data changed, so this review replaces the one that is shown. */
    onreview: (review: BrowserLocalDataUpgradeReview) => void;
    onrefresh: () => Promise<void>;
  } = $props();

  let heading = $state<HTMLHeadingElement>();
  let left = $state(false);
  let busy = $state(false);
  let folder = $state('');
  let formOpen = $state(false);
  let passphrase = $state('');
  let repeated = $state('');
  let error = $state('');
  let prepared = $state<{ identity: string; filename: string } | null>(null);

  const portable = new Set<string>(WORKSPACE_ARCHIVE_COLLECTIONS.map(([, id]) => id));
  const converted = $derived(review.collections.filter(convertsOnOpening));
  /** The release that a way back is described for, and what the conversion takes from it. */
  const earlier = $derived(releaseLeftBehind([...review.collections, ...review.added]));
  const back = $derived(wayBack(earlier, review.collections, review.added));
  const inFile = $derived(review.collections.filter(({ id, records }) => portable.has(id) && records > 0));
  const files = $derived(review.collections.find(({ id }) => id === 'cases')?.files ?? null);
  const localOnly = $derived(review.collections.filter(({ id, records }) => !portable.has(id) && records > 0));
  const preparedName = $derived(prepared?.identity === review.identity ? prepared.filename : '');

  onMount(() => {
    heading?.focus();
    let active = true;
    // The steps stay complete without the folder's name.
    if (localApplication) void localApplicationInfo().then(info => { if (active) folder = info.directory; }).catch(() => {});
    return () => { active = false; passphrase = ''; repeated = ''; };
  });

  const count = (value: number, one: string, many = `${one}s`) => `${value.toLocaleString()} ${value === 1 ? one : many}`;

  async function backUp(encrypted: boolean) {
    if (busy) return;
    busy = true; error = '';
    try {
      if (encrypted && passphrase !== repeated) throw new Error('The backup passphrases do not match.');
      const { identity } = review, output = await createUpgradeBackupDownload(review, encrypted ? passphrase : null);
      downloadLocalFile(new Blob([output.content], { type: output.mimeType }), output.filename);
      prepared = { identity, filename: output.filename };
      formOpen = false;
    } catch (cause) {
      if (cause instanceof BrowserLocalDataUpgradeError) {
        onreview(cause.review);
        await tick();
        heading?.focus();
      } else if (cause instanceof BrowserLocalDataError && cause.code === 'LOCAL_DATA_CONFLICT') await onrefresh();
      else error = cause instanceof Error ? cause.message : 'The backup could not be prepared. Nothing was changed.';
    } finally { passphrase = ''; repeated = ''; busy = false; }
  }

  async function leave() {
    if (review.encrypted) lockBrowserWorkspace();
    left = true; formOpen = false; passphrase = ''; repeated = ''; error = '';
    await tick();
    heading?.focus();
  }

  async function convert() {
    if (busy) return;
    busy = true;
    try { await onconvert(review); } finally { busy = false; }
  }
</script>

<section class="workspace-upgrade" aria-labelledby="workspace-upgrade-title">
  {#if left}
    <h1 id="workspace-upgrade-title" tabindex="-1" bind:this={heading}>This workspace was left unchanged</h1>
    <p>It keeps its saved format. {earlier && (back === 'closed' || back === 'read') ? `WHOISleuth ${earlier.id} can still open it.` : 'The version that saved it can still open it.'}{review.encrypted ? ' It is locked again in this tab.' : ''}</p>
    <button class="btn" type="button" onclick={onrefresh}>Review again</button>
  {:else}
    <h1 id="workspace-upgrade-title" tabindex="-1" bind:this={heading}>Review this workspace before it is converted</h1>
    {#if changed}<p class="notice" role="status">The saved workspace changed after your review. Nothing was converted. Review it again.</p>{/if}
    <p>This workspace was saved by an earlier version. Opening it here converts it for this version. Nothing has been changed yet.</p>

    <h2>What changes</h2>
    <ul>
      {#each converted as item (item.id)}
        <li><strong>{item.label}</strong>, {count(item.records, 'record')}: {item.savedVersion === null ? 'saved without a format number' : `saved in format ${item.savedVersion}`}. This version uses format {item.currentVersion}.</li>
      {/each}
      {#each review.added as item (item.id)}
        <li><strong>{item.label}</strong>: not saved here yet. An empty collection is added in format {item.currentVersion}.</li>
      {/each}
    </ul>
    <p>The conversion runs once, when you choose “Convert and open”. Either everything is converted or nothing is.</p>
    <p><strong>{earlier && back === 'closed' ? `WHOISleuth ${earlier.id} and earlier cannot open the converted workspace.` : earlier && back === 'read' ? `WHOISleuth ${earlier.id} can only read the converted workspace.` : 'The version that saved this workspace may not open it after that.'}</strong>{back === 'read' ? '' : ' An earlier version refuses all of it, including Cases.'}</p>
    {#if review.collections.some(({ source }) => source === 'legacy-localstorage')}<p>The older copy in this browser’s local storage is kept as it is.</p>{/if}

    <h2>Keep a way back</h2>
    {#if localApplication}
      <ol>
        <li>Stop the application in its terminal with <kbd>Ctrl</kbd> + <kbd>C</kbd>.</li>
        <li>Copy the whole workspace folder{#if folder}, <code>{folder}</code>,{/if} to another private place.</li>
        <li>Start the application again with the original folder, open the new launch link and choose “Convert and open”.</li>
      </ol>
      <p>The copy keeps every record and original file in the saved formats, so the version that saved this folder can open the copy. Keep it until you no longer need that version.</p>
    {:else if earlier && backupOpensIn(earlier, review.collections)}
      <p>Download a backup for version {earlier.id} first. It keeps Watchlists in their saved format, and {earlier.id} can import it into an empty workspace. A backup made after the conversion cannot restore Watchlists in {earlier.id}.</p>
      <p><strong>In the file:</strong> {inFile.length ? inFile.map(({ label, records }) => `${label} (${records.toLocaleString()})`).join(', ') : 'no saved records'}, and your theme and active Brand choice.</p>
      {#if files?.count || localOnly.length}
        <p><strong>Not in the file:</strong></p>
        <ul>
          {#if files?.count}<li>{count(files.count, 'original file')} attached to Cases ({files.bytes.toLocaleString()} bytes). The conversion does not change them. After opening, prepare a workspace backup and download its file groups. Keep them with this file.</li>{/if}
          {#each localOnly as item (item.id)}
            <li>{item.label} ({item.records.toLocaleString()}). {item.id === 'evidence_cases' ? 'Download each report and its private original image in Cases. The conversion does not change them.'
              : item.id === 'case_drafts' ? `No backup holds these. If you may return to ${earlier.id}, save them into their Cases there first.` : 'This stays in this workspace only.'}</li>
          {/each}
        </ul>
      {/if}
      <div class="actions">
        <button class="btn" type="button" aria-expanded={formOpen} aria-controls={formOpen ? 'workspace-upgrade-encryption' : undefined} disabled={busy}
          onclick={() => { formOpen = !formOpen; passphrase = ''; repeated = ''; error = ''; }}>Download encrypted backup</button>
        {#if !review.encrypted}<button class="btn" type="button" disabled={busy} onclick={() => backUp(false)}>Download unencrypted backup</button>{/if}
      </div>
      {#if formOpen}
        <form id="workspace-upgrade-encryption" onsubmit={event => { event.preventDefault(); void backUp(true); }}>
          <p>Choose a passphrase for the file{review.encrypted ? '. It can differ from the workspace passphrase' : ''}. It is not stored, and it cannot be recovered.</p>
          <label>Backup passphrase
            <input type="password" autocomplete="new-password" minlength={MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS} maxlength={MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES} bind:value={passphrase} disabled={busy} required>
            <small>Use at least {MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS} characters.</small>
          </label>
          <label>Confirm backup passphrase
            <input type="password" autocomplete="new-password" minlength={MIN_WORKSPACE_ARCHIVE_PASSPHRASE_CHARACTERS} maxlength={MAX_WORKSPACE_ARCHIVE_PASSPHRASE_BYTES} bind:value={repeated} disabled={busy} required>
          </label>
          <button class="btn" type="submit" disabled={busy || !passphrase || !repeated}>Encrypt and download</button>
        </form>
      {/if}
      <p role="status">{busy ? 'Preparing…' : preparedName ? `Prepared ${preparedName}. Check that the file was saved before you convert.` : 'No backup has been prepared here yet.'}</p>
    {:else}
      <p>{earlier ? `Version ${earlier.id}` : 'An earlier version'} could not open a backup made here, so none is offered. Leave this workspace unchanged, open it with the version that saved it, and download a workspace backup there.</p>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    <div class="actions">
      <button class="primary" type="button" disabled={busy} onclick={convert}>Convert and open</button>
      <button class="btn" type="button" disabled={busy} onclick={leave}>Leave unchanged</button>
    </div>
  {/if}
</section>

<style>
  .workspace-upgrade{min-width:0;overflow-wrap:anywhere;text-align:left}
  h1{font:700 var(--text-lg) var(--mono);margin:0 0 14px}h2{font-size:var(--text-md,1rem);margin:22px 0 8px}
  p,li{max-width:75ch;font-size:var(--text-sm);line-height:1.6;color:var(--muted)}strong{color:var(--text)}
  ul,ol{margin:0;padding-inline-start:20px}li+li{margin-top:6px}code{white-space:normal;font-size:var(--text-xs)}
  .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}.actions button,form button{min-height:44px;max-width:100%;white-space:normal}
  form,label{display:grid;gap:10px;min-width:0}form{margin-top:16px;max-width:480px}label{font-size:var(--text-sm)}input{width:100%;min-width:0}small{color:var(--muted)}
  .notice{padding:10px 12px;border-left:2px solid var(--amber)}.error{color:var(--danger)}
</style>
