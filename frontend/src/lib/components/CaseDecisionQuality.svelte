<script lang="ts">
  import Pagination from './Pagination.svelte';
  import { buildCaseDecisionQualityReport } from '#lib/analysis/case-decision-quality.ts';
  import type { CaseRecord } from '#lib/cases.ts';
  const PAGE_SIZE = 24;
  let { records }: { records: readonly CaseRecord[] } = $props();
  const report = $derived(buildCaseDecisionQualityReport(records));
  let page = $state(1);
  let pageScope = $state('');
  const pageCount = $derived(Math.max(1, Math.ceil(report.findings.length / PAGE_SIZE)));
  const currentPage = $derived(Math.min(page, pageCount));
  const visibleFindings = $derived(report.findings.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE));
  const firstVisible = $derived(report.findings.length ? ((currentPage - 1) * PAGE_SIZE) + 1 : 0);
  const lastVisible = $derived(firstVisible + visibleFindings.length - 1);

  function setPage(value: number): void {
    page = Math.max(1, Math.min(pageCount, Math.trunc(value) || 1));
  }

  $effect(() => {
    const nextScope = JSON.stringify(report.findings.map((finding) => finding.id));
    if (nextScope === pageScope) return;
    pageScope = nextScope;
    page = 1;
  });
</script>

<section class="quality card" aria-labelledby="case-quality-title">
  <header>
    <div><p class="eyebrow">Decision quality</p><h2 id="case-quality-title">Case consistency audit</h2><p>Review evidence linkage and inconsistent treatment across saved cases.</p></div>
    <span><strong>{report.findingCount}</strong> finding{report.findingCount === 1 ? '' : 's'}</span>
  </header>
  {#if report.findings.length}
    <ul>
      {#each visibleFindings as finding (finding.id)}
        <li class={{ high: finding.severity === 'high' }}>
          <div><strong>{finding.title}</strong><span>{finding.severity} priority</span></div>
          <p>{finding.detail}</p>
          {#if finding.domains.length > 1}<small>{finding.domains.join(' · ')}</small>{/if}
          <a href={finding.href}>Open case record</a>
        </li>
      {/each}
    </ul>
    <p role="status">Showing {firstVisible}–{lastVisible} of {report.findings.length} record-consistency findings.</p>
    <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Case consistency finding pages" />
  {:else}
    <p class="empty">No record-consistency issue was found in the current bounded case collection.</p>
  {/if}
  <p class="limit">{report.limitation}</p>
</section>

<style>
  .quality{min-width:0;margin-top:16px;padding:var(--card-pad)}header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}h2{margin:2px 0 0;font:700 var(--text-lg) var(--font-heading)}header p:not(.eyebrow),.empty,.limit,.quality>p{max-width:760px;margin:6px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}header>span{padding:7px 9px;border:1px solid var(--border);border-radius:var(--radius-sm);color:var(--muted);font:var(--text-2xs) var(--mono)}header>span strong{color:var(--text);font-size:var(--text-sm)}ul{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:14px 0 0;padding:0;list-style:none}li{min-width:0;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}li.high{border-color:color-mix(in srgb,var(--amber) 42%,var(--border))}li>div{display:flex;justify-content:space-between;gap:8px}li strong{font-size:var(--text-xs);line-height:1.4}li span,li p,li small{color:var(--muted);font-size:var(--text-2xs);line-height:1.45}li span{flex:0 0 auto;text-transform:capitalize}li p{margin:5px 0}li small{display:block;margin-bottom:6px;overflow-wrap:anywhere}li a{font:650 var(--text-2xs) var(--mono)}.limit{padding-top:10px;border-top:1px solid var(--border)}@media(max-width:760px){header{display:grid}ul{grid-template-columns:1fr}}
</style>
