<script lang="ts">
  let { scene = 'search' }: { scene?: 'search' | 'compare' | 'timeline' | 'records' | 'message' | 'terminal' | 'connections' } = $props();
</script>

<svg viewBox="0 0 100 56" aria-hidden="true" focusable="false" data-sketch={scene}>
  {#if scene === 'search'}
    <rect class="paper" x="12" y="6" width="66" height="40" rx="5" />
    <path d="M12 17h66M20 11.5h2m5 0h2M21 26h23m-23 9h15" />
    <circle class="lens" cx="66" cy="30" r="14" />
    <path class="detail" d="m76 40 11 11M61 30h10m-5-5v10" />
  {:else if scene === 'compare'}
    <rect class="paper" x="12" y="5" width="76" height="46" rx="5" />
    <path d="M22 18h21m22 0h13M22 38h21m22 0h13"/>
    <circle cx="54" cy="18" r="6"/>
    <circle class="lens" cx="54" cy="38" r="6"/>
    <path class="detail" d="m50 42 8-8"/>
  {:else if scene === 'timeline'}
    <rect class="paper" x="12" y="6" width="76" height="44" rx="5" />
    <path d="M24 36h8l10-14h16l10 14h8" />
    <circle class="paper" cx="24" cy="36" r="4" />
    <circle class="lens" cx="50" cy="22" r="10" />
    <path class="detail" d="M50 17v5l4 2" />
    <circle class="paper" cx="76" cy="36" r="4" />
  {:else if scene === 'message'}
    <rect class="paper" x="12" y="8" width="62" height="38" rx="5" />
    <path d="M14 10l29 21 29-21M14 44l21-19m16 0 11 10" />
    <circle class="lens" cx="74" cy="35" r="14"/>
    <path class="detail" d="M68 35h12m-5-5 5 5-5 5"/>
  {:else if scene === 'terminal'}
    <rect class="paper" x="12" y="6" width="76" height="44" rx="5"/>
    <path d="M12 17h76M20 12h2m5 0h2M22 26l7 6-7 6"/>
    <path class="detail" d="M37 38h19"/>
  {:else if scene === 'connections'}
    <path d="M30 28h20m0-14v28m0-28h23M50 42h23"/>
    <circle class="lens" cx="21" cy="28" r="9"/>
    <rect class="paper" x="70" y="6" width="16" height="16" rx="4"/>
    <circle class="paper" cx="78" cy="42" r="8"/>
    <path class="detail" d="m74 42 3 3 5-6"/>
  {:else}
    <rect class="paper" x="13" y="6" width="60" height="35" rx="5" />
    <rect class="paper" x="27" y="15" width="60" height="35" rx="5" />
    <path d="M37 26h22m-22 8h38m-38 8h18" />
    <path class="detail" d="m68 24 3 3 7-8" />
  {/if}
</svg>

<style>
  svg{display:block;width:5.5rem;max-width:100%;height:auto;fill:none;stroke:var(--accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  path,rect,circle{vector-effect:non-scaling-stroke;stroke-width:1.5}
  .paper{fill:var(--panel)}
  .lens{fill:color-mix(in srgb,var(--brand-mark-secondary) 6%,var(--panel))}
  .lens,.detail{stroke:var(--brand-mark-secondary);stroke-width:2}
  @media(forced-colors:active){svg,.lens,.detail{stroke:CanvasText}.paper,.lens{fill:Canvas}}
</style>
