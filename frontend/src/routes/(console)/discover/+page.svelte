<script lang="ts">
  import { sectionStrip } from '#lib/section-strip.ts';
  import FieldGuide from '#lib/components/FieldGuide.svelte';
  import { HANDOFF_SOURCE_LABELS } from '#lib/candidate-handoff-core.ts';
  import { formatEvidenceDate } from '#lib/analysis/evidence-time.ts';
  import { afterNavigate, goto } from '$app/navigation';
  import { getContext, onMount, tick } from 'svelte';
  import DiscoverCandidateResults from '#lib/components/DiscoverCandidateResults.svelte';
  import DiscoverCalibration from '#lib/components/DiscoverCalibration.svelte';
  import DiscoverCtHistory from '#lib/components/DiscoverCtHistory.svelte';
  import DiscoverCertificateGroups from '#lib/components/DiscoverCertificateGroups.svelte';
  import DiscoverFamilyPreview from '#lib/components/DiscoverFamilyPreview.svelte';
  import type { KeyboardLayoutId } from '#lib/analysis/discovery-family-preview.ts';
  import DiscoverIdnPolicyReview from '#lib/components/DiscoverIdnPolicyReview.svelte';
  import BrandScope from '#lib/components/BrandScope.svelte';
  import DiscoverGenerationOptions from '#lib/components/DiscoverGenerationOptions.svelte';
  import PageHeading from '#lib/components/PageHeading.svelte';
  import Pagination from '#lib/components/Pagination.svelte';
  import {
    DEFAULT_GENERATION_PRESET,
    DEFAULT_CUSTOM_MUTATION_FAMILY_IDS,
    DEFAULT_KEYBOARD_LAYOUT,
    estimateTyposquatCandidateCount,
    GENERATION_PRESETS,
    generateTyposquatCandidateSet,
    KEYBOARD_LAYOUTS,
    MAX_CUSTOM_DICTIONARY_TERM_LENGTH,
    MAX_CUSTOM_DICTIONARY_TERMS,
    MAX_CUSTOM_DICTIONARY_TEXT_LENGTH,
    MAX_GENERATED_CANDIDATES,
    MAX_GENERATION_INPUT_LENGTH,
    MAX_GENERATION_TLDS,
    MAX_NAME_VARIANTS,
    MUTATION_FAMILY_IDS,
    MUTATION_LABELS,
    normalizeCustomDictionaryTerms,
    normalizeGenerationTlds,
  } from '#lib/analysis/typosquat-generator.ts';
  import { publicSuffixForAsciiHostname } from '../../../../../packages/analysis/registrable-domain.mts';
  import { activeProfile, retainBrandCandidates, type ActiveBrandProfileSourceState, type BrandProfile } from '#lib/brand-profiles.ts';
  import { discoveryCandidateObservation, scopedCandidateExclusion } from '../../../../../packages/monitoring/brand-candidate-review.mts';
  import { partitionBrandCandidates } from '#lib/analysis/brand-profile-signals.ts';
  import { saveCandidateHandoff, type Candidate } from '#lib/candidate-handoff.ts';
  import {
    LARGE_JSON_RESPONSE_BYTES,
    requestJsonCapped,
    STANDARD_JSON_RESPONSE_BYTES,
  } from '#lib/bounded-json-response.ts';
  import { normalizeCtResponse, ctCandidateMatchesFilter, type CtCertificateGroup } from '#lib/analysis/ct-results.ts';
  import {
    candidateReviewCues as buildCandidateReviewCues,
    sortDiscoverCandidates,
    type CandidateMetadata,
    type CandidateSort,
  } from '#lib/analysis/discover-candidate-sort.ts';
  import { MAX_CT_QUERY_LENGTH, normalizeCtQuery } from '#lib/analysis/ct-query.ts';
  import type { CtHistoryObservationState } from '#lib/analysis/ct-history.ts';
  import { analyzeDomainIdn } from '#lib/analysis/idn-confusables.ts';
  import {
    normalizeRdapNameserverSearchResponse,
    rdapSearchTarget,
    type RdapNameserverSearchView,
  } from '#lib/analysis/rdap-nameserver-search.ts';
  import { clearCtHistory, loadCtHistory, removeCtHistory, saveCtHistorySearch, type CtHistoryEntry, type CtHistoryStore } from '#lib/ct-history.ts';
  import { CAPABILITY_CONTEXT, disabledCapability, type CapabilityGetter } from '#lib/capabilities.ts';
  import {
    MAX_INVESTIGATION_GUIDE_REVIEW_DOMAINS,
    normalizeInvestigationGuideDomain,
  } from '#lib/analysis/investigation-guide.ts';
  import {
    loadInvestigationGuide,
    selectInvestigationGuideReviewDomains,
    updateInvestigationGuideOutcome,
  } from '#lib/investigation-guide.ts';
  import { unavailableLocalContextLabels } from '#lib/local-context-load.ts';
  import { MAX_SHORTLIST_ENTRIES } from '#lib/analysis/shortlist-model.ts';
  import { captureConsoleReferenceScope, readBulkWorkflowState } from '#lib/console-workflow-state.ts';

  type Mode = 'typosquat' | 'keyword' | 'certificate-transparency' | 'nameserver';
  type GenerationPresetId = 'common' | 'impersonation' | 'all' | 'custom';
  type CandidateScope = 'all' | 'review-cues' | 'unicode' | 'mixed' | 'reference' | 'selected';
  const DISCOVER_PAGE_SIZE = 100;
  let mode = $state<Mode>('typosquat');
  let generationPreset = $state<GenerationPresetId>(DEFAULT_GENERATION_PRESET as GenerationPresetId);
  let keyboardLayout = $state<KeyboardLayoutId>(DEFAULT_KEYBOARD_LAYOUT as KeyboardLayoutId);
  let customMutationFamilies = $state<string[]>([...DEFAULT_CUSTOM_MUTATION_FAMILY_IDS]);
  let seed = $state('');
  let tldText = $state('com, net, org');
  let registryScope = $state('com');
  let customDictionaryText = $state('');
  let candidates = $state<Candidate[]>([]);
  const candidateDomains = $derived(candidates.map((candidate) => candidate.domain));
  // Ranks from the popularity list selected in the results panel, carried to
  // Bulk with the list's digest; the list itself never leaves the page.
  let popularity = $state<Readonly<{ listSha256: string; ranks: ReadonlyMap<string, number> }> | null>(null);
  let generatedContext = $state<Candidate[]>([]);
  let excludedOpen = $state(false), excludedPage = $state(1);
  let excludedHeading = $state<HTMLHeadingElement>();
  let selected = $state<Set<string>>(new Set());
  let status = $state('');
  let localContextStatus = $state('');
  let error = $state('');
  let searching = $state(false);
  let filter = $state('');
  let candidateScope = $state<CandidateScope>('all');
  let mutationFilter = $state('');
  let candidateSort = $state<CandidateSort>('review-signals');
  let candidateMetadata = $state<Map<string, CandidateMetadata>>(new Map());
  let profile = $state<BrandProfile|null>(null);
  let profileSourceState = $state<ActiveBrandProfileSourceState>('loading');
  const exclusionReview = $derived.by(() => {
    const admitted = new Set(candidates.map(candidate => candidate.domain));
    const review = partitionBrandCandidates(generatedContext, profile, profileSourceState, scopedDiscoveryMatch);
    // A later profile read must not relabel candidates admitted while that
    // context was unavailable. Only the actual omission is explained here.
    return { ...review, excluded: review.excluded.filter(row => !admitted.has(row.candidate.domain)) };
  });
  const excludedPageCount = $derived(Math.max(1, Math.ceil(exclusionReview.excluded.length / DISCOVER_PAGE_SIZE)));
  const currentExcludedPage = $derived(Math.min(excludedPage, excludedPageCount));
  // Whether the current candidate set came from structured CT provenance.
  let ctResultKind = $state<'structured'|null>(null);
  let ctHistory = $state<CtHistoryStore>({ version: 3, entries: [] });
  let ctNewDomains = $state<Set<string>>(new Set());
  let ctObservationStates = $state<Map<string, CtHistoryObservationState>>(new Map());
  let ctPreviousCheckedAt = $state<string|null>(null);
  let ctNewOnly = $state(false);
  let ctHistoryNotice = $state('');
  let ctCertificateGroups = $state<CtCertificateGroup[]>([]);
  let ctCertificateGroupsTruncated = $state(false);
  let rdapSearchSummary = $state<RdapNameserverSearchView|null>(null);
  let page = $state(1), batch=$state(50), sameStem=$state(false), editGeneration=$state(false);
  $effect(()=>{if(candidates.length)editGeneration=false});
  const capabilityReport=getContext<CapabilityGetter>(CAPABILITY_CONTEXT);
  const ctDisabled=$derived(disabledCapability(capabilityReport?.()||null,'certificate_transparency'));
  const rdapSearchDisabled=$derived(disabledCapability(capabilityReport?.()||null,'rdap_nameserver_search'));
  // Monotonic request token: a slower, older CT response can never overwrite a
  // newer completed search (or a mode switch that invalidated it).
  let searchToken = 0;
  // The in-flight CT request, so switching tabs (or a new search) can cancel it
  // and never leave the UI stuck in its loading/disabled state.
  let searchController: AbortController | null = null;

  // Invalidates and aborts any in-flight CT search and clears its loading
  // state. Called on every mode switch and before starting a new search.
  function cancelHostedSearch() {
    searchToken++;
    searchController?.abort();
    searchController = null;
    searching = false;
  }
  const mutationLabels:Record<string,string> = {
    ...MUTATION_LABELS,
    rdap_nameserver_search: 'Registry nameserver result',
  };
  const generationPresets = Object.values(GENERATION_PRESETS) as Array<{
    id: GenerationPresetId;
    label: string;
    description: string;
  }>;
  const keyboardLayouts = Object.values(KEYBOARD_LAYOUTS) as Array<{ id: KeyboardLayoutId; label: string }>;
  const mutationFamilyOptions = MUTATION_FAMILY_IDS.map((id) => ({
    id,
    label: mutationLabels[id] || id.replaceAll('_', ' '),
    advanced: id === 'unicode_homoglyph_depth_2',
  }));
  const maxTldTextLength = 2_048;

  const mutationOptions = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const candidate of candidates) {
      for (const mutationType of candidate.mutationTypes) {
        counts.set(mutationType, (counts.get(mutationType) || 0) + 1);
      }
    }
    return [...counts]
      .map(([value, count]) => ({ value, count, label: mutationLabels[value] || value.replaceAll('_', ' ') }))
      .sort((left, right) => left.label.localeCompare(right.label));
  });
  const candidateScopeCounts = $derived.by(() => {
    let reviewCues = 0;
    let unicode = 0;
    let mixed = 0;
    let reference = 0;
    for (const candidate of candidates) {
      const metadata = candidateMetadata.get(candidate.domain);
      if (candidateReviewCues(candidate).length) reviewCues += 1;
      if (metadata?.hasIdn) unicode += 1;
      if (metadata?.mixedScript) mixed += 1;
      if (metadata?.referenceDomains.length) reference += 1;
    }
    return { reviewCues, unicode, mixed, reference, selected: selected.size };
  });
  function candidateReviewCues(candidate: Candidate): string[] {
    return buildCandidateReviewCues(candidate, candidateMetadata.get(candidate.domain));
  }
  const visible = $derived.by(() => {
    const filtered = candidates.filter((candidate) => {
      const metadata = candidateMetadata.get(candidate.domain);
      if (!ctCandidateMatchesFilter(candidate, filter) || (ctNewOnly && !ctNewDomains.has(candidate.domain))) return false;
      if (mutationFilter && !candidate.mutationTypes.includes(mutationFilter)) return false;
      if (candidateScope === 'review-cues' && !candidateReviewCues(candidate).length) return false;
      if (candidateScope === 'unicode' && !metadata?.hasIdn) return false;
      if (candidateScope === 'mixed' && !metadata?.mixedScript) return false;
      if (candidateScope === 'reference' && !metadata?.referenceDomains.length) return false;
      if (candidateScope === 'selected' && !selected.has(candidate.domain)) return false;
      return true;
    });
    const sorted=sortDiscoverCandidates(filtered,candidateSort,candidateMetadata);
    if(!sameStem)return sorted;
    const byStem=new Map<string,Candidate[]>();
    for(const row of sorted){
      const stem=row.domain.split('.')[0]!;
      const group=byStem.get(stem)??[];
      group.push(row); byStem.set(stem,group);
    }
    return Array.from(byStem.values()).flat();
  });
  const pageCount = $derived(Math.max(1, Math.ceil(visible.length / batch)));
  const currentPage = $derived(Math.min(page, pageCount));
  const pagedVisible = $derived(visible.slice((currentPage - 1) * batch, currentPage * batch));
  const idnPolicyCandidates = $derived(candidates.map((candidate) => ({
    domain: candidate.domain,
    unicodeDomain: candidateMetadata.get(candidate.domain)?.unicodeDomain || '',
  })));
  const selectedCandidates = $derived(candidates.filter((c) => selected.has(c.domain)));
  let retainingCandidates = $state(false);
  let shortlisting = $state(false);
  let shortlistStatus = $state('');
  let shortlistSaved = $state(false);
  let mounted = false;
  async function shortlistSelected() {
    if (shortlisting || !selectedCandidates.length || selectedCandidates.length > MAX_SHORTLIST_ENTRIES) return;
    const domains = selectedCandidates.map(candidate => candidate.domain);
    const batch = candidates;
    const owner = captureConsoleReferenceScope();
    const current = () => {
      const scope = captureConsoleReferenceScope();
      return mounted && batch === candidates && owner.workspaceId === scope.workspaceId && owner.generation === scope.generation;
    };
    shortlisting = true;
    shortlistStatus = '';
    shortlistSaved = false;
    try {
      const { shortlistCandidateDomains, candidateShortlistSummary } = await import('#lib/shortlist.ts');
      if (!current()) return;
      const result = await shortlistCandidateDomains(domains);
      if (!current()) return;
      shortlistStatus = candidateShortlistSummary(result);
      shortlistSaved = result.added + result.retained > 0;
    } catch (cause) {
      if (current()) shortlistStatus = cause instanceof Error ? cause.message : 'Could not save the selection to Shortlist.';
    } finally {
      shortlisting = false;
    }
  }
  async function retainSelectedCandidates() {
    if (!profile || profileSourceState !== 'ready' || retainingCandidates) return;
    const selectedProfile = profile;
    const submittedCandidates = candidates;
    const submittedSelection = selected;
    const submittedSearchToken = searchToken;
    const ownsPresentation = () => mounted && searchToken === submittedSearchToken && profile === selectedProfile;
    const submitted = [...selectedCandidates];
    const observedAt = new Date().toISOString();
    retainingCandidates = true;
    try {
      const observations = submitted.map(candidate => discoveryCandidateObservation(candidate, selectedProfile, observedAt)).filter(value => value !== null);
      const unretained = submitted.filter(candidate => !observations.some(observation => observation.domain === candidate.domain));
      const outcomes = await retainBrandCandidates(selectedProfile.id, observations);
      if (!ownsPresentation()) return;
      status = `${outcomes.filter(row => row.state === 'retained').length} candidate domains retained for Brand review; ${outcomes.filter(row => row.state === 'rejected').length + unretained.length} rejected. No collection was authorised.${unretained.length ? ` Matching/provenance bound rejected: ${unretained.map(candidate => candidate.domain).join(', ')}.` : ''}${outcomes.some(row => row.state === 'rejected') ? ` Rejected: ${outcomes.filter(row => row.state === 'rejected').map(row => `${row.domain}: ${row.reason}`).join('; ')}.` : ''}`;
      if (candidates === submittedCandidates && selected === submittedSelection
        && !unretained.length && outcomes.every(row => row.state === 'retained')) await goto('/brands#brand-candidate-review');
    } catch (cause) { if (ownsPresentation()) error = cause instanceof Error ? cause.message : 'The selected candidate provenance could not be retained.'; }
    finally { retainingCandidates = false; }
  }
  const selectedVisibleCount = $derived(visible.reduce((count, candidate) => count + Number(selected.has(candidate.domain)), 0));
  const reviewControlsActive = $derived(
    Boolean(filter)
      || candidateScope !== 'all'
      || Boolean(mutationFilter)
      || candidateSort !== (ctResultKind === 'structured' ? 'certificate-newest' : 'review-signals')
      || ctNewOnly,
  );

  // Only Back from this exact, admitted handoff can restore the generated list.
  // The active profile may have changed while Bulk was open.
  let returnToken: string | null = null;
  afterNavigate(navigation => {
    const from = navigation.from?.url;
    if (navigation.type !== 'popstate' || navigation.delta !== -1
      || from?.pathname !== '/bulk' || from.searchParams.get('source') !== 'discover') return;
    returnToken = from.searchParams.get('handoff');
    restoreGeneratedList();
  });

  function restoreGeneratedList() {
    if (!returnToken || profileSourceState === 'loading') return;
    const batch = readBulkWorkflowState()?.handoff;
    const token = returnToken;
    returnToken = null;
    if (!mounted || !batch || batch.token !== token || seed || candidates.length
      || mode !== 'typosquat' || searching || error) return;
    if (batch.source !== 'typosquat' && batch.source !== 'keyword') return;
    const generated = batch.generatedCandidates;
    if (!generated?.length || batch.generatedCandidatesTruncated || profileSourceState !== 'ready') {
      status = 'The previous list could not be restored in full. Review the current queue in Bulk.';
      return;
    }
    mode = batch.source;
    seed = generated[0]!.source;
    const review = withoutAllowlisted(generated);
    setResults(review.filtered, 'Returned from Bulk. Current exclusions apply. Generation options have reset.', generated);
    const transferred = new Set(batch.candidates.map(candidate => candidate.domain));
    selected = new Set(review.filtered.map(candidate => candidate.domain).filter(domain => transferred.has(domain)));
  }

  onMount(() => {
    mounted = true;
    void (async()=>{
    const [profileResult,historyResult]=await Promise.allSettled([activeProfile(),loadCtHistory()]);
    if(profileResult.status==='fulfilled'){profile=profileResult.value;profileSourceState='ready';}
    else{profile=null;profileSourceState='unavailable';}
    if(historyResult.status==='fulfilled')ctHistory=historyResult.value;
    const unavailable=unavailableLocalContextLabels([profileResult,historyResult],['profile','certificate history']);
    if(unavailable.length)localContextStatus=`Some saved context could not be loaded (${unavailable.join(', ')}). Candidate generation remains available; reload to retry the missing context.`;
    if (candidates.length) candidateMetadata = buildCandidateMetadata(candidates);
    const guidedDomain = normalizeInvestigationGuideDomain(new URL(window.location.href).searchParams.get('q'));
    restoreGeneratedList();
    if (guidedDomain && !seed) seed = guidedDomain;
    })();
    return () => { mounted = false; cancelHostedSearch(); };
  });

  function candidateSourceReference(candidate: Candidate): string | null {
    const source = candidate.source.trim().toLowerCase().replace(/\.+$/, '');
    if (/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(source) && source.includes('.')) {
      return source;
    } else if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(source)) {
      const tld = publicSuffixForAsciiHostname(candidate.domain);
      if (tld) return `${source}.${tld}`;
    }
    return null;
  }

  function buildCandidateMetadata(next: Candidate[]): Map<string, CandidateMetadata> {
    const metadata = new Map<string, CandidateMetadata>();
    for (const candidate of next.slice(0, MAX_GENERATED_CANDIDATES)) {
      const source = candidateSourceReference(candidate);
      const references = [...new Set([...(source ? [source] : []), ...(profile?.officialDomains ?? [])])].slice(0, 50);
      const analysis = analyzeDomainIdn(candidate.domain, references);
      const referenceDomains = Array.isArray(analysis?.referenceMatches)
        ? analysis.referenceMatches.map((match: { asciiDomain?: unknown }) => String(match.asciiDomain || '')).filter(Boolean).slice(0, 20)
        : [];
      metadata.set(candidate.domain, {
        hasIdn: Boolean(analysis?.hasIdn),
        unicodeDomain: analysis?.hasIdn ? String(analysis.unicodeDomain || '') : '',
        scripts: Array.isArray(analysis?.scripts) ? analysis.scripts.map(String).slice(0, 12) : [],
        mixedScript: Boolean(analysis?.mixedScript),
        referenceDomains,
        // Only attribute the match to the seed when the comparison used no
        // Brand Profile. The candidate source survives edits to the input.
        seedMatch: mode === 'typosquat' && !profile && source && referenceDomains.includes(source) ? source : null,
      });
    }
    return metadata;
  }

  function resetCandidateView(sort: CandidateSort = 'review-signals') {
    filter = '';
    candidateScope = 'all';
    mutationFilter = '';
    candidateSort = sort;
    page = 1;
  }

  function resetCtComparison() {
    ctNewDomains = new Set();
    ctObservationStates = new Map();
    ctPreviousCheckedAt = null;
    ctNewOnly = false;
    ctHistoryNotice = '';
  }

  function historyDate(value: string | null): string {
    return formatEvidenceDate(value, 'No complete baseline');
  }

  function historyDisplayEntries() {
    return ctHistory.entries.map((entry) => ({
      query: entry.query,
      domainCount: entry.domains.length,
      checkCount: entry.history.length,
      updatedLabel: historyDate(entry.updatedAt),
      latestNewCount: entry.history.at(-1)?.newCount || 0,
      everSeenCount: entry.everSeenDomains.length,
      everSeenComplete: entry.everSeenDomainsComplete,
      discardedCheckCount: entry.discardedCheckCount,
      discardedCheckCountKnown: entry.discardedCheckCountKnown,
      discardedCheckCountCapped: entry.discardedCheckCountCapped,
      checks: [...entry.history].reverse().map((event) => ({
        checkedAt: event.checkedAt,
        checkedLabel: historyDate(event.checkedAt),
        resultCount: event.resultCount,
        newCount: event.newCount,
        truncated: event.truncated,
        classificationComplete: event.classificationComplete,
        firstObservedCount: event.firstObservedCount,
        continuingCount: event.continuingCount,
        reappearedCount: event.reappearedCount,
        historyUnknownCount: event.historyUnknownCount,
      })),
    }));
  }

  function tldSelection() {
    const boundedText = tldText.slice(0, maxTldTextLength);
    const normalized = normalizeGenerationTlds(boundedText.split(/[;,\s]+/).filter(Boolean));
    return {
      values: normalized.values,
      truncated: tldText.length > maxTldTextLength || normalized.truncated,
    };
  }

  const generationEstimate = $derived.by(() => {
    if (mode !== 'typosquat' || !seed.trim()) return null;
    return estimateTyposquatCandidateCount(seed, tldSelection().values, {
      preset: generationPreset,
      keyboardLayout,
      dictionaryTerms: customDictionaryText,
      mutationTypes: customMutationFamilies,
    });
  });
  const effectiveMutationFamilies = $derived(
    generationPreset === 'custom'
      ? customMutationFamilies
      : [...(GENERATION_PRESETS[generationPreset]?.mutationTypes ?? [])],
  );
  const keyboardLayoutRelevant = $derived(
    effectiveMutationFamilies.includes('keyboard_substitution')
      || effectiveMutationFamilies.includes('keyboard_insertion'),
  );
  const dictionaryRelevant = $derived(
    effectiveMutationFamilies.includes('dictionary')
      || effectiveMutationFamilies.includes('dictionary_token_replacement'),
  );
  const customDictionary = $derived(normalizeCustomDictionaryTerms(customDictionaryText));

  let configure = $state(false);
  function clearGeneratedResults() {
    candidates = [];
    generatedContext = [];
    selected = new Set();
    status = '';
    error = '';
    candidateMetadata = new Map();
    rdapSearchSummary = null;
    resetCandidateView();
  }

  function selectGenerationPreset(next: GenerationPresetId) {
    if (next === generationPreset) return;
    generationPreset = next;
    clearGeneratedResults();
  }

  function selectKeyboardLayout(next: string) {
    if (!(next in KEYBOARD_LAYOUTS) || next === keyboardLayout) return;
    keyboardLayout = next as KeyboardLayoutId;
    clearGeneratedResults();
  }

  function toggleMutationFamily(id: string) {
    if (!MUTATION_FAMILY_IDS.includes(id)) return;
    customMutationFamilies = customMutationFamilies.includes(id)
      ? customMutationFamilies.filter((value) => value !== id)
      : MUTATION_FAMILY_IDS.filter((value) => value === id || customMutationFamilies.includes(value));
    clearGeneratedResults();
  }

  function setCustomDictionaryText(next: string) {
    const bounded = next.slice(0, MAX_CUSTOM_DICTIONARY_TEXT_LENGTH);
    if (bounded === customDictionaryText) return;
    customDictionaryText = bounded;
    clearGeneratedResults();
  }

  function generateKeywordCandidates(selectedTlds:string[]): Candidate[] {
    const words = seed.trim().toLowerCase().split(/\s+/).map((v) => v.replace(/[^a-z0-9-]/g, '')).filter(Boolean);
    if (!words.length) return [];
    const joined = words.join('');
    const bases = new Set([joined, words.join('-'), `get${joined}`, `my${joined}`, `${joined}hq`, `${joined}app`, `${joined}online`]);
    return [...bases]
      .filter((base) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(base))
      .flatMap((base) => selectedTlds.map((tld) => ({ domain: `${base}.${tld}`, source: seed.trim(), mutationTypes: ['keyword'] })))
      .filter(candidate => candidate.domain.length <= MAX_GENERATION_INPUT_LENGTH);
  }

  function setResults(
    next: Candidate[],
    message: string,
    context: Candidate[] = next,
    sort: CandidateSort = 'review-signals',
  ) {
    shortlistStatus = '';
    shortlistSaved = false;
    candidates = next;
    generatedContext = context;
    excludedPage = 1;
    selected = new Set();
    candidateMetadata = buildCandidateMetadata(next);
    status = message;
    error = '';
    resetCandidateView(sort);
  }

  function withoutAllowlisted(next: Candidate[]) {
    const result = partitionBrandCandidates(next, profile, profileSourceState, scopedDiscoveryMatch);
    return { filtered: result.filtered, excluded: result.excluded.length,
      limitation: [result.limitation, result.truncated ? 'Candidate admission was capped; omitted candidates remain unevaluated.' : '']
        .filter(Boolean).map(value => ` ${value}`).join('') };
  }
  function scopedDiscoveryMatch(candidate: Candidate) {
    if (!profile) return null;
    const now = new Date().toISOString(), observation = discoveryCandidateObservation(candidate, profile, now);
    return observation ? scopedCandidateExclusion(observation, profile, now) : null;
  }
  function reapplyCandidateExclusions() {
    if (profileSourceState !== 'ready') return;
    const reviewed = withoutAllowlisted(generatedContext);
    setResults(reviewed.filtered, `Re-evaluated ${generatedContext.length} retained discovery candidates; ${reviewed.excluded} currently excluded. No collection was performed.${reviewed.limitation}`, generatedContext);
  }
  async function setExcludedPage(value: number) {
    excludedPage = value;
    await tick();
    excludedHeading?.focus({ preventScroll: true });
  }

  function useProfile() {
    if (!profile) return;
    seed = profile.officialDomains[0] || profile.productNames[0] || profile.name;
    if (profile.tlds.length) tldText = profile.tlds.join(', ');
    error = '';
    status = `Loaded discovery defaults from ${profile.name}.`;
  }

  function selectMode(next: Mode) {
    if (next !== mode) resetMethod(next);
  }
  function resetMethod(next:Mode){cancelHostedSearch();mode=next;candidates=[];generatedContext=[];selected=new Set();candidateMetadata=new Map();status='';error='';ctResultKind=null;ctCertificateGroups=[];ctCertificateGroupsTruncated=false;rdapSearchSummary=null;resetCandidateView();resetCtComparison();}
  function tabKeydown(event:KeyboardEvent){const order:Mode[]=['typosquat','keyword','certificate-transparency','nameserver'];const current=order.indexOf(mode);let index=-1;if(event.key==='ArrowRight')index=(current+1)%order.length;else if(event.key==='ArrowLeft')index=(current+order.length-1)%order.length;else if(event.key==='Home')index=0;else if(event.key==='End')index=order.length-1;if(index<0)return;const nextMode=order[index];if(!nextMode)return;event.preventDefault();selectMode(nextMode);const tablist=(event.currentTarget as HTMLButtonElement).closest('[role="tablist"]');requestAnimationFrame(()=>tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus());}

  function generate() {
    cancelHostedSearch(); ctResultKind = null; ctCertificateGroups = []; ctCertificateGroupsTruncated = false; rdapSearchSummary = null; resetCtComparison();
    if (!seed.trim()) { error = 'Enter a brand, domain, or keyword.'; return; }
    const selection = tldSelection();
    if (!selection.values.length && !seed.includes('.')) { error = 'Enter at least one valid TLD.'; return; }
    if (mode === 'keyword') {
      const generated=generateKeywordCandidates(selection.values.slice(0, MAX_GENERATION_TLDS));
      if (!generated.length) {
        error = 'Enter a shorter keyword that can form a valid domain label.';
        candidates = []; generatedContext = []; selected = new Set(); status = '';
        return;
      }
      const { filtered, excluded, limitation } = withoutAllowlisted(generated);
      const capNote = selection.truncated ? ' Generation limits were reached; narrow the TLD list for complete coverage.' : '';
      setResults(filtered, `Generated ${filtered.length} naming candidates${excluded ? `; excluded ${excluded} exact profile match${excluded===1?'':'es'}` : ''}.${limitation}${capNote}`, generated);
      void focusGeneratedCandidates();
      return;
    }
    if (generationPreset === 'custom' && customMutationFamilies.length === 0) {
      error = 'Select at least one custom mutation family.';
      return;
    }
    const result = generateTyposquatCandidateSet(seed, selection.values, {
      preset: generationPreset,
      keyboardLayout,
      dictionaryTerms: customDictionaryText,
      mutationTypes: customMutationFamilies,
    });
    if (!result.inputValid) {
      error = 'Enter a valid brand label or registrable domain, without a subdomain or URL.';
      candidates = []; generatedContext = []; selected = new Set(); status = '';
      return;
    }
    const generated = result.candidates as Array<{domain:string;source:string;mutationTypes:string[]}>;
    const { filtered, excluded, limitation } = withoutAllowlisted(generated);
    const capped = result.truncated || (!seed.includes('.') && selection.truncated);
    const capNote = capped ? ' Generation limits were reached; narrow the seed, dictionary, or TLD list for complete coverage.' : '';
    const dictionaryNote = dictionaryRelevant && customDictionary.rejectedCount
      ? ` Ignored ${customDictionary.rejectedCount} invalid custom dictionary term${customDictionary.rejectedCount===1?'':'s'}.`
      : '';
    const advancedNote = result.advancedConfusable
      ? ` Advanced two-character confusables generated ${result.advancedConfusable.generated} label variant${result.advancedConfusable.generated===1?'':'s'}; excluded ${result.advancedConfusable.omittedByPolicy} cross-script or invalid combination${result.advancedConfusable.omittedByPolicy===1?'':'s'} by policy${result.advancedConfusable.omittedByBudget ? ` and omitted ${result.advancedConfusable.omittedByBudget} lower-ranked label variant${result.advancedConfusable.omittedByBudget===1?'':'s'} at the active budgets` : ''}.`
      : '';
    setResults(filtered, `Generated ${filtered.length} explainable lookalike variants${excluded ? `; excluded ${excluded} exact profile match${excluded===1?'':'es'}` : ''}.${limitation}${dictionaryNote}${advancedNote}${capNote}`, generated);
    void focusGeneratedCandidates();
  }

  async function focusGeneratedCandidates() {
    if (!candidates.length) return;
    const origin = document.activeElement;
    await tick();
    if (!mounted || document.activeElement !== origin) return;
    const heading = document.getElementById('discover-candidates-title');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  }

  async function searchCt() {
    if (ctDisabled) { error = ctDisabled.reason || 'Certificate Transparency search is disabled by deployment policy.'; return; }
    let query: string;
    try { query = normalizeCtQuery(seed); }
    catch (cause) { error = cause instanceof Error ? cause.message : 'Enter a valid certificate-log keyword.'; return; }
    if (!query) { error = 'Enter a brand or keyword to search.'; return; }
    // Supersede and abort any earlier in-flight search before starting.
    cancelHostedSearch();
    const token = searchToken;
    const controller = new AbortController();
    searchController = controller;
    rdapSearchSummary = null;
    ctCertificateGroups = [];
    ctCertificateGroupsTruncated = false;
    searching = true; error = ''; status = 'Searching Certificate Transparency logs…'; resetCtComparison();
    try {
      const { response, body: rawBody } = await requestJsonCapped(
        `/api/ct-search?q=${encodeURIComponent(query)}`,
        { signal: controller.signal },
        { maximumBytes: LARGE_JSON_RESPONSE_BYTES, timeoutMs: 40_000 },
      );
      const body = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
        ? rawBody as Record<string, unknown>
        : {};
      if (token !== searchToken) return; // a newer search or a mode switch superseded this one
      if (!response.ok) throw new Error((body.error as string) || `Search failed (${response.status})`);
      const { candidates: next, certificateGroups, certificateGroupsTruncated, certCount, truncated } = normalizeCtResponse(body, query);
      ctCertificateGroups = certificateGroups;
      ctCertificateGroupsTruncated = certificateGroupsTruncated;
      const { filtered, excluded, limitation } = withoutAllowlisted(next);
      ctResultKind = 'structured';
      const noun = 'registrable domain';
      let historySummary = '';
      try {
        const result = await saveCtHistorySearch(query, next.map((candidate)=>candidate.domain), { certificateCount: certCount, truncated });
        if (token !== searchToken) return;
        ctHistory = result.store;
        const visibleDomains = new Set(filtered.map((candidate)=>candidate.domain));
        ctNewDomains = new Set(result.comparison.newDomains.filter((domain)=>visibleDomains.has(domain)));
        const observationStates = new Map<string, CtHistoryObservationState>();
        if (result.comparison.classificationComplete) {
          for (const domain of result.comparison.firstObservedDomains) observationStates.set(domain, 'first_observed');
          for (const domain of result.comparison.continuingDomains) observationStates.set(domain, 'continuing');
          for (const domain of result.comparison.reappearedDomains) observationStates.set(domain, 'reappeared');
          for (const domain of result.comparison.historyUnknownDomains) observationStates.set(domain, 'history_unknown');
        } else {
          for (const domain of next.map((candidate) => candidate.domain)) observationStates.set(domain, 'unclassified_partial');
        }
        ctObservationStates = observationStates;
        ctPreviousCheckedAt = result.comparison.previousCheckedAt;
        const visibleNewCount = ctNewDomains.size;
        const visibleFirstCount = result.comparison.firstObservedDomains.filter((domain)=>visibleDomains.has(domain)).length;
        const visibleContinuingCount = result.comparison.continuingDomains.filter((domain)=>visibleDomains.has(domain)).length;
        const visibleReappearedCount = result.comparison.reappearedDomains.filter((domain)=>visibleDomains.has(domain)).length;
        const visibleUnknownCount = result.comparison.historyUnknownDomains.filter((domain)=>visibleDomains.has(domain)).length;
        if (result.comparison.hasBaseline) {
          historySummary = result.comparison.classificationComplete
            ? ` ${visibleFirstCount} first observed · ${visibleReappearedCount} reappeared · ${visibleContinuingCount} continuing since the previous complete search on ${historyDate(result.comparison.previousCheckedAt)}.${visibleUnknownCount ? ` ${visibleUnknownCount} cannot be classified because earlier history is incomplete.` : ''}`
            : ` At least ${visibleNewCount} not in the previous complete search on ${historyDate(result.comparison.previousCheckedAt)}; capped results were not classified.`;
          if (!result.comparison.baselineUpdated) historySummary += ' Capped results did not replace that baseline or the ever-seen set.';
        } else if (result.comparison.baselineUpdated) {
          historySummary = ` Saved as the first local baseline for this search; ${visibleFirstCount} domain${visibleFirstCount === 1 ? '' : 's'} first observed locally.`;
        } else {
          historySummary = ' Results were capped, so no local baseline or reappearance classification was created.';
        }
      } catch (cause) {
        if (token !== searchToken) return;
        ctHistoryNotice = cause instanceof Error ? cause.message : 'Certificate search history is unavailable.';
      }
      if (token !== searchToken) return;
      setResults(filtered, `Found ${filtered.length} ${noun}${filtered.length===1?'':'s'} from ${certCount} certificate log row${certCount===1?'':'s'}${excluded ? `; excluded ${excluded} exact profile match${excluded===1?'':'es'}` : ''}${truncated ? ' (results partial or capped)' : ''}.${limitation}${historySummary}`, next, 'certificate-newest');
    } catch (cause) {
      // A superseding search / mode switch (which aborts this fetch) owns the UI
      // state now; do nothing so we neither clear its results nor its loading flag.
      if (token !== searchToken) return;
      // Clear any prior results so stale metadata is never shown as belonging
      // to this failed query.
      ctResultKind = null; ctCertificateGroups = []; ctCertificateGroupsTruncated = false; candidates = []; generatedContext = []; selected = new Set(); resetCtComparison();
      error = cause instanceof Error ? cause.message : 'Certificate search failed'; status = '';
    } finally {
      if (token === searchToken) { searching = false; searchController = null; }
    }
  }

  function rdapSearchStatusMessage(summary:RdapNameserverSearchView) {
    const scope = `.${summary.registryScope}`;
    if (summary.state === 'unsupported') return `${scope} did not advertise a usable RDAP nameserver-search result. No broader absence conclusion was made.`;
    if (summary.state === 'rate_limited') return `${scope} temporarily rate-limited the nameserver search. No result set was inferred.`;
    if (summary.state === 'unavailable') return `${scope} nameserver search was unavailable. No result set was inferred.`;
    if (summary.state === 'no_results') return `${scope} returned no matching domain objects in this request. This is still registry-scoped, not an internet-wide absence result.`;
    const qualifier = summary.state === 'partial' || summary.truncated ? 'bounded partial' : 'bounded';
    return `${scope} returned ${summary.resultCount} ${qualifier} domain result${summary.resultCount===1?'':'s'} for this nameserver.`;
  }

  async function searchNameserver() {
    if (rdapSearchDisabled) { error = rdapSearchDisabled.reason || 'RDAP nameserver search is disabled by deployment policy.'; return; }
    const target = rdapSearchTarget(seed, registryScope);
    if (!target) { error = 'Enter a nameserver hostname and one registry suffix.'; return; }
    const { nameserver, registryScope: scope } = target;
    cancelHostedSearch();
    const token = searchToken;
    const controller = new AbortController();
    searchController = controller;
    searching = true;
    error = '';
    status = 'Searching the selected registry…';
    rdapSearchSummary = null;
    resetCtComparison();
    try {
      const { response, body } = await requestJsonCapped(
        `/api/rdap-nameserver-search?nameserver=${encodeURIComponent(nameserver)}&scope=${encodeURIComponent(scope)}`,
        { signal: controller.signal },
        { maximumBytes: STANDARD_JSON_RESPONSE_BYTES, timeoutMs: 40_000 },
      );
      if (token !== searchToken) return;
      if (!response.ok) {
        const message = body && typeof body === 'object' && !Array.isArray(body)
          ? String((body as Record<string, unknown>).error || '')
          : '';
        throw new Error(message || `Registry search failed (${response.status})`);
      }
      const summary = normalizeRdapNameserverSearchResponse(body, target);
      if (!summary) throw new Error('The server returned an invalid nameserver-search response.');
      rdapSearchSummary = summary;
      ctResultKind = null;
      const next:Candidate[] = summary.domains.map((domain) => ({
        domain: domain.domain,
        source: summary.nameserver,
        mutationTypes: ['rdap_nameserver_search'],
      }));
      const { filtered, excluded, limitation } = withoutAllowlisted(next);
      const excludedNote = excluded ? ` Excluded ${excluded} exact profile match${excluded===1?'':'es'}.` : '';
      setResults(filtered, `${rdapSearchStatusMessage(summary)}${excludedNote}${limitation}`, next, 'generated');
    } catch (cause) {
      if (token !== searchToken) return;
      rdapSearchSummary = null;
      candidates = [];
      generatedContext = [];
      selected = new Set();
      error = cause instanceof Error ? cause.message : 'Registry search failed';
      status = '';
    } finally {
      if (token === searchToken) { searching = false; searchController = null; }
    }
  }

  function useHistoryEntry(entry:CtHistoryEntry) {
    resetMethod('certificate-transparency');
    seed = entry.query;
  }

  async function deleteHistoryEntry(entry:CtHistoryEntry) {
    if (!confirm(`Forget the saved Certificate Transparency baseline and history for “${entry.query}”?`)) return;
    try {
      ctHistory = await removeCtHistory(entry);
      resetCtComparison();
    } catch (cause) {
      ctHistoryNotice = cause instanceof Error ? cause.message : 'Could not remove Certificate Transparency history.';
    }
  }

  async function deleteAllHistory() {
    const reviewed = ctHistory;
    if (!confirm('Delete every saved Certificate Transparency baseline and check history?')) return;
    try {
      ctHistory = await clearCtHistory(reviewed);
      resetCtComparison();
    } catch (cause) {
      ctHistoryNotice = cause instanceof Error ? cause.message : 'Could not clear Certificate Transparency history.';
    }
  }

  function useHistoryQuery(query:string) {
    const entry = ctHistory.entries.find((candidate) => candidate.query === query);
    if (entry) useHistoryEntry(entry);
  }

  function deleteHistoryQuery(query:string) {
    const entry = ctHistory.entries.find((candidate) => candidate.query === query);
    if (entry) return deleteHistoryEntry(entry);
  }

  function toggle(domain: string) {
    const next = new Set(selected);
    if (next.has(domain)) next.delete(domain); else next.add(domain);
    selected = next;
  }

  function selectMatching(checked: boolean) {
    const next = new Set(selected);
    for (const candidate of visible) checked ? next.add(candidate.domain) : next.delete(candidate.domain);
    selected = next;
  }

  function resetReviewControls() {
    resetCandidateView(ctResultKind === 'structured' ? 'certificate-newest' : 'review-signals');
    ctNewOnly = false;
  }

  function setFilter(value: string) {
    filter = value;
    page = 1;
  }

  function setCandidateScope(value: CandidateScope) {
    candidateScope = value;
    page = 1;
  }

  function setMutationFilter(value: string) {
    mutationFilter = value;
    page = 1;
  }

  function setCandidateSort(value: CandidateSort) {
    candidateSort = value;
    page = 1;
  }

  function toggleNewOnly() {
    ctNewOnly = !ctNewOnly;
    page = 1;
  }

  function setPage(value: number) {
    page = Math.min(pageCount, Math.max(1, Math.trunc(value)));
  }

  function candidateDisplayRows() {
    return pagedVisible.map((candidate) => {
      const metadata = candidateMetadata.get(candidate.domain);
      return {
        domain: candidate.domain,
        comparisonName: mode === 'typosquat' ? candidateSourceReference(candidate) : null,
        mutationLabel: candidate.mutationTypes.map((type) => mutationLabels[type] || type.replaceAll('_', ' ')).join(' · '),
        reviewCues: candidateReviewCues(candidate),
        selected: selected.has(candidate.domain),
        ctObservationState: ctObservationStates.get(candidate.domain) ?? null,
        unicodeDomain: metadata?.unicodeDomain || '',
        scripts: metadata?.scripts || [],
        mixedScript: Boolean(metadata?.mixedScript),
        referenceDomains: metadata?.referenceDomains || [],
        seedMatch: metadata?.seedMatch ?? null,
        certificateEvidence: candidate.certificateTransparency ? {
          certificateCount: candidate.certificateTransparency.certificateCount,
          firstObservedAt: candidate.certificateTransparency.firstObservedAt,
          lastObservedAt: candidate.certificateTransparency.lastObservedAt,
          hostnames: candidate.certificateTransparency.hostnames.map(String),
          validityRange: candidate.certificateTransparency.firstValidFrom && candidate.certificateTransparency.lastValidFrom
            ? { first: candidate.certificateTransparency.firstValidFrom, last: candidate.certificateTransparency.lastValidFrom } : null,
        } : null,
      };
    });
  }

  async function sendToBulk() {
    if (!selectedCandidates.length) return;
    const ranked = popularity;
    const handoffCandidates = ranked
      ? selectedCandidates.map((candidate) => {
        const rank = ranked.ranks.get(candidate.domain);
        return rank === undefined ? candidate : { ...candidate, popularityRank: { rank, listSha256: ranked.listSha256 } };
      })
      : selectedCandidates;
    const handoffResult = saveCandidateHandoff(mode, handoffCandidates, generatedContext);
    if (!handoffResult.saved) {
      error = handoffResult.reason === 'too_large'
        ? 'The selected candidates are too large to transfer safely. Reduce the selection and try again.'
        : 'This browser could not retain the selected candidates for Bulk. Check site-storage access and try again.';
      return;
    }
    const guide = loadInvestigationGuide();
    const discoverStage = guide?.stages.find((stage) => stage.id === 'discover');
    if (guide?.recipeId === 'brand_sweep' && discoverStage?.outcome === 'pending') {
      const selectedDomains = selectedCandidates.map((candidate) => candidate.domain);
      try {
        const retainedGuide = selectInvestigationGuideReviewDomains(selectedDomains);
        const expectedRetainedDomains = selectedDomains.slice(0, MAX_INVESTIGATION_GUIDE_REVIEW_DOMAINS);
        const retainedSelectionMatches = retainedGuide?.reviewDomains.length === expectedRetainedDomains.length
          && retainedGuide.reviewDomains.every((domain, index) => domain === expectedRetainedDomains[index])
          && retainedGuide.reviewDomainsTruncated === (selectedDomains.length > MAX_INVESTIGATION_GUIDE_REVIEW_DOMAINS);
        if (retainedSelectionMatches) updateInvestigationGuideOutcome('discover', 'complete');
      } catch (cause) {
        error = cause instanceof Error ? cause.message : 'Could not retain guide progress. The selected candidates remain available; retry before opening Bulk.';
        return;
      }
    }
    await goto(`/bulk?source=discover&handoff=${handoffResult.token}`);
  }
</script>

<svelte:head><title>Discover · WHOISleuth</title></svelte:head>
<PageHeading guide="discover" eyebrow="Investigate" title="Discover" />

{#if candidates.length && ['typosquat','keyword'].includes(mode)}
  <div class="discovery-edit wide-action"><strong>{generatedContext[0]?.source ?? seed}</strong> · {mode==='typosquat'?'Lookalikes':mode}
    <button type="button" class="text-link" aria-expanded={editGeneration} onclick={()=>editGeneration=!editGeneration}>{editGeneration?'Hide inputs':'Edit inputs'}</button>
  </div>
{/if}
<section class={['controls card',{foldInputs:candidates.length&&!editGeneration&&!error&&['typosquat','keyword'].includes(mode)}]}>
  {#if mode==='certificate-transparency'&&ctDisabled}<p class="feature-disabled" role="note">{ctDisabled.reason||'Certificate Transparency search is disabled by deployment policy.'}</p>{/if}
  {#if mode==='nameserver'&&rdapSearchDisabled}<p class="feature-disabled" role="note">{rdapSearchDisabled.reason||'RDAP nameserver search is disabled by deployment policy.'}</p>{/if}
  {#if profile&&mode!=='nameserver'}<BrandScope {profile} note="Results leave out exact matches to its official, partner and allowlisted domains, and its current exceptions."><button class="btn small" onclick={useProfile}>Use profile defaults</button></BrandScope>{/if}
  <div class="modes section-strip" {@attach sectionStrip} role="tablist" aria-label="Discovery method">
    {#each ['typosquat', 'keyword', 'certificate-transparency', 'nameserver'] as method}
      {const id = $derived(method as Mode)}
      <button id={`discovery-tab-${id}`} role="tab" aria-controls="discovery-method-panel" aria-selected={mode===id} tabindex={mode===id?0:-1} class={{ active: mode===id }} onclick={()=>selectMode(id)} onkeydown={tabKeydown}>{HANDOFF_SOURCE_LABELS[id]}</button>
    {/each}
  </div>
  <div id="discovery-method-panel" role="tabpanel" aria-labelledby={`discovery-tab-${mode}`}>
  <div class="fields">
    <label class="field">{mode==='keyword' ? 'Keyword' : mode==='certificate-transparency' ? 'Certificate-log keyword' : mode==='nameserver' ? 'Nameserver hostname' : 'Brand or domain'}<input id="discovery-seed" bind:value={seed} maxlength={mode==='certificate-transparency'?MAX_CT_QUERY_LENGTH:mode==='nameserver'?1024:MAX_GENERATION_INPUT_LENGTH} aria-describedby={mode==='certificate-transparency'?'ct-query-guidance':mode==='nameserver'?'rdap-search-guidance':undefined} placeholder={mode==='typosquat'?'example.com':mode==='nameserver'?'ns1.example.net':'Example brand'}></label>
    {#if mode==='nameserver'}<label class="field">Registry suffix<input bind:value={registryScope} maxlength="128" aria-describedby="rdap-search-guidance" placeholder="com"></label>{:else if mode!=='certificate-transparency'}<label class="field">TLDs<input bind:value={tldText} maxlength={maxTldTextLength} aria-describedby="generation-limits" placeholder="com, net, org"></label>{/if}
  </div>
  {#if mode==='typosquat'}
    <button type="button" class="configure text-link" aria-expanded={configure} aria-controls="variant-settings" onclick={()=>configure=!configure}>Configure generation · {generationPreset}</button>
      <div hidden={!configure} id="variant-settings">
      <DiscoverGenerationOptions
      presets={generationPresets}
      selectedPreset={generationPreset}
      selectPreset={(id)=>selectGenerationPreset(id as GenerationPresetId)}
      mutationFamilies={mutationFamilyOptions}
      selectedMutationFamilies={customMutationFamilies}
      {toggleMutationFamily}
      {keyboardLayouts}
      selectedKeyboardLayout={keyboardLayout}
      {keyboardLayoutRelevant}
      {selectKeyboardLayout}
      {dictionaryRelevant}
      dictionaryText={customDictionaryText}
      {setCustomDictionaryText}
      dictionarySummary={customDictionary}
      maxDictionaryTerms={MAX_CUSTOM_DICTIONARY_TERMS}
      maxDictionaryTermLength={MAX_CUSTOM_DICTIONARY_TERM_LENGTH}
      maxDictionaryTextLength={MAX_CUSTOM_DICTIONARY_TEXT_LENGTH}
      estimate={generationEstimate}
      maxTlds={MAX_GENERATION_TLDS}
      maxNameVariants={MAX_NAME_VARIANTS}
      maxCandidates={MAX_GENERATED_CANDIDATES}
    >
      {#snippet preview()}<DiscoverFamilyPreview hasResults={candidates.length > 0} families={effectiveMutationFamilies} {keyboardLayout} />{/snippet}
    </DiscoverGenerationOptions>
      </div>
  {/if}
  {#if mode==='certificate-transparency'}<p class="generation-limits" id="ct-query-guidance">Search public certificate names using a keyword of up to {MAX_CT_QUERY_LENGTH} characters.</p>{/if}
  {#if mode==='nameserver'}<p class="generation-limits" id="rdap-search-guidance">Search the official registry for domains using this nameserver. Results cover that domain ending only and may be incomplete.</p>{/if}
  {#if mode==='keyword'}<p class="generation-limits" id="generation-limits">Generation is bounded to {MAX_GENERATION_TLDS} TLDs, {MAX_NAME_VARIANTS.toLocaleString()} label variants, and {MAX_GENERATED_CANDIDATES.toLocaleString()} candidates per run.</p>{/if}
  <div class="generate-row">
    <button class="primary" onclick={mode==='certificate-transparency'?searchCt:mode==='nameserver'?searchNameserver:generate} disabled={searching||(mode==='certificate-transparency'&&Boolean(ctDisabled))||(mode==='nameserver'&&Boolean(rdapSearchDisabled))}>{searching?'Searching…':mode==='certificate-transparency'?'Search certificates':mode==='nameserver'?'Search registry':'Generate candidates'}</button>
  <FieldGuide terms={['Confusable', 'IDN and Punycode', 'Opportunity score']} />
  </div>
  {#if candidates.length}<a class="candidate-jump" href="#discover-candidates-title">Review candidates</a>{/if}
  {#if ctHistoryNotice}<p class="ct-history-notice" role="status">{ctHistoryNotice}</p>{/if}
  {#if mode==='certificate-transparency' && ctHistory.entries.length}
    <DiscoverCtHistory entries={historyDisplayEntries()} useEntry={useHistoryQuery} deleteEntry={deleteHistoryQuery} clearHistory={deleteAllHistory} />
  {/if}
  {#if mode==='nameserver' && rdapSearchSummary}
    <div class="rdap-search-summary" role="note">
      <strong>Registry-scoped result · .{rdapSearchSummary.registryScope}</strong>
      <span>{rdapSearchSummary.resultCount} returned · {rdapSearchSummary.state.replace('_',' ')} · observed {historyDate(rdapSearchSummary.observedAt)}</span>
      <p>{rdapSearchSummary.limitations[0] || 'This result is limited to the selected registry.'}</p>
    </div>
  {/if}
  </div>
</section>

{#if localContextStatus}<p class="local-context-status" role="status">{localContextStatus}</p>{/if}
{#if error}<p class="error" role="alert">{error}</p>{:else if status}<p class="status" role="status" aria-live="polite">{status}</p>{/if}

{#if mode==='certificate-transparency' && ctCertificateGroups.length}
  <DiscoverCertificateGroups groups={ctCertificateGroups} truncated={ctCertificateGroupsTruncated} />
{/if}

{#if generatedContext.length && (exclusionReview.excluded.length||exclusionReview.limitation||exclusionReview.truncated)}
 <a href="#profile-exclusions">Excluded by profile: {exclusionReview.excluded.length} · Check generation limits</a>
{/if}
{#if candidates.length}
<DiscoverCandidateResults
    selectedCount={selected.size}
    candidateCount={candidates.length}
    continueToBulk={sendToBulk}
    {shortlistSelected}
    {shortlisting}
    {shortlistStatus}
    {shortlistSaved}
    shortlistLimit={MAX_SHORTLIST_ENTRIES}
    {filter}
    {setFilter}
    {candidateScope}
    scopeCounts={candidateScopeCounts}
    setCandidateScope={(value)=>setCandidateScope(value as CandidateScope)}
    {mutationFilter}
    {mutationOptions}
    {setMutationFilter}
    {candidateSort}
    setCandidateSort={(value)=>setCandidateSort(value as CandidateSort)}
    structured={ctResultKind==='structured'}
    previousCheckedAt={ctPreviousCheckedAt}
    newOnly={ctNewOnly}
    newCount={ctNewDomains.size}
    {toggleNewOnly}
    {selectMatching}
    {selectedVisibleCount}
    {reviewControlsActive}
    {resetReviewControls}
    rows={candidateDisplayRows()}
    candidateDomains={candidateDomains}
    onpopularitychange={(value) => popularity = value}
    visibleCount={visible.length}
    {currentPage}
    {pageCount}
    pageSize={batch} onsize={(size:number)=>{batch=size;page=1}} {sameStem} regroup={(on:boolean)=>{sameStem=on;page=1}}
    {setPage}
    toggleCandidate={toggle}
  >
    {#snippet brandRetention()}
      <section class="candidate-retention" aria-labelledby="discover-brand-retention">
        <h3 class="sr-only" id="discover-brand-retention">Review before monitoring</h3>
        {#if profile}
          <p>Keep up to 200 names in {profile.name}. No scan runs.</p>
        {:else}
          <p>Choose a Brand Profile to retain names.</p>
        {/if}
        <button class="btn" disabled={!profile || profileSourceState !== 'ready' || !selectedCandidates.length || selectedCandidates.length > 200 || retainingCandidates}
          onclick={() => void retainSelectedCandidates()}>Retain selected for Brand review</button>
      </section>
    {/snippet}
    {#snippet calibration()}
      {#if mode === 'typosquat'}
        {#key candidates}<DiscoverCalibration selection={selectedCandidates} />{/key}
      {/if}
    {/snippet}
  </DiscoverCandidateResults>
{/if}
{#if generatedContext.length}
  <details id="profile-exclusions" class="excluded-candidates card" ontoggle={event => { excludedOpen = event.currentTarget.open; }}>
    <summary>Excluded by exact profile match ({exclusionReview.excluded.length})</summary>
    {#if excludedOpen}
      <h3 tabindex="-1" bind:this={excludedHeading}>Exact profile exclusions</h3>
      <p>Excluded candidates are not queued for collection. For Lookalikes and Name ideas, Bulk also receives the bounded generated set in this tab to calculate coverage. An exclusion does not mark a domain as safe.</p>
      <button class="btn" onclick={reapplyCandidateExclusions} disabled={profileSourceState !== 'ready'}>Re-evaluate retained candidates without collection</button>
      <p>Expired exceptions, changed provenance or a new rule make candidates eligible again.</p>
      {#if exclusionReview.limitation}<p role="status">{exclusionReview.limitation}</p>
      {:else if !exclusionReview.excluded.length}<p>No candidates were excluded from this admitted set.</p>{/if}
      {#if exclusionReview.truncated}<p>Candidate admission was capped. Omitted candidates were not evaluated.</p>{/if}
      <ol aria-label="Excluded discovery candidates">
        {#each exclusionReview.excluded.slice((currentExcludedPage - 1) * DISCOVER_PAGE_SIZE, currentExcludedPage * DISCOVER_PAGE_SIZE) as row}
          <li><strong>{row.candidate.domain}</strong><span>{row.match.reason}: {row.match.matchedDomain}</span></li>
        {/each}
      </ol>
      <Pagination currentPage={currentExcludedPage} pageCount={excludedPageCount} setPage={value => void setExcludedPage(value)} ariaLabel="Excluded candidate pages" />
    {/if}
  </details>
{/if}

{#if candidates.length}
  {#if mode === 'typosquat' || mode === 'keyword'}
    <DiscoverIdnPolicyReview candidates={idnPolicyCandidates} />
  {/if}
  {/if}

<style>
  .candidate-retention{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;min-width:0;margin-top:10px;padding:10px 0 0;border-top:1px solid var(--border);overflow-wrap:anywhere}
  .candidate-retention p{margin:0;color:var(--muted);font-size:var(--text-xs)}
  .candidate-retention button{min-height:44px}
  :global(.secondary-actions) .candidate-retention{margin-top:0;padding:0;border:0}
  :global(.secondary-actions) .candidate-retention button{min-height:36px;font-size:.85rem}
  .excluded-candidates{min-width:0;margin-top:16px;padding:var(--card-pad);font-size:var(--text-xs);line-height:1.55}.excluded-candidates summary{cursor:pointer;overflow-wrap:anywhere}.excluded-candidates p{color:var(--muted);overflow-wrap:anywhere}.excluded-candidates ol{list-style:none;margin:12px 0;padding:0;display:grid;gap:10px}.excluded-candidates li{min-width:0;display:grid;gap:4px;border-top:1px solid var(--border);padding-top:10px;overflow-wrap:anywhere}.excluded-candidates span{color:var(--muted)}
  .controls{padding:var(--card-pad)}
  .modes{display:flex;gap:4px;margin-bottom:18px;border-bottom:1px solid var(--border)}
  .modes button{flex:0 1 auto;min-height:44px;padding:8px 12px;border:0;border-radius:0;color:var(--muted);background:transparent;font:650 var(--text-sm) var(--font-sans)}
  .modes button:hover{color:var(--text);box-shadow:inset 0 -3px var(--border-strong)}
  .modes button.active{color:var(--interface-accent);box-shadow:inset 0 -3px var(--interface-accent)}
  .fields{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(160px,.7fr) auto;gap:10px;align-items:end}
  .generation-limits{margin:10px 0 0;color:var(--muted);font-size:var(--text-xs)}
  .ct-history-notice{color:var(--amber);font-size:var(--text-xs)}
  .local-context-status{color:var(--amber);font-size:var(--text-sm)}
  .candidate-jump{display:inline-flex;min-height:44px;align-items:center;font-size:var(--text-sm)}
  .rdap-search-summary{display:grid;gap:4px;margin-top:14px;padding:12px;border:1px solid rgb(var(--accent2-rgb) / .28);border-radius:var(--radius-md);background:rgb(var(--accent2-rgb) / .04);font-size:var(--text-xs)}
  .rdap-search-summary strong{color:var(--text)}
  .rdap-search-summary span,.rdap-search-summary p{color:var(--muted)}
  .rdap-search-summary p{margin:2px 0 0}
  @media(max-width:700px){
    .fields{grid-template-columns:1fr}
    .modes button{padding-inline:8px}
  }
  .controls .fields{grid-template-columns:repeat(auto-fit,minmax(min(16rem,100%),1fr))}
  .generate-row{display:flex;align-items:center;gap:6px 24px;margin-top:12px;flex-wrap:wrap}
  @media(max-width:540px){.generate-row .primary{width:100%}}
  .configure{min-height:44px;margin-top:6px}
  @media(max-width:650px){.controls{padding:12px}.controls .modes{gap:4px}.controls .generate-row{margin-top:8px}}
 @media(min-width:901px){
 .discovery-edit{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
 .discovery-edit strong{overflow-wrap:anywhere}
 .controls.foldInputs{display:none}
 }
</style>
