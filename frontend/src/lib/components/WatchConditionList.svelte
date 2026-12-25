<script lang="ts">
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import type { WatchConditionReview } from '../../../../packages/workspace/watch-condition-review.mts';

  let { reviews }: { reviews: readonly WatchConditionReview[] } = $props();
  const stateLabel = (item: WatchConditionReview) => item.state === 'broken' ? 'No longer holds'
    : item.state === 'holds' ? item.matchOnly ? 'Matches the latest saved check' : item.changes.length ? 'Stopped holding, then held again' : 'Holds'
      : item.changes.length ? 'Stopped holding, could not confirm since' : 'Could not confirm';
</script>

<ul class="conditions" aria-label="Watch conditions">
  {#each reviews as item (item.condition.id)}
    <li class={{ broken: item.state === 'broken' || item.changes.length > 0, unchecked: item.state === 'unchecked' || item.matchOnly }}>
      <strong>{item.label}</strong>
      <span><b>{stateLabel(item)}.</b> {item.fact}</span>
      <small>{item.coverage} Last confirmed <EvidenceTimestamp value={item.condition.confirmedAt} copyable={false} />.</small>
      {#if item.changes.length}<small>{#each item.changes as change, index}{index ? ' ' : ''}<EvidenceTimestamp value={change.at} unavailable="Time unknown" copyable={false} />: {change.text}{/each}</small>{/if}
    </li>
  {/each}
</ul>

<style>
  .conditions{display:grid;gap:6px;margin:0;padding:0;list-style:none}
  .conditions li{min-width:0;display:grid;gap:2px;padding:8px 10px;border-left:3px solid var(--accent2);font-size:var(--text-xs);overflow-wrap:anywhere}
  .conditions li.unchecked{border-color:var(--border)}
  .conditions li.broken{border-color:var(--amber)}
  .conditions small{color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
</style>
