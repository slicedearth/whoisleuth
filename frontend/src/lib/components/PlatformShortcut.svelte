<script lang="ts">
  import { onMount } from 'svelte';
  import CommandKey from './CommandKey.svelte';

  let { keyName }: { keyName: string } = $props();
  let apple = $state(false);

  onMount(() => {
    const hints = (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData;
    apple = /^(Mac|iPad|iPhone|iPod|iOS)/i.test(hints?.platform || navigator.platform);
  });
</script>

<span class="keys"
  >{#if apple}<CommandKey />{:else}Ctrl{/if}<span>+</span>{keyName}</span
>

<style>
  .keys {
    display: inline-flex;
    align-items: center;
    gap: 0.18em;
    white-space: nowrap;
  }
  .keys > span {
    font-weight: 400;
  }
</style>
