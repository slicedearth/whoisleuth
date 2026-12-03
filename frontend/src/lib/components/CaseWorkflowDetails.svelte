<script lang="ts">
  import { recipientMailto } from '../../../../packages/evidence/email-recipient.mts';
  import StatusMark from './StatusMark.svelte';
  import { tick } from 'svelte';
  import { reviewClock } from '#lib/review-clock.ts';
  import { createDraftRevision } from '#lib/controllers/submitted-draft.ts';
  import { caseDeliveryNoticeHref } from '#lib/analysis/case-response-stage.ts';
  import {
    CASE_TYPES,
    MAX_CASE_INCIDENT_TARGETS,
    MAX_CASE_INCIDENT_TARGET_URL_LENGTH,
    normalizeCaseIncidentTargetUrl,
    caseIncidentTargets,
    caseNumber,
    caseTypeIds,
    formattedCaseNumber,
    type CaseTypeId,
  } from '../../../../packages/cases/case-workflow-metadata.mts';
  import { buildCaseTypeEvidenceReadiness } from '../../../../packages/cases/case-type-evidence-readiness.mts';
  import { editCase, type CaseRecord } from '../cases.ts';
  import CaseIncidentCoverage from './CaseIncidentCoverage.svelte';
  import {
    resolvePlatformReportingRoutes,
    platformReportingCatalogueHealth,
    INCIDENT_PLATFORMS,
    type IncidentPlatformId,
    type PlatformReportingResolution,
    type PlatformReportingRoute,
  } from '../../../../packages/cases/platform-reporting-routes.mts';

  let {
    record,
    onsaved,
    oncommitted,
    onmessage,
  }: {
    record: CaseRecord;
    onsaved: () => void | Promise<void>;
    oncommitted: (cases: CaseRecord[]) => void;
    onmessage: (message: string) => void;
  } = $props();

  type RouteGroup = {
    key: string;
    label: string;
    targets: string[];
    resolution: PlatformReportingResolution;
  };

  let selectedTypes = $state<CaseTypeId[]>([]);
  let expectedTypes = $state<CaseTypeId[]>([]);
  let typesDirty = $state(false);
  let typesOpen = $state(false);
  let typesOpenRecordId = $state('');
  let targetUrl = $state('');
  let busy = $state(false);
  let manualPlatforms = $state<Record<string, IncidentPlatformId | ''>>({});
  let platformCaseId = $state('');
  const typeDraft = createDraftRevision(() => record.id);
  const targetDraft = createDraftRevision(() => record.id);
  const completeCaseNumber = $derived(caseNumber(record.id));
  const incidentTargets = $derived(caseIncidentTargets(record));
  const allIncidentTargets = $derived(caseIncidentTargets(record, { includeResolved: true }));
  const resolvedTargetCount = $derived(allIncidentTargets.filter((target) => target.state === 'resolved').length);
  const selectedTypeSummary = $derived.by(() => {
    const labels = CASE_TYPES.filter((item) => selectedTypes.includes(item.id)).map((item) => item.label);
    if (!labels.length) return 'Not classified';
    if (labels.length <= 2) return labels.join(' and ');
    return `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`;
  });
  const typeReadiness = $derived(buildCaseTypeEvidenceReadiness(record));
  const catalogueHealth = $derived(platformReportingCatalogueHealth(new Date($reviewClock)));
  const manuallySelectablePlatforms = INCIDENT_PLATFORMS.filter(platform => !platform.exactListing);
  const routeGroups = $derived.by<RouteGroup[]>(() => {
    const groups = new Map<string, RouteGroup>();
    for (const target of incidentTargets) {
      const resolution = resolvePlatformReportingRoutes(target.url, selectedTypes, new Date($reviewClock), manualPlatforms[target.id] || undefined);
      let hostname = 'other host';
      try { hostname = new URL(target.url).hostname; } catch { /* already validated */ }
      const key = JSON.stringify([resolution.platform?.id ?? `unsupported:${hostname}`, Boolean(manualPlatforms[target.id]), resolution.platform?.exactListing ? target.id : null]);
      const existing = groups.get(key);
      if (existing) {
        existing.targets.push(target.url);
      } else {
        groups.set(key, {
          key,
          label: resolution.platform?.label ?? hostname,
          targets: [target.url],
          resolution,
        });
      }
    }
    return [...groups.values()];
  });

  $effect(() => {
    if (platformCaseId !== record.id) { manualPlatforms = {}; platformCaseId = record.id; }
    record.updatedAt;
    if (typesOpenRecordId !== record.id) {
      typesOpen = caseTypeIds(record).length === 0;
      typesOpenRecordId = record.id;
    }
    if (!typesDirty && !busy) {
      selectedTypes = caseTypeIds(record);
      expectedTypes = caseTypeIds(record);
    }
  });

  function setType(id: CaseTypeId, checked: boolean) {
    typesDirty = true;
    selectedTypes = checked
      ? [...selectedTypes, id]
      : selectedTypes.filter((value) => value !== id);
  }

  function prunedNote(pruned: number): string {
    return pruned ? ` Pruned ${pruned} old evidence snapshot${pruned === 1 ? '' : 's'} to stay within storage.` : '';
  }

  async function persist(
    patch: Parameters<typeof editCase>[1],
    success: string,
    focusId = '',
  ): Promise<boolean> {
    if (busy) return false;
    busy = true;
    try {
      let committed: Awaited<ReturnType<typeof editCase>>;
      try {
        committed = await editCase(record.id, patch);
      } catch (cause) {
        onmessage(cause instanceof Error ? cause.message : 'Could not update the case.');
        return false;
      }
      try {
        await onsaved();
        onmessage(`${success}${prunedNote(committed.pruned)}`);
      } catch {
        try {
          oncommitted(committed.cases);
          onmessage(`${success} The change was saved, but cases could not be reread. The committed case snapshot is shown locally; reload to retry.${prunedNote(committed.pruned)}`);
        } catch {
          onmessage(`${success} The change was saved, but this view could not be reconciled. Reload before recording another change.${prunedNote(committed.pruned)}`);
        }
      }
      return true;
    } finally {
      busy = false;
      await tick();
      if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    }
  }

  async function saveTypes() {
    const unchanged = typeDraft.capture();
    if (!await persist({ caseTypes: selectedTypes, expectedCaseTypes: expectedTypes }, `Saved case types for ${record.domain}.`) || !unchanged()) return;
    typesDirty = false;
    typesOpen = false;
  }

  async function addIncidentTarget() {
    const unchanged = targetDraft.capture();
    if (incidentTargets.length >= MAX_CASE_INCIDENT_TARGETS) {
      onmessage(`A case can retain at most ${MAX_CASE_INCIDENT_TARGETS} active incident links. Remove one from active scope before adding another.`);
      return;
    }
    const url = normalizeCaseIncidentTargetUrl(targetUrl);
    if (!url) {
      onmessage('Enter an exact HTTP(S) incident URL without embedded credentials.');
      return;
    }
    if (incidentTargets.some((target) => target.url === url)) {
      onmessage('That exact incident URL is already active in this case.');
      return;
    }
    if (!await persist({ incidentTarget: url }, `Added an exact incident target to ${record.domain}.`) || !unchanged()) return;
    targetUrl = '';
  }

  async function resolveIncidentTarget(id: string) {
    await persist(
      { incidentTargetResolution: id },
      `Removed the incident target from the active reporting scope for ${record.domain}; its case history remains retained.`,
      `incident-targets-${record.id}`,
    );
  }

  function reportingActionExists(route: PlatformReportingRoute): boolean {
    return record.actions.some((action) => (
      action.recipient === route.contact
      && action.contactSource === `Official ${route.platformLabel} ${route.label}, reviewed ${route.reviewedAt}`
      && action.state !== 'terminal'
    ));
  }

  async function createReportingAction(route: PlatformReportingRoute) {
    if (reportingActionExists(route)) {
      onmessage(`An active action already uses the ${route.platformLabel} route ${route.contact}.`);
      return;
    }
    await persist({
      action: {
        type: 'platform_report',
        recipient: route.contact,
        contactSource: `Official ${route.platformLabel} ${route.label}, reviewed ${route.reviewedAt}`,
        routeObservedAt: `${route.reviewedAt}T00:00:00.000Z`,
        routeReviewAfter: `${route.reviewAfter}T00:00:00.000Z`,
        contactLimitations: [
          `Official guidance: ${route.guidanceUrl}`,
          route.privacyNote,
          'The analyst must verify the current route, authority, evidence and recipient scope before authorisation or submission.',
        ],
        dueAt: null,
        followUpAt: null,
      },
    }, `Created a drafting ${route.platformLabel} reporting action. Nothing was submitted.`);
  }

  async function copyCaseNumber() {
    try {
      await navigator.clipboard.writeText(completeCaseNumber);
      onmessage('Copied the complete case number.');
    } catch {
      onmessage('Clipboard access was unavailable. Select and copy the case number manually.');
    }
  }

  function routeHref(route: PlatformReportingRoute): string | undefined {
    return route.channel === 'email' ? recipientMailto(route.contact) ?? undefined : route.contact;
  }
</script>

<section class="workflow-details" aria-labelledby={`case-details-title-${record.id}`}>
  <header>
    <div><p class="eyebrow">Case details</p><h4 id={`case-details-title-${record.id}`}>Classification and incident scope</h4></div>
    <div class="case-number"><span>Case number</span><code>{formattedCaseNumber(record.id)}</code><button class="btn small" type="button" onclick={() => void copyCaseNumber()}>Copy</button></div>
  </header>

  <details class="case-types" bind:open={typesOpen}>
    <summary><span>Case types</span><small>{selectedTypeSummary}{typesDirty ? ' · unsaved' : ''}</small></summary>
    <form oninput={typeDraft.changed} onchange={typeDraft.changed} onsubmit={(event) => { event.preventDefault(); void saveTypes(); }}>
      <fieldset disabled={busy}>
        <legend class="sr-only">Select Case types</legend>
        <p>Select every type supported by the current analyst assessment. Types organise the workflow; they do not prove a violation.</p>
        <div class="type-grid">
          {#each CASE_TYPES as type}
            <label title={type.description}><input type="checkbox" checked={selectedTypes.includes(type.id)} onchange={(event) => setType(type.id, event.currentTarget.checked)}><span><strong>{type.label}</strong><small>{type.description}</small></span></label>
          {/each}
        </div>
      </fieldset>
      <button class="btn" type="submit" disabled={busy || !typesDirty}>Save Case types</button>
    </form>
  </details>

  {#if typeReadiness.rows.length}
    <section class="type-readiness" aria-labelledby={`type-readiness-title-${record.id}`}>
      <div class="section-heading"><div><h5 id={`type-readiness-title-${record.id}`}>Evidence readiness by Case type</h5><p>Checks the retained case record against the selected investigation types.</p></div><span>{typeReadiness.counts.missingRequired} required missing · {typeReadiness.counts.missingRecommended} recommended missing</span></div>
      <ul>
        {#each typeReadiness.rows as row}
          <li data-state={row.state}>
            <span aria-hidden="true"><StatusMark name={row.state === 'present' ? 'check' : row.importance === 'required' ? 'warning' : 'dot'} size={15} /></span>
            <div><strong>{row.label}</strong><small>{row.importance} for {row.appliesTo.join(', ')}</small><p>{row.evidence}. {row.why}</p></div>
          </li>
        {/each}
      </ul>
      <p class="limitation">{typeReadiness.limitation}</p>
    </section>
  {/if}

  <section id={`incident-targets-${record.id}`} class="incident-targets" tabindex="-1" aria-labelledby={`incident-targets-title-${record.id}`}>
    <div class="section-heading"><div><h5 id={`incident-targets-title-${record.id}`}>Incident links</h5><p>Retain exact social, platform or web content links that belong in this case.</p></div><span>{incidentTargets.length} active{resolvedTargetCount ? ` · ${resolvedTargetCount} resolved` : ''}</span></div>
    <form class="target-form" oninput={targetDraft.changed} onchange={targetDraft.changed} onsubmit={(event) => { event.preventDefault(); void addIncidentTarget(); }}>
      <label class="field">Exact HTTP(S) URL <small>Do not include credentials or private access tokens</small><input type="url" bind:value={targetUrl} maxlength={MAX_CASE_INCIDENT_TARGET_URL_LENGTH} placeholder="https://social.example/post/123" required></label>
      <button class="btn" type="submit" disabled={busy || !targetUrl.trim() || incidentTargets.length >= MAX_CASE_INCIDENT_TARGETS}>Add incident link</button>
    </form>
    {#if incidentTargets.length}
      <ol class="target-list">
        {#each incidentTargets as target}
          <li><div class="target-context"><a href={target.url} target="_blank" rel="noopener noreferrer">{target.url}<span class="sr-only"> (opens in a new tab)</span></a><label>Reporting platform for this incident<select aria-label={`Reporting platform for ${target.url}`} value={manualPlatforms[target.id] ?? ''} onchange={event => manualPlatforms[target.id] = event.currentTarget.value as IncidentPlatformId | ''}><option value="">Match the incident URL</option>{#each manuallySelectablePlatforms as platform}<option value={platform.id}>{platform.label} · analyst-selected</option>{/each}</select></label></div><button class="btn small" type="button" disabled={busy} onclick={() => void resolveIncidentTarget(target.id)}>Remove from active scope</button></li>
        {/each}
      </ol>
    {:else}
      <p class="empty">No exact incident link is active. The case domain remains available for domain-level investigation.</p>
    {/if}
  </section>

  {#key record.id}<CaseIncidentCoverage {record} deliveryNoticeHref={caseDeliveryNoticeHref} />{/key}

  {#if routeGroups.length}
    <section class="reporting-routes" aria-labelledby={`reporting-routes-title-${record.id}`}>
      <div class="section-heading"><div><h5 id={`reporting-routes-title-${record.id}`}>Official platform routes</h5><p>Matched from incident URLs or your explicit platform choice and the selected case types. A manual choice is not provider evidence, is not saved and does not contact anyone.</p></div></div>
      <p class="empty">Retained catalogue: {catalogueHealth.state} · reviewed {catalogueHealth.reviewedAt.slice(0, 10)} to {catalogueHealth.latestReviewedAt.slice(0, 10)} · earliest review deadline {catalogueHealth.reviewAfter.slice(0, 10)}. {catalogueHealth.currentRouteCount} within review windows · {catalogueHealth.staleRouteCount} stale · {catalogueHealth.unavailableRouteCount} not yet reviewable. No live route check is performed.</p>
      <div class="route-groups">
        {#each routeGroups as group (JSON.stringify([record.id, group.key, group.targets]))}
          <article>
            <header><strong>{group.label}</strong><span class:found={group.resolution.state === 'found'} class:stale={group.resolution.state === 'stale'}>{group.resolution.state}</span></header>
            <ul class="matched-targets">{#each group.targets as target}<li>{target}</li>{/each}</ul>
            <p>{group.resolution.limitation}</p>
            {#each group.resolution.routes as route (route.id)}
              <section class="route">
                <div><strong>{route.label}</strong><span>Reviewed {route.reviewedAt} · recheck before {route.reviewAfter}</span></div>
                <fieldset class="route-checklist">
                  <legend>Preparation checklist</legend>
                  {#each route.preparation as item, index (`${index}:${item}`)}
                    <label><input type="checkbox"><span>{item}</span></label>
                  {/each}
                </fieldset>
                <p>{route.privacyNote}</p>
                <div class="route-actions">
                  {#if group.resolution.platform?.exactListing}
                    <a class="btn" href={route.guidanceUrl} target="_blank" rel="noopener noreferrer">Read official reporting guidance<span class="sr-only"> (opens in a new tab)</span></a>
                  {:else}
                    <a class="btn" href={routeHref(route)} target={route.channel === 'url' ? '_blank' : undefined} rel={route.channel === 'url' ? 'noopener noreferrer' : undefined}>{route.channel === 'email' ? `Prepare email to ${route.contact}` : 'Open official route'}<span class="sr-only"> ({route.channel === 'email' ? 'opens the mail application' : 'opens in a new tab'})</span></a>
                    <a href={route.guidanceUrl} target="_blank" rel="noopener noreferrer">Official guidance<span class="sr-only"> (opens in a new tab)</span></a>
                    <button class="btn" type="button" disabled={busy || typesDirty || reportingActionExists(route)} title={typesDirty ? 'Save the selected Case types before creating a reporting action.' : undefined} onclick={() => void createReportingAction(route)}>{reportingActionExists(route) ? 'Action already active' : typesDirty ? 'Save Case types first' : 'Create drafting action'}</button>
                  {/if}
                </div>
              </section>
            {/each}
          </article>
        {/each}
      </div>
    </section>
  {/if}
</section>

<style>
  .workflow-details{display:grid;gap:13px;padding:13px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}
  .target-context{display:grid;gap:8px;min-width:0;flex:1}.target-context label{display:grid;gap:4px;font-size:var(--text-2xs)}.target-context select{max-width:100%;min-width:0;min-height:44px}
  .route-checklist{display:grid;min-width:0;gap:7px;margin:0;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm)}.route-checklist legend{padding:0 5px;font-weight:650}.route-checklist label{display:flex;align-items:start;gap:7px;cursor:pointer}.route-checklist input{width:auto;flex:none;margin-top:3px}.route-checklist span{min-width:0;overflow-wrap:anywhere}
  .workflow-details>header,.section-heading,.route-groups article>header,.route>div:first-child{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:8px}.workflow-details h4,.workflow-details h5{margin:2px 0 0;font:700 var(--text-sm) var(--mono)}
  .case-number{display:grid;grid-template-columns:auto auto;align-items:center;gap:3px 8px;max-width:100%}.case-number>span{grid-column:1/-1;color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:uppercase}.case-number code{max-width:min(100%,430px);padding:5px 7px;background:var(--panel-raised);font-size:var(--text-2xs);overflow-wrap:anywhere;white-space:normal}.case-number button{grid-column:2;grid-row:2}
  .case-types{border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.case-types>summary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;cursor:pointer;font:700 var(--text-xs) var(--font-heading)}.case-types>summary small{color:var(--muted);font:600 var(--text-2xs) var(--mono);text-align:right}.case-types>form{display:grid;gap:8px;padding:0 10px 10px}.case-types fieldset{display:grid;gap:10px;min-width:0;margin:0;padding:11px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel)}.case-types fieldset>p,.section-heading p,.route p,.empty{margin:0;color:var(--muted);font-size:var(--text-2xs);line-height:1.5}.case-types>form>button{justify-self:start}
  .type-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.type-grid label{display:flex;min-width:0;align-items:flex-start;gap:7px;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm);cursor:pointer}.type-grid label:has(input:checked){border-color:rgb(var(--accent-rgb) / .55);background:rgb(var(--accent-rgb) / .06)}.type-grid input{flex:none;width:16px;height:16px;margin-top:1px}.type-grid span,.type-grid strong,.type-grid small{display:block;min-width:0}.type-grid strong{font:700 var(--text-xs) var(--mono)}.type-grid small{margin-top:3px;color:var(--muted);font-size:.62rem;line-height:1.35}
  .type-readiness,.incident-targets,.reporting-routes{display:grid;gap:9px;padding-top:12px;border-top:1px solid var(--border)}.section-heading>span{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.type-readiness ul{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:0;padding:0;list-style:none}.type-readiness li{display:flex;min-width:0;gap:8px;padding:8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.type-readiness li>span{display:grid;flex:none;width:20px;height:20px;place-items:center;border:1px solid var(--border);border-radius:50%;font:750 var(--text-2xs) var(--mono)}.type-readiness li[data-state="present"]>span{color:var(--success);border-color:color-mix(in srgb,var(--success) 45%,var(--border))}.type-readiness li[data-state="missing"]>span{color:var(--amber);border-color:rgb(var(--amber-rgb)/.45)}.type-readiness strong,.type-readiness small{display:block}.type-readiness strong{font:700 var(--text-xs) var(--mono)}.type-readiness small{margin-top:2px;color:var(--muted);font-size:var(--text-2xs);text-transform:capitalize}.type-readiness p{margin:4px 0 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}.type-readiness .limitation{margin:0}.target-form{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:8px}.target-form input{width:100%;margin-top:5px}.field small{color:var(--muted)}
  .target-list{display:grid;gap:5px;margin:0;padding:0;list-style:none}.target-list li{display:flex;min-width:0;align-items:center;justify-content:space-between;gap:8px;padding:7px 8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.target-list a{min-width:0;color:var(--accent);font:600 var(--text-2xs) var(--mono);overflow-wrap:anywhere}.target-list button{flex:none}
  .route-groups{display:grid;gap:8px}.route-groups>article{display:grid;gap:8px;padding:10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.route-groups article>header strong{font:700 var(--text-xs) var(--mono)}.route-groups article>header span{padding:3px 6px;border:1px solid var(--border);border-radius:999px;color:var(--muted);font:650 var(--text-2xs) var(--mono);text-transform:capitalize}.route-groups article>header span.found{color:var(--success)}.route-groups article>header span.stale{color:var(--amber)}.matched-targets{display:grid;gap:3px;margin:0;padding-left:18px;color:var(--muted);font:var(--text-2xs) var(--mono);overflow-wrap:anywhere}.route{display:grid;gap:7px;padding:9px;border-left:3px solid var(--accent);background:var(--panel)}.route>div:first-child strong{font:700 var(--text-xs) var(--mono)}.route>div:first-child span{color:var(--muted);font-size:var(--text-2xs)}.route-actions{display:flex;flex-wrap:wrap;align-items:center;gap:7px}.route-actions>a:not(.btn){color:var(--accent);font:650 var(--text-2xs) var(--mono)}
  @media(max-width:900px){.type-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(max-width:620px){.workflow-details>header{display:grid}.case-number{width:100%;grid-template-columns:minmax(0,1fr) auto}.case-types>summary{align-items:flex-start;flex-direction:column}.case-types>summary small{text-align:left}.type-grid,.type-readiness ul{grid-template-columns:1fr}.target-form{grid-template-columns:1fr}.target-form button,.case-types>form>button{width:100%}.target-list li{align-items:stretch;flex-direction:column}.target-list button{align-self:flex-start}.route-actions>*{flex:1 1 150px;text-align:center}}
  @media(max-width:480px){.workflow-details{padding:0;border:0;background:transparent}.case-types>form{padding:0 8px 8px}.case-types fieldset{padding:0;border:0;background:transparent}.type-grid label{padding:10px}}
</style>
