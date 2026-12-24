<script lang="ts">
  import { onDestroy } from 'svelte';
  import { compareSelectedRegistryEditions, REGISTRY_AUTHORITY_EDITIONS, registryAuthorityRegistrarId,
    type RegistryAuthorityEditionKind, type SelectedRegistryEdition } from '../../../../packages/investigation/registry-authority-edition.mts';
  import { inspectRegistryEditionOffThread } from '#lib/registry-authority-edition-worker.ts';

  let { tld, domain, registrarId }: { tld: string; domain: string; registrarId: string } = $props();
  const kinds = Object.keys(REGISTRY_AUTHORITY_EDITIONS) as RegistryAuthorityEditionKind[];
  let kind = $state<RegistryAuthorityEditionKind>('root');
  let previousId = $state('');
  let declaredDate = $state('');
  let comparisonDate = $state('');
  let comparisonOpen = $state(false);
  const previousRegistrarId = $derived(registryAuthorityRegistrarId(previousId.trim()));
  let first = $state.raw<SelectedRegistryEdition | null>(null);
  let second = $state.raw<SelectedRegistryEdition | null>(null);
  const result = $derived(first?.edition);
  const comparison = $derived(first && second ? compareSelectedRegistryEditions(first, second) : null);
  const pageSize = 14;
  let page = $state(0);
  let status = $state('');
  let pending = $state<'first' | 'second' | null>(null);
  let job: AbortController | null = null;
  let firstInput: HTMLInputElement;

  function cancel() {
    const active = job;
    job = null;
    active?.abort();
    pending = null;
  }

  function clear(side?: 'first' | 'second') {
    if (!side || pending === side) cancel();
    if (side !== 'second') first = null;
    if (side !== 'first') second = null;
    if (!pending) status = '';
    page = 0;
    if (!side) comparisonOpen = false;
  }
  onDestroy(cancel);

  async function read(event: Event, side: 'first' | 'second') {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    cancel();
    clear(side);
    const selection = { kind, tld, domain, declaredDate: side === 'first' ? declaredDate : comparisonDate,
      previousRegistrarId: previousId.trim(), currentRegistrarId: registrarId };
    const limit = REGISTRY_AUTHORITY_EDITIONS[kind].maxBytes;
    if (!file.size || file.size > limit) {
      status = `Select a non-empty file no larger than ${limit / 1024} KiB.`;
      return;
    }
    const controller = new AbortController();
    job = controller;
    pending = side;
    status = 'Reading the selected edition in the background…';
    try {
      const next = await inspectRegistryEditionOffThread({ selection, file }, controller.signal);
      if (job !== controller) return;
      if (side === 'first') first = next;
      else second = next;
      status = first && second ? 'Edition comparison ready.' : 'Selected edition reviewed.';
    } catch (error) {
      if (job === controller) status = error instanceof Error ? error.message : 'Could not read this source edition.';
    } finally {
      if (job === controller) { pending = null; job = null; }
    }
  }
  const accept = $derived(kind === 'transfers' ? '.html,.htm,text/html' : kind === 'zone' ? '.zone,.txt,text/plain' : '.json,application/json');
  const scopeUnavailable = $derived((kind === 'zone' && domain.split('.').length !== 2)
    || (kind === 'transfers' && (!registrarId || !previousRegistrarId || previousRegistrarId === registrarId)));
</script>

<section aria-label="Review a selected registry edition">
  <p>Review one .{tld} source file or compare two of the same format. Nothing is uploaded, fetched or added to this Lookup. Only select copies you are permitted to use.</p>
  <label>Edition format
    <select bind:value={kind} onchange={() => { declaredDate = ''; comparisonDate = ''; clear(); }}>
      {#each kinds as option (option)}<option value={option}>{REGISTRY_AUTHORITY_EDITIONS[option].label}</option>{/each}
    </select>
  </label>
  <p><a href={REGISTRY_AUTHORITY_EDITIONS[kind].url} target="_blank" rel="noopener noreferrer">Open publisher source (external)</a></p>
  {#if kind === 'transfers'}
    <p>Current registrar ID from this Lookup: {registrarId || 'not published'}. A notice names an accreditation termination, not the date this domain transferred.</p>
    <label>Earlier observed registrar ID
      <input type="text" inputmode="numeric" maxlength="8" bind:value={previousId} oninput={() => clear()} />
    </label>
  {:else if kind === 'metrica'}
    <p>Select a previously obtained TLD response, not credentials. Counts refer to reported abuse and observed delegations on each date, not to this domain.</p>
  {:else if kind === 'zone'}
    <p>Choose a permitted extract from one dated edition, not a full compressed archive. Only exact delegation rows for {domain} are shown.</p>
    <label>Edition date from your source (UTC) <input type="date" bind:value={declaredDate} oninput={() => clear('first')} /></label>
  {/if}
  {#if kind !== 'root' && kind !== 'zone'}
    <label>Edition date from your source (UTC, optional) <input type="date" bind:value={declaredDate} oninput={() => clear('first')} /></label>
  {/if}
  <label>Choose source edition
    <input bind:this={firstInput} type="file" {accept} onchange={event => void read(event, 'first')} disabled={scopeUnavailable || kind === 'zone' && !declaredDate} />
  </label>
  <p role="status">{status}</p>
  {#if result}
    {#if result.kind === 'zone'}
      <p>Analyst-declared edition date: {result.declaredDate}.</p>
      {#if result.nameservers.length}
        <p>Delegation nameservers in this extract for {domain}{result.capped ? ' (capped)' : ''}:</p>
        <ul>{#each result.nameservers as server (server)}<li>{server}</li>{/each}</ul>
      {:else}<p>No comparable exact delegation row in this extract.</p>{/if}
      {#if result.unsupported}<p>{result.unsupported} rows were outside the supported subset.</p>{/if}
      <p>A zone extract is historical context. An omitted row does not establish absence or availability.</p>
    {:else if result.kind === 'transfers'}
      {#if result.matches.length}
        <ul>{#each result.matches as match}<li>Registrar IDs {match.previous} → {match.current} · accreditation terminated {match.terminatedOn}</li>{/each}</ul>
        <p>A matching pair is context, not evidence that this domain was included or who controlled it.</p>
      {:else}<p>No comparable entry for this registrar pair in the selected notice table.</p>{/if}
      {#if result.unreviewed}<p>{result.unreviewed} rows could not be compared, including notices with multiple gaining registrars.</p>{/if}
    {:else if result.kind === 'metrica'}
      {#if result.days.length}
        {const latest = $derived(result.days[0]!)}
        <p>{latest.day} · {latest.reportedPhishing} domains reported for phishing · {latest.reportedAbuse} reported for any covered abuse · {latest.delegations} delegations observed.</p>
        {#if result.days.length > 1}
          <details><summary>Earlier dates in this file ({result.days.length - 1})</summary>
            <ul>{#each result.days.slice(1) as day (day.day)}
              <li>{day.day} · {day.reportedPhishing} reported for phishing · {day.reportedAbuse} reported for abuse · {day.delegations} delegations</li>
            {/each}</ul>
          </details>
        {/if}
      {:else}<p>{result.matched ? 'No daily records in this file.' : `This response does not cover .${tld}.`}</p>{/if}
    {:else}
      {#if result.kind === 'root'}<p>Edition timestamp declared by the file: <time datetime={result.generatedAt ?? undefined}>{result.generatedAt}</time>.</p>{/if}
      {#if result.state !== 'reported'}
        <p>{result.state === 'multiple' ? `Multiple entries for .${tld}; none was chosen.` : `No entry for .${tld} in this file.`}</p>
      {:else}
        <dl>
          {#if result.kind === 'root'}
            <dt>Delegation manager</dt><dd>{result.manager ?? 'Not reported'}</dd>
            <dt>Root record type / status</dt><dd>{result.tldType ?? 'Not reported'} / {result.tldStatus ?? 'Not reported'}</dd>
          {:else}
            <dt>Agreement operator</dt><dd>{result.operator ?? 'Not reported'}</dd>
            <dt>Agreement signed</dt><dd>{result.agreementOn ?? 'Not reported'}</dd>
            <dt>Agreement marked terminated</dt><dd>{result.terminated === null ? 'Not reported' : result.terminated ? 'Yes' : 'No'}</dd>
          {/if}
          <dt>Delegation date</dt><dd>{result.delegationOn ?? 'Not reported'}</dd>
          <dt>Removal date</dt><dd>{result.removedOn ?? 'Not reported'}</dd>
        </dl>
      {/if}
      <p>A TLD record is not evidence that an individual domain exists, was removed or is controlled by the listed organisation.</p>
    {/if}
    <p>SHA-256 of the selected bytes (identifies this copy; does not verify the publisher): <code>{result.digestSha256}</code></p>
  {/if}
  {#if first || comparisonOpen}
    <details class="disclosure" bind:open={comparisonOpen} ontoggle={event => {
      if (!event.currentTarget.open && (second || pending === 'second')) clear('second');
    }}>
      <summary>Compare a second edition</summary>
      {#if comparisonOpen}
        {#if kind !== 'root'}
          <label>Comparison edition date (UTC{kind === 'zone' ? '' : ', optional'})
            <input type="date" bind:value={comparisonDate} oninput={() => clear('second')} />
          </label>
        {/if}
        <label>Choose comparison edition
          <input type="file" {accept} onchange={event => void read(event, 'second')}
            disabled={!first || scopeUnavailable || kind === 'zone' && !comparisonDate} />
        </label>
        {#if first && second && comparison}
          <section aria-label="Registry edition comparison">
            <p>Exact scope: {comparison.scope}. Values concern these copies only. Missing or incomplete rows are not removals.</p>
            <dl class="edition-dates">
              <dt>Edition A</dt><dd>{first.date ?? 'Date not supplied'}{first.date ? (first.dateBasis === 'file' ? ' · file timestamp' : ' · analyst-declared') : ''} · <code>{first.edition.digestSha256}</code></dd>
              <dt>Edition B</dt><dd>{second.date ?? 'Date not supplied'}{second.date ? (second.dateBasis === 'file' ? ' · file timestamp' : ' · analyst-declared') : ''} · <code>{second.edition.digestSha256}</code></dd>
            </dl>
            {#if comparison.sameBytes}<p>Both selections have identical bytes.</p>{/if}
            {#if comparison.rows.length}
              <ul class="comparison-rows">
                {#each comparison.rows.slice(page * pageSize, (page + 1) * pageSize) as row (row.label)}
                  <li>
                    <p><strong>{row.label}</strong> · {row.state === 'same' ? 'Same retained values' : row.state === 'different' ? 'Retained values differ' : 'Not comparable'}</p>
                    <dl><dt>Edition A</dt><dd>{row.left ?? 'Not reported'}</dd><dt>Edition B</dt><dd>{row.right ?? 'Not reported'}</dd></dl>
                  </li>
                {/each}
              </ul>
              {#if comparison.rows.length > pageSize}
                <div class="pagination">
                  <button class="btn" type="button" disabled={page === 0} onclick={() => page--}>Previous rows</button>
                  <span>Rows {page * pageSize + 1}–{Math.min((page + 1) * pageSize, comparison.rows.length)} of {comparison.rows.length}</span>
                  <button class="btn" type="button" disabled={(page + 1) * pageSize >= comparison.rows.length} onclick={() => page++}>Next rows</button>
                </div>
              {/if}
            {:else}<p>No comparable rows were reported in the selected editions.</p>{/if}
          </section>
        {/if}
      {/if}
    </details>
  {/if}
  {#if pending || first || second}
    <button class="btn" type="button" onclick={() => { clear(); firstInput?.focus(); }}>{pending ? 'Cancel edition review' : 'Clear selected edition review'}</button>
  {/if}
</section>

<style>
  section { display: grid; gap: 8px; padding-block: 8px; min-width: 0; overflow-wrap: anywhere; }
  label { display: grid; gap: 4px; }
  input, select { max-width: 100%; min-width: 0; }
  p { margin: 0; color: var(--muted); }
  dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4px 12px; margin: 0; }
  dt { color: var(--muted); }
  dd { margin: 0; }
  button { justify-self: start; }
  details > label { margin-block: 8px; }
  .edition-dates { grid-template-columns: auto minmax(0,1fr); }
  .comparison-rows { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .comparison-rows > li { padding: 8px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  .comparison-rows dl { grid-template-columns: auto minmax(0,1fr); margin-top: 4px; }
  .pagination { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
</style>
