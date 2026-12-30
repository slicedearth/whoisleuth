<script lang="ts">
  import type { CaseRecord } from '#lib/cases.ts';
  import { buildCaseIncidentCoverage } from '../../../../packages/cases/case-object-coverage.mts';
  import { buildCaseExposureRows, caseExposureObjectKey } from '../../../../packages/cases/case-exposure-review.mts';
  import type { IncidentStage } from '../../../../packages/investigation/incident-sequence-review.mts';
  import { caseResponseObjectNotes } from '../../../../packages/cases/case-response-object.mts';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  import Pagination from './Pagination.svelte';
  import { incidentStageAfterReview } from '../../../../packages/investigation/incident-sequence-review.mts';

  let { record, stages, reviewedAt }: { record: CaseRecord; stages: readonly IncidentStage[]; reviewedAt?: string } = $props();
  const id = $props.id();
  let selections = $state.raw(new Map<string, string>());
  let page = $state(1);
  const objects = $derived(buildCaseIncidentCoverage(record));
  const note = $derived(caseResponseObjectNotes(record));
  const rows = $derived(buildCaseExposureRows(stages, objects, selections));
  const PAGE_SIZE = 10;
  const label = (value: string) => value.replaceAll('_', ' ');
  function select(stage: string, target: string) {
    const next = new Map(selections);
    if (target) next.set(stage, target);
    else next.delete(stage);
    selections = next;
  }
</script>

<section aria-labelledby={`${id}-title`} class="exposure">
  <h4 id={`${id}-title`}>What can customers still encounter?</h4>
  <p>Link each incident stage to an exact Case object if known. The links are for this review only. Stage order is not proof of navigation; the latest saved recheck is not a live check.</p>
  {#if !objects.length}<p>No exact response objects are retained. The stage evidence is still available below.</p>{/if}
  <ol start={(page - 1) * PAGE_SIZE + 1}>
    {#each rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) as row, index (row.stage.id)}
      <li>
        <strong>{label(row.stage.kind)} · {label(row.stage.basis)}</strong>
        <p>{row.stage.description}</p>
        {#if reviewedAt && incidentStageAfterReview(row.stage, reviewedAt)}<p>After the review time. This stage has not been established as of the review.</p>{/if}
        <p class="source">{row.stage.source} · Source: {row.stage.completeness} · <EvidenceTimestamp value={row.stage.occurredAt} label="stage observation" unavailable="Stage time unknown" /></p>
        {#if objects.length}
          <label>Exact response object for stage {(page - 1) * PAGE_SIZE + index + 1}
            <select value={row.object ? caseExposureObjectKey(row.object) : ''} onchange={event => select(row.stage.id, event.currentTarget.value)}>
              <option value="">Not linked</option>
              {#each objects as object (caseExposureObjectKey(object))}
                <option value={caseExposureObjectKey(object)}>{label(object.responseObject.kind)} · {object.responseObject.identifier}{note(object.responseObject)}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if row.selectionUnavailable}
          <p role="status">The previously selected object is no longer available. Choose an exact object again.</p>
        {:else if row.object}
          <p><strong>Linked object:</strong> <code>{row.object.responseObject.identifier}</code></p>
          <dl>
            <div><dt>Recorded response</dt><dd>
              {#if row.responseEvents.length}
                <EvidenceTimestamp value={row.respondedAt} label="response time" unavailable="Response time unknown" />
                <ul>{#each row.responseEvents as event}<li>{label(event.outcome ?? event.state)} · {label(event.sourceClass)}</li>{/each}</ul>
              {:else}No attributed response recorded for this object.{/if}
            </dd></div>
            <div><dt>Last saved recheck</dt><dd>
              {#if row.rechecks.length}
                <EvidenceTimestamp value={row.recheckedAt} label="recheck time" unavailable="Recheck time unknown" />
                {#if row.object.observationCoverage === 'ambiguous'}<p>Same-time rechecks disagree. Current exposure is unresolved.</p>{/if}
                <ul>{#each row.rechecks as recheck}
                  <li>{label(recheck.state)} · {recheck.completeness} coverage{recheck.objectOutcome ? ` · ${label(recheck.objectOutcome)}` : ''}
                    <p class="source">{recheck.source} · {label(recheck.sourceClass)}</p>
                    {#if recheck.limitations.length}<p class="source">{recheck.limitations.join('; ')}</p>{/if}
                  </li>
                {/each}</ul>
              {:else}Not rechecked for this exact object.{/if}
            </dd></div>
          </dl>
        {/if}
      </li>
    {/each}
  </ol>
  <Pagination currentPage={page} pageCount={Math.ceil(rows.length / PAGE_SIZE)} setPage={next => page = next} ariaLabel="Customer exposure stages" />
</section>

<style>
  .exposure{display:grid;gap:10px;min-width:0;padding:var(--card-pad);border:1px solid var(--border);border-radius:var(--radius-sm)}
  h4,p,dl,dd{margin:0}p,li,dd{overflow-wrap:anywhere}p,dt,dd,label{font-size:var(--text-xs)}
  .source{color:var(--muted)}ol{display:grid;gap:12px;margin:0;padding-inline-start:22px}
  ol>li>*+*{margin-top:6px}ol>li+li{padding-top:10px;border-top:1px solid var(--border)}
  label{display:grid;gap:4px;min-width:0}select{width:100%;min-width:0;min-height:44px}
  dl{display:grid;gap:8px;grid-template-columns:repeat(2,minmax(0,1fr))}
  dt{font-weight:700}dd ul{padding-inline-start:18px;margin:2px 0}
  @media(max-width:650px){dl{grid-template-columns:1fr}}
</style>
