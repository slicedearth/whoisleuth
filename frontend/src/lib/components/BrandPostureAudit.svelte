<script lang="ts">
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import type { DomainPostureHttpResponse } from '#lib/analysis/client-response-contracts.ts';
  import { buildOwnedDomainPostureReview, filterPostureComparisons, POSTURE_COMPARISON_FILTERS, OFFICIAL_DOMAIN_REVIEW_BATCH_SIZE, type PostureComparisonFilter, type DomainPostureAuditResult } from '#lib/analysis/owned-domain-posture-review.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { desiredPostureObservations } from '#lib/analysis/brand-profile-model.ts';
  import { POSTURE_SOURCE_LABELS } from '../../../../packages/evidence/domain-posture-context.mts';
  import PostureObservationHistory from './PostureObservationHistory.svelte';
  import BimiCertificateReview from './BimiCertificateReview.svelte';
  let { active, disabledReason, auditing, results, audit, retainObservation }: {
    active: BrandProfile;
    disabledReason: string;
    auditing: boolean;
    results: DomainPostureAuditResult[];
    audit: (includeInheritedDns?: boolean, batchIndex?: number) => void | Promise<void>;
    retainObservation: (report: DomainPostureHttpResponse) => void | Promise<void>;
  } = $props();
  let comparisonFilter = $state<PostureComparisonFilter>('all');
  let includeInheritedDns = $state(false);
  let batchIndex = $state(0);
  const batchCount = $derived(Math.ceil(active.officialDomains.length / OFFICIAL_DOMAIN_REVIEW_BATCH_SIZE));
  const selectedBatch = $derived(Math.min(batchIndex, Math.max(0, batchCount - 1)));
</script>

<section class="audit card">
  <header class="section-head">
    <div>
      <p class="eyebrow">Current settings</p>
      <h2>Official-domain settings review</h2>
      <p>Review registration controls, delegation, SPF, DMARC, MTA-STS, TLS-RPT, BIMI, CAA, DNSSEC and supplied DKIM selectors.</p>
    </div>
    <button class="primary" onclick={() => audit(includeInheritedDns, selectedBatch)} disabled={auditing || !active.officialDomains.length || Boolean(disabledReason)}>
      {auditing ? 'Reviewing…' : 'Review official domains'}
    </button>
  </header>
  {#if batchCount > 1}
    <label>Official-domain batch
      <select value={selectedBatch} onchange={event => { batchIndex = Number(event.currentTarget.value); }} disabled={auditing}>
        {#each Array.from({ length: batchCount }, (_, index) => index) as index}
          <option value={index}>Domains {index * OFFICIAL_DOMAIN_REVIEW_BATCH_SIZE + 1}–{Math.min((index + 1) * OFFICIAL_DOMAIN_REVIEW_BATCH_SIZE, active.officialDomains.length)} of {active.officialDomains.length}</option>
        {/each}
      </select>
    </label>
    <p>Each review requests only the selected batch. Choose another batch to review the remaining domains.</p>
  {/if}
  <label class="inheritance-option"><input type="checkbox" bind:checked={includeInheritedDns} disabled={auditing} /> Include inherited DMARC and direct parent delegation</label>
  <p class="inheritance-detail">Also checks DMARC reporting destinations. Uses up to 32 additional TXT queries within ten seconds and a direct sample of two parent DNS servers per domain.</p>
  {#if disabledReason}<p class="feature-disabled" role="note">{disabledReason}</p>{/if}
  {#if results.length}
    <div class="audit-results">
      {#each results as item}
        <article>
          <h3>{item.domain}</h3>
          {#if item.error}
            <p class="error">{item.error}</p>
          {:else if item.report}
            {const review = $derived(buildOwnedDomainPostureReview(active, item.report, new Date($reviewClock).toISOString(), item.context))}
            <p class="counts">{item.report.summary.danger || 0} action · {item.report.summary.warning || 0} review · {item.report.summary.pass || 0} pass</p>
            <ul class="limitation" aria-label={`Evidence limits for ${item.domain}`}>
              {#each review.limitations as limitation (limitation.id)}<li>{limitation.text}</li>{/each}
            </ul>
            <section class="desired-state" aria-label={`Expected settings for ${item.domain}`}>
              <header>
                <div><strong>{review.profileLabel}</strong><span>Expected settings</span></div>
                <small>{review.attestationCounts.current} current reviewed account control{review.attestationCounts.current === 1 ? '' : 's'} · {review.attestationCounts.expired} expired</small>
              </header>
              <div class="desired-groups">
                {#each review.desiredGroups as group}
                  <article class={`state-${group.state}`}>
                    <div><strong>{group.label}</strong><span>{group.state}</span></div>
                    <p>{group.purpose}</p>
                    <small>{group.checks.length ? group.checks.map((check) => `${check.label}: ${check.status}`).join(' · ') : 'No compatible check was returned.'}</small>
                    {#if group.limited}<small>Missing or incomplete evidence prevents alignment.</small>{/if}
                  </article>
                {/each}
              </div>
            </section>
            <section class="baseline-review" aria-label={`Expected and observed settings for ${item.domain}`}>
              <header>
                <div>
                  <strong>Expected and observed settings</strong>
                  <span>{review.baseline ? `${review.baselineComparisons.filter((entry) => entry.state === 'drift').length} drift · ${review.baselineComparisons.filter((entry) => entry.state === 'unknown' || entry.state === 'unsupported').length} incomplete` : 'Not configured'}</span>
                </div>
                {#if review.baseline}<button class="btn compact" onclick={() => retainObservation(item.report!)}>Retain this observation</button>{/if}
              </header>
              {#if review.baseline}
                {const visibleComparisons = $derived(filterPostureComparisons(review.baselineComparisons, comparisonFilter, review.baseline))}
                <label class="comparison-filter">Show fields for {item.domain}
                  <select bind:value={comparisonFilter}>{#each Object.entries(POSTURE_COMPARISON_FILTERS) as [value, label]}<option {value}>{label}</option>{/each}</select>
                </label>
                <p class="limitation" role="status">Showing {visibleComparisons.length} of {review.baselineComparisons.length} comparison fields.</p>
                <div class="comparison-grid">
                  {#each visibleComparisons as comparison}
                    <article class={`comparison-${comparison.state}`}>
                      <div><strong>{comparison.label}</strong><span>{comparison.state.replaceAll('_', ' ')}</span></div>
                      <p>{comparison.explanation}</p>
                      {#if comparison.desired.length}<small><b>Desired:</b> {comparison.desired.join(' · ')}</small>{/if}
                      {#if comparison.observed.length}<small><b>Observed:</b> {comparison.observed.join(' · ')}</small>{/if}
                      {#if comparison.suppressionReason}<small><b>Suppression:</b> {comparison.suppressionReason}</small>{/if}
                    </article>
                  {/each}
                </div>
                {#if review.previousChanges.length}
                  <details>
                    <summary>Changes since retained observation <strong>{review.previousChanges.filter((entry) => entry.state === 'changed').length}</strong></summary>
                    <ul>
                      {#each review.previousChanges as change}
                        <li><code>{change.checkId}</code> · {change.state}{#if change.limitation} — {change.limitation}{/if}</li>
                      {/each}
                    </ul>
                  </details>
                {/if}
                {#if desiredPostureObservations(review.baseline).length}
                  <details>
                    <summary>Domain control history <strong>{desiredPostureObservations(review.baseline).length} retained</strong></summary>
                    <PostureObservationHistory baseline={review.baseline} />
                  </details>
                {/if}
                <p class="limitation">Observations are saved only when you choose, and stay in this browser.</p>
              {:else}
                <p>No expected settings are configured for this domain. Use the editor below to record reviewed expectations.</p>
              {/if}
            </section>
            <div class="checks independent-grid">
              {#each item.report.checks as check}
                <details class={check.status}>
                  <summary><span>{check.label}</span><strong>{check.status}</strong></summary>
                  <p>{check.summary}</p>
                  {#if check.detail}<p>{check.detail}</p>{/if}
                  {#if check.id === 'dmarc_inheritance'}
                    {#if check.dmarcPolicyContext}
                      {const policy = $derived(check.dmarcPolicyContext)}
                      <section class="policy-scope" aria-label="DMARC policy scope"><dl>
                        <div><dt>Discovery</dt><dd>{policy.complete ? 'Complete bounded walk' : 'Incomplete; policy undetermined'}</dd></div>
                        <div><dt>Policy relation</dt><dd>{policy.relation === 'undetermined' ? 'Not determined' : policy.relation === 'exact' ? 'Exact queried name' : 'Inherited from an ancestor'}</dd></div>
                        <div><dt>Selected owner</dt><dd>{#if policy.owner}<code>_dmarc.{policy.owner}</code>{:else}No selected policy{/if}</dd></div>
                        <div><dt>Owner observation time</dt><dd>{#if policy.observedAt}<time datetime={policy.observedAt}>{policy.observedAt}</time>{:else}Time unavailable{/if}</dd></div>
                        {#if policy.policy}
                          <div><dt>Published owner policy</dt><dd>{policy.policy}</dd></div>
                          <div><dt>Existing subdomain policy</dt><dd>{policy.subdomainPolicy}</dd></div>
                          <div><dt>Nonexistent subdomain policy</dt><dd>{policy.nonexistentPolicy}</dd></div>
                          <div><dt>Declared boundary</dt><dd>{policy.psd === 'y' ? 'Public-suffix policy' : policy.psd === 'n' ? 'Organisational boundary' : 'Not explicitly declared'}</dd></div>
                          <div><dt>Test mode</dt><dd>{policy.testMode ? 'Yes' : 'No'}</dd></div>
                        {/if}
                      </dl></section>
                      <p>Subdomain values include DMARC defaults where tags were omitted. This is recursive DNS publication, not message authentication. Structured scope is available only in this review; saved observations and portable output keep their existing fields.</p>
                    {:else}<p>Structured policy-owner scope was not retained for this observation.</p>{/if}
                  {/if}
                  {#if check.sourceContext}<p>{POSTURE_SOURCE_LABELS[check.sourceContext.source]} · observed {check.sourceContext.observedAt || 'at an unknown time'} · {check.sourceContext.state}{#if check.sourceContext.omittedRecords !== 0} · {check.sourceContext.omittedRecords === null ? 'omissions unknown' : `${check.sourceContext.omittedRecords} records omitted`}{/if}</p>{/if}
                  {#if check.remediation}<p><b>Next:</b> {check.remediation}</p>{/if}
                  {#if check.records.length}<pre>{check.records.join('\n')}</pre>{/if}
                </details>
              {/each}
            </div>
            <details class="analysis">
              <summary>
                <span>SPF expansion</span>
                <strong>{item.report.spfExpansion.state}</strong>
              </summary>
              <p>
                {item.report.spfExpansion.lookupsUsed}/{item.report.spfExpansion.lookupLimit} bounded policy queries ·
                {item.report.spfExpansion.dnsLookupTerms} DNS-querying terms ·
                {item.report.spfExpansion.voidLookups}/{item.report.spfExpansion.voidLookupLimit} void answers
              </p>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Branch</th><th>Relation</th><th>State</th><th>Terms</th></tr></thead>
                  <tbody>
                    {#each item.report.spfExpansion.branches as branch}
                      <tr>
                        <td class="wrap">{branch.domain}</td>
                        <td>{branch.relation}</td>
                        <td>{branch.state}</td>
                        <td>{branch.dnsLookupTerms}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              <p class="limitation">Only literal include and redirect targets are expanded. Resolver errors, cycles, macros, and exhausted bounds remain incomplete.</p>
            </details>
            {#if item.report.dmarcAuthorizations.length}
              <details class="analysis">
                <summary><span>DMARC reporting authorisation</span><strong>{item.report.dmarcAuthorizations.length}</strong></summary>
                <ul>
                  {#each item.report.dmarcAuthorizations as authorization}
                    <li><span class="wrap">{authorization.destination}</span> · {authorization.reportType} · {authorization.state === 'self' ? 'same organisational scope' : authorization.state.replaceAll('_', ' ')}
                      {#if authorization.error}<p class="limitation">{authorization.error}</p>{/if}
                    </li>
                  {/each}
                </ul>
              </details>
            {/if}
            {#if review.dependencies.length}
              <details class="analysis">
                <summary><span>External dependency review</span><strong>{review.dependencyCounts.unavailable} need evidence</strong></summary>
                <div class="dependency-grid">
                  {#each review.dependencies as dependency}
                    <article>
                      <strong class="wrap">{dependency.target}</strong>
                      <span>{dependency.kind.replaceAll('_', ' ')} · {dependency.scope.replaceAll('_', ' ')}</span>
                      <p>{dependency.source}</p>
                      <small class={{ 'needs-evidence': dependency.review === 'needs_evidence' }}>{dependency.review.replaceAll('_', ' ')}</small>
                    </article>
                  {/each}
                </div>
              </details>
            {/if}
          {:else}
            <p class="error">Official-domain review returned an invalid response.</p>
          {/if}
        </article>
      {/each}
    </div>
  {/if}
  <BimiCertificateReview contextId={active.id} />
</section>

<style>
  .audit{margin-top:16px;padding:var(--card-pad)}
  .audit h2{margin:0}
  .inheritance-option{display:flex;align-items:start;gap:8px;min-height:32px;margin-top:12px;font-size:var(--text-sm);line-height:1.5}.inheritance-option input{flex:none;margin-top:5px}.inheritance-detail{color:var(--muted);font-size:var(--text-xs);line-height:1.5;max-width:75ch}
  .audit .section-head p:not(.eyebrow),.counts{color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .audit .section-head>button{align-self:start}
  .audit-results{display:grid;gap:12px;margin-top:18px}
  .audit-results>article{padding:16px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--panel)}
  .audit-results h3{margin:0 0 4px;font:700 var(--text-md) var(--font-heading);overflow-wrap:anywhere}
  .checks{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:10px}
  .checks details{min-width:0;padding:10px 12px;border:1px solid var(--border);border-left:3px solid var(--border);border-radius:var(--radius-sm)}
  .checks details.danger{border-left-color:var(--danger)}.checks details.warning{border-left-color:var(--amber)}.checks details.pass{border-left-color:var(--accent2)}
  .checks summary{display:list-item;cursor:pointer;font-size:var(--text-xs);overflow-wrap:anywhere}
  .checks summary strong{float:inline-end;margin-inline-start:10px;white-space:nowrap;text-transform:capitalize}.checks details.danger summary strong{color:var(--danger)}.checks details.warning summary strong{color:var(--amber)}.checks details.pass summary strong{color:var(--accent2)}
  .checks p{color:var(--muted);font-size:var(--text-xs);line-height:1.5}.checks pre{overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:var(--text-2xs)}
  .policy-scope{min-width:0;font-size:var(--text-xs)}.policy-scope dl{display:grid;gap:10px}.policy-scope dl>div{min-width:0}.policy-scope dt{color:var(--muted)}.policy-scope dd{margin:4px 0 0;overflow-wrap:anywhere;line-height:1.5}.policy-scope code{white-space:normal;overflow-wrap:anywhere}
  .analysis{margin-top:10px;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .analysis>summary{display:list-item;cursor:pointer;font-size:var(--text-xs);font-weight:700;overflow-wrap:anywhere}
  .analysis>summary strong{float:inline-end;margin-inline-start:12px;color:var(--accent2);text-transform:capitalize}
  .analysis p,.analysis li,.analysis table{font-size:var(--text-xs);line-height:1.5}
  .analysis p,.analysis li{color:var(--muted)}
  .analysis ul{padding-left:20px}
  .table-wrap{max-width:100%;overflow:auto;margin-top:10px}
  .analysis table{width:100%;border-collapse:collapse}
  .analysis th,.analysis td{padding:7px 8px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
  .analysis th{color:var(--muted);font-size:var(--text-2xs);text-transform:uppercase;letter-spacing:.08em}
  .limitation{margin-bottom:0}
  .wrap{overflow-wrap:anywhere}
  .desired-state{display:grid;gap:10px;margin-top:12px;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .desired-state>header{display:flex;flex-wrap:wrap;align-items:start;justify-content:space-between;gap:8px}
  .desired-state>header div{display:grid;gap:2px}.desired-state>header span,.desired-state>header small{color:var(--muted);font-size:var(--text-2xs)}
  .desired-groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .desired-groups article{min-width:0;padding:9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .desired-groups article>div{display:flex;justify-content:space-between;gap:8px}.desired-groups article>div span{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}
  .desired-groups article.state-action>div span{color:var(--danger)}.desired-groups article.state-review>div span{color:var(--amber)}.desired-groups article.state-aligned>div span{color:var(--accent2)}
  .desired-groups p,.desired-groups small{color:var(--muted);font-size:var(--text-2xs);line-height:1.45}.desired-groups p{margin:5px 0}.desired-groups small{overflow-wrap:anywhere}
  .baseline-review{display:grid;gap:10px;margin-top:12px;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}
  .baseline-review>header{display:flex;align-items:start;justify-content:space-between;gap:10px}
  .baseline-review>header>div{display:grid;gap:2px}.baseline-review>header span{color:var(--muted);font-size:var(--text-2xs)}
  .baseline-review>p,.baseline-review li{color:var(--muted);font-size:var(--text-xs);line-height:1.5}
  .baseline-review details{font-size:var(--text-xs)}.baseline-review ul{margin-bottom:0;padding-left:20px}
  .comparison-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .comparison-filter{display:grid;gap:6px;font-size:var(--text-xs);margin-block:10px}.comparison-filter select{width:100%;min-width:0;max-width:420px}
  .comparison-grid article{min-width:0;padding:9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .comparison-grid article>div{display:flex;justify-content:space-between;gap:8px}.comparison-grid article>div span{color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}
  .comparison-grid article.comparison-drift>div span{color:var(--danger)}.comparison-grid article.comparison-suppressed>div span{color:var(--amber)}.comparison-grid article.comparison-aligned>div span{color:var(--accent2)}
  .comparison-grid p,.comparison-grid small{display:block;color:var(--muted);font-size:var(--text-2xs);line-height:1.45;overflow-wrap:anywhere}.comparison-grid p{margin:5px 0}
  .dependency-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:10px}
  .dependency-grid article{min-width:0;padding:9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .dependency-grid article>span,.dependency-grid article>small{display:block;margin-top:3px;color:var(--muted);font:var(--text-2xs) var(--mono);overflow-wrap:anywhere}
  .dependency-grid article>p{margin:5px 0;color:var(--muted);font-size:var(--text-2xs);overflow-wrap:anywhere}
  .dependency-grid article>small.needs-evidence{color:var(--amber)}
  @media(max-width:750px){.checks{grid-template-columns:1fr}.audit .section-head{display:block}.audit .section-head button{margin-top:12px}}
  @media(max-width:620px){.desired-groups,.dependency-grid,.comparison-grid{grid-template-columns:1fr}.baseline-review>header{display:grid}}
</style>
