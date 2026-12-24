<script lang="ts">
  import { tick } from 'svelte';
  import { compareMailReportPeriods, type MailPeriodSource, type ParsedMailReport } from '#lib/analysis/mail-report-workbench.ts';
  import { canonicalIpAddress } from '../../../../packages/contracts/ip-address.mts';
  import Pagination from './Pagination.svelte';

  let { reports }: { reports: readonly ParsedMailReport[] } = $props();
  const id = $props.id();
  const pageSize = 8;
  // Matched TLS policies list at most this many failure types each; the rest are counted, not shown.
  const MAX_SHOWN_FAILURE_TYPES = 25;
  let earlier = $state(''), later = $state(''), page = $state(1), sourcePage = $state(1), open = $state(false);
  // The connecting-IP breakdown canonicalises every retained row of both reports, so it is built only on request.
  let sourcesRequested = $state(false), ipQuery = $state(''), ipView = $state<'all' | 'earlier_only' | 'later_only'>('all');
  let sourcesHeading = $state<HTMLElement>();
  const comparison = $derived(open && earlier && later ? compareMailReportPeriods(reports, earlier, later) : null);
  const pageCount = $derived(comparison?.state === 'compared' ? Math.ceil(comparison.rows.length / pageSize) : 1);
  const currentPage = $derived(Math.min(page, pageCount));
  const breakdownAvailable = $derived(comparison?.state === 'compared' && comparison.kind === 'dmarc');
  const sourceComparison = $derived(breakdownAvailable && sourcesRequested ? compareMailReportPeriods(reports, earlier, later, { connectingIps: true }) : null);
  const sources = $derived(sourceComparison?.state === 'compared' ? sourceComparison.sources : null);
  // Search and view filter the rows already built; they never reread, reparse or regroup the reports.
  const onlyEarlier = $derived(sources ? sources.rows.filter(row => row.later === null).length : 0);
  const onlyLater = $derived(sources ? sources.rows.filter(row => row.earlier === null).length : 0);
  const ipSearch = $derived.by((): { state: 'none' } | { state: 'invalid' } | { state: 'valid'; ip: string } => {
    const query = ipQuery.trim();
    if (!query) return { state: 'none' };
    const ip = canonicalIpAddress(query);
    return ip ? { state: 'valid', ip } : { state: 'invalid' };
  });
  const shownSources = $derived.by((): readonly MailPeriodSource[] => {
    if (!sources || ipSearch.state === 'invalid') return [];
    // An exact search covers every listed IP, whichever view is selected.
    if (ipSearch.state === 'valid') return sources.rows.filter(row => row.ip === ipSearch.ip);
    return ipView === 'all' ? sources.rows : sources.rows.filter(row => ipView === 'earlier_only' ? row.later === null : row.earlier === null);
  });
  const sourcePageCount = $derived(Math.max(1, Math.ceil(shownSources.length / pageSize)));
  const currentSourcePage = $derived(Math.min(sourcePage, sourcePageCount));
  function changePair() { page = 1; sourcePage = 1; sourcesRequested = false; ipQuery = ''; ipView = 'all'; }
  async function requestSources() { sourcesRequested = true; await tick(); sourcesHeading?.focus(); }
  function typeCount(count: number | null, details: number) {
    if (!details) return 'No failure details in this report';
    return count === null ? 'Not listed in this report' : `${number.format(count)} failed session${count === 1 ? '' : 's'} reported`;
  }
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

{#snippet shortenedSide(side: string, items: readonly { type: string; count: number }[], label: string)}
  <div><dt>{side}</dt><dd>{#if items.length}<ul aria-label={`${side} shortened failure type labels for ${label}`}>{#each items.slice(0, MAX_SHOWN_FAILURE_TYPES) as item, index (index)}<li><code>{item.type}…</code> · {number.format(item.count)} failed session{item.count === 1 ? '' : 's'} reported</li>{/each}</ul>{#if items.length > MAX_SHOWN_FAILURE_TYPES}{number.format(items.length - MAX_SHOWN_FAILURE_TYPES)} more are not shown.{/if}{:else}None{/if}</dd></div>
{/snippet}

<details class="period-review" bind:open>
  <summary>Compare two reporting periods</summary>
  {#if open}
    <section aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Mail reporting periods</h3>
      <p>Select one report for each period. The comparison does not combine other files or change the export.</p>
      <div class="pickers">
        <label>Earlier report<select bind:value={earlier} onchange={changePair}>
          <option value="">Choose an earlier report</option>
          {#each reports as report, index (report.source.digestSha256)}<option value={report.source.digestSha256}>{index + 1}. {report.source.name} · {report.kind.toUpperCase()} · {report.periodStart ?? 'Unknown date'}</option>{/each}
        </select></label>
        <label>Later report<select bind:value={later} onchange={changePair}>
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
            <li><strong>{row.label}</strong><dl><div><dt>Earlier</dt><dd>{outcome(row.earlier)}</dd></div><div><dt>Later</dt><dd>{outcome(row.later)}</dd></div></dl>
              {#if row.failureTypes}
                {const types = $derived(row.failureTypes)}
                {const shortenedCount = $derived(types.shortened.earlier.length + types.shortened.later.length)}
                <details class="types">
                  <summary>Failure types<span class="sr-only">{' '}for {row.label}</span> · {types.types.length} listed{shortenedCount ? ` · ${shortenedCount} not compared` : ''}</summary>
                  <p>Counts come from each report's failure details, not its summary totals. They are shown as reported, are not added together as distinct sessions and need not match the failed-session total. The policies are matched by domain and type only; the published policy can differ between periods, and a failure type does not establish a cause.</p>
                  {#if types.earlierPartial || types.laterPartial}<p>Some failure details in {types.earlierPartial && types.laterPartial ? 'both reports' : types.earlierPartial ? 'the earlier report' : 'the later report'} were not readable. Unlisted types are not counted as zero.</p>{/if}
                  {#if types.types.length}
                    <ul aria-label={`Failure types for ${row.label}`}>
                      {#each types.types.slice(0, MAX_SHOWN_FAILURE_TYPES) as item (item.type)}
                        <li><code>{item.type}</code><dl><div><dt>Earlier</dt><dd>{typeCount(item.earlier, types.earlierDetails)}</dd></div><div><dt>Later</dt><dd>{typeCount(item.later, types.laterDetails)}</dd></div></dl></li>
                      {/each}
                    </ul>
                    {#if types.types.length > MAX_SHOWN_FAILURE_TYPES}<p>{number.format(types.types.length - MAX_SHOWN_FAILURE_TYPES)} more failure types are not shown.</p>{/if}
                  {:else if !shortenedCount}<p>No readable failure types were retained for this policy.</p>{/if}
                  {#if shortenedCount}
                    <div class="shortened">
                      <p>Some type labels reached the retained length limit and may have been shortened. Different reported types can share a shortened label, so these counts are not compared across periods. They are not absent or zero.</p>
                      <dl>
                        {@render shortenedSide('Earlier', types.shortened.earlier, row.label)}
                        {@render shortenedSide('Later', types.shortened.later, row.label)}
                      </dl>
                    </div>
                  {/if}
                </details>
              {/if}
            </li>
          {/each}
        </ul>
        {#if pageCount > 1}<Pagination {currentPage} {pageCount} setPage={value => page = value} ariaLabel="Mail outcome pages" />{/if}
        <p>Rates use the reported totals for each period, which can differ in length or coverage. They do not establish a cause or verify the reporter.</p>
        {#if breakdownAvailable}
          <section class="sources" aria-labelledby={`${id}-sources`}>
            <h4 id={`${id}-sources`} bind:this={sourcesHeading} tabindex="-1">Reported messages by connecting IP</h4>
            <p>Each report's own rows, grouped by connecting IP address, with equivalent spellings joined. Alignment counts use the reports' policy-evaluated DKIM and SPF alignment, not raw authentication results. An IP not listed in a report is not a zero, and this does not identify a sender, show when a source started or stopped, explain a change or cover mail outside these two reports.</p>
            {#if !sources}
              <button type="button" class="btn small" onclick={() => void requestSources()}>Show connecting IP breakdown</button>
            {:else}
              <div class="ip-tools">
                <div class="field"><label for={`${id}-ip-search`}>Find an exact IPv4 or IPv6 address</label><input id={`${id}-ip-search`} type="search" bind:value={ipQuery} oninput={() => { sourcePage = 1; }} maxlength="96" autocomplete="off" spellcheck="false" placeholder="192.0.2.1 or 2001:db8::1"></div>
                <div class="field"><label for={`${id}-ip-view`}>Connecting IPs</label><select id={`${id}-ip-view`} bind:value={ipView} onchange={() => { sourcePage = 1; }} disabled={ipSearch.state !== 'none'}>
                  <option value="all">All listed ({number.format(sources.rows.length)})</option>
                  <option value="earlier_only">Listed only in the earlier report ({number.format(onlyEarlier)})</option>
                  <option value="later_only">Listed only in the later report ({number.format(onlyLater)})</option>
                </select></div>
              </div>
              <p role="status">{#if ipSearch.state === 'invalid'}Enter a complete IPv4 or IPv6 address to search.{:else if ipSearch.state === 'valid' && !shownSources.length}<code>{ipSearch.ip}</code> is not listed in either report.{:else if ipSearch.state === 'valid'}Showing <code>{ipSearch.ip}</code> from {number.format(sources.rows.length)} listed connecting IPs.{:else}Showing {number.format(shownSources.length)} of {number.format(sources.rows.length)} listed connecting IPs.{/if}</p>
              {#if shownSources.length}
                <ul aria-label="Connecting IP comparison">
                  {#each shownSources.slice((currentSourcePage - 1) * pageSize, currentSourcePage * pageSize) as row (row.ip)}
                    <li><strong><code>{row.ip}</code></strong><dl><div><dt>Earlier</dt><dd>{listed(row.earlier)}</dd></div><div><dt>Later</dt><dd>{listed(row.later)}</dd></div></dl></li>
                  {/each}
                </ul>
              {/if}
              {#if sourcePageCount > 1}<Pagination currentPage={currentSourcePage} pageCount={sourcePageCount} setPage={value => sourcePage = value} ariaLabel="Connecting IP pages" />{/if}
              {#if sources.unattributed.earlier.rows || sources.unattributed.later.rows}
                <p class="unattributed">Rows without a readable connecting IP, kept separate: earlier {sources.unattributed.earlier.rows ? listed(sources.unattributed.earlier) : 'none'} · later {sources.unattributed.later.rows ? listed(sources.unattributed.later) : 'none'}.</p>
              {/if}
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
  label, .field { display: grid; gap: 4px; min-width: 0; }
  select { width: 100%; min-width: 0; }
  ul { display: grid; gap: 8px; list-style: none; padding: 0; }
  li { padding: 8px 0; border-top: 1px solid var(--border); }
  dt, p { color: var(--muted); font-size: var(--text-sm); }
  .sources { display: grid; gap: 8px; min-width: 0; padding-top: 8px; border-top: 1px solid var(--border); }
  .sources h4 { margin: 0; font-size: var(--text-sm); }
  .sources h4:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .sources .btn { justify-self: start; }
  .ip-tools { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .ip-tools input { width: 100%; min-width: 0; }
  .types { min-width: 0; margin-top: 6px; }
  .types summary { min-height: 44px; font-weight: 600; font-size: var(--text-sm); }
  .types ul { margin-top: 6px; }
  .shortened { display: grid; gap: 6px; min-width: 0; padding-top: 6px; border-top: 1px solid var(--border); }
  .shortened li { padding: 4px 0; border-top: 0; }
  code { overflow-wrap: anywhere; }
  @media (max-width: 480px) { .pickers, .periods, li dl, .ip-tools { grid-template-columns: minmax(0, 1fr); } }
</style>
