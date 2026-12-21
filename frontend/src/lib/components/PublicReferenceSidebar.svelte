<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import DocumentationSearchContent from './DocumentationSearchContent.svelte';
  import { handlesLocalLink } from '#lib/link-activation.ts';
  import DocumentationSearch from '#lib/components/DocumentationSearch.svelte';
  import { revealDocumentationTarget } from '#lib/documentation-anchors.ts';
  import {
    PUBLIC_REFERENCE_GROUPS,
    publicReferenceDestination,
  } from '#lib/public-reference-navigation.ts';
  let {
    currentPath,
    currentTitle,
    currentSections = [],
    trail,
    tool,
  }: {
    currentPath: string;
    currentTitle: string;
    currentSections?: readonly Readonly<{ href: string; label: string }>[];
    trail: Snippet;
    tool: boolean;
  } = $props();
  const currentLabel = $derived(publicReferenceDestination(currentPath)?.label ?? currentTitle);
  let activeSectionHref = $state('');
  let navigator: HTMLDialogElement;
  let sidebar: HTMLElement;
  let pageTree = $state<HTMLElement>();
  let sectionsBox = $state<HTMLElement>();
  let ready = $state(false);
  let navigatorOpen = $state(false);
  let navigatorTrigger: HTMLButtonElement | null = null;
  let dismissedTrigger: HTMLButtonElement | null = null;

  async function openNavigator(trigger: HTMLButtonElement) {
    // Pointer activation does not focus buttons in every browser.
    dismissedTrigger = null;
    navigatorTrigger = trigger;
    trigger.focus({ preventScroll: true });
    navigatorOpen = true;
    await tick();
    navigator.showModal();
  }

  function dismissNavigator() {
    dismissedTrigger = navigatorTrigger;
    navigator.close();
  }

  async function navigatorClosed() {
    if (navigator.open) return;
    navigatorOpen = false;
    const trigger = dismissedTrigger;
    dismissedTrigger = null;
    if (!trigger) return;
    // Restore focus after native close and removal of the dialog contents.
    // Link activation instead leaves focus on the destination.
    await tick();
    if (!navigatorOpen && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function followLink(event: MouseEvent, href: string) {
    if (!handlesLocalLink(event)) return;
    navigator.close();
    if (!href.startsWith('#')) return;
    const target = document.getElementById(href.slice(1));
    if (!target) return;
    revealDocumentationTarget(target);
    // Let the anchor own scrolling; move keyboard focus out of the closed dialog.
    const focusTarget = target;
    const previous = focusTarget.getAttribute('tabindex');
    focusTarget.setAttribute('tabindex', '-1');
    focusTarget.focus({ preventScroll: true });
    focusTarget.addEventListener('blur', () => {
      if (previous === null) focusTarget.removeAttribute('tabindex');
      else focusTarget.setAttribute('tabindex', previous);
    }, { once: true });
  }

  function updateActiveSection() {
    const anchorOffset = Number.parseFloat(getComputedStyle(sidebar).getPropertyValue('--reference-anchor-offset')) || 0;
    let next = currentSections[0]?.href ?? '';
    for (const item of currentSections) {
      const target = document.getElementById(item.href.slice(1));
      if (target && target.getBoundingClientRect().top <= anchorOffset + 8) next = item.href;
    }
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
      next = currentSections.at(-1)?.href ?? next;
    }
    activeSectionHref = next;
  }

  // The desktop page tree scrolls independently below the search field. Keep
  // the current page and its active section inside it without moving the page.
  function keepInPageTreeView(element: HTMLElement | null, align: 'nearest' | 'start' = 'nearest', container: HTMLElement | undefined = pageTree) {
    if (!element || !container || container.scrollHeight <= container.clientHeight) return;
    const view = container.getBoundingClientRect(), box = element.getBoundingClientRect();
    const above = box.top - view.top - 8, below = box.bottom - view.bottom + 8;
    if (align === 'start' || above < 0) container.scrollTop += above;
    else if (below > 0) container.scrollTop += Math.min(below, above);
  }

  function revealCurrentPage() {
    if (!pageTree) return;
    const current = pageTree.querySelector<HTMLElement>('.current-page');
    if (current && current.offsetHeight > pageTree.clientHeight) keepInPageTreeView(current.querySelector<HTMLElement>('.page-link'), 'start');
    else keepInPageTreeView(current);
  }

  onMount(() => {
    ready = true;
    let frame = 0;
    const scheduleUpdate = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        updateActiveSection();
      });
    };
    revealCurrentPage();
    scheduleUpdate();
    addEventListener('scroll', scheduleUpdate, { passive: true });
    const resize = () => { revealCurrentPage(); revealCurrentSection(); scheduleUpdate(); };
    addEventListener('resize', resize);
    addEventListener('hashchange', scheduleUpdate);
    const desktop = matchMedia('(min-width: 1081px)');
    const closeOnDesktop = () => { if (desktop.matches && !tool) navigator.close(); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      removeEventListener('scroll', scheduleUpdate);
      removeEventListener('resize', resize);
      removeEventListener('hashchange', scheduleUpdate);
      desktop.removeEventListener('change', closeOnDesktop);
      navigator.close();
    };
  });

  $effect(() => {
    currentPath;
    currentSections;
    activeSectionHref = currentSections[0]?.href ?? '';
    if (typeof window === 'undefined') return;
    const frame = requestAnimationFrame(() => { revealCurrentPage(); updateActiveSection(); });
    return () => cancelAnimationFrame(frame);
  });

  function revealCurrentSection() {
    keepInPageTreeView(sectionsBox?.querySelector<HTMLElement>('.page-sections a[aria-current="location"]') ?? null, 'nearest', sectionsBox);
  }

  $effect(() => {
    if (!activeSectionHref) return;
    const frame = requestAnimationFrame(revealCurrentSection);
    return () => cancelAnimationFrame(frame);
  });
</script>

<!-- Anchors on the current page are kept apart from the page tree, so the two kinds
     of destination are never interleaved in one list. -->
{#snippet sections(mobile = false)}
  {#if currentSections.length}
    <nav class="page-sections" aria-label={`${currentLabel} sections`}>
      <p>On this page</p>
      <ul>
        {#each currentSections as section}
          <li><a aria-current={section.href === activeSectionHref ? 'location' : undefined} href={section.href} onclick={mobile ? (event) => followLink(event, section.href) : undefined}>{section.label}</a></li>
        {/each}
      </ul>
    </nav>
  {/if}
{/snippet}

{#snippet pages(mobile = false)}
  <nav class="reference-tree" aria-label="Documentation">
    <p class="tree-title">Browse guides</p>
    {#each PUBLIC_REFERENCE_GROUPS as group}
      <section class="reference-group">
        <h2>{group.label}</h2>
        <ul>
        {#each group.items as item}
          <li class:current-page={item.href === currentPath}>
            <a class="page-link" aria-current={item.href === currentPath ? 'page' : undefined} href={item.href} onclick={mobile ? (event) => followLink(event, item.href) : undefined}>{item.label}</a>
          </li>
        {/each}
        {#if group.label === 'Reference' && currentPath !== '/resources'}
          <li><a class="page-link" href="/resources#glossary" onclick={mobile ? (event) => followLink(event, '/resources#glossary') : undefined}>Glossary</a></li>
        {/if}
        </ul>
      </section>
    {/each}
  </nav>
{/snippet}

<aside class="reference-sidebar" class:tool bind:this={sidebar}>
  <div class="toolbar-trail">{@render trail()}</div>
  <div class="reference-browser">
    <button type="button" disabled={!ready} aria-label="Browse documentation" aria-haspopup="dialog" aria-expanded={navigatorOpen} onclick={(event) => openNavigator(event.currentTarget)}>Browse<span class="long-label">{' '}documentation</span></button>
  </div>
  {#if !tool}
    <div class="reference-search"><DocumentationSearch /></div>
    {#if currentSections.length}<div class="current-sections" bind:this={sectionsBox}>{@render sections()}</div>{/if}
    <div class="desktop-navigation" bind:this={pageTree}>
      {@render pages()}
    </div>
  {/if}
</aside>

<dialog class="reference-navigator" bind:this={navigator} aria-labelledby="reference-navigator-title" onclose={navigatorClosed} oncancel={event => { event.preventDefault(); dismissNavigator(); }}>
  <header><h2 id="reference-navigator-title">Documentation</h2><button type="button" onclick={dismissNavigator}>Close</button></header>
  {#if navigatorOpen}
    {#if tool}
      <DocumentationSearchContent onopen={href => { navigator.close(); return goto(href); }} />
    {/if}
    {@render sections(true)}
    {@render pages(true)}
  {/if}
</dialog>

<style>
  .reference-sidebar{position:sticky;top:18px;display:flex;flex-direction:column;min-width:0;max-height:calc(100dvh - 36px);padding-right:18px;border-right:1px solid var(--border)}
  .reference-search{flex:none;padding-bottom:16px}
  .desktop-navigation{min-height:0;overflow-y:auto;scrollbar-width:thin}
  /* This page's sections and the page tree scroll separately, so each keeps its own place. */
  .current-sections{flex:none;max-height:38%;overflow-y:auto;scrollbar-width:thin;margin-bottom:16px;border-bottom:1px solid var(--border)}
  .current-sections .page-sections{border-bottom:0;margin-bottom:0}
  .reference-group+.reference-group{margin-top:24px}
  .reference-group h2{margin:0 10px 8px;color:var(--text);font:700 var(--text-sm)/1.4 var(--font-sans)}
  ul{margin:0;padding:0;list-style:none}
  .page-link{display:block;padding:9px 10px;border-radius:var(--radius-sm);color:var(--muted);font:500 var(--text-sm)/1.45 var(--font-sans);overflow-wrap:anywhere}
  .page-link:hover,.page-link:focus-visible{color:var(--text);background:var(--control-hover)}
  .page-link[aria-current='page']{color:var(--interface-accent);background:var(--panel-raised);font-weight:700}
  .page-sections{margin:0 0 20px;padding:0 0 16px;border-bottom:1px solid var(--border)}
  .page-sections p,.tree-title{margin:0 10px 6px;color:var(--muted);font:600 var(--text-2xs)/1.45 var(--mono);letter-spacing:.06em;text-transform:uppercase}
  .tree-title{margin-bottom:14px}
  .page-sections a{display:flex;min-height:32px;align-items:center;padding:6px 8px;color:var(--muted);font:400 var(--text-xs)/1.45 var(--font-sans);overflow-wrap:anywhere}
  .page-sections a:hover,.page-sections a:focus-visible{color:var(--text);text-decoration:underline;text-underline-offset:3px}
  .page-sections a[aria-current='location']{color:var(--interface-accent);font-weight:600;box-shadow:inset 2px 0 currentColor}
  .reference-browser,.toolbar-trail{display:none}
  .toolbar-trail{margin-inline-end:auto;min-width:0}
  .reference-navigator{width:min(420px,calc(100vw - 24px));max-height:calc(100dvh - 32px);padding:0 20px 20px;border:1px solid var(--border-strong);border-radius:var(--radius-md);background:var(--bg);color:var(--text);overscroll-behavior:contain}
  .reference-navigator::backdrop{background:rgb(0 0 0 / .55)}
  :global(body:has(.reference-navigator[open])){overflow:hidden}
  .reference-navigator header{display:flex;position:sticky;top:0;z-index:1;gap:16px;align-items:center;justify-content:space-between;padding:16px 0;margin-bottom:16px;border-bottom:1px solid var(--border);background:var(--bg)}
  .reference-navigator header h2{margin:0;color:var(--text);font:700 var(--text-md)/1.4 var(--font-sans);letter-spacing:normal;text-transform:none;overflow-wrap:anywhere}
  .reference-navigator button{flex:none;min-height:44px;padding:8px 12px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);background:var(--surface);color:var(--text);font:600 var(--text-sm) var(--font-sans)}
  .reference-navigator .page-sections a,.reference-navigator .page-link{min-height:44px}
  .reference-sidebar.tool{position:static;flex-direction:row;align-items:center;justify-content:space-between;gap:8px;max-height:none;overflow:visible;padding:0 0 8px;margin-bottom:18px;border:none;border-bottom:1px solid var(--border)}
  .tool .reference-browser,.tool .toolbar-trail{display:block}
  .tool .reference-browser button{background:transparent;color:var(--interface-accent);border-color:transparent;padding-inline:8px;text-decoration:underline;text-underline-offset:.2em}

  @media(max-width:1080px){
    .reference-sidebar{flex-direction:row;align-items:center;justify-content:space-between;gap:12px;top:0;z-index:20;max-height:none;overflow:visible;margin-bottom:10px;padding:2px 0;background:var(--reading-surface,var(--bg));border:0;border-bottom:1px solid var(--border)}
    .reference-search{position:static;padding:0;order:2}
    .desktop-navigation,.current-sections{display:none}
    .reference-browser,.toolbar-trail{display:block}
    .reference-sidebar .reference-browser button{border-color:transparent;background:none;padding-inline:6px;color:var(--accent);font-size:var(--text-xs)}
  }
  @media(max-width:620px){
    .reference-sidebar,.reference-sidebar.tool{gap:6px;flex-wrap:wrap;margin-bottom:12px;padding-block:2px}
    .long-label{display:none}
  }
  .reference-browser button{min-height:44px;padding:10px 12px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);background:var(--surface);color:var(--text);font:600 var(--text-sm)/1.4 var(--font-sans);text-align:left}
  .reference-browser button:hover,.reference-browser button:focus-visible{color:var(--accent);border-color:var(--accent)}
</style>
