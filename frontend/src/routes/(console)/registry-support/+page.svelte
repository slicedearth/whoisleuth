<script lang="ts">
  import { sectionStrip, switchView } from '#lib/section-strip.ts';
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { browser } from '$app/env';
  import { onMount } from 'svelte';
  import PageHeading from '#lib/components/PageHeading.svelte';
  import Pagination from '#lib/components/Pagination.svelte';
  import SourceReliabilityDashboard from '#lib/components/SourceReliabilityDashboard.svelte';
  import {
    filterRegistrySupportRows,
    inspectRegistrySupport,
    registryAccessLabel,
    registryCoverageLabel,
    registryDocumentationLinks,
    registryServiceCoverage,
    registryServiceCoverageLabel,
    registrySupportCatalogue,
    registrySupportLabel,
    safeOfficialRegistryLookupUrl,
    sortRegistrySupportRows,
  } from '#lib/analysis/registry-support.ts';
  import {
    lookupCapabilityRows,
    lookupCapabilityStateLabel,
    LOOKUP_CAPABILITY_MATRIX_VERSION,
    type LookupCapabilityState,
    type LookupCapabilityTarget,
  } from '#lib/analysis/lookup-capability-matrix.ts';

  import { page as route } from '$app/state';
  let width = $state(0);
  const PAGE_SIZE = $derived(width && width <= 800 ? 6 : 25);
  const hash = $derived(route.url.hash);
  const section = $derived(hash==='#source-reliability'?'reliability':['#capability-title','#collection-matrix'].includes(hash) ? 'matrix'
    : ['#registry-catalogue','#registry-filter','#catalogue-title','#standards-title'].includes(hash) ? 'catalogue' : 'inspect');
  let matrixPage = $state(1);
  function moveMatrix(value: number, fromBottom = false) {
    matrixPage = value;
    if (fromBottom) document.getElementById('matrix-start')?.scrollIntoView({ block: 'start' });
  }
  type CapabilityTargetFilter = 'all' | LookupCapabilityTarget;
  const catalogue = registrySupportCatalogue();
  const standards = catalogue.standardsCoverage;
  let query = $state('');
  let coverage = $state('all');
  let serviceCoverage = $state('all');
  let sortKey = $state('suffix');
  let sortDirection = $state('asc');
  let page = $state(1);
  let inspectionInput = $state('');
  let inspectedValue = $state('');
  let inspectionActive = $state(false);
  let hydrated = $state(false);
  let capabilityTarget = $state<CapabilityTargetFilter>('all');
  const filteredRows = $derived(filterRegistrySupportRows(catalogue.rows, query, coverage, serviceCoverage));
  const sortedRows = $derived(sortRegistrySupportRows(filteredRows, sortKey, sortDirection));
  const activeRefinementCount = $derived([
    query.trim().length > 0,
    coverage !== 'all',
    serviceCoverage !== 'all',
    sortKey !== 'suffix',
    sortDirection !== 'asc',
  ].filter(Boolean).length);
  const pageCount = $derived(Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE)));
  const currentPage = $derived(Math.min(page, pageCount));
  const visibleRows = $derived(sortedRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE));
  const firstVisibleRow = $derived(sortedRows.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0);
  const lastVisibleRow = $derived((currentPage - 1) * PAGE_SIZE + visibleRows.length);
  const inspection = $derived(inspectRegistrySupport(inspectedValue));
  // Announce a one-line outcome; the full inspection card stays readable on demand.
  const inspectionOutcome = $derived(!inspectionActive ? ''
    : inspection.state === 'empty' ? 'Enter a domain or suffix.'
      : inspection.state === 'invalid' || !inspection.profile ? 'Unsupported input format.'
        : `Inspected .${inspection.profile.suffixes[0]}: ${registryCoverageLabel(inspection.profile.coverageState)}.`);
  const capabilityRows = $derived(lookupCapabilityRows(capabilityTarget));
  const matrixPages = $derived(Math.max(1,Math.ceil(capabilityRows.length/PAGE_SIZE)));
  const visiblePage = $derived(Math.min(matrixPage,matrixPages));

  onMount(() => {
    hydrated = true;
  });

  function setPage(value: number, fromBottom = false) {
    page = Math.max(1, Math.min(pageCount, Math.trunc(value) || 1));
    if (fromBottom) document.getElementById('profiles-start')?.scrollIntoView({ block: 'start' });
  }

  function inspectSupport(event: SubmitEvent) {
    event.preventDefault();
    inspectedValue = inspectionInput;
    inspectionActive = true;
  }

  function clearInspection() {
    inspectionInput = '';
    inspectedValue = '';
    inspectionActive = false;
  }

  function resetCatalogueView() {
    query = '';
    coverage = 'all';
    serviceCoverage = 'all';
    sortKey = 'suffix';
    sortDirection = 'asc';
    page = 1;
  }

  function showInspectedProfile(suffix: string | undefined) {
    resetCatalogueView();
    query = suffix ? `.${suffix}` : '';
  }

  function capabilityStateClass(state: LookupCapabilityState): string {
    return state.replace('_', '-');
  }
</script>

<svelte:window bind:innerWidth={width}/>
<svelte:head>
  <title>Registry support · WHOISleuth</title>
  <meta name="description" content="Review WHOISleuth's fixture-backed and access-documented registry compatibility coverage.">
</svelte:head>

<PageHeading eyebrow="Reference" title="Registry support" />
<nav class="registry-tasks section-strip" {@attach sectionStrip} aria-label="Registry support tasks">
  <a href="#inspector" onclick={switchView} aria-current={section==='inspect'?'page':undefined}>Inspect</a>
  <a href="#registry-catalogue" onclick={switchView} aria-current={section==='catalogue'?'page':undefined}>Catalogue</a>
  <a href="#source-reliability" onclick={switchView} aria-current={section==='reliability'?'page':undefined}>Source reliability</a>
    <a href="#collection-matrix" onclick={switchView} aria-current={section==='matrix'?'page':undefined}>Collection matrix</a>
</nav>
<div hidden={section!=='inspect'} id="inspector">

<section class="inspector-section" aria-labelledby="inspector-title">
  <h2 id="inspector-title" class="sr-only">Inspect a domain or suffix</h2>

  <form class="inspector-form card" onsubmit={inspectSupport}>
    <label for="support-inspection">Domain or suffix
      <input id="support-inspection" type="search" maxlength="253" placeholder="For example: example.invalid or .uk" aria-describedby="inspector-help" autocapitalize="none" spellcheck="false" bind:value={inspectionInput}>
    </label>
    <div class="inspector-actions">
      <button class="btn primary" type="submit" disabled={!browser || !hydrated}>Inspect support</button>
      <button class="btn" type="button" onclick={clearInspection} disabled={!browser || !hydrated || (!inspectionInput && !inspectionActive)}>Clear</button>
    </div>
    <p id="inspector-help"><span class="version">Catalogue v{catalogue.version}</span> · Support information only. No live query.</p>
  </form>

  <p class="sr-only" role="status">{inspectionOutcome}</p>
  {#if inspectionActive}
    <div class="inspection-output">
      {#if inspection.state === 'empty'}
        <section class="empty-state card"><InvestigationSketch scene="search" /><h3>Enter a domain or suffix</h3><p>The inspector accepts one DNS hostname or suffix at a time.</p></section>
      {:else if inspection.state === 'invalid' || !inspection.profile}
        <section class="empty-state card"><InvestigationSketch scene="search" /><h3>Unsupported input format</h3><p>Enter one bounded DNS hostname or suffix without a URL, path, port, or control character.</p></section>
      {:else}
        {const profile = $derived(inspection.profile)}
        {const officialLookupUrl = $derived(safeOfficialRegistryLookupUrl(profile.officialLookupUrl))}
        <article class="inspection-card card">
          <header>
            <div><p class="eyebrow">{profile.explicitSuffixProfile ? 'Explicit suffix profile' : 'Generic fallback'}</p><h3>.{profile.suffixes[0]}</h3></div>
            <span class={['coverage-badge', { documented: profile.coverageState === 'access_documented' }]}>{registryCoverageLabel(profile.coverageState)}</span>
          </header>
          <dl>
            <div><dt>Catalogue</dt><dd>Version {catalogue.version}</dd></div>
            <div><dt>Registry class</dt><dd>{registrySupportLabel(profile.registryClass)}</dd></div>
            <div><dt>RDAP discovery</dt><dd>{registryAccessLabel(profile.rdapDiscovery)}</dd></div>
            <div><dt>WHOIS discovery</dt><dd>{registryAccessLabel(profile.whoisDiscovery)}</dd></div>
            <div><dt>RDAP access</dt><dd>{registryAccessLabel(profile.rdapAccessProfile)}</dd></div>
            <div><dt>WHOIS access</dt><dd>{registryAccessLabel(profile.whoisAccessProfile)}</dd></div>
            <div><dt>Service profile</dt><dd>{registryServiceCoverageLabel(registryServiceCoverage(profile))}</dd></div>
            <div><dt>WHOIS query</dt><dd>{registrySupportLabel(profile.whoisQueryProfile)}</dd></div>
            <div><dt>Parser</dt><dd>{registrySupportLabel(profile.whoisParserProfile)}</dd></div>
          </dl>
          {#if profile.explicitSuffixProfile && profile.suffixes[0]}
            <div class="inspection-handoff">
              <a class="btn" href="#registry-catalogue" onclick={() => showInspectedProfile(profile.suffixes[0])}>Show in catalogue</a>
              <span>Jump to this suffix’s profile in the catalogue.</span>
            </div>
          {/if}
          {#if officialLookupUrl}
            <div class="inspection-handoff official-lookup">
              <a class="btn" href={officialLookupUrl} target="_blank" rel="noopener noreferrer">Open official registry lookup<span class="sr-only"> (opens in a new tab)</span></a>
              <span>The inspected domain is not appended to the link; enter it on the registry site if you continue.</span>
            </div>
          {/if}
          <p class="limitation"><strong>Limitation:</strong> {profile.limitation}</p>
          <p class="no-inference">This catalogue result does not decide registration, availability, ownership, safety, or maliciousness.</p>
        </article>
      {/if}
    </div>
  {/if}
</section>



</div>
<div hidden={section!=='catalogue'}>
<section class="catalogue-section" id="registry-catalogue" aria-labelledby="catalogue-title">
  <header class="section-intro">
    <p class="eyebrow">Compatibility catalogue</p>
    <h2 id="catalogue-title">Implemented registry profiles</h2>
    <p>Search by capability or exact suffix (e.g. <code>.pr</code>). Unlisted suffixes use IANA discovery without specific tests.</p>
  </header>

  <fieldset class="filters card">
    <legend>Filter registry profiles</legend>
    <label class="search" for="registry-filter">Suffix or capability
      <input id="registry-filter" type="search" maxlength="100" placeholder="For example: .pr, access, bracketed" value={query} oninput={(event) => { query = event.currentTarget.value; page = 1; }}>
    </label>
    <label for="coverage-filter">Coverage
      <select id="coverage-filter" value={coverage} onchange={(event) => { coverage = event.currentTarget.value; page = 1; }}>
        <option value="all">All coverage states</option>
        <option value="fixture_verified">Fixture verified</option>
        <option value="access_documented">Access documented</option>
      </select>
    </label>
    <label for="service-filter">Service path
      <select id="service-filter" value={serviceCoverage} onchange={(event) => { serviceCoverage = event.currentTarget.value; page = 1; }}>
        <option value="all">All service paths</option>
        <option value="both">RDAP and WHOIS ({catalogue.summary.serviceCoverage.both})</option>
        <option value="rdap_only">RDAP only ({catalogue.summary.serviceCoverage.rdapOnly})</option>
        <option value="whois_only">WHOIS path only ({catalogue.summary.serviceCoverage.whoisOnly})</option>
        <option value="neither">No IANA service ({catalogue.summary.serviceCoverage.neither})</option>
      </select>
    </label>
    <label for="registry-sort">Sort by
      <select id="registry-sort" value={sortKey} onchange={(event) => { sortKey = event.currentTarget.value; page = 1; }}>
        <option value="suffix">Suffix</option>
        <option value="coverage">Coverage</option>
        <option value="registry_class">Registry class</option>
        <option value="service_path">Service path</option>
        <option value="rdap_access">RDAP access</option>
        <option value="whois_access">WHOIS access</option>
        <option value="whois_query">WHOIS query</option>
      </select>
    </label>
    <label for="registry-sort-direction">Order
      <select id="registry-sort-direction" value={sortDirection} onchange={(event) => { sortDirection = event.currentTarget.value; page = 1; }}>
        <option value="asc">Ascending</option>
        <option value="desc">Descending</option>
      </select>
    </label>
    <div class="filter-actions">
      <button class="btn" type="button" onclick={resetCatalogueView} disabled={activeRefinementCount === 0}>Reset view</button>
      <span aria-live="polite">{activeRefinementCount ? `${activeRefinementCount} refinement${activeRefinementCount === 1 ? '' : 's'} active` : 'Default view'}</span>
    </div>
  </fieldset>

  <p class="result-count" role="status" aria-live="polite">
    {#if sortedRows.length}
      Showing {firstVisibleRow}–{lastVisibleRow} of {sortedRows.length} matching profile{sortedRows.length === 1 ? '' : 's'} ({catalogue.rows.length} total).
    {:else}
      No profiles match the current filters ({catalogue.rows.length} total).
    {/if}
  </p>

  {#if visibleRows.length}
    <div id="profiles-start"><Pagination {currentPage} {pageCount} {setPage} ariaLabel="Registry support pages, top"/></div>
    <div class="table-wrap">
      <table>
        <caption>Registry compatibility profiles</caption>
        <thead><tr><th>Suffix</th><th>Coverage</th><th>Registry access</th><th>WHOIS behaviour</th><th>Profile details</th></tr></thead>
        <tbody>
          {#each visibleRows as row}
            {const officialLookupUrl = $derived(safeOfficialRegistryLookupUrl(row.officialLookupUrl))}
            {const documentationLinks = $derived(registryDocumentationLinks(row.documentationUrls))}
            <tr>
              <td data-label="Suffix"><code>.{row.suffixes[0]}</code><small>{registrySupportLabel(row.registryClass)}</small></td>
              <td data-label="Coverage"><span class={['coverage-badge', { documented: row.coverageState === 'access_documented' }]}>{registryCoverageLabel(row.coverageState)}</span></td>
              <td data-label="Registry access"><strong>RDAP</strong><span>{registryAccessLabel(row.rdapAccessProfile)}</span><strong>WHOIS</strong><span>{registryAccessLabel(row.whoisAccessProfile)}</span></td>
              <td data-label="WHOIS behaviour"><strong>{registrySupportLabel(row.whoisQueryProfile)}</strong><span>{registrySupportLabel(row.whoisParserProfile)}</span></td>
              <td data-label="Profile details">
                <details>
                  <summary>Review {(row.suffixes[0] ?? 'unknown').toUpperCase()} profile</summary>
                  <div class="profile-detail">
                    <dl>
                      <div><dt>Profile ID</dt><dd><code>{row.id}</code></dd></div>
                      <div><dt>Discovery</dt><dd>RDAP: {registryAccessLabel(row.rdapDiscovery)} · WHOIS: {registryAccessLabel(row.whoisDiscovery)}</dd></div>
                      <div><dt>Query scope</dt><dd>{registrySupportLabel(row.whoisQueryScope)} · {registrySupportLabel(row.whoisEncodingProfile)}</dd></div>
                      <div><dt>Test scenarios</dt><dd>{row.fixtureScenarios.length ? row.fixtureScenarios.map(registrySupportLabel).join(', ') : 'None documented'}</dd></div>
                    </dl>
                    {#if officialLookupUrl}<div><h3>Manual lookup</h3><a href={officialLookupUrl} target="_blank" rel="noopener noreferrer">Open the official registry lookup<span class="sr-only"> (opens in a new tab)</span></a></div>{/if}
                    {#if documentationLinks.length}<div><h3>Documentation</h3><ul>{#each documentationLinks as link (link.href)}<li><a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}<span class="sr-only"> (opens in a new tab)</span></a></li>{/each}</ul></div>{/if}
                    <p class="limitation"><strong>Limitation:</strong> {row.limitation}</p>
                    {#if row.verificationFiles.length}
                      <details class="verification-files">
                        <summary>Repository test files</summary>
                        <ul>{#each row.verificationFiles as file}<li><code class="reference">{file}</code></li>{/each}</ul>
                      </details>
                    {/if}
                  </div>
                </details>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <Pagination {currentPage} {pageCount} setPage={value => setPage(value, true)} ariaLabel="Registry support pages" />
  {:else}
    <section class="empty-state card"><InvestigationSketch scene="search" /><h3>No matching profiles</h3><p>Check the suffix, try a different keyword, or clear a filter.</p></section>
  {/if}
</section>

<section class="summary-grid" aria-label="Registry capability summary">
  <article class="card"><span>Explicit suffixes</span><strong>{catalogue.summary.profiles}</strong><p>Versioned profiles in this catalogue</p></article>
  <article class="card"><span>Fixture verified</span><strong>{catalogue.summary.fixtureVerified}</strong><p>Profiles exercised by bounded local fixtures</p></article>
  <article class="card"><span>Access documented</span><strong>{catalogue.summary.accessDocumented}</strong><p>Profiles with a documented collection constraint</p></article>
  <article class="card"><span>No machine service</span><strong>{catalogue.summary.serviceCoverage.neither}</strong><p>Profiles without IANA-published WHOIS or RDAP</p></article>
</section>

<section class="standards-section" aria-labelledby="standards-title">
  <header class="section-intro">
    <p class="eyebrow">Standards coverage</p>
    <h2 id="standards-title">Generic TLD RDAP snapshot</h2>
    <p>Current generic services are handled through live IANA bootstrap discovery and shared bounded RDAP parsing, not duplicated suffix profiles. This embedded snapshot records published coverage at the stated verification date; it is not a live endpoint check.</p>
  </header>

  <div class="standards-grid">
    <article class="card">
      <span>Generic + restricted</span>
      <strong>{standards.counts.genericAndRestrictedRdapCovered} / {standards.counts.generic + standards.counts.genericRestricted}</strong>
      <p>Delegations present in the retained IANA RDAP bootstrap snapshot</p>
    </article>
    <article class="card">
      <span>Sponsored</span>
      <strong>{standards.counts.sponsoredRdapCovered} / {standards.counts.sponsored}</strong>
      <p>Published RDAP coverage, with exceptions kept explicit</p>
    </article>
    <article class="card">
      <span>Bootstrap groups</span>
      <strong>{standards.counts.rdapBootstrapServiceGroups}</strong>
      <p>Bounded IANA service groups in the source snapshot</p>
    </article>
    <article class="card">
      <span>Verified</span>
      <strong>{standards.verifiedAt}</strong>
      <p>Root-zone version {standards.sources.rootZoneVersion}</p>
    </article>
  </div>

  <div class="standards-notes card">
    <div>
      <h3>Explicit exceptions</h3>
      <p><code>.edu</code> remains fixture-backed WHOIS-only, <code>.mil</code> has no IANA-published public domain service, and <code>.arpa</code> is infrastructure rather than ordinary public registration space.</p>
    </div>
    <p>{standards.interpretation}</p>
  </div>
</section>

</div>
<div hidden={section!=='matrix'} id="collection-matrix">
<section class="capability-section" aria-labelledby="capability-title">
  <header class="section-intro capability-intro">
    <div>
      <p class="eyebrow">Lookup contract</p>
      <h2 id="capability-title">Field-level collection matrix</h2>
      <p>Compare what Fast, Bulk Deep, and single-domain Deep lookups collect. Conditional means the field depends on target type, source publication, source health, or an explicit operator choice.</p>
    </div>
    <span class="version">Matrix v{LOOKUP_CAPABILITY_MATRIX_VERSION}</span>
  </header>

  <fieldset class="capability-filter card">
    <legend>Filter by target type</legend>
    {#each [
      { id: 'all', label: 'All' },
      { id: 'domain', label: 'Domain' },
      { id: 'ip', label: 'IP address' },
      { id: 'asn', label: 'ASN' },
    ] as option}
      <label><input type="radio" name="capability-target" value={option.id} checked={capabilityTarget === option.id} onchange={() => {matrixPage=1; capabilityTarget = option.id as CapabilityTargetFilter}}>{option.label}</label>
    {/each}
  </fieldset>

  <div id="matrix-start"><Pagination currentPage={visiblePage} pageCount={matrixPages} setPage={moveMatrix} ariaLabel="Collection matrix pages, top"/></div>
  <div class="capability-table-wrap">
    <table class="capability-table">
      <caption>Lookup field collection by target and scan profile</caption>
      <thead><tr><th>Field</th><th>Source</th><th>Fast</th><th>Bulk Deep</th><th>Single Deep</th><th>Limitation</th></tr></thead>
      <tbody>
        {#each capabilityRows.slice((visiblePage-1)*PAGE_SIZE, visiblePage*PAGE_SIZE) as row}
          <tr>
            <td data-label="Field"><strong>{row.field}</strong><small>{row.targets.map((target) => target.toUpperCase()).join(' · ')}</small></td>
            <td data-label="Source">{row.source}</td>
            <td data-label="Fast"><span class="capability-state {capabilityStateClass(row.fast)}">{lookupCapabilityStateLabel(row.fast)}</span></td>
            <td data-label="Bulk Deep"><span class="capability-state {capabilityStateClass(row.bulkDeep)}">{lookupCapabilityStateLabel(row.bulkDeep)}</span></td>
            <td data-label="Single Deep"><span class="capability-state {capabilityStateClass(row.singleDeep)}">{lookupCapabilityStateLabel(row.singleDeep)}</span></td>
            <td data-label="Limitation">{row.limitation}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <Pagination currentPage={visiblePage} pageCount={matrixPages} setPage={value => moveMatrix(value, true)} ariaLabel="Collection matrix pages"/>
  <p class="matrix-note">This matrix describes the current application contract. It does not promise that a registry, registrar, DNS resolver, host, or optional provider will return a value.</p>
</section>

</div>
{#if section==='reliability'}<div id="source-reliability"><SourceReliabilityDashboard /></div>{/if}

<aside class="interpretation card" aria-labelledby="interpretation-title">
  <div><p class="eyebrow">Interpretation</p><h2 id="interpretation-title">Coverage is not live registry status.</h2></div>
  <p>Fixture verification describes implemented parsing behaviour. Access documentation describes collection constraints. Neither tests current reachability nor decides registration, availability, ownership, safety, or maliciousness.</p>
  <p>For one suffix or domain in a local checkout, run <code>whoisleuth registry-support &lt;domain-or-suffix&gt;</code>.</p>
</aside>

<style>
  .registry-tasks {
    gap: 0 20px;
    margin: 8px 0 16px;
    border-bottom: 1px solid var(--border);
  }
  .registry-tasks a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    font: 600 var(--text-sm)/1.3 var(--font-heading);
    text-decoration: none;
    color: var(--muted);
    border-bottom: 3px solid transparent;
  }
  .registry-tasks [aria-current] { border-color: currentColor; color: var(--interface-accent); }
  @media (max-width: 560px) { .registry-tasks { gap: 0 16px; } }
  #support-inspection,#registry-filter,#capability-title{scroll-margin-top:calc(var(--local-nav-anchor-offset, 72px) + 12px)}
  .version{align-self:center;color:var(--muted);font:550 var(--text-xs) var(--mono)}
  .summary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:1px;margin-top:var(--section-gap);border-block:1px solid var(--border)}
  .summary-grid article{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 12px;padding:14px;border:0;border-radius:0;box-shadow:none}
  .summary-grid span{font:650 var(--text-sm) var(--font-heading)}
  .summary-grid strong{grid-column:2;color:var(--text);font:670 1.15rem var(--font-heading);font-variant-numeric:tabular-nums}
  .summary-grid p{grid-column:1/-1;margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .standards-section{margin-top:34px}.standards-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.standards-grid article{display:grid;gap:6px;padding:16px}.standards-grid span{color:var(--muted);font:700 var(--text-2xs) var(--mono);letter-spacing:.05em;text-transform:uppercase}.standards-grid strong{color:var(--accent2);font:750 1.2rem var(--mono);overflow-wrap:anywhere}.standards-grid p{margin:0;color:var(--text);font-size:var(--text-xs);line-height:1.45}.standards-notes{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;margin-top:8px;padding:16px}.standards-notes h3{margin:0 0 6px;font:700 var(--text-sm) var(--font-heading)}.standards-notes p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.standards-notes code{color:var(--accent)}
  .capability-intro{display:flex;max-width:none;gap:16px;align-items:end;justify-content:space-between}.capability-intro>div{max-width:840px}.capability-filter{display:flex;flex-wrap:wrap;gap:8px 18px;margin:0 0 10px;padding:12px 15px}.capability-filter legend{padding:0 5px;color:var(--muted);font:600 var(--text-2xs) var(--mono)}.capability-filter label{display:flex;gap:7px;align-items:center;font-size:var(--text-xs)}.capability-filter input{margin:0}.capability-table-wrap{overflow:auto;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}.capability-table{min-width:1040px}.capability-table td{min-width:120px;max-width:290px;line-height:1.45}.capability-table td:first-child{min-width:190px}.capability-table td:last-child{min-width:260px;color:var(--muted)}.capability-table td>strong{font-size:var(--text-xs)}.capability-table td>small{color:var(--muted);font:600 var(--text-2xs) var(--mono)}.capability-state{display:inline-block!important;width:max-content;max-width:100%;margin:0!important;border:1px solid var(--border);border-radius:999px;padding:4px 7px;color:var(--muted)!important;font:700 var(--text-2xs) var(--mono);white-space:nowrap}.capability-state.collected{border-color:color-mix(in srgb,var(--accent2) 42%,var(--border));color:var(--accent2)!important}.capability-state.conditional{border-color:color-mix(in srgb,var(--amber) 48%,var(--border));color:var(--amber)!important}.capability-state.not-collected,.capability-state.not-applicable{color:var(--muted)!important}.matrix-note{margin:9px 2px 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .catalogue-section{scroll-margin-top:calc(var(--local-nav-anchor-offset, 72px) + 12px)}
  .inspector-section{min-width:0}
  .section-intro { max-width: 840px; }
  .registry-tasks ~ div :global(.section-intro) { margin-bottom: 14px; }
  .registry-tasks ~ div :global(.section-intro .eyebrow) { margin: 0; }
  .registry-tasks ~ div :global(.section-intro h2) {
    margin: 4px 0 0;
    font: 670 var(--type-section-size)/1.3 var(--font-heading);
  }
  .registry-tasks ~ div :global(.section-intro p:not(.eyebrow)) {
    margin: 7px 0 0;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 1.5;
  }
  .inspector-form{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:end;padding:15px}.inspector-form label{display:grid;gap:6px;color:var(--muted);font:600 var(--text-sm) var(--font-heading)}.inspector-form input{width:100%;min-height:var(--control-h)}.inspector-actions{display:flex;flex-wrap:wrap;gap:8px}.inspection-output{margin-top:10px}.inspection-card{display:grid;gap:14px;padding:18px}.inspection-card>header{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:start;justify-content:space-between}.inspection-card h3{margin:3px 0 0;color:var(--accent);font:750 1.25rem var(--font-heading)}.inspection-card dl{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:0}.inspection-card dl>div{min-width:0;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--surface)}.inspection-card dt{color:var(--muted);font:600 var(--text-2xs) var(--mono);text-transform:uppercase}.inspection-card dd{margin:5px 0 0;overflow-wrap:anywhere}.no-inference{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .inspection-handoff{display:flex;flex-wrap:wrap;align-items:center;gap:9px}.inspection-handoff span{color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .official-lookup{padding-top:12px;border-top:1px solid var(--border)}
  .filters{display:flex;min-width:0;flex-wrap:wrap;gap:12px;align-items:end;padding:15px}
  .filters legend{padding:0 5px;color:var(--muted);font:600 var(--text-2xs) var(--font-sans)}
  .filters label{display:grid;gap:6px;color:var(--muted);font:600 var(--text-xs) var(--font-sans)}
  .filters .search{flex:1;min-width:240px}.filters input,.filters select{min-height:var(--control-h)}
  .filter-actions{display:flex;min-width:150px;align-items:center;gap:9px}.filter-actions span{color:var(--muted);font:600 var(--text-2xs) var(--mono);white-space:nowrap}
  .result-count{margin:12px 2px;color:var(--muted);font-size:var(--text-xs)}
  .table-wrap{overflow:auto;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  table{width:100%;border-collapse:collapse;font-size:var(--text-xs)}caption{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
  th,td{padding:12px 11px;border-top:1px solid var(--border);text-align:left;vertical-align:top}thead th{border-top:0;color:var(--muted);font:600 var(--text-2xs) var(--mono);letter-spacing:.05em;text-transform:uppercase}
  td{min-width:130px}td:first-child{min-width:95px}td:last-child{min-width:180px}td>code,td>small,td>strong,td>span{display:block}td>code{color:var(--accent);font:750 var(--text-md) var(--mono)}td>small,td>span{margin-top:4px;color:var(--muted);line-height:1.45}td>strong{margin-top:8px;font-size:var(--text-2xs)}td>strong:first-child{margin-top:0}
  .coverage-badge{display:inline-block!important;width:max-content;margin:0!important;border:1px solid color-mix(in srgb,var(--accent2) 42%,var(--border));border-radius:999px;padding:4px 7px;color:var(--accent2)!important;font:700 var(--text-2xs) var(--mono)}.coverage-badge.documented{border-color:color-mix(in srgb,var(--amber) 48%,var(--border));color:var(--amber)!important}
  summary{color:var(--accent);font:700 var(--text-xs) var(--font-heading);cursor:pointer}.profile-detail{display:grid;gap:13px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
  .profile-detail dl{display:grid;gap:7px;margin:0}.profile-detail dl>div{display:grid;grid-template-columns:90px minmax(0,1fr);gap:8px}.profile-detail dt{color:var(--muted);font:600 var(--text-2xs) var(--mono)}.profile-detail dd{min-width:0;margin:0;overflow-wrap:anywhere}.profile-detail h3{margin:0 0 5px;font:700 var(--text-2xs) var(--font-heading);text-transform:uppercase}.profile-detail ul{display:grid;gap:4px;margin:0;padding-left:18px}.profile-detail a{display:inline-flex;min-height:24px;align-items:center;color:var(--accent);overflow-wrap:anywhere}.reference{display:block;max-width:100%;color:var(--text);font-size:var(--text-2xs);overflow-wrap:anywhere}.limitation{margin:0;color:var(--muted);line-height:1.5}.limitation strong{color:var(--text)}
  .verification-files ul{margin-top:6px}
  .interpretation{display:grid;grid-template-columns:minmax(190px,.7fr) minmax(0,1.3fr);gap:14px 28px;margin-top:24px;padding:18px}.interpretation h2{margin:3px 0 0;font:700 var(--text-md) var(--font-heading)}.interpretation p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.interpretation p:last-child{grid-column:2}.interpretation code{color:var(--accent)}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
  @media(max-width:1400px){.table-wrap,.capability-table-wrap{overflow:visible;border:0;background:none}table,tbody,tr,td{display:block;width:100%}thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}tbody{display:grid;gap:10px}tr{overflow:hidden;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}td{display:grid;grid-template-columns:minmax(95px,115px) minmax(0,1fr);gap:8px;min-width:0;border-top:1px solid var(--border)}td:first-child{border-top:0}td::before{content:attr(data-label);color:var(--muted);font:600 var(--text-2xs) var(--mono);text-transform:uppercase}td>*{grid-column:2;min-width:0}.capability-table{min-width:0}.capability-table td{max-width:none}.capability-table td:first-child,.capability-table td:last-child{min-width:0}td>strong{margin-top:0}.profile-detail{grid-column:1 / -1}td[data-label="Profile details"]>details{grid-column:1 / -1}}
  @media(max-width:900px){.summary-grid,.standards-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.standards-notes{grid-template-columns:1fr}.inspection-card dl{grid-template-columns:repeat(2,minmax(0,1fr))}.interpretation{grid-template-columns:1fr}.interpretation p:last-child{grid-column:1}}
  @media(max-width:560px){.summary-grid,.standards-grid{grid-template-columns:1fr}.capability-intro{align-items:start;flex-direction:column}.capability-filter{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%}.inspector-form{grid-template-columns:1fr}.inspection-card dl{grid-template-columns:1fr}.filters{display:grid}.filters .search{min-width:0}.filters input,.filters select{width:100%}.filter-actions{min-width:0;justify-content:space-between}.version{align-self:start}.profile-detail dl>div{grid-template-columns:1fr}.profile-detail dd{margin-top:2px}}
  .inspector-section .inspector-form{border:0;padding:0;background:transparent;box-shadow:none;row-gap:6px}
  #inspector-help{grid-column:1/-1;margin:0;color:var(--muted);font:400 .82rem/1.5 var(--font-sans)}
  #matrix-start,#profiles-start,#registry-catalogue,#collection-matrix,#source-reliability,#inspector{scroll-margin-top:calc(var(--console-toolbar-height) + 60px)}
</style>
