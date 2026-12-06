<script lang="ts">
  import { onDestroy } from 'svelte';
  import { MAX_MESSAGE_INTAKE_BYTES, MESSAGE_INTAKE_INPUTS } from '../../../../packages/contracts/message-intake.mts';
  import type { IdentityEventReview } from '../../../../packages/contracts/identity-events.mts';
  import { runMessageIntakeWorker } from '#lib/message-intake-worker.ts';
  import IdentityEventEvidence from './IdentityEventEvidence.svelte';
  import LocalFileInput from './LocalFileInput.svelte';

  let { clientId, origin, headingTag, disabled, onclose }: {
    clientId: string; origin: string; headingTag: 'h3' | 'h4'; disabled: boolean; onclose: () => void;
  } = $props();
  let file = $state.raw<File | null>(null), review = $state.raw<IdentityEventReview | null>(null);
  let busy = $state(false), error = $state('');
  let task: AbortController | null = null;
  function clear() {
    task?.abort();
    task = null;
    review = null;
    busy = false;
    error = '';
  }
  function discard() { clear(); file = null; }
  onDestroy(discard);

  async function readSelected(selected: File | null) {
    clear();
    if (!selected) return;
    const current = task = new AbortController();
    busy = true;
    try {
      const { report } = await runMessageIntakeWorker({ kind: 'identity', file: selected, reviewedAt: new Date().toISOString() }, current.signal);
      if (task !== current) return;
      if (report.identityEventReview?.provider !== 'entra') {
        error = 'Choose an Entra sign-in export for comparison with a selected resource tenant.';
        return;
      }
      // A scope embedded in a selected file is not the analyst's scope for this link.
      review = { ...report.identityEventReview, comparison: null };
    } catch {
      if (task === current) error = 'The selected sign-in file could not be read. Check its format and size.';
    } finally {
      if (task === current) { task = null; busy = false; }
    }
  }
</script>

<svelte:window onpagehide={discard} />
<section class="link-identity" aria-label="Selected link and sign-in comparison">
  <p>From the supplied link at <code>{origin}</code>. Confirm the intended resource tenant and time window; the link does not verify them.</p>
  <p>This comparison stays in this panel. It does not open the link, contact a provider or become part of a Case or download.</p>
  <LocalFileInput label="Select a sign-in export" accept={MESSAGE_INTAKE_INPUTS.identity.accept} maximumBytes={MAX_MESSAGE_INTAKE_BYTES}
    bind:file {disabled} onselect={readSelected} />
  {#if busy}<p role="status">Reading selected events locally…</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if review}
    <IdentityEventEvidence {review} linkClientId={clientId} {headingTag} {disabled} onchange={next => { review = next; }} />
  {/if}
  <button class="btn small" type="button" onclick={onclose}>Close comparison and return to link</button>
</section>

<style>
  .link-identity { display: grid; gap: 12px; min-width: 0; padding-top: 8px; }
  p { margin: 0; color: var(--muted); font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere; }
  [role=alert] { color: var(--amber); }
  button { justify-self: start; max-width: 100%; white-space: normal; }
  @media print { .link-identity { display: none; } }
</style>
