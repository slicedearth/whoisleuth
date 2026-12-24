<script lang="ts">
  import { onDestroy, type Component } from 'svelte';
  let { value, label = 'Copy', description = label, manualText: ManualText }: {
    value: string;
    label?: string;
    description?: string;
    manualText?: Component<{ value: string }>;
  } = $props();
  let state = $state<'idle' | 'copied' | 'failed'>('idle');
  const visibleLabel = $derived(state === 'copied' ? 'Copied' : label);
  const context = $derived(description === label ? '' : description.startsWith(`${label} `)
    ? description.slice(label.length) : ` — ${description}`);
  let generation = 0;
  $effect(() => { value; generation++; state = 'idle'; });
  onDestroy(() => { generation++; });
  function selectCommand(element: HTMLElement) {
    window.getSelection()?.selectAllChildren(element);
  }

  async function copy() {
    const selected = value, request = ++generation;
    try {
      await navigator.clipboard.writeText(selected);
      if (request === generation && value === selected) state = 'copied';
    } catch {
      if (request === generation && value === selected) state = 'failed';
    }
  }
</script>

<span class={['copy-control', { manual: ManualText && state === 'failed' }]}>
  <button class="btn" type="button" onclick={() => void copy()}>{visibleLabel}<span class="sr-only">{context}</span></button>
  <span class={{ 'sr-only': state !== 'failed' }} aria-live="polite">{state === 'copied' ? `${description}: copied.` : state === 'failed' ? 'Clipboard unavailable. Select the value below to copy it.' : ''}</span>
  {#if state === 'failed'}
    {#if ManualText}
      <span class="copy-fallback" role="textbox" aria-readonly="true" aria-label={`${description} manually`} tabindex="0"
        onfocus={event => selectCommand(event.currentTarget)}
        onkeydown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
            event.preventDefault();
            selectCommand(event.currentTarget);
          }
        }}><ManualText {value} /></span>
    {:else}
      <code class="copy-fallback">{value}</code>
    {/if}
  {/if}
</span>

<style>
  .copy-control{display:inline-grid;min-width:0;max-width:100%;justify-self:start;justify-items:start;vertical-align:middle}
  button{min-height:44px;max-width:100%;padding:7px 6px;border-color:transparent;background:transparent;color:var(--accent);font:600 var(--text-xs)/1.4 var(--font-sans);white-space:normal;overflow-wrap:anywhere}
  .copy-fallback{display:block;min-width:0;max-width:100%;overflow-wrap:anywhere;white-space:pre-wrap;user-select:all;font-size:var(--text-xs)}
  .manual{width:100%;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;padding:8px;box-sizing:border-box;font:500 var(--text-xs)/1.45 var(--font-sans)}
  .manual button{grid-column:2;grid-row:1}
  .manual .copy-fallback{grid-column:1/-1;box-sizing:border-box;width:100%;padding:8px;line-height:1.55;cursor:text;font-family:var(--mono);color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm)}
  .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  @media print{.copy-control{display:none}}
</style>
