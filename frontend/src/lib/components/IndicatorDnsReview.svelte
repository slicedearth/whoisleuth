<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { captureConsoleReferenceScope, subscribeConsoleReferenceView } from '#lib/console-workflow-state.ts';
  import { onDisclosureClose } from '#lib/disclosure-close.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import type { ManagedIndicatorSet } from '../../../../packages/interchange/managed-indicator-set.mts';
  import { MAX_INFRASTRUCTURE_OBSERVATION_BYTES } from '../../../../packages/contracts/external-observation-interchange.mts';
  import { reviewIndicatorDnsNames } from '../../../../packages/investigation/indicator-dns-review.mts';
  import Pagination from './Pagination.svelte';

  let { manifest }: { manifest: ManagedIndicatorSet } = $props();
  let open = $state(false), busy = $state(false), message = $state(''), page = $state(1);
  let input = $state<HTMLInputElement>();
  let result = $state.raw<ReturnType<typeof reviewIndicatorDnsNames> | null>(null);
  let generation = 0;
  const pageSize = 12;
  const pageCount = $derived(Math.max(1, Math.ceil((result?.matches.length ?? 0) / pageSize)));
  function clear() {
    generation++; result = null; busy = false; message = ''; page = 1;
    if (input) input.value = '';
  }
  onDestroy(clear);
  onMount(() => {
    let scope = captureConsoleReferenceScope();
    return subscribeConsoleReferenceView(() => {
      const next = captureConsoleReferenceScope();
      if (scope.workspaceId !== next.workspaceId || scope.generation !== next.generation) clear();
      scope = next;
    });
  });
  async function review(file?: File) {
    clear();
    if (!file || !open) return;
    const current = generation;
    busy = true;
    try {
      if (!file.size || file.size > MAX_INFRASTRUCTURE_OBSERVATION_BYTES) throw new Error('Choose one non-empty infrastructure snapshot within the supported size.');
      const { parseInfrastructureObservation } = await import('../../../../packages/investigation/infrastructure-observation.mts');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (generation !== current || !open) return;
      result = reviewIndicatorDnsNames(manifest, parseInfrastructureObservation(text));
    } catch (cause) {
      if (generation === current) message = cause instanceof Error ? cause.message : 'The selected snapshot could not be read.';
    } finally { if (generation === current) busy = false; }
  }
</script>

<svelte:window onpagehide={clear} />
<details bind:open {@attach onDisclosureClose(clear)}>
  <summary>Compare with a saved DNS snapshot</summary>
  {#if open}
    <section aria-label="Exact DNS name comparison" aria-busy={busy}>
      <p>Compare verified indicator revision {manifest.revision} with one selected infrastructure snapshot. Only exact queried names match, not DNS answers, alias targets, parents or certificate names. A match is not a visit, an enforcement result or a threat verdict.</p>
      <label>Saved infrastructure snapshot<input type="file" accept="application/json,.json" bind:this={input} onchange={event => void review(event.currentTarget.files?.[0])} /></label>
      {#if busy}<p role="status">Checking the selected snapshot…</p>{/if}
      {#if message}<p role="alert">{message}</p>{/if}
      {#if result}
        <p role="status">{result.matches.length} exact {result.matches.length === 1 ? 'name' : 'names'} matched across {result.totalRows} selected DNS rows.</p>
        <p>Snapshot {result.snapshot.id} · {formatEvidenceDate(result.snapshot.observedAt)} · {result.snapshot.state}{result.snapshot.truncated ? ' · truncated' : ''}. Missing rows do not establish absence.</p>
        <p>Indicator revision {result.revision.number} · {formatEvidenceDate(result.revision.modifiedAt)}. Its recorded deadlines and withdrawals do not reconstruct the indicator state at the DNS observation time.</p>
        <details><summary>Verified revision digest</summary><code>{result.revision.digest}</code></details>
        <ol aria-label="Exact queried-name matches">
          {#each result.matches.slice((page - 1) * pageSize, page * pageSize) as match (match.domain)}
            <li><strong>{match.domain}</strong>
              <details><summary>{match.rows.length} matching DNS {match.rows.length === 1 ? 'row' : 'rows'} · {match.indicators.length} retained {match.indicators.length === 1 ? 'identity' : 'identities'}</summary>
                <ul aria-label="DNS observation rows">{#each match.rows as row}<li>{row.type} · {row.outcome.replaceAll('_', ' ')} · {row.source.name} ({row.source.evidenceClass.replaceAll('_', ' ')}) · {formatEvidenceDate(row.observedAt)} · {row.complete && !row.truncated ? 'Complete selected row' : 'Incomplete or bounded row'}</li>{/each}</ul>
                <ul aria-label="Retained indicator identities">{#each match.indicators as item (item.id)}<li><code>{item.id}</code> · Added {formatEvidenceDate(item.createdAt)} · {item.withdrawnAt ? `Withdrawn ${formatEvidenceDate(item.withdrawnAt)}` : `Review deadline ${formatEvidenceDate(item.expiresAt)}`}</li>{/each}</ul>
              </details>
            </li>
          {/each}
        </ol>
        <Pagination currentPage={page} {pageCount} setPage={value => page = value} ariaLabel="Exact DNS match pages" />
      {/if}
    </section>
  {/if}
</details>

<style>
  summary{cursor:pointer;min-height:44px;align-content:center}
  section{display:grid;gap:10px;min-width:0;padding-block:8px;font-size:var(--text-xs);overflow-wrap:anywhere}
  p,ol,ul{margin:0}label{display:grid;gap:6px}input{min-width:0;max-width:100%}li{margin-block:6px}
  [role='alert']{color:var(--danger)}@media print{details{display:none}}
</style>
