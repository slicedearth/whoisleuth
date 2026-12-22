<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { DNS_CHANGE_MX_LABELS, DNS_CHANGE_MX_PAIR_LABELS, DNS_CHANGE_ROW_LABELS, MAX_DNS_CHANGE_PLAN_BYTES,
    readDnsChangePlan, reviewDnsChange, reviewDnsChangeMx,
    type DnsChangeObservation, type DnsChangeRecheckObservation } from '../../../../packages/investigation/dns-change-verification.mts';
  import { compareDnsChangeRechecks, compareRecheckMx, type DnsChangeRecheckChange } from '../../../../packages/investigation/dns-change-recheck-comparison.mts';
  import { MAX_CLI_LOOKUP_BYTES } from '../../../../packages/contracts/cli-lookup.mts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';

  let { observation }: { observation: DnsChangeObservation } = $props();
  let plan = $state.raw<ReturnType<typeof readDnsChangePlan> | null>(null);
  let compareMx = $state(false);
  const review = $derived(plan ? reviewDnsChange(plan, observation) : null);
  const mx = $derived(plan && compareMx ? reviewDnsChangeMx(plan, observation) : null);
  const recheckLabels = {
    no_sample: 'No direct sample retained',
    unreachable: 'Sampled address unreachable',
    differs: 'Observed answer differs from the plan',
    not_verified: 'Evidence not verified',
  } as const;
  const id = $props.id();
  const recheckHeading = `${id}-rechecks`, summaryHeading = `${id}-summary`, mxHeading = `${id}-mx`, sinceHeading = `${id}-since`;
  const MX_KEY = 'mx';
  let status = $state('');
  let selectedKey = $state<string | null>(null);
  let returnTarget = $state.raw<HTMLElement | null>(null);
  let returnLabel = $state('Back to what still needs checking');
  let generation = 0;
  let picker: HTMLInputElement;
  let earlierObservation = $state.raw<DnsChangeRecheckObservation | DnsChangeObservation | null>(null);
  const mxChange = $derived(plan && mx && earlierObservation && 'mx' in earlierObservation
    ? compareRecheckMx(plan, earlierObservation, mx) : null);
  let earlierStatus = $state('');
  let earlierReading = $state(false);
  let earlierPicker = $state<HTMLInputElement>();
  let earlierController: AbortController | null = null;
  onDestroy(() => { generation++; earlierController?.abort(); });
  const comparison = $derived.by(() => {
    if (!plan || !earlierObservation) return null;
    try { return compareDnsChangeRechecks(plan, earlierObservation, observation); } catch { return null; }
  });

  const rowKey = (row: Readonly<{ source: string; record: string }>) => `${row.source}:${row.record}`;
  const targetId = (key: string) => key === MX_KEY ? mxHeading
    : `${id}-row-${review?.verification.rows.findIndex(row => rowKey(row) === key) ?? -1}`;

  /** Each later source keeps its own time; nothing is collapsed into one Lookup time. */
  const observationTimes = $derived.by(() => {
    if (!review) return [];
    const times = new Map<string, string>();
    for (const row of review.verification.rows) {
      if (!row.observedAt) continue;
      const source = row.source.startsWith('Direct nameserver') ? 'Direct nameserver samples' : row.source;
      times.set(`${source}:${row.observedAt}`, `${source}|${row.observedAt}`);
    }
    if (mx?.observedAt && mx.observed !== null) times.set(`mx:${mx.observedAt}`, `${mx.source} · MX|${mx.observedAt}`);
    return [...times.values()].map(value => {
      const [source = '', at = ''] = value.split('|');
      return { source, at };
    });
  });

  async function read(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const request = ++generation;
    plan = null;
    selectedKey = null;
    resetEarlier();
    status = 'Reading the selected plan locally…';
    try {
      if (!file.size || file.size > MAX_DNS_CHANGE_PLAN_BYTES) throw new RangeError('Choose a non-empty rehearsal export of up to 128 KiB.');
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (request !== generation) return;
      const selected = readDnsChangePlan(raw);
      reviewDnsChange(selected, observation);
      plan = selected;
      status = 'Comparison ready.';
    } catch (error) {
      if (request === generation) status = error instanceof TypeError || error instanceof RangeError
        ? error.message : 'Could not read the selected rehearsal.';
    }
  }

  function resetEarlier() {
    earlierController?.abort();
    earlierController = null;
    earlierReading = false;
    earlierObservation = null;
    earlierStatus = '';
  }

  async function readEarlier(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !plan) return;
    // A new selection replaces the previous one, including a read still in progress.
    resetEarlier();
    const controller = new AbortController();
    earlierController = controller;
    earlierReading = true;
    earlierStatus = 'Reading the earlier saved Lookup locally…';
    try {
      if (!file.size || file.size > MAX_CLI_LOOKUP_BYTES) throw new RangeError('Choose a non-empty saved Lookup or Lookup evidence file of up to 8 MiB.');
      const { observation: earlier } = await runLookupEvidenceReplayWorker({ kind: 'dns_change', file: file.slice(), includeMx: compareMx }, controller.signal);
      if (controller.signal.aborted || !plan) return;
      if (!earlier) throw new TypeError('Select evidence from an earlier domain Lookup.');
      compareDnsChangeRechecks(plan, earlier, observation);
      earlierObservation = earlier;
      earlierStatus = 'Earlier recheck compared.';
    } catch (error) {
      // Reader and worker messages are fixed templates and do not quote the file's contents.
      if (!controller.signal.aborted) earlierStatus = error instanceof Error ? error.message : 'Could not read the selected earlier Lookup.';
    } finally {
      if (earlierController === controller) { earlierController = null; earlierReading = false; }
    }
  }

  function cancelEarlier() {
    resetEarlier();
    earlierStatus = 'Reading cancelled. Nothing was kept.';
    earlierPicker?.focus();
  }

  function clearEarlier() {
    resetEarlier();
    if (returnLabel !== 'Back to what still needs checking') { returnTarget = null; returnLabel = 'Back to what still needs checking'; }
    earlierStatus = 'Earlier recheck cleared.';
    earlierPicker?.focus();
  }

  async function select(key: string, event: MouseEvent, label = 'Back to what still needs checking') {
    returnLabel = label;
    returnTarget = event.currentTarget as HTMLElement;
    selectedKey = key;
    await tick();
    document.getElementById(targetId(key))?.focus();
  }

  function back() {
    const target = returnTarget?.isConnected ? returnTarget : document.getElementById(returnLabel === 'Back to what still needs checking' ? recheckHeading : sinceHeading);
    target?.focus();
  }

  function clear() {
    generation++;
    resetEarlier();
    plan = null;
    selectedKey = null;
    returnTarget = null;
    status = 'Comparison cleared.';
    picker?.focus();
  }

  const SINCE_LABEL = 'Back to changes since the earlier recheck';
  const changeName = (item: DnsChangeRecheckChange) => `${item.source} · ${item.record}`;
  const earlierText = (item: DnsChangeRecheckChange) => item.earlier
    ? `${DNS_CHANGE_ROW_LABELS[item.earlier.state]}${item.earlier.reason && item.earlier.reason !== 'differs' && item.earlier.state !== 'matches' ? ` (${recheckLabels[item.earlier.reason].toLowerCase()})` : ''}`
    : 'Not in the earlier recheck';
  const priorities = (values: readonly number[], unspecified = false) =>
    [...values.map(String), ...(unspecified ? ['priority not specified'] : [])].join(', ') || 'None';
</script>

<section class="verification" aria-label="DNS change verification">
  <p>Compare a saved rehearsal with this Lookup for <strong>{observation.domain}</strong>. NS and DS are always reviewed. No source is refreshed.</p>
  <label class="check"><input type="checkbox" bind:checked={compareMx} onchange={resetEarlier} /> Also compare the intended MX set for {observation.domain}</label>
  <label class="picker">Choose a saved DNS change rehearsal <input bind:this={picker} type="file" accept=".json,application/json" onchange={read} /></label>
  <p role="status">{status}</p>
  {#if review}
    {const { verification: result, rechecks } = $derived(review)}
    {const mxUnresolved = $derived(mx && mx.state !== 'matches')}
    <section class="summary" aria-labelledby={summaryHeading}>
      <h4 id={summaryHeading}>Verification summary</h4>
      <dl>
        <div><dt>Subject</dt><dd>{result.domain}</dd></div>
        <div><dt>Plan prepared</dt><dd><time datetime={result.planGeneratedAt}>{result.planGeneratedAt}</time></dd></div>
        <div class="wide"><dt>Later observations</dt><dd>
          {#if observationTimes.length}
            <ul class="times">{#each observationTimes as item (`${item.source}:${item.at}`)}<li>{item.source}: <time datetime={item.at}>{item.at}</time></li>{/each}</ul>
          {:else}No dated source observation was retained.{/if}
        </dd></div>
        <div class="wide"><dt>Strict NS and DS result</dt><dd>{result.gate.pass ? 'The required supplied observations match.' : 'Some required observations differ or are not verified.'}</dd></div>
      </dl>
      {#if !result.baselineComplete}<p>The rehearsal records an incomplete baseline.</p>{/if}
    </section>
    {#if rechecks.length || mxUnresolved}
      <section class="rechecks" aria-labelledby={recheckHeading}>
        <h4 id={recheckHeading} tabindex="-1">What still needs checking</h4>
        <ul>
          {#if mx && mxUnresolved}
            <li>
              <span class="check-name"><strong>{mx.source} · MX</strong> · <code>{mx.hostname}</code></span>
              <p>{DNS_CHANGE_MX_LABELS[mx.state]}.</p>
              <button type="button" class="btn small" aria-label="Show intended MX comparison" onclick={event => select(MX_KEY, event)}>Show comparison</button>
            </li>
          {/if}
          {#each rechecks as recheck (`${recheck.source}:${recheck.record}`)}
            <li>
              <span class="check-name"><strong>{recheck.source} · {recheck.record}</strong>{#if recheck.address} · <code>{recheck.address}</code>{/if}</span>
              <p>{recheckLabels[recheck.reason]}{#if recheck.reason === 'unreachable' && !recheck.address} · address not retained{/if}.</p>
              {#if recheck.reason === 'differs' && recheck.observed}
                <p>Observed: {recheck.observed.join(' · ') || 'No DS records published'}</p>
              {:else if recheck.reason === 'not_verified' && recheck.detail}<p>{recheck.detail}</p>{/if}
              <button type="button" class="btn small" aria-label={`Show row ${recheck.source} · ${recheck.record}`}
                onclick={event => select(rowKey(recheck), event)}>Show row</button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if mx}
      <section class={['mx', { selected: selectedKey === MX_KEY }]} aria-labelledby={mxHeading} aria-current={selectedKey === MX_KEY ? 'true' : undefined}>
        <div class="row-heading">
          <h4 id={mxHeading} tabindex="-1">Intended MX · {mx.hostname}{#if selectedKey === MX_KEY}<span class="sr-only"> (selected)</span>{/if}</h4>
          <span>{DNS_CHANGE_MX_LABELS[mx.state]}{selectedKey === MX_KEY ? ' · Selected' : ''}</span>
        </div>
        <dl class="pair">
          <div><dt>Intended</dt><dd>{#if mx.intended?.length}<ul class="values">{#each mx.intended as value (value)}<li>{value}</li>{/each}</ul>{:else}{mx.intended === null ? 'Not readable' : 'Not specified'}{/if}</dd></div>
          <div><dt>Observed</dt><dd>{#if mx.observed?.length}<ul class="values">{#each mx.observed as value (value)}<li>{value}</li>{/each}</ul>{:else}{mx.observed === null ? 'Not comparable' : mx.observedOutcome || 'No MX records returned'}{/if}</dd></div>
        </dl>
        {#if mxChange}
          {const previous = $derived(mxChange.previous)}
          <div class="values-line">
            <strong>Earlier MX · {DNS_CHANGE_MX_LABELS[previous.state]}</strong>
            {#if previous.observedAt}<time datetime={previous.observedAt}>{previous.observedAt}</time>{/if}
            <p>{previous.observed?.length ? previous.observed.join(' · ') : previous.observedOutcome || 'No comparable MX evidence'}</p>
            <p>{mxChange.state === 'changed' ? 'MX answer changed.' : mxChange.state === 'same' ? 'Same MX answer.'
              : mxChange.state === 'unordered' ? 'Observation times do not establish an order.' : 'The two MX answers cannot be compared.'}</p>
          </div>
        {/if}
        {#if mx.pairs.length}
          <ul class="pairs" aria-label="MX exchanges compared">
            {#each mx.pairs as pair (pair.exchange)}
              <li>
                <div class="row-heading"><code>{pair.exchange}</code><span>{DNS_CHANGE_MX_PAIR_LABELS[pair.state]}</span></div>
                <dl class="pair">
                  <div><dt>Intended priority</dt><dd>{priorities(pair.intendedPriorities, pair.intendedPriorityUnspecified)}</dd></div>
                  <div><dt>Observed priority</dt><dd>{priorities(pair.observedPriorities)}</dd></div>
                </dl>
              </li>
            {/each}
          </ul>
        {/if}
        {#if mx.detail}<p>{mx.detail}</p>{/if}
        <details class="disclosure">
          <summary>Supporting evidence: intended MX</summary>
          <dl>
            <div><dt>Source</dt><dd>{mx.source}{#if mx.observedHostname} for <code>{mx.observedHostname}</code>{/if}</dd></div>
            <div><dt>Observed</dt><dd>{#if mx.observedAt}<time datetime={mx.observedAt}>{mx.observedAt}</time>{:else}Not retained{/if}</dd></div>
          </dl>
          <ul>{#each mx.limitations as limitation}<li>{limitation}</li>{/each}</ul>
        </details>
        {#if selectedKey === MX_KEY && returnTarget}<button type="button" class="btn small" onclick={back}>{returnLabel}</button>{/if}
      </section>
    {/if}
    <ul class="rows" aria-label="DNS change comparison">
      {#each result.rows as row, index (rowKey(row))}
        {const selected = $derived(selectedKey === rowKey(row))}
        <li class={{ selected }} aria-current={selected ? 'true' : undefined}>
          <div class="row-heading">
            <strong id={`${id}-row-${index}`} tabindex="-1">{row.source} · {row.record}{#if selected}<span class="sr-only"> (selected)</span>{/if}</strong>
            <span>{DNS_CHANGE_ROW_LABELS[row.state]}{selected ? ' · Selected' : ''}</span>
          </div>
          <dl>
            <div class="before"><dt>Before</dt><dd>{row.before?.join(' · ') || 'Not retained'}</dd></div>
            <div><dt>Planned</dt><dd>{row.planned ? row.planned.join(' · ') || 'No DS records intended' : 'Not specified'}</dd></div>
            <div><dt>Observed</dt><dd>{row.observed ? row.observed.join(' · ') || (row.state === 'matches' || row.state === 'differs' ? 'Published unsigned' : 'No values retained') : 'Not retained'}</dd></div>
          </dl>
          <details class="disclosure">
            <summary>Supporting evidence: {row.source} · {row.record}</summary>
            <dl>
              <div><dt>Source</dt><dd>{row.source}</dd></div>
              <div><dt>Observed</dt><dd>{#if row.observedAt}<time datetime={row.observedAt}>{row.observedAt}</time>{:else}Not retained{/if}</dd></div>
              <div><dt>Required for strict result</dt><dd>{row.required ? 'Yes' : 'No'}</dd></div>
            </dl>
            {#if row.detail}<p>{row.detail}</p>{/if}
          </details>
          {#if selected && returnTarget}<button type="button" class="btn small" onclick={back}>{returnLabel}</button>{/if}
        </li>
      {/each}
    </ul>
    <section class="since" aria-labelledby={sinceHeading}>
      <h4 id={sinceHeading} tabindex="-1">Changes since an earlier recheck</h4>
      <p>Choose an earlier private saved domain Lookup from the CLI, or a portable Lookup evidence file, for {observation.domain}. It is read only on this device and only its DNS change rows are kept. Changing the MX option clears the earlier file. A saved Deep Lookup keeps its direct nameserver samples; a portable file omits them. Each recheck is reviewed separately against this rehearsal; rows are paired only by the same source, record and sampled address. Nothing is uploaded, saved or refreshed.</p>
      <label class="picker">Choose an earlier saved Lookup <input bind:this={earlierPicker} type="file" accept=".json,application/json" onchange={readEarlier} /></label>
      <p role="status">{earlierStatus}</p>
      {#if earlierReading}<button type="button" class="btn small" onclick={cancelEarlier}>Cancel reading</button>{/if}
      {#if comparison}
        <dl>
          <div><dt>Earlier strict NS and DS result</dt><dd>{comparison.earlier.gate.pass ? 'Matched' : 'Not passed'}{#if comparison.earlier.exportedAt}{' · saved '}<time datetime={comparison.earlier.exportedAt}>{comparison.earlier.exportedAt}</time>{/if}</dd></div>
          <div><dt>This Lookup's strict result</dt><dd>{comparison.later.gate.pass ? 'Matched' : 'Not passed'}{#if comparison.later.exportedAt}{' · saved '}<time datetime={comparison.later.exportedAt}>{comparison.later.exportedAt}</time>{/if}</dd></div>
        </dl>
        <p>This Lookup decides every current result. Direction comes from each row's own observation time, not from when a file was saved, and an earlier match never offsets a later blocker.</p>
        {#if !comparison.directSamplesCompared}<p>Direct nameserver samples are not compared: at least one observation has no usable direct sample (a portable evidence file omits them), and a sample is never matched with a different one.</p>{/if}
        {#if comparison.ambiguousSamples}<p>{comparison.ambiguousSamples === 1 ? 'One direct sample is' : `${comparison.ambiguousSamples} direct samples are`} not compared because the same nameserver and address appear more than once in a file.</p>{/if}
        {#snippet times(item: DnsChangeRecheckChange, showValues: boolean)}
          <p>Now: {item.reason ? recheckLabels[item.reason] : DNS_CHANGE_ROW_LABELS[item.state]}{#if item.observedAt}{' · observed '}<time datetime={item.observedAt}>{item.observedAt}</time>{/if}</p>
          {#if showValues && item.observed}<p class="values-line">Now answered: <code>{item.observed.join(' · ') || 'No records'}</code></p>{/if}
          {#if item.earlier}<p>Earlier: {earlierText(item)}{#if item.earlier.observedAt}{' · observed '}<time datetime={item.earlier.observedAt}>{item.earlier.observedAt}</time>{:else}{' · observation time not retained'}{/if}</p>
            {#if showValues && item.earlier.observed}<p class="values-line">Earlier answered: <code>{item.earlier.observed.join(' · ') || 'No records'}</code></p>{/if}{/if}
        {/snippet}
        {#snippet changeList(items: readonly DnsChangeRecheckChange[], heading: string, kind: string, showValues = false)}
          {#if items.length}
            <h5>{heading}</h5>
            <ul class="changes" aria-label={heading}>
              {#each items as item (`${item.source}:${item.record}:${item.address}`)}
                <li>
                  <span class="check-name"><strong>{changeName(item)}</strong>{#if item.address}{' · '}<code>{item.address}</code>{/if}</span>
                  {@render times(item, showValues)}
                  <button type="button" class="btn small" aria-label={`Show row ${changeName(item)} · ${kind}`} onclick={event => select(rowKey(item), event, SINCE_LABEL)}>Show row</button>
                </li>
              {/each}
            </ul>
          {/if}
        {/snippet}
        {@render changeList(comparison.changedBlockers, 'Changed blockers', 'changed blocker')}
        {#if comparison.changedEvidence.length}
          <p>The rows below still differ from the plan, but their complete answer changed between the rechecks. This is not progress and does not change either strict result.</p>
          {@render changeList(comparison.changedEvidence, 'Blocker evidence changed', 'changed evidence', true)}
        {/if}
        {@render changeList(comparison.resolvedBlockers, 'Resolved blockers', 'resolved blocker')}
        {@render changeList(comparison.newlySampled, 'Newly sampled in this Lookup', 'newly sampled')}
        {#if comparison.unordered.length}
          <p>The rows below differ, but their observation times are equal, missing or reversed, so they do not show which came first. They are context, not progress.</p>
          {@render changeList(comparison.unordered, 'Differences without an established order', 'unordered difference', true)}
        {/if}
        {#if comparison.notRechecked.length}
          <h5>Earlier blockers not in this recheck</h5>
          <ul class="changes" aria-label="Earlier blockers not in this recheck">
            {#each comparison.notRechecked as item (`${item.source}:${item.record}:${item.address}`)}
              <li><span class="check-name"><strong>{changeName(item)}</strong>{#if item.address}{' · '}<code>{item.address}</code>{/if}</span>
                <p>Earlier: {item.reason ? recheckLabels[item.reason] : DNS_CHANGE_ROW_LABELS[item.state]}. Not sampled in this Lookup, which is not a resolution.</p></li>
            {/each}
          </ul>
        {/if}
        {#if !comparison.changedBlockers.length && !comparison.changedEvidence.length && !comparison.resolvedBlockers.length && !comparison.newlySampled.length && !comparison.unordered.length && !comparison.notRechecked.length}
          <p>No required row changed between the two rechecks.</p>
        {/if}
        <button type="button" class="btn small" onclick={clearEarlier}>Clear earlier recheck</button>
      {/if}
    </section>
    <details class="disclosure"><summary>Comparison scope</summary><ul>{#each result.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>
    <button type="button" class="btn" onclick={clear}>Clear comparison</button>
  {/if}
</section>

<style>
  .verification,.rows,.pairs{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0;padding:8px;overflow-wrap:anywhere}
  .summary,.rechecks,.mx{display:grid;gap:8px;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm);min-width:0}
  .rechecks{background:var(--panel)}
  .since{display:grid;gap:8px;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm);min-width:0}
  .since h5{margin:0}.since dl{display:grid;grid-template-columns:minmax(0,1fr);gap:4px;margin:0}.since dl>div{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;min-width:0}.since dd{margin:0}
  .changes{display:grid;gap:8px;margin:0;padding-inline-start:1.25rem}.changes li{display:grid;gap:4px;justify-items:start;min-width:0}.changes p{margin:0}.values-line code{overflow-wrap:anywhere;word-break:break-word}
  h4{margin:0}
  [tabindex="-1"]:focus{outline:2px solid var(--focus);outline-offset:3px}
  .rechecks ul{display:grid;gap:8px;margin:0;padding-inline-start:1.25rem}
  .rechecks li{display:grid;gap:4px;justify-items:start}
  .rows,.pairs{padding:0;list-style:none;margin:0}
  .rows>li,.pairs>li{display:grid;gap:8px;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm);min-width:0}
  .selected{background:var(--panel)}
  .row-heading{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;min-width:0}
  dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:0;min-width:0}
  dl>div{min-width:0}
  .summary dl{grid-template-columns:repeat(2,minmax(0,1fr))}
  .summary .wide{grid-column:1/-1}
  dl.pair{grid-template-columns:repeat(2,minmax(0,1fr))}
  .times{margin:0;padding-inline-start:1.25rem}
  .values{margin:0;padding:0;list-style:none}
  .check-name{min-width:0}
  label{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
  label.check{display:flex;align-items:flex-start;gap:8px}
  .picker input{inline-size:100%;min-inline-size:0;max-inline-size:100%}
  p,dt{margin:0;color:var(--muted)}dd{margin:0}button{justify-self:start}
  details ul{margin:8px 0 0;padding-inline-start:1.25rem}
  @media (max-width:540px){
    dl{grid-template-columns:repeat(2,minmax(0,1fr))}
    dl .before{grid-column:1/-1}
    .summary dl{grid-template-columns:minmax(0,1fr)}
  }
</style>
