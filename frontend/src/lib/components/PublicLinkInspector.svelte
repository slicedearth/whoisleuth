<script lang="ts">
  import { onMount } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import PublicLinkResult from './PublicLinkResult.svelte';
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
  // The worked example is reviewed separately, so showing it never replaces the visitor's input or result.
  let exampleOpen = $state(false);
  const example = inspectPublicLinks('link', PUBLIC_LINK_EXAMPLE.input, PUBLIC_LINK_EXAMPLE.displayedText);

  function clearResult() { generation += 1; inspection = null; copyStatus = ''; }
  type Field = 'input' | 'displayed';
  const byteLimit = (field: Field) => field === 'input' ? inputByteLimit : MAX_PUBLIC_LINK_URL_BYTES;
  function markTooLong(field: Field, tooLong: boolean) {
    if (field === 'input') inputTooLong = tooLong;
    else displayedTooLong = tooLong;
  }
  function reset() { clearResult(); input = ''; displayed = ''; inputTooLong = displayedTooLong = false; }
  function resetPage() { reset(); exampleOpen = false; }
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
    if (willUnload || from?.url.pathname !== to?.url.pathname) resetPage();
  });
  onMount(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resetPage(); };
    ready = true;
    addEventListener('pagehide', resetPage);
    addEventListener('pageshow', restore);
    return () => { ready = false; removeEventListener('pagehide', resetPage); removeEventListener('pageshow', restore); resetPage(); };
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
      <button class="btn" type="button" disabled={!ready} aria-expanded={exampleOpen} aria-controls={exampleOpen ? 'public-link-example' : undefined} onclick={() => { exampleOpen = !exampleOpen; }}>{exampleOpen ? 'Hide the worked example' : 'Show a worked example'}</button>
      <button class="btn" type="button" disabled={!ready} onclick={reset}>Clear input and results</button>
    </div>
  </form>
  <!-- Opens next to its toggle so it is in view; the visitor's review stays below, unchanged. -->
  {#if exampleOpen && example.state === 'reviewed'}
    <section id="public-link-example" class="example" aria-label="Worked example">
      <h3>Worked example (fictional)</h3>
      <p>A message shows <code>{PUBLIC_LINK_EXAMPLE.displayedText}</code> as the link text, but the link is <code>{PUBLIC_LINK_EXAMPLE.input}</code>. It doesn’t change your input or result.</p>
      <PublicLinkResult intake={example.intake} displayedSupplied idPrefix="public-example" labelPrefix="example" nested copy={(value) => void copy(value)} />
    </section>
  {/if}

  {#if inspection?.state === 'unavailable'}<p role="alert">{inspection.message}</p>{/if}
  {#if inspection?.state === 'reviewed'}
    {#key inspection}
    <section class="results" aria-label="Parsed links">
      <p role="status">{inspection.intake.links.length ? `${inspection.intake.links.length} ${inspection.intake.links.length === 1 ? 'address' : 'addresses'} found in your input.` : 'No supported HTTP or HTTPS links were found.'}</p>
      {#if inspection.intake.bounded}<p role="status">Only part of this input was reviewed. Try a smaller selection to see the rest.</p>{/if}
      {#if inspection.intake.limitations.length}<ul>{#each inspection.intake.limitations as limitation}<li>{limitation}</li>{/each}</ul>{/if}
      <PublicLinkResult intake={inspection.intake} displayedSupplied={kind === 'link' && !!displayed.trim()} idPrefix="public-parsed" copy={(value) => void copy(value)} />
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
  .results{margin-top:18px}
  .example{margin-block:24px 8px;padding-block:12px;border-block:2px solid var(--border)}.example h3{margin:0 0 8px}.example>p{margin:0}
  @media print{.inspector{display:none!important}}
</style>
