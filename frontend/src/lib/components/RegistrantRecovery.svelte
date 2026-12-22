<script lang="ts">
  import { onDestroy } from 'svelte';
  import { compareRecoveryPublications, type RecoveryPublication } from '../../../../lib/registration-recovery.mts';
  import { resolveRegistrarReportingRoute } from '../../../../packages/investigation/registrar-reporting-routes.mts';
  import { inspectRegistryEditionOffThread } from '#lib/registry-authority-edition-worker.ts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import type { ExpectedDomainChange } from '../../../../packages/investigation/domain-history-review.mts';
  import './decision-review.css';

  let { domain, windows }: { domain: string; windows: readonly ExpectedDomainChange[] } = $props();
  const registration = $derived(windows.filter(item => item.family === 'registration'));
  let windowKey = $state(''), reviewAt = $state('');
  let evidence = $state.raw<RecoveryPublication[]>([]);
  let transfer = $state.raw<{ dates: string[]; unreviewed: number; digest: string } | null>(null);
  let note = $state(''), pending: AbortController | undefined;
  const expected = $derived(registration.find(item => JSON.stringify(item) === windowKey));
  const result = $derived(evidence.length === 2 ? compareRecoveryPublications(evidence, domain, reviewAt, expected) : null);
  const change = { unknown: 'Registrar change unresolved', same_id: 'Same registrar ID',
    display_changed: 'Display name changed, ID unchanged', id_changed: 'Registrar ID changed' };
  const intent = { unknown: 'No expected interval selected.', within: 'The observations fall within the expected window.',
    outside: 'The observed interval is outside the expected window.', overlap: 'The interval overlaps the window. The change time is unknown.' };
  const flag = (value: boolean | null) => value === null ? 'unknown' : value ? 'observed' : 'not listed';
  function reset() {
    pending?.abort();
    evidence = [];
    transfer = null;
    note = '';
  }
  onDestroy(reset);
  async function compare(files: File[]) {
    reset();
    if (files.length !== 2) { note = 'Choose exactly two original Lookups.'; return; }
    const controller = pending = new AbortController();
    note = 'Reading both publications…';
    try {
      const reads: RecoveryPublication[] = [];
      for (const file of files) {
        reads.push(await runLookupEvidenceReplayWorker({kind: 'recovery', file}, controller.signal));
        controller.signal.throwIfAborted();
      }
      reviewAt = new Date($reviewClock).toISOString();
      compareRecoveryPublications(reads, domain, reviewAt);
      evidence = reads;
      note = 'Compared registry RDAP observations in time order.';
    } catch (cause) {
      if (!controller.signal.aborted) note = cause instanceof TypeError ? cause.message : 'Choose two saved Lookups with dated registry publications.';
    }
  }
  async function notice(file: File) {
    const previousRegistrarId = result?.before.registrarId, currentRegistrarId = result?.after.registrarId;
    if (!previousRegistrarId || !currentRegistrarId || result?.changed !== 'id_changed') return;
    pending?.abort();
    const controller = pending = new AbortController();
    transfer = null;
    note = 'Reading the selected notice…';
    try {
      const { edition } = await inspectRegistryEditionOffThread({ file, selection: {
        kind: 'transfers', tld: domain.split('.').at(-1)!, previousRegistrarId, currentRegistrarId,
      } }, controller.signal);
      if (controller.signal.aborted || edition.kind !== 'transfers') return;
      transfer = { dates: edition.matches.map(row => row.terminatedOn), unreviewed: edition.unreviewed, digest: edition.digestSha256 };
      note = 'Compared the registrar pair with the selected bulk-transfer table.';
    } catch {
      if (!controller.signal.aborted) note = 'The selected bulk-transfer table could not be read.';
    }
  }
</script>
<details>
  <summary>Recover a registration · compare registrar records</summary>
  <div class="decision-review">
    <p>Choose the last two registry records for {domain}. Add an expected registration change below to check the timing.</p>
    <label>Two saved Lookups or Lookup evidence files
      <input type="file" accept=".json" multiple onchange={event => {
        const files = event.currentTarget.files;
        if (files?.length) void compare(files.length === 2 ? Array.from(files) : []);
        event.currentTarget.value = '';
      }} />
    </label>
    {#if registration.length}
      <label>Expected registration change<select bind:value={windowKey}>
        <option value="">Intent unknown</option>
        {#each registration as item}<option value={JSON.stringify(item)}>{item.start} to {item.end}</option>{/each}
      </select></label>
    {/if}
    <p role="status">{note}</p>
    {#if result}
      <h4>{change[result.changed]}</h4>
      <div class="review-pair">
        {#each [result.before, result.after] as row, i}
          {const contact = $derived(row.registrarId ? resolveRegistrarReportingRoute(row.registrarId, new Date($reviewClock)).route : null)}
          <article>
            <strong>{i ? 'Later' : 'Earlier'} · {row.observedAt}</strong>
            <p>{row.name ?? 'Name unavailable'} · IANA ID {row.registrarId ?? 'unknown'}</p>
            <p>{row.complete ? 'Complete' : 'Partial'} · {row.label} · pending transfer: {flag(row.transfer)}</p>
            <p>Client hold: {flag(row.hold.client)} · server hold: {flag(row.hold.server)}</p>
            {#if contact}<small>Reporting only, not account recovery: {contact.contact} · reviewed {contact.reviewedAt}, recheck by {contact.reviewAfter}.</small>
            {:else}<small>No current reporting route on file.</small>{/if}
          </article>
        {/each}
      </div>
      {#if result.changed === 'id_changed'}
        <p>{intent[result.intent]} Timing cannot establish who requested the transfer.</p>
        <label>Optional ICANN bulk-transfer table · saved HTML, up to 384 KiB
          <input type="file" accept=".html,.htm" onchange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) void notice(file);
            event.currentTarget.value = '';
          }} />
        </label>
        {#if transfer}
          <p>{transfer.dates.length ? 'Registrar pair listed. Termination dates: ' + transfer.dates.join(', ') : 'No matching pair in the readable rows.'}
            {transfer.unreviewed} rows could not be compared. The table does not identify this domain or its transfer date.</p>
          <small>Selected copy · SHA-256 {transfer.digest}</small>
        {/if}
      {/if}
      {#if result.holdChanged.length}<p>Hold changed: {result.holdChanged.join(', ')}.</p>{/if}
      <p><strong>Next:</strong> {result.next}</p>
      {#if ['redemption', 'pending_restore', 'restore_conflict', 'delete_unqualified'].includes(result.after.stage)}<p>{result.after.next}</p>{/if}
      <button type="button" class="btn" onclick={reset}>Clear registration comparison</button>
    {/if}
  </div>
</details>
