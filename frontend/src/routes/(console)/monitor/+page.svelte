<script lang="ts">
  import { sectionStrip } from '#lib/section-strip.ts';
  import { page } from '$app/state';
  import { evidenceTime } from '#lib/analysis/evidence-time.ts';
  import { getContext, onDestroy, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
import { BrowserLocalDataError } from '#lib/browser-local-data-content.ts';
  import PageHeading from '#lib/components/PageHeading.svelte';
  import { captureConsoleReferenceScope, readWatchlistHistoryReturn, rememberWatchlistHistoryReturn, setCaseNavigationContext } from '#lib/console-workflow-state.ts';
  import MonitorViewTabs from '#lib/components/MonitorViewTabs.svelte';
  import LocalCollectionState from '#lib/components/LocalCollectionState.svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import EvidenceDebtMatrix from '#lib/components/EvidenceDebtMatrix.svelte';
  import UnifiedAnalystReviewInbox from '#lib/components/UnifiedAnalystReviewInbox.svelte';
  import { saveCandidateHandoff } from '#lib/candidate-handoff.ts';
  import { watchlistActiveDomains } from '#lib/watchlists.ts';
  import { shortenedText } from '../../../../../packages/workspace/watchlist-storage-review.mts';
  import { loadProfiles, type BrandProfile } from '#lib/brand-profiles.ts';
  import { buildWatchBrandNames } from '#lib/analysis/watchlist-context-labels.ts';
  import { waitingWatchlistRows } from '#lib/analysis/watchlist-review-rows.ts';
  import { nextWatchlistReviewTime, projectWatchlistReviews } from '../../../../../packages/monitoring/watchlist-context-review.mts';
  import { reviewClockChecks, reviewTimeChanged } from '#lib/review-clock.ts';
  import { buildInvestigationCaseRelationships } from '#lib/analysis/case-relationships.ts';
  import { buildCaseRelationshipClusters } from '#lib/analysis/case-relationship-clusters.ts';
  import { preloadBestEffort } from '#lib/idle-preload.ts';
  import {
    appendUnavailableCollectionStatus,
    buildMonitorNavigationUrl,
    createMonitorCollectionLoader,
    monitorRouteKey,
    monitorRouteTarget,
    monitorViewCollections,
    monitorViewFromUrl,
    canonicalCaseUrl,
    monitorWorkflowForView,
    type MonitorCollection,
    type MonitorFocus,
    type MonitorView,
  } from '#lib/controllers/monitor-route-controller.ts';
  import { closedSectionStatus, isClosedSection, unavailableNextStep } from '#lib/local-context-load.ts';
  import { buildInvestigationProjection } from '#lib/analysis/investigation-projection.ts';
  import type { ParentDomainCampaignSourceState } from '#lib/analysis/parent-domain-campaign-review.ts';
  import { deleteWatchlist, exportWatchlists, importWatchlists, loadMeasuredWatchlists, MAX_WATCHLIST_PORTABLE_BYTES, parseWatchlistExport, unknownWatchlistParts, restoreHostedWatchlist as restoreHostedWatchlistAtomically, watchlistHistoryDomains, clearWatchlists, type MeasuredWatchlists, type WatchlistEntry, type Watchlists } from '#lib/watchlists.ts';
  import { editCase, loadCases, openCase, type CaseRecord } from '#lib/cases.ts';
  import { casesForDomain } from '../../../../../packages/cases/case-selection.mts';
  import { loadCampaigns, type CampaignRecord } from '#lib/campaigns.ts';
  import { loadDetectionRules, type DetectionRule } from '#lib/detection-rules.ts';
  import {
    deleteRelationshipObservation,
    loadRelationshipObservations,
    type RelationshipObservation,
  } from '#lib/relationship-observations.ts';
  import { CAPABILITY_CONTEXT, featureCapability, type CapabilityGetter } from '#lib/capabilities.ts';
  import { loadBulkSessions } from '#lib/bulk-sessions.ts';
  import { loadAnalystReviewState, saveAnalystReviewDecision } from '#lib/analyst-review-state.ts';
  import type { BulkSession } from '#lib/analysis/bulk-session-model.ts';
  import { recordWebsiteClusterLead as recordClusterLead } from '#lib/controllers/website-cluster-lead.ts';
  import { createRetainedReviewController, type RetainedReviewPreparation } from '#lib/controllers/retained-review-controller.ts';
  import { runEvidenceDebtReview } from '#lib/evidence-debt-preparation.ts';
  import { analystReviewRequiredSourceState } from '#lib/analysis/analyst-review-source-state.ts';
  import {
    analystReviewDismissalReasonLabel,
    type AnalystReviewDismissalReason,
    type AnalystReviewItem,
  } from '#lib/analysis/analyst-review-inbox.ts';
  import {
    emptyAnalystReviewStateStore,
    type AnalystReviewDisposition,
    type AnalystReviewStateStore,
  } from '#lib/analysis/analyst-review-state.ts';
  import {
    buildWebsiteProfileClusters,
    type WebsiteProfileCluster,
  } from '#lib/analysis/website-profile-clusters.ts';
  import { LocalRecordConflictError } from '#lib/local-mutation-outcome.ts';
  import { loadWebsiteSnapshots, type WebsiteProfileSnapshot } from '#lib/website-snapshots.ts';
  const moduleController = new AbortController();
  const preloadModule = (load: () => Promise<unknown>) => preloadBestEffort(load, moduleController.signal);
  onDestroy(() => moduleController.abort());

  let view=$state<MonitorView>('inbox');
  const monitorWorkflow=$derived(monitorWorkflowForView(view));
  $effect(()=>{
    const currentUrl=new URL(page.url.href);
    const requested=monitorViewFromUrl(currentUrl);
    if(requested==='cases') { void goto(canonicalCaseUrl(currentUrl), {replace: true}); return; }
    untrack(()=>openView(requested));
  });
  const capabilityReport=getContext<CapabilityGetter>(CAPABILITY_CONTEXT);
  let scheduleOpen = $state(false);
  let scheduleVisited = $state(false);
  const scheduledCapability=$derived(featureCapability(capabilityReport?.()||null,'scheduled_monitoring'));

  function openView(next:MonitorView){
    if(next!==view&&(next==='inbox'||next==='watchlists')){
      const now=Date.now(),{at,next:due}=watchlistReviews;
      if(now-at>WATCHLIST_LOOK_MS||reviewTimeChanged(at,due,now))watchlistLooks+=1;
    }
    // Whoever comes back later is not following the link any more.
    if(next!=='watchlists')watchlistLinked=false;
    view=next;
  }
  async function navigateMonitor(next:MonitorView,focus?:MonitorFocus){
    preloadMonitorView(next);
    openView(next);
    await goto(buildMonitorNavigationUrl(new URL(page.url.href),next,focus),{reset: false});
  }
  function selectMonitorView(next:MonitorView){
    if(next===view)return;
    void navigateMonitor(next);
  }
  function preloadMonitorView(next:MonitorView){
    if(next==='certificates')preloadModule(()=>import('#lib/components/CertificateReviewInbox.svelte'));
    else if(next==='timeline')preloadModule(()=>Promise.all([import('#lib/components/RetainedEvidenceTimeline.svelte'),import('#lib/components/RetainedChangeReview.svelte')]));
    else if(next==='campaigns')preloadModule(()=>import('#lib/components/CampaignManager.svelte'));
    else if(next==='relationships')preloadModule(()=>Promise.all([import('#lib/components/WebsiteProfileClusters.svelte'),import('#lib/components/RetainedRelationshipObservations.svelte'),import('#lib/components/CaseRelationshipClusters.svelte'),import('#lib/components/CaseRelationshipWorkspace.svelte')]));
    else if(next==='rules')preloadModule(()=>import('#lib/components/DetectionRuleManager.svelte'));
    else if(next==='watchlists')preloadModule(()=>Promise.all([import('#lib/components/MonitorActivity.svelte'),import('#lib/components/WatchlistWorkspace.svelte'),import('#lib/components/HostedWatchlistManager.svelte')]));
  }

  // --- Watchlists ---
  let watchlists=$state.raw<Watchlists>({});let selected=$state('');let focusedDomain=$state('');let changedOnly=$state(false);let message=$state('');
  // A link opened the selected list to lead to one of its parts.
  let watchlistLinked=$state(false);
  let missingList = $state(false);
  /** The shared change that a link opened, for the list that it named. */
  let linkedComparison=$state('');
  let watchlistsSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  let watchlistsRefreshing=$state(false);
  /** A newer version saved the lists, so reading them again cannot help. */
  let watchlistsNewer=$state(false);
  // The sizes belong to exactly these lists, so both change together.
  let watchlistStorage=$state.raw<MeasuredWatchlists['storage']>(null);
  function showWatchlists(next:MeasuredWatchlists){watchlists=next.watchlists;watchlistStorage=next.storage;}
  const names=$derived(Object.keys(watchlists).sort());const entry=$derived(selected?watchlists[selected]||null:null);
  const watchlistActivity=$derived(Object.values(watchlists).flatMap((record)=>record.history.map((event)=>({
    checkedAt:event.checkedAt,
    changeCount:event.changeCount,
    resultCount:event.resultCount,
    conclusiveCount:event.conclusiveCount,
  }))));
  function selectWatchlist(name: string, linked = false) { selected = name; focusedDomain = ''; watchlistLinked = linked; linkedComparison = ''; missingList = false; }
  async function refresh(){const hadSnapshot=watchlistsSourceState==='ready';watchlistsRefreshing=true;try{showWatchlists(await loadMeasuredWatchlists());watchlistsSourceState='ready';if(selected&&!Object.hasOwn(watchlists,selected))selectWatchlist('');}catch(cause){watchlistsNewer=cause instanceof BrowserLocalDataError&&cause.code==='LOCAL_DATA_FUTURE_SCHEMA';if(!hadSnapshot)watchlistsSourceState='unavailable';throw cause;}finally{watchlistsRefreshing=false;}}
  function date(value:string|null){return evidenceTime(value)?.readable ?? 'Time unknown';}
  async function reconcileCommittedWatchlists(committed:Watchlists,saved:string){
    showWatchlists({watchlists:committed,storage:null});
    if(selected&&!Object.hasOwn(watchlists,selected))selectWatchlist('');
    message=saved;
    try{await refresh();}catch{message=`${saved} Refreshing the saved list failed. The committed result is shown; reload to retry the read, not the deletion.`;}
  }
  async function remove(name: string) {
    const reviewed = watchlists[name];
    if (!reviewed || !confirm(`Delete watchlist "${name}" and its history?`)) return;
    let committed: Watchlists;
    try { committed = await deleteWatchlist(name, reviewed); }
    catch (cause) { message = cause instanceof Error ? cause.message : 'Could not delete watchlist.'; return; }
    await reconcileCommittedWatchlists(committed, `Deleted "${name}".`);
  }
  async function clearAll() {
    const reviewed = watchlists;
    if (!names.length || !confirm('Delete every saved watchlist and its history?')) return;
    try { await clearWatchlists(reviewed); }
    catch (cause) { message = cause instanceof Error ? cause.message : 'Could not clear watchlists.'; return; }
    await reconcileCommittedWatchlists({}, 'Cleared all watchlists.');
  }
  async function downloadWatchlists(withoutHistory=false){try{await exportWatchlists(withoutHistory);}catch(cause){message=cause instanceof Error?cause.message:'Could not export watchlists.';}}
  async function rescan(name: string, pageDomains?: string[]) {
    const current = watchlists[name];
    if (!current || current.membershipRecovery) return;
    const active = new Set(watchlistActiveDomains(current));
    const domains = pageDomains ?? [...active];
    if (!domains.length || domains.some(domain => !active.has(domain))) {
      message = 'Membership changed. Review the current list before opening Bulk.';
      return;
    }
    const latest = new Map(current.results.map(row => [row.domain, row]));
    const candidates = domains.map(domain => ({ domain, source: name, mutationTypes: latest.get(domain)?.mutationTypes ?? [] }));
    const handoff = saveCandidateHandoff('watchlist', candidates);
    if (!handoff.saved) {
      message = 'This browser could not retain the watchlist candidates for Bulk. Check site-storage access and try again.';
      return;
    }
    await goto(`/bulk?source=watchlist&handoff=${handoff.token}`);
  }
  async function importFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement, file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_WATCHLIST_PORTABLE_BYTES) throw new Error('This watchlist file exceeds the supported import size.');
      const value = parseWatchlistExport(await file.text()), parts = unknownWatchlistParts(value);
      if (parts.length && !confirm(`This file also holds optional information that this version cannot keep: ${parts.join(', ')}. A later export will not hold it, so keep this file if you may need it. Import the lists without it?`)) {
        message = 'The file was not imported. No lists were changed.';
        return;
      }
      const result = await importWatchlists(value, parts), { omitted } = result;
      const skipped = result.skipped ? `; skipped ${result.skipped} older, same-time, invalid or over-limit watchlist${result.skipped === 1 ? '' : 's'}; local watchlists were retained` : '';
      const text = shortenedText(result.shortened), shortened = text && `${text} An export or backup from before the import still has the values.`;
      const withoutHistory = omitted ? ` The file leaves out ${omitted.checks} earlier check${omitted.checks === 1 ? '' : 's'}, and changes awaiting review for ${omitted.waitingDomains} domain${omitted.waitingDomains === 1 ? '' : 's'}. What changed before is unknown in these lists.` : '';
      const saved = `Imported ${result.added} new and ${result.updated} updated watchlists${skipped}.${shortened}${withoutHistory}`;
      try { await refresh(); message = saved; }
      catch { message = `${saved} Refreshing the saved list failed. Reload before another import.`; }
    } catch (cause) { message = cause instanceof Error ? cause.message : 'Import failed'; }
    finally { input.value = ''; }
  }
  async function restoreHostedWatchlist(reviewed:import('#lib/watchlists.ts').HostedWatchlistRestorePreview){
    const committed=await restoreHostedWatchlistAtomically(reviewed);
    showWatchlists({watchlists:committed,storage:null});
    const saved=`Restored evidence for "${reviewed.name}"; ${reviewed.retained.length+reviewed.added.length} active domains retained.`;
    try{await refresh();return saved;}catch{return `${saved} Refreshing the view failed. Reload to retry the read, not the restore.`;}
  }

  // --- Cases ---
  // Collection owners replace complete snapshots; form drafts own deep reactivity.
  let cases=$state.raw<CaseRecord[]>([]);

  let casesSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  let parentDomainCasesSourceState=$state<ParentDomainCampaignSourceState>('loading');
  let brandProfiles=$state<BrandProfile[]>([]);

  let brandProfilesSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  const watchBrandNames=$derived(buildWatchBrandNames(brandProfiles,brandProfilesSourceState));
  let bulkSessions=$state.raw<BulkSession[]>([]);
  let bulkSessionsSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  let websiteSnapshots=$state.raw<WebsiteProfileSnapshot[]>([]);
  let websiteSnapshotsSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  let analystReviewState=$state.raw<AnalystReviewStateStore>(emptyAnalystReviewStateStore());
  let analystReviewStateSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  let certificateReviewCount=$state<number|null>(null);
  let reviewInboxCount=$state<number|null>(null);
  const websiteProfileClusters=$derived(buildWebsiteProfileClusters(websiteSnapshots));
  const debtInput=$derived({cases,bulkSessions,sourceStates:{cases:casesSourceState,bulk:bulkSessionsSourceState}});
  let debtPreparation=$state.raw<RetainedReviewPreparation<'debt'>|null>(null);
  const debtController=createRetainedReviewController('debt',(next)=>debtPreparation=next,{run:runEvidenceDebtReview});
  const evidenceDebtReview=$derived(debtPreparation?.result??null);
  const debtRefreshDisabled=$derived(casesSourceState==='loading'||bulkSessionsSourceState==='loading'||debtPreparation?.state==='loading');
  let caseReportsOpened=$state(false);

  let campaignCount=$state(0);
  let campaigns=$state<CampaignRecord[]>([]);
  let campaignsSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  let retainedRelationships=$state.raw<RelationshipObservation[]>([]);
  let relationshipsSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  const investigationProjection=$derived(buildInvestigationProjection({cases,campaigns,relationshipObservations:retainedRelationships}));
  const timelineInput=$derived({cases,bulkSessions,watchlists,relationships:retainedRelationships,websiteSnapshots,reviewState:analystReviewState});
  const timelineSourceStates=$derived([casesSourceState,watchlistsSourceState,bulkSessionsSourceState,relationshipsSourceState,websiteSnapshotsSourceState,analystReviewStateSourceState]);
  const timelineSourceState=$derived(timelineSourceStates.includes('unavailable')?'unavailable':timelineSourceStates.includes('loading')?'loading':'ready');
  let timelinePreparation=$state.raw<RetainedReviewPreparation<'timeline'>|null>(null);
  const timelineController=createRetainedReviewController('timeline',(next)=>timelinePreparation=next);
  const retainedTimeline=$derived(timelinePreparation?.result??null);
  const timelineRefreshDisabled=$derived(timelinePreparation?.state==='loading');
  $effect(()=>{
    const input=casesSourceState==='loading'||bulkSessionsSourceState==='loading'?null:debtInput;
    const enabled=view==='inbox';
    untrack(()=>debtController.select(input,enabled));
  });
  $effect(()=>{
    const input=timelineSourceState==='ready'?timelineInput:null;
    const enabled=view==='timeline';
    untrack(()=>timelineController.select(input,enabled));
  });
  onDestroy(()=>{debtController.dispose();timelineController.dispose();});
  let customRuleCount=$state(0);
  let detectionRules=$state<DetectionRule[]>([]);
  let detectionRulesSourceState=$state<'loading'|'ready'|'unavailable'>('loading');
  const reviewInboxSourceState=$derived(analystReviewRequiredSourceState({
    cases:casesSourceState,
    watchlists:watchlistsSourceState,
    bulk_sessions:bulkSessionsSourceState,
    brand_profiles:brandProfilesSourceState,
    detection_rules:detectionRulesSourceState,
    website_snapshots:websiteSnapshotsSourceState,
    analyst_review_state:analystReviewStateSourceState,
  }));
  let localContextStatus=$state('');
  // Kept apart from failed reads, because reloading opens none of them.
  let closedCollections=$state.raw<readonly Readonly<{key:MonitorCollection;label:string}>[]>([]);
  const closedStatus=(keys:readonly MonitorCollection[])=>closedSectionStatus(closedCollections.filter(({key})=>keys.includes(key)).map(({label})=>label));
  const inboxClosed=$derived(closedStatus(monitorViewCollections('inbox')));
  const relationshipSummary=$derived(buildInvestigationCaseRelationships(investigationProjection));
  const relationshipClusters=$derived(buildCaseRelationshipClusters(relationshipSummary));

  let caseMessage=$state('');

  // The review inbox and the lists show the same waiting changes, so opening either one uses the look that the other took. The
  // page takes another look when the lists, decisions or names change, when a saved date passes, when the device clock is set
  // back to before the last look, and when a view opens later on.
  const WATCHLIST_LOOK_MS=300_000;
  let watchlistLooks=$state(0);
  const watchlistReviews=$derived.by(()=>{
    watchlistLooks;
    const at=Date.now(),now=new Date(at).toISOString(),names=watchBrandNames,reviewState=analystReviewStateSourceState==='ready'?analystReviewState:undefined;
    const options={reviewState,brandName:(id:string)=>names.get(id)??null};
    return{at,now,options,projection:projectWatchlistReviews(watchlists,now,options),next:nextWatchlistReviewTime(watchlists,reviewState,now)};
  });
  const waitingRows=$derived(waitingWatchlistRows(watchlists,watchlistReviews.now,watchlistReviews.options,watchlistReviews.projection));
  const watchlistReviewsShown=$derived(view==='watchlists'?watchlistsSourceState==='ready':view==='inbox'&&reviewInboxSourceState==='ready');
  $effect(()=>{
    $reviewClockChecks;
    if(watchlistReviewsShown&&reviewTimeChanged(watchlistReviews.at,watchlistReviews.next,Date.now()))untrack(()=>{watchlistLooks+=1;});
  });

  async function refreshRetainedRelationships(){relationshipsSourceState='loading';try{retainedRelationships=await loadRelationshipObservations();relationshipsSourceState='ready';}catch(cause){relationshipsSourceState='unavailable';throw cause;}}
  async function removeRetainedRelationship(record:RelationshipObservation){
    if(!confirm(`Delete the retained ${record.label.toLowerCase()} observation for ${record.domains.length} domain${record.domains.length===1?'':'s'}?`))return;
    try{
      retainedRelationships=await deleteRelationshipObservation(record);
      caseMessage=`Deleted the retained relationship observation. Source cases and watchlists were not changed.`;
    }catch(cause){
      caseMessage=cause instanceof Error?cause.message:'Could not delete the retained relationship observation.';
      // Show what is saved now, so the next confirmation is for that observation.
      if(cause instanceof LocalRecordConflictError)try{retainedRelationships=await loadRelationshipObservations();}catch{caseMessage+=' Reload to read the current observations.';}
    }
  }
  function parentDomainCaseFailureState(cause:unknown):ParentDomainCampaignSourceState{return cause instanceof BrowserLocalDataError&&cause.code==='LOCAL_DATA_FUTURE_SCHEMA'?'future_schema':'unavailable';}
  async function refreshCases() {
    const hadSnapshot = casesSourceState === 'ready';
    try {
      cases = await loadCases();
      casesSourceState = 'ready';
      parentDomainCasesSourceState = 'ready';
    } catch (cause) {
      parentDomainCasesSourceState = hadSnapshot ? 'partial' : parentDomainCaseFailureState(cause);
      if (!hadSnapshot) casesSourceState = 'unavailable';
      throw cause;
    }
  }
  function installCommittedCaseSnapshot(committedCases: CaseRecord[], sourceState: ParentDomainCampaignSourceState = 'ready') {
    cases = committedCases;
    casesSourceState = sourceState === 'ready' || sourceState === 'partial' ? 'ready' : 'unavailable';
    parentDomainCasesSourceState = sourceState;
  }
  async function reconcileCommittedCaseSnapshot(committed: { cases: CaseRecord[]; pruned: number }, success: string) {
    try {
      await refreshCases();
      caseMessage = `${success}${prunedNote(committed.pruned)}`;
    } catch {
      installCommittedCaseSnapshot(committed.cases, 'partial');
      caseMessage = `${success} The change was saved, but cases could not be reread. The complete committed case snapshot is shown locally; reload to retry the workspace read.${prunedNote(committed.pruned)}`;
    }
  }
  async function reconcileCommittedCaseMutation(committed: Awaited<ReturnType<typeof editCase>>, success: string) {
    await reconcileCommittedCaseSnapshot(committed, success);
  }

  async function openRelatedCase(record: CaseRecord, notice = '') {
    setCaseNavigationContext(record.id, `${page.url.pathname}${page.url.search}${page.url.hash}`, monitorWorkflow.title, notice);
    await goto(`/cases?case=${encodeURIComponent(record.id)}`);
  }
  function openEvidenceDebtCase(caseId:string){const record=cases.find((item)=>item.id===caseId);if(record)openRelatedCase(record);else caseMessage='That retained case is no longer available.';}

  async function openWatchlistCase(domain: string) {
    const origin = page.url.href;
    const name = selected;
    const scope = captureConsoleReferenceScope();
    const rememberReturn = async () => {
      const fallback = '/monitor?view=watchlists';
      if (!name || selected !== name || focusedDomain !== domain) return fallback;
      const token = rememberWatchlistHistoryReturn(name, domain, scope);
      if (!token) return fallback;
      const href = `${fallback}&watchlist-return=${token}`;
      // Browser Back and the explicit Case return resolve the same tab-only selection.
      appliedMonitorRouteKey = href;
      await goto(href, { replace: true, reset: false });
      return href;
    };
    if(casesForDomain(cases,domain).length>1){await rememberReturn();await goto(`/cases?domain=${encodeURIComponent(domain)}`);return;}
    let committed: Awaited<ReturnType<typeof openCase>>;
    try { committed = await openCase({ domain, source: 'monitor' }); }
    catch (cause) { message = cause instanceof Error ? cause.message : 'Could not open the case.'; return; }
    const { record, created } = committed;
    await reconcileCommittedCaseSnapshot(committed,
      `${created ? `Opened a new case for ${record.domain}.` : `Opened the existing case for ${record.domain}.`} Watchlist history remains separately attributed.`);
    if (parentDomainCasesSourceState !== 'ready') {
      message = caseMessage;
      return;
    }
    const currentScope = captureConsoleReferenceScope();
    if (page.url.href !== origin || selected !== name || focusedDomain !== domain
      || currentScope.workspaceId !== scope.workspaceId || currentScope.generation !== scope.generation) return;
    setCaseNavigationContext(record.id, await rememberReturn(), 'Watchlist history', caseMessage);
    await goto(`/cases?case=${encodeURIComponent(record.id)}`);
  }

  async function recordWebsiteClusterLead(cluster:WebsiteProfileCluster,domain:string,caseId?:string){
    // Without a Case in the loaded list this may only create one. A Case saved since then has not been seen here.
    const committed=await recordClusterLead({api:{openCase,editCase},reread:refreshCases,publish:saved=>installCommittedCaseSnapshot(saved)},cluster,domain,caseId);
    await reconcileCommittedCaseMutation(committed,`Recorded a separately typed website-profile review lead for ${domain}.`);
  }
  async function dismissEvidenceGap(item:AnalystReviewItem,reason:AnalystReviewDismissalReason){
    if(item.kind!=='evidence_gap'||!item.caseId||!item.dismissalTarget)throw new Error('That evidence-gap review is no longer available.');
    const record=cases.find((candidate)=>candidate.id===item.caseId);
    const reasonLabel=analystReviewDismissalReasonLabel(reason);
    if(!record||!reasonLabel){caseMessage='That evidence-gap review is no longer available.';throw new Error(caseMessage);}
    let committed:Awaited<ReturnType<typeof editCase>>;
    try{
      committed=await editCase(record.id,{trailEvent:{
        kind:'review',
        summary:`Dismissed the current evidence-gap review: ${reasonLabel}.`,
        target:item.dismissalTarget,
      }});
    }catch(cause){caseMessage=cause instanceof Error?cause.message:'Could not record the evidence-gap review.';throw cause;}
    await reconcileCommittedCaseMutation(
      committed,
      `Recorded the reviewed evidence-gap dismissal for ${record.domain}. The underlying evidence and assertions were not changed.`,
    );
  }
  async function recordAnalystReviewDecision(item:AnalystReviewItem,input:{disposition:AnalystReviewDisposition;rationale:string;expiresAt:string|null;reviewDueAt:string|null}){
    // Both records were saved together, so both are shown together, exactly as they were saved.
    const{reviewState,watchlists:reviewedChanges}=await saveAnalystReviewDecision(item,input,watchlists);
    if(reviewedChanges)showWatchlists(reviewedChanges);
    analystReviewState=reviewState;
    analystReviewStateSourceState='ready';
    caseMessage=`Recorded ${input.disposition.replaceAll('_',' ')} for ${item.title}. ${reviewedChanges?'These changes are also marked as reviewed in the watchlist. ':''}The retained evidence, Case disposition, score, and collection state were not changed.`;
  }
  function prunedNote(pruned:number){return pruned?` (pruned ${pruned} old evidence snapshot${pruned===1?'':'s'} to stay within storage)`:'';}

  let appliedMonitorRouteKey='';
  let watchlistFocusIds: readonly string[] = [];

  function restoreWatchlistTarget(){
    const target = watchlistFocusIds.map(id => document.getElementById(id)).find(element => element !== null);
    if (!target) return;
    watchlistFocusIds = [];
    target.scrollIntoView({block:'start'});
    target.focus({preventScroll:true});
  }

  async function applyMonitorRouteTarget(currentUrl: URL, routeKey: string, loadedWatchlists: Watchlists, watchlistState: typeof watchlistsSourceState) {
    if (routeKey === appliedMonitorRouteKey) return;
    watchlistFocusIds = [];
    const target = monitorRouteTarget(currentUrl);
    const returnId = monitorViewFromUrl(currentUrl) === 'watchlists' ? currentUrl.searchParams.get('watchlist-return') : null;
    if (target.kind !== 'watchlist' && !returnId) { appliedMonitorRouteKey = routeKey; return; }
    if (watchlistState === 'loading') return;
    appliedMonitorRouteKey = routeKey;
    scheduleOpen = false;
    const returning = returnId ? readWatchlistHistoryReturn(returnId) : null;
    const name = returnId ? returning?.name : target.kind === 'watchlist' ? target.name : undefined;
    if (watchlistState !== 'ready' || !name || !Object.hasOwn(loadedWatchlists, name)) {
      selectWatchlist('');
      missingList = watchlistState === 'ready';
      if (missingList) {
        watchlistFocusIds = ['missing-watchlist'];
        await tick();
        if (monitorRouteKey(new URL(page.url.href)) === routeKey) restoreWatchlistTarget();
      }
      return;
    }
    selectWatchlist(name, true);
    const domain = returnId ? returning?.domain : target.kind === 'watchlist' ? target.domain : undefined;
    if (domain && watchlistHistoryDomains(loadedWatchlists[name] ?? null).domains.includes(domain)) focusedDomain = domain;
    changedOnly = false;
    // A link from the review inbox opens the waiting change itself. Its history follows below.
    if (target.kind === 'watchlist' && !returnId) linkedComparison = target.shared ?? '';
    watchlistFocusIds = [...(linkedComparison ? ['watch-review-title'] : []), ...(domain && !returnId ? [`watch-review-${domain}`] : []), ...(focusedDomain ? ['domain-history-heading'] : []), 'watchlist-history'];
    await tick();
    if (monitorRouteKey(new URL(page.url.href)) !== routeKey) return;
    restoreWatchlistTarget();
  }

  $effect(()=>{
    const currentUrl=new URL(page.url.href);
    const routeKey=monitorRouteKey(currentUrl);
    const loadedWatchlists=watchlists;
    const watchlistState=watchlistsSourceState;
    untrack(()=>{void applyMonitorRouteTarget(currentUrl,routeKey,loadedWatchlists,watchlistState);});
  });

  const collectionLoader=createMonitorCollectionLoader();
  function noteUnavailableCollection(key:MonitorCollection,label:string,cause:unknown){
    if(isClosedSection(cause))closedCollections=[...closedCollections,{key,label}];
    else localContextStatus=appendUnavailableCollectionStatus(localContextStatus,label);
  }
  function loadCollection(key:MonitorCollection,work:()=>Promise<void>):Promise<void>{
    return collectionLoader.load(key,work);
  }
  function ensureWatchlists(){return loadCollection('watchlists',async()=>{try{await refresh();}catch(cause){noteUnavailableCollection('watchlists','watchlists',cause);}});}
  function ensureCases(){return loadCollection('cases',async()=>{try{await refreshCases();}catch(cause){noteUnavailableCollection('cases','cases',cause);}});}
  function ensureRelationships(){return loadCollection('relationships',async()=>{try{await refreshRetainedRelationships();}catch(cause){noteUnavailableCollection('relationships','retained relationships',cause);}});}
  function ensureBulkSessions(){return loadCollection('bulk-sessions',async()=>{try{bulkSessions=await loadBulkSessions();bulkSessionsSourceState='ready';}catch(cause){bulkSessionsSourceState='unavailable';noteUnavailableCollection('bulk-sessions','Bulk sessions',cause);}});}
  function ensureWebsiteSnapshots(){return loadCollection('website-snapshots',async()=>{try{websiteSnapshots=await loadWebsiteSnapshots();websiteSnapshotsSourceState='ready';}catch(cause){websiteSnapshotsSourceState='unavailable';noteUnavailableCollection('website-snapshots','website profiles',cause);}});}
  function ensureCampaigns(){return loadCollection('campaigns',async()=>{try{campaigns=await loadCampaigns();campaignCount=campaigns.length;campaignsSourceState='ready';}catch(cause){campaignsSourceState='unavailable';noteUnavailableCollection('campaigns','campaigns',cause);}});}
  function ensureRules(){return loadCollection('rules',async()=>{try{detectionRules=await loadDetectionRules();customRuleCount=detectionRules.length;detectionRulesSourceState='ready';}catch(cause){detectionRulesSourceState='unavailable';noteUnavailableCollection('rules','rules',cause);}});}
  function ensureProfiles(){return loadCollection('profiles',async()=>{try{brandProfiles=await loadProfiles();brandProfilesSourceState='ready';}catch(cause){brandProfilesSourceState='unavailable';noteUnavailableCollection('profiles','Brand Profiles',cause);}});}
  function ensureAnalystReviewState(){return loadCollection('analyst-review-state',async()=>{try{analystReviewState=await loadAnalystReviewState();analystReviewStateSourceState='ready';}catch(cause){analystReviewStateSourceState='unavailable';noteUnavailableCollection('analyst-review-state','analyst Review Item lifecycle',cause);}});}
  const collectionEnsurers:Record<MonitorCollection,()=>Promise<void>>={
    'analyst-review-state':ensureAnalystReviewState,
    'bulk-sessions':ensureBulkSessions,
    campaigns:ensureCampaigns,
    cases:ensureCases,
    profiles:ensureProfiles,
    relationships:ensureRelationships,
    rules:ensureRules,
    watchlists:ensureWatchlists,
    'website-snapshots':ensureWebsiteSnapshots,
  };
  async function ensureMonitorViewData(next:MonitorView){
    await Promise.all(monitorViewCollections(next).map((key)=>collectionEnsurers[key]()));
  }
  $effect(()=>{
    const selectedView=view;
    untrack(()=>{preloadMonitorView(selectedView);void ensureMonitorViewData(selectedView);});
  });
</script>

<svelte:head><title>{monitorWorkflow.title} · WHOISleuth</title></svelte:head>
<PageHeading guide={view==='relationships'?'relationships-history':view==='campaigns'?'discover':'monitor'} eyebrow={monitorWorkflow.eyebrow} title={monitorWorkflow.title} />

<MonitorViewTabs {view} counts={{
  inbox:reviewInboxSourceState==='ready'?reviewInboxCount:null,
  timeline:timelineSourceState==='ready'&&timelinePreparation?.state==='ready'?retainedTimeline?.counts.all??null:null,
  cases:casesSourceState==='ready'?cases.length:null,
  campaigns:campaignsSourceState==='ready'?campaignCount:null,
  relationships:casesSourceState==='ready'&&campaignsSourceState==='ready'&&relationshipsSourceState==='ready'?relationshipSummary.groups.length:null,
  rules:detectionRulesSourceState==='ready'?customRuleCount:null,
  watchlists:watchlistsSourceState==='ready'?names.length:null,
  certificates:certificateReviewCount,
}} countStates={{
  inbox:reviewInboxSourceState==='ready'?(reviewInboxCount===null?'loading':'ready'):reviewInboxSourceState,
  timeline:timelineSourceState!=='ready'?timelineSourceState:timelinePreparation?.state==='unavailable'?'unavailable':timelinePreparation?.state==='ready'?'ready':'loading',
  cases:casesSourceState,
  campaigns:campaignsSourceState,
  relationships:[casesSourceState,campaignsSourceState,relationshipsSourceState].includes('unavailable')?'unavailable':[casesSourceState,campaignsSourceState,relationshipsSourceState].includes('loading')?'loading':'ready',
  rules:detectionRulesSourceState,
  watchlists:watchlistsSourceState,
  certificates:[casesSourceState,brandProfilesSourceState,analystReviewStateSourceState].includes('unavailable')?'unavailable':certificateReviewCount===null?'loading':'ready',
}} preloadView={preloadMonitorView} setView={selectMonitorView} />
{#if localContextStatus}<p class="local-context-status" role="status">{localContextStatus}</p>{/if}

{#if view==='inbox'}
<div id="monitor-view-panel" class="review-inbox-panel" role="tabpanel" aria-labelledby="tab-inbox" aria-busy={reviewInboxSourceState==='loading'}>
  {#if reviewInboxSourceState==='ready'}
    <UnifiedAnalystReviewInbox {cases} {watchlists} {bulkSessions} profiles={brandProfiles} {detectionRules} {websiteSnapshots} reviewState={analystReviewState} watchlistReviews={watchlistReviews.projection} selectedSubjectKey={page.url.searchParams.get('review')??''} ondismiss={dismissEvidenceGap} onreview={recordAnalystReviewDecision} oncount={(count:number)=>reviewInboxCount=count} />
    {#if caseMessage}<p class="case-message" role="status" aria-live="polite">{caseMessage}</p>{/if}
  {:else}
    <LocalCollectionState state={reviewInboxSourceState}
      loadingTitle="Opening review inbox" loadingDetail="Reading saved evidence and review decisions for this inbox."
      title="Review inbox evidence unavailable" detail={inboxClosed
        ? `${inboxClosed} The inbox needs every section that it reviews. Available work still opens in its own view.`
        : 'Some required saved collections could not be read. Open available work in its own view, or reload to retry.'} />
  {/if}
  <!-- Keep the report control above the evidence gaps that expand asynchronously. -->
  {#if casesSourceState==='ready' && cases.length}
    <details class="monitor-reports" ontoggle={(event)=>{if(event.currentTarget.open)caseReportsOpened=true;}}>
      <summary>Case reports and follow-up tools</summary>
      {#if caseReportsOpened}
        <DeferredSurface load={()=>import('#lib/components/BrandProtectionOperationsReport.svelte')} loadingLabel="Loading operations report…" unavailableLabel="The operations report could not be loaded." props={{records:cases,sourceState:casesSourceState}} />
        <DeferredSurface load={()=>import('#lib/components/CaseDecisionQuality.svelte')} loadingLabel="Loading Case consistency audit…" unavailableLabel="The Case consistency audit could not be loaded." props={{records:cases}} />
        <DeferredSurface load={()=>import('#lib/components/CaseLifecycleReview.svelte')} loadingLabel="Loading Case follow-up…" unavailableLabel="Case follow-up could not be loaded." props={{records:cases}} />
      {/if}
    </details>
  {/if}
  {#if cases.length || bulkSessions.length || casesSourceState==='unavailable' || bulkSessionsSourceState==='unavailable'}
    <div class="retained-preparation" aria-busy={debtPreparation?.state==='loading'}>
      <div class="review-controls">
        <p role="status">{#if debtPreparation?.state==='unavailable'}{debtPreparation.error}{#if evidenceDebtReview?.evaluatedAt} Showing the review from {date(evidenceDebtReview.evaluatedAt)}.{/if}{:else if debtPreparation?.state!=='ready'}Preparing evidence gaps locally…{#if evidenceDebtReview} The previous review remains visible.{/if}{:else if evidenceDebtReview?.evaluatedAt}Reviewed {date(evidenceDebtReview.evaluatedAt)}{/if}</p>
        <button type="button" class="btn" aria-disabled={debtRefreshDisabled} onclick={()=>{if(!debtRefreshDisabled)debtController.prepare(debtInput,true);}}>{debtPreparation?.state==='unavailable'?'Retry evidence gaps':'Refresh evidence gaps'}</button>
      </div>
      {#if evidenceDebtReview}<EvidenceDebtMatrix review={evidenceDebtReview} oncase={openEvidenceDebtCase} />{/if}
    </div>
  {/if}
</div>
{/if}

{#if view==='certificates'}
<div id="monitor-view-panel" role="tabpanel" aria-labelledby="tab-certificates">
  {#if casesSourceState==='ready'&&brandProfilesSourceState==='ready'&&analystReviewStateSourceState==='ready'}
    <DeferredSurface load={()=>import('#lib/components/CertificateReviewInbox.svelte')} loadingLabel="Loading retained certificate review…" unavailableLabel="The certificate review inbox could not be loaded." props={{profiles:brandProfiles,cases,reviewState:analystReviewState,profileId:page.url.searchParams.get('profile')??'',onreview:recordAnalystReviewDecision,oncount:(count:number)=>certificateReviewCount=count}} placeholder="workspace" />
    {#if caseMessage}<p class="case-message" role="status" aria-live="polite">{caseMessage}</p>{/if}
  {:else}
    <LocalCollectionState state={casesSourceState==='loading'||brandProfilesSourceState==='loading'||analystReviewStateSourceState==='loading'?'loading':'unavailable'}
      loadingTitle="Opening certificate review" loadingDetail="Reading saved Brand Profiles, Cases and review decisions."
      title="Certificate review unavailable" detail="Readable Brand Profiles, retained Cases, and the analyst lifecycle overlay are required. Missing collections are not treated as empty certificate evidence." />
  {/if}
</div>
{/if}

{#if view==='timeline'}
<div id="monitor-view-panel" role="tabpanel" aria-labelledby="tab-timeline">
  {#if timelineSourceState==='ready'}
    <div class="retained-preparation" aria-busy={timelinePreparation?.state==='loading'}>
      <div class="review-controls">
        <p role="status">{#if timelinePreparation?.state==='unavailable'}{timelinePreparation.error}{#if retainedTimeline?.evaluatedAt} Showing the review from {date(retainedTimeline.evaluatedAt)}.{/if}{:else if timelinePreparation?.state!=='ready'}Preparing the timeline locally…{#if retainedTimeline} The previous review remains visible.{/if}{:else if retainedTimeline?.evaluatedAt}Reviewed {date(retainedTimeline.evaluatedAt)}{/if}</p>
        <button type="button" class="btn" aria-disabled={timelineRefreshDisabled} onclick={()=>{if(!timelineRefreshDisabled)timelineController.prepare(timelineInput,true);}}>{timelinePreparation?.state==='unavailable'?'Retry timeline':'Refresh timeline'}</button>
      </div>
      {#if retainedTimeline}<DeferredSurface load={()=>import('#lib/components/RetainedEvidenceTimeline.svelte')} loadingLabel="Loading retained evidence timeline…" unavailableLabel="The retained evidence timeline could not be loaded." props={{timeline:retainedTimeline}} placeholder="workspace" />{/if}
    </div>
    <DeferredSurface load={()=>import('#lib/components/RetainedChangeReview.svelte')} loadingLabel="Loading retained change review…" unavailableLabel="The retained change review could not be loaded." props={{cases,websiteSnapshots,watchlists,bulkSessions}} placeholder="workspace" />
  {:else}
    <LocalCollectionState state={timelineSourceState}
      loadingTitle="Opening retained timeline" loadingDetail="Reading saved observations and review decisions for the timeline."
      title="Retained timeline unavailable" detail={`The combined timeline requires readable Cases, watchlists, saved Bulk sessions, relationship observations, website snapshots, and analyst review decisions. No empty history is inferred while any required collection is unavailable. ${closedStatus(monitorViewCollections('timeline'))}`} />
  {/if}
</div>
{/if}

{#if view==='campaigns'}
<div id="monitor-view-panel" role="tabpanel" aria-labelledby="tab-campaigns">
  {#if campaignsSourceState==='ready'}
    <DeferredSurface load={()=>import('#lib/components/CampaignManager.svelte')} loadingLabel="Loading campaign workspace…" unavailableLabel="The campaign workspace could not be loaded." props={{records:cases,profiles:brandProfiles,relationshipSummary,cohortSourceStates:{cases:casesSourceState,profiles:brandProfilesSourceState,relationships:relationshipsSourceState},parentDomainSourceState:parentDomainCasesSourceState,initialCampaigns:campaigns,focusId:page.url.searchParams.get('campaign')||'',onselect:openRelatedCase,oncount:(count:number)=>campaignCount=count,onchange:(nextCampaigns:CampaignRecord[])=>campaigns=nextCampaigns}} placeholder="workspace" />
  {:else}
    <LocalCollectionState state={campaignsSourceState}
      loadingTitle="Opening saved campaigns" loadingDetail="Reading campaign records from this workspace."
      title="Campaigns unavailable" detail={closedStatus(['campaigns'])
        || 'The saved campaign collection could not be read, so its count and mutation controls remain unavailable. Reload to retry without treating the collection as empty.'} />
  {/if}
</div>
{/if}

{#if view==='relationships'}
<div id="monitor-view-panel" role="tabpanel" aria-labelledby="tab-relationships">
  <DeferredSurface load={()=>import('#lib/components/RetainedEvidenceGallery.svelte')} loadingLabel="Loading retained evidence gallery…" unavailableLabel="The retained gallery could not be displayed. Saved evidence has not changed." props={{summary:websiteProfileClusters,cases,profilesState:websiteSnapshotsSourceState,casesState:casesSourceState,onpin:casesSourceState==='ready'?recordWebsiteClusterLead:null}} placeholder="workspace" />
  {#if relationshipsSourceState==='ready'}
    <DeferredSurface load={()=>import('#lib/components/RetainedRelationshipObservations.svelte')} loadingLabel="Loading retained relationship observations…" unavailableLabel="Retained relationship observations could not be loaded." props={{records:retainedRelationships,focusId:page.url.searchParams.get('observation')||'',ondelete:removeRetainedRelationship}} />
  {:else}
    <LocalCollectionState state={relationshipsSourceState}
      loadingTitle="Opening saved relationships" loadingDetail="Reading retained relationship observations from this workspace."
      title="Retained relationships unavailable" detail="Retained relationship observations could not be read, so their count and deletion controls remain unavailable." />
  {/if}
  {#if casesSourceState==='ready'}
    {#if campaignsSourceState==='ready'&&relationshipsSourceState==='ready'}
      <DeferredSurface load={()=>import('#lib/components/CaseRelationshipClusters.svelte')} loadingLabel="Loading Case relationship clusters…" unavailableLabel="Case relationship clusters could not be loaded." props={{summary:relationshipClusters}} />
    {:else}
      <LocalCollectionState state={campaignsSourceState==='loading'||relationshipsSourceState==='loading'?'loading':'unavailable'}
        loadingTitle="Completing relationship context" loadingDetail="Reading campaigns and saved relationships; readable Case evidence remains below."
        title="Some relationship sources are unavailable" detail="Case evidence remains below. Campaigns or saved relationships could not be loaded, so combined totals are unavailable." />
    {/if}
    <DeferredSurface load={()=>import('#lib/components/CaseRelationshipWorkspace.svelte')} loadingLabel="Loading Case relationship workspace…" unavailableLabel="The Case relationship workspace could not be loaded. Retained Cases remain available in the Cases view." props={{records:cases,summary:relationshipSummary,onselect:openRelatedCase}} placeholder="workspace" />
  {:else}
    <LocalCollectionState state={casesSourceState}
      loadingTitle="Opening Case relationships" loadingDetail="Reading saved Cases for this relationship review."
      title="Case relationships unavailable" detail={`${closedStatus(['cases']) || 'Load saved Cases to see relationships between them.'} Available website profiles and saved relationships are shown above.`} />
  {/if}
</div>
{/if}

{#if view==='rules'}
<div id="monitor-view-panel" role="tabpanel" aria-labelledby="tab-rules">
  {#if detectionRulesSourceState==='ready'}
    <DeferredSurface load={()=>import('#lib/components/DetectionRuleManager.svelte')} loadingLabel="Loading detection-rule workspace…" unavailableLabel="The detection-rule workspace could not be loaded." props={{records:cases,caseSourceState:casesSourceState,initialRules:detectionRules,onselect:openRelatedCase,oncount:(count:number)=>customRuleCount=count,onchange:(nextRules:DetectionRule[])=>detectionRules=nextRules}} placeholder="workspace" />
  {:else}
    <LocalCollectionState state={detectionRulesSourceState}
      loadingTitle="Opening custom rules" loadingDetail="Reading saved detection rules from this workspace."
      title="Custom rules unavailable" detail="The saved rule collection could not be read, so its count and mutation controls remain unavailable. No empty rule collection is inferred." />
  {/if}
</div>
{/if}

{#if view==='watchlists'}
<div id="monitor-view-panel" role="tabpanel" aria-labelledby="tab-watchlists" aria-busy={watchlistsRefreshing}>
  <div class="workspace-view-nav watch-modes section-strip" {@attach sectionStrip} role="group" aria-label="Watchlist workspace">
    <button type="button" aria-pressed={!scheduleOpen} onclick={()=>scheduleOpen=false}>Local lists</button>
    <button type="button" aria-pressed={scheduleOpen} onclick={()=>{scheduleVisited=true;scheduleOpen=true}}>Scheduled checks</button>
  </div>
  <div hidden={scheduleOpen}>
  {#if watchlistsSourceState==='ready'}
    {#if missingList}<p id="missing-watchlist" role="status" tabindex="-1">The linked list is not available in this workspace. Choose a local list.</p>{/if}
    {#if watchlistsRefreshing}<p class="refresh-status" role="status" aria-live="polite">Refreshing watchlists while the last readable snapshot remains available.</p>{/if}
    <DeferredSurface load={()=>import('#lib/components/WatchlistWorkspace.svelte')} loadingLabel="Loading watchlist workspace…" unavailableLabel="The watchlist workspace could not be loaded." onready={restoreWatchlistTarget} props={{watchlists,caseCoverage:{load:ensureCases,state:parentDomainCasesSourceState==='partial'?'unavailable':casesSourceState,records:cases},storage:watchlistStorage,refreshing:watchlistsRefreshing,names,entry,selected,setSelected:selectWatchlist,focusedDomain,setFocusedDomain:(value:string)=>focusedDomain=value,changedOnly,setChangedOnly:(value:boolean)=>changedOnly=value,message,downloadWatchlists,importFile,clearAll,rescan,remove,brandNames:watchBrandNames,review:waitingRows,linked:watchlistLinked,comparison:linkedComparison,onreviewed:showWatchlists,openCase:openWatchlistCase,formatDate:date}} placeholder="workspace" />
    <DeferredSurface load={()=>import('#lib/components/MonitorActivity.svelte')} loadingLabel="Loading watchlist activity…" unavailableLabel="Watchlist activity could not be loaded." props={{events:watchlistActivity}} />
  {:else}
    <LocalCollectionState state={watchlistsSourceState}
      loadingTitle="Opening saved watchlists" loadingDetail="Reading watchlists and their retained history from this workspace."
      title="Watchlists unavailable" detail={watchlistsNewer
        ? 'A newer version saved the watchlists in this workspace, so they stay closed here. Their number and changes are not shown, and nothing was changed. Open the workspace with that version to use them.'
        : `Saved watchlists could not be read, so their count, empty state, imports, and local mutations remain unavailable. ${unavailableNextStep(['watchlists'], () => 'Reload to retry without overwriting unknown saved work.')}`} />
  {/if}
  </div>
  <div hidden={!scheduleOpen}>
    {#if scheduleVisited}
  <DeferredSurface load={()=>import('#lib/components/HostedWatchlistManager.svelte')} loadingLabel="Loading hosted watchlist controls…" unavailableLabel="Hosted watchlist controls could not be loaded." props={{capability:scheduledCapability,localWatchlists:watchlists,localNames:names,localSourceState:watchlistsSourceState,restoreHosted:restoreHostedWatchlist,formatDate:date}} />
    {/if}
  </div>
</div>
{/if}

<style>
  /* Keep the footer beyond the changing queue while saved work is admitted. */
  @media screen{.review-inbox-panel{min-block-size:max(12rem,calc(100svh - 16rem))}}
  .review-controls{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin:12px 0}
  .review-controls p{flex:1 1 220px;min-width:0;margin:0;color:var(--muted);font-size:var(--text-xs);overflow-wrap:anywhere}
  .review-controls .btn{max-width:100%}
  .review-controls .btn[aria-disabled='true']{cursor:not-allowed;opacity:.45}
  .monitor-reports{margin-top:20px;border-top:1px solid var(--border)}
  .monitor-reports>summary{padding:14px 0;cursor:pointer;font:650 var(--text-sm) var(--font-heading)}
  .case-message{margin:12px 2px;color:var(--accent);font-size:var(--text-sm)}
  .refresh-status{margin:10px 2px;color:var(--muted);font-size:var(--text-xs)}
  .local-context-status{margin:12px 2px;color:var(--amber);font-size:var(--text-sm)}
</style>
