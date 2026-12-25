<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import type { CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
  import type { buildCaseResponseReviewInputs } from '../../../../packages/cases/case-response-packet.mts';
  import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
  import { compareCaseDeliveryOriginals } from '../../../../packages/cases/case-delivery-comparison.mts';
  import { canonicalArtifactJsonV2 } from '../../../../packages/evidence/artifact-integrity.mts';
  import { prepareCaseAttachmentExport, readRetainedCaseFile } from '#lib/case-attachments.ts';
  import { MAX_PACKET_SHARING_FILES, MAX_PACKET_SHARING_FILE_BYTES, readPacketFileSharingMetadata } from '../../../../packages/cases/case-packet-sharing.mts';
  import { inspectRetainedCaseOriginals, caseOriginalFileState, compareCaseOriginalChecks, assertCaseReviewHandoffCurrent } from '#lib/case-review-package.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { onDisclosureClose } from '#lib/disclosure-close.ts';
  import { evidenceTime } from '#lib/analysis/evidence-time.ts';
  import EvidenceFileExport from './EvidenceFileExport.svelte';
  import CasePacketOriginalMatches from './CasePacketOriginalMatches.svelte';
  import Pagination from './Pagination.svelte';

  let { record, material, identity, packetHandoff }: {
    record: CaseRecord; material: ReturnType<typeof buildCaseResponseReviewInputs>; identity: string;
    packetHandoff?: Readonly<{
      packet: CaseResponsePacket | null;
      disabled: boolean;
      prepare: () => Promise<void>;
      validate: (packet: CaseResponsePacket) => Promise<void>;
      onexported: (packet: CaseResponsePacket) => void;
    }>;
  } = $props();
  let root = $state<HTMLDetailsElement>(), expanded = $state(false), busy = $state(false), exporting = $state(false);
  let error = $state(''), selectedIds = $state<string[]>([]), page = $state(1), exportEpoch = $state(0);
  let inspection = $state.raw<Awaited<ReturnType<typeof inspectRetainedCaseOriginals>> | null>(null);
  let checkContext = $state.raw<{ completedAt: string; previousAt: string | null; comparison: ReturnType<typeof compareCaseOriginalChecks> } | null>(null);
  type MetadataResult = Awaited<ReturnType<typeof readPacketFileSharingMetadata>>;
  let sharing = $state.raw<ReadonlyMap<string, MetadataResult | null>>(new Map());
  let sharingBusy = $state(false);
  let controller: AbortController | null = null, generation = 0, disposed = false;
  const references = $derived(record.attachments ?? []);
  const selected = $derived(references.filter(item => selectedIds.includes(item.id)));
  const packagePacket = $derived(packetHandoff?.packet ?? null);
  const verifiedSelection = $derived(selected.length > 0 && selected.every(file => caseOriginalFileState(inspection, file) === 'verified'));
  const packageFileMatches = $derived(packagePacket && verifiedSelection
    ? compareCaseDeliveryOriginals(packagePacket.artefactReferences, selected.map(({ id, digestSha256, byteLength }) => ({
      id, contentDigestSha256: digestSha256, byteLength,
    }))) : null);
  const selectedNames = $derived(new Map(selected.map(file => [file.id, file.fileName])));
  const currentPage = $derived(Math.min(page, Math.max(1, Math.ceil(references.length / 10))));
  const rows = $derived(references.slice((currentPage - 1) * 10, currentPage * 10));
  const unmatched = $derived(material.artefactReferences.filter(reference => !references.some(file =>
    reference.byteLength !== null && file.byteLength === reference.byteLength && file.digestSha256 === `sha256:${reference.digestSha256}`)));

  function cancelPreparation() {
    generation++; exportEpoch = generation; controller?.abort(); controller = null;
    busy = false; exporting = false; sharingBusy = false; sharing = new Map(); error = ''; exportOperation = null;
  }
  function reset() {
    cancelPreparation();
    inspection = null; checkContext = null; selectedIds = []; page = 1;
  }
  function selectReference(id: string, checked: boolean) {
    if (exporting) return;
    cancelPreparation();
    selectedIds = checked ? [...selectedIds, id] : selectedIds.filter(value => value !== id);
  }
  $effect(() => { identity; untrack(reset); });
  beforeNavigate(reset);
  onDestroy(() => { disposed = true; reset(); });
  onMount(() => {
    let scope = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (scope.workspaceId !== next.workspaceId || scope.generation !== next.generation) reset();
      scope = next;
    });
  });
  const capture = () => ({ generation, identity, scope: captureConsoleReferenceScope() });
  type Operation = ReturnType<typeof capture>;
  function current(operation: Operation) {
    const scope = captureConsoleReferenceScope();
    return !disposed && operation.generation === generation && operation.identity === identity
      && operation.scope.workspaceId !== null && operation.scope.workspaceId === scope.workspaceId
      && operation.scope.generation === scope.generation && expanded && root?.isConnected && root.open
      && !root.closest('[hidden], [inert], details:not([open])');
  }
  function requireCurrent(operation: Operation) {
    if (!current(operation)) throw new DOMException('File preparation cancelled.', 'AbortError');
  }
  async function inspect(all = false) {
    if (busy || exporting || !expanded) return;
    if (!all && !selectedIds.length) return;
    cancelPreparation();
    const ids = all ? undefined : [...selectedIds];
    const operation = capture(), abort = new AbortController();
    if (!current(operation)) return;
    controller = abort; busy = true;
    try {
      const result = await inspectRetainedCaseOriginals(record, abort.signal, ids);
      if (current(operation) && !abort.signal.aborted) {
        checkContext = { completedAt: new Date().toISOString(), previousAt: checkContext?.completedAt ?? null,
          comparison: compareCaseOriginalChecks(inspection, result) };
        inspection = result;
      }
    } catch {
      if (current(operation) && !abort.signal.aborted) error = 'The current Case files could not be checked. Review the Case and try again; nothing was changed.';
    } finally { if (current(operation)) { busy = false; controller = null; } }
  }
  const sharingCandidates = $derived(selected.filter(file => file.mediaType === 'application/json' && file.byteLength <= MAX_PACKET_SHARING_FILE_BYTES));
  async function inspectSharing() {
    if (busy || exporting || sharingBusy || !verifiedSelection || !sharingCandidates.length || sharingCandidates.length > MAX_PACKET_SHARING_FILES) return;
    cancelPreparation();
    const operation = capture();
    if (!current(operation)) return;
    const candidates = [...sharingCandidates], results = new Map<string, MetadataResult | null>();
    sharingBusy = true;
    try {
      for (const attachment of candidates) {
        try {
          const file = await readRetainedCaseFile(attachment);
          if (!current(operation)) return;
          results.set(attachment.id, await readPacketFileSharingMetadata(file));
        } catch { results.set(attachment.id, null); }
        if (!current(operation)) return;
      }
      sharing = results;
    } finally { if (current(operation)) sharingBusy = false; }
  }
  let exportOperation: { operation: Operation; expectedCase: string; caseId: string; packet: CaseResponsePacket | null } | null = null;
  async function exportFiles(signal: AbortSignal) {
    const operation = capture(); requireCurrent(operation);
    if (!verifiedSelection) throw new Error('Check every selected reference before preparing its files.');
    const packet = packagePacket;
    if (packetHandoff && !packet) throw new Error('Prepare and review the exact response packet before packaging.');
    exportOperation = { operation, expectedCase: canonicalArtifactJsonV2(record), caseId: record.id, packet };
    const files = await prepareCaseAttachmentExport(selected, signal);
    requireCurrent(operation);
    return packet ? [{ file: new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' }), mediaType: 'application/json' as const,
      source: { identity: 'Prepared response packet', observedAt: null } }, ...files] : files;
  }
  async function validateSelection() {
    const captured = exportOperation;
    if (!captured) throw new DOMException('File preparation cancelled.', 'AbortError');
    requireCurrent(captured.operation);
    if (captured.packet && packetHandoff) await packetHandoff.validate(captured.packet);
    requireCurrent(captured.operation);
    await assertCaseReviewHandoffCurrent(captured.expectedCase, captured.caseId);
    requireCurrent(captured.operation);
    if (captured.packet !== packagePacket) throw new Error('The packet copy changed. Prepare and review it again before packaging.');
  }
  function announceExport() {
    const captured = exportOperation;
    if (captured?.packet && current(captured.operation)) packetHandoff?.onexported(captured.packet);
  }
  function exportBusyHandler(epoch: number) {
    // Capture a plain generation value: a disposed keyed block's derived value
    // must not be read by the exporter's asynchronous completion callback.
    return (value: boolean) => {
      if (epoch !== generation || disposed) return;
      exporting = value;
      if (!value) exportOperation = null;
    };
  }
</script>

<svelte:window onpagehide={reset} />
<details class="packet-files" bind:this={root} bind:open={expanded} {@attach onDisclosureClose(reset)}>
  <summary>{packetHandoff ? 'Package response packet with selected originals' : `Prepare original files separately · ${references.length} retained references`}</summary>
  {#if expanded}
    <div class="file-review" role="region" aria-label="Recipient file preparation">
      {#if packetHandoff}
        <p>Prepare the exact packet and select the originals to share with it. Packet redactions do not change originals. No full Case export is included, and nothing is sent or recorded.</p>
        <button class="btn" type="button" aria-disabled={packetHandoff.disabled || exporting}
          onclick={() => { if (!packetHandoff.disabled && !exporting) void packetHandoff.prepare(); }}>{packagePacket ? 'Refresh exact packet copy' : 'Prepare exact packet copy'}</button>
      {:else}
        <p>Select supporting files, check their bytes, then prepare a separate package. The response packet contains references, not these file contents.</p>
      {/if}
      <div class="check-actions">
        <button class="btn" type="button" disabled={busy || exporting || sharingBusy || !selected.length} onclick={() => void inspect()}>Check selected originals</button>
        <button class="btn" type="button" disabled={busy || exporting || sharingBusy || !references.length} onclick={() => void inspect(true)}>Check all Case originals</button>
      </div>
      <p role="status" aria-label="Recipient original-file check" aria-busy={busy}>{#if busy}Checking retained files… {/if}{#if inspection}Last completed check: {inspection.checkedReferences.length} reference{inspection.checkedReferences.length === 1 ? '' : 's'} · {inspection.verified} verified · {inspection.missing} missing · {inspection.unverified} unverified distinct files. Checked against retained size and SHA-256; other references are not checked.{:else}{references.length ? 'File availability has not been checked.' : 'No file references are retained in this Case.'}{/if}</p>
      {#if checkContext}
        <p class="check-context">File check completed <time datetime={checkContext.completedAt}>{evidenceTime(checkContext.completedAt)?.readable}</time>.</p>
        {#if checkContext.previousAt}
          <p class="check-comparison">Compared with the check completed <time datetime={checkContext.previousAt}>{evidenceTime(checkContext.previousAt)?.readable}</time>: identical references rechecked: {checkContext.comparison.compared}; changed results: {checkContext.comparison.changed.length}; newly checked: {checkContext.comparison.newlyChecked}; earlier references not rechecked: {checkContext.comparison.notRechecked}.</p>
        {/if}
      {/if}
      {#if unmatched.length}<p>{unmatched.length} packet capture reference{unmatched.length === 1 ? '' : 's'} without an exact retained-file match. A match requires both digest and byte length; a filename or unknown length is not enough.</p>{/if}
      {#if references.length}
        <p>{selected.length} selected · {references.length - selected.length} not selected. Selection is not verification. Every selected reference must pass before export.</p>
        <ul class="file-list">{#each rows as file (file.id)}
          {const state = $derived(caseOriginalFileState(inspection, file))}
          {const change = $derived(checkContext?.comparison.changed.find(item => item.referenceId === file.id))}
          {const packetMatches = $derived(material.artefactReferences.filter(reference => reference.byteLength === file.byteLength && `sha256:${reference.digestSha256}` === file.digestSha256))}
          {const metadata = $derived(sharing.get(file.id))}
          <li>
            <label><input type="checkbox" disabled={exporting} checked={selectedIds.includes(file.id)} onchange={event => selectReference(file.id, event.currentTarget.checked)}><span><strong>{file.fileName}</strong><small>{state === 'not_checked' ? 'Not checked' : state === 'verified' ? 'Verified bytes' : state === 'missing' ? 'Missing bytes' : 'Unverified bytes'} · {file.derivation ? 'Derived image' : 'Retained file'} · {file.byteLength.toLocaleString('en-AU')} bytes</small></span></label>
            <p>{packetMatches.length ? `${packetMatches.length} exact packet capture reference${packetMatches.length === 1 ? '' : 's'}` : 'Not referenced as a capture in this packet'}</p>
            <p>Sharing metadata: {metadata === undefined ? 'not checked' : metadata === null ? 'could not review this original as bounded JSON' : metadata.markings.length ? metadata.markings.join(', ') : 'no recognised marking in checked fields'}{metadata?.riskyKeyCount ? ` · ${metadata.riskyKeyCount} possibly sensitive field ${metadata.riskyKeyCount === 1 ? 'name' : 'names'}` : ''}.</p>
            {#if change}<p>Check result changed: {change.before.replaceAll('_', ' ')} → {change.after.replaceAll('_', ' ')}. This compares availability and integrity checks, not the evidence content.</p>{/if}
            <details><summary>Source and file identity</summary><dl><dt>Source declaration</dt><dd>{file.source ?? 'Unknown'}</dd><dt>Observed</dt><dd>{evidenceTime(file.observedAt)?.readable ?? 'Unknown'}</dd><dt>Reference</dt><dd><code>{file.id}</code></dd><dt>SHA-256</dt><dd><code>{file.digestSha256}</code></dd>{#if file.derivation}<dt>Original image digest</dt><dd><code>{file.derivation.source.digestSha256}</code></dd>{/if}</dl></details>
          </li>
        {/each}</ul>
        <Pagination {currentPage} pageCount={Math.ceil(references.length / 10)} setPage={value => page = value} ariaLabel="Recipient file pages" />
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
      {#if verifiedSelection}
        <button class="btn" type="button" disabled={busy || exporting || sharingBusy || !sharingCandidates.length || sharingCandidates.length > MAX_PACKET_SHARING_FILES} onclick={() => void inspectSharing()}>Check selected JSON sharing metadata</button>
        <p>Check up to {MAX_PACKET_SHARING_FILES} selected, verified JSON originals, each up to 1 MiB. Byte verification alone does not check sharing metadata. Review every file for this recipient; packaging does not redact originals or authorise delivery.</p>
        <p role="status" aria-label="Original-file sharing metadata">{sharingBusy ? 'Checking selected JSON metadata…' : sharing.size ? `${[...sharing.values()].filter(result => result !== null).length} of ${selected.length} selected files had their structured metadata checked.` : ''}</p>
        {#if packagePacket}
          <section class="package-preview" aria-label="Recipient package contents">
            <h5>Recipient package contents</h5>
            <p>{packagePacket.authorisation.status === 'authorised' ? 'Authorised packet' : 'Draft packet'} · {packagePacket.profile.audience} · prepared {evidenceTime(packagePacket.generatedAt)?.readable}</p>
            {#if packagePacket.recipientRoute}<p>Selected recipient: {packagePacket.recipientRoute.contact}</p>{/if}
            <p>Packet SHA-256: <code>{packagePacket.integrity.digestSha256}</code></p>
            <ul aria-label="Selected original files">{#each selected as file (file.id)}<li>{file.fileName} · {file.byteLength.toLocaleString('en-AU')} bytes</li>{/each}</ul>
            {#if packageFileMatches}<CasePacketOriginalMatches comparison={packageFileMatches} {selectedNames} />{/if}
          </section>
        {/if}
        {#if !packetHandoff || packagePacket}
          {#key exportEpoch}
            <EvidenceFileExport getFiles={exportFiles} {validateSelection} workflow={packetHandoff ? 'Response packet and selected originals' : 'Selected response evidence files'}
              deliveryPacketDigest={packagePacket?.integrity.digestSha256 ?? null} disabled={busy || sharingBusy || (packetHandoff?.disabled ?? false)} onbusy={exportBusyHandler(exportEpoch)} onprepared={announceExport} />
          {/key}
        {/if}
      {:else if selected.length}<p>Check the selected originals, or remove references that remain missing or unverified, before preparing a package.</p>{/if}
      <details><summary>How this check works</summary><p>Times show when files were checked, not when evidence was observed, and availability is not monitored. Each comparison uses the full reference, including its source and observation time. Changing the selection cancels an unfinished check; changing packet inputs or leaving this review clears it. Export checks the bytes again, and nothing here changes the files or the packet.</p></details>
    </div>
  {/if}
</details>

<style>
  .check-actions{display:flex;flex-wrap:wrap;gap:8px}
  .file-review > button{justify-self:start;max-width:100%;white-space:normal}
  .package-preview{display:grid;gap:6px;min-width:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);overflow-wrap:anywhere}
  .package-preview h5,.package-preview ul{margin:0}.package-preview ul{padding-inline-start:1.4rem;font-size:var(--text-sm)}
  .packet-files{min-width:0}.file-review{display:grid;gap:12px;padding-block:12px}.file-review p,.file-review small{margin:0;color:var(--muted);font:400 var(--text-sm)/1.55 var(--font-sans);overflow-wrap:anywhere}.file-list{list-style:none;padding:0;margin:0;display:grid;gap:12px}.file-list>li{border:1px solid var(--border);border-radius:8px;padding:12px;min-width:0;display:grid;gap:8px}.file-list label{display:flex;align-items:start;gap:10px;min-width:0}.file-list label>span{min-width:0;display:grid;gap:4px;overflow-wrap:anywhere}.file-list input{flex-shrink:0;margin-top:4px}.file-list details{min-width:0}.file-list dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:8px;margin-block:10px}.file-list dd{margin:0;overflow-wrap:anywhere}.file-list code{overflow-wrap:anywhere;white-space:normal}@media(max-width:500px){.file-list dl{grid-template-columns:minmax(0,1fr)}.file-list dt{font-weight:600}}
</style>
