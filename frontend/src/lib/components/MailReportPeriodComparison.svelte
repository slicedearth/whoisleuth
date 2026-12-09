<script lang="ts">
  import { compareMailReportPeriods, type ParsedMailReport } from '#lib/analysis/mail-report-workbench.ts';
  import Pagination from './Pagination.svelte';

  let { reports }: { reports: readonly ParsedMailReport[] } = $props();
  const id = $props.id();
  const pageSize = 8;
  let earlier = $state(''), later = $state(''), page = $state(1), sourcePage = $state(1), open = $state(false);
  const comparison = $derived(open && earlier && later ? compareMailReportPeriods(reports, earlier, later) : null);
  const pageCount = $derived(comparison?.state === 'compared' ? Math.ceil(comparison.rows.length / pageSize) : 1);
  const currentPage = $derived(Math.min(page, pageCount));
  const sources = $derived(comparison?.state === 'compared' ? comparison.sources : null);
  const sourcePageCount = $derived(sources ? Math.max(1, Math.ceil(sources.rows.length / pageSize)) : 1);
  const currentSourcePage = $derived(Math.min(sourcePage, sourcePageCount));
  // null is an IP the report does not list, which is shown differently from a listed zero.
  function listed(value: { messages: number; bothFailed: number } | null) {
    return value ? `${number.format(value.messages)} message${value.messages === 1 ? '' : 's'} · ${number.format(value.bothFailed)} with both alignment checks failed` : 'Not listed in this report';
  }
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
        <label>Earlier report<select bind:value={earlier} onchange={() => { page = 1; sourcePage = 1; }}>
          <option value="">Choose an earlier report</option>
          {#each reports as report, index (report.source.digestSha256)}<option value={report.source.digestSha256}>{index + 1}. {report.source.name} · {report.kind.toUpperCase()} · {report.periodStart ?? 'Unknown date'}</option>{/each}
        </select></label>
        <label>Later report<select bind:value={later} onchange={() => { page = 1; sourcePage = 1; }}>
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
        {#if sources}
          <section class="sources" aria-labelledby={`${id}-sources`}>
            <h4 id={`${id}-sources`}>Reported messages by connecting IP</h4>
            <p>Each report's own rows, grouped by connecting IP address, with equivalent spellings joined. Alignment counts use the reports' policy-evaluated DKIM and SPF alignment, not raw authentication results. An IP not listed in a report is not a zero, and this does not identify a sender, show when a source started or stopped, explain a change or cover mail outside these two reports.</p>
            <ul aria-label="Connecting IP comparison">
              {#each sources.rows.slice((currentSourcePage - 1) * pageSize, currentSourcePage * pageSize) as row (row.ip)}
                <li><strong><code>{row.ip}</code></strong><dl><div><dt>Earlier</dt><dd>{listed(row.earlier)}</dd></div><div><dt>Later</dt><dd>{listed(row.later)}</dd></div></dl></li>
              {/each}
            </ul>
            {#if sourcePageCount > 1}<Pagination currentPage={currentSourcePage} pageCount={sourcePageCount} setPage={value => sourcePage = value} ariaLabel="Connecting IP pages" />{/if}
            {#if sources.unattributed.earlier.rows || sources.unattributed.later.rows}
              <p class="unattributed">Rows without a readable connecting IP, kept separate: earlier {sources.unattributed.earlier.rows ? listed(sources.unattributed.earlier) : 'none'} · later {sources.unattributed.later.rows ? listed(sources.unattributed.later) : 'none'}.</p>
            {/if}
          </section>
        {/if}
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
  .sources { display: grid; gap: 8px; min-width: 0; padding-top: 8px; border-top: 1px solid var(--border); }
  .sources h4 { margin: 0; font-size: var(--text-sm); }
  code { overflow-wrap: anywhere; }
  @media (max-width: 480px) { .pickers, .periods, li dl { grid-template-columns: minmax(0, 1fr); } }
</style>
