<script lang="ts">
  import { onMount } from 'svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import { preloadBestEffort, preloadOnIdle } from '#lib/idle-preload.ts';
  import PublicReferenceDocument from '#lib/components/PublicReferenceDocument.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import { PUBLIC_COVERAGE_SUMMARY } from '#lib/generated/public-coverage-summary.ts';

  let ready = $state(false);
  let catalogueOpen = $state(false);
  const moduleController = new AbortController();
  function preloadCatalogue() {
    preloadBestEffort(() => import('#lib/components/PublicCoverageCatalogue.svelte'), moduleController.signal);
  }
  onMount(() => {
    ready = true;
    const cancelIdlePreload = preloadOnIdle(preloadCatalogue);
    return () => {
      cancelIdlePreload();
      moduleController.abort();
    };
  });
  const pageSections = [
    { href: '#distinctions', label: 'What coverage means' },
    { href: '#snapshot', label: 'Tools and registry coverage' },
    { href: '#exclusions', label: 'Limits of the catalogue' },
    { href: '#full-catalogue', label: 'Browse all capabilities' },
  ] as const;
</script>

<PublicSeo title="Capability and registry coverage | WHOISleuth" description="Implemented, contract-reviewed and optional WHOISleuth capabilities, plus the reviewed registry snapshot." path="/coverage" />

<PublicReferenceDocument
  currentHref="/coverage"
  eyebrow="Current coverage"
  title="Capability and registry coverage"
  summary={['Find out which checks are available, what they need and how to read a result when a source cannot answer.']}
  sections={pageSections}
>

<section class="distinctions" id="distinctions" aria-labelledby="distinctions-title">
  <div class="section-intro">
    <h2 id="distinctions-title">What coverage means</h2>
    <p>Looking for a particular check? <a href="#full-catalogue">Go to the capability catalogue</a>.</p>
  </div>
  <div class="distinction-grid">
    {#each PUBLIC_COVERAGE_SUMMARY.distinctions as item}
      <article><h3>{item.label}</h3><p>{item.description}</p></article>
    {/each}
  </div>
</section>

<section class="snapshot" id="snapshot" aria-labelledby="snapshot-title">
  <div class="section-intro"><h2 id="snapshot-title">Tools and registry coverage</h2><p>Registry counts reflect the recorded review date.</p></div>
  <div class="snapshot-grid">
    <article><span>Capabilities</span><strong>{PUBLIC_COVERAGE_SUMMARY.summary.capabilityFamilies.toLocaleString('en-AU')}</strong><small>Groups of related checks</small></article>
    <article><span>CLI commands</span><strong>{PUBLIC_COVERAGE_SUMMARY.summary.cliOperations.toLocaleString('en-AU')}</strong><small><a href="/cli/commands">Browse the commands</a></small></article>
    <article><span>Active domain endings</span><strong>{PUBLIC_COVERAGE_SUMMARY.summary.registrySnapshot.counts.activeTlds.toLocaleString('en-AU')}</strong><small>Reviewed {PUBLIC_COVERAGE_SUMMARY.summary.registrySnapshot.verifiedAt}</small></article>
    <article><span>RDAP service groups</span><strong>{PUBLIC_COVERAGE_SUMMARY.summary.registrySnapshot.counts.rdapBootstrapServiceGroups.toLocaleString('en-AU')}</strong><small>{PUBLIC_COVERAGE_SUMMARY.summary.registrySnapshot.exceptionCount} snapshot exceptions</small></article>
  </div>
  <p class="snapshot-interpretation">{PUBLIC_COVERAGE_SUMMARY.summary.registrySnapshot.interpretation}</p>
</section>

<section class="exclusions" id="exclusions" aria-labelledby="exclusions-title"><div class="section-intro"><h2 id="exclusions-title">Limits of the catalogue</h2></div><ul class="card">{#each PUBLIC_COVERAGE_SUMMARY.intentionallyExcluded as item}<li>{item}</li>{/each}</ul></section>

<section class="full-catalogue" id="full-catalogue" aria-labelledby="full-catalogue-title"><div><h2 id="full-catalogue-title">Browse all capabilities</h2><p>Search names and limitations, or filter by task and setup requirements.</p></div>{#if !catalogueOpen}<button class="primary" type="button" disabled={!ready} onpointerenter={preloadCatalogue} onfocus={preloadCatalogue} onclick={() => catalogueOpen = true}>Open capability catalogue</button>{/if}</section>
{#if catalogueOpen}<DeferredSurface load={() => import('#lib/components/PublicCoverageCatalogue.svelte')} props={{}} loadingLabel="Loading capability details." unavailableLabel="Capability details could not be loaded." />{/if}
</PublicReferenceDocument>

<style>
  .distinctions,.snapshot,.exclusions{padding:var(--section-gap) 0;border-top:1px solid var(--border)}.section-intro{max-width:790px;margin-bottom:22px}.section-intro h2,.full-catalogue h2{margin:.3rem 0 .6rem;font:700 clamp(1.5rem,3vw,2.25rem) var(--font-heading);letter-spacing:var(--title-tracking)}.section-intro p:not(.eyebrow),.full-catalogue p:not(.eyebrow){margin:0;color:var(--muted);line-height:1.65}.distinction-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 24px}.distinction-grid article{padding:14px 0;border-top:1px solid var(--border)}.distinction-grid h3{margin:0;font:650 var(--text-sm) var(--font-sans)}.distinction-grid p{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .snapshot-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--border)}.snapshot-grid article{display:grid;gap:6px;padding:16px;background:var(--panel)}.snapshot-grid span,.snapshot-grid small{color:var(--muted);font:650 var(--text-2xs)/1.45 var(--font-sans)}.snapshot-grid small{font-weight:450}.snapshot-grid strong{color:var(--interface-accent);font:700 1.7rem var(--font-sans);font-variant-numeric:tabular-nums}.snapshot-interpretation{margin:12px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.exclusions ul{margin:0;padding:18px 18px 18px 42px}.exclusions li{color:var(--muted);line-height:1.55}.exclusions li+li{margin-top:7px}
  .full-catalogue{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:58px 0 24px;border-top:1px solid var(--border)}.full-catalogue>div{max-width:760px}.full-catalogue button{flex:0 0 auto;min-height:42px;padding:10px 14px}
  @media(max-width:850px){.distinction-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.snapshot-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.full-catalogue{align-items:flex-start;flex-direction:column}}
  .snapshot-grid article{grid-template-rows:1fr auto 1fr;align-items:center;overflow-wrap:anywhere}
  .snapshot-grid a{display:inline-block;min-height:24px;text-decoration:underline;text-underline-offset:.18em}
  @media(max-width:520px){.distinction-grid,.snapshot-grid{grid-template-columns:1fr}.full-catalogue button{width:100%}}
</style>
