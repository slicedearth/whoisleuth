<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { loadCampaigns } from '#lib/campaigns.ts';
  import { caseExposureCohortCandidates, MAX_ZEEK_COHORT_HOSTNAMES } from '#lib/analysis/case-exposure-cohort.ts';
  import { serialiseDnsExposureReplay, type DnsExposureReplay } from '../../../../packages/interchange/zeek-dns-preview.mts';

  let { record, selected, onselect }: {
    record: CaseRecord;
    selected: DnsExposureReplay | null;
    onselect: (replay: DnsExposureReplay | null) => void;
  } = $props();
  let campaigns = $state.raw<{ id: string; name: string; domains: string[] }[]>([]);
  let campaignState = $state<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  let hostnames = $state<string[]>([]), start = $state(''), end = $state('');
  let file = $state.raw<File | null>(null), fileInput = $state<HTMLInputElement>();
  let result = $state.raw<DnsExposureReplay | null>(null), message = $state(''), busy = $state(false);
  let heading = $state<HTMLHeadingElement>(), owner = $state('');
  let pending: AbortController | null = null;
  const candidates = $derived(caseExposureCohortCandidates(record, campaigns));

  function invalidate() {
    pending?.abort();
    pending = null;
    busy = false;
    result = null;
    message = '';
  }
  $effect(() => {
    if (owner !== record.id) {
      owner = record.id;
      invalidate();
      hostnames = [record.domain];
      file = null;
      if (fileInput) fileInput.value = '';
    }
  });
  async function includeCampaigns() {
    campaignState = 'loading';
    try {
      campaigns = (await loadCampaigns()).map(item => ({ id: item.id, name: item.name, domains: [...item.domains] }));
      campaignState = 'ready';
    } catch {
      campaignState = 'unavailable';
    }
  }
  function choose(hostname: string, checked: boolean) {
    invalidate();
    hostnames = checked ? [...hostnames, hostname] : hostnames.filter(value => value !== hostname);
  }
  async function replay() {
    if (!file || busy || !hostnames.length) return;
    invalidate();
    const request = pending = new AbortController();
    busy = true;
    try {
      const next = await runLookupEvidenceReplayWorker({ kind: 'zeek_cohort', file: file.slice(),
        selection: { hostnames: [...hostnames], start: start.trim(), end: end.trim() } }, request.signal);
      if (pending === request) {
        result = next;
        await tick();
        heading?.focus();
      }
    } catch (error) {
      if (pending === request) message = error instanceof Error ? error.message : 'The selected Zeek excerpt could not be read.';
    } finally {
      if (pending === request) { pending = null; busy = false; }
    }
  }
  function download() {
    if (!result) return;
    downloadLocalFile(new Blob([serialiseDnsExposureReplay(result)], { type: 'application/json' }), 'dns-exposure-replay.json');
  }
  onDestroy(invalidate);
</script>

<details class="exposure">
  <summary>Replay private DNS exposure for a cohort{#if selected} · selected for rehearsal{/if}</summary>
  <div class="body">
    <p>Choose exact hostnames, an explicit time window and a Zeek DNS JSON Lines excerpt (up to 500 rows, 384 KiB). The file is read in a local worker and is not retained. Counts are rows, not people.</p>
    <form onsubmit={event => { event.preventDefault(); void replay(); }}>
      <fieldset><legend>Cohort hostnames ({hostnames.length} of up to {MAX_ZEEK_COHORT_HOSTNAMES})</legend>
        {#each candidates as candidate (candidate.hostname)}
          <label class="choice"><input type="checkbox" checked={hostnames.includes(candidate.hostname)}
            disabled={!hostnames.includes(candidate.hostname) && hostnames.length >= MAX_ZEEK_COHORT_HOSTNAMES}
            onchange={event => choose(candidate.hostname, event.currentTarget.checked)} /><span>{candidate.hostname}<small>{candidate.sources.join(' · ')}</small></span></label>
        {/each}
        {#if campaignState === 'idle'}<button class="btn" type="button" onclick={() => void includeCampaigns()}>Show domains from campaigns that include this Case</button>
        {:else if campaignState === 'loading'}<p role="status">Loading saved campaigns…</p>
        {:else if campaignState === 'unavailable'}<p role="alert">Saved campaigns could not be read. The Case cohort is still available.</p>{/if}
      </fieldset>
      <div class="window">
        <label>From (ISO time with offset, required)<input type="text" maxlength="40" placeholder="2026-01-01T00:00:00Z" bind:value={start} oninput={invalidate} required /></label>
        <label>Through (ISO time with offset, required)<input type="text" maxlength="40" placeholder="2026-01-01T23:59:59Z" bind:value={end} oninput={invalidate} required /></label>
      </div>
      <label>Zeek DNS JSONL excerpt<input type="file" bind:this={fileInput} accept=".log,.jsonl,.ndjson,application/x-ndjson,text/plain"
        onchange={event => { invalidate(); file = event.currentTarget.files?.[0] ?? null; }} /></label>
      <div class="actions"><button class="btn" type="submit" disabled={!file || busy || !hostnames.length}>{busy ? 'Reading excerpt…' : 'Replay cohort rows'}</button></div>
    </form>
    {#if message}<p role="alert">{message}</p>{/if}
    {#if result}
      <section class="result" aria-label="Cohort replay result">
        <h5 bind:this={heading} tabindex="-1">Scoped sightings · {result.window.start} to {result.window.end}</h5>
        <p role="status">{result.coverage.rowsExamined} rows examined of {result.coverage.rowsRead} read · excluded: {result.exclusions.outsideWindowRows} outside window, {result.exclusions.unreadableRows} unreadable, {result.exclusions.unrelatedHostnameRows} unrelated hostname rows (dropped)</p>
        <p>Examined rows with a sensor name: {result.coverage.sensorRecordedRows} · without: {result.coverage.sensorNotRecordedRows}. Sensor names and times are kept only for cohort rows.</p>
        <ul class="sightings">
          {#each result.sightings as sighting (sighting.hostname)}
            <li><strong>{sighting.hostname}</strong> · {sighting.state === 'seen_in_examined_rows' ? `${sighting.rows} DNS question rows, ${sighting.firstAt} to ${sighting.lastAt}` : 'Not seen in the examined rows'}
              {#if sighting.rows}<small>Questions {sighting.questionTypes.map(item => `${item.value} ${item.rows}`).join(', ')}{sighting.questionTypesOmitted ? ` (+${sighting.questionTypesOmitted} other types not listed)` : ''} · responses {sighting.responseCodes.map(item => `${item.value} ${item.rows}`).join(', ')}{sighting.responseCodesOmitted ? ` (+${sighting.responseCodesOmitted} other codes not listed)` : ''} · answer lists recorded {sighting.answers.recorded}, empty {sighting.answers.empty}, not recorded {sighting.answers.notRecorded}{sighting.truncatedRows ? ` · ${sighting.truncatedRows} truncated` : ''}</small>
                <small>Sensors: {sighting.sensors.map(item => `${item.value} (${item.rows})`).join(', ') || 'none listed'}{sighting.sensorsOmitted ? ` · ${sighting.sensorsOmitted} more names not listed` : ''}{sighting.sensorNotRecordedRows ? ` · ${sighting.sensorNotRecordedRows} rows without a sensor name` : ''} · {sighting.examples.length} example rows kept, {sighting.examplesOmitted} not kept</small>{/if}
            </li>
          {/each}
        </ul>
        <ul class="limits">{#each result.limitations as limitation}<li>{limitation}</li>{/each}</ul>
        <div class="actions">
          <button class="btn" type="button" onclick={() => onselect(result)} aria-pressed={selected === result}>Use these minimised rows in the rehearsal</button>
          <button class="btn" type="button" onclick={download}>Download minimised result</button>
        </div>
      </section>
    {/if}
    {#if selected}<p>Selected for the rehearsal: {selected.cohort.length} hostnames, {selected.coverage.rowsExamined} examined rows. <button class="btn" type="button" onclick={() => onselect(null)}>Remove from rehearsal</button></p>{/if}
  </div>
</details>

<style>
  .exposure, .body, form, fieldset, .result { min-width: 0; }
  .body, form, fieldset, .result { display: grid; gap: 10px; }
  .body { padding-block: 10px; }
  summary { cursor: pointer; min-height: 32px; padding-block: 6px; }
  fieldset { border: 0; margin: 0; padding: 0; }
  legend { font-size: var(--text-sm); font-weight: 600; margin-bottom: 8px; }
  label { display: grid; gap: 6px; min-width: 0; }
  .choice { display: flex; align-items: start; gap: 8px; min-height: 36px; }
  .choice input { flex: none; margin-top: 4px; }
  small { display: block; color: var(--muted); }
  p, h5, ul { margin: 0; }
  p, li, label, small { font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere; }
  input { max-width: 100%; min-width: 0; }
  .window { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  ul { padding-left: 18px; display: grid; gap: 6px; }
  .sightings { list-style: none; padding: 0; }
  .sightings li { border-top: 1px solid var(--border); padding-top: 6px; }
  .limits { color: var(--muted); }
  button { white-space: normal; max-width: 100%; }
  @media (max-width: 640px) { .window { grid-template-columns: minmax(0, 1fr); } }
</style>
