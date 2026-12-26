<script lang="ts">
  import { beforeNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount, setContext, tick } from 'svelte';
  import {
    consoleNavigationGroups,
    isNavigationItemActive,
    monitorNavigation,
    isProtectedDestination,
    publicHomepage,
    referenceNavigation,
  } from '#lib/workspaces.ts';
  import { preloadBestEffort, preloadOnIdle } from '#lib/idle-preload.ts';
  import { CAPABILITY_CONTEXT, fetchCapabilities, type CapabilityReport } from '#lib/capabilities.ts';
  import { endSession, readSessionStatus } from '#lib/public-session.ts';
  import BrandWordmark from '#lib/components/BrandWordmark.svelte';
  import CommandPalette from '#lib/components/CommandPalette.svelte';
  import ConsoleLoading from '#lib/components/ConsoleLoading.svelte';
  import BrowserWorkspaceIndicator from '#lib/components/BrowserWorkspaceIndicator.svelte';
  import CommandKey from '#lib/components/CommandKey.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import SiteFooter from '#lib/components/SiteFooter.svelte';
  import ThemeSelector from '#lib/components/ThemeSelector.svelte';
  import { CONSOLE_PRESENTATION_CONTEXT, type ConsolePresentation, type ConsolePresentationContext } from '#lib/appearance.ts';
  import AnalystUndo from '#lib/components/AnalystUndo.svelte';
  import { keepFocusBelow } from '#lib/visible-focus.ts';
  import { borderSize } from '#lib/resize-entry.ts';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import { reloadDeferredModulePage } from '#lib/deferred-module.ts';
  import { initializeBrowserLocalData, type BrowserLocalDataServiceState } from '#lib/browser-local-data-service.ts';
  import { clearConsoleWorkflowState, subscribeSelectedConsoleCase, clearConsoleReferenceView, readConsoleReferenceView, subscribeConsoleReferenceView, CONSOLE_SAVED_WORK_SEARCH } from '#lib/console-workflow-state.ts';
  import { hasUnlockedBrowserWorkspace, lockBrowserWorkspace } from '#lib/browser-workspace-unlock.ts';
  import { isLocalApplication } from '#lib/local-application-context.ts';
  import { hasUnprotectedCaseDrafts } from '#lib/controllers/case-draft-state.ts';
  let localApplication = $state(false);
  import {
    hasStoredInvestigationGuide,
    INVESTIGATION_GUIDE_EVENT,
  } from '#lib/investigation-guide-storage.ts';

  let { children } = $props();
  let session = $state<'checking'|'authenticated'|'unavailable'|'ended'>('checking');
  let navOpen = $state(false);
  let commandOpen = $state(false);
  let startInSavedWork = $state(false);
  let commandKeyboardHints = $state(false);
  let signingOut = $state(false);
  let logoutError = $state('');
  let logoutUnknown = $state(false);
  let capabilities = $state<CapabilityReport|null>(null);
  let capabilitiesChecked = $state(false);
  let localData = $state<BrowserLocalDataServiceState>({ state: 'idle' });
  let storageErrorHeading = $state<HTMLHeadingElement>();
  let consoleHeader = $state<HTMLElement>();
  let noticeDock = $state<HTMLDivElement>();
  let noticeDockHeight = $state(0);
  let navigationPanel = $state<HTMLElement>();
  let navigationToggle = $state<HTMLButtonElement>();
  let commandTrigger = $state<HTMLButtonElement>();
  let commandReturnFocus: HTMLElement | undefined;
  let investigationGuideRequested = $state(false);
  let revealInvestigationGuideOnMount = $state(false);
  let selectedCaseId = $state<string | null>(null);
  let referenceContent = $state<'empty' | 'trail' | 'checkpoints'>('empty');
  let tabReferencesOpen = $state(false);
  let favouritesOpen = $state(false);
  let railOnly = $state(false);

  const workspaceLayout = $derived.by(() => {
    const { pathname } = page.url;
    if (pathname === '/lookup' || pathname === '/cases') return 'investigation';
    if (pathname === '/bulk' || pathname === '/discover' || isNavigationItemActive(monitorNavigation, page.url)) return 'triage';
    if (pathname === '/monitor' || pathname === '/brands') return 'management';
    return 'hub';
  });
  let presentation = $state<ConsolePresentation>('desk');
  let readingRoute = $state('');
  let readingOrigin: HTMLElement | undefined;
  let exitReading = $state<HTMLButtonElement>();
  const reading = $derived(readingRoute === page.url.pathname);
  $effect(() => {
    if (!reading) {
      readingRoute = '';
      readingOrigin = undefined;
    }
  });

  async function toggleReading(origin: HTMLElement) {
    const entering = !reading;
    const previous = readingOrigin;
    const exitingFromHeader = origin === exitReading;
    if (entering) readingOrigin = origin;
    readingRoute = entering ? page.url.pathname : '';
    await tick();
    const anchor = entering ? origin : exitingFromHeader || !origin.isConnected ? previous : origin;
    if (anchor?.isConnected && anchor.getClientRects().length) {
      anchor.focus({ preventScroll: true });
      anchor.scrollIntoView({block:'nearest',behavior:'instant'});
    } else (entering ? exitReading : commandTrigger)?.focus({ preventScroll:true });
  }
  setContext<ConsolePresentationContext>(CONSOLE_PRESENTATION_CONTEXT, {
    get current() { return presentation; }, get reading() { return reading; }, toggleReading,
  });
  const showCaseContext = $derived(Boolean(selectedCaseId)
    && page.url.pathname !== '/cases'
    && !(page.url.pathname === '/monitor' && (page.url.searchParams.get('view') === 'cases' || page.url.searchParams.has('case'))));
  const triageUndo = $derived(page.url.pathname === '/bulk' || page.url.pathname === '/discover');
  const currentTask = $derived(consoleNavigationGroups.flatMap(group => group.items)
    .find(item => isNavigationItemActive(item, page.url))?.label
    ?? referenceNavigation.find(item => item.href === page.url.pathname)?.label ?? 'Console');
  setContext(CAPABILITY_CONTEXT, () => capabilities);
  beforeNavigate(({ to, willUnload, cancel }) => {
    // Leaving an unlocked console replaces the document, including cached
    // results and module state. Returning requires a fresh explicit unlock.
    if (hasUnlockedBrowserWorkspace() && to && !willUnload && !isProtectedDestination(to.url)) {
      cancel();
      window.location.assign(to.url.href);
    }
  });
  onMount(() => {
    localApplication = isLocalApplication();
    const cancelNavigationPreload = preloadOnIdle(() => preloadBestEffort(() => import('#lib/console-command-navigation.ts')));
    const unsubscribeCase = subscribeSelectedConsoleCase((id) => { selectedCaseId = id; });
    const refreshReferenceView = () => {
      const view = readConsoleReferenceView();
      referenceContent = view.checkpoints.length ? 'checkpoints' : view.visits.length ? 'trail' : 'empty';
    };
    const unsubscribeReferences = subscribeConsoleReferenceView(refreshReferenceView);
    refreshReferenceView();
    window.addEventListener('pagehide', clearConsoleReferenceView);
    void checkSession();
    if (hasStoredInvestigationGuide()) investigationGuideRequested = true;
    const showInvestigationGuide = () => {
      if (!investigationGuideRequested) revealInvestigationGuideOnMount = true;
      investigationGuideRequested = true;
    };
    window.addEventListener(INVESTIGATION_GUIDE_EVENT, showInvestigationGuide);
    const mobileNavigation = window.matchMedia('(max-width: 900px)');
    const closeAtDesktopWidth = (event: MediaQueryListEvent) => {
      if (!event.matches) navOpen = false;
      else railOnly = false;
    };
    mobileNavigation.addEventListener('change', closeAtDesktopWidth);
    return () => {
      lockBrowserWorkspace();
      cancelNavigationPreload();
      unsubscribeCase();
      unsubscribeReferences();
      window.removeEventListener('pagehide', clearConsoleReferenceView);
      mobileNavigation.removeEventListener('change', closeAtDesktopWidth);
      window.removeEventListener(INVESTIGATION_GUIDE_EVENT, showInvestigationGuide);
    };
  });

  function signInTarget(){
    const destination = isProtectedDestination(page.url)
      ? `${page.url.pathname}${page.url.search}${page.url.hash}`
      : '/dashboard';
    return `/login?next=${encodeURIComponent(destination)}`;
  }

  async function loadCapabilityReport(){
    capabilitiesChecked=false;
    capabilities=await fetchCapabilities();
    capabilitiesChecked=true;
  }

  async function checkSession(){
    session='checking';
    try{
      const current = await readSessionStatus();
      if(current==='anonymous'){
        clearConsoleWorkflowState();
        if (localApplication) { window.location.replace('/login'); return; }
        try{await goto(signInTarget(),{replace: true});}
        finally{clearConsoleWorkflowState();}
        return;
      }
      if(current!=='authenticated'){session='unavailable';return;}
      localData={state:'initializing'};
      session='authenticated';
      const [storageState]=await Promise.all([initializeBrowserLocalData(),loadCapabilityReport()]);
      localData=storageState;
    }catch{
      session='unavailable';
    }
  }

  async function retryLocalData(){
    localData={state:'initializing'};
    localData=await initializeBrowserLocalData();
  }

  async function createSavedViewStorage(){
    if (localData.state !== 'error' || localData.code !== 'LOCAL_DATA_MISSING') return;
    if (!window.confirm('Create empty saved case view storage in this workspace? This does not recover lost views. If views were previously saved here, restore a verified backup instead. Existing records and files will not be replaced.')) return;
    localData={state:'initializing'};
    localData=await initializeBrowserLocalData({createMissingCollections:['case_views']});
    await tick();
    (localData.state === 'ready' ? document.querySelector<HTMLElement>('#main-content') : storageErrorHeading)?.focus();
  }

  async function createEvidenceCaseStorage(){
    if (localData.state !== 'error' || localData.code !== 'LOCAL_DATA_MISSING') return;
    if (!window.confirm('Create empty evidence Case and, if missing, saved-view storage? This cannot recover previously saved records. Existing records and original files must remain intact.')) return;
    localData={state:'initializing'};
    localData=await initializeBrowserLocalData({createMissingCollections:['evidence_cases','case_views']});
    await tick();
    (localData.state === 'ready' ? document.querySelector<HTMLElement>('#main-content') : storageErrorHeading)?.focus();
  }

  async function logout(){
    if(signingOut)return;
    if(hasUnprotectedCaseDrafts()&&!window.confirm(logoutUnknown
      ? 'Some case edits are not saved. Checking the session may close the console and lose those edits. Check anyway?'
      : 'Some case edits are not saved. Sign out and lose those edits?'))return;
    signingOut=true;
    logoutError='';
    const current = await (logoutUnknown ? readSessionStatus() : endSession());
    if(current!=='anonymous'){
      logoutUnknown = current!=='authenticated';
      logoutError = logoutUnknown ? 'Sign out could not be confirmed. Check the session before continuing.'
        : 'You are still signed in. Try signing out again.';
      signingOut=false;
      return;
    }
    clearConsoleWorkflowState();
    lockBrowserWorkspace();
    session='ended';
    // Unmount drafts and their leave handlers before replacing the document.
    // A committed logout must never leave protected-looking controls usable.
    await tick();
    window.location.replace('/login');
  }

  function visibleFocusables(container: HTMLElement | undefined){
    if (!container) return [];
    return [...container.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,summary,[tabindex]')]
      .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled')
        && !element.closest('[inert]') && element.getClientRects().length > 0);
  }

  function visibleShellFocusables(){
    return [consoleHeader,navigationPanel].flatMap(visibleFocusables);
  }

  async function openNavigation(){
    navOpen=true;
    await tick();
    navigationToggle?.focus();
  }

  async function closeNavigation(returnFocus=true){
    navOpen=false;
    await tick();
    if(returnFocus)navigationToggle?.focus();
  }

  async function openCommandPalette(savedWork = false, origin?: HTMLElement){
    if(commandOpen)return;
    const focusedElement=document.activeElement instanceof HTMLElement&&document.activeElement!==document.body
      ?document.activeElement
      :undefined;
    commandReturnFocus=navOpen?commandTrigger:(origin??focusedElement??commandTrigger);
    startInSavedWork=savedWork;
    if(navOpen)await closeNavigation(false);
    commandOpen=true;
  }
  setContext(CONSOLE_SAVED_WORK_SEARCH, (origin: HTMLElement) => openCommandPalette(true, origin));

  async function closeCommandPalette(restoreFocus=true){
    const focusTarget=commandReturnFocus;
    commandReturnFocus=undefined;
    commandOpen=false;
    await tick();
    if(!restoreFocus)return;
    if(focusTarget?.isConnected&&!focusTarget.closest('[inert]'))focusTarget.focus();
    else commandTrigger?.focus();
  }

  function toggleNavigation(event:MouseEvent){
    event.preventDefault();
    event.stopPropagation();
    if(navOpen)void closeNavigation();
    else void openNavigation();
  }

  function handleKeydown(event:KeyboardEvent){
    if(event.defaultPrevented)return;
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
      event.preventDefault();
      if(document.querySelector('dialog:modal'))return;
      if(event.repeat)return;
      if(commandOpen)void closeCommandPalette();
      else void openCommandPalette();
      return;
    }
    if(commandOpen)return;
    if(!navOpen)return;
    if(event.key==='Escape'){
      event.preventDefault();
      void closeNavigation();
      return;
    }
    if(event.key!=='Tab')return;
    const focusables=visibleShellFocusables();
    if(focusables.length===0){event.preventDefault();return;}
    const first=focusables[0];
    const last=focusables[focusables.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  }
  function runtimeLabel(){return capabilities?.runtime==='netlify'?'Netlify':capabilities?.runtime==='express'?'Express':'Hosted';}
  function capabilityStatus(){return capabilitiesChecked?(capabilities?runtimeLabel():'Unavailable'):'Checking…';}
  function capabilityStatusDetail(){return capabilitiesChecked?(capabilities?'Reported configuration, not a live source-health check.':'The backend capability report is unavailable.'):'Checking the backend capability report.';}
</script>

<svelte:head><meta name="robots" content="noindex, nofollow"></svelte:head>

<svelte:window onkeydown={handleKeydown}/>

{#if session==='checking'}
  <ConsoleLoading
    stage="session"
    title="Opening WHOISleuth"
    detail="Confirming the protected session before loading saved investigation data."
  />
{:else if session==='ended'}
  <div class="center"><section class="login card"><h1>Signed out</h1><p>Your protected session has ended.</p><a href="/login">Return to sign in</a></section></div>
{:else if session==='unavailable'}
  <div class="center"><section class="login card"><h1>Session service unavailable</h1><p class="muted">The protected console could not confirm your session.</p><button class="primary" onclick={checkSession}>Retry</button><p class="login-links"><a href="/">Return home</a></p></section></div>
{:else if localData.state==='initializing'||localData.state==='idle'}
  <ConsoleLoading
    stage="workspace"
    title="Preparing your workspace"
    detail="Opening saved collections and checking the available capabilities."
  />
{:else if localData.state==='error'}
  <div class="workspace-error">
    <section class="workspace-access card">
      {#if localData.code === 'LOCAL_DATA_WORKSPACE_LOCKED'}
        <DeferredSurface load={() => import('#lib/components/BrowserWorkspaceUnlock.svelte')} props={{onunlock:retryLocalData}} loadingLabel="Loading workspace unlock." unavailableLabel="Workspace unlock could not be loaded. Reload the page to retry." />
      {:else}
        <h1 tabindex="-1" bind:this={storageErrorHeading}>{localApplication ? 'Filesystem workspace unavailable' : 'Browser-local data unavailable'}</h1>
        <p class="muted">{localData.detail}</p>
        {#if localData.code === 'DEFERRED_MODULE_UNAVAILABLE'}
          <button class="primary" onclick={reloadDeferredModulePage}>Reload page</button>
        {:else}
          <button class="primary" onclick={retryLocalData}>Retry</button>
        {/if}
        {#if localData.code === 'LOCAL_DATA_MISSING'}
          <details class="storage-upgrade">
            <summary>Workspace created before saved Case views?</summary>
            <p>This adds only empty saved-view storage. All other collections must be readable, and no retained records or files may exist without their metadata. Previously saved views require backup recovery instead.</p>
            <button class="btn" type="button" onclick={createSavedViewStorage}>Create saved-view storage</button>
          </details>
          <details class="storage-upgrade">
            <summary>Workspace created before evidence-first Cases?</summary>
            <p>Create only the missing evidence Case and saved-view collections. If either previously held data here, recover from a known-good copy instead.</p>
            <button class="btn" type="button" onclick={createEvidenceCaseStorage}>Create evidence Case storage</button>
          </details>
        {/if}
      {/if}
      <p class="login-links"><a href="/privacy">Review storage and privacy details</a></p>
    </section>
  </div>
  <section class="workspace-recovery card"><DeferredSurface load={() => import('#lib/components/BrowserWorkspaceManager.svelte')} props={{}} loadingLabel="Reading workspace recovery options." unavailableLabel="Workspace recovery could not be loaded. Reload the page to retry." /></section>
{:else}
  <!-- Preload on deliberate navigation, not when resizing or passing over console links. -->
  <div class={['shell', { reading, open: navOpen, 'rail-only': railOnly }]} data-sveltekit-preload-data="tap" style:--triage-notice-height={triageUndo ? `${noticeDockHeight}px` : '0px'}>
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <header class="site-header" bind:this={consoleHeader} inert={commandOpen} aria-hidden={commandOpen?'true':undefined}>
      <a href="/dashboard"><span class="console-brand-copy"><strong><BrandWordmark /><span class="sr-only"> Dashboard</span></strong><small>Domain intelligence console</small></span></a>
      <div class="console-header-actions">
        <div class="command-control">
          <button class="command-trigger" type="button" aria-label="Search console navigation" aria-keyshortcuts="Control+k Meta+k" bind:this={commandTrigger} onpointerenter={() => preloadBestEffort(() => import('#lib/console-command-navigation.ts'))} onfocus={() => preloadBestEffort(() => import('#lib/console-command-navigation.ts'))} onclick={()=>void openCommandPalette()}><span class="command-icon" aria-hidden="true"><IntelligenceIcon name="search" size={18} /></span><span class="command-label">Search</span></button>
          <kbd class="shortcut-wide" aria-hidden="true">Ctrl+K or <CommandKey />+K</kbd>
        </div>
        <span class="sign-out-control">
          <button class="console-sign-out" type="button" disabled={signingOut} onclick={logout}>{signingOut?(logoutUnknown?'Checking…':'Signing out…'):(logoutUnknown?'Check session':'Sign out')}</button>
          {#if logoutError}<span class="sign-out-error" role="alert">{logoutError}</span>{/if}
        </span>
        {#if reading}
          <button bind:this={exitReading} type="button" class="btn exit-reading" aria-label="Exit reading mode"
            onclick={event => toggleReading(event.currentTarget)}><IntelligenceIcon name="close" size={18} /><span>Exit reading mode</span></button>
        {:else}
          <button class="navigation-toggle" type="button" aria-label={navOpen ? 'Close navigation' : 'Toggle navigation'} aria-expanded={navOpen} aria-controls="console-navigation" bind:this={navigationToggle} onclick={toggleNavigation}><IntelligenceIcon name={navOpen ? 'close' : 'menu'} size={18} /></button>
        {/if}
      </div>
    </header>
    <aside id="console-navigation" bind:this={navigationPanel} inert={commandOpen} aria-hidden={commandOpen?'true':undefined}>
      <div class="terminal-strip" aria-hidden="true"><span class="prompt-sigil">❯</span><span>guest@whoisleuth / console</span></div>
      <nav aria-label="Console">
        {#each consoleNavigationGroups as navigationGroup, index}
          <div class="console-nav-group" role="group" aria-labelledby={`console-group-${navigationGroup.label.toLowerCase().replaceAll(' ', '-').replace('&', 'and')}`}>
            <div class="nav-heading">
              <p class="eyebrow" id={`console-group-${navigationGroup.label.toLowerCase().replaceAll(' ', '-').replace('&', 'and')}`}>{navigationGroup.label}</p>
              {#if index === 0}
                <button class="rail-toggle" type="button" aria-controls="console-navigation" aria-expanded={!railOnly}
                  aria-label={railOnly ? 'Expand navigation' : 'Collapse navigation'} title={railOnly ? 'Expand navigation' : 'Collapse navigation'}
                  onclick={() => { railOnly = !railOnly; favouritesOpen = false; }}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
                    <rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16"/><path d={railOnly ? 'm14 9 3 3-3 3' : 'm17 9-3 3 3 3'}/>
                  </svg>
                </button>
              {/if}
            </div>
            {#each navigationGroup.items as item}<a class={{ active: isNavigationItemActive(item,page.url) }} aria-current={isNavigationItemActive(item,page.url)?'page':undefined} href={item.href} title={railOnly ? `${item.label}: ${item.detail}` : item.detail} onclick={()=>navOpen=false}><IntelligenceIcon name={item.icon} size={18} /><strong>{item.label}</strong></a>{/each}
          </div>
        {/each}
      </nav>
      <details class="sidebar-favourites" bind:open={favouritesOpen}>
        <summary onclick={() => railOnly = false} title="Favourites in this tab">{#if railOnly}<IntelligenceIcon name="star" size={18} />{/if}<span class={{ 'sr-only': railOnly }}>Favourites in this tab</span></summary>
        {#if favouritesOpen}<DeferredSurface load={() => import('#lib/components/ConsoleFavourites.svelte')} props={{ onnavigate: () => navOpen = false }} loadingLabel="Opening tab favourites…" unavailableLabel="Favourites could not be displayed. Saved evidence has not changed." />{/if}
      </details>
      <nav class="reference-nav" aria-label="Reference"><p class="eyebrow">Reference</p>{#each referenceNavigation as item}<a class={{ active: page.url.pathname===item.href }} aria-current={page.url.pathname===item.href?'page':undefined} href={item.href} title={railOnly ? `${item.label}: ${item.detail}` : item.detail} target={item.opensInNewTab?'_blank':undefined} rel={item.opensInNewTab?'noopener noreferrer':undefined} aria-label={item.opensInNewTab?`${item.label}. Opens in a new tab.`:undefined} onclick={()=>navOpen=false}><IntelligenceIcon name={item.icon} size={18} /><strong>{item.label}</strong></a>{/each}</nav>
      <div class="session"><ThemeSelector /></div>
    </aside>
    {#if navOpen}<button class="scrim" tabindex="-1" aria-hidden="true" onclick={()=>void closeNavigation()}></button>{/if}
    <div class={{ 'triage-notice': triageUndo }} bind:this={noticeDock} bind:borderBoxSize={null, boxes => { noticeDockHeight = borderSize(boxes).height; }} inert={navOpen||commandOpen}><AnalystUndo inlineMobile={triageUndo} /></div>
    <main id="main-content" data-presentation={presentation} data-workspace={workspaceLayout} {@attach node => keepFocusBelow(node, () => triageUndo && noticeDockHeight ? noticeDock : consoleHeader).destroy} tabindex="-1" inert={navOpen||commandOpen} aria-hidden={navOpen||commandOpen?'true':undefined}>
      <!-- One mount point for Tab references keeps its selections across presentation changes; CSS places it in the context row. -->
      <div class={['console-top', { 'with-selection': showCaseContext }]}>
      <section class="console-context" aria-label="Current investigation context">
        <BrowserWorkspaceIndicator compact>
        {#snippet layout(identity, markerControls)}
        <div class="context-bar">
          <p class="sr-only" role="note" aria-label="Current task">{currentTask}</p>
          <div class="workspace-identity">
          {@render identity()}
          <p class="context-backend" role="note" aria-label="Backend" title={capabilityStatusDetail()}><span>Backend<span aria-hidden="true" class="separator">·</span></span> <strong>{capabilityStatus()}</strong></p>
          </div>
          <a class="context-homepage" href={publicHomepage.href} target="_blank" rel="noopener noreferrer" aria-label="View public homepage. Opens in a new tab.">Public homepage</a>
        </div>
        <div class="context-details">
          <details class="context-storage context-settings">
            <summary class="utility-action">Storage and display{#if localApplication} <span class="context-storage-mode">Filesystem · plaintext</span>{/if}</summary>
            <div class="context-settings-body">
              <div class="context-settings-group">
                <p class="context-settings-label">{localApplication ? 'Filesystem storage · plaintext' : 'Browser-local storage'}</p>
                <p>{localApplication ? 'Saved records and original files remain in the selected filesystem workspace. Encrypted backups are separate.' : 'Saved records remain in this browser’s selected workspace. Opening another workspace replaces this page; other tabs keep their own selection.'}</p>
                {@render markerControls()}
              </div>
              <div class="context-settings-group presentation-options">
                <button type="button" class="btn reading-choice" onclick={event => toggleReading(event.currentTarget)}>Reading mode</button>
                <label class="presentation-choice">Presentation in this tab
                  <select bind:value={presentation} onchange={event => { if (event.currentTarget.value === 'bench') tabReferencesOpen = true; }}>
                    <option value="desk">Analyst Desk</option>
                    <option value="bench">Evidence Bench</option>
                    <option value="journal">Field Journal</option>
                  </select>
                </label>
              </div>
            </div>
          </details>
        </div>
        {/snippet}
        </BrowserWorkspaceIndicator>
        {#if showCaseContext && selectedCaseId}<DeferredSurface load={() => import('#lib/components/SelectedCaseContext.svelte')} props={{caseId:selectedCaseId,compact:true}} loadingLabel="Reading selected case…" unavailableLabel="Selected case context could not be loaded." />{/if}
      </section>
      <div class={['presentation-workspace', { 'references-open': tabReferencesOpen && referenceContent === 'checkpoints' }]}>
        <aside class="tab-references" aria-label="Tab reference bench">
          <details class="context-storage tab-reference-disclosure" bind:open={tabReferencesOpen}>
            <summary class="utility-action">Tab references</summary>
            {#if tabReferencesOpen}
              {#if referenceContent !== 'empty'}
                <DeferredSurface load={() => import('#lib/components/ConsoleReferenceView.svelte')} props={{}} loadingLabel="Opening tab reference view…" unavailableLabel="Tab references could not be displayed. Saved evidence has not changed." />
              {:else}<p class="tab-reference-empty">No tab references yet. Use <strong>Pin checkpoint</strong> in a Case timeline.</p>{/if}
            {/if}
          </details>
        </aside>
        <div class="investigation-content">
          {#if investigationGuideRequested}<DeferredSurface load={() => import('#lib/components/InvestigationGuide.svelte')} props={{revealOnMount:revealInvestigationGuideOnMount}} loadingLabel="Loading the investigation guide." unavailableLabel="The investigation guide could not be loaded." placeholder="workspace" />{/if}
          {@render children()}
        </div>
      </div>
      </div>
      <SiteFooter console />
    </main>
    {#if commandOpen}
      <CommandPalette {startInSavedWork} {reading} onreading={() => { if (commandTrigger) void toggleReading(commandTrigger); }} onclose={closeCommandPalette} bind:keyboardHints={commandKeyboardHints} />
    {/if}
  </div>
{/if}

<style>
  @media(max-width:700px){
    .triage-notice{position:sticky;top:var(--console-toolbar-height);z-index:17;margin-inline:12px}
    .triage-notice[inert]{visibility:hidden}
  }
  .nav-heading{display:flex;align-items:center;justify-content:space-between}
  .nav-heading .eyebrow{margin:10px 0}
  .rail-toggle{display:none}
  @media(min-width:901px){
    .rail-toggle{display:inline-grid;place-items:center;width:38px;height:38px;min-height:0;padding:0;border-color:transparent;background:transparent;color:var(--muted)}
    .rail-toggle:hover,.rail-toggle:focus-visible{color:var(--interface-accent);background:var(--selection-surface)}
    .shell.rail-only{--rail-width:80px}
    .rail-only #console-navigation{scrollbar-gutter:auto;padding-inline:6px}
    .rail-only .rail-toggle{margin-inline:auto;flex:none;width:44px;height:40px;margin-block:6px}
    .rail-only #console-navigation nav,.rail-only .sidebar-favourites{margin:0}
    .rail-only .console-nav-group+.console-nav-group,.rail-only .sidebar-favourites,.rail-only #console-navigation .reference-nav{margin-top:5px;padding-top:5px;border-top:1px solid var(--border)}
    .rail-only #console-navigation nav a,.rail-only .sidebar-favourites>summary{display:flex;justify-content:center;align-items:center;gap:0;min-height:44px;padding:0;border-radius:var(--radius-sm)}
    .rail-only .sidebar-favourites>summary::-webkit-details-marker{display:none}
    .rail-only .terminal-strip,.rail-only .session :global(.theme-trigger-label),.rail-only .session :global(.menu-chevron){display:none}
    .rail-only #console-navigation .eyebrow,.rail-only #console-navigation nav strong{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    .rail-only .session{justify-content:center;padding:10px 0}
    .rail-only .session :global(.theme-selector){--theme-trigger-width:44px}
    .rail-only .session :global(.theme-trigger){justify-content:center;height:44px;padding:0}
    .rail-only .session :global(.appearance-panel){position:fixed;inset:auto auto 12px var(--rail-width);max-height:calc(100dvh - var(--console-toolbar-height) - 24px);overflow-y:auto}
  }
  .presentation-choice{display:grid;gap:4px;width:min(100%,24rem);margin-block:4px 12px;font-size:var(--text-xs);color:var(--muted)}
  .presentation-choice select{min-height:44px;width:100%;min-width:0}
  .presentation-workspace{display:grid;gap:16px;min-width:0}
  .investigation-content,.tab-references{min-width:0}
  .tab-references{font:400 var(--text-xs)/1.5 var(--font-sans)}
  .tab-references:has(details[open]){padding:4px 10px 8px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  /* Desk and Field Journal: the disclosure sits at the end of the context row and opens beneath it. */
  .console-top{display:grid;grid-template-columns:minmax(0,1fr) auto;min-width:0}
  .console-top>.console-context{grid-column:1;grid-row:1}
  main:not([data-presentation='bench']) .presentation-workspace{display:contents}
  main:not([data-presentation='bench']) .tab-references{grid-column:2;grid-row:1;align-self:stretch;display:flex;align-items:center;margin-bottom:16px;padding-inline-start:16px;border-bottom:1px solid var(--border)}
  main:not([data-presentation='bench']) .tab-references:has(details[open]){grid-column:1/-1;grid-row:2;display:block;justify-self:end;inline-size:fit-content;max-inline-size:100%;margin-bottom:8px;padding-inline-start:10px}
  /* An open storage and display panel grows the row; keep Tab references level with its summary. */
  main:not([data-presentation='bench']) .console-top:has(.context-settings[open]) .tab-references{align-items:flex-start}
  main:not([data-presentation='bench']) .investigation-content{grid-column:1/-1}
  main[data-presentation='bench'] .presentation-workspace{grid-column:1/-1}
  @media(min-width:1600px){
    main[data-presentation='bench']{width:100%}
    [data-presentation='bench'] .presentation-workspace.references-open{grid-template-columns:minmax(0,1fr) minmax(20rem,28rem);align-items:start}
    [data-presentation='bench'] .presentation-workspace.references-open>.investigation-content{grid-column:1;grid-row:1}
    [data-presentation='bench'] .presentation-workspace.references-open>.tab-references{grid-column:2;grid-row:1}
  }
  @media print{.presentation-options,.tab-references,.tab-reference-disclosure{display:none!important}.presentation-workspace{display:block!important}}
  /* Keep workspace actions together. The page title and active navigation already name the task. */
  .console-context{display:flex;flex-wrap:wrap;align-items:center;gap:0 20px;min-width:0;margin-bottom:16px;padding-bottom:2px;border-bottom:1px solid var(--border);font:400 var(--text-xs)/1.5 var(--font-sans)}
  .context-bar{display:flex;flex:1 1 auto;align-items:center;gap:0 18px;flex-wrap:wrap;min-width:0}
  .workspace-identity{display:flex;align-items:center;gap:0 12px;min-width:0;max-width:100%;flex-wrap:wrap}
  .context-bar :global(.workspace-scope.compact){flex:0 1 auto}
  @media(min-width:721px){
    .context-homepage{margin-left:auto}
    .console-top .console-context,main:not([data-presentation='bench']) .console-top .tab-references:not(:has(details[open])){margin-bottom:10px}
    .shell>main{padding-top:10px}
  }
  @media(min-width:1200px){
    .context-bar{gap:0 14px}
    .context-bar .context-backend{border-inline-start:1px solid var(--border);padding-inline-start:12px}
    .console-context{column-gap:18px}
    .shell>main{padding-inline:clamp(22px,2.4vw,44px)}
    main[data-workspace='hub'] .investigation-content{width:min(100%,72.75rem);margin-inline:auto}
  }
  .context-backend{display:flex;align-items:baseline;gap:5px;margin:0;font:inherit}
  .context-backend .separator{margin-inline-start:5px}
  .context-backend>strong{color:var(--text);font-weight:600}
  .context-backend{max-width:100%;color:var(--muted);white-space:nowrap;text-overflow:clip}
  .context-storage{margin-top:0;font:inherit;color:var(--muted)}
  .context-details{display:flex;flex-wrap:wrap;gap:0 16px;align-items:center;min-width:0}
  .console-context:has(details[open])>.context-details{flex:1 1 100%}
  .console-context>:global(:not(.context-bar):not(.context-details)){flex:1 1 100%}
  .context-details>details{min-width:0;max-width:100%;flex:0 1 auto}
  .context-details>details[open]{flex:1 1 100%}
  .context-homepage{display:inline-flex;align-items:center;align-self:center;min-height:36px;color:var(--accent);text-decoration:underline;text-underline-offset:.2em}
  .context-storage>summary{min-height:44px;display:block;align-content:center;cursor:pointer;width:fit-content;max-width:100%;padding-block:8px}
  @media(pointer:fine){.console-context .context-storage>summary,.tab-reference-disclosure>summary{min-height:32px;padding-block:4px}}
  /* Keep the workspace and Tab references aligned. */
  @media(pointer:fine) and (min-width:721px){.context-bar{min-height:32px}}
  .tab-reference-empty{margin:0}
  .context-storage-mode{margin-left:4px;color:var(--text);font-weight:600}
  .context-settings-body{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:12px 24px;padding:4px 0 12px}
  .context-settings-group{min-width:0}
  .context-settings-group p{max-width:70ch;line-height:1.6;margin:0 0 8px}
  .context-settings-group strong,.context-settings-label{color:var(--text);font-weight:600}
  .context-settings-label{margin-bottom:4px!important}
  .reading-choice { margin-bottom:10px }
  .exit-reading { display:inline-flex; gap:6px; align-items:center; justify-content:center; padding:0 10px; min-height:var(--console-control-height) }
  @media(max-width:900px) {
    .exit-reading { width:var(--console-icon-control-width); padding:0 }
    .exit-reading span { display:none }
  }
  @media screen {
    .shell.reading { --rail-width:0px }
    .shell.reading #console-navigation, .reading .console-context, .reading .tab-references { display:none }
    .reading .console-top .presentation-workspace { display:block }
    .shell.reading > main { width:min(100%,108rem) }
  }
  .context-settings .presentation-choice{margin-block:0}
  .workspace-recovery{width:min(760px,calc(100% - 32px));margin:20px auto;padding:20px}
  .workspace-error{display:flex;justify-content:center;margin:40px 16px 20px}.workspace-access{width:min(480px,100%);padding:clamp(20px,4vw,34px);min-width:0;overflow-wrap:anywhere}
  .storage-upgrade{margin-top:16px}.storage-upgrade>summary{min-height:44px;cursor:pointer}.storage-upgrade button{min-height:44px;max-width:100%;padding:8px 13px;white-space:normal}
  .login-links{display:flex;justify-content:center;gap:8px;margin:18px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .login-links a{color:var(--accent)}
  .reference-nav{margin-top:18px;padding-top:14px;border-top:1px solid var(--border)}
  .sidebar-favourites{flex:none;margin:18px 16px 0;padding-top:10px;border-top:1px solid var(--border);min-width:0}
  .sidebar-favourites>summary{min-height:44px;display:list-item;list-style-position:inside;align-content:center;cursor:pointer;overflow-wrap:anywhere;color:var(--text);font:600 var(--text-sm)/1.5 var(--font-sans)}
  .sign-out-control{position:relative;display:inline-flex}
  .sign-out-error{position:absolute;z-index:20;top:calc(100% + 8px);right:0;width:min(300px,calc(100vw - 32px));padding:9px 11px;border:1px solid var(--danger);border-radius:var(--radius-sm);background:var(--panel);box-shadow:0 8px 24px rgb(var(--shadow-rgb) / .28);color:var(--danger);font-size:var(--text-2xs);line-height:1.4}
  @media(max-width:900px){.sign-out-control{position:static}.sign-out-error{right:12px}}
  .console-nav-group+.console-nav-group{margin-top:9px;padding-top:0}
  @media screen and (min-width:901px) {
    #console-navigation{scroll-padding-bottom:76px}
    #console-navigation .session :global(.appearance-panel){max-height:calc(100dvh - var(--console-toolbar-height) - 60px);overflow-y:auto}
    #console-navigation .session{position:sticky;bottom:0;margin:auto 0 0;padding:12px 16px;background:var(--rail-surface);z-index:1}
    @media(max-height:900px){
      .shell:not(.rail-only) #console-navigation nav{margin-top:8px}
      .nav-heading .eyebrow{margin-block:4px}
      .console-nav-group+.console-nav-group{margin-top:5px}
      .sidebar-favourites{margin-top:8px;padding-top:4px}
      .reference-nav{padding-top:6px}
      .reference-nav .eyebrow{margin-block:6px}
    }
  }
  /* The button spans both tracks; the decorative shortcut reserves its own width without changing the accessible name. */
  .command-control{display:grid;grid-template-columns:auto auto;align-items:center}
  /* The shortcut hint is drawn over the Search button's right edge so the two read as one control.
     It stays outside the button, so the button's visible label (Search) remains part of its accessible
     name; clicks pass through the hint to the button. */
  .command-trigger{grid-area:1/1/2/3;display:grid;grid-template-columns:subgrid;min-height:var(--console-control-height);align-items:center;padding:0 0 0 12px;border:1px solid var(--quiet-control-border);border-radius:var(--radius-sm);background:var(--panel);color:var(--text);font:600 var(--text-xs) var(--font-sans);white-space:nowrap}
  .command-trigger:hover,.command-trigger:focus-visible{border-color:var(--accent);color:var(--accent);background:rgb(var(--accent-rgb) / .07)}
  .shortcut-wide{gap:.2em;grid-area:1/2;margin-inline:.65em 8px;color:var(--muted);pointer-events:none}
  .command-trigger:hover+.shortcut-wide,.command-trigger:focus-visible+.shortcut-wide{border-color:rgb(var(--accent-rgb) / .45);color:var(--accent)}
  .command-icon{display:none}
  @media(max-width:900px){.command-trigger{display:flex;width:var(--console-icon-control-width);padding:0;justify-content:center}.shortcut-wide,.command-label{display:none}.command-icon{display:grid;place-items:center}}
  @media(max-width:720px){
    .shell>main{padding-top:2px}
    .console-context{gap:0 14px;margin-bottom:10px}
    .console-top>.console-context{grid-column:1/-1}
    /* Only share the final row while it contains a single closed storage control. */
    main:not([data-presentation='bench']) .tab-references{grid-column:1/-1;grid-row:1;align-self:end;justify-self:end;margin:0 0 12px;padding-inline-start:0;border-bottom:0}
    main:not([data-presentation='bench']) .console-top:is(.with-selection,:has(.context-settings[open]),:has(.context-storage-mode)) .tab-references,
    main:not([data-presentation='bench']) .tab-references:has(details[open]){grid-row:2;justify-self:stretch;inline-size:auto;margin:-10px 0 10px}
    .presentation-workspace{gap:8px}
    .context-bar{gap:0 10px;justify-content:space-between}
    .workspace-identity{display:contents}
    .context-backend{font-size:var(--text-2xs)}
    .context-bar :global(.workspace-scope.compact){font-weight:500}
    .context-homepage,.console-context .context-storage>summary,.tab-reference-disclosure>summary{min-height:44px}
    .context-details{gap:0 14px}
    /* Keep the storage summary on its own line, clear of the Tab references control that shares it. */
    .context-details{flex:1 1 100%}
    main:not([data-presentation='bench']) .console-top:not(.with-selection,:has(.context-settings[open]),:has(.context-storage-mode),:has(.tab-reference-disclosure[open])) .context-details{padding-inline-end:8.25rem}
  }
  /* A single utility row when all tools fit. Expanded panels, filesystem notices
     and selected Cases keep their full-width rows; no action moves to a menu. */
  @media(min-width:26rem) and (max-width:720px) {
    main:not([data-presentation='bench']) .console-top:not(.with-selection,:has(.context-settings[open],.context-storage-mode,.tab-reference-disclosure[open])) {
      .console-context{grid-column:1;gap:12px;margin-bottom:8px;padding-bottom:0;font-size:var(--text-2xs)}
      .context-bar{flex:1;gap:10px;flex-wrap:nowrap}
      .workspace-identity{display:flex;align-items:center;gap:12px;min-width:0}
      .context-backend{flex-direction:column;align-items:flex-start;gap:0;line-height:1.4}
      .context-backend .separator{display:none}
      .context-homepage{flex:0 0 min-content;line-height:1.4}
      .context-details{flex:0 0 4.9rem;padding-inline-end:0}
      .context-storage>summary,.tab-reference-disclosure>summary{width:100%;padding-block:3px;font:600 var(--text-2xs)/1.4 var(--font-sans);text-wrap:balance}
      .tab-references{grid-column:2;max-width:5.25rem;align-self:stretch;display:flex;align-items:center;justify-self:stretch;margin-bottom:8px;padding-inline-start:12px;border-bottom:1px solid var(--border)}
    }
  }
  @media(max-width:460px){
    .context-backend{flex-direction:column;align-items:flex-start;gap:0;line-height:1.4}
    .context-backend .separator{display:none}
    .context-backend strong{font-size:var(--text-xs)}
  }
</style>
