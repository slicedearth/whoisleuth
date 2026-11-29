<script lang="ts">
  import { BRAND_WORDMARK_VIEWBOX, BRAND_WORDMARK_PRIMARY, BRAND_WORDMARK_SECONDARY } from '#lib/brand-identity.ts';
</script>

<span class="wordmark"><span class="sr-only">WHOISleuth</span><svg viewBox={BRAND_WORDMARK_VIEWBOX} aria-hidden="true" focusable="false"><path class="primary" d={BRAND_WORDMARK_PRIMARY}/><path class="secondary" d={BRAND_WORDMARK_SECONDARY}/></svg></span>

<style>
  /* Cap height is 0.889em, as before. Width = 0.889em × 546.77 / 69.8 (outline width over cap height).
     The handle drops 22.83 units below the baseline; the negative margin keeps it out of the layout box,
     so the wordmark centres against neighbouring text by its capitals and the handle hangs below. */
  .wordmark{display:inline-block;width:6.964em;max-width:100%;margin-bottom:-0.2908em;line-height:1;vertical-align:middle}
  svg{display:block;width:100%;height:auto;overflow:visible}
  .primary{fill:var(--brand-mark-primary)}
  .secondary{fill:var(--brand-mark-secondary)}
</style>
