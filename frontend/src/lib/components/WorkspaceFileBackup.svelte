<script lang="ts">
  import { readWorkspaceArchive, type WorkspaceArchiveDocument } from '../../../../packages/workspace/workspace-archive.mts';
  import { workspaceAttachmentGroups, workspaceBackupCoverage } from '../../../../packages/workspace/workspace-recovery.mts';
  import type { CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
  import { readRetainedCaseFiles } from '#lib/case-attachments.ts';
  import EvidenceFileExport from './EvidenceFileExport.svelte';
  import WorkspaceBackupCoverage from './WorkspaceBackupCoverage.svelte';

  let { archive }: { archive: WorkspaceArchiveDocument } = $props();
  let groups = $state.raw<readonly (readonly CaseAttachment[])[]>([]), selected = $state(0), busy = $state(false), error = $state('');
  let prepared = $state<number[]>([]);
  let groupSelect = $state<HTMLSelectElement>();
  let coverage = $state.raw<ReturnType<typeof workspaceBackupCoverage> | null>(null);
  const count = $derived(groups.reduce((sum, group) => sum + group.length, 0));
  const nextGroup = $derived(groups.findIndex((_, index) => !prepared.includes(index)));
  $effect(() => {
    const current = archive;
    let disposed = false;
    groups = []; selected = 0; prepared = []; error = ''; coverage = null;
    void readWorkspaceArchive(current).then(review => {
      if (!disposed) { coverage = workspaceBackupCoverage(review); groups = workspaceAttachmentGroups(review); }
    }).catch(() => { if (!disposed) error = 'The required file list could not be prepared. This backup has not been checked for complete file coverage.'; });
    return () => { disposed = true; };
  });
  async function getFiles(signal: AbortSignal) {
    const group = groups[selected];
    if (!group?.length) throw new Error('Choose a file group from this backup.');
    const files = await readRetainedCaseFiles(group);
    signal.throwIfAborted();
    // Sources belong to each Case reference in the paired JSON, not one
    // arbitrarily chosen reference to these deduplicated content bytes.
    return files.map(({ file }) => ({ file, mediaType: 'application/octet-stream' as const, source: { identity: null, observedAt: null } }));
  }
  function selectNextGroup() {
    if (busy || nextGroup < 0) return;
    selected = nextGroup;
    groupSelect?.focus();
  }
</script>

{#if coverage}<WorkspaceBackupCoverage {coverage} />{/if}
{#if groups.length}
  <details class="file-backup">
    <summary>Back up {count} referenced file{count === 1 ? '' : 's'} separately</summary>
    <p>The JSON backup retains references and provenance, not file bodies. Keep every file group with that backup. Rehearse from the downloaded JSON and packages to confirm coverage.</p>
    <p role="status">{prepared.length} of {groups.length} groups prepared here. Verify downloaded files using the recovery checklist; preparation does not confirm a download.</p>
    <label>Backup file group <select bind:this={groupSelect} bind:value={selected} disabled={busy}>{#each groups as group, index}<option value={index}>Group {index + 1} of {groups.length} · {group.length} files · {group.reduce((sum, file) => sum + file.byteLength, 0).toLocaleString()} bytes · {prepared.includes(index) ? 'prepared' : 'not prepared'}</option>{/each}</select></label>
    {#if nextGroup >= 0 && nextGroup !== selected}
      <button type="button" class="btn small" disabled={busy} onclick={selectNextGroup}>Select next unprepared group</button>
    {/if}
    {#key groups[selected]}
      <EvidenceFileExport {getFiles} workflow={`Workspace file backup group ${selected + 1} of ${groups.length}`} onbusy={value => { busy = value; }}
        onprepared={() => { if (!prepared.includes(selected)) prepared = [...prepared, selected]; }} />
    {/key}
    <p>Package encryption is a separate choice from JSON backup encryption. Enable it for each protected file group and keep its passphrase separately; no completed download is assumed.</p>
  </details>
{/if}
{#if error}<p role="alert">{error}</p>{/if}

<style>
  .file-backup{margin-top:14px;min-width:0}summary{cursor:pointer;font-weight:700}p{font-size:var(--text-xs);line-height:1.55;color:var(--muted);overflow-wrap:anywhere}label{display:grid;gap:6px;margin-block:12px;min-width:0}select{max-width:100%;min-width:0}[role=alert]{color:var(--danger)}
</style>
