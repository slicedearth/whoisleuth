<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { MessageIntakeReport } from '../../../../packages/contracts/message-intake.mts';
  import { HAR_TIMING_PHASES } from '../../../../packages/contracts/har-review.mts';
  import { projectHarWaterfall, type HarRequestOrder } from '../../../../packages/investigation/har-waterfall.mts';
  import {
    harEntryReportsFailure, harEntryUsesWriteMethod, harHostDomainLabel, harHostGroupKey, harHostPageNote, harHostWriteMethodNote,
    harRecordedOrigins, summariseHarHosts,
  } from '../../../../packages/investigation/har-host-summary.mts';
  import type { HarLaterRequestState, HarRedirectProjection } from '../../../../packages/investigation/har-redirect-declarations.mts';
  import Pagination from './Pagination.svelte';
  import EvidenceTimestamp from './EvidenceTimestamp.svelte';
  let { report, harRedirects = null, headingTag = 'h4' }: {
    report: MessageIntakeReport; harRedirects?: HarRedirectProjection | null; headingTag?: 'h3' | 'h4';
  } = $props();
  const uid = $props.id();
  let page = $state(1);
  let order = $state<HarRequestOrder>('archive');
  const PAGE_SIZE = 20;
  const waterfall = $derived(projectHarWaterfall(report.harReview?.entries ?? [], order));
  // Showing one host group filters the existing rows, in their current order, before pagination. The group key is the
  // summary's own identity for the group, never a suffix match or the displayed origins.
  let hostFilter = $state<string | null>(null);
  let filterReturn: HTMLElement | null = null;
  let filterNote = $state<HTMLElement>();
  // A display-only record focus that uses the host summary's own failure and write-method criteria, so its counts and
  // the records it shows always agree. It composes with the host filter and order and applies before pagination.
  type RecordFocus = 'all' | 'failures' | 'writes';
  let recordFocus = $state<RecordFocus>('all');
  const FOCUS_PHRASES: Readonly<Record<RecordFocus, string>> = { all: '', failures: 'recorded failures', writes: 'write-method requests' };
  const FOCUS_LABELS: Readonly<Record<RecordFocus, string>> = { all: 'All', failures: 'Recorded failures', writes: 'Write-method requests' };
  const inHost = (row: (typeof waterfall.rows)[number], host: string | null) => host === null || harHostGroupKey(row.entry.origin) === host;
  const inFocus = (row: (typeof waterfall.rows)[number], focus: RecordFocus) =>
    focus === 'all' || (focus === 'failures' ? harEntryReportsFailure(row.entry) : harEntryUsesWriteMethod(row.entry));
  const hostRows = $derived(hostFilter === null ? waterfall.rows : waterfall.rows.filter(row => inHost(row, hostFilter)));
  const focusCounts = $derived({ all: hostRows.length, failures: hostRows.filter(row => inFocus(row, 'failures')).length, writes: hostRows.filter(row => inFocus(row, 'writes')).length });
  const rows = $derived(recordFocus === 'all' ? hostRows : hostRows.filter(row => inFocus(row, recordFocus)));
  const entries = $derived(rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE));
  function setRecordFocus(next: RecordFocus) { recordFocus = next; page = 1; jump = null; }
  async function showHost(key: string, event: MouseEvent) {
    filterReturn = event.currentTarget as HTMLElement;
    hostFilter = key; page = 1; jump = null;
    await tick(); filterNote?.focus();
  }
  async function clearHost() {
    const target = filterReturn;
    hostFilter = null; page = 1; filterReturn = null; jump = null;
    await tick(); if (target?.isConnected) target.focus();
  }
  // A jump from the redirect list shows a retained request record by its archive position, in the current order and
  // pages. If the host filter or the record focus hides that record, it is paused, said so, and restored by the return
  // control together with the previous page and focus. Any other navigation ends the jump. The generation guards focus
  // moves that were pending when a different archive was reviewed.
  type RequestJump = Readonly<{ sequence: number; previousFilter: string | null; previousFocus: RecordFocus; previousPage: number; origin: HTMLElement | null;
    pausedFilter: string | null; pausedFocus: RecordFocus | null }>;
  let jump = $state.raw<RequestJump | null>(null);
  let reviewGeneration = 0;
  const retainedSequences = $derived(new Set(waterfall.rows.map(row => row.entry.sequence)));
  async function showRequest(sequence: number, event: MouseEvent) {
    const record = waterfall.rows.find(row => row.entry.sequence === sequence);
    if (!record) return;
    const base = jump ?? { previousFilter: hostFilter, previousFocus: recordFocus, previousPage: page, pausedFilter: null, pausedFocus: null };
    const hostHides = !inHost(record, hostFilter);
    const focusHides = !inFocus(record, recordFocus);
    const pausedFilter = hostHides ? hostFilter : base.pausedFilter;
    const pausedFocus = focusHides ? recordFocus : base.pausedFocus;
    if (hostHides) hostFilter = null;
    if (focusHides) recordFocus = 'all';
    const shown = waterfall.rows.filter(row => inHost(row, hostFilter) && inFocus(row, recordFocus));
    page = Math.floor(shown.indexOf(record) / PAGE_SIZE) + 1;
    jump = { sequence, previousFilter: base.previousFilter, previousFocus: base.previousFocus, previousPage: base.previousPage,
      origin: event.currentTarget as HTMLElement, pausedFilter, pausedFocus };
    const generation = reviewGeneration;
    await tick();
    if (generation === reviewGeneration) document.getElementById(`${uid}-request-${sequence}`)?.focus();
  }
  async function returnFromJump() {
    const current = jump;
    if (!current) return;
    hostFilter = current.previousFilter; recordFocus = current.previousFocus; page = current.previousPage; jump = null;
    const generation = reviewGeneration;
    await tick();
    if (generation === reviewGeneration && current.origin?.isConnected) current.origin.focus();
  }
  function setRequestPage(next: number) { page = next; jump = null; }
  const LATER: Readonly<Record<HarLaterRequestState, string>> = {
    later_exact_request: 'started later with the same normalised request URL and is the only eligible match in this file. It is a candidate only, not shown to follow from this redirect',
    not_established: 'A later request with the exact declared URL is not established',
    ambiguous: 'More than one eligible later request has the exact declared URL, so none is identified',
  };
  const MAX_PAGE_ORIGIN_CHOICES = 100;
  // When the archive records no document request, the analyst may choose which
  // recorded origin was the page. The choice stays in page memory, is labelled
  // as theirs and is not added to the minimised report or its download.
  let selectedPageOrigin = $state('');
  $effect(() => { report.harReview; untrack(() => { selectedPageOrigin = ''; hostFilter = null; recordFocus = 'all'; filterReturn = null; page = 1; jump = null; reviewGeneration++; }); });
  const recordedOrigins = $derived(harRecordedOrigins(report.harReview?.entries ?? []));
  const hosts = $derived(summariseHarHosts(report.harReview?.entries ?? [], { selectedPageOrigin: selectedPageOrigin || null }));
  // A selection applies only when no document request was recorded, so the one summary already says whether it was.
  const pageRecorded = $derived(hosts.pageEvidence === 'document');
</script>

{#if report.documentReview}
  {const document = $derived(report.documentReview)}
  <section class="input-evidence" aria-label="Document extraction coverage">
    <svelte:element this={headingTag} class="heading">Document extraction</svelte:element>
    <p>{document.state}{document.pageCount !== null ? ` · Pages reviewed: ${document.reviewedPages} of ${document.pageCount}` : ' · Source parts, not rendered page layout'}</p>
    {#if document.notes.length}<ul>{#each document.notes as note}<li>{note}</li>{/each}</ul>{/if}
    <details><summary>Part identities ({document.parts.length})</summary>
      <p>Original part hashes identify selected bytes. Extracted text, links and decoded pixels identify derived content; they are not original page-byte hashes.</p>
      <ul>{#each document.parts as part}<li>{part.id}{part.page ? ` · page ${part.page}` : ''} · {part.kind} · {part.identity.replaceAll('_', ' ')} · {part.state}<br><code>{part.digestSha256}</code></li>{/each}</ul>
    </details>
  </section>
{/if}
{#if report.harReview}
  <section class="input-evidence" aria-label="Recorded HTTP sequence">
    <svelte:element this={headingTag} class="heading">Recorded HTTP sequence</svelte:element>
    <p>{report.harReview.entries.length} request records · {report.harReview.invalidEntries} invalid entries omitted. Request numbers identify their original archive position.</p>
    {#if hosts.groups.length}
      <section class="hosts" aria-label="Hosts contacted">
        <svelte:element this={headingTag === 'h3' ? 'h4' : 'h5'}>Hosts contacted</svelte:element>
        <p>{[harHostPageNote(hosts), harHostWriteMethodNote(hosts)].filter(Boolean).join(' ')}</p>
        {#if !pageRecorded && recordedOrigins.length}
          <label class="page-origin">Page origin
            <select bind:value={selectedPageOrigin}>
              <option value="">Not selected</option>
              {#each recordedOrigins.slice(0, MAX_PAGE_ORIGIN_CHOICES) as origin (origin)}<option value={origin}>{origin}</option>{/each}
            </select>
            {#if recordedOrigins.length > MAX_PAGE_ORIGIN_CHOICES}<small>The first {MAX_PAGE_ORIGIN_CHOICES} of {recordedOrigins.length} recorded origins are listed.</small>{/if}
          </label>
        {/if}
        <table>
          <thead><tr><th scope="col">Host</th><th scope="col">Requests</th><th scope="col">Write methods</th><th scope="col">Failures</th><th scope="col">Records</th></tr></thead>
          <tbody>
            {#each hosts.groups as group (group.label)}
              <tr data-domain={group.samePageDomain === null ? 'unknown' : group.samePageDomain ? 'page' : 'other'}>
                <th scope="row"><span>{group.label}</span><small>{harHostDomainLabel(group)} · {group.origins.map(origin => origin.origin).join(', ')}{group.omittedOrigins ? ` +${group.omittedOrigins} more` : ''}</small></th>
                <td>{group.requests}</td><td>{group.writeMethods}</td><td>{group.failures}</td>
                <td><button type="button" class="btn small" aria-pressed={hostFilter === group.label} aria-label={`Show request records for ${group.label}`} onclick={event => void showHost(group.label, event)}>Show</button></td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if hosts.omittedGroups || hosts.requestsWithoutOrigin}<p>{hosts.omittedGroups ? `${hosts.omittedGroups} more host groups are outside this summary. ` : ''}{hosts.requestsWithoutOrigin ? `${hosts.requestsWithoutOrigin} request${hosts.requestsWithoutOrigin === 1 ? '' : 's'} had no usable origin.` : ''}</p>{/if}
      </section>
    {/if}
    {#if harRedirects && (harRedirects.declarations.length || harRedirects.unreadable)}
      <section class="redirects" aria-label="Declared redirect destinations">
        <svelte:element this={headingTag === 'h3' ? 'h4' : 'h5'}>Declared redirect destinations</svelte:element>
        <p>A redirect response in a HAR reports its Location target. A declared destination does not show that it was followed. Only its origin is shown; paths and queries are not, and nothing is opened. This list is not saved or downloaded.</p>
        {#if harRedirects.declarations.length}
          <ul>
            {#each harRedirects.declarations as item (item.sequence)}
              {const candidate = $derived(item.laterMatch === 'later_exact_request' && item.laterSequence !== null && retainedSequences.has(item.laterSequence) ? item.laterSequence : null)}
              <li>
                <p>#{item.sequence} · status {item.status} · declared destination origin <code>{item.destinationOrigin}</code>. {#if item.laterMatch === 'later_exact_request'}Request #{item.laterSequence} {LATER[item.laterMatch]}.{:else}{LATER[item.laterMatch]}.{/if}</p>
                {#if retainedSequences.has(item.sequence) || candidate !== null}
                  <div class="jump-controls">
                    {#if retainedSequences.has(item.sequence)}<button type="button" class="btn small" aria-label={`Show request #${item.sequence}, the redirect response`} onclick={event => void showRequest(item.sequence, event)}>Show request #{item.sequence}</button>{/if}
                    {#if candidate !== null}<button type="button" class="btn small" aria-label={`Show candidate request #${candidate} for redirect #${item.sequence}`} onclick={event => void showRequest(candidate, event)}>Show candidate #{candidate}</button>{/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if harRedirects.omitted || harRedirects.unreadable}<p>{harRedirects.omitted ? `${harRedirects.omitted} more declared destination${harRedirects.omitted === 1 ? ' is' : 's are'} outside this preview. ` : ''}{harRedirects.unreadable ? `${harRedirects.unreadable} redirect response${harRedirects.unreadable === 1 ? '' : 's'} declared a destination that could not be read or is unsupported.` : ''}</p>{/if}
      </section>
    {/if}
    <label class="request-order">Request order
      <select bind:value={order} onchange={() => { page = 1; jump = null; }}>
        <option value="archive">Archive order</option>
        <option value="started">Reported start time</option>
      </select>
    </label>
    {#if waterfall.referenceTime}
      <p>Timing starts at <EvidenceTimestamp value={waterfall.referenceTime} label="earliest reported request time" />.
        {#if waterfall.rangeMs !== null}The track spans {waterfall.rangeMs} ms. Vertical marks show starts; bars show available total durations.{:else}The visual scale is unavailable; exact reported timings remain below.{/if}
      </p>
    {:else}<p>No usable start times were reported. Exact durations and phase details remain below.</p>{/if}
    {#if order === 'started'}<p>Records without a usable start time follow dated records. Tied starts retain archive order.</p>{/if}
    <div class="request-order">
      <label for={`${uid}-record-focus`}>Show records</label>
      <select id={`${uid}-record-focus`} value={recordFocus} onchange={event => setRecordFocus(event.currentTarget.value as RecordFocus)}>
        <option value="all">All ({focusCounts.all})</option>
        <option value="failures">Recorded failures ({focusCounts.failures})</option>
        <option value="writes">Write-method requests ({focusCounts.writes})</option>
      </select>
    </div>
    {#if recordFocus === 'failures'}<p>Recorded failures are requests with a reported failure or an HTTP status of 400 or above. A missing status alone is neither a failure nor a successful collection.</p>
    {:else if recordFocus === 'writes'}<p>Write-method requests use POST, PUT, PATCH or DELETE. The method alone does not show what a request sent or changed.</p>{/if}
    {#if hostFilter !== null || recordFocus !== 'all'}
      <div class="host-filter">
        <p bind:this={filterNote} tabindex="-1" role="status">Showing {rows.length} of {waterfall.rows.length} request records{#if hostFilter !== null}{' '}for <strong>{hostFilter}</strong>{/if}{recordFocus === 'all' ? '' : `, ${FOCUS_PHRASES[recordFocus]} only`}.</p>
        {#if hostFilter !== null}<button type="button" class="btn small" onclick={() => void clearHost()}>Show all hosts</button>{/if}
      </div>
    {/if}
    {#if !waterfall.rows.length}<p>No request records to display.</p>
    {:else if !entries.length}<p>No retained request record matches this view.{report.harReview.invalidEntries ? ` ${report.harReview.invalidEntries} invalid ${report.harReview.invalidEntries === 1 ? 'entry was' : 'entries were'} omitted from the archive and cannot be checked.` : ''}{waterfall.omittedEntries ? ` ${waterfall.omittedEntries} records outside the display bound are not checked.` : ''}</p>{/if}
    <ol class="request-records" aria-label="HTTP request records">
      {#each entries as row (row.entry.sequence)}
        {const entry = $derived(row.entry)}
        {const maximumPhase = $derived(Math.max(0, ...HAR_TIMING_PHASES.map(phase => entry.timings[phase] ?? 0)))}
        <li id={`${uid}-request-${entry.sequence}`} tabindex="-1">
          <strong>#{entry.sequence} · {entry.method} · {entry.origin ?? 'Origin unavailable'}</strong>
          {#if jump?.sequence === entry.sequence}
            <!-- The return control sits inside the shown record, so it is the next Tab stop after the focused record. -->
            <div class="request-jump">
              <p role="status">Showing request #{jump.sequence} from the declared redirect list.{#if jump.pausedFilter}{' '}The host filter for <strong>{jump.pausedFilter}</strong>{#if jump.pausedFocus}{' '}and the {FOCUS_LABELS[jump.pausedFocus]} view are{:else}{' '}is{/if}{' '}paused so the record can be shown.{:else if jump.pausedFocus}{' '}The {FOCUS_LABELS[jump.pausedFocus]} view is paused so the record can be shown.{/if}</p>
              <button type="button" class="btn small" onclick={() => void returnFromJump()}>Return to previous view</button>
            </div>
          {/if}
          <p><EvidenceTimestamp value={entry.startedAt} label="reported request time" /></p>
          <p>Status: {entry.status ?? 'unavailable'} · {entry.mimeCategory} · {entry.resourceType} · {entry.durationMs === null ? 'Duration unavailable' : `${entry.durationMs} ms`}{entry.reportedFailure ? ' · Failure reported' : ''}</p>
          <p>{row.offsetMs === null ? 'Start offset unavailable' : `Starts ${row.offsetMs} ms after the earliest reported request`}</p>
          {#if row.position}
            <div class="timing-track" aria-hidden="true">
              {#if row.position.durationPercent !== null}<span class="duration" style:left={`${row.position.startPercent}%`} style:width={`${row.position.durationPercent}%`}></span>{/if}
              <span class="start" style:left={`${row.position.startPercent}%`}></span>
            </div>
          {/if}
          <details><summary>Reported timings</summary><p>Bars compare the archive's phase durations within this request. TLS is included in connect; phase values are not added to replace the reported total duration.</p><dl>{#each HAR_TIMING_PHASES as phase}<div><dt>{phase === 'ssl' ? 'TLS (part of connect)' : phase === 'dns' ? 'DNS' : phase}</dt><dd>{entry.timings[phase] === null ? 'Unavailable' : `${entry.timings[phase]} ms`}{#if entry.timings[phase] !== null}<span class="phase-bar" aria-hidden="true" style:width={`${maximumPhase === 0 ? 0 : entry.timings[phase]! / maximumPhase * 100}%`}></span>{/if}</dd></div>{/each}</dl></details>
        </li>
      {/each}
    </ol>
    {#if waterfall.omittedEntries}<p>{waterfall.omittedEntries} additional records are outside the existing archive display bound.</p>{/if}
    {#if rows.length > PAGE_SIZE}<Pagination currentPage={page} pageCount={Math.ceil(rows.length / PAGE_SIZE)} setPage={setRequestPage} ariaLabel="HTTP sequence pages" />{/if}
  </section>
{/if}

<style>
  .input-evidence{display:grid;gap:12px;min-width:0}.heading,p{margin:0}.heading{font-size:var(--text-sm)}p,li,dt,dd{font-size:var(--text-xs);line-height:1.6;overflow-wrap:anywhere}ol,ul{display:grid;gap:12px;margin:0;padding-left:24px}ol>li{border-top:1px solid var(--border);padding-top:10px}ol>li>*+*{margin-top:8px}code{font-size:inherit;overflow-wrap:anywhere}summary{cursor:pointer;min-height:32px;padding-block:6px}dl{display:grid;gap:4px;margin:8px 0}dl>div{display:grid;grid-template-columns:minmax(80px,1fr) minmax(0,3fr);gap:12px}dd{margin:0}details>p{margin-block:8px}
  .hosts{display:grid;gap:8px;min-width:0}.hosts>:first-child{margin:0;font-size:var(--text-xs)}
  .hosts table{width:100%;border-collapse:collapse;font-size:var(--text-xs)}.hosts th,.hosts td{padding:6px 8px;border-top:1px solid var(--border);text-align:left;vertical-align:top}
  .hosts thead th{color:var(--muted);font-weight:600}.hosts td{width:5.5rem;font-variant-numeric:tabular-nums}
  .host-filter{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}.host-filter p{min-width:0}.host-filter p:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .redirects{display:grid;gap:8px;min-width:0}.redirects>:first-child{margin:0;font-size:var(--text-xs)}.redirects ul{gap:6px}
  .jump-controls,.request-jump{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;margin-top:4px}.request-jump p{min-width:0}
  .request-records>li:focus-visible{outline:2px solid var(--focus);outline-offset:2px}.request-jump p{font-weight:600}
  .hosts tbody th{min-width:0;font-weight:600;overflow-wrap:anywhere}.hosts tbody th span,.hosts tbody th small{display:block}.hosts tbody th small{color:var(--muted);font-weight:400}
  @media(max-width:520px){.hosts thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.hosts tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--border)}.hosts tbody th{grid-column:1/-1;border:0}.hosts td{width:auto;border:0}.hosts td::before{display:block;color:var(--muted)}.hosts td:nth-of-type(1)::before{content:'Requests'}.hosts td:nth-of-type(2)::before{content:'Write methods'}.hosts td:nth-of-type(3)::before{content:'Failures'}.hosts td:nth-of-type(4){grid-column:1/-1}}
  .request-order,.page-origin{display:grid;gap:4px;max-width:320px;min-width:0;font-size:var(--text-xs)}.request-order select,.page-origin select{width:100%;min-width:0}.request-order label{font-size:var(--text-xs)}.page-origin small{color:var(--muted)}
  .request-records{padding-left:0;list-style:none}.request-records>li{min-width:0}
  .timing-track{position:relative;height:14px;margin:8px 2px;background:var(--panel-raised);border-block:1px solid var(--border)}
  .timing-track .duration{position:absolute;top:3px;height:6px;background:var(--interface-accent);opacity:.65}
  .timing-track .start{position:absolute;top:0;width:2px;height:12px;transform:translateX(-1px);background:var(--text)}
  .phase-bar{display:block;height:4px;background:var(--interface-accent);opacity:.65}
</style>
