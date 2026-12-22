<script lang="ts">
  import { onMount } from 'svelte';
  import { decodeArtifactPng } from '#lib/artifact-preview.ts';
  import type { ImageChangeTile } from '../../../../packages/comparison/image-change.mts';
  import type { ImageRegion } from '../../../../packages/evidence/image-regions.mts';

  let { left, right, tile, masks, ordinal }: {
    left: Blob; right: Blob; tile: ImageChangeTile; masks: readonly ImageRegion[]; ordinal: number;
  } = $props();
  let before = $state<HTMLCanvasElement>(), after = $state<HTMLCanvasElement>();
  let previewState = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let side = $state<'before' | 'after'>('before');
  const exclusions = $derived(masks.filter(mask => tile.x < mask.x + mask.width && mask.x < tile.x + tile.width
    && tile.y < mask.y + mask.height && mask.y < tile.y + tile.height));

  async function paint(canvas: HTMLCanvasElement, file: Blob, signal: AbortSignal) {
    const context = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' });
    if (!context) throw new Error('Image preview unavailable.');
    const bitmap = await decodeArtifactPng(file, signal);
    try {
      signal.throwIfAborted();
      const { x, y, width, height } = tile;
      context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
      // Clip to the crop. An exclusion is not a redaction of the original.
      context.fillStyle = '#767676';
      for (const mask of exclusions) context.fillRect(mask.x - x, mask.y - y, mask.width, mask.height);
    } finally { bitmap.close(); }
  }

  // The parent keys this preview by the verified comparison and selected tile.
  onMount(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        if (!before || !after) throw new Error('Image preview unavailable.');
        await paint(before, left, controller.signal);
        await paint(after, right, controller.signal);
        if (!controller.signal.aborted) previewState = 'ready';
      } catch { if (!controller.signal.aborted) previewState = 'unavailable'; }
    })();
    return () => controller.abort();
  });
</script>

<section class="region-preview" aria-label={`Image comparison region ${ordinal}`} aria-busy={previewState === 'loading'}
  style:--preview-width={`${Math.max(48, Math.min(288, tile.width * 4))}px`}>
  <p><strong>Region {ordinal}</strong> · Left {tile.x}, top {tile.y} · {tile.width} × {tile.height} px</p>
  {#if previewState !== 'ready'}<p role="status">{previewState === 'loading' ? 'Opening the same region in both images…' : 'The cropped images could not be displayed. The comparison results are unchanged.'}</p>{/if}
  {#if previewState === 'ready'}
    <div class="switch" role="group" aria-label="Choose an image for this region">
      <button type="button" class="btn small" aria-pressed={side === 'before'} onclick={() => { side = 'before'; }}>Before</button>
      <button type="button" class="btn small" aria-pressed={side === 'after'} onclick={() => { side = 'after'; }}>After</button>
    </div>
    {#if exclusions.length}<p>Excluded pixels are covered in this preview. Original files are unchanged.</p>{/if}
  {/if}
  <div class="crops" hidden={previewState !== 'ready'}>
    <figure class={{ 'not-selected': side !== 'before' }}>
      <figcaption>Before · first selected image</figcaption>
      <div role="img" aria-label={`Before image, region ${ordinal}`}><canvas bind:this={before} width={tile.width} height={tile.height} aria-hidden="true"></canvas></div>
    </figure>
    <figure class={{ 'not-selected': side !== 'after' }}>
      <figcaption>After · second selected image</figcaption>
      <div role="img" aria-label={`After image, region ${ordinal}`}><canvas bind:this={after} width={tile.width} height={tile.height} aria-hidden="true"></canvas></div>
    </figure>
  </div>
</section>

<style>
  .region-preview { display: grid; gap: .5rem; border: 1px solid var(--border); border-radius: var(--radius-sm); padding: .75rem; min-width: 0; }
  p, figure { margin: 0; min-width: 0; }
  figcaption, p { font-size: var(--text-xs); overflow-wrap: anywhere; }
  .crops:not([hidden]) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .65rem; }
  canvas { display: block; margin-top: .35rem; width: min(100%, var(--preview-width, 18rem)); max-height: 14rem; object-fit: contain; image-rendering: pixelated; }
  .switch { display: none; }
  @media print { .region-preview { display: none; } }
  @media (max-width: 640px) {
    .crops:not([hidden]) { grid-template-columns: minmax(0, 1fr); }
    .crops .not-selected { display: none; }
    .switch { display: flex; flex-wrap: wrap; gap: .5rem; }
    button[aria-pressed='true'] { color: var(--text); border-color: var(--focus); font-weight: 700; }
  }
</style>
