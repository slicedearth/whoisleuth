<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    eyebrow,
    title,
    description,
    children,
  }: {
    eyebrow: string;
    title: string;
    description?: string | undefined;
    children?: Snippet;
  } = $props();
</script>

<section class="heading">
  <div>
    <p class="eyebrow">{eyebrow}</p>
    <h1>{title}</h1>
    {#if description}<p>{description}</p>{/if}
  </div>
  {#if children}{@render children()}{/if}
</section>
