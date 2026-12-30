<script lang="ts">
  import { onDestroy, tick, type Snippet } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
  import { MAX_CASE_CLAIM_LINKS_BYTES } from '../../../../packages/contracts/case-claim-links.mts';
  import { CASE_CLAIM_REPRODUCTION_LABELS, MAX_CASE_CLAIM_GROUP, type CaseClaimReproduction } from '../../../../packages/cases/case-claim-reproduction.mts';
  import { readCaseClaimLinks, resolveCaseClaimLinks, serializeCaseClaimLinks, type CaseClaimLink } from '../../../../packages/cases/case-claim-links.mts';
  import { reproduceLinkedCaseClaims } from '../../../../lib/case-linked-claims.mts';

  let { record, pins, pinIds, attachmentId, clearSelection, readOriginal, absentLabel, handoffSha256, validate, disabled, comparison }: {
    record: CaseRecord;
    pins: CaseRecord['evidencePins'];
    pinIds: readonly string[];
    attachmentId: string;
    clearSelection: () => void;
    readOriginal: (attachment: CaseAttachment) => Promise<Uint8Array | null>;
    absentLabel: (attachment: CaseAttachment) => string | null;
    handoffSha256: string | undefined;
    /** Only a sender can revalidate the checked Case and download links. */
    validate: (() => Promise<void>) | undefined;
    disabled: boolean;
    comparison: Snippet<[CaseClaimReproduction]>;
  } = $props();
  let links = $state.raw<readonly CaseClaimLink[]>([]);
  let results = $state.raw<readonly CaseClaimReproduction[] | null>(null);
  let busy = $state(false), error = $state(''), message = $state('');
  let summary: HTMLElement, heading: HTMLElement;
  let download = $state<HTMLButtonElement>();
  let running: AbortController | null = null;
  const rows = $derived(links.length ? resolveCaseClaimLinks(record, links) : []);
  const linked = $derived(new Set(rows.map(row => row.pin.id)));
  const numbers = $derived(new Map(pins.map((pin, index) => [pin.id, index + 1])));
  const unlinked = $derived(record.evidencePins.filter(pin => !linked.has(pin.id)));
  const supported = $derived(pins.length - links.length);
  const counts = $derived(results ? {
    reproduced: results.filter(item => item.state === 'reproduced').length,
    inconsistent: results.filter(item => item.state === 'inconsistent').length,
    limited: results.filter(item => item.state === 'cannot_reproduce').length,
  } : null);
  onDestroy(() => running?.abort());
  $effect(() => { void handoffSha256; message = ''; error = ''; });

  function replace(next: readonly CaseClaimLink[], notice: string) {
    links = next;
    results = null;
    error = '';
    message = notice;
  }

  function add() {
    if (busy || disabled || !attachmentId || !pinIds.length) return;
    const original = (record.attachments ?? []).findIndex(item => item.id === attachmentId) + 1;
    const next = pinIds.map(id => ({ pin: record.evidencePins.findIndex(item => item.id === id) + 1, original }));
    if (!original || next.some(item => !item.pin)) {
      error = 'A selected item is no longer in this Case. Check the selection again.';
      message = '';
      return;
    }
    if (pinIds.some(id => linked.has(id))) {
      error = 'A ticked observation already has a link. Remove that link first or untick the observation. Nothing was added.';
      message = '';
      return;
    }
    replace([...links, ...next], 'Selection added. Choose another group above or check all the links below.');
    clearSelection();
    summary.focus();
  }

  function remove(pin?: number) {
    replace(pin ? links.filter(item => item.pin !== pin) : [], 'Links updated for this review only.');
    summary.focus();
  }

  async function run(action: 'open' | 'download' | 'check', file?: File) {
    if (busy || disabled) return;
    const controller = new AbortController();
    running = controller;
    const { signal } = controller;
    const digest = handoffSha256;
    busy = true; error = ''; message = '';
    try {
      if (action === 'open') {
        if (!digest || !file || links.length) return;
        if (!file.size || file.size > MAX_CASE_CLAIM_LINKS_BYTES) throw new RangeError('Choose a claim links file of 1 byte to 8 KiB.');
        const next = await readCaseClaimLinks(new Uint8Array(await file.arrayBuffer()), record, digest);
        signal.throwIfAborted();
        if (digest !== handoffSha256) return;
        replace(next, 'Selections match this encrypted file. Review the pairings before checking. The checksum does not authenticate the sender.');
        clearSelection();
      } else if (action === 'download') {
        if (!digest || !validate || !links.length) return;
        const text = await serializeCaseClaimLinks(record, links, digest);
        signal.throwIfAborted();
        await validate();
        signal.throwIfAborted();
        if (disabled || digest !== handoffSha256) throw new Error('The handoff changed. Download links for the current encrypted file.');
        downloadLocalFile(new Blob([text], { type: 'application/json' }), 'case-claim-links.json');
        message = 'Claim links prepared for download. Keep them with the matching encrypted file.';
      } else {
        results = null;
        const checked = await reproduceLinkedCaseClaims(record, links, readOriginal, item => !absentLabel(item), signal);
        signal.throwIfAborted();
        results = checked;
      }
    } catch (cause) {
      if (!signal.aborted) error = action === 'download' ? 'Could not confirm the current handoff. Recheck the Case before downloading links.'
        : action === 'open' && (cause instanceof TypeError || cause instanceof RangeError) ? cause.message
        : 'Could not read the selection. Nothing was saved.';
    } finally {
      if (running === controller) {
        running = null; busy = false;
        await tick();
        if (!signal.aborted && (document.activeElement === document.body || document.activeElement === summary || summary.parentElement?.contains(document.activeElement))) {
          if (error) summary.focus();
          else if (action === 'download') download?.focus();
          else heading.focus();
        }
      }
    }
  }

  function openFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) void run('open', file);
  }
</script>

<details class="claim-links">
  <summary bind:this={summary}>Check the investigation · {links.length} of {pins.length} supported observations linked</summary>
  <div class="links-body">
    <p>Tick up to {MAX_CASE_CLAIM_GROUP} observations and choose one original above. Add each group here. Each observation can have one link. A link is your choice, not recorded provenance.</p>
    <button type="button" class="btn small" disabled={disabled || busy || !attachmentId || !pinIds.length} onclick={add}>Add selected links</button>
    {#if validate}
      <p>Optional separate download: the unencrypted links file contains numbered references and a checksum tying your choices to the last encrypted handoff downloaded here. It can reveal which entries you linked. Share it privately. It contains no filenames, values or results.</p>
      {#if !handoffSha256}<p>Download the encrypted Case handoff above first. Each new download needs a fresh links file.</p>{/if}
      <button type="button" class="btn small" bind:this={download} disabled={disabled || busy || !links.length || !handoffSha256} onclick={() => void run('download')}>Download claim links</button>
    {:else if handoffSha256}
      <p>Have a separate links file? Open it to preview the analyst’s choices. It cannot run a check or change saved work. Clear any current links first.</p>
      <label>Open claim links<input type="file" accept=".json,application/json" disabled={disabled || busy || links.length > 0} onchange={event => openFile(event.currentTarget)} /></label>
    {:else}
      <p>Separate links files require the exact encrypted handoff. You can still check your own selections here.</p>
    {/if}
    <p role="status">{busy ? 'Processing the selection locally…' : message}</p>
    {#if error}<p role="alert">{error}</p>{/if}
    <p bind:this={heading} tabindex="-1"><strong>{links.length} linked · {supported} supported but not linked · {record.evidencePins.length - pins.length} unsupported</strong></p>
    {#if unlinked.length}
      <details><summary>Not included in the check · {unlinked.length}</summary>
        <ul>{#each unlinked as pin (pin.id)}
          <li>{pin.label} · {numbers.has(pin.id) ? `Observation ${numbers.get(pin.id)} has no selected original` : 'No supported check for this type'}</li>
        {/each}</ul>
      </details>
    {/if}
    {#if links.length}
      <p>Only the list below is checked, in groups of up to {MAX_CASE_CLAIM_GROUP}. Changing the list clears the results. The list stays in page memory. Nothing is saved to the Case.</p>
      <div class="actions">
        <button type="button" class="btn" disabled={disabled || busy} onclick={() => void run('check')}>Check all linked claims</button>
        <button type="button" class="btn small" disabled={disabled || busy} onclick={() => remove()}>Clear links</button>
      </div>
      {#if counts}<p role="status"><strong>{counts.reproduced} reproduced · {counts.inconsistent} inconsistent · {counts.limited} cannot reproduce.</strong> No overall verdict. Missing files do not contradict a claim. A match does not establish accuracy or currentness.</p>{/if}
      <ol>
        {#each rows as { link, pin, original }, index (pin.id)}
          {const number = $derived(numbers.get(pin.id))}
          {const absent = $derived(absentLabel(original))}
          {const result = $derived(results?.[index])}
          <li>
            <strong>Observation {number} · {pin.label}{link.pin !== number ? ` · Case pin ${link.pin}` : ''}</strong>
            <span>{pin.observationHostname ?? 'No recorded hostname'} · {formatEvidenceDate(pin.observedAt)}</span>
            <span>Original {link.original} · {original.fileName} · SHA-256 {original.digestSha256.slice(7, 19)}…{absent ? ` · ${absent}` : ''}</span>
            {#if result}
              <strong>{CASE_CLAIM_REPRODUCTION_LABELS[result.state]}</strong><p>{result.detail}</p>
              <details><summary>Compare linked values for observation {number}</summary>{@render comparison(result)}</details>
            {/if}
            <button type="button" class="btn small" disabled={disabled || busy} onclick={() => remove(link.pin)}>Remove link for observation {number}</button>
          </li>
        {/each}
      </ol>
    {/if}
  </div>
</details>

<style>
  .claim-links,.links-body,li,label,input { min-width:0; max-width:100%; overflow-wrap:anywhere }
  .links-body,li,label { display:grid; gap:8px }
  .claim-links { font:400 var(--text-xs)/1.6 var(--font-sans) }
  .actions { display:flex; flex-wrap:wrap; gap:8px }
  p,ol,ul { margin:0 } p { max-width:80ch; color:var(--muted) }
  summary,input,button { min-height:44px } summary { align-content:center; cursor:pointer; font-weight:650 }
  button { justify-self:start; max-width:100%; white-space:normal }
  ol,ul { padding:0 } li { padding:10px 0; border-top:1px solid var(--border) }
  [role=alert] { color:var(--danger) } [role=status]:empty { display:none }
  [tabindex]:focus { outline:2px solid var(--focus); outline-offset:2px }
</style>
