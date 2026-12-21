<script lang="ts">
  let { value }: { value: string } = $props();
  const segments = $derived(value.match(/\s+|\S+/gu) ?? []);
</script>

{#each segments as segment}{#if /^\s/u.test(segment)}{segment}{:else}<span>{segment}</span>{/if}{/each}

<style>
  span { display:inline-block; max-width:100%; vertical-align:top; white-space:normal; overflow-wrap:anywhere; }
</style>
