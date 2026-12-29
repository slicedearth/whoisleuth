<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { CASE_RESPONSE_PACKET_SCHEMA, WORKSPACE_ARCHIVE_SCHEMA, ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA } from '../../../../packages/contracts/case-portability.mts';
  import { MAX_INVESTIGATION_MANIFEST_ARTIFACTS, MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES, MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES, investigationFileMediaType, investigationImageParentIncluded } from '../../../../packages/investigation/investigation-manifest.mts';
  import { runInvestigationPackageWorker } from '#lib/investigation-package-worker.ts';
  import type { BrowserInvestigationPackageReview, SelectedInvestigationFile } from '#lib/investigation-package-worker-model.ts';
  import { recoverDialogFocus } from '#lib/dialog-focus.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import ArtifactPreview from './ArtifactPreview.svelte';
  import { supportsArtifactPreview } from '#lib/artifact-preview.ts';
  import { selectedInvestigationFolderFiles } from '#lib/investigation-folder.ts';
  import EvidenceFileExport from './EvidenceFileExport.svelte';
  import EvidencePackageInput from './EvidencePackageInput.svelte';
  import { readPackagedCaseReview } from '#lib/case-review-package.ts';
  import BagItEvidenceReview from './BagItEvidenceReview.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import { LOOKUP_EVIDENCE_SCHEMA } from '#lib/analysis/evidence-export.ts';
  import type { LookupEvidenceReplay } from '#lib/analysis/lookup-evidence-replay.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';

  let { onworkspace }: { onworkspace?: (file: Blob) => Promise<void> } = $props();
  type Selection = SelectedInvestigationFile & { name: string; key: number };
  const PAGE_SIZE = 8;
  let nextKey = 0;
  let selected = $state<Selection[]>([]);
  let selectedPage = $state(0);
  let review = $state.raw<BrowserInvestigationPackageReview | null>(null);
  let caseReview = $state.raw<Awaited<ReturnType<typeof readPackagedCaseReview>> | null>(null);
  let temporaryCase = $state(false);
  let temporaryTrigger: HTMLButtonElement | null = null;
  let lookupReview = $state.raw<LookupEvidenceReplay | null>(null);
  let lookupPending = $state(false);
  let lookupGeneration = 0;
  let lookupTrigger: HTMLButtonElement | null = null;
  $effect(() => { caseReview; temporaryCase = false; });
  $effect(() => { review; lookupGeneration++; lookupReview = null; lookupPending = false; });

  async function closeTemporaryCase() { temporaryCase = false; await tick(); recoverDialogFocus(temporaryTrigger); }
  async function closeTemporaryLookup() { lookupReview = null; await tick(); recoverDialogFocus(lookupTrigger); }
  async function openLookup(id: string, trigger: HTMLButtonElement) {
    const current = review;
    if (!current || lookupPending) return;
    const generation = ++lookupGeneration;
    lookupTrigger = trigger; lookupPending = true; error = '';
    try {
      const { readPackagedLookupReview } = await import('#lib/packaged-lookup-review.ts');
      const result = await readPackagedLookupReview(current, id);
      if (generation === lookupGeneration && review === current) lookupReview = result;
    } catch (cause) {
      if (generation === lookupGeneration) error = cause instanceof Error ? cause.message : 'This Lookup cannot be replayed. Its verified bytes remain downloadable.';
    } finally { if (generation === lookupGeneration) lookupPending = false; }
  }
  let reviewPage = $state(0);
  type EntryReview = 'file' | 'packet';
  let activeArtifact = $state<{ id: string; kind: EntryReview } | null>(null);
  let artifactTrigger: HTMLButtonElement | null = null;
  const loadPacketReview = () => import('./SavedResponsePacketReview.svelte');
  let workflow = $state('Evidence handoff');
  let busy = $state(false);
  let reviewFormat = $state<'evidence' | 'bagit'>('evidence');
  let message = $state('');
  let error = $state('');
  let packageHeading = $state<HTMLHeadingElement>();
  let reviewHeading = $state<HTMLHeadingElement>();
  let sourceInput = $state<HTMLInputElement>();
  let packageInput = $state<HTMLInputElement>();
  let packageSelector = $state<EvidencePackageInput>();
  let folderInput = $state<HTMLInputElement>();
  let reviewKind = $state<'ZIP' | 'folder'>('ZIP');
  let selectedList = $state<HTMLUListElement>();
  let operation = $state<'inspect' | 'inspectFolder' | null>(null);
  let controller = $state.raw<AbortController | null>(null);
  const totalBytes = $derived(selected.reduce((sum, item) => sum + item.file.size, 0));
  const selectedRows = $derived(selected.slice(selectedPage * PAGE_SIZE, (selectedPage + 1) * PAGE_SIZE));
  const reviewRows = $derived(review?.entries.slice(reviewPage * PAGE_SIZE, (reviewPage + 1) * PAGE_SIZE) ?? []);
  let reviewGeneration = 0;

  function clearReview() {
    review = null; caseReview = null; reviewPage = 0; activeArtifact = null; artifactTrigger = null; error = ''; message = '';
  }

  function clearReviewScope() {
    reviewGeneration++;
    packageSelector?.reset();
    if (operation) {
      controller?.abort(); controller = null; busy = false; operation = null;
    }
    clearReview();
  }

  export async function reviewFile(file: Blob): Promise<boolean> {
    if (busy) return false;
    const generation = reviewGeneration;
    reviewFormat = 'evidence';
    await tick();
    if (generation !== reviewGeneration || !packageSelector || busy) return false;
    packageHeading?.focus();
    return packageSelector.selectFile(file);
  }

  async function cancel() {
    const cancelled = operation;
    controller?.abort(); controller = null; busy = false;
    if (cancelled === 'inspect') packageSelector?.reset();
    operation = null;
    message = 'Package processing cancelled. No saved records were changed.';
    await tick();
    (cancelled === 'inspectFolder' ? folderInput : packageInput)?.focus();
  }
  function chooseSources(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    error = ''; message = '';
    const candidate = [...selected, ...files.map(file => ({ file, name: file.name, key: nextKey++, mediaType: investigationFileMediaType(file.name), source: { identity: null, observedAt: null } }))];
    if (candidate.length > MAX_INVESTIGATION_MANIFEST_ARTIFACTS) { error = `Select no more than ${MAX_INVESTIGATION_MANIFEST_ARTIFACTS} files.`; return; }
    if (candidate.some(item => !item.file.size || item.file.size > MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES)) { error = `Each file must contain 1 byte to ${MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES / 1024 / 1024} MiB.`; return; }
    if (candidate.reduce((sum, item) => sum + item.file.size, 0) > MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES) { error = `The files exceed ${MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES.toLocaleString('en-AU')} bytes in total.`; return; }
    selected = candidate;
  }
  async function removeFile(key: number) {
    selected = selected.filter(item => item.key !== key);
    selectedPage = Math.min(selectedPage, Math.max(0, Math.ceil(selected.length / PAGE_SIZE) - 1));
    await tick();
    (selectedList?.querySelector('button') ?? sourceInput)?.focus();
  }
  function setSource(key: number, field: 'identity' | 'observedAt', value: string) {
    selected = selected.map(item => item.key === key ? { ...item, source: { ...item.source, [field]: value.trim() || null } } : item);
  }
  async function choosePackage(file: Blob, passphrase?: string): Promise<boolean> {
    if (busy) return false;
    clearReview();
    reviewKind = 'ZIP';
    busy = true;
    operation = 'inspect';
    const current = new AbortController(); controller = current;
    try {
      const result = await runInvestigationPackageWorker('inspect', { file, ...(passphrase === undefined ? {} : { passphrase }) }, { signal: current.signal });
      const checkedCase = await readPackagedCaseReview(result).catch(() => null);
      if (current.signal.aborted) return false;
      review = result;
      caseReview = checkedCase;
      message = `Reviewed all ${result.entries.length} package ${result.entries.length === 1 ? 'entry' : 'entries'}. Nothing has been imported.`;
      await tick();
      if (!current.signal.aborted) reviewHeading?.focus();
      return true;
    } catch (cause) { if (!current.signal.aborted) error = cause instanceof Error ? cause.message : 'Package review failed.'; return false; }
    finally { if (controller === current) { controller = null; busy = false; operation = null; } }
  }
  async function chooseFolder(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (!input.files?.length || busy) { input.value = ''; return; }
    packageSelector?.reset();
    clearReview(); reviewKind = 'folder';
    busy = true; operation = 'inspectFolder';
    const current = new AbortController(); controller = current;
    try {
      const files = selectedInvestigationFolderFiles(input.files); input.value = '';
      const result = await runInvestigationPackageWorker('inspectFolder', { files }, { signal: current.signal });
      const checkedCase = await readPackagedCaseReview(result).catch(() => null);
      if (current.signal.aborted) return;
      review = result;
      caseReview = checkedCase;
      message = `Reviewed all ${result.entries.length} folder entries. Nothing has been imported.`;
      await tick(); if (!current.signal.aborted) reviewHeading?.focus();
    } catch (cause) { if (!current.signal.aborted) error = cause instanceof Error ? cause.message : 'Folder review failed.'; }
    finally { input.value = ''; if (controller === current) { controller = null; busy = false; operation = null; } }
  }
  async function closeReview() {
    review = null;
    caseReview = null;
    activeArtifact = null;
    artifactTrigger = null;
    message = 'Package review closed. No saved records were changed.';
    await tick();
    (reviewKind === 'folder' ? folderInput : packageInput)?.focus();
  }
  async function closeArtifact() {
    const trigger = artifactTrigger;
    activeArtifact = null; artifactTrigger = null;
    await tick();
    if (!activeArtifact && trigger?.isConnected) trigger.focus();
  }
  function toggleArtifact(id: string, kind: EntryReview, trigger: HTMLButtonElement) {
    if (activeArtifact?.id === id && activeArtifact.kind === kind) {
      void closeArtifact();
      return;
    }
    artifactTrigger = trigger; activeArtifact = { id, kind };
  }
  function moveReviewPage(change: number) {
    activeArtifact = null; artifactTrigger = null; reviewPage += change;
  }
  async function openWorkspace(id: string) {
    const file = review?.contents.get(id);
    if (!file || !onworkspace || busy) return;
    busy = true; error = '';
    try { await onworkspace(file); message = 'Workspace review opened below. Nothing is written until you confirm its selected data.'; }
    catch { error = 'The workspace preview could not be opened. No saved records were changed.'; }
    finally { busy = false; }
  }
  function downloadEntry(id: string, json: boolean) {
    const file = review?.contents.get(id);
    if (!file) return;
    // Download-only, neutral names: an untrusted media declaration cannot make
    // a file executable or open a document in the application origin.
    downloadLocalFile(file, `${id}.${json ? 'json' : 'bin'}`);
    message = `Prepared verified bytes for ${id} for download. Confirm that the download completed; no browser data was imported.`;
  }
  onMount(() => {
    let owner = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (owner.workspaceId !== next.workspaceId || owner.generation !== next.generation) clearReviewScope();
      owner = next;
    });
  });
  onDestroy(() => { controller?.abort(); reviewGeneration++; lookupGeneration++; });
</script>

<svelte:window onpagehide={clearReviewScope} />
<section class="package card" aria-labelledby="investigation-package-title">
  <header><p class="eyebrow">Portable evidence</p><h2 id="investigation-package-title" tabindex="-1" bind:this={packageHeading}>Package and review evidence files</h2>
    <p>Keep JSON, screenshots and other selected files together with byte digests and source declarations. Processing stays in this browser; files are not uploaded.</p></header>
  <details class="create-package">
    <summary>Create a package from files</summary>
    <div class="package-form">
      <p>Files are included unchanged, without redaction. Choose encryption below when needed. Review contents before sharing. Original filenames are shown here only; the package uses generated entry names.</p>
      <label>Package purpose<input maxlength="160" bind:value={workflow} disabled={busy}></label>
      <label class="file-label">Choose evidence files<input bind:this={sourceInput} type="file" multiple onchange={chooseSources} disabled={busy}></label>
      <p>{selected.length} of {MAX_INVESTIGATION_MANIFEST_ARTIFACTS} files · {totalBytes.toLocaleString()} bytes. Up to {MAX_INVESTIGATION_MANIFEST_ARTIFACT_BYTES / 1024 / 1024} MiB per file and {MAX_INVESTIGATION_MANIFEST_TOTAL_BYTES.toLocaleString('en-AU')} bytes in total.</p>
      {#if selected.length}
        <ul bind:this={selectedList} class="entries selected-entries">
          {#each selectedRows as item (item.key)}
            <li><div class="entry-head"><strong>{item.name}</strong><span>Selection {item.key + 1} · {item.file.size.toLocaleString()} bytes · {item.mediaType}</span></div>
              <div class="source-fields">
                <label>Declared source<input aria-label={`Declared source for ${item.name}, selection ${item.key + 1}`} maxlength="240" value={item.source.identity ?? ''} onchange={event => setSource(item.key, 'identity', event.currentTarget.value)} disabled={busy} placeholder="Unknown unless supplied"></label>
                <label>Source observation time<input aria-label={`Source observation time for ${item.name}, selection ${item.key + 1}`} maxlength="64" value={item.source.observedAt ?? ''} onchange={event => setSource(item.key, 'observedAt', event.currentTarget.value)} disabled={busy} placeholder="YYYY-MM-DDTHH:mm:ss.sssZ"></label>
              </div>
              <button class="btn" type="button" aria-label={`Remove ${item.name}, selection ${item.key + 1}`} onclick={() => removeFile(item.key)} disabled={busy}>Remove</button>
            </li>
          {/each}
        </ul>
        <nav class="paging" aria-label="Selected evidence files"><button class="btn" type="button" onclick={() => selectedPage--} disabled={busy || selectedPage === 0}>Previous files</button><span>Page {selectedPage + 1} of {Math.ceil(selected.length / PAGE_SIZE)}</span><button class="btn" type="button" onclick={() => selectedPage++} disabled={busy || (selectedPage + 1) * PAGE_SIZE >= selected.length}>Next files</button></nav>
        <p>Leave unknown source times blank. Packaging records the local clock, not a trusted timestamp or earlier custody.</p>
        <EvidenceFileExport {workflow} allowBagIt getFiles={async () => selected.map(item => ({ file: item.file, mediaType: item.mediaType, source: { ...item.source } }))}
          disabled={busy || !workflow.trim()} onbusy={value => { busy = value; if (value) { message = ''; error = ''; } }} onmessage={value => message = value} />
      {/if}
    </div>
  </details>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <p class="status" role="status" aria-live="polite">{message}</p>
  <label class="review-format">Review format<select bind:value={reviewFormat} disabled={busy} onchange={() => { clearReview(); packageSelector?.reset(); }}><option value="evidence">Evidence package</option><option value="bagit">BagIt 1.0</option></select></label>
  {#if reviewFormat === 'bagit'}<BagItEvidenceReview disabled={busy} onbusy={value => busy = value} />
  {:else}
  <EvidencePackageInput bind:this={packageSelector} bind:control={packageInput} label="Review evidence package" disabled={busy} onreview={choosePackage} onselect={clearReview} />
  <label class="file-label review-file">Review evidence folder<input bind:this={folderInput} type="file" webkitdirectory multiple onchange={chooseFolder} disabled={busy}></label>
  {#if busy && controller}<button class="btn cancel-package" type="button" onclick={cancel}>Cancel package processing</button>{/if}
  {#if review}
    <div class="package-review">
      <h3 bind:this={reviewHeading} tabindex="-1">Evidence {reviewKind === 'folder' ? 'folder' : 'package'} review</h3>
      <p>{review.manifest.artifacts.length} file{review.manifest.artifacts.length === 1 ? '' : 's'} · {review.manifest.summary.totalBytes.toLocaleString()} bytes · Private audience · No storage changes</p>
      {#if review.encryption === 'verified'}<p>Encrypted container authenticated. Downloading an individual entry below produces its original, unencrypted bytes.</p>{/if}
      <dl class="review-facts"><div><dt>File identity</dt><dd>{review.identityVerified ? 'Every file matches its manifest' : 'Some files were rejected'}</dd></div><div><dt>Packaging event</dt><dd>{review.manifest.generatedAt} (local clock)</dd></div><div><dt>Trusted signatures and timestamps</dt><dd>Not checked</dd></div><div><dt>Factual accuracy</dt><dd>Not established by file identity</dd></div></dl>
      <p>Matching bytes do not validate a file's format. Open a supported Lookup, response packet or workspace to check it separately, or use <code>verify-artifact --package</code> in the CLI. Inline previews show JSON as text and PNGs as images without running scripts or opening links.</p>
      {#if caseReview}<section aria-label="Case handoff completeness">
        <h4>Case handoff completeness</h4>
        <p>One exact current Case in {caseReview.entryId}. {caseReview.attachments.length - caseReview.missing.length} of {caseReview.attachments.length} original file references have matching bytes. This does not establish who reviewed the Case or whether its conclusions are correct.</p>
        <button class="btn" type="button" onclick={() => downloadEntry(caseReview!.entryId, true)}>Download Case JSON</button>
        <button class="primary" type="button" onclick={event => { temporaryTrigger = event.currentTarget; temporaryCase = true; }}>Open temporary Case review</button>
        <p>Review without importing, or download the Case JSON for an explicit import into a separate workspace. Unfinished forms are not included.</p>
        {#if caseReview.attachments.length}<details><summary>Original file matches</summary><ul>{#each caseReview.attachments as item}<li>{item.attachment.fileName}: {item.entries.length ? item.entries.join(', ') : 'matching bytes absent'}</li>{/each}</ul></details>{/if}
      </section>{/if}
      {#if review.links.length}<ul class="links">{#each review.links as link}<li>Capsule {link.capsuleEntryId}: {link.state === 'linked' ? `exact source identity linked to ${link.sourceEntryId}` : `source identity ${link.state}`}</li>{/each}</ul>{/if}
      {#if review.captureManifests.length}<section aria-label="Capture attachment checks">
        <h4>Capture attachment checks</h4>
        <p>These checks match selected bytes to a manifest declaration; they do not authenticate the capture.</p>
        <ul class="links">{#each review.captureManifests as capture}<li>Manifest {capture.entryId}: {capture.state.replaceAll('_', ' ')}
          {#if capture.artifacts.length}<ul>{#each capture.artifacts as artifact}<li>Capture {artifact.capture} · {artifact.kind === 'screenshot' ? 'Screenshot' : 'DOM digest'}: {artifact.state === 'matched' ? `bytes match ${artifact.matchingIds.join(', ')}` : 'matching bytes not found'}</li>{/each}</ul>{/if}
        </li>{/each}</ul>
      </section>{/if}
      <ul class="entries review-entries">
        {#each reviewRows as item (item.entry.id)}
          {const workspace = $derived(item.entry.schema === WORKSPACE_ARCHIVE_SCHEMA || item.entry.schema === ENCRYPTED_WORKSPACE_ARCHIVE_SCHEMA)}
          {const file = $derived(review.contents.get(item.entry.id))}
          {const canReviewPacket = $derived(review.identityVerified && item.entry.schema === CASE_RESPONSE_PACKET_SCHEMA && !!file)}
          {const packetOpen = $derived(activeArtifact?.id === item.entry.id && activeArtifact.kind === 'packet')}
          {const fileOpen = $derived(activeArtifact?.id === item.entry.id && activeArtifact.kind === 'file')}
          <li class={{ rejected: item.state === 'rejected' }}>
            <div class="entry-head"><h4>{item.entry.id}</h4><strong>{item.state === 'rejected' ? 'Rejected' : 'Bytes verified'}</strong></div>
            <p>{item.entry.byteLength.toLocaleString()} bytes · {item.entry.schema ?? 'Opaque or unversioned file'}{item.entry.version ? ` v${item.entry.version}` : ''}</p>
            {#if 'source' in item.entry}<dl class="source-facts"><div><dt>Declared source</dt><dd>{item.entry.source.identity ?? 'Unknown'}</dd></div><div><dt>Source observation</dt><dd>{item.entry.source.observedAt ?? 'Unknown'}</dd></div></dl>{:else}<p>This historical manifest has no source declaration or custody event.</p>{/if}
            {#if 'imageDerivation' in item.entry && item.entry.imageDerivation}
              {const derivation = $derived(item.entry.imageDerivation)}
              <details class="image-derivation"><summary>Declared image edits: {derivation.operations.map(kind => kind === 'redact' ? 'redaction' : 'outline').join(', ')}</summary>
                <dl class="source-facts"><div><dt>Method</dt><dd>{derivation.method}</dd></div><div><dt>Parent file</dt><dd class="digest">{derivation.source.digestSha256}</dd></div><div><dt>Parent size</dt><dd>{derivation.source.byteLength.toLocaleString()} bytes</dd></div><div><dt>Parent entry</dt><dd>{investigationImageParentIncluded(review.manifest, item.entry) ? 'Declared in this manifest' : 'Not declared in this manifest'}</dd></div></dl>
                <p>The parent may itself be edited and need not be included. This declaration does not prove the edits or complete redaction.</p>
              </details>
            {:else if 'mediaType' in item.entry && item.entry.mediaType.startsWith('image/')}<p>Editing history: not declared.</p>{/if}
            <details><summary>Digests and custody</summary><p class="digest">Raw bytes: {item.entry.contentDigestSha256}</p>{#if item.entry.canonicalDigestSha256}<p class="digest">Canonical JSON: {item.entry.canonicalDigestSha256}</p>{/if}<p>{review.manifest.version >= 3 ? `Packaged as entry ${item.entry.sequence} at ${review.manifest.generatedAt}. No earlier custody is established.` : 'The historical manifest records ordering, not a custody time.'}</p></details>
            {#if item.issue}<p class="error">{item.issue}</p>{/if}
            {#if item.state === 'identity_verified'}
              <div class="entry-actions"><button class="btn" type="button" onclick={() => downloadEntry(item.entry.id, item.interpretation !== 'opaque')} disabled={busy}>Download {item.entry.id}</button>{#if workspace && onworkspace}<button class="primary" type="button" onclick={() => void openWorkspace(item.entry.id)} disabled={busy}>Review workspace {item.entry.id}</button>{/if}
                {#if item.entry.schema === LOOKUP_EVIDENCE_SCHEMA}<button class="primary" type="button" disabled={lookupPending} onclick={event => void openLookup(item.entry.id, event.currentTarget)}>Review Lookup {item.entry.id}</button>{/if}
                {#if canReviewPacket}<button class="btn" type="button" aria-expanded={packetOpen}
                  onclick={event => toggleArtifact(item.entry.id, 'packet', event.currentTarget)}>{packetOpen ? 'Close response packet review' : 'Review response packet'} {item.entry.id}</button>{/if}
              </div>
              {const mediaType = $derived('mediaType' in item.entry ? item.entry.mediaType : 'application/json')}
              {#if supportsArtifactPreview(mediaType) && file}
                <button class="btn" type="button" aria-expanded={fileOpen}
                  onclick={event => toggleArtifact(item.entry.id, 'file', event.currentTarget)}>{fileOpen ? 'Close inline review' : 'View'} {item.entry.id}</button>
                {#if fileOpen}<ArtifactPreview {file} {mediaType} label={item.entry.id} />{/if}
              {/if}
              {#if canReviewPacket && packetOpen && file}
                {#key file}<DeferredSurface load={loadPacketReview}
                  props={{ file, packaged: { entryId: item.entry.id, verifiedEntries: review.entries
                    .filter(candidate => candidate.state === 'identity_verified' && candidate.entry.id !== item.entry.id)
                    .map(candidate => candidate.entry) } }}
                  loadingLabel="Opening saved response packet…" unavailableLabel="The response packet review could not be opened." />{/key}
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
      <nav class="paging" aria-label="Package entries"><button class="btn" type="button" onclick={() => moveReviewPage(-1)} disabled={busy || reviewPage === 0}>Previous entries</button><span>Page {reviewPage + 1} of {Math.ceil(review.entries.length / PAGE_SIZE)}</span><button class="btn" type="button" onclick={() => moveReviewPage(1)} disabled={busy || (reviewPage + 1) * PAGE_SIZE >= review.entries.length}>Next entries</button></nav>
      <button class="btn" type="button" onclick={closeReview} disabled={busy}>Close package review</button>
    </div>
  {/if}
  {/if}
</section>
{#if temporaryCase && caseReview}<DeferredSurface load={() => import('./PackagedCaseReview.svelte')} props={{review:caseReview,onclose:closeTemporaryCase}} loadingLabel="Opening temporary Case review…" unavailableLabel="The temporary review could not be opened. Verified file downloads remain available." />{/if}
{#if lookupPending}<p role="status">Preparing the selected Lookup evidence…</p>{/if}
{#if lookupReview}<DeferredSurface load={() => import('./PackagedLookupReview.svelte')} props={{replay:lookupReview,onclose:closeTemporaryLookup}} loadingLabel="Opening temporary Lookup review…" unavailableLabel="The temporary review could not be opened. Verified file downloads remain available." />{/if}

<style>
  .review-format{margin-block:18px 12px;max-width:28rem}.review-format select{min-width:0;max-width:100%}
  .package{margin-top:28px;padding:21px;min-width:0;overflow-wrap:anywhere}.package h2{margin:3px 0 0;font:700 var(--text-lg) var(--font-heading)}.package p,.package dd,.package dt{font-size:var(--text-xs);line-height:1.55}.package p{color:var(--muted)}.package summary{font-weight:700}.create-package{margin-top:18px}.package-form{padding-top:8px}.package label{display:grid;gap:5px;min-width:0;font-size:var(--text-xs)}.package input{min-width:0;width:100%}.file-label{margin:14px 0}.entries{list-style:none;display:grid;gap:12px;margin:16px 0;padding:0}.entries>li{min-width:0;padding:14px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.entry-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px}.entry-head h4{margin:0}.entry-head span{color:var(--muted);font-size:var(--text-xs)}.source-fields,.review-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.source-fields{margin:12px 0}.review-facts>div,.source-facts>div{min-width:0}.package dt{font-weight:700}.package dd{margin:0;color:var(--muted);overflow-wrap:anywhere}.source-facts{display:grid;gap:8px}.paging,.entry-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}.paging{justify-content:space-between}.paging span{font-size:var(--text-xs)}.package-review{margin-top:20px;border-top:1px solid var(--border);padding-top:14px}.package-review h3{margin-top:0}.package-review h3:focus{outline:2px solid var(--focus);outline-offset:4px}.digest{font-family:var(--mono);overflow-wrap:anywhere}.links{padding-left:20px;font-size:var(--text-xs);line-height:1.55}.rejected{border-color:var(--danger)}.status:empty{display:none}.cancel-package{margin:8px 0}.package .error{color:var(--danger)}
  @media(max-width:700px){.package{padding:16px}.source-fields,.review-facts{grid-template-columns:minmax(0,1fr)}.entry-actions{align-items:stretch;flex-direction:column}.entry-actions button{width:100%}.paging{display:grid;grid-template-columns:minmax(0,1fr)}.paging span{text-align:center}.entries>li{padding:12px}}
</style>
