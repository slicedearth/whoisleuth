<script lang="ts">
  import { tick } from 'svelte';
  import type { BrandProfile, BrandProfileSaveResult } from '#lib/brand-profiles.ts';
  import { addBrandAllowlistValues, MAX_ALLOWLIST_DRAFT_CHARACTERS, MAX_PROFILE_VALUES } from '#lib/analysis/brand-profile-model.ts';
  import { restoreSubmittedFocus } from '#lib/controllers/submitted-draft.ts';
  import { MAX_BRAND_PREVIEW_DOMAINS, previewBrandDomainExclusions, type BrandMatchSourceState } from '#lib/analysis/brand-profile-signals.ts';
  import Pagination from './Pagination.svelte';
  import { MAX_CASES } from '../../../../packages/contracts/case-portability.mts';
  import { allowanceBreadth, type AllowanceBreadth } from '../../../../packages/investigation/hosted-tenant-scope.mts';

  let {
    profile,
    onsave,
    onmessage,
    writeDisabled = false,
    profileAvailable = true,
    retainedDomains = [],
    caseSourceState = 'ready',
  }: {
    profile: BrandProfile;
    onsave: (expected: BrandProfile, allowlistedDomains: string[], allowlistedRegistrars: string[]) => Promise<BrandProfileSaveResult>;
    onmessage: (message: string) => void;
    writeDisabled?: boolean;
    profileAvailable?: boolean;
    retainedDomains?: readonly string[];
    caseSourceState?: BrandMatchSourceState;
  } = $props();

  let domains = $state<string[]>([]);
  let registrars = $state<string[]>([]);
  let domainInput = $state('');
  let registrarInput = $state('');
  let dirty = $state(false);
  let busy = $state(false);
  let syncedFingerprint = $state('');
  let base = $state.raw<BrandProfile | null>(null);
  let componentRoot = $state<HTMLElement>();
  let previewInput = $state(''), submittedPreviewInput = $state<string | null>(null), previewPage = $state(1);
  let previewHeading = $state<HTMLHeadingElement>();
  const preview = $derived(submittedPreviewInput === null ? null : previewBrandDomainExclusions(
    submittedPreviewInput, profile, { ...profile, allowlistedDomains: domains }, profileAvailable ? 'ready' : 'unavailable',
  ));
  const previewPageCount = $derived(Math.max(1, Math.ceil((preview?.rows.length ?? 0) / 50)));
  const currentPreviewPage = $derived(Math.min(previewPage, previewPageCount));
  const retainedOptions = $derived(caseSourceState === 'ready' ? [...new Set(retainedDomains.slice(0, MAX_CASES))] : []);

  const profileFingerprint = $derived(JSON.stringify([
    profile.id,
    profile.allowlistedDomains,
    profile.allowlistedRegistrars,
  ]));
  // Results are compared by ICANN registrable domain, so breadth follows that rule rather than suffix equality.
  const breadth = $derived(domains.map(allowanceBreadth).filter((item): item is AllowanceBreadth => item !== null));
  const broadDomains = $derived(breadth.filter(item => item.kind === 'covers_tenants'));
  const unmatchedDomains = $derived(breadth.filter(item => item.kind === 'nested_suffix_unmatched'));
  const overlapDomains = $derived(domains.filter((domain) => (
    profile.officialDomains.includes(domain) || profile.approvedPartnerDomains.includes(domain)
  )));

  $effect(() => {
    const next = profileFingerprint;
    if (busy || writeDisabled || dirty || domainInput || registrarInput || next === syncedFingerprint) return;
    base = $state.snapshot(profile);
    domains = [...profile.allowlistedDomains];
    registrars = [...profile.allowlistedRegistrars];
    domainInput = '';
    registrarInput = '';
    dirty = false;
    syncedFingerprint = next;
  });

  function addDomains() {
    if (busy) return;
    try {
      domains = addBrandAllowlistValues(profile, 'domains', domains, domainInput);
      domainInput = '';
      dirty = true;
    } catch (cause) { onmessage(cause instanceof Error ? cause.message : 'The domain entries could not be added.'); }
  }

  function addRegistrars() {
    if (busy) return;
    try {
      registrars = addBrandAllowlistValues(profile, 'registrars', registrars, registrarInput);
      registrarInput = '';
      dirty = true;
    } catch (cause) { onmessage(cause instanceof Error ? cause.message : 'The registrar entries could not be added.'); }
  }

  function removeDomain(domain: string) {
    domains = domains.filter((value) => value !== domain);
    dirty = true;
  }

  function removeRegistrar(registrar: string) {
    registrars = registrars.filter((value) => value !== registrar);
    dirty = true;
  }

  function discard() {
    base = $state.snapshot(profile);
    domains = [...profile.allowlistedDomains];
    registrars = [...profile.allowlistedRegistrars];
    domainInput = '';
    registrarInput = '';
    dirty = false;
    syncedFingerprint = profileFingerprint;
    onmessage(`Discarded unsaved allowlist changes for ${profile.name}.`);
  }

  async function save() {
    if (!dirty || busy || writeDisabled || !base) return;
    const origin = document.activeElement;
    const submittedDomains = [...domains];
    const submittedRegistrars = [...registrars];
    busy = true;
    try {
      const result = await onsave(base, submittedDomains, submittedRegistrars);
      if (result.committed) {
        base = result.profile;
        syncedFingerprint = JSON.stringify([base.id, base.allowlistedDomains, base.allowlistedRegistrars]);
        dirty = JSON.stringify(domains) !== JSON.stringify(base.allowlistedDomains)
          || JSON.stringify(registrars) !== JSON.stringify(base.allowlistedRegistrars);
      }
    } catch (cause) {
      onmessage(cause instanceof Error ? cause.message : 'The allowlist could not be saved.');
    } finally {
      busy = false;
      await tick();
      restoreSubmittedFocus(origin, componentRoot?.querySelector<HTMLTextAreaElement>('textarea'), componentRoot);
    }
  }

  function addPreviewDomain(domain: string) {
    if (!domain) return;
    const next = [previewInput.trim(), domain].filter(Boolean).join('\n');
    if (next.length <= MAX_ALLOWLIST_DRAFT_CHARACTERS) { previewInput = next; submittedPreviewInput = null; }
  }
  async function showPreview() {
    submittedPreviewInput = previewInput;
    previewPage = 1;
    await tick();
    previewHeading?.focus({ preventScroll: true });
  }
  async function setPreviewPage(value: number) {
    previewPage = value;
    await tick();
    previewHeading?.focus({ preventScroll: true });
  }
</script>

<section class="allowlist card" bind:this={componentRoot} aria-labelledby={`brand-allowlist-title-${profile.id}`} aria-busy={busy}>
  <header>
    <div>
      <p class="eyebrow">Brand Profile</p>
      <h2 id={`brand-allowlist-title-${profile.id}`}>Allowlist</h2>
      <p>Exclude reviewed domains from Discover results.</p>
    </div>
    <span>{domains.length} domain{domains.length === 1 ? '' : 's'}</span>
  </header>

  {#if overlapDomains.length}
    <p class="overlap" role="status">{overlapDomains.length} existing allowlisted domain{overlapDomains.length === 1 ? '' : 's'} also appear as declared official or approved partner domains. Remove the duplicate allowlist entries when convenient.</p>
  {/if}

    <section class="domain-entries" aria-labelledby={`allowlisted-domains-title-${profile.id}`}>
      <div class="section-heading"><h3 id={`allowlisted-domains-title-${profile.id}`}>Domains</h3><span>{domains.length}/{MAX_PROFILE_VALUES}</span></div>
      <form onsubmit={(event) => { event.preventDefault(); addDomains(); }}>
        <label class="field">Add domains <small>one per line or comma separated</small><textarea bind:value={domainInput} rows="2" maxlength={MAX_ALLOWLIST_DRAFT_CHARACTERS} placeholder="reviewed.example"></textarea></label>
        <button class="btn" type="submit" disabled={busy || !domainInput.trim()}>Add</button>
      </form>
      {#if domains.length}
        <ul>{#each domains as domain}<li><code>{domain}</code><button class="btn small" type="button" disabled={busy} aria-label={`Remove ${domain} from the domain allowlist`} onclick={() => removeDomain(domain)}>Remove</button></li>{/each}</ul>
      {:else}<p class="empty">No domains are allowlisted.</p>{/if}
      {#if broadDomains.length}
        <div class="breadth" role="status">
          <p><strong>{broadDomains.length === 1 ? 'This entry covers' : 'These entries cover'} every tenant of a shared platform suffix:</strong> {broadDomains.map(item => item.entry).join(', ')}.</p>
          <p>Discover, Bulk and risk scoring compare registrable domains, and each entry is the registrable domain for tenants of {broadDomains.flatMap(item => item.suffixes).join(', ')}, so it also covers unrelated tenants such as <code>other-tenant.{broadDomains[0]!.suffixes[0]}</code>. A matching suffix is not ownership.</p>
          <p>For a narrower allowance, remove the entry and add the exact host instead, such as <code>your-tenant.{broadDomains[0]!.suffixes[0]}</code>. An exact host only matches where that host itself is evaluated; results compared by registrable domain stay in review. Saved entries are kept as you chose them.</p>
        </div>
      {/if}
      {#if unmatchedDomains.length}
        <div class="breadth" role="status">
          <p><strong>{unmatchedDomains.length === 1 ? 'This entry is' : 'These entries are'} a shared suffix below a registrable domain:</strong> {unmatchedDomains.map(item => `${item.entry} (registrable domain ${item.registrableDomain})`).join(', ')}.</p>
          <p>Registrable-domain comparisons never match it, so it does not allow its tenants there; an exact host entry is still matched only where that host itself is evaluated.</p>
        </div>
      {/if}
      {#if breadth.length}<p class="empty">Shared suffixes are checked for each entry and for the suffixes in the reviewed service catalogue; others below an entry are not listed.</p>{/if}
    </section>

  <details class="impact-preview">
    <summary>Preview domain exclusions</summary>
    <p>Compare saved and draft domain lists before saving. This changes no candidate, Case or monitoring decision.</p>
    <label class="field">Domains to preview <small>synthetic examples or domains from this workspace; one per line or comma separated, up to {MAX_BRAND_PREVIEW_DOMAINS}</small>
      <textarea bind:value={previewInput} oninput={() => { submittedPreviewInput = null; }} maxlength={MAX_ALLOWLIST_DRAFT_CHARACTERS} rows="3" placeholder="reviewed.example"></textarea>
    </label>
    {#if caseSourceState === 'ready'}
      <label class="field">Add a retained Case domain
        <select value="" onchange={event => { addPreviewDomain(event.currentTarget.value); event.currentTarget.value = ''; }}>
          <option value="">Choose a domain from this workspace</option>
          {#each retainedOptions as domain}<option value={domain}>{domain}</option>{/each}
        </select>
      </label>
      {#if !retainedOptions.length}<p>No retained Case domains are available in this workspace. You can enter examples above.</p>{/if}
      {#if retainedDomains.length > MAX_CASES}<p>Retained domain choices are capped. Other domains can be entered explicitly.</p>{/if}
    {:else}<p role="status">{caseSourceState === 'loading' ? 'Retained Case domains are loading.' : 'Retained Case domains are unavailable.'} Entered examples can still be previewed when the selected profile is available.</p>{/if}
    <button class="btn" type="button" onclick={() => void showPreview()} disabled={!previewInput.trim() || !profileAvailable}>Preview draft effect</button>
    {#if !profileAvailable}<p role="status">The selected saved profile is unavailable. No preview is evaluated.</p>{/if}
    {#if preview}
      <section aria-label="Domain exclusion impact">
        <h3 tabindex="-1" bind:this={previewHeading}>Domain exclusion impact</h3>
        <p role="status">{preview.detail}</p>
        {#if preview.state === 'ready'}
          <p>{preview.newlyExcluded} would be newly excluded · {preview.returned} would return to candidates</p>
          <ol aria-label="Previewed domain effects">
            {#each preview.rows.slice((currentPreviewPage - 1) * 50, currentPreviewPage * 50) as row (row.domain)}
              <li><strong>{row.domain}</strong><span>Saved: {row.before ? `${row.before.reason}: ${row.before.matchedDomain}` : 'Not excluded by an exact domain entry'}</span><span>Draft: {row.after ? `${row.after.reason}: ${row.after.matchedDomain}` : 'Not excluded by an exact domain entry'}</span></li>
            {/each}
          </ol>
          <Pagination currentPage={currentPreviewPage} pageCount={previewPageCount} setPage={value => void setPreviewPage(value)} ariaLabel="Domain exclusion preview pages" />
        {/if}
      </section>
    {/if}
    <details><summary>Preview scope</summary><p>The preview checks domain-list edits against the loaded profile; resolve edits made elsewhere before saving. Entries match exact names only, not subdomains. Registrar entries do not affect Discover filtering. Nothing is saved until you save the profile.</p></details>
  </details>

  <details class="registrar-references">
    <summary>Registrar reference entries ({registrars.length}/{MAX_PROFILE_VALUES})</summary>
    <div class="reference-entries">
      <p class="empty">These names are reference notes. They do not filter Discover results or change scores.</p>
      <form onsubmit={(event) => { event.preventDefault(); addRegistrars(); }}>
        <label class="field">Add registrar names <small>one per line or comma separated</small><textarea bind:value={registrarInput} rows="2" maxlength={MAX_ALLOWLIST_DRAFT_CHARACTERS} placeholder="Reviewed Registrar"></textarea></label>
        <button class="btn" type="submit" disabled={busy || !registrarInput.trim()}>Add</button>
      </form>
      {#if registrars.length}
        <ul>{#each registrars as registrar}<li><span>{registrar}</span><button class="btn small" type="button" disabled={busy} aria-label={`Remove ${registrar} from registrar references`} onclick={() => removeRegistrar(registrar)}>Remove</button></li>{/each}</ul>
      {:else}<p class="empty">No registrar references saved.</p>{/if}
    </div>
  </details>

  <footer>
    <span>{dirty ? 'Unsaved allowlist changes' : domainInput || registrarInput ? 'Entered text has not been added to the list' : writeDisabled ? 'Saved profile is not ready' : 'Saved in this workspace'}</span>
    <div><button class="btn" type="button" disabled={busy || writeDisabled || (!dirty && !domainInput && !registrarInput)} onclick={discard}>Discard</button><button class="primary" type="button" disabled={busy || writeDisabled || !dirty} onclick={() => void save()}>{busy ? 'Saving…' : 'Save allowlist'}</button></div>
  </footer>
</section>

<style>
  .impact-preview{min-width:0;border-top:1px solid var(--border);padding-top:12px}.impact-preview summary{cursor:pointer;overflow-wrap:anywhere}.impact-preview p{font-size:var(--text-xs);line-height:1.55;color:var(--muted);overflow-wrap:anywhere}.impact-preview label{display:block;margin:12px 0}.impact-preview select{min-width:0;width:100%;min-height:44px}.impact-preview ol{list-style:none;display:grid;gap:8px;padding:0}.impact-preview ol>li{display:grid;gap:4px;min-width:0;overflow-wrap:anywhere}.impact-preview ol>li>span{font-size:var(--text-xs);color:var(--muted)}.impact-preview h3{font:700 var(--text-sm) var(--font-heading)}.impact-preview>details{margin-top:12px}
  .allowlist{display:grid;gap:15px;margin-top:20px;padding:var(--card-pad)}
  .allowlist>header,.section-heading,.allowlist>footer{display:flex;min-width:0;align-items:flex-start;justify-content:space-between;gap:12px}
  .allowlist h2{margin:3px 0 0;font:700 var(--text-lg) var(--font-heading)}
  .allowlist>header p:not(.eyebrow){max-width:72ch;margin:7px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .allowlist>header>span,.section-heading>span,.allowlist>footer>span{flex:none;color:var(--muted);font:650 var(--text-2xs) var(--mono)}
  .domain-entries,.reference-entries{display:grid;min-width:0;align-content:start;gap:10px}
  .domain-entries{padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .registrar-references{min-width:0;border-top:1px solid var(--border);padding-top:12px}
  .registrar-references summary{overflow-wrap:anywhere}.reference-entries{padding-top:12px}
  .section-heading{align-items:baseline}.section-heading h3{margin:0;font:700 var(--text-sm) var(--font-heading)}
  form{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:8px}textarea{width:100%;margin-top:5px;resize:vertical}.field small{color:var(--muted)}
  ul{display:grid;gap:5px;margin:0;padding:0;list-style:none}li{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:8px;padding:7px 8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}li code,li span{min-width:0;font-size:var(--text-2xs);overflow-wrap:anywhere}
  .empty{margin:0;color:var(--muted);font-size:var(--text-xs)}.breadth{display:grid;gap:6px;min-width:0;padding:9px 10px;border-left:3px solid var(--amber);background:rgb(var(--amber-rgb) / .06);font-size:var(--text-xs);line-height:1.55;overflow-wrap:anywhere}.breadth p{margin:0}.overlap{margin:0;padding:9px 10px;border-left:3px solid var(--amber);background:rgb(var(--amber-rgb) / .06);color:var(--muted);font-size:var(--text-xs)}
  .allowlist>footer{align-items:center;padding-top:3px}.allowlist>footer>div{display:flex;gap:7px}
  @media(max-width:560px){.allowlist>header,.allowlist>footer{align-items:stretch;flex-direction:column}form{grid-template-columns:1fr}form button,.allowlist>footer>div,.allowlist>footer button{width:100%}.allowlist>footer>div{display:grid;grid-template-columns:1fr 1fr}}
</style>
