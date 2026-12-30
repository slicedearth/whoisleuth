<script lang="ts">
  import { sectionStrip, switchView } from '#lib/section-strip.ts';
  import { onMount, type Snippet } from 'svelte';
  import PublicReferenceSidebar from '#lib/components/PublicReferenceSidebar.svelte';
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { publicBreadcrumbTrail, relatedPublicReferences } from '#lib/public-reference-navigation.ts';
  import { revealDocumentationTarget } from '#lib/documentation-anchors.ts';
  import { WHOISLEUTH_SITE_ORIGIN } from '../../../../packages/analysis/project-metadata.mts';

  let {
    currentHref,
    eyebrow,
    title,
    summary,
    tool = false,
    sections = [],
    actions,
    children,
  }: {
    currentHref: string;
    eyebrow: string;
    title: string;
    summary: readonly string[];
    tool?: boolean;
    sections?: readonly Readonly<{ href: string; label: string }>[];
    actions?: Snippet;
    children: Snippet;
  } = $props();

  const scenes = {
    '/resources': 'records', '/examples': 'compare', '/methodology': 'timeline',
    '/coverage': 'connections', '/link-inspector': 'message',
    '/cli': 'terminal', '/cli/commands': 'terminal',
  } as const;
  const scene = $derived(Object.hasOwn(scenes, currentHref) ? scenes[currentHref as keyof typeof scenes] : 'search');
  const breadcrumbTrail = $derived(publicBreadcrumbTrail(currentHref, title));
  const breadcrumbJson = $derived(JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbTrail.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.label,
      item: `${WHOISLEUTH_SITE_ORIGIN}${item.href}`,
    })),
  }).replaceAll('<', '\\u003c'));
  const related = $derived(relatedPublicReferences(currentHref));
  import { page as route } from '$app/state';
  const library = $derived(currentHref==='/resources' || currentHref==='/cli');
  const chapters = $derived(currentHref==='/cli' ? [
    ['start','first','quick-tasks'], ['tasks','task-examples','terminal','browser-handoff','commands'],
    ['behaviour','trouble','more'], ['choose-mode','capture-companion','local-application'],
  ] : [
    ['start','directory'],['tasks','tools'],['practice','try-evidence'],['topics','results','mistakes'],['files','keys','reference','privacy','glossary','faq']
  ]);
  let article: HTMLElement;
  let selected = $state(0);
  let meter = $state<HTMLDivElement>();
  let progress = $state(0);
  function chapter(hash:string) {
    if (!library || !article) return;
    const parts = [...article.querySelectorAll<HTMLElement>('.reference-content > :is(section,details)')];
    const target = hash.length > 1 ? document.getElementById(hash.slice(1)) : null;
    const groups = parts.map(part=>chapters.findIndex(ids=>ids.includes(part.id)));
    selected = Math.max(0, groups[parts.findIndex(part=>part.contains(target))] ?? -1);
    parts.forEach((part,i)=>part.toggleAttribute('data-other-chapter',groups[i]!==selected && groups[i]!==-1));
  }
  $effect(()=> {
    const hash = route.url.hash;
    chapter(hash);
  });
  let printReady = $state(false);
  onMount(() => {
    chapter(location.hash);
    const measure = () => {
      if (!meter?.offsetHeight) return;
      const { top, bottom } = article.getBoundingClientRect();
      const read = Math.max(0, meter.getBoundingClientRect().bottom - top);
      const remaining = Math.max(0, bottom - window.innerHeight);
      progress = read ? Math.round(1000 * read / (read + remaining)) / 10 : 0;
    };
    const watcher = new ResizeObserver(measure);
    watcher.observe(article);
    window.addEventListener('scroll',measure,{passive:true});
    const openedForPrint: HTMLDetailsElement[] = [];
    const beforePrint = () => {
      for (const detail of article.querySelectorAll('details:not([open])')) {
        if (detail instanceof HTMLDetailsElement) { openedForPrint.push(detail); detail.open = true; }
      }
    };
    const afterPrint = () => { for (const detail of openedForPrint.splice(0)) detail.open = false; };
    const revealHash = () => {
      chapter(location.hash);
      const fragment = location.hash.slice(1);
      if (!fragment) return;
      const target = document.getElementById(fragment);
      if (!target || !article.contains(target)) return;
      revealDocumentationTarget(target);
      target.scrollIntoView({ block: 'start' });
    };
    const frame = requestAnimationFrame(revealHash);
    addEventListener('hashchange', revealHash);
    addEventListener('beforeprint', beforePrint);
    addEventListener('afterprint', afterPrint);
    printReady = true;
    return () => { watcher.disconnect();window.removeEventListener('scroll',measure);printReady = false; cancelAnimationFrame(frame); removeEventListener('hashchange', revealHash); removeEventListener('beforeprint', beforePrint); removeEventListener('afterprint', afterPrint); afterPrint(); };
  });
</script>

<svelte:head>
  <svelte:element this={'script'} type="application/ld+json">{breadcrumbJson}</svelte:element>
</svelte:head>

{#snippet breadcrumbs()}
  <nav class="breadcrumbs" aria-label="Breadcrumb">
    {#each breadcrumbTrail as item, index (item.href)}
      {#if index > 0}<span class={{ 'breadcrumb-current-separator': index >= 2 }} aria-hidden="true">/</span>{/if}
      {#if item.href === currentHref}
        <span class={{ 'breadcrumb-current': index >= 2 }} aria-current="page">{item.label}</span>
      {:else}
        <a class={{ 'breadcrumb-parent': index >= 2 }} href={item.href}>{item.label}</a>
      {/if}
    {/each}
  </nav>
{/snippet}

<div class={['reference-shell', { tool, 'with-outline': !tool && sections.length > 0 }]}>
  <PublicReferenceSidebar currentPath={currentHref} currentTitle={title} currentSections={sections} trail={breadcrumbs} {tool} />
  <article class="reference-document" bind:this={article}>
    {#if !tool && sections.length}
      <div class="read-meter" aria-hidden="true" bind:this={meter} style:--read={progress + '%'}></div>
    {/if}
    {#if !tool}{@render breadcrumbs()}{/if}
    {#key currentHref}
      <div class="reference-intro">
        <header class="reference-heading">
          <p class="eyebrow page-kicker">{eyebrow}</p>
          <h1>{title}</h1>
          {#each summary as paragraph}<p>{paragraph}</p>{/each}
          {#if actions}<div class="reference-actions">{@render actions()}</div>{/if}
        </header>
        <div class="reference-motif" aria-hidden="true"><InvestigationSketch {scene} /></div>
      </div>
    {/key}
    {#if library}
      <nav class="chapter-list section-strip" {@attach sectionStrip} aria-label={currentHref==='/cli'?'CLI chapters':'Resource directory'} id="reading-directory">
        {#each chapters as group,i}
          {const first = $derived(sections.find(link=>link.href==='#'+group[0]))}
          {#if first}
            <a href={first.href} onclick={switchView} aria-current={i===selected?'page':undefined}>{currentHref==='/cli'?['Install','Tasks','Help','Companions'][i]:['Start here','Workflows','Practice','Read evidence','Reference'][i]}</a>
          {/if}
        {/each}
      </nav>
    {/if}
    <div class="reference-body"><div class="reference-content">{@render children()}</div></div>

    {#if related.length}
      <nav class="reference-pagination" aria-label="Related documentation">
        {#each related as item}<a href={item.href}><strong>{item.label}</strong><span>{item.detail}</span></a>{/each}
      </nav>
    {/if}
    <button class="btn print-document" type="button" disabled={!printReady} onclick={() => window.print()}>Print this guide</button>
  </article>
</div>

<style>
  .reference-shell{display:grid;grid-template-columns:248px minmax(0,1fr);gap:clamp(36px,4vw,64px);align-items:start;--reference-anchor-offset:16px}
  .reference-document{min-width:0;max-width:1120px;font-family:var(--font-sans);line-height:1.65}
  /* Reserve two rails only if at least 56rem remains for the reading column.
     Keep a single outline, including its current section and scroll position. */
  @container reference-area (min-width:86rem){
    .reference-shell.with-outline{--outline-width:12rem;grid-template-columns:14rem minmax(0,1fr);gap:2rem;padding-inline-end:calc(var(--outline-width) + 2rem)}
    .with-outline :global(.reference-sidebar .current-sections){position:absolute;inset-block-start:0;inset-inline-start:calc(100cqi - var(--outline-width));width:var(--outline-width);max-height:var(--rail-height,calc(100dvh - var(--public-header-height, 80px) - 32px));padding-inline-start:.5rem;margin:0;border-bottom:0;border-inline-start:1px solid var(--border)}
  }
  @media (prefers-reduced-motion:no-preference){
    :global(:root:not([data-effects='minimal'])) .reference-motif{animation:read-in .18s ease-out}
  }
  @keyframes read-in{from{opacity:.65}to{opacity:1}}
  .breadcrumbs{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;margin:0 0 16px;color:var(--muted);font:650 var(--text-2xs) var(--font-sans);line-height:1.4}
  /* Keep breadcrumb links at least 24px tall for pointer and touch targets. */
  .breadcrumbs a{display:inline-flex;align-items:center;min-height:24px;color:var(--accent)}
  .reference-intro{display:flex;justify-content:space-between;gap:28px;container:reference-intro / inline-size}
  .reference-heading{min-width:0;max-width:900px;padding:0 0 var(--section-gap)}
  .reference-motif{display:none}
  @container reference-intro (min-width:55rem){
    :global(:root:not([data-effects='minimal'])) .reference-motif{
      display:grid;place-items:center;align-self:flex-start;flex:none;
      width:7.5rem;aspect-ratio:1;margin-inline-end:1.25rem;
      border:1px solid var(--border);border-radius:50%;
      background:rgb(var(--interface-accent-rgb) / .035);
    }
    .reference-motif :global(svg){width:6.5rem}
  }
  .reference-document :global(.section-intro > p:not(.eyebrow)){max-width:65ch;text-wrap:pretty}
  .reference-body :global(article > p){line-height:1.65}
  .reference-heading h1{max-width:820px;margin:.35rem 0 .8rem;font:680 clamp(1.9rem,4vw,2.65rem)/1.16 var(--font-heading);letter-spacing:var(--title-tracking)}
  .reference-shell.tool{grid-template-columns:minmax(0,1fr);gap:0;max-width:900px;margin-inline:auto}
  .tool .breadcrumbs{min-width:0;margin:0}
  .tool .reference-heading{padding-bottom:8px}
  .tool .reference-document{max-width:920px}
  .tool .reference-heading h1{margin-bottom:.4rem}
  .reference-heading>p:not(.eyebrow){max-width:72ch;margin:.65rem 0 0;color:var(--muted);font-size:1rem;line-height:1.6}
  .reference-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
  .reference-body,.reference-content{min-width:0}
  .reference-content :global(p){max-width:74ch}
  .reference-content :global(h2),.reference-content :global(h3){text-wrap:balance}
  .reference-content :global(pre){line-height:1.65}
  .reference-content :global([id]){scroll-margin-top:var(--reference-anchor-offset)}
  .reference-content :global(.section-intro h2),
  .reference-content > :global(section > h2),
  .reference-content > :global(details > summary > h2) {
    font:700 clamp(1.3rem,1.1rem + .65vw,1.6rem)/1.28 var(--font-sans);
    letter-spacing:-.025em;
  }
  .reference-pagination{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:58px;padding-top:22px;border-top:1px solid var(--border)}
  .reference-pagination a{display:grid;gap:5px;min-width:0;padding:10px 0}
  .reference-pagination a:hover,.reference-pagination a:focus-visible{border-color:var(--accent);background:rgb(var(--accent-rgb) / .06)}
  .reference-pagination span{color:var(--muted);font:400 var(--text-xs)/1.5 var(--font-sans)}
  .reference-pagination strong{color:var(--accent);font:700 var(--text-sm) var(--font-sans);overflow-wrap:anywhere}
  .print-document{margin-top:24px;min-height:44px}
  @media(max-width:1080px){
    .reference-shell{grid-template-columns:minmax(0,1fr);gap:0}
    .reference-document{width:100%;margin-inline:auto}
    .reference-document>.breadcrumbs{display:none}
    .breadcrumbs{min-width:0;gap:6px;margin:0;align-items:center}
    .breadcrumbs a{min-height:44px}
  }
  @media(max-width:760px){
    .breadcrumb-current-separator,.breadcrumbs .breadcrumb-parent{display:none}
    .breadcrumb-current{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  }
  @media(max-width:620px){
    .breadcrumbs>:first-child,.breadcrumbs>:nth-child(2){display:none}
  }
  @media(max-width:520px){
    .tool .reference-heading{padding-bottom:4px}
    .reference-heading .eyebrow{display:none}
    .reference-heading{padding-bottom:18px}
    .reference-heading h1{font-size:1.75rem;line-height:1.2;margin:0 0 .6rem}
    .reference-heading>p:not(.eyebrow){font-size:.9375rem;line-height:1.5}
    .reference-actions{margin-top:12px}
    .reference-pagination{grid-template-columns:1fr}
  }
  @media print {
    :global(body:has(.reference-shell) *) { visibility:hidden; }
    .reference-document,.reference-document :global(*) { visibility:visible; }
    .reference-shell { display:block; }.reference-document { max-width:none; --text:#111; --muted:#333; --accent:#111; --interface-accent:#111; --panel:white; --panel-raised:#f5f5f5; --surface:white; --bg:white; --border:#aaa; color:#111; background:white; }
    .reference-document :global(pre) { white-space:pre-wrap; overflow-wrap:anywhere; }
    .reference-motif,.reference-document :global(nav),.reference-document :global(button),.reference-document :global(.reference-actions),.reference-document :global(form) { display:none!important; }
    .reference-document :global(details) { break-inside:auto; }.reference-document :global(h2),.reference-document :global(h3) { break-after:avoid; }
    :global(body:has(.reference-shell)) { background:white; color:black; }
    :global(body:has(.reference-shell))::before { display:none; }
    :global(body:has(.reference-shell) .documentation-shell) { width:100%; padding:0; background:white; }
    :global(body:has(.reference-shell) .public-header),:global(body:has(.reference-shell) .public-footer),:global(body:has(.reference-shell) .reference-sidebar) { display:none!important; }
  }
  @media screen {
    .reference-body :global([data-other-chapter]) { display:none }
    .chapter-list + .reference-body .reference-content > :global(:nth-child(1 of :is(section,details):not([data-other-chapter]))) {
      border-block-start:0;
      padding-block-start:0;
      margin-block-start:0;
    }
  }
  .chapter-list{gap:0 18px;margin:14px 0 18px;padding:4px 2px;border-block:1px solid var(--border)}
  .chapter-list a{display:inline-flex;align-items:center;min-height:44px;font-size:var(--text-sm);font-weight:560;line-height:1.35;color:var(--muted);text-decoration:none;border-bottom:3px solid transparent}
  .chapter-list [aria-current],.chapter-list a:hover{color:var(--interface-accent);border-color:currentColor}
  .read-meter{display:none}
  @media screen and (max-width:900px) {
    .read-meter {
      position: fixed;
      inset: calc(var(--public-header-height, 80px) - 3px) 0 auto;
      display: block;
      height: 3px;
      z-index: 32;
      pointer-events: none;
      background: linear-gradient(to right, var(--interface-accent) var(--read), transparent var(--read));
    }
    .chapter-list{gap:0 12px}
    .chapter-list a {font-size:var(--text-xs)}
    .reference-heading{padding-bottom:0}
  }
  @media print{.chapter-list{display:none}}
</style>
