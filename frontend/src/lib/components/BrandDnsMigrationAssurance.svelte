<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { BrandProfile } from '#lib/brand-profiles.ts';
  import type { BrandAssetRegisterProjection } from '#lib/analysis/brand-asset-register.ts';
  import { reviewClock } from '#lib/review-clock.ts';
  import { runLookupEvidenceReplayWorker } from '#lib/lookup-evidence-replay-worker.ts';
  import { migrationDesiredEvidence, migrationDomainChoices, migrationSubject } from '#lib/analysis/dns-migration-workbench.ts';
  import { MAX_DNS_CHANGE_PLAN_BYTES, DNS_CHANGE_ROW_LABELS, type DnsChangeObservation } from '../../../../packages/investigation/dns-change-verification.mts';
  import {
    MAX_MIGRATION_OBSERVATIONS_PER_SUBJECT,
    MAX_MIGRATION_SUBJECTS,
    MIGRATION_PREREQUISITES,
    assessDnsMigration,
    readDnsMigrationPlan,
    type DnsMigrationAssurance,
    type DnsMigrationPlan,
    type MigrationServiceObservation,
    type MigrationTlsObservation,
    type MigrationSubject,
  } from '../../../../packages/investigation/dns-migration-assurance.mts';
  import { normalizeDomain } from '../../../../packages/evidence/domain-name.mts';
  import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';

  let { active, register = null }: { active: BrandProfile; register?: BrandAssetRegisterProjection | null } = $props();
  const choices = $derived(migrationDomainChoices(active, register));
  let domains = $state<string[]>([]), services = $state<string[]>([]), serviceDraft = $state(''), serviceParent = $state('');
  let plans = $state.raw<Record<string, DnsMigrationPlan>>({}), planErrors = $state<Record<string, string>>({});
  let rollbackClaims = $state<Record<string, string>>({});
  let observations = $state.raw<(DnsChangeObservation & { sourceLabel: string })[]>([]);
  let serviceObservations = $state.raw<MigrationServiceObservation[]>([]);
  let tlsObservations = $state.raw<MigrationTlsObservation[]>([]);
  // The latest choice for each slot wins: a slower earlier read is discarded.
  let generation = 0;
  const planTokens = new Map<string, number>();
  const MAX_SELECTED_LOOKUPS = 24;
  let lookupSummary = $state(''), reading = $state(false), error = $state('');
  let result = $state.raw<DnsMigrationAssurance | null>(null), heading = $state<HTMLHeadingElement>(), owner = $state('');
  let pending: AbortController | null = null;
  onDestroy(() => pending?.abort());
  $effect(() => {
    if (owner !== active.id) {
      owner = active.id;
      generation++; planTokens.clear(); pending?.abort(); pending = null; reading = false;
      domains = []; services = []; plans = {}; planErrors = {}; rollbackClaims = {}; observations = []; serviceObservations = []; tlsObservations = []; result = null; error = ''; lookupSummary = '';
    }
  });
  const subjectCount = $derived(domains.length + services.length);
  function invalidate() { result = null; }
  function toggleDomain(domain: string, checked: boolean) {
    invalidate();
    domains = checked ? [...domains, domain] : domains.filter(value => value !== domain);
    if (!checked) services = services.filter(value => !value.endsWith(`.${domain}`));
  }
  function addService() {
    error = '';
    const hostname = normalizeDomain(serviceDraft);
    const parent = serviceParent || domains[0] || '';
    if (!hostname || !parent || !hostname.endsWith(`.${parent}`)) { error = 'Enter an exact service hostname under one selected domain.'; return; }
    if (services.includes(hostname)) { error = 'That service hostname is already selected.'; return; }
    invalidate();
    services = [...services, hostname];
    serviceDraft = '';
  }
  async function choosePlan(domain: string, file: File | undefined) {
    invalidate();
    const token = ++generation, profile = active.id;
    planTokens.set(domain, token);
    const without = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== domain));
    plans = without(plans); planErrors = without(planErrors);
    if (!file) return;
    let plan: DnsMigrationPlan | null = null, failure = '';
    try {
      if (!file.size || file.size > MAX_DNS_CHANGE_PLAN_BYTES) throw new RangeError('Choose a non-empty rehearsal export of up to 128 KiB.');
      plan = readDnsMigrationPlan(await file.text());
      if (plan.domain !== domain) throw new TypeError(`This rehearsal covers ${plan.domain}, not ${domain}.`);
    } catch (cause) { plan = null; failure = cause instanceof Error ? cause.message : 'The rehearsal could not be read.'; }
    // A newer choice for this slot, or another Brand, supersedes this read.
    if (planTokens.get(domain) !== token || active.id !== profile) return;
    invalidate();
    if (plan) plans = { ...plans, [domain]: plan };
    else planErrors = { ...planErrors, [domain]: failure };
  }
  async function chooseLookups(files: FileList | null) {
    invalidate();
    pending?.abort();
    const request = pending = new AbortController(), profile = active.id;
    reading = true; error = ''; lookupSummary = '';
    const nextObservations: typeof observations = [], nextServices: MigrationServiceObservation[] = [], nextTls: MigrationTlsObservation[] = [];
    const selected = [...(files ?? [])], omitted = Math.max(0, selected.length - MAX_SELECTED_LOOKUPS);
    let unreadable = 0, outside = 0;
    try {
      for (const [index, file] of selected.slice(0, MAX_SELECTED_LOOKUPS).entries()) {
        try {
          const read = await runLookupEvidenceReplayWorker({ kind: 'dns_change', file: file.slice(), includeMx: true, includeMigrationContext: true }, request.signal);
          const label = `Selected Lookup ${index + 1}`;
          if (read.observation && 'mx' in read.observation) nextObservations.push({ ...read.observation, sourceLabel: label });
          if (read.serviceAddresses && read.serviceAddresses.hostname !== read.observation?.domain)
            nextServices.push({ ...read.serviceAddresses, sourceLabel: label });
          if (read.tlsPublicKey) nextTls.push({ hostname: read.tlsPublicKey.hostname, observedAt: read.tlsPublicKey.observedAt, exportedAt: read.tlsPublicKey.exportedAt,
            spkiSha256: read.tlsPublicKey.spkiSha256, sourceLabel: label });
          if (!read.observation && !read.serviceAddresses && !read.tlsPublicKey) outside++;
        } catch { if (pending === request) unreadable++; }
      }
      if (pending !== request || active.id !== profile) return;
      invalidate();
      observations = nextObservations; serviceObservations = nextServices; tlsObservations = nextTls;
      lookupSummary = `${nextObservations.length} domain, ${nextServices.length} service-hostname and ${nextTls.length} TLS observations read${unreadable ? ` · ${unreadable} unreadable` : ''}${outside ? ` · ${outside} without a usable projection` : ''}${omitted ? ` · ${omitted} beyond the ${MAX_SELECTED_LOOKUPS}-file limit not read` : ''}. File contents were not retained.`;
    } finally { if (pending === request) { pending = null; reading = false; } }
  }
  async function review() {
    error = '';
    try {
      const now = new Date($reviewClock).toISOString();
      const claims: Record<string, string | null> = {};
      for (const domain of domains) {
        const raw = rollbackClaims[domain]?.trim() ?? '';
        const claimed = raw ? normalizeExplicitIsoTimestamp(raw) : null;
        if (raw && !claimed) throw new TypeError(`Enter the claimed rollback time for ${domain} as an ISO timestamp with an offset, or leave it empty.`);
        claims[domain] = claimed;
      }
      const subjects: MigrationSubject[] = [
        ...domains.map(domain => migrationSubject(choices.find(item => item.domain === domain)!)),
        ...services.map(hostname => migrationSubject(choices.find(item => hostname.endsWith(`.${item.domain}`) && domains.includes(item.domain))!, hostname)),
      ];
      result = assessDnsMigration({ generatedAt: now, subjects,
        domains: domains.map(domain => ({ domain, plan: plans[domain] ?? null, desired: migrationDesiredEvidence(active, domain, now),
          later: observations.filter(item => item.domain === domain), tls: tlsObservations.filter(item => item.hostname === domain), rollbackClaimedAt: claims[domain] ?? null })),
        services: serviceObservations });
      await tick();
      heading?.focus();
    } catch (cause) {
      result = null;
      error = cause instanceof Error ? cause.message : 'The migration review could not be prepared.';
    }
  }
  const stateLabel = (state: string) => state === 'observation_needed' ? 'Observation needed' : DNS_CHANGE_ROW_LABELS[state as keyof typeof DNS_CHANGE_ROW_LABELS] ?? state;
</script>

<section class="migration card" aria-labelledby="dns-migration-title">
  <header><p class="eyebrow">Change assurance</p><h2 id="dns-migration-title">Plan a multi-domain DNS migration</h2>
    <p>Select owned domains and service hostnames, then supply each domain’s saved DNS change rehearsal and saved Lookups. Expected settings and the asset register come from this profile. Nothing is queried, changed or saved.</p></header>
  <fieldset><legend>Domains ({subjectCount} of up to {MAX_MIGRATION_SUBJECTS} subjects)</legend>
    {#each choices as choice (choice.domain)}
      <label class="choice"><input type="checkbox" checked={domains.includes(choice.domain)} disabled={!domains.includes(choice.domain) && subjectCount >= MAX_MIGRATION_SUBJECTS}
        onchange={event => toggleDomain(choice.domain, event.currentTarget.checked)} /><span>{choice.domain}<small>{choice.classification?.replaceAll('_', ' ') ?? 'Not in the register'} · {choice.provenance.join(' · ')}</small></span></label>
    {:else}<p>This profile has no official domains.</p>{/each}
  </fieldset>
  {#if domains.length}
    <fieldset><legend>Service hostnames</legend>
      {#if services.length}<ul class="plain">{#each services as hostname (hostname)}<li>{hostname} <button class="btn" type="button" aria-label={`Remove service hostname ${hostname}`} onclick={() => { invalidate(); services = services.filter(value => value !== hostname); }}>Remove</button></li>{/each}</ul>{/if}
      <div class="pair">
        <label>Parent domain<select bind:value={serviceParent}>{#each domains as domain}<option value={domain}>{domain}</option>{/each}</select></label>
        <label>Exact service hostname<input type="text" maxlength="253" bind:value={serviceDraft} placeholder={`www.${domains[0]}`} /></label>
      </div>
      <button class="btn" type="button" disabled={subjectCount >= MAX_MIGRATION_SUBJECTS} onclick={addService}>Add service hostname</button>
    </fieldset>
    <fieldset><legend>Saved rehearsals and claimed rollbacks</legend>
      {#each domains as domain (domain)}
        <div class="domain-input">
          <label>DNS change rehearsal for {domain}<input type="file" accept="application/json,.json" onchange={event => void choosePlan(domain, event.currentTarget.files?.[0])} /></label>
          {#if plans[domain]}<small>Rehearsal generated {plans[domain].generatedAt} · baseline {plans[domain].baselineComplete ? 'complete' : 'incomplete'}</small>{/if}
          {#if planErrors[domain]}<p role="alert">{planErrors[domain]}</p>{/if}
          <label>Claimed rollback time (optional, ISO with offset)<input type="text" maxlength="40" value={rollbackClaims[domain] ?? ''} oninput={event => { invalidate(); rollbackClaims = { ...rollbackClaims, [domain]: event.currentTarget.value }; }} /></label>
        </div>
      {/each}
    </fieldset>
    <label>Saved Lookups measured after the change (up to {MAX_SELECTED_LOOKUPS} files)<input type="file" multiple accept="application/json,.json" onchange={event => void chooseLookups(event.currentTarget.files)} /></label>
    {#if reading}<p role="status">Reading selected Lookups locally…</p>{:else if lookupSummary}<p role="status">{lookupSummary}</p>{/if}
    <button class="btn" type="button" disabled={reading} onclick={() => void review()}>Review migration readiness</button>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <section class="result" aria-label="Migration review">
      <h3 bind:this={heading} tabindex="-1">{result.progress.state === 'blocked' ? `Blocked: ${result.progress.subject}` : 'Supplied observations match the intended state'}</h3>
      {#if result.progress.prerequisite}<p class="blocker">{MIGRATION_PREREQUISITES[result.progress.prerequisite]}</p>{/if}
      <p>{result.counts.blocked} blocked · {result.counts.matching} matching supplied observations · reviewed {result.generatedAt}</p>
      {#each result.subjects as subject (subject.hostname)}
        <article aria-label={`Migration subject ${subject.hostname}`}>
          <h4>{subject.hostname} <small>{subject.role === 'domain' ? 'Domain' : `Service hostname under ${subject.parent}`} · {subject.register.classification?.replaceAll('_', ' ') ?? 'no register classification'}</small></h4>
          <p>{subject.observationsSupplied} observation{subject.observationsSupplied === 1 ? '' : 's'} supplied for this subject (up to {MAX_MIGRATION_OBSERVATIONS_PER_SUBJECT} read){subject.ineligibleObservations ? ` · ${subject.ineligibleObservations} not eligible by measurement time` : ''}</p>
          {#if subject.prerequisite}<p class="blocker">Prevents progress: {MIGRATION_PREREQUISITES[subject.prerequisite]}</p>{:else}<p>No prerequisite blocks this subject for the supplied observations.</p>{/if}
          <div class="columns">
            <section aria-label={`Known before the change for ${subject.hostname}`}><h5>Known before the change</h5>
              {#each subject.knownBefore.values as fact}<small>{fact.field}: {fact.values.join(', ') || 'none retained'} · {fact.source} · rehearsal {fact.retainedInRehearsalAt}</small>{:else}<small>No rehearsal baseline selected.</small>{/each}
              {#each subject.knownBefore.desired as row}<small>Expected {row.field}: {row.state.replaceAll('_', ' ')}{row.observedAt ? ` · ${row.source} · ${row.observedAt}` : ' · no retained observation'}</small>{/each}
              {#if 'planConsistency' in subject.knownBefore && subject.knownBefore.planConsistency}<small>Rehearsal nameservers versus expected settings: {subject.knownBefore.planConsistency.replaceAll('_', ' ')}</small>{/if}
            </section>
            <section aria-label={`Intended state checks for ${subject.hostname}`}><h5>Intended state</h5>
              {#each subject.intended as check, index (`${index}-${check.source}`)}<small class:needed={check.required && check.state !== 'matches'}>{check.dependency} · {check.source} · {check.record}: {stateLabel(check.state)}{check.required ? '' : ' (not required)'}{check.observedAt ? ` · ${check.observedAt}` : ''}{check.detail ? ` — ${check.detail}` : ''}</small>{:else}<small>No intended-state check could run.</small>{/each}
            </section>
            <section aria-label={`Rollback checks for ${subject.hostname}`}><h5>Supposed rollback</h5>
              {#if subject.rollback}
                <small>Claimed {subject.rollback.claimedAt}{subject.rollback.detail ? ` — ${subject.rollback.detail}` : ''}</small>
                {#each subject.rollback.checks as check, index (`${index}-${check.source}`)}<small>{check.dependency} · {check.source} · {check.record}: {stateLabel(check.state)}{check.required ? '' : ' (not required)'}</small>{/each}
              {:else}<small>No rollback claimed.</small>{/if}
            </section>
          </div>
        </article>
      {/each}
      <ul class="limits">{#each result.limitations as limitation}<li>{limitation}</li>{/each}</ul>
    </section>
  {/if}
</section>

<style>
  .migration, fieldset, .result, article, .columns section, .domain-input { min-width: 0; }
  .migration, fieldset, .result, article, .domain-input { display: grid; gap: 10px; }
  header { display: grid; gap: 6px; }
  fieldset { border: 0; margin: 0; padding: 0; }
  legend { font-size: var(--text-sm); font-weight: 600; margin-bottom: 8px; }
  label { display: grid; gap: 6px; min-width: 0; font-size: var(--text-xs); }
  .choice { display: flex; align-items: start; gap: 8px; min-height: 36px; }
  .choice input { flex: none; margin-top: 4px; }
  small { display: block; color: var(--muted); font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere; }
  p, h2, h3, h4, h5, ul { margin: 0; }
  h5 { font-size: var(--text-xs); }
  p, li { font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere; }
  input, select { max-width: 100%; min-width: 0; }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .plain { list-style: none; padding: 0; display: grid; gap: 6px; }
  .domain-input { border-top: 1px solid var(--border); padding-top: 8px; }
  article { border-top: 1px solid var(--border); padding-top: 10px; }
  .columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .columns section { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px; display: grid; gap: 4px; align-content: start; }
  .blocker { font-weight: 600; }
  .needed::before { content: '⚠ '; }
  .limits { color: var(--muted); padding-left: 18px; }
  button { white-space: normal; max-width: 100%; justify-self: start; }
  @media (max-width: 760px) { .columns, .pair { grid-template-columns: minmax(0, 1fr); } }
</style>
