<script lang="ts">
  import { assetTrail } from '#lib/analysis/asset-trail.ts';
  import { trailExample } from '#lib/analysis/asset-trail-example.ts';
  import LocalInventory from './LocalInventory.svelte';
  import './decision-review.css';
  let result = $state.raw<ReturnType<typeof assetTrail> | null>(null);
  let judgements = $state<string[]>([]);
  const reviewed = $derived(judgements.filter(Boolean));
</script>

<div class="decision-review">
  <h3>Where else are our assets appearing?</h3>
  <p>Prepare hourly counts by asset host, role and referring origin. Include your known partner and first-party origins. Leave out raw logs, paths, IPs and visitor details.</p>
  <LocalInventory label="Hourly asset summary" filename="asset-summary.json" sample={trailExample} limit={512*1024}
    accept={(input, at) => { result = assetTrail(input, at); }} clear={() => {result=null;judgements=[];}} />
  {#if result}
    <h4>{result.candidates} unlisted host and origin pairs · {result.coverage} coverage</h4>
    <p>{result.from} to {result.until}. Known origins: {result.known} requests. No referrer: {result.missing}. Referrers can be forged and requests do not count people.</p>
    <p>First customer report: {result.firstReport ?? 'Not provided'}. Showing up to 20 pairs by variety of roles, then hours. Check each against distribution agreements.</p>
    <p role="status">New useful leads: {reviewed.filter(item=>item==='useful').length} · {reviewed.length} of {result.rows.length} reviewed · uncertain: {reviewed.filter(item=>item==='uncertain').length}</p>
    {#each result.rows as row, i}
      <article>
        <strong>{i+1}. {row.origin} · {row.host}</strong>
        <p>{row.roles.join(', ')} · {row.count} requests during {row.hours} distinct hours</p>
        <p>First recorded hour: {row.first} · {row.timing}</p>
        <label>Assessment for pair {i+1}
          <select bind:value={judgements[i]}>
            <option value="">Not reviewed</option><option value="useful">New useful lead</option>
            <option value="known">Expected or already known</option><option value="uncertain">Uncertain</option>
          </select>
        </label>
      </article>
    {/each}
  {/if}
</div>
