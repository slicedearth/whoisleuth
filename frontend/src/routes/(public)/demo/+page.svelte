<script lang="ts">
  import { sectionStrip } from '#lib/section-strip.ts';
  import HostnameSubstitution from '#lib/components/HostnameSubstitution.svelte';
  import IntelligenceIcon from '#lib/components/IntelligenceIcon.svelte';
  import DomainReading from '#lib/components/DomainReading.svelte';
  import InvestigationSketch from '#lib/components/InvestigationSketch.svelte';
  import { downloadLocalFile } from '#lib/download-local-file.ts';
  import { onDestroy, onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import type { CasePracticeScenario } from '#lib/analysis/case-practice.ts';
  import { evidenceTime } from '#lib/analysis/evidence-time.ts';
  import PublicConsoleCta from '#lib/components/PublicConsoleCta.svelte';
  import PublicDemoDecision from '#lib/components/PublicDemoDecision.svelte';
  import PublicSeo from '#lib/components/PublicSeo.svelte';
  import DeferredSurface from '#lib/components/DeferredSurface.svelte';
  import { preloadBestEffort } from '#lib/idle-preload.ts';
  import {
    DEFERRED_MODULE_RECOVERY_DETAIL,
    loadDeferredModule,
    reloadDeferredModulePage,
  } from '#lib/deferred-module.ts';
  import {
    createSyntheticDemoState, startSyntheticDemoScenario, type SyntheticDemoScenario, MAX_SYNTHETIC_DEMO_NOTE_LENGTH,
    normalizeSyntheticDemoState, parseSyntheticDemoState, SYNTHETIC_DEMO_CANDIDATES, SYNTHETIC_DEMO_PROFILE,
    SYNTHETIC_DEMO_STAGES, SYNTHETIC_DEMO_STORAGE_KEY,
    syntheticDemoCandidate, syntheticDemoLookupView, syntheticDemoRelationshipGroups, syntheticDemoStage,
  } from '#lib/analysis/demo-model-core.ts';

  const demoScope = 'Try an investigation with fictional evidence. No sign-in needed. The demo doesn’t contact any of the sites in the examples. Walkthrough progress stays in this tab.';
  let tabStorageAvailable = $state(true);
  type View='dashboard'|'brands'|'discover'|'bulk'|'lookup'|'monitor';
  type CandidateFilter='all'|'high'|'related';
  type DemoVisualView='evidence'|'relationships'|'timeline';
  type LookupFamily='registration'|'web'|'relationships'|'quality'|'case'|null;
  type BrandsStageModule=typeof import('#lib/components/demo-stages/brands.ts');
  type BulkStageModule=typeof import('#lib/components/demo-stages/bulk.ts');
  type LookupStageModule=typeof import('#lib/components/demo-stages/lookup.ts');
  type MonitorStageModule=typeof import('#lib/components/demo-stages/monitor.ts');

  let demoState:ReturnType<typeof createSyntheticDemoState>=$state(createSyntheticDemoState());
  let view=$state<View>('dashboard');
  // Practice answers belong to the current screen, never the stored walkthrough or its report.
  let independent = $state(false);
  let revealed = $state(false);
  const showReading = $derived(!independent || revealed);
  function chooseMode(value: boolean) {
    if (value === independent) return;
    independent = value;
    revealed = false;
    lookupFamily = null;
    lookupCueOrigin = null;
    candidateFilter = 'all';
  }
  function revealReading(value: boolean) {
    revealed = value;
    if (!value) {
      lookupFamily = null;
      lookupCueOrigin = null;
      candidateFilter = 'all';
    }
  }
  let message=$state('');
  let practiceOpen=$state(false);
  let practiceStarted=$state(false);
  let practiceGeneration=$state(0);
  let practiceRequested=$state<string|null>(null);
  function preloadCasePractice(){preloadBestEffort(()=>import('#lib/components/CasePractice.svelte'));}
  async function jumpToPractice(){
    practiceStarted=true;practiceOpen=true;
    await tick();
    document.querySelector<HTMLElement>('#case-practice > summary')?.focus({preventScroll:true});
  }
  $effect(()=>{
    if(page.url.hash==='#case-practice'){
      practiceRequested=page.url.searchParams.get('practice')?.slice(0,65)??null;
      practiceOpen=true;practiceStarted=true;
    }
  });
  let candidateFilter=$state<CandidateFilter>('all');
  let relatedDomains=$state<string[]>([]);
  let demoVisualView=$state<DemoVisualView>('evidence');
  let lookupFamily=$state<LookupFamily>(null);
  let lookupCueOrigin=$state<HTMLAnchorElement|null>(null);
  let demoWorkspace=$state<HTMLElement|null>(null);
  let stepsOpen=$state(false);
  let heldWorkspaceHeight=$state(0);
  let stageTransitioning=$state(false);
  let stageTransitionId=0;
  let discoverPreviewReady=$state(false);
  let releaseWorkspaceHeightTimer:ReturnType<typeof setTimeout>|null=null;
  let releaseWorkspaceHeightListener:(()=>void)|null=null;
  let loadedStages=$state<View[]>([]);
  let failedStages=$state<View[]>([]);
  const pendingStages=new Map<View,Promise<void>>();
  const stageGenerations=new Map<View,number>();
  const moduleController=new AbortController();
  let active=true;
  let BrandProfileListView=$state<BrandsStageModule['BrandProfileList']|null>(null);
  let BulkRelationshipsView=$state<BulkStageModule['BulkRelationships']|null>(null);
  let EvidenceTopologyView=$state<LookupStageModule['EvidenceTopology']|null>(null);
  let topologyGeometry=$state<LookupStageModule['projectEvidenceTopology']|null>(null);
  let coverGeometry=$state<{width:number;height:number;target:{x:number;y:number};sources:Array<{x:number;y:number}>}|null>(null);
  let EvidenceTimelineView=$state<MonitorStageModule['EvidenceTimeline']|null>(null);
  let RetainedEvidenceTimelineView=$state<MonitorStageModule['RetainedEvidenceTimeline']|null>(null);
  let buildRetainedTimeline=$state<MonitorStageModule['buildRetainedEvidenceTimeline']|null>(null);
  let buildSyntheticDemoExportView=$state<MonitorStageModule['buildSyntheticDemoExport']|null>(null);
  let syntheticDemoCaseRecordView=$state<MonitorStageModule['syntheticDemoCaseRecord']|null>(null);
  let syntheticDemoTimelineView=$state<MonitorStageModule['syntheticDemoTimeline']|null>(null);
  let LookupLifecycleView=$state<LookupStageModule['LookupLifecycle']|null>(null);
  let LookupAcquisitionReviewView=$state<LookupStageModule['LookupAcquisitionReview']|null>(null);
  let LookupAssessmentView=$state<LookupStageModule['LookupAssessment']|null>(null);
  let LookupCollectionTimingView=$state<LookupStageModule['LookupCollectionTiming']|null>(null);
  let LookupEvidenceScopeView=$state<LookupStageModule['LookupEvidenceScope']|null>(null);
  let syntheticScope=$state<LookupStageModule['syntheticDemoEvidenceScope']|null>(null);
  let LookupDnsEvidenceView=$state<LookupStageModule['LookupDnsEvidence']|null>(null);
  let LookupFamilySummaryView=$state<LookupStageModule['LookupFamilySummary']|null>(null);
  let LookupHttpEvidenceView=$state<LookupStageModule['LookupHttpEvidence']|null>(null);
  let LookupNetworkContextView=$state<LookupStageModule['LookupNetworkContext']|null>(null);
  let LookupRegistrySourcesView=$state<LookupStageModule['LookupRegistrySources']|null>(null);
  let LookupTlsEvidenceView=$state<LookupStageModule['LookupTlsEvidence']|null>(null);
  const demoVisualTabs:readonly DemoVisualView[]=['evidence','relationships','timeline'];
  let exampleIds=$state<string[]>([]);
  let exampleView = $state<'overview' | 'sources' | 'timeline'>('overview');
  $effect(() => {
    exampleIds=page.url.searchParams.getAll('example');
    const views = page.url.searchParams.getAll('view');
    exampleView = views.length === 1 && (views[0] === 'sources' || views[0] === 'timeline') ? views[0] : 'overview';
    exampleHandled=false;
  });
  const example=$derived(exampleIds.length===1 ? syntheticDemoCandidate(exampleIds[0] ?? '') : null);
  let exampleHandled=$state(false);
  const lookalike = syntheticDemoCandidate('character-edit');
  const selected=$derived(syntheticDemoCandidate(demoState.selectedCandidateId));
  const selectedRiskBand=$derived(selected?(selected.risk>=70?'Elevated review priority':selected.risk>=40?'Review priority':'Lower triage band'):'');
  const candidates=$derived(candidateFilter==='high'
    ?SYNTHETIC_DEMO_CANDIDATES.filter((candidate)=>candidate.risk>=70)
    :candidateFilter==='related'
      ?SYNTHETIC_DEMO_CANDIDATES.filter((candidate)=>relatedDomains.includes(candidate.domain))
      :SYNTHETIC_DEMO_CANDIDATES);
  const lookupView=$derived(selected?syntheticDemoLookupView(selected.id):null);
  const lookupObservationTime=$derived(evidenceTime(selected?.observations[0]?.capturedAt));
  const registryObservationTime=$derived(evidenceTime(lookupView?.registry.insights.publications.find(source=>source.source==='registry_rdap')?.observedAt));
  const lookupScope=$derived(selected&&syntheticScope?syntheticScope(selected.id):null);

  function demoVisualTabKeydown(event:KeyboardEvent){
    const current=demoVisualTabs.indexOf(demoVisualView);let index=-1;
    if(event.key==='ArrowRight')index=(current+1)%demoVisualTabs.length;
    else if(event.key==='ArrowLeft')index=(current+demoVisualTabs.length-1)%demoVisualTabs.length;
    else if(event.key==='Home')index=0;
    else if(event.key==='End')index=demoVisualTabs.length-1;
    const next=demoVisualTabs[index];if(!next)return;
    event.preventDefault();demoVisualView=next;
    const tablist=(event.currentTarget as HTMLButtonElement).closest('[role="tablist"]');
    requestAnimationFrame(()=>tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus());
  }
  const caseRecord=$derived(syntheticDemoCaseRecordView?.(demoState)??null);
  const retainedTimeline=$derived(caseRecord&&buildRetainedTimeline?buildRetainedTimeline({cases:[caseRecord],now:caseRecord.updatedAt}):null);
  const lookupTopologyNodes=$derived(selected&&lookupView?[
    {id:'registry',label:'Registry',detail:selected.evidence.registry.status,status:lookupView.registry.registrationTrace.registry==='complete'?'success':'unavailable',href:'#demo-family-registration',side:'left' as const,glyph:'R',family:'registry' as const},
    {id:'dns',label:'DNS',detail:lookupView.dns.status,status:lookupView.dns.status,href:'#demo-family-web',side:'left' as const,glyph:'D',family:'network' as const},
    {id:'network',label:'Network',detail:lookupView.network.status,status:lookupView.network.status,href:'#demo-family-web',side:'left' as const,glyph:'N',family:'network' as const},
    {id:'http',label:'HTTP',detail:lookupView.http.status,status:lookupView.http.status,href:'#demo-family-web',side:'right' as const,glyph:'H',family:'web' as const},
    {id:'tls',label:'TLS',detail:lookupView.tls.status,status:lookupView.tls.status,href:'#demo-family-web',side:'right' as const,glyph:'T',family:'web' as const},
    {id:'sslbl',label:'Certificate warning data',detail:lookupView.tls.complete?'Historical list: no match, inconclusive':'No certificate to check',status:lookupView.tls.complete?'stale':'skipped',href:'#demo-family-web',side:'right' as const,glyph:'C',family:'web' as const},
    {id:'structured-identity',label:'Structured identity',detail:lookupView.structuredIdentity.status,status:lookupView.structuredIdentity.status,href:'#demo-family-web',side:'right' as const,glyph:'SI',family:'web' as const},
    {id:'technology',label:'Technology',detail:lookupView.technology.status,status:lookupView.technology.status,href:'#demo-family-web',side:'right' as const,glyph:'W',provenance:'derived' as const},
    ...(showReading ? [{id:'assessment',label:'Assessment',detail:selectedRiskBand,status:'warning',href:'#demo-assessment',side:'right' as const,glyph:'A',provenance:'derived' as const}] : []),
  ]:[]);
  const lookupEvidenceCheckNodes=$derived(lookupTopologyNodes.filter((node)=>node.id!=='assessment'));
  $effect(()=>{if(view!=='lookup'||lookupFamily!=='relationships'||demoVisualView!=='evidence')coverGeometry=null;});
  function previewSourceCover(){
    if(!selected||!topologyGeometry)return;
    const geometry=topologyGeometry({label:selected.domain},lookupEvidenceCheckNodes);
    coverGeometry={width:geometry.width,height:geometry.height,
      target:{x:geometry.target.x+geometry.target.width/2,y:geometry.target.y+geometry.target.height/2},
      sources:geometry.nodes.map(node=>({x:node.x+node.width/2,y:node.y+node.height/2}))};
  }
  const lookupCompleteEvidenceCount=$derived(lookupEvidenceCheckNodes.filter((node)=>String(node.status).toLowerCase()==='success').length);
  const lookupLimitedEvidenceCount=$derived(lookupEvidenceCheckNodes.length-lookupCompleteEvidenceCount);
  const lookupLifecycleEvents=$derived(selected?[
    {id:'registration',label:'Registered',date:selected.evidence.registry.registeredAt==='Not observed'?null:selected.evidence.registry.registeredAt,detail:selected.evidence.registry.source,kind:'registry' as const},
    {id:'certificate-first-observed',label:'First certificate log entry',date:selected.provenance.firstObservedAt,detail:selected.provenance.source,kind:'certificate' as const},
    {id:'lookup-recorded',label:'Lookup recorded',date:selected.observations[0]?.capturedAt??null,detail:'Combined Lookup',kind:'observation' as const},
  ].filter(event=>event.date!==null):[]);
  const monitorTimeline=$derived(selected&&syntheticDemoTimelineView?syntheticDemoTimelineView(selected.id,demoState.followUpReady):[]);
  const relationshipGroups=$derived(syntheticDemoRelationshipGroups());
  const currentStageIndex=$derived(Math.max(0,SYNTHETIC_DEMO_STAGES.findIndex((stage)=>stage.id===view)));
  const stageDescriptions:Record<View,string>={
    dashboard:'Choose where to start.',
    brands:'Check the official name and domains.',
    discover:'See where each candidate name came from.',
    bulk:'Compare the names and choose one to investigate.',
    lookup:'Check what each source says about the name.',
    monitor:'See what stayed the same and what changed.',
  };

  function stageRequiresModule(target:View){
    return target==='brands'||target==='bulk'||target==='lookup'||target==='monitor';
  }
  async function loadStageModule(target:View){
    if(target==='brands'){
      const module=await loadDeferredModule(()=>import('#lib/components/demo-stages/brands.ts'),{signal:moduleController.signal});
      BrandProfileListView=module.BrandProfileList;
      return;
    }
    if(target==='bulk'){
      const module=await loadDeferredModule(()=>import('#lib/components/demo-stages/bulk.ts'),{signal:moduleController.signal});
      BulkRelationshipsView=module.BulkRelationships;
      return;
    }
    if(target==='lookup'){
      const module=await loadDeferredModule(()=>import('#lib/components/demo-stages/lookup.ts'),{signal:moduleController.signal});
      EvidenceTopologyView=module.EvidenceTopology;
      topologyGeometry=module.projectEvidenceTopology;
      LookupLifecycleView=module.LookupLifecycle;
      LookupAcquisitionReviewView=module.LookupAcquisitionReview;
      LookupAssessmentView=module.LookupAssessment;
      LookupCollectionTimingView=module.LookupCollectionTiming;
      LookupEvidenceScopeView=module.LookupEvidenceScope;
      syntheticScope=module.syntheticDemoEvidenceScope;
      LookupDnsEvidenceView=module.LookupDnsEvidence;
      LookupFamilySummaryView=module.LookupFamilySummary;
      LookupHttpEvidenceView=module.LookupHttpEvidence;
      LookupNetworkContextView=module.LookupNetworkContext;
      LookupRegistrySourcesView=module.LookupRegistrySources;
      LookupTlsEvidenceView=module.LookupTlsEvidence;
      return;
    }
    if(target==='monitor'){
      const module=await loadDeferredModule(()=>import('#lib/components/demo-stages/monitor.ts'),{signal:moduleController.signal});
      EvidenceTimelineView=module.EvidenceTimeline;
      RetainedEvidenceTimelineView=module.RetainedEvidenceTimeline;
      buildRetainedTimeline=module.buildRetainedEvidenceTimeline;
      buildSyntheticDemoExportView=module.buildSyntheticDemoExport;
      syntheticDemoCaseRecordView=module.syntheticDemoCaseRecord;
      syntheticDemoTimelineView=module.syntheticDemoTimeline;
    }
  }
  function ensureStage(target:View):Promise<void>{
    if(!stageRequiresModule(target)||loadedStages.includes(target))return Promise.resolve();
    const pending=pendingStages.get(target);
    if(pending)return pending;
    const generation=(stageGenerations.get(target)??0)+1;
    stageGenerations.set(target,generation);
    failedStages=failedStages.filter((stage)=>stage!==target);
    let request:Promise<void>;
    request=loadStageModule(target)
      .then(()=>{if(active&&stageGenerations.get(target)===generation)loadedStages=[...loadedStages,target];})
      .catch(()=>{if(active&&stageGenerations.get(target)===generation)failedStages=[...failedStages.filter((stage)=>stage!==target),target];})
      .finally(()=>{if(pendingStages.get(target)===request)pendingStages.delete(target);});
    pendingStages.set(target,request);
    return request;
  }

  onMount(()=>{
    let stored:string|null;
    try{stored=sessionStorage.getItem(SYNTHETIC_DEMO_STORAGE_KEY);}catch{tabStorageAvailable=false;demoState=createSyntheticDemoState();message='Tab storage is unavailable. Demo progress will last only until this page closes.';return;}
    if(!stored)return;
    const parsed=parseSyntheticDemoState(stored);
    if(parsed){
      demoState=parsed;
      view=syntheticDemoStage(demoState) as View;
        void ensureStage(view);
    }
    else{
      demoState=createSyntheticDemoState();view='dashboard';
      try{sessionStorage.removeItem(SYNTHETIC_DEMO_STORAGE_KEY);message='Stored demo progress was invalid or unsupported and has been reset.';}catch{message='Stored demo progress was invalid and could not be cleared. Closing this tab will remove it.';}
    }
  });

  function available(target:View){
    return target==='dashboard'
      ||(target==='brands'&&demoState.started)
      ||(target==='discover'&&demoState.profileReady)
      ||(target==='bulk'&&demoState.candidatesReady)
      ||(target==='lookup'&&Boolean(demoState.selectedCandidateId))
      ||(target==='monitor'&&demoState.caseReady);
  }
  function stageStatus(target:View){
    if(view===target)return 'Current';
    if(available(target))return 'Available';
    return 'Upcoming';
  }
  function stageName(label:string){return label.replace(/^\d+\.\s*/u,'');}
  function save(patch:Record<string,unknown>,successMessage?:string){
    demoState=normalizeSyntheticDemoState({...demoState,...patch});
    try{
      sessionStorage.setItem(SYNTHETIC_DEMO_STORAGE_KEY,JSON.stringify(demoState));
      if(successMessage!==undefined || !tabStorageAvailable)message=successMessage??'';
      tabStorageAvailable=true;
    }catch{
      tabStorageAvailable=false;
      message='Progress updated in memory, but tab storage is unavailable. Recent changes may be lost on reload.';
    }
  }
  function clearWorkspaceRelease(){
    if(releaseWorkspaceHeightTimer!==null){clearTimeout(releaseWorkspaceHeightTimer);releaseWorkspaceHeightTimer=null;}
    if(releaseWorkspaceHeightListener!==null){window.removeEventListener('scrollend',releaseWorkspaceHeightListener);releaseWorkspaceHeightListener=null;}
  }
  function releaseWorkspaceHeight(){clearWorkspaceRelease();heldWorkspaceHeight=0;stageTransitioning=false;}
  function reduceMotion() {
    return document.documentElement.dataset.effects === 'minimal' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  async function goToStage(target:View, destination?:'demo-visual-tab-evidence'|'demo-checks-title'){
    if(target!=='lookup')lookupCueOrigin=null;
    if(!available(target)||stageTransitioning)return;
    const transitionId=++stageTransitionId;
    const focusOrigin=document.activeElement;
    if(target!==view){
      coverGeometry=null;
      revealed=false;
      if(independent)candidateFilter='all';
    }
    clearWorkspaceRelease();
    stageTransitioning=true;
    heldWorkspaceHeight=Math.ceil(demoWorkspace?.getBoundingClientRect().height??0);
    stepsOpen=false;
    view=target;
    await tick();
    if(!active)return;
    await ensureStage(target);
    if(!active)return;
    await tick();
    if(!active)return;
    await new Promise<void>((resolve)=>requestAnimationFrame(()=>resolve()));
    if(!active||transitionId!==stageTransitionId)return;
    // A deferred panel must not pull focus away from a newer interaction.
    const currentFocus=document.activeElement;
    if(stepsOpen||(currentFocus&&currentFocus!==document.body&&currentFocus!==focusOrigin)){
      releaseWorkspaceHeight();
      // Replacing the loading panel can scroll a focused control out of view.
      if(currentFocus?.matches(':focus-visible'))currentFocus.scrollIntoView({block:'nearest',behavior:'instant'});
      return;
    }
    const detail=destination ? demoWorkspace?.querySelector<HTMLElement>('#'+destination) : null;
    (detail ?? demoWorkspace?.querySelector<HTMLElement>('[data-stage-heading]'))?.focus({preventScroll:true});
    const reducedMotion=reduceMotion();
    const anchor=detail ?? demoWorkspace;
    const anchorTop=anchor?.getBoundingClientRect().top??0;
    const margin=anchor?Number.parseFloat(getComputedStyle(anchor).scrollMarginTop)||0:0;
    const headerSpace = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const needsScroll = Boolean(anchor) && Math.abs(anchorTop - headerSpace - margin) > 1;
    if(!reducedMotion&&needsScroll){
      releaseWorkspaceHeightListener=releaseWorkspaceHeight;
      window.addEventListener('scrollend',releaseWorkspaceHeightListener,{once:true});
      releaseWorkspaceHeightTimer=setTimeout(releaseWorkspaceHeight,1400);
    }
    anchor?.scrollIntoView({block:'start',behavior:reducedMotion?'auto':'smooth'});
    if(reducedMotion||!needsScroll)releaseWorkspaceHeight();
  }
  function start(scenario:SyntheticDemoScenario, candidateId?:string){
    revealed=false;
    exampleHandled=true;
    coverGeometry=null;
    // The homepage timeline compares retained checks, not domain lifecycle dates.
    const timeline = candidateId && exampleView === 'timeline';
    const sources = candidateId && exampleView === 'sources';
    const next={...startSyntheticDemoScenario(scenario),...(candidateId ? {selectedCandidateId:candidateId} : {}), ...(timeline ? { followUpReady:true } : {})};
    save({...next},'Scenario started.');
    discoverPreviewReady=false;candidateFilter='all';relatedDomains=[];demoVisualView='evidence';lookupFamily=sources?'relationships':null;lookupCueOrigin=null;
    void goToStage(syntheticDemoStage(next),timeline?'demo-checks-title':sources?'demo-visual-tab-evidence':undefined);
  }
  function loadProfile(){save({profileReady:true},'Profile loaded.');void goToStage('discover');}
  function generate(){discoverPreviewReady=true;message='Three candidates loaded.';}
  function handoffCandidates(){save({candidatesReady:true},'Three candidates opened in Bulk.');void goToStage('bulk');}
  function inspect(id:string){coverGeometry=null;save({selectedCandidateId:id,caseReady:false,caseStatus:'new',note:'',followUpReady:false},'Evidence opened.');demoVisualView='evidence';lookupFamily=null;lookupCueOrigin=null;void goToStage('lookup');}
  function openCase(){save({caseReady:true},'Case opened for this tab.');void goToStage('monitor');}
  async function loadFollowUp(){
    save({followUpReady:true,caseStatus:'monitoring'},'Later observation loaded.');
    if (independent) {
      await tick();
      demoWorkspace?.querySelector<HTMLInputElement>('.decision input')?.focus();
    }
  }
  function loadRelated(domains:string[]){relatedDomains=[...domains];candidateFilter='related';message=`Focused ${domains.length} related domains.`;}
  function updateCase(patch:Record<string,unknown>,announce=true){save(patch,announce?'Case updated.':undefined);}
  function shortDate(value:string|null){return value?value.slice(0,10):'Not observed';}
  function formatDate(value:string){return value.slice(0,10);}
  function displayChangeValue(value:unknown){
    if(value===null||value===undefined||value==='')return 'Not observed';
    if(typeof value==='boolean')return value?'Observed':'Not observed';
    if(Array.isArray(value)){
      const rendered=value.slice(0,8).map((entry)=>{
        if(!entry||typeof entry!=='object')return String(entry);
        const record=entry as Record<string,unknown>;
        const label=typeof record.label==='string'?record.label:'Structured value';
        return typeof record.points==='number'?label+' (+'+record.points+')':label;
      }).join(', ');
      return rendered||'None';
    }
    if(typeof value==='object')return 'Structured evidence changed';
    return String(value).replaceAll('_',' ').slice(0,300);
  }
  function reset(){independent=false;revealed=false;stepsOpen=false;coverGeometry=null;clearWorkspaceRelease();stageTransitioning=false;demoState=createSyntheticDemoState();discoverPreviewReady=false;candidateFilter='all';relatedDomains=[];demoVisualView='evidence';lookupFamily=null;try{sessionStorage.removeItem(SYNTHETIC_DEMO_STORAGE_KEY);message='Fictional demo reset.';}catch{message='Demo reset in memory, but tab storage could not be cleared. Closing this tab will remove its demo state.';}void goToStage('dashboard');}
  function showLookupFamily(family:Exclude<LookupFamily,null>){lookupCueOrigin=null;lookupFamily=family;}
  function hideLookupFamily(family:Exclude<LookupFamily,null>){if(lookupFamily===family){lookupCueOrigin=null;lookupFamily=null;}}
  async function navigateLookupEvidence(href:string,origin:HTMLAnchorElement|null=null){
    const families:Readonly<Record<string,LookupFamily>>={
      '#demo-assessment':null,
      '#demo-family-registration':'registration',
      '#demo-family-web':'web',
      '#demo-evidence-registry':'registration',
      '#demo-evidence-page':'web',
      '#demo-source-quality':'quality',
    };
    const family=families[href];
    if(family===undefined)return;
    lookupCueOrigin=origin;
    lookupFamily=family;
    await tick();
    if(view!=='lookup'||lookupFamily!==family||lookupCueOrigin!==origin)return;
    const target=document.querySelector<HTMLElement>(href);
    target?.querySelector<HTMLElement>('[data-evidence-focus]')?.focus({preventScroll:true});
    target?.scrollIntoView({block:'start',behavior:reduceMotion()?'auto':'smooth'});
  }
  function followLookupEvidence(event:MouseEvent){
    if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    const anchor=event.currentTarget as HTMLAnchorElement;
    event.preventDefault();
    void navigateLookupEvidence(anchor.hash,anchor);
  }
  function returnToDecisionBrief(){
    const origin=lookupCueOrigin;
    if(!origin?.isConnected)return;
    origin.focus({preventScroll:true});
    origin.scrollIntoView({block:'center'});
    lookupCueOrigin=null;
  }
  function exportCase(){
    if(!buildSyntheticDemoExportView){message='The fictional export workspace is unavailable.';return;}
    const payload=buildSyntheticDemoExportView(demoState,new Date().toISOString());
    downloadLocalFile(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}), 'whoisleuth-synthetic-demo-case.json');
    message='Demo report ready to download.';
  }
  onDestroy(()=>{
    active=false;
    for(const stage of stageGenerations.keys())stageGenerations.set(stage,(stageGenerations.get(stage)??0)+1);
    moduleController.abort();
    pendingStages.clear();
    clearWorkspaceRelease();
  });
</script>

<PublicSeo
  title="Domain investigation demo | WHOISleuth"
  description="Explore a representative WHOISleuth investigation with fixed fictional evidence and no live target requests."
  path="/demo"
/>

<section class={['demo-hero', { started: demoState.started }]}>
  {#if !demoState.started && !practiceOpen && lookalike}
    <dl class="example-pair" aria-label="Spot the difference">
      <div><dt>Example brand</dt><dd><DomainReading name={SYNTHETIC_DEMO_PROFILE.officialDomains[0]!} compare={lookalike.domain} /></dd></div>
      <div><dt>Lookalike</dt><dd><DomainReading name={lookalike.domain} compare={SYNTHETIC_DEMO_PROFILE.officialDomains[0]} /></dd></div>
      <div><dt class="sr-only">Difference</dt><dd><HostnameSubstitution before={SYNTHETIC_DEMO_PROFILE.officialDomains[0]!} after={lookalike.domain} /></dd></div>
    </dl>
  {/if}
  <p class={['eyebrow', { 'page-kicker': !demoState.started }]}>Demo</p>
  <h1><span class="hero-full-title">Explore a domain investigation.</span><span class="hero-compact-title">Domain investigation</span></h1>
  {#if demoState.started || practiceOpen}
    <details class="demo-scope"><summary>About this demo</summary><p>{demoScope}</p></details>
  {:else}
    <p>{demoScope}</p>
  {/if}
  {#if !demoState.started&&!practiceOpen}
    <a class="practice-jump" href="#case-practice" onpointerenter={preloadCasePractice} onfocus={preloadCasePractice} onclick={jumpToPractice}>Jump to Case forms</a>
  {/if}
</section>

{#snippet walkthroughMode()}
<div class={['walkthrough-mode', { before: !demoState.started }]}>
  {#if !demoState.started}<h3 id="mode-heading">Choose how to work through it</h3>{/if}
  <div role="group" aria-label="Walkthrough mode" aria-describedby="mode-guidance">
    <button type="button" aria-pressed={!independent} onclick={() => chooseMode(false)}>Guided</button>
    <button type="button" aria-pressed={independent} onclick={() => chooseMode(true)}>Independent</button>
  </div>
  <p id="mode-guidance">{independent
    ? 'Decide first, then compare your answer. Choices aren’t saved.'
    : 'See the suggested interpretation as you go, or choose Independent to decide first.'}</p>
</div>
{/snippet}

{#if demoState.started}{@render walkthroughMode()}{/if}

{#if example && !exampleHandled}
  {const candidate = $derived(example)}
  <section class="example-entry" aria-label="Example from the homepage">
    <div>
      <strong>{candidate.domain}</strong>
      <p>{exampleView === 'timeline' ? 'Compare the timeline of checks in the fictional Case.' : exampleView === 'sources' ? 'Explore the evidence map for this Lookup.' : 'Inspect the records behind the homepage example.'}</p>
      {#if demoState.started}<p>Starting this example replaces your walkthrough progress in this tab.</p>{/if}
    </div>
    <button class="btn primary" type="button" disabled={stageTransitioning}
      onclick={()=>start(exampleView === 'timeline' ? 'reported-change' : 'suspicious-domain',candidate.id)}>Start this example</button>
    {#if demoState.started}<button type="button" class="btn" onclick={()=>exampleHandled=true}>Keep current progress</button>{/if}
  </section>
{/if}

{#if demoState.started}
  <div class="step-picker">
    <strong>{stageName(SYNTHETIC_DEMO_STAGES[currentStageIndex]?.label ?? view)}</strong>
    <button class="btn" type="button" aria-expanded={stepsOpen} aria-controls="walkthrough-steps" onclick={()=>stepsOpen=!stepsOpen}>All steps</button>
  </div>
  <nav class={['demo-steps card', { expanded: stepsOpen }]} id="walkthrough-steps" aria-label="Walkthrough steps">
  {#each SYNTHETIC_DEMO_STAGES as item,index}
    <button
      type="button"
      disabled={!available(item.id as View)||stageTransitioning}
      aria-current={view===item.id?'step':undefined}
      class={{ active: view===item.id }}
      onpointerenter={()=>void ensureStage(item.id as View)}
      onfocus={()=>void ensureStage(item.id as View)}
      onclick={()=>void goToStage(item.id as View)}
    >
      <span class="stage-number" aria-hidden="true">{String(index+1).padStart(2,'0')}</span>
      <span class="stage-copy"><strong>{stageName(item.label)}</strong><small>{stageStatus(item.id as View)}</small></span>
    </button>
  {/each}
</nav>
<p class="demo-stage-summary" aria-live="polite"><strong>Step {currentStageIndex+1} of {SYNTHETIC_DEMO_STAGES.length} in the full demo</strong><span>{stageDescriptions[view]}</span></p>
{/if}
<div class={['demo-actions', { idle: !demoState.started&&!message }]}>
  {#if demoState.started}<button type="button" onclick={reset}>Reset demo</button>{/if}
  <span role="status" aria-label="Demo updates" aria-live="polite">{message}</span>
</div>

<section
  id="demo-workspace"
  class="demo-workspace"
  bind:this={demoWorkspace}
  style:min-height={heldWorkspaceHeight?`${heldWorkspaceHeight}px`:undefined}
  aria-busy={stageTransitioning}
  aria-label={`${stageName(SYNTHETIC_DEMO_STAGES[currentStageIndex]?.label??view)} demo workspace`}
>
{#if stageRequiresModule(view)&&!loadedStages.includes(view)}
  <section class="demo-panel card deferred-demo-stage" aria-labelledby="deferred-stage-heading">
    <p class="eyebrow">{stageName(SYNTHETIC_DEMO_STAGES[currentStageIndex]?.label??view)}</p>
    <h2 id="deferred-stage-heading" data-stage-heading tabindex="-1">
      {failedStages.includes(view)?'This demo stage is unavailable':`Opening ${stageName(SYNTHETIC_DEMO_STAGES[currentStageIndex]?.label??view)}`}
    </h2>
    {#if failedStages.includes(view)}
      <p role="alert">This part of the demo could not be loaded.</p>
      <small>{DEFERRED_MODULE_RECOVERY_DETAIL}</small>
      <button class="primary" type="button" onclick={reloadDeferredModulePage}>Reload page</button>
    {:else}
      <p role="status" aria-live="polite">Loading this part of the demo.</p>
    {/if}
  </section>
{:else if view==='dashboard'}
  <section class="demo-panel task-picker" aria-labelledby="dashboard-heading">
    <h2 id="dashboard-heading" data-stage-heading tabindex="-1">Choose a walkthrough</h2>
    {#if demoState.started}<p>Switching walkthroughs replaces your progress in this tab.</p>{/if}
    {#if !demoState.started}{@render walkthroughMode()}{/if}
    <div class="scenario-grid">
      <article><InvestigationSketch /><h3>Suspicious domain</h3><p>Find out what the records and a sample sign-in page can tell you, then decide whether to follow up.</p><button class="primary" type="button" disabled={stageTransitioning} onpointerenter={()=>void ensureStage('lookup')} onfocus={()=>void ensureStage('lookup')} onclick={()=>start('suspicious-domain')}>Inspect suspicious domain</button></article>
      <article><InvestigationSketch scene="compare" /><h3>Brand lookalike</h3><p>Start with a brand profile, compare three similar names and choose one to investigate.</p><button class="btn" type="button" disabled={stageTransitioning} onpointerenter={()=>void ensureStage('brands')} onfocus={()=>void ensureStage('brands')} onclick={()=>start('brand-lookalike')}>Begin with Brands</button></article>
      <article><InvestigationSketch scene="timeline" /><h3>Reported change</h3><p>Open an example Case and see what changed between checks.</p><button class="btn" type="button" disabled={stageTransitioning} onpointerenter={()=>void ensureStage('monitor')} onfocus={()=>void ensureStage('monitor')} onclick={()=>start('reported-change')}>Compare a reported change</button></article>
    </div>
  </section>
{:else if view==='brands'}
  <section class="demo-panel card" aria-labelledby="brand-heading">
    <p class="eyebrow">Brands</p><h2 id="brand-heading" data-stage-heading tabindex="-1">Define the official identity</h2>
    <div class="handoff-row profile-handoff">
      <p>Check the name and domains before continuing to Discover.</p>
      <button class="primary" type="button" disabled={stageTransitioning} onclick={loadProfile}>Use profile</button>
    </div>
    {#if BrandProfileListView}<div class="shared-profile"><BrandProfileListView profiles={[SYNTHETIC_DEMO_PROFILE]} activeId={SYNTHETIC_DEMO_PROFILE.id} {formatDate} readOnly /></div>{/if}
    <dl><div><dt>Products</dt><dd>{SYNTHETIC_DEMO_PROFILE.productNames.join(', ')}</dd></div><div><dt>Preferred coverage</dt><dd>{SYNTHETIC_DEMO_PROFILE.tlds.join(', ')}</dd></div></dl>
  </section>
{:else if view==='discover'}
  <section class="demo-panel card" aria-labelledby="discover-heading">
    <p class="eyebrow">Discover</p><h2 id="discover-heading" data-stage-heading tabindex="-1">Find similar names</h2>
    <p>Discover suggests variations of the brand name and can also show names found in public certificate logs. A suggested name has not necessarily been observed or registered.</p>
    <div class="configuration-grid"><article><span>Starting name</span><strong>{SYNTHETIC_DEMO_PROFILE.name}</strong></article><article><span>Ways names can differ</span><strong>Letters · words · endings</strong></article><article><span>Examples</span><strong>3 candidates</strong></article></div>
    {#if !discoverPreviewReady&&!demoState.candidatesReady}
      <button class="primary" type="button" onclick={generate}>Show example candidates</button>
    {:else}
      <section class="discover-review" aria-labelledby="discover-review-title"><div class="review-heading"><h3 id="discover-review-title">Where the three names came from</h3></div><div class="discover-candidates">{#each SYNTHETIC_DEMO_CANDIDATES as candidate}<article><code><DomainReading name={candidate.domain} compare={SYNTHETIC_DEMO_PROFILE.officialDomains[0]} /></code><strong>{candidate.mutation}</strong>{#if candidate.id === 'character-edit'}<HostnameSubstitution identifyReference before={SYNTHETIC_DEMO_PROFILE.officialDomains[0]!} after={candidate.domain} />{/if}<p>{candidate.provenance.certificateCount?'Certificate logs · '+candidate.provenance.certificateCount+' entries':'Generated from the brand name'}</p></article>{/each}</div><div class="handoff-row"><p>Compare these examples side by side in Bulk.</p><button class="primary" type="button" disabled={stageTransitioning} onpointerenter={()=>void ensureStage('bulk')} onfocus={()=>void ensureStage('bulk')} onclick={handoffCandidates}>Review 3 candidates in Bulk</button></div></section>
    {/if}
  </section>
{:else if view==='bulk'}
  <section class="demo-panel" aria-labelledby="bulk-heading">
    <p class="eyebrow">Bulk</p><h2 id="bulk-heading" data-stage-heading tabindex="-1">Choose a candidate to investigate</h2>
    {#if independent}
      <PublicDemoDecision question="Which name would you check first?"
        choices={SYNTHETIC_DEMO_CANDIDATES.map(candidate => ({ label: candidate.domain, context: candidate.signals.join(' · ') }))}
        suggestion="Start with the page showing a password form. It gives you something specific to check against the official site. A similar name alone is weaker evidence."
        {revealed} onreveal={revealReading} />
    {/if}
    {#if showReading}
    <p>Use the scores to decide what to look at first. Open <strong>Why this score</strong> to see the reasons before choosing a name.</p>
    <div class="filter-bar" role="group" aria-label="Candidate filters"><button class={{ active: candidateFilter==='all' }} aria-pressed={candidateFilter==='all'} onclick={()=>candidateFilter='all'}>All candidates · 3</button><button class={{ active: candidateFilter==='high' }} aria-pressed={candidateFilter==='high'} onclick={()=>candidateFilter='high'}>High priority · 1</button>{#if candidateFilter==='related'}<button class="active" aria-pressed="true">Related domains · {relatedDomains.length}</button>{/if}</div>
    <div class="candidate-grid">{#each candidates as candidate}<article class="candidate card"><div><code><DomainReading name={candidate.domain} compare={SYNTHETIC_DEMO_PROFILE.officialDomains[0]} /></code><span class={{ review: candidate.risk>=40, high: candidate.risk>=70 }}>Risk {candidate.risk}</span></div><p>{candidate.mutation} · {candidate.availability}</p><ul>{#each candidate.signals as signal}<li>{signal}</li>{/each}</ul><details><summary>Why this score</summary><ul>{#each candidate.riskFactors as factor}<li>{factor.label} · +{factor.points}</li>{/each}</ul></details>{#if candidate.provenance.certificateCount}<p class="provenance">{candidate.provenance.source} · {candidate.provenance.certificateCount} certificates · latest {shortDate(candidate.provenance.lastObservedAt)}</p>{/if}<button type="button" disabled={stageTransitioning} onpointerenter={()=>void ensureStage('lookup')} onfocus={()=>void ensureStage('lookup')} onclick={()=>inspect(candidate.id)}>Inspect {candidate.domain}</button></article>{/each}</div>
    {#if BulkRelationshipsView}<BulkRelationshipsView groups={relationshipGroups} truncated={false} limitations={[]} loadDomains={loadRelated} sourceContextId="synthetic-demo-v1" />{/if}
    {/if}
  </section>
{:else if view==='lookup'&&selected&&lookupView}
  <section class="demo-panel" aria-labelledby="lookup-heading">
    <p class="eyebrow">Lookup</p><h2 id="lookup-heading" data-stage-heading tabindex="-1"><DomainReading name={selected.domain} compare={SYNTHETIC_DEMO_PROFILE.officialDomains[0]} /></h2>
    <h3 class="sr-only">Fictional lookup evidence</h3>

    {#if independent}
      {const login = $derived(selected.facts.hasPasswordField === true)}
      {const unknown = $derived(selected.availability === 'Unknown')}
      {#key selected.id}
        <PublicDemoDecision question="What does this evidence support?"
          choices={login ? [
            { label: 'Someone submitted a password.' },
            { label: 'The page shows a password field. Its use is unknown.' },
          ] : unknown ? [
            { label: 'Registration is unresolved. Check the registry again.' },
            { label: 'The domain is available to register.' },
          ] : [
            { label: 'The shared nameserver confirms a common owner.' },
            { label: 'The shared nameserver is a lead worth comparing.' },
          ]}
          suggestion={login
            ? 'Keep the form as a page observation. It does not show a submission or establish who operates the site.'
            : unknown
              ? 'Keep registration unknown. A website probe cannot resolve an inconclusive registry result.'
              : 'Compare the nameserver records. Different operators can use the same provider, so a shared value cannot identify an owner.'}
          {revealed} onreveal={revealReading}>
          <ul class="decision-evidence">
            <li><strong>Registry</strong> {selected.evidence.registry.status}</li>
            <li><strong>Website</strong> {selected.evidence.website.status}</li>
            {#if login}<li><strong>Page</strong> Password field present</li>{/if}
            {#if selected.relationship}<li><strong>{selected.relationship.label}</strong> {selected.relationship.value} · {selected.relationship.relatedCandidates} candidates</li>{/if}
          </ul>
        </PublicDemoDecision>
      {/key}
    {/if}
    {#if showReading}
    <section class="demo-decision-brief card" aria-labelledby="demo-decision-title">
      <header><h3 id="demo-decision-title">What to check first</h3><span class={['priority-cue', { review: selected.risk>=40 }]}>{selectedRiskBand}</span></header>
      <div class="decision-layout">
        <div class="key-observations">
          <h4>What the evidence shows</h4>
          <ol>
            <li><a href="#demo-evidence-registry" onclick={followLookupEvidence}>{lookupView.registry.registrationTrace.registry==='complete'?'Registry reports the name as registered':'Registry evidence is inconclusive'}</a></li>
            <li>{selected.provenance.certificateCount ? 'This name appeared in the sample certificate logs.' : 'This name was generated from the brand name.'}</li>
            <li>{#if selected.observations[0]?.hasPasswordField===true}<a href="#demo-evidence-page" onclick={followLookupEvidence}>Password form present</a>. You can see the field, but not whether anyone used it.
              {:else if selected.relationship}{selected.relationship.label} appears across {selected.relationship.relatedCandidates} candidates.
              {:else}No shared value was found among the supplied examples.{/if}</li>
          </ol>
        </div>
        <div class="lookup-handoff">
          <span>Compare this evidence with a later check.</span>
          <button class="primary" type="button" disabled={stageTransitioning} onpointerenter={()=>void ensureStage('monitor')} onfocus={()=>void ensureStage('monitor')} onclick={openCase}>Open walkthrough Case</button>
        </div>
        <div class="decision-facts">
          <dl aria-describedby="demo-check-count-scope"><div><dt>Registration</dt><dd>{selected.availability}</dd></div><div><dt>Candidate origin</dt><dd>{selected.mutation}</dd></div><div><dt>Checks complete</dt><dd>{lookupCompleteEvidenceCount}</dd></div><div><dt>Checks limited</dt><dd>{lookupLimitedEvidenceCount}</dd></div></dl>
          <p id="demo-check-count-scope" class="demo-context">The homepage groups four sources. This map shows {lookupEvidenceCheckNodes.length} individual checks, excluding registrar RDAP.</p>
        </div>
      </div>
    </section>

    <section class="demo-result-section overview-section" id="demo-overview" aria-labelledby="demo-overview-title">
      <h3 id="demo-overview-title">Why this score</h3>
      {#if LookupAssessmentView}<div class="shared-evidence" id="demo-assessment"><LookupAssessmentView {...lookupView.assessment} /></div>{/if}
    </section>

    {/if}

    {#snippet returnToBrief()}
      {#if lookupCueOrigin}<button type="button" class="btn small return-to-brief" onclick={returnToDecisionBrief}>Back to decision brief</button>{/if}
    {/snippet}
    <div class="lookup-family-stack" role="group" aria-label="Fictional evidence families">
    <section class="lookup-family" id="demo-family-registration" aria-labelledby="demo-registration-title">
      <h3 id="demo-registration-title">Registration</h3>
      {#if LookupFamilySummaryView}<LookupFamilySummaryView
        label="Registration"
        description="See what the registry says about the domain, and compare the details it publishes with WHOIS."
        metrics={lookupView.registry.registrationTrace.registry==='complete' ? ['Registry record available','3 comparable fields'] : ['Registry evidence unavailable','No comparable fields']}
        expanded={lookupFamily==='registration'}
        onshow={()=>showLookupFamily('registration')}
        onhide={()=>hideLookupFamily('registration')}
      />{/if}
      {#if lookupFamily==='registration'}
        <div class="family-details card" id="demo-evidence-registry">
          <h4 class="fixture-source-title" tabindex="-1" data-evidence-focus>Registration source</h4>
          {@render returnToBrief()}
          <p class="family-intro">{selected.evidence.registry.source}{#if registryObservationTime}<span> · <time datetime={registryObservationTime.datetime}>{registryObservationTime.readable}</time></span>{/if}.</p>
          {#if LookupRegistrySourcesView}<div class="shared-evidence"><LookupRegistrySourcesView {...lookupView.registry} /></div>{/if}
        </div>
      {/if}
    </section>

    <section class="lookup-family" id="demo-family-web" aria-labelledby="demo-web-title">
      <h3 id="demo-web-title">Web, DNS, and TLS</h3>
      {#if LookupFamilySummaryView}<LookupFamilySummaryView
        label="Web, DNS, and TLS"
        description="Check the network address, DNS records, web response and certificate separately."
        metrics={[]}
        expanded={lookupFamily==='web'}
        onshow={()=>showLookupFamily('web')}
        onhide={()=>hideLookupFamily('web')}
      />{/if}
      {#if lookupFamily==='web'}
        <div class="family-details card">
          {#if LookupNetworkContextView}<div class="shared-evidence" id="demo-evidence-network"><LookupNetworkContextView {...lookupView.network} /></div>{/if}
          {#if LookupDnsEvidenceView}<div class="shared-evidence" id="demo-evidence-dns"><LookupDnsEvidenceView {...lookupView.dns} /></div>{/if}
          {#if LookupHttpEvidenceView}<div class="shared-evidence" id="demo-evidence-http"><LookupHttpEvidenceView {...lookupView.http} /></div>{/if}
          {#if selected.observations[0]?.hasPasswordField===true}
            <section class="shared-evidence card page-fixture" id="demo-evidence-page" aria-labelledby="demo-page-fixture-title">
              <h4 class="fixture-source-title" id="demo-page-fixture-title" tabindex="-1" data-evidence-focus>Page observation</h4>
              {@render returnToBrief()}
              {#if lookupObservationTime}<p class="family-intro">Lookup recorded <time datetime={lookupObservationTime.datetime}>{lookupObservationTime.readable}</time>.</p>{/if}
              <p>The sample page for <code>{selected.domain}</code> shows a password field.{#if showReading} It doesn’t show anyone entering or submitting a password.{/if}</p>
            </section>
          {/if}
          {#if LookupTlsEvidenceView}<div class="shared-evidence" id="demo-evidence-tls"><LookupTlsEvidenceView {...lookupView.tls} /></div>{/if}
          <div class="coverage-note"><strong>Also separated in the signed-in console</strong><span>security.txt · structured identity · credential surface · passive posture · technology · certificate warning data</span></div>
        </div>
      {/if}
    </section>

    <section class="lookup-family" id="demo-family-relationships" aria-labelledby="demo-relationships-title">
      <h3 id="demo-relationships-title">Relationships &amp; history</h3>
      {#if LookupFamilySummaryView}<LookupFamilySummaryView
        label="Relationships and history"
        description="Find the source of a result, see what these names share, or review the dates we know."
        metrics={[lookupTopologyNodes.length+' mapped items',(selected.relationship?'1 shared value':'No shared values'),lookupLifecycleEvents.length+' dated events']}
        expanded={lookupFamily==='relationships'}
        onshow={()=>showLookupFamily('relationships')}
        onhide={()=>hideLookupFamily('relationships')}
      />{/if}
      {#if lookupFamily==='relationships'}
      <div class="family-details card">
      <div class="demo-visual-switcher card section-strip" {@attach sectionStrip} role="tablist" aria-label="Fictional relationship and history view">
        <button id="demo-visual-tab-evidence" type="button" role="tab" aria-selected={demoVisualView==='evidence'} aria-controls="demo-visual-panel" tabindex={demoVisualView==='evidence'?0:-1} class={{ active: demoVisualView==='evidence' }} onclick={()=>demoVisualView='evidence'} onkeydown={demoVisualTabKeydown}>Evidence <span>{lookupTopologyNodes.length}</span></button>
        <button id="demo-visual-tab-relationships" type="button" role="tab" aria-selected={demoVisualView==='relationships'} aria-controls="demo-visual-panel" tabindex={demoVisualView==='relationships'?0:-1} class={{ active: demoVisualView==='relationships' }} onclick={()=>demoVisualView='relationships'} onkeydown={demoVisualTabKeydown}>Relationships <span>{selected.relationship?1:0}</span></button>
        <button id="demo-visual-tab-timeline" type="button" role="tab" aria-selected={demoVisualView==='timeline'} aria-controls="demo-visual-panel" tabindex={demoVisualView==='timeline'?0:-1} class={{ active: demoVisualView==='timeline' }} onclick={()=>demoVisualView='timeline'} onkeydown={demoVisualTabKeydown}>Timeline <span>{lookupLifecycleEvents.length}</span></button>
      </div>
      <div id="demo-visual-panel" class="demo-visual-panel" role="tabpanel" aria-labelledby={'demo-visual-tab-'+demoVisualView}>
        {#if demoVisualView==='evidence'}
          {#if EvidenceTopologyView}<div class="shared-evidence visual-summary"><EvidenceTopologyView id="demo-evidence-topology" title="Where this result came from" description="Choose a source to see what was checked and what’s missing." target={{label:selected.domain,detail:'Demo Lookup',status:selected.availability}} nodes={lookupTopologyNodes} onnavigate={navigateLookupEvidence} /></div>{/if}
          {#if topologyGeometry}<div class="source-cover-controls"><button class="btn" type="button" onclick={previewSourceCover}>Preview decorative source-map cover</button>{#if coverGeometry}<button class="btn" type="button" onclick={()=>coverGeometry=null}>Clear decorative cover</button>{/if}</div>{/if}
          {#if coverGeometry}
            <section class="source-cover" aria-label="Decorative fictional source-map cover">
              <p>A decorative version of this map. It does not make real evidence anonymous.</p>
              <svg aria-hidden="true" viewBox={`0 0 ${coverGeometry.width} ${coverGeometry.height}`}>
                {#each coverGeometry.sources as point}<line x1={coverGeometry.target.x} y1={coverGeometry.target.y} x2={point.x} y2={point.y} /><circle cx={point.x} cy={point.y} r="5" />{/each}
                <circle cx={coverGeometry.target.x} cy={coverGeometry.target.y} r="9" />
              </svg>
            </section>
          {/if}
        {:else if demoVisualView==='relationships'}
          {#if selected.relationship}<div class="limitation info"><strong>Shared value</strong><p>{selected.relationship.relatedCandidates} names use <code>{selected.relationship.value}</code>.{#if showReading} Using the same nameserver does not show that they have the same owner.{/if}</p></div>{:else}<div class="limitation info"><strong>No matching values in this example</strong></div>{/if}
        {:else}
          {#if LookupLifecycleView&&lookupLifecycleEvents.length}<div class="shared-evidence visual-summary"><LookupLifecycleView events={lookupLifecycleEvents} /></div>{:else}<p>No dated events were retained.</p>{/if}
        {/if}
      </div>
      </div>
      {/if}
    </section>

    <section class="lookup-family" id="demo-source-quality" aria-labelledby="demo-source-quality-title">
      <h3 id="demo-source-quality-title">Source quality</h3>
      {#if LookupFamilySummaryView}<LookupFamilySummaryView
        label="Source quality"
        description="See when evidence was recorded and which parts of the Lookup ran together."
        metrics={['4 overlapping branches']}
        expanded={lookupFamily==='quality'}
        onshow={()=>showLookupFamily('quality')}
        onhide={()=>hideLookupFamily('quality')}
      />{/if}
      {#if lookupFamily==='quality'}
        <div class="family-details card">
          {#if LookupEvidenceScopeView&&lookupScope}<h4>Source identities and times</h4><LookupEvidenceScopeView scope={lookupScope} />{/if}
          {#if LookupCollectionTimingView}<div class="shared-evidence"><LookupCollectionTimingView timing={{version:1,totalMs:860,sources:[{source:'rdap',outcome:'fulfilled',durationMs:240,completedAfterMs:240},{source:'whois',outcome:'fulfilled',durationMs:620,completedAfterMs:690},{source:'domain_evidence',outcome:'fulfilled',durationMs:740,completedAfterMs:820},{source:'network_context',outcome:'fulfilled',durationMs:210,completedAfterMs:860}]}} /></div>{/if}
        </div>
      {/if}
    </section>

    {#if showReading}
    <section class="lookup-family" id="demo-family-case" aria-labelledby="demo-case-title">
      <h3 id="demo-case-title">Acquisition review</h3>
      {#if LookupFamilySummaryView}<LookupFamilySummaryView
        label="Acquisition review"
        description="Considering buying this domain? Review the registration and website evidence before making an offer."
        expanded={lookupFamily==='case'}
        onshow={()=>showLookupFamily('case')}
        onhide={()=>hideLookupFamily('case')}
      />{/if}
      {#if lookupFamily==='case'}
        <div class="family-details card">
          {#if LookupAcquisitionReviewView}<div class="shared-evidence"><LookupAcquisitionReviewView target={selected.domain} availability={selected.availability} registryInsights={lookupView.registry.insights} httpStatus={lookupView.http.status} /></div>{/if}
        </div>
      {/if}
    </section>
    {/if}
    </div>

    <p class="lookup-guide-link"><a href="/resources#tool-lookup">Explore the full Lookup guide</a></p>
  </section>
{:else if view==='monitor'&&selected&&caseRecord}
  <section class="demo-panel card" aria-labelledby="monitor-heading">
    <p class="eyebrow">Case review</p><h2 id="monitor-heading" data-stage-heading tabindex="-1">Document and revisit {selected.domain}</h2>
    <p>{demoState.followUpReady ? 'The Case includes the first Lookup and the two later checks.' : 'The Case starts with the first Lookup. Add the two later checks to see what changed.'}</p>
    <div class="case-actions"><button type="button" disabled={stageTransitioning} onpointerenter={()=>void ensureStage('lookup')} onfocus={()=>void ensureStage('lookup')} onclick={()=>void goToStage('lookup')}>Back to Lookup</button></div>
    <div class="case-grid">
      <label>Status<select value={demoState.caseStatus} onchange={(event)=>updateCase({caseStatus:event.currentTarget.value})}><option value="new">New</option><option value="reviewing">Reviewing</option><option value="monitoring">Monitoring</option></select></label>
      <div>
        <label>Analyst note<textarea aria-describedby="demo-note-status" maxlength={MAX_SYNTHETIC_DEMO_NOTE_LENGTH} value={demoState.note} oninput={(event)=>updateCase({note:event.currentTarget.value},false)} placeholder="Optional fictional note"></textarea></label>
        <p id="demo-note-status" class="demo-context" role="status">{tabStorageAvailable ? (demoState.note ? 'Saved in this tab only.' : 'Notes save in this tab as you type.') : 'Latest changes are in memory only. Reloading may lose them.'}</p>
      </div>
    </div>
    <p>To keep a note for your own domain, <a href="/cases#new-case">open Cases in the console</a> (sign-in required) and choose <strong>Record a note without collecting</strong> in the new Case. No demo evidence is transferred.</p>
    <section class="retained-case card" aria-labelledby="retained-case-title"><div><p class="eyebrow">Retained baseline</p><h3 id="retained-case-title">Case evidence baseline</h3><p>The baseline preserves the separately attributed Lookup snapshot and analyst context.</p></div><dl><div><dt>Captured</dt><dd>2026-06-26</dd></div><div><dt>Source</dt><dd>Deep Lookup fixture</dd></div><div><dt>Priority</dt><dd>{selected.risk}/100</dd></div><div><dt>History entries</dt><dd>{caseRecord.evidenceHistory.length}</dd></div></dl></section>
    {#if !demoState.followUpReady}<div class="follow-up">{#if !independent}<p>One later check matched the first Lookup. Another found a difference.</p>{/if}<button class="primary" type="button" onclick={loadFollowUp}>Load later checks</button></div>{/if}
    <h3 id="demo-checks-title" class={{ 'sr-only': !demoState.followUpReady }} tabindex="-1">Timeline of checks for {selected.domain}</h3>
    {#if independent && demoState.followUpReady}
      <PublicDemoDecision question="When did the recorded website detail first change?"
        choices={selected.observations.slice(1).map(entry => ({ label: formatDate(entry.capturedAt) }))}
        suggestion="The 27 June observation repeats the first. The 1 July detail differs. The dates tell us when the checks ran, not exactly when anything changed on the site."
        {revealed} onreveal={revealReading}>
        <ol class="decision-evidence">
          {#each selected.observations as entry}
            <li><strong>{formatDate(entry.capturedAt)}</strong> {entry.websiteProbeDetail ?? 'Detail unavailable'}</li>
          {/each}
        </ol>
      </PublicDemoDecision>
    {/if}
    {#if showReading || !demoState.followUpReady}
    {#if EvidenceTimelineView}<div class="shared-timeline">{#key `${caseRecord.id}:${caseRecord.evidenceHistory.length}`}<EvidenceTimelineView record={caseRecord} />{/key}</div>{/if}
    {#if RetainedEvidenceTimelineView&&retainedTimeline}<details class="shared-timeline"><summary>Explore the retained investigation timeline</summary>
      <p>The timeline uses these same records. Their age is measured at the Case’s review date, <time datetime={caseRecord.updatedAt}>{formatDate(caseRecord.updatedAt)}</time>.</p>
      <RetainedEvidenceTimelineView timeline={retainedTimeline} recordNavigation={false} />
    </details>{/if}
    {#if demoState.followUpReady}
      <section class="change-review card" aria-labelledby="change-review-title"><header><h3 id="change-review-title">What changed between checks?</h3><span>{caseRecord.evidenceHistory.length} distinct results from {selected.observations.length} checks</span></header><div class="change-list">{#each monitorTimeline as entry}<article><div><strong>{entry.label}</strong><time datetime={entry.capturedAt}>{formatDate(entry.capturedAt)}</time></div>{#if entry.repeated}<p>The result was seen again. It doesn’t count as a change.</p>{/if}{#if entry.changes.length}<dl>{#each entry.changes as change}<div><dt>{change.field}</dt><dd><span>{displayChangeValue(change.before)}</span><b aria-hidden="true"><IntelligenceIcon name="arrow-right" size={16} /></b><span>{displayChangeValue(change.after)}</span></dd></div>{/each}</dl>{:else if !entry.repeated}<p>No difference was recorded for this result.</p>{/if}</article>{/each}</div></section>
    {/if}
    {#if demoState.followUpReady}<div class="case-actions"><button class="primary" type="button" onclick={exportCase}>Export demo case report</button></div><p class="export-warning">The download includes this example and any note you typed. It’s not evidence for a real investigation.</p>{/if}
    {/if}
  </section>
{/if}
</section>

<details id="case-practice" class="case-practice-entry card" bind:open={practiceOpen} ontoggle={event=>{if(event.currentTarget.isConnected&&event.currentTarget.open)practiceStarted=true;}}>
  <summary onpointerenter={preloadCasePractice} onfocus={preloadCasePractice}>Practise with Case forms</summary>
  <div class="practice-content">{#if practiceStarted}{#key practiceGeneration}<DeferredSurface load={()=>import('#lib/components/CasePractice.svelte')} props={{onreset:(scenario:CasePracticeScenario)=>{practiceRequested=scenario;practiceGeneration+=1;},visible:practiceOpen,requestedScenario:practiceRequested}} onready={()=>{if(practiceGeneration>0||practiceRequested!==null)document.getElementById('case-practice-title')?.focus();}} loadingLabel="Opening the isolated case practice." unavailableLabel="Case practice could not be loaded." />{/key}{/if}</div>
</details>

<section class="demo-footer">
  <div><p>Ready for live investigation?</p><PublicConsoleCta /></div>
  <div><p><a href="/examples#mail-claim">Practise checking a Case against its original file</a></p>
    <p><a href="/">Return to the public overview</a></p></div>
</section>

<style>
  .walkthrough-mode{display:flex;align-items:center;gap:8px 18px;flex-wrap:wrap;margin-block:14px}
  .walkthrough-mode.before{margin:12px 0 18px}
  .walkthrough-mode h3{flex-basis:100%;margin:0;font:650 var(--text-md)/1.4 var(--font-sans)}
  .walkthrough-mode div{display:flex;align-items:stretch;gap:4px;max-width:100%}
  .walkthrough-mode button{min-width:0;min-height:44px;padding:8px 14px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);background:var(--panel);color:var(--text);font:600 var(--text-sm) var(--font-sans);overflow-wrap:anywhere}
  .walkthrough-mode button[aria-pressed='true']{background:var(--selection-surface);border-color:var(--interface-accent)}
  .walkthrough-mode p{margin:0;flex:1 1 18rem;max-width:58ch;color:var(--muted);font-size:var(--text-sm);line-height:1.5}
  .decision-evidence{margin:16px 0;padding:0;list-style:none;color:var(--muted);font-size:var(--text-sm);line-height:1.55}
  .decision-evidence li{display:flex;flex-wrap:wrap;gap:4px 12px;border-top:1px solid var(--border);padding:8px 0}
  .decision-evidence strong{color:var(--text)}
  .demo-context { margin: 6px 0 0; color: var(--muted); font-size: var(--text-xs); line-height: 1.5; }
  .source-cover-controls { display: flex; flex-wrap: wrap; gap: 8px; margin-block: 12px; }
  .source-cover { border: 1px solid var(--border); border-radius: 12px; background: var(--panel-raised); padding: 16px; }
  .source-cover p { color: var(--muted); font-size: var(--text-xs); }
  .source-cover svg { display: block; width: 100%; height: auto; max-height: 280px; color: var(--muted); }
  .source-cover line { stroke: currentColor; stroke-width: 1; }
  .source-cover circle { fill: currentColor; }
  @media print { .source-cover, .source-cover-controls { display: none; } }
  .case-practice-entry{margin-top:24px;min-width:0;scroll-margin-top:24px}
  .practice-content{padding:0 var(--card-pad) var(--card-pad)}
  .practice-jump{display:inline-flex;text-decoration:underline;text-underline-offset:.2em;align-items:center;min-height:44px;margin-top:8px;color:var(--accent)}
  .demo-panel.task-picker{min-height:0;padding-block:24px}
  .example-entry{display:flex;align-items:center;flex-wrap:wrap;gap:12px 20px;margin-block:16px 24px;padding:var(--card-pad);background:var(--selection-surface);border-radius:var(--radius-md)}
  .example-entry div{flex:1 1 18rem;min-width:0;overflow-wrap:anywhere}
  .example-entry strong{font:650 var(--text-md) var(--mono)}
  .example-entry p{margin:4px 0 0;font-size:var(--text-sm);color:var(--muted)}
  .example-entry button{min-height:44px}
  #demo-checks-title,#demo-visual-tab-evidence{scroll-margin-block:1.5rem}
  #demo-checks-title{overflow-wrap:anywhere}
  @media(prefers-reduced-motion:no-preference){
    :global(:root:not([data-effects='minimal'])) :is(.demo-panel,.family-details,.demo-visual-panel>*,.change-review){animation:show-demo .18s ease-out}
  }
  @keyframes show-demo{from{opacity:.65}to{opacity:1}}
  .key-observations a{color:var(--accent);display:inline-flex;align-items:center;min-height:36px;font-weight:650;text-decoration:underline;text-underline-offset:.22em}
  @media(pointer:coarse){.key-observations a{min-height:44px}}
  .scenario-grid{display:grid;min-width:0;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:22px;margin-top:24px}
  .scenario-grid article{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto 1fr auto;align-items:center;min-width:0;padding-top:16px;border-top:1px solid var(--border)}
  .scenario-grid article :global(svg){grid-area:1/2;width:clamp(4.25rem,7vw,5.25rem);margin-inline-start:10px}
  .scenario-grid h3{margin:0;font-size:var(--text-md)}
  .scenario-grid p{grid-column:1/-1;align-self:start;color:var(--muted);font-size:var(--text-sm);line-height:1.6}
  .scenario-grid button{grid-column:1/-1;justify-self:start;max-width:100%;min-height:44px;white-space:normal}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}
  .demo-actions button,.candidate button,.case-actions button:not(.primary),.filter-bar button{padding:9px 13px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);font:700 var(--text-xs) var(--mono)}
  .example-pair{display:none}
  @media(min-width:1040px){
    .demo-hero:has(.example-pair){display:grid;grid-template-columns:minmax(0,1fr) minmax(18rem,30%);column-gap:6%;justify-items:start}
    .example-pair{display:grid;grid-area:1/2/5;gap:16px;align-self:center;width:100%;margin:0;padding:6px 0 6px 15%;border-left:1px solid var(--border)}
    .example-pair dt{color:var(--muted);font:600 var(--text-xs) var(--font-sans)}
    .example-pair dd{margin:5px 0 0;font:600 clamp(.94rem,1.3vw,1.2rem) var(--mono)}
  }
  .demo-hero .eyebrow{margin:0 0 8px}
  .demo-hero h1{margin:0;font:700 clamp(1.65rem,3.3vw,2.4rem)/1.2 var(--font-heading);letter-spacing:var(--title-tracking)}
  .hero-compact-title{display:none}
  .demo-hero>p:not(.eyebrow){max-width:78ch;margin:12px 0 0;color:var(--muted);line-height:1.6}
  .demo-scope{flex-basis:100%;margin-top:10px;color:var(--muted);font-size:var(--text-xs);line-height:1.6}.demo-scope summary{min-height:44px;align-content:center}.demo-scope p{max-width:78ch;margin:4px 0 0}.lookup-guide-link{margin-top:24px}.lookup-guide-link a{display:inline-flex;min-height:44px;align-items:center}
  .step-picker{display:none}
  .demo-steps{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:3px;margin:16px 0 8px;padding:5px}.demo-steps button{position:relative;display:grid;grid-template-columns:24px minmax(0,1fr);min-width:0;min-height:52px;align-items:center;gap:7px;padding:7px;border:1px solid transparent;border-radius:var(--radius-sm);background:transparent;color:var(--muted);text-align:left}.demo-steps button:not(:last-child)::after{content:"";position:absolute;right:-4px;width:5px;height:1px;background:var(--border)}.demo-steps button.active{background:var(--selection-surface);box-shadow:inset 3px 0 var(--interface-accent);color:var(--text)}.stage-number{display:grid;width:23px;height:23px;place-items:center;border:1px solid var(--border);border-radius:50%;font:700 .72rem var(--mono)}.active .stage-number{border-color:var(--accent);color:var(--accent)}.stage-copy{min-width:0}.stage-copy strong,.stage-copy small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.stage-copy strong{font:670 var(--text-xs) var(--font-heading)}.stage-copy small{margin-top:3px;color:var(--muted);font-size:var(--text-2xs)}.active .stage-copy small{color:var(--accent)}
  .demo-steps button:disabled{opacity:1;color:color-mix(in srgb,var(--muted) 82%,var(--text));background:color-mix(in srgb,var(--panel-raised) 55%,transparent)}.demo-steps button:disabled .stage-number{border-color:color-mix(in srgb,var(--muted) 72%,var(--border))}.demo-steps button:disabled .stage-copy small{color:color-mix(in srgb,var(--muted) 90%,var(--text))}
  .demo-stage-summary{display:flex;min-width:0;align-items:baseline;gap:10px;margin:0 0 12px;padding:8px 10px;border-left:2px solid var(--accent);color:var(--muted);font-size:var(--text-xs);line-height:1.5}.demo-stage-summary strong{flex:0 0 auto;color:var(--text);font:670 var(--text-xs) var(--font-heading)}
  .demo-actions{display:flex;min-height:40px;align-items:center;gap:14px;margin-bottom:18px}.demo-actions span{color:var(--muted);font-size:var(--text-xs)}
  .demo-actions.idle{min-height:0;margin-bottom:0}
  .demo-workspace{min-width:0;scroll-margin-top:24px;overflow-anchor:none}
  .demo-panel{min-height:420px;padding:clamp(22px,4vw,38px)}.demo-panel:not(.card){padding-inline:0}.demo-panel>h2{margin:.25rem 0 8px;font:700 clamp(1.4rem,3vw,2rem)/1.25 var(--font-heading)}.demo-panel>h2:focus{outline:none}.demo-panel>h2:focus-visible{outline:2px solid var(--focus);outline-offset:5px}.demo-panel>p:not(.eyebrow),.candidate p,.export-warning,.follow-up p{color:var(--muted);line-height:1.55}
  .deferred-demo-stage{display:flex;min-width:0;align-items:flex-start;flex-direction:column;justify-content:center}.deferred-demo-stage button{margin-top:10px}
  .demo-panel dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;margin:24px 0}.demo-panel dl div{min-width:0;padding:14px;border:1px solid var(--border)}dt{color:var(--muted);font:600 var(--text-2xs) var(--mono);letter-spacing:.06em;text-transform:uppercase}dd{margin:6px 0 0;overflow-wrap:anywhere}code{color:var(--accent);font-family:var(--mono)}
  .configuration-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:24px 0}.configuration-grid article{padding:15px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.configuration-grid span{display:block;color:var(--muted);font:700 var(--text-2xs) var(--mono);text-transform:uppercase}.configuration-grid strong{display:block;margin-top:7px;overflow-wrap:anywhere}
  .discover-review{margin-top:24px}.review-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.review-heading h3{margin:2px 0 0;font:700 var(--text-lg) var(--mono)}.discover-candidates{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:13px}.discover-candidates article{min-width:0;padding:14px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.discover-candidates code,.discover-candidates strong{display:block;overflow-wrap:anywhere}.discover-candidates strong{margin-top:7px;font-size:var(--text-xs)}.discover-candidates p{margin:7px 0 0;color:var(--muted);font-size:var(--text-2xs);line-height:1.45}.handoff-row{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-top:13px;padding:13px 14px;border-left:2px solid var(--accent);background:rgb(var(--accent-rgb) / .04)}.handoff-row p{max-width:68ch;margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}.handoff-row button{flex:0 0 auto}
  .shared-profile,.shared-evidence,.shared-timeline{margin-top:18px}.shared-profile{margin-bottom:18px}.shared-evidence+.shared-evidence{margin-top:12px}.visual-summary{scroll-margin-top:92px}
  :global(.shared-evidence[id]){scroll-margin-top:92px}
  #demo-evidence-registry{scroll-margin-top:92px}
  .fixture-source-title{margin:0 0 6px;font:700 var(--text-sm) var(--mono)}
  .return-to-brief{margin:4px 0 10px}
  .page-fixture{padding:var(--card-pad);overflow-wrap:anywhere}
  .demo-decision-brief{margin-top:22px;padding:var(--card-pad)}.demo-decision-brief header{display:flex;align-items:flex-start;justify-content:space-between;gap:18px}.demo-decision-brief h3{margin:2px 0 0;font:700 var(--text-lg)/1.3 var(--font-heading)}.priority-cue{padding:6px 9px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);color:var(--muted);font:600 var(--text-2xs) var(--mono)}.priority-cue.review{color:var(--amber);border-color:currentColor}.decision-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.8fr);gap:var(--space-3) var(--space-4);margin-top:16px}
  @media(width > 900px) {
    .decision-facts { grid-area:1 / 2 / 3 / 3; }
  }
  .demo-decision-brief dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;margin:0;padding:1px;background:var(--border)}.demo-decision-brief dl div{min-width:0;padding:11px;border:0;background:var(--panel-raised)}.demo-decision-brief dd{color:var(--text);font:700 var(--text-sm) var(--mono)}.key-observations{padding:13px 15px;border-left:2px solid var(--accent);background:rgb(var(--accent-rgb) / .04)}.key-observations h4{margin:0;font:700 var(--text-sm)/1.4 var(--font-heading)}.key-observations ol{margin:9px 0 0;padding-left:20px;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.key-observations li+li{margin-top:5px}.lookup-handoff{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);flex-wrap:wrap}
  .lookup-handoff span{flex:1 1 12rem;color:var(--muted);font-size:var(--text-xs);line-height:1.45}
  .lookup-handoff button,.profile-handoff button{flex:0 0 auto}
  .demo-result-section{margin-top:30px;scroll-margin-top:92px}.demo-result-section>h3{margin:0;padding-bottom:9px;border-bottom:1px solid var(--border);font:700 var(--text-lg)/1.3 var(--font-heading)}
  .lookup-family-stack{display:grid;gap:12px;margin-top:30px}.lookup-family{min-width:0;scroll-margin-top:24px}.lookup-family>h3{margin:0 0 7px;font:700 var(--text-sm) var(--mono)}.family-details{padding:clamp(14px,2.5vw,22px);border-top:0;border-top-left-radius:0;border-top-right-radius:0}.family-intro{max-width:78ch;margin:0;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.coverage-note{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin-top:14px;padding:12px 13px;border:1px dashed var(--border);color:var(--muted);font-size:var(--text-xs);line-height:1.5}.coverage-note strong{color:var(--text);font-family:var(--mono)}.coverage-note span{text-align:right}
  .demo-visual-switcher{gap:5px;margin-top:13px;padding:0 5px}.demo-visual-switcher button{display:flex;min-width:0;min-height:44px;align-items:center;justify-content:center;gap:8px;padding:7px 10px;border:0;border-radius:0;background:transparent;color:var(--muted);font:650 var(--text-xs) var(--font-sans)}.demo-visual-switcher button span{display:grid;min-width:21px;height:21px;place-items:center;padding:0 5px;border:1px solid var(--border);border-radius:999px;background:var(--panel-raised);color:var(--text);font-size:var(--text-2xs)}.demo-visual-switcher button.active{box-shadow:inset 0 -3px var(--interface-accent);color:var(--interface-accent)}.demo-visual-panel{min-width:0;margin-top:10px}
  .filter-bar{display:flex;flex-wrap:wrap;gap:8px;margin:20px 0 12px}.filter-bar button.active{border-color:var(--interface-accent);color:var(--text);background:var(--selection-surface)}.candidate-grid{display:grid;min-width:0;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.candidate{display:flex;min-width:0;flex-direction:column;padding:18px}.candidate>div{display:flex;align-items:flex-start;flex-direction:column;gap:8px}.candidate code{overflow-wrap:anywhere;font-size:.9rem}.candidate span{color:var(--muted);font:700 var(--text-xs) var(--mono)}.candidate span.review{color:var(--amber)}.candidate span.high{color:var(--danger)}.candidate ul{padding-left:19px;color:var(--muted);font-size:var(--text-xs);line-height:1.55}.candidate details{margin-bottom:12px}.candidate summary{color:var(--accent);cursor:pointer;font-size:var(--text-xs)}.candidate .provenance{padding:9px;border-left:2px solid var(--border);font-size:var(--text-2xs)}.candidate button{width:100%;margin-top:auto;color:var(--text)}
  .limitation{margin:20px 0;padding:14px;border-left:3px solid var(--amber);background:rgb(var(--amber-rgb) / .04)}.limitation.info{border-left-color:var(--accent)}.limitation p{margin:5px 0 0;color:var(--muted)}
  .case-grid{display:grid;grid-template-columns:minmax(180px,.45fr) minmax(0,1fr);gap:12px;margin-top:22px}.demo-panel label{display:block;color:var(--muted);font-size:var(--text-xs)}.demo-panel select,.demo-panel textarea{display:block;margin-top:7px;padding-block:10px}.demo-panel textarea{min-height:110px;resize:vertical}.follow-up{margin-top:22px;padding:14px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.follow-up p{margin:0 0 10px}.case-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
  .retained-case{display:grid;grid-template-columns:minmax(0,1fr) minmax(360px,.8fr);gap:18px;margin-top:18px;padding:var(--card-pad)}.retained-case h3,.change-review h3{margin:2px 0 0;font:700 var(--text-md) var(--mono)}.retained-case>div>p:not(.eyebrow){max-width:62ch;margin:7px 0 0;color:var(--muted);font-size:var(--text-xs);line-height:1.5}.retained-case dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;margin:0;padding:1px;background:var(--border)}.retained-case dl div{padding:10px;border:0;background:var(--panel-raised)}.change-review{margin-top:18px;padding:var(--card-pad)}.change-review>header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.change-review>header>span{padding:6px 9px;border:1px solid var(--border);border-radius:999px;color:var(--muted);font:700 var(--text-2xs) var(--mono)}.change-list{display:grid;gap:9px;margin-top:14px}.change-list>article{padding:13px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-raised)}.change-list>article>div{display:flex;align-items:baseline;justify-content:space-between;gap:12px}.change-list time{color:var(--muted);font:650 var(--text-2xs) var(--mono)}.change-list article>p{margin:9px 0 0;color:var(--muted);font-size:var(--text-xs)}.change-list dl{display:grid;gap:7px;margin:10px 0 0}.change-list dl div{padding:9px 10px;border:1px solid var(--border);background:var(--panel)}.change-list dd{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:8px;align-items:center;margin-top:5px;font-size:var(--text-xs)}.change-list dd b{display:grid;place-items:center;color:var(--accent)}.change-list dd span{overflow-wrap:anywhere}
  .demo-footer{display:flex;justify-content:space-between;gap:20px;margin-top:45px;padding-top:18px;border-top:1px solid var(--border);color:var(--muted);font-size:var(--text-2xs)}.demo-footer>div{display:flex;align-items:center;gap:10px}.demo-footer p{margin:0}.demo-footer a{color:var(--accent)}
  @media(max-width:900px){.decision-layout,.retained-case{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:840px){.demo-steps{grid-template-columns:repeat(3,minmax(0,1fr))}.demo-steps button::after{display:none}.candidate-grid,.discover-candidates{grid-template-columns:1fr}.configuration-grid{grid-template-columns:1fr}}
  @media(max-width:760px){
    .demo-hero h1{font-size:1.65rem;line-height:1.14}.demo-hero.started{display:flex;flex-wrap:wrap;align-items:baseline;gap:9px}.demo-hero.started .eyebrow{flex:0 0 auto;margin:0}.demo-hero.started h1{margin:0;font-size:var(--text-md);letter-spacing:-.025em}.demo-hero.started .hero-full-title{display:none}.demo-hero.started .hero-compact-title{display:inline}
    .step-picker{display:flex;align-items:center;justify-content:space-between;margin-top:10px;gap:12px}
    .step-picker strong{font-size:var(--text-lg)}
    .step-picker button{min-height:44px;scroll-margin-block:6px}
    .demo-steps{display:none;grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr));margin:8px 0}
    .demo-steps.expanded{display:grid}
    .demo-steps button{min-height:48px;gap:4px;padding:6px 4px}
    .stage-copy strong,.stage-copy small{white-space:normal;overflow-wrap:anywhere}
    .demo-stage-summary{border:0;margin-bottom:7px;padding:0}.demo-stage-summary strong{color:var(--muted);font:500 var(--text-xs) var(--font-sans)}.demo-stage-summary span{display:none}.demo-actions{min-height:0;align-items:center;flex-direction:row;gap:9px;margin-bottom:9px}.demo-actions button{flex:0 0 auto;padding:7px 9px}.demo-actions span{line-height:1.35}
    .demo-panel{min-height:0;padding:16px}.demo-panel:not(.card){padding-inline:0}.demo-panel>h2{font-size:1.35rem}.demo-panel dl,.case-grid{grid-template-columns:1fr}.configuration-grid{grid-template-columns:minmax(0,1fr);gap:1px;margin:16px 0;padding:1px;background:var(--border)}.configuration-grid article{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:10px;padding:9px 11px;border:0;border-radius:0;background:var(--panel)}.configuration-grid strong{margin-top:0;text-align:right}
    .demo-footer,.demo-footer>div,.handoff-row{align-items:flex-start;flex-direction:column}.demo-decision-brief header,.coverage-note{align-items:flex-start;flex-direction:column}.coverage-note span{text-align:left}.demo-decision-brief{padding:14px}.demo-decision-brief dl,.retained-case dl{grid-template-columns:repeat(2,minmax(0,1fr))}.decision-layout{gap:10px}.lookup-handoff{align-items:stretch;flex-direction:column;gap:10px}.lookup-handoff span{flex:auto}.demo-decision-brief header{gap:var(--space-2)}.lookup-handoff button,.profile-handoff button{width:100%}.lookup-family-stack{gap:9px;margin-top:22px}.lookup-family>h3{margin-bottom:5px}.lookup-family :global(.family-summary){align-items:center;flex-direction:row;gap:8px;padding:10px 11px}.lookup-family :global(.metrics){display:none}.lookup-family :global(.section-toggle){font-size:.55rem}.change-list dd{grid-template-columns:minmax(0,1fr)}.change-list dd b{width:100%;min-height:18px}.change-list dd b :global(svg){transform:rotate(90deg)}
  }
  @media(max-width:460px){}
</style>
