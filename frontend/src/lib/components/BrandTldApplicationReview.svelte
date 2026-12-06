<script lang="ts">
  import { onDestroy } from 'svelte';
  import { MAX_APPLICATION_CSV_BYTES, brandApplicationLabels, compareTldApplicationCsv } from '#lib/analysis/tld-application-review.ts';
  import type { BrandProfile } from '#lib/analysis/brand-profile-model.ts';
  import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';
  import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';
  import LocalFileInput from './LocalFileInput.svelte';
  import Pagination from './Pagination.svelte';

  let { active }: { active: BrandProfile } = $props();
  let file = $state<File | null>(null), date = $state(''), terms = $state<string | null>(null);
  let result = $state.raw<(ReturnType<typeof compareTldApplicationCsv> & { digest: string; selectedDate: string }) | null>(null);
  let busy = $state(false), error = $state(''), page = $state(1);
  let revision = 0;
  const id = $props.id();
  const labels = $derived(terms ?? brandApplicationLabels(active).join('\n'));
  const pageSize = 10;
  onDestroy(() => { revision++; });

  function clear() { revision++; busy = false; result = null; error = ''; page = 1; }
  async function review() {
    if (!file || busy) return;
    clear();
    const selected = file, selectedDate = date, selectedTerms = labels.split(/\r?\n/u).map(term => term.trim()).filter(Boolean);
    const token = revision;
    busy = true;
    let data: Uint8Array | undefined;
    try {
      if (normalizeExplicitIsoTimestamp(`${selectedDate}T00:00:00.000Z`)?.slice(0, 10) !== selectedDate
        || selectedDate > new Date().toISOString().slice(0, 10)) throw new TypeError('Enter the date you obtained the file, not a future date.');
      if (!selected.size || selected.size > MAX_APPLICATION_CSV_BYTES) throw new TypeError('Choose a non-empty Applications CSV within the byte limit.');
      data = new Uint8Array(await selected.arrayBuffer());
      if (revision !== token) return;
      const matches = compareTldApplicationCsv(new TextDecoder('utf-8', { fatal: true }).decode(data), selectedTerms);
      const digest = await sha256ArtifactBytes(data);
      if (revision === token) result = { ...matches, digest, selectedDate };
    } catch (cause) {
      if (revision === token) error = cause instanceof Error ? cause.message : 'The selected application file could not be compared.';
    } finally {
      data?.fill(0);
      if (revision === token) busy = false;
    }
  }
</script>

<section class="card application-review" aria-labelledby={id}>
  <h3 {id}>Compare top-level domain applications</h3>
  <p>From the <a href="https://newgtldprogram-aps.icann.org/applications" rel="noreferrer">official Applications register</a>, clear filters and download the Applications CSV. Only the rows in your file are reviewed, not the current register.</p>
  <form onsubmit={event => { event.preventDefault(); void review(); }}>
    <LocalFileInput label="Select Applications CSV" accept=".csv,text/csv" maximumBytes={MAX_APPLICATION_CSV_BYTES} bind:file onselect={clear} />
    <label>Date you obtained the CSV<input type="date" required bind:value={date} oninput={clear} /></label>
    <label>Exact labels to compare (one per line)
      <textarea rows="4" maxlength="4800" value={labels} oninput={event => { terms = event.currentTarget.value; clear(); }} required spellcheck="false"></textarea>
    </label>
    <button class="btn" type="submit" disabled={!file || busy}>{busy ? 'Reading selected file…' : 'Compare selected applications'}</button>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <p role="status">{result.matches.length} matching application {result.matches.length === 1 ? 'row' : 'rows'} for {result.labels.length} exact {result.labels.length === 1 ? 'label' : 'labels'} in this file.{#if result.unreadable || result.conflicts} Partial comparison: {result.unreadable} unreadable rows and {result.conflicts} conflicting matches withheld.{/if}</p>
    <p>Obtained <time datetime={result.selectedDate}>{result.selectedDate}</time> (declared) · {result.rows} input rows</p>
    {#if result.matches.length}<ul aria-label="Matching application records">
      {#each result.matches.slice((page - 1) * pageSize, page * pageSize) as entry (JSON.stringify([entry.id, entry.label]))}
        <li><strong>.{entry.label}</strong> · {entry.status}<br />{entry.applicant} · application {entry.id}</li>
      {/each}
    </ul>{/if}
    <Pagination currentPage={page} pageCount={Math.ceil(result.matches.length / pageSize)} setPage={value => page = value} ariaLabel="Application match pages" />
    <details><summary>Selected file identity</summary><p>SHA-256 · <code>{result.digest}</code></p></details>
  {/if}
  <p>Primary labels only. A match does not establish delegation, rights or grounds to object. Check current status and the applicable window in the <a href="https://newgtldprogram-aps.icann.org/help" rel="noreferrer">official programme guidance</a>.</p>
</section>

<style>
  section,form,label{display:grid;gap:.65rem;min-width:0;overflow-wrap:anywhere}
  section{padding:1rem;font-size:var(--text-sm)}
  h3,p,ul{margin:0}
  ul{padding-inline-start:1.4rem}
  li+li{margin-top:.6rem}
  input,textarea{width:100%;max-width:36rem;min-width:0}
  textarea{resize:vertical}
  button{justify-self:start}
  summary{cursor:pointer}
</style>
