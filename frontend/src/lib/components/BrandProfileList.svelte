<script lang="ts">
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { tick } from 'svelte';
  import Pagination from '#lib/components/Pagination.svelte';
  import type { BrandProfile } from '#lib/brand-profiles.ts';

  let { profiles, activeId, activate, edit, remove, create, formatDate, readOnly = false, focusId = '', busy = false, activationDisabled }: {
    profiles: BrandProfile[];
    activeId: string;
    activate?: (id: string) => boolean | void | Promise<boolean | void>;
    edit?: (profile: BrandProfile) => void;
    remove?: (profile: BrandProfile) => boolean | Promise<boolean>;
    create?: (() => void) | undefined;
    formatDate: (value: string) => string;
    readOnly?: boolean;
    focusId?: string;
    busy?: boolean;
    activationDisabled?: boolean;
  } = $props();

  const PAGE_SIZE=12;
  let page=$state(1);
  let activeLocation=$state('');
  const pageCount=$derived(Math.max(1,Math.ceil(profiles.length/PAGE_SIZE)));
  const currentPage=$derived(Math.min(page,pageCount));
  const pagedProfiles=$derived(profiles.slice((currentPage-1)*PAGE_SIZE,currentPage*PAGE_SIZE));
  const focusedIndex=$derived(profiles.findIndex((profile)=>profile.id===(focusId||activeId)));
  function actionSubject(profile: BrandProfile): string {
    return profiles.some(other => other.id !== profile.id && other.name === profile.name)
      ? `${profile.name} (${profile.id})` : profile.name;
  }
  function setPage(value:number){page=Math.min(pageCount,Math.max(1,Math.trunc(value)));}
  async function removeAndFocus(profile:BrandProfile){
    if(!remove||busy)return;
    const origin=document.activeElement;
    const previousIndex=profiles.findIndex(item=>item.id===profile.id);
    const removed=await remove(profile);
    await tick();
    if(document.activeElement!==document.body&&document.activeElement!==origin)return;
    if(!removed&&origin instanceof HTMLElement&&origin.isConnected){origin.focus();return;}
    const next=removed?profiles[Math.min(Math.max(0,previousIndex),profiles.length-1)]:null;
    const candidates=[
      next?document.getElementById(`brand-profile-edit-${next.id}`):null,
      document.getElementById('new-brand-profile'),
      document.getElementById('brand-profile-source-state'),
    ];
    const target=candidates.find(candidate=>candidate instanceof HTMLElement&&!(candidate instanceof HTMLButtonElement&&candidate.disabled));
    if(target instanceof HTMLElement)target.focus();
  }
  $effect(()=>{if(page>pageCount)page=pageCount;});
  $effect(()=>{const location=`${focusId}:${activeId}:${focusedIndex}`;if(location===activeLocation)return;activeLocation=location;if(focusedIndex>=0)page=Math.floor(focusedIndex/PAGE_SIZE)+1;});
</script>

{#if profiles.length}
  <section>
    <div class={['profiles', { single: profiles.length === 1 && !readOnly }]}>
      {#each pagedProfiles as profile}
        <article id={`profile-${profile.id}`} class={['profile card', {
          active: profile.id === activeId,
          focused: Boolean(focusId) && profile.id === focusId,
        }]}>
          <header class="section-head">
            <div><p class="eyebrow">{readOnly ? 'Fictional example' : profile.id === focusId ? 'Search result' : profile.id === activeId ? 'Active profile' : 'Saved profile'}</p><h2>{profile.name}</h2></div>
            {#if !readOnly && activate}<input type="radio" name="active-profile" aria-label={`Set ${profile.name} active`} checked={profile.id === activeId} disabled={activationDisabled??busy} onchange={async (event) => { const input=event.currentTarget; if (await activate?.(profile.id) === false && input.isConnected) input.checked = false; }}>{/if}
          </header>
          <p>{profile.officialDomains.length} official domain{profile.officialDomains.length === 1 ? '' : 's'} · {profile.officialChannels.length} official channel{profile.officialChannels.length === 1 ? '' : 's'} · {profile.rightsReferences.length} rights reference{profile.rightsReferences.length === 1 ? '' : 's'} · {profile.allowlistedDomains.length} allowlisted domain{profile.allowlistedDomains.length === 1 ? '' : 's'}</p>
          <div class="chips">
            {#each profile.officialDomains.slice(0, 6) as domain}<span class="chip wrap">{domain}</span>{/each}
            {#if profile.officialDomains.length>6}<span class="chip wrap">+{profile.officialDomains.length-6} more</span>{/if}
          </div>
          {#if profile.pageBaseline}
            <p class="baseline-status"><strong>Page baseline</strong><span>{profile.pageBaseline.domain} · {profile.pageBaseline.complete ? 'Complete' : 'Partial'} · {formatDate(profile.pageBaseline.observedAt)}</span></p>
          {:else}<p class="baseline-status"><strong>Page baseline</strong><span>Not captured</span></p>{/if}
          {#if !readOnly && edit && remove}
            <footer class="toolbar">
              <button id={`brand-profile-edit-${profile.id}`} class="btn" aria-label={`Edit ${actionSubject(profile)}`} disabled={busy} onclick={() => edit?.(profile)}>Edit</button>
              <button class="btn danger" aria-label={`Delete ${actionSubject(profile)}`} disabled={busy} onclick={() => void removeAndFocus(profile)}>Delete</button>
            </footer>
          {/if}
        </article>
      {/each}
    </div>
    <Pagination {currentPage} {pageCount} {setPage} ariaLabel="Brand profile pages" />
  </section>
{:else}
  <section class="empty-state card">
    <InvestigationSketch scene="compare" />
    <h2>No brand profiles saved</h2>
    <p>Add an official domain to compare similar names, Cases and checks against it.</p>
    {#if create}<button id="new-brand-profile" class="primary" type="button" disabled={busy} onclick={create}>New profile</button>{/if}
    <a href="/demo#demo-workspace">See a fictional example</a>
  </section>
{/if}

<style>
  .profiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr));align-items:start;gap:12px}
  .profile{min-width:0;display:flex;flex-direction:column;padding:var(--card-pad)}
  .profile.active{border-inline-start:3px solid var(--interface-accent)}
  .profile.focused{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
  .profile h2{min-width:0;margin:0;overflow-wrap:anywhere}
  .profile>p{color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .chips{display:flex;flex-wrap:wrap;gap:5px;margin:12px 0}
  .baseline-status{display:grid;gap:3px;margin:0 0 14px;font-size:var(--text-xs)}
  .baseline-status strong{color:var(--text)}
  .baseline-status span{overflow-wrap:anywhere;color:var(--muted)}
  .profile footer{margin-top:auto;padding-top:12px;border-top:1px solid var(--border);justify-content:space-between}
  .profile footer button{min-height:44px}
  .profile footer button.danger:not(:hover,:focus-visible){background:transparent;color:var(--danger);border-color:transparent}
  .profiles.single{container-type:inline-size;grid-template-columns:minmax(0,1fr)}
  @container(min-width:680px){
    .single .profile{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:8px 26px;align-items:center}
    .single .section-head,.single .profile>p,.single .chips,.single .baseline-status{min-width:0;margin:0}
    .single .profile footer{grid-column:1/-1}
  }
  @media(max-width:750px){.profiles{grid-template-columns:1fr}}
</style>
