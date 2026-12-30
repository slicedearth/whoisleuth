<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { closedBrowserLocalCollection, readBrowserLocalData, subscribeBrowserLocalData } from '#lib/browser-local-data-service.ts';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { changeEvidenceCase, prepareEvidenceCase, readEvidenceScreenshot } from '#lib/evidence-cases.ts';
  import { parseBoundedJson } from '#lib/bounded-json.ts';
  import { projectEvidenceEmail, evidenceCaseStore, normalizeEvidenceCases, serializeEvidenceCases, evidenceCaseSummary, type EvidenceCase } from '../../../../packages/cases/evidence-case.mts';
  import { MAX_EVIDENCE_CASE_BYTES } from '../../../../packages/contracts/evidence-case.mts';
  import { MAX_MESSAGE_INTAKE_BYTES } from '../../../../packages/contracts/message-intake.mts';
  import { trackTransientCaseDraft } from '#lib/controllers/case-draft.svelte.ts';
  import ArtifactPreview from './ArtifactPreview.svelte';

  let records = $state.raw<EvidenceCase[]>([]), loaded = $state(false), busy = $state(false), status = $state('');
  let selectedId = $state(''), title = $state(''), png = $state<File | null>(null), email = $state<File | null>(null);
  let draft = $state.raw<ReturnType<typeof projectEvidenceEmail> | null>(null), selection = $state<number[]>([]);
  let restore = $state.raw<EvidenceCase | null>(null), inputKey = $state(0);
  let reviewedCase: EvidenceCase | null = null, preview = $state.raw<{ id:string; file:Blob } | null>(null);
  let heading = $state<HTMLElement>(), first = $state<HTMLInputElement>(), mounted = false, revision = 0, refocus = false;
  const active = $derived(records.find(item => item.id === selectedId));
  const controller = new AbortController();
  trackTransientCaseDraft(() => Boolean(title || png || email || draft || restore));
  const fileOf = (event: Event) => (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
  const issue = (cause: unknown) => cause instanceof Error ? cause.message : 'Could not complete the local Case action.';
  async function refresh() {
    const own = ++revision;
    try {
      const doc = await readBrowserLocalData('evidence_cases');
      if (mounted && own === revision) { records = doc.records; loaded = true; }
    } catch (e) { if (mounted && own === revision) { loaded = false; status = issue(e); } }
  }
  onMount(() => {
    mounted = true; void refresh();
    const stop = subscribeBrowserLocalData('evidence_cases', () => { void refresh(); });
    return () => { mounted = false; controller.abort(); stop(); };
  });
  function clear() { title = ''; png = null; email = null; draft = null; reviewedCase = null; preview = null; selection = []; restore = null; inputKey++; }
  async function focusSelection() { await tick(); (selectedId ? heading : first)?.focus(); }
  async function open(id: string) { clear(); selectedId = id; if (busy) refocus = true; else await focusSelection(); }
  async function run(work: () => Promise<void>) {
    if (busy || !loaded) return;
    busy = true; status = '';
    try { await work(); } catch (e) { if (mounted) status = issue(e); }
    finally { if (mounted) { busy = false; if (refocus) { refocus = false; await focusSelection(); } } }
  }
  async function commit(before: EvidenceCase | null, after: EvidenceCase | null, file?: Blob) {
    controller.signal.throwIfAborted();
    const next = await changeEvidenceCase(before, after, file, controller.signal);
    if (mounted) { revision++; records = next; loaded = true; }
  }
  async function create() {
    if (!png) return;
    if (restore && !window.confirm('Discard the pending metadata restore and create a new Case?')) return;
    const file = png, record = await prepareEvidenceCase(title, file);
    await commit(null, record, file);
    status = 'Evidence Case and screenshot saved in this workspace.'; await open(record.id);
  }
  async function inspectEmail() {
    if (!email || email.size < 1 || email.size > MAX_MESSAGE_INTAKE_BYTES) throw new Error('Select one non-empty EML up to 16 MiB.');
    const sourceCase = active;
    if (!sourceCase) throw new Error('Reopen the evidence Case.');
    const { runMessageIntakeWorker } = await import('#lib/message-intake-worker.ts');
    const result = await runMessageIntakeWorker({ kind: 'email', file: email, reviewedAt: new Date().toISOString() }, controller.signal);
    draft = projectEvidenceEmail(result.report); reviewedCase = sourceCase; selection = [];
    status = 'Email reviewed locally. No candidates selected or saved.';
  }
  async function addMessage(record: EvidenceCase) {
    if (!draft || !reviewedCase || record.id !== reviewedCase.id) throw new Error('Review the email for this Case before saving.');
    const selected = { ...draft, leads: draft.leads.filter((_, i) => selection.includes(i)) };
    await commit(reviewedCase, { ...reviewedCase, messages: [...reviewedCase.messages, selected] });
    clear(); status = 'Saved the email reference and selected leads. No lookup was made.'; refocus = true;
  }
  async function previewRestore(file: File | null) {
    restore = null;
    if (!file) return;
    if (file.size > MAX_EVIDENCE_CASE_BYTES) throw new Error('The metadata file exceeds 512 KiB.');
    const doc = normalizeEvidenceCases(parseBoundedJson(await file.text(), { maximumBytes: MAX_EVIDENCE_CASE_BYTES, label: 'Evidence Case metadata' }));
    if (doc.records.length !== 1) throw new Error('Select a metadata report for one evidence Case.');
    restore = doc.records[0]!;
  }
  function exportMetadata(record: EvidenceCase) {
    downloadLocalFile(new Blob([serializeEvidenceCases(evidenceCaseStore([record]))], { type: 'application/json' }), 'evidence-case.json');
    status = 'Prepared the plaintext Case metadata report. The original screenshot and email bytes are excluded.';
  }
  function restoreMetadata() {
    const record = restore;
    if (!record || ((title || png) && !window.confirm('Discard the unfinished Case form and restore this Case instead?'))) return;
    void run(async () => { await commit(null, record); status = 'Case metadata restored; screenshot bytes were not imported.'; await open(record.id); });
  }
</script>

<section class="evidence-cases" aria-label="Evidence-first Cases">
  <p>Start with a screenshot, without choosing a domain. No hostname is looked up or treated as the subject of this Case.</p>
  {#if status}<p role="status">{status}</p>{/if}
  {#if !loaded}
    <!-- The status above already gives the next step for a section that stays closed. -->
    {#if !closedBrowserLocalCollection('evidence_cases')}<p>Evidence Case storage is not ready.</p><button class="btn" onclick={refresh}>Reload evidence Cases</button>{/if}
  {:else}
    <fieldset disabled={busy}>
    {#if active}
      <h3 bind:this={heading} tabindex="-1">{active.title}</h3>
      <p>Case ID: <code>{active.id}</code> · Created {active.createdAt}</p>
      <p>Analyst-supplied screenshot reference: {active.screenshot.byteLength} bytes · <code>{active.screenshot.digestSha256}</code>. The time and source of the scene are unverified.</p>
      <button class="btn" onclick={() => { const record = active!; if (preview?.id === record.id) preview = null; else void run(async () => {
        const file = await readEvidenceScreenshot(record); controller.signal.throwIfAborted(); preview = { id:record.id, file };
      }); }}>{preview?.id === active.id ? 'Close screenshot preview' : 'View retained screenshot'}</button>
      {#if preview?.id === active.id}<ArtifactPreview file={preview.file} mediaType="image/png" label="Case screenshot" />{/if}
      <button class="btn" onclick={() => { const record = active!; void run(async () => {
        const file = await readEvidenceScreenshot(record); controller.signal.throwIfAborted();
        downloadLocalFile(file, 'case-screenshot.png'); status = 'Prepared the verified original PNG. It may disclose private content.';
      }); }}>Download private original PNG</button>
      {#each active.messages as item (item.sourceDigestSha256)}
        <details><summary>Email reviewed {item.reviewedAt} · {item.leads.length} selected leads</summary>
          <p>Selected EML · {item.byteLength} bytes · <code>{item.sourceDigestSha256}</code> · extraction {item.coverage}</p>
          {#each item.leads as lead}<p>{lead.hostname} · {lead.role} · part {lead.part} · <code>{lead.partDigestSha256}</code></p>{/each}
        </details>
      {/each}
      <p>Review a selected EML locally. Only its digest, size, review time, coverage and deliberately selected hostname claims are saved. No message body, address, complete URL or filename is retained.</p>
      {#key inputKey}<label>Email to review (.eml)<input type="file" accept=".eml,message/rfc822" onchange={e => { email = fileOf(e); draft = null; selection = []; }}></label>{/key}
      <button class="btn" disabled={!email} onclick={() => run(inspectEmail)}>Review selected email</button>
      {#if draft}
        <p>Input <code>{draft.sourceDigestSha256}</code> · extraction {draft.coverage} · {draft.leads.length} candidate claims offered (up to 32). A claim is not evidence of ownership or contact.</p>
        {#each draft.leads as lead, i}
          <label class="choice"><input type="checkbox" value={i} bind:group={selection}>{lead.hostname} · {lead.role} · part {lead.part} · {lead.partDigestSha256}</label>
        {/each}
        <button class="btn" onclick={() => run(() => addMessage(active!))}>Save email reference and {selection.length} selected leads</button>
      {/if}
      <details><summary>Export, restore original or delete</summary>
        <p>The plaintext JSON report includes the Case title, ID, creation time, screenshot reference and selected email metadata. It also restores this Case, even with zero hostname leads. Keep originals separately.</p>
        <button class="btn" onclick={() => exportMetadata(active!)}>Download Case metadata report</button>
        <button class="btn" onclick={() => { downloadLocalFile(new Blob([evidenceCaseSummary(active!)], { type:'text/plain' }), 'evidence-case.txt'); status = 'Prepared the readable report without original files.'; }}>Download readable Case report</button>
        <label>Restore matching original PNG<input type="file" accept=".png,image/png" onchange={e => { const file = fileOf(e), record = active!; if (file) void run(async () => {
          await commit(record, record, file); status = 'Matching original PNG restored.';
        }); }}></label>
        <button class="btn" onclick={() => { const record = active!; if (window.confirm('Delete this evidence Case and any screenshot bytes no longer referenced here? Export metadata and keep the private original for recovery.')) void run(async () => {
          await commit(record, null); status = 'Evidence Case deleted.'; await open('');
        }); }}>Delete evidence Case</button>
      </details>
      <button class="btn" onclick={() => { if (!(draft || email) || window.confirm('Discard the unsaved email review?')) { status = ''; void open(''); } }}>Back to evidence Cases</button>
    {:else}
      <label>Evidence Case title<input bind:this={first} bind:value={title} maxlength="100" autocomplete="off" placeholder="Describe the investigation"></label>
      {#key inputKey}<label>Screenshot to retain (.png)<input type="file" accept=".png,image/png" onchange={e => png = fileOf(e)}></label>{/key}
      <button class="btn primary" disabled={!title.trim() || !png} onclick={() => run(create)}>Create evidence Case</button>
      {#each records as record (record.id)}<button class="btn" onclick={() => { if (!(title || png || restore) || window.confirm('Discard the unfinished Case form?')) { status = ''; void open(record.id); } }}>Open {record.title} · {record.id.slice(-8)}</button>{/each}
      <details><summary>Restore an evidence Case</summary>
        <p>Workspace backups and domain Case exports exclude these records. Restore one separately exported metadata report, then reattach its matching original PNG. Conflicting IDs are never overwritten.</p>
        <label>Evidence Case metadata file<input type="file" accept=".json,application/json" onchange={e => { const file = fileOf(e); void run(() => previewRestore(file)); }}></label>
        {#if restore}<p>{restore.title} · {restore.id} · {restore.messages.length} reviewed emails</p>
          <button class="btn" onclick={restoreMetadata}>Restore Case metadata</button>
        {/if}
      </details>
    {/if}
    </fieldset>
  {/if}
</section>
<style>
  .evidence-cases, fieldset, details { min-width:0; overflow-wrap:anywhere; }
  .evidence-cases { margin-block:1rem; }
  fieldset { display:grid; gap:.75rem; border:0; padding:0; margin:0; }
  p { margin-block:.5rem; }
  label { display:grid; gap:.3rem; min-width:0; }
  input { max-width:100%; min-width:0; }
  .choice { display:flex; align-items:baseline; }
  button { justify-self:start; max-width:100%; white-space:normal; overflow-wrap:anywhere; }
  details > :not(summary) { margin-block:.6rem; }
</style>
