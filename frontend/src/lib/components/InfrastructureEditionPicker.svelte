<script lang="ts">
  import { getContext } from 'svelte';
  import { HOSTED_INFRASTRUCTURE_EDITION_PATH, MAX_RETAINED_SOURCE_EDITION_BYTES, SOURCE_EDITION_DIGEST_HEADER } from '../../../../packages/contracts/retained-source-edition.mts';
  import { SOURCE_EDITION_DIGEST } from '../../../../packages/evidence/retained-source-edition.mts';
  import { CAPABILITY_CONTEXT, type CapabilityGetter } from '#lib/capabilities.ts';
  import { readResponseBytesCapped } from '#lib/bounded-json-response.ts';
  import type { CommonInfrastructureSnapshot } from '#lib/analysis/common-infrastructure.ts';

  let { edition, onchange }: {
    edition: CommonInfrastructureSnapshot | undefined;
    onchange: (edition: CommonInfrastructureSnapshot | undefined) => void;
  } = $props();
  let file = $state<File | null>(null);
  let digest = $state('');
  let busy = $state(false);
  let error = $state('');
  let request: AbortController | undefined;
  const getCapability = getContext<CapabilityGetter | undefined>(CAPABILITY_CONTEXT);
  const hosted = $derived(getCapability?.()?.runtime === 'netlify');

  $effect(() => () => { request?.abort(); });

  async function applyEdition(load: (signal: AbortSignal) => Promise<{ text: string; digest: string }>, failure: string) {
    if (busy) return;
    const operation = new AbortController();
    request = operation;
    busy = true;
    error = '';
    try {
      const { text, digest } = await load(operation.signal);
      const { readCurrentInfrastructureEdition } = await import('../../../../packages/relationships/infrastructure-edition.mts');
      const next = await readCurrentInfrastructureEdition(text, digest);
      if (!operation.signal.aborted) onchange(next);
    } catch {
      if (!operation.signal.aborted) error = failure;
    } finally {
      if (!operation.signal.aborted) busy = false;
      if (request === operation) request = undefined;
    }
  }

  async function apply(event: SubmitEvent) {
    event.preventDefault();
    if (!file || busy) return;
    const selected = file;
    const expected = digest.trim();
    if (selected.size < 1 || selected.size > MAX_RETAINED_SOURCE_EDITION_BYTES || !SOURCE_EDITION_DIGEST.test(expected)) {
      error = 'Choose a bounded edition file and enter its full SHA-256 digest.';
      return;
    }
    await applyEdition(async () => {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await selected.arrayBuffer());
      return { text, digest: expected };
    }, 'That file did not verify as a current infrastructure edition. The active edition has not changed.');
  }

  async function applyHosted() {
    await applyEdition(async (parent) => {
      const signal = AbortSignal.any([parent, AbortSignal.timeout(5_000)]);
      const response = await fetch(HOSTED_INFRASTRUCTURE_EDITION_PATH, {
        signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      const digest = response.headers.get(SOURCE_EDITION_DIGEST_HEADER);
      if (response.status !== 200 || !digest || !SOURCE_EDITION_DIGEST.test(digest)) {
        void response.body?.cancel().catch(() => {});
        throw new Error('No verified hosted edition.');
      }
      const bytes = await readResponseBytesCapped(response, MAX_RETAINED_SOURCE_EDITION_BYTES, signal);
      signal.throwIfAborted();
      if (!bytes) throw new Error('No hosted edition body.');
      return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), digest };
    }, 'A current hosted edition could not be loaded. The active edition has not changed.');
  }
</script>

<details>
  <summary>Use a reviewed infrastructure edition</summary>
  <p>Applies to this campaign review only. For a local file, use the digest from the source maintainer. Nothing is uploaded or saved.</p>
  <form onsubmit={apply}>
    <label>Edition file
      <input type="file" accept=".json,application/json" disabled={busy}
        onchange={(event) => { file = event.currentTarget.files?.[0] ?? null; }} />
    </label>
    <label>Expected SHA-256 digest
      <input type="text" bind:value={digest} maxlength="71" spellcheck="false" autocomplete="off" disabled={busy} />
    </label>
    <div class="edition-actions">
      <button class="btn" type="submit" disabled={!file || !digest.trim() || busy}>Apply edition</button>
      {#if hosted}<button class="btn" type="button" aria-disabled={busy} onclick={applyHosted}>Load hosted edition</button>{/if}
      {#if edition}
        <button class="btn" type="button" disabled={busy} onclick={() => { error = ''; onchange(undefined); }}>Use bundled ranges</button>
      {/if}
    </div>
  </form>
  <p role="status">{busy ? 'Verifying edition…' : error || (edition ? `Using the reviewed edition dated ${edition.generatedAt.slice(0, 10)}.` : 'Using the bundled ranges.')}</p>
</details>

<style>
  details { margin-block: var(--space-3, .75rem); }
  summary { cursor: pointer; }
  form, label { display: grid; gap: .4rem; }
  form { max-width: 35rem; margin-block: .75rem; gap: .75rem; }
  input { max-width: 100%; min-width: 0; }
  .edition-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
</style>
