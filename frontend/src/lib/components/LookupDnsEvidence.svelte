<script lang="ts">
  import DnsChangeRehearsal from '#lib/components/DnsChangeRehearsal.svelte';
  import ResolverComparison from '#lib/components/ResolverComparison.svelte';
  import { evidenceStatusTone } from '#lib/analysis/evidence-status-tone.ts';
  import type { DnsChangeObservation } from '../../../../packages/investigation/dns-change-verification.mts';
  import DeferredSurface from './DeferredSurface.svelte';
  import type { delegationNameserverReview, DelegationNameserverCondition, DelegationNameserverRow, LookupDnsRow } from '#lib/analysis/lookup-dns-display.ts';
  let {
    inReport = false, initiallyExpanded = false,
    status,
    complete,
    rows,
    failureDetail,
    truncated,
    delegation = null,
    rehearsalEvidence = {},
    getExportTime,
    domain = '',
    observationHostname = '',
    allowRehearsal = false,
    headingId = 'dns-title',
    title = 'DNS evidence',
    summaryDetail = 'Observed records, provenance and limits',
    note = 'Point-in-time resolver evidence. Verify shared DNS infrastructure independently.',
  }: {
    status: string;
    complete: boolean;
    rows: readonly LookupDnsRow[];
    failureDetail: string;
    truncated: boolean;
    delegation?: {
      domain?: string;
      status: string;
      complete: boolean;
      detail: string;
      parentNameservers: readonly string[];
      registryNameservers: readonly string[];
      findings: readonly {
        id: string;
        label: string;
        state: string;
        summary: string;
        detail: string;
        remediation: string;
      }[];
      authorities: readonly {
        nameserver: string;
        state: string;
        addressSource: string;
        addresses: readonly string[];
        attempts?: readonly { address: string; state: string }[];
        nameservers: readonly string[];
        soaPrimary: string;
        soa?: {
          nsname: string | null;
          hostmaster: string | null;
          serial: number | null;
          refresh: number | null;
          retry: number | null;
          expire: number | null;
          minttl: number | null;
        } | null;
      }[];
      recordMatrix: readonly {
        type: string;
        state: string;
        observations: readonly {
          nameserver: string;
          state: string;
          values: readonly string[];
          error: string;
          truncated: boolean;
          discarded: number;
        }[];
      }[];
      nameserverReview?: ReturnType<typeof delegationNameserverReview>;
      limitations: readonly string[];
    } | null;
    rehearsalEvidence?: {
      evidenceComplete?: boolean;
      verification?: DnsChangeObservation | null;
      registryNameservers?: readonly string[];
      currentGlue?: readonly unknown[];
      currentDs?: readonly unknown[];
      currentMx?: readonly unknown[];
      currentCaa?: readonly unknown[];
      currentCriticalAddresses?: readonly unknown[];
      currentRegistrationStatuses?: readonly unknown[];
      currentTlsSpkiSha256?: unknown;
    };
    domain?: string;
    observationHostname?: string;
    allowRehearsal?: boolean;
    getExportTime?: () => string;
    inReport?: boolean;
    initiallyExpanded?: boolean;
    headingId?: string;
    title?: string;
    summaryDetail?: string;
    note?: string;
  } = $props();
  const loadVerification = () => import('./DnsChangeVerification.svelte');
  const CONDITION_LABEL: Readonly<Record<DelegationNameserverCondition, string>> = {
    lame: 'Refused or not authoritative',
    unreachable: 'Not confirmed',
    disagrees: 'Answers disagree',
    partial: 'Partly checked',
    not_queried: 'Not queried',
    answered: 'Answered',
  };
  const LISTED_BY: Readonly<Record<DelegationNameserverRow['listedBy'], string>> = {
    recursive_and_registry: 'Listed by the recursive delegation and the registry',
    recursive_only: 'Listed by the recursive delegation only',
    registry_only: 'Listed by the registry publication only',
    recursive_seen: 'Listed by the recursive observation; registry comparison incomplete',
    registry_seen: 'Listed by the registry publication; recursive comparison incomplete',
    unconfirmed: 'Listing source not established',
  };
  let verificationOpen = $state(false);
</script>

{#snippet titleRow()}
<span class="evidence-summary-row">
      <span class="evidence-summary-copy">{#if !inReport}<span class="eyebrow">Deep-scan evidence</span>{/if}<span class="evidence-summary-title" id={headingId} role="heading" aria-level="4">{title}</span><span class="evidence-summary-detail">{summaryDetail}</span></span>
      <span class="evidence-status {evidenceStatusTone(status, { complete })}">{status}</span>
    </span>
{/snippet}
{#snippet answerText(value: string, label: string)}
  {#if label === 'AAAA' && value.length <= 45 && value.includes(':')}
    <!-- Allow breaks between IPv6 groups without changing the copied address. -->
    <bdi>{#each value.split(/(?<=:)(?!:)/u) as part, index}{#if index}<wbr>{/if}{part}{/each}</bdi>
  {:else}
    <bdi>{value}</bdi>
  {/if}
{/snippet}
{#snippet body()}
  <div class="evidence-body">
    <div class="dns-grid stat-grid">
      {#each rows as row}
        <article class={{ 'many-answers': (row.answers?.length ?? 0) > 3 }}>
          <small>{row.label}</small>
          {#if row.answers && row.answers.length > 1}
            <ul class="dns-answers" role="list">
              {#each row.answers as answer}<li>{@render answerText(answer, row.label)}</li>{/each}
            </ul>
            {#if row.note}<p>{row.note}</p>{/if}
          {:else}
            <strong class={{ 'long-value': row.value.length > 32, answer: !!row.answers }}>
              {@render answerText(row.answers?.[0] ?? row.value, row.label)}{#if row.note}{' · '}{row.note}{/if}
            </strong>
          {/if}
        </article>
      {/each}
    </div>
    {#if failureDetail}
      <p class="callout warn dns-warning">DNS check incomplete: {failureDetail}.</p>
    {/if}
    {#if delegation}
      <section class="delegation" aria-labelledby="delegation-title">
        <div class="delegation-head">
          <div><p class="eyebrow">Delegation review</p><h5 id="delegation-title">Authoritative DNS health</h5></div>
          <span class="evidence-status {evidenceStatusTone(delegation.status, { complete: delegation.complete })}">{delegation.status}</span>
        </div>
        <p class="delegation-detail">{delegation.detail}</p>
        {#if delegation.domain}<p class="delegation-detail">Registration-delegation target: {delegation.domain}.</p>{/if}
        <div class="delegation-sources">
          <article><small>Recursive nameserver observation</small><strong>{delegation.parentNameservers.join(' · ') || 'Unavailable'}</strong></article>
          <article><small>Registry publication</small><strong>{delegation.registryNameservers.join(' · ') || 'Unavailable'}</strong></article>
        </div>
        <div class="delegation-findings">
          {#each delegation.findings as finding}
            <article class={`delegation-finding state-${finding.state}`}>
              <div><strong>{finding.label}</strong><span>{finding.state}</span></div>
              <p>{finding.summary}</p>
              <small>{finding.detail}</small>
              {#if finding.state !== 'healthy'}<b>Review: {finding.remediation}</b>{/if}
            </article>
          {/each}
        </div>
        {#if delegation.nameserverReview?.rows.length}
          {const review = $derived(delegation.nameserverReview)}
          <details class="authority-detail nameserver-review" open={review.attention > 0}>
            <summary>Nameserver maintenance review · {review.attention ? `${review.attention} of ${review.rows.length} need attention` : `${review.rows.length} answered`}</summary>
            <div>
              <ul class="nameserver-rows">
                {#each review.rows as row (row.nameserver)}
                  <li class={`condition-${row.condition}`}>
                    <div><strong>{row.nameserver}</strong><span class="authority-state">{CONDITION_LABEL[row.condition]}</span></div>
                    <small>{LISTED_BY[row.listedBy]}</small>
                    {#each row.reasons as reason}<p>{reason}</p>{/each}
                  </li>
                {/each}
              </ul>
              <section aria-label="What the domain owner can verify">
                <p class="owner-heading">What the domain owner can verify</p>
                <ol>{#each review.ownerSteps as step}<li>{step}</li>{/each}</ol>
              </section>
            </div>
          </details>
        {/if}
        {#if delegation.authorities.length}
          <details class="authority-detail">
            <summary>Direct nameserver observations</summary>
            <div>
              {#each delegation.authorities as authority}
                {const partialSamples = $derived(authority.state === 'success' && authority.attempts?.some(attempt => attempt.state !== 'success'))}
                <article>
                  <div><strong>{authority.nameserver}</strong><span class={`authority-state state-${partialSamples ? 'partial' : authority.state}`}>{partialSamples ? 'Partly checked' : authority.state}</span></div>
                  {#if authority.attempts?.length}
                    <ul class="address-samples" aria-label="Sampled addresses">
                      {#each authority.attempts as attempt}<li><span>{attempt.address}</span> · {attempt.state === 'success' ? 'Answered' : attempt.state === 'lame' ? 'Refused or not authoritative' : attempt.state === 'partial' ? 'Partial answer' : 'No answer confirmed'}</li>{/each}
                    </ul>
                    <small>{authority.addressSource}</small>
                  {:else}
                    <p>{authority.addresses.join(' · ') || 'No eligible public address'} · {authority.addressSource}</p>
                  {/if}
                  <small>NS answer: {authority.nameservers.join(' · ') || 'Unavailable'} · SOA primary: {authority.soaPrimary || 'Unavailable'}</small>
                  {#if authority.soa}
                    <dl class="soa-detail">
                      <div><dt>Serial</dt><dd>{authority.soa.serial ?? 'Unavailable'}</dd></div>
                      <div><dt>Refresh</dt><dd>{authority.soa.refresh ?? 'Unavailable'}{authority.soa.refresh !== null ? ' s' : ''}</dd></div>
                      <div><dt>Retry</dt><dd>{authority.soa.retry ?? 'Unavailable'}{authority.soa.retry !== null ? ' s' : ''}</dd></div>
                      <div><dt>Expire</dt><dd>{authority.soa.expire ?? 'Unavailable'}{authority.soa.expire !== null ? ' s' : ''}</dd></div>
                    </dl>
                  {/if}
                </article>
              {/each}
            </div>
          </details>
        {/if}
        {#if delegation.recordMatrix.length}
          <details class="authority-detail record-matrix">
            <summary>Authoritative record agreement</summary>
            <div>
              {#each delegation.recordMatrix as row}
                <article>
                  <div><strong>{row.type}</strong><span class={`authority-state matrix-${row.state}`}>{row.state}</span></div>
                  <ul>
                    {#each row.observations as observation}
                      <li>
                        <b>{observation.nameserver}</b>
                        <span>{observation.values.join(' · ') || (observation.state === 'not_found' ? 'No record observed' : observation.error || observation.state)}</span>
                        {#if observation.truncated || observation.discarded > 0}
                          <small>Retained values are incomplete{observation.discarded > 0 ? ` · ${observation.discarded} discarded` : ''}.</small>
                        {/if}
                      </li>
                    {/each}
                  </ul>
                </article>
              {/each}
            </div>
          </details>
        {/if}
        {#if allowRehearsal && domain && getExportTime}
          <DnsChangeRehearsal
            {getExportTime}
            {domain}
            currentNameservers={delegation.parentNameservers}
            registryNameservers={rehearsalEvidence.registryNameservers ?? []}
            currentGlue={rehearsalEvidence.currentGlue ?? []}
            currentDs={rehearsalEvidence.currentDs ?? []}
            observation={rehearsalEvidence.verification ?? null}
            currentMx={rehearsalEvidence.currentMx ?? []}
            currentCaa={rehearsalEvidence.currentCaa ?? []}
            currentCriticalAddresses={rehearsalEvidence.currentCriticalAddresses ?? []}
            currentRegistrationStatuses={rehearsalEvidence.currentRegistrationStatuses ?? []}
            currentTlsSpkiSha256={rehearsalEvidence.currentTlsSpkiSha256 ?? null}
            evidenceComplete={delegation.complete && rehearsalEvidence.evidenceComplete !== false}
          />
        {/if}
        {#if delegation.limitations.length}
          <details class="disclosure evidence-scope-notes" open={!delegation.complete}>
            <summary>Delegation scope and limits</summary>
            <ul>{#each delegation.limitations as limitation}<li>{limitation}</li>{/each}</ul>
          </details>
        {/if}
      </section>
    {/if}
    {#if allowRehearsal && rehearsalEvidence.verification}
      <details class="authority-detail" bind:open={verificationOpen}>
        <summary>Verify a planned DNS change</summary>
        {#if verificationOpen}
          {#key rehearsalEvidence.verification}
            <DeferredSurface load={loadVerification} props={{ observation: rehearsalEvidence.verification }}
              loadingLabel="Opening DNS change verification…" unavailableLabel="DNS change verification could not be opened." />
          {/key}
        {/if}
      </details>
    {/if}
    <p class="card-note">{note}{truncated ? ' Some record inventories were capped.' : ''}</p>
    {#if allowRehearsal && observationHostname}<ResolverComparison hostname={observationHostname} />{/if}
  </div>
{/snippet}
{#if inReport}
  <section class="dns-card evidence-card card" aria-labelledby={headingId}>
    <header class="record-heading">{@render titleRow()}</header>
    {@render body()}
  </section>
{:else}
  <details class="dns-card evidence-card card" aria-labelledby={headingId} open={initiallyExpanded}>
    <summary class="evidence-summary">{@render titleRow()}</summary>
    {@render body()}
  </details>
{/if}


<style>
  .dns-grid {--stat-label-width:min(36%,10rem)}
  .many-answers{grid-column:1/-1}
  .dns-answers,.answer bdi{font:500 var(--text-sm)/1.5 var(--mono);overflow-wrap:anywhere}
  .dns-answers{min-width:0;margin:0;padding:0;list-style:none}
  .dns-answers li + li{margin-top:4px;padding-top:4px;border-top:1px solid var(--border)}
  @media (max-width:600px){.dns-answers,.long-value{grid-column:1/-1}}
  .card-note{margin:12px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .delegation{margin-top:14px;padding-top:14px;border-top:1px solid var(--border)}
  .delegation-head,.delegation-finding>div,.authority-detail article>div{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
  .delegation-head h5{margin:2px 0 0;font-size:var(--text-md)}
  .delegation-detail{margin:8px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}
  .delegation-sources{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px}
  .delegation-sources article,.delegation-finding,.authority-detail article{min-width:0;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .delegation-sources small,.delegation-sources strong{display:block}
  .delegation-sources small,.delegation-finding small,.authority-detail small,.authority-detail p{color:var(--muted);font-size:var(--text-2xs);line-height:1.5}
  .delegation-sources strong{margin-top:5px;font:600 var(--text-xs) var(--mono);overflow-wrap:anywhere}
  .delegation-findings{display:grid;gap:7px;margin-top:8px}
  .delegation-finding{border-left:3px solid var(--border)}
  .delegation-finding.state-healthy{border-left-color:var(--success)}
  .delegation-finding.state-warning{border-left-color:var(--amber)}
  .delegation-finding.state-danger{border-left-color:var(--danger)}
  .delegation-finding>div span,.authority-state{flex:0 0 auto;white-space:nowrap;text-transform:uppercase;font:650 var(--text-2xs) var(--mono);letter-spacing:.04em}
  .delegation-finding p{margin:6px 0 0;font-size:var(--text-xs)}
  .delegation-finding small{display:block;margin-top:5px}
  .delegation-finding b{display:block;margin-top:7px;color:var(--muted);font-size:var(--text-2xs);font-weight:500;line-height:1.5}
  .authority-detail{margin-top:8px;border:1px solid var(--border);border-radius:var(--radius-sm)}
  .authority-detail>summary{padding:9px 11px;cursor:pointer;font:600 var(--text-xs) var(--font-heading)}
  .authority-detail>div{display:grid;gap:7px;padding:0 8px 8px}
  .authority-detail p{margin:5px 0 0;overflow-wrap:anywhere}
  .address-samples{display:grid;gap:3px;list-style:none;padding:0;margin:5px 0;font-size:var(--text-2xs);overflow-wrap:anywhere}
  .address-samples span{font-family:var(--mono)}
  .record-matrix ul{display:grid;gap:5px;margin:8px 0 0;padding:0;list-style:none}
  .record-matrix li{display:grid;grid-template-columns:minmax(100px,.7fr) minmax(0,1.3fr);gap:8px;font-size:var(--text-2xs);line-height:1.5}
  .record-matrix li b{font-family:var(--mono);overflow-wrap:anywhere}
  .record-matrix li span{color:var(--muted);overflow-wrap:anywhere}
  .record-matrix li small{grid-column:2;color:var(--amber);overflow-wrap:anywhere}
  .matrix-aligned{color:var(--success)}
  .matrix-different{color:var(--amber)}
  .matrix-partial,.matrix-insufficient{color:var(--muted)}
  .soa-detail{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;margin:8px 0 0}
  .soa-detail div{min-width:0;padding:6px;border:1px solid var(--border);border-radius:var(--radius-sm)}
  .soa-detail dt{color:var(--muted);font:var(--text-2xs) var(--mono)}
  .soa-detail dd{margin:3px 0 0;overflow-wrap:anywhere;font:600 var(--text-2xs) var(--mono)}
  .nameserver-rows{display:grid;gap:6px;margin:0;padding:0;list-style:none}
  .nameserver-rows li{min-width:0;padding:9px 11px;border:1px solid var(--border);border-left:3px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .nameserver-rows li>div{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
  .nameserver-rows strong{font:600 var(--text-xs) var(--mono);overflow-wrap:anywhere;min-width:0}
  .nameserver-rows small{display:block;margin-top:3px}
  .nameserver-rows li.condition-lame{border-left-color:var(--danger)}
  .nameserver-rows li.condition-disagrees,.nameserver-rows li.condition-unreachable{border-left-color:var(--amber)}
  .nameserver-rows li.condition-answered{border-left-color:var(--success)}
  .nameserver-review .owner-heading{margin:4px 0 0;color:var(--text);font:600 var(--text-2xs) var(--font-heading)}
  .nameserver-review ol{margin:5px 0 0;padding-left:20px;color:var(--muted);font-size:var(--text-2xs);line-height:1.55}
  .authority-detail>summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  @media(max-width:600px){.nameserver-rows li>div{flex-wrap:wrap}.nameserver-rows .authority-state{white-space:normal}}
  .authority-state.state-success{color:var(--success)}
  .authority-state.state-partial{color:var(--amber)}
  .authority-state.state-lame{color:var(--danger)}
  .authority-state.state-unreachable{color:var(--muted)}
  @media(max-width:640px){.delegation-sources{grid-template-columns:1fr}.soa-detail{grid-template-columns:repeat(2,minmax(0,1fr))}.record-matrix li{grid-template-columns:1fr;gap:2px}.record-matrix li small{grid-column:1}}
</style>
