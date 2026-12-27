<script lang="ts">
  import ReadingChoice from './ReadingChoice.svelte';
  import LookupEvidenceSection from './LookupEvidenceSection.svelte';
  import LookupFamilySummary from './LookupFamilySummary.svelte';
  import DeferredSurface from './DeferredSurface.svelte';
  import type { LookupSectionControls } from '#lib/controllers/lookup-section-navigation.ts';
  import type { buildLookupRouteAnalysis } from '#lib/analysis/lookup-route-analysis.ts';
  import type { LookupViewModel, LookupHttpResponse } from '#lib/analysis/lookup-response.ts';
  import type { lookupSectionSurfaces } from './lookup-section-surfaces.ts';
  import type {
    SourceRefreshCaseTarget,
    LookupSourceRefreshLedger,
    LookupFreshnessThresholds,
  } from '#lib/analysis/lookup-source-refresh.ts';

  type Analysis = ReturnType<typeof buildLookupRouteAnalysis>;
  let {
    readingTopic=$bindable(''), full=false,
    view,
    analysis,
    surfaces,
    controls,
    original,
    refreshLedger,
    onrefreshchange,
    caseTarget,
    onpolicychange,
  }: {
    readingTopic?:string; full?:boolean;
    view: LookupViewModel;
    analysis: Analysis;
    surfaces: ReturnType<typeof lookupSectionSurfaces>['source-quality'];
    controls: LookupSectionControls;
    original: LookupHttpResponse | null;
    refreshLedger: LookupSourceRefreshLedger | null;
    onrefreshchange: (value: LookupSourceRefreshLedger) => void;
    caseTarget: SourceRefreshCaseTarget;
    onpolicychange: (value: {
      mode: 'task-default' | 'analyst-custom';
      thresholdsDays: LookupFreshnessThresholds;
    }) => void;
  } = $props();
  const { availability, timing: lookupTiming } = $derived(view);
  const {
    evidenceQualityMatrix,
    lookupDecisionFacts,
    lookupSourceRefreshPlan,
    lookupEvidenceDepth,
    lookupSummary,
  } = $derived(analysis);
  const topic=$derived(readingTopic === 'records' ? 'records' : 'quality');
</script>

<LookupEvidenceSection id="source-quality" title="Source quality" family="quality">
  <LookupFamilySummary
    label="Source quality"
    description="Check which sources responded, when they were checked and what each reported."
    coverage={{ complete: evidenceQualityMatrix.completeCount, total: evidenceQualityMatrix.entries.length }}
    metrics={[
      `${evidenceQualityMatrix.completeCount} complete`,
      `${evidenceQualityMatrix.limitedCount} limited`,
      `${evidenceQualityMatrix.entries.length} records`,
    ]}
    expanded={controls.expanded}
    onpreload={controls.onpreload}
    onshow={controls.onshow}
    onhide={controls.onhide}
  />
  {#if controls.expanded && original}
    {#if !full}<ReadingChoice title="Source quality" active={topic} choose={value=>readingTopic=value}
      options={[{key:'quality',label:'Coverage and freshness'},{key:'records',label:'Recorded facts and source routes'}]}/>{/if}
    <div hidden={!full && topic!=='quality'}>
    <DeferredSurface
      load={surfaces.quality.load}
      loadingLabel="Loading source-quality review…"
      unavailableLabel="Source-quality review could not be loaded."
      onready={controls.onready}
      props={{
        matrix: evidenceQualityMatrix,
        lookupDecisionFacts,
        refreshPlan: lookupSourceRefreshPlan,
        original: original,
        refreshLedger: refreshLedger,
        onrefreshchange: onrefreshchange,
        caseTarget,
        depth: lookupEvidenceDepth,
        timing: lookupTiming,
        onpolicychange: onpolicychange,
      }}
    />
    </div>
    <div hidden={!full && topic!=='records'}>
    <DeferredSurface
      load={surfaces.facts.load}
      loadingLabel="Loading evidence facts and diagnostics…"
      unavailableLabel="Evidence facts and diagnostics could not be loaded."
      props={{
        facts: [...lookupSummary.facts],
        diagnostics: [...lookupSummary.diagnostics],
        hasAssessment: availability.applicable !== false,
      }}
    />
    </div>
  {/if}
</LookupEvidenceSection>
