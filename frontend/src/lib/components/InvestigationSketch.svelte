<script lang="ts">
  let { scene = 'search' }: { scene?: 'search' | 'compare' | 'timeline' | 'records' } = $props();
</script>

<svg viewBox="0 0 100 56" aria-hidden="true" focusable="false">
  <path class="guide" d="M4 17h92M4 38h92M22 3v50M77 3v50" />
  {#if scene === 'search'}
    <rect class="paper" x="13" y="7" width="64" height="40" rx="5" />
    <path d="M13 18h64M21 12.5h2m5 0h2M22 27h22m-22 8h14" />
    <circle class="lens" cx="64" cy="31" r="14" />
    <path class="detail" d="m74 41 11 11M59 31h10m-5-5v10" />
  {:else if scene === 'compare'}
    {#each [8, 32] as y}
      <rect class="paper" x="10" {y} width="80" height="16" rx="4" />
      <path d={`M18 ${y + 8}h24m20 0h19`} />
    {/each}
    <path class="detail" d="M52 12v8m-4-4h8m-8 24h8" />
    <path class="guide" d="M52 24v8" />
  {:else if scene === 'timeline'}
    <path d="M9 35h25l14-17h18l13 17h12" />
    <circle class="paper" cx="21" cy="35" r="5" />
    <circle class="lens" cx="57" cy="18" r="8" />
    <path class="detail" d="M57 14v4l3 2" />
    <circle class="paper" cx="81" cy="35" r="5" />
  {:else}
    <rect class="paper" x="18" y="6" width="52" height="35" rx="4" />
    <rect class="paper" x="29" y="15" width="52" height="35" rx="4" />
    <path d="M38 26h19m-19 8h31m-31 8h14" />
    <path class="detail" d="m67 24 3 3 7-8" />
  {/if}
</svg>

<style>
  svg{display:block;width:5.5rem;max-width:100%;height:auto;fill:none;stroke:var(--accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  .guide{stroke:var(--border-strong);stroke-width:1;stroke-dasharray:2 5;opacity:.6}
  .paper,.lens{fill:var(--panel)}
  .lens,.detail{stroke:var(--brand-mark-secondary);stroke-width:2.6}
</style>
