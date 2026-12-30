<script lang="ts">
  import { tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { readCaseAttachments, type CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
  import { MAX_CASE_CLAIM_GROUP, CASE_CLAIM_REPRODUCTION_FIELDS, CASE_CLAIM_REPRODUCTION_LABELS, type CaseClaimReproduction, type CaseClaimReproductionState } from '../../../../packages/cases/case-claim-reproduction.mts';
  import { reproduceCaseClaimGroup } from '../../../../lib/case-claim-evidence.mts';
  import CaseClaimLinks from './CaseClaimLinks.svelte';

  let { record, readOriginal, absentLabel, handoffSha256, validate, disabled = false }: {
    record: CaseRecord;
    /** Bytes this copy carries for one reference, or null when the copy does not carry them. */
    readOriginal: (attachment: CaseAttachment) => Promise<Uint8Array | null>;
    /** Shown beside a reference whose bytes this copy does not carry. */
    absentLabel: (attachment: CaseAttachment) => string | null;
    handoffSha256?: string | undefined;
    validate?: () => Promise<void>;
    disabled?: boolean;
  } = $props();
  const id = $props.id();
  const supported = new Set<string | null>(CASE_CLAIM_REPRODUCTION_FIELDS);
  const pins = $derived(record.evidencePins.filter(pin => supported.has(pin.field)));
  const attachments = $derived(readCaseAttachments(record.attachments) ?? []);
  const originalLabel = (attachment: CaseAttachment) =>
    `${attachment.fileName} · ${attachment.byteLength.toLocaleString('en-AU')} bytes · SHA-256 ${attachment.digestSha256.slice(7, 19)}…`;
  // Nothing is preselected: the analyst ticks each observation and chooses the original.
  let pinIds = $state<string[]>([]), attachmentId = $state(''), checking = $state(false), error = $state('');
  // Each result keeps its selected pin's observation number, as numbered in the list above, so identity never depends
  // on the order the boxes were ticked or on labels that several observations can share.
  let results = $state.raw<readonly Readonly<{ number: number; result: CaseClaimReproduction }>[] | null>(null);
  let checkedFile = $state('');
  let resultHeading = $state<HTMLElement>();
  let run = 0;
  const atLimit = $derived(pinIds.length >= MAX_CASE_CLAIM_GROUP);

  // Any change to the selection, the original, the Case or the copy discards a result and any check still running.
  function reset() { run += 1; results = null; error = ''; checking = false; }
  function clearSelection() { reset(); pinIds = []; attachmentId = ''; }
  $effect(() => { void record; void readOriginal; clearSelection(); });
  function togglePin(pinId: string, selected: boolean) {
    pinIds = selected ? [...pinIds, pinId].slice(0, MAX_CASE_CLAIM_GROUP) : pinIds.filter(value => value !== pinId);
    reset();
  }

  async function check() {
    if (!pinIds.length || !attachmentId || checking) return;
    const current = ++run;
    const selected = [...pinIds];
    const original = attachments.find(attachment => attachment.id === attachmentId);
    if (!original) return;
    checking = true; results = null; error = '';
    try {
      const checked = await reproduceCaseClaimGroup(record, selected, attachmentId, readOriginal, item => !absentLabel(item));
      if (current !== run) return;
      const numbers = new Map(pins.map((pin, index) => [pin.id, index + 1]));
      results = selected.map((pinId, index) => Object.freeze({ number: numbers.get(pinId)!, result: checked[index]! }))
        .sort((left, right) => left.number - right.number);
      checkedFile = originalLabel(original);
      await tick(); if (current === run) resultHeading?.focus();
    } catch {
      if (current === run) error = 'The selected file could not be read from this copy. Nothing was changed.';
    } finally { if (current === run) checking = false; }
  }
  const counts = $derived(results ? (['reproduced', 'inconsistent', 'cannot_reproduce'] as const).map(state =>
    [state, results!.filter(item => item.result.state === state).length] as const) : []);
  const COUNT_LABELS: Readonly<Record<CaseClaimReproductionState, string>> = { reproduced: 'reproduced', inconsistent: 'inconsistent', cannot_reproduce: 'cannot reproduce' };
  const hostList = (values: readonly string[] | null | undefined) => values?.length ? values : null;
</script>

{#snippet comparison(result: CaseClaimReproduction)}
  <dl>
    <div><dt>Retained claim</dt><dd>
      {#if result.claim}
        <span>{result.claim.label} · {result.claim.hostname ?? 'No recorded hostname'} · {formatEvidenceDate(result.claim.observedAt)}</span>
        {#if hostList(result.claim.values)}<ul class="hosts">{#each hostList(result.claim.values)! as host}<li>{host}</li>{/each}</ul>{:else}<span>No comparable value set.</span>{/if}
      {:else}Not in this copy.{/if}
    </dd></div>
    <div><dt>Selected file</dt><dd>
      {#if result.observed}
        <span>{result.observed.hostname ?? 'No recorded hostname'} · {formatEvidenceDate(result.observed.observedAt)}</span>
        {#if hostList(result.observed.values)}<ul class="hosts">{#each hostList(result.observed.values)! as host}<li>{host}</li>{/each}</ul>{:else}<span>No complete answer to compare.</span>{/if}
      {:else}No comparable observation was read.{/if}
    </dd></div>
  </dl>
  <details><summary>What this check does not establish</summary><ul>{#each result.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>
{/snippet}

<section class="claim-check" aria-labelledby={`${id}-heading`}>
  <h4 id={`${id}-heading`}>Check claims against one original</h4>
  <p>Tick up to {MAX_CASE_CLAIM_GROUP} retained MX, A, AAAA or TLS leaf certificate observations and choose the one original you expect to support them. Only your selection links them: the Case does not record which file a pin came from, and nothing is chosen by filename or order. Each observation is checked on its own.</p>
  {#if !pins.length}
    <p>This Case has no retained MX, A, AAAA or TLS leaf certificate observation with a supported check.</p>
  {:else if !attachments.length}
    <p>This Case references no original files to check against.</p>
  {:else}
    <fieldset class="claim-pins" disabled={checking}>
      <legend>Retained observations (up to {MAX_CASE_CLAIM_GROUP})</legend>
      {#each pins as pin, index (pin.id)}
        {const selected = $derived(pinIds.includes(pin.id))}
        <label><input type="checkbox" checked={selected} disabled={!selected && atLimit} onchange={event => togglePin(pin.id, event.currentTarget.checked)}>
          <span>{index + 1}. {pin.label} for {pin.observationHostname ?? 'no recorded hostname'} · {formatEvidenceDate(pin.observedAt)}</span></label>
      {/each}
      <p role="status">{pinIds.length} of {MAX_CASE_CLAIM_GROUP} selected{atLimit ? '. Untick one to choose another.' : '.'}</p>
    </fieldset>
    <div class="claim-fields">
      <label for={`${id}-file`}>Original to check against</label>
      <select id={`${id}-file`} bind:value={attachmentId} onchange={reset} disabled={checking}>
        <option value="">Choose an original</option>
        {#each attachments as attachment, position (attachment.id)}{const absent = $derived(absentLabel(attachment))}<option value={attachment.id}>{position + 1}. {originalLabel(attachment)}{absent ? ` · ${absent}` : ''}</option>{/each}
      </select>
    </div>
    <button class="btn" type="button" disabled={!pinIds.length || !attachmentId || checking} onclick={() => void check()}>{checking ? 'Checking…' : pinIds.length > 1 ? `Check ${pinIds.length} claims` : 'Check claim'}</button>
    {#key record}
      <CaseClaimLinks {record} {pins} {pinIds} {attachmentId} {clearSelection} {readOriginal} {absentLabel}
        {handoffSha256} {validate} {comparison} disabled={disabled || checking} />
    {/key}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if results?.length === 1}
    {const result = $derived(results[0]!.result)}
    <div class="claim-result" data-state={result.state}>
      <h5 bind:this={resultHeading} tabindex="-1">{CASE_CLAIM_REPRODUCTION_LABELS[result.state]}</h5>
      <p>Selected original: {checkedFile}</p>
      <p>{result.detail}</p>
      {@render comparison(result)}
    </div>
  {:else if results}
    <div class="claim-result claim-group">
      <h5 bind:this={resultHeading} tabindex="-1">Results for {results.length} selected claims</h5>
      <p>Selected original: {checkedFile}</p>
      <p class="claim-counts">{counts.map(([state, count]) => `${count} ${COUNT_LABELS[state]}`).join(' · ')}. Each claim has its own result; there is no combined result, and the file's identity does not verify any claim.</p>
      <ol class="claim-outcomes">
        {#each results as { number, result } (number)}
          <li data-state={result.state} data-observation={number}>
            <strong>Observation {number}: {CASE_CLAIM_REPRODUCTION_LABELS[result.state]}</strong>
            <span>{result.claim ? `${result.claim.label} · ${result.claim.hostname ?? 'No recorded hostname'} · ${formatEvidenceDate(result.claim.observedAt)}` : 'Not in this copy'}</span>
            <p>{result.detail}</p>
            <details><summary>Compare values<span class="sr-only">{' '}for observation {number}</span></summary>{@render comparison(result)}</details>
          </li>
        {/each}
      </ol>
    </div>
  {/if}
</section>

<style>
  .claim-check,.claim-result{display:grid;gap:12px;min-width:0}.claim-check{border-block:1px solid var(--border);padding-block:16px}
  h4,h5,p{margin:0;overflow-wrap:anywhere}h4,h5{font:650 var(--text-sm)/1.4 var(--font-sans)}p,li,label{font:400 var(--text-xs)/1.6 var(--font-sans)}p{max-width:80ch;color:var(--muted)}
  .claim-pins{display:grid;gap:6px;min-width:0;margin:0;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius-sm)}.claim-pins legend{padding:0 4px;font:650 var(--text-xs)/1.6 var(--font-sans)}
  .claim-pins label{display:flex;gap:8px;align-items:flex-start;min-height:44px;min-width:0;overflow-wrap:anywhere}.claim-pins input{flex:none;margin-top:4px}.claim-pins span{min-width:0}
  .claim-outcomes{display:grid;gap:10px;margin:0;padding:0;list-style:none}.claim-outcomes>li{display:grid;gap:4px;min-width:0;padding-top:10px;border-top:1px solid var(--border);overflow-wrap:anywhere}.claim-outcomes strong{font:650 var(--text-xs)/1.6 var(--font-sans)}.claim-outcomes span{font-size:var(--text-xs)}
  .claim-fields{display:grid;gap:4px 12px;grid-template-columns:minmax(10rem,auto) minmax(0,1fr);align-items:center;min-width:0}.claim-fields label{font-weight:650}
  select{min-height:44px;min-width:0;max-width:100%;width:100%;text-overflow:ellipsis}button{justify-self:start;max-width:100%;white-space:normal}
  dl{display:grid;gap:12px;margin:0;font-size:var(--text-xs);line-height:1.6}dl>div{display:grid;grid-template-columns:minmax(8rem,1fr) minmax(0,3fr);gap:8px}dt{font-weight:650}dd{margin:0;display:grid;gap:4px;min-width:0;overflow-wrap:anywhere}
  .hosts{margin:0;padding-left:20px;font-family:var(--mono)}details summary{min-height:44px;align-content:center;cursor:pointer;font-size:var(--text-xs)}details ul{margin:8px 0 0;padding-left:22px}[role=alert]{color:var(--danger)}
  @media(max-width:540px){.claim-fields,dl>div{grid-template-columns:minmax(0,1fr);gap:2px}}
</style>
