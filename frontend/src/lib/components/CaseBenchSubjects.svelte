<script lang="ts">
  import { compareCaseDomains } from '#lib/analysis/related-case-order.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  import type { ConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import type { CaseRelationshipSummary } from '#lib/analysis/case-relationships.ts';
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import { caseExcerpt } from '#lib/analysis/case-activity.ts';
  import { deriveTimeline, evidenceSourceLabel } from '#lib/analysis/evidence-display.ts';
  import { caseNumber } from '../../../../packages/cases/case-workflow-metadata.mts';
  import { statusLabel } from '../../../../packages/cases/case-record-decisions.mts';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import Pagination from './Pagination.svelte';

  let { record, records, references, relationships, inspectCheckpoint }: {
    record: CaseRecord;
    records: CaseRecord[];
    references: ConsoleReferenceView;
    relationships: CaseRelationshipSummary;
    inspectCheckpoint: (origin: HTMLElement, id: string) => void;
  } = $props();
  const size = 10;
  let search = $state('');
  let page = $state(1);
  const snapshots = $derived(deriveTimeline(record.evidenceHistory));
  const visits = $derived(references.visits.filter(item => item.kind === 'case').reverse());
  const groups = $derived(relationships.groups.filter(group => group.cases.some(item => item.id === record.id)));
  const subjects = $derived.by(() => {
    const shared = new Map<string, string[]>();
    for (const group of groups) {
      for (const item of group.cases) shared.set(item.id, [...shared.get(item.id) ?? [], group.label]);
    }
    return records.filter(item => item.id !== record.id).map(item => {
      const visit = visits.findIndex(entry => entry.caseId === item.id);
      const reasons = item.domain === record.domain ? ['Same domain, separate Case'] : shared.get(item.id) ?? [];
      return { item, reasons, visit, priority: reasons.length ? -1 : visit >= 0 ? visit : visits.length };
    }).sort((a, b) => a.priority - b.priority || (a.priority === -1 ? compareCaseDomains(a.item, b.item) : 0));
  });
  const query = $derived(search.trim().toLowerCase());
  const filtered = $derived(subjects.filter(({ item }) => !query ||
    [item.domain, caseNumber(item.id), item.title ?? ''].some(text => text.toLowerCase().includes(query))));
  const pageCount = $derived(Math.max(1, Math.ceil(filtered.length / size)));
  const currentPage = $derived(Math.min(page, pageCount));
</script>

<h2>Subjects</h2>
<strong>{record.domain}</strong>
<p>Case …{caseNumber(record.id).slice(-8)}</p>
{#if snapshots.length}
  <h3>Retained snapshots · {snapshots.length}</h3>
  {#each snapshots as entry (entry.snapshot.id)}
    {const snapshot = $derived(entry.snapshot)}
    <button type="button" onclick={event => inspectCheckpoint(event.currentTarget, snapshot.id)}>
      <strong>#{entry.displayIndex} · {evidenceSourceLabel(snapshot.source)}</strong>
      {#if references.checkpoints.some(pin => pin.caseId === record.id && pin.snapshotId === snapshot.id)}
        <span class="pinned">Pinned in tab</span>
      {/if}
      {#if snapshot.inputHostname}<span>Submitted: {snapshot.inputHostname}</span>{/if}
      {#if snapshot.observationHostname}<span>Observed host: {snapshot.observationHostname}</span>{/if}
      <span>{entry.hasRepeatedObservation ? 'Last observed' : 'Captured'} <EvidenceTimestamp value={snapshot.capturedAt} copyable={false} /></span>
    </button>
  {/each}
{:else}
  <p>No retained snapshots in this Case.</p>
{/if}
{#if subjects.length}
  <h3>Switch Case</h3>
  <p>Shared evidence first, then recent visits. Neither proves a common owner.</p>
  {#if relationships.truncated}<p>Partial comparison. Not every Case or match is represented.</p>{/if}
  <label>Find another Case<input type="search" bind:value={search} oninput={() => page = 1} maxlength="120" autocomplete="off" /></label>
  <p role="status">Other Cases · {filtered.length} of {subjects.length}</p>
  {#each filtered.slice((currentPage - 1) * size, currentPage * size) as row (row.item.id)}
    <a href={caseWorkspaceHref(row.item.id, 'evidence')}>
      <strong>{row.item.domain}</strong>
      {#if row.item.title}<span>{caseExcerpt(row.item.title)}</span>{/if}
      <span title={caseNumber(row.item.id)}>Case …{caseNumber(row.item.id).slice(-8)} · {statusLabel(row.item.status)}</span>
      {#each row.reasons as reason}<span class="match">{reason}</span>{/each}
      {#if row.visit >= 0}<span>Visited in tab</span>{/if}
    </a>
  {/each}
  <Pagination {currentPage} {pageCount} setPage={value => page = value} ariaLabel="Other Case pages" />
{:else}
  <p>No other Cases in this workspace.</p>
{/if}

<style>
  h2, h3, p { margin:0 0 8px; }
  h2 { font-size:var(--text-md); }
  h3 { margin-top:20px; font-size:var(--text-sm); }
  button, a { display:grid; gap:4px; text-align:start; width:100%; min-height:44px; padding:10px 5px; color:var(--text); background:none; border:0; border-bottom:1px solid var(--border); text-decoration:none; font:inherit; overflow-wrap:anywhere; cursor:pointer; }
  button:hover, a:hover { background:var(--panel-raised); }
  button strong, a strong { color:var(--interface-accent); }
  button:hover strong, a:hover strong { text-decoration:underline; }
  button span, a span, p { color:var(--muted); }
  .match, .pinned { width:fit-content; color:var(--text); background:var(--selection-surface); padding:2px 6px; border-radius:var(--radius-sm); }
  label { display:grid; gap:4px; margin-block:14px 6px; }
  input { width:100%; min-width:0; min-height:44px; }
  button :global(.evidence-timestamp time) { display:inline-block; max-width:100%; text-wrap:balance }
</style>
