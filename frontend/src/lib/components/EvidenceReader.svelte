<script lang="ts">
  import { tick } from 'svelte';
  let { text, title }: { text: string; title: string } = $props();
  let term = $state('');
  let index = $state(0);
  let copied = $state('');
  let viewport: HTMLDivElement;
  let wrap = $state(true);
  // Highlight one match at a time; a short common term must not create
  // thousands of DOM elements. Indices always refer to the original string.
  const hits = $derived.by(() => {
    const offsets: number[] = [];
    if (term) {
      for (
        let pos = text.indexOf(term);
        pos !== -1 && offsets.length < 501;
        pos = text.indexOf(term, pos + term.length)
      )
        offsets.push(pos);
    }
    return offsets;
  });
  const count = $derived(Math.min(500, hits.length));
  const offset = $derived(hits[index] ?? -1);
  async function locate(direction = 0) {
    index = direction && count ? (index + direction + count) % count : 0;
    await tick();
    const mark = viewport?.querySelector('mark');
    if (!mark) return;
    const box = mark.getBoundingClientRect();
    const frame = viewport.getBoundingClientRect();
    viewport.scrollBy({
      top: box.top - frame.top - frame.height / 2,
      left: box.left - frame.left - frame.width / 2,
      behavior: 'instant',
    });
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      copied = 'Response copied.';
    } catch {
      copied = 'Copy unavailable. Select the response to copy it manually.';
    }
  }
</script>
<div class="response-reader">
  <div class="controls">
    <input
      type="search"
      aria-label="Find exact text in response"
      placeholder="Find exact text"
      autocomplete="off"
      maxlength="160"
      spellcheck="false"
      bind:value={term}
      oninput={() => {
        void tick().then(() => locate());
      }}
      onkeydown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          void locate(event.shiftKey ? -1 : 1);
        }
      }}
    />
    <span role="status"
      >{term
        ? count
          ? index + 1 + ' of ' + count + (hits.length > 500 ? '+' : '')
          : 'No matches'
        : ''}</span
    >
    {#if term}<button class="btn" type="button" disabled={!count} onclick={() => locate(-1)}
        >Previous</button
      >
      <button class="btn" type="button" disabled={!count} onclick={() => locate(1)}>Next</button
      >{/if}
    <button type="button" class="btn" aria-pressed={wrap} onclick={() => (wrap = !wrap)}
      >Wrap lines</button
    >
    <button type="button" class="btn" onclick={copy}>Copy JSON</button>
    <span role="status">{copied}</span>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (The scrollable JSON region is keyboard navigable.) -->
  <div
    class="raw-response-scroll"
    aria-labelledby={title}
    tabindex="0"
    role="group"
    bind:this={viewport}
  >
    <pre class={{ wrap }}
      >{#if offset === -1}{text}{:else}{text.slice(0, offset)}<mark>{term}</mark>{text.slice(
          offset + term.length,
        )}{/if}</pre
    >
  </div>
</div>
<style>
  .response-reader {
    min-width: 0;
    max-width: 100%;
    border-block: 1px solid var(--border);
  }
  .controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    padding-block: 10px;
    gap: 6px 10px;
  }
  input {
    flex: 1 1 14rem;
    min-width: 0;
    width: auto;
    min-height: 42px;
    font-size: 1rem;
  }
  span {
    color: var(--muted);
    font-size: 0.84rem;
    font-variant-numeric: tabular-nums;
  }
  span:empty {
    display: none;
  }
  button {
    min-height: 42px;
    padding-inline: 12px;
    font-size: 0.86rem;
  }
  button[aria-pressed='true'] {
    border-color: var(--interface-accent);
    color: var(--interface-accent);
  }
  .raw-response-scroll {
    overflow: auto;
    max-height: 62dvh;
    background: var(--panel);
  }
  .raw-response-scroll:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  pre {
    margin: 0;
    max-height: none;
    max-width: none;
    width: max-content;
    min-width: 100%;
    font: 400 0.82rem/1.65 var(--mono);
    padding: 12px;
    overflow: visible;
    white-space: pre;
  }
  pre.wrap {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    width: 100%;
  }
  mark {
    color: var(--bg);
    background: var(--text);
  }
  @media print {
    .controls {
      display: none;
    }
    .raw-response-scroll {
      max-height: none;
      overflow: visible;
    }
    pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      width: 100%;
    }
    mark {
      background: none;
      color: inherit;
    }
  }
</style>
