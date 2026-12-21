<script lang="ts">
  import { CASE_VIEW_SORTS, MAX_CASE_VIEW_SEARCH_LENGTH, type CaseViewFilters } from '../../../../packages/contracts/case-views-contract.mts';
  type Option = { value: string; label: string };
  type Sort = CaseViewFilters['sort'];

  let {
    status,
    setStatus,
    disposition,
    setDisposition,
    search,
    setSearch,
    sort,
    setSort,
    statusOptions,
    dispositionOptions,
    clear,
    matchedCount,
    totalCount,
    expanded = $bindable(false),
  }: {
    expanded?: boolean;
    status: CaseViewFilters['status'];
    setStatus: (value: CaseViewFilters['status']) => void;
    disposition: CaseViewFilters['disposition'];
    setDisposition: (value: CaseViewFilters['disposition']) => void;
    search: string;
    setSearch: (value: string) => void;
    sort: Sort;
    setSort: (value: Sort) => void;
    statusOptions: readonly Option[];
    dispositionOptions: readonly Option[];
    clear: () => void;
    matchedCount: number;
    totalCount: number;
  } = $props();

  const active = $derived(Number(Boolean(status)) + Number(Boolean(disposition)));
</script>

<section class="case-filters layout-container" aria-label="Filter Cases">
  <div class="filter-grid" class:expanded>
    <label class="field search">Search<input id="case-search" value={search} oninput={(event) => setSearch(event.currentTarget.value)} maxlength={MAX_CASE_VIEW_SEARCH_LENGTH} placeholder="Title, domain, Case ID, type or tag" autocomplete="off"></label>
    <button class="btn filter-toggle" aria-expanded={expanded} aria-controls="case-filter-options" type="button"
      onclick={() => expanded = !expanded}>Filters and sort{active ? ' · ' + active + ' active' : ''}</button>
    <div id="case-filter-options" class="options">
    <label class="field">Status<select value={status} onchange={(event) => setStatus(event.currentTarget.value as CaseViewFilters['status'])}><option value="">All statuses</option>{#each statusOptions as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
    <label class="field disposition">Disposition<select value={disposition} onchange={(event) => setDisposition(event.currentTarget.value as CaseViewFilters['disposition'])}><option value="">All dispositions</option>{#each dispositionOptions as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
    <label class="field sort">Sort<select value={sort} onchange={(event) => setSort(event.currentTarget.value as Sort)}>{#each CASE_VIEW_SORTS as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
    <button class="btn" onclick={clear} disabled={!status && !disposition && !search}>Clear</button>
    </div>
  </div>
</section>
<p class="count">{matchedCount} of {totalCount} case{totalCount === 1 ? '' : 's'} shown</p>

<style>
  .options { display: contents; }
  .filter-toggle { display: none; }
  .filter-grid {
    display: grid;
    --choices: minmax(9rem,1fr) minmax(14rem,1.3fr) minmax(12rem,1fr);
    grid-template-columns: minmax(0,2fr) var(--choices) auto;
    gap: 10px;
    align-items: end;
  }
  .case-filters .field{min-width:0;font:600 var(--text-xs) var(--font-heading)}
  .case-filters :is(input,select){width:100%;min-width:0;min-height:var(--control-h)}
  .count{margin:var(--space-2) 0 0;color:var(--muted);font-size:var(--text-xs)}
  @container (width < 60rem) {
    .filter-grid { grid-template-columns: var(--choices) auto; }
    .search { grid-column: 1 / -1; }
  }
  @container (width < 43rem) {
    .filter-grid { grid-template-columns: minmax(0,1fr) auto; gap: var(--space-2); }
    .search { grid-column:auto; }
    .filter-toggle { display:inline-flex; min-height:var(--control-h); font-size:var(--text-xs); }
    .filter-toggle[aria-expanded="true"] { background:var(--selection-surface); }
    .filter-grid:not(.expanded) .options { display:none; }
    .options { display:grid; grid-column:1/-1; gap:var(--space-2); align-items:end; grid-template-columns: minmax(8.6rem,2fr) minmax(0,3fr) auto; }
    .disposition { grid-column: 2 / -1; }
    .sort { grid-column: 1 / 3; }
  }
  @container (width < 26rem) {
    .search { grid-column:1/-1; }
    .filter-toggle { justify-self:start; }
  }
  @container (width < 22.75rem) {
    .options { grid-template-columns:minmax(0,1fr) auto; }
    .options .field:not(.sort) { grid-column: 1 / -1; }
    .sort { grid-column: 1; }
  }
</style>
