<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { BrandProfile } from '#lib/brand-profiles.ts';

  let { profile, note, children }: {
    profile: Pick<BrandProfile, 'name' | 'officialDomains' | 'approvedPartnerDomains' | 'allowlistedDomains' | 'tlds'>;
    note: string;
    children?: Snippet;
  } = $props();

  const SHOWN = 3;
  const lists = $derived([
    { label: 'Official', values: profile.officialDomains },
    { label: 'Partners', values: profile.approvedPartnerDomains },
    { label: 'Allowlisted', values: profile.allowlistedDomains },
    { label: 'Preferred TLDs', values: profile.tlds.map(tld => `.${tld}`) },
  ]);
</script>

<section class="brand-scope" aria-label="Active Brand Profile">
  <p class="scope-name"><span>Active profile</span> <strong>{profile.name}</strong></p>
  <dl>
    {#each lists as list (list.label)}
      <div class={{ none: !list.values.length }}>
        <dt>{list.label}</dt>
        <dd>{#if list.values.length}<span class="values">{list.values.slice(0, SHOWN).join(', ')}</span>{#if list.values.length > SHOWN}{' '}<span>and {list.values.length - SHOWN} more</span>{/if}{:else}None{/if}</dd>
      </div>
    {/each}
  </dl>
  <p class="scope-note">{note}</p>
  {#if children}<div class="scope-actions">{@render children()}</div>{/if}
</section>

<style>
  .brand-scope{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 18px;min-width:0;margin:0 0 16px;padding:12px 0 12px 14px;border-inline-start:3px solid var(--interface-accent)}
  .brand-scope>:not(.scope-actions){grid-column:1}
  .scope-name{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;margin:0;min-width:0}
  .scope-name span,dt,.scope-note{color:var(--muted);font-size:var(--text-xs)}
  .scope-name strong{min-width:0;color:var(--text);font:700 var(--text-lg)/1.3 var(--font-heading);overflow-wrap:anywhere}
  dl{display:flex;flex-wrap:wrap;gap:4px 22px;margin:0;min-width:0}
  dl>div{display:flex;flex-wrap:wrap;gap:0 8px;align-items:baseline;min-width:0;max-width:100%}
  dd{min-width:0;margin:0;color:var(--text);font-size:var(--text-sm);overflow-wrap:anywhere}
  .values{font-family:var(--mono)}
  .none dd{color:var(--muted)}
  .scope-note{margin:0;line-height:1.5}
  .scope-actions{grid-column:2;grid-row:1/span 3;align-self:center}
  @media(max-width:700px){
    .brand-scope{grid-template-columns:minmax(0,1fr)}
    .scope-actions{grid-column:1;grid-row:auto}
    dl{display:grid;gap:3px}
    dl>div{display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
  }
</style>
