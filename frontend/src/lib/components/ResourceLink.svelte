<script module lang="ts">
  const guides = {
    results: ['Reading results', '#result-layout-title'],
    registry: ['RDAP and WHOIS', '/rdap-vs-whois'],
    'web-evidence': ['Interpreting web checks', '#web-checks'],
    'source-quality': ['Source states', '#source-states'],
    'relationships-history': ['Interpreting links', '#record-links'],
    'case-response': ['Reporting guide', '/reporting-and-takedown-guidance'],
    'advanced-evidence': ['Provider coverage', '#provider-coverage'],
    assessment: ['How scoring works', '#review-priority'],
    handoff: ['Preparing a handoff', '#handoff'],
    forms: ['Interpreting form destinations', '#form-checks'],
    terms: ['Glossary', '#glossary'],
    monitor: ['Review guide', '#monitor-changes'],
    discover: ['Lookalike guide', '/lookalike-domain-checker'],
    bulk: ['Bulk guide', '/bulk-domain-comparison'],
    casework: ['Investigation guide', '/domain-investigation-workflow'],
    storage: ['Storage guide', '/local-first-osint'],
    intake: ['Reviewing a file', '#review-input'],
    replay: ['File compatibility', '#files'],
    addresses: ['IP and ASN guide', '/ip-asn-investigation'],
  } as const;
  export type ResourceTopic = keyof typeof guides;
</script>

<script lang="ts">
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  let { topic }: { topic: ResourceTopic } = $props();
  const guide = $derived(guides[topic]);
</script>

<a class="topic-link" href={'/resources' + guide[1]} target="_blank" rel="noopener noreferrer">
  <span class="full">{guide[0]}</span><span class="short"
    >Guide<span class="sr-only">: {guide[0]}</span></span
  ><IntelligenceIcon name="arrow-up-right" size={14} />
  <span class="sr-only"> in Resources (new tab)</span>
</a>
<style>
  .short {
    display: none;
  }
  @media (max-width: 560px) {
    :global(.report-mode) .topic-link .full {
      display: none;
    }
    :global(.report-mode) .topic-link .short {
      display: inline;
    }
  }
  .topic-link {
    display: inline-flex;
    align-items: center;
    gap: 0.28em;
    color: var(--accent);
    min-height: 32px;
    font: 500 0.86rem/1.45 var(--font-sans);
    text-align: left;
    min-width: 0;
  }
  .topic-link:hover {
    text-decoration: underline;
    text-underline-offset: 0.22em;
  }
  @media print {
    .topic-link {
      display: none;
    }
  }
</style>
