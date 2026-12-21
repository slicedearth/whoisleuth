<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Capability } from '#lib/capabilities.ts';
  import { buildLookupCollectionPreflight } from '#lib/analysis/collection-preflight.ts';
  import { eligibleLookupOptionalSources, type LookupTargetType } from '#lib/analysis/lookup-page-actions.ts';
  import CommandKey from './CommandKey.svelte';
  import CollectionPreflight from '#lib/components/CollectionPreflight.svelte';
  import LookupSourceProgress from '#lib/components/LookupSourceProgress.svelte';
  import type { LookupProgressUpdate } from '../../../../lib/lookup-progress-http.mts';
  import { MAX_DOMAIN_INPUT_CHARACTERS } from '#lib/analysis/utils.ts';
  import { prepareSelectedLookupUrl } from '../../../../packages/evidence/lookup-target.mts';
  import DeferredSurface from './DeferredSurface.svelte';
  import DisclosureToggleIcon from './DisclosureToggleIcon.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';

  let {
    query = $bindable(),
    task,
    lookupMode = $bindable(),
    collectSelectedUrl = $bindable(false),
    loading,
    loadingElapsedMs,
    loadingDeadlineMs,
    sourceProgress = null,
    entryCount,
    duplicateCount,
    inputTooLarge,
    lookupDisabled,
    lookupLimitations,
    targetType = 'unknown',
    capabilityFeatures = null,
    externalIntelligenceSupported,
    malwareHostIntelligenceSupported,
    malwareIocIntelligenceSupported,
    websiteObservationSupported,
    securityTxtEligible,
    includeExternalIntelligence = $bindable(),
    includeMalwareHostIntelligence = $bindable(),
    includeMalwareIocIntelligence = $bindable(),
    includeSecurityTxt = $bindable(),
    error,
    onsubmit,
    oncancel,
    onquerychange,
    guidance,
    collapsible = false,
    setupOpen = $bindable(true),
    setupControls = '',
  }: {
    query: string;
    task: 'general' | 'acquisition' | 'brand' | 'incident' | 'owned';
    lookupMode: 'fast' | 'deep';
    collectSelectedUrl?: boolean;
    loading: boolean;
    loadingElapsedMs: number;
    loadingDeadlineMs: number;
    sourceProgress?: LookupProgressUpdate | null;
    entryCount: number;
    duplicateCount: number;
    inputTooLarge: boolean;
    lookupDisabled: Capability | null;
    lookupLimitations: Capability[];
    targetType?: LookupTargetType;
    capabilityFeatures?: readonly Capability[] | null;
    externalIntelligenceSupported: boolean;
    malwareHostIntelligenceSupported: boolean;
    malwareIocIntelligenceSupported: boolean;
    websiteObservationSupported: boolean;
    securityTxtEligible: boolean;
    includeExternalIntelligence: boolean;
    includeMalwareHostIntelligence: boolean;
    includeMalwareIocIntelligence: boolean;
    includeSecurityTxt: boolean;
    error: string;
    onsubmit: (event: SubmitEvent) => void | Promise<void>;
    oncancel: () => void;
    onquerychange?: (value: string) => void;
    guidance?: Snippet;
    /** A shown result lets the setup below the query row collapse. */
    collapsible?: boolean;
    setupOpen?: boolean;
    /** Further element IDs hidden with the setup, such as page-level intake tools. */
    setupControls?: string;
  } = $props();

  const intelligenceOptionCount = $derived(
    Number(externalIntelligenceSupported)
      + Number(malwareHostIntelligenceSupported)
      + Number(malwareIocIntelligenceSupported),
  );
  const entryLimit = 2_000;
  const deepMode = $derived(lookupMode === 'deep');
  const selectedUrlEligible = $derived.by(() => {
    if (entryCount !== 1 || lookupLimitations.some((item) => ['availability', 'website_probe'].includes(item.id))) return false;
    try { prepareSelectedLookupUrl(query.trim()); return true; } catch { return false; }
  });
  $effect(() => { query; lookupMode; collectSelectedUrl = false; });
  const eligibleSources = $derived(eligibleLookupOptionalSources({
    includeSecurityTxt, includeExternalIntelligence, includeMalwareHostIntelligence, includeMalwareIocIntelligence,
    externalIntelligenceSupported, malwareHostIntelligenceSupported, malwareIocIntelligenceSupported,
    websiteObservationSupported, securityTxtEligible,
  }, targetType));
  const selectedSourceCount = $derived(Object.values(eligibleSources).filter(Boolean).length);
  const preflight = $derived(buildLookupCollectionPreflight({
    mode: lookupMode,
    targetCount: entryCount,
    targetType,
    capabilities: capabilityFeatures,
    disabledSourceIds: lookupLimitations.map((item) => item.id),
    ...(entryCount === 1 ? eligibleSources : {}),
    selectedUrl: collectSelectedUrl && deepMode && selectedUrlEligible,
  }));
  const domainEligible = $derived(targetType === 'domain' && entryCount === 1);
  const runScope = $derived.by(() => {
    if (entryCount > 1 || loading || inputTooLarge || lookupDisabled) return '';
    if (!deepMode) return 'Fast';
    const selections = ['Deep'];
    if (selectedUrlEligible && collectSelectedUrl) selections.push('selected URL');
    if (domainEligible && selectedSourceCount) selections.push(`${selectedSourceCount} optional source${selectedSourceCount === 1 ? '' : 's'}`);
    return selections.join(' · ');
  });
  const loadingDetail = $derived(lookupMode === 'fast'
    ? 'Fast lookup is checking authoritative registration evidence and omitting slower web, WHOIS, and enrichment sources.'
    : 'Collecting separately attributed sources eligible for the submitted target.');
  const elapsedLabel = $derived(loadingElapsedMs < 1_000
    ? `${Math.max(0, Math.round(loadingElapsedMs))} ms elapsed`
    : `${(loadingElapsedMs / 1_000).toFixed(1)} s elapsed`);
  const deadlineLabel = $derived(`${Math.round(loadingDeadlineMs / 1_000)} s browser deadline`);
  let formElement: HTMLFormElement | undefined;
  let cliOpen = $state(false);
  // Hidden rather than unmounted, so drafts and open disclosures survive collapsing.
  const setupHidden = $derived(collapsible && !setupOpen);
  const setupControlIds = $derived(['lookup-depth-detail', 'lookup-setup', 'lookup-setup-more', setupControls].filter(Boolean).join(' '));

  function handleQueryKeydown(event: KeyboardEvent) {
    if (
      event.key !== 'Enter'
      || (!event.metaKey && !event.ctrlKey)
      || event.isComposing
      || event.repeat
      || loading
      || !entryCount
      || inputTooLarge
      || lookupDisabled
    ) return;
    event.preventDefault();
    formElement?.requestSubmit();
  }
</script>

<form class="search card" {onsubmit} bind:this={formElement}>
  {#if lookupDisabled}
    <p class="feature-disabled" role="note">{lookupDisabled.reason || 'Lookup is disabled by deployment policy.'}</p>
  {/if}
  <label class="search-label" for="query">{task === 'incident' ? 'Incident URL, domain, IP address, or ASN' : 'Domain, IP address, ASN, or domain list'}</label>
  <div class="input-row">
    <div class="query-field">
      <textarea id="query" bind:value={query} maxlength={MAX_DOMAIN_INPUT_CHARACTERS} placeholder="example.com" autocomplete="off" spellcheck="false" rows="1" onkeydown={handleQueryKeydown} oninput={(event) => onquerychange?.(event.currentTarget.value)}></textarea>
      {#if query}<button type="button" class="clear" aria-label="Clear query" onclick={() => { query = ''; onquerychange?.(''); }}><IntelligenceIcon name="close" size={18} /></button>{/if}
    </div>
    <div class="run-action">
      {#if runScope}<span class="run-scope" id="lookup-run-scope">{runScope}</span>{/if}
      <button class="primary" aria-describedby={runScope ? 'lookup-run-scope' : undefined} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={loading || !entryCount || inputTooLarge || Boolean(lookupDisabled)}>
        {loading ? 'Looking up…' : entryCount > 1 ? `Open ${Math.min(entryCount, entryLimit)} in Bulk` : 'Run lookup'}
      </button>
    </div>
  </div>
  {#if inputTooLarge}<p class="error" role="alert">The pasted domain list exceeds the 2 MiB or bounded row and cell limit. Reduce it before continuing.</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <p class="input-help">
    {entryCount > 1
      ? `${entryCount} unique entries detected. Multiple entries continue in Bulk${duplicateCount ? `; ${duplicateCount} duplicate${duplicateCount === 1 ? '' : 's'} removed` : ''}.`
      : 'Lists accept commas, semicolons, tabs or new lines.'}
    <span class="shortcut-hint">Press Ctrl+Enter or <CommandKey />+Enter to run.</span>
  </p>
  {#if task === 'incident'}
    <p class="incident-input-note">By default, only the URL's hostname is sent into Lookup. The full URL stays in this tab unless you keep it in a Case or select URL collection below.</p>
  {/if}
  {#if loading}
    <div class="loading-note">
      <span class="spinner" aria-hidden="true"></span>
      <div class="loading-copy">
        <p role="status">{loadingDetail}</p>
        <p class="loading-meta"><strong>{elapsedLabel}</strong><span>{deadlineLabel}</span></p>
        <p class="loading-caveat">Only the final validated response can be retained. Cancelling stops waiting here; requests the server has already started may still finish.</p>
      </div>
      <button type="button" class="btn cancel-lookup" onclick={oncancel}>Cancel lookup</button>
    </div>
    {#if deepMode}<LookupSourceProgress progress={sourceProgress} />{/if}
  {/if}
  <!-- The analyst question and depth shape the next run or how a result is presented, so they stay outside the collapsible setup. -->
  {@render guidance?.()}

  <fieldset class="lookup-mode" disabled={loading}>
    <legend>Lookup depth</legend>
    <div class="mode-options" role="radiogroup" aria-label="Lookup depth">
      <label class:active={lookupMode === 'fast'}>
        <input type="radio" name="lookup-depth" value="fast" bind:group={lookupMode}>
        <span><strong>Fast</strong><small>Registration first</small></span>
      </label>
      <label class:active={lookupMode === 'deep'}>
        <input type="radio" name="lookup-depth" value="deep" bind:group={lookupMode}>
        <span><strong>Deep</strong><small>Detailed evidence</small></span>
      </label>
    </div>
    <p id="lookup-depth-detail" hidden={setupHidden}>{lookupMode === 'deep'
      ? domainEligible ? 'Deep adds WHOIS, web, DNS, TLS, registrar RDAP, and selected intelligence requests, so it may take longer.'
        : targetType === 'asn' ? 'Deep adds separately attributed WHOIS evidence to ASN registration. Domain, website and DNS enrichment do not apply.'
        : targetType === 'ipv4' || targetType === 'ipv6' ? 'Deep adds WHOIS and eligible public-address reverse DNS. Domain, website and TLS enrichment do not apply.'
        : 'Deep collects only families eligible for the admitted target. Review a supported single target below; lists continue in Bulk.'
      : 'Fast checks registration evidence. Domains may need a DNS fallback. It skips website, WHOIS and enrichment checks.'}</p>
  </fieldset>
  {#if collapsible}
    <button class="setup-toggle" type="button" aria-expanded={setupOpen} aria-controls={setupControlIds} onclick={() => setupOpen = !setupOpen}>
      <DisclosureToggleIcon expanded={setupOpen} /> Lookup options
    </button>
  {/if}
  <div id="lookup-setup" class="setup" data-lookup-setup hidden={setupHidden}>
  {#if !lookupDisabled && preflight.sources.some(source => source.state === 'disabled')}
    <p class="feature-disabled" role="note">Some planned sources are disabled by deployment policy. Review the collection preflight; results will identify unevaluated evidence.</p>
  {/if}

  {#if selectedUrlEligible}
    <fieldset class="intelligence-options" disabled={loading || !deepMode}>
      <legend>Website target</legend>
      <label class="intelligence-option choice"><input type="checkbox" bind:checked={collectSelectedUrl}> <span><strong>Collect the selected URL instead of the homepage</strong> Sends its path and query to the website and follows bounded redirects. The fragment is not sent.</span></label>
      {#if collectSelectedUrl}<p class="intelligence-hint">Retained HTTP provenance omits queries. Paths and page-derived text can still be sensitive; review evidence before sharing.</p>{/if}
    </fieldset>
  {/if}

  {#if websiteObservationSupported || intelligenceOptionCount}
  <details class="optional-sources">
    <summary>Optional sources <span>{selectedSourceCount ? `${selectedSourceCount} selected for Deep` : 'None selected'}</span></summary>
  {#if websiteObservationSupported}
    <fieldset class="intelligence-options">
      <legend>Optional disclosure contact</legend>
      <p class="intelligence-hint">This starts one bounded HTTPS collection at the standardised security.txt location on the exact hostname entered.</p>
      <label class="intelligence-option choice"><input type="checkbox" bind:checked={includeSecurityTxt} disabled={!deepMode || !securityTxtEligible}> <span><strong>Retrieve security.txt contacts</strong> Collects published contact, policy, expiry, language, and encryption references. Publication does not authorise security testing.</span></label>
    </fieldset>
  {/if}

  {#if intelligenceOptionCount}
    <fieldset class="intelligence-options">
      <legend>Optional third-party intelligence</legend>
      <p class="intelligence-hint">Each selected source receives only the registrable domain for a deep single-domain lookup. Nothing is submitted for scanning or reporting.</p>
      {#if externalIntelligenceSupported}
        <label class="intelligence-option choice"><input type="checkbox" bind:checked={includeExternalIntelligence} disabled={!deepMode || !domainEligible}> <span><strong>Search archived URLscan verdicts</strong> Searches archived domain verdicts.</span></label>
      {/if}
      {#if malwareHostIntelligenceSupported}
        <label class="intelligence-option choice"><input type="checkbox" bind:checked={includeMalwareHostIntelligence} disabled={!deepMode || !domainEligible}> <span><strong>Search malware-distribution records</strong> Searches existing host records; no URL or sample is provided.</span></label>
      {/if}
      {#if malwareIocIntelligenceSupported}
        <label class="intelligence-option choice"><input type="checkbox" bind:checked={includeMalwareIocIntelligence} disabled={!deepMode || !domainEligible}> <span><strong>Search malware infrastructure records</strong> Searches retained infrastructure indicators; no IOC or sample is provided.</span></label>
      {/if}
    </fieldset>
  {/if}

  </details>
  {/if}

  <CollectionPreflight {preflight} />
  </div>
</form>

<div id="lookup-setup-more" data-lookup-setup hidden={setupHidden}>
  {#if entryCount === 1 && !inputTooLarge}
    <details class="cli-bridge" bind:open={cliOpen}><summary>Continue in the CLI</summary>
      {#if cliOpen}<DeferredSurface load={() => import('./LookupCliBridge.svelte')} props={{query,mode:lookupMode,selectedUrl:collectSelectedUrl && deepMode && selectedUrlEligible,selectedSources:selectedSourceCount}} loadingLabel="Preparing CLI setup…" unavailableLabel="CLI setup is unavailable. The public command reference remains available." />{/if}
    </details>
  {/if}
</div>

<style>
  .cli-bridge{margin-top:16px;min-width:0;padding:var(--card-pad)}.cli-bridge>summary{min-height:44px}
  .search{padding:var(--card-pad)}
  .search-label{display:block;margin-bottom:9px;font:700 var(--text-sm)/1.4 var(--mono);text-wrap:balance}
  .input-row{display:flex;flex-wrap:wrap;gap:10px}
  .input-row .query-field{flex:1 1 16rem}
  .run-action{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:6px 12px;max-width:100%;margin-inline-start:auto}
  .run-action .primary{min-height:44px}
  .run-scope{max-width:19ch;color:var(--muted);font:600 var(--text-xs)/1.4 var(--font-sans);text-align:end;text-wrap:balance}
  .query-field{position:relative;min-width:0}
  .query-field textarea{display:block;width:100%;min-height:54px;padding:14px 48px 10px 12px;background:rgb(var(--bg-rgb) / .78);font-family:var(--mono);font-size:var(--text-sm)}
  .clear{position:absolute;right:7px;top:9px;display:grid;place-items:center;width:34px;height:34px;border:0;background:none;color:inherit}
  .setup-toggle{display:inline-flex;align-items:center;gap:8px;min-height:44px;margin-top:4px;padding:0;border:0;background:none;color:var(--text);font:650 var(--text-xs) var(--font-heading);cursor:pointer}
  .setup-toggle:hover{color:var(--accent)}
  .setup-toggle:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:var(--radius-sm)}
  .setup[hidden],#lookup-setup-more[hidden]{display:none}
  .input-help{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .input-help span{display:inline-block;margin-left:6px;color:var(--muted);font-family:var(--mono)}
  @media(max-width:600px),(hover:none) and (pointer:coarse){.input-help .shortcut-hint{display:none}}
  .incident-input-note{margin:8px 0 0;padding:8px 10px;border-left:3px solid var(--interface-accent);background:rgb(var(--interface-accent-rgb) / .06);color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .lookup-mode{margin:12px 0 0;padding:0;border:0}
  .lookup-mode legend{margin-bottom:8px;color:var(--text);font:700 var(--text-xs) var(--mono)}
  .mode-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;max-width:520px}
  .mode-options label{display:flex;gap:9px;align-items:center;min-width:0;min-height:44px;padding:8px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:rgb(var(--bg-rgb) / .54);cursor:pointer}
  .mode-options label.active{border-color:rgb(var(--accent-rgb) / .72);background:rgb(var(--accent-rgb) / .12)}
  .mode-options input{flex:0 0 auto}
  .mode-options span{display:flex;flex-wrap:wrap;gap:3px 8px;align-items:baseline;min-width:0}
  .mode-options strong{font:700 var(--text-sm) var(--mono)}
  .mode-options small{color:var(--muted);font-size:var(--text-2xs)}
  .lookup-mode p,.loading-note{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .loading-note{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:start;gap:9px;padding:10px 12px;border:1px solid rgb(var(--accent-rgb) / .32);border-radius:var(--radius-md);background:rgb(var(--accent-rgb) / .08)}
  .loading-copy{min-width:0}.loading-note p{margin:0}
  .loading-meta{display:flex;flex-wrap:wrap;gap:5px 12px;margin-top:7px!important;font:650 var(--text-2xs) var(--mono)}
  .loading-meta strong{color:var(--text);font-variant-numeric:tabular-nums}
  .loading-meta span{color:var(--muted)}
  .loading-caveat{margin-top:8px!important;color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .cancel-lookup{min-height:34px;padding:6px 9px;white-space:nowrap}
  .spinner{flex:0 0 auto;width:13px;height:13px;margin-top:2px;border:2px solid rgb(var(--accent-rgb) / .28);border-top-color:var(--accent);border-radius:50%;animation:lookup-spin .8s linear infinite}
  @keyframes lookup-spin{to{transform:rotate(360deg)}}
  @media(prefers-reduced-motion:reduce){.spinner{animation:none;border-color:var(--accent)}}
  .optional-sources{margin-top:12px;border-top:1px solid var(--border)}
  .optional-sources>summary{padding:12px 0;cursor:pointer;font:650 var(--text-xs) var(--font-heading)}
  .optional-sources>summary>span{margin-left:8px;color:var(--muted);font-weight:400}
  .intelligence-options{margin:10px 0 0;padding:0 0 12px;border:0;min-width:0}
  .intelligence-options legend{margin-bottom:8px;color:var(--text);font:700 var(--text-xs) var(--mono)}
  .intelligence-hint{margin:0 0 10px;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .intelligence-option{margin:8px 0 0}
  .intelligence-option span{color:var(--muted)}
  @media(max-width:600px){
    .search-label{font-family:var(--font-heading);font-size:var(--text-xs)}
    .input-row .query-field,.run-action{flex-basis:100%}
    .run-scope{flex:1;max-width:none;min-width:8ch;text-align:start;overflow-wrap:anywhere}
    .run-action .primary:only-child{width:100%}
    .loading-note{grid-template-columns:auto minmax(0,1fr)}
    .cancel-lookup{grid-column:2;justify-self:start}
  }
</style>
