<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { LookupEvidenceReplay } from '#lib/analysis/lookup-evidence-replay.ts';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES } from '../../../../packages/contracts/lookup-evidence.mts';
  import { sha256ArtifactBytes } from '../../../../packages/evidence/artifact-integrity.mts';
  import Pagination from './Pagination.svelte';

  let { profiles }: { profiles: readonly BrandProfile[] } = $props();
  type Row = NonNullable<LookupEvidenceReplay['registrationExpiry']> & { digest: string; exportedAt: string };
  type Report = { rows: readonly Row[]; outside: number; duplicates: number; unreadable: number };
  const MAX_FILES = 24, TOTAL_BYTES = 20 * 1024 * 1024, PAGE_SIZE = 10;
  const stateLabels = { reported: 'Reported', not_reported: 'Not reported', incomplete: 'Incomplete or unavailable', conflicting: 'Conflicting dates' } as const;
  let open = $state(false), busy = $state(false), error = $state(''), page = $state(1), generation = 0;
  let report = $state.raw<Report | null>(null), input = $state<HTMLInputElement>();
  const official = $derived.by(() => {
    const domains = new Map<string, Set<string>>();
    for (const profile of profiles) for (const domain of profile.officialDomains) {
      const names = domains.get(domain) ?? new Set<string>();
      names.add(profile.name); domains.set(domain, names);
    }
    return domains;
  });
  function reset() {
    generation++; busy = false; error = ''; report = null; page = 1;
    if (input) input.value = '';
  }
  $effect(() => { profiles; untrack(reset); });
  onDestroy(reset);
  onMount(() => {
    let scope = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (scope.workspaceId !== next.workspaceId || scope.generation !== next.generation) reset();
      scope = next;
    });
  });

  async function review(files: FileList | null) {
    // Copy only an admitted selection before clearing the browser control.
    const selected = files && files.length <= MAX_FILES ? Array.from(files) : null;
    reset();
    if (!open) return;
    if (!selected || selected.some(file => !file.size || file.size > LOOKUP_EVIDENCE_PORTABLE_MAX_BYTES)
      || selected.reduce((sum, file) => sum + file.size, 0) > TOTAL_BYTES) {
      error = 'Select up to 24 non-empty Lookup evidence files, at most 5 MiB each and 20 MiB combined.';
      return;
    }
    if (!selected.length) return;
    const current = generation, scope = official;
    const owns = () => current === generation && open && scope === official;
    busy = true;
    try {
      const { parseLookupEvidenceReplay } = await import('#lib/analysis/lookup-evidence-replay.ts');
      const rows: Row[] = [], seen = new Set<string>();
      let outside = 0, duplicates = 0, unreadable = 0;
      for (const file of selected) {
        if (!owns()) return;
        let bytes: Uint8Array | undefined;
        try {
          bytes = new Uint8Array(await file.arrayBuffer());
          if (!owns()) return;
          const replay = await parseLookupEvidenceReplay(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { includeRegistrationExpiry: true });
          if (!owns()) return;
          if (!replay.registrationExpiry || !scope.has(replay.registrationExpiry.domain)) { outside++; continue; }
          // File identity includes bytes such as a UTF-8 marker removed by decoding.
          const digest = (await sha256ArtifactBytes(bytes)).slice('sha256:'.length);
          if (!owns()) return;
          if (seen.has(digest)) duplicates++;
          else {
            seen.add(digest);
            rows.push({ ...replay.registrationExpiry, digest, exportedAt: replay.exportedAt });
          }
        } catch { unreadable++; }
        finally { bytes?.fill(0); }
      }
      if (owns()) report = { rows: rows.sort((a, b) => a.domain.localeCompare(b.domain)
        || (b.observedAt ?? '').localeCompare(a.observedAt ?? '') || a.digest.localeCompare(b.digest)), outside, duplicates, unreadable };
    } catch { if (owns()) error = 'Lookup file review could not be opened.'; }
    finally { if (owns()) busy = false; }
  }
</script>

<svelte:window onpagehide={reset} />
<details class="card renewal-ledger" bind:open ontoggle={() => { if (!open) reset(); }}>
  <summary>Review expiry across Brands</summary>
  {#if open}
    <section aria-label="Brand renewal evidence ledger" aria-busy={busy}>
      <p>Compare selected Lookup evidence for {official.size} distinct domains declared official in the current Brand Profiles. The ledger keeps separate registry and registrar expiry events from each selected Registry RDAP publication. It does not check account renewal, billing or current registration.</p>
      <label>Saved Lookup evidence files<input type="file" accept="application/json,.json" multiple bind:this={input} onchange={event => void review(event.currentTarget.files)} /></label>
      {#if busy}<p role="status">Reading selected Lookup evidence…</p>{/if}
      {#if error}<p role="alert">{error}</p>{/if}
      {#if report}
        <p role="status">{report.rows.length} in-scope {report.rows.length === 1 ? 'file' : 'files'} · {report.outside} outside scope · {report.duplicates} identical files skipped · {report.unreadable} unreadable or unsupported.</p>
        <p>Observation times are when the source was read, not when you opened the files. Distinct files stay separate; an old date is not a current deadline.</p>
        <ol aria-label="Selected expiry files">
          {#each report.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) as row (row.digest)}
            {@const names = [...(official.get(row.domain) ?? [])].sort()}
            <li>
              <h3>{row.domain}</h3><p>{names.slice(0, 3).join(', ')}{names.length > 3 ? ` and ${names.length - 3} other Brand Profiles` : ''}</p>
              <p>Registry RDAP · {row.sourceState.replaceAll('_', ' ')} · {row.observedAt ? `Observed ${formatEvidenceDate(row.observedAt)}` : 'Observation time unavailable'}</p>
              <dl>{#each row.events as event (event.action)}<div><dt>{event.label}</dt><dd>{stateLabels[event.state]}{event.dates.length ? ` · ${event.dates.join(' / ')}` : ''}</dd></div>{/each}</dl>
              <details><summary>Saved file identity</summary><p>Exported {formatEvidenceDate(row.exportedAt)} · SHA-256 <code>{row.digest}</code></p></details>
            </li>
          {/each}
        </ol>
        <Pagination currentPage={page} pageCount={Math.max(1, Math.ceil(report.rows.length / PAGE_SIZE))} setPage={value => page = value} ariaLabel="Renewal publication pages" />
      {/if}
    </section>
  {/if}
</details>

<style>
  .renewal-ledger{margin-block:16px;padding:var(--card-pad);min-width:0}
  summary{cursor:pointer;min-height:44px;align-content:center;font-weight:650}section,label{display:grid;gap:8px;min-width:0}
  section{font-size:var(--text-xs);overflow-wrap:anywhere}input{min-width:0;max-width:32rem;width:100%}
  p,h3,ol,dl,dd{margin:0}ol{display:grid;gap:10px;padding-inline-start:20px}li{min-width:0;border-top:1px solid var(--border);padding-top:10px}
  dl{display:grid;gap:6px;margin-top:6px}dt{font-weight:650}dd{color:var(--muted)}[role='alert']{color:var(--danger)}
  @media print{.renewal-ledger{display:none}}
</style>
