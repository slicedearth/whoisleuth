<script lang="ts">
  import InvestigationSketch from './InvestigationSketch.svelte';
  import { tokenLabel } from '../../../../packages/analysis/display-label.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { tick } from 'svelte';
  import { compareSavedBulkSessions, type BulkSession, type BulkSessionSavePreview } from '#lib/bulk-sessions.ts';
  import { classifyBulkSourceCoverage } from '#lib/analysis/bulk-source-coverage.ts';
  import { planBulkSessionResume } from '#lib/analysis/bulk-session-model.ts';
  import type { BrowserLocalCollectionLoadState } from '#lib/browser-local-data-service.ts';
  import { unavailableNextStep } from '#lib/local-context-load.ts';

  let {
    sessions,
    currentSessionId,
    saveName,
    setSaveName,
    saveCurrent,
    loadSession,
    resumeSession,
    deleteSession,
    exportSessions,
    status,
    canSave,
    profileContextLoading,
    running,
    sourceState = 'ready',
    retention = null,
    confirmRetention,
    cancelRetention,
    refreshRequired = false,
    refreshSessions,
  }: {
    sessions: BulkSession[];
    currentSessionId: string;
    saveName: string;
    setSaveName: (value: string) => void;
    saveCurrent: () => void | Promise<void>;
    loadSession: (session: BulkSession) => void | Promise<void>;
    resumeSession: (session: BulkSession) => void | Promise<void>;
    deleteSession: (session: BulkSession) => void | Promise<void>;
    exportSessions: () => void | Promise<void>;
    status: string;
    canSave: boolean;
    profileContextLoading: boolean;
    running: boolean;
    sourceState?: BrowserLocalCollectionLoadState;
    retention?: BulkSessionSavePreview | null;
    confirmRetention: () => void | Promise<void>;
    cancelRetention: () => void;
    refreshRequired?: boolean;
    refreshSessions: () => void | Promise<void>;
  } = $props();

  let baselineId = $state('');
  let currentId = $state('');
  let componentRoot = $state<HTMLElement>();
  let retentionHeading = $state<HTMLHeadingElement>();
  $effect(() => {
    const preview = retention;
    if (preview) void tick().then(() => { if (retention === preview) retentionHeading?.focus(); });
  });

  async function cancelAndFocus() {
    cancelRetention();
    await tick();
    document.getElementById('bulk-session-save')?.focus();
  }
  const baseline = $derived(sessions.find((session) => session.id === baselineId) || null);
  const current = $derived(sessions.find((session) => session.id === currentId) || null);
  const comparison = $derived(baseline && current ? compareSavedBulkSessions(baseline, current) : null);

  function completedCount(session: BulkSession): number {
    return session.results.filter((result) => result.status === 'complete').length;
  }

  function failedCount(session: BulkSession): number {
    return session.results.filter((result) => result.status === 'error').length;
  }

  function sourceSummary(session: BulkSession): string {
    const classes = session.results.map((result) => classifyBulkSourceCoverage(result.domain, result.sourceCoverage));
    if (classes.every((value) => value === 'unrecorded')) return 'No usable source outcome was retained';
    const limited = classes.filter((value) => value === 'limited').length;
    return limited
      ? `${limited} result${limited === 1 ? '' : 's'} with limited source coverage`
      : 'Recorded sources complete, skipped, or not published for the registry';
  }

  async function deleteAndFocus(session: BulkSession) {
    const origin = document.activeElement;
    const owner = componentRoot;
    const previousIndex = sessions.findIndex((item) => item.id === session.id);
    await deleteSession(session);
    await tick();
    const active = document.activeElement;
    if (!owner?.isConnected
      || (active instanceof HTMLElement && active !== origin && active !== document.body && active.isConnected)) return;
    if (sessions.some((item) => item.id === session.id)) {
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus();
      return;
    }
    const next = sessions[Math.min(Math.max(0, previousIndex), sessions.length - 1)];
    const candidates = [
      next ? document.getElementById(`bulk-session-delete-${next.id}`) : null,
      document.getElementById('bulk-session-name'),
      document.getElementById('bulk-sessions-title'),
    ];
    const target = candidates.find((candidate) => candidate instanceof HTMLElement);
    if (target instanceof HTMLElement) target.focus();
  }
</script>

<section class="bulk-sessions card" aria-labelledby="bulk-sessions-title" bind:this={componentRoot}>
  <div class="section-heading">
    <div>
      <p class="eyebrow">Saved workspace</p>
      <h2 id="bulk-sessions-title" tabindex="-1">Saved Bulk sessions</h2>
      <p>Save compact results and source states so an incomplete investigation can be resumed or compared later. Raw source payloads and contact records are excluded.</p>
    </div>
    {#if sourceState === 'ready' && sessions.length}<button type="button" class="btn" onclick={exportSessions} disabled={running}>Export sessions</button>{/if}
  </div>

  {#if sourceState !== 'ready'}
    <p class="source-state {sourceState}" role={sourceState === 'unavailable' ? 'alert' : 'status'}>Saved Bulk sessions {sourceState === 'idle' ? 'have not been loaded' : sourceState === 'loading' ? 'are still loading' : 'could not be read'}.{#if sourceState === 'unavailable'} {unavailableNextStep(['bulk_sessions'], () => 'Reload to retry; saved work has not been changed.')}{/if}</p>
  {:else}
  <div class="save-row">
    <label>
      Session name
      <input
        id="bulk-session-name"
        value={saveName}
        maxlength="100"
        placeholder="July priority review"
        disabled={running}
        oninput={(event) => setSaveName(event.currentTarget.value)}
      />
    </label>
    <button id="bulk-session-save" type="button" class="primary" disabled={profileContextLoading || !canSave || !saveName.trim()} onclick={saveCurrent}>
      {currentSessionId ? 'Update saved session' : 'Save current session'}
    </button>
  </div>
  {#if status}<p class="session-status" role="status">{status}</p>{/if}
  {#if refreshRequired}<button type="button" class="btn" disabled={running} onclick={refreshSessions}>Reload saved sessions</button>{/if}
  {#if retention}
    <section class="retention-review" aria-labelledby="bulk-retention-title">
      <h3 id="bulk-retention-title" tabindex="-1" bind:this={retentionHeading}>Review storage changes</h3>
      <p>Saving “{retention.session.name}” would remove {retention.removed.length} saved session{retention.removed.length === 1 ? '' : 's'} ({retention.removedBytes.toLocaleString()} stored bytes). Export them first if you need to retain them.</p>
      <ul>{#each retention.removed as session (session.id)}<li>{session.name} · {session.results.length} retained result{session.results.length === 1 ? '' : 's'}</li>{/each}</ul>
      <div class="session-actions">
        <button type="button" class="btn" disabled={running} onclick={exportSessions}>Export before saving</button>
        <button type="button" class="btn" disabled={running} onclick={cancelAndFocus}>Cancel save</button>
        <button type="button" class="btn danger" disabled={running} onclick={confirmRetention}>Remove listed sessions and save</button>
      </div>
    </section>
  {/if}

  {#if sessions.length}
    <p>Load restores recorded results without collection. Failed rows are kept until you deliberately retry them.</p>
    <div class="session-list">
      {#each sessions as session (session.id)}
        {const resume = $derived(planBulkSessionResume(session))}
        <article class={{ current: session.id === currentSessionId }}>
          <div>
            <h3>{session.name}</h3>
            <p>{session.mode === 'deep' ? 'Deep' : 'Fast'} · {session.results.length}/{session.domains.length} processed · {sourceSummary(session)}</p>
            <p>Profile context: {tokenLabel(session.profileContext.sourceState)}{session.profileContext.limitation ? ` — ${session.profileContext.limitation}` : ''}</p>
            <dl>
              <div><dt>Complete</dt><dd>{completedCount(session)}</dd></div>
              <div><dt>Failed</dt><dd>{failedCount(session)}</dd></div>
              <div><dt>Unstarted</dt><dd>{resume.pendingDomains.length}</dd></div>
              <div><dt>Saved</dt><dd>{formatEvidenceDate(session.updatedAt)}</dd></div>
            </dl>
            {#if resume.pendingDomains.length}<p>Resume keeps {resume.retainedRows} recorded row{resume.retainedRows === 1 ? '' : 's'} and collects only the {resume.pendingDomains.length} unstarted domain{resume.pendingDomains.length === 1 ? '' : 's'}.</p>{/if}
          </div>
          <div class="session-actions">
            <button type="button" class="btn small" disabled={profileContextLoading || running || Boolean(retention)} onclick={() => loadSession(session)}>Load</button>
            {#if resume.pendingDomains.length > 0}
              <button type="button" class="btn small" disabled={profileContextLoading || running || Boolean(retention)} onclick={() => resumeSession(session)}>Resume unstarted</button>
            {/if}
            <button id={`bulk-session-delete-${session.id}`} type="button" class="btn small danger" disabled={running || Boolean(retention)} onclick={() => void deleteAndFocus(session)}>Delete</button>
          </div>
        </article>
      {/each}
    </div>

    {#if sessions.length > 1}
      <details class="comparison">
        <summary>Compare two saved sessions</summary>
        <div class="compare-controls">
          <label>Baseline
            <select bind:value={baselineId} aria-label="Baseline">
              <option value="">Choose a session</option>
              {#each sessions as session}<option value={session.id}>{session.name}</option>{/each}
            </select>
          </label>
          <label>Later session
            <select bind:value={currentId} aria-label="Later session">
              <option value="">Choose a session</option>
              {#each sessions as session}<option value={session.id}>{session.name}</option>{/each}
            </select>
          </label>
        </div>
        {#if baselineId && currentId && baselineId === currentId}
          <p class="session-status">Choose two different sessions.</p>
        {:else if baseline && current && baseline.updatedAt > current.updatedAt}
          <p class="session-status" role="status">The baseline was saved after the later session. Swap the selections to compare them.</p>
        {:else if comparison}
          <p><strong>{comparison.changed}</strong> with differences, <strong>{comparison.added}</strong> added, <strong>{comparison.removed}</strong> absent from the later processed results, and <strong>{comparison.unchanged}</strong> with no comparable differences recorded. A lack of comparable differences does not establish that a domain was unchanged.</p>
          {#if comparison.rows.length}
            <div class="table-wrap">
              <table>
                <thead><tr><th>Domain</th><th>Recorded difference</th></tr></thead>
                <tbody>
                  {#each comparison.rows as row}
                    <tr><th scope="row" data-label="Domain">{row.domain}</th><td data-label="Recorded difference">{row.changes.join(' ')}</td></tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
          <ul class="limitations">{#each comparison.limitations as limitation}<li>{limitation}</li>{/each}</ul>
        {/if}
      </details>
    {/if}
  {:else}
    <div class="empty-state inline"><InvestigationSketch scene="records" /><p>No Bulk sessions have been saved in this workspace.</p></div>
  {/if}
  {/if}
</section>

<style>
  .bulk-sessions{margin-top:16px;padding:var(--card-pad)}
  .section-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
  .section-heading h2,.section-heading p{margin:0}
  .section-heading>div>p:last-child{margin-top:6px;color:var(--muted);max-width:75ch}
  .save-row{display:grid;grid-template-columns:minmax(220px,1fr) auto;align-items:end;gap:12px;margin-top:18px}
  label{display:grid;gap:6px;font-size:var(--text-sm);font-weight:650}
  input,select{width:100%}
  .session-status{color:var(--amber);margin:10px 0 0}.source-state{margin:16px 0 0;padding:10px 12px;border:1px dotted var(--muted);border-radius:var(--radius-sm);color:var(--muted);line-height:1.5}.source-state.loading{border-style:solid}
  .session-list{display:grid;gap:10px;margin-top:18px}
  article{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;border:1px solid var(--border);border-radius:var(--radius-sm);padding:14px;background:var(--panel-raised)}
  article.current{border-color:var(--accent)}
  article h3,article p{margin:0}
  article p{color:var(--muted);font-size:var(--text-sm);margin-top:4px}
  dl{display:flex;flex-wrap:wrap;gap:8px 16px;margin:12px 0 0}
  dl div{display:flex;gap:6px}
  dt{color:var(--muted);font-size:var(--text-xs);flex-shrink:0}
  dd{min-width:0;margin:0;font-weight:700;font-size:var(--text-xs)}
  .session-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
  .retention-review{margin-top:16px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-sm);overflow-wrap:anywhere}
  .retention-review h3{margin:0}.retention-review .session-actions{justify-content:flex-start}
  .comparison{margin-top:18px;border-top:1px solid var(--border);padding-top:14px}
  .comparison summary{cursor:pointer;font-weight:700}
  .compare-controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:14px 0}
  .table-wrap{max-height:360px;overflow:auto;border:1px solid var(--border);border-radius:var(--radius-sm)}
  table{width:100%;border-collapse:collapse}
  th,td{text-align:left;vertical-align:top;padding:9px;border-bottom:1px solid var(--border);overflow-wrap:anywhere}
  tbody tr:last-child th,tbody tr:last-child td{border-bottom:0}
  .limitations{color:var(--muted);font-size:var(--text-sm)}
  @media(max-width:700px){
    .section-heading,article{display:grid}
    .save-row,.compare-controls{grid-template-columns:1fr}
    .session-actions{justify-content:flex-start}
    .table-wrap{max-height:none;overflow:visible;border:0}
    table,tbody{display:block}
    thead{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    tbody{display:grid;gap:8px}
    tr{display:block;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
    th,td{display:block;min-width:0;padding:7px 0;border:0;overflow-wrap:anywhere}
    th{padding-top:0;padding-bottom:9px;border-bottom:1px solid var(--border)}
    td::before{content:attr(data-label);display:block;margin-bottom:4px;color:var(--muted);font:600 .62rem var(--mono);letter-spacing:.06em;text-transform:uppercase}
  }
</style>
