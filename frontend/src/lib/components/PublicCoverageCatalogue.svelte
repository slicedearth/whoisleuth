<script lang="ts">
  import { PUBLIC_COVERAGE } from '#lib/generated/public-coverage.ts';

  const scopes = Object.freeze([
    Object.freeze({ value: 'investigate', label: 'Investigate' }),
    Object.freeze({ value: 'respond', label: 'Respond' }),
    Object.freeze({ value: 'assure', label: 'Assure' }),
    Object.freeze({ value: 'platform', label: 'Platform support' }),
  ]);
  const locationLabels = {
    hosted_bounded_passive: 'Hosted service (passive)',
    local_cli_network: 'Local CLI (network)',
    local_cli_authorised_active: 'Local CLI (authorised active check)',
    local_tool_authorised_active: 'Local tool (authorised active check)',
    local_tool_offline: 'Local tool (offline)',
    browser_local: 'In your browser',
    local_cli_offline: 'Local CLI (offline)',
    optional_worker: 'Optional background worker',
  };
  const networkLabels = {
    bounded_passive: 'Limited passive requests',
    conditional_bounded_passive: 'Limited passive requests when needed',
    bounded_authorised_active: 'Limited active requests with authorisation',
    none: 'No network requests',
  };
  const partialLabels = {
    variant_specific: 'Depends on the option you choose',
    explicit_document: 'Shown in the result',
    explicit_per_source: 'Shown for each source',
    fail_closed: 'The operation stops rather than accepting an incomplete result',
    explicit_step: 'Shown for each step',
  };
  let scope = $state('all');
  let optionalOnly = $state(false);
  let query = $state('');
  const search = $derived(query.trim().slice(0, 160).toLowerCase());
  const filtered = $derived(PUBLIC_COVERAGE.capabilities.filter((capability) => (
    (scope === 'all' || capability.job === scope)
    && (!optionalOnly || capability.optionalOrConfigurationDependent)
    && (!search || [capability.id, capability.title, ...capability.limitations].join(' ').toLowerCase().includes(search))
  )));
  const labelToken = (value: string) => value.replaceAll('_', ' ');
  const scopeLabel = (value: string) => scopes.find((item) => item.value === value)?.label ?? labelToken(value);
</script>

<section class="coverage-catalogue" aria-labelledby="coverage-catalogue-title" data-testid="public-coverage-catalogue">
  <h3 id="coverage-catalogue-title">Find a check</h3>
  <p>These entries describe tested behaviour, not live availability. Check the status in your own result to see which sources responded.</p>
  <form class="filters" onsubmit={(event) => event.preventDefault()} aria-label="Filter capability coverage">
    <label class="search"><span>Find a capability</span><input type="search" bind:value={query} maxlength="160" autocomplete="off" spellcheck="false" placeholder="For example, DNS or certificate" aria-describedby="coverage-search-help" /></label>
    <label><span>Capability scope</span><select bind:value={scope}><option value="all">All capabilities</option>{#each scopes as item}<option value={item.value}>{item.label}</option>{/each}</select></label>
    <label class="check"><input type="checkbox" bind:checked={optionalOnly}><span>Optional or configuration-dependent only</span></label>
    <button type="button" class="btn" onclick={() => { query = ''; scope = 'all'; optionalOnly = false; }}>Reset filters</button>
  </form>
  <p id="coverage-search-help" class="status">Search by name, identifier or limitation. Filtering stays on this page.</p>
  <p class="status" role="status">Showing {filtered.length} of {PUBLIC_COVERAGE.capabilities.length} capabilities.</p>
  {#if filtered.length}
    <div class="capability-grid">
      {#each filtered as capability (capability.id)}
        <article>
          <header><code>{capability.id}</code><span>{scopeLabel(capability.job)}</span></header>
          <h3>{capability.title}</h3>
          <dl>
            <div><dt>Where it runs</dt><dd>{capability.executionPlanes.map(plane => locationLabels[plane]).join(', ')}</dd></div>
            <div><dt>Modes</dt><dd>{capability.scanModes.map(labelToken).join(', ') || 'No scan mode'}</dd></div>
            <div><dt>Network</dt><dd>{networkLabels[capability.networkMode]}</dd></div>
            <div><dt>Partial results</dt><dd>{partialLabels[capability.partialResultContract]}</dd></div>
            <div><dt>Possible results</dt><dd>{capability.outcomes.map(labelToken).join(', ')}</dd></div>
          </dl>
          <p>{capability.limitations.join(' ')}</p>
        </article>
      {/each}
    </div>
  {:else}
    <p class="empty">No capabilities match the selected filters. Try a broader term or reset the filters.</p>
  {/if}
</section>

<style>
  .coverage-catalogue>h3{margin:0 0 .55rem;font:700 var(--text-lg) var(--font-heading)}
  .coverage-catalogue>p{color:var(--muted);line-height:1.6}
  .capability-grid header{overflow-wrap:anywhere}
  .filters{display:flex;flex-wrap:wrap;align-items:center;gap:18px;margin:20px 0 8px;padding:13px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}.filters label{display:flex;align-items:center;gap:8px;min-width:0}.filters label>span{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.filters select{padding-block:8px;min-height:44px}.filters input[type="checkbox"]{width:18px;height:18px;flex:none}.filters .search{flex:1 1 260px;flex-direction:column;align-items:stretch}.filters input[type="search"]{width:100%;min-width:0;min-height:44px}.filters button{min-height:44px}.filters :is(input,select,button){scroll-margin-block:var(--reference-anchor-offset,24px) 12px}.status{color:var(--muted);font-size:var(--text-2xs);line-height:1.55}
  .capability-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.capability-grid article{min-width:0;padding:17px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}.capability-grid header{display:flex;justify-content:space-between;gap:12px;color:var(--muted);font:650 var(--text-2xs) var(--mono)}.capability-grid header code{color:var(--accent)}.capability-grid h3{margin:10px 0 12px;font:700 var(--text-sm) var(--font-heading)}.capability-grid dl{display:grid;gap:6px;margin:0}.capability-grid dl div{display:grid;grid-template-columns:105px minmax(0,1fr);gap:9px}.capability-grid dt{color:var(--interface-accent);font:650 var(--text-2xs) var(--mono)}.capability-grid dd{margin:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45;overflow-wrap:anywhere}.capability-grid article>p{margin:13px 0 0;padding-top:11px;border-top:1px solid var(--border);color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .empty{margin:18px 0 0;padding:18px;border:1px dashed var(--border);border-radius:var(--radius-sm);color:var(--muted)}
  @media(max-width:760px){.capability-grid{grid-template-columns:1fr}.filters{align-items:stretch;flex-direction:column}.filters label{justify-content:space-between}.filters .search{flex:auto}.filters select{min-width:0}.capability-grid dl div{grid-template-columns:90px minmax(0,1fr)}}
</style>
