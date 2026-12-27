<script lang="ts">
  import { tick } from 'svelte';
  import type { CaseRecord } from '#lib/cases.ts';
  import { CASE_ACTIVITY_TYPES, caseActivity, orderedCaseActivity, type CaseActivityType } from '#lib/analysis/case-activity.ts';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import Pagination from './Pagination.svelte';

  let { record, inspectCheckpoint, inspectNote }: {
    record: CaseRecord;
    inspectCheckpoint: (origin: HTMLElement, id: string) => void;
    inspectNote: (origin: HTMLElement, id: string) => void;
  } = $props();
  const pageSize = 12;
  let kind = $state<CaseActivityType | 'All' | 'Follow-up'>('All');
  let order = $state('latest');
  let requestedPage = $state(1);
  let status = $state<HTMLParagraphElement>();
  const activity = $derived(caseActivity(record));
  const rows = $derived(orderedCaseActivity(kind==='Follow-up'?activity.events.filter(e=>e.followup):activity.events, kind==='Follow-up'?'All':kind, order === 'oldest'));
  const pageCount = $derived(Math.max(1, Math.ceil(rows.length / pageSize)));
  const currentPage = $derived(Math.min(requestedPage, pageCount));
  const start = $derived((currentPage - 1) * pageSize);
  const visible = $derived(rows.slice(start, start + pageSize));

  async function setPage(next: number) {
    requestedPage = next;
    await tick();
    status?.focus({ preventScroll: true });
    status?.scrollIntoView({ block: 'start' });
  }
</script>

<section class="activity" aria-label="Case activity">
  <header>
    <h3>Case activity</h3>
    <label>Event type<select bind:value={kind} onchange={() => requestedPage = 1}>
      <option value="All">All events</option><option value="Follow-up">Monitoring · questions and outcome reviews</option>
      {#each CASE_ACTIVITY_TYPES as item}<option value={item}>{item}</option>{/each}
    </select></label>
    <label>Activity order<select bind:value={order} onchange={() => requestedPage = 1}>
      <option value="latest">Newest first</option><option value="oldest">Oldest first</option>
    </select></label>
  </header>
  <details>
    <summary>What the feed includes{activity.limitations.length ? ' · incomplete response history' : ''}</summary>
    <p>Captures use observation time, not save time. Tied events have no implied order. Undated entries appear last.</p>
    <p>Snapshots, pins, sightings and file references sit alongside notes, decisions, current assertions, manual steps and response events. Repeated snapshots show the last observation and the first known time. Older imports may use a Case timestamp where an entry lacked its own.</p>
    <p>Text previews may be shortened or withheld. Review the original section for full context. A provider report or closure does not establish an observed effect. This is not a complete audit log.</p>
    {#if activity.limitations.length}<ul>{#each activity.limitations as text}<li>{text}</li>{/each}</ul>{/if}
  </details>
  <p role="status" tabindex="-1" bind:this={status}>{#if rows.length}{kind} · showing {start + 1}–{start + visible.length} of {rows.length} retained {rows.length === 1 ? 'event' : 'events'}.{:else if activity.events.length}No retained events match this filter.{:else}No activity records to show for this Case.{/if}</p>
  <ol class="evidence-path" aria-label="Retained Case events" start={start + 1}>
    {#each visible as item, index}
      {const day = $derived(item.at?.slice(0,10) ?? '')}
      {const prior = $derived(visible[index-1])}
      <li data-kind={item.type} class={{related:prior && prior.type===item.type && day && day===prior.at?.slice(0,10)}}>
        {#if !prior || day!==(prior.at?.slice(0,10) ?? '')}<h4>{day ? day+' UTC' : 'Undated'}</h4>{/if}
        <div class="when"><span>{item.type}</span>{item.clock}: <EvidenceTimestamp value={item.at} copyable={false} /></div>
        <strong>{item.title}</strong>
        <p>{item.detail}</p>
        {#if item.snapshotId}
          <button class="btn small" type="button" onclick={event => inspectCheckpoint(event.currentTarget, item.snapshotId!)}>Inspect {item.title.toLowerCase()}</button>
        {:else if item.noteId}
          <button class="btn small" type="button" onclick={event => inspectNote(event.currentTarget, item.noteId!)}>Read full note<span class="sr-only"> for event {start + index + 1}</span></button>
        {/if}
      </li>
    {/each}
  </ol>
  <Pagination {pageCount} {currentPage} {setPage} ariaLabel="Case activity pages" pageInputLabel="Case activity page number" />
</section>

<style>
  .activity { min-width:0; font-size:var(--text-sm); overflow-wrap:anywhere; }
  header, .when { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px 12px; }
  h3 { flex:1 1 11rem; margin:0; font-size:var(--text-md); }
  p, details, .when { color:var(--muted); font-size:var(--text-xs); line-height:1.55; }
  p { margin:4px 0; }
  summary { min-height:40px; cursor:pointer; align-content:center; color:var(--text); }
  label { display:flex; align-items:center; min-width:0; flex-wrap:wrap; gap:6px; font-size:var(--text-xs); }
  select { max-width:100%; min-width:0; min-height:44px; font-size:inherit; }
  ol { list-style:none; margin:14px 0 0; padding:0; --track-node:12px; }
  ol li { min-width:0; padding:0 0 16px var(--track-indent); }
  button { min-height:44px; }
  .when { margin-bottom:5px; font-variant-numeric:tabular-nums; gap:3px 6px; }
  .when span { margin-inline-end:4px; padding:2px 8px; background:var(--selection-surface); color:var(--text); font-weight:650; border-radius:var(--radius-sm); }
  header {gap:6px 10px;align-items:end}
  label{display:grid;flex:1 1 8rem;gap:2px;color:var(--muted)}
  ol li{padding-bottom:10px}
  .when span{background:none;padding:0;color:var(--text)}
  .when{margin-bottom:2px;border-top:1px solid var(--border);padding-top:6px}
  .activity li button{border:0;border-radius:0;background:transparent;color:var(--interface-accent);padding:0;text-align:left}
  li p{margin:2px 0}
  .activity .evidence-path .related{margin-top:0;padding-top:6px;border-top:none}
  .activity .evidence-path h4{font:620 var(--text-sm)/1.5 var(--mono);margin-block:8px}
  .activity [data-kind=Evidence] .when span{color:var(--success)}
  .activity [data-kind=Decisions] .when span{color:var(--interface-accent)}
  .activity [data-kind=Response] .when span{color:var(--amber)}
</style>
