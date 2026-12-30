<script lang="ts">
  import IntelligenceIcon from './IntelligenceIcon.svelte';

  let {
    currentPage,
    pageCount,
    setPage,
    ariaLabel,
    pageInputLabel,
    onPageStart,
    announcePage = true,
  }: {
    currentPage: number;
    pageCount: number;
    setPage: (page: number) => void;
    ariaLabel: string;
    pageInputLabel?: string;
    onPageStart?: () => void;
    announcePage?: boolean;
  } = $props();
  let pageInput = $state<HTMLInputElement>();

  function goToPage(event: SubmitEvent): void {
    event.preventDefault();
    const value = pageInput?.valueAsNumber;
    if (value !== undefined && Number.isInteger(value) && value >= 1 && value <= pageCount) setPage(value);
  }
</script>

{#if pageCount > 1}
  <nav class="pagination" aria-label={ariaLabel}>
    <button
      type="button"
      class="btn small direction previous"
      aria-label="Previous"
      title="Previous page"
      aria-disabled={currentPage === 1}
      onclick={() => { if (currentPage > 1) setPage(currentPage - 1); }}
    >
      <IntelligenceIcon name="chevron-down" />
    </button>
    <span class="position">
      <span role={announcePage ? 'status' : undefined} aria-live={announcePage ? 'polite' : undefined} aria-atomic={announcePage || undefined}>Page {currentPage} of {pageCount}</span>
      {#if onPageStart}
        <button type="button" class="btn small direction" aria-label="First result on this page"
          title="First result on this page" onclick={onPageStart}>
          <IntelligenceIcon name="arrow-up" />
        </button>
      {/if}
    </span>
    <button
      type="button"
      class="btn small direction next"
      aria-label="Next"
      title="Next page"
      aria-disabled={currentPage === pageCount}
      onclick={() => { if (currentPage < pageCount) setPage(currentPage + 1); }}
    >
      <IntelligenceIcon name="chevron-down" />
    </button>
    {#if pageInputLabel}
      <form onsubmit={goToPage}>
        <label>Page<input bind:this={pageInput} aria-label={pageInputLabel} type="number" min="1" max={pageCount} step="1" required value={currentPage}></label>
        <button class="btn small" type="submit">Go</button>
      </form>
    {/if}
  </nav>
{/if}

<style>
  .pagination{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:10px;margin-block:12px}
  .pagination > span{color:var(--muted);font-size:var(--text-xs)}
  .pagination button[aria-disabled='true']{cursor:not-allowed;opacity:.45}
  form,label{display:flex;align-items:center;gap:7px}
  label{color:var(--muted);font-size:var(--text-xs)}
  input{width:5rem;min-height:32px;padding:5px 7px}
  form{flex-basis:100%;justify-content:flex-end}
  .position { display:flex; align-items:center; justify-content:center; gap:8px; font-variant-numeric:tabular-nums; }
  .direction { width: 36px; min-height: 36px; padding: 0; }
  .previous :global(svg) { transform: rotate(90deg); }
  .next :global(svg) { transform: rotate(-90deg); }
  @media (pointer: coarse), (max-width: 700px) {
    .direction { width: 44px; min-height: 44px; }
  }
  @media (max-width: 700px) {
    .pagination { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; text-align: center; }
    form { grid-column: 1 / -1; justify-content: center; }
  }
</style>
