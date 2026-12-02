<script lang="ts">
  import { reviewReportedDomain, type CampaignCohortReview } from '#lib/analysis/campaign-cohort-review.ts';
  import type { CaseRecord } from '#lib/cases.ts';

  let { review, records, onselect }: {
    review: CampaignCohortReview;
    records: ReadonlyMap<string, CaseRecord>;
    onselect: (id: string) => void;
  } = $props();
  let anchor = $state('');
  let setAsideCommon = $state(false);
  let page = $state(0);
  const pageSize = 12;
  const result = $derived(anchor ? reviewReportedDomain(review, anchor) : null);
  const visible = $derived(result?.candidates.filter(item => !setAsideCommon || !item.onlyCommonInfrastructure) ?? []);
  const onlyCommon = $derived(result?.candidates.filter(item => item.onlyCommonInfrastructure) ?? []);
  const pageNumber = $derived(Math.min(page, Math.max(0, Math.ceil(visible.length / pageSize) - 1)));
  const caseLabels = $derived.by(() => {
    const totals = new Map<string, number>();
    const ordinals = new Map<string, number>();
    for (const member of review.scopedMembers) totals.set(member.domain, (totals.get(member.domain) ?? 0) + 1);
    return new Map(review.scopedMembers.map(member => {
      const title = records.get(member.caseId)?.title;
      const total = totals.get(member.domain) ?? 1;
      const ordinal = (ordinals.get(member.domain) ?? 0) + 1;
      ordinals.set(member.domain, ordinal);
      return [member.caseId, `${member.domain}${title && title !== member.domain ? ` · ${title}` : ''}${total > 1 ? ` · Case ${ordinal} of ${total}` : ''}`];
    }));
  });
</script>

<section aria-label="Reported domain check">
  <p>Choose one reported domain's Case. This checks direct shared values in the selected Brand scope, not links through another Case, similar favicons or registrar timing groups.</p>
  <label class="anchor">Reported domain Case
    <select bind:value={anchor} onchange={() => { page = 0; }}>
      <option value="">Choose a retained Case</option>
      {#each review.scopedMembers as member (member.caseId)}
        <option value={member.caseId}>{caseLabels.get(member.caseId)}</option>
      {/each}
    </select>
  </label>
  {#if result}
    <label class="check"><input type="checkbox" bind:checked={setAsideCommon} onchange={() => { page = 0; }} /> Set aside common infrastructure</label>
    <p role="status">{visible.length} candidate Cases in this retained view{setAsideCommon ? ` · ${onlyCommon.length} set aside` : ''}.</p>
    {#if result.incomplete}<p>Some relationship evidence is incomplete or omitted. The count covers visible candidates only.</p>{/if}
    {#if setAsideCommon && onlyCommon.length}
      <details class="disclosure"><summary>Cases set aside ({onlyCommon.length})</summary>
        <ul>{#each onlyCommon as candidate (candidate.member.caseId)}<li>{caseLabels.get(candidate.member.caseId)}</li>{/each}</ul>
      </details>
    {/if}
    {#if visible.length}
      <ul class="candidates" aria-label="Direct retained leads">
        {#each visible.slice(pageNumber * pageSize, (pageNumber + 1) * pageSize) as candidate (candidate.member.caseId)}
          <li>
            <div class="candidate-title">
              <strong>{caseLabels.get(candidate.member.caseId)}</strong>
              <button type="button" class="btn small" aria-label={`Open Case · ${caseLabels.get(candidate.member.caseId)}`} onclick={() => onselect(candidate.member.caseId)}>Open Case</button>
            </div>
            <details class="disclosure">
              <summary>{candidate.evidence.length} direct retained {candidate.evidence.length === 1 ? 'value' : 'values'}{candidate.onlyCommonInfrastructure ? ' · common infrastructure only' : ''}</summary>
              <dl>
                {#each candidate.evidence as evidence (evidence.id)}
                  <div>
                    <dt>{evidence.label}{evidence.kind === 'common_infrastructure' ? ' · common infrastructure' : ''}</dt>
                    <dd>{evidence.value}</dd>
                    <dd>{evidence.sources.join(' · ') || 'Source detail not retained'} · {evidence.completeness}</dd>
                    {#if evidence.limitations.length}
                      <dd><ul class="qualifications" aria-label="Retained qualifications">
                        {#each evidence.limitations as limitation}<li>{limitation}</li>{/each}
                      </ul></dd>
                    {/if}
                  </div>
                {/each}
              </dl>
            </details>
          </li>
        {/each}
      </ul>
      {#if visible.length > pageSize}
        <div class="paging">
          <button type="button" class="btn" disabled={pageNumber === 0} onclick={() => { page = pageNumber - 1; }}>Previous candidates</button>
          <button type="button" class="btn" disabled={(pageNumber + 1) * pageSize >= visible.length} onclick={() => { page = pageNumber + 1; }}>Next candidates</button>
        </div>
      {/if}
    {:else}<p>No direct shared value is visible with these choices. That does not establish that the domains are unrelated.</p>{/if}
    <p>Common infrastructure is only what the retained evidence marks as common. A shared value is a review lead, not proof of common control or grounds to expand a report.</p>
  {/if}
</section>

<style>
  section,.candidates{display:grid;gap:8px;min-width:0;overflow-wrap:anywhere}
  p{margin:0;color:var(--muted)}
  label.anchor{display:grid;gap:4px;width:min(100%,36rem)}select{min-width:0;max-width:100%;min-height:44px}
  label.check{display:flex;gap:8px;align-items:center;min-height:44px}
  .candidates{list-style:none;margin:0;padding:0}.candidates>li{border:1px solid var(--border);border-radius:var(--radius-sm);padding:8px;min-width:0}
  .candidate-title,.paging{display:flex;align-items:center;gap:8px;justify-content:space-between;flex-wrap:wrap}
  dl{display:grid;gap:8px;margin:0 0 8px 12px}dd{margin:0;color:var(--muted)}
  .qualifications{margin:4px 0 0;padding-inline-start:18px;line-height:1.45}
</style>
