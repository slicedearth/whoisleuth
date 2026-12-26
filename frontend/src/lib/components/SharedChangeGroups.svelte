<script lang="ts">
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import { OUTSTANDING_MODE_LABELS } from '../../../../packages/workspace/watchlist-outstanding-summary.mts';
  import { sharedChangeTitle } from '../analysis/shared-change-text.ts';
  import type { SharedChangeGroup, SharedChangeReview } from '../../../../packages/monitoring/shared-change-review.mts';

  let { id, review, open }: { id: string; review: SharedChangeReview; open: (group: SharedChangeGroup) => void } = $props();

  const FIRST = 3;
  let all = $state(false);
  const shown = $derived(all ? review.groups : review.groups.slice(0, FIRST));
</script>

<section class="shared" aria-labelledby="{id}-shared">
  <h4 id="{id}-shared" tabindex="-1">Shared changes</h4>
  <ul>
    {#each shown as group (group.id)}
      {const differences = $derived(group.differing.filter(member => member.differences.some(item => item.state === 'different')).length)}
      {const uncertain = $derived(group.differing.length - differences)}
      <li>
        <div>
          <strong>{sharedChangeTitle(group)}</strong>
          {#if group.kind === 'values'}
            <span class="values">{group.fields.map(field => `${field.label}: ${field.before} → ${field.after}`).join('; ')}</span>
          {/if}
          <small>
            {OUTSTANDING_MODE_LABELS[group.mode]}, {#if group.checkedAt}<EvidenceTimestamp value={group.checkedAt} copyable={false} />{:else}time unknown{/if}
            {#if group.kind === 'field'}· Same field only. This is a lead, not a shared value.{:else}
              {#if differences}· <b>{differences} {differences === 1 ? 'differs' : 'differ'}</b>{/if}
              {#if uncertain}· {uncertain} not confirmed{/if}
              {#if group.missing?.total}· {group.missing.total} not compared{/if}
            {/if}
          </small>
        </div>
        <button class="btn small" type="button" aria-label="Compare {(group.sharing.length + group.differing.length).toLocaleString('en-AU')} domains: {sharedChangeTitle(group)}" onclick={() => open(group)}>Compare {(group.sharing.length + group.differing.length).toLocaleString('en-AU')}</button>
      </li>
    {/each}
  </ul>
  {#if review.groups.length > FIRST}
    <button class="text-link" type="button" aria-expanded={all} onclick={() => { all = !all; }}>{all ? 'Show fewer shared changes' : `Show all ${review.groups.length} shared changes`}</button>
  {/if}
  {#if all && review.omittedGroups}<p>{review.omittedGroups.toLocaleString('en-AU')} more {review.omittedGroups === 1 ? 'group is' : 'groups are'} not shown. Every change stays in the list below.</p>{/if}
</section>

<style>
  .shared{display:grid;gap:8px;min-width:0}
  h4{margin:0;font-size:var(--text-sm);scroll-margin-top:76px}
  ul{display:grid;margin:0;padding:0;list-style:none;border-block:1px solid var(--border)}
  li{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;min-width:0;padding:11px 0}
  li+li{border-top:1px solid var(--border)}
  li>div{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}
  strong{font-size:var(--text-sm)}
  .values{font-size:var(--text-xs)}
  small,p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  small b{color:var(--amber)}
  li .btn{flex:none;font-variant-numeric:tabular-nums}
  .shared>.text-link{justify-self:start;font-size:var(--text-xs)}
</style>
