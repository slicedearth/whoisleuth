<script lang="ts">
  import LookupEntry from '#lib/components/LookupEntry.svelte';
  import type { Snippet } from 'svelte';
  import type { Capability } from '#lib/capabilities.ts';
  import { buildLookupCollectionPreflight } from '#lib/analysis/collection-preflight.ts';
  import { eligibleLookupOptionalSources, type LookupTargetType } from '#lib/analysis/lookup-page-actions.ts';
  import PlatformShortcut from './PlatformShortcut.svelte';
  import CollectionPreflight from '#lib/components/CollectionPreflight.svelte';
  import LookupSourceProgress from '#lib/components/LookupSourceProgress.svelte';
  import type { LookupProgressUpdate } from '../../../../lib/lookup-progress-http.mts';
  import { MAX_DOMAIN_INPUT_CHARACTERS } from '#lib/analysis/utils.ts';
  import { MAX_HANDOFF_CANDIDATES } from '#lib/candidate-handoff-core.ts';
  import { canonicalRegistrableDomain } from '../../../../packages/analysis/registrable-domain.mts';
  import { prepareLookupCollectionTarget, hasLookupUrlScheme, prepareSelectedLookupUrl } from '../../../../packages/evidence/lookup-target.mts';
  import DeferredSurface from './DeferredSurface.svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';

  let fieldInput = $state<HTMLTextAreaElement>();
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
    inputError,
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
    inputError: string;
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
  const excess = $derived(Math.max(0, entryCount - MAX_HANDOFF_CANDIDATES));
  const inputBlocked = $derived(!entryCount || inputTooLarge || Boolean(inputError) || excess > 0);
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
  const hasOptions = $derived(websiteObservationSupported || intelligenceOptionCount > 0);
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
    if (entryCount > 1 || inputTooLarge || lookupDisabled) return '';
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
  type Panel = 'question' | 'sources' | 'plan';
  let panel = $state<Panel | ''>('');
  function togglePanel(next: Panel) {
    panel = panel === next ? '' : next;
  }
  let cliOpen = $state(false);
  // Hidden rather than unmounted, so drafts and open disclosures survive collapsing.
  const setupHidden = $derived(collapsible && !setupOpen);
  const setupControlIds = $derived(['lookup-depth-detail', 'lookup-setup', 'lookup-setup-more', setupControls].filter(Boolean).join(' '));

  const interpretation = $derived.by(() => {
    if (inputBlocked || entryCount !== 1 || query.length > 8192) return null;
    try {
      const host = prepareLookupCollectionTarget(query);
      const registration = canonicalRegistrableDomain(host);
      const url = hasLookupUrlScheme(query.trim());
      return url || (registration && registration !== host) ? {host, registration, url} : null;
    } catch { return null; }
  });
  $effect(() => {
    query;
    const field = fieldInput;
    if (!field) return;
    function size() {
      if (!field?.clientWidth) return;
      field.style.height = 'auto';
      field.style.height = Math.min(180, field.scrollHeight + 2) + 'px';
    }
    size();
    window.addEventListener('resize',size);
    return () => window.removeEventListener('resize',size);
  });
  function handleQueryKeydown(event: KeyboardEvent) {
    if (
      event.key !== 'Enter'
      || (!event.metaKey && !event.ctrlKey)
      || event.isComposing
      || event.repeat
      || loading
      || inputBlocked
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
  <div class="lookup-mode">
    <LookupEntry bind:depth={lookupMode} disabled={loading}>
      {#snippet field()}
        <div class="query-field">
          <textarea bind:this={fieldInput} id="query" autocapitalize="none" autocorrect="off" inputmode="url" enterkeyhint="enter" bind:value={query} maxlength={MAX_DOMAIN_INPUT_CHARACTERS} placeholder="Domain, IP address or ASN" autocomplete="off" spellcheck="false" rows="1" onkeydown={handleQueryKeydown} oninput={(event) => onquerychange?.(event.currentTarget.value)}></textarea>
          {#if query}<button type="button" class="clear" aria-label="Clear query" onclick={() => { query = ''; onquerychange?.(''); }}><IntelligenceIcon name="close" size={18} /></button>{/if}
        </div>
      {/snippet}
      {#snippet action()}
        <button class="primary" aria-describedby={runScope ? 'lookup-run-scope' : undefined} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={loading || inputBlocked || Boolean(lookupDisabled)}>
          {loading ? 'Looking up…' : excess ? `${excess} over Bulk limit` : entryCount > 1 ? `Open ${entryCount} in Bulk` : 'Run lookup'}
        </button>
      {/snippet}
    </LookupEntry>
    {#if interpretation}
      <div class="interpreted">
        <span>{interpretation.url ? (deepMode && collectSelectedUrl && selectedUrlEligible ? 'Selected page on' : 'Hostname only · not the page') : 'Hostname'} <bdi>{interpretation.host}</bdi></span>
        {#if interpretation.registration && interpretation.registration !== interpretation.host}<span>Registration <bdi>{interpretation.registration}</bdi></span>{/if}
      </div>
    {/if}
      {#if runScope}<span class={['run-scope', { extended: runScope !== 'Fast' && runScope !== 'Deep' }]} id="lookup-run-scope">Depth: {runScope}</span>{/if}
    <p id="lookup-depth-detail" hidden={setupHidden}>{lookupMode === 'deep'
      ? domainEligible ? 'Adds WHOIS, web, DNS, TLS, registrar RDAP and selected sources.'
        : targetType === 'asn' ? 'ASN registration plus WHOIS. No domain, web or DNS checks.'
        : targetType === 'ipv4' || targetType === 'ipv6' ? 'Adds WHOIS and eligible reverse DNS. No domain, web or TLS checks.'
        : 'Deep checks depend on the target. Lists open in Bulk.'
      : 'Registration only, with DNS fallback for domains.'}</p>
  </div>
  {#if inputTooLarge}<p class="error" role="alert">The pasted domain list exceeds the 2 MiB or bounded row and cell limit. Reduce it before continuing.</p>{/if}
  {#if inputError}<p class="error" role="alert">{inputError}</p>{/if}
  {#if excess}<p class="error" role="alert">Remove {excess} entr{excess === 1 ? 'y' : 'ies'} to meet the {MAX_HANDOFF_CANDIDATES} entry limit before opening Bulk.</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <p class="input-help">
    {entryCount > 1
      ? `${entryCount} unique entries detected${duplicateCount ? `; ${duplicateCount} duplicate${duplicateCount === 1 ? '' : 's'} removed` : ''}.`
      : 'Lists: commas or new lines.'}
    {#if entryCount > 1 || query.includes('://')}Put each URL on its own line or quote its CSV field.{/if}
    <span class="shortcut-hint">Press <PlatformShortcut keyName="Enter" /> to run.</span>
  </p>
  {#if task === 'incident'}
    <p class="incident-input-note">By default, only the URL's hostname is sent into Lookup. The full URL stays in this tab unless you keep it in a Case or select URL collection below.</p>
  {/if}
  {#if loading && !collapsible}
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
  <div class="collection-controls">
  {#if collapsible}
    <button class="btn setup-toggle utility-action" type="button" aria-expanded={setupOpen} aria-controls={setupControlIds} onclick={() => setupOpen = !setupOpen}>
      Lookup options
    </button>
  {/if}
  <div id="lookup-setup" class="setup" data-lookup-setup hidden={setupHidden}>
    <div class="setup-choices" role="group" aria-label="Plan your lookup">
      <button type="button" aria-pressed={panel === 'question'} onclick={() => togglePanel('question')}>Analyst question</button>
      {#if hasOptions}
        <button type="button" aria-pressed={panel === 'sources'} onclick={() => togglePanel('sources')}>
          Optional sources{#if selectedSourceCount} ({selectedSourceCount}){/if}
        </button>
      {/if}
      <button type="button" aria-pressed={panel === 'plan'} onclick={() => togglePanel('plan')}>Request plan</button>
    </div>
    <div hidden={panel!=='question'}>{@render guidance?.()}</div>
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

    {#if hasOptions}
      <div class="optional-sources" hidden={panel !== 'sources'}>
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

      </div>
  {/if}

  </div>
  <div class="request-plan" hidden={panel!=='plan'}>{#if panel==='plan'}<CollectionPreflight {preflight} open />{/if}</div>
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
  .interpreted{display:flex;gap:3px 14px;flex-wrap:wrap;align-items:center;justify-content:space-between}
  .interpreted{justify-content:start;margin-top:8px;font-size:var(--text-xs);color:var(--muted);overflow-wrap:anywhere}
  .interpreted bdi{font:600 var(--text-sm)/1.5 var(--mono);color:var(--text)}

  .setup-choices{display:flex;gap:0 22px;flex-wrap:wrap;align-items:center;margin-top:16px;border-block:1px solid var(--border)}
  .setup-choices button{font:520 .87rem/1.4 var(--font-sans);padding:2px 0 0;min-height:46px;background:none;border:none;border-radius:0;border-bottom:2px solid transparent;color:var(--accent)}
  .setup-choices button[aria-pressed=true]{border-color:var(--accent2);color:var(--text)}
  .setup-choices button:hover{text-decoration:underline;text-underline-offset:.23em}
  .request-plan :global(.collection-preflight>summary){display:none}
  .request-plan :global(.collection-preflight){border:none;background:none;margin:0}
  .request-plan :global(.preflight-body){border:0}
  .search .optional-sources{padding:0;border:0}
  @media(max-width:540px){
    .setup-choices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 6px;margin-top:6px}
    .setup-choices button{height:100%;font-size:var(--text-xs);white-space:normal;text-wrap:balance;overflow-wrap:anywhere}
  }
  .cli-bridge{margin-top:16px;min-width:0;padding:var(--card-pad)}.cli-bridge>summary{min-height:44px}
  .search{padding:var(--card-pad)}
  .search-label{display:block;margin-bottom:9px;font:700 var(--text-sm)/1.4 var(--font-sans);text-wrap:balance}
  .run-scope{display:block;color:var(--text);font:650 var(--text-xs)/1.45 var(--font-sans);margin-top:8px}
  .lookup-mode:has(#lookup-depth-detail:not([hidden])) .run-scope:not(.extended){position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .query-field{position:relative;min-width:0}
  .query-field textarea{padding:13px 48px 13px 12px}
  .clear{position:absolute;right:7px;top:9px;display:grid;place-items:center;width:34px;height:34px;border:0;background:none;color:inherit}
  .collection-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:8px;min-width:0}
  .setup-toggle{font-size:var(--text-xs)}
  .collection-controls .setup{min-width:0;flex:1 0 100%}
  .collection-controls :global(.collection-preflight){min-width:0;flex:1 1 15rem;margin-top:0}
  .collection-controls :global(.collection-preflight[open]){flex-basis:100%}
  .setup[hidden],#lookup-setup-more[hidden]{display:none}
  .input-help{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .input-help span{display:inline-block;margin-left:6px;color:var(--muted)}
  @media(max-width:600px),(hover:none) and (pointer:coarse){.input-help .shortcut-hint{display:none}}
  .incident-input-note{margin:8px 0 0;padding:8px 10px;border-left:3px solid var(--interface-accent);background:rgb(var(--interface-accent-rgb) / .06);color:var(--muted);font-size:var(--text-xs);line-height:1.5}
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
  .intelligence-options{margin:10px 0 0;padding:0 0 12px;border:0;min-width:0}
  .intelligence-options legend{margin-bottom:8px;color:var(--text);font:700 var(--text-xs) var(--font-sans)}
  .intelligence-hint{margin:0 0 10px;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .intelligence-option{margin:8px 0 0}
  .intelligence-option span{color:var(--muted)}
  @media(max-width:600px){
    .search-label{font-size:var(--text-xs)}
    .loading-note{grid-template-columns:auto minmax(0,1fr)}
    .cancel-lookup{grid-column:2;justify-self:start}
  }
</style>
