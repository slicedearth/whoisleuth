<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import { buildDomainControlCentre, buildNameserverDependencyPreview, nameserverDependencyOptions, type NameserverDependencyRow } from '#lib/analysis/domain-control-centre.ts';

  let { active }: { active: BrandProfile } = $props();
  const centre = $derived(buildDomainControlCentre(active));
  const nameserverChoices = $derived(nameserverDependencyOptions(active));
  // History state restores the choice, and the prepared row, when returning from Lookup.
  // Restored values are used only if they still name a listed nameserver and row.
  const restored = page.state.nameserverDependency;
  let selectedNameserver = $state(typeof restored?.nameserver === 'string' ? restored.nameserver : '');
  let returnDomain = typeof restored?.domain === 'string' ? restored.domain : '';
  let rowList = $state<HTMLUListElement>();
  // A choice that no longer appears for this profile is not carried over.
  const currentNameserver = $derived(nameserverChoices.options.includes(selectedNameserver) ? selectedNameserver : '');
  const preview = $derived(currentNameserver ? buildNameserverDependencyPreview(active, currentNameserver) : null);
  const previewId = $props.id();

  function rememberPreview(domain?: string) {
    const { nameserverDependency: _previous, ...state } = page.state;
    replaceState('', currentNameserver ? { ...state, nameserverDependency: { nameserver: currentNameserver, ...(domain ? { domain } : {}) } } : state);
  }

  $effect(() => {
    const nameserver = currentNameserver;
    untrack(() => { if ((page.state.nameserverDependency?.nameserver ?? '') !== nameserver) rememberPreview(); });
  });

  $effect(() => {
    if (!preview || !returnDomain || !rowList) return;
    const domain = returnDomain;
    returnDomain = '';
    void tick().then(() => {
      const link = [...(rowList?.querySelectorAll<HTMLAnchorElement>('a[data-lookup-domain]') ?? [])].find((candidate) => candidate.dataset.lookupDomain === domain);
      link?.focus();
    });
  });

  function deepLookupHref(domain: string): string {
    return `/lookup?q=${encodeURIComponent(domain)}&depth=deep#query`;
  }

  function declarationText(row: NameserverDependencyRow): string {
    return row.declaration === 'includes' ? 'Includes it'
      : row.declaration === 'excludes' ? 'Doesn’t include it'
      : row.declaration === 'unreadable' ? 'Expected nameservers can’t be read; review the baseline'
      : 'No expected nameservers';
  }

  function retainedText(row: NameserverDependencyRow): string {
    if (row.retained === 'unassessed') return `Not assessed: ${row.evidence.limitation ?? 'No usable retained answer.'}`;
    return `${row.retained === 'includes' ? 'Includes it' : 'Doesn’t include it'} in the complete answer observed ${date(row.evidence.sourceObservedAt)}`;
  }

  function date(value: string | null): string {
    return formatEvidenceDate(value, 'Not retained');
  }
</script>

<section class="control-centre card" aria-labelledby="domain-control-centre-title">
  <header class="section-head">
    <div>
      <p class="eyebrow">Declared official domains</p>
      <h2 id="domain-control-centre-title">Domain controls</h2>
      <p>Review lifecycle intent, expected settings, planned changes and shared dependencies across official domains. These workspace records are analyst-authored.</p>
    </div>
  </header>

  <div class="metrics" aria-label="Portfolio control summary">
    <article><strong>{centre.counts.baselines}/{centre.counts.domains}</strong><span>baselines configured</span></article>
    <article><strong>{centre.counts.retainedObservations}</strong><span>domains with retained observations</span></article>
    <article><strong>{centre.counts.plannedOrActiveChanges}</strong><span>planned changes</span></article>
    <article><strong>{centre.counts.retiringOrRetired}</strong><span>retiring or retired</span></article>
  </div>

  <div class="domain-grid">
    {#each centre.rows as row}
      <article class="domain-card">
        <header><strong>{row.domain}</strong><span>{row.baseline?.lifecycle.replaceAll('_', ' ') || 'no baseline'}</span></header>
        <dl>
          <div><dt>Zone intent</dt><dd>{row.baseline?.zoneIntent.replaceAll('_', ' ') || 'Not configured'}</dd></div>
          <div><dt>Nameserver preflight</dt><dd class={`state-${row.nameserverPreflight}`}>{row.nameserverPreflight.replaceAll('_', ' ')}</dd></div>
          {#if row.nameserverNames}<div><dt>Nameserver names</dt><dd>{row.nameserverNames.summary}{row.nameserverNames.basis === 'retained' ? ' From the retained answer.' : ''}</dd></div>{/if}
          <div><dt>Baseline depth</dt><dd>{row.baselineFields}/11 fields</dd></div>
          <div><dt>Latest retained observation</dt><dd>{row.observationLimitation || date(row.latestObservationAt)}</dd></div>
          <div><dt>Recovery dependency</dt><dd>{row.baseline?.recoveryDependency || 'Not recorded'}</dd></div>
        </dl>
        {#if row.activeWindow}
          <p class="change active-change"><strong>Change window active</strong><span>{row.activeWindow.summary}</span><small>Until {date(row.activeWindow.endsAt)}</small></p>
        {:else if row.nextWindow}
          <p class="change"><strong>Next approved change</strong><span>{row.nextWindow.summary}</span><small>{date(row.nextWindow.startsAt)}</small></p>
        {/if}
      </article>
    {/each}
  </div>

  {#if centre.rows.some(row => row.nameserverNames)}<p class="limitation">Nameserver addresses aren’t kept here, so whether these names share an address is unknown. A shared parent doesn’t show that names would fail together.</p>{/if}

  <section class="dependency-preview" aria-labelledby={`${previewId}-title`}>
    <h3 id={`${previewId}-title`}>Nameserver dependency preview</h3>
    <p>Choose one nameserver to see which official domains name it in expected settings, and which usable retained answers include it.</p>
    {#if nameserverChoices.options.length}
      <label>Nameserver<select bind:value={selectedNameserver}><option value="">Choose a nameserver</option>{#each nameserverChoices.options as option (option)}<option value={option}>{option}</option>{/each}</select></label>
      {#if nameserverChoices.omitted}<p class="limitation">{nameserverChoices.omitted} more nameservers aren’t listed.</p>{/if}
    {:else}
      <p>No expected nameservers or usable retained answers are recorded.</p>
    {/if}
    {#if preview}
      <p class="dependency-counts" role="status">{preview.counts.declared} of {preview.rows.length} domains name <code>{preview.nameserver}</code> in expected settings. Retained answers: {preview.counts.retainedIncludes} include it, {preview.counts.retainedExcludes} don’t, {preview.counts.unassessed} not assessed.</p>
      <p>Prepare a Deep Lookup for one domain to review its delegation and the existing change rehearsal. Preparing fills in the Lookup form; nothing is collected until you run it.</p>
      <ul class="dependency-rows" bind:this={rowList} aria-label={`Official domains for ${preview.nameserver}`}>
        {#each preview.rows as row (row.domain)}
          <li data-domain={row.domain} data-declaration={row.declaration} data-retained={row.retained}>
            <strong>{row.domain}</strong>
            <dl>
              <div><dt>Expected settings</dt><dd>{declarationText(row)}</dd></div>
              <div><dt>Retained answer</dt><dd class={`retained-${row.retained}`}>{retainedText(row)}</dd></div>
            </dl>
            <details>
              <summary>Retained nameserver evidence<span class="sr-only"> for {row.domain}</span></summary>
              <dl>
                <div><dt>Captured</dt><dd>{date(row.evidence.capturedAt)}</dd></div>
                <div><dt>Source observed</dt><dd>{date(row.evidence.sourceObservedAt)}</dd></div>
                <div><dt>Source state</dt><dd>{row.evidence.sourceState ?? 'Not recorded'}</dd></div>
                <div><dt>Retained values</dt><dd>{#if row.evidence.retainedValues.length}<ul class="values">{#each row.evidence.retainedValues as value}<li><code>{value}</code></li>{/each}</ul>{:else}None retained{/if}</dd></div>
              </dl>
              {#if row.retained === 'unassessed' && row.evidence.retainedValues.length}<p class="limitation">These values weren’t used in this preview.</p>{/if}
            </details>
            <a class="lookup-link" href={deepLookupHref(row.domain)} data-lookup-domain={row.domain} aria-label={`Prepare Deep Lookup for ${row.domain}`} onclick={() => rememberPreview(row.domain)}>Prepare Deep Lookup</a>
          </li>
        {/each}
      </ul>
      <p class="limitation">A shared nameserver is a dependency lead. This preview doesn’t show who controls the provider, outage impact or resilience, and it changes nothing.</p>
    {/if}
  </section>

  <details class="concentration">
    <summary>Shared dependency concentration <strong>{centre.concentrations.length}</strong></summary>
    {#if centre.concentrations.length}
      <div class="concentration-list">
        {#each centre.concentrations as item}
          <article><span>{item.kind === 'nameserver_set' ? 'Nameserver set' : 'Recovery dependency'}</span><strong>{item.label}</strong><small>{item.domains.join(' · ')}</small></article>
        {/each}
      </div>
      <p class="limitation">Shared dependencies are concentration leads, not evidence that a provider or account is unsafe.</p>
    {:else}
      <p>No repeated configured nameserver sets or recovery dependencies were found.</p>
    {/if}
  </details>
</section>

<style>
  .control-centre{margin-top:16px;padding:var(--card-pad)}
  .control-centre h2{margin:0}
  .section-head p:not(.eyebrow),.limitation,.concentration>p{color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:18px 0}
  .metrics article{display:grid;gap:3px;padding:12px;border:1px solid var(--border);background:var(--panel-raised)}
  .metrics strong{font-size:var(--text-lg)}
  .metrics span,dt{color:var(--muted);font-size:var(--text-2xs);letter-spacing:.04em;text-transform:uppercase}
  .domain-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .domain-card{min-width:0;padding:14px;border:1px solid var(--border);background:var(--panel-raised)}
  .domain-card>header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
  .domain-card>header strong,.domain-card dd,.concentration-list strong,.concentration-list small{overflow-wrap:anywhere}
  .domain-card>header span{color:var(--muted);font-size:var(--text-2xs);text-transform:uppercase}
  dl{display:grid;gap:8px;margin:14px 0 0}
  dl>div{display:grid;grid-template-columns:minmax(110px,.8fr) minmax(0,1.2fr);gap:10px}
  dd{margin:0;font-size:var(--text-sm);text-align:right}
  .state-aligned{color:var(--success)}.state-drift{color:var(--danger)}.state-incomplete{color:var(--amber)}
  .change{display:grid;gap:4px;margin:12px 0 0;padding:10px;border-left:2px solid var(--accent);background:rgb(var(--accent-rgb) / .08)}
  .change span,.change small{font-size:var(--text-xs)}.change small{color:var(--muted)}
  .active-change{border-left-color:var(--amber)}
  .dependency-preview{display:grid;gap:10px;margin-top:18px;padding-top:14px;border-top:1px solid var(--border)}
  .dependency-preview h3{margin:0;font-size:var(--text-md)}
  .dependency-preview>p{margin:0;font-size:var(--text-sm);line-height:1.5}
  .dependency-preview label{display:grid;gap:6px;max-width:32rem;font-size:var(--text-sm)}
  .dependency-preview select{min-height:44px;min-width:0;max-width:100%}
  .dependency-rows{display:grid;gap:10px;margin:0;padding:0;list-style:none}
  .dependency-rows>li{display:grid;gap:8px;min-width:0;padding:12px;border:1px solid var(--border);background:var(--panel-raised)}
  .dependency-rows>li>strong,.dependency-rows code{overflow-wrap:anywhere}
  .dependency-rows dl{margin:0}.dependency-rows dd{text-align:left}
  .dependency-rows details summary{cursor:pointer;min-height:44px;align-content:center;font-size:var(--text-sm)}
  .values{margin:0;padding:0;list-style:none}
  .retained-unassessed{color:var(--muted)}
  .lookup-link{justify-self:start;min-height:44px;display:inline-flex;align-items:center;font-size:var(--text-sm)}
  .concentration{margin-top:14px}
  .concentration summary{cursor:pointer}
  .concentration summary strong{margin-left:6px}
  .concentration-list{display:grid;gap:8px;margin-top:12px}
  .concentration-list article{display:grid;grid-template-columns:minmax(120px,.5fr) minmax(0,1fr);gap:4px 12px;padding:10px;border:1px solid var(--border)}
  .concentration-list span{grid-row:1 / span 2;color:var(--muted);font-size:var(--text-2xs);text-transform:uppercase}
  .concentration-list small{color:var(--muted)}
  @media(max-width:900px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(max-width:750px){.dependency-rows dl>div{grid-template-columns:1fr;gap:2px}.dependency-rows dd{text-align:left}.domain-grid{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.concentration-list article{grid-template-columns:1fr}.concentration-list span{grid-row:auto}}
</style>
