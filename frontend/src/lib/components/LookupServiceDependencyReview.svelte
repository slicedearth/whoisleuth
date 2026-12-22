<script lang="ts">
  import type { ServiceDependencyReview } from '#lib/analysis/service-dependency-review.ts';
  import type { AlpnOutcome, HttpsSettingsView } from '#lib/analysis/lookup-https-settings.ts';
  import BoundedRelationshipMap from '#lib/components/BoundedRelationshipMap.svelte';
  import type {
    ForceGraphLinkInput,
    ForceGraphNodeInput,
  } from '#lib/analysis/visualization-models.ts';

  type TechnologyFinding = { id: string; name: string; category: string; confidence: string };
  type LibraryFinding = { id: string; name: string; version: string };

  let {
    review,
    target = 'Lookup target',
    technologies = [],
    libraries = [],
    authorizedScope = $bindable(''),
    falsePositiveTargets = $bindable(''),
    setAuthorizedScope,
    setFalsePositiveTargets,
    httpsSettings = null,
  }: {
    review: ServiceDependencyReview;
    httpsSettings?: HttpsSettingsView | null;
    target?: string;
    technologies?: TechnologyFinding[];
    libraries?: LibraryFinding[];
    authorizedScope?: string;
    falsePositiveTargets?: string;
    setAuthorizedScope?: (value: string) => void;
    setFalsePositiveTargets?: (value: string) => void;
  } = $props();

  const dependencyMap = $derived.by(() => {
    const rootId = 'lookup-target';
    const nodes = new Map<string, ForceGraphNodeInput>([[
      rootId,
      { id: rootId, label: target || 'Lookup target', kind: 'target' },
    ]]);
    const links: ForceGraphLinkInput[] = [];
    for (const [index, dependency] of review.dependencies.entries()) {
      const id = `dependency-${index}`;
      nodes.set(id, {
        id,
        label: dependency.target,
        kind: 'dependency',
        detail: [
          dependency.recordType,
          dependency.relation,
          dependency.serviceFamily,
          dependency.scope === 'authorized' ? 'within reviewed scope' : dependency.scope === 'outside' ? 'outside reviewed scope' : '',
        ].filter(Boolean).join(' · '),
      });
      links.push({
        id: `dependency-link-${index}`,
        source: rootId,
        target: id,
        kind: 'observed',
        detail: dependency.provenance,
      });
    }
    for (const [index, technology] of technologies.entries()) {
      const id = `technology-${technology.id || index}`;
      nodes.set(id, {
        id,
        label: technology.name,
        kind: 'technology',
        detail: `${technology.category} · ${technology.confidence} signature strength`,
      });
      links.push({
        id: `technology-link-${index}`,
        source: rootId,
        target: id,
        kind: 'derived',
        detail: 'Derived from already-collected static page and response evidence.',
      });
    }
    for (const [index, library] of libraries.entries()) {
      const id = `library-${library.id || index}`;
      nodes.set(id, {
        id,
        label: `${library.name} ${library.version}`.trim(),
        kind: 'technology',
        detail: 'Passive component catalogue match',
      });
      links.push({
        id: `library-link-${index}`,
        source: rootId,
        target: id,
        kind: 'derived',
        detail: 'Derived from already-captured bounded script evidence.',
      });
    }
    return { nodes: [...nodes.values()], links };
  });
  const unreviewed = $derived(Object.entries(review.unreviewedRecords).filter(([, count]) => count > 0));

  function dependencyStateLabel(dependency: ServiceDependencyReview['dependencies'][number]): string {
    if (dependency.state !== 'unsupported') return dependency.state.replaceAll('_', ' ');
    return dependency.relation === 'in_domain' ? 'within domain' : 'not classified';
  }

  function qualificationLabel(dependency: ServiceDependencyReview['dependencies'][number]): string {
    const value = dependency.qualification;
    if (value === 'unsupported_provider') return 'no catalogue match';
    if (value === 'catalogue_stale') return 'catalogue review overdue';
    if (value === 'known_deprovision_pattern') return dependency.titleCue?.scope === 'provider_phrase' ? 'provider page phrase' : 'generic page-error title';
    return value.replaceAll('_', ' ');
  }

  const ALPN_OUTCOME: Readonly<Record<AlpnOutcome, string>> = {
    negotiated: 'the sample to the same name and port negotiated it; the sample did not use this record',
    offered_not_selected: 'the sample to the same name and port offered it but it was not selected; not evidence that it is unsupported',
    not_tested_quic: 'not tested: the sample used TCP, which cannot negotiate HTTP/3; not evidence of a mismatch',
    not_tested: 'not tested by the sample',
    other_endpoint: 'not tested: advertised for another name, target or port than the sample used',
  };
  const ADVERTISED_STATE = {
    alias_only: 'Only alias-mode records were advertised; their targets are listed above as dependencies.',
    advisory_only: 'DNS published only an alias record with no target, which states that the service is unavailable at this name.',
    none: 'The resolver returned no HTTPS record for this name at the time shown. That does not show that none exists elsewhere or later.',
    unavailable: 'The HTTPS record answer failed, was incomplete or discarded records, so it does not show what was advertised or whether a record exists.',
  } as const;
  const untestedSettings = $derived(httpsSettings ? [
    httpsSettings.untested.otherTarget ? 'another target name' : '',
    httpsSettings.untested.unreadableTarget ? 'a target that could not be read' : '',
    httpsSettings.untested.otherPort ? 'another port' : '',
    httpsSettings.untested.addressHints ? 'address hints' : '',
    httpsSettings.untested.ech ? 'Encrypted ClientHello (ECH)' : '',
  ].filter(Boolean) : []);
</script>

<details class="dependency-review card">
  <summary>
    <span class="disclosure-heading">
      <span class="evidence-summary-title" role="heading" aria-level="4">Service dependency review</span>
      <span class={['review-status', { attention: review.state === 'review' }]}>{review.label}</span>
    </span>
  </summary>
  <div class="body">
    {#if unreviewed.length}
      <p role="note">Records not reviewed: {unreviewed.map(([kind, count]) => `${count} ${kind}`).join(', ')}. Their validity and dependencies are unknown. The accepted DNS records remain available in DNS evidence.</p>
    {/if}
    <p class="intro">Review the DNS and HTTP dependencies observed in this Lookup. Nameserver and mail targets are shown for context. Targets are not contacted or tested.</p>
    <p class="intro">{#if review.observedAt}DNS and HTTP evidence observed <time datetime={review.observedAt}>{review.observedAt}</time>{review.observationAgeDays === null ? '' : ` · ${review.observationAgeDays} day${review.observationAgeDays === 1 ? '' : 's'} old`}{:else}Observation time not retained{/if}. Catalogue age is shown separately on each matched row; a fresh Lookup does not renew the catalogue.</p>
    <label class="scope-control">
      <span>Reviewed service scope <small>Optional, local to this Lookup view</small></span>
      <textarea
        value={authorizedScope}
        oninput={(event)=>{authorizedScope=(event.currentTarget as HTMLTextAreaElement).value;setAuthorizedScope?.(authorizedScope);}}
        rows="2"
        maxlength="1200"
        placeholder="Expected service target or namespace, one per line"
        aria-describedby="dependency-scope-help"
      ></textarea>
      <small id="dependency-scope-help">Enter only targets or parent namespaces you have confirmed as expected.</small>
    </label>
    <label class="scope-control">
      <span>Reviewed false positives <small>Optional, local to this Lookup view</small></span>
      <textarea
        value={falsePositiveTargets}
        oninput={(event)=>{falsePositiveTargets=(event.currentTarget as HTMLTextAreaElement).value;setFalsePositiveTargets?.(falsePositiveTargets);}}
        rows="2"
        maxlength="1200"
        placeholder="Exact observed target, one per line"
        aria-describedby="dependency-false-positive-help"
      ></textarea>
      <small id="dependency-false-positive-help">Exclude only a target you have reviewed. This changes the local review label without deleting or rewriting the observed DNS or HTTP evidence.</small>
    </label>
    <BoundedRelationshipMap
      headingLevel={5}
      title="Observed services and technology"
      description="The target is connected to observed DNS dependencies and separately derived static technology indicators. Dashed lines identify derived indicators."
      nodes={dependencyMap.nodes}
      links={dependencyMap.links}
    />
    {#if review.dependencies.length}
      <div class="dependency-grid independent-grid">
        {#each review.dependencies as dependency}
          <article class={{ attention: dependency.state === 'candidate' || dependency.state === 'unresolved' }}>
            <header><span>{dependency.recordType}</span><strong>{dependencyStateLabel(dependency)}</strong></header>
            <code>{dependency.target}</code>
            {#if dependency.serviceFamily}<p class="classification">{dependency.serviceFamily}{dependency.catalogueFreshness === 'current' ? '' : ' · catalogue review overdue'}</p>{/if}
            {#if dependency.signatureReviewedAt || dependency.signatureProvenance}
              <p>{dependency.signatureProvenance ?? 'Reviewed local service catalogue'}{dependency.signatureReviewedAt ? ` · reviewed ${dependency.signatureReviewedAt}` : ''}</p>
            {/if}
            {#if dependency.titleCue}
              <p>Page title <q>{dependency.titleCue.title}</q> observed at <code class="inline">{dependency.titleCue.finalHost}</code>{dependency.titleCue.scope === 'generic_page_error' ? ' · generic wording, not provider-specific' : ''}</p>
            {/if}
            {#if dependency.signatureSource || dependency.signatureLicense || dependency.signatureCatalogDigestSha256}
              <details class="signature-context">
                <summary>Signature provenance</summary>
                <dl>
                  {#if dependency.signatureSource}<div><dt>Source</dt><dd>{dependency.signatureSource}</dd></div>{/if}
                  {#if dependency.signatureLicense}<div><dt>Licence</dt><dd>{dependency.signatureLicense}</dd></div>{/if}
                  {#if dependency.signatureEvidenceTypes?.length}<div><dt>Evidence</dt><dd>{dependency.signatureEvidenceTypes.map((item) => item.replaceAll('_', ' ')).join(', ')}</dd></div>{/if}
                  {#if dependency.signatureSourceDate}<div><dt>Source date</dt><dd>{dependency.signatureSourceDate}{dependency.signatureSourceAgeDays === undefined ? '' : ` · ${dependency.signatureSourceAgeDays} days old`}</dd></div>{/if}
                  {#if dependency.catalogueFreshness}<div><dt>Catalogue</dt><dd>{dependency.catalogueFreshness === 'current' ? 'Within its review window' : dependency.catalogueFreshness === 'stale' ? 'Past its review window; family label overdue and title cue withheld' : 'Undated; family label not current and title cue withheld'}</dd></div>{/if}
                  {#if dependency.signatureCatalogDigestSha256}<div><dt>Catalogue digest</dt><dd><code>{dependency.signatureCatalogDigestSha256}</code></dd></div>{/if}
                  {#if dependency.signatureGuidanceUrls?.length}<div><dt>Provider guidance</dt><dd><ul class="guidance">{#each dependency.signatureGuidanceUrls as url}<li><a href={url} target="_blank" rel="noopener noreferrer">{new URL(url).hostname}<span class="sr-only"> custom-domain guidance (opens in a new tab)</span></a></li>{/each}</ul></dd></div>{/if}
                </dl>
              </details>
            {/if}
            {#if dependency.qualification !== 'not_applicable'}
              <p class="qualification">{qualificationLabel(dependency)}</p>
            {/if}
            {#if dependency.scope !== 'unspecified'}
              <p class={['scope-state', { 'scope-match': dependency.scope === 'authorized' }]}>
                {dependency.scope === 'authorized' ? 'Within reviewed scope' : 'Outside reviewed scope'}
              </p>
            {/if}
            <p>{dependency.detail}</p>
            {#if dependency.qualification !== 'not_applicable'}<p>{dependency.qualificationDetail}</p>{/if}
            <small>{dependency.provenance}</small>
          </article>
        {/each}
      </div>
    {/if}
    {#if httpsSettings}
      {const { advertised, sample } = $derived(httpsSettings)}
      <section class="https-settings" aria-labelledby="https-settings-title">
        <h5 id="https-settings-title">Advertised HTTPS settings beside the TLS sample</h5>
        <div class="https-sides">
          <div>
            <p class="side-heading">Advertised by DNS</p>
            <p class="scope">HTTPS record for <code>{advertised.name ?? 'the observed name'}</code> · {#if advertised.observedAt}observed <time datetime={advertised.observedAt}>{advertised.observedAt}</time>{:else}observation time not retained{/if}</p>
            {#if advertised.state === 'service'}
              <ul>
                {#each advertised.services as item, index (index)}
                  <li>Priority {item.priority} · {#if item.targetIsOwner}same name{:else if item.target}target <code>{item.target}</code>{:else}target not readable{/if} · ALPN {item.alpn.length ? item.alpn.join(', ') : 'none listed'}{item.defaultAlpn ? ' (http/1.1 implied)' : ''} · {item.port === null ? 'default port' : `port ${item.port}`}{item.addressHints ? ' · address hints' : ''}{item.ech ? ' · ECH configuration' : ''}</li>
                {/each}
              </ul>
              {#if advertised.omittedServices}<p>{advertised.omittedServices} more service record{advertised.omittedServices === 1 ? '' : 's'} not listed here; see DNS evidence.</p>{/if}
            {:else}
              <p>{ADVERTISED_STATE[advertised.state]}</p>
            {/if}
            {#if advertised.unavailableAdvisory && advertised.state !== 'advisory_only'}<p>DNS also published an alias record with no target, which states that the service is unavailable at this name.</p>{/if}
            {#if advertised.unavailableAdvisory}<p>This advisory is what DNS stated. It is not a reachability finding and names no target.</p>{/if}
            {#if advertised.answerIncomplete && advertised.state !== 'unavailable'}<p>The answer was incomplete, so other records may exist.</p>{/if}
          </div>
          <div>
            <p class="side-heading">Negotiated by the retained TLS sample</p>
            {#if sample}
              <p class="scope">One TCP connection to <code>{sample.sniHost ?? 'an unrecorded server name'}</code> on port {sample.port} · {#if sample.observedAt}observed <time datetime={sample.observedAt}>{sample.observedAt}</time>{:else}observation time not retained{/if}</p>
              <p>{sample.protocol ?? 'TLS version not retained'} · ALPN {sample.alpn ?? 'none selected'} (offered {sample.offered.join(', ')})</p>
              <p>The sample connects to the server name on port {sample.port} and does not read or use HTTPS records.</p>
            {:else}
              <p>No TLS sample was retained in this Lookup.</p>
            {/if}
          </div>
        </div>
        {#if httpsSettings.differentNames}<p>The record name and the sample's server name differ, so they describe different scopes.</p>{/if}
        {#if httpsSettings.alpn.length}
          <ul class="alpn-outcomes" aria-label="Advertised ALPN identifiers">
            {#each httpsSettings.alpn as item (item.id)}<li><code>{item.id}</code> · {sample ? ALPN_OUTCOME[item.outcome] : 'not tested: no TLS sample was retained'}</li>{/each}
          </ul>
        {/if}
        {#if untestedSettings.length}<p>Not tested by the sample: {untestedSettings.join(', ')}.</p>{/if}
        <p class="limit">DNS settings are what was advertised at their time; the sample is one handshake at its own time. A setting the sample did not exercise is not tested and is not evidence of a mismatch.</p>
      </section>
    {/if}
    <section class="next-steps" aria-labelledby="dependency-next-steps-title">
      <h5 id="dependency-next-steps-title">Manual verification</h5>
      <ol>{#each review.nextSteps as step}<li>{step}</li>{/each}</ol>
    </section>
    <details class="limits">
      <summary>Interpretation limits</summary>
      <ul>{#each review.limitations as limitation}<li>{limitation}</li>{/each}</ul>
    </details>
  </div>
</details>

<style>
  .dependency-review{min-width:0;padding:0}
  .dependency-review>summary:focus-visible,.limits>summary:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
  .review-status{color:var(--muted);font-size:var(--text-2xs);text-align:right}
  .review-status.attention{color:var(--amber)}
  .body{display:grid;gap:11px;padding:0 var(--card-pad) var(--card-pad);border-top:1px solid var(--border)}
  .intro{max-width:820px;margin:12px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .scope-control{display:grid;gap:6px;max-width:760px;padding:10px 11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .scope-control>span{font:700 var(--text-xs) var(--mono)}
  .scope-control>span small{margin-left:6px;color:var(--muted);font:var(--text-2xs) var(--font-sans)}
  .scope-control textarea{min-width:0;width:100%;resize:vertical;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised);color:var(--text);font:var(--text-xs) var(--mono);line-height:1.5;padding:8px}
  .scope-control textarea:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .scope-control>small{color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  .dependency-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  article{min-width:0;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  article.attention{border-color:color-mix(in srgb,var(--amber) 38%,var(--border))}
  article header{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
  article header span{font:700 var(--text-2xs) var(--mono)}
  article header strong{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}
  article.attention header strong{color:var(--amber)}
  article code{display:block;margin-top:7px;color:var(--text);font-size:var(--text-xs);overflow-wrap:anywhere}
  article p{margin:6px 0 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}
  article p.classification{color:var(--accent);font-weight:700}
  article p.scope-state{color:var(--amber);font-family:var(--mono);text-transform:uppercase}
  article p.scope-state.scope-match{color:var(--source-network-text)}
  article small{display:block;margin-top:7px;color:var(--muted);font:var(--text-2xs) var(--mono)}
  .signature-context{margin-top:7px;padding-top:7px;border-top:1px solid var(--border)}
  .signature-context>summary{cursor:pointer;color:var(--muted);font:650 var(--text-2xs) var(--font-heading)}
  .signature-context>summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .signature-context dl{display:grid;gap:5px;margin:7px 0 0}
  .signature-context dl div{display:grid;grid-template-columns:minmax(72px,.35fr) minmax(0,1fr);gap:7px}
  .signature-context dt,.signature-context dd{margin:0;color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}
  .signature-context dt{font-family:var(--mono);font-weight:700}
  .signature-context code{margin:0;font-size:var(--text-2xs)}
  .signature-context .guidance{display:grid;gap:3px;margin:0;padding:0;list-style:none}
  .signature-context a{color:var(--accent);overflow-wrap:anywhere}
  .signature-context a:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  article code.inline{display:inline;margin:0}
  .https-settings{display:grid;gap:8px;min-width:0;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .https-settings h5{margin:0;font:700 var(--text-xs) var(--mono)}
  .https-sides{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .https-sides>div{min-width:0;padding:9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .https-settings p,.https-settings li{margin:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.5;overflow-wrap:anywhere}
  .https-settings ul{display:grid;gap:4px;margin:6px 0 0;padding-left:18px}
  .https-settings .side-heading{color:var(--text);font:700 var(--text-2xs) var(--mono)}
  .https-settings .scope,.https-sides p+p{margin-top:4px}
  .https-settings code{font-size:var(--text-2xs);overflow-wrap:anywhere}
  .next-steps{padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .next-steps h5{margin:0;font:700 var(--text-xs) var(--mono)}
  .next-steps ol,.limits ul{margin:8px 0 0;padding-left:20px;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .limits>summary{color:var(--muted);font:650 var(--text-2xs) var(--font-heading);cursor:pointer}
  @media(max-width:760px){
    .dependency-review>summary .disclosure-heading{align-items:flex-start}
    .review-status{max-width:48%}
    .dependency-grid,.https-sides{grid-template-columns:minmax(0,1fr)}
  }
</style>
