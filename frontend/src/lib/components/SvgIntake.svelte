<script lang="ts">
  import { onDestroy } from 'svelte';
  import LocalFileInput from './LocalFileInput.svelte';
  import Pagination from './Pagination.svelte';
  import { MAX_SVG_INTAKE_BYTES, inspectSelectedSvg } from '../../../../packages/investigation/svg-intake.mts';

  let { onselect, disabled }: { onselect: (hostname: string) => void | Promise<void>; disabled: boolean } = $props();
  let file = $state.raw<File | null>(null);
  let result = $state.raw<Awaited<ReturnType<typeof inspectSelectedSvg>> | null>(null);
  let pending = $state(false), error = $state(''), page = $state(1);
  let generation = 0;
  const pageSize = 10;

  function clear() { generation++; result = null; error = ''; pending = false; page = 1; }
  onDestroy(clear);
  async function review() {
    if (!file || pending || disabled) return;
    const selected = file;
    clear();
    const turn = generation;
    pending = true;
    let bytes: Uint8Array | undefined;
    try {
      bytes = new Uint8Array(await selected.arrayBuffer());
      if (turn !== generation) return;
      const next = await inspectSelectedSvg(bytes);
      if (turn === generation) result = next;
    } catch {
      if (turn === generation) error = 'Could not review this SVG. Use an uncompressed UTF-8 SVG without a document type declaration, within the shown limit.';
    } finally {
      bytes?.fill(0);
      if (turn === generation) pending = false;
    }
  }
</script>

<div class="review">
  <p>Review literal links and wording in an SVG without drawing it. This does not show what the original looked like or where a browser would navigate.</p>
  <LocalFileInput label="Select SVG" accept=".svg,image/svg+xml" maximumBytes={MAX_SVG_INTAKE_BYTES} bind:file {disabled} onselect={clear} />
  <button type="button" class="btn" disabled={!file || pending || disabled} onclick={() => void review()}>{pending ? 'Reviewing SVG…' : 'Review SVG locally'}</button>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <p role="status">{result.links.length} literal HTTP(S) links admitted · {result.omittedLinks} link declarations not reviewed.</p>
    {#if result.dynamicMarkup}<p>Active or embedded markup was declared and was not run.</p>{/if}
    {#if result.otherReferences}<p>Other resources or style references were not interpreted or requested.</p>{/if}
    {#if result.cappedText}<p>Text review reached its limit.</p>{/if}
    {#if result.actionHints.length}<p>Wording to review: {result.actionHints.map(hint => hint.replaceAll('_', ' ')).join(', ')}.</p>{/if}
    {#if result.links.length}
      <ol start={(page - 1) * pageSize + 1}>
        {#each result.links.slice((page - 1) * pageSize, page * pageSize) as link}
          <li><strong>{link.origin}</strong>
            {#if link.comparison === 'different_host'}<p>Link text names {link.displayedHostname}, a different hostname.</p>{/if}
            {#if link.hasPrivateLocation}<p>Path, query or fragment omitted.</p>{/if}
            <button type="button" class="btn small" {disabled} onclick={() => void onselect(link.hostname)}>Use {link.hostname} in Lookup</button>
          </li>
        {/each}
      </ol>
      {#if result.links.length > pageSize}<Pagination currentPage={page} pageCount={Math.ceil(result.links.length / pageSize)} setPage={next => page = next} ariaLabel="SVG link pages" />{/if}
    {/if}
    <p>Selected bytes: <code>{result.digestSha256}</code>. This review is not saved or exported.</p>
  {/if}
</div>

<style>
  .review, li { display: grid; gap: 8px; min-width: 0; overflow-wrap: anywhere; }
  .review { padding: 12px var(--card-pad); }
  p { margin: 0; color: var(--muted); font-size: var(--text-xs); }
  ol { margin: 0; padding-inline-start: 24px; }
  li { display: list-item; margin-block: 8px; }
  li button { display: block; margin-block: 4px; }
  button { justify-self: start; max-width: 100%; white-space: normal; }
</style>
