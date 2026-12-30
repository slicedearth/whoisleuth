<script lang="ts">
  import type { PublicInputRoute } from '#lib/public-guide.ts';
  import IntelligenceIcon from './IntelligenceIcon.svelte';

  let { inputs }: { inputs: readonly PublicInputRoute[] } = $props();
</script>

<ul class="inputs">
  {#each inputs as input (input.id)}
    <li>
      <a href={input.href}>
        <IntelligenceIcon name={input.icon} size={22} />
        <div>
          <h2>{input.name}</h2>
          <p>{input.boundary}</p>
        </div>
      </a>
    </li>
  {/each}
</ul>

<style>
  .inputs {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 17.5rem), 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li { display: grid; min-width: 0; }
  a {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 12px;
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--interface-accent);
    background: var(--panel);
    text-decoration: none;
    overflow-wrap: anywhere;
  }
  h2 {
    margin: 0;
    font: 680 var(--text-md)/1.4 var(--font-sans);
    color: inherit;
    text-decoration: underline;
    text-underline-offset: .18em;
    text-decoration-color: color-mix(in srgb, currentColor 48%, transparent);
  }
  p { margin: 4px 0 0; color: var(--muted); font-size: var(--text-sm); line-height: 1.45; }
  a:is(:hover, :focus-visible) { border-color: currentColor; }
  a:is(:hover, :focus-visible) h2 { text-decoration-color: currentColor; }
  @media (max-width: 520px) {
    .inputs { gap: 8px; }
    a { padding: 12px; }
  }
  @media print { li { break-inside: avoid; } }
</style>
