<script lang="ts">
  import { coverageLabels, watchlistRegistrationCoverage, type CoverageState } from '#lib/analysis/watchlist-registration-coverage.ts';
  import type { Watchlists } from '#lib/watchlists.ts';
  import Pagination from './Pagination.svelte';

  let { watchlists, refreshing, formatDate, inspect, rescan }: {
    watchlists: Watchlists;
    refreshing: boolean;
    formatDate: (value: string | null) => string;
    inspect: (name: string, domain: string) => void;
    rescan: (name: string, domains: string[]) => void;
  } = $props();

  const pageSize = 20;
  let asOf = $state<number | null>(null);
  let days = $state(7);
  let list = $state('');
  let filter = $state<'gaps' | 'all' | CoverageState>('gaps');
  let search = $state('');
  let page = $state(1);
  const report = $derived(asOf === null || refreshing ? null : watchlistRegistrationCoverage(watchlists, days, asOf));
  const scoped = $derived((report?.rows ?? []).filter(row => !list || row.name === list));
  const recent = $derived(scoped.filter(row => row.state === 'recent').length);
  const needle = $derived(search.trim().toLowerCase());
  const matches = $derived(scoped.filter(row => row.domain.includes(needle) &&
    (filter === 'all' || (filter === 'gaps' ? row.state !== 'recent' : row.state === filter))));
  const pageCount = $derived(Math.max(1, Math.ceil(matches.length / pageSize)));
  const currentPage = $derived(Math.min(pageCount, page));
  const shown = $derived(matches.slice((currentPage - 1) * pageSize, currentPage * pageSize));
  const source = $derived(shown[0]?.name);
  const oneList = $derived(source && shown.every(row => row.name === source));

  function refresh() {
    page = 1;
    asOf = Date.now();
  }
</script>

<section aria-label="Registration coverage by member" class="coverage">
  <button type="button" class="btn" aria-expanded={asOf !== null} onclick={() => { if (asOf === null) refresh(); else asOf = null; }}>
    {asOf === null ? 'Review registration coverage' : 'Close coverage review'}
  </button>
  {#if asOf !== null}
    {#if report}
      <div class="report card">
        <div class="top">
          <h2>Registration coverage</h2>
          <button type="button" class="btn small" onclick={refresh}>Use current time</button>
        </div>
        <div>
          <p><strong>Conclusive registration results:</strong> {recent.toLocaleString()} of {scoped.length.toLocaleString()} active {scoped.length === 1 ? 'membership' : 'memberships'}.</p>
          <small>{formatDate(report.start)} to {formatDate(report.end)}. Each list counts separately.</small>
        </div>
        {#if report.paused.length}<p class="limit">Paused for recovery and excluded: {report.paused.join(', ')}.</p>{/if}
        <div class="filters">
          <label>Window
            <select bind:value={days} onchange={() => page = 1}>
              {#each [1, 7, 30, 90] as length}<option value={length}>{length === 1 ? '24 hours' : length + ' days'}</option>{/each}
            </select>
          </label>
          <label>Watchlist
            <select bind:value={list} onchange={() => page = 1}>
              <option value="">All active lists</option>
              {#each Object.entries(watchlists) as [name, entry] (name)}
                {#if !entry.membershipRecovery}<option value={name}>{name}</option>{/if}
              {/each}
            </select>
          </label>
          <label>Evidence
            <select bind:value={filter} onchange={() => page = 1}>
              <option value="gaps">Coverage gaps</option>
              <option value="all">All results</option>
              {#each Object.entries(coverageLabels) as [id, label]}<option value={id}>{label}</option>{/each}
            </select>
          </label>
          <label>Find a domain<input type="search" maxlength="253" bind:value={search} oninput={() => page = 1}></label>
        </div>
        <div class="top">
          <p role="status">{matches.length ? `${matches.length.toLocaleString()} matching ${matches.length === 1 ? 'membership' : 'memberships'}` : 'No memberships match these filters.'}</p>
          {#if oneList && source}
            <button type="button" class="btn small" onclick={() => rescan(source!, shown.map(row => row.domain))}>Review page in Bulk ({shown.length})</button>
          {:else if shown.length}
            <small>Choose one list to review this page in Bulk.</small>
          {/if}
        </div>
        {#if shown.length}
          <ul aria-label="Registration results by membership">
            {#each shown as row (JSON.stringify([row.name, row.domain]))}
              <li>
                <div>
                  <button type="button" class="text-link" onclick={() => inspect(row.name, row.domain)}
                    aria-label="Open history for {row.domain} in {row.name}">{row.domain}</button>
                  <small>{row.name}</small>
                </div>
                <div>{coverageLabels[row.state]}
                  {#if row.observedAt}<small>{formatDate(row.observedAt)}</small>{/if}
                </div>
              </li>
            {/each}
          </ul>
          <Pagination {currentPage} {pageCount} setPage={value => page = value} ariaLabel="Coverage pages" />
        {/if}
      </div>
    {:else}<p role="status">Refreshing saved lists…</p>{/if}
  {/if}
</section>

<style>
  .coverage { margin-block-end: 12px; }
  .report { margin-top: 12px; padding: var(--card-pad); display: grid; gap: 14px; overflow-wrap: anywhere; }
  h2, p, ul { margin: 0; }
  .top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
  .filters { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 12px; }
  label { display: grid; gap: 4px; font-size: var(--text-xs); font-weight: 600; min-width: 0; }
  input, select { min-width: 0; width: 100%; font-size: var(--text-base, 1rem); }
  ul { list-style: none; padding: 0; }
  li { padding-block: 10px; border-top: 1px solid var(--border); display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 16px; }
  .text-link { text-align: start; font: 600 var(--text-sm) var(--mono); white-space: normal; overflow-wrap: anywhere; }
  p, li { font-size: var(--text-sm); }
  small { display: block; font-size: var(--text-xs); color: var(--muted); }
  .limit { font-weight: 600; }
  @container monitor-desk (max-width: 36rem) { li { grid-template-columns: minmax(0, 1fr); } }
</style>
