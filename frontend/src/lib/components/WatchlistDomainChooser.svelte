<script lang="ts">
  import { domainChoices, MAX_DOMAIN_CHOICES } from '#lib/analysis/domain-choices.ts';

  let { domains, omitted, chosen, choose }: {
    domains: readonly string[];
    /** Older domains that the list of choices leaves out. */
    omitted: number;
    chosen: string;
    choose: (domain: string) => void;
  } = $props();

  let search = $state('');
  let select = $state<HTMLSelectElement>();
  const searchable = $derived(domains.length > MAX_DOMAIN_CHOICES);
  const choices = $derived(domainChoices(domains, searchable ? search : '', chosen));
  const offered = $derived(Math.min(choices.matching, MAX_DOMAIN_CHOICES));

  /** Enter opens the one domain that the search names. Otherwise it goes on to the choices. */
  function finish(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const only = choices.exact ?? (search.trim() && choices.matching === 1 ? choices.shown.find(domain => domain !== chosen) ?? chosen : null);
    if (only) choose(only);
    else if (choices.matching) select?.focus();
  }
</script>

<div class={['history-focus', { searchable }]}>
  {#if searchable}
    <div class="field" data-focus-group>
      <label for="watchlist-history-search">Find a domain</label>
      <input id="watchlist-history-search" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="253" aria-describedby="watchlist-history-matches" bind:value={search} onkeydown={finish}>
      <p id="watchlist-history-matches" role="status" aria-live="polite">
        {#if !choices.matching}None of the {domains.length.toLocaleString('en-AU')} domains matches this search.
        {:else if search.trim()}{choices.matching.toLocaleString('en-AU')} of {domains.length.toLocaleString('en-AU')} domains {choices.matching === 1 ? 'matches' : 'match'}.{#if choices.matching > offered}{' '}The first {offered} are listed. Type more of the name to narrow them.{/if}
        {:else}The first {offered} of {domains.length.toLocaleString('en-AU')} domains are listed. Search to reach the others.{/if}
      </p>
    </div>
  {/if}
  <div class="field">
    <label for="watchlist-history-domain">History focus</label>
    <select id="watchlist-history-domain" bind:this={select} bind:value={() => chosen, choose}>
      <option value="">All domains</option>
      {#each choices.shown as domain (domain)}<option value={domain}>{domain}</option>{/each}
    </select>
  </div>
  <p>Choose a domain to group its retained material changes by evidence category.</p>
  {#if omitted}<p class="partial">{omitted} older domain option{omitted === 1 ? '' : 's'} omitted to keep this control bounded.</p>{/if}
</div>

<style>
  .history-focus{display:grid;grid-template-columns:minmax(220px,360px) minmax(0,1fr);gap:5px 14px;align-items:end;margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .history-focus.searchable{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:10px 14px}
  .field{display:grid;gap:5px;min-width:0}
  label{font:600 var(--text-xs) var(--mono)}
  input,select{min-width:0;width:100%}
  p{margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.45;overflow-wrap:anywhere}
  .searchable > p,.partial{grid-column:1/-1}
  .partial{color:var(--amber)}
  @media(max-width:800px){.history-focus,.history-focus.searchable{grid-template-columns:minmax(0,1fr)}}
</style>
