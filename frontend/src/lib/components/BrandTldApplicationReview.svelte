<script lang="ts">
  import { onDestroy } from 'svelte';
  import { MAX_APPLICATION_CSV_BYTES, brandApplicationLabels, compareTldApplicationCsv, compareTldApplicationEditions, type EditionChange, type EditionRecordComparison } from '#lib/analysis/tld-application-review.ts';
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
  onDestroy(() => { revision++; editionRevision++; });

  // Two explicitly selected editions; neither is treated as the current register.
  let earlierFile = $state<File | null>(null), laterFile = $state<File | null>(null);
  let earlierDate = $state(''), laterDate = $state('');
  let editions = $state.raw<(ReturnType<typeof compareTldApplicationEditions> & { earlierDigest: string; laterDigest: string; earlierDate: string; laterDate: string }) | null>(null);
  let editionBusy = $state(false), editionError = $state(''), editionPage = $state(1);
  let editionRevision = 0;
  const editionId = `${id}-editions`;
  const CHANGE_TEXT: Record<EditionChange, string> = {
    not_in_later: 'Not in the later file', not_in_earlier: 'Not in the earlier file',
    ambiguous_in_earlier: 'Unreadable or conflicting rows in the earlier file', ambiguous_in_later: 'Unreadable or conflicting rows in the later file', string_changed: 'String changed',
    status_changed: 'Status changed', contention_changed: 'Contention set changed', applicant_changed: 'Applicant changed', unchanged: 'Unchanged',
  };
  const ROLE_TEXT = { original: 'original string', replacement: 'designated replacement string', unstated: 'role not stated' } as const;

  function validDate(value: string) {
    return normalizeExplicitIsoTimestamp(`${value}T00:00:00.000Z`)?.slice(0, 10) === value && value <= new Date().toISOString().slice(0, 10);
  }
  function clearEditions() { editionRevision++; editionBusy = false; editions = null; editionError = ''; editionPage = 1; }
  async function readCsv(selected: File) {
    if (!selected.size || selected.size > MAX_APPLICATION_CSV_BYTES) throw new TypeError('Choose non-empty Applications CSVs within the byte limit.');
    const data = new Uint8Array(await selected.arrayBuffer());
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), digest: await sha256ArtifactBytes(data) };
    } finally {
      data.fill(0);
    }
  }
  async function compareEditions() {
    if (!earlierFile || !laterFile || editionBusy) return;
    clearEditions();
    const selected = [earlierFile, laterFile] as const, dates = [earlierDate, laterDate] as const;
    const selectedTerms = labels.split(/\r?\n/u).map(term => term.trim()).filter(Boolean);
    const token = editionRevision;
    editionBusy = true;
    try {
      if (!dates.every(validDate)) throw new TypeError('Enter the date you obtained each file, not a future date.');
      if (dates[0] > dates[1]) throw new TypeError('The earlier edition was obtained after the later one. Swap the files or correct the dates.');
      const [earlier, later] = [await readCsv(selected[0]), await readCsv(selected[1])];
      if (editionRevision !== token) return;
      if (earlier.digest === later.digest) throw new TypeError('Both selections are the same file, so there is nothing to compare.');
      const comparison = compareTldApplicationEditions(earlier.text, later.text, selectedTerms);
      editions = { ...comparison, earlierDigest: earlier.digest, laterDigest: later.digest, earlierDate: dates[0], laterDate: dates[1] };
    } catch (cause) {
      if (editionRevision === token) editionError = cause instanceof Error ? cause.message : 'The selected editions could not be compared.';
    } finally {
      if (editionRevision === token) editionBusy = false;
    }
  }
  function recordChange(entry: EditionRecordComparison, change: EditionChange) {
    if (change === 'status_changed') return `Status ${entry.earlier?.status} → ${entry.later?.status}${entry.finalStatus ? ' (a final status in the later file)' : ''}`;
    if (change === 'string_changed') return `String .${entry.earlier?.label} → .${entry.later?.label}`;
    if (change === 'contention_changed') return `Contention set ${entry.earlier?.contention || 'none listed'} → ${entry.later?.contention || 'none listed'}`;
    if (change === 'applicant_changed') return `Applicant ${entry.earlier?.applicant} → ${entry.later?.applicant}`;
    if (change === 'not_in_later') return 'Not in the later file · this is not a withdrawal, deactivation or delegation';
    if (change === 'not_in_earlier') return 'Not in the earlier file';
    if (change === 'ambiguous_in_earlier' || change === 'ambiguous_in_later') {
      return `The ${change === 'ambiguous_in_later' ? 'later' : 'earlier'} file has rows for this application that disagree, so it is present but not compared`;
    }
    return `Unchanged · ${entry.later?.status}`;
  }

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
      <textarea rows="4" maxlength="4800" value={labels} oninput={event => { terms = event.currentTarget.value; clear(); clearEditions(); }} required spellcheck="false"></textarea>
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

<section class="card application-review" aria-labelledby={editionId}>
  <h3 id={editionId}>Compare two dated application editions</h3>
  <p>Select two Applications CSVs you downloaded on different dates. Records pair by application ID and, where both files state an application type, by original or replacement role. The labels above choose which records are listed.</p>
  <form onsubmit={event => { event.preventDefault(); void compareEditions(); }}>
    <LocalFileInput label="Select earlier Applications CSV" accept=".csv,text/csv" maximumBytes={MAX_APPLICATION_CSV_BYTES} bind:file={earlierFile} onselect={clearEditions} />
    <label>Date you obtained the earlier CSV<input type="date" required bind:value={earlierDate} oninput={clearEditions} /></label>
    <LocalFileInput label="Select later Applications CSV" accept=".csv,text/csv" maximumBytes={MAX_APPLICATION_CSV_BYTES} bind:file={laterFile} onselect={clearEditions} />
    <label>Date you obtained the later CSV<input type="date" required bind:value={laterDate} oninput={clearEditions} /></label>
    <button class="btn" type="submit" disabled={!earlierFile || !laterFile || editionBusy}>{editionBusy ? 'Reading selected files…' : 'Compare selected editions'}</button>
  </form>
  {#if editionError}<p role="alert">{editionError}</p>{/if}
  {#if editions}
    <p role="status">{editions.relevantTotal} application {editions.relevantTotal === 1 ? 'record' : 'records'} for {editions.labels.length} exact {editions.labels.length === 1 ? 'label' : 'labels'} across the two files.</p>
    <dl class="edition-scope">
      {#each [['Earlier', editions.editions.earlier, editions.earlierDate, editions.roles.earlier], ['Later', editions.editions.later, editions.laterDate, editions.roles.later]] as const as [name, scope, obtained, roles] (name)}
        <div><dt>{name} file</dt><dd>Obtained <time datetime={obtained}>{obtained}</time> (declared) · {scope.rows} rows · {scope.records} comparable records{#if scope.unreadable} · {scope.unreadable} unreadable{/if}{#if scope.conflicts} · {scope.conflicts} conflicting IDs withheld{/if}{#if scope.duplicates} · {scope.duplicates} repeated rows counted once{/if} · {roles ? 'states application types' : 'does not state application types'}</dd></div>
      {/each}
      <div><dt>Matching</dt><dd>{editions.pairing === 'id_and_role' ? 'By application ID and stated role' : 'By application ID only, because a file does not state application types'}{#if editions.roleUnpaired} · {editions.roleUnpaired} IDs with both an original and a replacement record could not be paired{/if}{#if editions.unrecognisedRoles} · {editions.unrecognisedRoles} records with an unfamiliar application type withheld{/if}{#if !editions.contentionCompared} · contention sets not compared, as a file has no contention column{/if}</dd></div>
      {#if editions.headers.added.length || editions.headers.removed.length}
        <div><dt>Columns</dt><dd>{#if editions.headers.added.length}Only in the later file: {editions.headers.added.join(', ')}.{/if}{#if editions.headers.removed.length}{' '}Only in the earlier file: {editions.headers.removed.join(', ')}.{/if}</dd></div>
      {/if}
      <div><dt>Whole files</dt><dd>{(Object.keys(CHANGE_TEXT) as EditionChange[]).map(change => `${CHANGE_TEXT[change]} ${editions!.counts[change]}`).join(' · ')}</dd></div>
    </dl>
    {#if editions.relevant.length}<ul aria-label="Compared application records">
      {#each editions.relevant.slice((editionPage - 1) * pageSize, editionPage * pageSize) as entry (JSON.stringify([entry.id, entry.role]))}
        <li><strong>.{(entry.later ?? entry.earlier)?.label ?? entry.ambiguousLabels.join(', .')}</strong> · {ROLE_TEXT[entry.role]} · application {entry.id}
          <ul>{#each entry.changes as change (change)}<li>{recordChange(entry, change)}</li>{/each}</ul></li>
      {/each}
    </ul>{/if}
    {#if editions.relevantTruncated}<p>Showing the first {editions.relevant.length} of {editions.relevantTotal} matching records.</p>{/if}
    <Pagination currentPage={editionPage} pageCount={Math.ceil(editions.relevant.length / pageSize)} setPage={value => editionPage = value} ariaLabel="Compared application record pages" />
    <details><summary>Selected file identities</summary><p>Earlier SHA-256 · <code>{editions.earlierDigest}</code></p><p>Later SHA-256 · <code>{editions.laterDigest}</code></p></details>
  {/if}
  <p>Each file is a dated copy, not the current register; Reveal Day counts describe that day only. A record missing from one file may reflect a filtered download or a later change; it is not a withdrawal, deactivation or delegation unless the other file states that status.</p>
</section>

<style>
  section,form,label{display:grid;gap:.65rem;min-width:0;overflow-wrap:anywhere}
  section{padding:1rem;font-size:var(--text-sm)}
  h3,p,ul,dl,dd{margin:0}
  .edition-scope{display:grid;gap:.4rem}
  dt{font-weight:600}
  li ul{margin-top:.25rem}
  ul{padding-inline-start:1.4rem}
  li+li{margin-top:.6rem}
  input,textarea{width:100%;max-width:36rem;min-width:0}
  textarea{resize:vertical}
  button{justify-self:start}
  summary{cursor:pointer}
</style>
