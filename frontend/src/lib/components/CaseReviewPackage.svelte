<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { canonicalArtifactJsonV2 } from '../../../../packages/evidence/artifact-integrity.mts';
  import { CASE_SCHEMA_VERSION } from '../../../../packages/contracts/case-portability.mts';
  import { INVESTIGATION_MANIFEST_VERSION } from '../../../../packages/investigation/investigation-manifest.mts';
  import { ENCRYPTED_INVESTIGATION_PACKAGE_VERSION } from '../../../../packages/contracts/investigation-package-limits.mts';
  import { prepareCaseReviewHandoff, assertCaseReviewHandoffCurrent } from '#lib/case-review-package.ts';
  import EvidenceFileExport from './EvidenceFileExport.svelte';
  import CaseClaimReproduction from './CaseClaimReproduction.svelte';
  import CaseQualityReview from './CaseQualityReview.svelte';
  import type { CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';

  let { record, disabled = false, onbusy = () => {} }: { record: CaseRecord; disabled?: boolean; onbusy?: (busy: boolean) => void } = $props();
  let excludedIds = $state<string[]>([]), activeCase = '', busy = $state(false), checking = $state(false), message = $state(''), error = $state('');
  let ready = $state.raw<Awaited<ReturnType<typeof prepareCaseReviewHandoff>> | null>(null);
  let handoffSha256 = $state<string>();
  let heading = $state<HTMLHeadingElement>();
  let controller: AbortController | null = null;
  const selection = $derived((record.attachments ?? []).filter(item => !excludedIds.includes(item.id)));
  const ids = $derived(selection.map(item => item.id));
  const stale = $derived(Boolean(ready && (ready.expectedCase !== canonicalArtifactJsonV2(record)
    || JSON.stringify(ready.selection.selected.map(item => item.id).sort()) !== JSON.stringify([...ids].sort()))));
  const included = $derived(ready && !stale ? new Set(ready.selection.references.filter(item => handoffBody(item)).map(item => item.id)) : undefined);
  $effect(() => {
    if (record.id === activeCase) return;
    activeCase = record.id; controller?.abort(); ready = null; handoffSha256 = undefined; error = ''; message = '';
    excludedIds = [];
  });
  onDestroy(() => { controller?.abort(); ready = null; onbusy(false); });
  async function check() {
    if (disabled || busy || checking) return;
    const current = new AbortController(); controller = current;
    checking = true; onbusy(true); ready = null; handoffSha256 = undefined; error = ''; message = '';
    try {
      const checked = await prepareCaseReviewHandoff(record, [...ids], current.signal);
      await assertCaseReviewHandoffCurrent(checked.expectedCase, checked.record.id);
      current.signal.throwIfAborted(); ready = checked;
      await tick(); if (!current.signal.aborted) heading?.focus();
    } catch (cause) { if (!current.signal.aborted) error = cause instanceof Error ? cause.message : 'The handoff contents could not be checked.'; }
    finally { if (controller === current) { controller = null; checking = false; onbusy(false); } }
  }
  /** The handoff body for one reference, by the same byte identity the package uses; never by filename. */
  function handoffBody(attachment: CaseAttachment) {
    if (!ready) return null;
    const index = ready.selection.files.findIndex(item => item.digestSha256 === attachment.digestSha256 && item.byteLength === attachment.byteLength);
    return index < 0 ? null : ready.files[index + 1]?.file ?? null;
  }
  async function readHandoffOriginal(attachment: CaseAttachment) {
    const file = handoffBody(attachment);
    return file ? new Uint8Array(await file.arrayBuffer()) : null;
  }
  async function validate() {
    if (!ready || stale) throw new Error('Check the current case and file selection again before downloading.');
    await assertCaseReviewHandoffCurrent(ready.expectedCase, ready.record.id);
  }
</script>

<section class="review-package" aria-labelledby={`review-package-${record.id}`}>
  <h4 id={`review-package-${record.id}`}>Prepare an encrypted handoff</h4>
  <CaseQualityReview {record} context="sharing" {included} />
  <p>Include the full case and the originals the reviewer needs. Notes, incident links, filenames and saved response records are private, unredacted content. Unfinished forms, authentication state and other cases are not included.</p>
  {#if record.attachments?.length}<fieldset disabled={disabled || busy || checking}><legend>Original files to include</legend>
    {#each record.attachments as attachment (attachment.id)}<label><input type="checkbox" checked={ids.includes(attachment.id)} onchange={event => { excludedIds = event.currentTarget.checked ? excludedIds.filter(id => id !== attachment.id) : [...excludedIds, attachment.id]; }}> <span>{attachment.fileName} · {attachment.byteLength.toLocaleString('en-AU')} bytes</span></label>{/each}
  </fieldset>{/if}
  <p>{selection.length} of {record.attachments?.length ?? 0} file references selected. Identical bytes are packaged once; each source declaration stays in the case.</p>
  <button class="btn" type="button" disabled={disabled || busy || checking} onclick={() => void check()}>{checking ? 'Checking case and originals…' : 'Check handoff contents'}</button>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if ready}
    <div class="checked">
      <h5 bind:this={heading} tabindex="-1">Handoff contents checked</h5>
      <p>{ready.selection.omitted.length ? 'Partial file selection' : 'All referenced originals included'} · One full retained case record · {ready.selection.files.length} distinct file bodies · {ready.files.reduce((sum, item) => sum + item.file.size, 0).toLocaleString('en-AU')} bytes</p>
      {#if ready.selection.omitted.length}<p>{ready.selection.omitted.length} reference{ready.selection.omitted.length === 1 ? ' has' : 's have'} no selected bytes. The case keeps those references; the recipient’s completeness check will identify them.</p><ul>{#each ready.selection.omitted as item}<li>{item.fileName}</li>{/each}</ul>{/if}
      {#if stale}<p role="alert">The case or selection changed. Check the contents again before downloading.</p>
      {:else}
        <dl class="handoff-checks" aria-label="Handoff checks">
          <div><dt>Original bytes</dt><dd>{ready.selection.files.length} selected file {ready.selection.files.length === 1 ? 'body is' : 'bodies are'} available. {ready.selection.omitted.length} retained {ready.selection.omitted.length === 1 ? 'reference has' : 'references have'} no selected bytes.</dd></div>
          <div><dt>Digest match</dt><dd>{ready.selection.files.length ? 'Selected originals match their retained SHA-256 digests and byte counts.' : 'No original bytes selected; no original digests checked.'}</dd></div>
          <div><dt>Format compatibility</dt><dd>Case JSON v{CASE_SCHEMA_VERSION} is accepted by this build. The download will use investigation manifest v{INVESTIGATION_MANIFEST_VERSION} in encrypted envelope v{ENCRYPTED_INVESTIGATION_PACKAGE_VERSION}. The recipient’s version has not been checked.</dd></div>
          <div><dt>Source declarations</dt><dd>Preserved as supplied in the case; a digest match does not authenticate their source, observation time or earlier custody.</dd></div>
          <div><dt>Recipient access</dt><dd>Not checked. Downloading does not establish delivery, passphrase access or complete recovery.</dd></div>
        </dl>
      {/if}
      <EvidenceFileExport workflow="Case second-opinion handoff" requireEncryption disabled={disabled || checking || stale}
        getFiles={async signal => { signal.throwIfAborted(); await validate(); return ready!.files; }} validateSelection={validate}
        onbusy={value => { if (value) handoffSha256 = undefined; busy = value; onbusy(value); }} onmessage={value => message = value}
        onhandoff={digest => handoffSha256 = digest} />
      {#if !stale}<CaseClaimReproduction record={ready.record} readOriginal={readHandoffOriginal} absentLabel={attachment => handoffBody(attachment) ? null : 'not in this handoff'}
        {handoffSha256} {validate} disabled={disabled || busy || checking} />{/if}
      <details class="recipient-steps"><summary>Recipient verification steps</summary><ol>
        <li>Use a version that supports the formats above. Unlock and verify the package in Dashboard’s saved-work tools; check the case and original-file matches, not only whether the file opens.</li>
        <li>If you received a claim links file, open it under Check the investigation in the temporary review. Confirm each pairing before checking the linked observations.</li>
        <li>Open the temporary case review to inspect the contents without saving. If editing is needed, download its case JSON and needed originals, import into a separate workspace, then check that the originals are available there.</li>
        <li>Confirm receipt and access separately. Return a current case export or another encrypted handoff. Send the passphrase through a separate channel.</li>
      </ol></details>
    </div>
  {/if}
  <p role="status" aria-label="Case handoff status">{message}</p>
</section>

<style>
  .review-package,.checked{display:grid;gap:12px;min-width:0}.review-package{border-block:1px solid var(--border);padding-block:16px}h4,h5,p{margin:0;overflow-wrap:anywhere}h4,h5{font:650 var(--text-sm)/1.4 var(--font-sans)}p,li,legend{font:400 var(--text-xs)/1.6 var(--font-sans)}p{max-width:80ch;color:var(--muted)}fieldset{margin:0;padding:8px 0;border:0;min-width:0}label{display:flex;align-items:center;gap:8px;min-height:44px;font-size:var(--text-xs);overflow-wrap:anywhere}label input{flex:none}label span{min-width:0}button{justify-self:start;max-width:100%;white-space:normal}ul{margin:0;padding-left:22px}[role=alert]{color:var(--danger)}[role=status]:empty{display:none}
  .handoff-checks{display:grid;gap:12px;margin:0;font-size:var(--text-xs);line-height:1.6}.handoff-checks>div{display:grid;grid-template-columns:minmax(8rem,1fr) minmax(0,3fr);gap:8px}.handoff-checks dt{font-weight:650}.handoff-checks dd{margin:0;overflow-wrap:anywhere;color:var(--muted)}.recipient-steps summary{min-height:44px;align-content:center;cursor:pointer;font-size:var(--text-xs)}.recipient-steps ol{margin:8px 0 0;padding-left:22px}.recipient-steps li+li{margin-top:8px}@media(max-width:480px){.handoff-checks>div{grid-template-columns:minmax(0,1fr);gap:2px}}
</style>
