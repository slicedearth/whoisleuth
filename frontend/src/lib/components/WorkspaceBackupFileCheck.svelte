<script lang="ts">
  import { onDestroy } from 'svelte';
  import { identifySelectedRecoveryFiles, matchesRecoveryOriginal, recoverySelectionLimitIssue, workspaceOriginalRequirements,
    type RecoveryFile, type ReviewedWorkspaceArchive } from '../../../../packages/workspace/workspace-recovery.mts';
  import type { RetainedFileReference } from '../../../../packages/evidence/retained-file.mts';
  import { MAX_SELECTED_FILES } from '../../../../packages/contracts/selected-file-limits.mts';
  import { runInvestigationPackageWorker } from '#lib/investigation-package-worker.ts';
  import EvidencePackageInput from './EvidencePackageInput.svelte';
  import RecoveryFileChecklist from './RecoveryFileChecklist.svelte';

  let { readArchive, disabled }: { readArchive: () => ReviewedWorkspaceArchive; disabled: boolean } = $props();
  let open = $state(false), busy = $state(false), error = $state('');
  let matched = $state.raw<ReadonlySet<string>>(new Set());
  let usable = $state.raw<ReadonlySet<string>>(new Set());
  let latest = $state<{ unrelated: number; package?: { limitIssue: string | null } } | null>(null);
  let request: AbortController | null = null;
  const expected = $derived.by(() => {
    if (!open) return null;
    try { return workspaceOriginalRequirements(readArchive()); }
    catch { return null; }
  });
  const remaining = $derived<RecoveryFile[]>([...(expected?.values() ?? [])]
    .filter(item => !matched.has(item.digestSha256)).map(item => ({ ...item, state: 'missing' })));

  function clear() {
    request?.abort(); request = null; matched = new Set(); usable = new Set(); latest = null; error = ''; busy = false;
  }
  onDestroy(clear);

  async function check(kind: 'originals' | 'package', read: (signal: AbortSignal) => Promise<readonly RetainedFileReference[]>): Promise<boolean> {
    const required = expected;
    if (!required?.size || disabled || busy || !open) return false;
    const current = new AbortController();
    request = current; busy = true; error = ''; latest = null;
    try {
      const selected = await read(current.signal);
      if (current.signal.aborted || !open || expected !== required) return false;
      const next = new Set(matched);
      let extras = 0;
      for (const ref of selected) {
        if (matchesRecoveryOriginal(required, ref)) next.add(ref.digestSha256);
        else extras++;
      }
      matched = next;
      const limitIssue = recoverySelectionLimitIssue(selected, item => item.byteLength);
      if (!extras && !limitIssue) usable = new Set([...usable, ...selected.map(ref => ref.digestSha256)]);
      latest = { unrelated: extras, ...(kind === 'package' ? { package: { limitIssue } } : {}) };
      return true;
    } catch {
      if (!current.signal.aborted) error = 'The selected files could not be checked. Previous matches are unchanged.';
      return false;
    } finally {
      if (request === current) { request = null; busy = false; }
    }
  }

  function chooseOriginals(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const selection = input.files;
    if (!selection?.length) return;
    if (selection.length > MAX_SELECTED_FILES) {
      input.value = ''; latest = null; error = `Choose at most ${MAX_SELECTED_FILES} originals per check.`; return;
    }
    const files = [...selection];
    input.value = '';
    void check('originals', async signal => {
      const hashes: RetainedFileReference[] = [];
      for await (const { reference } of identifySelectedRecoveryFiles(files, signal)) hashes.push(reference);
      return hashes;
    });
  }

  function choosePackage(file: Blob, passphrase?: string) {
    return check('package', async signal => {
      const report = await runInvestigationPackageWorker('inspect', { file, ...(passphrase === undefined ? {} : { passphrase }) }, { signal });
      if (!report.identityVerified) throw new TypeError('Package identity verification failed.');
      return report.entries.map(({ entry }) => ({ digestSha256: entry.contentDigestSha256, byteLength: entry.byteLength }));
    });
  }
</script>

<svelte:window onpagehide={() => { open = false; clear(); }} />
<details class="backup-file-check" bind:open ontoggle={event => { if (!event.currentTarget.open) clear(); }}>
  <summary>Check backup files without restoring</summary>
  {#if open}<section aria-label="Backup file check" aria-busy={busy}>
    {#if expected === null}<p>Required originals could not be determined from this backup.</p>
    {:else if expected.size === 0}<p>The reviewed Case section declares no required originals.</p>
    {:else}
      <p>Check selected originals or evidence packages against this backup. Nothing is restored or saved.</p>
      <label>Choose originals to check <input type="file" multiple disabled={busy || disabled} onchange={chooseOriginals}></label>
      <EvidencePackageInput label="Choose a backup evidence package" disabled={busy || disabled} onreview={choosePackage} onselect={() => { error = ''; latest = null; }} />
      {#if error}<p role="alert">{error}</p>{/if}
      <div role="status">
        {#if busy}<p>Checking selected bytes…</p>{:else}
          <p>{matched.size} of {expected.size} required originals matched · {remaining.length} not matched.
            {#if latest?.unrelated} Latest selection also contained {latest.unrelated} unrelated {latest.unrelated === 1 ? 'file' : 'files'}.{/if}</p>
          <p>{usable.size} of {expected.size} covered by selections usable for recovery. No destination verified.</p>
          {#if latest?.unrelated && !latest.package}<p>Choose the matching originals without the unrelated files to restore them.</p>{/if}
          {#if latest?.package}<p>
            {#if latest.unrelated}This package cannot be used for recovery as selected. Choose only files referenced by this backup.
            {:else if latest.package.limitIssue}This package cannot be used for recovery as selected. {latest.package.limitIssue} Select smaller groups of originals.
            {:else}This package meets the recovery file requirements for the originals it contains.
            {/if}
          </p>{/if}
        {/if}
      </div>
      {#if remaining.length}<details><summary>See which originals still need a match</summary><RecoveryFileChecklist files={remaining} selectionOnly /></details>{/if}
      {#if matched.size}<p>These matches cover the selected files only. Rehearse recovery to verify a restored workspace.</p>{/if}
    {/if}
  </section>{/if}
</details>

<style>
  .backup-file-check { margin-block: 1rem; min-width: 0; }
  summary { font-weight: 700; cursor: pointer; }
  section, label { display: grid; gap: .55rem; min-width: 0; font-size: var(--text-sm); }
  section { margin-block-start: .55rem; overflow-wrap: anywhere; }
  p { margin: 0; }
  [role='status'] p + p { margin-block-start: .3rem; }
  input { min-width: 0; max-width: 100%; }
  [role='alert'] { color: var(--danger); }
</style>
