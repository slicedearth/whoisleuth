<script lang="ts">
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import { OUTSTANDING_MODE_LABELS } from '../../../../packages/workspace/watchlist-outstanding-summary.mts';
  import { sharedChangeTitle, sharedDifferenceText } from '../analysis/shared-change-text.ts';
  import type { SharedChangeGroup } from '../../../../packages/monitoring/shared-change-review.mts';

  let { id, group, close }: { id: string; group: SharedChangeGroup; close: () => void } = $props();

  const LISTED = 25;
  const differing = $derived(group.differing.slice(0, LISTED));
  const missing = $derived(group.missing?.domains.slice(0, LISTED) ?? []);
  const moved = $derived([...group.sharing, ...group.differing].filter(member => member.since.length));
</script>

<section class="comparison" aria-labelledby="{id}-comparison">
  <header>
    <div>
      <h4 id="{id}-comparison" tabindex="-1">{sharedChangeTitle(group)}</h4>
      <p>{OUTSTANDING_MODE_LABELS[group.mode]}, {#if group.checkedAt}<EvidenceTimestamp value={group.checkedAt} copyable={false} />{:else}time unknown{/if}</p>
    </div>
    <button class="btn small" type="button" onclick={close}>Show all waiting changes</button>
  </header>
  {#if group.kind === 'values'}
    <dl>
      <div><dt>Common values</dt><dd>{#each group.fields as field}<span>{field.label}{field.source ? ` (${field.source.toUpperCase()})` : ''}: {field.before} → <b>{field.after}</b></span>{/each}</dd></div>
      <div><dt>Share all of them</dt><dd class="count">{group.sharing.length} {group.sharing.length === 1 ? 'domain' : 'domains'}</dd></div>
    </dl>
  {:else}
    <p>These domains share the changed {group.fields.length === 1 ? 'field' : 'fields'}, but the saved answers do not establish a common change. This is a lead, not a shared value.</p>
  {/if}
  {#if group.differing.length}
    <h5>{group.kind === 'values' ? `Different or not confirmed (${group.differing.length})` : 'Recorded values'}</h5>
    <ul>{#each differing as member (member.domain)}<li><code>{member.domain}</code><span>{member.differences.map(sharedDifferenceText).join('; ')}</span></li>{/each}</ul>
    {#if group.differing.length > LISTED}<p>{group.differing.length - LISTED} more are marked in the list below.</p>{/if}
  {/if}
  {#if moved.length}
    <h5>{moved.length} changed again since</h5>
    <p>A later check recorded another change for {moved.length === 1 ? 'this domain' : 'these domains'}. The values above are those of this check, not the latest ones.</p>
    <ul>{#each moved.slice(0, LISTED) as member (member.domain)}<li><code>{member.domain}</code><span>{member.since.join(', ')}</span></li>{/each}</ul>
    {#if moved.length > LISTED}<p>{(moved.length - LISTED).toLocaleString('en-AU')} more are not listed.</p>{/if}
  {/if}
  {#if group.missing?.total}
    <h5>{group.missing.total} not compared</h5>
    <p>The latest saved check of {group.missing.total === 1 ? 'this domain has' : 'these domains have'} no comparable value. That does not show that nothing changed.</p>
    <ul>{#each missing as item (item.domain)}<li><code>{item.domain}</code><span>{item.fields.join(', ')}</span></li>{/each}</ul>
    {#if group.missing.total > missing.length}<p>{(group.missing.total - missing.length).toLocaleString('en-AU')} more are not listed.</p>{/if}
  {:else if group.missing === null}
    <p>This is an earlier check. The history keeps its changes, but not which other domains it could compare.</p>
  {/if}
  {#if group.omittedChanges}<p class="limit">{group.omittedChanges.toLocaleString('en-AU')} {group.omittedChanges === 1 ? 'change' : 'changes'} of this check {group.omittedChanges === 1 ? 'was' : 'were'} counted without detail, so more domains can belong here.</p>{/if}
  <p>Decide for each domain and Brand below. A review covers every change that is listed for that domain, not only the shared ones.</p>
</section>

<style>
  .comparison{display:grid;gap:10px;min-width:0;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel-raised)}
  header{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:8px 16px}
  header>div{min-width:0;flex:1 1 16rem}
  h4,h5{margin:0;overflow-wrap:anywhere;scroll-margin-top:76px}
  h4{font-size:var(--text-md)}
  h5{font-size:var(--text-xs)}
  p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .limit{color:var(--amber)}
  dl{display:flex;flex-wrap:wrap;gap:8px 28px;margin:0;font-size:var(--text-xs)}
  dl div{min-width:0}
  dt{color:var(--muted)}
  dd{display:grid;gap:2px;margin:2px 0 0;overflow-wrap:anywhere}
  .count{font-variant-numeric:tabular-nums}
  ul{display:grid;margin:0;padding:0;list-style:none;font-size:var(--text-xs)}
  li{display:flex;flex-wrap:wrap;gap:2px 14px;min-width:0;padding:6px 0;border-top:1px solid var(--border)}
  li code{min-width:0;overflow-wrap:anywhere}
  li span{min-width:0;color:var(--muted);overflow-wrap:anywhere}
</style>
