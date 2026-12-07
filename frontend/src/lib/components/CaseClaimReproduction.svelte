<script lang="ts">
  import { tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { readCaseAttachments, type CaseAttachment } from '../../../../packages/cases/case-attachment-model.mts';
  import { CASE_CLAIM_REPRODUCTION_FIELDS, CASE_CLAIM_REPRODUCTION_LABELS, type CaseClaimReproduction } from '../../../../packages/cases/case-claim-reproduction.mts';
  import { reproduceSelectedCaseClaim } from '../../../../lib/case-claim-evidence.mts';

  let { record, readOriginal, absentLabel }: {
    record: CaseRecord;
    /** Bytes this copy carries for one reference, or null when the copy does not carry them. */
    readOriginal: (attachment: CaseAttachment) => Promise<Uint8Array | null>;
    /** Shown beside a reference whose bytes this copy does not carry. */
    absentLabel: (attachment: CaseAttachment) => string | null;
  } = $props();
  const id = $props.id();
  const supported = new Set<string | null>(CASE_CLAIM_REPRODUCTION_FIELDS);
  const pins = $derived(record.evidencePins.filter(pin => supported.has(pin.field)));
  const attachments = $derived(readCaseAttachments(record.attachments) ?? []);
  let pinId = $state(''), attachmentId = $state(''), checking = $state(false), error = $state('');
  let result = $state.raw<CaseClaimReproduction | null>(null);
  let resultHeading = $state<HTMLHeadingElement>();
  let run = 0;

  function reset() { run += 1; result = null; error = ''; checking = false; }
  $effect(() => { void record; reset(); pinId = ''; attachmentId = ''; });

  async function check() {
    if (!pinId || !attachmentId || checking) return;
    const current = ++run;
    checking = true; result = null; error = '';
    try {
      const checked = await reproduceSelectedCaseClaim([record], { pinId, attachmentId }, readOriginal);
      if (current !== run) return;
      result = checked;
      await tick(); resultHeading?.focus();
    } catch {
      if (current === run) error = 'The selected file could not be read from this copy. Nothing was changed.';
    } finally { if (current === run) checking = false; }
  }
  const hostList = (values: readonly string[] | null | undefined) => values?.length ? values : null;
</script>

<section class="claim-check" aria-labelledby={`${id}-heading`}>
  <h4 id={`${id}-heading`}>Check one claim against this copy</h4>
  <p>Choose one retained MX, A, AAAA or TLS leaf certificate observation and the original you expect to support it. Only your selection links them: the Case does not record which file a pin came from, and nothing is chosen by filename or order.</p>
  {#if !pins.length}
    <p>This Case has no retained MX, A, AAAA or TLS leaf certificate observation with a supported check.</p>
  {:else if !attachments.length}
    <p>This Case references no original files to check against.</p>
  {:else}
    <div class="claim-fields">
      <label for={`${id}-pin`}>Retained observation</label>
      <select id={`${id}-pin`} bind:value={pinId} onchange={reset} disabled={checking}>
        <option value="">Choose an observation</option>
        {#each pins as pin, index (pin.id)}<option value={pin.id}>{index + 1}. {pin.label} for {pin.observationHostname ?? 'no recorded hostname'} · {formatEvidenceDate(pin.observedAt)}</option>{/each}
      </select>
      <label for={`${id}-file`}>Original to check against</label>
      <select id={`${id}-file`} bind:value={attachmentId} onchange={reset} disabled={checking}>
        <option value="">Choose an original</option>
        {#each attachments as attachment (attachment.id)}{@const absent = absentLabel(attachment)}<option value={attachment.id}>{attachment.fileName} · {attachment.byteLength.toLocaleString('en-AU')} bytes{absent ? ` · ${absent}` : ''}</option>{/each}
      </select>
    </div>
    <button class="btn" type="button" disabled={!pinId || !attachmentId || checking} onclick={() => void check()}>{checking ? 'Checking claim…' : 'Check claim'}</button>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <div class="claim-result" data-state={result.state}>
      <h5 bind:this={resultHeading} tabindex="-1">{CASE_CLAIM_REPRODUCTION_LABELS[result.state]}</h5>
      <p>{result.detail}</p>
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
    </div>
  {/if}
</section>

<style>
  .claim-check,.claim-result{display:grid;gap:12px;min-width:0}.claim-check{border-block:1px solid var(--border);padding-block:16px}
  h4,h5,p{margin:0;overflow-wrap:anywhere}h4,h5{font:650 var(--text-sm)/1.4 var(--font-sans)}p,li,label{font:400 var(--text-xs)/1.6 var(--font-sans)}p{max-width:80ch;color:var(--muted)}
  .claim-fields{display:grid;gap:4px 12px;grid-template-columns:minmax(10rem,auto) minmax(0,1fr);align-items:center;min-width:0}.claim-fields label{font-weight:650}
  select{min-height:44px;min-width:0;max-width:100%;width:100%;text-overflow:ellipsis}button{justify-self:start;max-width:100%;white-space:normal}
  dl{display:grid;gap:12px;margin:0;font-size:var(--text-xs);line-height:1.6}dl>div{display:grid;grid-template-columns:minmax(8rem,1fr) minmax(0,3fr);gap:8px}dt{font-weight:650}dd{margin:0;display:grid;gap:4px;min-width:0;overflow-wrap:anywhere}
  .hosts{margin:0;padding-left:20px;font-family:var(--mono)}details summary{min-height:44px;align-content:center;cursor:pointer;font-size:var(--text-xs)}details ul{margin:8px 0 0;padding-left:22px}[role=alert]{color:var(--danger)}
  @media(max-width:540px){.claim-fields,dl>div{grid-template-columns:minmax(0,1fr);gap:2px}}
</style>
