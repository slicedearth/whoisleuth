<script lang="ts">
  import { onMount, tick } from 'svelte';
  import IntelligenceIcon from './IntelligenceIcon.svelte';
  import {
    applyThemePreference,
    observeThemePreference,
    readThemePreference,
    setThemePreference,
    type ThemePreference,
  } from '#lib/theme.ts';
  import {
    observeAppearancePreference, parseAppearancePreference, readAppearancePreference, readingDensity, setAppearancePreference,
    type AppearancePreference,
  } from '#lib/appearance.ts';

  let { onopen }: { onopen?: () => void } = $props();
  let preference = $state<ThemePreference>('system');
  let appearance = $state<AppearancePreference>(parseAppearancePreference(null));
  const id = $props.id();
  let storageWarning = $state('');
  let ready = $state(false);
  let open = $state(false);
  let trigger: HTMLButtonElement;
  let control: HTMLDivElement;

  const options: ReadonlyArray<{ value: ThemePreference; label: string }> = [
    { value: 'dark', label: 'Dark' },
    { value: 'light', label: 'Light' },
    { value: 'system', label: 'System' },
  ];

  onMount(() => {
    preference = readThemePreference();
    appearance = readAppearancePreference();
    applyThemePreference(preference);
    const stopTheme = observeThemePreference((next) => { preference = next; });
    const stopAppearance = observeAppearancePreference((next) => { appearance = next; });
    ready = true;
    return () => { stopTheme(); stopAppearance(); };
  });

  function labelFor(value: ThemePreference) {
    return options.find((option) => option.value === value)?.label ?? 'System';
  }

  function chooseTheme(next: ThemePreference) {
    preference = next;
    storageWarning = setThemePreference(preference)
      ? ''
      : 'Theme applies to this tab only because browser storage is unavailable.';
    open = false;
    trigger.focus();
  }

  function optionElements() {
    return [...control.querySelectorAll<HTMLElement>('[role="option"]')];
  }

  function chooseAppearance(next: AppearancePreference) {
    appearance = next;
    storageWarning = setAppearancePreference(next)
      ? '' : 'Appearance applies to this tab only because browser storage is unavailable.';
  }

  async function toggleAppearance() {
    open = !open;
    if (open && onopen) {
      await tick();
      onopen();
    }
  }

  async function openAndFocus(index: number) {
    open = true;
    await tick();
    optionElements()[index]?.focus();
  }

  function handleTriggerKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'Home') {
      event.preventDefault();
      void openAndFocus(0);
    } else if (event.key === 'ArrowUp' || event.key === 'End') {
      event.preventDefault();
      void openAndFocus(options.length - 1);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      open = false;
    }
  }

  function handleOptionKeydown(event: KeyboardEvent, index: number) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      optionElements()[(index + 1) % options.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      optionElements()[(index - 1 + options.length) % options.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      optionElements()[event.key === 'Home' ? 0 : options.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      open = false;
      trigger.focus();
    }
  }

  function handleFocusOut(event: FocusEvent) {
    const next = event.relatedTarget;
    const selector = event.currentTarget as HTMLElement;
    if (!(next instanceof Node) || !selector.contains(next)) open = false;
  }

  function dismissOnOutsideClick(event: MouseEvent) {
    if (open && !event.composedPath().includes(control)) open = false;
  }
</script>

<svelte:document onclickcapture={dismissOnOutsideClick} />

{#snippet themeSymbol(value: ThemePreference)}
  <svg
    class="theme-symbol"
    data-theme-symbol={value}
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
  >
    {#if value === 'light'}
      <circle cx="12" cy="12" r="3.5"></circle>
      <path d="M12 2.25v2.1M12 19.65v2.1M2.25 12h2.1M19.65 12h2.1M5.1 5.1l1.5 1.5M17.4 17.4l1.5 1.5M18.9 5.1l-1.5 1.5M6.6 17.4l-1.5 1.5"></path>
    {:else if value === 'dark'}
      <path d="M20.2 15.1A8.3 8.3 0 0 1 8.9 3.8 8.45 8.45 0 1 0 20.2 15.1Z"></path>
      <circle class="moon-star" cx="17.5" cy="6.5" r="1"></circle>
    {:else}
      <rect x="3" y="4" width="18" height="13" rx="2"></rect>
      <path d="M8.5 21h7M12 17v4M7.5 10.5a4.5 4.5 0 0 1 4.5-4.5v9a4.5 4.5 0 0 1-4.5-4.5Z"></path>
    {/if}
  </svg>
{/snippet}

<div class="theme-selector" onfocusout={handleFocusOut}>
  <div class="theme-control" bind:this={control}>
    <button
      class="theme-trigger"
      type="button"
      disabled={!ready}
      aria-label={`Colour theme, ${labelFor(preference)} selected`}
      title={`${labelFor(preference)} theme`}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? `${id}-appearance` : undefined}
      bind:this={trigger}
      onclick={toggleAppearance}
      onkeydown={handleTriggerKeydown}
    ><span class="theme-trigger-label">{labelFor(preference)}</span>{@render themeSymbol(preference)}<IntelligenceIcon name="chevron-down" size={12} className="menu-chevron" /></button>
    {#if open}
      <div class="appearance-panel" id={`${id}-appearance`} role="dialog" aria-label="Appearance" tabindex="-1"
        onkeydown={(event) => { if (event.key === 'Escape') { event.preventDefault(); open = false; trigger.focus(); } }}>
      <div class="theme-options" role="listbox" aria-label="Colour theme options">
        {#each options as option, index}
          <button
            class={['theme-option', { selected: preference === option.value }]}
            type="button"
            role="option"
            aria-label={`${option.label} theme`}
            aria-selected={preference === option.value}
            title={`${option.label} theme`}
            onclick={() => chooseTheme(option.value)}
            onkeydown={(event) => handleOptionKeydown(event, index)}
          >{@render themeSymbol(option.value)}<span>{option.label}</span></button>
        {/each}
      </div>
      <label class="appearance-field" for={`${id}-density`}>Reading density
        <select id={`${id}-density`} value={appearance.density}
          onchange={(event) => chooseAppearance({ ...appearance, density: readingDensity(event.currentTarget.value) })}>
          <option value="comfortable">Comfortable</option>
          <option value="compact">Compact</option>
          <option value="spacious">Spacious</option>
        </select>
        <small>Compact fits more rows across the full workspace. Spacious adds room between records.</small>
      </label>
      <label class="appearance-effects"><input type="checkbox" checked={appearance.effects === 'full'}
        onchange={(event) => chooseAppearance({ ...appearance, effects: event.currentTarget.checked ? 'full' : 'minimal' })} />Decorative effects</label>
      <label class="appearance-effects"><input type="checkbox" checked={appearance.consoleStyle === 'terminal'}
        onchange={(event) => chooseAppearance({ ...appearance, consoleStyle: event.currentTarget.checked ? 'terminal' : 'desk' })} />Terminal-style headers</label>
      </div>
    {/if}
  </div>
</div>
{#if storageWarning}<span class="sr-only" role="status">{storageWarning}</span>{/if}

<style>
  .theme-selector{--theme-trigger-width:108px;--theme-trigger-surface:transparent;--theme-options-surface:var(--panel);display:flex;flex:0 0 var(--theme-trigger-width);width:var(--theme-trigger-width);min-width:0;align-items:center;color:var(--muted);font:650 var(--text-2xs) var(--font-sans);white-space:nowrap}
  .theme-control{position:relative;width:100%;min-width:0}
  .theme-selector .theme-trigger{display:inline-flex;width:100%;min-width:0;height:30px;align-items:center;justify-content:space-between;gap:5px;padding:0 8px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);background:var(--theme-trigger-surface);color:var(--text);font-family:var(--font-sans);font-size:inherit;font-weight:650;line-height:1}
  .theme-trigger:hover,.theme-trigger:focus-visible{border-color:var(--accent);background:var(--theme-trigger-surface)}
  .theme-trigger-label{color:var(--muted)}
  .theme-symbol{width:18px;height:18px;flex:0 0 auto;overflow:visible;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
  .theme-symbol .moon-star{fill:currentColor;stroke:none}
  .appearance-panel{display:grid;position:absolute;top:var(--theme-options-top,calc(100% + 6px));bottom:var(--theme-options-bottom,auto);right:var(--appearance-right,0);left:var(--appearance-left,auto);z-index:100;box-sizing:border-box;width:min(var(--appearance-width,248px),calc(100vw - 32px));min-width:0;gap:12px;padding:10px;border:1px solid var(--border-strong);border-radius:var(--radius-lg);background:var(--theme-options-surface);box-shadow:var(--floating-shadow);white-space:normal}
  .theme-options{display:grid;gap:2px;background:var(--theme-options-surface)}
  .appearance-field{display:grid;gap:6px;font:600 var(--text-xs) var(--font-sans);color:var(--text)}
  .appearance-field select{width:100%;min-height:44px}
  .appearance-effects{display:flex;align-items:center;gap:8px;min-height:44px;color:var(--text);font:600 var(--text-xs) var(--font-sans)}
  .appearance-effects input{flex:0 0 auto;width:18px;height:18px}
  .theme-option{display:inline-flex;width:100%;min-height:44px;align-items:center;justify-content:flex-start;gap:8px;padding:0 6px;border:0;border-radius:4px;background:transparent;color:var(--text);font:650 var(--text-xs) var(--font-sans)}
  .theme-option:hover,.theme-option:focus-visible,.theme-option.selected{background:rgb(var(--accent-rgb) / .11);color:var(--accent)}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
  @media(max-width:440px){.theme-symbol{width:16px;height:16px}}
</style>
