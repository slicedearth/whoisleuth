<script lang="ts">
  // The adjacent text always supplies the exact counts and their scope.
  let { complete, total }: { complete: number; total: number } = $props();
</script>

{#if Number.isSafeInteger(total) && Number.isSafeInteger(complete) && total > 0 && complete >= 0 && complete <= total}
  <span class={['coverage-track', { continuous: total > 12 }]} aria-hidden="true">
    {#if total <= 12}
      {#each Array(total) as _, index}
        <span class={{ filled: index < complete }}></span>
      {/each}
    {:else}
      <span class="filled" style:width={`${100 * complete / total}%`}></span>
    {/if}
  </span>
{/if}

<style>
  .coverage-track{display:flex;gap:3px;max-width:12rem;width:100%;margin-block:5px}
  .coverage-track>span{height:5px;flex:1;min-width:0;background:var(--border-strong);border-radius:3px}
  .coverage-track .filled{background:var(--interface-accent)}
  .coverage-track.continuous{background:var(--border-strong);border-radius:3px}
  .continuous>span{flex:none}
  @media(forced-colors:active),print{.coverage-track{display:none}}
</style>
