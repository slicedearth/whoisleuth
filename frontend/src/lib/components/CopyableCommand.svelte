<script lang="ts">
  import CommandTokens from './CommandTokens.svelte';
  import CopyButton from './CopyButton.svelte';

  let {
    command,
    label = 'command',
    compact = false,
    showCopy = true,
  }: {
    command: string;
    label?: string;
    compact?: boolean;
    showCopy?: boolean;
  } = $props();
</script>

<div class="copyable-command" class:compact class:without-copy={!showCopy}>
  <code><CommandTokens value={command} /></code>
  {#if showCopy}<CopyButton manualText={CommandTokens} value={command} description={`Copy ${label}`} />{/if}
</div>

<style>
  .copyable-command{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:stretch;overflow:hidden;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg)}
  code{display:block;min-width:0;padding:13px 14px;color:var(--accent);font-size:var(--text-xs);line-height:1.55;overflow-wrap:anywhere;white-space:pre-wrap}
  .without-copy{grid-template-columns:minmax(0,1fr)}
  .copyable-command:has(:global(.manual)){grid-template-columns:minmax(0,1fr)}
  .copyable-command:has(:global(.manual)) code{display:none}
  .copyable-command :global(.copy-control.manual){border:0}
  .copyable-command :global(.copy-control){min-width:72px;border-left:1px solid var(--border)}
  .copyable-command :global(.copy-control button){height:100%;border:0;border-radius:0;background:var(--panel-raised)}
  .compact code{padding:10px 11px;font-size:var(--text-2xs)}
  /* Narrow screens give the command the full width and keep the copy action
     as a right-aligned footer across the whole block. */
  @media(max-width:460px){
    .copyable-command{grid-template-columns:1fr}
    .copyable-command :global(.copy-control){justify-self:stretch;border-top:1px solid var(--border);border-left:0;background:var(--panel-raised)}
    .copyable-command :global(.copy-control button){justify-self:end;padding-inline:14px}
  }
</style>
