<script lang="ts">
  import { readConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount, tick, untrack } from 'svelte';
  import PlatformShortcut from './PlatformShortcut.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import { isNavigationItemActive, type NavigationItem } from '#lib/workspaces.ts';
  import { loadDeferredModule, reloadDeferredModulePage } from '#lib/deferred-module.ts';
  import { caseSourcePinNavigationId } from '#lib/analysis/case-response-stage.ts';

  import { study } from '#lib/investigation.svelte.ts';
  type ConsoleCommand = NavigationItem & {
    group: string;
  };

  let {
    onclose,
    reading,
    onreading,
    recentPages = [],
    startInSavedWork = false,
    keyboardHints = $bindable(false),
  }: {
    reading: boolean;
    onreading: () => void;
    onclose: (restoreFocus?: boolean) => void | Promise<void>;
    recentPages?: string[];
    startInSavedWork?: boolean;
    keyboardHints?: boolean;
  } = $props();

  let commands = $state<readonly ConsoleCommand[]>([]);
  let destinationsState = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let query = $state('');
  let mode = $state<'pages' | 'saved' | 'documentation'>(untrack(() => startInSavedWork ? 'saved' : 'pages'));
  let searchFocused = $state(false);

  const localControls = ['findings', 'filters', 'questions', 'unresolved', 'work', 'find-evidence', 'queue','compare-picked','bulk-columns','review-inbox'] as const;
  let actions = $state.raw<HTMLButtonElement[]>([]);
  function visibleAction(button: HTMLButtonElement) {
    return button.isConnected && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
      && button.getClientRects().length > 0;
  }
  async function runHere(target?: HTMLButtonElement) {
    await onclose();
    if (!target) { onreading(); return; }
    if (visibleAction(target)) {
      target.focus();
      target.click();
    }
  }

  async function selectMode(next: typeof mode) {
    searchFocused = false;
    mode = next;
    await tick();
    if (next === 'pages') searchInput?.focus();
  }

  async function openSaved(href: string) {
    const target = new URL(href, window.location.origin);
    if (target.origin !== window.location.origin) return;
    await onclose(false);
    await goto(`${target.pathname}${target.search}${target.hash}`);
    await tick();
    if (caseSourcePinNavigationId(target.hash) === null) document.getElementById('main-content')?.focus({ preventScroll: true });
  }
  let selectedIndex = $state(0);
  let searchInput = $state<HTMLInputElement>();
  let dialog = $state<HTMLElement>();
  let resultsList = $state<HTMLElement>();
  let openError = $state('');
  const queryTerms = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
  const filteredCommands = $derived(commands
    .filter((command) => {
      if (!queryTerms.length) return true;
      const searchableText = `${command.label} ${command.detail} ${command.group} ${command.keywords.join(' ')}`
        .toLowerCase();
      return queryTerms.every((term) => searchableText.includes(term));
    }));
  const selectedCommand = $derived(filteredCommands[selectedIndex]);
  const activeOptionId = $derived(selectedCommand ? `command-option-${selectedIndex}` : undefined);
  const selectedAnnouncement = $derived(destinationsState !== 'ready' ? '' : selectedCommand
    ? `${selectedCommand.label}, ${selectedCommand.group}${isNavigationItemActive(selectedCommand, page.url) ? ', current page' : ''}${selectedCommand.opensInNewTab ? ', opens in a new tab' : ''}.`
    : 'No matching destination.');
  const searchShortcuts: readonly {
    keys: readonly string[];
    label: string;
    description: string;
    hint?: string;
    minimumHintChoices?: number;
    run: (key: string) => void;
  }[] = [
    {
      keys: ['ArrowUp', 'ArrowDown'], label: '↑ / ↓',
      description: 'Select a destination while searching', hint: 'Choose a destination', minimumHintChoices: 2,
      run: key => selectIndex((selectedIndex + (key === 'ArrowDown' ? 1 : -1) + filteredCommands.length) % filteredCommands.length),
    },
    {
      keys: ['Home', 'End'], label: 'Home / End', description: 'Select the first or last destination',
      run: key => selectIndex(key === 'Home' ? 0 : filteredCommands.length - 1),
    },
    {
      keys: ['Enter'], label: 'Enter', description: 'Open the selected destination', hint: 'Open selection',
      run: () => { void activate(filteredCommands[selectedIndex] ?? filteredCommands[0]); },
    },
  ];
  const briefHints = $derived(keyboardHints && mode === 'pages' && searchFocused && destinationsState === 'ready'
    ? searchShortcuts.filter(shortcut => shortcut.hint && filteredCommands.length >= (shortcut.minimumHintChoices ?? 1))
    : []);

  onMount(() => {
    actions = localControls.flatMap(action => {
      const button = document.querySelector<HTMLButtonElement>(`#main-content button[data-console-action="${action}"]`);
      return button && visibleAction(button) ? [button] : [];
    });
    const controller = new AbortController();
    void loadDeferredModule(() => import('#lib/console-command-navigation.ts'), { signal: controller.signal }).then(({ consoleCommandNavigation }) => {
      if (controller.signal.aborted) return;
      const { visits, favourites } = readConsoleReferenceView();
      // Promote destinations, not saved identifiers or search contents.
      const recent = new Set([...recentPages, ...visits.slice().reverse().map(v => v.kind === 'case' ? '/cases' : '/dashboard')]);
      recent.delete(page.url.pathname);
      const priority = new Set([...recent, ...favourites.map(item => item.kind === 'case' ? '/cases' : item.href)]);
      const promoted = [...priority].flatMap(href => consoleCommandNavigation.filter(item => item.href === href));
      const returns = study.places.filter(place=>place.href!==page.url.pathname+page.url.search);
      const resumes = returns.flatMap(place=>{
        const command = consoleCommandNavigation.find(item=>item.href===place.href.split('?')[0]);
        return command ? [{...command,group:'Recent',label:command.label+' · '+place.section,href:place.href,detail:'Resume investigation in this tab'}] : [];
      });
      commands = [
        ...resumes,
        ...promoted.map(item => ({ ...item, group: recent.has(item.href) ? 'Recent' : 'Favourite' })),
        ...consoleCommandNavigation.filter(item => !promoted.includes(item)),
      ].filter((item,index,all)=>all.findIndex(other=>other.href===item.href)===index);
      destinationsState = 'ready';
      selectIndex(query || resumes.length || promoted.length ? 0 : Math.max(0, commands.findIndex((command) => isNavigationItemActive(command, page.url))));
    }).catch(() => { if (!controller.signal.aborted) destinationsState = 'unavailable'; });
    // Keep the dialog keyboard-operable while the saved-work input loads.
    (searchInput ?? dialog)?.focus();
    return () => controller.abort();
  });

  function close() {
    void onclose();
  }

  async function activate(command: ConsoleCommand | undefined) {
    if (!command) return;
    openError = '';
    if (command.opensInNewTab) {
      const opened = window.open('', '_blank');
      if (!opened) {
        openError = 'The new tab was blocked. Allow pop-ups for this site, then try again.';
        return;
      }
      try {
        const destination = new URL(command.href, window.location.origin);
        if (destination.origin !== window.location.origin) throw new TypeError('Public destination must remain same-origin.');
        opened.opener = null;
        opened.location.replace(destination.href);
      } catch {
        opened.close();
        openError = 'The public destination could not be opened.';
        return;
      }
      await onclose();
      return;
    }
    await onclose(false);
    await goto(command.href);
    await tick();
    document.querySelector<HTMLElement>('#main-content')?.focus();
  }

  function focusables() {
    if (!dialog) return [];
    return [...dialog.querySelectorAll<HTMLElement>('input,select,textarea,summary,a[href],button:not([disabled]):not([tabindex="-1"])')]
      .filter((element) => {
        if (!element.getClientRects().length) return false;
        // Closed disclosures can retain layout boxes for controls that are
        // not keyboard reachable. Their direct summary remains available.
        for (let parent = element.parentElement; parent && parent !== dialog; parent = parent.parentElement) {
          if (parent instanceof HTMLDetailsElement && !parent.open
            && !parent.querySelector(':scope > summary')?.contains(element)) return false;
        }
        return true;
      });
  }

  function keepSelectedVisible(optionId: string, list: HTMLElement, palette: HTMLElement) {
    const selected = list.querySelector<HTMLElement>(`#${optionId}`);
    if (!selected) return;
    const listBounds = list.getBoundingClientRect();
    const dialogBounds = palette.getBoundingClientRect();
    const selectedBounds = selected.getBoundingClientRect();
    const visibleTop = Math.max(listBounds.top, dialogBounds.top) + 2;
    const visibleBottom = Math.min(listBounds.bottom, dialogBounds.bottom) - 2;
    if (selectedBounds.top < visibleTop) {
      list.scrollTop -= visibleTop - selectedBounds.top;
    } else if (selectedBounds.bottom > visibleBottom) {
      list.scrollTop += selectedBounds.bottom - visibleBottom;
    }
  }

  function selectIndex(index: number) {
    selectedIndex = index;
    void tick().then(() => {
      if (!resultsList || !dialog) return;
      const optionId = `command-option-${index}`;
      const list = resultsList;
      const palette = dialog;
      const keepCurrentVisible = () => {
        if (selectedIndex !== index || resultsList !== list || dialog !== palette || !list.isConnected) return;
        keepSelectedVisible(optionId, list, palette);
      };
      keepCurrentVisible();
      requestAnimationFrame(keepCurrentVisible);
    });
  }

  function resetSelection() {
    openError = '';
    selectIndex(0);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (document.activeElement === searchInput) {
      const shortcut = searchShortcuts.find(binding => binding.keys.includes(event.key));
      if (shortcut) {
        event.preventDefault();
        if (filteredCommands.length) shortcut.run(event.key);
        return;
      }
    }
    if (event.key !== 'Tab') return;
    const available = focusables();
    if (!available.length) {
      event.preventDefault();
      return;
    }
    const first = available[0];
    const last = available.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="palette-layer">
  <button class="palette-backdrop" type="button" aria-label="Close command palette" onclick={close}></button>
  <div
    class="command-palette card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="command-palette-title"
    tabindex="-1"
    bind:this={dialog}
  >
    <header>
      <h2 id="command-palette-title">Go to</h2>
      <span><button type="button" class="palette-close" aria-label="Close command palette" onclick={close}>Close</button> <kbd aria-hidden="true">Esc</kbd></span>
    </header>
    <div class="search-modes" role="group" aria-label="Search scope">
      <button type="button" aria-pressed={mode === 'pages'} onclick={() => void selectMode('pages')} aria-label="Pages and tools">Pages<span class="long-mode">{' and tools'}</span></button>
      <button type="button" aria-pressed={mode === 'saved'} onclick={() => void selectMode('saved')}>Saved work</button>
      <button type="button" aria-pressed={mode === 'documentation'} onclick={() => void selectMode('documentation')}>Documentation</button>
    </div>
    {#if mode === 'saved'}
      <div class="saved-search"><DeferredSurface load={() => import('./SavedWorkSearch.svelte')} props={{compact:true,onopen:openSaved}} loadingLabel="Opening saved-work search…" unavailableLabel="Saved-work search could not be opened." /></div>
    {:else if mode === 'documentation'}
      <div class="documentation-search"><DeferredSurface load={() => import('./DocumentationSearchContent.svelte')} props={{onopen:openSaved}} loadingLabel="Opening documentation search…" unavailableLabel="Documentation search could not be opened." /></div>
    {:else}
    <label for="command-search">Search pages and tools</label>
    <div class="command-search">
      <input
        id="command-search"
        bind:this={searchInput}
        bind:value={query}
        role="combobox"
        aria-autocomplete="list"
        aria-controls={destinationsState === 'ready' && filteredCommands.length ? 'command-results' : undefined}
        aria-expanded={destinationsState === 'ready' && filteredCommands.length > 0}
        aria-activedescendant={activeOptionId}
        aria-describedby={briefHints.length ? 'command-search-hints' : undefined}
        oninput={resetSelection}
        onfocus={() => { searchFocused = true; selectIndex(selectedIndex); }}
        onblur={() => searchFocused = false}
        autocomplete="off"
        spellcheck="false"
        placeholder="Search pages and tools…"
      >
    </div>
    <span class="sr-only" role="status" aria-live="polite">{selectedAnnouncement}</span>
    {#if openError}<p class="open-error" role="alert">{openError}</p>{/if}
    {#if destinationsState === 'loading'}
      <p class="no-results" role="status">Loading destinations…</p>
    {:else if destinationsState === 'unavailable'}
      <p class="open-error" role="alert">Destinations could not be loaded. The sidebar remains available. Reloading this page clears unsaved form edits.</p>
      <button class="btn" type="button" onclick={reloadDeferredModulePage}>Reload destinations</button>
    {:else if filteredCommands.length}
      <ul id="command-results" role="listbox" tabindex="-1" aria-label="Console destinations" bind:this={resultsList}>
        {#each filteredCommands as command,index (command.href)}
          <li role="presentation" class={{ selected: index === selectedIndex }}>
            <button
              id={`command-option-${index}`}
              type="button"
              role="option"
              tabindex="-1"
              aria-selected={index === selectedIndex}
              aria-current={isNavigationItemActive(command, page.url) ? 'page' : undefined}
              onmouseenter={() => selectIndex(index)}
              onclick={() => void activate(command)}
            >
              <span class="command-main">
                <span class="command-glyph" aria-hidden="true"><IntelligenceIcon name={command.icon} size={18} /></span>
                <span class="command-copy"><strong>{command.label}</strong><small>{command.detail}</small></span>
              </span>
              <span class="command-meta">
                <em data-command-group>{command.group}</em>
                {#if command.opensInNewTab}<span class="command-new-tab">New tab</span>{/if}
                {#if isNavigationItemActive(command, page.url)}<span class="command-current">Current</span>{/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="no-results">No page or tool matches that search.</p>
    {/if}
    {#if briefHints.length}
      <p class="brief-hints" id="command-search-hints">{#each briefHints as shortcut}<span><kbd>{shortcut.label}</kbd> {shortcut.hint}</span>{/each}</p>
    {/if}
    <div class="local-actions" role="group" aria-label="On this page">
      <span>On this page</span>
      {#each actions as action (action)}
        <button type="button" onclick={() => void runHere(action)}>{action.getAttribute('aria-label') ?? action.querySelector('strong')?.textContent ?? action.textContent?.trim()}</button>
      {/each}
    </div>
    {/if}
    <footer><button class="text-link" type="button" onclick={() => void runHere()}>{reading ? 'Exit reading mode' : 'Reading mode'}</button><details class="shortcut-help"><summary>Keyboard shortcuts</summary>
    <label class="hint-choice"><input type="checkbox" bind:checked={keyboardHints} />Show brief keyboard hints</label>
    <p class="hint-scope">Resets when you reload or leave the Console.</p>
    <dl>
      <div><dt><kbd><PlatformShortcut keyName="K" /></kbd></dt><dd>Open or close this palette</dd></div>
      {#if mode === 'pages'}
        {#each searchShortcuts as shortcut}<div><dt><kbd>{shortcut.label}</kbd></dt><dd>{shortcut.description}</dd></div>{/each}
      {/if}
      <div><dt><kbd>Tab</kbd> / <kbd>Shift</kbd> + <kbd>Tab</kbd></dt><dd>Move between controls</dd></div>
      <div><dt><kbd>Esc</kbd></dt><dd>Close and return to the previous control</dd></div>
    </dl>
    <a class="text-link" href="/resources#keys" target="_blank" rel="noopener noreferrer">Search and print shortcuts (new tab)</a>
    </details></footer>
  </div>
</div>

<style>
  .documentation-search{min-height:0;overflow:auto;padding:14px;overscroll-behavior:contain}
  .search-modes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:4px;margin:0 14px 4px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-md)}
  .search-modes button{min-height:42px;padding:4px;border:1px solid transparent;border-radius:var(--radius-sm);background:transparent;color:var(--muted);font:600 var(--text-sm) var(--font-sans);overflow-wrap:anywhere}
  .search-modes button[aria-pressed='true']{color:var(--text);border-color:var(--interface-accent);background:var(--selection-surface)}
  .saved-search{min-height:0;overflow:auto;overscroll-behavior:contain}
  .palette-layer{position:fixed;inset:0;z-index:100;display:grid;place-items:start center;padding:clamp(72px,12vh,130px) 14px 24px}
  :global(:root[data-effects="minimal"]) .palette-backdrop{backdrop-filter:none}
  .palette-backdrop{position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:0;background:rgb(var(--shadow-rgb) / .76);backdrop-filter:blur(4px)}
  .command-palette{position:relative;display:flex;flex-direction:column;width:min(650px,100%);max-height:min(620px,calc(100dvh - 100px));padding:0;overflow:hidden;border-color:var(--border-strong);box-shadow:var(--floating-shadow)}
  header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 14px}
  h2{margin:0;font:650 var(--text-md) var(--font-heading)}
  .palette-close{min-height:40px;padding:4px;border:0;background:transparent;color:var(--text);font:600 var(--text-xs) var(--font-sans)}
  .palette-close:hover{text-decoration:underline}
  label[for='command-search']{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .brief-hints{display:flex;flex:none;flex-wrap:wrap;gap:4px 14px;margin:-4px 14px 10px;color:var(--muted);font:var(--text-2xs)/1.6 var(--font-sans)}
  .brief-hints span{min-width:0;overflow-wrap:anywhere}
  .hint-choice{display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;color:var(--text)}
  .hint-choice input{width:18px;height:18px;flex:none}
  .hint-scope{margin:0 0 14px}
  .command-search{display:grid;flex:none;grid-template-columns:minmax(0,1fr);align-items:center;margin:14px;border:1px solid var(--border-strong);border-radius:var(--radius-md);overflow:hidden;background:var(--panel-raised);box-shadow:inset 0 1px rgb(var(--overlay-rgb) / .035);transition:border-color .14s ease,box-shadow .14s ease,background-color .14s ease}
  .command-search:focus-within{border-color:var(--interface-accent);background:rgb(var(--panel-rgb) / .98);box-shadow:0 0 0 2px rgb(var(--interface-accent-rgb) / .16),inset 3px 0 var(--interface-accent)}
  .command-search input{box-shadow:none;width:100%;min-width:0;padding:12px;border:0;background:transparent;font:500 var(--text-sm) var(--font-sans);outline:0}
  .command-search input:focus{box-shadow:none}
  ul{display:grid;flex:1 1 auto;gap:4px;min-height:0;max-height:360px;margin:0;padding:0 10px 12px;overflow-y:auto;list-style:none}
  li button{display:flex;width:100%;min-width:0;align-items:center;justify-content:space-between;gap:12px;padding:10px;border:1px solid transparent;border-radius:var(--radius-sm);background:transparent;color:var(--text);text-align:left}
  li.selected button,li button:hover,li button:focus-visible{border-color:var(--border);background:rgb(var(--accent-rgb) / .08)}
  li.selected button{border-color:var(--control-border);background:var(--selection-surface)}
  li button[aria-current="page"]{box-shadow:inset 3px 0 var(--interface-accent)}
  @media(forced-colors:active){li.selected button{outline:2px solid Highlight;outline-offset:-3px}}
  .command-main{display:grid;grid-template-columns:28px minmax(0,1fr);min-width:0;align-items:center}
  .command-glyph{display:grid;width:24px;height:24px;place-items:center;border:1px solid var(--border);border-radius:6px;color:var(--muted);background:rgb(var(--overlay-rgb) / .025)}
  li.selected .command-glyph{border-color:rgb(var(--interface-accent-rgb) / .42);color:var(--interface-accent);background:rgb(var(--interface-accent-rgb) / .07)}
  .command-copy{min-width:0}strong,small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}strong{font:650 var(--text-sm) var(--font-sans)}small{margin-top:3px;color:var(--muted);font-size:var(--type-supporting-size)}
  .command-meta{display:flex;flex:0 0 auto;align-items:center;gap:8px}
  em,.command-current,.command-new-tab{color:var(--accent);font:650 var(--text-2xs) var(--font-sans)}
  em[data-command-group]{color:var(--muted);font-weight:500}
  .command-current{color:var(--interface-accent)}
  .command-new-tab{color:var(--muted)}
  .open-error{margin:0 14px 10px;color:var(--danger);font-size:var(--text-xs)}
  .no-results{margin:0;padding:28px;color:var(--muted);text-align:center}
  footer{flex:none;padding:0 14px;border-top:1px solid var(--border);color:var(--muted);font:var(--text-2xs)/1.5 var(--font-sans)}
  .local-actions{display:flex;gap:6px;flex-wrap:wrap;padding:8px 14px;border-top:1px solid var(--rule-minor);max-height:max(62px,18dvh);overflow:auto;flex-shrink:0}
  .local-actions span{align-self:center;font-size:var(--text-xs);color:var(--muted)}
  .local-actions button{color:var(--interface-accent);font-size:var(--text-xs);background:var(--panel-raised);padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);min-height:36px}
  .shortcut-help{max-height:180px;overflow:auto}.shortcut-help summary{display:list-item;min-height:44px;padding:12px 0;color:var(--text)}
  .shortcut-help dl{display:grid;gap:10px;margin:0 0 14px}.shortcut-help dl>div{display:grid;grid-template-columns:minmax(120px,.8fr) minmax(0,1.2fr);gap:12px}.shortcut-help dd{margin:0}
  kbd{margin-right:3px}
  @media (max-width:740px), (pointer:coarse) {
    .palette-close { min-width:44px; min-height:44px }
    .palette-close + kbd { display:none }
  }
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
  @media(max-width:600px){
    .palette-layer{place-items:start center;padding:10px}
    .command-palette{width:100%;max-height:calc(100dvh - 20px)}
    header{padding:2px 10px}
    .search-modes{margin-inline:10px;grid-template-columns: .8fr 1.2fr 1.65fr}
    .search-modes button{font-size:var(--text-xs);min-height:44px;padding-inline:1px}
    .long-mode{display:none}
    .local-actions{padding:6px 10px;gap:4px 6px;max-height:max(80px,20dvh)}
    .local-actions span{flex-basis:100%;font-size:var(--text-2xs);font-weight:650}
    .local-actions button{flex:auto;min-height:44px;padding-inline:6px}
    .command-search{margin:10px}
    ul{grid-template-columns:minmax(0,1fr);gap:3px;max-height:none;padding:0 8px 12px;overflow-y:auto}
    li button{min-height:44px;padding:7px 9px}
    small,em[data-command-group]{display:none}
    .command-current{font-size:var(--text-2xs)}
    strong{overflow:visible;text-overflow:clip;white-space:normal;overflow-wrap:anywhere}
  }
  @media(prefers-reduced-motion:no-preference){.command-palette{animation:palette-enter .16s ease-out both}@keyframes palette-enter{from{opacity:0;transform:translateY(-7px) scale(.99)}to{opacity:1;transform:none}}}
  @media(max-width:740px) {
    .palette-layer{padding:0;background:var(--panel)}
    .command-palette{width:100%;height:100dvh;max-height:100dvh;border:0;border-radius:0;padding-block:env(safe-area-inset-top) env(safe-area-inset-bottom)}
    .command-palette header{padding-block:10px}
    .command-palette .command-search input{font-size:1rem}
    .command-palette label[for=command-search],.brief-hints{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    #command-results{max-height:none;flex:1;min-height:90px}
    .command-palette .command-copy small{display:block;white-space:normal;overflow:visible;overflow-wrap:anywhere;font:400 .8rem/1.4 var(--font-sans);margin-top:2px}
    .command-palette .command-meta em[data-command-group]{display:block;font-size:var(--text-2xs)}
    .command-palette .search-modes{padding:0;background:none;border:0;border-radius:0;margin-bottom:10px}
    .command-palette .search-modes button{border-radius:0;border:0;border-bottom:2px solid var(--border)}
    .command-palette .search-modes [aria-pressed=true]{background:none;border-color:var(--accent2);color:var(--text)}
  }
  @media(max-height:480px) {
    .palette-layer {padding:0}
    .command-palette {max-height:100dvh;overflow:auto}
    .command-palette header {padding-block:4px}
    .command-palette #command-results{min-height:130px}
  }
</style>
