<script lang="ts">
  import { BRAND_MARK_VIEWBOX, BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY } from '#lib/brand-identity.ts';
</script>

<svg class="brand-mark" viewBox={BRAND_MARK_VIEWBOX} aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
  <path data-brand-tone="primary" class="primary" d={BRAND_MARK_PRIMARY} />
  <path data-brand-tone="secondary" class="secondary" d={BRAND_MARK_SECONDARY} />
</svg>

<style>
  .brand-mark{display:block;width:100%;height:100%;overflow:visible}
  .primary{fill:var(--brand-mark-primary)}
  .secondary{fill:var(--brand-mark-secondary)}
</style>
