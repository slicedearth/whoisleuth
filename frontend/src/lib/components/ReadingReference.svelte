<script lang="ts">
  import { tick } from 'svelte';
  import { FILE_GUIDE, FILE_USES, KEY_GUIDE, type FileUse } from '#lib/reading-reference.ts';

  let use = $state<FileUse | ''>('');
  let search = $state('');
  let printing = $state(false);
  async function printKeys() {
    printing = true;
    await tick();
    window.print();
  }
  const files = $derived(FILE_GUIDE.filter(file => !use || file.actions[use]));
  const keys = $derived(KEY_GUIDE.filter(row => search.trim().toLowerCase().split(/\s+/u)
    .every(term => row.join(' ').toLowerCase().includes(term))));
  const areas = $derived([...new Set(keys.map(([area]) => area))]);
  let subject = $state('registered');
  let web = $state('unavailable');
</script>

<svelte:window onafterprint={() => printing = false} />

<details id="files">
  <summary><h2 id="file-title">File compatibility</h2></summary>
  <p>Choose a task to see which files to start with. A format check does not establish who created a file.</p>
  <div class="choices" role="group" aria-label="File task">
    {#each ['', ...FILE_USES] as option}
      <button class="btn" type="button" aria-pressed={use === option} onclick={() => use = option as FileUse | ''}>{option || 'All tasks'}</button>
    {/each}
  </div>
  <p role="status">{files.length} file types{use ? ' · '+use : ''}</p>
  <div class="files">
    {#each files as file (file.name)}
      <article>
        <h3>{file.name}</h3>
        <p>{file.from}</p>
        <dl>
          {#each FILE_USES as action}
            {#if file.actions[action] && (!use || use === action)}
              <div><dt>{action}</dt><dd>{file.actions[action]}</dd></div>
            {/if}
          {/each}
        </dl>
        <p>{file.note}</p>
      </article>
    {/each}
  </div>
</details>

<section id="try-evidence" aria-labelledby="try-title">
  <h2 id="try-title">What does the evidence tell you?</h2>
  <p>Change the fictional answers for <code>shop.example</code>. No request is made.</p>
  <div class="inputs">
    <label>Registry answer
      <select bind:value={subject}>
        <option value="registered">Registration record</option>
        <option value="unavailable">Request timed out</option>
      </select>
    </label>
    <label>Website check
      <select bind:value={web}>
        <option value="unavailable">Could not connect</option>
        <option value="answered">Page returned</option>
        <option value="skipped">Not collected</option>
      </select>
    </label>
  </div>
  <p class="answer" role="status">
    <strong>{subject === 'registered' ? 'Registered at the time of the answer.' : 'Registration unknown.'}</strong>
    {web === 'answered' ? 'A page responded. That cannot establish registration or who controls the site.'
      : web === 'skipped' ? 'No website check ran. We do not know if a page would have responded.'
      : 'The website check failed. That is not evidence of an available domain.'}
  </p>
</section>

<details id="keys" class={{ printing }}>
  <summary><h2 id="keys-title">Keyboard shortcuts</h2></summary>
  <div class="choices">
    <label>Find a shortcut <input type="search" maxlength="64" placeholder="Try CLI or palette" bind:value={search} /></label>
    <button class="btn" type="button" disabled={!keys.length} onclick={printKeys}>Print listed shortcuts</button>
  </div>
  <p role="status">{keys.length ? keys.length+' shortcuts' : 'No matching shortcuts. Clear the search to see every key.'}</p>
  <div class="shortcuts">
    {#each areas as area (area)}
      <div>
        <h3>{area}</h3>
        <dl>
          {#each keys.filter(row => row[0] === area) as [, key, meaning]}
            <div><dt><kbd>{key}</kbd></dt><dd>{meaning}</dd></div>
          {/each}
        </dl>
      </div>
    {/each}
  </div>
</details>

<style>
  section,details { margin-block:var(--section-gap);padding-block:16px;scroll-margin-top:6rem;border-top:1px solid var(--border);min-width:0 }
  h2,h3,p,dl,dd { margin:0 }
  details { margin-block:0;padding:var(--section-gap) 0;border-inline:0;border-bottom:0;border-radius:0;background:transparent }
  summary { padding:0 0 16px }
  summary h2 { display:inline;font:700 clamp(1.45rem,2.5vw,1.9rem)/1.3 var(--font-sans) }
  h3 { font-size:var(--text-md,1rem) }
  p,dl { margin-top:8px;font-size:var(--text-sm);line-height:1.55;overflow-wrap:anywhere }
  p { color:var(--muted) }
  .choices,.inputs { display:flex;align-items:end;flex-wrap:wrap;gap:8px;margin-top:12px }
  label { display:grid;gap:4px;font-size:var(--text-xs);min-width:0 }
  input,select { width:100%;max-width:100%;min-width:0 }
  .btn { min-height:44px }
  button[aria-pressed=true] { color:var(--interface-accent);border-color:currentColor }
  .files { display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:12px;margin-top:10px }
  article,.answer { padding:clamp(12px,2vw,18px);background:var(--panel);border:1px solid var(--border);border-radius:var(--radius-sm) }
  strong { color:var(--text) }
  dl div { display:flex;align-items:baseline;gap:4px 12px;flex-wrap:wrap;border-top:1px solid var(--border);padding-block:8px;break-inside:avoid }
  dt { font-weight:620;flex-basis:5rem }
  dd { flex:1 1 12rem }
  .shortcuts { display:grid;gap:20px;margin-top:16px }
  .shortcuts h3 { margin-bottom:6px;break-after:avoid;font-size:var(--text-md) }
  .shortcuts dt { flex-basis:12rem;max-width:100% }
  .shortcuts kbd { white-space:normal;overflow-wrap:anywhere }
  @media print {
    :global(body:has(#keys.printing) :has(#keys.printing) > :not(:has(#keys.printing)):not(#keys)),
    :global(body:has(#keys.printing) > :not(:has(#keys.printing)):not(#keys)),
    #keys.printing .choices { display:none !important }
    #keys.printing { margin:0;padding:0;border:0 }
    .printing .shortcuts { font-size:10pt;line-height:1.3;gap:10pt;margin-top:8pt }
    .printing .shortcuts h3 { font-size:11pt;margin-bottom:3pt }
    .printing .shortcuts dl div { padding-block:2pt;flex-wrap:nowrap }
    .printing .shortcuts dt { flex-basis:105pt }
    .printing .shortcuts kbd { font:600 9pt var(--mono);border:0;padding:0 }
  }
</style>
