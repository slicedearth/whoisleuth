<script lang="ts">
  import { onMount, setContext } from 'svelte';
  import { COMMAND_SHELL, type ShellPreference } from '#lib/command-shell.ts';
  import { observeThemePreference } from '#lib/theme.ts';
  import '../app.css';
  import '../workbench.css';
  import '../desk.css';

  let { children } = $props();
  // Shared within this page session only. A new document gets fresh state.
  const shell = $state<ShellPreference>({ value: 'posix' });
  setContext(COMMAND_SHELL, shell);
  onMount(() => observeThemePreference(() => {}));
</script>

{@render children()}

<style>
  :global(button),:global(a),:global(input),:global(select),:global(textarea),:global(summary){outline-offset:3px}
  :global(:focus-visible){outline:2px solid var(--accent)}
  :global(button:disabled){cursor:not-allowed;opacity:.58}
  @media(prefers-reduced-motion:reduce){
    :global(html){scroll-behavior:auto}
    :global(*),:global(*::before),:global(*::after){scroll-behavior:auto!important;transition-duration:0s!important;animation-duration:.01ms!important;animation-iteration-count:1!important}
  }
</style>
