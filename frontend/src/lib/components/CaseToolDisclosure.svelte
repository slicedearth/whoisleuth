<script lang="ts">
  import type { Snippet } from 'svelte';

  let { kind, label, children }: {
    kind: 'rehearsal' | 'identity' | 'outcome' | 'sharing' | 'fields';
    label: string;
    children: Snippet<[HTMLElement]>;
  } = $props();

  // Keep drafts on collapse. The enclosing workspace is keyed by Case.
  let opened = $state(false);
  let summary = $state<HTMLElement>();
</script>

<details class={kind} ontoggle={event => { if (event.currentTarget.open) opened = true; }}>
  <summary bind:this={summary}>{label}</summary>
  {#if opened && summary}{@render children(summary)}{/if}
</details>

<style>
  details { min-width: 0; }
  summary { cursor: pointer; min-height: 32px; padding-block: 6px; }
  .identity { border-block: 1px solid var(--border); padding-block: 12px; }
</style>
