<script lang="ts">
  import { onDestroy } from 'svelte';
  import { inspectRegistryAuthorityEdition, REGISTRY_AUTHORITY_EDITIONS, registryAuthorityRegistrarId, type RegistryAuthorityEdition, type RegistryAuthorityEditionKind } from '../../../../packages/investigation/registry-authority-edition.mts';

  let { tld, domain, registrarId }: { tld: string; domain: string; registrarId: string } = $props();
  const kinds = Object.keys(REGISTRY_AUTHORITY_EDITIONS) as RegistryAuthorityEditionKind[];
  let kind = $state<RegistryAuthorityEditionKind>('root');
  let previousId = $state('');
  let declaredDate = $state('');
  const previousRegistrarId = $derived(registryAuthorityRegistrarId(previousId.trim()));
  let result = $state.raw<RegistryAuthorityEdition | null>(null);
  let status = $state('');
  let busy = $state(false);
  let generation = 0;

  function clear() {
    generation++;
    result = null;
    status = '';
    busy = false;
  }
  onDestroy(clear);

  async function read(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    clear();
    const request = generation;
    const selection = { kind, tld, domain, declaredDate, previousRegistrarId: previousId.trim(), currentRegistrarId: registrarId };
    const limit = REGISTRY_AUTHORITY_EDITIONS[kind].maxBytes;
    if (!file.size || file.size > limit) {
      status = `Select a non-empty file no larger than ${limit / 1024} KiB.`;
      return;
    }
    busy = true;
    status = 'Reading the selected file locally…';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (request !== generation) return;
      const next = await inspectRegistryAuthorityEdition({ ...selection, bytes });
      if (request !== generation) return;
      result = next;
      status = 'Selected edition reviewed.';
    } catch {
      if (request === generation) status = 'Could not read this source edition. Check the selected format, scope and file limits.';
    } finally {
      if (request === generation) busy = false;
    }
  }
</script>

<section aria-label="Review a selected registry edition" aria-busy={busy}>
  <p>Compare one .{tld} source file. Nothing is uploaded, fetched or added to this Lookup. Only select a copy you are permitted to use.</p>
  <label>Edition format
    <select bind:value={kind} onchange={clear}>
      {#each kinds as option (option)}<option value={option}>{REGISTRY_AUTHORITY_EDITIONS[option].label}</option>{/each}
    </select>
  </label>
  <p><a href={REGISTRY_AUTHORITY_EDITIONS[kind].url} target="_blank" rel="noopener noreferrer">Open publisher source (external)</a></p>
  {#if kind === 'transfers'}
    <p>Current registrar ID from this Lookup: {registrarId || 'not published'}. A notice names an accreditation termination, not the date this domain transferred.</p>
    <label>Earlier observed registrar ID
      <input type="text" inputmode="numeric" maxlength="8" bind:value={previousId} oninput={clear} />
    </label>
  {:else if kind === 'metrica'}
    <p>Select a previously obtained TLD response, not credentials. Counts refer to reported abuse and observed delegations on each date, not to this domain.</p>
  {:else if kind === 'zone'}
    <p>Choose a permitted extract from one dated edition, not a full compressed archive. Only exact delegation rows for {domain} are shown.</p>
    <label>Edition date from your source (UTC) <input type="date" bind:value={declaredDate} oninput={clear} /></label>
  {/if}
  <label>Choose source edition
    <input type="file" accept={kind === 'transfers' ? '.html,.htm,text/html' : kind === 'zone' ? '.zone,.txt,text/plain' : '.json,application/json'} onchange={read}
      disabled={(kind === 'zone' && (!declaredDate || domain.split('.').length !== 2)) || (kind === 'transfers' && (!registrarId || !previousRegistrarId || previousRegistrarId === registrarId))} />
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
        {@const latest = result.days[0]!}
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
    <button class="btn" type="button" onclick={clear}>Clear selected edition</button>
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
</style>
