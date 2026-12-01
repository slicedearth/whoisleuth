<script lang="ts">
  import type { CaseRecord } from '#lib/cases.ts';
  import { caseResponseScopeReview } from '../../../../packages/cases/case-response-scope.mts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';

  // Compares one action's recorded scope with the Case evidence. Read-only.
  let { record, actionId }: { record: CaseRecord; actionId: string } = $props();
  const review = $derived(caseResponseScopeReview(record, actionId));
  const recipient = (id: string) => record.actions.find((action) => action.id === id)?.recipient ?? id;
  const kind = (value: string) => value.replaceAll('_', ' ');
</script>

{#if review}
  <section class="response-scope" aria-label="What this request covers">
    <h5>What this request covers</h5>
    {#if review.objects.length}
      <ul>{#each review.objects as object (JSON.stringify(object))}<li><strong>{kind(object.kind)}</strong> <span>{object.identifier}</span></li>{/each}</ul>
    {:else}
      <p class="attention">This action has no explicit object scope. Record its objects in the Response stage before preparing a request.</p>
    {/if}
    {#if review.broaderThanEvidence}<p class="attention">The request covers a whole domain or hostname, while the evidence identifies specific pages. Consider whether a narrower request is enough.</p>{/if}
    {#if review.targetContext.length}
      <details>
        <summary>Incident hosts and possible recipients</summary>
        <ul>{#each review.targetContext as target (target.id)}
          <li>
            <strong>{target.hostname} · {target.covered ? 'addressed by this request' : 'not addressed'}</strong>
            <small>Host from the retained incident link, not a collection result.</small>
            {#if target.scope?.relation === 'child'}
              <small>The registrable parent is {target.scope.registrableDomain}. The hostname or exact object may need a narrower request than the parent registration.</small>
            {:else if target.scope?.relation === 'apex'}
              <small>The incident hostname is the registrable domain. A request concerning only one page can still be narrower.</small>
            {:else}
              <small>Outside this Case's registration scope. Do not use this Case's registrar for this host.</small>
            {/if}
            {#if target.destination}
              <small>Latest retained host check ended at {target.destination.hostname} ({formatEvidenceDate(target.destination.observedAt)} · {target.destination.source}). This does not verify the exact incident link or its current destination.</small>
            {/if}
            {#if target.registrar}
              <small>Registrar reported for the registration: {target.registrar.name} ({formatEvidenceDate(target.registrar.observedAt)} · {target.registrar.source}). This is not the content operator.</small>
            {/if}
            {#if target.route.platform}
              <small>Possible content recipient: {target.route.platform.label} · matched by hostname against the reviewed routing catalogue.</small>
              {#each target.route.routes as route (route.id)}
                <a href={route.guidanceUrl} target="_blank" rel="noopener noreferrer">{route.label} (external)</a>
              {/each}
              {#if !target.route.routes.length}<small>{target.route.limitation}</small>{/if}
            {:else}
              <small>No reviewed platform match for this hostname. Identify the content operator separately before sharing evidence.</small>
            {/if}
          </li>
        {/each}</ul>
      </details>
    {/if}
    {#if review.unaddressed.length}
      <h6>Not addressed by this request</h6>
      <ul>{#each review.unaddressed as item (item.incidentTargetId)}<li><span>{item.url}</span><small>{item.otherActionIds.length ? `Covered by: ${item.otherActionIds.map(recipient).join(', ')}` : 'No action covers it yet'}</small></li>{/each}</ul>
    {/if}
    {#each review.concerns as concern (`${concern.id}|${concern.hostname ?? ''}`)}
      {#if concern.id === 'mail_observed'}<p class="attention">Mail was configured for {concern.hostname} at its latest retained observation ({formatEvidenceDate(concern.observedAt ?? null)}). This request could affect it; that does not show the mail is in use.</p>
      {:else if concern.id === 'child_mail_observed'}<p class="attention">{concern.hostname}, under the requested domain, had mail configured at its latest retained observation ({formatEvidenceDate(concern.observedAt ?? null)}). A domain-wide action could affect it.</p>
      {:else if concern.id === 'mail_conflicting'}<p class="attention">Retained snapshots of {concern.hostname} that could each be the latest record different mail configurations, so no result is given.</p>
      {:else if concern.id === 'mail_unknown'}<p>Retained evidence does not show whether mail or other services are configured for {concern.hostname}.</p>
      {:else}<p class="attention">Other hostnames under this domain appear in retained evidence: {concern.hostnames?.join(', ')}. A domain-wide action would also affect them.</p>{/if}
    {/each}
    <p class="note">This compares the recorded scope with retained evidence. It does not predict the recipient's decision.</p>
  </section>
{/if}

<style>
  .response-scope { display: grid; gap: 6px; min-width: 0; margin-top: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
  h5, h6 { margin: 0; font: 650 var(--text-sm) var(--font-heading); }
  h6 { margin-top: 4px; font-size: var(--text-xs); }
  ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
  li { display: grid; gap: 2px; min-width: 0; font-size: var(--text-xs); }
  li span, p { overflow-wrap: anywhere; }
  li small, p { color: var(--muted); font-size: var(--text-xs); line-height: 1.5; }
  p { margin: 0; }
  p.attention { color: var(--text); border-left: 2px solid var(--amber); padding-left: 8px; }
  details { min-width: 0; font-size: var(--text-xs); }
  summary { cursor: pointer; }
  details li { padding-block: 8px; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }
</style>
