<script lang="ts">
  import ReadingChoice from './ReadingChoice.svelte';
  import LookupEvidenceSection from './LookupEvidenceSection.svelte';
  import LookupFamilySummary from './LookupFamilySummary.svelte';
  import IdnIdentityCard from './IdnIdentityCard.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import RegistryAuthorityEditionReview from './RegistryAuthorityEditionReview.svelte';
  import type { LookupSectionControls } from '#lib/controllers/lookup-section-navigation.ts';
  import type { buildLookupRouteAnalysis } from '#lib/analysis/lookup-route-analysis.ts';
  import { registrationDisclosureEvidence } from '#lib/analysis/lookup-route-projections.ts';
  import type { Snippet } from 'svelte';
  import type { LookupViewModel } from '#lib/analysis/lookup-response.ts';
  import type { CheckpointFact } from '#lib/analysis/case-evidence-checkpoint.ts';
  import type { lookupSectionSurfaces } from './lookup-section-surfaces.ts';
  import { boundedTechnologyText, rec, stringList } from '#lib/analysis/lookup-display-model.ts';
  import { registrationObjectScope, observedDestinationHostname } from '../../../../packages/evidence/registration-object-scope.mts';
  import { lookupObservationHostname, parseCredentialFreeHttpUrl } from '../../../../packages/evidence/lookup-target.mts';
  import { registryAuthorityRegistrarId } from '../../../../packages/investigation/registry-authority-edition.mts';
  import { hostedTenantScope } from '../../../../packages/investigation/hosted-tenant-scope.mts';
  import { lookupKeyFactProvenance, type LookupKeyFact } from '../../../../lib/lookup-key-facts.mts';

  type Analysis = ReturnType<typeof buildLookupRouteAnalysis>;
  let {
    readingTopic=$bindable(''), full=false,
    view,
    analysis,
    getExportTime,
    surfaces,
    controls,
    target,
    resultType,
    caseId,
    registrarFact,
    sourceCheckpoint,
  }: {
    readingTopic?:string; full?:boolean;
    view: LookupViewModel;
    analysis: Analysis;
    getExportTime: () => string;
    surfaces: ReturnType<typeof lookupSectionSurfaces>['registry'];
    controls: LookupSectionControls;
    target: string;
    resultType: string;
    caseId: string;
    registrarFact: LookupKeyFact | undefined;
    sourceCheckpoint: Snippet<[CheckpointFact['category'], string]>;
  } = $props();
  const {
    rdap,
    whois,
    rdapParsed,
    whoisParsed,
    registryAccess,
    registryInsights,
    registrarStanding,
    availability,
    httpEvidence,
    diagnostics,
    dnsRecords,
  } = $derived(view);
  const {
    comparison,
    registryDisplay,
    idnAnalysis,
    sourceOnlyCount,
    redactedComparisonCount,
    limitedComparisonCount,
    caseDomain,
    lookupObservedAt,
  } = $derived(analysis);
  const scope = $derived(resultType === 'domain' ? registrationObjectScope(caseDomain, lookupObservationHostname(availability)) : null);
  const registryOrigin = $derived((parseCredentialFreeHttpUrl(rdap.endpoint, 2_048)
    ?? parseCredentialFreeHttpUrl(rec(diagnostics.rdap).endpoint, 2_048))?.origin);
  const destination = $derived(observedDestinationHostname(httpEvidence.finalUrl));
  // Alias targets are read only from DNS evidence collected for the observed hostname itself.
  const tenant = $derived(scope?.observedHostname ? hostedTenantScope({
    registrableDomain: scope.registrableDomain, observedHostname: scope.observedHostname,
    aliasTargets: availability.observationHostname === scope.observedHostname ? stringList(rec(dnsRecords).cname, 16, 253) : [],
  }) : null);
  const TENANT_SOURCE = { public_suffix_private_section: 'Public Suffix List private section', reviewed_platform_route: 'reviewed platform reporting routes', observed_alias_target: 'observed DNS alias' } as const;
  const registrarId = $derived(registryAuthorityRegistrarId(rdapParsed.registrarIanaId) ?? '');
  let authorityOpen = $state(false);

  const choices = $derived([
    ...(registryDisplay.comparisonRows.length?[{key:'compare',label:'Compare values'}]:[]),
    ...(registryDisplay.comparisonRows.length || registryDisplay.registrarRdap.comparisonRows?.length?[{key:'chart',label:'Agreement chart'}]:[]),
    {key:'published',label:'Published records'},
    ...(resultType==='domain'?[{key:'authority',label:'Authority'},{key:'lifecycle',label:'Dates and status'}]:[]),
    ...(surfaces.disclosure.visible?[{key:'disclosure',label:'Disclosure request'}]:[]),
  ]);
  const topic=$derived(full?'all':choices.find(v=>v.key===readingTopic)?.key??choices[0]!.key);
  const sources = $derived({
    topic,
    comparisonSummary: `RDAP / WHOIS comparison · ${comparison.counts.conflict} ${comparison.counts.conflict === 1 ? 'conflict' : 'conflicts'} · ${sourceOnlyCount} source-only · ${redactedComparisonCount} redacted · ${limitedComparisonCount} not comparable · ${comparison.counts.equivalent} equivalent`,
    comparisonRows: registryDisplay.comparisonRows,
    comparisonHasConflicts: comparison.counts.conflict > 0,
    rdapError: boundedTechnologyText(rdap.error, 240),
    rdapDetail: boundedTechnologyText(rdap.detail, 300),
    resultType,
    rdapParsed,
    rdapPartialDetail: registryDisplay.rdapPartialDetail,
    rdapRows: registryDisplay.rdapRows,
    whoisError: boundedTechnologyText(whois.error, 240),
    whoisDetail: boundedTechnologyText(whois.detail, 300),
    whoisParsed,
    whoisRows: registryDisplay.whoisRows,
    whoisContactRoles: registryDisplay.whoisContactRoles,
    whoisTruncatedFields: stringList(whoisParsed.fieldsTruncated, 64, 80),
    registrationTrace: registryDisplay.registrationTrace,
    insights: registryInsights,
    standing: registrarStanding,
    registrar: registryDisplay.registrarRdap,
  });
</script>

<LookupEvidenceSection id="registry" title="Registration" family="registry">
  <LookupFamilySummary
    label="All registration source pairs"
    description="Compare authoritative registry evidence with separately attributed registrar RDAP and WHOIS publications."
    metrics={[
      `All source pairs · ${registryDisplay.comparisonMetrics.equivalent} equivalent`,
      `${registryDisplay.comparisonMetrics.conflict} ${registryDisplay.comparisonMetrics.conflict === 1 ? 'conflict' : 'conflicts'}`,
      `${registryDisplay.comparisonMetrics.limitedOrSourceOnly} not comparable or source-only`,
    ]}
    expanded={controls.expanded}
    onpreload={controls.onpreload}
    onshow={controls.onshow}
    onhide={controls.onhide}
  />
  {#if controls.expanded}
    {#if !full}<ReadingChoice options={choices} active={topic} title="Registration topics" choose={value=>{readingTopic=value;if(value==='authority')authorityOpen=true}}/>{/if}
    <div hidden={!full && topic!=='authority'}>
    {#if scope}
      <details class="authority" bind:open={authorityOpen}>
        <summary>Registration authority and observed object</summary>
        <dl>
          <div><dt>Registrable domain scope</dt><dd>{scope.registrableDomain}</dd></div>
          <div><dt>Lookup observation hostname</dt><dd>{scope.observedHostname ?? 'Not recorded'}</dd></div>
          {#if destination && destination !== scope.observedHostname}<div><dt>Observed final web hostname</dt><dd>{destination}</dd></div>{/if}
          {#if registryOrigin}<div><dt>Registry RDAP service in this result</dt><dd>{registryOrigin}</dd></div>{/if}
          {#if registrarFact?.value}<div><dt>Reported registrar</dt><dd>{registrarFact.value} <small>· {lookupKeyFactProvenance(registrarFact)}</small></dd></div>{/if}
          {#if registrarId}<div><dt>Sponsoring registrar ID reported by registry RDAP</dt><dd>{registrarId}</dd></div>{/if}
          {#if tenant}<div><dt>Platform or tenant hint</dt><dd>{#if tenant.state === 'tenant_namespace'}Tenant namespace {tenant.tenantNamespace} on the shared suffix {tenant.platformSuffix}{:else if tenant.state === 'platform_suffix'}The shared platform suffix {tenant.platformSuffix} itself, not a tenant{:else if tenant.state === 'custom_domain_indirect'}Indirect only · the host aliases {tenant.aliasTarget}, under the shared suffix {tenant.platformSuffix}{:else if tenant.state === 'indirect_conflicting'}Indirect clues disagree · aliases point under {tenant.aliasSuffixes.join(', ')}, so no single platform is indicated{:else}No shared-suffix or alias clue; tenancy is unknown{/if}{#if tenant.reportingPlatform}{' · '}{tenant.reportingPlatform} has reviewed reporting routes in a Case response{/if}{#if tenant.sources.length}{' '}<small>· {tenant.sources.map(source => TENANT_SOURCE[source]).join(', ')}</small>{/if}</dd></div>{/if}
        </dl>
        {#if tenant && tenant.state !== 'unknown'}<p>A platform or tenant hint is a clue for choosing where to report manually. It does not show who controls the page, which tenant this is or who should receive a report, and nothing is sent.</p>{/if}
        {#if scope.relation === 'child'}<p>Registration evidence concerns the parent. A page or tenant under its child hostname may have a separate content-reporting route.</p>{/if}
        <p>None of these roles establishes who controls the page. Review the exact object and recipient in the Case before sharing evidence.</p>
        <p><a href={`https://www.iana.org/domains/root/db/${encodeURIComponent(scope.tld)}.html`} target="_blank" rel="noopener noreferrer">Check the .{scope.tld} delegation (external)</a> · Shares the TLD only.</p>
        {#if authorityOpen}
          {#key `${scope.registrableDomain}:${scope.observedHostname}:${lookupObservedAt}:${registrarId}`}
            <RegistryAuthorityEditionReview tld={scope.tld} domain={scope.registrableDomain} {registrarId} />
          {/key}
        {/if}
      </details>
    {/if}
    {#if surfaces.access.visible}
      <DeferredSurface
        load={surfaces.access.load}
        loadingLabel="Loading registry-access context…"
        unavailableLabel="Registry-access context could not be loaded."
        props={{ access: registryAccess, lookupTarget: target }}
      />
    {/if}

    {#if idnAnalysis && (idnAnalysis.hasIdn || idnAnalysis.referenceMatches.length)}
      <IdnIdentityCard analysis={idnAnalysis} />
    {/if}

    </div>
    <div class="evidence-component" id="evidence-registry"
      ><DeferredSurface
        load={surfaces.sources.load}
        loadingLabel="Loading registration evidence…"
        unavailableLabel="Registration evidence could not be loaded."
        onready={controls.onready}
        props={sources}
      /></div
    >

    <div hidden={!full && topic!=='disclosure'}>
    {#if surfaces.disclosure.visible}
      <div class="evidence-component"
        ><DeferredSurface
          load={surfaces.disclosure.load}
          loadingLabel="Loading registration-disclosure planner…"
          unavailableLabel="The disclosure planner could not be loaded."
          props={{
            domain: caseDomain,
            getExportTime,
            caseReference: caseId,
            ...registrationDisclosureEvidence(view, analysis.evidenceObservedAtById),
          }}
        /></div
      >
    {/if}

    </div>
    {@render sourceCheckpoint('registration', 'Registration')}
  {/if}
</LookupEvidenceSection>
<style>
  .evidence-component[id] {
    position: relative;
    scroll-margin-top: var(--local-nav-anchor-offset, 88px);
  }
  .authority { margin-block: 12px; overflow-wrap: anywhere; }
  .authority summary { cursor: pointer; font-weight: 650; }
  .authority dl { display: grid; gap: 8px; margin-block: 12px; }
  .authority dd { margin: 0; }
  .authority dt, .authority p, .authority small { color: var(--muted); font-size: var(--text-xs); }
</style>
