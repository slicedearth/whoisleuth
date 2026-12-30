<script lang="ts">
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount, setContext, tick } from 'svelte';
  import {
    consoleNavigationGroups, dashboard, lookupNavigation, bulkNavigation, casesNavigation,
    isNavigationItemActive,
    monitorNavigation,
    isProtectedDestination,
    referenceNavigation,
  } from '#lib/workspaces.ts';
  import { preloadBestEffort, preloadOnIdle } from '#lib/idle-preload.ts';
  import { CAPABILITY_CONTEXT, fetchCapabilities, type CapabilityReport } from '#lib/capabilities.ts';
  import { endSession, readSessionStatus } from '#lib/public-session.ts';
  import BrandWordmark from '#lib/components/BrandWordmark.svelte';
  import CommandPalette from '#lib/components/CommandPalette.svelte';
  import ConsoleLoading from '#lib/components/ConsoleLoading.svelte';
  import BrowserWorkspaceIndicator from '#lib/components/BrowserWorkspaceIndicator.svelte';
  import PlatformShortcut from '#lib/components/PlatformShortcut.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import SiteFooter from '#lib/components/SiteFooter.svelte';
  import ThemeSelector from '#lib/components/ThemeSelector.svelte';
  import { CONSOLE_PRESENTATION_CONTEXT, type ConsolePresentation, type ConsolePresentationContext } from '#lib/appearance.ts';
  import AnalystUndo from '#lib/components/AnalystUndo.svelte';
  import { keepFocusBelow } from '#lib/visible-focus.ts';
  import { borderSize } from '#lib/resize-entry.ts';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import { reloadDeferredModulePage } from '#lib/deferred-module.ts';
  import { approveBrowserLocalDataUpgrade, initializeBrowserLocalData, type BrowserLocalDataServiceState } from '#lib/browser-local-data-service.ts';
  import type { BrowserLocalDataUpgradeReview } from '#lib/browser-local-data.ts';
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
  import { caseWorkspaceHref } from '#lib/analysis/case-response-stage.ts';
  import InvestigationDock from '#lib/components/InvestigationDock.svelte';
  import { resetStudy, study, syncStudy, desk, panel, trace } from '#lib/investigation.svelte.ts';
  import InvestigationTray from '#lib/components/InvestigationTray.svelte';
  let favourites = $state<string[]>([]);
  const replacements = $derived(consoleNavigationGroups.flatMap(group=>group.items)
    .filter(item=>favourites.includes(item.href) && ![dashboard.href, lookupNavigation.href, bulkNavigation.href,casesNavigation.href].includes(item.href)));
  let menuInHeader = $state(false);
  const quickDestinations = $derived(menuInHeader ? [] : [replacements.find(item=>item.href===study.favourite) ?? dashboard, lookupNavigation, bulkNavigation, casesNavigation]);
  const resume = $derived(study.places.find(p=>p.href!==page.url.pathname));
  function quickLink(event: MouseEvent) {
    navOpen = false;
    if (!event.currentTarget || !(event.currentTarget as HTMLElement).hasAttribute('aria-current') || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (comparing) desk.open = false;
    window.scrollTo({top:0,behavior:'instant'});
  }
  let navOpen = $state(false);
  const comparing = $derived(desk.open && desk.page === 'Compare');
  let mobileBar = $state<HTMLElement>();
  let mobileBarHeight = $state(0);

  let commandOpen = $state(false);
  let startInSavedWork = $state(false);
  let commandKeyboardHints = $state(false);
  let signingOut = $state(false);
  let logoutError = $state('');
  let logoutUnknown = $state(false);
  const sessionAction = $derived(signingOut
    ? (logoutUnknown ? 'Checking…' : 'Signing out…')
    : (logoutUnknown ? 'Check session' : 'Sign out'));
  let capabilities = $state<CapabilityReport|null>(null);
  let capabilitiesChecked = $state(false);
  let localData = $state<BrowserLocalDataServiceState>({ state: 'idle' });
  let storageErrorHeading = $state<HTMLHeadingElement>();
  let consoleHeader = $state<HTMLElement>();
  let navigationPanel = $state<HTMLElement>();
  let navigationToggle = $state<HTMLButtonElement>();
  let commandTrigger = $state<HTMLButtonElement>();
  let commandReturnFocus: HTMLElement | undefined;
  let investigationGuideRequested = $state(false);
  let revealInvestigationGuideOnMount = $state(false);
  let selectedCaseId = $state<string | null>(null);
  let referenceContent = $state<'empty' | 'trail' | 'checkpoints'>('empty');
  let tabReferencesOpen = $state(false);
  $effect(() => { if (desk.open) tabReferencesOpen = false; });
  let workspacePanel = $state<HTMLDialogElement>()!;
  let workspaceButton = $state<HTMLButtonElement>()!;
  let referenceTitle = $state<HTMLHeadingElement>()!;
  const presentations = [
    {id:'desk',name:'Analyst Desk'}, {id:'bench',name:'Evidence Bench'}, {id:'journal',name:'Field Journal'}
  ] as const;
  async function openWorkspace() {
    if(navOpen) await closeNavigation(false);
    workspaceButton.focus({preventScroll:true});
    workspacePanel.showModal();
    workspacePanel.scrollTop=0;
  }
  async function toggleReferences() {
    if (workspacePanel.open) workspacePanel.close();
    desk.open = false;
    tabReferencesOpen=!tabReferencesOpen;
    await tick();
    if (tabReferencesOpen) {
      referenceTitle.focus({preventScroll:true});
      referenceTitle.scrollIntoView({block:'start'});
    } else workspaceButton.focus({preventScroll:true});
  }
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
    if (entering) {
      readingOrigin = origin;
      desk.open = false;
      tabReferencesOpen = false;
    }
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
  const currentTask = $derived(consoleNavigationGroups.flatMap(group => group.items)
    .find(item => isNavigationItemActive(item, page.url))?.label
    ?? referenceNavigation.find(item => item.href === page.url.pathname)?.label ?? 'Console');
  setContext(CAPABILITY_CONTEXT, () => capabilities);
  // Only keep the last few named destinations while this console is open.
  // Never retain query strings, record IDs or free text for navigation.
  let recentPages = $state<string[]>([]);
  afterNavigate(({ from, to }) => {
    study.notice = '';
    const destination=consoleNavigationGroups.flatMap(g=>g.items).find(i=>i.href===to?.url.pathname);
    if(destination && from?.url.pathname!==to?.url.pathname)trace(destination.label,destination.href);
    if (from && comparing) desk.open = false;
    if (from) desk.compareOrigin = null;
    if (!from || from.url.pathname === to?.url.pathname) return;
    const leaving = consoleNavigationGroups.flatMap(group => group.items)
      .find(item => item.href === from.url.pathname);
    if (leaving) recentPages = [leaving.href, ...recentPages.filter(href => href !== leaving.href)].slice(0, 4);
  });
  beforeNavigate(({ to, willUnload, cancel }) => {
    if (workspacePanel?.open) workspacePanel.close();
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
      syncStudy();
      const view = readConsoleReferenceView();
      favourites = view.favourites.flatMap(entry=>entry.kind==='destination'?[entry.href]:[]);
      if (!view.visits.length && !view.checkpoints.length && !view.favourites.length) recentPages = [];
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
    const mobileNavigation = window.matchMedia('(max-width:900px), (max-width:1000px) and (max-height:455px)');
    const shortNavigation = window.matchMedia('(orientation:landscape), (max-height:455px)');
    const syncNavigation = async () => {
      const active = document.activeElement;
      const movingToggle = active === navigationToggle || mobileBar?.contains(active) || active?.matches('.rail-toggle');
      const inMenu = navigationPanel?.contains(active);
      menuInHeader = mobileNavigation.matches && shortNavigation.matches;
      if (mobileNavigation.matches) railOnly = false;
      else navOpen = false;
      await tick();
      if (movingToggle || (inMenu && !active?.getClientRects().length)) {
        const trigger = mobileNavigation.matches ? navigationToggle : consoleHeader?.querySelector<HTMLButtonElement>('.rail-toggle');
        trigger?.focus({ preventScroll: true });
      }
    };
    void syncNavigation();
    mobileNavigation.addEventListener('change', syncNavigation);
    shortNavigation.addEventListener('change', syncNavigation);
    return () => {
      resetStudy();
      lockBrowserWorkspace();
      cancelNavigationPreload();
      unsubscribeCase();
      unsubscribeReferences();
      window.removeEventListener('pagehide', clearConsoleReferenceView);
      mobileNavigation.removeEventListener('change', syncNavigation);
      shortNavigation.removeEventListener('change', syncNavigation);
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

  async function convertWorkspace(review: BrowserLocalDataUpgradeReview){
    localData={state:'initializing'};
    localData=await approveBrowserLocalDataUpgrade(review);
    await tick();
    // A changed review focuses its own heading.
    (localData.state === 'ready' ? document.querySelector<HTMLElement>('#main-content') : storageErrorHeading)?.focus();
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
    return [consoleHeader,mobileBar,navigationPanel].flatMap(visibleFocusables);
  }

  function revealAppearance() {
    if (!navOpen || !navigationPanel) return;
    // Keep the underlying result still when the menu is shorter than its contents.
    const panel = navigationPanel.querySelector('.appearance-panel');
    if (!panel) return;
    const offset = panel.getBoundingClientRect().top - navigationPanel.getBoundingClientRect().top;
    navigationPanel.scrollTop += Math.max(0, offset - 4);
  }

  async function openNavigation(){
    navOpen=true;
    await tick();
    if (navigationPanel) navigationPanel.scrollTop = 0;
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

  async function closeDock(){
    const origin = desk.compareOrigin;
    desk.compareOrigin = null;
    desk.open = false;
    await tick();
    if (origin?.getClientRects().length && !origin.matches(':disabled')) {
      origin.focus();
      return;
    }
    const target=document.querySelector<HTMLElement>('.desk-trigger');
    (target?.getClientRects().length?target:workspaceButton)?.focus({preventScroll:true});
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
    if(!navOpen&&!document.querySelector('dialog:modal')&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.isComposing && !event.repeat){
      if(event.key==='Escape' && desk.open && (comparing || document.activeElement?.closest('.desk-panel'))){
        event.preventDefault();closeDock();return;
      }
      if(!comparing && desk.shortcut && event.key===desk.shortcut && !event.shiftKey && !(event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')){
        event.preventDefault();
        const input=document.querySelector<HTMLTextAreaElement>('#query');
        if (page.url.pathname !== '/lookup') void goto('/lookup').then(() => tick()).then(() => desk.focusLookup?.());
        else if (input?.getClientRects().length) input.focus();
        else void desk.focusLookup?.();
        return;
      }
    }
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

{#snippet menuButton()}
  <button type="button" class="menu-toggle" aria-label={navOpen ? 'Close navigation' : menuInHeader ? 'Open navigation' : 'More destinations'}
    aria-expanded={navOpen} aria-controls="console-navigation" bind:this={navigationToggle} onclick={toggleNavigation}>
    <IntelligenceIcon name={navOpen ? 'close' : 'menu'} size={menuInHeader ? 21 : 19}/>
    {#if !menuInHeader}{navOpen ? 'Close' : 'More'}{/if}
  </button>
{/snippet}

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
{:else if localData.state==='upgrade'}
  <section class="workspace-recovery card"><DeferredSurface load={() => import('#lib/components/WorkspaceUpgradePreview.svelte')}
    props={{review:localData.review,changed:localData.changed,localApplication,onconvert:convertWorkspace,onrefresh:retryLocalData,
      onreview:(review: BrowserLocalDataUpgradeReview)=>{localData={state:'upgrade',review,changed:true};}}}
    loadingLabel="Loading the workspace review." unavailableLabel="The workspace review could not be loaded. Nothing was changed. Reload the page to retry." />
    <p class="login-links"><a href="/privacy">Review storage and privacy details</a></p>
  </section>
  {#if !localApplication}<section class="workspace-recovery card"><DeferredSurface load={() => import('#lib/components/BrowserWorkspaceManager.svelte')} props={{}} loadingLabel="Reading the other workspaces." unavailableLabel="The other workspaces could not be loaded. Reload the page to retry." /></section>{/if}
{:else}
  <!-- Preload on deliberate navigation, not when resizing or passing over console links. -->
  <div class={['shell', { reading, comparing, open: navOpen, 'rail-only': railOnly, 'menu-in-header': menuInHeader }]}
    data-sveltekit-preload-data="tap" style:--triage-notice-height="0px"
    style:--measured-dock-height={mobileBar && mobileBarHeight ? mobileBarHeight + 'px' : undefined}>
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <header class="site-header" bind:this={consoleHeader} inert={commandOpen} aria-hidden={commandOpen?'true':undefined}>
      {#if !reading && menuInHeader}{@render menuButton()}{/if}
      {#if !reading}<button class="rail-toggle" type="button" aria-controls="console-navigation" aria-expanded={!railOnly}
                  aria-label={railOnly ? 'Expand navigation' : 'Collapse navigation'} title={railOnly ? 'Expand navigation' : 'Collapse navigation'}
                  onclick={() => { railOnly = !railOnly; favouritesOpen = false; }}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
                    <rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16"/><path d={railOnly ? 'm14 9 3 3-3 3' : 'm17 9-3 3 3 3'}/>
                  </svg>
                </button>{/if}
      <a href="/dashboard"><span class="console-brand-copy"><strong><BrandWordmark /><span class="sr-only"> Dashboard</span></strong><small>Domain intelligence console</small></span></a>
      <div class="console-header-actions">
        <BrowserWorkspaceIndicator>
          {#snippet layout(identity, markerControls, marker, workspaceName)}
            <button type="button" class="workspace-trigger" hidden={reading} bind:this={workspaceButton}
              title={`Workspace: ${workspaceName}`} aria-label={`Workspace: ${workspaceName}`}
              aria-haspopup="dialog" aria-controls="workspace-panel" onclick={openWorkspace}>
              {#if marker !== 'none'}<span class={['tab-marker',marker]} aria-hidden="true"></span>{/if}
              <span class="workspace-icon"><IntelligenceIcon name="workspace" size={20}/></span>
              <span class="workspace-name">{workspaceName === 'Default' || workspaceName === 'Loading…' ? 'Workspace' : workspaceName}</span>
              <IntelligenceIcon name="chevron-down" size={14}/>
            </button>
            <dialog class="workspace-panel" id="workspace-panel" aria-labelledby="workspace-title" bind:this={workspacePanel}
              onpointerdown={event=>{if(event.target===workspacePanel)workspacePanel.close()}}>
              <div class="workspace-body">
                <div class="workspace-title">
                  <h2 id="workspace-title">Workspace</h2>
                  <button type="button" aria-label="Close workspace" onclick={()=>workspacePanel.close()}><IntelligenceIcon name="close" size={18}/></button>
                </div>
                {#if resume}<a class="resume text-link" href={resume.href} onclick={()=>workspacePanel.close()}>Resume investigation · {resume.label}</a>{/if}
                <button class="btn" type="button" onclick={()=>{workspacePanel.close();panel('Work')}}>Investigation panel</button>
              <label>Focus Lookup <select bind:value={desk.shortcut}><option value="/">/</option><option value="l">L</option><option value="">Off</option></select></label>
              <InvestigationTray closeParent={()=>workspacePanel.close()}/>
                <h3>Manage workspace</h3>
                <div class="workspace-info">
                  {@render identity()}
                  <p>{localApplication ? 'Files are stored as plaintext in this workspace. Encrypted backups are separate.' : 'Saved work stays in this browser. Switching workspace only affects this tab.'}</p>
                </div>
                <div class="workspace-tools">
                  <button type="button" class="btn" aria-expanded={tabReferencesOpen} onclick={toggleReferences}>{tabReferencesOpen ? 'Hide references' : 'Tab references'}</button>
                </div>
                {@render markerControls()}
                <h3>Display</h3>
                <div class="preferences">
                  <label><input type="checkbox" bind:checked={study.wrap}/> Wrap Lookup tabs</label>
                  {#if replacements.length}
                    <label>First phone shortcut
                      <select bind:value={study.favourite}>
                        <option value="">Dashboard</option>
                        {#each replacements as item}<option value={item.href}>{item.label}</option>{/each}
                      </select>
                    </label>
                  {:else}<p>Add a destination in Favourites to replace the Dashboard shortcut.</p>{/if}
                </div>
                <div class="reading-option">
                  <button type="button" class="btn" aria-describedby="reading-help"
                    onclick={() => { workspacePanel.close(); void toggleReading(workspaceButton); }}>Reading mode</button>
                  <p id="reading-help">Hide workspace controls and main navigation on this page.</p>
                </div>
                <fieldset class="presentation-choice">
                  <legend>Layout for this tab</legend>
                  {#each presentations as option}
                    <label>
                      <input class="segment-control" type="radio" value={option.id} bind:group={presentation} name="layout"
                        onchange={()=>{ if (option.id === 'bench') { desk.open = false; tabReferencesOpen = true; } }} />
                      {option.name}
                    </label>
                  {/each}
                </fieldset>
                <h3>Import and export</h3>
                <a class="resume text-link" href="/dashboard?review=backup#workspace-archive-title" onclick={()=>workspacePanel.close()}>Backup and restore</a>
                <div class="workspace-foot">
                  <p role="note" aria-label="Backend" title={capabilityStatusDetail()}>Backend · {capabilityStatus()}</p>
                </div>
              </div>
            </dialog>
          {/snippet}
        </BrowserWorkspaceIndicator>
        {#if !reading}
      <button type="button" class="btn desk-trigger wide-action" aria-expanded={desk.open} onclick={()=>desk.open?closeDock():panel(desk.page)}>Investigation <span>{study.tray.length}</span></button>
      {/if}
      <div class="command-control">
          <button class="command-trigger" type="button" aria-label="Search console navigation" aria-keyshortcuts="Control+k Meta+k" bind:this={commandTrigger} onpointerenter={() => preloadBestEffort(() => import('#lib/console-command-navigation.ts'))} onfocus={() => preloadBestEffort(() => import('#lib/console-command-navigation.ts'))} onclick={()=>void openCommandPalette()}><span class="command-icon" aria-hidden="true"><IntelligenceIcon name="search" size={18} /></span><span class="command-label">Search</span></button>
          <kbd class="shortcut-wide" aria-hidden="true"><PlatformShortcut keyName="K" /></kbd>
        </div>

        {#if reading}
          <button bind:this={exitReading} type="button" class="btn exit-reading" aria-label="Exit reading mode"
            onclick={event => toggleReading(event.currentTarget)}><IntelligenceIcon name="close" size={18} /><span>Exit reading mode</span></button>
        {/if}
        <span class="sign-out-control">
          <button class="console-sign-out" type="button" disabled={signingOut} onclick={logout}
            title={sessionAction} aria-label={sessionAction}>
            <span class="sign-out-icon"><IntelligenceIcon name="sign-out" size={20}/></span>
            <span class="sign-out-label">{sessionAction}</span>
          </button>
          {#if logoutError}<span class="sign-out-error" role="alert">{logoutError}</span>{/if}
        </span>
      </div>
    </header>
    {#if !reading && !menuInHeader}
      <nav class="phone-nav" aria-label="Main destinations" bind:this={mobileBar} inert={commandOpen}
        bind:borderBoxSize={null, boxes => { mobileBarHeight = borderSize(boxes).height; }}>
        {#each quickDestinations as item}
          <a href={item.href} aria-current={isNavigationItemActive(item,page.url) ? 'page' : undefined}
            onclick={quickLink}><IntelligenceIcon name={item.icon} size={19}/>{item.label}</a>
        {/each}
        {@render menuButton()}
      </nav>
    {/if}
    <aside id="console-navigation" bind:this={navigationPanel} inert={commandOpen} aria-hidden={commandOpen?'true':undefined}>
      <div class="terminal-strip" aria-hidden="true"><span class="prompt-sigil">❯</span><span>guest@whoisleuth / console</span></div>
      <nav aria-label="Console">
        {#each consoleNavigationGroups as navigationGroup, index}
          <div class={['console-nav-group', {primaryOnly:index===0}]} role="group" aria-labelledby={`console-group-${navigationGroup.label.toLowerCase().replaceAll(' ', '-').replace('&', 'and')}`}>
            <div class={['nav-heading',{solo:navigationGroup.items.length===1}]}>
              <p class="eyebrow" id={`console-group-${navigationGroup.label.toLowerCase().replaceAll(' ', '-').replace('&', 'and')}`}>{navigationGroup.label}</p>
            </div>
            {#each navigationGroup.items as item}<a class={{ quick: quickDestinations.some(d=>d.href===item.href), active: isNavigationItemActive(item,page.url) }} aria-current={isNavigationItemActive(item,page.url)?'page':undefined} href={item.href} title={railOnly ? `${item.label}: ${item.detail}` : item.detail} onclick={menuInHeader ? quickLink : ()=>navOpen=false}><IntelligenceIcon name={item.icon} size={18} /><strong>{item.label}</strong></a>{/each}
          </div>
        {/each}
      </nav>
      <details class="sidebar-favourites" bind:open={favouritesOpen}>
        <summary onclick={() => railOnly = false} title="Favourites in this tab">{#if railOnly}<IntelligenceIcon name="star" size={18} />{/if}<span class={{ 'sr-only': railOnly }}>Favourites in this tab</span></summary>
        {#if favouritesOpen}<DeferredSurface load={() => import('#lib/components/ConsoleFavourites.svelte')} props={{ onnavigate: () => navOpen = false }} loadingLabel="Opening tab favourites…" unavailableLabel="Favourites could not be displayed. Saved evidence has not changed." />{/if}
      </details>
      <nav class="reference-nav" aria-label="Reference"><p class="eyebrow">Reference</p>{#each referenceNavigation as item}<a class={{ active: page.url.pathname===item.href }} aria-current={page.url.pathname===item.href?'page':undefined} href={item.href} title={railOnly ? `${item.label}: ${item.detail}` : item.detail} target={item.opensInNewTab?'_blank':undefined} rel={item.opensInNewTab?'noopener noreferrer':undefined} aria-label={item.opensInNewTab?`${item.label}. Opens in a new tab.`:undefined} onclick={()=>navOpen=false}><IntelligenceIcon name={item.icon} size={18} /><strong>{item.label}</strong></a>{/each}</nav>
      <div class="session"><ThemeSelector onopen={revealAppearance} /></div>
    </aside>
    {#if navOpen}<button class="scrim" tabindex="-1" aria-hidden="true" onclick={()=>void closeNavigation()}></button>{/if}
    {#if study.notice}<div class="study-notice" role="status">{study.notice}</div>{/if}
    <div inert={navOpen||commandOpen}><AnalystUndo /></div>
    <main id="main-content" data-presentation={presentation} data-workspace={workspaceLayout} {@attach node => keepFocusBelow(node, () => consoleHeader, () => mobileBar).destroy} tabindex="-1" inert={navOpen||commandOpen} aria-hidden={navOpen||commandOpen?'true':undefined}>
      <div class="console-top">
        <p class="sr-only" role="note" aria-label="Current task">{currentTask}</p>
        {#if localData.state === 'ready' && localData.initialization.readOnly}
          <DeferredSurface load={() => import('#lib/components/WorkspaceReadOnlyNotice.svelte')} props={{ access: localData.initialization.readOnly }}
            loadingLabel="This workspace is open read-only." unavailableLabel="This workspace is open read-only, because a newer version saved a part of it. The details could not be loaded." />
        {/if}
        {#if showCaseContext && selectedCaseId}
          <section inert={comparing} class="console-context" aria-label="Current investigation context">
            <DeferredSurface load={() => import('#lib/components/SelectedCaseContext.svelte')} props={{caseId:selectedCaseId,compact:true}} loadingLabel="Reading selected case…" unavailableLabel="Selected case context could not be loaded." />
          </section>
        {/if}
      <div style:--panel-width={desk.width+'px'} class={['presentation-workspace', { 'with-desk': desk.open, 'references-open': !desk.open && tabReferencesOpen && referenceContent === 'checkpoints' }]}>
        {#if desk.open}
            <InvestigationDock {selectedCaseId} openReferences={toggleReferences} close={closeDock}/>
          {:else if tabReferencesOpen}
          <aside class="tab-references" aria-label="Tab reference bench">
            <div class="bench-head">
              <h2 tabindex="-1" bind:this={referenceTitle}>Tab references</h2>
              <button type="button" aria-label="Close tab references" onclick={toggleReferences}><IntelligenceIcon name="close" size={18}/></button>
            </div>
            {#if referenceContent !== 'empty'}
                <DeferredSurface load={() => import('#lib/components/ConsoleReferenceView.svelte')} props={{}} loadingLabel="Opening tab reference view…" unavailableLabel="Tab references could not be displayed. Saved evidence has not changed." />
              {:else}<p class="tab-reference-empty">No tab references yet. Use <strong>Pin checkpoint</strong> in a Case timeline.
                <a href={selectedCaseId ? caseWorkspaceHref(selectedCaseId, 'history') : '/cases'}>{selectedCaseId ? 'View Case timeline' : 'Open Cases'}</a>
              </p>{/if}
          </aside>
        {/if}
        <div class="investigation-content" inert={comparing}>
          {#if investigationGuideRequested}<DeferredSurface load={() => import('#lib/components/InvestigationGuide.svelte')} props={{revealOnMount:revealInvestigationGuideOnMount}} loadingLabel="Loading the investigation guide." unavailableLabel="The investigation guide could not be loaded." placeholder="workspace" />{/if}
          {@render children()}
        </div>
      </div>
      </div>
      <SiteFooter console />
    </main>
    {#if commandOpen}
      <CommandPalette {recentPages} {startInSavedWork} {reading} onreading={() => { if (commandTrigger) void toggleReading(commandTrigger); }} onclose={closeCommandPalette} bind:keyboardHints={commandKeyboardHints} />
    {/if}
  </div>
{/if}

<style>
  .nav-heading{display:flex;align-items:center;justify-content:space-between}
  .nav-heading .eyebrow{margin:10px 0}
  .rail-toggle{display:none}
  @media(min-width:901px){
    .rail-toggle{display:inline-grid;place-items:center;width:38px;height:38px;min-height:0;padding:0;border-color:transparent;background:transparent;color:var(--muted)}
    .rail-toggle:hover,.rail-toggle:focus-visible{color:var(--interface-accent);background:var(--selection-surface)}
    .shell.rail-only{--rail-width:80px}
    .rail-only #console-navigation{scrollbar-gutter:auto;padding-inline:6px}
    .shell header .rail-toggle{flex:none;margin-right:-5px}
    .shell header .console-header-actions{margin-left:auto}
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
  .tab-marker{flex:none;width:9px;height:9px;border-radius:50%}
  .tab-marker.blue{background:#3687c4}.tab-marker.amber{background:#bc852d}.tab-marker.violet{background:#926dc9}
  .sign-out-icon,.workspace-icon{display:none}
  .sign-out-control .console-sign-out{display:inline-flex;align-items:center;justify-content:center;background:none;color:var(--muted);border-color:transparent;cursor:pointer}
  .sign-out-control .console-sign-out:hover,.sign-out-control .console-sign-out:focus-visible{background:var(--control-hover);color:var(--text)}
  .sign-out-control .console-sign-out:disabled{cursor:wait}
  @media(min-width:901px) and (max-width:1079px){.shell .console-brand-copy small{display:none}}
  @media(max-width:480px){
    .sign-out-control .console-sign-out{width:var(--console-icon-control-width);padding:0}
    .sign-out-label{display:none}
    .sign-out-icon{display:grid;place-items:center}
  }
  @media(max-width:900px){.shell .workspace-trigger .workspace-name{max-inline-size:min(10rem,calc(100vw - 355px))}}
  .preferences label{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-height:44px;font-size:var(--text-sm)}
  .reading-option { display:grid; gap:6px }
  .preferences select{max-width:100%}
  .workspace-body .resume{font-size:var(--text-sm);display:flex;align-items:center;min-height:44px}
  .nav-heading.solo:not(:has(button)){display:none}
  .study-notice{position:fixed;right:14px;bottom:calc(14px + var(--dock-height,0px));background:var(--panel);box-shadow:0 4px 22px rgb(0 0 0/.12);border:1px solid var(--border);border-radius:8px;padding:12px 16px;z-index:72;max-width:calc(100vw - 28px);pointer-events:none;font-size:var(--text-sm)}
  .workspace-trigger{display:inline-flex;align-items:center;justify-content:center;gap:7px;position:relative;padding:0 12px;min-height:var(--console-control-height);font:600 var(--text-xs) var(--font-sans);border:1px solid var(--quiet-control-border);border-radius:var(--radius-sm);background:var(--panel);color:var(--text)}
  .workspace-trigger[hidden]{display:none}
  .workspace-name{max-inline-size:10rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .workspace-trigger:is(:hover,:focus-visible){background:var(--selection-surface);color:var(--interface-accent);border-color:var(--accent)}
  .workspace-panel{position:fixed;inset:calc(var(--console-toolbar-height) + 8px) 20px auto auto;margin:0;padding:0;border:1px solid var(--border-strong);border-radius:var(--radius-md);width:min(26rem,calc(100vw - 32px));max-height:calc(100dvh - var(--console-toolbar-height) - 24px);background:var(--panel);color:var(--text);box-shadow:0 12px 42px rgb(var(--shadow-rgb)/.2);text-align:left;overscroll-behavior:contain;overflow:auto;white-space:normal}
  .workspace-panel::backdrop{background:rgb(6 15 28 / .36)}
  .workspace-body{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;padding:12px 20px 6px;overflow-wrap:anywhere;font:450 var(--text-sm)/1.5 var(--font-sans)}
  .workspace-title,.workspace-tools,.workspace-foot,.bench-head{display:flex;align-items:center;gap:8px;justify-content:space-between;flex-wrap:wrap}
  .workspace-title h2,.bench-head h2{font:650 var(--text-md)/1.35 var(--font-sans);margin:0}
  .workspace-title button,.bench-head button{display:inline-grid;place-items:center;min-height:44px;min-width:44px;padding:0;background:none;color:var(--muted);border:none}
  .workspace-title button:hover,.bench-head button:hover{color:var(--text);background:var(--selection-surface)}
  .workspace-info{margin-top:-8px}
  .workspace-info :global(.workspace-scope){align-items:center;margin:0 0 4px;gap:4px}
  .workspace-info :global(a){display:inline-flex;align-items:center;min-height:40px;text-underline-offset:3px;color:var(--interface-accent)}
  .workspace-body p{color:var(--muted);margin:0;font-size:var(--text-xs)}
  .workspace-tools button{flex:1 0 42%;min-height:44px;font-size:var(--text-xs)}
  .presentation-choice{margin:0;padding:0;min-width:0;border:0;display:flex;gap:4px}
  .presentation-choice legend{font-weight:650;margin-bottom:6px;padding:0}
  .presentation-choice label{flex:1;display:flex;align-items:center;justify-content:center;text-align:center;min-height:44px;line-height:1.25;gap:4px;border:1px solid var(--border);border-radius:var(--radius-sm);font-size:var(--text-xs);padding:4px 7px;position:relative;cursor:pointer}
  .presentation-choice label:has(:checked){color:var(--interface-accent);border-color:var(--interface-accent);background:var(--selection-surface);font-weight:600}
  .presentation-choice label:has(:focus-visible){outline:2px solid var(--accent);outline-offset:2px}
  .workspace-foot{border-top:1px solid var(--border);gap:0 12px;font-size:var(--text-xs);padding-top:4px}
  .workspace-foot p{display:flex;align-items:center;min-height:38px}
  @media(max-width:540px){
    .workspace-trigger{padding:0 8px;gap:5px}
    .workspace-panel{inset:auto 0 0 0;width:100%;max-width:none;max-height:calc(100dvh - 24px);border-width:1px 0 0;border-radius:16px 16px 0 0}
    .workspace-body{padding:8px 16px max(env(safe-area-inset-bottom),8px);gap:12px}
    .workspace-tools button{padding-inline:4px}
  }
  @media(max-width:380px){
    .shell>header{padding-inline:8px;gap:12px}
  }
  @media(max-width:480px){
    .workspace-trigger{width:var(--console-icon-control-width);padding:0}
    .workspace-trigger .workspace-name,.workspace-trigger :global([data-icon="chevron-down"]){display:none}
    .workspace-icon{display:grid;place-items:center}
    .tab-marker{position:absolute;top:4px;right:4px;width:7px;height:7px}
  }
  .presentation-workspace{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;min-width:0}
  .console-top,.investigation-content,.tab-references{min-width:0}
  .tab-references{font:400 var(--text-xs)/1.5 var(--font-sans);padding:4px 12px 8px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .bench-head h2{scroll-margin-top:calc(var(--console-toolbar-height) + 16px)}
  .console-context{display:flex;flex-wrap:wrap;align-items:center;min-width:0;margin-bottom:14px;padding-bottom:6px;border-bottom:1px solid var(--border);font:400 var(--text-xs)/1.5 var(--font-sans)}
  .shell>main{padding-top:18px}
  @media(min-width:1200px){
    .shell>main{padding-inline:clamp(22px,2.4vw,44px)}
    main[data-workspace='hub'] .investigation-content{width:min(100%,72.75rem);margin-inline:auto}
  }
  @media print{.tab-references{display:none!important}.presentation-workspace{display:block!important}}
  @media(min-width:1600px){
    main[data-presentation='bench']{width:100%}
    [data-presentation='bench'] .presentation-workspace.references-open{grid-template-columns:minmax(0,1fr) minmax(20rem,28rem);align-items:start}
    [data-presentation='bench'] .presentation-workspace.references-open>.investigation-content{grid-column:1;grid-row:1}
    [data-presentation='bench'] .presentation-workspace.references-open>.tab-references{grid-column:2;grid-row:1}
  }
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
  @media(max-width:720px){.shell>main{padding-top:14px}}
  .workspace-body h3 {font:650 1rem/1.4 var(--font-sans);margin:6px 0 0;padding-top:12px;border-top:1px solid var(--border)}
  .phone-nav{display:none}
  @media screen {
    :global(html:has(.shell.comparing)),:global(html:has(.shell.open)){overflow:hidden}
    .shell.open > main {isolation:isolate}
    .comparing .console-context,.comparing .investigation-content,.comparing main :global(footer){visibility:hidden}
  }
  @media screen and (max-width:900px), screen and (max-width:1000px) and (max-height:455px) {
    /* The measured bar includes wrapped favourites, enlarged text and the safe area. */
    .shell {--console-toolbar-height:52px;--dock-height:var(--measured-dock-height,calc(58px + env(safe-area-inset-bottom)));--reading-top:var(--console-toolbar-height)}
    .shell:not(.reading) > main{padding-bottom:calc(24px + var(--dock-height))}
    .phone-nav {
      position:fixed; z-index:40; inset:auto 0 0;
      display:grid;grid-template-columns:minmax(min(5.5rem,30%),1.2fr) repeat(4,minmax(0,1fr));align-items:stretch;
      background:var(--panel);border-top:1px solid var(--border-strong);padding-bottom:env(safe-area-inset-bottom);
    }
    .phone-nav :is(a,button) {display:flex;flex-direction:column;justify-content:center;align-items:center;gap:3px;
      min-width:0;min-height:57px;padding:4px 1px;background:none;color:var(--muted);text-decoration:none;
      border:0;border-top:3px solid transparent;border-radius:0;font:580 clamp(.75rem,3.2vw,.8125rem)/1.25 var(--font-sans);overflow-wrap:anywhere}
    .phone-nav :is([aria-current],[aria-expanded=true]) {color:var(--interface-accent);border-color:currentColor;font-weight:700}
    .phone-nav :focus-visible{outline-offset:-3px}
    #console-navigation .console-nav-group:has(a.quick):not(:has(a:not(.quick))),#console-navigation nav a.quick {display:none}
    .shell > #console-navigation {inset:auto 0 var(--dock-height) auto;height:auto;max-height:calc(100dvh - var(--console-toolbar-height) - var(--dock-height));width:min(100%,34rem);padding:10px 0 0;border-radius:16px 16px 0 0;box-shadow:0 -4px 24px rgb(0 0 0/.14);transform:translateY(12px);scroll-padding-bottom:12px}
    .shell.open > #console-navigation{transform:none}
    #console-navigation nav{margin:0;padding:0 14px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 4px}
    #console-navigation nav a{margin:0;min-height:44px;padding:8px;gap:6px;font-size:var(--text-sm)}
    #console-navigation .console-nav-group{display:contents}
    #console-navigation .nav-heading,#console-navigation .reference-nav .eyebrow{display:none}
    #console-navigation nav a.active{background:var(--selection-surface)}
    #console-navigation nav a.active::before{left:0}
    #console-navigation .sidebar-favourites {margin-top:8px;padding-top:4px}
    #console-navigation .session{padding-block:8px max(10px,env(safe-area-inset-bottom))}
    .shell :global(.reading-grid .local-nav-shell) {top:var(--reading-top);background:var(--bg)}
    :global(html:has(.phone-nav)){scroll-padding-bottom:calc(64px + env(safe-area-inset-bottom))}
    .shell.menu-in-header {
      --dock-height: env(safe-area-inset-bottom, 0px);
    }
    .menu-in-header > header {gap:8px;padding-inline-start:max(4px,env(safe-area-inset-left));padding-inline-end:max(12px,env(safe-area-inset-right))}
    .menu-in-header > header :is(.rail-toggle,.desk-trigger,.shortcut-wide,.command-label) {display:none}
    .menu-in-header .command-trigger {display:flex;width:var(--console-icon-control-width);padding:0;justify-content:center}
    .menu-in-header .command-icon {display:grid;place-items:center}
    #console-navigation .session :global(.theme-selector) {width:100%}
    #console-navigation .session :global(.theme-trigger) {width:8rem;height:44px}
    #console-navigation .session :global(.appearance-panel) {
      position:static;width:100%;margin-block:4px;box-shadow:none;
      gap:6px;padding:8px;scroll-margin-block:6px;
    }
    #console-navigation .session :global(.theme-options) {grid-template-columns:repeat(3,minmax(0,1fr))}
    #console-navigation .session :global(.theme-option) {justify-content:center;gap:4px;padding-inline:2px}
    .shell.menu-in-header > #console-navigation .session {position:static}
    @media (max-height:416px) {
      .shell.menu-in-header > #console-navigation {padding-top:4px}
      .shell.menu-in-header > #console-navigation nav {margin:0;row-gap:1px}
      .shell.menu-in-header > #console-navigation .sidebar-favourites {margin-top:2px;padding-top:0}
      .shell.menu-in-header > #console-navigation .session {padding-block:0 2px}
    }
    .shell.menu-in-header > #console-navigation nav a {min-height:44px}
    .menu-in-header .console-header-actions {margin-inline-start:auto}
    header .menu-toggle {
      flex:none;display:grid;place-items:center;width:44px;height:44px;padding:0;
      border:0;border-radius:var(--radius-sm);background:none;color:var(--text);
    }
    header .menu-toggle:is(:hover,:focus-visible,[aria-expanded=true]) {background:var(--selection-surface);color:var(--interface-accent)}
    .menu-in-header > #console-navigation {
      inset:var(--console-toolbar-height) auto auto 0;border-radius:0 0 16px 0;
      box-shadow:0 10px 24px rgb(0 0 0/.16);
    }
    .menu-in-header:not(.open) > #console-navigation {transform:translateY(-8px)}
    header .menu-toggle:focus-visible {outline-offset:-2px}
    .shell.menu-in-header .workspace-name {max-inline-size:min(10rem,calc(100vw - 404px))}
    @media (max-width:540px) {
      .menu-in-header > header {gap:6px;padding-inline:3px 8px}
      .shell.menu-in-header .workspace-name {max-inline-size:calc(100vw - 304px)}
    }
    @media (max-width:380px) {
      .shell.menu-in-header > header {gap:8px;padding-inline:2px 6px}
      .shell.menu-in-header .menu-toggle {margin-inline-end:-4px}
    }
  }
</style>
