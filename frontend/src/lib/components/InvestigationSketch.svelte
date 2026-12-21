<script lang="ts">
  let { scene = 'search' }: { scene?: 'search' | 'compare' | 'timeline' | 'records' | 'message' | 'terminal' | 'connections' | 'inbox' } = $props();
</script>

<svg viewBox="0 0 100 56" aria-hidden="true" focusable="false" data-sketch={scene}>
  <path class="guide" d="M6 53h88M5 13h14m62 0h14"/>
  {#if scene === 'search'}
    <rect class="paper" x="12" y="6" width="66" height="40" rx="5" />
    <path d="M12 17h66M20 11.5h2m5 0h2M32 26h12m-12 9h7" />
    <circle cx="23" cy="31" r="5" />
    <path d="m24 26 2-4m-2 14 2 4"/>
    <circle class="lens" cx="66" cy="30" r="14" />
    <circle cx="66" cy="30" r="9"/>
    <path class="detail" d="m76 40 11 11M57 30h18m-9-9q-8 9 0 18q8-9 0-18"/>
  {:else if scene === 'compare'}
    <rect class="paper" x="7" y="5" width="72" height="20" rx="4" />
    <rect class="paper" x="21" y="31" width="72" height="20" rx="4" />
    <path d="M16 15h23m20 0h11M30 41h9m20 0h25M13 28v13h4m66-26h4v12" />
    <circle cx="49" cy="15" r="6"/>
    <circle class="lens" cx="49" cy="41" r="6"/>
    <path class="detail" d="m45 45 8-8M49 25v6"/>
  {:else if scene === 'timeline'}
    <rect class="paper" x="12" y="6" width="76" height="44" rx="5" />
    <path d="M24 36h8l10-14h16l10 14h8" />
    <circle class="paper" cx="24" cy="36" r="4" />
    <circle class="lens" cx="50" cy="22" r="10" />
    <path class="detail" d="M50 17v5l4 2" />
    <circle class="paper" cx="76" cy="36" r="4" />
    <path d="M20 15h9m-9 6h5m46-6h9m-5 6h5"/>
    <path class="detail" d="M38 41h24m-18-2v4m12-4v4"/>
  {:else if scene === 'message'}
    <rect class="paper" x="12" y="8" width="62" height="38" rx="5" />
    <path d="M14 10l29 21 29-21M14 44l21-19m16 0 11 10" />
    <circle class="lens" cx="74" cy="35" r="14"/>
    <path class="detail" d="m72 32 3-3a4 4 0 1 1 6 6l-3 3m-2 0-3 3a4 4 0 1 1-6-6l3-3m0 7 8-8"/>
    <path d="M5 22h14M8 29h9m-12 7h8M80 12h10m-5-5v10"/>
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
  {:else if scene === 'inbox'}
    <rect class="paper" x="23" y="6" width="54" height="32" rx="4" />
    <path d="M32 15h23m-23 8h16M23 21H17l-9 13v11q0 5 5 5h74q5 0 5-5V34l-9-13h-6"/>
    <path class="paper" d="M8 34h28l5 7h18l5-7h28v11q0 5-5 5H13q-5 0-5-5Z"/>
    <circle class="lens" cx="66" cy="18" r="7"/>
    <path class="detail" d="M66 15v4m0 2v.1"/>
  {:else}
    <rect class="paper" x="13" y="6" width="60" height="35" rx="5" />
    <rect class="paper" x="27" y="15" width="60" height="35" rx="5" />
    <path d="M37 26h22m-22 8h38m-38 8h18" />
    <path class="detail" d="m68 24 3 3 7-8" />
  {/if}
</svg>

<style>
  svg{display:block;width:5.5rem;max-width:100%;height:auto;fill:none;stroke:var(--accent);stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
  path,rect,circle{vector-effect:non-scaling-stroke;stroke-width:clamp(1px,1.65%,1.6px)}
  .paper{fill:color-mix(in srgb,var(--interface-accent) 5%,var(--panel))}
  rect.paper+rect.paper{fill:var(--panel)}
  .paper:first-of-type{fill:color-mix(in srgb,var(--interface-accent) 9%,var(--panel))}
  .guide{stroke:var(--border-strong);stroke-dasharray:2 4;stroke-width:1}
  .lens{fill:color-mix(in srgb,var(--brand-mark-secondary) 15%,var(--panel))}
  .lens,.detail{stroke:var(--brand-mark-secondary);stroke-width:clamp(1.2px,2.25%,2px)}
  @media(forced-colors:active){svg,.lens,.detail{stroke:CanvasText}.paper,.lens{fill:Canvas}}
</style>
