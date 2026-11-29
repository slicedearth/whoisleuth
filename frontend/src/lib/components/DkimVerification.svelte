<script lang="ts">
  import { onDestroy } from 'svelte';
  import LocalFileInput from './LocalFileInput.svelte';
  import { DKIM_VERIFICATION_STATES, MAX_DKIM_KEY_BYTES, MAX_DKIM_SIGNATURES,
    type DkimVerification } from '../../../../packages/contracts/dkim-verification.mts';
  import { runDkimReviewWorker } from '#lib/message-intake-worker.ts';

  let { message, disabled = false }: { message: File; disabled?: boolean } = $props();
  let key = $state.raw<File | null>(null), review = $state.raw<DkimVerification | null>(null);
  let open = $state(false), busy = $state(false), error = $state(''), signatureIndex = $state<number | undefined>(undefined);
  let operation: AbortController | null = null;
  const checkLabel = { match: 'Matches', mismatch: 'Does not match', not_checked: 'Not checked' };
  function cancel() { operation?.abort(); operation = null; busy = false; }
  function changed() { cancel(); review = null; error = ''; }
  onDestroy(cancel);
  async function verify() {
    if (disabled || busy || !key) return;
    changed();
    if (signatureIndex !== undefined && (!Number.isInteger(signatureIndex) || signatureIndex < 1 || signatureIndex > MAX_DKIM_SIGNATURES)) {
      error = 'Choose a signature number within the supported range.'; return;
    }
    const controller = new AbortController();
    operation = controller; busy = true;
    try {
      const next = await runDkimReviewWorker({ kind: 'dkim', message, key, ...(signatureIndex === undefined ? {} : { signatureIndex }) }, controller.signal);
      if (operation === controller) review = next;
    } catch (cause) {
      if (operation === controller) error = cause instanceof Error ? cause.message : 'Verification unavailable.';
    } finally { if (operation === controller) cancel(); }
  }
</script>

<details class="dkim-review" ontoggle={event => {
  open = event.currentTarget.open;
  if (!open) { changed(); key = null; signatureIndex = undefined; }
}}>
  <summary>Verify an original DKIM signature</summary>
  {#if open}
    <p>Use the selected original EML and a public key from an independent source. This does not look up a key, check expiry, confirm the sender or approve the request.</p>
    <p>Supply a JSON file with <code>signingDomain</code>, <code>selector</code> and <code>publicKeySpkiBase64</code>. Only whole-body RSA-SHA256 signatures are supported.</p>
    <LocalFileInput bind:file={key} label="Selected DKIM public key" onselect={changed} accept=".json,application/json" maximumBytes={MAX_DKIM_KEY_BYTES} {disabled} />
    <label>Signature number (only needed for multiple signatures)
      <input type="number" min="1" max={MAX_DKIM_SIGNATURES} step="1" bind:value={signatureIndex} oninput={changed} {disabled} />
    </label>
    <div class="actions">
      <button type="button" class="btn" onclick={() => void verify()} disabled={disabled || !key || busy}>Verify selected signature</button>
      {#if busy}<button type="button" class="btn" onclick={cancel}>Cancel verification</button><span role="status">Verifying locally…</span>{/if}
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if review}
      <p role="status"><strong>{DKIM_VERIFICATION_STATES[review.state]}</strong>{#if review.reason} · {review.reason}{/if}</p>
      {#if review.signatureCount}<p>{review.signatureIndex === null ? 'Signatures found: ' + review.signatureCount : 'Signature ' + review.signatureIndex + ' of ' + review.signatureCount}{#if review.scope} · {review.scope.signingDomain} · selector {review.scope.selector}{/if}</p>{/if}
      <dl>
        <div><dt>Header signature</dt><dd>{checkLabel[review.headers]}</dd></div>
        <div><dt>Canonicalized body</dt><dd>{checkLabel[review.body]}</dd></div>
      </dl>
      {#if review.signedHeaders.length}
        <details><summary>Covered original header fields</summary>
          <ul>{#each review.signedHeaders as header (header.position)}<li>{header.name} · header {header.position}</li>{/each}</ul>
        </details>
      {/if}
    {/if}
  {/if}
</details>

<style>
  .dkim-review{min-width:0;overflow-wrap:anywhere}
  label{display:grid;gap:4px;margin-block:10px}
  input{max-width:7rem}
  .actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  dl{display:flex;flex-wrap:wrap;gap:16px}
  dt{color:var(--muted)}
  dd{margin:0;font-weight:600}
  @media print{.dkim-review{display:none}}
</style>
