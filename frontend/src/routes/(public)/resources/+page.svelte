<script lang="ts">
  import { onMount } from 'svelte';
  import ReadingReference from '#lib/components/ReadingReference.svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import { preloadBestEffort, preloadOnIdle } from '#lib/idle-preload.ts';
  import PublicConsoleCta from '#lib/components/PublicConsoleCta.svelte';
  import PublicInputDoorway from '#lib/components/PublicInputDoorway.svelte';
  import PublicGoalPaths from '#lib/components/PublicGoalPaths.svelte';
  import PublicReferenceDocument from '#lib/components/PublicReferenceDocument.svelte';
  import PublicResourceCards from '#lib/components/PublicResourceCards.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import {
    commonMistakes,
    glossaryTerms,
    guideFaqs,
    publicInputRoutes,
    referenceGuides,
    resourceGuideGoals,
    resultStates,
    toolGuides,
  } from '#lib/public-guide.ts';
  import { PUBLIC_RESOURCES } from '#lib/public-resources.ts';
  import { documentationAnchor } from '#lib/documentation-anchors.ts';
  import { PUBLIC_RESOURCE_HUB_GROUPS } from '#lib/public-reference-navigation.ts';
  import { WHOISLEUTH_SITE_ORIGIN } from '../../../../../packages/analysis/project-metadata.mts';

  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'WHOISleuth domain investigation resources',
    description: 'Guidance for domain registration, lookalikes, certificates, network context, Bulk comparison and local investigation.',
    url: `${WHOISLEUTH_SITE_ORIGIN}/resources`,
    hasPart: PUBLIC_RESOURCES.map((resource) => ({
      '@type': 'TechArticle',
      headline: resource.title,
      url: `${WHOISLEUTH_SITE_ORIGIN}/resources/${resource.slug}`,
    })),
  };
  const evidenceQuestions = [
    { icon:'registry', label:'Registration', question:'Is the domain registered?', example:'The registry lists shop.example. A website outage does not change that record.' },
    { icon:'dns', label:'DNS', question:'Where does the name point?', example:'An address record for shop.example points to 192.0.2.18. Other sites may share that address.' },
    { icon:'tls', label:'Certificate', question:'Which name did the server present?', example:'The certificate covers shop.example. That is a name match, not an endorsement of the shop.' },
    { icon:'http', label:'Redirect', question:'Where did the browser go?', example:'The shop redirects to pay.example. Record both hosts and check which page displayed the form.' },
  ] as const;
  let guideFilter = $state('');
  const matchingGuides = $derived.by(() => {
    const terms = guideFilter.toLowerCase().trim().split(/\s+/u);
    return PUBLIC_RESOURCES.filter(guide => {
      const index = [guide.title, guide.shortTitle, guide.description, ...guide.questions].join(' ').toLowerCase();
      return terms.every(term => index.includes(term));
    });
  });
  let practiceOpen = $state(false);
  const moduleController = new AbortController();
  function preloadPractice() {
    preloadBestEffort(() => import('#lib/components/OfflineInvestigationScenarios.svelte'), moduleController.signal);
  }
  onMount(() => {
    const cancelIdlePreload = preloadOnIdle(preloadPractice);
    return () => {
      cancelIdlePreload();
      moduleController.abort();
    };
  });
  const resourceSections = [
    { href: '#start', label: 'Choose an input' },
    { href: '#tasks', label: 'Follow a task step by step' },
    { href: '#practice', label: 'Practise with fictional evidence' },
    { href: '#directory', label: 'Reference library' },
    { href: '#topics', label: 'Evidence guides' },
    { href: '#tools', label: 'Choose the right tool' },
    { href: '#files', label: 'File compatibility' },
    { href: '#try-evidence', label: 'What does the evidence tell you?' },
    { href: '#keys', label: 'Keyboard shortcuts' },
    { href: '#reference', label: 'Product and source references' },
    { href: '#privacy', label: 'Privacy and data handling' },
    { href: '#results', label: 'Reading Lookup results' },
    { href: '#glossary', label: 'Domain investigation terms' },
    { href: '#faq', label: 'Common questions' },
    { href: '#mistakes', label: 'Common interpretation mistakes' },
  ] as const;
</script>

<PublicSeo
  title="Domain investigation resources and guide | WHOISleuth"
  description="Choose a WHOISleuth task, interpret WHOIS and RDAP evidence, and practise with fictional examples."
  path="/resources"
  {structuredData}
/>

<PublicReferenceDocument
  currentHref="/resources"
  eyebrow="Resources"
  title="What are you working with?"
  summary={['Choose an input for its first useful step.']}
  sections={resourceSections}
>
<section id="start" aria-label="Choose an input">
  <PublicInputDoorway inputs={publicInputRoutes} />
  <div class="start-links reference-actions"><a class="text-link" href="/demo">Try this example</a><PublicConsoleCta /></div>
</section>

<section id="tasks" class="resource-section" aria-labelledby="tasks-title">
  <div class="section-intro"><h2 id="tasks-title">Follow a task step by step</h2><p>Each guide lists what you need and includes a fictional example.</p></div>
  <PublicGoalPaths goals={resourceGuideGoals} linkSteps ariaLabel="Common WHOISleuth tasks" />
</section>

<section id="practice" class="resource-section" aria-labelledby="practice-title">
  <div class="section-intro"><h2 id="practice-title">Practise with fictional evidence</h2><p>Try three short exercises or <a href="/demo#case-practice">work through a Case from evidence review to recheck</a>. Case scenarios include exact-page scope, shared platforms, conflicting captures, account actions and source reuse.</p></div>
  {#if !practiceOpen}<button class="primary" type="button" onpointerenter={preloadPractice} onfocus={preloadPractice} onclick={() => practiceOpen = true}>Open offline practice</button>{/if}
  {#if practiceOpen}<DeferredSurface load={() => import('#lib/components/OfflineInvestigationScenarios.svelte')} props={{}} loadingLabel="Loading offline practice." unavailableLabel="Offline practice could not be loaded." />{/if}
</section>

<section id="directory" class="resource-section" aria-labelledby="directory-title">
  <div class="section-intro"><h2 id="directory-title">Reference library</h2></div>
<nav class="reference-pages" aria-label="Product references">
  {#each PUBLIC_RESOURCE_HUB_GROUPS as group}
    <div>
      <h3>{group.label}</h3>
      <ul>
        {#each group.items as item}
          <li><a href={item.href}>{item.label}</a></li>
        {/each}
      </ul>
    </div>
  {/each}
</nav>
</section>

<section id="topics" class="resource-section" aria-labelledby="topics-title">
  <div class="section-intro">
    <h2 id="topics-title">Evidence guides</h2>
    <p>Work through a specific investigation question.</p>
  </div>
  <div class="guide-filter">
    <label class="field">Filter guides
      <input type="search" bind:value={guideFilter} maxlength="96" placeholder="Try RDAP or certificates" />
    </label>
    <span role="status">{matchingGuides.length} of {PUBLIC_RESOURCES.length} guides</span>
    {#if guideFilter}<button type="button" class="btn" onclick={(event) => {
      guideFilter = '';
      event.currentTarget.parentElement?.querySelector('input')?.focus();
    }}>Clear filter</button>{/if}
  </div>
  {#if matchingGuides.length}
    <PublicResourceCards resources={matchingGuides} />
  {:else}
    <p>No matching guide. Try a shorter term or clear the filter.</p>
  {/if}
</section>

<section id="tools" class="resource-section" aria-labelledby="tools-title">
  <div class="section-intro"><h2 id="tools-title">Choose the right tool</h2><a href="/examples#mail-claim">Try this example · verify an evidence file</a></div>
  <p><a href="/link-inspector">Open the offline Link Inspector</a> to review pasted links without signing in or opening their destinations.</p>
  <div class="tool-guide">
    {#each toolGuides as tool}
      <details class="tool-entry compact-disclosure" id={`tool-${tool.id}`}>
        <summary><span><strong>{tool.name}</strong><span>{tool.useWhen}</span></span></summary>
        <dl>
          <div id={`tool-${tool.id}-input`}><dt>What you provide</dt><dd>{tool.input}</dd></div>
          <div id={`tool-${tool.id}-result`}><dt>What you receive</dt><dd>{tool.result}</dd></div>
          <div id={`tool-${tool.id}-next`}><dt>What to do next</dt><dd>{tool.next}</dd></div>
        </dl>
      </details>
    {/each}
  </div>
</section>

<ReadingReference />

<section id="reference" class="resource-section" aria-labelledby="reference-title">
  <div class="section-intro"><h2 id="reference-title">Product and source references</h2><p>Check how a domain ending is handled, or <a href="/cli#task-examples">follow a browser task through the terminal</a>.</p></div>
  <div class="tool-guide">
    {#each referenceGuides as resource}
      <article class="tool-entry direct-reference" id={`reference-${resource.id}`}>
        <h3><a href={resource.href}>{resource.name}</a></h3>
        <p>{resource.useWhen}</p>
        <dl>
          <div><dt>What you provide</dt><dd>{resource.input}</dd></div>
          <div><dt>What you receive</dt><dd>{resource.result}</dd></div>
          <div><dt>What to do next</dt><dd>{resource.next}</dd></div>
        </dl>
      </article>
    {/each}
  </div>
</section>

<section id="privacy" class="resource-section" aria-labelledby="privacy-title">
  <div class="section-intro"><h2 id="privacy-title">Privacy and data handling</h2><p>The privacy policy explains network recipients, browser storage, exports, retention and deletion.</p></div>
  <a class="reference-link" href="/privacy">Read the privacy policy <IntelligenceIcon name="arrow-right" size={16} /></a>
</section>

<section id="results" class="resource-section layout-container" aria-labelledby="results-title">
  <div class="section-intro"><h2 id="results-title">Reading Lookup results</h2><p>For each observation, check which question it answers, where it came from and when it was collected.</p></div>
  <div class="source-story">
    <h3>One fictional shop, four questions</h3>
    <a class="btn" href="/demo">Try this example · lookalike investigation</a>
    <ul>
      {#each evidenceQuestions as point}
        <li>
          <div><IntelligenceIcon name={point.icon} size={20} />{point.label}</div>
          <strong>{point.question}</strong>
          <p>{point.example}</p>
        </li>
      {/each}
    </ul>
  </div>
  <article class="result-layout" aria-labelledby="result-layout-title">
    <h3 id="result-layout-title">Checks, disagreements and open questions</h3>
    <p>A completed check means the source answered. It isn’t a safety rating. Select a count to see the records behind it. If sources disagree, compare their scope and dates before acting. A failed check leaves a question open.</p>
    <ol>
      <li id="registration-checks"><strong>Registration</strong><span>The registry is the authority for registration. A registrar may publish different dates for its own contract. Compare the same event in <a href="/resources/rdap-vs-whois">RDAP and WHOIS</a>.</span></li>
      <li id="web-checks"><strong>Web and DNS</strong><span>DNS can return an address even if the website times out. Check the exact hostname, then the request path and response time. A timeout leaves the page contents unknown. It doesn’t change the domain’s registration.</span></li>
      <li id="certificate-checks"><strong>Certificates</strong><span>A TLS connection shows the certificate presented at that time. A log entry records issuance, not deployment. Compare DNS authorisation with the policy in force at issuance, if available. <a href="/resources/certificate-transparency-brand-protection">Read certificate log examples</a>.</span></li>
      <li id="form-checks"><strong>Form destinations</strong><span>HTML can name several destinations, including a different one on a submit button. A separate sign-in or payment provider may be expected. Compare it with the service the organisation uses. The form is not submitted. An HTTP destination also counts in the origin totals.</span></li>
      <li id="record-links"><strong>Shared infrastructure</strong><span>Two sites can share an address, certificate or network because they use the same host. Compare exact names, active dates and independently recorded links before grouping them. <a href="/resources/ip-asn-investigation">Review network attribution</a>.</span></li>
      <li id="provider-coverage"><strong>Provider coverage</strong><span>“No matches” applies only to the names, sources and dates searched. For example, a seven-day search cannot answer a question about last month. Check returned limits and missing providers in Source quality.</span></li>
      <li id="monitor-changes"><strong>Monitor changes</strong><span>Check the two observation times and the source of each value. A missing answer can leave an older baseline in place. For instance, after a timeout, the next successful check might be compared with a record from several checks ago.</span></li>
      <li id="review-input"><strong>Reviewing a file</strong><span>A destination written in a message, document or image is a reference. It may differ from the text the reader sees. Compare the two before selecting an address for Lookup. <a href="/resources#files">Check supported files</a>.</span></li>
      <li id="handoff"><strong>Case handoff</strong><span>Keep the original observation, its source and the question still open. Separate actions you prepared from those you sent, and check a reported outcome against the same object. <a href="/resources/reporting-and-takedown-guidance">Plan a response</a>.</span></li>
    </ol>
    <p class="layout-note">Choose Full report to read the sections together. Export saves a local copy.</p>
  </article>
  <h3 id="source-states">Source states</h3>
  <div class="state-grid">
    {#each resultStates as state}
      <article id={`state-${documentationAnchor(state.term)}`}><h3>{state.term}</h3><p>{state.definition}</p></article>
    {/each}
  </div>
  <aside id="review-priority" class="interpretation">
    <strong>Risk prioritises review.</strong>
    <p>The score sorts work for review. A lower band can reflect limited evidence. Check which sources were available, then open the factors to see how each observation contributed. For example, an external password form can raise the score even when it belongs to the organisation’s sign-in provider. Compare scores from the same model version.</p>
  </aside>
</section>

<details id="glossary" class="resource-section reference-fold">
  <summary><h2 id="glossary-title">Domain investigation terms</h2></summary>
  <p>Search documentation for a specific term, or browse the glossary.</p>
  <dl class="glossary-grid">
    {#each glossaryTerms as item}
      <div id={`term-${documentationAnchor(item.term)}`}><dt>{item.term}</dt><dd>{item.definition}</dd></div>
    {/each}
  </dl>
</details>

<details id="faq" class="resource-section reference-fold">
  <summary><h2 id="faq-title">Common questions</h2></summary>
  <p>Practical answers about interpretation, privacy and saved investigation work.</p>
  <div class="faq-list">
    {#each guideFaqs as item}
      <details id={`question-${documentationAnchor(item.question)}`}><summary>{item.question}</summary><p>{item.answer}</p></details>
    {/each}
  </div>
</details>

<details id="mistakes" class="resource-section reference-fold">
  <summary><h2 id="mistakes-title">Common interpretation mistakes</h2></summary>
  <ul class="mistake-list">{#each commonMistakes as item}<li>{item}</li>{/each}</ul>
</details>
</PublicReferenceDocument>

<style>
  .guide-filter{display:flex;align-items:end;flex-wrap:wrap;gap:var(--space-2) var(--space-4);margin:12px 0 18px}
  .guide-filter label{flex:1 1 16rem;max-width:26rem;min-width:0}
  .guide-filter input,.guide-filter button,.guide-filter span{min-height:44px}
  .guide-filter span{display:flex;align-items:center;font-size:var(--text-xs);color:var(--muted)}
  #results :is(h3[id],li[id],aside[id]){scroll-margin-top:7rem}
  #results li:target strong{color:var(--interface-accent)}
  .source-story{margin:24px 0}
  .source-story h3{font:680 var(--text-lg)/1.3 var(--font-heading)}
  .source-story ul{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 28px;padding:0;list-style:none}
  .source-story li{min-width:0;overflow-wrap:anywhere}
  .source-story li div{display:flex;align-items:center;gap:var(--space-2);color:var(--interface-accent);font:650 var(--text-xs) var(--mono)}
  .source-story li div::after{content:'';height:1px;flex:1;background:var(--border)}
  .source-story strong{display:block;margin:10px 0 4px;font-size:var(--text-sm)}
  .source-story p{margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.55}
  @container(max-width:32rem){.source-story ul{grid-template-columns:minmax(0,1fr)}}
  .tool-guide{display:grid;gap:8px}.tool-entry{border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .tool-entry summary{padding:18px;font:400 var(--text-sm)/1.5 var(--font-sans)}.tool-entry summary>span{display:inline-grid;gap:6px;max-width:calc(100% - 28px);vertical-align:top}.tool-entry summary strong{color:var(--accent);font-size:var(--text-md)}.tool-entry summary span span{color:var(--muted)}.tool-entry dl{padding:0 18px 18px;background:var(--panel)}
  .reference-fold{border-inline:0;border-bottom:0;border-radius:0;background:transparent}.reference-fold summary{padding:0 0 16px}.reference-fold h2{display:inline}.reference-fold>p{color:var(--muted);line-height:1.6}
  .resource-section{padding:var(--section-gap) 0;border-top:1px solid var(--border)}.section-intro{max-width:790px;margin-bottom:24px}.section-intro h2{margin:0 0 .65rem}.section-intro>p:not(.eyebrow){margin:0;color:var(--muted);line-height:1.65}
  #start{padding-bottom:var(--section-gap)}
  .start-links{display:flex;flex-wrap:wrap;align-items:center;gap:4px 24px;margin-top:12px}
  .start-links :global(a){display:inline-flex;align-items:center;min-height:44px}
  .reference-pages{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(18px,3vw,44px)}
  .reference-pages h3{padding-top:14px;margin:0 0 8px;border-top:1px solid var(--border-strong);color:var(--muted);font:var(--nav-caption);letter-spacing:.07em;text-transform:uppercase}
  .reference-pages ul{margin:0;padding:0;list-style:none}
  .reference-pages a{display:flex;align-items:center;min-height:44px;font:600 var(--text-sm)/1.45 var(--font-sans);overflow-wrap:anywhere}
  .reference-pages a,.direct-reference a{color:var(--interface-accent);text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 44%,transparent);text-underline-offset:.2em}
  .reference-pages a:is(:hover,:focus-visible),.direct-reference a:is(:hover,:focus-visible){text-decoration-color:currentColor}
  .direct-reference h3{margin:12px 18px 0;font:680 var(--text-md)/1.4 var(--font-heading)}
  .direct-reference a{display:inline-flex;align-items:center;min-height:44px}
  .direct-reference p{margin:0 18px 14px;color:var(--muted);font-size:var(--text-sm)}
  @media(max-width:700px){
    .reference-pages{grid-template-columns:minmax(0,1fr);gap:8px}
    .reference-pages h3{margin-bottom:0}
    .reference-pages ul{display:flex;flex-wrap:wrap;gap:0 20px}
    .reference-pages a{font-size:var(--text-xs)}
  }
  .tool-guide dl{display:grid;gap:1px;margin:0;background:var(--border)}.tool-guide dl div{display:grid;grid-template-columns:128px minmax(0,1fr);gap:12px;padding:10px;background:var(--panel)}.tool-guide dt{color:var(--muted);font:650 var(--type-label-size) var(--mono)}.tool-guide dd{margin:0;font-size:var(--type-supporting-size);line-height:1.5}
  .state-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:0 24px}.state-grid article{padding:16px 0;border-top:1px solid var(--border)}.state-grid h3{margin:0;color:var(--interface-accent);font:700 var(--text-sm) var(--mono)}.state-grid p{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.interpretation{margin-top:12px;padding:19px;border-left:3px solid var(--amber)}.interpretation strong{font:700 var(--text-sm) var(--mono)}.interpretation p{margin:7px 0 0;color:var(--muted);font-size:var(--text-sm);line-height:1.6}
  .result-layout{margin-bottom:32px}.result-layout h3{margin:0 0 8px;font:700 1.125rem/1.4 var(--font-sans)}.result-layout p{margin:0;color:var(--muted);line-height:1.65}.result-layout ol{display:grid;gap:0;margin:20px 0;padding:0;list-style:none}.result-layout li{display:grid;grid-template-columns:190px minmax(0,1fr);gap:20px;padding:12px 0;border-bottom:1px solid var(--border)}.result-layout li strong{font-size:.9375rem}.result-layout li span{color:var(--muted);font-size:.9375rem;line-height:1.6}
  .glossary-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 30px;margin:0}.glossary-grid>div{display:grid;grid-template-columns:145px minmax(0,1fr);gap:15px;padding:16px 0;border-top:1px solid var(--border)}.glossary-grid dt{color:var(--accent);font:700 var(--text-xs) var(--font-heading)}.glossary-grid dd{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .faq-list details{padding:0;border:0;border-top:1px solid var(--border);border-radius:0;background:transparent}.faq-list summary{padding:18px 0;font:650 1rem/1.5 var(--font-sans)}.faq-list details p{margin:0;padding:0 0 18px;color:var(--muted);font-size:.9375rem;line-height:1.65}
  .mistake-list{display:grid;gap:12px;margin:0;padding-left:22px}.mistake-list li{padding-left:5px;color:var(--muted);font-size:.9375rem;line-height:1.65}.mistake-list li::marker{color:var(--muted)}
  @media(max-width:900px){.glossary-grid{grid-template-columns:1fr}}
  @media(max-width:680px){
    .state-grid{grid-template-columns:1fr}
    .tool-guide dl div,.glossary-grid>div,.result-layout li{grid-template-columns:1fr;gap:4px}
  }
</style>
