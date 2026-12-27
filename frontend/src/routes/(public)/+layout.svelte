<script lang="ts">
  import { goto } from '$app/navigation';
  import { keepFocusBelow } from '#lib/visible-focus.ts';
  import { page } from '$app/state';
  import { onMount, setContext } from 'svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import BrandWordmark from '#lib/components/BrandWordmark.svelte';
  import SiteFooter from '#lib/components/SiteFooter.svelte';
  import ThemeSelector from '#lib/components/ThemeSelector.svelte';
  import {
    publicHeaderNavigation,
    publicReferenceNavigation,
    publicReferenceSection,
  } from '#lib/workspaces.ts';
  import type { PublicResourceSlug } from '../../../../lib/public-resource-routes.mts';
  import { clearConsoleWorkflowState } from '#lib/console-workflow-state.ts';
  import {
    PUBLIC_SESSION_CONTEXT,
    endSession,
    readSessionStatus,
    type PublicSessionState,
  } from '#lib/public-session.ts';

  let { children } = $props();
  let session = $state<PublicSessionState>('checking');
  let signingOut = $state(false);
  let logoutError = $state('');
  let logoutUnknown = $state(false);
  let header: HTMLElement;
  let main: HTMLElement;
  let siteMenu = $state<HTMLDetailsElement>();
  let resourcesMenu = $state<HTMLDetailsElement>();
  // Keep the full guide text out of the public shell.
  const featuredGuides = [
    { slug: 'domain-investigation-workflow', label: 'Investigate a domain' },
    { slug: 'rdap-vs-whois', label: 'RDAP versus WHOIS' },
    { slug: 'lookalike-domain-checker', label: 'Lookalike domain review' },
    { slug: 'reporting-and-takedown-guidance', label: 'Reporting and takedown guidance' },
  ] satisfies { slug: PublicResourceSlug; label: string }[];
  const referenceSection = $derived(publicReferenceSection(page.url.pathname));
  const referenceSectionActive = $derived(referenceSection !== null);

  setContext(PUBLIC_SESSION_CONTEXT, () => session);
  onMount(() => {
    void checkSession();
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--public-header-height', header.offsetHeight + 'px');
    // Changing the scroll inset during a resize delivery can trigger another
    // layout in the same cycle when the mobile menu closes.
    let frame = 0;
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    measure();
    resize.observe(header);
    const focus = keepFocusBelow(main, () => header);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      root.style.removeProperty('--public-header-height');
      focus.destroy();
    };
  });

  function publicItemCurrent(href: string): 'page' | 'location' | undefined {
    if (page.url.pathname === href) return 'page';
    if (referenceSection?.href === href) return 'location';
    return undefined;
  }

  function closeSiteMenu() {
    if (siteMenu) siteMenu.open = false;
  }

  function closeResources() {
    if (resourcesMenu) resourcesMenu.open = false;
  }

  function dismissOutside(event: Event) {
    const path = event.composedPath();
    if (siteMenu?.open && !path.includes(siteMenu)) closeSiteMenu();
    if (resourcesMenu?.open && !path.includes(resourcesMenu)) closeResources();
  }

  function escapeMenu(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const open = resourcesMenu?.open ? resourcesMenu : siteMenu;
    if (!open?.open) return;
    event.preventDefault();
    open.open = false;
    open.querySelector('summary')?.focus();
  }

  async function checkSession(){
    session = await readSessionStatus();
    if(session==='anonymous')clearConsoleWorkflowState();
  }

  async function logout(){
    if(signingOut)return;
    signingOut=true;
    logoutError='';
    try{
      const current = await (logoutUnknown ? readSessionStatus() : endSession());
      if(current!=='anonymous'){
        logoutUnknown=current!=='authenticated';
        logoutError=logoutUnknown?'Sign out could not be confirmed. Check the session before continuing.':'You are still signed in. Try signing out again.';
        return;
      }
      logoutUnknown=false;
      session='anonymous';
      clearConsoleWorkflowState();
      await goto('/login',{replace: true});
      clearConsoleWorkflowState();
    }catch{
      window.location.replace('/login');
    }finally{
      signingOut=false;
    }
  }
</script>

<svelte:document onclickcapture={dismissOutside} onfocusin={dismissOutside} onkeydown={escapeMenu} />
<svelte:window onresize={closeResources} />

<div class={['public-shell', { 'documentation-shell': referenceSectionActive }]}>
  <a class="skip-link" href="#main-content">Skip to main content</a>
  <div class="site-header" bind:this={header}>
  <header class="public-header">
    <a class="public-brand" href="/"><span class="brand-copy"><strong><BrandWordmark /><span class="sr-only"> overview</span></strong><small>Domain intelligence console</small></span></a>
    <nav class="public-navigation-desktop" aria-label="Public navigation">
      {#each publicHeaderNavigation as item}
        {const current = $derived(publicItemCurrent(item.href))}
        <a data-public-route={item.href} class={{ active: Boolean(current) }} aria-current={current} href={item.href}>{item.label}</a>
        {#if item.href === '/resources'}
          <details class="resource-menu" bind:this={resourcesMenu}>
            <summary aria-label="Browse resources" title="Browse resource shortcuts"><span class="sr-only">Browse resources</span><IntelligenceIcon name="chevron-down" size={12} className="menu-chevron" /></summary>
            <!-- A disclosure's links remain in the Tab sequence even when ordinary links are skipped. -->
            <div class="resource-panel" role="group" aria-label="Resource shortcuts">
              <div>
                <strong>Investigation guides</strong>
                {#each featuredGuides as guide}
                  {const href = $derived(`/resources/${guide.slug}`)}
                  <a tabindex="0" {href} aria-current={publicItemCurrent(href)} onclick={closeResources}>{guide.label}</a>
                {/each}
                <a tabindex="0" href="/resources#topics" onclick={closeResources}>All topics</a>
              </div>
              <div>
                <strong>Reference and examples</strong>
                {#each publicReferenceNavigation as reference}
                  <a tabindex="0" href={reference.href} aria-current={publicItemCurrent(reference.href)} onclick={closeResources}>{reference.label}</a>
                {/each}
              </div>
            </div>
          </details>
        {/if}
      {/each}
      <a class={['console-link', { active: page.url.pathname==='/login' }]} aria-current={page.url.pathname==='/login'?'page':undefined} aria-label="Open console" href={session==='anonymous'?'/login':'/dashboard'}><span class="console-label-full" aria-hidden="true">Open console</span><span class="console-label-short" aria-hidden="true">Console</span></a>
      <ThemeSelector />
      {#if session==='authenticated'}<button class="sign-out" type="button" disabled={signingOut} onclick={logout}>{signingOut?(logoutUnknown?'Checking session…':'Signing out…'):(logoutUnknown?'Check session':'Sign out')}</button>{/if}
    </nav>
    <div class="public-navigation-mobile">
      <a class={['console-link', { active: page.url.pathname==='/login' }]} aria-current={page.url.pathname==='/login'?'page':undefined} aria-label="Open console" href={session==='anonymous'?'/login':'/dashboard'}>Console</a>
      <ThemeSelector />
      <details class="site-menu" bind:this={siteMenu}>
        <summary><span class="sr-only">Menu</span><span class="menu-icon"><IntelligenceIcon name="menu" size={18} /></span><span class="close-icon"><IntelligenceIcon name="close" size={18} /></span></summary>
        <nav aria-label="Public navigation">
          {#each publicHeaderNavigation as item}
            {const current = $derived(publicItemCurrent(item.href))}
            <a class={{ active: Boolean(current) }} aria-current={current} href={item.href} onclick={closeSiteMenu}>{item.label}</a>
          {/each}
          {#if session==='authenticated'}<button class="sign-out" type="button" disabled={signingOut} onclick={logout}>{signingOut?(logoutUnknown?'Checking session…':'Signing out…'):(logoutUnknown?'Check session':'Sign out')}</button>{/if}
        </nav>
      </details>
    </div>
    {#if logoutError}<p class="session-error" role="alert">{logoutError}</p>{/if}
  </header>
  </div>

  <div class="public-body">
  <main class={['public-content', {
    'reference-page': referenceSectionActive,
    'login-page': page.url.pathname === '/login',
  }]} id="main-content" bind:this={main} tabindex="-1">
    {@render children()}
  </main>

  <SiteFooter />
  </div>
</div>

<style>
  .public-shell{display:flex;flex-direction:column;--public-width:1280px;--public-gutter:clamp(20px,4vw,48px);width:min(var(--public-width),100%);min-height:100vh;margin:auto;padding-inline:var(--public-gutter)}
  .public-body{display:flex;flex-direction:column;flex:1 0 auto;min-width:0}
  .public-body .public-content{flex:1 0 auto}
  .public-shell.documentation-shell{--public-width:1528px;background:var(--reading-surface)}
  .site-header{position:sticky;top:0;z-index:31;flex:none;background:var(--bg)}
  .documentation-shell .site-header{background:var(--reading-surface)}
  @media screen {
    :global(html:has(.public-shell)){scroll-padding-block-start:var(--public-header-height, 80px)}
  }
  @media print{.site-header{display:none}}
  .public-header{max-width:calc(var(--public-width) - 2 * var(--public-gutter));margin-inline:auto;display:flex;position:static;inset:auto;z-index:auto;height:auto;align-items:center;justify-content:space-between;gap:12px 24px;padding:18px 0;border-bottom:1px solid var(--border);background:transparent;container:public-header/inline-size;flex-wrap:wrap}
  :global(:root[data-theme='light']) .public-shell{width:100%;padding-inline:0}
  :global(:root[data-theme='light']) :is(.public-body,.public-header){width:min(var(--public-width),100%);margin:auto;padding-inline:var(--public-gutter)}
  :global(:root[data-theme='light']) .site-header{border-bottom:1px solid var(--border);background:var(--panel);color:var(--text)}
  :global(:root[data-theme='light']) .public-header{max-width:var(--public-width);border-bottom:0}
  .public-brand{display:flex;min-height:44px;align-items:center;gap:10px;font-family:var(--font-sans)}
  /* The combined wordmark carries the magnifier, so the header shows no separate mark. On wider
     screens the tagline sits beside it after a thin rule, keeping the header to one line. */
  .public-brand .brand-copy{display:flex;align-items:center;gap:var(--descriptor-inset)}
  .public-brand strong,.public-brand small{display:block}
  .public-brand strong{font-size:1.4rem}
  .public-brand small{max-width:26ch;padding-left:var(--descriptor-inset);border-left:1px solid var(--rule-major);color:var(--muted);font:550 var(--text-2xs)/1.55 var(--font-sans)}
  .public-navigation-desktop{--public-nav-control-h:38px;position:relative;display:flex;align-items:center;gap:5px;margin:0}
  .public-navigation-desktop a,.public-navigation-desktop button,.public-navigation-mobile>a,.site-menu>summary{display:inline-flex;position:static;width:auto;height:var(--public-nav-control-h,44px);min-height:var(--public-nav-control-h,44px);align-items:center;justify-content:center;margin:0;padding:0 11px;border:1px solid transparent;border-radius:var(--radius-sm);color:var(--muted);background:transparent;font:650 var(--text-xs) var(--font-sans);white-space:nowrap}
  .public-navigation-desktop :global(.theme-selector){height:var(--public-nav-control-h);margin:0 5px;font-size:var(--text-xs)}
  .public-navigation-desktop :global(.theme-control),.public-navigation-desktop :global(.theme-trigger){height:100%}
  .public-navigation-desktop :global(.theme-trigger){min-height:100%;font-size:inherit}
  .public-navigation-desktop a::before{content:none}
  .public-navigation-desktop a[data-public-route][aria-current]{position:relative;color:var(--text);border-bottom-color:transparent}
  .public-navigation-desktop a[data-public-route][aria-current]::after{content:'';position:absolute;inset:auto 11px 3px;height:2px;background:var(--interface-accent)}
  .public-navigation-desktop a:hover,.public-navigation-desktop button:hover,.public-navigation-mobile>a:hover,.site-menu>summary:hover{border-color:var(--border);color:var(--text);background:rgb(var(--accent-rgb) / .07)}
  .public-navigation-desktop a.console-link,.public-navigation-mobile>a.console-link{border-color:color-mix(in srgb,var(--accent) 45%,var(--border));color:var(--accent)}
  .console-label-short{display:none}
  .public-navigation-desktop button.sign-out{color:var(--muted)}
  .public-navigation-desktop a[data-public-route="/resources"]{padding-inline-end:6px;border-start-end-radius:0;border-end-end-radius:0}
  .public-navigation-desktop a[data-public-route="/resources"][aria-current]::after{inset-inline-end:6px}
  .resource-menu{position:static;margin-inline-start:-5px}
  .public-navigation-desktop a[data-public-route="/resources"]:has(+ .resource-menu:is([open],:focus-within)),
  .public-navigation-desktop a[data-public-route="/resources"]:is(:hover,:focus-visible) + .resource-menu summary{
    background:var(--selection-surface);
    border-color:var(--border)
  }
  .resource-menu summary{display:flex;align-items:center;justify-content:center;list-style:none;width:26px;min-height:var(--public-nav-control-h);border:1px solid transparent;border-radius:0 var(--radius-sm) var(--radius-sm) 0;color:var(--muted);cursor:pointer}
  .resource-menu summary::-webkit-details-marker{display:none}
  .resource-menu summary:is(:hover,:focus-visible),.resource-menu[open] summary{color:var(--interface-accent);border-color:currentColor;background:var(--selection-surface)}
  .resource-panel{position:absolute;max-height:calc(100dvh - var(--public-header-height, 80px) - 16px);overflow:auto;z-index:30;top:calc(100% + 8px);right:0;display:grid;grid-template-columns:1.2fr 1fr;gap:16px;width:min(32rem,100cqi);max-height:calc(100dvh - 96px);overflow:auto;overscroll-behavior:contain;padding:16px;border:1px solid var(--border-strong);border-radius:var(--radius-md);background:var(--panel);box-shadow:var(--floating-shadow)}
  .resource-panel strong{display:block;margin:4px 10px 8px;color:var(--text);font:700 var(--text-sm)/1.4 var(--font-sans)}
  .public-navigation-desktop .resource-panel a{display:flex;height:auto;min-height:44px;padding:8px 10px;justify-content:flex-start;white-space:normal;line-height:1.4}
  .resource-panel a:is(:hover,:focus-visible){text-decoration:underline;text-underline-offset:.2em}
  .public-navigation-mobile{display:none}
  .public-navigation-mobile :global(.theme-selector){--theme-trigger-width:44px;height:44px;margin:0;font-size:var(--text-2xs)}
  .public-navigation-mobile :global(.theme-trigger){height:44px;justify-content:center;gap:0;padding:0}
  .public-navigation-mobile :global(.theme-trigger-label),.public-navigation-mobile :global(.theme-trigger .menu-chevron){display:none}
  .site-menu{position:static}
  .site-menu>summary{list-style:none;width:44px;border-color:var(--border-strong);color:var(--text);background:var(--panel)}
  .menu-icon,.close-icon{display:grid;place-items:center}
  .site-menu:not([open]) .close-icon,.site-menu[open] .menu-icon{display:none}
  .site-menu>summary::-webkit-details-marker{display:none}
  .site-menu[open]>summary{border-color:var(--accent);color:var(--accent);background:rgb(var(--accent-rgb) / .08)}
  .site-menu nav{position:absolute;max-height:calc(100dvh - var(--public-header-height, 80px) - 16px);overflow:auto;overscroll-behavior:contain;z-index:30;top:calc(100% + 8px);right:0;display:grid;width:min(250px,calc(100vw - 24px));gap:4px;padding:8px;border:1px solid var(--border-strong);border-radius:var(--radius-md);background:var(--panel);box-shadow:var(--floating-shadow)}
  .site-menu nav a,.site-menu nav button{display:flex;min-height:44px;align-items:center;padding:8px 10px;border:1px solid transparent;border-radius:var(--radius-sm);background:transparent;color:var(--muted);font:650 var(--text-xs) var(--font-sans);text-align:left}
  .site-menu nav a:hover,.site-menu nav a:focus-visible,.site-menu nav a.active,.site-menu nav button:hover,.site-menu nav button:focus-visible{border-color:var(--border);color:var(--text);background:rgb(var(--accent-rgb) / .07)}
  .site-menu nav button{width:100%}
  .session-error{flex:1 0 100%;max-width:100%;margin:0;padding:8px 10px;border:1px dotted var(--danger);border-radius:var(--radius-sm);color:var(--danger);font:700 var(--text-2xs) var(--mono);line-height:1.45;overflow-wrap:anywhere}
  .public-content{width:100%;margin:0;padding:clamp(32px,4.4vw,64px) 0 0}
  .public-content.reference-page{padding-top:30px;container:reference-area / inline-size}
  .public-content.login-page{padding-top:clamp(20px,4vw,48px)}
  @container public-header (max-width:58.75rem){
    .public-brand small{display:none}
    .console-label-full{display:none}
    .console-label-short{display:inline}
    .public-navigation-desktop{gap:2px}
    .public-navigation-desktop a,.public-navigation-desktop button{padding-inline:8px}
  }
  @container public-header (max-width:48.75rem){
    .public-navigation-desktop{display:none}
    .public-navigation-mobile{display:flex;position:relative;flex:1 1 auto;align-items:center;justify-content:flex-end;gap:5px;--public-nav-control-h:44px}
  }
  @media(max-width:720px){
    .public-shell{--public-gutter:12px}
    .public-header{align-items:center;flex-direction:row;gap:6px;padding-block:12px}
    .public-brand{flex:0 0 auto}
    .public-brand{gap:6px}
    .public-brand .brand-copy{display:block}
    .public-brand strong{font-size:1rem}
    .public-navigation-desktop{display:none}
    .public-navigation-mobile{display:flex;position:relative;flex:1 1 auto;align-items:center;justify-content:flex-end;gap:5px;--public-nav-control-h:44px}
    .public-navigation-mobile>a,.site-menu>summary{min-width:44px;padding-inline:7px;font-size:var(--text-2xs)}
    .public-content{padding-top:24px}
    .public-content.reference-page{padding-top:12px}
  }
  @media(max-width:440px){
    .public-header{gap:4px}
    .public-brand{gap:4px}
    .public-brand .brand-copy{display:block}
    .public-brand strong{font-size:.95rem}
    .public-navigation-mobile>a,.site-menu>summary{line-height:1}
    .public-navigation-mobile :global(.theme-selector){font-size:var(--text-2xs);line-height:1}
  }
</style>
