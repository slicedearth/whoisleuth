<script lang="ts">
  import ResourceLink, { type ResourceTopic } from './ResourceLink.svelte';
  import type { Snippet } from 'svelte';

  let {
    eyebrow,
    title,
    guide,
    description,
    children,
  }: {
    eyebrow: string;
    title: string;
    guide?: ResourceTopic | undefined;
    description?: string | undefined;
    children?: Snippet;
  } = $props();
</script>

<section class="heading">
  <div>
    <p class="sr-only">{eyebrow}</p>
    <div class="heading-row"><h1>{title}</h1>{#if guide}<ResourceLink topic={guide} />{/if}</div>
    {#if description}<p>{description}</p>{/if}
  </div>
  {#if children}{@render children()}{/if}
</section>
<style>
  .heading-row{display:flex;align-items:center;flex-wrap:wrap;gap:0 20px}
  .heading-row h1{margin:0}
</style>
