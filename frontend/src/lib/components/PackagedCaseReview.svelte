<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { readPackagedCaseReview } from '#lib/case-review-package.ts';
  import { buildCaseReport } from '../../../../packages/cases/case-report.mts';
  import { supportsArtifactPreview } from '#lib/artifact-preview.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import CaseReportReading from './CaseReportReading.svelte';
  import CaseAssessmentComparison from './CaseAssessmentComparison.svelte';
  import ArtifactPreview from './ArtifactPreview.svelte';
  import CaseClaimReproduction from './CaseClaimReproduction.svelte';
  import type { CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
  let { review, onclose }: { review: Awaited<ReturnType<typeof readPackagedCaseReview>>; onclose: () => void } = $props();
  const id = $props.id();
  let dialog: HTMLDialogElement;
  let heading: HTMLHeadingElement;
  let originalsHeading = $state<HTMLHeadingElement>();
  let search = $state<HTMLInputElement>();
  // At most one open preview, identified by its reference and package entry.
  let activeFile = $state<Readonly<{ attachmentId: string; entryId: string }> | null>(null);
  const report = $derived(buildCaseReport(review.record, { includeNotes: true, applicationVersion: __WHOISLEUTH_VERSION__, generatedAt: review.record.updatedAt }).json);
  // The first verified package file for each reference, found once per review rather than once per claim original.
  type PackagedFile = NonNullable<ReturnType<typeof review.files.get>>;
  const firstPackaged = $derived.by(() => {
    const files = new Map<string, PackagedFile | null>();
    for (const item of review.attachments) {
      if (files.has(item.attachment.id)) continue;
      let found: PackagedFile | null = null;
      for (const entryId of item.entries) { const file = review.files.get(entryId); if (file !== undefined) { found = file; break; } }
      files.set(item.attachment.id, found);
    }
    return files;
  });
  const packaged = (attachment: CaseAttachment) => firstPackaged.get(attachment.id) ?? null;

  // Display-only view of the references: every reference stays in the review, and filtering never changes the Case.
  const MAX_SEARCH_LENGTH = 256;
  let show = $state<'all' | 'present' | 'absent'>('all'), query = $state('');
  const withBytes = $derived(review.attachments.filter(item => item.entries.length).length);
  const withoutBytes = $derived(review.attachments.length - withBytes);
  const needle = $derived(query.trim().slice(0, MAX_SEARCH_LENGTH).toLowerCase());
  // A full SHA-256 in the displayed form is matched exactly; anything else searches file names.
  const exactDigest = $derived(/^sha256:[0-9a-f]{64}$/u.test(needle) ? needle : null);
  const filtering = $derived(show !== 'all' || needle !== '');
  const shown = $derived(review.attachments.filter(item => (show === 'all' || (show === 'present') === (item.entries.length > 0))
    && (!needle || (exactDigest ? item.attachment.digestSha256.toLowerCase() === exactDigest : item.attachment.fileName.toLowerCase().includes(needle)))));
  // A reference's position in the Case, so actions on equal bytes or equal file names stay distinguishable to assistive technology.
  const referenceNumber = $derived(new Map(review.attachments.map((item, index) => [item.attachment.id, index + 1])));
  $effect(() => {
    const open = activeFile;
    if (open && !shown.some(item => item.attachment.id === open.attachmentId)) untrack(() => { activeFile = null; });
  });
  async function goToOriginals() { originalsHeading?.scrollIntoView({ block: 'start' }); originalsHeading?.focus({ preventScroll: true }); }
  async function showAll() { show = 'all'; query = ''; await tick(); search?.focus(); }
  async function readOriginal(attachment: CaseAttachment) {
    const file = packaged(attachment);
    return file ? new Uint8Array(await file.arrayBuffer()) : null;
  }
  onMount(() => { dialog.showModal(); heading.focus({ preventScroll: true }); return () => dialog.close(); });
</script>

<dialog bind:this={dialog} aria-labelledby={id} onclose={onclose}>
  <header><h2 {id} bind:this={heading} tabindex="-1">Temporary Case review</h2><button type="button" class="btn" onclick={() => dialog.close()}>Return to package</button></header>
  <p>Read-only packaged evidence. No saved workspace is read or changed. Close the package to clear its decrypted contents from this page.</p>
  {#if review.attachments.length}<p><button type="button" class="btn small" onclick={() => void goToOriginals()}>Go to original files · {review.attachments.length} {review.attachments.length === 1 ? 'reference' : 'references'}{withoutBytes ? `, ${withoutBytes} without matching bytes` : ''}</button></p>{/if}
  <CaseReportReading {report} timeLabel="Retained case update" />
  <CaseAssessmentComparison record={review.record} />
  <section aria-label="Packaged original files"><h3 bind:this={originalsHeading} tabindex="-1">Original files · {review.attachments.length}</h3>
    {#if !review.attachments.length}<p>This Case references no original files.</p>
    {:else}
      <div class="inventory-controls">
        <div class="field"><label for={`${id}-show`}>Show</label>
          <select id={`${id}-show`} bind:value={show}>
            <option value="all">All references</option>
            <option value="present">With matching bytes</option>
            <option value="absent">Without matching bytes</option>
          </select></div>
        <div class="field"><label for={`${id}-find`}>Find by file name or full SHA-256</label>
          <input id={`${id}-find`} type="search" bind:this={search} bind:value={query} maxlength={MAX_SEARCH_LENGTH} autocomplete="off" spellcheck="false"></div>
        {#if filtering}<button type="button" class="btn small" onclick={() => void showAll()}>Show all references</button>{/if}
      </div>
      <p role="status" aria-live="polite">{#if !filtering}{review.attachments.length} {review.attachments.length === 1 ? 'reference' : 'references'}: {withBytes} with matching bytes in this copy, {withoutBytes} without.{:else if shown.length}Showing {shown.length} of {review.attachments.length} references.{:else}No reference matches this view. Clearing it shows all {review.attachments.length}.{/if}</p>
    {/if}
    <ul>{#each shown as item (item.attachment.id)}{const reference = $derived(`reference ${referenceNumber.get(item.attachment.id)}, ${item.attachment.fileName}`)}<li><h4>{item.attachment.fileName}</h4><p>{item.attachment.source} · {item.attachment.byteLength.toLocaleString()} bytes</p><p>SHA-256: <code>{item.attachment.digestSha256}</code></p>
      {#if !item.entries.length}<p>Matching bytes are not in this package. No other workspace was searched.</p>{/if}
      {#each item.entries as entryId}
        {const file = $derived(review.files.get(entryId))}
        {const selected = $derived(activeFile?.attachmentId === item.attachment.id && activeFile.entryId === entryId)}
        {#if file}<div class="file-actions"><button class="btn" type="button" onclick={() => downloadLocalFile(file, `${entryId}.bin`)}>Download original {entryId}<span class="sr-only"> for {reference}</span></button>
          {#if supportsArtifactPreview(item.attachment.mediaType)}<button class="btn" type="button" aria-expanded={selected} onclick={() => activeFile = selected ? null : { attachmentId: item.attachment.id, entryId }}>View original {entryId}<span class="sr-only"> for {reference}</span></button>{/if}</div>
          {#if selected}<ArtifactPreview {file} mediaType={item.attachment.mediaType} label={item.attachment.fileName} />{/if}
        {/if}
      {/each}
    </li>{/each}</ul>
  </section>
  <CaseClaimReproduction record={review.record} {readOriginal} absentLabel={attachment => packaged(attachment) ? null : 'not in this package'}
    handoffSha256={review.handoffSha256} />
  <details><summary>Exact Case document</summary><pre>{review.document}</pre></details>
</dialog>

<style>
  dialog{width:min(1080px,calc(100% - 24px));max-height:calc(100dvh - 24px);padding:24px;border:1px solid var(--border-strong);border-radius:var(--radius-md);background:var(--panel);color:var(--text);overflow:auto;overflow-wrap:anywhere}dialog::backdrop{background:rgb(0 0 0 / .6)}header,.file-actions,.inventory-controls{display:flex;align-items:start;gap:12px;flex-wrap:wrap}.inventory-controls{align-items:end}.field{display:grid;gap:4px;min-width:0;max-width:100%}.field select,.field input{min-height:44px;min-width:0;max-width:100%}h3:focus-visible{outline:2px solid var(--focus);outline-offset:2px}header{justify-content:space-between}h2,h3,h4{font-family:var(--font-sans);margin-block:0 8px}p,li{line-height:1.6}li{margin-block:20px}code{overflow-wrap:anywhere}summary{min-height:44px}pre{max-height:28rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--text-xs)/1.5 var(--mono)}
  @media(max-width:600px){dialog{padding:16px}.file-actions button,.inventory-controls .field,.inventory-controls button{width:100%}.field select,.field input{width:100%}}
</style>
