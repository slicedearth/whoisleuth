<script lang="ts">
  import ComparedValue from './ComparedValue.svelte';
  import {
    bulkComparisonCategoryLabel, bulkComparisonStateInFocus, unresolvedBulkComparisonCount,
    type BulkDomainComparison, type BulkDomainComparisonFocus,
  } from '#lib/analysis/bulk-domain-comparison.ts';

  let {
    comparison,
    observationTimes,
    exportComparison,
    openSettledRow,
    focus,
    setFocus,
  }: {
    comparison: BulkDomainComparison | null;
    observationTimes: readonly (string | null)[];
    exportComparison: () => void | Promise<void>;
    /** Opens the exact compared result for one side; the link keeps its retained href. */
    openSettledRow: (event: MouseEvent, rowId: string, side: 'left' | 'right') => void;
    /** Display-only focus over the canonical comparison states, owned by the page so it survives leaving this view. */
    focus: BulkDomainComparisonFocus;
    setFocus: (value: BulkDomainComparisonFocus) => void;
  } = $props();

  const id = $props.id();
  const unresolved = $derived(comparison ? unresolvedBulkComparisonCount(comparison.counts) : 0);
  const shownRows = $derived(comparison ? comparison.rows.filter(row => bulkComparisonStateInFocus(row.state, focus)) : []);

  function assessment(value: string): string {
    return ({
      conflicting: 'Conflicting retained evidence',
      different: 'Observed values differ',
      equal: 'Observed values equal',
      missing: 'One-sided observed value',
      not_recorded: 'Not recorded in compact evidence',
      unavailable: 'Unavailable or incomplete evidence',
    } as Record<string, string>)[value] ?? 'Comparison unavailable';
  }
</script>

{#if comparison}
  <section class="comparison card" aria-labelledby="domain-comparison-title">
    <header>
      <div>
        <p class="eyebrow">Result comparison</p>
        <h2 id="domain-comparison-title" tabindex="-1">Two-domain comparison</h2>
        <p>{comparison.leftDomain} and {comparison.rightDomain} appear in the field-by-field table. Missing evidence remains different from an observed difference.</p>
        <p class="freshness" data-state={comparison.freshness.state}>
          Evidence freshness: <strong>{comparison.freshness.state}</strong>
          {#if comparison.observedAt}
            · observed <time datetime={comparison.observedAt}>{comparison.observedAt.slice(0, 10)}</time>
            {#if comparison.freshness.ageDays !== null} · {comparison.freshness.ageDays} day{comparison.freshness.ageDays === 1 ? '' : 's'} ago{/if}
          {:else}
            · no shared observation time
            {#each observationTimes as at, index}
              <br />{index === 0 ? comparison.leftDomain : comparison.rightDomain}:
              {#if at}<time datetime={at}>{at}</time>{:else}not recorded{/if}
            {/each}
          {/if}
        </p>
      </div>
      <button class="btn" type="button" onclick={exportComparison}>Export comparison</button>
    </header>
    <div class="comparison-summary" role="group" aria-label="Comparison summary">
      <span class="summary-equal"><strong>{comparison.counts.equal}</strong> equal</span>
      <span class="summary-different"><strong>{comparison.counts.different}</strong> different</span>
      <span class="summary-unavailable"><strong>{comparison.counts.missing}</strong> one-sided</span>
      <span class="summary-conflicting"><strong>{comparison.counts.conflicting}</strong> conflicting</span>
      <span class="summary-unavailable"><strong>{comparison.counts.not_recorded}</strong> not recorded</span>
      <span class="summary-unavailable"><strong>{comparison.counts.unavailable}</strong> unavailable</span>
    </div>
    <div class="focus">
      <div class="field"><label for={`${id}-focus`}>Show rows</label><select id={`${id}-focus`} value={focus} onchange={event => setFocus(event.currentTarget.value as BulkDomainComparisonFocus)}>
        <option value="all">All rows ({comparison.rows.length})</option>
        <option value="differences">Differences ({comparison.counts.different})</option>
        <option value="unresolved">Unresolved ({unresolved})</option>
      </select></div>
      <p role="status">{#if focus === 'differences' && !shownRows.length && unresolved}No row is recorded as different. That is not equivalence: {unresolved} row{unresolved === 1 ? ' is' : 's are'} unresolved.{:else if focus === 'differences' && !shownRows.length}No row is recorded as different; every row is recorded as equal.{:else if focus === 'all'}Showing all {comparison.rows.length} rows.{:else}Showing {shownRows.length} of {comparison.rows.length} rows. The export still contains every row.{/if}</p>
    </div>
    {#if shownRows.length}
    <div class="table-wrap">
      <table>
        <caption>Exact retained values, source states, and derived field deltas</caption>
        <thead><tr><th>Evidence</th><th>{comparison.leftDomain}</th><th>{comparison.rightDomain}</th><th>Delta</th></tr></thead>
        <tbody>
          {#each shownRows as row (row.id)}
            <tr data-state={row.state} class={{ different: row.state === 'different' }}>
              <th scope="row" data-label="Evidence"><span>{bulkComparisonCategoryLabel(row.category)}</span><strong>{row.label}</strong><small>{row.method}</small></th>
              <td data-label={comparison.leftDomain}>
                <span class="exact-value"><ComparedValue value={row.left} other={row.right} comparable={row.state === 'different'} /></span>
                <small>{row.source}</small>
                <small>Exact source state <code>{row.leftSourceState}</code></small>
                {#if row.leftEvidenceHref}<a class="evidence-link" href={row.leftEvidenceHref} data-comparison-opener={`${row.id}:left`} onclick={event => openSettledRow(event, row.id, 'left')}>View result row</a>{/if}
              </td>
              <td data-label={comparison.rightDomain}>
                <span class="exact-value"><ComparedValue value={row.right} other={row.left} comparable={row.state === 'different'} /></span>
                <small>{row.source}</small>
                <small>Exact source state <code>{row.rightSourceState}</code></small>
                {#if row.rightEvidenceHref}<a class="evidence-link" href={row.rightEvidenceHref} data-comparison-opener={`${row.id}:right`} onclick={event => openSettledRow(event, row.id, 'right')}>View result row</a>{/if}
              </td>
              <td data-label="Delta">
                <span class={`chip state-${row.state}`}>{assessment(row.state)}</span>
                <small>Comparison state <code>{row.state}</code></small>
                {#each row.limitations as limitation}<small>{limitation}</small>{/each}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {/if}
    <ul class="limitations">{#each comparison.limitations as limitation}<li>{limitation}</li>{/each}</ul>
  </section>
{/if}

<style>
  .comparison{margin-top:16px;padding:var(--card-pad)}
  header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
  h2,p{margin:0}h2{margin-top:4px;font:700 var(--text-lg) var(--font-heading)}h2:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  header p:not(.eyebrow){max-width:760px;margin-top:7px;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  header .freshness{font-size:var(--text-2xs);font-family:var(--mono)}
  .freshness strong{color:var(--text);text-transform:capitalize}.freshness[data-state="stale"] strong{color:var(--amber)}
  .comparison-summary{display:flex;flex-wrap:wrap;gap:7px;margin:14px 0}
  .comparison-summary span{padding:7px 9px;border:1px solid var(--border);border-radius:var(--radius-sm);color:var(--muted);font:var(--text-2xs) var(--mono)}
  .comparison-summary strong{color:var(--text);font-size:var(--text-sm)}
  .comparison-summary .summary-equal strong{color:var(--success)}
  .comparison-summary .summary-different strong{color:var(--amber)}
  .comparison-summary .summary-conflicting strong{color:var(--danger)}
  .comparison-summary .summary-unavailable{border-style:dotted}
  .focus{display:flex;flex-wrap:wrap;align-items:end;gap:8px 14px;min-width:0;margin-bottom:12px}
  .focus .field{display:grid;gap:4px;min-width:0}.focus label{color:var(--muted);font-size:var(--text-2xs)}.focus select{min-width:0;max-width:100%}
  .focus p{min-width:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .table-wrap{border:1px solid var(--border);border-radius:var(--radius-sm)}
  caption{padding:9px 10px;border-bottom:1px solid var(--border);color:var(--muted);font:650 var(--text-2xs) var(--mono);text-align:left}
  tr.different{background:rgb(var(--amber-rgb) / .035)}
  th span,th strong,th small,td small,.exact-value{display:block;overflow-wrap:anywhere}
  th span{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}
  th strong{margin-top:2px}
  th small,td small{margin-top:4px;color:var(--muted);font-size:var(--text-2xs);line-height:1.4}
  td code{color:var(--text);font-size:inherit}
  .chip{display:inline-block}
  .state-equal{border-color:color-mix(in srgb,var(--success) 45%,var(--border));color:var(--success)}
  .state-different{border-color:color-mix(in srgb,var(--amber) 45%,var(--border));color:var(--amber)}
  .state-conflicting{border-color:color-mix(in srgb,var(--danger) 45%,var(--border));color:var(--danger)}
  .state-missing,.state-not_recorded,.state-unavailable{border-color:var(--muted);border-style:dotted;color:var(--muted)}
  .evidence-link{display:inline-flex;align-items:center;margin-top:4px;color:var(--accent);font:650 var(--text-2xs) var(--mono)}
  .limitations{margin:12px 0 0;padding-left:18px;color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  @media(max-width:700px){
    header{align-items:stretch;flex-direction:column}
    header .btn{width:100%}
    .table-wrap{margin-inline:0;overflow:visible;border:0}
    table,tbody{display:block}
    thead{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    tbody{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
    tr{display:block;min-width:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
    th,td{display:block;min-width:0;padding:9px 0;border:0;overflow-wrap:anywhere}
    th{padding-top:0;padding-bottom:11px;border-bottom:1px solid var(--border)}
    td::before{content:attr(data-label);display:block;margin-bottom:5px;color:var(--muted);font:600 .62rem var(--mono);letter-spacing:.06em;text-transform:uppercase;overflow-wrap:anywhere}
    td+td{border-top:1px solid var(--border)}
    .evidence-link{min-height:44px}
    .chip{max-width:100%;white-space:normal;overflow-wrap:anywhere}
  }
</style>
