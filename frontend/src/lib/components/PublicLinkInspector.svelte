<script lang="ts">
  import { onMount } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import AuthorisationLinkFacts from './AuthorisationLinkFacts.svelte';
  import { inspectPublicLinks, publicLinkInputFits, MAX_PUBLIC_LINK_TEXT_BYTES, MAX_PUBLIC_LINK_URL_BYTES, PUBLIC_LINK_EXAMPLE,
    type PublicLinkInputKind, type PublicLinkInspection } from '#lib/analysis/public-link-inspector.ts';

  let kind = $state<PublicLinkInputKind>('link');
  let input = $state('');
  let displayed = $state('');
  let inspection = $state<PublicLinkInspection | null>(null);
  let inputTooLong = $state(false);
  let displayedTooLong = $state(false);
  let copyStatus = $state('');
  let ready = $state(false);
  let generation = 0;
  const inputByteLimit = $derived(kind === 'link' ? MAX_PUBLIC_LINK_URL_BYTES : MAX_PUBLIC_LINK_TEXT_BYTES);
  const canReview = $derived(ready && !inputTooLong && !displayedTooLong && !!input.trim());
  const exampleLoaded = $derived(kind === 'link' && input === PUBLIC_LINK_EXAMPLE.input && displayed === PUBLIC_LINK_EXAMPLE.displayedText);
  const targets = $derived(new Map(inspection?.state === 'reviewed'
    ? inspection.intake.targets.map(target => [target.id, target.exactUrl]) : []));

  function clearResult() { generation += 1; inspection = null; copyStatus = ''; }
  type Field = 'input' | 'displayed';
  const byteLimit = (field: Field) => field === 'input' ? inputByteLimit : MAX_PUBLIC_LINK_URL_BYTES;
  function markTooLong(field: Field, tooLong: boolean) {
    if (field === 'input') inputTooLong = tooLong;
    else displayedTooLong = tooLong;
  }
  function reset() { clearResult(); input = ''; displayed = ''; inputTooLong = displayedTooLong = false; }
  function setKind(value: PublicLinkInputKind) { reset(); kind = value; }
  function edit(field: Field, target: HTMLTextAreaElement | HTMLInputElement) {
    const value = target.value;
    const previous = field === 'input' ? input : displayed;
    // Some multiline insertions emit more input events after we restore the value.
    if (value === previous) return;
    clearResult();
    const tooLong = !publicLinkInputFits(value, byteLimit(field));
    markTooLong(field, tooLong);
    // Native maxlength can silently admit a prefix. Never review one as a full input.
    if (tooLong) target.value = previous;
    else if (field === 'input') input = value;
    else displayed = value;
  }
  function paste(field: Field, event: ClipboardEvent & { currentTarget: HTMLTextAreaElement | HTMLInputElement }) {
    if (!event.clipboardData) return;
    const inserted = event.clipboardData.getData('text/plain');
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const limit = byteLimit(field);
    if (inserted.length <= limit && publicLinkInputFits(value.slice(0, selectionStart ?? 0) + inserted + value.slice(selectionEnd ?? value.length), limit)) return;
    event.preventDefault();
    clearResult();
    markTooLong(field, true);
  }
  function useExample() { reset(); kind = 'link'; input = PUBLIC_LINK_EXAMPLE.input; displayed = PUBLIC_LINK_EXAMPLE.displayedText; }
  function review() { if (canReview) { clearResult(); inspection = inspectPublicLinks(kind, input, displayed); } }
  async function copy(value: string) {
    const owner = ++generation;
    copyStatus = '';
    try {
      await navigator.clipboard.writeText(value);
      if (ready && owner === generation) copyStatus = 'Copied the selected value.';
    } catch {
      if (ready && owner === generation) copyStatus = 'Copy was unavailable. Select the displayed value and copy it manually.';
    }
  }
  beforeNavigate(({ from, to, willUnload }) => {
    if (willUnload || from?.url.pathname !== to?.url.pathname) reset();
  });
  onMount(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) reset(); };
    ready = true;
    addEventListener('pagehide', reset);
    addEventListener('pageshow', restore);
    return () => { ready = false; removeEventListener('pagehide', reset); removeEventListener('pageshow', restore); reset(); };
  });
</script>

<section class="inspector" aria-label="Offline Link Inspector" aria-busy={!ready}>
  <noscript><p>Enable JavaScript to process input locally. No link is opened by this tool.</p></noscript>
  <form onsubmit={(event) => { event.preventDefault(); review(); }}>
    <fieldset disabled={!ready}>
      <legend>Input type</legend>
      <label class="choice"><input type="radio" name="link-input-kind" checked={kind === 'link'} onchange={() => setKind('link')} />One link</label>
      <label class="choice"><input type="radio" name="link-input-kind" checked={kind === 'text'} onchange={() => setKind('text')} />Pasted text</label>
    </fieldset>
    <label for="public-link-input">{kind === 'link' ? 'Link to inspect' : 'Text containing links'}</label>
    <textarea id="public-link-input" value={input} oninput={(event) => edit('input', event.currentTarget)}
      onpaste={(event) => paste('input', event)} disabled={!ready} aria-invalid={inputTooLong || undefined}
      rows={kind === 'link' ? 3 : 6} spellcheck="false" autocapitalize="off" autocomplete="off"
      aria-describedby={inputTooLong ? 'public-link-size public-link-limit' : 'public-link-size'}></textarea>
    <p id="public-link-size" class="input-help">{kind === 'link' ? 'One HTTP or HTTPS link' : 'Text containing HTTP or HTTPS links'}, up to {inputByteLimit.toLocaleString('en-AU')} bytes.</p>
    {#if inputTooLong}<p id="public-link-limit" class="notice" role="alert">That input was too long and wasn’t used. Enter a shorter link or selection.</p>{/if}
    {#if kind === 'link'}
      <label for="public-link-displayed">Displayed link text (optional)</label>
      <input id="public-link-displayed" value={displayed} oninput={(event) => edit('displayed', event.currentTarget)}
        onpaste={(event) => paste('displayed', event)} disabled={!ready} placeholder="portal.example"
        aria-invalid={displayedTooLong || undefined} aria-describedby={displayedTooLong ? 'public-displayed-help public-displayed-limit' : 'public-displayed-help'}
        spellcheck="false" autocomplete="off" />
      <p id="public-displayed-help" class="input-help">If the link showed a site name or address, paste that text here to compare the names.</p>
      {#if displayedTooLong}<p id="public-displayed-limit" class="notice" role="alert">That text was too long and wasn’t used. Enter a shorter displayed address, or clear the form.</p>{/if}
    {/if}
    <div class="actions">
      <button class="primary" type="submit" disabled={!canReview}>Review links</button>
      <button class="btn" type="button" disabled={!ready} onclick={useExample}>Use a fictional example</button>
      <button class="btn" type="button" disabled={!ready} onclick={reset}>Clear input and results</button>
    </div>
    {#if exampleLoaded && !inspection && canReview}<p role="status">Example loaded. Choose <strong>Review links</strong> to see how the three site names relate.</p>{/if}
  </form>

  {#if inspection?.state === 'unavailable'}<p role="alert">{inspection.message}</p>{/if}
  {#if inspection?.state === 'reviewed'}
    {#key inspection}
    <section class="results" aria-label="Parsed links">
      <p role="status">{inspection.intake.links.length ? `${inspection.intake.links.length} ${inspection.intake.links.length === 1 ? 'address' : 'addresses'} found in your input.` : 'No supported HTTP or HTTPS links were found.'}</p>
      {#if inspection.intake.bounded}<p role="status">Only part of this input was reviewed. Try a smaller selection to see the rest.</p>{/if}
      {#if exampleLoaded}
        <p>The example displays <code>{inspection.intake.links[0]?.displayedHostname}</code>, but the link names <code>{inspection.intake.links[0]?.hostname}</code>. The link also contains the address <code>{inspection.intake.links[1]?.hostname}</code> in its <code>next</code> field. That address was found in the text, not by following a redirect.</p>
      {/if}
      {#if inspection.intake.limitations.length}<ul>{#each inspection.intake.limitations as limitation}<li>{limitation}</li>{/each}</ul>{/if}
      {#each inspection.intake.links as link, index (link.id)}
        {@const exactUrl = targets.get(link.id)}
        {@const parentIndex = link.parentId ? inspection.intake.links.findIndex(item => item.id === link.parentId) : -1}
        <article aria-labelledby={`public-parsed-${link.id}`}>
          <h3 id={`public-parsed-${link.id}`}>Link {index + 1}{link.parentId ? ' · inside another link' : ''}</h3>
          <dl>
            <div><dt>Hostname</dt><dd><code>{link.hostname}</code><button type="button" class="btn small" aria-label={`Copy hostname for link ${index + 1}`} onclick={() => void copy(link.hostname)}>Copy hostname</button></dd></div>
            <div><dt>Registrable domain</dt><dd><code>{link.registrationDomain}</code></dd></div>
            {#if link.displayedHostname}<div><dt>Displayed hostname</dt><dd><code>{link.displayedHostname}</code> · {link.displayedDestination === 'same_host' ? 'Same hostname' : 'Different hostname'}</dd></div>{/if}
            {#if kind === 'link' && displayed.trim() && !link.parentId && !link.displayedHostname}<div><dt>Displayed text</dt><dd>No site name could be read from this text.</dd></div>{/if}
            {#if parentIndex >= 0}<div><dt>Found inside</dt><dd>Link {parentIndex + 1}</dd></div>{/if}
          </dl>
          {#if exactUrl}<details>
            <summary>Reveal parsed URL for link {index + 1}</summary>
            <p>This is the address as the inspector read it. It may differ from what you pasted and may contain private details.</p>
            <pre>{exactUrl}</pre>
            <button type="button" class="btn small" onclick={() => void copy(exactUrl)} aria-label={`Copy parsed URL for link ${index + 1}`}>Copy parsed URL</button>
          </details>{:else}<p>Parsed URL unavailable.</p>{/if}
          {#if link.authorisation}<details><summary>Sign-in settings in the link</summary><AuthorisationLinkFacts review={link.authorisation} /></details>{/if}
        </article>
      {/each}
    </section>
    {/key}
  {/if}
  {#if copyStatus}<p role="status">{copyStatus}</p>{/if}
</section>

<style>
  .inspector{min-width:0;padding-block:20px;overflow-wrap:anywhere}
  form{display:grid;gap:10px;max-width:76ch}
  fieldset{display:flex;flex-wrap:wrap;gap:12px 20px;border:0;padding:0;margin:0 0 8px}
  legend,label{font-weight:650}.choice{display:flex;align-items:center;gap:8px;min-height:44px}
  textarea,input{max-width:100%;min-width:0}textarea{width:100%;resize:vertical}
  .input-help{margin:0;color:var(--muted);font-size:var(--text-xs)}
  .notice{margin:0;color:var(--amber)}
  .actions{display:flex;gap:10px;flex-wrap:wrap;margin-block:10px}
  .results{margin-top:18px}article{border-top:1px solid var(--border);padding-block:18px}
  h3{margin:0 0 12px}dl{display:grid;gap:8px;margin:0}dl>div{display:grid;grid-template-columns:11rem minmax(0,1fr);gap:8px}
  dt{color:var(--muted)}dd{margin:0;min-width:0}dd>button{margin-left:10px}
  details{margin-top:14px}summary{cursor:pointer;min-height:44px;align-content:center}pre{max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere}
  @media(max-width:700px){dl>div{grid-template-columns:1fr;gap:3px}dd>button{display:block;margin:8px 0 0}}
  @media print{.inspector{display:none!important}}
</style>
