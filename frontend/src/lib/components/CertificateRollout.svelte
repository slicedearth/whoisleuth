<script lang="ts">
  import { onDestroy } from 'svelte';
  import { certificateRollout, type AssignedSample } from '#lib/analysis/certificate-rollout.ts';
  import { exampleRollout, exampleSamples } from '#lib/analysis/certificate-rollout-example.ts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import LocalInventory from './LocalInventory.svelte';
  import './decision-review.css';

  let review = $state.raw<ReturnType<typeof certificateRollout> | null>(null);
  let plan: Record<string, unknown> | null = null;
  let samples = $state.raw<AssignedSample[]>([]);
  let selected = $state(''), fictional = $state(false), note = $state(''), busy = $state(false);
  let request: AbortController | undefined;
  onDestroy(() => request?.abort());

  function clear() {
    request?.abort();
    plan = null;
    samples = [];
    review = null;
    note = '';
    busy = false;
  }
  function accept(input: Record<string, unknown>, at: string, example: boolean) {
    const observations = example ? exampleSamples : [];
    review = certificateRollout(input, at, observations);
    samples = observations;
    selected = review.rows[0]!.destination;
    plan = input;
    fictional = example;
  }
  function replace(next: AssignedSample[]) {
    if (!plan || fictional) return;
    review = certificateRollout(plan, new Date().toISOString(), next);
    samples = next;
  }
  async function add(file: File, destination: string) {
    if (busy || !plan || fictional || samples.length >= 80) return;
    const controller = request = new AbortController();
    busy = true;
    note = 'Reading the saved Lookup…';
    try {
      const observation = await runLookupEvidenceReplayWorker({ kind: 'deployment', file }, controller.signal);
      if (controller.signal.aborted) return;
      replace([...samples, { ...observation, destination }]);
      note = 'Added the selected Lookup for ' + destination + '.';
    } catch (cause) {
      if (!controller.signal.aborted) note = cause instanceof TypeError ? cause.message : 'Choose a saved domain Lookup with TLS evidence.';
    } finally {
      if (!controller.signal.aborted) busy = false;
    }
  }
</script>

<details>
  <summary>Did the new certificate reach each destination?</summary>
  <div class="decision-review">
    <p>Choose an HTTPS plan for port 443, then assign saved Lookups to destinations you can identify.
      The cohort and destination are your labels, not measured network routes.</p>
    <LocalInventory label="Certificate rollout" sample={exampleRollout} filename="certificate-rollout.json"
      {accept} {clear} />
    {#if review}
      {#if !fictional}
        <label>Destination<select disabled={busy} bind:value={selected}>
          {#each review.rows as item}<option value={item.destination}>{item.destination}</option>{/each}
        </select></label>
        <label>Saved Lookup · {samples.length} of 80 files
          <input type="file" accept=".json" disabled={busy || samples.length >= 80} onchange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void add(file, selected);
          }} />
        </label>
        <p role="status">{note}</p>
      {/if}
      <h3>{review.summary}</h3>
      <p>{review.plan.hostname}:{review.plan.port} · SNI {review.plan.sni} · {review.plan.service} · {review.plan.cohort} · after {review.after}</p>
      <p>{review.seen} of {review.rows.length} destination labels have the intended leaf in their latest sample. {review.tested} comparable.</p>
      {#each review.rows as row (row.destination)}
        <article><strong>{row.destination} · {row.result}</strong>
          {#if row.time}<time datetime={row.time}>{row.time}</time>{/if}
          {#if row.digest}<small>Leaf SHA-256 · {row.digest}</small>{/if}
          {#if !fictional}
            {#each row.samples as sample}
              <small>Lookup SHA-256 · {sample.source} · {sample.time}{sample.digest ? '' : ' · incomplete'}</small>
              <button type="button" class="btn" disabled={busy} onclick={() => {
                replace(samples.filter(input => input.fileDigest !== sample.source));
                note = 'Removed the sample.';
              }}>Remove sample {sample.source.slice(0,12)} from {row.destination}</button>
            {/each}
          {/if}
        </article>
      {/each}
      <p>Recheck missing or incomplete destinations. Trust and name validation are separate checks.</p>
    {/if}
  </div>
</details>
