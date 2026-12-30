<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { BROWSER_WORKSPACE_DIRECTORY_EVENT, currentBrowserWorkspaceId, DEFAULT_BROWSER_WORKSPACE, DEFAULT_BROWSER_WORKSPACE_NAME } from '#lib/browser-workspace-context.ts';
  import BrowserWorkspaceLock from './BrowserWorkspaceLock.svelte';
  import { unlockedBrowserWorkspaceId } from '#lib/browser-workspace-unlock.ts';
  import { isLocalApplication } from '#lib/local-application-context.ts';
  let { destination = false, layout }: {
    destination?: boolean;
    layout?: Snippet<[identity: Snippet, markerControls: Snippet, markerColour: string, workspaceName: string]>;
  } = $props();
  let name = $state('Loading…');
  // Unlock mounts the console; changing workspaces replaces the document.
  // A directory read can fail without ending this unlocked session.
  const unlockedId = unlockedBrowserWorkspaceId();
  let localApplication = $state(false);
  let marker = $state('none');
  let identity: string | null = null;
  function resolveIdentity(key: string | null, label: string) {
    if (key !== identity || key === null) marker = 'none';
    identity = key; name = label;
  }
  onMount(() => {
    localApplication = isLocalApplication();
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        if (localApplication) {
          const { localApplicationInfo } = await import('#lib/local-application-storage.ts');
          await localApplicationInfo();
          if (active && request === generation) resolveIdentity('filesystem', 'Filesystem workspace');
          return;
        }
        const id = currentBrowserWorkspaceId();
        if (id === DEFAULT_BROWSER_WORKSPACE) { resolveIdentity(id, DEFAULT_BROWSER_WORKSPACE_NAME); return; }
        const { browserWorkspaceDirectory } = await import('#lib/browser-workspace-directory.ts');
        const workspace = await browserWorkspaceDirectory.ready(id);
        if (active && request === generation) resolveIdentity(workspace.id, workspace.name);
      } catch { if (active && request === generation) resolveIdentity(null, 'Unavailable'); }
    };
    void refresh();
    window.addEventListener(BROWSER_WORKSPACE_DIRECTORY_EVENT, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener(BROWSER_WORKSPACE_DIRECTORY_EVENT, refresh);
      window.removeEventListener('focus', refresh);
    };
  });
</script>

{#snippet identityView()}
<div class="workspace-scope" role={destination ? undefined : 'note'} aria-label={destination ? undefined : 'Active workspace'}>
    {#if destination}
      Backup and import workspace: <strong>{name}</strong>
    {:else}
      {#if marker !== 'none'}<span class={['workspace-marker', {
        blue: marker === 'blue',
        violet: marker === 'violet',
        amber: marker === 'amber',
      }]} aria-hidden="true"></span>{/if}
        <span>Workspace ·</span>
        <strong>{name}</strong>
        <a href="/dashboard#workspaces">{localApplication ? 'Workspace details' : 'Manage workspaces'}</a>
      {#if unlockedId}<BrowserWorkspaceLock id={unlockedId} />{/if}
    {/if}
</div>
{/snippet}

{#snippet markerControls()}
  {#if !destination}
    <fieldset class="marker-preview" disabled={name === 'Loading…' || name === 'Unavailable'}>
      <legend>Tab marker <span>· clears on reload</span></legend>
      {#each ['none', 'blue', 'violet', 'amber'] as colour}
        <label><input class="segment-control" type="radio" value={colour} bind:group={marker} name="workspace-marker" />
          {#if colour !== 'none'}<span class={['workspace-marker',colour]} aria-hidden="true"></span>{/if}
          {colour}
        </label>
      {/each}
    </fieldset>
  {/if}
{/snippet}

{#if layout}{@render layout(identityView, markerControls, marker, name)}{:else}{@render identityView()}{/if}

<style>
  .workspace-scope{display:flex;flex-wrap:wrap;align-items:baseline;gap:5px 8px;margin:0 0 12px;font-size:var(--text-xs);color:var(--muted);overflow-wrap:anywhere;min-width:0}.workspace-scope strong{color:var(--text);min-width:0}.workspace-scope a{margin-left:auto;color:var(--accent);text-underline-offset:3px}
  .workspace-marker { width: 10px; height: 10px; flex: 0 0 10px; border-radius: 50%; align-self: center; }
  .workspace-marker.blue { background: #3687c4; } .workspace-marker.violet { background: #926dc9; } .workspace-marker.amber { background: #bc852d; }
  .marker-preview{min-width:0;margin:0;padding:0;border:none;display:flex;gap:4px;flex-wrap:wrap}
  .marker-preview legend{padding:0;font-weight:650}
  .marker-preview legend span{color:var(--muted);font-weight:400}
  .marker-preview label{position:relative;flex:1;display:flex;align-items:center;justify-content:center;gap:5px;min-height:42px;padding:0 5px;font-size:var(--text-xs);border-radius:var(--radius-sm);border:1px solid transparent;text-transform:capitalize;cursor:pointer}
  .marker-preview label:has(:checked){color:var(--interface-accent);border-color:var(--quiet-control-border);background:var(--selection-surface)}
  .marker-preview label:has(:focus-visible){outline:2px solid var(--accent)}
  @media(max-width:365px){.marker-preview label{flex-basis:44%}}
  @media print { .marker-preview, .workspace-marker { display: none; } }
</style>
