<script lang="ts">
  import { onDestroy } from 'svelte';
  import { RELEASE_INPUT_LIMIT, RECOVERY_INPUT_LIMIT } from '../../../../packages/contracts/release-dependencies.mts';
  import { reviewReleaseDependencies, type ReleaseReview } from '../../../../packages/investigation/release-dependencies.mts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import type { EndpointSightings } from '#lib/lookup-evidence-replay-worker-model.ts';
  import ReleaseDecision from './ReleaseDecision.svelte';
  import { releaseExample, recoveryExample } from '#lib/analysis/release-example.ts';
  import { recoveryDrill } from '../../../../packages/investigation/recovery-drill.mts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import LocalInventory from './LocalInventory.svelte';
  import './decision-review.css';

  let task = $state<'release' | 'drill'>('release');
  let review = $state.raw<ReleaseReview | null>(null);
  let drill = $state.raw<ReturnType<typeof recoveryDrill> | null>(null);
  let extra = $state.raw<EndpointSightings | null>(null);
  let note = $state('');
  let fictional = $state(false);
  let active: AbortController | undefined;
  onDestroy(() => active?.abort());
  function clear() {
    active?.abort();
    review = null;
    extra = null;
    note = '';
    drill = null;
  }
  async function check(file: File, source: 'har' | 'dns') {
    if (!review) return;
    active?.abort();
    const request = active = new AbortController();
    extra = null;
    note = 'Checking this excerpt…';
    try {
      const result = await runLookupEvidenceReplayWorker({
        kind: 'endpoint_sightings', file, source, hostname: review.target, at: new Date().toISOString(),
      }, request.signal);
      if (request.signal.aborted) return;
      extra = result;
      note = `${result.rows.length} matching entries shown${result.partial ? ' · incomplete excerpt review' : ''}.`;
    } catch {
      if (!request.signal.aborted) note = 'This excerpt could not be read. Check its format and size.';
    }
  }

  function downloadNote() {
    const lines = review ? [
      'Client release review · ' + review.reviewedAt,
      `Releases reviewed: ${review.rows.length}. Confirmed references within policy: ${review.references}.`,
      'Scope: ' + (review.policy === 'all_releases' ? 'all releases' : 'supported releases') +
        (review.incomplete ? '. Coverage incomplete.' : '. As declared.'),
      ...review.rows.filter(r => r.inScope || r.gap).map(r =>
        `Position ${r.sequence} · ${r.observedAt} · support: ${r.status} · ${r.reference.replace('_', ' ')}` +
        (r.reintroduced ? ' · reintroduced' : '') + (r.gap ? ' · preceding gap' : '') + (!r.complete ? ' · partial' : '')),
      'Check missing versions, unknown support and endpoint replacements against the source inventory before retirement.',
    ] : drill ? [
      'Recovery drill · ' + drill.reviewedAt,
      'Simulated result: ' + drill.outcome + (drill.dependsOnLost ? '.' : '. Loss outside documented routes.'),
      `Accounts on declared paths: ${drill.rows.length}. Outdated declarations: ${drill.rows.filter(row => row.stale).length}.`,
      'Review each route with the owner. No recovery was attempted.',
    ] : null;
    if (!lines) return;
    if (fictional) lines.unshift('Fictional example');
    downloadLocalFile(new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }), 'continuity-follow-up.txt');
  }
</script>
<section class="card decision-review" aria-labelledby="continuity-title">
  <header>
    <p class="eyebrow">Continuity</p>
    <h2 id="continuity-title">Check a dependency before removing it</h2>
    <p>Use an inventory you’re authorised to review. The file stays in this tab and does not change the profile.</p>
  </header>
  <div class="choices">
    <button class="btn" type="button" aria-pressed={task === 'release'} onclick={() => { if (task !== 'release') clear(); task = 'release'; }}>Client releases</button>
    <button class="btn" type="button" aria-pressed={task === 'drill'} onclick={() => { if (task !== 'drill') clear(); task = 'drill'; }}>Recovery drill</button>
  </div>
  {#if task === 'release'}
    <p>Which versions still depend on this host? Include older clients that still receive support. Number consecutive releases in order.</p>
    <LocalInventory label="Release inventory" sample={releaseExample} filename="releases.json" limit={RELEASE_INPUT_LIMIT}
      accept={(input, at, example) => { fictional = example; review = reviewReleaseDependencies(input, at); }} {clear} />
    {#if review}
      {#key review}<ReleaseDecision {review} />{/key}
      <details>
        <summary>Separate sightings · {review.sightings.length} supplied</summary>
        <p>A request for this host doesn’t tell us which version made it. The excerpts below do not change the inventory decision.</p>
        {#each review.sightings as row}<p>{row.source.toUpperCase()} · {row.observedAt}</p>{/each}
        {#each ['har', 'dns'] as source}
          <label>{source === 'har' ? 'HAR excerpt · up to 1 MiB' : 'Zeek DNS JSONL · up to 384 KiB'}
            <input type="file" onchange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void check(file, source === 'har' ? 'har' : 'dns');
            }} />
          </label>
        {/each}
        <p role="status">{note}</p>
        {#each extra?.rows ?? [] as hit}<p>{hit.source.toUpperCase()} entry {hit.position} · {hit.at ?? 'Time unknown'}</p>{/each}
      </details>
    {/if}
  {:else}
    <p>If one recovery method stops working, what can you still use? Supply aliases only, never credentials, codes or addresses. Each route needs all its factors; separate routes are alternatives.</p>
    <LocalInventory label="Recovery routes" sample={recoveryExample} filename="recovery-routes.json" limit={RECOVERY_INPUT_LIMIT}
      accept={(input, at, example) => { fictional = example; drill = recoveryDrill(input, at); }} {clear} />
    {#if drill}
      <h3>{drill.target} without {drill.lost}</h3>
      <p>{drill.outcome === 'available' ? 'A documented route remains. Confirm it with the account owner.'
        : drill.outcome === 'blocked' ? 'No declared route works in this drill. Document a separate fallback.'
        : 'The remaining routes need a current check. Confirm the unknown factors.'}</p>
      {#if !drill.dependsOnLost}<p>The lost alias is outside the documented paths.</p>{/if}
      {#if drill.path.length}<p>Factors in one working route: {drill.path.join(', ')}.</p>{/if}
      {#each drill.rows as item}
        <article>
          <h4>{item.id} · {item.outcome}</h4>
          <p>{item.kind} · {item.id === drill.lost ? 'Simulated loss' : item.stale ? 'Outdated declaration' : 'Declared ' + item.declared}{item.loop ? ' · part of a loop' : ''}</p>
          {#each item.routes as route, index}
            <p>Route {index + 1} · {route.outcome}: {route.factors.map(f => f.id + ' (' + f.outcome + ')').join(' and ')}</p>
          {/each}
          <small>Checked {item.checked} · valid until {item.until}</small>
        </article>
      {/each}
    {/if}
  {/if}
  {#if review || drill}
    <p>The text note leaves out names, hosts, versions, account aliases and excerpts. Keep the original inventory for a detailed review.</p>
    <button class="btn" type="button" onclick={downloadNote}>Download follow-up note</button>
  {/if}
</section>
