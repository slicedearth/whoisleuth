<script lang="ts">
  import { reviewAssociations } from '#lib/analysis/app-associations.ts';
  import { exampleAssociations } from '#lib/analysis/app-associations-example.ts';
  import LocalInventory from './LocalInventory.svelte';
  import './decision-review.css';
  let review = $state.raw<ReturnType<typeof reviewAssociations> | null>(null);
</script>

<div class="decision-review">
  <h3>Which app versions are still listed?</h3>
  <p>Compare one HTTPS host with selected manifest hosts, signing certificate digests and asset links. For universal links include the app entitlements, the site’s applinks section and one literal path. For a passkey include the related origins at the relying party.</p>
  <LocalInventory label="App and site declarations" sample={exampleAssociations} filename="app-associations.json"
    accept={value => { review = reviewAssociations(value); }} clear={() => { review = null; }} />
  {#if review}
    <h4>{review.host}{review.path}</h4>
    {#each review.android as item}
      <article><strong>Android · {item.name} · {item.release}</strong><p>{item.result}</p>
        {#if item.signer}<small>Certificate SHA-256 · {item.signer}</small>{/if}</article>
    {:else}<p>No Android release supplied.</p>{/each}
    {#each review.apple as item}
      <article><strong>Apple · {item.name} · {item.release}</strong><p>{item.result}</p></article>
    {:else}<p>No Apple release supplied.</p>{/each}
    <article><strong>Passkeys</strong><p>{review.passkey}</p></article>
    <p class="subtle">Checks exact host entries, not wildcard entitlements. A declaration cannot show which app opens on a device or whether sign-in works.</p>
  {/if}
</div>
