<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import type MessageIntakeForm from './MessageIntakeForm.svelte';
  import DeferredSurface from './DeferredSurface.svelte';

  let { anchorId, ...props }: Omit<ComponentProps<typeof MessageIntakeForm>, 'intakeOpen'> & { anchorId?: string } = $props();
  const load = () => import('./MessageIntakeForm.svelte');
  let opened = $state(false), intakeOpen = $state(false);
</script>

<details id={anchorId} class="intake" ontoggle={event => { intakeOpen = event.currentTarget.open; if (intakeOpen) opened = true; }}>
  <summary>Review a message, link or selected file</summary>
  {#if opened}
    <DeferredSurface {load} props={{ ...props, intakeOpen }} loadingLabel="Opening local intake…" unavailableLabel="Local intake could not be opened." />
  {/if}
</details>

<style>
  .intake{min-width:0;border-block:1px solid var(--border);padding-block:12px}
  summary{cursor:pointer;min-height:32px;padding-block:4px;line-height:1.5}
  summary:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
</style>
