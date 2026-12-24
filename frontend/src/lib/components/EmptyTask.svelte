<script lang="ts">
  import type { Snippet } from 'svelte';
  let { title, detail, children }: { title:string; detail:string; children:Snippet } = $props();
</script>

<div class="empty-task">
  <h3>{title}</h3>
  <p>{detail}</p>
  {@render children()}
</div>

<style>
  .empty-task { display:grid;justify-items:start;gap:8px;padding:16px 0;min-width:0;border-block:1px solid var(--border) }
  h3,p { margin:0;overflow-wrap:anywhere }
  h3 { font-size:var(--text-md,1rem) }
  p { color:var(--muted);font-size:var(--text-sm);line-height:1.6;max-width:65ch }
</style>
