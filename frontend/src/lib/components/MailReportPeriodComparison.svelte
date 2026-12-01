<script lang="ts">
  import { compareMailReportPeriods, type ParsedMailReport } from '#lib/analysis/mail-report-workbench.ts';
  import Pagination from './Pagination.svelte';

  let { reports }: { reports: readonly ParsedMailReport[] } = $props();
  const id = $props.id();
  const pageSize = 8;
  let earlier = $state(''), later = $state(''), page = $state(1), open = $state(false);
  const comparison = $derived(open && earlier && later ? compareMailReportPeriods(reports, earlier, later) : null);
  const pageCount = $derived(comparison?.state === 'compared' ? Math.ceil(comparison.rows.length / pageSize) : 1);
  const currentPage = $derived(Math.min(page, pageCount));
  const reasons = {
    selection: 'Choose two different reports.',
    scope: 'Choose the same report kind, reporting organisation and policy domain scope.',
    period: 'Both files need a complete reporting period.',
    overlap: 'These periods overlap. The same messages or sessions could appear in both.',
    order: 'Select the older report as the earlier period.',
    incomplete: 'At least one report is incomplete or lacks an exact report identity.',
    copies: 'A conflicting or incomparable copy prevents comparison.',
    policies: 'Both TLS reports need the same unambiguous domain and policy-type pairs.',
  };
  const number = new Intl.NumberFormat('en-AU');
  const percent = new Intl.NumberFormat('en-AU', { style: 'percent', maximumFractionDigits: 1 });
  function outcome(value: { count: number; total: number }) {
    return `${number.format(value.count)} of ${number.format(value.total)} · ${value.total ? percent.format(value.count / value.total) : 'rate unavailable'}`;
  }
</script>

<details class="period-review" bind:open>
  <summary>Compare two reporting periods</summary>
  {#if open}
    <section aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Mail reporting periods</h3>
      <p>Select one report for each period. The comparison does not combine other files or change the export.</p>
      <div class="pickers">
        <label>Earlier report<select bind:value={earlier} onchange={() => { page = 1; }}>
          <option value="">Choose an earlier report</option>
          {#each reports as report, index (report.source.digestSha256)}<option value={report.source.digestSha256}>{index + 1}. {report.source.name} · {report.kind.toUpperCase()} · {report.periodStart ?? 'Unknown date'}</option>{/each}
        </select></label>
        <label>Later report<select bind:value={later} onchange={() => { page = 1; }}>
          <option value="">Choose a later report</option>
          {#each reports as report, index (report.source.digestSha256)}<option value={report.source.digestSha256}>{index + 1}. {report.source.name} · {report.kind.toUpperCase()} · {report.periodStart ?? 'Unknown date'}</option>{/each}
        </select></label>
      </div>
      {#if comparison?.state === 'incomparable'}<p role="status">Not comparable. {reasons[comparison.reason]}</p>
      {:else if comparison?.state === 'compared'}
        <p role="status">Two non-overlapping periods reported by {comparison.organization}{comparison.scope.length === 1 ? ` for ${comparison.scope[0]}` : ''}.</p>
        <dl class="periods">
          <div><dt>Earlier period</dt><dd>{comparison.earlier.start} to {comparison.earlier.end}</dd></div>
          <div><dt>Later period</dt><dd>{comparison.later.start} to {comparison.later.end}</dd></div>
        </dl>
        <ul aria-label="Reported outcome comparison">
          {#each comparison.rows.slice((currentPage - 1) * pageSize, currentPage * pageSize) as row (row.id)}
            <li><strong>{row.label}</strong><dl><div><dt>Earlier</dt><dd>{outcome(row.earlier)}</dd></div><div><dt>Later</dt><dd>{outcome(row.later)}</dd></div></dl></li>
          {/each}
        </ul>
        {#if pageCount > 1}<Pagination {currentPage} {pageCount} setPage={value => page = value} ariaLabel="Mail outcome pages" />{/if}
        <p>Rates use the reported totals for each period, which can differ in length or coverage. They do not establish a cause or verify the reporter.</p>
      {/if}
    </section>
  {/if}
</details>

<style>
  .period-review { margin-block: 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px 12px; min-width: 0; }
  summary { min-height: 44px; align-content: center; cursor: pointer; font-weight: 650; }
  section { display: grid; gap: 8px; overflow-wrap: anywhere; }
  p, h3, ul, dl, dd { margin: 0; }
  .pickers, dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  label { display: grid; gap: 4px; min-width: 0; }
  select { width: 100%; min-width: 0; }
  ul { display: grid; gap: 8px; list-style: none; padding: 0; }
  li { padding: 8px 0; border-top: 1px solid var(--border); }
  dt, p { color: var(--muted); font-size: var(--text-sm); }
  @media (max-width: 480px) { .pickers, .periods { grid-template-columns: minmax(0, 1fr); } }
</style>
