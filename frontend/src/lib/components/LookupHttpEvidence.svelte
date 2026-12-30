<script lang="ts">
  import { evidenceStatusTone } from '#lib/analysis/evidence-status-tone.ts';
  import HttpRedirectPath from '#lib/components/HttpRedirectPath.svelte';
  import LookupMetadataDisclosure from '#lib/components/LookupMetadataDisclosure.svelte';
  import type { HomepageMetadataDisplay } from '#lib/analysis/lookup-homepage-metadata-display.ts';

  type Row = { label: string; value: string; hash?: boolean };
  type Redirect = { status: string; from: string; to: string; queryOmitted: boolean };
  type Attempt = { url: string; detail: string };

  let {
    inReport = false, initiallyExpanded = false,
    status,
    complete,
    rows,
    crossOriginRedirect,
    httpsDowngrade,
    redirects,
    attempts,
    metadata,
    deliveryMetadata = null,
    limitations,
  }: {
    status: string;
    complete: boolean;
    rows: Row[];
    crossOriginRedirect: boolean;
    httpsDowngrade: boolean;
    redirects: Redirect[];
    attempts: Attempt[];
    metadata: Row[];
    deliveryMetadata?: HomepageMetadataDisplay | null;
    limitations: string[];
    inReport?: boolean;
    initiallyExpanded?: boolean;
  } = $props();
</script>

{#snippet titleRow()}
<span class="evidence-summary-row">
      <span class="evidence-summary-copy">{#if !inReport}<span class="eyebrow">Deep-scan evidence</span>{/if}<span class="evidence-summary-title" id="http-title" role="heading" aria-level="4">HTTP response</span><span class="evidence-summary-detail">Response, redirects and provenance</span></span>
      <span class="evidence-status {evidenceStatusTone(status, { complete })}">{status}</span>
    </span>
{/snippet}
{#snippet body()}
  <div class="evidence-body">
    <div class="http-grid stat-grid">
      {#each rows as row}<article><small>{row.label}</small><strong>{row.value}</strong></article>{/each}
    </div>
    {#if crossOriginRedirect || httpsDowngrade}
      <div class="http-findings">
        {#if crossOriginRedirect}<span class="chip warn">Cross-origin redirect</span>{/if}
        {#if httpsDowngrade}<span class="chip danger">HTTPS downgrade</span>{/if}
      </div>
    {/if}
    {#if redirects.length}
      <details class="http-detail disclosure">
        <summary>Redirect chain · {redirects.length} hop{redirects.length === 1 ? '' : 's'}</summary>
        <HttpRedirectPath {redirects} />
        <ol>{#each redirects as redirect}<li><span>HTTP {redirect.status}</span><strong>{redirect.from}</strong><b>→ {redirect.to}</b>{#if redirect.queryOmitted}<small>Query omitted from retained provenance</small>{/if}</li>{/each}</ol>
      </details>
    {/if}
    {#if attempts.length}
      <details class="http-detail disclosure"><summary>Connection attempts</summary><ul>{#each attempts as attempt}<li><strong>{attempt.url}</strong><span>{attempt.detail}</span></li>{/each}</ul></details>
    {/if}
    {#if metadata.length}
      <details class="http-detail disclosure"><summary>Selected response metadata</summary><dl>{#each metadata as row}<dt>{row.label}</dt><dd class={{ 'http-hash': row.hash }}>{row.value}</dd>{/each}</dl></details>
    {/if}
    {#if deliveryMetadata}<LookupMetadataDisclosure label="Observed HTTP delivery metadata" metadata={deliveryMetadata} />{/if}
    {#if limitations.length}
      <details class="disclosure evidence-scope-notes" open={!complete || status !== 'success'}>
        <summary>Collection scope and limits</summary>
        <ul>{#each limitations as limitation}<li>{limitation}</li>{/each}</ul>
      </details>
    {/if}
    <p class="card-note">Saved URLs omit the query string.</p>
  </div>
{/snippet}
{#if inReport}
  <section class="http-card evidence-card card" aria-labelledby="http-title">
    <header class="record-heading">{@render titleRow()}</header>
    {@render body()}
  </section>
{:else}
  <details class="http-card evidence-card card" aria-labelledby="http-title" open={initiallyExpanded}>
    <summary class="evidence-summary">{@render titleRow()}</summary>
    {@render body()}
  </details>
{/if}


<style>
  .card-note{margin:12px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .http-findings{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
  .disclosure ol,.disclosure ul{display:grid;gap:7px;margin:10px 12px;padding-left:18px}
  .disclosure li{font-size:var(--text-xs);overflow-wrap:anywhere}
  .disclosure li strong,.disclosure li b,.disclosure li small{display:block;margin-top:2px;font-weight:400}
  .disclosure li b,.disclosure li small{color:var(--muted)}
  .disclosure dl{display:grid;grid-template-columns:minmax(130px,190px) 1fr;gap:8px;margin:10px 12px;padding:0;font-size:var(--text-xs)}
  .disclosure dd{min-width:0;margin:0;overflow-wrap:anywhere}
  .http-hash{overflow-wrap:anywhere;font-family:var(--mono)}
  @media(max-width:650px){
    .disclosure dl{grid-template-columns:1fr;gap:4px}
    .disclosure dt{margin-top:6px}
  }
  @media(max-width:720px){
    .disclosure>ol{display:none}
  }
</style>
