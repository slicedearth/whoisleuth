<script lang="ts">
  import DomainReading from '#lib/components/DomainReading.svelte';
  import { discoveryFamilyPreviews, FAMILY_PREVIEW_REFERENCE, type KeyboardLayoutId } from '#lib/analysis/discovery-family-preview.ts';

  let { families, keyboardLayout, hasResults }: {
    families: readonly string[];
    keyboardLayout: KeyboardLayoutId;
    hasResults: boolean;
  } = $props();

  const previews = $derived(discoveryFamilyPreviews(families, keyboardLayout));
  // The examples explain a run before it happens. Afterwards the results matter more.
  let chosen = $state<boolean | null>(null);
  const open = $derived(chosen ?? !hasResults);
</script>

{#if previews.length}
  <details class="family-preview" {open} ontoggle={event => { if (event.currentTarget.open !== open) chosen = event.currentTarget.open; }}>
    <summary>One example from each family <span>({previews.length})</span></summary>
    {#if open}
      <p>Fictional examples based on <strong>{FAMILY_PREVIEW_REFERENCE}</strong>. They are not made from your input or added to the results.</p>
      <dl>
        {#each previews as preview (preview.id)}
          <div data-family={preview.id}>
            <dt>{preview.label}</dt>
            <dd>
              {#if preview.ending}<code>{preview.ending.from}</code> becomes <code><mark class="value-change">{preview.ending.to}</mark></code>
              {:else if preview.unicode}<bdi dir="ltr">{preview.unicode}</bdi><small>Written as {preview.domain}</small>
              {:else if preview.domain}<DomainReading name={preview.domain} compare={preview.reference} highlightTld={preview.id === 'tld_substitution'} />{/if}
              {#if preview.requirement}<small>{preview.requirement}</small>{/if}
            </dd>
          </div>
        {/each}
      </dl>
    {/if}
  </details>
{/if}

<style>
  .family-preview{container-type:inline-size;margin-top:12px;padding:11px 12px;border:1px solid var(--border);border-radius:var(--radius-md)}
  summary{color:var(--text);cursor:pointer;font:700 var(--text-xs) var(--font-sans)}
  summary span{color:var(--muted);font-variant-numeric:tabular-nums}
  p{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  p strong,bdi,code{overflow-wrap:anywhere;font-family:var(--mono)}
  dl{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:0 20px;margin:8px 0 0}
  dl>div{min-width:0;padding:8px 0;border-top:1px solid var(--border)}
  dt{color:var(--muted);font-size:var(--text-2xs)}
  dd{min-width:0;margin:3px 0 0;color:var(--text);font-size:var(--text-sm);overflow-wrap:anywhere}
  small{display:block;margin-top:2px;color:var(--muted);font-size:var(--text-2xs);line-height:1.4;overflow-wrap:anywhere}
  @container(max-width:460px){dl>div{display:grid;grid-template-columns:minmax(0,.7fr) minmax(0,1fr);gap:4px 10px;align-items:baseline}dd{margin:0}}
</style>
