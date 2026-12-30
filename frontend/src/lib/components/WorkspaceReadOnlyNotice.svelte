<script lang="ts">
  import type { BrowserLocalDataReadOnly } from '#lib/browser-local-data-content.ts';

  let { access }: { access: BrowserLocalDataReadOnly } = $props();
  const names = $derived(new Intl.ListFormat('en-AU').format(access.newer.map(({ label }) => label)));
  const them = $derived(access.newer.length === 1 ? 'it' : 'them');
</script>

<section class="read-only" aria-labelledby="workspace-read-only-title">
  <p><strong id="workspace-read-only-title">Read-only workspace</strong>. Closed: {access.newer.length > 2 ? `${access.newer.length} sections` : names}. Use the newer version that saved {them}.</p>
  <details>
    <summary>Details and next steps</summary>
    <ul>
      {#each access.newer as item (item.id)}
        <li><strong>{item.label}</strong>: saved in format {item.savedVersion}. This version reads up to format {item.currentVersion}. The workspace lists {item.records.toLocaleString()} {item.records === 1 ? 'record' : 'records'} here, which were not read or checked.</li>
      {/each}
      {#each access.absent as item (item.id)}
        <li><strong>{item.label}</strong>: not saved in this workspace, so it shows as unavailable.</li>
      {/each}
    </ul>
    <p>You can read the other saved sections and export them one at a time, such as Cases. Nothing can be saved, imported or restored here, and unfinished forms are not kept. Older sections are not converted.</p>
    <p>A workspace backup or an encrypted copy would leave out {names}, so neither is prepared. To use {names}, change anything or make a backup, open this workspace with the version that saved it. Reloading this page does not open a closed section.</p>
  </details>
</section>

<style>
  .read-only{min-width:0;margin-bottom:12px;padding:8px 12px;border-left:2px solid var(--amber);background:var(--panel);overflow-wrap:anywhere}
  p,li,summary{max-width:75ch;margin:0;font-size:var(--text-sm);line-height:1.6;color:var(--muted)}strong{color:var(--text)}
  details>:not(summary){margin-top:6px}ul{padding-inline-start:20px}summary{cursor:pointer;color:var(--text)}
</style>
