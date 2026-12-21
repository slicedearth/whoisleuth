<script lang="ts">
  import StatusMark from './StatusMark.svelte';
  let { expanded }: { expanded?: boolean } = $props();
</script>

<span class="toggle-icon" class:expanded class:native={expanded === undefined} aria-hidden="true">
  <StatusMark name="disclosure" size={17} />
</span>

<style>
  .toggle-icon{display:inline-flex;flex:none;align-items:center;vertical-align:middle;color:var(--interface-accent)}
  .expanded, :global(details[open] > summary) .native{transform:rotate(90deg)}
</style>
