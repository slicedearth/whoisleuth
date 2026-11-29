<script lang="ts">
  import StatusMark from './StatusMark.svelte';
  let { expanded }: { expanded?: boolean } = $props();
</script>

{#if expanded === undefined}
  <span class="native-toggle"><StatusMark name="plus" size={17} circled /></span>
{:else}
  <StatusMark name={expanded ? 'minus' : 'plus'} size={17} circled className={expanded ? 'toggle-icon expanded' : 'toggle-icon'} />
{/if}

<style>
  .native-toggle{display:block;flex:none}
  :global(details[open] > summary) .native-toggle :global([data-plus-stroke]){display:none}
</style>
