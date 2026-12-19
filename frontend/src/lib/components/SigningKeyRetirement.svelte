<script lang="ts">
  import { onDestroy } from 'svelte';
  import { runMailReportWorker } from '#lib/mail-report-worker.ts';
  import type { rehearseRetirement } from '#lib/analysis/mail-retirement.ts';
  import { MAX_MAIL_REPORT_FILE_BYTES, type ParsedMailReport } from '#lib/analysis/mail-report-workbench.ts';
  import './decision-review.css';
  let { reports, disabled }: {reports: readonly ParsedMailReport[]; disabled: boolean} = $props();
  let selector = $state(''), domain = $state(''), strict = $state(false);
  let before = $state<File>(), after = $state<File>();
  let message = $state(''), busy = $state(false);
  let result = $state.raw<Awaited<ReturnType<typeof rehearseRetirement>> | null>(null);
  let pending: AbortController | undefined;
  function clear() {
    pending?.abort();
    busy = false;
    result = null;
    message = '';
  }
  onDestroy(clear);
  async function run(event: SubmitEvent) {
    event.preventDefault();
    if (!before || disabled || busy) return;
    clear();
    busy = true;
    const request = pending = new AbortController();
    try {
      const files = [];
      for (const file of [before, after]) {
        if (!file) continue;
        if (!file.size || file.size > MAX_MAIL_REPORT_FILE_BYTES) throw new TypeError('Choose a non-empty file up to 5 MiB.');
        files.push({name:file.name, bytes:new Uint8Array(await file.arrayBuffer())});
        request.signal.throwIfAborted();
      }
      const reply = await runMailReportWorker({kind:'retirement', files, reports, selector, domain, strict}, {signal:request.signal});
      if (!request.signal.aborted && reply.kind === 'retirement') result = reply.result;
    } catch (error) {
      if (!request.signal.aborted) message = error instanceof Error ? error.message : 'Could not compare these reports.';
    } finally { if (!request.signal.aborted) busy = false; }
  }
</script>

<details>
  <summary>What if we retired a DKIM selector?</summary>
  <form class="decision-review" onsubmit={run} oninput={clear}>
    <p>Select the same original DMARC file you loaded above. Add a later period from that reporter to check whether it still saw this key. Use one report per file.</p>
    <label>Signing domain<input required maxlength="253" bind:value={domain} /></label>
    <label>DKIM selector<input required maxlength="253" bind:value={selector} /></label>
    <label><span><input type="checkbox" bind:checked={strict} /> Require exact domain alignment for both methods</span></label>
    <label>Before retirement<input type="file" required onchange={event => { clear(); before=event.currentTarget.files?.[0]; }} /></label>
    <label>After retirement (optional)<input type="file" onchange={event => { clear(); after=event.currentTarget.files?.[0]; }} /></label>
    <button type="submit" class="btn" disabled={disabled || busy}>{busy ? 'Reading reports…' : 'Rehearse retirement'}</button>
    {#if message}<p role="alert">{message}</p>{/if}
    {#if result}
      <p role="status">Only recorded route for {result.before.sole} of {result.before.total} messages · {result.before.unknown} indeterminate.</p>
      {#each [result.before,result.after] as period, i}
        {#if period}
          <article>
            <strong>{i ? 'Later receiver observations' : 'Earlier period'} · {period.from} to {period.to}</strong>
            <p>Selector pass reported: {period.selectorPass} of {period.total}. Receiver reported alignment by either method: {period.evaluatedPass}.</p>
            <p>Without this selector: another aligned signature {period.dkim}, otherwise aligned SPF {period.spf}, sole recorded route {period.sole}, no pass reported for this selector {period.notReported}, indeterminate {period.unknown}.</p>
          </article>
        {/if}
      {/each}
      <p class="subtle">Counts are messages, not signatures or predicted deliveries. Unattributed passes, missing selectors and receiver overrides can leave the result open. Check other senders before retiring a key.</p>
    {/if}
  </form>
</details>
