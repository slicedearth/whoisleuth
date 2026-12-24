<script lang="ts">
  import FieldGuide from '#lib/components/FieldGuide.svelte';
  import type { InvestigationTerm } from '#lib/glossary.ts';
  import PublicReferenceDocument from '#lib/components/PublicReferenceDocument.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import {
    type PublicResource,
  } from '#lib/public-resources.ts';
  import {
    WHOISLEUTH_PROJECT_URL,
    WHOISLEUTH_SITE_ORIGIN,
    WHOISLEUTH_SOURCE_REPOSITORY_URL,
  } from '../../../../../../packages/analysis/project-metadata.mts';

  let { data }: { data: { resource: PublicResource } } = $props();
  const terms: Record<PublicResource['slug'], readonly InvestigationTerm[]> = {
    'open-source-domain-intelligence': ['DNS', 'RDAP', 'Provenance'],
    'rdap-vs-whois': ['Registrant', 'Registrar', 'Registry'],
    'lookalike-domain-checker': ['Confusable', 'IDN and Punycode', 'Risk score'],
    'certificate-transparency-brand-protection': ['Certificate Transparency', 'SAN', 'TLS certificate'],
    'domain-investigation-workflow': ['Case', 'Evidence checkpoint', 'Provenance'],
    'reporting-and-takedown-guidance': ['Authoritative evidence', 'Registrar', 'Registry'],
    'bulk-domain-comparison': ['Fast lookup', 'Deep lookup', 'Risk score'],
    'ip-asn-investigation': ['ASN', 'IP address', 'Observed network context'],
    'local-first-osint': ['Browser-local', 'Workspace archive', 'Case'],
  };
  const chapters: Partial<Record<PublicResource['slug'], string>> = {
    'certificate-transparency-brand-protection': 'brands',
    'domain-investigation-workflow': 'lookup',
    'reporting-and-takedown-guidance': 'cases-and-response-preparation',
    'bulk-domain-comparison': 'bulk',
  };
  const resource = $derived(data.resource);
  const pageSections = $derived([
    { href: '#steps', label: 'Suggested steps' },
    { href: '#evidence', label: 'What each source can tell you' },
    { href: '#primary-references', label: resource.referencesTitle ?? 'Further reading' },
    { href: '#questions', label: 'Before you decide' },
    { href: '#technical-reference', label: 'Technical details' },
  ] as const);
  const articleSchema = $derived({
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: resource.title,
    description: resource.description,
    url: `${WHOISLEUTH_SITE_ORIGIN}/resources/${resource.slug}`,
    isPartOf: {
      '@type': 'WebSite',
      name: 'WHOISleuth',
      url: WHOISLEUTH_PROJECT_URL,
    },
  });
</script>

<PublicSeo
  title={`${resource.seoTitle} | WHOISleuth`}
  description={resource.description}
  path={`/resources/${resource.slug}`}
  structuredData={articleSchema}
/>

<PublicReferenceDocument
  currentHref={`/resources/${resource.slug}`}
  eyebrow={resource.eyebrow}
  title={resource.title}
  summary={resource.summary}
  sections={pageSections}
>
  {#snippet actions()}
    <a class="primary" href={resource.demoHref}>{resource.demoLabel}</a>
  {/snippet}

<article class="resource-page">

  <section id="steps" aria-labelledby="steps-title">
    <div class="section-intro"><h2 id="steps-title">Suggested steps</h2></div>
    <ol class="steps">
      {#each resource.steps as step, index (step.title)}
        <li>
          <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          <div>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
            {#if step.exercise}
              <div class="exercise">
                <strong>Try this</strong>
                <p>{step.exercise.question}</p>
                <details><summary>Check your answer</summary><p>{step.exercise.answer}</p></details>
              </div>
            {/if}
          </div>
        </li>
      {/each}
    </ol>
    <FieldGuide terms={terms[resource.slug]} />
  </section>

  <section id="evidence" aria-labelledby="evidence-title">
    <div class="section-intro"><h2 id="evidence-title">What each source can tell you</h2></div>
    <div class="evidence-table" role="table" aria-label="Evidence sources and limitations">
      <div class="table-head" role="row"><span role="columnheader">Source</span><span role="columnheader">Useful for</span><span role="columnheader">Important limit</span></div>
      {#each resource.evidence as item}
        <div role="row"><div role="cell"><span class="mobile-column-label" aria-hidden="true">Source</span><strong>{item.source}</strong></div><span role="cell"><span class="mobile-column-label" aria-hidden="true">Useful for</span>{item.usefulFor}</span><span role="cell"><span class="mobile-column-label" aria-hidden="true">Important limit</span>{item.limitation}</span></div>
      {/each}
    </div>
    <p class="source-guide"><a class="reference-link" href={resource.guideHref}>{resource.guideLabel}</a></p>
  </section>

  <section class="primary-references" id="primary-references" aria-labelledby="primary-references-title">
    <div class="section-intro"><h2 id="primary-references-title">{resource.referencesTitle ?? 'Further reading'}</h2><p>{resource.referencesIntroduction ?? 'Original specifications and guidance for this topic.'}</p></div>
    <ul>
      {#each resource.references as reference}
        <li>
          <a href={reference.href} target="_blank" rel="noopener noreferrer">
            <strong>{reference.label}</strong>
            <span>{reference.description}</span>
            <span class="sr-only"> (opens in a new tab)</span>
          </a>
        </li>
      {/each}
    </ul>
  </section>

  <section class="questions" id="questions" aria-labelledby="questions-title">
    <div class="section-intro"><h2 id="questions-title">Before you decide</h2></div>
    <ul>{#each resource.questions as question}<li>{question}</li>{/each}</ul>
  </section>

  <aside class="repository" id="technical-reference" aria-labelledby="technical-reference-title">
    <h2 id="technical-reference-title">Technical details</h2>
    <p>Read about collection limits, source attribution, storage and exports.</p><a class="reference-link" href={`${WHOISLEUTH_SOURCE_REPOSITORY_URL}/blob/main/${resource.repositoryDoc}${chapters[resource.slug] ? '#' + chapters[resource.slug] : ''}`} target="_blank" rel="noopener noreferrer">Read the technical guide<span class="sr-only"> (opens in a new tab)</span><IntelligenceIcon name="arrow-up-right" size={16} /></a>
  </aside>
</article>
</PublicReferenceDocument>

<style>
  .resource-page{display:grid;gap:0}.resource-page>section{padding:36px 0;border-top:1px solid var(--border)}.resource-page>section:first-child{padding-top:22px}.section-intro{max-width:780px;margin-bottom:25px}.section-intro h2,.repository h2{margin:.3rem 0 .65rem;font:700 clamp(1.45rem,2.5vw,1.9rem)/1.3 var(--font-sans);letter-spacing:-.025em}
  .steps{margin:0;padding:0;list-style:none}
  .steps li{display:grid;grid-template-columns:clamp(2rem,4.5vw,3.75rem) minmax(0,1fr);gap:clamp(10px,2vw,24px);padding-block:24px;border-top:1px solid var(--border)}
  .steps li:last-child{border-bottom:1px solid var(--border)}
  .steps>li>span{display:flex;flex-direction:column;align-items:center;gap:12px;color:var(--interface-accent);font:550 clamp(1.2rem,2.4vw,1.65rem)/1 var(--font-heading);font-variant-numeric:tabular-nums;letter-spacing:-.02em}
  .steps>li:not(:last-child)>span::after{content:'';flex:1;min-height:1.5rem;border-inline-start:1px solid var(--border-strong)}
  .steps h3{margin:0;font:680 1.15rem/1.4 var(--font-sans)}
  .steps p{max-width:72ch;margin:8px 0 0;color:var(--muted);font-size:1rem;line-height:1.7}
  .evidence-table{border:1px solid var(--border);border-radius:var(--radius-md);overflow:hidden}.evidence-table>div{display:grid;grid-template-columns:.7fr 1fr 1.3fr;gap:18px;padding:14px 16px;border-top:1px solid var(--border);font-size:.9375rem;line-height:1.6}.evidence-table>div:first-child{border-top:0}.evidence-table .table-head{background:var(--panel-raised);color:var(--muted);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}.evidence-table>div:not(.table-head)>span{color:var(--muted)}
  .primary-references .section-intro>p:not(.eyebrow){margin:0;color:var(--muted);line-height:1.65}.primary-references ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:8px;margin:0;padding:0;list-style:none}.primary-references a{display:grid;height:100%;gap:8px;padding:16px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}.primary-references a:hover,.primary-references a:focus-visible{border-color:var(--accent);background:rgb(var(--accent-rgb) / .06)}.primary-references strong{color:var(--accent);font:650 .9375rem var(--font-sans);line-height:1.5}.primary-references span:not(.sr-only){color:var(--muted);font-size:.9375rem;line-height:1.6}
  .questions ul{display:grid;gap:12px;max-width:72ch;margin:0;padding-left:20px}.questions li{padding-left:4px;font-size:var(--text-sm);line-height:1.6}
  .repository{margin:20px 0 48px;padding-top:30px;border-top:1px solid var(--border)}.repository p{margin:0;color:var(--muted);line-height:1.65}.repository a{margin-top:13px;font:700 var(--text-2xs) var(--mono)}
  .mobile-column-label{display:none}
  .exercise{max-width:68ch;margin-top:16px;padding:16px;background:var(--panel);border-radius:var(--radius-md)}
  .steps .exercise p{font-size:var(--text-sm);line-height:1.6}
  .exercise summary{min-height:44px;padding:10px 0 6px;color:var(--accent);font-weight:650}
  .exercise details:not([open]){margin-bottom:-6px}
  .source-guide{margin:16px 0 0}
  @media(max-width:760px){.evidence-table{border:0;overflow:visible}.evidence-table .table-head{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.evidence-table>div{grid-template-columns:1fr;gap:6px;margin-top:8px;padding:15px;border:1px solid var(--border);border-radius:var(--radius-md)}.mobile-column-label{display:block;margin-bottom:2px;color:var(--muted);font:650 var(--text-2xs) var(--mono)}}
</style>
