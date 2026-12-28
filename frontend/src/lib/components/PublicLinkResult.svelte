<script lang="ts">
  import HostnameSubstitution from '#lib/components/HostnameSubstitution.svelte';
  import DomainReading from '#lib/components/DomainReading.svelte';
  import { publicLinkParts } from '#lib/analysis/public-link-inspector.ts';
  import AuthorisationLinkFacts from './AuthorisationLinkFacts.svelte';
  import { describeHostnameBoundary } from '../../../../packages/analysis/hostname-boundary.mts';
  import type { LinkIntake } from '../../../../packages/investigation/link-intake.mts';

  // One parsed review, shown the same way for a visitor's input and for the worked example.
  let { intake, displayedSupplied, idPrefix, labelPrefix = '', nested = false, copy }: {
    intake: LinkIntake;
    /** Whether displayed text was supplied for the one link in this review. */
    displayedSupplied: boolean;
    /** Keeps element IDs unique when two reviews are on the page. */
    idPrefix: string;
    /** Prefixes control names, such as "example", so each copy button is unambiguous. */
    labelPrefix?: string;
    /** Renders link headings one level down when the review sits under its own heading. */
    nested?: boolean;
    copy: (value: string) => void;
  } = $props();

  const targets = $derived(new Map(intake.targets.map(target => [target.id, target])));
  let pathOpen = $state<Record<string, boolean>>({});
  let urlOpen = $state<Record<string, boolean>>({});
  const position = $derived(new Map(intake.links.map((link, index) => [link.id, index + 1])));
  const topLevel = $derived(intake.links.filter(link => !link.parentId));
  const inside = (id: string) => intake.links.filter(link => link.parentId === id);
  const named = (index: number) => `${labelPrefix ? `${labelPrefix} ` : ''}link ${index}`;
  const embeddedCount = $derived(intake.links.length - topLevel.length);
  const incomplete = $derived(intake.bounded || intake.rejected > 0);
  const scopeNote = $derived(intake.bounded ? 'Only part of the input was examined.' : 'Some addresses were excluded from review.');
  const summaryLabel = $derived(labelPrefix ? `${labelPrefix.charAt(0).toUpperCase()}${labelPrefix.slice(1)} summary` : 'Summary');
  const EMBEDDED_CAVEAT = 'An address inside a link is part of its text, not evidence of a redirect. No address was opened.';
  const heading = (index: number) => { const name = named(index); return name.charAt(0).toUpperCase() + name.slice(1); };
</script>

{#snippet boundaryNote(hostname: string)}
  {const boundary = $derived(describeHostnameBoundary(hostname))}
  {#if boundary?.prefix}
    <p class="boundary">
      {#if boundary.leadingDomain}<strong>This name starts with <code>{boundary.leadingDomain}</code>, but that is only text in front of <code>{boundary.registrableDomain}</code>.</strong>
      {:else}<code>{boundary.prefix}</code> is only text in front of <code>{boundary.registrableDomain}</code>.{/if}
      {#if boundary.platformSuffix}<code>{boundary.platformSuffix}</code> is a shared platform ending, so separate customers can each have a name in front of it.
      {:else}Whoever controls <code>{boundary.registrableDomain}</code> can put any words before it.{/if}
      {#if !boundary.listed}Its ending is not in the bundled suffix list, so this split is an assumption.{/if}
    </p>
  {/if}
{/snippet}

{#if topLevel.length === 1}
  {const link = $derived(topLevel[0]!)}
  {const embedded = $derived(inside(link.id))}
  <div class="summary" role="group" aria-label={summaryLabel}>
    {#if link.displayedHostname}
      <p class="comparison"><strong>{link.displayedDestination === 'same_host' ? 'Hostnames match' : 'Hostnames differ'}</strong>
        {#if link.displayedDestination !== 'same_host'}<span>Highlights show which characters differ, where available.</span>{/if}
      </p>
    {/if}
    {#if link.displayedHostname}<HostnameSubstitution before={link.displayedHostname} after={link.hostname} />{/if}
    <dl>
      {#if displayedSupplied}
        <div><dt>Name shown to you</dt><dd>{#if link.displayedHostname}<code><DomainReading name={link.displayedHostname} compare={link.hostname} /></code>{:else}The displayed text was supplied, but no site name could be read from it.{/if}</dd></div>
      {/if}
      <div><dt>Site named by the link</dt><dd><code><DomainReading name={link.hostname} registration={link.displayedHostname ? null : link.registrationDomain} compare={link.displayedHostname} /></code></dd></div>
      <div><dt>Registrable domain</dt><dd><code class="registrable">{link.registrationDomain ?? 'Unavailable'}</code>{@render boundaryNote(link.hostname)}</dd></div>
      <div class={{ embedded: embedded.length > 0 }}><dt>Addresses written inside it</dt><dd>
        {#if embedded.length}<ul>{#each embedded as child (child.id)}<li><code>{child.hostname}</code> · {named(position.get(child.id) ?? 0)}</li>{/each}</ul><p>{EMBEDDED_CAVEAT}</p>
        {:else if incomplete}No supported nested addresses reviewed.{:else}None found{/if}
        {#if incomplete}<p>{scopeNote}</p>{/if}
      </dd></div>
    </dl>
    {#if link.displayedHostname}
      <p>This compares names only. It isn’t a safety or ownership check.</p>
    {/if}
  </div>
{:else if topLevel.length > 1}
  <div class="summary" role="group" aria-label={summaryLabel}>
    {#if incomplete}
      <p>Reviewed {topLevel.length} links and {embeddedCount} supported nested {embeddedCount === 1 ? 'address' : 'addresses'}. {scopeNote}</p>
    {:else}
    <p>In the reviewed text: {topLevel.length} links, with {embeddedCount === 0 ? 'no addresses' : embeddedCount === 1 ? '1 address' : `${embeddedCount} addresses`} written inside them. Each link and the link it was found in are listed below.</p>
    {/if}
    {#if embeddedCount}<p>{EMBEDDED_CAVEAT}</p>{/if}
  </div>
{/if}
{#each intake.links as link, index (link.id)}
  {const target = $derived(targets.get(link.id))}
  {const parts = $derived(publicLinkParts(link, target))}
  {const children = $derived(inside(link.id))}
  {const parent = $derived(link.parentId ? position.get(link.parentId) : undefined)}
  <article class={{ embedded: Boolean(link.parentId) }} aria-labelledby={`${idPrefix}-${link.id}`}>
    <svelte:element this={nested ? 'h4' : 'h3'} id={`${idPrefix}-${link.id}`} class="link-heading">{heading(index + 1)}{link.parentId ? ' · inside another link' : ''}</svelte:element>
    <div class="parts" role="group" aria-label={`Address parts for ${named(index + 1)}`}>
      <dl>
        <div><dt>Protocol</dt><dd><code>{parts ? `${parts.protocol}//` : 'Unavailable'}</code></dd></div>
        <div><dt>Hostname</dt><dd><code><DomainReading name={link.hostname} registration={link.registrationDomain} /></code></dd></div>
        <div><dt>Registrable domain</dt><dd><code>{link.registrationDomain ?? 'Unavailable'}</code></dd></div>
      </dl>
      <details bind:open={pathOpen[link.id]}>
        <summary>Path<code>{parts?.pathLabel ?? 'Unavailable'}</code></summary>
        <p>The location on the site, without the query or fragment. It may contain private details.</p>
        {#if pathOpen[link.id] && parts}<code dir="ltr">{parts.path}</code>{/if}
      </details>
      {#if children.length}
        <div class="inside">
          <strong>Embedded addresses</strong>
          {#each children as child (child.id)}
            <code>{child.hostname} · {named(position.get(child.id) ?? 0)}</code>
          {/each}
          <p>These addresses are written into this link. They don’t establish where a visit would lead.</p>
        </div>
      {/if}
    </div>
    {#if link.parentId || topLevel.length > 1}{@render boundaryNote(link.hostname)}{/if}
    <button type="button" class="btn small" aria-label={`Copy hostname for ${named(index + 1)}`} onclick={() => copy(link.hostname)}>Copy hostname</button>
    {#if link.displayedHostname || (displayedSupplied && !link.parentId) || parent}
    <dl>
      {#if link.displayedHostname}<div><dt>Displayed hostname</dt><dd><code>{link.displayedHostname}</code> · {link.displayedDestination === 'same_host' ? 'Same hostname' : 'Different hostname'}</dd></div>{/if}
      {#if displayedSupplied && !link.parentId && !link.displayedHostname}<div><dt>Displayed text</dt><dd>No site name could be read from this text.</dd></div>{/if}
      {#if parent}<div><dt>Found inside</dt><dd>{heading(parent)}</dd></div>{/if}
    </dl>
    {/if}
    {#if parts && target}<details bind:open={urlOpen[link.id]}>
      <summary>Reveal parsed URL for {named(index + 1)}</summary>
      <p>This is the address as the inspector read it. It may differ from what you pasted and may contain private details.</p>
      <pre>{urlOpen[link.id] ? target.exactUrl : ''}</pre>
      <button type="button" class="btn small" onclick={() => copy(target.exactUrl)} aria-label={`Copy parsed URL for ${named(index + 1)}`}>Copy parsed URL</button>
    </details>{:else}<p>Parsed URL unavailable.</p>{/if}
    {#if link.authorisation}<details><summary>Sign-in settings in the link</summary><AuthorisationLinkFacts review={link.authorisation} /></details>{/if}
  </article>
{/each}

<style>
  .summary{display:grid;gap:10px;margin-block:14px;padding:14px 16px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .summary dl{grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:14px}
  .summary dl>div{grid-template-columns:minmax(0,1fr);align-content:start;gap:4px;overflow-wrap:anywhere}
  .summary dl>div:last-child{grid-column:1/-1}
  .summary dt{font-size:var(--text-sm)}
  .summary dd>code{font:650 clamp(1.06rem,2.2vw,1.4rem)/1.5 var(--mono)}
  .summary dl>div:not(:last-child){background:var(--panel-raised);border-radius:var(--radius-sm);padding:10px 12px}
  .summary .comparison{display:flex;align-items:baseline;gap:4px 14px;flex-wrap:wrap;font-size:var(--text-sm)}
  .comparison strong{font-size:var(--text-md);color:var(--text)}
  .summary p{margin:0}.summary ul{margin:0;padding:0;list-style:none}
  .summary dd p{margin-top:6px}
  .boundary{margin:0;color:var(--muted);font-size:var(--text-sm);line-height:1.55;overflow-wrap:anywhere}.boundary strong{color:var(--text)}article>.boundary{margin-block:0 12px}
  .summary dd p,.summary>p:not(.comparison){font-size:var(--text-sm);color:var(--muted)}
  article{border-top:1px solid var(--border);padding-block:18px}
  .embedded{margin-inline-start:8px;padding-inline-start:14px;border-inline-start:2px solid var(--border-strong)}
  article.embedded{margin-block:0 18px;border-top:none;padding-block:8px}
  .link-heading{margin:0 0 12px}dl{display:grid;gap:8px;margin:0}dl>div{display:grid;grid-template-columns:11rem minmax(0,1fr);gap:8px}
  dt{color:var(--muted)}dd{margin:0;min-width:0}
  .parts{margin-block:10px;background:var(--panel);border:1px solid var(--border);border-radius:var(--radius-sm);overflow-wrap:anywhere}
  .parts dl{gap:0}
  .parts dl>div,.parts summary,.inside{padding:10px 14px}
  .parts dl>div{align-items:baseline}
  .parts dl>div+div,.parts details,.inside{margin:0;border-top:1px solid var(--border)}
  .parts dt,.parts summary,.inside strong{margin:0;font:600 var(--text-sm)/1.4 var(--font-sans)}
  .parts summary{color:var(--interface-accent)}
  .parts code{color:var(--text);font:600 var(--text-sm)/1.5 var(--mono);overflow-wrap:anywhere}
  .parts summary code{margin-inline-start:10px;color:var(--muted);font:400 var(--text-xs)/1.5 var(--font-sans)}
  .parts details>code{display:block;margin:0 14px 10px}
  .inside code{display:block;margin-top:4px}
  .parts p{margin:0 14px 10px;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .inside p{margin:6px 0 0}
  article>dl{margin-top:12px}
  details{margin-top:14px}summary{cursor:pointer;min-height:44px;align-content:center}pre{max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere}
  @media(max-width:700px){dl>div{grid-template-columns:1fr;gap:3px}}
</style>
